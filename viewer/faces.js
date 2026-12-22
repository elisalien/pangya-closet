// Blink and mouth frames for a face texture, drawn in the browser (a port of tools/face_frames.py).
// Runs as a worker: the viewer posts the bytes of a character's face texture, the worker answers
// with RGBA layers at SIZE x SIZE: the base (texture scaled up), eyelids at 5 closures and 3 open
// mouths, in the style of the texture (lash colour and thickness, skin taken from around the marks).
//
// Differences with the Python tool: the skin estimate is a median taken at 1/4 resolution, and the
// holes left by the marks are filled by a push-pull pyramid instead of OpenCV's Telea inpainting.
// The eyes are also read more strictly here (shaded skin is not a mark, eyeMask), the lids' skin
// fades out around them, Kaz's lids are his own lash line brought down (eyelidSlide) and there
// are 5 closures instead of 3: not ported back to the tool.
'use strict';

const SIZE = 512;
// eyelid frames (as in marks.js); the viewer plays them fast down and slower up (BLINK, main.js)
const CLOSURES = [0.2, 0.45, 0.7, 0.9, 1.0];
const OPENINGS = [0.35, 0.65, 1.0];
// mouth height (v) on the mirrored half faces, where the jaw shading is found first
const MOUTH_V = { male: 0.385, female: 0.385 };
// mirrored faces whose mouth line stops short of the centre seam: searched around (u, v),
// drawn on the seam like the others
const MOUTH_AT = { a_azer: [0.18, 0.555], d_max: [0.15, 0.645] };
// men: a sober mouth (wider slot, darker and less pink inside, a strip of teeth, no tongue)
const SOBER = new Set(['male', 'mm_nuri', 'a_azer', 'd_max', 'h_kaz']);
// faces whose lids are their own lash line brought down (eyelidSlide), not a drawn ribbon
const OWN_LASH = new Set(['h_kaz']);
// skin no darker than this share of the skin around it is shading, not an eye mark (eyeMask)
const SHADE_K = 0.7;

const W = SIZE, H = SIZE, NP = W * H;
const lumAt = (a, i) => a[i * 3] * 0.299 + a[i * 3 + 1] * 0.587 + a[i * 3 + 2] * 0.114;

// ---------- small image tools ----------
// binary dilation by a kh x kw rectangle (centred)
function dilate(m, kh, kw) {
  const rh = kh >> 1, rw = kw >> 1, t = new Uint8Array(NP), o = new Uint8Array(NP);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let v = 0;
    for (let d = Math.max(0, x - rw), e = Math.min(W - 1, x + rw); d <= e; d++) if (m[y * W + d]) { v = 1; break; }
    t[y * W + x] = v;
  }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let v = 0;
    for (let d = Math.max(0, y - rh), e = Math.min(H - 1, y + rh); d <= e; d++) if (t[d * W + x]) { v = 1; break; }
    o[y * W + x] = v;
  }
  return o;
}

// 8-connected labelling, with each piece's box and area
function label8(m) {
  const lab = new Int32Array(NP), stats = [null], stack = [];
  for (let i = 0; i < NP; i++) {
    if (!m[i] || lab[i]) continue;
    const id = stats.length, s = { x0: W, x1: -1, y0: H, y1: -1, area: 0 };
    lab[i] = id; stack.push(i);
    while (stack.length) {
      const q = stack.pop(), x = q % W, y = (q / W) | 0;
      s.area++;
      if (x < s.x0) s.x0 = x; if (x > s.x1) s.x1 = x; if (y < s.y0) s.y0 = y; if (y > s.y1) s.y1 = y;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
        const k = yy * W + xx;
        if (m[k] && !lab[k]) { lab[k] = id; stack.push(k); }
      }
    }
    stats.push(s);
  }
  return [lab, stats];
}

// numpy.percentile (linear) and numpy.median
function percentile(vals, p) {
  const s = Float64Array.from(vals).sort();
  if (!s.length) return 0;
  const k = (s.length - 1) * p / 100, f = Math.floor(k), c = Math.min(s.length - 1, f + 1);
  return s[f] + (s[c] - s[f]) * (k - f);
}

// separable Gaussian blur of an n-channel float image (OpenCV kernel size, reflect-101 border)
function gauss(src, ch, sigma) {
  const ks = Math.max(1, Math.round(sigma * 8 + 1) | 1), r = ks >> 1, k = new Float32Array(ks);
  let s = 0; for (let i = 0; i < ks; i++) { k[i] = Math.exp(-((i - r) ** 2) / (2 * sigma * sigma)); s += k[i]; }
  for (let i = 0; i < ks; i++) k[i] /= s;
  const refl = (v, n) => (v < 0 ? -v : v >= n ? 2 * n - 2 - v : v);
  const tmp = new Float32Array(src.length), out = new Float32Array(src.length);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let c = 0; c < ch; c++) {
    let v = 0; for (let i = 0; i < ks; i++) v += k[i] * src[(y * W + refl(x + i - r, W)) * ch + c];
    tmp[(y * W + x) * ch + c] = v;
  }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let c = 0; c < ch; c++) {
    let v = 0; for (let i = 0; i < ks; i++) v += k[i] * tmp[(refl(y + i - r, H) * W + x) * ch + c];
    out[(y * W + x) * ch + c] = v;
  }
  return out;
}

