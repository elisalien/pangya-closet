"""Blink and mouth frames for the face textures (VTuber mode test).

For each character's default face texture, draws:
  - eyelids at 3 closures (half, almost closed, closed), as RGBA overlays,
  - 3 open mouths (small, mid, wide), as RGBA overlays,
in the style of the texture: the lash line keeps the colour and the thickness of the drawn
upper lash, the lid and the space around the mouth are skin inpainted from around them.

The eyes come from tools/eye_masks.py (EYES: iris ellipses in UV). The mouth is found on the
face centre line, under the eyes: the widest mark darker than the skin around it.

Output: data/face_frames/<folder>/{base,eye1..3,mouth1..3}.png (SIZE x SIZE) and
data/face_frames/index.json {folder: {tex, size, eyes, mouths, mouth: [u, v, w]}},
plus data/face_frames/<folder>/sheet.png (every eye x mouth combination, for checking).

Usage: python tools/face_frames.py [folder ...]
"""
import glob
import json
import os
import sys

import cv2
import numpy as np
from PIL import Image

sys.path.insert(0, os.path.dirname(__file__))
from eye_masks import EYES  # noqa: E402

ROOT = os.path.join(os.path.dirname(__file__), "..")
SIZE = 512
CLOSURES = [0.45, 0.8, 1.0]
OPENINGS = [0.35, 0.65, 1.0]
# mouth height (v) read off the texture where the search under the eyes finds a darker mark
# first (mirrored half faces: the jaw shading is wider than the lip line)
MOUTH_V = {"male": 0.385, "female": 0.385}
# eyes with nothing to recolour (not in eye_masks.EYES) that still blink: Azer's narrow slits
EXTRA_EYES = {"a_azer": [(0.21, 0.315, 0.0625, 0.014, "ellipse")]}
# mirrored faces whose mouth line stops short of the centre seam: searched around (u, v),
# drawn on the seam like the others
MOUTH_AT = {"a_azer": (0.18, 0.555), "d_max": (0.15, 0.645)}
# men: a sober mouth (wider slot, darker and less pink inside, a strip of teeth, no tongue)
SOBER = {"male", "mm_nuri", "a_azer", "d_max", "h_kaz"}


def face_texture(folder):
    m = json.load(open(os.path.join(ROOT, "viewer", "manifest.json"), encoding="utf8"))
    for k in m["eyes"]:
        f, tex = k.split("/", 1)
        if f == folder:
            hits = [p for p in glob.glob(os.path.join(ROOT, "data", "extracted", "data", "avatar", folder, "*"))
                    if os.path.basename(p).lower() == tex]
            return hits[0] if hits else None
    return None


def local_skin(a):
    """Skin colour around every pixel: the drawn marks (eyes, mouth) removed by a wide median."""
    return cv2.medianBlur(a.astype(np.uint8), 151).astype(np.float32)


def eye_mask(a, skin, u, v, rx, ry):
    """Pixels of the drawn eye (lashes, white, iris) around one iris ellipse."""
    h, w, _ = a.shape
    dist = np.linalg.norm(a - skin, axis=2)
    lum = a @ np.float32([0.299, 0.587, 0.114])
    white = (lum > 200) & ((a.max(2) - a.min(2)) < 40)
    marks = ((dist > 38) | white).astype(np.uint8)
    yy, xx = np.mgrid[0:h, 0:w]
    box = ((np.abs((xx + 0.5) / w - u) < 2.6 * rx) & ((yy + 0.5) / h > v - 1.5 * ry) & ((yy + 0.5) / h < v + 1.6 * ry))
    marks &= box.astype(np.uint8)
    joined = cv2.dilate(marks, np.ones((3, 3), np.uint8))
    n, lab = cv2.connectedComponents(joined)
    c = lab[min(h - 1, int(v * h)), min(w - 1, int(u * w))]
    if c == 0:  # iris centre on a highlight: take the biggest piece in the box
        c = np.bincount(lab[lab > 0]).argmax() if n > 1 else 0
    m = (lab == c) & (marks > 0)
    # the whole iris, even where it is close to the skin colour (pale or gold irises)
    ell = (((xx + 0.5) / w - u) / (rx * 1.1)) ** 2 + (((yy + 0.5) / h - v) / (ry * 1.1)) ** 2 < 1
    return m | ell


