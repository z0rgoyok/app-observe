import { BridgeProtocolStateError } from '../../domain/bridge/network-types.js';
import type {
  NetworkAuthority, NetworkBindingState, NetworkReceipt, NetworkRoute,
  NetworkSessionBinding, StartBarrierActivationInfo, StartBarrierState,
  StartBarrierStatus,
} from '../../domain/bridge/network-types.js';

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
          ? map['networkTransitionHash']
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

export function authorityEqual(a: NetworkAuthority, b: NetworkAuthority): boolean {
  return (
    a.runId === b.runId &&
    a.bindingId === b.bindingId &&
    a.proxyInstanceId === b.proxyInstanceId
  );
}

export function routeEqual(a: NetworkRoute, b: NetworkRoute): boolean {
  return a.host === b.host && a.port === b.port;
}

export function sessionBindingEqual(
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

export function activationEqual(
  a: StartBarrierActivationInfo,
  b: StartBarrierActivationInfo,
): boolean {
  return (
    a.baselineId === b.baselineId &&
    a.adapterId === b.adapterId &&
    a.mappingDigest === b.mappingDigest
  );
}
