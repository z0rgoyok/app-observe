import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { extname, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

interface RouteGroup {
  readonly owner: string;
  readonly routes: readonly string[];
}

interface PendingExtension {
  readonly path: string;
  readonly sourceRepository: string;
  readonly sourceContract: string;
  readonly targetStage: number;
  readonly reason: string;
}

interface Adapter {
  readonly id: string;
  readonly status: 'current' | 'migration-source';
  readonly protocolVersion: string;
  readonly packageManifest?: string;
  readonly sourceRepository?: string;
}

interface PackageEntry {
  readonly name: string;
  readonly kind: 'npm' | 'pub';
  readonly status: 'current';
  readonly manifest: string;
}

interface CompatibilityManifest {
  readonly schemaVersion: number;
  readonly protocol: {
    readonly version: string;
    readonly contractPath: string;
    readonly changePolicy: string;
  };
  readonly routeGroups: Readonly<Record<string, RouteGroup>>;
  readonly pendingExtensions: readonly PendingExtension[];
  readonly adapters: readonly Adapter[];
  readonly packages: readonly PackageEntry[];
}

interface OpenApiContract {
  readonly info: { readonly version: string };
  readonly paths: Readonly<Record<string, unknown>>;
}

interface PackageManifest {
  readonly scripts?: Readonly<Record<string, string>>;
  readonly devDependencies?: Readonly<Record<string, string>>;
  readonly version?: string;
}

const repositoryRoot = resolve(import.meta.dirname, '..');
const requiredPackageDirectories = [
  'packages/core',
  'packages/bridge-client',
  'packages/android-bridge',
  'packages/android-runtime',
  'packages/proxy-client',
  'packages/vitest',
  'packages/flutter-embedded-bridge',
] as const;
const compatibility = readJson('contracts/compatibility.json') as CompatibilityManifest;
const contract = readJson(compatibility.protocol.contractPath) as OpenApiContract;
const canonicalRoutes = Object.values(compatibility.routeGroups).flatMap(
  (group) => group.routes,
);

describe('канонический контракт bridge', () => {
  it('покрывает каждый маршрут OpenAPI ровно одной группой', () => {
    expect(new Set(canonicalRoutes).size, 'маршруты не должны повторяться').toBe(
      canonicalRoutes.length,
    );
    expect([...canonicalRoutes].sort()).toEqual(Object.keys(contract.paths).sort());
    for (const group of Object.values(compatibility.routeGroups)) {
      expect(group.owner.length, 'владелец группы обязателен').toBeGreaterThan(0);
      expect(group.routes.length, 'группа не должна быть пустой').toBeGreaterThan(0);
    }
  });

  it('не смешивает текущий контракт с отложенными расширениями', () => {
    for (const extension of compatibility.pendingExtensions) {
      expect(canonicalRoutes).not.toContain(extension.path);
      expect(extension.targetStage).toBeGreaterThan(1);
      expect(extension.sourceRepository.length).toBeGreaterThan(0);
      expect(extension.sourceContract.length).toBeGreaterThan(0);
      expect(extension.reason.length).toBeGreaterThan(0);
    }
  });

  it('держит версию протокола одинаковой в контракте и сгенерированных DTO', () => {
    expect(contract.info.version).toBe(compatibility.protocol.version);
    expect(readText('src/protocol/generated/bridge-dtos.ts')).toContain(
      `export const BRIDGE_PROTOCOL_VERSION = ${JSON.stringify(compatibility.protocol.version)};`,
    );
    expect(
      readText(
        'packages/flutter-embedded-bridge/lib/src/protocol/generated/app_embedded_bridge_contract.generated.dart',
      ),
    ).toContain(
      `static const protocolVersion = ${JSON.stringify(compatibility.protocol.version)};`,
    );
  });

  it('фиксирует текущую версию каждого пакета в его манифесте', () => {
    for (const entry of compatibility.packages) {
      const manifest = readText(entry.manifest);
      if (entry.kind === 'npm') {
        expect((readJson(entry.manifest) as PackageManifest).version, entry.name).toBeDefined();
      } else {
        expect(manifest, entry.name).toMatch(/^version:\s*\S+$/m);
      }
    }
  });

  it('содержит пакеты целевой структуры и их документацию', () => {
    for (const directory of requiredPackageDirectories) {
      expect(existsSync(resolve(repositoryRoot, directory, 'README.md')), directory).toBe(true);
    }
  });
});

describe('инженерные границы репозитория', () => {

  it('не ведёт FILE_MAP.md', () => {
    expect(findFileMaps(repositoryRoot)).toEqual([]);
  });

  it('подключает Vite, Vitest и architecture gate к quality', () => {
    const rootManifest = readJson('package.json') as PackageManifest;
    expect(rootManifest.devDependencies?.['vite']).toMatch(/^\d+\.\d+\.\d+$/);
    expect(rootManifest.devDependencies?.['vitest']).toMatch(/^\d+\.\d+\.\d+$/);
    expect(rootManifest.scripts?.['quality']).toContain('test:architecture');
    expect(rootManifest.scripts?.['test:architecture']).toContain('vitest run');
  });

  it('линтит каждый текстовый тип файлов и объединяет проверки', () => {
    const rootManifest = readJson('package.json') as PackageManifest;
    expect(rootManifest.scripts?.['lint']).toContain('lint:eslint');
    expect(rootManifest.scripts?.['lint']).toContain('lint:markdown');
    expect(rootManifest.scripts?.['lint']).toContain('lint:html');
    expect(rootManifest.scripts?.['lint']).toContain('lint:python');
    expect(rootManifest.scripts?.['lint:flutter']).toContain('flutter analyze');
    expect(rootManifest.scripts?.['lint:all']).toContain('lint:flutter');

    const eslintConfig = readText('eslint.config.js');
    expect(eslintConfig).toContain('**/*.{js,mjs,cjs}');
    expect(eslintConfig).toContain("jsonc.configs['flat/recommended-with-json']");
    expect(eslintConfig).toContain("yml.configs['flat/recommended']");
    expect(readText('.markdownlint-cli2.jsonc')).toContain('**/*.md');

    const lintedExtensions = new Set([
      '.cjs',
      '.dart',
      '.html',
      '.js',
      '.json',
      '.jsonc',
      '.md',
      '.mjs',
      '.py',
      '.ts',
      '.yaml',
      '.yml',
    ]);
    const uncovered = findTextFiles(repositoryRoot)
      .map((path) => extname(path))
      .filter((extension) => extension.length > 0 && !lintedExtensions.has(extension));
    expect([...new Set(uncovered)].sort()).toEqual([]);
  });

  it('закрепляет адаптеры за текущей версией контракта', () => {
    for (const adapter of compatibility.adapters) {
      expect(adapter.id.length).toBeGreaterThan(0);
      if (adapter.status === 'current') {
        expect(adapter.protocolVersion).toBe(compatibility.protocol.version);
        expect(adapter.packageManifest, adapter.id).toBeDefined();
        expect(existsSync(resolve(repositoryRoot, adapter.packageManifest ?? ''))).toBe(true);
      }
    }
  });
});

function readJson(relativePath: string): unknown {
  return JSON.parse(readText(relativePath)) as unknown;
}

function readText(relativePath: string): string {
  return readFileSync(resolve(repositoryRoot, relativePath), 'utf8');
}

function findFileMaps(directory: string): readonly string[] {
  const ignoredDirectories = new Set(['.git', 'node_modules', 'dist', '.artifacts']);
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) {
      return ignoredDirectories.has(entry.name)
        ? []
        : findFileMaps(resolve(directory, entry.name));
    }
    return entry.isFile() && entry.name === 'FILE_MAP.md'
      ? [relative(repositoryRoot, resolve(directory, entry.name))]
      : [];
  });
}

function findTextFiles(directory: string): readonly string[] {
  const ignoredDirectories = new Set([
    '.artifacts',
    '.dart_tool',
    '.git',
    '.ruff_cache',
    'build',
    'coverage',
    'dist',
    'node_modules',
  ]);
  const ignoredFiles = new Set(['package-lock.json', 'pubspec.lock', 'requirements-dev.txt']);
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) {
      return ignoredDirectories.has(entry.name)
        ? []
        : findTextFiles(resolve(directory, entry.name));
    }
    return entry.isFile() && !ignoredFiles.has(entry.name)
      ? [resolve(directory, entry.name)]
      : [];
  });
}
