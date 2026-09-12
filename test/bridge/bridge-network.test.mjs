/**
 * bridge-network protocol: полный stateful fake bridge (pinned protocol 18
 * wire). Проверяются: порядок/поля запросов, epoch/revision, same-vs-foreign
 * binding, prepare не активирует barrier, ошибки/потерянные ответы mutation,
 * restart (новый instance), cancellation, import без I/O.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';

import { BridgeNetworkProtocol } from '../../dist/application/bridge/network.js';
import {
  createEmbeddedBridgeClient,
  BridgePreconditionError,
  BridgeForeignBindingError,
  BridgePartialReceiptError,
  BridgeAlreadyActivatedError,
  BridgeProtocolStateError,
  BridgeTerminalStateError,
  BridgeInstanceMismatchError,
} from 'app-observe/embedded-bridge';

const INSTANCE = 'c'.repeat(32);
const GENESIS = '0'.repeat(64);

function envelope(body) {
  return {
    ...body,
    backend: 'app-embedded-bridge',
    modelLevel: 'screen-model-v1',
    scope: 'run-scoped',
    bridgeInstanceId: body.bridgeInstanceId ?? INSTANCE,
  };
}

function authorityWire(a) {
  return { runId: a.runId, bindingId: a.bindingId, proxyInstanceId: a.proxyInstanceId };
}

function sessionWire(s) {
  return {
    proxyInstanceId: s.proxyInstanceId,
    sessionId: s.sessionId,
    leaseId: s.leaseId,
    fencingToken: s.fencingToken,
    activationId: s.activationId,
  };
}

function receipt({ operation, ready = true, state, authority = null, epoch = 0, routeRevision = 0, leaseRevision = 0, leaseRemainingMs = null, route = null, session = null, transitionHash = GENESIS, tombstone = null }) {
  return {
    protocol: 'run-scoped-application-network-binding-v1',
    operation,
    ready,
    state,
    authority,
    targetLocalFencingEpoch: epoch,
    routeRevision,
    leaseRevision,
    leaseRemainingMs,
    route,
    sessionBinding: session,
    transitionHash,
    tombstone,
  };
}

/**
 * Fake bridge: настоящий state machine (base→quiesced→bound; barrier
 * waiting→activated) поверх wire-эндпоинтов.
 */
