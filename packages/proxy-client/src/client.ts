import {
  ScenarioSessionClientError,
  type EnvironmentEventRequest,
  type OwnedScenarioSession,
  type ScenarioEnvironmentEventPage,
  type ScenarioHeartbeat,
  type ScenarioReleaseReceipt,
  type ScenarioSessionClientOptions,
  type ScenarioSessionRequestOptions,
  type ScenarioSessionSnapshot,
} from './types.js';
import { ScenarioSessionHttpTransport } from './transport.js';
import {
  authorityHeaders,
  parseHeartbeat,
  parseJsonObject,
  parseOwnedSession,
  parseRelease,
  parseSnapshot,
  safeIdentifier,
} from './wire.js';

const API_PATH = '/control/api/v1/scenario-sessions';
const MAX_EVENT_WAIT_MILLIS = 60_000;
const MAX_EVENT_LIMIT = 1_000;
const MAX_EVENT_BYTES = 64 * 1024 * 1024;

export class ScenarioSessionClient {
  private readonly transport: ScenarioSessionHttpTransport;
  private readonly authorizationHeaders: ScenarioSessionClientOptions['authorizationHeaders'];
  private readonly maxEventBytes: number;

  constructor(options: ScenarioSessionClientOptions) {
    this.transport = new ScenarioSessionHttpTransport({
      baseUrl: exactControlOrigin(options.controlUrl),
      requestTimeoutMs: options.requestTimeoutMs ?? 10_000,
      maxControlBytes: options.maxControlBytes ?? 64 * 1024,
      fetch: options.fetch ?? fetch,
    });
    this.authorizationHeaders = options.authorizationHeaders;
    this.maxEventBytes = options.maxEventBytes ?? MAX_EVENT_BYTES;
  }

  async acquire(
    commandId: string,
    runId: string,
    mode: 'scenario' | 'passthrough' = 'scenario',
    options: ScenarioSessionRequestOptions = {},
  ): Promise<OwnedScenarioSession> {
    const body = JSON.stringify({
      schemaVersion: 1,
      commandId: safeIdentifier(commandId),
      runId: safeIdentifier(runId),
      mode,
    });
    const response = await this.transport.request({
      method: 'POST',
      path: API_PATH,
      headers: await resolveAuthorizationHeaders(this.authorizationHeaders),
      body,
      timeoutMs: options.timeoutMs,
      signal: options.signal,
    });
    return parseOwnedSession(response);
  }

  async heartbeat(
    commandId: string,
    session: OwnedScenarioSession,
    options: ScenarioSessionRequestOptions = {},
  ): Promise<ScenarioHeartbeat> {
    const response = await this.transport.request({
      method: 'POST',
      path: sessionPath(session.authority.sessionId, 'heartbeat'),
      headers: session.capability.authorizationHeaders(),
      body: JSON.stringify({ schemaVersion: 1, commandId: safeIdentifier(commandId), authority: session.authority }),
      timeoutMs: options.timeoutMs,
      signal: options.signal,
    });
    const receipt = parseHeartbeat(response);
    if (!sameAuthority(receipt.authority, session.authority)) invalidResponse();
    return receipt;
  }

  async snapshot(
    sessionId: string,
    options: ScenarioSessionRequestOptions = {},
  ): Promise<ScenarioSessionSnapshot> {
    const response = await this.transport.request({
      method: 'GET',
      path: `${API_PATH}/${safeIdentifier(sessionId)}`,
      headers: await resolveAuthorizationHeaders(this.authorizationHeaders),
      timeoutMs: options.timeoutMs,
      signal: options.signal,
    });
    const snapshot = parseSnapshot(response);
    if (snapshot.authority.sessionId !== sessionId) invalidResponse();
    return snapshot;
  }

  async readEnvironmentEvents(
    session: OwnedScenarioSession,
    request: EnvironmentEventRequest,
  ): Promise<ScenarioEnvironmentEventPage> {
    const afterSequence = nonNegativeInteger(request.afterSequence, 'afterSequence');
    const waitMillis = boundedInteger(request.waitMillis ?? 0, MAX_EVENT_WAIT_MILLIS, 'waitMillis');
    const limit = boundedInteger(request.limit ?? 100, MAX_EVENT_LIMIT, 'limit');
    const byteLimit = boundedInteger(request.byteLimit ?? 1024 * 1024, MAX_EVENT_BYTES, 'byteLimit');
    const query = `?afterSequence=${afterSequence}&waitMillis=${waitMillis}&limit=${limit}&byteLimit=${byteLimit}`;
    const response = await this.transport.request({
      method: 'GET',
      path: `${sessionPath(session.authority.sessionId, 'environment-events')}${query}`,
      headers: {
        ...session.capability.authorizationHeaders(),
        ...authorityHeaders(session.authority),
      },
      timeoutMs: request.timeoutMs ?? Math.max(10_000, waitMillis + 5_000),
      signal: request.signal,
      maxResponseBytes: Math.min(this.maxEventBytes, byteLimit + 64 * 1024),
    });
    return parseJsonObject(response);
  }

