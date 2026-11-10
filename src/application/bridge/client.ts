import { BRIDGE_PROTOCOL_VERSION } from '../../protocol/generated/bridge-dtos.js';
import type { BridgeRequests, ObservationQueryDto } from '../../protocol/generated/bridge-dtos.js';
import { Deadline, sleep, withinBudget } from '../../shared/deadline.js';
import { BridgeNetworkProtocol } from './network.js';
import type {
  BindingActivationProof,
  BridgeNetworkStatusResult,
  NetworkAuthority,
  NetworkRoute,
  NetworkSessionBinding,
  PreflightExpectations,
  PreparedNetwork,
} from './network.js';
import type { Condition, ConditionContext } from '../../domain/ui.js';
import type {
  EmbeddedBridgeClientOptions,
  OperationOptions,
  BridgeHealth,
  UiNode,
  ScreenModel,
  ObservationKind,
  QueryObservation,
  ConditionOptions,
  AnyOfEntry,
  AnyOfObservation,
  TapSelector,
  TapResult,
  ScrollOptions,
  ScrollResult,
  WaitHealthOptions,
  EmbeddedBridgeClient,
  UiCondition,
} from '../../domain/bridge/types.js';
import {
  BridgeWireError,
  BridgePreflightError,
  BridgeInstanceMismatchError,
  BridgeEnvelopeError,
} from '../../domain/bridge/errors.js';
import {
  parseHealth,
  actionResult,
  matchesObservation,
  parseUiNode,
  scrollResult,
  isAvailabilityError,
  optionalString,
} from '../../infrastructure/bridge/wire.js';
import { wirePost } from '../../infrastructure/bridge/transport.js';
import type { WireBudget, WireResponse } from '../../infrastructure/bridge/transport.js';

export { BRIDGE_PROTOCOL_VERSION as EMBEDDED_BRIDGE_PROTOCOL_VERSION } from '../../protocol/generated/bridge-dtos.js';

const ENVELOPE_IDENTITY_FIELDS = ['backend', 'modelLevel', 'scope'] as const;

export function createEmbeddedBridgeClient(
  options: EmbeddedBridgeClientOptions,
): EmbeddedBridgeClient {
  return new EmbeddedBridgeClientImpl(options);
}

class EmbeddedBridgeClientImpl implements EmbeddedBridgeClient {
  private readonly base: URL;
  private readonly requestTimeoutMs: number;
  private readonly tapSettleMs: number;
  private readonly expectedProtocolVersion: string;
  private readonly configuredInstanceId: string | undefined;
  private instanceId: string | undefined;
  /** Общий deadline текущей операции (prepare/activate/preflight/waitHealth). */
  private opDeadline: Deadline | null = null;
  private readonly protocol: BridgeNetworkProtocol;

  constructor(options: EmbeddedBridgeClientOptions) {
    this.base = new URL(options.url.toString());
    if (this.base.protocol !== 'http:' && this.base.protocol !== 'https:') {
      throw new TypeError('bridge url must be http(s)');
    }
    this.requestTimeoutMs = options.requestTimeoutMs ?? 30_000;
    this.tapSettleMs = options.tapSettleMs ?? 0;
    if (!Number.isSafeInteger(this.tapSettleMs) || this.tapSettleMs < 0) throw new TypeError('tapSettleMs must be a non-negative integer');
    this.expectedProtocolVersion =
      options.protocolVersion ?? BRIDGE_PROTOCOL_VERSION;
    this.configuredInstanceId = options.expectedBridgeInstanceId;
    this.instanceId = options.expectedBridgeInstanceId;
    this.protocol = new BridgeNetworkProtocol(
      {
        post: (path, payload) => this.post(path, payload),
      },
      () => this.requireInstance(),
    );
  }

  reset(): void {
    this.instanceId = this.configuredInstanceId;
  }

  // -------------------------------------------------------------------------
  // health / waitHealth / preflight / prepare / activate
  // -------------------------------------------------------------------------

