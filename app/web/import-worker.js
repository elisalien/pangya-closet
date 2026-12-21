// Import worker: reads the user's own PangYa client (zip or .pak files), extracts the avatar data,
// builds icons, eye/nail masks and the manifest, and stores everything in the browser (OPFS).
// Nothing leaves the computer.
//
// Storage layout (origin private file system):
//   store-<time>.bin  all files back to back
//   index.json        { version, created, store: "<store file name>", size, files: { "<lower-case path>": [offset, length] } }
//                     (written last: no index.json = no complete import)
importScripts('lib/inflate.js', 'lib/archive.js', 'lib/convert.js', 'lib/manifest.js', 'lib/masks.js');

const WANTED = /^data\/avatar\/|^data\/pangya_jp\.iff$|^data\/ui\/shop_myroom\/fashions\//;
const PAK = /(^|\/)projectg[89][^/]*\.pak$/i;
const AV = 'data/extracted/data/avatar/';
const post = (m) => postMessage(m);
const progress = (phase, done, total, text) => post({ type: 'progress', phase, done, total, text });
const base = (n) => n.split(/[\\/]/).pop();
const byName = (a, b) => { const x = a.toLowerCase(), y = b.toLowerCase(); return x < y ? -1 : x > y ? 1 : 0; };

function fileReader(file) {
  const fr = new FileReaderSync();
  return { size: file.size, read: (off, len) => new Uint8Array(fr.readAsArrayBuffer(file.slice(off, off + len))) };
}
// a file served by the desktop app (the downloaded client zip), read with HTTP Range requests
function urlReader(url, size) {
  return {
    size,
    read(off, len) {
      if (len <= 0) return new Uint8Array(0);
      const x = new XMLHttpRequest();
      x.open('GET', url, false);
      x.responseType = 'arraybuffer';
      x.setRequestHeader('Range', `bytes=${off}-${off + len - 1}`);
      x.send();
      if (x.status !== 206 && x.status !== 200) throw new Error(`lecture du zip impossible (${x.status})`);
      const b = new Uint8Array(x.response);
      return x.status === 200 ? b.subarray(off, off + len) : b;
    },
  };
}
function handleReader(h, size) {
  return { size, read(off, len) { const b = new Uint8Array(len); h.read(b, { at: off }); return b; } };
}

onmessage = async (e) => {
  try { await run(e.data.files); } catch (err) { console.error(err); post({ type: 'error', text: err.message || String(err) }); }
};

