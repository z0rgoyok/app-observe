import http from 'node:http';
import { once } from 'node:events';
import { describe, expect, it } from 'vitest';
import { act } from 'app-observe/ui';
import { createEmbeddedBridgeClient } from 'app-observe/embedded-bridge';
import {
  MemoryArtifactStore,
  cleanupStep,
  scenarioStep,
  type ScenarioDefinition,
} from '@app-observe/core';
import {
  AndroidDeviceRuntime,
  type CommandRequest,
  type CommandResult,
  type CommandRunner,
} from '@app-observe/android-runtime';
import {
  ScenarioSessionClient,
  type OwnedScenarioSession,
} from '@app-observe/proxy-client';
import { runObservedScenario } from '@app-observe/vitest';

const TARGET = { packageName: 'com.example.app', activity: '.MainActivity' };
const BRIDGE_INSTANCE = 'b'.repeat(32);
const AUTHORITY = {
  proxyInstanceId: 'proxy-1',
  sessionId: 'session-1',
  leaseId: 'lease-1',
  fencingToken: 1,
};

describe('stage 3 scenario engine', () => {
  it('проходит install, environment, launch, UI action, network assertion, evidence и cleanup', async () => {
    const bridge = await startFakeBridge();
    const proxy = await startFakeProxy();
    const adb = new AdbFixture();
    const runtime = new AndroidDeviceRuntime({ runner: adb, pollMs: 1 });
    const proxyClient = new ScenarioSessionClient({
      controlUrl: proxy.url,
      authorizationHeaders: { Authorization: 'Bearer process-token' },
      requestTimeoutMs: 1_000,
    });
    const bridgeClient = createEmbeddedBridgeClient({
      url: bridge.url,
      expectedBridgeInstanceId: BRIDGE_INSTANCE,
      requestTimeoutMs: 1_000,
    });
    const artifacts = new MemoryArtifactStore();
    let session: OwnedScenarioSession | undefined;

    try {
      await runObservedScenario(
        createScenario({
          runtime,
          proxyClient,
          bridgeClient,
          setSession: (value) => {
            session = value;
          },
          getSession: () => session,
        }),
        artifacts,
        'stage3-run',
      );

      expect(adb.commands).toContain('install -r -g /tmp/example.apk');
      expect(adb.commands).toContain('shell am start -W -n com.example.app/.MainActivity');
      expect(adb.commands).toContain('forward tcp:47001 tcp:8080');
      expect(adb.commands).toContain('forward tcp:47002 tcp:18081');
      expect(adb.commands).toContain('forward --remove tcp:47002');
      expect(adb.commands).toContain('forward --remove tcp:47001');
      expect(adb.commands.at(-1)).toBe('shell am force-stop com.example.app');
      expect(bridge.seenTaps).toBe(1);
      expect(proxy.calls).toContain('/control/api/v1/scenario-sessions/session-1/release');
      expect(artifacts.list().some((entry) => entry.name.endsWith('network-events.json'))).toBe(true);
      expect(artifacts.list().some((entry) => entry.name.endsWith('scenario-result.json'))).toBe(true);
    } finally {
      await Promise.all([bridge.close(), proxy.close()]);
    }
  });
});

interface ScenarioHarness {
  readonly runtime: AndroidDeviceRuntime;
  readonly proxyClient: ScenarioSessionClient;
  readonly bridgeClient: ReturnType<typeof createEmbeddedBridgeClient>;
  setSession(session: OwnedScenarioSession): void;
  getSession(): OwnedScenarioSession | undefined;
}

