// Window chrome of the desktop app, added to every page by preload.js (the window has no Windows
// title bar): drag grip, settings, minimize, maximize, close; plus the optional kawaii Y2K
// pixel-art cursors and the sparkles that fall from the cursor. Settings kept in localStorage.
(() => {
  'use strict';
  if (window.__closetChrome || !window.closet) return;
  window.__closetChrome = true;
  const C = window.closet;
  const KEY = 'closet.settings';
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const settings = Object.assign({ cursor: true, sparkles: !reduce }, (() => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } })());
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
  const cur = (n, x, y, fb) => `url("/cursors/${n}.png") ${x} ${y}, ${fb}`;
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
  html.cc-cursor, html.cc-cursor body { cursor: ${cur('arrow', 0, 0, 'default')}; }
  html.cc-cursor :is(a, button, label, select, summary, [role=button], [role=tab], [onclick], input[type=checkbox], input[type=radio],
    input[type=range], input[type=color], input[type=file], .btn, .chip, .item, .swatch, li[data-id], [data-slot]) { cursor: ${cur('pointer', 10, 0, 'pointer')} !important; }
  html.cc-cursor :is(input:not([type]), input[type=text], input[type=search], input[type=number], textarea, [contenteditable=true]) { cursor: ${cur('text', 15, 16, 'text')} !important; }
  html.cc-cursor canvas { cursor: ${cur('grab', 16, 16, 'grab')} !important; }
  html.cc-cursor canvas:active { cursor: ${cur('grabbing', 16, 16, 'grabbing')} !important; }
  html.cc-cursor.cc-busy, html.cc-cursor.cc-busy * { cursor: ${cur('wait', 0, 0, 'progress')} !important; }
  html.cc-cursor :disabled { cursor: ${cur('arrow', 0, 0, 'default')} !important; }`;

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
        <label><input type="checkbox" id="cc-o-cursor"><span>Curseurs kawaii<small>Pixel art pastel façon web 2000</small></span><i class="cc-sw"></i></label>
        <label><input type="checkbox" id="cc-o-sparkles"><span>Paillettes du curseur<small>Des étoiles tombent quand il bouge</small></span><i class="cc-sw"></i></label>
        <hr>
        <button class="cc-item" id="cc-full">Plein écran<kbd>${MAC ? '⌃⌘F' : 'F11'}</kbd></button>
        <button class="cc-item" id="cc-closet">Ouvrir le Closet<kbd>${MOD}O</kbd></button>
        <button class="cc-item" id="cc-manage">Gérer le client du jeu<kbd>${MOD}M</kbd></button>
      </div>`);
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
    const setMax = (m) => { $('cc-max').innerHTML = m ? icon.restore : icon.max; $('cc-max').title = m ? 'Restaurer' : 'Agrandir'; };
    C.win.onState((s) => { setMax(s.maximized); $('cc-bar').style.display = s.fullscreen ? 'none' : ''; $('cc-drag').style.display = s.fullscreen ? 'none' : ''; });
    C.win.state().then((s) => setMax(s.maximized));
  }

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
