// Silhouette: height, build (weight) and bust, applied to every skinned piece of the character.
//
// Height and build are per-bone deformations of the bind pose. Each biped bone gets a linear map
// D, in its own bind frame: a stretch along the bone (length) and a scale around the bone's axis
// (girth). It is moved to the bind space of the meshes (Dw = B D B^-1, B = bind matrix of the bone)
// and folded into the inverse bind matrices of every skeleton (boneInverse' = boneInverse Dw).
// The skin, the clothes and the helper bones (twist, fix, skirt bones) all use the same map, so
// the layers stay on top of each other and joints blend smoothly (linear blend of the matrices).
// A stretched bone also pushes its children along its axis each frame, after the animation,
// so the next bone starts at the end of the longer one; the root is raised by the extra leg length.
//
// Bust moves the vertices of the chest in bind space (see "bust" below): smaller down to a flat
// chest, bigger from the character's own breasts. The body and the tops on it move together.
import * as THREE from 'three';

export const body = { height: 0, weight: 0, bust: 0 };
export const BODY_ZERO = { height: 0, weight: 0, bust: 0 };
// characters with no bust slider (none at the moment)
const NO_BUST = new Set([]);
// male characters: no breasts of their own and no breast bones. Their bust slider flattens the
// pecs on the left as on the others, and on the right grows real breasts (growMasc), which a
// small spring on the chest (bodyJiggle) moves the way the breast bones of the women do.
const MASC = new Set(['male', 'mm_nuri', 'h_kaz', 'a_azer', 'd_max']);
export const bodySliders = (rig) => [
  ['height', 'Taille', 'Jambes, buste et bras plus longs ou plus courts. La tête garde sa taille.'],
  ['weight', 'Corpulence', 'Mince à ronde : hanches, taille, cuisses et bras, à la mesure de ce perso.'],
  ...(rig?.noBust ? [] : [['bust', 'Poitrine', 'Torse plat à gauche, poitrine plus grande à droite.']]),
];
export const bodyIsDefault = () => !body.height && !body.weight && !body.bust;

// h: gain of length per unit of height, w: gain of girth per unit of build
const RIG = {
  Bip01_Pelvis: { w: 0.3 },
  Bip01_Spine: { w: 0.34 },
  Bip01_Spine1: { h: 0.1, w: 0.34 },
  Bip01_Spine2: { h: 0.08, w: 0.22 },
  Bip01_Neck: { w: 0.1 },
  Bip01_Head: {},
};
for (const S of ['L', 'R']) Object.assign(RIG, {
  [`Bip01_${S}_Clavicle`]: { w: 0.08 },
  [`Bip01_${S}_UpperArm`]: { h: 0.1, w: 0.3 },
  [`Bip01_${S}_Forearm`]: { h: 0.1, w: 0.22 },
  [`Bip01_${S}_Hand`]: { w: 0.05 },
  [`Bip01_${S}_Thigh`]: { h: 0.2, w: 0.34 },
  [`Bip01_${S}_Calf`]: { h: 0.2, w: 0.24 },
  [`Bip01_${S}_Foot`]: {},
});
const NEXT = { Pelvis: 'Spine', Spine: 'Spine1', Spine1: 'Spine2', Spine2: 'Neck', Neck: 'Head', Clavicle: 'UpperArm', UpperArm: 'Forearm', Forearm: 'Hand', Thigh: 'Calf', Calf: 'Foot' };
// typical girth of each bone (median distance of its vertices to the bone axis), as a fraction
// of the neck height, measured on the 14 characters. A character thinner than this gains more
// of its own girth when heavier, a thicker one less: the same build looks the same on everyone.
const GIRTH = { Pelvis: 0.1, Spine: 0.077, Spine1: 0.075, Spine2: 0.088, UpperArm: 0.03, Forearm: 0.027, Thigh: 0.058, Calf: 0.04 };
const girthKey = (name) => name.replace(/^Bip01_([LR]_)?/, '');
const chainChild = (name) => name.replace(/(Pelvis|Spine2|Spine1|Spine|Neck|Clavicle|UpperArm|Forearm|Thigh|Calf)$/, (m) => NEXT[m]);

// rig of a character: bind matrices and axes of the biped bones (from its skeleton glb scene)
// and the place of the breasts (from its body top, `chest`: skinned meshes in the same bind space)
// folder: the character; chest: its body top meshes; pieces: all its own body meshes
export function makeRig(bindScene, chest, pieces = chest, folder = '') {
  bindScene.updateMatrixWorld(true);
  const bind = new Map();
  bindScene.traverse((o) => { if (!bind.has(o.name)) bind.set(o.name, o); });
  const rig = { B: new Map(), Binv: new Map(), axis: new Map(), len: new Map(), girth: new Map(), bust: null, field: null, stretch: [], noBust: NO_BUST.has(folder), masc: MASC.has(folder), jig: null };
  for (const name of Object.keys(RIG)) {
    const o = bind.get(name);
    if (!o) continue;
    rig.B.set(name, o.matrixWorld.clone());
    rig.Binv.set(name, o.matrixWorld.clone().invert());
    const c = name !== chainChild(name) ? bind.get(chainChild(name)) : null;
    const a = c && c.position.lengthSq() > 1e-8 ? c.position.clone() : new THREE.Vector3(-1, 0, 0);
    rig.len.set(name, c ? a.length() : 0);
    rig.axis.set(name, a.normalize());
  }
  const at = (n) => (rig.B.has(n) ? new THREE.Vector3().setFromMatrixPosition(rig.B.get(n)) : null);
  if (!rig.noBust) rig.bust = findBust(chest, at('Bip01_Spine2'), at('Bip01_Neck'), at('Bip01_L_UpperArm'), folder);
  if (rig.bust) rig.bust.masc = rig.masc;
  measureGirth(rig, pieces, at('Bip01_Neck')?.y || 1);
  return rig;
}

// girth of each bone on this character, relative to GIRTH (1 = typical). Vertices mostly skinned
// to the bone (or to its helpers), on the middle 70 % of its length, in the bind pose.
function measureGirth(rig, meshes, H) {
  const acc = new Map(), v = new THREE.Vector3();
  for (const m of meshes) {
    if (!m.isSkinnedMesh) continue;
    const g = m.geometry, si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
    if (!si || !sw) continue;
    const P = m.userData.bustGeo?.pos0 || g.attributes.position.array;
    const keys = m.skeleton.bones.map((b) => { const k = keyOf(b); return k && girthKey(k) in GIRTH ? k : null; });
    for (let i = 0; i < g.attributes.position.count; i++) {
      let best = 0, bi = -1;
      for (let c = 0; c < 4; c++) { const w = sw.getComponent(i, c); if (w > best) { best = w; bi = si.getComponent(i, c); } }
      const key = keys[bi];
      if (!key || best < 0.6 || !rig.Binv.has(key)) continue;
      v.set(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]).applyMatrix4(rig.Binv.get(key));
      const a = rig.axis.get(key), len = rig.len.get(key) || 1, t = v.dot(a);
      if (t < 0.15 * len || t > 0.85 * len) continue;
      if (!acc.has(key)) acc.set(key, []);
      acc.get(key).push(v.addScaledVector(a, -t).length());
    }
  }
  const ratio = (key) => {
    const a = acc.get(key);
    if (!a || a.length < 6) return null;
    a.sort((x, y) => x - y);
    return a[a.length >> 1] / H / GIRTH[girthKey(key)];
  };
  // a bone with too few vertices of its own takes its neighbour's (spine) or stays typical
  const torso = ['Bip01_Spine2', 'Bip01_Spine1', 'Bip01_Spine', 'Bip01_Pelvis'].map(ratio).filter(Boolean);
  const torsoAvg = torso.length ? torso.reduce((x, y) => x + y) / torso.length : 1;
  for (const name of Object.keys(RIG)) {
    const gk = girthKey(name);
    if (!(gk in GIRTH)) continue;
    let r = ratio(name);
    if (r == null && name.includes('_R_')) r = ratio(name.replace('_R_', '_L_'));
    if (r == null && name.includes('_L_')) r = ratio(name.replace('_L_', '_R_'));
    if (r == null && /Spine|Pelvis/.test(name)) r = torsoAvg;
    rig.girth.set(name, Math.min(2.2, Math.max(0.45, r ?? 1)));
  }
  measureOuter(rig, meshes, H);
}

