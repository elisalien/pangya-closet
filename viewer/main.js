import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { TGALoader } from 'three/addons/loaders/TGALoader.js';
import { DDSLoader } from 'three/addons/loaders/DDSLoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { procItems, buildProc, jewelTexture } from './extras.js?v=56';
import { decalUniforms, decalVertex, decalFragHead, decalFrag, marks, placeMarks, marksPanel, makeup, makeupPanel, MAKEUP } from './marks.js?v=13';
import { body, BODY_ZERO, bodySliders, bodyIsDefault, makeRig, applyBody, bodyRestore, bodyStretch, disposeBody } from './body.js?v=18';
import { createWorld } from './world.js?v=4';
import { exportModel, EXPORT_KINDS } from './export.js?v=7';

const SLOT_LABELS = {
  hair: 'Coiffure', hat: 'Chapeau', face: 'Visage', face_acc: 'Accessoire visage', top: 'Haut',
  bottom: 'Bas', tights: 'Collants', gloves: 'Gants', shoes: 'Chaussures', back: 'Dos (ailes, queue)', accessory: 'Accessoire',
  glasses: 'Lunettes', ears: 'Oreilles d\'animal', earrings: 'Boucles d\'oreilles', bracelets: 'Bracelets', piercings: 'Piercings',
};
// in zone order (Tête, Visage, Haut, Mains, Bas, Accessoires): arrow keys and the Ensemble list follow it
const SLOT_ORDER = ['hair', 'hat', 'ears', 'face', 'face_acc', 'glasses', 'earrings', 'piercings', 'top', 'gloves', 'bracelets', 'bottom', 'tights', 'shoes', 'back', 'accessory'];
// slots filled by extras.js (built in code, not from the game files)
const PROC_SLOTS = ['glasses', 'ears', 'earrings', 'piercings', 'bracelets'];
const BASE_LABELS = { ha: 'Cheveux', hb: 'Cheveux (arrière)', fc: 'Visage', ts: 'Haut', pv: 'Bas', hn: 'Mains',
  ft: 'Pieds', la: 'Cuisses', lb: 'Tibias', am: 'Bras', lg: 'Jambes', wr: 'Poignets' };

// motion labels come from manifest.motions ({name: {fr, group}}), built from data/i18n/motions.fr.json
const MOTION_GROUPS = ['Poses', 'Danses', 'Émotes lobby', 'Victoire et classement', 'Entrées', 'Réactions de jeu',
  'Swings et putts', 'Déplacements', 'Autres'];
const motionInfo = (name) => manifest.motions?.[name] || { fr: name, group: 'Autres' };
const itemName = (it) => it.fr || it.name;
const shortName = (c) => c.name.split(' (')[0];

const $ = (id) => document.getElementById(id);
const stage = $('stage');
let toastTimer;
// toast; action = { label, fn } adds a button (e.g. Annuler)
const status = (t, err = false, action = null) => {
  const el = $('status');
  el.querySelector('span').textContent = t;
  const b = el.querySelector('button');
  b.hidden = !action;
  if (action) { b.textContent = action.label; b.onclick = () => { el.classList.remove('show'); action.fn(); }; }
  el.classList.toggle('err', err);
  el.classList.toggle('act', !!action);
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), err ? 8000 : action ? 4500 : 2200);
};
const fail = (e) => { console.error(e); status('Erreur : ' + (e.message || e), true); };
const url = (p) => p.split('/').map(encodeURIComponent).join('/');

// ---------- performance presets ----------
// dpr: highest pixel ratio of the screen; aa: screen antialiasing (fixed when the page loads);
// shadow: shadow map size; soft: PCF soft shadows; screenFps: screen frame cap (0 = display rate);
// glass: blurred panels; msaa: Spout antialiasing samples; spoutScreen: what the screen shows while
// the Spout output runs (full render, full render capped at 30 i/s, or the Spout picture itself).
const PERF = {
  quality:  { dpr: 2,   aa: true,  shadow: 2048, soft: true,  screenFps: 0,  glass: true,  msaa: 4, spoutScreen: 'full',
    hint: 'Écran à la fréquence du moniteur, pleine résolution, ombres douces 2048, Spout antialiasé 4×.' },
  balanced: { dpr: 1.5, aa: true,  shadow: 1024, soft: false, screenFps: 60, glass: true,  msaa: 4, spoutScreen: 'reduced',
    hint: 'Écran 60 i/s max (30 i/s pendant Spout), résolution ×1,5 max, ombres 1024, Spout antialiasé 4×.' },
  light:    { dpr: 1,   aa: false, shadow: 512,  soft: false, screenFps: 30, glass: false, msaa: 0, spoutScreen: 'mirror',
    hint: 'Écran 30 i/s, résolution ×1, sans antialiasing ni flou des panneaux, ombres 512. Pendant Spout l\'écran affiche l\'image Spout (une seule image calculée).' },
};
const PERF_KEY = 'pangya-closet.perf';
const perfSaved = (() => { try { return JSON.parse(localStorage.getItem(PERF_KEY)) || {}; } catch { return {}; } })();
const perf = {
  name: PERF[new URLSearchParams(location.search).get('perf')] ? new URLSearchParams(location.search).get('perf')
    : PERF[perfSaved.name] ? perfSaved.name : 'balanced',
  spoutScreen: null,
};
perf.spoutScreen = ['full', 'reduced', 'mirror'].includes(perfSaved.spoutScreen) && perfSaved.name === perf.name
  ? perfSaved.spoutScreen : PERF[perf.name].spoutScreen;
const startAA = PERF[perf.name].aa; // the context's antialiasing cannot change without a reload

// ---------- renderer / scene ----------
// no preserveDrawingBuffer: captures read the canvas right after drawing it, in the same task
const renderer = new THREE.WebGLRenderer({ antialias: startAA, alpha: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, PERF[perf.name].dpr));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = PERF[perf.name].soft ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
// the shadow map is drawn once per frame (step), not once per render: the screen and the Spout
// output share it
renderer.shadowMap.autoUpdate = false;
renderer.shadowMap.needsUpdate = true;
stage.prepend(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(28, 1, 0.01, 1000);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;

const hemi = new THREE.HemisphereLight(0xffffff, 0x9aa6b8, 1.6);
const sun = new THREE.DirectionalLight(0xfff4e0, 2.2);
sun.castShadow = true;
sun.shadow.mapSize.setScalar(PERF[perf.name].shadow);
sun.shadow.bias = -0.0005;
const fill = new THREE.DirectionalLight(0xcfe0ff, 0.6);
const rim = new THREE.DirectionalLight(0xffffff, 0);
scene.add(hemi, sun, sun.target, fill, rim);

// ---------- lighting presets ----------
// dir = direction from the character toward the light (x right, y up, z toward the camera)
const LIGHTS = {
  day:       { sky: 0xffffff, ground: 0x9aa6b8, hemi: 1.6, sun: [0xfff4e0, 2.2, [0.8, 2, 1.2]], fill: [0xcfe0ff, 0.6, [-1, 0.5, -1]], rim: [0xffffff, 0, [0, 1, -2]] },
  golden:    { sky: 0xffd9a8, ground: 0x6a4a5a, hemi: 1.0, sun: [0xffb066, 2.8, [1.6, 0.6, 0.8]], fill: [0x7f8cff, 0.5, [-1, 0.4, 0.6]], rim: [0xffc58a, 1.6, [-0.6, 0.8, -2]] },
  studio:    { sky: 0xffffff, ground: 0xb9bfcc, hemi: 1.3, sun: [0xffffff, 2.0, [0.7, 1.4, 1.6]], fill: [0xffffff, 0.9, [-1.2, 0.6, 1]], rim: [0xffffff, 1.4, [0, 1.2, -2]] },
  backlight: { sky: 0xcfd8ff, ground: 0x3b3f55, hemi: 0.7, sun: [0xffffff, 3.4, [0.2, 1.2, -2]], fill: [0xbfcaff, 0.5, [0, 0.2, 1.5]], rim: [0xffe9d0, 2.2, [-1.4, 0.6, -1.2]] },
  night:     { sky: 0x4a5aa8, ground: 0x0d1024, hemi: 0.55, sun: [0x9fb4ff, 1.3, [-0.8, 1.6, 1]], fill: [0x3a2c6b, 0.4, [1, 0.3, 0.5]], rim: [0x9fe1ff, 2.0, [0.8, 0.8, -2]] },
  neon:      { sky: 0x6b5cff, ground: 0x200a2a, hemi: 0.6, sun: [0xff3ec9, 2.4, [1.6, 0.8, 0.8]], fill: [0x25e6ff, 2.2, [-1.6, 0.6, 0.6]], rim: [0xffffff, 1.0, [0, 1, -2]] },
};
const rig = { center: new THREE.Vector3(), h: 1 };
// the preset (or the World tab's edited rig) around rig.center, in world space (world.js)
function applyLighting() { world.applyLighting(); }

scene.add(fill.target, rim.target);
const ground = new THREE.Mesh(new THREE.CircleGeometry(1, 64), new THREE.ShadowMaterial({ opacity: 0.25 }));
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

// ---------- World tab: several characters in the scene, lighting editor (world.js) ----------
const world = createWorld({
  scene, camera, controls, renderer, LIGHTS, rig, ground, $, lights: { hemi, sun, fill, rim },
  get manifest() { return manifest; },
  getState: () => state,
  isActive: () => pane === 'world',
  status: (...a) => status(...a), fail: (e) => fail(e), markDirty: () => markDirty(),
  shortName: (c) => shortName(c), motionInfo: (n) => motionInfo(n),
  snapshot: () => snapshotState(),
  restore: (look) => restoreState(look),
  // equips done, then a moment for the fits and skin marks
  settle: async () => { while (pendingEquips) await new Promise((r) => setTimeout(r, 50)); await new Promise((r) => setTimeout(r, 400)); },
  loadClips: (char) => (char.animations ? loadGLB(char.animations).then((g) => g.animations) : Promise.resolve([])),
  bindPose: (root, char) => loadGLB(char.skeleton).then((g) => {
    const byName = new Map();
    root.traverse((o) => { if (!byName.has(o.name)) byName.set(o.name, o); });
    g.scene.traverse((o) => { const b = byName.get(o.name); if (b && o !== g.scene) { b.position.copy(o.position); b.quaternion.copy(o.quaternion); b.scale.copy(o.scale); } });
  }),
  toonRamp: () => toonRamp,
  pickPreset: (v) => pickOption('light', v),
  fitRig: () => { if (state) fitRig(state.root); },
  frameScene: () => { if (state) { fitRig(state.root); setView('full'); } },
});

window.__viewer = { scene, camera, controls, renderFrame, get state() { return state; }, get manifest() { return manifest; }, get blink() { return blink; }, equip: (...a) => equip(...a), loadCharacter: (c) => loadCharacter(c), headFit: (a, b) => headFit(a, b), tick: (dt) => { crossfadeLoop(); bodyRestore(state.rig); state.mixer.update(dt); ownerHairPose(); bodyStretch(state.rig); }, body }; // console debugging

// ---------- post-processing (photo effects) ----------
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.6, 0.5, 0.75);
composer.addPass(bloom);
// one pass for the screen-space looks: CRT, chromatic aberration, pixels, vignette, grain, colour
const fxPass = new ShaderPass({
  uniforms: {
    tDiffuse: { value: null }, uRes: { value: new THREE.Vector2(1, 1) }, uTime: { value: 0 },
    uCrt: { value: 0 }, uChroma: { value: 0 }, uPixel: { value: 0 }, uVignette: { value: 0 },
    uGrain: { value: 0 }, uSat: { value: 1 }, uWarm: { value: 0 },
  },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform vec2 uRes; uniform float uTime;
    uniform float uCrt, uChroma, uPixel, uVignette, uGrain, uSat, uWarm;
    varying vec2 vUv;
    float rand(vec2 c) { return fract(sin(dot(c, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      vec2 uv = vUv;
      if (uCrt > 0.0) { vec2 c = uv * 2.0 - 1.0; c *= 1.0 + uCrt * 0.12 * dot(c.yx, c.yx); uv = c * 0.5 + 0.5; }
      if (uPixel > 0.0) { float px = mix(1.0, 14.0, uPixel); vec2 g = uRes / px; uv = (floor(uv * g) + 0.5) / g; }
      float ca = (uChroma + uCrt * 0.35) * 0.006;
      vec2 d = (uv - 0.5) * ca;
      vec4 col = texture2D(tDiffuse, uv);
      col.r = texture2D(tDiffuse, uv + d).r;
      col.b = texture2D(tDiffuse, uv - d).b;
      if (uCrt > 0.0) {
        float scan = 0.5 + 0.5 * sin(uv.y * uRes.y * 3.14159);
        col.rgb *= mix(1.0, 0.72 + 0.28 * scan, uCrt);
        float m = mod(gl_FragCoord.x, 3.0);
        vec3 mask = m < 1.0 ? vec3(1.0, 0.75, 0.75) : m < 2.0 ? vec3(0.75, 1.0, 0.75) : vec3(0.75, 0.75, 1.0);
        col.rgb *= mix(vec3(1.0), mask * 1.15, uCrt * 0.6);
        if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) col = vec4(0.0, 0.0, 0.0, 1.0);
      }
      float l = dot(col.rgb, vec3(0.299, 0.587, 0.114));
      col.rgb = mix(vec3(l), col.rgb, uSat);
      col.rgb += uWarm * vec3(0.06, 0.01, -0.06);
      vec2 v = vUv - 0.5;
      col.rgb *= 1.0 - uVignette * smoothstep(0.25, 0.85, length(v) * 1.25);
      col.rgb += (rand(vUv * uRes + uTime) - 0.5) * uGrain * 0.18;
      gl_FragColor = col;
    }`,
});
composer.addPass(fxPass);
composer.addPass(new OutputPass());

// effects shown in the Ambiance tab: [id, label, default amount]
const FX = [
  ['bloom', 'Bloom', 0.6], ['crt', 'CRT', 0.7], ['chroma', 'Aberration chromatique', 0.5],
  ['vignette', 'Vignette', 0.6], ['grain', 'Grain', 0.4], ['pixel', 'Pixel art', 0.35],
  ['sat', 'Désaturation', 0.6], ['warm', 'Tons chauds', 0.6],
];
const fxState = Object.fromEntries(FX.map(([id, , v]) => [id, { on: false, amount: v }]));
function applyFx() {
  const a = (id) => (fxState[id].on ? fxState[id].amount : 0);
  bloom.enabled = fxState.bloom.on;
  bloom.strength = fxState.bloom.amount * 1.6;
  // bloom alone: skip the screen-space pass (3 texture reads per pixel for nothing)
  fxPass.enabled = FX.some(([id]) => id !== 'bloom' && fxState[id].on);
  const u = fxPass.uniforms;
  u.uCrt.value = a('crt'); u.uChroma.value = a('chroma'); u.uPixel.value = a('pixel');
  u.uVignette.value = a('vignette'); u.uGrain.value = a('grain');
  u.uSat.value = 1 - a('sat'); u.uWarm.value = a('warm');
}
const fxActive = () => Object.values(fxState).some((f) => f.on);
function renderFrame() {
  // selection ring and light bulbs of the World tab: on screen only, never in captures
  world.helpers(pane === 'world' && !document.body.classList.contains('photo'));
  if (fxActive()) {
    fxPass.uniforms.uTime.value = performance.now() / 1000 % 100;
    composer.render();
  } else {
    renderer.render(scene, camera);
  }
}

function resize() {
  markDirty();
  spout.mirrorStale = true; // the canvas is cleared when its size changes
  const { clientWidth: w, clientHeight: h } = stage;
  renderer.setSize(w, h, false);
  composer.setPixelRatio(renderer.getPixelRatio());
  composer.setSize(w, h);
  fxPass.uniforms.uRes.value.set(w * renderer.getPixelRatio(), h * renderer.getPixelRatio());
  camera.aspect = w / h;
  const panel = document.getElementById('panel');
  const shift = !document.body.classList.contains('photo') && panel && w > 900 ? panel.getBoundingClientRect().right / 2 : 0;
  if (shift) camera.setViewOffset(w, h, -shift, 0, w, h); else camera.clearViewOffset();
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);

// ---------- frame pacing ----------
// true when a frame is due for a target rate (0 = every tick). Keeps the average rate exact on a
// display faster than the target (144 Hz -> 60 i/s) instead of rounding up to whole ticks.
function paced(pace, now, fps) {
  if (!fps) return true;
  const iv = 1000 / fps;
  if (now < pace.next - 2) return false;
  pace.next = now - pace.next > iv ? now + iv : pace.next + iv;
  return true;
}
// The screen is only redrawn when something can have changed: animation playing, camera moving,
// a control touched in the last 0.6 s, a time-based effect (grain, CRT), or 5 times a second
// anyway (textures that finish loading, etc.).
const screenPace = { next: 0, last: 0, dirtyUntil: 0, frames: 0 };
function markDirty() { screenPace.dirtyUntil = performance.now() + 600; }
controls.addEventListener('change', markDirty);
for (const ev of ['pointerdown', 'pointerup', 'wheel', 'input', 'change', 'click', 'keydown']) {
  addEventListener(ev, markDirty, { capture: true, passive: true });
}
function screenWanted(now) {
  const live = (state?.action && !state.action.paused) || world.animating() || now < screenPace.dirtyUntil
    || fxState.grain.on || fxState.crt.on || now - screenPace.last > 200;
  if (!live) return false;
  let fps = PERF[perf.name].screenFps;
  if (spout.on && perf.spoutScreen === 'reduced') fps = Math.min(fps || 30, 30);
  return paced(screenPace, now, fps);
}

// ---------- Spout output (local only: tools/serve.py relays the frames to a Spout sender) ----------
// The Spout picture is rendered on its own: fixed size, no panel offset, transparent background
// kept as alpha, same camera and photo effects as the screen.
const spout = {
  on: false, ws: null, socks: [], seq: 0, w: 1920, h: 1080, fps: 30, pace: { next: 0 }, buf: null, port: 0, name: '', ms: 0,
  sent: 0, dropped: 0, rendered: 0, rt: null, composer: null, bloom: null, fx: null, msaa: 0, mirrorStale: true,
  camera: new THREE.PerspectiveCamera(28, 16 / 9, 0.01, 1000),
  // async readback (WebGL2 pixel buffers + fences) unless ?readback=sync
  async: new URLSearchParams(location.search).get('readback') !== 'sync',
};
function spoutSetup() {
  const { w, h } = spout;
  spout.composer?.dispose();
  spout.rt?.dispose();
  spout.msaa = PERF[perf.name].msaa;
  // half float keeps the bloom and the colour effects free of banding; msaa = antialiasing
  spout.rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: spout.msaa });
  spout.composer = new EffectComposer(renderer, spout.rt);
  spout.composer.renderToScreen = false;
  spout.composer.setPixelRatio(1);
  spout.composer.addPass(new RenderPass(scene, spout.camera));
  spout.bloom = new UnrealBloomPass(new THREE.Vector2(w, h), 0.6, 0.5, 0.75);
  spout.composer.addPass(spout.bloom);
  spout.fx = new ShaderPass(fxPass.material); // shares the uniforms of the screen effects
  spout.composer.addPass(spout.fx);
  // no OutputPass: the sRGB conversion is done by the copy into the 8-bit target (spoutOut)
  spout.composer.setSize(w, h);
  spout.buf = new Uint8Array(w * h * 4 + HEADER);
  const dv = new DataView(spout.buf.buffer);
  dv.setUint32(0, w, true);
  // height flags: bit 31 = rows top row first (Spout does not flip them), bit 30 = a frame number
  // follows (frames travel on several sockets, the server keeps them in order)
  dv.setUint32(4, (h | 0xC0000000) >>> 0, true);
  readbackReset();
  spout.mirrorStale = true;
}
const HEADER = 12;
// Frames go out on SOCKETS connections in turn: one WebSocket carries about 30 frames of 1080p a
// second from Chrome, two carry the 60.
const SOCKETS = 2;
const spoutFree = () => spout.socks.find((w) => w.readyState === 1 && w.bufferedAmount === 0);
function spoutSend() {
  const ws = spoutFree();
  new DataView(spout.buf.buffer).setUint32(8, ++spout.seq >>> 0, true);
  ws.send(spout.buf);
  spout.sent++;
}
// Returns true when a new Spout picture was rendered.
function spoutFrame(now) {
  const ws = spoutFree();
  if (!spout.on || !spout.composer) return false;
  // previous frame still on its way, or every pixel buffer still waiting for the GPU: wait for the
  // next tick (never queue). The time slot is kept: skipping it would halve the rate as soon as one
  // send takes longer than a frame.
  if (!ws || readback.held
      || (spout.async && !readback.free.length && readback.size === spout.w * spout.h * 4)) return false;
  if (!paced(spout.pace, now, spout.fps)) return false;
  const t0 = performance.now();
  const cam = spout.camera;
  cam.position.copy(camera.position);
  cam.quaternion.copy(camera.quaternion);
  cam.fov = camera.fov; cam.near = camera.near; cam.far = camera.far;
  cam.aspect = spout.w / spout.h;
  cam.updateProjectionMatrix();
  spout.bloom.enabled = bloom.enabled;
  spout.bloom.strength = bloom.strength;
  spout.fx.enabled = fxPass.enabled;
  const u = fxPass.uniforms;
  const res = u.uRes.value.clone();
  u.uRes.value.set(spout.w, spout.h);
  spout.composer.render();
  u.uRes.value.copy(res);
  // after the last pass the picture is in readBuffer (linear, half float)
  spoutOut(spout.composer.readBuffer);
  if (spout.async) readbackStart();
  else {
    renderer.readRenderTargetPixels(spoutCopy.rt, 0, 0, spout.w, spout.h, spout.buf.subarray(HEADER));
    spoutSend();
  }
  spout.ms = spout.ms * 0.9 + (performance.now() - t0) * 0.1; // CPU cost of render + readback, smoothed
  spout.rendered++;
  return true;
}
// Linear half float -> sRGB 8-bit, upside down (readPixels returns the bottom row first, so the
// rows come out top first and Spout has nothing to flip).
const spoutCopy = { rt: null, quad: null };
function spoutOut(src) {
  const { w, h } = spout;
  if (!spoutCopy.rt || spoutCopy.rt.width !== w || spoutCopy.rt.height !== h) {
    spoutCopy.rt?.dispose();
    spoutCopy.rt = new THREE.WebGLRenderTarget(w, h);
    spoutCopy.quad ||= new FullScreenQuad(new THREE.ShaderMaterial({
      uniforms: { t: { value: null } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `uniform sampler2D t; varying vec2 vUv;
        void main() {
          vec4 c = texture2D(t, vec2(vUv.x, 1.0 - vUv.y));
          vec3 s = mix(c.rgb * 12.92, 1.055 * pow(max(c.rgb, 0.0), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c.rgb));
          gl_FragColor = vec4(s, c.a);
        }`,
      depthTest: false, depthWrite: false,
    }));
  }
  spoutCopy.quad.material.uniforms.t.value = src.texture;
  const prev = renderer.getRenderTarget();
  renderer.setRenderTarget(spoutCopy.rt);
  spoutCopy.quad.render(renderer);
  renderer.setRenderTarget(prev);
}
// Asynchronous readback: readPixels into a pixel buffer, then a fence. The bytes are collected on a
// later tick (spoutPump) once the GPU is done, so the page never waits for the GPU (a synchronous
// readPixels stalls the whole pipeline every frame). Our own ticks drive it: no setTimeout polling,
// which Chrome slows to 1/s in a minimized window. Costs one Spout frame of latency.
const readback = { pbos: [], free: [], pending: [], size: 0, held: null };
function readbackReset() {
  const gl = renderer.getContext();
  readback.pending.forEach((p) => gl.deleteSync(p.sync));
  readback.pbos.forEach((b) => gl.deleteBuffer(b));
  readback.pbos = []; readback.free = []; readback.pending = []; readback.size = 0; readback.held = null;
}
function readbackStart() {
  const gl = renderer.getContext();
  const { w, h } = spout;
  if (readback.size !== w * h * 4) {
    readbackReset();
    readback.size = w * h * 4;
    for (let i = 0; i < 3; i++) {
      const b = gl.createBuffer();
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, b);
      gl.bufferData(gl.PIXEL_PACK_BUFFER, readback.size, gl.STREAM_READ);
      readback.pbos.push(b); readback.free.push(b);
    }
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
  }
  const b = readback.free.pop();
  const prev = renderer.getRenderTarget();
  renderer.setRenderTarget(spoutCopy.rt);
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, b);
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, 0);
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
  renderer.setRenderTarget(prev);
  readback.pending.push({ b, sync: gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) });
  gl.flush();
}
// Sends the newest finished readback (older finished ones are skipped: Spout only wants the latest).
// While the socket is still busy with the previous frame, the finished one is held for a later tick.
function spoutPump() {
  const gl = renderer.getContext();
  let ready = readback.held;
  while (readback.pending.length) {
    const p = readback.pending[0];
    if (gl.clientWaitSync(p.sync, 0, 0) === gl.TIMEOUT_EXPIRED) break;
    readback.pending.shift();
    gl.deleteSync(p.sync);
    if (ready) { readback.free.push(ready.b); spout.dropped++; }
    ready = p;
  }
  readback.held = null;
  if (!ready) return;
  if (!spout.on || !spout.socks.some((w) => w.readyState === 1)) { readback.free.push(ready.b); return; }
  if (!spoutFree()) { readback.held = ready; return; }
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, ready.b);
  gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, spout.buf, HEADER, readback.size);
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
  spoutSend();
  readback.free.push(ready.b);
}
// "Aperçu Spout": the screen shows the Spout picture (fitted beside the panel) instead of rendering
// the scene a second time.
let mirrorQuad = null;
function drawMirror() {
  if (!spoutCopy.rt) return;
  spout.mirrorStale = false;
  mirrorQuad ||= new FullScreenQuad(new THREE.ShaderMaterial({
    uniforms: { t: { value: null } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: 'uniform sampler2D t; varying vec2 vUv; void main() { gl_FragColor = texture2D(t, vec2(vUv.x, 1.0 - vUv.y)); }',
    depthTest: false, depthWrite: false,
  }));
  const { clientWidth: W, clientHeight: H } = stage;
  const panel = $('panel');
  const left = !document.body.classList.contains('photo') && panel && W > 900 ? panel.getBoundingClientRect().right : 0;
  const aw = W - left, s = Math.min(aw / spout.w, H / spout.h);
  const w = spout.w * s, h = spout.h * s;
  renderer.setRenderTarget(null);
  renderer.setViewport(0, 0, W, H);
  renderer.clear();
  renderer.setViewport(left + (aw - w) / 2, (H - h) / 2, w, h);
  mirrorQuad.material.uniforms.t.value = spoutCopy.rt.texture;
  mirrorQuad.render(renderer);
  renderer.setViewport(0, 0, W, H);
}
function spoutUi() {
  const b = $('spout');
  b.classList.toggle('live', spout.on && spout.ws?.readyState === 1);
  b.title = spout.on ? `Spout « ${spout.name} » : ${spout.w}×${spout.h} ${spout.fps} i/s (cliquer pour arrêter)` : 'Sortie Spout temps réel';
  $('spout-on').checked = spout.on;
}
// When the tab is hidden or the window minimized, Chrome stops requestAnimationFrame and slows
// timers to 1/s. A worker's timer keeps running: its ticks drive the animation and the Spout
// output until the tab is visible again.
let spoutTicker = null;
let lastRaf = 0;
function spoutTick(run) {
  if (!spoutTicker) {
    const src = 'let id; onmessage = (e) => { clearInterval(id); if (e.data > 0) id = setInterval(() => postMessage(0), e.data); };';
    spoutTicker = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
    // rAF silent for 100 ms (hidden, minimized or occluded window): the worker drives the frames
    spoutTicker.onmessage = () => { const now = performance.now(); if (now - lastRaf > 100) step(now, false); };
  }
  spoutTicker.postMessage(run ? Math.max(4, Math.floor(1000 / spout.fps / 2)) : 0);
}
function spoutStart() {
  if (spout.on) return;
  spout.on = true;
  spoutTick(true);
  spoutSetup();
  // one session id for the sockets of this output: the server closes the other viewers' ones
  const session = Math.random().toString(36).slice(2);
  spout.seq = 0;
  spout.socks = Array.from({ length: SOCKETS }, () => {
    const ws = new WebSocket(`ws://127.0.0.1:${spout.port}/?session=${session}`);
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => {
      if (ws === spout.ws) status(`Spout « ${spout.name} » actif (${spout.w}×${spout.h})`);
      spoutUi();
    };
    ws.onclose = (e) => {
      if (!spout.socks.includes(ws)) return;
      if (e.code === 4000) status('Spout : une autre fenêtre envoie maintenant');
      else if (spout.on && !spout.restarting) status('Spout : connexion perdue avec tools/serve.py', true);
      spoutStop();
    };
    return ws;
  });
  spout.ws = spout.socks[0];
  spoutUi();
}
function spoutStop() {
  spout.on = false;
  if (spoutTicker) spoutTick(false);
  const socks = spout.socks;
  spout.socks = [];
  spout.ws = null;
  socks.forEach((ws) => ws.close());
  // free the GPU buffers of the output
  readbackReset();
  spout.composer?.dispose(); spout.composer = null;
  spout.rt?.dispose(); spout.rt = null;
  markDirty();
  spoutUi();
}
async function spoutInit() {
  let info = {};
  try { info = await fetch('/api/spout', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : {})); } catch { /* static server */ }
  if (!info.spout) return; // no Spout relay (python -m http.server or the public site): keep the controls hidden
  spout.port = info.port;
  spout.name = info.name;
  Object.assign(window.__viewer, { spout, spoutFrame, renderFrame }); // console debugging
  document.body.classList.add('has-spout');
  $('spout').onclick = () => (spout.on ? spoutStop() : spoutStart());
  $('spout-on').onchange = (e) => (e.target.checked ? spoutStart() : spoutStop());
  const applySize = () => {
    const [w, h] = $('spout-size').value.split('x').map(Number);
    spout.w = w; spout.h = h;
    if (spout.on) spoutSetup();
    spoutUi();
  };
  $('spout-size').onchange = applySize;
  $('spout-fps').onchange = () => { spout.fps = +$('spout-fps').value; if (spout.on) spoutTick(true); spoutUi(); };
  $('spout-screen').onchange = () => { perf.spoutScreen = $('spout-screen').value; savePerf(); markDirty(); spout.mirrorStale = true; };
  pickOption('spout-screen', perf.spoutScreen);
  setInterval(spoutStats, 1000);
  applySize();
  spout.fps = +$('spout-fps').value;
  $('server-restart').onclick = restartServer;
  // viewer/?spout=1 (launch.ps1 -Spout): start the output right away
  const q = new URLSearchParams(location.search);
  if (q.get('size')) pickOption('spout-size', q.get('size')); // e.g. 1280x720
  if (q.get('fps')) pickOption('spout-fps', q.get('fps'));
  if (q.get('spout') === '1') spoutStart();
}
// one line of measures under the Spout settings, once a second
const stats = { screen: 0, sent: 0, dropped: 0, t: performance.now() };
async function spoutStats() {
  const now = performance.now(), dt = (now - stats.t) / 1000;
  const screenFps = (screenPace.frames - stats.screen) / dt;
  const sentFps = (spout.sent - stats.sent) / dt, dropped = spout.dropped - stats.dropped;
  Object.assign(stats, { screen: screenPace.frames, sent: spout.sent, dropped: spout.dropped, t: now });
  const el = $('spout-stats');
  if (!el || document.hidden) return;
  let text = `Écran ${Math.round(screenFps)} i/s`;
  if (spout.on) {
    text += ` · Spout ${Math.round(sentFps)} i/s, ${dropped} sautées · ${spout.ms.toFixed(1)} ms`;
    try {
      const info = await fetch('/api/spout', { cache: 'no-store' }).then((r) => r.json());
      if (info.fps != null) text += ` · sender ${Math.round(info.fps)} i/s`;
    } catch { /* server restarting */ }
  }
  el.textContent = text;
}
// Asks tools/serve.py to relaunch itself (new process, new Spout sender), waits for it,
// then resumes the Spout output if it was on.
async function restartServer() {
  const b = $('server-restart');
  if (spout.restarting) return;
  const wasOn = spout.on;
  spout.restarting = true;
  b.disabled = true;
  b.textContent = 'Redémarrage…';
  try {
    spoutStop();
    const r = await fetch('/api/restart', { method: 'POST' });
    if (!r.ok) throw new Error(`le serveur a refusé (${r.status})`);
    await new Promise((res) => setTimeout(res, 800));
    let info = null;
    for (let i = 0; i < 60 && !info?.ready; i++) {
      try { info = await fetch('/api/spout', { cache: 'no-store' }).then((x) => (x.ok ? x.json() : null)); } catch { info = null; }
      if (!info?.ready) await new Promise((res) => setTimeout(res, 250));
    }
    if (!info?.ready) throw new Error(info ? `Spout indisponible : ${info.error || 'port occupé'}` : 'le serveur ne répond plus : relance launch.ps1');
    spout.port = info.port;
    spout.name = info.name;
    status('Serveur redémarré');
    if (wasOn) spoutStart();
  } catch (e) {
    fail(e);
  } finally {
    spout.restarting = false;
    b.disabled = false;
    b.textContent = 'Redémarrer le serveur';
  }
}

