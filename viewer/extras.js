// Procedural accessories: glasses, animal ears and jewellery, built in code and attached to the head bone.
//
// Everything is built in a "canonical" head frame: +Y up, +Z front, X sideways, and one unit =
// half the width of the character's face. The viewer measures the face and the hair (see
// procFit in main.js) and maps this frame onto Bip01_Head, so one model fits every character.
//   glasses: origin between the eyes, on the lens plane
//   ears: origin on top of the head, above its centre
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// ---------- 2D outlines (CCW, closed, last point != first) ----------
// Low poly like the game's own glasses (the round "spin" glasses of every character: lenses
// of 12 sides, 185 triangles in all): an outline is a handful of corners, a round lens a 12-gon.
const N = 72; // points of the dense heart, cut down by corners()
const ellipse = (a, b, n = 12, rot = 0) => Array.from({ length: n }, (_, i) => {
  const t = rot + (i / n) * Math.PI * 2;
  return [a * Math.cos(t), b * Math.sin(t)];
});
const superEllipse = (a, b, p, n = 12) => Array.from({ length: n }, (_, i) => {
  const t = (i / n) * Math.PI * 2, c = Math.cos(t), s = Math.sin(t);
  return [a * Math.sign(c) * Math.abs(c) ** (2 / p), b * Math.sign(s) * Math.abs(s) ** (2 / p)];
});
const polygon = (n, r, rot = 0) => ellipse(r, r, n, rot);
// cut corners: every vertex becomes two, r away from it along its edges
// ([x, y, r] gives a vertex its own r; 0 keeps it sharp)
function chamfer(pts, r) {
  const out = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const p = pts[i], a = pts[(i - 1 + n) % n], b = pts[(i + 1) % n], rr = p[2] ?? r;
    if (!rr) { out.push([p[0], p[1]]); continue; }
    const la = Math.hypot(a[0] - p[0], a[1] - p[1]), lb = Math.hypot(b[0] - p[0], b[1] - p[1]);
    const ra = Math.min(rr, la * 0.45), rb = Math.min(rr, lb * 0.45);
    out.push([p[0] + (a[0] - p[0]) * ra / la, p[1] + (a[1] - p[1]) * ra / la], [p[0] + (b[0] - p[0]) * rb / lb, p[1] + (b[1] - p[1]) * rb / lb]);
  }
  return out;
}
const map = (pts, f) => pts.map(([x, y]) => f(x, y));
const area = (pts) => pts.reduce((s, p, i) => { const q = pts[(i + 1) % pts.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;
const ccw = (pts) => (area(pts) < 0 ? pts.slice().reverse() : pts);

// outward offset with a miter limit (keeps stars and hearts from spiking);
// d: one distance, or one per point
function offset(pts, d) {
  const n = pts.length;
  return pts.map((p, i) => {
    const a = pts[(i - 1 + n) % n], b = pts[(i + 1) % n];
    const n1 = norm([p[1] - a[1], a[0] - p[0]]), n2 = norm([b[1] - p[1], p[0] - b[0]]);
    const m = norm([n1[0] + n2[0], n1[1] + n2[1]]);
    const k = (d[i] ?? d) / Math.max(m[0] * n1[0] + m[1] * n1[1], 0.45);
    return [p[0] + m[0] * k, p[1] + m[1] * k];
  });
}
function norm(v) { const l = Math.hypot(v[0], v[1]) || 1; return [v[0] / l, v[1] / l]; }
const v2 = (pts) => pts.map(([x, y]) => new THREE.Vector2(x, y));
const bounds = (pts) => pts.reduce((b, [x, y]) => [Math.min(b[0], x), Math.max(b[1], x), Math.min(b[2], y), Math.max(b[3], y)], [Infinity, -Infinity, Infinity, -Infinity]);

// ---------- lens shapes (right lens, +x = toward the temple) ----------
const heart = () => Array.from({ length: N }, (_, i) => {
  const t = (i / N) * Math.PI * 2;
  const x = 16 * Math.sin(t) ** 3, y = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
  return [x * 0.019, y * 0.019 + 0.03];
});
const star = (r1, r2) => {
  const out = [];
  for (let k = 0; k < 10; k++) {
    const a0 = Math.PI / 2 + (k / 10) * Math.PI * 2, a1 = Math.PI / 2 + ((k + 1) / 10) * Math.PI * 2;
    const ra = k % 2 ? r2 : r1, rb = k % 2 ? r1 : r2;
    for (let j = 0; j < 5; j++) {
      const f = j / 5;
      out.push([(1 - f) * ra * Math.cos(a0) + f * rb * Math.cos(a1), (1 - f) * ra * Math.sin(a0) + f * rb * Math.sin(a1)]);
    }
  }
  return out;
};
// five petals of four corners each: the notch before the petal, a shoulder, the tip, a shoulder
const flower = () => Array.from({ length: 20 }, (_, i) => {
  const a = Math.PI / 2 + (Math.floor(i / 4) / 5) * Math.PI * 2 + [-0.628, -0.36, 0, 0.36][i % 4];
  const r = [0.15, 0.27, 0.31, 0.27][i % 4];
  return [r * Math.cos(a), r * Math.sin(a)];
});
// half-moon: the lower half of an oval under a straight top
const halfmoon = () => [...Array.from({ length: 7 }, (_, k) => [0.27 * Math.cos(Math.PI * (1 + k / 6)), 0.17 * Math.sin(Math.PI * (1 + k / 6))]), [0.25, 0.035], [-0.25, 0.035]];
// visor: columns [x, bottom, top] of its right half, mirrored; the outline runs along the
// bottom from left to right, then back along the top, so the lens is a strip of quads that
// can wrap round the face (GLASSES.shield.bend)
const VISOR = [[0, -0.02, 0.3], [0.12, -0.13, 0.3], [0.28, -0.24, 0.3], [0.6, -0.2, 0.3], [0.9, -0.13, 0.26], [1.0, 0, 0.17]];
const visor = () => {
  const cols = [...VISOR.slice(1).reverse().map(([x, b, t]) => [-x, b, t]), ...VISOR];
  return [...cols.map(([x, b]) => [x, b]), ...cols.slice().reverse().map(([x, , t]) => [x, t])];
};

// cx: lens centre from the middle of the face; t: frame width (brow: its width over the top
// of the lens); the lenses are turned back a little (WRAP in buildGlasses)
export const GLASSES = {
  round:    { fr: 'Rondes', cx: 0.43, t: 0.035, lens: () => ellipse(0.26, 0.26) },
  oval:     { fr: 'Ovales', cx: 0.43, t: 0.04, lens: () => ellipse(0.32, 0.21) },
  rect:     { fr: 'Rectangulaires', cx: 0.44, t: 0.045, lens: () => chamfer([[-0.33, -0.18], [0.33, -0.18], [0.33, 0.18], [-0.33, 0.18]], 0.06) },
  square:   { fr: 'Carrées épaisses', cx: 0.44, t: 0.08, lens: () => chamfer([[-0.3, -0.2], [0.28, -0.2], [0.36, 0.2], [-0.34, 0.21]], 0.07) },
  cateye:   { fr: 'Œil de chat', cx: 0.44, t: 0.06, lens: () => chamfer([[-0.3, -0.12], [-0.12, -0.21], [0.22, -0.17], [0.38, 0.06], [0.42, 0.27, 0.03], [-0.31, 0.15]], 0.07) },
  aviator:  { fr: 'Aviateur', cx: 0.44, t: 0.025, lens: () => map(ellipse(0.32, 0.25), (x, y) => [x, y < 0 ? y * (1.05 - 0.35 * (x / 0.32)) : y * 0.85]) },
  halfmoon: { fr: 'Demi-lune', cx: 0.42, t: 0.03, y: -0.1, lens: halfmoon },
  browline: { fr: 'Clubmaster', cx: 0.44, t: 0.02, brow: 0.085, lens: () => map(superEllipse(0.31, 0.21, 3), (x, y) => [x, y < 0 ? y * 1.05 : y * 0.9]) },
  hexagon:  { fr: 'Hexagonales', cx: 0.44, t: 0.035, lens: () => polygon(6, 0.29) },
  octagon:  { fr: 'Octogonales', cx: 0.44, t: 0.035, lens: () => polygon(8, 0.28, Math.PI / 8) },
  heart:    { fr: 'Cœur', cx: 0.45, t: 0.05, lens: () => corners(heart(), 14) },
  star:     { fr: 'Étoile', cx: 0.46, t: 0.05, lens: () => corners(star(0.34, 0.16), 10) },
  flower:   { fr: 'Fleur', cx: 0.44, t: 0.045, lens: flower },
  butterfly:{ fr: 'Papillon XXL', cx: 0.47, t: 0.06, lens: () => chamfer([[-0.3, -0.2], [0.05, -0.3], [0.38, -0.18], [0.46, 0.2], [0.3, 0.3], [-0.32, 0.18]], 0.1) },
  shield:   { fr: 'Masque visière', single: true, t: 0.05, bend: 0.3, lens: visor },
  rimless:  { fr: 'Sans monture', cx: 0.43, t: 0, lens: () => superEllipse(0.31, 0.2, 2.6) },
  monocle:  { fr: 'Monocle', cx: 0.43, t: 0.03, mono: true, lens: () => ellipse(0.25, 0.25) },
};

// colourways: [suffix, label, frame, lens, lens opacity, frame texture (glassTexture)]
const CLEAR_LENS = ['#e8f4ff', 0.16];
const FRAMES = [
  ['noir', 'Noir', '#18181c', ...CLEAR_LENS], ['ecaille', 'Écaille', '#b8773a', ...CLEAR_LENS, 'glass-shell'], ['dore', 'Doré', '#d4af37', ...CLEAR_LENS],
  ['argent', 'Argent', '#c9ced6', ...CLEAR_LENS], ['rose', 'Rose', '#f28fb4', ...CLEAR_LENS], ['rouge', 'Rouge', '#c8102e', ...CLEAR_LENS],
  ['blanc', 'Blanc', '#f4f1ee', ...CLEAR_LENS], ['bleu', 'Bleu', '#2f56c9', ...CLEAR_LENS],
  ['soleil', 'Solaires', '#18181c', '#16161a', 0.86], ['miroir', 'Miroir bleu', '#d4af37', '#2f8fff', 0.75],
  ['rosees', 'Verres rosés', '#f4f1ee', '#ff6fa8', 0.55], ['ambre', 'Verres ambrés', '#6b3a1e', '#e39a2b', 0.6],
];
const FRAMES_BY_SHAPE = {
  heart: ['rouge', 'rose', 'rosees', 'noir', 'dore', 'blanc'],
  star: ['dore', 'rose', 'bleu', 'miroir', 'rosees', 'noir'],
  flower: ['rose', 'blanc', 'dore', 'rosees', 'ambre'],
  shield: ['blanc', 'noir', 'miroir', 'ambre', 'rosees'],
  monocle: ['dore', 'argent', 'noir'],
  rimless: ['argent', 'dore', 'soleil', 'rosees', 'ambre'],
  aviator: ['dore', 'argent', 'noir', 'soleil', 'miroir', 'ambre'],
  butterfly: ['noir', 'ecaille', 'blanc', 'rose', 'soleil', 'rosees'],
};

// ---------- ears ----------
// Low poly like the game's own models: a grid of a few rows along the ear and 5 columns
// across it, a cupped front (fur rim, inner part, fur near the tip) and a rounded back,
// smooth-shaded, with small painted textures (earTexture) for the fur and the inside.
// shape: tri [half base width, height, tip lean, side bulge] or long [half width, length, pinch];
// rows: where the rows sit along the ear (0 = base, 1 = tip);
// bend = droop (rad) over bendLen, cup = how much the ear is hollowed,
// s = distance from the middle of the head, tilt = outward lean, inner = width of the inside
const TRI_ROWS = [0, 0.38, 0.72, 1];
const TALL_ROWS = [0, 0.3, 0.58, 0.82, 1];
const LONG_ROWS = [0, 0.12, 0.3, 0.5, 0.7, 0.86, 1];
export const EARS = {
  cat:    { fr: 'Chat', s: 0.6, tilt: 0.38, cup: 0.5, depth: 0.09, tri: [0.32, 0.68], rows: TRI_ROWS, inner: 0.62 },
  lynx:   { fr: 'Chat à pompons', s: 0.6, tilt: 0.32, cup: 0.5, depth: 0.09, tri: [0.32, 0.76, 0.05], rows: TRI_ROWS, inner: 0.6, tuft: true },
  rabbit: { fr: 'Lapin', s: 0.36, tilt: 0.22, cup: 0.9, depth: 0.08, long: [0.2, 1.4], rows: LONG_ROWS, inner: 0.7 },
  lop:    { fr: 'Lapin bélier', s: 0.62, tilt: 0.35, cup: 0.5, depth: 0.08, bend: 2.5, bendLen: 0.3, long: [0.21, 1.25], rows: LONG_ROWS, inner: 0.7 },
  dog:    { fr: 'Chien (tombantes)', s: 0.74, tilt: 0.4, cup: 0.4, depth: 0.08, bend: 2.7, bendLen: 0.2, long: [0.26, 1.3, 0.55], rows: LONG_ROWS, inner: 0.72 },
  shiba:  { fr: 'Chien (pointues)', s: 0.62, tilt: 0.35, cup: 0.6, depth: 0.1, tri: [0.35, 0.62, 0.06, 0.09], rows: TRI_ROWS, inner: 0.6 },
  wolf:   { fr: 'Loup', s: 0.64, tilt: 0.3, cup: 0.55, depth: 0.11, tri: [0.36, 1.02, 0.07, 0.05], rows: TALL_ROWS, inner: 0.58, tuft: true },
  fox:    { fr: 'Renard', s: 0.64, tilt: 0.36, cup: 0.6, depth: 0.1, tri: [0.38, 0.98, 0.05, 0.08], rows: [0, 0.3, 0.52, 0.68, 0.85, 1], inner: 0.6, tip: 0.68 },
};
// [suffix, label, fur, inner]
const FURS = {
  cat: [['noir', 'Noir', '#1c1a1d', '#f4a6b8'], ['blanc', 'Blanc', '#f4f1ee', '#f7b6c6'], ['roux', 'Roux', '#d9772f', '#f6c0b0'], ['gris', 'Gris', '#8e939c', '#f4a6b8'], ['rose', 'Rose', '#ffb3d1', '#ffffff'], ['cheveux', 'Couleur des cheveux', 'hair', '#f4a6b8']],
  lynx: [['tigre', 'Fauve', '#b07a45', '#efe3cf'], ['gris', 'Gris', '#8e939c', '#efe3cf'], ['noir', 'Noir', '#1c1a1d', '#c8c2ba'], ['cheveux', 'Couleur des cheveux', 'hair', '#efe3cf']],
  rabbit: [['blanc', 'Blanc', '#f6f3ef', '#f7b6c6'], ['noir', 'Noir', '#1c1a1d', '#f4a6b8'], ['brun', 'Brun', '#7a5236', '#f2c2b5'], ['gris', 'Gris', '#a3a7ae', '#f7b6c6'], ['rose', 'Rose', '#ffb3d1', '#ffffff'], ['cheveux', 'Couleur des cheveux', 'hair', '#f7b6c6']],
  lop: [['creme', 'Crème', '#efe2c8', '#f2c2b5'], ['brun', 'Brun', '#7a5236', '#f2c2b5'], ['blanc', 'Blanc', '#f6f3ef', '#f7b6c6'], ['gris', 'Gris', '#a3a7ae', '#f7b6c6'], ['cheveux', 'Couleur des cheveux', 'hair', '#f2c2b5']],
  dog: [['brun', 'Brun', '#6e4428', '#c48f74'], ['noir', 'Noir', '#1c1a1d', '#4a3a3a'], ['creme', 'Crème', '#e9d4ae', '#e6b9a4'], ['blanc', 'Blanc', '#f4f1ee', '#f1c3b6'], ['cheveux', 'Couleur des cheveux', 'hair', '#c48f74']],
  shiba: [['roux', 'Roux', '#d9772f', '#f4e7d6'], ['noir', 'Noir et feu', '#1c1a1d', '#e8c9a0'], ['creme', 'Crème', '#e9d4ae', '#fff6ea'], ['cheveux', 'Couleur des cheveux', 'hair', '#f4e7d6']],
  wolf: [['gris', 'Gris', '#7d828c', '#e7e1d8'], ['noir', 'Noir', '#1c1a1d', '#8a8f99'], ['blanc', 'Blanc', '#eeeef2', '#d9d4ce'], ['brun', 'Brun', '#6e4c32', '#e7d6c2'], ['cheveux', 'Couleur des cheveux', 'hair', '#e7e1d8']],
  fox: [['roux', 'Roux', '#e0702a', '#fff4e8'], ['arctique', 'Arctique', '#f4f4f6', '#dfe3ea'], ['argent', 'Argenté', '#5b5f68', '#e7e1d8'], ['cheveux', 'Couleur des cheveux', 'hair', '#fff4e8']],
};

// ---------- catalogue: items in the same shape as the game's (one model, several colourways) ----------
export function procItems(slot) {
  const out = [];
  if (slot === 'glasses') {
    for (const [shape, g] of Object.entries(GLASSES)) {
      const keep = FRAMES_BY_SHAPE[shape];
      const ways = keep ? keep.map((k) => FRAMES.find((f) => f[0] === k)) : FRAMES;
      for (const [suf, label, frame, lens, opacity, frameTex] of ways) {
        const name = g.mono ? g.fr : `Lunettes ${g.fr[0].toLowerCase()}${g.fr.slice(1)}`;
        out.push(item(`glasses_${shape}`, `${suf}`, `${name} · ${label}`, { kind: 'glasses', shape, frame, lens, opacity, frameTex }));
      }
    }
  } else if (slot === 'ears') {
    for (const [type, e] of Object.entries(EARS)) {
      for (const [suf, label, fur, inner] of FURS[type]) {
        out.push(item(`ears_${type}`, suf, `Oreilles de ${e.fr.toLowerCase()} · ${label}`, { kind: 'ears', type, fur, inner }));
      }
    }
  } else if (slot === 'earrings') {
    for (const [type, e] of Object.entries(EARRINGS)) {
      for (const [suf, label, metal, stone] of e.ways.map(way)) {
        out.push(item(`earrings_${type}`, suf, `${e.fr} · ${label}`, { kind: 'earrings', type, metal, stone }));
      }
    }
  } else if (slot === 'piercings') {
    for (const [suf, label, metal, stone] of PIERCING_WAYS) {
      out.push(item('piercings', suf, `Piercings · ${label}`, { kind: 'piercings', metal, stone }));
    }
  } else if (slot === 'bracelets') {
    for (const [type, b] of Object.entries(BRACELETS)) {
      for (const [suf, label, metal, stone] of b.ways.map(way)) {
        out.push(item(`bracelets_${type}`, suf, `${b.fr} · ${label}`, { kind: 'bracelet', type, metal, stone }));
      }
    }
  }
  return out;
}
function item(model, suf, fr, proc) {
  return { proc, model: 'proc_' + model, id: `proc_${model}_${suf}`, name: `${model}_${suf}`, fr, glb: `proc:${model}:${suf}`,
    folder: '', textures: [], hides: [], icon: null };
}

// ---------- builders ----------
// mat(spec) -> THREE.Material; spec = { key, hex, label, opacity }
// fit: glasses, see buildGlasses; ears { surface(s) -> height of the hair at x = s }
export function buildProc(proc, fit, mat) {
  if (proc.kind === 'earrings') return buildEarring(proc, mat);
  if (proc.kind === 'bracelet') return buildBracelet(proc, mat);
  if (proc.kind === 'piercings') return buildPiercing(proc, fit, mat);
  return proc.kind === 'glasses' ? buildGlasses(proc, fit, mat) : buildEars(proc, fit, mat);
}

function extrude(outer, holes, depth, bevel) {
  const shape = new THREE.Shape(v2(ccw(outer)));
  for (const h of holes) shape.holes.push(new THREE.Path(v2(ccw(h).slice().reverse())));
  const g = new THREE.ExtrudeGeometry(shape, {
    depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel * 0.8, bevelSegments: 2, curveSegments: 4,
  });
  g.translate(0, 0, -depth / 2);
  g.computeVertexNormals();
  return g;
}
// ---------- glasses ----------
// Low poly like the game's own (its round, sun and rimless glasses run from 130 to 300
// triangles): a rim is a front face and an outer wall, 4 triangles a corner, its back left
// open; lenses are flat polygons; temples and bridge are bars of 3 or 4 sides; no bevels.
// Every face is shaded flat (facet), and small painted textures (glassTexture) carry the detail.

// rim of a lens: front face from the lens outline (inner) to its offset (outer) at z = zf, and
// the outer wall back to z = zb. uv: u round the lens, v = 0 on the inner edge, 0.5 on the
// outer edge, 1 at the back of the wall
function rimGeometry(inner, outer, zf, zb) {
  const m = mesher(), n = inner.length;
  const row = (pts, z, v) => Array.from({ length: n + 1 }, (_, i) => m.v([...pts[i % n], z], [i / n, v], 0));
  const a = row(inner, zf, 0), b = row(outer, zf, 0.5), c = row(outer, zb, 1);
  for (let i = 0; i < n; i++) { m.quad(a[i], b[i], b[i + 1], a[i + 1]); m.quad(b[i], c[i], c[i + 1], b[i + 1]); }
  return m.geo();
}
// flat lens (or the glint painted over it) from its outline; uv = the outline's bounding box.
// strip: the outline is a row of columns (see visor), meshed as quads from one to the next
function lensGeometry(pts, z, strip) {
  const [x0, x1, y0, y1] = bounds(pts), n = pts.length, pos = [], uv = [], idx = [];
  for (const [x, y] of pts) { pos.push(x, y, z); uv.push((x - x0) / (x1 - x0), (y - y0) / (y1 - y0)); }
  if (strip) for (let c = 0; c < n / 2 - 1; c++) idx.push(c, c + 1, n - 2 - c, c, n - 2 - c, n - 1 - c);
  else for (const f of THREE.ShapeUtils.triangulateShape(v2(pts), [])) idx.push(...f);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}
// a bar swept along a few points (temples, bridge, chain): `sides` flat faces, half sizes w
// (sideways) and h (along up), a cap on its last point. uv: u along the bar, v round it
function rail(points, w, h, sides = 4, up = [0, 1, 0], cap = true) {
  const P = points.map((p) => new THREE.Vector3(...p)), m = mesher();
  const upv = new THREE.Vector3(...up), t = new THREE.Vector3(), s = new THREE.Vector3(), q = new THREE.Vector3();
  let len = 0;
  const at = P.map((p, i) => (len += i ? p.distanceTo(P[i - 1]) : 0));
  // 4 sides: a box square to `up`; 3 sides: a ridge on top
  const a0 = sides === 4 ? Math.PI / 4 : Math.PI / 2, k = sides === 4 ? Math.SQRT2 : 1;
  const rings = P.map((p, i) => {
    t.subVectors(P[Math.min(i + 1, P.length - 1)], P[Math.max(i - 1, 0)]).normalize();
    s.crossVectors(upv, t).normalize();
    q.crossVectors(t, s);
    return Array.from({ length: sides + 1 }, (_, j) => {
      const a = a0 + (j / sides) * Math.PI * 2;
      return m.v(p.clone().addScaledVector(s, Math.cos(a) * w * k).addScaledVector(q, Math.sin(a) * h * k).toArray(), [at[i] / len, j / sides], 0);
    });
  });
  for (let i = 0; i + 1 < rings.length; i++) for (let j = 0; j < sides; j++) m.quad(rings[i][j], rings[i][j + 1], rings[i + 1][j + 1], rings[i + 1][j]);
  if (cap) { const r = rings[rings.length - 1]; for (let j = 1; j + 1 < sides; j++) m.tri(r[0], r[j], r[j + 1]); }
  return m.geo();
}
// where an outline is widest (largest x) at height y
function edgeX(pts, y) {
  let best = -Infinity;
  pts.forEach((a, i) => {
    const b = pts[(i + 1) % pts.length];
    if ((a[1] - y) * (b[1] - y) > 0 || a[1] === b[1]) return;
    best = Math.max(best, a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]));
  });
  return isFinite(best) ? best : bounds(pts)[1];
}

// is (x, y) inside an outline
function inside(pts, x, y) {
  let c = false;
  pts.forEach((a, i) => {
    const b = pts[(i + 1) % pts.length];
    if ((a[1] > y) !== (b[1] > y) && x < a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1])) c = !c;
  });
  return c;
}

