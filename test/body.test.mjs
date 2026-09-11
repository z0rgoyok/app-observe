/**
 * CapturedBody: raw bytes, text/json, empty/truncated/invalid/decode границы.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';

import {
  CapturedBody,
  BodyUnavailableError,
  EmptyBodyError,
  JsonParseError,
  DecodeLimitExceededError,
  UnsupportedEncodingError,
} from 'app-observe';

function makeBody(overrides = {}) {
  const rawBytes = overrides.bytes ?? new Uint8Array(0);
  return new CapturedBody({
    side: 'response',
    bytes: rawBytes,
    observedBytes: overrides.observedBytes ?? rawBytes.length,
    originalBytes: overrides.originalBytes ?? rawBytes.length,
    availability: 'complete',
    reason: 'none',
    contentType: null,
    contentEncoding: null,
    decodeBytesLimit: 4 * 1024 * 1024,
    ...overrides,
  });
}

test('json() разбирает полное тело, включая корневые null/массив/скаляр', () => {
  assert.deepEqual(makeBody({ bytes: Buffer.from('{"a":1}') }).json(), { a: 1 });
  assert.deepEqual(makeBody({ bytes: Buffer.from('[1,2]') }).json(), [1, 2]);
  assert.equal(makeBody({ bytes: Buffer.from('null') }).json(), null);
  assert.equal(makeBody({ bytes: Buffer.from('42') }).json(), 42);
});

test('bytes() возвращает копию; повторные вызовы text/json допустимы', () => {
  const body = makeBody({ bytes: Buffer.from('{"ok":true}') });
  const first = body.bytes();
  first[0] = 0;
  assert.equal(body.bytes()[0], '{'.charCodeAt(0), 'bytes() не мутирует внутренности');
  assert.deepEqual(body.json(), { ok: true });
  assert.deepEqual(body.json(), { ok: true });
});

test('пустое тело: text() = пустая строка, json() = EmptyBodyError', () => {
  const body = makeBody({});
  assert.equal(body.text(), '');
  assert.throws(() => body.json(), EmptyBodyError);
});

test('truncated capture: bytes() доступны, text/json = BodyUnavailableError', () => {
  const body = makeBody({
    bytes: Buffer.from('{"partial":'),
    observedBytes: 10,
    originalBytes: 1000,
    availability: 'truncated',
    reason: 'partial',
  });
  assert.equal(body.bytes().length, 11);
  assert.throws(
    () => body.json(),
    (error) => error instanceof BodyUnavailableError && error.reason === 'partial',
  );
  assert.throws(() => body.text(), BodyUnavailableError);
});

test('capture-limit truncated также не выдаётся за полный JSON', () => {
  const body = makeBody({
    bytes: Buffer.from('{"big": "x'),
    observedBytes: 5000,
    originalBytes: 5000,
    availability: 'truncated',
    reason: 'capture-limit',
  });
  assert.throws(() => body.json(), BodyUnavailableError);
});

test('invalid JSON: JsonParseError с bounded excerpt, cause сохранён', () => {
  const raw = '{"broken": tru}';
  const body = makeBody({ bytes: Buffer.from(raw) });
  assert.throws(
    () => body.json(),
    (error) =>
      error instanceof JsonParseError &&
      error.excerpt === raw &&
      error.cause instanceof SyntaxError,
  );
});

test('excerpt bounded: очень длинное невалидное тело режется до 160 символов', () => {
  const raw = `${'a'.repeat(500)}{`;
  const body = makeBody({ bytes: Buffer.from(raw) });
  assert.throws(
    () => body.json(),
    (error) => error instanceof JsonParseError && error.excerpt.length === 161, // 160 + …
  );
});

test('gzip тело: text/json декодируют; raw bytes остаются исходными', () => {
  const payload = Buffer.from('{"zipped":true}');
  const gzipped = gzipSync(payload);
  const body = makeBody({
    bytes: gzipped,
    observedBytes: gzipped.length,
    originalBytes: gzipped.length,
    contentEncoding: 'gzip',
  });
  assert.deepEqual(body.json(), { zipped: true });
  assert.deepEqual([...body.bytes()], [...gzipped]);
});

test('decode limit: превышение лимита декодирования — DecodeLimitExceededError', () => {
  const payload = 'y'.repeat(100_000);
  const gzipped = gzipSync(Buffer.from(payload));
  const body = makeBody({
    bytes: gzipped,
    observedBytes: gzipped.length,
    originalBytes: gzipped.length,
    contentEncoding: 'gzip',
    decodeBytesLimit: 10_000,
  });
  assert.throws(() => body.text(), DecodeLimitExceededError);
});

test('неподдерживаемая content-encoding и charset — UnsupportedEncodingError', () => {
  const body = makeBody({
    bytes: Buffer.from('abc'),
    contentEncoding: 'zstd',
  });
  assert.throws(() => body.text(), UnsupportedEncodingError);
  const charsetBody = makeBody({
    bytes: Buffer.from('abc'),
    contentType: 'text/plain; charset=koi8-r',
  });
  assert.throws(() => charsetBody.text(), UnsupportedEncodingError);
});

test('identity и отсутствие encoding декодируются как utf-8', () => {
  const body = makeBody({ bytes: Buffer.from('привет', 'utf8') });
  assert.equal(body.text(), 'привет');
});
