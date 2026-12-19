"""Curly hairstyles made like the game's own hair: low-poly shells, painted texture, skinned.

The game's hair (353 base hairstyles) is 142 to 2 250 triangles (median about 830), with a
128 or 256 px painted texture: big shells of locks, the shading and the highlights painted in,
a Lambert light on top. These hairstyles follow the same recipe, in the kawaii style of the
game, and are original designs:

  - a cap (calotte) laid on the skull, which also rebuilds the back of the head (the face model
    is only a front mask), cut to the hairline of the style;
  - clusters of curls: small low-poly domes (6 sides, 18 triangles) laid on the cap like
    shingles, each one textured with a painted cluster of 3 to 5 curls;
  - hanging ringlets: 5-sided tubes whose radius swells and narrows once per coil, with the
    coil painted as diagonal bands;
  - puffs (buns, afro puffs), bunches (pigtails, ponytail) with their hair ties, bows, ahoge.

Everything is built in the space of the head bone of a reference character (REF), around a
head envelope that holds the face of every character once fitted on REF (same fit as the
viewer's headFit: crown on crown, crown-to-eyes, width, depth), so the cap never goes into a
face and always covers the top edge of the face mask. Hanging parts are kept off the body
(behind the back and the shoulders). The cap and the curls are skinned to "Bip01_Head"; the
hanging parts blend from the head to their own bones ("Curl_*"), which the viewer swings.

Usage: python -I tools/curly_hair.py viewer/manifest.json
Writes data/hair/curly/<id>.glb, <id>_hair.png, curly_ties.png, index.json and _sheet.png.
"""
import json
import math
import os
import struct
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

sys.path.insert(0, os.path.dirname(__file__))
from nail_masks import load_glb  # noqa: E402
from hair_variants import positions  # noqa: E402

OUT = "data/hair/curly"
REF = "female"  # Hana: the hairstyles are modelled on her head, the viewer fits them on the others
D2R = math.pi / 180

# ---------------------------------------------------------------- head fit (= headFit in main.js)


def head_fit(a, b):
    """4x4 matrix taking the head-bone space of head a to the one of head b (heads.json)."""
    A, B = a["skull"], b["skull"]
    if a.get("eye") is not None and b.get("eye") is not None:
        su0 = (b["eye"] - B["crown"]) / (a["eye"] - A["crown"])
    else:
        su0 = (b["chin"] - B["crown"]) / (a["chin"] - A["crown"])
    ss0 = B["half"] / A["half"]
    sf0 = (b["front"] - B["back"]) / (a["front"] - A["back"])
    mean = (su0 * ss0 * sf0) ** (1 / 3)
    k = lambda v: min(max(v, mean * 0.9), mean * 1.1) * 1.03  # noqa: E731
    za, zb = (a["front"] + A["back"]) / 2, (b["front"] + B["back"]) / 2
    lift = 0.015 * (b["chin"] - B["crown"])
    T1, S, T0 = np.eye(4), np.diag([k(su0), k(ss0), k(sf0), 1.0]), np.eye(4)
    T1[:3, 3] = [B["crown"] - lift, 0, zb]
    T0[:3, 3] = [-A["crown"], 0, -za]
    return T1 @ S @ T0


# Design space: x = side, y = up, z = front (head-bone space: X = -up, Y = side, Z = front).
def to_design(q):
    return np.c_[q[:, 1], -q[:, 0], q[:, 2]]


def to_bone(p):
    return np.c_[-p[:, 1], p[:, 0], p[:, 2]]


def sph(phi, th):
    """unit direction: phi = 0 front (+z), 90 = side (+x); th = elevation (degrees)"""
    p, t = np.asarray(phi) * D2R, np.asarray(th) * D2R
    return np.stack([np.sin(p) * np.cos(t), np.sin(t), np.cos(p) * np.cos(t)], -1)


def smooth(t):
    t = np.clip(t, 0, 1)
    return t * t * (3 - 2 * t)


# ---------------------------------------------------------------- reference head


class Head:
    """Skull of REF (ellipsoid from heads.json) grown to hold every character's face."""

    NP, NT = 72, 45  # envelope grid: 5 degrees in azimuth, 4 in elevation

    def __init__(self, manifest, heads, root):
        disk = lambda u: os.path.normpath(os.path.join(root, u))  # noqa: E731
        ref = heads[REF]
        sk = ref["skull"]
        self.ref = ref
        self.crown = -sk["crown"]
        self.eye = -ref["eye"]
        self.face_top = -ref["top"]
        self.rx, self.ry, self.rz = sk["half"] * 1.0, 0.86, 0.70
        self.C = np.array([0.0, self.crown - self.ry, sk["back"] + self.rz])
        env = np.zeros((self.NP, self.NT))
        top = np.full(self.NP, -90.0)  # highest elevation of a face vertex in each column
        for c in manifest["characters"]:
            h = heads.get(c["folder"])
            if not h or not h.get("skull"):
                continue
            j, data = load_glb(disk(c["base"]["fc"]["glb"]))
            _, prims = positions(j, data)
            q = np.concatenate([p for _, p, _ in prims])
            F = np.linalg.inv(head_fit(ref, h))
            p = to_design((np.c_[q, np.ones(len(q))] @ F.T)[:, :3]) - self.C
            r = np.linalg.norm(p, axis=1)
            phi = np.degrees(np.arctan2(p[:, 0], p[:, 2]))
            th = np.degrees(np.arcsin(np.clip(p[:, 1] / np.maximum(r, 1e-9), -1, 1)))
            ip = ((phi + 180) / 360 * self.NP).astype(int) % self.NP
            it = np.clip(((th + 90) / 180 * self.NT).astype(int), 0, self.NT - 1)
            np.maximum.at(env, (ip, it), r)
            np.maximum.at(top, ip, th)
        # dilate one cell (vertices are sparse on a low-poly face) and smooth the top line
        d = env.copy()
        for dp in (-1, 0, 1):
            for dt in (-1, 0, 1):
                d = np.maximum(d, np.roll(np.roll(env, dp, 0), dt, 1))
        self.env = d
        t = np.maximum(top, np.roll(top, 1))
        self.top = np.maximum(t, np.roll(top, -1))
        # body: kept clear of hanging hair (from the torsos of every character, see clear_body)
        self.back = -0.6

    def ell(self, d):
        """radius of the skull ellipsoid along unit directions d (from C)"""
        return 1 / np.sqrt((d[..., 0] / self.rx) ** 2 + (d[..., 1] / self.ry) ** 2 + (d[..., 2] / self.rz) ** 2)

    def radius(self, d):
        d = np.asarray(d, float)
        phi = np.degrees(np.arctan2(d[..., 0], d[..., 2]))
        th = np.degrees(np.arcsin(np.clip(d[..., 1], -1, 1)))
        # bilinear lookup in the envelope
        fp = (phi + 180) / 360 * self.NP - 0.5
        ft = np.clip((th + 90) / 180 * self.NT - 0.5, 0, self.NT - 1.001)
        p0, t0 = np.floor(fp).astype(int), np.floor(ft).astype(int)
        a, b = fp - p0, ft - t0
        E = self.env
        e = ((1 - a) * (1 - b) * E[p0 % self.NP, t0] + a * (1 - b) * E[(p0 + 1) % self.NP, t0]
             + (1 - a) * b * E[p0 % self.NP, t0 + 1] + a * b * E[(p0 + 1) % self.NP, t0 + 1])
        return np.maximum(self.ell(d), e * 1.04)

    def face_top_at(self, phi):
        """highest elevation of a face in this column (-90 where no face): hair must cover it"""
        i = (((np.asarray(phi) + 180) / 360 * self.NP).astype(int)) % self.NP
        return self.top[i]

    def surface(self, phi, th, k=1.0):
        d = sph(phi, th)
        return self.C + d * (self.radius(d) * k)[..., None]

    def elev(self, y, z=0.65):
        """elevation (seen from C) of a point at height y in front of the face"""
        return math.degrees(math.atan2(y - self.C[1], z - self.C[2]))


