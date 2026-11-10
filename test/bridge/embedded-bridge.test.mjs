/**
 * embedded-bridge adapter: wire-контракт pinned protocol 18 через fake bridge
 * (локальный HTTP сервер с тем же envelope/ошибками). Реальный bridge/Pots
 * runtime не запускается.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';

import {
  createEmbeddedBridgeClient,
  BridgePreflightError,
  BridgeInstanceMismatchError,
  BridgeActionError,
  BridgeEnvelopeError,
} from 'app-observe/embedded-bridge';
import { waitFor, act, TimeoutError } from 'app-observe/ui';

const INSTANCE = 'a'.repeat(32);

function envelope(body) {
  return {
    ...body,
    backend: 'app-embedded-bridge',
    modelLevel: 'screen-model-v1',
    scope: 'run-scoped',
    bridgeInstanceId: INSTANCE,
  };
}

function node(overrides = {}) {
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
    clickable: false,
    enabled: true,
    source: 'test',
    ...overrides,
  };
}

/** Fake bridge: /health, /snapshot, /observe, /tap-selector. */
async function startFakeBridge({ onObserve, onSnapshot, onTap, tapResult, protocolVersion = '18', mutableInstance = null }) {
  let currentInstance = INSTANCE;
  const seen = { observes: [], taps: [], textWrites: [], snapshots: 0 };
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const payload = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    const reply = (status, body) => {
      const bytes = Buffer.from(JSON.stringify(envelope(body)), 'utf8');
      res.writeHead(status, { 'content-type': 'application/json', 'content-length': bytes.length });
      res.end(bytes);
    };
    const errorReply = (status, category, message) => {
      reply(status, { error: { category, message } });
    };
    if (mutableInstance) currentInstance = mutableInstance();
    if (req.url === '/health') {
      reply(200, {
        bridgeVersion: '0.6.0-test',
        protocolVersion,
        capabilities: ['screen-model-snapshot-v1', 'screen-model-observe-v1', 'selector-tap-v1'],
        failureCategories: [],
        processHealth: 'ready',
        networkBinding: { ready: false },
        startBarrier: { ready: false },
      });
      return;
    }
    const expected = payload.expectedBridgeInstanceId;
    if (expected !== currentInstance) {
      errorReply(409, 'bridge-instance-mismatch', 'expectedBridgeInstanceId does not match');
      return;
    }
    if (req.url === '/snapshot') {
      seen.snapshots += 1;
      reply(200, {
        snapshot: {
          screenId: 'screen-1',
          source: 'semantics',
          capturedAtEpochMs: 1,
          root: onSnapshot?.() ?? node({
            text: 'Root',
            children: [
              node({ testTag: 'pattita.nav.profile', text: 'Профиль' }),
              node({ text: 'Hello world' }),
              node({ text: 'Hidden', visible: false }),
            ],
          }),
        },
      });
      return;
    }
    if (req.url === '/observe') {
      seen.observes.push(payload);
      const queries = payload.queries ?? [];
      const projections = queries.map((query) => {
        const all = [
          node({ testTag: 'pattita.nav.profile', text: 'Профиль' }),
          node({ text: 'Hello world' }),
          node({ text: 'Hidden', visible: false }),
        ];
        let matched;
        if (onObserve) {
          matched = onObserve(query) ?? [];
        } else {
          const matches = (candidate) => {
            const value = query.value;
            const actual = candidate[query.kind];
            if (actual === null || actual === undefined) return false;
            return query.match === 'contains' ? actual.includes(value) : actual === value;
          };
          matched = all.filter(matches);
        }
        return { queryId: query.id, matchedCount: matched.length, nodes: matched };
      });
      reply(200, { capturedAtEpochMs: 2, screenId: 'screen-1', source: 'semantics', projections });
      return;
    }
    if (req.url === '/tap-selector' || req.url === '/set-text-selector' || req.url === '/scroll-to-selector') {
      if (req.url === '/tap-selector') seen.taps.push(payload);
      if (req.url === '/set-text-selector') seen.textWrites.push(payload);
      const result = (req.url === '/tap-selector' ? onTap?.(payload) : undefined)
        ?? tapResult ?? { status: 'success', stopReason: null, attempts: 1 };
      if (result.status === 'success') {
        reply(200, {
          status: 'success',
          stopReason: null,
          attempts: 1,
          screenId: 'screen-2',
          source: 'semantics',
          matchedCount: result.matchedCount ?? 1,
          nodes: [node({ text: 'tapped' })],
          proofSnapshot: { screenId: 'screen-2', source: 'semantics', capturedAtEpochMs: 3, root: node({}) },
          scrollBudget: { requestedGestureCap: payload.gestureCap ?? 0, appliedGestureCap: 1, performedSwipes: 1 },
        });
      } else {
        reply(200, {
          status: 'failed',
          stopReason: result.stopReason ?? 'not-found',
          attempts: 1,
          screenId: 'screen-1',
          source: 'semantics',
          matchedCount: 0,
          nodes: [],
          proofSnapshot: { screenId: 'screen-1', source: 'semantics', capturedAtEpochMs: 3, root: node({}) },
        });
      }
      return;
    }
    errorReply(404, 'protocol-error', `unsupported endpoint: ${req.url}`);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  return {
    url: `http://127.0.0.1:${port}`,
    seen,
    close: async () => {
      server.closeAllConnections();
      await new Promise((done) => server.close(() => done()));
    },
  };
}

