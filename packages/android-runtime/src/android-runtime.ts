import { Deadline, TimeoutError, sleep } from '@app-observe/core';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import type { CommandRequest, CommandResult, CommandRunner } from './process.js';

export interface AndroidRuntimeOptions {
  readonly runner: CommandRunner;
  readonly adbPath?: string;
  readonly serial?: string;
  readonly commandTimeoutMs?: number;
  readonly pollMs?: number;
}

export interface AndroidAppTarget {
  readonly packageName: string;
  readonly activity: string;
}

export interface AndroidCleanupFailure {
  readonly operation: string;
  readonly error: unknown;
}

export interface AndroidCleanupReport {
  readonly failures: readonly AndroidCleanupFailure[];
}

export class AndroidRuntimeError extends Error {
  constructor(
    readonly code: string,
    message: string,
    override readonly cause?: unknown,
  ) {
    super(message);
    this.name = 'AndroidRuntimeError';
  }
}

export class AndroidDeviceRuntime {
  private readonly runner: CommandRunner;
  private readonly adbPath: string;
  private readonly serial?: string | undefined;
  private readonly commandTimeoutMs: number;
  private readonly pollMs: number;
  private readonly forwardedPorts = new Set<number>();

  constructor(options: AndroidRuntimeOptions) {
    this.runner = options.runner;
    this.adbPath = options.adbPath ?? 'adb';
    this.serial = options.serial;
    this.commandTimeoutMs = positiveInteger(options.commandTimeoutMs ?? 30_000, 'commandTimeoutMs');
    this.pollMs = positiveInteger(options.pollMs ?? 200, 'pollMs');
  }

  async ensureDeviceReady(timeoutMs = 30_000, signal?: AbortSignal): Promise<void> {
    const deadline = new Deadline({ timeoutMs, signal });
    const state = await this.adb(['get-state'], deadline.remainingMs(), signal);
    assertExitZero(state, 'adb get-state');
    if (state.stdout.trim() !== 'device') {
      throw new AndroidRuntimeError(
        'device-not-ready',
        `adb get-state returned '${state.stdout.trim()}'`,
      );
    }
    for (;;) {
      deadline.throwIfExpired('Android device readiness');
      const result = await this.adb(
        ['shell', 'getprop', 'sys.boot_completed'],
        deadline.remainingMs(),
        signal,
      );
      if (result.exitCode === 0 && result.stdout.trim() === '1') return;
      await sleep(Math.min(this.pollMs, Math.max(1, deadline.remainingMs())), signal);
    }
  }

  async installApk(apkPath: string, timeoutMs = this.commandTimeoutMs, target?: AndroidAppTarget): Promise<void> {
    if (apkPath.trim().length === 0) throw new TypeError('apkPath must not be empty');
    if (target !== undefined) {
      validateTarget(target);
      const installed = await this.adb(['shell', 'pm', 'path', target.packageName], timeoutMs);
      const base = installed.stdout.split('\n').map((line) => line.replace(/^package:/u, '').trim())
        .find((path) => path.endsWith('/base.apk'));
      if (installed.exitCode === 0 && base !== undefined) {
        const deviceHash = await this.adb(['shell', 'sha256sum', base], timeoutMs);
        if (deviceHash.exitCode === 0 && deviceHash.stdout.trim().split(/\s/u)[0] === await fileSha256(apkPath)) return;
      }
    }
    const result = await this.adb(['install', '-r', '-g', apkPath], timeoutMs);
    assertExitZero(result, 'adb install');
  }

  async clearData(packageName: string, timeoutMs = this.commandTimeoutMs): Promise<void> {
    const result = await this.adb(['shell', 'pm', 'clear', safePackage(packageName)], timeoutMs);
    assertExitZero(result, 'adb pm clear');
    if (result.stdout.trim().toLowerCase() !== 'success') {
      throw new AndroidRuntimeError(
        'clear-data-failed',
        `adb pm clear did not report success: ${result.stdout.trim()}`,
      );
    }
  }

  async forceStop(packageName: string, timeoutMs = this.commandTimeoutMs): Promise<void> {
    const result = await this.adb(['shell', 'am', 'force-stop', safePackage(packageName)], timeoutMs);
    assertExitZero(result, 'adb am force-stop');
  }

  async launch(
    target: AndroidAppTarget,
    timeoutMs = this.commandTimeoutMs,
    signal?: AbortSignal,
  ): Promise<void> {
    validateTarget(target);
    const component = `${target.packageName}/${target.activity}`;
    const result = await this.adb(['shell', 'am', 'start', '-W', '-n', component], timeoutMs, signal);
    assertExitZero(result, 'adb am start');
    if (!result.stdout.includes('Status: ok')) {
      throw new AndroidRuntimeError(
        'launch-not-confirmed',
        `adb am start did not confirm launch: ${result.stdout.trim()}`,
      );
    }
  }

  async forward(localPort: number, remotePort = localPort, timeoutMs = this.commandTimeoutMs): Promise<void> {
    validatePort(localPort, 'localPort');
    validatePort(remotePort, 'remotePort');
    const result = await this.adb(
      ['forward', `tcp:${localPort}`, `tcp:${remotePort}`],
      timeoutMs,
    );
    assertExitZero(result, 'adb forward');
    this.forwardedPorts.add(localPort);
  }

