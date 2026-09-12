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
import { pipeline } from 'node:stream/promises';
import { CaptureController, WatcherManager } from '../../application/network/capture.js';
import { CaptureTransform, EvidenceBudget } from './capture-transform.js';
import { ExchangeFinalizer } from './exchange-finalizer.js';
import type { ActiveExchange } from './exchange-finalizer.js';
import {
  errorCode, headerBytes, headerLinesToObject, hopFilterFor,
  lastHeaderValue, parseLength, rawHeaderLines, requestHasBody, writeSynthetic,
} from './http-headers.js';
import { defaultRecorderLimits } from './recorder-options.js';
import type { RecorderLimits, RecorderOptions } from './recorder-options.js';
import type {
  Exchange, ExchangeMatcher, HeaderLine, RecorderIdentity, StartDiagnostic, WatchHandle,
} from '../../domain/network/types.js';
import { RecorderClosedError } from '../../domain/network/types.js';

export { defaultRecorderLimits } from './recorder-options.js';
export type { RecorderLimits, RecorderOptions } from './recorder-options.js';

export class Recorder {
  readonly identity: RecorderIdentity;
  readonly upstream: URL;
  readonly limits: RecorderLimits;
  private readonly server: http.Server;
  private readonly evidenceBudget: EvidenceBudget;
  private readonly manager: WatcherManager;
  private readonly controller: CaptureController;
  private readonly finalizer: ExchangeFinalizer;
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
    this.finalizer = new ExchangeFinalizer(
      this.identity,
      this.limits.decodeBytes,
      this.manager,
      this.active,
    );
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
      this.finalizer.abortRecord(record, 'recorder-closed');
    }
    const settleDeadline = Date.now() + 500;
    while (this.active.size > 0 && Date.now() < settleDeadline) {
      await sleep(10);
    }
    this.server.closeAllConnections();
    await new Promise<void>((resolve) => {
      this.server.close(() => { resolve(); });
    });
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
        this.finalizer.finishRejected(record, res, 403, 'route-rejected', target.message);
        return;
      }

      record = this.beginRecord(req, clientHeaders, target.url);
      const upstreamRequest = this.createUpstreamRequest(record, target, req);
      record.upstreamRequest = upstreamRequest;

      // Постоянный обработчик ошибок upstream: покрывает connect/request-фазу
      // и таймаут ответа после отправки тела; терминал доставляется один раз.
      upstreamRequest.on('error', (error) => {
        if (record === null || record.terminalSent || record.responseStarted) return;
        this.finalizer.finishUpstreamFailure(record, res, error);
      });

      const responseHandler = this.attachResponseHandler(record, upstreamRequest, res);
      upstreamRequest.once('response', responseHandler);

      await this.sendRequestBody(req, record.requestCapture, upstreamRequest);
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
      this.handleRequestFailure(record, res, error);
    }
  }

  private handleRequestFailure(
    record: ActiveExchange | null,
    res: http.ServerResponse,
    error: unknown,
  ): void {
    const recordRef = record;
    if (!recordRef) {
      writeSynthetic(res, 500, 'internal', (error as Error).message);
      return;
    }
    recordRef.requestCapture?.markPartial();
    if (!recordRef.terminalSent) {
      if (recordRef.responseStarted) {
        if (!res.writableEnded) res.destroy();
        this.finalizer.finishTransport(
          recordRef,
          {
            source: 'proxy-upstream',
            phase: 'response',
            code: errorCode(error as Error),
            message: (error as Error).message,
          },
        );
      } else {
        this.finalizer.finishUpstreamFailure(recordRef, res, error as Error);
      }
    }
  }

  private async sendRequestBody(
    req: http.IncomingMessage,
    capture: CaptureTransform | null,
    upstreamRequest: http.ClientRequest,
  ): Promise<void> {
    if (capture === null) throw new Error('request capture is unavailable');
    if (requestHasBody(req)) {
      await pipeline(req, capture, upstreamRequest);
    } else {
      capture.finishEmpty();
      await new Promise<void>((resolve, reject) => {
        upstreamRequest.once('error', reject);
        upstreamRequest.end(() => { resolve(); });
      });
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
    const requestCapture = new CaptureTransform({
      side: 'request',
      captureLimit: this.limits.captureBodyBytes,
      evidenceBudget: this.evidenceBudget,
      contentType,
      contentEncoding,
      decodeLimit: this.limits.decodeBytes,
      knownLength: knownRequestLength,
    });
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

      const responseCapture = new CaptureTransform({
        side: 'response',
        captureLimit: this.limits.captureBodyBytes,
        evidenceBudget: this.evidenceBudget,
        contentType: responseContentType,
        contentEncoding: responseContentEncoding,
        decodeLimit: this.limits.decodeBytes,
        knownLength: knownResponseLength,
      });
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
          if (!record.terminalSent) this.finalizer.finishSuccess(record);
        },
        (reason: unknown) => {
          const error = reason instanceof Error ? reason : new Error(String(reason));
          responseCapture.markPartial();
          if (record.terminalSent) return;
          const clientGone = res.destroyed || record.clientAborted;
          if (record.upstreamBroken || !clientGone) {
            if (!res.writableEnded) res.destroy();
            this.finalizer.finishTransport(record, {
              source: 'proxy-upstream',
              phase: 'response',
              code: errorCode(error),
              message: error.message,
            });
          } else {
            this.finalizer.finishAborted(record, {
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
