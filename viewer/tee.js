// Custom print T-shirt ("T-shirt personnalisé", Haut slot), for every character.
//
// The shirt is a game top of the character (its base top by default, or any of its tops:
// "Coupe"), worn with a texture made here: a plain fabric colour that keeps the folds of the
// game texture (its blurred brightness, "Plis du tissu"), with the user's images printed on it.
//
// The images live on two square print sheets, front and back, laid on the shirt's bounding box
// in the character's bind-pose space (Y up, face toward -Z, shared by every piece). The texture
// is baked on the GPU in the shirt's UV layout: each texel takes its bind-pose position and
// normal, finds its place on the sheet that faces the same way, and blends the print over the
// fabric with the fold shading. While an image is dragged the material samples the render
// target directly; a moment later it is read back into a canvas texture (gutters filled around
// the UV islands), which the export, the World tab copies and the thumbnails can use.
// The skin painted inside the game texture (necklines, bare arms of some tops) is kept.
import * as THREE from 'three';

const PRINT = 1024; // print sheets (front, back), square, over the shirt's box
const OUT = 1024; // baked texture, in the shirt's UV layout
const IMG_MAX = 1024; // longest side of an imported image
const MAX_LAYERS = 24;

export const FABRICS = [
  ['Blanc', '#f4f3ef'], ['Écru', '#ece2cc'], ['Gris chiné', '#a3a5ab'], ['Noir', '#26272d'], ['Marine', '#27365f'],
  ['Rouge', '#c9333d'], ['Rose', '#f4a9c6'], ['Ciel', '#9fd0f5'], ['Menthe', '#a6e2c4'], ['Jaune', '#f7d75a'],
  ['Lilas', '#c9b3ec'], ['Kaki', '#78805a'],
];
export const TEE_DEFAULT = () => ({ fabric: '#f4f3ef', relief: 0.6, keepSkin: true, layers: [] });
// the look's settings: fabric, folds, skin kept, images (id + placement on the sheet, 0..1)
export const tee = TEE_DEFAULT();
const ui = { side: 'front', sel: -1, worn: false };
const images = new Map(); // id -> { canvas, url, name }

let host = null; // { renderer, scene, state(), equip(item), commit(), dirty(), skinRef(), status(text, err) }
export function teeInit(h) { host = h; }

// ---------- items ----------
// item card picture (path relative to the viewer page, like the game icons)
export const TEE_ICON = 'tee-icon.svg';
const CUT_BASE = 'T-shirt de base';

// the tops of a character that can carry the print: its base top, then its own tops (one per model)
export function teeCuts(char) {
  const out = [];
  if (char.base?.ts) out.push(char.base.ts);
  const seen = new Set(out.map((it) => it.model));
  for (const it of char.slots?.top || []) {
    if (it.tee || it.proc || (it._owner && it._owner !== char.folder) || seen.has(it.model)) continue;
    seen.add(it.model);
    out.push(it);
  }
  return out;
}
// the custom shirt of a character on one cut (one item object per cut, so looks compare)
export function teeItem(char, cut = char.base?.ts) {
  if (!cut) return null;
  char._tee ||= new Map();
  if (!char._tee.has(cut.model)) {
    char._tee.set(cut.model, {
      ...cut, id: 'tee:' + cut.model, model: 'tee', name: 'T-shirt personnalisé', fr: 'T-shirt personnalisé',
      icon: TEE_ICON, tee: true, cut: cut.model, replaces: cut.replaces || 'ts', hides: [...(cut.hides || [])], _owner: char.folder,
    });
  }
  return char._tee.get(cut.model);
}
// saved item reference -> item (looks, undo)
export function teeFind(characters, ref) {
  if (!String(ref?.id || '').startsWith('tee:')) return null;
  const c = characters.find((x) => x.folder === ref.owner);
  if (!c) return null;
  const model = ref.id.slice(4);
  return teeItem(c, teeCuts(c).find((it) => it.model === model) || c.base?.ts);
}

