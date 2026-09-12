import assert from 'node:assert/strict';
import SwaggerParser from '@apidevtools/swagger-parser';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const spec = JSON.parse(await readFile(resolve(root, 'contracts/bridge.openapi.json'), 'utf8'));
await SwaggerParser.validate(structuredClone(spec));
assert.equal(spec.openapi, '3.0.3');
const schemas = spec.components.schemas;
const notice = '// Generated from contracts/bridge.openapi.json. Run npm run contracts:generate.\n';
const schemaName = (s) => (s.$ref ?? s.allOf?.[0]?.$ref)?.split('/').at(-1);
const quote = (value) => JSON.stringify(value);

// Deliberately supports only the DTO vocabulary used by this contract.
// Fail on new schema features so code generation never silently drops their meaning.
function checkSchema(s) {
  const allowed = ['type', '$ref', 'allOf', 'nullable', 'enum', 'properties', 'required', 'additionalProperties', 'items', 'description', 'x-dart-wire-shape'];
  for (const key of Object.keys(s)) assert.ok(allowed.includes(key), `Unsupported schema keyword: ${key}`);
  const name = schemaName(s);
  if (name) {
    assert.ok(schemas[name], `Unknown schema: ${name}`);
    if (s.allOf) {
      assert.equal(s.allOf.length, 1);
      assert.deepEqual(Object.keys(s.allOf[0]), ['$ref']);
      assert.ok(s.nullable, 'allOf is only supported for nullable references');
    }
    assert.ok(Object.keys(s).every((key) => ['$ref', 'allOf', 'nullable', 'description'].includes(key)));
    return;
  }
  assert.ok(['string', 'integer', 'number', 'boolean', 'array', 'object'].includes(s.type));
  if (s.enum) assert.ok(Object.values(schemas).includes(s) && s.type === 'string' && s.enum.every((v) => /^[a-zA-Z][a-zA-Z0-9]*$/.test(v)));
  if (s.items) checkSchema(s.items);
  if (s.properties) {
    for (const [field, value] of Object.entries(s.properties)) {
      assert.match(field, /^[a-zA-Z][a-zA-Z0-9]*$/);
      checkSchema(value);
    }
    for (const field of s.required ?? []) assert.ok(Object.hasOwn(s.properties, field));
  } else if (s.type === 'object') {
    assert.equal(typeof s.additionalProperties, 'object', 'Maps must have a value schema');
    checkSchema(s.additionalProperties);
  }
}
Object.values(schemas).forEach(checkSchema);

function type(s, language, optional = false) {
  const name = schemaName(s);
  let result = name;
  if (!result) {
    if (s.type === 'array') result = language === 'ts' ? `ReadonlyArray<${type(s.items, language)}>` : `List<${type(s.items, language)}>`;
    else if (s.type === 'object') result = language === 'ts' ? `Readonly<Record<string, ${type(s.additionalProperties, language)}>>` : `Map<String, ${type(s.additionalProperties, language)}>`;
    else result = (language === 'ts' ? { string: 'string', integer: 'number', number: 'number', boolean: 'boolean' } : { string: 'String', integer: 'int', number: 'double', boolean: 'bool' })[s.type];
  }
  return result + (s.nullable || (language === 'dart' && optional) ? (language === 'ts' ? ' | null' : '?') : '');
}

function decode(s, expression, nullable = s.nullable) {
  if (nullable) return `${expression} == null ? null : ${decode({ ...s, nullable: false }, expression, false)}`;
  const name = schemaName(s);
  if (name) return schemas[name].enum ? `${name}.fromJson(${expression} as String)` : `${name}.fromJson(${expression} as Map<String, Object?>)`;
  if (s.type === 'array') return `(${expression} as List<Object?>).map((value) => ${decode(s.items, 'value')}).toList()`;
  if (s.type === 'object') return `(${expression} as Map<String, Object?>).map((key, value) => MapEntry(key, ${decode(s.additionalProperties, 'value')}))`;
  if (s.type === 'number') return `(${expression} as num).toDouble()`;
  return `${expression} as ${type(s, 'dart')}`;
}

function encode(s, expression, nullable = s.nullable) {
  if (schemaName(s)) return `${expression}${nullable ? '?' : ''}.toJson()`;
  if (s.type === 'array') return `${expression}${nullable ? '?' : ''}.map((value) => ${encode(s.items, 'value')}).toList()`;
  return expression;
}

