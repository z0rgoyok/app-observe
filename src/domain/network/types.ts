/**
 * Публичные типы и ошибки network-модуля app-observe.
 * Никаких знаний о конкретном приложении, runtime или окружении.
 */


/** Одна строка заголовка; дубликаты сохраняются как отдельные строки. */
export interface HeaderLine {
  name: string;
  value: string;
}

export type BodyAvailabilityState = 'complete' | 'truncated';

export type BodyTruncationReason =
  | 'capture-limit'
  | 'evidence-budget'
  | 'partial'
  | 'none';

/** Структурный контракт захваченного тела (реализация — CapturedBody). */
export interface CapturedBodyLike {
  readonly side: 'request' | 'response';
  readonly availability: BodyAvailabilityState;
  readonly reason: BodyTruncationReason;
  readonly retainedBytes: number;
  /** Размер исходного тела, если известен (иначе null — chunked без длины). */
  readonly originalBytes: number | null;
  readonly complete: boolean;
  readonly contentType: string | null;
  readonly contentEncoding: string | null;
  bytes(): Uint8Array;
  text(): string;
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- generic для типизации payload тестом
  json<T = unknown>(): T;
}

export interface CapturedRequest {
  readonly startedSequence: number;
  readonly method: string;
  readonly url: string;
  readonly headers: readonly HeaderLine[];
  readonly body: CapturedBodyLike;
}

export interface CapturedResponse {
  readonly status: number;
  readonly headers: readonly HeaderLine[];
  readonly body: CapturedBodyLike;
}

export interface FailureInfo {
  readonly source: 'proxy-upstream' | 'client-proxy';
  readonly phase:
    | 'admission'
    | 'connect'
    | 'request'
    | 'response'
    | 'delivery'
    | 'upstream';
  readonly code: string;
  readonly message: string;
}

export interface DownstreamInfo {
  /** 'upstream' — статус/тело от upstream; 'proxy' — синтетический ответ observer. */
  readonly origin: 'upstream' | 'proxy';
  readonly status?: number | undefined;
  /** true — observer полностью доставил ответ на socket клиента. */
  readonly completed: boolean;
}

/**
 * Один завершённый обмен. response и failure могут присутствовать вместе
 * (headers получены, тело оборвалось). outcome === 'response' означает полный
 * upstream response, а не успешный бизнес-результат.
 */
export interface Exchange {
  readonly runId: string;
  readonly proxyInstanceId: string;
  readonly requestId: string;
  readonly request: CapturedRequest;
  readonly response?: CapturedResponse;
  readonly outcome: 'response' | 'transport-error' | 'aborted';
  readonly failure?: FailureInfo | undefined;
  readonly downstream: DownstreamInfo;
}

export interface StartDiagnostic {
  readonly requestId: string;
  readonly startedSequence: number;
  readonly method: string;
  readonly pathname: string;
}

export interface TerminalDiagnostic {
  readonly requestId: string;
  readonly startedSequence: number;
  readonly method: string;
  readonly pathname: string;
  readonly outcome: Exchange['outcome'];
  readonly status?: number | undefined;
}

export interface TimeoutDiagnostics {
  readonly matcherDescription: string;
  readonly started: readonly StartDiagnostic[];
  readonly terminals: readonly TerminalDiagnostic[];
}

/** Matcher: method/pathname — точные; query — точное совпадение; predicate — по копии запроса. */
export interface ExchangeMatcher {
  method?: string;
  /** Точный pathname; можно опустить, если достаточно predicate/method. */
  pathname?: string;
  query?: URLSearchParams | Record<string, string | readonly string[]>;
  predicate?: (request: CapturedRequest) => boolean | Promise<boolean>;
}

export interface CaptureOptions {
  timeoutMs?: number;
  signal?: AbortSignal | undefined;
}

export interface WatchNextOptions {
  timeoutMs?: number;
  signal?: AbortSignal | undefined;
}

export interface WatchHandle {
  /** Ближайший подходящий terminal exchange (однократно на watcher). */
  next(options?: WatchNextOptions): Promise<Exchange>;
  close(): void;
}

export interface RecorderIdentity {
  readonly runId: string;
  readonly proxyInstanceId: string;
}

// ---------------------------------------------------------------------------
// Ошибки network-модуля
import { TimeoutError } from '../../shared/deadline.js';

// ---------------------------------------------------------------------------

/** Истёк deadline наблюдения; это не ошибка сети приложения. */
export class NetworkTimeoutError extends TimeoutError {
  constructor(message: string, readonly diagnostics: TimeoutDiagnostics) {
    super(message);
    this.name = 'NetworkTimeoutError';
  }
}

/** Ошибка action в capture: действие не выполнено/упало; network не повторяется. */
export class ActionError extends Error {
  constructor(
    message: string,
    override readonly cause: unknown,
    readonly diagnostics: TimeoutDiagnostics,
  ) {
    super(message);
    this.name = 'ActionError';
  }
}

/** Очередь watcher переполнена: событие не пропущено молча, evidence потеряно явно. */
export class CaptureOverflowError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CaptureOverflowError';
  }
}

/** Превышен лимит одновременных watchers. */
export class WatcherLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WatcherLimitError';
  }
}

/** Recorder закрыт; ожидание больше не завершится. */
export class RecorderClosedError extends Error {
  constructor(message = 'recorder is closed') {
    super(message);
    this.name = 'RecorderClosedError';
  }
}

/** Watcher закрыт до получения события. */
export class WatcherClosedError extends Error {
  constructor(message = 'watcher is closed') {
    super(message);
    this.name = 'WatcherClosedError';
  }
}

/** Ошибка предметного predicate matcher'а (пробрасывается наблюдавшему). */
export class MatcherEvaluationError extends Error {
  constructor(
    message: string,
    readonly requestId: string,
    override readonly cause: unknown,
  ) {
    super(message);
    this.name = 'MatcherEvaluationError';
  }
}

/** Тело недоступно/обрезано: частичный capture не выдаётся за полный. */
export class BodyUnavailableError extends Error {
  constructor(
    message: string,
    readonly side: 'request' | 'response',
    readonly availability: BodyAvailabilityState,
    readonly reason: BodyTruncationReason,
  ) {
    super(message);
    this.name = 'BodyUnavailableError';
  }
}

/** Тело пустое (204/HEAD/нулевой body): json() явно сообщает empty-body. */
export class EmptyBodyError extends Error {
  constructor(message: string, readonly side: 'request' | 'response') {
    super(message);
    this.name = 'EmptyBodyError';
  }
}

/** Некорректный JSON: status/headers/raw bytes сохраняются; ошибка только при json(). */
export class JsonParseError extends Error {
  constructor(
    message: string,
    readonly side: 'request' | 'response',
    readonly excerpt: string,
    override readonly cause: unknown,
  ) {
    super(message);
    this.name = 'JsonParseError';
  }
}

/** Неподдерживаемая кодировка тела для text/json. */
export class UnsupportedEncodingError extends Error {
  constructor(message: string, readonly side: 'request' | 'response') {
    super(message);
    this.name = 'UnsupportedEncodingError';
  }
}

/** Лимит декодированного размера превышен (защита от сжатия-бомб). */
export class DecodeLimitExceededError extends Error {
  constructor(message: string, readonly side: 'request' | 'response') {
    super(message);
    this.name = 'DecodeLimitExceededError';
  }
}