// ---------- images ----------
function hashOf(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i += 7) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36) + s.length.toString(36);
}
function imageFromUrl(url) {
  return new Promise((ok, ko) => {
    const im = new Image();
    im.onload = () => ok(im);
    im.onerror = () => ko(new Error('image illisible'));
    im.src = url;
  });
}
// any image file -> PNG data URL, at most IMG_MAX px (alpha kept)
async function importFile(file) {
  const src = URL.createObjectURL(file);
  try {
    const im = await imageFromUrl(src);
    const k = Math.min(1, IMG_MAX / Math.max(im.width, im.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(im.width * k)); c.height = Math.max(1, Math.round(im.height * k));
    c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
    const url = c.toDataURL('image/png');
    const id = hashOf(url);
    if (!images.has(id)) images.set(id, { canvas: c, url, name: file.name.replace(/\.[^.]+$/, '') });
    idbPut(id, { url, name: images.get(id).name });
    return id;
  } finally { URL.revokeObjectURL(src); }
}
async function ensureImage(id) {
  if (images.get(id)?.canvas) return true;
  const rec = images.get(id) || (await idbGet(id));
  if (!rec?.url) return false;
  const im = await imageFromUrl(rec.url).catch(() => null);
  if (!im) return false;
  const c = document.createElement('canvas');
  c.width = im.width; c.height = im.height;
  c.getContext('2d').drawImage(im, 0, 0);
  images.set(id, { canvas: c, url: rec.url, name: rec.name || 'image' });
  return true;
}
// imported images are kept in IndexedDB (looks and undo only carry their id)
let dbp = null;
function db() {
  dbp ||= new Promise((ok) => {
    try {
      const r = indexedDB.open('pangya-closet-tee', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('images');
      r.onsuccess = () => ok(r.result);
      r.onerror = () => ok(null);
    } catch { ok(null); }
  });
  return dbp;
}
async function idbPut(id, rec) {
  const d = await db();
  try { d?.transaction('images', 'readwrite').objectStore('images').put(rec, id); } catch { /* quota, private window */ }
}
async function idbGet(id) {
  const d = await db();
  if (!d) return null;
  return new Promise((ok) => {
    try {
      const r = d.transaction('images').objectStore('images').get(id);
      r.onsuccess = () => ok(r.result || null);
      r.onerror = () => ok(null);
    } catch { ok(null); }
  });
}

// ---------- print sheets ----------
const sheets = Object.fromEntries(['front', 'back'].map((side) => {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = PRINT;
  const tex = new THREE.CanvasTexture(canvas);
  tex.flipY = false;
  tex.premultiplyAlpha = true;
  tex.colorSpace = THREE.NoColorSpace; // sampled as sRGB bytes, blended in sRGB like a canvas
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.anisotropy = 4;
  return [side, { canvas, tex }];
}));
// one layer in a sheet of size S (pixels); top-left origin, x to the viewer's right
function drawLayer(g, L, S) {
  const im = images.get(L.img)?.canvas;
  if (!im) return;
  const w = L.w * S, h = w * im.height / im.width;
  g.save();
  g.globalAlpha = L.op;
  g.translate(L.x * S, L.y * S);
  g.rotate(L.rot * Math.PI / 180);
  g.scale(L.flip ? -1 : 1, 1);
  g.drawImage(im, -w / 2, -h / 2, w, h);
  g.restore();
}
function paintSheet(side) {
  const { canvas, tex } = sheets[side];
  const g = canvas.getContext('2d');
  g.clearRect(0, 0, PRINT, PRINT);
  g.imageSmoothingQuality = 'high';
  for (const L of tee.layers) if (L.side === side) drawLayer(g, L, PRINT);
  tex.needsUpdate = true;
}

// ---------- bake ----------
const BAKE_VS = `
varying vec2 vUv;
varying vec3 vP;
varying vec3 vN;
void main() {
  vUv = uv;
  vP = position;
  vN = normal;
  gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0);
}`;
const BAKE_FS = `
uniform sampler2D uSrc;
uniform float uHasSrc;
uniform float uLod;
uniform sampler2D uFront;
uniform sampler2D uBack;
uniform vec3 uBox; // centre x, centre y, side (bind space)
uniform vec3 uFabric; // sRGB
uniform float uRelief;
uniform float uKeepSkin;
uniform vec3 uSkinRef; // sRGB
uniform float uBg;
uniform float uBgAlpha;
varying vec2 vUv;
varying vec3 vP;
varying vec3 vN;
float lum(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
vec3 toS(vec3 c) { return pow(max(c, 0.0), vec3(1.0 / 2.2)); }
float hueOf(vec3 c) {
  float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b)), d = mx - mn;
  if (d < 1e-4) return 0.0;
  float h = mx == c.r ? mod((c.g - c.b) / d, 6.0) : mx == c.g ? (c.b - c.r) / d + 2.0 : (c.r - c.g) / d + 4.0;
  return h * 60.0;
}
// 0..1: the texel (sRGB) looks like the character's skin (k widens the colour test)
float skinW(vec3 s, float k) {
  vec3 r = uSkinRef;
  vec3 n = s / max(s.r + s.g + s.b, 1e-4), nr = r / (r.r + r.g + r.b);
  float lr = (s.r + s.g + s.b) / (r.r + r.g + r.b);
  float dh = abs(mod(hueOf(s) - hueOf(r) + 180.0, 360.0) - 180.0);
  float mx = max(s.r, max(s.g, s.b));
  float sat = (mx - min(s.r, min(s.g, s.b))) / max(mx, 1e-4);
  return (1.0 - smoothstep(0.035 * k, 0.07 * k, length(n - nr))) * smoothstep(0.4, 0.6, lr) * (1.0 - smoothstep(1.3, 1.5, lr))
    * (1.0 - smoothstep(12.0 * k, 20.0 * k, dh)) * smoothstep(0.08, 0.14, sat);
}
vec4 sheet(sampler2D t, vec2 q) {
  if (q.x <= 0.0 || q.y <= 0.0 || q.x >= 1.0 || q.y >= 1.0) return vec4(0.0);
  return texture2D(t, q);
}
void main() {
  if (uBg > 0.5) { gl_FragColor = vec4(pow(uFabric, vec3(2.2)), uBgAlpha); return; }
  float shade = 1.0;
  vec3 srcS = uFabric;
  float skin = 0.0;
  if (uHasSrc > 0.5) {
    srcS = toS(texture2D(uSrc, vUv).rgb);
    vec3 blur = toS(textureLod(uSrc, vUv, uLod).rgb);
    vec3 wide = toS(textureLod(uSrc, vUv, uLod + 2.5).rgb);
    // folds: the brightness of the blurred texture against a wider blur around it (the
    // garment's own colours and logos melt away in both), plus a little of the fine detail
    // (seams, stitches)
    float big = clamp(lum(blur) / max(lum(wide), 0.04), 0.5, 1.12);
    float fine = clamp(lum(srcS) / max(lum(blur), 0.04), 0.75, 1.08);
    shade = mix(1.0, big * mix(1.0, fine, 0.5), uRelief);
    skin = uKeepSkin * skinW(srcS, 1.0) * skinW(blur, 1.6);
  }
  vec3 c = clamp(uFabric * shade, 0.0, 1.0);
  // prints: the sheet facing the same way as the surface; fading on the sides of the body
  vec3 n = normalize(vN + vec3(1e-6));
  float fz = -n.z; // > 0: turned to the front (the character faces -Z)
  vec2 q = vec2((uBox.x - vP.x) / uBox.z + 0.5, (uBox.y - vP.y) / uBox.z + 0.5);
  vec4 pf = sheet(uFront, q) * smoothstep(0.0, 0.22, fz);
  vec4 pb = sheet(uBack, vec2(1.0 - q.x, q.y)) * smoothstep(0.0, 0.22, -fz);
  float ps = mix(1.0, shade, 0.85);
  c = c * (1.0 - pf.a) + pf.rgb * ps;
  c = c * (1.0 - pb.a) + pb.rgb * ps;
  c = mix(c, srcS, skin);
  gl_FragColor = vec4(pow(clamp(c, 0.0, 1.0), vec3(2.2)), 1.0);
}`;
const bakeCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
const hidden = new THREE.MeshBasicMaterial({ visible: false });
let bgQuad = null;

// state of the shirt being worn: { meshes, box, targets: [{ key, src, rt, tex, mats, scene, uni }], sil }
let live = null;

const isFabric = (m) => {
  const n = (m?.userData?.texName || '').toLowerCase();
  return !/skin|hair|face|body|_fc|_hn/.test(n);
};
const matsOf = (mesh) => (Array.isArray(mesh.material) ? mesh.material : [mesh.material]);

// triangles (index triples) of a mesh drawn with fabric materials
function fabricTris(mesh) {
  const g = mesh.geometry, mats = matsOf(mesh);
  const n = g.index ? g.index.count : g.attributes.position.count;
  const idx = (i) => (g.index ? g.index.getX(i) : i);
  const ranges = Array.isArray(mesh.material) && g.groups.length
    ? g.groups.filter((gr) => isFabric(mats[gr.materialIndex])).map((gr) => [gr.start, Math.min(n, gr.start + gr.count)])
    : isFabric(mats[0]) ? [[0, n]] : [];
  const out = [];
  for (const [a, b] of ranges) for (let i = a; i + 2 < b; i += 3) out.push(idx(i), idx(i + 1), idx(i + 2));
  return out;
}

function makeTargets(meshes) {
  const byKey = new Map();
  for (const mesh of meshes) {
    matsOf(mesh).forEach((m, mi) => {
      if (!isFabric(m)) return;
      const key = (m.userData.texName || '#' + m.uuid).toLowerCase();
      if (!byKey.has(key)) byKey.set(key, { key, parts: [], src: m.userData.teeSrc || m.map || null });
      m.userData.teeSrc ||= m.map || null;
      m.userData.noTint = true; // the print keeps its colours: the fabric colour is chosen here
      byKey.get(key).parts.push({ mesh, mi });
    });
  }
  return [...byKey.values()].map((t) => {
    const rt = new THREE.WebGLRenderTarget(OUT, OUT, { depthBuffer: false, generateMipmaps: false });
    rt.texture.colorSpace = THREE.SRGBColorSpace; // linear out of the shader, sRGB bytes stored
    rt.texture.wrapS = rt.texture.wrapT = THREE.RepeatWrapping;
    const uni = {
      uSrc: { value: t.src }, uHasSrc: { value: t.src ? 1 : 0 }, uLod: { value: 4 },
      uFront: { value: sheets.front.tex }, uBack: { value: sheets.back.tex },
      uBox: { value: new THREE.Vector3() }, uFabric: { value: new THREE.Vector3() },
      uRelief: { value: 0 }, uKeepSkin: { value: 1 }, uSkinRef: { value: new THREE.Vector3(0.98, 0.78, 0.63) },
      uBg: { value: 0 }, uBgAlpha: { value: 1 },
    };
    const mat = new THREE.ShaderMaterial({ uniforms: uni, vertexShader: BAKE_VS, fragmentShader: BAKE_FS, side: THREE.DoubleSide, depthTest: false, depthWrite: false });
    const scene = new THREE.Scene();
    for (const { mesh, mi } of t.parts) {
      const multi = Array.isArray(mesh.material);
      const m = new THREE.Mesh(mesh.geometry, multi ? matsOf(mesh).map((_, k) => (k === mi ? mat : hidden)) : mat);
      m.frustumCulled = false;
      m.userData.src = mesh;
      scene.add(m);
    }
    return { ...t, rt, uni, mat, scene, tex: null };
  });
}

function shirtBox(meshes) {
  const b = new THREE.Box3(), v = new THREE.Vector3();
  for (const mesh of meshes) {
    const p = mesh.geometry.attributes.position;
    const tris = fabricTris(mesh);
    for (const i of tris) b.expandByPoint(v.fromBufferAttribute(p, i));
  }
  if (b.isEmpty()) return new THREE.Vector3(0, 1, 1);
  // square sheet over the shirt; the arms of a T-pose (Kooh) only up to a third wider than
  // tall, so a print keeps about the same size on the torso from one character to another
  const h = b.max.y - b.min.y;
  const s = Math.min(Math.max(b.max.x - b.min.x, h), h * 1.35) * 1.04;
  const box = new THREE.Vector3((b.min.x + b.max.x) / 2, (b.min.y + b.max.y) / 2, s);
  box.userData = { h: h / s }; // height of the shirt on the sheet
  return box;
}

function srcLod(src) {
  const w = src?.image?.width || 256;
  return Math.max(Math.log2(w) - 5, 0); // ~1/32 of the width, as the garment skin test in main.js
}

function bakeAll(settle) {
  if (!live || !host) return;
  const r = host.renderer;
  const prev = { rt: r.getRenderTarget(), auto: r.autoClear, color: r.getClearColor(new THREE.Color()), alpha: r.getClearAlpha() };
  const ref = host.skinRef?.();
  if (!bgQuad) {
    bgQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), null);
    bgQuad.frustumCulled = false;
  }
  r.autoClear = false;
  r.setClearColor(0x000000, 0);
  for (const t of live.targets) {
    const u = t.uni;
    u.uBox.value.copy(live.box);
    u.uFabric.value.set(...hexSrgb(tee.fabric));
    u.uRelief.value = tee.relief;
    u.uKeepSkin.value = tee.keepSkin ? 1 : 0;
    if (ref) u.uSkinRef.value.copy(ref);
    u.uLod.value = srcLod(t.src);
    u.uHasSrc.value = t.src?.image?.width ? 1 : 0;
    // the body sliders may give a piece its own copy of the geometry (bust)
    for (const m of t.scene.children) if (m.geometry !== m.userData.src.geometry) m.geometry = m.userData.src.geometry;
    r.setRenderTarget(t.rt);
    r.clear();
    // background (gutters between the UV islands): the fabric colour; alpha 0 marks it for the
    // gutter fill of the settled texture
    u.uBg.value = 1; u.uBgAlpha.value = settle ? 0 : 1;
    bgQuad.material = t.mat;
    r.render(bgQuad, bakeCam);
    u.uBg.value = 0;
    r.render(t.scene, bakeCam);
  }
  r.setRenderTarget(prev.rt);
  r.autoClear = prev.auto;
  r.setClearColor(prev.color, prev.alpha);
  if (!settle) {
    for (const t of live.targets) setMap(t, t.rt.texture);
    host.dirty?.();
    return;
  }
  // read back into a canvas texture, the gutters filled from the islands' edges
  const buf = new Uint8Array(OUT * OUT * 4);
  for (const t of live.targets) {
    r.readRenderTargetPixels(t.rt, 0, 0, OUT, OUT, buf);
    dilate(buf, OUT, 6);
    const c = document.createElement('canvas');
    c.width = c.height = OUT;
    const g = c.getContext('2d');
    const id = g.createImageData(OUT, OUT);
    id.data.set(buf);
    g.putImageData(id, 0, 0);
    const tex = new THREE.CanvasTexture(c);
    tex.flipY = false; // row 0 of the read back = v 0, as the UVs
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 8;
    tex.userData.tee = true;
    const old = t.tex;
    t.tex = tex;
    setMap(t, tex);
    if (old) releaseLater(old);
  }
  host.dirty?.();
}
function hexSrgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255];
}
// an older settled texture may still be worn by a copy in the World tab: freed when unused
function releaseLater(tex) {
  setTimeout(() => {
    let used = false;
    host.scene?.traverse((o) => { if (!used && o.material) used = matsOf(o).some((m) => m?.map === tex); });
    if (!used) tex.dispose();
  }, 2000);
}
// fills the pixels of alpha 0 from their covered neighbours, `passes` pixels deep, then opaque.
// Only the border of the covered area is visited on each pass (not the whole 1024² buffer).
function dilate(buf, S, passes) {
  const N = S * S;
  const a = new Uint8Array(N); // 1 = covered
  for (let i = 0; i < N; i++) a[i] = buf[i * 4 + 3] > 0 ? 1 : 0;
  const seen = new Uint32Array(N); // pass number + 1 a pixel was queued in
  let front = [];
  const queue = (i, p) => { if (!a[i] && seen[i] !== p + 1) { seen[i] = p + 1; front.push(i); } };
  const around = (i, p) => {
    const x = i % S;
    if (x + 1 < S) queue(i + 1, p);
    if (x > 0) queue(i - 1, p);
    if (i + S < N) queue(i + S, p);
    if (i >= S) queue(i - S, p);
  };
  for (let i = 0; i < N; i++) if (a[i]) around(i, 0);
  for (let p = 0; p < passes && front.length; p++) {
    const cur = front, filled = [];
    front = [];
    for (const i of cur) {
      const x = i % S;
      let r = 0, g = 0, b = 0, n = 0;
      const add = (j) => { if (a[j]) { r += buf[j * 4]; g += buf[j * 4 + 1]; b += buf[j * 4 + 2]; n++; } };
      if (x + 1 < S) add(i + 1);
      if (x > 0) add(i - 1);
      if (i + S < N) add(i + S);
      if (i >= S) add(i - S);
      if (n) { buf[i * 4] = r / n; buf[i * 4 + 1] = g / n; buf[i * 4 + 2] = b / n; filled.push(i); }
    }
    for (const i of filled) a[i] = 1; // covered from the next pass on, like a full sweep
    for (const i of filled) around(i, p + 1);
  }
  for (let i = 0; i < N; i++) buf[i * 4 + 3] = 255;
}
function setMap(t, tex) {
  for (const { mesh, mi } of t.parts) {
    const m = matsOf(mesh)[mi];
    if (!m) continue;
    if (!m.userData.teeSrc && m.map !== tex) m.userData.teeSrc = m.map;
    m.userData.noTint = true;
    if (m.map !== tex) {
      const had = !!m.map;
      m.map = tex;
      if (!had) m.needsUpdate = true;
    }
  }
}