// least squares polynomial (numpy.polyfit + polyval), on centred x for a stable solve
function polyfitEval(xs, ys, deg, at) {
  const n = xs.length, xm = xs.reduce((a, b) => a + b, 0) / n;
  const xsc = Math.max(1, Math.max(...xs.map((x) => Math.abs(x - xm))));
  const d = Math.min(deg, n - 1), m = d + 1;
  const A = Array.from({ length: m }, () => new Float64Array(m + 1));
  for (let i = 0; i < n; i++) {
    const t = (xs[i] - xm) / xsc, p = [1];
    for (let j = 1; j < 2 * m; j++) p.push(p[j - 1] * t);
    for (let r = 0; r < m; r++) { for (let c = 0; c < m; c++) A[r][c] += p[r + c]; A[r][m] += p[r] * ys[i]; }
  }
  for (let c = 0; c < m; c++) { // Gauss-Jordan with partial pivoting
    let piv = c; for (let r = c + 1; r < m; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
    [A[c], A[piv]] = [A[piv], A[c]];
    const dv = A[c][c] || 1e-12;
    for (let k = c; k <= m; k++) A[c][k] /= dv;
    for (let r = 0; r < m; r++) if (r !== c) { const f = A[r][c]; for (let k = c; k <= m; k++) A[r][k] -= f * A[c][k]; }
  }
  return at.map((x) => { const t = (x - xm) / xsc; let v = 0, p = 1; for (let j = 0; j < m; j++) { v += A[j][m] * p; p *= t; } return v; });
}

// skin colour around every pixel: a wide median (151 px at SIZE), taken at 1/4 resolution
function localSkin(a) {
  const s = 4, w = W / s, h = H / s, r = 18, small = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) {
    let v = 0; for (let dy = 0; dy < s; dy++) for (let dx = 0; dx < s; dx++) v += a[((y * s + dy) * W + x * s + dx) * 3 + c];
    small[(y * w + x) * 3 + c] = Math.round(v / (s * s));
  }
  const med = new Float32Array(w * h * 3), half = ((2 * r + 1) ** 2 + 1) / 2;
  const cl = (v, n) => Math.min(n - 1, Math.max(0, v));
  for (let c = 0; c < 3; c++) for (let y = 0; y < h; y++) {
    const hist = new Int32Array(256);
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) hist[small[(cl(y + dy, h) * w + cl(dx, w)) * 3 + c]]++;
    for (let x = 0; x < w; x++) {
      if (x) for (let dy = -r; dy <= r; dy++) {
        const row = cl(y + dy, h) * w;
        hist[small[(row + cl(x - r - 1, w)) * 3 + c]]--;
        hist[small[(row + cl(x + r, w)) * 3 + c]]++;
      }
      let n = 0, v = 0; for (; v < 256; v++) { n += hist[v]; if (n >= half) break; }
      med[(y * w + x) * 3 + c] = v;
    }
  }
  return resizeLinear(med, w, 3, W);
}

// bilinear resize of a square n-channel float image (OpenCV INTER_LINEAR)
function resizeLinear(src, n, ch, size) {
  const out = new Float32Array(size * size * ch), f = n / size;
  for (let y = 0; y < size; y++) {
    const sy = Math.max(0, (y + 0.5) * f - 0.5), y0 = Math.min(n - 1, Math.floor(sy)), y1 = Math.min(n - 1, y0 + 1), fy = sy - y0;
    for (let x = 0; x < size; x++) {
      const sx = Math.max(0, (x + 0.5) * f - 0.5), x0 = Math.min(n - 1, Math.floor(sx)), x1 = Math.min(n - 1, x0 + 1), fx = sx - x0;
      for (let c = 0; c < ch; c++) {
        const v = (src[(y0 * n + x0) * ch + c] * (1 - fx) + src[(y0 * n + x1) * ch + c] * fx) * (1 - fy)
          + (src[(y1 * n + x0) * ch + c] * (1 - fx) + src[(y1 * n + x1) * ch + c] * fx) * fy;
        out[(y * size + x) * ch + c] = v;
      }
    }
  }
  return out;
}

// box average of a square n-channel float image by an integer factor (OpenCV INTER_AREA)
function resizeArea(src, n, ch, size) {
  const s = n / size, out = new Float32Array(size * size * ch);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) for (let c = 0; c < ch; c++) {
    let v = 0; for (let dy = 0; dy < s; dy++) for (let dx = 0; dx < s; dx++) v += src[((y * s + dy) * n + x * s + dx) * ch + c];
    out[(y * size + x) * ch + c] = v / (s * s);
  }
  return out;
}

// fills the hole with the colours around it, smoothly (push-pull pyramid). avoid: pixels that are
// not filled but give no colour either (brows, hair: their brown ran into the lids' skin)
function fillHoles(a, hole, avoid) {
  const lv = [];
  let n = W, c = new Float32Array(NP * 3), w = new Float32Array(NP);
  for (let i = 0; i < NP; i++) if (!hole[i] && !avoid?.[i]) { w[i] = 1; for (let k = 0; k < 3; k++) c[i * 3 + k] = a[i * 3 + k]; }
  lv.push({ n, c, w });
  while (n > 1) {
    const m = n >> 1, c2 = new Float32Array(m * m * 3), w2 = new Float32Array(m * m);
    for (let y = 0; y < m; y++) for (let x = 0; x < m; x++) {
      const o = y * m + x;
      for (const [dy, dx] of [[0, 0], [0, 1], [1, 0], [1, 1]]) {
        const i = (2 * y + dy) * n + 2 * x + dx;
        w2[o] += w[i] / 4; for (let k = 0; k < 3; k++) c2[o * 3 + k] += c[i * 3 + k] / 4;
      }
    }
    n = m; c = c2; w = w2;
    lv.push({ n, c, w });
  }
  // top down: where a level knows little, take the level above
  let up = null;
  for (let l = lv.length - 1; l >= 0; l--) {
    const { n: ln, c: lc, w: lw } = lv[l], val = new Float32Array(ln * ln * 3);
    const coarse = up ? resizeLinear(up, ln >> 1, 3, ln) : null;
    for (let i = 0; i < ln * ln; i++) {
      const k = Math.min(1, lw[i] * 4);
      for (let ch = 0; ch < 3; ch++) {
        const own = lw[i] > 0 ? lc[i * 3 + ch] / lw[i] : 0;
        val[i * 3 + ch] = coarse ? own * k + coarse[i * 3 + ch] * (1 - k) : own;
      }
    }
    up = val;
  }
  const out = Float32Array.from(a);
  for (let i = 0; i < NP; i++) if (hole[i]) for (let k = 0; k < 3; k++) out[i * 3 + k] = up[i * 3 + k];
  return out;
}

