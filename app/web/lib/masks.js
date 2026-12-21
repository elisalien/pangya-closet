// Iris and fingernail masks (ports of tools/eye_masks.py and tools/nail_masks.py), plus a TGA decoder.
// Images are { w, h, data: RGBA Uint8ClampedArray }. Masks come back as Uint8Array (one byte per pixel).
(function (PG) {
  'use strict';

  // Iris outlines in UV space, the same as tools/eye_masks.py (EYES). One entry = mirrored UVs.
  // [u, v, r]: a circle; [u, v, r, 'solid'] / [u, v, r, 'sat']: see eye_masks.py;
  // [u, v, rx, ry, 'ellipse']: the measured iris outline, everything inside but the white is iris.
  const EYES = {
    male: [[0.145, 0.238, 0.05, 0.05, 'ellipse']],
    female: [[0.15, 0.246, 0.058, 0.055, 'ellipse']],
    a_azer: [], // eyes drawn closed: nothing to recolor
    c_cesillia: [[0.372, 0.508, 0.056, 0.064, 'ellipse']],
    d_max: [[0.257, 0.333, 0.026, 0.017, 'ellipse']],
    e_kooh: [[0.348, 0.411, 0.063, 0.063, 'ellipse'], [0.662, 0.413, 0.063, 0.064, 'ellipse']],
    g_arin: [[0.362, 0.312, 0.048, 0.06, 'ellipse'], [0.652, 0.312, 0.048, 0.06, 'ellipse']],
    h_kaz: [[0.355, 0.43, 0.043, 0.034, 'ellipse'], [0.64, 0.43, 0.043, 0.034, 'ellipse']],
    i_lucia: [[0.318, 0.368, 0.05, 0.053, 'ellipse'], [0.672, 0.368, 0.05, 0.053, 'ellipse']],
    j_nell: [[0.35, 0.305, 0.05, 0.05, 'ellipse'], [0.655, 0.303, 0.05, 0.05, 'ellipse']],
    k_spika: [[0.30, 0.35, 0.068, 'solid'], [0.695, 0.35, 0.068, 'solid'], [0.295, 0.355, 0.105, 'sat'], [0.70, 0.355, 0.105, 'sat']],
    mm_nuri: [[0.305, 0.447, 0.063, 0.077, 'ellipse'], [0.688, 0.447, 0.063, 0.077, 'ellipse']],
    ff_hana: [[0.318, 0.337, 0.063, 0.072, 'ellipse'], [0.686, 0.337, 0.063, 0.072, 'ellipse']],
    cc_cesillia: [[0.315, 0.352, 0.064, 0.056, 'ellipse'], [0.682, 0.352, 0.064, 0.056, 'ellipse']],
  };
  // Iris ellipses of the drawn iris styles (u, v, rx, ry), the same as viewer/irises.js (EYES):
  // they bound the eye opening of the blue channel (tools/iris_fill.py).
  const STYLE_EYES = {
    male: [[0.143, 0.238, 0.05, 0.05]],
    a_azer: [[0.21, 0.315, 0.0625, 0.014]],
    female: [[0.143, 0.244, 0.06, 0.054]],
    c_cesillia: [[0.372, 0.508, 0.056, 0.064]],
    d_max: [[0.262, 0.341, 0.027, 0.024]],
    e_kooh: [[0.344, 0.411, 0.063, 0.063], [0.662, 0.413, 0.063, 0.064]],
    g_arin: [[0.362, 0.312, 0.048, 0.06], [0.648, 0.312, 0.048, 0.06]],
    h_kaz: [[0.349, 0.43, 0.043, 0.034], [0.637, 0.43, 0.043, 0.034]],
    i_lucia: [[0.313, 0.368, 0.05, 0.053], [0.668, 0.368, 0.05, 0.053]],
    j_nell: [[0.35, 0.305, 0.05, 0.05], [0.655, 0.303, 0.05, 0.05]],
    k_spika: [[0.318, 0.35, 0.068, 0.068], [0.679, 0.35, 0.068, 0.068]],
    mm_nuri: [[0.305, 0.447, 0.063, 0.077], [0.688, 0.447, 0.063, 0.077]],
    ff_hana: [[0.318, 0.337, 0.063, 0.072], [0.686, 0.337, 0.063, 0.072]],
    cc_cesillia: [[0.315, 0.352, 0.064, 0.056], [0.682, 0.352, 0.064, 0.056]],
  };

  const clip01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

  // PIL RGB -> HSV hue byte (0..255) for one pixel
  function hueByte(r, g, b) {
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    if (mx === mn) return 0;
    const d = mx - mn, rc = (mx - r) / d, gc = (mx - g) / d, bc = (mx - b) / d;
    let h = r === mx ? bc - gc : g === mx ? 2 + rc - bc : 4 + gc - rc;
    h = ((h / 6) % 1 + 1) % 1;
    return Math.floor(h * 255);
  }

  // per-pixel channels as float arrays
  function channels(img) {
    const n = img.w * img.h, R = new Float32Array(n), G = new Float32Array(n), B = new Float32Array(n);
    const lum = new Float32Array(n), sat = new Float32Array(n), hue = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const r = img.data[i * 4], g = img.data[i * 4 + 1], b = img.data[i * 4 + 2];
      R[i] = r; G[i] = g; B[i] = b;
      lum[i] = r * 0.299 + g * 0.587 + b * 0.114;
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      sat[i] = (mx - mn) / Math.max(mx, 1);
      hue[i] = hueByte(r, g, b) * (360 / 255);
    }
    return { R, G, B, lum, sat, hue, n };
  }

  // numpy.median of integer channel values (optionally only where sel)
  function median(arr, sel) {
    const hist = new Uint32Array(256);
    let n = 0;
    for (let i = 0; i < arr.length; i++) if (!sel || sel[i]) { hist[arr[i]]++; n++; }
    const pick = (k) => { let c = 0; for (let v = 0; v < 256; v++) { c += hist[v]; if (c > k) return v; } return 255; };
    return n % 2 ? pick((n - 1) / 2) : (pick(n / 2 - 1) + pick(n / 2)) / 2;
  }

  // rank filters with edge replication, like PIL (ImageFilter.Min/Max/MedianFilter)
  function rank(m, w, h, size, mode) {
    const r = size >> 1, out = new Uint8Array(w * h), win = new Uint8Array(size * size);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let k = 0;
      for (let dy = -r; dy <= r; dy++) {
        const yy = Math.min(h - 1, Math.max(0, y + dy));
        for (let dx = -r; dx <= r; dx++) win[k++] = m[yy * w + Math.min(w - 1, Math.max(0, x + dx))];
      }
      let v;
      if (mode === 'min') { v = 255; for (let i = 0; i < k; i++) if (win[i] < v) v = win[i]; }
      else if (mode === 'max') { v = 0; for (let i = 0; i < k; i++) if (win[i] > v) v = win[i]; }
      else { win.sort(); v = win[k >> 1]; }
      out[y * w + x] = v;
    }
    return out;
  }

  // Gaussian blur (sigma = PIL radius), separable, edge replication
  function blur(m, w, h, sigma) {
    if (sigma <= 0) return m;
    const r = Math.ceil(sigma * 3), k = new Float32Array(2 * r + 1);
    let s = 0; for (let i = -r; i <= r; i++) { k[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma)); s += k[i + r]; }
    for (let i = 0; i < k.length; i++) k[i] /= s;
    const tmp = new Float32Array(w * h), out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let v = 0; for (let i = -r; i <= r; i++) v += k[i + r] * m[y * w + Math.min(w - 1, Math.max(0, x + i))];
      tmp[y * w + x] = v;
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let v = 0; for (let i = -r; i <= r; i++) v += k[i + r] * tmp[Math.min(h - 1, Math.max(0, y + i)) * w + x];
      out[y * w + x] = Math.round(v);
    }
    return out;
  }

  // RGBA mask (Uint8ClampedArray), as tools/eye_masks.py + tools/iris_fill.py write it:
  // red = iris, green = mean luminance of the iris (the recolour's reference brightness),
  // blue = the eye opening around each style ellipse (iris + white + highlights, holes closed).
  function irisMask(img, circles, ellipses) {
    const { w, h } = img, n = w * h;
    const r = irisRed(img, circles);
    let num = 0, den = 0;
    for (let i = 0; i < n; i++) {
      const l = img.data[i * 4] * 0.299 + img.data[i * 4 + 1] * 0.587 + img.data[i * 4 + 2] * 0.114;
      num += l / 255 * r[i] / 255; den += r[i] / 255;
    }
    const g = Math.round(num / Math.max(den, 1e-3) * 255);
    const b = ellipses && ellipses.length ? eyeOpening(img, r, ellipses) : new Uint8Array(n);
    const out = new Uint8ClampedArray(n * 4);
    for (let i = 0; i < n; i++) { out[i * 4] = r[i]; out[i * 4 + 1] = g; out[i * 4 + 2] = b[i]; out[i * 4 + 3] = 255; }
    return out;
  }

  // blue channel (tools/iris_fill.py): the iris mask, the white of the eye and the game
  // highlights near each iris ellipse, holes closed, soft edge
  function eyeOpening(img, r, ellipses) {
    const { w, h } = img, n = w * h;
    const m = new Uint8Array(n);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      let zone = 0;
      for (const [u, v, rx, ry] of ellipses) {
        if (Math.hypot(((x + 0.5) / w - u) / (rx * 2.4), ((y + 0.5) / h - v) / (ry * 1.6)) < 1) { zone = 1; break; }
      }
      if (!zone) continue;
      const R = img.data[i * 4], G = img.data[i * 4 + 1], B = img.data[i * 4 + 2];
      const mx = Math.max(R, G, B), mn = Math.min(R, G, B);
      const lum = (R + G + B) / 3, sat = (mx - mn) / Math.max(mx, 1);
      const white = clip01((lum - 140) / 40) * clip01((0.22 - sat) / 0.1);
      m[i] = Math.floor(Math.max(r[i] / 255, white) * 255);
    }
    const k = Math.max(3, Math.round(7 * w / 256) | 1);
    return blur(rank(rank(m, w, h, k, 'max'), w, h, k, 'min'), w, h, 0.8 * w / 256);
  }

  function irisRed(img, circles) {
    const { w, h } = img;
    const c = channels(img), n = c.n;
    const skin = [median(c.R), median(c.G), median(c.B)];
    const sk = skin.map((v) => Math.floor(v));
    const skinHue = hueByte(sk[0], sk[1], sk[2]) * (360 / 255);
    const skinSat = (Math.max(...skin) - Math.min(...skin)) / Math.max(Math.max(...skin), 1);
    const circle = new Float32Array(n), solid = new Float32Array(n), satm = new Float32Array(n), satc = new Float32Array(n);
    let anySat = false;
    for (const e of circles) {
      const [u, v, r] = e, flag = e[e.length - 1];
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (flag === 'ellipse') {
          const de = Math.hypot(((x + 0.5) / w - u) / r, ((y + 0.5) / h - v) / e[3]);
          solid[i] = Math.max(solid[i], clip01((1.08 - de) / 0.12));
          continue;
        }
        const d = Math.sqrt(((x + 0.5) / w - u) ** 2 + ((y + 0.5) / h - v) ** 2) / r;
        if (flag === 'sat') {
          satc[i] = Math.max(satc[i], clip01((0.95 - d) / 0.12));
          const dh = Math.abs(((c.hue[i] - skinHue + 180) % 360 + 360) % 360 - 180);
          const hueOff = clip01((dh - 12) / 10);
          const val = clip01((1.1 - d) / 0.2) * clip01((c.lum[i] - 60) / 30)
            * Math.max(clip01((c.sat[i] - 0.28) / 0.14) * hueOff, clip01((c.sat[i] - 0.4) / 0.1));
          if (val > satm[i]) satm[i] = val;
          if (val > 0) anySat = true;
        } else if (flag === 'solid') solid[i] = Math.max(solid[i], clip01((1.05 - d) / 0.15));
        else circle[i] = Math.max(circle[i], clip01((1.35 - d) / 0.25));
      }
    }
    let im = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const dist = Math.hypot(c.R[i] - skin[0], c.G[i] - skin[1], c.B[i] - skin[2]);
      const notSkin = Math.max(clip01((dist - 22) / 35), clip01((c.sat[i] - skinSat - 0.08) / 0.1));
      const notWhite = 1 - clip01((c.lum[i] - 200) / 30) * clip01((0.18 - c.sat[i]) / 0.1);
      const m = Math.max(circle[i] * notSkin, solid[i]) * notWhite;
      im[i] = Math.floor(m * 255);
    }
    im = rank(im, w, h, 3, 'min');
    if (anySat) {
      let sm = new Uint8Array(n);
      for (let i = 0; i < n; i++) sm[i] = Math.floor(satm[i] * 255);
      sm = rank(rank(sm, w, h, 5, 'max'), w, h, 5, 'min');
      for (let i = 0; i < n; i++) im[i] = Math.max(im[i], Math.floor(sm[i] * satc[i] * clip01((c.lum[i] - 60) / 30)));
    }
    return blur(im, w, h, 0.7 * w / 256);
  }

  // ---------- nails ----------
  const DISTAL = /Finger\d1$/;

  // {texture name (lower): [[u0,v0,u1,v1,u2,v2], ...]} for triangles skinned to the last finger bones
  function fingertips(result) {
    const { model, joints, wts } = result;
    const mesh = model.mesh;
    if (!mesh || !mesh.npoly || !model.bones.length) return {};
    const nv = mesh.nv;
    const distalV = new Uint8Array(nv);
    for (let v = 0; v < nv; v++) {
      let best = 0; for (let k = 1; k < 4; k++) if (wts[v * 4 + k] > wts[v * 4 + best]) best = k;
      distalV[v] = DISTAL.test(model.bones[joints[v * 4 + best]].name) ? 1 : 0;
    }
    const out = {};
    for (let j = 0; j < mesh.npoly; j++) {
      const t = mesh.texmap[j];
      const tex = (t >= 0 && t < model.textures.length ? model.textures[t] : null) || 'none';
      const cs = [3 * j + 2, 3 * j + 1, 3 * j];
      let cnt = 0;
      for (const c of cs) cnt += distalV[Math.min(Math.max(mesh.cidx[c], 0), nv - 1)];
      const key = tex.toLowerCase();
      if (!out[key]) out[key] = [];
      if (cnt >= 2) out[key].push(cs.flatMap((c) => [mesh.uv[c * 2], mesh.uv[c * 2 + 1]]));
    }
    return out;
  }

  // Scanline fill of UV triangles in pixel space. Close to PIL's ImageDraw.polygon
  // (about 6 % of edge pixels differ; measured on random triangles).
  function rasterize(tris, w, h) {
    const reg = new Uint8Array(w * h);
    for (const t of tris) {
      const p = [[t[0] * w, t[1] * h], [t[2] * w, t[3] * h], [t[4] * w, t[5] * h]];
      const ys = p.map((q) => q[1]);
      const y0 = Math.max(0, Math.floor(Math.min(...ys)) - 1), y1 = Math.min(h - 1, Math.ceil(Math.max(...ys)) + 1);
      for (let y = y0; y <= y1; y++) {
        const yy = y + 0.5;
        let lo = Infinity, hi = -Infinity;
        for (let e = 0; e < 3; e++) {
          const [ax, ay] = p[e], [bx, by] = p[(e + 1) % 3];
          if (ay === by || yy < Math.min(ay, by) || yy > Math.max(ay, by)) continue;
          const x = (yy - ay) * (bx - ax) / (by - ay) + ax;
          if (x < lo) lo = x; if (x > hi) hi = x;
        }
        if (lo > hi) continue;
        const a = Math.max(0, Math.floor(lo)), b = Math.min(w - 1, Math.floor(hi));
        for (let x = a; x <= b; x++) reg[y * w + x] = 1;
      }
    }
    return reg;
  }

  // 4-connected labelling; returns [labels, sizes]
  function label(mask, w, h) {
    const lab = new Int32Array(w * h), sizes = [0], stack = [];
    for (let i = 0; i < w * h; i++) {
      if (!mask[i] || lab[i]) continue;
      const id = sizes.length; let size = 0;
      lab[i] = id; stack.push(i);
      while (stack.length) {
        const q = stack.pop(); size++;
        const x = q % w, y = (q / w) | 0;
        for (const nb of [x > 0 ? q - 1 : -1, x < w - 1 ? q + 1 : -1, y > 0 ? q - w : -1, y < h - 1 ? q + w : -1]) {
          if (nb >= 0 && mask[nb] && !lab[nb]) { lab[nb] = id; stack.push(nb); }
        }
      }
      sizes.push(size);
    }
    return [lab, sizes];
  }
  // binary dilation, cross structure (scipy default), border 0
  function dilateCross(m, w, h, it) {
    let a = m;
    for (let k = 0; k < it; k++) {
      const o = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = y * w + x;
        o[i] = a[i] || (x > 0 && a[i - 1]) || (x < w - 1 && a[i + 1]) || (y > 0 && a[i - w]) || (y < h - 1 && a[i + w]) ? 1 : 0;
      }
      a = o;
    }
    return a;
  }
  // 3x3 dilate then 3x3 erode (scipy binary_closing, border 0)
  function closing3(m, w, h) {
    const d = new Uint8Array(w * h), e = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let v = 0;
      for (let dy = -1; dy <= 1 && !v; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx >= 0 && yy >= 0 && xx < w && yy < h && m[yy * w + xx]) { v = 1; break; }
      }
      d[y * w + x] = v;
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let v = 1;
      for (let dy = -1; dy <= 1 && v; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= w || yy >= h || !d[yy * w + xx]) { v = 0; break; }
      }
      e[y * w + x] = v;
    }
    return e;
  }
  // holes of a binary mask (background not 4-connected to the border)
  function holes(m, w, h) {
    const outside = new Uint8Array(w * h), stack = [];
    const push = (i) => { if (!m[i] && !outside[i]) { outside[i] = 1; stack.push(i); } };
    for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
    for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
    while (stack.length) {
      const q = stack.pop(), x = q % w, y = (q / w) | 0;
      if (x > 0) push(q - 1); if (x < w - 1) push(q + 1); if (y > 0) push(q - w); if (y < h - 1) push(q + w);
    }
    const o = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) o[i] = !m[i] && !outside[i] ? 1 : 0;
    return o;
  }

  function nailMask(img, tris) {
    const { w, h } = img, n = w * h;
    const reg = rasterize(tris, w, h);
    let regN = 0; for (let i = 0; i < n; i++) regN += reg[i];
    if (regN < 20) return null;
    const c = channels(img);
    const skin = [median(c.R, reg), median(c.G, reg), median(c.B, reg)];
    const skinLum = skin[0] * 0.299 + skin[1] * 0.587 + skin[2] * 0.114;
    const sk = skin.map((v) => Math.floor(v));
    const skinHue = hueByte(sk[0], sk[1], sk[2]) * (360 / 255);
    const m = new Float32Array(n), line = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const diff = Math.hypot(c.R[i] - skin[0], c.G[i] - skin[1], c.B[i] - skin[2]);
      const dh = Math.abs(((c.hue[i] - skinHue + 180) % 360 + 360) % 360 - 180);
      m[i] = Math.max(clip01((c.lum[i] - skinLum - 6) / 18),
        clip01((diff - 22) / 20) * Math.max(clip01((c.lum[i] - skinLum + 12) / 10), clip01((dh - 14) / 8)));
      line[i] = diff > 18 && c.lum[i] < skinLum - 8 && reg[i] ? 1 : 0;
    }
    const closed = closing3(line, w, h);
    let inside = holes(closed, w, h);
    {
      const [lab, sizes] = label(inside, w, h);
      const lim = 30 * n / 65536;
      for (let i = 0; i < n; i++) inside[i] = lab[i] && sizes[lab[i]] <= lim ? 1 : 0;
    }
    inside = dilateCross(inside, w, h, 1);
    for (let i = 0; i < n; i++) {
      let v = Math.max(m[i], inside[i] && reg[i] ? 1 : 0);
      v *= clip01((c.lum[i] - 70) / 40);
      m[i] = v * reg[i];
    }
    {
      const big = new Uint8Array(n);
      const [lab, sizes] = label(Uint8Array.from(m, (v) => (v > 0.35 ? 1 : 0)), w, h);
      const lim = 40 * n / 65536;
      let any = false;
      for (let i = 0; i < n; i++) if (lab[i] && sizes[lab[i]] > lim) { big[i] = 1; any = true; }
      if (any) { const d = dilateCross(big, w, h, 2); for (let i = 0; i < n; i++) if (d[i]) m[i] = 0; }
    }
    let im = Uint8Array.from(m, (v) => Math.floor(v * 255));
    im = rank(rank(im, w, h, 3, 'median'), w, h, 3, 'max');
    for (let i = 0; i < n; i++) if (!reg[i]) im[i] = 0;
    return blur(im, w, h, 0.6 * w / 256);
  }

  // ---------- TGA ----------
  function decodeTga(b) {
    const idLen = b[0], cmType = b[1], type = b[2];
    const cmFirst = PG.u16(b, 3), cmLen = PG.u16(b, 5), cmBits = b[7];
    const w = PG.u16(b, 12), h = PG.u16(b, 14), bpp = b[16], desc = b[17];
    let p = 18 + idLen;
    let cmap = null;
    if (cmType === 1) { const cb = Math.ceil(cmBits / 8); cmap = b.subarray(p, p + cmLen * cb); p += cmLen * cb; }
    const base = type & 7, rle = type & 8;
    if (![1, 2, 3].includes(base)) throw new Error('TGA type ' + type);
    const px = Math.ceil(bpp / 8);
    const data = new Uint8ClampedArray(w * h * 4);
    const put = (i, s) => {
      let r, g, bl, a = 255;
      if (base === 3) { r = g = bl = b[s]; if (px === 2) a = b[s + 1]; }
      else {
        let q = s, src = b, size = px, bits = bpp;
        if (base === 1) { const idx = (px === 2 ? PG.u16(b, s) : b[s]) - cmFirst; src = cmap; size = Math.ceil(cmBits / 8); q = idx * size; bits = cmBits; }
        if (size === 2) { const v = src[q] | (src[q + 1] << 8); bl = (v & 31) << 3; g = ((v >> 5) & 31) << 3; r = ((v >> 10) & 31) << 3; a = bits === 16 && !(v & 0x8000) && (desc & 15) ? 0 : 255; }
        else { bl = src[q]; g = src[q + 1]; r = src[q + 2]; if (size === 4) a = src[q + 3]; }
      }
      data[i * 4] = r; data[i * 4 + 1] = g; data[i * 4 + 2] = bl; data[i * 4 + 3] = a;
    };
    const order = new Int32Array(w * h);
    const top = desc & 0x20, right = desc & 0x10;
    for (let k = 0; k < w * h; k++) {
      const x = k % w, y = (k / w) | 0;
      order[k] = (top ? y : h - 1 - y) * w + (right ? w - 1 - x : x);
    }
    if (!rle) for (let k = 0; k < w * h; k++) put(order[k], p + k * px);
    else {
      for (let k = 0; k < w * h;) {
        const c = b[p++], cnt = (c & 0x7F) + 1;
        if (c & 0x80) { for (let i = 0; i < cnt && k < w * h; i++) put(order[k++], p); p += px; }
        else { for (let i = 0; i < cnt && k < w * h; i++) { put(order[k++], p); p += px; } }
      }
    }
    return { w, h, data };
  }

  PG.EYES = EYES; PG.STYLE_EYES = STYLE_EYES; PG.irisMask = irisMask; PG.nailMask = nailMask; PG.fingertips = fingertips; PG.decodeTga = decodeTga;
})(globalThis.PG = globalThis.PG || {});
