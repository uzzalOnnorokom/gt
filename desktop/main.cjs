// The desktop app (Electron): the same React build as the site and the Android app, in its own window, with the
// question bank on this computer. Everything the app keeps (the local database in OPFS, settings, the OCR cache)
// lives in a data folder the user picks on first start and may move later (Data folder, under the menu).
// Requests go to the site with a bearer token, as in the Android app. Google does not sign in inside an app's own
// window, so signing in opens the site in the browser, which hands back a one-time code (migration 0022).

const { app, BrowserWindow, dialog, ipcMain, net, protocol, session, shell } = require('electron');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const SERVER = process.env.EXAMGHOR_SERVER || 'https://examghor.govt-it-exam.workers.dev';
// The app's own pages are served at examghor-app://app/, a fixed origin, so its stored data stays its own.
const SCHEME = 'examghor-app';
const ORIGIN = `${SCHEME}://app`;
// The browser opens examghor://signed-in?code=… after signing in.
const LINK = 'examghor';
const WEB = path.join(__dirname, 'web');

protocol.registerSchemesAsPrivileged([{
  scheme: SCHEME,
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, codeCache: true },
}]);

// A test (EXAMGHOR_CONFIG) runs beside an installed app: its own app folder, so its own one-instance lock.
if (process.env.EXAMGHOR_CONFIG) app.setPath('userData', path.join(path.dirname(process.env.EXAMGHOR_CONFIG), 'electron'));
if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}
// Registered by the installed app; tests (EXAMGHOR_TEST_SIGN_IN) leave the computer's settings alone.
if (!process.env.EXAMGHOR_TEST_SIGN_IN) {
  if (process.defaultApp) app.setAsDefaultProtocolClient(LINK, process.execPath, [path.resolve(process.argv[1])]);
  else app.setAsDefaultProtocolClient(LINK);
}

// Where the data folder is: a small file in the user's app data, the one place that never moves.
const CONFIG = process.env.EXAMGHOR_CONFIG || path.join(app.getPath('appData'), 'ExamGhor', 'desktop.json');
const readConfig = () => {
  try {
    return JSON.parse(fs.readFileSync(CONFIG, 'utf8'));
  } catch {
    return {};
  }
};
const writeConfig = (config) => {
  fs.mkdirSync(path.dirname(CONFIG), { recursive: true });
  fs.writeFileSync(CONFIG, JSON.stringify(config, null, 2));
};
// The browser profile (database, settings, caches) inside the chosen folder.
const profileOf = (dataDir) => path.join(dataDir, 'profile');
const defaultDataDir = () => path.join(app.getPath('documents'), 'ExamGhor Data');

let win = null;
let ses = null;
let dataDir = '';

async function askDataDir(first) {
  if (first) {
    const { response } = await dialog.showMessageBox({
      type: 'question',
      title: 'পরীক্ষাঘর',
      message: 'প্রশ্ন ব্যাংক আর তোমার ফল কোথায় থাকবে?',
      detail: `পরামর্শ: ${defaultDataDir()}\nপরে মেনুর "ডেটা ফোল্ডার" থেকে বদলাতে পারবে।`,
      buttons: ['এখানেই রাখো', 'অন্য ফোল্ডার বাছো'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });
    if (response === 0) return defaultDataDir();
  }
  const picked = await dialog.showOpenDialog(win ?? undefined, {
    title: 'ডেটা ফোল্ডার বাছো',
    defaultPath: dataDir || app.getPath('documents'),
    properties: ['openDirectory', 'createDirectory'],
  });
  if (picked.canceled || !picked.filePaths[0]) return first ? defaultDataDir() : null;
  return picked.filePaths[0];
}

/** A move asked for last time: the profile is copied while nothing uses it, then the old one is removed. */
function finishMove(config) {
  const { from, to } = config.move;
  delete config.move;
  try {
    if (fs.existsSync(profileOf(from))) fs.cpSync(profileOf(from), profileOf(to), { recursive: true, force: true });
    config.dataDir = to;
    writeConfig(config);
    fs.rmSync(profileOf(from), { recursive: true, force: true });
  } catch (error) {
    config.dataDir = from;
    writeConfig(config);
    dialog.showErrorBox('পরীক্ষাঘর', `ডেটা নতুন ফোল্ডারে নেওয়া যায়নি, আগের জায়গাতেই আছে।\n${error.message}`);
  }
}

const folderSize = (dir) => {
  let bytes = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    try {
      bytes += entry.isDirectory() ? folderSize(full) : fs.statSync(full).size;
    } catch {
      // A file the browser holds open; skip it.
    }
  }
  return bytes;
};