async function startStatefulBridge({ protocolVersion = '18', faults = {}, activationPolicy = 'allow', slowHealthMs = 0 } = {}) {
  const state = {
    instanceId: INSTANCE,
    network: {
      state: 'base',
      authority: null,
      epoch: 0,
      routeRevision: 0,
      leaseRevision: 0,
      leaseRemainingMs: null,
      route: null,
      session: null,
      transitionHash: GENESIS,
      tombstone: null,
    },
    barrier: { state: 'waiting', activation: null },
  };
  const seen = { calls: [] };
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const payload = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    seen.calls.push({ path: req.url, payload });
    const reply = (status, body) => {
      const bytes = Buffer.from(JSON.stringify(envelope(body)), 'utf8');
      res.writeHead(status, { 'content-type': 'application/json', 'content-length': bytes.length });
      res.end(bytes);
    };
    const error = (status, category, message) =>
      reply(status, { error: { category, message } });

    if (req.url === '/health') {
      if (slowHealthMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, slowHealthMs));
      }
      reply(200, {
        bridgeVersion: '0.6.0-fake',
        protocolVersion,
        capabilities: [
          'run-scoped-application-network-binding-v1',
          'run-scoped-application-start-barrier-v1',
          'screen-model-snapshot-v1',
        ],
        failureCategories: [],
        processHealth: 'ready',
        networkBinding: { ready: true, protocol: 'run-scoped-application-network-binding-v1' },
        startBarrier: { ready: true, protocol: 'run-scoped-application-start-barrier-v1', state: state.barrier.state },
      });
      return;
    }
    if (payload.expectedBridgeInstanceId !== state.instanceId) {
      error(409, 'bridge-instance-mismatch', 'expectedBridgeInstanceId does not match');
      return;
    }
    if (faults.dropPath === req.url && faults.dropOnce) {
      faults.dropOnce = false;
      res.destroy(); // потерянный mutation response
      return;
    }
    if (faults.errorPath === req.url) {
      error(500, 'protocol-error', 'injected mutation failure');
      return;
    }

    const net = state.network;
    const checkAuthority = (expected) => {
      const a = payload.authority;
      if (net.authority === null && expected) {
        // register впервые
        net.authority = authorityWire(a);
        net.epoch = 1;
        net.routeRevision = 1;
        return true;
      }
      if (a && net.authority && JSON.stringify(a) !== JSON.stringify(net.authority)) {
        error(409, 'network-binding-conflict', 'foreign authority');
        return false;
      }
      return true;
    };

    if (req.url === '/runtime-network/status') {
      reply(200, receipt({
        operation: 'status',
        state: net.state,
        authority: net.authority,
        epoch: net.epoch,
        routeRevision: net.routeRevision,
        leaseRevision: net.leaseRevision,
        leaseRemainingMs: net.leaseRemainingMs,
        route: net.route,
        session: net.session,
        transitionHash: net.transitionHash,
      }));
      return;
    }
    if (req.url === '/runtime-network/register') {
      if (!checkAuthority(true)) return;
      if (net.state === 'bound') {
        error(409, 'network-binding-conflict', 'already bound');
        return;
      }
      reply(200, receipt({
        operation: 'register',
        state: net.state,
        authority: net.authority,
        epoch: net.epoch,
        routeRevision: net.routeRevision,
        transitionHash: net.transitionHash,
      }));
      return;
    }
    if (req.url === '/runtime-network/quiesce') {
      if (!checkAuthority(false)) return;
      if (payload.targetLocalFencingEpoch !== net.epoch || payload.expectedRouteRevision !== net.routeRevision) {
        error(409, 'network-binding-conflict', 'epoch/revision mismatch');
        return;
      }
      net.state = 'quiesced';
      net.routeRevision += 1;
      reply(200, receipt({
        operation: 'quiesce',
        state: net.state,
        authority: net.authority,
        epoch: net.epoch,
        routeRevision: net.routeRevision,
        transitionHash: net.transitionHash,
      }));
      return;
    }
    if (req.url === '/runtime-network/bind') {
      if (!checkAuthority(false)) return;
      if (net.state !== 'quiesced') {
        error(409, 'network-binding-conflict', `bind requires quiesced, got ${net.state}`);
        return;
      }
      net.state = 'bound';
      net.route = payload.route;
      net.session = sessionWire(payload.sessionBinding);
      net.routeRevision += 1;
      net.leaseRevision += 1;
      net.leaseRemainingMs = 600000;
      net.transitionHash = GENESIS;
      reply(200, receipt({
        operation: 'bind',
        state: net.state,
        authority: net.authority,
        epoch: net.epoch,
        routeRevision: net.routeRevision,
        leaseRevision: net.leaseRevision,
        leaseRemainingMs: net.leaseRemainingMs,
        route: net.route,
        session: net.session,
        transitionHash: net.transitionHash,
      }));
      return;
    }
    if (req.url === '/runtime-start-barrier/status') {
      reply(200, {
        protocol: 'run-scoped-application-start-barrier-v1',
        operation: 'status',
        ready: true,
        state: state.barrier.state,
        activation: state.barrier.activation,
      });
      return;
    }
    if (req.url === '/runtime-start-barrier/activate') {
      if (net.state !== 'bound') {
        error(409, 'network-binding-conflict', 'network must be bound before startup');
        return;
      }
      if (state.barrier.state === 'activated') {
        error(409, 'network-binding-conflict', 'already activated');
        return;
      }
      if (activationPolicy === 'reject') {
        error(500, 'bridge-internal-error', 'activation rejected');
        return;
      }
      state.barrier.state = 'activated';
      state.barrier.activation = {
        baselineId: payload.baselineId,
        adapterId: payload.adapterId,
        mappingDigest: payload.mappingDigest,
      };
      reply(200, {
        protocol: 'run-scoped-application-start-barrier-v1',
        operation: 'activate',
        ready: true,
        state: 'activated',
        activation: state.barrier.activation,
      });
      return;
    }
    error(404, 'protocol-error', `unsupported endpoint: ${req.url}`);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  return {
    url: `http://127.0.0.1:${port}`,
    state,
    seen,
    restart(newInstance) {
      state.instanceId = newInstance;
      state.network = { state: 'base', authority: null, epoch: 0, routeRevision: 0, leaseRevision: 0, leaseRemainingMs: null, route: null, session: null, transitionHash: GENESIS, tombstone: null };
      state.barrier = { state: 'waiting', activation: null };
    },
    close: () => new Promise((done) => server.close(() => done())),
  };
}

