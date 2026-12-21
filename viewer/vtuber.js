// VTuber mode: the mouth follows the sound of the microphone or of an audio file (no face
// tracking). The loudness of the voice band picks one of the mouths drawn by faces.js
// (0 closed, 1 small, 2 mid, 3 wide); the blink keeps running over it.
// The panel goes at the top of the Ambiance tab. Nothing is recorded or sent anywhere.

const TH = [1, 2, 3].map((k) => k / 3.6); // loudness (0..1) where each opening starts

export function initVtuber(v) {
  const box = document.querySelector('#pane-mood .scroll');
  if (!box) return;
  const el = document.createElement('div');
  el.className = 'vtuber';
  el.innerHTML = `
    <h3>Mode VTuber</h3>
    <p class="hint">La bouche suit le son du micro ou d'un fichier audio. Rien n'est enregistré.</p>
    <div class="seg vt-src">
      <button data-src="mic" title="Parler dans le micro">Micro</button>
      <button data-src="file" title="Lire un fichier audio (voix, chanson)">Fichier audio</button>
      <button data-src="off" class="on">Arrêt</button>
    </div>
    <input type="file" accept="audio/*" hidden>
    <div class="vt-meter" title="Niveau du son. Les traits marquent l'ouverture de la bouche : petite, moyenne, grande."><i></i><b></b><b></b><b></b></div>
    <div class="adjust">
      <label title="Amplifie le son avant de choisir la bouche"><span>Sensibilité</span><input data-k="gain" type="range" min="0.5" max="12" step="0.1" value="5"></label>
      <label title="Bruit de fond ignoré"><span>Seuil</span><input data-k="gate" type="range" min="0" max="0.3" step="0.005" value="0.06"></label>
      <label title="Temps que la bouche met à se refermer"><span>Retombée</span><input data-k="release" type="range" min="20" max="300" step="5" value="90"></label>
    </div>
    <label class="switch"><input class="vt-blink" type="checkbox" checked><span></span>Clignement automatique</label>
    <p class="hint vt-msg"></p>
    <h3>Corps à la webcam</h3>
    <p class="hint">Buste, cou et bras suivent la webcam. Les jambes et les mains gardent l'animation. Tiens-toi droit face à la caméra au démarrage : c'est la position de repos.</p>
    <label class="vt-cam-pick" title="Webcam utilisée pour le suivi"><span>Caméra</span><select class="vt-cam-sel"><option value="">Par défaut</option></select></label>
    <label class="switch"><input class="vt-body" type="checkbox"><span></span>Suivre le corps</label>
    <label class="switch"><input class="vt-mirror" type="checkbox" checked><span></span>Effet miroir</label>
    <div class="adjust">
      <label title="Plus lisse = moins de tremblements, un peu plus de retard"><span>Lissage</span><input class="vt-smooth" type="range" min="0" max="0.95" step="0.05" value="0.5"></label>
    </div>
    <canvas class="vt-cam" width="320" height="240" hidden></canvas>
    <button class="pill vt-calib" type="button" hidden title="Reprendre la position de repos (droit, face à la caméra)">Recalibrer</button>
    <p class="hint vt-body-msg"></p>`;
  box.prepend(el);
  const css = document.createElement('style');
  css.textContent = `
    .vtuber .vt-meter { position: relative; height: 8px; margin: 10px 2px 4px; border-radius: 99px; background: rgba(20, 24, 38, .12); overflow: hidden; }
    .vtuber .vt-meter i { position: absolute; inset: 0 auto 0 0; width: 0; background: var(--grad, #6c5cff); }
    .vtuber .vt-meter b { position: absolute; top: 0; bottom: 0; width: 2px; background: rgba(255, 255, 255, .8); }
    .vtuber .vt-msg:empty, .vtuber .vt-body-msg:empty { display: none; }
    .vtuber .vt-cam { display: block; width: 100%; margin: 8px 0 6px; border-radius: 12px; background: #000; }
    .vtuber .vt-cam[hidden], .vtuber .vt-calib[hidden] { display: none; }
    .vtuber .vt-cam-pick { display: flex; align-items: center; gap: 8px; margin: 8px 0 4px; }
    .vtuber .vt-cam-pick select { flex: 1; min-width: 0; font: inherit; color: var(--ink, #1d2233); background: rgba(255,255,255,.7); border: 1px solid var(--hair); border-radius: 10px; padding: 6px 8px; }`;
  document.head.append(css);

  const q = (s) => el.querySelector(s);
  const knob = (k) => +q(`[data-k="${k}"]`).value;
  const meter = q('.vt-meter i');
  el.querySelectorAll('.vt-meter b').forEach((b, i) => { b.style.left = TH[i] * 100 + '%'; });
  const msg = (t) => { q('.vt-msg').textContent = t; };
  const fileInput = q('input[type=file]');
  const blinkBox = q('.vt-blink');
  blinkBox.onchange = () => { if (v.blink) v.blink.off = !blinkBox.checked; };
  // settings saved with a look (the sound source is not: microphone and files are picked by hand)
  const KNOBS = ['gain', 'gate', 'release'];
  v.vtuber = {
    get: () => ({ ...Object.fromEntries(KNOBS.map((k) => [k, knob(k)])), blink: blinkBox.checked }),
    set(s) {
      for (const k of KNOBS) if (Number.isFinite(+s[k])) q(`[data-k="${k}"]`).value = s[k];
      if (typeof s.blink === 'boolean') { blinkBox.checked = s.blink; blinkBox.onchange(); }
    },
  };

  // ---------- body (webcam): bodytrack.js, loaded with MediaPipe on first use ----------
  let track = null, bodyStatusT = 0;
  const bodyBox = q('.vt-body'), mirrorBox = q('.vt-mirror'), smooth = q('.vt-smooth'), cam = q('.vt-cam'), calib = q('.vt-calib');
  const bodyMsg = (s) => { q('.vt-body-msg').textContent = s; };
  // webcam choice, kept on this computer (not in looks): machines often list virtual cameras
  // (OBS, NDI…) first, and the default one may be busy or send nothing
  const CAM_KEY = 'pangya-closet.vtuber-cam';
  const camSel = q('.vt-cam-sel');
  let camSaved = '';
  try { camSaved = localStorage.getItem(CAM_KEY) || ''; } catch { /* private mode */ }
  async function listCams() {
    let cams = [];
    try { cams = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput' && d.deviceId); } catch { /* no media devices */ }
    const keep = camSel.value || camSaved;
    camSel.replaceChildren(new Option('Par défaut', ''), ...cams.map((d, i) => new Option(d.label || `Caméra ${i + 1}`, d.deviceId)));
    camSel.value = cams.some((d) => d.deviceId === keep) ? keep : '';
  }
  listCams();
  navigator.mediaDevices?.addEventListener?.('devicechange', listCams);
  camSel.onchange = () => {
    camSaved = camSel.value;
    try { localStorage.setItem(CAM_KEY, camSaved); } catch { /* private mode */ }
    if (bodyBox.checked) bodyStart();
  };
  async function bodyStart(opts) {
    bodyMsg('Chargement du suivi…');
    try {
      if (!track) {
        track = (await import('./bodytrack.js?v=4')).createBodyTrack(v);
        v.afterAnim = () => {
          track.apply();
          const now = performance.now();
          if (track.on && now - bodyStatusT > 500) {
            bodyStatusT = now;
            bodyMsg(track.status || (track.calibN < 15 ? 'Calibrage : reste droit…' : `Suivi actif · ${track.fps} i/s`));
          }
        };
      }
      track.mirror = mirrorBox.checked; track.smooth = +smooth.value; track.preview = cam;
      await track.start({ deviceId: camSel.value || undefined, ...opts });
      cam.hidden = calib.hidden = false;
      listCams(); // labels only show once the webcam is allowed
    } catch (e) {
      bodyBox.checked = false;
      const n = e.name || e.message;
      bodyMsg(n === 'NotAllowedError' ? 'Webcam refusée : autorise la caméra pour l\'app dans les réglages du système.'
        : ['AbortError', 'NotReadableError', 'OverconstrainedError', 'NotFoundError'].includes(n)
          ? `Cette caméra ne démarre pas (${n}) : elle est peut-être utilisée par un autre logiciel. Choisis-en une autre.`
          : 'Suivi indisponible (' + n + ').');
      listCams();
    }
  }
  function bodyStop() {
    track?.stop();
    cam.hidden = calib.hidden = true;
    bodyMsg('');
  }
  bodyBox.onchange = () => (bodyBox.checked ? bodyStart() : bodyStop());
  mirrorBox.onchange = () => { if (track) { track.mirror = mirrorBox.checked; track.lm = null; track.calibrate(); } };
  smooth.oninput = () => { if (track) track.smooth = +smooth.value; };
  calib.onclick = () => track?.calibrate();
  v.bodyTrack = { start: (opts) => { bodyBox.checked = true; return bodyStart(opts); }, stop: () => { bodyBox.checked = false; bodyStop(); }, get track() { return track; } }; // tests, console

  let actx = null, analyser = null, input = null, source = null, stream = null, media = null, raf = 0;
  const buf = new Float32Array(1024);
  function audio() {
    if (!actx) {
      actx = new AudioContext();
      analyser = actx.createAnalyser();
      analyser.fftSize = 1024;
      // the voice band only: no rumble, no hiss
      input = actx.createBiquadFilter(); input.type = 'highpass'; input.frequency.value = 90;
      const lp = actx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 3500;
      input.connect(lp).connect(analyser);
    }
    actx.resume();
    return actx;
  }
  const mark = (src) => el.querySelectorAll('.vt-src button').forEach((b) => b.classList.toggle('on', b.dataset.src === src));

  function stop() {
    source?.disconnect(); source = null;
    stream?.getTracks().forEach((t) => t.stop()); stream = null;
    if (media) { media.pause(); URL.revokeObjectURL(media.src); media = null; }
    cancelAnimationFrame(raf); raf = 0;
    env = 0; level = 0;
    meter.style.width = '0';
    v.setMouth(0);
    mark('off');
  }

  async function startMic() {
    stop();
    msg('');
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (e) {
      msg('Micro refusé ou absent (' + (e.name || e.message) + ').');
      return;
    }
    source = audio().createMediaStreamSource(stream);
    source.connect(input);
    mark('mic');
    run();
  }

  function startFile(file) {
    stop();
    msg('');
    media = new Audio(URL.createObjectURL(file));
    const c = audio();
    source = c.createMediaElementSource(media);
    source.connect(input);
    source.connect(c.destination); // heard as well
    media.onended = stop;
    media.play().catch((e) => { msg('Lecture impossible (' + e.message + ').'); stop(); });
    mark('file');
    run();
  }

  el.querySelectorAll('.vt-src button').forEach((b) => {
    b.onclick = () => {
      if (b.dataset.src === 'mic') startMic();
      else if (b.dataset.src === 'file') fileInput.click();
      else stop();
    };
  });
  fileInput.onchange = () => { const f = fileInput.files[0]; fileInput.value = ''; if (f) startFile(f); };

  // envelope: fast attack, adjustable release; opening 0..3 with some hysteresis and a minimum hold
  let env = 0, level = 0, levelT = 0, last = 0;
  function run() {
    last = performance.now();
    const tick = (now) => {
      if (!source) return;
      const dt = now - last; last = now;
      analyser.getFloatTimeDomainData(buf);
      let rms = 0;
      for (const x of buf) rms += x * x;
      rms = Math.sqrt(rms / buf.length);
      const x = Math.max(0, Math.min(1, (rms * knob('gain') - knob('gate')) * 2));
      env += (x - env) * Math.min(1, dt / (x > env ? 25 : knob('release')));
      let target = TH.filter((t) => env > t).length;
      if (target < level && env > TH[level - 1] - 0.05) target = level; // hysteresis on the way down
      if (target !== level && now - levelT > 55) { level = target; levelT = now; }
      v.setMouth(level);
      meter.style.width = (env * 100).toFixed(1) + '%';
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  }
}