function gradientTexture(top, bottom) {
  const c = document.createElement('canvas');
  c.width = 2; c.height = 256;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, top); grad.addColorStop(1, bottom);
  g.fillStyle = grad; g.fillRect(0, 0, 2, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const SKY = gradientTexture('#5fa8f0', '#d9efff');
const STUDIO = gradientTexture('#4a4f59', '#23262c');

function applyBackground() {
  const v = $('bg').value;
  stage.style.background = '';
  renderer.setClearAlpha(1);
  ground.material.dispose();
  if (v === 'sky') {
    scene.background = SKY;
    ground.material = new THREE.MeshLambertMaterial({ color: 0x6fbf4a });
  } else {
    scene.background = v === 'studio' ? STUDIO : v === 'transparent' ? null : new THREE.Color(v);
    ground.material = new THREE.ShadowMaterial({ opacity: 0.25 });
    if (v === 'transparent') {
      renderer.setClearAlpha(0);
      stage.style.background = 'repeating-conic-gradient(#f4e6ec 0 25%, #fff 0 50%) 0 0/20px 20px';
    }
  }
  ground.visible = $('shadow').checked || v === 'sky';
  sun.castShadow = $('shadow').checked;
}

// ---------- loaders / caches ----------
const gltfLoader = new GLTFLoader();
const texLoaders = { tga: new TGALoader(), dds: new DDSLoader(), def: new THREE.TextureLoader() };
const gltfCache = new Map();
const texCache = new Map();
const loadGLB = (u) => { if (!gltfCache.has(u)) gltfCache.set(u, gltfLoader.loadAsync(url(u))); return gltfCache.get(u); };

function loadTexture(path) {
  if (!path) return null;
  if (!texCache.has(path)) {
    const ext = path.split('.').pop().toLowerCase();
    const loader = texLoaders[ext] || texLoaders.def;
    const tex = loader.load(url(path), undefined, undefined, () => console.warn('texture manquante', path));
    tex.flipY = false; // PangYa UVs use a top-left origin, like glTF
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    texCache.set(path, tex);
  }
  return texCache.get(path);
}

// texture name in a model or in Part.iff -> [file, mask]
function findTexture(name, folder) {
  if (!name) return null;
  const n = name.toLowerCase();
  const T = manifest.textures;
  return T[`${folder}/${n}`] || T[`${folder}/${n}.jpg`] || T[n] || T[n + '.jpg'] || null;
}

const toonRamp = (() => {
  const d = new Uint8Array([90, 170, 255]);
  const t = new THREE.DataTexture(d, 3, 1, THREE.RedFormat);
  t.minFilter = t.magFilter = THREE.NearestFilter; t.needsUpdate = true;
  return t;
})();

// ---------- recolor ----------
// One tint per color group, shared by every material of the group:
// 'skin' (all skin textures), 'hair' (all hair textures), else the texture name.
const tints = new Map();
function tintKey(texName) {
  const n = (texName || 'none').toLowerCase();
  if (n.includes('skin')) return 'skin';
  if (n.includes('hair')) return 'hair';
  return n;
}
function tintFor(key) {
  // base: the garment's dominant colour (sRGB), measured on its texture; x < 0 = not measured yet
  if (!tints.has(key)) tints.set(key, { color: { value: new THREE.Color('#ff3366') }, amount: { value: 0 }, hex: '#ff3366', base: { value: new THREE.Vector3(-1, 0, 0) } });
  return tints.get(key);
}
// Eye colors: one per side (heterochromia). Side = sign of the bind-pose X of the vertex,
// so it also works for faces whose texture holds one mirrored eye.
const eyeTint = {
  linked: true,
  sides: [0, 1].map(() => ({ color: { value: new THREE.Color('#58b4ff') }, amount: { value: 0 }, hex: '#58b4ff' })),
};
// Skin tone: every texel close to the character's skin colour (skin textures, but also the
// flat skin patches painted inside hair and clothing textures) is multiplied by target/ref.
// The same test keeps those patches out of the hair and clothing tints.
const skinTone = {
  ref: { value: new THREE.Vector3(0.98, 0.78, 0.63) }, // sRGB, measured per character
  target: { value: new THREE.Vector3(0.98, 0.78, 0.63) },
  amount: { value: 0 },
  hex: null,
};
const SKIN_PRESETS = [
  ['Porcelaine', '#f7e1d3'], ['Ivoire', '#f1d0b8'], ['Rosé', '#eabda3'], ['Beige', '#e2b48e'],
  ['Doré', '#d8a574'], ['Miel', '#c68e5f'], ['Olive', '#b48558'], ['Caramel', '#a26c45'],
  ['Ambre', '#8d5a37'], ['Cacao', '#74452a'], ['Ébène', '#5a3420'], ['Profond', '#3f2416'],
];
// most frequent colour of the character's hand / face texture = its base skin colour
function measureSkin() {
  const piece = state.base.hn || state.base.fc;
  const map = piece?.meshes.flatMap((m) => [].concat(m.material)).find((x) => x.map?.image)?.map;
  const img = map?.image;
  if (!img || !img.width) return;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0, 64, 64);
  const d = g.getImageData(0, 0, 64, 64).data;
  const bins = new Map();
  for (let i = 0; i < d.length; i += 4) {
    const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    if (lum < 120) continue;
    const k = (d[i] >> 3) << 10 | (d[i + 1] >> 3) << 5 | (d[i + 2] >> 3);
    bins.set(k, (bins.get(k) || 0) + 1);
  }
  let best = -1, n = 0;
  bins.forEach((v, k) => { if (v > n) { n = v; best = k; } });
  if (best < 0) return;
  const ch = (sh) => (((best >> sh) & 31) * 8 + 4) / 255;
  skinTone.ref.value.set(ch(10), ch(5), ch(0));
}

// Nail polish (sRGB). Nails come from data/nails masks (tools/nail_masks.py).
const polish = { color: { value: new THREE.Vector3(0.8, 0.1, 0.2) }, amount: { value: 0 }, hex: null };
const POLISH_PRESETS = [
  ['Nude', '#d9a796'], ['Rose pâle', '#f3b7c6'], ['Rose', '#ec5c95'], ['Corail', '#f26b5b'], ['Rouge', '#c8102e'],
  ['Bordeaux', '#6d1a2c'], ['Prune', '#5b2a4d'], ['Lavande', '#b9a3e3'], ['Bleu nuit', '#1f2d5c'], ['Menthe', '#9fe3c9'],
  ['Doré', '#d4af37'], ['Blanc', '#f4f1ee'], ['Noir', '#141414'],
];
let nailIndex = {};
function nailMask(texName, folder) {
  const n = (texName || '').toLowerCase();
  const u = nailIndex[`${folder}/${n}`] || Object.entries(nailIndex).find(([k]) => k.endsWith('/' + n))?.[1];
  if (!u) return null;
  const t = loadTexture(u);
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

function irisMask(texName, folder) {
  const u = manifest.eyes?.[`${folder}/${(texName || '').toLowerCase()}`];
  if (!u) return null;
  const t = loadTexture(u);
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

// Overlay blend of the texture luminance with the tint: keeps shading and texture detail.
function addTint(material, key, iris, nail) {
  const t = tintFor(key);
  // textures that are mostly skin (body, hands, face): looser skin test
  const skinTex = key === 'skin' || /face|body|skin|_fc|_hn/i.test(material.userData.texName || '');
  material.userData.tintKey = key;
  material.userData.eye = !!iris;
  material.userData.irisTex = iris || null;
  material.userData.nail = !!nail;
  // pieces of another character's hair (combos): recoloured to the wearer's own hair colour
  // (uMatch, alpha = on) unless the hair tint is set
  const match = key === 'hair' ? material.userData.match : null;
  material.onBeforeCompile = (sh) => {
    if (match) sh.uniforms.uMatch = match;
    sh.uniforms.uTint = t.color;
    sh.uniforms.uTintAmt = t.amount;
    sh.uniforms.uTintBase = t.base;
    sh.uniforms.uSkinRef = skinTone.ref;
    sh.uniforms.uSkinTarget = skinTone.target;
    sh.uniforms.uSkinAmt = skinTone.amount;
    if (nail) Object.assign(sh.uniforms, { uNail: { value: nail }, uPolish: polish.color, uPolishAmt: polish.amount });
    // skin marks and stickers (marks.js), projected in bind-pose space
    Object.assign(sh.uniforms, decalUniforms);
    const ht = tintFor('hair');
    sh.uniforms.uBrowHair = ht.color; // eyebrows take the hair tint
    sh.uniforms.uBrowAmt = ht.amount;
    sh.vertexShader = decalVertex(sh.vertexShader);
    let eyeCode = '';
    if (iris) {
      const [a, b] = eyeTint.sides;
      Object.assign(sh.uniforms, { uIris: { value: iris }, uEyeA: a.color, uEyeAAmt: a.amount, uEyeB: b.color, uEyeBAmt: b.amount });
      sh.vertexShader = 'varying float vSideX;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvSideX = position.x;');
      eyeCode = `
      #ifdef USE_MAP
      {
        vec2 irisTex = texture2D(uIris, vMapUv).rg;
        float im = irisTex.r;
        bool sa = vSideX > 0.0;
        vec3 ec = sa ? uEyeA : uEyeB;
        float ea = (sa ? uEyeAAmt : uEyeBAmt) * im;
        // Replace the iris colour: each pixel keeps its brightness relative to the iris mean
        // (green channel of the mask), so a dark brown iris takes a pale blue as well as a black one.
        // Pupils and lines stay dark, highlights stay white.
        vec3 s0 = pow(max(diffuseColor.rgb, 0.0), vec3(1.0 / 2.2));
        float rel = dot(s0, vec3(0.299, 0.587, 0.114)) / max(irisTex.g, 0.06);
        vec3 tg = pow(ec, vec3(1.0 / 2.2));
        vec3 h = rel <= 1.0 ? tg * pow(rel, 0.9) : tg * (1.0 + (rel - 1.0) * 0.7) + (rel - 1.0) * 0.1;
        float hl = dot(h, vec3(0.299, 0.587, 0.114));
        float hx = max(h.r, max(h.g, h.b));
        if (hx > 1.0) h = hl + (h - hl) * (1.0 - min(hl, 1.0)) / max(hx - hl, 1e-4);
        vec3 o = pow(clamp(h, 0.0, 1.0), vec3(2.2));
        diffuseColor.rgb = mix(diffuseColor.rgb, o, ea);
      }
      #endif`;
    }
    sh.fragmentShader = `uniform vec3 uTint;
uniform float uTintAmt;
uniform vec3 uTintBase;
uniform vec3 uSkinRef;
uniform vec3 uSkinTarget;
uniform float uSkinAmt;
// 0..1: how much a texel (sRGB) looks like the character's skin. Chromaticity must be close;
// brightness may drop to shadowed skin but not to dark hair. loose = skin textures (shaded, blush).
vec3 rgb2hsv(vec3 c) {
  vec4 K = vec4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
  vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
  vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
  float d = q.x - min(q.w, q.y);
  return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + 1e-10)), d / (q.x + 1e-10), q.x);
}
vec3 hsv2rgb(vec3 c) {
  vec3 p = abs(fract(c.xxx + vec3(1.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0);
  return c.z * clamp(p - 1.0, 0.0, 1.0);
}
float hueOf(vec3 c) {
  float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b)), d = mx - mn;
  if (d < 1e-4) return 0.0;
  float h = mx == c.r ? mod((c.g - c.b) / d, 6.0) : mx == c.g ? (c.b - c.r) / d + 2.0 : (c.r - c.g) / d + 4.0;
  return h * 60.0;
}
float skinWeight(vec3 s, bool loose) {
  if (loose) {
    // skin textures: everything with a skin-like hue (pale highlights, blush, shadows),
    // except the near-white sclera / highlights and the dark lines
    float mx = max(s.r, max(s.g, s.b));
    float sat = (mx - min(s.r, min(s.g, s.b))) / max(mx, 1e-4);
    float dh = abs(mod(hueOf(s) - hueOf(uSkinRef) + 180.0, 360.0) - 180.0);
    float lr = (s.r + s.g + s.b) / (uSkinRef.r + uSkinRef.g + uSkinRef.b);
    return (1.0 - smoothstep(22.0, 38.0, dh)) * smoothstep(0.05, 0.1, sat) * smoothstep(0.12, 0.3, lr);
  }
  float sum = s.r + s.g + s.b;
  vec3 n = s / max(sum, 1e-4);
  vec3 nr = uSkinRef / (uSkinRef.r + uSkinRef.g + uSkinRef.b);
  float dc = length(n - nr);
  float lr = sum / (uSkinRef.r + uSkinRef.g + uSkinRef.b);
  float a = loose ? 0.06 : 0.03;
  // saturation relative to the skin: keeps off-white fabric (cream shadows of a white shirt)
  // out when the skin itself is pale
  float sat = (max(s.r, max(s.g, s.b)) - min(s.r, min(s.g, s.b))) / max(max(s.r, max(s.g, s.b)), 1e-4);
  float rsat = (max(uSkinRef.r, max(uSkinRef.g, uSkinRef.b)) - min(uSkinRef.r, min(uSkinRef.g, uSkinRef.b))) / max(uSkinRef.r, max(uSkinRef.g, uSkinRef.b));
  float sr = sat / max(rsat, 1e-3);
  return (1.0 - smoothstep(a, a + 0.035, dc)) * smoothstep(loose ? 0.25 : 0.62, loose ? 0.45 : 0.75, lr) * (1.0 - smoothstep(1.25, 1.45, lr))
    * smoothstep(0.5, 0.7, sr) * (1.0 - smoothstep(loose ? 2.2 : 1.7, loose ? 2.8 : 2.1, sr))
    // same hue as the skin (blond hair is close in chromaticity but more yellow)
    * (1.0 - smoothstep(9.0, 16.0, abs(mod(hueOf(s) - hueOf(uSkinRef) + 180.0, 360.0) - 180.0)));
}
`
      + (match ? 'uniform vec4 uMatch;\n' : '')
      + (nail ? 'uniform sampler2D uNail;\nuniform vec3 uPolish;\nuniform float uPolishAmt;\n' : '')
      + (iris ? 'uniform sampler2D uIris;\nuniform vec3 uEyeA;\nuniform float uEyeAAmt;\nuniform vec3 uEyeB;\nuniform float uEyeBAmt;\nvarying float vSideX;\n' : '')
      + decalFragHead
      + sh.fragmentShader.replace(
        '#include <map_fragment>',
        `#include <map_fragment>
      {
        vec3 srgb = pow(max(diffuseColor.rgb, 0.0), vec3(1.0 / 2.2));
        float sw = skinWeight(srgb, ${skinTex ? 'true' : 'false'});
        float hairSkin = 0.0;
        float swBase = sw; // skin test alone, before the hair texture's skin patches
        ${key === 'hair' ? `
        #ifdef USE_MAP
        // hair textures paint the nape / sideburn roots fading into skin (Kaz). Those texels are
        // brighter than the hair's average, so the hair tint turned them into near-white
        // highlights. A texel closer in chromaticity to the skin than to the hair's own average
        // colour, and about as bright as the skin, is skin: it keeps out of the hair tint and
        // takes the skin tone. Blond hair stays hair: its texels sit near the hair average.
        {
          vec3 hav = pow(max(textureLod(map, vec2(0.5), 12.0).rgb, 0.0), vec3(1.0 / 2.2));
          vec3 cn = srgb / max(srgb.r + srgb.g + srgb.b, 1e-4);
          vec3 cs = uSkinRef / (uSkinRef.r + uSkinRef.g + uSkinRef.b);
          vec3 ch = hav / max(hav.r + hav.g + hav.b, 1e-4);
          // share of skin in the texel: its chromaticity projected on the hair -> skin line
          // (transition texels between the hair and a skin patch are a mix of both)
          vec3 hs = cs - ch;
          float t = clamp(dot(cn - ch, hs) / max(dot(hs, hs), 1e-5), 0.0, 1.0);
          float off = length(cn - (ch + hs * t));
          float lr = (srgb.r + srgb.g + srgb.b) / (uSkinRef.r + uSkinRef.g + uSkinRef.b);
          // only when the hair is clearly not skin-coloured (brown hair sits close to skin:
          // its strands and bands were taken for skin)
          hairSkin = t * smoothstep(0.06, 0.09, length(hs)) * (1.0 - smoothstep(0.025, 0.045, off))
            * smoothstep(0.25, 0.5, lr) * (1.0 - smoothstep(1.3, 1.5, lr));
          sw = max(sw, hairSkin);
        }
        #endif` : ''}
        float l = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
        vec3 o = mix(2.0 * l * uTint, 1.0 - 2.0 * (1.0 - l) * (1.0 - uTint), step(0.5, l));
        ${key !== 'hair' && !skinTex ? `
        #ifdef USE_MAP
        // clothing: move the garment's main colour (texture average) to the chosen one.
        // Hue is rotated and saturation / value rescaled, so prints keep their contrasts;
        // white / grey garments, which have no hue to rotate, take the colour by brightness.
        {
          vec3 avg = uTintBase.x >= 0.0 ? uTintBase : pow(max(textureLod(map, vec2(0.5), 12.0).rgb, 0.0), vec3(1.0 / 2.2));
          vec3 ah = rgb2hsv(avg);
          vec3 th = rgb2hsv(pow(uTint, vec3(1.0 / 2.2)));
          vec3 ph = rgb2hsv(srgb);
          vec3 sh = vec3(fract(ph.x + th.x - ah.x + 1.0),
                         clamp(th.y + (ph.y - ah.y), 0.0, 1.0),
                         clamp(ph.z * th.z / max(ah.z, 0.05), 0.0, 1.0));
          vec3 shifted = hsv2rgb(sh);
          float rel = dot(srgb, vec3(0.299, 0.587, 0.114)) / max(dot(avg, vec3(0.299, 0.587, 0.114)), 0.05);
          vec3 tg = pow(uTint, vec3(1.0 / 2.2));
          vec3 byLum = rel <= 1.0 ? tg * rel : tg + (rel - 1.0) * (1.0 - tg) * 0.6;
          o = pow(clamp(mix(byLum, shifted, smoothstep(0.1, 0.25, ah.y)), 0.0, 1.0), vec3(2.2));
        }
        #endif` : ''}
        ${key === 'hair' ? `
        #ifdef USE_MAP
        // hair: replace the colour. Each strand keeps its brightness relative to the texture's
        // average (last mip level), so dark brown and platinum hair give the same chosen colour.
        {
          vec3 avg = pow(max(textureLod(map, vec2(0.5), 12.0).rgb, 0.0), vec3(1.0 / 2.2));
          // brightness relative to what the texel is made of: hair average, or skin for the
          // part of it that is a skin patch
          float rel = dot(srgb, vec3(0.299, 0.587, 0.114))
            / max(mix(dot(avg, vec3(0.299, 0.587, 0.114)), dot(uSkinRef, vec3(0.299, 0.587, 0.114)), hairSkin), 0.05);
          // the texture is white (or grey) outside the strands, behind the alpha mask: at the
          // cut-out edge those texels leak in and turned into a white rim (Kaz's nape and
          // sideburns). Near the edge of the mask the strand keeps the average brightness, and
          // highlights are capped so a stray background texel is never pure white.
          #ifdef USE_ALPHAMAP
          rel = mix(1.0, rel, smoothstep(0.6, 0.95, texture2D(alphaMap, vAlphaMapUv).g));
          #endif
          // pieces of another hairstyle: light texels bleeding in at the edges of the texture's
          // islands would draw a pale grid once recoloured (the afro), so highlights stay low
          rel = min(rel, ${match ? '1.1' : '1.6'});
          vec3 tg = pow(${match ? 'uTintAmt > 0.0 ? uTint : uMatch.rgb' : 'uTint'}, vec3(1.0 / 2.2));
          // strands darker than average darken the colour; highlights lift it (a sheen, not white)
          vec3 h = rel <= 1.0 ? tg * pow(rel, 1.15) : tg * (1.0 + (rel - 1.0) * 0.8) + (rel - 1.0) * 0.12;
          float hl = dot(h, vec3(0.299, 0.587, 0.114));
          float hx = max(h.r, max(h.g, h.b));
          if (hx > 1.0) h = hl + (h - hl) * (1.0 - min(hl, 1.0)) / max(hx - hl, 1e-4);
          o = pow(clamp(h, 0.0, 1.0), vec3(2.2));
          // the skin share of a transition texel is rebuilt as skin at the texel's brightness
          // (chosen skin tone if any), the rest as recoloured hair
          vec3 skc = mix(uSkinRef, uSkinTarget, uSkinAmt);
          float shade = dot(srgb, vec3(0.299, 0.587, 0.114)) / max(dot(uSkinRef, vec3(0.299, 0.587, 0.114)), 0.05);
          o = mix(o, pow(clamp(skc * clamp(shade, 0.5, 1.2), 0.0, 1.0), vec3(2.2)), hairSkin);
        }
        #endif` : ''}
        // hair / clothing tints leave the skin patches of their texture alone
        diffuseColor.rgb = mix(diffuseColor.rgb, o, ${match ? 'max(uTintAmt, uMatch.a)' : 'uTintAmt'} * ${skinTex ? '1.0' : key === 'hair' ? '(1.0 - swBase)' : '(1.0 - sw)'});
        if (uSkinAmt > 0.0) {
          vec3 st = clamp(srgb * uSkinTarget / max(uSkinRef, vec3(1e-3)), 0.0, 1.0);
          diffuseColor.rgb = mix(diffuseColor.rgb, pow(st, vec3(2.2)), ${key === 'hair' ? 'mix(sw, swBase, uTintAmt)' : 'sw'} * uSkinAmt);
        }${decalFrag(skinTex, skinTex, !!iris)}
      }` + eyeCode + (nail ? `
      #ifdef USE_MAP
      {
        float nw = smoothstep(0.08, 0.45, texture2D(uNail, vMapUv).r);
        if (nw > 0.0) {
          vec3 ns = pow(max(diffuseColor.rgb, 0.0), vec3(1.0 / 2.2));
          float shade = clamp(dot(ns, vec3(0.299, 0.587, 0.114)) / dot(uSkinRef, vec3(0.299, 0.587, 0.114)), 0.55, 1.25);
          // natural nail for the chosen skin tone: the skin, lighter and a little pink
          vec3 nat = mix(uSkinTarget, vec3(0.98, 0.88, 0.82), 0.3) * shade;
          vec3 c = mix(ns, nat, uSkinAmt);
          // polish: flat colour with a soft sheen
          vec3 p = uPolish * (0.78 + 0.3 * shade);
          c = mix(c, p, uPolishAmt);
          diffuseColor.rgb = mix(diffuseColor.rgb, pow(clamp(c, 0.0, 1.0), vec3(2.2)), nw);
        }
      }
      #endif` : ''));
  };
  material.customProgramCacheKey = () => (iris ? 'tint-eye' : 'tint') + (skinTex ? '-skin' : '') + (nail ? '-nail' : '') + (key === 'hair' ? '-hair' : !skinTex ? '-cloth' : '') + (match ? '-match' : '');
}

// match: { value: Vector4 } for the pieces of another hairstyle (combos), see addTint
function makeMaterial(texName, folder, match = null) {
  const found = findTexture(texName, folder);
  const params = { side: THREE.DoubleSide };
  if (found) {
    params.map = loadTexture(found[0]);
    if (found[1]) {
      const mask = loadTexture(found[1]);
      mask.colorSpace = THREE.NoColorSpace;
      params.alphaMap = mask;
      params.alphaTest = 0.5;
    }
  } else {
    params.color = 0xd8d8d8;
  }
  const style = $('style').value;
  const m = style === 'toon' ? new THREE.MeshToonMaterial({ ...params, gradientMap: toonRamp })
    : style === 'flat' ? new THREE.MeshBasicMaterial(params)
    : new THREE.MeshLambertMaterial(params);
  m.userData.texName = texName;
  // a skin patch of the piece stays skin
  if (match && tintKey(texName) === 'skin') match = null;
  if (match) m.userData.match = match;
  addTint(m, match ? 'hair' : tintKey(texName), irisMask(texName, folder), nailMask(texName, folder));
  return m;
}

// material of a procedural accessory (extras.js): flat colour, same shading styles,
// recoloured by its tint (the Couleurs tab) by plain replacement
function procMaterial(spec) {
  const params = { color: new THREE.Color(spec.hex), side: THREE.DoubleSide };
  if (spec.opacity !== undefined && spec.opacity < 1) Object.assign(params, { transparent: true, opacity: spec.opacity, depthWrite: false });
  if (spec.vertexColors) params.vertexColors = true; // per-curl shading (hair)
  if (spec.tex) params.map = jewelTexture(spec.tex); // jewellery: small painted texture
  const style = $('style').value;
  const m = style === 'toon' ? new THREE.MeshToonMaterial({ ...params, gradientMap: toonRamp })
    : style === 'flat' ? new THREE.MeshBasicMaterial(params)
    : new THREE.MeshLambertMaterial(params);
  Object.assign(m.userData, { texName: spec.label, tintKey: spec.key, baseHex: spec.hex, procSpec: spec });
  const t = tintFor(spec.key);
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTint = t.color;
    sh.uniforms.uTintAmt = t.amount;
    // the tint replaces the base colour; vertex colours (shading) still apply on top
    // before the texture, so it still paints its shading over the new colour
    sh.fragmentShader = 'uniform vec3 uTint;\nuniform float uTintAmt;\n' + sh.fragmentShader.replace('#include <map_fragment>',
      'diffuseColor.rgb = mix(diffuseColor.rgb, uTint, uTintAmt);\n#include <map_fragment>');
  };
  m.customProgramCacheKey = () => 'proc2' + (spec.vertexColors ? '-vc' : '');
  return m;
}

