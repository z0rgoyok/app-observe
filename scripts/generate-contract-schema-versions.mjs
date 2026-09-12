import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const manifestPath = resolve(repositoryRoot, 'contracts/manifest.json');
const flutterBridgeContractPath = resolve(repositoryRoot, 'packages/flutter-embedded-bridge/lib/src/protocol/generated/app_embedded_bridge_contract.generated.dart');
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
const spec = JSON.parse(await readFile(resolve(repositoryRoot, 'contracts/bridge.openapi.json'), 'utf8'));
const schemas = spec.components.schemas;
const appEmbeddedBridgeContract = manifest.contracts.appEmbeddedBridgeTiming;
assert.ok(appEmbeddedBridgeContract && typeof appEmbeddedBridgeContract === 'object');
assert.equal(typeof spec.info.version, 'string');
assert.ok(spec.info.version.length > 0);
const appEmbeddedBridgePayloadFields = [
  'maximumSerializedScreenModelBytes',
  'maximumSerializedResponseBytes',
  'maximumScreenModelNodes',
  'maximumScreenModelDepth',
  'maximumChildrenPerNode',
  'maximumTextSpansPerNode',
  'maximumTotalTextSpans',
  'maximumStateEntriesPerNode',
  'maximumTotalStateEntries',
  'maximumStringCodeUnits',
  'maximumStringUtf8Bytes',
  'maximumTotalStringUtf8Bytes',
  'maximumJsonValues',
  'maximumJsonContainerEntries',
  'jsonFramingDepthPerScreenNode',
  'jsonFramingDepthOverhead',
];
const appEmbeddedBridgePayloadPolicy = appEmbeddedBridgeContract.payloadPolicy;
assert.ok(appEmbeddedBridgePayloadPolicy && typeof appEmbeddedBridgePayloadPolicy === 'object');
assert.deepEqual(Object.keys(appEmbeddedBridgePayloadPolicy), appEmbeddedBridgePayloadFields);
for (const field of appEmbeddedBridgePayloadFields) {
  assert.ok(Number.isSafeInteger(appEmbeddedBridgePayloadPolicy[field])
    && appEmbeddedBridgePayloadPolicy[field] > 0,
  `contracts.appEmbeddedBridgeTiming.payloadPolicy.${field} must be a positive integer`);
}
const appEmbeddedBridgePayloadReasonFields = [
  'screenModelNodeCount',
  'screenModelDepth',
  'screenModelChildrenPerNode',
  'screenModelTextSpansPerNode',
  'screenModelTotalTextSpans',
  'screenModelStateEntriesPerNode',
  'screenModelTotalStateEntries',
  'matchedScreenNodeCount',
  'matchedScreenNodeStateEntries',
  'matchedScreenNodeTotalStateEntries',
  'serializedScreenModelBytes',
  'screenModelBuildNodeCount',
  'responseJsonValueCount',
  'responseJsonDepth',
  'responseJsonObjectEntries',
  'responseJsonArrayEntries',
  'responseJsonValueType',
  'payloadTotalStringUtf8Bytes',
  'payloadStringCodeUnits',
  'payloadStringUtf8Bytes',
  'serializedResponseBytes',
];
const appEmbeddedBridgePayloadReasonCodes = appEmbeddedBridgeContract.payloadPolicyReasonCodes;
assert.ok(appEmbeddedBridgePayloadReasonCodes && typeof appEmbeddedBridgePayloadReasonCodes === 'object');
assert.deepEqual(Object.keys(appEmbeddedBridgePayloadReasonCodes), appEmbeddedBridgePayloadReasonFields);
for (const field of appEmbeddedBridgePayloadReasonFields) {
  assert.match(
    appEmbeddedBridgePayloadReasonCodes[field],
    /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/,
    `contracts.appEmbeddedBridgeTiming.payloadPolicyReasonCodes.${field} must be a wire code`,
  );
}
assert.equal(
  new Set(Object.values(appEmbeddedBridgePayloadReasonCodes)).size,
  appEmbeddedBridgePayloadReasonFields.length,
  'app embedded bridge payload policy reason codes must be unique',
);
const appEmbeddedBridgeWireShapes = Object.fromEntries(Object.values(schemas)
  .filter((schema) => schema['x-dart-wire-shape'])
  .map((schema) => [schema['x-dart-wire-shape'], {
    requiredFields: schema.required,
    optionalFields: Object.keys(schema.properties).filter((field) => !schema.required.includes(field)),
  }]));
