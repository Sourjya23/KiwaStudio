/**
 * Local-only security guards ported from `opus-pro/storytake` (`loopback-only.guard.ts` + `file-store.ts`):
 *  - Blocks DNS rebinding, `Origin: null`, cross-site fetches, and proxy-forwarded requests on local API.
 *  - Blocks double-encoded traversal (`%2e`, `%2f`, `%5c`) and symlink escapes outside allowed roots.
 */

import fs from 'node:fs';
import type { IncomingMessage } from 'node:http';
import path from 'node:path';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
const LOOPBACK_IPS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const DOUBLE_ENCODED_TRAVERSAL_RE = /%(?:2e|2f|5c)/i;

export function isLoopbackRequest(req: IncomingMessage): { ok: boolean; reason?: string } {
  const headers = req.headers || {};

  if (
    headers['forwarded'] ||
    headers['via'] ||
    headers['x-forwarded-for'] ||
    headers['x-forwarded-host']
  ) {
    return { ok: false, reason: 'proxy_headers_disallowed' };
  }

  const fetchSite = String(headers['sec-fetch-site'] || '').toLowerCase();
  if (fetchSite === 'cross-site') {
    return { ok: false, reason: 'cross_site_blocked' };
  }

  const origin = headers['origin'];
  if (origin !== undefined) {
    const rawOrigin = String(origin).trim();
    if (!rawOrigin || rawOrigin === 'null') {
      return { ok: false, reason: 'opaque_origin_blocked' };
    }
    try {
      const u = new URL(rawOrigin);
      if (!LOOPBACK_HOSTS.has(u.hostname.toLowerCase())) {
        return { ok: false, reason: 'non_loopback_origin' };
      }
    } catch {
      return { ok: false, reason: 'invalid_origin' };
    }
  }

  const host = String(headers['host'] || '').trim().toLowerCase();
  if (host) {
    const hostname = host.startsWith('[')
      ? host.slice(0, host.indexOf(']') + 1)
      : host.split(':')[0];
    if (!LOOPBACK_HOSTS.has(hostname)) {
      return { ok: false, reason: 'non_loopback_host' };
    }
  }

  const remoteAddr = req.socket?.remoteAddress;
  if (remoteAddr && !LOOPBACK_IPS.has(remoteAddr)) {
    return { ok: false, reason: 'non_loopback_socket' };
  }

  return { ok: true };
}

/**
 * Resolves `targetPath` strictly inside `rootDir`, refusing null bytes,
 * double-encoded traversal (`%2e/%2f/%5c`), and symlink escapes.
 */
export function resolveSafeLocalPath(rootDir: string, targetPath: string): string | null {
  if (!targetPath || targetPath.includes('\0') || DOUBLE_ENCODED_TRAVERSAL_RE.test(targetPath)) {
    return null;
  }
  try {
    const realRoot = fs.realpathSync(rootDir);
    const candidate = path.resolve(realRoot, targetPath.replace(/^\/+/, ''));
    const realTarget = fs.existsSync(candidate) ? fs.realpathSync(candidate) : candidate;
    if (realTarget === realRoot || realTarget.startsWith(realRoot + path.sep)) {
      return realTarget;
    }
    return null;
  } catch {
    return null;
  }
}