  async health(options: OperationOptions = {}): Promise<BridgeHealth> {
    return this.runOperation(options, async () => {
      const body = await this.post('/health', {}, { includeInstance: false });
      const health = parseHealth(body, this.expectedProtocolVersion);
      this.validateIdentity(health.bridgeInstanceId, '/health');
      return health;
    });
  }

  async waitHealth(options: WaitHealthOptions = {}): Promise<BridgeHealth> {
    return this.runOperation(options, async () => {
      // Локальная ссылка на общий deadline: фоновое продолжение операции
      // после внешнего reject ограничено тем же бюджетом (opDeadline в finally
      // уже очищен, но цикл обязан завершиться по собственному deadline).
      const deadline = this.opDeadline;
      if (deadline === null) {
        throw new BridgePreflightError('waitHealth requires an operation deadline');
      }
      for (;;) {
        deadline.throwIfExpired('waitHealth');
        try {
          const body = await this.post('/health', {}, { includeInstance: false });
          const health = parseHealth(body, this.expectedProtocolVersion);
          this.validateIdentity(health.bridgeInstanceId, '/health');
          return health;
        } catch (error) {
          if (isAvailabilityError(error)) {
            const remaining = deadline.remainingMs();
            await sleep(Math.max(1, Math.min(500, remaining)));
            continue;
          }
          throw error;
        }
      }
    });
  }

  async preflight(
    expectations: PreflightExpectations = {},
    options: OperationOptions = {},
  ): Promise<BridgeNetworkStatusResult> {
    return this.runOperation(options, () => this.protocol.preflight(expectations));
  }

  async prepareNetwork(
    options: {
      authority: NetworkAuthority;
      route: NetworkRoute;
      sessionBinding: NetworkSessionBinding;
      ttlMs: number;
    },
    operation: OperationOptions = {},
  ): Promise<PreparedNetwork> {
    return this.runOperation(operation, () => this.protocol.prepareNetwork(options));
  }

  async activate(
    options: {
      prepared: PreparedNetwork;
      baselineId: string;
      adapterId: string;
      mappingDigest: string;
    },
    operation: OperationOptions = {},
  ): Promise<BindingActivationProof> {
    return this.runOperation(operation, () => this.protocol.activate(options));
  }

  private validateIdentity(actual: string, where: string): void {
    if (this.instanceId === undefined) {
      this.instanceId = actual;
      return;
    }
    if (this.instanceId !== actual) {
      throw new BridgeInstanceMismatchError(
        `bridge instance changed (${where})`,
        this.instanceId,
        actual,
      );
    }
  }

  private requireInstance(): string {
    if (this.instanceId !== undefined) return this.instanceId;
    throw new BridgePreflightError(
      'bridge instance is unknown; call waitHealth()/preflight() first',
    );
  }

  /** Выполняет операцию в одном общем deadline; вложенные wire-запросы
   *  используют оставшийся бюджет (без нового полного таймаута на каждый). */
  private async runOperation<T>(
    options: OperationOptions,
    operation: () => Promise<T>,
  ): Promise<T> {
    const timeoutMs = options.timeoutMs ?? this.requestTimeoutMs;
    const deadline = new Deadline({ timeoutMs, signal: options.signal });
    const previous = this.opDeadline;
    this.opDeadline = deadline;
    try {
      return await withinBudget(deadline, operation, 'bridge operation');
    } finally {
      this.opDeadline = previous;
    }
  }

  // -------------------------------------------------------------------------
  // UI wire
  // -------------------------------------------------------------------------

  async snapshot(): Promise<ScreenModel> {
    const body = await this.post('/snapshot', {});
    const snapshotValue = body['snapshot'];
    if (typeof snapshotValue !== 'object' || snapshotValue === null) {
      throw new BridgeEnvelopeError('/snapshot response is missing snapshot object');
    }
    const snapshot = snapshotValue as Record<string, unknown>;
    const rootValue = snapshot['root'];
    if (typeof rootValue !== 'object' || rootValue === null) {
      throw new BridgeEnvelopeError(
        '/snapshot envelope is invalid: snapshot.root must be an object',
      );
    }
    return {
      screenId: optionalString(snapshot['screenId']),
      source: optionalString(snapshot['source']),
      capturedAtEpochMs:
        typeof snapshot['capturedAtEpochMs'] === 'number'
          ? snapshot['capturedAtEpochMs']
          : null,
      root: parseUiNode(rootValue as Record<string, unknown>),
    };
  }