// ---------- marks ----------
// a pixel that is not skin, lit or shaded. Shaded skin (the skin colour, only darker or redder:
// under the brow, beside the nose, on the cheek) is not a mark: taken as one, it carried the eye
// up to the brow (Nuri R) and over the bridge of the nose (Kaz), and the lids were drawn far
// wider than the eye
function isMark(a, skin, i) {
  const r = a[i * 3], g = a[i * 3 + 1], b = a[i * 3 + 2], sr = skin[i * 3], sg = skin[i * 3 + 1], sb = skin[i * 3 + 2];
  if (Math.hypot(r - sr, g - sg, b - sb) <= 38) return false;
  const k = (r * sr + g * sg + b * sb) / Math.max(1, sr * sr + sg * sg + sb * sb);
  return !(k > SHADE_K && k < 1.15 && Math.hypot(r - k * sr, g - k * sg, b - k * sb) < 34);
}

function eyeMask(a, skin, u, v, rx, ry) {
  const marks = new Uint8Array(NP);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, fx = (x + 0.5) / W, fy = (y + 0.5) / H;
    if (!(Math.abs(fx - u) < 2.6 * rx && fy > v - 1.5 * ry && fy < v + 1.6 * ry)) continue;
    const r = a[i * 3], g = a[i * 3 + 1], b = a[i * 3 + 2];
    const white = lumAt(a, i) > 200 && Math.max(r, g, b) - Math.min(r, g, b) < 40;
    if (white || isMark(a, skin, i)) marks[i] = 1;
  }
  const [lab, stats] = label8(dilate(marks, 3, 3));
  let c = lab[Math.min(H - 1, Math.floor(v * H)) * W + Math.min(W - 1, Math.floor(u * W))];
  if (!c && stats.length > 1) { let best = 0; for (let k = 1; k < stats.length; k++) if (stats[k].area > best) { best = stats[k].area; c = k; } }
  const m = new Uint8Array(NP);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    const e = (((x + 0.5) / W - u) / (rx * 1.1)) ** 2 + (((y + 0.5) / H - v) / (ry * 1.1)) ** 2 < 1;
    m[i] = (c && lab[i] === c && marks[i]) || e ? 1 : 0;
  }
  // small marks set apart above the eye (lash tips): not part of its outline, but they go away
  // under the lid. Pieces cut by the search window (the brow) are left alone
  const extra = new Uint8Array(NP);
  if (c) {
    const main = stats[c], wx0 = (u - 2.6 * rx) * W, wx1 = (u + 2.6 * rx) * W, wy0 = (v - 1.5 * ry) * H;
    const near = stats.map((s, k) => k && k !== c && s.area < 0.06 * main.area && s.y1 < v * H
      && s.x0 > wx0 + 1 && s.x1 < wx1 - 2 && s.y0 > wy0 + 1
      && s.x1 > main.x0 - 6 && s.x0 < main.x1 + 6 && s.y1 > main.y0 - 8);
    for (let i = 0; i < NP; i++) if (near[lab[i]] && marks[i]) extra[i] = 1;
  }
  return [m, extra];
}

function mouthMask(a, skin, cu, ev, mirrored, near) {
  const dark = new Uint8Array(NP), bw = mirrored ? 0.09 : 0.12;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, fx = (x + 0.5) / W, fy = (y + 0.5) / H;
    if (!(Math.abs(fx - cu) < bw)) continue;
    if (near != null ? !(Math.abs(fy - near) < 0.03) : !(fy > ev + 0.08 && fy < ev + 0.27)) continue;
    const slum = skin[i * 3] * 0.299 + skin[i * 3 + 1] * 0.587 + skin[i * 3 + 2] * 0.114;
    if (slum - lumAt(a, i) > 14) dark[i] = 1;
  }
  const [lab, stats] = label8(dilate(dark, 3, 15));
  let best = 0, bwid = 0;
  for (let k = 1; k < stats.length; k++) {
    const s = stats[k], ww = s.x1 - s.x0 + 1, hh = s.y1 - s.y0 + 1;
    if (s.area < 4 || hh > ww * 1.2) continue; // nose ridge, vertical marks
    if (mirrored && s.x0 > 0.03 * W) continue; // on a mirrored texture the mouth reaches the seam
    if (ww > bwid) { best = k; bwid = ww; }
  }
  if (!best) return null;
  return Uint8Array.from(lab, (l) => (l === best ? 1 : 0));
}

function lashColour(a, m) {
  const idx = []; for (let i = 0; i < NP; i++) if (m[i]) idx.push(i);
  const lums = idx.map((i) => lumAt(a, i)), p = percentile(lums, 12);
  const s = [0, 0, 0]; let n = 0;
  idx.forEach((i, k) => { if (lums[k] <= p) { for (let c = 0; c < 3; c++) s[c] += a[i * 3 + c]; n++; } });
  return s.map((v) => v / Math.max(1, n));
}