// ---------- procedural accessories: fit to the head ----------
// Vertices of the visible pieces, in the space of the head bone, as [up, side, front]
// (Bip01_Head: -X = up, Y = side, +Z = front). Uses the current pose, so a hairstyle
// skinned to the head gives the same result whatever the animation.
function headVerts(entries) {
  const head = state.bones.get('Bip01_Head');
  if (!head) return [];
  state.root.updateMatrixWorld(true);
  const inv = head.matrixWorld.clone().invert();
  const v = new THREE.Vector3(), out = [];
  for (const e of entries) for (const m of e?.meshes || []) {
    if (!m.isSkinnedMesh || !m.visible) continue;
    const n = m.geometry.attributes.position.count;
    const step = Math.max(1, Math.floor(n / 5000));
    for (let i = 0; i < n; i += step) {
      m.getVertexPosition(i, v);
      v.applyMatrix4(m.matrixWorld).applyMatrix4(inv);
      out.push([-v.x, v.y, v.z]);
    }
  }
  return out;
}
// the visible pieces' triangles as one mesh in head-bone space, laid out as (side, up, front)
function headShell(entries) {
  const head = state.bones.get('Bip01_Head');
  state.root.updateMatrixWorld(true);
  const inv = head.matrixWorld.clone().invert();
  const v = new THREE.Vector3(), pos = [];
  for (const e of entries) for (const m of e?.meshes || []) {
    // skinned game pieces, and plain meshes on the head bone
    if (!m.visible || !(m.isSkinnedMesh || m.userData.part)) continue;
    const g = m.geometry, n = g.attributes.position.count;
    const p = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      if (m.isSkinnedMesh) m.getVertexPosition(i, v); else v.fromBufferAttribute(g.attributes.position, i);
      v.applyMatrix4(m.matrixWorld).applyMatrix4(inv);
      p[i * 3] = v.y; p[i * 3 + 1] = -v.x; p[i * 3 + 2] = v.z;
    }
    const idx = g.index ? g.index.array : Array.from({ length: n }, (_, i) => i);
    for (let i = 0; i < idx.length; i++) pos.push(p[idx[i] * 3], p[idx[i] * 3 + 1], p[idx[i] * 3 + 2]);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  mesh.updateMatrixWorld(true);
  return mesh;
}
// Centre of the irises in head-bone space ({up, side, front}), from the iris masks
// (tools/eye_masks.py): every iris pixel inside a face triangle's UVs is placed on the
// triangle by its barycentric coordinates. null when there is no mask or it is not loaded yet.
const maskPixels = new WeakMap();
function maskData(tex) {
  const img = tex?.image;
  if (!img?.width) return null;
  if (!maskPixels.has(tex)) {
    const S = 128, c = document.createElement('canvas');
    c.width = c.height = S;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0, S, S);
    maskPixels.set(tex, { S, d: g.getImageData(0, 0, S, S).data });
  }
  return maskPixels.get(tex);
}
// skin marks and stickers (marks.js): placed on the bind-pose face and body of the character.
// The irises give the face frame; until their masks are loaded, the face's bounding box does.
function updateMarks(tries = 0) {
  if (!state) return;
  clearTimeout(updateMarks.timer);
  const skinned = (list) => list.filter((m) => m.isSkinnedMesh);
  const baseOf = (codes) => skinned(codes.flatMap((c) => state.base[c]?.meshes || []));
  const face = skinned([...(state.equipped.face?.meshes || []), ...baseOf(['fc'])]);
  let eyes = eyeCenter(true);
  if (!eyes && face.length) {
    if (tries < 20) updateMarks.timer = setTimeout(() => updateMarks(tries + 1), 300);
    const box = new THREE.Box3();
    face.forEach((m) => { m.geometry.computeBoundingBox(); box.union(m.geometry.boundingBox); });
    eyes = { side: box.max.x * 0.36, up: box.max.y - (box.max.y - box.min.y) * 0.42, front: -box.min.z, guess: true };
  }
  let body = baseOf(['lg', 'la', 'lb', 'am', 'hn', 'wr', 'pv', 'ts']);
  if (!body.length) body = skinned(Object.values(state.base).flatMap((e) => e.meshes));
  const bindOf = new Map();
  const bone = (name) => {
    if (bindOf.has(name)) return bindOf.get(name);
    let p = null;
    for (const m of skinned(Object.values(state.base).flatMap((e) => e.meshes))) {
      const i = m.skeleton.bones.findIndex((b) => b.name === name);
      if (i < 0) continue;
      p = new THREE.Vector3().setFromMatrixPosition(m.skeleton.boneInverses[i].clone().invert().premultiply(m.bindMatrixInverse));
      break;
    }
    bindOf.set(name, p);
    return p;
  };
  const land = eyes ? faceLandmarks(eyes) : null;
  // no iris mask (realistic eyes): the eye line read on the face texture
  if (land?.eyesUp != null) eyes = { ...eyes, up: land.eyesUp };
  placeMarks({ face, body, eyes, bone, land });
  // eyebrows: band above the irises; their original colour = the hair's
  if (eyes) {
    decalUniforms.uBrow.value.set(eyes.up + 0.35 * eyes.side, eyes.up + 1.9 * eyes.side, 2.3 * eyes.side, 1);
    // measured once per character, on its own hair (a borrowed hairstyle does not change
    // the colour the eyebrows are painted in)
    const hc = updateMarks.browChar === state.char ? true : dominantColor('hair');
    if (hc && hc !== true) { decalUniforms.uBrowRef.value.set(...hc.clone().convertLinearToSRGB().toArray()); updateMarks.browChar = state.char; }
    else if (!hc && tries < 20) updateMarks.timer = setTimeout(() => updateMarks(tries + 1), 300); // hair texture still loading
  } else decalUniforms.uBrow.value.w = 0;
  markDirty();
}
// Makeup landmarks in bind space, read on the face texture (like piercingSpots): the top of the
// irises, and the mouth (the band of dark or red texels with the most of them, in the middle of the
// face under the eyes) with its half width. Cached per face texture set.
const landCache = new Map();
function faceLandmarks(eyes) {
  const e = state.equipped.face || state.base.fc;
  const key = (e?.meshes || []).map((m) => [].concat(m.material).map((x) => x.map?.uuid || '').join(',')).join('|') + '|' + eyes.side.toFixed(4);
  if (landCache.has(key)) return landCache.get(key);
  const tx = faceTexels(true);
  if (tx.length < 200) return null; // textures still loading
  const s = eyes.side;
  // dark rows across the face (brows, eyes, mouth): the rows darker than the rows around them
  // front of the face only (the underside of the chin is left out): from the irises, or from the
  // nose tip when the eyes are only guessed
  const cut = eyes.front - (eyes.guess ? 1.3 : 0.45) * s;
  const darkRows = (pick, lo, hi, minC) => {
    const step = 0.05 * s, rows = new Map();
    for (const t of tx) {
      if (t.iris || t.front < cut || t.up < lo || t.up > hi || !pick(t)) continue;
      const k = Math.round((t.up - eyes.up) / step);
      (rows.get(k) || rows.set(k, []).get(k)).push(t);
    }
    const mean = (ts) => ts.reduce((a, t) => a + t.l, 0) / ts.length;
    const res = [];
    for (const [k, here] of rows) {
      if (here.length < 3) continue;
      const ring = [k - 4, k - 3, k + 3, k + 4].flatMap((j) => rows.get(j) || []);
      if (ring.length < 6) continue;
      const around = mean(ring), c = around - mean(here);
      if (c >= minC) res.push({ k, up: eyes.up + k * step, c, around, rows });
    }
    return res;
  };
  let eyesUp = null;
  if (eyes.guess) {
    // eyes and brows on the sides of the face: the lower of the two darkest bands is the eye line
    const skin0 = quantile(tx.filter((t) => Math.abs(t.side) < 1.5 * s).map((t) => t.l), 0.6);
    const R = darkRows((t) => Math.abs(t.side) > 0.45 * s && Math.abs(t.side) < 1.5 * s, eyes.up - 1.2 * s, eyes.up + 2.2 * s, 0.06 * skin0)
      .sort((a, b) => b.c - a.c);
    const peaks = [];
    for (const r of R) if (peaks.every((p) => Math.abs(p.up - r.up) > 0.25 * s)) peaks.push(r);
    const two = peaks.slice(0, 2).sort((a, b) => a.up - b.up);
    if (two.length === 2 && two[1].up - two[0].up < 1.3 * s) eyesUp = two[0].up;
    else if (two.length) eyesUp = two[0].up;
    if (eyesUp != null) eyes = { ...eyes, up: eyesUp };
  }
  const ir = tx.filter((t) => t.iris).map((t) => t.up);
  const irisTop = ir.length > 20 ? quantile(ir, 0.95) : eyesUp != null ? eyesUp + 0.12 * s : null;
  const area = tx.filter((t) => !t.iris && Math.abs(t.side) < 1.2 * s && t.up < eyes.up - 0.5 * s && t.up > eyes.up - 3.2 * s);
  const skinL = quantile(area.map((t) => t.l), 0.6);
  // the mouth: on the front of the face (the underside of the chin is left out), the row of texels
  // darker than the rows just above and below it; scored by contrast and by width (a mouth is
  // wider than the nose's dots)
  let mouth = null;
  {
    const F = tx.filter((t) => !t.iris && t.front > cut && t.up < eyes.up - 0.6 * s && t.up > eyes.up - 2.8 * s && Math.abs(t.side) < 0.9 * s);
    const step = 0.05 * s, rows = new Map();
    for (const t of F) { const k = Math.round((t.up - eyes.up) / step); (rows.get(k) || rows.set(k, []).get(k)).push(t); }
    const mean = (ts) => ts.reduce((a, t) => a + t.l, 0) / ts.length;
    const mid = (k) => (rows.get(k) || []).filter((t) => Math.abs(t.side) < 0.35 * s);
    let best = null;
    for (const k of rows.keys()) {
      if (k > -18) continue; // below the nose tip at least 0.9 of an iris offset under the eyes
      const here = mid(k);
      if (here.length < 3) continue;
      const ring = [k - 4, k - 3, k + 3, k + 4].flatMap(mid);
      if (ring.length < 6) continue;
      const around = mean(ring), c = around - mean(here);
      if (c < 0.05 * skinL) continue;
      const dark = (rows.get(k) || []).concat(rows.get(k - 1) || [], rows.get(k + 1) || []).filter((t) => t.l < around - 0.5 * c);
      const half = dark.length ? quantile(dark.map((t) => Math.abs(t.side)), 0.95) : 0.15 * s;
      const sc = c * Math.max(half, 0.1 * s) / s;
      if (!best || sc > best.sc) best = { sc, up: eyes.up + k * step, half };
    }
    if (best) mouth = { up: best.up, half: Math.min(Math.max(best.half, 0.18 * s), 0.6 * s) };
  }
  const out = { irisTop, mouth, eyesUp };
  landCache.set(key, out);
  return out;
}
// bind = true: in the bind-pose space of the model instead (side = |X|, up = Y, front = -Z), for marks.js
function eyeCenter(bind = false) {
  const e = state.equipped.face || state.base.fc;
  const head = state.bones.get('Bip01_Head');
  if (!e || !head) return null;
  state.root.updateMatrixWorld(true);
  const inv = head.matrixWorld.clone().invert();
  let w = 0, up = 0, side = 0, front = -Infinity;
  const P = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (const m of e.meshes) {
    if (!m.visible || !m.isSkinnedMesh) continue;
    const g = m.geometry, uv = g.attributes.uv;
    if (!uv) continue;
    const mats = [].concat(m.material);
    const idx = g.index ? g.index.array : null;
    const nTri = (idx ? idx.length : g.attributes.position.count) / 3;
    const groups = g.groups.length ? g.groups : [{ start: 0, count: nTri * 3, materialIndex: 0 }];
    for (const grp of groups) {
      const mask = maskData(mats[grp.materialIndex ?? 0]?.userData.irisTex);
      if (!mask) continue;
      const { S, d } = mask;
      for (let t = grp.start; t < grp.start + grp.count; t += 3) {
        const vi = [0, 1, 2].map((k) => (idx ? idx[t + k] : t + k));
        const U = vi.map((i) => [((uv.getX(i) % 1) + 1) % 1 * S, ((uv.getY(i) % 1) + 1) % 1 * S]);
        const x0 = Math.max(0, Math.floor(Math.min(U[0][0], U[1][0], U[2][0]))), x1 = Math.min(S - 1, Math.ceil(Math.max(U[0][0], U[1][0], U[2][0])));
        const y0 = Math.max(0, Math.floor(Math.min(U[0][1], U[1][1], U[2][1]))), y1 = Math.min(S - 1, Math.ceil(Math.max(U[0][1], U[1][1], U[2][1])));
        const den = (U[1][1] - U[2][1]) * (U[0][0] - U[2][0]) + (U[2][0] - U[1][0]) * (U[0][1] - U[2][1]);
        if (Math.abs(den) < 1e-6) continue;
        let got = false;
        for (let py = y0; py <= y1; py++) for (let px = x0; px <= x1; px++) {
          if (d[(py * S + px) * 4] < 128) continue;
          const x = px + 0.5, y = py + 0.5;
          const a = ((U[1][1] - U[2][1]) * (x - U[2][0]) + (U[2][0] - U[1][0]) * (y - U[2][1])) / den;
          const b = ((U[2][1] - U[0][1]) * (x - U[2][0]) + (U[0][0] - U[2][0]) * (y - U[2][1])) / den;
          const c = 1 - a - b;
          if (a < 0 || b < 0 || c < 0) continue;
          if (!got) {
            vi.forEach((i, k) => (bind ? P[k].fromBufferAttribute(g.attributes.position, i)
              : m.getVertexPosition(i, P[k]).applyMatrix4(m.matrixWorld).applyMatrix4(inv)));
            got = true;
          }
          const X = a * P[0].x + b * P[1].x + c * P[2].x, Y = a * P[0].y + b * P[1].y + c * P[2].y, Z = a * P[0].z + b * P[1].z + c * P[2].z;
          if (bind) { up += Y; side += Math.abs(X); w++; front = Math.max(front, -Z); continue; }
          up += -X; side += Math.abs(Y); w++;
          front = Math.max(front, Z);
        }
      }
    }
  }
  return w > 20 ? { up: up / w, side: side / w, front } : null;
}
// every texel of the face texture placed on the posed face, in the head-bone frame:
// [{ up, side (signed), front, l (brightness 0-255), iris }] (128 x 128 samples of the texture)
// bind = true: in the bind-pose space (up = Y, side = X, front = -Z), for the makeup
function faceTexels(bind = false) {
  const e = state.equipped.face || state.base.fc;
  const head = state.bones.get('Bip01_Head');
  if (!e || !head) return [];
  state.root.updateMatrixWorld(true);
  const inv = head.matrixWorld.clone().invert();
  const out = [];
  const P = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (const m of e.meshes) {
    if (!m.visible || !m.isSkinnedMesh) continue;
    const g = m.geometry, uv = g.attributes.uv;
    if (!uv) continue;
    const mats = [].concat(m.material);
    const idx = g.index ? g.index.array : null;
    const nTri = (idx ? idx.length : g.attributes.position.count) / 3;
    const groups = g.groups.length ? g.groups : [{ start: 0, count: nTri * 3, materialIndex: 0 }];
    for (const grp of groups) {
      const mat = mats[grp.materialIndex ?? 0];
      const col = maskData(mat?.map), iris = maskData(mat?.userData.irisTex);
      if (!col) continue;
      const { S, d } = col;
      for (let t = grp.start; t < grp.start + grp.count; t += 3) {
        const vi = [0, 1, 2].map((k) => (idx ? idx[t + k] : t + k));
        const U = vi.map((i) => [((uv.getX(i) % 1) + 1) % 1 * S, ((uv.getY(i) % 1) + 1) % 1 * S]);
        const x0 = Math.max(0, Math.floor(Math.min(U[0][0], U[1][0], U[2][0]))), x1 = Math.min(S - 1, Math.ceil(Math.max(U[0][0], U[1][0], U[2][0])));
        const y0 = Math.max(0, Math.floor(Math.min(U[0][1], U[1][1], U[2][1]))), y1 = Math.min(S - 1, Math.ceil(Math.max(U[0][1], U[1][1], U[2][1])));
        const den = (U[1][1] - U[2][1]) * (U[0][0] - U[2][0]) + (U[2][0] - U[1][0]) * (U[0][1] - U[2][1]);
        if (Math.abs(den) < 1e-6) continue;
        let got = false;
        for (let py = y0; py <= y1; py++) for (let px = x0; px <= x1; px++) {
          const x = px + 0.5, y = py + 0.5;
          const a = ((U[1][1] - U[2][1]) * (x - U[2][0]) + (U[2][0] - U[1][0]) * (y - U[2][1])) / den;
          const b = ((U[2][1] - U[0][1]) * (x - U[2][0]) + (U[0][0] - U[2][0]) * (y - U[2][1])) / den;
          const c = 1 - a - b;
          if (a < 0 || b < 0 || c < 0) continue;
          if (!got) { vi.forEach((i, k) => (bind ? P[k].fromBufferAttribute(g.attributes.position, i) : m.getVertexPosition(i, P[k]).applyMatrix4(m.matrixWorld).applyMatrix4(inv))); got = true; }
          const k = (py * S + px) * 4;
          const X = a * P[0].x + b * P[1].x + c * P[2].x, Y = a * P[0].y + b * P[1].y + c * P[2].y, Z = a * P[0].z + b * P[1].z + c * P[2].z;
          out.push({
            ...(bind ? { up: Y, side: X, front: -Z } : { up: -X, side: Y, front: Z }),
            l: 0.299 * d[k] + 0.587 * d[k + 1] + 0.114 * d[k + 2],
            iris: !!iris && iris.d[((py * iris.S / S | 0) * iris.S + (px * iris.S / S | 0)) * 4] >= 128,
          });
        }
      }
    }
  }
  return out;
}
const quantile = (arr, q) => { if (!arr.length) return NaN; const a = [...arr].sort((x, y) => x - y); return a[Math.min(a.length - 1, Math.floor(q * a.length))]; };
// eye height on the face, from the top of the face (0) to the chin (1), when the irises cannot be found
const EYE_LINE = 0.56;
// returns { matrix: canonical frame -> head bone, params for extras.js }
function procFit(kind) {
  const h = heads[state.char.folder] || { top: -1.2, chin: 0.05, half: 0.75, front: 0.75 };
  const u = h.half;
  const face = headVerts([state.base.fc, state.equipped.face]);
  let origin; // [up, front] in head-bone units
  const params = {};
  if (kind === 'glasses') {
    const top = -h.top, chin = -h.chin;
    const eye = eyeCenter();
    const eyeUp = eye ? eye.up : top + (chin - top) * EYE_LINE;
    params.eyeX = eye ? eye.side / u : null;
    // surface of the face around the eyes, and the face's width at that height
    let front = -Infinity, wide = 0;
    for (const [up, side, fr] of face) {
      if (Math.abs(up - eyeUp) > 0.14 * u) continue;
      const s = Math.abs(side);
      if (s > 0.2 * u && s < 0.65 * u) front = Math.max(front, fr);
      wide = Math.max(wide, s);
    }
    if (!isFinite(front)) front = h.front - 0.15 * u;
    origin = [eyeUp, front + 0.1 * u];
    params.headW = (wide || u) / u;
    params.earZ = -(front + 0.1 * u - (h.front - u)) / u - 0.05;
  } else if (kind === 'hair') {
    // centre of the skull: the face mask's top is 0.75 above it, one face half-width behind its front
    origin = [-h.top - 0.75 * u, h.front - u];
    params.hairHex = hairHexNow();
  } else {
    // top of the hair above the head centre; ears read the hair height at their own spot.
    // Hair is low-poly, so the height comes from a ray cast down on its triangles, not its vertices.
    const zc = h.front - u;
    const shell = headShell([state.base.ha, state.base.hb, state.equipped.hair, state.base.fc, state.equipped.face]);
    const ray = new THREE.Raycaster();
    const down = new THREE.Vector3(0, -1, 0);
    const hitAt = (side, fr) => {
      ray.set(new THREE.Vector3(side, 50, fr), down);
      const hit = ray.intersectObject(shell, false)[0];
      return hit ? hit.point.y : -Infinity;
    };
    const surfaceAt = (s) => {
      // highest point of both sides, a little in front of and behind the ear spot
      let best = -Infinity;
      for (const sd of [s, -s]) for (const dz of [-0.15, 0, 0.15]) best = Math.max(best, hitAt(sd, zc + dz * u));
      return isFinite(best) ? best : -h.top;
    };
    const topUp = surfaceAt(0);
    origin = [topUp, zc];
    params.surface = (s) => (surfaceAt(s * u) - topUp) / u;
    // half-width of the hair at a given height (rays cast inward from both sides)
    const left = new THREE.Vector3(-1, 0, 0), right = new THREE.Vector3(1, 0, 0);
    params.side = (y) => {
      const up = topUp + y * u;
      let w = 0;
      for (const [o, dir] of [[50, left], [-50, right]]) {
        ray.set(new THREE.Vector3(o, up, zc), dir);
        const hit = ray.intersectObject(shell, false)[0];
        if (hit) w = Math.max(w, Math.abs(hit.point.x));
      }
      return w / u;
    };
    params.hairHex = hairHexNow();
  }
  // canonical (x side, y up, z front), unit u  ->  bone (x = -up, y = side, z = front)
  const matrix = new THREE.Matrix4().makeBasis(
    new THREE.Vector3(0, u, 0), new THREE.Vector3(-u, 0, 0), new THREE.Vector3(0, 0, u),
  ).setPosition(-origin[0], 0, origin[1]);
  return { matrix, params };
}

// Lowest point of the character's ears in head-bone space ({up, side, front}): the face model
// carries the ears, they are its widest part; the lobe is the bottom of that part.
// Ear vertices of the face model ([up, side, front] in head-bone space): its widest part, and
// the wide part at the back of the face mask (the flare alone misses the lower ear on some faces).
// top = height of the widest part (top of the ear).
function earVerts() {
  const pts = headVerts([state.base.fc]);
  if (!pts.length) return null;
  const maxS = Math.max(...pts.map((p) => Math.abs(p[1])));
  const fr = pts.map((p) => p[2]), f0 = Math.min(...fr), f1 = Math.max(...fr);
  const flare = pts.filter((p) => Math.abs(p[1]) > maxS * 0.86);
  const ear = pts.filter((p) => Math.abs(p[1]) > maxS * 0.86 || (Math.abs(p[1]) > maxS * 0.7 && p[2] < f0 + 0.35 * (f1 - f0)));
  return { ear, top: Math.max(...flare.map((p) => p[0])) };
}
function earLobe() {
  const ev = earVerts();
  if (!ev) return null;
  const ear = ev.ear.slice().sort((a, b) => a[0] - b[0]);
  const low = ear.slice(0, Math.max(3, Math.ceil(ear.length * 0.08)));
  const avg = (k) => low.reduce((t, p) => t + (k === 1 ? Math.abs(p[k]) : p[k]), 0) / low.length;
  return { up: avg(0), side: avg(1), front: avg(2) };
}
// Middle and radius of a wrist ('L' or 'R') in the forearm bone's space, measured on the
// visible pieces skinned to the forearm, its twist bones or the hand.
const ARM_BONE = (S) => new RegExp(`^Bip01_${S}_(Forearm|ForeTwist\\d*|Hand)$`);
function wristFit(S) {
  const fa = state.bones.get(`Bip01_${S}_Forearm`), hand = state.bones.get(`Bip01_${S}_Hand`);
  if (!fa || !hand) return null;
  state.root.updateMatrixWorld(true);
  const inv = fa.matrixWorld.clone().invert();
  const L = hand.position.length(), axis = hand.position.clone().normalize();
  const re = ARM_BONE(S), v = new THREE.Vector3(), perp = [];
  const entries = [...Object.values(state.base), ...Object.entries(state.equipped).filter(([k]) => !PROC_SLOTS.includes(k)).map(([, e]) => e)];
  for (const e of entries) for (const m of e.meshes) {
    if (!m.isSkinnedMesh || !m.visible) continue;
    const g = m.geometry, si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
    if (!si) continue;
    const ok = m.skeleton.bones.map((b) => re.test(b.name));
    if (!ok.some(Boolean)) continue;
    for (let i = 0; i < g.attributes.position.count; i++) {
      let best = 0, bi = -1;
      for (let k = 0; k < 4; k++) { const w = sw.getComponent(i, k); if (w > best) { best = w; bi = si.getComponent(i, k); } }
      if (!ok[bi]) continue;
      m.getVertexPosition(i, v).applyMatrix4(m.matrixWorld).applyMatrix4(inv);
      const t = v.dot(axis);
      if (t < 0.74 * L || t > 0.95 * L) continue;
      perp.push(v.clone().addScaledVector(axis, -t));
    }
  }
  const t0 = 0.86 * L;
  if (perp.length < 12) return { L, axis, centre: axis.clone().multiplyScalar(t0), R: 0.13 * L };
  const c = perp.reduce((a, p) => a.add(p), new THREE.Vector3()).divideScalar(perp.length);
  const d = perp.map((p) => p.distanceTo(c)).sort((a, b) => a - b);
  return { L, axis, centre: c.addScaledVector(axis, t0), R: d[Math.floor(d.length * 0.85)] };
}
// ---------- piercings: spots on the ears and the face ----------
// [id, label, group, centre (one spot on the middle of the face), jewels allowed]
// stud = clou, ring = anneau, bar = barre (barbell through the skin)
const PIERCING_SPOTS = [
  ['lobe2', 'Lobe (2e trou)', 'Oreille', false, ['stud', 'ring']],
  ['helix', 'Hélix (haut de l\'oreille)', 'Oreille', false, ['ring', 'stud']],
  ['fhelix', 'Hélix avant', 'Oreille', false, ['stud', 'ring']],
  ['industrial', 'Industriel (barre en travers)', 'Oreille', false, ['bar']],
  ['rook', 'Rook', 'Oreille', false, ['ring', 'stud']],
  ['daith', 'Daith', 'Oreille', false, ['ring']],
  ['snug', 'Snug', 'Oreille', false, ['stud', 'ring']],
  ['conch', 'Conque', 'Oreille', false, ['stud', 'ring']],
  ['tragus', 'Tragus', 'Oreille', false, ['stud', 'ring']],
  ['eyebrow', 'Arcade sourcilière', 'Visage', false, ['bar', 'ring']],
  ['bridge', 'Bridge (haut du nez)', 'Visage', true, ['bar']],
  ['nostril', 'Narine', 'Visage', false, ['stud', 'ring']],
  ['septum', 'Septum', 'Visage', true, ['ring']],
  ['medusa', 'Medusa (au-dessus de la lèvre)', 'Visage', true, ['stud']],
  ['monroe', 'Monroe / Madonna', 'Visage', false, ['stud']],
  ['lip', 'Lèvre sur le côté (snake bites)', 'Visage', false, ['ring', 'stud']],
  ['labret', 'Labret (sous la lèvre)', 'Visage', true, ['stud', 'ring']],
  ['dimple', 'Fossettes (joues)', 'Visage', false, ['stud']],
];
const JEWEL_LABELS = { stud: 'Clou', ring: 'Anneau', bar: 'Barre' };
// categories of the piercing grid, like the closet's other slots
const PIERCING_CATS = [
  ['Oreille', ['lobe2', 'helix', 'fhelix', 'industrial', 'rook', 'daith', 'snug', 'conch', 'tragus']],
  ['Sourcils et nez', ['eyebrow', 'bridge', 'nostril', 'septum']],
  ['Bouche et joues', ['medusa', 'monroe', 'lip', 'labret', 'dimple']],
];
// side a new piercing starts on: ears and pairs on both sides, the rest on one
const PIERCING_FIRST_SIDE = { eyebrow: 'L', nostril: 'R', monroe: 'L' };
const spotDef = (id) => PIERCING_SPOTS.find((d) => d[0] === id);
const spotShort = (label) => label.replace(/ \(.*\)$/, '');
const PIERCING_DEFAULT = () => ({ helix: { side: 'L', jewel: 'ring' }, lobe2: { side: 'both', jewel: 'stud' }, nostril: { side: 'R', jewel: 'stud' } });
// which sign of the head bone's Y is the character's left
function leftSign() {
  const head = state.bones.get('Bip01_Head'), lc = state.bones.get('Bip01_L_Clavicle');
  if (!head || !lc) return 1;
  state.root.updateMatrixWorld(true);
  return Math.sign(lc.getWorldPosition(new THREE.Vector3()).applyMatrix4(head.matrixWorld.clone().invert()).y) || 1;
}
// Landmarks of the ears and the face, and the place of every spot on the right side
// (canonical head frame: x side, y up, z front, in head-bone units): { spot: {p, n, len} }
function piercingSpots() {
  const h = heads[state.char.folder] || { top: -1.2, chin: 0.05, half: 0.75, front: 0.75 };
  const u = h.half;
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const pts = headVerts([state.base.fc]);
  const maxS = Math.max(...pts.map((q) => Math.abs(q[1])));
  // ears: the widest part of the face model
  const ev = earVerts();
  const ear = ev?.ear || [];
  const lobe = earLobe() || { up: -h.chin + 0.35 * u, side: maxS, front: h.front - u };
  const H = Math.max((ev ? ev.top : lobe.up + 0.6 * u) - lobe.up, 0.35 * u);
  // the ear seen from the side: rays cast inward at a given height, swept from back to front;
  // the ear is the run of hits around the widest one
  const shell = headShell([state.base.fc]);
  const ray = new THREE.Raycaster();
  const sideAt = (y, z) => {
    ray.set(V(50, y, z), V(-1, 0, 0));
    const r = ray.intersectObject(shell, false)[0];
    return r ? r.point.x : -Infinity;
  };
  const fr = (ear.length ? ear : pts).map((q) => q[2]);
  const z0 = Math.min(...fr) - 0.1 * u, z1 = Math.max(...fr) + 0.1 * u;
  const band = (f) => {
    const y = lobe.up + f * H, K = 48;
    const zs = Array.from({ length: K }, (_, k) => z0 + (k / (K - 1)) * (z1 - z0));
    const ss = zs.map((z) => sideAt(y, z));
    let m = 0;
    ss.forEach((v, k) => { if (v > ss[m]) m = k; });
    if (!isFinite(ss[m])) return { y, s: lobe.side, f0: lobe.front - 0.15 * u, f1: lobe.front + 0.15 * u, at: () => lobe.side };
    let a = m, b = m;
    while (a > 0 && ss[a - 1] > ss[m] - 0.12 * u) a--;
    while (b < K - 1 && ss[b + 1] > ss[m] - 0.12 * u) b++;
    return { y, s: ss[m], f0: zs[a], f1: zs[b], at: (z) => { const v = sideAt(y, z); return isFinite(v) ? v : ss[m]; } };
  };
  const onEar = (f, t, inset = 0) => { const b = band(f); const z = b.f0 + t * (b.f1 - b.f0); return V(b.at(z) - inset * u + 0.01 * u, b.y, z); };
  const out = {};
  const X = V(1, 0, 0), Y = V(0, 1, 0), Z = V(0, 0, 1);
  out.lobe2 = { p: onEar(0.14, 0.5), n: X };
  out.helix = { p: onEar(0.84, 0.2), n: X };
  out.fhelix = { p: onEar(0.8, 0.88), n: X };
  {
    const a = onEar(0.86, 0.12), b = onEar(0.86, 0.9);
    out.industrial = { p: a.clone().add(b).multiplyScalar(0.5), n: Z, len: (a.distanceTo(b) + 0.04 * u) / u };
  }
  out.rook = { p: onEar(0.68, 0.7), n: X };
  out.daith = { p: onEar(0.45, 0.78), n: X };
  out.snug = { p: onEar(0.6, 0.35), n: X };
  out.conch = { p: onEar(0.48, 0.5), n: X };
  out.tragus = { p: onEar(0.36, 0.98), n: X };
  // face: rays cast from the front onto the face model
  const hit = (side, up) => {
    ray.set(V(side, up, 50), V(0, 0, -1));
    const r = ray.intersectObject(shell, false)[0];
    if (!r) return null;
    const n = r.face.normal.clone();
    if (n.z < 0) n.negate();
    return { p: r.point, n };
  };
  // no iris mask (realistic eyes): eyes a little above the nose tip, the frontmost point of the middle of the face
  const eye = eyeCenter() || (() => {
    const top = -h.top, bot = -h.chin, H = top - bot;
    let tip = null;
    for (const q of pts) if (Math.abs(q[1]) < 0.08 * u && q[0] < top - 0.25 * H && q[0] > bot + 0.3 * H && (!tip || q[2] > tip[2])) tip = q;
    return tip ? { up: tip[0] + 0.42 * u, side: 0.4 * u } : { up: top + (bot - top) * 0.56, side: 0.43 * u };
  })();
  // nose tip: the frontmost point of the middle of the face, below the eyes
  let nose = null;
  for (const q of pts) {
    // only the band just under the eyes: lower down, a pouting mouth can stick out further than the nose
    if (Math.abs(q[1]) > 0.08 * u || q[0] > eye.up - 0.1 * u || q[0] < Math.max(eye.up - 0.6 * u, (eye.up - h.chin) / 2)) continue;
    if (!nose || q[2] > nose.front) nose = { up: q[0], front: q[2] };
  }
  nose ||= { up: eye.up - 0.35 * u, front: h.front };
  const chin = -h.chin;
  // brows and mouth read on the face texture: darker than the skin around them
  const tx = faceTexels();
  const skinL = quantile(tx.filter((t) => !t.iris && Math.abs(t.side) < 0.6 * u && t.up < eye.up + 0.6 * u && t.up > chin).map((t) => t.l), 0.6);
  const irisUps = tx.filter((t) => t.iris).map((t) => t.up);
  const irisTop = irisUps.length > 20 ? quantile(irisUps, 0.95) : eye.up + 0.12 * u;
  // the highest band of dark texels above the eyes = the brows
  let brow = null;
  {
    const B = tx.filter((t) => !t.iris && t.l < skinL * 0.62 && t.up > irisTop + 0.04 * u && t.up < Math.min(eye.up + 0.95 * u, irisTop + 0.5 * u)
      && Math.abs(t.side) > 0.06 * u && Math.abs(t.side) < eye.side + 0.55 * u);
    const bin = 0.04 * u, hist = new Map();
    for (const t of B) { const k = Math.floor(t.up / bin); hist.set(k, (hist.get(k) || 0) + 1); }
    const most = Math.max(0, ...hist.values());
    const top = Math.max(-Infinity, ...[...hist].filter(([, n]) => n >= Math.max(4, most * 0.25)).map(([k]) => k));
    const near = B.filter((t) => Math.abs(t.up - (top + 0.5) * bin) < 0.07 * u);
    if (near.length >= 6) {
      const sides = near.map((t) => Math.abs(t.side));
      const inner = quantile(sides, 0.1), outer = quantile(sides, 0.9);
      // the brow is arched: its height where the bar goes, on the outer third
      const at = inner + 0.7 * (outer - inner);
      const local = near.filter((t) => Math.abs(Math.abs(t.side) - at) < 0.06 * u).map((t) => t.up);
      brow = { up: quantile(near.map((t) => t.up), 0.5), at, atUp: local.length >= 3 ? quantile(local, 0.5) : quantile(near.map((t) => t.up), 0.5) };
    }
  }
  // the mouth: the band of darker texels with the most of them, on the middle of the face between nose and chin
  let mouth = nose.up + 0.42 * (chin - nose.up);
  {
    const lo = chin + 0.1 * (nose.up - chin), hi = nose.up - 0.12 * u;
    const M = tx.filter((t) => !t.iris && t.l < skinL * 0.8 && Math.abs(t.side) < 0.16 * u && t.up < hi && t.up > lo);
    const bin = 0.03 * u, hist = new Map();
    for (const t of M) { const k = Math.floor(t.up / bin); hist.set(k, (hist.get(k) || 0) + 1); }
    let best = null;
    for (const [k, n] of hist) if (n >= 5 && (!best || n > best[1])) best = [k, n];
    if (best) mouth = quantile(M.filter((t) => Math.abs(t.up - (best[0] + 0.5) * bin) < 0.05 * u).map((t) => t.up), 0.5);
  }
  const face = (id, side, up, n, extra = {}) => { const r = hit(side, up); if (r) out[id] = { p: r.p.addScaledVector(r.n, 0.005 * u), n: n || r.n, ...extra }; };
  // eyebrow: a short upright bar through the outer third of the brow
  if (brow) face('eyebrow', brow.at, brow.atUp, Y, { len: 0.13 });
  else face('eyebrow', eye.side + 0.07 * u, eye.up + 0.42 * u, Y, { len: 0.13 });
  // bridge: across the top of the nose, between the inner corners of the eyes
  face('bridge', 0, Math.min(eye.up + 0.02 * u, brow ? brow.up - 0.12 * u : Infinity), X, { len: 0.19 });
  face('nostril', 0.08 * u, nose.up - 0.04 * u);
  out.septum = { p: V(0, nose.up - 0.085 * u, nose.front - 0.04 * u), n: X, ring: 0.026 };
  face('medusa', 0, (nose.up + mouth) / 2 + 0.02 * u);
  face('monroe', 0.13 * u, mouth + 0.09 * u);
  face('lip', 0.1 * u, mouth - 0.05 * u);
  face('labret', 0, mouth - 0.13 * u);
  face('dimple', 0.42 * u, mouth + 0.02 * u);
  shell.geometry.dispose();
  return { out, u };
}
function piercingPlacements(slot) {
  const head = state.bones.get('Bip01_Head');
  if (!head) return [];
  const cfg = (state.adjust[slot] ||= {});
  cfg.spots ||= PIERCING_DEFAULT();
  const { out, u } = piercingSpots();
  const ls = leftSign();
  // canonical (x side, y up, z front) -> head bone (x = -up, y = side, z = front)
  const toBone = new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 1, 0), new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 0, 1));
  const places = [];
  for (const [id, , , centre, jewels] of PIERCING_SPOTS) {
    const c = cfg.spots[id], spot = out[id];
    if (!c || !spot || c.side === 'off') continue;
    const jewel = jewels.includes(c.jewel) ? c.jewel : jewels[0];
    const sides = centre ? [1] : c.side === 'both' ? [1, -1] : [c.side === 'L' ? ls : -ls];
    for (const sx of sides) places.push({ bone: head, params: { jewel, len: spot.len, ring: spot.ring }, matrix: spotMatrix(spot, sx, centre, u) });
  }
  return places;
}
// one spot's jewel frame in head-bone space: z out of the skin, y up along it, unit u
function spotMatrix(spot, sx, centre, u) {
  const toBone = new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 1, 0), new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 0, 1));
  const p = spot.p.clone(), n = spot.n.clone();
  if (!centre) { p.x *= sx; n.x *= sx; } else p.x = 0;
  const z = n.normalize();
  const ref = Math.abs(z.y) > 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0);
  const y = ref.addScaledVector(z, -ref.dot(z)).normalize();
  const x = new THREE.Vector3().crossVectors(y, z);
  const m = new THREE.Matrix4().makeBasis(x.multiplyScalar(u), y.multiplyScalar(u), z.clone().multiplyScalar(u)).setPosition(p);
  return toBone.multiply(m);
}