  async snapshotRoot(): Promise<UiNode | null> {
    const model = await this.snapshot();
    return model.root;
  }

  text(value: string, options: ConditionOptions = {}): UiCondition {
    return this.condition('text', value, options);
  }

  contentDescription(value: string, options: ConditionOptions = {}): UiCondition {
    return this.condition('contentDescription', value, options);
  }

  testTag(value: string, options: ConditionOptions = {}): UiCondition {
    return this.condition('testTag', value, options);
  }

  private condition(
    kind: ObservationKind,
    value: string,
    options: ConditionOptions,
  ): UiCondition {
    if (value.length === 0) throw new TypeError('condition value must not be empty');
    const match = options.match ?? 'exact';
    const description = `${kind} ${match} '${value}'`;
    const queryId = `q-${kind}-${value}-${match}`;
    const condition: UiCondition = {
      description,
      __query: { kind, value, match },
      read: async (context?: ConditionContext): Promise<QueryObservation> => {
        const budget = this.budgetFromContext(context);
        const result = await this.observeOnce(
          [{ kind, value, match, normalizeWhitespace: true }],
          budget,
        );
        return {
          description,
          queryId,
          nodes: result[0] ?? [],
        };
      },
      satisfied: (observation: QueryObservation) =>
        matchesObservation(observation.nodes, value, options),
    };
    return condition;
  }

  anyOf(entries: readonly AnyOfEntry[]): Condition<AnyOfObservation> {
    if (entries.length === 0) throw new TypeError('anyOf requires at least one entry');
    const description = `anyOf(${entries
      .map((entry) => `${entry.name}:${entry.condition.description}`)
      .join(', ')})`;
    return {
      description,
      read: async (context?: ConditionContext): Promise<AnyOfObservation> => {
        const budget = this.budgetFromContext(context);
        const result = await this.observeOnce(
          entries.map((entry, index) => ({
            id: `any-${index}`,
            ...entry.condition.__query,
            normalizeWhitespace: true,
          })),
          budget,
        );
        return {
          branches: entries.map((entry, index) => ({
            name: entry.name,
            observation: {
              description: entry.condition.description,
              queryId: `any-${index}`,
              nodes: result[index] ?? [],
            },
          })),
        };
      },
      satisfied: (observation: AnyOfObservation): boolean => {
        for (const [index, branch] of observation.branches.entries()) {
          const entry = entries[index];
          if (entry !== undefined && entry.condition.satisfied(branch.observation)) {
            return true;
          }
        }
        return false;
      },
    };
  }

  /** Бюджет одного observe-запроса: остаток общего deadline UI-ожидания. */
  private budgetFromContext(context?: ConditionContext): WireBudget {
    if (context !== undefined) {
      const remaining = context.remainingMs();
      const signal = context.signal;
      if (Number.isFinite(remaining) && remaining > 0) {
        return {
          timeoutMs: Math.min(remaining, this.requestTimeoutMs),
          signal,
        };
      }
    }
    return { timeoutMs: this.requestTimeoutMs };
  }

  private async observeOnce(
    queries: Array<Omit<ObservationQueryDto, 'id'> & { id?: string }>,
    budget?: WireBudget,
  ): Promise<UiNode[][]> {
    const body = await this.post(
      '/observe',
      {
        queries: queries.map((query, index) => ({
          id: query.id ?? `q${index}`,
          kind: query.kind,
          value: query.value,
          match: query.match,
          normalizeWhitespace: query.normalizeWhitespace,
        })),
      },
      { budget },
    );
    const projections = body['projections'];
    if (!Array.isArray(projections)) {
      throw new BridgeEnvelopeError('/observe response is missing projections');
    }
    return projections.map((projection) => {
      const nodes = (projection as Record<string, unknown>)['nodes'];
      return Array.isArray(nodes)
        ? nodes.map((node) => parseUiNode(node as Record<string, unknown>))
        : [];
    });
  }