// ---------- drawing at 4x, brought down to SIZE ----------
const S = 4;
let big = null;
function canvas4() {
  if (!big) { big = new OffscreenCanvas(W * S, H * S); big.ctx = big.getContext('2d', { willReadFrequently: true }); }
  big.ctx.setTransform(1, 0, 0, 1, 0, 0);
  big.ctx.clearRect(0, 0, W * S, H * S);
  return big.ctx;
}
// the 4x drawing as straight RGBA floats at SIZE (0..1), like cv2.resize(INTER_AREA) of a uint8 image
function shrink4() {
  const d = big.ctx.getImageData(0, 0, W * S, H * S).data, out = new Float32Array(NP * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const o = (y * W + x) * 4;
    for (let dy = 0; dy < S; dy++) {
      let p = ((y * S + dy) * W * S + x * S) * 4;
      for (let dx = 0; dx < S; dx++, p += 4) { out[o] += d[p]; out[o + 1] += d[p + 1]; out[o + 2] += d[p + 2]; out[o + 3] += d[p + 3]; }
    }
    for (let c = 0; c < 4; c++) out[o + c] = Math.round(out[o + c] / (S * S)) / 255;
  }
  return out;
}
const css = (c) => `rgb(${c.map((v) => Math.trunc(v)).join(',')})`;
// rgb/alpha floats (0..255, 0..1) with the 4x drawing over them, as uint8 RGBA
function compose(rgb, alpha, lay) {
  const out = new Uint8ClampedArray(NP * 4);
  for (let i = 0; i < NP; i++) {
    const la = lay[i * 4 + 3];
    for (let c = 0; c < 3; c++) out[i * 4 + c] = Math.trunc(Math.min(255, Math.max(0, rgb[i * 3 + c] * (1 - la) + lay[i * 4 + c] * 255 * la)));
    out[i * 4 + 3] = Math.trunc(Math.min(255, Math.max(0, Math.max(alpha[i], la) * 255)));
  }
  return out;
}
const gradient = (p) => p.map((_, i) => (p.length < 2 ? 0 : i === 0 ? p[1] - p[0] : i === p.length - 1 ? p[i] - p[i - 1] : (p[i + 1] - p[i - 1]) / 2));

// The lids with the lash line redrawn as a ribbon in the texture's lash colour
function eyelidLayers(a, fill, m, extra, outerRight) {
  let x0 = W, x1 = -1;
  const top = new Float64Array(W).fill(NaN), bot = new Float64Array(W).fill(NaN);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (m[y * W + x]) {
    if (x < x0) x0 = x; if (x > x1) x1 = x;
    if (Number.isNaN(top[x])) top[x] = y;
    bot[x] = y;
  }
  const xr = []; for (let x = x0; x <= x1; x++) xr.push(x);
  const ok = xr.filter((x) => !Number.isNaN(top[x]));
  const tf = polyfitEval(ok, ok.map((x) => top[x]), 4, xr), bf = polyfitEval(ok, ok.map((x) => bot[x]), 4, xr);
  xr.forEach((x, k) => { top[x] = tf[k]; bot[x] = bf[k]; });
  const eh = percentile(xr.map((x) => bot[x] - top[x]), 50);
  const mi = []; for (let i = 0; i < NP; i++) if (m[i]) mi.push(lumAt(a, i));
  const col = lashColour(a, m), darkThr = percentile(mi, 30);
  const runs = [];
  for (const x of xr.slice(Math.floor(xr.length / 4), Math.floor(3 * xr.length / 4))) {
    const y = Math.trunc(top[x]); let r = 0;
    while (y + r < H && lumAt(a, (y + r) * W + x) <= darkThr + 10) r++;
    runs.push(r);
  }
  const lash = Math.max(2, runs.length ? percentile(runs, 50) : 3);
  const lashW = Math.max(lash, 0.075 * (x1 - x0));
  const yl = (top[x0] + bot[x0]) / 2, yr = (top[x1] + bot[x1]) / 2;
  const closed = xr.map((x) => {
    const s = (x - x0) / Math.max(1, x1 - x0), mid = (top[x] + bot[x]) / 2;
    return 0.35 * (yl + (yr - yl) * s) + 0.65 * (mid + 0.12 * eh) + 0.16 * eh * (1 - (2 * s - 1) ** 2);
  });
  // a smooth arc: the bottom of the mask is ragged on some faces (lower lash marks), and the
  // closed line came out bent in a V (Kooh, Arin)
  const sm = polyfitEval(xr, closed, 2, xr);
  sm.forEach((y, k) => { closed[k] = y; });
  const region = dilate(m, 5, 5);
  // the skin of the lid reaches past the eye and fades out: the soft dark fringe around the eye
  // (and the lash tips above it) stayed behind the closed lid as a ghost outline
  const cover = gauss(Float32Array.from(dilate(m.map((v, i) => v | extra[i]), 11, 11)), 1, 1.5);
  const hgt = xr.map((x) => bot[x] - top[x]), hmax = Math.max(...hgt);
  const core = hgt.map((v, k) => (v > 0.3 * hmax ? k : -1)).filter((k) => k >= 0);
  const c0 = core[0], c1 = core[core.length - 1];
  const layers = [];
  for (const t of CLOSURES) {
    const lid = xr.map((x, k) => top[x] + (closed[k] - top[x]) * t);
    const lidf = new Float64Array(W).fill(Infinity);
    xr.forEach((x, k) => { lidf[x] = lid[k]; });
    // past the corners the lid stays level: the soft fringe of the eye under it is kept, cleared
    // whole it cut the half closed eye off on a straight vertical edge
    lidf.fill(lid[0], 0, x0); lidf.fill(lid[lid.length - 1], x1 + 1);
    const alpha = new Float32Array(NP), rgb = new Float32Array(NP * 3), lidA = new Uint8Array(NP);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (!region[i] && cover[i] < 0.01) continue;
      if (t >= 1 || y < lidf[x]) { alpha[i] = region[i] ? 1 : cover[i]; lidA[i] = region[i]; for (let c = 0; c < 3; c++) rgb[i * 3 + c] = fill[i * 3 + c]; }
      else if (region[i] && y < lidf[x] + 0.9 * lash + 2) { alpha[i] = 1; for (let c = 0; c < 3; c++) rgb[i * 3 + c] = a[i * 3 + c] * 0.82; } // lid shadow
    }
    // the lash line: a tapered ribbon (thick at the outer corner) over the core of the eye
    const px = [], py = [];
    for (let k = c0; k <= c1; k++) { px.push((xr[k] + 0.5) * S); py.push(lid[k] * S); }
    const L = px.length, dx = gradient(px), dy = gradient(py);
    const up = [], dn = [];
    for (let k = 0; k < L; k++) {
      let f = L > 1 ? k / (L - 1) : 0; if (!outerRight) f = 1 - f;
      // thick at the outer corner, tapering to a point at the inner one
      const inner = Math.min(1, f / 0.22), taper = 0.25 + 0.75 * inner * inner * (3 - 2 * inner);
      const th = lashW * (0.5 + 0.75 * f ** 1.2) * taper * (t >= 1 ? 0.9 : 1) * S;
      const nl = Math.hypot(dx[k], dy[k]) || 1, nx = -dy[k] / nl, ny = dx[k] / nl;
      up.push([px[k] + nx * th * 0.7, py[k] + ny * th * 0.7]);
      dn.push([px[k] - nx * th * 0.3, py[k] - ny * th * 0.3]);
    }
    const e = outerRight ? L - 1 : 0, d = outerRight ? 1 : -1, ew = (xr[c1] - xr[c0]) * S;
    const tip = [px[e] + d * 0.09 * ew, py[e] - (t >= 1 ? 0.07 : 0.04) * ew];
    const ring = outerRight ? [...up, tip, ...dn.reverse()] : [tip, ...up, ...dn.reverse()];
    const ctx = canvas4();
    ctx.fillStyle = css(col);
    ctx.beginPath(); ring.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); ctx.fill();
    const drawn = shrink4();
    // the lid's silhouette (lid and lash line, not the soft shadow under them): the viewer cuts
    // the iris mask by it. The shadow strip shows the game iris darkened, which the drawn iris
    // (iris styles) must still cover: cut there, it left a white sliver under the lash
    const sil = new Uint8ClampedArray(NP * 4);
    for (let i = 0; i < NP; i++) sil[i * 4 + 3] = Math.round(Math.max(lidA[i], drawn[i * 4 + 3]) * 255);
    layers.push([compose(rgb, alpha, drawn), sil]);
  }
  return layers;
}

