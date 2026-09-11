/**
 * In-process HTTP recording forward proxy (loopback): принимает запросы
 * клиента (absolute-form как от HTTP-прокси, либо origin-form), пересылает их
 * только одному allowlisted upstream и публикует terminal exchange в JS.
 *
 * Гарантии:
 *  - forwarding и capture разделены; тело клиенту не обрезается capture cap;
 *  - hop-by-hop заголовки удаляются, end-to-end заголовки и дубли сохраняются;
 *  - upstream HTTP 4xx/5xx — обычный Exchange; synthetic proxy ответ — отдельно;
 *  - сбой после headers: response metadata + partial body + transport failure.
 */

import { randomBytes, randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

import { CaptureController, WatcherManager } from './capture.js';
import { CapturedBody } from './body.js';
import type {
  Exchange,
  ExchangeMatcher,
  HeaderLine,
  RecorderIdentity,
  StartDiagnostic,
  WatchHandle,
} from './types.js';
import { RecorderClosedError } from './types.js';

export interface RecorderLimits {
  /** Максимум retain байт на одно тело (request/response). */
  captureBodyBytes: number;
  /** Суммарный retained evidence budget на весь recorder run. */
  retainedEvidenceBytes: number;
  /** Bounded очередь terminal exchanges одного watcher. */
  queueTerminals: number;
  /** Максимум одновременных watchers. */
  watchers: number;
  /** Максимум одновременных активных forwarding-соединений. */
  activeRequests: number;
  /** Лимит декодированного тела для text/json. */
  decodeBytes: number;
  /** Лимит сырых заголовков одного сообщения. */
  headersBytes: number;
  /** Inactivity budget фазы connect/headers upstream. */
  upstreamConnectMs: number;
  /** Drain budget при close(). */
  closeDrainMs: number;
  /** Deadline capture/watch по умолчанию. */
  defaultTimeoutMs: number;
}

export const defaultRecorderLimits: RecorderLimits = {
  captureBodyBytes: 1024 * 1024,
  retainedEvidenceBytes: 16 * 1024 * 1024,
  queueTerminals: 128,
  watchers: 16,
  activeRequests: 64,
  decodeBytes: 4 * 1024 * 1024,
  headersBytes: 64 * 1024,
  upstreamConnectMs: 10_000,
  closeDrainMs: 2_000,
  defaultTimeoutMs: 30_000,
};

export interface RecorderOptions {
  /** Единственный разрешённый upstream (http://host:port). */
  upstream: URL;
  listen?: {
    host?: string;
    port?: number;
  };
  limits?: Partial<RecorderLimits>;
}

const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

const NO_BODY_METHODS = new Set(['GET', 'HEAD', 'OPTIONS', 'TRACE']);

/**
 * Фильтр заголовков для forwarding в обе стороны: статический hop-by-hop
 * набор плюс заголовки, nominated заголовками Connection/proxy-connection
 * текущего сообщения. Дубли end-to-end заголовков сохраняются.
 */
function hopFilterFor(lines: readonly HeaderLine[]): (name: string) => boolean {
  const nominated = new Set<string>();
  for (const line of lines) {
    const lower = line.name.toLowerCase();
    if (lower === 'connection' || lower === 'proxy-connection') {
      for (const token of line.value.split(',')) {
        const trimmed = token.trim().toLowerCase();
        if (trimmed !== '') nominated.add(trimmed);
      }
    }
  }
  return (name: string): boolean => {
    const lower = name.toLowerCase();
    return !HOP_BY_HOP.has(lower) && !nominated.has(lower);
  };
}

function rawHeaderLines(rawHeaders: string[]): HeaderLine[] {
  const lines: HeaderLine[] = [];
  for (let i = 0; i + 1 < rawHeaders.length; i += 2) {
    lines.push({ name: rawHeaders[i]!, value: rawHeaders[i + 1]! });
  }
  return lines;
}

function headerLinesToObject(
  lines: readonly HeaderLine[],
  keep: (name: string) => boolean,
): Record<string, string | string[]> {
  const headers: Record<string, string | string[]> = {};
  for (const line of lines) {
    if (!keep(line.name)) continue;
    const existing = headers[line.name];
    if (existing === undefined) {
      headers[line.name] = line.value;
    } else if (Array.isArray(existing)) {
      existing.push(line.value);
    } else {
      headers[line.name] = [existing, line.value];
    }
  }
  return headers;
}

function lastHeaderValue(
  lines: readonly HeaderLine[],
  name: string,
): string | null {
  let value: string | null = null;
  const lower = name.toLowerCase();
  for (const line of lines) {
    if (line.name.toLowerCase() === lower) value = line.value;
  }
  return value;
}

function headerBytes(lines: readonly HeaderLine[]): number {
  let bytes = 0;
  for (const line of lines) bytes += line.name.length + line.value.length + 4;
  return bytes;
}

function parseLength(value: string | null): number | null {
  if (value === null) return null;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function errorCode(error: Error): string {
  const code = (error as NodeJS.ErrnoException).code;
  return typeof code === 'string' && code !== '' ? code : error.name;
}

function writeSynthetic(
  res: http.ServerResponse,
  status: number,
  code: string,
  message: string,
): void {
  const body = JSON.stringify({ error: { code, message } });
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
  });
  res.end(body);
}