  async release(
    commandId: string,
    session: OwnedScenarioSession,
    expectedActivationId: string | null = null,
    options: ScenarioSessionRequestOptions = {},
  ): Promise<ScenarioReleaseReceipt> {
    const receipt = await this.releaseRequest({
      operation: 'release',
      commandId,
      session,
      expectedActivationId,
      headers: session.capability.authorizationHeaders(),
      options,
    });
    if (receipt.proxyInstanceId !== session.proxyInstanceId || receipt.sessionId !== session.authority.sessionId) {
      invalidResponse();
    }
    return receipt;
  }

  async recoverRelease(
    commandId: string,
    session: OwnedScenarioSession,
    expectedActivationId: string | null = null,
    options: ScenarioSessionRequestOptions = {},
  ): Promise<ScenarioReleaseReceipt> {
    return this.releaseRequest({
      operation: 'recovery-release',
      commandId,
      session,
      expectedActivationId,
      headers: await resolveAuthorizationHeaders(this.authorizationHeaders),
      options,
    });
  }

  async closeSession(
    commandId: string,
    session: OwnedScenarioSession,
    expectedActivationId: string | null = null,
  ): Promise<ScenarioReleaseReceipt> {
    try {
      return await this.release(commandId, session, expectedActivationId);
    } finally {
      session.capability.close();
    }
  }

  private async releaseRequest(
    request: {
      readonly operation: 'release' | 'recovery-release';
      readonly commandId: string;
      readonly session: OwnedScenarioSession;
      readonly expectedActivationId: string | null;
      readonly headers: Readonly<Record<string, string>>;
      readonly options: ScenarioSessionRequestOptions;
    },
  ): Promise<ScenarioReleaseReceipt> {
    const response = await this.transport.request({
      method: 'POST',
      path: sessionPath(request.session.authority.sessionId, request.operation),
      headers: request.headers,
      body: JSON.stringify({
        schemaVersion: 1,
        commandId: safeIdentifier(request.commandId),
        authority: request.session.authority,
        expectedActivationId: request.expectedActivationId,
      }),
      timeoutMs: request.options.timeoutMs,
      signal: request.options.signal,
    });
    return parseRelease(response);
  }
}

export function createScenarioSessionClient(options: ScenarioSessionClientOptions): ScenarioSessionClient {
  return new ScenarioSessionClient(options);
}

function exactControlOrigin(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch (error) {
    throw new ScenarioSessionClientError('session.configuration.control-url-invalid', null, true, error);
  }
  if (
    url.protocol !== 'http:' ||
    url.hostname !== '127.0.0.1' ||
    url.port.length === 0 ||
    url.username.length > 0 ||
    url.password.length > 0 ||
    url.search.length > 0 ||
    url.hash.length > 0 ||
    (url.pathname !== '/' && url.pathname.length > 0)
  ) {
    throw new ScenarioSessionClientError('session.configuration.control-url-invalid', null, true);
  }
  return `http://127.0.0.1:${url.port}`;
}

function sessionPath(sessionId: string, operation: string): string {
  return `${API_PATH}/${safeIdentifier(sessionId)}/${safeIdentifier(operation)}`;
}

function sameAuthority(
  left: OwnedScenarioSession['authority'],
  right: OwnedScenarioSession['authority'],
): boolean {
  return left.proxyInstanceId === right.proxyInstanceId &&
    left.sessionId === right.sessionId &&
    left.leaseId === right.leaseId &&
    left.fencingToken === right.fencingToken;
}

function boundedInteger(value: number, max: number, name: string): number {
  if (!Number.isInteger(value) || value < 0 || value > max) {
    throw new TypeError(`${name} is out of bounds`);
  }
  return value;
}

function nonNegativeInteger(value: number, name: string): number {
  return boundedInteger(value, Number.MAX_SAFE_INTEGER, name);
}

function invalidResponse(): never {
  throw new ScenarioSessionClientError('session.protocol.response-invalid', null, true);
}

async function resolveAuthorizationHeaders(
  provider: ScenarioSessionClientOptions['authorizationHeaders'],
): Promise<Readonly<Record<string, string>>> {
  return typeof provider === 'function' ? provider() : provider;
}
