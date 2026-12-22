// Serves the built app and its small API. It listens on this computer only; Tailscale can forward to it.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApi, isAllowedHost } from './api.mjs';
import { pathOf } from './http.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const port = Number(process.env.PORT ?? 5180);
const answerApi = createApi(root);

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
};

async function handle(req, res) {
  const refuse = (status, message) => {
    res.writeHead(status);
    res.end(message);
  };
  if (!isAllowedHost(req.headers.host)) return refuse(403);
  if (await answerApi(req, res)) return;

  let page;
  try {
    page = decodeURIComponent(pathOf(req));
  } catch {
    return refuse(400);
  }
  const file = path.join(dist, page === '/' ? 'index.html' : page);
  if (!file.startsWith(dist + path.sep)) return refuse(403); // outside the app's folder
  try {
    const contents = await readFile(file);
    // Files in /assets get a new name whenever they change, so they can be kept forever.
    const isPermanent = page.startsWith('/assets/');
    res.writeHead(200, {
      'Content-Type': CONTENT_TYPES[path.extname(file)] ?? 'application/octet-stream',
      'Cache-Control': isPermanent ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
    res.end(contents);
  } catch {
    refuse(404, 'Not found');
  }
}

createServer(handle)
  .on('error', (error) => {
    const isBusy = error.code === 'EADDRINUSE';
    console.error(
      isBusy
        ? `\n  Port ${port} is busy. The game may already be running: http://localhost:${port}\n`
        : error.message,
    );
    process.exit(1);
  })
  .listen(port, '127.0.0.1', () => console.log(`\n  Commander trainer: http://localhost:${port}\n`));
