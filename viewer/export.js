// Export of the dressed character as a GLB or a VRM file.
//
// The live scene is full of runtime tricks (pieces bound to several skeletons, body sliders
// folded into the inverse bind matrices, bones stretched each frame, colours made in the
// shaders), so nothing is exported as it is. Instead the character is rebuilt:
// - geometry: every visible piece is skinned on the CPU in the bind pose (T-pose), with the
//   body sliders, then put in the export frame (metres, facing +Z, feet on the ground, centred
//   on the hips). Pieces built in code (glasses, ears...) are tied to the bone they hang on.
// - skeleton: one skeleton for all the pieces, made of the bones they use; its bind pose is
//   the T-pose above, so the inverse bind matrices are plain inverses.
// - textures: every material is rendered in UV space with its own shader (tints, skin tone,
//   eye colour, polish, marks and makeup included) under a white ambient light only, which
//   gives the colour the shader paints before shading. The result is the exported texture.
// - VRM: the same, with the bones "normalized" (no rotation in the T-pose, as VRM tools expect),
//   the humanoid map of the Biped bones and the VRM metadata.

import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';

// game units -> metres (Hana is about 7.8 units tall: 1.55 m)
const SCALE = 0.2;
const MAX_TEX = 2048;

export const EXPORT_KINDS = {
  glb: { ext: 'glb', label: 'GLB' },
  'glb-anim': { ext: 'glb', label: 'GLB + animation', anim: true },
  vrm1: { ext: 'vrm', label: 'VRM 1.0', vrm: 1 },
  vrm0: { ext: 'vrm', label: 'VRM 0.x', vrm: 0 },
};

// ctx: { renderer, root, bones (name -> node), pose(clip|null, t), restore(), clip, name, onStep(text) }
export async function exportModel(ctx, kind) {
  const spec = EXPORT_KINDS[kind];
  if (!spec) throw new Error('Format inconnu : ' + kind);
  const step = ctx.onStep || (() => {});
  const meshes = collectMeshes(ctx.root);
  if (!meshes.length) throw new Error('Rien à exporter');

  // bones: those the pieces use, with their ancestors under the root, in hierarchy order
  const used = new Set();
  const addChain = (b) => { for (let x = b; x && x !== ctx.root; x = x.parent) used.add(x); };
  for (const m of meshes) if (m.isSkinnedMesh) m.skeleton.bones.forEach(addChain);
  const rigid = new Map(); // mesh built in code -> the bone it hangs on
  for (const m of meshes) {
    if (m.isSkinnedMesh) continue;
    let x = m.parent;
    while (x && x !== ctx.root && !used.has(x) && !/^Bip01_/.test(x.name)) x = x.parent;
    if (!x || x === ctx.root) x = ctx.bones.get('Bip01_Head') || ctx.bones.get('Bip01');
    addChain(x);
    rigid.set(m, x);
  }
  // VRM: every bone below a hair bone (the strand tips too, unweighted), for the spring bones
  const head = ctx.bones.get('Bip01_Head');
  const weighted = new Set(used); // bones the pieces are skinned on, and the bones above them
  if (spec.vrm !== undefined && head) {
    const tips = (o) => { for (const c of o.children) if (!c.isMesh && c.matrixAutoUpdate) { used.add(c); tips(c); } };
    for (const o of [...used]) if (isHair(o, head)) tips(o);
  }
  const src = [];
  ctx.root.traverse((o) => { if (used.has(o)) src.push(o); });

  let result;
  step('Pose de référence…');
  ctx.pose(null, 0);
  try {
    // frame: the character's holder undone, turned to face +Z
    const F0 = new THREE.Matrix4().makeRotationY(Math.PI).multiply(ctx.root.parent.matrixWorld.clone().invert());
    // VRM tools take the bind pose for a T-pose: the Biped's arms hang about 20° lower
    if (spec.vrm !== undefined) straightenArms(ctx.bones, ctx.root);
    step('Géométrie…');
    const baked = meshes.map((m) => bakeGeometry(m, F0));
    // centre on the hips, feet on the ground, metres; VRM 0.x faces -Z
    let minY = Infinity;
    for (const b of baked) for (let i = 1; i < b.pos.length; i += 3) minY = Math.min(minY, b.pos[i]);
    const hips = ctx.bones.get('Bip01_Pelvis') || src[0];
    const hp = new THREE.Vector3().setFromMatrixPosition(hips.matrixWorld).applyMatrix4(F0);
    const flip = spec.vrm === 0;
    const place = (v) => {
      v.set((v.x - hp.x) * SCALE, (v.y - minY) * SCALE, (v.z - hp.z) * SCALE);
      if (flip) { v.x = -v.x; v.z = -v.z; }
      return v;
    };
    const turn = flip ? new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI) : new THREE.Quaternion();
    const v = new THREE.Vector3();
    for (const b of baked) {
      for (let i = 0; i < b.pos.length; i += 3) { place(v.fromArray(b.pos, i)).toArray(b.pos, i); }
      if (flip && b.nrm) for (let i = 0; i < b.nrm.length; i += 3) { b.nrm[i] = -b.nrm[i]; b.nrm[i + 2] = -b.nrm[i + 2]; }
    }
    // a bone's matrix in the export frame: position placed, rotation turned, no scale
    const exportMatrix = (o, normalized) => {
      const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
      new THREE.Matrix4().multiplyMatrices(F0, o.matrixWorld).decompose(p, q, s);
      place(p);
      if (normalized) q.identity(); else q.premultiply(turn);
      return new THREE.Matrix4().compose(p, q, new THREE.Vector3(1, 1, 1));
    };

    // skeleton
    const normalized = spec.vrm !== undefined; // VRM: bones without rotation in the T-pose
    const names = uniqueNames(src);
    const bones = src.map((o) => { const b = new THREE.Bone(); b.name = names.get(o); return b; });
    const index = new Map(src.map((o, i) => [o, i]));
    const parentOf = vrmParents(src, ctx.bones, normalized);
    const world = src.map((o) => exportMatrix(o, normalized));
    const scene = new THREE.Scene();
    scene.name = ctx.name;
    src.forEach((o, i) => {
      const p = parentOf(o);
      const local = p ? world[index.get(p)].clone().invert().multiply(world[i]) : world[i].clone();
      local.decompose(bones[i].position, bones[i].quaternion, bones[i].scale);
      (p ? bones[index.get(p)] : scene).add(bones[i]);
    });
    scene.updateMatrixWorld(true);
    const skeleton = new THREE.Skeleton(bones); // inverses from the bind pose just built

    // textures
    step('Textures…');
    const { mats, atlas } = bakeMaterials(ctx.renderer, meshes, spec.vrm !== undefined, spec.vrm !== undefined ? ctx.face : null);

    // meshes
    meshes.forEach((m, k) => {
      const list = (Array.isArray(m.material) ? m.material : [m.material]).map((x) => mats.get(x));
      const g = exportGeometry(m, baked[k], index, rigid.get(m), list.map((x) => !!atlas?.mats.has(x)), atlas);
      const out = new THREE.SkinnedMesh(g, list.length > 1 ? list : list[0]);
      out.name = names.mesh(m.name || 'piece');
      scene.add(out);
      out.bind(skeleton, new THREE.Matrix4());
    });

    // animation, sampled at 30 fps in the export frame (body sliders and stretch included)
    const animations = [];
    if (spec.anim && ctx.clip) {
      step('Animation…');
      animations.push(sampleClip(ctx, ctx.clip, src, bones, parentOf, index, (o) => exportMatrix(o, false)));
    }
    ctx.pose(null, 0); // back to the bind pose before writing (the exporter reads the bones)

    step('Écriture…');
    const exporter = new GLTFExporter();
    if (spec.vrm !== undefined) {
      const springs = hairSprings(src, index, parentOf, head, world, ctx.bones, (o) => exportMatrix(o, true), weighted);
      exporter.register((w) => vrmPlugin(w, spec.vrm, ctx, src, bones, index, { atlas, springs }));
    }
    result = await exporter.parseAsync(scene, { binary: true, animations, onlyVisible: false });
    disposeScene(scene);
  } finally {
    ctx.restore();
  }
  return { data: result, ext: spec.ext };
}