// fit (main.js procFit): eyeX half the distance between the eyes; headW half the width of the
// face at the eyes; ear [x, y, z] where the temples rest on the ears; face(x, y) -> z of the
// face seen from the front, side(y, z) -> its half width there (ray casts on the face model);
// tilt of the lenses (rad, top forward). Everything is optional (the thumbnails have no head).
const WRAP = 0.1; // the lenses are turned back by this much (rad)
const CLEAR = 0.03; // room kept between the face and the glasses
const NOSE = 0.22, NOSE_SINK = 0.1; // half width of the nose, and how deep a rim may sink into it
function buildGlasses(p, fit, mat) {
  const g = GLASSES[p.shape];
  const group = new THREE.Group();
  const meshes = [];
  const frameM = mat({ key: 'proc:monture', hex: p.frame, label: 'Monture', tex: p.frameTex || 'glass-frame' });
  const lensM = mat({ key: 'proc:verres', hex: p.lens, label: 'Verres', opacity: p.opacity, tex: 'glass-lens' });
  // the painted reflection: its own layer just over the lens, so it stays white on dark lenses
  const glintM = mat({ key: 'proc:reflet', hex: '#ffffff', label: 'Reflets des verres', opacity: 0.99, tex: 'glass-glint' });
  const parts = { frame: [], temple: [], lens: [], glint: [] };
  const headW = fit.headW ?? 1.05;
  const t = g.t, depth = Math.max(0.035, t * 0.7);
  const y0 = g.y || 0;
  const lensPts = ccw(g.lens());
  const [bx0, bx1, by0, by1] = bounds(lensPts); // right lens: outer edge = +x
  // lens centres follow the eyes when they are set wider than the model's default
  const cx = g.single ? 0 : Math.max(g.cx || 0, Math.min(fit.eyeX || 0, 0.62));
  // frame width at every corner: the brow bar covers the top of the lens
  const width = lensPts.map(([, y]) => (g.brow && y > by1 * 0.15 ? g.brow : g.brow && y > -0.02 ? (g.brow + t) / 2 : t));
  const rimPts = offset(lensPts, width);
  const hingeY = g.single ? by1 * 0.4 : by1 * 0.55; // in the lens's own frame
  const hingeX = edgeX(rimPts, hingeY);
  const zLens = t > 0 ? depth / 2 - 0.006 : 0;
  const r = Math.max(0.014, t * 0.32); // half thickness of the bars
  // lens frame -> head frame: turned back (WRAP), tilted, moved in front of its eye
  let push = 0;
  const place = (sx) => new THREE.Matrix4().makeTranslation(sx * cx, y0, push)
    .multiply(new THREE.Matrix4().makeRotationY(g.single ? 0 : sx * WRAP))
    .multiply(new THREE.Matrix4().makeRotationX(fit.tilt || 0));
  // a point of the right lens's frame in the head frame (the visor wraps round the face:
  // its z falls with x squared)
  const at = (x, y, z = 0) => new THREE.Vector3(x, y, z - (g.bend || 0) * x * x).applyMatrix4(place(1)).toArray();
  if (fit.face) {
    // clear of the face: the glasses come forward until the corners of the rims, a few points
    // inside the lenses and the bridge are all in front of it
    const pts = rimPts.map(([x, y]) => at(x, y, -depth / 2));
    for (let i = 1; i < 5; i++) for (let j = 1; j < 4; j++) {
      const x = bx0 + (bx1 - bx0) * i / 5, y = by0 + (by1 - by0) * j / 4;
      if (inside(lensPts, x, y)) pts.push(at(x, y, -depth / 2));
    }
    for (const [x, y, z] of pts) {
      // beside the nose the rims may sink into it a little: they rest on it
      const room = Math.abs(x) < NOSE ? CLEAR - NOSE_SINK : CLEAR;
      for (const sx of g.single || g.mono ? [1] : [1, -1]) push = Math.max(push, fit.face(sx * x, y) + room - z);
    }
    if (!g.single && !g.mono) push = Math.max(push, fit.face(0, y0 + 0.11) + CLEAR / 2 - (0.03 - r * 1.1));
    push = Math.min(push, 0.3);
  }
  group.userData.push = push; // console debugging
  const wrap = (geo) => {
    if (!g.bend) return geo;
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) pos.setZ(i, pos.getZ(i) - g.bend * pos.getX(i) ** 2);
    return geo;
  };
  for (const sx of g.single || g.mono ? [1] : [1, -1]) {
    const pts = sx < 0 ? ccw(map(lensPts, (x, y) => [-x, y])) : lensPts;
    const M = place(sx);
    const put = (list, geo) => list.push(facet(wrap(geo)).applyMatrix4(M));
    if (t > 0) put(parts.frame, rimGeometry(pts, offset(pts, sx < 0 ? width.slice().reverse() : width), depth / 2, -depth / 2));
    put(parts.lens, lensGeometry(pts, zLens, g.single));
    put(parts.glint, lensGeometry(pts, zLens + 0.004, g.single));
  }
  const hinge = at(hingeX - 0.01, hingeY, -depth / 4);
  // where the temples rest on the ears
  const W = Math.max(headW + 0.06, 0.9);
  const ear = fit.ear || [W, hinge[1], -1.0];
  const earX = Math.max(ear[0], hinge[0] - 0.1), earY = Math.max(hinge[1] - 0.15, Math.min(hinge[1] + 0.4, ear[1]));
  if (g.single) {
    // elastic strap round the head, from one side of the visor to the other: a ribbon
    const m = mesher(), n = 8, back = -ear[2] + 0.9, row = [];
    for (let k = 0; k <= n; k++) {
      const a = (k / n) * Math.PI, e = Math.abs(Math.cos(a)) ** 3; // the ends meet the visor
      const x = Math.cos(a) * (e * hinge[0] + (1 - e) * Math.max(earX + 0.12, hinge[0])), z = hinge[2] - Math.sin(a) * (back + hinge[2]);
      row.push([m.v([x, hinge[1] - 0.085, z], [k / n, 0.06], 0), m.v([x, hinge[1] + 0.085, z], [k / n, 0.44], 0)]);
    }
    for (let k = 0; k < n; k++) m.quad(row[k][0], row[k + 1][0], row[k + 1][1], row[k][1]);
    parts.temple.push(facet(m.geo()));
  } else if (g.mono) {
    // a fine chain from the monocle down to the collar
    parts.temple.push(facet(rail([[hinge[0], y0 - 0.1, push], [hinge[0] + 0.07, y0 - 0.45, push - 0.05], [W * 0.9, y0 - 0.85, -0.35], [W, y0 - 1.15, -0.7]], 0.012, 0.012, 3, [0, 0, 1], false)));
  } else {
    // bridge: a low arch between the lenses
    const inner = at(bx0 - t * 0.3, 0.06);
    parts.frame.push(facet(rail([inner, [0, inner[1] + 0.05, inner[2] + 0.03], [-inner[0], inner[1], inner[2]]], r * 1.1, r * 1.1, 3, [0, 1, 0], false)));
    // temples: straight to the ears (round the side of the face where it is in the way), a
    // short drop behind them
    // a point of the temple, moved out of the face where the face is in the way (by `most` at most)
    const clear = ([x, y, z], most) => [fit.side ? Math.max(x, Math.min(fit.side(y, z) + CLEAR, x + most)) : x, y, z];
    // the bar lies on top of the ear: its lower edge, not its middle, is at the ear's top,
    // and it goes up a little more while an ear (a step out of the skull) is still under it
    const h = r * 1.3, w = r * 0.8;
    let restY = earY + h + 0.01;
    if (fit.side) for (let k = 0; k < 6 && fit.side(restY - h - 0.03, ear[2]) + CLEAR + w - earX > 0.06; k++) restY += 0.03;
    const rest = [fit.side ? Math.max(earX, Math.min(fit.side(restY - h, ear[2]) + CLEAR + w, earX + 0.1)) : earX, restY, ear[2]];
    const mid = clear([0, 1, 2].map((k) => (hinge[k] + rest[k]) / 2), 0.25);
    const way = mid[0] > (hinge[0] + rest[0]) / 2 ? [mid] : [];
    // the tip follows the skull behind the ear instead of sinking into it
    const tip = [rest[0] - 0.03, earY - 0.1, ear[2] - 0.15];
    if (fit.side) {
      // the face beside the tip, down to its lower edge and a little toward the ear; the tip
      // goes further back while the ear is still beside it, then out of what is left
      const beside = (z) => Math.max(...[0, h].flatMap((dy) => [0, 0.05].map((dz) => fit.side(tip[1] - dy, z + dz)))) + CLEAR + w;
      for (let k = 0; k < 3 && beside(tip[2]) - tip[0] > 0.06; k++) tip[2] -= 0.05;
      tip[0] = Math.max(tip[0], Math.min(beside(tip[2]), tip[0] + 0.15));
    }
    for (const sx of [1, -1]) {
      parts.temple.push(facet(rail([hinge, ...way, rest, tip].map(([x, y, z]) => [sx * x, y, z]), r * 0.8, r * 1.3)));
    }
  }
  const add = (list, m, order) => {
    if (!list.length) return null;
    const o = new THREE.Mesh(list.length > 1 ? mergeGeometries(list) : list[0], m);
    if (order) o.renderOrder = order;
    group.add(o); meshes.push(o);
    return o;
  };
  add(parts.frame, frameM);
  const temples = add(parts.temple, frameM);
  if (temples) temples.userData.temple = true; // left out of the thumbnails' framing
  add(parts.lens, lensM, 2);
  add(parts.glint, glintM, 3);
  return { group, meshes };
}

