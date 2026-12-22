import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
// @ts-expect-error plain JS module shared with the production server
import { createApi } from './server/api.mjs';

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'local-api',
      configureServer(s) {
        const handle = createApi(process.cwd());
        s.middlewares.use(async (req, res, nextFn) => {
          if (!(await handle(req, res))) nextFn();
        });
      },
    },
  ],
  server: { port: 5180, host: '127.0.0.1' },
  worker: { format: 'es' },
  build: { chunkSizeWarningLimit: 900 },
});
