/**
 * Generic UI helpers: bounded condition polling поверх caller-defined
 * Condition. Никаких знаний о Flutter/bridge/network; отдельный entrypoint.
 */

import { AbortError, Deadline, TimeoutError, withinBudget } from './internal/deadline.js';

export { TimeoutError };
export { AbortError };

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

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_POLL_MS = 50;

/**
 * Ожидание условия: немедленная первая проверка, затем bounded polling до
 * единого deadline. Ошибки: TimeoutError/AbortError. Каждый read выполняется
 * в границах оставшегося бюджета: поздний результат read после истечения
 * deadline не принимается.
 */
export async function waitFor<T>(
  condition: Condition<T>,
  options: WaitOptions = {},
): Promise<T> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const deadline = new Deadline({ timeoutMs, signal: options.signal });
  const context = makeContext(deadline, options.signal);
  for (;;) {
    const where = `waitFor('${condition.description}')`;
    deadline.throwIfExpired(where);
    const value = await withinBudget(deadline, () => Promise.resolve(condition.read(context)), `${where} read`);
    if (condition.satisfied(value)) return value;
    await waitBounded(deadline, options.signal, where, DEFAULT_POLL_MS);
  }
}

/**
 * Выполняет action ровно один раз и затем ждёт условие нового состояния.
 * preflight фиксирует, было ли условие выполнено до action (priorSatisfied),
 * чтобы исходное состояние не выдавалось за доказательство перехода.
 * Ошибка action оборачивается в ActionFailedError и не повторяет ожидание.
 */
export async function act<T>(
  action: () => Promise<void>,
  options: WaitOptions & { until: Condition<T> },
): Promise<ActResult<T>> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const deadline = new Deadline({ timeoutMs, signal: options.signal });
  const context = makeContext(deadline, options.signal);
  const description = options.until.description;
  const where = (phase: string) => `act('${description}') ${phase}`;

  // Preflight в границах бюджета: истёкший preflight НЕ диспатчит action.
  let initial: T;
  try {
    initial = await withinBudget(
      deadline,
      () => Promise.resolve(options.until.read(context)),
      where('preflight read'),
    );
  } catch (error) {
    if (isBudgetError(error)) throw error;
    throw new ActionFailedError(
      `act('${description}') preflight read failed: ${(error as Error).message}`,
      error,
    );
  }
  const priorSatisfied = options.until.satisfied(initial);

  // Action выполняется в границах ТОГО ЖЕ deadline (не нового бюджета).
  try {
    await withinBudget(deadline, action, where('action'));
  } catch (error) {
    if (isBudgetError(error)) throw error;
    const causeMessage = error instanceof Error ? `: ${error.message}` : '';
    throw new ActionFailedError(
      `act('${description}') action failed; UI/network not repeated${causeMessage}`,
      error,
    );
  }

  for (;;) {
    deadline.throwIfExpired(where('observation'));
    const value = await withinBudget(
      deadline,
      () => Promise.resolve(options.until.read(context)),
      where('observation read'),
    );
    if (options.until.satisfied(value)) {
      return { value, priorSatisfied };
    }
    await waitBounded(deadline, options.signal, where('observation'), DEFAULT_POLL_MS);
  }
}

function isBudgetError(error: unknown): boolean {
  return (
    error instanceof TimeoutError ||
    (error instanceof Error && error.name === 'AbortError')
  );
}

/** Пауза до pollMs, но не дольше оставшегося бюджета; бросает при отмене. */
async function waitBounded(
  deadline: Deadline,
  signal: AbortSignal | undefined,
  where: string,
  pollMs: number,
): Promise<void> {
  deadline.throwIfExpired(where);
  const remaining = deadline.remainingMs();
  const waitMs = Math.min(pollMs, Math.max(1, remaining));
  await new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new AbortError(`${where} aborted`));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, waitMs);
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new AbortError(`${where} aborted`));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function makeContext(
  deadline: Deadline,
  signal?: AbortSignal,
): ConditionContext {
  return {
    remainingMs: () => deadline.remainingMs(),
    signal,
    throwIfExpired: (where) => {
      deadline.throwIfExpired(where);
    },
  };
}
