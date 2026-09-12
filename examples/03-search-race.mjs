import assert from 'node:assert/strict';
import { startRecorder } from 'app-observe';
import { act } from 'app-observe/ui';
import { sendJson, startDemoServer } from './support/http-server.mjs';

const releaseEarlierResponse = Promise.withResolvers();
const backend = await startDemoServer(async (request, response) => {
  const url = new URL(request.url, 'http://localhost');
  if (request.method !== 'GET' || url.pathname !== '/api/search') {
    sendJson(response, 404, { error: 'Маршрут не найден' });
    return;
  }
  const query = url.searchParams.get('q');
  // Старый ответ выйдет только после того, как recorder зафиксирует новый.
  if (query === 'ко') await releaseEarlierResponse.promise;
  sendJson(response, 200, { items: query === 'ко' ? ['Кофе'] : ['Кот'] });
});

let recorder;
let watcher;
try {
  recorder = await startRecorder({ upstream: backend.url });
  const { host, port } = recorder.route;

  const app = {
    apiBaseUrl: new URL(`http://${host}:${port}`),
    searchVersion: 0,
    view: { query: '', items: [] },
    async search(query) {
      const version = ++this.searchVersion;
      const url = new URL('/api/search', this.apiBaseUrl);
      url.searchParams.set('q', query);
      const response = await fetch(url, { signal: AbortSignal.timeout(2000) });
      if (!response.ok) throw new Error(`Поиск вернул HTTP ${response.status}`);
      const result = await response.json();
      // Поздний ответ предыдущего поиска не должен заменять текущую выдачу.
      if (version === this.searchVersion) this.view = { query, items: result.items };
    },
  };

  watcher = recorder.watch({ method: 'GET', pathname: '/api/search' });
  const exchanges = [];
  async function collectResponses() {
    try {
      exchanges.push(await watcher.next({ timeoutMs: 3000 }));
    } finally {
      releaseEarlierResponse.resolve();
    }
    exchanges.push(await watcher.next({ timeoutMs: 3000 }));
  }

  const result = await act(async () => {
    await Promise.all([app.search('ко'), app.search('кот'), collectResponses()]);
  }, {
    until: {
      description: 'после обоих ответов показан результат последнего поиска',
      read: () => app.view,
      satisfied: (view) => view.query === 'кот' && view.items.join(', ') === 'Кот',
    },
    timeoutMs: 4000,
  });

  const queries = exchanges.map((exchange) => new URL(exchange.request.url).searchParams.get('q'));
  assert.deepEqual(queries, ['кот', 'ко']);
  assert.notEqual(exchanges[0].requestId, exchanges[1].requestId);
  for (const exchange of exchanges) {
    assert.equal(exchange.outcome, 'response', exchange.failure?.message);
    assert.equal(exchange.response.status, 200);
  }
  assert.deepEqual(exchanges.map((exchange) => exchange.response.body.json().items), [['Кот'], ['Кофе']]);
  assert.equal(result.priorSatisfied, false);
  assert.deepEqual(result.value, { query: 'кот', items: ['Кот'] });

  console.log('Отправлены запросы: ко → кот');
  console.log('Ответы получены: кот → ко');
  console.log('Итог приложения: кот → Кот');
} finally {
  releaseEarlierResponse.resolve();
  watcher?.close();
  try {
    await recorder?.close();
  } finally {
    await backend.close();
  }
}
