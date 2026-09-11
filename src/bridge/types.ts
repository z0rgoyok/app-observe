import type { Condition } from '../ui.js';
import type {
  BindingActivationProof,
  BridgeNetworkStatusResult,
  NetworkAuthority,
  NetworkRoute,
  NetworkSessionBinding,
  PreflightExpectations,
  PreparedNetwork,
} from './network.js';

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
  setTextSelector(selector: TapSelector, text: string): Promise<TapResult>;
  reset(): void;
}

export interface UiCondition extends Condition<QueryObservation> {
  readonly __query: { kind: ObservationKind; value: string; match: 'exact' | 'contains' };
}