// where an accessory goes: [{ bone, matrix: canonical frame -> bone, params }]
function procPlacements(item, slot) {
  const kind = item.proc.kind;
  if (kind === 'piercings') return piercingPlacements(slot);
  if (kind === 'earrings') {
    const head = state.bones.get('Bip01_Head');
    const h = heads[state.char.folder] || { top: -1.2, chin: 0.05, half: 0.75, front: 0.75 };
    const u = h.half;
    const lobe = earLobe() || { up: -h.chin + 0.35 * u, side: u * 1.05, front: h.front - u };
    // canonical (x out, y up, z front), unit u -> bone (x = -up, y = side, z = front); mirrored for the left ear
    return [1, -1].map((sx) => ({ bone: head, params: {}, matrix: new THREE.Matrix4().makeBasis(
      new THREE.Vector3(0, sx * u, 0), new THREE.Vector3(-u, 0, 0), new THREE.Vector3(0, 0, u),
    ).setPosition(-(lobe.up + 0.02 * u), sx * (lobe.side + 0.01 * u), lobe.front) }));
  }
  if (kind === 'bracelet') {
    const side = state.adjust[slot]?.side || 'L';
    return (side === 'both' ? ['L', 'R'] : [side]).map((S) => {
      const f = wristFit(S);
      if (!f) return null;
      const e1 = new THREE.Vector3(0, 0, 1).cross(f.axis);
      if (e1.lengthSq() < 1e-6) e1.set(1, 0, 0).cross(f.axis);
      e1.normalize();
      const e2 = new THREE.Vector3().crossVectors(e1, f.axis);
      return { bone: state.bones.get(`Bip01_${S}_Forearm`), params: {}, matrix: new THREE.Matrix4().makeBasis(
        e1.multiplyScalar(f.R), f.axis.clone().multiplyScalar(f.R), e2.multiplyScalar(f.R)).setPosition(f.centre) };
    }).filter(Boolean);
  }
  const head = state.bones.get('Bip01_Head');
  if (!head) return [];
  return [{ bone: head, ...procFit(kind) }];
}

// build an extras.js accessory on its bones (once per side for earrings and bracelets);
// meshes[0] carries the anchors so disposePiece removes them
function loadProcPiece(item, slot) {
  const places = procPlacements(item, slot);
  if (!places.length && item.proc.kind === 'piercings') {
    // every spot is off: an empty anchor keeps the item worn
    const anchor = new THREE.Group();
    const holder = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ visible: false }));
    holder.userData.extraBones = [anchor]; holder.userData.anchors = [];
    state.bones.get('Bip01_Head').add(anchor);
    anchor.add(holder);
    return [holder];
  }
  if (!places.length) throw new Error('Pas d\'os pour placer cet accessoire sur ce perso');
  const meshes = [], anchors = [];
  for (const { bone, matrix, params } of places) {
    const { group, meshes: ms } = buildProc(item.proc, params, procMaterial);
    const anchor = new THREE.Group();
    anchor.matrixAutoUpdate = false;
    anchor.matrix.copy(matrix);
    const adj = new THREE.Group();
    adj.name = 'adjust';
    adj.add(group);
    anchor.add(adj);
    bone.add(anchor);
    anchors.push(anchor);
    meshes.push(...ms);
  }
  meshes.forEach((m) => { m.castShadow = true; m.name = item.model; });
  meshes[0].userData.extraBones = anchors;
  meshes[0].userData.anchors = anchors;
  applyAdjust(slot);
  return meshes;
}
// colour the combo pieces take: the character's own hair (its base hairstyle, loaded even when hidden)
const hairMatch = { value: new THREE.Vector4(0, 0, 0, 0) };
function setHairMatch(tries = 20) {
  const hc = dominantColor('hair');
  if (hc) { hairMatch.value.set(...new THREE.Color(colorHex(hc)).toArray(), 1); markDirty(); return; }
  // the base hair texture may still be loading
  dominantCache.delete('hair');
  hairMatch.value.w = 0;
  if (tries > 0) setTimeout(() => setHairMatch(tries - 1), 150);
}
// hair colour as seen: the hair tint, else the hair's own
function hairHexNow() {
  if (tintFor('hair').amount.value > 0) return tintFor('hair').hex;
  return dominantColor('hair') ? colorHex(dominantColor('hair')) : null;
}
// user fine-tuning, in the accessory's own units (face half-widths; wrist radius for bracelets)
const ADJUST = [['y', 'Hauteur', -0.6, 0.6, 0], ['z', 'Avant / arrière', -0.5, 0.5, 0], ['s', 'Taille', 0.6, 1.6, 1]];
const ADJUST_BY_KIND = {
  earrings: [['y', 'Hauteur', -0.3, 0.3, 0], ['z', 'Avant / arrière', -0.3, 0.3, 0], ['x', 'Écart', -0.2, 0.2, 0], ['s', 'Taille', 0.5, 2, 1]],
  bracelet: [['y', 'Position sur le bras', -2.5, 0.8, 0], ['s', 'Taille', 0.7, 1.6, 1]],
  piercings: [['s', 'Taille des bijoux', 0.5, 2.5, 1]],
};
const adjustFor = (slot) => ADJUST_BY_KIND[state.equipped[slot]?.item.proc?.kind] || ADJUST;
function applyAdjust(slot) {
  const anchors = state.equipped[slot]?.meshes[0]?.userData.anchors;
  if (!anchors) return;
  const a = state.adjust[slot] || {};
  for (const anchor of anchors) {
    const adj = anchor.children[0];
    adj.position.set(a.x || 0, a.y || 0, a.z || 0);
    adj.scale.setScalar(a.s || 1);
  }
}
// hair or face changed: rebuild the accessories so they sit on the new shape
async function refitProc() {
  for (const slot of PROC_SLOTS) {
    const e = state.equipped[slot];
    if (e) await equip(slot, e.item, false);
  }
}

// ---------- character state ----------
let manifest;
// hair from another character: head sizes (data/hair/heads.json) and the character whose hair is listed
let heads = {};
let hairSource = null;
// head-local fit (Bip01_Head space: -X up, Y sideways, +Z front) taking a head of `src` to one of `dst`:
// scaled by the face width, top of the face and front of the face kept in place
function headFit(src, dst) {
  const a = heads[src], b = heads[dst];
  if (!a || !b) return null;
  const A = a.skull, B = b.skull;
  if (A && B) {
    // skull to skull (tools/hair_variants.py: outer surface of a close-fitting hairstyle):
    // crown on crown, skull height (crown to eyes or chin), width and depth (back of the skull to the
    // nose) each scaled, but kept within 10 % of their mean so the hair is not squashed.
    // Slightly enlarged so the other head does not poke through the hair.
    // height: crown to eyes when both are known, so fringes end at the same place over the eyes
    const su0 = a.eye != null && b.eye != null ? (b.eye - B.crown) / (a.eye - A.crown) : (b.chin - B.crown) / (a.chin - A.crown);
    const ss0 = B.half / A.half;
    const sf0 = (b.front - B.back) / (a.front - A.back);
    const mean = Math.cbrt(su0 * ss0 * sf0);
    const k = (v) => THREE.MathUtils.clamp(v, mean * 0.9, mean * 1.1) * 1.03;
    const su = k(su0), ss = k(ss0), sf = k(sf0);
    const za = (a.front + A.back) / 2, zb = (b.front + B.back) / 2;
    const lift = 0.015 * (b.chin - B.crown); // a hair's breadth above the crown
    return new THREE.Matrix4().makeTranslation(B.crown - lift, 0, zb)
      .multiply(new THREE.Matrix4().makeScale(su, ss, sf))
      .multiply(new THREE.Matrix4().makeTranslation(-A.crown, 0, -za));
  }
  const s = b.half / a.half;
  return new THREE.Matrix4().makeTranslation(b.top, 0, b.front)
    .multiply(new THREE.Matrix4().makeScale(s, s, s))
    .multiply(new THREE.Matrix4().makeTranslation(-a.top, 0, -a.front));
}
let state = null; // { char, root, bones, base: {code: {item, meshes}}, equipped: {slot: {item, meshes}}, manual: {code: bool}, mixer, clips, action }

// measure the character, then place ground, shadow camera and lights around it
function frame(obj) {
  fitRig(obj);
  setView($('view').value, false);
}
// the character (unless hidden in the World tab) and the characters placed in the scene
function fitRig(obj) {
  obj.updateMatrixWorld(true);
  const box = new THREE.Box3();
  if (world.liveShown || !world.count) {
    obj.traverse((o) => { if (o.isSkinnedMesh && o.visible) box.expandByObject(o, true); });
    if (box.isEmpty()) box.setFromObject(obj);
  }
  world.extendBox(box);
  const size = box.getSize(new THREE.Vector3());
  rig.box = box;
  rig.center = box.getCenter(new THREE.Vector3());
  rig.h = size.y;
  ground.position.set(rig.center.x, box.min.y, rig.center.z);
  ground.scale.setScalar(Math.max(size.x, size.y, size.z) * 1.5);
  const s = Math.max(size.y * 1.2, size.x * 0.75, size.z * 0.75);
  Object.assign(sun.shadow.camera, { left: -s, right: s, top: s, bottom: -s, near: 0.01, far: size.y * 6 + Math.max(size.x, size.z) * 2 });
  sun.shadow.camera.updateProjectionMatrix();
  applyLighting();
}

// camera framings: full body, bust, face (keys 1, 2, 3)
function setView(kind, smooth = true) {
  if (!rig.box) return;
  const { box, h } = rig;
  const head = new THREE.Vector3();
  const hb = state?.bones.get('Bip01_Head');
  if (hb) hb.getWorldPosition(head); else head.set(rig.center.x, box.max.y - h * 0.1, rig.center.z);
  let target, height;
  if (kind === 'face') { target = head.clone().add(new THREE.Vector3(0, h * 0.035, 0)); height = h * 0.32; }
  else if (kind === 'bust') { target = head.clone().add(new THREE.Vector3(0, -h * 0.07, 0)); height = h * 0.5; }
  // the whole scene: wide enough for every character of the World tab too
  else {
    // the part of the view beside the panel (resize() shifts the picture by a view offset)
    const free = camera.view?.enabled ? 1 + 2 * camera.view.offsetX / camera.view.fullWidth : 1;
    target = rig.center.clone();
    height = Math.max(h * 1.12, (box.max.x - box.min.x) * 1.12 / Math.max(camera.aspect * free, 0.3));
  }
  const dist = height / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
  const dir = kind === 'full' ? new THREE.Vector3(0.22, 0.06, 1).normalize() : new THREE.Vector3(0.12, 0.02, 1).normalize();
  const pos = target.clone().add(dir.multiplyScalar(dist));
  camera.near = dist / 100; camera.far = dist * 100; camera.updateProjectionMatrix();
  if (!smooth) { camera.position.copy(pos); controls.target.copy(target); controls.update(); return; }
  const p0 = camera.position.clone(), t0 = controls.target.clone(), start = performance.now();
  const step = () => {
    const k = Math.min(1, (performance.now() - start) / 450), e = 1 - (1 - k) ** 3;
    camera.position.lerpVectors(p0, pos, e); controls.target.lerpVectors(t0, target, e); controls.update();
    if (k < 1) requestAnimationFrame(step);
  };
  step();
}

// biped bones every character has at the same place in its own body (names as GLTFLoader gives them)
const SHARED_BONE = /^(Bip_Dummy|Bip01(_(Pelvis|Spine\d*|Neck\d*|Head|[LR]_(Clavicle|UpperArm|Forearm|Hand|Finger\w*|Thigh|Calf|Foot|Toe\w*)))?)$/;
// load one part and re-bind its skinned meshes to the character skeleton
async function loadPiece(item) {
  const gltf = await loadGLB(item.glb);
  const meshes = [];
  gltf.scene.traverse((o) => { if (o.isSkinnedMesh) meshes.push(o); });
  // Part.iff color variants: Texture1..3 replace the model textures named in Texture4..6
  const swap = {};
  const t = item.textures || [];
  for (let i = 0; i < 3; i++) if (t[i] && t[i + 3]) swap[t[i + 3].toLowerCase()] = t[i];
  // Bones that only exist in this part (hair strands, accessory roots...) are copied
  // into the character skeleton under their mapped parent, keeping their local transform.
  // A piece of another character only uses the shared biped bones of this one. Its other
  // bones (hair strands, neck ribbons...) may exist here under the same name but sit
  // elsewhere (Hana R and Cecilia R both have "Hair L Sideburns 01-04"): binding to them
  // stretches the strands. Those are copied from the owner's skeleton instead, under the
  // nearest shared ancestor, and renamed so this character's animation does not move them.
  const cross = item._owner && item._owner !== state.char.folder;
  let ownerBones = null, targetBind = null;
  if (cross) {
    // bind pose of this character (its skeleton file), in the frame of state.root
    const tg = await loadGLB(state.char.skeleton);
    tg.scene.updateMatrixWorld(true);
    targetBind = new Map();
    tg.scene.traverse((o) => { if (o !== tg.scene && !targetBind.has(o.name)) targetBind.set(o.name, o.matrixWorld.clone()); });
    const oc = manifest.characters.find((c) => c.folder === item._owner);
    if (oc?.skeleton) {
      const og = await loadGLB(oc.skeleton);
      og.scene.updateMatrixWorld(true);
      ownerBones = new Map();
      og.scene.traverse((o) => { if (!ownerBones.has(o.name)) ownerBones.set(o.name, o); });
    }
  }
  const extra = new Map();
  const mapBone = (b) => {
    if (!b || !b.isBone && !b.isObject3D) return state.root;
    if (extra.has(b)) return extra.get(b);
    const own = state.bones.get(b.name);
    if (own && (!cross || SHARED_BONE.test(b.name))) return own;
    const copy = new THREE.Bone();
    copy.name = cross ? b.name + '@' + item._owner : b.name;
    extra.set(b, copy);
    const ob = ownerBones?.get(b.name);
    let anc = ob?.parent;
    while (anc && !(SHARED_BONE.test(anc.name) && state.bones.has(anc.name))) anc = anc.parent;
    if (ob && anc) {
      // bind pose relative to the shared ancestor, both taken from the owner's skeleton
      new THREE.Matrix4().copy(anc.matrixWorld).invert().multiply(ob.matrixWorld)
        .decompose(copy.position, copy.quaternion, copy.scale);
      // the owner's chain from that ancestor down to the bone, to pose it from the owner's keys
      const chain = [];
      for (let o = ob; o && o !== anc; o = o.parent) chain.unshift({ name: o.name, p: o.position.clone(), q: o.quaternion.clone(), s: o.scale.clone() });
      copy.userData.chain = chain;
      copy.userData.rest = [copy.position.clone(), copy.quaternion.clone(), copy.scale.clone()]; // bind pose, for the export
      state.bones.get(anc.name).add(copy);
      return copy;
    }
    copy.position.copy(b.position); copy.quaternion.copy(b.quaternion); copy.scale.copy(b.scale);
    copy.userData.rest = [b.position.clone(), b.quaternion.clone(), b.scale.clone()];
    const parent = b.parent && b.parent !== gltf.scene && b.parent.parent ? mapBone(b.parent) : state.root;
    parent.add(copy);
    return copy;
  };
  return meshes.map((src) => {
    const sk = src.skeleton;
    const bones = sk.bones.map(mapBone);
    const mats = (Array.isArray(src.material) ? src.material : [src.material]).map((m) => {
      const orig = m.userData.texture || '';
      return makeMaterial(swap[orig.toLowerCase()] || orig, item.folder, item.combo ? hairMatch : null);
    });
    const mesh = new THREE.SkinnedMesh(src.geometry, mats.length > 1 ? mats : mats[0]);
    mesh.name = item.model;
    mesh.castShadow = true;
    mesh.frustumCulled = false;
    // a piece made for another character: refit it in the space of the head bone.
    // G takes the owner's bind pose to this character's: owner head space, then the fit, then
    // this head. Every bone gets the inverse bind matrix that puts its vertices there, so a
    // strand tied to the neck (whose offset from the head differs between characters) stays
    // on the fitted hair instead of sliding off it, and still follows the neck when it moves.
    let inverses = sk.boneInverses;
    const fit = cross ? headFit(item._owner, state.char.folder) : null;
    const hi = sk.bones.findIndex((b) => b.name === 'Bip01_Head');
    if (fit && hi >= 0 && targetBind) {
      const bindOf = (b) => {
        if (!b || b === state.root) return new THREE.Matrix4();
        if (targetBind.has(b.name)) return targetBind.get(b.name).clone();
        b.updateMatrix();
        return bindOf(b.parent).multiply(b.matrix);
      };
      const G = bindOf(bones[hi]).multiply(fit).multiply(sk.boneInverses[hi]);
      // body bones (spine, arms, legs of the few full-body pieces listed as hair) keep the
      // owner's bind: they follow this body as it is
      const onHead = (b) => !SHARED_BONE.test(b.name) || /^Bip01_(Head|Neck\d*)$/.test(b.name);
      inverses = bones.map((b, i) => (onHead(b) ? bindOf(b).invert().multiply(G) : sk.boneInverses[i]));
    }
    mesh.bind(new THREE.Skeleton(bones, inverses), src.bindMatrix);
    mesh.userData.extraBones = [...extra.values()];
    // strand bones copied from the owner: they play the owner's own keys of the current
    // animation (ownerHairPose), the way they move on the owner
    if (cross) mesh.userData.ownerAnim = { owner: item._owner, bones: [...extra.values()].filter((b) => b.userData.chain).map((b) => ({ b, rest: b.matrix.clone().compose(b.position, b.quaternion, b.scale) })) };
    state.root.add(mesh);
    return mesh;
  });
}

// ---------- strand bones of another character's hair ----------
// The game keys the hair bones in every character's animations, and every character has the
// same animations (same names). A hairstyle of another character keeps its owner's strand
// bones (renamed name@owner): each frame they take the owner's keys of the clip playing here.
const ownerClips = new Map(); // owner folder -> Promise<Map(clip name -> clip)>
const ownerTracks = new Map(); // owner|clip name|bone list -> [{ b, interp }]
function ownerClipsOf(owner) {
  if (!ownerClips.has(owner)) {
    const oc = manifest.characters.find((c) => c.folder === owner);
    ownerClips.set(owner, oc?.animations ? loadGLB(oc.animations).then((g) => new Map(g.animations.map((c) => [c.name, c]))) : Promise.resolve(new Map()));
    ownerClips.get(owner).then((m) => { ownerClips.set(owner, m); });
  }
  const m = ownerClips.get(owner);
  return m instanceof Map ? m : null; // still loading
}
const _om = new THREE.Matrix4(), _ol = new THREE.Matrix4(), _oq = new THREE.Quaternion();
function ownerHairPose() {
  if (!state) return;
  const a = state.action;
  for (const e of Object.values(state.equipped)) for (const mesh of e.meshes) {
    const oa = mesh.userData.ownerAnim;
    if (!oa?.bones.length) continue;
    const clip = a && ownerClipsOf(oa.owner)?.get(a.getClip().name);
    if (!clip) { for (const { b, rest } of oa.bones) rest.decompose(b.position, b.quaternion, b.scale); continue; }
    if (oa.cache?.clip !== clip) {
      const tracks = new Map(clip.tracks.filter((t) => t.name.endsWith('.quaternion')).map((t) => [t.name.slice(0, -11), t.createInterpolant()]));
      oa.cache = { clip, tracks };
    }
    const t = Math.min(a.time, clip.duration);
    const keyed = new Map();
    for (const { b } of oa.bones) {
      // owner's chain below the shared ancestor, each link keyed when the clip keys it
      _om.identity();
      for (const l of b.userData.chain) {
        let q = l.q;
        const it = oa.cache.tracks.get(l.name);
        if (it) { if (!keyed.has(l.name)) keyed.set(l.name, new THREE.Quaternion().fromArray(it.evaluate(t))); q = keyed.get(l.name); }
        _om.multiply(_ol.compose(l.p, q, l.s));
      }
      _om.decompose(b.position, b.quaternion, b.scale);
    }
  }
}

function disposePiece(entry) {
  entry?.meshes.forEach((m) => {
    m.removeFromParent();
    m.userData.extraBones?.forEach((b) => b.removeFromParent());
    (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => x.dispose());
    disposeBody(m);
  });
}

// body pieces: hidden when an equipped item replaces or covers them, unless forced in the panel.
// state.vis[code] = { vis, manual, by: name of what hides it }
// A few hats are flagged by the game as hiding the hair (!HA) but carry no hair of their own
// and are too small to cover the head (Cecilia's caps, hairpin and glasses): worn as they are,
// they leave the character bald. Those keep the hair. Wigs, helmets and masks are bigger.
function bareHairHider(e) {
  if (!e.item.hides?.includes('ha') || !e.meshes?.length) return false;
  if (e.bareHair === undefined) {
    let tris = 0, hair = false;
    for (const m of e.meshes) {
      const mats = [].concat(m.material);
      if (mats.some((x) => x.userData.tintKey === 'hair')) hair = true;
      const g = m.geometry;
      tris += (g.index ? g.index.count : g.attributes.position.count) / 3;
    }
    e.bareHair = !hair && tris < 120;
  }
  return e.bareHair;
}
function refreshVisibility() {
  if (!state) return;
  const by = new Map();
  const mark = (code, name) => { if (code && !by.has(code)) by.set(code, name); };
  for (const e of Object.values(state.equipped)) {
    const name = itemName(e.item);
    [e.item.replaces, ...(e.item.subs || []).map((s) => s.replaces)].forEach((c) => mark(c, name));
    const bare = bareHairHider(e);
    (e.item.hides || []).forEach((h) => { if (!(bare && (h === 'ha' || h === 'hb'))) mark(h, name); });
    // hair of another character covers the whole head: drop this character's back hair too
    if (e.item._owner && e.item._owner !== state.char.folder && e.item.replaces === 'ha') mark('hb', name);
  }
  // a body piece that is still there can cover another one (only items count for "still there")
  const byItems = new Set(by.keys());
  for (const [code, e] of Object.entries(state.base)) {
    if (!byItems.has(code)) e.item.hides.forEach((h) => mark(h, BASE_LABELS[code] || code));
  }
  state.vis = {};
  for (const [code, e] of Object.entries(state.base)) {
    const manual = code in state.manual;
    const vis = manual ? state.manual[code] : !by.has(code);
    e.meshes.forEach((m) => { m.visible = vis; });
    state.vis[code] = { vis, manual, by: by.get(code) || null };
  }
  applyBuiltinEarrings();
  applyTights();
  buildColors();
  // the chest follows the outside of what is visible
  if (body.bust) updateBody();
}

