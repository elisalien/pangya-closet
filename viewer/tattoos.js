// Tattoos: well-known flash and anime marks, redrawn by hand at a low resolution.
//
// Every motif is painted small (a few dozen texels across) then magnified in the atlas of
// marks.js, like the game's 256 px textures. Single-colour motifs are painted in white, their
// density in the alpha: the shader gives them the chosen ink colour. Colour motifs (old school
// flash) carry their own colours. In both cases the ink takes the skin's shading and only goes
// on the skin texels (hidden by hair and clothes).
//
// Placement (marks.js placeTattoos):
//   face  { vx, y, w, rot, mirror }   in units of the iris offset, like the face marks
//   wrap  { seg, t | t0..t1 }          around a limb (cylinder): upperarm, forearm, thigh, calf
//   plane { at, t, w, dx, rot, back }  flat on a limb (seg names) or the torso (chest, belly,
//                                      back, lowback, nape) or the back of the hand
// side: limb motifs go on the character's left (L), right (R) or both (LR).

// ---------- drawing helpers ----------
const W = (a = 1) => `rgba(255,255,255,${a})`;
export function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}
// brush stroke along a polyline (points in px), width from w0 to w1 (taper), round tips
function brush(g, pts, w0, w1 = w0, col = W()) {
  const seg = [];
  let L = 0;
  for (let i = 1; i < pts.length; i++) {
    const l = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    seg.push(l); L += l;
  }
  g.fillStyle = col;
  let d = 0;
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1], [x1, y1] = pts[i], l = seg[i - 1];
    const n = Math.max(2, Math.ceil(l / 0.6));
    for (let k = 0; k <= n; k++) {
      const f = k / n, t = (d + l * f) / L;
      const r = (w0 + (w1 - w0) * t) / 2;
      g.beginPath(); g.arc(x0 + (x1 - x0) * f, y0 + (y1 - y0) * f, Math.max(r, 0.3), 0, 7); g.fill();
    }
    d += l;
  }
}
// smooth curve through points (Catmull-Rom), as a dense polyline
function smooth(pts, per = 8) {
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
    for (let k = 0; k < per; k++) {
      const t = k / per, t2 = t * t, t3 = t2 * t;
      out.push([0, 1].map((j) => 0.5 * ((2 * p1[j]) + (-p0[j] + p2[j]) * t + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t2 + (-p0[j] + 3 * p1[j] - 3 * p2[j] + p3[j]) * t3)));
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}
const scale = (pts, w, h, x = 0, y = 0) => pts.map(([a, b]) => [x + a * w, y + b * h]);
function heart(g, cx, cy, s) {
  g.beginPath();
  g.moveTo(cx, cy + s * 0.9);
  g.bezierCurveTo(cx - s * 1.3, cy + s * 0.05, cx - s * 0.95, cy - s * 0.95, cx, cy - s * 0.35);
  g.bezierCurveTo(cx + s * 0.95, cy - s * 0.95, cx + s * 1.3, cy + s * 0.05, cx, cy + s * 0.9);
  g.closePath();
}
function star(g, cx, cy, r, inner = 0.42, n = 5, a0 = -Math.PI / 2) {
  g.beginPath();
  for (let i = 0; i < n * 2; i++) {
    const a = a0 + i * Math.PI / n, rr = i % 2 ? r * inner : r;
    g.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
  }
  g.closePath();
}
// thick black outline under a colour fill: the old school flash look
function flash(g, path, fill, line = 2.2) {
  path(); g.lineJoin = 'round'; g.strokeStyle = '#141018'; g.lineWidth = line; g.stroke();
  path(); g.fillStyle = fill; g.fill();
}
// draws `fn` at x, x - w, x + w: a band that wraps around a limb has no seam
function tiled(g, w, fn) {
  for (const o of [-w, 0, w]) { g.save(); g.translate(o, 0); fn(); g.restore(); }
}

// ---------- face ----------
// 愛 (ai, love): the brush kanji of Gaara's forehead, 13 strokes in a unit square
const AI = [
  [[[0.74, 0.06], [0.52, 0.12], [0.26, 0.15]], 0.09, 0.06],
  [[[0.25, 0.21], [0.31, 0.29]], 0.07, 0.09],
  [[[0.47, 0.19], [0.5, 0.28]], 0.07, 0.09],
  [[[0.73, 0.18], [0.65, 0.29]], 0.09, 0.07],
  [[[0.13, 0.34], [0.14, 0.45]], 0.07, 0.07],
  [[[0.14, 0.35], [0.86, 0.34], [0.82, 0.45]], 0.075, 0.065],
  [[[0.25, 0.48], [0.21, 0.57]], 0.07, 0.08],
  [[[0.35, 0.45], [0.36, 0.56], [0.44, 0.62], [0.6, 0.62], [0.68, 0.55]], 0.075, 0.07],
  [[[0.48, 0.45], [0.53, 0.53]], 0.07, 0.08],
  [[[0.71, 0.46], [0.78, 0.55]], 0.07, 0.09],
  [[[0.5, 0.63], [0.37, 0.74], [0.22, 0.81]], 0.08, 0.05],
  [[[0.4, 0.7], [0.72, 0.7], [0.52, 0.84], [0.22, 0.97]], 0.075, 0.05],
  [[[0.42, 0.79], [0.62, 0.9], [0.9, 0.96]], 0.06, 0.11],
];
function drawAi(g, w, h) {
  for (const [pts, a, b] of AI) brush(g, smooth(scale(pts, w, h), 5), a * w, b * w);
}
function drawTear(g, w, h) {
  g.strokeStyle = W(); g.lineWidth = w * 0.16; g.lineJoin = 'round';
  g.beginPath();
  g.moveTo(w / 2, h * 0.1);
  g.bezierCurveTo(w * 0.62, h * 0.38, w * 0.86, h * 0.55, w * 0.78, h * 0.76);
  g.arc(w / 2, h * 0.7, w * 0.3, 0.2, Math.PI - 0.2);
  g.bezierCurveTo(w * 0.14, h * 0.55, w * 0.38, h * 0.38, w / 2, h * 0.1);
  g.stroke();
}
function drawDots(g, w, h) {
  g.fillStyle = W();
  for (const [x, y] of [[0.5, 0.25], [0.25, 0.72], [0.75, 0.72]]) { g.beginPath(); g.arc(w * x, h * y, w * 0.13, 0, 7); g.fill(); }
}
function drawStarLine(g, w, h) {
  star(g, w * 0.46, h * 0.54, w * 0.4, 0.42);
  g.strokeStyle = W(); g.lineWidth = w * 0.09; g.lineJoin = 'round'; g.stroke();
  star(g, w * 0.86, h * 0.14, w * 0.1, 0.4); g.fillStyle = W(); g.fill();
}
function drawHeartLine(g, w, h) {
  heart(g, w / 2, h * 0.52, w * 0.36);
  g.strokeStyle = W(); g.lineWidth = w * 0.11; g.lineJoin = 'round'; g.stroke();
}
// youkai crescent moon of the forehead (Sesshomaru), horns up
function drawCrescent(g, w, h) {
  g.fillStyle = W();
  g.beginPath();
  g.arc(w / 2, h * 0.42, w * 0.4, 0.1 * Math.PI, 0.9 * Math.PI);
  g.arc(w / 2, h * 0.3, w * 0.38, 0.86 * Math.PI, 0.14 * Math.PI, true);
  g.closePath(); g.fill();
}
// two tapering stripes on the cheek (the youkai marks), drawn for the viewer's right cheek
function drawStripes(g, w, h) {
  g.fillStyle = W();
  for (const y of [0.3, 0.68]) {
    g.beginPath();
    g.moveTo(w * 0.04, h * (y - 0.13)); g.lineTo(w * 0.96, h * (y - 0.02));
    g.lineTo(w * 0.96, h * (y + 0.04)); g.lineTo(w * 0.04, h * (y + 0.13));
    g.closePath(); g.fill();
  }
}
// red fang of the Inuzuka clan (Kiba): a long triangle pointing down
function drawFang(g, w, h) {
  g.fillStyle = W();
  g.beginPath();
  g.moveTo(w * 0.08, h * 0.04); g.lineTo(w * 0.92, h * 0.04);
  g.quadraticCurveTo(w * 0.62, h * 0.45, w * 0.5, h * 0.97);
  g.quadraticCurveTo(w * 0.38, h * 0.45, w * 0.08, h * 0.04);
  g.fill();
}
// the seal of strength of the forehead (Tsunade): a small rhombus
function drawRhombus(g, w, h) {
  g.fillStyle = W();
  g.beginPath(); g.moveTo(w / 2, h * 0.04); g.lineTo(w * 0.86, h / 2); g.lineTo(w / 2, h * 0.96); g.lineTo(w * 0.14, h / 2); g.closePath(); g.fill();
}
// tribal flames around the eye, from the temple (drawn for the viewer's right side)
function drawTribalEye(g, w, h) {
  g.fillStyle = W();
  const blade = (pts) => { g.beginPath(); const p = scale(pts, w, h); g.moveTo(...p[0]); for (let i = 1; i < p.length; i += 2) g.quadraticCurveTo(...p[i], ...p[i + 1]); g.closePath(); g.fill(); };
  // main arc along the side of the eye, three blades flicking up and out
  blade([[0.1, 0.92], [0.5, 0.95], [0.62, 0.6], [0.7, 0.3], [0.46, 0.06], [0.68, 0.28], [0.6, 0.62], [0.52, 0.86], [0.1, 0.92]]);
  blade([[0.52, 0.62], [0.78, 0.5], [0.96, 0.14], [0.84, 0.48], [0.6, 0.74]]);
  blade([[0.48, 0.8], [0.8, 0.82], [0.98, 0.6], [0.82, 0.92], [0.46, 0.9]]);
  blade([[0.58, 0.4], [0.72, 0.22], [0.8, 0.02], [0.76, 0.3], [0.62, 0.5]]);
}
function drawWeb(g, w, h) {
  g.strokeStyle = W(); g.lineWidth = w * 0.045; g.lineCap = 'round';
  // corner web: spokes from the top left corner, sagging threads between them
  const o = [w * 0.04, h * 0.04], n = 6;
  const ang = (i) => (i / (n - 1)) * Math.PI / 2;
  for (let i = 0; i < n; i++) { g.beginPath(); g.moveTo(...o); g.lineTo(o[0] + Math.cos(ang(i)) * w * 0.95, o[1] + Math.sin(ang(i)) * h * 0.95); g.stroke(); }
  for (const r of [0.28, 0.52, 0.76]) {
    g.beginPath();
    for (let i = 0; i < n - 1; i++) {
      const a0 = ang(i), a1 = ang(i + 1), am = (a0 + a1) / 2;
      const p0 = [o[0] + Math.cos(a0) * w * r, o[1] + Math.sin(a0) * h * r], p1 = [o[0] + Math.cos(a1) * w * r, o[1] + Math.sin(a1) * h * r];
      if (!i) g.moveTo(...p0);
      g.quadraticCurveTo(o[0] + Math.cos(am) * w * r * 0.82, o[1] + Math.sin(am) * h * r * 0.82, ...p1);
    }
    g.stroke();
  }
}

// ---------- bands (wrap around a limb: seamless left to right) ----------
function drawTribalBand(g, w, h, rep = 4) {
  const p = w / rep;
  g.fillStyle = W();
  // central spine, then hooked blades alternating up and down
  g.fillRect(0, h * 0.44, w, h * 0.12);
  for (let i = 0; i < rep; i++) tiled(g, w, () => {
    const x = i * p;
    for (const s of [1, -1]) {
      const cx = x + (s > 0 ? 0 : p / 2), y0 = h / 2;
      g.beginPath();
      g.moveTo(cx - p * 0.1, y0);
      g.bezierCurveTo(cx + p * 0.05, y0 - s * h * 0.12, cx + p * 0.3, y0 - s * h * 0.48, cx + p * 0.08, y0 - s * h * 0.47);
      g.bezierCurveTo(cx + p * 0.28, y0 - s * h * 0.32, cx + p * 0.3, y0 - s * h * 0.1, cx + p * 0.5, y0);
      g.closePath(); g.fill();
      // little thorn behind each blade
      g.beginPath();
      g.moveTo(cx + p * 0.3, y0);
      g.quadraticCurveTo(cx + p * 0.4, y0 - s * h * 0.16, cx + p * 0.48, y0 - s * h * 0.3);
      g.quadraticCurveTo(cx + p * 0.45, y0 - s * h * 0.1, cx + p * 0.62, y0);
      g.fill();
    }
  });
}
function drawBarbed(g, w, h) {
  const rep = 8, p = w / rep;
  g.strokeStyle = W(); g.lineCap = 'round'; g.lineWidth = h * 0.11;
  // two strands twisted around each other
  for (const ph of [0, Math.PI]) {
    g.beginPath();
    for (let x = -2; x <= w + 2; x += 1) {
      const y = h / 2 + Math.sin((x / p) * Math.PI * 2 + ph) * h * 0.14;
      x < -1 ? g.moveTo(x, y) : g.lineTo(x, y);
    }
    g.stroke();
  }
  // a barb (two crossed spikes) at every other crossing
  g.lineWidth = h * 0.08;
  for (let i = 0; i < rep; i++) tiled(g, w, () => {
    const x = (i + 0.25) * p, y = h / 2;
    for (const [dx, dy] of [[0.28, 0.42], [-0.28, 0.42]]) {
      g.beginPath(); g.moveTo(x - dx * h, y - dy * h); g.lineTo(x + dx * h, y + dy * h); g.stroke();
    }
  });
}
// Celtic knot band: two ribbons, over and under in turn, between two border lines
function drawCeltic(g, w, h) {
  const rep = 5, p = w / rep, rw = h * 0.22, ln = h * 0.065;
  const y = (x, ph) => h / 2 + Math.sin((x / p) * Math.PI * 2 + ph) * h * 0.2;
  const ribbon = (x0, x1, ph, clear) => {
    const path = () => { g.beginPath(); for (let x = x0; x <= x1; x += 0.5) (x === x0 ? g.moveTo(x, y(x, ph)) : g.lineTo(x, y(x, ph))); };
    g.lineCap = 'butt';
    if (clear) { g.globalCompositeOperation = 'destination-out'; path(); g.lineWidth = rw + ln * 2.6; g.strokeStyle = '#000'; g.stroke(); }
    g.globalCompositeOperation = 'source-over'; path(); g.lineWidth = rw; g.strokeStyle = W(); g.stroke();
    g.globalCompositeOperation = 'destination-out'; path(); g.lineWidth = rw - ln * 2; g.strokeStyle = '#000'; g.stroke();
    g.globalCompositeOperation = 'source-over';
  };
  ribbon(-p, w + p, 0); ribbon(-p, w + p, Math.PI);
  // crossings every half period: the ribbon on top alternates
  for (let i = -1; i <= rep * 2 + 1; i++) {
    const xc = i * p / 2;
    ribbon(xc - p * 0.12, xc + p * 0.12, i % 2 ? 0 : Math.PI, true);
  }
  g.fillStyle = W();
  g.fillRect(0, h * 0.04, w, ln * 1.3); g.fillRect(0, h * 0.96 - ln * 1.3, w, ln * 1.3);
}
// lace garter: scalloped edges, rows of eyelets, a bow at the front (centre of the stamp)
function drawGarter(g, w, h) {
  const rep = 16, p = w / rep;
  g.fillStyle = W(0.85);
  g.fillRect(0, h * 0.32, w, h * 0.36);
  for (let i = 0; i <= rep; i++) for (const [y, s] of [[0.32, -1], [0.68, 1]]) {
    g.beginPath(); g.arc(i * p + p / 2, h * y, p * 0.5, s < 0 ? Math.PI : 0, s < 0 ? 0 : Math.PI); g.fill();
  }
  g.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < rep; i++) {
    for (const y of [0.5]) { g.beginPath(); g.arc(i * p + p / 2, h * y, p * 0.2, 0, 7); g.fill(); }
    for (const y of [0.24, 0.76]) { g.beginPath(); g.arc(i * p + p / 2, h * y, p * 0.12, 0, 7); g.fill(); }
  }
  g.globalCompositeOperation = 'source-over';
  // bow
  const cx = w / 2, cy = h / 2;
  g.fillStyle = W();
  for (const s of [-1, 1]) {
    g.beginPath(); g.moveTo(cx, cy); g.quadraticCurveTo(cx + s * h * 0.55, cy - h * 0.5, cx + s * h * 0.5, cy + h * 0.05); g.closePath(); g.fill();
    g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + s * h * 0.28, cy + h * 0.48); g.lineTo(cx + s * h * 0.12, cy + h * 0.46); g.closePath(); g.fill();
  }
  g.beginPath(); g.arc(cx, cy, h * 0.1, 0, 7); g.fill();
}
// Japanese sleeve: seigaiha waves (rows of concentric scales) under a band of wind bars
function drawSeigaiha(g, w, h, top = true) {
  const r = w / 8;
  g.lineWidth = r * 0.16;
  const y0 = top ? h * 0.22 : 0;
  for (let row = 0, y = h + r * 0.2; y > y0 - r * 0.2; row++, y -= r * 0.5) {
    for (let i = -1; i <= 8; i++) {
      const cx = i * r + (row % 2 ? r / 2 : 0);
      // scale: filled with the skin (clears what is under it), then the rings
      g.globalCompositeOperation = 'destination-out';
      g.beginPath(); g.arc(cx, y, r * 0.5, Math.PI, 0); g.fill();
      g.globalCompositeOperation = 'source-over';
      for (const [k, a] of [[0.5, 1], [0.35, 0.9], [0.2, 0.85]]) {
        g.strokeStyle = W(a); g.beginPath(); g.arc(cx, y, r * k, Math.PI, 0); g.stroke();
      }
      g.fillStyle = W(0.9); g.beginPath(); g.arc(cx, y, r * 0.07, Math.PI, 0); g.fill();
    }
  }
  if (!top) return;
  // wind bars: solid band with swirls cut in
  g.fillStyle = W();
  g.fillRect(0, 0, w, h * 0.2);
  g.globalCompositeOperation = 'destination-out';
  g.lineWidth = h * 0.03; g.strokeStyle = '#000'; g.lineCap = 'round';
  for (let i = 0; i < 4; i++) {
    const cx = (i + 0.5) * w / 4;
    g.beginPath();
    for (let a = 0; a < Math.PI * 3.2; a += 0.15) {
      const rr = h * 0.075 * (1 - a / (Math.PI * 3.6));
      g.lineTo(cx + Math.cos(a) * rr * 1.6, h * 0.1 + Math.sin(a) * rr);
    }
    g.stroke();
    g.beginPath(); g.moveTo(cx + h * 0.14, h * 0.1); g.lineTo(cx + w / 8 + h * 0.06, h * 0.1); g.stroke();
  }
  g.globalCompositeOperation = 'source-over';
}

