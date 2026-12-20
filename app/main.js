// Pangya Closet desktop app (Electron).
//
// - Serves the web app (web/: launcher, import worker, service worker, viewer) on a fixed local
//   origin, http://127.0.0.1:47651. The origin must never change: the imported client lives in the
//   browser storage (OPFS) of that origin.
// - Downloads the PangYa JP client zip from the Pangya Inventory share, resumable (.part file +
//   HTTP Range), with progress, speed and remaining time sent to the launcher page.
// - Serves the downloaded zip back to the import worker at /__client/zip (Range requests), so the
//   worker reads it like a local file.
'use strict';
const { app, BrowserWindow, ipcMain, shell, dialog, Menu } = require('electron');
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');

const PORT = 47651;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const WEB = path.join(__dirname, 'web');

// Pangya Inventory (Nextcloud public share). Public WebDAV: user = share token, empty password.
const CLIENT = {
  name: 'PangYa_Client_JP_987.zip',
  size: 3630605806,
  page: 'https://inventory.pangya.golf/s/WpHkxgfCmEKR7pX?dir=/Clients/JP',
  url: 'https://inventory.pangya.golf/public.php/webdav/Clients/JP/PangYa_Client_JP_987.zip',
  auth: 'Basic ' + Buffer.from('WpHkxgfCmEKR7pX:').toString('base64'),
};

let win = null;
const dlDir = () => path.join(app.getPath('userData'), 'client');
const zipPath = () => path.join(dlDir(), CLIENT.name);
const partPath = () => zipPath() + '.part';

if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

// ---------- local server ----------
const TYPES = {
  html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8', json: 'application/json', png: 'image/png', jpg: 'image/jpeg', ico: 'image/x-icon',
  glb: 'model/gltf-binary', svg: 'image/svg+xml', webmanifest: 'application/manifest+json', wasm: 'application/wasm',
};

function sendFile(req, res, file, type) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404); res.end('introuvable'); return; }
    const headers = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' };
    const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
    if (m) {
      const start = +m[1], end = m[2] ? Math.min(+m[2], st.size - 1) : st.size - 1;
      if (start >= st.size || end < start) { res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); res.end(); return; }
      res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 });
      if (req.method === 'HEAD') { res.end(); return; }
      fs.createReadStream(file, { start, end }).pipe(res);
    } else {
      res.writeHead(200, { ...headers, 'Content-Length': st.size });
      if (req.method === 'HEAD') { res.end(); return; }
      fs.createReadStream(file).pipe(res);
    }
  });
}

function startServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      let rel;
      try { rel = decodeURIComponent(new URL(req.url, ORIGIN).pathname); } catch (e) { res.writeHead(400); res.end(); return; }
      if (rel === '/__client/zip') return sendFile(req, res, zipPath(), 'application/zip');
      if (rel.endsWith('/')) rel += 'index.html';
      const file = path.normalize(path.join(WEB, rel));
      if (!file.startsWith(WEB + path.sep)) { res.writeHead(403); res.end(); return; }
      sendFile(req, res, file, TYPES[path.extname(file).slice(1).toLowerCase()] || 'application/octet-stream');
    });
    server.on('error', reject);
    server.listen(PORT, '127.0.0.1', () => resolve(server));
  });
}

// ---------- client download ----------
let dl = null; // { req, received, total, startedAt, speed }

const send = (ch, data) => { if (win && !win.isDestroyed()) win.webContents.send(ch, data); };
const size = (f) => { try { return fs.statSync(f).size; } catch (e) { return -1; } };

function clientState() {
  const z = size(zipPath());
  const p = size(partPath());
  return {
    name: CLIENT.name, total: CLIENT.size, page: CLIENT.page,
    ready: z === CLIENT.size, partial: Math.max(0, p),
    downloading: !!dl, folder: dlDir(),
  };
}

function freeSpace(dir) {
  try { const s = fs.statfsSync(dir); return s.bavail * s.bsize; } catch (e) { return Infinity; }
}