// Tights (data/clothes, slot "tights"): shoes and bottoms often carry a piece of bare leg
// painted with the skin texture. While tights are worn, those skin materials take the tights
// texture (the same skin atlas, repainted only on the legs), so the legs stay covered.
function applyTights() {
  const t = state.equipped.tights?.item;
  const found = t ? findTexture(t.textures?.[0], t.folder) : null;
  const map = found ? loadTexture(found[0]) : null;
  // a piece of the tights (upper / lower leg) goes when another item covers that part of the
  // leg (boots, socks, long trousers): their own leg already wears the tights texture
  if (t) {
    const covered = new Set();
    for (const [slot, e] of Object.entries(state.equipped)) if (slot !== 'tights') (e.item.hides || []).forEach((h) => covered.add(h));
    const code = new Map([t, ...(t.subs || [])].map((p) => [p.model, p.replaces]));
    state.equipped.tights.meshes.forEach((m) => { m.visible = !covered.has(code.get(m.name)); });
  }
  for (const [slot, e] of Object.entries(state.equipped)) {
    if (slot === 'tights' || slot === 'top') continue;
    for (const mesh of e.meshes || []) {
      for (const m of [].concat(mesh.material)) {
        if (!m.map || (m.userData.texName || '').toLowerCase() !== (t?.textures?.[3] || m.userData.tightsSrc || '').toLowerCase()) continue;
        if (t) m.userData.tightsSrc = t.textures[3];
        if (!m.userData.skinMap) m.userData.skinMap = m.map;
        const want = map || m.userData.skinMap;
        if (m.map !== want) { m.map = want; m.needsUpdate = true; }
      }
    }
  }
}

// ---------- earrings modelled into a character's own hair or face (Kaz) ----------
// The game has no item or option for them: they are small separate pieces of the hair or
// face model. They are found as small loose parts next to the ear lobes, and hidden by
// turning their triangles into points. state.manual._earrings: true = shown, false = hidden,
// unset = hidden only while other earrings are worn.
function builtinEarringEntries() {
  // only the character's own pieces: earrings on a game item are part of that item's design
  return [state.base.fc, state.base.ha, state.base.hb].filter(Boolean);
}
function findEarringTris(m, lobe, u) {
  const g = m.geometry, pos = g.attributes.position, n = pos.count;
  if (!g.index || n < 60) return [];
  const par = Int32Array.from({ length: n }, (_, i) => i);
  const root = (i) => { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i]; } return i; };
  const join = (a, b) => { a = root(a); b = root(b); if (a !== b) par[a] = b; };
  const weld = new Map();
  for (let i = 0; i < n; i++) {
    const k = `${pos.getX(i).toFixed(4)},${pos.getY(i).toFixed(4)},${pos.getZ(i).toFixed(4)}`;
    if (weld.has(k)) join(i, weld.get(k)); else weld.set(k, i);
  }
  const idx = g.index.array;
  for (let t = 0; t < idx.length; t += 3) { join(idx[t], idx[t + 1]); join(idx[t], idx[t + 2]); }
  const parts = new Map();
  for (let i = 0; i < n; i++) { const r = root(i); if (!parts.has(r)) parts.set(r, []); parts.get(r).push(i); }
  if (parts.size < 2) return [];
  const head = state.bones.get('Bip01_Head');
  const inv = head.matrixWorld.clone().invert(), v = new THREE.Vector3();
  const drop = new Set();
  for (const [r, verts] of parts) {
    if (verts.length > 400 || verts.length > n * 0.3) continue;
    let up = 0, side = 0, front = 0;
    const box = new THREE.Box3();
    for (const i of verts) {
      m.getVertexPosition(i, v).applyMatrix4(m.matrixWorld).applyMatrix4(inv);
      up -= v.x; side += Math.abs(v.y); front += v.z;
      box.expandByPoint(v);
    }
    up /= verts.length; side /= verts.length; front /= verts.length;
    // a jewel is small and compact (a strand of hair or a patch of skin is long)
    const size = box.getSize(v);
    if (Math.max(size.x, size.y, size.z) > 0.4 * u) continue;
    if (Math.hypot(side - lobe.side, up - lobe.up, front - lobe.front) < 0.6 * u && up < lobe.up + 0.1 * u) drop.add(r);
  }
  const tris = [];
  for (let t = 0; t < idx.length; t += 3) if (drop.has(root(idx[t]))) tris.push(t);
  return tris;
}
function builtinEarringMeshes() {
  const lobe = earLobe();
  if (!lobe) return [];
  const u = (heads[state.char.folder] || { half: 0.75 }).half;
  const out = [];
  for (const e of builtinEarringEntries()) for (const m of e.meshes) {
    if (!m.isSkinnedMesh) continue;
    if (!m.userData.earringTris) {
      state.root.updateMatrixWorld(true);
      m.userData.earringTris = findEarringTris(m, lobe, u);
    }
    if (m.userData.earringTris.length) out.push(m);
  }
  return out;
}
// The detected pieces leave the model (their triangles become points) and are drawn again
// as one skinned mesh per ear, with their own tint key: each ear can be hidden or recoloured.
const EARRING_KEY = 'builtin-earrings';
function earringMode() {
  const v = state.manual._earrings;
  if (v === true) return 'both';
  if (v === false) return 'off';
  return v || (state.equipped.earrings ? 'off' : 'both');
}
function earringMaterial(src) {
  const mats = [].concat(src.material);
  return mats.map((x) => {
    const m = x.userData.procSpec ? x.clone() : makeMaterial(x.userData.texName, state.char.folder);
    addTint(m, EARRING_KEY);
    return m;
  });
}
function splitEarrings(m) {
  if (m.userData.earringMeshes) return m.userData.earringMeshes;
  const head = state.bones.get('Bip01_Head'), lc = state.bones.get('Bip01_L_Clavicle');
  state.root.updateMatrixWorld(true);
  const inv = head.matrixWorld.clone().invert(), v = new THREE.Vector3();
  const leftSign = lc ? Math.sign(lc.getWorldPosition(v).applyMatrix4(inv).y) || 1 : 1;
  m.geometry = m.geometry.clone(); // the loaded geometry may be shared with other copies
  const idx = m.geometry.index.array, full = idx.slice();
  const sides = { L: [], R: [] };
  for (const t of m.userData.earringTris) {
    m.getVertexPosition(full[t], v).applyMatrix4(m.matrixWorld).applyMatrix4(inv);
    sides[Math.sign(v.y) === leftSign ? 'L' : 'R'].push(full[t], full[t + 1], full[t + 2]);
    idx[t + 1] = idx[t + 2] = idx[t]; // gone from the model
  }
  m.geometry.index.needsUpdate = true;
  const out = {};
  for (const [S, list] of Object.entries(sides)) {
    if (!list.length) continue;
    const g = new THREE.BufferGeometry();
    for (const [k, attr] of Object.entries(m.geometry.attributes)) g.setAttribute(k, attr);
    g.setIndex(list);
    const mats = earringMaterial(m);
    const e = new THREE.SkinnedMesh(g, mats.length > 1 ? mats[0] : mats[0]);
    e.name = m.name + '_earring_' + S;
    e.castShadow = true;
    e.frustumCulled = false;
    m.parent.add(e);
    e.bind(m.skeleton, m.bindMatrix);
    out[S] = e;
  }
  m.userData.earringMeshes = out;
  m.userData.earringStyle = $('style').value;
  return out;
}
function applyBuiltinEarrings() {
  const mode = earringMode();
  for (const m of builtinEarringMeshes()) {
    const parts = splitEarrings(m);
    if (m.userData.earringStyle !== $('style').value) {
      // rendering style changed: new materials in the new style
      for (const e of Object.values(parts)) { [].concat(e.material).forEach((x) => x.dispose()); e.material = earringMaterial(m)[0]; }
      m.userData.earringStyle = $('style').value;
    }
    for (const [S, e] of Object.entries(parts)) e.visible = m.visible && (mode === 'both' || mode === S);
  }
}
// Visage > Boucles d'oreilles: the character's own earrings (both, one ear, none) and their colour
function builtinEarringsEl() {
  if (!builtinEarringMeshes().length) return null;
  const box = document.createElement('div');
  const row = document.createElement('label');
  row.className = 'adjust';
  row.innerHTML = '<span>Porter</span><select>'
    + '<option value="auto">Auto (retirées si d\'autres boucles sont portées)</option>'
    + '<option value="both">Les deux</option><option value="L">Oreille gauche seulement</option>'
    + '<option value="R">Oreille droite seulement</option><option value="off">Aucune</option></select>';
  const sel = row.querySelector('select');
  const v = state.manual._earrings;
  sel.value = v === undefined ? 'auto' : v === true ? 'both' : v === false ? 'off' : v;
  sel.onchange = () => {
    if (sel.value === 'auto') delete state.manual._earrings; else state.manual._earrings = sel.value;
    refreshVisibility();
    scheduleCommit();
  };
  box.appendChild(row);
  box.appendChild(colorRow('Couleur des anneaux', 'Intensité à 0 = couleur d\'origine', tintFor(EARRING_KEY), () => scheduleCommit()));
  return box;
}

// ---------- silhouette (body.js): height, build, bust ----------
// every skinned piece worn or shown, with whether it was made for this character (its bind space)
function bodyPieces() {
  const out = [];
  const add = (e) => {
    const own = !e.item._owner || e.item._owner === state.char.folder;
    e.meshes?.forEach((m) => out.push([m, own]));
  };
  Object.values(state.base).forEach(add);
  Object.values(state.equipped).forEach(add);
  return out;
}
let bodyRefit = 0, bodyFitted = '';
// refit: the bracelets measure the wrist, which height and build change
function updateBody(refit = false) {
  if (!state?.rig) return;
  applyBody(state.rig, bodyPieces(), state.bones, state.root);
  markDirty();
  const key = `${body.height}|${body.weight}`;
  if (!refit || key === bodyFitted) return;
  clearTimeout(bodyRefit);
  bodyRefit = setTimeout(() => {
    bodyFitted = key;
    const e = state.equipped.bracelets;
    if (e) equip('bracelets', e.item, false).catch(fail);
  }, 250);
}
function bodyPanel() {
  const panel = document.createElement('div');
  panel.className = 'adjust';
  const rows = [];
  for (const [k, label, tip] of bodySliders(state.rig)) {
    const row = document.createElement('label');
    row.title = tip + ' Double-clic : valeur d\'origine.';
    row.innerHTML = `<span>${label}</span><input type="range" min="-1" max="1" step="0.01"><output></output>`;
    const r = row.querySelector('input'), o = row.querySelector('output');
    const show = () => { o.textContent = (body[k] > 0 ? '+' : '') + Math.round(body[k] * 100); };
    r.value = body[k];
    show();
    r.oninput = () => { body[k] = +r.value; show(); updateBody(true); scheduleCommit(); };
    r.ondblclick = () => { r.value = 0; r.oninput(); };
    rows.push(() => { r.value = body[k]; show(); });
    panel.appendChild(row);
  }
  if (!state.rig?.noBust && !state.rig?.bust) {
    const n = document.createElement('small');
    n.className = 'hint';
    n.textContent = 'Poitrine introuvable sur ce modèle : le réglage est sans effet.';
    panel.appendChild(n);
  }
  const reset = document.createElement('button');
  reset.className = 'pill small';
  reset.textContent = 'Silhouette d\'origine';
  reset.onclick = () => { Object.assign(body, BODY_ZERO); rows.forEach((f) => f()); updateBody(true); scheduleCommit(); };
  panel.appendChild(reset);
  return panel;
}

async function loadCharacter(char) {
  status('Chargement de ' + shortName(char) + '…');
  if (state) { state.mixer?.stopAllAction(); state.root.parent.removeFromParent(); }
  const gltf = await loadGLB(char.skeleton);
  const root = gltf.scene.clone(true);
  const bones = new Map();
  root.traverse((o) => { bones.set(o.name, o); });
  // PangYa characters face -Z; turn them toward the default camera
  const holder = new THREE.Group();
  holder.rotation.y = Math.PI;
  holder.add(root);
  scene.add(holder);
  world.onLiveHolder(holder);
  // colours measured on the previous character's textures ('hair', 'skin' are shared keys)
  dominantCache.clear();
  garmentPresetCache.clear();
  state = { char, root, bones, base: {}, equipped: {}, manual: {}, adjust: {}, mixer: new THREE.AnimationMixer(root), clips: [], action: null };

  await Promise.all(Object.entries(char.base).map(async ([code, item]) => {
    state.base[code] = { item, meshes: await loadPiece(item) };
  }));
  state.rig = makeRig((await loadGLB(char.skeleton)).scene, state.base.ts?.meshes || [],
    Object.values(state.base).flatMap((e) => e.meshes), char.folder);
  updateBody();
  measureSkin();
  refreshVisibility();
  updateMarks();
  buildSlots();
  frame(root);
  status(shortName(char));
  scheduleCommit();
  loadAnimations(char).catch(fail);
  blinkLoad(char.folder);
}

async function equip(slot, item, refit = true) {
  pendingEquips++;
  try {
    const prev = state.equipped[slot];
    delete state.equipped[slot];
    disposePiece(prev);
    if (slot === 'hair' && !item?.proc) { dominantCache.delete('hair'); garmentPresetCache.delete('hair'); }
    if (item?.proc) {
      refreshVisibility(); // the fit reads the visible hair and face
      state.equipped[slot] = { item, meshes: loadProcPiece(item, slot) };
      applyAdjust(slot);
    } else if (item) {
      const char = state.char;
      // the item plus its companion pieces (e.g. gloves + *_SUB_AM arm piece)
      const parts = await Promise.all([item, ...(item.subs || [])].map(loadPiece));
      const meshes = parts.flat();
      if (state.char !== char) return meshes.forEach((m) => { m.removeFromParent(); m.userData.extraBones?.forEach((b) => b.removeFromParent()); });
      state.equipped[slot] = { item, meshes };
      if (item.combo) setHairMatch();
    }
    updateBody();
    refreshVisibility();
    if (refit && ['hair', 'face', 'hat', 'top', 'gloves'].includes(slot)) await refitProc();
    if (slot === 'face' || slot === 'hair') updateMarks();
  } finally {
    pendingEquips--;
    scheduleCommit();
  }
}

// ---------- animations ----------
async function loadAnimations(char) {
  const sel = $('anim');
  sel.disabled = true;
  sel.innerHTML = '<option>Chargement des animations…</option>';
  if (!char.animations) { sel.innerHTML = '<option>Aucune animation</option>'; return; }
  const gltf = await loadGLB(char.animations);
  if (state.char !== char) return;
  state.clips = gltf.animations;
  sel.innerHTML = '<option value="-1">Pose de référence (T-pose)</option>';
  const groups = {};
  state.clips.forEach((c, i) => {
    const { fr, group } = motionInfo(c.name);
    if (!groups[group]) { groups[group] = document.createElement('optgroup'); groups[group].label = group; }
    const o = new Option(fr, i);
    o.title = c.name;
    groups[group].appendChild(o);
  });
  [...MOTION_GROUPS, ...Object.keys(groups)].forEach((g) => groups[g] && !groups[g].parentNode && sel.appendChild(groups[g]));
  sel.disabled = false;
  const idle = state.clips.findIndex((c) => c.name === '기본자세');
  sel.value = idle >= 0 ? idle : -1;
  playClip(+sel.value);
}

// Some clips (dances) do not end in the pose they start with, so a plain repeat jumps.
// Those loop with a short crossfade: near the end, a second copy of the clip starts from
// frame 0 and fades in while the first one finishes. seamOf caches the end/start gap.
const seams = new WeakMap();
function seamOf(clip) {
  if (seams.has(clip)) return seams.get(clip);
  const tracks = clip.tracks.filter((t) => t.name.endsWith('.quaternion') && t.times.length > 1);
  let gap = 0;
  if (tracks.length && clip.duration > 1) {
    const its = tracks.map((t) => t.createInterpolant());
    gap = its.reduce((sum, it) => {
      const q = Array.from(it.evaluate(0)), r = Array.from(it.evaluate(clip.duration));
      return sum + 2 * Math.acos(Math.min(1, Math.abs(q[0] * r[0] + q[1] * r[1] + q[2] * r[2] + q[3] * r[3])));
    }, 0) / its.length;
  }
  seams.set(clip, gap);
  return gap;
}
const clipTwins = new WeakMap();
const twinOf = (clip) => { if (!clipTwins.has(clip)) clipTwins.set(clip, clip.clone()); return clipTwins.get(clip); };
const FADE = 0.45; // seconds of overlap at the loop seam
function crossfadeLoop() {
  const a = state?.action;
  if (!a || !a.fadeLoop || a.paused || !$('loop').checked) return;
  const dur = a.getClip().duration;
  if (a.time < dur - FADE * a.timeScale || a.handedOver) return;
  a.handedOver = true;
  const clip = a.getClip(), base = a.baseClip;
  const next = state.mixer.clipAction(clip === base ? twinOf(base) : base);
  next.reset();
  next.setLoop(THREE.LoopOnce, 1);
  next.clampWhenFinished = true;
  next.timeScale = a.timeScale;
  next.fadeLoop = true; next.baseClip = base; next.handedOver = false;
  next.play();
  next.crossFadeFrom(a, FADE, false);
  setTimeout(() => { if (state?.action !== a) a.stop(); }, FADE * 1000 / Math.max(a.timeScale, 0.1) + 100);
  state.action = next;
}