function makeAuthority() {
  return {
    runId: `run-${randomUUID()}`,
    bindingId: `bind-${randomUUID().slice(0, 8)}`,
    proxyInstanceId: `proxy-${randomUUID().slice(0, 8)}`,
  };
}

function makeSession(proxyInstanceId) {
  return {
    proxyInstanceId,
    sessionId: `session-${randomUUID().slice(0, 8)}`,
    leaseId: `lease-${randomUUID().slice(0, 8)}`,
    fencingToken: 7,
    activationId: `activation-${randomUUID().slice(0, 8)}`,
  };
}

test('импорт клиента не делает I/O и не требует instance', async () => {
  const client = createEmbeddedBridgeClient({ url: 'http://127.0.0.1:1' });
  assert.equal(typeof client.prepareNetwork, 'function');
  // Вызов до health: локальная ошибка preflight (instance неизвестен),
  // а не сетевая — доказательство отсутствия I/O на создании/вызове.
  await assert.rejects(client.preflight(), (error) => error.name === 'BridgePreflightError');
});

test('prepareNetwork: register→quiesce→bind с epoch/revision; barrier не активируется', async () => {
  const fake = await startStatefulBridge();
  const client = createEmbeddedBridgeClient({
    url: fake.url,
    expectedBridgeInstanceId: INSTANCE,
  });
  try {
    const health = await client.health();
    assert.equal(health.protocolVersion, '18');
    const authority = makeAuthority();
    const session = makeSession(authority.proxyInstanceId);
    const prepared = await client.prepareNetwork({
      authority,
      route: { host: '127.0.0.1', port: 41855 },
      sessionBinding: session,
      ttlMs: 600000,
    });
    assert.equal(prepared.receipt.state, 'bound');
    assert.ok(prepared.targetLocalFencingEpoch >= 1);
    assert.ok(prepared.routeRevision >= 3);
    assert.equal(fake.state.barrier.state, 'waiting', 'prepare не активирует barrier');
    const paths = fake.seen.calls.map((call) => call.path);
    // health (явный вызов теста) + readStatus (network+barrier) + мутации.
    assert.deepEqual(paths, [
      '/health',
      '/runtime-network/status',
      '/runtime-start-barrier/status',
      '/runtime-network/register',
      '/runtime-network/quiesce',
      '/runtime-network/bind',
    ]);
    // Проверка порядка: register до quiesce до bind; поля запросов точные.
    const register = fake.seen.calls.find((call) => call.path === '/runtime-network/register');
    assert.deepEqual(register.payload.authority, authorityWire(authority));
    assert.equal(register.payload.ttlMs, 600000);
    const quiesce = fake.seen.calls.find((call) => call.path === '/runtime-network/quiesce');
    assert.equal(quiesce.payload.targetLocalFencingEpoch, prepared.targetLocalFencingEpoch);
    const bind = fake.seen.calls.find((call) => call.path === '/runtime-network/bind');
    assert.deepEqual(bind.payload.route, { host: '127.0.0.1', port: 41855 });
    assert.deepEqual(bind.payload.sessionBinding, sessionWire(session));
  } finally {
    await fake.close();
  }
});

