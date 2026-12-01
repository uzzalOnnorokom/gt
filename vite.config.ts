import { cloudflare } from '@cloudflare/vite-plugin';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), cloudflare()],
  // Google only accepts the redirect URI registered for local development: http://localhost:8787.
  server: { port: 8787, strictPort: true },
  preview: { port: 8787, strictPort: true },
});