function playClip(i) {
  state.mixer.stopAllAction();
  state.action = null;
  if (i < 0) { resetPose(); return; }
  const a = state.mixer.clipAction(state.clips[i]);
  a.reset();
  a.fadeLoop = seamOf(state.clips[i]) > 0.035; // ~2° average gap: loop with a crossfade
  a.baseClip = state.clips[i];
  a.handedOver = false;
  a.setLoop($('loop').checked && !a.fadeLoop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
  a.clampWhenFinished = true;
  a.timeScale = +$('speed').value;
  a.play();
  state.action = a;
  setPlayIcon(false);
}

// restore the bind pose stored in the skeleton glb
function resetPose() {
  const src = gltfCache.get(state.char.skeleton);
  src.then((g) => {
    g.scene.traverse((o) => {
      const b = state.bones.get(o.name);
      if (b && b !== o) { b.position.copy(o.position); b.quaternion.copy(o.quaternion); b.scale.copy(o.scale); }
    });
  });
}

// ---------- UI ----------
let activeSlot = 'hair';
const ICON_SVG = (id) => `<svg><use href="#${id}"/></svg>`;
const setPlayIcon = (paused) => { $('play').innerHTML = ICON_SVG(paused ? 'i-play' : 'i-pause'); $('play').title = (paused ? 'Lecture' : 'Pause') + ' (Espace)'; };
const bgImg = (u) => (u ? `url("${url(u)}")` : '');

// items of a slot grouped by model: one entry per model, color variants inside
const hairChar = (slot) => (slot === 'hair' && hairSource
  ? manifest.characters.find((c) => c.folder === hairSource) || state.char : state.char);
// hairSource '*' = the hairstyles of every character, current character first
const slotItems = (slot) => (slot === 'hair' && hairSource === '*'
  ? [state.char, ...manifest.characters.filter((c) => c !== state.char)].flatMap((c) => (c.slots.hair || []).filter((it) => !(it.proc || it.combo) || c === state.char))
  : hairChar(slot).slots[slot] || []);
const ownerName = (folder) => shortName(manifest.characters.find((c) => c.folder === folder) || { name: folder });
function modelGroups(slot, q) {
  const byModel = new Map();
  for (const it of (q ? state.char.slots[slot] : slotItems(slot)) || []) {
    if (q && ![it.fr || '', it.name, it.model].some((t) => t.toLowerCase().includes(q))) continue;
    const key = it._owner + '|' + it.model; // same file name can exist for two characters
    if (!byModel.has(key)) byModel.set(key, []);
    byModel.get(key).push(it);
  }
  return [...byModel.values()];
}
const availableSlots = () => SLOT_ORDER.filter((s) => state.char.slots[s]?.length);

// ---------- body zones: every setting of a body part in one place ----------
// slots: outfit slots of the zone; base: body pieces whose visibility is set there;
// view: camera framing used when the zone is picked (Ambiance > Caméra)
const ZONES = [
  { id: 'all', label: 'Ensemble', icon: 'i-layers', slots: [], base: [], view: 'full' },
  { id: 'head', label: 'Tête', icon: 'i-head', slots: ['hair', 'hat', 'ears'], base: ['ha', 'hb'], view: 'face' },
  { id: 'face', label: 'Visage', icon: 'i-face', slots: ['face', 'face_acc', 'glasses', 'earrings', 'piercings'], base: ['fc'], view: 'face' },
  { id: 'upper', label: 'Haut', icon: 'i-shirt', slots: ['top'], base: ['ts', 'am'], view: 'bust' },
  { id: 'hands', label: 'Mains', icon: 'i-hand', slots: ['gloves', 'bracelets'], base: ['hn', 'wr'], view: 'bust' },
  { id: 'lower', label: 'Bas', icon: 'i-pants', slots: ['bottom', 'tights', 'shoes'], base: ['pv', 'la', 'lb', 'lg', 'ft'], view: 'full' },
  { id: 'extra', label: 'Accessoires', icon: 'i-sparkle', slots: ['back', 'accessory'], base: [], view: 'full' },
];
const KNOWN_BASE = new Set(ZONES.flatMap((z) => z.base));
// body pieces a slot stands in for: their colours are shown while the slot is empty
const SLOT_BASE = { hair: ['ha', 'hb'], face: ['fc'], top: ['ts', 'am'], gloves: ['hn', 'wr'], bottom: ['pv', 'la', 'lb', 'lg'], shoes: ['ft'] };
const zoneOf = (slot) => ZONES.find((z) => z.slots.includes(slot)) || ZONES[0];
const zoneSlots = (z) => z.slots.filter((s) => state.char.slots[s]?.length);
// unknown body piece codes go to the upper body
const zoneBase = (z) => [...z.base, ...(z.id === 'upper' ? Object.keys(state.base).filter((c) => !KNOWN_BASE.has(c)) : [])]
  .filter((c) => state.base[c]);
const visibleZones = () => ZONES.filter((z) => z.id === 'all' || zoneSlots(z).length || zoneBase(z).length);
const currentZone = () => visibleZones().find((z) => z.id === ui.zone) || ZONES[0];
const filterQ = () => $('filter').value.trim().toLowerCase();

// panel preferences, kept in the browser
const UI_KEY = 'pangya-closet.ui';
const ui = Object.assign({ zone: 'all', open: {}, pw: 500, collapsed: false, autoFrame: true, locks: [] },
  (() => { try { return JSON.parse(localStorage.getItem(UI_KEY)) || {}; } catch { return {}; } })());
const saveUi = () => { try { localStorage.setItem(UI_KEY, JSON.stringify(ui)); } catch { /* private mode */ } };

// ---------- rail: zones, then Ambiance and Looks ----------
let pane = 'dress';
function syncTabs() {
  for (const t of document.querySelectorAll('.rail .tab[data-tab]')) {
    const on = t.dataset.tab === pane && (pane !== 'dress' || t.dataset.zone === currentZone().id);
    t.classList.toggle('on', on);
    t.setAttribute('aria-selected', on);
    t.tabIndex = on ? 0 : -1;
  }
  for (const p of document.querySelectorAll('.pane')) p.classList.toggle('on', p.dataset.pane === pane);
  $('pane-dress').setAttribute('aria-labelledby', 'tab-' + currentZone().id);
}
function showPane(name) {
  pane = name;
  if (ui.collapsed) setCollapsed(false);
  syncTabs();
  world.onPane();
  markDirty();
}
function buildZoneTabs() {
  const box = $('zone-tabs');
  const focused = box.contains(document.activeElement) && document.activeElement.dataset.zone;
  box.innerHTML = '';
  for (const z of visibleZones()) {
    const b = document.createElement('button');
    b.className = 'tab';
    b.id = 'tab-' + z.id;
    b.setAttribute('role', 'tab');
    b.setAttribute('aria-controls', 'pane-dress');
    b.dataset.tab = 'dress';
    b.dataset.zone = z.id;
    const worn = zoneSlots(z).filter((s) => state.equipped[s]).length;
    b.title = z.id === 'all' ? 'Vue d\'ensemble : tenue portée, peau, harmonie des couleurs'
      : z.label + ' : ' + zoneSlots(z).map((s) => SLOT_LABELS[s]).join(', ');
    b.innerHTML = ICON_SVG(z.icon) + `<span>${z.label}</span>` + (worn ? '<i class="dot"></i>' : '');
    if (worn) b.setAttribute('aria-description', `${worn} pièce${worn > 1 ? 's' : ''} portée${worn > 1 ? 's' : ''}`);
    b.onclick = () => selectZone(z.id);
    box.appendChild(b);
  }
  syncTabs();
  if (focused) $('tab-' + focused)?.focus();
}
function selectZone(id, slot) {
  const prev = currentZone().id;
  ui.zone = id;
  saveUi();
  const z = currentZone();
  const slots = zoneSlots(z);
  if (slot && slots.includes(slot)) activeSlot = slot;
  else if (!slots.includes(activeSlot)) activeSlot = slots[0] || activeSlot;
  $('filter').value = '';
  showPane('dress');
  buildSlots();
  $('zone-body').scrollTop = 0;
  if (ui.autoFrame && z.id !== prev && state) pickOption('view', z.view);
}

// ---------- dressing pane: slot chips, sections, items ----------
const SLOT_SHORT = {
  hair: 'Coiffure', hat: 'Chapeau', ears: 'Oreilles', face: 'Visage', face_acc: 'Accessoire', glasses: 'Lunettes', earrings: 'Boucles', piercings: 'Piercings', bracelets: 'Bracelets',
  top: 'Haut', gloves: 'Gants', bottom: 'Bas', tights: 'Collants', shoes: 'Chaussures', back: 'Dos', accessory: 'Accessoire',
};
function buildSlots() {
  if (!state) return;
  const z = currentZone();
  const slots = zoneSlots(z);
  if (z.id !== 'all' && !slots.includes(activeSlot)) activeSlot = slots[0];
  $('zone-title').textContent = z.label;
  buildZoneTabs();
  buildChips();
  buildItems();
}
function slotThumb(th, slot) {
  const cur = state.equipped[slot]?.item;
  const rendered = cur && thumbCache.get(cur.glb + '|' + (cur.textures || []).join(','));
  if (cur && (!cur.icon || cur.variant) && typeof rendered === 'string') th.style.backgroundImage = `url("${rendered}")`;
  else th.style.backgroundImage = bgImg(cur?.icon);
  if (!th.style.backgroundImage) th.textContent = (SLOT_SHORT[slot] || SLOT_LABELS[slot]).slice(0, 3);
}
function buildChips() {
  const box = $('zone-chips');
  box.innerHTML = '';
  const slots = zoneSlots(currentZone());
  box.hidden = !!filterQ() || slots.length < 2; // one slot: nothing to pick
  for (const slot of slots) {
    const cur = state.equipped[slot]?.item;
    const on = slot === activeSlot;
    const b = document.createElement('button');
    b.className = 'chip' + (on ? ' on' : '') + (cur ? ' worn' : '');
    b.setAttribute('role', 'tab');
    b.setAttribute('aria-selected', on);
    b.title = SLOT_LABELS[slot] + ' : ' + (cur ? itemName(cur) : 'aucun') + (ui.locks.includes(slot) ? ' (verrouillé)' : '');
    b.innerHTML = '<span class="thumb"></span><span class="lbl"><b></b><small></small></span>';
    slotThumb(b.querySelector('.thumb'), slot);
    b.querySelector('b').textContent = SLOT_SHORT[slot];
    if (ui.locks.includes(slot)) b.querySelector('b').insertAdjacentHTML('beforeend', ICON_SVG('i-lock'));
    b.querySelector('small').textContent = cur ? itemName(cur) : 'Aucun';
    b.onclick = () => { activeSlot = slot; buildChips(); buildItems(); $('zone-body').scrollTop = 0; };
    box.appendChild(b);
  }
}

function card(name, icon, on, badge, where) {
  const b = document.createElement('button');
  b.className = 'card' + (on ? ' on' : '');
  b.setAttribute('aria-pressed', !!on);
  b.innerHTML = '<span class="img"></span><span class="nm"></span>';
  const img = b.querySelector('.img');
  if (icon === 'none') { img.classList.add('none'); img.innerHTML = ICON_SVG('i-x'); }
  else if (icon) img.style.backgroundImage = bgImg(icon);
  else img.classList.add('missing');
  b.querySelector('.nm').textContent = name;
  if (badge) b.insertAdjacentHTML('beforeend', `<span class="badge" title="${badge} coloris">${badge}</span>`);
  if (where) b.insertAdjacentHTML('beforeend', `<span class="where">${where}</span>`);
  return b;
}

// equip from the panel, refresh it and offer to undo
const UNDO_ACTION = { label: 'Annuler', fn: () => travel(-1) };
function wear(slot, item, then) {
  const kb = document.activeElement?.matches?.(':focus-visible') && $('items').contains(document.activeElement);
  return equip(slot, item).then(() => {
    then?.();
    buildSlots();
    if (kb) $('items').querySelector('.card.on')?.focus({ preventScroll: true });
    status(`${SLOT_LABELS[slot]} : ${item ? itemName(item) : 'retiré'}`, false, UNDO_ACTION);
  }).catch(fail);
}

function buildItems() {
  const box = $('items');
  const wrap = $('zone-body');
  const scroll = wrap.scrollTop;
  box.innerHTML = '';
  const head = $('items-head');
  head.innerHTML = '';
  const q = filterQ();
  $('filter-clear').hidden = !q;
  buildSections();
  const z = currentZone();
  if (q) {
    // results of every slot, grouped by zone then slot
    let n = 0;
    for (const zz of ZONES) for (const slot of zoneSlots(zz)) {
      const groups = modelGroups(slot, q);
      if (!groups.length) continue;
      const h = document.createElement('div');
      h.className = 'grid-h';
      h.textContent = `${zz.label} › ${SLOT_LABELS[slot]}`;
      h.insertAdjacentHTML('beforeend', `<small>${groups.length}</small>`);
      box.appendChild(h);
      const cur = state.equipped[slot]?.item;
      for (const group of groups) {
        n++;
        const on = group.includes(cur);
        const shown = on ? cur : group[0];
        const b = card(itemName(shown), shown.variant ? null : shown.icon, on, group.length > 1 ? group.length : '', shown.variant ? '✂' : '');
        if (!shown.icon || shown.variant) wantThumb(b.querySelector('.img'), shown);
        b.title = `${itemName(shown)}\n${shown.name}`;
        b.onclick = () => wear(slot, group[0], () => { activeSlot = slot; ui.zone = zz.id; saveUi(); });
        box.appendChild(b);
      }
    }
    head.innerHTML = n ? `<b>Résultats</b><small>${n} modèle${n > 1 ? 's' : ''}</small>` : '';
    if (!n) box.insertAdjacentHTML('beforeend', '<div class="empty">Aucun objet trouvé</div>');
    wrap.scrollTop = scroll;
    return;
  }
  if (z.id === 'all') { wrap.scrollTop = scroll; return; }
  const slot = activeSlot;
  const groups = modelGroups(slot, '');
  head.innerHTML = `<b>${SLOT_LABELS[slot]}</b><small>${groups.length} modèle${groups.length > 1 ? 's' : ''}</small>`;
  if (slot === 'hair') {
    // hairstyles of any character, refitted to this head
    const row = document.createElement('div');
    row.className = 'hair-src';
    row.innerHTML = '<span>Coiffures de</span><select aria-label="Coiffures de quel perso"></select>';
    const sel = row.querySelector('select');
    sel.add(new Option('Toutes les coiffures', '*'));
    for (const c of manifest.characters) sel.add(new Option(shortName(c) + (c === state.char ? ' (perso actuel)' : ''), c.folder));
    sel.value = hairSource || state.char.folder;
    sel.onchange = () => { hairSource = sel.value === state.char.folder ? null : sel.value; buildItems(); };
    box.appendChild(row);
  }
  if (slot === 'piercings') {
    const n = PIERCING_SPOTS.reduce((k, d) => k + d[4].length, 0);
    head.innerHTML = `<b>${SLOT_LABELS[slot]}</b><small>${n} piercings · clic pour ajouter ou retirer</small>`;
    piercingGrid(box); wrap.scrollTop = scroll; return;
  }
  const none = card('Aucun', 'none', !state.equipped[slot]);
  none.title = SLOT_BASE[slot] ? 'Retirer : le perso reprend sa pièce de base' : 'Retirer';
  none.onclick = () => wear(slot, null);
  box.appendChild(none);
  const cur = state.equipped[slot]?.item;
  for (const group of groups) {
    const on = group.includes(cur);
    const shown = on ? cur : group[0];
    const where = [hairSource === '*' && slot === 'hair' ? ownerName(shown._owner) : '', shown.variant ? '✂' : ''].filter(Boolean).join(' ');
    const b = card(itemName(shown), shown.variant ? null : shown.icon, on, group.length > 1 ? group.length : '', where);
    if (!shown.icon || shown.variant) wantThumb(b.querySelector('.img'), shown);
    b.title = `${itemName(shown)}\n${shown.name}`;
    b.onclick = () => wear(slot, group[0]);
    box.appendChild(b);
  }
  wrap.scrollTop = scroll;
}

// one foldable block of the pane; its open state is kept per kind of block
function section(id, title, body, open = true) {
  const d = document.createElement('details');
  d.className = 'sec';
  d.dataset.sec = id;
  d.open = ui.open[id] ?? open;
  d.ontoggle = () => { ui.open[id] = d.open; saveUi(); };
  const s = document.createElement('summary');
  s.textContent = title;
  d.append(s, body);
  return d;
}
let sectionRetry = false; // a garment texture is still loading: its colour presets come later
function buildSections() {
  const box = $('sections');
  if (!box || !state) return;
  clearTimeout(buildSections.timer);
  box.innerHTML = '';
  if (filterQ()) return;
  sectionRetry = false;
  const z = currentZone();
  if (z.id === 'all') overview(box);
  else {
    const slot = activeSlot;
    const cur = state.equipped[slot]?.item;
    box.appendChild(wornCard(slot));
    const v = variantsEl(slot);
    if (v) box.appendChild(section('coloris', 'Coloris du modèle', v));
    const c = slotColorsEl(slot);
    if (c) box.appendChild(section('couleur', cur ? 'Couleur de la pièce' : 'Couleur de la pièce de base', c));
    const extra = z.id === 'head' ? ['cheveux', 'Couleur des cheveux', makeHair()]
      : z.id === 'face' ? ['yeux', 'Couleur des yeux', makeEyes()]
        : z.id === 'hands' ? ['ongles', 'Vernis à ongles', makeNails()] : null;
    if (extra?.[2]) box.appendChild(section(...extra));
    // skin marks and stickers (marks.js)
    const markZone = z.id === 'face' ? 'face' : ['upper', 'hands', 'lower'].includes(z.id) ? 'body' : null;
    if (markZone) {
      const r = skinTone.amount.value > 0 ? skinTone.target.value : skinTone.ref.value;
      const skinHex = '#' + new THREE.Color(r.x, r.y, r.z).getHexString();
      if (markZone === 'face') {
        box.appendChild(section('maquillage', 'Maquillage', makeupPanel(skinHex, (rebuild) => {
          updateMarks();
          if (rebuild) buildSections();
          scheduleCommit();
        })));
      }
      box.appendChild(section('marques-' + markZone, markZone === 'face' ? 'Marques et stickers' : 'Pansements',
        marksPanel(markZone, skinHex, () => { updateMarks(); buildSections(); scheduleCommit(); })));
    }
    if (slot === 'piercings' && cur) box.appendChild(section('piercings-portes', 'Piercings portés', piercingPanel(slot)));
    if (slot === 'earrings') { const b = builtinEarringsEl(); if (b) box.appendChild(section('origine', 'Boucles d\'oreilles d\'origine', b)); }
    if (cur?.proc) box.appendChild(section('ajust', 'Ajustement', adjustPanel(slot), false));
    const vis = visibilityEl(z);
    if (vis) box.appendChild(section('corps', 'Pièces du corps', vis, false));
  }
  buildSections.tries = sectionRetry ? (buildSections.tries || 0) + 1 : 0;
  if (sectionRetry && buildSections.tries < 15) buildSections.timer = setTimeout(buildSections, 400);
}
const buildColors = () => buildSections();

// the piece worn in the slot: name, lock for Aléatoire / Tenue de base, remove
function wornCard(slot) {
  const cur = state.equipped[slot]?.item;
  const el = document.createElement('div');
  el.className = 'wearing' + (cur ? ' on' : '');
  el.innerHTML = '<span class="thumb"></span><div class="lbl"><small></small><b></b></div>';
  slotThumb(el.querySelector('.thumb'), slot);
  el.querySelector('small').textContent = SLOT_LABELS[slot];
  el.querySelector('b').textContent = cur ? itemName(cur)
    : SLOT_BASE[slot]?.some((c) => state.base[c]) ? 'Pièce de base du perso' : 'Aucun';
  const locked = ui.locks.includes(slot);
  const lock = document.createElement('button');
  lock.className = 'icon small lock' + (locked ? ' on' : '');
  lock.setAttribute('aria-pressed', locked);
  lock.setAttribute('aria-label', 'Verrouiller ' + SLOT_LABELS[slot]);
  lock.title = locked ? 'Verrouillé : Aléatoire et Tenue de base gardent cette pièce' : 'Verrouiller : Aléatoire et Tenue de base garderont cette pièce';
  lock.innerHTML = ICON_SVG(locked ? 'i-lock' : 'i-unlock');
  lock.onclick = () => toggleLock(slot);
  el.appendChild(lock);
  if (cur) {
    const rm = document.createElement('button');
    rm.className = 'pill small';
    rm.innerHTML = ICON_SVG('i-x') + 'Retirer';
    rm.onclick = () => wear(slot, null);
    el.appendChild(rm);
  }
  return el;
}
function toggleLock(slot) {
  const i = ui.locks.indexOf(slot);
  if (i >= 0) ui.locks.splice(i, 1); else ui.locks.push(slot);
  saveUi();
  buildChips();
  buildSections();
  status(`${SLOT_LABELS[slot]} ${i >= 0 ? 'déverrouillé' : 'verrouillé'}`);
}

// colours of the piece in the slot (the body piece it stands in for while the slot is empty)
const texLabel = (n) => (n || '').replace(/\.(jpg|dds|tga|png)$/i, '').replace(/^\[?\d?#?/, '');
function slotTintKeys(slot) {
  const e = state.equipped[slot];
  const pieces = e ? [e] : (SLOT_BASE[slot] || []).map((c) => state.base[c]).filter(Boolean);
  const keys = new Map(); // tint key -> texture name
  for (const p of pieces) for (const m of p.meshes) {
    if (!m.visible) continue;
    for (const x of [].concat(m.material)) {
      const k = x.userData.tintKey;
      if (!k || k === 'skin' || k === 'hair' || keys.has(k)) continue;
      keys.set(k, texLabel(x.userData.texName));
    }
  }
  return keys;
}
function slotColorsEl(slot) {
  const keys = slotTintKeys(slot);
  if (!keys.size) return null;
  const box = document.createElement('div');
  let i = 0;
  for (const [k, tex] of keys) box.appendChild(garmentRow(keys.size > 1 ? `Teinte ${++i}` : 'Teinte', tex, k));
  return box;
}
// colour picker + intensity + three suggested colours for one tint key
function garmentRow(name, sub, k) {
  const t = tintFor(k);
  const row = colorRow(name, sub, t);
  const presets = k === 'skin' ? null : garmentPresets(k);
  if (k !== 'skin' && !presets) sectionRetry = true; // texture still loading
  if (presets) {
    const mini = document.createElement('div');
    mini.className = 'mini';
    for (const [title, hex] of [['Couleur d\'origine', null], ...presets]) {
      const b = document.createElement('button');
      b.title = title;
      b.setAttribute('aria-label', title);
      if (hex) b.style.background = hex; else b.innerHTML = ICON_SVG('i-undo');
      const on = hex ? t.amount.value > 0 && t.hex === hex : t.amount.value === 0;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on);
      b.onclick = () => {
        if (hex) { t.hex = hex; t.color.value.set(hex); t.amount.value = 1; } else t.amount.value = 0;
        buildSections();
      };
      mini.appendChild(b);
    }
    row.insertBefore(mini, row.querySelector('input[type=color]'));
  }
  return row;
}

// body pieces of the zone: shown, hidden by the outfit, or forced
function visibilityEl(z) {
  const codes = zoneBase(z);
  if (!codes.length) return null;
  const box = document.createElement('div');
  box.className = 'vis';
  box.innerHTML = '<p class="hint">Les pièces couvertes par la tenue se cachent toutes seules. Force leur affichage ici.</p>';
  for (const code of codes) {
    const v = state.vis?.[code] || { vis: true };
    const row = document.createElement('div');
    row.className = 'vis-row';
    const l = document.createElement('label');
    l.className = 'switch';
    l.title = state.base[code].item.model;
    l.innerHTML = '<input type="checkbox"><span></span>';
    const cb = l.querySelector('input');
    cb.checked = v.vis;
    cb.onchange = () => { state.manual[code] = cb.checked; refreshVisibility(); };
    const sm = document.createElement('small');
    sm.textContent = v.manual ? (v.vis ? 'Affiché (forcé)' : 'Caché (forcé)') : v.by ? `Caché par ${v.by}` : 'Visible';
    l.append(BASE_LABELS[code] || code, sm);
    row.appendChild(l);
    if (v.manual) {
      const auto = document.createElement('button');
      auto.className = 'pill small';
      auto.textContent = 'Auto';
      auto.title = 'Revenir à l\'affichage automatique';
      auto.onclick = () => { delete state.manual[code]; refreshVisibility(); };
      row.appendChild(auto);
    }
    box.appendChild(row);
  }
  return box;
}

// Ensemble: what is worn, skin, outfit harmony, every colour
function overview(box) {
  const list = document.createElement('div');
  list.className = 'summary';
  for (const z of visibleZones()) {
    const slots = z.id === 'all' ? [] : zoneSlots(z);
    if (!slots.length) continue;
    const g = document.createElement('div');
    g.className = 'sum-zone';
    const h = document.createElement('button');
    h.className = 'sum-h';
    h.innerHTML = ICON_SVG(z.icon) + `<span>${z.label}</span>`;
    h.title = `Aller à ${z.label}`;
    h.onclick = () => selectZone(z.id);
    g.appendChild(h);
    for (const slot of slots) {
      const cur = state.equipped[slot]?.item;
      const b = document.createElement('button');
      b.className = 'sum-row' + (cur ? ' worn' : '');
      b.innerHTML = '<span class="thumb"></span><span class="lbl"><b></b><small></small></span>';
      slotThumb(b.querySelector('.thumb'), slot);
      b.querySelector('b').textContent = SLOT_LABELS[slot];
      if (ui.locks.includes(slot)) b.querySelector('b').insertAdjacentHTML('beforeend', ICON_SVG('i-lock'));
      b.querySelector('small').textContent = cur ? itemName(cur) : 'Aucun';
      b.title = `Aller à ${z.label} › ${SLOT_LABELS[slot]}`;
      b.onclick = () => selectZone(z.id, slot);
      g.appendChild(b);
    }
    list.appendChild(g);
  }
  box.appendChild(section('resume', 'Tenue portée', list));
  box.appendChild(section('silhouette', 'Silhouette', bodyPanel()));
  box.appendChild(section('peau', 'Teinte de peau', makeSkin()));
  // garments in the order the harmony tool colours them: top, bottom, shoes, then the rest
  const ROLE = { top: 0, ts: 0, bottom: 1, pv: 1, shoes: 2, ft: 2 };
  const garments = [];
  const seen = new Set();
  const rows = new Map(); // key -> [name, sub]
  const collect = (slotOrCode, label, e) => e.meshes.forEach((m) => {
    if (!m.visible) return;
    [].concat(m.material).forEach((x) => {
      const k = x.userData.tintKey;
      if (!k || k === 'hair') return; // hair has its own section
      if (!rows.has(k)) rows.set(k, k === 'skin' ? ['Peau', ''] : [label, texLabel(x.userData.texName)]);
      // glasses and ears keep their own colour: the harmony recolours the clothes only
      if (k === 'skin' || k.startsWith('proc:') || seen.has(k)) return;
      seen.add(k);
      garments.push({ k, role: ROLE[slotOrCode] ?? 3 });
    });
  });
  for (const slot of SLOT_ORDER) if (state.equipped[slot]) collect(slot, itemName(state.equipped[slot].item), state.equipped[slot]);
  for (const [code, e] of Object.entries(state.base)) collect(code, BASE_LABELS[code] || code, e);
  garments.sort((a, b) => a.role - b.role);
  if (garments.length) box.appendChild(section('harmonie', 'Harmonie de la tenue', harmonyPanel(garments)));
  const all = document.createElement('div');
  const rank = (k) => (k === 'skin' ? 0 : 1);
  for (const k of [...rows.keys()].sort((a, b) => rank(a) - rank(b))) {
    const [name, sub] = rows.get(k);
    all.appendChild(garmentRow(name, sub, k));
  }
  const reset = document.createElement('button');
  reset.className = 'pill wide';
  reset.innerHTML = ICON_SVG('i-undo') + 'Toutes les couleurs d\'origine';
  reset.onclick = resetColors;
  all.appendChild(reset);
  box.appendChild(section('toutes', 'Toutes les couleurs, pièce par pièce', all, false));
}

// ---------- rendered thumbnails (items without a shop icon, and the cut hairstyles) ----------
// A small second renderer draws the piece alone, in its bind pose, three-quarter view.
const thumbCache = new Map(); // glb + textures -> data URL (or a promise of it)
let thumbRenderer = null;
const thumbQueue = [];
let thumbBusy = false;
const thumbObserver = new IntersectionObserver((entries) => {
  for (const en of entries) {
    if (!en.isIntersecting) continue;
    thumbObserver.unobserve(en.target);
    thumbQueue.push(en.target);
  }
  pumpThumbs();
}, { rootMargin: '200px' });
function wantThumb(img, item) {
  const key = item.glb + '|' + (item.textures || []).join(',');
  const done = thumbCache.get(key);
  if (typeof done === 'string') { img.classList.remove('missing'); img.style.backgroundImage = `url("${done}")`; return; }
  img.classList.add('missing', 'pending');
  img._thumb = { key, item };
  thumbObserver.observe(img);
}
async function pumpThumbs() {
  if (thumbBusy) return;
  thumbBusy = true;
  while (thumbQueue.length) {
    const img = thumbQueue.shift();
    if (!img.isConnected) continue;
    const { key, item } = img._thumb;
    try {
      if (!thumbCache.has(key)) thumbCache.set(key, await renderThumb(item));
      const u = thumbCache.get(key);
      img.classList.remove('missing', 'pending');
      img.style.backgroundImage = `url("${u}")`;
    } catch (e) { console.warn('aperçu impossible', item.glb, e); img.classList.remove('pending'); }
  }
  thumbBusy = false;
}
function ensureThumbRenderer() {
  if (thumbRenderer) return;
  thumbRenderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  thumbRenderer.setSize(160, 160);
  thumbRenderer.outputColorSpace = THREE.SRGBColorSpace;
}
async function renderThumb(item) {
  const S = 160;
  ensureThumbRenderer();
  if (item.proc) return renderProcThumb(item, S);
  const gltf = await loadGLB(item.glb);
  const swap = {};
  const t = item.textures || [];
  for (let i = 0; i < 3; i++) if (t[i] && t[i + 3]) swap[t[i + 3].toLowerCase()] = t[i];
  const sc = new THREE.Scene();
  sc.add(new THREE.HemisphereLight(0xffffff, 0x8a90a0, 2.2));
  const sun = new THREE.DirectionalLight(0xffffff, 1.4);
  sun.position.set(2, 3, 4);
  sc.add(sun);
  const group = new THREE.Group();
  group.rotation.y = Math.PI; // pieces face -Z, like the characters
  const maps = [];
  gltf.scene.traverse((o) => {
    if (!o.isMesh) return;
    const mats = [].concat(o.material).map((m) => {
      const orig = m.userData.texture || '';
      const found = findTexture(swap[orig.toLowerCase()] || orig, item.folder);
      const p = { side: THREE.DoubleSide, color: found ? 0xffffff : 0xd8d8d8 };
      if (found) {
        p.map = loadTexture(found[0]); maps.push(p.map);
        if (found[1]) { p.alphaMap = loadTexture(found[1]); p.alphaMap.colorSpace = THREE.NoColorSpace; p.alphaTest = 0.5; maps.push(p.alphaMap); }
      }
      return new THREE.MeshLambertMaterial(p);
    });
    // bind-pose geometry as a plain mesh (no skeleton needed for a still)
    group.add(new THREE.Mesh(o.geometry, mats.length > 1 ? mats : mats[0]));
  });
  sc.add(group);
  // wait for the textures (cached after the first use)
  const t0 = performance.now();
  while (maps.some((m) => !m.image?.width) && performance.now() - t0 < 4000) await new Promise((r) => setTimeout(r, 50));
  const box = new THREE.Box3().setFromObject(group);
  const size = box.getSize(new THREE.Vector3()), center = box.getCenter(new THREE.Vector3());
  const cam = new THREE.PerspectiveCamera(30, 1, 0.01, 1000);
  const r = Math.max(size.x, size.y, size.z) * 0.62;
  const dist = r / Math.tan(THREE.MathUtils.degToRad(15));
  cam.position.copy(center).add(new THREE.Vector3(0.45, 0.2, 1).normalize().multiplyScalar(dist));
  cam.lookAt(center);
  cam.near = dist / 50; cam.far = dist * 10; cam.updateProjectionMatrix();
  thumbRenderer.render(sc, cam);
  const u = thumbRenderer.domElement.toDataURL('image/png');
  group.traverse((o) => { if (o.isMesh) [].concat(o.material).forEach((m) => m.dispose()); });
  return u;
}

// thumbnail of an extras.js accessory, on an average head, seen from the front
function renderProcThumb(item, S) {
  const sc = new THREE.Scene();
  sc.add(new THREE.HemisphereLight(0xffffff, 0x8a90a0, 2.2));
  const sun = new THREE.DirectionalLight(0xffffff, 1.4);
  sun.position.set(2, 3, 4);
  sc.add(sun);
  const fit = item.proc.kind === 'glasses' ? { headW: 1.05, earZ: -0.9 } : { surface: (s) => -0.35 * s * s, hairHex: '#8a5a3a' };
  const mat = (spec) => new THREE.MeshLambertMaterial({ color: spec.hex, side: THREE.DoubleSide, vertexColors: !!spec.vertexColors, map: spec.tex ? jewelTexture(spec.tex) : null,
    ...(spec.opacity < 1 ? { transparent: true, opacity: Math.max(spec.opacity, 0.3), depthWrite: false } : {}) });
  const { group } = buildProc(item.proc, fit, mat);
  sc.add(group);
  sc.updateMatrixWorld(true);
  const box = new THREE.Box3();
  // glasses: frame on the lenses (the temples run far back)
  group.traverse((o) => { if (o.isMesh && (item.proc.kind !== 'glasses' || o.geometry.type !== 'TubeGeometry')) box.expandByObject(o); });
  const size = box.getSize(new THREE.Vector3()), center = box.getCenter(new THREE.Vector3());
  const cam = new THREE.PerspectiveCamera(30, 1, 0.01, 100);
  const r = Math.max(size.x, size.y) * 0.62;
  const dist = r / Math.tan(THREE.MathUtils.degToRad(15));
  const dir = { piercings: new THREE.Vector3(0.2, 0.15, 1), glasses: new THREE.Vector3(0.25, 0.12, 1), earrings: new THREE.Vector3(0.5, 0.05, 1), bracelet: new THREE.Vector3(0.3, 0.75, 1) }[item.proc.kind] || new THREE.Vector3(0.35, 0.15, 1);
  cam.position.copy(center).add(dir.normalize().multiplyScalar(dist));
  cam.lookAt(center);
  thumbRenderer.render(sc, cam);
  const u = thumbRenderer.domElement.toDataURL('image/png');
  group.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); [].concat(o.material).forEach((m) => m.dispose()); } });
  return u;
}

// colour variants of the item worn in a slot, with their own icons
function variantsEl(slot) {
  const cur = state.equipped[slot]?.item;
  if (!cur) return null;
  const group = [...slotItems(slot), ...(state.char.slots[slot] || [])]
    .filter((it, k, all) => it.model === cur.model && it._owner === cur._owner && all.indexOf(it) === k);
  if (group.length < 2) return null;
  const row = document.createElement('div');
  row.className = 'variants';
  group.forEach((it, k) => {
    const b = document.createElement('button');
    b.title = itemName(it);
    b.setAttribute('aria-label', `Coloris ${k + 1} : ${itemName(it)}`);
    const key = it.glb + '|' + (it.textures || []).join(',');
    // procedural colourways: drawn right away (a few ms each)
    if (it.proc && typeof thumbCache.get(key) !== 'string') { ensureThumbRenderer(); thumbCache.set(key, renderProcThumb(it, 160)); }
    const u = thumbCache.get(key);
    if (it.icon && !it.variant) b.style.backgroundImage = bgImg(it.icon);
    else if (typeof u === 'string') b.style.backgroundImage = `url("${u}")`;
    else b.textContent = k + 1;
    b.classList.toggle('on', it === cur);
    b.setAttribute('aria-pressed', it === cur);
    b.onclick = () => wear(slot, it);
    row.appendChild(b);
  });
  return row;
}

// sliders to place a procedural accessory by hand (kept per slot, saved with the look)
function adjustPanel(slot) {
  const panel = document.createElement('div');
  panel.className = 'adjust';
  const a = (state.adjust[slot] ||= {});
  if (state.equipped[slot]?.item.proc?.kind === 'bracelet') {
    const row = document.createElement('label');
    row.innerHTML = '<span>Poignet</span><select><option value="L">Gauche</option><option value="R">Droit</option><option value="both">Les deux</option></select>';
    const sel = row.querySelector('select');
    sel.value = a.side || 'L';
    sel.onchange = () => { a.side = sel.value; equip(slot, state.equipped[slot].item, false).then(buildSections).catch(fail); };
    panel.appendChild(row);
  }
  for (const [k, label, min, max, def] of adjustFor(slot)) {
    const row = document.createElement('label');
    row.innerHTML = `<span>${label}</span><input type="range" min="${min}" max="${max}" step="0.01">`;
    const r = row.querySelector('input');
    r.value = a[k] ?? def;
    r.title = 'Double-clic : valeur par défaut';
    r.oninput = () => { a[k] = +r.value; applyAdjust(slot); };
    r.ondblclick = () => { r.value = def; r.oninput(); };
    panel.appendChild(row);
  }
  const reset = document.createElement('button');
  reset.className = 'pill small';
  reset.textContent = 'Position automatique';
  reset.textContent = state.equipped[slot]?.item.proc?.kind === 'piercings' ? 'Taille par défaut' : 'Position automatique';
  reset.onclick = () => {
    const { side, spots } = state.adjust[slot] || {};
    state.adjust[slot] = JSON.parse(JSON.stringify({ side, spots }));
    applyAdjust(slot); buildSections();
  };
  panel.appendChild(reset);
  return panel;
}

// piercing spots: side (or on/off for the middle of the face) and jewel, per spot
function piercingPanel(slot) {
  const box = document.createElement('div');
  box.className = 'piercings';
  const cfg = (state.adjust[slot] ||= {});
  cfg.spots ||= PIERCING_DEFAULT();
  const rebuild = () => equip(slot, state.equipped[slot].item, false).then(() => { buildSections(); scheduleCommit(); }).catch(fail);
  const tools = document.createElement('div');
  tools.className = 'piercing-tools';
  const btn = (label, title, fn) => {
    const b = document.createElement('button');
    b.className = 'pill small'; b.textContent = label; b.title = title;
    b.onclick = () => { fn(); rebuild(); };
    tools.appendChild(b);
  };
  btn('Symétrique', 'Chaque piercing d\'un seul côté passe des deux côtés', () => {
    for (const c of Object.values(cfg.spots)) if (c.side === 'L' || c.side === 'R') c.side = 'both';
  });
  btn('Miroir', 'Échange la gauche et la droite', () => {
    for (const c of Object.values(cfg.spots)) c.side = { L: 'R', R: 'L' }[c.side] || c.side;
  });
  btn('Tout retirer', 'Enlève tous les piercings', () => { cfg.spots = {}; });
  box.appendChild(tools);
  const ids = PIERCING_CATS.flatMap(([, list]) => list).filter((id) => cfg.spots[id] && cfg.spots[id].side !== 'off');
  if (!ids.length) {
    box.insertAdjacentHTML('beforeend', '<p class="hint">Choisis des piercings dans la liste au-dessus.</p>');
    return box;
  }
  for (const id of ids) {
    const [, label, , centre, jewels] = spotDef(id);
    const c = cfg.spots[id];
    const row = document.createElement('div');
    row.className = 'piercing-row on';
    const name = document.createElement('span');
    name.textContent = spotShort(label);
    name.title = label;
    const side = document.createElement('select');
    side.setAttribute('aria-label', label + ' : côté');
    const opts = centre ? [['on', 'Centre']] : [['L', 'Gauche'], ['R', 'Droite'], ['both', 'Les deux']];
    side.innerHTML = opts.map(([v, t]) => `<option value="${v}">${t}</option>`).join('');
    side.value = centre ? 'on' : c.side;
    side.disabled = centre;
    const jewel = document.createElement('select');
    jewel.setAttribute('aria-label', label + ' : bijou');
    jewel.innerHTML = jewels.map((j) => `<option value="${j}">${JEWEL_LABELS[j]}</option>`).join('');
    jewel.value = jewels.includes(c.jewel) ? c.jewel : jewels[0];
    jewel.disabled = jewels.length < 2;
    side.onchange = jewel.onchange = () => { cfg.spots[id] = { side: side.value, jewel: jewel.value }; rebuild(); };
    const del = document.createElement('button');
    del.className = 'piercing-del';
    del.innerHTML = ICON_SVG('i-x');
    del.title = 'Retirer';
    del.setAttribute('aria-label', 'Retirer : ' + label);
    del.onclick = () => { delete cfg.spots[id]; rebuild(); };
    row.append(name, side, jewel, del);
    box.appendChild(row);
  }
  return box;
}

// ---------- piercing grid: one card per spot and jewel, in categories, with a preview ----------
function piercingGrid(box) {
  const slot = 'piercings';
  const worn = state.equipped[slot];
  const spots = (worn && state.adjust[slot]?.spots) || {};
  const none = card('Aucun', 'none', !worn || !Object.keys(spots).length);
  none.title = 'Retirer tous les piercings';
  none.onclick = () => wear(slot, null);
  box.appendChild(none);
  for (const [cat, ids] of PIERCING_CATS) {
    const h = document.createElement('div');
    h.className = 'grid-h';
    h.textContent = cat;
    const n = ids.reduce((k, id) => k + spotDef(id)[4].length, 0);
    h.insertAdjacentHTML('beforeend', `<small>${n}</small>`);
    box.appendChild(h);
    for (const id of ids) {
      const [, label, , , jewels] = spotDef(id);
      for (const j of jewels) {
        const on = spots[id]?.jewel === j || (jewels.length === 1 && !!spots[id]);
        const b = card(jewels.length > 1 ? `${spotShort(label)} · ${JEWEL_LABELS[j]}` : spotShort(label), null, on);
        b.title = `${label}\n${JEWEL_LABELS[j]}${on ? ' (porté : cliquer pour retirer)' : ''}`;
        b.onclick = () => togglePiercing(id, j);
        wantPiercingThumb(b.querySelector('.img'), id, j);
        box.appendChild(b);
      }
    }
  }
}
function togglePiercing(id, jewel) {
  const slot = 'piercings';
  const a = (state.adjust[slot] ||= {});
  if (!state.equipped[slot] || !a.spots) a.spots = {}; // a new set starts with only what is clicked
  const c = a.spots[id];
  const off = c && c.jewel === jewel;
  if (off) delete a.spots[id];
  else a.spots[id] = { side: c?.side || (spotDef(id)[3] ? 'on' : PIERCING_FIRST_SIDE[id] || 'both'), jewel };
  const what = `${spotShort(spotDef(id)[1])} · ${JEWEL_LABELS[jewel]} : ${off ? 'retiré' : 'ajouté'}`;
  const done = Object.keys(a.spots).length ? wear(slot, state.equipped[slot]?.item || slotItems(slot)[0]) : wear(slot, null);
  return done.then(() => status(what, false, UNDO_ACTION));
}