// How far the skin reaches around each capsule of the pose fit (rig.outer, see bodyFit): the
// torso in four pieces (hips: from between the thighs to the spine; then each spine bone to the
// next) and each limb bone to its child. In each of FIT_NB directions around the capsule (in the
// frame of its bone, rig.basis) and FIT_NR slices along it, the largest distance of a vertex to the axis, in bind space
// itself (the space of the meshes and of rig.B). A torso is wider than deep: the arm hanging at
// its side is farther from the spine than a hand on the stomach.
const FIT_NB = 24, FIT_NR = 4;
const TORSO_CAPS = ['Bip01_Pelvis', 'Bip01_Spine', 'Bip01_Spine1', 'Bip01_Spine2'];
function fitBasis(a) {
  const e = Math.abs(a.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  const u = e.addScaledVector(a, -a.dot(e)).normalize();
  return { u, w: new THREE.Vector3().crossVectors(a, u) };
}
// the capsules of a skeleton: name -> [start, end] (positions by bone name: at(name))
function fitCapsules(at) {
  const caps = new Map(), lt = at('Bip01_L_Thigh'), rt = at('Bip01_R_Thigh');
  const add = (k, a, b) => { if (a && b) caps.set(k, [a, b]); };
  add('Bip01_Pelvis', lt && rt ? lt.clone().add(rt).multiplyScalar(0.5) : at('Bip01_Pelvis'), at('Bip01_Spine'));
  add('Bip01_Spine', at('Bip01_Spine'), at('Bip01_Spine1'));
  add('Bip01_Spine1', at('Bip01_Spine1'), at('Bip01_Spine2'));
  add('Bip01_Spine2', at('Bip01_Spine2'), at('Bip01_Neck'));
  for (const S of ['L', 'R']) {
    add(`Bip01_${S}_UpperArm`, at(`Bip01_${S}_UpperArm`), at(`Bip01_${S}_Forearm`));
    add(`Bip01_${S}_Forearm`, at(`Bip01_${S}_Forearm`), at(`Bip01_${S}_Hand`));
    add(`Bip01_${S}_Thigh`, at(`Bip01_${S}_Thigh`), at(`Bip01_${S}_Calf`));
    add(`Bip01_${S}_Calf`, at(`Bip01_${S}_Calf`), at(`Bip01_${S}_Foot`));
  }
  return caps;
}
function measureOuter(rig, meshes, H) {
  const at = (n) => (rig.B.has(n) ? new THREE.Vector3().setFromMatrixPosition(rig.B.get(n)) : null);
  const caps = fitCapsules(at), samples = new Map(), x = new THREE.Vector3(), d = new THREE.Vector3(), l = new THREE.Vector3();
  rig.basis = new Map();
  for (const k of caps.keys()) { rig.basis.set(k, fitBasis(rig.axis.get(k))); samples.set(k, []); }
  // a point on capsule k: its distance to the axis and its direction (index of the sector)
  let tl = 0; // where along the capsule the last point was (0 … 1)
  const put = (k, p, t0, t1) => {
    const [a, b] = caps.get(k);
    d.subVectors(b, a);
    const L2 = d.lengthSq();
    if (L2 < 1e-12) return Infinity;
    const t = tl = x.subVectors(p, a).dot(d) / L2;
    if (t < t0 || t > t1) return Infinity;
    x.addScaledVector(d, -t);
    return x.length();
  };
  for (const m of meshes) {
    if (!m.isSkinnedMesh) continue;
    const g = m.geometry, si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
    if (!si || !sw) continue;
    const P = m.userData.bustGeo?.pos0 || g.attributes.position.array, p = new THREE.Vector3();
    const keys = m.skeleton.bones.map((b) => keyOf(b));
    for (let i = 0; i < g.attributes.position.count; i++) {
      let best = 0, bi = -1;
      for (let c = 0; c < 4; c++) { const w = sw.getComponent(i, c); if (w > best) { best = w; bi = si.getComponent(i, c); } }
      const key = keys[bi];
      if (!key || best < 0.4) continue;
      p.set(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]);
      // the torso: the nearest of its pieces; a limb: its own bone, not its ends
      let k = null, r = Infinity;
      if (TORSO_CAPS.includes(key)) {
        for (const c of TORSO_CAPS) if (caps.has(c)) { const q = put(c, p, 0, 1); if (q < r) { r = q; k = c; } }
      } else if (caps.has(key)) { r = put(key, p, 0.08, 0.92); k = key; }
      if (!k || !(r < Infinity)) continue;
      put(k, p, -Infinity, Infinity); // x: the vertex from the axis, in bind space
      const bs = rig.basis.get(k);
      l.copy(x).transformDirection(rig.Binv.get(k));
      samples.get(k).push(r, Math.atan2(l.dot(bs.w), l.dot(bs.u)), tl);
    }
  }
  rig.outer = new Map();
  const sector = (a) => Math.floor(((a / (2 * Math.PI) + 1) % 1) * FIT_NB) % FIT_NB;
  // one slice: its sectors, the empty ones from the two nearest (a few vertices go round a
  // low-poly limb), smoothed a little; null if it has too few vertices
  const slice = (pts) => {
    const r = new Float32Array(FIT_NB), has = new Uint8Array(FIT_NB);
    for (const [q, a] of pts) { const j = sector(a); if (q > r[j]) r[j] = q; has[j] = 1; }
    if (has.reduce((a, b) => a + b) < 3) return null;
    const f = r.slice();
    for (let i = 0; i < FIT_NB; i++) {
      if (has[i]) continue;
      let lo = i, hi = i, dl = 0, dh = 0;
      do { lo = (lo + FIT_NB - 1) % FIT_NB; dl++; } while (!has[lo]);
      do { hi = (hi + 1) % FIT_NB; dh++; } while (!has[hi]);
      f[i] = (r[lo] * dh + r[hi] * dl) / (dl + dh);
    }
    for (let i = 0; i < FIT_NB; i++) r[i] = (f[(i + FIT_NB - 1) % FIT_NB] + 2 * f[i] + f[(i + 1) % FIT_NB]) / 4;
    return r;
  };
  // the slices of a capsule (FIT_NR × FIT_NB); a slice with too few vertices takes the nearest one
  const ring = (k) => {
    const s = samples.get(k);
    if (!s || s.length < 12) return null;
    const rows = Array.from({ length: FIT_NR }, () => []);
    for (let i = 0; i < s.length; i += 3) rows[Math.min(FIT_NR - 1, Math.max(0, Math.floor(s[i + 2] * FIT_NR)))].push([s[i], s[i + 1]]);
    const got = rows.map(slice);
    if (!got.some(Boolean)) return null;
    const r = new Float32Array(FIT_NR * FIT_NB);
    for (let j = 0; j < FIT_NR; j++) {
      let n = -1;
      for (let e = 0; e < FIT_NR && n < 0; e++) n = got[j - e] ? j - e : got[j + e] ? j + e : -1;
      r.set(got[n], j * FIT_NB);
    }
    return r;
  };
  for (const k of caps.keys()) {
    let o = ring(k);
    if (!o && k.includes('_R_')) o = ring(k.replace('_R_', '_L_'));
    if (!o && k.includes('_L_')) o = ring(k.replace('_L_', '_R_'));
    // none of its own: the typical girth of the bone, a little wider for the outside
    const gk = girthKey(k);
    rig.outer.set(k, o ?? new Float32Array(FIT_NR * FIT_NB).fill(1.2 * (GIRTH[gk] || 0.05) * H * (rig.girth.get(k) || 1)));
  }
}

// ---------- bust ----------
// The chest is worked on in cylindrical coordinates, in bind space (Y up, front = -Z), around
// the middle line of the torso (it leans back toward the neck: at each height its centre is
// half-way between the front and the back): angle t (0 = front), height y, horizontal radius r.
//  - envelope R(t, y): the outside of everything worn on the torso that is visible now (the body
//    top or the top that replaces it, with its layers), rasterised on a grid;
//  - flat chest F(t, y): for each angle, the stomach line carried upward and the slope of the
//    upper chest carried downward, joined by a smooth convex curve (what the same torso looks
//    like with no breasts: no hollow under the collar, no fold under the bust);
//  - smaller bust: every vertex moves along its radius by k (F - R): at -100 the outside lies
//    on F. What hangs over the chest (hair) rides with it; what is under it is squeezed, never crossed;
//    the arms and the sleeves stay, the sides fade out under the arms and toward the back;
//  - bigger bust: the envelope is pushed out by a smooth field centred on each breast, and
//    everything at the same angle and height takes the same move.
// Both moves are linear in the slider: they are computed once per outfit, a drag only blends.
const TH = 135 * Math.PI / 180, NT = 141, NY = 85;
const BUST = { up: 0.36, dn: 0.44, pmax: 2.5 };
const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// The breasts: the front-most vertices of the body top on each side, between the bottom of the
// ribs (Spine2) and the collar bones, inside the shoulders.
function findBust(meshes, s2, neck, arm, folder) {
  if (!s2 || !neck || !meshes.length) return null;
  const H = neck.y - s2.y, y0 = s2.y + 0.1 * H, y1 = s2.y + 0.8 * H;
  const xMax = Math.max(0.2, 0.75 * (arm ? Math.abs(arm.x - s2.x) : H * 0.6));
  const best = [[], []];
  for (const m of meshes) {
    const p = m.userData.bustGeo?.pos0 || m.geometry.attributes.position.array;
    for (let i = 0; i < p.length; i += 3) {
      const x = p[i] - s2.x, y = p[i + 1], z = p[i + 2];
      if (y < y0 || y > y1 || Math.abs(x) < 0.04 * H || Math.abs(x) > xMax) continue;
      best[x < 0 ? 0 : 1].push([Math.abs(x), y, z]);
    }
  }
  if (!best[0].length || !best[1].length) return null;
  const pts = best.flatMap((b) => b.sort((u, v) => u[2] - v[2]).slice(0, 3));
  const avg = (c) => pts.reduce((a, q) => a + q[c], 0) / pts.length;
  const cx = avg(0), cy = avg(1), az = avg(2);
  const tune = BUST;
  // middle of the torso, front to back, low and high on the chest
  const mid = (yc) => {
    let lo = Infinity, hi = -Infinity;
    for (const m of meshes) {
      const p = m.userData.bustGeo?.pos0 || m.geometry.attributes.position.array;
      for (let i = 0; i < p.length; i += 3) {
        if (Math.abs(p[i + 1] - yc) > 0.16 * H || Math.abs(p[i] - s2.x) > 0.3 * H) continue;
        lo = Math.min(lo, p[i + 2]); hi = Math.max(hi, p[i + 2]);
      }
    }
    return hi - lo > 0.2 * H ? (lo + hi) / 2 : NaN;
  };
  const zLo = mid(s2.y + 0.05 * H), zHi = mid(s2.y + 0.8 * H);
  const lean = Number.isFinite(zLo) && Number.isFinite(zHi);
  const P = {
    ox: s2.x, oy: s2.y + 0.05 * H, oz: lean ? zLo : s2.z, sz: lean ? Math.min(0.7, Math.max(-0.7, (zHi - zLo) / (0.75 * H))) : 0,
    H, cx, cy, az, tune, sh: arm ? Math.abs(arm.x - s2.x) : 0.6 * H,
    yB: cy - tune.dn * H, yT: Math.min(cy + tune.up * H, s2.y + H),
    gy0: s2.y - 0.6 * H, dy: 1.8 * H / (NY - 1), dt: 2 * TH / (NT - 1),
    sin: new Float32Array(NT), cos: new Float32Array(NT),
  };
  for (let i = 0; i < NT; i++) { P.sin[i] = Math.sin(-TH + i * P.dt); P.cos[i] = Math.cos(-TH + i * P.dt); }
  return P;
}

