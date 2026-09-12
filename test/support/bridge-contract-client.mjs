import assert from 'node:assert/strict';
import { createEmbeddedBridgeClient } from '../../dist/embedded-bridge.js';
import { operationValidator, validator, spec } from './bridge-schema.mjs';

const url = process.argv[2];
const covered = new Set();
let instance;
async function post(path, payload = {}, expectedStatus = 200) {
  const request = { timeoutMs: 3000, ...(instance ? { expectedBridgeInstanceId: instance } : {}), ...payload };
  if (path === '/health') delete request.expectedBridgeInstanceId;
  if (expectedStatus === 200) {
    const check = operationValidator(path, 'request');
    assert.ok(check(request), JSON.stringify(check.errors));
  }
  const response = await fetch(new URL(path, url), { method: 'POST', body: JSON.stringify(request), signal: AbortSignal.timeout(5000) });
  const body = await response.json();
  assert.equal(response.status, expectedStatus, JSON.stringify(body));
  const check = expectedStatus === 200 ? operationValidator(path) : validator('ErrorResponseDto');
  assert.ok(check(body), `${path}: ${JSON.stringify(check.errors)}`);
  if (expectedStatus === 200) covered.add(path);
  return body;
}
const health = await post('/health');
instance = health.bridgeInstanceId;
const client = createEmbeddedBridgeClient({ url, expectedBridgeInstanceId: instance });
assert.equal((await client.health()).protocolVersion, spec.info.version);
assert.equal((await client.preflight()).network.state, 'base');
const authority = { runId: 'run', bindingId: 'binding', proxyInstanceId: 'proxy' };
const route = { host: '127.0.0.1', port: 8080 };
const sessionBinding = { proxyInstanceId: 'proxy', sessionId: 'session', leaseId: 'lease', fencingToken: 1, activationId: 'activation' };
const prepared = await client.prepareNetwork({ authority, route, sessionBinding, ttlMs: 60000 });
const activation = { baselineId: 'baseline', adapterId: 'adapter', mappingDigest: 'a'.repeat(64) };
await client.activate({ prepared, ...activation });
await post('/runtime-start-barrier/activate', activation);
await post('/runtime-start-barrier/status');
let network = await post('/runtime-network/status');
await post('/runtime-network/renew', { authority, targetLocalFencingEpoch: network.targetLocalFencingEpoch, ttlMs: 60000 });
const selector = { kind: 'testTag', value: 'field' };
await post('/await-idle');
await post('/snapshot');
assert.equal((await client.snapshot()).root.testTag, 'field');
await post('/observe', { queries: [{ id: 'q', kind: 'testTag', value: 'field', match: 'exact', normalizeWhitespace: true }] });
assert.equal((await client.testTag('field').read()).nodes[0].testTag, 'field');
await post('/tap-selector', { selector });
await client.tap(selector);
await post('/set-text-selector', { selector, text: '' });
await client.setTextSelector(selector, 'hello');
await post('/set-focused-text', { text: 'hello' });
await post('/scroll-to-selector', { selector, gestureCap: 2, progressTimeoutMs: 500, visibility: { kind: 'presented' } });
await post('/set-text-selector', { selector, text: 42 }, 400);
await post('/tap-selector', { selector: { kind: 42, value: 'field' } }, 400);
// Restore and bind once more to exercise all network response shapes.
network = await post('/runtime-network/terminal-quiesce', { authority, targetLocalFencingEpoch: network.targetLocalFencingEpoch, expectedRouteRevision: network.routeRevision });
await post('/runtime-network/restore', { authority, targetLocalFencingEpoch: network.targetLocalFencingEpoch, expectedRouteRevision: network.routeRevision });
network = await post('/runtime-network/register', { authority, ttlMs: 60000 });
network = await post('/runtime-network/quiesce', { authority, targetLocalFencingEpoch: network.targetLocalFencingEpoch, expectedRouteRevision: network.routeRevision });
await post('/runtime-network/bind', { authority, targetLocalFencingEpoch: network.targetLocalFencingEpoch, expectedRouteRevision: network.routeRevision, route, sessionBinding });
await post('/shutdown');
assert.deepEqual([...covered].sort(), Object.keys(spec.paths).sort());
console.log(`Validated ${covered.size} real Dart HTTP endpoints and Node client operations`);
