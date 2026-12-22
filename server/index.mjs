// Serves the built app and its small API. It listens on this computer only; Tailscale can forward to it.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApi, okHost } from './api.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const port = Number(process.env.PORT ?? 5180);
const handle = createApi(root);
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
};
createServer(async (req, res) => {
  if (!okHost(req.headers.host)) {
    res.writeHead(403);
    res.end();
    return;
  }
  if (await handle(req, res)) return;
  let p;
  try {
    p = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch {
    res.writeHead(400);
    res.end();
    return;
  }
  const file = path.join(dist, p === '/' ? 'index.html' : p);
  if (!file.startsWith(dist + path.sep)) {
    res.writeHead(403);
    res.end();
    return;
  }
  try {
    const b = await readFile(file);
    res.writeHead(200, {
      'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream',
      'Cache-Control': p.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
    res.end(b);
  } catch {
    res.writeHead(404);
    res.end('Not found');
  }
})
  .on('error', (e) => {
    console.error(
      e.code === 'EADDRINUSE'
        ? `\n  Port ${port} is busy. The game may already be running: http://localhost:${port}\n`
        : e.message,
    );
    process.exit(1);
  })
  .listen(port, '127.0.0.1', () => console.log(`\n  Commander trainer: http://localhost:${port}\n`));
