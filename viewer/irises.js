// Iris styles: anime irises drawn over the character's own iris (y2k, low poly: flat-shaded
// facets, polygonal pupils, star and diamond glints), recoloured with the eye colour.
//
// The iris of each face texture is an ellipse in UV space (EYES, from tools/eye_masks.py; also
// sent to the faces.js worker for the blink). An iris style is drawn once per character into an
// "art" texture at the face's UV layout, with one layer per channel:
//   R: shade along the colour ramp (0 = dark top of the iris .. 1 = light bottom)
//   G: glints (white)
//   B: lines (pupil, rim, lash shadow), drawn in a deep tone of the eye colour
//   A: coverage (the iris disc)
// The viewer's shader (main.js, addTint) colours it with the eye colour of each side and lays it
// over the game iris through the iris mask, so the eyelids of the blink still cover it.

// iris ellipses (u, v, rx, ry) per character; one ellipse = mirrored UVs (both eyes share it)
export const EYES = {
  male: [[0.143, 0.238, 0.05, 0.05]],
  a_azer: [[0.21, 0.315, 0.0625, 0.014]], // a narrow slit: no iris to recolour, but it blinks
  female: [[0.143, 0.244, 0.06, 0.054]], // iris centre measured on the texture (the old 0.15 looked outward)
  c_cesillia: [[0.372, 0.508, 0.056, 0.064]],
  d_max: [[0.262, 0.341, 0.027, 0.024]], // narrow eyes: an iris taller than the opening, cut by the lids
  e_kooh: [[0.344, 0.411, 0.063, 0.063], [0.662, 0.413, 0.063, 0.064]],
  g_arin: [[0.362, 0.312, 0.048, 0.06], [0.648, 0.312, 0.048, 0.06]],
  h_kaz: [[0.349, 0.43, 0.043, 0.034], [0.637, 0.43, 0.043, 0.034]],
  i_lucia: [[0.313, 0.368, 0.05, 0.053], [0.668, 0.368, 0.05, 0.053]],
  j_nell: [[0.35, 0.305, 0.05, 0.05], [0.655, 0.303, 0.05, 0.05]],
  k_spika: [[0.318, 0.35, 0.068, 0.068], [0.679, 0.35, 0.068, 0.068]], // iris centres (the mask runs into the outer lash crease)
  mm_nuri: [[0.305, 0.447, 0.063, 0.077], [0.688, 0.447, 0.063, 0.077]],
  ff_hana: [[0.318, 0.337, 0.063, 0.072], [0.686, 0.337, 0.063, 0.072]],
  cc_cesillia: [[0.315, 0.352, 0.064, 0.056], [0.682, 0.352, 0.064, 0.056]],
};

// [id, label]; null = the game's own iris
export const IRIS_STYLES = [
  ['cristal', 'Cristal'], ['etoile', 'Étoile'], ['coeur', 'Cœur'],
  ['prisme', 'Prisme'], ['felin', 'Félin'], ['hypnose', 'Hypnose'],
  ['spirale', 'Spirale'], ['uni', 'Uni'], ['kyoani', 'Studio'],
  ['shoujo', 'Shōjo'], ['fleur', 'Fleur'], ['croix', 'Croix'], ['chevre', 'Chèvre'],
];

// art resolution: sharper than the game faces (128 to 256 px), so the iris outline and the
// small glints stay clean seen up close (mipmapped for the distance)
export const ART_SIZE = 1024;

// ---------- drawing ----------
// a regular polygon (n sides, radius r, first vertex at angle a0), as points
const ngon = (n, r, a0 = -Math.PI / 2, cx = 0, cy = 0) =>
  Array.from({ length: n }, (_, k) => [cx + r * Math.cos(a0 + (k * 2 * Math.PI) / n), cy + r * Math.sin(a0 + (k * 2 * Math.PI) / n)]);
