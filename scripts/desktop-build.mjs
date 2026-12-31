// Builds the desktop app's Windows installer: copies the web build (dist/client, from `vite build`) into desktop/web
// and runs electron-builder there (desktop/electron-builder.yml). The installer lands in release/desktop.
// --copy-only stops after copying, for trying the app (npm run desktop:dev).
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, rmSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const from = path.join(root, 'dist', 'client');
const to = path.join(root, 'desktop', 'web');
if (!existsSync(path.join(from, 'index.html'))) throw new Error('Run `vite build` first: dist/client/index.html is missing.');

rmSync(to, { recursive: true, force: true });
// Cloudflare's own files and the web app's service worker have no place in the desktop app.
const skip = new Set(['.assetsignore', 'wrangler.json', 'sw.js', 'manifest.webmanifest']);
cpSync(from, to, { recursive: true, filter: (file) => !skip.has(path.basename(file)) });
console.log(`Copied the web build to ${path.relative(root, to)}`);

if (!process.argv.includes('--copy-only')) {
  // Electron and electron-builder are the desktop folder's own, so the site's build never downloads them.
  const builder = path.join(root, 'desktop', 'node_modules', '.bin', process.platform === 'win32' ? 'electron-builder.cmd' : 'electron-builder');
  execFileSync(builder, ['--win', '--projectDir', path.join(root, 'desktop')], { stdio: 'inherit', shell: process.platform === 'win32' });
}
