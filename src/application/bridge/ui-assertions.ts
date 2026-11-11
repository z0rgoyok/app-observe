import type { EmbeddedBridgeClient, TapSelector, UiNode, ScreenModel } from '../../domain/bridge/types.js';
import type { ObservationMatchDto } from '../../protocol/generated/bridge-dtos.js';
import type { Condition } from '../../domain/ui.js';
import { waitFor } from '../ui.js';
import { BridgeActionError } from '../../domain/bridge/errors.js';

type SnapshotBridge = Pick<EmbeddedBridgeClient, 'snapshot'>;
type ScrollBridge = Pick<EmbeddedBridgeClient, 'snapshot' | 'scrollToSelector'>;

export interface NodeScrollOptions {
  readonly gestureCap: number;
  readonly timeoutMs: number;
  readonly minVisibleHeightPx?: number;
}

/** Reveals a usable target and verifies the requested visible height on the resulting snapshot. */
export async function scrollUntilNodeVisible(
  bridge: ScrollBridge,
  selector: TapSelector,
  options: NodeScrollOptions,
): Promise<void> {
  validateNodeScrollOptions(options);
  const minimum = options.minVisibleHeightPx;
  const deadline = Date.now() + options.timeoutMs;
  const condition = nodeStateCondition(bridge, selector, {
    ...(minimum === undefined ? {} : { minVisibleHeightPx: minimum }),
  });
  if (condition.satisfied(await bridge.snapshot())) return;
  if (options.gestureCap > 0) {
    try {
      await bridge.scrollToSelector(selector, {
        gestureCap: options.gestureCap,
        visibility: minimum === undefined ? 'presented' : 'fullInteractionSafe',
        progressTimeoutMs: options.timeoutMs,
      });
    } catch (error) {
      // At a list boundary a safe inset may be unreachable even though the requested height was exposed.
      if (!(error instanceof BridgeActionError) || error.stopReason !== 'TARGET_CORRECTION_BLOCKED' ||
        !condition.satisfied(await bridge.snapshot())) throw error;
    }
  }
  await waitFor(condition, { timeoutMs: Math.max(1, deadline - Date.now()) });
}

function validateNodeScrollOptions(options: NodeScrollOptions): void {
  if (!Number.isSafeInteger(options.gestureCap) || options.gestureCap < 0) throw new TypeError('invalid gesture cap');
  const minimum = options.minVisibleHeightPx;
  if (minimum !== undefined && (!Number.isFinite(minimum) || minimum < 0)) throw new TypeError('invalid visible height');
  if (!Number.isFinite(options.timeoutMs) || options.timeoutMs <= 0) throw new TypeError('invalid scroll timeout');
}

/** Text presence in visible nodes only; hidden semantic nodes cannot satisfy a UI expectation. */
export function containsVisibleText(root: UiNode | null, text: string, match: ObservationMatchDto = 'exact'): boolean {
  return nodes(root).some((node) => node.visible === true && textMatches(node.text, text, match));
}

export interface NodeStateExpectation {
  readonly enabled?: boolean;
  readonly clickable?: boolean;
  readonly minVisibleHeightPx?: number;
}

export interface TextSpanExpectation {
  readonly text: string;
  readonly spanText: string;
  readonly colorHex: string;
  readonly match?: ObservationMatchDto;
  readonly spanMatch?: ObservationMatchDto;
  readonly normalizeWhitespace?: boolean;
}

export interface TextScrollOptions {
  readonly match: ObservationMatchDto;
  readonly mode: 'all' | 'any';
  readonly gestureCap: number;
  readonly timeoutMs: number;
}

/** Keeps the identity of the observed node, even when its text or test tag is repeated. */
export function selectorForNode(node: UiNode, fallbackText: string): TapSelector {
  if (node.stableId !== null) return { kind: 'stableId', value: node.stableId };
  if (node.testTag !== null) return { kind: 'testTag', value: node.testTag };
  if (node.text !== null) return { kind: 'text', value: node.text };
  if (node.contentDescription !== null) return { kind: 'contentDescription', value: node.contentDescription };
  return { kind: 'text', value: fallbackText };
}

