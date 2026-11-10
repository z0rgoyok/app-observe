export interface JsonBodyExpectation {
  readonly mode: 'equalsJson' | 'containsJson' | 'containsJsonOrdered' | 'jsonPathAbsent' | 'jsonPathEquals';
  readonly path: string;
  readonly expected?: unknown;
}

/** Object subsets preserve array order and length; exact comparisons also reject extra object fields. */
export function jsonBodyMatches(body: string, spec: JsonBodyExpectation): boolean {
  const actual: unknown = JSON.parse(body);
  const selected = atPath(actual, spec.path);
  if (spec.mode === 'jsonPathAbsent') return !selected.present;
  if (!selected.present) return false;
  if (spec.mode === 'containsJson' || spec.mode === 'containsJsonOrdered') return jsonContains(selected.value, spec.expected);
  switch (spec.mode) {
    case 'equalsJson':
    case 'jsonPathEquals':
      return jsonContains(selected.value, spec.expected) && jsonContains(spec.expected, selected.value);
    default:
      throw new TypeError(`unsupported JSON comparison mode: ${String(spec.mode)}`);
  }
}

export function jsonContains(actual: unknown, expected: unknown): boolean {
  if (isRecord(expected)) {
    if (!isRecord(actual)) return false;
    return Object.entries(expected).every(([key, value]) => Object.hasOwn(actual, key) && jsonContains(actual[key], value));
  }
  if (Array.isArray(expected)) {
    return Array.isArray(actual) && expected.length === actual.length &&
      expected.every((value: unknown, index) => jsonContains(actual[index], value));
  }
  return actual === expected;
}

/** Header names are case insensitive; values are compared exactly. */
export function headersContain(
  actual: Readonly<Record<string, string>>,
  expected: Readonly<Record<string, unknown>>,
): boolean {
  const normalized = Object.fromEntries(Object.entries(actual).map(([name, value]) => [name.toLowerCase(), value]));
  return Object.entries(expected).every(([name, value]) => normalized[name.toLowerCase()] === value);
}

function atPath(root: unknown, path: string): { present: boolean; value: unknown } {
  if (path === '$') return { present: true, value: root };
  if (!/^\$(?:\.[a-zA-Z_][\w-]*|\[\d+\])+$/u.test(path)) throw new TypeError(`unsupported JSON path: ${path}`);
  const tokens = path.slice(1).match(/[a-zA-Z_][\w-]*|\d+/gu) ?? [];
  let value = root;
  for (const token of tokens) {
    if (typeof value !== 'object' || value === null || !Object.hasOwn(value, token)) return { present: false, value: undefined };
    value = (value as Record<string, unknown>)[token];
  }
  return { present: true, value };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
