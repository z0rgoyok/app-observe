import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';

const repositoryRoot = resolve(import.meta.dirname, '..');
const sourcesRoots = [
  resolve(repositoryRoot, 'packages/android-bridge'),
  resolve(repositoryRoot, 'packages/junit'),
];
const ignoredDirectories = new Set(['.gradle', '.kotlin', 'build']);

const files = sourcesRoots.flatMap(collectKotlinFiles).sort();
if (files.length === 0) {
  throw new Error('No Kotlin sources found for linting');
}

const result = spawnSync('ktlint', ['--relative', ...files], {
  cwd: repositoryRoot,
  stdio: 'inherit',
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;

function collectKotlinFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) {
      return ignoredDirectories.has(entry.name)
        ? []
        : collectKotlinFiles(resolve(directory, entry.name));
    }
    return entry.isFile() && (entry.name.endsWith('.kt') || entry.name.endsWith('.kts'))
      ? [resolve(directory, entry.name)]
      : [];
  });
}
