// World mode: several characters in one scene, and a lighting editor.
//
// Characters: the dressed character of the editor is copied into the scene as an "actor": its own
// skeleton, animation mixer and silhouette stretch, its own geometry where the bust changed it, and
// materials whose colour uniforms (tints, skin, eyes, polish, skin marks) are frozen at the time of
// the copy. The editor can then dress the next character; an actor can be loaded back into the
// editor and replaced by the new version. Actors are placed with the panel or dragged on the ground.
//
// Lighting: the presets of the Ambiance tab become an editable rig (sky / ground light, key light
// with the shadow, fill, rim, each with colour, intensity, direction) plus coloured point lights.
import * as THREE from 'three';
import { bodyRestore, bodyStretch, bodyFitClone } from './body.js?v=22';

const WORLD_KEY = 'pangya-closet.world';
const LIGHT_KEY = 'pangya-closet.lighting';
const MAX_POINTS = 6;
const HELPERS = 1; // layer of the selection ring and the light bulbs (screen only)
const DIRS = [['sun', 'Principale', 'porte l\'ombre'], ['fill', 'Remplissage', 'adoucit les ombres'], ['rim', 'Contour', 'détache la silhouette du fond']];
const PRESET_LABELS = { day: 'Journée', golden: 'Golden hour', studio: 'Studio', backlight: 'Contre-jour', night: 'Nuit', neon: 'Néon' };
const hex = (n) => '#' + new THREE.Color(n).getHexString();
const rad = THREE.MathUtils.degToRad;
const read = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode / full */ } };

// ---------- frozen copies of the materials ----------
const isCanvas = (img) => (typeof HTMLCanvasElement !== 'undefined' && img instanceof HTMLCanvasElement)
  || (typeof OffscreenCanvas !== 'undefined' && img instanceof OffscreenCanvas);
function freezeValue(v, texCache) {
  if (v === null || typeof v !== 'object') return v;
  if (v.isTexture) {
    // painted textures (skin marks atlas) are redrawn for the next look: keep a copy of the pixels
    if (!isCanvas(v.image)) return v;
    if (!texCache.has(v)) {
      const c = document.createElement('canvas');
      c.width = v.image.width; c.height = v.image.height;
      c.getContext('2d').drawImage(v.image, 0, 0);
      const t = v.clone();
      t.source = new THREE.Source(c);
      t.needsUpdate = true;
      texCache.set(v, t);
    }
    return texCache.get(v);
  }
  if (Array.isArray(v)) return v.map((x) => freezeValue(x, texCache));
  return typeof v.clone === 'function' ? v.clone() : v;
}
// the shader code of the original, with every uniform it adds replaced by a copy of today's value
function freezeShader(orig, texCache) {
  const probe = { uniforms: {}, vertexShader: '', fragmentShader: '', defines: {} };
  try { orig(probe); } catch { return orig; }
  const frozen = Object.fromEntries(Object.entries(probe.uniforms).map(([k, u]) => [k, { value: freezeValue(u.value, texCache) }]));
  return (sh, r) => { orig(sh, r); Object.assign(sh.uniforms, frozen); };
}
function cloneMaterial(m, cache, texCache) {
  if (cache.has(m)) return cache.get(m);
  const ud = m.userData;
  m.userData = {}; // Material.copy serialises userData (textures included)
  const c = m.clone();
  m.userData = ud;
  c.userData = { ...ud };
  if (m.onBeforeCompile !== THREE.Material.prototype.onBeforeCompile) {
    c.onBeforeCompile = freezeShader(m.onBeforeCompile, texCache);
    c.customProgramCacheKey = m.customProgramCacheKey;
  }
  cache.set(m, c);
  return c;
}
// another shading style for a frozen material (the Rendu setting of the Ambiance tab)
function restyle(m, style, toonRamp) {
  const p = { side: m.side, map: m.map, alphaMap: m.alphaMap, alphaTest: m.alphaTest, color: m.color, vertexColors: m.vertexColors,
    transparent: m.transparent, opacity: m.opacity, depthWrite: m.depthWrite };
  const n = style === 'toon' ? new THREE.MeshToonMaterial({ ...p, gradientMap: toonRamp })
    : style === 'flat' ? new THREE.MeshBasicMaterial(p)
    : new THREE.MeshLambertMaterial(p);
  n.userData = m.userData;
  n.onBeforeCompile = m.onBeforeCompile;
  n.customProgramCacheKey = m.customProgramCacheKey;
  return n;
}

// copy of a character holder: own bones, skeletons, materials; geometry shared unless deformed
function cloneCharacter(holder) {
  const stash = new Map();
  holder.traverse((o) => { stash.set(o, o.userData); o.userData = {}; }); // Object3D.copy serialises userData
  let copy;
  try { copy = holder.clone(true); } finally { holder.traverse((o) => { o.userData = stash.get(o); }); }
  const pairs = new Map();
  const walk = (a, b) => { pairs.set(a, b); a.children.forEach((c, i) => walk(c, b.children[i])); };
  walk(holder, copy);
  const matCache = new Map(), texCache = new Map();
  for (const [src, dst] of pairs) {
    if (!dst.isMesh) continue;
    dst.material = Array.isArray(src.material) ? src.material.map((m) => cloneMaterial(m, matCache, texCache)) : cloneMaterial(src.material, matCache, texCache);
    // the bust rewrites the positions of its own geometry copy in place
    if (src.userData.bustGeo || src.userData.ownGeo) { dst.geometry = src.geometry.clone(); dst.userData.ownGeo = true; }
    // the breast spring of a male chest (body.js) moves only the live character: at rest here
    dst.morphTargetInfluences?.fill(0);
    if (src.isSkinnedMesh) {
      const bones = src.skeleton.bones.map((b) => pairs.get(b) || b);
      dst.bind(new THREE.Skeleton(bones, src.skeleton.boneInverses.map((x) => x.clone())), src.bindMatrix);
    }
  }
  return { copy, pairs, owned: { geometries: [...pairs.values()].filter((d) => d.userData.ownGeo).map((d) => d.geometry), materials: [...matCache.values()], textures: [...texCache.values()] } };
}

