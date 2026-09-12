import type http from 'node:http';
import type { Exchange, HeaderLine, RecorderIdentity } from '../../domain/network/types.js';
import type { WatcherManager } from '../../application/network/capture.js';
import { CaptureTransform, emptyCapturedBody } from './capture-transform.js';
import { errorCode, writeSynthetic } from './http-headers.js';

export interface ActiveExchange {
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

export class ExchangeFinalizer {
  constructor(
    private readonly identity: RecorderIdentity,
    private readonly decodeBytes: number,
    private readonly manager: WatcherManager,
    private readonly active: Map<string, ActiveExchange>,
  ) {}

  finishSuccess(record: ActiveExchange): void {
    if (record.terminalSent) return;
    record.terminalSent = true;
    this.active.delete(record.requestId);
    const requestBody =
      record.requestCapture?.toCapturedBody() ??
      emptyCapturedBody('request', this.decodeBytes, false);
    const responseBody =
      record.responseCapture?.toCapturedBody() ??
      emptyCapturedBody('response', this.decodeBytes, false);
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

  finishUpstreamFailure(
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

  finishTransport(
    record: ActiveExchange,
    failure: Exchange['failure'],
    syntheticStatus?: number | null,
  ): void {
    if (record.terminalSent) return;
    record.terminalSent = true;
    this.active.delete(record.requestId);
    const requestBody =
      record.requestCapture?.toCapturedBody() ??
      emptyCapturedBody('request', this.decodeBytes, true);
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

  finishAborted(
    record: ActiveExchange,
    failure: Exchange['failure'],
  ): void {
    if (record.terminalSent) return;
    record.terminalSent = true;
    this.active.delete(record.requestId);
    const requestBody =
      record.requestCapture?.toCapturedBody() ??
      emptyCapturedBody('request', this.decodeBytes, true);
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

  finishRejected(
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
        body: emptyCapturedBody('request', this.decodeBytes, true),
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

  abortRecord(record: ActiveExchange, code: string): void {
    if (record.terminalSent) return;
    record.terminalSent = true;
    this.active.delete(record.requestId);
    this.destroyRecordStreams(record);
    const requestBody =
      record.requestCapture?.toCapturedBody() ??
      emptyCapturedBody('request', this.decodeBytes, true);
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
      ...this.abortedResponse(record),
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

  private destroyRecordStreams(record: ActiveExchange): void {
    // Освобождаем соединения: upstream-запрос и недоставленный клиентский socket.
    record.upstreamRequest?.destroy();
    const client = record.clientResponse;
    if (client && !client.writableEnded && !client.destroyed) {
      client.destroy();
    }
    record.requestCapture?.markPartial();
    record.responseCapture?.markPartial();
  }

  private abortedResponse(record: ActiveExchange): Pick<Exchange, 'response'> {
    const responseBody =
      record.responseCapture?.toCapturedBody() ??
      (record.upstreamStatus !== null
        ? emptyCapturedBody('response', this.decodeBytes, true)
        : undefined);
    return responseBody
      ? {
          response: {
            status: record.upstreamStatus ?? 0,
            headers: record.upstreamResponseHeaders ?? [],
            body: responseBody,
          },
        }
      : {};
  }
}