def mouth_mask(a, skin, cu, ev, mirrored, near=None):
    """The mouth line: widest mark darker than the skin, on the face centre line under the eyes."""
    h, w, _ = a.shape
    lum = a @ np.float32([0.299, 0.587, 0.114])
    slum = skin @ np.float32([0.299, 0.587, 0.114])
    dark = ((slum - lum) > 14).astype(np.uint8)
    yy, xx = np.mgrid[0:h, 0:w]
    band = np.abs((xx + 0.5) / w - cu) < (0.09 if mirrored else 0.12)
    if near is not None:
        band &= np.abs((yy + 0.5) / h - near) < 0.03
    else:
        band &= ((yy + 0.5) / h > ev + 0.08) & ((yy + 0.5) / h < ev + 0.27)
    dark &= band.astype(np.uint8)
    n, lab, stats, _ = cv2.connectedComponentsWithStats(cv2.dilate(dark, np.ones((3, 15), np.uint8)))
    best, bw = 0, 0
    for i in range(1, n):
        x, y, ww, hh, area = stats[i]
        if area < 4 or hh > ww * 1.2:  # nose ridge, vertical marks
            continue
        if mirrored and x > 0.03 * w:  # on a mirrored texture the mouth reaches the centre seam
            continue
        if ww > bw:
            best, bw = i, ww
    # the lit middle of a lip line is not dark: keep the whole width of the piece
    return (lab == best) if best else None


def lash_colour(a, m):
    lum = a @ np.float32([0.299, 0.587, 0.114])
    px = a[m]
    l = lum[m]
    return px[l <= np.percentile(l, 12)].mean(0)


