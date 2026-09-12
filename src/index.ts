/**
 * app-observe: лёгкий локальный observer реальных HTTP-обменов.
 * Точка входа '.' — только network recorder; UI/bridge — отдельные subpaths.
 */

export { startRecorder, Recorder, defaultRecorderLimits } from './infrastructure/network/recorder.js';
export type { RecorderLimits, RecorderOptions } from './infrastructure/network/recorder.js';
export { CapturedBody } from './infrastructure/network/body.js';
export type { CapturedBodyOptions } from './infrastructure/network/body.js';
export type {
  BodyAvailabilityState,
  BodyTruncationReason,
  CapturedBodyLike,
  CapturedRequest,
  CapturedResponse,
  CaptureOptions,
  DownstreamInfo,
  Exchange,
  ExchangeMatcher,
  FailureInfo,
  HeaderLine,
  RecorderIdentity,
  StartDiagnostic,
  TerminalDiagnostic,
  TimeoutDiagnostics,
  WatchHandle,
  WatchNextOptions,
} from './domain/network/types.js';
export {
  ActionError,
  BodyUnavailableError,
  CaptureOverflowError,
  DecodeLimitExceededError,
  EmptyBodyError,
  JsonParseError,
  MatcherEvaluationError,
  NetworkTimeoutError,
  RecorderClosedError,
  UnsupportedEncodingError,
  WatcherClosedError,
  WatcherLimitError,
} from './domain/network/types.js';
export { AbortError, TimeoutError } from './shared/deadline.js';
