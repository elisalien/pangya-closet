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
import { procItems, buildProc, jewelTexture, EARS } from './extras.js?v=72';
import { decalUniforms, decalVertex, decalFragHead, decalFrag, marks, placeMarks, marksPanel, tattooPanel, makeup, makeupPanel, MAKEUP, MARKS, BAND_STYLES, faceMotion } from './marks.js?v=24';
import { TATTOOS, INKS } from './tattoos.js?v=3';
import { body, BODY_ZERO, bodySliders, bodyIsDefault, makeRig, applyBody, bodyRestore, bodyStretch, bodyJiggle, bodyFit, disposeBody } from './body.js?v=22';
import { createWorld } from './world.js?v=8';
import { exportModel, EXPORT_KINDS } from './export.js?v=8';
import { EYES as IRIS_SHAPES, IRIS_STYLES, ART_SIZE, drawIrisLayers, IRIS_GLSL, irisThumb } from './irises.js?v=14';
import { parseAnimGlb } from './animglb.js?v=1';
import { teeInit, teeItem, teeCuts, teeFind, teeWorn, teeRefresh, teePanel, teeSnapshot, teeRestore } from './tee.js?v=7';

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
// WebGL 2 check before anything else, and the GPU name: software rendering (VM, remote desktop,
// no driver, compatibility mode) and old integrated GPUs start in "light" when nothing is saved.
const gpu = (() => {
  const c = document.createElement('canvas');
  const gl = c.getContext('webgl2');
  if (!gl) return null;
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const name = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
  const maxSize = Math.min(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE), ...gl.getParameter(gl.MAX_VIEWPORT_DIMS));
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return { name, maxSize, weak: /SwiftShader|llvmpipe|softpipe|Basic Render|Microsoft Basic|Intel.*HD Graphics [2-5]\d{2,3}\b|Intel.*HD Graphics\s*$|GMA/i.test(name)
    || (navigator.hardwareConcurrency || 8) <= 2 };
})();
if (!gpu) {
  stage.innerHTML = `<div style="max-width:520px;margin:12vh auto;padding:24px;font:15px/1.5 system-ui,sans-serif;color:#334">
    <h2 style="margin:0 0 8px">WebGL 2 indisponible</h2>
    <p>Le Closet a besoin de WebGL 2 pour afficher les personnages en 3D, et cet appareil ne le propose pas.</p>
    <ul><li>Mets à jour le pilote de la carte graphique.</li>
    <li>Dans l'app : réglages (roue en haut à droite) &gt; <b>Mode compatibilité</b>.</li>
    <li>Dans un navigateur : active l'accélération matérielle, ou essaie Chrome, Edge ou Firefox récents.</li></ul></div>`;
  throw new Error('WebGL 2 indisponible sur cet appareil');
}
const perf = {
  name: PERF[new URLSearchParams(location.search).get('perf')] ? new URLSearchParams(location.search).get('perf')
    : PERF[perfSaved.name] ? perfSaved.name : gpu.weak ? 'light' : 'balanced',
  spoutScreen: null,
};
perf.spoutScreen = ['full', 'reduced', 'mirror'].includes(perfSaved.spoutScreen) && perfSaved.name === perf.name
  ? perfSaved.spoutScreen : PERF[perf.name].spoutScreen;
const startAA = PERF[perf.name].aa; // the context's antialiasing cannot change without a reload

// ---------- renderer / scene ----------
// no preserveDrawingBuffer: captures read the canvas right after drawing it, in the same task
const renderer = new THREE.WebGLRenderer({ antialias: startAA, alpha: true, powerPreference: perf.name === 'light' ? 'default' : 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, PERF[perf.name].dpr));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = PERF[perf.name].soft ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
// the shadow map is drawn once per frame (step), not once per render: the screen and the Spout
// output share it
renderer.shadowMap.autoUpdate = false;
renderer.shadowMap.needsUpdate = true;
stage.prepend(renderer.domElement);
// GPU reset (driver update, sleep, out of video memory): three.js rebuilds its state when the
// context comes back; the shadow map, the thumbnails' context and the Spout buffers are redone here.
renderer.domElement.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  status('La carte graphique a été réinitialisée, reprise en cours…', true);
});
renderer.domElement.addEventListener('webglcontextrestored', () => {
  renderer.shadowMap.needsUpdate = true;
  thumbRenderer?.dispose(); thumbRenderer = null;
  readbackReset();
  markDirty();
  status('Affichage rétabli');
});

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
  motionNames: (char) => motionNamesFor(char), // own clips, then the ones borrowed from the others
  borrowClip: (char, name) => borrowClip(char, name),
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

window.__viewer = { scene, camera, controls, renderFrame, get state() { return state; }, get manifest() { return manifest; }, get blink() { return blink; }, equip: (...a) => equip(...a), loadCharacter: (c) => loadCharacter(c), headFit: (a, b) => headFit(a, b), setSkin: (h) => setSkin(h), tintFor: (k) => tintFor(k), get tints() { return tints; }, makeup, faceMotion: (eye, mouth) => { faceMotion(eye, mouth); markDirty(); }, markDirty: () => markDirty(), updateMarks: () => updateMarks(), get land() { return updateMarks.land; }, get skinTone() { return skinTone; }, get scalp() { return scalpUniforms; }, get renderer() { return renderer; }, sweepCaches: () => sweepCaches(), get caches() { return { gltfCache, texCache }; }, get hairSkinK() { return hairSkinK; }, tick: (dt) => { crossfadeLoop(); bodyRestore(state.rig); state.mixer.update(dt); ownerHairPose(); bodyStretch(state.rig); bodyJiggle(state.rig, dt); }, body }; // console debugging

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
  updateHairSkinN();
  // selection ring and light bulbs of the World tab: on screen only, never in captures
  world.helpers(pane === 'world' && !document.body.classList.contains('photo'));
  if (fxActive()) {
    fxPass.uniforms.uTime.value = performance.now() / 1000 % 100;
    composer.render();
  } else {
    renderer.render(scene, camera);
  }
}

// coalesced to one per frame (window drags and the panel grip fire many events)
let resizeQueued = false;
function queueResize() {
  if (resizeQueued) return;
  resizeQueued = true;
  requestAnimationFrame(() => {
    resizeQueued = false;
    // follows a move to a screen with another pixel density
    const dpr = Math.min(devicePixelRatio, PERF[perf.name].dpr);
    if (renderer.getPixelRatio() !== dpr) renderer.setPixelRatio(dpr);
    resize();
  });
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
addEventListener('resize', queueResize);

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
// a control touched in the last 0.6 s, a time-based effect (grain, CRT), a texture or model that
// finished loading, or once a second anyway.
const screenPace = { next: 0, last: 0, dirtyUntil: 0, frames: 0 };
function markDirty() { screenPace.dirtyUntil = performance.now() + 600; }
controls.addEventListener('change', markDirty);
for (const ev of ['pointerdown', 'pointerup', 'wheel', 'input', 'change', 'click', 'keydown']) {
  addEventListener(ev, markDirty, { capture: true, passive: true });
}
function screenWanted(now) {
  const live = (state?.action && !state.action.paused) || world.animating() || now < screenPace.dirtyUntil
    || fxState.grain.on || fxState.crt.on || now - screenPace.last > 1000;
  if (!live) return false;
  let fps = PERF[perf.name].screenFps;
  if (spout.on && perf.spoutScreen === 'reduced') fps = Math.min(fps || 30, 30);
  return paced(screenPace, now, fps);
}

// ---------- Spout output (tools/serve.py, or the desktop app on Windows, relays the frames to a Spout sender) ----------
const SPOUT_RELAY = window.closet ? "l'app" : 'tools/serve.py';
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
      else if (spout.on && !spout.restarting) status(`Spout : connexion perdue avec ${SPOUT_RELAY}`, true);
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
  if (!info.spout) return; // no Spout relay (python -m http.server, or the desktop app): keep the controls hidden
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
  if (window.closet) { // desktop app: only the Spout sender restarts
    $('server-restart').textContent = 'Redémarrer le sender Spout';
    $('server-restart').title = 'Recrée le sender Spout (même nom), si un logiciel ne le voit plus';
  }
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
  const label = b.textContent;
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
    if (!info?.ready) throw new Error(info ? `Spout indisponible : ${info.error || 'port occupé'}` : (window.closet ? "le sender Spout ne répond plus : relance l'app" : 'le serveur ne répond plus : relance launch.ps1'));
    spout.port = info.port;
    spout.name = info.name;
    status('Serveur redémarré');
    if (wasOn) spoutStart();
  } catch (e) {
    fail(e);
  } finally {
    spout.restarting = false;
    b.disabled = false;
    b.textContent = label;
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
const gltfCache = new Map(); // url -> promise of the gltf (Map order = least recently used first)
const texCache = new Map();
const ANISO = { light: 2, balanced: 4, quality: 8 };
const touch = (cache, k) => { const v = cache.get(k); cache.delete(k); cache.set(k, v); return v; };
// animation sets: read in a worker (animglb.js), GLTFLoader when the file is not the simple case
const fetchBuffer = (u) => fetch(url(u)).then((r) => { if (!r.ok) throw new Error(r.status + ' ' + u); return r.arrayBuffer(); });
async function loadAnimSet(u) {
  const r = await parseAnimGlb(await fetchBuffer(u));
  if (r?.animations) return r;
  return gltfLoader.parseAsync(r?.fallback || await fetchBuffer(u), '');
}
const loadGLB = (u) => {
  if (!gltfCache.has(u)) {
    const p = (/\.anim\.glb$/i.test(u) ? loadAnimSet(u) : gltfLoader.loadAsync(url(u))).then((g) => { markDirty(); p.gltf = g; return g; });
    p.catch(() => gltfCache.get(u) === p && gltfCache.delete(u));
    gltfCache.set(u, p);
  }
  return touch(gltfCache, u);
};

// Models and textures stay cached for the next outfit change, but not for the whole session:
// every minute, the least recently used ones that nothing in the scene shows any more are freed
// (GPU memory; three.js uploads them again if they come back), above a count they leave the
// cache (memory; loaded again from the service worker). Animation sets weigh 20-50 MB each.
const CACHE_MAX = { tex: 300, glb: 150, anim: 4 };
function inScene() {
  const used = new Set();
  const take = (v) => { if (v?.isTexture || v?.isBufferGeometry) used.add(v); };
  scene.traverse((o) => {
    take(o.geometry);
    for (const m of [o.material].flat()) {
      if (!m) continue;
      for (const v of Object.values(m)) take(v);
      for (const u of Object.values(m.uniforms || {})) take(u.value);
      // shader textures are kept in userData (irisTex, nailTex, tightsU.map.value...)
      for (const v of Object.values(m.userData || {})) {
        take(v); take(v?.value);
        if (v && typeof v === 'object') for (const w of Object.values(v)) { take(w); take(w?.value); }
      }
    }
  });
  return used;
}
function freeGltf(g, used) {
  g.scene?.traverse((o) => {
    if (o.geometry && !used.has(o.geometry)) o.geometry.dispose();
    for (const m of [o.material].flat()) for (const v of Object.values(m || {})) if (v?.isTexture && !used.has(v)) v.dispose();
  });
}
function sweepCaches() {
  if (!state || pendingEquips) return;
  const used = inScene();
  const keep = new Set([state.char.skeleton, state.char.animations]);
  // textures: oldest first; the last CACHE_MAX.tex stay in the cache, GPU copies of the others go
  const tex = [...texCache.entries()];
  tex.forEach(([k, t], i) => {
    if (used.has(t)) return;
    t.dispose();
    if (i < tex.length - CACHE_MAX.tex) texCache.delete(k);
  });
  const glb = [...gltfCache.entries()].filter(([k, p]) => p.gltf && !keep.has(k));
  const anims = glb.filter(([k]) => /\.anim\.glb$/i.test(k));
  const models = glb.filter(([k]) => !/\.anim\.glb$/i.test(k));
  anims.slice(0, Math.max(0, anims.length - CACHE_MAX.anim)).forEach(([k]) => gltfCache.delete(k));
  // the animation set of a hairstyle's owner (20-60 MB) goes with the last hairstyle that needs it
  const owners = new Set();
  for (const e of Object.values(state.equipped)) for (const mesh of e.meshes || []) if (mesh.userData.ownerAnim) owners.add(mesh.userData.ownerAnim.owner);
  for (const k of [...ownerClips.keys()]) if (!owners.has(k)) ownerClips.delete(k);
  models.forEach(([k, p], i) => {
    freeGltf(p.gltf, used);
    if (i < models.length - CACHE_MAX.glb) gltfCache.delete(k);
  });
}
setInterval(sweepCaches, 60000);

function loadTexture(path) {
  if (!path) return null;
  if (texCache.has(path)) return touch(texCache, path);
  const ext = path.split('.').pop().toLowerCase();
  const loader = texLoaders[ext] || texLoaders.def;
  const tex = loader.load(url(path), () => markDirty(), undefined, () => console.warn('texture manquante', path));
  tex.flipY = false; // PangYa UVs use a top-left origin, like glTF
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = ANISO[perf.name];
  texCache.set(path, tex);
  return tex;
}

// What of a hair texture is not hair, read across its colourways (name-NN.jpg, NN = 01, 02...):
// the game repaints the strands for each colour but keeps the skin painted around them
// (hairline, nape, parting) and the accessories drawn in the texture the same. RGBA texture,
// rgb = that constant colour (sRGB), a = constant share of the texel (0 = strand, 1 = painted
// once for all colourways, between = a strand fading into it). Colour tests alone cannot tell a
// peach-blond strand from the skin (Cecilia, Nell): their pale strands stayed untinted, in
// blotches. on = 0 until it is read, and for a texture with fewer than 3 colourways (the
// shader then falls back on its colour tests).
const hairFixCache = new Map();
let hairFixGroups = null;
const hairFixBlank = new THREE.DataTexture(new Uint8Array(4), 1, 1);
hairFixBlank.needsUpdate = true;
const hairFixGroup = (p) => { const m = /^(.*)-\d{2}(\.\w+)$/.exec((p || '').toLowerCase()); return m ? m[1] + '-##' + m[2] : null; };
function hairFixFor(path) {
  const g = hairFixGroup(path);
  if (!g) return null;
  if (hairFixCache.has(g)) return hairFixCache.get(g);
  const fix = { tex: { value: hairFixBlank }, on: { value: 0 } };
  hairFixCache.set(g, fix);
  if (!hairFixGroups) {
    hairFixGroups = new Map();
    for (const e of Object.values(manifest.textures || {})) {
      const f = Array.isArray(e) ? e[0] : e, k = hairFixGroup(f);
      if (!k) continue;
      if (!hairFixGroups.has(k)) hairFixGroups.set(k, new Set());
      hairFixGroups.get(k).add(f);
    }
  }
  const files = [...(hairFixGroups.get(g) || [])].sort().slice(0, 12);
  if (files.length < 3) return fix;
  (async () => {
    const bmps = await Promise.all(files.map(async (f) => {
      try { return await createImageBitmap(await (await fetch(url(f))).blob(), { colorSpaceConversion: 'none' }); } catch { return null; }
    }));
    const ok = bmps.filter(Boolean);
    const S = Math.min(256, Math.max(...ok.map((b) => b.width)));
    if (ok.length < 3 || !isFinite(S)) return;
    const c = document.createElement('canvas');
    c.width = c.height = S;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    const px = ok.map((b) => { ctx.clearRect(0, 0, S, S); ctx.drawImage(b, 0, 0, S, S); b.close(); return ctx.getImageData(0, 0, S, S).data; });
    const n = px.length, N = S * S, med = new Uint8Array(N * 3), rs = new Float32Array(N);
    const vals = new Float32Array(n), dev = new Float32Array(n);
    const median = (a) => { const s = Array.from(a).sort((x, y) => x - y); return n % 2 ? s[n >> 1] : (s[n / 2 - 1] + s[n / 2]) / 2; };
    for (let i = 0; i < N; i++) {
      const M = [0, 1, 2].map((ch) => { for (let v = 0; v < n; v++) vals[v] = px[v][i * 4 + ch]; return median(vals); });
      for (let v = 0; v < n; v++) dev[v] = Math.max(Math.abs(px[v][i * 4] - M[0]), Math.abs(px[v][i * 4 + 1] - M[1]), Math.abs(px[v][i * 4 + 2] - M[2])) / 255;
      // spread of the colourways around their median, relative to the brightness (dark
      // strands differ less in absolute terms between colourways than light ones)
      rs[i] = median(dev) / (0.08 + (0.299 * M[0] + 0.587 * M[1] + 0.114 * M[2]) / 255);
      med.set(M.map(Math.round), i * 3);
    }
    // typical spread of a strand: the upper quartile of the texture
    const ref = Float32Array.from(rs).sort()[Math.floor(N * 0.75)];
    if (!(ref > 0.05)) return; // colourways that barely differ: nothing to learn
    const out = new Uint8Array(N * 4);
    let still = 0;
    for (let i = 0; i < N; i++) {
      const m = 1 - Math.min(Math.max((rs[i] / ref - 0.08) / 0.37, 0), 1);
      out.set([med[i * 3], med[i * 3 + 1], med[i * 3 + 2], Math.round(m * 255)], i * 4);
      if (m > 0.5) still++;
    }
    // colourways that change only a small part (an accessory's colours): not hair colourways
    if (still > 0.85 * N) return;
    const t = new THREE.DataTexture(out, S, S);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = t.minFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    fix.tex.value = t;
    fix.on.value = 1;
    markDirty();
  })().catch((err) => console.warn('variantes de coiffure non lues', g, err));
  return fix;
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
  // hairstyle textures named after their model (d_ha_16-01, mm_ha_05-01): hair too. Tinted
  // as a garment they lost the hair texture's skin handling: the forehead patch under Max's
  // ponytail fringe took the colour. Hair accessories (x_ha_a19: pins, ribbons) stay apart.
  if (/(^|[^a-z])[a-z]{1,2}_ha_\d/.test(n)) return 'hair';
  return n;
}
function tintFor(key) {
  // base: the garment's dominant colour (sRGB), measured on its texture; x < 0 = not measured yet
  if (!tints.has(key)) tints.set(key, { color: { value: new THREE.Color('#ff3366') }, amount: { value: 0 }, hex: '#ff3366', base: { value: new THREE.Vector3(-1, 0, 0) } });
  return tints.get(key);
}
// back of the skull painted in the hair colour (addTint, skin textures): the face model's depth
// along its front direction uScalpF (bind space; x = front, y = back, z = height of the head
// bone along uScalpU, w = top of the head along it), band (x..y = fade-in
// along that depth, 0 = front, 1 = back; z = half width), colour = the hairstyle's own (linear,
// w = on) unless the hair tint is set. See updateScalp.
const scalpUniforms = {
  uScalp: { value: new THREE.Vector4(1, 0, 0, 0) },
  uScalpB: { value: new THREE.Vector4(0.55, 0.75, 1, 0) },
  uScalpCol: { value: new THREE.Vector4(0, 0, 0, 0) },
  uScalpF: { value: new THREE.Vector3(0, 0, -1) },
  uScalpU: { value: new THREE.Vector3(0, 1, 0) },
  uScalpTint: tintFor('hair').color,
  uScalpTintAmt: tintFor('hair').amount,
};
// Eye colors: one per side (heterochromia). Side = sign of the bind-pose X of the vertex,
// so it also works for faces whose texture holds one mirrored eye.
const eyeTint = {
  linked: true,
  sides: [0, 1].map(() => ({ color: { value: new THREE.Color('#58b4ff') }, amount: { value: 0 }, hex: '#58b4ff' })),
};
// Iris style (irises.js): an anime iris drawn over the game's own, coloured with the eye colour
// of each side. art: the drawn layers at the face's UV layout (DataTexture, rebuilt per
// character and setting); base: the game iris colour (linear), used while no eye colour is set;
// accent: colour of the light bottom of the iris (a two-tone gradient), off when amount is 0.
const irisStyle = {
  style: null, pupil: 1, glints: true, accentHex: null, key: '',
  art: { value: null }, on: { value: 0 },
  base: { value: new THREE.Color('#58b4ff') }, baseHex: '#58b4ff', measured: '',
  accent: { value: new THREE.Color('#ffffff') }, accentAmt: { value: 0 },
  // the drawn iris ellipses (u, v, rx, ry in UV, as drawn): the shader whitens the game iris
  // left around them only near them (lash marks caught by the game mask stay skin)
  ell: { value: [new THREE.Vector4(-9, -9, 1, 1), new THREE.Vector4(-9, -9, 1, 1)] },
  // 1 while a blink has the lids down (blinkShow)
  lid: { value: 0 },
};
// Skin tone: every texel close to the character's skin colour (skin textures, but also the
// flat skin patches painted inside hair and clothing textures) is multiplied by target/ref.
// The same test keeps those patches out of the hair and clothing tints.
const skinTone = {
  ref: { value: new THREE.Vector3(0.98, 0.78, 0.63) }, // sRGB, measured per character
  faceRef: { value: new THREE.Vector3(0.98, 0.86, 0.77) }, // sRGB, the face texture's skin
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
// (run as the character loads, often before its textures are decoded: retried until they are.
// Measured too early, the reference stayed at the previous character's or the default skin, and
// the skin painted in the clothing textures, tested strictly against it, missed the skin tone)
function measureSkin(tries = 30) {
  const piece = state.base.hn || state.base.fc;
  const out = modeSkin(piece);
  if (!out) {
    if (tries > 0) setTimeout(() => { if ((state.base.hn || state.base.fc) === piece) measureSkin(tries - 1); }, 150);
    return;
  }
  skinTone.ref.value.copy(out);
  markDirty();
  // the face is painted apart from the hands (its forehead often paler): the forehead skin
  // painted in the hair textures matches it, so the hair tells skin apart with this one
  skinTone.faceRef.value.copy(skinTone.ref.value);
  measureForehead();
}
// median colour of the face texture under the forehead (upper front of the face model)
function measureForehead(tries = 30) {
  const fc = state.base.fc;
  const m = fc?.meshes[0];
  const mat = m && [].concat(m.material).find((x) => x.map);
  const img = mat?.map?.image;
  if (!img || !img.width) {
    if (tries > 0) setTimeout(() => { if (state.base.fc === fc) measureForehead(tries - 1); }, 150);
    return;
  }
  const sk = m.skeleton, hi = sk?.bones.findIndex((b) => b.name === 'Bip01_Head') ?? -1;
  const uv = m.geometry.attributes.uv;
  if (hi < 0 || !uv) return;
  const fromBone = sk.boneInverses[hi].clone().multiply(m.bindMatrix).invert();
  const front = new THREE.Vector3(0, 0, 1).transformDirection(fromBone);
  const up = new THREE.Vector3(-1, 0, 0).transformDirection(fromBone);
  const pa = m.geometry.attributes.position, na = m.geometry.attributes.normal;
  const p = new THREE.Vector3(), n = new THREE.Vector3();
  let lo = Infinity, top = -Infinity;
  for (let i = 0; i < pa.count; i++) { const h = p.fromBufferAttribute(pa, i).dot(up); lo = Math.min(lo, h); top = Math.max(top, h); }
  const W = Math.min(img.width, 256), H = Math.min(img.height, 256);
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0, W, H);
  const d = g.getImageData(0, 0, W, H).data;
  const ch = [[], [], []];
  for (let i = 0; i < pa.count; i++) {
    const h = (p.fromBufferAttribute(pa, i).dot(up) - lo) / (top - lo);
    if (h < 0.62 || h > 0.9 || n.fromBufferAttribute(na, i).dot(front) < 0.5) continue;
    const u = ((uv.getX(i) % 1) + 1) % 1, v = ((uv.getY(i) % 1) + 1) % 1;
    const k = (Math.min(H - 1, Math.floor(v * H)) * W + Math.min(W - 1, Math.floor(u * W))) * 4;
    if (0.299 * d[k] + 0.587 * d[k + 1] + 0.114 * d[k + 2] < 120) continue; // hair painted on the face
    for (let j = 0; j < 3; j++) ch[j].push(d[k + j]);
  }
  if (ch[0].length < 5) return;
  const med = (a) => a.sort((x, y) => x - y)[a.length >> 1] / 255;
  skinTone.faceRef.value.set(med(ch[0]), med(ch[1]), med(ch[2]));
  markDirty();
}
function modeSkin(piece) {
  const map = piece?.meshes.flatMap((m) => [].concat(m.material)).find((x) => x.map?.image)?.map;
  const img = map?.image;
  if (!img || !img.width) return null;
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
  if (best < 0) return null;
  const ch = (sh) => (((best >> sh) & 31) * 8 + 4) / 255;
  return new THREE.Vector3(ch(10), ch(5), ch(0));
}
// forehead skin of each character as measureForehead finds it (skinTone.faceRef). A hairstyle of another
// character paints its owner's skin in its hairline (forehead, temples, parting): that skin is
// told apart and recoloured with the owner's reference, not the wearer's (see addTint).
const SKIN_REF = {
  male: '#d89d7b', female: '#fac5a6', a_azer: '#dca686', c_cesillia: '#f3caaa', d_max: '#f5c1a4', e_kooh: '#fdcaab',
  g_arin: '#fcdcc4', h_kaz: '#e3ad8f', i_lucia: '#f8d0ba', j_nell: '#fdd7c0', k_spika: '#fcd5bd', mm_nuri: '#e7beaa',
  ff_hana: '#f5c4ad', cc_cesillia: '#fbdbc7',
};
function ownerSkin(owner) {
  const hex = SKIN_REF[owner];
  if (!hex || owner === state?.char?.folder) return null;
  const c = parseInt(hex.slice(1), 16);
  return new THREE.Vector4((c >> 16 & 255) / 255, (c >> 8 & 255) / 255, (c & 255) / 255, 1);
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
  // one game texel of the mask in UV (the blink redraws the mask larger and smoothed: blinkShow)
  t.userData.px ||= { value: 0 };
  if (!t.userData.checked) { t.userData.checked = true; upgradeIrisMask(t, texName, folder); }
  return t;
}

// Masks imported by the desktop app before 1.3.1 hold the iris alone, in grey (no mean
// brightness in green, no eye opening in blue): the drawn irises were then cut by the ragged
// game iris and the white of the eye was not redrawn. Such a mask is rebuilt here from the face
// texture, with the importer's own code (app/web/lib/masks.js), once it and the face are in.
let masksLib = null;
async function upgradeIrisMask(t, texName, folder) {
  const ready = (img) => img && (img.width || img.naturalWidth);
  const wait = (get) => new Promise((res) => { const f = (n) => (ready(get()) || n > 300 ? res(get()) : setTimeout(() => f(n + 1), 100)); f(0); });
  // (the blink may already show its own redrawn copy: the game mask is then kept aside)
  const mask = await wait(() => t.userData.blinkOrig || t.image);
  if (!ready(mask)) return;
  const read = (img) => {
    const c = document.createElement('canvas');
    c.width = img.width || img.naturalWidth; c.height = img.height || img.naturalHeight;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0);
    return { w: c.width, h: c.height, data: g.getImageData(0, 0, c.width, c.height).data };
  };
  const m = read(mask);
  // a grey mask: the three channels equal everywhere
  for (let i = 0; i < m.w * m.h; i++) if (m.data[i * 4] !== m.data[i * 4 + 1] || m.data[i * 4] !== m.data[i * 4 + 2]) return;
  const e = findTexture(texName, folder), path = Array.isArray(e) ? e[0] : e;
  if (!path) return;
  try {
    masksLib ||= globalThis.PG?.irisMask ? Promise.resolve(globalThis.PG) : new Promise((res, rej) => {
      const sc = document.createElement('script');
      sc.src = '../lib/masks.js';
      sc.onload = () => res(globalThis.PG);
      sc.onerror = rej;
      document.head.appendChild(sc);
    });
    const PG = await masksLib;
    if (!PG?.irisMask || !PG.EYES?.[folder]?.length) return;
    // the game face itself, decoded apart: the face texture may already show the blink's frames
    const face = await createImageBitmap(await (await fetch(url(path))).blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    const f = read(face);
    face.close();
    const rgba = PG.irisMask(f, PG.EYES[folder], PG.STYLE_EYES?.[folder]);
    const c = document.createElement('canvas');
    c.width = f.w; c.height = f.h;
    c.getContext('2d').putImageData(new ImageData(rgba, f.w, f.h), 0, 0);
    // the blink keeps its own copy of the mask: dropped, it takes the new one
    if (t.userData.blinkOrig) t.userData.blinkOrig = c;
    blink.frames?.iris?.delete(t);
    t.image = c;
    t.needsUpdate = true;
    irisStyle.key = ''; // the drawn irises are fitted to the mask: refitted
    irisStyle.measured = '';
    updateIrisArt();
  } catch (err) {
    console.warn('masque des yeux non mis à jour', err);
  }
}

// the face materials with an iris mask (the game face of the current character)
function irisMaterials() {
  if (!state) return [];
  return Object.values(state.base).concat(Object.values(state.equipped))
    .flatMap((e) => e.meshes.flatMap((m) => [].concat(m.material))).filter((x) => x.userData.eye);
}
// game iris colour of the character (sRGB hex): the lighter iris pixels, leaving out the pupil,
// the lines and the glints. Once per character, when the textures are in.
function measureIrisBase() {
  const folder = state?.char.folder;
  if (!folder || irisStyle.measured === folder) return;
  const m = irisMaterials()[0];
  const it = m?.userData.irisTex;
  const face = blink.frames && blink.frames.tex === (m?.userData.texName || '').toLowerCase() ? blink.frames.base : m?.map?.image;
  const mask = it?.userData.blinkOrig || it?.image;
  if (!face?.width || !mask?.width) return;
  const S = 192, read = (img) => {
    const c = document.createElement('canvas');
    c.width = c.height = S;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0, S, S);
    return g.getImageData(0, 0, S, S).data;
  };
  const f = read(face), k = read(mask);
  // skin caught by the mask edge stays out (skinTone.ref: the character's skin, measured), unless
  // that leaves too little (tiny eyes)
  const sk = skinTone.ref.value, near = (i) => Math.hypot(f[i * 4] - sk.x * 255, f[i * 4 + 1] - sk.y * 255, f[i * 4 + 2] - sk.z * 255) < 70;
  const pixel = (i) => [f[i * 4], f[i * 4 + 1], f[i * 4 + 2], 0.299 * f[i * 4] + 0.587 * f[i * 4 + 1] + 0.114 * f[i * 4 + 2]];
  const inMask = [];
  for (let i = 0; i < S * S; i++) if (k[i * 4] > 140) inMask.push(i);
  const notSkin = inMask.filter((i) => !near(i));
  const px = (notSkin.length >= 8 ? notSkin : inMask).map(pixel);
  if (px.length < 8) {
    // nothing to measure: a plain blue rather than the previous character's colour
    irisStyle.baseHex = '#58b4ff';
    irisStyle.base.value.set(irisStyle.baseHex);
    irisStyle.measured = folder;
    return;
  }
  px.sort((a, b) => a[3] - b[3]);
  // the light part of the iris (anime irises are dark at the top), then lifted to a mid tone:
  // the style's ramp makes its own shadows
  const sel = px.slice(Math.floor(px.length * 0.6), Math.ceil(px.length * 0.92));
  let avg = [0, 1, 2].map((c) => sel.reduce((s, p) => s + p[c], 0) / sel.length);
  const hi = Math.max(...avg, 1);
  if (hi < 170) avg = avg.map((v) => v * 170 / hi);
  avg = avg.map((v) => Math.min(255, v));
  // a vivid mid tone: the iris styles are y2k, a two-colour iris averages to a dull one
  const c = new THREE.Color().setRGB(avg[0] / 255, avg[1] / 255, avg[2] / 255, THREE.SRGBColorSpace), hsl = {};
  c.getHSL(hsl, THREE.SRGBColorSpace);
  c.setHSL(hsl.h, Math.max(hsl.s, 0.5), Math.min(Math.max(hsl.l, 0.4), 0.6), THREE.SRGBColorSpace);
  irisStyle.baseHex = '#' + c.getHexString(THREE.SRGBColorSpace);
  irisStyle.base.value.set(irisStyle.baseHex);
  irisStyle.measured = folder;
}
// the iris ellipses fitted on the game's iris mask. Across, the measured ellipse (irises.js) is
// kept: the mask often runs into the lash crease on the outer side, and an iris centred on it
// turns the eyes outward. Up and down, the mask decides: the top of the iris is under the lid, so
// the ellipse hangs from the bottom of the mask, and its shadow starts at the top of the mask.
function fitIrises(shapes) {
  const it = irisMaterials()[0]?.userData.irisTex;
  const mask = it?.userData.blinkOrig || it?.image;
  if (!mask?.width) return null;
  const S = 256, c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(mask, 0, 0, S, S);
  const d = g.getImageData(0, 0, S, S).data;
  return shapes.map(([u0, v, rx, ry]) => {
    // across: centred in the eye opening (blue channel), a touch toward the outer corner. The
    // game irises of several faces sit toward the nose (Spika, Nuri, Hana, Cecilia): redrawn
    // larger and sharper, the eyes looked crossed
    // The centre is where the opening is tallest (columns weighted by their height squared):
    // the thin lash wings at the corners do not pull it sideways
    let u = u0, sw = 0, su = 0;
    for (let x = Math.max(0, Math.floor((u0 - 2.6 * rx) * S)); x < Math.min(S, (u0 + 2.6 * rx) * S); x++) {
      let h = 0;
      for (let y = Math.max(0, Math.floor((v - 2.5 * ry) * S)); y < Math.min(S, (v + 2.5 * ry) * S); y++) if (d[(y * S + x) * 4 + 2] >= 128) h++;
      sw += h * h; su += h * h * (x + 0.5) / S;
    }
    if (sw > 0) u = su / sw;
    // ... but the drawn iris must still cover the game iris (red channel): moved off it, the
    // game iris left beside it was whitened and the eyes looked apart (Max: the opening is a
    // thin slit, its middle is not where the game iris looks)
    let r0 = 1, r1 = 0;
    for (let y = Math.max(0, Math.floor((v - 1.5 * ry) * S)); y < Math.min(S, (v + 1.5 * ry) * S); y++) {
      for (let x = Math.max(0, Math.floor((u0 - 1.6 * rx) * S)); x < Math.min(S, (u0 + 1.6 * rx) * S); x++) {
        if (d[(y * S + x) * 4] < 128) continue;
        r0 = Math.min(r0, x / S); r1 = Math.max(r1, (x + 1) / S);
      }
    }
    if (r1 > r0) {
      // and within a sixth of its radius of the game iris centre (where the game made it look)
      const rc = (r0 + r1) / 2;
      const lo = Math.max(r1 - 1.05 * rx, rc - rx / 6), hi = Math.min(r0 + 1.05 * rx, rc + rx / 6);
      u = lo <= hi ? Math.min(Math.max(u, lo), hi) : rc;
    }
    let y0 = 1, y1 = 0, n = 0;
    // a column band around the iris centre: the crease on the side stays out
    for (let y = Math.max(0, Math.floor((v - 2.2 * ry) * S)); y < Math.min(S, (v + 2.2 * ry) * S); y++) {
      for (let x = Math.max(0, Math.floor((u - 0.6 * rx) * S)); x < Math.min(S, (u + 0.6 * rx) * S); x++) {
        if (d[(y * S + x) * 4] < 110) continue;
        const fy = (y + 0.5) / S;
        y0 = Math.min(y0, fy); y1 = Math.max(y1, fy); n++;
      }
    }
    if (n < 6) return [u, v, rx, ry];
    const nry = Math.max(ry, (y1 - y0) / 2 + 0.5 / S);
    // a narrow eye (Max: an opening a few texels high): the iris is centred on the opening, cut
    // above and below by the lids; hung from the bottom, only its lower rim showed
    const cv = y1 - y0 < ry ? (y0 + y1) / 2 : y1 + 0.5 / S - nry;
    // top of the visible iris, in the ellipse's units (the art is drawn 1.1 times larger)
    return [u, cv, rx, nry, (y0 - 0.5 / S - cv) / (nry * 1.1)];
  });
}
// (re)draws the iris art of the current character when the style or its settings change
function updateIrisArt() {
  const shapes = state && IRIS_SHAPES[state.char.folder];
  const fit = irisStyle.style && shapes ? fitIrises(shapes) : null;
  const key = irisStyle.style && shapes ? [state.char.folder, irisStyle.style, irisStyle.pupil, irisStyle.glints, !!fit].join('|') : '';
  irisStyle.on.value = key ? 1 : 0;
  irisStyle.accentAmt.value = irisStyle.accentHex ? 1 : 0;
  if (irisStyle.accentHex) irisStyle.accent.value.set(irisStyle.accentHex);
  measureIrisBase();
  if (key && key !== irisStyle.key) {
    irisStyle.key = key;
    const S = ART_SIZE, ells = fit || shapes, data = drawIrisLayers(irisStyle.style, ells, S, { pupil: irisStyle.pupil, glints: irisStyle.glints });
    irisStyle.ell.value.forEach((e, k) => { const [u, v, rx, ry] = ells[Math.min(k, ells.length - 1)]; e.set(u, v, rx * 1.1, ry * 1.1); });
    // top row first, not flipped: the game textures and the masks are not either (loadTexture)
    const t = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 4;
    t.needsUpdate = true;
    irisStyle.art.value?.dispose();
    irisStyle.art.value = t;
  }
  markDirty();
}
Object.assign(window.__viewer, { irisStyle, eyeTint, upgradeIrisMask, updateIrisArt: () => updateIrisArt() }); // console debugging