const axisZ = (P, y) => P.oz + P.sz * (y - P.oy);
// angle, radius and bones of each vertex of a mesh (arm: weight of the arm bones; torso: mostly
// skinned to the spine, the pelvis, the neck or the collar bones)
const CYL = new WeakMap();
function cylOf(mesh, P) {
  let c = CYL.get(mesh);
  if (c && c.P === P) return c;
  const g = mesh.geometry, p = mesh.userData.bustGeo?.pos0 || g.attributes.position.array, n = p.length / 3;
  const si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
  c = { P, th: new Float32Array(n), r: new Float32Array(n), arm: new Float32Array(n), torso: new Uint8Array(n) };
  const cls = mesh.skeleton.bones.map((b) => { const k = keyOf(b); return !k ? 0 : /UpperArm|Forearm|Hand/.test(k) ? 2 : /Pelvis|Spine|Neck|Clavicle/.test(k) ? 1 : 0; });
  for (let i = 0; i < n; i++) {
    const x = p[i * 3] - P.ox, z = p[i * 3 + 2] - axisZ(P, p[i * 3 + 1]);
    c.th[i] = Math.atan2(x, -z); c.r[i] = Math.hypot(x, z);
    if (!si || !sw) continue;
    let a = 0, t = 0;
    for (let s = 0; s < 4; s++) {
      const w = sw.getComponent(i, s);
      if (!w) continue;
      const k = cls[si.getComponent(i, s)];
      if (k === 2) a += w; else if (k === 1) t += w;
    }
    c.arm[i] = a; c.torso[i] = t >= 0.5 ? 1 : 0;
  }
  CYL.set(mesh, c);
  return c;
}

// outside of the visible torso pieces: the largest radius at each node of the grid
// (each triangle is drawn in (t, y); the radius is where the node's ray meets its plane)
function envelope(P, pieces) {
  const R = new Float32Array(NT * NY), E = 0.02, tol = 0.02 * P.H;
  const tris = [], cells = new Array(NT * NY); // the triangles over each cell, for envAt
  for (const [mesh, own] of pieces) {
    if (!own || !mesh.isSkinnedMesh || !mesh.visible) continue;
    const c = cylOf(mesh, P), g = mesh.geometry, p = mesh.userData.bustGeo?.pos0 || g.attributes.position.array;
    const ix = g.index?.array, nt = Math.floor((ix ? ix.length : p.length / 3) / 3);
    for (let f = 0; f < nt; f++) {
      const a = ix ? ix[f * 3] : f * 3, b = ix ? ix[f * 3 + 1] : f * 3 + 1, d = ix ? ix[f * 3 + 2] : f * 3 + 2;
      if (!(c.torso[a] && c.torso[b] && c.torso[d])) continue;
      const ta = c.th[a], tb = c.th[b], td = c.th[d];
      const tmin = Math.min(ta, tb, td), tmax = Math.max(ta, tb, td);
      if (tmax - tmin > 2 || tmax < -TH || tmin > TH) continue;
      const ax = p[a * 3], ay = p[a * 3 + 1], az = p[a * 3 + 2], bx = p[b * 3], by = p[b * 3 + 1], bz = p[b * 3 + 2], dx = p[d * 3], dy = p[d * 3 + 1], dz = p[d * 3 + 2];
      const i0 = Math.max(0, Math.ceil((tmin + TH) / P.dt - E)), i1 = Math.min(NT - 1, Math.floor((tmax + TH) / P.dt + E));
      const j0 = Math.max(0, Math.ceil((Math.min(ay, by, dy) - P.gy0) / P.dy - E)), j1 = Math.min(NY - 1, Math.floor((Math.max(ay, by, dy) - P.gy0) / P.dy + E));
      const den = (tb - ta) * (dy - ay) - (td - ta) * (by - ay);
      if (Math.abs(den) < 1e-12) continue;
      const nx = (by - ay) * (dz - az) - (bz - az) * (dy - ay), ny = (bz - az) * (dx - ax) - (bx - ax) * (dz - az), nz = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
      const ra = c.r[a], rb = c.r[b], rd = c.r[d], rmin = Math.min(ra, rb, rd) - tol, rmax = Math.max(ra, rb, rd) + tol;
      const id = tris.length;
      tris.push(ta, ay, ra, tb, by, rb, td, dy, rd, nx, ny, nz, ax, az, den);
      const ci1 = Math.min(NT - 1, Math.floor((tmax + TH) / P.dt)), cj1 = Math.min(NY - 1, Math.floor((Math.max(ay, by, dy) - P.gy0) / P.dy));
      for (let j = Math.max(0, Math.floor((Math.min(ay, by, dy) - P.gy0) / P.dy)); j <= cj1; j++) {
        for (let i = Math.max(0, Math.floor((tmin + TH) / P.dt)); i <= ci1; i++) (cells[j * NT + i] ||= []).push(id);
      }
      if (i0 > i1 || j0 > j1) continue;
      for (let j = j0; j <= j1; j++) {
        const y = P.gy0 + j * P.dy, oz = axisZ(P, y);
        for (let i = i0; i <= i1; i++) {
          const t = -TH + i * P.dt;
          const u = ((t - ta) * (dy - ay) - (td - ta) * (y - ay)) / den, v = ((tb - ta) * (y - ay) - (t - ta) * (by - ay)) / den;
          if (u < -E || v < -E || u + v > 1 + E) continue;
          let r = ra + u * (rb - ra) + v * (rd - ra);
          const dn = nx * P.sin[i] - nz * P.cos[i];
          if (Math.abs(dn) > 1e-12) {
            const q = (nx * (ax - P.ox) + ny * (ay - y) + nz * (az - oz)) / dn;
            if (q > rmin && q < rmax) r = q;
          }
          if (r > R[j * NT + i]) R[j * NT + i] = r;
        }
      }
    }
  }
  // small holes (cracks between triangles, open collars): filled along the column, then the row
  const fill = (n, at, max) => {
    let last = -1;
    for (let k = 0; k < n; k++) {
      if (!(R[at(k)] > 0)) continue;
      if (last >= 0 && k - last > 1 && k - last <= max) for (let q = last + 1; q < k; q++) R[at(q)] = R[at(last)] + (R[at(k)] - R[at(last)]) * (q - last) / (k - last);
      last = k;
    }
  };
  for (let i = 0; i < NT; i++) fill(NY, (j) => j * NT + i, 6);
  for (let j = 0; j < NY; j++) fill(NT, (i) => j * NT + i, 4);
  return { R, tris: Float32Array.from(tris), cells };
}
// the envelope exactly at (t, y): the outermost triangle on that ray (0: none). The grid alone
// rounds the folds and the tips, which would stay as faint lines on the flat chest.
function envAt(P, F, t, y) {
  const i = Math.floor((t + TH) / P.dt), j = Math.floor((y - P.gy0) / P.dy);
  const list = i >= 0 && i < NT && j >= 0 && j < NY ? F.cells[j * NT + i] : null;
  if (!list) return 0;
  const T = F.tris, E = 1e-4, sn = Math.sin(t), cs = Math.cos(t), oz = axisZ(P, y);
  let best = 0;
  for (const id of list) {
    const ta = T[id], ya = T[id + 1], ra = T[id + 2], tb = T[id + 3], yb = T[id + 4], rb = T[id + 5], td = T[id + 6], yd = T[id + 7], rd = T[id + 8], den = T[id + 14];
    const u = ((t - ta) * (yd - ya) - (td - ta) * (y - ya)) / den, v = ((tb - ta) * (y - ya) - (t - ta) * (yb - ya)) / den;
    if (u < -E || v < -E || u + v > 1 + E) continue;
    let r = ra + u * (rb - ra) + v * (rd - ra);
    const nx = T[id + 9], ny = T[id + 10], nz = T[id + 11], dn = nx * sn - nz * cs;
    if (Math.abs(dn) > 1e-12) {
      const q = (nx * (T[id + 12] - P.ox) + ny * (ya - y) + nz * (T[id + 13] - oz)) / dn;
      if (q > Math.min(ra, rb, rd) - 1e-3 * P.H && q < Math.max(ra, rb, rd) + 1e-3 * P.H) r = q;
    }
    if (r > best) best = r;
  }
  return best;
}