// box average and median of a list over 2r + 1 neighbours (ends clamped)
const boxed = (p, r) => p.map((_, i) => { let v = 0; for (let d = -r; d <= r; d++) v += p[Math.min(p.length - 1, Math.max(0, i + d))]; return v / (2 * r + 1); });
const medianed = (p, r) => p.map((_, i) => percentile(p.slice(Math.max(0, i - r), i + r + 1), 50));

// The lids, as the game drew the eye: the upper lash line itself (its own pixels: weight, colour,
// outer flick) slides down column by column, the skin above the eye stretched after it (its own
// shading: a lid of filled-in skin stood out as a pale ring). The corners and the lower contour
// stay put and the iris is cut from the top. It stops on a gentle arc from corner to corner,
// above the lower contour (a deep bowl on Kaz), where the skin of the lower lid comes up to it. For the faces of OWN_LASH: a narrow, angular eye under a heavy lash line (Kaz),
// which the ribbon of eyelidLayers thinned to a stroke. On the other faces the lash line could
// not be told from the iris or the corners well enough (broken or missing bands).
// iu, irx: centre and half width of the iris, in px; outerRight: the outer corner is on the right
function eyelidSlide(a, fill, m, extra, iu, irx, outerRight) {
  let x0 = W, x1 = -1;
  const top = new Float64Array(W).fill(NaN), bot = new Float64Array(W).fill(NaN), hi = new Float64Array(W).fill(NaN);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    if ((m[i] || extra[i]) && Number.isNaN(hi[x])) hi[x] = y;
    if (!m[i]) continue;
    if (x < x0) x0 = x; if (x > x1) x1 = x;
    if (Number.isNaN(top[x])) top[x] = y;
    bot[x] = y;
  }
  const xr = []; for (let x = x0; x <= x1; x++) xr.push(x);
  const n = xr.length, ok = xr.filter((x) => !Number.isNaN(top[x]));
  const tf = polyfitEval(ok, ok.map((x) => top[x]), 4, xr), bf = polyfitEval(ok, ok.map((x) => bot[x]), 4, xr);
  const eh = percentile(xr.map((_, k) => bf[k] - tf[k]), 50);
  const mi = []; let skinL = 0;
  for (let i = 0; i < NP; i++) if (m[i]) { mi.push(lumAt(a, i)); skinL += lumAt(fill, i); }
  // dark: as the darkest third of the eye, or half as bright as the skin (Kaz's lash line is
  // lighter than his iris)
  const col = lashColour(a, m), darkThr = Math.max(percentile(mi, 30) + 10, 0.55 * skinL / Math.max(1, mi.length));
  // the top of the lash line as drawn (its angles kept: a polynomial rounded Kaz's eye), and its
  // thickness: the dark run under it
  const rawTop = xr.map((x, k) => (Number.isNaN(top[x]) ? tf[k] : top[x]));
  const ts = boxed(medianed(rawTop, 5), 1);
  const runs = xr.map((x, k) => {
    const y = Math.round(rawTop[k]), end = Number.isNaN(bot[x]) ? y : bot[x]; let r = 0, soft = 0;
    while (soft < 4 && y + soft <= end && lumAt(a, (y + soft) * W + x) > darkThr) soft++; // its soft upper edge
    while (y + soft + r <= end && lumAt(a, (y + soft + r) * W + x) <= darkThr) r++;
    return r ? soft + r : 0;
  });
  const lash = Math.max(2, percentile(runs.slice(Math.floor(n / 4), Math.max(Math.floor(n / 4) + 1, Math.floor(3 * n / 4))), 50));
  // over the iris the run goes on into the dark of the iris, and at the corners into the lower
  // contour: nowhere thicker than the lash line on either side of the iris (the thinner side
  // rules: the other may be a corner)
  const inIris = xr.map((x) => Math.abs(x + 0.5 - iu) < 1.15 * irx);
  const ia = inIris.indexOf(true), ib = inIris.lastIndexOf(true);
  const side = (k0, k1) => (k1 - k0 >= 2 && percentile(runs.slice(k0, k1), 50)) || NaN;
  let ca = ia > 0 ? side(Math.max(0, ia - 5), ia) : NaN, cb = ib >= 0 ? side(ib + 1, Math.min(n, ib + 6)) : NaN;
  if (Number.isNaN(ca)) ca = Number.isNaN(cb) ? 0.6 * Math.min(lash, Math.max(2, 0.25 * eh)) : cb;
  if (Number.isNaN(cb)) cb = ca;
  const thin = 1.25 * Math.min(ca, cb);
  ca = Math.min(ca, thin); cb = Math.min(cb, thin);
  let band = runs.map((r, k) => Math.min(r, ca + (cb - ca) * Math.min(1, Math.max(0, (k - ia) / Math.max(1, ib - ia)))));
  band = boxed(band, 2).map((v, k) => Math.max(0, Math.min(v, bf[k] - ts[k])));
  // where the lids meet: a gentle arc from corner to corner, half of the way down to the lower
  // contour at most (on the lower contour itself the closed eye was a deep bowl). Where the lash
  // line is already lower (towards a corner) it stays where it is
  const ya = (tf[0] + bf[0]) / 2, yz = (tf[n - 1] + bf[n - 1]) / 2;
  const chord = (k) => ya + (yz - ya) * k / Math.max(1, n - 1);
  const sag = Math.min(0.5, 0.13 * n / Math.max(1, ...bf.map((v, k) => v - chord(k))));
  const meet = boxed(band.map((v, k) => Math.max(chord(k) + (bf[k] - chord(k)) * sag, ts[k] + v)), 2);
  // the lower contour as drawn
  const bs = boxed(medianed(xr.map((x, k) => (Number.isNaN(bot[x]) ? bf[k] : bot[x])), 5), 1);
  // not at the very corners (less so closed: nothing of the eye must be left)
  const ends = (k, w) => { const e = Math.min(1, Math.min(k, n - 1 - k) / w); return e * e * (3 - 2 * e); };
  // what goes down with the lash line starts above it: its soft fringe and the lash tips
  const head = xr.map((_, k) => {
    let v = ts[k];
    for (let d = -2; d <= 2; d++) { const h = hi[xr[Math.min(n - 1, Math.max(0, k + d))]]; if (h < v) v = h; }
    return v - 4;
  });
  // a column of the texture, between two rows
  const at = (x, y, c) => { const yf = Math.min(H - 2, Math.max(0, Math.floor(y))), f = Math.min(1, Math.max(0, y - yf)); return a[(yf * W + x) * 3 + c] * (1 - f) + a[((yf + 1) * W + x) * 3 + c] * f; };
  // px: skin stretched over the upper lid, soft fringe under the eye, how far under the eye the
  // skin of the risen lower lid reaches (over the faint outside of the lower contour and the
  // small marks under the eye, which stayed behind as a ghost of the open eye)
  const SKIN = 6, FRINGE = 4, UNDER = 10;
  // the fold left where the lash line was: one smooth curve (the lash line itself is angular)
  const ks = xr.map((_, k) => k), foldY = polyfitEval(ks, ts, 2, ks);
  // towards the inner corner the closed lash line thins to a point (left whole, it ended on a
  // blunt cut with stray lash pixels beside it)
  const thinned = (k) => { const q = Math.min(1, (outerRight ? k : n - 1 - k) / 8); return 0.15 + 0.85 * q * q * (3 - 2 * q); };
  const layers = [];
  for (const t of CLOSURES) {
    const alpha = new Float32Array(NP), rgb = new Float32Array(NP * 3), sil = new Uint8ClampedArray(NP * 4);
    // the lower lid comes up to meet it (on Kaz the lash line has little way to go: most of the
    // eye hangs under it): skin over the bottom of the eye, fading out all around (a hard edge,
    // or a narrow one, read as a pale outline). Nearly shut, it closes on the lash line: a
    // sliver of iris showed between the two
    const low = new Uint8Array(NP), up = t ** 1.3, near = t >= 0.85, cut = new Float64Array(n);
    xr.forEach((x, k) => {
      const e = ends(k, 5), lo = bs[k] + FRINGE, full = Math.max(0, meet[k] - (ts[k] + band[k])) * e;
      const yb = ts[k] + band[k] + full * t;
      let y0 = lo - Math.max(0, lo - (ts[k] + band[k] + full)) * up * e;
      if (near) { cut[k] = band[k] * (1 - thinned(k)); y0 = Math.min(y0, yb) - cut[k]; }
      const y1 = lo + UNDER * up * e;
      if (y1 - y0 >= 0.5) for (let y = Math.max(0, Math.round(y0)); y < Math.min(H, y1); y++) low[y * W + x] = 1;
    });
    if (near) { // and past the inner corner, over its soft end
      const k = outerRight ? 0 : n - 1, s = outerRight ? -1 : 1;
      for (let j = 1; j <= 5; j++) {
        const x = xr[k] + s * j;
        if (x >= 0 && x < W) for (let y = Math.max(0, Math.round(ts[k] + band[k] * 0.15)); y < Math.min(H, bs[k] + FRINGE + UNDER); y++) low[y * W + x] = 1;
      }
    }
    const wide = dilate(low, 5, 1), soft = gauss(Float32Array.from(wide), 1, 2.0);
    for (let i = 0; i < NP; i++) if (soft[i] > 0.02) {
      alpha[i] = 1; sil[i * 4 + 3] = wide[i] * 255;
      for (let c = 0; c < 3; c++) rgb[i * 3 + c] = fill[i * 3 + c] * soft[i] + a[i * 3 + c] * (1 - soft[i]);
    }
    xr.forEach((x, k) => {
      const d = Math.max(0, meet[k] - (ts[k] + band[k])) * t * ends(k, 5), yb = ts[k] + band[k] + d; // lash line: down by d, to yb
      const y0 = head[k], set = (y, v) => { const i = y * W + x; alpha[i] = 1; sil[i * 4 + 3] = 255; for (let c = 0; c < 3; c++) rgb[i * 3 + c] = v(c); };
      if (d < 0.05) return; // the corners stay as they are
      // a thin line in the lash colour, faint, fading out towards both ends
      const fold = 0.2 * Math.min(1, d / (band[k] + 1)) * Math.max(0, Math.sin(Math.PI * k / Math.max(1, n - 1))) ** 2;
      const ye = yb - cut[k]; // the lower edge of the lash line
      for (let y = Math.max(0, Math.floor(y0 - SKIN)); y < Math.min(H, yb + 3); y++) {
        const i = y * W + x, under = (c) => (alpha[i] ? rgb[i * 3 + c] : a[i * 3 + c]);
        if (y < y0 + d) { // the upper lid: the skin above the eye stretched down (its own shading, no seam)
          const w = fold * Math.max(0, 1 - Math.abs(y + 0.5 - foldY[k]) / 1.1);
          set(y, (c) => at(x, y0 - SKIN + (y - (y0 - SKIN)) * SKIN / (SKIN + d), c) * (1 - w) + col[c] * w);
          if (y < y0) sil[i * 4 + 3] = 0;
        } else if (y < ye) { // the lash line, brought down; its lower edge antialiased over what is under it
          const al = Math.min(1, ye - y), u = [under(0), under(1), under(2)];
          set(y, (c) => at(x, y - d, c) * al + u[c] * (1 - al));
        } else if (!near && y >= yb) { // its shadow on the eye, not on the skin of the lower lid. Not in the silhouette: the drawn iris (iris styles) goes on under it
          const f = 0.84 + 0.16 * (y - yb) / 3, g = f + (1 - f) * soft[i], u = [under(0), under(1), under(2)];
          alpha[i] = 1;
          for (let c = 0; c < 3; c++) rgb[i * 3 + c] = u[c] * g;
        }
      }
    });
    // sil: the lids' silhouette (lids and lash line, not the soft shadow under them): the viewer
    // cuts the iris mask by it
    const out = new Uint8ClampedArray(NP * 4);
    for (let i = 0; i < NP; i++) {
      for (let c = 0; c < 3; c++) out[i * 4 + c] = rgb[i * 3 + c];
      out[i * 4 + 3] = Math.round(alpha[i] * 255);
    }
    layers.push([out, sil]);
  }
  return layers;
}

