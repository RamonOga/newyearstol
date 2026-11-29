import { svelte } from '@sveltejs/vite-plugin-svelte';
import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';

const webRoot = fileURLToPath(new URL('./web', import.meta.url));
const outDir = fileURLToPath(new URL('./dist/web', import.meta.url));
const apiPort = process.env.STOL_PORT?.trim() || '9001';

// SPA: dev-сервер Vite проксирует /api на локальный Fastify, прод — статика
// из dist/web отдаётся тем же Fastify (см. src/app.ts).
export default defineConfig({
  root: webRoot,
  plugins: [svelte()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: `http://127.0.0.1:${apiPort}`,
        changeOrigin: false,
      },
    },
  },
  build: {
    outDir,
    emptyOutDir: true,
    target: 'es2022',
  },
});