// the flat chest F(t, y) and how much of it is taken, W(t, y): 1 on the chest, 0 around it
function flatField(P, R) {
  const { H, tune } = P, Fl = new Float32Array(NT * NY), W = new Float32Array(NT * NY);
  const at = (i, y) => { // radius of column i at height y (0: nothing there)
    const fj = (y - P.gy0) / P.dy, j = Math.min(NY - 2, Math.max(0, Math.floor(fj))), v = Math.min(1, Math.max(0, fj - j));
    const a = R[j * NT + i], b = R[(j + 1) * NT + i];
    return a > 0 && b > 0 ? a + (b - a) * v : 0;
  };
  const yT = new Float32Array(NT), rB = new Float32Array(NT), rT = new Float32Array(NT), mB = new Float32Array(NT), mT = new Float32Array(NT), ok = new Uint8Array(NT);
  // the same line from one angle to the next (collars, seams and buttons must not streak down)
  const smooth = (a, passes) => {
    const b = new Float32Array(NT);
    for (let s = 0; s < passes; s++) {
      for (let i = 0; i < NT; i++) {
        if (!ok[i]) continue;
        let v = 2 * a[i], w = 2;
        if (i > 0 && ok[i - 1]) { v += a[i - 1]; w++; }
        if (i < NT - 1 && ok[i + 1]) { v += a[i + 1]; w++; }
        b[i] = v / w;
      }
      a.set(b);
    }
  };
  const h = 0.1 * H, jc = Math.round((P.cy - P.gy0) / P.dy);
  // top of the chest: lower where the torso stops under it (the sides, under the arms)
  for (let i = 0; i < NT; i++) {
    let j = jc;
    while (j < NY - 1 && R[(j + 1) * NT + i] > 0) j++;
    yT[i] = Math.min(P.yT, P.gy0 + j * P.dy - 0.02 * H);
    ok[i] = R[jc * NT + i] > 0 && yT[i] > P.cy + 0.08 * H && at(i, P.yB) > 0 ? 1 : 0;
  }
  const top = yT.slice();
  for (let s = 0; s < 3; s++) { smooth(yT, 2); for (let i = 0; i < NT; i++) yT[i] = Math.min(yT[i], top[i]); }
  for (let i = 0; i < NT; i++) {
    if (!ok[i]) continue;
    const b0 = at(i, P.yB - h), b1 = at(i, P.yB), t0 = at(i, yT[i]), t1 = at(i, yT[i] + h), t2 = at(i, yT[i] - h);
    rB[i] = b1; rT[i] = t0;
    mB[i] = b0 > 0 ? Math.min(0.1, Math.max(-0.3, (b1 - b0) / h)) : 0;
    mT[i] = Math.min(0.3, Math.max(-2.5, t1 > 0 ? (t1 - t0) / h : t2 > 0 ? (t0 - t2) / h : -1));
  }
  smooth(rB, 3); smooth(rT, 3); smooth(mB, 8); smooth(mT, 8);
  let bmax = 0;
  for (let i = 0; i < NT; i++) {
    if (!ok[i]) continue;
    // nothing on the back, nor where the torso stops too close over the breasts (under the arms)
    const side = (1 - sstep(95, 125, Math.abs(-TH + i * P.dt) * 180 / Math.PI)) * sstep(0.08 * H, 0.2 * H, yT[i] - P.cy);
    const dY = yT[i] - P.yB, top = rT[i] - (rB[i] + mB[i] * dY);
    // t^p: leaves the stomach line with its slope, reaches the upper chest with its own slope
    const p = top < -1e-4 * H ? Math.min(tune.pmax, Math.max(1, (mT[i] - mB[i]) * dY / top)) : 1;
    const e = 0.08 * H / dY;
    for (let j = 0; j < NY; j++) {
      const y = P.gy0 + j * P.dy, t = (y - P.yB) / dY, r = R[j * NT + i], k = j * NT + i;
      // under and over the chest: the two lines themselves (nothing is taken there)
      Fl[k] = t <= 0 ? rB[i] + mB[i] * (y - P.yB) : t >= 1 ? rT[i] + mT[i] * (y - yT[i]) : rB[i] + mB[i] * (y - P.yB) + top * Math.pow(t, p);
      // the whole chest, fading out just under and over it
      W[k] = sstep(-e, 0, t) * sstep(-e, 0, 1 - t) * side;
      if (r > 0 && r - Fl[k] > bmax && W[k] === 1) bmax = r - Fl[k];
    }
  }
  return { Fl, W, bmax };
}

// bigger: the envelope pushed out by a field centred on each breast (at +100). It grows from a
// wall at least a quarter of the chest height behind the apex, so a flat chest grows as much
// as the others instead of in proportion to nothing.
function growField(P, F) {
  const { H } = P, n = NT * NY, R = F.R;
  const G = F.G = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  const dG = Math.max(0.25 * H, 1.1 * F.bmax), zw = P.az + dG, K = 0.8;
  const Rx = 0.9 * P.cx + 0.22 * H, Ry = Math.max(0.42 * H, Rx * 1.05);
  for (let j = 0; j < NY; j++) {
    const y = P.gy0 + j * P.dy;
    for (let i = 0; i < NT; i++) {
      const k = j * NT + i, r = R[k];
      if (!(r > 0)) continue;
      const x = P.ox + r * P.sin[i], z = axisZ(P, y) - r * P.cos[i];
      if (z >= zw) continue;
      const g = Math.min(1, (zw - z) / dG); // only the front of the chest is pushed sideways
      for (const sx of [-1, 1]) {
        const cx = P.ox + sx * P.cx, dx = (x - cx) / Rx, dy = (y - P.cy) / Ry, q = dx * dx + dy * dy;
        if (q >= 1) continue;
        const s = K * (1 - q) * (1 - q);
        G[0][k] += (x - cx) * s * 0.3 * g; G[1][k] += (y - P.cy) * s * 0.3 * g; G[2][k] += (z - zw) * s;
      }
    }
  }
}

// bigger, on a male chest: the pecs would only become bigger pecs, so a breast is built on it.
// Each one is a dome on the front of the torso, pushed out along the radius (so it points a
// little outward), centred a bit under the nipple line: the upper part slopes gently up to the
// collar bone, the lower part is round and ends in a fold, a gap stays between the two.
function growMasc(P, F) {
  const { H } = P, n = NT * NY, R = F.R;
  const G = F.G = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  // nipple: the front-most point of the pec, kept on the chest and inside the shoulders
  const bx = Math.min(0.62 * P.sh, Math.max(0.36 * P.sh, P.cx));
  const by = Math.min(P.oy + 0.5 * H, Math.max(P.oy + 0.25 * H, P.cy)) - 0.06 * H;
  const Rx = Math.max(0.3 * H, 0.82 * bx), Ru = 1.35 * Rx, Rl = 0.78 * Rx;
  const A = 1.05 * Rx;
  F.masc = { bx, by, Rx, Ru, Rl, A };
  for (let j = 0; j < NY; j++) {
    const y = P.gy0 + j * P.dy, dy = y - by;
    // round underneath (steep at the fold), long and soft above
    const e = 0.7 + 1.1 * sstep(-0.35 * Rx, 0.45 * Rx, dy), Ry = dy > 0 ? Ru : Rl;
    for (let i = 0; i < NT; i++) {
      const k = j * NT + i, r = R[k];
      if (!(r > 0) || Math.abs(-TH + i * P.dt) > 1.75) continue;
      const x = P.ox + r * P.sin[i];
      let s = 0;
      for (const sx of [-1, 1]) {
        const dx = (x - P.ox - sx * bx) / Rx, q = dx * dx + (dy / Ry) * (dy / Ry);
        if (q < 1) s = Math.max(s, Math.pow(1 - q * Math.sqrt(q), e)); // q^1.5: a round top, not a cone
      }
      if (!s) continue;
      const d = A * s;
      G[0][k] = d * P.sin[i]; G[2][k] = -d * P.cos[i];
      G[1][k] = -0.12 * d * sstep(-0.2 * Rx, 0.6 * Rx, -dy); // the lower part sits a little
    }
  }
}