function mouthLayers(a, fill, m, mirrored, sober) {
  const ys = [], xs = [];
  for (let i = 0; i < NP; i++) if (m[i]) { ys.push((i / W) | 0); xs.push(i % W); }
  const cy = percentile(ys, 50), xmin = Math.min(...xs), xmax = Math.max(...xs);
  let cx, half;
  if (mirrored) { cx = 0; half = xmax; } else { cx = (xmin + xmax) / 2; half = (xmax - xmin) / 2; }
  half = Math.min(Math.max(half, 0.04 * W), 0.07 * W);
  const line = lashColour(a, m);
  const thick = Math.max(1.6, ys.length / Math.max(1, xmax - xmin + 1) - 2);
  const region = dilate(m, 5, 7);
  const inside = sober ? [92, 38, 38].map((v, c) => v * 0.85 + line[c] * 0.15) : [182, 70, 86].map((v, c) => v * 0.8 + line[c] * 0.2);
  const tongue = [244, 158, 160], teeth = [232, 224, 212];
  const feather = gauss(Float32Array.from(region), 1, 2.0);
  const layers = [];
  for (const o of OPENINGS) {
    // sober: wider and flatter, with a straighter upper lip
    const hw = half * (sober ? 0.3 + 0.08 * o : 0.27 + 0.11 * o) * S;
    const depth = hw * (sober ? 0.35 + 0.5 * o : 0.7 + 0.75 * o), top = cy * S - 0.2 * depth;
    const arc = sober ? 0.04 : 0.1, pw = sober ? 0.7 : 0.85;
    const c = [cx * S + S / 2, top], n = 40, upper = [], lower = [];
    for (let i = 0; i <= n; i++) upper.push([c[0] - hw + 2 * hw * i / n, top - arc * depth * (1 - (2 * i / n - 1) ** 2)]);
    for (let i = 0; i <= n; i++) lower.push([c[0] + hw * Math.cos(Math.PI * i / n), top + depth * Math.sin(Math.PI * i / n) ** pw]);
    const poly = new Path2D();
    [...upper, ...lower].forEach(([x, y], k) => (k ? poly.lineTo(x, y) : poly.moveTo(x, y)));
    poly.closePath();
    const ctx = canvas4();
    ctx.fillStyle = css(inside); ctx.fill(poly);
    if (sober && o >= 0.6) { // a strip of upper teeth, inside the mouth
      ctx.save(); ctx.clip(poly);
      ctx.fillStyle = css(teeth);
      ctx.fillRect(c[0] - hw, top - depth, 2 * hw, depth * (1.35 + 0.1 * o));
      ctx.restore();
    } else if (!sober && o >= 0.6) { // tongue in the lower part, inside the mouth
      ctx.save(); ctx.clip(poly);
      ctx.fillStyle = css(tongue);
      ctx.beginPath(); ctx.ellipse(c[0], top + depth * 0.95, hw * 0.7, depth * 0.5, 0, Math.PI, 2 * Math.PI); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
    ctx.strokeStyle = css(line); ctx.lineWidth = Math.max(1, Math.round((sober ? Math.min(thick * 0.65, 2.5) : thick * 0.55) * S)); ctx.lineCap = ctx.lineJoin = 'round';
    ctx.beginPath(); upper.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke();
    layers.push(compose(fill, feather, shrink4()));
  }
  return [layers, [cx / W, cy / H, 2 * half / W]];
}

// an overlay brought down to the game texture's own resolution and back up (premultiplied).
// For the mouths only: the lids stay at the frames' size, their edge cuts the drawn iris (iris
// styles) and a lid softened over a game texel let the iris show through its lash line
function native(lay, n) {
  if (n >= SIZE) return lay;
  const pm = new Float32Array(NP * 4);
  for (let i = 0; i < NP; i++) {
    const al = lay[i * 4 + 3] / 255;
    for (let c = 0; c < 3; c++) pm[i * 4 + c] = lay[i * 4 + c] / 255 * al;
    pm[i * 4 + 3] = al;
  }
  const back = resizeLinear(resizeArea(pm, SIZE, 4, n), n, 4, SIZE), out = new Uint8ClampedArray(NP * 4);
  for (let i = 0; i < NP; i++) {
    const al = Math.min(1, Math.max(0, back[i * 4 + 3]));
    for (let c = 0; c < 3; c++) out[i * 4 + c] = al > 1e-3 ? Math.trunc(Math.min(1, Math.max(0, back[i * 4 + c] / al)) * 255) : 0;
    out[i * 4 + 3] = Math.trunc(al * 255);
  }
  return out;
}

// eyes: the iris ellipses (u, v, rx, ry) of the character, from irises.js
async function build(folder, bytes, eyes) {
  if (!eyes?.length) return null;
  const bmp = await createImageBitmap(new Blob([bytes]), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const res = bmp.width;
  const cv = new OffscreenCanvas(W, H), cx = cv.getContext('2d', { willReadFrequently: true });
  cx.imageSmoothingQuality = 'high';
  cx.drawImage(bmp, 0, 0, W, H);
  bmp.close();
  const base = cx.getImageData(0, 0, W, H).data, a = new Float32Array(NP * 3);
  for (let i = 0; i < NP; i++) for (let c = 0; c < 3; c++) a[i * 3 + c] = base[i * 4 + c];
  const skin = localSkin(a);
  const mirrored = eyes.length === 1;
  const cu = mirrored ? 0 : eyes.reduce((s, e) => s + e[0], 0) / eyes.length;
  const marks = new Uint8Array(NP), masks = [];
  for (const [u, v, rx, ry] of eyes) {
    const [m, extra] = eyeMask(a, skin, u, v, rx, ry);
    masks.push([m, extra, u, rx]);
    for (let i = 0; i < NP; i++) marks[i] |= m[i] | extra[i];
  }
  const at = MOUTH_AT[folder], mouthMirrored = mirrored && !at;
  const mm = mouthMask(a, skin, at ? at[0] : cu, eyes.reduce((s, e) => s + e[1], 0) / eyes.length, mouthMirrored, at ? at[1] : MOUTH_V[folder]);
  // wide around the eyes: the lids' skin fades out well past them (eyelidLayers)
  const hole = dilate(marks, 17, 17);
  if (mm) { const mh = dilate(mm, 7, 7); for (let i = 0; i < NP; i++) hole[i] |= mh[i]; }
  const dark = new Uint8Array(NP);
  for (let i = 0; i < NP; i++) dark[i] = isMark(a, skin, i) ? 1 : 0;
  // and the small marks under an eye whose lower lid comes up over them (eyelidSlide): only
  // them, the shading of the cheek around them is kept
  if (OWN_LASH.has(folder)) {
    const under = new Uint8Array(NP);
    for (const [m] of masks) {
      let x0 = W, x1 = -1, y1 = -1;
      for (let i = 0; i < NP; i++) if (m[i]) { const x = i % W, y = (i / W) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y > y1) y1 = y; }
      for (let y = Math.max(0, y1 - 12); y <= Math.min(H - 1, y1 + 16); y++) for (let x = Math.max(0, x0 - 4); x <= Math.min(W - 1, x1 + 4); x++) under[y * W + x] = dark[y * W + x];
    }
    const uh = dilate(under, 7, 7);
    for (let i = 0; i < NP; i++) hole[i] |= uh[i];
  }
  let fill = fillHoles(a, hole, dilate(dark, 5, 5));
  const soft = gauss(fill, 3, 2.0);
  fill = fill.map((v, k) => (hole[(k / 3) | 0] ? soft[k] : v));
  let eyeLayers = null;
  for (const [m, extra, u, rx] of masks) {
    const ls = OWN_LASH.has(folder) ? eyelidSlide(a, fill, m, extra, u * W, rx * W, mirrored ? true : u > cu) : eyelidLayers(a, fill, m, extra, mirrored ? true : u > cu);
    eyeLayers = eyeLayers ? eyeLayers.map(([l1, s1], k) => {
      const [l2, s2] = ls[k];
      for (let i = 0; i < NP; i++) {
        if (l2[i * 4 + 3] > l1[i * 4 + 3]) for (let c = 0; c < 4; c++) l1[i * 4 + c] = l2[i * 4 + c];
        s1[i * 4 + 3] = Math.max(s1[i * 4 + 3], s2[i * 4 + 3]);
      }
      return [l1, s1];
    }) : ls;
  }
  const [mouths, mouth] = mm ? mouthLayers(a, fill, mm, mirrored, SOBER.has(folder)) : [[], null];
  return {
    info: { size: SIZE, eyes: eyeLayers.length, mouths: mouths.length, mouth, mirrored },
    base, eyes: eyeLayers.map((l) => l[0]), lids: eyeLayers.map((l) => l[1]), mouths: mouths.map((l) => native(l, res)),
  };
}

onmessage = async (e) => {
  const { id, folder, bytes, eyes } = e.data;
  try {
    const r = await build(folder, bytes, eyes);
    if (!r) { postMessage({ id, result: null }); return; }
    const all = [r.base, ...r.eyes, ...r.lids, ...r.mouths];
    postMessage({ id, result: r }, all.map((x) => x.buffer));
  } catch (err) {
    postMessage({ id, error: String(err && err.stack || err) });
  }
};
