import { cloudflare } from '@cloudflare/vite-plugin';
import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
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

// The installable desktop app (PWA): src/pwa/sw.js, given the build's files to keep, is emitted as /sw.js. Its
// version is the hash of that list, so each build with changed files installs anew and drops the old cache.
function pwaWorker(): Plugin {
  const fromPublic = ['/', '/index.html', '/favicon.svg', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png'];
  return {
    name: 'pwa-worker',
    apply: 'build',
    enforce: 'post',
    applyToEnvironment: (environment) => environment.name === 'client',
    generateBundle(_options, bundle) {
      // Not maps, and not the files Cloudflare keeps for itself (.assetsignore, wrangler.json), which it does not serve.
      const served = (f: string) => !f.endsWith('.map') && !/(^|\/)\./.test(f) && !f.endsWith('wrangler.json');
      const files = [...new Set([...fromPublic, ...Object.keys(bundle).filter(served).map((f) => `/${f}`)])].sort();
      const version = createHash('sha256').update(files.join('\n')).digest('hex').slice(0, 12);
      const source = readFileSync('src/pwa/sw.js', 'utf8')
        .replace("'__VERSION__'", JSON.stringify(version))
        .replace('__PRECACHE__', JSON.stringify(files));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}

export default defineConfig({
  plugins: [ocrAssets(), react(), cloudflare(), pwaWorker()],
  // Google only accepts the redirect URI registered for local development: http://localhost:8787.
  // The Worker answers CORS itself (src/worker/index.ts, for the Android and desktop apps); Vite's own must not.
  server: { port: 8787, strictPort: true, cors: false },
  // The local database (src/local) runs SQLite WASM in a module Web Worker; Vite must not pre-bundle it,
  // or it loses track of its .wasm file.
  optimizeDeps: { exclude: ['@sqlite.org/sqlite-wasm'] },
  worker: { format: 'es' },
  preview: { port: 8787, strictPort: true },
});