def clear_body(p, r, head):
    """push hanging points off the body: below the jaw, the neck, the shoulders and the back
    stay in front of z = head.back; hair there goes behind the back (and the shoulders)."""
    p = p.copy()
    y, x = p[:, 1], np.abs(p[:, 0])
    # depth of the body at this height: 0 at the chin (head stays free), full below
    k = smooth((0.15 - y) / 0.45)
    w = smooth((1.45 + r - x) / 0.35)  # shoulders end around |x| = 1.45
    limit = head.back - r - 0.04
    over = np.maximum(p[:, 2] - limit, 0)
    p[:, 2] -= over * k * w
    return p


# ---------------------------------------------------------------- mesh building


class Mesh:
    """one primitive: positions, uvs, triangles, skin weights {bone: weight}"""

    def __init__(self, part, mat):
        self.part, self.mat = part, mat
        self.P, self.UV, self.T, self.S = [], [], [], []

    def add(self, P, UV, T, skin):
        o = len(self.P)
        self.P.extend(np.asarray(P, float).tolist())
        self.UV.extend(np.asarray(UV, float).tolist())
        self.T.extend((np.asarray(T, int) + o).tolist())
        self.S.extend(skin)

    @property
    def tris(self):
        return len(self.T)


def normals(P, T):
    P, T = np.asarray(P), np.asarray(T)
    n = np.zeros_like(P)
    fn = np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]])
    for k in range(3):
        np.add.at(n, T[:, k], fn)
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)


# texture atlas (fractions of the texture): cap, curl clusters, ringlet strip
CAP = (0.0, 0.0, 0.75, 0.5)
DISCS = [(0.125 + 0.25 * i, 0.625 + 0.25 * j, 0.118) for j in range(2) for i in range(3)]
STRIP = (0.76, 0.0, 0.99, 1.0)
COILS_IN_STRIP = 12


SK = 1.22  # cap uv: v = (1 - s) / SK, the part beyond 1 / SK is the skirt (wavy locks, cut out)


def puff(s):
    """volume profile from the hairline (0) to the crown (1): rises and stays full on top,
    so the mass reads as one round bun, never a peak"""
    return 0.35 + 0.65 * math.sin(math.pi / 2 * min(1.0, max(s, 0) * 1.25 + 0.1))


def cap(head, st, mesh):
    """the calotte: a lat-long shell from the hairline (per column) to the crown"""
    NC, NR = st.get("cols", 16), st.get("rows", 5)
    vol = st.get("vol", 0.08) + 0.06  # one smooth puffy mass (kawaii)
    phis = np.linspace(-180, 180, NC + 1)
    bottom = st["line"](phis)
    # cover the top edge of every face mask (a hole shows the inside of the head otherwise)
    ft = head.face_top_at(phis)
    bottom = np.where(ft > -80, np.minimum(bottom, ft - 6), bottom)
    rows = np.r_[-1.0, np.array(st.get("rings", [0.0, 0.18, 0.4, 0.64, 0.86]))[:NR]]
    NR = len(rows)
    P, UV = [], []
    for i, phi in enumerate(phis):
        for s in rows:
            th = bottom[i] + (90 - bottom[i]) * max(s, 0)
            d = sph(phi, th)
            r = head.radius(d)
            if s < 0:  # skirt: wavy locks below the hairline, longer at the sides and back
                fr = smooth((abs(phi) - 40) / 50)
                ln = (0.06 + 0.18 * fr) * st.get("skirt", 1.0)
                d = sph(phi, th - (90 - bottom[i]) * ln)
                r = head.radius(sph(phi, th)) * (1.06 + 0.03 * fr + 0.025 * math.sin(phi * D2R * 9))
            # puffiness: more on the upper sides than at the hairline
            bump = vol * puff(s)
            r = r * (1 + st.get("thick", 0.05) + bump * st.get("side", lambda p: 1)(phi))
            P.append(head.C + d * r)
            u = CAP[0] + (CAP[2] - CAP[0]) * (phi + 180) / 360
            v = CAP[1] + (CAP[3] - CAP[1]) * (1 - max(s, 1 - SK)) / SK
            UV.append((u, v))
    T = []
    for i in range(NC):
        for k in range(NR - 1):
            a, b = i * NR + k, (i + 1) * NR + k
            T += [(a, b, b + 1), (a, b + 1, a + 1)]
    # crown: one vertex per column (keeps the uv seam clean)
    # crown: a little above the mean radius of the last ring, so the top is round (no peak)
    last = np.array([P[i * NR + NR - 1] for i in range(NC)])
    crown = head.C + np.array([0, 1.0, 0]) * np.linalg.norm(last - head.C, axis=1).mean() * 1.03
    base = len(P)
    for i, phi in enumerate(phis[:-1]):
        P.append(crown)
        UV.append((CAP[0] + (CAP[2] - CAP[0]) * (phi + 180 + 180 / NC) / 360, CAP[1] + 0.004))
        a, b = i * NR + NR - 1, (i + 1) * NR + NR - 1
        T.append((a, b, base + i))
    P = np.array(P)
    mesh.add(P, UV, T, [{"Bip01_Head": 1.0}] * len(P))
    return P


def frame_at(n, up_hint=(0, 1, 0)):
    n = n / np.linalg.norm(n)
    t = np.asarray(up_hint, float) - n * np.dot(up_hint, n)
    if np.linalg.norm(t) < 1e-4:
        t = np.array([0, 0, -1.0]) - n * np.dot((0, 0, -1.0), n)
    t /= np.linalg.norm(t)
    return n, t, np.cross(t, n)


def dome(mesh, c, n, up, a, h, disc, skin, sides=7, lip=0.25, b=None, prof=None):
    """a cluster of curls: a low dome on the surface at c (normal n), its 'up' toward the crown.
    a: half width, b: half length (along up), h: height; lip lifts the lower edge outward."""
    n, t, s = frame_at(n, up)
    b = b or a * 1.2
    # last ring: a flange whose texture is cut out by the mask into small curls (silhouette)
    # round, puffy profile: soft top, full shoulder, then the cut-out flange
    prof = prof or [(0.0, 1.0, 0.0), (0.5, 0.9, 0.33), (0.9, 0.5, 0.6), (1.05, -0.05, 0.76), (1.3, -0.25, 1.0)]  # (radial, height, uv radius)
    cu, cv, cr = disc
    P, UV = [], []
    for k, (rad, hh, ur) in enumerate(prof):
        cnt = 1 if rad == 0 else sides
        for j in range(cnt):
            al = 2 * math.pi * j / sides + (math.pi / sides if k % 2 == 0 else 0)
            ca, sa = math.cos(al), math.sin(al)
            lift = lip * h * max(0, -ca) * rad  # lower edge (away from the crown) stands out
            p = c + t * (b * rad * ca) + s * (a * rad * sa) + n * (h * hh + lift)
            P.append(p)
            UV.append((cu + cr * ur * sa, cv - cr * ur * ca))
    T = []
    ring = lambda k: 1 + (k - 1) * sides  # noqa: E731
    for j in range(sides):
        T.append((0, ring(1) + j, ring(1) + (j + 1) % sides))
    for k in range(1, len(prof) - 1):
        for j in range(sides):
            a0, a1 = ring(k) + j, ring(k) + (j + 1) % sides
            b0, b1 = ring(k + 1) + j, ring(k + 1) + (j + 1) % sides
            T += [(a0, b0, b1), (a0, b1, a1)]
    # orientation: outward
    P = np.array(P)
    T = np.array(T)
    fn = np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]])
    if np.dot(fn.sum(0), n) < 0:
        T = T[:, ::-1]
    mesh.add(P, UV, T, [skin] * len(P))


