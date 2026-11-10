import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jsonBodyMatches, headersContain } from 'app-observe/assertions';

test('exact JSON ignores object key order but rejects extra fields and reordered arrays', () => {
  const spec = { mode: 'equalsJson', path: '$', expected: [{ a: 1, b: 2 }, 3] };
  assert.equal(jsonBodyMatches('[{"b":2,"a":1},3]', spec), true);
  assert.equal(jsonBodyMatches('[{"b":2,"a":1,"extra":0},3]', spec), false);
  assert.equal(jsonBodyMatches('[3,{"a":1,"b":2}]', spec), false);
});

test('ordered JSON subset accepts additional object fields while retaining array order and length', () => {
  const spec = { mode: 'containsJsonOrdered', path: '$', expected: [{ id: 1 }, { id: 2 }] };
  assert.equal(jsonBodyMatches('[{"id":1,"extra":true},{"id":2}]', spec), true);
  assert.equal(jsonBodyMatches('[{"id":2},{"id":1}]', spec), false);
  assert.equal(jsonBodyMatches('[{"id":1},{"id":2},{"id":3}]', spec), false);
});

test('an absent JSON path is different from a path containing null', () => {
  const spec = { mode: 'jsonPathAbsent', path: '$.fiasId' };
  assert.equal(jsonBodyMatches('{}', spec), true);
  assert.equal(jsonBodyMatches('{"fiasId":null}', spec), false);
});

test('path equality requires the field to exist and match exactly', () => {
  const spec = { mode: 'jsonPathEquals', path: '$.promotions', expected: [] };
  assert.equal(jsonBodyMatches('{"promotions":[]}', spec), true);
  assert.equal(jsonBodyMatches('{}', spec), false);
  assert.equal(jsonBodyMatches('{"promotions":[1]}', spec), false);
});

test('HTTP header names ignore case while values and presence remain significant', () => {
  assert.equal(headersContain({ 'x-country': 'RU' }, { 'X-Country': 'RU' }), true);
  assert.equal(headersContain({ 'x-country': 'ru' }, { 'X-Country': 'RU' }), false);
  assert.equal(headersContain({}, { 'X-Country': 'RU' }), false);
});
