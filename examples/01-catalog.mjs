import assert from 'node:assert/strict';
import { startRecorder } from 'app-observe';
import { sendJson, startDemoServer } from './support/http-server.mjs';

const backend = await startDemoServer((request, response) => {
  if (request.method === 'GET' && request.url === '/api/items') {
    sendJson(response, 200, { items: [{ id: 1, name: 'Блокнот' }] });
    return;
  }
  sendJson(response, 404, { error: 'Маршрут не найден' });
});

let recorder;
try {
  recorder = await startRecorder({ upstream: backend.url });
  const { host, port } = recorder.route;

  const app = {
    apiBaseUrl: new URL(`http://${host}:${port}`),
    items: [],
    async openCatalog() {
      const response = await fetch(new URL('/api/items', this.apiBaseUrl), {
        signal: AbortSignal.timeout(2000),
      });
      if (!response.ok) throw new Error(`Каталог вернул HTTP ${response.status}`);
      this.items = (await response.json()).items;
    },
  };

  const exchange = await recorder.capture(
    { method: 'GET', pathname: '/api/items' },
    () => app.openCatalog(),
    { timeoutMs: 3000 },
  );

  assert.equal(exchange.outcome, 'response', exchange.failure?.message);
  assert.equal(exchange.response.status, 200);
  assert.deepEqual(exchange.response.body.json(), {
    items: [{ id: 1, name: 'Блокнот' }],
  });
  assert.deepEqual(app.items, [{ id: 1, name: 'Блокнот' }]);

  console.log('Запрос приложения: GET /api/items → HTTP 200');
  console.log('Тело ответа:', exchange.response.body.text());
  console.log('Каталог приложения:', app.items.map((item) => item.name).join(', '));
} finally {
  try {
    await recorder?.close();
  } finally {
    await backend.close();
  }
}