assert.ok(appEmbeddedBridgeWireShapes && typeof appEmbeddedBridgeWireShapes === 'object');
for (const [shapeName, shape] of Object.entries(appEmbeddedBridgeWireShapes)) {
  assert.match(shapeName, /^[a-z][A-Za-z0-9]*$/,
    `contracts.appEmbeddedBridgeTiming.wireShapes.${shapeName} must use a stable name`);
  assert.ok(shape && typeof shape === 'object');
  assert.deepEqual(Object.keys(shape), ['requiredFields', 'optionalFields']);
  assertWireFields(shape.requiredFields, `${shapeName}.requiredFields`, false);
  assertWireFields(shape.optionalFields, `${shapeName}.optionalFields`, true);
  const fields = [...shape.requiredFields, ...shape.optionalFields];
  assert.equal(new Set(fields).size, fields.length, `${shapeName} fields must be unique`);
}
const appEmbeddedBridgeRequestWireShapes = Object.fromEntries(Object.entries(spec.paths)
  .filter(([path]) => path.startsWith('/runtime-network/'))
  .map(([path, operation]) => {
    const name = operation.post.requestBody.content['application/json'].schema.$ref.split('/').at(-1);
    return [path, schemas[name]['x-dart-wire-shape']];
  }));
assert.ok(appEmbeddedBridgeRequestWireShapes
  && typeof appEmbeddedBridgeRequestWireShapes === 'object');
for (const [path, shapeName] of Object.entries(appEmbeddedBridgeRequestWireShapes)) {
  assert.match(path, /^\/runtime-network\/[a-z][a-z-]*$/,
    `contracts.appEmbeddedBridgeTiming.requestWireShapes.${path} must be a bridge path`);
  assert.ok(Object.hasOwn(appEmbeddedBridgeWireShapes, shapeName),
    `contracts.appEmbeddedBridgeTiming.requestWireShapes.${path} names an unknown shape`);
}
const generatedNotice = '// Generated from contracts/manifest.json and contracts/bridge.openapi.json by scripts/generate-contract-schema-versions.mjs.\n';
const flutterBridgeContract = `${generatedNotice}abstract final class AppEmbeddedBridgeContract {
  static const protocolVersion = ${JSON.stringify(spec.info.version)};
${appEmbeddedBridgePayloadFields.map((field) => `  static const ${field} = ${appEmbeddedBridgePayloadPolicy[field]};`).join('\n')}
  static const maximumJsonDepth =
      maximumScreenModelDepth * jsonFramingDepthPerScreenNode +
          jsonFramingDepthOverhead;
}

abstract final class AppEmbeddedBridgePayloadPolicyReason {
${appEmbeddedBridgePayloadReasonFields.map((field) => dartStringConstant(field, appEmbeddedBridgePayloadReasonCodes[field])).join('\n')}
  static const values = <String>{
${appEmbeddedBridgePayloadReasonFields.map((field) => `    ${field},`).join('\n')}
  };
}

final class AppEmbeddedBridgeWireShape {
  const AppEmbeddedBridgeWireShape({
    required this.requiredFields,
    required this.optionalFields,
  });

  final Set<String> requiredFields;
  final Set<String> optionalFields;

  bool accepts(Iterable<String> fields) {
    final actual = fields.toSet();
    return requiredFields.every(actual.contains) &&
        actual.every((field) =>
            requiredFields.contains(field) || optionalFields.contains(field));
  }
}

abstract final class AppEmbeddedBridgeWireShapes {
${Object.entries(appEmbeddedBridgeWireShapes).map(([name, shape]) => `  static const ${name} = AppEmbeddedBridgeWireShape(\n${dartShapeField('requiredFields', shape.requiredFields)}\n${dartShapeField('optionalFields', shape.optionalFields)}\n  );`).join('\n')}
  static const requestsByPath = <String, AppEmbeddedBridgeWireShape>{
${Object.entries(appEmbeddedBridgeRequestWireShapes).map(([path, name]) => `    ${JSON.stringify(path)}: ${name},`).join('\n')}
  };
}
`;
if (process.argv.includes('--check')) {
  assert.equal(await readFile(flutterBridgeContractPath, 'utf8'), flutterBridgeContract);
} else {
  await writeFile(flutterBridgeContractPath, flutterBridgeContract);
}
function dartStringConstant(name, value) {
  const declaration = `  static const ${name} = ${JSON.stringify(value)};`;
  return declaration.length <= 80
    ? declaration
    : `  static const ${name} =\n      ${JSON.stringify(value)};`;
}

function dartShapeField(name, values) {
  const entries = values.map((value) => JSON.stringify(value));
  const inline = `    ${name}: <String>{${entries.join(', ')}},`;
  if (inline.length <= 80) return inline;
  return `    ${name}: <String>{\n${entries.map((entry, index) => (
    `      ${entry}${index === entries.length - 1 ? '' : ','}`
  )).join('\n')}\n    },`;
}

function assertWireFields(value, path, allowEmpty) {
  assert.ok(Array.isArray(value) && (allowEmpty || value.length > 0),
    `contracts.appEmbeddedBridgeTiming.wireShapes.${path} must be an array`);
  for (const field of value) {
    assert.match(field, /^[a-z][A-Za-z0-9]*$/,
      `contracts.appEmbeddedBridgeTiming.wireShapes.${path} contains an invalid field`);
  }
}