// ---------- what is exported ----------
function collectMeshes(root) {
  const shown = (o) => { for (let x = o; x && x !== root; x = x.parent) if (!x.visible) return false; return true; };
  const out = [];
  root.traverse((o) => {
    if (!o.isMesh || !shown(o)) return;
    const g = o.geometry;
    if (!g?.attributes.position?.count) return;
    if (!(Array.isArray(o.material) ? o.material : [o.material]).some((m) => m.visible)) return;
    out.push(o);
  });
  return out;
}

// unique, exporter-safe node names
function uniqueNames(src) {
  const taken = new Set();
  const make = (n) => {
    const base = THREE.PropertyBinding.sanitizeNodeName(n || 'node') || 'node';
    let name = base, i = 2;
    while (taken.has(name)) name = `${base}_${i++}`;
    taken.add(name);
    return name;
  };
  const map = new Map(src.map((o) => [o, make(o.name)]));
  map.mesh = make;
  return map;
}

// parent of a bone in the export. VRM needs the legs under the hips and the shoulders under
// the chest; the Biped hangs them on Bip01_Spine and Bip01_Neck. The bind pose is baked in
// world space, so moving them changes nothing in the shape.
function vrmParents(src, named, normalized) {
  const set = new Set(src);
  const chest = ['Bip01_Spine2', 'Bip01_Spine1', 'Bip01_Spine'].map((n) => named.get(n)).find((b) => set.has(b));
  const pelvis = named.get('Bip01_Pelvis');
  return (o) => {
    if (normalized) {
      if (/^Bip01_[LR]_Thigh$/.test(o.name) && set.has(pelvis)) return pelvis;
      if (/^Bip01_[LR]_Clavicle$/.test(o.name) && chest) return chest;
    }
    let p = o.parent;
    while (p && !set.has(p)) p = p.parent;
    return p || null;
  };
}

// arms out level, sideways: each arm bone turned so that it points from its joint to the
// next one straight away from the body (upper arm, forearm, then the hand toward the middle
// finger), the rest of the arm following. Only the bones move: the pieces are skinned on them.
function straightenArms(named, root) {
  const spine = named.get('Bip01_Spine2') || named.get('Bip01_Spine');
  if (!spine) return;
  root.updateMatrixWorld(true);
  const at = (o) => new THREE.Vector3().setFromMatrixPosition(o.matrixWorld);
  // the character's side axis in world space: from one shoulder to the other, made level
  const l = named.get('Bip01_L_UpperArm'), r = named.get('Bip01_R_UpperArm');
  if (!l || !r) return;
  const up = new THREE.Vector3(0, 1, 0).transformDirection(root.matrixWorld);
  for (const [s, sign] of [['L', 1], ['R', -1]]) {
    const out = at(sign > 0 ? l : r).sub(at(sign > 0 ? r : l));
    out.addScaledVector(up, -out.dot(up)).normalize(); // level
    for (const [bone, next] of [['UpperArm', 'Forearm'], ['Forearm', 'Hand'], ['Hand', 'Finger2']]) {
      const b = named.get(`Bip01_${s}_${bone}`), n = named.get(`Bip01_${s}_${next}`);
      if (!b || !n) continue;
      const dir = at(n).sub(at(b)).normalize();
      const turn = new THREE.Quaternion().setFromUnitVectors(dir, out);
      const wq = new THREE.Quaternion(), pq = new THREE.Quaternion();
      b.getWorldQuaternion(wq);
      b.parent.getWorldQuaternion(pq);
      b.quaternion.copy(pq.invert().multiply(turn.multiply(wq)));
      b.updateMatrixWorld(true);
    }
  }
  root.updateMatrixWorld(true);
}

