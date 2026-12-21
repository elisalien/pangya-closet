// Skin marks and stickers: freckles, blush, beauty marks, kawaii bandages, stickers.
//
// Each mark is one or more decals projected in the character's bind-pose space (all the
// pieces of a character share it: Y up, face toward -Z). The projection runs in the same
// shader as the skin tone (main.js addTint), on the game texture's colour, before lighting:
// the marks follow the animation, take the "Jeu" / "Toon" / "Plat" shading, and are hidden
// by hair and clothes (only skin texels take them, except stickers on skin textures).
// The stamps are painted here in the game's style: soft gradients, warm brown outlines,
// white highlights, at about the texel density of the game's face textures.
import * as THREE from 'three';
import { TATTOO_STAMPS, COLOUR_STAMPS, TATTOOS, TATTOO_ZONES, INKS, rng } from './tattoos.js?v=3';

// tattoos of the whole body take a dozen: 32 vec3/vec4 x 7 arrays stays well under the
// fragment uniform limit of desktop GPUs (1024 vectors)
export const MAX_DECALS = 32;

// ---------- stamps (painted once into one atlas) ----------
function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}
function heartPath(g, cx, cy, s) {
  g.beginPath();
  g.moveTo(cx, cy + s * 0.9);
  g.bezierCurveTo(cx - s * 1.3, cy + s * 0.05, cx - s * 0.95, cy - s * 0.95, cx, cy - s * 0.35);
  g.bezierCurveTo(cx + s * 0.95, cy - s * 0.95, cx + s * 1.3, cy + s * 0.05, cx, cy + s * 0.9);
  g.closePath();
}
function starPath(g, cx, cy, r, inner = 0.48, n = 5) {
  g.beginPath();
  for (let i = 0; i < n * 2; i++) {
    const a = -Math.PI / 2 + i * Math.PI / n, rr = i % 2 ? r * inner : r;
    g.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
  }
  g.closePath();
}

// bandage colourways: strip, pad, motif on the wings, outline
export const BAND_STYLES = [
  { id: 'beige', label: 'Classique', hi: '#fbe2c6', base: '#efc49b', lo: '#d9a679', pad: '#fff4e6', padDot: '#e7c7a8', line: '#9a6446', motif: null },
  { id: 'rose', label: 'Rose cœurs', hi: '#ffe0ea', base: '#ffb3cb', lo: '#ef8eae', pad: '#fff6f9', padDot: '#f6c4d4', line: '#b4587a', motif: ['heart', '#ffffff'] },
  { id: 'bleu', label: 'Bleu étoiles', hi: '#e3f1ff', base: '#a9d2fb', lo: '#82b5ea', pad: '#ffffff', padDot: '#cfe2f6', line: '#4f77a8', motif: ['star', '#fff3a0'] },
  { id: 'menthe', label: 'Menthe pois', hi: '#e5fbf0', base: '#b2ead0', lo: '#86d3b1', pad: '#ffffff', padDot: '#c9eedd', line: '#4b9575', motif: ['dot', '#ffffff'] },
  { id: 'lilas', label: 'Lilas', hi: '#f2e9ff', base: '#d2bdf5', lo: '#b39be3', pad: '#fffaff', padDot: '#e2d4f7', line: '#7a5fae', motif: ['heart', '#fff0fb'] },
  { id: 'jaune', label: 'Poussin', hi: '#fff8d6', base: '#ffe48a', lo: '#f5c95a', pad: '#fffdf2', padDot: '#f3e1a6', line: '#b08a2c', motif: ['star', '#ffffff'] },
];

// one bandage strip, horizontal, in a w × h box (centred)
function drawBandage(g, w, h, st) {
  const bh = h * 0.62, bw = w * 0.94, x = (w - bw) / 2, y = (h - bh) / 2, r = bh / 2;
  g.save();
  g.shadowColor = 'rgba(90, 45, 30, .28)';
  g.shadowBlur = 3; g.shadowOffsetY = 1.5;
  roundRect(g, x, y, bw, bh, r);
  const gr = g.createLinearGradient(0, y, 0, y + bh);
  gr.addColorStop(0, st.hi); gr.addColorStop(0.45, st.base); gr.addColorStop(1, st.lo);
  g.fillStyle = gr;
  g.fill();
  g.restore();
  g.save();
  roundRect(g, x, y, bw, bh, r);
  g.clip();
  // breathing holes on the wings
  const padW = bw * 0.34, px = (w - padW) / 2;
  g.fillStyle = 'rgba(120, 70, 50, .18)';
  for (const side of [0, 1]) {
    const x0 = side ? px + padW + bh * 0.25 : x + bh * 0.35, x1 = side ? x + bw - bh * 0.35 : px - bh * 0.25;
    for (let yy = y + bh * 0.3; yy < y + bh * 0.8; yy += bh * 0.25) {
      for (let xx = x0; xx <= x1; xx += bh * 0.25) { g.beginPath(); g.arc(xx, yy, bh * 0.035, 0, 7); g.fill(); }
    }
  }
  // motif on the wings
  if (st.motif) {
    const [kind, col] = st.motif;
    g.fillStyle = col;
    g.strokeStyle = 'rgba(0,0,0,.08)';
    g.lineWidth = 1;
    const spots = [[x + bh * 0.62, y + bh * 0.38, 1], [x + bh * 1.15, y + bh * 0.68, 0.8], [x + bw - bh * 0.62, y + bh * 0.62, 1], [x + bw - bh * 1.15, y + bh * 0.34, 0.8]];
    for (const [sx, sy, k] of spots) {
      const s = bh * 0.2 * k;
      if (kind === 'heart') heartPath(g, sx, sy, s);
      else if (kind === 'star') starPath(g, sx, sy, s * 1.25);
      else { g.beginPath(); g.arc(sx, sy, s * 0.75, 0, 7); }
      g.fill(); g.stroke();
    }
  }
  // central pad
  roundRect(g, px, y + bh * 0.12, padW, bh * 0.76, bh * 0.16);
  const pg = g.createLinearGradient(0, y, 0, y + bh);
  pg.addColorStop(0, '#ffffff'); pg.addColorStop(1, st.pad);
  g.fillStyle = pg;
  g.fill();
  g.strokeStyle = st.padDot; g.lineWidth = 1.2; g.stroke();
  g.fillStyle = st.padDot;
  for (let yy = y + bh * 0.28; yy < y + bh * 0.8; yy += bh * 0.17) {
    for (let xx = px + padW * 0.14; xx < px + padW * 0.9; xx += padW * 0.17) { g.beginPath(); g.arc(xx, yy, bh * 0.028, 0, 7); g.fill(); }
  }
  // soft shade on the lower half, sheen on the top
  const sh = g.createLinearGradient(0, y, 0, y + bh);
  sh.addColorStop(0.55, 'rgba(120,60,40,0)'); sh.addColorStop(1, 'rgba(120,60,40,.16)');
  g.fillStyle = sh;
  g.fillRect(x, y, bw, bh);
  g.restore();
  g.strokeStyle = 'rgba(255,255,255,.65)';
  g.lineWidth = bh * 0.07; g.lineCap = 'round';
  g.beginPath(); g.moveTo(x + r * 0.8, y + bh * 0.2); g.lineTo(x + bw - r * 0.8, y + bh * 0.2); g.stroke();
  roundRect(g, x, y, bw, bh, r);
  g.strokeStyle = st.line; g.globalAlpha = 0.8; g.lineWidth = Math.max(1.5, bh * 0.05); g.stroke();
  g.globalAlpha = 1;
}
function drawCross(g, w, h, st) {
  for (const a of [-Math.PI / 4, Math.PI / 4]) {
    g.save();
    g.translate(w / 2, h / 2); g.rotate(a); g.translate(-w * 0.62, -h * 0.2);
    drawBandage(g, w * 1.24, h * 0.4, st);
    g.restore();
  }
}
// die-cut sticker: white border, glossy fill
function drawSticker(g, w, h, path, top, bottom, line) {
  g.save();
  g.shadowColor = 'rgba(90, 45, 30, .3)'; g.shadowBlur = 3; g.shadowOffsetY = 1.5;
  path(); g.lineJoin = 'round';
  g.strokeStyle = '#ffffff'; g.lineWidth = w * 0.13; g.stroke();
  g.restore();
  path();
  g.strokeStyle = 'rgba(150, 90, 80, .35)'; g.lineWidth = w * 0.13 + 2; g.globalCompositeOperation = 'destination-over'; g.stroke();
  g.globalCompositeOperation = 'source-over';
  path();
  const gr = g.createLinearGradient(0, h * 0.15, 0, h * 0.85);
  gr.addColorStop(0, top); gr.addColorStop(1, bottom);
  g.fillStyle = gr; g.fill();
  g.strokeStyle = line; g.lineWidth = 1.2; g.stroke();
  g.fillStyle = 'rgba(255,255,255,.75)';
  g.beginPath(); g.ellipse(w * 0.36, h * 0.36, w * 0.09, h * 0.055, -0.6, 0, 7); g.fill();
  g.beginPath(); g.arc(w * 0.27, h * 0.47, w * 0.025, 0, 7); g.fill();
}
// skin marks store a colour MULTIPLIER (rgb) and a strength (alpha): they darken whatever
// skin tone is chosen, like ink in the game's painted textures
function dot(g, x, y, r, rgb, a) {
  const gr = g.createRadialGradient(x, y, 0, x, y, r);
  gr.addColorStop(0, `rgba(${rgb},${a})`); gr.addColorStop(0.6, `rgba(${rgb},${a * 0.8})`); gr.addColorStop(1, `rgba(${rgb},0)`);
  g.fillStyle = gr;
  g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
}
function drawFreckles(g, w, h, dense) {
  const R = rng(dense ? 7 : 3);
  const cheek = dense ? 34 : 18, bridge = dense ? 10 : 6;
  const put = (cx, cy, rx, ry, n, size) => {
    for (let i = 0; i < n; i++) {
      // denser towards the centre of the cluster
      const t = Math.sqrt(R()) * (0.35 + 0.65 * R()), a = R() * Math.PI * 2;
      const x = cx + Math.cos(a) * rx * t, y = cy + Math.sin(a) * ry * t;
      dot(g, x, y, size * (0.7 + R() * 0.7), '214,158,130', 0.3 + R() * 0.3);
    }
  };
  // faint warm wash under each cluster: the freckles sit in the skin, not on it
  for (const cx of [0.24, 0.76]) {
    const gw = g.createRadialGradient(w * cx, h * 0.55, 0, w * cx, h * 0.55, w * 0.18);
    gw.addColorStop(0, 'rgba(235,190,165,.22)'); gw.addColorStop(1, 'rgba(235,190,165,0)');
    g.fillStyle = gw; g.fillRect(0, 0, w, h);
  }
  put(w * 0.24, h * 0.55, w * 0.17, h * 0.28, cheek, w * 0.009);
  put(w * 0.76, h * 0.55, w * 0.17, h * 0.28, cheek, w * 0.009);
  put(w * 0.5, h * 0.36, w * 0.09, h * 0.12, bridge, w * 0.006);
}
function drawBlush(g, w, h, lines) {
  const gr = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
  gr.addColorStop(0, 'rgba(255,100,122,.92)'); gr.addColorStop(0.55, 'rgba(255,120,140,.6)'); gr.addColorStop(1, 'rgba(255,160,170,0)');
  g.save(); g.scale(1, h / w); g.fillStyle = gr; g.fillRect(0, 0, w, w); g.restore();
  if (!lines) return;
  g.strokeStyle = 'rgba(205,80,100,.85)'; g.lineWidth = w * 0.03; g.lineCap = 'round';
  for (let i = -1; i <= 1; i++) {
    const cx = w / 2 + i * w * 0.17;
    g.beginPath(); g.moveTo(cx + w * 0.05, h * 0.32); g.lineTo(cx - w * 0.05, h * 0.68); g.stroke();
  }
}
function drawWhiskers(g, w, h) {
  g.strokeStyle = 'rgba(110,62,52,.9)'; g.lineCap = 'round'; g.lineWidth = h * 0.05;
  for (const [y0, y1] of [[0.38, 0.22], [0.5, 0.5], [0.62, 0.78]]) {
    g.beginPath(); g.moveTo(w * 0.08, h * y0); g.quadraticCurveTo(w * 0.55, h * ((y0 + y1) / 2 - 0.04), w * 0.94, h * y1); g.stroke();
  }
}

