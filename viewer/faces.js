// Blink and mouth frames for a face texture, drawn in the browser (a port of tools/face_frames.py).
// Runs as a worker: the viewer posts the bytes of a character's face texture, the worker answers
// with RGBA layers at SIZE x SIZE: the base (texture scaled up), eyelids at 3 closures and 3 open
// mouths, in the style of the texture (lash colour and thickness, skin taken from around the marks).
//
// Differences with the Python tool: the skin estimate is a median taken at 1/4 resolution, and the
// holes left by the marks are filled by a push-pull pyramid instead of OpenCV's Telea inpainting.
'use strict';

const SIZE = 512;
const CLOSURES = [0.45, 0.8, 1.0];
const OPENINGS = [0.35, 0.65, 1.0];
// mouth height (v) on the mirrored half faces, where the jaw shading is found first
const MOUTH_V = { male: 0.385, female: 0.385 };
// mirrored faces whose mouth line stops short of the centre seam: searched around (u, v),
// drawn on the seam like the others
const MOUTH_AT = { a_azer: [0.18, 0.555], d_max: [0.15, 0.645] };
// men: a sober mouth (wider slot, darker and less pink inside, a strip of teeth, no tongue)
const SOBER = new Set(['male', 'mm_nuri', 'a_azer', 'd_max', 'h_kaz']);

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

// fills the hole with the colours around it, smoothly (push-pull pyramid)
function fillHoles(a, hole) {
  const lv = [];
  let n = W, c = new Float32Array(NP * 3), w = new Float32Array(NP);
  for (let i = 0; i < NP; i++) if (!hole[i]) { w[i] = 1; for (let k = 0; k < 3; k++) c[i * 3 + k] = a[i * 3 + k]; }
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
function eyeMask(a, skin, u, v, rx, ry) {
  const marks = new Uint8Array(NP);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, fx = (x + 0.5) / W, fy = (y + 0.5) / H;
    if (!(Math.abs(fx - u) < 2.6 * rx && fy > v - 1.5 * ry && fy < v + 1.6 * ry)) continue;
    const r = a[i * 3], g = a[i * 3 + 1], b = a[i * 3 + 2];
    const dist = Math.hypot(r - skin[i * 3], g - skin[i * 3 + 1], b - skin[i * 3 + 2]);
    const white = lumAt(a, i) > 200 && Math.max(r, g, b) - Math.min(r, g, b) < 40;
    if (dist > 38 || white) marks[i] = 1;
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
  return m;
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

function eyelidLayers(a, fill, m, outerRight) {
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
  const hgt = xr.map((x) => bot[x] - top[x]), hmax = Math.max(...hgt);
  const core = hgt.map((v, k) => (v > 0.3 * hmax ? k : -1)).filter((k) => k >= 0);
  const c0 = core[0], c1 = core[core.length - 1];
  const layers = [];
  for (const t of CLOSURES) {
    const lid = xr.map((x, k) => top[x] + (closed[k] - top[x]) * t);
    const lidf = new Float64Array(W).fill(Infinity);
    xr.forEach((x, k) => { lidf[x] = lid[k]; });
    const alpha = new Float32Array(NP), rgb = new Float32Array(NP * 3), lidA = new Uint8Array(NP);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (!region[i]) continue;
      if (t >= 1 || y < lidf[x]) { alpha[i] = 1; lidA[i] = 1; for (let c = 0; c < 3; c++) rgb[i * 3 + c] = fill[i * 3 + c]; }
      else if (y < lidf[x] + 0.9 * lash + 2) { alpha[i] = 1; for (let c = 0; c < 3; c++) rgb[i * 3 + c] = a[i * 3 + c] * 0.82; } // lid shadow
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
    const m = eyeMask(a, skin, u, v, rx, ry);
    masks.push([m, u]);
    for (let i = 0; i < NP; i++) marks[i] |= m[i];
  }
  const at = MOUTH_AT[folder], mouthMirrored = mirrored && !at;
  const mm = mouthMask(a, skin, at ? at[0] : cu, eyes.reduce((s, e) => s + e[1], 0) / eyes.length, mouthMirrored, at ? at[1] : MOUTH_V[folder]);
  if (mm) for (let i = 0; i < NP; i++) marks[i] |= mm[i];
  const hole = dilate(marks, 7, 7);
  let fill = fillHoles(a, hole);
  const soft = gauss(fill, 3, 2.0);
  fill = fill.map((v, k) => (hole[(k / 3) | 0] ? soft[k] : v));
  let eyeLayers = null;
  for (const [m, u] of masks) {
    const ls = eyelidLayers(a, fill, m, mirrored ? true : u > cu);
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
