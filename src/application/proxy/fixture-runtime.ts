import { spawn, type ChildProcess } from 'node:child_process';
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { createConnection } from 'node:net';
import { dirname, isAbsolute, relative, resolve } from 'node:path';

export interface FixtureProxyRuntimeOptions {
  readonly scriptPath: string;
  readonly scenarioRoot?: string;
  readonly fixturesRoot: string;
  readonly journalPath: string;
  readonly port: number;
  readonly host?: string;
}

export interface FixtureResponseOverride {
  readonly method: string;
  readonly path: string;
  readonly fixture?: string;
  readonly body?: unknown;
  readonly whenStatus?: number;
  readonly whenFixtureStartsWith?: string;
}

/** Used only when the scenario declares no rule for the requested route. */
export interface FixtureFallbackRule {
  readonly method: string;
  readonly path: string;
  readonly fixture?: string;
  readonly body?: unknown;
  readonly status?: number;
  readonly bodyMode?: 'empty';
}

export class FixtureProxyRuntime {
  private child: ChildProcess | undefined;
  private readonly options: FixtureProxyRuntimeOptions;

  constructor(options: FixtureProxyRuntimeOptions) {
    validatePort(options.port);
    this.options = options;
  }

  async enableScenario(scenarioPath: string, externalNetwork: string,
    fallbackRules: readonly FixtureFallbackRule[] = []): Promise<void> {
    if (externalNetwork !== 'forbidden') {
      throw new Error(`unsupported externalNetwork policy: ${externalNetwork}`);
    }
    await this.disableScenario();
    const absoluteScenario = this.resolveInsideRoot(scenarioPath, 'scenario');
    await mkdir(dirname(this.options.journalPath), { recursive: true });
    await writeFile(this.options.journalPath, '', 'utf8');
    await this.overrideFixtures([]);
    const fallbacksPath = `${this.options.journalPath}.fallbacks.json`;
    const normalized = fallbackRules.map((rule) => rule.fixture === undefined ? rule : {
      ...rule,
      fixture: relative(this.options.fixturesRoot, this.resolveInsideRoot(rule.fixture, 'fixture')),
    });
    await writeFile(fallbacksPath, `${JSON.stringify({ rules: normalized })}\n`, 'utf8');
    const child = spawn('mitmdump', [
      '--listen-host', this.options.host ?? '127.0.0.1',
      '--listen-port', String(this.options.port),
      '--scripts', this.options.scriptPath,
    ], {
      cwd: this.options.fixturesRoot,
      stdio: 'ignore',
      env: {
        ...process.env,
        APP_OBSERVE_SCENARIO_PATH: absoluteScenario,
        APP_OBSERVE_FIXTURES_DIR: this.options.fixturesRoot,
        APP_OBSERVE_JOURNAL_PATH: this.options.journalPath,
        APP_OBSERVE_FIXTURE_OVERRIDES_PATH: this.overridesPath,
        APP_OBSERVE_FIXTURE_FALLBACKS_PATH: fallbacksPath,
      },
    });
    this.child = child;
    try {
      await waitForPort(this.options.port, child);
    } catch (error) {
      await this.disableScenario();
      throw error;
    }
  }

  async clearJournal(): Promise<void> {
    await mkdir(dirname(this.options.journalPath), { recursive: true });
    await writeFile(this.options.journalPath, '', 'utf8');
  }

  async overrideFixtures(overrides: readonly FixtureResponseOverride[]): Promise<void> {
    const normalized = overrides.map((override) => {
      const hasFixture = typeof override.fixture === 'string';
      const hasBody = Object.hasOwn(override, 'body') && override.body !== undefined;
      if (hasFixture === hasBody) throw new TypeError('Response override requires exactly one fixture or JSON body');
      return hasFixture ? {
        ...override,
        fixture: relative(this.options.fixturesRoot, this.resolveInsideRoot(override.fixture, 'fixture')),
      } : override;
    });
    const temporary = `${this.overridesPath}.tmp`;
    await writeFile(temporary, `${JSON.stringify({ overrides: normalized })}\n`, 'utf8');
    await rename(temporary, this.overridesPath);
  }

  private get overridesPath(): string { return `${this.options.journalPath}.overrides.json`; }

  async disableScenario(): Promise<void> {
    const child = this.child;
    this.child = undefined;
    if (child === undefined || child.exitCode !== null) return;
    child.kill('SIGTERM');
    await waitForExit(child, 5_000);
  }

  async journalSequence(): Promise<number> {
    try {
      const text = await readFile(this.options.journalPath, 'utf8');
      const lines = text.split('\n').filter((line) => line.trim().length > 0);
      const last = lines.at(-1);
      if (last === undefined) return 0;
      return Number((JSON.parse(last) as { readonly sequence?: unknown }).sequence ?? 0);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 0;
      throw error;
    }
  }

  private resolveInsideRoot(path: string, label: string): string {
    const root = resolve(label === 'scenario'
      ? this.options.scenarioRoot ?? this.options.fixturesRoot
      : this.options.fixturesRoot);
    const absolute = isAbsolute(path) ? resolve(path) : resolve(root, path);
    const relativePath = relative(root, absolute);
    if (relativePath.startsWith('..') || isAbsolute(relativePath)) {
      throw new Error(`${label} path escapes fixture root: ${path}`);
    }
    return absolute;
  }
}

async function waitForPort(port: number, child: ChildProcess): Promise<void> {
  const deadline = Date.now() + 10_000;
  for (;;) {
    if (child.exitCode !== null) throw new Error(`fixture proxy exited with ${String(child.exitCode)}`);
    if (Date.now() >= deadline) throw new Error(`fixture proxy did not listen on port ${String(port)}`);
    try {
      await new Promise<void>((resolvePromise, reject) => {
        const socket = createConnection({ host: '127.0.0.1', port }, () => {
          socket.end();
          resolvePromise();
        });
        socket.once('error', reject);
      });
      return;
    } catch {
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 100));
    }
  }
}

async function waitForExit(child: ChildProcess, timeoutMs: number): Promise<void> {
  if (child.exitCode !== null) return;
  await Promise.race([
    new Promise<void>((resolvePromise) => child.once('exit', () => { resolvePromise(); })),
    new Promise<void>((resolvePromise) => setTimeout(resolvePromise, timeoutMs)),
  ]);
  child.kill('SIGKILL');
}

function validatePort(value: number): void {
  if (!Number.isInteger(value) || value < 1 || value > 65_535) {
    throw new TypeError('fixture proxy port is invalid');
  }
}