// A male chest is made of a few large triangles (about a hundred vertices over both pecs): a
// breast pushed out of them would be a faceted point. The triangles over the breasts are cut in
// four (2 or 3 times, until they are small), their neighbours in 2 or 3 so that no crack opens.
// The new vertices take the mean of the attributes of their edge (skin weights: the 4 strongest
// bones of both ends). Done once per mesh, on its bind pose; the mesh gets its own geometry.
// The edges to cut are found by the place of their ends, not by vertex number, and on all the
// meshes at once: a seam of the UVs, or the border between two meshes of the same top, is cut on
// both sides (else a crack opens there).
function mascSubdivideAll(meshes, P, m) {
  const subs = meshes.map((x) => mascSubdivider(x, P, m)).filter(Boolean);
  for (let pass = 0; pass < 3; pass++) {
    const S = new Set();
    for (const x of subs) x.mark(S);
    if (!S.size) break;
    for (const x of subs) x.apply(S);
  }
  const out = [];
  for (const x of subs) if (x.done()) out.push(x.mesh);
  return out;
}
function mascSubdivider(mesh, P, m) {
  const g0 = mesh.geometry, bg = mesh.userData.bustGeo;
  const si0 = g0.attributes.skinIndex, sw0 = g0.attributes.skinWeight;
  if (!si0 || !sw0 || g0.morphAttributes.position) return null;
  const cls = mesh.skeleton.bones.map((b) => { const k = keyOf(b); return k && /Pelvis|Spine|Neck|Clavicle/.test(k) ? 1 : 0; });
  const names = Object.keys(g0.attributes);
  const A = {};
  const get = ['getX', 'getY', 'getZ', 'getW'];
  for (const k of names) {
    // read through the getters: interleaved or normalized attributes come out as plain values
    const a = g0.attributes[k], src = k === 'position' && bg ? bg.pos0 : k === 'normal' && bg?.nrm0 ? bg.nrm0 : null, v = [];
    if (src) for (let i = 0; i < src.length; i++) v.push(src[i]);
    else for (let i = 0; i < a.count; i++) for (let c = 0; c < a.itemSize; c++) v.push(a[get[c]](i));
    A[k] = { size: a.itemSize, Ctor: k === 'skinIndex' ? Uint16Array : Float32Array, v };
  }
  const pos = A.position.v, si = A.skinIndex.v, sw = A.skinWeight.v;
  let idx = g0.index ? Array.from(g0.index.array) : Array.from({ length: pos.length / 3 }, (_, i) => i);
  let groups = g0.groups.length ? g0.groups.map((x) => ({ ...x })) : null;
  const { H } = P, minEdge = 0.045 * H;
  const torso = (i) => { let t = 0; for (let c = 0; c < 4; c++) if (cls[si[i * 4 + c]]) t += sw[i * 4 + c]; return t >= 0.5; };
  const near = (x, y, z) => {
    if (Math.abs(Math.atan2(x - P.ox, -(z - axisZ(P, y)))) > 1.75) return false;
    const dy = y - m.by, ry = dy > 0 ? m.Ru : m.Rl;
    for (const sx of [-1, 1]) { const dx = (x - P.ox - sx * m.bx) / m.Rx; if (dx * dx + (dy / ry) * (dy / ry) < 1.3) return true; }
    return false;
  };
  const len = (a, b) => Math.hypot(pos[a * 3] - pos[b * 3], pos[a * 3 + 1] - pos[b * 3 + 1], pos[a * 3 + 2] - pos[b * 3 + 2]);
  const ek = (a, b) => (a < b ? a * 1e7 + b : b * 1e7 + a);
  const qk = 4000 / H, pk = (i) => `${Math.round(pos[i * 3] * qk)},${Math.round(pos[i * 3 + 1] * qk)},${Math.round(pos[i * 3 + 2] * qk)}`;
  const pek = (a, b) => { const u = pk(a), v = pk(b); return u < v ? u + '|' + v : v + '|' + u; };
  // the vertex in the middle of the edge a-b
  const mid = (a, b) => {
    const n = pos.length / 3;
    for (const k of names) {
      const { size, v } = A[k];
      if (k === 'skinIndex' || k === 'skinWeight') continue;
      for (let c = 0; c < size; c++) v.push((v[a * size + c] + v[b * size + c]) / 2);
      if (k === 'normal') { const l = Math.hypot(v[n * 3], v[n * 3 + 1], v[n * 3 + 2]) || 1; for (let c = 0; c < 3; c++) v[n * 3 + c] /= l; }
    }
    const w = new Map();
    for (const e of [a, b]) for (let c = 0; c < 4; c++) { const wt = sw[e * 4 + c]; if (wt > 0) w.set(si[e * 4 + c], (w.get(si[e * 4 + c]) || 0) + wt / 2); }
    const top = [...w].sort((p, q) => q[1] - p[1]).slice(0, 4), sum = top.reduce((s, p) => s + p[1], 0) || 1;
    for (let c = 0; c < 4; c++) { si.push(top[c] ? top[c][0] : 0); sw.push(top[c] ? top[c][1] / sum : 0); }
    return n;
  };
  let changed = false;
  const mark = (split) => {
    for (let t = 0; t < idx.length; t += 3) {
      const a = idx[t], b = idx[t + 1], c = idx[t + 2];
      if (!(torso(a) && torso(b) && torso(c))) continue;
      if (Math.max(len(a, b), len(b, c), len(c, a)) < minEdge) continue;
      let hit = false;
      for (const [u, v, w] of [[1, 0, 0], [0, 1, 0], [0, 0, 1], [1 / 3, 1 / 3, 1 / 3]]) {
        const q = (o) => u * pos[a * 3 + o] + v * pos[b * 3 + o] + w * pos[c * 3 + o];
        if (near(q(0), q(1), q(2))) { hit = true; break; }
      }
      if (hit) { split.add(pek(a, b)); split.add(pek(b, c)); split.add(pek(c, a)); }
    }
  };
  const apply = (split) => {
    const mids = new Map(), M = (a, b) => { const k = ek(a, b); let i = mids.get(k); if (i === undefined) mids.set(k, (i = mid(a, b))); return i; };
    const out = [], ranges = groups ? groups.map((x) => [x.start, x.start + x.count]) : null, counts = groups ? groups.map(() => 0) : null;
    for (let t = 0; t < idx.length; t += 3) {
      const v = [idx[t], idx[t + 1], idx[t + 2]], s = [0, 1, 2].map((e) => split.has(pek(v[e], v[(e + 1) % 3])));
      const n0 = out.length, ns = s.filter(Boolean).length;
      if (ns === 0) out.push(...v);
      else if (ns === 3) {
        const [a, b, c] = v, ab = M(a, b), bc = M(b, c), ca = M(c, a);
        out.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
      } else {
        // turn the triangle so that its first edge is split (and, with 2, its last one is not)
        let r = 0;
        if (ns === 1) r = s.indexOf(true); else r = (s.indexOf(false) + 1) % 3;
        const a = v[r], b = v[(r + 1) % 3], c = v[(r + 2) % 3], ab = M(a, b);
        if (ns === 1) out.push(a, ab, c, ab, b, c);
        else { const bc = M(b, c); out.push(ab, b, bc, a, ab, bc, a, bc, c); }
      }
      if (groups) { const gi = ranges.findIndex(([s0, s1]) => t >= s0 && t < s1); if (gi >= 0) counts[gi] += out.length - n0; }
    }
    if (out.length !== idx.length) changed = true;
    idx = out;
    if (groups) { let s = 0; groups = groups.map((x, i) => { const y = { ...x, start: s, count: counts[i] }; s += counts[i]; return y; }); }
  };
  const done = () => {
    if (!changed) return false;
    const g = new THREE.BufferGeometry();
    for (const k of names) g.setAttribute(k, new THREE.BufferAttribute(new A[k].Ctor(A[k].v), A[k].size));
    g.setIndex(idx);
    if (groups) for (const x of groups) g.addGroup(x.start, x.count, x.materialIndex);
    g.computeBoundingBox();
    g.computeBoundingSphere();
    if (bg) g0.dispose(); // its own copy already (else it is shared with the glb cache)
    mesh.geometry = g;
    mesh.userData.bustGeo = { pos0: g.attributes.position.array.slice(), nrm0: g.attributes.normal?.array.slice() || null, moved: false };
    return true;
  };
  return { mesh, mark, apply, done };
}

// the fields at (t, y), between the nodes that have something
const _s = { R: 0, F: 0, W: 0, gx: 0, gy: 0, gz: 0 };
function sample(P, F, t, y) {
  const fi = (t + TH) / P.dt, fj = (y - P.gy0) / P.dy;
  if (!(fi >= 0 && fi <= NT - 1 && fj >= 0 && fj <= NY - 1)) return false;
  const i = Math.min(NT - 2, Math.floor(fi)), j = Math.min(NY - 2, Math.floor(fj)), u = fi - i, v = fj - j;
  let sum = 0, R = 0, Fl = 0, W = 0, gx = 0, gy = 0, gz = 0;
  for (let c = 0; c < 4; c++) {
    const k = (j + (c >> 1)) * NT + i + (c & 1), w = ((c & 1) ? u : 1 - u) * ((c >> 1) ? v : 1 - v);
    if (!(F.R[k] > 0)) continue;
    sum += w; R += w * F.R[k]; Fl += w * F.Fl[k]; W += w * F.W[k]; gx += w * F.G[0][k]; gy += w * F.G[1][k]; gz += w * F.G[2][k];
  }
  if (sum < 0.5) return false;
  _s.R = R / sum; _s.F = Fl / sum; _s.W = W / sum; _s.gx = gx / sum; _s.gy = gy / sum; _s.gz = gz / sum;
  return true;
}

// moves of the vertices of one mesh: dS at -100, dG at +100 (null: the chest does not reach it)
function bustRec(mesh, P, F) {
  const c = cylOf(mesh, P), p = mesh.userData.bustGeo?.pos0 || mesh.geometry.attributes.position.array, n = p.length / 3;
  const { H } = P, idx = [], dS = [], dG = [], inS = 0.03 * H, inG = 0.3 * H, eps = 2e-5 * H;
  for (let i = 0; i < n; i++) {
    const t = c.th[i];
    if (!(Math.abs(t) < TH) || !sample(P, F, t, p[i * 3 + 1])) continue;
    const f = 1 - sstep(0.25, 0.75, c.arm[i]); // the arms and the sleeves stay
    if (f <= 0) continue;
    const r = c.r[i], y = p[i * 3 + 1];
    // smaller: on or over the envelope, the whole move; under it, squeezed down to a depth
    // that does not move (the layers keep their order, the folds stay behind the surface)
    let s = 0;
    if (_s.W > 0) {
      const R = envAt(P, F, t, y) || _s.R, D = _s.W * (_s.F - R), a = Math.min(R, R + D) - inS;
      s = D * f * Math.min(1, Math.max(0, (r - a) / (R - a)));
    }
    const g = f * Math.min(1, Math.max(0, (r - _s.R + inG) / inG));
    const gx = _s.gx * g, gy = _s.gy * g, gz = _s.gz * g;
    if (Math.abs(s) < eps && Math.abs(gx) + Math.abs(gy) + Math.abs(gz) < eps) continue;
    idx.push(i);
    dS.push(s * Math.sin(t), 0, -s * Math.cos(t));
    dG.push(gx, gy, gz);
  }
  return idx.length ? { idx: Int32Array.from(idx), dS: Float32Array.from(dS), dG: Float32Array.from(dG), nidx: null, nS: null, nG: null } : null;
}

