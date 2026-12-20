// PangYa .pet/.mpet/.bpet -> .glb and .apet -> .anim.glb (port of tools/pet2glb.py and tools/apet2glb.py).
// PangYa space is mirrored on X compared to glTF: X is negated and triangle winding flipped.
(function (PG) {
  'use strict';

  class Reader {
    constructor(b) { this.b = b; this.dv = new DataView(b.buffer, b.byteOffset, b.byteLength); this.p = 0; }
    get left() { return this.b.length - this.p; }
    bytes(n) { const s = this.b.subarray(this.p, this.p + n); this.p += n; return s; }
    u8() { return this.b[this.p++]; }
    i8() { return this.dv.getInt8(this.p++); }
    u16() { const v = this.dv.getUint16(this.p, true); this.p += 2; return v; }
    i16() { const v = this.dv.getInt16(this.p, true); this.p += 2; return v; }
    u32() { const v = this.dv.getUint32(this.p, true); this.p += 4; return v; }
    f32() { const v = this.dv.getFloat32(this.p, true); this.p += 4; return v; }
    f(n) { const a = new Array(n); for (let i = 0; i < n; i++) a[i] = this.f32(); return a; }
    cstr() { const s = this.p; while (this.p < this.b.length && this.b[this.p] !== 0) this.p++; const r = this.b.subarray(s, this.p); if (this.p < this.b.length) this.p++; return r; }
    boneId() { const b = this.u8(); if (b === 0xFF) return -1; if (b === 0xFE) { const v = this.i16(); return v; } return b; }
  }

  const decoders = ['euc-kr', 'shift_jis'].map((e) => new TextDecoder(e, { fatal: true }));
  function dec(b) {
    for (const d of decoders) { try { return d.decode(b); } catch (e) { /* next */ } }
    return PG.latin1(b);
  }
  const cut0 = (b) => { const z = b.indexOf(0); return z >= 0 ? b.subarray(0, z) : b; };

  function* blocks(data) {
    const r = new Reader(data);
    while (r.left >= 8) {
      const id = PG.latin1(r.bytes(4)), size = r.u32();
      yield [id, new Reader(r.bytes(size))];
    }
  }

  // ---------- .pet / .mpet / .bpet ----------
  function parsePet(data, ext) {
    const isM = ext === 'mpet';
    let ver = 0x100;
    const model = { textures: [], bones: [], mesh: null };
    for (const [id, r] of blocks(data)) {
      if (id === 'VERS') { const minor = r.u8(), major = r.u8(); ver = major * 256 + minor; }
      else if (id === 'TEXT') {
        for (let n = r.u32(); n--;) { model.textures.push(dec(cut0(r.bytes(32)))); r.bytes(12); }
      } else if (id === 'BONE') {
        let n = r.u8(); if (n === 0) n = r.u16();
        for (let i = 0; i < n; i++) {
          const name = dec(r.cstr()), parent = r.boneId(), m = r.f(12);
          if (ver >= 0x103) r.f32();
          model.bones.push({ name, parent, m });
        }
      } else if (id === 'MESH') model.mesh = parseMesh(r, isM, ver);
    }
    return model;
  }

  function parseMesh(r, isM, ver) {
    if (isM) for (let n = r.u8(); n--;) r.bytes(20);
    const nv = r.u32();
    const pos = new Float64Array(nv * 3), weights = new Array(nv);
    for (let i = 0; i < nv; i++) {
      pos[i * 3] = r.f32(); pos[i * 3 + 1] = r.f32(); pos[i * 3 + 2] = r.f32();
      if (isM) r.f32();
      const ws = [];
      for (let total = 0; total < 0xFF;) { const w = r.u8(); const b = r.boneId(); total += w; ws.push([b, w / 255]); }
      if (ws.length < 2) r.bytes(2);
      weights[i] = ws;
    }
    const npoly = r.u32();
    const cidx = new Int32Array(npoly * 3), uv = new Float32Array(npoly * 6);
    for (let c = 0; c < npoly * 3; c++) {
      cidx[c] = r.u32();
      r.bytes(12);
      const nuv = ver >= 0x102 ? r.u8() : 1;
      for (let k = 0; k < nuv; k++) { const u = r.f32(), v = r.f32(); if (k === 0) { uv[c * 2] = u; uv[c * 2 + 1] = v; } }
    }
    const texmap = new Int8Array(npoly);
    for (let i = 0; i < npoly; i++) texmap[i] = r.i8();
    return { nv, pos, weights, cidx, uv, texmap, npoly };
  }

  // 4x4 row-major float64 helpers
  const localMatrix = (m) => Float64Array.of(m[0], m[3], m[6], m[9], m[1], m[4], m[7], m[10], m[2], m[5], m[8], m[11], 0, 0, 0, 1);
  function mul(a, b) {
    const o = new Float64Array(16);
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
      let s = 0; for (let k = 0; k < 4; k++) s += a[i * 4 + k] * b[k * 4 + j]; o[i * 4 + j] = s;
    }
    return o;
  }
  const mirror = (m) => { const o = Float64Array.from(m); for (let k = 1; k < 4; k++) { o[k] = -o[k]; o[k * 4] = -o[k * 4]; } return o; };
  const colMajor = (m) => { const o = new Array(16); for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) o[j * 4 + i] = m[i * 4 + j]; return o; };
  function invert(m) {
    const a = m, inv = new Float64Array(16);
    inv[0] = a[5] * a[10] * a[15] - a[5] * a[11] * a[14] - a[9] * a[6] * a[15] + a[9] * a[7] * a[14] + a[13] * a[6] * a[11] - a[13] * a[7] * a[10];
    inv[4] = -a[4] * a[10] * a[15] + a[4] * a[11] * a[14] + a[8] * a[6] * a[15] - a[8] * a[7] * a[14] - a[12] * a[6] * a[11] + a[12] * a[7] * a[10];
    inv[8] = a[4] * a[9] * a[15] - a[4] * a[11] * a[13] - a[8] * a[5] * a[15] + a[8] * a[7] * a[13] + a[12] * a[5] * a[11] - a[12] * a[7] * a[9];
    inv[12] = -a[4] * a[9] * a[14] + a[4] * a[10] * a[13] + a[8] * a[5] * a[14] - a[8] * a[6] * a[13] - a[12] * a[5] * a[10] + a[12] * a[6] * a[9];
    inv[1] = -a[1] * a[10] * a[15] + a[1] * a[11] * a[14] + a[9] * a[2] * a[15] - a[9] * a[3] * a[14] - a[13] * a[2] * a[11] + a[13] * a[3] * a[10];
    inv[5] = a[0] * a[10] * a[15] - a[0] * a[11] * a[14] - a[8] * a[2] * a[15] + a[8] * a[3] * a[14] + a[12] * a[2] * a[11] - a[12] * a[3] * a[10];
    inv[9] = -a[0] * a[9] * a[15] + a[0] * a[11] * a[13] + a[8] * a[1] * a[15] - a[8] * a[3] * a[13] - a[12] * a[1] * a[11] + a[12] * a[3] * a[9];
    inv[13] = a[0] * a[9] * a[14] - a[0] * a[10] * a[13] - a[8] * a[1] * a[14] + a[8] * a[2] * a[13] + a[12] * a[1] * a[10] - a[12] * a[2] * a[9];
    inv[2] = a[1] * a[6] * a[15] - a[1] * a[7] * a[14] - a[5] * a[2] * a[15] + a[5] * a[3] * a[14] + a[13] * a[2] * a[7] - a[13] * a[3] * a[6];
    inv[6] = -a[0] * a[6] * a[15] + a[0] * a[7] * a[14] + a[4] * a[2] * a[15] - a[4] * a[3] * a[14] - a[12] * a[2] * a[7] + a[12] * a[3] * a[6];
    inv[10] = a[0] * a[5] * a[15] - a[0] * a[7] * a[13] - a[4] * a[1] * a[15] + a[4] * a[3] * a[13] + a[12] * a[1] * a[7] - a[12] * a[3] * a[5];
    inv[14] = -a[0] * a[5] * a[14] + a[0] * a[6] * a[13] + a[4] * a[1] * a[14] - a[4] * a[2] * a[13] - a[12] * a[1] * a[6] + a[12] * a[2] * a[5];
    inv[3] = -a[1] * a[6] * a[11] + a[1] * a[7] * a[10] + a[5] * a[2] * a[11] - a[5] * a[3] * a[10] - a[9] * a[2] * a[7] + a[9] * a[3] * a[6];
    inv[7] = a[0] * a[6] * a[11] - a[0] * a[7] * a[10] - a[4] * a[2] * a[11] + a[4] * a[3] * a[10] + a[8] * a[2] * a[7] - a[8] * a[3] * a[6];
    inv[11] = -a[0] * a[5] * a[11] + a[0] * a[7] * a[9] + a[4] * a[1] * a[11] - a[4] * a[3] * a[9] - a[8] * a[1] * a[7] + a[8] * a[3] * a[5];
    inv[15] = a[0] * a[5] * a[10] - a[0] * a[6] * a[9] - a[4] * a[1] * a[10] + a[4] * a[2] * a[9] + a[8] * a[1] * a[6] - a[8] * a[2] * a[5];
    const det = a[0] * inv[0] + a[1] * inv[4] + a[2] * inv[8] + a[3] * inv[12];
    if (det === 0) throw new Error('matrice osseuse singulière');
    for (let i = 0; i < 16; i++) inv[i] /= det;
    return inv;
  }

  // ---------- glb writer ----------
  const NCOMP = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
  class Glb {
    constructor(gen) {
      this.g = { asset: { version: '2.0', generator: gen }, scenes: [{ nodes: [] }], scene: 0, nodes: [], buffers: [], bufferViews: [], accessors: [] };
      this.parts = []; this.len = 0;
    }
    acc(arr, ctype, type, target, minmax) {
      if (this.len % 4) { const p = 4 - (this.len % 4); this.parts.push(new Uint8Array(p)); this.len += p; }
      const view = { buffer: 0, byteOffset: this.len, byteLength: arr.byteLength };
      if (target) view.target = target;
      this.parts.push(new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength)); this.len += arr.byteLength;
      this.g.bufferViews.push(view);
      const nc = NCOMP[type], count = arr.length / nc;
      const a = { bufferView: this.g.bufferViews.length - 1, componentType: ctype, count, type };
      if (minmax) {
        const mn = new Array(nc).fill(Infinity), mx = new Array(nc).fill(-Infinity);
        for (let i = 0; i < arr.length; i++) { const k = i % nc, v = arr[i]; if (v < mn[k]) mn[k] = v; if (v > mx[k]) mx[k] = v; }
        a.min = mn; a.max = mx;
      }
      this.g.accessors.push(a);
      return this.g.accessors.length - 1;
    }
    bytes() {
      if (this.len % 4) { const p = 4 - (this.len % 4); this.parts.push(new Uint8Array(p)); this.len += p; }
      this.g.buffers = [{ byteLength: this.len }];
      let js = new TextEncoder().encode(JSON.stringify(this.g));
      const jl = (js.length + 3) & ~3;
      const out = new Uint8Array(12 + 8 + jl + 8 + this.len);
      const dv = new DataView(out.buffer);
      dv.setUint32(0, 0x46546C67, true); dv.setUint32(4, 2, true); dv.setUint32(8, out.length, true);
      dv.setUint32(12, jl, true); dv.setUint32(16, 0x4E4F534A, true);
      out.set(js, 20); out.fill(0x20, 20 + js.length, 20 + jl);
      dv.setUint32(20 + jl, this.len, true); dv.setUint32(24 + jl, 0x004E4942, true);
      let p = 28 + jl;
      for (const part of this.parts) { out.set(part, p); p += part.length; }
      return out;
    }
  }

  // per-vertex top-4 joints, normalized (same order as the Python sort: stable, by weight desc)
  function skinWeights(mesh, nb) {
    const joints = new Uint16Array(mesh.nv * 4), wts = new Float32Array(mesh.nv * 4);
    for (let i = 0; i < mesh.nv; i++) {
      const acc = new Map();
      for (const [b, x] of mesh.weights[i]) if (b >= 0 && b < nb && x > 0) acc.set(b, (acc.get(b) || 0) + x);
      let top = [...acc.entries()].sort((p, q) => q[1] - p[1]).slice(0, 4);
      if (!top.length) top = [[0, 1]];
      const s = top.reduce((t, p) => t + p[1], 0);
      top.forEach(([b, x], k) => { joints[i * 4 + k] = b; wts[i * 4 + k] = x / s; });
    }
    return { joints, wts };
  }

  function petToGlb(data, ext, baseName) {
    const model = parsePet(data, ext);
    const bones = model.bones;
    const nb = bones.length;
    const glob = [];
    bones.forEach((b, i) => { const loc = localMatrix(b.m); glob.push(b.parent >= 0 && b.parent < glob.length ? mul(glob[b.parent], loc) : loc); });
    const G = glob.map(mirror);
    const w = new Glb('pangya-closet pet2glb');
    const g = w.g;
    const jointNodes = [];
    bones.forEach((b) => { g.nodes.push({ name: b.name, matrix: colMajor(mirror(localMatrix(b.m))) }); jointNodes.push(g.nodes.length - 1); });
    const roots = [];
    bones.forEach((b, i) => {
      if (b.parent >= 0 && b.parent < nb) (g.nodes[jointNodes[b.parent]].children ||= []).push(jointNodes[i]);
      else roots.push(jointNodes[i]);
    });
    const mesh = model.mesh;
    if (!mesh || !mesh.npoly || !nb) { g.scenes[0].nodes = roots; return { glb: w.bytes(), model }; }

    const nv = mesh.nv;
    const bind = new Float64Array(nv * 3);
    for (let i = 0; i < nv; i++) {
      const ws = mesh.weights[i];
      const b0 = ws.length && ws[0][0] >= 0 && ws[0][0] < G.length ? ws[0][0] : -1;
      const x = -mesh.pos[i * 3], y = mesh.pos[i * 3 + 1], z = mesh.pos[i * 3 + 2];
      if (b0 >= 0) {
        const M = G[b0];
        for (let r = 0; r < 3; r++) bind[i * 3 + r] = M[r * 4] * x + M[r * 4 + 1] * y + M[r * 4 + 2] * z + M[r * 4 + 3];
      } else { bind[i * 3] = x; bind[i * 3 + 1] = y; bind[i * 3 + 2] = z; }
    }
    const { joints, wts } = skinWeights(mesh, nb);

    const nc = mesh.npoly * 3;
    const vidx = new Int32Array(nc);
    for (let c = 0; c < nc; c++) vidx[c] = Math.min(Math.max(mesh.cidx[c], 0), nv - 1);
    const P = new Float32Array(nc * 3), J = new Uint16Array(nc * 4), W = new Float32Array(nc * 4);
    for (let c = 0; c < nc; c++) {
      const v = vidx[c];
      P[c * 3] = bind[v * 3]; P[c * 3 + 1] = bind[v * 3 + 1]; P[c * 3 + 2] = bind[v * 3 + 2];
      for (let k = 0; k < 4; k++) { J[c * 4 + k] = joints[v * 4 + k]; W[c * 4 + k] = wts[v * 4 + k]; }
    }
    // triangles with flipped winding: [3j+2, 3j+1, 3j]
    const N = smoothNormals(P, mesh.npoly);

    const attrs = {
      POSITION: w.acc(P, 5126, 'VEC3', 34962, true),
      NORMAL: w.acc(N, 5126, 'VEC3', 34962),
      TEXCOORD_0: w.acc(mesh.uv, 5126, 'VEC2', 34962),
      JOINTS_0: w.acc(J, 5123, 'VEC4', 34962),
      WEIGHTS_0: w.acc(W, 5126, 'VEC4', 34962),
    };
    g.materials = [];
    const prims = [];
    const slots = [...new Set(mesh.texmap)].sort((a, b) => a - b);
    for (const t of slots) {
      const sel = [];
      for (let j = 0; j < mesh.npoly; j++) if (mesh.texmap[j] === t) sel.push(3 * j + 2, 3 * j + 1, 3 * j);
      const tex = t >= 0 && t < model.textures.length ? model.textures[t] : null;
      g.materials.push({ name: tex || 'none', pbrMetallicRoughness: { metallicFactor: 0.0, roughnessFactor: 0.9 }, doubleSided: true, extras: { texture: tex, slot: t } });
      prims.push({ attributes: attrs, indices: w.acc(Uint32Array.from(sel), 5125, 'SCALAR', 34963), material: g.materials.length - 1 });
    }
    const ibm = new Float32Array(nb * 16);
    G.forEach((m, i) => ibm.set(colMajor(invert(m)), i * 16));
    g.skins = [{ joints: jointNodes, inverseBindMatrices: w.acc(ibm, 5126, 'MAT4') }];
    g.meshes = [{ name: baseName, primitives: prims }];
    g.nodes.push({ name: baseName.replace(/\.[^.]*$/, ''), mesh: 0, skin: 0 });
    g.scenes[0].nodes = roots.concat([g.nodes.length - 1]);
    return { glb: w.bytes(), model, joints, wts };
  }

  // Area-weighted normals shared by every corner at the same (rounded) position.
  function smoothNormals(P, npoly) {
    const n = npoly * 3;
    const ids = new Int32Array(n), map = new Map();
    for (let i = 0; i < n; i++) {
      const k = Math.round(P[i * 3] * 1e4) + ',' + Math.round(P[i * 3 + 1] * 1e4) + ',' + Math.round(P[i * 3 + 2] * 1e4);
      let id = map.get(k);
      if (id === undefined) { id = map.size; map.set(k, id); }
      ids[i] = id;
    }
    const fn = new Float64Array(npoly * 3);
    for (let j = 0; j < npoly; j++) {
      const a = 3 * j + 2, b = 3 * j + 1, c = 3 * j;
      const ax = P[a * 3], ay = P[a * 3 + 1], az = P[a * 3 + 2];
      const ux = P[b * 3] - ax, uy = P[b * 3 + 1] - ay, uz = P[b * 3 + 2] - az;
      const vx = P[c * 3] - ax, vy = P[c * 3 + 1] - ay, vz = P[c * 3 + 2] - az;
      fn[j * 3] = uy * vz - uz * vy; fn[j * 3 + 1] = uz * vx - ux * vz; fn[j * 3 + 2] = ux * vy - uy * vx;
    }
    // same summation order as numpy's add.at (corner 0 of every triangle, then 1, then 2):
    // opposite faces then cancel to exactly zero, like in the Python output
    const acc = new Float64Array(map.size * 3);
    for (let k = 0; k < 3; k++) {
      for (let j = 0; j < npoly; j++) {
        const g = ids[3 * j + 2 - k] * 3;
        acc[g] += fn[j * 3]; acc[g + 1] += fn[j * 3 + 1]; acc[g + 2] += fn[j * 3 + 2];
      }
    }
    const N = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const g = ids[i] * 3;
      let x = acc[g], y = acc[g + 1], z = acc[g + 2];
      let l = Math.sqrt(x * x + y * y + z * z); if (l === 0) l = 1;
      N[i * 3] = x / l; N[i * 3 + 1] = y / l; N[i * 3 + 2] = z / l;
    }
    return N;
  }

  // ---------- .apet ----------
  const FPS = 30;
  function readFixed(r) { const n = r.u32(); return n ? cut0(r.bytes(n)) : new Uint8Array(0); }

  function parseApet(data) {
    let ver = 0x100;
    const bones = [], anims = [], motions = [];
    for (const [id, r] of blocks(data)) {
      if (id === 'VERS') { const minor = r.u8(), major = r.u8(); ver = major * 256 + minor; }
      else if (id === 'BONE') {
        let n = r.u8(); if (n === 0) n = r.u16();
        for (let i = 0; i < n; i++) bones.push({ name: dec(r.cstr()), parent: r.boneId() });
      } else if (id === 'ANIM') {
        for (;;) {
          const b = r.boneId();
          if (b === -1) break;
          const pos = []; for (let n = r.u32(); n--;) pos.push(r.f(4));
          const rot = []; for (let n = r.u32(); n--;) rot.push(r.f(5));
          const sca = []; for (let n = r.u32(); n--;) sca.push(r.f(4));
          if (ver >= 0x103) for (let n = r.u32(); n--;) r.bytes(8);
          anims.push({ b, pos, rot, sca });
        }
      } else if (id === 'MOTI') {
        for (let n = r.u32(); n--;) {
          const name = dec(readFixed(r)); const start = r.u32(), end = r.u32();
          const next = dec(readFixed(r)); readFixed(r); r.f32(); readFixed(r);
          motions.push({ name, start, end, next });
        }
      }
    }
    return { bones, anims, motions };
  }

  // the motion names of an .apet (its MOTI block only), for the manifest: which character has which clip
  function apetMotionNames(data) {
    const names = [];
    for (const [id, r] of blocks(data)) {
      if (id !== 'MOTI') continue;
      for (let n = r.u32(); n--;) { names.push(dec(readFixed(r))); r.u32(); r.u32(); readFixed(r); readFixed(r); r.f32(); readFixed(r); }
    }
    return names.length ? names : ['all'];
  }

  // numpy.searchsorted on an ascending array
  function lowerBound(a, x) { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < x) lo = m + 1; else hi = m; } return lo; }
  function upperBound(a, x) { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] <= x) lo = m + 1; else hi = m; } return lo; }

  function sliceKeys(keys, times, t0, t1) {
    const i0 = Math.max(0, lowerBound(times, t0 - 1e-4));
    const i1 = upperBound(times, t1 + 1e-4);
    const sel = keys.slice(i0, i1);
    if (sel.length) return sel;
    return [keys[Math.max(0, upperBound(times, t0) - 1)]];
  }

  function apetToGlb(data) {
    const { bones, anims, motions: mot } = parseApet(data);
    const w = new Glb('pangya-closet apet2glb');
    const g = w.g;
    bones.forEach((b) => g.nodes.push({ name: b.name }));
    bones.forEach((b, i) => { if (b.parent >= 0 && b.parent < bones.length) (g.nodes[b.parent].children ||= []).push(i); });
    g.scenes[0].nodes = bones.map((b, i) => (b.parent >= 0 && b.parent < bones.length ? -1 : i)).filter((i) => i >= 0);
    let motions = mot;
    if (!motions.length) {
      let last = 0;
      for (const a of anims) for (const k of [...a.pos, ...a.rot, ...a.sca]) last = Math.max(last, k[0]);
      motions = [{ name: 'all', start: 0, end: Math.round(last * FPS), next: '' }];
    }
    for (const a of anims) for (const key of ['pos', 'rot', 'sca']) a[key + 'T'] = a[key].map((k) => k[0]);
    g.animations = [];
    for (const m of motions) {
      const t0 = m.start / FPS, t1 = m.end / FPS;
      const samplers = [], channels = [];
      const add = (node, path, keys, times, conv, nc, type) => {
        const sel = sliceKeys(keys, times, t0, t1);
        const rows = sel.map((k, i) => ({ t: Math.fround(Math.max(0, k[0] - t0)), v: conv(k), i }));
        rows.sort((p, q) => p.t - q.t || p.i - q.i);
        const uniq = rows.filter((r, i) => i === 0 || r.t !== rows[i - 1].t);
        const T = Float32Array.from(uniq, (r) => r.t);
        const V = new Float32Array(uniq.length * nc);
        uniq.forEach((r, i) => V.set(r.v, i * nc));
        const ti = w.acc(T, 5126, 'SCALAR', 0, true);
        const vi = w.acc(V, 5126, type);
        samplers.push({ input: ti, output: vi, interpolation: 'LINEAR' });
        channels.push({ sampler: samplers.length - 1, target: { node, path } });
      };
      for (const a of anims) {
        if (!(a.b >= 0 && a.b < bones.length)) continue;
        if (a.pos.length) add(a.b, 'translation', a.pos, a.posT, (v) => [-v[1], v[2], v[3]], 3, 'VEC3');
        if (a.rot.length) add(a.b, 'rotation', a.rot, a.rotT, (v) => [-v[1], v[2], v[3], v[4]], 4, 'VEC4');
        if (a.sca.length) add(a.b, 'scale', a.sca, a.scaT, (v) => [v[1], v[2], v[3]], 3, 'VEC3');
      }
      if (channels.length) g.animations.push({ name: m.name, samplers, channels, extras: { next: m.next, frames: [m.start, m.end] } });
    }
    return w.bytes();
  }

  PG.Reader = Reader; PG.dec = dec;
  PG.parsePet = parsePet; PG.petToGlb = petToGlb; PG.apetToGlb = apetToGlb; PG.apetMotionNames = apetMotionNames; PG.skinWeights = skinWeights;
})(globalThis.PG = globalThis.PG || {});
