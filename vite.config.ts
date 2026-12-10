import { cloudflare } from '@cloudflare/vite-plugin';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), cloudflare()],
  // Google only accepts the redirect URI registered for local development: http://localhost:8787.
  server: { port: 8787, strictPort: true },
  // The local database (src/local) runs SQLite WASM in a module Web Worker; Vite must not pre-bundle it,
  // or it loses track of its .wasm file.
  optimizeDeps: { exclude: ['@sqlite.org/sqlite-wasm'] },
  worker: { format: 'es' },
  preview: { port: 8787, strictPort: true },
});