// ---------- geometry ----------
// positions and normals of the piece as it stands now (bind pose + body), in frame F0
function bakeGeometry(m, F0) {
  const g = m.geometry, P = g.attributes.position, N = g.attributes.normal, n = P.count;
  const pos = new Float32Array(n * 3), nrm = N ? new Float32Array(n * 3) : null;
  const pre = new THREE.Matrix4().multiplyMatrices(F0, m.matrixWorld);
  const M = new THREE.Matrix4(), nm = new THREE.Matrix3(), v = new THREE.Vector3();
  if (m.isSkinnedMesh) {
    pre.multiply(m.bindMatrixInverse);
    const sk = m.skeleton;
    const B = sk.bones.map((b, i) => new THREE.Matrix4().multiplyMatrices(b.matrixWorld, sk.boneInverses[i]).elements);
    const SI = g.attributes.skinIndex, SW = g.attributes.skinWeight;
    const acc = new THREE.Matrix4(), e = acc.elements;
    for (let i = 0; i < n; i++) {
      e.fill(0);
      for (let k = 0; k < 4; k++) {
        const w = SW.getComponent(i, k);
        if (!w) continue;
        const be = B[SI.getComponent(i, k)];
        for (let j = 0; j < 16; j++) e[j] += w * be[j];
      }
      M.multiplyMatrices(pre, acc).multiply(m.bindMatrix);
      v.fromBufferAttribute(P, i).applyMatrix4(M).toArray(pos, i * 3);
      if (N) { nm.getNormalMatrix(M); v.fromBufferAttribute(N, i).applyMatrix3(nm).normalize().toArray(nrm, i * 3); }
    }
  } else {
    nm.getNormalMatrix(pre);
    for (let i = 0; i < n; i++) {
      v.fromBufferAttribute(P, i).applyMatrix4(pre).toArray(pos, i * 3);
      if (N) v.fromBufferAttribute(N, i).applyMatrix3(nm).normalize().toArray(nrm, i * 3);
    }
  }
  return { pos, nrm };
}

// inAtlas[i]: material i is the face atlas (its UVs go into the first cell of atlas.cols x atlas.rows)
function exportGeometry(m, baked, index, rigidBone, inAtlas = [], atlas = null) {
  const src = m.geometry, n = src.attributes.position.count;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(baked.pos, 3));
  if (baked.nrm) g.setAttribute('normal', new THREE.BufferAttribute(baked.nrm, 3));
  if (src.attributes.uv) {
    const uv = src.attributes.uv.clone();
    if (atlas && inAtlas.some(Boolean)) {
      // the vertices drawn with the atlas material (all of them for a single material)
      const verts = new Set();
      const I = src.index;
      const ranges = inAtlas.length > 1 && src.groups.length
        ? src.groups.filter((gr) => inAtlas[gr.materialIndex]).map((gr) => [gr.start, gr.start + gr.count])
        : [[0, I ? I.count : n]];
      for (const [a, b] of ranges) for (let k = a; k < b; k++) verts.add(I ? I.getX(k) : k);
      for (const v of verts) uv.setXY(v, uv.getX(v) / atlas.cols, uv.getY(v) / atlas.rows);
    }
    g.setAttribute('uv', uv);
  }
  const vc = (Array.isArray(m.material) ? m.material : [m.material]).some((x) => x.vertexColors);
  if (vc && src.attributes.color) g.setAttribute('color', src.attributes.color.clone());
  if (src.index) g.setIndex(src.index.clone());
  src.groups.forEach((gr) => g.addGroup(gr.start, gr.count, gr.materialIndex));
  const si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
  if (m.isSkinnedMesh) {
    const map = m.skeleton.bones.map((b) => index.get(b) ?? 0);
    const SI = src.attributes.skinIndex, SW = src.attributes.skinWeight;
    for (let i = 0; i < n; i++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += SW.getComponent(i, k);
      for (let k = 0; k < 4; k++) {
        const w = SW.getComponent(i, k);
        si[i * 4 + k] = w ? map[SI.getComponent(i, k)] : 0;
        sw[i * 4 + k] = sum > 0 ? w / sum : (k === 0 ? 1 : 0);
      }
    }
  } else {
    const b = index.get(rigidBone) ?? 0;
    for (let i = 0; i < n; i++) { si[i * 4] = b; sw[i * 4] = 1; }
  }
  g.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
  return g;
}