// preview of one piercing: drawn once on the reference character (base female, in grey, jewel in
// colour) and shared by every character; files in piercings/<spot>_<jewel>.png
function wantPiercingThumb(img, id, jewel) {
  img.style.backgroundImage = `url("piercings/${id}_${jewel}.png")`;
}

// keyboard: step through items / slots / zones
function stepItem(dir) {
  if (currentZone().id === 'all') selectZone(zoneOf(activeSlot).id, activeSlot);
  const groups = modelGroups(activeSlot, '');
  if (!groups.length) return;
  const slot = activeSlot;
  const cur = state.equipped[slot]?.item;
  const i = groups.findIndex((g) => g.includes(cur)); // -1 = none
  const n = ((i + 1 + dir) % (groups.length + 1) + groups.length + 1) % (groups.length + 1) - 1;
  equip(slot, n < 0 ? null : groups[n][0]).then(() => {
    buildSlots();
    $('items').querySelector('.card.on')?.scrollIntoView({ block: 'nearest' });
    status(`${SLOT_LABELS[slot]} : ${n < 0 ? 'aucun' : itemName(groups[n][0])}`, false, UNDO_ACTION);
  }).catch(fail);
}
function stepSlot(dir) {
  const slots = availableSlots();
  const slot = currentZone().id === 'all' ? activeSlot
    : slots[(slots.indexOf(activeSlot) + dir + slots.length) % slots.length];
  selectZone(zoneOf(slot).id, slot);
  $('zone-chips').querySelector('.chip.on')?.scrollIntoView({ block: 'nearest' });
}
function stepZone(dir) {
  const zs = visibleZones();
  const i = zs.indexOf(currentZone());
  selectZone(zs[(i + dir + zs.length) % zs.length].id);
}

function buildFx() {
  const box = $('fx');
  box.innerHTML = '';
  for (const [id, label] of FX) {
    const f = fxState[id];
    const row = document.createElement('div');
    row.className = 'fx-row';
    row.innerHTML = '<label class="switch"><input type="checkbox"><span></span></label><input type="range" min="0.05" max="1" step="0.05">';
    const cb = row.querySelector('input[type=checkbox]');
    const r = row.querySelector('input[type=range]');
    row.querySelector('label').append(label);
    cb.checked = f.on; r.value = f.amount; r.disabled = !f.on;
    cb.onchange = () => { f.on = cb.checked; r.disabled = !f.on; applyFx(); };
    r.oninput = () => { f.amount = +r.value; applyFx(); };
    box.appendChild(row);
  }
}

function colorRow(name, sub, t, onPick) {
  const row = document.createElement('div');
  row.className = 'color-row';
  const label = document.createElement('div');
  label.className = 'name';
  label.textContent = name;
  if (sub) { const s = document.createElement('small'); s.textContent = sub; label.appendChild(s); }
  const pick = document.createElement('input');
  pick.type = 'color';
  pick.value = t.hex;
  pick.title = 'Couleur';
  const amt = document.createElement('input');
  amt.type = 'range'; amt.min = 0; amt.max = 1; amt.step = 0.05; amt.value = t.amount.value;
  amt.title = 'Intensité';
  pick.oninput = () => {
    if (t.amount.value === 0) { t.amount.value = 0.85; amt.value = 0.85; }
    t.hex = pick.value;
    t.color.value.set(pick.value);
    onPick?.(t);
  };
  amt.oninput = () => { t.amount.value = +amt.value; onPick?.(t); };
  row.append(label, pick, amt);
  return row;
}

// three suggested colours per garment, from its main colour (average of its texture)
const garmentPresetCache = new Map();
// dominant colour of a tint key's texture (sRGB THREE.Color), null while the texture loads
const dominantCache = new Map();
function dominantColor(key) {
  if (key.startsWith('proc:')) {
    // procedural accessory: its own flat colour (changes with the colourway, not cached)
    for (const e of Object.values(state.equipped)) for (const m of e.meshes) for (const x of [].concat(m.material)) {
      if (x.userData.tintKey === key && x.userData.baseHex) return new THREE.Color(x.userData.baseHex);
    }
    return null;
  }
  if (dominantCache.has(key)) return dominantCache.get(key);
  let img = null;
  for (const e of [...Object.values(state.base), ...Object.values(state.equipped)]) {
    for (const m of e.meshes) for (const x of [].concat(m.material)) if (x.userData.tintKey === key && !x.userData.match && x.map?.image?.width) img = x.map.image;
  }
  if (!img) return null;
  const c = document.createElement('canvas');
  c.width = c.height = 24;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0, 24, 24);
  const d = g.getImageData(0, 0, 24, 24).data;
  // dominant colour: the most common hue among saturated pixels (skin-coloured pixels left out),
  // else the mean of the neutral pixels
  const bins = Array.from({ length: 24 }, () => [0, 0, 0, 0]);
  const neutral = [0, 0, 0, 0];
  const sk = skinTone.ref.value;
  const tmp = new THREE.Color();
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i] / 255, gg = d[i + 1] / 255, b = d[i + 2] / 255;
    if (Math.hypot(r - sk.x, gg - sk.y, b - sk.z) < 0.12) continue;
    const hs = tmp.setRGB(r, gg, b, THREE.SRGBColorSpace).getHSL({}, THREE.SRGBColorSpace);
    const acc = hs.s > 0.2 && hs.l > 0.08 && hs.l < 0.92 ? bins[Math.floor(hs.h * 24) % 24] : neutral;
    acc[0] += r; acc[1] += gg; acc[2] += b; acc[3]++;
  }
  // a hue family = its bin and the two neighbours
  let best = null, bestN = 0;
  bins.forEach((_, k) => {
    const n3 = [-1, 0, 1].reduce((sum, o) => sum + bins[(k + o + 24) % 24][3], 0);
    if (n3 > bestN) { bestN = n3; best = k; }
  });
  const total = bins.reduce((sum, x) => sum + x[3], 0) + neutral[3];
  let acc = neutral;
  if (best !== null && bestN > 0.25 * total) {
    acc = [0, 0, 0, 0];
    for (const o of [-1, 0, 1]) bins[(best + o + 24) % 24].forEach((v, j) => { acc[j] += v; });
  }
  if (!acc[3]) return null;
  const base = new THREE.Color().setRGB(acc[0] / acc[3], acc[1] / acc[3], acc[2] / acc[3], THREE.SRGBColorSpace);
  tintFor(key).base.value.set(acc[0] / acc[3], acc[1] / acc[3], acc[2] / acc[3]);
  dominantCache.set(key, base);
  return base;
}
function garmentPresets(key) {
  if (garmentPresetCache.has(key)) return garmentPresetCache.get(key);
  const base = dominantColor(key);
  if (!base) return null;
  const hsl = base.getHSL({}, THREE.SRGBColorSpace);
  // pick from a fashion palette: two colours far in hue from the garment (and from each
  // other), plus a neutral that contrasts with its lightness
  const PALETTE = [
    ['Rouge', '#b3242f'], ['Marine', '#2b3a67'], ['Vert forêt', '#2f5d46'], ['Moutarde', '#d4a72c'],
    ['Rose poudré', '#e7a6b8'], ['Bleu ciel', '#7fb2e5'], ['Lavande', '#a99be0'], ['Terracotta', '#c3643c'],
    ['Sauge', '#8fae8b'], ['Bordeaux', '#7a2232'], ['Bleu roi', '#2f56c9'], ['Fuchsia', '#d63384'],
  ].map(([n, h]) => [n, h, new THREE.Color(h).getHSL({}, THREE.SRGBColorSpace)]);
  const hueDist = (x, y) => { const d = Math.abs(x - y) % 1; return Math.min(d, 1 - d); };
  const chromatic = hsl.s > 0.18;
  const ranked = PALETTE
    .map((p) => [p, chromatic ? hueDist(p[2].h, hsl.h) : 0.5])
    .filter(([, d]) => d > 0.12)
    .sort((x, y) => y[1] - x[1] || x[0][0].localeCompare(y[0][0]));
  const first = ranked[0][0];
  const second = (ranked.find(([p]) => hueDist(p[2].h, first[2].h) > 0.2 && Math.abs(p[2].l - first[2].l) > 0.1) || ranked[1])[0];
  const contrast = hsl.l > 0.45 ? ['Anthracite', '#2a2d36'] : ['Crème', '#efe7d8'];
  const out = [[first[0], first[1]], [second[0], second[1]], contrast];
  if (!key.startsWith('proc:')) garmentPresetCache.set(key, out);
  return out;
}

// ---------- outfit harmony: one starting colour + a colour scheme -> every garment ----------
const harmony = { base: null, scheme: 'analogue' };
const SCHEMES = [
  ['mono', 'Ton sur ton', 'Une seule teinte, du clair au foncé'],
  ['analogue', 'Analogue', 'Teintes voisines sur le cercle chromatique'],
  ['comp', 'Complémentaire', 'La couleur et son opposée, plus un neutre'],
  ['triad', 'Triade', 'Trois teintes à 120°'],
  ['accent', 'Neutre + accent', 'Basiques neutres, la couleur en touche'],
];
function schemeColors(hex, scheme) {
  const c = new THREE.Color(hex);
  const { h, s, l } = c.getHSL({}, THREE.SRGBColorSpace);
  const S = Math.min(0.78, Math.max(0.32, s)), L = Math.min(0.62, Math.max(0.3, l));
  const col = (dh, ds = 1, dl = 0) => '#' + new THREE.Color().setHSL(((h + dh) % 1 + 1) % 1,
    Math.min(1, S * ds), Math.min(0.92, Math.max(0.1, L + dl)), THREE.SRGBColorSpace).getHexString(THREE.SRGBColorSpace);
  const dark = l > 0.5 ? '#2a2d36' : '#3b3f4a', light = '#ece6da';
  switch (scheme) {
    case 'mono': return [col(0), col(0, 0.8, -0.2), col(0, 0.6, -0.3), col(0, 0.9, 0.2)];
    case 'comp': return [col(0), col(0.5, 0.85, -0.05), dark, col(0.5, 0.7, 0.2)];
    case 'triad': return [col(0), col(1 / 3, 0.85, -0.1), col(2 / 3, 0.7, -0.18), col(1 / 3, 0.8, 0.18)];
    case 'accent': return [col(0), dark, light, col(0, 1, 0.1)];
    default: return [col(0), col(0.08, 0.9, -0.12), col(-0.08, 0.8, -0.22), col(0.15, 0.9, 0.12)];
  }
}
const colorHex = (c) => '#' + c.getHexString(THREE.SRGBColorSpace);
function harmonyPanel(garments) {
  const panel = document.createElement('div');
  panel.className = 'harmony';
  panel.innerHTML = '<p class="hint">Choisis une couleur de départ et un accord : toute la tenue suit.</p>'
    + '<div class="from"></div><div class="schemes"></div><div class="preview"></div>';
  // starting colours taken from the character itself
  const hairT = tintFor('hair'), eyeT = eyeTint.sides[0];
  const hairHex = hairT.amount.value > 0 ? hairT.hex : (dominantColor('hair') && colorHex(dominantColor('hair')));
  const eyeHex = eyeT.amount.value > 0 ? eyeT.hex : null;
  const main = garments[0] && dominantColor(garments[0].k);
  const sources = [
    ['Cheveux', hairHex], ['Yeux', eyeHex], ['Haut actuel', main && colorHex(main)],
    ['Pastel', '#f4b6c9'], ['Automne', '#b5562b'], ['Océan', '#2b7bb9'], ['Forêt', '#3f7a4a'],
  ].filter(([, h]) => h);
  if (!harmony.base) harmony.base = sources[0]?.[1] || '#2b7bb9';
  const from = panel.querySelector('.from');
  for (const [name, hex] of sources) {
    const b = document.createElement('button');
    b.className = 'chip' + (harmony.base === hex ? ' on' : '');
    b.innerHTML = `<i style="background:${hex}"></i>${name}`;
    b.onclick = () => { harmony.base = hex; apply(); };
    from.appendChild(b);
  }
  const pick = document.createElement('input');
  pick.type = 'color'; pick.value = harmony.base; pick.title = 'Couleur libre';
  pick.onchange = () => { harmony.base = pick.value; apply(); };
  const dice = document.createElement('button');
  dice.className = 'chip'; dice.title = 'Harmonie au hasard';
  dice.innerHTML = ICON_SVG('i-shuffle') + 'Hasard';
  dice.onclick = () => {
    harmony.base = '#' + new THREE.Color().setHSL(Math.random(), 0.4 + Math.random() * 0.35, 0.35 + Math.random() * 0.25, THREE.SRGBColorSpace).getHexString(THREE.SRGBColorSpace);
    harmony.scheme = SCHEMES[Math.floor(Math.random() * SCHEMES.length)][0];
    apply();
  };
  from.append(pick, dice);
  const sch = panel.querySelector('.schemes');
  for (const [id, name, tip] of SCHEMES) {
    const b = document.createElement('button');
    b.className = 'chip' + (harmony.scheme === id ? ' on' : '');
    b.textContent = name; b.title = tip;
    b.onclick = () => { harmony.scheme = id; apply(); };
    sch.appendChild(b);
  }
  // preview of the palette, in garment order
  const pal = schemeColors(harmony.base, harmony.scheme);
  panel.querySelector('.preview').innerHTML = pal.map((h, i) => `<span style="background:${h}" title="${['Haut', 'Bas', 'Chaussures', 'Accessoires'][i]}"></span>`).join('');
  function apply() {
    const p = schemeColors(harmony.base, harmony.scheme);
    let extra = 0;
    for (const g of garments) {
      // role 0-2 = top / bottom / shoes; the rest alternate accent and bottom colour
      const hex = g.role < 3 ? p[g.role] : p[extra++ % 2 ? 1 : 3];
      const t = tintFor(g.k);
      t.hex = hex; t.color.value.set(hex); t.amount.value = 1;
    }
    buildColors();
  }
  return panel;
}

const EYE_PRESETS = [
  ['Noir', '#1d1a1e'], ['Brun foncé', '#4a2a17'], ['Noisette', '#8a5a2b'], ['Ambre', '#c9841c'],
  ['Or', '#e6c34a'], ['Vert olive', '#6b7a32'], ['Vert', '#2f9a52'], ['Émeraude', '#12a37a'],
  ['Turquoise', '#20b8c4'], ['Bleu ciel', '#5fb2f2'], ['Bleu', '#2d62d6'], ['Bleu nuit', '#203a8a'],
  ['Gris', '#8b96a3'], ['Violet', '#7b4bd0'], ['Lavande', '#b7a0f0'], ['Rose', '#f070b0'],
  ['Rouge', '#d0202e'], ['Argent', '#d7dde4'],
];
function makeEyes() {
  const box = document.createElement('div');
  const has = Object.values(state.base).concat(Object.values(state.equipped))
    .some((e) => e.meshes.some((m) => m.visible && [].concat(m.material).some((x) => x.userData.eye)));
  if (!has) { box.innerHTML = '<p class="hint">Yeux fermés ou sans iris : rien à recolorer.</p>'; return box; }
  const [a, b] = eyeTint.sides;
  const pick = (sides) => (hex) => {
    for (const t of sides) {
      if (hex) { t.hex = hex; t.color.value.set(hex); t.amount.value = 1; } else t.amount.value = 0;
    }
    buildSections();
  };
  const part = (label, sides) => {
    if (label) { const l = document.createElement('div'); l.className = 'sub'; l.textContent = label; box.appendChild(l); }
    const t = sides[0];
    box.appendChild(swatchRow(EYE_PRESETS, t.amount.value > 0 ? t.hex : null, pick(sides), '#5fb2f2', 'Couleur d\'origine'));
  };
  if (eyeTint.linked) part('', [a, b]);
  else { part('Œil droit', [a]); part('Œil gauche', [b]); }
  const l = document.createElement('label');
  l.className = 'switch';
  l.innerHTML = '<input type="checkbox"><span></span>Hétérochromie (un œil de chaque couleur)';
  const cb = l.querySelector('input');
  cb.checked = !eyeTint.linked;
  cb.onchange = () => {
    eyeTint.linked = !cb.checked;
    if (eyeTint.linked) { b.hex = a.hex; b.color.value.copy(a.color.value); b.amount.value = a.amount.value; }
    buildSections();
  };
  box.appendChild(l);
  return box;
}

function swatchRow(presets, current, onPick, fallback, origTitle) {
  const row = document.createElement('div');
  row.className = 'skins';
  row.setAttribute('role', 'group');
  const add = (name, hex) => {
    const b = document.createElement('button');
    b.title = name;
    b.setAttribute('aria-label', name);
    if (hex) b.style.background = hex; else { b.className = 'orig'; b.innerHTML = ICON_SVG('i-undo'); }
    b.classList.toggle('on', current === hex);
    b.setAttribute('aria-pressed', current === hex);
    b.onclick = () => onPick(hex);
    row.appendChild(b);
  };
  add(origTitle, null);
  presets.forEach(([n, h]) => add(n, h));
  const pick = document.createElement('input');
  pick.type = 'color';
  pick.title = 'Couleur personnalisée';
  pick.setAttribute('aria-label', 'Couleur personnalisée');
  pick.value = current || fallback;
  pick.oninput = () => onPick(pick.value);
  row.appendChild(pick);
  return row;
}
const hexToVec = (v, hex) => v.set(parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255, parseInt(hex.slice(5, 7), 16) / 255);
function makeNails() {
  const has = Object.values(state.base).concat(Object.values(state.equipped))
    .some((e) => e.meshes.some((m) => m.visible && [].concat(m.material).some((x) => x.userData.nail)));
  if (!has) return null;
  return swatchRow(POLISH_PRESETS, polish.hex, (hex) => {
    polish.hex = hex;
    if (hex) hexToVec(polish.color.value, hex);
    polish.amount.value = hex ? 1 : 0;
    buildSections();
  }, '#c8102e', 'Sans vernis');
}

const HAIR_PRESETS = [
  ['Noir', '#1c1a1d'], ['Brun foncé', '#3b2519'], ['Châtain', '#6a4128'], ['Auburn', '#8e3b22'],
  ['Roux', '#c25a28'], ['Blond foncé', '#a8804c'], ['Blond doré', '#e0b65e'], ['Blond platine', '#efe2c2'],
  ['Gris argent', '#b8bcc4'], ['Blanc', '#f6f5f2'], ['Rose', '#f27aa8'], ['Rose bonbon', '#ffb3d1'],
  ['Rouge', '#c4142c'], ['Violet', '#7b4bc9'], ['Lavande', '#b9a2ec'], ['Bleu nuit', '#23336e'],
  ['Bleu ciel', '#69b4f2'], ['Turquoise', '#2cc4c0'], ['Vert menthe', '#8fe0b5'], ['Vert', '#2f8a4c'],
];
function makeHair() {
  const t = tintFor('hair');
  const has = Object.values(state.base).concat(Object.values(state.equipped))
    .some((e) => e.meshes.some((m) => m.visible && [].concat(m.material).some((x) => x.userData.tintKey === 'hair')));
  if (!has) return null;
  const box = document.createElement('div');
  const cur = t.amount.value > 0 ? t.hex : null;
  box.appendChild(swatchRow(HAIR_PRESETS, cur, (hex) => {
    if (hex) { t.hex = hex; t.color.value.set(hex); if (t.amount.value === 0) t.amount.value = 1; }
    else t.amount.value = 0;
    buildSections();
  }, '#e0b65e', 'Couleur d\'origine'));
  if (t.amount.value > 0) {
    const row = document.createElement('label');
    row.className = 'color-row';
    row.innerHTML = '<div class="name">Intensité</div>';
    const amt = document.createElement('input');
    amt.type = 'range'; amt.min = 0.05; amt.max = 1; amt.step = 0.05; amt.value = t.amount.value;
    amt.oninput = () => { t.amount.value = +amt.value; };
    row.appendChild(amt);
    box.appendChild(row);
  }
  return box;
}

function makeSkin() {
  return swatchRow(SKIN_PRESETS, skinTone.hex, setSkin, '#c68e5f', 'Teinte d\'origine');
}
function setSkin(hex) {
  skinTone.hex = hex;
  if (hex) {
    const r = parseInt(hex.slice(1, 3), 16) / 255, g = parseInt(hex.slice(3, 5), 16) / 255, b = parseInt(hex.slice(5, 7), 16) / 255;
    skinTone.target.value.set(r, g, b);
    skinTone.amount.value = 1;
  } else {
    skinTone.amount.value = 0;
  }
  buildSections();
}
function resetColors() {
  tints.forEach((t) => { t.amount.value = 0; });
  eyeTint.sides.forEach((t) => { t.amount.value = 0; });
  skinTone.amount.value = 0; skinTone.hex = null;
  polish.amount.value = 0; polish.hex = null;
  buildSections();
  status('Couleurs d\'origine', false, UNDO_ACTION);
}

function rebuildMaterials() {
  if (!state) return;
  const all = [...Object.values(state.base), ...Object.values(state.equipped)];
  all.forEach((e) => e.meshes.forEach((m) => {
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    const next = mats.map((x) => (x.userData.procSpec ? procMaterial(x.userData.procSpec) : makeMaterial(x.userData.texName, e.item.folder, x.userData.match)));
    mats.forEach((x) => x.dispose());
    m.material = next.length > 1 ? next : next[0];
  }));
}

function capture() {
  const scale = +$('scale').value;
  const old = renderer.getPixelRatio();
  const wasPhoto = document.body.classList.contains('photo');
  document.body.classList.add('photo'); // no panel offset in the picture
  renderer.setPixelRatio(old * scale);
  resize();
  renderFrame();
  const a = document.createElement('a');
  a.download = `pangya_${state.char.folder}_${Date.now()}.png`;
  a.href = renderer.domElement.toDataURL('image/png');
  a.click();
  renderer.setPixelRatio(old);
  document.body.classList.toggle('photo', wasPhoto);
  resize();
  status('Capture enregistrée');
}

function setPhoto(on) {
  document.body.classList.toggle('photo', on);
  requestAnimationFrame(resize);
}

$('char').onchange = () => {
  document.querySelectorAll('#chars button').forEach((b, i) => b.classList.toggle('on', i === +$('char').value));
  hairSource = null;
  loadCharacter(manifest.characters[+$('char').value]).catch(fail);
};
// ---------- saved looks (localStorage) ----------
const LOOKS_KEY = 'pangya-closet.looks';
const readLooks = () => { try { return JSON.parse(localStorage.getItem(LOOKS_KEY)) || []; } catch { return []; } };
const writeLooks = (list) => {
  try { localStorage.setItem(LOOKS_KEY, JSON.stringify(list)); return true; } catch { return false; }
};
function lookThumb() {
  // square crop of the current view, small enough for localStorage
  const src = renderer.domElement, c = document.createElement('canvas');
  c.width = c.height = 160;
  const side = Math.min(src.width, src.height);
  const g = c.getContext('2d');
  g.fillStyle = '#dfeaf7'; g.fillRect(0, 0, 160, 160);
  renderFrame();
  const crop = side * 0.8;
  g.drawImage(src, (src.width - crop) / 2, (src.height - crop) / 2, crop, crop, 0, 0, 160, 160);
  return c.toDataURL('image/jpeg', 0.8);
}
// character, outfit, colours: what a look and an undo step keep (sorted, so equal states compare equal)
function snapshotState() {
  const items = {};
  for (const slot of SLOT_ORDER) {
    const e = state.equipped[slot];
    if (e) items[slot] = { owner: e.item._owner, model: e.item.model, id: e.item.id, glb: e.item.glb };
  }
  const manual = Object.fromEntries(Object.keys(state.manual).sort().map((k) => [k, state.manual[k]]));
  return {
    char: state.char.folder, items, manual,
    adjust: JSON.parse(JSON.stringify(state.adjust)),
    tints: [...tints].filter(([, t]) => t.amount.value > 0).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, t]) => [k, t.hex, t.amount.value]),
    eyes: { linked: eyeTint.linked, sides: eyeTint.sides.map((t) => [t.hex, t.amount.value]) },
    skin: skinTone.amount.value > 0 ? skinTone.hex : null,
    polish: polish.amount.value > 0 ? polish.hex : null,
    marks: { on: [...marks.on].sort(), band: marks.band },
    makeup: makeup.eyes || makeup.lips || makeup.blush ? JSON.parse(JSON.stringify(makeup)) : undefined,
    body: bodyIsDefault() ? undefined : { ...body },
  };
}
function snapshotLook(name) {
  return { name, date: Date.now(), thumb: lookThumb(), ...snapshotState() };
}
const findItem = (ref) => {
  const c = manifest.characters.find((x) => x.folder === ref.owner);
  const all = Object.values(c?.slots || {}).flat();
  return all.find((it) => it.model === ref.model && it.id === ref.id && it.glb === ref.glb)
    || all.find((it) => it.model === ref.model);
};
// puts a saved state back; only the slots that differ are reloaded
async function restoreState(look) {
  const i = manifest.characters.findIndex((c) => c.folder === look.char);
  if (i < 0) { status('Perso introuvable pour ce look', true); return false; }
  if (state.char !== manifest.characters[i]) {
    $('char').value = i;
    hairSource = null;
    await loadCharacter(manifest.characters[i]);
  }
  state.adjust = JSON.parse(JSON.stringify(look.adjust || {}));
  const want = {};
  for (const [slot, ref] of Object.entries(look.items || {})) { const it = findItem(ref); if (it) want[slot] = it; }
  // game pieces first: the glasses and ears are fitted on the hair and face of the look
  const game = SLOT_ORDER.filter((s) => !PROC_SLOTS.includes(s) && state.equipped[s]?.item !== want[s]);
  await Promise.all(game.map((s) => equip(s, want[s] || null, false)));
  const headChanged = game.some((s) => s === 'hair' || s === 'face' || s === 'hat');
  for (const slot of PROC_SLOTS) {
    if (state.equipped[slot]?.item !== want[slot] || (want[slot] && headChanged)) await equip(slot, want[slot] || null, false);
    else applyAdjust(slot);
  }
  state.manual = { ...(look.manual || {}) };
  tints.forEach((t) => { t.amount.value = 0; });
  for (const [k, hex, amount] of look.tints || []) { const t = tintFor(k); t.hex = hex; t.color.value.set(hex); t.amount.value = amount; }
  if (look.eyes) {
    eyeTint.linked = look.eyes.linked;
    look.eyes.sides.forEach(([hex, amount], k) => { const t = eyeTint.sides[k]; t.hex = hex; t.color.value.set(hex); t.amount.value = amount; });
  }
  setSkin(look.skin || null);
  polish.hex = look.polish || null; polish.amount.value = look.polish ? 1 : 0;
  if (look.polish) hexToVec(polish.color.value, look.polish);
  marks.on = [...(look.marks?.on || [])];
  marks.band = look.marks?.band || marks.band;
  Object.assign(makeup, { eyes: null, lips: null, blush: null, adj: {} }, JSON.parse(JSON.stringify(look.makeup || {})));
  // only the sliders that still exist (older looks also carry `pecs`)
  for (const k of Object.keys(BODY_ZERO)) body[k] = +look.body?.[k] || 0;
  if (state.rig?.noBust) body.bust = 0;
  updateBody(true);
  updateMarks();
  refreshVisibility();
  buildSlots();
  return true;
}
async function applyLook(look) {
  if (await restoreState(look)) status(`Look « ${look.name} »`, false, UNDO_ACTION);
}

// ---------- undo / redo ----------
// A step is recorded a moment after the panel was touched or a piece equipped, when the state
// differs from the last step (slider drags make one step). 50 steps at most.
const history = { list: [], i: -1, key: null, busy: false, timer: 0 };
let pendingEquips = 0;
function scheduleCommit() {
  if (history.busy) return;
  clearTimeout(history.timer);
  history.timer = setTimeout(commit, 450);
}
function commit() {
  if (!state || history.busy) return;
  if (pendingEquips) { scheduleCommit(); return; }
  const s = snapshotState();
  const key = JSON.stringify(s);
  if (key === history.key) return;
  history.list.length = history.i + 1;
  history.list.push(s);
  if (history.list.length > 50) history.list.shift();
  history.i = history.list.length - 1;
  history.key = key;
  syncUndo();
}
function syncUndo() {
  $('undo').disabled = history.i <= 0;
  $('redo').disabled = history.i >= history.list.length - 1;
}
async function travel(d) {
  if (!state || history.busy) return;
  clearTimeout(history.timer);
  if (!pendingEquips) commit(); // a change still waiting is the step to undo
  const j = history.i + d;
  if (j < 0 || j >= history.list.length) return status(d < 0 ? 'Rien à annuler' : 'Rien à rétablir');
  history.busy = true;
  try {
    await restoreState(history.list[j]);
    history.i = j;
    history.key = JSON.stringify(history.list[j]);
  } catch (e) { fail(e); } finally { history.busy = false; syncUndo(); }
  status(d < 0 ? 'Annulé' : 'Rétabli', false, d < 0 ? { label: 'Rétablir', fn: () => travel(1) } : UNDO_ACTION);
}

function buildLooks() {
  const box = $('looks');
  box.innerHTML = '';
  const list = readLooks();
  if (!list.length) { box.innerHTML = '<div class="empty">Aucun look enregistré pour l\'instant.</div>'; return; }
  list.forEach((look, k) => {
    const c = manifest.characters.find((x) => x.folder === look.char);
    const b = card(look.name, null, false, '', c ? shortName(c) : '');
    b.querySelector('.img').classList.remove('missing');
    b.querySelector('.img').style.backgroundImage = `url("${look.thumb}")`;
    b.title = `Charger « ${look.name} »`;
    b.onclick = () => applyLook(look).catch(fail);
    const del = document.createElement('span');
    del.className = 'del';
    del.role = 'button';
    del.tabIndex = 0;
    del.title = 'Supprimer ce look';
    del.innerHTML = ICON_SVG('i-x');
    del.onclick = (ev) => {
      ev.stopPropagation();
      if (!confirm(`Supprimer le look « ${look.name} » ?`)) return;
      const all = readLooks(); all.splice(k, 1); writeLooks(all); buildLooks();
    };
    b.appendChild(del);
    box.appendChild(b);
  });
}
$('look-form').onsubmit = (ev) => {
  ev.preventDefault();
  if (!state) return;
  const name = $('look-name').value.trim() || `${shortName(state.char)} ${readLooks().length + 1}`;
  const list = readLooks().filter((l) => l.name !== name); // same name = overwrite
  list.unshift(snapshotLook(name));
  if (!writeLooks(list)) return status('Impossible d\'enregistrer : stockage du navigateur plein ou bloqué');
  $('look-name').value = '';
  buildLooks();
  status(`Look « ${name} » enregistré`);
};

