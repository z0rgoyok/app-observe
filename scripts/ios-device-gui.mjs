#!/usr/bin/env node

import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseLocalApiUrl } from './ios-device-tui.mjs';

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const defaultAppDir = resolve(scriptsDir, '../../../proCLEVER-PROC-2/proclever_app');
const bundleId = 'ru.proclever.procleverApp';
const simulatorIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function parseGuiOptions(args) {
  const options = { appDir: defaultAppDir, port: 18777, proxyPort: 18888, tmuxSession: 'proc2-iphone' };
  for (let index = 0; index < args.length; index += 1) {
    const flag = args[index];
    if (flag === '--help' || flag === '-h') return { help: true };
    const value = args[++index];
    if (!value) throw new Error(`Нет значения для ${flag}`);
    if (flag === '--simulator') options.simulator = value;
    else if (flag === '--api-url') options.api = parseLocalApiUrl(value);
    else if (flag === '--app-dir') options.appDir = resolve(value);
    else if (flag === '--port') options.port = Number(value);
    else if (flag === '--proxy-port') options.proxyPort = Number(value);
    else if (flag === '--tmux-session') options.tmuxSession = value;
    else throw new Error(`Неизвестный аргумент ${flag}`);
  }
  if (!simulatorIdPattern.test(options.simulator ?? '') || !options.api
    || !Number.isInteger(options.port) || options.port < 1 || options.port > 65535
    || !Number.isInteger(options.proxyPort) || options.proxyPort < 1 || options.proxyPort > 65535
    || !/^[\w-]{1,64}$/.test(options.tmuxSession)) {
    throw new Error('Нужны --simulator <UDID> и --api-url http://<локальный IPv4>:<порт>/api/v1');
  }
  return options;
}

function run(command, args, timeoutMs = 5000) {
  return new Promise((done) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks = [];
    let length = 0;
    let finished = false;
    const finish = (result) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      done(result);
    };
    const timer = setTimeout(() => { child.kill('SIGTERM'); finish({ ok: false, output: Buffer.alloc(0) }); }, timeoutMs);
    child.stdout.on('data', (chunk) => {
      length += chunk.length;
      if (length > 12_000_000) { child.kill('SIGTERM'); finish({ ok: false, output: Buffer.alloc(0) }); }
      else chunks.push(chunk);
    });
    child.on('error', () => finish({ ok: false, output: Buffer.alloc(0) }));
    child.on('close', (code) => finish({ ok: code === 0, output: Buffer.concat(chunks) }));
  });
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

async function backendReady(apiUrl) {
  try {
    const response = await fetch(`${apiUrl}/health/edge/`, { signal: AbortSignal.timeout(3000) });
    return response.status === 200 ? 'HTTP 200' : `HTTP ${response.status}`;
  } catch {
    return 'недоступен';
  }
}

export function parseTuiSnapshot(output) {
  const text = output.toString('utf8');
  const current = text.slice(text.lastIndexOf('app-observe · локальный iPhone'));
  const field = (label) => current.match(new RegExp(`^${label}: (.+)$`, 'm'))?.[1] ?? 'нет данных';
  const eventSection = current.split('Последние HTTP-события:').at(-1) ?? '';
  const eventLines = eventSection.split('\n').slice(1);
  const blank = eventLines.findIndex((line) => !line.trim());
  return {
    device: field('Устройство'),
    installed: field('Установлен proCLEVER'),
    debugApp: field('Debug-приложение'),
    events: eventLines.slice(0, blank < 0 ? undefined : blank)
      .filter((line) => /^(HTTP (GET|POST|PATCH|PUT|DELETE) \/api\/v1\/|Ответ \d{3}$)/.test(line)).slice(-12),
  };
}

async function simulatorVersion(simulator) {
  const container = await run('xcrun', ['simctl', 'get_app_container', simulator, bundleId, 'app']);
  if (!container.ok) return 'не установлен';
  const plist = resolve(container.output.toString().trim(), 'Info.plist');
  const [version, build] = await Promise.all([
    run('plutil', ['-extract', 'CFBundleShortVersionString', 'raw', '-o', '-', plist]),
    run('plutil', ['-extract', 'CFBundleVersion', 'raw', '-o', '-', plist]),
  ]);
  return version.ok && build.ok
    ? `${version.output.toString().trim()} (${build.output.toString().trim()})`
    : 'версия неизвестна';
}

