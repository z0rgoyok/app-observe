import { readFile } from 'node:fs/promises';
import Ajv from 'ajv';

export const spec = JSON.parse(await readFile(new URL('../../contracts/bridge.openapi.json', import.meta.url), 'utf8'));

function jsonSchema(value) {
  if (Array.isArray(value)) return value.map(jsonSchema);
  if (value === null || typeof value !== 'object') return value;
  const { nullable, ...rest } = value;
  const converted = Object.fromEntries(Object.entries(rest).map(([key, item]) => [
    key, key === '$ref' ? item.replace('#/components/schemas/', '#/$defs/') : jsonSchema(item),
  ]));
  return nullable ? { anyOf: [converted, { type: 'null' }] } : converted;
}

const ajv = new Ajv({ strict: false, allErrors: true });
const definitions = jsonSchema(spec.components.schemas);
export function validator(name) {
  return ajv.compile({ $defs: definitions, $ref: `#/$defs/${name}` });
}
export function operationValidator(path, direction = 'response') {
  const operation = spec.paths[path].post;
  const body = direction === 'request' ? operation.requestBody : operation.responses['200'];
  return validator(body.content['application/json'].schema.$ref.split('/').at(-1));
}