function dartModel(name, s) {
  if (s.enum) return `enum ${name} {\n${s.enum.map((v) => `  ${v}(${quote(v)})`).join(',\n')};\n\n  const ${name}(this.value);\n  final String value;\n  String toJson() => value;\n  static ${name} fromJson(String value) => values.firstWhere(\n    (entry) => entry.value == value,\n    orElse: () => throw FormatException('Invalid ${name}: $value'),\n  );\n}\n`;
  const fields = Object.entries(s.properties);
  const required = new Set(s.required ?? []);
  const requiredArgs = fields.map(([k]) => `    ${required.has(k) ? 'required ' : ''}this.${k},`).join('\n');
  const declarations = fields.map(([k, v]) => `  final ${type(v, 'dart', !required.has(k))} ${k};`).join('\n');
  const reads = fields.map(([k, v]) => `        ${k}: ${decode(v, `json[${quote(k)}]`, v.nullable || !required.has(k))},`).join('\n');
  const writes = fields.map(([k, v]) => `    ${required.has(k) ? '' : `if (${k} != null) `}${quote(k)}: ${encode(v, k, v.nullable || !required.has(k))},`).join('\n');
  const nonNull = fields.filter(([, v]) => !v.nullable).map(([k]) => k);
  return `final class ${name} {\n  const ${name}({\n${requiredArgs}\n  });\n\n${declarations}\n\n  factory ${name}.fromJson(Map<String, Object?> json) {\n    try {\n      _checkFields(json, ${quote([...required])}, ${quote(nonNull)}, ${s.additionalProperties === false ? quote(fields.map(([k]) => k)) : 'null'});\n      return ${name}(\n${reads}\n      );\n    } on TypeError catch (error) {\n      throw FormatException('Invalid ${name}: $error');\n    }\n  }\n\n  Map<String, Object?> toJson() => <String, Object?>{\n${writes}\n  };\n}\n`;
}

function tsModel(name, s) {
  if (s.enum) return `export type ${name} = ${s.enum.map(quote).join(' | ')};\n`;
  return `export interface ${name} {\n${Object.entries(s.properties).map(([k, v]) => `  readonly ${k}${(s.required ?? []).includes(k) ? '' : '?'}: ${type(v, 'ts')};`).join('\n')}\n}\n`;
}

const operations = Object.entries(spec.paths).map(([path, { post }]) => {
  const request = schemaName(post.requestBody.content['application/json'].schema);
  const response = schemaName(post.responses['200'].content['application/json'].schema);
  assert.ok(schemas[request] && schemas[response]);
  return { path, request, response };
});
let ts = notice + '\n' + Object.entries(schemas).map(([n, s]) => tsModel(n, s)).join('\n');
ts += '\nexport interface BridgeRequests {\n' + operations.map(({ path, request }) => `  ${quote(path)}: ${request};`).join('\n') + '\n}\n';
ts += '\nexport interface BridgeResponses {\n' + operations.map(({ path, response }) => `  ${quote(path)}: ${response};`).join('\n') + '\n}\n';
ts += `\nexport const BRIDGE_PROTOCOL_VERSION = ${quote(spec.info.version)};\n`;
let dart = notice + '\n' + Object.entries(schemas).map(([n, s]) => dartModel(n, s)).join('\n');
dart += `
void _checkFields(Map<String, Object?> json, List<String> requiredFields,
    List<String> nonNullFields, List<String>? allowedFields) {
  for (final field in requiredFields) {
    if (!json.containsKey(field)) throw FormatException('Missing field: $field');
  }
  for (final field in nonNullFields) {
    if (json.containsKey(field) && json[field] == null) {
      throw FormatException('Null field: $field');
    }
  }
  if (allowedFields != null && json.keys.any((key) => !allowedFields.contains(key))) {
    throw const FormatException('Unknown DTO field');
  }
}
`;

for (const [path, content] of [
  ['src/protocol/generated/bridge-dtos.ts', ts],
  ['packages/flutter-embedded-bridge/lib/src/protocol/generated/bridge_dtos.dart', dart],
]) {
  const target = resolve(root, path);
  if (process.argv.includes('--check')) assert.equal(await readFile(target, 'utf8'), content, `Stale generated file: ${path}`);
  else {
    await mkdir(resolve(target, '..'), { recursive: true });
    await writeFile(target, content);
  }
}
