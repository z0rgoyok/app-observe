/* eslint-disable max-lines -- единый wire-клиент (transport+UI+protocol facade)
   намеренно остаётся одним файлом в рамках утверждённого ownership; вынос в
   дополнительные файлы расширил бы список путей за пределы назначения.
   Follow-up риск: дальнейший рост требует разделения по слоям. */
/**
 * Opt-in HTTP-клиент embedded bridge (pinned protocol 17): единый wire
 * transport + envelope/instance валидация; health/preflight; prepareNetwork
 * (register→quiesce→bind) и activate start barrier; UI wire (snapshot/observe/
 * tap) и типизированные условия.
 *
 * Транспорт соблюдает deadline/AbortSignal caller'а на каждом wire-запросе
 * (включая медленный health); успешные ответы обязаны нести identity-поля
 * envelope (bridgeInstanceId/backend/modelLevel/scope). Клиент не запускает
 * приложение/процессы, не управляет auth/baseline и не обращается к backend.
 */

import http from 'node:http';
import { AbortError, Deadline, sleep, TimeoutError, withinBudget } from './internal/deadline.js';
import { BridgeNetworkProtocol } from './internal/bridge-network.js';
import type {
  BindingActivationProof,
  BridgeNetworkStatusResult,
  NetworkAuthority,
  NetworkReceipt,
  NetworkRoute,
  NetworkSessionBinding,
  PreflightExpectations,
  PreparedNetwork,
  StartBarrierActivationInfo,
  StartBarrierStatus,
} from './internal/bridge-network.js';
import {
  BridgeAlreadyActivatedError,
  BridgeForeignBindingError,
  BridgePartialReceiptError,
  BridgePreconditionError,
  BridgeProtocolStateError,
  BridgeTerminalStateError,
} from './internal/bridge-network.js';
import type { Condition, ConditionContext } from './ui.js';

export const EMBEDDED_BRIDGE_PROTOCOL_VERSION = '17';

export interface EmbeddedBridgeClientOptions {
  url: string | URL;
  expectedBridgeInstanceId?: string;
  protocolVersion?: string;
  requestTimeoutMs?: number;
}

export interface OperationOptions {
  timeoutMs?: number;
  signal?: AbortSignal | undefined;
}

export interface BridgeHealth {
  readonly bridgeInstanceId: string;
  readonly protocolVersion: string;
  readonly backend: string;
  readonly modelLevel: string;
  readonly scope: string;
  readonly capabilities: readonly string[];
  readonly processHealth?: string | null;
  readonly networkBinding?: {
    readonly ready: boolean;
    readonly protocol: string | null;
  } | null;
  readonly startBarrier?: {
    readonly ready: boolean;
    readonly protocol: string | null;
    readonly state: string | null;
  } | null;
}

export interface UiNode {
  readonly stableId: string | null;
  readonly testTag: string | null;
  readonly accessibilityId: string | null;
  readonly text: string | null;
  readonly contentDescription: string | null;
  readonly role: string | null;
  readonly bounds: { left: number; top: number; right: number; bottom: number } | null;
  readonly visible: boolean | null;
  readonly scrollable: boolean | null;
  readonly clickable: boolean | null;
  readonly enabled: boolean | null;
  readonly source: string | null;
  readonly children?: readonly UiNode[];
}

export interface ScreenModel {
  readonly screenId: string | null;
  readonly source: string | null;
  readonly capturedAtEpochMs: number | null;
  readonly root: UiNode | null;
}

export type ObservationKind = 'text' | 'contentDescription' | 'testTag';

export type SelectorKind =
  | 'stableId'
  | 'testTag'
  | 'accessibilityId'
  | 'text'
  | 'contentDescription'
  | 'role';

export interface QueryObservation {
  readonly description: string;
  readonly queryId: string;
  readonly nodes: readonly UiNode[];
}

export interface ConditionOptions {
  match?: 'exact' | 'contains';
  visible?: boolean;
  unique?: boolean;
}

export interface AnyOfEntry {
  name: string;
  condition: UiCondition;
}

export interface AnyOfObservation {
  readonly branches: readonly {
    readonly name: string;
    readonly observation: QueryObservation;
  }[];
}

export interface TapSelector {
  kind: SelectorKind;
  value: string;
}

export interface TapResult {
  readonly status: string;
  readonly attempts: number;
  readonly matchedCount: number;
  readonly screenId: string | null;
  readonly stopReason: string | null;
}

export type WaitHealthOptions = OperationOptions;

