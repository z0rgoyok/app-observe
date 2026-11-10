import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  AndroidDeviceRuntime,
  AndroidRuntimeError,
  type CommandRequest,
  type CommandResult,
  type CommandRunner,
} from '@app-observe/android-runtime';

const TARGET = { packageName: 'com.example.app', activity: '.MainActivity' };

describe('AndroidDeviceRuntime', () => {
  it('проходит подготовку, установку, запуск, readiness и cleanup', async () => {
    const runner = new FakeRunner((request) => {
      const command = request.args.join(' ');
      if (command.includes('get-state')) return result('device');
      if (command.includes('getprop sys.boot_completed')) return result('1');
      if (command.includes('install -r -g')) return result('Success');
      if (command.includes('pm clear')) return result('Success');
      if (command.includes('am force-stop')) return result('');
      if (command.includes('am start -W')) return result('Status: ok');
      if (command.includes('pidof')) return result('4242');
      if (command.includes('shell settings put global')) return result('');
      if (command.includes('forward --remove')) return result('');
      if (command.includes('forward tcp:')) return result('');
      throw new Error(`unexpected command: ${command}`);
    });
    const runtime = new AndroidDeviceRuntime({
      runner,
      serial: 'emulator-5554',
      pollMs: 1,
    });

    await runtime.ensureDeviceReady(500);
    await runtime.installApk('/tmp/app.apk');
    await runtime.clearData(TARGET.packageName);
    await runtime.forceStop(TARGET.packageName);
    await runtime.launch(TARGET, 500);
    expect(await runtime.waitForProcess(TARGET, { timeoutMs: 500 })).toBe('4242');
    await runtime.forward(47_001, 8_080);
    await runtime.setHttpProxy('10.0.2.2', 18_888, 500);
    await runtime.putGlobalSetting('app_observe_bridge_enabled', '1', 500);
    await runtime.setAnimationsEnabled(false, 500);
    await runtime.clearHttpProxy(500);
    await runtime.setAnimationsEnabled(true, 500);
    const cleanup = await runtime.cleanup(TARGET);

    expect(cleanup.failures).toEqual([]);
    expect(runner.calls.map((call) => call.args.join(' '))).toEqual([
      '-s emulator-5554 get-state',
      '-s emulator-5554 shell getprop sys.boot_completed',
      '-s emulator-5554 install -r -g /tmp/app.apk',
      '-s emulator-5554 shell pm clear com.example.app',
      '-s emulator-5554 shell am force-stop com.example.app',
      '-s emulator-5554 shell am start -W -n com.example.app/.MainActivity',
      '-s emulator-5554 shell pidof com.example.app',
      '-s emulator-5554 forward tcp:47001 tcp:8080',
      '-s emulator-5554 shell settings put global http_proxy 10.0.2.2:18888',
      '-s emulator-5554 shell settings put global app_observe_bridge_enabled 1',
      '-s emulator-5554 shell settings put global window_animation_scale 0',
      '-s emulator-5554 shell settings put global transition_animation_scale 0',
      '-s emulator-5554 shell settings put global animator_duration_scale 0',
      '-s emulator-5554 shell settings put global http_proxy :0',
      '-s emulator-5554 shell settings put global window_animation_scale 1',
      '-s emulator-5554 shell settings put global transition_animation_scale 1',
      '-s emulator-5554 shell settings put global animator_duration_scale 1',
      '-s emulator-5554 forward --remove tcp:47001',
      '-s emulator-5554 shell am force-stop com.example.app',
    ]);
  });

  it('падает явно, когда pm clear не подтвердил успех', async () => {
    const runtime = new AndroidDeviceRuntime({
      runner: new FakeRunner(() => result('Failure')),
    });
    await expect(runtime.clearData(TARGET.packageName)).rejects.toMatchObject({
      name: 'AndroidRuntimeError',
      code: 'clear-data-failed',
    } satisfies Partial<AndroidRuntimeError>);
  });


  it('проверяет app target и порты до запуска команды', async () => {
    const runner = new FakeRunner(() => result(''));
    const runtime = new AndroidDeviceRuntime({ runner });
    await expect(runtime.launch({ packageName: 'invalid', activity: '.Main' })).rejects.toThrow(
      'packageName is invalid',
    );
    await expect(runtime.forward(0)).rejects.toThrow('localPort is invalid');
    await expect(runtime.setHttpProxy('bad host', 8_080)).rejects.toThrow('proxy host is invalid');
    await expect(runtime.putGlobalSetting('bad setting', '1')).rejects.toThrow(
      'global setting name is invalid',
    );
    expect(runner.calls).toEqual([]);
  });
});

describe('APK installation identity', () => {
  it.each([true, false])('переиспользует APK только при совпадении SHA-256: %s', async (matches) => {
    const directory = await mkdtemp(join(tmpdir(), 'app-observe-apk-'));
    const apk = join(directory, 'application.apk');
    const bytes = Buffer.from('candidate APK');
    await writeFile(apk, bytes);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const runner = new FakeRunner((request) => {
      const args = request.args.join(' ');
      if (args.includes('pm path')) return result('package:/data/app/example/base.apk');
      if (args.includes('sha256sum')) return result(`${matches ? sha256 : '0'.repeat(64)}  /data/app/example/base.apk`);
      if (args.includes('install -r -g')) return result('Success');
      throw new Error(`unexpected command: ${args}`);
    });
    try {
      await new AndroidDeviceRuntime({ runner }).installApk(apk, undefined, TARGET);
      expect(runner.calls.some((call) => call.args[0] === 'install')).toBe(!matches);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

});

class FakeRunner implements CommandRunner {
  readonly calls: CommandRequest[] = [];

  constructor(private readonly handler: (request: CommandRequest) => CommandResult) {}

  run(request: CommandRequest): Promise<CommandResult> {
    this.calls.push(request);
    return Promise.resolve(this.handler(request));
  }
}

function result(stdout: string): CommandResult {
  return { exitCode: 0, stdout, stderr: '' };
}