export function createWorld(ctx) {
  const { scene, camera, controls, renderer, LIGHTS, rig, ground, $ } = ctx;
  const { hemi, sun, fill, rim } = ctx.lights;
  const DIR_LIGHTS = { sun, fill, rim };
  camera.layers.enable(HELPERS);

  // ---------- lighting ----------
  const fromPreset = (name) => {
    const L = LIGHTS[name] || LIGHTS.day;
    const dir = ([color, intensity, [x, y, z]]) => ({
      color: hex(color), intensity,
      az: Math.round(THREE.MathUtils.radToDeg(Math.atan2(x, z))),
      el: Math.round(THREE.MathUtils.radToDeg(Math.atan2(y, Math.hypot(x, z)))),
    });
    return { preset: name, custom: false, master: 1, sky: hex(L.sky), ground: hex(L.ground), hemi: L.hemi,
      dirs: { sun: dir(L.sun), fill: dir(L.fill), rim: dir(L.rim) }, points: [] };
  };
  const savedLight = read(LIGHT_KEY);
  let light = savedLight?.custom ? Object.assign(fromPreset(savedLight.preset), savedLight) : fromPreset($('light')?.value);
  const points = []; // { light, bulb }
  const bulbGeo = new THREE.SphereGeometry(1, 16, 12);
  let saveLightTimer = 0;
  const saveLight = () => { clearTimeout(saveLightTimer); saveLightTimer = setTimeout(() => write(LIGHT_KEY, light), 300); };

  function applyLighting() {
    const k = light.master;
    hemi.color.set(light.sky); hemi.groundColor.set(light.ground); hemi.intensity = light.hemi * k;
    const dist = 2.4 * rig.h;
    for (const [id, obj] of Object.entries(DIR_LIGHTS)) {
      const d = light.dirs[id];
      obj.color.set(d.color);
      obj.intensity = d.intensity * k;
      const az = rad(d.az), el = rad(d.el);
      // x right, y up, z toward the default camera
      obj.position.copy(rig.center).add(new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).multiplyScalar(dist));
      obj.target.position.copy(rig.center);
      obj.target.updateMatrixWorld();
    }
    // point lights: a change of their count recompiles the materials, so they are only added or removed here
    while (points.length > light.points.length) {
      const p = points.pop();
      p.light.removeFromParent(); p.bulb.removeFromParent(); p.light.dispose(); p.bulb.material.dispose();
    }
    while (points.length < light.points.length) {
      const pl = new THREE.PointLight(0xffffff, 1, 0, 2);
      const bulb = new THREE.Mesh(bulbGeo, new THREE.MeshBasicMaterial({ color: 0xffffff }));
      bulb.layers.set(HELPERS);
      scene.add(pl, bulb);
      points.push({ light: pl, bulb });
    }
    const floor = rig.box ? rig.box.min.y : 0;
    light.points.forEach((p, i) => {
      const { light: pl, bulb } = points[i];
      pl.color.set(p.color);
      // inverse-square falloff: intensities are given for a character one unit tall
      pl.intensity = p.intensity * k * rig.h * rig.h;
      pl.position.set(rig.center.x + p.x * rig.h, floor + p.y * rig.h, rig.center.z + p.z * rig.h);
      bulb.position.copy(pl.position);
      bulb.scale.setScalar(0.035 * rig.h);
      bulb.material.color.set(p.color);
    });
    ctx.markDirty();
  }
  function setPreset(name) {
    light = fromPreset(name);
    write(LIGHT_KEY, null);
    applyLighting();
    syncPresetButtons();
    buildLightPanel();
  }
  function edited() {
    if (!light.custom) { light.custom = true; syncPresetButtons(); }
    applyLighting();
    saveLight();
  }
  function syncPresetButtons() {
    document.querySelectorAll('[data-for="light"] button').forEach((b) => b.classList.toggle('on', !light.custom && b.dataset.v === light.preset));
    const tag = $('light-custom');
    if (tag) tag.hidden = !light.custom;
  }

  // ---------- actors ----------
  const actors = [];
  let selected = null;
  let liveHolder = null;
  let liveShown = true;
  let busy = false;
  let seq = 0;
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 48), new THREE.MeshBasicMaterial({ color: 0x6c5cff, transparent: true, opacity: 0.85, depthTest: false }));
  ring.rotation.x = -Math.PI / 2;
  ring.renderOrder = 10;
  ring.layers.set(HELPERS);
  ring.visible = false;
  scene.add(ring);

  const charName = (folder) => ctx.shortName(ctx.manifest.characters.find((c) => c.folder === folder) || { name: folder });
  const worldBox = (a) => a.box.clone().applyMatrix4(a.group.matrixWorld);
  function placeRing() {
    ring.visible = !!selected;
    if (!selected) return;
    selected.group.updateMatrixWorld(true);
    const b = worldBox(selected);
    ring.position.set(selected.group.position.x, (rig.box ? rig.box.min.y : b.min.y) + 0.004 * rig.h, selected.group.position.z);
    ring.scale.setScalar(Math.max(b.max.x - b.min.x, b.max.z - b.min.z) * 0.42);
  }

  // the editor's character, as a new actor
  function addFromLive(opts = {}) {
    const st = ctx.getState();
    if (!st || !liveHolder) return Promise.resolve(null);
    return makeActor({ holder: liveHolder, root: st.root, rig: st.rig, char: st.char, live: st.action, look: opts.look || ctx.snapshot() }, opts);
  }
  // an exact copy of an actor (frozen colours included)
  function duplicate(a) {
    const d = actorData(a);
    return makeActor({ holder: a.group.children[0], root: a.root, rig: a.rig, char: a.char, live: a.action, look: a.look },
      { ...d, name: a.name, x: d.x + (a.box.max.y - a.box.min.y) * 0.55 * a.group.scale.x });
  }

  async function makeActor(src, opts) {
    const { copy, pairs, owned } = cloneCharacter(src.holder);
    copy.visible = true;
    copy.position.set(0, 0, 0);
    const group = new THREE.Group();
    group.add(copy);
    // bounds in the actor's own frame (group at the origin), a little wider for the animation
    group.updateMatrixWorld(true);
    const box = new THREE.Box3();
    copy.traverse((o) => { if (o.isSkinnedMesh && o.visible) box.expandByObject(o, true); });
    if (box.isEmpty()) box.setFromObject(copy);
    const h = box.max.y - box.min.y;
    box.expandByVector(new THREE.Vector3(0.12 * h, 0.02 * h, 0.12 * h));
    const root = pairs.get(src.root);
    const actor = {
      id: ++seq, group, box, owned, root, char: src.char,
      name: opts.name || charName(src.char.folder),
      look: src.look,
      mixer: new THREE.AnimationMixer(root),
      // silhouette: the stretched bones push their children after the animation, as in the editor
      rig: { stretch: (src.rig?.stretch || []).filter((s) => pairs.has(s.obj)).map((s) => ({
        obj: pairs.get(s.obj), a: s.a, l: s.l, before: s.before.clone(), after: s.after ? s.after.clone() : null })),
        fit: bodyFitClone(src.rig?.fit, pairs) },
      clips: [], clip: null, action: null, speed: 1, offset: 0, paused: false,
    };
    // position: given, else next to the others
    if (opts.x !== undefined) {
      group.position.set(opts.x, 0, opts.z);
      group.rotation.y = rad(opts.rot || 0);
      group.scale.setScalar(opts.scale || 1);
    } else {
      const step = 0.55 * h;
      const taken = (x) => actors.some((a) => Math.abs(a.group.position.x - x) < step * 0.7 && Math.abs(a.group.position.z) < step)
        || (liveShown && Math.abs(x) < step * 0.7);
      let n = 0, x = 0;
      while (taken(x) && n < 40) { n++; x = (n % 2 ? 1 : -1) * Math.ceil(n / 2) * step; }
      group.position.set(x, 0, 0);
    }
    scene.add(group);
    actors.push(actor);
    // animation: the editor's current one at the same moment, unless given
    actor.clips = await ctx.loadClips(src.char).catch(() => []);
    const live = src.live;
    const name = opts.clip !== undefined ? opts.clip : live ? live.getClip().name : null;
    actor.speed = opts.speed ?? (live ? live.timeScale : 1);
    actor.paused = opts.paused ?? (live ? live.paused : false);
    playActor(actor, name, opts.time ?? (live ? live.time : 0));
    select(actor);
    refit();
    save();
    return actor;
  }

  function restyleActor(actor, style) {
    const map = new Map();
    actor.group.traverse((o) => {
      if (!o.isMesh) return;
      const swap = (m) => { if (!map.has(m)) map.set(m, restyle(m, style, ctx.toonRamp())); return map.get(m); };
      o.material = Array.isArray(o.material) ? o.material.map(swap) : swap(o.material);
    });
    map.forEach((n, m) => m.dispose());
    actor.owned.materials = [...map.values()];
  }

  function playActor(actor, clipName, time = 0) {
    actor.mixer.stopAllAction();
    actor.action = null;
    actor.clip = clipName;
    const clip = clipName ? actor.clips.find((c) => c.name === clipName) : null;
    if (clipName && !clip && ctx.borrowClip) {
      // a clip this character does not have: borrowed from another one (main.js), then played
      ctx.bindPose(actor.root, actor.char).then(() => { bodyStretch(actor.rig); ctx.markDirty(); });
      ctx.borrowClip(actor.char, clipName).then((c) => {
        if (!c || actor.clip !== clipName || !actors.includes(actor)) return;
        if (!actor.clips.includes(c)) actor.clips.push(c);
        playActor(actor, clipName, time);
        if (selected === actor) buildActorPanel();
      }).catch(ctx.fail);
      ctx.markDirty();
      return;
    }
    if (clip?.userData?.donor) ctx.bindPose(actor.root, actor.char); // bones it does not key: bind pose
    if (clip) {
      const a = actor.mixer.clipAction(clip);
      a.reset();
      a.setLoop(THREE.LoopRepeat, Infinity);
      a.timeScale = actor.speed;
      a.play();
      a.time = time % (clip.duration || 1);
      a.paused = actor.paused;
      actor.action = a;
      bodyRestore(actor.rig);
      actor.mixer.update(0);
      bodyStretch(actor.rig);
    } else {
      // T-pose: the bones of the skeleton file, then the silhouette's stretch
      ctx.bindPose(actor.root, actor.char).then(() => { bodyStretch(actor.rig); ctx.markDirty(); });
    }
    ctx.markDirty();
  }

  function removeActor(actor) {
    const i = actors.indexOf(actor);
    if (i < 0) return;
    actors.splice(i, 1);
    actor.mixer.stopAllAction();
    actor.group.removeFromParent();
    actor.owned.geometries.forEach((g) => g.dispose());
    actor.owned.materials.forEach((m) => m.dispose());
    actor.owned.textures.forEach((t) => t.dispose());
    actor.group.traverse((o) => o.isSkinnedMesh && o.skeleton?.dispose()); // bone textures
    if (selected === actor) select(actors[Math.min(i, actors.length - 1)] || null);
    refit();
    save();
  }

  // the editor's character becomes this actor (same place, same animation)
  async function replaceFromLive(actor) {
    const keep = actorData(actor);
    delete keep.look;
    const i = actors.indexOf(actor);
    removeActor(actor);
    const next = await addFromLive({ ...keep, name: undefined });
    // back to its place in the list
    if (next && i >= 0) { actors.splice(actors.indexOf(next), 1); actors.splice(i, 0, next); buildActorPanel(); }
    ctx.status(`${next?.name || 'Perso'} mis à jour dans la scène`);
  }

  function select(actor) {
    selected = actor;
    placeRing();
    buildActorPanel();
    ctx.markDirty();
  }

  // ground, shadow and lights around everything in the scene
  function refit() {
    ctx.fitRig();
    placeRing();
    buildActorList();
  }
  function extendBox(box) {
    for (const a of actors) { a.group.updateMatrixWorld(true); box.union(worldBox(a)); }
    return box;
  }

  function setLiveShown(on) {
    liveShown = on;
    if (liveHolder) liveHolder.visible = on;
    refit();
    save();
  }
  function onLiveHolder(holder) {
    liveHolder = holder;
    holder.visible = liveShown;
  }

  function arrange(kind) {
    if (!actors.length) return;
    // spacing from the height (the bounds of a pose with open arms would space them out too much)
    const step = Math.max(...actors.map((a) => (a.box.max.y - a.box.min.y) * a.group.scale.x)) * 0.55;
    const n = actors.length + (liveShown ? 1 : 0);
    // places from left to right; the editor's character (which stays at the origin) takes the middle one
    const slots = [...Array(n).keys()];
    const mid = liveShown ? Math.floor((n - 1) / 2) : null;
    if (mid !== null) slots.splice(mid, 1);
    const R = step * Math.max(n, 2) * 0.6;
    const place = (j) => {
      const k = j - (n - 1) / 2;
      if (kind === 'arc') { const t = (k * step) / R; return [R * Math.sin(t), -R * (1 - Math.cos(t)), -t * 0.8]; }
      if (kind === 'rows') return [k * step * 0.75, (j - (mid ?? 0)) % 2 ? -step * 0.9 : 0, 0];
      return [k * step, 0, 0];
    };
    const [ox, oz] = mid !== null ? place(mid) : [0, 0];
    actors.forEach((a, i) => {
      const [x, z, r] = place(slots[i]);
      a.group.position.set(x - ox, 0, z - oz);
      a.group.rotation.y = r;
    });
    refit();
    buildActorPanel();
    save();
  }

  // ---------- saved scene ----------
  const actorData = (a) => ({
    name: a.name, look: a.look,
    x: +a.group.position.x.toFixed(4), z: +a.group.position.z.toFixed(4),
    rot: Math.round(THREE.MathUtils.radToDeg(a.group.rotation.y)), scale: +a.group.scale.x.toFixed(3),
    clip: a.clip, speed: a.speed, paused: a.paused, time: a.action ? +a.action.time.toFixed(3) : 0,
  });
  let saveTimer = 0;
  function save() {
    if (busy) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => write(WORLD_KEY, { liveShown, actors: actors.map(actorData) }), 400);
  }
  async function reload() {
    const saved = read(WORLD_KEY);
    if (!saved?.actors?.length || busy) return;
    busy = true;
    buildActorList();
    const back = ctx.snapshot();
    try {
      for (const [i, a] of saved.actors.entries()) {
        ctx.status(`Scène : ${a.name} (${i + 1}/${saved.actors.length})…`);
        if (!(await ctx.restore(a.look))) continue;
        await ctx.settle();
        await addFromLive(a);
      }
      await ctx.restore(back);
      setLiveShown(saved.liveShown ?? true);
    } finally {
      busy = false;
      buildActorList();
      buildActorPanel();
      save();
    }
    ctx.status(`Scène rechargée : ${actors.length} perso${actors.length > 1 ? 's' : ''}`);
    ctx.frameScene();
  }
  function clear() {
    [...actors].forEach(removeActor);
    select(null);
    save();
  }

  // ---------- picking and dragging in the view ----------
  const canvas = renderer.domElement;
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const hitAt = (e) => {
    const r = canvas.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
  };
  function pick(e) {
    hitAt(e);
    let best = null, bd = Infinity;
    const p = new THREE.Vector3();
    for (const a of actors) {
      if (ray.ray.intersectBox(worldBox(a), p)) {
        const d = p.distanceTo(ray.ray.origin);
        if (d < bd) { bd = d; best = a; }
      }
    }
    return best;
  }
  let drag = null;
  let down = null;
  canvas.addEventListener('pointerdown', (e) => {
    if (!ctx.isActive() || e.button !== 0 || document.body.classList.contains('photo')) return;
    down = { x: e.clientX, y: e.clientY };
    const a = pick(e);
    if (!a) return;
    // before OrbitControls: the drag moves the character, not the camera
    e.stopImmediatePropagation();
    e.preventDefault();
    if (selected !== a) select(a);
    // moves in screen space (the camera is close to the ground: a ray cast on the floor would
    // throw the character far away for a few pixels): sideways along the camera's right,
    // up / down the screen = away from / toward the camera, at the scale of the character's distance
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0).setY(0).normalize();
    const away = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 2).setY(0).normalize().negate();
    const dist = camera.position.distanceTo(a.group.position);
    const upp = (2 * dist * Math.tan(rad(camera.fov / 2))) / canvas.clientHeight; // world units per pixel
    drag = { actor: a, id: e.pointerId, right, away, upp, start: a.group.position.clone(), rotate: e.shiftKey,
      x0: e.clientX, y0: e.clientY, rot0: a.group.rotation.y, moved: false };
    canvas.setPointerCapture(e.pointerId);
    canvas.style.cursor = 'grabbing';
  }, { capture: true });
  canvas.addEventListener('pointermove', (e) => {
    if (drag && e.pointerId === drag.id) {
      const g = drag.actor.group;
      if (drag.rotate) {
        g.rotation.y = drag.rot0 + (e.clientX - drag.x0) * 0.012;
      } else {
        const dx = (e.clientX - drag.x0) * drag.upp, dy = (drag.y0 - e.clientY) * drag.upp * 2;
        g.position.copy(drag.start).addScaledVector(drag.right, dx).addScaledVector(drag.away, dy).setY(0);
      }
      drag.moved = true;
      placeRing();
      ctx.markDirty();
      syncTransformInputs();
      return;
    }
    if (!ctx.isActive() || e.buttons) return;
    canvas.style.cursor = pick(e) ? 'grab' : '';
  });
  const endDrag = (e) => {
    if (drag && e.pointerId === drag.id) {
      canvas.releasePointerCapture(e.pointerId);
      canvas.style.cursor = 'grab';
      if (drag.moved) { refit(); save(); }
      drag = null;
      return;
    }
    // a click on nothing (no camera move) drops the selection
    if (e.type === 'pointerup' && down && ctx.isActive() && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 4 && selected && !pick(e)) select(null);
    down = null;
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  // ---------- panel ----------
  const el = (tag, cls, html) => { const x = document.createElement(tag); if (cls) x.className = cls; if (html !== undefined) x.innerHTML = html; return x; };
  const button = (label, title, fn, cls = 'pill small') => { const b = el('button', cls); b.type = 'button'; b.textContent = label; if (title) b.title = title; b.onclick = fn; return b; };
  function slider(label, min, max, stepv, get, set, fmt = (v) => v, tip = '') {
    const row = el('label');
    if (tip) row.title = tip;
    row.innerHTML = `<span>${label}</span><input type="range" min="${min}" max="${max}" step="${stepv}"><output></output>`;
    const r = row.querySelector('input'), o = row.querySelector('output');
    const show = () => { r.value = get(); o.textContent = fmt(+get()); };
    r.oninput = () => { set(+r.value); o.textContent = fmt(+r.value); };
    show();
    row.refresh = show;
    return row;
  }
  function colorPick(value, onInput, title) {
    const c = el('input');
    c.type = 'color'; c.value = value; c.title = title || 'Couleur';
    c.oninput = () => onInput(c.value);
    return c;
  }

  let transformRows = [];
  const syncTransformInputs = () => transformRows.forEach((r) => r.refresh());

  function buildActorList() {
    const box = $('world-actors');
    if (!box) return;
    box.innerHTML = '';
    const saved = read(WORLD_KEY);
    $('world-reload').hidden = !!actors.length || busy || !saved?.actors?.length;
    if (saved?.actors?.length) $('world-reload').textContent = `Recharger la scène enregistrée (${saved.actors.length} perso${saved.actors.length > 1 ? 's' : ''})`;
    $('world-clear').hidden = !actors.length;
    $('world-tools').hidden = !actors.length;
    if (!actors.length) {
      box.appendChild(el('p', 'hint', busy ? 'Chargement de la scène…' : 'Aucun perso dans la scène pour l\'instant.'));
      return;
    }
    for (const a of actors) {
      const row = el('div', 'actor' + (a === selected ? ' on' : ''));
      row.tabIndex = 0;
      row.setAttribute('role', 'button');
      row.setAttribute('aria-pressed', a === selected);
      const label = a.clip ? ctx.motionInfo(a.clip).fr : 'Pose de référence';
      row.innerHTML = `<span class="name"></span><small></small>`;
      row.querySelector('.name').textContent = a.name;
      row.querySelector('small').textContent = label + (a.paused ? ' · en pause' : '');
      row.onclick = () => select(a === selected ? null : a);
      row.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); row.onclick(); } };
      const del = el('button', 'icon small', '<svg><use href="#i-x"/></svg>');
      del.title = 'Retirer de la scène';
      del.setAttribute('aria-label', 'Retirer ' + a.name + ' de la scène');
      del.onclick = (e) => { e.stopPropagation(); removeActor(a); };
      row.appendChild(del);
      box.appendChild(row);
    }
  }

  function buildActorPanel() {
    buildActorList();
    const box = $('world-actor');
    if (!box) return;
    box.innerHTML = '';
    transformRows = [];
    box.hidden = !selected;
    if (!selected) return;
    const a = selected, g = a.group;
    box.appendChild(el('h3', '', ''));
    box.lastChild.textContent = a.name;
    const adj = el('div', 'adjust');
    const moved = () => { placeRing(); ctx.markDirty(); };
    const span = Math.max(rig.h * 4, 1);
    transformRows = [
      slider('Gauche / droite', -span, span, 0.01, () => g.position.x, (v) => { g.position.x = v; moved(); }, (v) => (v / rig.h).toFixed(2)),
      slider('Avant / arrière', -span, span, 0.01, () => -g.position.z, (v) => { g.position.z = -v; moved(); }, (v) => (v / rig.h).toFixed(2), 'Plus haut = plus loin de la caméra'),
      slider('Rotation', -180, 180, 1, () => Math.round(THREE.MathUtils.radToDeg(Math.atan2(Math.sin(g.rotation.y), Math.cos(g.rotation.y)))), (v) => { g.rotation.y = rad(v); moved(); }, (v) => v + '°', 'Aussi : Maj + glisser le perso dans la vue'),
      slider('Échelle', 0.5, 1.5, 0.01, () => g.scale.x, (v) => { g.scale.setScalar(v); moved(); }, (v) => Math.round(v * 100) + ' %'),
    ];
    transformRows.forEach((r) => {
      const inp = r.querySelector('input');
      inp.addEventListener('change', () => { refit(); save(); });
      adj.appendChild(r);
    });
    box.appendChild(adj);

    // animation
    const anim = el('div', 'world-anim');
    const sel = el('select');
    sel.setAttribute('aria-label', 'Animation de ' + a.name);
    sel.appendChild(new Option('Pose de référence (T-pose)', ''));
    const groups = {};
    // every motion of the game: the ones this character lacks are borrowed when played
    const names = ctx.motionNames ? ctx.motionNames(a.char) : a.clips.map((c) => c.name);
    if (a.clip && !names.includes(a.clip)) names.push(a.clip);
    names.forEach((name) => {
      const { fr, group } = ctx.motionInfo(name);
      if (!groups[group]) { groups[group] = document.createElement('optgroup'); groups[group].label = group; sel.appendChild(groups[group]); }
      groups[group].appendChild(new Option(fr, name));
    });
    sel.value = a.clip || '';
    sel.onchange = () => { playActor(a, sel.value || null, 0); buildActorList(); save(); };
    const play = el('button', 'icon accent', `<svg><use href="#${a.paused ? 'i-play' : 'i-pause'}"/></svg>`);
    play.title = a.paused ? 'Lecture' : 'Pause';
    play.setAttribute('aria-label', play.title);
    play.onclick = () => {
      a.paused = !a.paused;
      if (a.action) a.action.paused = a.paused;
      buildActorPanel(); save();
    };
    anim.append(play, sel);
    box.appendChild(anim);
    const adj2 = el('div', 'adjust');
    adj2.appendChild(slider('Vitesse', 0.1, 2, 0.1, () => a.speed, (v) => { a.speed = v; if (a.action) a.action.timeScale = v; save(); }, (v) => v.toFixed(1) + '×'));
    if (a.action) {
      const dur = a.action.getClip().duration || 1;
      adj2.appendChild(slider('Moment', 0, 1, 0.001, () => (a.action.time % dur) / dur, (v) => {
        a.action.time = v * dur;
        if (!a.paused) { a.paused = true; a.action.paused = true; }
        bodyRestore(a.rig); a.mixer.update(0); bodyStretch(a.rig);
        ctx.markDirty(); save();
      }, (v) => (v * dur).toFixed(1) + ' s', 'Fige le perso à cette image de son animation'));
    }
    box.appendChild(adj2);

    const tools = el('div', 'world-buttons');
    tools.append(
      button('Face à la caméra', 'Tourne le perso vers la caméra', () => {
        const d = camera.position.clone().sub(g.position);
        g.rotation.y = Math.atan2(d.x, d.z);
        syncTransformInputs(); placeRing(); ctx.markDirty(); save();
      }),
      button('Dupliquer', 'Une copie du perso à côté', () => duplicate(a).catch(ctx.fail)),
      button('Ouvrir dans l\'éditeur', 'Habille le perso de l\'éditeur avec ce look, pour le modifier', async () => {
        if (await ctx.restore(a.look)) ctx.status(`Look de ${a.name} dans l'éditeur. « Remplacer » le remet dans la scène.`);
      }),
      button('Remplacer par l\'éditeur', 'Ce perso prend le look actuel de l\'éditeur (même place, même animation)', () => replaceFromLive(a)),
    );
    box.appendChild(tools);
  }

  function buildLightPanel() {
    const box = $('world-light');
    if (!box) return;
    box.innerHTML = '';
    // starting point
    const top = el('div', 'world-anim');
    const sel = el('select');
    sel.setAttribute('aria-label', 'Préréglage de lumière');
    for (const k of Object.keys(LIGHTS)) sel.appendChild(new Option('Partir de : ' + (PRESET_LABELS[k] || k), k));
    sel.value = light.preset;
    sel.onchange = () => ctx.pickPreset(sel.value);
    const tag = el('span', 'tag', 'Personnalisé');
    tag.id = 'light-custom';
    tag.hidden = !light.custom;
    top.append(sel, tag);
    box.appendChild(top);

    const adj = el('div', 'adjust');
    adj.appendChild(slider('Puissance', 0.2, 2, 0.05, () => light.master, (v) => { light.master = v; edited(); }, (v) => Math.round(v * 100) + ' %'));
    box.appendChild(adj);

    // ambient light from the sky and the ground
    const amb = el('div', 'light-card');
    const head = el('div', 'light-head');
    head.innerHTML = '<b>Ambiante</b><small>ciel et sol</small>';
    head.append(colorPick(light.sky, (v) => { light.sky = v; edited(); }, 'Couleur du ciel'),
      colorPick(light.ground, (v) => { light.ground = v; edited(); }, 'Couleur renvoyée par le sol'));
    const ambAdj = el('div', 'adjust');
    ambAdj.appendChild(slider('Intensité', 0, 3, 0.05, () => light.hemi, (v) => { light.hemi = v; edited(); }, (v) => v.toFixed(2)));
    amb.append(head, ambAdj);
    box.appendChild(amb);

    for (const [id, label, sub] of DIRS) {
      const d = light.dirs[id];
      const card = el('div', 'light-card');
      const h = el('div', 'light-head');
      h.innerHTML = `<b>${label}</b><small>${sub}</small>`;
      h.appendChild(colorPick(d.color, (v) => { d.color = v; edited(); }));
      const a = el('div', 'adjust');
      a.append(
        slider('Intensité', 0, 5, 0.05, () => d.intensity, (v) => { d.intensity = v; edited(); }, (v) => v.toFixed(2)),
        slider('Direction', -180, 180, 1, () => d.az, (v) => { d.az = v; edited(); }, (v) => (v === 0 ? 'face' : Math.abs(v) >= 170 ? 'dos' : v > 0 ? 'droite ' + v + '°' : 'gauche ' + -v + '°'), '0° = du côté de la caméra, ±180° = derrière les persos'),
        slider('Hauteur', -10, 89, 1, () => d.el, (v) => { d.el = v; edited(); }, (v) => v + '°', '0° = rasante, 89° = au zénith'),
      );
      card.append(h, a);
      box.appendChild(card);
    }

    // coloured point lights
    box.appendChild(el('h3', '', 'Projecteurs'));
    if (!light.points.length) box.appendChild(el('p', 'hint', 'Des lumières colorées posées dans la scène (néons, bougies, spots). Elles éclairent les persos proches.'));
    light.points.forEach((p, i) => {
      const card = el('div', 'light-card');
      const h = el('div', 'light-head');
      h.innerHTML = `<b>Projecteur ${i + 1}</b>`;
      const del = el('button', 'icon small', '<svg><use href="#i-x"/></svg>');
      del.title = 'Retirer ce projecteur';
      del.setAttribute('aria-label', 'Retirer le projecteur ' + (i + 1));
      del.onclick = () => { light.points.splice(i, 1); edited(); buildLightPanel(); };
      h.append(colorPick(p.color, (v) => { p.color = v; edited(); }), del);
      const a = el('div', 'adjust');
      a.append(
        slider('Intensité', 0, 20, 0.1, () => p.intensity, (v) => { p.intensity = v; edited(); }, (v) => v.toFixed(1)),
        slider('Gauche / droite', -3, 3, 0.01, () => p.x, (v) => { p.x = v; edited(); }, (v) => v.toFixed(2)),
        slider('Avant / arrière', -3, 3, 0.01, () => -p.z, (v) => { p.z = -v; edited(); }, (v) => v.toFixed(2), 'Plus haut = plus loin de la caméra'),
        slider('Hauteur', 0, 3, 0.01, () => p.y, (v) => { p.y = v; edited(); }, (v) => v.toFixed(2), 'En tailles de perso au-dessus du sol'),
      );
      card.append(h, a);
      box.appendChild(card);
    });
    if (light.points.length < MAX_POINTS) {
      const COLORS = ['#ff4fb8', '#3fd8ff', '#ffb347', '#8f6bff', '#6bff9e', '#ffffff'];
      box.appendChild(button('Ajouter un projecteur', 'Lumière ponctuelle colorée, visible comme une petite boule dans la vue', () => {
        const i = light.points.length;
        light.points.push({ color: COLORS[i % COLORS.length], intensity: 6, x: i % 2 ? -0.9 : 0.9, y: 1.1, z: 0.7 });
        edited();
        buildLightPanel();
      }, 'pill wide'));
    }
    box.appendChild(button('Revenir au préréglage', 'Efface les réglages personnalisés', () => ctx.pickPreset(light.preset), 'pill wide'));
  }

  function buildPanel() {
    const body = $('world-body');
    if (!body) return;
    body.innerHTML = `
      <p class="hint">Habille un perso dans l'éditeur, puis ajoute-le à la scène. Recommence avec le suivant.
      Dans la vue : clic sur un perso pour le choisir, glisser pour le déplacer, <kbd>Maj</kbd> + glisser pour le tourner.</p>
      <h3>Personnages</h3>
      <div class="world-buttons"></div>
      <label class="switch"><input id="world-live" type="checkbox"><span></span>Montrer le perso de l'éditeur<small>au centre</small></label>
      <div id="world-actors" class="actors"></div>
      <button id="world-reload" class="pill wide" type="button" hidden></button>
      <div id="world-tools">
        <h3>Disposition</h3>
        <div class="seg" id="world-arrange">
          <button type="button" data-k="line">En ligne</button>
          <button type="button" data-k="rows">Deux rangs</button>
          <button type="button" data-k="arc">En arc</button>
        </div>
        <div class="world-buttons"></div>
      </div>
      <div id="world-actor" class="world-actor" hidden></div>
      <h3>Éclairage</h3>
      <div id="world-light"></div>
      <button id="world-clear" class="pill wide danger" type="button" hidden>Vider la scène</button>`;
    const add = button('Ajouter le perso de l\'éditeur', 'Copie le perso habillé dans la scène, avec son animation du moment (N)', () => {
      if (!busy) addFromLive().then((a) => a && ctx.status(`${a.name} ajouté à la scène`)).catch(ctx.fail);
    }, 'pill wide accent');
    add.innerHTML = '<svg><use href="#i-layers"/></svg>' + add.textContent;
    body.querySelector('.world-buttons').appendChild(add);
    $('world-live').checked = liveShown;
    $('world-live').onchange = () => setLiveShown($('world-live').checked);
    $('world-reload').onclick = () => reload().catch(ctx.fail);
    $('world-clear').onclick = () => {
      if (!actors.length) return;
      const keep = actors.map(actorData);
      clear();
      ctx.status('Scène vidée', false, { label: 'Annuler', fn: () => { write(WORLD_KEY, { liveShown, actors: keep }); reload().catch(ctx.fail); } });
    };
    body.querySelectorAll('#world-arrange button').forEach((b) => { b.onclick = () => arrange(b.dataset.k); });
    body.querySelector('#world-tools .world-buttons').append(
      button('Cadrer la scène', 'La caméra montre tous les persos', () => ctx.frameScene()),
      button('Tout lire / pause', 'Lance ou arrête l\'animation de tous les persos de la scène', () => {
        const pause = actors.some((a) => !a.paused);
        actors.forEach((a) => { a.paused = pause; if (a.action) a.action.paused = pause; });
        buildActorPanel(); save();
      }),
      button('Synchroniser', 'Tous les persos qui ont la même animation repartent du début ensemble', () => {
        actors.forEach((a) => { if (a.action) a.action.time = 0; });
        ctx.markDirty();
      }),
    );
    buildActorList();
    buildActorPanel();
    buildLightPanel();
  }

  return {
    applyLighting, setPreset, extendBox, onLiveHolder, buildPanel,
    get liveShown() { return liveShown; },
    get count() { return actors.length; },
    addFromLive: () => (busy ? null : addFromLive().then((a) => a && ctx.status(`${a.name} ajouté à la scène`))),
    restyle(style) { actors.forEach((a) => restyleActor(a, style)); },
    update(dt) {
      for (const a of actors) {
        if (!a.action || a.paused) continue;
        bodyRestore(a.rig);
        a.mixer.update(dt);
        bodyStretch(a.rig);
      }
    },
    animating: () => actors.some((a) => a.action && !a.paused),
    // helpers (selection ring, bulbs) only on the screen while the World tab is open
    helpers(on) { if (on) camera.layers.enable(HELPERS); else camera.layers.disable(HELPERS); },
    onPane() { placeRing(); if (!ctx.isActive()) canvas.style.cursor = ''; },
    initLighting() { applyLighting(); syncPresetButtons(); },
    // lighting and scene carried by a saved look
    lightData: () => JSON.parse(JSON.stringify(light)),
    setLight(data) {
      if (!data?.preset) return;
      if ($('light')) $('light').value = data.preset;
      if (!data.custom) { setPreset(data.preset); return; }
      light = Object.assign(fromPreset(data.preset), JSON.parse(JSON.stringify(data)));
      write(LIGHT_KEY, light);
      applyLighting();
      syncPresetButtons();
      buildLightPanel();
    },
    sceneData: () => ({ liveShown, actors: actors.map(actorData) }),
    async loadScene(data) {
      if (busy || !data) return;
      clear();
      write(WORLD_KEY, { liveShown: data.liveShown ?? true, actors: data.actors || [] });
      if (data.actors?.length) await reload();
      else setLiveShown(data.liveShown ?? true);
      if ($('world-live')) $('world-live').checked = liveShown;
      buildActorList();
    },
  };
}