function bend(geo, B, Lb) {
  // droop: the first Lb of the ear curls sideways (+x) by B radians around an axis parallel
  // to Z, the rest carries on straight (a lop ear hangs, it does not roll up)
  if (!B) return;
  const R = Lb / B;
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y0 = pos.getY(i), y = Math.max(0, y0);
    const th = Math.min(y, Lb) / R, rest = Math.max(0, y - Lb);
    pos.setXY(i, R - (R - x) * Math.cos(th) + rest * Math.sin(th), (R - x) * Math.sin(th) + rest * Math.cos(th) + Math.min(0, y0));
  }
  geo.computeVertexNormals();
}
function cup(geo, k) {
  // hollow: the ear's sides come forward so its inside faces the front
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) pos.setZ(i, pos.getZ(i) + k * pos.getX(i) ** 2);
  geo.computeVertexNormals();
}

// half width w(t), centre c(t) and length of an ear, t = 0 at the base, 1 at the tip
function earProfile(e) {
  if (e.tri) {
    const [bw, h, tipX = 0.03, bulge = 0.06] = e.tri;
    return { len: h, w: (t) => bw * (1 - t) + 2 * bulge * t * (1 - t), c: (t) => tipX * t };
  }
  const [bw, len, pinch = 0.5] = e.long;
  return {
    len, c: () => 0,
    w: (t) => {
      const f = Math.min(1, t / 0.35);
      return bw * Math.sqrt(Math.max(0, 1 - (2 * t - 1) ** 2)) * (pinch + (1 - pinch) * f * f * (3 - 2 * f));
    },
  };
}
// rows of the grid: the ear's own, a few more where it bends, one where the dark tip starts
function earRows(e, len) {
  const rows = [...e.rows];
  if (e.bend) for (let k = 1; k <= 4; k++) rows.push((k / 4) * e.bendLen / len);
  if (e.tip) rows.push(e.tip);
  rows.sort((a, b) => a - b);
  return rows.filter((t, i) => i === 0 || t - rows[i - 1] > 0.02 || t === 1);
}
// One ear: { fur, inner, tip } indexed geometries, x across, y along the ear, front = +z.
// Columns: back at u = -1, -0.5, 0, 0.5, 1; front at u = -1, -k, 0, k, 1 (k = edge of the
// inside). The front is hollow: the inside sits behind the fur rim. uv: u across, v along.
// el, ew: length and width factors (user adjustment)
function earGeometry(e, el = 1, ew = 1) {
  const P0 = earProfile(e);
  const P = { len: P0.len * el, w: (t) => P0.w(t) * ew, c: (t) => P0.c(t) * ew };
  const T = earRows(e, P.len), n = T.length, k = e.inner;
  const tipRow = e.tip ? T.indexOf(e.tip) : n - 1;
  const innerEnd = Math.min(n - 2, tipRow);
  const th = (t) => e.depth * (1 - 0.55 * t);
  const FU = [-1, -k, 0, k, 1], BU = [-1, -0.5, 0, 0.5, 1];
  // the inside narrows to a point at its top row
  const front = (i, j) => {
    const t = T[i], h = th(t), u = i === innerEnd && j % 2 ? FU[j] * 0.3 : FU[j];
    return [P.c(t) + u * P.w(t), t * P.len, [h / 2, h * 0.3, -h * 0.15, h * 0.3, h / 2][j]];
  };
  const back = (i, j) => { const t = T[i], h = th(t); return [P.c(t) + BU[j] * P.w(t), t * P.len, -h / 2 - h * 0.35 * (1 - BU[j] ** 2)]; };
  const parts = { fur: mesher(), inner: mesher(), tip: e.tip ? mesher() : null };
  // a patch of the grid: rows r0..r1, columns cols; pt(i, j) -> position, uv(i, j) -> uv
  const patch = (m, r0, r1, cols, pt, uv, flip) => {
    if (!m || r1 <= r0) return;
    const id = [];
    for (let i = r0; i <= r1; i++) id.push(cols.map((j) => m.v(pt(i, j), uv(i, j), T[i])));
    for (let a = 0; a < r1 - r0; a++) for (let b = 0; b < cols.length - 1; b++) {
      const q = [id[a][b], id[a][b + 1], id[a + 1][b + 1], id[a + 1][b]];
      if (flip) q.reverse();
      m.quad(...q);
    }
  };
  // fur below the tip, dark tip above it (fox), same layout
  const split = (cols, pt, uv, flip) => {
    patch(parts.fur, 0, tipRow, cols, pt, uv, flip);
    patch(parts.tip, tipRow, n - 1, cols, pt, uv, flip);
  };
  const uvAt = (U) => (i, j) => [(U[j] + 1) / 2, T[i]];
  split([0, 1, 2, 3, 4], back, uvAt(BU), true);
  split([0, 1], front, uvAt(FU), false);
  split([3, 4], front, uvAt(FU), false);
  // the middle of the front: inside up to innerEnd, fur (or tip) above
  patch(parts.inner, 0, innerEnd, [1, 2, 3], front, (i, j) => [(FU[j] / k + 1) / 2, T[i] / T[innerEnd]], false);
  patch(parts.fur, innerEnd, tipRow, [1, 2, 3], front, uvAt(FU), false);
  patch(parts.tip, Math.max(innerEnd, tipRow), n - 1, [1, 2, 3], front, uvAt(FU), false);
  // the edges: front rim to back rim
  for (const [j, flip] of [[0, true], [4, false]]) {
    split([0, 1], (i, c) => (c ? back(i, j) : front(i, j)), (i, c) => [j / 4 + (c ? (j ? -0.04 : 0.04) : 0), T[i]], flip);
  }
  return { fur: parts.fur.geo(), inner: parts.inner.geo(), tip: parts.tip?.geo(), len: P.len, tipX: P.c(1) };
}
function mesher() {
  const pos = [], uv = [], idx = [], ts = [];
  return {
    v(p, q, t) { pos.push(...p); uv.push(...q); ts.push(t); return pos.length / 3 - 1; },
    quad(a, b, c, d) { idx.push(a, b, c, a, c, d); },
    tri(a, b, c) { idx.push(a, b, c); },
    geo() {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.userData.t = ts; // place along the ear of every vertex (0 = base), for conform()
      g.setIndex(idx);
      g.computeVertexNormals();
      return g;
    },
  };
}

