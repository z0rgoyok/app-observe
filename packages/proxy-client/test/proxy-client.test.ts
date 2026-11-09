import http from 'node:http';
import { once } from 'node:events';
import { describe, expect, it } from 'vitest';
import {
  ScenarioSessionClient,
  ScenarioSessionClientError,
  type ScenarioSessionAuthority,
} from '@app-observe/proxy-client';

const CAPABILITY = 'a'.repeat(43);
const AUTHORITY: ScenarioSessionAuthority = {
  proxyInstanceId: 'proxy-1',
  sessionId: 'session-1',
  leaseId: 'lease-1',
  fencingToken: 7,
};

describe('ScenarioSessionClient', () => {
  it('проводит acquire, heartbeat, snapshot, events и release по bounded HTTP', async () => {
    const fake = await startFakeProxy();
    const client = new ScenarioSessionClient({
      controlUrl: fake.url,
      authorizationHeaders: { Authorization: 'Bearer process-token' },
      requestTimeoutMs: 1_000,
    });
    try {
      const session = await client.acquire('command-1', 'run-1');
      const heartbeat = await client.heartbeat('command-2', session);
      const snapshot = await client.snapshot(AUTHORITY.sessionId);
      const events = await client.readEnvironmentEvents(session, {
        afterSequence: 3,
        waitMillis: 20,
        limit: 10,
        byteLimit: 4_096,
      });
      const release = await client.release('command-3', session, 'activation-1');

      expect(session.dataPort).toBe(8_080);
      expect(heartbeat.authority).toEqual(AUTHORITY);
      expect(snapshot.lifecycleState).toBe('active');
      expect(events).toMatchObject({ nextSequence: 4 });
      expect(release).toMatchObject({ sessionId: 'session-1', releasedActivationId: 'activation-1' });
      expect(fake.calls.map((call) => call.path)).toEqual([
        '/control/api/v1/scenario-sessions',
        '/control/api/v1/scenario-sessions/session-1/heartbeat',
        '/control/api/v1/scenario-sessions/session-1',
        '/control/api/v1/scenario-sessions/session-1/environment-events?afterSequence=3&waitMillis=20&limit=10&byteLimit=4096',
        '/control/api/v1/scenario-sessions/session-1/release',
      ]);
      expect(fake.calls[0]?.authorization).toBe('Bearer process-token');
      expect(fake.calls[1]?.authorization).toBe(`Bearer ${CAPABILITY}`);
      expect(fake.calls[3]?.fencingToken).toBe('7');
    } finally {
      await fake.close();
    }
  });

  it('сохраняет typed error и закрывает capability даже при ошибке release', async () => {
    const fake = await startFakeProxy({ releaseStatus: 409 });
    const client = new ScenarioSessionClient({
      controlUrl: fake.url,
      authorizationHeaders: { Authorization: 'Bearer process-token' },
      requestTimeoutMs: 1_000,
    });
    try {
      const session = await client.acquire('command-1', 'run-1');
      await expect(client.closeSession('command-2', session)).rejects.toMatchObject({
        code: 'session.release.conflict',
        statusCode: 409,
        outcomeKnown: true,
      } satisfies Partial<ScenarioSessionClientError>);
      expect(() => session.capability.authorizationHeaders()).toThrow(
        'session.capability.closed',
      );
    } finally {
      await fake.close();
    }
  });

  it('принимает только точный loopback control origin', () => {
    expect(() => new ScenarioSessionClient({
      controlUrl: 'http://localhost:9000',
      authorizationHeaders: {},
    })).toThrow('session.configuration.control-url-invalid');
  });
});

interface ProxyCall {
  readonly method: string;
  readonly path: string;
  readonly authorization: string;
  readonly fencingToken: string;
  readonly body: Record<string, unknown> | null;
}

