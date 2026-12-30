import { cloudflare } from '@cloudflare/vite-plugin';
import react from '@vitejs/plugin-react';
import { copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';

// The OCR tab (src/client/ocr) runs Tesseract in the browser. Its worker and WASM core come from node_modules and
// the language data from ocr-data/tessdata (tessdata_best ben + eng; a custom-trained file can replace one). They
// are copied into public/ocr, so the site and the app serve them without a CDN. public/ocr is not committed.
function ocrAssets(): Plugin {
  const files: [string, string][] = [
    ['node_modules/tesseract.js/dist/worker.min.js', 'public/ocr/worker.min.js'],
    ['node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js', 'public/ocr/core/tesseract-core-lstm.wasm.js'],
    ['node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js', 'public/ocr/core/tesseract-core-simd-lstm.wasm.js'],
    ['ocr-data/tessdata/ben.traineddata', 'public/ocr/tessdata/ben.traineddata'],
    ['ocr-data/tessdata/eng.traineddata', 'public/ocr/tessdata/eng.traineddata'],
  ];
  const copy = () => {
    for (const [from, to] of files) {
      if (existsSync(to) && statSync(to).mtimeMs >= statSync(from).mtimeMs && statSync(to).size === statSync(from).size) continue;
      mkdirSync(to.slice(0, to.lastIndexOf('/')), { recursive: true });
      copyFileSync(from, to);
    }
  };
  return { name: 'ocr-assets', buildStart: copy, configureServer: copy };
}

export default defineConfig({
  plugins: [ocrAssets(), react(), cloudflare()],
  // Google only accepts the redirect URI registered for local development: http://localhost:8787.
  server: { port: 8787, strictPort: true },
  // The local database (src/local) runs SQLite WASM in a module Web Worker; Vite must not pre-bundle it,
  // or it loses track of its .wasm file.
  optimizeDeps: { exclude: ['@sqlite.org/sqlite-wasm'] },
  worker: { format: 'es' },
  preview: { port: 8787, strictPort: true },
});
