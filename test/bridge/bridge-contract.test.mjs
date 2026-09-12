import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import SwaggerParser from '@apidevtools/swagger-parser';
import { spec, validator } from '../support/bridge-schema.mjs';

test('OpenAPI describes every server route and matches the protocol version', async () => {
  await SwaggerParser.validate(structuredClone(spec));
  const source = await readFile(new URL('../../packages/flutter-embedded-bridge/lib/src/infrastructure/http/http_bridge_server.dart', import.meta.url), 'utf8');
  const routing = source.slice(source.indexOf('return switch (path)'), source.indexOf('Map<String, Object?> _health'));
  const paths = [...routing.matchAll(/'([^']+)'\s*=>/g)].map((match) => match[1]);
  assert.deepEqual(paths.sort(), Object.keys(spec.paths).sort());
  const { EMBEDDED_BRIDGE_PROTOCOL_VERSION } = await import('app-observe/embedded-bridge');
  assert.equal(EMBEDDED_BRIDGE_PROTOCOL_VERSION, spec.info.version);
});

test('DTO contract distinguishes missing, null and empty collections', () => {
  const node = {
    stableId: null, testTag: null, accessibilityId: null, text: null,
    contentDescription: null, role: null, state: {}, bounds: null,
    visible: null, scrollable: null, clickable: null, enabled: null, source: null,
  };
  const check = validator('UiNodeDto');
  assert.equal(check(node), true);
  assert.equal(check({ ...node, children: [] }), true);
  assert.equal(check({ ...node, children: null }), false);
  assert.equal(check({ ...node, state: null }), false);
  const missingState = { ...node };
  delete missingState.state;
  assert.equal(check(missingState), false);
  assert.equal(check({ ...node, bounds: { left: 0, top: 0, right: '10', bottom: 10 } }), false);
  assert.equal(check({ ...node, children: [{ ...node, visible: 'yes' }] }), false);
});

test('request DTOs preserve the current network wire shape', () => {
  const check = validator('NetworkRegisterRequestDto');
  const value = { timeoutMs: 3000, expectedBridgeInstanceId: 'instance', authority: { runId: 'run', bindingId: 'binding', proxyInstanceId: 'proxy' }, ttlMs: 30000 };
  assert.equal(check(value), true);
  assert.equal(check({ ...value, ttlMs: '30000' }), false);
  assert.equal(check({ ...value, authority: { runId: 'run' } }), false);
  assert.equal(check({ ...value, extra: true }), false);
});
