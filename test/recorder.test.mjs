/**
 * Recorder contract: реальный forwarding, raw bytes/дубли заголовков,
 * разделение HTTP-ошибки и synthetic proxy failure, caps, chunked/HEAD,
 * route-rejected, reset после headers.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';

import { startRecorder, JsonParseError, BodyUnavailableError } from 'app-observe';
import {
  startUpstream,
  requestThroughProxy,
  jsonResponse,
} from './support/http-fixture.mjs';

test('forwarding: status/body/дубли заголовков доходят до клиента и в Exchange', async () => {
  const upstream = await startUpstream(async ({ req, res }) => {
    assert.equal(req.url, '/items?page=1');
    res.writeHead(200, [
      ['content-type', 'application/json; charset=utf-8'],
      ['set-cookie', 'a=1; Path=/'],
      ['set-cookie', 'b=2; Path=/'],
      ['x-end-to-end', 'kept'],
    ]);
    res.end(JSON.stringify({ items: [1, 2] }));
  });
  const recorder = await startRecorder({ upstream: new URL(upstream.url) });
  try {
    const exchange = await recorder.capture(
      { method: 'GET', pathname: '/items', query: { page: '1' } },
      async () => {
        const client = await requestThroughProxy({
          proxy: recorder.route,
          method: 'GET',
          target: `${upstream.url}/items?page=1`,
        });
        assert.equal(client.status, 200);
        assert.deepEqual(client.rawBody, Buffer.from(JSON.stringify({ items: [1, 2] })));
        const cookieLines = client.headers.filter(
          (value, index) => index % 2 === 0 && value.toLowerCase() === 'set-cookie',
        );
        assert.equal(cookieLines.length, 2, 'клиент получает оба set-cookie');
        return;
      },
    );
    assert.equal(exchange.outcome, 'response');
    assert.equal(exchange.response.status, 200);
    const setCookies = exchange.response.headers.filter(
      (line) => line.name.toLowerCase() === 'set-cookie',
    );
    assert.equal(setCookies.length, 2, 'дубли set-cookie сохраняются');
    assert.deepEqual(exchange.response.body.json(), { items: [1, 2] });
  } finally {
    await recorder.close();
    await upstream.close();
  }
});

test('POST: тело запроса целиком доходит до upstream и в Exchange', async () => {
  const upstream = await startUpstream(async ({ req, res, body }) => {
    assert.equal(body.toString('utf8'), '{"hello":"world"}');
    jsonResponse(res, 201, { received: body.toString('utf8') });
  });
  const recorder = await startRecorder({ upstream: new URL(upstream.url) });
  try {
    const exchange = await recorder.capture(
      { method: 'POST', pathname: '/echo' },
      async () => {
        const client = await requestThroughProxy({
          proxy: recorder.route,
          method: 'POST',
          target: `${upstream.url}/echo`,
          headers: { 'content-type': 'application/json' },
          body: Buffer.from('{"hello":"world"}'),
        });
        assert.equal(client.status, 201);
      },
    );
    assert.equal(exchange.request.body.text(), '{"hello":"world"}');
    assert.equal(exchange.response.status, 201);
  } finally {
    await recorder.close();
    await upstream.close();
  }
});

test('HTTP 500 с JSON — обычный Exchange (outcome response), не synthetic', async () => {
  const upstream = await startUpstream(async ({ res }) => {
    jsonResponse(res, 500, { error: { code: 'boom' } });
  });
  const recorder = await startRecorder({ upstream: new URL(upstream.url) });
  try {
    const exchange = await recorder.capture(
      { method: 'GET', pathname: '/fail' },
      async () => {
        const client = await requestThroughProxy({
          proxy: recorder.route,
          method: 'GET',
          target: `${upstream.url}/fail`,
        });
        assert.equal(client.status, 500);
        assert.deepEqual(JSON.parse(client.bodyText), { error: { code: 'boom' } });
      },
    );
    assert.equal(exchange.outcome, 'response');
    assert.equal(exchange.response.status, 500);
    assert.deepEqual(exchange.response.body.json(), { error: { code: 'boom' } });
    assert.equal(exchange.downstream.origin, 'upstream');
    assert.equal(exchange.downstream.completed, true);
    assert.equal(exchange.failure, undefined);
  } finally {
    await recorder.close();
    await upstream.close();
  }
});

test('connect refused: synthetic 502 клиенту, transport-error в Exchange', async () => {
  // Порт без слушателя: берём освобождённый порт.
  const probe = await startUpstream(async () => {});
  const deadPort = probe.port;
  await probe.close();
  const recorder = await startRecorder({
    upstream: new URL(`http://127.0.0.1:${deadPort}`),
  });
  try {
    const exchange = await recorder.capture(
      { method: 'GET', pathname: '/nope' },
      async () => {
        const client = await requestThroughProxy({
          proxy: recorder.route,
          method: 'GET',
          target: `http://127.0.0.1:${deadPort}/nope`,
        });
        assert.equal(client.status, 502);
      },
    );
    assert.equal(exchange.outcome, 'transport-error');
    assert.equal(exchange.failure.source, 'proxy-upstream');
    assert.equal(exchange.failure.phase, 'connect');
    assert.equal(exchange.failure.code, 'ECONNREFUSED');
    assert.equal(exchange.response, undefined);
    assert.equal(exchange.downstream.origin, 'proxy');
    assert.equal(exchange.downstream.completed, true);
  } finally {
    await recorder.close();
  }
});

test('route-rejected: target вне allowlist — явный отказ, не маскировка 502', async () => {
  const upstream = await startUpstream(async ({ res }) => {
    jsonResponse(res, 200, { ok: true });
  });
  const recorder = await startRecorder({ upstream: new URL(upstream.url) });
  try {
    const exchange = await recorder.capture(
      { method: 'GET', pathname: '/evil' },
      async () => {
        const client = await requestThroughProxy({
          proxy: recorder.route,
          method: 'GET',
          target: 'http://127.0.0.2:9999/evil',
        });
        assert.equal(client.status, 403);
        assert.match(client.bodyText, /route-rejected/);
      },
    );
    assert.equal(exchange.outcome, 'transport-error');
    assert.equal(exchange.failure.phase, 'admission');
    assert.equal(exchange.failure.code, 'route-rejected');
    assert.equal(exchange.downstream.origin, 'proxy');
    assert.equal(exchange.downstream.status, 403);
  } finally {
    await recorder.close();
    await upstream.close();
  }
});

test('reset после headers: response metadata + partial body + transport-error', async () => {
  const server = await startUpstream(async ({ res }) => {
    res.writeHead(200, { 'content-type': 'application/json', 'content-length': '1000' });
    res.write('{"partial":');
    // Даём прокси получить headers + первые байты, затем обрываем соединение.
    setTimeout(() => res.destroy(), 60);
  });
  const recorder = await startRecorder({ upstream: new URL(server.url) });
  try {
    const exchange = await recorder.capture(
      { method: 'GET', pathname: '/broken' },
      async () => {
        await requestThroughProxy({
          proxy: recorder.route,
          method: 'GET',
          target: `${server.url}/broken`,
        });
      },
    );
    assert.equal(exchange.outcome, 'transport-error');
    assert.ok(exchange.response, 'headers получены — response metadata присутствует');
    assert.equal(exchange.response.status, 200);
    assert.equal(exchange.response.body.availability, 'truncated');
    assert.equal(exchange.response.body.reason, 'partial');
    assert.throws(() => exchange.response.body.json(), BodyUnavailableError);
    assert.equal(exchange.failure.source, 'proxy-upstream');
    assert.equal(exchange.failure.phase, 'response');
    assert.equal(exchange.downstream.completed, false);
  } finally {
    await recorder.close();
    await server.close();
  }
});

test('chunked response: клиент получает полное тело, capture complete', async () => {
  const upstream = await startUpstream(async ({ res }) => {
    res.writeHead(200, { 'content-type': 'text/plain' }); // без content-length
    res.write('chunk-1-');
    setTimeout(() => {
      res.write('chunk-2-');
      res.end('chunk-3');
    }, 20);
  });
  const recorder = await startRecorder({ upstream: new URL(upstream.url) });
  try {
    const exchange = await recorder.capture(
      { method: 'GET', pathname: '/chunked' },
      async () => {
        const client = await requestThroughProxy({
          proxy: recorder.route,
          method: 'GET',
          target: `${upstream.url}/chunked`,
        });
        assert.equal(client.bodyText, 'chunk-1-chunk-2-chunk-3');
      },
    );
    assert.equal(exchange.outcome, 'response');
    assert.equal(exchange.response.body.text(), 'chunk-1-chunk-2-chunk-3');
    assert.equal(exchange.response.body.availability, 'complete');
  } finally {
    await recorder.close();
    await upstream.close();
  }
});

test('HEAD и 204: пустое тело, complete, json() = EmptyBodyError', async () => {
  const upstream = await startUpstream(async ({ req, res }) => {
    if (req.method === 'HEAD') {
      res.writeHead(200, { 'content-length': '5' });
      res.end();
      return;
    }
    res.writeHead(204);
    res.end();
  });
  const recorder = await startRecorder({ upstream: new URL(upstream.url) });
  try {
    const head = await recorder.capture(
      { method: 'HEAD', pathname: '/head' },
      async () => {
        await requestThroughProxy({
          proxy: recorder.route,
          method: 'HEAD',
          target: `${upstream.url}/head`,
        });
      },
    );
    assert.equal(head.outcome, 'response');
    assert.equal(head.response.body.isEmpty, true);
    assert.throws(() => head.response.body.json(), /empty/i);

    const noContent = await recorder.capture(
      { method: 'GET', pathname: '/nocontent' },
      async () => {
        await requestThroughProxy({
          proxy: recorder.route,
          method: 'GET',
          target: `${upstream.url}/nocontent`,
        });
      },
    );
    assert.equal(noContent.response.status, 204);
    assert.equal(noContent.response.body.isEmpty, true);
  } finally {
    await recorder.close();
    await upstream.close();
  }
});

test('capture cap: клиент получает полное тело, watcher — явное truncated', async () => {
  const bigPayload = 'x'.repeat(5000);
  const upstream = await startUpstream(async ({ res }) => {
    jsonResponse(res, 200, { data: bigPayload });
  });
  const recorder = await startRecorder({
    upstream: new URL(upstream.url),
    limits: { captureBodyBytes: 1024 },
  });
  try {
    const exchange = await recorder.capture(
      { method: 'GET', pathname: '/big' },
      async () => {
        const client = await requestThroughProxy({
          proxy: recorder.route,
          method: 'GET',
          target: `${upstream.url}/big`,
        });
        assert.equal(client.bodyText, JSON.stringify({ data: bigPayload }), 'клиент видит полное тело');
      },
    );
    assert.equal(exchange.response.body.availability, 'truncated');
    assert.equal(exchange.response.body.reason, 'capture-limit');
    assert.equal(exchange.response.body.retainedBytes, 1024);
    assert.ok(exchange.response.body.observedBytes > 1024);
    assert.throws(() => exchange.response.body.json(), BodyUnavailableError);
  } finally {
    await recorder.close();
    await upstream.close();
  }
});

test('gzip upstream: клиент получает исходные gzip bytes; exchange.json() декодирует', async () => {
  const payload = { compressed: true, items: [1, 2, 3] };
  const gzipped = gzipSync(Buffer.from(JSON.stringify(payload)));
  const upstream = await startUpstream(async ({ res }) => {
    res.writeHead(200, {
      'content-type': 'application/json',
      'content-encoding': 'gzip',
    });
    res.end(gzipped);
  });
  const recorder = await startRecorder({ upstream: new URL(upstream.url) });
  try {
    const exchange = await recorder.capture(
      { method: 'GET', pathname: '/gz' },
      async () => {
        const client = await requestThroughProxy({
          proxy: recorder.route,
          method: 'GET',
          target: `${upstream.url}/gz`,
        });
        assert.deepEqual(client.rawBody, gzipped, 'клиент получает исходные gzip bytes');
      },
    );
    assert.deepEqual(exchange.response.body.json(), payload);
  } finally {
    await recorder.close();
    await upstream.close();
  }
});

test('invalid JSON: клиент получает исходные bytes; exchange.json() — JsonParseError', async () => {
  const raw = Buffer.from('{"broken": tru', 'utf8');
  const upstream = await startUpstream(async ({ res }) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(raw);
  });
  const recorder = await startRecorder({ upstream: new URL(upstream.url) });
  try {
    const exchange = await recorder.capture(
      { method: 'GET', pathname: '/invalid' },
      async () => {
        const client = await requestThroughProxy({
          proxy: recorder.route,
          method: 'GET',
          target: `${upstream.url}/invalid`,
        });
        assert.deepEqual(client.rawBody, raw);
      },
    );
    assert.equal(exchange.response.status, 200);
    assert.deepEqual([...exchange.response.body.bytes()], [...raw]);
    assert.throws(
      () => exchange.response.body.json(),
      (error) => error instanceof JsonParseError && error.excerpt.includes('{"broken":'),
    );
  } finally {
    await recorder.close();
    await upstream.close();
  }
});

test('exact-cap chunked body: клиент получает всё, capture явно truncated (нет false-complete JSON)', async () => {
  const upstream = await startUpstream(async ({ res }) => {
    res.writeHead(200, { 'content-type': 'application/json' }); // chunked
    res.write('null');
    setTimeout(() => res.end('1234'), 30);
  });
  const recorder = await startRecorder({
    upstream: new URL(upstream.url),
    limits: { captureBodyBytes: 4 },
  });
  try {
    const exchange = await recorder.capture(
      { method: 'GET', pathname: '/exactcap' },
      async () => {
        const client = await requestThroughProxy({
          proxy: recorder.route,
          method: 'GET',
          target: `${upstream.url}/exactcap`,
        });
        assert.equal(client.bodyText, 'null1234');
        assert.equal(client.transportError, null);
      },
    );
    assert.equal(exchange.outcome, 'response');
    assert.equal(exchange.response.body.availability, 'truncated');
    assert.equal(exchange.response.body.reason, 'capture-limit');
    assert.throws(() => exchange.response.body.json(), BodyUnavailableError);
    assert.throws(() => exchange.response.body.text(), BodyUnavailableError);
  } finally {
    await recorder.close();
    await upstream.close();
  }
});

test('bodyless GET: request body — complete empty, не truncated', async () => {
  const upstream = await startUpstream(async ({ res }) => {
    jsonResponse(res, 200, { ok: true });
  });
  const recorder = await startRecorder({ upstream: new URL(upstream.url) });
  try {
    const exchange = await recorder.capture(
      { method: 'GET', pathname: '/empty' },
      async () => {
        const client = await requestThroughProxy({
          proxy: recorder.route,
          method: 'GET',
          target: `${upstream.url}/empty`,
        });
        assert.equal(client.status, 200);
      },
    );
    assert.equal(exchange.request.body.availability, 'complete');
    assert.equal(exchange.request.body.isEmpty, true);
    assert.equal(exchange.request.body.reason, 'none');
    assert.equal(exchange.request.body.text(), '');
    assert.throws(() => exchange.request.body.json(), /empty/i);
  } finally {
    await recorder.close();
    await upstream.close();
  }
});

test('Connection-nominated заголовки удаляются в обе стороны; end-to-end дубли сохраняются', async () => {
  let upstreamRequestHeaders = null;
  const upstream = await startUpstream(async ({ req, res }) => {
    upstreamRequestHeaders = req.headers;
    res.writeHead(200, [
      ['content-type', 'application/json'],
      ['set-cookie', 'e2e=1; Path=/'],
      ['set-cookie', 'e2e=2; Path=/'],
      ['connection', 'x-hop-response'],
      ['x-hop-response', 'should-not-forward'],
    ]);
    res.end(JSON.stringify({ ok: true }));
  });
  const recorder = await startRecorder({ upstream: new URL(upstream.url) });
  try {
    const exchange = await recorder.capture(
      { method: 'GET', pathname: '/hop' },
      async () => {
        const client = await requestThroughProxy({
          proxy: recorder.route,
          method: 'GET',
          target: `${upstream.url}/hop`,
          headers: {
            connection: 'x-hop-request',
            'x-hop-request': 'should-not-forward',
            'x-end-to-end': 'kept',
          },
        });
        assert.equal(client.bodyText, JSON.stringify({ ok: true }));
        const downstreamNames = client.headers.filter(
          (_v, index) => index % 2 === 0,
        );
        assert.ok(
          !downstreamNames.some((name) => name.toLowerCase() === 'x-hop-response'),
          'x-hop-response не должен дойти до клиента',
        );
        // node:http добавляет собственный connection (framing); nominated
        // токены upstream'а в нём не должны появляться.
        const connectionValues = client.headers
          .map((value, index) => (index % 2 === 1 ? value : null))
          .filter((value, index) => client.headers[index * 2]?.toLowerCase() === 'connection')
          .join(',')
          .toLowerCase();
        assert.ok(
          !connectionValues.includes('x-hop-response'),
          `connection не должен нести nominated заголовки (got: ${connectionValues})`,
        );
        const cookies = downstreamNames.filter(
          (name) => name.toLowerCase() === 'set-cookie',
        );
        assert.equal(cookies.length, 2, 'end-to-end дубли set-cookie сохраняются');
      },
    );
    assert.equal(upstreamRequestHeaders['x-hop-request'], undefined);
    assert.equal(upstreamRequestHeaders['x-end-to-end'], 'kept');
    assert.equal(exchange.outcome, 'response');
  } finally {
    await recorder.close();
    await upstream.close();
  }
});

test('origin-form запрос также пересылается allowlisted upstream', async () => {
  const upstream = await startUpstream(async ({ req, res }) => {
    assert.equal(req.url, '/origin-form?q=1');
    jsonResponse(res, 200, { via: 'origin-form' });
  });
  const recorder = await startRecorder({ upstream: new URL(upstream.url) });
  try {
    const exchange = await recorder.capture(
      { method: 'GET', pathname: '/origin-form', query: { q: '1' } },
      async () => {
        const client = await requestThroughProxy({
          proxy: recorder.route,
          method: 'GET',
          target: '/origin-form?q=1', // origin-form (как обычный proxy client)
        });
        assert.equal(client.status, 200);
      },
    );
    assert.equal(exchange.outcome, 'response');
    assert.deepEqual(exchange.response.body.json(), { via: 'origin-form' });
  } finally {
    await recorder.close();
    await upstream.close();
  }
});