// ---------- textures ----------
// Every material, drawn in UV space under a white ambient light of intensity PI: Lambert and
// toon then give exactly the colour the shader computed before lighting. Materials sharing
// a texture are drawn into the same image. A material without texture (or a piece without UVs)
// is drawn on one pixel and exported as a plain colour.
//
// face: { tex, eyes, mouths, set(eye, mouth) } (VRM only): the face texture is drawn once per
// state (eyes open / closed, mouth shut / open) into the cells of one atlas, the blink moving
// the texture one cell right and the open mouth one cell down (VRM expressions).
function bakeMaterials(renderer, meshes, unlit, face = null) {
  const groups = new Map(); // key -> { map, alpha, items: [{ mesh, mat, index }] }
  const all = new Map();
  for (const mesh of meshes) {
    const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    list.forEach((mat, i) => {
      const uv = !!mesh.geometry.attributes.uv;
      const key = mat.map?.image && uv ? `map:${mat.map.uuid}|${mat.alphaMap?.uuid || ''}` : `col:${mat.uuid}`;
      if (!groups.has(key)) groups.set(key, { map: uv ? mat.map : null, items: [] });
      groups.get(key).items.push({ mesh, mat, index: i, multi: list.length > 1 });
      all.set(mat, key);
    });
  }
  const scene = new THREE.Scene();
  scene.add(new THREE.AmbientLight(0xffffff, Math.PI));
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const prev = { rt: renderer.getRenderTarget(), color: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha(), auto: renderer.autoClear, shadow: renderer.shadowMap.autoUpdate };
  renderer.autoClear = false;
  renderer.shadowMap.autoUpdate = false;
  renderer.setClearColor(0x000000, 0);
  const out = new Map(); // key -> exported material
  const cols = face?.eyes ? 2 : 1, rows = face?.mouths ? 2 : 1;
  const atlasKeys = new Set(), taken = new Set();
  try {
    for (const [key, gr] of groups) {
      const first = gr.items[0].mat;
      let tex = null, color = null, alphaUsed = false;
      const isFace = gr.map && cols * rows > 1 && gr.items.some((it) => (it.mat.userData.texName || '').toLowerCase() === face.tex);
      if (isFace) {
        const img = gr.map.image;
        const size = (d, n) => THREE.MathUtils.ceilPowerOfTwo(Math.min(MAX_TEX / n, Math.max(512, (d || 512) * 2)));
        const w = size(img.width, cols), h = size(img.height, rows), W = w * cols;
        const big = new Uint8Array(W * h * rows * 4);
        try {
          for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
            face.set(c ? face.eyes : 0, r ? face.mouths : 0);
            const { px, cov } = renderUV(renderer, scene, camera, gr.items, w, h);
            alphaUsed = dilate(px, cov, w, h) || alphaUsed;
            for (let y = 0; y < h; y++) big.set(px.subarray(y * w * 4, (y + 1) * w * 4), ((r * h + y) * W + c * w) * 4);
          }
        } finally {
          face.set(0, 0);
        }
        tex = canvasTexture(big, W, h * rows, alphaUsed);
        tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
        atlasKeys.add(key);
      } else if (gr.map) {
        const img = gr.map.image;
        const size = (d) => THREE.MathUtils.ceilPowerOfTwo(Math.min(MAX_TEX, Math.max(512, (d || 512) * 2)));
        const w = size(img.width), h = size(img.height);
        const { px, cov } = renderUV(renderer, scene, camera, gr.items, w, h);
        // a see-through material keeps its opacity as such (below): the image only carries
        // the alpha of the texture itself
        if (first.transparent && first.opacity < 1) for (let i = 3; i < px.length; i += 4) px[i] = Math.min(255, Math.round(px[i] / first.opacity));
        alphaUsed = dilate(px, cov, w, h);
        tex = canvasTexture(px, w, h, alphaUsed);
      } else {
        const { px } = renderUV(renderer, scene, camera, gr.items, 1, 1, true);
        color = new THREE.Color().setRGB(px[0] / 255, px[1] / 255, px[2] / 255, THREE.SRGBColorSpace);
      }
      // unique names: VRM 0.x expressions point at materials by name
      let name = isFace ? 'Face' : String(first.userData.texName || first.name || 'material').replace(/\.(jpg|png|tga|dds)$/i, '');
      for (let i = 2; taken.has(name); i++) name = name.replace(/_\d+$/, '') + '_' + i;
      taken.add(name);
      const params = { side: THREE.DoubleSide, name };
      if (tex) params.map = tex; else params.color = color;
      if (first.vertexColors) params.vertexColors = true;
      if (first.transparent && first.opacity < 1) Object.assign(params, { transparent: true, opacity: first.opacity });
      else if (first.alphaMap || (alphaUsed && first.alphaTest > 0)) params.alphaTest = first.alphaTest || 0.5;
      else if (alphaUsed) params.transparent = true;
      out.set(key, unlit ? new THREE.MeshBasicMaterial(params) : new THREE.MeshStandardMaterial({ ...params, roughness: 1, metalness: 0 }));
    }
  } finally {
    renderer.setRenderTarget(prev.rt);
    renderer.setClearColor(prev.color, prev.alpha);
    renderer.autoClear = prev.auto;
    renderer.shadowMap.autoUpdate = prev.shadow;
  }
  const res = new Map();
  for (const [mat, key] of all) res.set(mat, out.get(key));
  const atlasMats = new Set([...atlasKeys].map((k) => out.get(k)));
  return { mats: res, atlas: atlasMats.size ? { mats: atlasMats, cols, rows } : null };
}