test('health: валидирует protocolVersion и фиксирует instance', async () => {
  const fake = await startFakeBridge({});
  try {
    const ui = createEmbeddedBridgeClient({ url: fake.url, expectedBridgeInstanceId: INSTANCE });
    const health = await ui.health();
    assert.equal(health.protocolVersion, '18');
    assert.equal(health.bridgeInstanceId, INSTANCE);
  } finally {
    await fake.close();
  }
});

test('preflight: несовпадение protocolVersion — BridgePreflightError', async () => {
  const fake = await startFakeBridge({ protocolVersion: '16' });
  try {
    const ui = createEmbeddedBridgeClient({ url: fake.url });
    await assert.rejects(ui.health(), BridgePreflightError);
  } finally {
    await fake.close();
  }
});

test('snapshot: envelope парсится из snapshot.root (регрессия обхода wrapper)', async () => {
  const fake = await startFakeBridge({});
  try {
    const ui = createEmbeddedBridgeClient({ url: fake.url, expectedBridgeInstanceId: INSTANCE });
    const model = await ui.snapshot();
    assert.equal(model.root.text, 'Root');
    assert.equal(model.root.children.length, 3);
    // Старый баг PATT-40: обход wrapper'а (snapshot) вместо root давал ноль текстов.
    assert.equal(model.root.children[1].text, 'Hello world');
  } finally {
    await fake.close();
  }
});

test('waitFor(ui.text): polling /observe, exact по умолчанию', async () => {
  let present = true;
  const fake = await startFakeBridge({
    onObserve: (query) =>
      present && query.kind === 'text' && query.value === 'Hello world' && query.match === 'exact'
        ? [node({ text: 'Hello world' })]
        : [],
  });
  try {
    const ui = createEmbeddedBridgeClient({ url: fake.url, expectedBridgeInstanceId: INSTANCE });
    const value = await waitFor(ui.text('Hello world'), { timeoutMs: 2000, pollMs: 20 });
    assert.ok(value.nodes.length >= 1);

    present = false;
    setTimeout(() => {
      present = true;
    }, 80);
    const later = await waitFor(ui.text('Hello world'), { timeoutMs: 2000, pollMs: 20 });
    assert.ok(later.nodes.length >= 1);
  } finally {
    await fake.close();
  }
});

test('waitFor: условие так и не выполнено → TimeoutError; запросов /observe несколько', async () => {
  const fake = await startFakeBridge({ onObserve: () => [] });
  try {
    const ui = createEmbeddedBridgeClient({ url: fake.url, expectedBridgeInstanceId: INSTANCE });
    await assert.rejects(
      waitFor(ui.text('Missing forever'), { timeoutMs: 900, pollMs: 30 }),
      (error) => error instanceof TimeoutError,
    );
    assert.ok(fake.seen.observes.length >= 2, 'несколько observe-опросов');
  } finally {
    await fake.close();
  }
});

test('visible/unique опции фильтруют узлы', async () => {
  const fake = await startFakeBridge({
    onObserve: (query) => {
      if (query.value !== 'Hidden') return [];
      return [node({ text: 'Hidden', visible: false })];
    },
  });
  try {
    const ui = createEmbeddedBridgeClient({ url: fake.url, expectedBridgeInstanceId: INSTANCE });
    await assert.rejects(
      waitFor(ui.text('Hidden', { visible: true }), { timeoutMs: 250, pollMs: 25 }),
      TimeoutError,
    );
    const invisible = await waitFor(ui.text('Hidden', { visible: false }), {
      timeoutMs: 2000,
      pollMs: 20,
    });
    assert.ok(invisible.nodes.length === 1);
  } finally {
    await fake.close();
  }
});