test('activate: proof с baseline; повторный activate с тем же mapping — без mutation', async () => {
  const fake = await startStatefulBridge();
  const client = createEmbeddedBridgeClient({ url: fake.url, expectedBridgeInstanceId: INSTANCE });
  try {
    const authority = makeAuthority();
    const prepared = await client.prepareNetwork({
      authority,
      route: { host: '127.0.0.1', port: 41855 },
      sessionBinding: makeSession(authority.proxyInstanceId),
      ttlMs: 600000,
    });
    const baseline = { baselineId: 'b-1', adapterId: 'a-1', mappingDigest: '0'.repeat(64) };
    const proof = await client.activate({ prepared, ...baseline });
    assert.equal(proof.startBarrierStatus.state, 'activated');
    assert.equal(proof.startBarrierStatus.activation.baselineId, 'b-1');

    // Повторный activate: уже activated тем же mapping — proof без нового activate.
    const callsBefore = fake.seen.calls.length;
    const again = await client.activate({ prepared, ...baseline });
    assert.equal(again.startBarrierStatus.state, 'activated');
    const activateCalls = fake.seen.calls
      .slice(callsBefore)
      .filter((call) => call.path === '/runtime-start-barrier/activate');
    assert.equal(activateCalls.length, 0, 'нет новой mutation при доказанном same-mapping');
  } finally {
    await fake.close();
  }
});

test('activate чужим mapping: BridgeAlreadyActivatedError без mutation', async () => {
  const fake = await startStatefulBridge();
  const client = createEmbeddedBridgeClient({ url: fake.url, expectedBridgeInstanceId: INSTANCE });
  try {
    const authority = makeAuthority();
    const prepared = await client.prepareNetwork({
      authority,
      route: { host: '127.0.0.1', port: 41855 },
      sessionBinding: makeSession(authority.proxyInstanceId),
      ttlMs: 600000,
    });
    await client.activate({ prepared, baselineId: 'b-1', adapterId: 'a-1', mappingDigest: '0'.repeat(64) });
    const callsBefore = fake.seen.calls.length;
    await assert.rejects(
      client.activate({ prepared, baselineId: 'b-other', adapterId: 'a-1', mappingDigest: '1'.repeat(64) }),
      (error) => error instanceof BridgeAlreadyActivatedError,
    );
    const activateCalls = fake.seen.calls
      .slice(callsBefore)
      .filter((call) => call.path === '/runtime-start-barrier/activate');
    assert.equal(activateCalls.length, 0);
  } finally {
    await fake.close();
  }
});

test('чужой bound binding: prepareNetwork не перехватывает — ForeignBindingError', async () => {
  const fake = await startStatefulBridge();
  const client = createEmbeddedBridgeClient({ url: fake.url, expectedBridgeInstanceId: INSTANCE });
  try {
    // Чужой владелец подготовил сеть.
    const other = makeAuthority();
    await client.prepareNetwork({
      authority: other,
      route: { host: '127.0.0.1', port: 1111 },
      sessionBinding: makeSession(other.proxyInstanceId),
      ttlMs: 600000,
    });
    const mine = makeAuthority();
    const callsBefore = fake.seen.calls.length;
    await assert.rejects(
      client.prepareNetwork({
        authority: mine,
        route: { host: '127.0.0.1', port: 2222 },
        sessionBinding: makeSession(mine.proxyInstanceId),
        ttlMs: 600000,
      }),
      (error) => error instanceof BridgeForeignBindingError,
    );
    const mutations = fake.seen.calls
      .slice(callsBefore)
      .filter((call) => /register|quiesce|bind/.test(call.path));
    assert.equal(mutations.length, 0, 'никаких mutation по чужому binding');
  } finally {
    await fake.close();
  }
});

test('same bound: повторный prepareNetwork — reconciliation без mutation', async () => {
  const fake = await startStatefulBridge();
  const client = createEmbeddedBridgeClient({ url: fake.url, expectedBridgeInstanceId: INSTANCE });
  try {
    const authority = makeAuthority();
    const session = makeSession(authority.proxyInstanceId);
    const first = await client.prepareNetwork({
      authority,
      route: { host: '127.0.0.1', port: 41855 },
      sessionBinding: session,
      ttlMs: 600000,
    });
    const callsBefore = fake.seen.calls.length;
    const second = await client.prepareNetwork({
      authority,
      route: { host: '127.0.0.1', port: 41855 },
      sessionBinding: session,
      ttlMs: 600000,
    });
    assert.equal(second.routeRevision, first.routeRevision);
    const mutations = fake.seen.calls
      .slice(callsBefore)
      .filter((call) => /register|quiesce|bind/.test(call.path));
    assert.equal(mutations.length, 0);
  } finally {
    await fake.close();
  }
});

