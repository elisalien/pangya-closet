// Webcam body tracking for the VTuber mode: MediaPipe Pose (bundled in lib/mediapipe, works
// offline) finds the shoulders, elbows, wrists, hips, ears and nose; the character's spine, neck,
// head and arms follow them, over the animation that plays (legs, hips and hands stay animated).
// No face tracking: the mouth follows the sound (vtuber.js), the eyes blink on their own.
//
// The arms aim their bones at the tracked directions (shoulder -> elbow, elbow -> wrist). The
// spine and the neck turn by the difference between the tracked pose and the pose held at the
// start (calibration), so the character keeps its own posture when the person sits still.
// Nothing leaves the computer: the video is read in this page only.

const LIB = new URL('./lib/mediapipe/', import.meta.url).href;
const P = { nose: 0, lEar: 7, rEar: 8, lSh: 11, rSh: 12, lEl: 13, rEl: 14, lWr: 15, rWr: 16, lPinky: 17, rPinky: 18, lIndex: 19, rIndex: 20, lHip: 23, rHip: 24 };
const CALIB_FRAMES = 15;

export function createBodyTrack(v) {
  // three.js classes, taken from the viewer's own objects (one copy of three.js)
  const V3 = v.camera.position.constructor, Q = v.camera.quaternion.constructor, M4 = v.camera.matrixWorld.constructor;
  const Y180 = new Q().setFromAxisAngle(new V3(0, 1, 0), Math.PI); // the viewer turns the characters to face +Z
  const t = {
    on: false, mirror: true, smooth: 0.5, video: null, stream: null, landmarker: null, lm: null, vis: null,
    lastVideoTime: -1, calib: null, calibN: 0, preview: null, saved: new Map(), status: '', fps: 0,
  };

  async function load() {
    if (t.landmarker) return t.landmarker;
    const { FilesetResolver, PoseLandmarker } = await import(LIB + 'vision_bundle.mjs');
    const files = await FilesetResolver.forVisionTasks(LIB + 'wasm');
    const opts = (delegate) => ({
      baseOptions: { modelAssetPath: LIB + 'pose_landmarker_lite.task', delegate },
      runningMode: 'VIDEO', numPoses: 1,
      minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
    });
    try { t.landmarker = await PoseLandmarker.createFromOptions(files, opts('GPU')); }
    catch { t.landmarker = await PoseLandmarker.createFromOptions(files, opts('CPU')); }
    return t.landmarker;
  }

  // deviceId: the webcam picked in the VTuber panel (default: the system's one)
  async function start({ stream, video, deviceId } = {}) {
    stop();
    await load();
    if (video) t.video = video; // test: a video file instead of the webcam
    else {
      t.stream = stream || await navigator.mediaDevices.getUserMedia({
        video: { width: 640, height: 480, frameRate: 30, ...(deviceId ? { deviceId: { exact: deviceId } } : {}) }, audio: false });
      t.video = document.createElement('video');
      t.video.muted = true; t.video.playsInline = true;
      t.video.srcObject = t.stream;
    }
    await t.video.play();
    t.on = true; t.lm = null; t.calib = null; t.calibN = 0; t.lastVideoTime = -1;
    detectLoop();
  }

  function stop() {
    t.on = false;
    t.stream?.getTracks().forEach((x) => x.stop()); t.stream = null;
    if (t.video && !t.video.srcObject) t.video.pause();
    t.video = null; t.lm = null;
    restore(true);
    v.markDirty();
  }

  // ---------- detection ----------
  let frames = 0, fpsT = 0;
  function detectLoop() {
    if (!t.on) return;
    const vid = t.video;
    if (vid.readyState >= 2 && vid.currentTime !== t.lastVideoTime) {
      t.lastVideoTime = vid.currentTime;
      const r = t.landmarker.detectForVideo(vid, performance.now());
      const w = r.worldLandmarks?.[0], img = r.landmarks?.[0];
      if (w) ingest(w);
      else t.status = 'Personne en vue';
      drawPreview(img);
      frames++;
      const now = performance.now();
      if (now - fpsT > 1000) { t.fps = frames; frames = 0; fpsT = now; }
    }
    requestAnimationFrame(detectLoop);
  }

  // MediaPipe world landmarks (metres, x to the image's right = the person's left, y down, z away
  // from the camera) -> character space (x the character's left, y up, z forward, toward the camera).
  // Mirror: the person sees the character as in a mirror (their right hand moves the arm on the
  // same side of the screen, the character's left).
  function ingest(w) {
    const swap = [[P.lEar, P.rEar], [P.lSh, P.rSh], [P.lEl, P.rEl], [P.lWr, P.rWr], [P.lPinky, P.rPinky], [P.lIndex, P.rIndex], [21, 22], [P.lHip, P.rHip]];
    const pts = w.map((p) => new V3(t.mirror ? -p.x : p.x, -p.y, -p.z));
    const vis = w.map((p) => p.visibility ?? 1);
    if (t.mirror) for (const [a, b] of swap) { [pts[a], pts[b]] = [pts[b], pts[a]]; [vis[a], vis[b]] = [vis[b], vis[a]]; }
    if (!t.lm) { t.lm = pts; t.vis = vis; } else {
      const k = 1 - t.smooth * 0.9; // 0 smoothing: raw; 1: very smooth
      t.lm.forEach((p, i) => p.lerp(pts[i], k));
      t.vis = t.vis.map((x, i) => x + (vis[i] - x) * k);
    }
    t.status = '';
    // calibration: the torso and head frames held during the first frames
    const fr = frames3();
    if (t.calibN < CALIB_FRAMES) {
      if (!t.calib) t.calib = { torso: fr.torso.clone(), head: fr.head.clone() };
      else { t.calib.torso.slerp(fr.torso, 1 / (t.calibN + 1)); t.calib.head.slerp(fr.head, 1 / (t.calibN + 1)); }
      t.calibN++;
    }
  }

  // orientation from a right and an up vector (x right... here x = the character's left)
  function basis(left, up) {
    const x = left.clone().normalize();
    const z = new V3().crossVectors(x, up).normalize(); // forward
    const y = new V3().crossVectors(z, x).normalize();
    return new Q().setFromRotationMatrix(new M4().makeBasis(x, y, z));
  }
  function frames3() {
    const L = t.lm;
    const sh = L[P.lSh].clone().add(L[P.rSh]).multiplyScalar(0.5);
    const hip = L[P.lHip].clone().add(L[P.rHip]).multiplyScalar(0.5);
    const torso = basis(L[P.lSh].clone().sub(L[P.rSh]), sh.clone().sub(hip));
    // head: ears line, and up from the nose's height over the ears (yaw from the nose)
    const ears = L[P.lEar].clone().add(L[P.rEar]).multiplyScalar(0.5);
    const earL = L[P.lEar].clone().sub(L[P.rEar]);
    const fwd = L[P.nose].clone().sub(ears);
    const up = new V3().crossVectors(fwd, earL).normalize(); // the nose's forward, the ears' left -> up
    const head = basis(earL, up);
    return { torso, head, sh, hip };
  }
  t.calibrate = () => { t.calib = null; t.calibN = 0; };

  // ---------- preview ----------
  const LINKS = [[P.lSh, P.rSh], [P.lSh, P.lEl], [P.lEl, P.lWr], [P.rSh, P.rEl], [P.rEl, P.rWr], [P.lSh, P.lHip], [P.rSh, P.rHip], [P.lHip, P.rHip], [P.lEar, P.rEar]];
  function drawPreview(img) {
    const c = t.preview;
    if (!c) return;
    const x = c.getContext('2d'), w = c.width, h = c.height;
    x.save();
    if (t.mirror) { x.translate(w, 0); x.scale(-1, 1); }
    x.drawImage(t.video, 0, 0, w, h);
    if (img) {
      x.strokeStyle = '#7cf0b0'; x.lineWidth = 2; x.fillStyle = '#fff';
      for (const [a, b] of LINKS) { x.beginPath(); x.moveTo(img[a].x * w, img[a].y * h); x.lineTo(img[b].x * w, img[b].y * h); x.stroke(); }
      for (const i of Object.values(P)) { x.beginPath(); x.arc(img[i].x * w, img[i].y * h, 2.5, 0, 7); x.fill(); }
    }
    x.restore();
  }

  // ---------- retargeting (after the animation, each frame) ----------
  const tmp = { a: new V3(), b: new V3(), q: new Q(), pq: new Q() };
  function bone(name) { return v.state?.bones?.get(name) || v.state?.bones?.get(name.replace(/_/g, ' ')); }
  // the animation's pose comes back where the mixer did not write this frame (animation paused)
  function restore(all) {
    for (const [b, s] of t.saved) if (all || b.quaternion.equals(s.set)) b.quaternion.copy(s.pre);
    if (all) t.saved.clear();
  }
  function remember(b) {
    if (!t.saved.has(b)) t.saved.set(b, { pre: new Q(), set: new Q() });
    t.saved.get(b).pre.copy(b.quaternion);
  }
  // turns a bone by a world rotation dq (about its own origin)
  function turn(b, dq) {
    b.parent.updateWorldMatrix(true, false);
    b.getWorldQuaternion(tmp.q);
    b.parent.getWorldQuaternion(tmp.pq);
    b.quaternion.copy(tmp.pq.invert().multiply(dq.clone().multiply(tmp.q)));
    b.updateMatrixWorld(true);
  }
  // aims a bone so that its child lies along dir (world), by the smallest turn
  function aim(b, child, dir, weight) {
    b.updateWorldMatrix(true, true);
    b.getWorldPosition(tmp.a);
    child.getWorldPosition(tmp.b);
    const cur = tmp.b.sub(tmp.a).normalize();
    const dq = new Q().setFromUnitVectors(cur, dir.clone().normalize());
    if (weight < 1) dq.slerp(new Q(), 1 - weight);
    turn(b, dq);
  }
  const clampAngle = (q, max) => { const a = 2 * Math.acos(Math.min(1, Math.abs(q.w))); if (a > max) q.slerp(new Q(), 1 - max / a); return q; };

  t.apply = () => {
    if (!t.on || !t.lm || !v.state?.root || t.calibN < CALIB_FRAMES) return;
    restore(false);
    const root = v.state.root;
    // character space -> world: the root's turn, past the viewer's own half turn
    const cq = root.getWorldQuaternion(new Q()).multiply(Y180.clone().invert());
    const toWorld = (d) => d.clone().applyQuaternion(cq);
    const rel = (q, q0) => clampAngle(q.clone().multiply(q0.clone().invert()), 0.8); // tracked turn since calibration
    const inWorld = (dq) => cq.clone().multiply(dq).multiply(cq.clone().invert());
    const fr = frames3(), L = t.lm, vis = t.vis;
    const names = ['Bip01_Spine', 'Bip01_Spine1', 'Bip01_Spine2', 'Bip01_Neck', 'Bip01_Head', 'Bip01_L_UpperArm', 'Bip01_L_Forearm', 'Bip01_R_UpperArm', 'Bip01_R_Forearm'];
    const B = Object.fromEntries(names.map((n) => [n, bone(n)]));
    for (const n of names) if (B[n]) remember(B[n]);
    // spine: the torso's turn, shared by the three spine bones
    const torsoOk = Math.min(vis[P.lSh], vis[P.rSh]) > 0.5;
    if (torsoOk) {
      const part = new Q().slerp(inWorld(rel(fr.torso, t.calib.torso)), 1 / 3);
      for (const n of ['Bip01_Spine', 'Bip01_Spine1', 'Bip01_Spine2']) if (B[n]) turn(B[n], part);
    }
    // neck and head: the head's turn minus the torso's (the neck carries it), half each
    if (Math.min(vis[P.lEar], vis[P.rEar], vis[P.nose]) > 0.5) {
      const headRel = rel(fr.head, t.calib.head);
      const neck = torsoOk ? rel(fr.torso, t.calib.torso).invert().multiply(headRel) : headRel;
      const part = new Q().slerp(inWorld(clampAngle(neck, 0.9)), 0.5);
      for (const n of ['Bip01_Neck', 'Bip01_Head']) if (B[n]) turn(B[n], part);
    }
    // arms: upper arm along shoulder -> elbow, forearm along elbow -> wrist
    for (const s of ['L', 'R']) {
      const sh = L[P[s.toLowerCase() + 'Sh']], el = L[P[s.toLowerCase() + 'El']], wr = L[P[s.toLowerCase() + 'Wr']];
      const vEl = vis[P[s.toLowerCase() + 'El']], vWr = vis[P[s.toLowerCase() + 'Wr']];
      const up = B[`Bip01_${s}_UpperArm`], fo = B[`Bip01_${s}_Forearm`], hand = bone(`Bip01_${s}_Hand`);
      if (!up || !fo || !hand) continue;
      const wEl = Math.min(1, Math.max(0, (vEl - 0.4) / 0.3));
      if (wEl > 0) aim(up, fo, toWorld(el.clone().sub(sh)), wEl);
      const wWr = Math.min(wEl, Math.max(0, (vWr - 0.4) / 0.3));
      if (wWr > 0) aim(fo, hand, toWorld(wr.clone().sub(el)), wWr);
      // hand: half along the forearm (a straight wrist), half toward the tracked fingers
      const finger = bone(`Bip01_${s}_Finger2`);
      if (wWr > 0 && finger) {
        const k = s.toLowerCase(), fore = wr.clone().sub(el).normalize();
        const tip = L[P[k + 'Index']].clone().add(L[P[k + 'Pinky']]).multiplyScalar(0.5).sub(wr);
        const vTip = Math.min(vis[P[k + 'Index']], vis[P[k + 'Pinky']]);
        const dir = vTip > 0.5 && tip.lengthSq() > 1e-6 ? fore.add(tip.normalize()) : fore;
        remember(hand);
        aim(hand, finger, toWorld(dir), wWr);
        t.saved.get(hand).set.copy(hand.quaternion);
      }
    }
    for (const n of names) if (B[n]) t.saved.get(B[n]).set.copy(B[n].quaternion);
    v.markDirty();
  };

  t.start = start;
  t.stop = stop;
  return t;
}
