/**
 * Bounded bridge network protocol (pinned protocol 17): typed status/register/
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

// ---------------------------------------------------------------------------
// Валидация wire-значений
// ---------------------------------------------------------------------------

function requiredString(body: Record<string, unknown>, key: string): string {
  const value = body[key];
  if (typeof value !== 'string' || value.length === 0) {
    throw new BridgeProtocolStateError(`bridge receipt field '${key}' is invalid`);
  }
  return value;
}

function requiredInt(body: Record<string, unknown>, key: string): number {
  const value = body[key];
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw new BridgeProtocolStateError(`bridge receipt field '${key}' is invalid`);
  }
  return value;
}

function optionalInt(body: Record<string, unknown>, key: string): number | null {
  const value = body[key];
  return typeof value === 'number' ? value : null;
}

function authorityFromWire(value: unknown): NetworkAuthority | null {
  if (typeof value !== 'object' || value === null) return null;
  const map = value as Record<string, unknown>;
  return {
    runId: requiredString(map, 'runId'),
    bindingId: requiredString(map, 'bindingId'),
    proxyInstanceId: requiredString(map, 'proxyInstanceId'),
  };
}

function routeFromWire(value: unknown): NetworkRoute | null {
  if (typeof value !== 'object' || value === null) return null;
  const map = value as Record<string, unknown>;
  const host = map['host'];
  const port = map['port'];
  if (typeof host !== 'string' || typeof port !== 'number') return null;
  return { host, port };
}

function sessionBindingFromWire(value: unknown): NetworkSessionBinding | null {
  if (typeof value !== 'object' || value === null) return null;
  const map = value as Record<string, unknown>;
  const fencingToken = map['fencingToken'];
  return {
    proxyInstanceId: requiredString(map, 'proxyInstanceId'),
    sessionId: requiredString(map, 'sessionId'),
    leaseId: requiredString(map, 'leaseId'),
    fencingToken: typeof fencingToken === 'number' ? fencingToken : -1,
    activationId: requiredString(map, 'activationId'),
  };
}

export function validateNetworkAuthority(value: NetworkAuthority): void {
  const identifier = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
  for (const field of [value.runId, value.bindingId, value.proxyInstanceId]) {
    if (!identifier.test(field)) {
      throw new BridgeProtocolStateError(
        `authority identifier '${field}' does not match stable identifier syntax`,
      );
    }
  }
}

export function validateSessionBinding(value: NetworkSessionBinding): void {
  const identifier = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
  for (const field of [
    value.proxyInstanceId,
    value.sessionId,
    value.leaseId,
    value.activationId,
  ]) {
    if (!identifier.test(field)) {
      throw new BridgeProtocolStateError(
        `sessionBinding identifier '${field}' does not match stable identifier syntax`,
      );
    }
  }
  if (!Number.isInteger(value.fencingToken) || value.fencingToken <= 0) {
    throw new BridgeProtocolStateError('fencingToken must be a positive integer');
  }
}

export function networkReceiptFromWire(body: Record<string, unknown>): NetworkReceipt {
  const rawState = requiredString(body, 'state');
  const knownStates: readonly NetworkBindingState[] = [
    'base',
    'quiesced',
    'bound',
    'terminalQuiesced',
    'restoreFailed',
    'terminalizationFailed',
    'terminated',
  ];
  if (!knownStates.includes(rawState as NetworkBindingState)) {
    throw new BridgeProtocolStateError(`unknown network binding state '${rawState}'`);
  }
  const tombstone = body['tombstone'];
  return {
    protocol: requiredString(body, 'protocol'),
    operation: requiredString(body, 'operation'),
    ready: body['ready'] === true,
    state: rawState as NetworkBindingState,
    authority: authorityFromWire(body['authority']),
    targetLocalFencingEpoch: requiredInt(body, 'targetLocalFencingEpoch'),
    routeRevision: requiredInt(body, 'routeRevision'),
    leaseRevision: requiredInt(body, 'leaseRevision'),
    leaseRemainingMs: optionalInt(body, 'leaseRemainingMs'),
    route: routeFromWire(body['route']),
    sessionBinding: sessionBindingFromWire(body['sessionBinding']),
    transitionHash: requiredString(body, 'transitionHash'),
    tombstone:
      typeof tombstone === 'object' && tombstone !== null
        ? (tombstone as Record<string, unknown>)
        : null,
  };
}

export function startBarrierStatusFromWire(
  body: Record<string, unknown>,
): StartBarrierStatus {
  const rawState = requiredString(body, 'state');
  const knownStates: readonly StartBarrierState[] = ['waiting', 'activated', 'closed'];
  if (!knownStates.includes(rawState as StartBarrierState)) {
    throw new BridgeProtocolStateError(`unknown start barrier state '${rawState}'`);
  }
  let activation: StartBarrierActivationInfo | null = null;
  const rawActivation = body['activation'];
  if (typeof rawActivation === 'object' && rawActivation !== null) {
    const map = rawActivation as Record<string, unknown>;
    activation = {
      baselineId: requiredString(map, 'baselineId'),
      adapterId: requiredString(map, 'adapterId'),
      mappingDigest: requiredString(map, 'mappingDigest'),
      networkTransitionHash:
        typeof map['networkTransitionHash'] === 'string'
          ? (map['networkTransitionHash'] as string)
          : undefined,
    };
  }
  return {
    protocol: requiredString(body, 'protocol'),
    operation: requiredString(body, 'operation'),
    ready: body['ready'] === true,
    state: rawState as StartBarrierState,
    activation,
  };
}

function authorityEqual(a: NetworkAuthority, b: NetworkAuthority): boolean {
  return (
    a.runId === b.runId &&
    a.bindingId === b.bindingId &&
    a.proxyInstanceId === b.proxyInstanceId
  );
}

function routeEqual(a: NetworkRoute, b: NetworkRoute): boolean {
  return a.host === b.host && a.port === b.port;
}

function sessionBindingEqual(
  a: NetworkSessionBinding,
  b: NetworkSessionBinding,
): boolean {
  return (
    a.proxyInstanceId === b.proxyInstanceId &&
    a.sessionId === b.sessionId &&
    a.leaseId === b.leaseId &&
    a.fencingToken === b.fencingToken &&
    a.activationId === b.activationId
  );
}

function activationEqual(
  a: StartBarrierActivationInfo,
  b: StartBarrierActivationInfo,
): boolean {
  return (
    a.baselineId === b.baselineId &&
    a.adapterId === b.adapterId &&
    a.mappingDigest === b.mappingDigest
  );
}

/**
 * Bounded protocol implementation. Экземпляр не делает I/O на создании;
 * каждое публичное действие принимает свой deadline (мс) и AbortSignal.
 */
