export interface ConditionContext {
  /** Оставшееся время общего deadline, мс. */
  remainingMs(): number;
  /** Оригинальный signal, если задан. */
  readonly signal?: AbortSignal | undefined;
  /** Бросает TimeoutError/AbortError при исчерпании/отмене. */
  throwIfExpired(where: string): void;
}

export interface Condition<T> {
  readonly description: string;
  read(context: ConditionContext): Promise<T> | T;
  satisfied(value: T): boolean;
}

export interface WaitOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface ActResult<T> {
  /** Первое свежее наблюдение после action, удовлетворяющее условию. */
  value: T;
  /** Условие уже выполнялось до action (не доказательство перехода). */
  priorSatisfied: boolean;
}

/** Ошибка action внутри act: action упал; ожидание не повторяется. */
export class ActionFailedError extends Error {
  constructor(
    message: string,
    override readonly cause: unknown,
  ) {
    super(message);
    this.name = 'ActionFailedError';
  }
}
