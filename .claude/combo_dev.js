// temporary preview helper (combo hairstyles): 3 views per character, POSTed to a local save server
import * as THREE from 'three';
const v = window.__viewer;
let W = 260, H = 300;
window.__comboSize = (w, h, d, y = -0.06) => { W = w; H = h; DIST = d; YOFF = y; };
let DIST = 0.85, YOFF = -0.06;
async function shot(dirs) {
  const head = v.state.bones.get('Bip01_Head');
  v.state.root.updateMatrixWorld(true);
  const c = new THREE.Vector3().setFromMatrixPosition(head.matrixWorld);
  const box = new THREE.Box3().setFromObject(v.state.root);
  const s = box.getSize(new THREE.Vector3()).y;
  c.y += s * YOFF;
  const out = [];
  const r = v.renderFrame ? null : null;
  const canvas = document.querySelector('canvas');
  for (const d of dirs) {
    v.camera.position.copy(c).add(new THREE.Vector3(Math.sin(d), 0.05, Math.cos(d)).multiplyScalar(s * DIST));
    v.controls.target.copy(c);
    v.camera.lookAt(c);
    v.controls.update?.();
    v.renderFrame(true);
    const img = new Image();
    img.src = canvas.toDataURL('image/png');
    await img.decode();
    out.push(img);
  }
  return out;
}
window.__comboSheet = async (chars, models, file, port = 8797) => {
  const rows = [];
  for (const folder of chars) {
    const i = v.manifest.characters.findIndex((c) => c.folder === folder);
    await v.loadCharacter(v.manifest.characters[i]);
    await new Promise((r) => setTimeout(r, 1200));
    for (const m of models) {
      const it = m ? v.manifest.characters[i].slots.hair.find((x) => x.model === m) : null;
      await v.equip('hat', null);
      await v.equip('hair', it);
      await new Promise((r) => setTimeout(r, 900));
      v.tick(0.001);
      rows.push({ label: `${folder} · ${it ? it.fr : 'coiffure de base'}`, imgs: await shot([0, Math.PI / 2, Math.PI]) });
    }
  }
  const cv = document.createElement('canvas');
  cv.width = W * 3; cv.height = rows.length * (H + 24);
  const g = cv.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
  rows.forEach((r, k) => {
    g.fillStyle = '#000'; g.font = 'bold 15px sans-serif'; g.fillText(r.label, 6, k * (H + 24) + 17);
    r.imgs.forEach((im, j) => {
      const sc = Math.max(W / im.width, H / im.height);
      const sw = W / sc, sh = H / sc;
      g.drawImage(im, (im.width - sw) / 2, (im.height - sh) / 2, sw, sh, j * W, k * (H + 24) + 24, W, H);
    });
  });
  const blob = await new Promise((r) => cv.toBlob(r, 'image/png'));
  await fetch(`http://127.0.0.1:${port}/${file}`, { method: 'POST', body: blob });
  return [cv.width, cv.height];
};

// look at a raw glb alone, 4 views (front, side, back, top)
window.__rawSheet = async (url, file, port = 8797) => {
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const g = await new GLTFLoader().loadAsync(url);
  const r = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  r.setSize(400, 400); r.outputColorSpace = THREE.SRGBColorSpace;
  const sc = new THREE.Scene(); sc.background = new THREE.Color('#9cc4ee');
  sc.add(new THREE.HemisphereLight(0xffffff, 0x777777, 2.5));
  const sun = new THREE.DirectionalLight(0xffffff, 1.5); sun.position.set(1, 2, 3); sc.add(sun);
  sc.add(g.scene);
  const box = new THREE.Box3().setFromObject(g.scene), c = box.getCenter(new THREE.Vector3()), s = box.getSize(new THREE.Vector3()).length();
  const cv = document.createElement('canvas'); cv.width = 1600; cv.height = 400; const ctx = cv.getContext('2d');
  const cam = new THREE.PerspectiveCamera(30, 1, 0.01, 100);
  [[0, 0, 1], [1, 0, 0], [0, 0, -1], [0.3, 1, 0.3]].forEach((d, k) => {
    cam.position.copy(c).add(new THREE.Vector3(...d).normalize().multiplyScalar(s * 1.6)); cam.lookAt(c);
    r.render(sc, cam); ctx.drawImage(r.domElement, k * 400, 0);
  });
  const b = await new Promise((res) => cv.toBlob(res, 'image/png'));
  await fetch(`http://127.0.0.1:${port}/${file}`, { method: 'POST', body: b });
  return 'ok';
};
