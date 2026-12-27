// Fleet Controller server: the page, plus an allowlisted proxy to fleet-api.
// fleet-api over HTTP is the only dependency.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PUBLIC = fileURLToPath(new URL('./public/', import.meta.url));
const HTML = 'text/html; charset=utf-8', JS = 'text/javascript; charset=utf-8', CSS = 'text/css; charset=utf-8';
// Exact paths, so a request can never name another file.
const FILES = new Map([
  ['/', ['index.html', HTML]],
  ['/controller.js', ['controller.js', JS]],
  ['/controller-api.js', ['controller-api.js', JS]],
  ['/controller-map.js', ['controller-map.js', JS]],
  ['/controller-sample.js', ['controller-sample.js', JS]],
  ['/controller.css', ['controller.css', CSS]],
]);
// Page path -> fleet-api path. A new route also goes in CONTRACT (scripts/check-fleet.mjs).
export const ROUTES = new Map([
  ['/api/health', '/health'],
  ['/api/agents', '/agents'],
  ['/api/context', '/agents/context'],
  ['/api/usage', '/agents/usage?days=7'],
  ['/api/drivers', '/drivers'],
  ['/api/permissions', '/permissions'],
  ['/api/tickets', '/tickets'],
  ['/api/handshakes', '/handshakes?limit=200'],
]);
// Agent pictures: a plain file name only, so nothing else can be reached through it.
const AVATAR = /^\/avatars\/[A-Za-z0-9][\w-]{0,63}\.(?:jpe?g|png|webp)$/;
export const upstreamFor = pathname => ROUTES.get(pathname) || (AVATAR.test(pathname) ? pathname : null);

const SECURITY = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'content-security-policy': "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'",
};

/** The fleet-api origin. Loopback only: this must never relay to another machine. */
export function fleetOrigin(value = 'http://127.0.0.1:8860') {
  const url = new URL(value);
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(url.hostname)) {
    throw new Error(`FLEET_API_URL must be a loopback http address, got ${value}`);
  }
  return url.origin;
}

export function createController({ fleetUrl, timeoutMs = 10_000 } = {}) {
  const fleet = fleetOrigin(fleetUrl);
  const json = (res, status, body) => {
    res.writeHead(status, { ...SECURITY, 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(body));
  };

  return http.createServer(async (req, res) => {
    // Loopback hosts only, so a hostile page cannot reach this through DNS rebinding.
    if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host || '')) return json(res, 403, { error: 'unexpected host' });
    if (req.method !== 'GET') return json(res, 405, { error: 'the controls are not connected yet' });

    const pathname = req.url.split('?')[0];
    const file = FILES.get(pathname);
    if (file) {
      try {
        const body = await fs.promises.readFile(path.join(PUBLIC, file[0]));
        res.writeHead(200, { ...SECURITY, 'content-type': file[1] });
        return res.end(body);
      } catch (e) {
        return json(res, 500, { error: `cannot read ${file[0]}: ${e.message}` });
      }
    }

    const upstream = upstreamFor(pathname);
    if (!upstream) return json(res, 404, { error: 'not found' });
    try {
      const r = await fetch(fleet + upstream, { signal: AbortSignal.timeout(timeoutMs), redirect: 'error' });
      const body = Buffer.from(await r.arrayBuffer());
      res.writeHead(r.status, { ...SECURITY, 'content-type': r.headers.get('content-type') || 'application/json' });
      return res.end(body);
    } catch (e) {
      return json(res, 502, { error: `fleet-api unavailable: ${e.cause?.code || e.message}`, code: 'FLEET_OFFLINE' });
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.FLEET_CONTROLLER_PORT) || 8880;
  const fleetUrl = process.env.FLEET_API_URL || undefined;
  createController({ fleetUrl }).listen(port, '127.0.0.1', () => {
    console.log(`Fleet Controller http://127.0.0.1:${port} -> fleet-api ${fleetOrigin(fleetUrl)}`);
  });
}