// depth (view units) by which the skin patches of hair textures are pushed back behind the face
const HAIR_SKIN_BACK = 0.03;
// The forehead skin painted in a hair texture (the fringe's roots) is lit with the hair mesh's
// normals, which face up more than the forehead under it: lighter than the face, it ended in a
// straight line where the face starts (Cecilia R, worse with a skin tone). Those texels are lit
// with the forehead's own normal instead: the mean normal of the face model's upper front, kept
// in the head bone's frame and brought to view space every frame.
const hairSkinN = { value: new THREE.Vector3(0, 0, 1) };
const hairSkinK = { value: 0.5 }; // share of the forehead normal (half: the mean over the upper forehead overshoots)
const foreheadN = new WeakMap(); // face geometry -> normal in the head bone's frame
const _hn = new THREE.Vector3(), _hnm = new THREE.Matrix4();
function foreheadNormal(m) {
  if (foreheadN.has(m.geometry)) return foreheadN.get(m.geometry);
  const sk = m.skeleton, hi = sk?.bones.findIndex((b) => b.name === 'Bip01_Head') ?? -1;
  if (hi < 0) return null;
  const toBone = sk.boneInverses[hi].clone().multiply(m.bindMatrix); // mesh -> head bone
  // front and up of the head in mesh space (head bone: +Z = front, -X = up)
  const fromBone = toBone.clone().invert();
  const front = new THREE.Vector3(0, 0, 1).transformDirection(fromBone);
  const up = new THREE.Vector3(-1, 0, 0).transformDirection(fromBone);
  const pa = m.geometry.attributes.position, na = m.geometry.attributes.normal;
  const p = new THREE.Vector3(), n = new THREE.Vector3();
  let lo = Infinity, hiH = -Infinity;
  for (let i = 0; i < pa.count; i++) { const h = p.fromBufferAttribute(pa, i).dot(up); lo = Math.min(lo, h); hiH = Math.max(hiH, h); }
  const sum = new THREE.Vector3();
  for (let i = 0; i < pa.count; i++) {
    const h = (p.fromBufferAttribute(pa, i).dot(up) - lo) / (hiH - lo);
    n.fromBufferAttribute(na, i);
    if (h > 0.7 && n.dot(front) > 0.4) sum.add(n);
  }
  const out = sum.lengthSq() > 0 ? sum.normalize().transformDirection(toBone) : null;
  foreheadN.set(m.geometry, out);
  return out;
}
function updateHairSkinN() {
  const head = state?.bones?.get('Bip01_Head');
  const fc = state?.base?.fc?.meshes[0];
  const nb = fc && head && foreheadNormal(fc);
  if (!nb) return;
  hairSkinN.value.copy(_hn.copy(nb).transformDirection(head.matrixWorld)).transformDirection(_hnm.copy(camera.matrixWorldInverse));
}
// Overlay blend of the texture luminance with the tint: keeps shading and texture detail.
function addTint(material, key, iris, nail) {
  const t = tintFor(key);
  // textures that are mostly skin (body, hands, face): looser skin test
  // face accessories (FC_A: masks, glasses, cheek stickers, whiskers...) are not skin: their "_FC"
  // matched, and the face marks, makeup, skin tone and brow tint were painted over the masks
  const faceAcc = /fc_a/i.test(material.userData.texName || '');
  const skinTex = key === 'skin' || (!faceAcc && /face|body|skin|_fc|_hn/i.test(material.userData.texName || ''));
  const faceTex = !faceAcc && /face|_fc/i.test(material.userData.texName || ''); // the head (face model)
  material.userData.tintKey = key;
  material.userData.eye = !!iris;
  material.userData.irisTex = iris || null;
  material.userData.nail = !!nail;
  material.userData.nailTex = nail || null; // seen by sweepCaches
  // pieces of another character's hair (combos): recoloured to the wearer's own hair colour
  // (uMatch, alpha = on) unless the hair tint is set
  const match = key === 'hair' ? material.userData.match : null;
  // hair of another character: its owner's skin (sRGB, w = on), for its hairline skin patches
  const crossHair = key === 'hair' && !!material.userData.ownerSkin;
  const oskin = crossHair ? material.userData.ownerSkin : null;
  // tights (clothes_variants.py): the skin texture repainted on the legs, thread over skin at
  // a known opacity. Skin textures may take the tights texture (applyTights), the tights item
  // wears it from the start. See TIGHTS_ALPHA and the skin-tone block of the shader.
  const tightsTex = skinTex || /^clo_tights_/i.test(material.userData.texName || '');
  const tu = material.userData.tightsU = { on: { value: 0 }, a: { value: 0 }, skin: { value: null }, map: { value: null } };
  material.onBeforeCompile = (sh) => {
    // a leg piece of a clothing item painted with its own texture (boots that bring their own
    // whole leg): its bare-skin texels take the tights through the uvT attribute, the skin atlas
    // UVs of the leg under it (tightsTransfer). Set by applyTights, which recompiles.
    const xfer = !tightsTex && key !== 'hair' && !!material.userData.tightsXfer;
    if (xfer) {
      Object.assign(sh.uniforms, { uTightsOn: tu.on, uTightsA: tu.a, uTightsSkin: tu.skin, uTightsMap: tu.map });
      sh.vertexShader = 'attribute vec2 uvT;\nvarying vec2 vUvT;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvUvT = uvT;');
    }
    if (match) sh.uniforms.uMatch = match;
    if (oskin) sh.uniforms.uOwnerSkin = oskin;
    if (key === 'hair') {
      const hf = material.userData.hairFix || { tex: { value: hairFixBlank }, on: { value: 0 } };
      Object.assign(sh.uniforms, { uHairSkinN: hairSkinN, uHairSkinK: hairSkinK, uFaceRef: skinTone.faceRef, uHairFix: hf.tex, uHairFixOn: hf.on });
    }
    sh.uniforms.uTint = t.color;
    // a printed piece (custom T-shirt, printed game top) never takes the garment tint
    sh.uniforms.uTintAmt = { get value() { return material.userData.noTint ? 0 : t.amount.value; } };
    sh.uniforms.uTintBase = t.base;
    sh.uniforms.uSkinRef = skinTone.ref;
    sh.uniforms.uSkinTarget = skinTone.target;
    sh.uniforms.uSkinAmt = skinTone.amount;
    if (tightsTex) Object.assign(sh.uniforms, { uTightsOn: tu.on, uTightsA: tu.a, uTightsSkin: tu.skin });
    if (nail) Object.assign(sh.uniforms, { uNail: { value: nail }, uPolish: polish.color, uPolishAmt: polish.amount });
    // skin marks and stickers (marks.js), projected in bind-pose space
    Object.assign(sh.uniforms, decalUniforms);
    if (faceTex) Object.assign(sh.uniforms, scalpUniforms);
    const ht = tintFor('hair');
    sh.uniforms.uBrowHair = ht.color; // eyebrows take the hair tint
    sh.uniforms.uBrowAmt = ht.amount;
    sh.vertexShader = decalVertex(sh.vertexShader);
    // hair: view-space position, to push the texture's skin patches back in depth
    if (key === 'hair') sh.vertexShader = 'varying vec3 vHairView;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\nvHairView = mvPosition.xyz;');
    let eyeCode = '';
    if (iris) {
      const [a, b] = eyeTint.sides;
      Object.assign(sh.uniforms, { uIris: { value: iris }, uIrisPx: iris.userData.px, uEyeA: a.color, uEyeAAmt: a.amount, uEyeB: b.color, uEyeBAmt: b.amount,
        uIrisArt: irisStyle.art, uIrisOn: irisStyle.on, uIrisEll: irisStyle.ell, uIrisLid: irisStyle.lid, uIrisBase: irisStyle.base, uIrisAccent: irisStyle.accent, uIrisAccentAmt: irisStyle.accentAmt });
      sh.vertexShader = 'varying float vSideX;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvSideX = position.x;');
      eyeCode = `
      #ifdef USE_MAP
      {
        vec3 irisTex = texture2D(uIris, vMapUv).rgb;
        float im = irisTex.r;
        bool sa = vSideX > 0.0;
        float amt = sa ? uEyeAAmt : uEyeBAmt;
        // with an iris style, the game iris left around the drawn one (soft mask edge) takes the
        // style's base colour, so no ring of the original colour shows at the corners
        vec3 ec = mix(uIrisBase, sa ? uEyeA : uEyeB, amt);
        // full recolour from a third of the mask up: a linear ramp left a ring of the original
        // colour (green on Hana) along the iris edge
        float ea = max(amt, uIrisOn) * smoothstep(0.02, 0.35, im);
        // the game iris' coloured rim runs a texel or two past the mask (Hana's green ring under
        // the iris): just outside it, saturated texels that are not skin-coloured are iris too
        {
          vec2 ip = uIrisPx > 0.0 ? vec2(1.5 * uIrisPx) : 1.5 / vec2(textureSize(uIris, 0));
          float imD = max(max(texture2D(uIris, vMapUv + vec2(ip.x, 0.0)).r, texture2D(uIris, vMapUv - vec2(ip.x, 0.0)).r),
                          max(texture2D(uIris, vMapUv + vec2(0.0, ip.y)).r, texture2D(uIris, vMapUv - vec2(0.0, ip.y)).r));
          vec3 sc = pow(max(diffuseColor.rgb, 0.0), vec3(1.0 / 2.2));
          float mxc = max(sc.r, max(sc.g, sc.b));
          float sat = (mxc - min(sc.r, min(sc.g, sc.b))) / max(mxc, 1e-4);
          float dh = abs(mod(hueOf(sc) - hueOf(uSkinRef) + 180.0, 360.0) - 180.0);
          // inside the eye opening only: a blink's lash line next to the iris is not iris
          ea = max(ea, max(amt, uIrisOn) * smoothstep(0.05, 0.3, imD) * smoothstep(0.15, 0.35, sat) * smoothstep(35.0, 55.0, dh) * smoothstep(0.1, 0.4, irisTex.b));
        }
        // with an iris style, nothing far from the drawn irises is recoloured: lash marks caught by
        // the game mask (Spika's lower lashes) stay as they are
        float farI = 1.0;
        for (int k = 0; k < 2; k++) farI = min(farI, smoothstep(1.12, 1.3, length((vMapUv - uIrisEll[k].xy) / uIrisEll[k].zw)));
        ea *= 1.0 - uIrisOn * farI;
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
        // iris style (irises.js): drawn over the game iris, inside the iris mask (so under the lids)
        if (uIrisOn > 0.0) {
          // the art is drawn at 1024 px for the whole face, the game face at 128: sampled at a
          // coarser level and blurred over about 2.5 art texels, it is soft like the rest of the
          // face instead of a sharp sticker on it
          float artN = float(textureSize(uIrisArt, 0).x);
          vec2 fw = fwidth(vMapUv) * artN;
          float artLod = max(log2(max(max(fw.x, fw.y), 1e-6)), 1.0);
          // five taps (a small tent blur): one coarse level alone showed the bilinear staircase
          vec2 ao = vec2(2.5 / artN);
          vec4 art = 0.4 * textureLod(uIrisArt, vMapUv, artLod)
            + 0.15 * (textureLod(uIrisArt, vMapUv + ao, artLod) + textureLod(uIrisArt, vMapUv - ao, artLod)
            + textureLod(uIrisArt, vMapUv + vec2(ao.x, -ao.y), artLod) + textureLod(uIrisArt, vMapUv + vec2(-ao.x, ao.y), artLod));
          // coverage: the blurred edge reaches full a little outside the drawn outline, so the iris
          // edge melts into the lid line rather than into a pale band of white (small irises: Max)
          float cov = min(art.a * 1.6, 1.0);
          vec3 base = tg;
          vec3 ic = irisColor(art, base, pow(uIrisAccent, vec3(1.0 / 2.2)), uIrisAccentAmt);
          // cut by the eye opening (blue channel of the mask: iris + white of the eye, which the
          // blink's lids blank too), not by the ragged game iris: a clean iris outline
          float open = smoothstep(0.25, 0.6, irisTex.b);
          // what the drawn iris leaves of the game iris around it becomes white of the eye: the
          // masked iris, and in the eye opening every texel that is not already white (the game
          // iris' dark outline and colour run past the mask by a texel: a ragged ring otherwise)
          vec3 sc0 = pow(max(diffuseColor.rgb, 0.0), vec3(1.0 / 2.2));
          float l0 = dot(sc0, vec3(0.299, 0.587, 0.114));
          float m0 = max(sc0.r, max(sc0.g, sc0.b));
          float notWhite = max(1.0 - smoothstep(0.55, 0.75, l0), smoothstep(0.18, 0.35, (m0 - min(sc0.r, min(sc0.g, sc0.b))) / max(m0, 1e-4)));
          // (not above the iris centre while the lid is down: under the lid's shadow the game iris
          // stays, recoloured; whitened, it drew a pale band under the lash line)
          float nearK = 0.0;
          for (int k = 0; k < 2; k++) nearK = max(nearK, (1.0 - smoothstep(1.12, 1.3, length((vMapUv - uIrisEll[k].xy) / uIrisEll[k].zw))) * step(vMapUv.y, uIrisEll[k].y));
          float rest = (1.0 - cov) * (1.0 - farI) * max(max(smoothstep(0.05, 0.4, im), ea), open * notWhite);
          // the whole white of the eye is redrawn clean: the game's (128 px, grey smudges, dark
          // specks, the iris' blurred edge) looked dirty next to the sharp drawn iris. Dark
          // texels far from the iris (lash marks inside the opening) stay
          // (lash marks are kept below and above the iris, not beside it: there the dark texels are
          // the game iris' own outline, which showed as a dark bar next to Max's drawn iris)
          float farW = 1.0;
          for (int k = 0; k < 2; k++) farW = min(farW, smoothstep(1.12, 1.3, length((vMapUv - uIrisEll[k].xy) / uIrisEll[k].zw * vec2(0.7, 1.0))));
          rest = max(rest, (1.0 - cov) * open * (1.0 - farW * (1.0 - smoothstep(0.35, 0.6, l0))));
          rest *= 1.0 - uIrisLid * nearK;
          // shaded like an anime eye white: the upper lid's shadow at the top, light below
          float dy = 9.0, dd = 9.0;
          for (int k = 0; k < 2; k++) {
            vec2 q = (vMapUv - uIrisEll[k].xy) / uIrisEll[k].zw;
            if (length(q) < dd) { dd = length(q); dy = q.y; }
          }
          vec3 white = mix(vec3(0.8, 0.8, 0.87), vec3(0.97, 0.97, 0.99), smoothstep(-1.1, -0.2, dy));
          // a rounded eyeball: the white darkens toward the rim of the opening (its mean over a
          // few game texels around), instead of a flat sticker
          vec2 sp = vec2(2.5 * (uIrisPx > 0.0 ? uIrisPx : 1.0 / float(textureSize(uIris, 0).x)));
          float bb = 0.25 * (texture2D(uIris, vMapUv + vec2(sp.x, 0.0)).b + texture2D(uIris, vMapUv - vec2(sp.x, 0.0)).b
            + texture2D(uIris, vMapUv + vec2(0.0, sp.y)).b + texture2D(uIris, vMapUv - vec2(0.0, sp.y)).b);
          white *= mix(0.8, 1.0, smoothstep(0.5, 1.0, bb));
          diffuseColor.rgb = mix(diffuseColor.rgb, pow(white, vec3(2.2)), uIrisOn * rest);
          diffuseColor.rgb = mix(diffuseColor.rgb, pow(clamp(ic, 0.0, 1.0), vec3(2.2)), uIrisOn * cov * open);
        }
      }
      #endif`;
    }
    sh.fragmentShader = `uniform vec3 uTint;
uniform float uTintAmt;
uniform vec3 uTintBase;
uniform vec3 uSkinRef;
uniform vec3 uSkinTarget;
uniform float uSkinAmt;
${faceTex ? 'uniform vec4 uScalp;\nuniform vec4 uScalpB;\nuniform vec4 uScalpCol;\nuniform vec3 uScalpF;\nuniform vec3 uScalpU;\nuniform vec3 uScalpTint;\nuniform float uScalpTintAmt;\n' : ''}${tightsTex || xfer ? 'uniform float uTightsOn;\nuniform float uTightsA;\nuniform sampler2D uTightsSkin;\n' : ''}${xfer ? 'uniform sampler2D uTightsMap;\nvarying vec2 vUvT;\n' : ''}// 0..1: how much a texel (sRGB) looks like the character's skin. Chromaticity must be close;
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
float skinWeightR(vec3 s, bool loose, vec3 ref) {
  if (loose) {
    // skin textures: everything with a skin-like hue (pale highlights, blush, shadows),
    // except the near-white sclera / highlights and the dark lines
    float mx = max(s.r, max(s.g, s.b));
    float sat = (mx - min(s.r, min(s.g, s.b))) / max(mx, 1e-4);
    float dh = abs(mod(hueOf(s) - hueOf(ref) + 180.0, 360.0) - 180.0);
    float lr = (s.r + s.g + s.b) / (ref.r + ref.g + ref.b);
    return (1.0 - smoothstep(22.0, 38.0, dh)) * smoothstep(0.05, 0.1, sat) * smoothstep(0.12, 0.3, lr);
  }
  float sum = s.r + s.g + s.b;
  vec3 n = s / max(sum, 1e-4);
  vec3 nr = ref / (ref.r + ref.g + ref.b);
  float dc = length(n - nr);
  float lr = sum / (ref.r + ref.g + ref.b);
  float a = loose ? 0.06 : 0.03;
  // saturation relative to the skin: keeps off-white fabric (cream shadows of a white shirt)
  // out when the skin itself is pale
  float sat = (max(s.r, max(s.g, s.b)) - min(s.r, min(s.g, s.b))) / max(max(s.r, max(s.g, s.b)), 1e-4);
  float rsat = (max(ref.r, max(ref.g, ref.b)) - min(ref.r, min(ref.g, ref.b))) / max(ref.r, max(ref.g, ref.b));
  float sr = sat / max(rsat, 1e-3);
  return (1.0 - smoothstep(a, a + 0.035, dc)) * smoothstep(loose ? 0.25 : 0.62, loose ? 0.45 : 0.75, lr) * (1.0 - smoothstep(1.25, 1.45, lr))
    * smoothstep(0.5, 0.7, sr) * (1.0 - smoothstep(loose ? 2.2 : 1.7, loose ? 2.8 : 2.1, sr))
    // same hue as the skin (blond hair is close in chromaticity but more yellow)
    * (1.0 - smoothstep(9.0, 16.0, abs(mod(hueOf(s) - hueOf(ref) + 180.0, 360.0) - 180.0)));
}
float skinWeight(vec3 s, bool loose) { return skinWeightR(s, loose, uSkinRef); }
// skin change (sRGB, additive) of one texel of a garment at the edge of a skin patch: plain skin
// takes the whole change; a texel blending skin into the fabric (on the chromaticity line
// fabric average -> skin) its share of it; the deeper orange outline painted along the patch is
// skin by its hue. Painted light rims stay at the skin's own brightness.
vec3 skinEdgeDelta(vec3 c, vec3 avgF) {
  vec3 lw = vec3(0.299, 0.587, 0.114);
  vec3 rT = uSkinTarget / max(uSkinRef, vec3(1e-3));
  float ws = skinWeight(c, false);
  vec3 cn = c / max(c.r + c.g + c.b, 1e-4);
  vec3 cs = uSkinRef / (uSkinRef.r + uSkinRef.g + uSkinRef.b);
  vec3 cf = avgF / max(avgF.r + avgF.g + avgF.b, 1e-4);
  vec3 hs = cs - cf;
  float t = clamp(dot(cn - cf, hs) / max(dot(hs, hs), 1e-5), 0.0, 1.0);
  float off = length(cn - (cf + hs * t));
  float wl = smoothstep(0.06, 0.09, length(hs)) * (1.0 - smoothstep(0.03, 0.06, off));
  vec3 dLine = t * uSkinRef * clamp(dot(c, lw) / max(dot(mix(avgF, uSkinRef, t), lw), 0.05), 0.4, 1.05) * (rT - 1.0);
  vec3 dRim = uSkinTarget * clamp(dot(c, lw) / max(dot(uSkinRef, lw), 0.05), 0.4, 1.05) - c;
  float wr = skinWeight(c, true) * (1.0 - wl);
  return mix(dLine * wl + dRim * wr, c * (rT - 1.0), ws);
}
`
      + (match ? 'uniform vec4 uMatch;\n' : '')
      + (oskin ? 'uniform vec4 uOwnerSkin;\n' : '')
      + (key === 'hair' ? 'uniform mat4 projectionMatrix;\nvarying vec3 vHairView;\nuniform vec3 uHairSkinN;\nuniform float uHairSkinK;\nuniform vec3 uFaceRef;\nfloat gSkinN = 0.0;\nuniform sampler2D uHairFix;\nuniform float uHairFixOn;\nfloat gHairAcc = 0.0;\n' : '')
      + (nail ? 'uniform sampler2D uNail;\nuniform vec3 uPolish;\nuniform float uPolishAmt;\n' : '')
      + (iris ? 'uniform sampler2D uIris;\nuniform float uIrisPx;\nuniform vec3 uEyeA;\nuniform float uEyeAAmt;\nuniform vec3 uEyeB;\nuniform float uEyeBAmt;\nvarying float vSideX;\n'
        + 'uniform sampler2D uIrisArt;\nuniform float uIrisOn;\nuniform vec4 uIrisEll[2];\nuniform float uIrisLid;\nuniform vec3 uIrisBase;\nuniform vec3 uIrisAccent;\nuniform float uIrisAccentAmt;\n' + IRIS_GLSL : '')
      + decalFragHead
      + sh.fragmentShader.replace(
        '#include <map_fragment>',
        `#include <map_fragment>
      {
        vec3 srgb = pow(max(diffuseColor.rgb, 0.0), vec3(1.0 / 2.2));
        // skin the texture was painted with: the owner's for another character's hair
        // (hair: the face's skin, which the hairline was painted to match)
        vec3 refT = ${oskin ? 'uOwnerSkin.rgb' : key === 'hair' ? 'uFaceRef' : 'uSkinRef'};
        float sw = skinWeightR(srgb, ${skinTex ? 'true' : 'false'}, refT);
        ${key !== 'hair' && !skinTex ? `
        #ifdef USE_MAP
        // clothing: a skin patch of the texture (neckline, bare midriff) is a wide area. Warm grey
        // fold shading on white or cream fabric passes the colour test in small spots, which took
        // the skin tone (dark smudges on a white T-shirt with a dark skin). The texel must also
        // look like skin on the blurred texture (mip level ~1/32 of its width), where a small
        // spot melts into the fabric around it; a patch edge, half skin, still passes.
        {
          float lodB = max(log2(float(textureSize(map, 0).x)) - 5.0, 0.0);
          vec3 sb = pow(max(textureLod(map, vMapUv, lodB).rgb, 0.0), vec3(1.0 / 2.2));
          vec3 nb = sb / max(sb.r + sb.g + sb.b, 1e-4);
          vec3 nr0 = uSkinRef / (uSkinRef.r + uSkinRef.g + uSkinRef.b);
          float satB = (max(sb.r, max(sb.g, sb.b)) - min(sb.r, min(sb.g, sb.b))) / max(max(sb.r, max(sb.g, sb.b)), 1e-4);
          float satR = (max(uSkinRef.r, max(uSkinRef.g, uSkinRef.b)) - min(uSkinRef.r, min(uSkinRef.g, uSkinRef.b))) / max(uSkinRef.r, max(uSkinRef.g, uSkinRef.b));
          float dhB = abs(mod(hueOf(sb) - hueOf(uSkinRef) + 180.0, 360.0) - 180.0);
          float isPatch = (1.0 - smoothstep(0.07, 0.11, length(nb - nr0))) * smoothstep(0.25, 0.4, satB / max(satR, 1e-3))
            * (1.0 - smoothstep(20.0, 30.0, dhB));
          // well inside a skin patch (the blurred texture is plainly skin), the painted shading
          // and highlights of the patch (neckline gradients) count as skin with the loose test:
          // with the strict one they kept the pale original tone, a light band under the neck
          float inner = (1.0 - smoothstep(0.03, 0.06, length(nb - nr0))) * smoothstep(0.5, 0.7, satB / max(satR, 1e-3))
            * (1.0 - smoothstep(9.0, 16.0, dhB));
          sw = max(sw * isPatch, skinWeight(srgb, true) * inner);
        }
        #endif` : ''}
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
          vec3 cs = refT / (refT.r + refT.g + refT.b);
          vec3 ch = hav / max(hav.r + hav.g + hav.b, 1e-4);
          // share of skin in the texel: its chromaticity projected on the hair -> skin line
          // (transition texels between the hair and a skin patch are a mix of both)
          vec3 hs = cs - ch;
          float t = clamp(dot(cn - ch, hs) / max(dot(hs, hs), 1e-5), 0.0, 1.0);
          float off = length(cn - (ch + hs * t));
          float lr = (srgb.r + srgb.g + srgb.b) / (refT.r + refT.g + refT.b);
          // only when the hair is clearly not skin-coloured (brown hair sits close to skin:
          // its strands and bands were taken for skin)
          hairSkin = t * smoothstep(0.06, 0.09, length(hs)) * (1.0 - smoothstep(0.025, 0.045, off))
            * smoothstep(0.25, 0.5, lr) * (1.0 - smoothstep(1.3, 1.5, lr));
          // and only next to a skin area: on the blurred texture (mip ~1/32 of its width) the
          // texel still leans to the skin. Pale strands and wide highlights of a pink hair
          // (Lucia) sit on the same hair -> skin line but inside the hair: kept as skin, they
          // showed as pink blotches through any hair tint
          {
            float lodB = max(log2(float(textureSize(map, 0).x)) - 4.0, 0.0);
            vec3 sb = pow(max(textureLod(map, vMapUv, lodB).rgb, 0.0), vec3(1.0 / 2.2));
            vec3 cb = sb / max(sb.r + sb.g + sb.b, 1e-4);
            hairSkin *= smoothstep(0.3, 0.55, dot(cb - ch, hs) / max(dot(hs, hs), 1e-5));
            // brown or black hair painted over a skin background (no mask: Azer's hairline,
            // sideburns and nape fade into the skin). Hair and skin share the hue and differ by
            // brightness only, so the test above is off and the fading texels took the hair
            // tint, a coloured rim on the forehead and down the neck. Here the share of skin is
            // read on the brightness, between the hair's dominant colour (uTintBase, skin left
            // out) and the skin, for texels of that hue family next to a skin area.
            if (uTintBase.x >= 0.0) {
              vec3 lwH = vec3(0.299, 0.587, 0.114);
              float lh = dot(uTintBase, lwH), lsk = dot(refT, lwH);
              if (lsk - lh > 0.2) {
                float tl = clamp((dot(srgb, lwH) - lh) / (lsk - lh), 0.0, 1.0);
                vec3 cd = uTintBase / max(uTintBase.r + uTintBase.g + uTintBase.b, 1e-4);
                float offL = length(cn - mix(cd, cs, tl));
                float dhL = abs(mod(hueOf(srgb) - hueOf(refT) + 180.0, 360.0) - 180.0);
                float tlB = clamp((dot(sb, lwH) - lh) / (lsk - lh), 0.0, 1.0);
                // hair of the skin's own chromaticity only (the case the test above leaves out):
                // the highlights of a red or auburn hair (Hana) also run towards the skin
                hairSkin = max(hairSkin, tl * (1.0 - smoothstep(0.035, 0.06, offL))
                  * (1.0 - smoothstep(25.0, 40.0, dhL)) * smoothstep(0.25, 0.45, tlB)
                  * (1.0 - smoothstep(0.05, 0.08, length(cd - cs))));
              }
            }
          }
          sw = max(sw, hairSkin);
          // the colourways tell it (hairFixFor): their constant part is skin when skin-coloured,
          // else an accessory painted in the texture, which keeps its own colour; the rest is
          // hair, whatever its colour. Replaces the colour tests above.
          if (uHairFixOn > 0.5) {
            vec4 hf = texture2D(uHairFix, vMapUv);
            float skK = skinWeightR(hf.rgb, true, refT);
            hairSkin = hf.a * skK;
            gHairAcc = hf.a * (1.0 - skK);
            swBase = 0.0;
            sw = hairSkin;
          }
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
          // saturation is scaled, not offset: an offset gave near-grey texels (white parts, fold
          // shading, JPEG noise) the full target saturation on their random hue, a pixelated
          // rainbow over light areas. Raised saturation follows 1 - (1 - s)^k, so it stays <= 1.
          float k = th.y / max(ah.y, 0.1);
          float sat = clamp(k > 1.0 ? 1.0 - pow(1.0 - ph.y, k) : ph.y * k, 0.0, 1.0);
          float val = clamp(ph.z * th.z / max(ah.z, 0.05), 0.0, 1.0);
          // a texel's hue is only trusted where it has colour; near grey it takes the target hue
          float wh = smoothstep(0.12, 0.3, ph.y) * smoothstep(0.08, 0.2, ph.z);
          vec3 shifted = mix(hsv2rgb(vec3(th.x, sat, val)), hsv2rgb(vec3(fract(ph.x + th.x - ah.x + 1.0), sat, val)), wh);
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
            / max(mix(dot(avg, vec3(0.299, 0.587, 0.114)), dot(refT, vec3(0.299, 0.587, 0.114)), hairSkin), 0.05);
          // the texture is white (or grey) outside the strands, behind the alpha mask: at the
          // cut-out edge those texels leak in and turned into a white rim (Kaz's nape and
          // sideburns). Near the edge of the mask the strand is never brighter than the average,
          // and highlights are capped so a stray background texel is never pure white. Only
          // capped, not set to the average: the dark outline painted along each strand stays
          // dark (raised to the average, it drew a pale rim around every strand over the skin).
          #ifdef USE_ALPHAMAP
          rel = min(rel, mix(1.0, rel, smoothstep(0.6, 0.95, texture2D(alphaMap, vAlphaMapUv).g)));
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
          // this face's skin as shown (chosen tone applied the way the face takes it)
          vec3 skc = uFaceRef * mix(vec3(1.0), uSkinTarget / max(uSkinRef, vec3(1e-3)), uSkinAmt);
          float shade = dot(srgb, vec3(0.299, 0.587, 0.114)) / max(dot(refT, vec3(0.299, 0.587, 0.114)), 0.05);
          o = mix(o, pow(clamp(skc * clamp(shade, 0.5, 1.2), 0.0, 1.0), vec3(2.2)), hairSkin);
        }
        #endif
        // skin patches of the hair texture (the scalp under Rin's parting, Kooh) sit a few
        // millimetres in front of the face. The skin reference is measured on the hand texture
        // and their colour may not pass the skin test in full: a share of the hair tint and less
        // of the skin tone, a pink cap over the forehead with a hard lower edge. They are pushed
        // back in depth: the face wins wherever it lies right behind them, elsewhere they show.
        {
          // another character's hair sits further from this face (refitted): pushed back further
          float back = ${(HAIR_SKIN_BACK * (oskin ? 4 : 1)).toFixed(3)} * smoothstep(0.3, 0.6, max(swBase, hairSkin));
          vec4 cb = projectionMatrix * vec4(vHairView.xy, vHairView.z - back, 1.0);
          gl_FragDepth = back > 0.0 ? clamp(cb.z / cb.w * 0.5 + 0.5, 0.0, 1.0) : gl_FragCoord.z;
          gSkinN = smoothstep(0.3, 0.7, max(swBase, hairSkin));
        }` : ''}
        // hair / clothing tints leave the skin patches of their texture alone
        diffuseColor.rgb = mix(diffuseColor.rgb, o, ${match ? 'max(uTintAmt, uMatch.a)' : 'uTintAmt'} * ${skinTex ? '1.0' : key === 'hair' ? '(1.0 - swBase) * (1.0 - gHairAcc)' : '(1.0 - sw)'});
        ${tightsTex ? `
        #ifdef USE_MAP
        // tights texel T = skin S * (1 - a) + thread * a. The original skin S (same UV, the skin
        // texture) is known: only the skin share changes tone, T' = T + (S' - S) * (1 - a), so a
        // sheer black voile or the holes of a fishnet show the chosen skin, not the pale original.
        // Texels equal to S (off the legs, fishnet holes) are bare skin: a = 0.
        if (uTightsOn > 0.5 && uSkinAmt > 0.0) {
          vec3 S = pow(max(texture2D(uTightsSkin, vMapUv).rgb, 0.0), vec3(1.0 / 2.2));
          vec3 dT = abs(srgb - S);
          float aE = uTightsA * smoothstep(0.015, 0.05, max(dT.r, max(dT.g, dT.b)));
          // black thread (uTightsA < 0): the skin share is the texel's brightness over the skin's.
          // Exact for a fishnet also far away, where the mip levels mix holes and lines.
          vec3 lwT = vec3(0.299, 0.587, 0.114);
          if (uTightsA < 0.0) aE = 1.0 - clamp(dot(srgb, lwT) / max(dot(S, lwT), 0.02), 0.0, 1.0);
          vec3 rT = uSkinTarget / max(uSkinRef, vec3(1e-3));
          vec3 Tn = clamp(srgb + skinWeight(S, true) * S * (rT - 1.0) * (1.0 - aE), 0.0, 1.0);
          diffuseColor.rgb = mix(diffuseColor.rgb, pow(Tn, vec3(2.2)), uSkinAmt);
        } else
        #endif` : ''}
        if (uSkinAmt > 0.0) {
          vec3 preSkin = pow(max(diffuseColor.rgb, 0.0), vec3(1.0 / 2.2));
          vec3 st = clamp(srgb * uSkinTarget / max(uSkinRef, vec3(1e-3)), 0.0, 1.0);
          diffuseColor.rgb = mix(diffuseColor.rgb, pow(st, vec3(2.2)), ${key === 'hair' ? 'mix(sw, swBase, uTintAmt)' : 'sw'} * uSkinAmt);
          ${key !== 'hair' && !skinTex ? `
          #ifdef USE_MAP
          // edge of a skin patch (neckline): the texture fades the skin into the fabric over a few
          // texels and paints an outline; those texels fail the skin test and kept the pale
          // original skin, a light jagged line around the neck of a dark skin. Near plain skin the
          // change is worked out per texel (skinEdgeDelta) and filtered like the texture: done on
          // the filtered colour, the blends of skin, outline and fabric fit no test.
          {
            vec2 tsz = vec2(textureSize(map, 0));
            vec2 px = 3.0 / tsz;
            float bs = 0.0;
            for (int k = 0; k < 8; k++) {
              float an = float(k) * 0.7853982;
              bs = max(bs, skinWeight(pow(max(texture2D(map, vMapUv + vec2(cos(an), sin(an)) * px).rgb, 0.0), vec3(1.0 / 2.2)), false));
            }
            float gate = smoothstep(0.3, 0.6, max(bs, sw));
            if (gate > 0.0) {
              vec3 avgF = uTintBase.x >= 0.0 ? uTintBase : pow(max(textureLod(map, vec2(0.5), 12.0).rgb, 0.0), vec3(1.0 / 2.2));
              vec2 q = fract(vMapUv) * tsz - 0.5;
              ivec2 i0 = ivec2(floor(q));
              vec2 f = q - floor(q);
              ivec2 isz = ivec2(tsz);
              #define SKT(o) skinEdgeDelta(pow(max(texelFetch(map, (i0 + o + isz) % isz, 0).rgb, 0.0), vec3(1.0 / 2.2)), avgF)
              vec3 dl = mix(mix(SKT(ivec2(0, 0)), SKT(ivec2(1, 0)), f.x), mix(SKT(ivec2(0, 1)), SKT(ivec2(1, 1)), f.x), f.y);
              #undef SKT
              vec3 fix = clamp(preSkin + dl, 0.0, 1.0);
              diffuseColor.rgb = mix(diffuseColor.rgb, pow(fix, vec3(2.2)), gate * uSkinAmt);
            }
          }
          #endif` : ''}
        }${xfer ? `
        #ifdef USE_MAP
        // bare leg painted in the item's own texture, tights worn: tights texel T and skin S of
        // the skin atlas at the leg's UVs (uvT, -1 off the leg). T = S (1 - a) + thread * a (see
        // the tights block of skin textures); the skin share is the item's own skin, already in
        // the chosen tone with its painted shading.
        // the triangle lies on the leg (uvT): the loose skin test is enough. The strict one let
        // the painted highlights and shadows of the thigh fail, bare skin stripes between bands
        // of tights
        float swX = max(sw, skinWeightR(srgb, true, uSkinRef));
        if (uTightsOn > 0.5 && vUvT.x > -0.5 && swX > 0.0) {
          vec3 S = pow(max(texture2D(uTightsSkin, vUvT).rgb, 0.0), vec3(1.0 / 2.2));
          vec3 T = pow(max(texture2D(uTightsMap, vUvT).rgb, 0.0), vec3(1.0 / 2.2));
          vec3 dT = abs(T - S);
          float aE = uTightsA * smoothstep(0.015, 0.05, max(dT.r, max(dT.g, dT.b)));
          vec3 lwT = vec3(0.299, 0.587, 0.114);
          if (uTightsA < 0.0) aE = 1.0 - clamp(dot(T, lwT) / max(dot(S, lwT), 0.02), 0.0, 1.0);
          vec3 cur = pow(max(diffuseColor.rgb, 0.0), vec3(1.0 / 2.2));
          vec3 Tn = clamp(T - S * (1.0 - aE) + cur * (1.0 - aE), 0.0, 1.0);
          diffuseColor.rgb = mix(diffuseColor.rgb, pow(Tn, vec3(2.2)), swX);
        }
        #endif` : ''}${oskin ? `
        // another character's hair: its hairline skin (painted for its owner's face) takes this
        // face's skin, at the texel's brightness relative to the owner's skin. Kept as it was,
        // its tone ended in a visible line on the forehead.
        {
          float swO = max(swBase, hairSkin);
          if (swO > 0.0) {
            vec3 skw = uFaceRef * mix(vec3(1.0), uSkinTarget / max(uSkinRef, vec3(1e-3)), uSkinAmt);
            float shO = dot(srgb, vec3(0.299, 0.587, 0.114)) / max(dot(refT, vec3(0.299, 0.587, 0.114)), 0.05);
            diffuseColor.rgb = mix(diffuseColor.rgb, pow(clamp(skw * clamp(shO, 0.5, 1.15), 0.0, 1.0), vec3(2.2)), swO * uOwnerSkin.w);
          }
        }` : ''}${faceTex ? `
        // back of the skull (face model, behind the ears): painted in the hair colour under a
        // hairstyle that does not reach down to the nape (cut ponytails, other characters' hair)
        if (uScalpCol.w > 0.0) {
          float dz = (uScalp.x - dot(vBindPos, uScalpF)) / max(uScalp.x - uScalp.y, 1e-3); // 0 front .. 1 back
          // surfaces turned to the back (head frame), past the front of the ears
          float back = -dot(normalize(vBindNrm), uScalpF);
          float ws = smoothstep(-0.25, 0.05, back) * smoothstep(uScalpB.x, uScalpB.y, dz)
            * (1.0 - smoothstep(uScalpB.z * 0.9, uScalpB.z * 1.05, abs(vBindPos.x)))
          // the skull only: not the neck under it (the head bone sits at the jaw; the nape skin
          // below the hairline took the hair colour, a dark or tinted glow down the neck) nor the
          // back of the ears (the widest parts of the face model)
            * smoothstep(0.12, 0.3, (dot(vBindPos, uScalpU) - uScalp.z) / max(uScalp.w - uScalp.z, 1e-3))
            * (1.0 - smoothstep(uScalpB.z * 0.58, uScalpB.z * 0.7, abs(vBindPos.x)));
          // the inside of the face mask, seen through the open back of the skull (Kooh): the
          // face's own front would show from behind, eyes and all
          if (!gl_FrontFacing) ws = 1.0;
          if (ws > 0.0) {
            // the texture's own shading, lightly
            float shadeS = clamp(dot(srgb, vec3(0.299, 0.587, 0.114)) / max(dot(uSkinRef, vec3(0.299, 0.587, 0.114)), 0.05), 0.6, 1.1);
            vec3 hcS = pow(mix(uScalpCol.rgb, uScalpTint, uScalpTintAmt), vec3(1.0 / 2.2)); // hair colour as seen (sRGB)
            diffuseColor.rgb = mix(diffuseColor.rgb, pow(clamp(hcS * 0.78 * shadeS, 0.0, 1.0), vec3(2.2)), ws * uScalpCol.w);
          }
        }` : ''}${faceAcc ? '' : decalFrag(skinTex, skinTex, !!iris)}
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
    if (key === 'hair') sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_maps>',
      '#include <normal_fragment_maps>\n  normal = normalize(mix(normal, uHairSkinN, gSkinN * uHairSkinK));');
  };
  material.customProgramCacheKey = () => (iris ? 'tint-eye' : 'tint') + (skinTex ? '-skin' : '') + (nail ? '-nail' : '') + (key === 'hair' ? '-hair' : !skinTex ? '-cloth' : '') + (match ? '-match' : '') + (tightsTex ? '-tights' : '') + (!tightsTex && key !== 'hair' && material.userData.tightsXfer ? '-xfer' : '') + (faceTex ? '-face' : '') + (oskin ? '-oskin' : '') + (faceAcc ? '-facc' : '');
}

