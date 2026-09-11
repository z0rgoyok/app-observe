import { Transform } from 'node:stream';
import { CapturedBody } from './body.js';

interface CaptureTransformOptions {
  side: 'request' | 'response';
  captureLimit: number;
  evidenceBudget: EvidenceBudget;
  contentType: string | null;
  contentEncoding: string | null;
  decodeLimit: number;
  knownLength: number | null;
}

/** Общий бюджет retained bytes на весь run. */
export class EvidenceBudget {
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
export class CaptureTransform extends Transform {
  observedBytes = 0;
  private readonly chunks: Buffer[] = [];
  private retained = 0;
  private retainedComplete = true;
  private truncationReason: 'capture-limit' | 'evidence-budget' | 'none' = 'none';
  private endedCleanly = false;

  constructor(private readonly options: CaptureTransformOptions) {
    super();
  }

  override _transform(
    chunk: Buffer,
    _encoding: BufferEncoding,
    callback: (error?: Error | null) => void,
  ): void {
    this.observedBytes += chunk.length;
    if (this.retainedComplete && this.retained < this.options.captureLimit) {
      const room = this.options.captureLimit - this.retained;
      const allowed = this.options.evidenceBudget.tryReserve(Math.min(chunk.length, room));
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
        this.retained >= this.options.captureLimit ? 'capture-limit' : 'evidence-budget';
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
        side: this.options.side,
        bytes: Buffer.concat(this.chunks, this.retained),
        observedBytes: this.observedBytes,
        originalBytes: this.options.knownLength,
        availability: 'truncated',
        reason: 'partial',
        contentType: this.options.contentType,
        contentEncoding: this.options.contentEncoding,
        decodeBytesLimit: this.options.decodeLimit,
      });
    }
    if (!this.retainedComplete) {
      return new CapturedBody({
        side: this.options.side,
        bytes: Buffer.concat(this.chunks, this.retained),
        observedBytes: this.observedBytes,
        originalBytes: this.observedBytes,
        availability: 'truncated',
        reason: this.truncationReason,
        contentType: this.options.contentType,
        contentEncoding: this.options.contentEncoding,
        decodeBytesLimit: this.options.decodeLimit,
      });
    }
    return new CapturedBody({
      side: this.options.side,
      bytes: Buffer.concat(this.chunks, this.retained),
      observedBytes: this.observedBytes,
      originalBytes: this.observedBytes,
      availability: 'complete',
      reason: 'none',
      contentType: this.options.contentType,
      contentEncoding: this.options.contentEncoding,
      decodeBytesLimit: this.options.decodeLimit,
    });
  }
}

export function emptyCapturedBody(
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