test('anyOf: один batched /observe, ветки оцениваются по своим узлам', async () => {
  const fake = await startFakeBridge({
    onObserve: (query) =>
      query.kind === 'testTag' && query.value === 'pattita.nav.profile'
        ? [node({ testTag: 'pattita.nav.profile', text: 'Профиль' })]
        : [],
  });
  try {
    const ui = createEmbeddedBridgeClient({ url: fake.url, expectedBridgeInstanceId: INSTANCE });
    const combined = ui.anyOf([
      { name: 'profile', condition: ui.testTag('pattita.nav.profile') },
      { name: 'hello', condition: ui.text('Hello world') },
    ]);
    const observation = await combined.read();
    assert.equal(observation.branches.length, 2);
    assert.equal(combined.satisfied(observation), true, 'ветка profile выполнена');
    assert.equal(combined.description.includes('profile'), true);

    const oneObserve = fake.seen.observes.at(-1);
    assert.equal(oneObserve.queries.length, 2, 'запросы batched в один /observe');
  } finally {
    await fake.close();
  }
});

test('tap: status=success возвращает результат; failed → BridgeActionError', async () => {
  const fake = await startFakeBridge({});
  try {
    const ui = createEmbeddedBridgeClient({ url: fake.url, expectedBridgeInstanceId: INSTANCE });
    const result = await ui.tap({ kind: 'testTag', value: 'pattita.nav.profile' });
    assert.equal(result.status, 'success');
    assert.equal(result.matchedCount, 1);
  } finally {
    await fake.close();
  }

  const failing = await startFakeBridge({ tapResult: { status: 'failed', stopReason: 'not-found' } });
  try {
    const ui = createEmbeddedBridgeClient({ url: failing.url, expectedBridgeInstanceId: INSTANCE });
    await assert.rejects(
      ui.tap({ kind: 'text', value: 'absent' }),
      (error) =>
        error instanceof BridgeActionError &&
        error.stopReason === 'not-found' &&
        error.status === 'failed',
    );
  } finally {
    await failing.close();
  }
});

test('configured tap cooldown lets sequential actions reach a debounced application', async () => {
  assert.throws(() => createEmbeddedBridgeClient({ url: 'http://localhost', tapSettleMs: -1 }), TypeError);
  let busyUntil = 0;
  const fake = await startFakeBridge({ onTap: () => {
    if (Date.now() < busyUntil) return { status: 'failed', stopReason: 'application-busy' };
    busyUntil = Date.now() + 40;
    return { status: 'success', stopReason: null, attempts: 1 };
  } });
  try {
    const ui = createEmbeddedBridgeClient({ url: fake.url, expectedBridgeInstanceId: INSTANCE, tapSettleMs: 60 });
    assert.equal((await ui.tap({ kind: 'text', value: 'First' })).status, 'success');
    assert.equal((await ui.tap({ kind: 'text', value: 'Second' })).status, 'success');
    assert.equal(fake.seen.taps.length, 2);
  } finally {
    await fake.close();
  }
});

test('act(ui.tap, {until: ui.text}) — действие + UI-условие вместе', async () => {
  let opened = false;
  const fake = await startFakeBridge({
    onObserve: (query) =>
      opened && query.kind === 'text' && query.value === 'Details'
        ? [node({ text: 'Details' })]
        : [],
  });
  try {
    const ui = createEmbeddedBridgeClient({ url: fake.url, expectedBridgeInstanceId: INSTANCE });
    await act(
      async () => {
        await ui.tap({ kind: 'testTag', value: 'open' });
        setTimeout(() => {
          opened = true;
        }, 40);
      },
      { until: ui.text('Details'), timeoutMs: 2000, pollMs: 20 },
    );
    assert.ok(fake.seen.taps.length === 1);
  } finally {
    await fake.close();
  }
});

test('stale bridge instance: mismatch в любом ответе прерывает ожидание', async () => {
  let instance = INSTANCE;
  const mutable = await startFakeBridge({ mutableInstance: () => instance });
  try {
    const ui = createEmbeddedBridgeClient({ url: mutable.url, expectedBridgeInstanceId: INSTANCE });
    await ui.health();
    instance = 'b'.repeat(32);
    await assert.rejects(ui.snapshot(), BridgeInstanceMismatchError);
  } finally {
    await mutable.close();
  }
});

