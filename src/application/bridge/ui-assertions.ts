import type { EmbeddedBridgeClient, TapSelector, UiNode, ScreenModel } from '../../domain/bridge/types.js';
import type { ObservationMatchDto } from '../../protocol/generated/bridge-dtos.js';
import type { Condition } from '../../domain/ui.js';
import { waitFor } from '../ui.js';

type SnapshotBridge = Pick<EmbeddedBridgeClient, 'snapshot'>;
type ScrollBridge = Pick<EmbeddedBridgeClient, 'snapshot' | 'scrollToSelector'>;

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
      { kind: 'text', value: matching?.text ?? text },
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
  const viewport = node.interactionGeometry?.interactionViewport ?? screen.root?.bounds;
  const top = Math.max(node.bounds.top, viewport?.top ?? node.bounds.top);
  const bottom = Math.min(node.bounds.bottom, viewport?.bottom ?? node.bounds.bottom);
  return Math.max(0, bottom - top);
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