// ---------- makeup stamps ----------
// Makeup stamps are tinted in the shader with the chosen colour: the alpha is the shape, the red
// channel the shade (128 = the colour as picked, darker below, lighter above), the green channel a
// white sheen (gloss, glitter). Painted at a low resolution then magnified, like the game's textures.
const MK = (shade, gloss, a) => `rgba(${shade},${gloss},0,${a})`;
function softEllipse(g, cx, cy, rx, ry, stops, shade = 128, rot = 0) {
  g.save();
  g.translate(cx, cy); g.rotate(rot); g.scale(rx / ry, 1);
  const gr = g.createRadialGradient(0, 0, 0, 0, 0, ry);
  for (const [t, a] of stops) gr.addColorStop(t, MK(shade, 0, a));
  g.fillStyle = gr;
  g.beginPath(); g.arc(0, 0, ry, 0, 7); g.fill();
  g.restore();
}
// eyeshadow, for the eye on the viewer's right: inner corner on the left, lash line at the bottom
function drawShadow(g, w, h, style) {
  const big = style === 'smoky' ? 1.12 : 1;
  softEllipse(g, w * 0.52, h * 0.98, w * 0.47 * big, h * 0.82 * big, [[0, 0.95], [0.45, 0.75], [0.8, 0.25], [1, 0]]);
  if (style === 'smoky') softEllipse(g, w * 0.56, h * 1.0, w * 0.4, h * 0.5, [[0, 0.9], [0.6, 0.55], [1, 0]], 62);
  if (style === 'wing') {
    // liner flick at the outer corner
    g.fillStyle = MK(40, 0, 0.95);
    g.beginPath();
    g.moveTo(w * 0.62, h * 0.96); g.quadraticCurveTo(w * 0.86, h * 0.86, w * 0.99, h * 0.38);
    g.quadraticCurveTo(w * 0.86, h * 0.72, w * 0.6, h * 0.8); g.closePath(); g.fill();
  }
  if (style === 'glitter') {
    const R = rng(11);
    for (let i = 0; i < 46; i++) {
      const t = R(), a = Math.PI * (0.05 + 0.9 * R());
      const x = w * 0.52 - Math.cos(a) * w * 0.44 * Math.sqrt(t), y = h * 0.98 - Math.sin(a) * h * 0.72 * Math.sqrt(t);
      g.fillStyle = MK(160, 255, 0.55 + R() * 0.45);
      g.beginPath(); g.arc(x, y, w * (0.012 + R() * 0.014), 0, 7); g.fill();
    }
  }
}
function lipPath(g, w, h, k = 1) {
  const Y = (y) => h * (0.5 + (y - 0.5) * k);
  g.beginPath();
  g.moveTo(w * 0.04, Y(0.5));
  g.bezierCurveTo(w * 0.2, Y(0.36), w * 0.29, Y(0.1), w * 0.4, Y(0.12));
  g.quadraticCurveTo(w * 0.47, Y(0.13), w * 0.5, Y(0.24));
  g.quadraticCurveTo(w * 0.53, Y(0.13), w * 0.6, Y(0.12));
  g.bezierCurveTo(w * 0.71, Y(0.1), w * 0.8, Y(0.36), w * 0.96, Y(0.5));
  g.bezierCurveTo(w * 0.82, Y(0.78), w * 0.66, Y(0.94), w * 0.5, Y(0.94));
  g.bezierCurveTo(w * 0.34, Y(0.94), w * 0.18, Y(0.78), w * 0.04, Y(0.5));
  g.closePath();
}
function drawLips(g, w, h, style) {
  g.save();
  lipPath(g, w, h, style === 'thin' ? 0.62 : 1);
  g.clip();
  if (style === 'gradient') {
    // Korean gradient lips: deep in the middle, fading towards the edges
    softEllipse(g, w / 2, h / 2, w * 0.5, h * 0.62, [[0, 1], [0.35, 0.85], [0.75, 0.3], [1, 0.12]], 118);
  } else {
    // a touch darker on the upper lip, lighter on the fuller lower lip
    const gr = g.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0, MK(112, 0, 1)); gr.addColorStop(0.5, MK(104, 0, 1)); gr.addColorStop(0.75, MK(140, 0, 1)); gr.addColorStop(1, MK(124, 0, 1));
    g.fillStyle = gr;
    g.fillRect(0, 0, w, h);
  }
  if (style === 'gloss') {
    g.fillStyle = MK(150, 255, 0.85);
    g.beginPath(); g.ellipse(w * 0.43, h * 0.72, w * 0.11, h * 0.06, -0.08, 0, 7); g.fill();
    g.fillStyle = MK(150, 255, 0.6);
    g.beginPath(); g.ellipse(w * 0.62, h * 0.3, w * 0.05, h * 0.035, 0.2, 0, 7); g.fill();
  }
  g.restore();
}
function drawRouge(g, w, h, style) {
  if (style === 'nose') {
    // sunkissed: across both cheeks and the bridge of the nose
    for (const cx of [0.2, 0.8]) softEllipse(g, w * cx, h * 0.55, w * 0.2, h * 0.42, [[0, 0.95], [0.55, 0.6], [1, 0]]);
    softEllipse(g, w * 0.5, h * 0.42, w * 0.16, h * 0.22, [[0, 0.75], [0.6, 0.4], [1, 0]]);
    return;
  }
  softEllipse(g, w / 2, h / 2, w * 0.48, h * 0.46, [[0, 0.95], [0.55, 0.62], [1, 0]]);
}

const STAMPS = {
  // lo: painted at a fraction of the size then stretched back, like a low-res game texture
  freckles: [256, 112, 'mul', (g, w, h) => drawFreckles(g, w, h, false), 0.3],
  frecklesDense: [256, 112, 'mul', (g, w, h) => drawFreckles(g, w, h, true), 0.3],
  blush: [128, 80, 'mul', (g, w, h) => drawBlush(g, w, h, false)],
  blushK: [128, 80, 'mul', (g, w, h) => drawBlush(g, w, h, true)],
  mole: [24, 24, 'mul', (g, w) => { dot(g, w / 2, w / 2, w * 0.42, '86,52,44', 1); dot(g, w / 2, w / 2, w * 0.25, '70,40,34', 1); }],
  whiskers: [96, 64, 'mul', drawWhiskers],
  heart: [64, 64, 'paint', (g, w, h) => drawSticker(g, w, h, () => heartPath(g, w / 2, h / 2 + 2, w * 0.3), '#ff8fb3', '#e8456f', '#b3324f')],
  star: [64, 64, 'paint', (g, w, h) => drawSticker(g, w, h, () => starPath(g, w / 2, h / 2 + 2, w * 0.34), '#fff3a0', '#ffc531', '#b5861a')],
  sparkle: [56, 56, 'paint', (g, w, h) => drawSticker(g, w, h, () => starPath(g, w / 2, h / 2, w * 0.36, 0.3, 4), '#ffffff', '#bfe3ff', '#6b93c4')],
};
for (const s of ['soft', 'smoky', 'wing', 'glitter']) STAMPS['mkEye_' + s] = [128, 64, 'tint', (g, w, h) => drawShadow(g, w, h, s), s === 'glitter' ? 0.5 : 0.3];
for (const s of ['matte', 'gloss', 'gradient', 'thin']) STAMPS['mkLip_' + s] = [128, 64, 'tint', (g, w, h) => drawLips(g, w, h, s), 0.38];
STAMPS.mkBlush_round = [128, 80, 'tint', (g, w, h) => drawRouge(g, w, h, 'round'), 0.3];
STAMPS.mkBlush_long = [160, 64, 'tint', (g, w, h) => drawRouge(g, w, h, 'long'), 0.3];
STAMPS.mkBlush_nose = [256, 96, 'tint', (g, w, h) => drawRouge(g, w, h, 'nose'), 0.25];
for (const st of BAND_STYLES) {
  STAMPS['band_' + st.id] = [176, 64, 'paint', (g, w, h) => drawBandage(g, w, h, st)];
  STAMPS['cross_' + st.id] = [128, 128, 'paint', (g, w, h) => drawCross(g, w, h, st)];
}
// tattoos (tattoos.js): painted at 1x, they are low-res on purpose
for (const [name, [w, h, draw, lo]] of Object.entries(TATTOO_STAMPS)) STAMPS[name] = [w, h, 'ink', draw, lo, 1];