// match: { value: Vector4 } for the pieces of another hairstyle (combos), see addTint
function makeMaterial(texName, folder, match = null, oskin = null) {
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
  if (oskin) m.userData.ownerSkin = oskin;
  if (found && (match || tintKey(texName) === 'hair')) m.userData.hairFix = hairFixFor(found[0]);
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
// hidden = true: hidden pieces too (the base face under a face piece that replaces it)
function headVerts(entries, hidden = false) {
  const head = state.bones.get('Bip01_Head');
  if (!head) return [];
  state.root.updateMatrixWorld(true);
  const inv = head.matrixWorld.clone().invert();
  const v = new THREE.Vector3(), out = [];
  for (const e of entries) for (const m of e?.meshes || []) {
    if (!m.isSkinnedMesh || !m.visible && !hidden) continue;
    if (!m.visible) m.skeleton.update(); // not drawn: its bone matrices are not kept up to date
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
function headShell(entries, hidden = false) {
  const head = state.bones.get('Bip01_Head');
  state.root.updateMatrixWorld(true);
  const inv = head.matrixWorld.clone().invert();
  const v = new THREE.Vector3(), pos = [];
  for (const e of entries) for (const m of e?.meshes || []) {
    // skinned game pieces, and plain meshes on the head bone
    if (!m.visible && !hidden || !(m.isSkinnedMesh || m.userData.part)) continue;
    if (!m.visible && m.isSkinnedMesh) m.skeleton.update();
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
// slider drags fire many input events: the marks are placed once per frame
let marksQueued = false;
function queueMarks() {
  if (marksQueued) return;
  marksQueued = true;
  requestAnimationFrame(() => { marksQueued = false; updateMarks(); });
}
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
      // bind pose of the bone in geometry space, where the decals are placed (vBindPos). Not
      // bindMatrixInverse: in 'attached' mode three.js rebuilds it from matrixWorld each frame,
      // so the root lifted by the height slider (feet back on the ground) shifted every tattoo.
      // Nor the body's boneInverses (applyBody): the bind pose before the silhouette.
      const inv = (m.skeleton._inv0 || m.skeleton.boneInverses)[i];
      p = new THREE.Vector3().setFromMatrixPosition(inv.clone().invert().premultiply(m.bindMatrix.clone().invert()));
      break;
    }
    bindOf.set(name, p);
    return p;
  };
  const land = eyes ? faceLandmarks(eyes) : null;
  // no iris mask (realistic eyes): the eye line read on the face texture
  if (land?.eyesUp != null) eyes = { ...eyes, up: land.eyesUp };
  updateMarks.land = { eyes, land }; // console debugging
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
// the piece that carries the face texture: an item of the face slot only when it replaces the
// face (!FC: elf ears, earphones...). Glasses, masks or cheek stickers of that slot are drawn
// over the character's own face: read on them, the eyes and the mouth landed on the nose.
function faceEntry() {
  const own = state.base.fc, item = state.equipped.face;
  if (item && (!own || !own.meshes.some((m) => m.visible))) return item;
  return own || item;
}
// The accessories made here are placed on the face texture (mouth, brows) and the iris masks
// (eyes). Right after a change of character or face piece they may still be loading: read then,
// the mouth is only guessed and the piercings land off the lips. Wait for them (4 s at most:
// a missing file never loads).
function faceTexturesReady() {
  const pending = [];
  for (const m of faceEntry()?.meshes || []) for (const x of [].concat(m.material)) {
    for (const t of [x?.map, x?.userData?.irisTex]) if (t && !t.image?.width) pending.push(t);
  }
  if (!pending.length) return Promise.resolve();
  const t0 = performance.now();
  return new Promise((res) => {
    const tick = () => (pending.every((t) => t.image?.width) || performance.now() - t0 > 4000 ? res() : setTimeout(tick, 50));
    tick();
  });
}
// Makeup landmarks in bind space, read on the face texture (like piercingSpots): the top of the
// irises, and the mouth (the band of dark or red texels with the most of them, in the middle of the
// face under the eyes) with its half width. Cached per face texture set.
const landCache = new Map();
function faceLandmarks(eyes) {
  const e = faceEntry();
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
  const out = { irisTop, mouth: mouthBand(tx, eyes, cut, skinL), eyesUp };
  landCache.set(key, out);
  return out;
}
// the mouth: on the front of the face (the underside of the chin is left out), the row of texels
// darker than the rows just above and below it; scored by contrast and by width (a mouth is
// wider than the nose's dots). tx, eyes in one frame (faceTexels); s = eyes.side is the unit.
function mouthBand(tx, eyes, cut, skinL) {
  const s = eyes.side;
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
  return mouth;
}
// bind = true: in the bind-pose space of the model instead (side = |X|, up = Y, front = -Z), for marks.js
function eyeCenter(bind = false) {
  const e = faceEntry();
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
  const e = faceEntry();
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
// Default placement of the glasses, character by character, on top of the measured fit and
// under the user's own adjustment (state.adjust), in half face widths. Set against the game's
// own glasses (the "spin" glasses of every character) and by eye.
// line: height of the eyes between the top of the face (0) and the chin (1), for the faces
// whose irises cannot be found; y: up; z: forward; s: size; ear: [y, z] of the top of the
// ears from the eyes, where they are not found on the face model (Nell: her skull is as wide)
const GLASSES_FIT = {
  a_azer: { line: 0.29 },
  d_max: { y: 0.1 },
  j_nell: { ear: [0.15, -1.2] },
};
// returns { matrix: canonical frame -> head bone, params for extras.js }
function procFit(kind) {
  const h = heads[state.char.folder] || { top: -1.2, chin: 0.05, half: 0.75, front: 0.75 };
  let u = h.half;
  const face = headVerts([state.base.fc, state.equipped.face]);
  let origin; // [up, front] in head-bone units
  const params = {};
  if (kind === 'glasses') {
    const top = -h.top, chin = -h.chin;
    const fix = GLASSES_FIT[state.char.folder] || {};
    const eye = eyeCenter();
    // the irises as posed, else as measured on the base face (heads.json), else a usual height
    const eyeUp = eye ? eye.up : fix.line != null ? top + (chin - top) * fix.line : h.eye != null ? -h.eye : top + (chin - top) * EYE_LINE;
    const s = fix.s || 1, u0 = u;
    u *= s; // the glasses' own unit: everything below is measured in it
    params.eyeX = eye ? eye.side / u : null;
    // surface of the face around the eyes, and the face's width at that height
    let front = -Infinity, wide = 0;
    for (const [up, side, fr] of face) {
      if (Math.abs(up - eyeUp) > 0.14 * u0) continue;
      const sd = Math.abs(side);
      if (sd > 0.2 * u0 && sd < 0.65 * u0) front = Math.max(front, fr);
      wide = Math.max(wide, sd);
    }
    if (!isFinite(front)) front = h.front - 0.15 * u0;
    origin = [eyeUp + (fix.y || 0) * u0, front + (0.1 + (fix.z || 0)) * u0];
    params.headW = (wide || u0) / u;
    // where the temples rest: the top of the ears (the widest part of the face model), a
    // little inside their tips; kept near the eye line when the ears are not found cleanly
    const ev = earVerts();
    if (ev) {
      const maxS = Math.max(...ev.ear.map((q) => Math.abs(q[1])));
      // the wide part of the face model, kept to the depth of the ears' tips: on some faces
      // the side of the head further forward is as wide (Kooh)
      const tips = ev.ear.filter((q) => Math.abs(q[1]) > maxS * 0.93);
      const zc = tips.reduce((t, q) => t + q[2], 0) / tips.length;
      const flare = ev.ear.filter((q) => Math.abs(q[1]) > maxS * 0.86 && Math.abs(q[2] - zc) < 0.2 * u0);
      const fr = flare.reduce((t, q) => t + q[2], 0) / flare.length;
      params.ear = [
        0.9 * maxS / u,
        fix.ear ? fix.ear[0] : THREE.MathUtils.clamp((Math.max(...flare.map((q) => q[0])) - origin[0]) / u, -0.05, 0.25),
        fix.ear ? fix.ear[1] : THREE.MathUtils.clamp((fr - origin[1]) / u, -1.4, -0.7),
      ];
    }
    // the face seen from the front and from the sides (ray casts on its triangles): the glasses
    // come forward where a cheek or a brow is in the way, the temples go round the face
    const shell = headShell([state.base.fc, state.equipped.face]);
    const ray = new THREE.Raycaster();
    const cast = (from, dir) => { ray.set(from, dir); return ray.intersectObject(shell, false)[0]?.point; };
    const [oUp, oFr] = origin, back = new THREE.Vector3(0, 0, -1);
    params.face = (x, y) => { const q = cast(new THREE.Vector3(x * u, oUp + y * u, 50), back); return q ? (q.z - oFr) / u : -Infinity; };
    params.side = (y, z) => {
      let w = 0;
      for (const sx of [1, -1]) {
        const q = cast(new THREE.Vector3(sx * 50, oUp + y * u, oFr + z * u), new THREE.Vector3(-sx, 0, 0));
        if (q) w = Math.max(w, Math.abs(q.x));
      }
      return w / u;
    };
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
    // height of the hair right under a point (canonical x, z): the ears' base follows it
    params.height = (x, z) => (hitAt(x * u, zc + z * u) - topUp) / u;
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

Object.assign(window.__viewer, { procFit: (kind) => procFit(kind), fitHairUnderHat: () => fitHairUnderHat(), fitOverHood: () => fitOverHood(), earVerts: () => earVerts(), eyeCenter: () => eyeCenter() }); // console debugging

// Lowest point of the character's ears in head-bone space ({up, side, front}): the face model
// carries the ears, they are its widest part; the lobe is the bottom of that part.
// Ear vertices of the face model ([up, side, front] in head-bone space): its widest part, and
// the wide part at the back of the face mask (the flare alone misses the lower ear on some faces).
// top = height of the widest part (top of the ear).
function earVerts() {
  // the base face, also when a face piece hides it: that piece's headphones or elf ears are not the ears
  const pts = headVerts([state.base.fc], true);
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
  // the face on show: a face piece that replaces the base face (!FC: ears, headphones...) carries
  // its own copy of the face, the base one is hidden and rays would find nothing
  // the ears are read on the base face, hidden or not (see earVerts)
  const fc = faceEntry();
  const pts = headVerts([fc]);
  const maxS = Math.max(...headVerts([state.base.fc], true).map((q) => Math.abs(q[1])));
  // ears: the widest part of the face model
  const ev = earVerts();
  const ear = ev?.ear || [];
  const lobe = earLobe() || { up: -h.chin + 0.35 * u, side: maxS, front: h.front - u };
  const H0 = Math.max((ev ? ev.top : lobe.up + 0.6 * u) - lobe.up, 0.35 * u);
  // the ear seen from the side: rays cast inward at a given height, swept from back to front;
  // the ear is the run of hits around the widest one
  const shell = headShell([fc]), earShell = fc === state.base.fc ? shell : headShell([state.base.fc], true);
  const ray = new THREE.Raycaster();
  const sideAt = (y, z) => {
    ray.set(V(50, y, z), V(-1, 0, 0));
    const r = ray.intersectObject(earShell, false)[0];
    return r ? r.point.x : -Infinity;
  };
  const fr = (ear.length ? ear : pts).map((q) => q[2]);
  const z0 = Math.min(...fr) - 0.1 * u, z1 = Math.max(...fr) + 0.1 * u;
  let H = H0;
  // how far the ear stands out of the head at a height (f of H)
  const standOut = (f) => {
    const y = lobe.up + f * H0, ss = [];
    for (let k = 0; k < 24; k++) ss.push(sideAt(y, z0 + (k / 23) * (z1 - z0)));
    const fin = ss.filter(isFinite);
    return fin.length ? Math.max(...fin) - Math.min(...fin) : 0;
  };
  // the ear's top: the flare's top may be the head's widest part over a small ear (Nell);
  // keep the height where the ear still stands out a third as far as at its middle
  {
    const mid = standOut(0.45);
    let top = 1;
    for (let f = 0.6; f <= 1.001; f += 0.05) if (standOut(f) < Math.max(0.05 * u, mid / 3)) { top = f - 0.05; break; }
    H = Math.max(H0 * top, 0.35 * u);
  }
  const band = (f) => {
    const y = lobe.up + f * H, K = 48;
    const zs = Array.from({ length: K }, (_, k) => z0 + (k / (K - 1)) * (z1 - z0));
    const ss = zs.map((z) => sideAt(y, z));
    let m = 0;
    ss.forEach((v, k) => { if (v > ss[m]) m = k; });
    if (!isFinite(ss[m])) return { y, s: lobe.side, f0: lobe.front - 0.15 * u, f1: lobe.front + 0.15 * u, at: () => lobe.side };
    // the ear: the run of hits standing out less than `drop` below the widest one. An ear tilted
    // away from the head is wide at the back only, so drop reaches toward the cheek; it stays
    // under half of how far the ear stands out, else an ear flat on the head runs onto the cheek.
    const low = Math.min(...ss.filter(isFinite));
    const drop = Math.min(0.2 * u, Math.max(0.06 * u, 0.45 * (ss[m] - low)));
    let a = m, b = m;
    while (a > 0 && ss[a - 1] > ss[m] - drop) a--;
    while (b < K - 1 && ss[b + 1] > ss[m] - drop) b++;
    const f0 = zs[a], f1 = zs[b];
    return { y, s: ss[m], f0, f1, at: (z) => { const v = sideAt(y, z); return isFinite(v) && v > ss[m] - 0.35 * u ? v : ss[m]; } };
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
  // the makeup's reading first (contrast with the rows around it: a beard or a chin shadow below
  // does not win over the lips), then the darkest band, then a guess between nose and chin
  let mouth = nose.up + 0.42 * (chin - nose.up);
  const mb = eye.side ? mouthBand(tx, { up: eye.up, side: eye.side }, (eye.front ?? nose.front) - (eye.front != null ? 0.45 : 1.3) * eye.side, skinL) : null;
  if (mb && mb.up < nose.up - 0.08 * u && mb.up > chin + 0.1 * u) mouth = mb.up;
  else {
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
  // medusa: halfway between the septum and the mouth, clear of the septum's ring; monroe: above
  // the corner of the upper lip. Both stay under the nose on the small faces (nose close to mouth).
  const gap = nose.up - mouth;
  face('medusa', 0, mouth + Math.max(0.05 * u, 0.5 * (gap - 0.085 * u)));
  face('monroe', 0.13 * u, mouth + Math.min(0.09 * u, 0.55 * gap));
  // lip: through the lower lip; a ring goes round the lip's edge, its top above the mouth line
  face('lip', 0.1 * u, mouth - 0.05 * u, null, { lift: 0.06 });
  face('labret', 0, mouth - 0.13 * u);
  face('dimple', 0.42 * u, mouth + 0.02 * u);
  // jewel size: u (half the face width) times the size of the feature it sits on, against the
  // middle of the 14 characters (ear height 0.6 u, nose tip to mouth 0.26 u, eye from the middle
  // 0.42 u); square root, so a big ear or a tiny nose changes the jewels less than the feature
  const zk = (r) => Math.min(1.3, Math.max(0.72, Math.sqrt(r)));
  const kEar = zk(H / u / 0.6), kNose = zk(gap / u / 0.26), kEye = zk(eye.side / u / 0.42);
  for (const [id, s] of Object.entries(out)) {
    s.k = ['eyebrow', 'bridge'].includes(id) ? kEye : ['nostril', 'septum', 'medusa', 'monroe', 'lip', 'labret', 'dimple'].includes(id) ? kNose : kEar;
    // the industrial's bar spans the ear: its length stays the measured one
    if (id === 'industrial') s.len /= s.k;
  }
  shell.geometry.dispose();
  if (earShell !== shell) earShell.geometry.dispose();
  piercingSpots.last = { eye, nose, mouth, chin, brow, u, lobe, H, kEar, kNose, kEye };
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
    for (const sx of sides) places.push({ bone: head, params: { jewel, len: spot.len, ring: spot.ring, lift: spot.lift }, matrix: spotMatrix(spot, sx, centre, u) });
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
  const s = u * (spot.k || 1); // the jewel's own scale (piercingSpots: size of the feature)
  const m = new THREE.Matrix4().makeBasis(x.multiplyScalar(s), y.multiplyScalar(s), z.clone().multiplyScalar(s)).setPosition(p);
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

// the ears' adjustment for extras.js; one ear only: its side in the canonical frame (as the piercings)
function earAdj(slot) {
  const a = state.adjust[slot] || {};
  return a.only ? { ...a, onlySign: a.only === 'L' ? leftSign() : -leftSign() } : a;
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
    const { group, meshes: ms } = buildProc(item.proc, item.proc.kind === 'ears' ? { ...params, adj: earAdj(slot) } : params, procMaterial);
    const anchor = new THREE.Group();
    anchor.matrixAutoUpdate = false;
    anchor.matrix.copy(matrix);
    // measured on the arm as the silhouette shapes it now: keep that shape's D undone,
    // so followBody can apply the next one without measuring again
    anchor.userData.fit = { base: matrix.clone(), bone: bone.name, D0inv: boneD(bone.name).invert() };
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
  // ears: the first three move the pair as it is; the others (6th field true) rebuild the
  // ears, since their base is fitted to the hair (extras.js buildEars reads fit.adj)
  ears: [
    ['y', 'Hauteur', -0.6, 0.6, 0], ['z', 'Avant / arrière', -0.5, 0.5, 0], ['s', 'Taille', 0.6, 1.6, 1],
    ['ex', 'Écart', -0.35, 0.35, 0, true], ['ed', 'Enfoncement', -0.1, 0.25, 0, true],
    ['et', 'Inclinaison', -0.6, 0.6, 0, true], ['ep', 'Bascule', -0.6, 0.6, 0, true], ['ey', 'Orientation', -0.8, 0.8, 0, true],
    ['el', 'Longueur', 0.6, 1.6, 1, true], ['ew', 'Largeur', 0.6, 1.6, 1, true],
    ['ef', 'Pli du bout', -1.2, 1.6, 0, true], ['ec', 'Creux', 0, 2, 1, true],
  ],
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
  let n = 0;
  for (const slot of PROC_SLOTS) {
    const e = state.equipped[slot];
    if (e) { await equip(slot, e.item, false, true); n++; }
  }
  // one body and visibility update for all the refitted pieces
  if (n) { if (!body.bust) updateBody(); refreshVisibility(); }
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
  // A few exports carry a second, parentless copy of a helper bone (L_Fix_Bone01 at the scene
  // root next to the one under the forearm) and skin the sleeves to that copy. GLTFLoader
  // renames it L_Fix_Bone01_1: left as is it would sit still at the bind pose (sleeves stuck
  // straight out). Its bind matrix is the same, so it stands for the bone of that name.
  const nameOf = (b) => {
    if (b.parent?.isBone || !/_\d+$/.test(b.name) || state.bones.has(b.name) || ownerBones?.has(b.name)) return b.name;
    const base = b.name.replace(/_\d+$/, '');
    return state.bones.has(base) || ownerBones?.has(base) ? base : b.name;
  };
  const mapBone = (b) => {
    if (!b || !b.isBone && !b.isObject3D) return state.root;
    if (extra.has(b)) return extra.get(b);
    const name = nameOf(b);
    const own = state.bones.get(name);
    if (own && (!cross || SHARED_BONE.test(name))) return own;
    const copy = new THREE.Bone();
    copy.name = cross ? name + '@' + item._owner : name;
    extra.set(b, copy);
    const ob = ownerBones?.get(name);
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
      const name = swap[orig.toLowerCase()] || orig;
      const os = cross ? ownerSkin(item._owner) : null; // used by hair textures only
      const mat = makeMaterial(name, item.folder, item.combo ? hairMatch : null, os ? { value: os } : null);
      // the tights item: its texture repaints the skin texture `orig`
      if (/^clo_tights_/i.test(name)) {
        const skin = findTexture(orig, item.folder);
        if (skin) setTightsSkin(mat, name, loadTexture(skin[0]));
      }
      return mat;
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
function ownerClipsOf(owner) {
  if (!ownerClips.has(owner)) {
    const oc = manifest.characters.find((c) => c.folder === owner);
    const p = oc?.animations ? loadGLB(oc.animations).then((g) => new Map(g.animations.map((c) => [c.name, c]))) : Promise.resolve(new Map());
    ownerClips.set(owner, p);
    p.then((m) => { if (ownerClips.get(owner) === p) ownerClips.set(owner, m); });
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
    // procedural pieces own their geometry (rebuilt on each refit); GLB geometry stays cached
    if ((entry.item?.proc || m.userData.hatGeo || m.userData.hoodGeo) && !m.userData.bustGeo) m.geometry.dispose();
    m.skeleton?.dispose(); // bone texture of the per-piece skeleton
    disposeBody(m);
  });
}

// ---------- hair under the hat ----------
// A hat made for the default hair (or worn over another hairstyle) lets the bigger hair pass
// through it. Seen from the middle of the skull, in the space of the head bone, the hat's
// innermost surface along each direction is its shell H; the hair is pressed under it:
// along each direction, what lies between 0.75 H and the hair's outermost point R is squeezed
// between 0.75 H and H minus a margin (the layers of the hair keep their order, nothing that
// was already inside moves). The shell is ray cast on a grid of directions; directions the hat
// does not cover (under the brim, an open top) leave the hair as it is, with a soft edge, and
// so does hair far outside the shell (a long strand hanging past a brim).
// On the character, positions are worked out at the current pose and written into the mesh's
// own geometry (the bust, body.js, starts from them); the thumbnails do the same in bind pose.
const HG = { NL: 40, NA: 96, LAT: Math.PI * 0.82 };
const _hatM = new THREE.Matrix4(), _hatM2 = new THREE.Matrix4(), _hatV = new THREE.Vector3();
// middle of the skull (head space: -X up, Y side, +Z front) and the skull height, from heads.json
function skullCentre(hd) {
  const Hs = hd.chin - hd.skull.crown;
  return { Hs, c: new THREE.Vector3(hd.skull.crown + 0.45 * Hs, 0, (hd.skull.back + hd.front) / 2 - 0.1 * Hs) };
}
// per vertex: geometry space -> head space, at the current pose (skinning + bind matrices)
function headMatrices(mesh, headInv) {
  const g = mesh.geometry, n = g.attributes.position.count;
  const si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
  const sk = mesh.skeleton;
  sk.update();
  const bm = sk.boneMatrices; // bone.matrixWorld * boneInverse, per bone
  const pre = new THREE.Matrix4().multiplyMatrices(headInv, mesh.matrixWorld).multiply(mesh.bindMatrixInverse);
  const out = new Float32Array(n * 16);
  const e = _hatM.elements;
  for (let v = 0; v < n; v++) {
    e.fill(0);
    for (let k = 0; k < 4; k++) {
      const w = sw.getComponent(v, k);
      if (!w) continue;
      const b = si.getComponent(v, k) * 16;
      for (let i = 0; i < 16; i++) e[i] += w * bm[b + i];
    }
    _hatM2.multiplyMatrices(pre, _hatM).multiply(mesh.bindMatrix);
    out.set(_hatM2.elements, v * 16);
  }
  return out;
}
// head-space points relative to c: one matrix per vertex (M, 16 floats each) or one for all
function headPoints(pos, M, c) {
  const n = pos.count, P = new Float32Array(n * 3);
  if (M.isMatrix4) _hatM.copy(M);
  for (let v = 0; v < n; v++) {
    _hatV.fromBufferAttribute(pos, v).applyMatrix4(M.isMatrix4 ? _hatM : _hatM.fromArray(M, v * 16)).sub(c);
    P[v * 3] = _hatV.x; P[v * 3 + 1] = _hatV.y; P[v * 3 + 2] = _hatV.z;
  }
  return P;
}
// triangles of a mesh drawn with the hat's own materials: not the hair it may still carry,
// nor what is not drawn. hairMat(material) tells hair materials apart.
function shellTris(geometry, materials, hairMat) {
  const idx = geometry.index, n = geometry.attributes.position.count;
  const mats = [].concat(materials);
  const groups = geometry.groups.length ? geometry.groups : [{ start: 0, count: idx ? idx.count : n, materialIndex: 0 }];
  const out = [];
  for (const gr of groups) {
    const mat = mats[gr.materialIndex] || mats[0];
    if (!mat || mat.visible === false || hairMat(mat)) continue;
    for (let t = gr.start; t + 2 < gr.start + gr.count; t++) out.push(idx ? idx.getX(t) : t);
  }
  return out;
}
const latOf = (x, r) => Math.acos(Math.max(-1, Math.min(1, -x / r)));
// innermost hat surface per direction: shells = [{ P (relative to the centre), tris }]
function hatShell(shells) {
  const { NL, NA, LAT } = HG;
  const H = new Float32Array(NL * NA).fill(Infinity);
  const D = [];
  for (let l = 0; l < NL; l++) for (let a = 0; a < NA; a++) {
    const t = (l + 0.5) / NL * LAT, f = (a + 0.5) / NA * 2 * Math.PI - Math.PI;
    D.push([-Math.cos(t), Math.sin(t) * Math.sin(f), Math.sin(t) * Math.cos(f)]);
  }
  const ll = [[0, 0], [0, 0], [0, 0]];
  for (const { P, tris } of shells) {
    for (let t = 0; t + 2 < tris.length; t += 3) {
      const i0 = tris[t] * 3, i1 = tris[t + 1] * 3, i2 = tris[t + 2] * 3;
      const A = [P[i0], P[i0 + 1], P[i0 + 2]], B = [P[i1], P[i1 + 1], P[i1 + 2]], C = [P[i2], P[i2 + 1], P[i2 + 2]];
      [A, B, C].forEach((q, k) => { const r = Math.hypot(q[0], q[1], q[2]) || 1; ll[k][0] = latOf(q[0], r); ll[k][1] = Math.atan2(q[1], q[2]); });
      let l0 = Math.min(ll[0][0], ll[1][0], ll[2][0]);
      const l1 = Math.max(ll[0][0], ll[1][0], ll[2][0]);
      let a0 = Math.min(ll[0][1], ll[1][1], ll[2][1]), a1 = Math.max(ll[0][1], ll[1][1], ll[2][1]);
      if (a1 - a0 > Math.PI || l0 < 2 * LAT / NL) { a0 = -Math.PI; a1 = Math.PI; } // across the seam, or round the top
      if (l0 < 2 * LAT / NL) l0 = 0;
      const L0 = Math.max(0, Math.floor(l0 / LAT * NL - 1)), L1 = Math.min(NL - 1, Math.ceil(l1 / LAT * NL));
      const Q0 = Math.max(0, Math.floor((a0 + Math.PI) / (2 * Math.PI) * NA - 1)), Q1 = Math.min(NA - 1, Math.ceil((a1 + Math.PI) / (2 * Math.PI) * NA));
      // Möller–Trumbore from the centre along each direction of the box
      const e1 = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], e2 = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
      for (let l = L0; l <= L1; l++) for (let a = Q0; a <= Q1; a++) {
        const d = D[l * NA + a];
        const px = d[1] * e2[2] - d[2] * e2[1], py = d[2] * e2[0] - d[0] * e2[2], pz = d[0] * e2[1] - d[1] * e2[0];
        const det = e1[0] * px + e1[1] * py + e1[2] * pz;
        if (Math.abs(det) < 1e-12) continue;
        const inv = 1 / det, tx = -A[0], ty = -A[1], tz = -A[2];
        const u = (tx * px + ty * py + tz * pz) * inv;
        if (u < 0 || u > 1) continue;
        const qx = ty * e1[2] - tz * e1[1], qy = tz * e1[0] - tx * e1[2], qz = tx * e1[1] - ty * e1[0];
        const w = (d[0] * qx + d[1] * qy + d[2] * qz) * inv;
        if (w < 0 || u + w > 1) continue;
        const dist = (e2[0] * qx + e2[1] * qy + e2[2] * qz) * inv;
        if (dist > 0 && dist < H[l * NA + a]) H[l * NA + a] = dist;
      }
    }
  }
  return H;
}
// grid value at a direction (bilinear over the finite cells; out[1] = share of the four that are)
function gridAt(G, lat, lon, out) {
  const { NL, NA, LAT } = HG;
  const fl = lat / LAT * NL - 0.5, fa = (lon + Math.PI) / (2 * Math.PI) * NA - 0.5;
  const l0 = Math.floor(fl), a0 = Math.floor(fa), tl = fl - l0, ta = fa - a0;
  let s = 0, ws = 0;
  for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
    const l = Math.min(NL - 1, Math.max(0, l0 + i)), a = ((a0 + j) % NA + NA) % NA;
    const w = (i ? tl : 1 - tl) * (j ? ta : 1 - ta);
    const v = lat > LAT ? Infinity : G[l * NA + a];
    if (Number.isFinite(v)) { s += w * v; ws += w; }
  }
  out[0] = ws ? s / ws : Infinity; out[1] = ws;
  return out;
}
// the hair pressed under the shell H: for each hair point set (relative to the centre), the
// factor its distance to the centre is multiplied by (null: nothing moves)
function squeezeHair(H, sets, Hs) {
  const { NL, NA, LAT } = HG;
  // reach: hair farther out than this past the shell is not under the hat (a strand hanging
  // beside a brim). Over the top of the head there is no such limit: an ahoge or a bow on top
  // goes under the hat whole.
  const margin = 0.012 * Hs, inner = 0.75;
  const reachAt = (lat) => 0.35 * Hs / Math.max(1e-4, THREE.MathUtils.smoothstep(lat, 1.3, 1.85));
  const hv = [0, 0], rv = [0, 0];
  // outermost hair under the hat, per cell, then around each cell (a strand between two cells
  // is pressed like its neighbours)
  const R = new Float32Array(NL * NA);
  for (const P of sets) for (let v = 0; v < P.length; v += 3) {
    const x = P[v], y = P[v + 1], z = P[v + 2], r = Math.hypot(x, y, z) || 1;
    const lat = latOf(x, r);
    if (lat >= LAT) continue;
    if (gridAt(H, lat, Math.atan2(y, z), hv)[1] && r > hv[0] + reachAt(lat)) continue;
    const l = Math.min(NL - 1, Math.floor(lat / LAT * NL)), a = Math.min(NA - 1, Math.floor((Math.atan2(y, z) + Math.PI) / (2 * Math.PI) * NA));
    if (r > R[l * NA + a]) R[l * NA + a] = r;
  }
  const Rm = new Float32Array(NL * NA);
  for (let l = 0; l < NL; l++) for (let a = 0; a < NA; a++) {
    let mx = 0;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const k = l + i;
      if (k >= 0 && k < NL) mx = Math.max(mx, R[k * NA + ((a + j) % NA + NA) % NA]);
    }
    Rm[l * NA + a] = mx;
  }
  return sets.map((P) => {
    let S = null;
    for (let v = 0; v < P.length / 3; v++) {
      const x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2], r = Math.hypot(x, y, z);
      if (!r) continue;
      const lat = latOf(x, r), lon = Math.atan2(y, z);
      gridAt(H, lat, lon, hv);
      if (!hv[1]) continue;
      const lim = hv[0] - margin, a = inner * hv[0], reach = reachAt(lat);
      if (r <= a || r >= hv[0] + reach) continue;
      gridAt(Rm, lat, lon, rv);
      const top = Math.max(Math.min(rv[0], hv[0] + reach), r);
      if (top <= lim) continue;
      let r2 = a + (r - a) * Math.max(0, lim - a) / (top - a);
      const far = THREE.MathUtils.smoothstep(r, hv[0] + 0.5 * reach, hv[0] + reach);
      r2 = r + hv[1] * (1 - far) * (r2 - r); // soft edges where the hat stops and far out
      if (Math.abs(r2 - r) < 1e-6) continue;
      (S ||= new Float32Array(P.length / 3).fill(1))[v] = r2 / r;
    }
    return S;
  });
}
function fitHairUnderHat() {
  if (!state) return;
  const hairMeshes = [];
  for (const code of ['ha', 'hb']) for (const m of state.base[code]?.meshes || []) if (m.visible) hairMeshes.push(m);
  for (const m of state.equipped.hair?.meshes || []) hairMeshes.push(m);
  // a hat that hides the hair brings its own: nothing to press (a wig, a hat made with its hair)
  const hat = state.equipped.hat;
  const shell = hat && !hat.item.hides?.includes('ha') ? hat.meshes.filter((m) => m.visible) : [];
  const head = state.bones.get('Bip01_Head');
  const hd = heads[state.char.folder];
  const all = new Set([...hairMeshes, ...Object.values(state.equipped).flatMap((e) => e.meshes), ...Object.values(state.base).flatMap((e) => e.meshes)]);
  // back to the hair as made
  for (const m of all) {
    const hg = m.userData.hatGeo;
    if (!hg?.moved) continue;
    m.geometry.attributes.position.array.set(hg.pos0);
    if (m.userData.bustGeo) { m.userData.bustGeo.pos0.set(hg.pos0); m.userData.bustGeo.moved = true; }
    m.geometry.attributes.position.needsUpdate = true;
    hg.moved = false;
  }
  if (!shell.length || !head || !hd?.skull || !hairMeshes.length) return;
  // the hair's own geometry, as made (the bust is put back on top of it by updateBody)
  for (const m of hairMeshes) if (m.userData.bustGeo?.moved) m.geometry.attributes.position.array.set(m.userData.bustGeo.pos0);
  state.root.updateMatrixWorld(true);
  const headInv = head.matrixWorld.clone().invert();
  const { Hs, c } = skullCentre(hd);
  const H = hatShell(shell.map((m) => ({
    P: headPoints(m.geometry.attributes.position, headMatrices(m, headInv), c),
    tris: shellTris(m.geometry, m.material, (x) => x.userData.tintKey === 'hair'),
  })));
  if (!H.some(Number.isFinite)) return;
  const recs = hairMeshes.map((m) => {
    const M = headMatrices(m, headInv);
    return { m, M, P: headPoints(m.geometry.attributes.position, M, c) };
  });
  const S = squeezeHair(H, recs.map((r) => r.P), Hs);
  const inv = new THREE.Matrix4(), p = new THREE.Vector3();
  let moved = 0;
  recs.forEach(({ m, M, P }, k) => {
    const s = S[k];
    if (!s) return;
    // own copy of the geometry (the source is shared with the glb cache and the thumbnails)
    if (!m.userData.hatGeo) {
      if (!m.userData.bustGeo) m.geometry = m.geometry.clone();
      m.userData.hatGeo = { pos0: m.geometry.attributes.position.array.slice(), moved: false };
    }
    const out = m.geometry.attributes.position.array;
    for (let v = 0; v < s.length; v++) {
      if (s[v] === 1) continue;
      // back from head space to the geometry's: the inverse of this vertex's matrix
      p.set(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]).multiplyScalar(s[v]).add(c).applyMatrix4(inv.fromArray(M, v * 16).invert());
      out[v * 3] = p.x; out[v * 3 + 1] = p.y; out[v * 3 + 2] = p.z;
      moved++;
    }
    m.userData.hatGeo.moved = true;
    if (m.userData.bustGeo) { m.userData.bustGeo.pos0.set(out); m.userData.bustGeo.moved = true; }
    m.geometry.attributes.position.needsUpdate = true;
    m.geometry.computeBoundingSphere();
  });
  return moved;
}

// Head accessories over a hood: headphones, earmuffs, hats, animal ears worn with a hoodie sit on
// the head, inside the hood, which covers them. Each connected piece of them is moved outward
// (along the direction from the skull centre, by one distance per piece) until it clears the
// hood: a cup moves out whole, a headband grows round the hood. Skin and hair are left alone
// (a face piece "!FC" carries its own copy of the face).
const HOOD_SLOTS = ['hat', 'face', 'face_acc', 'ears'];
function fitOverHood() {
  if (!state) return;
  const pieces = HOOD_SLOTS.flatMap((s) => state.equipped[s]?.meshes || [])
    .filter((m) => m.isSkinnedMesh && ![].concat(m.material).some((x) => x.userData.tintKey === 'skin' || x.userData.tintKey === 'hair'));
  // back to the pieces as made
  for (const m of HOOD_SLOTS.flatMap((s) => state.equipped[s]?.meshes || [])) {
    const hg = m.userData.hoodGeo;
    if (!hg?.moved) continue;
    m.geometry.attributes.position.array.set(hg.pos0);
    m.geometry.attributes.position.needsUpdate = true;
    m.geometry.computeBoundingSphere();
    hg.moved = false;
  }
  const top = state.equipped.top;
  const head = state.bones.get('Bip01_Head');
  const hd = heads[state.char.folder];
  if (!top || !pieces.length || !head || !hd?.skull) return;
  const shell = top.meshes.filter((m) => m.visible && m.isSkinnedMesh
    && ![].concat(m.material).some((x) => x.userData.tintKey === 'skin' || x.userData.tintKey === 'hair'));
  if (!shell.length) return;
  state.root.updateMatrixWorld(true);
  const headInv = head.matrixWorld.clone().invert();
  const { Hs, c } = skullCentre(hd);
  const H = hatShell(shell.map((m) => ({
    P: headPoints(m.geometry.attributes.position, headMatrices(m, headInv), c),
    tris: shellTris(m.geometry, m.material, () => false),
  })));
  // a hood: the top covers the crown (a collar or a scarf does not)
  const { NA } = HG;
  let crown = 0;
  for (let k = 0; k < 3 * NA; k++) if (Number.isFinite(H[k])) crown++;
  if (crown < 1.5 * NA) return;
  const margin = 0.025 * Hs, hv = [0, 0];
  const inv = new THREE.Matrix4(), p = new THREE.Vector3();
  for (const m of pieces) {
    const g = m.geometry, idx = g.index;
    if (!idx) continue;
    const M = headMatrices(m, headInv);
    const P = headPoints(g.attributes.position, M, c);
    // connected pieces of this mesh (vertices welded by position: UV seams do not split a cup)
    const n = g.attributes.position.count, root = new Int32Array(n).map((_, i) => i);
    const find = (i) => { while (root[i] !== i) i = root[i] = root[root[i]]; return i; };
    const same = new Map();
    const pos = g.attributes.position.array;
    for (let v = 0; v < n; v++) {
      const k = `${pos[v * 3].toFixed(4)},${pos[v * 3 + 1].toFixed(4)},${pos[v * 3 + 2].toFixed(4)}`;
      if (same.has(k)) root[find(v)] = find(same.get(k)); else same.set(k, v);
    }
    const used = new Uint8Array(n);
    for (let t = 0; t < idx.count; t += 3) {
      const a = idx.getX(t), b = idx.getX(t + 1), d = idx.getX(t + 2);
      used[a] = used[b] = used[d] = 1;
      root[find(b)] = find(a); root[find(d)] = find(a);
    }
    // per piece: how far its deepest point is under the hood
    const need = new Map();
    for (let v = 0; v < n; v++) {
      if (!used[v]) continue;
      const x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2], r = Math.hypot(x, y, z);
      if (!r) continue;
      const lat = latOf(x, r);
      if (lat >= HG.LAT) continue;
      gridAt(H, lat, Math.atan2(y, z), hv);
      if (hv[1] < 0.5 || r < 0.5 * hv[0]) continue; // no hood there, or deep inside the head
      const d = hv[0] + margin - r;
      if (d > 0) { const k = find(v); need.set(k, Math.max(need.get(k) || 0, d)); }
    }
    if (!need.size) continue;
    if (!m.userData.hoodGeo) {
      m.geometry = g.clone(); // own copy: the attributes are shared with the face and the caches
      m.userData.hoodGeo = { pos0: m.geometry.attributes.position.array.slice(), moved: false };
    }
    const out = m.geometry.attributes.position.array;
    for (let v = 0; v < n; v++) {
      const d = need.get(find(v));
      if (!d) continue;
      const x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2], r = Math.hypot(x, y, z) || 1;
      const s = Math.min(d, 0.35 * Hs) / r + 1;
      p.set(x * s, y * s, z * s).add(c).applyMatrix4(inv.fromArray(M, v * 16).invert());
      out[v * 3] = p.x; out[v * 3 + 1] = p.y; out[v * 3 + 2] = p.z;
    }
    m.userData.hoodGeo.moved = true;
    m.geometry.attributes.position.needsUpdate = true;
    m.geometry.computeBoundingSphere();
  }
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
  // a bottom worn under a top that covers the hips (!PV: sweater dresses, dresses, sailor
  // uniforms): the top's hem went through the skirt. As in the game, where such a top takes the
  // bottom's place, the bottom steps aside while that top is worn (kept equipped).
  const bottom = state.equipped.bottom, top = state.equipped.top;
  const under = !!(bottom && top && top.item.hides?.includes('pv'));
  if (bottom) {
    bottom.meshes?.forEach((m) => { m.visible = !under; });
    bottom.hiddenBy = under ? itemName(top.item) : null;
  }
  for (const [slot, e] of Object.entries(state.equipped)) {
    if (slot === 'bottom' && under) continue;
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
  // a hairstyle worn under an item that hides the hair (wig hats, helmets, masks with their own
  // hair): two heads of hair showed at once. The hairstyle steps aside while that item is worn.
  const hairItem = state.equipped.hair;
  if (hairItem && !hairItem.item.proc) {
    const over = Object.entries(state.equipped).find(([s, e]) => s !== 'hair' && e.item.hides?.includes('ha') && !bareHairHider(e));
    hairItem.meshes.forEach((m) => { m.visible = !over; });
    hairItem.hiddenBy = over ? itemName(over[1].item) : null;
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
  updateScalp();
  buildColors();
  fitHairUnderHat();
  fitOverHood();
  // the chest follows the outside of what is visible
  if (body.bust) updateBody();
}

// Tights (data/clothes, slot "tights"): shoes and bottoms often carry a piece of bare leg
// painted with the skin texture. While tights are worn, those skin materials take the tights
// texture (the same skin atlas, repainted only on the legs), so the legs stay covered.
// The face model goes round to the back of the skull, painted as skin. The game's hairstyles
// cover it, but a cut ponytail (data/hair variants), a hairstyle of another character or a
// combo can leave a bare patch over the nape. While a hairstyle is worn, the back of the skull
// takes the hair colour (a little darker, like the shade under the hair).
const scalpBox = new WeakMap();
function updateScalp(tries = 20) {
  const U = scalpUniforms;
  const fc = state.base.fc;
  const hair = state.equipped.hair;
  const on = !!(fc && hair && !hair.item.proc && fc.meshes.some((m) => m.visible) && hair.meshes.some((m) => m.visible));
  U.uScalpCol.value.w = on ? 1 : 0;
  if (!on) return;
  const m0 = fc.meshes[0];
  if (!scalpBox.has(m0.geometry)) {
    // front of the head in the mesh's bind space: the head bone's +Z (see tools/hair_variants.py)
    const sk = m0.skeleton, i = sk?.bones.findIndex((b) => b.name === 'Bip01_Head') ?? -1;
    const f = new THREE.Vector3(0, 0, -1);
    // up: the head bone's -X; origin: the head bone (at the jaw)
    const u = new THREE.Vector3(0, 1, 0);
    let u0 = -Infinity;
    if (i >= 0) {
      const hm = m0.bindMatrix.clone().invert().multiply(sk.boneInverses[i].clone().invert());
      f.set(0, 0, 1).transformDirection(hm);
      u.set(-1, 0, 0).transformDirection(hm);
      u0 = new THREE.Vector3().applyMatrix4(hm).dot(u);
    }
    let lo = Infinity, hi = -Infinity, half = 0, top = -Infinity, bot = Infinity;
    const p = new THREE.Vector3();
    for (const m of fc.meshes) {
      const pa = m.geometry.attributes.position;
      for (let k = 0; k < pa.count; k++) {
        p.fromBufferAttribute(pa, k);
        const d = p.dot(f);
        lo = Math.min(lo, d); hi = Math.max(hi, d); half = Math.max(half, Math.abs(p.x));
        top = Math.max(top, p.dot(u)); bot = Math.min(bot, p.dot(u));
      }
    }
    // no head bone: the band starts from the bottom of the face model
    if (!isFinite(u0)) u0 = bot;
    scalpBox.set(m0.geometry, { f, lo, hi, half, u, u0, top });
  }
  const b = scalpBox.get(m0.geometry);
  U.uScalpF.value.copy(b.f);
  U.uScalpU.value.copy(b.u);
  U.uScalp.value.set(b.hi, b.lo, b.u0, b.top);
  U.uScalpB.value.set(0.25, 0.35, b.half, 0);
  const c = dominantColor('hair');
  if (c) {
    const lin = new THREE.Color(colorHex(c));
    U.uScalpCol.value.set(lin.r, lin.g, lin.b, 1);
  } else {
    // the hair texture may still be loading
    U.uScalpCol.value.w = 0;
    dominantCache.delete('hair');
    if (tries > 0) setTimeout(() => { if (state.equipped.hair === hair) updateScalp(tries - 1); }, 150);
  }
  markDirty();
}

// thread opacity over the skin of each tights recipe (TIGHTS in tools/clothes_variants.py;
// fishnet: its lines, the holes are bare skin). -1: black thread, the skin share is read on the
// texel's brightness (the shader's tights block)
const TIGHTS_ALPHA = { 'opaques-noirs': -1, 'voile-noir': -1, 'resille': -1, 'c-teles-creme': 1, 'c-teles-gris': 1,
  'pois': 0.92, 'rayes': 1, 'losanges': 0.95, 'bordeaux': 0.9, 'rose-y2k': 0.95 };
function tightsAlpha(texName) {
  const k = /^clo_tights_(.+)\.\w+$/i.exec(texName || '')?.[1]?.toLowerCase();
  return k in TIGHTS_ALPHA ? TIGHTS_ALPHA[k] : 1;
}
// a material showing a tights texture over `skin` (the skin texture it repaints), or back to plain skin
function setTightsSkin(m, tightsName, skin) {
  const tu = m.userData.tightsU;
  if (!tu) return;
  tu.on.value = tightsName && skin ? 1 : 0;
  tu.a.value = tightsName ? tightsAlpha(tightsName) : 0;
  tu.skin.value = tightsName ? skin : null;
}
// uvT attribute of an item's leg piece: the skin atlas UVs of the character's leg `leg` at the
// same place, -1 where the leg is not right under it (a boot's collar, bows). Such a piece is the
// leg with a boot shaft painted over it; its triangles lie on the leg's, often cut differently.
// Each triangle takes the leg triangle closest to its centre and maps its corners by barycentric
// coordinates in that triangle's plane: one triangle never straddles a UV seam of the leg.
const tightsUv = new WeakMap();
function tightsTransfer(geo, leg) {
  const done = tightsUv.get(geo);
  if (done?.leg === leg) return done.ok;
  const lp = leg.attributes.position, lu = leg.attributes.uv, li = leg.index;
  const tris = [];
  for (let k = 0, n = (li ? li.count : lp.count) / 3; k < n; k++) {
    const ix = [0, 1, 2].map((j) => (li ? li.getX(3 * k + j) : 3 * k + j));
    const tri = new THREE.Triangle(...ix.map((i) => new THREE.Vector3().fromBufferAttribute(lp, i)));
    if (tri.getArea() < 1e-9) continue;
    tris.push({ tri, uv: ix.map((i) => new THREE.Vector2().fromBufferAttribute(lu, i)), plane: tri.getPlane(new THREE.Plane()) });
  }
  if (!leg.boundingBox) leg.computeBoundingBox();
  const tol = leg.boundingBox.getSize(new THREE.Vector3()).length() * 0.012;
  const gp = geo.attributes.position, gi = geo.index;
  const uvT = new Float32Array(gp.count * 2).fill(-1);
  const c = new THREE.Vector3(), q = new THREE.Vector3(), b = new THREE.Vector3(), p = [0, 1, 2].map(() => new THREE.Vector3());
  let hits = 0;
  for (let k = 0, n = (gi ? gi.count : gp.count) / 3; k < n; k++) {
    const ix = [0, 1, 2].map((j) => (gi ? gi.getX(3 * k + j) : 3 * k + j));
    ix.forEach((i, j) => p[j].fromBufferAttribute(gp, i));
    c.copy(p[0]).add(p[1]).add(p[2]).multiplyScalar(1 / 3);
    let best = null, bd = tol;
    for (const L of tris) {
      const d = L.tri.closestPointToPoint(c, q).distanceTo(c);
      if (d < bd) { bd = d; best = L; }
    }
    if (!best) continue;
    hits++;
    const { a, b: vb, c: vc } = best.tri;
    ix.forEach((i, j) => {
      THREE.Triangle.getBarycoord(best.plane.projectPoint(p[j], q), a, vb, vc, b);
      uvT[2 * i] = best.uv[0].x * b.x + best.uv[1].x * b.y + best.uv[2].x * b.z;
      uvT[2 * i + 1] = best.uv[0].y * b.x + best.uv[1].y * b.y + best.uv[2].y * b.z;
    });
  }
  const ok = hits > 0;
  if (ok) geo.setAttribute('uvT', new THREE.BufferAttribute(uvT, 2));
  tightsUv.set(geo, { leg, ok });
  return ok;
}
function applyTights() {
  const t = state.equipped.tights?.item;
  const found = t ? findTexture(t.textures?.[0], t.folder) : null;
  const map = found ? loadTexture(found[0]) : null;
  // a piece of the tights (upper / lower leg) goes when another item covers that part of the
  // leg (boots, socks, long trousers): their own leg already wears the tights texture. Most
  // boots bring their own whole leg as a sub piece (replaces "lg"): kept, the tights leg would
  // show through the boot shaft wherever the two surfaces cross.
  if (t) {
    const covered = new Set();
    for (const [slot, e] of Object.entries(state.equipped)) {
      if (slot === 'tights' || e.hiddenBy) continue; // a bottom stepped aside (refreshVisibility) covers nothing
      [e.item.replaces, ...(e.item.subs || []).map((s) => s.replaces), ...(e.item.hides || [])].forEach((c) => c && covered.add(c));
    }
    const code = new Map([t, ...(t.subs || [])].map((p) => [p.model, p.replaces]));
    state.equipped.tights.meshes.forEach((m) => { m.visible = !covered.has(code.get(m.name)); });
  }
  // tights leg under each code (la, lb, lg), with the skin atlas it repaints
  const legs = new Map();
  if (t && map) {
    const code = new Map([t, ...(t.subs || [])].map((p) => [p.model.toLowerCase(), p.replaces]));
    for (const m of state.equipped.tights.meshes) {
      const c = code.get(m.name.toLowerCase()), skin = [].concat(m.material)[0]?.userData.tightsU?.skin.value;
      if (c && skin && m.geometry.attributes.uv) legs.set(c, { geo: m.geometry, skin });
    }
  }
  for (const [slot, e] of Object.entries(state.equipped)) {
    if (slot === 'tights' || slot === 'top') continue;
    // pieces of this item that take the place of a leg piece
    const legOf = new Map([e.item, ...(e.item.subs || [])].filter((p) => p.model && p.replaces).map((p) => [p.model.toLowerCase(), p.replaces]));
    for (const mesh of e.meshes || []) {
      for (const m of [].concat(mesh.material)) {
        // a leg painted with the item's own texture (most boots of Kooh, Arin, Lucia...): its
        // bare skin takes the tights by the skin atlas UVs of the leg under it (shader: xfer)
        const tex = (m.userData.texName || '').toLowerCase();
        // skirts and shorts hide the thighs ("la") and bring their own, painted in the item's
        // texture: the tights stopped at the knee with bare skin up to the hem. Those thighs take
        // the tights of the leg they hide (only the triangles lying on that leg, see tightsTransfer).
        const leg = legs.get(legOf.get(mesh.name.toLowerCase()))
          || (e.item.hides || []).map((h) => legs.get(String(h).toLowerCase())).find(Boolean);
        if (m.userData.tightsU && m.userData.tintKey !== 'hair' && tex !== (t?.textures?.[3] || '').toLowerCase()) {
          if (leg && tightsTransfer(mesh.geometry, leg.geo)) {
            if (!m.userData.tightsXfer) { m.userData.tightsXfer = true; m.needsUpdate = true; }
            setTightsSkin(m, t.textures[0], leg.skin);
            m.userData.tightsU.map.value = map;
          } else if (m.userData.tightsXfer) setTightsSkin(m, null, null);
        }
        if (!m.map || (m.userData.texName || '').toLowerCase() !== (t?.textures?.[3] || m.userData.tightsSrc || '').toLowerCase()) continue;
        if (t) m.userData.tightsSrc = t.textures[3];
        if (!m.userData.skinMap) m.userData.skinMap = m.map;
        const want = map || m.userData.skinMap;
        if (m.map !== want) { m.map = want; m.needsUpdate = true; }
        setTightsSkin(m, map ? t.textures[0] : null, m.userData.skinMap);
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
// silhouette deformation of a biped bone, in its own frame (identity when not deformed)
function boneD(name) {
  return state.rig?.D?.get(name)?.clone() || new THREE.Matrix4();
}
// accessories hung on a bone (bracelets) take the bone's deformation live, as the skin does
function followBody() {
  for (const slot of PROC_SLOTS) {
    for (const a of state.equipped[slot]?.meshes[0]?.userData.anchors || []) {
      const f = a.userData.fit;
      if (f) a.matrix.copy(boneD(f.bone).multiply(f.D0inv).multiply(f.base));
    }
  }
}
// body sliders: the silhouette is rebuilt once per frame, not on every input event
let bodyQueued = false;
function queueBody() {
  if (bodyQueued) return;
  bodyQueued = true;
  requestAnimationFrame(() => { bodyQueued = false; updateBody(true); });
}
function updateBody(refit = false) {
  if (!state?.rig) return;
  applyBody(state.rig, bodyPieces(), state.bones, state.root);
  followBody();
  markDirty();
  // the bust moves the vertices themselves (bustMesh), where the tattoos and marks are placed
  // in bind space: placed again on the new surface, else a chest tattoo floats off it
  if (body.bust !== updateBody.bust) { updateBody.bust = body.bust; queueMarks(); }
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
    r.oninput = () => { body[k] = +r.value; show(); queueBody(); scheduleCommit(); };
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

const oldPieces = []; // pieces of the characters left, freed after the next one is drawn
async function loadCharacter(char) {
  status('Chargement de ' + shortName(char) + '…');
  if (state) {
    state.mixer?.stopAllAction();
    state.root.parent.removeFromParent();
    // the previous character's pieces: materials, bone textures of their skeletons, own geometry
    // copies (bust, hair under a hat); without this every change of character kept ~20 on the GPU.
    // Freed once the new character is drawn: three.js drops a shader program with its last
    // material, and the new pieces would compile the same programs again (0.1 s, software GL)
    oldPieces.push(...Object.values(state.base), ...Object.values(state.equipped));
  }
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
  updateIrisArt();
  const gone = oldPieces.splice(0);
  setTimeout(() => gone.forEach(disposePiece), 1500);
}

// quiet: the caller updates the body and the visibility afterwards (refitProc)
async function equip(slot, item, refit = true, quiet = false) {
  pendingEquips++;
  try {
    const prev = state.equipped[slot];
    delete state.equipped[slot];
    disposePiece(prev);
    if (slot === 'hair' && !item?.proc) { dominantCache.delete('hair'); garmentPresetCache.delete('hair'); }
    if (item?.proc) {
      refreshVisibility(); // the fit reads the visible hair and face
      const char = state.char;
      await faceTexturesReady();
      if (state.char !== char) return;
      if (state.equipped[slot]) disposePiece(state.equipped[slot]); // equipped again meanwhile
      state.equipped[slot] = { item, meshes: loadProcPiece(item, slot) };
      applyAdjust(slot);
    } else if (item) {
      const char = state.char;
      // the item plus its companion pieces (e.g. gloves + *_SUB_AM arm piece)
      const parts = await Promise.all([item, ...(item.subs || [])].map(loadPiece));
      const meshes = parts.flat();
      if (state.char !== char) return disposePiece({ item, meshes });
      state.equipped[slot] = { item, meshes };
      if (item.combo) setHairMatch();
    }
    if (slot === 'top') teeWorn(state.equipped.top?.item, state.equipped.top?.meshes);
    if (!quiet) {
      // refreshVisibility updates the body itself when the bust follows the clothes
      if (!body.bust) updateBody();
      refreshVisibility();
    }
    if (refit && ['hair', 'face', 'hat', 'top', 'gloves'].includes(slot)) await refitProc();
    if (slot === 'face' || slot === 'hair') updateMarks();
  } finally {
    pendingEquips--;
    scheduleCommit();
  }
}

// ---------- shared motions ----------
// Each character has its own clips (about 115 of the game's 261). The others are borrowed from a
// character that has them: every skeleton is a 3ds Max Biped (same Bip01 bones, same bone axes),
// so the rotation keys carry over as they are. The root translation is scaled to this character's
// hip height; the other position keys are dropped (they hold the donor's bone lengths).
// manifest.characters[].clips lists each character's clip names (build_manifest.py, app import).
const MOTION_TWIN = { male: 'mm_nuri', mm_nuri: 'male', female: 'ff_hana', ff_hana: 'female', c_cesillia: 'cc_cesillia', cc_cesillia: 'c_cesillia' };
const ROOT_BONE = 'Bip01';
const clipNamesSeen = new Map(); // folder -> Set of clip names, from a loaded glb (older manifests)
const clipNamesOf = (c) => (c.clips ? new Set(c.clips) : clipNamesSeen.get(c.folder) || null);
// own clip names first (file order), then the rest of the game's motions
function motionNamesFor(char, own = char.clips || clipNamesSeen.get(char.folder) && [...clipNamesSeen.get(char.folder)] || []) {
  const names = new Set(own);
  for (const c of manifest.characters) if (c.animations) for (const n of c.clips || []) names.add(n);
  if (!manifest.characters.some((c) => c.clips)) Object.keys(manifest.motions || {}).forEach((n) => names.add(n));
  return [...names];
}
// characters that have the clip (or may have it: clip list unknown), the closest one first
function donorsFor(char, name) {
  const others = manifest.characters.filter((c) => c !== char && c.folder !== char.folder && c.animations);
  const twin = others.find((c) => c.folder === MOTION_TWIN[char.folder]);
  return (twin ? [twin, ...others.filter((c) => c !== twin)] : others).filter((c) => clipNamesOf(c)?.has(name) ?? true);
}
// hip height: the Bip01 offset in the idle pose, else in the file's rest pose
function rootLength(g) {
  const idle = g.animations.find((c) => c.name === '기본자세') || g.animations[0];
  const t = idle?.tracks.find((k) => k.name === ROOT_BONE + '.position');
  if (t) return Math.hypot(t.values[0], t.values[1], t.values[2]);
  return g.scene.getObjectByName(ROOT_BONE)?.position.length() || 0;
}
function retargetClip(src, donorGltf, ownGltf, donor) {
  const bones = new Set();
  ownGltf.scene.traverse((o) => bones.add(o.name));
  const dl = rootLength(donorGltf), tl = rootLength(ownGltf);
  const k = dl > 1e-6 && tl > 1e-6 ? tl / dl : 1;
  const tracks = [];
  for (const t of src.tracks) {
    const dot = t.name.lastIndexOf('.');
    const bone = t.name.slice(0, dot), prop = t.name.slice(dot + 1);
    if (!bones.has(bone)) continue;
    if (prop === 'quaternion') tracks.push(t.clone());
    else if (prop === 'position' && (bone === ROOT_BONE || bone === 'Bip_Dummy')) {
      const c = t.clone();
      for (let i = 0; i < c.values.length; i++) c.values[i] *= k;
      tracks.push(c);
    }
  }
  const clip = new THREE.AnimationClip(src.name, src.duration, tracks);
  clip.userData = { donor: donor.folder };
  return clip;
}
// Promise<AnimationClip|null>: the clip of another character, fitted to this one (cached)
const borrowedClips = new Map();
function borrowClip(char, name) {
  const key = char.folder + '|' + name;
  if (!borrowedClips.has(key)) borrowedClips.set(key, (async () => {
    if (!char.animations) return null;
    const own = await loadGLB(char.animations);
    for (const d of donorsFor(char, name)) {
      const g = await loadGLB(d.animations).catch(() => null);
      if (!g) continue;
      clipNamesSeen.set(d.folder, new Set(g.animations.map((c) => c.name)));
      const src = g.animations.find((c) => c.name === name);
      if (src) return retargetClip(src, g, own, d);
    }
    return null;
  })());
  return borrowedClips.get(key);
}

// ---------- animations ----------
async function loadAnimations(char) {
  const sel = $('anim');
  sel.disabled = true;
  sel.innerHTML = '<option>Chargement des animations…</option>';
  if (!char.animations) { sel.innerHTML = '<option>Aucune animation</option>'; return; }
  const gltf = await loadGLB(char.animations);
  if (state.char !== char) return;
  const own = gltf.animations.map((c) => c.name);
  clipNamesSeen.set(char.folder, new Set(own));
  // state.clips[i]: the clip of option i; a borrowed one stays empty until it is first played
  state.motions = motionNamesFor(char, own);
  state.clips = state.motions.map((n) => gltf.animations.find((c) => c.name === n));
  sel.innerHTML = '<option value="-1">Pose de référence (T-pose)</option>';
  const groups = {};
  state.motions.forEach((name, i) => {
    const { fr, group } = motionInfo(name);
    if (!groups[group]) { groups[group] = document.createElement('optgroup'); groups[group].label = group; }
    const o = new Option(fr, i);
    o.title = state.clips[i] ? name : name + ' (animation d\'un autre personnage)';
    groups[group].appendChild(o);
  });
  [...MOTION_GROUPS, ...Object.keys(groups)].forEach((g) => groups[g] && !groups[g].parentNode && sel.appendChild(groups[g]));
  sel.disabled = false;
  const idle = state.motions.indexOf('기본자세');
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
  if (!state.clips[i]) { // borrowed from another character: fetched and fitted the first time
    const s = state, name = state.motions[i];
    resetPose();
    status('Chargement de l\'animation « ' + motionInfo(name).fr + ' »…');
    borrowClip(s.char, name).then((clip) => {
      if (state !== s) return;
      if (!clip) { status('Animation introuvable chez les autres personnages', true); return; }
      s.clips[i] = clip;
      const d = manifest.characters.find((c) => c.folder === clip.userData.donor);
      status('Animation de ' + (d ? shortName(d) : clip.userData.donor));
      if (+$('anim').value === i && !state.action) playClip(i);
    }).catch(fail);
    return;
  }
  if (state.clips[i].userData?.donor) resetPose(); // bones the borrowed clip does not key: bind pose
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
  loadGLB(state.char.skeleton).then((g) => {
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
  if (cur && ownThumb(cur) && typeof rendered === 'string') th.style.backgroundImage = `url("${rendered}")`;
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
        const b = card(itemName(shown), ownThumb(shown) ? null : shown.icon, on, group.length > 1 ? group.length : '', shown.variant ? '✂' : '');
        if (ownThumb(shown)) wantThumb(b.querySelector('.img'), shown);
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
    const b = card(itemName(shown), ownThumb(shown) ? null : shown.icon, on, group.length > 1 ? group.length : '', where);
    if (ownThumb(shown)) wantThumb(b.querySelector('.img'), shown);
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
    const c = cur?.tee ? null : slotColorsEl(slot);
    if (c) box.appendChild(section('couleur', cur ? 'Couleur de la pièce' : 'Couleur de la pièce de base', c));
    const extra = z.id === 'head' ? ['cheveux', 'Couleur des cheveux', makeHair()]
      : z.id === 'face' ? ['yeux', 'Yeux', makeEyes()]
        : z.id === 'hands' ? ['ongles', 'Vernis à ongles', makeNails()] : null;
    if (extra?.[2]) box.appendChild(section(...extra));
    // skin marks and stickers (marks.js)
    const markZone = z.id === 'face' ? 'face' : ['upper', 'hands', 'lower'].includes(z.id) ? 'body' : null;
    if (markZone) {
      const r = skinTone.amount.value > 0 ? skinTone.target.value : skinTone.ref.value;
      const skinHex = '#' + new THREE.Color(r.x, r.y, r.z).getHexString();
      if (markZone === 'face') {
        box.appendChild(section('maquillage', 'Maquillage', makeupPanel(skinHex, (rebuild) => {
          if (rebuild) { updateMarks(); buildSections(); } else queueMarks(); // sliders: once per frame
          scheduleCommit();
        })));
      }
      box.appendChild(section('marques-' + markZone, markZone === 'face' ? 'Marques et stickers' : 'Pansements',
        marksPanel(markZone, skinHex, () => { updateMarks(); buildSections(); scheduleCommit(); })));
      // tattoos (tattoos.js): the face ones with the face, the arms with the top and the hands,
      // the legs with the bottom, the torso and whole-body sets with the top
      const tz = { face: ['face'], upper: ['arm', 'torso', 'full'], hands: ['arm'], lower: ['leg', 'full'] }[z.id];
      box.appendChild(section('tatouages-' + z.id, 'Tatouages',
        tattooPanel(tz, skinHex, (rebuild) => {
          if (rebuild) { updateMarks(); buildSections(); } else queueMarks(); // fit sliders: once per frame
          scheduleCommit();
        })));
    }
    if (slot === 'piercings' && cur) box.appendChild(section('piercings-portes', 'Piercings portés', piercingPanel(slot)));
    if (slot === 'earrings') { const b = builtinEarringsEl(); if (b) box.appendChild(section('origine', 'Boucles d\'oreilles d\'origine', b)); }
    if (cur?.proc) box.appendChild(section('ajust', 'Ajustement', adjustPanel(slot), false));
    // custom print T-shirt (tee.js): its editor, open while it is worn
    if (slot === 'top') {
      box.appendChild(section(cur?.tee ? 'tee' : 'tee-off', 'T-shirt personnalisé', teePanel({
        onCut: (model) => wear('top', teeItem(state.char, teeCuts(state.char).find((it) => it.model === model))),
      }), !!cur?.tee));
    }
    const vis = visibilityEl(z);
    if (vis) box.appendChild(section('corps', 'Pièces du corps', vis, false));
  }
  buildSections.tries = sectionRetry ? (buildSections.tries || 0) + 1 : 0;
  if (sectionRetry && buildSections.tries < 15) buildSections.timer = setTimeout(buildSections, 400);
}
const buildColors = () => buildSections();
// custom print T-shirt (tee.js)
teeInit({
  get renderer() { return renderer; }, get scene() { return scene; },
  state: () => state, commit: () => scheduleCommit(), dirty: () => markDirty(),
  skinRef: () => skinTone.ref.value, status: (t, err) => status(t, err),
});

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
      const k = x.userData.noTint ? null : x.userData.tintKey;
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
      const k = x.userData.noTint ? null : x.userData.tintKey;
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

// ---------- rendered thumbnails (items without a shop icon, the cut hairstyles, hair and hats) ----------
// The game's icons of hairstyles and hats are tiny and show the default hair under every hat:
// those are drawn worn on the owner's head instead (renderHeadThumb).
const ownThumb = (it) => !it.icon || !!it.variant || it._slot === 'hair' || it._slot === 'hat';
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
  // no preserveDrawingBuffer: the picture is read right after the render, in the same task
  thumbRenderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  thumbRenderer.setSize(160, 160);
  thumbRenderer.outputColorSpace = THREE.SRGBColorSpace;
}
// the thumbnail just drawn, as a URL. later: copied at once into a 2D canvas, then encoded off
// the main thread into a blob URL (toDataURL encodes on the main thread: ~4 ms a thumbnail,
// 130 ms of the start-up when the panel fills); else a data URL right away
function thumbUrl(later) {
  const src = thumbRenderer.domElement;
  if (!later) return src.toDataURL('image/png');
  const c = document.createElement('canvas');
  c.width = src.width; c.height = src.height;
  c.getContext('2d').drawImage(src, 0, 0);
  return new Promise((ok) => c.toBlob((b) => ok(b ? URL.createObjectURL(b) : c.toDataURL('image/png')), 'image/png'));
}
// a piece drawn in the space of its head bone (-X up, +Z front), turned upright: +Y up, +Z front
function headSpaceMeshes(gltf, folder, swap, maps, opts = {}) {
  const out = [];
  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse((o) => {
    if (!o.isMesh) return;
    let T = new THREE.Matrix4();
    if (o.isSkinnedMesh) {
      const hi = o.skeleton.bones.findIndex((b) => b.name === 'Bip01_Head');
      if (hi < 0) return;
      T = o.skeleton.boneInverses[hi].clone().multiply(o.bindMatrix);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', o.geometry.attributes.position.clone().applyMatrix4(T));
    if (o.geometry.attributes.uv) g.setAttribute('uv', o.geometry.attributes.uv);
    if (o.geometry.index) g.setIndex(o.geometry.index);
    o.geometry.groups.forEach((gr) => g.addGroup(gr.start, gr.count, gr.materialIndex));
    const mats = [].concat(o.material).map((m) => {
      const orig = m.userData.texture || '';
      const name = swap[orig.toLowerCase()] || orig;
      const found = findTexture(name, folder);
      const p = { side: THREE.DoubleSide, color: found ? 0xffffff : 0xd8d8d8 };
      if (found) {
        p.map = loadTexture(found[0]); maps.push(p.map);
        if (found[1]) { p.alphaMap = loadTexture(found[1]); p.alphaMap.colorSpace = THREE.NoColorSpace; p.alphaTest = 0.5; maps.push(p.alphaMap); }
      }
      const mat = new THREE.MeshLambertMaterial(p);
      mat.userData.hair = tintKey(name) === 'hair';
      return mat;
    });
    g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, mats.length > 1 ? mats : mats[0]);
    mesh.userData.thumbPart = opts.part;
    out.push(mesh);
  });
  return out;
}
// hairstyles and hats: worn on the owner's head (its face; a hat over the default hair, pressed
// under it like on the character), three-quarter view from slightly above
async function renderHeadThumb(item, S) {
  const owner = manifest.characters.find((c) => c.folder === (item._owner || item.folder)) || state.char;
  const hd = heads[owner.folder];
  const swapOf = (it) => {
    const swap = {}, t = it.textures || [];
    for (let i = 0; i < 3; i++) if (t[i] && t[i + 3]) swap[t[i + 3].toLowerCase()] = t[i];
    return swap;
  };
  const maps = [];
  const load = async (it, part) => headSpaceMeshes(await loadGLB(it.glb), it.folder, swapOf(it), maps, { part });
  const hat = item._slot === 'hat';
  const pieces = [load(item, 'item')];
  if (owner.base.fc) pieces.push(load(owner.base.fc, 'face'));
  // a hat that does not bring its own hair is shown over the default hair
  if (hat && !item.hides?.includes('ha')) for (const code of ['ha', 'hb']) if (owner.base[code]) pieces.push(load(owner.base[code], 'hair'));
  const meshes = (await Promise.all(pieces)).flat();
  if (!meshes.some((m) => m.userData.thumbPart === 'item')) return renderPlainThumb(item, S);
  if (hat && hd?.skull) {
    const { Hs, c } = skullCentre(hd);
    const rel = (m) => { const a = m.geometry.attributes.position.array.slice(); for (let i = 0; i < a.length; i += 3) { a[i] -= c.x; a[i + 1] -= c.y; a[i + 2] -= c.z; } return a; };
    const H = hatShell(meshes.filter((m) => m.userData.thumbPart === 'item').map((m) => ({
      P: rel(m), tris: shellTris(m.geometry, m.material, (x) => x.userData.hair) })));
    const hair = meshes.filter((m) => m.userData.thumbPart === 'hair');
    if (H.some(Number.isFinite) && hair.length) {
      const sets = hair.map(rel);
      squeezeHair(H, sets, Hs).forEach((s, k) => {
        if (!s) return;
        const a = hair[k].geometry.attributes.position.array, P = sets[k];
        for (let v = 0; v < s.length; v++) for (let i = 0; i < 3; i++) a[v * 3 + i] = P[v * 3 + i] * s[v] + c.getComponent(i);
        hair[k].geometry.attributes.position.needsUpdate = true;
      });
    }
  }
  const sc = new THREE.Scene();
  sc.add(new THREE.HemisphereLight(0xffffff, 0x8a90a0, 2.2));
  const sun = new THREE.DirectionalLight(0xffffff, 1.4);
  sun.position.set(2, 3, 4);
  sc.add(sun);
  const group = new THREE.Group();
  group.rotation.z = -Math.PI / 2; // head space -X (up) to +Y
  meshes.forEach((m) => group.add(m));
  sc.add(group);
  const t0 = performance.now();
  while (maps.some((m) => !m.image?.width) && performance.now() - t0 < 4000) await new Promise((r) => setTimeout(r, 50));
  sc.updateMatrixWorld(true);
  // framed on the piece and the face, head and shoulders at most (long hair is cut at the
  // chest: the head stays big enough to read)
  const box = new THREE.Box3();
  // a hat: on the hat and the top of the head (crown to the eyes), so a small one stays readable
  // (only the vertices that triangles use: a stripped hat keeps those of the hair it lost)
  const fit = (m) => {
    const pos = m.geometry.attributes.position, idx = m.geometry.index, v = new THREE.Vector3();
    const n = idx ? idx.count : pos.count;
    for (let i = 0; i < n; i++) box.expandByPoint(v.fromBufferAttribute(pos, idx ? idx.getX(i) : i).applyMatrix4(m.matrixWorld));
  };
  for (const m of meshes) if (m.userData.thumbPart === 'item' || (!hat || !hd?.skull) && m.userData.thumbPart === 'face') fit(m);
  if (hat && hd?.skull) {
    const eye = hd.eye ?? hd.skull.crown + 0.6 * (hd.chin - hd.skull.crown);
    box.expandByPoint(new THREE.Vector3(-hd.skull.half, -eye, hd.front)).expandByPoint(new THREE.Vector3(hd.skull.half, -hd.skull.crown, hd.skull.back));
  }
  if (hd?.skull) {
    const Hs = hd.chin - hd.skull.crown;
    box.min.y = Math.max(box.min.y, -(hd.chin + 0.7 * Hs));
    box.min.x = Math.max(box.min.x, -1.1 * Hs); box.max.x = Math.min(box.max.x, 1.1 * Hs);
  }
  const size = box.getSize(new THREE.Vector3()), center = box.getCenter(new THREE.Vector3());
  const cam = new THREE.PerspectiveCamera(30, 1, 0.01, 1000);
  const r = Math.max(size.x, size.y, size.z) * 0.68;
  const dist = r / Math.tan(THREE.MathUtils.degToRad(15));
  cam.position.copy(center).add(new THREE.Vector3(0.55, 0.3, 1).normalize().multiplyScalar(dist));
  cam.lookAt(center);
  cam.near = dist / 50; cam.far = dist * 10; cam.updateProjectionMatrix();
  thumbRenderer.render(sc, cam);
  const u = thumbUrl(true);
  meshes.forEach((m) => { m.geometry.dispose(); [].concat(m.material).forEach((x) => x.dispose()); });
  return u;
}
async function renderThumb(item) {
  const S = 160;
  ensureThumbRenderer();
  if (item.proc) return renderProcThumb(item, S, true);
  if (item._slot === 'hair' || item._slot === 'hat') {
    try { return await renderHeadThumb(item, S); } catch (e) { console.warn('aperçu porté impossible', item.glb, e); }
  }
  return renderPlainThumb(item, S);
}
async function renderPlainThumb(item, S) {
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
  const u = thumbUrl(true);
  group.traverse((o) => { if (o.isMesh) [].concat(o.material).forEach((m) => m.dispose()); });
  return u;
}

// thumbnail of an extras.js accessory, on an average head, seen from the front
// (later: a promise of the URL, see thumbUrl)
function renderProcThumb(item, S, later = false) {
  const sc = new THREE.Scene();
  sc.add(new THREE.HemisphereLight(0xffffff, 0x8a90a0, 2.2));
  const sun = new THREE.DirectionalLight(0xffffff, 1.4);
  sun.position.set(2, 3, 4);
  sc.add(sun);
  // ears: shown on a low poly cap of hair (a ball of radius R, top at y = 0), fitted to it
  const R = 1.15, ears = item.proc.kind === 'ears';
  const cap = (x, z = 0) => { const q = R * R - x * x - z * z; return q > 0 ? Math.sqrt(q) - R : -Infinity; };
  const fit = item.proc.kind === 'glasses' ? { headW: 1.05, ear: [1.0, 0.1, -0.9] }
    : ears ? { surface: (s) => cap(s), height: cap, side: (y) => Math.sqrt(Math.max(0, R * R - (y + R) ** 2)), hairHex: '#8a6450' }
    : { surface: (s) => -0.35 * s * s, hairHex: '#8a5a3a' };
  const mat = (spec) => new THREE.MeshLambertMaterial({ color: spec.hex, side: THREE.DoubleSide, vertexColors: !!spec.vertexColors, map: spec.tex ? jewelTexture(spec.tex) : null,
    ...(spec.opacity < 1 ? { transparent: true, opacity: Math.max(spec.opacity, 0.3), depthWrite: false } : {}) });
  const { group } = buildProc(item.proc, fit, mat);
  sc.add(group);
  let head = null;
  if (ears) {
    head = new THREE.Mesh(new THREE.SphereGeometry(R, 12, 6, 0, Math.PI * 2, 0, Math.PI * (EARS[item.proc.type]?.bend ? 0.62 : 0.42)), new THREE.MeshLambertMaterial({ color: '#8a6450', map: jewelTexture('ear-fur'), side: THREE.DoubleSide }));
    head.position.y = -R;
    sc.add(head);
  }
  sc.updateMatrixWorld(true);
  const box = new THREE.Box3();
  if (ears) box.expandByPoint(new THREE.Vector3(0, -0.25, 0));
  // glasses: frame on the lenses (the temples run far back)
  group.traverse((o) => { if (o.isMesh && (item.proc.kind !== 'glasses' || !o.userData.temple)) box.expandByObject(o); });
  const size = box.getSize(new THREE.Vector3()), center = box.getCenter(new THREE.Vector3());
  const cam = new THREE.PerspectiveCamera(30, 1, 0.01, 100);
  const r = Math.max(size.x, size.y) * 0.62;
  const dist = r / Math.tan(THREE.MathUtils.degToRad(15));
  const dir = { ears: new THREE.Vector3(0.22, 0.3, 1), piercings: new THREE.Vector3(0.2, 0.15, 1), glasses: new THREE.Vector3(0.25, 0.12, 1), earrings: new THREE.Vector3(0.5, 0.05, 1), bracelet: new THREE.Vector3(0.3, 0.75, 1) }[item.proc.kind] || new THREE.Vector3(0.35, 0.15, 1);
  // hanging ears face the sides: seen more from the side
  if (ears && EARS[item.proc.type]?.bend) dir.set(0.55, 0.2, 1);
  cam.position.copy(center).add(dir.normalize().multiplyScalar(dist));
  cam.lookAt(center);
  thumbRenderer.render(sc, cam);
  const u = thumbUrl(later);
  group.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); [].concat(o.material).forEach((m) => m.dispose()); } });
  if (head) { head.geometry.dispose(); head.material.dispose(); }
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
    if (!ownThumb(it)) b.style.backgroundImage = bgImg(it.icon);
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
  // ears: rebuilt at most once a frame while a slider moves
  let pending = false;
  const rebuild = () => {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => { pending = false; const e = state.equipped[slot]; if (e) equip(slot, e.item, false).catch(fail); });
  };
  if (state.equipped[slot]?.item.proc?.kind === 'ears') {
    const row = document.createElement('label');
    row.innerHTML = '<span>Base</span><select><option value="hair">Suit les cheveux</option><option value="flat">À plat</option></select>';
    const sel = row.querySelector('select');
    sel.value = a.flat ? 'flat' : 'hair';
    sel.onchange = () => { a.flat = sel.value === 'flat'; rebuild(); };
    panel.appendChild(row);
    const side = document.createElement('label');
    side.innerHTML = '<span>Oreilles</span><select><option value="both">Les deux</option><option value="R">Droite seule</option><option value="L">Gauche seule</option></select>';
    const ss = side.querySelector('select');
    ss.value = a.only || 'both';
    ss.onchange = () => { a.only = ss.value === 'both' ? undefined : ss.value; rebuild(); };
    panel.appendChild(side);
  }
  for (const [k, label, min, max, def, rebuilds] of adjustFor(slot)) {
    const row = document.createElement('label');
    row.innerHTML = `<span>${label}</span><input type="range" min="${min}" max="${max}" step="0.01">`;
    const r = row.querySelector('input');
    r.value = a[k] ?? def;
    r.title = 'Double-clic : valeur par défaut';
    r.oninput = () => { a[k] = +r.value; if (rebuilds) rebuild(); else applyAdjust(slot); };
    r.ondblclick = () => { r.value = def; r.oninput(); };
    panel.appendChild(row);
  }
  const reset = document.createElement('button');
  reset.className = 'pill small';
  reset.textContent = state.equipped[slot]?.item.proc?.kind === 'piercings' ? 'Taille par défaut' : 'Position automatique';
  reset.onclick = () => {
    const { side, spots } = state.adjust[slot] || {};
    state.adjust[slot] = JSON.parse(JSON.stringify({ side, spots }));
    if (state.equipped[slot]?.item.proc?.kind === 'ears') equip(slot, state.equipped[slot].item, false).then(buildSections).catch(fail);
    else { applyAdjust(slot); buildSections(); }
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
  box.appendChild(irisStylePanel());
  return box;
}

// iris style from a saved look ({ style, pupil, glints, accent } or nothing = the game iris)
function setIris(v) {
  // 'abysse' (full black) became 'uni': the solid iris in any eye colour
  if (v?.style === 'abysse') v = { ...v, style: 'uni' };
  irisStyle.style = IRIS_STYLES.some(([id]) => id === v?.style) ? v.style : null;
  irisStyle.pupil = +v?.pupil || 1;
  irisStyle.glints = v?.glints ?? true;
  irisStyle.accentHex = v?.accent || null;
  updateIrisArt();
}
// colours of the light bottom of a styled iris (two-tone y2k gradients)
const IRIS_ACCENTS = [
  ['Blanc', '#ffffff'], ['Or', '#ffd84a'], ['Pêche', '#ffb38a'], ['Rose', '#ff8fd0'], ['Lilas', '#c9a6ff'],
  ['Cyan', '#6ff0ff'], ['Menthe', '#8dffc4'], ['Citron', '#eaff6a'], ['Corail', '#ff6f6f'], ['Bleu glace', '#bfe3ff'],
  ['Argent', '#d7dde4'], ['Violet', '#8a5cff'], ['Turquoise', '#20d6c4'],
];
// iris style: the game iris or a drawn one (irises.js), its pupil, glints and gradient
function irisStylePanel() {
  const box = document.createElement('div');
  box.className = 'makeup';
  measureIrisBase();
  const head = document.createElement('div');
  head.className = 'sub';
  head.textContent = 'Style d\'iris';
  box.appendChild(head);
  const a = eyeTint.sides[0];
  const baseHex = a.amount.value > 0 ? a.hex : irisStyle.baseHex;
  const chips = document.createElement('div');
  chips.className = 'chips marks';
  for (const [id, label] of [[null, 'Origine'], ...IRIS_STYLES]) {
    const b = document.createElement('button');
    const on = irisStyle.style === id;
    b.className = 'chip' + (on ? ' on' : '');
    b.setAttribute('aria-pressed', on);
    b.innerHTML = `<span class="thumb"${id ? ` style="background-image:url(${irisThumb(id, baseHex, irisStyle.accentHex)})"` : ''}></span><span class="lbl"><b></b></span>`;
    b.querySelector('b').textContent = label;
    b.onclick = () => { irisStyle.style = id; updateIrisArt(); buildSections(); scheduleCommit(); };
    chips.appendChild(b);
  }
  box.appendChild(chips);
  if (!irisStyle.style) return box;
  const adj = document.createElement('div');
  adj.className = 'adjust';
  const row = document.createElement('label');
  row.className = 'adjust-row';
  row.innerHTML = '<span>Pupille</span><input type="range" min="0.5" max="1.6" step="0.05"><output></output>';
  const r = row.querySelector('input'), o = row.querySelector('output');
  r.value = irisStyle.pupil;
  o.textContent = Math.round(irisStyle.pupil * 100) + ' %';
  r.setAttribute('aria-label', 'Taille de la pupille');
  r.title = 'Double-clic : 100 %';
  r.oninput = () => { irisStyle.pupil = +r.value; o.textContent = Math.round(irisStyle.pupil * 100) + ' %'; updateIrisArt(); scheduleCommit(); };
  r.ondblclick = () => { r.value = 1; r.oninput(); };
  adj.appendChild(row);
  box.appendChild(adj);
  const sw = document.createElement('label');
  sw.className = 'switch';
  sw.innerHTML = '<input type="checkbox"><span></span>Reflets (étoiles et éclats)';
  const cb = sw.querySelector('input');
  cb.checked = irisStyle.glints;
  cb.onchange = () => { irisStyle.glints = cb.checked; updateIrisArt(); buildSections(); scheduleCommit(); };
  box.appendChild(sw);
  const g = document.createElement('div');
  g.className = 'sub';
  g.textContent = 'Dégradé (bas de l\'iris)';
  box.appendChild(g);
  box.appendChild(swatchRow(IRIS_ACCENTS, irisStyle.accentHex, (hex) => {
    irisStyle.accentHex = hex || null;
    updateIrisArt();
    buildSections();
    scheduleCommit();
  }, '#ffd84a', 'Automatique (couleur des yeux éclaircie)'));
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
  setIris(null);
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
    const next = mats.map((x) => (x.userData.procSpec ? procMaterial(x.userData.procSpec) : makeMaterial(x.userData.texName, e.item.folder, x.userData.match, x.userData.ownerSkin)));
    mats.forEach((x) => x.dispose());
    m.material = next.length > 1 ? next : next[0];
  }));
  teeRefresh();
}

function capture() {
  const scale = +$('scale').value;
  const old = renderer.getPixelRatio();
  const wasPhoto = document.body.classList.contains('photo');
  document.body.classList.add('photo'); // no panel offset in the picture
  // never past the GPU's largest drawing buffer (8192 px on older Intel and software rendering):
  // beyond it the picture would come out cropped
  const big = Math.max(stage.clientWidth, stage.clientHeight) * old;
  renderer.setPixelRatio(old * Math.max(1, Math.min(scale, gpu.maxSize / big)));
  resize();
  renderFrame();
  const name = `pangya_${state.char.folder}_${Date.now()}.png`;
  // the picture is taken now (same task as the render), the PNG is encoded off the main thread
  // (toDataURL: 0.15 to 0.3 s of frozen page at 2x-4x, and a string of several MB)
  renderer.domElement.toBlob((b) => {
    if (!b) { status('Capture impossible (image trop grande pour la carte graphique)', true); return; }
    const a = document.createElement('a');
    a.download = name;
    a.href = URL.createObjectURL(b);
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    status('Capture enregistrée');
  }, 'image/png');
  renderer.setPixelRatio(old);
  document.body.classList.toggle('photo', wasPhoto);
  resize();
}

// ---------- video export ----------
// The chosen clip is rendered from its first frame to its last (speed slider applied), outside
// the live loop: each frame is posed exactly, whatever the GPU speed. The frames are copied to an
// even-sized canvas whose stream feeds a MediaRecorder at the video rate, so the file plays at the
// right speed. MP4 (H.264) when the browser can encode it, WebM otherwise.
const VIDEO_FPS = 30;
let recording = null; // { cancel } while a video is being made
function videoType() {
  if (typeof MediaRecorder === 'undefined') return null;
  return ['video/mp4;codecs=avc1.640028', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']
    .find((t) => MediaRecorder.isTypeSupported(t)) || null;
}
async function exportVideo() {
  if (recording) { recording.cancel = true; return; }
  if (!state?.action) { status('Choisis une animation avant d\'exporter la vidéo', true); return; }
  const type = videoType();
  if (!type) { status('Enregistrement vidéo non pris en charge par ce navigateur', true); return; }
  const clip = state.action.baseClip || state.action.getClip();
  const speed = +$('speed').value || 1;
  const dur = clip.duration;
  const frames = Math.max(1, Math.ceil(dur / speed * VIDEO_FPS - 1e-6)) + 1; // frame 0 .. last frame
  const rec = recording = { cancel: false };
  const lock = ['anim', 'play', 'scrub', 'speed', 'loop', 'char'];
  lock.forEach((id) => { $(id).disabled = true; });
  $('video').classList.add('rec');
  $('video').title = 'Arrêter l\'export vidéo (Échap)';
  const pane0 = pane;
  renderer.setAnimationLoop(null);
  // no panel offset in the video, no helpers of the World tab
  camera.clearViewOffset();
  camera.updateProjectionMatrix();
  pane = null;
  const src = renderer.domElement;
  const out = document.createElement('canvas');
  out.width = src.width & ~1; out.height = src.height & ~1;
  const g = out.getContext('2d');
  const stream = out.captureStream(0);
  const track = stream.getVideoTracks()[0];
  const chunks = [];
  const mr = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: Math.round(out.width * out.height * VIDEO_FPS * 0.25) });
  mr.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  const stopped = new Promise((r) => { mr.onstop = r; });
  // the clip alone, held still: each frame sets its time
  state.mixer.stopAllAction();
  const a = state.mixer.clipAction(clip);
  a.reset();
  a.setLoop(THREE.LoopOnce, 1);
  a.clampWhenFinished = true;
  a.timeScale = 1;
  a.play();
  a.paused = true;
  state.action = a;
  const wait = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));
  const pose = (i, vnow) => {
    bodyRestore(state.rig);
    a.time = Math.min(i * speed / VIDEO_FPS, dur);
    state.mixer.update(0);
    ownerHairPose();
    bodyStretch(state.rig);
    bodyJiggle(state.rig, speed / VIDEO_FPS);
    world.update(1 / VIDEO_FPS);
    blinkTick(vnow);
    controls.update();
    renderer.shadowMap.needsUpdate = true;
    renderFrame();
  };
  try {
    // Warm-up, not recorded: the first frames of a clip can freeze the page for seconds (GPU
    // uploads, shader builds). Rendered here, before the recorder starts, that pause stays
    // out of the file.
    status('Vidéo : préparation…', false, { label: 'Arrêter', fn: () => { rec.cancel = true; } });
    const warm = Math.min(frames, VIDEO_FPS * 2);
    for (let i = 0; i < warm && !rec.cancel; i++) {
      pose(i, performance.now());
      if (i % 10 === 9) await wait(0);
    }
    mr.start();
    let next = performance.now();
    for (let i = 0; i < frames && !rec.cancel; i++) {
      pose(i, next);
      g.clearRect(0, 0, out.width, out.height);
      g.drawImage(src, 0, 0, out.width, out.height, 0, 0, out.width, out.height);
      track.requestFrame();
      $('scrub').value = a.time / (dur || 1);
      $('time').textContent = a.time.toFixed(1) + ' s';
      if (i % 5 === 0) status(`Vidéo : image ${i + 1} / ${frames}`, false, { label: 'Arrêter', fn: () => { rec.cancel = true; } });
      // One frame every 1/30 s. After a slow frame, never catch up with a burst: the stream keeps
      // only one frame per screen refresh, so the frames of a burst would be lost.
      next += 1000 / VIDEO_FPS;
      const now = performance.now();
      if (now > next) next = now + 1000 / 60; // at least one screen refresh apart
      await wait(next - now); // the last frame lasts one frame too
    }
    mr.stop();
    await stopped;
    track.stop();
    if (rec.cancel) { status('Export vidéo arrêté'); return; }
    const blob = new Blob(chunks, { type: type.split(';')[0] });
    const ext = type.startsWith('video/mp4') ? 'mp4' : 'webm';
    const link = document.createElement('a');
    link.download = `pangya_${state.char.folder}_${clip.name}_${Date.now()}.${ext}`;
    link.href = URL.createObjectURL(blob);
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
    status(`Vidéo enregistrée : ${frames} images, ${out.width}×${out.height}, ${ext.toUpperCase()} (${(blob.size / 1048576).toFixed(1)} Mo)`);
  } catch (e) {
    if (mr.state !== 'inactive') mr.stop();
    fail(e);
  } finally {
    recording = null;
    pane = pane0;
    lock.forEach((id) => { $(id).disabled = false; });
    $('video').classList.remove('rec');
    $('video').title = 'Exporter l\'animation en vidéo (de la première à la dernière image)';
    resize();
    playClip(+$('anim').value); // back to the live animation
    clock.getDelta();
    renderer.setAnimationLoop((now) => { lastRaf = performance.now(); step(now); });
  }
}