test('потерянный mutation response: BridgePartialReceiptError с последним receipt', async () => {
  const fake = await startStatefulBridge({ faults: { dropPath: '/runtime-network/quiesce', dropOnce: true } });
  const client = createEmbeddedBridgeClient({ url: fake.url, expectedBridgeInstanceId: INSTANCE });
  try {
    const authority = makeAuthority();
    await assert.rejects(
      client.prepareNetwork({
        authority,
        route: { host: '127.0.0.1', port: 41855 },
        sessionBinding: makeSession(authority.proxyInstanceId),
        ttlMs: 600000,
      }),
      (error) =>
        error instanceof BridgePartialReceiptError && error.phase === 'quiesce',
    );
    // Состояние: register применён; повторный prepare — не слепой register.
    const status = await client.preflight();
    assert.equal(status.network.authority.runId, authority.runId);
  } finally {
    await fake.close();
  }
});

test('injected error mutation: ошибка пробрасывается как partial receipt', async () => {
  const fake = await startStatefulBridge({ faults: { errorPath: '/runtime-network/bind' } });
  const client = createEmbeddedBridgeClient({ url: fake.url, expectedBridgeInstanceId: INSTANCE });
  try {
    const authority = makeAuthority();
    await assert.rejects(
      client.prepareNetwork({
        authority,
        route: { host: '127.0.0.1', port: 41855 },
        sessionBinding: makeSession(authority.proxyInstanceId),
        ttlMs: 600000,
      }),
      (error) => error instanceof BridgePartialReceiptError && error.phase === 'bind',
    );
  } finally {
    await fake.close();
  }
});

test('restart bridge: instance mismatch прерывает prepare/activate; новый client обязателен', async () => {
  const fake = await startStatefulBridge();
  const client = createEmbeddedBridgeClient({ url: fake.url, expectedBridgeInstanceId: INSTANCE });
  try {
    const authority = makeAuthority();
    const prepared = await client.prepareNetwork({
      authority,
      route: { host: '127.0.0.1', port: 41855 },
      sessionBinding: makeSession(authority.proxyInstanceId),
      ttlMs: 600000,
    });
    fake.restart('d'.repeat(32)); // новый процесс bridge
    await assert.rejects(
      client.activate({
        prepared,
        baselineId: 'b-1',
        adapterId: 'a-1',
        mappingDigest: '0'.repeat(64),
      }),
      BridgeInstanceMismatchError,
    );
  } finally {
    await fake.close();
  }
});

test('неверный protocolVersion: health → BridgePreflightError', async () => {
  const fake = await startStatefulBridge({ protocolVersion: '16' });
  const client = createEmbeddedBridgeClient({ url: fake.url });
  try {
    await assert.rejects(client.health(), (error) => error.name === 'BridgePreflightError');
  } finally {
    await fake.close();
  }
});

test('waitHealth: bounded retry только на ошибках доступности', async () => {
  // Сервер, доступный не сразу.
  const fake = await startStatefulBridge();
  const client = createEmbeddedBridgeClient({ url: fake.url });
  const health = await client.waitHealth({ timeoutMs: 5000 });
  assert.equal(health.bridgeInstanceId, INSTANCE);

  // Недоступный URL — TimeoutError по бюджету.
  const dead = createEmbeddedBridgeClient({ url: 'http://127.0.0.1:1' });
  await assert.rejects(dead.waitHealth({ timeoutMs: 700 }), (error) => error.name === 'TimeoutError');
  await fake.close();
});

test('preflight: ожидания проверяются read-only; mismatch → BridgePreconditionError', async () => {
  const fake = await startStatefulBridge();
  const client = createEmbeddedBridgeClient({ url: fake.url, expectedBridgeInstanceId: INSTANCE });
  try {
    await assert.rejects(
      client.preflight({ networkState: 'bound' }),
      (error) => error instanceof BridgePreconditionError,
    );
    const status = await client.preflight({ networkState: 'base' });
    assert.equal(status.startBarrier.state, 'waiting');
    // Никаких mutation при preflight.
    const mutations = fake.seen.calls.filter((call) => /register|quiesce|bind|activate/.test(call.path));
    assert.equal(mutations.length, 0);
  } finally {
    await fake.close();
  }
});

