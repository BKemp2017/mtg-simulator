import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
// @ts-expect-error plain JS module shared with the production server
import { createScryfall } from './server/scryfall.mjs';

export default defineConfig({
  plugins: [react(), { name: 'scryfall-proxy', configureServer(s) { const handle = createScryfall(); s.middlewares.use(async (req, res, nextFn) => { if (!(await handle(req, res))) nextFn(); }); } }],
  server: { port: 5180, host: '127.0.0.1' }, worker: { format: 'es' }, build: { chunkSizeWarningLimit: 900 },
});