export class BridgeNetworkProtocol {
  constructor(
    private readonly transport: BridgeWireTransport,
    private readonly instanceId: () => string,
  ) {}

  /** Read-only: network + start-barrier status. Без mutation. */
  async readStatus(): Promise<BridgeNetworkStatusResult> {
    const networkBody = await this.transport.post('/runtime-network/status', {});
    const network = networkReceiptFromWire(networkBody);
    const barrierBody = await this.transport.post('/runtime-start-barrier/status', {});
    const startBarrier = startBarrierStatusFromWire(barrierBody);
    return { network, startBarrier };
  }

  /**
   * Preflight: read-only статусы плюс сверка ожиданий. Ничего не мутирует.
   * Несовпадение ожиданий — typed ошибка с фактическими статусами.
   */
  async preflight(
    expectations: PreflightExpectations = {},
  ): Promise<BridgeNetworkStatusResult> {
    const result = await this.readStatus();
    this.assertExpectations(expectations, result);
    return result;
  }

  private assertExpectations(
    expectations: PreflightExpectations,
    result: BridgeNetworkStatusResult,
  ): void {
    const { network, startBarrier } = result;
    if (
      expectations.networkState !== undefined &&
      network.state !== expectations.networkState
    ) {
      throw new BridgePreconditionError(
        `network state ${network.state} != expected ${expectations.networkState}`,
      );
    }
    if (
      expectations.authority !== undefined &&
      ((network.authority === null) !== (expectations.authority === null) ||
        (network.authority !== null &&
          expectations.authority !== null &&
          !authorityEqual(network.authority, expectations.authority)))
    ) {
      throw new BridgePreconditionError('network authority does not match expectation');
    }
    if (
      expectations.route !== undefined &&
      ((network.route === null) !== (expectations.route === null) ||
        (network.route !== null &&
          expectations.route !== null &&
          !routeEqual(network.route, expectations.route)))
    ) {
      throw new BridgePreconditionError('network route does not match expectation');
    }
    if (
      expectations.sessionBinding !== undefined &&
      ((network.sessionBinding === null) !== (expectations.sessionBinding === null) ||
        (network.sessionBinding !== null &&
          expectations.sessionBinding !== null &&
          !sessionBindingEqual(network.sessionBinding, expectations.sessionBinding)))
    ) {
      throw new BridgePreconditionError(
        'network sessionBinding does not match expectation',
      );
    }
    if (
      expectations.startBarrierState !== undefined &&
      startBarrier.state !== expectations.startBarrierState
    ) {
      throw new BridgePreconditionError(
        `start barrier state ${startBarrier.state} != expected ${expectations.startBarrierState}`,
      );
    }
    if (
      expectations.activatedMapping !== undefined &&
      ((startBarrier.activation === null) !==
        (expectations.activatedMapping === null) ||
        (startBarrier.activation !== null &&
          expectations.activatedMapping !== null &&
          !activationEqual(startBarrier.activation, expectations.activatedMapping)))
    ) {
      throw new BridgePreconditionError(
        'start barrier activation mapping does not match expectation',
      );
    }
  }