// how deep the base of an ear goes into the hair
const SINK = 0.07;
// The base of the ear follows the hair under it: each vertex of the base row moves up or down
// (in the head frame) to sit SINK under the hair right below it; the rows above move with the
// nearest base vertex, less and less up to t = 0.3, so the ear keeps its shape.
// height(x, z) -> height of the hair, -Infinity where there is none.
function conform(group, ear, height, sink = SINK) {
  group.updateMatrixWorld(true);
  const v = new THREE.Vector3(), d = new THREE.Vector3();
  for (const m of ear.children) {
    const ts = m.geometry.userData.t;
    if (!ts) continue;
    const pos = m.geometry.attributes.position;
    const inv = new THREE.Matrix3().setFromMatrix4(m.matrixWorld).invert();
    // base row: local position and its move in the head frame
    const base = [];
    for (let i = 0; i < pos.count; i++) {
      if (ts[i] !== 0) continue;
      v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld);
      const h = height(v.x, v.z);
      base.push([pos.getX(i), pos.getZ(i), isFinite(h) ? Math.max(-0.25, Math.min(0.15, h - sink - v.y)) : 0]);
    }
    if (!base.length) continue;
    for (let i = 0; i < pos.count; i++) {
      const w = Math.max(0, 1 - ts[i] / 0.3);
      if (!w) continue;
      const x = pos.getX(i), z = pos.getZ(i);
      let best = base[0], bd = Infinity;
      for (const b of base) { const dd = (b[0] - x) ** 2 + (b[1] - z) ** 2; if (dd < bd) { bd = dd; best = b; } }
      d.set(0, best[2] * w, 0).applyMatrix3(inv);
      pos.setXYZ(i, x + d.x, pos.getY(i) + d.y, z + d.z);
    }
    pos.needsUpdate = true;
    m.geometry.computeVertexNormals();
    m.geometry.computeBoundingSphere();
  }
}

