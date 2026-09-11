/**
 * Общий HTTP fixture для framework contract tests: локальный upstream
 * (fresh loopback port) и raw-клиент, который ходит через recorder как через
 * HTTP-прокси (absolute-form). Честный contract stand-in: реальный сокет,
 * реальные bytes; приложение Pattita здесь не участвует.
 */
import http from 'node:http';
import net from 'node:net';
import { once } from 'node:events';

export function startUpstream(handler) {
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      handler({ req, res, body, url: req.url, method: req.method, headers: req.headers })
        .catch((error) => {
          if (!res.headersSent) {
            res.writeHead(502, { 'content-type': 'text/plain' });
          }
          res.end(`upstream handler error: ${error.message}`);
        });
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve({
        url: `http://127.0.0.1:${address.port}`,
        origin: `http://127.0.0.1:${address.port}`,
        port: address.port,
        server,
        close: async () => { server.closeAllConnections(); await new Promise((done) => server.close(() => done())); },
      });
    });
  });
}

/**
 * Клиент-stand-in: отправляет запрос через recorder (proxy absolute-form)
 * и возвращает то, что реально получил клиент: status, raw header lines,
 * полное тело.
 */
export async function requestThroughProxy({ proxy, method = 'GET', target, headers = {}, body = null }) {
  const chunks = [];
  return new Promise((resolve) => {
    const req = http.request({
      host: proxy.host,
      port: proxy.port,
      method,
      path: target, // absolute-form target
      headers,
    });
    const finish = (error) =>
      resolve({
        transportError: error ?? null,
        status: res?.statusCode ?? null,
        headers: res?.rawHeaders ?? [],
        rawBody: Buffer.concat(chunks),
        bodyText: Buffer.concat(chunks).toString('utf8'),
      });
    let res = null;
    req.on('response', (response) => {
      res = response;
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => finish(null));
      // Обрыв/ошибка ответа (partial body, reset) — честный transportError.
      response.on('error', (error) => finish(error));
      response.on('aborted', () =>
        finish(Object.assign(new Error('response aborted mid-body'), { code: 'ERR_STREAM_PREMATURE_CLOSE' })),
      );
    });
    req.on('error', (error) => finish(error));
    if (body !== null) {
      req.write(body);
    }
    req.end();
  });
}

export async function rawRequest(port, method, path, headers = {}, body = null) {
  const chunks = [];
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path, headers });
    req.on('response', (res) => {
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () =>
        resolve({
          status: res.statusCode,
          headers: res.rawHeaders,
          rawBody: Buffer.concat(chunks),
        }),
      );
    });
    req.on('error', (error) => resolve({ transportError: error }));
    if (body !== null) req.write(body);
    req.end();
  });
}

export function jsonResponse(res, status, payload, extraHeaders = {}) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': body.length,
    ...extraHeaders,
  });
  res.end(body);
}

export async function waitForServer(port) {
  for (let i = 0; i < 100; i += 1) {
    try {
      await new Promise((resolve, reject) => {
        const sock = net.connect(port, '127.0.0.1');
        sock.once('connect', () => {
          sock.destroy();
          resolve();
        });
        sock.once('error', reject);
      });
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }
  throw new Error(`server on ${port} did not start`);
}

export async function startSlowUpstream({ onRequest, headersSent, bodyChunks }) {
  const server = http.createServer((req, res) => {
    req.resume();
    onRequest?.(req);
    res.writeHead(200, { 'content-type': 'application/json' });
    headersSent?.(res);
    // Без завершения: держим соединение, пока тест не решит иначе.
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  return {
    port: address.port,
    url: `http://127.0.0.1:${address.port}`,
    server,
    close: async () => { server.closeAllConnections(); await new Promise((done) => server.close(() => done())); },
  };
}

/** Простой event-хелпер: дождаться условия с таймаутом. */
export async function eventually(fn, timeoutMs = 2000, intervalMs = 10) {
  const started = Date.now();
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() - started > timeoutMs) {
      throw new Error(`eventually: condition not met within ${timeoutMs}ms`);
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}
