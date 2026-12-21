// Service worker: serves the imported client data from the browser storage (OPFS) under data/ and
// viewer/manifest.json (except data/hair and data/clothes, files of the app), and converts models (.pet/.mpet/.bpet -> .glb) and animations (.apet) on request.
importScripts('lib/inflate.js', 'lib/archive.js', 'lib/convert.js');

const TYPES = { glb: 'model/gltf-binary', json: 'application/json', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg' };
const AV = 'data/extracted/data/avatar/';
let state = null;
const glbCache = new Map(); // small LRU of converted files

async function load() {
  if (state) return state;
  state = (async () => {
    const root = await navigator.storage.getDirectory();
    try {
      const idx = JSON.parse(await (await (await root.getFileHandle('index.json')).getFile()).text());
      const file = await (await root.getFileHandle(idx.store || 'store.bin')).getFile();
      return { files: idx.files, file };
    } catch (e) { return { files: null }; }
  })();
  return state;
}

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('message', (e) => {
  if (e.data === 'reset') { state = null; glbCache.clear(); }
});

self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (u.origin !== location.origin) return;
  const scope = new URL(self.registration.scope).pathname;
  if (!u.pathname.startsWith(scope)) return;
  let rel;
  try { rel = decodeURIComponent(u.pathname.slice(scope.length)).toLowerCase(); } catch (err) { return; }
  // data/hair, data/clothes and data/region_items ship with the app: the server answers them
  if (/^data\/(hair|clothes|region_items)\//.test(rel)) return;
  if (rel === 'viewer/manifest.json' || rel.startsWith('data/')) e.respondWith(serve(rel));
});

const notFound = () => new Response('introuvable', { status: 404 });
const reply = (body, rel) => new Response(body, { headers: { 'Content-Type': TYPES[rel.split('.').pop()] || 'application/octet-stream', 'Cache-Control': 'no-store' } });

async function read(s, path) {
  const e = s.files[path];
  return e ? new Uint8Array(await s.file.slice(e[0], e[0] + e[1]).arrayBuffer()) : null;
}

async function serve(rel) {
  const s = await load();
  if (!s.files) return notFound();
  if (s.files[rel]) return reply(s.file.slice(s.files[rel][0], s.files[rel][0] + s.files[rel][1]), rel);
  let m;
  if ((m = /^data\/glb\/(.+)\.glb$/.exec(rel))) {
    return cached(rel, async () => {
      for (const ext of ['mpet', 'pet', 'bpet']) {
        const raw = await read(s, AV + m[1] + '.' + ext);
        if (raw) return PG.petToGlb(raw, ext, m[1].split('/').pop() + '.' + ext).glb;
      }
      return null;
    });
  }
  if ((m = /^data\/anim\/(.+)\.anim\.glb$/.exec(rel))) {
    return cached(rel, async () => {
      const raw = await read(s, AV + m[1] + '.apet');
      return raw && PG.apetToGlb(raw);
    });
  }
  return notFound();
}

async function cached(rel, make) {
  let p = glbCache.get(rel);
  if (!p) {
    p = make();
    glbCache.set(rel, p);
    if (glbCache.size > 300) glbCache.delete(glbCache.keys().next().value);
    // animation sets weigh 20-50 MB: keep only the last two
    const anims = [...glbCache.keys()].filter((k) => k.startsWith('data/anim/'));
    for (const k of anims.slice(0, Math.max(0, anims.length - 2))) glbCache.delete(k);
  }
  try {
    const out = await p;
    if (!out) { glbCache.delete(rel); return notFound(); }
    return reply(out, rel);
  } catch (err) {
    glbCache.delete(rel);
    return new Response('conversion impossible : ' + err.message, { status: 500 });
  }
}
