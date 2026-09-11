/**
 * Capture/watch контракт: регистрация до action, watermark, fast response,
 * повторные запросы/обратный порядок, изоляция watchers, overflow/лимиты,
 * отмена/deadline, action ровно один раз, teardown recorder.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  startRecorder,
  ActionError,
  NetworkTimeoutError,
  CaptureOverflowError,
  WatcherLimitError,
  WatcherClosedError,
  AbortError,
  RecorderClosedError,
} from 'app-observe';
import {
  startUpstream,
  requestThroughProxy,
  jsonResponse,
} from './support/http-fixture.mjs';

test('capture: fast response между регистрацией и next() не теряется', async () => {
  const upstream = await startUpstream(async ({ res }) => {
    jsonResponse(res, 200, { fast: true });
  });
  const recorder = await startRecorder({ upstream: new URL(upstream.url) });
  try {
    const watch = recorder.watch({ method: 'GET', pathname: '/fast' });
    await requestThroughProxy({
      proxy: recorder.route,
      method: 'GET',
      target: `${upstream.url}/fast`,
    });
    const exchange = await watch.next({ timeoutMs: 2000 });
    assert.equal(exchange.outcome, 'response');
    watch.close();
  } finally {
    await recorder.close();
    await upstream.close();
  }
});

test('capture: action выполняется ровно один раз; observer снят в finally', async () => {
  let actionCalls = 0;
  const upstream = await startUpstream(async ({ res }) => {
    jsonResponse(res, 200, { ok: true });
  });
  const recorder = await startRecorder({ upstream: new URL(upstream.url) });
  try {
    const exchange = await recorder.capture(
      { method: 'GET', pathname: '/once' },
      async () => {
        actionCalls += 1;
        await requestThroughProxy({
          proxy: recorder.route,
          method: 'GET',
          target: `${upstream.url}/once`,
        });
      },
    );
    assert.equal(exchange.outcome, 'response');
    // Повторный unrelated запрос не должен матчиться/доставляться повторно.
    const second = await recorder.capture(
      { method: 'GET', pathname: '/once' },
      async () => {
        actionCalls += 1;
        await requestThroughProxy({
          proxy: recorder.route,
          method: 'GET',
          target: `${upstream.url}/once`,
        });
      },
    );
    assert.notEqual(second.requestId, exchange.requestId);
    assert.equal(actionCalls, 2);
  } finally {
    await recorder.close();
    await upstream.close();
  }
});

test('capture: action error → ActionError, ожидание не продолжается', async () => {
  const recorder = await startRecorder({ upstream: new URL('http://127.0.0.1:1') });
  try {
    await assert.rejects(
      recorder.capture(
        { method: 'GET', pathname: '/x' },
        async () => {
          throw new Error('action boom');
        },
        { timeoutMs: 500 },
      ),
      (error) => error instanceof ActionError && /action boom/.test(error.message),
    );
  } finally {
    await recorder.close();
  }
});

test('watermark: запрос, начатый до регистрации watcher, исключается', async () => {
  let releaseUpstream;
  const gate = new Promise((resolve) => {
    releaseUpstream = resolve;
  });
  let upstreamSawRequest;
  const sawRequest = new Promise((resolve) => {
    upstreamSawRequest = resolve;
  });
  const upstream = await startUpstream(async ({ res }) => {
    upstreamSawRequest();
    await gate;
    jsonResponse(res, 200, { late: true });
  });
  const recorder = await startRecorder({ upstream: new URL(upstream.url) });

  // Запускаем запрос и ждём, пока upstream подтвердит старт обработки.
  const inFlight = requestThroughProxy({
    proxy: recorder.route,
    method: 'GET',
    target: `${upstream.url}/early`,
  });
  await sawRequest;

  // Watcher регистрируется ПОСЛЕ старта запроса.
  const watch = recorder.watch({ method: 'GET', pathname: '/early' });
  releaseUpstream();
  const client = await inFlight;
  assert.equal(client.status, 200);
  await assert.rejects(
    watch.next({ timeoutMs: 300 }),
    (error) => error instanceof NetworkTimeoutError,
    'запрос начат до watermark — не должен матчиться',
  );
  watch.close();
  await recorder.close();
  await upstream.close();
});

test('watch: повторные запросы одного endpoint — разные requestId и рост sequence', async () => {
  const upstream = await startUpstream(async ({ req, res, body }) => {
    const payload = JSON.parse(body.toString('utf8'));
    jsonResponse(res, 200, { got: payload.tag });
  });
  const recorder = await startRecorder({ upstream: new URL(upstream.url) });
  try {
    const watch = recorder.watch({ method: 'POST', pathname: '/same' });
    await requestThroughProxy({
      proxy: recorder.route,
      method: 'POST',
      target: `${upstream.url}/same`,
      headers: { 'content-type': 'application/json' },
      body: Buffer.from(JSON.stringify({ tag: 'first' })),
    });
    const first = await watch.next({ timeoutMs: 2000 });
    await requestThroughProxy({
      proxy: recorder.route,
      method: 'POST',
      target: `${upstream.url}/same`,
      headers: { 'content-type': 'application/json' },
      body: Buffer.from(JSON.stringify({ tag: 'second' })),
    });
    const second = await watch.next({ timeoutMs: 2000 });
    assert.notEqual(second.requestId, first.requestId);
    assert.ok(second.request.startedSequence > first.request.startedSequence);
    assert.equal(first.request.body.json().tag, 'first');
    assert.equal(second.request.body.json().tag, 'second');
    watch.close();
  } finally {
    await recorder.close();
    await upstream.close();
  }
});

test('обратный порядок завершения: terminal order отличается от start order', async () => {
  const upstream = await startUpstream(async ({ req, res }) => {
    if (req.url.includes('/slow')) {
      setTimeout(() => jsonResponse(res, 200, { which: 'slow' }), 150);
    } else {
      jsonResponse(res, 200, { which: 'fast' });
    }
  });
  const recorder = await startRecorder({ upstream: new URL(upstream.url) });
  try {
    // Один watcher с предметным predicate (matcher без единого pathname).
    const watch = recorder.watch({
      predicate: (request) => request.url.includes('/order/'),
    });
    const slowRequest = requestThroughProxy({
      proxy: recorder.route,
      method: 'GET',
      target: `${upstream.url}/order/slow`,
    });
    await new Promise((resolve) => setTimeout(resolve, 30));
    const fastRequest = requestThroughProxy({
      proxy: recorder.route,
      method: 'GET',
      target: `${upstream.url}/order/fast`,
    });
    const first = await watch.next({ timeoutMs: 3000 });
    const second = await watch.next({ timeoutMs: 3000 });
    assert.notEqual(first.requestId, second.requestId);
    // fast завершился раньше slow: terminal order != start order.
    const byUrl = new Map([
      [first.request.url, first],
      [second.request.url, second],
    ]);
    const slow = byUrl.get(`${upstream.url}/order/slow`);
    const fast = byUrl.get(`${upstream.url}/order/fast`);
    assert.ok(slow && fast, 'оба обмена получены');
    assert.ok(fast.response.body.json().which === 'fast');
    assert.ok(slow.response.body.json().which === 'slow');
    assert.ok(
      slow.request.startedSequence < fast.request.startedSequence,
      'slow начат раньше fast, несмотря на порядок завершения',
    );
    await slowRequest;
    await fastRequest;
    watch.close();
  } finally {
    await recorder.close();
    await upstream.close();
  }
});

test('изоляция: два watcher с одинаковым matcher не крадут события', async () => {
  const upstream = await startUpstream(async ({ res }) => {
    jsonResponse(res, 200, { ok: true });
  });
  const recorder = await startRecorder({ upstream: new URL(upstream.url) });
  try {
    const a = recorder.watch({ pathname: '/iso' });
    const b = recorder.watch({ pathname: '/iso' });
    await requestThroughProxy({
      proxy: recorder.route,
      method: 'GET',
      target: `${upstream.url}/iso`,
    });
    const firstA = await a.next({ timeoutMs: 2000 });
    const firstB = await b.next({ timeoutMs: 2000 });
    assert.equal(firstA.requestId, firstB.requestId, 'оба видят один обмен');
    await assert.rejects(a.next({ timeoutMs: 200 }), NetworkTimeoutError);
    a.close();
    b.close();
  } finally {
    await recorder.close();
    await upstream.close();
  }
});

test('overflow очереди watcher: явная ошибка, не тихий пропуск', async () => {
  const upstream = await startUpstream(async ({ res }) => {
    jsonResponse(res, 200, { ok: true });
  });
  const recorder = await startRecorder({
    upstream: new URL(upstream.url),
    limits: { queueTerminals: 2 },
  });
  try {
    const watch = recorder.watch({ pathname: '/flood' });
    for (let i = 0; i < 3; i += 1) {
      await requestThroughProxy({
        proxy: recorder.route,
        method: 'GET',
        target: `${upstream.url}/flood?n=${i}`,
      });
    }
    await assert.rejects(
      watch.next({ timeoutMs: 1000 }),
      (error) => error instanceof CaptureOverflowError,
    );
    watch.close();
  } finally {
    await recorder.close();
    await upstream.close();
  }
});

test('лимит watchers: превышение даёт WatcherLimitError', async () => {
  const upstream = await startUpstream(async ({ res }) => {
    jsonResponse(res, 200, { ok: true });
  });
  const recorder = await startRecorder({
    upstream: new URL(upstream.url),
    limits: { watchers: 1 },
  });
  try {
    const first = recorder.watch({ pathname: '/limit' });
    assert.throws(() => recorder.watch({ pathname: '/limit' }), WatcherLimitError);
    first.close();
    const afterClose = recorder.watch({ pathname: '/limit' });
    afterClose.close();
  } finally {
    await recorder.close();
    await upstream.close();
  }
});

test('deadline capture: отсутствие запроса → NetworkTimeoutError с diagnostics', async () => {
  const recorder = await startRecorder({ upstream: new URL('http://127.0.0.1:1') });
  try {
    await assert.rejects(
      recorder.capture(
        { method: 'GET', pathname: '/never' },
        async () => {},
        { timeoutMs: 300 },
      ),
      (error) =>
        error instanceof NetworkTimeoutError &&
        error.diagnostics.matcherDescription.includes('/never'),
    );
  } finally {
    await recorder.close();
  }
});

test('AbortSignal отменяет ожидание; запрос приложения не отменяется', async () => {
  const upstream = await startUpstream(async ({ res }) => {
    setTimeout(() => jsonResponse(res, 200, { slow: true }), 150);
  });
  const recorder = await startRecorder({ upstream: new URL(upstream.url) });
  try {
    const controller = new AbortController();
    const watch = recorder.watch({ pathname: '/abort' });
    const requestPromise = requestThroughProxy({
      proxy: recorder.route,
      method: 'GET',
      target: `${upstream.url}/abort`,
    });
    const nextPromise = watch.next({ timeoutMs: 5000, signal: controller.signal });
    controller.abort();
    await assert.rejects(nextPromise, (error) => error instanceof AbortError);
    // Запрос продолжается независимо от отмены watcher.
    const client = await requestPromise;
    assert.equal(client.status, 200);
    watch.close();
  } finally {
    await recorder.close();
    await upstream.close();
  }
});

test('recorder teardown: in-flight обмены отмечены aborted; pending next закрыт', async () => {
  const server = await startUpstream(async () => {
    // Никогда не отвечаем: запрос остаётся in-flight.
  });
  const recorder = await startRecorder({
    upstream: new URL(server.url),
    limits: { closeDrainMs: 100 },
  });
  const watch = recorder.watch({ pathname: '/hang' });
  const requestPromise = requestThroughProxy({
    proxy: recorder.route,
    method: 'GET',
    target: `${server.url}/hang`,
  });
  await new Promise((resolve) => setTimeout(resolve, 100));
  const nextPromise = watch.next({ timeoutMs: 5000 });
  await recorder.close();
  const exchange = await nextPromise;
  assert.equal(exchange.outcome, 'aborted');
  assert.equal(exchange.failure.code, 'recorder-closed');
  watch.close();
  await requestPromise;
  await server.close();
});

test('capture: action и observation разделяют один deadline (нет рестарта бюджета)', async () => {
  const recorder = await startRecorder({ upstream: new URL('http://127.0.0.1:1') });
  try {
    const startedAt = Date.now();
    await assert.rejects(
      recorder.capture(
        { method: 'GET', pathname: '/slow-action' },
        async () => {
          await new Promise((resolve) => setTimeout(resolve, 200));
        },
        { timeoutMs: 30 },
      ),
      (error) =>
        error instanceof NetworkTimeoutError &&
        /during action/.test(error.message),
    );
    const elapsed = Date.now() - startedAt;
    assert.ok(elapsed < 1000, `общий бюджет соблюдён (elapsed=${elapsed}ms)`);
  } finally {
    await recorder.close();
  }
});

test('capture: pre-aborted signal не диспатчит action и отклоняет ожидание', async () => {
  const recorder = await startRecorder({ upstream: new URL('http://127.0.0.1:1') });
  try {
    const controller = new AbortController();
    controller.abort();
    let actionCalls = 0;
    await assert.rejects(
      recorder.capture(
        { method: 'GET', pathname: '/preabort' },
        async () => {
          actionCalls += 1;
        },
        { timeoutMs: 5000, signal: controller.signal },
      ),
      (error) => error instanceof AbortError,
    );
    assert.equal(actionCalls, 0, 'pre-aborted signal: action не выполняется');
  } finally {
    await recorder.close();
  }
});

test('close(): повторный capture после закрытия невозможен', async () => {
  const recorder = await startRecorder({ upstream: new URL('http://127.0.0.1:1') });
  await recorder.close();
  await assert.rejects(
    recorder.capture({ pathname: '/x' }, async () => {}, { timeoutMs: 200 }),
    RecorderClosedError,
  );
});

test('watcher.close() освобождает лимит и отклоняет ожидающий next', async () => {
  const recorder = await startRecorder({ upstream: new URL('http://127.0.0.1:1') });
  try {
    const watch = recorder.watch({ pathname: '/x' });
    const pending = watch.next({ timeoutMs: 5000 });
    watch.close();
    await assert.rejects(pending, WatcherClosedError);
  } finally {
    await recorder.close();
  }
});
