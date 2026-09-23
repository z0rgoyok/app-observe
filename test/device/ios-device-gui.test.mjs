import assert from 'node:assert/strict';
import { request } from 'node:http';
import test from 'node:test';

import { createGuiServer, parseGuiOptions, parseTuiSnapshot } from '../../scripts/ios-device-gui.mjs';

const simulator = 'D1EA1362-0CD7-438B-8513-6AD67D28D026';

function foreignHostStatus(port) {
  return new Promise((done, fail) => {
    const call = request({ host: '127.0.0.1', port, path: '/', headers: { Host: 'remote.example' } }, (response) => {
      response.resume();
      response.on('end', () => done(response.statusCode));
    });
    call.on('error', fail);
    call.end();
  });
}

test('GUI принимает только локальный API и точный simulator UDID', () => {
  const options = parseGuiOptions(['--simulator', simulator, '--api-url', 'http://192.168.1.146:8002/api/v1']);
  assert.equal(options.port, 18777);
  assert.equal(options.tmuxSession, 'proc2-iphone');
  assert.throws(() => parseGuiOptions(['--simulator', 'booted', '--api-url', 'http://192.168.1.146:8002/api/v1']));
  assert.throws(() => parseGuiOptions(['--simulator', simulator, '--api-url', 'https://api.proclever.tich.app/api/v1']));
  assert.throws(() => parseGuiOptions(['--simulator', simulator, '--api-url', 'http://192.168.1.146:8002/api/v1', '--tmux-session', 'x; echo token']));
});

test('GUI читает только последний экран TUI без повторов', () => {
  const panel = 'app-observe · локальный iPhone\nУстройство: телефон · доступен\nDebug-приложение: запущено\nПоследние HTTP-события:\nHTTP GET /api/v1/auth/me/\nОтвет 200\n\n';
  const current = panel.replace('/auth/me/', '/notifications/');
  assert.deepEqual(parseTuiSnapshot(Buffer.from(panel + current)).events, [
    'HTTP GET /api/v1/notifications/', 'Ответ 200',
  ]);
});

test('GUI отдаёт только панель, status и screenshot', async (context) => {
  const options = parseGuiOptions(['--simulator', simulator, '--api-url', 'http://192.168.1.146:8002/api/v1']);
  const server = createGuiServer(options, {
    status: async () => ({ simulator: 'запущен', physical: { events: [] } }),
    screenshot: async () => ({ ok: true, output: Buffer.from('png bytes') }),
    page: async () => Buffer.from('<!doctype html><title>test</title>'),
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  context.after(() => new Promise((done) => server.close(done)));
  assert.equal(server.address().address, '127.0.0.1');
  const base = `http://127.0.0.1:${server.address().port}`;
  const [page, status, image, missing, mutation, foreignHost] = await Promise.all([
    fetch(base), fetch(`${base}/api/status`), fetch(`${base}/api/screenshot`),
    fetch(`${base}/not-found`), fetch(`${base}/api/status`, { method: 'POST' }),
    foreignHostStatus(server.address().port),
  ]);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<title>test<\/title>/);
  assert.deepEqual(await status.json(), { simulator: 'запущен', physical: { events: [] } });
  assert.equal(image.headers.get('content-type'), 'image/png');
  assert.equal(await image.text(), 'png bytes');
  assert.equal(missing.status, 404);
  assert.equal(mutation.status, 405);
  assert.equal(foreignHost, 403);
});