const ATLAS = 2048;
// every stamp is painted small then magnified (soft texels, like the game's 256 px textures):
// fraction of the nominal size kept per kind of stamp
const LO = { band: 0.42, cross: 0.4, heart: 0.5, star: 0.5, sparkle: 0.55, blush: 0.35, blushK: 0.4, whiskers: 0.45, mole: 0.6 };
let atlas = null;
function buildAtlas() {
  const c = document.createElement('canvas');
  c.width = c.height = ATLAS;
  const g = c.getContext('2d');
  const rects = {};
  let x = 4, y = 4, row = 0;
  for (const [name, [w0, h0, mode, draw, lo0, k0]] of Object.entries(STAMPS)) {
    // painted at 2x then the GPU mipmaps it down, like the game's soft textures
    const K = k0 || 2;
    const lo = lo0 || LO[name.split('_')[0]] || 0.45;
    const w = w0 * K, h = h0 * K;
    if (x + w + 4 > ATLAS) { x = 4; y += row + 8; row = 0; }
    g.save();
    g.translate(x, y);
    g.beginPath(); g.rect(0, 0, w, h); g.clip();
    g.scale(K, K);
    if (lo) {
      // a few texels per freckle, then bilinear magnification: soft, merged specks
      const c2 = document.createElement('canvas');
      c2.width = Math.round(w0 * lo); c2.height = Math.round(h0 * lo);
      const g2 = c2.getContext('2d');
      g2.scale(lo, lo);
      draw(g2, w0, h0);
      g.imageSmoothingEnabled = true;
      g.filter = 'blur(0.6px)';
      g.drawImage(c2, 0, 0, w0, h0);
      g.filter = 'none';
    } else draw(g, w0, h0);
    g.restore();
    rects[name] = { px: [x, y, w, h], uv: new THREE.Vector4(x / ATLAS, y / ATLAS, w / ATLAS, h / ATLAS), aspect: h0 / w0, mode };
    x += w + 8; row = Math.max(row, h);
  }
  if (y + row > ATLAS) console.warn('marks.js: decal atlas full', y + row);
  const tex = new THREE.CanvasTexture(c);
  tex.flipY = false;
  tex.premultiplyAlpha = true;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  return { canvas: c, rects, tex };
}
const getAtlas = () => (atlas ||= buildAtlas());

// ---------- shader ----------
export const decalUniforms = {
  uDecalAtlas: { value: null },
  uDecalN: { value: 0 },
  uNrmSign: { value: 1 },
  uDC: { value: Array.from({ length: MAX_DECALS }, () => new THREE.Vector3()) },
  uDR: { value: Array.from({ length: MAX_DECALS }, () => new THREE.Vector3()) },
  uDU: { value: Array.from({ length: MAX_DECALS }, () => new THREE.Vector3()) },
  uDD: { value: Array.from({ length: MAX_DECALS }, () => new THREE.Vector3()) },
  uDA: { value: Array.from({ length: MAX_DECALS }, () => new THREE.Vector4()) },
  uDP: { value: Array.from({ length: MAX_DECALS }, () => new THREE.Vector4()) },
  // makeup (mode 2): colour (sRGB) and how much of it reaches the texels that are not skin (lips)
  uDK: { value: Array.from({ length: MAX_DECALS }, () => new THREE.Vector4()) },
  // eyebrows follow the hair colour (face textures only): band above the eyes in bind space
  // (y from, y to, max |x|, on), hair tint (linked by main.js), original brow colour (sRGB)
  uBrow: { value: new THREE.Vector4(0, 0, 0, 0) },
  uBrowHair: { value: new THREE.Color() },
  uBrowAmt: { value: 0 },
  uBrowRef: { value: new THREE.Vector3(0.35, 0.2, 0.15) },
};
// bind-pose position and normal of the vertex (before skinning)
export function decalVertex(vs) {
  return 'varying vec3 vBindPos;\nvarying vec3 vBindNrm;\n'
    + vs.replace('void main() {', 'void main() {\n  vBindPos = position;\n  vBindNrm = normal;');
}
export const decalFragHead = `uniform sampler2D uDecalAtlas;
uniform int uDecalN;
uniform float uNrmSign;
uniform vec3 uDC[${MAX_DECALS}];
uniform vec3 uDR[${MAX_DECALS}];
uniform vec3 uDU[${MAX_DECALS}];
uniform vec3 uDD[${MAX_DECALS}];
uniform vec4 uDA[${MAX_DECALS}];
uniform vec4 uDP[${MAX_DECALS}];
uniform vec4 uDK[${MAX_DECALS}];
uniform vec4 uBrow;
uniform vec3 uBrowHair;
uniform float uBrowAmt;
uniform vec3 uBrowRef;
varying vec3 vBindPos;
varying vec3 vBindNrm;
`;
// eyebrows (face textures): texels above the eyes that are darker than the skin take the hair
// colour, a little darker, keeping their own shading (stroke centre dark, edges fading out)
const browFrag = `
        if (uBrowAmt > 0.0 && uBrow.w > 0.5) {
          float by = smoothstep(uBrow.x - 0.04, uBrow.x + 0.04, vBindPos.y)
            * (1.0 - smoothstep(uBrow.y - 0.06, uBrow.y + 0.06, vBindPos.y))
            * (1.0 - smoothstep(uBrow.z * 0.85, uBrow.z, abs(vBindPos.x)));
          // share of eyebrow in the texel: its colour on the skin -> eyebrow line (soft edges are
          // a mix of both; darker strokes lie beyond the eyebrow colour). Eyeliner (near black,
          // off that line) is left alone.
          vec3 ls = uSkinRef - uBrowRef;
          float tb = dot(uSkinRef - srgb, ls) / max(dot(ls, ls), 1e-4);
          float offB = length(srgb - (uSkinRef - ls * tb)) / max(length(ls), 0.05);
          // the stroke's centre is often a darker shade of the brow colour (Lucia: deep red
          // under a pink outline): off that line by its brightness only. Its chromaticity still
          // matches the brow's: also counted, unless near black (eyeliner)
          vec3 pB = mix(uSkinRef, uBrowRef, clamp(tb, 0.0, 1.0));
          float offC = length(srgb / max(srgb.r + srgb.g + srgb.b, 1e-4) - pB / max(pB.r + pB.g + pB.b, 1e-4))
            / max(length(uSkinRef / (uSkinRef.r + uSkinRef.g + uSkinRef.b) - uBrowRef / max(uBrowRef.r + uBrowRef.g + uBrowRef.b, 1e-4)), 0.03);
          float onLine = max(1.0 - smoothstep(0.2, 0.35, offB),
            (1.0 - smoothstep(0.45, 0.7, offC)) * smoothstep(0.1, 0.2, dot(srgb, vec3(0.299, 0.587, 0.114))));
          float wb = by * smoothstep(0.2, 0.45, tb) * onLine * uBrowAmt;
          if (wb > 0.0) {
            // the hair colour, a little darker, keeping the stroke's own shading
            vec3 tg = pow(max(uBrowHair, 0.0), vec3(1.0 / 2.2)) * 0.62;
            // the eyebrow share of the texel takes the new colour, at the texel's brightness
            // relative to what it was made of (skin + eyebrow mix); the skin share stays
            float tc = clamp(tb, 0.0, 1.0);
            vec3 lwB = vec3(0.299, 0.587, 0.114);
            float relB = clamp(dot(srgb, lwB) / max(dot(mix(uSkinRef, uBrowRef, tc), lwB), 0.03), 0.3, 1.3);
            // the skin share is the skin as shown (chosen tone), not the texture's own skin:
            // on a dark skin tone the soft brow edges were rebuilt in the pale original skin
            vec3 skB = mix(uSkinRef, uSkinTarget, uSkinAmt);
            // the soft edge of the stroke (mostly skin) keeps the skin's hue and only its
            // shading: given its linear share of the hair colour, a saturated tint (blue) drew
            // a wide coloured halo on the skin around a thin brow
            float tcC = smoothstep(0.3, 0.85, tc);
            vec3 c1 = mix(skB, tg, tc), c2 = mix(skB, tg, tcC);
            vec3 nb = clamp(c2 * (dot(c1, lwB) * relB / max(dot(c2, lwB), 1e-3)), 0.0, 1.0);
            diffuseColor.rgb = mix(diffuseColor.rgb, pow(nb, vec3(2.2)), wb);
          }
        }`;
