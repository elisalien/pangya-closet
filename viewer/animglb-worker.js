// Worker side of animglb.js: decodes the JSON chunk of an animation set (up to 40 MB of text)
// and flattens it into a small description of its nodes and tracks, off the main thread.
// The file buffer goes back untouched (transferred both ways); the tracks are views on it.
// Anything outside the simple case answers null and the viewer falls back to GLTFLoader.
const PATHS = { translation: 1, rotation: 2, scale: 3 };
const SIZES = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
const INTERP = { LINEAR: 0, STEP: 1 };

function describe(buffer) {
  const dv = new DataView(buffer);
  if (buffer.byteLength < 20 || dv.getUint32(0, true) !== 0x46546c67 || dv.getUint32(4, true) !== 2) return null;
  let json = null, bin = null;
  for (let o = 12; o + 8 <= buffer.byteLength;) {
    const len = dv.getUint32(o, true), type = dv.getUint32(o + 4, true);
    if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, o + 8, len)));
    else if (type === 0x004e4942) bin = { offset: o + 8, length: len };
    o += 8 + len;
  }
  if (!json || !bin) return null;
  if (json.extensionsRequired?.length || (json.buffers || []).length !== 1 || json.buffers[0].uri !== undefined) return null;
  const nodes = json.nodes || [];
  if (nodes.some((n) => n.mesh !== undefined || n.camera !== undefined || n.skin !== undefined || n.matrix)) return null;

  // accessor -> [float offset in the file, float count], checked once
  const acc = new Map();
  const accessor = (i) => {
    if (acc.has(i)) return acc.get(i);
    const a = json.accessors[i];
    const bv = a && json.bufferViews[a.bufferView];
    const size = a && SIZES[a.type];
    if (!bv || a.componentType !== 5126 || a.sparse || a.normalized || !size || (bv.byteStride && bv.byteStride !== size * 4)) return null;
    const rel = (bv.byteOffset || 0) + (a.byteOffset || 0);
    const off = bin.offset + rel;
    if (off % 4 || rel + a.count * size * 4 > bin.length) return null;
    const r = [off / 4, a.count * size];
    acc.set(i, r);
    return r;
  };

  const clips = [];
  let n = 0;
  for (const ad of json.animations || []) n += ad.channels.length;
  // per track: node, path, interpolation, times offset, times count, values offset, values count
  const tracks = new Int32Array(n * 7);
  let k = 0;
  for (let ai = 0; ai < (json.animations || []).length; ai++) {
    const ad = json.animations[ai];
    const start = k;
    for (const ch of ad.channels) {
      const t = ch.target;
      if (t.node === undefined) continue;
      const path = PATHS[t.path];
      if (!path || !nodes[t.node]) return null; // morph weights, extensions
      const s = ad.samplers[ch.sampler];
      const interp = INTERP[s.interpolation || 'LINEAR'];
      if (interp === undefined) return null; // cubic spline
      const ti = accessor(s.input), va = accessor(s.output);
      if (!ti || !va) return null;
      tracks.set([t.node, path, interp, ti[0], ti[1], va[0], va[1]], k * 7);
      k++;
    }
    clips.push({ name: ad.name || 'animation_' + ai, start, end: k });
  }
  const scene = (json.scenes || [])[json.scene || 0];
  return {
    nodes: nodes.map((d) => ({ name: d.name || '', t: d.translation, r: d.rotation, s: d.scale, children: d.children })),
    roots: scene?.nodes || [],
    clips,
    tracks: tracks.subarray(0, k * 7),
  };
}

self.onmessage = ({ data: { id, buffer } }) => {
  let desc = null;
  try { desc = describe(buffer); } catch { desc = null; }
  self.postMessage({ id, buffer, desc }, desc ? [buffer, desc.tracks.buffer] : [buffer]);
};