// Normals at -100 and +100. The smooth normal of each vertex (faces around it, vertices at the
// same place welded across the meshes, so seams stay closed) is computed before and after the
// move; the vertex's own normal is turned by the same rotation, which keeps the hard edges and
// the hand-made normals of the model.
function bustNormals(P, recs) {
  const slots = new Map(), q = 4000 / P.H, list = [];
  for (const [mesh, rec] of recs) {
    const g = mesh.geometry, p0 = mesh.userData.bustGeo?.pos0 || g.attributes.position.array;
    const n0 = mesh.userData.bustGeo ? mesh.userData.bustGeo.nrm0 : g.attributes.normal?.array;
    if (!n0) continue;
    const n = p0.length / 3, slot = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      const key = `${Math.round(p0[i * 3] * q)},${Math.round(p0[i * 3 + 1] * q)},${Math.round(p0[i * 3 + 2] * q)},${Math.round(n0[i * 3] * 3)},${Math.round(n0[i * 3 + 1] * 3)},${Math.round(n0[i * 3 + 2] * 3)}`;
      let s = slots.get(key);
      if (s === undefined) { s = slots.size; slots.set(key, s); }
      slot[i] = s;
    }
    const pS = p0.slice(), pG = p0.slice();
    for (let j = 0; j < rec.idx.length; j++) for (let c = 0; c < 3; c++) { pS[rec.idx[j] * 3 + c] += rec.dS[j * 3 + c]; pG[rec.idx[j] * 3 + c] += rec.dG[j * 3 + c]; }
    list.push({ mesh, rec, p: [p0, pS, pG], n0, slot });
  }
  const acc = [0, 1, 2].map(() => new Float32Array(slots.size * 3));
  for (const { mesh, p, slot } of list) {
    const ix = mesh.geometry.index?.array, nt = Math.floor((ix ? ix.length : p[0].length / 3) / 3);
    for (let f = 0; f < nt; f++) {
      const a = ix ? ix[f * 3] : f * 3, b = ix ? ix[f * 3 + 1] : f * 3 + 1, d = ix ? ix[f * 3 + 2] : f * 3 + 2;
      for (let s = 0; s < 3; s++) {
        const v = p[s], A = acc[s];
        const ux = v[b * 3] - v[a * 3], uy = v[b * 3 + 1] - v[a * 3 + 1], uz = v[b * 3 + 2] - v[a * 3 + 2];
        const wx = v[d * 3] - v[a * 3], wy = v[d * 3 + 1] - v[a * 3 + 1], wz = v[d * 3 + 2] - v[a * 3 + 2];
        const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
        for (const k of [slot[a] * 3, slot[b] * 3, slot[d] * 3]) { A[k] += nx; A[k + 1] += ny; A[k + 2] += nz; }
      }
    }
  }
  const N0 = new THREE.Vector3(), N1 = new THREE.Vector3(), v = new THREE.Vector3(), rot = new THREE.Quaternion();
  for (const { rec, n0, slot } of list) {
    const nidx = [], nS = [], nG = [];
    let flatW = null;
    for (let j = 0; j < rec.idx.length; j++) {
      const d = Math.hypot(rec.dS[j * 3], rec.dS[j * 3 + 2]);
      if (d > 0.01 * P.H) (flatW ||= new Float32Array(slot.length))[rec.idx[j]] = sstep(0.01 * P.H, 0.05 * P.H, d);
    }
    for (let i = 0; i < slot.length; i++) {
      const k = slot[i] * 3;
      N0.set(acc[0][k], acc[0][k + 1], acc[0][k + 2]);
      if (N0.lengthSq() < 1e-20) continue;
      N0.normalize();
      const out = [null, null], flat = flatW ? flatW[i] : 0;
      for (let s = 1; s < 3; s++) {
        N1.set(acc[s][k], acc[s][k + 1], acc[s][k + 2]);
        if (N1.lengthSq() < 1e-20 || (N1.normalize().dot(N0) > 0.99995 && !(s === 1 && flat))) continue;
        v.set(n0[i * 3], n0[i * 3 + 1], n0[i * 3 + 2]);
        const sign = v.dot(N0) < 0 ? -1 : 1;
        v.applyQuaternion(rot.setFromUnitVectors(N0, N1));
        // where the chest was flattened, what the model's normal added to the smooth one
        // described the breast: the smooth normal of the flat chest takes over
        if (s === 1 && flat) v.lerp(N1.multiplyScalar(sign), flat).normalize();
        out[s - 1] = [v.x, v.y, v.z];
      }
      if (!out[0] && !out[1]) continue;
      const same = [n0[i * 3], n0[i * 3 + 1], n0[i * 3 + 2]];
      nidx.push(i); nS.push(...(out[0] || same)); nG.push(...(out[1] || same));
    }
    rec.nidx = Int32Array.from(nidx); rec.nS = Float32Array.from(nS); rec.nG = Float32Array.from(nG);
  }
}

// the chest fields of the outfit worn now (kept until a piece is put on, taken off or hidden)
function bustField(rig, pieces) {
  const P = rig.bust;
  let key = '';
  for (const [m, own] of pieces) if (own && m.isSkinnedMesh) key += m.uuid + (m.visible ? '+' : '-');
  if (rig.field?.key === key) return rig.field;
  const env = envelope(P, pieces);
  const F = { key, ...env, ...flatField(P, env.R), G: null, recs: new Map() };
  (P.masc ? growMasc : growField)(P, F);
  if (P.masc) {
    const todo = pieces.filter(([m, own]) => own && m.isSkinnedMesh && !m.userData.mascSub).map(([m]) => m);
    todo.forEach((m) => { m.userData.mascSub = true; });
    for (const m of mascSubdivideAll(todo, P, F.masc)) CYL.delete(m);
  }
  for (const [m, own] of pieces) {
    if (!own || !m.isSkinnedMesh || F.recs.has(m)) continue;
    const rec = bustRec(m, P, F);
    if (rec) F.recs.set(m, rec);
  }
  bustNormals(P, F.recs);
  return (rig.field = F);
}

// one mesh at the bust amount k (-1 … 1): bind pose + k times its move, normals blended
function bustMesh(mesh, rec, k) {
  let bg = mesh.userData.bustGeo;
  if (!bg) {
    if (!rec || !k) return;
    // own copy: the source geometry is shared with the glb cache and the thumbnails
    mesh.geometry = mesh.geometry.clone();
    const g = mesh.geometry;
    bg = mesh.userData.bustGeo = { pos0: g.attributes.position.array.slice(), nrm0: g.attributes.normal?.array.slice() || null, moved: false };
  }
  const on = !!(rec && k);
  if (!on && !bg.moved) return;
  const g = mesh.geometry, pos = g.attributes.position, nrm = g.attributes.normal;
  const p0 = bg.pos0, n0 = bg.nrm0, p = pos.array;
  if (bg.moved) { p.set(p0); if (nrm && n0) nrm.array.set(n0); }
  bg.moved = on;
  if (on) {
    const t = Math.abs(k), d = k < 0 ? rec.dS : rec.dG, idx = rec.idx;
    for (let j = 0; j < idx.length; j++) {
      const i = idx[j] * 3;
      p[i] = p0[i] + t * d[j * 3]; p[i + 1] = p0[i + 1] + t * d[j * 3 + 1]; p[i + 2] = p0[i + 2] + t * d[j * 3 + 2];
    }
    const e = k < 0 ? rec.nS : rec.nG;
    if (nrm && n0 && rec.nidx && e) {
      const a = nrm.array, ni = rec.nidx;
      for (let j = 0; j < ni.length; j++) {
        const i = ni[j] * 3;
        const x = n0[i] + t * (e[j * 3] - n0[i]), y = n0[i + 1] + t * (e[j * 3 + 1] - n0[i + 1]), z = n0[i + 2] + t * (e[j * 3 + 2] - n0[i + 2]);
        const l = Math.hypot(x, y, z) || 1;
        a[i] = x / l; a[i + 1] = y / l; a[i + 2] = z / l;
      }
    }
  }
  pos.needsUpdate = true;
  if (nrm) nrm.needsUpdate = true;
  g.computeBoundingSphere();
  g.computeBoundingBox();
}

// the biped bone whose deformation a bone follows: itself, or its nearest biped ancestor
// (helpers named after the thigh hang from the pelvis but skin the thigh)
function keyOf(b) {
  if (b.userData.bodyKey !== undefined) return b.userData.bodyKey;
  let k = null;
  const m = /^([LR])_Thigh/.exec(b.name);
  if (m) k = `Bip01_${m[1]}_Thigh`;
  else for (let o = b; o; o = o.parent) if (o.name in RIG) { k = o.name; break; }
  b.userData.bodyKey = k;
  return k;
}

// skinned pieces: [mesh, ownBody] (ownBody: made for this character, so in its bind space)
// rig: from makeRig; bones: name -> bone of the character; root: the character root
export function applyBody(rig, pieces, bones, root) {
  if (!rig) return;
  const Dw = new Map(), lengths = new Map(), grow = new Map();
  // D of each deformed bone, in its own frame: things hung on a bone (bracelets) follow it
  rig.D = new Map();
  for (const [name, k] of Object.entries(RIG)) {
    if (!rig.B.has(name)) continue;
    const l = 1 + (k.h || 0) * body.height;
    // heavier: the same added girth on everyone (more of its own on a thin bone);
    // thinner: more taken off a thick bone than a thin one
    const gr = rig.girth.get(name) ?? 1;
    const r = 1 + (k.w || 0) * (body.weight > 0 ? body.weight * Math.min(1.8, 1 / gr)
      : body.weight * 0.55 * Math.min(1.5, Math.max(0.7, gr)));
    if (r > 1 && rig.outer?.has(name)) grow.set(name, r - 1);
    if (l === 1 && r === 1) continue;
    // D = r I + (l - r) a aT, in the bone's frame
    const a = rig.axis.get(name), t = l - r;
    const D = new THREE.Matrix4().set(
      r + t * a.x * a.x, t * a.x * a.y, t * a.x * a.z, 0,
      t * a.y * a.x, r + t * a.y * a.y, t * a.y * a.z, 0,
      t * a.z * a.x, t * a.z * a.y, r + t * a.z * a.z, 0,
      0, 0, 0, 1);
    rig.D.set(name, D);
    Dw.set(name, rig.B.get(name).clone().multiply(D).multiply(rig.Binv.get(name)));
    if (l !== 1) lengths.set(name, l);
  }
  const kb = rig.bust ? Math.min(1, Math.max(-1, +body.bust || 0)) : 0;
  const field = kb ? bustField(rig, pieces) : null;
  const skeletons = new Set();
  for (const [mesh, own] of pieces) {
    if (!mesh.isSkinnedMesh) continue;
    skeletons.add(mesh.skeleton);
    bustMesh(mesh, (own && field?.recs.get(mesh)) || null, kb);
  }
  if (rig.masc) jiggleSetup(rig, pieces, field, kb, bones);
  for (const sk of skeletons) {
    if (!sk._inv0) sk._inv0 = sk.boneInverses;
    sk.boneInverses = sk._inv0.map((m, i) => {
      const key = keyOf(sk.bones[i]);
      const d = key && Dw.get(key);
      return d ? m.clone().multiply(d) : m.clone();
    });
  }
  // stretched bones push their children along their axis (see bodyStretch)
  bodyRestore(rig);
  rig.fit = fitSetup(rig, bones, grow);
  rig.stretch = [];
  for (const [name, l] of lengths) {
    const bone = bones.get(name);
    if (!bone) continue;
    for (const c of bone.children) rig.stretch.push({ obj: c, a: rig.axis.get(name), l, before: new THREE.Vector3(), after: null });
  }
  bodyStretch(rig);
  // feet back on the ground
  const legs = ['Thigh', 'Calf'].reduce((s, p) => s + ((lengths.get(`Bip01_L_${p}`) || 1) - 1) * (rig.len.get(`Bip01_L_${p}`) || 0), 0);
  root.position.y = legs;
}