// draws the items into a w x h image: colour (sRGB, alpha of the material) and coverage
function renderUV(renderer, scene, camera, items, w, h, single = false) {
  const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.UnsignedByteType, colorSpace: THREE.SRGBColorSpace, depthBuffer: false });
  const rtCov = new THREE.WebGLRenderTarget(w, h, { type: THREE.UnsignedByteType, depthBuffer: false });
  const cover = new THREE.ShaderMaterial({
    vertexShader: 'void main() { gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0); }',
    fragmentShader: 'void main() { gl_FragColor = vec4(1.0); }',
    side: THREE.DoubleSide, depthTest: false, depthWrite: false,
  });
  const restore = new Map(); // a material shared by several pieces is patched once
  const proxies = [];
  try {
    for (const it of items) {
      const geo = single ? pixelGeometry(it.mat) : uvGeometry(it.mesh.geometry, it.index, it.multi, it.mat);
      if (!geo) continue;
      if (!restore.has(it.mat)) restore.set(it.mat, patchForBake(it.mat));
      const mesh = new THREE.Mesh(geo, it.mat);
      mesh.frustumCulled = false;
      proxies.push(mesh);
    }
    proxies.forEach((p) => scene.add(p));
    renderer.setRenderTarget(rt);
    renderer.clear();
    renderer.render(scene, camera);
    proxies.forEach((p) => { p.userData.mat = p.material; p.material = cover; });
    renderer.setRenderTarget(rtCov);
    renderer.clear();
    renderer.render(scene, camera);
    const px = new Uint8Array(w * h * 4), c = new Uint8Array(w * h * 4);
    renderer.readRenderTargetPixels(rt, 0, 0, w, h, px);
    renderer.readRenderTargetPixels(rtCov, 0, 0, w, h, c);
    const cov = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) cov[i] = c[i * 4] > 127 ? 1 : 0;
    return { px, cov };
  } finally {
    proxies.forEach((p) => { scene.remove(p); p.geometry.dispose(); });
    restore.forEach((undo) => undo());
    cover.dispose();
    rt.dispose();
    rtCov.dispose();
  }
}

// the material's own shader, its vertices placed at their UV; no alpha test or blending,
// so the image keeps the alpha the material computes (cut-outs included)
function patchForBake(m) {
  const saved = {
    obc: m.onBeforeCompile, key: m.customProgramCacheKey, alphaTest: m.alphaTest, transparent: m.transparent,
    blending: m.blending, depthTest: m.depthTest, depthWrite: m.depthWrite, side: m.side,
  };
  const key = saved.key.call(m);
  m.onBeforeCompile = function (sh, r) {
    saved.obc.call(this, sh, r);
    sh.vertexShader = sh.vertexShader.replace('#include <fog_vertex>', '#include <fog_vertex>\n  gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0);');
  };
  m.customProgramCacheKey = () => key + '|uvbake';
  Object.assign(m, { alphaTest: 0, transparent: true, blending: THREE.NoBlending, depthTest: false, depthWrite: false, side: THREE.DoubleSide });
  m.needsUpdate = true;
  return () => {
    m.onBeforeCompile = saved.obc;
    m.customProgramCacheKey = saved.key;
    Object.assign(m, { alphaTest: saved.alphaTest, transparent: saved.transparent, blending: saved.blending, depthTest: saved.depthTest, depthWrite: saved.depthWrite, side: saved.side });
    m.needsUpdate = true;
  };
}

// triangles of one material, in bind space, each moved into the [0,1] UV tile it lies in
// (the textures repeat, so a texel outside the tile is the same texel inside it)
function uvGeometry(src, matIndex, multi, mat) {
  const P = src.attributes.position, N = src.attributes.normal, U = src.attributes.uv, I = src.index;
  const ranges = multi && src.groups.length
    ? src.groups.filter((g) => g.materialIndex === matIndex).map((g) => [g.start, g.start + g.count])
    : [[0, I ? I.count : P.count]];
  const tris = [];
  for (const [a, b] of ranges) for (let i = a; i + 2 < b; i += 3) tris.push(i);
  if (!tris.length) return null;
  const n = tris.length * 3;
  const pos = new Float32Array(n * 3), nrm = new Float32Array(n * 3), uv = new Float32Array(n * 2);
  const at = (k) => (I ? I.getX(k) : k);
  let o = 0;
  for (const t of tris) {
    const ids = [at(t), at(t + 1), at(t + 2)];
    const cu = Math.floor((U.getX(ids[0]) + U.getX(ids[1]) + U.getX(ids[2])) / 3);
    const cv = Math.floor((U.getY(ids[0]) + U.getY(ids[1]) + U.getY(ids[2])) / 3);
    for (const id of ids) {
      pos[o * 3] = P.getX(id); pos[o * 3 + 1] = P.getY(id); pos[o * 3 + 2] = P.getZ(id);
      if (N) { nrm[o * 3] = N.getX(id); nrm[o * 3 + 1] = N.getY(id); nrm[o * 3 + 2] = N.getZ(id); }
      uv[o * 2] = U.getX(id) - cu; uv[o * 2 + 1] = U.getY(id) - cv;
      o++;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  // vertex colours stay on the exported mesh: the texture is drawn without them
  if (mat.vertexColors) g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3));
  return g;
}

// one triangle covering the whole (1 x 1) image: the material's plain colour
function pixelGeometry(mat) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([-1, -1, 3, -1, -1, 3]), 2));
  if (mat.vertexColors) g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(9).fill(1), 3));
  return g;
}

