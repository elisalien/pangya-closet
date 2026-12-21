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
const { app, BrowserWindow, ipcMain, shell, dialog, Menu, net, screen, systemPreferences } = require('electron');
const http = require('http');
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

// ---------- GPU compatibility ----------
// Recent Chromium no longer falls back to software WebGL by itself: without these, VMs, remote
// desktops, blocklisted drivers and machines without a GPU get no WebGL at all. The app only loads
// its own local pages, so SwiftShader is safe here.
app.commandLine.appendSwitch('enable-unsafe-swiftshader');
app.disableDomainBlockingFor3DAPIs();
// After repeated GPU process crashes the app restarts without hardware acceleration
// (userData/gpu.json); the viewer then runs on software WebGL, slower but usable.
const gpuFile = () => path.join(app.getPath('userData'), 'gpu.json');
function gpuPrefs() { try { return JSON.parse(fs.readFileSync(gpuFile(), 'utf8')); } catch (e) { return {}; } }
function setGpuPrefs(p) { try { fs.mkdirSync(path.dirname(gpuFile()), { recursive: true }); fs.writeFileSync(gpuFile(), JSON.stringify(p)); } catch (e) { /* read-only */ } }
if (gpuPrefs().noGpu) app.disableHardwareAcceleration();
let gpuCrashes = 0;
app.on('child-process-gone', (e, d) => {
  if (d.type !== 'GPU' || d.reason === 'clean-exit') return;
  if (++gpuCrashes < 3 || gpuPrefs().noGpu) return;
  setGpuPrefs({ ...gpuPrefs(), noGpu: true });
  dialog.showMessageBoxSync({ type: 'warning', message: 'La carte graphique a planté plusieurs fois.',
    detail: "Pangya Closet redémarre en mode compatibilité (sans accélération graphique). Mets à jour le pilote graphique puis désactive ce mode dans les réglages de l'app." });
  app.relaunch(); app.exit(0);
});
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
    // Revalidated on each load (304 when unchanged), so the browser keeps its compiled code cache.
    const mod = st.mtime.toUTCString();
    const headers = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache', 'Last-Modified': mod };
    if (!req.headers.range && req.headers['if-modified-since'] === mod) { res.writeHead(304, headers); res.end(); return; }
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
      if (rel === '/api/spout' && req.method === 'GET') return json(res, 200, spoutInfo());
      if (rel === '/api/restart' && req.method === 'POST') {
        if (req.headers.origin && req.headers.origin !== ORIGIN) { res.writeHead(403); res.end(); return; }
        spoutRestart();
        return json(res, 202, { restarting: true });
      }
      if (rel.endsWith('/')) rel += 'index.html';
      const file = path.normalize(path.join(WEB, rel));
      if (!file.startsWith(WEB + path.sep)) { res.writeHead(403); res.end(); return; }
      sendFile(req, res, file, TYPES[path.extname(file).slice(1).toLowerCase()] || 'application/octet-stream');
    });
    server.on('error', reject);
    server.on('upgrade', spoutUpgrade);
    server.listen(PORT, '127.0.0.1', () => resolve(server));
  });
}
const json = (res, code, obj) => {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
};

// ---------- Spout output (Windows) ----------
// Same protocol as tools/serve.py, so the viewer is unchanged: GET /api/spout tells it the output
// is there, its frames come over WebSockets on this server (binary: uint32 width, uint32 height
// with flags, uint32 frame number, then RGBA), and native/spout (spout.node, SpoutDX) publishes
// the newest one as the Spout sender "Pangya Closet". The sender is created on the first
// connection and kept until the app quits, so receivers keep the source between two outputs.
const SPOUT_NAME = 'Pangya Closet';
const spoutOut = { lib: null, error: null, open: false, clients: new Map(), session: null, seq: 0, wss: null };
if (process.platform === 'win32') {
  try {
    // native modules cannot load from inside app.asar: electron-builder unpacks them (asarUnpack)
    const file = path.join(__dirname, 'native', 'spout', 'bin', `spout-win32-${process.arch}.node`).replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
    spoutOut.lib = require(file);
  } catch (e) { spoutOut.error = e.message; }
} else spoutOut.error = 'Spout existe seulement sous Windows';

function spoutInfo() {
  if (!spoutOut.lib) return { spout: false, error: spoutOut.error };
  const st = spoutOut.lib.stats();
  if (st.error) return { spout: false, error: st.error };
  return { spout: true, ready: true, port: PORT, name: st.name || SPOUT_NAME, clients: spoutOut.clients.size,
    received: st.received || 0, sent: st.sent || 0, skipped: st.skipped || 0, fps: Math.round((st.fps || 0) * 10) / 10 };
}

