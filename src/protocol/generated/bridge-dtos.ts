// Generated from contracts/bridge.openapi.json. Run npm run contracts:generate.

export type SelectorKindDto = "stableId" | "testTag" | "accessibilityId" | "text" | "contentDescription" | "role";

export type ObservationKindDto = "text" | "contentDescription" | "testTag" | "resourceId" | "clickable";

export type ObservationMatchDto = "exact" | "contains";

export type NetworkBindingStateDto = "base" | "quiesced" | "bound" | "terminalQuiesced" | "restoreFailed" | "terminalizationFailed" | "terminated";

export type StartBarrierStateDto = "waiting" | "activated" | "closed";

export type VisibilityKindDto = "presented" | "fullInteractionSafe";

export interface SelectorDto {
  readonly kind: SelectorKindDto;
  readonly value: string;
}

export interface BoundsDto {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export interface TextSpanDto {
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly colorHex: string | null;
}

export interface UiNodeDto {
  readonly stableId: string | null;
  readonly testTag: string | null;
  readonly accessibilityId: string | null;
  readonly text: string | null;
  readonly contentDescription: string | null;
  readonly role: string | null;
  readonly state: Readonly<Record<string, string>>;
  readonly bounds: BoundsDto | null;
  readonly visible: boolean | null;
  readonly scrollable: boolean | null;
  readonly clickable: boolean | null;
  readonly enabled: boolean | null;
  readonly source: string | null;
  readonly children?: ReadonlyArray<UiNodeDto>;
  readonly textSpans?: ReadonlyArray<TextSpanDto>;
}

export interface ScreenModelDto {
  readonly screenId: string | null;
  readonly source: string;
  readonly capturedAtEpochMs: number;
  readonly root: UiNodeDto;
}

export interface ObservationProjectionDto {
  readonly queryId: string;
  readonly matchedCount: number;
  readonly nodes: ReadonlyArray<UiNodeDto>;
}

export interface ObservationQueryDto {
  readonly id: string;
  readonly kind: ObservationKindDto;
  readonly value: string;
  readonly match: ObservationMatchDto;
  readonly normalizeWhitespace: boolean;
  readonly within?: SelectorDto | null;
}

export interface NetworkHealthDto {
  readonly ready: boolean;
  readonly protocol: string;
  readonly maxSerializedMutationMs: number | null;
}

export interface StartBarrierHealthDto {
  readonly ready: boolean;
  readonly protocol: string;
  readonly state: StartBarrierStateDto;
}

export interface HealthResponseDto {
  readonly backend: string;
  readonly modelLevel: string;
  readonly scope: string;
  readonly bridgeInstanceId: string;
  readonly bridgeVersion: string;
  readonly protocolVersion: string;
  readonly capabilities: ReadonlyArray<string>;
  readonly failureCategories: ReadonlyArray<string>;
  readonly processHealth: string;
  readonly networkBinding: NetworkHealthDto;
  readonly startBarrier: StartBarrierHealthDto;
}

export interface ObserveResponseDto {
  readonly backend: string;
  readonly modelLevel: string;
  readonly scope: string;
  readonly bridgeInstanceId: string;
  readonly screenId: string | null;
  readonly source: string;
  readonly capturedAtEpochMs: number;
  readonly projections: ReadonlyArray<ObservationProjectionDto>;
}

export interface SnapshotResponseDto {
  readonly backend: string;
  readonly modelLevel: string;
  readonly scope: string;
  readonly bridgeInstanceId: string;
  readonly snapshot: ScreenModelDto;
}

export interface ActionResponseDto {
  readonly backend: string;
  readonly modelLevel: string;
  readonly scope: string;
  readonly bridgeInstanceId: string;
  readonly status: string;
  readonly stopReason: string | null;
  readonly attempts: number;
  readonly screenId: string | null;
  readonly source: string;
  readonly matchedCount: number;
  readonly nodes: ReadonlyArray<UiNodeDto>;
  readonly proofSnapshot: ScreenModelDto;
}

export interface ScrollBudgetDto {
  readonly requestedGestureCap: number;
  readonly appliedGestureCap: number;
  readonly performedSwipes: number;
}

export interface ScrollResponseDto {
  readonly backend: string;
  readonly modelLevel: string;
  readonly scope: string;
  readonly bridgeInstanceId: string;
  readonly status: string;
  readonly stopReason: string | null;
  readonly attempts: number;
  readonly screenId: string | null;
  readonly source: string;
  readonly matchedCount: number;
  readonly nodes: ReadonlyArray<UiNodeDto>;
  readonly proofSnapshot: ScreenModelDto;
  readonly scrollBudget: ScrollBudgetDto;
}

export interface StatusResponseDto {
  readonly backend: string;
  readonly modelLevel: string;
  readonly scope: string;
  readonly bridgeInstanceId: string;
  readonly status: string;
}

export interface ErrorDto {
  readonly category: string;
  readonly message: string;
  readonly parameters: Readonly<Record<string, string>>;
  readonly exceptionClass?: string;
  readonly stackTrace?: string;
}

export interface ErrorResponseDto {
  readonly backend: string;
  readonly modelLevel: string;
  readonly scope: string;
  readonly bridgeInstanceId: string;
  readonly error: ErrorDto;
}

export interface NetworkAuthorityDto {
  readonly runId: string;
  readonly bindingId: string;
  readonly proxyInstanceId: string;
}

export interface NetworkRouteDto {
  readonly host: string;
  readonly port: number;
}

export interface NetworkSessionBindingDto {
  readonly proxyInstanceId: string;
  readonly sessionId: string;
  readonly leaseId: string;
  readonly fencingToken: number;
  readonly activationId: string;
}

export interface NetworkTombstoneDto {
  readonly authority: NetworkAuthorityDto | null;
  readonly targetLocalFencingEpoch: number;
  readonly sessionBinding: NetworkSessionBindingDto | null;
  readonly cause: string;
  readonly routeRevision: number;
  readonly transitionHash: string;
  readonly restoreFailure?: string;
}

export interface NetworkReceiptPayloadDto {
  readonly protocol: string;
  readonly operation: string;
  readonly ready: boolean;
  readonly state: NetworkBindingStateDto;
  readonly authority: NetworkAuthorityDto | null;
  readonly targetLocalFencingEpoch: number;
  readonly routeRevision: number;
  readonly leaseRevision: number;
  readonly leaseRemainingMs: number | null;
  readonly route: NetworkRouteDto | null;
  readonly sessionBinding: NetworkSessionBindingDto | null;
  readonly transitionHash: string;
  readonly tombstone: NetworkTombstoneDto | null;
}

export interface NetworkReceiptDto {
  readonly protocol: string;
  readonly operation: string;
  readonly ready: boolean;
  readonly state: NetworkBindingStateDto;
  readonly authority: NetworkAuthorityDto | null;
  readonly targetLocalFencingEpoch: number;
  readonly routeRevision: number;
  readonly leaseRevision: number;
  readonly leaseRemainingMs: number | null;
  readonly route: NetworkRouteDto | null;
  readonly sessionBinding: NetworkSessionBindingDto | null;
  readonly transitionHash: string;
  readonly tombstone: NetworkTombstoneDto | null;
  readonly backend: string;
  readonly modelLevel: string;
  readonly scope: string;
  readonly bridgeInstanceId: string;
}

export interface StartBarrierActivationDto {
  readonly baselineId: string;
  readonly adapterId: string;
  readonly mappingDigest: string;
  readonly networkTransitionHash: string;
}

export interface StartBarrierResponseDto {
  readonly backend: string;
  readonly modelLevel: string;
  readonly scope: string;
  readonly bridgeInstanceId: string;
  readonly protocol: string;
  readonly operation: string;
  readonly ready: boolean;
  readonly state: StartBarrierStateDto;
  readonly activation: StartBarrierActivationDto | null;
}

export interface HealthRequestDto {
  readonly timeoutMs?: number;
}

export interface InstanceRequestDto {
  readonly timeoutMs?: number;
  readonly expectedBridgeInstanceId: string;
}

export interface ObserveRequestDto {
  readonly timeoutMs?: number;
  readonly expectedBridgeInstanceId: string;
  readonly queries: ReadonlyArray<ObservationQueryDto>;
}

export interface TapRequestDto {
  readonly timeoutMs?: number;
  readonly expectedBridgeInstanceId: string;
  readonly selector: SelectorDto;
}

export interface SetTextRequestDto {
  readonly timeoutMs?: number;
  readonly expectedBridgeInstanceId: string;
  readonly selector: SelectorDto;
  readonly text: string;
}

export interface SetFocusedTextRequestDto {
  readonly timeoutMs?: number;
  readonly expectedBridgeInstanceId: string;
  readonly text: string;
}

export interface VisibilityDto {
  readonly kind: VisibilityKindDto;
}

export interface ScrollRequestDto {
  readonly timeoutMs?: number;
  readonly expectedBridgeInstanceId: string;
  readonly selector: SelectorDto;
  readonly gestureCap: number;
  readonly visibility: VisibilityDto;
  readonly progressTimeoutMs: number;
}

export interface NetworkStatusRequestDto {
  readonly timeoutMs: number;
  readonly expectedBridgeInstanceId: string;
}

export interface NetworkRegisterRequestDto {
  readonly timeoutMs: number;
  readonly expectedBridgeInstanceId: string;
  readonly authority: NetworkAuthorityDto;
  readonly ttlMs: number;
}

export interface NetworkRenewRequestDto {
  readonly timeoutMs: number;
  readonly expectedBridgeInstanceId: string;
  readonly authority: NetworkAuthorityDto;
  readonly targetLocalFencingEpoch: number;
  readonly ttlMs: number;
}

export interface NetworkMutationRequestDto {
  readonly timeoutMs: number;
  readonly expectedBridgeInstanceId: string;
  readonly authority: NetworkAuthorityDto;
  readonly targetLocalFencingEpoch: number;
  readonly expectedRouteRevision: number;
}

export interface NetworkBindRequestDto {
  readonly timeoutMs: number;
  readonly expectedBridgeInstanceId: string;
  readonly authority: NetworkAuthorityDto;
  readonly targetLocalFencingEpoch: number;
  readonly expectedRouteRevision: number;
  readonly route: NetworkRouteDto;
  readonly sessionBinding: NetworkSessionBindingDto;
}

export interface ActivateRequestDto {
  readonly timeoutMs?: number;
  readonly expectedBridgeInstanceId: string;
  readonly baselineId: string;
  readonly adapterId: string;
  readonly mappingDigest: string;
}

export interface BridgeRequests {
  "/health": HealthRequestDto;
  "/await-idle": InstanceRequestDto;
  "/observe": ObserveRequestDto;
  "/snapshot": InstanceRequestDto;
  "/tap-selector": TapRequestDto;
  "/set-text-selector": SetTextRequestDto;
  "/set-focused-text": SetFocusedTextRequestDto;
  "/scroll-to-selector": ScrollRequestDto;
  "/shutdown": InstanceRequestDto;
  "/runtime-start-barrier/status": InstanceRequestDto;
  "/runtime-start-barrier/activate": ActivateRequestDto;
  "/runtime-network/status": NetworkStatusRequestDto;
  "/runtime-network/register": NetworkRegisterRequestDto;
  "/runtime-network/renew": NetworkRenewRequestDto;
  "/runtime-network/quiesce": NetworkMutationRequestDto;
  "/runtime-network/bind": NetworkBindRequestDto;
  "/runtime-network/terminal-quiesce": NetworkMutationRequestDto;
  "/runtime-network/restore": NetworkMutationRequestDto;
}

export interface BridgeResponses {
  "/health": HealthResponseDto;
  "/await-idle": StatusResponseDto;
  "/observe": ObserveResponseDto;
  "/snapshot": SnapshotResponseDto;
  "/tap-selector": ActionResponseDto;
  "/set-text-selector": ActionResponseDto;
  "/set-focused-text": ActionResponseDto;
  "/scroll-to-selector": ScrollResponseDto;
  "/shutdown": StatusResponseDto;
  "/runtime-start-barrier/status": StartBarrierResponseDto;
  "/runtime-start-barrier/activate": StartBarrierResponseDto;
  "/runtime-network/status": NetworkReceiptDto;
  "/runtime-network/register": NetworkReceiptDto;
  "/runtime-network/renew": NetworkReceiptDto;
  "/runtime-network/quiesce": NetworkReceiptDto;
  "/runtime-network/bind": NetworkReceiptDto;
  "/runtime-network/terminal-quiesce": NetworkReceiptDto;
  "/runtime-network/restore": NetworkReceiptDto;
}

export const BRIDGE_PROTOCOL_VERSION = "18";