export interface EmbeddedBridgeClient {
  /** Один health-запрос (bounded requestTimeoutMs или options.timeoutMs). */
  health(options?: OperationOptions): Promise<BridgeHealth>;
  /** Health до доступности/корректности в одном bounded deadline. */
  waitHealth(options?: WaitHealthOptions): Promise<BridgeHealth>;
  /** Read-only preflight network/start-barrier статусов c проверкой ожиданий. */
  preflight(
    expectations?: PreflightExpectations,
    options?: OperationOptions,
  ): Promise<BridgeNetworkStatusResult>;
  /** register → quiesce → bind; barrier не активирует. */
  prepareNetwork(
    options: {
      authority: NetworkAuthority;
      route: NetworkRoute;
      sessionBinding: NetworkSessionBinding;
      ttlMs: number;
    },
    operation?: OperationOptions,
  ): Promise<PreparedNetwork>;
  /** Активирует start barrier для prepared сети; proof валидируется. */
  activate(
    options: {
      prepared: PreparedNetwork;
      baselineId: string;
      adapterId: string;
      mappingDigest: string;
    },
    operation?: OperationOptions,
  ): Promise<BindingActivationProof>;
  snapshot(): Promise<ScreenModel>;
  snapshotRoot(): Promise<UiNode | null>;
  text(value: string, options?: ConditionOptions): UiCondition;
  contentDescription(value: string, options?: ConditionOptions): UiCondition;
  testTag(value: string, options?: ConditionOptions): UiCondition;
  anyOf(entries: readonly AnyOfEntry[]): Condition<AnyOfObservation>;
  tap(selector: TapSelector): Promise<TapResult>;
  reset(): void;
}

export interface UiCondition extends Condition<QueryObservation> {
  readonly __query: { kind: ObservationKind; value: string; match: 'exact' | 'contains' };
}

// ---------------------------------------------------------------------------
// Ошибки
// ---------------------------------------------------------------------------

export class BridgeWireError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly category: string | null,
  ) {
    super(message);
    this.name = 'BridgeWireError';
  }
}

export class BridgePreflightError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BridgePreflightError';
  }
}

export class BridgeInstanceMismatchError extends Error {
  constructor(
    message: string,
    readonly expected: string,
    readonly actual: string,
  ) {
    super(message);
    this.name = 'BridgeInstanceMismatchError';
  }
}

export class BridgeActionError extends Error {
  constructor(
    message: string,
    readonly status: string,
    readonly stopReason: string | null,
    readonly matchedCount: number,
  ) {
    super(message);
    this.name = 'BridgeActionError';
  }
}

export class BridgeEnvelopeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BridgeEnvelopeError';
  }
}

// Re-export protocol errors под одним subpath.
export {
  BridgeAlreadyActivatedError,
  BridgeForeignBindingError,
  BridgePartialReceiptError,
  BridgePreconditionError,
  BridgeProtocolStateError,
  BridgeTerminalStateError,
};
export type {
  BindingActivationProof,
  BridgeNetworkStatusResult,
  NetworkAuthority,
  NetworkReceipt,
  NetworkRoute,
  NetworkSessionBinding,
  PreflightExpectations,
  PreparedNetwork,
  StartBarrierActivationInfo,
  StartBarrierStatus,
};
export {
  BRIDGE_NETWORK_CAPABILITY,
  BRIDGE_START_BARRIER_CAPABILITY,
} from './internal/bridge-network.js';

// ---------------------------------------------------------------------------

interface WireResponse {
  status: number;
  body: Record<string, unknown>;
}

interface WireBudget {
  timeoutMs: number;
  signal?: AbortSignal | undefined;
}

const ENVELOPE_IDENTITY_FIELDS = ['backend', 'modelLevel', 'scope'] as const;

export function createEmbeddedBridgeClient(
  options: EmbeddedBridgeClientOptions,
): EmbeddedBridgeClient {
  return new EmbeddedBridgeClientImpl(options);
}

class EmbeddedBridgeClientImpl implements EmbeddedBridgeClient {
  private readonly base: URL;
  private readonly requestTimeoutMs: number;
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
    this.expectedProtocolVersion =
      options.protocolVersion ?? EMBEDDED_BRIDGE_PROTOCOL_VERSION;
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
      const health = this.parseHealth(body);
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
          const health = this.parseHealth(body);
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