// fold the top of the ear (above 55 % of its length) forward (a > 0) or back, over a short hinge
function fold(geo, a, len) {
  if (!a) return;
  const y0 = 0.55 * len, pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i), z = pos.getZ(i);
    if (y <= y0) continue;
    const f = Math.min(1, (y - y0) / (0.3 * len)), th = a * f * f * (3 - 2 * f);
    pos.setXYZ(i, pos.getX(i), y0 + (y - y0) * Math.cos(th) - z * Math.sin(th), (y - y0) * Math.sin(th) + z * Math.cos(th));
  }
  geo.computeVertexNormals();
}

// fit.adj: the user's adjustment (main.js ADJUST_BY_KIND.ears): ex spread, ed sink, et lean,
// ep pitch, ey turn, el length, ew width, ef fold of the tip, ec hollow, flat (base not fitted
// to the hair), onlySign (1 or -1: only the ear on that side of x)
function buildEars(p, fit, mat) {
  const e = EARS[p.type];
  const A = fit.adj || {};
  const group = new THREE.Group();
  const meshes = [];
  const furM = mat(p.fur === 'hair' ? { key: 'hair', hex: fit.hairHex || '#6a4128', label: 'Fourrure', tex: 'ear-fur' } : { key: 'proc:fourrure', hex: p.fur, label: 'Fourrure', tex: 'ear-fur' });
  const innerM = mat({ key: 'proc:interieur', hex: p.inner, label: 'Intérieur des oreilles', tex: 'ear-inner' });
  const tipM = e.tip ? mat({ key: 'proc:pointe', hex: '#1c1a1d', label: 'Pointe des oreilles', tex: 'ear-tip' }) : null;
  const make = () => {
    const ear = new THREE.Group();
    const g = earGeometry(e, A.el ?? 1, A.ew ?? 1);
    const add = (geo, m) => {
      fold(geo, A.ef || 0, g.len);
      cup(geo, e.cup * 0.25 * (A.ec ?? 1)); bend(geo, e.bend, e.bendLen);
      const o = new THREE.Mesh(geo, m); ear.add(o); meshes.push(o);
    };
    add(g.fur, furM);
    add(g.inner, innerM);
    if (g.tip) add(g.tip, tipM);
    if (e.tuft) {
      // a little tuft of fur on the tip: a 3-sided spike
      const tg = new THREE.ConeGeometry(0.04, 0.2, 3);
      tg.translate(g.tipX, g.len + 0.08, 0);
      fold(tg, A.ef || 0, g.len);
      const tm = new THREE.Mesh(tg, tipM || furM); ear.add(tm); meshes.push(tm);
    }
    return ear;
  };
  const sides = A.onlySign ? [A.onlySign] : [1, -1];
  const sink = SINK + (A.ed || 0);
  for (const sx of sides) {
    const s = Math.max(0.05, e.s + (A.ex || 0));
    const surf = (x) => (fit.surface ? fit.surface(x) : 0);
    const pivot = new THREE.Group();
    // base on the hair, where the hair is at this distance from the middle
    pivot.position.set(sx * s, surf(s) - sink, -0.05);
    pivot.scale.x = sx;
    const ear = make();
    // standing ears lean out with the slope of the hair under them (half their own lean, half
    // square to the hair); hanging ears keep their own lean
    const slope = Math.atan(-(surf(s + 0.08) - surf(s - 0.08)) / 0.16);
    const tilt = (e.bend ? e.tilt : Math.max(0.1, Math.min(0.85, 0.5 * e.tilt + 0.5 * slope))) + (A.et || 0);
    ear.rotation.set(-0.12 - (A.ep || 0), 0.35 + (A.ey || 0), -tilt, 'YXZ');
    pivot.add(ear);
    group.add(pivot);
    if (e.bend && fit.side) {
      // hanging ears: move them out until the hanging part clears the side of the hair
      group.updateMatrixWorld(true);
      const fur = ear.children[0], pos = fur.geometry.attributes.position, v = new THREE.Vector3();
      const baseY = pivot.position.y;
      let inner = Infinity, ySum = 0, n = 0;
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(fur.matrixWorld);
        if (v.y > baseY - 0.25) continue; // only the part that hangs down
        inner = Math.min(inner, sx * v.x); ySum += v.y; n++;
      }
      if (n) {
        const need = fit.side(ySum / n) + 0.03;
        if (need > inner) pivot.position.x += sx * Math.min(need - inner, 0.4);
      }
    }
    if (!A.flat) conform(group, ear, fit.height || ((x) => surf(Math.abs(x))), sink);
  }
  return { group, meshes };
}

