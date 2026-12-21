// Window chrome of the desktop app, added to every page by preload.js (the window has no Windows
// title bar): drag grip, settings, minimize, maximize, close; plus the optional kawaii Y2K
// round pastel cursors and the sparkles that fall from the cursor, and the update card (a new
// version on GitHub: install it from the app). Settings kept in localStorage.
(() => {
  'use strict';
  if (window.__closetChrome || !window.closet) return;
  window.__closetChrome = true;
  const C = window.closet;
  const KEY = 'closet.settings';
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const settings = Object.assign({ cursor: true, sparkles: !reduce, updates: true }, (() => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } })());
  const save = () => localStorage.setItem(KEY, JSON.stringify(settings));
  const MAC = C.platform === 'darwin';
  const MOD = MAC ? '⌘' : 'Ctrl+';

  // macOS: the pages say "Ctrl"; the shortcuts take Cmd there (viewer/main.js reads metaKey).
  // Rewrites the static hints: <kbd>Ctrl</kbd>, "(Ctrl+Z)" in titles, the key strip of the Closet.
  function macLabels() {
    for (const k of document.querySelectorAll('kbd')) if (k.textContent === 'Ctrl') k.textContent = '⌘';
    for (const el of document.querySelectorAll('[title*="Ctrl+"]')) el.title = el.title.replace(/Ctrl\+/g, '⌘');
    for (const el of document.querySelectorAll('#keys')) el.textContent = el.textContent.replace(/Ctrl\+/g, '⌘');
    const close = document.getElementById('cc-close');
    if (close) close.title = 'Fermer (⌘W)';
  }

  // ---------- styles ----------
  // Hotspots: HOT in tools/build_cursors.py. Plain url() first (fallback), then image-set() with the @2x file for HiDPI.
  const cur = (n, x, y, fb, imp = '') => `cursor: url("/cursors/${n}.png") ${x} ${y}, ${fb}${imp}; ` +
    `cursor: image-set(url("/cursors/${n}.png") 1x, url("/cursors/${n}@2x.png") 2x) ${x} ${y}, ${fb}${imp};`;
  const css = `
  #cc-drag { position: fixed; inset: 0 0 auto 0; height: 10px; z-index: 2147483000; -webkit-app-region: drag; }
  #cc-bar { position: fixed; top: 12px; right: 14px; z-index: 2147483001; display: flex; align-items: center; gap: 2px; padding: 4px;
    border-radius: 16px; background: rgba(255,255,255,.62); border: 1px solid rgba(255,255,255,.85);
    box-shadow: 0 8px 28px rgba(18,22,40,.12), 0 1px 4px rgba(18,22,40,.06); backdrop-filter: blur(16px) saturate(1.3);
    font: 600 13px Inter, "Segoe UI", system-ui, sans-serif; color: #141826; -webkit-app-region: drag; user-select: none; }
  #cc-bar button { -webkit-app-region: no-drag; width: 34px; height: 30px; display: grid; place-items: center; border: 0; border-radius: 11px;
    background: transparent; color: #3c4256; cursor: pointer; padding: 0; transition: background .15s, color .15s; box-shadow: none; }
  #cc-bar button:hover { background: rgba(108,92,255,.12); color: #6c5cff; }
  #cc-bar button.cc-close:hover { background: #ffc4dd; color: #b0275e; }
  #cc-bar svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
  #cc-bar .cc-grip { width: 18px; height: 30px; display: grid; place-items: center; color: #a3a8b8; }
  #cc-bar .cc-sep { width: 1px; height: 18px; background: rgba(20,24,38,.1); margin: 0 3px; }
  #cc-menu { position: fixed; top: 56px; right: 14px; z-index: 2147483002; width: 280px; padding: 8px; border-radius: 16px;
    background: rgba(255,255,255,.9); border: 1px solid #fff; box-shadow: 0 16px 44px rgba(18,22,40,.18); backdrop-filter: blur(18px);
    font: 500 13px Inter, "Segoe UI", system-ui, sans-serif; color: #141826; }
  #cc-menu[hidden] { display: none; }
  #cc-menu h3 { margin: 6px 10px 6px; font-size: 11px; text-transform: uppercase; letter-spacing: .06em; color: #687084; }
  #cc-menu label, #cc-menu .cc-item { display: flex; align-items: center; gap: 10px; width: 100%; padding: 9px 10px; border-radius: 10px;
    border: 0; background: none; font: inherit; color: inherit; text-align: left; cursor: pointer; }
  #cc-menu label:hover, #cc-menu .cc-item:hover { background: rgba(108,92,255,.08); }
  #cc-menu small { display: block; color: #687084; font-size: 11.5px; }
  #cc-menu kbd { margin-left: auto; font: 600 11px ui-monospace, Consolas, monospace; color: #687084; }
  #cc-menu .cc-sw { margin-left: auto; flex: none; width: 34px; height: 20px; border-radius: 99px; background: #d9dce6; position: relative; transition: background .2s; }
  #cc-menu .cc-sw::after { content: ""; position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 50%; background: #fff;
    box-shadow: 0 1px 3px rgba(0,0,0,.2); transition: transform .2s; }
  #cc-menu input { display: none; }
  #cc-menu input:checked + span + .cc-sw { background: linear-gradient(135deg, #b9a8ff, #ffb3d1); }
  #cc-menu input:checked + span + .cc-sw::after { transform: translateX(14px); }
  #cc-menu hr { border: 0; height: 1px; background: rgba(20,24,38,.08); margin: 6px 4px; }
  #cc-sparkles { position: fixed; inset: 0; width: 100vw; height: 100vh; pointer-events: none; z-index: 2147483003; image-rendering: pixelated; }
  html.cc-cursor, html.cc-cursor body { ${cur('arrow', 3, 1, 'default')} }
  html.cc-cursor :is(a, button, label, select, summary, [role=button], [role=tab], [onclick], input[type=checkbox], input[type=radio],
    input[type=range], input[type=color], input[type=file], .btn, .chip, .item, .swatch, li[data-id], [data-slot]) { ${cur('pointer', 13, 1, 'pointer', ' !important')} }
  html.cc-cursor :is(input:not([type]), input[type=text], input[type=search], input[type=number], textarea, [contenteditable=true]) { ${cur('text', 16, 16, 'text', ' !important')} }
  html.cc-cursor canvas { ${cur('grab', 16, 16, 'grab', ' !important')} }
  html.cc-cursor canvas:active { ${cur('grabbing', 16, 16, 'grabbing', ' !important')} }
  html.cc-cursor.cc-busy, html.cc-cursor.cc-busy * { ${cur('wait', 3, 1, 'progress', ' !important')} }
  #cc-up { position: fixed; right: 18px; bottom: 18px; z-index: 2147483002; width: 320px; padding: 16px 16px 14px; border-radius: 18px;
    background: rgba(255,255,255,.92); border: 1px solid #fff; box-shadow: 0 16px 44px rgba(18,22,40,.2); backdrop-filter: blur(18px);
    font: 500 13px Inter, "Segoe UI", system-ui, sans-serif; color: #141826; }
  #cc-up[hidden] { display: none; }
  #cc-up b { display: block; font-size: 14px; margin: 0 22px 3px 0; }
  #cc-up p { margin: 0; color: #687084; font-size: 12.5px; line-height: 1.45; }
  #cc-up button { all: unset; box-sizing: border-box; cursor: pointer; }
  #cc-up .cc-up-x { position: absolute; top: 8px; right: 8px; width: 26px; height: 26px; border: 0; border-radius: 9px; background: none;
    display: grid; place-items: center; color: #8a90a2; font-size: 17px; line-height: 1; }
  #cc-up .cc-up-x:hover { background: rgba(108,92,255,.1); color: #6c5cff; }
  #cc-up .cc-up-row { display: flex; align-items: center; gap: 8px; margin-top: 12px; flex-wrap: wrap; }
  #cc-up .cc-up-row button { border-radius: 11px; padding: 8px 13px; font: 600 12.5px Inter, "Segoe UI", system-ui, sans-serif;
    background: rgba(20,24,38,.06); color: #3c4256; }
  #cc-up .cc-up-row button:hover { background: rgba(108,92,255,.12); color: #6c5cff; }
  #cc-up .cc-up-row button.cc-up-main { background: linear-gradient(135deg, #8f7bff, #ff8fbf); color: #fff; }
  #cc-up .cc-up-row button.cc-up-main:hover { filter: brightness(1.06); }
  #cc-up .cc-up-row.cc-up-links { justify-content: space-between; margin-top: 8px; }
  #cc-up .cc-up-row button.cc-up-link { background: none; padding: 4px 2px; color: #6c5cff; font-weight: 500; }
  #cc-up .cc-up-row button.cc-up-link:hover { text-decoration: underline; }
  #cc-up .cc-up-row button.cc-up-link.cc-up-dim { color: #8a90a2; }
  #cc-up .cc-up-bar { height: 8px; margin-top: 12px; border-radius: 99px; background: #e6e8f0; overflow: hidden; }
  #cc-up .cc-up-bar i { display: block; height: 100%; width: 0; border-radius: 99px; background: linear-gradient(90deg, #b9a8ff, #ffb3d1); transition: width .2s; }
  html.cc-cursor :disabled { ${cur('arrow', 3, 1, 'default', ' !important')} }`;

  const icon = {
    grip: '<svg viewBox="0 0 24 24" style="stroke-width:2.6"><path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01"/></svg>',
    gear: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/></svg>',
    min: '<svg viewBox="0 0 24 24"><path d="M6 12h12"/></svg>',
    max: '<svg viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12" rx="2.5"/></svg>',
    restore: '<svg viewBox="0 0 24 24"><rect x="5" y="9" width="10" height="10" rx="2.2"/><path d="M9 9V7.2A2.2 2.2 0 0 1 11.2 5h5.6A2.2 2.2 0 0 1 19 7.2v5.6a2.2 2.2 0 0 1-2.2 2.2H15"/></svg>',
    close: '<svg viewBox="0 0 24 24"><path d="M7 7l10 10M17 7 7 17"/></svg>',
  };

  function mount() {
    const style = document.createElement('style');
    style.id = 'cc-style';
    style.textContent = css;
    document.head.appendChild(style);
    document.body.insertAdjacentHTML('beforeend', `
      <div id="cc-drag"></div>
      <div id="cc-bar" role="toolbar" aria-label="Fenêtre">
        <span class="cc-grip" title="Déplacer la fenêtre (double-clic : agrandir)">${icon.grip}</span>
        <button id="cc-set" title="Réglages de l'app">${icon.gear}</button>
        <span class="cc-sep"></span>
        <button id="cc-min" title="Réduire">${icon.min}</button>
        <button id="cc-max" title="Agrandir">${icon.max}</button>
        <button id="cc-close" class="cc-close" title="Fermer (Alt+F4)">${icon.close}</button>
      </div>
      <div id="cc-menu" hidden>
        <h3>Réglages</h3>
        <label><input type="checkbox" id="cc-o-cursor"><span>Curseurs kawaii<small>Pastel tout ronds façon web 2000</small></span><i class="cc-sw"></i></label>
        <label><input type="checkbox" id="cc-o-sparkles"><span>Paillettes du curseur<small>Des étoiles tombent quand il bouge</small></span><i class="cc-sw"></i></label>
        <hr>
        <label><input type="checkbox" id="cc-o-nogpu"><span>Mode compatibilité<small>Sans accélération graphique, si l'affichage plante. Redémarre l'app.</small></span><i class="cc-sw"></i></label>
        <hr>
        <button class="cc-item" id="cc-full">Plein écran<kbd>${MAC ? '⌃⌘F' : 'F11'}</kbd></button>
        <button class="cc-item" id="cc-closet">Ouvrir le Closet<kbd>${MOD}O</kbd></button>
        <button class="cc-item" id="cc-manage">Gérer le client du jeu<kbd>${MOD}M</kbd></button>
        <hr>
        <h3>Mises à jour</h3>
        <label><input type="checkbox" id="cc-o-updates"><span>Vérifier au démarrage<small>Propose d'installer les nouvelles versions</small></span><i class="cc-sw"></i></label>
        <button class="cc-item" id="cc-check">Rechercher maintenant<kbd id="cc-ver"></kbd></button>
      </div>
      <div id="cc-up" role="status" aria-live="polite" hidden></div>`);
    const $ = (id) => document.getElementById(id);
    if (MAC) macLabels();
    const menu = $('cc-menu');
    $('cc-min').onclick = () => C.win.minimize();
    $('cc-max').onclick = () => C.win.toggleMaximize();
    $('cc-close').onclick = () => C.win.close();
    document.querySelector('#cc-bar .cc-grip').ondblclick = () => C.win.toggleMaximize();
    $('cc-set').onclick = (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; };
    document.addEventListener('pointerdown', (e) => { if (!menu.hidden && !menu.contains(e.target) && e.target !== $('cc-set')) menu.hidden = true; }, true);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.hidden) { menu.hidden = true; e.stopPropagation(); } }, true);
    $('cc-full').onclick = () => { menu.hidden = true; C.win.toggleFullScreen(); };
    $('cc-closet').onclick = () => { location.href = '/viewer/'; };
    $('cc-manage').onclick = () => { location.href = '/?manage=1'; };
    const bind = (id, key, apply) => {
      const box = $(id);
      box.checked = settings[key];
      box.onchange = () => { settings[key] = box.checked; save(); apply(); };
      apply();
    };
    bind('cc-o-cursor', 'cursor', () => document.documentElement.classList.toggle('cc-cursor', settings.cursor));
    bind('cc-o-sparkles', 'sparkles', () => sparkles.enable(settings.sparkles));
    bind('cc-o-updates', 'updates', () => {});
    $('cc-check').onclick = () => { menu.hidden = true; updates.check(true); };
    const nogpu = $('cc-o-nogpu');
    C.gpu.get().then((g) => { nogpu.checked = g.noGpu; });
    nogpu.onchange = async () => {
      if (!(await C.confirm(nogpu.checked ? "Passer en mode compatibilité ? L'app redémarre sans accélération graphique (plus lent)." : "Réactiver l'accélération graphique ? L'app redémarre."))) { nogpu.checked = !nogpu.checked; return; }
      C.gpu.set(nogpu.checked);
    };
    updates.init();
    const setMax = (m) => { $('cc-max').innerHTML = m ? icon.restore : icon.max; $('cc-max').title = m ? 'Restaurer' : 'Agrandir'; };
    C.win.onState((s) => { setMax(s.maximized); $('cc-bar').style.display = s.fullscreen ? 'none' : ''; $('cc-drag').style.display = s.fullscreen ? 'none' : ''; });
    C.win.state().then((s) => setMax(s.maximized));
  }

  // ---------- updates: card in the bottom right corner ----------
  // Checks once per app session (sessionStorage) when the setting is on, or on demand (settings
  // menu, Closet menu). "Ignorer cette version" keeps quiet until a newer one is out.
  const updates = (() => {
    const U = C.update;
    const SKIP = 'closet.update.skip', SEEN = 'closet.update.seen';
    let info = null, busy = false;
    const card = () => document.getElementById('cc-up');
    const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const mb = (n) => (n / 1048576).toFixed(n < 1048576 * 10 ? 1 : 0).replace('.', ',') + ' Mo';
    const hide = () => { if (!busy) card().hidden = true; };

    function show(html, actions) {
      const el = card();
      el.innerHTML = `<button class="cc-up-x" title="Fermer">×</button>${html}`;
      el.hidden = false;
      el.querySelector('.cc-up-x').onclick = async () => {
        if (busy) {
          if (!(await C.confirm('Annuler le téléchargement de la mise à jour ?'))) return;
          U.cancel();
          return; // the failed download shows its card
        }
        el.hidden = true;
      };
      for (const [sel, fn] of Object.entries(actions || {})) { const b = el.querySelector(sel); if (b) b.onclick = fn; }
    }

    function skip() { localStorage.setItem(SKIP, info.version); hide(); }
    const page = () => { U.openPage(); hide(); };

    function offer() {
      const size = info.asset ? ` (${mb(info.asset.size)})` : '';
      const head = `<b>Pangya Closet ${esc(info.version)} est sortie</b>`;
      if (!info.canInstall) {
        show(`${head}<p>Tu as la version ${esc(info.current)}. Télécharge l'installateur sur la page de la version.</p>
          <div class="cc-up-row"><button class="cc-up-main" data-a="page">Ouvrir la page</button><button data-a="skip">Ignorer cette version</button></div>`,
        { '[data-a=page]': page, '[data-a=skip]': skip });
        return;
      }
      show(`${head}<p>Tu as la version ${esc(info.current)}.
        ${info.platform === 'darwin' ? "Le DMG s'ouvrira : glisse Pangya Closet dans Applications pour remplacer l'ancienne." : "L'app se fermera, s'installera puis se relancera toute seule."}</p>
        <div class="cc-up-row"><button class="cc-up-main" data-a="go">Installer${size}</button><button data-a="later">Plus tard</button></div>
        <div class="cc-up-row cc-up-links"><button class="cc-up-link" data-a="notes">Voir les nouveautés</button><button class="cc-up-link cc-up-dim" data-a="skip">Ignorer cette version</button></div>`,
      { '[data-a=go]': install, '[data-a=later]': hide, '[data-a=notes]': () => U.openPage(), '[data-a=skip]': skip });
    }

    async function install() {
      const st = await C.state().catch(() => null);
      if (st && st.downloading && !(await C.confirm('Le téléchargement du client du jeu sera mis en pause (il reprendra au prochain lancement). Installer la mise à jour ?'))) return;
      busy = true;
      show(`<b>Téléchargement de la version ${esc(info.version)}…</b><p id="cc-up-txt">0 %</p><div class="cc-up-bar"><i id="cc-up-fill"></i></div>`);
      const r = await U.download();
      if (!r.ok) {
        busy = false;
        show(`<b>La mise à jour n'a pas pu être téléchargée</b><p>${esc(r.error)}</p>
          <div class="cc-up-row"><button class="cc-up-main" data-a="retry">Réessayer</button><button data-a="page">Ouvrir la page</button></div>`,
        { '[data-a=retry]': install, '[data-a=page]': page });
        return;
      }
      show(info.platform === 'darwin'
        ? `<b>Presque fini</b><p>Le DMG s'ouvre et l'app se ferme : glisse Pangya Closet dans Applications et choisis « Remplacer ».</p>`
        : `<b>Installation…</b><p>Pangya Closet se ferme et se relance dans un instant.</p>`);
      const i = await U.install();
      busy = false;
      if (!i.ok) show(`<b>Installation impossible</b><p>${esc(i.error)}</p><div class="cc-up-row"><button data-a="page">Ouvrir la page</button></div>`,
        { '[data-a=page]': page });
    }

    async function check(manual) {
      if (busy) { card().hidden = false; return; }
      if (manual) show('<b>Recherche de mises à jour…</b><p>&nbsp;</p>');
      const r = await U.check(manual);
      if (!r.ok) {
        if (manual) show(`<b>Impossible de vérifier</b><p>${esc(r.error)}</p><div class="cc-up-row"><button class="cc-up-main" data-a="retry">Réessayer</button></div>`,
          { '[data-a=retry]': () => check(true) });
        return;
      }
      info = r;
      if (r.available && (manual || localStorage.getItem(SKIP) !== r.version)) { offer(); return; }
      if (manual) { show(`<b>Pangya Closet est à jour</b><p>Version ${esc(r.current)}.</p>`); setTimeout(hide, 3500); }
    }

    return {
      check,
      init() {
        if (!U) { document.getElementById('cc-check').hidden = true; return; }
        U.version().then((v) => { document.getElementById('cc-ver').textContent = 'v' + v; });
        U.onProgress((p) => {
          const fill = document.getElementById('cc-up-fill'), txt = document.getElementById('cc-up-txt');
          if (fill) fill.style.width = (100 * p.received / p.total).toFixed(1) + '%';
          if (txt) txt.textContent = `${Math.floor(100 * p.received / p.total)} %  ·  ${mb(p.received)} sur ${mb(p.total)}`;
        });
        U.onOpen(() => check(true));
        // automatic check: once per app session, a few seconds after the first page opens
        if (settings.updates && !sessionStorage.getItem(SEEN)) {
          sessionStorage.setItem(SEEN, '1');
          setTimeout(() => check(false), 4000);
        }
      },
    };
  })();

  // ---------- sparkles: little pixel stars and glitter falling from the cursor ----------
  const sparkles = (() => {
    const COLORS = ['#ffc8de', '#cdbeff', '#beeede', '#ffeca0', '#bfe1ff', '#ffffff'];
    const PX = 2; // one art pixel = 2 css px
    // shapes on a pixel grid: dot, plus, 4-point star, tiny heart
    const SHAPES = [
      [[0, 0]],
      [[0, -1], [-1, 0], [0, 0], [1, 0], [0, 1]],
      [[0, -2], [0, -1], [-2, 0], [-1, 0], [0, 0], [1, 0], [2, 0], [0, 1], [0, 2]],
      [[-1, -1], [1, -1], [-2, 0], [-1, 0], [0, 0], [1, 0], [2, 0], [-1, 1], [0, 1], [1, 1], [0, 2]],
    ];
    let canvas = null, ctx = null, on = false, raf = 0, last = 0, lx = -1, ly = -1, dpr = 1;
    const parts = [];

    function resize() {
      dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(innerWidth * dpr);
      canvas.height = Math.round(innerHeight * dpr);
    }
    function spawn(x, y, n) {
      for (let i = 0; i < n && parts.length < 90; i++) {
        const big = Math.random() < 0.28;
        parts.push({
          x: x + (Math.random() - 0.5) * 10, y: y + 6 + Math.random() * 6,
          vx: (Math.random() - 0.5) * 40, vy: 10 + Math.random() * 30,
          life: 0, max: 0.9 + Math.random() * 0.8,
          shape: big ? SHAPES[2 + (Math.random() < 0.3 ? 1 : 0)] : SHAPES[Math.random() < 0.5 ? 0 : 1],
          color: COLORS[(Math.random() * COLORS.length) | 0], tw: Math.random() * 6.28,
        });
      }
      if (!raf) { last = performance.now(); raf = requestAnimationFrame(tick); }
    }
    function tick(now) {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      for (let i = parts.length - 1; i >= 0; i--) {
        const p = parts[i];
        p.life += dt;
        if (p.life >= p.max) { parts.splice(i, 1); continue; }
        p.vy += 70 * dt; // soft gravity
        p.vx *= 0.97;
        p.x += p.vx * dt; p.y += p.vy * dt;
        const t = p.life / p.max;
        // twinkle, then fade out
        ctx.globalAlpha = Math.min(1, (1 - t) * 1.6) * (0.75 + 0.25 * Math.sin(p.tw + p.life * 18));
        const bx = Math.round(p.x / PX) * PX, by = Math.round(p.y / PX) * PX;
        // soft plum edge only on the bigger stars, so they read on light backgrounds
        if (p.shape.length > 5) {
          ctx.fillStyle = 'rgba(93,78,122,.35)';
          for (const [dx, dy] of p.shape) ctx.fillRect(bx + dx * PX + 1, by + dy * PX + 1, PX, PX);
        }
        ctx.fillStyle = p.color;
        for (const [dx, dy] of p.shape) ctx.fillRect(bx + dx * PX, by + dy * PX, PX, PX);
      }
      ctx.globalAlpha = 1;
      raf = parts.length ? requestAnimationFrame(tick) : 0;
      if (!raf) ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    function move(e) {
      if (lx < 0) { lx = e.clientX; ly = e.clientY; return; }
      const d = Math.hypot(e.clientX - lx, e.clientY - ly);
      if (d < 7) return;
      spawn(e.clientX, e.clientY, Math.min(3, 1 + (d / 26) | 0));
      lx = e.clientX; ly = e.clientY;
    }
    const click = (e) => spawn(e.clientX, e.clientY, 10);
    return {
      enable(v) {
        if (v === on) return;
        on = v;
        if (on) {
          canvas = document.createElement('canvas');
          canvas.id = 'cc-sparkles';
          document.body.appendChild(canvas);
          ctx = canvas.getContext('2d');
          resize();
          addEventListener('resize', resize);
          addEventListener('pointermove', move, { passive: true });
          addEventListener('pointerdown', click, { passive: true });
        } else {
          removeEventListener('resize', resize);
          removeEventListener('pointermove', move);
          removeEventListener('pointerdown', click);
          cancelAnimationFrame(raf); raf = 0; parts.length = 0;
          canvas.remove(); canvas = ctx = null; lx = -1;
        }
      },
    };
  })();

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
})();