  private parseHealth(body: Record<string, unknown>): BridgeHealth {
    const health: BridgeHealth = {
      bridgeInstanceId: stringField(body, 'bridgeInstanceId'),
      protocolVersion: stringField(body, 'protocolVersion'),
      backend: stringField(body, 'backend'),
      modelLevel: stringField(body, 'modelLevel'),
      scope: stringField(body, 'scope'),
      capabilities: arrayField(body, 'capabilities'),
      processHealth: optionalString(body['processHealth']),
      networkBinding: parseHealthSection(body['networkBinding']),
      startBarrier: parseHealthSection(body['startBarrier']),
    };
    if (health.protocolVersion !== this.expectedProtocolVersion) {
      throw new BridgePreflightError(
        `bridge protocol version ${health.protocolVersion} != expected ${this.expectedProtocolVersion}`,
      );
    }
    return health;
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
    queries: Array<{
      id?: string;
      kind: ObservationKind;
      value: string;
      match: 'exact' | 'contains';
      normalizeWhitespace: boolean;
    }>,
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
    const status = stringField(body, 'status');
    const stopReason = optionalString(body['stopReason']);
    const matchedCount = body['matchedCount'];
    if (status !== 'success') {
      throw new BridgeActionError(
        `tap failed: status=${status}, stopReason=${stopReason ?? 'unknown'}`,
        status,
        stopReason,
        typeof matchedCount === 'number' ? matchedCount : 0,
      );
    }
    return {
      status,
      attempts: typeof body['attempts'] === 'number' ? body['attempts'] : 1,
      matchedCount: typeof matchedCount === 'number' ? matchedCount : 0,
      screenId: optionalString(body['screenId']),
      stopReason,
    };
  }

  // -------------------------------------------------------------------------
  // Транспорт: deadline/AbortSignal на каждом запросе + envelope-валидация
  // -------------------------------------------------------------------------

  private async post(
    path: string,
    payload: Record<string, unknown>,
    options: { includeInstance?: boolean | undefined; budget?: WireBudget | undefined } = {},
  ): Promise<Record<string, unknown>> {
    const includeInstance = options.includeInstance ?? true;
    const instance = includeInstance ? this.requireInstance() : undefined;
    const budget = options.budget ?? this.effectiveBudget();
    const wire = await this.wirePost(path, {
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

  private async wirePost(
    path: string,
    payload: Record<string, unknown>,
    budget: WireBudget,
  ): Promise<WireResponse> {
    // node:http без пула (agent:false): запрос владеет своим сокетом,
    // таймер/AbortSignal разрушают запрос; без lingering socket'ов.
    const bodyBytes = Buffer.from(JSON.stringify(payload), 'utf8');
    const url = new URL(path, this.base);
    return new Promise<WireResponse>((resolve, reject) => {
      const req = http.request(
        {
          protocol: url.protocol,
          hostname: url.hostname,
          port: url.port || 80,
          method: 'POST',
          path: `${url.pathname}${url.search}`,
          headers: {
            'content-type': 'application/json',
            'content-length': bodyBytes.length,
            connection: 'close',
          },
          agent: false,
        },
        (res) => {
          void readBufferedResponse(res, path).then(
            (parsed) => {
              resolve(parsed);
            },
            (error: unknown) => {
              reject(this.responseError(error, path));
            },
          );
        },
      );
      const timer = setTimeout(() => {
        req.destroy(
          new TimeoutError(`bridge request to ${path} timed out after ${budget.timeoutMs}ms`),
        );
      }, budget.timeoutMs);
      const onCallerAbort = (): void => {
        req.destroy(new AbortError(`bridge request to ${path} aborted by caller`));
      };
      budget.signal?.addEventListener('abort', onCallerAbort, { once: true });
      const cleanup = (): void => {
        clearTimeout(timer);
        budget.signal?.removeEventListener('abort', onCallerAbort);
      };
      req.on('error', (error) => {
        cleanup();
        if (budget.signal?.aborted) {
          reject(new AbortError(`bridge request to ${path} aborted by caller`));
          return;
        }
        if (error instanceof TimeoutError || error instanceof AbortError) {
          reject(error);
          return;
        }
        reject(
          new BridgeWireError(
            `bridge request to ${path} failed: ${error.message}`,
            0,
            'transport',
          ),
        );
      });
      req.on('response', () => {
        cleanup();
      });
      req.end(bodyBytes);
    });
  }

  /** Классификация ошибки чтения ответа. */
  private responseError(error: unknown, path: string): Error {
    if (error instanceof TimeoutError || error instanceof AbortError) {
      return error;
    }
    if (error instanceof BridgeEnvelopeError) {
      return error;
    }
    const message = error instanceof Error ? error.message : String(error);
    return new BridgeWireError(`bridge response to ${path} failed: ${message}`, 0, 'transport');
  }
}

/**
 * Читает bounded response (<=4 MiB), парсит JSON; resolve WireResponse.
 * Отдельная функция, чтобы wirePost оставался в лимите строк.
 */
async function readBufferedResponse(
  res: http.IncomingMessage,
  path: string,
): Promise<WireResponse> {
  const chunks: Buffer[] = [];
  let total = 0;
  const buffered = await new Promise<Buffer[]>((resolve, reject) => {
    res.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > 4 * 1024 * 1024) {
        res.destroy(
          new BridgeEnvelopeError(`bridge response to ${path} exceeds 4 MiB bound`),
        );
        reject(new BridgeEnvelopeError(`bridge response to ${path} exceeds 4 MiB bound`));
        return;
      }
      chunks.push(chunk);
    });
    res.on('end', () => {
      resolve(chunks);
    });
    res.on('error', (error: Error) => {
      reject(error);
    });
  });
  const text = Buffer.concat(buffered).toString('utf8');
  let body: Record<string, unknown> = {};
  if (text.length > 0) {
    try {
      const parsed = JSON.parse(text) as unknown;
      if (typeof parsed === 'object' && parsed !== null) {
        body = parsed as Record<string, unknown>;
      }
    } catch {
      throw new BridgeEnvelopeError(
        `bridge response to ${path} is not JSON (status ${res.statusCode ?? 0})`,
      );
    }
  }
  return { status: res.statusCode ?? 0, body };
}