// seeded random, so a texture looks the same every time it is painted
function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
// ---------- jewellery: earrings and bracelets ----------
// colourways: [suffix, label, metal, stone]; a way is a key of WAYS or a full array
const GOLD = '#d4af37', SILVER = '#c9ced6', ROSE_GOLD = '#e2a48c', BLACK = '#2a2a2e';
const WAYS = {
  or: ['or', 'Or', GOLD, null], argent: ['argent', 'Argent', SILVER, null], orrose: ['orrose', 'Or rose', ROSE_GOLD, null],
  noir: ['noir', 'Noir mat', BLACK, null],
  diamant: ['diamant', 'Or et diamant', GOLD, '#eaf6ff'], diamantA: ['diamant-a', 'Argent et diamant', SILVER, '#eaf6ff'],
  rubis: ['rubis', 'Or et rubis', GOLD, '#d0103a'], saphir: ['saphir', 'Argent et saphir', SILVER, '#2452d6'],
  emeraude: ['emeraude', 'Or et émeraude', GOLD, '#14a463'], amethyste: ['amethyste', 'Or rose et améthyste', ROSE_GOLD, '#9a52d0'],
  onyx: ['onyx', 'Onyx', BLACK, '#111114'],
  perle: ['perle', 'Perle blanche, or', GOLD, '#f4efe6'], perleA: ['perle-a', 'Perle blanche, argent', SILVER, '#f4efe6'],
  perleRose: ['perle-rose', 'Perle rose', GOLD, '#f6c8d2'], perleNoire: ['perle-noire', 'Perle de Tahiti', SILVER, '#3b3d4a'],
};
const way = (w) => (Array.isArray(w) ? w : WAYS[w]);

// Earrings: one piece for the right ear, the viewer mirrors it for the left one.
// Frame: origin at the piercing on the lobe, +x away from the head, +y up, +z front;
// one unit = half the width of the face.
export const EARRINGS = {
  stud:   { fr: 'Clous brillants', ways: ['diamant', 'diamantA', 'rubis', 'saphir', 'emeraude', 'amethyste', 'onyx'] },
  pearl:  { fr: 'Perles', ways: ['perle', 'perleA', 'perleRose', 'perleNoire'] },
  star:   { fr: 'Clous étoile', ways: ['or', 'argent', 'orrose', ['rose', 'Rose', '#f28fb4', null], ['bleu', 'Bleu nuit', '#2f3f9a', null]] },
  hoop:   { fr: 'Petits anneaux', ways: ['or', 'argent', 'orrose', 'noir'] },
  creole: { fr: 'Créoles', ways: ['or', 'argent', 'orrose', 'noir', ['rouge', 'Rouge', '#c8102e', null]] },
  drop:   { fr: 'Pendants goutte', ways: ['rubis', 'saphir', 'emeraude', 'diamantA', 'amethyste'] },
  heart:  { fr: 'Pendants cœur', ways: ['or', 'argent', 'orrose', ['rouge', 'Rouge', '#c8102e', null], ['rose', 'Rose', '#f28fb4', null]] },
  moon:   { fr: 'Croissants de lune', ways: ['or', 'argent', 'orrose'] },
  chain:  { fr: 'Chaînettes longues', ways: ['perle', 'perleA', ['or-rubis', 'Or, perle rubis', GOLD, '#d0103a'], ['argent-bleu', 'Argent, perle bleue', SILVER, '#4f8fe0']] },
};

// Bracelets: a ring around the Y axis (the forearm, +y toward the hand), origin at the
// middle of the wrist, one unit = the wrist's radius.
export const BRACELETS = {
  bangle: { fr: 'Jonc fin', ways: ['or', 'argent', 'orrose', 'noir', ['blanc', 'Blanc', '#f4f1ee', null]] },
  stack:  { fr: 'Joncs empilés', ways: [['or', 'Or', GOLD, GOLD], ['argent', 'Argent', SILVER, SILVER], ['melange', 'Or et argent', GOLD, SILVER], ['couleurs', 'Rose et turquoise', '#f28fb4', '#3fb8b0']] },
  cuff:   { fr: 'Manchette', ways: ['or', 'argent', ['cuir-noir', 'Cuir noir', '#2a2220', GOLD], ['cuir-brun', 'Cuir brun', '#6b3a1e', GOLD]] },
  chain:  { fr: 'Gourmette', ways: ['or', 'argent', 'orrose'] },
  beads:  { fr: 'Perles', ways: [['bois', 'Bois', '#8a5a32', '#4a3020'], ['turquoise', 'Turquoise', '#3fb8b0', '#d4af37'], ['blanches', 'Perles blanches', '#f4efe6', '#d4af37'], ['rose', 'Quartz rose', '#f5a3c0', '#c9ced6'], ['onyx', 'Onyx', '#1c1c20', '#d4af37']] },
  cord:   { fr: 'Cordon tressé', ways: [['rouge', 'Rouge et blanc', '#c8102e', '#f4f1ee'], ['bleu', 'Bleu et blanc', '#2f56c9', '#f4f1ee'], ['rose', 'Rose et violet', '#f28fb4', '#8a4fc0'], ['noir', 'Noir', '#1c1a1d', '#3a3a40']] },
  charm:  { fr: 'Breloques', ways: [['or', 'Or', GOLD, '#f28fb4'], ['argent', 'Argent', SILVER, '#4f8fe0'], ['orrose', 'Or rose', ROSE_GOLD, '#f4efe6']] },
};

// Low poly like the game's own jewellery (Kaz's hoops: 6 sides, a 3-sided wire, 36 triangles,
// every face shaded flat): few segments, outlines cut down to a handful of corners, no bevels,
// and facet() gives each triangle its own normal.
const facet = (g) => { const f = g.index ? g.toNonIndexed() : g; f.computeVertexNormals(); return f; };
const lowTube = (pts, r, seg = 4) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p))), seg, r, 3, false);
const sphere = (r, x = 0, y = 0, z = 0) => new THREE.SphereGeometry(r, 6, 4).translate(x, y, z);
// n corners spread evenly along an outline
const corners = (pts, n) => Array.from({ length: n }, (_, k) => pts[Math.floor((k * pts.length) / n)]);
// flat shape (2D outline, scaled) facing +z, top edge at y = top
function plate(pts, s, depth, top = 0) {
  const g = extrude(map(pts, (x, y) => [x * s, y * s]), [], depth, 0);
  g.computeBoundingBox();
  g.translate(0, top - g.boundingBox.max.y, 0);
  return g;
}
const lowStar = () => corners(star(1, 0.47), 10); // star() has 5 points per edge: its 10 tips and notches
const lowHeart = () => corners(heart(), 14);
// crescent opening to the right, radius 1
function crescent() {
  const out = [], c2 = [0.45, 0.05], r2 = 0.85, n = 18;
  for (let k = 0; k < n; k++) {
    const t = (k / n) * Math.PI * 2, p = [Math.cos(t), Math.sin(t)];
    if (Math.hypot(p[0] - c2[0], p[1] - c2[1]) > r2) out.push(p);
  }
  for (let k = n; k > 0; k--) {
    const t = (k / n) * Math.PI * 2, p = [c2[0] + r2 * Math.cos(t), c2[1] + r2 * Math.sin(t)];
    if (Math.hypot(p[0], p[1]) < 1) out.push(p);
  }
  return out;
}