// each frame: bodyRestore before the animation mixer, bodyStretch after it.
// Restore only puts back what stretch wrote and nobody changed since (a still pose is not
// animated, so it would otherwise stretch again every frame).
export function bodyRestore(rig) {
  const f = rig?.fit;
  if (f) {
    for (let i = f.saved.length - 1; i >= 0; i--) {
      const s = f.saved[i];
      if (s.obj.quaternion.equals(s.after)) s.obj.quaternion.copy(s.before);
    }
    f.saved.length = 0;
  }
  for (const s of rig?.stretch || []) if (s.after && s.obj.position.equals(s.after)) s.obj.position.copy(s.before);
}
export function bodyStretch(rig) {
  for (const s of rig?.stretch || []) {
    const p = s.obj.position;
    s.before.copy(p);
    p.addScaledVector(s.a, p.dot(s.a) * (s.l - 1));
    (s.after ||= new THREE.Vector3()).copy(p);
  }
  bodyFit(rig);
}

// ---------- pose fit (build) ----------
// The animations were made for the character's own build: a heavier one gets thicker arms, torso
// and legs (applyBody), and an arm that hung along the body, a hand on the hip or two thighs
// side by side now cross each other's skin. After the animation (and the stretch), each limb is
// turned a little away from what it now runs into, at its own joint:
//  - the upper arm away from the torso, the forearm (with the hand) away from the torso and the legs;
//  - the two thighs apart, then the two calves.
// Every bone is a capsule: its axis (bone to child) and the reach of its skin around it, by
// direction and along it (rig.outer, measured on the character). The build makes it wider by
// G (a fraction of that reach). Where two capsules touched or crossed in the animation, they are
// pushed apart by all that the build added on the two facing sides; with a gap, by what the gap
// does not already take; nothing moves where the limb was clear, nor for a thinner build.
const FIT_MAX = 0.4; // largest turn of one bone, radians
const FIT_BONES = ['Pelvis', 'Spine', 'Spine1', 'Spine2', 'Neck',
  ...['L', 'R'].flatMap((S) => ['Clavicle', 'UpperArm', 'Forearm', 'Hand', 'Thigh', 'Calf', 'Foot'].map((b) => `${S}_${b}`))];
function fitSetup(rig, bones, grow) {
  if (!(body.weight > 0) || !grow.size || !rig.outer) return null;
  const map = new Map();
  for (const b of FIT_BONES) { const o = bones.get('Bip01_' + b); if (o) map.set(b, o); }
  if (!map.has('Pelvis') || !map.has('Spine')) return null;
  const at = (n) => (rig.B.has('Bip01_' + n) ? new THREE.Vector3().setFromMatrixPosition(rig.B.get('Bip01_' + n)) : null);
  // the clavicle is never stretched nor animated in length: its length on screen over its length in
  // bind space gives the scale of the character on screen (world actors can be scaled)
  const c0 = at('L_Clavicle'), c1 = at('L_UpperArm');
  const ref = c0 && c1 && map.has('L_Clavicle') && map.has('L_UpperArm') ? c0.distanceTo(c1) : 0;
  const R = new Map(), G = new Map(), basis = new Map();
  for (const [name, o] of rig.outer) {
    const k = name.replace(/^Bip01_/, '');
    R.set(k, o); G.set(k, grow.get(name) || 0); basis.set(k, rig.basis.get(name));
  }
  return { bones: map, R, G, basis, ref, saved: [] };
}
// the fit of a copy of the character (world actors): same sizes, its own bones
export function bodyFitClone(fit, pairs) {
  if (!fit) return null;
  const bones = new Map();
  for (const [k, b] of fit.bones) if (pairs.has(b)) bones.set(k, pairs.get(b));
  return { ...fit, bones, saved: [] };
}

// closest points of the segments p1-q1 and p2-q2 (c1, c2); returns the parameter on the first,
// _segT gets the one on the second
const _d1 = new THREE.Vector3(), _d2 = new THREE.Vector3(), _r = new THREE.Vector3();
const clamp01 = (x) => Math.min(1, Math.max(0, x));
let _segT = 0;
function segSeg(p1, q1, p2, q2, c1, c2) {
  _d1.subVectors(q1, p1); _d2.subVectors(q2, p2); _r.subVectors(p1, p2);
  const a = _d1.dot(_d1), e = _d2.dot(_d2), f = _d2.dot(_r), E = 1e-12;
  let s = 0, t = 0;
  if (a <= E && e <= E) { s = 0; t = 0; } else if (a <= E) { t = clamp01(f / e); } else {
    const c = _d1.dot(_r);
    if (e <= E) { s = clamp01(-c / a); } else {
      const b = _d1.dot(_d2), den = a * e - b * b;
      s = den > E ? clamp01((b * f - c * e) / den) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = clamp01(-c / a); } else if (t > 1) { t = 1; s = clamp01((b - c) / a); }
    }
  }
  c1.copy(p1).addScaledVector(_d1, s); c2.copy(p2).addScaledVector(_d2, t);
  _segT = t;
  return s;
}
// how far two capsules are pushed apart: g = gap between their skins in the animation (< 0:
// crossing), D = what the build added on the two facing sides. All of D when they touched or
// crossed; with a gap, a little more than D - g, down to nothing at 2 D. d + push keeps growing
// with d (slope of push >= -1): nothing jumps or turns back.
// Far inside each other (more than a fifth of the thinner one, r): not two limbs that cross but
// two parts that join (the arm at the armpit, the thighs at the crotch), which the capsules only
// round off; the push fades out there.
function fitPush(g, D, r) {
  if (!(D > 0) || g >= 2 * D) return 0;
  if (g <= 0) return D * sstep(-0.6 * r, -0.2 * r, g);
  return (2 * D - g) * (2 * D - g) / (4 * D);
}

const _x = new THREE.Vector3(), _c = new THREE.Vector3(), _n = new THREE.Vector3(), _v = new THREE.Vector3(),
  _w = new THREE.Vector3(), _om = new THREE.Vector3(), _l = new THREE.Vector3(),
  _qa = new THREE.Quaternion(), _qp = new THREE.Quaternion(), _qw = new THREE.Quaternion();
// turn a bone by the rotation vector om (world space, radians), its children with it
function fitTurn(f, bone, om, track) {
  const ang = om.length();
  if (ang < 1e-5) return;
  _qa.setFromAxisAngle(_v.copy(om).divideScalar(ang), Math.min(FIT_MAX, ang));
  // a world turn q of a bone: local' = P^-1 q P local (P: world rotation of the parent)
  if (bone.parent) bone.parent.getWorldQuaternion(_qp); else _qp.identity();
  const before = track ? bone.quaternion.clone() : null;
  bone.quaternion.premultiply(_qp).premultiply(_qa).premultiply(_qp.invert()).normalize();
  if (track) f.saved.push({ obj: bone, before, after: bone.quaternion.clone() });
  bone.updateMatrixWorld(true);
}
// rotation vector that moves the point x (turning around the joint j) by the push p
function fitOmega(j, x, p, out) {
  _v.subVectors(x, j);
  const l2 = _v.lengthSq();
  if (l2 < 1e-12) return out.set(0, 0, 0);
  return out.crossVectors(_v, p).divideScalar(l2);
}

