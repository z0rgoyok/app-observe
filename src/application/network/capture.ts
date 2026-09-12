/**
 * Watcher/capture менеджер: синхронная регистрация до action, bounded очереди,
 * единый deadline/отмена, однократная доставка terminal exchange на watcher.
 * Network-события приходят от recorder; matcher фильтрует по копии запроса.
 */

import { AbortError, Deadline, TimeoutError, withinBudget } from '../../shared/deadline.js';
import {
  ActionError,
  CaptureOverflowError,
  MatcherEvaluationError,
  NetworkTimeoutError,
  RecorderClosedError,
  WatcherClosedError,
  WatcherLimitError,
} from '../../domain/network/types.js';
import type {
  CapturedRequest,
  CaptureOptions,
  Exchange,
  ExchangeMatcher,
  StartDiagnostic,
  TerminalDiagnostic,
  TimeoutDiagnostics,
  WatchHandle,
  WatchNextOptions,
} from '../../domain/network/types.js';

export interface WatcherManagerOptions {
  runId: string;
  proxyInstanceId: string;
  watcherLimit: number;
  queueLimit: number;
  defaultTimeoutMs: number;
}

interface PendingNext {
  resolve(exchange: Exchange): void;
  reject(error: unknown): void;
  cleanup(): void;
}

/**
 * Менеджер watchers одного recorder. Регистрация атомарна в JS event loop;
 * terminal, наступивший после регистрации, доставляется даже если watcher ещё
 * не вызвал next() (bounded очередь). Watchers не крадут события друг у друга.
 */
export class WatcherManager {
  private readonly watchers = new Set<InternalWatcher>();
  private readonly recentStarts: StartDiagnostic[] = [];
  private readonly recentTerminals: TerminalDiagnostic[] = [];
  private closed = false;
  private closeReason: unknown = new RecorderClosedError();

  constructor(private readonly options: WatcherManagerOptions) {}

  get runId(): string {
    return this.options.runId;
  }

  get proxyInstanceId(): string {
    return this.options.proxyInstanceId;
  }

  defaultTimeoutMs(): number {
    return this.options.defaultTimeoutMs;
  }

  startedDiagnostics(): readonly StartDiagnostic[] {
    return this.recentStarts.slice();
  }

  terminalDiagnostics(): readonly TerminalDiagnostic[] {
    return this.recentTerminals.slice();
  }

  /** Менеджер закрыт (recorder teardown); все ожидания завершаются ошибкой. */
  shutdown(reason: unknown): void {
    if (this.closed) return;
    this.closed = true;
    this.closeReason = reason;
    for (const watcher of [...this.watchers]) {
      watcher.shutdown(reason);
    }
    this.watchers.clear();
  }

  register(matcher: ExchangeMatcher, watermark: number): InternalWatcher {
    if (this.closed) throw this.closeReason;
    if (this.watchers.size >= this.options.watcherLimit) {
      throw new WatcherLimitError(
        `watcher limit (${this.options.watcherLimit}) reached; close unused watchers first`,
      );
    }
    const watcher = new InternalWatcher(this, matcher, watermark, this.options.queueLimit);
    this.watchers.add(watcher);
    return watcher;
  }

  release(watcher: InternalWatcher): void {
    if (!this.watchers.delete(watcher)) return;
    watcher.released();
  }

  recordStart(diagnostic: StartDiagnostic): void {
    this.recentStarts.push(diagnostic);
    if (this.recentStarts.length > 64) this.recentStarts.shift();
  }

  /** Доставка terminal exchange всем watchers в порядке завершения. */
  async deliverTerminal(exchange: Exchange): Promise<void> {
    this.recentTerminals.push({
      requestId: exchange.requestId,
      startedSequence: exchange.request.startedSequence,
      method: exchange.request.method,
      pathname: exchange.request.url,
      outcome: exchange.outcome,
      status: exchange.response?.status ?? exchange.downstream.status,
    });
    if (this.recentTerminals.length > 64) this.recentTerminals.shift();
    for (const watcher of [...this.watchers]) {
      await watcher.deliver(exchange);
    }
  }

  diagnostics(matcherDescription: string): TimeoutDiagnostics {
    return {
      matcherDescription,
      started: this.recentStarts.slice(),
      terminals: this.recentTerminals.slice(),
    };
  }
}

class InternalWatcher {
  readonly watermark: number;
  readonly matcherDescription: string;
  private readonly queue: Exchange[] = [];
  private pending: PendingNext[] = [];
  private fatalError: unknown = null;
  private closed = false;