function buildEarring(p, mat) {
  const group = new THREE.Group();
  const meshes = [];
  const pearly = p.type === 'pearl' || p.type === 'chain';
  const metalM = mat({ key: 'proc:metal', hex: p.metal, label: 'Métal', tex: 'metal' });
  const stoneM = p.stone ? mat({ key: 'proc:pierre', hex: p.stone, label: pearly ? 'Perle' : 'Pierre', tex: pearly ? 'pearl' : 'gem' }) : null;
  const add = (geo, m) => { const o = new THREE.Mesh(facet(geo), m); group.add(o); meshes.push(o); return o; };
  // pendants and studs turn halfway between the side and the front, so they read from the front
  const facing = (geo) => geo.rotateY(0.9);
  const hook = (len) => add(lowTube([[0, 0.01, -0.01], [0.012, -len * 0.5, 0.005], [0, -len, 0]], 0.009, 3), metalM);
  switch (p.type) {
    case 'stud':
      add(facing(new THREE.CylinderGeometry(0.052, 0.046, 0.02, 6).rotateX(Math.PI / 2)), metalM);
      add(facing(new THREE.OctahedronGeometry(0.042, 0).translate(0, 0, 0.016).scale(1, 1, 0.75)), stoneM);
      break;
    case 'pearl':
      add(facing(sphere(0.062, 0, -0.01, 0.03)), stoneM);
      add(facing(new THREE.CylinderGeometry(0.02, 0.02, 0.02, 5).rotateX(Math.PI / 2)), metalM);
      break;
    case 'star':
      add(facing(plate(lowStar(), 0.075, 0.022, 0.075)), metalM);
      break;
    case 'hoop':
    case 'creole': {
      const R = p.type === 'hoop' ? 0.1 : 0.27, r = p.type === 'hoop' ? 0.014 : 0.017;
      add(new THREE.TorusGeometry(R, r, 3, p.type === 'hoop' ? 6 : 10).rotateY(0.25).translate(0.01, -R * 0.92, 0), metalM);
      break;
    }
    case 'drop': {
      hook(0.09);
      // teardrop, widest near the bottom
      const prof = [];
      for (let k = 0; k <= 5; k++) { const t = k / 5; prof.push(new THREE.Vector2(0.06 * Math.sin(Math.PI * t ** 1.5) + 1e-4, -t * 0.17)); }
      add(new THREE.LatheGeometry(prof, 6).translate(0, -0.095, 0), stoneM);
      add(new THREE.OctahedronGeometry(0.018, 0).translate(0, -0.092, 0), metalM);
      break;
    }
    case 'heart':
      hook(0.07);
      add(facing(plate(lowHeart(), 0.42, 0.024, -0.07)), metalM);
      break;
    case 'moon':
      hook(0.06);
      add(facing(plate(crescent().map(([x, y]) => [-y, x]), 0.085, 0.022, -0.06)), metalM);
      break;
    case 'chain':
      add(lowTube([[0, 0, 0], [0.01, -0.15, 0.004], [0, -0.3, 0], [0, -0.4, 0]], 0.006, 4), metalM);
      add(new THREE.CylinderGeometry(0.012, 0.012, 0.05, 4).translate(0, -0.425, 0), metalM);
      add(sphere(0.034, 0, -0.48, 0), stoneM);
      break;
  }
  return { group, meshes };
}

function buildBracelet(p, mat) {
  const group = new THREE.Group();
  const meshes = [];
  const metalLabel = { beads: 'Perles', cord: 'Cordon', cuff: 'Bracelet' }[p.type] || 'Métal';
  const metalM = mat({ key: 'proc:metal', hex: p.metal, label: metalLabel, tex: { beads: 'pearl', cord: 'cord' }[p.type] || 'metal' });
  const stoneLabel = { beads: 'Fil et intercalaires', cord: 'Cordon (2e couleur)', stack: 'Jonc du milieu', cuff: 'Boucle', charm: 'Breloques' }[p.type] || 'Pierre';
  const stoneM = p.stone ? mat({ key: 'proc:pierre', hex: p.stone, label: stoneLabel, tex: p.type === 'cord' ? 'cord' : p.type === 'charm' ? 'gem' : 'metal' }) : null;
  const add = (geo, m) => { const o = new THREE.Mesh(facet(geo), m); group.add(o); meshes.push(o); return o; };
  // 12 sides around the wrist, a 3- or 4-sided band
  const ring = (R, r, y = 0, sides = 4) => new THREE.TorusGeometry(R, r, sides, 12).rotateX(Math.PI / 2).translate(0, y, 0);
  // place a piece made around the origin at angle phi on a circle of radius R, facing out
  const at = (geo, R, phi, y = 0) => geo.applyMatrix4(new THREE.Matrix4().makeBasis(
    new THREE.Vector3(-Math.sin(phi), 0, Math.cos(phi)), new THREE.Vector3(0, 1, 0), new THREE.Vector3(Math.cos(phi), 0, Math.sin(phi)),
  ).setPosition(R * Math.cos(phi), y, R * Math.sin(phi)));
  // merge pieces into one mesh (all non-indexed, same attributes)
  const merge = (list) => mergeGeometries(list.map((g) => (g.index ? g.toNonIndexed() : g)));
  switch (p.type) {
    case 'bangle':
      add(ring(1.2, 0.085), metalM);
      break;
    case 'stack':
      add(merge([ring(1.22, 0.06, -0.2, 3), ring(1.2, 0.06, 0.2, 3)]), metalM);
      add(ring(1.26, 0.07, 0), stoneM);
      break;
    case 'cuff': {
      // a flat band: rectangular section turned 12 times round the wrist
      const prof = [[1.12, -0.42], [1.24, -0.42], [1.24, 0.42], [1.12, 0.42], [1.12, -0.42]].map(([x, y]) => new THREE.Vector2(x, y));
      add(new THREE.LatheGeometry(prof, 12), metalM);
      // a small boss on the outside
      add(at(new THREE.CylinderGeometry(0.16, 0.16, 0.06, 6).rotateX(Math.PI / 2), 1.26, Math.PI / 2), stoneM || metalM);
      break;
    }
    case 'chain': {
      const links = [], n = 12;
      for (let k = 0; k < n; k++) {
        const g = new THREE.TorusGeometry(0.22, 0.05, 3, 4).rotateZ(Math.PI / 4).scale(1.4, 1, 1);
        if (k % 2) g.rotateX(Math.PI / 2);
        links.push(at(g, 1.2, (k / n) * Math.PI * 2));
      }
      add(merge(links), metalM);
      break;
    }
    case 'beads': {
      const n = 12, beads = [];
      for (let k = 0; k < n; k++) beads.push(at(new THREE.SphereGeometry(0.22, 5, 3), 1.3, (k / n) * Math.PI * 2));
      add(merge(beads), metalM);
      add(ring(1.3, 0.035, 0, 3), stoneM);
      break;
    }
    case 'cord': {
      // two strands wound round each other, 3-sided
      for (let s = 0; s < 2; s++) {
        const pts = [];
        for (let k = 0; k < 32; k++) {
          const t = (k / 32) * Math.PI * 2, a = t * 8 + s * Math.PI;
          const R = 1.2 + 0.06 * Math.cos(a);
          pts.push(new THREE.Vector3(R * Math.cos(t), 0.06 * Math.sin(a), R * Math.sin(t)));
        }
        add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, true), 32, 0.07, 3, true), s ? stoneM : metalM);
      }
      break;
    }
    case 'charm': {
      add(ring(1.2, 0.03, 0, 3), metalM);
      // little charms hanging outside the chain
      add(merge([
        at(plate(lowHeart(), 0.75, 0.05, 0.1).translate(0, -0.03, 0), 1.33, 0.5),
        at(plate(lowStar(), 0.15, 0.05, 0.12), 1.33, 0.5 + Math.PI * 0.66),
        at(new THREE.OctahedronGeometry(0.1, 0), 1.33, 0.5 + Math.PI * 1.33),
      ]), stoneM);
      break;
    }
  }
  return { group, meshes };
}

// ---------- piercings ----------
// One jewel per call; the viewer places one per pierced spot (see PIERCING_SPOTS in main.js).
// Frame: origin on the skin, +z = the axis of the piercing (out of the skin), +y = up along
// the skin; rings hang toward -y. One unit = half the width of the face.
const PIERCING_WAYS = [
  ['acier', 'Acier', SILVER, '#eaf6ff'], ['or', 'Or', GOLD, '#eaf6ff'], ['orrose', 'Or rose', ROSE_GOLD, '#f6c8d2'],
  ['noir', 'Noir', BLACK, '#16161a'], ['titane', 'Titane bleu', '#4a76d8', '#9fe0ff'], ['opale', 'Argent et opale', SILVER, '#a8f0e8'],
  ['rose', 'Rose bonbon', '#f28fb4', '#ffffff'],
];
function buildPiercing(p, fit, mat) {
  const group = new THREE.Group();
  const meshes = [];
  const metalM = mat({ key: 'proc:metal', hex: p.metal, label: 'Métal', tex: 'metal' });
  const stoneM = mat({ key: 'proc:pierre', hex: p.stone, label: 'Pierres et billes', tex: 'gem' });
  const add = (geo, m) => { const o = new THREE.Mesh(geo, m); group.add(o); meshes.push(o); return o; };
  // Low poly like the game's own jewellery (Kaz's hoops: 6 sides, 3-sided wire, 36 triangles,
  // flat facets): about 20 to 60 triangles a jewel, every face shaded flat.
  const bead = (r, x, y, z) => new THREE.OctahedronGeometry(r, 0).translate(x, y, z);
  // jewels drawn bigger than life: at the game's scale a true-size stud is a few pixels
  const K = 1.6;
  const jewel = (kind, dx = 0) => {
    if (kind === 'stud') {
      add(facet(new THREE.CylinderGeometry(0.028 * K, 0.028 * K, 0.012 * K, 6).rotateX(Math.PI / 2).translate(dx, 0, 0.006 * K)), metalM);
      add(facet(bead(0.022 * K, dx, 0, 0.014 * K).scale(1, 1, 0.8)), stoneM);
    } else if (kind === 'ring') {
      const R = (fit.ring || 0.042) * K; // ring radius: smaller where the spot is small (septum)
      const top = 0.012 * K + (fit.lift || 0); // lift: the ring rides up over an edge (the lip)
      add(facet(new THREE.TorusGeometry(R, R * 0.22, 3, 8).rotateY(Math.PI / 2).translate(dx, top - R, 0)), metalM);
      add(facet(bead(R / 3, dx, top - 2 * R, 0)), stoneM);
    } else {
      const len = fit.len || 0.12;
      add(facet(new THREE.CylinderGeometry(0.006 * K, 0.006 * K, len, 4, 1, true).rotateX(Math.PI / 2).translate(dx, 0, 0)), metalM);
      add(facet(bead(0.018 * K, dx, 0, len / 2)), stoneM);
      add(facet(bead(0.018 * K, dx, 0, -len / 2)), stoneM);
    }
  };
  if (fit.jewel) jewel(fit.jewel);
  else { jewel('stud', -0.1); jewel('ring', 0); jewel('bar', 0.1); group.rotation.y = 0.5; } // catalogue thumbnail
  return { group, meshes };
}

