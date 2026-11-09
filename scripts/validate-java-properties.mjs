import { readFileSync, readdirSync } from 'node:fs';
import { relative, resolve } from 'node:path';

const repositoryRoot = resolve(import.meta.dirname, '..');
const sourcesRoot = resolve(repositoryRoot, 'packages/android-bridge');
const ignoredDirectories = new Set(['.gradle', '.kotlin', 'build']);
const violations = [];

for (const path of collectPropertiesFiles(sourcesRoot)) {
  const relativePath = relative(repositoryRoot, path);
  const keys = new Set();
  const logicalLines = joinContinuations(readFileSync(path, 'utf8'), relativePath);
  for (const [index, line] of logicalLines.entries()) {
    const trimmed = line.trimStart();
    if (trimmed.length === 0 || trimmed.startsWith('#') || trimmed.startsWith('!')) {
      continue;
    }
    const separator = findSeparator(trimmed);
    const key = (separator === -1 ? trimmed : trimmed.slice(0, separator)).trim();
    if (key.length === 0) {
      violations.push(`${relativePath}:${index + 1}: empty property key`);
      continue;
    }
    if (keys.has(key)) {
      violations.push(`${relativePath}:${index + 1}: duplicate property key '${key}'`);
    }
    keys.add(key);
  }
}

if (violations.length > 0) {
  throw new Error(`Invalid Java properties files:\n${violations.join('\n')}`);
}
console.log('Java properties files are valid');

function collectPropertiesFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) {
      return ignoredDirectories.has(entry.name)
        ? []
        : collectPropertiesFiles(resolve(directory, entry.name));
    }
    return entry.isFile() && entry.name.endsWith('.properties')
      ? [resolve(directory, entry.name)]
      : [];
  });
}

function joinContinuations(content, relativePath) {
  const result = [];
  let pending = '';
  for (const line of content.split(/\r?\n/u)) {
    pending += line;
    const trailingBackslashes = pending.match(/\\+$/u)?.[0].length ?? 0;
    if (trailingBackslashes % 2 === 1) {
      pending = `${pending.slice(0, -1)} `;
      continue;
    }
    result.push(pending);
    pending = '';
  }
  if (pending.length > 0) {
    throw new Error(`${relativePath}: unterminated property continuation`);
  }
  return result;
}

function findSeparator(line) {
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if ((character === '=' || character === ':') && !isEscaped(line, index)) {
      return index;
    }
  }
  return line.search(/\s/u);
}

function isEscaped(line, index) {
  let slashCount = 0;
  for (let cursor = index - 1; cursor >= 0 && line[cursor] === '\\'; cursor -= 1) {
    slashCount += 1;
  }
  return slashCount % 2 === 1;
}