  /**
   * register → quiesce → bind одной bounded последовательностью.
   * Никогда не активирует start barrier. Уже bound тем же authority/route/
   * sessionBinding — reconciliation без mutation; чужой binding — ошибка.
   */
  async prepareNetwork(
    options: {
      authority: NetworkAuthority;
      route: NetworkRoute;
      sessionBinding: NetworkSessionBinding;
      ttlMs: number;
    },
  ): Promise<PreparedNetwork> {
    validateNetworkAuthority(options.authority);
    validateSessionBinding(options.sessionBinding);
    if (options.route.port <= 0 || options.route.port > 65535) {
      throw new BridgeProtocolStateError('route port is invalid');
    }
    const { network } = await this.readStatus();
    const instanceId = this.instanceId();
    if (network.state === 'bound') {
      if (
        network.authority !== null &&
        network.route !== null &&
        network.sessionBinding !== null &&
        authorityEqual(network.authority, options.authority) &&
        routeEqual(network.route, options.route) &&
        sessionBindingEqual(network.sessionBinding, options.sessionBinding)
      ) {
        // Полное совпадение: повторная подготовка без mutation.
        return {
          instanceId,
          authority: options.authority,
          route: options.route,
          sessionBinding: options.sessionBinding,
          targetLocalFencingEpoch: network.targetLocalFencingEpoch,
          routeRevision: network.routeRevision,
          receipt: network,
        };
      }
      throw new BridgeForeignBindingError(
        'network is already bound by another authority/route/sessionBinding',
        network,
      );
    }
    if (
      network.authority !== null &&
      !authorityEqual(network.authority, options.authority)
    ) {
      throw new BridgeForeignBindingError(
        `network is owned by another authority (state ${network.state})`,
        network,
      );
    }
    if (
      network.authority !== null &&
      authorityEqual(network.authority, options.authority) &&
      network.state !== 'base'
    ) {
      // Промежуточное состояние нашей authority: не повторяем mutation вслепую.
      throw new BridgePartialReceiptError(
        `network is in intermediate state '${network.state}' for the same authority; a previous mutation receipt was lost`,
        'prepareNetwork',
        network,
      );
    }

    // base (или base c нашей authority после потерянного register-response).
    let register: NetworkReceipt;
    try {
      register = await this.mutation('/runtime-network/register', {
        authority: options.authority,
        ttlMs: options.ttlMs,
      });
    } catch (error) {
      throw new BridgePartialReceiptError(
        `register mutation response lost: ${(error as Error).message}`,
        'register',
        network,
      );
    }
    const epoch = register.targetLocalFencingEpoch;
    let revision = register.routeRevision;
    let quiesce: NetworkReceipt;
    try {
      quiesce = await this.mutation('/runtime-network/quiesce', {
        authority: options.authority,
        targetLocalFencingEpoch: epoch,
        expectedRouteRevision: revision,
      });
    } catch (error) {
      throw new BridgePartialReceiptError(
        `quiesce mutation response lost: ${(error as Error).message}`,
        'quiesce',
        register,
      );
    }
    revision = quiesce.routeRevision;
    let bind: NetworkReceipt;
    try {
      bind = await this.mutation('/runtime-network/bind', {
        authority: options.authority,
        targetLocalFencingEpoch: epoch,
        expectedRouteRevision: revision,
        route: options.route,
        sessionBinding: options.sessionBinding,
      });
    } catch (error) {
      throw new BridgePartialReceiptError(
        `bind mutation response lost: ${(error as Error).message}`,
        'bind',
        quiesce,
      );
    }
    if (bind.state !== 'bound') {
      throw new BridgePartialReceiptError(
        `bind receipt reported state '${bind.state}' instead of 'bound'`,
        'bind',
        bind,
      );
    }
    return {
      instanceId,
      authority: options.authority,
      route: options.route,
      sessionBinding: options.sessionBinding,
      targetLocalFencingEpoch: epoch,
      routeRevision: bind.routeRevision,
      receipt: bind,
    };
  }