async function run(files) {
  const root = await navigator.storage.getDirectory();
  // the current import stays usable until the new one is complete: only leftovers of failed imports go now
  let current = null;
  try { current = JSON.parse(await (await (await root.getFileHandle('index.json')).getFile()).text()).store || 'store.bin'; } catch (e) { /* none */ }
  const leftovers = async (keep) => {
    const names = [];
    for await (const name of root.keys()) if (/^store.*\.bin$|^pak\.tmp$/.test(name) && name !== keep) names.push(name);
    for (const name of names) await root.removeEntry(name).catch(() => {});
  };
  await leftovers(current);
  let storeName = `store-${Date.now()}.bin`;
  let store = await (await root.getFileHandle(storeName, { create: true })).createSyncAccessHandle();
  let pos = 0;
  const index = {};
  const put = (path, bytes) => { store.write(bytes, { at: pos }); index[path] = [pos, bytes.length]; pos += bytes.length; };
  const get = (path) => { const e = index[path]; if (!e) return null; const b = new Uint8Array(e[1]); store.read(b, { at: e[0] }); return b; };

  try {
    // ---------- 1. sources: .pak files, or the client zip ----------
    const sources = [];
    for (const f of files) {
      const name = f.webkitRelativePath || f.name;
      if (/\.zip$/i.test(f.name)) {
        const zr = f.url ? urlReader(f.url, f.size) : fileReader(f);
        for (const ent of PG.zipEntries(zr)) if (PAK.test(ent.name)) sources.push({ name: base(ent.name), size: ent.csize, zip: zr, ent });
      } else if (PAK.test(name)) sources.push({ name: base(name), size: f.size, file: f });
    }
    // later paks override earlier ones, like the client
    const seen = new Map();
    for (const s of sources) seen.set(s.name.toLowerCase(), s);
    const paks = [...seen.values()].sort((a, b) => byName(a.name, b.name));
    if (!paks.length) throw new Error('Aucun fichier ProjectG8xx/9xx .pak trouvé. Choisis le zip du client PangYa JP ou le dossier du jeu.');
    const total = paks.reduce((t, p) => t + p.size, 0);

    // loose .pak files: read every table first, so each file is written once (from the last pak that has it)
    const winner = new Map();
    if (paks.every((p) => p.file)) {
      for (const p of paks) {
        progress('extract', 0, total, `Index de ${p.name}`);
        for (const ent of PG.pakList(fileReader(p.file)).entries) winner.set(ent.path.toLowerCase(), p);
      }
    }

    // ---------- 2. extract the avatar data ----------
    let done = 0;
    let tmp = null;
    for (const p of paks) {
      let reader;
      if (p.file) reader = fileReader(p.file);
      else {
        if (!tmp) tmp = await (await root.getFileHandle('pak.tmp', { create: true })).createSyncAccessHandle();
        tmp.truncate(0);
        let n = 0;
        PG.zipExtract(p.zip, p.ent, (c) => { tmp.write(c, { at: n }); n += c.length; },
          (read) => progress('extract', done + read, total, `Décompression de ${p.name}`));
        reader = handleReader(tmp, n);
      }
      progress('extract', done, total, `Lecture de ${p.name}`);
      const { entries } = PG.pakList(reader);
      for (const ent of entries) {
        const low = ent.path.toLowerCase();
        if (!WANTED.test(low) || (winner.size && winner.get(low) !== p)) continue;
        put('data/extracted/' + low, PG.pakDecompress(ent.ftype, reader.read(ent.foff, ent.packed), ent.real).slice());
      }
      done += p.size;
      progress('extract', done, total, `${p.name} lu`);
    }
    if (tmp) { tmp.close(); await root.removeEntry('pak.tmp').catch(() => {}); }

    // zip: files replaced by later paks are still in the store; copy the live ones to a new file
    let live = 0;
    for (const e of Object.values(index)) live += e[1];
    if (live < pos * 0.95) {
      const name2 = `store-${Date.now()}-c.bin`;
      const out = await (await root.getFileHandle(name2, { create: true })).createSyncAccessHandle();
      let p2 = 0, n = 0;
      const keys = Object.keys(index).sort((a, b) => index[a][0] - index[b][0]);
      for (const k of keys) {
        const [off, len] = index[k];
        const b = new Uint8Array(len);
        store.read(b, { at: off });
        out.write(b, { at: p2 });
        index[k] = [p2, len];
        p2 += len;
        if (++n % 500 === 0) progress('extract', total, total, `Compactage (${Math.round(p2 / 1e6)} Mo)`);
      }
      store.close();
      await root.removeEntry(storeName).catch(() => {});
      store = out; storeName = name2; pos = p2;
    }
    if (!index['data/extracted/data/pangya_jp.iff']) throw new Error("pangya_jp.iff introuvable : ce n'est pas le client PangYa JP attendu.");

    // ---------- 3. shop icons ----------
    const iconPaths = Object.keys(index).filter((k) => /^data\/extracted\/data\/ui\/shop_myroom\/fashions\/[^/]+\/[^/]+\.(tga|png|jpg)$/.test(k)).sort();
    const icons = {};
    for (let i = 0; i < iconPaths.length; i++) {
      const k = iconPaths[i];
      const [folder, file] = k.split('/').slice(-2);
      const stem = file.replace(/\.[^.]+$/, '');
      try {
        const png = await thumbnail(get(k), file, 96);
        put(`data/icons/${folder}/${stem}.png`, png);
        icons[`${folder}/${stem}`] = `../data/icons/${folder}/${stem}.png`;
      } catch (err) { /* unreadable icon: skipped, like the Python tool */ }
      if (i % 100 === 0) progress('icons', i, iconPaths.length, 'Icônes des objets');
    }

    // ---------- 4. manifest ----------
    progress('manifest', 0, 1, 'Liste des personnages et des objets');
    const [fr, motions] = await Promise.all(['i18n/items.fr.json', 'i18n/motions.fr.json'].map((u) => fetch(u).then((r) => (r.ok ? r.json() : null)).catch(() => null)));
    const manifest = PG.buildManifest({ paths: Object.keys(index), read: get }, { icons, fr: fr || {}, motions: motions || undefined });
    const stats = manifest.stats; delete manifest.stats;

    // ---------- 5. iris masks ----------
    manifest.eyes = {};
    for (let i = 0; i < manifest.characters.length; i++) {
      const c = manifest.characters[i];
      progress('masks', i, manifest.characters.length * 2, 'Masques des yeux');
      const circles = PG.EYES[c.folder], fc = c.base.fc;
      if (!circles || !circles.length || !fc) continue;
      const raw = get(AV + c.folder + '/' + fc.model.toLowerCase() + '.mpet');
      if (!raw) continue;
      const model = PG.parsePet(raw, 'mpet');
      const counts = new Array(model.textures.length).fill(0);
      for (const t of model.mesh.texmap) if (t >= 0 && t < counts.length) counts[t]++;
      const tex = model.textures[counts.indexOf(Math.max(...counts))];
      const src = tex && get(AV + c.folder + '/' + tex.toLowerCase());
      if (!src) continue;
      const img = await decodeImage(src, tex);
      const name = tex.toLowerCase().replace(/\.[^.]+$/, '') + '_iris.png';
      put(`data/eyes/${c.folder}/${name}`, await encodeRgb(PG.irisMask(img, circles, PG.STYLE_EYES[c.folder]), img.w, img.h));
      manifest.eyes[`${c.folder}/${tex.toLowerCase()}`] = `../data/eyes/${c.folder}/${name}`;
    }

    // ---------- 6. fingernail masks ----------
    const nails = {};
    const tree = PG.avatarTree(Object.keys(index));
    let fi = 0;
    for (const [folder, list] of tree) {
      progress('masks', manifest.characters.length + fi++, manifest.characters.length + tree.size, 'Masques des ongles');
      for (const f of list.filter((x) => /_hn_def.*\.(mpet|pet)$/.test(x))) {
        const res = PG.petToGlb(get(AV + folder + '/' + f), f.split('.').pop(), f);
        for (const [tex, tris] of Object.entries(PG.fingertips(res))) {
          if (!tris.length) continue;
          let src = get(AV + folder + '/' + tex);
          if (!src) { const k = Object.keys(index).find((p) => p.startsWith(AV) && p.endsWith('/' + tex)); src = k && get(k); }
          if (!src) continue;
          const img = await decodeImage(src, tex);
          const mask = PG.nailMask(img, tris);
          if (!mask) continue;
          const name = tex.replace(/\.[^.]+$/, '') + '_nail.png';
          put(`data/nails/${folder}/${name}`, await encodeMask(mask, img.w, img.h));
          nails[`${folder}/${tex}`] = `../data/nails/${folder}/${name}`;
        }
      }
    }
    put('data/nails/index.json', new TextEncoder().encode(JSON.stringify(nails)));
    put('viewer/manifest.json', new TextEncoder().encode(JSON.stringify(manifest)));

    // ---------- 7. commit ----------
    store.flush();
    store.close();
    const ih = await (await root.getFileHandle('index.json', { create: true })).createSyncAccessHandle();
    const json = new TextEncoder().encode(JSON.stringify({ version: 1, created: new Date().toISOString(), store: storeName, size: pos, files: index }));
    ih.truncate(0); ih.write(json, { at: 0 }); ih.flush(); ih.close();
    await leftovers(storeName);
    const items = manifest.characters.reduce((t, c) => t + Object.values(c.slots).reduce((s, v) => s + v.length, 0), 0);
    post({ type: 'done', characters: manifest.characters.length, items, size: pos, skipped: stats.skipped });
  } catch (err) {
    try { store.close(); } catch (e) { /* already closed */ }
    await leftovers(current);
    throw err;
  }
}

