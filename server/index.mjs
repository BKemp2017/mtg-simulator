// Serves the built app and the card proxy on this computer only.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createScryfall } from './scryfall.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'); const dist = path.join(root, 'dist'); const port = Number(process.env.PORT ?? 5180);
const handle = createScryfall({ dir: path.join(root, '.card-cache') });
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.json': 'application/json' };
createServer(async (req, res) => {
  // Only answer to localhost, so another website can't reach this through DNS tricks.
  if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host ?? '')) { res.writeHead(403); res.end(); return; }
  if (await handle(req, res)) return;
  let p; try { p = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); } catch { res.writeHead(400); res.end(); return; } const file = path.join(dist, p === '/' ? 'index.html' : p); if (!file.startsWith(dist + path.sep)) { res.writeHead(403); res.end(); return; }
  try { const b = await readFile(file); res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream' }); res.end(b); } catch { res.writeHead(404); res.end('Not found'); }
}).listen(port, '127.0.0.1', () => console.log(`\n  Commander trainer: http://localhost:${port}\n`));