  private async mutation(
    path: string,
    payload: Record<string, unknown>,
  ): Promise<NetworkReceipt> {
    const body = await this.transport.post(path, payload);
    return networkReceiptFromWire(body);
  }

  /**
   * Активирует start barrier для уже подготовленной сети. Уже activated тем же
   * mapping — proof без mutation; activated чужим/недоказанным — ошибка.
   */
  async activate(
    options: {
      prepared: PreparedNetwork;
      baselineId: string;
      adapterId: string;
      mappingDigest: string;
    },
  ): Promise<BindingActivationProof> {
    const { network, startBarrier } = await this.readStatus();
    const currentInstance = this.instanceId();
    if (currentInstance !== options.prepared.instanceId) {
      throw new BridgePreconditionError(
        `prepared network belongs to bridge instance '${options.prepared.instanceId}' but current instance is '${currentInstance}'; activation refused (stale PreparedNetwork)`,
      );
    }
    if (network.state !== 'bound') {
      throw new BridgePreconditionError(
        `network state is '${network.state}', activation requires 'bound'`,
      );
    }
    if (
      network.authority === null ||
      !authorityEqual(network.authority, options.prepared.authority) ||
      network.route === null ||
      !routeEqual(network.route, options.prepared.route) ||
      network.sessionBinding === null ||
      !sessionBindingEqual(network.sessionBinding, options.prepared.sessionBinding)
    ) {
      throw new BridgePreconditionError(
        'network binding does not match prepared network; activation refused',
      );
    }
    if (network.targetLocalFencingEpoch !== options.prepared.targetLocalFencingEpoch) {
      throw new BridgePreconditionError(
        `fencing epoch mismatch: current ${network.targetLocalFencingEpoch} != prepared ${options.prepared.targetLocalFencingEpoch}`,
      );
    }
    if (network.routeRevision !== options.prepared.routeRevision) {
      throw new BridgePreconditionError(
        `route revision mismatch: current ${network.routeRevision} != prepared ${options.prepared.routeRevision}`,
      );
    }
    if (network.transitionHash !== options.prepared.receipt.transitionHash) {
      throw new BridgePreconditionError(
        'network transition hash does not match prepared network receipt; activation refused',
      );
    }
    const expected: StartBarrierActivationInfo = {
      baselineId: options.baselineId,
      adapterId: options.adapterId,
      mappingDigest: options.mappingDigest,
    };
    if (startBarrier.state === 'closed') {
      throw new BridgeTerminalStateError(
        'start barrier is closed',
        startBarrier.activation ? 'closed' : 'closed',
      );
    }
    if (startBarrier.state === 'activated') {
      const activation = startBarrier.activation;
      if (activation === null) {
        throw new BridgeAlreadyActivatedError(
          'start barrier is activated but activation proof is unavailable',
          null,
        );
      }
      if (!activationEqual(activation, expected)) {
        throw new BridgeAlreadyActivatedError(
          'start barrier is already activated by another mapping',
          activation,
        );
      }
      // Proof обязан соответствовать ТЕКУЩЕМУ network transition.
      this.assertActivationProof(activation, network);
      return { networkReceipt: network, startBarrierStatus: startBarrier };
    }
    const body = await this.transport.post('/runtime-start-barrier/activate', {
      baselineId: options.baselineId,
      adapterId: options.adapterId,
      mappingDigest: options.mappingDigest,
    }).catch((error: unknown) => {
      throw new BridgePartialReceiptError(
        `activate mutation response lost: ${(error as Error).message}`,
        'activate',
        startBarrier,
      );
    });
    const activated = startBarrierStatusFromWire(body);
    if (activated.state !== 'activated') {
      throw new BridgePartialReceiptError(
        `activate receipt reported state '${activated.state}' instead of 'activated'`,
        'activate',
        activated,
      );
    }
    if (
      activated.activation === null ||
      !activationEqual(activated.activation, expected)
    ) {
      throw new BridgePreconditionError(
        'activate receipt does not carry the expected mapping proof',
      );
    }
    this.assertActivationProof(activated.activation, network);
    return { networkReceipt: network, startBarrierStatus: activated };
  }

  private assertActivationProof(
    activation: StartBarrierActivationInfo,
    network: NetworkReceipt,
  ): void {
    if (
      activation.networkTransitionHash !== undefined &&
      activation.networkTransitionHash !== network.transitionHash
    ) {
      throw new BridgePreconditionError(
        'activation proof networkTransitionHash does not match current network transition hash',
      );
    }
  }
}