// ---------- flash (colour, black outline) ----------
function drawRose(g, w, h) {
  // leaves first
  for (const [x, y, a] of [[0.2, 0.78, 2.5], [0.82, 0.74, 0.6]]) {
    g.save(); g.translate(w * x, h * y); g.rotate(a);
    flash(g, () => { g.beginPath(); g.moveTo(-w * 0.2, 0); g.quadraticCurveTo(0, -h * 0.13, w * 0.2, 0); g.quadraticCurveTo(0, h * 0.13, -w * 0.2, 0); g.closePath(); }, '#3f9a45');
    g.strokeStyle = '#141018'; g.lineWidth = 1.2; g.beginPath(); g.moveTo(-w * 0.16, 0); g.lineTo(w * 0.16, 0); g.stroke();
    g.fillStyle = 'rgba(255,255,255,.35)'; g.beginPath(); g.ellipse(-w * 0.04, -h * 0.04, w * 0.07, h * 0.02, 0, 0, 7); g.fill();
    g.restore();
  }
  // bloom: outer cup, then petals as dark curls on red
  const cx = w / 2, cy = h * 0.46, R = w * 0.33;
  flash(g, () => { g.beginPath(); g.ellipse(cx, cy, R, R * 0.92, 0, 0, 7); }, '#d6202e');
  g.save();
  g.beginPath(); g.ellipse(cx, cy, R, R * 0.92, 0, 0, 7); g.clip();
  g.fillStyle = '#9e1020';
  g.beginPath(); g.ellipse(cx, cy + R * 0.55, R, R * 0.45, 0, 0, 7); g.fill();
  g.restore();
  g.strokeStyle = '#141018'; g.lineWidth = 1.6; g.lineCap = 'round';
  for (const [a0, a1, r] of [[3.4, 6.0, 0.24], [0.2, 2.6, 0.42], [3.0, 5.0, 0.62], [5.4, 7.6, 0.75], [1.0, 3.2, 0.86]]) {
    g.beginPath(); g.arc(cx, cy - R * 0.05, R * r, a0, a1); g.stroke();
  }
  g.fillStyle = '#ffd9dc';
  g.beginPath(); g.ellipse(cx - R * 0.35, cy - R * 0.45, R * 0.16, R * 0.07, -0.5, 0, 7); g.fill();
}
function drawSwallow(g, w, h) {
  // flying to the viewer's right, wings up
  const P = (pts) => () => { const p = scale(pts, w, h); g.beginPath(); g.moveTo(...p[0]); for (let i = 1; i < p.length; i += 2) g.quadraticCurveTo(...p[i], ...p[i + 1]); g.closePath(); };
  flash(g, P([[0.06, 0.62], [0.02, 0.92], [0.28, 0.66], [0.1, 0.98], [0.36, 0.7], [0.3, 0.62], [0.06, 0.62]]), '#1f3f8c'); // forked tail
  flash(g, P([[0.36, 0.52], [0.3, 0.12], [0.62, 0.02], [0.5, 0.28], [0.6, 0.46], [0.48, 0.52], [0.36, 0.52]]), '#244aa0'); // far wing
  flash(g, P([[0.26, 0.62], [0.5, 0.36], [0.8, 0.4], [0.96, 0.44], [0.86, 0.56], [0.6, 0.78], [0.26, 0.62]]), '#2b56b4'); // body
  flash(g, P([[0.46, 0.62], [0.66, 0.74], [0.84, 0.56], [0.7, 0.58], [0.46, 0.62]]), '#e23a35'); // breast
  flash(g, P([[0.4, 0.56], [0.12, 0.3], [0.04, 0.04], [0.36, 0.2], [0.58, 0.5], [0.5, 0.56], [0.4, 0.56]]), '#2f5fc4'); // near wing
  g.fillStyle = '#141018'; g.beginPath(); g.arc(w * 0.82, h * 0.45, w * 0.025, 0, 7); g.fill();
  g.fillStyle = 'rgba(255,255,255,.45)'; g.beginPath(); g.ellipse(w * 0.62, h * 0.47, w * 0.08, h * 0.03, -0.3, 0, 7); g.fill();
}
function drawHeartMom(g, w, h) {
  flash(g, () => heart(g, w / 2, h * 0.44, w * 0.36), '#d81f2f', 2.4);
  g.fillStyle = 'rgba(255,255,255,.5)'; g.beginPath(); g.ellipse(w * 0.34, h * 0.28, w * 0.08, h * 0.04, -0.6, 0, 7); g.fill();
  // banner across the heart
  const by = h * 0.5, bh = h * 0.2;
  for (const s of [-1, 1]) {
    flash(g, () => { g.beginPath(); const x = w / 2 + s * w * 0.4; g.moveTo(x, by - bh * 0.3); g.lineTo(x + s * w * 0.09, by - bh * 0.3); g.lineTo(x + s * w * 0.05, by + bh * 0.1); g.lineTo(x + s * w * 0.09, by + bh * 0.55); g.lineTo(x, by + bh * 0.55); g.closePath(); }, '#e8d9a8', 1.6);
  }
  flash(g, () => { g.beginPath(); g.rect(w * 0.12, by - bh / 2, w * 0.76, bh); }, '#fbf0cc', 1.8);
  g.fillStyle = '#141018';
  g.font = `bold ${Math.round(bh * 0.82)}px Georgia, "Times New Roman", serif`;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('MOM', w / 2, by + bh * 0.04);
}
function drawAnchor(g, w, h) {
  g.strokeStyle = W(); g.fillStyle = W(); g.lineCap = 'round'; g.lineWidth = w * 0.1;
  const cx = w / 2;
  g.beginPath(); g.arc(cx, h * 0.12, w * 0.08, 0, 7); g.stroke(); // ring
  g.beginPath(); g.moveTo(cx, h * 0.2); g.lineTo(cx, h * 0.86); g.stroke(); // shank
  g.beginPath(); g.moveTo(cx - w * 0.26, h * 0.3); g.lineTo(cx + w * 0.26, h * 0.3); g.stroke(); // stock
  g.beginPath(); g.arc(cx, h * 0.52, w * 0.38, 0.25 * Math.PI, 0.75 * Math.PI); g.stroke(); // arms
  for (const s of [-1, 1]) { // flukes
    const x = cx + s * w * 0.27, y = h * 0.79;
    g.beginPath(); g.moveTo(x - s * w * 0.04, y - h * 0.14); g.lineTo(x + s * w * 0.12, y - h * 0.08); g.lineTo(x + s * w * 0.02, y + h * 0.02); g.closePath(); g.fill();
  }
  // rope: a loose S around the shank
  g.lineWidth = w * 0.045; g.strokeStyle = W(0.8);
  g.beginPath(); g.moveTo(cx + w * 0.08, h * 0.12);
  g.bezierCurveTo(cx + w * 0.4, h * 0.3, cx - w * 0.38, h * 0.42, cx + w * 0.02, h * 0.55);
  g.bezierCurveTo(cx + w * 0.34, h * 0.64, cx + w * 0.1, h * 0.74, cx - w * 0.14, h * 0.7);
  g.stroke();
}
function drawKoi(g, w, h) {
  // swimming up, body curved, scales as arcs; orange and white, blue water swirls behind
  g.strokeStyle = 'rgba(40,90,170,.75)'; g.lineWidth = 1.6; g.lineCap = 'round';
  for (const [x, y] of [[0.22, 0.86], [0.8, 0.62], [0.18, 0.4]]) {
    g.beginPath(); g.arc(w * x, h * y, w * 0.12, 0.3, 4.6); g.stroke();
  }
  const body = () => {
    g.beginPath();
    g.moveTo(w * 0.5, h * 0.06);
    g.bezierCurveTo(w * 0.78, h * 0.12, w * 0.76, h * 0.46, w * 0.58, h * 0.66);
    g.quadraticCurveTo(w * 0.5, h * 0.76, w * 0.46, h * 0.78);
    g.quadraticCurveTo(w * 0.34, h * 0.6, w * 0.3, h * 0.42);
    g.bezierCurveTo(w * 0.26, h * 0.2, w * 0.36, h * 0.08, w * 0.5, h * 0.06);
    g.closePath();
  };
  // tail
  flash(g, () => { g.beginPath(); g.moveTo(w * 0.5, h * 0.74); g.quadraticCurveTo(w * 0.24, h * 0.86, w * 0.18, h * 0.98); g.quadraticCurveTo(w * 0.44, h * 0.9, w * 0.52, h * 0.82); g.quadraticCurveTo(w * 0.62, h * 0.94, w * 0.84, h * 0.96); g.quadraticCurveTo(w * 0.66, h * 0.84, w * 0.5, h * 0.74); g.closePath(); }, '#f28a2e', 1.8);
  // fins
  for (const s of [-1, 1]) flash(g, () => { g.beginPath(); const x = w * (s < 0 ? 0.32 : 0.7), y = h * 0.3; g.moveTo(x, y); g.quadraticCurveTo(x + s * w * 0.2, y + h * 0.02, x + s * w * 0.18, y + h * 0.14); g.quadraticCurveTo(x + s * w * 0.06, y + h * 0.08, x, y + h * 0.06); g.closePath(); }, '#ffb35c', 1.6);
  flash(g, body, '#f36b1c', 2);
  g.save(); body(); g.clip();
  g.fillStyle = '#fff3e4'; // kohaku white patches
  g.beginPath(); g.ellipse(w * 0.42, h * 0.34, w * 0.12, h * 0.09, 0.4, 0, 7); g.fill();
  g.beginPath(); g.ellipse(w * 0.6, h * 0.58, w * 0.1, h * 0.07, -0.3, 0, 7); g.fill();
  g.strokeStyle = 'rgba(120,30,10,.6)'; g.lineWidth = 1;
  for (let y = 0.24; y < 0.72; y += 0.07) for (let x = 0.3; x < 0.74; x += 0.08) { g.beginPath(); g.arc(w * (x + (y * 10 % 2 ? 0.04 : 0)), h * y, w * 0.045, 0.2 * Math.PI, 0.8 * Math.PI); g.stroke(); }
  g.restore();
  g.fillStyle = '#141018'; for (const x of [0.43, 0.58]) { g.beginPath(); g.arc(w * x, h * 0.12, w * 0.025, 0, 7); g.fill(); }
  g.strokeStyle = '#141018'; g.lineWidth = 1.2; for (const s of [-1, 1]) { g.beginPath(); g.moveTo(w * (0.5 + s * 0.05), h * 0.08); g.quadraticCurveTo(w * (0.5 + s * 0.16), h * 0.04, w * (0.5 + s * 0.2), h * 0.1); g.stroke(); }
}
// mandala: rings of petals around a centre (single colour)
function drawMandala(g, w, h) {
  const cx = w / 2, cy = h / 2, R = w * 0.48;
  g.fillStyle = W(); g.strokeStyle = W(); g.lineWidth = w * 0.025;
  const petals = (n, r0, r1, wd, a0 = 0, fill = true) => {
    for (let i = 0; i < n; i++) {
      const a = a0 + (i / n) * Math.PI * 2;
      g.save(); g.translate(cx, cy); g.rotate(a);
      g.beginPath(); g.moveTo(r0, 0); g.quadraticCurveTo((r0 + r1) / 2, -wd, r1, 0); g.quadraticCurveTo((r0 + r1) / 2, wd, r0, 0); g.closePath();
      fill ? g.fill() : g.stroke();
      g.restore();
    }
  };
  g.beginPath(); g.arc(cx, cy, R * 0.12, 0, 7); g.fill();
  petals(8, R * 0.16, R * 0.42, R * 0.1);
  g.beginPath(); g.arc(cx, cy, R * 0.47, 0, 7); g.stroke();
  petals(16, R * 0.5, R * 0.76, R * 0.08, 0, false);
  petals(16, R * 0.54, R * 0.68, R * 0.03, 0);
  g.beginPath(); g.arc(cx, cy, R * 0.8, 0, 7); g.stroke();
  for (let i = 0; i < 32; i++) { const a = (i / 32) * Math.PI * 2; g.beginPath(); g.arc(cx + Math.cos(a) * R * 0.9, cy + Math.sin(a) * R * 0.9, R * 0.045, 0, 7); g.fill(); }
}
// feathered wings across the upper back (seen from behind, spine in the middle): an arch from
// the spine out to the wing tip, three layers of feathers hanging from it, longest at the tip
function drawWings(g, w, h) {
  const R = rng(5);
  for (const s of [-1, 1]) {
    const cx = w / 2;
    const arch = (t) => {
      // quadratic arch: shoulder blade -> up and out -> tip
      const p0 = [cx + s * w * 0.05, h * 0.36], p1 = [cx + s * w * 0.22, h * -0.02], p2 = [cx + s * w * 0.44, h * 0.08];
      const u = 1 - t;
      return [u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0], u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1]];
    };
    const feather = (t, len, wd, a, tilt) => {
      const [x0, y0] = arch(t);
      const dx = s * tilt, dy = 1, n = Math.hypot(dx, dy);
      const x1 = x0 + (dx / n) * len, y1 = y0 + (dy / n) * len;
      const nx = -dy / n * wd, ny = dx / n * wd;
      g.fillStyle = W(a);
      g.beginPath();
      g.moveTo(x0 - nx * 0.6, y0 - ny * 0.6);
      g.quadraticCurveTo((x0 + x1) / 2 - nx, (y0 + y1) / 2 - ny, x1, y1);
      g.quadraticCurveTo((x0 + x1) / 2 + nx, (y0 + y1) / 2 + ny, x0 + nx * 0.6, y0 + ny * 0.6);
      g.closePath(); g.fill();
      // shaft and a gap between neighbours: cut lines
      g.globalCompositeOperation = 'destination-out';
      g.strokeStyle = 'rgba(0,0,0,.85)'; g.lineWidth = w * 0.005;
      g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1 - (dx / n) * len * 0.1, y1 - (dy / n) * len * 0.1); g.stroke();
      g.strokeStyle = '#000'; g.lineWidth = w * 0.004;
      g.beginPath(); g.moveTo(x0 + nx * 0.9, y0 + ny * 0.9); g.quadraticCurveTo((x0 + x1) / 2 + nx * 1.1, (y0 + y1) / 2 + ny * 1.1, x1, y1); g.stroke();
      g.globalCompositeOperation = 'source-over';
    };
    // primaries and secondaries (long, hanging), then coverts (short, on top)
    for (let i = 0; i < 9; i++) { const t = 0.1 + i / 8 * 0.88; feather(t, h * (0.4 + 0.5 * t) * (0.95 + R() * 0.08), w * 0.05, 0.95, -0.05 + 0.3 * t); }
    for (let i = 0; i < 7; i++) { const t = 0.06 + i / 6 * 0.78; feather(t, h * (0.24 + 0.16 * t), w * 0.045, 0.75, 0.05 + 0.25 * t); }
    for (let i = 0; i < 6; i++) { const t = 0.04 + i / 5 * 0.7; feather(t, h * 0.13, w * 0.04, 1, 0.15 * t); }
    // leading edge
    g.strokeStyle = W(); g.lineWidth = w * 0.018; g.lineCap = 'round';
    g.beginPath(); for (let t = 0; t <= 1.001; t += 0.05) g.lineTo(...arch(t)); g.stroke();
  }
}
// symmetric tribal: mirrored blades from the centre (lower back, chest)
function drawTribalSym(g, w, h, kind) {
  g.fillStyle = W();
  for (const s of [-1, 1]) {
    g.save(); g.translate(w / 2, 0); g.scale(s, 1);
    const P = (pts) => { const p = scale(pts, w / 2, h); g.beginPath(); g.moveTo(...p[0]); for (let i = 1; i < p.length; i += 2) g.quadraticCurveTo(...p[i], ...p[i + 1]); g.closePath(); g.fill(); };
    if (kind === 'chest') {
      // over the pec and up onto the shoulder
      P([[0, 0.62], [0.4, 0.2], [0.98, 0.06], [0.6, 0.22], [0.36, 0.5], [0.2, 0.66], [0, 0.62]]);
      P([[0.3, 0.52], [0.62, 0.44], [0.9, 0.5], [0.66, 0.56], [0.42, 0.62]]);
      P([[0.46, 0.34], [0.7, 0.3], [0.86, 0.36], [0.68, 0.4], [0.5, 0.44]]);
      P([[0.12, 0.62], [0.36, 0.78], [0.5, 0.98], [0.3, 0.84], [0.08, 0.72]]);
    } else {
      P([[0, 0.3], [0.3, 0.5], [0.94, 0.14], [0.5, 0.62], [0, 0.72]]);
      P([[0.2, 0.62], [0.5, 0.7], [0.82, 0.62], [0.56, 0.82], [0.22, 0.74]]);
      P([[0.3, 0.42], [0.46, 0.2], [0.62, 0.06], [0.54, 0.26], [0.42, 0.46]]);
      P([[0.06, 0.74], [0.16, 0.92], [0.4, 0.98], [0.18, 1.0], [0.02, 0.84]]);
    }
    g.restore();
  }
  if (kind !== 'chest') { g.beginPath(); g.moveTo(w / 2, h * 0.2); g.lineTo(w * 0.53, h * 0.5); g.lineTo(w / 2, h * 0.9); g.lineTo(w * 0.47, h * 0.5); g.closePath(); g.fill(); }
}