// ---------- scheduling ----------
let raf = 0, settleTimer = 0, want = { sheets: new Set(), editor: false };
function update({ sheet = null, all = false, editor = true } = {}) {
  if (all) { want.sheets.add('front'); want.sheets.add('back'); }
  if (sheet) want.sheets.add(sheet);
  if (editor) want.editor = true;
  if (raf) return;
  raf = requestAnimationFrame(() => {
    raf = 0;
    for (const s of want.sheets) paintSheet(s);
    want.sheets.clear();
    if (want.editor) drawEditor();
    want.editor = false;
    bakeAll(false);
    clearTimeout(settleTimer);
    settleTimer = setTimeout(() => bakeAll(true), 260);
  });
}
const changed = (opts) => { update(opts); host?.commit?.(); };

// ---------- wearing ----------
// called by main.js after equipping the Haut slot (meshes of the custom shirt, or null)
export async function teeWorn(item, meshes) {
  if (live) { live.targets.forEach((t) => { t.rt.dispose(); t.mat.dispose(); }); live = null; }
  ui.worn = !!item?.tee;
  if (!item?.tee || !meshes?.length) { drawEditor(); return; }
  const mine = { meshes };
  live = mine;
  // the game textures must be loaded (their size sets the fold blur, their pixels the folds)
  for (let k = 0; k < 60; k++) {
    const srcs = meshes.flatMap((m) => matsOf(m)).filter(isFabric).map((m) => m.map).filter(Boolean);
    if (srcs.every((s) => s.image?.width)) break;
    await new Promise((ok) => setTimeout(ok, 100));
    if (live !== mine) return;
  }
  mine.box = shirtBox(meshes);
  mine.targets = makeTargets(meshes);
  mine.sil = null;
  await Promise.all(tee.layers.map((L) => ensureImage(L.img)));
  if (live !== mine) return;
  update({ all: true });
}
// materials rebuilt (Rendu setting): the new ones take the shirt's texture again
export function teeRefresh() {
  if (!live?.targets) return;
  for (const t of live.targets) {
    for (const p of t.parts) { const m = matsOf(p.mesh)[p.mi]; if (m) m.userData.teeSrc ||= t.src; }
    setMap(t, t.tex || t.rt.texture);
  }
  host.dirty?.();
}