test('auto-discovery instance: без expected instance preflight фиксирует её', async () => {
  const fake = await startFakeBridge({});
  try {
    const ui = createEmbeddedBridgeClient({ url: fake.url });
    const health = await ui.health();
    assert.equal(health.bridgeInstanceId, INSTANCE);
    // Последующие запросы несут ожидаемый instance и проходят сверку.
    const model = await ui.snapshot();
    assert.equal(model.root.text, 'Root');
  } finally {
    await fake.close();
  }
});

test('envelope-ошибка: /snapshot без snapshot.root → BridgeEnvelopeError', async () => {
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const payload = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    const body =
      payload.expectedBridgeInstanceId !== INSTANCE
        ? { error: { category: 'bridge-instance-mismatch', message: 'no' } }
        : { snapshot: { screenId: 's', source: 'semantics' } }; // без root
    const bytes = Buffer.from(JSON.stringify(envelope(body)), 'utf8');
    res.writeHead(200, {
      'content-type': 'application/json',
      'content-length': bytes.length,
    });
    res.end(bytes);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const ui = createEmbeddedBridgeClient({
      url: `http://127.0.0.1:${server.address().port}`,
      expectedBridgeInstanceId: INSTANCE,
    });
    await assert.rejects(ui.snapshot(), BridgeEnvelopeError);
  } finally {
    await new Promise((done) => server.close(() => done()));
  }
});


test('setTextSelector sends selector and exact text; rejects failed action', async () => {
  const selector = { kind: 'testTag', value: 'name' };
  for (const text of ['Привет\nworld', '']) {
    const fake = await startFakeBridge({});
    try {
      const bridge = createEmbeddedBridgeClient({ url: fake.url, expectedBridgeInstanceId: INSTANCE });
      assert.equal((await bridge.setTextSelector(selector, text)).matchedCount, 1);
      assert.equal(fake.seen.textWrites.length, 1);
      assert.deepEqual(fake.seen.textWrites[0].selector, selector);
      assert.equal(fake.seen.textWrites[0].text, text);
      assert.equal(fake.seen.taps.length, 0);
    } finally { await fake.close(); }
  }
  const fake = await startFakeBridge({ tapResult: { status: 'failed', stopReason: 'not-editable' } });
  try {
    const bridge = createEmbeddedBridgeClient({ url: fake.url, expectedBridgeInstanceId: INSTANCE });
    await assert.rejects(bridge.setTextSelector(selector, 'x'), error =>
      error instanceof BridgeActionError && error.stopReason === 'not-editable');
  } finally { await fake.close(); }
});

test('scrollToSelector sends bounded gesture options and returns scroll budget', async () => {
  const fake = await startFakeBridge({});
  try {
    const ui = createEmbeddedBridgeClient({ url: fake.url, expectedBridgeInstanceId: INSTANCE });
    await ui.health();
    const result = await ui.scrollToSelector(
      { kind: 'testTag', value: 'paymentMethodBlock' },
      { gestureCap: 3, visibility: 'fullInteractionSafe', progressTimeoutMs: 750 },
    );
    assert.equal(result.status, 'success');
    assert.deepEqual(result.scrollBudget, { requestedGestureCap: 3, appliedGestureCap: 1, performedSwipes: 1 });
  } finally {
    await fake.close();
  }
});

test('snapshot preserves state, text spans and clipping metadata from the actual wire response', async () => {
  const state = { focused: 'true' };
  const textSpans = [{ start: 0, end: 4, text: 'Info', colorHex: '#1BAD4B' }];
  const interactionViewport = { left: 0, top: 10, right: 100, bottom: 40 };
  const fake = await startFakeBridge({ onSnapshot: () => node({ state, textSpans,
    interactionGeometry: { interactionViewport } }) });
  try {
    const ui = createEmbeddedBridgeClient({ url: fake.url, expectedBridgeInstanceId: INSTANCE });
    const snapshot = await ui.snapshot();
    assert.deepEqual(snapshot.root.state, state);
    assert.deepEqual(snapshot.root.textSpans, textSpans);
    assert.deepEqual(snapshot.root.interactionGeometry.interactionViewport, interactionViewport);
  } finally { await fake.close(); }
});
