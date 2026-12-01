/**
 * Serves apps/web/dist the way Vercel does (vercel.json rewrites), to check the public website and
 * the app together before deploying. /api is passed to the API on API_URL (default localhost:4000).
 *
 *   npm run build -w @toprock/web && node scripts/site-preview.mjs      → http://localhost:4300
 */
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { extname, join, normalize } from 'node:path';

const dist = join(import.meta.dirname, '..', 'apps', 'web', 'dist');
const port = Number(process.env.PORT ?? 4300);
const api = new URL(process.env.API_URL ?? 'http://localhost:4000');
const { rewrites } = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'vercel.json'), 'utf8'));
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.xml': 'application/xml', '.txt': 'text/plain', '.webmanifest': 'application/manifest+json' };

const fileFor = (p) => {
  const f = normalize(join(dist, decodeURIComponent(p)));
  return f.startsWith(dist) && existsSync(f) && statSync(f).isFile() ? f : null;
};
/** Vercel's path-to-regexp subset used in vercel.json: "/:name(a|b)" and "/(.*)". */
function match(source, path) {
  const names = [];
  const re = source.replace(/:(\w+)(\([^)]*\))?/g, (_, n, g) => (names.push(n), g ?? '([^/]+)')).replace(/\(\.\*\)/g, '(.*)');
  const m = new RegExp(`^${re}$`).exec(path);
  return m ? Object.fromEntries(names.map((n, i) => [n, m[i + 1]])) : null;
}

createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  let path = url.pathname;
  if (path.startsWith('/api/')) {
    const fwd = request({ host: api.hostname, port: api.port, path: req.url, method: req.method, headers: req.headers }, (r) => {
      res.writeHead(r.statusCode ?? 502, r.headers);
      r.pipe(res);
    });
    fwd.on('error', () => res.writeHead(502).end('API not running'));
    return req.pipe(fwd);
  }
  if (!fileFor(path)) {
    const cookies = req.headers.cookie ?? '';
    for (const r of rewrites) {
      if (r.source.startsWith('/api/')) continue;
      const params = match(r.source, path);
      if (!params) continue;
      if (r.has?.some((h) => h.type === 'cookie' && !new RegExp(`(^|;\\s*)${h.key}=`).test(cookies))) continue;
      path = r.destination.replace(/:(\w+)/g, (_, n) => params[n]);
      break;
    }
  }
  const file = fileFor(path);
  if (!file) return res.writeHead(404).end('Not found');
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
  createReadStream(file).pipe(res);
}).listen(port, () => console.log(`Preview: http://localhost:${port}  (API ${api.origin})`));