function setPhoto(on) {
  document.body.classList.toggle('photo', on);
  requestAnimationFrame(resize);
}

$('char').onchange = () => {
  document.querySelectorAll('#chars button').forEach((b, i) => b.classList.toggle('on', i === +$('char').value));
  hairSource = null;
  const tee = !!state?.equipped.top?.item.tee; // the custom shirt follows to the next character
  loadCharacter(manifest.characters[+$('char').value]).then(() => { if (tee) return equip('top', teeItem(state.char)).then(buildSlots); }).catch(fail);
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
    iris: irisStyle.style ? { style: irisStyle.style, pupil: irisStyle.pupil, glints: irisStyle.glints, accent: irisStyle.accentHex } : undefined,
    skin: skinTone.amount.value > 0 ? skinTone.hex : null,
    polish: polish.amount.value > 0 ? polish.hex : null,
    marks: { on: [...marks.on].sort(), band: marks.band, tat: { ...marks.tat }, ink: marks.ink, ...(Object.keys(marks.tadj).length ? { tadj: JSON.parse(JSON.stringify(marks.tadj)) } : {}) },
    makeup: makeup.eyes || makeup.lips || makeup.blush ? JSON.parse(JSON.stringify(makeup)) : undefined,
    body: bodyIsDefault() ? undefined : { ...body },
    tee: teeSnapshot(),
  };
}
function snapshotLook(name) {
  return { name, date: Date.now(), thumb: lookThumb(), ...snapshotState(), scene: snapshotScene() };
}
// Ambiance (light, effects, rendering), décor, World scene and VTuber settings: kept with a saved
// look only, not in the undo steps nor in the looks of the World actors
function snapshotScene() {
  return {
    light: world.lightData(),
    fx: Object.fromEntries(Object.entries(fxState).map(([k, f]) => [k, { ...f }])),
    style: $('style').value,
    bg: $('bg').value,
    shadow: $('shadow').checked,
    world: world.sceneData(),
    vtuber: window.__viewer.vtuber?.get(),
  };
}
async function restoreScene(s) {
  if (!s) return; // looks saved before these settings: the scene stays as it is
  if (s.style && s.style !== $('style').value) pickOption('style', s.style);
  if (s.bg) { pickOption('bg', s.bg); }
  if (typeof s.shadow === 'boolean') { $('shadow').checked = s.shadow; applyBackground(); }
  if (s.fx) {
    for (const [k, f] of Object.entries(fxState)) Object.assign(f, { on: false }, s.fx[k]);
    applyFx();
    buildFx();
  }
  world.setLight(s.light);
  if (s.vtuber) window.__viewer.vtuber?.set(s.vtuber);
  if (s.world) await world.loadScene(s.world);
  markDirty();
}
const findItem = (ref) => {
  const tee = teeFind(manifest.characters, ref);
  if (tee) return tee;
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
  // looks saved before hair accessories were listed with the hats (tools/hat_split.py)
  if (want.hair?._slot === 'hat') { if (!want.hat) want.hat = want.hair; delete want.hair; }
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
  setIris(look.iris);
  setSkin(look.skin || null);
  polish.hex = look.polish || null; polish.amount.value = look.polish ? 1 : 0;
  if (look.polish) hexToVec(polish.color.value, look.polish);
  marks.on = [...(look.marks?.on || [])];
  marks.band = look.marks?.band || marks.band;
  marks.tat = { ...(look.marks?.tat || {}) };
  marks.tadj = JSON.parse(JSON.stringify(look.marks?.tadj || {}));
  marks.ink = look.marks?.ink || marks.ink;
  Object.assign(makeup, { eyes: null, lips: null, blush: null, adj: {} }, JSON.parse(JSON.stringify(look.makeup || {})));
  await teeRestore(look.tee);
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
  if (!(await restoreState(look))) return;
  await restoreScene(look.scene);
  status(`Look « ${look.name} »`, false, UNDO_ACTION);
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
$('video').onclick = exportVideo;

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
    bodyFit(state.rig, false); // and the limbs kept out of a heavier body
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
        faceMotion(eye, mouth); // the makeup follows the lids and the lips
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
// back to the character as loaded: no pieces, colours, makeup, marks, T-shirt or silhouette.
// Locks are ignored; one undo step brings everything back.
$('reset-all').onclick = async () => {
  if (!state || history.busy) return;
  clearTimeout(history.timer);
  if (!pendingEquips) commit(); // the current look is the step to undo
  history.busy = true;
  try {
    eyeTint.linked = true;
    eyeTint.sides.forEach((t) => { t.amount.value = 0; });
    await restoreState({ char: state.char.folder });
  } catch (e) { fail(e); } finally { history.busy = false; }
  scheduleCommit();
  status('Remise à zéro', false, UNDO_ACTION);
};
// a random set of piercings: 1 to 5 spots, each with an allowed jewel and side
// (ears only when something covers the face: a mask, the jewels would poke through it)
function randomPiercings(face = true) {
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  const ids = PIERCING_SPOTS.filter((d) => face || d[2] === 'Oreille').map((d) => d[0]).sort(() => Math.random() - 0.5).slice(0, 1 + Math.floor(Math.random() * 5));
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
    const k = x.userData.noTint ? null : x.userData.tintKey;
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
  setIris(chance(0.35) ? { style: pick(IRIS_STYLES)[0], pupil: 0.8 + Math.round(Math.random() * 8) / 20, glints: true, accent: chance(0.5) ? pick(IRIS_ACCENTS)[1] : null } : null);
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
// what a game item covers, from its names (Japanese and French): the random look leaves out what
// would clash with it (procedural glasses under goggles, ears through a helmet...)
const ITEM_KIND = [
  ['eyewear', /メガネ|めがね|眼鏡|グラス|ゴーグル|lunettes|goggle|monocle/i],
  ['eyes', /眼帯|アイパッチ|目隠し|アイマスク|cache-œil|bandeau|masque pour les yeux|masque de sommeil/i],
  ['mask', /マスク|masque|仮面|お面/i],
  ['earrings', /イヤリング|ピアス|boucles? d'oreilles?|earring/i],
  ['ears', /耳|みみ|ミミ|oreilles/i],
];
function itemKinds(it) {
  if (!it) return new Set();
  const t = [it.name, it.fr, it.model].filter(Boolean).join(' ');
  const k = new Set(ITEM_KIND.filter(([, re]) => re.test(t)).map(([id]) => id));
  if (k.has('eyes')) k.delete('mask'); // an eye mask leaves the mouth and cheeks bare
  return k;
}
// marks, stickers and tattoos: a few, now and then (none on a masked face)
function randomMarks(faceBare) {
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  const chance = (p) => Math.random() < p;
  const some = (list, n) => [...list].sort(() => Math.random() - 0.5).slice(0, n);
  const faceMarks = MARKS.filter((m) => m.zone === 'face'), bodyMarks = MARKS.filter((m) => m.zone === 'body');
  marks.on = [
    ...(faceBare && chance(0.45) ? some(faceMarks, 1 + Math.floor(Math.random() * 2)) : []),
    ...(chance(0.2) ? some(bodyMarks, 1 + Math.floor(Math.random() * 2)) : []),
  ].map((m) => m.id);
  marks.band = pick(BAND_STYLES).id;
  marks.tat = {};
  marks.tadj = {};
  if (chance(0.35)) {
    const pool = TATTOOS.filter((t) => t.zone !== 'full' && (faceBare || t.zone !== 'face'));
    for (const t of some(pool, 1 + Math.floor(Math.random() * 3))) marks.tat[t.id] = t.side ? pick(t.side === 'LR' ? ['L', 'R', 'LR'] : [t.side, 'LR']) : true;
  } else if (chance(0.05)) {
    const t = pick(TATTOOS.filter((x) => x.zone === 'full'));
    marks.tat[t.id] = true;
  }
  marks.ink = pick(INKS)[1];
}
$('random').onclick = async () => {
  if (!state) return;
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  const chance = (p) => Math.random() < p;
  const slots = SLOT_ORDER.filter((s) => !PROC_SLOTS.includes(s) && !keep(s));
  // how often each game slot is filled (else left empty)
  const FILL = { hair: 0.85, hat: 0.45, face: 0.35, face_acc: 0.4, top: 0.95, bottom: 0.95, shoes: 0.9, gloves: 0.4, tights: 0.3, back: 0.4, accessory: 0.35 };
  const picks = {};
  for (const slot of slots) {
    const groups = modelGroups(slot, '').filter((g) => !g[0].tee);
    if (groups.length) picks[slot] = chance(FILL[slot] ?? 0.5) ? pick(pick(groups)) : null;
  }
  const worn = (slot) => (slot in picks ? picks[slot] : state.equipped[slot]?.item) || null;
  // a hat flagged "hides the hair" (!HA, wigs) brings its own hair: with a hairstyle on, two
  // heads of hair would show (the hairstyle steps aside). Such hats are drawn only when no
  // hairstyle is worn; otherwise a hat that keeps the hair.
  // a kept hat that hides the hair: no hairstyle under it, it would not show
  if (keep('hat') && state.equipped.hat?.item.hides?.includes('ha') && 'hair' in picks) picks.hair = null;
  const hair = worn('hair');
  if (picks.hat && hair && picks.hat.hides?.includes('ha')) {
    const keeps = modelGroups('hat', '').filter((g) => !g[0].hides?.includes('ha'));
    picks.hat = keeps.length ? pick(pick(keeps)) : null;
  }
  // one thing over the eyes / the face at a time: goggles on the hat and a face accessory that
  // also covers the eyes clash
  const hatK = itemKinds(worn('hat'));
  if ('face_acc' in picks && picks.face_acc) {
    const k = itemKinds(picks.face_acc);
    if ((hatK.has('eyewear') || hatK.has('mask')) && (k.has('eyewear') || k.has('eyes') || k.has('mask'))) picks.face_acc = null;
  }
  await Promise.all(Object.entries(picks).map(([slot, item]) => equip(slot, item, false))).catch(fail);
  // what the game pieces now cover, for the accessories made here
  const kinds = new Set(['hat', 'face_acc', 'face'].flatMap((s) => [...itemKinds(state.equipped[s]?.item)]));
  const masked = kinds.has('mask');
  const hat = state.equipped.hat;
  const hatOn = !!hat && !bareHairHider(hat);
  const blocked = {
    glasses: kinds.has('eyewear') || kinds.has('eyes') || masked,
    ears: hatOn || kinds.has('ears'), // animal ears through a hat, or twice
    earrings: kinds.has('earrings'),
    bracelets: !!state.equipped.gloves, // a bangle sinks into a glove
  };
  // accessories made here (glasses, ears, earrings, piercings, bracelets), fitted on the new hair
  const ON = { glasses: 0.35, ears: 0.2, earrings: 0.55, piercings: 0.55, bracelets: 0.45 };
  for (const slot of PROC_SLOTS) {
    if (keep(slot)) { if (state.equipped[slot]) await equip(slot, state.equipped[slot].item, false).catch(fail); continue; }
    const groups = modelGroups(slot, '');
    const on = groups.length && !blocked[slot] && chance(ON[slot] ?? 0.5);
    if (on && slot === 'piercings') (state.adjust.piercings ||= {}).spots = randomPiercings(!masked);
    await equip(slot, on ? pick(pick(groups)) : null).catch(fail);
  }
  randomBody();
  randomColors();
  // makeup under a mask would print on nothing: off
  if (masked) for (const kind of ['eyes', 'lips', 'blush']) makeup[kind] = null;
  randomMarks(!masked);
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
// rebuilt once typing pauses, not on every key
let filterTimer = 0;
$('filter').oninput = () => { clearTimeout(filterTimer); filterTimer = setTimeout(() => { buildChips(); buildItems(); }, 120); };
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
    if (recording) recording.cancel = true;
    else if (!$('export').hidden) toggleExport(false);
    else if (!$('help').hidden) toggleHelp(false); else setPhoto(false);
    return;
  }
  const t = e.target;
  if (['INPUT', 'SELECT', 'TEXTAREA'].includes(t.tagName) && t.type !== 'range' && t.type !== 'checkbox') return;
  if (!state || recording) return;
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
  else if (/^(Digit|Numpad)[123]$/.test(e.code) && !e.ctrlKey && !e.metaKey && !e.altKey) pickOption('view', ['full', 'bust', 'face'][+e.code.slice(-1) - 1]); // physical keys: AZERTY too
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
  // items of the other regional clients (US, TH, EU, KR, TW) missing from JP 987 (tools/build_region_items.py)
  const regionItems = await json('../data/region_items/variants.json');
  for (const [k, v] of Object.entries(regionItems.textures || {})) manifest.textures[k] ||= v;
  // hats and hair accessories without the copy of the default hair they carry (tools/hat_split.py):
  // worn over any hairstyle; the hair-slot ones left with no hair are listed with the hats
  const split = await json('../data/hair/hat_split.json');
  // items still carrying a whole head of hair once split (tools/audit_hair.py: twin tails sold as
  // hats, kanzashi with their bun...): worn over another hairstyle they showed two. Kept as the
  // game made them, as wigs: they hide the hair, and a hairstyle steps aside (refreshVisibility).
  const wigs = await json('../data/hair/hair_audit.json').catch(() => ({}));
  for (const c of manifest.characters) {
    const sp = split[c.folder] || {};
    const wig = wigs[c.folder] || {};
    const moved = new Set();
    for (const slot of ['hat', 'hair']) {
      for (const it of c.slots[slot] || []) {
        const key = it.model.toLowerCase();
        if (key in wig) {
          const h = (it.hides || []).map((x) => x.toLowerCase());
          if (!h.includes('ha')) it.hides = [...(it.hides || []), 'ha', ...(c.base.hb ? ['hb'] : [])];
          it.wig = true;
          continue;
        }
        const e = sp[key];
        if (!e) continue;
        if (e.glb) { it.glb = e.glb; it.stripped = true; }
        it.hides = e.hides;
        if (slot === 'hair' && e.acc) { it.replaces = null; it.fromHair = true; moved.add(it.model.toLowerCase()); }
      }
    }
    if (moved.size) {
      (c.slots.hat ||= []).push(...c.slots.hair.filter((it) => moved.has(it.model.toLowerCase())));
      c.slots.hair = c.slots.hair.filter((it) => !moved.has(it.model.toLowerCase()));
    }
    // no shorter cuts of what is no longer a hairstyle
    if (cuts[c.folder]) cuts[c.folder] = cuts[c.folder].filter((v) => !moved.has(v.model.split('~')[0].toLowerCase()));
  }
  // masks with the face of another character (Coo, Erika, Cecilia... Ika Musume): left out
  const OTHER_FACE = /fc_a_z(2[3-5]|2[7-9]|3[0-3]|36)$/i;
  for (const c of manifest.characters) {
    if (c.slots.face_acc) c.slots.face_acc = c.slots.face_acc.filter((it) => !OTHER_FACE.test(it.model));
    if (cuts[c.folder]?.length) (c.slots.hair ||= []).push(...cuts[c.folder]);
    for (const [slot, list] of Object.entries(regionItems.items?.[c.folder] || {})) (c.slots[slot] ||= []).push(...list);
    for (const [slot, list] of Object.entries(clothes.items?.[c.folder] || {})) (c.slots[slot] ||= []).push(...list);
    for (const slot of PROC_SLOTS) c.slots[slot] = procItems(slot);
    for (const [slot, list] of Object.entries(c.slots)) for (const it of list) { it._owner = c.folder; it._slot = slot; }
    // custom print T-shirt (tee.js), on the character's base top
    { const t = teeItem(c); if (t) (c.slots.top ||= []).unshift(t); }
    if (Array.isArray(combos)) (c.slots.hair ||= []).push(...combos.map(({ owner, over, texture_url, ...it }) => ({ ...it, _owner: owner, _slot: 'hair', combo: true, replaces: over ? undefined : 'ha', hides: over ? [] : ['hb'] })));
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
const blink = { frames: null, eye: 0, mouth: 0, shownMouth: 0, seq: [], next: 0, t: 0, hold: 0, off: false, cache: new Map(), worker: null, jobs: new Map(), id: 0 };
// talking mouth (VTuber mode): 0 closed .. 3 wide, kept through the blinks
function setMouth(mouth) {
  blink.mouth = mouth;
  if (blink.frames) blinkShow(Math.max(0, blink.eye), mouth);
}
Object.assign(window.__viewer, { setMouth, blinkShow: (e) => blinkShow(e) });
// the VTuber mode panel (Ambiance tab): microphone or audio file -> mouth
import('./vtuber.js?v=5').then((m) => m.initVtuber(window.__viewer)).catch((e) => console.warn('mode VTuber :', e));
// one blink: [eye frame, ms it stays] (just under whole frames at 60 Hz). The lids drop fast,
// stay shut a moment and come up slower, easing out: evenly timed down and up, the blink read
// as mechanical
const BLINK = [[2, 30], [4, 30], [5, 60], [4, 30], [3, 30], [2, 30], [1, 45], [0, 90]];

function faceFrames(folder, tex) {
  const key = folder + '/' + tex;
  if (!blink.cache.has(key)) {
    blink.cache.set(key, (async () => {
      const found = findTexture(tex, folder);
      if (!found) return null;
      const bytes = await fetch(url(found[0])).then((r) => (r.ok ? r.arrayBuffer() : null));
      if (!bytes) return null;
      if (!blink.worker) {
        blink.worker = new Worker(new URL('./faces.js?v=12', import.meta.url));
        blink.worker.onmessage = (e) => { const j = blink.jobs.get(e.data.id); blink.jobs.delete(e.data.id); j?.(e.data); };
      }
      const id = ++blink.id;
      const r = await new Promise((res) => { blink.jobs.set(id, res); blink.worker.postMessage({ id, folder, bytes, eyes: IRIS_SHAPES[folder] }, [bytes]); });
      if (r.error) { console.warn('clignement :', r.error); return null; }
      if (!r.result) return null;
      const { info, base, eyes, lids, mouths } = r.result;
      const toCanvas = (d) => {
        const c = document.createElement('canvas');
        c.width = c.height = info.size;
        c.getContext('2d').putImageData(new ImageData(d, info.size, info.size), 0, 0);
        return c;
      };
      return { info: { ...info, tex }, base: toCanvas(base), eyes: eyes.map(toCanvas), lids: lids.map(toCanvas), mouths: mouths.map(toCanvas) };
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
  // lids: black silhouettes of the lids (lid and lash line, faces.js), drawn over the iris mask:
  // they take the recolour and the drawn iris off
  const { info, base, eyes, lids, mouths } = fr;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = info.size;
  blink.frames = { info, tex: info.tex.toLowerCase(), base, eyes, mouths, lids, canvas, ctx: canvas.getContext('2d'), iris: new Map() };
  blink.eye = -1;
  blinkShow(0);
  updateIrisArt(); // the game iris colour, measured on the face without lids
}

// draws the eyes at a closure (0 open .. 5 closed) and the mouth at an opening (0 closed .. 3 wide,
// set by the VTuber mode, vtuber.js) and points the face materials at the canvas
function blinkShow(eye, mouth = blink.mouth) {
  const f = blink.frames;
  mouth = Math.min(mouth || 0, f?.mouths?.length || 0);
  if (!f || (eye === blink.eye && mouth === blink.shownMouth)) return;
  blink.eye = eye;
  blink.shownMouth = mouth;
  f.ctx.drawImage(f.base, 0, 0);
  if (eye) f.ctx.drawImage(f.eyes[eye - 1], 0, 0);
  if (mouth) f.ctx.drawImage(f.mouths[mouth - 1], 0, 0);
  faceMotion(eye, mouth); // the eyeshadow follows the lid, the lipstick the lips
  irisStyle.lid.value = eye ? 1 : 0;
  // the materials are looked up again each time: a render style change rebuilds them
  state.root.traverse((o) => {
    if (!o.isMesh) return;
    for (const m of [].concat(o.material)) {
      if (!m.map || (m.userData.texName || '').toLowerCase() !== f.tex) continue;
      // a skin piece wearing the tights texture (applyTights: same skin atlas, the face included):
      // writing the frames into it replaced the cached tights image with bare skin, for good
      if (m.userData.skinMap && m.map !== m.userData.skinMap) continue;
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
        // redrawn at the frames' size and softened by half a game texel: the shader's thresholds
        // then cut a smooth outline instead of the staircase of the game mask (128 px), and the
        // lids keep their own drawn edge
        const c = document.createElement('canvas');
        c.width = c.height = Math.max(f.info.size, orig.width);
        ir = { orig, canvas: c, ctx: c.getContext('2d'), clean: cleanIrisMask(orig, c.width, 0.5 * c.width / orig.width, IRIS_SHAPES[state.char.folder]) };
        f.iris.set(it, ir);
        it.image = c;
        it.userData.px.value = 1 / orig.width;
        it.dispose();
      }
      const n = ir.canvas.width;
      ir.ctx.clearRect(0, 0, n, n);
      ir.ctx.drawImage(ir.clean, 0, 0);
      // the lid silhouette, and again a pixel lower: the antialiased lower edge of the lash line
      // let a hairline of the game iris through
      if (eye) for (const dy of [0, 1]) ir.ctx.drawImage(f.lids[eye - 1], 0, dy * n / f.info.size, n, n);
      it.needsUpdate = true;
    }
  });
  markDirty();
}

// The game mask at n px, softened by `blur` px (the shader's thresholds then cut a smooth outline,
// not the staircase of the 128 px mask), with a clean eye opening in blue: per eye, the top and
// the bottom of the game's opening fitted by smooth curves and filled, antialiased. The drawn iris
// and the redrawn white of the eye stop on it: the game opening, blurred, bled onto the skin.
function cleanIrisMask(orig, n, blur, eyes) {
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.filter = `blur(${blur}px)`;
  g.drawImage(orig, 0, 0, n, n);
  g.filter = 'none';
  const img = g.getImageData(0, 0, n, n), d = img.data;
  const o = document.createElement('canvas');
  o.width = o.height = n;
  const og = o.getContext('2d', { willReadFrequently: true });
  og.fillStyle = '#000';
  og.fillRect(0, 0, n, n);
  og.fillStyle = '#fff';
  for (const [u, v, rx, ry] of eyes || []) {
    const xs = [], tops = [], bots = [];
    const xa = Math.max(0, Math.floor((u - 3 * rx) * n)), xb = Math.min(n - 1, Math.ceil((u + 3 * rx) * n));
    const ya = Math.max(0, Math.floor((v - 3.5 * ry) * n)), yb = Math.min(n - 1, Math.ceil((v + 3.5 * ry) * n));
    for (let x = xa; x <= xb; x++) {
      let t = -1, b = -1;
      for (let y = ya; y <= yb; y++) if (d[(y * n + x) * 4 + 2] >= 128) { if (t < 0) t = y; b = y; }
      if (t >= 0 && b - t >= 1) { xs.push(x + 0.5); tops.push(t); bots.push(b + 1); }
    }
    if (xs.length < 6) continue;
    const ft = polyFit(xs, tops, 4), fb = polyFit(xs, bots, 4);
    const x0 = xs[0] - 0.5, x1 = xs[xs.length - 1] + 0.5, pts = [];
    for (let x = x0; x <= x1; x += 1) pts.push([x, ft(x)]);
    for (let x = x1; x >= x0; x -= 1) pts.push([x, Math.max(ft(x), fb(x))]);
    // softened by about a game texel, like the face around it (a razor edge read as a sticker),
    // but by no more than a fifth of the opening's height: Max's slit, two texels high, blurred
    // whole, never reached full and his iris showed at half strength
    let hs = 0;
    for (let k = 0; k < xs.length; k++) hs += Math.max(0, fb(xs[k]) - ft(xs[k]));
    og.filter = `blur(${Math.min(2 * blur, hs / xs.length / 5)}px)`;
    og.beginPath();
    pts.forEach(([x, y], k) => (k ? og.lineTo(x, y) : og.moveTo(x, y)));
    og.closePath();
    og.fill();
  }
  og.filter = 'none';
  if (!eyes?.length) og.drawImage(c, 0, 0); // no eyes known: keep the game opening
  const od = og.getImageData(0, 0, n, n).data;
  for (let i = 0; i < n * n; i++) d[i * 4 + 2] = od[i * 4 + (eyes?.length ? 0 : 2)];
  g.putImageData(img, 0, 0);
  return c;
}
// least squares polynomial of degree deg through (xs, ys), as a function (centred x)
function polyFit(xs, ys, deg) {
  const n = xs.length, xm = xs.reduce((a, b) => a + b, 0) / n;
  const xsc = Math.max(1, ...xs.map((x) => Math.abs(x - xm))), m = Math.min(deg, n - 1) + 1;
  const A = Array.from({ length: m }, () => new Float64Array(m + 1));
  for (let i = 0; i < n; i++) {
    const t = (xs[i] - xm) / xsc, p = [1];
    for (let j = 1; j < 2 * m; j++) p.push(p[j - 1] * t);
    for (let r = 0; r < m; r++) { for (let k = 0; k < m; k++) A[r][k] += p[r + k]; A[r][m] += p[r] * ys[i]; }
  }
  for (let col = 0; col < m; col++) {
    let piv = col;
    for (let r = col + 1; r < m; r++) if (Math.abs(A[r][col]) > Math.abs(A[piv][col])) piv = r;
    [A[col], A[piv]] = [A[piv], A[col]];
    const dv = A[col][col] || 1e-12;
    for (let k = col; k <= m; k++) A[col][k] /= dv;
    for (let r = 0; r < m; r++) if (r !== col) { const f = A[r][col]; for (let k = col; k <= m; k++) A[r][k] -= f * A[col][k]; }
  }
  return (x) => { const t = (x - xm) / xsc; let v = 0, p = 1; for (let j = 0; j < m; j++) { v += A[j][m] * p; p *= t; } return v; };
}

function blinkTick(now) {
  if (!blink.frames || blink.off) return;
  if (!blink.seq.length && now > blink.next) {
    blink.seq = Math.random() < 0.15 ? [...BLINK, ...BLINK] : [...BLINK]; // now and then a double blink
    blink.next = now + 2000 + Math.random() * 4000;
  }
  if (blink.seq.length && now - blink.t >= blink.hold) {
    const [eye, ms] = blink.seq.shift();
    blink.t = now;
    blink.hold = ms;
    blinkShow(Math.min(eye, blink.frames.eyes.length));
  }
}

// one frame: animation, screen (skipped while hidden) and Spout output
function step(now, screen = true) {
  if (recording) return; // exportVideo draws the frames itself
  const mirror = screen && spout.on && perf.spoutScreen === 'mirror' && spout.rendered > 0;
  const drawScreen = screen && !mirror && screenWanted(now);
  // no frame to draw (frame cap on a fast display, idle, hidden): skip the animation work, the
  // clock carries the elapsed time to the next drawn frame
  if (!drawScreen && !spout.on) { controls.update(); return; }
  const dt = Math.min(clock.getDelta(), 0.25);
  if (state?.mixer) { crossfadeLoop(); bodyRestore(state.rig); state.mixer.update(dt); ownerHairPose(); bodyStretch(state.rig); if (bodyJiggle(state.rig, dt)) markDirty(); }
  window.__viewer.afterAnim?.(dt); // webcam body tracking (bodytrack.js), over the animation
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
  if (drawScreen) {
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