// texels outside the UV islands take the colour of their neighbours (no dark seams once
// filtered or mip-mapped); returns whether the image has any transparency inside the islands
function dilate(px, cov, w, h) {
  let alpha = false;
  for (let i = 0; i < w * h; i++) if (cov[i] && px[i * 4 + 3] < 250) { alpha = true; break; }
  // rings of 1 texel around the islands, 12 deep: only the texels on the edge are visited
  const done = cov.slice();
  let ring = [];
  const near = (i, fn) => {
    const x = i % w, y = (i - x) / w;
    for (let dy = -1; dy <= 1; dy++) {
      const yy = y + dy;
      if (yy < 0 || yy >= h) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx;
        if ((dx || dy) && xx >= 0 && xx < w) fn(yy * w + xx);
      }
    }
  };
  for (let i = 0; i < w * h; i++) if (!done[i]) near(i, (j) => { if (cov[j] && !done[i]) { done[i] = 2; ring.push(i); } });
  for (let pass = 0; pass < 12 && ring.length; pass++) {
    for (const i of ring) {
      let r = 0, g = 0, b = 0, a = 0, c = 0;
      near(i, (j) => { if (done[j] === 1) { r += px[j * 4]; g += px[j * 4 + 1]; b += px[j * 4 + 2]; a += px[j * 4 + 3]; c++; } });
      if (c) { px[i * 4] = r / c; px[i * 4 + 1] = g / c; px[i * 4 + 2] = b / c; px[i * 4 + 3] = a / c; }
    }
    const next = [];
    for (const i of ring) done[i] = 1;
    for (const i of ring) near(i, (j) => { if (!done[j]) { done[j] = 2; next.push(j); } });
    ring = next;
  }
  for (const i of ring) done[i] = 0;
  // the rest: average colour of the islands
  let r = 0, g = 0, b = 0, c = 0;
  for (let i = 0; i < w * h; i++) if (cov[i]) { r += px[i * 4]; g += px[i * 4 + 1]; b += px[i * 4 + 2]; c++; }
  if (c) for (let i = 0; i < w * h; i++) if (!done[i]) { px[i * 4] = r / c; px[i * 4 + 1] = g / c; px[i * 4 + 2] = b / c; px[i * 4 + 3] = alpha ? 0 : 255; }
  if (!alpha) for (let i = 0; i < w * h; i++) px[i * 4 + 3] = 255;
  return alpha;
}

// pixels read from WebGL start at the bottom row: the UV origin (v = 0) is the image's top,
// as glTF expects, so the rows are written as they come
function canvasTexture(px, w, h, alpha) {
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(px.buffer), w, h), 0, 0);
  const t = new THREE.CanvasTexture(canvas);
  t.flipY = false;
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.userData.mimeType = alpha ? 'image/png' : 'image/jpeg';
  return t;
}

// ---------- animation ----------
function sampleClip(ctx, clip, src, bones, parentOf, index, exportMatrix) {
  const fps = 30;
  const frames = Math.max(2, Math.round(clip.duration * fps) + 1);
  const times = new Float32Array(frames);
  const T = src.map(() => new Float32Array(frames * 3));
  const Q = src.map(() => new Float32Array(frames * 4));
  const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  const prevQ = src.map(() => null);
  for (let f = 0; f < frames; f++) {
    const t = Math.min(clip.duration, f / fps);
    times[f] = t;
    ctx.pose(clip, t);
    const world = src.map((o) => exportMatrix(o));
    src.forEach((o, i) => {
      const par = parentOf(o);
      const local = par ? world[index.get(par)].clone().invert().multiply(world[i]) : world[i];
      local.decompose(p, q, s);
      // keep the quaternions on one side, so the interpolation takes the short way
      if (prevQ[i] && prevQ[i].dot(q) < 0) q.set(-q.x, -q.y, -q.z, -q.w);
      prevQ[i] = q.clone();
      p.toArray(T[i], f * 3);
      q.toArray(Q[i], f * 4);
    });
  }
  const tracks = [];
  bones.forEach((b, i) => {
    tracks.push(new THREE.VectorKeyframeTrack(`${b.name}.position`, times, T[i]));
    tracks.push(new THREE.QuaternionKeyframeTrack(`${b.name}.quaternion`, times, Q[i]));
  });
  return new THREE.AnimationClip(clip.name, clip.duration, tracks);
}

// ---------- VRM ----------
// spring bones: soft, a little weight, slowed down (short game hair)
const SPRING = { hitRadius: 0.015, stiffness: 1, gravityPower: 0.1, dragForce: 0.4 };
const HAIR = /hair|pony|tail|braid|ribbon|ribon|sideburn|bang|pigtail|lock|strand/i;

// hair and hat strands: every bone under the head that is not the head's own end
function isHair(o, head) {
  if (o === head || o.name === 'Bip01_HeadNub') return false;
  for (let p = o.parent; p; p = p.parent) if (p === head) return true;
  return false;
}