function createScenario(harness: ScenarioHarness): ScenarioDefinition {
  const { runtime, proxyClient, bridgeClient } = harness;
  return {
    id: 'generic-observed-app',
    timeoutMs: 5_000,
    cleanupTimeoutMs: 2_000,
    steps: [
      scenarioStep('environment.prepare', 'Prepare Android environment', 'prepare', async () => {
        await runtime.ensureDeviceReady(500);
        await runtime.installApk('/tmp/example.apk');
        await runtime.clearData(TARGET.packageName);
        await runtime.forceStop(TARGET.packageName);
        await runtime.launch(TARGET, 500);
        await runtime.waitForProcess(TARGET, { timeoutMs: 500 });
        await runtime.forward(47_001, 8_080);
        await runtime.forward(47_002, 18_081);
      }),
      scenarioStep('proxy.prepare', 'Acquire network environment', 'prepare', async (context) => {
        const acquired = await proxyClient.acquire('command-1', context.runId);
        harness.setSession(acquired);
        await proxyClient.heartbeat('command-2', acquired);
        await context.evidence.capture('session.json', {
          sessionId: acquired.authority.sessionId,
          dataPort: acquired.dataPort,
        }, 'application/json');
      }),
      scenarioStep('ui.launch', 'Wait for UI bridge', 'observe', async () => {
        await bridgeClient.waitHealth({ timeoutMs: 1_000 });
      }),
      scenarioStep('ui.action', 'Tap primary action and verify transition', 'action', async (context) => {
        const result = await act(
          async () => {
            await bridgeClient.tap({ kind: 'testTag', value: 'primary-action' });
          },
          { until: bridgeClient.text('completed'), timeoutMs: 1_000 },
        );
        await context.evidence.capture('ui-transition.json', {
          priorSatisfied: result.priorSatisfied,
          text: result.value.nodes[0]?.text ?? null,
        }, 'application/json');
      }),
      scenarioStep('network.assert', 'Assert observed exchange', 'network', async (context) => {
        const current = requireSession(harness.getSession());
        const page = await proxyClient.readEnvironmentEvents(current, {
          afterSequence: 0,
          waitMillis: 0,
          limit: 10,
          byteLimit: 16_384,
        });
        expect(page['events']).toEqual([{ sequence: 1, method: 'GET', path: '/api/catalog' }]);
        await context.evidence.capture('network-events.json', page, 'application/json');
      }),
    ],
    cleanup: [
      cleanupStep('proxy.cleanup', 'Release network environment', async (context) => {
        const current = harness.getSession();
        if (current !== undefined) {
          await proxyClient.closeSession('command-release', current);
          await context.evidence.capture('release.txt', 'released');
        }
      }),
      cleanupStep('android.cleanup', 'Remove Android runtime resources', async () => {
        const report = await runtime.cleanup(TARGET);
        expect(report.failures).toEqual([]);
      }),
    ],
  };
}

class AdbFixture implements CommandRunner {
  readonly commands: string[] = [];

  run(request: CommandRequest): Promise<CommandResult> {
    const command = request.args.join(' ');
    this.commands.push(command);
    if (command.includes('get-state')) return Promise.resolve(output('device'));
    if (command.includes('getprop sys.boot_completed')) return Promise.resolve(output('1'));
    if (command.includes('install -r -g')) return Promise.resolve(output('Success'));
    if (command.includes('pm clear')) return Promise.resolve(output('Success'));
    if (command.includes('am force-stop')) return Promise.resolve(output(''));
    if (command.includes('am start -W')) return Promise.resolve(output('Status: ok'));
    if (command.includes('pidof')) return Promise.resolve(output('4242'));
    if (command.includes('forward --remove')) return Promise.resolve(output(''));
    if (command.includes('forward tcp:')) return Promise.resolve(output(''));
    return Promise.resolve({ exitCode: 1, stdout: '', stderr: `unexpected command: ${command}` });
  }
}