/** Reveals an already-rendered offscreen target; missing or occluded targets are left to the normal wait. */
export async function revealRenderedTarget(
  bridge: ScrollBridge,
  selector: TapSelector,
  options: { readonly match?: ObservationMatchDto; readonly gestureCap?: number; readonly progressTimeoutMs?: number } = {},
): Promise<boolean> {
  const snapshot = await bridge.snapshot();
  const candidates = nodes(snapshot.root).filter((node) => matchesSelector(node, selector, options.match ?? 'exact'));
  const target = candidates.find((node) => node.visible === true && !outsideViewport(node, snapshot)) ?? candidates[0];
  if (target === undefined || !outsideViewport(target, snapshot)) return false;
  await bridge.scrollToSelector(selectorForNode(target, selector.value), {
    gestureCap: options.gestureCap ?? 8,
    visibility: 'fullInteractionSafe',
    progressTimeoutMs: options.progressTimeoutMs ?? 1_000,
  });
  return true;
}

/** Checks observed state and the visible portion of a node, including viewport clipping. */
export function nodeStateCondition(
  bridge: SnapshotBridge,
  selector: TapSelector,
  expected: NodeStateExpectation,
): Condition<ScreenModel> {
  return {
    description: `node state ${JSON.stringify(selector)}: ${JSON.stringify(expected)}`,
    read: () => bridge.snapshot(),
    satisfied: (snapshot) => nodes(snapshot.root).some((node) =>
      matchesSelector(node, selector, 'exact') && matchesState(node, snapshot, expected)),
  };
}

/** Requires the requested span and color to be present in actual bridge metadata. */
export function textSpanCondition(bridge: SnapshotBridge, expected: TextSpanExpectation): Condition<ScreenModel> {
  const normalize = expected.normalizeWhitespace === true;
  return {
    description: `text span ${JSON.stringify(expected)}`,
    read: () => bridge.snapshot(),
    satisfied: (snapshot) => nodes(snapshot.root).some((node) => node.visible === true &&
      textMatches(node.text, expected.text, expected.match ?? 'exact', normalize) &&
      node.textSpans?.some((span) => textMatches(span.text, expected.spanText,
        expected.spanMatch ?? 'exact', normalize) && normalizeColor(span.colorHex) === normalizeColor(expected.colorHex)) === true),
  };
}

/** Uses the bridge's semantic scroll and verifies all/any target texts on the resulting screen. */
export async function scrollUntilTextsVisible(
  bridge: ScrollBridge,
  texts: readonly string[],
  options: TextScrollOptions,
): Promise<void> {
  if (texts.length === 0) throw new TypeError('scroll requires at least one text');
  const deadline = Date.now() + options.timeoutMs;
  let remaining = options.gestureCap;
  const condition: Condition<ScreenModel> = {
    description: `visible texts (${options.mode}): ${texts.join(', ')}`,
    read: () => bridge.snapshot(),
    satisfied: (screen) => {
      const matches = texts.map((text) => nodes(screen.root).some((node) =>
        node.visible === true && textMatches(node.text, text, options.match)));
      return options.mode === 'any' ? matches.some(Boolean) : matches.every(Boolean);
    },
  };
  for (const text of texts) {
    const screen = await bridge.snapshot();
    if (condition.satisfied(screen)) return;
    const matching = nodes(screen.root).find((node) => textMatches(node.text, text, options.match));
    if (matching?.visible === true || remaining <= 0) continue;
    const scrolled = await bridge.scrollToSelector(
      matching === undefined ? { kind: 'text', value: text } : selectorForNode(matching, text),
      { gestureCap: remaining, visibility: 'presented', progressTimeoutMs: Math.max(1, deadline - Date.now()) },
    );
    remaining = Math.max(0, remaining - scrolled.scrollBudget.performedSwipes);
  }
  await waitFor(condition, { timeoutMs: Math.max(1, deadline - Date.now()) });
}