  async removeForward(localPort: number, timeoutMs = this.commandTimeoutMs): Promise<void> {
    validatePort(localPort, 'localPort');
    const result = await this.adb(['forward', '--remove', `tcp:${localPort}`], timeoutMs);
    assertExitZero(result, 'adb forward --remove');
    this.forwardedPorts.delete(localPort);
  }

  async waitForProcess(
    target: AndroidAppTarget,
    options: { timeoutMs?: number; signal?: AbortSignal } = {},
  ): Promise<string> {
    validateTarget(target);
    const deadline = new Deadline({ timeoutMs: options.timeoutMs ?? 30_000, signal: options.signal });
    for (;;) {
      deadline.throwIfExpired(`wait for ${target.packageName}`);
      const result = await this.adb(
        ['shell', 'pidof', target.packageName],
        deadline.remainingMs(),
        options.signal,
      );
      const pid = result.stdout.trim().split(/\s+/u)[0];
      if (result.exitCode === 0 && pid !== undefined && pid.length > 0) return pid;
      await sleep(Math.min(this.pollMs, Math.max(1, deadline.remainingMs())), options.signal);
    }
  }

  async grantPermission(
    packageName: string,
    permission: string,
    timeoutMs = this.commandTimeoutMs,
  ): Promise<void> {
    if (permission.trim().length === 0) throw new TypeError('permission must not be empty');
    const result = await this.adb(
      ['shell', 'pm', 'grant', safePackage(packageName), permission],
      timeoutMs,
    );
    assertExitZero(result, 'adb pm grant');
  }

  async setHttpProxy(
    host: string,
    port: number,
    timeoutMs = this.commandTimeoutMs,
  ): Promise<void> {
    if (!/^[A-Za-z0-9.-]{1,253}$/u.test(host)) throw new TypeError('proxy host is invalid');
    validatePort(port, 'proxyPort');
    const result = await this.adb(
      ['shell', 'settings', 'put', 'global', 'http_proxy', `${host}:${port}`],
      timeoutMs,
    );
    assertExitZero(result, 'adb settings put global http_proxy');
  }

  async clearHttpProxy(timeoutMs = this.commandTimeoutMs): Promise<void> {
    const result = await this.adb(
      ['shell', 'settings', 'put', 'global', 'http_proxy', ':0'],
      timeoutMs,
    );
    assertExitZero(result, 'adb settings put global http_proxy :0');
  }

  async putGlobalSetting(
    name: string,
    value: string,
    timeoutMs = this.commandTimeoutMs,
  ): Promise<void> {
    if (!/^[A-Za-z][A-Za-z0-9_.]{0,127}$/u.test(name)) {
      throw new TypeError('global setting name is invalid');
    }
    if (!/^[A-Za-z0-9_.:+-]{1,256}$/u.test(value)) {
      throw new TypeError('global setting value is invalid');
    }
    const result = await this.adb(
      ['shell', 'settings', 'put', 'global', name, value],
      timeoutMs,
    );
    assertExitZero(result, `adb settings put global ${name}`);
  }

  async setAnimationsEnabled(enabled: boolean, timeoutMs = this.commandTimeoutMs): Promise<void> {
    const value = enabled ? '1' : '0';
    for (const name of [
      'window_animation_scale',
      'transition_animation_scale',
      'animator_duration_scale',
    ]) {
      await this.putGlobalSetting(name, value, timeoutMs);
    }
  }

  async cleanup(target?: AndroidAppTarget): Promise<AndroidCleanupReport> {
    const failures: AndroidCleanupFailure[] = [];
    for (const port of [...this.forwardedPorts].reverse()) {
      try {
        await this.removeForward(port);
      } catch (error) {
        failures.push({ operation: `remove-forward:${port}`, error });
      }
    }
    if (target !== undefined) {
      try {
        await this.forceStop(target.packageName);
      } catch (error) {
        failures.push({ operation: 'force-stop', error });
      }
    }
    return { failures };
  }

  private async adb(
    args: readonly string[],
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<CommandResult> {
    const serialArgs = this.serial === undefined ? [] : ['-s', this.serial];
    const request: CommandRequest = {
      executable: this.adbPath,
      args: [...serialArgs, ...args],
      timeoutMs,
      signal,
    };
    return this.runner.run(request);
  }
}

async function fileSha256(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) {
    if (!Buffer.isBuffer(chunk)) throw new TypeError('APK stream returned non-binary data');
    hash.update(chunk);
  }
  return hash.digest('hex');
}

function assertExitZero(result: CommandResult, operation: string): void {
  if (result.exitCode === 0) return;
  throw new AndroidRuntimeError(
    'command-failed',
    `${operation} exited with ${result.exitCode}: ${result.stderr.trim()}`,
  );
}

function validateTarget(target: AndroidAppTarget): void {
  safePackage(target.packageName);
  if (!/^[A-Za-z0-9_.$]+$/u.test(target.activity)) {
    throw new TypeError('activity is invalid');
  }
}

function safePackage(value: string): string {
  if (!/^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)+$/u.test(value)) {
    throw new TypeError('packageName is invalid');
  }
  return value;
}

function validatePort(value: number, name: string): void {
  if (!Number.isInteger(value) || value < 1 || value > 65_535) {
    throw new TypeError(`${name} is invalid`);
  }
}

function positiveInteger(value: number, name: string): number {
  if (!Number.isInteger(value) || value < 1) throw new TypeError(`${name} must be positive`);
  return value;
}

export { TimeoutError };
