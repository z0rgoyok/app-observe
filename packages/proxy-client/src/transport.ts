import { ScenarioSessionClientError } from './types.js';

const MAX_CONTROL_BODY_BYTES = 64 * 1024;

export interface ScenarioSessionTransportOptions {
  readonly baseUrl: string;
  readonly requestTimeoutMs: number;
  readonly maxControlBytes: number;
  readonly fetch: typeof fetch;
}

export interface ScenarioTransportRequest {
  readonly method: 'GET' | 'POST';
  readonly path: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string | undefined;
  readonly timeoutMs?: number | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly maxResponseBytes?: number;
}

export class ScenarioSessionHttpTransport {
  constructor(private readonly options: ScenarioSessionTransportOptions) {}

  async request(request: ScenarioTransportRequest): Promise<string> {
    if (request.body !== undefined && Buffer.byteLength(request.body, 'utf8') > MAX_CONTROL_BODY_BYTES) {
      throw new ScenarioSessionClientError('scenario-session-request-too-large', null, true);
    }
    const timeoutMs = request.timeoutMs ?? this.options.requestTimeoutMs;
    if (!Number.isFinite(timeoutMs) || timeoutMs < 1) {
      throw new TypeError('timeoutMs must be a positive finite number');
    }
    const maxBytes = request.maxResponseBytes ?? this.options.maxControlBytes;
    let response: Response;
    try {
      const init: RequestInit = {
        method: request.method,
        headers: {
          ...request.headers,
          ...(request.body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        signal: combinedSignal(timeoutMs, request.signal),
      };
      if (request.body !== undefined) init.body = request.body;
      response = await this.options.fetch(`${this.options.baseUrl}${request.path}`, init);
    } catch (error) {
      throw new ScenarioSessionClientError(
        'scenario-session-transport-unavailable',
        null,
        false,
        error,
      );
    }
    const bytes = await readBounded(response, maxBytes);
    const text = Buffer.from(bytes).toString('utf8');
    if (response.ok) return text;
    const code = errorCode(text) ?? `scenario-session-http-${response.status}`;
    throw new ScenarioSessionClientError(code, response.status, response.status < 500);
  }
}

async function readBounded(response: Response, maxBytes: number): Promise<Uint8Array> {
  const contentLength = response.headers.get('content-length');
  if (contentLength !== null && Number(contentLength) > maxBytes) {
    throw new ScenarioSessionClientError('scenario-session-response-too-large', response.status, response.ok);
  }
  if (response.body === null) return new Uint8Array();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const next = await reader.read();
    if (next.done) break;
    const chunk = next.value as Uint8Array;
    total += chunk.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new ScenarioSessionClientError('scenario-session-response-too-large', response.status, response.ok);
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)));
}

function combinedSignal(timeoutMs: number, signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal === undefined ? timeout : AbortSignal.any([timeout, signal]);
}

function errorCode(text: string): string | null {
  try {
    const value = JSON.parse(text) as unknown;
    if (typeof value !== 'object' || value === null) return null;
    const error = (value as Record<string, unknown>)['error'];
    if (typeof error !== 'object' || error === null) return null;
    const code = (error as Record<string, unknown>)['code'];
    return typeof code === 'string' ? code : null;
  } catch {
    return null;
  }
}