function matchesState(node: UiNode, screen: ScreenModel, expected: NodeStateExpectation): boolean {
  if (node.visible !== true) return false;
  if (expected.enabled !== undefined && node.enabled !== expected.enabled) return false;
  if (expected.clickable !== undefined && node.clickable !== expected.clickable) return false;
  if (expected.minVisibleHeightPx === undefined) return true;
  return visibleHeight(node, screen) >= expected.minVisibleHeightPx;
}

function visibleHeight(node: UiNode, screen: ScreenModel): number {
  if (node.bounds === null) return 0;
  const viewport = viewportFor(node, screen);
  if (viewport === null) return 0;
  const top = Math.max(node.bounds.top, viewport.top);
  const bottom = Math.min(node.bounds.bottom, viewport.bottom);
  return Math.max(0, bottom - top);
}

type Bounds = NonNullable<UiNode['bounds']>;

function viewportFor(node: UiNode, screen: ScreenModel): Bounds | null {
  const viewports: Bounds[] = [];
  const geometry = node.interactionGeometry?.interactionViewport;
  if (geometry !== undefined && geometry !== null) viewports.push(geometry);
  const rootBounds = screen.root?.bounds;
  if (rootBounds) viewports.push(rootBounds);
  for (const parent of (pathToNode(screen.root, node) ?? []).slice(0, -1)) {
    if (parent.bounds !== null && (parent.scrollable === true || viewports.length === 0)) viewports.push(parent.bounds);
  }
  return viewports.reduce<Bounds | null>((result, bounds) => result === null ? bounds : {
    left: Math.max(result.left, bounds.left), top: Math.max(result.top, bounds.top),
    right: Math.min(result.right, bounds.right), bottom: Math.min(result.bottom, bounds.bottom),
  }, null);
}

function pathToNode(root: UiNode | null, target: UiNode): readonly UiNode[] | null {
  if (root === null) return null;
  if (root === target) return [root];
  for (const child of root.children ?? []) {
    const path = pathToNode(child, target);
    if (path !== null) return [root, ...path];
  }
  return null;
}

function outsideViewport(node: UiNode, screen: ScreenModel): boolean {
  if (node.state?.['offscreen'] === 'true') return true;
  const viewport = viewportFor(node, screen);
  if (node.bounds === null || viewport === null) return false;
  const x = (node.bounds.left + node.bounds.right) / 2;
  const y = (node.bounds.top + node.bounds.bottom) / 2;
  return x < viewport.left || x > viewport.right || y < viewport.top || y > viewport.bottom;
}

function nodes(root: UiNode | null): readonly UiNode[] {
  return root === null ? [] : [root, ...(root.children ?? []).flatMap((child) => nodes(child))];
}

function matchesSelector(node: UiNode, selector: TapSelector, match: ObservationMatchDto): boolean {
  switch (selector.kind) {
    case 'testTag': return textMatches(node.testTag, selector.value, match);
    case 'text': return textMatches(node.text, selector.value, match);
    case 'contentDescription': return textMatches(node.contentDescription, selector.value, match);
    case 'stableId': return node.stableId === selector.value;
    case 'accessibilityId': return node.accessibilityId === selector.value;
    case 'role': return node.role === selector.value;
    default: throw new TypeError(`unsupported assertion selector: ${String(selector.kind)}`);
  }
}

function textMatches(actual: string | null, expected: string, match: ObservationMatchDto, normalize = false): boolean {
  if (actual === null) return false;
  const text = normalize ? actual.replace(/\s+/gu, ' ').trim() : actual;
  const value = normalize ? expected.replace(/\s+/gu, ' ').trim() : expected;
  return match === 'contains' ? text.includes(value) : text === value;
}

function normalizeColor(value: string | null): string | null {
  if (value === null) return null;
  const hex = value.replace(/^#/u, '').toLowerCase();
  return hex.length === 6 ? `ff${hex}` : hex;
}
