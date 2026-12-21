// Fast reader for the animation sets (*.anim.glb): a skeleton and about 115 clips of ~620 tracks.
// GLTFLoader builds them through one promise and one buffer copy per accessor (up to 216 000),
// 0.5 to 1.5 s of main thread per character. Here a worker (animglb-worker.js) decodes the JSON
// and lists the tracks; the tracks are views on the file's binary chunk. Same result as
// GLTFLoader: node names sanitised and made unique the same way, same track names, types,
// interpolation and clip names, accessors shared the same way. Anything outside that simple case
// resolves to null and the caller falls back to GLTFLoader.
import * as THREE from 'three';

const PATHS = [null, 'position', 'quaternion', 'scale'];
const TRACKS = [null, THREE.VectorKeyframeTrack, THREE.QuaternionKeyframeTrack, THREE.VectorKeyframeTrack];
const INTERP = [THREE.InterpolateLinear, THREE.InterpolateDiscrete];

let worker = null, nextId = 0;
const pending = new Map();
function getWorker() {
  if (!worker) {
    worker = new Worker(new URL('./animglb-worker.js?v=1', import.meta.url));
    worker.onmessage = ({ data }) => { pending.get(data.id)?.(data); pending.delete(data.id); };
    worker.onerror = () => { for (const r of pending.values()) r(null); pending.clear(); worker = null; };
  }
  return worker;
}

function build(buffer, desc) {
  const used = {};
  const objects = desc.nodes.map((n) => {
    const o = new THREE.Object3D();
    if (n.name) {
      const s = THREE.PropertyBinding.sanitizeNodeName(n.name);
      o.name = s in used ? s + '_' + (++used[s]) : ((used[s] = 0), s);
    }
    if (n.t) o.position.fromArray(n.t);
    if (n.r) o.quaternion.fromArray(n.r);
    if (n.s) o.scale.fromArray(n.s);
    return o;
  });
  desc.nodes.forEach((n, i) => (n.children || []).forEach((k) => objects[i].add(objects[k])));
  const scene = new THREE.Group();
  for (const k of desc.roots) scene.add(objects[k]);
  scene.updateMatrixWorld(true);

  const views = new Map(); // float offset -> Float32Array, shared like GLTFLoader's accessors
  const view = (off, n) => {
    let v = views.get(off);
    if (!v || v.length !== n) { v = new Float32Array(buffer, off * 4, n); views.set(off, v); }
    return v;
  };
  const T = desc.tracks;
  const animations = desc.clips.map((c) => {
    const tracks = [];
    for (let k = c.start; k < c.end; k++) {
      const i = k * 7, node = objects[T[i]], path = T[i + 1];
      tracks.push(new TRACKS[path]((node.name || node.uuid) + '.' + PATHS[path],
        view(T[i + 3], T[i + 4]), view(T[i + 5], T[i + 6]), INTERP[T[i + 2]]));
    }
    return new THREE.AnimationClip(c.name, undefined, tracks);
  });
  return { scene, scenes: [scene], animations, asset: {}, parser: null, userData: {} };
}

// Promise<gltf-like {scene, animations} | null>; the buffer is transferred (unusable afterwards)
// and handed back in the result as .buffer when the fast path declines, for the fallback
export function parseAnimGlb(buffer) {
  return new Promise((resolve) => {
    let w;
    try { w = getWorker(); } catch { resolve({ fallback: buffer }); return; }
    const id = ++nextId;
    pending.set(id, (data) => {
      if (!data) { resolve(null); return; } // worker crashed: the buffer is lost, fetch again
      if (!data.desc) { resolve({ fallback: data.buffer }); return; }
      try { resolve(build(data.buffer, data.desc)); } catch { resolve({ fallback: data.buffer }); }
    });
    w.postMessage({ id, buffer }, [buffer]);
  });
}