// ---------- looks ----------
export function teeSnapshot() {
  const d = TEE_DEFAULT();
  if (!tee.layers.length && tee.fabric === d.fabric && tee.relief === d.relief && tee.keepSkin === d.keepSkin) return undefined;
  return {
    fabric: tee.fabric, relief: tee.relief, keepSkin: tee.keepSkin,
    layers: tee.layers.map((L) => ({ img: L.img, side: L.side, x: +L.x.toFixed(4), y: +L.y.toFixed(4), w: +L.w.toFixed(4), rot: +L.rot.toFixed(1), op: L.op, flip: !!L.flip })),
  };
}
export async function teeRestore(s) {
  const d = TEE_DEFAULT();
  Object.assign(tee, d, s ? JSON.parse(JSON.stringify(s)) : {});
  tee.layers = (tee.layers || []).map((L) => ({ ...L, uid: ++uidN }));
  const ok = await Promise.all(tee.layers.map((L) => ensureImage(L.img)));
  const lost = ok.filter((x) => !x).length;
  if (lost) host?.status?.(`${lost} image${lost > 1 ? 's' : ''} du T-shirt introuvable${lost > 1 ? 's' : ''} dans ce navigateur`, true);
  if (ui.sel >= tee.layers.length) ui.sel = -1;
  syncPanel();
  update({ all: true });
}

