import { AbortError, Deadline, TimeoutError, withinBudget } from './deadline.js';
import { ActionFailedError } from './condition.js';
import type { ActResult, Condition, ConditionContext, WaitOptions } from './condition.js';

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_POLL_MS = 50;

export async function waitFor<T>(
  condition: Condition<T>,
  options: WaitOptions = {},
): Promise<T> {
  const deadline = new Deadline({
    timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    signal: options.signal,
  });
  const context = makeContext(deadline);
  for (;;) {
    const where = `waitFor('${condition.description}')`;
    deadline.throwIfExpired(where);
    const value = await withinBudget(
      deadline,
      () => Promise.resolve(condition.read(context)),
      `${where} read`,
    );
    if (condition.satisfied(value)) return value;
    await waitBounded(deadline, options.signal, where, DEFAULT_POLL_MS);
  }
}

export async function act<T>(
  action: () => Promise<void>,
  options: WaitOptions & { until: Condition<T> },
): Promise<ActResult<T>> {
  const deadline = new Deadline({
    timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    signal: options.signal,
  });
  const context = makeContext(deadline);
  const description = options.until.description;
  const where = (phase: string): string => `act('${description}') ${phase}`;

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
      `act('${description}') preflight read failed: ${errorMessage(error)}`,
      error,
    );
  }
  const priorSatisfied = options.until.satisfied(initial);

  try {
    await withinBudget(deadline, action, where('action'));
  } catch (error) {
    if (isBudgetError(error)) throw error;
    throw new ActionFailedError(
      `act('${description}') action failed; UI/network not repeated: ${errorMessage(error)}`,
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

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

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

function makeContext(deadline: Deadline): ConditionContext {
  return {
    remainingMs: () => deadline.remainingMs(),
    signal: deadline.abortSignal,
    throwIfExpired: (where) => {
      deadline.throwIfExpired(where);
    },
  };
}
