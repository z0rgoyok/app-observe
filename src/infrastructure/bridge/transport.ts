import http from 'node:http';
import { AbortError, TimeoutError } from '../../shared/deadline.js';
import { BridgeEnvelopeError, BridgeWireError } from '../../domain/bridge/errors.js';

export interface WireResponse {
  status: number;
  body: Record<string, unknown>;
}

export interface WireBudget {
  timeoutMs: number;
  signal?: AbortSignal | undefined;
}

export async function wirePost(
  base: URL,
  path: string,
  payload: Record<string, unknown>,
  budget: WireBudget,
): Promise<WireResponse> {
  // node:http без пула (agent:false): запрос владеет своим сокетом,
  // таймер/AbortSignal разрушают запрос; без lingering socket'ов.
  const bodyBytes = Buffer.from(JSON.stringify(payload), 'utf8');
  const url = new URL(path, base);
  return new Promise<WireResponse>((resolve, reject) => {
    const req = http.request(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port || 80,
        method: 'POST',
        path: `${url.pathname}${url.search}`,
        headers: {
          'content-type': 'application/json',
          'content-length': bodyBytes.length,
          connection: 'close',
        },
        agent: false,
      },
      (res) => {
        void readBufferedResponse(res, path).then(
          (parsed) => {
            resolve(parsed);
          },
          (error: unknown) => {
            reject(responseError(error, path));
          },
        );
      },
    );
    const timer = setTimeout(() => {
      req.destroy(
        new TimeoutError(`bridge request to ${path} timed out after ${budget.timeoutMs}ms`),
      );
    }, budget.timeoutMs);
    const onCallerAbort = (): void => {
      req.destroy(new AbortError(`bridge request to ${path} aborted by caller`));
    };
    budget.signal?.addEventListener('abort', onCallerAbort, { once: true });
    const cleanup = (): void => {
      clearTimeout(timer);
      budget.signal?.removeEventListener('abort', onCallerAbort);
    };
    req.on('error', (error) => {
      cleanup();
      if (budget.signal?.aborted) {
        reject(new AbortError(`bridge request to ${path} aborted by caller`));
        return;
      }
      if (error instanceof TimeoutError || error instanceof AbortError) {
        reject(error);
        return;
      }
      reject(
        new BridgeWireError(
          `bridge request to ${path} failed: ${error.message}`,
          0,
          'transport',
        ),
      );
    });
    req.on('response', () => {
      cleanup();
    });
    req.end(bodyBytes);
  });
}

/** Классификация ошибки чтения ответа. */
function responseError(error: unknown, path: string): Error {
  if (error instanceof TimeoutError || error instanceof AbortError) {
    return error;
  }
  if (error instanceof BridgeEnvelopeError) {
    return error;
  }
  const message = error instanceof Error ? error.message : String(error);
  return new BridgeWireError(`bridge response to ${path} failed: ${message}`, 0, 'transport');
}

/**
 * Читает bounded response (<=4 MiB), парсит JSON; resolve WireResponse.
 */
async function readBufferedResponse(
  res: http.IncomingMessage,
  path: string,
): Promise<WireResponse> {
  const chunks: Buffer[] = [];
  let total = 0;
  const buffered = await new Promise<Buffer[]>((resolve, reject) => {
    res.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > 4 * 1024 * 1024) {
        res.destroy(
          new BridgeEnvelopeError(`bridge response to ${path} exceeds 4 MiB bound`),
        );
        reject(new BridgeEnvelopeError(`bridge response to ${path} exceeds 4 MiB bound`));
        return;
      }
      chunks.push(chunk);
    });
    res.on('end', () => {
      resolve(chunks);
    });
    res.on('error', (error: Error) => {
      reject(error);
    });
  });
  const text = Buffer.concat(buffered).toString('utf8');
  let body: Record<string, unknown> = {};
  if (text.length > 0) {
    try {
      const parsed = JSON.parse(text) as unknown;
      if (typeof parsed === 'object' && parsed !== null) {
        body = parsed as Record<string, unknown>;
      }
    } catch {
      throw new BridgeEnvelopeError(
        `bridge response to ${path} is not JSON (status ${res.statusCode ?? 0})`,
      );
    }
  }
  return { status: res.statusCode ?? 0, body };
}