// ---------- images ----------
async function decodeImage(bytes, name) {
  if (/\.tga$/i.test(name)) return PG.decodeTga(bytes);
  const bmp = await createImageBitmap(new Blob([bytes]), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0);
  const d = ctx.getImageData(0, 0, bmp.width, bmp.height);
  bmp.close();
  return { w: d.width, h: d.height, data: d.data };
}

async function toPng(canvas) { return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer()); }

async function encodeMask(mask, w, h) {
  const c = new OffscreenCanvas(w, h);
  const d = new ImageData(w, h);
  for (let i = 0; i < w * h; i++) { d.data[i * 4] = d.data[i * 4 + 1] = d.data[i * 4 + 2] = mask[i]; d.data[i * 4 + 3] = 255; }
  c.getContext('2d').putImageData(d, 0, 0);
  return toPng(c);
}

// an RGBA image (Uint8ClampedArray) as PNG
async function encodeRgb(data, w, h) {
  const c = new OffscreenCanvas(w, h);
  c.getContext('2d').putImageData(new ImageData(data, w, h), 0, 0);
  return toPng(c);
}

// same size rule as PIL's Image.thumbnail
async function thumbnail(bytes, name, size) {
  const img = await decodeImage(bytes, name);
  let w = img.w, h = img.h;
  if (w > size || h > size) {
    if (w >= h) { h = Math.max(1, Math.round(h * size / w)); w = size; } else { w = Math.max(1, Math.round(w * size / h)); h = size; }
  }
  const bmp = await createImageBitmap(new ImageData(img.data, img.w, img.h), { resizeWidth: w, resizeHeight: h, resizeQuality: 'high', premultiplyAlpha: 'none' });
  const c = new OffscreenCanvas(w, h);
  c.getContext('2d').drawImage(bmp, 0, 0);
  bmp.close();
  return toPng(c);
}