// inside the skin block of addTint: `sw` = skin weight of the texel. Skin marks (mode 1)
// multiply the skin only; stickers (mode 0) cover skin textures, and only the skin patches
// of hair / clothing textures (so a fringe or trousers stay in front of them).
// Makeup (mode 2) takes the chosen colour at the texel's brightness relative to the skin, so the
// texture's shading and lines stay; never on the irises (iris mask of the face texture).
export function decalFrag(skinTex, face = false, iris = false) {
  return (face ? browFrag : '') + `
        if (uDecalN > 0) {
          vec3 bn = normalize(vBindNrm + vec3(1e-6));
          float irisOut = 1.0;
          ${iris ? `#ifdef USE_MAP
          irisOut = 1.0 - smoothstep(0.15, 0.5, texture2D(uIris, vMapUv).r);
          #endif` : ''}
          for (int i = 0; i < ${MAX_DECALS}; i++) {
            if (i >= uDecalN) break;
            vec3 dd = vBindPos - uDC[i];
            vec3 q = vec3(dot(dd, uDR[i]), dot(dd, uDU[i]), dot(dd, uDD[i]));
            float facing, zfade = 1.0;
            vec4 a;
            if (uDP[i].z > 0.5) {
              // wrapped around a limb (tattoo bands, sleeves): the stamp's width goes once around
              // the axis uDU, its middle at the front (-uDD). Only surfaces facing away from the
              // axis take it (not the other leg, not the side of the chest under the arm).
              if (abs(q.y) >= 1.0 || length(q.xz) > uDP[i].w) continue;
              vec3 ax = normalize(uDU[i]);
              vec3 rd = dd - ax * dot(dd, ax);
              facing = smoothstep(0.0, 0.3, uNrmSign * dot(bn, normalize(rd + vec3(1e-6))));
              float u1 = atan(q.x, -q.z) / 3.14159265, u2 = atan(-q.x, q.z) / 3.14159265;
              // mip level from the angle that has no seam here (u1 jumps at the back, u2 at the front)
              float dx = abs(dFdx(u1)) < abs(dFdx(u2)) ? dFdx(u1) : dFdx(u2);
              float dy = abs(dFdy(u1)) < abs(dFdy(u2)) ? dFdy(u1) : dFdy(u2);
              vec2 sc = 0.5 * uDA[i].zw;
              a = textureGrad(uDecalAtlas, uDA[i].xy + (vec2(u1, -q.y) * 0.5 + 0.5) * uDA[i].zw,
                vec2(dx, -dFdx(q.y)) * sc, vec2(dy, -dFdy(q.y)) * sc);
            } else {
              if (abs(q.x) >= 1.0 || abs(q.y) >= 1.0 || abs(q.z) >= 1.0) continue;
              facing = smoothstep(0.05, 0.35, -uNrmSign * dot(bn, normalize(uDD[i])));
              zfade = 1.0 - smoothstep(0.65, 1.0, abs(q.z));
              a = texture2D(uDecalAtlas, uDA[i].xy + (vec2(q.x, -q.y) * 0.5 + 0.5) * uDA[i].zw);
            }
            float k = a.a * uDP[i].x * facing * zfade;
            if (uDP[i].y > 2.5) {
              // tattoo ink: under the skin, so only on its texels, at their brightness (the
              // texture's shading stays); the stamp's colour times the ink colour (white
              // stamps = the chosen ink, colour flash = its own colours). A darker chosen skin
              // tone darkens the ink with it.
              vec3 sg = pow(clamp(a.rgb / max(a.a, 1e-3), 0.0, 1.0), vec3(1.0 / 2.2));
              vec3 lwm = vec3(0.299, 0.587, 0.114);
              float rel = clamp(dot(srgb, lwm) / max(dot(uSkinRef, lwm), 0.05), 0.3, 1.1);
              float toneL = dot(mix(uSkinRef, uSkinTarget, uSkinAmt), lwm) / max(dot(uSkinRef, lwm), 0.05);
              rel *= pow(clamp(toneL, 0.05, 1.0), 0.6);
              vec3 tg = sg * uDK[i].rgb * rel;
              diffuseColor.rgb = mix(diffuseColor.rgb, pow(clamp(tg, 0.0, 1.0), vec3(2.2)), clamp(k * sw, 0.0, 1.0));
            } else if (uDP[i].y > 1.5) {
              vec3 sg = pow(clamp(a.rgb / max(a.a, 1e-3), 0.0, 1.0), vec3(1.0 / 2.2));
              vec3 lwm = vec3(0.299, 0.587, 0.114);
              float rel = clamp(dot(srgb, lwm) / max(dot(uSkinRef, lwm), 0.05), 0.25, 1.15);
              // on a chosen skin tone darker than the texture's, the makeup follows part of the
              // way (blush and shadow more than lipstick): kept at the pale skin's brightness it
              // stood out on a dark skin as bright pink paint
              float toneL = dot(mix(uSkinRef, uSkinTarget, uSkinAmt), lwm) / max(dot(uSkinRef, lwm), 0.05);
              rel *= pow(clamp(toneL, 0.05, 1.0), mix(0.5, 0.25, uDK[i].w));
              vec3 tg = uDK[i].rgb * rel * (0.3 + 1.4 * sg.r);
              tg += (1.0 - tg) * sg.g * 0.85;
              float wk = k * mix(sw, 1.0, uDK[i].w * ${skinTex ? '1.0' : '0.0'}) * irisOut;
              diffuseColor.rgb = mix(diffuseColor.rgb, pow(clamp(tg, 0.0, 1.0), vec3(2.2)), clamp(wk, 0.0, 1.0));
            } else if (uDP[i].y > 0.5) {
              vec3 mul = a.rgb / max(a.a, 1e-3);
              diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * mul, k * sw);
            } else {
              float kk = k * ${skinTex ? '1.0' : 'sw'};
              diffuseColor.rgb = diffuseColor.rgb * (1.0 - kk) + a.rgb * uDP[i].x * facing * ${skinTex ? '1.0' : 'sw'} * zfade;
            }
          }
        }`;
}

// ---------- catalogue ----------
// Face decals: vx = towards the viewer's right, y = up, from the iris centre line, w = width,
// all in units of the iris offset from the face centre. mirror: also on the other side.
// Body decals: bone, side, kind (knee / forearm / hand).
export const MARKS = [
  { id: 'freckles', zone: 'face', label: 'Taches de rousseur', sub: 'Légères', decals: [{ vx: 0, y: -0.62, w: 3.5, stamp: 'freckles' }] },
  { id: 'frecklesDense', zone: 'face', label: 'Taches de rousseur', sub: 'Marquées', decals: [{ vx: 0, y: -0.62, w: 3.8, stamp: 'frecklesDense' }] },
  { id: 'blush', zone: 'face', label: 'Joues roses', sub: 'Doux', decals: [{ vx: 1.15, y: -0.8, w: 1.3, stamp: 'blush', mirror: true }] },
  { id: 'blushK', zone: 'face', label: 'Joues kawaii', sub: 'Traits manga', decals: [{ vx: 1.15, y: -0.8, w: 1.25, stamp: 'blushK', mirror: true }] },
  { id: 'whiskers', zone: 'face', label: 'Moustaches de chat', sub: 'Feutre', decals: [{ vx: 1.5, y: -1.05, w: 1.05, stamp: 'whiskers', mirror: true }] },
  { id: 'mole', zone: 'face', label: 'Grain de beauté', sub: 'Sous l\'œil', decals: [{ vx: 1.3, y: -0.62, w: 0.15, stamp: 'mole' }] },
  { id: 'bandCheek', zone: 'face', label: 'Pansement joue', sub: 'À droite', decals: [{ vx: 1.0, y: -0.95, w: 1.05, stamp: 'band', rot: 32 }] },
  { id: 'bandCheekL', zone: 'face', label: 'Pansement joue', sub: 'À gauche', decals: [{ vx: -1.0, y: -0.95, w: 1.05, stamp: 'band', rot: -32 }] },
  { id: 'bandNose', zone: 'face', label: 'Pansement nez', sub: 'En travers', decals: [{ vx: 0, y: -0.42, w: 1.6, stamp: 'band', rot: -6 }] },
  { id: 'crossCheek', zone: 'face', label: 'Croix pansement', sub: 'Joue', decals: [{ vx: -1.1, y: -0.85, w: 0.85, stamp: 'cross' }] },
  { id: 'heart', zone: 'face', label: 'Cœur sous l\'œil', sub: 'Sticker', decals: [{ vx: 1.1, y: -0.8, w: 0.5, stamp: 'heart', rot: 12 }] },
  { id: 'star', zone: 'face', label: 'Étoile sous l\'œil', sub: 'Sticker', decals: [{ vx: -1.1, y: -0.8, w: 0.52, stamp: 'star', rot: -10 }] },
  { id: 'sparkle', zone: 'face', label: 'Paillettes', sub: 'Coin de l\'œil', decals: [{ vx: 1.55, y: -0.2, w: 0.32, stamp: 'sparkle' }, { vx: 1.4, y: -0.52, w: 0.2, stamp: 'sparkle', rot: 20 }] },
  { id: 'kneeL', zone: 'body', label: 'Genou gauche', sub: 'Pansement', decals: [{ kind: 'knee', side: 'L', stamp: 'band', rot: 8 }] },
  { id: 'kneeR', zone: 'body', label: 'Genou droit', sub: 'Pansement', decals: [{ kind: 'knee', side: 'R', stamp: 'band', rot: -8 }] },
  { id: 'kneeCross', zone: 'body', label: 'Genou droit', sub: 'Croix', decals: [{ kind: 'knee', side: 'R', stamp: 'cross', w: 0.32 }] },
  { id: 'armL', zone: 'body', label: 'Avant-bras gauche', sub: 'Pansement', decals: [{ kind: 'forearm', side: 'L', stamp: 'band' }] },
  { id: 'armR', zone: 'body', label: 'Avant-bras droit', sub: 'Pansement', decals: [{ kind: 'forearm', side: 'R', stamp: 'band' }] },
  { id: 'handL', zone: 'body', label: 'Main gauche', sub: 'Pansement', decals: [{ kind: 'hand', side: 'L', stamp: 'band' }] },
  { id: 'handR', zone: 'body', label: 'Main droite', sub: 'Croix', decals: [{ kind: 'hand', side: 'R', stamp: 'cross', w: 0.75 }] },
];
// tat: tattoo id -> side ('L', 'R', 'LR'; true for the face and torso), ink: chosen ink colour
export const marks = { on: [], band: 'rose', tat: {}, ink: INKS[0][1], tadj: {} };
// the wearer's own fit of a worn tattoo (marks.tadj[id]): s size (x), x side and y height
// shifts (in widths of the stamp), r turn (degrees). Bands around a limb: size and height only.
export const TAT_ADJUST = [['s', 'Taille', 0.4, 2, 1], ['y', 'Haut / bas', -1, 1, 0], ['x', 'Côté', -1, 1, 0], ['r', 'Rotation', -180, 180, 0]];
const MODE = { paint: 0, mul: 1, tint: 2, ink: 3 };

// Makeup: one style per kind (null = none), its colour and intensity, and the fit sliders.
// Placed from the character's own face (irises, mouth found on the face texture), so it fits
// every character; the sliders only nudge it.
export const MAKEUP = {
  eyes: {
    label: 'Fard à paupières', stamp: 'mkEye_', strength: 1.35, skin: 0,
    styles: [['soft', 'Doux'], ['smoky', 'Smoky'], ['wing', 'Liner ailé'], ['glitter', 'Pailleté']],
    presets: [['Rose poudré', '#e89ab0'], ['Pêche', '#f2a271'], ['Or', '#d9a441'], ['Bronze', '#9a5b34'], ['Taupe', '#7d6458'], ['Prune', '#7c3b6e'],
      ['Lilas', '#b08ae0'], ['Bleu', '#4f86d9'], ['Turquoise', '#2fb5b0'], ['Vert', '#5a9a4c'], ['Gris fumé', '#4a4650'], ['Noir', '#1e1a20']],
    def: '#e89ab0',
  },
  lips: {
    label: 'Rouge à lèvres', stamp: 'mkLip_', strength: 1, skin: 0.75,
    styles: [['matte', 'Mat'], ['gloss', 'Gloss'], ['gradient', 'Dégradé'], ['thin', 'Fin']],
    presets: [['Rouge', '#c8102e'], ['Cerise', '#a3123c'], ['Corail', '#f0604d'], ['Rose', '#e8608c'], ['Rose nude', '#d98b86'], ['Nude', '#c48a6d'],
      ['Framboise', '#c0266a'], ['Bordeaux', '#6e1427'], ['Prune', '#6b2550'], ['Orange', '#f07a2a'], ['Violet', '#6d3fb5'], ['Noir', '#24181c']],
    def: '#c8102e',
  },
  blush: {
    label: 'Blush', stamp: 'mkBlush_', strength: 0.75, skin: 0,
    styles: [['round', 'Pommettes'], ['lifted', 'Relevé'], ['nose', 'Coup de soleil']],
    presets: [['Rose', '#f07a96'], ['Pêche', '#f59a78'], ['Corail', '#f27063'], ['Abricot', '#f2a45c'], ['Mauve', '#c77aa8'], ['Baie', '#c2415f']],
    def: '#f07a96',
  },
};
export const ADJUST = [
  ['eyesY', 'Fard : hauteur', -1, 1], ['eyesS', 'Fard : taille', -1, 1],
  ['lipsY', 'Lèvres : hauteur', -1, 1], ['lipsS', 'Lèvres : largeur', -1, 1],
  ['blushY', 'Blush : hauteur', -1, 1], ['blushX', 'Blush : écart', -1, 1],
];
export const makeup = { eyes: null, lips: null, blush: null, adj: {} };
// { style, hex, amt } per kind
export const makeupDefault = (kind) => ({ style: MAKEUP[kind].styles[0][0], hex: MAKEUP[kind].def, amt: kind === 'lips' ? 0.9 : 0.8 });

// ---------- placement ----------
const ray = new THREE.Raycaster();
const wrapCache = new WeakMap();
// plain (unskinned) meshes on the bind-pose geometry
function wrap(geo) {
  if (!wrapCache.has(geo)) {
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    m.updateMatrixWorld(true);
    wrapCache.set(geo, m);
  }
  return wrapCache.get(geo);
}
// first surface along dir through `at` (bind space), not further than maxOff from `at`
function hitAlong(meshes, at, dir, maxOff) {
  ray.set(at.clone().addScaledVector(dir, -30), dir);
  ray.far = 60;
  const hits = ray.intersectObjects(meshes.map((m) => wrap(m.geometry)), false);
  return hits.find((h) => h.point.distanceTo(at) < maxOff) || null;
}
// normals of the models may point in or out: measured once on the hit
function normalSign(hit, dir) {
  const n = hit.object.geometry.attributes.normal;
  if (!n || !hit.face) return;
  const v = new THREE.Vector3().fromBufferAttribute(n, hit.face.a);
  decalUniforms.uNrmSign.value = v.dot(dir) > 0 ? -1 : 1;
}

// ---------- tattoos (tattoos.js) ----------
const rgbOf = (hex) => { const v = parseInt(hex.slice(1), 16); return { r: (v >> 16) / 255, g: ((v >> 8) & 255) / 255, b: (v & 255) / 255 }; };
// limb segments: proximal bone, distal bone
const SEG = { upperarm: ['UpperArm', 'Forearm'], forearm: ['Forearm', 'Hand'], thigh: ['Thigh', 'Calf'], calf: ['Calf', 'Foot'] };
function placeTattoos(ctx, push) {
  const A = getAtlas();
  const FRONT = new THREE.Vector3(0, 0, 1), BACK = new THREE.Vector3(0, 0, -1), UPV = new THREE.Vector3(0, 1, 0);
  const seg = (name, S) => {
    const [a, b] = SEG[name];
    const P = ctx.bone(`Bip01_${S}_${a}`), Q = ctx.bone(`Bip01_${S}_${b}`);
    return P && Q ? [P, Q] : null;
  };
  // the limb at t (0 = proximal joint): centre between its front and back surfaces, radius
  const limbAt = (P, Q, t) => {
    const len = P.distanceTo(Q), axis = P.clone().sub(Q).normalize();
    const D = FRONT.clone().addScaledVector(axis, -FRONT.dot(axis)).normalize();
    const at = P.clone().lerp(Q, t);
    const f = hitAlong(ctx.body, at, D, len * 0.6), b = hitAlong(ctx.body, at, D.clone().negate(), len * 0.6);
    let c = at, radius = len * 0.12;
    // both surfaces, far enough apart (a thin or open piece can give the same point twice)
    if (f && b && f.point.distanceTo(b.point) > len * 0.08) {
      c = f.point.clone().add(b.point).multiplyScalar(0.5);
      c.addScaledVector(axis, at.clone().sub(c).dot(axis)); // back onto the plane through `at`
      radius = f.point.distanceTo(b.point) / 2;
    } else if (f) radius = Math.max(f.point.clone().sub(at).projectOnPlane(axis).length(), len * 0.08);
    if (f) normalSign(f, D);
    return { len, axis, D, c, radius, front: f };
  };
  // bones of the torso, shoulder span
  const torso = (name) => {
    const B = (n) => ctx.bone('Bip01_' + n);
    return { chest: ['Spine1', 'Neck', FRONT], back: ['Spine1', 'Neck', BACK], belly: ['Spine1', 'Spine2', FRONT],
      lowback: ['Pelvis', 'Spine1', BACK], nape: ['Neck', 'Head', BACK] }[name]?.map((v) => (typeof v === 'string' ? B(v) : v));
  };
  const la = ctx.bone('Bip01_L_UpperArm'), ra = ctx.bone('Bip01_R_UpperArm');
  const span = la && ra ? la.distanceTo(ra) : null;
  // push with the wearer's fit: shifted in the stamp's plane, then put back on the skin (first
  // surface along the stamp's direction), larger or smaller, turned. On one side of the body the
  // side shift and the turn are mirrored, so that a pair (both arms, both cheeks) stays symmetric.
  const fitted = (aj, meshes) => (!aj ? push : (center, dir, up, w, stamp, rot = 0, flip = false, tint = null, hk = 1) => {
    const m = center.x < -0.1 * w ? -1 : 1;
    let c = center;
    if (aj.x || aj.y) {
      const D = dir.clone().normalize(), R = new THREE.Vector3().crossVectors(D, up).normalize();
      const Up = new THREE.Vector3().crossVectors(R, D).normalize();
      const at = center.clone().addScaledVector(R, (aj.x || 0) * m * w).addScaledVector(Up, (aj.y || 0) * w);
      c = hitAlong(meshes, at, D, w * 1.5)?.point || at;
    }
    return push(c, dir, up, w * (aj.s || 1), stamp, rot + (aj.r || 0) * m, flip, tint, hk);
  });
  for (const [id, chosen] of Object.entries(marks.tat || {})) {
    const tt = TATTOOS.find((t) => t.id === id);
    if (!tt) continue;
    const ink = rgbOf(tt.ink || marks.ink);
    const aj = marks.tadj?.[id], pushF = fitted(aj, ctx.face), pushB = fitted(aj, ctx.body);
    for (const d of tt.decals) {
      const tint = { c: COLOUR_STAMPS.has(d.stamp) ? { r: 1, g: 1, b: 1 } : ink, k: 1, skin: 0 };
      if (d.face) {
        const e = ctx.eyes;
        if (!e || !ctx.face.length) continue;
        const s = e.side;
        for (const sgn of d.mirror ? [1, -1] : [1]) {
          const vx = d.vx * sgn;
          // high on the forehead the face piece may stop (the scalp is the hair's): come down
          // towards the eyebrows until it is met
          // (the whole stamp: its top edge too)
          const top = d.w * (A.rects[d.stamp]?.aspect || 1) / 2;
          let hit = null, first = null;
          for (let k = 0; k < 6 && !hit; k++) {
            const y = e.up + (d.y - k * 0.12) * s;
            const h = hitAlong(ctx.face, new THREE.Vector3(-vx * s, y, -e.front), FRONT, 4 * s);
            first ||= h;
            if (h && (d.y < 1 || hitAlong(ctx.face, new THREE.Vector3(-vx * s, y + top * s * 0.85, -e.front), FRONT, 4 * s))) hit = h;
          }
          hit ||= first;
          if (!hit) continue;
          normalSign(hit, FRONT);
          const left = vx < 0 && d.mirror;
          pushF(hit.point, FRONT, UPV, d.w * s, d.stamp, left ? -(d.rot || 0) : d.rot || 0, left, tint);
        }
        continue;
      }
      const tp = d.plane && torso(d.plane);
      if (tp) {
        const [P, Q, D] = tp;
        if (!P || !Q || !span) continue;
        const at = P.clone().lerp(Q, d.t ?? 0.5);
        // dx: towards the viewer's right, seen from the front (-X) or from behind (+X)
        at.x += (D.z > 0 ? -1 : 1) * (d.dx || 0) * span;
        const hit = hitAlong(ctx.body, at, D, span);
        if (!hit) continue;
        normalSign(hit, D);
        pushB(hit.point, D, UPV, d.w * span, d.stamp, d.rot || 0, !!d.flip, tint, d.h || 1);
        continue;
      }
      const sides = d.side || (typeof chosen === 'string' ? chosen : tt.side || 'LR');
      for (const S of ['L', 'R'].filter((x) => sides.includes(x))) {
        if (d.plane === 'hand') {
          const el = ctx.bone(`Bip01_${S}_Forearm`), hand = ctx.bone(`Bip01_${S}_Hand`);
          if (!el || !hand) continue;
          const len = el.distanceTo(hand), along = hand.clone().sub(el).normalize();
          const DOWN = new THREE.Vector3(0, -1, 0);
          const at = hand.clone().addScaledVector(along, len * 0.22);
          // back of the hand from above (palms down), else from the front
          let D = DOWN, hit = hitAlong(ctx.body, at, DOWN, len * 0.5);
          if (!hit) { D = FRONT; hit = hitAlong(ctx.body, at, FRONT, len * 0.5); }
          if (hit) { normalSign(hit, D); pushB(hit.point, D, along, d.w * len * 0.6, d.stamp, d.rot || 0, S === 'L', tint); }
          continue;
        }
        const sg = seg(d.wrap || d.plane, S);
        if (!sg) continue;
        const [P, Q] = sg;
        if (d.wrap) {
          // the fit: height along the limb (up = towards the body), size of the band
          const span2 = d.t0 != null, t = Math.min(0.95, Math.max(0.05, (span2 ? (d.t0 + d.t1) / 2 : d.t) - (aj?.y || 0) * 0.3));
          const L = limbAt(P, Q, t);
          const half = (span2 ? (d.t1 - d.t0) * L.len / 2 : Math.PI * L.radius * (A.rects[d.stamp]?.aspect || 0.2)) * (aj?.s || 1);
          push.wrap(L.c, L.axis, L.D, L.radius, half, d.stamp, tint);
        } else {
          const L = limbAt(P, Q, d.t ?? 0.5);
          if (!L.front) continue;
          pushB(L.front.point, L.D, L.axis, d.w * L.len, d.stamp, d.rot || 0, !!d.flip, tint, d.h || 1);
        }
      }
    }
  }
}

/**
 * ctx: { face: meshes of the face, body: skin meshes of the body,
 *        eyes: { side, up, front } in bind space or null, bone: (name) => Vector3 | null }
 */
export function placeMarks(ctx) {
  const A = getAtlas();
  const U = decalUniforms;
  U.uDecalAtlas.value = A.tex;
  let n = 0;
  motion.list = [];
  // hk: height of the stamp relative to its own aspect
  const push = (center, dir, up, w, stampName, rot = 0, flip = false, tint = null, hk = 1) => {
    const r = A.rects[stampName];
    if (!r || n >= MAX_DECALS) return false;
    const D = dir.clone().normalize();
    let R = new THREE.Vector3().crossVectors(D, up).normalize();
    if (R.lengthSq() < 0.5) return false;
    let Up = new THREE.Vector3().crossVectors(R, D).normalize();
    const t = THREE.MathUtils.degToRad(rot);
    const R2 = R.clone().multiplyScalar(Math.cos(t)).addScaledVector(Up, Math.sin(t));
    const U2 = Up.clone().multiplyScalar(Math.cos(t)).addScaledVector(R, -Math.sin(t));
    if (flip) R2.negate();
    const hw = w / 2, hh = hw * r.aspect * hk, depth = Math.max(hw, hh) * 0.9;
    U.uDC.value[n].copy(center);
    U.uDR.value[n].copy(R2).divideScalar(hw);
    U.uDU.value[n].copy(U2).divideScalar(hh);
    U.uDD.value[n].copy(D).divideScalar(depth);
    U.uDA.value[n].copy(r.uv);
    U.uDP.value[n].set(tint ? tint.k : 1, MODE[r.mode] || 0, 0, 0);
    if (tint) U.uDK.value[n].set(tint.c.r, tint.c.g, tint.c.b, tint.skin);
    n++;
    return true;
  };
  // around a limb: centre on the axis, axis towards the body (top of the stamp), front = into
  // the limb from the viewer's side, radius of the limb, half the height along the axis
  push.wrap = (center, axis, front, radius, halfLen, stampName, tint) => {
    const r = A.rects[stampName];
    if (!r || n >= MAX_DECALS) return false;
    const Ax = axis.clone().normalize();
    const D = front.clone().addScaledVector(Ax, -front.dot(Ax)).normalize();
    const R = new THREE.Vector3().crossVectors(D, Ax).normalize();
    if (R.lengthSq() < 0.5) return false;
    U.uDC.value[n].copy(center);
    U.uDR.value[n].copy(R).divideScalar(radius);
    U.uDU.value[n].copy(Ax).divideScalar(halfLen);
    U.uDD.value[n].copy(D).divideScalar(radius);
    U.uDA.value[n].copy(r.uv);
    U.uDP.value[n].set(tint.k, MODE[r.mode] || 0, 1, 1.9);
    U.uDK.value[n].set(tint.c.r, tint.c.g, tint.c.b, tint.skin);
    n++;
    return true;
  };
  // tattoos first: makeup, marks and stickers go over them
  placeTattoos(ctx, push);
  const stampOf = (s) => (s === 'band' || s === 'cross' ? `${s}_${marks.band}` : s);
  const FRONT = new THREE.Vector3(0, 0, 1); // the characters face -Z: rays go +Z into them
  const UPV = new THREE.Vector3(0, 1, 0);
  // makeup first: the marks and stickers go on top of it
  const e = ctx.eyes;
  if (e && ctx.face.length) {
    const s = e.side, adj = makeup.adj || {};
    const L = ctx.land || {};
    // move: { kind: 'eye' | 'mouth', drop } -> the decal follows the blink / the open mouth
    const face = (vx, y, w, stamp, kind, rot = 0, mirror = false, move = null) => {
      const m = makeup[kind];
      const h = parseInt(m.hex.slice(1), 16);
      const tint = { c: { r: (h >> 16) / 255, g: ((h >> 8) & 255) / 255, b: (h & 255) / 255 }, k: MAKEUP[kind].strength * m.amt, skin: MAKEUP[kind].skin };
      for (const sgn of mirror ? [1, -1] : [1]) {
        const at = new THREE.Vector3(-vx * sgn * s, y, -e.front);
        const hit = hitAlong(ctx.face, at, FRONT, 4 * s);
        if (!hit) continue;
        normalSign(hit, FRONT);
        const left = sgn < 0;
        if (push(hit.point, FRONT, UPV, w, stamp, left ? -rot : rot, left, tint) && move) {
          const i = n - 1;
          motion.list.push({ i, ...move, c: U.uDC.value[i].clone(), u: U.uDU.value[i].clone(), skin: tint.skin });
        }
      }
    };
    if (makeup.blush?.style) {
      const st = makeup.blush.style, by = (adj.blushY || 0) * 0.35, bx = (adj.blushX || 0) * 0.3;
      if (st === 'nose') face(0, e.up + (-0.72 + by) * s, (3.4 + bx * 2) * s, 'mkBlush_nose', 'blush');
      else if (st === 'lifted') face(1.3 + bx, e.up + (-0.68 + by) * s, 1.5 * s, 'mkBlush_long', 'blush', 24, true);
      else face(1.15 + bx, e.up + (-0.85 + by) * s, 1.35 * s, 'mkBlush_round', 'blush', 0, true);
    }
    if (makeup.eyes?.style) {
      const st = makeup.eyes.style, k = 1 + (adj.eyesS || 0) * 0.35;
      // bottom of the stamp a little under the top of the iris: the lash line and the white of the
      // eye are not skin, so only the lid takes the colour
      const top = L.irisTop ?? e.up + 0.3 * s;
      const w = (st === 'wing' ? 1.5 : 1.3) * s * k;
      const y = top + (0.3 * k + 0.05 + (adj.eyesY || 0) * 0.3) * s;
      // closed, the lid line comes down to about half an iris under the iris centre
      const drop = Math.max(1.5 * (top - e.up), 0.15 * s);
      face(1 + (st === 'wing' ? 0.18 : 0.06), y, w, 'mkEye_' + st, 'eyes', 0, true, { kind: 'eye', drop });
    }
    if (makeup.lips?.style) {
      const st = makeup.lips.style;
      const mouth = L.mouth || { up: e.up - 1.3 * s, half: 0.32 * s };
      const k = 1 + (adj.lipsS || 0) * 0.4;
      const w = Math.min(Math.max(mouth.half * 2.3, 0.5 * s), 1.4 * s) * k;
      // open, the lower lip goes down by about half the mouth's half width (faces.js mouthLayers)
      face(0, mouth.up + (adj.lipsY || 0) * 0.25 * s, w, 'mkLip_' + st, 'lips', 0, false, { kind: 'mouth', drop: mouth.half });
    }
  }
  for (const id of marks.on) {
    const mk = MARKS.find((m) => m.id === id);
    if (!mk) continue;
    for (const d of mk.decals) {
      if (mk.zone === 'face') {
        const e = ctx.eyes;
        if (!e || !ctx.face.length) continue;
        const s = e.side;
        for (const sgn of d.mirror ? [1, -1] : [1]) {
          const vx = d.vx * sgn;
          // the viewer's right is -X in bind space
          const at = new THREE.Vector3(-vx * s, e.up + d.y * s, -e.front);
          const hit = hitAlong(ctx.face, at, FRONT, 4 * s);
          if (!hit) continue;
          normalSign(hit, FRONT);
          // stamps are drawn for the viewer's right side: mirrored on the left
          const left = vx < 0 && d.mirror;
          push(hit.point, FRONT, UPV, d.w * s, stampOf(d.stamp), left ? -(d.rot || 0) : d.rot || 0, left);
        }
      } else {
        const S = d.side;
        if (d.kind === 'knee') {
          const knee = ctx.bone(`Bip01_${S}_Calf`), foot = ctx.bone(`Bip01_${S}_Foot`);
          if (!knee || !foot) continue;
          const len = knee.distanceTo(foot);
          const at = knee.clone().lerp(foot, 0.04);
          const hit = hitAlong(ctx.body, at, FRONT, len * 0.4);
          if (!hit) continue;
          push(hit.point, FRONT, UPV, (d.w || 0.36) * len, stampOf(d.stamp), d.rot || 0);
        } else if (d.kind === 'forearm') {
          const el = ctx.bone(`Bip01_${S}_Forearm`), hand = ctx.bone(`Bip01_${S}_Hand`);
          if (!el || !hand) continue;
          const len = el.distanceTo(hand);
          const at = el.clone().lerp(hand, 0.55);
          const hit = hitAlong(ctx.body, at, FRONT, len * 0.5);
          if (!hit) continue;
          // the strip wraps across the arm
          push(hit.point, FRONT, hand.clone().sub(el), (d.w || 0.55) * len, stampOf(d.stamp), 0);
        } else if (d.kind === 'hand') {
          const el = ctx.bone(`Bip01_${S}_Forearm`), hand = ctx.bone(`Bip01_${S}_Hand`);
          if (!el || !hand) continue;
          const len = el.distanceTo(hand);
          const along = hand.clone().sub(el).normalize();
          const at = hand.clone().addScaledVector(along, len * 0.22);
          const DOWN = new THREE.Vector3(0, -1, 0);
          const hit = hitAlong(ctx.body, at, DOWN, len * 0.5);
          if (!hit) continue;
          push(hit.point, DOWN, along, (d.w || 0.5) * len * 0.6, stampOf(d.stamp), 0);
        }
      }
    }
  }
  U.uDecalN.value = n;
  faceMotion();
  return n;
}

// ---------- blink and talking mouth ----------
// The blink and the talking mouth redraw the face texture (faces.js frames: eyelids at 5
// closures, mouths at 3 openings); the makeup decals follow them: the eyeshadow stretches down
// with the lid (its top, the crease, stays), the lipstick stretches with the open mouth and
// leaves the inside of the mouth (teeth, tongue) alone.
const CLOSURES = [0, 0.2, 0.45, 0.7, 0.9, 1.0]; // per eye frame (0 = open), as in faces.js
const OPENINGS = [0, 0.35, 0.65, 1.0]; // per mouth frame (0 = shut)
// opening of the mouth frames under the mouth line, in mouth half widths (faces.js: hw * depth)
const MOUTH_DEPTH = [0, 0.3, 0.41, 0.55];
const motion = { list: [], eye: 0, mouth: 0 };
// eye, mouth: frame numbers (undefined: unchanged)
export function faceMotion(eye = motion.eye, mouth = motion.mouth) {
  motion.eye = eye; motion.mouth = mouth;
  const U = decalUniforms;
  for (const d of motion.list) {
    const hh = 1 / d.u.length();
    let grow = 0, down = 0;
    if (d.kind === 'eye') {
      // the bottom goes down with the lid, the top stays
      const t = d.drop * (CLOSURES[eye] || 0);
      grow = t / 2; down = t / 2;
    } else {
      // the bottom goes down with the lower lip, the top up a little with the upper lip
      const t = d.drop * (MOUTH_DEPTH[mouth] || 0);
      grow = 0.6 * t; down = 0.4 * t;
      U.uDK.value[d.i].w = OPENINGS[mouth] ? 0 : d.skin;
    }
    U.uDC.value[d.i].copy(d.c).y -= down;
    U.uDU.value[d.i].copy(d.u).multiplyScalar(hh / (hh + grow));
  }
}

// ---------- panel ----------
function thumbOf(mk, skinHex) {
  const A = getAtlas();
  const S = 64, c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  const d = mk.decals[0];
  const name = d.stamp === 'band' || d.stamp === 'cross' ? `${d.stamp}_${marks.band}` : d.stamp;
  const r = A.rects[name];
  g.fillStyle = skinHex;
  g.beginPath(); g.arc(S / 2, S / 2, S / 2, 0, 7); g.fill();
  if (!r) return c.toDataURL();
  const [x, y, w, h] = r.px;
  const k = Math.min((S * 0.9) / w, (S * 0.9) / h, d.stamp === 'mole' ? 0.6 : 9);
  if (r.mode === 'mul') g.globalCompositeOperation = 'multiply';
  g.save();
  g.translate(S / 2, S / 2);
  g.rotate(-THREE.MathUtils.degToRad(d.rot || 0));
  g.drawImage(A.canvas, x, y, w, h, -w * k / 2, -h * k / 2, w * k, h * k);
  g.restore();
  if (r.mode === 'mul') {
    g.globalCompositeOperation = 'destination-in';
    g.beginPath(); g.arc(S / 2, S / 2, S / 2, 0, 7); g.fill();
  }
  return c.toDataURL();
}

/** chips for the marks of one zone ('face' or 'body'), then the bandage colourways */
export function marksPanel(zone, skinHex, onChange) {
  const box = document.createElement('div');
  const chips = document.createElement('div');
  chips.className = 'chips marks';
  for (const mk of MARKS.filter((m) => m.zone === zone)) {
    const b = document.createElement('button');
    const on = marks.on.includes(mk.id);
    b.className = 'chip' + (on ? ' on' : '');
    b.setAttribute('aria-pressed', on);
    b.innerHTML = `<span class="thumb" style="background-image:url(${thumbOf(mk, skinHex)})"></span><span class="lbl"><b></b><small></small></span>`;
    b.querySelector('b').textContent = mk.label;
    b.querySelector('small').textContent = mk.sub;
    b.onclick = () => {
      marks.on = on ? marks.on.filter((x) => x !== mk.id) : [...marks.on, mk.id];
      onChange();
    };
    chips.appendChild(b);
  }
  box.appendChild(chips);
  const sub = document.createElement('div');
  sub.className = 'sub';
  sub.textContent = 'Couleur des pansements';
  const row = document.createElement('div');
  row.className = 'variants marks-bands';
  const A = getAtlas();
  for (const st of BAND_STYLES) {
    const b = document.createElement('button');
    b.title = st.label;
    b.setAttribute('aria-label', st.label);
    b.classList.toggle('on', marks.band === st.id);
    const r = A.rects['band_' + st.id];
    const c = document.createElement('canvas');
    c.width = 88; c.height = 32;
    c.getContext('2d').drawImage(A.canvas, ...r.px, 0, 0, 88, 32);
    b.style.backgroundImage = `url(${c.toDataURL()})`;
    b.onclick = () => { marks.band = st.id; onChange(); };
    row.appendChild(b);
  }
  box.append(sub, row);
  if (marks.on.length) {
    const clr = document.createElement('button');
    clr.className = 'pill small';
    clr.textContent = 'Tout enlever';
    clr.style.marginTop = '8px';
    clr.onclick = () => { marks.on = marks.on.filter((id) => MARKS.find((m) => m.id === id)?.zone !== zone); onChange(); };
    box.appendChild(clr);
  }
  return box;
}

// ---------- tattoo panel ----------
function tattooThumb(tt, skinHex, S = 64) {
  const A = getAtlas();
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  g.fillStyle = skinHex;
  g.beginPath(); g.arc(S / 2, S / 2, S / 2, 0, 7); g.fill();
  const d = tt.decals.find((x) => !x.wrap) || tt.decals[0];
  const r = A.rects[d.stamp];
  if (!r) return c.toDataURL();
  const [x, y, w, h] = r.px;
  // the stamp in its ink, multiplied onto the skin disc
  const t = document.createElement('canvas');
  t.width = w; t.height = h;
  const tg = t.getContext('2d');
  tg.drawImage(A.canvas, x, y, w, h, 0, 0, w, h);
  if (!COLOUR_STAMPS.has(d.stamp)) {
    tg.globalCompositeOperation = 'multiply';
    tg.fillStyle = tt.ink || marks.ink; tg.fillRect(0, 0, w, h);
    tg.globalCompositeOperation = 'destination-in';
    tg.drawImage(A.canvas, x, y, w, h, 0, 0, w, h);
  }
  const k = Math.min((S * 0.86) / w, (S * 0.86) / h);
  g.save();
  g.beginPath(); g.arc(S / 2, S / 2, S / 2, 0, 7); g.clip();
  g.globalAlpha = 0.92;
  g.drawImage(t, (S - w * k) / 2, (S - h * k) / 2, w * k, h * k);
  g.restore();
  return c.toDataURL();
}
const SIDES = [['R', 'Droit'], ['L', 'Gauche'], ['LR', 'Les deux']];
// size, place and turn of a worn tattoo (marks.tadj); the open ones stay open when rebuilt
function tattooFit(tt, onChange) {
  const det = document.createElement('details');
  det.className = 'adjust advanced tat-fit';
  det.innerHTML = '<summary></summary>';
  det.querySelector('summary').textContent = `Ajuster : ${tt.label}`;
  const bands = tt.decals.every((d) => d.wrap);
  const cur = () => marks.tadj[tt.id] || {};
  for (const [k, label, min, max, def] of TAT_ADJUST) {
    if (bands && (k === 'x' || k === 'r')) continue;
    const row = document.createElement('label');
    row.innerHTML = `<span>${label}</span><input type="range" min="${min}" max="${max}" step="${k === 'r' ? 1 : 0.01}"><output></output>`;
    const r = row.querySelector('input'), o = row.querySelector('output');
    const show = (v) => { o.textContent = k === 's' ? Math.round(v * 100) + ' %' : k === 'r' ? Math.round(v) + '°' : (v > 0 ? '+' : '') + v.toFixed(2); };
    r.value = cur()[k] ?? def;
    show(+r.value);
    r.setAttribute('aria-label', `${tt.label} : ${label.toLowerCase()}`);
    r.title = 'Double-clic : valeur d\'origine';
    r.oninput = () => {
      const next = { ...cur(), [k]: +r.value };
      if (next[k] === def) delete next[k];
      marks.tadj = { ...marks.tadj };
      if (Object.keys(next).length) marks.tadj[tt.id] = next; else delete marks.tadj[tt.id];
      show(+r.value);
      onChange(false);
    };
    r.ondblclick = () => { r.value = def; r.oninput(); };
    det.appendChild(row);
  }
  const reset = document.createElement('button');
  reset.className = 'pill small';
  reset.textContent = 'Taille et place d\'origine';
  reset.onclick = () => { marks.tadj = { ...marks.tadj }; delete marks.tadj[tt.id]; onChange(true); };
  det.appendChild(reset);
  det.open = tattooFit.open.has(tt.id);
  det.ontoggle = () => { if (det.open) tattooFit.open.add(tt.id); else tattooFit.open.delete(tt.id); };
  return det;
}
tattooFit.open = new Set();
/** chips of the tattoos of some zones (tattoos.js), the side of the limb ones, the ink colour.
 *  onChange(rebuild): false while a fit slider moves (the panel is kept), else true */
export function tattooPanel(zones, skinHex, onChange) {
  const box = document.createElement('div');
  for (const zone of zones) {
    const list = TATTOOS.filter((t) => t.zone === zone);
    if (zones.length > 1) {
      const sub = document.createElement('div');
      sub.className = 'sub';
      sub.textContent = TATTOO_ZONES[zone];
      box.appendChild(sub);
    }
    const chips = document.createElement('div');
    chips.className = 'chips marks';
    for (const tt of list) {
      const b = document.createElement('button');
      const on = !!marks.tat[tt.id];
      b.className = 'chip' + (on ? ' on' : '');
      b.setAttribute('aria-pressed', on);
      b.innerHTML = `<span class="thumb" style="background-image:url(${tattooThumb(tt, skinHex)})"></span><span class="lbl"><b></b><small></small></span>`;
      b.querySelector('b').textContent = tt.label;
      b.querySelector('small').textContent = tt.sub;
      b.onclick = () => {
        const next = { ...marks.tat };
        if (on) { delete next[tt.id]; marks.tadj = { ...marks.tadj }; delete marks.tadj[tt.id]; }
        else next[tt.id] = tt.side || true;
        marks.tat = next;
        onChange(true);
      };
      chips.appendChild(b);
    }
    box.appendChild(chips);
    // side of each worn limb tattoo
    for (const tt of list.filter((t) => t.side && marks.tat[t.id])) {
      const row = document.createElement('div');
      row.className = 'tat-side';
      const lbl = document.createElement('span');
      lbl.textContent = tt.label;
      row.appendChild(lbl);
      for (const [v, name] of SIDES) {
        const b = document.createElement('button');
        b.className = 'pill small' + (marks.tat[tt.id] === v ? ' on' : '');
        b.textContent = name;
        b.setAttribute('aria-pressed', marks.tat[tt.id] === v);
        b.onclick = () => { marks.tat = { ...marks.tat, [tt.id]: v }; onChange(true); };
        row.appendChild(b);
      }
      box.appendChild(row);
    }
    for (const tt of list.filter((t) => marks.tat[t.id])) box.appendChild(tattooFit(tt, onChange));
  }
  const sub = document.createElement('div');
  sub.className = 'sub';
  sub.textContent = 'Couleur de l\'encre';
  const row = document.createElement('div');
  row.className = 'variants tat-inks';
  for (const [name, hex] of INKS) {
    const b = document.createElement('button');
    b.title = name;
    b.setAttribute('aria-label', name);
    b.classList.toggle('on', marks.ink === hex);
    b.style.background = hex;
    b.onclick = () => { marks.ink = hex; onChange(true); };
    row.appendChild(b);
  }
  box.append(sub, row);
  const worn = Object.keys(marks.tat).filter((id) => zones.includes(TATTOOS.find((t) => t.id === id)?.zone));
  if (worn.length) {
    const clr = document.createElement('button');
    clr.className = 'pill small';
    clr.textContent = 'Tout enlever';
    clr.style.marginTop = '8px';
    clr.onclick = () => {
      const next = { ...marks.tat }, adj = { ...marks.tadj };
      worn.forEach((id) => { delete next[id]; delete adj[id]; });
      marks.tat = next; marks.tadj = adj;
      onChange(true);
    };
    box.appendChild(clr);
  }
  return box;
}

// ---------- makeup panel ----------
// the stamp tinted with a colour, on a disc of skin
function makeupThumb(stamp, hex, skinHex, S = 64) {
  const A = getAtlas();
  const r = A.rects[stamp];
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  g.fillStyle = skinHex;
  g.beginPath(); g.arc(S / 2, S / 2, S / 2, 0, 7); g.fill();
  if (!r) return c.toDataURL();
  const [x, y, w, h] = r.px;
  const k = Math.min((S * 0.86) / w, (S * 0.86) / h);
  const t = document.createElement('canvas');
  t.width = Math.round(w * k); t.height = Math.round(h * k);
  const tg = t.getContext('2d');
  tg.drawImage(A.canvas, x, y, w, h, 0, 0, t.width, t.height);
  tg.globalCompositeOperation = 'source-in';
  tg.fillStyle = hex;
  tg.fillRect(0, 0, t.width, t.height);
  g.globalAlpha = 0.9;
  g.drawImage(t, (S - t.width) / 2, (S - t.height) / 2);
  return c.toDataURL();
}

/**
 * Visage > Maquillage: per kind, the styles (with "Aucun"), the colour (presets and free colour)
 * and the intensity; then the fit sliders. onChange(rebuild): rebuild = the panel must be redrawn.
 */
export function makeupPanel(skinHex, onChange) {
  const box = document.createElement('div');
  box.className = 'makeup';
  for (const [kind, M] of Object.entries(MAKEUP)) {
    const cur = makeup[kind];
    const head = document.createElement('div');
    head.className = 'sub';
    head.textContent = M.label;
    box.appendChild(head);
    const chips = document.createElement('div');
    chips.className = 'chips marks';
    const hex = cur?.hex || M.def;
    for (const [id, label] of [[null, 'Aucun'], ...M.styles]) {
      const b = document.createElement('button');
      const on = (cur?.style || null) === id;
      b.className = 'chip' + (on ? ' on' : '');
      b.setAttribute('aria-pressed', on);
      const stamp = id ? M.stamp + (kind === 'blush' ? { round: 'round', lifted: 'long', nose: 'nose' }[id] : id) : null;
      b.innerHTML = `<span class="thumb"${stamp ? ` style="background-image:url(${makeupThumb(stamp, hex, skinHex)})"` : ''}></span><span class="lbl"><b></b></span>`;
      b.querySelector('b').textContent = label;
      b.onclick = () => {
        makeup[kind] = id ? { ...(cur || makeupDefault(kind)), style: id } : null;
        onChange(true);
      };
      chips.appendChild(b);
    }
    box.appendChild(chips);
    if (!cur) continue;
    // colour: presets, then the free colour
    const row = document.createElement('div');
    row.className = 'skins';
    row.setAttribute('role', 'group');
    for (const [name, h] of M.presets) {
      const b = document.createElement('button');
      b.title = name;
      b.setAttribute('aria-label', name);
      b.style.background = h;
      const on = cur.hex.toLowerCase() === h;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on);
      b.onclick = () => { cur.hex = h; onChange(true); };
      row.appendChild(b);
    }
    const pick = document.createElement('input');
    pick.type = 'color';
    pick.title = 'Couleur personnalisée';
    pick.setAttribute('aria-label', `${M.label} : couleur personnalisée`);
    pick.value = cur.hex;
    if (!M.presets.some(([, h]) => h === cur.hex.toLowerCase())) pick.style.background = cur.hex;
    pick.oninput = () => { cur.hex = pick.value; pick.style.background = pick.value; onChange(false); };
    pick.onchange = () => onChange(true);
    row.appendChild(pick);
    box.appendChild(row);
    const amt = document.createElement('label');
    amt.className = 'adjust-row';
    amt.innerHTML = '<span>Opacité</span><input type="range" min="0" max="1" step="0.01"><output></output>';
    const r = amt.querySelector('input'), o = amt.querySelector('output');
    r.value = cur.amt;
    o.textContent = Math.round(cur.amt * 100) + ' %';
    r.setAttribute('aria-label', `${M.label} : opacité`);
    r.title = 'Double-clic : 100 %';
    r.oninput = () => { cur.amt = +r.value; o.textContent = Math.round(cur.amt * 100) + ' %'; onChange(false); };
    r.ondblclick = () => { r.value = 1; r.oninput(); };
    const adj = document.createElement('div');
    adj.className = 'adjust';
    adj.appendChild(amt);
    box.appendChild(adj);
  }
  if (makeup.eyes || makeup.lips || makeup.blush) {
    const det = document.createElement('details');
    det.className = 'adjust makeup-fit';
    det.innerHTML = '<summary>Ajustement</summary>';
    for (const [k, label, min, max] of ADJUST) {
      const kind = { eyes: 'eyes', lips: 'lips', blush: 'blush' }[k.replace(/[A-Z].*$/, '')];
      if (!makeup[kind]) continue;
      const row = document.createElement('label');
      row.innerHTML = `<span>${label}</span><input type="range" min="${min}" max="${max}" step="0.01">`;
      const r = row.querySelector('input');
      r.value = makeup.adj[k] ?? 0;
      r.title = 'Double-clic : position automatique';
      r.oninput = () => { makeup.adj[k] = +r.value; onChange(false); };
      r.ondblclick = () => { r.value = 0; r.oninput(); };
      det.appendChild(row);
    }
    const reset = document.createElement('button');
    reset.className = 'pill small';
    reset.textContent = 'Position automatique';
    reset.onclick = () => { makeup.adj = {}; onChange(true); };
    det.appendChild(reset);
    det.open = !!makeupPanel.fitOpen;
    det.ontoggle = () => { makeupPanel.fitOpen = det.open; };
    box.appendChild(det);
    const clr = document.createElement('button');
    clr.className = 'pill small';
    clr.textContent = 'Démaquiller';
    clr.style.marginTop = '8px';
    clr.onclick = () => { makeup.eyes = makeup.lips = makeup.blush = null; onChange(true); };
    box.appendChild(clr);
  }
  return box;
}
