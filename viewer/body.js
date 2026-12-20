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
// characters with no bust slider: Nuri, Nuri R, Kaz, and Azer (the front of his torso is his belly,
// which Corpulence already shapes). Max keeps it: flat already, it only grows.
const NO_BUST = new Set(['male', 'mm_nuri', 'h_kaz', 'a_azer']);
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
  const rig = { B: new Map(), Binv: new Map(), axis: new Map(), len: new Map(), girth: new Map(), bust: null, field: null, stretch: [], noBust: NO_BUST.has(folder) };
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
// per character: where the chest ends, in chest heights over (up) and under (dn) the breasts
const BUST_TUNE = {};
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
  const tune = { ...BUST, ...BUST_TUNE[folder] };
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
    H, cx, cy, az, tune,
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
  growField(P, F);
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
  const Dw = new Map(), lengths = new Map();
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
  for (const s of rig?.stretch || []) if (s.after && s.obj.position.equals(s.after)) s.obj.position.copy(s.before);
}
export function bodyStretch(rig) {
  for (const s of rig?.stretch || []) {
    const p = s.obj.position;
    s.before.copy(p);
    p.addScaledVector(s.a, p.dot(s.a) * (s.l - 1));
    (s.after ||= new THREE.Vector3()).copy(p);
  }
}
// after a geometry is given back: drop the bust copy
export function disposeBody(mesh) {
  if (mesh.userData.bustGeo) mesh.geometry.dispose();
}
