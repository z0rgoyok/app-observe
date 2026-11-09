import {
  ScenarioSessionCapability,
  ScenarioSessionClientError,
  type OwnedScenarioSession,
  type ScenarioHeartbeat,
  type ScenarioReleaseReceipt,
  type ScenarioSessionAuthority,
  type ScenarioSessionSnapshot,
} from './types.js';

const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
const CANONICAL_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/u;

export function parseOwnedSession(text: string): OwnedScenarioSession {
  const value = record(parseJson(text));
  requireSchema(value);
  const authority = parseAuthority(value['authority']);
  const proxyInstanceId = identifier(value['proxyInstanceId']);
  const dataPort = port(value['dataPort']);
  const capabilityValue = string(value['sessionCapability']);
  const mode = string(value['mode']);
  if (mode !== 'scenario' && mode !== 'passthrough') invalid();
  if (authority.proxyInstanceId !== proxyInstanceId || string(value['ownership']) !== 'owned') invalid();
  return {
    schemaVersion: 1,
    ownership: 'owned',
    proxyInstanceId,
    runId: identifier(value['runId']),
    mode,
    authority,
    dataPort,
    expiresAt: instant(value['expiresAt']),
    capability: new ScenarioSessionCapability(capabilityValue),
  };
}

export function parseHeartbeat(text: string): ScenarioHeartbeat {
  const value = record(parseJson(text));
  requireSchema(value);
  return {
    schemaVersion: 1,
    authority: parseAuthority(value['authority']),
    expiresAt: instant(value['expiresAt']),
  };
}

export function parseSnapshot(text: string): ScenarioSessionSnapshot {
  const value = record(parseJson(text));
  requireSchema(value);
  const authority = parseAuthority(value['authority']);
  const proxyInstanceId = identifier(value['proxyInstanceId']);
  if (authority.proxyInstanceId !== proxyInstanceId) invalid();
  return {
    schemaVersion: 1,
    proxyInstanceId,
    runId: identifier(value['runId']),
    mode: string(value['mode']),
    authority,
    dataPort: port(value['dataPort']),
    expiresAt: instant(value['expiresAt']),
    lifecycleState: string(value['lifecycleState']),
  };
}

export function parseRelease(text: string): ScenarioReleaseReceipt {
  const value = record(parseJson(text));
  requireSchema(value);
  return {
    schemaVersion: 1,
    proxyInstanceId: identifier(value['proxyInstanceId']),
    sessionId: identifier(value['sessionId']),
    releasedActivationId:
      value['releasedActivationId'] === null ? null : identifier(value['releasedActivationId']),
  };
}

export function parseJsonObject(text: string): Record<string, unknown> {
  return record(parseJson(text));
}

export function authorityHeaders(authority: ScenarioSessionAuthority): Readonly<Record<string, string>> {
  parseAuthority(authority);
  return {
    'X-Pots-Proxy-Instance-Id': authority.proxyInstanceId,
    'X-Pots-Scenario-Lease-Id': authority.leaseId,
    'X-Pots-Scenario-Fencing-Token': String(authority.fencingToken),
  };
}

export function safeIdentifier(value: string): string {
  if (!IDENTIFIER.test(value)) invalid();
  return value;
}

function parseAuthority(value: unknown): ScenarioSessionAuthority {
  const authority = record(value);
  const fencingToken = number(authority['fencingToken']);
  if (!Number.isSafeInteger(fencingToken) || fencingToken <= 0) invalid();
  return {
    proxyInstanceId: identifier(authority['proxyInstanceId']),
    sessionId: identifier(authority['sessionId']),
    leaseId: identifier(authority['leaseId']),
    fencingToken,
  };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    throw new ScenarioSessionClientError('session.protocol.response-invalid', null, true, error);
  }
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) invalid();
  return value as Record<string, unknown>;
}

function requireSchema(value: Record<string, unknown>): void {
  if (value['schemaVersion'] !== 1) invalid();
}

function identifier(value: unknown): string {
  const result = string(value);
  if (!IDENTIFIER.test(result)) invalid();
  return result;
}

function string(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0) invalid();
  return value;
}

function number(value: unknown): number {
  if (typeof value !== 'number') invalid();
  return value;
}

function port(value: unknown): number {
  const result = number(value);
  if (!Number.isInteger(result) || result < 1 || result > 65_535) invalid();
  return result;
}

function instant(value: unknown): string {
  const result = string(value);
  if (!CANONICAL_INSTANT.test(result)) invalid();
  return result;
}

function invalid(): never {
  throw new ScenarioSessionClientError('session.protocol.response-invalid', null, true);
}