// ---------- editor ----------
let uidN = 0;
let panel = null;
const ed = { canvas: null, size: 0, drag: null };
const EDITOR = 560; // backing pixels of the editor canvas (shown at the panel's width)

// shaded drawing of the shirt seen from the front or the back, and the mask of the faces that
// take that sheet; cached per shirt and fabric colour
function silhouette(side) {
  if (!live?.box) return null;
  const key = side + '|' + tee.fabric;
  live.sil ||= {};
  if (live.sil[key]) return live.sil[key];
  const S = EDITOR, { x: cx, y: cy, z: bs } = live.box;
  const shade = document.createElement('canvas'), mask = document.createElement('canvas');
  shade.width = shade.height = mask.width = mask.height = S;
  const gs = shade.getContext('2d'), gm = mask.getContext('2d');
  const tris = [];
  const P = new THREE.Vector3(), Q = new THREE.Vector3(), R = new THREE.Vector3(), N = new THREE.Vector3();
  const sgn = side === 'front' ? 1 : -1;
  for (const mesh of live.meshes) {
    const pos = mesh.geometry.attributes.position, nrm = mesh.geometry.attributes.normal;
    const list = fabricTris(mesh);
    for (let i = 0; i < list.length; i += 3) {
      P.fromBufferAttribute(pos, list[i]); Q.fromBufferAttribute(pos, list[i + 1]); R.fromBufferAttribute(pos, list[i + 2]);
      let nz = 0;
      if (nrm) for (let k = 0; k < 3; k++) nz += N.fromBufferAttribute(nrm, list[i + k]).normalize().z / 3;
      const u = (p) => (sgn * (cx - p.x) / bs + 0.5) * S, v = (p) => ((cy - p.y) / bs + 0.5) * S;
      tris.push({ z: (P.z + Q.z + R.z) / 3, f: -sgn * nz, pts: [u(P), v(P), u(Q), v(Q), u(R), v(R)] });
    }
  }
  // far faces first
  tris.sort((a, b) => sgn * (b.z - a.z));
  const [fr, fg, fb] = hexSrgb(tee.fabric).map((x) => x * 255);
  const outline = (0.299 * fr + 0.587 * fg + 0.114 * fb) > 90 ? 'rgba(40,46,66,.55)' : 'rgba(255,255,255,.5)';
  gs.lineJoin = gm.lineJoin = 'round';
  // outline: the whole shape a little wider, then the faces over it
  gs.fillStyle = gs.strokeStyle = outline;
  gs.lineWidth = 3;
  for (const t of tris) { tri(gs, t.pts); gs.fill(); gs.stroke(); }
  gs.lineWidth = 0.8;
  for (const t of tris) {
    const k = 0.66 + 0.34 * Math.max(0, t.f);
    gs.fillStyle = gs.strokeStyle = `rgb(${fr * k | 0},${fg * k | 0},${fb * k | 0})`;
    tri(gs, t.pts); gs.fill(); gs.stroke();
  }
  gm.lineWidth = 0.8;
  for (const t of tris) {
    if (t.f <= 0.02) continue;
    gm.fillStyle = gm.strokeStyle = `rgba(0,0,0,${Math.min(1, t.f / 0.22)})`;
    tri(gm, t.pts); gm.fill(); gm.stroke();
  }
  return (live.sil[key] = { shade, mask });
}
function tri(g, p) { g.beginPath(); g.moveTo(p[0], p[1]); g.lineTo(p[2], p[3]); g.lineTo(p[4], p[5]); g.closePath(); }