export async function inspectGui(options) {
  const [booted, appHead, appChanges, backendHead, backend, proxy, tui, version] = await Promise.all([
    run('xcrun', ['simctl', 'list', 'devices', 'booted', '-j']),
    run('git', ['-C', options.appDir, 'rev-parse', '--short=12', 'HEAD']),
    run('git', ['-C', options.appDir, 'status', '--porcelain=v1']),
    run('git', ['-C', resolve(options.appDir, '../proclever_backend'), 'rev-parse', '--short=12', 'HEAD']),
    backendReady(options.api.apiUrl),
    portOpen(options.api.host, options.proxyPort),
    run('tmux', ['capture-pane', '-pt', options.tmuxSession, '-S', '-80']),
    simulatorVersion(options.simulator),
  ]);
  let simulatorBooted = false;
  if (booted.ok) {
    try { simulatorBooted = JSON.stringify(JSON.parse(booted.output.toString())).includes(options.simulator); }
    catch { simulatorBooted = false; }
  }
  return {
    simulator: simulatorBooted ? 'запущен' : 'недоступен',
    simulatorVersion: version,
    physical: tui.ok ? parseTuiSnapshot(tui.output) : { device: 'TUI недоступен', installed: 'нет данных', debugApp: 'нет данных', events: [] },
    appHead: appHead.ok ? `${appHead.output.toString().trim()}${appChanges.output.toString().trim() ? ' · есть изменения' : ''}` : 'неизвестен',
    backendHead: backendHead.ok ? backendHead.output.toString().trim() : 'неизвестен',
    backend,
    proxy: proxy ? 'слушает' : 'выключен',
    apiUrl: options.api.apiUrl,
    checkedAt: new Date().toISOString(),
  };
}

const pagePath = resolve(scriptsDir, 'ios-device-gui.html');

async function simulatorScreenshot(simulator) {
  const path = resolve(tmpdir(), `app-observe-${randomUUID()}.png`);
  try {
    const result = await run('xcrun', ['simctl', 'io', simulator, 'screenshot', '--type=png', path], 8000);
    return result.ok ? { ok: true, output: await readFile(path) } : { ok: false, output: Buffer.alloc(0) };
  } finally {
    await rm(path, { force: true });
  }
}

export function createGuiServer(options, dependencies = {}) {
  const status = dependencies.status ?? (() => inspectGui(options));
  const screenshot = dependencies.screenshot ?? (() => simulatorScreenshot(options.simulator));
  const page = dependencies.page ?? (() => readFile(pagePath));
  const server = createServer(async (request, response) => {
    const port = server.address()?.port ?? options.port;
    if (request.headers.host !== `127.0.0.1:${port}` && request.headers.host !== `localhost:${port}`) {
      response.writeHead(403).end();
      return;
    }
    const path = new URL(request.url ?? '/', 'http://localhost').pathname;
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'");
    if (request.method !== 'GET') { response.writeHead(405).end(); return; }
    try {
      if (path === '/') {
        response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(await page());
      } else if (path === '/api/status') {
        response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(await status()));
      } else if (path === '/api/screenshot') {
        const shot = await screenshot();
        response.writeHead(shot.ok ? 200 : 503, { 'Content-Type': shot.ok ? 'image/png' : 'text/plain; charset=utf-8' })
          .end(shot.ok ? shot.output : 'Симулятор недоступен');
      } else if (path === '/gui.js') {
        response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' })
          .end(await readFile(resolve(scriptsDir, 'ios-device-gui-client.js')));
      } else {
        response.writeHead(404).end();
      }
    } catch {
      response.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Локальный наблюдатель временно недоступен');
    }
  });
  return server;
}

export async function main(args = process.argv.slice(2)) {
  const options = parseGuiOptions(args);
  if (options.help) {
    process.stdout.write('npm run device:gui -- --simulator <UDID> --api-url http://<IP Mac>:<порт>/api/v1 [--port 18777]\n');
    return;
  }
  const server = createGuiServer(options);
  await new Promise((done, fail) => { server.once('error', fail); server.listen(options.port, '127.0.0.1', done); });
  process.stdout.write(`GUI: http://127.0.0.1:${options.port}/\n`);
}

if (import.meta.main) {
  main().catch((error) => { console.error(`Ошибка: ${error.message}`); process.exitCode = 2; });
}