/** Общий бюджет retained bytes на весь run. */
class EvidenceBudget {
  remaining: number;

  constructor(bytes: number) {
    this.remaining = bytes;
  }

  /** Сколько байт можно удержать (0 — бюджет исчерпан). */
  tryReserve(bytes: number): number {
    if (bytes <= 0 || this.remaining <= 0) return 0;
    const allowed = Math.min(bytes, this.remaining);
    this.remaining -= allowed;
    return allowed;
  }
}

/**
 * Tee: удерживает первые N байт для evidence, остальное пропускает без
 * удержания. Никогда не меняет поток данных дальше по цепочке.
 */
class CaptureTransform extends Transform {
  observedBytes = 0;
  private readonly chunks: Buffer[] = [];
  private retained = 0;
  private retainedComplete = true;
  private truncationReason: 'capture-limit' | 'evidence-budget' | 'none' = 'none';
  private endedCleanly = false;

  constructor(
    private readonly side: 'request' | 'response',
    private readonly captureLimit: number,
    private readonly evidenceBudget: EvidenceBudget,
    private readonly contentType: string | null,
    private readonly contentEncoding: string | null,
    private readonly decodeLimit: number,
    private readonly knownLength: number | null,
  ) {
    super();
  }

  override _transform(
    chunk: Buffer,
    _encoding: BufferEncoding,
    callback: (error?: Error | null) => void,
  ): void {
    this.observedBytes += chunk.length;
    if (this.retainedComplete && this.retained < this.captureLimit) {
      const room = this.captureLimit - this.retained;
      const allowed = this.evidenceBudget.tryReserve(Math.min(chunk.length, room));
      if (allowed > 0) {
        this.chunks.push(Buffer.from(chunk.subarray(0, allowed)));
        this.retained += allowed;
      }
    }
    // Если после попытки retain наблюдаемые байты превышают удержанные —
    // capture явно truncated (cap достигнут или evidence budget исчерпан),
    // независимо от того, выполнялась ли retain-ветка на этом chunk.
    if (this.retainedComplete && this.observedBytes > this.retained) {
      this.retainedComplete = false;
      this.truncationReason =
        this.retained >= this.captureLimit ? 'capture-limit' : 'evidence-budget';
    }
    this.push(chunk);
    callback();
  }

  /** Тело отсутствует (GET/HEAD/CL=0): завершить как complete empty. */
  finishEmpty(): void {
    this.endedCleanly = true;
  }

  override _flush(callback: (error?: Error | null) => void): void {
    this.endedCleanly = true;
    callback();
  }

  markPartial(): void {
    this.endedCleanly = false;
  }

  toCapturedBody(): CapturedBody {
    if (!this.endedCleanly) {
      return new CapturedBody({
        side: this.side,
        bytes: Buffer.concat(this.chunks, this.retained),
        observedBytes: this.observedBytes,
        originalBytes: this.knownLength,
        availability: 'truncated',
        reason: 'partial',
        contentType: this.contentType,
        contentEncoding: this.contentEncoding,
        decodeBytesLimit: this.decodeLimit,
      });
    }
    if (!this.retainedComplete) {
      return new CapturedBody({
        side: this.side,
        bytes: Buffer.concat(this.chunks, this.retained),
        observedBytes: this.observedBytes,
        originalBytes: this.observedBytes,
        availability: 'truncated',
        reason: this.truncationReason,
        contentType: this.contentType,
        contentEncoding: this.contentEncoding,
        decodeBytesLimit: this.decodeLimit,
      });
    }
    return new CapturedBody({
      side: this.side,
      bytes: Buffer.concat(this.chunks, this.retained),
      observedBytes: this.observedBytes,
      originalBytes: this.observedBytes,
      availability: 'complete',
      reason: 'none',
      contentType: this.contentType,
      contentEncoding: this.contentEncoding,
      decodeBytesLimit: this.decodeLimit,
    });
  }
}