function startDownload() {
  if (dl) return { ok: true };
  fs.mkdirSync(dlDir(), { recursive: true });
  if (size(zipPath()) === CLIENT.size) { send('dl:done', clientState()); return { ok: true }; }
  const have = Math.max(0, size(partPath()));
  // the zip, plus about 2 GB of browser storage for the import
  const need = CLIENT.size - have + 2.2e9;
  const free = freeSpace(dlDir());
  if (free < need) return { ok: false, error: `Pas assez d'espace disque : ${(free / 1e9).toFixed(1)} Go libres, il faut environ ${(need / 1e9).toFixed(1)} Go.` };

  const state = { received: have, total: CLIENT.size, speed: 0, last: Date.now(), lastBytes: have, req: null };
  dl = state;
  const headers = { Authorization: CLIENT.auth, 'User-Agent': 'PangyaCloset' };
  if (have > 0) headers.Range = `bytes=${have}-`;
  const req = https.get(CLIENT.url, { headers }, (res) => {
    if (res.statusCode === 416 && have > 0) { // the part is already complete
      res.resume(); finish(state); return;
    }
    if (res.statusCode !== 200 && res.statusCode !== 206) {
      res.resume(); fail(state, `Le serveur a répondu ${res.statusCode}. Réessaie plus tard ou ouvre la page du lien.`); return;
    }
    const append = res.statusCode === 206;
    if (!append) state.received = 0; // the server ignored Range: start over
    const out = fs.createWriteStream(partPath(), { flags: append ? 'a' : 'w' });
    const tick = setInterval(() => progress(state), 250);
    res.on('data', (c) => { state.received += c.length; });
    res.on('error', (e) => { clearInterval(tick); out.end(); fail(state, 'Connexion coupée : ' + e.message); });
    res.pipe(out);
    out.on('finish', () => {
      clearInterval(tick);
      if (dl !== state) return; // paused or cancelled
      if (size(partPath()) >= CLIENT.size) finish(state);
      else fail(state, 'Téléchargement interrompu avant la fin. Clique sur Reprendre.');
    });
    out.on('error', (e) => { clearInterval(tick); fail(state, "Écriture impossible : " + e.message); });
  });
  req.on('error', (e) => { if (dl === state) fail(state, 'Connexion impossible : ' + e.message); });
  state.req = req;
  progress(state);
  return { ok: true };
}

function progress(s) {
  const now = Date.now();
  const dt = (now - s.last) / 1000;
  if (dt > 0) {
    const inst = (s.received - s.lastBytes) / dt;
    s.speed = s.speed ? s.speed * 0.8 + inst * 0.2 : inst;
    s.last = now; s.lastBytes = s.received;
  }
  send('dl:progress', { received: s.received, total: s.total, speed: s.speed, eta: s.speed > 0 ? (s.total - s.received) / s.speed : null });
  if (win) win.setProgressBar(s.received / s.total);
}

function finish(s) {
  if (dl !== s) return;
  dl = null;
  if (win) win.setProgressBar(-1);
  if (size(partPath()) !== CLIENT.size) { fail(s, 'Fichier téléchargé incomplet (taille inattendue). Relance le téléchargement.'); return; }
  try { fs.renameSync(partPath(), zipPath()); } catch (e) { fail(s, 'Impossible de finaliser le fichier : ' + e.message); return; }
  send('dl:done', clientState());
  if (win && !win.isFocused()) win.flashFrame(true);
}

function fail(s, text) {
  if (dl !== s) return;
  dl = null;
  try { s.req.destroy(); } catch (e) { /* closed */ }
  if (win) win.setProgressBar(1, { mode: 'error' });
  send('dl:error', { text, state: clientState() });
}

function stopDownload(cancel) {
  const s = dl;
  dl = null;
  if (s) { try { s.req.destroy(); } catch (e) { /* closed */ } }
  if (win) win.setProgressBar(-1);
  if (cancel) setTimeout(() => fs.rmSync(partPath(), { force: true }), 300);
  return clientState();
}