// segmented controls, presets and swatches write into the hidden input named by data-for
function pickOption(id, v) {
  const group = document.querySelector(`[data-for="${id}"]`);
  group.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x.dataset.v === v));
  $(id).value = v;
  $(id).onchange?.();
}
document.querySelectorAll('[data-for]').forEach((group) => {
  group.querySelectorAll('button').forEach((b) => { b.onclick = () => pickOption(group.dataset.for, b.dataset.v); });
});
const togglePlay = () => {
  if (!state?.action) return;
  state.action.paused = !state.action.paused;
  setPlayIcon(state.action.paused);
};
$('anim').onchange = () => playClip(+$('anim').value);
$('play').onclick = togglePlay;
$('loop').onchange = () => state.action?.setLoop($('loop').checked && !state.action.fadeLoop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
$('speed').oninput = () => {
  $('speedv').textContent = $('speed').value + '×';
  if (state.action) state.action.timeScale = +$('speed').value;
};
$('scrub').oninput = () => {
  const a = state.action;
  if (!a) return;
  a.paused = true;
  a.time = +$('scrub').value * a.getClip().duration;
  state.mixer.update(0);
  setPlayIcon(true);
};
$('style').onchange = () => { rebuildMaterials(); world.restyle($('style').value); };
$('bg').onchange = applyBackground;
$('shadow').onchange = applyBackground;
$('light').onchange = () => world.setPreset($('light').value);
$('view').onchange = () => setView($('view').value);
$('shot').onclick = capture;

// ---------- 3D export (export.js) ----------
// The export poses the bones itself (bind pose, or a frame of the clip) and gives the
// live pose back afterwards, in the same task: nothing is drawn in between.
async function exportCtx() {
  const skel = (await loadGLB(state.char.skeleton)).scene;
  const restOf = new Map();
  skel.traverse((o) => { if (!restOf.has(o.name)) restOf.set(o.name, o); });
  const nodes = [];
  state.root.traverse((o) => { if (o !== state.root && !o.isMesh && o.matrixAutoUpdate) nodes.push(o); });
  const saved = nodes.map((o) => [o.position.clone(), o.quaternion.clone(), o.scale.clone()]);
  let mixer = null;
  const pose = (clip, t) => {
    for (const o of nodes) {
      const r = o.userData.rest;
      if (r) { o.position.copy(r[0]); o.quaternion.copy(r[1]); o.scale.copy(r[2]); continue; }
      const s = state.bones.get(o.name) === o && restOf.get(o.name);
      if (s) { o.position.copy(s.position); o.quaternion.copy(s.quaternion); o.scale.copy(s.scale); }
    }
    if (clip) {
      mixer ||= new THREE.AnimationMixer(state.root);
      const a = mixer.clipAction(clip);
      a.play();
      mixer.setTime(t);
      const live = state.action;
      state.action = a; // strand bones of another character's hair follow this frame
      ownerHairPose();
      state.action = live;
    }
    // body sliders: stretched bones push their children (as bodyStretch does each frame)
    for (const s of state.rig?.stretch || []) s.obj.position.addScaledVector(s.a, s.obj.position.dot(s.a) * (s.l - 1));
    state.root.updateMatrixWorld(true);
  };
  const restore = () => {
    if (mixer) { mixer.stopAllAction(); mixer.uncacheRoot(state.root); }
    nodes.forEach((o, i) => { o.position.copy(saved[i][0]); o.quaternion.copy(saved[i][1]); o.scale.copy(saved[i][2]); });
    state.root.updateMatrixWorld(true);
  };
  // eyes open on the exported face (the blink swaps the face texture now and then)
  if (typeof blink !== 'undefined' && typeof blinkShow === 'function') { blink.seq = []; blinkShow(0); }
  // VRM expressions: the face texture with the eyes closed and/or the mouth open (blink frames)
  let face = null;
  const f = typeof blink !== 'undefined' ? blink.frames : null;
  if (f?.eyes?.length || f?.mouths?.length) {
    face = {
      tex: f.tex, eyes: f.eyes.length, mouths: f.mouths?.length || 0,
      set: (eye, mouth) => {
        blink.eye = -1;
        blinkShow(eye); // redraws the canvas and flags the face textures
        if (mouth) f.ctx.drawImage(f.mouths[mouth - 1], 0, 0);
      },
    };
  }
  return { renderer, root: state.root, bones: state.bones, pose, restore, face, clip: state.action?.getClip() || null, name: shortName(state.char), onStep: (t) => status('Export : ' + t) };
}

let exporting = false;
async function export3d(kind) {
  if (!state || exporting) return;
  if (EXPORT_KINDS[kind].anim && !state.action) { status('Choisis une animation avant d\'exporter avec animation', true); return; }
  exporting = true;
  toggleExport(false);
  try {
    status('Export…');
    await new Promise((r) => setTimeout(r, 30)); // let the status show
    const { data, ext } = await exportModel(await exportCtx(), kind);
    const a = document.createElement('a');
    a.download = `pangya_${state.char.folder}_${Date.now()}.${ext}`;
    a.href = URL.createObjectURL(new Blob([data], { type: 'model/gltf-binary' }));
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    status(`Export ${EXPORT_KINDS[kind].label} enregistré (${(data.byteLength / 1048576).toFixed(1)} Mo)`);
  } catch (e) {
    fail(e);
  } finally {
    exporting = false;
  }
}
function toggleExport(on) {
  $('export').hidden = !on;
  (on ? $('export-close') : $('export-open')).focus();
}
$('export-open').onclick = () => toggleExport(true);
$('export-close').onclick = () => toggleExport(false);
document.querySelectorAll('#export [data-export]').forEach((b) => { b.onclick = () => export3d(b.dataset.export); });
Object.assign(window.__viewer, { exportData: async (kind) => exportModel(await exportCtx(), kind) }); // console debugging
$('photo').onclick = () => setPhoto(true);
$('photo-shot').onclick = capture;
$('photo-exit').onclick = () => setPhoto(false);
// keeps the pieces locked in the panel
const keep = (slot) => ui.locks.includes(slot);
$('reset').onclick = async () => {
  if (!state) return;
  Object.keys(state.equipped).filter((s) => !keep(s)).forEach((s) => { disposePiece(state.equipped[s]); delete state.equipped[s]; });
  state.manual = {};
  refreshVisibility();
  await refitProc().catch(fail);
  buildSlots();
  scheduleCommit();
  status('Tenue de base' + (ui.locks.length ? ' (pièces verrouillées gardées)' : ''), false, UNDO_ACTION);
};
// a random set of piercings: 1 to 5 spots, each with an allowed jewel and side
function randomPiercings() {
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  const ids = PIERCING_SPOTS.map((d) => d[0]).sort(() => Math.random() - 0.5).slice(0, 1 + Math.floor(Math.random() * 5));
  const spots = {};
  for (const id of ids) {
    const [, , , centre, jewels] = spotDef(id);
    spots[id] = { side: centre ? 'on' : pick(['L', 'R', 'both']), jewel: pick(jewels) };
  }
  return spots;
}
const randomHex = (sMin = 0.35, sMax = 0.8, lMin = 0.3, lMax = 0.65) => '#' + new THREE.Color().setHSL(Math.random(),
  sMin + Math.random() * (sMax - sMin), lMin + Math.random() * (lMax - lMin), THREE.SRGBColorSpace).getHexString(THREE.SRGBColorSpace);
// every colour of the look: garments (one harmony), hair, accessories, eyes, skin, nails, makeup
function randomColors() {
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  const chance = (p) => Math.random() < p;
  const setTint = (t, hex) => { t.hex = hex; t.color.value.set(hex); t.amount.value = 1; };
  tints.forEach((t) => { t.amount.value = 0; });
  const ROLE = { top: 0, ts: 0, bottom: 1, pv: 1, shoes: 2, ft: 2 };
  const garments = [], procs = new Set(), seen = new Set();
  const collect = (slotOrCode, e) => e.meshes.forEach((m) => [].concat(m.material).forEach((x) => {
    const k = x.userData.tintKey;
    if (!k || k === 'skin' || k === 'hair' || seen.has(k)) return;
    seen.add(k);
    if (k.startsWith('proc:')) procs.add(k); else garments.push({ k, role: ROLE[slotOrCode] ?? 3 });
  }));
  for (const slot of SLOT_ORDER) if (state.equipped[slot]) collect(slot, state.equipped[slot]);
  for (const [code, e] of Object.entries(state.base)) collect(code, e);
  // garments: a random harmony, now and then the original colours
  if (chance(0.85)) {
    harmony.base = randomHex(0.4, 0.75, 0.35, 0.6);
    harmony.scheme = pick(SCHEMES)[0];
    const p = schemeColors(harmony.base, harmony.scheme);
    let extra = 0;
    garments.sort((a, b) => a.role - b.role).forEach((g) => setTint(tintFor(g.k), g.role < 3 ? p[g.role] : p[extra++ % 2 ? 1 : 3]));
  }
  // jewels, glasses, animal ears: metals or a free colour
  const METALS = ['#d4af37', '#c0c0c8', '#e8b4a0', '#2a2a2e', '#f4f1ee'];
  for (const k of procs) if (chance(0.8)) setTint(tintFor(k), chance(0.6) ? pick(METALS) : randomHex());
  if (chance(0.8)) setTint(tintFor('hair'), pick(HAIR_PRESETS)[1]);
  const eyeHex = pick(EYE_PRESETS)[1];
  eyeTint.linked = !chance(0.1);
  eyeTint.sides.forEach((t, i) => setTint(t, i && !eyeTint.linked ? pick(EYE_PRESETS)[1] : eyeHex));
  skinTone.hex = chance(0.7) ? pick(SKIN_PRESETS)[1] : null;
  if (skinTone.hex) hexToVec(skinTone.target.value, skinTone.hex);
  skinTone.amount.value = skinTone.hex ? 1 : 0;
  polish.hex = chance(0.6) ? pick(POLISH_PRESETS)[1] : null;
  if (polish.hex) hexToVec(polish.color.value, polish.hex);
  polish.amount.value = polish.hex ? 1 : 0;
  for (const kind of ['eyes', 'lips', 'blush']) {
    makeup[kind] = chance(0.5) ? { style: pick(MAKEUP[kind].styles)[0], hex: pick(MAKEUP[kind].presets)[1], amt: 0.6 + Math.random() * 0.4 } : null;
  }
}
// silhouette: every slider of this character, mostly near the middle
function randomBody() {
  for (const [k] of bodySliders(state.rig)) body[k] = Math.round((Math.random() + Math.random() - 1) * 80) / 100;
  updateBody(true);
}
$('random').onclick = async () => {
  if (!state) return;
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  const slots = SLOT_ORDER.filter((s) => !PROC_SLOTS.includes(s) && !keep(s));
  const picks = {};
  for (const slot of slots) {
    const groups = modelGroups(slot, '');
    if (groups.length) picks[slot] = Math.random() < 0.3 ? null : pick(pick(groups));
  }
  // a hat flagged "hides the hair" (!HA) brings the character's default hair under it: with a
  // hairstyle on, that hairstyle would vanish. Such hats are drawn only when no hairstyle is
  // worn (their own hair then matches the default one); otherwise a hat that keeps the hair.
  // a kept hat that hides the hair: no hairstyle under it, it would not show
  if (keep('hat') && state.equipped.hat?.item.hides?.includes('ha') && 'hair' in picks) picks.hair = null;
  const hair = 'hair' in picks ? picks.hair : state.equipped.hair?.item;
  if (picks.hat && hair && picks.hat.hides?.includes('ha')) {
    const keeps = modelGroups('hat', '').filter((g) => !g[0].hides?.includes('ha'));
    picks.hat = keeps.length ? pick(pick(keeps)) : null;
  }
  await Promise.all(Object.entries(picks).map(([slot, item]) => equip(slot, item, false))).catch(fail);
  // accessories (glasses, ears, earrings, piercings, bracelets) half the time, fitted on the new hair
  for (const slot of PROC_SLOTS) {
    if (keep(slot)) { if (state.equipped[slot]) await equip(slot, state.equipped[slot].item, false).catch(fail); continue; }
    const groups = modelGroups(slot, '');
    const on = groups.length && Math.random() < 0.5;
    if (on && slot === 'piercings') (state.adjust.piercings ||= {}).spots = randomPiercings();
    await equip(slot, on ? pick(pick(groups)) : null).catch(fail);
  }
  randomBody();
  randomColors();
  updateMarks();
  refreshVisibility();
  buildSlots();
  scheduleCommit();
  status('Look aléatoire', false, UNDO_ACTION);
};
$('undo').onclick = () => travel(-1);
$('redo').onclick = () => travel(1);
for (const ev of ['click', 'input', 'change']) $('panel').addEventListener(ev, scheduleCommit);
document.querySelectorAll('.rail .tab[data-tab="world"], .rail .tab[data-tab="mood"], .rail .tab[data-tab="looks"]').forEach((t) => {
  t.onclick = () => showPane(t.dataset.tab);
});
$('filter').oninput = () => { buildChips(); buildItems(); };
$('filter-clear').onclick = (e) => {
  e.preventDefault();
  $('filter').value = '';
  buildChips();
  buildItems();
  $('filter').focus();
};
$('auto-frame').checked = ui.autoFrame;
$('auto-frame').onchange = () => { ui.autoFrame = $('auto-frame').checked; saveUi(); };

// ---------- panel: fold, width ----------
function setCollapsed(on) {
  ui.collapsed = on;
  saveUi();
  document.body.classList.toggle('collapsed', on);
  const b = $('collapse');
  b.title = (on ? 'Déplier' : 'Replier') + ' le panneau (H)';
  b.setAttribute('aria-label', (on ? 'Déplier' : 'Replier') + ' le panneau');
  b.setAttribute('aria-expanded', !on);
  resize();
}
$('collapse').onclick = () => setCollapsed(!ui.collapsed);
$('panel').addEventListener('transitionend', (e) => { if (e.target === $('panel')) resize(); });
function setPanelWidth(w) {
  ui.pw = Math.round(Math.min(640, Math.max(380, w)));
  document.documentElement.style.setProperty('--pw', ui.pw + 'px');
  $('grip').setAttribute('aria-valuenow', ui.pw);
  resize();
}
{
  const grip = $('grip');
  grip.setAttribute('aria-valuemin', 380);
  grip.setAttribute('aria-valuemax', 640);
  grip.onpointerdown = (e) => {
    grip.setPointerCapture(e.pointerId);
    document.body.classList.add('resizing');
  };
  grip.onpointermove = (e) => {
    if (grip.hasPointerCapture(e.pointerId)) setPanelWidth(e.clientX - $('panel').getBoundingClientRect().left);
  };
  grip.onpointerup = grip.onpointercancel = () => { document.body.classList.remove('resizing'); saveUi(); };
  grip.ondblclick = () => { setPanelWidth(500); saveUi(); };
  grip.onkeydown = (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault(); e.stopPropagation();
    setPanelWidth(ui.pw + (e.key === 'ArrowRight' ? 20 : -20));
    saveUi();
  };
}

// ---------- keyboard ----------
function toggleHelp(on) {
  $('help').hidden = !on;
  (on ? $('help-close') : $('help-open')).focus();
}
$('help-open').onclick = () => toggleHelp(true);
$('help-close').onclick = () => toggleHelp(false);
// item grid: arrows move the focus (keyboard focus only: after a click they still step the items)
$('items').addEventListener('keydown', (e) => {
  const cur = e.target.closest?.('.card');
  if (!cur || !cur.matches(':focus-visible') || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
  e.preventDefault(); e.stopPropagation();
  const cards = [...$('items').querySelectorAll('.card')];
  const i = cards.indexOf(cur);
  let next;
  if (e.key === 'ArrowLeft') next = cards[i - 1];
  else if (e.key === 'ArrowRight') next = cards[i + 1];
  else if (e.key === 'Home') next = cards[0];
  else if (e.key === 'End') next = cards.at(-1);
  else {
    const up = e.key === 'ArrowUp', y = cur.offsetTop, x = cur.offsetLeft;
    const pool = cards.filter((c) => (up ? c.offsetTop < y : c.offsetTop > y));
    if (pool.length) {
      const ty = up ? Math.max(...pool.map((c) => c.offsetTop)) : Math.min(...pool.map((c) => c.offsetTop));
      next = pool.filter((c) => c.offsetTop === ty).reduce((a, c) => (Math.abs(c.offsetLeft - x) < Math.abs(a.offsetLeft - x) ? c : a));
    }
  }
  next?.focus();
  next?.scrollIntoView({ block: 'nearest' });
});
// rail: up / down go from tab to tab (keyboard focus only)
document.querySelector('.rail').addEventListener('keydown', (e) => {
  const t = e.target.closest?.('.tab[data-tab]');
  if (!t || !t.matches(':focus-visible') || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
  e.preventDefault(); e.stopPropagation();
  const tabs = [...document.querySelectorAll('.rail .tab[data-tab]')];
  const next = tabs[(tabs.indexOf(t) + (e.key === 'ArrowDown' ? 1 : -1) + tabs.length) % tabs.length];
  next.click();
  document.querySelector(next.dataset.zone ? `#tab-${next.dataset.zone}` : `#${next.id}`)?.focus();
});
addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!$('export').hidden) toggleExport(false);
    else if (!$('help').hidden) toggleHelp(false); else setPhoto(false);
    return;
  }
  const t = e.target;
  if (['INPUT', 'SELECT', 'TEXTAREA'].includes(t.tagName) && t.type !== 'range' && t.type !== 'checkbox') return;
  if (!state) return;
  const k = e.key, mod = e.ctrlKey || e.metaKey;
  if (mod && !e.altKey && (k === 'z' || k === 'Z')) { e.preventDefault(); travel(e.shiftKey ? 1 : -1); return; }
  if (mod && !e.altKey && (k === 'y' || k === 'Y')) { e.preventDefault(); travel(1); return; }
  // [ ] come with AltGr on some layouts: checked before the modifier test
  if (k === '[' || k === ']' || k === 'PageUp' || k === 'PageDown') { e.preventDefault(); stepZone(k === ']' || k === 'PageDown' ? 1 : -1); return; }
  if (mod || e.altKey) return;
  if (k === '?') { toggleHelp($('help').hidden); return; }
  if (!$('help').hidden || !$('export').hidden) return;
  const arrows = k.startsWith('Arrow');
  if (arrows && t.type === 'range') return; // the slider itself
  if (k === 'p' || k === 'P') setPhoto(!document.body.classList.contains('photo'));
  else if (k === 'h' || k === 'H') setCollapsed(!ui.collapsed);
  else if (k === '/') { e.preventDefault(); showPane('dress'); $('filter').focus(); }
  else if (k === ' ') { if (t.matches?.('button:focus-visible, summary:focus-visible')) return; e.preventDefault(); togglePlay(); }
  else if (k === 'ArrowRight' || k === 'ArrowLeft') { e.preventDefault(); stepItem(k === 'ArrowRight' ? 1 : -1); }
  else if (k === 'ArrowDown' || k === 'ArrowUp') { e.preventDefault(); stepSlot(k === 'ArrowDown' ? 1 : -1); }
  else if (k === '1' || k === '2' || k === '3') pickOption('view', ['full', 'bust', 'face'][+k - 1]);
  else if (k === 'n' || k === 'N') world.addFromLive()?.catch(fail);
});

// ---------- start ----------
async function start() {
  pickOption('perf', perf.name); // before the handler: keeps the saved screen mode
  $('perf').onchange = () => applyPerf($('perf').value);
  applyPerf(perf.name, false);
  buildFx();
  applyFx();
  world.buildPanel();
  world.initLighting();
  document.documentElement.style.setProperty('--pw', ui.pw + 'px');
  setCollapsed(ui.collapsed);
  applyBackground();
  const r = await fetch('manifest.json', { cache: 'no-store' });
  if (!r.ok) throw new Error('manifest.json introuvable : lance tools/build_manifest.py');
  manifest = await r.json();
  const json = (u) => fetch(u, { cache: 'no-store' }).then((x) => (x.ok ? x.json() : {})).catch(() => ({}));
  [nailIndex, heads] = await Promise.all([json('../data/nails/index.json'), json('../data/hair/heads.json')]);
  // shorter cuts made by tools/hair_variants.py, listed after the game's hairstyles
  const cuts = await json('../data/hair/variants.json');
  // casual / streetwear clothes made by tools/clothes_variants.py (reshaped models, derived textures)
  const clothes = await json('../data/clothes/variants.json');
  // curly hairstyles assembled from pieces of the game's own (tools/hair_combos.py): every
  // character lists them; "over" ones are worn on top of the character's own hair
  const combos = await json('../data/hair/combos.json');
  // generated hairstyles (tools/gen_hair.py) bring their own painted texture
  if (Array.isArray(combos)) for (const it of combos) if (it.texture_url) manifest.textures[`${it.folder}/${it.texture.toLowerCase()}`] = [it.texture_url, null];
  Object.assign(manifest.textures, clothes.textures || {});
  for (const c of manifest.characters) {
    if (cuts[c.folder]?.length) (c.slots.hair ||= []).push(...cuts[c.folder]);
    for (const [slot, list] of Object.entries(clothes.items?.[c.folder] || {})) (c.slots[slot] ||= []).push(...list);
    for (const slot of PROC_SLOTS) c.slots[slot] = procItems(slot);
    for (const list of Object.values(c.slots)) for (const it of list) it._owner = c.folder;
    if (Array.isArray(combos)) (c.slots.hair ||= []).push(...combos.map(({ owner, over, texture_url, ...it }) => ({ ...it, _owner: owner, combo: true, replaces: over ? undefined : 'ha', hides: over ? [] : ['hb'] })));
  }
  manifest.characters.forEach((c, i) => {
    $('char').add(new Option(shortName(c), i));
  });
  const stepChar = (d) => {
    const n = manifest.characters.length;
    $('char').value = (+$('char').value + d + n) % n;
    $('char').onchange();
  };
  $('char-prev').onclick = () => stepChar(-1);
  $('char-next').onclick = () => stepChar(1);
  const hana = manifest.characters.findIndex((c) => c.folder === 'female');
  $('char').value = Math.max(0, hana);
  buildLooks();
  $('char').onchange();
  spoutInit();
}
start().catch(fail);

const clock = new THREE.Clock();
let uiClock = 0;
function savePerf() {
  try { localStorage.setItem(PERF_KEY, JSON.stringify({ name: perf.name, spoutScreen: perf.spoutScreen })); } catch { /* private mode */ }
}
function applyPerf(name, fromUi = true) {
  const p = PERF[name];
  if (!p) return;
  perf.name = name;
  if (fromUi) {
    perf.spoutScreen = p.spoutScreen;
    if ($('spout-screen')) pickOption('spout-screen', p.spoutScreen);
    savePerf();
  }
  renderer.setPixelRatio(Math.min(devicePixelRatio, p.dpr));
  if (sun.shadow.mapSize.x !== p.shadow) {
    sun.shadow.mapSize.setScalar(p.shadow);
    sun.shadow.map?.dispose();
    sun.shadow.map = null;
  }
  const type = p.soft ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
  if (renderer.shadowMap.type !== type) {
    renderer.shadowMap.type = type;
    scene.traverse((o) => { if (o.material) [].concat(o.material).forEach((m) => { m.needsUpdate = true; }); });
  }
  document.body.classList.toggle('lite-ui', !p.glass);
  if (spout.on && spout.msaa !== p.msaa) spoutSetup();
  $('perf-hint').textContent = p.hint + (p.aa !== startAA ? ' Antialiasing de l\'écran : au prochain lancement.' : '');
  resize();
}

// ---------- blink ----------
// Eyelids drawn on each character's own face texture by faces.js (a worker, port of
// tools/face_frames.py): the face texture shows a canvas, redrawn with the eyes half closed, closed,
// then open again, every few seconds. The iris mask is redrawn with it, so an eye recolour stays
// under the lid. Characters without known eyes (Azer, other face textures): no blink.
const blink = { frames: null, eye: 0, seq: [], next: 0, t: 0, off: false, cache: new Map(), worker: null, jobs: new Map(), id: 0 };
const BLINK = [1, 2, 3, 3, 2, 1, 0]; // frames of one blink, 40 ms each

function faceFrames(folder, tex) {
  const key = folder + '/' + tex;
  if (!blink.cache.has(key)) {
    blink.cache.set(key, (async () => {
      const found = findTexture(tex, folder);
      if (!found) return null;
      const bytes = await fetch(url(found[0])).then((r) => (r.ok ? r.arrayBuffer() : null));
      if (!bytes) return null;
      if (!blink.worker) {
        blink.worker = new Worker(new URL('./faces.js?v=3', import.meta.url));
        blink.worker.onmessage = (e) => { const j = blink.jobs.get(e.data.id); blink.jobs.delete(e.data.id); j?.(e.data); };
      }
      const id = ++blink.id;
      const r = await new Promise((res) => { blink.jobs.set(id, res); blink.worker.postMessage({ id, folder, bytes }, [bytes]); });
      if (r.error) { console.warn('clignement :', r.error); return null; }
      if (!r.result) return null;
      const { info, base, eyes, mouths } = r.result;
      const toCanvas = (d) => {
        const c = document.createElement('canvas');
        c.width = c.height = info.size;
        c.getContext('2d').putImageData(new ImageData(d, info.size, info.size), 0, 0);
        return c;
      };
      return { info: { ...info, tex }, base: toCanvas(base), eyes: eyes.map(toCanvas), mouths: mouths.map(toCanvas) };
    })().catch((err) => { console.warn('clignement :', err); return null; }));
  }
  return blink.cache.get(key);
}

async function blinkLoad(folder) {
  blink.frames = null;
  const key = Object.keys(manifest.eyes || {}).find((k) => k.split('/')[0] === folder);
  if (!key) return;
  const fr = await faceFrames(folder, key.slice(folder.length + 1));
  if (!fr || state.char.folder !== folder) return; // no frames, or another character was picked meanwhile
  const { info, base, eyes, mouths } = fr;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = info.size;
  // black silhouettes of the lids: drawn over the iris mask, they take the recolour off
  const lids = eyes.map((e) => {
    const c = document.createElement('canvas');
    c.width = c.height = info.size;
    const x = c.getContext('2d');
    x.drawImage(e, 0, 0);
    x.globalCompositeOperation = 'source-in';
    x.fillRect(0, 0, info.size, info.size);
    return c;
  });
  blink.frames = { info, tex: info.tex.toLowerCase(), base, eyes, mouths, lids, canvas, ctx: canvas.getContext('2d'), iris: new Map() };
  blink.eye = -1;
  blinkShow(0);
}

// draws the eyes at a closure (0 open .. 3 closed) and points the face materials at the canvas
function blinkShow(eye) {
  const f = blink.frames;
  if (!f || eye === blink.eye) return;
  blink.eye = eye;
  f.ctx.drawImage(f.base, 0, 0);
  if (eye) f.ctx.drawImage(f.eyes[eye - 1], 0, 0);
  // the materials are looked up again each time: a render style change rebuilds them
  state.root.traverse((o) => {
    if (!o.isMesh) return;
    for (const m of [].concat(o.material)) {
      if (!m.map || (m.userData.texName || '').toLowerCase() !== f.tex) continue;
      // the frames are bigger than the game texture: free the GPU copy so it is allocated again
      if (m.map.image !== f.canvas) { m.map.image = f.canvas; m.map.dispose(); }
      m.map.needsUpdate = true;
      const it = m.userData.irisTex;
      if (!it) continue;
      let ir = f.iris.get(it);
      if (!ir) {
        // the game mask, kept on the texture (cached and shared: it may already show a canvas)
        it.userData.blinkOrig ||= it.image;
        const orig = it.userData.blinkOrig;
        if (!orig?.width) continue; // mask still loading
        const c = document.createElement('canvas');
        c.width = orig.width; c.height = orig.height;
        ir = { orig, canvas: c, ctx: c.getContext('2d') };
        f.iris.set(it, ir);
        it.image = c;
        it.dispose();
      }
      ir.ctx.drawImage(ir.orig, 0, 0);
      if (eye) ir.ctx.drawImage(f.lids[eye - 1], 0, 0, ir.canvas.width, ir.canvas.height);
      it.needsUpdate = true;
    }
  });
  markDirty();
}

function blinkTick(now) {
  if (!blink.frames || blink.off) return;
  if (!blink.seq.length && now > blink.next) {
    blink.seq = Math.random() < 0.15 ? [...BLINK, 0, ...BLINK] : [...BLINK]; // now and then a double blink
    blink.next = now + 2000 + Math.random() * 4000;
  }
  if (blink.seq.length && now - blink.t >= 40) {
    blink.t = now;
    blinkShow(blink.seq.shift());
  }
}

// one frame: animation, screen (skipped while hidden) and Spout output
function step(now, screen = true) {
  const dt = Math.min(clock.getDelta(), 0.25);
  if (state?.mixer) { crossfadeLoop(); bodyRestore(state.rig); state.mixer.update(dt); ownerHairPose(); bodyStretch(state.rig); }
  world.update(dt);
  blinkTick(now);
  // timeline and clock: 10 times a second is enough (each DOM write costs a style/paint pass)
  if (state?.action && (now - uiClock > 100 || state.action.paused)) {
    uiClock = now;
    const d = state.action.getClip().duration || 1;
    const t = state.action.time % d;
    if (!state.action.paused) $('scrub').value = t / d;
    const text = t.toFixed(1) + ' s';
    if ($('time').textContent !== text) $('time').textContent = text;
  }
  controls.update();
  renderer.shadowMap.needsUpdate = true; // used by the first render of this tick, shared by the others
  spoutPump();
  const mirror = screen && spout.on && perf.spoutScreen === 'mirror' && spout.rendered > 0;
  if (screen && !mirror && screenWanted(now)) {
    renderFrame();
    screenPace.last = now;
    screenPace.frames++;
  }
  const drew = spoutFrame(now);
  if (mirror && (drew || spout.mirrorStale)) {
    drawMirror();
    screenPace.last = now;
    screenPace.frames++;
  }
}
renderer.setAnimationLoop((now) => { lastRaf = performance.now(); step(now); });