const layerScratch = document.createElement('canvas');
function drawEditor() {
  const c = ed.canvas;
  if (!c) return;
  const S = c.width, g = c.getContext('2d');
  g.clearRect(0, 0, S, S);
  const sil = silhouette(ui.side);
  if (!sil) {
    g.fillStyle = 'rgba(20,24,38,.45)';
    g.font = '600 22px Inter, system-ui, sans-serif';
    g.textAlign = 'center';
    g.fillText(ui.worn ? 'Chargement du T-shirt…' : 'Porte le T-shirt personnalisé', S / 2, S / 2 - 8);
    if (!ui.worn) { g.font = '500 18px Inter, system-ui, sans-serif'; g.fillText('pour voir l\'aperçu', S / 2, S / 2 + 20); }
  } else g.drawImage(sil.shade, 0, 0, S, S);
  // the images of this side: in full on the faces that take them, faint elsewhere
  layerScratch.width = layerScratch.height = S;
  const gl = layerScratch.getContext('2d');
  gl.clearRect(0, 0, S, S);
  for (const L of tee.layers) if (L.side === ui.side) drawLayer(gl, L, S);
  g.save(); g.globalAlpha = 0.22; g.drawImage(layerScratch, 0, 0); g.restore();
  if (sil) {
    gl.globalCompositeOperation = 'destination-in';
    gl.drawImage(sil.mask, 0, 0, S, S);
    gl.globalCompositeOperation = 'source-over';
  }
  g.drawImage(layerScratch, 0, 0);
  // selection: frame, size handle (corner), rotation handle (above)
  const L = tee.layers[ui.sel];
  if (L && L.side === ui.side) {
    const f = frameOf(L, S);
    g.save();
    g.translate(f.cx, f.cy); g.rotate(f.rot);
    g.strokeStyle = '#5b7cff'; g.lineWidth = 2; g.setLineDash([7, 5]);
    g.strokeRect(-f.w / 2, -f.h / 2, f.w, f.h);
    g.setLineDash([]);
    g.beginPath(); g.moveTo(0, -f.h / 2); g.lineTo(0, -f.h / 2 - 26); g.stroke();
    for (const [hx, hy] of [[f.w / 2, f.h / 2], [0, -f.h / 2 - 26]]) {
      g.beginPath(); g.arc(hx, hy, 9, 0, Math.PI * 2);
      g.fillStyle = '#fff'; g.fill(); g.lineWidth = 2.5; g.stroke();
    }
    g.restore();
  }
  syncLayerList();
}
function frameOf(L, S) {
  const im = images.get(L.img)?.canvas;
  const w = L.w * S, h = im ? w * im.height / im.width : w;
  return { cx: L.x * S, cy: L.y * S, w, h, rot: L.rot * Math.PI / 180 };
}
// point (editor pixels) in the frame of a layer
function local(L, px, py, S) {
  const f = frameOf(L, S), c = Math.cos(-f.rot), s = Math.sin(-f.rot);
  const dx = px - f.cx, dy = py - f.cy;
  return { x: dx * c - dy * s, y: dx * s + dy * c, f };
}
function hitTest(px, py) {
  const S = ed.canvas.width;
  const sel = tee.layers[ui.sel];
  if (sel && sel.side === ui.side) {
    const { x, y, f } = local(sel, px, py, S);
    if (Math.hypot(x - f.w / 2, y - f.h / 2) < 18) return { i: ui.sel, mode: 'size' };
    if (Math.hypot(x, y + f.h / 2 + 26) < 18) return { i: ui.sel, mode: 'rot' };
  }
  for (let i = tee.layers.length - 1; i >= 0; i--) {
    const L = tee.layers[i];
    if (L.side !== ui.side) continue;
    const { x, y, f } = local(L, px, py, S);
    if (Math.abs(x) <= f.w / 2 && Math.abs(y) <= f.h / 2) return { i, mode: 'move' };
  }
  return null;
}
function editorPoint(e) {
  const r = ed.canvas.getBoundingClientRect();
  return [(e.clientX - r.left) * ed.canvas.width / r.width, (e.clientY - r.top) * ed.canvas.height / r.height];
}
function bindEditor(c) {
  c.addEventListener('pointerdown', (e) => {
    const [px, py] = editorPoint(e);
    const h = hitTest(px, py);
    if (!h) { ui.sel = -1; syncPanel(); update(); return; }
    ui.sel = h.i;
    const L = tee.layers[h.i], S = c.width;
    const f = frameOf(L, S);
    ed.drag = { mode: h.mode, id: e.pointerId, px, py, x: L.x, y: L.y, w: L.w, rot: L.rot, d0: Math.hypot(px - f.cx, py - f.cy), a0: Math.atan2(py - f.cy, px - f.cx) };
    c.setPointerCapture(e.pointerId);
    c.focus();
    syncPanel();
    update();
  });
  c.addEventListener('pointermove', (e) => {
    const d = ed.drag;
    if (!d || d.id !== e.pointerId) {
      const [px, py] = editorPoint(e);
      const h = hitTest(px, py);
      c.style.cursor = !h ? 'default' : h.mode === 'size' ? 'nwse-resize' : h.mode === 'rot' ? 'grab' : 'move';
      return;
    }
    const [px, py] = editorPoint(e), S = c.width, L = tee.layers[ui.sel];
    if (!L) return;
    if (d.mode === 'move') {
      L.x = Math.min(1.2, Math.max(-0.2, d.x + (px - d.px) / S));
      L.y = Math.min(1.2, Math.max(-0.2, d.y + (py - d.py) / S));
    } else if (d.mode === 'size') {
      const cx = L.x * S, cy = L.y * S;
      L.w = Math.min(2, Math.max(0.02, d.w * Math.hypot(px - cx, py - cy) / Math.max(d.d0, 1)));
    } else {
      const cx = L.x * S, cy = L.y * S;
      let rot = d.rot + (Math.atan2(py - cy, px - cx) - d.a0) * 180 / Math.PI;
      rot = ((rot + 180) % 360 + 360) % 360 - 180;
      if (e.shiftKey) rot = Math.round(rot / 15) * 15;
      L.rot = rot;
    }
    syncControls();
    update({ sheet: L.side });
  });
  const end = (e) => {
    if (!ed.drag || ed.drag.id !== e.pointerId) return;
    ed.drag = null;
    host?.commit?.();
  };
  c.addEventListener('pointerup', end);
  c.addEventListener('pointercancel', end);
  c.addEventListener('wheel', (e) => {
    const L = tee.layers[ui.sel];
    if (!L || L.side !== ui.side) return;
    e.preventDefault();
    if (e.shiftKey || e.altKey) L.rot = Math.max(-180, Math.min(180, L.rot + (e.deltaY > 0 ? 5 : -5)));
    else L.w = Math.min(2, Math.max(0.02, L.w * (e.deltaY > 0 ? 0.94 : 1.06)));
    syncControls();
    changed({ sheet: L.side });
  }, { passive: false });
  c.addEventListener('keydown', (e) => {
    const L = tee.layers[ui.sel];
    if (!L) return;
    const step = e.shiftKey ? 0.02 : 0.004;
    const k = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (k) { L.x += k[0]; L.y += k[1]; e.preventDefault(); e.stopPropagation(); changed({ sheet: L.side }); return; }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); e.stopPropagation(); removeLayer(ui.sel); }
  });
}