def eyelid_layers(a, skin_fill, m, outer_right):
    """RGBA overlays of one eye at each closure."""
    h, w, _ = a.shape
    ys, xs = np.nonzero(m)
    x0, x1 = xs.min(), xs.max()
    top = np.full(w, np.nan)
    bot = np.full(w, np.nan)
    for x in range(x0, x1 + 1):
        col = ys[xs == x]
        if len(col):
            top[x], bot[x] = col.min(), col.max()
    xr = np.arange(x0, x1 + 1)
    ok = ~np.isnan(top[xr])
    # smooth outlines (the drawn edge is noisy column to column)
    top[xr] = np.polyval(np.polyfit(xr[ok], top[xr][ok], 4), xr)
    bot[xr] = np.polyval(np.polyfit(xr[ok], bot[xr][ok], 4), xr)
    eh = np.nanmedian(bot[xr] - top[xr])
    # thickness of the drawn upper lash: dark run from the top of each column
    lum = a @ np.float32([0.299, 0.587, 0.114])
    col_lc = lash_colour(a, m)
    dark_thr = float(np.percentile(lum[m], 30))
    runs = []
    for x in xr[len(xr) // 4: 3 * len(xr) // 4]:
        y, r = int(top[x]), 0
        while y + r < h and lum[y + r, x] <= dark_thr + 10:
            r += 1
        runs.append(r)
    lash = max(2.0, float(np.median(runs)) if runs else 3.0)
    lash_w = max(lash, 0.075 * (x1 - x0))
    # closed eye: a curve sagging down through the lower part of the eye
    yl, yr = (top[x0] + bot[x0]) / 2, (top[x1] + bot[x1]) / 2
    s = (xr - x0) / max(1, x1 - x0)
    base = yl + (yr - yl) * s + 0.5 * (bot[xr] - top[xr]) * 0
    mid = np.interp(xr, xr, (top[xr] + bot[xr]) / 2)
    closed = 0.35 * (yl + (yr - yl) * s) + 0.65 * (mid + 0.12 * eh) + 0.16 * eh * (1 - (2 * s - 1) ** 2)
    region = cv2.dilate(m.astype(np.uint8), np.ones((5, 5), np.uint8)) > 0
    yy = np.arange(h)[:, None]
    layers = []
    for t in CLOSURES:
        lid = top[xr] + (closed - top[xr]) * t
        lidf = np.full(w, np.inf)
        lidf[xr] = lid
        cover = region & (yy < lidf[None, :])
        if t >= 1:
            cover = region.copy()
        alpha = np.zeros((h, w), np.float32)
        rgb = np.zeros((h, w, 3), np.float32)
        alpha[cover] = 1
        rgb[cover] = skin_fill[cover]
        # soft shadow of the lid on the eye just under the lash
        sh = region & ~cover & (yy < lidf[None, :] + 0.9 * lash + 2) if t < 1 else np.zeros_like(region)
        rgb[sh] = a[sh] * 0.82
        alpha[sh] = 1
        # the lash line: a tapered ribbon (thick at the outer corner) drawn at 4x, over the core of
        # the eye only (the drawn wing past the corner is not followed), ending in a short flick
        S = 4
        lay = np.zeros((h * S, w * S, 4), np.uint8)
        hgt = bot[xr] - top[xr]
        core = np.nonzero(hgt > 0.3 * hgt.max())[0]
        c0, c1 = core.min(), core.max()
        px = (xr[c0:c1 + 1] + 0.5) * S
        py = lid[c0:c1 + 1] * S
        f = np.linspace(0, 1, len(px))
        f = f if outer_right else 1 - f
        th = lash_w * (0.5 + 0.75 * f ** 1.2) * (0.9 if t >= 1 else 1) * S
        dx, dy = np.gradient(px), np.gradient(py)
        nl = np.hypot(dx, dy)
        nx, ny = -dy / nl, dx / nl
        # the ribbon sits mostly above the lid line (the lash covers the lid edge)
        up = np.stack([px + nx * th * 0.7, py + ny * th * 0.7], 1)
        dn = np.stack([px - nx * th * 0.3, py - ny * th * 0.3], 1)
        e, d = (len(px) - 1, 1) if outer_right else (0, -1)
        ew = (xr[c1] - xr[c0]) * S
        tip = np.array([[px[e] + d * 0.09 * ew, py[e] - (0.07 if t >= 1 else 0.04) * ew]])
        ring = np.concatenate([up, tip, dn[::-1]] if outer_right else [tip, up, dn[::-1]])
        cv2.fillPoly(lay, [np.int32(ring * 16)], (*[int(c) for c in col_lc], 255), cv2.LINE_AA, shift=4)
        lay = cv2.resize(lay, (w, h), interpolation=cv2.INTER_AREA).astype(np.float32) / 255
        la = lay[..., 3:4]
        rgb = rgb * (1 - la) + lay[..., :3] * 255 * la
        alpha = np.maximum(alpha, la[..., 0])
        layers.append(np.dstack([rgb, alpha * 255]).clip(0, 255).astype(np.uint8))
    return layers


def mouth_layers(a, skin_fill, m, mirrored, sober=False):
    h, w, _ = a.shape
    ys, xs = np.nonzero(m)
    cy = float(np.median(ys))
    if mirrored:
        cx, half = 0.0, float(xs.max())
    else:
        cx, half = (xs.min() + xs.max()) / 2, (xs.max() - xs.min()) / 2
    half = min(max(half, 0.04 * w), 0.07 * w)
    line = lash_colour(a, m)
    thick = max(1.6, len(ys) / max(1, xs.max() - xs.min() + 1) - 2)  # mask grown by 1 row each side
    region = cv2.dilate(m.astype(np.uint8), np.ones((5, 7), np.uint8)) > 0
    # small, round, soft: a kawaii mouth is much narrower than the smile line it replaces, rounder
    # as it opens, with a thin outline in the colour of the drawn lips and no dark rim under it
    if sober:
        inside = np.array([92, 38, 38], np.float32) * 0.85 + line * 0.15
    else:
        inside = np.array([182, 70, 86], np.float32) * 0.8 + line * 0.2
    tongue = np.array([244, 158, 160], np.float32)
    teeth = (232, 224, 212)
    layers = []
    for o in OPENINGS:
        S = 4
        lay = np.zeros((h * S, w * S, 4), np.uint8)
        # sober: wider and flatter, with a straighter upper lip
        hw = half * ((0.3 + 0.08 * o) if sober else (0.27 + 0.11 * o)) * S
        depth = hw * ((0.35 + 0.5 * o) if sober else (0.7 + 0.75 * o))
        arc, pw = (0.04, 0.7) if sober else (0.1, 0.85)
        top = cy * S - 0.2 * depth
        c = (cx * S + S / 2, top)
        n = 40
        # upper edge: a shallow arc with rounded corners; lower edge: half ellipse
        upper = [(c[0] - hw + 2 * hw * i / n, top - arc * depth * (1 - (2 * i / n - 1) ** 2)) for i in range(n + 1)]
        lower = [(c[0] + hw * np.cos(np.pi * i / n), top + depth * np.sin(np.pi * i / n) ** pw) for i in range(n + 1)]
        poly = np.array([(int(x * 16), int(y * 16)) for x, y in upper + lower], np.int32)
        cv2.fillPoly(lay, [poly], (*[int(v) for v in inside], 255), cv2.LINE_AA, shift=4)
        if sober and o >= 0.6:  # a strip of upper teeth, inside the mouth
            band_ = np.zeros(lay.shape[:2], np.uint8)
            cv2.rectangle(band_, (int((c[0] - hw) * 16), int((top - depth) * 16)),
                          (int((c[0] + hw) * 16), int((top + depth * (0.35 + 0.1 * o)) * 16)), 255, -1, cv2.LINE_AA, shift=4)
            clip = np.zeros(lay.shape[:2], np.uint8)
            cv2.fillPoly(clip, [poly], 255, cv2.LINE_AA, shift=4)
            k = (np.minimum(band_, clip).astype(np.float32) / 255)[..., None]
            lay[..., :3] = (lay[..., :3] * (1 - k) + np.float32(teeth) * k).astype(np.uint8)
        elif o >= 0.6:  # tongue in the lower part
            tc = (int(c[0] * 16), int((top + depth * 0.95) * 16))
            cv2.ellipse(lay, tc, (int(hw * 0.7 * 16), int(depth * 0.5 * 16)), 0, 180, 360,
                        (*[int(v) for v in tongue], 255), -1, cv2.LINE_AA, shift=4)
            clip = np.zeros(lay.shape[:2], np.uint8)
            cv2.fillPoly(clip, [poly], 255, cv2.LINE_AA, shift=4)
            lay[..., 3] = np.minimum(lay[..., 3], clip)
        col = (*[int(v) for v in line], 255)
        cv2.polylines(lay, [poly[: n + 1]], False, col, max(1, int(round((min(thick * 0.65, 2.5) if sober else thick * 0.55) * S))), cv2.LINE_AA, shift=4)
        lay = cv2.resize(lay, (w, h), interpolation=cv2.INTER_AREA).astype(np.float32) / 255
        la = lay[..., 3:4]
        # skin over the old lip line, feathered so its edge does not show
        alpha = cv2.GaussianBlur(region.astype(np.float32), (0, 0), 2.0)[..., None]
        rgb = skin_fill.copy()  # straight colour: the alpha says how much of it covers
        rgb = rgb * (1 - la) + lay[..., :3] * 255 * la
        alpha = np.maximum(alpha, la)
        layers.append(np.dstack([rgb, alpha * 255]).clip(0, 255).astype(np.uint8))
    return layers, (cx / w, cy / h, 2 * half / w)


def native(lay, n):
    """Bring an overlay down to the game texture's own resolution and back up (premultiplied)."""
    size = lay.shape[0]
    if n >= size:
        return lay
    f = lay.astype(np.float32) / 255
    pm = np.dstack([f[..., :3] * f[..., 3:4], f[..., 3:4]])
    small = cv2.resize(pm, (n, n), interpolation=cv2.INTER_AREA)
    big = cv2.resize(small, (size, size), interpolation=cv2.INTER_LINEAR).clip(0, 1)
    al = big[..., 3:4]
    rgb = np.where(al > 1e-3, big[..., :3] / np.maximum(al, 1e-3), 0).clip(0, 1)
    return (np.dstack([rgb, al]) * 255).clip(0, 255).astype(np.uint8)


def over(base, lay):
    a = lay[..., 3:4].astype(np.float32) / 255
    return (base * (1 - a) + lay[..., :3] * a).astype(np.uint8)


def build(folder, out_dir):
    path = face_texture(folder)
    eyes = EYES.get(folder) or EXTRA_EYES.get(folder) or []
    # "solid" iris circles (u, v, r) count as ellipses; "sat" circles are only colour hints
    eyes = [e if "ellipse" in e else (e[0], e[1], e[2], e[2], "ellipse") for e in eyes if "ellipse" in e or "solid" in e]
    if not path or not eyes:
        return None
    src = Image.open(path).convert("RGB")
    res = src.size[0]
    img = src.resize((SIZE, SIZE), Image.BICUBIC)
    a = np.asarray(img, dtype=np.float32)
    skin = local_skin(a)
    mirrored = len(eyes) == 1
    cu = 0.0 if mirrored else float(np.mean([e[0] for e in eyes]))
    marks = np.zeros(a.shape[:2], bool)
    masks = []
    for u, v, rx, ry, _ in eyes:
        m = eye_mask(a, skin, u, v, rx, ry)
        masks.append((m, u))
        marks |= m
    at = MOUTH_AT.get(folder)
    mm = mouth_mask(a, skin, at[0] if at else cu, float(np.mean([e[1] for e in eyes])), mirrored and not at,
                    at[1] if at else MOUTH_V.get(folder))
    if mm is not None:
        marks |= mm
    hole = cv2.dilate(marks.astype(np.uint8), np.ones((7, 7), np.uint8))
    fill = cv2.inpaint(a.astype(np.uint8), hole, 9, cv2.INPAINT_TELEA).astype(np.float32)
    fill = np.where(hole[..., None] > 0, cv2.GaussianBlur(fill, (0, 0), 2.0), fill)
    eye_layers = None
    for m, u in masks:
        ls = eyelid_layers(a, fill, m, outer_right=(u > cu) if not mirrored else True)
        eye_layers = ls if eye_layers is None else [
            np.where(l2[..., 3:4] > l1[..., 3:4], l2, l1) for l1, l2 in zip(eye_layers, ls)]
    mouth = mouth_layers(a, fill, mm, mirrored, folder in SOBER) if mm is not None else ([], None)
    eye_layers = [native(l, res) for l in eye_layers]
    mouth = ([native(l, res) for l in mouth[0]], mouth[1])
    d = os.path.join(out_dir, folder)
    os.makedirs(d, exist_ok=True)
    base = a.astype(np.uint8)
    Image.fromarray(base).save(os.path.join(d, "base.png"))
    for i, l in enumerate(eye_layers, 1):
        Image.fromarray(l, "RGBA").save(os.path.join(d, f"eye{i}.png"))
    for i, l in enumerate(mouth[0], 1):
        Image.fromarray(l, "RGBA").save(os.path.join(d, f"mouth{i}.png"))
    # check sheet: crop of the face, eyes in rows, mouths in columns
    ys, xs = np.nonzero(marks)
    pad = 24
    y0, y1 = max(0, ys.min() - pad), min(SIZE, ys.max() + pad)
    x0, x1 = max(0, xs.min() - pad), min(SIZE, xs.max() + pad)
    rows = []
    for el in [None] + eye_layers:
        row = []
        for ml in [None] + mouth[0]:
            f = base.copy()
            if el is not None:
                f = over(f, el)
            if ml is not None:
                f = over(f, ml)
            row.append(f[y0:y1, x0:x1])
        rows.append(np.concatenate(row, 1))
    sheet = np.concatenate(rows, 0)
    sc = max(1, 900 // sheet.shape[1])
    Image.fromarray(sheet).resize((sheet.shape[1] * sc, sheet.shape[0] * sc), Image.NEAREST).save(os.path.join(d, "sheet.png"))
    return {"tex": os.path.basename(path), "size": SIZE, "eyes": len(eye_layers), "mouths": len(mouth[0]),
            "mouth": [round(float(x), 4) for x in mouth[1]] if mouth[1] else None, "mirrored": mirrored}


def main(folders):
    out = os.path.join(ROOT, "data", "face_frames")
    idx_path = os.path.join(out, "index.json")
    idx = json.load(open(idx_path)) if os.path.exists(idx_path) else {}
    for f in folders or list({**EYES, **EXTRA_EYES}):
        r = build(f, out)
        print(f, r)
        if r:
            idx[f] = r
    os.makedirs(out, exist_ok=True)
    json.dump(idx, open(idx_path, "w"), indent=1)


if __name__ == "__main__":
    main(sys.argv[1:])
