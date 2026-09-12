/**
 * Общий бюджет одного ожидания и базовые ошибки таймаута/отмены.
 * Deadline один на всю операцию: каждый poll сверяется с оставшимся временем,
 * бюджет не перезапускается.
 */

export class TimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TimeoutError';
  }
}

export class AbortError extends Error {
  constructor(message = 'operation aborted') {
    super(message);
    this.name = 'AbortError';
  }
}

export interface DeadlineOptions {
  timeoutMs: number;
  signal?: AbortSignal | undefined;
}

export class Deadline {
  private readonly startedAt = Date.now();
  private readonly budgetMs: number;
  private readonly signal?: AbortSignal | undefined;

  constructor(options: DeadlineOptions) {
    if (!Number.isFinite(options.timeoutMs) || options.timeoutMs < 1) {
      throw new TypeError('timeoutMs must be a positive finite number');
    }
    this.budgetMs = options.timeoutMs;
    this.signal = options.signal;
    if (this.signal?.aborted) {
      throw new AbortError('operation aborted before start');
    }
  }

  get aborted(): boolean {
    return this.signal?.aborted === true;
  }

  /** Оригинальный AbortSignal операции (для комбинирования в транспорте). */
  get abortSignal(): AbortSignal | undefined {
    return this.signal;
  }

  /** Оставшееся время в миллисекундах (0 после истечения или отмены). */
  remainingMs(): number {
    if (this.aborted) return 0;
    return Math.max(0, this.budgetMs - (Date.now() - this.startedAt));
  }

  /** Бросает TimeoutError/AbortError, если бюджет исчерпан или сигнал отменён. */
  throwIfExpired(context: string): void {
    if (this.aborted) {
      throw new AbortError(`${context} aborted`);
    }
    if (this.remainingMs() <= 0) {
      throw new TimeoutError(`${context} timed out after ${this.budgetMs}ms`);
    }
  }

  /** Асинхронная пауза не дольше оставшегося бюджета; отменяется сигналом. */
  async sleepWithin(context: string): Promise<void> {
    const remaining = this.remainingMs();
    this.throwIfExpired(context);
    const sleepMs = Math.min(remaining, 2000);
    await sleep(sleepMs, this.signal);
  }

  /** Отменить слушатель сигнала, если регистрировался (вызывать при освобождении). */
  dispose(): void {
    // Слушатель не регистрируется: проверки выполняются в явных точках ожидания.
  }
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new AbortError('sleep aborted'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new AbortError('sleep aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}


/**
 * Выполняет операцию в границах общего deadline: таймер на оставшийся бюджет
 * и AbortSignal отменяют ожидание результата. Операция продолжается в фоне,
 * её поздний результат игнорируется (ожидание уже завершено ошибкой).
 */
export async function withinBudget<T>(
  deadline: Deadline,
  operation: () => Promise<T>,
  where: string,
): Promise<T> {
  deadline.throwIfExpired(where);
  const signal = deadline.abortSignal;
  return new Promise<T>((resolve, reject) => {
    const remaining = deadline.remainingMs();
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      reject(new TimeoutError(`${where} exceeded the shared deadline`));
    }, remaining);
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new AbortError(`${where} aborted`));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    operation().then(
      (value) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        reject(toError(error));
      },
    );
  });
}

function toError(value: unknown): Error {
  if (value instanceof Error) return value;
  return new Error(String(value));
}
