#!/usr/bin/env node

import { spawn } from 'node:child_process';
import { createConnection } from 'node:net';
import { resolve } from 'node:path';
import { createInterface, emitKeypressEvents } from 'node:readline';
import { fileURLToPath } from 'node:url';

const scriptsDir = fileURLToPath(new URL('.', import.meta.url));
const defaultAppDir = resolve(scriptsDir, '../../../proCLEVER-PROC-2/proclever_app');
const bundleId = 'ru.proclever.procleverApp';

export function parseLocalApiUrl(value) {
  const url = new URL(value);
  const parts = url.hostname.split('.').map(Number);
  const privateIp = parts.length === 4 && parts.every((part) => Number.isInteger(part) && part >= 0 && part <= 255)
    && (parts[0] === 10 || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31)
      || (parts[0] === 192 && parts[1] === 168));
  if (url.protocol !== 'http:' || !privateIp || !url.port || url.pathname.replace(/\/$/, '') !== '/api/v1'
    || url.username || url.password || url.search || url.hash) {
    throw new Error('Нужен http://<локальный IPv4>:<порт>/api/v1');
  }
  return { host: url.hostname, port: Number(url.port), apiUrl: `http://${url.hostname}:${url.port}/api/v1` };
}

export function parseOptions(args) {
  const options = { appDir: defaultAppDir, proxyPort: 18888, check: false };
  for (let index = 0; index < args.length; index += 1) {
    const value = args[index];
    if (value === '--help' || value === '-h') return { help: true };
    if (value === '--check') { options.check = true; continue; }
    const next = args[++index];
    if (!next) throw new Error(`Нет значения для ${value}`);
    if (value === '--device') options.device = next;
    else if (value === '--api-url') options.api = parseLocalApiUrl(next);
    else if (value === '--app-dir') options.appDir = resolve(next);
    else if (value === '--proxy-port') options.proxyPort = Number(next);
    else throw new Error(`Неизвестный аргумент ${value}`);
  }
  if (!options.device || !options.api || !Number.isInteger(options.proxyPort)
    || options.proxyPort < 1 || options.proxyPort > 65535) {
    throw new Error('Укажите --device, --api-url и допустимый --proxy-port');
  }
  return options;
}

function commandOutput(command, args, timeout = 30000) {
  return new Promise((done) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    const timer = setTimeout(() => child.kill('SIGTERM'), timeout);
    child.stdout.on('data', (part) => { output += part; });
    child.stderr.on('data', (part) => { output += part; });
    child.on('error', (error) => { clearTimeout(timer); done({ ok: false, output: error.message }); });
    child.on('close', (code) => { clearTimeout(timer); done({ ok: code === 0, output }); });
  });
}

async function localBackendStatus(apiUrl) {
  try {
    const response = await fetch(`${apiUrl}/health/edge/`, { signal: AbortSignal.timeout(4000) });
    return response.status === 200 ? 'готов (HTTP 200)' : `HTTP ${response.status}`;
  } catch {
    return 'недоступен';
  }
}

async function portOpen(host, port) {
  return new Promise((done) => {
    const connection = createConnection({ host, port });
    const finish = (value) => { connection.destroy(); done(value); };
    connection.setTimeout(1000, () => finish(false));
    connection.once('connect', () => finish(true));
    connection.once('error', () => finish(false));
  });
}