def tube_ringlet(mesh, centre, R, skin_of, sides=5, pinch=0.82, uv_off=0.0, coils=None, tip=True, flat=1.0):
    """a ringlet: a tube along `centre` swelling once per coil (2 rings a coil)"""
    centre = np.asarray(centre, float)
    seg = np.linalg.norm(np.diff(centre, axis=0), axis=1)
    L = seg.sum()
    acc = np.r_[0, np.cumsum(seg)] / max(L, 1e-9)
    nring = max(4, 2 * (coils or max(2, int(round(L / (R * 2.6))))))
    s = np.linspace(0, 1, nring + 1)
    C = np.stack([np.interp(s, acc, centre[:, k]) for k in range(3)], -1)
    T = np.gradient(C, axis=0)
    T /= np.maximum(np.linalg.norm(T, axis=1, keepdims=True), 1e-9)
    ref = np.array([0, 0, 1.0])
    P, UV, Tri, SK = [], [], [], []
    u0, u1 = STRIP[0], STRIP[2]
    dv = (STRIP[3] - STRIP[1]) / (2 * COILS_IN_STRIP)
    prev = None
    for i in range(nring + 1):
        t = T[i]
        e1 = np.cross(t, ref if abs(t[2]) < 0.9 else np.array([1.0, 0, 0]))
        e1 /= np.linalg.norm(e1)
        if prev is not None and np.dot(e1, prev) < 0:
            e1 = -e1
        prev = e1
        e2 = np.cross(t, e1)
        taper = 1 - 0.3 * smooth((s[i] - 0.75) / 0.25)  # round, sausage-like end (kawaii), not a spike
        r = R * (1 if i % 2 == 0 else pinch) * taper * (0.75 + 0.25 * min(1, s[i] * 8))
        tw = i * math.pi / sides  # each ring turned half a side: the coils wind
        v = (STRIP[1] + uv_off + i * dv) % 1.0 if False else STRIP[1] + ((uv_off + i * dv) % (STRIP[3] - STRIP[1]))
        for j in range(sides + 1):
            al = tw + 2 * math.pi * j / sides
            P.append(C[i] + e1 * (r * math.cos(al)) + e2 * (r * math.sin(al) * flat))
            UV.append((u0 + (u1 - u0) * j / sides, v))
            SK.append(skin_of(s[i]))
    W = sides + 1
    for i in range(nring):
        # uv v wraps inside the strip: a ring at the wrap gets its own copy, skipped here by
        # keeping coils <= COILS_IN_STRIP per wrap (the jump lands between two rings)
        if UV[(i + 1) * W][1] < UV[i * W][1]:
            continue
        for j in range(sides):
            a, b = i * W + j, (i + 1) * W + j
            Tri += [(a, b, b + 1), (a, b + 1, a + 1)]
    if tip:
        end = C[-1] + T[-1] * R * 0.55
        P.append(end)
        UV.append(((u0 + u1) / 2, UV[nring * W][1] + dv * 0.5))
        SK.append(skin_of(1.0))
        e = len(P) - 1
        for j in range(sides):
            Tri.append((nring * W + j, e, nring * W + j + 1))
    P = np.array(P)
    Tri = np.array(Tri)
    # outward: compare with the direction from the centre line
    mid = Tri[len(Tri) // 2]
    fn = np.cross(P[mid[1]] - P[mid[0]], P[mid[2]] - P[mid[0]])
    i0 = mid[0] // W
    if np.dot(fn, P[mid[0]] - C[min(i0, nring)]) < 0:
        Tri = Tri[:, ::-1]
    mesh.add(P, UV, Tri, SK)


def torus(mesh, c, axis, R, r, skin, seg=8, sides=3, uv=(0.5, 0.5)):
    n, t, s = frame_at(np.asarray(axis, float))
    P, UV, T = [], [], []
    for i in range(seg):
        a = 2 * math.pi * i / seg
        d = t * math.cos(a) + s * math.sin(a)
        for j in range(sides):
            b = 2 * math.pi * j / sides
            P.append(c + d * (R + r * math.cos(b)) + n * (r * math.sin(b)))
            UV.append((uv[0] + 0.4 * math.cos(b), uv[1] + 0.4 * (i % 2 - 0.5)))
    for i in range(seg):
        for j in range(sides):
            a0, a1 = i * sides + j, i * sides + (j + 1) % sides
            b0, b1 = ((i + 1) % seg) * sides + j, ((i + 1) % seg) * sides + (j + 1) % sides
            T += [(a0, b0, b1), (a0, b1, a1)]
    P, T = np.array(P), np.array(T)
    fn = np.cross(P[T[0, 1]] - P[T[0, 0]], P[T[0, 2]] - P[T[0, 0]])
    ctr = c + t * R
    if np.dot(fn, P[T[0, 0]] - ctr) < 0:
        T = T[:, ::-1]
    mesh.add(P, UV, T, [skin] * len(P))


def bow(mesh, c, axis, up, size, skin):
    """a ribbon bow: two flat loops and a knot, facing `axis` (back of the head)"""
    n, t, s = frame_at(np.asarray(axis, float), up)
    for sx in (-1, 1):
        # a loop: a flattened 4-sided tube on a small arc
        pts = []
        for k in range(7):
            a = math.pi * k / 6
            pts.append(c + s * sx * size * (0.15 + 0.85 * math.sin(a)) + t * size * 0.5 * math.cos(a) * 0.9)
        tube_ringlet(mesh, pts, size * 0.32, lambda _s: skin, sides=4, pinch=1.0, coils=3, tip=False, flat=0.35)
        # tails
        tails = [c, c + s * sx * size * 0.35 - t * size * 0.7, c + s * sx * size * 0.55 - t * size * 1.25]
        tube_ringlet(mesh, tails, size * 0.18, lambda _s: skin, sides=4, pinch=1.0, coils=2, tip=True, flat=0.3)
    torus(mesh, c + n * size * 0.05, n, size * 0.12, size * 0.1, skin, seg=5, sides=3)


# ---------------------------------------------------------------- hairstyles


def line(front, temple, side, nape, back, scallop=0.0, n=9, phase=0.0):
    """hairline: elevation (degrees) of the bottom of the cap as a function of the azimuth"""
    ks = np.array([0, 40, 75, 125, 180.0])
    vs = np.array([front, temple, side, nape, back], float)

    def f(phi):
        a = np.abs(np.asarray(phi, float))
        th = np.interp(a, ks, vs)
        # fringe tips: scallops on the front half only
        if scallop:
            th = th - scallop * (0.5 + 0.5 * np.cos(np.radians(phi) * n + phase)) * smooth((70 - a) / 30)
        return th
    return f


STYLES = {}


def style(sid, fr, gender, tex, **kw):
    STYLES[sid] = dict(id=sid, fr=fr, gender=gender, tex=tex, **kw)


# Women
style("f_bob", "Carré bouclé gonflé", "f", 256, curl=0.9, seed=11,
      line=line(14, 4, -22, -38, -40, scallop=7, n=11), vol=0.16, thick=0.06,
      domes=dict(n=34, a=(0.2, 0.27), s=(0.05, 0.9)), fringe=dict(n=7, span=62, a=0.16),
      bob=dict(n=13, len=0.75, R=0.15, span=(55, 180)), ahoge=True)
style("f_mid", "Boucles mi-longues, raie sur le côté", "f", 256, curl=1.0, seed=12,
      line=line(16, 2, -24, -40, -42, scallop=5, n=7, phase=1.2), vol=0.12, thick=0.05,
      side=lambda p: 1 + 0.25 * np.tanh(np.asarray(p) / 40),
      domes=dict(n=30, a=(0.19, 0.25), s=(0.08, 0.92), part=25), fringe=dict(n=5, span=55, a=0.17, sweep=0.35),
      ringlets=[dict(bone="Curl_L", phis=[70, 95], th=-12, len=1.25, R=0.14),
                dict(bone="Curl_R", phis=[-70, -95], th=-12, len=1.25, R=0.14),
                dict(bone="Curl_B", phis=[120, 145, 165, -165, -145, -120], th=-20, len=1.35, R=0.15)])
style("f_ringlets", "Longues anglaises", "f", 256, curl=1.15, seed=13,
      line=line(18, 6, -16, -36, -40, scallop=6, n=9), vol=0.1, thick=0.05,
      domes=dict(n=24, a=(0.19, 0.24), s=(0.15, 0.92)), fringe=dict(n=6, span=58, a=0.15),
      ringlets=[dict(bone="Curl_L", phis=[64, 90, 118], th=-4, len=2.4, R=0.18, coils=6),
                dict(bone="Curl_R", phis=[-64, -90, -118], th=-4, len=2.4, R=0.18, coils=6),
                dict(bone="Curl_B", phis=[150, -150], th=-14, len=2.2, R=0.19, coils=6)])
style("f_pigtails", "Couettes bouclées hautes", "f", 256, curl=1.0, seed=14,
      line=line(20, 6, -18, -38, -42, scallop=6, n=9), vol=0.05, thick=0.045,
      domes=dict(n=16, a=(0.17, 0.22), s=(0.1, 0.9), step=42), fringe=dict(n=5, span=58, a=0.17),
      bunches=[dict(bone="Tail_L", phi=95, th=38, dir=(1.0, 0.25, -0.35), n=4, len=1.25, R=0.16, coils=3),
               dict(bone="Tail_R", phi=-95, th=38, dir=(-1.0, 0.25, -0.35), n=4, len=1.25, R=0.16, coils=3)],
      ties="elastic")
style("f_ponytail", "Queue de cheval bouclée haute", "f", 256, curl=1.0, seed=15,
      line=line(22, 8, -16, -36, -40, scallop=5, n=9), vol=0.04, thick=0.04,
      domes=dict(n=18, a=(0.17, 0.22), s=(0.12, 0.85)), fringe=dict(n=6, span=60, a=0.15),
      bunches=[dict(bone="Tail", phi=180, th=40, dir=(0, 0.45, -1.0), n=5, len=1.75, R=0.17, coils=4)],
      ringlets=[dict(bone="Curl_L", phis=[68], th=2, len=0.8, R=0.11), dict(bone="Curl_R", phis=[-68], th=2, len=0.8, R=0.11)],
      ties="bow")
style("f_puffs", "Macarons bouclés", "f", 256, curl=0.9, seed=16,
      line=line(16, 4, -18, -38, -42, scallop=6, n=9), vol=0.05, thick=0.045,
      domes=dict(n=16, a=(0.17, 0.22), s=(0.1, 0.85)), fringe=dict(n=6, span=60, a=0.15),
      puffs=[dict(phi=62, th=46, r=0.52, n=7), dict(phi=-62, th=46, r=0.52, n=7)],
      ringlets=[dict(bone="Curl_L", phis=[66], th=0, len=0.95, R=0.12), dict(bone="Curl_R", phis=[-66], th=0, len=0.95, R=0.12)],
      ties="elastic")
style("f_afro", "Afro rond volumineux", "f", 256, curl=0.8, seed=17,
      line=line(24, 6, -24, -40, -44, scallop=5, n=13), vol=0.55, thick=0.08,
      domes=dict(n=58, a=(0.24, 0.31), s=(0.02, 0.95)), fringe=dict(n=8, span=64, a=0.18))
style("f_halfup", "Demi-queue bouclée", "f", 256, curl=1.05, seed=18,
      line=line(16, 4, -16, -36, -40, scallop=6, n=9), vol=0.08, thick=0.05,
      domes=dict(n=19, a=(0.18, 0.24), s=(0.12, 0.9), step=42), fringe=dict(n=6, span=58, a=0.15),
      puffs=[dict(phi=180, th=36, r=0.33, n=6)],
      ringlets=[dict(bone="Curl_L", phis=[70], th=-6, len=1.3, R=0.14),
                dict(bone="Curl_R", phis=[-70], th=-6, len=1.3, R=0.14),
                dict(bone="Curl_B", phis=[130, 162, -162, -130], th=-18, len=1.9, R=0.16, coils=4)],
      ties="bow_small")
# Men
style("m_short", "Boucles courtes serrées", "m", 128, curl=0.7, seed=21,
      line=line(30, 18, -2, -30, -38, scallop=3, n=9), vol=0.06, thick=0.035, rows=4,
      side=lambda p: 0.4 + 0.6 * (1 - np.abs(np.sin(np.radians(p)))),
      domes=dict(n=24, a=(0.14, 0.17), s=(0.1, 0.95), h=0.5, step=44), curls=[(0.12, 1.0), (0.58, 0.6)], fringe=dict(n=4, span=40, a=0.14, low=0.6))
style("m_messy", "Boucles en bataille", "m", 128, curl=0.95, seed=22,
      line=line(22, 8, -12, -34, -40, scallop=6, n=8, phase=0.7), vol=0.12, thick=0.045,
      domes=dict(n=28, a=(0.18, 0.24), s=(0.1, 0.92), jitter=0.5), fringe=dict(n=5, span=50, a=0.17, sweep=0.5, low=0.3),
      bob=dict(n=12, len=0.42, R=0.11, span=(50, 180)), ahoge=True)
style("m_afro", "Afro court arrondi", "m", 128, curl=0.75, seed=23,
      line=line(28, 12, -10, -34, -40, scallop=3, n=11), vol=0.26, thick=0.06,
      domes=dict(n=40, a=(0.2, 0.25), s=(0.02, 0.95)), fringe=dict(n=5, span=50, a=0.15, low=0.6))
style("m_surfer", "Boucles mi-longues de surfeur", "m", 128, curl=1.0, seed=24,
      line=line(18, 4, -22, -40, -44, scallop=6, n=7, phase=0.4), vol=0.1, thick=0.05,
      domes=dict(n=26, a=(0.19, 0.25), s=(0.08, 0.9)), fringe=dict(n=5, span=55, a=0.17, sweep=-0.3),
      bob=dict(n=11, len=0.85, R=0.14, span=(60, 180)))
style("m_bun", "Petit chignon bouclé", "m", 128, curl=0.9, seed=25,
      line=line(24, 10, -14, -36, -42, scallop=4, n=9), vol=0.03, thick=0.04,
      domes=dict(n=14, a=(0.16, 0.21), s=(0.15, 0.85)), fringe=dict(n=4, span=40, a=0.14, low=0.7),
      puffs=[dict(phi=180, th=50, r=0.34, n=7)],
      ringlets=[dict(bone="Curl_L", phis=[60], th=4, len=0.75, R=0.1), dict(bone="Curl_R", phis=[-60], th=4, len=0.75, R=0.1)],
      ties="elastic")
style("m_taper", "Coupe taper bouclée", "m", 128, curl=0.75, seed=26,
      line=line(28, 14, -10, -34, -40, scallop=3, n=9), vol=0.02, thick=0.03, rows=5,
      side=lambda p: 0.2 + 0.8 * (1 - np.abs(np.sin(np.radians(p)))) ** 2,
      domes=dict(n=18, a=(0.15, 0.19), s=(0.55, 0.97), step=40), curls=[(0.62, 0.9)], fringe=dict(n=4, span=36, a=0.15, low=0.75),
      taper=True, skirt=0.3)


# ---------------------------------------------------------------- build one hairstyle


def build(sid, head):
    st = STYLES[sid]
    rng = np.random.default_rng(st["seed"])
    top = Mesh("top", "hair")
    hang = Mesh("hang", "hair")
    ties = Mesh("top", "ties")
    ties_hang = Mesh("hang", "ties")
    bones = {}  # name -> (parent, design position)
    HEAD = {"Bip01_Head": 1.0}

    def chain(name, root, end):
        """two bones from root toward end; skin weight along the lock (s = 0 root .. 1 tip)"""
        mid = root + (end - root) * 0.5
        bones[name + "_1"] = ("Bip01_Head", root)
        bones[name + "_2"] = (name + "_1", mid)

        def skin(s):
            w1 = smooth(s / 0.35)  # root held by the head
            w2 = smooth((s - 0.45) / 0.4) * w1
            return {"Bip01_Head": 1 - w1, name + "_1": w1 - w2, name + "_2": w2}
        return skin

    capP = cap(head, st, top)
    line_f = st["line"]
    thick = 1 + st.get("thick", 0.05)

    def on_cap(phi, s, out=0.0):
        """point on the cap surface at azimuth phi, fraction s from the hairline to the crown"""
        b = float(line_f(np.array([phi]))[0])
        ft = float(head.face_top_at(np.array([phi]))[0])
        if ft > -80:
            b = min(b, ft - 6)
        th = b + (90 - b) * s
        d = sph(phi, th)
        vol = st.get("vol", 0.08) + 0.06
        bump = vol * puff(s)
        sd = st.get("side", lambda p: 1)(phi)
        r = head.radius(d) * (thick + bump * float(sd)) + out
        return head.C + d * r, d, th

    # curls only on the silhouette: a ring of round puffs along the hairline (sides and back),
    # the top stays one smooth puffy mass (kawaii: clean shape, curly outline). Afros get a
    # second ring higher up.
    dm = st["domes"]
    big = st.get("vol", 0.08) >= 0.25
    rings = st.get("curls") or ([(0.1, 1.0), (0.5, 0.75)] if big else [])
    for s_r, k_n in rings:
        front = not big and s_r < 0.3
        span = 360 - (2 * 58 if front else 0)
        cnt = max(5, int(round(span / dm.get("step", 34) * k_n)))
        for i in range(cnt):
            phi = 58 + span * (i + 0.5) / cnt if front else -180 + 360 * (i + 0.5) / cnt
            phi = ((phi + 180) % 360) - 180
            if dm.get("part") and abs(phi - dm["part"]) < 7 and s_r > 0.4:
                continue
            phi += rng.uniform(-1, 1) * 6 * dm.get("jitter", 0.25)
            sr = max(dm["s"][0], s_r) + rng.uniform(-0.03, 0.03)
            if big and s_r < 0.3 and abs(phi) < 70:
                sr += 0.2 * (1 - abs(phi) / 70)  # afro front: the curls frame the forehead, off the eyes
            p, d, th = on_cap(phi, sr, -0.03)
            a = rng.uniform(*dm["a"]) * 1.45
            n_ = (p - head.C) / np.linalg.norm(p - head.C)
            dome(top, p, n_, (0, 1, 0) if th < 80 else (0, 0, -1), a, a * dm.get("h", 0.62) * 0.75,
                 DISCS[rng.integers(0, 4)], HEAD, lip=0.3)

    # fringe: pointed panels (like the game's bangs) from the front of the cap down to just
    # above the eyebrows; textured with the cap's own strands, their tips cut by its mask
    fg = st["fringe"]
    brow = head.elev(head.eye + 0.22 * (head.face_top - head.eye)) + 4 + 14 * fg.get("low", 0)
    nf = 0 if big else fg["n"]
    w = 2 * fg["span"] / max(nf, 1) * 1.35
    for k in range(nf):
        f = (k + 0.5) / nf - 0.5
        phi0 = f * 2 * fg["span"]
        sweep = fg.get("sweep", 0) * 22 + f * 10 + (7 if k % 2 else -7) * st["curl"]
        b0 = float(line_f(np.array([phi0]))[0])
        ft = float(head.face_top_at(np.array([phi0]))[0])
        if ft > -80:
            b0 = min(b0, ft - 6)
        tip_th = brow + abs(f) * 16 + rng.uniform(-2, 2)
        s_root, s_tip = 0.42, (tip_th - b0) / (90 - b0)
        cols, rows = 2, 4
        P, UV, T = [], [], []
        for r_ in range(rows + 1):
            g_ = r_ / rows
            sv = s_root + (s_tip - s_root) * g_
            for c_ in range(cols + 1):
                ph = phi0 + sweep * math.sin(g_ * math.pi * 0.9) + (c_ / cols - 0.5) * w * (1 - 0.5 * g_)
                q, d, th = on_cap(ph, sv, 0.02 + 0.05 * math.sin(math.pi * min(1, g_ * 1.2)))
                if c_ != cols // 2:
                    q = q - d * 0.02 * g_  # thinner at the edges: a lock, not a slab
                P.append(q)
                uu = CAP[0] + (CAP[2] - CAP[0]) * ((ph + 180) % 360) / 360
                vv = CAP[1] + (CAP[3] - CAP[1]) * min(1.0, (1 - s_root) / SK + (1 - (1 - s_root) / SK) * g_)
                UV.append((uu, vv))
        for r_ in range(rows):
            for c_ in range(cols):
                i0 = r_ * (cols + 1) + c_
                T += [(i0, i0 + cols + 1, i0 + cols + 2), (i0, i0 + cols + 2, i0 + 1)]
        P = np.array(P)
        Tn = np.array(T)
        fn = np.cross(P[Tn[:, 1]] - P[Tn[:, 0]], P[Tn[:, 2]] - P[Tn[:, 0]]).sum(0)
        if np.dot(fn, P.mean(0) - head.C) < 0:
            Tn = Tn[:, ::-1]
        top.add(P, UV, [tuple(x) for x in Tn], [HEAD] * len(P))

    # ringlets: rows of hanging locks, each group on its own bones
    for g in st.get("ringlets", []):
        roots = []
        for phi in g["phis"]:
            p, d, th = on_cap(phi, max(0.02, (g["th"] - float(line_f(np.array([phi]))[0])) / 120), -0.06)
            roots.append((phi, p, d))
        ends = []
        for phi, p, d in roots:
            ln = g["len"]
            path = lock_path(head, p, d, ln, g["R"], phi)
            # short side locks end above the shoulders (else clear_body bends them back flat)
            while ln < 1.1 and abs(phi) < 120 and path[:, 1].min() < 0.12 and ln > 0.4:
                ln -= 0.05
                path = lock_path(head, p, d, ln, g["R"], phi)
            ends.append(path)
        mid_root = np.mean([e[0] for e in ends], 0)
        mid_end = np.mean([e[-1] for e in ends], 0)
        skin = chain(g["bone"], mid_root, mid_end)
        for k, pts in enumerate(ends):
            tube_ringlet(hang, pts, g["R"] * rng.uniform(0.9, 1.1), skin, coils=g.get("coils"), uv_off=rng.uniform(0, 0.5))

    # curly bob: a ring of short locks all round the sides and back, held by the head
    if st.get("bob"):
        bb = st["bob"]
        lo, hi = bb["span"]
        phis = np.linspace(lo, hi, bb["n"] // 2 + 1)
        phis = np.r_[phis, -phis[:-1] if hi >= 180 else -phis]
        for i, phi in enumerate(phis):
            p, d, th = on_cap(phi, 0.03, -0.05)
            ln = bb["len"] * rng.uniform(0.85, 1.1)
            # in front of the back, a lock must end above the shoulders (y > 0.05)
            if abs(phi) < 140:
                ln = min(ln, max(0.3, p[1] - 0.05))
            pts = lock_path(head, p, d, ln, bb["R"], phi, out=0.35)
            tube_ringlet(top, pts, bb["R"] * rng.uniform(0.9, 1.1), lambda s: HEAD, coils=2, uv_off=rng.uniform(0, 0.5))

    # puffs (buns, afro puffs): a low-poly ball covered with clusters
    for k, pf in enumerate(st.get("puffs", [])):
        p, d, th = on_cap(pf["phi"], (pf["th"] + 40) / 130, 0)
        c = p + d * pf["r"] * 0.55
        ball(top, c, pf["r"], DISCS, rng, pf["n"], HEAD)
        if st.get("ties"):
            axis = (c - p) / np.linalg.norm(c - p)
            torus(ties, p + axis * pf["r"] * 0.05, axis, pf["r"] * 0.55, 0.05, HEAD, seg=8, sides=3)
            if st["ties"] == "bow_small":
                bow(ties, p + axis * 0.05 - np.array([0, pf["r"] * 0.55, 0]), axis, (0, 1, 0), 0.26, HEAD)

    # bunches (pigtails, ponytail): tied locks springing out of a tie
    for b in st.get("bunches", []):
        p, d, th = on_cap(b["phi"], (b["th"] + 40) / 130, 0.0)
        out = np.asarray(b["dir"], float)
        out /= np.linalg.norm(out)
        knot = p + out * 0.12
        ball(top, knot + out * 0.1, 0.26, DISCS, rng, 5, HEAD)
        ends = []
        for i in range(b["n"]):
            a = 2 * math.pi * i / b["n"]
            n_, t_, s_ = frame_at(out)
            root = knot + out * 0.15 + (t_ * math.cos(a) + s_ * math.sin(a)) * 0.13
            spread = (t_ * math.cos(a) + s_ * math.sin(a)) * 0.25
            ends.append(hang_path(head, root, out * 0.55 + spread, b["len"] * rng.uniform(0.85, 1.05), b["R"]))
        skin = chain(b["bone"], np.mean([e[0] for e in ends], 0), np.mean([e[-1] for e in ends], 0))
        for pts in ends:
            tube_ringlet(hang, pts, b["R"] * rng.uniform(0.9, 1.1), skin, coils=b.get("coils"), uv_off=rng.uniform(0, 0.5))
        if st.get("ties") == "bow":
            bow(ties, knot + out * 0.08, out, (0, 1, 0), 0.32, HEAD)
        torus(ties, knot + out * 0.06, out, 0.13, 0.05, HEAD, seg=8, sides=3)

    # ahoge: one springy curl standing up on the crown
    if st.get("ahoge"):
        p, d, th = on_cap(15, 0.97, -0.04)
        pts = [p, p + np.array([0, 0.22, 0.05]), p + np.array([0.04, 0.38, 0.16]), p + np.array([0.02, 0.36, 0.3]),
               p + np.array([-0.02, 0.26, 0.3])]
        tube_ringlet(top, pts, 0.075, lambda s: HEAD, sides=5, pinch=0.85, coils=2)

    return [m for m in (top, hang, ties, ties_hang) if m.tris], bones


def lock_path(head, p, d, length, R, phi, out=0.25):
    """a lock hanging from p: leaves the head along d, then falls, kept off the head and body"""
    return hang_path(head, p, d * out * 0.6 + np.array([0, -0.6, 0]), length, R)


def hang_path(head, root, v0, length, R, k=9):
    pts = [np.asarray(root, float)]
    v = np.asarray(v0, float)
    step = length / k
    for i in range(k):
        v = v * 0.55 + np.array([0, -1.0, 0]) * 0.7
        v /= np.linalg.norm(v)
        q = pts[-1] + v * step
        # keep outside the head (radius along the direction) with the lock's thickness
        rel = q - head.C
        dist = np.linalg.norm(rel)
        need = head.radius(rel / dist) * 1.06 + R
        if dist < need:
            q = head.C + rel / dist * need
        q = clear_body(q[None], R, head)[0]
        v = (q - pts[-1]) / max(np.linalg.norm(q - pts[-1]), 1e-9)
        pts.append(q)
    return np.array(pts)


def ball(mesh, c, r, discs, rng, n, skin):
    """a puff: a low-poly ball (8 x 5) under n clusters"""
    NS, NR = 8, 5
    P, UV, T = [], [], []
    du, dv, dr = discs[5]
    for i in range(NR + 1):
        th = math.pi * i / NR
        for j in range(NS + 1):
            a = 2 * math.pi * j / NS
            d = np.array([math.sin(th) * math.cos(a), math.cos(th), math.sin(th) * math.sin(a)])
            P.append(c + d * r * 0.9)
            UV.append((du + dr * 0.95 * (i / NR) * math.cos(a), dv + dr * 0.95 * (i / NR) * math.sin(a)))
    for i in range(NR):
        for j in range(NS):
            a, b = i * (NS + 1) + j, (i + 1) * (NS + 1) + j
            if i == 0:
                T.append((a, b + 1, b))
            elif i == NR - 1:
                T.append((a, a + 1, b))
            else:
                T += [(a, a + 1, b + 1), (a, b + 1, b)]
    mesh.add(np.array(P), UV, T, [skin] * len(P))
    ga = math.pi * (3 - math.sqrt(5))
    for i in range(n):
        y = 1 - 2 * (i + 0.5) / n
        rr = math.sqrt(1 - y * y)
        d = np.array([math.cos(i * ga) * rr, y * 0.95 + 0.05, math.sin(i * ga) * rr])
        d /= np.linalg.norm(d)
        a = r * rng.uniform(0.42, 0.52)
        dome(mesh, c + d * r * 0.86, d, (0, 1, 0) if abs(d[1]) < 0.9 else (0, 0, -1), a, a * 0.6, discs[rng.integers(0, 4)], skin, lip=0.2, sides=6)


# ---------------------------------------------------------------- texture painting
# Light greys, so the viewer's hair colour (and the colourway) takes them: 2-3 shading tones,
# dark lines between the clusters, a bent highlight ("angel ring") following the curls, a few
# strand strokes. Painted at 4x then reduced, like a hand-painted 128/256 texture.

DEEP, SHADE, BASE, LIGHT, HIGH = 92, 122, 160, 200, 228


def wavy(x, n, amp, ph):
    """scalloped boundary: round bumps (curls) along x in 0..1"""
    return amp * np.abs(np.sin(np.pi * (x * n + ph)))


def strands(rng, x, n, smooth_k=2):
    """a strand profile: n random strand tones across x (0..1, wraps), smoothed a little and
    sampled linearly; values about -1..1"""
    prof = rng.normal(0, 1, n)
    for _ in range(smooth_k):
        prof = (prof + np.roll(prof, 1) + np.roll(prof, -1)) / 3
    prof /= max(np.abs(prof).max(), 1e-6)
    q = (x % 1.0) * n
    i0 = np.floor(q).astype(int) % n
    f = q - np.floor(q)
    return prof[i0] * (1 - f) + prof[(i0 + 1) % n] * f


def paint_texture(st, S):
    """Painted like the game's own hair sheets (C_HAIR_02, G_HAIR_14, the afro TAK): strands
    drawn along the flow of the hair, a dark root, a light band (angel ring) broken by the
    strands, darker tips; the hairline ends in wavy pointed locks cut by the mask. Ball
    pieces get a fuzzy curly texture with a ragged outline, like the game's afro. The
    curlier the style, the more the strands wave. Painted at 4x, then reduced."""
    k = 4
    W = S * k
    rng = np.random.default_rng(st["seed"] * 7 + 1)
    curl = st["curl"]
    yy, xx = np.mgrid[0:W, 0:W].astype(np.float32)
    a = np.full((W, W), BASE, np.float32)
    mask = np.full((W, W), 255, np.float32)  # cut-out (game *_mask)

    # cap: u = azimuth, v = crown (0) -> hairline (1 / SK) -> tips (1)
    x0, y0, x1, y1 = [c * W for c in CAP]
    m = (xx >= x0) & (xx < x1) & (yy >= y0) & (yy < y1)
    u = (xx - x0) / (x1 - x0)
    v = (yy - y0) / (y1 - y0)
    wave = 0.012 * curl * np.sin(2 * np.pi * (v * (2.5 + 2 * curl)) + u * 40)  # strands wave
    su = u + wave
    t = BASE - 30 * (1 - smooth(v / 0.2))  # dark root at the crown / parting
    hv = 0.34 + 0.03 * np.sin(2 * np.pi * u * 9)
    band = np.exp(-((v - hv) / 0.075) ** 2)
    sA = strands(rng, su, 70)
    sB = strands(rng, su * 1.0 + 0.37, 190, 1)
    t = t + band * (40 + 22 * sA)  # light band broken by strands
    t = t - 28 * smooth((v - 0.62) / 0.36)  # darker toward the tips
    t = t + 16 * sA + 9 * sB  # strand lines
    a[m] = t[m]
    # hairline: wavy pointed locks (S-hooks when curly), cut out by the mask
    vs = 1 / SK
    ntip = int(14 + 6 * curl)
    fv = np.clip((v - vs) / (1 - vs), 0, 1)
    # wavy locks: each tip bends sideways in an S (more when curlier), like G_HAIR_14
    x = (u * ntip + 0.22 * curl * np.sin(fv * np.pi * 1.5) + 0.3 * curl * fv ** 2) % 1.0
    tri = 1 - np.abs(2 * x - 1)
    tipv = vs + (1 - vs) * (0.08 + 0.92 * tri ** 0.8)
    mask[m & (v > tipv)] = 0
    if st.get("taper"):
        # faded sides: a short darker buzz toward the hairline, thinning out in a stipple
        side = np.abs(np.sin((u * 360 - 180) * D2R))
        backish = np.clip(np.abs(u * 360 - 180) / 180, 0, 1)
        fade = smooth((v - 0.45) / 0.4) * np.clip(np.maximum(side, backish * 0.9), 0, 1)
        buzz = SHADE - 18 + rng.normal(0, 7, a.shape)
        a[m] = (a * (1 - fade) + buzz * fade)[m]
        dots = rng.random(a.shape) < smooth((v - 0.8) / 0.2) * fade
        mask[m & dots] = 0

    # balls and clusters: fuzzy curly texture (many small curls), lighter on top, ragged edge
    for idx, (cu, cv, cr) in enumerate(DISCS):
        cx, cy, R = cu * W, cv * W, cr * W
        bx0, by0 = int(cx - R * 1.15), int(cy - R * 1.15)
        bx1, by1 = int(cx + R * 1.15), int(cy + R * 1.15)
        sl = (slice(max(by0, 0), min(by1, W)), slice(max(bx0, 0), min(bx1, W)))
        X, Y = xx[sl], yy[sl]
        dx, dy = (X - cx) / R, (Y - cy) / R
        rr = np.hypot(dx, dy)
        ang = np.arctan2(dx, -dy)
        t = BASE + 34 * smooth((-dy + 0.1) / 0.9) - 26 * smooth((dy - 0.3) / 0.6) - 18 * smooth((rr - 0.75) / 0.3)
        # small curls: short bright arcs over darker gaps, like the TAK afro texture
        for _ in range(int(90 + 60 * curl)):
            px, py = rng.uniform(-0.95, 0.95, 2)
            if px * px + py * py > 0.95:
                continue
            cr2 = rng.uniform(0.06, 0.12)
            d = np.hypot(dx - px, dy - py)
            aa = np.arctan2(dy - py, dx - px)
            a0_ = rng.uniform(0, 2 * np.pi)
            arc = (np.abs(d - cr2) < 0.022) & (np.cos(aa - a0_) > -0.35)
            gap = (d < cr2 - 0.022)
            t = np.where(arc, t + 26, np.where(gap, t - 10, t))
        sub = a[sl]
        dm = rr < 1.12
        sub[dm] = t[dm]
        a[sl] = sub
        # ragged outline: many small round curls on the edge
        nb = int(22 + 10 * curl)
        edge = 0.8 + 0.12 * np.abs(np.sin(ang * nb / 2 + idx)) ** 0.5 + 0.04 * np.sin(ang * 5 + idx * 3)
        msub = mask[sl]
        msub[dm & (rr > edge)] = 0
        mask[sl] = msub

    # ringlet / drill strip: coils with a light crest, strands running along each coil
    sx0, sy0, sx1, sy1 = [c * W for c in STRIP]
    m = (xx >= sx0) & (xx < sx1) & (yy >= sy0) & (yy < sy1)
    uu = (xx - sx0) / (sx1 - sx0)
    ch = (sy1 - sy0) / COILS_IN_STRIP
    f = ((yy - sy0) / ch + uu) % 1.0
    crest = np.cos(2 * np.pi * (f - 0.3))
    strip = BASE + 34 * np.clip(crest, 0, 1) ** 1.5 - 34 * np.clip(-crest, 0, 1) ** 2
    strip = strip + 14 * strands(rng, f * 1.0, 36) + 18 * np.exp(-((f - 0.22) / 0.04) ** 2)
    a[m] = strip[m]

    img = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(k * 0.35))
    out = img.resize((S, S), Image.LANCZOS)
    rgb = Image.merge("RGB", (out, out, out))
    mk = Image.fromarray(mask.astype(np.uint8)).filter(ImageFilter.GaussianBlur(k * 0.5)).resize((S, S), Image.LANCZOS)
    return rgb, mk


def paint_ties(S=32):
    """pink ribbon / elastic, its own material (recoloured apart from the hair)"""
    yy, xx = np.mgrid[0:S, 0:S] / S
    l = 0.55 + 0.35 * np.cos((yy - 0.35) * math.pi * 2) ** 2 - 0.25 * (yy > 0.85)
    base = np.array([240, 98, 146], np.float32)
    rgb = np.clip(base[None, None] * l[..., None] + 255 * np.clip(l - 0.85, 0, 1)[..., None] * 2, 0, 255)
    return Image.fromarray(rgb.astype(np.uint8))


# ---------------------------------------------------------------- glb writer


def write_hair_glb(meshes, bones, tex_name, path):
    names = ["Bip01_Head"] + list(bones)
    index = {n: i for i, n in enumerate(names)}
    world = {"Bip01_Head": np.zeros(3)}
    for nme, (par, pos) in bones.items():
        world[nme] = np.asarray(pos, float)
    nodes = []
    for nme in names:
        nd = {"name": nme}
        if nme != "Bip01_Head":
            par = bones[nme][0]
            nd["translation"] = to_bone((world[nme] - world[par])[None])[0].tolist()
        kids = [index[c] for c, (par, _) in bones.items() if par == nme]
        if kids:
            nd["children"] = kids
        nodes.append(nd)
    blob = bytearray()
    views, accs = [], []

    def put(arr, target=None, comp=5126, typ="VEC3", minmax=False):
        a = np.ascontiguousarray(arr)
        while len(blob) % 4:
            blob.append(0)
        views.append({"buffer": 0, "byteOffset": len(blob), "byteLength": a.nbytes, **({"target": target} if target else {})})
        blob.extend(a.tobytes())
        acc = {"bufferView": len(views) - 1, "componentType": comp, "count": len(a), "type": typ}
        if minmax:
            acc["min"], acc["max"] = a.min(0).tolist(), a.max(0).tolist()
        accs.append(acc)
        return len(accs) - 1

    mats = {"hair": {"name": tex_name.rsplit(".", 1)[0], "extras": {"texture": tex_name}},
            "ties": {"name": "curly_ties", "extras": {"texture": "curly_ties.png"}}}
    mat_order = []
    mesh_defs = []
    by_part = {}
    for m in meshes:
        by_part.setdefault(m.part, []).append(m)
    for part, ms in by_part.items():
        prims = []
        for m in ms:
            P = np.array(m.P)
            T = np.array(m.T, np.uint16)
            N = normals(P, T)
            Pb = to_bone(P).astype(np.float32)
            Nb = to_bone(N).astype(np.float32)
            J = np.zeros((len(P), 4), np.uint8)
            W = np.zeros((len(P), 4), np.float32)
            for i, sk in enumerate(m.S):
                items = sorted(((w, b) for b, w in sk.items() if w > 1e-4), reverse=True)[:4]
                tot = sum(w for w, _ in items)
                for k, (w, b) in enumerate(items):
                    J[i, k], W[i, k] = index[b], w / tot
            if m.mat not in mat_order:
                mat_order.append(m.mat)
            prims.append({
                "attributes": {"POSITION": put(Pb, 34962, minmax=True), "NORMAL": put(Nb, 34962),
                               "TEXCOORD_0": put(np.array(m.UV, np.float32), 34962, typ="VEC2"),
                               "JOINTS_0": put(J, 34962, 5121, "VEC4"), "WEIGHTS_0": put(W, 34962, typ="VEC4")},
                "indices": put(T.ravel(), 34963, 5123, "SCALAR"),
                "material": mat_order.index(m.mat)})
        mesh_defs.append({"name": part, "primitives": prims})
    ibm = []
    for nme in names:
        M = np.eye(4)
        M[:3, 3] = -to_bone(world[nme][None])[0]
        ibm.append(M.T.ravel())  # column-major
    ibm_acc = put(np.array(ibm, np.float32), comp=5126, typ="MAT4")
    first_mesh_node = len(nodes)
    for k, md in enumerate(mesh_defs):
        nodes.append({"name": md["name"], "mesh": k, "skin": 0})
    gl = {
        "asset": {"version": "2.0", "generator": "pangya-creator curly_hair.py"},
        "scene": 0,
        "scenes": [{"nodes": [0] + list(range(first_mesh_node, len(nodes)))}],
        "nodes": nodes,
        "skins": [{"joints": list(range(len(names))), "inverseBindMatrices": ibm_acc, "skeleton": 0}],
        "meshes": mesh_defs,
        "materials": [mats[k] for k in mat_order],
        "accessors": accs,
        "bufferViews": views,
        "buffers": [{"byteLength": len(blob)}],
    }
    js = json.dumps(gl, separators=(",", ":")).encode()
    js += b" " * (-len(js) % 4)
    blob.extend(b"\0" * (-len(blob) % 4))
    with open(path, "wb") as f:
        f.write(struct.pack("<III", 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(blob)))
        f.write(struct.pack("<II", len(js), 0x4E4F534A) + js)
        f.write(struct.pack("<II", len(blob), 0x004E4942) + bytes(blob))


# ---------------------------------------------------------------- main


def sheet(textures, game, path):
    """every texture at its own size (x2), then 3 game textures at the same scale"""
    k = 2
    tiles = [(n, im) for n, im in textures] + [(n, im) for n, im in game]
    W = sum(im.width * k + 8 for _, im in tiles) + 8
    H = max(im.height * k for _, im in tiles) + 28
    out = Image.new("RGB", (W, H), (236, 232, 240))
    dr = ImageDraw.Draw(out)
    x = 8
    for name, im in tiles:
        rgb = Image.new("RGB", im.size, (255, 255, 255))
        rgb.paste(im.convert("RGBA"), (0, 0), im.convert("RGBA"))
        out.paste(rgb.resize((im.width * k, im.height * k), Image.NEAREST), (x, 22))
        dr.text((x, 4), name, fill=(40, 30, 60))
        x += im.width * k + 8
    out.save(path)


def main(manifest_path):
    m = json.load(open(manifest_path, encoding="utf-8"))
    root = os.path.dirname(os.path.abspath(manifest_path))
    heads = json.load(open("data/hair/heads.json", encoding="utf-8"))
    head = Head(m, heads, root)
    os.makedirs(OUT, exist_ok=True)
    index = {"ref": REF, "head": heads[REF], "styles": []}
    painted = []
    for sid, st in STYLES.items():
        meshes, bones = build(sid, head)
        tex = f"{sid}_hair.png"
        im, mk = paint_texture(st, st["tex"])
        im.save(os.path.join(OUT, tex), optimize=True)
        mk.save(os.path.join(OUT, f"{sid}_hair_mask.png"), optimize=True)
        painted.append((sid, im))
        write_hair_glb(meshes, bones, tex, os.path.join(OUT, f"{sid}.glb"))
        tris = sum(x.tris for x in meshes)
        index["styles"].append({"id": sid, "fr": st["fr"], "gender": st["gender"], "glb": f"{sid}.glb", "texture": tex, "mask": f"{sid}_hair_mask.png",
                                "size": st["tex"], "tris": tris, "bones": ["Bip01_Head"] + list(bones),
                                "ties": any(x.mat == "ties" for x in meshes)})
        print(f"{sid:12s} {tris:5d} triangles  {st['tex']}px  bones: {', '.join(bones) or '-'}")
    paint_ties().save(os.path.join(OUT, "curly_ties.png"))
    json.dump(index, open(os.path.join(OUT, "index.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    av = "data/extracted/data/avatar/"
    game = []
    for f in ("female/[2#f_hair_01-01.jpg", "h_kaz/[2#h_hair_00-01.jpg", "k_spika/[2#k_hair_00-01.jpg"):
        if os.path.exists(av + f):
            game.append(("jeu " + f.split("#")[1][:-4], Image.open(av + f)))
    sheet(painted, game, os.path.join(OUT, "_sheet.png"))


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "viewer/manifest.json")