  async tap(selector: TapSelector): Promise<TapResult> {
    const body = await this.post('/tap-selector', {
      selector: { kind: selector.kind, value: selector.value },
    });
    const result = actionResult(body, 'tap');
    if (this.tapSettleMs > 0) await sleep(this.tapSettleMs);
    return result;
  }

  async setTextSelector(selector: TapSelector, text: string): Promise<TapResult> {
    const body = await this.post('/set-text-selector', {
      selector: { kind: selector.kind, value: selector.value },
      text,
    });
    return actionResult(body, 'setTextSelector');
  }

  async scrollToSelector(selector: TapSelector, options: ScrollOptions = {}): Promise<ScrollResult> {
    const body = await this.post('/scroll-to-selector', {
      selector: { kind: selector.kind, value: selector.value },
      gestureCap: options.gestureCap ?? 8,
      visibility: { kind: options.visibility ?? 'presented' },
      progressTimeoutMs: options.progressTimeoutMs ?? 1_000,
    });
    return scrollResult(body);
  }

  // -------------------------------------------------------------------------
  // Транспорт: deadline/AbortSignal на каждом запросе + envelope-валидация
  // -------------------------------------------------------------------------

  private async post<Path extends keyof BridgeRequests>(
    path: Path,
    payload: Omit<BridgeRequests[Path], 'timeoutMs' | 'expectedBridgeInstanceId'>,
    options: { includeInstance?: boolean | undefined; budget?: WireBudget | undefined } = {},
  ): Promise<Record<string, unknown>> {
    const includeInstance = options.includeInstance ?? true;
    const instance = includeInstance ? this.requireInstance() : undefined;
    const budget = options.budget ?? this.effectiveBudget();
    const wire = await wirePost(this.base, path, {
      ...payload,
      timeoutMs: this.requestTimeoutMs,
      ...(instance !== undefined ? { expectedBridgeInstanceId: instance } : {}),
    }, budget);
    if (wire.status >= 400) {
      throw this.wireError(wire, path);
    }
    if (includeInstance) {
      this.requireEnvelopeIdentity(wire.body, path);
    }
    const actualInstance = wire.body['bridgeInstanceId'];
    if (typeof actualInstance === 'string') {
      this.validateIdentity(actualInstance, path);
    }
    return wire.body;
  }

  /** Типизированная ошибка wire: error-envelope или HTTP-статус. */
  private wireError(wire: WireResponse, path: string): Error {
    const errorBody = wire.body['error'];
    if (errorBody && typeof errorBody === 'object') {
      const error = errorBody as Record<string, unknown>;
      const category = typeof error['category'] === 'string' ? error['category'] : null;
      const message =
        typeof error['message'] === 'string'
          ? error['message']
          : `bridge error (${category ?? 'unknown'})`;
      if (category === 'bridge-instance-mismatch') {
        return new BridgeInstanceMismatchError(
          `bridge instance mismatch: ${message}`,
          this.instanceId ?? 'unknown',
          'unknown',
        );
      }
      return new BridgeWireError(message, wire.status, category);
    }
    return new BridgeWireError(`bridge HTTP ${wire.status} for ${path}`, wire.status, null);
  }

  private requireEnvelopeIdentity(body: Record<string, unknown>, path: string): void {
    for (const field of ENVELOPE_IDENTITY_FIELDS) {
      if (typeof body[field] !== 'string' || body[field].length === 0) {
        throw new BridgeEnvelopeError(
          `bridge response to ${path} is missing identity envelope field '${field}'`,
        );
      }
    }
    if (typeof body['bridgeInstanceId'] !== 'string') {
      throw new BridgeEnvelopeError(
        `bridge response to ${path} is missing identity envelope field 'bridgeInstanceId'`,
      );
    }
  }

  /** Текущий бюджет: общий deadline операции либо requestTimeoutMs. */
  private effectiveBudget(): WireBudget {
    const deadline = this.opDeadline;
    if (deadline !== null) {
      return {
        timeoutMs: Math.max(1, deadline.remainingMs()),
        signal: deadline.abortSignal,
      };
    }
    return { timeoutMs: this.requestTimeoutMs };
  }

}

