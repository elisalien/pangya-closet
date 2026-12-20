// Builds viewer/manifest.json from the extracted client data (port of tools/build_manifest.py).
// store: { paths: [lower-case path, ...], read(path) -> Uint8Array }
// Paths in the manifest are relative to viewer/ and are served by the service worker.
(function (PG) {
  'use strict';
  const AV = 'data/extracted/data/avatar/';
  const IMG_EXT = ['.jpg', '.dds', '.tga', '.png', '.bmp'];
  const INTL = {
    male: 'Nuri', female: 'Hana', a_azer: 'Azer', c_cesillia: 'Cecilia', d_max: 'Max',
    e_kooh: 'Kooh', g_arin: 'Arin', h_kaz: 'Kaz', i_lucia: 'Lucia', j_nell: 'Nell',
    k_spika: 'Spika', mm_nuri: 'Nuri R', ff_hana: 'Hana R', cc_cesillia: 'Cecilia R',
  };
  const REPLACES = { hair: 'ha', top: 'ts', bottom: 'pv', gloves: 'hn', shoes: 'ft' };

  function slotFor(code, model) {
    const m = model.toLowerCase();
    if (code === 'ha') return /^[a-z]+_ha_a/.test(m) ? 'hat' : 'hair';
    if (code === 'fc') return /^[a-z]+_fc_a/.test(m) ? 'face_acc' : 'face';
    return { ts: 'top', pv: 'bottom', hn: 'gloves', ft: 'shoes', wi: 'back', tl: 'back', hb: 'hair' }[code] || 'accessory';
  }
  const codeOf = (model) => { const p = model.toLowerCase().split('_'); return p.length > 1 ? p[1] : ''; };
  const hidesOf = (model) => [...model.matchAll(/!([a-zA-Z]+)/g)].map((m) => m[1].toLowerCase());
  const stemOf = (model) => model.toLowerCase().replace(/_!.*$/, '');
  const sjis = new TextDecoder('shift_jis', { fatal: true });
  function cstr(b, enc) {
    const z = b.indexOf(0); if (z >= 0) b = b.subarray(0, z);
    if (enc === 'cp932') { try { return sjis.decode(b); } catch (e) { /* latin-1 */ } }
    return PG.latin1(b);
  }
  function records(data) {
    const count = PG.u16(data, 0), size = Math.floor((data.length - 8) / count);
    const out = [];
    for (let i = 0; i < count; i++) out.push(data.subarray(8 + i * size, 8 + (i + 1) * size));
    return out;
  }
  // os.listdir order on NTFS is close to an upper-case ordinal sort
  const ntfs = (a, b) => { const x = a.toUpperCase(), y = b.toUpperCase(); return x < y ? -1 : x > y ? 1 : 0; };

  // avatar folders -> sorted file names
  function avatarTree(paths) {
    const tree = new Map();
    for (const p of paths) {
      if (!p.startsWith(AV)) continue;
      const rest = p.slice(AV.length), i = rest.indexOf('/');
      if (i < 0 || rest.indexOf('/', i + 1) >= 0) continue;
      const folder = rest.slice(0, i);
      if (!tree.has(folder)) tree.set(folder, []);
      tree.get(folder).push(rest.slice(i + 1));
    }
    for (const files of tree.values()) files.sort(ntfs);
    return new Map([...tree.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)));
  }

  // opts: { icons: {"folder/icon": url}, fr: {jp name: fr}, motions: {...} }
  function buildManifest(store, opts = {}) {
    const tree = avatarTree(store.paths);
    const models = new Map();
    for (const [folder, files] of tree) for (const f of files) {
      const m = /^(.*)\.(mpet|pet|bpet)$/.exec(f);
      if (m && !models.has(m[1])) models.set(m[1], [folder, `../data/glb/${folder}/${m[1]}.glb`]);
    }
    const textures = {};
    const setd = (k, v) => { if (!(k in textures)) textures[k] = v; };
    for (const [folder, files] of tree) {
      const set = new Set(files);
      for (const low of files) {
        const dot = low.lastIndexOf('.');
        const stem = dot > 0 ? low.slice(0, dot) : low, ext = dot > 0 ? low.slice(dot) : '';
        if (!IMG_EXT.includes(ext) || stem.endsWith('_mask')) continue;
        const mask = set.has(stem + '_mask' + ext) ? `../${AV}${folder}/${stem}_mask${ext}` : null;
        const entry = [`../${AV}${folder}/${low}`, mask];
        setd(`${folder}/${low}`, entry); setd(`${folder}/${stem}`, entry); setd(low, entry); setd(stem, entry);
      }
    }
    const icons = {};
    for (const [k, v] of Object.entries(opts.icons || {})) { icons[k] = v; const b = k.split('/').slice(1).join('/'); if (!(b in icons)) icons[b] = v; }

    const iffZip = store.read('data/extracted/data/pangya_jp.iff');
    if (!iffZip) throw new Error('pangya_jp.iff introuvable dans le client');
    const zr = { size: iffZip.length, read: (o, l) => iffZip.subarray(o, o + l) };
    const iffs = {};
    for (const e of PG.zipEntries(zr)) iffs[e.name.toLowerCase()] = e;
    const iff = (n) => PG.zipReadAll(zr, iffs[n]);

    const chars = new Map();
    for (const r of records(iff('character.iff'))) {
      const cid = PG.u32(r, 4);
      const name = cstr(r.subarray(8, 72), 'cp932');
      const strs = PG.latin1(r.subarray(192)).match(/[\x21-\x7e]{3,39}/g) || [];
      const skel = strs.map((s) => s.toLowerCase()).find((s) => models.has(s));
      if (!skel) continue;
      const [folder, glb] = models.get(skel);
      const apet = (tree.get(folder) || []).find((f) => f.endsWith('.apet'));
      // clip names of the character: the viewer borrows the others' clips (shared motions)
      let clips = null;
      if (apet) { try { const d = store.read(AV + folder + '/' + apet); if (d) clips = PG.apetMotionNames(d); } catch (e) { clips = null; } }
      chars.set(cid & 0xFF, {
        name: `${INTL[folder] || folder} (${name})`, folder, skeleton: glb,
        animations: apet ? `../data/anim/${folder}/${apet.slice(0, -5)}.anim.glb` : null, clips, base: {}, slots: {},
      });
    }

    let skipped = 0;
    const subs = new Map();
    for (const r of records(iff('part.iff'))) {
      if (PG.u32(r, 0) === 0) continue;
      const iid = PG.u32(r, 4);
      const ci = (iid >>> 18) & 0xFF;
      const ch = chars.get(ci);
      const model = cstr(r.subarray(192, 232));
      if (!ch || !model) continue;
      const m = models.get(model.toLowerCase());
      if (!m) { skipped++; continue; }
      const texs = []; for (let i = 0; i < 6; i++) texs.push(cstr(r.subarray(244 + 40 * i, 284 + 40 * i)));
      const item = { id: iid, name: cstr(r.subarray(8, 72), 'cp932') || model, model, glb: m[1], folder: m[0], textures: texs.some(Boolean) ? texs : [], hides: hidesOf(model) };
      const icon = cstr(r.subarray(73, 113)).toLowerCase();
      if (icon) {
        const url = icons[`${m[0].toLowerCase()}/${icon}`] || icons[`z_common/${icon}`] || icons[icon];
        if (url) item.icon = url;
      }
      const code = codeOf(model), kind = iid & 0xE00;
      if (kind === 0x400 || kind === 0x600) { if (!(code in ch.base)) ch.base[code] = item; continue; }
      if (kind === 0x200 || model.toLowerCase().includes('_sub')) {
        const ms = /_sub_?([a-z]+)?$/.exec(model.toLowerCase());
        item.replaces = ms && ms[1] ? ms[1] : null;
        item.parent = model.toLowerCase().replace(/_sub(_[a-z]+)?$/, '');
        if (!subs.has(ci)) subs.set(ci, []);
        subs.get(ci).push(item);
        continue;
      }
      item.replaces = REPLACES[slotFor(code, model)] ?? null;
      (ch.slots[slotFor(code, model)] ||= []).push(item);
    }
    for (const [ci, lst] of subs) {
      const ch = chars.get(ci);
      const uniq = new Map();
      for (const s of lst) if (!uniq.has(s.model.toLowerCase())) uniq.set(s.model.toLowerCase(), s);
      for (const items of Object.values(ch.slots)) for (const it of items) {
        const st = stemOf(it.model);
        const found = [...uniq.values()].filter((s) => s.parent === st || st.startsWith(s.parent + '_'));
        if (found.length) it.subs = found.map((s) => ({ model: s.model, glb: s.glb, folder: s.folder, textures: s.textures, replaces: s.replaces }));
      }
    }
    const fr = opts.fr || {};
    const strip = (n) => n.replace(/\s*[（(][^()（）]*[)）]\s*$/, '').trim();
    for (const c of chars.values()) for (const items of Object.values(c.slots)) for (const it of items) {
      const t = fr[strip(it.name)];
      if (t) it.fr = t;
    }
    const out = { characters: [...chars.keys()].sort((a, b) => a - b).map((k) => chars.get(k)), textures };
    if (opts.motions) out.motions = opts.motions;
    out.stats = { skipped, textures: Object.keys(textures).length };
    return out;
  }

  PG.buildManifest = buildManifest;
  PG.avatarTree = avatarTree;
})(globalThis.PG = globalThis.PG || {});
