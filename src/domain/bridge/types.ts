import type {
  ActionResponseDto,
  HealthResponseDto,
  ObservationKindDto,
  ObservationMatchDto,
  ScreenModelDto,
  ScrollBudgetDto,
  SelectorDto,
  SelectorKindDto,
  UiNodeDto,
  VisibilityKindDto,
} from '../../protocol/generated/bridge-dtos.js';
import type { Condition } from '../ui.js';
import type {
  BindingActivationProof,
  BridgeNetworkStatusResult,
  NetworkAuthority,
  NetworkRoute,
  NetworkSessionBinding,
  PreflightExpectations,
  PreparedNetwork,
} from './network-types.js';

export interface EmbeddedBridgeClientOptions {
  url: string | URL;
  expectedBridgeInstanceId?: string;
  protocolVersion?: string;
  requestTimeoutMs?: number;
  /** Wait after a successful tap for application-level input debouncing. Defaults to zero. */
  tapSettleMs?: number;
}

export interface OperationOptions {
  timeoutMs?: number;
  signal?: AbortSignal | undefined;
}

export type BridgeHealth = Pick<HealthResponseDto,
  'bridgeInstanceId' | 'protocolVersion' | 'backend' | 'modelLevel' | 'scope' | 'capabilities'
> & {
  readonly processHealth?: string | null;
  readonly networkBinding?: { readonly ready: boolean; readonly protocol: string | null } | null;
  readonly startBarrier?: { readonly ready: boolean; readonly protocol: string | null; readonly state: string | null } | null;
};

export type UiNode = Omit<UiNodeDto, 'state' | 'children'> & {
  readonly state?: UiNodeDto['state'];
  readonly children?: readonly UiNode[];
  readonly textSpans?: readonly UiTextSpan[];
  readonly interactionGeometry?: { readonly interactionViewport: UiNodeDto['bounds'] };
};

export interface UiTextSpan {
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly colorHex: string | null;
}

export type ScreenModel = Pick<ScreenModelDto, 'screenId'> & {
  readonly source: ScreenModelDto['source'] | null;
  readonly capturedAtEpochMs: ScreenModelDto['capturedAtEpochMs'] | null;
  readonly root: UiNode | null;
};

export type ObservationKind = Extract<ObservationKindDto, 'text' | 'contentDescription' | 'testTag'>;
export type SelectorKind = SelectorKindDto;

export interface QueryObservation {
  readonly description: string;
  readonly queryId: string;
  readonly nodes: readonly UiNode[];
}

export interface ConditionOptions {
  match?: ObservationMatchDto;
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

export type TapSelector = SelectorDto;
export type TapResult = Pick<ActionResponseDto,
  'status' | 'attempts' | 'matchedCount' | 'screenId' | 'stopReason'
>;

export interface ScrollOptions {
  gestureCap?: number;
  visibility?: VisibilityKindDto;
  progressTimeoutMs?: number;
}

export type ScrollResult = TapResult & { readonly scrollBudget: ScrollBudgetDto };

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
  scrollToSelector(selector: TapSelector, options?: ScrollOptions): Promise<ScrollResult>;
  reset(): void;
}

export interface UiCondition extends Condition<QueryObservation> {
  readonly __query: { kind: ObservationKind; value: string; match: ObservationMatchDto };
}