async function startFakeProxy(options: { releaseStatus?: number } = {}): Promise<{
  readonly url: string;
  readonly calls: readonly ProxyCall[];
  close(): Promise<void>;
}> {
  const calls: ProxyCall[] = [];
  const server = http.createServer((request, response) => {
    void handleProxyRequest(request, response, calls, options.releaseStatus);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('proxy did not bind TCP');
  return {
    url: `http://127.0.0.1:${address.port}`,
    calls,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
    },
  };
}

async function handleProxyRequest(
  request: http.IncomingMessage,
  response: http.ServerResponse,
  calls: ProxyCall[],
  releaseStatus: number | undefined,
): Promise<void> {
  const body = await requestBody(request);
  const path = request.url ?? '';
  calls.push({
    method: request.method ?? '',
    path,
    authorization: request.headers.authorization ?? '',
    fencingToken: String(request.headers['x-pots-scenario-fencing-token'] ?? ''),
    body: body.length === 0 ? null : parseBody(body),
  });
  const responder = proxyResponders.find((candidate) => candidate.matches(request, path));
  if (responder === undefined) {
    send(response, 404, { schemaVersion: 1, error: { code: 'not-found' } });
    return;
  }
  responder.respond(response, releaseStatus ?? 200);
}

interface ProxyResponder {
  matches(request: http.IncomingMessage, path: string): boolean;
  respond(response: http.ServerResponse, releaseStatus: number): void;
}

const proxyResponders: readonly ProxyResponder[] = [
  {
    matches: (request, path) =>
      request.method === 'POST' && path === '/control/api/v1/scenario-sessions',
    respond: (response) => {
      sendAcquired(response);
    },
  },
  {
    matches: (_request, path) => path.endsWith('/heartbeat'),
    respond: (response) => {
      send(response, 200, {
        schemaVersion: 1,
        authority: AUTHORITY,
        expiresAt: '2026-11-09T12:01:00Z',
      });
    },
  },
  {
    matches: (_request, path) => path === '/control/api/v1/scenario-sessions/session-1',
    respond: (response) => {
      sendSnapshot(response);
    },
  },
  {
    matches: (_request, path) => path.includes('/environment-events?'),
    respond: (response) => {
      send(response, 200, { nextSequence: 4, events: [{ sequence: 4 }] });
    },
  },
  {
    matches: (_request, path) => path.endsWith('/release'),
    respond: (response, releaseStatus) => {
      sendRelease(response, releaseStatus);
    },
  },
];

function sendAcquired(response: http.ServerResponse): void {
  send(response, 200, {
    schemaVersion: 1,
    ownership: 'owned',
    proxyInstanceId: AUTHORITY.proxyInstanceId,
    runId: 'run-1',
    mode: 'scenario',
    authority: AUTHORITY,
    dataPort: 8_080,
    expiresAt: '2026-11-09T12:00:00Z',
    sessionCapability: CAPABILITY,
  });
}

function sendSnapshot(response: http.ServerResponse): void {
  send(response, 200, {
    schemaVersion: 1,
    proxyInstanceId: AUTHORITY.proxyInstanceId,
    runId: 'run-1',
    mode: 'scenario',
    authority: AUTHORITY,
    dataPort: 8_080,
    expiresAt: '2026-11-09T12:01:00Z',
    lifecycleState: 'active',
  });
}

function sendRelease(response: http.ServerResponse, status: number): void {
  send(response, status, status === 200
    ? {
        schemaVersion: 1,
        proxyInstanceId: AUTHORITY.proxyInstanceId,
        sessionId: AUTHORITY.sessionId,
        releasedActivationId: 'activation-1',
      }
    : { schemaVersion: 1, error: { code: 'session.release.conflict' } });
}

async function requestBody(request: http.IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk as Uint8Array));
  return Buffer.concat(chunks).toString('utf8');
}

function parseBody(body: string): Record<string, unknown> {
  return JSON.parse(body) as Record<string, unknown>;
}

function send(response: http.ServerResponse, status: number, body: unknown): void {
  const bytes = Buffer.from(JSON.stringify(body), 'utf8');
  response.writeHead(status, { 'content-type': 'application/json', 'content-length': bytes.length });
  response.end(bytes);
}