function emptyCapturedBody(
  side: 'request' | 'response',
  decodeLimit: number,
  partial: boolean,
): CapturedBody {
  return new CapturedBody({
    side,
    bytes: new Uint8Array(0),
    observedBytes: 0,
    originalBytes: partial ? null : 0,
    availability: partial ? 'truncated' : 'complete',
    reason: partial ? 'partial' : 'none',
    decodeBytesLimit: decodeLimit,
  });
}

interface ActiveExchange {
  requestId: string;
  startedSequence: number;
  url: string;
  method: string;
  clientRequestHeaders: HeaderLine[];
  requestCapture: CaptureTransform | null;
  upstreamRequest: http.ClientRequest | null;
  clientResponse: http.ServerResponse | null;
  upstreamStatus: number | null;
  upstreamResponseHeaders: HeaderLine[] | null;
  responseCapture: CaptureTransform | null;
  responseStarted: boolean;
  terminalSent: boolean;
  clientAborted: boolean;
  /** upstream оборвал response (aborted/reset) до завершения тела. */
  upstreamBroken: boolean;
}

export class Recorder {
  readonly identity: RecorderIdentity;
  readonly upstream: URL;
  readonly limits: RecorderLimits;
  private readonly server: http.Server;
  private readonly evidenceBudget: EvidenceBudget;
  private readonly manager: WatcherManager;
  private readonly controller: CaptureController;
  private readonly active = new Map<string, ActiveExchange>();
  private closed = false;
  private routeAddress: AddressInfo | null = null;

  constructor(options: RecorderOptions) {
    if (options.upstream.protocol !== 'http:') {
      throw new TypeError(
        `app-observe recorder supports http upstream only, got ${options.upstream.protocol}`,
      );
    }
    if (options.upstream.hostname === '') {
      throw new TypeError('recorder upstream host is required');
    }
    this.upstream = options.upstream;
    this.limits = { ...defaultRecorderLimits, ...options.limits };
    this.evidenceBudget = new EvidenceBudget(this.limits.retainedEvidenceBytes);
    const runId = `p47-run-${randomUUID()}`;
    const proxyInstanceId = `p47-proxy-${randomUUID()}`;
    this.identity = { runId, proxyInstanceId };
    this.manager = new WatcherManager({
      runId,
      proxyInstanceId,
      watcherLimit: this.limits.watchers,
      queueLimit: this.limits.queueTerminals,
      defaultTimeoutMs: this.limits.defaultTimeoutMs,
    });
    this.controller = new CaptureController(this.manager);
    this.server = http.createServer();
    this.server.on('request', (req, res) => {
      void this.handleRequest(req, res);
    });
    this.server.on('connect', (req, socket) => {
      // CONNECT/HTTPS-туннель вне поддерживаемой области: явный отказ.
      socket.end(
        'HTTP/1.1 501 Not Implemented\r\ncontent-length: 0\r\nconnection: close\r\n\r\n',
      );
      req.destroy();
    });
    this.server.on('clientError', (_error, socket) => {
      socket.end(
        'HTTP/1.1 400 Bad Request\r\ncontent-length: 0\r\nconnection: close\r\n\r\n',
      );
    });
  }

  /** Фактический адрес listener'а для внешнего клиента. */
  get route(): { host: string; port: number } {
    const address = this.routeAddress;
    if (!address) throw new Error('recorder is not listening yet');
    return { host: address.address, port: address.port };
  }

  /** Регистрация observer до action; action выполняется ровно один раз. */
  capture(
    matcher: ExchangeMatcher,
    action: () => Promise<void>,
    options?: { timeoutMs?: number; signal?: AbortSignal },
  ): Promise<Exchange> {
    return this.controller.capture(matcher, action, options);
  }

  /** Синхронная регистрация watcher'а для нескольких запросов. */
  watch(matcher: ExchangeMatcher): WatchHandle {
    return this.controller.watch(matcher);
  }