async function startFakeBridge(): Promise<{
  readonly url: string;
  readonly seenTaps: number;
  close(): Promise<void>;
}> {
  const state = { taps: 0 };
  const server = http.createServer((request, response) => {
    void handleBridgeRequest(request, response, state);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('bridge did not bind TCP');
  return {
    url: `http://127.0.0.1:${address.port}`,
    get seenTaps() {
      return state.taps;
    },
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

async function handleBridgeRequest(
  request: http.IncomingMessage,
  response: http.ServerResponse,
  state: { taps: number },
): Promise<void> {
  const body = await readBody(request);
  const payload = body.length === 0 ? {} : JSON.parse(body) as Record<string, unknown>;
  if (request.url === '/health') {
    send(response, 200, envelope({
      bridgeVersion: '0.1.0-test',
      protocolVersion: '18',
      capabilities: ['screen-model-snapshot-v1', 'screen-model-observe-v1', 'selector-tap-v1'],
      failureCategories: [],
      processHealth: 'ready',
      networkBinding: { ready: false },
      startBarrier: { ready: false },
    }));
    return;
  }
  if (request.url === '/observe') {
    send(response, 200, observeResponse(payload, state.taps > 0));
    return;
  }
  if (request.url === '/tap-selector' && payload['selector'] !== undefined) {
    state.taps += 1;
    send(response, 200, tapResponse());
    return;
  }
  send(response, 404, envelope({ error: { category: 'not-found', message: 'unsupported' } }));
}

function observeResponse(payload: Record<string, unknown>, completed: boolean): Record<string, unknown> {
  const matched = completed ? [uiNode({ text: 'completed' })] : [];
  const queries: readonly unknown[] = Array.isArray(payload['queries']) ? payload['queries'] : [];
  const projections = queries.flatMap((query) => {
    if (typeof query !== 'object' || query === null) return [];
    const id = (query as Record<string, unknown>)['id'];
    return [{
      queryId: typeof id === 'string' ? id : '',
      matchedCount: matched.length,
      nodes: matched,
    }];
  });
  return envelope({
    capturedAtEpochMs: 1,
    screenId: completed ? 'screen-2' : 'screen-1',
    source: 'semantics',
    projections,
  });
}

function tapResponse(): Record<string, unknown> {
  return envelope({
    status: 'success',
    stopReason: null,
    attempts: 1,
    screenId: 'screen-2',
    source: 'semantics',
    matchedCount: 1,
    nodes: [uiNode({ text: 'completed' })],
    proofSnapshot: {
      screenId: 'screen-2',
      source: 'semantics',
      capturedAtEpochMs: 2,
      root: uiNode({ text: 'completed' }),
    },
  });
}

async function startFakeProxy(): Promise<{
  readonly url: string;
  readonly calls: string[];
  close(): Promise<void>;
}> {
  const calls: string[] = [];
  const server = http.createServer((request, response) => {
    void handleProxyRequest(request, response, calls);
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
  calls: string[],
): Promise<void> {
  await readBody(request);
  const path = request.url ?? '';
  calls.push(path);
  if (request.method === 'POST' && path === '/control/api/v1/scenario-sessions') {
    send(response, 200, {
      schemaVersion: 1,
      ownership: 'owned',
      proxyInstanceId: AUTHORITY.proxyInstanceId,
      runId: 'stage3-run',
      mode: 'scenario',
      authority: AUTHORITY,
      dataPort: 8_080,
      expiresAt: '2026-11-09T12:00:00Z',
      sessionCapability: 'c'.repeat(43),
    });
  } else if (path.endsWith('/heartbeat')) {
    send(response, 200, { schemaVersion: 1, authority: AUTHORITY, expiresAt: '2026-11-09T12:01:00Z' });
  } else if (path.includes('/environment-events?')) {
    send(response, 200, {
      nextSequence: 1,
      events: [{ sequence: 1, method: 'GET', path: '/api/catalog' }],
    });
  } else if (path.endsWith('/release')) {
    send(response, 200, {
      schemaVersion: 1,
      proxyInstanceId: AUTHORITY.proxyInstanceId,
      sessionId: AUTHORITY.sessionId,
      releasedActivationId: null,
    });
  } else {
    send(response, 404, { schemaVersion: 1, error: { code: 'not-found' } });
  }
}

function envelope(body: Record<string, unknown>): Record<string, unknown> {
  return {
    ...body,
    backend: 'app-embedded-bridge',
    modelLevel: 'screen-model-v1',
    scope: 'run-scoped',
    bridgeInstanceId: BRIDGE_INSTANCE,
  };
}

function uiNode(overrides: Record<string, unknown>): Record<string, unknown> {
  return {
    stableId: null,
    testTag: null,
    accessibilityId: null,
    text: null,
    contentDescription: null,
    role: null,
    bounds: { left: 0, top: 0, right: 100, bottom: 50 },
    visible: true,
    scrollable: false,
    clickable: true,
    enabled: true,
    source: 'test',
    children: [],
    ...overrides,
  };
}

async function readBody(request: http.IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk as Uint8Array));
  return Buffer.concat(chunks).toString('utf8');
}

function send(response: http.ServerResponse, status: number, body: unknown): void {
  const bytes = Buffer.from(JSON.stringify(body), 'utf8');
  response.writeHead(status, { 'content-type': 'application/json', 'content-length': bytes.length });
  response.end(bytes);
}

function output(stdout: string): CommandResult {
  return { exitCode: 0, stdout, stderr: '' };
}

function requireSession(session: OwnedScenarioSession | undefined): OwnedScenarioSession {
  if (session === undefined) throw new Error('session was not acquired');
  return session;
}