// each frame, after the animation and the stretch (track: false for a one-off pose, as the export)
export function bodyFit(rig, track = true) {
  const f = rig?.fit;
  if (!f) return;
  const B = f.bones, pos = new Map();
  B.get('Pelvis').updateWorldMatrix(true, true);
  const P = (k) => {
    let v = pos.get(k);
    if (!v) { const b = B.get(k); if (!b) return null; v = new THREE.Vector3().setFromMatrixPosition(b.matrixWorld); pos.set(k, v); }
    return v;
  };
  const fresh = (...ks) => ks.forEach((k) => pos.delete(k));
  let sc = 1;
  if (f.ref > 0) { const a = P('L_Clavicle'), b = P('L_UpperArm'); if (a && b) sc = a.distanceTo(b) / f.ref || 1; }
  // reach of the skin of capsule k toward the world direction n, at t along it (before the build)
  const R = (k, n, t) => {
    const r = f.R.get(k), bs = f.basis.get(k), b = B.get(k);
    if (!r || !bs || !b) return 0;
    _l.copy(n).applyQuaternion(b.getWorldQuaternion(_qw).invert());
    const x = ((Math.atan2(_l.dot(bs.w), _l.dot(bs.u)) / (2 * Math.PI) + 1) % 1) * FIT_NB;
    const i = Math.floor(x) % FIT_NB, i2 = (i + 1) % FIT_NB, u = x - Math.floor(x);
    const y = Math.min(FIT_NR - 1, Math.max(0, clamp01(t) * FIT_NR - 0.5)), j = Math.min(FIT_NR - 2, Math.floor(y)), v = y - j;
    const row = (jj) => r[jj * FIT_NB + i] * (1 - u) + r[jj * FIT_NB + i2] * u;
    return (FIT_NR > 1 ? row(j) * (1 - v) + row(j + 1) * v : row(0)) * sc;
  };
  const G = (k) => f.G.get(k) || 0;
  const cap = (a, b, k) => (a && b ? { a, b, k } : null);

  // obstacles: the torso (the hips from between the thighs to the spine, then the spine) ...
  const torso = () => {
    const lt = P('L_Thigh'), rt = P('R_Thigh');
    const hip = lt && rt ? lt.clone().add(rt).multiplyScalar(0.5) : P('Pelvis');
    return [cap(hip, P('Spine'), 'Pelvis'), cap(P('Spine'), P('Spine1'), 'Spine'),
      cap(P('Spine1'), P('Spine2'), 'Spine1'), cap(P('Spine2'), P('Neck'), 'Spine2')].filter(Boolean);
  };
  // ... and the legs, for the hands
  const legs = () => ['L', 'R'].flatMap((S) => [cap(P(`${S}_Thigh`), P(`${S}_Calf`), `${S}_Thigh`),
    cap(P(`${S}_Calf`), P(`${S}_Foot`), `${S}_Calf`)]).filter(Boolean);
  // the part t0 … t1 of a limb bone (a-b, capsule key), turned at a away from the obstacles
  const away = (bone, a, b, t0, t1, key, obs) => {
    const p = a.clone().lerp(b, t0), q = a.clone().lerp(b, t1);
    let max = 0;
    _om.set(0, 0, 0);
    for (const o of obs) {
      const s = segSeg(p, q, o.a, o.b, _x, _c), to = _segT;
      _n.subVectors(_x, _c);
      const d = _n.length();
      if (d < 1e-6) continue;
      _n.divideScalar(d);
      const ro = R(o.k, _n, to), rl = R(key, _w.copy(_n).negate(), t0 + s * (t1 - t0));
      const push = fitPush(d - ro - rl, ro * G(o.k) + rl * G(key), Math.min(ro, rl));
      if (push <= 0) continue;
      fitOmega(a, _x, _n.multiplyScalar(push), _w);
      _om.add(_w);
      max = Math.max(max, _w.length());
    }
    // two obstacles on the same side (two pieces of the spine) do not add up
    const l = _om.length();
    if (l > max && l > 0) _om.multiplyScalar(max / l);
    fitTurn(f, bone, _om, track);
  };

  for (const S of ['L', 'R']) {
    const ua = B.get(`${S}_UpperArm`), fa = B.get(`${S}_Forearm`);
    if (!ua || !fa) continue;
    // upper arm: not its top half, always against the shoulder
    const s0 = P(`${S}_UpperArm`), e0 = P(`${S}_Forearm`);
    if (s0 && e0) away(ua, s0, e0, 0.45, 1, `${S}_UpperArm`, torso());
    fresh(`${S}_Forearm`, `${S}_Hand`);
    // forearm, and the hand past its end
    const e1 = P(`${S}_Forearm`), h1 = P(`${S}_Hand`);
    if (e1 && h1) away(fa, e1, h1, 0, 1.3, `${S}_Forearm`, [...torso(), ...legs()]);
    fresh(`${S}_Hand`);
  }

  // the legs apart from each other, half each: thighs (not their top, against the hips), then calves
  const pair = (top, bot, from) => {
    const L = B.get(`L_${top}`), Rb = B.get(`R_${top}`);
    const la = P(`L_${top}`), lb = P(`L_${bot}`), ra = P(`R_${top}`), rb = P(`R_${bot}`);
    if (!L || !Rb || !la || !lb || !ra || !rb) return;
    const s = segSeg(la.clone().lerp(lb, from), lb, ra.clone().lerp(rb, from), rb, _x, _c), t = _segT;
    _n.subVectors(_x, _c);
    const d = _n.length();
    if (d < 1e-6) return;
    _n.divideScalar(d);
    const rr = R(`R_${top}`, _n, from + t * (1 - from)), rl = R(`L_${top}`, _w.copy(_n).negate(), from + s * (1 - from));
    const push = fitPush(d - rl - rr, rl * G(`L_${top}`) + rr * G(`R_${top}`), Math.min(rl, rr)) / 2;
    if (push <= 0) return;
    const xl = _x.clone(), xr = _c.clone(), nl = _n.clone().multiplyScalar(push), nr = nl.clone().negate();
    fitTurn(f, L, fitOmega(la, xl, nl, new THREE.Vector3()), track);
    fitTurn(f, Rb, fitOmega(ra, xr, nr, new THREE.Vector3()), track);
  };
  pair('Thigh', 'Calf', 0.45);
  fresh('L_Calf', 'R_Calf', 'L_Foot', 'R_Foot');
  pair('Calf', 'Foot', 0);
}
// ---------- jiggle (male breasts) ----------
// The women's breasts have bones of their own, moved by the game's animations. The breasts grown
// on a male chest get a light spring instead: a point per breast follows the chest (Bip01_Spine2)
// with some lag and bounce, and its offset is added to the breast in bind space through 6 morph
// targets (x, y, z of each side), weighted by how much each vertex was pushed out. The skinning
// then carries it with the chest like the rest of the breast.
const JIG = { f: 4.2, zeta: 0.28, max: 0.045 }; // frequency (Hz), damping ratio, longest offset (× chest height)
function jiggleSetup(rig, pieces, field, k, bones) {
  const P = rig.bust, spine = bones.get('Bip01_Spine2');
  const on = !!(field?.masc && k > 0 && spine && rig.B.has('Bip01_Spine2'));
  const meshes = [];
  for (const [mesh, own] of pieces) {
    const rec = on && own && mesh.isSkinnedMesh ? field.recs.get(mesh) : null;
    if (rec) {
      if (mesh.userData.jigRec !== rec) jiggleMorphs(mesh, rec, P, field.masc);
      meshes.push(mesh);
    } else if (mesh.morphTargetInfluences && mesh.userData.jigRec) mesh.morphTargetInfluences.fill(0);
  }
  if (!on || !meshes.length) { rig.jig = null; return; }
  const m = field.masc, old = rig.jig;
  rig.jig = {
    k, meshes, spine, Binv: rig.Binv.get('Bip01_Spine2'),
    sides: [-1, 1].map((sx, i) => ({
      p: new THREE.Vector3(P.ox + sx * m.bx, m.by, P.az - k * m.A), // the breast, in bind space
      x: old?.sides[i].x.clone() || new THREE.Vector3(), v: old?.sides[i].v.clone() || new THREE.Vector3(),
      prev: old?.sides[i].prev?.clone() || null, ready: !!old?.sides[i].prev,
    })),
    lim: JIG.max * P.H * k,
  };
}
// morph targets of one mesh: the unit offset of each side along x, y, z, times the vertex's weight
function jiggleMorphs(mesh, rec, P, m) {
  const g = mesh.geometry, n = g.attributes.position.count, p0 = mesh.userData.bustGeo?.pos0 || g.attributes.position.array;
  const T = [0, 1, 2, 3, 4, 5].map(() => new Float32Array(n * 3));
  for (let j = 0; j < rec.idx.length; j++) {
    const i = rec.idx[j], d = Math.hypot(rec.dG[j * 3], rec.dG[j * 3 + 1], rec.dG[j * 3 + 2]) / m.A;
    if (d < 0.02) continue;
    const w = Math.pow(Math.min(1, d), 1.3), side = p0[i * 3] < P.ox ? 0 : 3;
    for (let c = 0; c < 3; c++) T[side + c][i * 3 + c] = w;
  }
  g.morphAttributes.position = T.map((a) => new THREE.BufferAttribute(a, 3));
  g.morphTargetsRelative = true;
  g.dispose(); // the renderer keeps the morph texture of a geometry: built again with these
  mesh.updateMorphTargets();
  mesh.userData.jigRec = rec;
}
// each frame, after bodyStretch (dt: seconds since the last frame; 0 = a still pose)
const _a = new THREE.Vector3(), _d = new THREE.Vector3(), _M = new THREE.Matrix4(), _Mi = new THREE.Matrix4(), _Mi3 = new THREE.Matrix3();
export function bodyJiggle(rig, dt) {
  const J = rig?.jig;
  if (!J) return;
  J.spine.updateWorldMatrix(true, false);
  _M.multiplyMatrices(J.spine.matrixWorld, J.Binv); // bind space -> world, as the chest is skinned
  _Mi3.setFromMatrix4(_Mi.copy(_M).invert());
  const w = 2 * Math.PI * JIG.f, K = w * w, C = 2 * JIG.zeta * w;
  const h = Math.min(dt, 0.25), steps = Math.max(1, Math.ceil(h / (1 / 120)));
  const out = [];
  for (const s of J.sides) {
    _a.copy(s.p).applyMatrix4(_M);
    if (!s.ready) { s.x.copy(_a); s.v.set(0, 0, 0); (s.prev ||= new THREE.Vector3()).copy(_a); s.ready = true; }
    // the chest goes from where it was to where it is over the substeps (at a low frame rate
    // a jump of the whole frame at once would throw the breasts to their limit every time)
    for (let q = 0; q < steps && dt > 0; q++) {
      const e = h / steps;
      _d.lerpVectors(s.prev, _a, (q + 1) / steps).sub(s.x).negate();
      s.v.addScaledVector(_d, -K * e).multiplyScalar(Math.max(0, 1 - C * e));
      s.x.addScaledVector(s.v, e);
    }
    s.prev.copy(_a);
    // the offset, in bind space; a jump (a cut, a new animation) is not followed
    _d.subVectors(s.x, _a).applyMatrix3(_Mi3);
    const l = _d.length();
    // softly held under the limit; a teleport (a cut, a new character pose) is dropped
    if (l > 20 * J.lim) { s.x.copy(_a); s.v.set(0, 0, 0); _d.set(0, 0, 0); } else if (l > 1e-9) _d.multiplyScalar(J.lim * Math.tanh(l / J.lim) / l);
    out.push(_d.x, _d.y, _d.z);
  }
  let moved = false;
  for (const m of J.meshes) {
    const f = m.morphTargetInfluences;
    if (!f) continue;
    for (let c = 0; c < 6; c++) { if (Math.abs(f[c] - out[c]) > 1e-6) moved = true; f[c] = out[c]; }
  }
  return moved; // something to draw again
}

// after a geometry is given back: drop the bust copy
export function disposeBody(mesh) {
  if (mesh.userData.bustGeo) mesh.geometry.dispose();
}