// ---------- app updates ----------
// The installers are published as GitHub releases (.github/workflows/release.yml). The app asks
// the GitHub API for the latest release, downloads the installer of its system into
// userData/update (size and sha256 checked), then installs it:
// - Windows: runs the NSIS installer silently (/S keeps the install folder) and quits; the
//   installer starts the new version (--force-run).
// - Linux: replaces the AppImage file the app runs from, then relaunches it.
// - macOS: the app is not signed with a Developer ID, so it cannot replace itself: it opens the
//   DMG and quits, and the user drags the app onto Applications.
const UPDATE = { owner: 'elisalien', repo: 'pangya-closet' };
const updDir = () => path.join(app.getPath('userData'), 'update');
let upd = { info: null, checkedAt: 0, req: null, file: null };

function parseVersion(v) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)/.exec(String(v || '').trim());
  return m ? [+m[1], +m[2], +m[3]] : null;
}
function newer(a, b) { // a > b
  const x = parseVersion(a), y = parseVersion(b);
  if (!x || !y) return false;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

// GET with redirects (release assets redirect to another host).
function httpsGet(url, headers, redirects = 5) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': 'PangyaCloset', ...headers } }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirects > 0) {
        res.resume();
        resolve(httpsGet(new URL(res.headers.location, url).href, headers, redirects - 1));
        return;
      }
      resolve(res);
    });
    req.on('error', reject);
    req.setTimeout(30000, () => req.destroy(new Error('délai dépassé')));
  });
}

function pickAsset(assets) {
  const plat = process.platform;
  const re = plat === 'win32' ? /^Pangya-Closet-Setup-.+\.exe$/
    : plat === 'darwin' ? new RegExp(`-mac-${process.arch}\\.dmg$`)
    : /-linux-x86_64\.AppImage$/;
  return (assets || []).find((a) => re.test(a.name)) || null;
}

// Install is possible from a packaged app; on Linux only from an AppImage.
const canInstall = () => app.isPackaged && (process.platform !== 'linux' || !!process.env.APPIMAGE);

async function checkUpdate(force) {
  if (!force && upd.info && Date.now() - upd.checkedAt < 3600e3) return upd.info;
  const res = await httpsGet(`https://api.github.com/repos/${UPDATE.owner}/${UPDATE.repo}/releases/latest`,
    { Accept: 'application/vnd.github+json' });
  let body = '';
  res.setEncoding('utf8');
  for await (const c of res) body += c;
  if (res.statusCode === 404) throw new Error('aucune version publiée');
  if (res.statusCode !== 200) throw new Error(`GitHub a répondu ${res.statusCode}`);
  const rel = JSON.parse(body);
  const version = String(rel.tag_name || '').replace(/^v/, '');
  const asset = pickAsset(rel.assets);
  upd.info = {
    current: app.getVersion(), version, page: rel.html_url,
    available: newer(version, app.getVersion()) && !!asset,
    canInstall: canInstall(), platform: process.platform,
    asset: asset && { name: asset.name, size: asset.size, url: asset.browser_download_url, digest: asset.digest || null },
  };
  upd.checkedAt = Date.now();
  return upd.info;
}

async function downloadUpdate() {
  const info = upd.info;
  if (!info || !info.available) throw new Error('aucune mise à jour à télécharger');
  if (upd.req) throw new Error('téléchargement déjà en cours');
  const a = info.asset;
  fs.mkdirSync(updDir(), { recursive: true });
  const file = path.join(updDir(), a.name);
  if (upd.file === file && size(file) === a.size) return { ok: true };
  const res = await httpsGet(a.url, { Accept: 'application/octet-stream' });
  if (res.statusCode !== 200) { res.resume(); throw new Error(`le serveur a répondu ${res.statusCode}`); }
  upd.req = res;
  const hash = require('crypto').createHash('sha256');
  const out = fs.createWriteStream(file + '.part');
  let got = 0, lastSent = 0;
  try {
    await new Promise((resolve, reject) => {
      res.on('data', (c) => {
        got += c.length; hash.update(c);
        const now = Date.now();
        if (now - lastSent > 200) { lastSent = now; send('up:progress', { received: got, total: a.size }); if (win) win.setProgressBar(got / a.size); }
      });
      res.on('error', reject);
      res.on('close', () => { if (!res.complete) reject(new Error('téléchargement annulé')); });
      out.on('error', reject);
      out.on('finish', resolve);
      res.pipe(out);
    });
  } catch (e) {
    out.destroy();
    fs.rmSync(file + '.part', { force: true });
    throw e;
  } finally {
    upd.req = null;
    if (win) win.setProgressBar(-1);
  }
  if (got !== a.size) { fs.rmSync(file + '.part', { force: true }); throw new Error('fichier incomplet'); }
  if (a.digest && /^sha256:/.test(a.digest) && a.digest.slice(7) !== hash.digest('hex')) {
    fs.rmSync(file + '.part', { force: true });
    throw new Error('empreinte du fichier incorrecte');
  }
  fs.renameSync(file + '.part', file);
  upd.file = file;
  send('up:progress', { received: got, total: a.size });
  return { ok: true };
}