  constructor(
    private readonly manager: WatcherManager,
    private readonly matcher: ExchangeMatcher,
    watermark: number,
    private readonly queueLimit: number,
  ) {
    this.watermark = watermark;
    this.matcherDescription = describeMatcher(matcher);
  }

  /** Terminal пришёл; фильтр по watermark и matcher. */
  async deliver(exchange: Exchange): Promise<void> {
    if (this.closed) return;
    if (exchange.request.startedSequence <= this.watermark) return;
    let matched: boolean;
    try {
      matched = await matches(this.matcher, exchange.request);
    } catch (error) {
      this.fail(
        new MatcherEvaluationError(
          `matcher predicate failed for request ${exchange.requestId}: ${(error as Error).message}`,
          exchange.requestId,
          error,
        ),
      );
      return;
    }
    if (!matched) return;
    this.enqueueOrResolve(exchange);
  }

  private enqueueOrResolve(exchange: Exchange): void {
    const pending = this.pending.shift();
    if (pending) {
      pending.cleanup();
      pending.resolve(exchange);
      return;
    }
    if (this.queue.length >= this.queueLimit) {
      this.fail(
        new CaptureOverflowError(
          `watcher queue overflow (limit ${this.queueLimit}): exchange ${exchange.requestId} not queued; evidence lost explicitly`,
        ),
      );
      return;
    }
    this.queue.push(exchange);
  }

  /** Ближайший подходящий terminal exchange (однократно). */
  next(options?: WatchNextOptions): Promise<Exchange> {
    if (this.closed) {
      return Promise.reject(new WatcherClosedError());
    }
    if (this.fatalError) {
      const error = this.fatalError;
      this.fatalError = null;
      return Promise.reject(toError(error));
    }
    const queued = this.queue.shift();
    if (queued) return Promise.resolve(queued);

    const timeoutMs = options?.timeoutMs ?? this.manager.defaultTimeoutMs();
    const deadline = new Deadline({ timeoutMs, signal: options?.signal });
    return this.nextWithDeadline(deadline);
  }

  /**
   * Ожидание в границах переданного (общего) deadline. Используется capture:
   * action и observation делят один бюджет, а не перезапускают новый.
   */
  nextWithDeadline(deadline: Deadline): Promise<Exchange> {
    if (this.closed) {
      return Promise.reject(new WatcherClosedError());
    }
    if (this.fatalError) {
      const error = this.fatalError;
      this.fatalError = null;
      return Promise.reject(toError(error));
    }
    const queued = this.queue.shift();
    if (queued) return Promise.resolve(queued);
    const signal = deadline.abortSignal;
    const timeoutMs = deadline.remainingMs();
    return new Promise<Exchange>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.removePending(entry);
        reject(
          new NetworkTimeoutError(
            `no matching exchange within shared deadline (watcher watermark ${this.watermark}, matcher ${this.matcherDescription})`,
            this.manager.diagnostics(this.matcherDescription),
          ),
        );
      }, timeoutMs);
      const onAbort = (): void => {
        clearTimeout(timer);
        this.removePending(entry);
        reject(new AbortError(`waiting for exchange aborted (${this.matcherDescription})`));
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      const entry: PendingNext = {
        resolve: (exchange) => {
          clearTimeout(timer);
          signal?.removeEventListener('abort', onAbort);
          resolve(exchange);
        },
        reject: (error) => {
          clearTimeout(timer);
          signal?.removeEventListener('abort', onAbort);
          reject(toError(error));
        },
        cleanup: () => {
          clearTimeout(timer);
          signal?.removeEventListener('abort', onAbort);
        },
      };
      this.pending.push(entry);
    });
  }

  private removePending(entry: PendingNext): void {
    const index = this.pending.indexOf(entry);
    if (index >= 0) this.pending.splice(index, 1);
  }

  /** Фатальная ошибка watcher'а: все ожидающие и последующие next() получают её. */
  private fail(error: unknown): void {
    this.fatalError = error;
    const pending = this.pending.splice(0);
    for (const entry of pending) {
      entry.cleanup();
      entry.reject(error);
    }
  }

  released(): void {
    if (this.closed) return;
    this.closed = true;
    const pending = this.pending.splice(0);
    for (const entry of pending) {
      entry.cleanup();
      entry.reject(new WatcherClosedError());
    }
  }

  shutdown(reason: unknown): void {
    if (this.closed) return;
    this.closed = true;
    const pending = this.pending.splice(0);
    for (const entry of pending) {
      entry.cleanup();
      entry.reject(reason);
    }
  }
}