// Signing in: one at a time; the browser's answer comes back as examghor://signed-in?….
let signing = null;
async function handleLink(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return;
  }
  if (parsed.hostname !== 'signed-in' || !signing) return;
  const { verifier, resolve } = signing;
  signing = null;
  win?.show();
  win?.focus();
  const error = parsed.searchParams.get('error');
  if (error) return resolve({ error });
  try {
    const response = await net.fetch(`${SERVER}/auth/desktop/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: parsed.searchParams.get('code'), verifier }),
    });
    const data = await response.json().catch(() => ({}));
    resolve(response.ok ? { token: data.token } : { error: data.error ?? 'failed' });
  } catch {
    resolve({ error: 'offline' });
  }
}

app.on('second-instance', (_event, argv) => {
  const link = argv.find((a) => a.startsWith(`${LINK}://`));
  if (link) handleLink(link);
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});

ipcMain.handle('desktop:sign-in', async () => {
  signing?.resolve({ error: 'cancelled' });
  const verifier = crypto.randomBytes(48).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  const result = new Promise((resolve) => {
    signing = { verifier, resolve };
    // Given up after ten minutes, like the site's own sign-in.
    setTimeout(() => {
      if (signing?.verifier === verifier) {
        signing = null;
        resolve({ error: 'cancelled' });
      }
    }, 10 * 60 * 1000);
  });
  // EXAMGHOR_TEST_SIGN_IN: tests get the challenge instead of a browser opening.
  if (process.env.EXAMGHOR_TEST_SIGN_IN) fs.writeFileSync(process.env.EXAMGHOR_TEST_SIGN_IN, challenge);
  else await shell.openExternal(`${SERVER}/auth/google/login?desktop=${challenge}`);
  return result;
});
ipcMain.handle('desktop:cancel-sign-in', () => {
  signing?.resolve({ error: 'cancelled' });
  signing = null;
});
ipcMain.handle('desktop:data-info', () => ({ dir: dataDir, bytes: folderSize(profileOf(dataDir)), version: app.getVersion() }));
ipcMain.handle('desktop:open-data-dir', () => shell.openPath(dataDir));
ipcMain.handle('desktop:change-data-dir', async () => {
  const to = await askDataDir(false);
  if (!to || path.resolve(to) === path.resolve(dataDir)) return { changed: false };
  const { response } = await dialog.showMessageBox(win, {
    type: 'question',
    title: 'পরীক্ষাঘর',
    message: 'ডেটা নতুন ফোল্ডারে নেবে?',
    detail: `${dataDir}\n→ ${to}\n\napp বন্ধ হয়ে আবার খুলবে, আর সব ডেটা নতুন ফোল্ডারে চলে যাবে।`,
    buttons: ['নাও', 'থাক'],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  });
  if (response !== 0) return { changed: false };
  writeConfig({ ...readConfig(), move: { from: dataDir, to } });
  // Everything held in memory reaches the disk before the folder is copied on the next start.
  ses?.flushStorageData();
  app.relaunch();
  app.quit();
  return { changed: true };
});

// The app's files, from the web folder; any other path is the app itself (the router uses #/…).
function serve(request) {
  const { pathname } = new URL(request.url);
  const file = path.normalize(path.join(WEB, decodeURIComponent(pathname)));
  const inside = file.startsWith(WEB + path.sep);
  const target = inside && fs.existsSync(file) && fs.statSync(file).isFile() ? file : path.join(WEB, 'index.html');
  return net.fetch(pathToFileURL(target).toString());
}

app.whenReady().then(async () => {
  let config = readConfig();
  if (config.move) {
    finishMove(config);
    config = readConfig();
  }
  if (process.env.EXAMGHOR_DATA_DIR) config.dataDir = process.env.EXAMGHOR_DATA_DIR;
  if (!config.dataDir) {
    config.dataDir = await askDataDir(true);
    writeConfig(config);
  }
  dataDir = config.dataDir;
  fs.mkdirSync(profileOf(dataDir), { recursive: true });

  ses = session.fromPath(profileOf(dataDir));
  ses.protocol.handle(SCHEME, serve);

  win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 360,
    title: 'পরীক্ষাঘর',
    icon: path.join(__dirname, 'build', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: { session: ses, preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true },
  });
  // Links to other sites open in the browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(ORIGIN)) {
      event.preventDefault();
      if (/^https?:/.test(url)) shell.openExternal(url);
    }
  });
  win.on('closed', () => {
    win = null;
  });
  await win.loadURL(`${ORIGIN}/index.html`);

  // Opened by a sign-in link while the app was closed.
  const link = process.argv.find((a) => a.startsWith(`${LINK}://`));
  if (link) handleLink(link);
});

app.on('window-all-closed', () => {
  ses?.flushStorageData();
  app.quit();
});

// The site and its sign-in the page needs to know about.
ipcMain.on('desktop:server', (event) => {
  event.returnValue = SERVER;
});
