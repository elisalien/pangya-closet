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
const N = 72;
const ellipse = (a, b, cy = 0) => Array.from({ length: N }, (_, i) => {
  const t = (i / N) * Math.PI * 2;
  return [a * Math.cos(t), cy + b * Math.sin(t)];
});
const superEllipse = (a, b, p) => Array.from({ length: N }, (_, i) => {
  const t = (i / N) * Math.PI * 2, c = Math.cos(t), s = Math.sin(t);
  return [a * Math.sign(c) * Math.abs(c) ** (2 / p), b * Math.sign(s) * Math.abs(s) ** (2 / p)];
});
const polygon = (n, r, rot = 0) => {
  // densified so the frame offset has enough points at each corner
  const out = [];
  for (let k = 0; k < n; k++) {
    const a0 = rot + (k / n) * Math.PI * 2, a1 = rot + ((k + 1) / n) * Math.PI * 2;
    for (let j = 0; j < 6; j++) {
      const f = j / 6;
      out.push([r * ((1 - f) * Math.cos(a0) + f * Math.cos(a1)), r * ((1 - f) * Math.sin(a0) + f * Math.sin(a1))]);
    }
  }
  return out;
};
// rounded corners on any polygon (quadratic fillet at every vertex)
function rounded(pts, r, steps = 5) {
  const out = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const p = pts[i], a = pts[(i - 1 + n) % n], b = pts[(i + 1) % n];
    const la = Math.hypot(a[0] - p[0], a[1] - p[1]), lb = Math.hypot(b[0] - p[0], b[1] - p[1]);
    const ra = Math.min(r, la / 2), rb = Math.min(r, lb / 2);
    const s = [p[0] + (a[0] - p[0]) * ra / la, p[1] + (a[1] - p[1]) * ra / la];
    const e = [p[0] + (b[0] - p[0]) * rb / lb, p[1] + (b[1] - p[1]) * rb / lb];
    for (let k = 0; k <= steps; k++) {
      const t = k / steps, u = 1 - t;
      out.push([u * u * s[0] + 2 * u * t * p[0] + t * t * e[0], u * u * s[1] + 2 * u * t * p[1] + t * t * e[1]]);
    }
  }
  return out;
}
const map = (pts, f) => pts.map(([x, y]) => f(x, y));
const area = (pts) => pts.reduce((s, p, i) => { const q = pts[(i + 1) % pts.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;
const ccw = (pts) => (area(pts) < 0 ? pts.slice().reverse() : pts);

// outward offset with a miter limit (keeps stars and hearts from spiking)
function offset(pts, d) {
  const n = pts.length;
  return pts.map((p, i) => {
    const a = pts[(i - 1 + n) % n], b = pts[(i + 1) % n];
    const n1 = norm([p[1] - a[1], a[0] - p[0]]), n2 = norm([b[1] - p[1], p[0] - b[0]]);
    const m = norm([n1[0] + n2[0], n1[1] + n2[1]]);
    const k = d / Math.max(m[0] * n1[0] + m[1] * n1[1], 0.45);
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
const flower = () => Array.from({ length: N * 2 }, (_, i) => {
  const t = (i / (N * 2)) * Math.PI * 2, r = 0.23 + 0.06 * Math.cos(6 * t);
  return [r * Math.cos(t), r * Math.sin(t)];
});

// cx: lens centre from the middle of the face; t: frame width; wrap: lenses turned back (rad)
export const GLASSES = {
  round:    { fr: 'Rondes', cx: 0.43, t: 0.035, lens: () => ellipse(0.26, 0.26) },
  oval:     { fr: 'Ovales', cx: 0.43, t: 0.04, lens: () => ellipse(0.32, 0.21) },
  rect:     { fr: 'Rectangulaires', cx: 0.44, t: 0.045, lens: () => rounded([[-0.33, -0.18], [0.33, -0.18], [0.33, 0.18], [-0.33, 0.18]], 0.06) },
  square:   { fr: 'Carrées épaisses', cx: 0.44, t: 0.08, lens: () => rounded([[-0.3, -0.2], [0.28, -0.2], [0.36, 0.2], [-0.34, 0.21]], 0.07) },
  cateye:   { fr: 'Œil de chat', cx: 0.44, t: 0.06, lens: () => rounded([[-0.3, -0.12], [-0.12, -0.21], [0.22, -0.17], [0.38, 0.06], [0.4, 0.26], [-0.31, 0.15]], 0.08) },
  aviator:  { fr: 'Aviateur', cx: 0.44, t: 0.025, lens: () => map(ellipse(0.32, 0.25), (x, y) => [x, y < 0 ? y * (1.05 - 0.35 * (x / 0.32)) : y * 0.85]) },
  halfmoon: { fr: 'Demi-lune', cx: 0.42, t: 0.03, y: -0.1, lens: () => rounded([...ellipse(0.27, 0.17).filter(([, y]) => y < -0.001), [-0.27, 0.02], [0.27, 0.02]].sort((a, b) => Math.atan2(a[1] + 0.05, a[0]) - Math.atan2(b[1] + 0.05, b[0])), 0.03) },
  browline: { fr: 'Clubmaster', cx: 0.44, t: 0.02, brow: 0.085, lens: () => map(superEllipse(0.31, 0.21, 3), (x, y) => [x, y < 0 ? y * 1.05 : y * 0.9]) },
  hexagon:  { fr: 'Hexagonales', cx: 0.44, t: 0.035, lens: () => polygon(6, 0.29) },
  octagon:  { fr: 'Octogonales', cx: 0.44, t: 0.035, lens: () => polygon(8, 0.28, Math.PI / 8) },
  heart:    { fr: 'Cœur', cx: 0.45, t: 0.05, lens: heart },
  star:     { fr: 'Étoile', cx: 0.46, t: 0.05, lens: () => star(0.34, 0.16) },
  flower:   { fr: 'Fleur', cx: 0.44, t: 0.045, lens: flower },
  butterfly:{ fr: 'Papillon XXL', cx: 0.47, t: 0.06, lens: () => rounded([[-0.3, -0.2], [0.05, -0.3], [0.38, -0.18], [0.46, 0.2], [0.3, 0.3], [-0.32, 0.18]], 0.12) },
  shield:   { fr: 'Masque visière', single: true, t: 0.06, lens: () => rounded([[-0.95, -0.12], [-0.25, -0.24], [-0.1, -0.12], [0, -0.02], [0.1, -0.12], [0.25, -0.24], [0.95, -0.12], [1.0, 0.2], [0.6, 0.3], [-0.6, 0.3], [-1.0, 0.2]], 0.1) },
  rimless:  { fr: 'Sans monture', cx: 0.43, t: 0, lens: () => superEllipse(0.31, 0.2, 2.6) },
  monocle:  { fr: 'Monocle', cx: 0.43, t: 0.03, mono: true, lens: () => ellipse(0.25, 0.25) },
};

// colourways: [suffix, label, frame, lens, lens opacity]
const CLEAR = ['#e8f4ff', 0.16];
const FRAMES = [
  ['noir', 'Noir', '#18181c', ...CLEAR], ['ecaille', 'Écaille', '#6b3a1e', ...CLEAR], ['dore', 'Doré', '#d4af37', ...CLEAR],
  ['argent', 'Argent', '#c9ced6', ...CLEAR], ['rose', 'Rose', '#f28fb4', ...CLEAR], ['rouge', 'Rouge', '#c8102e', ...CLEAR],
  ['blanc', 'Blanc', '#f4f1ee', ...CLEAR], ['bleu', 'Bleu', '#2f56c9', ...CLEAR],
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
// outline in the ear plane (x across, y along the ear, base at y = 0), bend = droop (rad),
// cup = how much the ear is hollowed, s = distance from the middle of the head, tilt = outward lean
const triEar = (bw, h, tipX = 0.03, bulge = 0.06) => {
  const out = [];
  const side = (a, b, sgn) => {
    for (let k = 0; k < 14; k++) {
      const t = k / 14;
      const mx = (a[0] + b[0]) / 2 + sgn * bulge, my = (a[1] + b[1]) / 2;
      const u = 1 - t;
      out.push([u * u * a[0] + 2 * u * t * mx + t * t * b[0], u * u * a[1] + 2 * u * t * my + t * t * b[1]]);
    }
  };
  side([bw, 0], [tipX, h], 1);
  side([tipX, h], [-bw, 0], -1);
  for (let k = 0; k < 6; k++) { const t = k / 6; out.push([-bw + 2 * bw * t, -0.03 * Math.sin(Math.PI * t)]); }
  return rounded(out.filter((_, i) => i % 1 === 0), 0.03, 2);
};
const longEar = (bw, len, pinch = 0.5) => map(ellipse(bw, len / 2, len / 2), (x, y) => {
  const f = Math.min(1, y / (len * 0.35));
  return [x * (pinch + (1 - pinch) * (f * f * (3 - 2 * f))), y];
});
export const EARS = {
  cat:    { fr: 'Chat', s: 0.6, tilt: 0.38, cup: 0.5, depth: 0.09, outline: () => triEar(0.32, 0.68), inner: 0.62 },
  lynx:   { fr: 'Chat à pompons', s: 0.6, tilt: 0.32, cup: 0.5, depth: 0.09, outline: () => triEar(0.32, 0.76, 0.05), inner: 0.6, tuft: true },
  rabbit: { fr: 'Lapin', s: 0.36, tilt: 0.22, cup: 0.9, depth: 0.08, outline: () => longEar(0.2, 1.4), inner: 0.7 },
  lop:    { fr: 'Lapin bélier', s: 0.62, tilt: 0.35, cup: 0.5, depth: 0.08, bend: 2.5, bendLen: 0.3, outline: () => longEar(0.21, 1.25), inner: 0.7 },
  dog:    { fr: 'Chien (tombantes)', s: 0.74, tilt: 0.4, cup: 0.4, depth: 0.08, bend: 2.7, bendLen: 0.2, outline: () => longEar(0.26, 1.3, 0.55), inner: 0.72 },
  shiba:  { fr: 'Chien (pointues)', s: 0.62, tilt: 0.35, cup: 0.6, depth: 0.1, outline: () => triEar(0.35, 0.62, 0.06, 0.09), inner: 0.6 },
  wolf:   { fr: 'Loup', s: 0.64, tilt: 0.3, cup: 0.55, depth: 0.11, outline: () => triEar(0.36, 1.02, 0.07, 0.05), inner: 0.58, tuft: true },
  fox:    { fr: 'Renard', s: 0.64, tilt: 0.36, cup: 0.6, depth: 0.1, outline: () => triEar(0.38, 0.98, 0.05, 0.08), inner: 0.6, tip: true },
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
      for (const [suf, label, frame, lens, opacity] of ways) {
        const name = g.mono ? g.fr : `Lunettes ${g.fr[0].toLowerCase()}${g.fr.slice(1)}`;
        out.push(item(`glasses_${shape}`, `${suf}`, `${name} · ${label}`, { kind: 'glasses', shape, frame, lens, opacity }));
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
// fit: glasses { headW, earZ } ; ears { surface(s) -> height of the hair at x = s }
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
const tube = (pts, r, seg = 24) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p))), seg, r, 8, false);

function buildGlasses(p, fit, mat) {
  const g = GLASSES[p.shape];
  const group = new THREE.Group();
  const meshes = [];
  const frameM = mat({ key: 'proc:monture', hex: p.frame, label: 'Monture' });
  const lensM = mat({ key: 'proc:verres', hex: p.lens, label: 'Verres', opacity: p.opacity });
  const add = (geo, m, parent = group) => { const o = new THREE.Mesh(geo, m); parent.add(o); meshes.push(o); return o; };
  const headW = fit.headW ?? 1.05, earZ = fit.earZ ?? -1.0;
  const t = g.t, depth = Math.max(0.035, t * 0.7);
  const y0 = g.y || 0;
  const wrap = 0.1;
  const lensPts = ccw(g.lens());
  // lens centres follow the eyes when they are set wider than the model's default
  const cx = Math.max(g.cx || 0, Math.min(fit.eyeX || 0, 0.62));
  let hingeY = 0.05, outerX, innerX;

  const sides = g.single ? [0] : g.mono ? [1] : [1, -1];
  for (const sx of sides) {
    const lg = new THREE.Group();
    const pts = sx < 0 ? ccw(map(lensPts, (x, y) => [-x, y])) : lensPts;
    if (t > 0) {
      const outer = offset(pts, t);
      add(extrude(outer, [pts], depth, 0.006), frameM, lg);
      if (g.brow) {
        // thick bar over the top half of the lens (browline / clubmaster)
        const top = pts.map((q, i) => [q, offset(pts, g.brow)[i]]).filter(([q]) => q[1] > bounds(pts)[3] * 0.15);
        const band = [...top.map(([, o]) => o), ...top.map(([q]) => q).reverse()];
        add(extrude(band, [], depth * 1.5, 0.008), frameM, lg).position.z = 0.004;
      }
    }
    const lens = add(new THREE.ShapeGeometry(new THREE.Shape(v2(pts)), 4), lensM, lg);
    lens.renderOrder = 2;
    const [bx0, bx1, , by1] = bounds(lensPts); // right lens: outer edge = +x
    if (g.single) {
      lg.position.set(0, y0, 0);
      outerX = bx1 + t; innerX = 0; hingeY = by1 * 0.4;
    } else {
      lg.position.set(sx * cx, y0, 0);
      lg.rotation.y = sx * wrap;
      outerX = cx + bx1 + t;
      innerX = cx + bx0 - t * 0.3;
      hingeY = y0 + by1 * 0.55;
    }
    group.add(lg);
  }
  const r = Math.max(0.014, t * 0.32);
  // bridge
  if (!g.single && !g.mono) {
    const by = (g.y || 0) + 0.06;
    add(tube([[innerX, by, 0], [innerX * 0.5, by + 0.04, 0.025], [0, by + 0.06, 0.035], [-innerX * 0.5, by + 0.04, 0.025], [-innerX, by, 0]], r * 1.1, 16), frameM);
  }
  // temples (or a strap for the visor, a chain for the monocle)
  const W = Math.max(headW + 0.06, 0.9);
  if (g.single) {
    // elastic strap around the head, from one side of the visor to the other
    const pts = [];
    for (let k = 0; k <= 24; k++) {
      const a = (k / 24) * Math.PI;
      pts.push([Math.cos(a) * W, 0, -Math.sin(a) * (-earZ + 0.9) - 0.02]);
    }
    const strap = add(tube(pts, 0.045, 48), frameM);
    strap.scale.y = 2.2;
    strap.position.y = hingeY;
  } else if (g.mono) {
    const x0 = cx + 0.25, bot = -0.25;
    add(tube([[x0 * 0.98, bot * 0.4, 0], [x0 + 0.05, -0.45, -0.05], [W * 0.9, -0.85, -0.35], [W, -1.15, -0.7]], 0.012, 30), frameM);
  } else {
    for (const sx of [1, -1]) {
      const x0 = outerX * Math.cos(wrap) - 0.01;
      const z0 = -outerX * Math.sin(wrap) * 0.6;
      const xs = Math.max(x0, W);
      add(tube([
        [sx * x0, hingeY, z0], [sx * (xs + 0.01), hingeY, z0 - 0.12], [sx * (xs + 0.02), hingeY - 0.01, earZ * 0.55],
        [sx * (xs + 0.01), hingeY - 0.04, earZ], [sx * (xs - 0.04), hingeY - 0.22, earZ - 0.16],
      ], r, 30), frameM);
    }
  }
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

function buildEars(p, fit, mat) {
  const e = EARS[p.type];
  const group = new THREE.Group();
  const meshes = [];
  const furM = mat(p.fur === 'hair' ? { key: 'hair', hex: fit.hairHex || '#6a4128', label: 'Fourrure' } : { key: 'proc:fourrure', hex: p.fur, label: 'Fourrure' });
  const innerM = mat({ key: 'proc:interieur', hex: p.inner, label: 'Intérieur des oreilles' });
  const tipM = e.tip ? mat({ key: 'proc:pointe', hex: '#1c1a1d', label: 'Pointe des oreilles' }) : null;
  const outline = e.outline();
  const [, , , top] = bounds(outline);
  const make = () => {
    const ear = new THREE.Group();
    const outer = extrude(outline, [], e.depth, 0.03);
    cup(outer, e.cup * 0.25); bend(outer, e.bend, e.bendLen);
    const o = new THREE.Mesh(outer, furM); ear.add(o); meshes.push(o);
    // inside of the ear: a smaller copy, slightly in front, lifted from the base
    const ins = map(outline, (x, y) => [x * e.inner, 0.06 + y * (e.inner + 0.15)]).filter(([, y]) => y <= top * 0.95);
    const ig = extrude(ins, [], 0.02, 0.01);
    ig.translate(0, 0, e.depth / 2 + 0.015);
    cup(ig, e.cup * 0.25); bend(ig, e.bend, e.bendLen);
    const im = new THREE.Mesh(ig, innerM); ear.add(im); meshes.push(im);
    if (e.tip) {
      // dark tips (fox): the top quarter of the outline, a little proud of the fur
      const tipPts = outline.filter(([, y]) => y > top * 0.68);
      const tg = extrude([...tipPts, [0, top * 0.66]], [], e.depth + 0.012, 0.03);
      cup(tg, e.cup * 0.25);
      const tm = new THREE.Mesh(tg, tipM); ear.add(tm); meshes.push(tm);
    }
    if (e.tuft) {
      // a little tuft of fur on the tip
      const tg = new THREE.ConeGeometry(0.035, 0.18, 6);
      tg.translate(0, top + 0.07, 0);
      const tm = new THREE.Mesh(tg, furM); ear.add(tm); meshes.push(tm);
    }
    return ear;
  };
  for (const sx of [1, -1]) {
    const s = e.s;
    const pivot = new THREE.Group();
    // base sunk a little into the hair, where the hair is at this distance from the middle
    pivot.position.set(sx * s, (fit.surface ? fit.surface(s) : 0) - 0.1, -0.05);
    pivot.scale.x = sx;
    const ear = make();
    ear.rotation.set(-0.12, 0.35, -e.tilt, 'YXZ');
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
  const jewel = (kind, dx = 0) => {
    if (kind === 'stud') {
      add(facet(new THREE.CylinderGeometry(0.028, 0.028, 0.012, 6).rotateX(Math.PI / 2).translate(dx, 0, 0.004)), metalM);
      add(facet(bead(0.022, dx, 0, 0.014).scale(1, 1, 0.8)), stoneM);
    } else if (kind === 'ring') {
      const R = fit.ring || 0.042; // ring radius: smaller where the spot is small (septum)
      add(facet(new THREE.TorusGeometry(R, R * 0.19, 3, 8).rotateY(Math.PI / 2).translate(dx, 0.012 - R, 0)), metalM);
      add(facet(bead(R / 3, dx, 0.012 - 2 * R, 0)), stoneM);
    } else {
      const len = fit.len || 0.12;
      add(facet(new THREE.CylinderGeometry(0.006, 0.006, len, 4, 1, true).rotateX(Math.PI / 2).translate(dx, 0, 0)), metalM);
      add(facet(bead(0.018, dx, 0, len / 2)), stoneM);
      add(facet(bead(0.018, dx, 0, -len / 2)), stoneM);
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