// spring chains of the hair bones (src indices, root to tip), cut where a strand forks, and
// the colliders that keep them out of the head and the chest. In the export frame, where the
// VRM bones have no rotation: a collider offset is the same in the bone's space.
// Helper bones hanging off a strand (the game's "Point" bones) carry no weight: a strand goes on
// through its weighted child, and ends on its tip when it has no weighted child left.
function hairSprings(src, index, parentOf, head, world, named, matrixOf, weighted) {
  if (!head || !index.has(head)) return null;
  const pos = (o) => new THREE.Vector3().setFromMatrixPosition(world[index.get(o)]);
  const hair = new Set(src.filter((o) => isHair(o, head)));
  const kids = new Map();
  for (const o of hair) {
    const p = parentOf(o);
    if (!kids.has(p)) kids.set(p, []);
    kids.get(p).push(o);
  }
  const next = (o) => {
    const all = kids.get(o) || [];
    const w = all.filter((c) => weighted.has(c));
    return w.length ? w : all.length === 1 ? all : [];
  };
  const chains = [];
  const walk = (start) => {
    const chain = [start];
    let cur = start;
    while (next(cur).length === 1) { cur = next(cur)[0]; chain.push(cur); }
    // a joint at the same place as the next one gives no direction to swing
    const joints = chain.filter((o, k) => k === chain.length - 1 || pos(o).distanceTo(pos(chain[k + 1])) > 0.003);
    // strands only: not the bones of glasses, hats or other stiff pieces
    if (joints.length >= 2 && joints.some((o) => HAIR.test(o.name))) chains.push(joints.map((o) => index.get(o)));
    if (next(cur).length > 1) next(cur).forEach(walk);
  };
  for (const o of hair) if (weighted.has(o) && !hair.has(parentOf(o))) walk(o);
  if (!chains.length) return null;
  const at = (o) => new THREE.Vector3().setFromMatrixPosition(matrixOf(o));
  const hp = pos(head);
  const nub = named.get('Bip01_HeadNub');
  const top = nub ? at(nub) : hp.clone().add(new THREE.Vector3(0, 0.25, 0));
  const colliders = [{ i: index.get(head), offset: top.clone().sub(hp).multiplyScalar(0.45).toArray(), radius: top.distanceTo(hp) * 0.42 }];
  const l = named.get('Bip01_L_UpperArm'), r = named.get('Bip01_R_UpperArm');
  const width = l && r ? at(l).distanceTo(at(r)) : 0.25;
  for (const [name, k] of [['Bip01_Spine2', 0.42], ['Bip01_Neck', 0.2]]) {
    const b = named.get(name);
    if (b && index.has(b)) colliders.push({ i: index.get(b), offset: [0, 0, 0], radius: width * k });
  }
  return { chains, colliders };
}
// Biped bone -> VRM humanoid bone. The thumb has two joints: in VRM 1.0 they are the
// metacarpal and the proximal, in VRM 0.x the proximal and the intermediate.
function humanMap(version) {
  const map = {
    hips: 'Bip01_Pelvis', spine: 'Bip01_Spine', chest: 'Bip01_Spine1', upperChest: 'Bip01_Spine2',
    neck: 'Bip01_Neck', head: 'Bip01_Head',
  };
  for (const [s, S] of [['L', 'left'], ['R', 'right']]) {
    Object.assign(map, {
      [`${S}Shoulder`]: `Bip01_${s}_Clavicle`, [`${S}UpperArm`]: `Bip01_${s}_UpperArm`, [`${S}LowerArm`]: `Bip01_${s}_Forearm`,
      [`${S}Hand`]: `Bip01_${s}_Hand`, [`${S}UpperLeg`]: `Bip01_${s}_Thigh`, [`${S}LowerLeg`]: `Bip01_${s}_Calf`,
      [`${S}Foot`]: `Bip01_${s}_Foot`, [`${S}Toes`]: `Bip01_${s}_Toe0`,
    });
    const thumb = version === 1 ? ['Metacarpal', 'Proximal', 'Distal'] : ['Proximal', 'Intermediate', 'Distal'];
    ['Thumb', 'Index', 'Middle', 'Ring', 'Little'].forEach((f, k) => {
      const parts = k === 0 ? thumb : ['Proximal', 'Intermediate', 'Distal'];
      parts.forEach((part, j) => { map[`${S}${f}${part}`] = `Bip01_${s}_Finger${k}${j ? j : ''}`; });
    });
  }
  return map;
}