// The "Redémarrer le serveur" button: a fresh sender (same name), the viewer reconnects.
function spoutRestart() {
  for (const ws of spoutOut.clients.keys()) ws.close(1012, 'restart');
  if (spoutOut.open) spoutOut.lib.close();
  spoutOut.open = false;
}

// While a viewer sends, the window keeps full speed when minimized or behind other windows.
function spoutThrottle() {
  if (win && !win.isDestroyed()) win.webContents.setBackgroundThrottling(spoutOut.clients.size === 0);
}

function spoutUpgrade(req, socket, head) {
  // only the app's own pages may send (a page of another site must not reach the sender)
  if (!spoutOut.lib || req.headers.origin !== ORIGIN) { socket.destroy(); return; }
  if (!spoutOut.wss) {
    const { WebSocketServer } = require('ws');
    spoutOut.wss = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: 8192 * 8192 * 4 + 12 });
  }
  spoutOut.wss.handleUpgrade(req, socket, head, (ws) => spoutConnection(ws, req));
}

function spoutConnection(ws, req) {
  if (!spoutOut.open) { spoutOut.lib.open(SPOUT_NAME); spoutOut.open = true; }
  // one viewer at a time: a newer one replaces the older ones. A viewer opens several sockets
  // with the same ?session= and numbers its frames across them.
  let session;
  try { session = new URL(req.url, ORIGIN).searchParams.get('session'); } catch (e) { /* none */ }
  session = session || Math.random().toString(36).slice(2);
  for (const [old, s] of spoutOut.clients) if (s !== session) old.close(4000, 'replaced by another viewer');
  if (spoutOut.session !== session) { spoutOut.session = session; spoutOut.seq = 0; }
  spoutOut.clients.set(ws, session);
  spoutThrottle();
  ws.on('message', (msg, isBinary) => {
    if (!isBinary || msg.length < 8) return;
    const w = msg.readUInt32LE(0);
    let h = msg.readUInt32LE(4);
    const topDown = !!(h & 0x80000000); // bit 31: rows already top row first
    let size = 8;
    if (h & 0x40000000) { // bit 30: a frame number follows
      size = 12;
      if (msg.length < size) return;
      const seq = msg.readUInt32LE(8);
      if (seq <= spoutOut.seq) return; // overtaken by a newer frame on another socket
      spoutOut.seq = seq;
    }
    h &= 0x3FFFFFFF;
    if (!w || !h || w > 8192 || h > 8192 || msg.length !== size + w * h * 4) return;
    spoutOut.lib.push(msg.subarray(size), w, h, topDown);
  });
  ws.on('close', () => { spoutOut.clients.delete(ws); spoutThrottle(); });
  ws.on('error', () => ws.terminate());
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

// GET through Chromium's network stack: follows the system proxy (PAC included), the OS
// certificate store and redirects. Returns { req, res }: `res` resolves with the response (a
// readable stream). A connection that sends nothing for `idle` ms fails with 'délai dépassé'.
function netGet(url, headers, idle = 60000) {
  const req = net.request({ url, redirect: 'follow' });
  req.setHeader('User-Agent', 'PangyaCloset');
  for (const [k, v] of Object.entries(headers || {})) req.setHeader(k, v);
  const res = new Promise((resolve, reject) => {
    let timer = null, response = null;
    const stop = () => clearTimeout(timer);
    const arm = () => {
      stop();
      timer = setTimeout(() => {
        const e = new Error('délai dépassé');
        req.abort();
        if (response) response.emit('error', e); else reject(e);
      }, idle);
    };
    req.on('response', (r) => {
      response = r; arm();
      r.on('data', arm);
      r.on('end', stop);
      r.on('error', stop);
      r.on('aborted', () => { stop(); r.emit('error', new Error('connexion coupée')); });
      resolve(r);
    });
    req.on('error', (e) => { stop(); reject(e); });
    req.on('abort', stop);
    arm();
  });
  req.end();
  return { req, res };
}

// The client download resumes by itself (HTTP Range) after a network drop, up to RETRIES times.
const RETRIES = 6;

function startDownload() {
  if (dl) return { ok: true };
  fs.mkdirSync(dlDir(), { recursive: true });
  if (size(zipPath()) === CLIENT.size) { send('dl:done', clientState()); return { ok: true }; }
  const have = Math.max(0, size(partPath()));
  // the zip, plus about 2 GB of browser storage for the import
  const need = CLIENT.size - have + 2.2e9;
  const free = freeSpace(dlDir());
  if (free < need) return { ok: false, error: `Pas assez d'espace disque : ${(free / 1e9).toFixed(1)} Go libres, il faut environ ${(need / 1e9).toFixed(1)} Go.` };
  const state = { received: have, total: CLIENT.size, speed: 0, last: Date.now(), lastBytes: have, req: null, tries: 0, tick: null };
  dl = state;
  state.tick = setInterval(() => progress(state), 250);
  request(state);
  progress(state);
  return { ok: true };
}

function request(state) {
  const have = Math.max(0, size(partPath()));
  state.received = have;
  const headers = { Authorization: CLIENT.auth };
  if (have > 0) headers.Range = `bytes=${have}-`;
  const { req, res: pending } = netGet(CLIENT.url, headers);
  state.req = req;
  const retry = (text) => {
    if (dl !== state) return;
    if (++state.tries > RETRIES) { fail(state, text); return; }
    setTimeout(() => { if (dl === state) request(state); }, Math.min(30000, 2000 * 2 ** (state.tries - 1)));
  };
  pending.then((res) => {
    if (dl !== state) { req.abort(); return; }
    if (res.statusCode === 416 && have > 0) { res.resume(); finish(state); return; } // the part is already complete
    if (res.statusCode >= 500) { res.resume(); retry(`Le serveur a répondu ${res.statusCode}. Réessaie plus tard ou ouvre la page du lien.`); return; }
    if (res.statusCode !== 200 && res.statusCode !== 206) {
      res.resume(); fail(state, `Le serveur a répondu ${res.statusCode}. Réessaie plus tard ou ouvre la page du lien.`); return;
    }
    const append = res.statusCode === 206;
    if (!append) state.received = 0; // the server ignored Range: start over
    const out = fs.createWriteStream(partPath(), { flags: append ? 'a' : 'w' });
    let broken = null;
    res.on('data', (c) => { state.received += c.length; state.tries = 0; });
    res.on('error', (e) => { broken = e; out.end(); });
    res.pipe(out);
    out.on('finish', () => {
      if (dl !== state) return; // paused or cancelled
      if (size(partPath()) >= CLIENT.size) finish(state);
      else retry('Connexion coupée' + (broken ? ' : ' + broken.message : '') + '. Clique sur Reprendre.');
    });
    out.on('error', (e) => fail(state, 'Écriture impossible : ' + e.message));
  }, (e) => retry('Connexion impossible : ' + e.message));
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
  clearInterval(s.tick);
  if (win) win.setProgressBar(-1);
  if (size(partPath()) !== CLIENT.size) { fail(s, 'Fichier téléchargé incomplet (taille inattendue). Relance le téléchargement.'); return; }
  try { fs.renameSync(partPath(), zipPath()); } catch (e) { fail(s, 'Impossible de finaliser le fichier : ' + e.message); return; }
  send('dl:done', clientState());
  if (win && !win.isFocused()) win.flashFrame(true);
}

function fail(s, text) {
  if (dl !== s) return;
  dl = null;
  clearInterval(s.tick);
  try { s.req.abort(); } catch (e) { /* closed */ }
  if (win) win.setProgressBar(1, { mode: 'error' });
  send('dl:error', { text, state: clientState() });
}

function stopDownload(cancel) {
  const s = dl;
  dl = null;
  if (s) { clearInterval(s.tick); try { s.req.abort(); } catch (e) { /* closed */ } }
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

function pickAsset(assets) {
  const plat = process.platform;
  // an x64 build emulated on an ARM machine (Rosetta, Windows on ARM) moves to the native build
  const arch = app.runningUnderARM64Translation ? 'arm64' : process.arch;
  const re = plat === 'win32' ? (arch === 'arm64' ? /^Pangya-Closet-arm64-Setup-.+\.exe$/ : /^Pangya-Closet-Setup-.+\.exe$/)
    : plat === 'darwin' ? new RegExp(`-mac-${arch}\\.dmg$`)
    : /-linux-x86_64\.AppImage$/;
  return (assets || []).find((a) => re.test(a.name)) || null;
}

// Install is possible from a packaged app; on Linux only from an AppImage.
const canInstall = () => app.isPackaged && (process.platform !== 'linux' || !!process.env.APPIMAGE);

async function checkUpdate(force) {
  if (!force && upd.info && Date.now() - upd.checkedAt < 3600e3) return upd.info;
  const res = await netGet(`https://api.github.com/repos/${UPDATE.owner}/${UPDATE.repo}/releases/latest`,
    { Accept: 'application/vnd.github+json' }, 30000).res;
  let body = '';
  for await (const c of res) body += c.toString('utf8');
  if (res.statusCode === 404) throw new Error('aucune version publiée');
  if (res.statusCode === 403 || res.statusCode === 429) throw new Error('GitHub limite les vérifications depuis ce réseau, réessaie dans une heure');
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
  const { req, res: pending } = netGet(a.url, { Accept: 'application/octet-stream' }, 30000);
  upd.req = req;
  let res;
  try { res = await pending; } catch (e) { upd.req = null; throw e; }
  if (res.statusCode !== 200) { upd.req = null; res.resume(); throw new Error(`le serveur a répondu ${res.statusCode}`); }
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
      req.on('abort', () => reject(new Error('téléchargement annulé')));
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

async function installUpdate() {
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
    try {
      await fs.promises.copyFile(file, tmp);
      await fs.promises.chmod(tmp, 0o755);
      await fs.promises.rename(tmp, target);
    } catch (e) {
      fs.rmSync(tmp, { force: true });
      if (['EACCES', 'EPERM', 'EROFS'].includes(e.code)) {
        shell.showItemInFolder(file);
        throw new Error(`le dossier de l'app (${path.dirname(target)}) est en lecture seule : remplace le fichier AppImage à la main par celui qui vient de s'ouvrir`);
      }
      throw e;
    }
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
ipcMain.handle('update:cancel', () => { if (upd.req) upd.req.abort(); return { ok: true }; });
ipcMain.handle('update:install', async () => {
  try { return await installUpdate(); } catch (err) { return { ok: false, error: err.message }; }
});
ipcMain.handle('update:openPage', () => shell.openExternal(upd.info && upd.info.page
  ? upd.info.page : `https://github.com/${UPDATE.owner}/${UPDATE.repo}/releases`));

ipcMain.handle('gpu:get', () => ({ noGpu: !!gpuPrefs().noGpu }));
ipcMain.handle('gpu:set', (e, noGpu) => { setGpuPrefs({ ...gpuPrefs(), noGpu: !!noGpu }); app.relaunch(); app.exit(0); });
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
  // never bigger than the screen (1366x768 laptops at 125 % only give about 1090x610)
  const wa = screen.getPrimaryDisplay().workAreaSize;
  const small = wa.width < 1600 || wa.height < 950;
  win = new BrowserWindow({
    width: Math.min(1600, wa.width), height: Math.min(950, wa.height),
    minWidth: Math.min(1000, wa.width), minHeight: Math.min(600, wa.height),
    title: 'Pangya Closet', backgroundColor: '#eef1f7', show: false,
    // no title bar (Windows and macOS): the pages draw their own controls (web/chrome.js)
    frame: false, thickFrame: true, roundedCorners: true, fullscreenable: true,
    icon: path.join(WEB, 'viewer', 'app.ico'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true },
  });
  win.once('ready-to-show', () => { if (small) win.maximize(); win.show(); });
  // Permissions (VTuber mode: microphone and webcam, storage, clipboard…) only for the app's own
  // pages. On macOS the system asks once for the camera and the microphone (Info.plist texts).
  win.webContents.session.setPermissionRequestHandler(async (wc, perm, cb, details) => {
    if (!(details.requestingUrl || '').startsWith(ORIGIN)) return cb(false);
    if (perm === 'media' && MAC) {
      for (const t of details.mediaTypes || []) {
        const kind = t === 'video' ? 'camera' : t === 'audio' ? 'microphone' : null;
        if (kind && systemPreferences.getMediaAccessStatus(kind) !== 'granted'
            && !(await systemPreferences.askForMediaAccess(kind).catch(() => false))) return cb(false);
      }
    }
    cb(true);
  });
  // a crashed or killed page (out of memory, GPU reset) reloads instead of staying blank
  win.webContents.on('render-process-gone', (e, d) => {
    if (d.reason === 'clean-exit') return;
    const r = dialog.showMessageBoxSync(win, { type: 'error', buttons: ['Recharger', 'Quitter'], defaultId: 0, cancelId: 1,
      message: "La page de l'app s'est arrêtée (" + d.reason + ').', detail: 'Recharger rouvre le Closet. Pense à enregistrer tes looks dans l\'onglet Looks.' });
    if (r === 0) win.reload(); else app.quit();
  });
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
// frees the Spout sender name right away (a receiver then shows the source as gone)
app.on('will-quit', () => { if (spoutOut.open) spoutOut.lib.close(); });
app.on('activate', () => { if (win && !win.isDestroyed()) win.show(); });