function installUpdate() {
  const file = upd.file;
  if (!file || !fs.existsSync(file)) throw new Error("la mise à jour n'est pas téléchargée");
  if (!canInstall()) throw new Error("installation impossible depuis cette version de l'app");
  stopDownload(false); // the client download resumes at next launch
  if (process.platform === 'win32') {
    const { spawn } = require('child_process');
    spawn(file, ['/S', '--updated', '--force-run'], { detached: true, stdio: 'ignore' }).unref();
    setTimeout(() => app.exit(0), 300);
  } else if (process.platform === 'linux') {
    const target = process.env.APPIMAGE;
    const tmp = target + '.new';
    fs.copyFileSync(file, tmp);
    fs.chmodSync(tmp, 0o755);
    fs.renameSync(tmp, target);
    fs.rmSync(file, { force: true });
    app.relaunch({ execPath: target, args: [] });
    app.exit(0);
  } else {
    shell.openPath(file).then(() => setTimeout(() => app.exit(0), 1500));
  }
  return { ok: true };
}

ipcMain.handle('app:version', () => app.getVersion());
ipcMain.handle('update:check', async (e, force) => {
  try { return { ok: true, ...(await checkUpdate(!!force)) }; } catch (err) { return { ok: false, current: app.getVersion(), error: err.message }; }
});
ipcMain.handle('update:download', async () => {
  try { return await downloadUpdate(); } catch (err) { return { ok: false, error: err.message }; }
});
ipcMain.handle('update:cancel', () => { if (upd.req) upd.req.destroy(); return { ok: true }; });
ipcMain.handle('update:install', () => {
  try { return installUpdate(); } catch (err) { return { ok: false, error: err.message }; }
});
ipcMain.handle('update:openPage', () => shell.openExternal(upd.info && upd.info.page
  ? upd.info.page : `https://github.com/${UPDATE.owner}/${UPDATE.repo}/releases`));

ipcMain.handle('client:state', () => clientState());
ipcMain.handle('client:download', () => startDownload());
ipcMain.handle('client:pause', () => stopDownload(false));
ipcMain.handle('client:cancel', () => stopDownload(true));
ipcMain.handle('client:delete', () => { fs.rmSync(zipPath(), { force: true }); fs.rmSync(partPath(), { force: true }); return clientState(); });
ipcMain.handle('client:openPage', () => shell.openExternal(CLIENT.page));
ipcMain.handle('client:showFolder', () => { fs.mkdirSync(dlDir(), { recursive: true }); shell.openPath(dlDir()); });
ipcMain.handle('win:minimize', () => win.minimize());
ipcMain.handle('win:toggleMaximize', () => (win.isMaximized() ? win.unmaximize() : win.maximize()));
ipcMain.handle('win:toggleFullScreen', () => win.setFullScreen(!win.isFullScreen()));
ipcMain.handle('win:close', () => win.close());
ipcMain.handle('win:state', () => winState());
const winState = () => ({ maximized: win.isMaximized(), fullscreen: win.isFullScreen() });
ipcMain.handle('app:confirm', (e, msg) => dialog.showMessageBoxSync(win, { type: 'question', buttons: ['Oui', 'Annuler'], defaultId: 1, cancelId: 1, message: msg }) === 0);

