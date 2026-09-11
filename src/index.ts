/**
 * app-observe: лёгкий локальный observer реальных HTTP-обменов.
 * Точка входа '.' — только network recorder; UI/bridge — отдельные subpaths.
 */

export { startRecorder, Recorder, defaultRecorderLimits } from './network/recorder.js';
export type { RecorderLimits, RecorderOptions } from './network/recorder.js';
export { CapturedBody } from './network/body.js';
export type { CapturedBodyOptions } from './network/body.js';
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
} from './network/types.js';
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
} from './network/types.js';
export { AbortError, TimeoutError } from './internal/deadline.js';
