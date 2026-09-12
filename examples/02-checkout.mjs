import assert from 'node:assert/strict';
import { startRecorder } from 'app-observe';
import { waitFor } from 'app-observe/ui';
import { readJson, sendJson, startDemoServer } from './support/http-server.mjs';

const backend = await startDemoServer(async (request, response) => {
  if (request.method !== 'POST' || request.url !== '/api/orders') {
    sendJson(response, 404, { error: 'Маршрут не найден' });
    return;
  }
  const order = await readJson(request);
  if (order.promoCode !== 'BOOK10') {
    sendJson(response, 422, { code: 'invalid_promo', message: 'Промокод не найден' });
    return;
  }
  sendJson(response, 201, { orderId: 'order-1', total: 900 });
});

let recorder;
try {
  recorder = await startRecorder({ upstream: backend.url });
  const { host, port } = recorder.route;

  const app = {
    apiBaseUrl: new URL(`http://${host}:${port}`),
    promoCode: 'EXPIRED',
    view: { kind: 'editing' },
    async submitOrder() {
      this.view = { kind: 'submitting' };
      const response = await fetch(new URL('/api/orders', this.apiBaseUrl), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ itemId: 1, promoCode: this.promoCode }),
        signal: AbortSignal.timeout(2000),
      });
      const result = await response.json();
      this.view = response.ok
        ? { kind: 'confirmed', orderId: result.orderId, total: result.total }
        : { kind: 'error', message: result.message };
    },
  };

  const matcher = { method: 'POST', pathname: '/api/orders' };
  const rejected = await recorder.capture(matcher, () => app.submitOrder(), { timeoutMs: 3000 });
  assert.equal(rejected.outcome, 'response', rejected.failure?.message);
  assert.equal(rejected.response.status, 422);
  assert.equal(rejected.response.body.json().code, 'invalid_promo');
  assert.deepEqual(rejected.request.body.json(), { itemId: 1, promoCode: 'EXPIRED' });

  await waitFor({
    description: 'показана причина отказа в заказе',
    read: () => app.view,
    satisfied: (view) => view.kind === 'error' && view.message === 'Промокод не найден',
  }, { timeoutMs: 1000 });
  console.log('EXPIRED → HTTP 422 → Промокод не найден');

  app.promoCode = 'BOOK10';
  const accepted = await recorder.capture(matcher, () => app.submitOrder(), { timeoutMs: 3000 });
  assert.notEqual(accepted.requestId, rejected.requestId);
  assert.equal(accepted.outcome, 'response', accepted.failure?.message);
  assert.equal(accepted.response.status, 201);
  assert.deepEqual(accepted.request.body.json(), { itemId: 1, promoCode: 'BOOK10' });
  assert.deepEqual(accepted.response.body.json(), { orderId: 'order-1', total: 900 });

  await waitFor({
    description: 'заказ подтверждён с суммой 900',
    read: () => app.view,
    satisfied: (view) => view.kind === 'confirmed' && view.orderId === 'order-1' && view.total === 900,
  }, { timeoutMs: 1000 });
  console.log('BOOK10 → HTTP 201 → Заказ order-1, сумма 900');
} finally {
  try {
    await recorder?.close();
  } finally {
    await backend.close();
  }
}