// ---------- stamps ----------
// Low-res redraws of public-domain (CC0) clip art, made by tools/tattoo_stamps.py (sources in
// viewer/tattoos/CREDITS.md). Loaded before the atlas is painted; a stamp whose file is missing
// keeps its hand-drawn version below (or is left out).
const FILES = {
  tAi: 'ai', tRose: 'rose', tSwallow: 'swallow', tHeartMom: 'heartArrow', tAnchor: 'anchor', tKoi: 'koi',
  tMandala: 'mandala', tWings: 'wings', tPhoenix: 'phoenix', tButterfly: 'butterfly', tWingedHeart: 'wingedHeart',
  tSpider: 'spider', tSun: 'sun', tMoon: 'moon', tTribalStar: 'tribalStar',
  tTribalBand: 'tribalBand', tTribalThin: 'tribalBand2', tBarbed: 'barbed', tCeltic: 'celtic',
};
const IMG = {};
await Promise.all(Object.entries(FILES).map(async ([stamp, file]) => {
  try {
    const img = new Image();
    img.src = new URL(`./tattoos/${file}.png?v=1`, import.meta.url).href;
    await img.decode();
    IMG[stamp] = img;
  } catch { /* hand-drawn fallback */ }
}));
// name: [width, height, draw, low-res fraction]. 'ink' stamps of marks.js; colour: own colours
export const TATTOO_STAMPS = {
  tAi: [64, 64, drawAi, 0.6],
  tTear: [24, 32, drawTear, 0.75],
  tDots: [32, 32, drawDots, 0.6],
  tStar: [40, 40, drawStarLine, 0.7],
  tHeart: [32, 32, drawHeartLine, 0.75],
  tCrescent: [48, 40, drawCrescent, 0.7],
  tStripes: [64, 40, drawStripes, 0.6],
  tFang: [24, 40, drawFang, 0.75],
  tRhombus: [24, 32, drawRhombus, 0.8],
  tTribalEye: [64, 64, drawTribalEye, 0.6],
  tWeb: [56, 56, drawWeb, 0.65],
  tTribalBand: [256, 56, (g, w, h) => drawTribalBand(g, w, h, 4), 0.45],
  tTribalThin: [256, 36, (g, w, h) => drawTribalBand(g, w, h, 6), 0.5],
  tBarbed: [256, 32, drawBarbed, 0.5],
  tCeltic: [256, 44, drawCeltic, 0.55],
  tGarter: [256, 40, drawGarter, 0.55],
  tSleeve: [256, 192, (g, w, h) => drawSeigaiha(g, w, h, true), 0.45],
  tWaves: [256, 192, (g, w, h) => drawSeigaiha(g, w, h, false), 0.45],
  tRose: [64, 64, drawRose, 0.6],
  tSwallow: [64, 48, drawSwallow, 0.6],
  tHeartMom: [64, 56, drawHeartMom, 0.65],
  tAnchor: [48, 64, drawAnchor, 0.6],
  tKoi: [64, 96, drawKoi, 0.55],
  tMandala: [64, 64, drawMandala, 0.65],
  tWings: [256, 160, drawWings, 0.45],
  tTribalBack: [128, 56, (g, w, h) => drawTribalSym(g, w, h, 'back'), 0.5],
  tTribalChest: [192, 96, (g, w, h) => drawTribalSym(g, w, h, 'chest'), 0.5],
};
// the images are already low-res: drawn as they are (2 atlas texels per texel, then softened)
for (const [stamp, img] of Object.entries(IMG)) {
  TATTOO_STAMPS[stamp] = [img.width * 2, img.height * 2, (g, w, h) => { g.imageSmoothingEnabled = true; g.drawImage(img, 0, 0, w, h); }, 1];
}
// stamps that keep their own colours (the ink colour does not apply)
export const COLOUR_STAMPS = new Set(['tRose', 'tSwallow', 'tHeartMom', 'tKoi']);