/** Только ошибки доступности перезапускаемы в waitHealth. */
function isAvailabilityError(error: unknown): boolean {
  return (
    error instanceof BridgeWireError &&
    (error.status === 0 ||
      error.status === 502 ||
      error.status === 503 ||
      error.status === 504)
  );
}

// ---------------------------------------------------------------------------
// Парсеры wire
// ---------------------------------------------------------------------------

function parseHealthSection(
  value: unknown,
): { ready: boolean; protocol: string | null; state: string | null } | null {
  if (typeof value !== 'object' || value === null) return null;
  const map = value as Record<string, unknown>;
  return {
    ready: map['ready'] === true,
    protocol: optionalString(map['protocol']),
    state: optionalString(map['state']),
  };
}

function matchesObservation(
  nodes: readonly UiNode[],
  value: string,
  options: ConditionOptions,
): boolean {
  const matched = nodes.filter((node) => matchesNode(node, value, options));
  if (matched.length === 0) return false;
  if (options.visible !== undefined) {
    const visibleMatched = matched.filter((node) => node.visible === options.visible);
    if (visibleMatched.length === 0) return false;
    if (options.unique === true) return visibleMatched.length === 1;
    return true;
  }
  if (options.unique === true) return matched.length === 1;
  return true;
}

function matchesNode(
  node: UiNode,
  value: string,
  options: Pick<ConditionOptions, 'match'>,
): boolean {
  const match = options.match ?? 'exact';
  const candidates = [
    node.text,
    node.contentDescription,
    node.testTag,
    node.accessibilityId,
  ].filter((candidate): candidate is string => typeof candidate === 'string');
  const exact = match === 'exact';
  return candidates.some((candidate) =>
    exact ? candidate === value : candidate.includes(value),
  );
}

function parseUiNode(value: Record<string, unknown>): UiNode {
  const node: UiNode = {
    stableId: optionalString(value['stableId']),
    testTag: optionalString(value['testTag']),
    accessibilityId: optionalString(value['accessibilityId']),
    text: optionalString(value['text']),
    contentDescription: optionalString(value['contentDescription']),
    role: optionalString(value['role']),
    bounds: parseBounds(value['bounds']),
    visible: optionalBoolean(value['visible']),
    scrollable: optionalBoolean(value['scrollable']),
    clickable: optionalBoolean(value['clickable']),
    enabled: optionalBoolean(value['enabled']),
    source: optionalString(value['source']),
  };
  const children = value['children'];
  if (Array.isArray(children)) {
    return {
      ...node,
      children: children.map((child) => parseUiNode(child as Record<string, unknown>)),
    };
  }
  return node;
}

function parseBounds(
  value: unknown,
): { left: number; top: number; right: number; bottom: number } | null {
  if (typeof value !== 'object' || value === null) return null;
  const bounds = value as Record<string, unknown>;
  if (
    typeof bounds['left'] === 'number' &&
    typeof bounds['top'] === 'number' &&
    typeof bounds['right'] === 'number' &&
    typeof bounds['bottom'] === 'number'
  ) {
    return {
      left: bounds['left'],
      top: bounds['top'],
      right: bounds['right'],
      bottom: bounds['bottom'],
    };
  }
  return null;
}

function optionalBoolean(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null;
}

function optionalString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function stringField(body: Record<string, unknown>, key: string): string {
  const value = optionalString(body[key]);
  if (value === null) {
    throw new BridgeEnvelopeError(`bridge response is missing string field '${key}'`);
  }
  return value;
}

function arrayField(body: Record<string, unknown>, key: string): readonly string[] {
  const value = body[key];
  if (!Array.isArray(value)) {
    throw new BridgeEnvelopeError(`bridge response is missing array field '${key}'`);
  }
  return value.filter((entry): entry is string => typeof entry === 'string');
}
