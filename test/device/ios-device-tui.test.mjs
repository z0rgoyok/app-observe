import assert from 'node:assert/strict';
import test from 'node:test';

import { parseLocalApiUrl, parseOptions } from '../../scripts/ios-device-tui.mjs';

test('iPhone smoke допускает только локальный API по HTTP', () => {
  assert.deepEqual(parseLocalApiUrl('http://192.168.1.146:8002/api/v1'), {
    host: '192.168.1.146',
    port: 8002,
    apiUrl: 'http://192.168.1.146:8002/api/v1',
  });
  for (const url of [
    'https://api.proclever.tich.app/api/v1',
    'http://8.8.8.8:8002/api/v1',
    'http://127.0.0.1:8002/api/v1',
    'http://192.168.1.146:8002/admin',
    'http://192.168.1.146:8002/api/v1?token=x',
  ]) {
    assert.throws(() => parseLocalApiUrl(url));
  }
});

test('iPhone smoke требует явного устройства и адреса API', () => {
  assert.throws(() => parseOptions([]));
  assert.throws(() => parseOptions(['--device', 'device-id']));
  assert.equal(parseOptions([
    '--device', 'device-id',
    '--api-url', 'http://10.0.0.4:8002/api/v1',
    '--check',
  ]).check, true);
});
