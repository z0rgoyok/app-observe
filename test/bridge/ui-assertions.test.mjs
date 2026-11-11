import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  nodeStateCondition, textSpanCondition, scrollUntilTextsVisible, containsVisibleText, selectorForNode, revealRenderedTarget,
  scrollUntilNodeVisible, BridgeActionError,
} from 'app-observe/embedded-bridge';

function node(overrides = {}) {
  return { stableId: null, testTag: null, accessibilityId: null, text: null, contentDescription: null,
    role: null, bounds: { left: 0, top: 0, right: 100, bottom: 100 }, visible: true,
    scrollable: false, clickable: false, enabled: true, source: 'test', children: [], ...overrides };
}

function screen(child) {
  return { screenId: 'test', source: 'test', capturedAtEpochMs: 1, root: node({ children: [child] }) };
}

test('node scrolling reveals the full block before verifying its requested visible height', async () => {
  const child = node({ testTag: 'block', bounds: { left: 0, top: -80, right: 100, bottom: 20 } });
  const calls = [];
  const bridge = {
    snapshot: async () => screen(child),
    scrollToSelector: async (selector, options) => {
      calls.push([selector, options.visibility]);
      child.bounds = { left: 0, top: 10, right: 100, bottom: 90 };
    },
  };
  await scrollUntilNodeVisible(bridge, { kind: 'testTag', value: 'block' },
    { gestureCap: 3, timeoutMs: 200, minVisibleHeightPx: 40 });
  assert.deepEqual(calls, [[{ kind: 'testTag', value: 'block' }, 'fullInteractionSafe']]);
  child.bounds.bottom = 20;
  await assert.rejects(scrollUntilNodeVisible(bridge, { kind: 'testTag', value: 'block' },
    { gestureCap: 0, timeoutMs: 20, minVisibleHeightPx: 40 }), { name: 'TimeoutError' });
  assert.equal(calls.length, 1);
});

test('a sufficiently visible footer needs no unreachable extra scroll margin', async () => {
  const child = node({ testTag: 'footer', bounds: { left: 0, top: 80, right: 100, bottom: 100 } });
  await scrollUntilNodeVisible({
    snapshot: async () => screen(child),
    scrollToSelector: async () => { assert.fail('footer already satisfies the requested height'); },
  }, { kind: 'testTag', value: 'footer' }, { gestureCap: 3, timeoutMs: 100, minVisibleHeightPx: 20 });
});

test('a boundary stop succeeds only when a fresh snapshot proves the requested height', async () => {
  const child = node({ testTag: 'footer', visible: false });
  const blocked = new BridgeActionError('safe inset cannot be reached', 'failed', 'TARGET_CORRECTION_BLOCKED', 1);
  let exposedHeight = 50;
  const bridge = {
    snapshot: async () => screen(child),
    scrollToSelector: async () => {
      child.visible = true;
      child.bounds = { left: 0, top: 100 - exposedHeight, right: 100, bottom: 100 };
      throw blocked;
    },
  };
  const reveal = () => scrollUntilNodeVisible(bridge, { kind: 'testTag', value: 'footer' },
    { gestureCap: 3, timeoutMs: 100, minVisibleHeightPx: 40 });
  await reveal();
  child.visible = false;
  exposedHeight = 10;
  await assert.rejects(reveal(), (error) => error === blocked);
});

test('hidden semantic text cannot satisfy visible text expectations', () => {
  const hidden = node({ text: 'Expected', visible: false });
  assert.equal(containsVisibleText(node({ children: [hidden] }), 'Expected'), false);
  hidden.visible = true;
  assert.equal(containsVisibleText(node({ children: [hidden] }), 'Expected'), true);
});

test('observed identity stays unambiguous when two nodes share text and a tag', () => {
  const first = node({ stableId: 'first', text: 'Repeated', testTag: 'shared' });
  const second = node({ stableId: 'second', text: 'Repeated', testTag: 'shared' });
  assert.deepEqual(selectorForNode(first, 'Repeated'), { kind: 'stableId', value: 'first' });
  assert.deepEqual(selectorForNode(second, 'Repeated'), { kind: 'stableId', value: 'second' });
});