// ---------- window ----------
function createWindow() {
  win = new BrowserWindow({
    width: 1600, height: 950, minWidth: 1200, minHeight: 680,
    title: 'Pangya Closet', backgroundColor: '#eef1f7', show: false,
    // no title bar (Windows and macOS): the pages draw their own controls (web/chrome.js)
    frame: false, thickFrame: true, roundedCorners: true, fullscreenable: true,
    icon: path.join(WEB, 'viewer', 'app.ico'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, backgroundThrottling: false },
  });
  win.once('ready-to-show', () => win.show());
  win.on('focus', () => win.flashFrame(false));
  for (const ev of ['maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen']) win.on(ev, () => send('win:state', winState()));
  // links to other sites open in the default browser
  win.webContents.setWindowOpenHandler(({ url }) => { if (!url.startsWith(ORIGIN)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(ORIGIN)) { e.preventDefault(); shell.openExternal(url); } });
  win.on('close', (e) => {
    if (dl && dialog.showMessageBoxSync(win, { type: 'warning', buttons: ['Quitter', 'Rester'], defaultId: 1, cancelId: 1,
      message: 'Le téléchargement du client est en cours.', detail: 'Il reprendra là où il en était au prochain lancement.' }) !== 0) e.preventDefault();
    else stopDownload(false);
  });
  win.loadURL(ORIGIN + '/');
}

const MAC = process.platform === 'darwin';
Menu.setApplicationMenu(Menu.buildFromTemplate([
  // macOS: the first menu is the app menu (About, Hide, Quit with Cmd+Q)
  ...(MAC ? [{ label: app.name, submenu: [
    { role: 'about', label: `À propos de ${app.name}` },
    { type: 'separator' },
    { role: 'hide', label: `Masquer ${app.name}` }, { role: 'hideOthers', label: 'Masquer les autres' }, { role: 'unhide', label: 'Tout afficher' },
    { type: 'separator' },
    { role: 'quit', label: `Quitter ${app.name}` },
  ] }] : []),
  { label: 'Closet', submenu: [
    { label: 'Ouvrir le Closet', accelerator: 'CmdOrCtrl+O', click: () => win && win.loadURL(ORIGIN + '/viewer/') },
    { label: 'Gérer le client du jeu…', accelerator: 'CmdOrCtrl+M', click: () => win && win.loadURL(ORIGIN + '/?manage=1') },
    { label: 'Rechercher les mises à jour…', click: () => send('up:open') },
    ...(MAC ? [{ type: 'separator' }, { label: 'Fermer la fenêtre', accelerator: 'Cmd+W', click: () => win && win.close() }]
      : [{ type: 'separator' }, { role: 'quit', label: 'Quitter' }]),
  ] },
  // macOS only gives Cmd+C / Cmd+V / Cmd+A to text fields through an Edit menu. No Undo / Redo
  // items: Cmd+Z and Cmd+Shift+Z must reach the Closet's own undo (viewer/main.js).
  ...(MAC ? [{ label: 'Édition', submenu: [
    { role: 'cut', label: 'Couper' }, { role: 'copy', label: 'Copier' }, { role: 'paste', label: 'Coller' },
    { role: 'selectAll', label: 'Tout sélectionner' },
  ] }] : []),
  { label: 'Affichage', submenu: [
    { role: 'reload', label: 'Recharger' },
    { label: 'Plein écran', accelerator: MAC ? 'Ctrl+Cmd+F' : 'F11', click: () => win && win.setFullScreen(!win.isFullScreen()) },
    { role: 'resetZoom', label: 'Zoom 100 %' }, { role: 'zoomIn', label: 'Zoom +' }, { role: 'zoomOut', label: 'Zoom −' },
    { type: 'separator' },
    { role: 'toggleDevTools', label: 'Outils de développement' },
  ] },
]));

app.whenReady().then(async () => {
  // installer of an earlier update, no longer needed
  try { fs.rmSync(updDir(), { recursive: true, force: true }); } catch (e) { /* still in use */ }
  try {
    await startServer();
  } catch (e) {
    dialog.showErrorBox('Pangya Closet', `Le port local ${PORT} est déjà utilisé par un autre programme.\n\n${e.message}`);
    app.quit();
    return;
  }
  createWindow();
});
// The app is one window: closing it quits, on macOS too (the download asks before).
app.on('window-all-closed', () => app.quit());
app.on('activate', () => { if (win && !win.isDestroyed()) win.show(); });