  /** Запустить listener (port 0 → эфемерный порт). */
  async start(): Promise<void> {
    const host = '127.0.0.1';
    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error): void => {
        this.server.off('listening', onListening);
        reject(error);
      };
      const onListening = (): void => {
        this.server.off('error', onError);
        resolve();
      };
      this.server.once('error', onError);
      this.server.once('listening', onListening);
      this.server.listen(0, host);
    });
    this.routeAddress = this.server.address() as AddressInfo;
  }

  /** Закрыть только собственные ресурсы recorder'а. */
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    const drainDeadline = Date.now() + this.limits.closeDrainMs;
    while (this.active.size > 0 && Date.now() < drainDeadline) {
      await sleep(10);
    }
    for (const record of [...this.active.values()]) {
      this.abortRecord(record, 'recorder-closed');
    }
    const settleDeadline = Date.now() + 500;
    while (this.active.size > 0 && Date.now() < settleDeadline) {
      await sleep(10);
    }
    this.server.closeAllConnections();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
    this.manager.shutdown(new RecorderClosedError('recorder closed by fixture'));
  }

  // -------------------------------------------------------------------------

  private async handleRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse,
  ): Promise<void> {
    let record: ActiveExchange | null = null;
    try {
      if (this.closed) {
        writeSynthetic(res, 503, 'recorder-closed', 'recorder is closed');
        return;
      }
      if (this.active.size >= this.limits.activeRequests) {
        writeSynthetic(
          res,
          503,
          'admission-overflow',
          `active request limit (${this.limits.activeRequests}) reached`,
        );
        return;
      }
      const clientHeaders = rawHeaderLines(req.rawHeaders);
      if (headerBytes(clientHeaders) > this.limits.headersBytes) {
        writeSynthetic(res, 431, 'headers-too-large', 'request headers exceed limit');
        return;
      }
      const target = this.resolveTarget(req.url ?? '/');
      if (!target.ok) {
        record = this.beginRecord(req, clientHeaders, target.url ?? '/');
        this.finishRejected(record, res, 403, 'route-rejected', target.message);
        return;
      }

      record = this.beginRecord(req, clientHeaders, target.url);
      const upstreamRequest = this.createUpstreamRequest(record, target, req);
      record.upstreamRequest = upstreamRequest;

      // Постоянный обработчик ошибок upstream: покрывает connect/request-фазу
      // и таймаут ответа после отправки тела; терминал доставляется один раз.
      upstreamRequest.on('error', (error) => {
        if (record === null || record.terminalSent || record.responseStarted) return;
        this.finishUpstreamFailure(record, res, error);
      });

      const responseHandler = this.attachResponseHandler(record, upstreamRequest, res);
      upstreamRequest.once('response', responseHandler);

      if (this.requestHasBody(req)) {
        await pipeline(req, record.requestCapture!, upstreamRequest);
      } else {
        record.requestCapture!.finishEmpty();
        await new Promise<void>((resolve, reject) => {
          upstreamRequest.once('error', reject);
          upstreamRequest.end(() => resolve());
        });
      }
      if (!record.terminalSent && !record.responseStarted) {
        // Тело запроса ушло, ответа ещё нет: ответ обработает response pipeline.
        upstreamRequest.setTimeout(this.limits.upstreamConnectMs, () => {
          upstreamRequest.destroy(
            Object.assign(
              new Error(
                `upstream response timeout after ${this.limits.upstreamConnectMs}ms`,
              ),
              { code: 'UPSTREAM_TIMEOUT' },
            ),
          );
        });
      }
    } catch (error) {
      const recordRef = record;
      if (!recordRef) {
        writeSynthetic(res, 500, 'internal', (error as Error).message);
        return;
      }
      recordRef.requestCapture?.markPartial();
      if (!recordRef.terminalSent) {
        if (recordRef.responseStarted) {
          if (!res.writableEnded) res.destroy();
          this.finishTransport(
            recordRef,
            {
              source: 'proxy-upstream',
              phase: 'response',
              code: errorCode(error as Error),
              message: (error as Error).message,
            },
          );
        } else {
          this.finishUpstreamFailure(recordRef, res, error as Error);
        }
      }
    }
  }

  private beginRecord(
    req: http.IncomingMessage,
    clientHeaders: HeaderLine[],
    url: string,
  ): ActiveExchange {
    const startedSequence = this.controller.advanceWatermark();
    const requestId = `p47-${startedSequence}-${randomBytes(4).toString('hex')}`;
    const contentType = lastHeaderValue(clientHeaders, 'content-type');
    const contentEncoding = lastHeaderValue(clientHeaders, 'content-encoding');
    const knownRequestLength = parseLength(
      lastHeaderValue(clientHeaders, 'content-length'),
    );
    const requestCapture = new CaptureTransform(
      'request',
      this.limits.captureBodyBytes,
      this.evidenceBudget,
      contentType,
      contentEncoding,
      this.limits.decodeBytes,
      knownRequestLength,
    );
    const record: ActiveExchange = {
      requestId,
      startedSequence,
      url,
      method: req.method ?? 'GET',
      clientRequestHeaders: clientHeaders,
      requestCapture,
      upstreamRequest: null,
      clientResponse: null,
      upstreamStatus: null,
      upstreamResponseHeaders: null,
      responseCapture: null,
      responseStarted: false,
      terminalSent: false,
      clientAborted: false,
      upstreamBroken: false,
    };
    this.active.set(requestId, record);
    this.manager.recordStart({
      requestId,
      startedSequence,
      method: record.method,
      pathname: url,
    } satisfies StartDiagnostic);
    return record;
  }

  private requestHasBody(req: http.IncomingMessage): boolean {
    const transferEncoding = req.headers['transfer-encoding'];
    if (transferEncoding !== undefined) return true;
    const contentLength = req.headers['content-length'];
    if (contentLength !== undefined) return contentLength !== '0';
    return !NO_BODY_METHODS.has((req.method ?? 'GET').toUpperCase());
  }

  private resolveTarget(
    raw: string,
  ):
    | { ok: true; url: string; pathname: string; search: string }
    | { ok: false; url: string | null; message: string } {
    let url: URL;
    if (raw.startsWith('/')) {
      url = new URL(`${this.upstream.origin}${raw}`);
    } else {
      try {
        url = new URL(raw);
      } catch {
        return { ok: false, url: null, message: 'request target is not a valid URL' };
      }
      if (url.origin !== this.upstream.origin) {
        return {
          ok: false,
          url: raw,
          message: `target origin ${url.origin} is outside the allowlisted upstream ${this.upstream.origin}`,
        };
      }
    }
    return { ok: true, url: url.toString(), pathname: url.pathname, search: url.search };
  }

  private createUpstreamRequest(
    record: ActiveExchange,
    target: { pathname: string; search: string },
    _req: http.IncomingMessage,
  ): http.ClientRequest {
    const forwardedHeaders = headerLinesToObject(
      record.clientRequestHeaders,
      (name) => hopFilterFor(record.clientRequestHeaders)(name) && name.toLowerCase() !== 'host',
    );
    return http.request({
      protocol: this.upstream.protocol,
      hostname: this.upstream.hostname,
      port: this.upstream.port || 80,
      method: record.method,
      path: `${target.pathname}${target.search}`,
      headers: forwardedHeaders,
    });
  }

  private attachResponseHandler(
    record: ActiveExchange,
    upstreamRequest: http.ClientRequest,
    res: http.ServerResponse,
  ): (upstreamRes: http.IncomingMessage) => void {
    return (upstreamRes) => {
      upstreamRequest.setTimeout(0);
      record.responseStarted = true;
      record.upstreamStatus = upstreamRes.statusCode ?? 0;
      record.upstreamResponseHeaders = rawHeaderLines(upstreamRes.rawHeaders);
      if (record.terminalSent) {
        upstreamRes.destroy();
        return;
      }

      const responseContentType = lastHeaderValue(
        record.upstreamResponseHeaders,
        'content-type',
      );
      const responseContentEncoding = lastHeaderValue(
        record.upstreamResponseHeaders,
        'content-encoding',
      );
      const knownResponseLength = parseLength(
        lastHeaderValue(record.upstreamResponseHeaders, 'content-length'),
      );
      res.writeHead(
        upstreamRes.statusCode ?? 502,
        headerLinesToObject(
          record.upstreamResponseHeaders,
          hopFilterFor(record.upstreamResponseHeaders),
        ),
      );

      const responseCapture = new CaptureTransform(
        'response',
        this.limits.captureBodyBytes,
        this.evidenceBudget,
        responseContentType,
        responseContentEncoding,
        this.limits.decodeBytes,
        knownResponseLength,
      );
      record.responseCapture = responseCapture;
      // Обрыв upstream до конца тела: помечаем источник и гарантируем ошибку
      // стрима (иначе pipeline ждал бы завершения, которого не будет).
      upstreamRes.once('aborted', () => {
        record.upstreamBroken = true;
        const error = Object.assign(
          new Error('upstream response aborted before body completion'),
          { code: 'ERR_STREAM_PREMATURE_CLOSE' },
        );
        upstreamRes.destroy(error);
      });

      void pipeline(upstreamRes, responseCapture, res).then(
        () => {
          if (!record.terminalSent) this.finishSuccess(record);
        },
        (error: Error) => {
          responseCapture.markPartial();
          if (record.terminalSent) return;
          const clientGone = res.destroyed || record.clientAborted;
          if (record.upstreamBroken || !clientGone) {
            if (!res.writableEnded) res.destroy();
            this.finishTransport(record, {
              source: 'proxy-upstream',
              phase: 'response',
              code: errorCode(error),
              message: error.message,
            });
          } else {
            this.finishAborted(record, {
              source: 'client-proxy',
              phase: 'delivery',
              code: 'client-aborted',
              message: error.message,
            });
          }
        },
      );
    };
  }

  private finishSuccess(record: ActiveExchange): void {
    if (record.terminalSent) return;
    record.terminalSent = true;
    this.active.delete(record.requestId);
    const requestBody =
      record.requestCapture?.toCapturedBody() ??
      emptyCapturedBody('request', this.limits.decodeBytes, false);
    const responseBody =
      record.responseCapture?.toCapturedBody() ??
      emptyCapturedBody('response', this.limits.decodeBytes, false);
    const exchange: Exchange = {
      runId: this.identity.runId,
      proxyInstanceId: this.identity.proxyInstanceId,
      requestId: record.requestId,
      request: {
        startedSequence: record.startedSequence,
        method: record.method,
        url: record.url,
        headers: record.clientRequestHeaders,
        body: requestBody,
      },
      response: {
        status: record.upstreamStatus ?? 0,
        headers: record.upstreamResponseHeaders ?? [],
        body: responseBody,
      },
      outcome: 'response',
      downstream: {
        origin: 'upstream',
        status: record.upstreamStatus ?? undefined,
        completed: true,
      },
    };
    void this.manager.deliverTerminal(exchange);
  }

  private finishUpstreamFailure(
    record: ActiveExchange,
    res: http.ServerResponse,
    error: Error,
  ): void {
    if (record.terminalSent) return;
    const code = errorCode(error);
    const phase =
      code === 'ECONNREFUSED' || code === 'UPSTREAM_TIMEOUT' ? 'connect' : 'request';
    let syntheticStatus: number | null = null;
    if (!res.headersSent) {
      syntheticStatus = 502;
      writeSynthetic(
        res,
        502,
        'upstream-unreachable',
        `proxy->upstream ${phase} failed: ${error.message}`,
      );
    }
    this.finishTransport(record, {
      source: 'proxy-upstream',
      phase,
      code,
      message: error.message,
    }, syntheticStatus);
  }

  private finishTransport(
    record: ActiveExchange,
    failure: Exchange['failure'],
    syntheticStatus?: number | null,
  ): void {
    if (record.terminalSent) return;
    record.terminalSent = true;
    this.active.delete(record.requestId);
    const requestBody =
      record.requestCapture?.toCapturedBody() ??
      emptyCapturedBody('request', this.limits.decodeBytes, true);
    const hasUpstreamResponse =
      record.upstreamStatus !== null && record.responseCapture !== null;
    const exchange: Exchange = {
      runId: this.identity.runId,
      proxyInstanceId: this.identity.proxyInstanceId,
      requestId: record.requestId,
      request: {
        startedSequence: record.startedSequence,
        method: record.method,
        url: record.url,
        headers: record.clientRequestHeaders,
        body: requestBody,
      },
      ...(hasUpstreamResponse
        ? {
            response: {
              status: record.upstreamStatus as number,
              headers: record.upstreamResponseHeaders ?? [],
              body: (record.responseCapture as CaptureTransform).toCapturedBody(),
            },
          }
        : {}),
      outcome: 'transport-error',
      failure,
      downstream: {
        origin: hasUpstreamResponse ? 'upstream' : 'proxy',
        status: hasUpstreamResponse
          ? (record.upstreamStatus as number)
          : (syntheticStatus ?? undefined),
        completed: hasUpstreamResponse
          ? false
          : syntheticStatus !== null && syntheticStatus !== undefined,
      },
    };
    void this.manager.deliverTerminal(exchange);
  }

  private finishAborted(
    record: ActiveExchange,
    failure: Exchange['failure'],
  ): void {
    if (record.terminalSent) return;
    record.terminalSent = true;
    this.active.delete(record.requestId);
    const requestBody =
      record.requestCapture?.toCapturedBody() ??
      emptyCapturedBody('request', this.limits.decodeBytes, true);
    const hasUpstreamResponse =
      record.upstreamStatus !== null && record.responseCapture !== null;
    const exchange: Exchange = {
      runId: this.identity.runId,
      proxyInstanceId: this.identity.proxyInstanceId,
      requestId: record.requestId,
      request: {
        startedSequence: record.startedSequence,
        method: record.method,
        url: record.url,
        headers: record.clientRequestHeaders,
        body: requestBody,
      },
      ...(hasUpstreamResponse
        ? {
            response: {
              status: record.upstreamStatus as number,
              headers: record.upstreamResponseHeaders ?? [],
              body: (record.responseCapture as CaptureTransform).toCapturedBody(),
            },
          }
        : {}),
      outcome: 'aborted',
      failure,
      downstream: {
        origin: hasUpstreamResponse ? 'upstream' : 'proxy',
        status: hasUpstreamResponse ? (record.upstreamStatus as number) : undefined,
        completed: false,
      },
    };
    void this.manager.deliverTerminal(exchange);
  }

  private finishRejected(
    record: ActiveExchange,
    res: http.ServerResponse,
    status: number,
    code: string,
    message: string,
  ): void {
    record.terminalSent = true;
    this.active.delete(record.requestId);
    writeSynthetic(res, status, code, message);
    const exchange: Exchange = {
      runId: this.identity.runId,
      proxyInstanceId: this.identity.proxyInstanceId,
      requestId: record.requestId,
      request: {
        startedSequence: record.startedSequence,
        method: record.method,
        url: record.url,
        headers: record.clientRequestHeaders,
        body: emptyCapturedBody('request', this.limits.decodeBytes, true),
      },
      outcome: 'transport-error',
      failure: {
        source: 'client-proxy',
        phase: 'admission',
        code,
        message,
      },
      downstream: { origin: 'proxy', status, completed: true },
    };
    void this.manager.deliverTerminal(exchange);
  }

  private abortRecord(record: ActiveExchange, code: string): void {
    if (record.terminalSent) return;
    record.terminalSent = true;
    this.active.delete(record.requestId);
    // Освобождаем соединения: upstream-запрос и недоставленный клиентский socket.
    record.upstreamRequest?.destroy();
    const client = record.clientResponse;
    if (client && !client.writableEnded && !client.destroyed) {
      client.destroy();
    }
    record.requestCapture?.markPartial();
    record.responseCapture?.markPartial();
    const requestBody =
      record.requestCapture?.toCapturedBody() ??
      emptyCapturedBody('request', this.limits.decodeBytes, true);
    const responseBody =
      record.responseCapture?.toCapturedBody() ??
      (record.upstreamStatus !== null
        ? emptyCapturedBody('response', this.limits.decodeBytes, true)
        : undefined);
    const exchange: Exchange = {
      runId: this.identity.runId,
      proxyInstanceId: this.identity.proxyInstanceId,
      requestId: record.requestId,
      request: {
        startedSequence: record.startedSequence,
        method: record.method,
        url: record.url,
        headers: record.clientRequestHeaders,
        body: requestBody,
      },
      ...(responseBody
        ? {
            response: {
              status: record.upstreamStatus ?? 0,
              headers: record.upstreamResponseHeaders ?? [],
              body: responseBody,
            },
          }
        : {}),
      outcome: 'aborted',
      failure: {
        source: 'client-proxy',
        phase: 'delivery',
        code,
        message: `recorder teardown aborted in-flight exchange ${record.requestId}`,
      },
      downstream: { origin: 'proxy', completed: false },
    };
    void this.manager.deliverTerminal(exchange);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Запустить recorder и дождаться listener. */
export async function startRecorder(
  options: RecorderOptions,
): Promise<Recorder> {
  const recorder = new Recorder(options);
  await recorder.start();
  return recorder;
}