export function describeMatcher(matcher: ExchangeMatcher): string {
  const parts = [matcher.method ?? '*', matcher.pathname ?? '*'];
  if (matcher.query) parts.push('query');
  if (matcher.predicate) parts.push('predicate');
  return parts.join(' ');
}

async function matches(
  matcher: ExchangeMatcher,
  request: CapturedRequest,
): Promise<boolean> {
  if (matcher.method && matcher.method.toUpperCase() !== request.method.toUpperCase()) {
    return false;
  }
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return false;
  }
  if (matcher.pathname !== undefined && url.pathname !== matcher.pathname) {
    return false;
  }
  if (matcher.query && !queryEquals(url.searchParams, matcher.query)) return false;
  if (matcher.predicate && !(await matcher.predicate(request))) return false;
  return true;
}

function queryEquals(
  actual: URLSearchParams,
  expected: URLSearchParams | Record<string, string | readonly string[]>,
): boolean {
  const expectedParams = new URLSearchParams();
  if (expected instanceof URLSearchParams) {
    for (const [key, value] of expected) expectedParams.append(key, value);
  } else {
    for (const [key, rawValue] of Object.entries(expected)) {
      for (const value of typeof rawValue === 'string' ? [rawValue] : rawValue) {
        expectedParams.append(key, value);
      }
    }
  }
  const encode = (entry: [string, string]): string => `${entry[0]}\u0000${entry[1]}`;
  const actualEntries = [...actual.entries()].map(encode).sort();
  const expectedEntries = [...expectedParams.entries()].map(encode).sort();
  if (actualEntries.length !== expectedEntries.length) return false;
  for (let i = 0; i < actualEntries.length; i += 1) {
    if (actualEntries[i] !== expectedEntries[i]) return false;
  }
  return true;
}

/** Публичный capture/watch API одного recorder. */
export class CaptureController {
  private nextWatermark = 0;

  constructor(private readonly manager: WatcherManager) {}

  /** Текущий watermark: все запросы, начатые до регистрации, исключаются. */
  get watermark(): number {
    return this.nextWatermark;
  }

  /** Recorder вызывает при приёме каждого нового запроса (до присвоения ID). */
  advanceWatermark(): number {
    this.nextWatermark += 1;
    return this.nextWatermark;
  }

  /**
   * Однократная композиция: observer регистрируется до action, action
   * выполняется ровно один раз, подписка снимается в finally. Action и
   * observation разделяют ОДИН deadline: таймаут action не даёт нового
   * полного бюджета ожиданию. Pre-aborted signal не диспатчит action.
   */
  async capture(
    matcher: ExchangeMatcher,
    action: () => Promise<void>,
    options?: CaptureOptions,
  ): Promise<Exchange> {
    const timeoutMs = options?.timeoutMs ?? this.manager.defaultTimeoutMs();
    const deadline = new Deadline({ timeoutMs, signal: options?.signal });
    const watcher = this.manager.register(matcher, this.watermark);
    try {
      try {
        await withinBudget(deadline, action, 'capture action');
      } catch (error) {
        if (error instanceof TimeoutError) {
          throw new NetworkTimeoutError(
            `capture deadline (${timeoutMs}ms) exceeded during action (${watcher.matcherDescription})`,
            this.manager.diagnostics(watcher.matcherDescription),
          );
        }
        if (error instanceof Error && error.name === 'AbortError') {
          throw error;
        }
        throw new ActionError(
          `capture action failed (${watcher.matcherDescription}); network exchange was not repeated: ${(error as Error).message}`,
          error,
          this.manager.diagnostics(watcher.matcherDescription),
        );
      }
      return await watcher.nextWithDeadline(deadline);
    } finally {
      this.manager.release(watcher);
    }
  }

  /** Синхронная регистрация watcher'а для нескольких запросов. */
  watch(matcher: ExchangeMatcher): WatchHandle {
    const watcher = this.manager.register(matcher, this.watermark);
    let closed = false;
    return {
      next: (options?: WatchNextOptions) => {
        if (closed) return Promise.reject(new WatcherClosedError());
        return watcher.next(options);
      },
      close: () => {
        if (closed) return;
        closed = true;
        this.manager.release(watcher);
      },
    };
  }

  shutdown(reason: unknown): void {
    this.manager.shutdown(reason);
  }
}

function toError(value: unknown): Error {
  if (value instanceof Error) return value;
  return new Error(String(value));
}