// ---------- catalogue ----------
// zone: face | arm | leg | torso | full. ink: fixed colour of the motif (its canon colour).
// side: limb motifs take a side (default in `side`).
export const TATTOOS = [
  { id: 'gaara', zone: 'face', label: 'Kanji 愛', sub: 'Front (Gaara)', ink: '#9b2a24', decals: [{ face: true, vx: 0.55, y: 1.9, w: 0.8, stamp: 'tAi', rot: -4 }] },
  { id: 'tear', zone: 'face', label: 'Larme', sub: 'Sous l\'œil', decals: [{ face: true, vx: 1.05, y: -0.82, w: 0.32, stamp: 'tTear' }] },
  { id: 'dots', zone: 'face', label: 'Trois points', sub: 'Coin de l\'œil', decals: [{ face: true, vx: 1.62, y: -0.3, w: 0.36, stamp: 'tDots', rot: 10 }] },
  { id: 'starEye', zone: 'face', label: 'Étoile', sub: 'Tempe', decals: [{ face: true, vx: -1.6, y: 0.15, w: 0.5, stamp: 'tStar', rot: -12 }] },
  { id: 'heartLine', zone: 'face', label: 'Petit cœur', sub: 'Pommette', decals: [{ face: true, vx: -1.2, y: -0.78, w: 0.36, stamp: 'tHeart', rot: -10 }] },
  { id: 'tribalEye', zone: 'face', label: 'Tribal', sub: 'Autour de l\'œil', decals: [{ face: true, vx: 1.45, y: 0.25, w: 1.05, stamp: 'tTribalEye' }] },
  { id: 'web', zone: 'face', label: 'Toile d\'araignée', sub: 'Joue', decals: [{ face: true, vx: -1.35, y: -1.0, w: 0.8, stamp: 'tWeb', rot: 15 }] },
  { id: 'crescent', zone: 'face', label: 'Croissant de lune', sub: 'Front (youkai)', ink: '#3b3aa6', decals: [{ face: true, vx: 0, y: 1.75, w: 0.55, stamp: 'tCrescent' }] },
  { id: 'stripes', zone: 'face', label: 'Marques youkai', sub: 'Joues', ink: '#c0306a', decals: [{ face: true, vx: 1.55, y: -0.75, w: 0.72, stamp: 'tStripes', rot: -8, mirror: true }] },
  { id: 'fangs', zone: 'face', label: 'Crocs rouges', sub: 'Joues (Kiba)', ink: '#c3262d', decals: [{ face: true, vx: 1.22, y: -0.95, w: 0.3, stamp: 'tFang', mirror: true }] },
  { id: 'rhombus', zone: 'face', label: 'Losange', sub: 'Front (sceau)', ink: '#7a4cc2', decals: [{ face: true, vx: 0, y: 1.25, w: 0.2, stamp: 'tRhombus' }] },

  { id: 'tribalArm', zone: 'arm', label: 'Brassard tribal', sub: 'Biceps', side: 'LR', decals: [{ wrap: 'upperarm', t: 0.45, stamp: 'tTribalBand' }] },
  { id: 'barbed', zone: 'arm', label: 'Fil barbelé', sub: 'Biceps', side: 'R', decals: [{ wrap: 'upperarm', t: 0.5, stamp: 'tBarbed' }] },
  { id: 'celtic', zone: 'arm', label: 'Brassard celtique', sub: 'Biceps', side: 'L', decals: [{ wrap: 'upperarm', t: 0.45, stamp: 'tCeltic' }] },
  { id: 'sleeve', zone: 'arm', label: 'Manche japonaise', sub: 'Vagues, bras entier', side: 'R', decals: [{ wrap: 'upperarm', t0: 0.02, t1: 1.0, stamp: 'tSleeve' }, { wrap: 'forearm', t0: 0.0, t1: 0.9, stamp: 'tWaves' }] },
  { id: 'rose', zone: 'arm', label: 'Rose old school', sub: 'Avant-bras', side: 'R', decals: [{ plane: 'forearm', t: 0.45, w: 0.55, stamp: 'tRose' }] },
  { id: 'anchor', zone: 'arm', label: 'Ancre de marin', sub: 'Avant-bras', side: 'L', decals: [{ plane: 'forearm', t: 0.45, w: 0.42, stamp: 'tAnchor' }] },
  { id: 'mom', zone: 'arm', label: 'Cœur fléché', sub: 'Biceps', side: 'R', decals: [{ plane: 'upperarm', t: 0.5, w: 0.62, stamp: 'tHeartMom' }] },
  { id: 'swallowHand', zone: 'arm', label: 'Hirondelle', sub: 'Dos de la main', side: 'LR', decals: [{ plane: 'hand', w: 0.55, stamp: 'tSwallow' }] },
  { id: 'spider', zone: 'arm', label: 'Araignée tribale', sub: 'Avant-bras', side: 'L', decals: [{ plane: 'forearm', t: 0.5, w: 0.4, stamp: 'tSpider' }] },
  { id: 'sun', zone: 'arm', label: 'Soleil tribal', sub: 'Épaule', side: 'R', decals: [{ plane: 'upperarm', t: 0.25, w: 0.55, stamp: 'tSun' }] },
  { id: 'starHand', zone: 'arm', label: 'Étoile tribale', sub: 'Dos de la main', side: 'L', decals: [{ plane: 'hand', w: 0.5, stamp: 'tTribalStar' }] },
  { id: 'wristBand', zone: 'arm', label: 'Bracelet tribal', sub: 'Poignet', side: 'L', decals: [{ wrap: 'forearm', t: 0.88, stamp: 'tTribalThin' }] },

  { id: 'garter', zone: 'leg', label: 'Jarretière dentelle', sub: 'Cuisse', side: 'R', decals: [{ wrap: 'thigh', t: 0.55, stamp: 'tGarter' }] },
  { id: 'mandalaThigh', zone: 'leg', label: 'Mandala', sub: 'Cuisse', side: 'L', decals: [{ plane: 'thigh', t: 0.45, w: 0.45, stamp: 'tMandala' }] },
  { id: 'koi', zone: 'leg', label: 'Carpe koï', sub: 'Mollet', side: 'R', decals: [{ plane: 'calf', t: 0.42, w: 0.42, stamp: 'tKoi' }] },
  { id: 'anklet', zone: 'leg', label: 'Chevillère tribale', sub: 'Cheville', side: 'L', decals: [{ wrap: 'calf', t: 0.82, stamp: 'tTribalThin' }] },
  { id: 'moonThigh', zone: 'leg', label: 'Lune tribale', sub: 'Cuisse', side: 'R', decals: [{ plane: 'thigh', t: 0.4, w: 0.4, stamp: 'tMoon' }] },
  { id: 'rosethigh', zone: 'leg', label: 'Rose old school', sub: 'Cuisse', side: 'L', decals: [{ plane: 'thigh', t: 0.4, w: 0.4, stamp: 'tRose' }] },

  { id: 'swallows', zone: 'torso', label: 'Hirondelles', sub: 'Poitrine', decals: [{ plane: 'chest', t: 0.55, dx: 0.24, w: 0.26, stamp: 'tSwallow', rot: -12 }, { plane: 'chest', t: 0.55, dx: -0.24, w: 0.26, stamp: 'tSwallow', rot: 12, flip: true }] },
  { id: 'wings', zone: 'torso', label: 'Ailes', sub: 'Haut du dos', decals: [{ plane: 'back', t: 0.35, w: 1.0, stamp: 'tWings' }] },
  { id: 'lowback', zone: 'torso', label: 'Papillon tribal', sub: 'Reins', decals: [{ plane: 'lowback', t: 0.5, w: 0.55, stamp: 'tButterfly' }] },
  { id: 'wingedHeart', zone: 'torso', label: 'Cœur ailé', sub: 'Reins', decals: [{ plane: 'lowback', t: 0.5, w: 0.6, stamp: 'tWingedHeart' }] },
  { id: 'phoenix', zone: 'torso', label: 'Phénix tribal', sub: 'Poitrine', decals: [{ plane: 'chest', t: 0.55, w: 0.85, stamp: 'tPhoenix' }] },
  { id: 'sternum', zone: 'torso', label: 'Mandala', sub: 'Sternum', decals: [{ plane: 'belly', t: 0.55, w: 0.3, stamp: 'tMandala' }] },
  { id: 'nape', zone: 'torso', label: 'Kanji 愛', sub: 'Nuque', decals: [{ plane: 'nape', t: 0.3, w: 0.2, stamp: 'tAi' }] },

  { id: 'fullJp', zone: 'full', label: 'Japonais intégral', sub: 'Manches, dos, cuisses', decals: [
    { wrap: 'upperarm', t0: 0.02, t1: 1.0, stamp: 'tSleeve', side: 'LR' }, { wrap: 'forearm', t0: 0.0, t1: 0.9, stamp: 'tWaves', side: 'LR' },
    { plane: 'back', t: 0.5, w: 1.0, stamp: 'tWaves', h: 1.6 }, { plane: 'chest', t: 0.5, w: 1.0, stamp: 'tSleeve', h: 0.7 },
    { wrap: 'thigh', t0: 0.05, t1: 0.95, stamp: 'tWaves', side: 'LR' }] },
  { id: 'fullTribal', zone: 'full', label: 'Tribal intégral', sub: 'Torse, bras, jambes', decals: [
    { plane: 'chest', t: 0.55, w: 0.9, stamp: 'tPhoenix' }, { plane: 'back', t: 0.55, w: 0.55, stamp: 'tSun' },
    { wrap: 'upperarm', t: 0.45, stamp: 'tTribalBand', side: 'LR' }, { wrap: 'forearm', t: 0.6, stamp: 'tTribalBand', side: 'LR' },
    { wrap: 'calf', t: 0.35, stamp: 'tTribalBand', side: 'LR' }, { plane: 'lowback', t: 0.5, w: 0.55, stamp: 'tButterfly' }] },
  { id: 'fullOld', zone: 'full', label: 'Old school', sub: 'Flash de marin', decals: [
    { plane: 'chest', t: 0.55, dx: 0.24, w: 0.26, stamp: 'tSwallow', rot: -12 }, { plane: 'chest', t: 0.55, dx: -0.24, w: 0.26, stamp: 'tSwallow', rot: 12, flip: true },
    { plane: 'forearm', t: 0.45, w: 0.55, stamp: 'tRose', side: 'R' }, { plane: 'forearm', t: 0.45, w: 0.42, stamp: 'tAnchor', side: 'L' },
    { plane: 'upperarm', t: 0.5, w: 0.62, stamp: 'tHeartMom', side: 'R' }, { plane: 'calf', t: 0.42, w: 0.42, stamp: 'tKoi', side: 'L' }] },
];
export const TATTOO_ZONES = { face: 'Visage', arm: 'Bras et mains', leg: 'Jambes', torso: 'Torse et dos', full: 'Corps entier' };
// ink colours (single-colour motifs without a canon colour)
export const INKS = [['Noir', '#22232b'], ['Bleu nuit', '#1d2a4a'], ['Gris', '#4c4f58'], ['Rouge', '#b3242c'], ['Rouge Gaara', '#9b2a24'],
  ['Bordeaux', '#6a1a28'], ['Vert jade', '#1f6b55'], ['Violet', '#5a3592'], ['Henné', '#8a4a22'], ['Blanc', '#f4f1ea']];