// ---------- small painted textures for the jewellery ----------
// 32 x 32 like the game's accessory textures: light greys that the material colour tints.
// metal: a bright streak and a dark band along the wire (v across the wire on tori and tubes);
// gem: light core, dark rim, one sparkle; pearl: soft sheen; cord: twisted stripes.
const jewelTex = new Map();
export function jewelTexture(kind) {
  if (jewelTex.has(kind)) return jewelTex.get(kind);
  if (kind.startsWith('ear-')) { const t = earTexture(kind); jewelTex.set(kind, t); return t; }
  if (kind.startsWith('glass-')) { const t = glassTexture(kind); jewelTex.set(kind, t); return t; }
  const S = 32, c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  const img = g.createImageData(S, S);
  const rand = rng(kind.length * 131 + 7);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = (x + 0.5) / S, v = (y + 0.5) / S;
    let l;
    if (kind === 'metal') {
      l = 0.62 + 0.38 * Math.exp(-(((v - 0.3) / 0.07) ** 2)) - 0.22 * Math.exp(-(((v - 0.72) / 0.12) ** 2)) + 0.06 * Math.sin(u * Math.PI * 8);
    } else if (kind === 'gem') {
      const d = Math.hypot(u - 0.5, v - 0.5) / 0.5;
      l = 1.0 - 0.5 * Math.min(1, d) + (Math.abs(u - v) < 0.06 || Math.abs(u + v - 1) < 0.06 ? 0.12 : 0);
      if (Math.hypot(u - 0.34, v - 0.3) < 0.08) l = 1.25;
    } else if (kind === 'pearl') {
      l = 0.8 + 0.3 * Math.exp(-((Math.hypot(u - 0.38, v - 0.32) / 0.22) ** 2)) - 0.12 * v;
    } else { // cord
      l = 0.72 + 0.28 * Math.sin((u * 6 + v) * Math.PI * 2) ** 2;
    }
    l = Math.max(0, Math.min(1, l + (rand() - 0.5) * 0.06));
    const i = (y * S + x) * 4;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = Math.round(l * 255);
    img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.generateMipmaps = false;
  t.minFilter = THREE.LinearFilter;
  jewelTex.set(kind, t);
  return t;
}

// ---------- small painted textures for the glasses ----------
// 32 x 32, as low as the game's (it paints a whole pair of glasses on 64 x 64), bilinear like
// every texture of the viewer. Greys that the material colour tints, except the glint.
// glass-frame: v = 0 .. 0.5 is the front of the rim, from the lens out (dark edging on both
//   sides, a bright streak between them, two painted glints along u), 0.5 .. 1 its wall, in
//   shadow; a bar (temple, bridge) wraps the whole of v, so it gets a lit top and a dark side.
// glass-shell: the same over tortoiseshell blotches.
// glass-lens: darker at the top, a soft light at the bottom (u, v = the lens's bounding box).
// glass-glint: white, alpha only: two slanted streaks at the top left, a dot at the bottom right.
function glassTexture(kind) {
  const S = 32, data = new Uint8Array(S * S * 4);
  const rand = rng(kind.length * 389 + 11);
  // tortoiseshell: soft dark blobs, wrapped along u
  const blobs = Array.from({ length: 9 }, () => [rand(), rand(), 0.07 + rand() * 0.09, 0.05 + rand() * 0.07]);
  const bump = (x, c, w) => Math.exp(-(((x - c) / w) ** 2));
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = (x + 0.5) / S, v = (y + 0.5) / S; // DataTexture: row 0 is v = 0
    let l = 1, a = 1;
    if (kind === 'glass-lens') {
      l = 0.72 + 0.2 * (1 - v) + 0.12 * bump(v, 0.12, 0.14) * bump(u, 0.55, 0.3);
    } else if (kind === 'glass-glint') {
      const d = u + (1 - v), e = Math.abs(u - (1 - v)); // across and along the streaks
      a = e > 0.42 ? 0 : d > 0.44 && d < 0.58 ? 0.85 : d > 0.66 && d < 0.72 ? 0.6 : 0;
      if (Math.hypot(u - 0.74, v - 0.26) < 0.05) a = 0.55;
    } else {
      const f = v / 0.5;
      l = v < 0.5
        ? 0.84 + 0.16 * bump(f, 0.4, 0.2) - 0.24 * Math.max(0, 1 - f / 0.16) - 0.3 * Math.max(0, (f - 0.82) / 0.18)
          + 0.14 * bump(f, 0.4, 0.25) * (bump(u, 0.3, 0.05) + 0.7 * bump(u, 0.82, 0.03))
        : 0.6 - 0.16 * (v - 0.5) / 0.5;
      if (kind === 'glass-shell') {
        let b = 0;
        for (const [bu, bv, wu, wv] of blobs) for (const o of [-1, 0, 1]) b += bump(u, bu + o, wu) * bump(v, bv, wv);
        l *= 1 - 0.68 * Math.min(1, b * 1.3);
      }
      l += (rand() - 0.5) * 0.04;
    }
    const i = (y * S + x) * 4;
    data[i] = data[i + 1] = data[i + 2] = Math.round(Math.max(0, Math.min(1, l)) * 255);
    data[i + 3] = Math.round(a * 255);
  }
  // a DataTexture, not a canvas: a canvas would darken the white of the clear texels
  const t = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

// ---------- small painted textures for the animal ears ----------
// 32 x 64 greys that the material colour tints, u across the ear, v along it (base at the
// bottom). fur: shadow at the base and on the edges, strands of fur drawn as short strokes
// leaning toward the tip; inner: dark hollow toward the base, shadow under the rim, pale
// tufts growing in from the sides; tip: the fur, darker where it meets it.
function earTexture(kind) {
  const W = 32, H = 64, c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  const img = g.createImageData(W, H);
  const rand = rng(kind.length * 977 + kind.charCodeAt(4));
  const L = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const u = (x + 0.5) / W, v = 1 - (y + 0.5) / H, e = Math.abs(2 * u - 1);
    let l;
    if (kind === 'ear-inner') {
      l = 0.97 - 0.34 * Math.exp(-(((u - 0.5) / 0.2) ** 2)) * (1 - v) ** 1.3
        - 0.2 * Math.exp(-((Math.min(u, 1 - u) / 0.1) ** 2)) - 0.08 * Math.max(0, v - 0.8) / 0.2;
    } else {
      l = 0.92 - 0.26 * Math.max(0, 1 - v / 0.22) - 0.2 * e ** 4 + 0.05 * Math.exp(-(((u - 0.5) / 0.25) ** 2)) * v;
      if (kind === 'ear-tip') l -= 0.16 * Math.max(0, 1 - v / 0.2); // darker against the fur below
    }
    L[y * W + x] = l + (rand() - 0.5) * 0.04;
  }
  // a stroke: from (u, v), n pixels, step (du, dv) in pixels, adds dl (fading toward its end)
  const stroke = (u, v, n, du, dv, dl, wide = false) => {
    let x = u * W, y = (1 - v) * H;
    for (let s = 0; s < n; s++, x += du, y -= dv) {
      const xi = Math.floor(x), yi = Math.floor(y);
      if (xi < 0 || xi >= W || yi < 0 || yi >= H) break;
      const a = dl * (1 - 0.5 * s / n);
      L[yi * W + xi] += a;
      if (wide && xi + 1 < W) L[yi * W + xi + 1] += a * 0.6;
    }
  };
  if (kind === 'ear-inner') {
    // tufts from both sides, growing inward and up
    for (let s = 0; s < 18; s++) {
      const side = s % 2 ? 1 : -1, v = 0.04 + rand() * 0.62;
      stroke(side > 0 ? 0.02 + rand() * 0.1 : 0.88 + rand() * 0.1, v, 6 + Math.floor(rand() * 7), side * (0.55 + rand() * 0.3), 0.8 + rand() * 0.4, 0.3, true);
    }
  } else {
    // strands: dark and light, leaning toward the middle as they go up
    for (let s = 0; s < 46; s++) {
      const u = rand(), v = rand() * 0.95, dark = rand() < 0.6;
      stroke(u, v, 5 + Math.floor(rand() * 9), (0.5 - u) * 0.35 + (rand() - 0.5) * 0.2, 1, dark ? -0.2 : 0.12, rand() < 0.4);
    }
  }
  for (let i = 0; i < W * H; i++) {
    const l = Math.round(Math.max(0, Math.min(1, L[i])) * 255);
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = l;
    img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.generateMipmaps = false;
  t.minFilter = THREE.LinearFilter;
  return t;
}