test('virtual roots retain ancestor clipping and reveal an offscreen rendered target', async () => {
  const child = node({ stableId: 'button', testTag: 'button', bounds: { left: 0, top: 80, right: 100, bottom: 180 } });
  const snapshot = { ...screen(child), root: node({ bounds: null, children: [node({ scrollable: true, children: [child] })] }) };
  const observed = [];
  const bridge = {
    snapshot: async () => snapshot,
    scrollToSelector: async (selector, options) => {
      observed.push([selector, options.visibility]);
      child.bounds = { left: 0, top: 20, right: 100, bottom: 80 };
      return { status: 'success' };
    },
  };
  const condition = nodeStateCondition(bridge, { kind: 'testTag', value: 'button' }, { minVisibleHeightPx: 40 });
  assert.equal(condition.satisfied(snapshot), false);
  assert.equal(await revealRenderedTarget(bridge, { kind: 'testTag', value: 'button' }), true);
  assert.deepEqual(observed, [[{ kind: 'stableId', value: 'button' }, 'fullInteractionSafe']]);
  assert.equal(condition.satisfied(snapshot), true);
});

test('provider clipping reveals a rendered target even when root bounds include its coordinates', async () => {
  const child = node({ stableId: 'clipped', text: 'Date', visible: false, state: { offscreen: 'true' } });
  const calls = [];
  const bridge = {
    snapshot: async () => screen(child),
    scrollToSelector: async (selector) => { calls.push(selector); return { status: 'success' }; },
  };
  assert.equal(await revealRenderedTarget(bridge, { kind: 'text', value: 'Date' }), true);
  assert.deepEqual(calls, [{ kind: 'stableId', value: 'clipped' }]);
  child.state.offscreen = 'false';
  assert.equal(await revealRenderedTarget(bridge, { kind: 'text', value: 'Date' }), false);
  assert.equal(calls.length, 1);
});

test('node state requires actual enabled state and enough visible height after clipping', async () => {
  const child = node({ testTag: 'button', enabled: false,
    interactionGeometry: { interactionViewport: { left: 0, top: 80, right: 100, bottom: 100 } } });
  const bridge = { snapshot: async () => screen(child) };
  const condition = nodeStateCondition(bridge, { kind: 'testTag', value: 'button' },
    { enabled: false, minVisibleHeightPx: 40 });
  assert.equal(condition.satisfied(await condition.read()), false);
  child.interactionGeometry.interactionViewport.top = 0;
  assert.equal(condition.satisfied(await condition.read()), true);
  child.enabled = null;
  assert.equal(condition.satisfied(await condition.read()), false);
});

test('span checks reject wrong color, missing metadata and hidden text', async () => {
  const child = node({ text: 'Warehouse\n info',
    textSpans: [{ start: 10, end: 14, text: 'info', colorHex: '#1BAD4B' }] });
  const condition = textSpanCondition({ snapshot: async () => screen(child) }, {
    text: 'Warehouse info', spanText: 'info', colorHex: '#FF1BAD4B', normalizeWhitespace: true,
  });
  assert.equal(condition.satisfied(await condition.read()), true);
  child.textSpans[0].colorHex = '#000000';
  assert.equal(condition.satisfied(await condition.read()), false);
  child.textSpans = [];
  assert.equal(condition.satisfied(await condition.read()), false);
  child.visible = false;
  assert.equal(condition.satisfied(await condition.read()), false);
});

test('multiple scroll targets share one gesture cap and are checked on the final screen', async () => {
  const first = node({ text: 'First', visible: false });
  const second = node({ text: 'Second', visible: false });
  const caps = [];
  const bridge = {
    snapshot: async () => ({ ...screen(first), root: node({ children: [first, second] }) }),
    scrollToSelector: async (selector, options) => {
      caps.push(options.gestureCap);
      (selector.value === 'First' ? first : second).visible = true;
      return { scrollBudget: { performedSwipes: 1 } };
    },
  };
  await scrollUntilTextsVisible(bridge, ['First', 'Second'],
    { match: 'exact', mode: 'all', gestureCap: 3, timeoutMs: 1_000 });
  assert.deepEqual(caps, [3, 2]);
  assert.equal(first.visible && second.visible, true);
});
