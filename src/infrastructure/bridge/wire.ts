import {
  BridgeActionError,
  BridgeEnvelopeError,
  BridgePreflightError,
  BridgeWireError,
} from '../../domain/bridge/errors.js';
import type { UiNode, UiTextSpan, ConditionOptions, BridgeHealth, TapResult, ScrollResult } from '../../domain/bridge/types.js';

export function parseHealthSection(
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

export function matchesObservation(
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

/** Только ошибки доступности перезапускаемы в waitHealth. */
export function isAvailabilityError(error: unknown): boolean {
  return (
    error instanceof BridgeWireError &&
    (error.status === 0 || error.status === 502 || error.status === 503 || error.status === 504)
  );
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

export function parseUiNode(value: Record<string, unknown>): UiNode {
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
    ...(Array.isArray(value['textSpans']) ? { textSpans: parseTextSpans(value['textSpans']) } : {}),
    ...(typeof value['state'] === 'object' && value['state'] !== null
      ? { state: parseNodeState(value['state']) } : {}),
    ...(typeof value['interactionGeometry'] === 'object' && value['interactionGeometry'] !== null
      ? { interactionGeometry: { interactionViewport: parseBounds(
        (value['interactionGeometry'] as Record<string, unknown>)['interactionViewport'],
      ) } } : {}),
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

function parseNodeState(value: object): Readonly<Record<string, string>> {
  const entries = Object.entries(value) as [string, unknown][];
  if (entries.some(([, item]) => typeof item !== 'string')) throw new TypeError('bridge node state must contain strings');
  return Object.fromEntries(entries) as Record<string, string>;
}

function parseTextSpans(value: readonly unknown[]): readonly UiTextSpan[] {
  return value.map((item) => {
    if (typeof item !== 'object' || item === null) throw new TypeError('invalid bridge text span');
    const span = item as Record<string, unknown>;
    if (typeof span['start'] !== 'number' || typeof span['end'] !== 'number' || typeof span['text'] !== 'string') {
      throw new TypeError('bridge text span must contain start, end and text');
    }
    return { start: span['start'], end: span['end'], text: span['text'], colorHex: optionalString(span['colorHex']) };
  });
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

export function optionalString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

export function stringField(body: Record<string, unknown>, key: string): string {
  const value = optionalString(body[key]);
  if (value === null) {
    throw new BridgeEnvelopeError(`bridge response is missing string field '${key}'`);
  }
  return value;
}

export function arrayField(body: Record<string, unknown>, key: string): readonly string[] {
  const value = body[key];
  if (!Array.isArray(value)) {
    throw new BridgeEnvelopeError(`bridge response is missing array field '${key}'`);
  }
  return value.filter((entry): entry is string => typeof entry === 'string');
}

export function parseHealth(body: Record<string, unknown>, expectedProtocolVersion: string): BridgeHealth {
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
  if (health.protocolVersion !== expectedProtocolVersion) {
    throw new BridgePreflightError(
      `bridge protocol version ${health.protocolVersion} != expected ${expectedProtocolVersion}`,
    );
  }
  return health;
}


export function actionResult(body: Record<string, unknown>, action: string): TapResult {
  const status = stringField(body, 'status');
  const stopReason = optionalString(body['stopReason']);
  const matchedCount = body['matchedCount'];
  if (status !== 'success') {
    throw new BridgeActionError(
      `${action} failed: status=${status}, stopReason=${stopReason ?? 'unknown'}`,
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

export function scrollResult(body: Record<string, unknown>): ScrollResult {
  const result = actionResult(body, 'scrollToSelector');
  const budget = body['scrollBudget'];
  if (typeof budget !== 'object' || budget === null) {
    throw new BridgeEnvelopeError('/scroll-to-selector response is missing scrollBudget');
  }
  const record = budget as Record<string, unknown>;
  return {
    ...result,
    scrollBudget: {
      requestedGestureCap: numberField(record, 'requestedGestureCap'),
      appliedGestureCap: numberField(record, 'appliedGestureCap'),
      performedSwipes: numberField(record, 'performedSwipes'),
    },
  };
}

function numberField(body: Record<string, unknown>, field: string): number {
  const value = body[field];
  if (typeof value !== 'number') throw new BridgeEnvelopeError(`${field} must be a number`);
  return value;
}
