/**
 * Захваченное тело: bounded raw bytes + отложенное text/json декодирование
 * на собственной копии. Декодирование не влияет на forwarding и наоборот.
 */

import { gunzipSync, inflateSync, brotliDecompressSync } from 'node:zlib';
import type {
  BodyAvailabilityState,
  BodyTruncationReason,
  CapturedBodyLike,
} from '../../domain/network/types.js';
import {
  BodyUnavailableError,
  DecodeLimitExceededError,
  EmptyBodyError,
  JsonParseError,
  UnsupportedEncodingError,
} from '../../domain/network/types.js';

export interface CapturedBodyOptions {
  side: 'request' | 'response';
  /** Захваченные (возможно, обрезанные) байты. */
  bytes: Uint8Array;
  /** Всего байт прошло через observer (может превышать bytes.length). */
  observedBytes: number;
  /** Исходный размер тела, если известен (content-length или полный стрим). */
  originalBytes: number | null;
  availability: BodyAvailabilityState;
  reason: BodyTruncationReason;
  contentType?: string | null;
  contentEncoding?: string | null;
  /** Лимит декодированного тела (защита от сжатия). */
  decodeBytesLimit: number;
}

const SUPPORTED_CHARSETS = new Set(['utf-8', 'utf8', 'us-ascii', 'ascii', '']);


/** Декодирует сжатые байты на копии; identity — как есть. Лимит защищает от сжатия. */
function decodeContent(
  raw: Uint8Array,
  encoding: string,
  decodeBytesLimit: number,
  side: 'request' | 'response',
): Uint8Array {
  try {
    switch (encoding) {
      case '':
      case 'identity':
        return raw;
      case 'gzip':
        return gunzipSync(raw, { maxOutputLength: decodeBytesLimit });
      case 'deflate':
        return inflateSync(raw, { maxOutputLength: decodeBytesLimit });
      case 'br':
        return brotliDecompressSync(raw, {
          params: {},
          maxOutputLength: decodeBytesLimit,
        });
      default:
        throw new UnsupportedEncodingError(
          `unsupported content-encoding '${encoding}' for ${side} body`,
          side,
        );
    }
  } catch (error) {
    if (
      error instanceof Error &&
      (error as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE'
    ) {
      throw new DecodeLimitExceededError(
        `decoded ${side} body exceeds ${decodeBytesLimit} bytes limit`,
        side,
      );
    }
    throw error;
  }
}

export class CapturedBody implements CapturedBodyLike {
  readonly side: 'request' | 'response';
  readonly availability: BodyAvailabilityState;
  readonly reason: BodyTruncationReason;
  readonly retainedBytes: number;
  readonly observedBytes: number;
  readonly originalBytes: number | null;
  readonly contentType: string | null;
  readonly contentEncoding: string | null;
  private readonly raw: Uint8Array;
  private readonly decodeBytesLimit: number;

  constructor(options: CapturedBodyOptions) {
    this.side = options.side;
    this.availability = options.availability;
    this.reason = options.reason;
    this.retainedBytes = options.bytes.length;
    this.observedBytes = options.observedBytes;
    this.originalBytes = options.originalBytes;
    this.contentType = options.contentType ?? null;
    this.contentEncoding = options.contentEncoding ?? null;
    this.raw = new Uint8Array(options.bytes);
    this.decodeBytesLimit = options.decodeBytesLimit;
  }

  get complete(): boolean {
    return this.availability === 'complete';
  }

  get isEmpty(): boolean {
    return this.observedBytes === 0;
  }

  /** Свежая копия захваченных байт. */
  bytes(): Uint8Array {
    return this.raw.slice();
  }

  /** Требует полного захвата; иначе BodyUnavailableError. */
  private requireComplete(operation: string): void {
    if (!this.complete) {
      throw new BodyUnavailableError(
        `cannot ${operation} ${this.side} body: capture is ${this.availability} (reason: ${this.reason}, retained ${this.retainedBytes}/${this.originalBytes ?? '?'} bytes)`,
        this.side,
        this.availability,
        this.reason,
      );
    }
  }

  private charset(): string | null {
    const contentType = this.contentType;
    if (!contentType) return null;
    const match = /charset\s*=\s*"?([^";]+)"?/i.exec(contentType);
    return match?.[1]?.trim().toLowerCase() ?? null;
  }

  /** Декодирует сжатую копию; identity/без encoding — как есть. */
  private decodedUtf8(): string {
    const charset = this.charset();
    if (charset !== null && !SUPPORTED_CHARSETS.has(charset)) {
      throw new UnsupportedEncodingError(
        `unsupported charset '${charset}' for ${this.side} body`,
        this.side,
      );
    }
    const encoding = (this.contentEncoding ?? '').trim().toLowerCase();
    const decoded = decodeContent(this.raw, encoding, this.decodeBytesLimit, this.side);
    return new TextDecoder('utf-8', { fatal: true }).decode(decoded);
  }

  /** Полный текст тела; пустое тело — ''. Ошибки encoding — явные. */
  text(): string {
    this.requireComplete('decode');
    if (this.observedBytes === 0) return '';
    return this.decodedUtf8();
  }

  /** JSON.parse над полностью сохранённым телом; ошибки — отдельные типы. */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- публичный generic для типизации payload тестом
  json<T = unknown>(): T {
    this.requireComplete('parse');
    if (this.observedBytes === 0) {
      throw new EmptyBodyError(`${this.side} body is empty; nothing to parse`, this.side);
    }
    const text = this.decodedUtf8();
    try {
      return JSON.parse(text) as T;
    } catch (error) {
      const excerpt =
        text.length > 160 ? `${text.slice(0, 160)}…` : text;
      throw new JsonParseError(
        `invalid JSON in ${this.side} body: ${(error as Error).message}`,
        this.side,
        excerpt,
        error,
      );
    }
  }
}

/** Пустое тело с полным захватом. */
export function emptyBody(side: 'request' | 'response', decodeBytesLimit: number): CapturedBody {
  return new CapturedBody({
    side,
    bytes: new Uint8Array(0),
    observedBytes: 0,
    originalBytes: 0,
    availability: 'complete',
    reason: 'none',
    decodeBytesLimit,
  });
}