test('неверное wire-состояние в receipt: BridgeProtocolStateError', async () => {
  // Фейковый сервер отдаёт неизвестное состояние.
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const payload = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    const body = payload.expectedBridgeInstanceId !== INSTANCE
      ? { error: { category: 'bridge-instance-mismatch', message: 'no' } }
      : receipt({ operation: 'status', state: 'teleported', epoch: 0, routeRevision: 0 });
    const bytes = Buffer.from(JSON.stringify(envelope(body)), 'utf8');
    res.writeHead(200, { 'content-type': 'application/json', 'content-length': bytes.length });
    res.end(bytes);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const client = createEmbeddedBridgeClient({
      url: `http://127.0.0.1:${server.address().port}`,
      expectedBridgeInstanceId: INSTANCE,
    });
    await assert.rejects(client.preflight(), BridgeProtocolStateError);
  } finally {
    server.closeAllConnections();
    await new Promise((done) => server.close(() => done()));
  }
});

test('abort: waitHealth отменяется по сигналу', async () => {
  const controller = new AbortController();
  const client = createEmbeddedBridgeClient({ url: 'http://127.0.0.1:1' });
  const pending = client.waitHealth({ timeoutMs: 10000, signal: controller.signal });
  setTimeout(() => controller.abort(), 80);
  await assert.rejects(pending, (error) => error.name === 'AbortError');
});

test('activate: stale PreparedNetwork (другой instance) отклоняется', async () => {
  const authority = makeAuthority();
  const sessionBinding = makeSession(authority.proxyInstanceId);
  const route = { host: '127.0.0.1', port: 1234 };
  const networkReceipt = {
    protocol: 'run-scoped-application-network-binding-v1',
    operation: 'status',
    ready: true,
    state: 'bound',
    authority,
    route,
    sessionBinding,
    targetLocalFencingEpoch: 9,
    routeRevision: 9,
    leaseRevision: 1,
    leaseRemainingMs: 1000,
    transitionHash: 'b'.repeat(64),
    tombstone: null,
  };
  const barrier = {
    protocol: 'run-scoped-application-start-barrier-v1',
    operation: 'status',
    ready: true,
    state: 'activated',
    activation: {
      baselineId: 'baseline',
      adapterId: 'adapter',
      mappingDigest: 'c'.repeat(64),
      networkTransitionHash: 'a'.repeat(64),
    },
  };
  const calls = [];
  const protocol = new BridgeNetworkProtocol(
    {
      post: async (path) => {
        calls.push(path);
        return path === '/runtime-network/status' ? networkReceipt : barrier;
      },
    },
    () => 'new-instance',
  );
  const prepared = {
    instanceId: 'old-instance',
    authority,
    route,
    sessionBinding,
    targetLocalFencingEpoch: 1,
    routeRevision: 1,
    receipt: { ...networkReceipt, transitionHash: 'a'.repeat(64) },
  };
  await assert.rejects(
    protocol.activate({
      prepared,
      baselineId: 'baseline',
      adapterId: 'adapter',
      mappingDigest: 'c'.repeat(64),
    }),
    (error) =>
      error instanceof BridgePreconditionError && /stale|instance/.test(error.message),
  );
});