async function inspect(options) {
  const [device, apps, appHead, appChanges, backendHead, backend, proxy] = await Promise.all([
    commandOutput('xcrun', ['devicectl', 'device', 'info', 'details', '--device', options.device]),
    commandOutput('xcrun', ['devicectl', 'device', 'info', 'apps', '--device', options.device]),
    commandOutput('git', ['-C', options.appDir, 'rev-parse', '--short=12', 'HEAD']),
    commandOutput('git', ['-C', options.appDir, 'status', '--porcelain=v1']),
    commandOutput('git', ['-C', resolve(options.appDir, '../proclever_backend'), 'rev-parse', '--short=12', 'HEAD']),
    localBackendStatus(options.api.apiUrl),
    portOpen(options.api.host, options.proxyPort),
  ]);
  const installed = apps.output.split('\n').find((line) => line.includes(bundleId));
  const columns = installed?.trim().split(/\s+/) ?? [];
  const bundleIndex = columns.indexOf(bundleId);
  return {
    device: device.ok && device.output.includes('ddiServicesAvailable: true')
      && device.output.includes('reality: physical') ? 'доступен' : 'недоступен',
    installed: bundleIndex >= 0 ? `${columns[bundleIndex + 1]} (${columns[bundleIndex + 2]})` : 'нет',
    appHead: appHead.ok ? `${appHead.output.trim()}${appChanges.output.trim() ? ' (есть изменения)' : ''}` : 'неизвестен',
    backendHead: backendHead.ok ? backendHead.output.trim() : 'неизвестен',
    backend,
    proxy: proxy ? 'слушает' : 'выключен',
  };
}

function observe(child, onLine) {
  for (const stream of [child.stdout, child.stderr]) {
    const lines = createInterface({ input: stream });
    lines.on('line', onLine);
  }
}

function screen(options, status, message, appRunning, traffic) {
  process.stdout.write('\x1b[2J\x1b[H');
  process.stdout.write(`app-observe · локальный iPhone\n\n`);
  process.stdout.write(`Устройство: ${options.device} · ${status.device}\n`);
  process.stdout.write(`Установлен proCLEVER: ${status.installed}\n`);
  process.stdout.write(`App HEAD: ${status.appHead} · Backend HEAD: ${status.backendHead}\n`);
  process.stdout.write(`API: ${options.api.apiUrl} · ${status.backend}\n`);
  process.stdout.write(`Proxy: ${options.api.host}:${options.proxyPort} · ${status.proxy}\n`);
  process.stdout.write(`Debug-приложение: ${appRunning ? 'запущено' : 'выключено'}\n\n`);
  process.stdout.write(`${message}\n\n`);
  process.stdout.write(`Последние HTTP-события:\n${traffic.length ? traffic.join('\n') : 'пока нет'}\n\n`);
  process.stdout.write('r — обновить · p — proxy · a — запустить app · x — остановить app · q — выход\n');
  process.stdout.write('Запуск app заменит установленный proCLEVER того же bundle ID.\n');
}