function vrmPlugin(writer, version, ctx, src, bones, index, extra = {}) {
  return {
    afterParse() {
      const json = writer.json;
      const { atlas, springs } = extra;
      const nodeOf = (i) => writer.nodeMap.get(bones[i]);
      const atlasIndices = () => (atlas ? [...atlas.mats].map((m) => writer.cache.materials.get(m)).filter((i) => i !== undefined) : []);
      const node = (name) => {
        const o = ctx.bones.get(name);
        const i = o !== undefined ? index.get(o) : undefined;
        return i === undefined ? undefined : writer.nodeMap.get(bones[i]);
      };
      const human = {};
      for (const [bone, name] of Object.entries(humanMap(version))) {
        const n = node(name);
        if (n !== undefined) human[bone] = n;
      }
      // a finger joint is only kept when the joints above it are kept
      for (const S of ['left', 'right']) for (const f of ['Thumb', 'Index', 'Middle', 'Ring', 'Little']) {
        const parts = f === 'Thumb' && version === 1 ? ['Metacarpal', 'Proximal', 'Distal'] : ['Proximal', 'Intermediate', 'Distal'];
        let ok = true;
        for (const p of parts) { if (!ok) delete human[`${S}${f}${p}`]; else if (human[`${S}${f}${p}`] === undefined) ok = false; }
      }
      const required = ['hips', 'spine', 'head', 'leftUpperArm', 'leftLowerArm', 'leftHand', 'rightUpperArm', 'rightLowerArm', 'rightHand',
        'leftUpperLeg', 'leftLowerLeg', 'leftFoot', 'rightUpperLeg', 'rightLowerLeg', 'rightFoot', ...(version === 0 ? ['chest', 'neck'] : [])];
      const missing = required.filter((b) => human[b] === undefined);
      if (missing.length) throw new Error('Os manquants pour le VRM : ' + missing.join(', '));
      json.extensions ||= {};
      if (version === 1) {
        json.extensions.VRMC_vrm = {
          specVersion: '1.0',
          meta: {
            name: ctx.name, version: '1', authors: ['Pangya Character Creator'],
            copyrightInformation: 'PangYa assets © Ntreev Soft. Personal use only.',
            licenseUrl: 'https://vrm.dev/licenses/1.0/',
            avatarPermission: 'onlyAuthor', allowExcessivelyViolentUsage: false, allowExcessivelySexualUsage: false,
            commercialUsage: 'personalNonProfit', allowPoliticalOrReligiousUsage: false, allowAntisocialOrHateUsage: false,
            creditNotation: 'required', allowRedistribution: false, modification: 'prohibited',
          },
          humanoid: { humanBones: Object.fromEntries(Object.entries(human).map(([k, n]) => [k, { node: n }])) },
        };
        const ext = json.extensions.VRMC_vrm;
        // face: the texture moves to the closed-eyes / open-mouth cell of the atlas
        const binds = (offset) => atlasIndices().map((material) => ({ material, scale: [1, 1], offset }));
        const preset = {};
        const expr = (offset) => ({ isBinary: true, textureTransformBinds: binds(offset), overrideBlink: 'none', overrideLookAt: 'none', overrideMouth: 'none' });
        if (atlas?.cols > 1) preset.blink = expr([1 / atlas.cols, 0]);
        if (atlas?.rows > 1) preset.aa = expr([0, 1 / atlas.rows]);
        if (Object.keys(preset).length) ext.expressions = { preset };
        writer.extensionsUsed.VRMC_vrm = true;
        if (springs) {
          json.extensions.VRMC_springBone = {
            specVersion: '1.0',
            colliders: springs.colliders.map((c) => ({ node: nodeOf(c.i), shape: { sphere: { offset: c.offset, radius: c.radius } } })),
            colliderGroups: [{ name: 'Corps', colliders: springs.colliders.map((_, k) => k) }],
            springs: springs.chains.map((ch, k) => ({
              name: `Mèche ${k + 1}`,
              joints: ch.map((i) => ({ node: nodeOf(i), ...SPRING, gravityDir: [0, -1, 0] })),
              colliderGroups: [0],
            })),
          };
          writer.extensionsUsed.VRMC_springBone = true;
        }
      } else {
        const curve = (y) => ({ curve: [0, 0, 0, 1, 1, 1, 1, 0], xRange: 90, yRange: y });
        json.extensions.VRM = {
          exporterVersion: 'PangyaCharacterCreator', specVersion: '0.0',
          meta: {
            title: ctx.name, version: '1', author: 'Pangya Character Creator', contactInformation: '', reference: 'PangYa (Ntreev Soft)',
            texture: -1, allowedUserName: 'OnlyAuthor', violentUssageName: 'Disallow', sexualUssageName: 'Disallow',
            commercialUssageName: 'Disallow', otherPermissionUrl: '', licenseName: 'Redistribution_Prohibited', otherLicenseUrl: '',
          },
          humanoid: {
            humanBones: Object.entries(human).map(([bone, n]) => ({ bone, node: n, useDefaultValues: true })),
            armStretch: 0.05, legStretch: 0.05, upperArmTwist: 0.5, lowerArmTwist: 0.5, upperLegTwist: 0.5, lowerLegTwist: 0.5,
            feetSpacing: 0, hasTranslationDoF: false,
          },
          firstPerson: {
            firstPersonBone: human.head, firstPersonBoneOffset: { x: 0, y: 0.06, z: 0 }, meshAnnotations: [],
            lookAtTypeName: 'Bone', lookAtHorizontalInner: curve(10), lookAtHorizontalOuter: curve(10), lookAtVerticalDown: curve(10), lookAtVerticalUp: curve(10),
          },
          blendShapeMaster: { blendShapeGroups: [] },
          secondaryAnimation: { boneGroups: [], colliderGroups: [] },
          materialProperties: (json.materials || []).map((m) => ({
            name: m.name || 'material', shader: 'VRM_USE_GLTFSHADER', renderQueue: m.alphaMode === 'BLEND' ? 3000 : m.alphaMode === 'MASK' ? 2450 : 2000,
            floatProperties: {}, vectorProperties: {}, textureProperties: {}, keywordMap: {}, tagMap: {},
          })),
        };
        const vrm0 = json.extensions.VRM;
        // Unity space: same U, V from the bottom; the open-mouth cell is one row lower
        const values = (target) => atlasIndices().map((i) => json.materials[i].name).map((materialName) => ({ materialName, propertyName: '_MainTex_ST', targetValue: target }));
        const groups = [{ name: 'Neutral', presetName: 'neutral', binds: [], materialValues: [], isBinary: false }];
        if (atlas?.cols > 1) groups.push({ name: 'Blink', presetName: 'blink', binds: [], materialValues: values([1, 1, 1 / atlas.cols, 0]), isBinary: true });
        if (atlas?.rows > 1) groups.push({ name: 'A', presetName: 'a', binds: [], materialValues: values([1, 1, 0, -1 / atlas.rows]), isBinary: true });
        vrm0.blendShapeMaster = { blendShapeGroups: groups };
        if (springs) {
          // a bone group swings the bones listed and everything under them: the top joints only
          const joints = new Set(springs.chains.flat().map((i) => bones[i]));
          const above = (b) => { for (let p = b.parent; p; p = p.parent) if (joints.has(p)) return true; return false; };
          const roots = springs.chains.map((ch) => bones[ch[0]]).filter((b) => !above(b));
          vrm0.secondaryAnimation = {
            // Unity space: Z turned around
            colliderGroups: springs.colliders.map((c) => ({ node: nodeOf(c.i), colliders: [{ offset: { x: c.offset[0], y: c.offset[1], z: -c.offset[2] }, radius: c.radius }] })),
            boneGroups: [{
              comment: 'Cheveux', stiffiness: SPRING.stiffness, gravityPower: SPRING.gravityPower, gravityDir: { x: 0, y: -1, z: 0 },
              dragForce: SPRING.dragForce, center: -1, hitRadius: SPRING.hitRadius,
              bones: roots.map((b) => writer.nodeMap.get(b)), colliderGroups: springs.colliders.map((_, k) => k),
            }],
          };
        }
        writer.extensionsUsed.VRM = true;
      }
    },
  };
}

function disposeScene(scene) {
  scene.traverse((o) => {
    if (!o.isMesh) return;
    o.geometry.dispose();
    (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => { m.map?.dispose(); m.dispose(); });
  });
}
