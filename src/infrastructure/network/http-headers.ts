import type http from 'node:http';
import type { HeaderLine } from '../../domain/network/types.js';

const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

const NO_BODY_METHODS = new Set(['GET', 'HEAD', 'OPTIONS', 'TRACE']);

/**
 * Фильтр заголовков для forwarding в обе стороны: статический hop-by-hop
 * набор плюс заголовки, nominated заголовками Connection/proxy-connection
 * текущего сообщения. Дубли end-to-end заголовков сохраняются.
 */
export function hopFilterFor(lines: readonly HeaderLine[]): (name: string) => boolean {
  const nominated = new Set<string>();
  for (const line of lines) {
    const lower = line.name.toLowerCase();
    if (lower === 'connection' || lower === 'proxy-connection') {
      for (const token of line.value.split(',')) {
        const trimmed = token.trim().toLowerCase();
        if (trimmed !== '') nominated.add(trimmed);
      }
    }
  }
  return (name: string): boolean => {
    const lower = name.toLowerCase();
    return !HOP_BY_HOP.has(lower) && !nominated.has(lower);
  };
}

export function rawHeaderLines(rawHeaders: string[]): HeaderLine[] {
  const lines: HeaderLine[] = [];
  for (let i = 0; i + 1 < rawHeaders.length; i += 2) {
    const name = rawHeaders[i];
    const value = rawHeaders[i + 1];
    if (name !== undefined && value !== undefined) lines.push({ name, value });
  }
  return lines;
}

export function headerLinesToObject(
  lines: readonly HeaderLine[],
  keep: (name: string) => boolean,
): Record<string, string | string[]> {
  const headers: Record<string, string | string[]> = {};
  for (const line of lines) {
    if (!keep(line.name)) continue;
    const existing = headers[line.name];
    if (existing === undefined) {
      headers[line.name] = line.value;
    } else if (Array.isArray(existing)) {
      existing.push(line.value);
    } else {
      headers[line.name] = [existing, line.value];
    }
  }
  return headers;
}

export function lastHeaderValue(
  lines: readonly HeaderLine[],
  name: string,
): string | null {
  let value: string | null = null;
  const lower = name.toLowerCase();
  for (const line of lines) {
    if (line.name.toLowerCase() === lower) value = line.value;
  }
  return value;
}

export function headerBytes(lines: readonly HeaderLine[]): number {
  let bytes = 0;
  for (const line of lines) bytes += line.name.length + line.value.length + 4;
  return bytes;
}

export function parseLength(value: string | null): number | null {
  if (value === null) return null;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

export function errorCode(error: Error): string {
  const code = (error as NodeJS.ErrnoException).code;
  return typeof code === 'string' && code !== '' ? code : error.name;
}

export function writeSynthetic(
  res: http.ServerResponse,
  status: number,
  code: string,
  message: string,
): void {
  const body = JSON.stringify({ error: { code, message } });
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
  });
  res.end(body);
}

export function requestHasBody(req: http.IncomingMessage): boolean {
  const transferEncoding = req.headers['transfer-encoding'];
  if (transferEncoding !== undefined) return true;
  const contentLength = req.headers['content-length'];
  if (contentLength !== undefined) return contentLength !== '0';
  return !NO_BODY_METHODS.has((req.method ?? 'GET').toUpperCase());
}
