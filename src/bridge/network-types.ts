/**
 * Bounded bridge network protocol (pinned protocol 18): typed status/register/
 * quiesce/bind/start-barrier activate поверх общего wire transport.
 *
 * Модуль не владеет fetch/envelope: transport внедряется клиентом. Никаких
 * значений конкретного приложения, env-переменных, endpoint'ов или ролей.
 * Никакого автоматического повтора mutation, rollback/restore/recovery:
 * потерянный ответ или partial failure дают typed ошибку с последним
 * подтверждённым receipt/phase.
 */

export interface BridgeWireTransport {
  /**
   * POST JSON по path; ответ уже разобран и envelope-валидирован
   * (backend/modelLevel/scope/bridgeInstanceId), instance-сверка выполнена.
   * Ошибки wire/envelope/instance — typed исключения модуля embedded-bridge.
   */
  post(path: string, payload: Record<string, unknown>): Promise<Record<string, unknown>>;
}

export const BRIDGE_NETWORK_CAPABILITY = 'run-scoped-application-network-binding-v1';
export const BRIDGE_START_BARRIER_CAPABILITY = 'run-scoped-application-start-barrier-v1';

export type NetworkBindingState =
  | 'base'
  | 'quiesced'
  | 'bound'
  | 'terminalQuiesced'
  | 'restoreFailed'
  | 'terminalizationFailed'
  | 'terminated';

export interface NetworkAuthority {
  runId: string;
  bindingId: string;
  proxyInstanceId: string;
}

export interface NetworkRoute {
  host: string;
  port: number;
}

export interface NetworkSessionBinding {
  proxyInstanceId: string;
  sessionId: string;
  leaseId: string;
  fencingToken: number;
  activationId: string;
}

export interface NetworkReceipt {
  readonly protocol: string;
  readonly operation: string;
  readonly ready: boolean;
  readonly state: NetworkBindingState;
  readonly authority: NetworkAuthority | null;
  readonly targetLocalFencingEpoch: number;
  readonly routeRevision: number;
  readonly leaseRevision: number;
  readonly leaseRemainingMs: number | null;
  readonly route: NetworkRoute | null;
  readonly sessionBinding: NetworkSessionBinding | null;
  readonly transitionHash: string;
  readonly tombstone: Record<string, unknown> | null;
}

export type StartBarrierState = 'waiting' | 'activated' | 'closed';

export interface StartBarrierActivationInfo {
  baselineId: string;
  adapterId: string;
  mappingDigest: string;
  /** Привязка activation к текущему network transition (если в receipt есть). */
  networkTransitionHash?: string | undefined;
}

export interface StartBarrierStatus {
  readonly protocol: string;
  readonly operation: string;
  readonly ready: boolean;
  readonly state: StartBarrierState;
  readonly activation: StartBarrierActivationInfo | null;
}

/** Результат prepareNetwork: все значения для activate берутся из него. */
export interface PreparedNetwork {
  readonly instanceId: string;
  readonly authority: NetworkAuthority;
  readonly route: NetworkRoute;
  readonly sessionBinding: NetworkSessionBinding;
  readonly targetLocalFencingEpoch: number;
  readonly routeRevision: number;
  readonly receipt: NetworkReceipt;
}

/** Proof активации: network receipt + start-barrier receipt. */
export interface BindingActivationProof {
  readonly networkReceipt: NetworkReceipt;
  readonly startBarrierStatus: StartBarrierStatus;
}

export interface BridgeNetworkStatusResult {
  readonly network: NetworkReceipt;
  readonly startBarrier: StartBarrierStatus;
}

export interface PreflightExpectations {
  readonly networkState?: NetworkBindingState;
  readonly authority?: NetworkAuthority | null;
  readonly route?: NetworkRoute | null;
  readonly sessionBinding?: NetworkSessionBinding | null;
  readonly startBarrierState?: StartBarrierState;
  readonly activatedMapping?: StartBarrierActivationInfo | null;
}

// ---------------------------------------------------------------------------
// Ошибки протокола
// ---------------------------------------------------------------------------

export class BridgeProtocolStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BridgeProtocolStateError';
  }
}

export class BridgeForeignBindingError extends Error {
  constructor(
    message: string,
    readonly current: NetworkReceipt,
  ) {
    super(message);
    this.name = 'BridgeForeignBindingError';
  }
}

export class BridgePreconditionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BridgePreconditionError';
  }
}

export class BridgePartialReceiptError extends Error {
  constructor(
    message: string,
    readonly phase: string,
    readonly lastConfirmed: NetworkReceipt | StartBarrierStatus,
  ) {
    super(message);
    this.name = 'BridgePartialReceiptError';
  }
}

export class BridgeAlreadyActivatedError extends Error {
  constructor(
    message: string,
    readonly activation: StartBarrierActivationInfo | null,
  ) {
    super(message);
    this.name = 'BridgeAlreadyActivatedError';
  }
}

export class BridgeTerminalStateError extends Error {
  constructor(
    message: string,
    readonly reason: string,
  ) {
    super(message);
    this.name = 'BridgeTerminalStateError';
  }
}