async function tui(options) {
  if (!process.stdin.isTTY) throw new Error('Для TUI нужен терминал; для проверки используйте --check');
  let proxyProcess;
  let appProcess;
  let replaceConfirmedUntil = 0;
  let message = 'Локальный backend поднимается отдельно; proxy ограничивает HTTP-запросы приложения.';
  const traffic = [];
  let status = await inspect(options);
  let busy = false;
  const render = () => screen(options, status, message, Boolean(appProcess), traffic);
  const refresh = async () => { status = await inspect(options); render(); };
  const stop = (child) => { if (child && child.exitCode === null) child.kill('SIGINT'); };
  const cleanup = () => {
    stop(appProcess);
    stop(proxyProcess);
    process.stdin.setRawMode(false);
    process.stdout.write('\x1b[?25h\n');
  };
  process.stdin.setRawMode(true);
  process.stdin.resume();
  emitKeypressEvents(process.stdin);
  process.stdout.write('\x1b[?25l');
  process.once('exit', cleanup);
  render();
  process.stdin.on('keypress', async (_text, key) => {
    if (busy) return;
    if (key?.ctrl && key.name === 'c' || key?.name === 'q') { process.exit(0); return; }
    busy = true;
    try {
      if (key?.name === 'r') await refresh();
      if (key?.name === 'p') {
        if (proxyProcess) {
          stop(proxyProcess);
          proxyProcess = undefined;
          message = 'Proxy остановлен.';
        } else {
          proxyProcess = spawn('mitmdump', [
            '--mode', 'regular', '--listen-host', options.api.host,
            '--listen-port', String(options.proxyPort),
            '--scripts', resolve(scriptsDir, 'ios-device-proxy.py'),
            '--set', 'flow_detail=0',
          ], {
            env: {
              ...process.env,
              APP_OBSERVE_API_HOST: options.api.host,
              APP_OBSERVE_API_PORT: String(options.api.port),
            },
            stdio: ['ignore', 'pipe', 'pipe'],
          });
          const started = proxyProcess;
          observe(started, (line) => {
            if (line.startsWith('HTTP ') || line.startsWith('Ответ ')) {
              traffic.push(line);
              if (traffic.length > 6) traffic.shift();
              render();
            }
          });
          started.on('error', (error) => { message = `Ошибка proxy: ${error.message}`; render(); });
          started.on('exit', () => {
            if (proxyProcess === started) proxyProcess = undefined;
            render();
          });
          message = 'Proxy запускается.';
          await new Promise((done) => setTimeout(done, 800));
        }
        await refresh();
        if (proxyProcess && status.proxy === 'слушает') {
          message = 'Proxy готов.';
          render();
        }
      }
      if (key?.name === 'a') {
        const confirmingReplace = Date.now() <= replaceConfirmedUntil;
        if (confirmingReplace) {
          status.backend = await localBackendStatus(options.api.apiUrl);
          status.proxy = await portOpen(options.api.host, options.proxyPort) ? 'слушает' : 'выключен';
        } else {
          await refresh();
        }
        if (status.device !== 'доступен' || status.backend !== 'готов (HTTP 200)' || status.proxy !== 'слушает' || !proxyProcess) {
          message = 'Для запуска нужны доступный iPhone, локальный backend и proxy.';
        } else if (appProcess) {
          message = 'Приложение уже запущено.';
        } else if (status.installed !== 'нет' && !confirmingReplace) {
          replaceConfirmedUntil = Date.now() + 30000;
          message = 'На iPhone уже есть proCLEVER. Повторите a в течение 30 секунд для замены debug-сборкой.';
        } else {
          replaceConfirmedUntil = 0;
          appProcess = spawn('flutter', [
            'run', '--debug', '-d', options.device,
            `--dart-define=API_BASE_URL=${options.api.apiUrl}`,
            `--dart-define=SOCKET_BASE_URL=ws://${options.api.host}:${options.api.port}`,
            '--dart-define=APP_PROXY_ENABLED=true',
            `--dart-define=APP_PROXY_HOST=${options.api.host}`,
            `--dart-define=APP_PROXY_PORT=${options.proxyPort}`,
          ], { cwd: options.appDir, stdio: ['pipe', 'pipe', 'pipe'] });
          const started = appProcess;
          observe(started, (line) => {
            if (/Running Xcode build|Installing|Flutter run key commands|Error|Exception/.test(line)) {
              message = line.slice(0, 160);
              render();
            }
          });
          started.on('error', (error) => { message = `Ошибка Flutter: ${error.message}`; render(); });
          started.on('exit', (code) => {
            if (appProcess === started) appProcess = undefined;
            message = `Flutter остановлен (код ${code}).`;
            render();
          });
          message = 'Flutter собирает и устанавливает debug-приложение.';
        }
        render();
      }
      if (key?.name === 'x') {
        stop(appProcess);
        message = 'Останавливаю Flutter.';
        render();
      }
    } catch (error) {
      message = `Ошибка: ${error.message}`;
      render();
    } finally {
      busy = false;
    }
  });
}

export async function main(args = process.argv.slice(2)) {
  const options = parseOptions(args);
  if (options.help) {
    process.stdout.write('npm run device:ios -- --device <UDID> --api-url http://<IP Mac>:<порт>/api/v1 [--app-dir <путь>] [--check]\n');
    return;
  }
  if (options.check) {
    const status = await inspect(options);
    process.stdout.write(`${JSON.stringify(status, null, 2)}\n`);
    if (status.device !== 'доступен' || status.backend !== 'готов (HTTP 200)') process.exitCode = 2;
    return;
  }
  await tui(options);
}

if (import.meta.main) {
  main().catch((error) => { console.error(`Ошибка: ${error.message}`); process.exitCode = 2; });
}
