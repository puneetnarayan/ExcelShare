/**
 * Minimal local API server for development (no Vercel CLI required).
 * Serves the same route manifest the Vercel functions use, on http://localhost:3000.
 * The Vite dev server proxies /api to it. Not used in production.
 */
import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { loadLocalEnvFile } from '../server/config/env.js';
import { resolveRoute } from '../server/routes/index.js';

loadLocalEnvFile();
const port = Number(process.env.API_PORT ?? 3000);

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
  const hit = resolveRoute(url.pathname.replace(/\/$/, '') || '/');
  if (!hit) {
    res.writeHead(404, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { code: 'not_found' } }));
    return;
  }
  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  const request = new Request(url, {
    method: req.method,
    headers: req.headers as Record<string, string>,
    body: hasBody ? (Readable.toWeb(req) as ReadableStream) : undefined,
    duplex: 'half',
  });
  const response = await hit.route.handle(request, undefined, hit.params);
  const headers: Record<string, string | string[]> = {};
  response.headers.forEach((value, key) => {
    if (key !== 'set-cookie') headers[key] = value;
  });
  const cookies = response.headers.getSetCookie();
  if (cookies.length) headers['set-cookie'] = cookies;
  res.writeHead(response.status, headers).end(Buffer.from(await response.arrayBuffer()));
});

server.listen(port, () => console.log(`API dev server listening on http://localhost:${port}`));