function addLayer(id) {
  if (tee.layers.length >= MAX_LAYERS) { host?.status?.(`${MAX_LAYERS} images au plus sur le T-shirt`, true); return; }
  const im = images.get(id)?.canvas;
  const aspect = im ? im.height / im.width : 1;
  // a chest print: about a third of the shirt's height, centred a third of the way down it
  const hs = live?.box?.userData?.h || 0.9;
  const w = Math.min(0.34 * hs, 0.3 * hs / Math.max(aspect, 0.01));
  const n = tee.layers.filter((L) => L.side === ui.side).length;
  tee.layers.push({ uid: ++uidN, img: id, side: ui.side, x: 0.5 + n * 0.03, y: 0.5 - hs / 2 + 0.36 * hs + n * 0.03, w, rot: 0, op: 1, flip: false });
  ui.sel = tee.layers.length - 1;
}
function removeLayer(i) {
  const L = tee.layers[i];
  if (!L) return;
  tee.layers.splice(i, 1);
  ui.sel = Math.min(i, tee.layers.length - 1);
  if (tee.layers[ui.sel]?.side !== ui.side) ui.sel = -1;
  syncPanel();
  changed({ sheet: L.side });
}

// ---------- panel ----------
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
const refs = {};
function slider(label, min, max, step, get, set, fmt, tip) {
  const row = el('label');
  if (tip) row.title = tip;
  row.innerHTML = `<span>${label}</span><input type="range" min="${min}" max="${max}" step="${step}"><output></output>`;
  const r = row.querySelector('input'), o = row.querySelector('output');
  const show = () => { r.value = get(); o.textContent = fmt(get()); };
  r.oninput = () => { set(+r.value); o.textContent = fmt(+r.value); };
  r.onchange = () => host?.commit?.();
  show();
  row._sync = show;
  return row;
}

