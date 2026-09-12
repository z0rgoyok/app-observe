/** Public UI helpers. */
export { waitFor, act } from './application/ui.js';
export { ActionFailedError } from './domain/ui.js';
export type { Condition, ConditionContext, WaitOptions, ActResult } from './domain/ui.js';
export { AbortError, TimeoutError } from './shared/deadline.js';