test('activate: mismatch epoch/revision/transition proof отклоняется', async () => {
  const authority = makeAuthority();
  const sessionBinding = makeSession(authority.proxyInstanceId);
  const route = { host: '127.0.0.1', port: 1234 };
  const current = {
    protocol: 'run-scoped-application-network-binding-v1',
    operation: 'status',
    ready: true,
    state: 'bound',
    authority,
    route,
    sessionBinding,
    targetLocalFencingEpoch: 9,
    routeRevision: 9,
    leaseRevision: 1,
    leaseRemainingMs: 1000,
    transitionHash: 'b'.repeat(64),
    tombstone: null,
  };
  const barrier = {
    protocol: 'run-scoped-application-start-barrier-v1',
    operation: 'status',
    ready: true,
    state: 'activated',
    activation: {
      baselineId: 'baseline',
      adapterId: 'adapter',
      mappingDigest: 'c'.repeat(64),
      networkTransitionHash: 'b'.repeat(64),
    },
  };
  const protocol = new BridgeNetworkProtocol(
    { post: async (path) => (path === '/runtime-network/status' ? current : barrier) },
    () => 'same-instance',
  );
  // (a) epoch/revision prepared устарели относительно текущего статуса.
  const stale = {
    instanceId: 'same-instance',
    authority,
    route,
    sessionBinding,
    targetLocalFencingEpoch: 1,
    routeRevision: 1,
    receipt: { ...current, transitionHash: 'b'.repeat(64) },
  };
  await assert.rejects(
    protocol.activate({
      prepared: stale,
      baselineId: 'baseline',
      adapterId: 'adapter',
      mappingDigest: 'c'.repeat(64),
    }),
    (error) =>
      error instanceof BridgePreconditionError && /epoch|revision/.test(error.message),
  );
  // (b) prepared свежий, но activation proof привязан к чужому transition.
  const fresh = {
    instanceId: 'same-instance',
    authority,
    route,
    sessionBinding,
    targetLocalFencingEpoch: 9,
    routeRevision: 9,
    receipt: current,
  };
  const foreignProofBarrier = {
    ...barrier,
    activation: { ...barrier.activation, networkTransitionHash: 'a'.repeat(64) },
  };
  const protocolForeignProof = new BridgeNetworkProtocol(
    {
      post: async (path) =>
        path === '/runtime-network/status' ? current : foreignProofBarrier,
    },
    () => 'same-instance',
  );
  await assert.rejects(
    protocolForeignProof.activate({
      prepared: fresh,
      baselineId: 'baseline',
      adapterId: 'adapter',
      mappingDigest: 'c'.repeat(64),
    }),
    (error) =>
      error instanceof BridgePreconditionError &&
      /networkTransitionHash|transition hash/i.test(error.message),
  );
  // (c) полное совпадение (включая networkTransitionHash proof) — принимается.
  const matchingBarrier = {
    ...barrier,
    activation: { ...barrier.activation, networkTransitionHash: 'b'.repeat(64) },
  };
  const protocol2 = new BridgeNetworkProtocol(
    { post: async (path) => (path === '/runtime-network/status' ? current : matchingBarrier) },
    () => 'same-instance',
  );
  const proof = await protocol2.activate({
    prepared: fresh,
    baselineId: 'baseline',
    adapterId: 'adapter',
    mappingDigest: 'c'.repeat(64),
  });
  assert.equal(proof.networkReceipt.transitionHash, 'b'.repeat(64));
});

test('transport: медленный health уважает deadline/AbortSignal клиента', async () => {
  const slow = await startStatefulBridge({ slowHealthMs: 80 });
  try {
    const client = createEmbeddedBridgeClient({ url: slow.url, requestTimeoutMs: 10 });
    const startedAt = Date.now();
    await assert.rejects(
      client.waitHealth({ timeoutMs: 10 }),
      (error) => error.name === 'TimeoutError',
    );
    const elapsed = Date.now() - startedAt;
    assert.ok(elapsed < 2000, `deadline соблюдён (elapsed=${elapsed}ms)`);
  } finally {
    await slow.close();
  }
});

test('start barrier closed: activate → BridgeTerminalStateError', async () => {
  const fake = await startStatefulBridge();
  const client = createEmbeddedBridgeClient({ url: fake.url, expectedBridgeInstanceId: INSTANCE });
  try {
    const authority = makeAuthority();
    const prepared = await client.prepareNetwork({
      authority,
      route: { host: '127.0.0.1', port: 41855 },
      sessionBinding: makeSession(authority.proxyInstanceId),
      ttlMs: 600000,
    });
    fake.state.barrier.state = 'closed';
    await assert.rejects(
      client.activate({ prepared, baselineId: 'b', adapterId: 'a', mappingDigest: '0'.repeat(64) }),
      BridgeTerminalStateError,
    );
  } finally {
    await fake.close();
  }
});