// the editor section of the Haut zone: one element, kept across panel rebuilds
export function teePanel({ onCut } = {}) {
  if (panel) { panel._onCut = onCut; syncPanel(); return panel; }
  panel = el('div', 'tee-panel adjust');
  panel._onCut = onCut;
  // cut
  const cutRow = el('div', 'hair-src', '<span>Coupe</span><select aria-label="Coupe du T-shirt"></select>');
  refs.cut = cutRow.querySelector('select');
  refs.cut.onchange = () => panel._onCut?.(refs.cut.value);
  // fabric
  const fabRow = el('div', 'color-row', '<div class="name">Tissu<small>Couleur de base</small></div><input type="color" title="Couleur du tissu">');
  refs.fabric = fabRow.querySelector('input');
  refs.fabric.oninput = () => { tee.fabric = refs.fabric.value; syncSwatches(); update({ editor: true }); };
  refs.fabric.onchange = () => host?.commit?.();
  refs.swatches = el('div', 'swatches tee-swatches');
  for (const [name, hex] of FABRICS) {
    const b = el('button');
    b.type = 'button'; b.title = name; b.style.background = hex; b.dataset.hex = hex;
    b.onclick = () => { tee.fabric = hex; refs.fabric.value = hex; syncSwatches(); changed(); };
    refs.swatches.appendChild(b);
  }
  refs.relief = slider('Plis du tissu', 0, 1, 0.05, () => tee.relief, (v) => { tee.relief = v; update(); }, (v) => Math.round(v * 100) + ' %',
    'Garde les plis et l\'ombrage peints dans la texture du jeu (0 = tissu uni).');
  const skinRow = el('label', 'tee-check', '<input type="checkbox"><span>Garder la peau du modèle</span>');
  skinRow.title = 'Les zones de peau peintes dans la texture du haut (encolure, bras nus) restent de la peau.';
  refs.skin = skinRow.querySelector('input');
  refs.skin.onchange = () => { tee.keepSkin = refs.skin.checked; changed(); };
  // side + editor
  refs.side = el('div', 'seg compact tee-side', '<button type="button" data-side="front">Devant</button><button type="button" data-side="back">Dos</button>');
  refs.side.onclick = (e) => {
    const s = e.target.closest('button')?.dataset.side;
    if (!s || s === ui.side) return;
    ui.side = s;
    if (tee.layers[ui.sel]?.side !== s) ui.sel = -1;
    syncPanel(); update();
  };
  const wrap = el('div', 'tee-editor checker');
  ed.canvas = el('canvas');
  ed.canvas.width = ed.canvas.height = EDITOR;
  ed.canvas.tabIndex = 0;
  ed.canvas.setAttribute('aria-label', 'Éditeur du motif : glisser pour déplacer, molette pour la taille');
  wrap.appendChild(ed.canvas);
  bindEditor(ed.canvas);
  // drop files on the editor
  wrap.addEventListener('dragover', (e) => { e.preventDefault(); wrap.classList.add('drop'); });
  wrap.addEventListener('dragleave', () => wrap.classList.remove('drop'));
  wrap.addEventListener('drop', (e) => { e.preventDefault(); wrap.classList.remove('drop'); addFiles(e.dataTransfer.files); });
  const hint = el('small', 'hint', 'Glisser = déplacer · coin = taille · poignée du haut = rotation (Maj : par 15°) · molette = taille, Maj + molette = rotation · flèches = ajuster · Suppr = retirer.');
  // add images
  const file = el('input');
  file.type = 'file'; file.accept = 'image/png,image/webp,image/gif,image/jpeg,image/svg+xml'; file.multiple = true; file.hidden = true;
  file.onchange = () => { addFiles(file.files); file.value = ''; };
  const add = el('button', 'pill wide', '<svg><use href="#i-layers"/></svg>Ajouter des images (PNG avec transparence)');
  add.type = 'button';
  add.onclick = () => file.click();
  // layers
  refs.list = el('div', 'tee-layers');
  // selected layer
  refs.ctrl = el('div', 'tee-ctrl');
  const pct = (v) => Math.round(v * 100) + ' %';
  const cur = () => tee.layers[ui.sel];
  const setCur = (k, v) => { const L = cur(); if (!L) return; L[k] = v; update({ sheet: L.side }); };
  refs.size = slider('Taille', 0.02, 1.5, 0.005, () => cur()?.w ?? 0.3, (v) => setCur('w', v), pct);
  refs.rot = slider('Rotation', -180, 180, 1, () => cur()?.rot ?? 0, (v) => setCur('rot', v), (v) => Math.round(v) + '°');
  refs.op = slider('Opacité', 0.05, 1, 0.05, () => cur()?.op ?? 1, (v) => setCur('op', v), pct);
  const acts = el('div', 'tee-acts');
  const act = (label, title, fn) => { const b = el('button', 'pill small', label); b.type = 'button'; b.title = title; b.onclick = fn; acts.appendChild(b); return b; };
  act('Centrer', 'Centrer horizontalement sur le T-shirt', () => { const L = cur(); if (L) { L.x = 0.5; changed({ sheet: L.side }); } });
  act('Miroir', 'Retourner l\'image', () => { const L = cur(); if (L) { L.flip = !L.flip; changed({ sheet: L.side }); } });
  act('Dupliquer', 'Copier l\'image', () => {
    const L = cur();
    if (!L || tee.layers.length >= MAX_LAYERS) return;
    tee.layers.splice(ui.sel + 1, 0, { ...L, uid: ++uidN, x: L.x + 0.03, y: L.y + 0.03 });
    ui.sel++;
    syncPanel(); changed({ sheet: L.side });
  });
  refs.flipSide = act('Passer au dos', 'Mettre l\'image de l\'autre côté du T-shirt', () => {
    const L = cur();
    if (!L) return;
    L.side = L.side === 'front' ? 'back' : 'front';
    ui.side = L.side;
    syncPanel(); changed({ all: true });
  });
  refs.ctrl.append(refs.size, refs.rot, refs.op, acts);
  const clear = el('button', 'pill small danger', 'Retirer toutes les images');
  clear.type = 'button';
  clear.onclick = () => { if (!tee.layers.length) return; tee.layers = []; ui.sel = -1; syncPanel(); changed({ all: true }); };
  refs.clear = clear;
  panel.append(cutRow, fabRow, refs.swatches, refs.relief, skinRow, refs.side, wrap, hint, add, file, refs.list, refs.ctrl, clear);
  syncPanel();
  return panel;
}
async function addFiles(list) {
  const files = [...(list || [])].filter((f) => /^image\//.test(f.type));
  if (!files.length) return;
  for (const f of files) {
    try { addLayer(await importFile(f)); } catch (err) { host?.status?.(`${f.name} : ${err.message}`, true); }
  }
  syncPanel();
  changed({ sheet: ui.side });
}
function syncSwatches() {
  refs.swatches?.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.hex.toLowerCase() === tee.fabric.toLowerCase()));
}
function syncControls() {
  const L = tee.layers[ui.sel];
  if (!refs.ctrl) return;
  refs.ctrl.hidden = !L;
  if (!L) return;
  refs.size._sync(); refs.rot._sync(); refs.op._sync();
  refs.flipSide.textContent = L.side === 'front' ? 'Passer au dos' : 'Passer devant';
}
let listKey = '';
function syncLayerList() {
  if (!refs.list) return;
  const key = tee.layers.map((L) => L.uid + L.side).join(',') + '|' + ui.sel + '|' + ui.side;
  if (key === listKey) return;
  listKey = key;
  refs.list.innerHTML = '';
  tee.layers.forEach((L, i) => {
    const row = el('div', 'tee-layer' + (i === ui.sel ? ' on' : '') + (L.side !== ui.side ? ' other' : ''));
    const rec = images.get(L.img);
    const th = el('span', 'th checker');
    if (rec?.url) th.style.backgroundImage = `url("${rec.url}")`;
    const nm = el('span', 'nm');
    nm.textContent = rec?.name || 'Image';
    const sd = el('small', null, L.side === 'front' ? 'Devant' : 'Dos');
    nm.appendChild(sd);
    const btn = (label, title, fn) => { const b = el('button', 'mini', label); b.type = 'button'; b.title = title; b.onclick = (e) => { e.stopPropagation(); fn(); }; return b; };
    const up = btn('↑', 'Monter (au-dessus des autres)', () => { if (i < tee.layers.length - 1) { [tee.layers[i], tee.layers[i + 1]] = [tee.layers[i + 1], tee.layers[i]]; ui.sel = i + 1; syncPanel(); changed({ all: true }); } });
    const down = btn('↓', 'Descendre', () => { if (i > 0) { [tee.layers[i], tee.layers[i - 1]] = [tee.layers[i - 1], tee.layers[i]]; ui.sel = i - 1; syncPanel(); changed({ all: true }); } });
    const del = btn('✕', 'Retirer', () => removeLayer(i));
    row.append(th, nm, up, down, del);
    row.onclick = () => { ui.sel = i; ui.side = L.side; syncPanel(); update(); };
    refs.list.prepend(row); // top layer first
  });
}
function syncPanel() {
  if (!panel) return;
  const st = host?.state?.();
  const char = st?.char;
  if (char) {
    const cuts = teeCuts(char);
    const sig = char.folder + cuts.length;
    if (refs.cut._sig !== sig) {
      refs.cut._sig = sig;
      refs.cut.innerHTML = '';
      cuts.forEach((it, i) => refs.cut.add(new Option(i === 0 ? CUT_BASE : (it.fr || it.name), it.model)));
    }
    const worn = st.equipped?.top?.item;
    refs.cut.value = worn?.tee ? worn.cut : cuts[0]?.model || '';
  }
  refs.fabric.value = tee.fabric;
  syncSwatches();
  refs.relief._sync();
  refs.skin.checked = tee.keepSkin;
  refs.side.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.side === ui.side));
  refs.clear.hidden = !tee.layers.length;
  listKey = '';
  syncControls();
  drawEditor();
}