// a star (n points, outer / inner radius)
const star = (n, ro, ri, a0 = -Math.PI / 2, cx = 0, cy = 0) =>
  Array.from({ length: 2 * n }, (_, k) => {
    const r = k % 2 ? ri : ro, a = a0 + (k * Math.PI) / n;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  });
// a low-poly heart (point down)
const heart = (s, cx = 0, cy = 0) => [[0, 0.95], [-0.62, 0.3], [-0.95, -0.2], [-0.8, -0.62], [-0.42, -0.8], [0, -0.45],
  [0.42, -0.8], [0.8, -0.62], [0.95, -0.2], [0.62, 0.3]].map(([x, y]) => [cx + x * s, cy + y * s]);
// a diamond glint
const rhomb = (cx, cy, w, h) => [[cx, cy - h], [cx + w, cy], [cx, cy + h], [cx - w, cy]];

function path(g, pts) {
  g.beginPath();
  pts.forEach(([x, y], k) => (k ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.closePath();
}
const grey = (v) => { const c = Math.round(Math.max(0, Math.min(1, v)) * 255); return `rgb(${c},${c},${c})`; };
// the outline in the same grey closes the antialiased seams between touching facets (dark
// hairlines across the iris otherwise)
function fill(g, pts, v = 1) {
  path(g, pts);
  g.fillStyle = g.strokeStyle = grey(v);
  g.fill();
  const t = g.getTransform();
  g.lineWidth = 1.2 / Math.max(Math.hypot(t.a, t.b), 1e-6);
  g.lineJoin = 'round';
  g.stroke();
}
function stroke(g, pts, w, v = 1) { path(g, pts); g.strokeStyle = grey(v); g.lineWidth = w; g.lineJoin = 'miter'; g.stroke(); }

// ramp value of a facet: darker at the top of the iris (the shadow of the upper lid), lighter at
// the bottom, plus a flat-shading offset so the facets read
const shade = (cy, off = 0) => Math.max(0, Math.min(1, 0.04 + 0.92 * (cy + 1) / 2 + off));
const mid = (pts) => pts.reduce((s, [x, y]) => [s[0] + x / pts.length, s[1] + y / pts.length], [0, 0]);

// a disc of facets: a fan of n triangles inside rIn, a ring of 2n triangles out to rOut
function facets(g, n, rIn, rOut, twist = 0, amp = 0.09) {
  const A = (k) => -Math.PI / 2 + (k * 2 * Math.PI) / n;
  const P = (r, a) => [r * Math.cos(a), r * Math.sin(a)];
  for (let k = 0; k < n; k++) {
    const a0 = A(k), a1 = A(k + 1), am = (a0 + a1) / 2 + twist;
    const t = [[0, 0], P(rIn, a0 + twist), P(rIn, a1 + twist)];
    fill(g, t, shade(mid(t)[1], (k % 2 ? 1 : -1) * amp * 0.6));
    const o1 = [P(rIn, a0 + twist), P(rOut, am - Math.PI / n), P(rOut, am)], o2 = [P(rIn, a0 + twist), P(rOut, am), P(rIn, a1 + twist)];
    fill(g, o1, shade(mid(o1)[1], amp));
    fill(g, o2, shade(mid(o2)[1], -amp));
    const o3 = [P(rIn, a1 + twist), P(rOut, am), P(rOut, am + Math.PI / n)];
    fill(g, o3, shade(mid(o3)[1], amp * 0.4));
  }
}

// the shadow of the upper lid over the top of the visible iris (o.top, in iris units: the
// lid hides the iris above it), a polygonal band of `depth`
function lidShadow(g, o, depth = 0.5, v = 0.65) {
  const top = o.top ?? -1, pts = [];
  for (let k = 0; k <= 8; k++) { const x = -1.4 + (k * 2.8) / 8; pts.push([x, top - 0.6]); }
  for (let k = 8; k >= 0; k--) { const x = -1.4 + (k * 2.8) / 8; pts.push([x, top + depth + 0.12 * Math.cos((x * Math.PI) / 2.4)]); }
  fill(g, pts, v);
}

// L = { val, hi, line } contexts drawn in iris space (unit disc, y down); o = { pupil, glints, top }
const DRAW = {
  cristal(L, o) {
    facets(L.val, 12, 0.55, 1.3);
    lidShadow(L.line, o, 0.5, 0.68);
    stroke(L.line, ngon(12, 0.98, -Math.PI / 2 + Math.PI / 12), 0.07);
    fill(L.line, ngon(6, 0.24 * o.pupil, 0));
    if (o.glints) {
      fill(L.hi, rhomb(-0.36, -0.36, 0.17, 0.27));
      fill(L.hi, rhomb(0.38, 0.4, 0.08, 0.12), 0.85);
    }
  },
  etoile(L, o) {
    // concentric low-poly bands, the light ones toward the bottom
    for (const [r, off] of [[1.3, -0.05], [0.78, 0.08], [0.55, -0.02]]) {
      const p = ngon(10, r, -Math.PI / 2);
      p.forEach((q, k) => { const t = [[0, 0], q, p[(k + 1) % 10]]; fill(L.val, t, shade(mid(t)[1] * 1.4, off)); });
    }
    lidShadow(L.line, o, 0.42, 0.62);
    stroke(L.line, ngon(10, 0.98), 0.07);
    // a dark star pupil with a thin sparkle in it (a fat light star in the middle read as a
    // hole in the pupil, a square ring seen from afar)
    fill(L.line, star(4, 0.4 * o.pupil, 0.19 * o.pupil, -Math.PI / 2));
    fill(L.hi, star(4, 0.13 * o.pupil, 0.025 * o.pupil, -Math.PI / 2, 0.04 * o.pupil, -0.05 * o.pupil), 0.75);
    if (o.glints) {
      fill(L.hi, star(4, 0.3, 0.07, -Math.PI / 2, -0.42, -0.4));
      fill(L.hi, star(4, 0.14, 0.035, -Math.PI / 4, 0.45, 0.42), 0.85);
    }
  },
  coeur(L, o) {
    facets(L.val, 10, 0.6, 1.3, 0, 0.07);
    lidShadow(L.line, o, 0.46, 0.66);
    stroke(L.line, ngon(10, 0.98), 0.07);
    fill(L.line, heart(0.32 * o.pupil, 0, 0.04));
    if (o.glints) {
      fill(L.hi, heart(0.17, -0.4, -0.38));
      fill(L.hi, rhomb(0.4, 0.42, 0.07, 0.1), 0.85);
    }
  },
  prisme(L, o) {
    // nested octagons, alternating light and dark: the rings of an anime iris
    const rings = [1.3, 0.86, 0.68, 0.5];
    rings.forEach((r, i) => {
      const p = ngon(8, r, -Math.PI / 2 + Math.PI / 8);
      p.forEach((q, k) => { const t = [[0, 0], q, p[(k + 1) % 8]]; fill(L.val, t, shade(mid(t)[1] * 1.3, i % 2 ? 0.16 : -0.1)); });
    });
    lidShadow(L.line, o, 0.48, 0.66);
    stroke(L.line, ngon(8, 0.98, -Math.PI / 2 + Math.PI / 8), 0.07);
    fill(L.line, ngon(8, 0.24 * o.pupil, -Math.PI / 2 + Math.PI / 8));
    if (o.glints) {
      // a slanted chrome glint across the iris
      fill(L.hi, [[-0.62, -0.1], [-0.1, -0.62], [0.02, -0.5], [-0.5, 0.02]]);
      fill(L.hi, [[0.3, 0.52], [0.52, 0.3], [0.58, 0.36], [0.36, 0.58]], 0.8);
    }
  },
  felin(L, o) {
    facets(L.val, 8, 0.5, 1.3, Math.PI / 8, 0.1);
    lidShadow(L.line, o, 0.38, 0.62);
    stroke(L.line, ngon(8, 0.98, -Math.PI / 2 + Math.PI / 8), 0.07);
    // a slit pupil, a long diamond
    const w = 0.11 * o.pupil;
    fill(L.line, [[0, -0.8], [w, -0.3], [w * 1.15, 0], [w, 0.3], [0, 0.8], [-w, 0.3], [-w * 1.15, 0], [-w, -0.3]]);
    if (o.glints) {
      fill(L.hi, rhomb(-0.42, -0.3, 0.13, 0.22));
      fill(L.hi, rhomb(0.4, 0.45, 0.06, 0.09), 0.85);
    }
  },
  hypnose(L, o) {
    // a polygonal spiral: fan sectors whose shade turns with the angle
    const n = 16;
    for (let k = 0; k < n; k++) {
      const a0 = -Math.PI / 2 + (k * 2 * Math.PI) / n, a1 = a0 + (2 * Math.PI) / n;
      for (let j = 0; j < 3; j++) {
        const r0 = j * 0.44, r1 = (j + 1) * 0.44, tw = j * 0.35;
        const t = [[r0 * Math.cos(a0 + tw), r0 * Math.sin(a0 + tw)], [r1 * Math.cos(a0 + tw + 0.35), r1 * Math.sin(a0 + tw + 0.35)],
          [r1 * Math.cos(a1 + tw + 0.35), r1 * Math.sin(a1 + tw + 0.35)], [r0 * Math.cos(a1 + tw), r0 * Math.sin(a1 + tw)]];
        fill(L.val, t, shade(mid(t)[1] * 0.6, ((k + j) % 4 < 2 ? 0.2 : -0.12)));
      }
    }
    lidShadow(L.line, o, 0.36, 0.58);
    stroke(L.line, ngon(16, 0.98), 0.07);
    fill(L.line, ngon(5, 0.2 * o.pupil, -Math.PI / 2));
    if (o.glints) {
      fill(L.hi, star(4, 0.26, 0.06, -Math.PI / 2, -0.4, -0.42));
      fill(L.hi, ngon(4, 0.08, 0, 0.42, 0.4), 0.85);
    }
  },
  spirale(L, o) {
    // a dark spiral line wound from the centre out (the dazed / mesmerised look), over a soft
    // faceted disc; no pupil, the spiral is the eye
    facets(L.val, 12, 0.5, 1.3, 0, 0.05);
    lidShadow(L.line, o, 0.3, 0.5);
    const turns = 3.2, pts = [];
    for (let k = 0; k <= 96; k++) {
      const t = k / 96, a = -Math.PI / 2 + t * turns * 2 * Math.PI, r = 0.05 + t * 0.9;
      pts.push([r * Math.cos(a), r * Math.sin(a)]);
    }
    const g = L.line;
    g.beginPath();
    pts.forEach(([x, y], k) => (k ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.strokeStyle = grey(0.92);
    g.lineWidth = 0.11 * o.pupil;
    g.lineJoin = 'miter';
    g.stroke();
    stroke(L.line, ngon(16, 0.98), 0.07);
    if (o.glints) fill(L.hi, ngon(6, 0.12, 0, -0.45, -0.45), 0.9);
  },
  uni(L, o) {
    // solid colour: the whole iris in the chosen eye colour (black, white, any), no pupil, no
    // rings; only a soft lid shadow at the top, a faint lighter bottom and the glints
    fill(L.val, ngon(24, 1.3), 0.5);
    fill(L.val, [[-1.3, 0.5], [1.3, 0.5], [1.3, 1.3], [-1.3, 1.3]], 0.58);
    lidShadow(L.line, o, 0.3, 0.3);
    if (o.glints) {
      fill(L.hi, ngon(10, 1, 0).map(([x, y]) => [-0.36 + x * 0.17, -0.38 + y * 0.24]));
      fill(L.hi, ngon(8, 0.08, 0, 0.36, 0.4), 0.85);
    }
  },
  kyoani(L, o) {
    // soft studio anime iris: a dark top (lid shadow, wide), the eye colour in the middle and
    // stepped light crescents at the bottom; a round pupil, a large oval highlight top left and
    // small round ones bottom right
    const bands = [[1.3, -0.12], [0.9, 0.0], [0.62, 0.08]];
    for (const [r, off] of bands) {
      const p = ngon(18, r, -Math.PI / 2);
      p.forEach((q, k) => { const t = [[0, 0], q, p[(k + 1) % 18]]; fill(L.val, t, shade(mid(t)[1] * 1.2, off)); });
    }
    // light crescents of the bottom, one inside the other
    const cres = (cy, r, h) => {
      const pts = [];
      for (let k = 0; k <= 10; k++) { const a = Math.PI * 0.15 + (k * Math.PI * 0.7) / 10; pts.push([r * Math.cos(a), cy + r * Math.sin(a)]); }
      for (let k = 10; k >= 0; k--) { const a = Math.PI * 0.15 + (k * Math.PI * 0.7) / 10; pts.push([r * 0.92 * Math.cos(a), cy - h + r * 0.92 * Math.sin(a)]); }
      return pts;
    };
    fill(L.val, cres(0.05, 0.92, 0.22), 0.88);
    fill(L.val, cres(0.12, 0.82, 0.14), 1.0);
    lidShadow(L.line, o, 0.62, 0.72);
    stroke(L.line, ngon(18, 0.98), 0.06);
    fill(L.line, ngon(12, 0.3 * o.pupil, 0, 0, 0.02));
    if (o.glints) {
      fill(L.hi, ngon(10, 1, 0).map(([x, y]) => [-0.38 + x * 0.2, -0.36 + y * 0.28]));
      fill(L.hi, ngon(8, 0.09, 0, 0.36, 0.34), 0.9);
      fill(L.hi, ngon(6, 0.05, 0, 0.18, 0.5), 0.75);
    }
  },
  shoujo(L, o) {
    // sparkly shoujo iris: big, light, with a cluster of star and dot highlights
    facets(L.val, 14, 0.6, 1.3, 0, 0.06);
    const p = ngon(14, 0.7, -Math.PI / 2);
    p.forEach((q, k) => { const t = [[0, 0.2], q, p[(k + 1) % 14]]; fill(L.val, t, shade(mid(t)[1] * 1.1, 0.14)); });
    lidShadow(L.line, o, 0.4, 0.6);
    stroke(L.line, ngon(14, 0.98), 0.06);
    fill(L.line, ngon(10, 0.22 * o.pupil, 0));
    if (o.glints) {
      fill(L.hi, star(4, 0.34, 0.07, -Math.PI / 2, -0.38, -0.36));
      fill(L.hi, star(4, 0.17, 0.04, -Math.PI / 4, 0.42, -0.2), 0.9);
      fill(L.hi, star(4, 0.13, 0.03, -Math.PI / 2, 0.3, 0.46), 0.85);
      for (const [x, y, r] of [[-0.5, 0.3, 0.06], [-0.15, 0.55, 0.045], [0.55, 0.18, 0.04], [0.05, -0.55, 0.04]]) fill(L.hi, ngon(6, r, 0, x, y), 0.8);
    }
  },
  fleur(L, o) {
    // a five-petal flower pupil
    facets(L.val, 10, 0.55, 1.3, Math.PI / 10, 0.08);
    lidShadow(L.line, o, 0.46, 0.66);
    stroke(L.line, ngon(10, 0.98, -Math.PI / 2 + Math.PI / 10), 0.07);
    const s = 0.36 * o.pupil;
    for (let k = 0; k < 5; k++) {
      const a = -Math.PI / 2 + (k * 2 * Math.PI) / 5;
      const c = [s * 0.55 * Math.cos(a), s * 0.55 * Math.sin(a)];
      fill(L.line, ngon(6, s * 0.42, a, c[0], c[1]));
    }
    fill(L.hi, ngon(5, s * 0.16, -Math.PI / 2), 0.7);
    if (o.glints) {
      fill(L.hi, rhomb(-0.4, -0.38, 0.13, 0.2));
      fill(L.hi, ngon(5, 0.08, 0, 0.42, 0.42), 0.85);
    }
  },
  chevre(L, o) {
    // goat eye: a wide horizontal bar pupil with blunt, slightly flared ends, over warm
    // horizontal bands
    facets(L.val, 10, 0.55, 1.3, Math.PI / 10, 0.07);
    for (const [y0, y1, off] of [[0.12, 0.3, 0.14], [0.3, 0.5, 0.06]]) fill(L.val, [[-1.3, y0], [1.3, y0], [1.3, y1], [-1.3, y1]], shade((y0 + y1) / 2, off));
    // a light lid shadow: a dark one read as a second bar above the pupil
    lidShadow(L.line, o, 0.22, 0.4);
    stroke(L.line, ngon(10, 0.98, -Math.PI / 2 + Math.PI / 10), 0.06);
    const a = 0.62 * o.pupil, h = 0.11 * o.pupil;
    fill(L.line, [[-a, -h * 1.25], [-a * 0.75, -h], [a * 0.75, -h], [a, -h * 1.25], [a * 1.06, 0], [a, h * 1.25], [a * 0.75, h], [-a * 0.75, h], [-a, h * 1.25], [-a * 1.06, 0]]);
    if (o.glints) {
      fill(L.hi, rhomb(-0.42, -0.46, 0.13, 0.17));
      fill(L.hi, rhomb(0.44, 0.48, 0.06, 0.08), 0.85);
    }
  },
  croix(L, o) {
    // a cross-shaped pupil (+), sharp facets around it
    facets(L.val, 8, 0.5, 1.3, 0, 0.1);
    lidShadow(L.line, o, 0.42, 0.64);
    stroke(L.line, ngon(8, 0.98, -Math.PI / 2 + Math.PI / 8), 0.07);
    const a = 0.42 * o.pupil, w = 0.08 * o.pupil;
    fill(L.line, [[-w, -a], [w, -a], [w, -w], [a, -w], [a, w], [w, w], [w, a], [-w, a], [-w, w], [-a, w], [-a, -w], [-w, -w]]);
    if (o.glints) {
      fill(L.hi, rhomb(-0.45, -0.42, 0.12, 0.18));
      fill(L.hi, rhomb(0.42, 0.44, 0.06, 0.09), 0.85);
    }
  },
};

// the four layers of a style for a set of ellipses (u, v, rx, ry, top of the visible iris in
// iris units, optional) on a canvas of `size` px, as RGBA bytes (top row first).
// opts = { pupil: 1, glints: true }
export function drawIrisLayers(style, ellipses, size, opts = {}) {
  const o = { pupil: 1, glints: true, ...opts };
  const mk = () => {
    const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(size, size) : Object.assign(document.createElement('canvas'), { width: size, height: size });
    const g = c.getContext('2d', { willReadFrequently: true });
    g.fillStyle = '#000';
    g.fillRect(0, 0, size, size);
    return g;
  };
  const L = { val: mk(), hi: mk(), line: mk(), cov: mk() };
  for (const [u, v, rx, ry, top] of ellipses) {
    // a little larger than the measured iris: the mask decides where it shows
    const sx = rx * size * 1.1, sy = ry * size * 1.1;
    for (const g of Object.values(L)) {
      g.save();
      g.setTransform(sx, 0, 0, sy, u * size, v * size);
      g.beginPath();
      g.ellipse(0, 0, 1.3, 1.3, 0, 0, 2 * Math.PI);
      g.clip();
    }
    // coverage: a clean ellipse, the iris outline. The shader cuts it only by the eye opening
    // and paints what is left of the game iris around it as the white of the eye
    L.cov.beginPath();
    L.cov.ellipse(0, 0, 1.0, 1.0, 0, 0, 2 * Math.PI);
    L.cov.fillStyle = '#fff';
    L.cov.fill();
    DRAW[style]?.(L, { ...o, top: top ?? -1 });
    // the iris outline, a dark ring along the coverage edge: a clean border against the white
    L.line.beginPath();
    L.line.ellipse(0, 0, 0.955, 0.955, 0, 0, 2 * Math.PI);
    L.line.strokeStyle = grey(0.85);
    L.line.lineWidth = 0.09;
    L.line.stroke();
    for (const g of Object.values(L)) g.restore();
  }
  const px = (g) => g.getImageData(0, 0, size, size).data;
  const [a, b, c, d] = [px(L.val), px(L.hi), px(L.line), px(L.cov)];
  const out = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    out[i * 4] = a[i * 4];
    out[i * 4 + 1] = b[i * 4];
    out[i * 4 + 2] = c[i * 4];
    out[i * 4 + 3] = d[i * 4];
  }
  return out;
}

// ---------- colour (the shader in main.js does the same) ----------
const lerp = (a, b, t) => a.map((x, k) => x + (b[k] - x) * t);
// sRGB colour of one art pixel: base = eye colour, accent = colour of the light bottom (or null)
export function irisColor(r, g, b, base, accent) {
  const dark = lerp(base.map((x) => x * 0.22), [0.06, 0.03, 0.12], 0.35);
  const light = accent || lerp(base, [1, 1, 1], 0.38).map((x, k) => Math.min(1, x * 1.05 + (k === 2 ? 0.02 : 0)));
  let c = r < 0.5 ? lerp(dark, base, r * 2) : lerp(base, light, (r - 0.5) * 2);
  c = lerp(c, base.map((x) => x * 0.1), b);
  return lerp(c, [1, 1, 1], g);
}

// GLSL of the same, for the face shader
export const IRIS_GLSL = `
vec3 irisColor(vec4 art, vec3 base, vec3 accent, float accentAmt) {
  vec3 dark = mix(base * 0.22, vec3(0.06, 0.03, 0.12), 0.35);
  vec3 light = mix(min(mix(base, vec3(1.0), 0.38) * 1.05 + vec3(0.0, 0.0, 0.02), vec3(1.0)), accent, accentAmt);
  vec3 c = art.r < 0.5 ? mix(dark, base, art.r * 2.0) : mix(base, light, (art.r - 0.5) * 2.0);
  c = mix(c, base * 0.1, art.b);
  return mix(c, vec3(1.0), art.g);
}
`;

// a round thumbnail of a style (data URL): the iris on a white of the eye, in the given colours
const thumbCache = new Map();
export function irisThumb(style, baseHex, accentHex, size = 56) {
  const key = [style, baseHex, accentHex, size].join('|');
  if (thumbCache.has(key)) return thumbCache.get(key);
  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  const base = hex(baseHex), accent = accentHex ? hex(accentHex) : null;
  const S = size * 2;
  const lay = drawIrisLayers(style, [[0.5, 0.52, 0.3, 0.36]], S);
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  const img = g.createImageData(S, S);
  for (let i = 0; i < S * S; i++) {
    const x = (i % S) / S - 0.5, y = Math.floor(i / S) / S - 0.5;
    // white of the eye, a soft grey at the edge
    let col = [0.97, 0.96, 0.98].map((v) => v - 0.25 * Math.max(0, Math.hypot(x, y) * 2 - 0.6));
    const a = lay[i * 4 + 3] / 255;
    if (a > 0) col = lerp(col, irisColor(lay[i * 4] / 255, lay[i * 4 + 1] / 255, lay[i * 4 + 2] / 255, base, accent), a);
    for (let k = 0; k < 3; k++) img.data[i * 4 + k] = Math.round(Math.max(0, Math.min(1, col[k])) * 255);
    img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const url = c.toDataURL();
  thumbCache.set(key, url);
  return url;
}
