"""Hairstyles generated with Hyper3D (Rodin), turned into game-style hair pieces.

Rodin models the whole head (face, neck, sometimes the body) with the hair, with a
realistic texture. For each generated model (data/hair/gen/_raw/<id>.glb):
  1. hair only: every triangle is sorted as hair or skin on the colour of its texture
     (two-class threshold on the luminance, Otsu), and small leftover islands are dropped;
  2. fit: the head that came with it gives the scale and the place on the head of the
     reference character (Hana, heads.json): same face width, same top of the skull,
     same front of the face;
  3. anime shading: a new low-resolution grey texture is painted on the model's own UVs:
     three flat tones from the light (shadow / mid / light), a broken angel-ring highlight
     and a little of the original strand detail. It is grey so the viewer colours it with
     the hair colour of whoever wears it;
  4. rig: the mesh is skinned to Hana's base hairstyle skeleton (f_ha_00: the game's own
     bones). Short hair goes to the head bone, the way the game rigs short hair; locks that
     hang below the ears are weighted onto the game's strand chains (Bone_L/R_Ponytail on
     the sides, Bip01 Ponytail1 at the back), so they play the game's animation keys.

Usage: python -I tools/gen_hair.py
Writes data/hair/gen/<id>.glb, data/hair/gen/gen_<id>_hair.png and their entries in
data/hair/combos.json (listed in the viewer with the combos).
"""
import io
import json
import os
import struct
import sys

import numpy as np
from PIL import Image, ImageFilter

sys.path.insert(0, os.path.dirname(__file__))
from nail_masks import load_glb, accessor  # noqa: E402
from hair_variants import head_ibm, write_glb  # noqa: E402

OUT = "data/hair/gen"
TEMPLATE = "data/glb/female/f_ha_00.glb"
FOLDER = "female"
SIZE = 256
EYE = (None, None)

# id: (French name, scale tweak, vertical tweak in face heights (+ = down), hair thickness factor)
GEN = {
    "pixie": ("Pixie bouclé (Hyper3D)", 1.0, 0.0, 1.0),
    "ringlets": ("Anglaises anime (Hyper3D)", 0.85, -0.14, 0.55),
}


def read_raw(path):
    j, data = load_glb(path)
    pr = j["meshes"][0]["primitives"][0]
    P = accessor(j, data, pr["attributes"]["POSITION"]).astype(np.float64)
    N = accessor(j, data, pr["attributes"]["NORMAL"]).astype(np.float64)
    UV = accessor(j, data, pr["attributes"]["TEXCOORD_0"]).astype(np.float64)
    idx = accessor(j, data, pr["indices"]).reshape(-1, 3).astype(np.int64)
    mat = j["materials"][pr["material"]]
    # "shaded" export: the colour is in the emissive texture
    tex = (mat["pbrMetallicRoughness"].get("baseColorTexture") or mat["emissiveTexture"])["index"]
    im = j["images"][j["textures"][tex]["source"]]
    bv = j["bufferViews"][im["bufferView"]]
    raw = bytes(data[bv.get("byteOffset", 0):bv.get("byteOffset", 0) + bv["byteLength"]])
    img = np.asarray(Image.open(io.BytesIO(raw)).convert("RGB"), np.float64) / 255
    # nodes may carry a transform
    node = next(n for n in j["nodes"] if "mesh" in n)
    if "matrix" in node:
        Mx = np.array(node["matrix"]).reshape(4, 4).T
        P = (np.c_[P, np.ones(len(P))] @ Mx.T)[:, :3]
        N = N @ Mx[:3, :3].T
    elif "rotation" in node or "scale" in node or "translation" in node:
        raise SystemExit("node TRS not handled")
    return P, N / np.linalg.norm(N, axis=1, keepdims=True), UV, idx, img


def sample(img, uv):
    h, w, _ = img.shape
    x = np.clip((uv[:, 0] % 1) * (w - 1), 0, w - 1).astype(int)
    y = np.clip((uv[:, 1] % 1) * (h - 1), 0, h - 1).astype(int)
    return img[y, x]


def luma(c):
    return c @ np.array([0.299, 0.587, 0.114])


def otsu(v):
    hist, edges = np.histogram(v, 64, (0, 1))
    best, t = -1, 0.5
    for k in range(1, 64):
        w0, w1 = hist[:k].sum(), hist[k:].sum()
        if not w0 or not w1:
            continue
        m0 = (hist[:k] * edges[:k]).sum() / w0
        m1 = (hist[k:] * edges[k:64]).sum() / w1
        b = w0 * w1 * (m0 - m1) ** 2
        if b > best:
            best, t = b, edges[k]
    return t


def components(idx, keep, P):
    """labels of the connected groups of kept triangles (vertices welded by position: the
    UV seams split them)"""
    _, weld = np.unique(np.round(P, 5), axis=0, return_inverse=True)
    idx = weld.ravel()[idx]
    par = np.arange(idx.max() + 1)

    def root(x):
        while par[x] != x:
            par[x] = par[par[x]]
            x = par[x]
        return x
    for t in idx[keep]:
        r = [root(v) for v in t]
        for x in r[1:]:
            par[x] = r[0]
    return np.array([root(t[0]) for t in idx])


def split(P, UV, idx, img):
    # colour of a triangle: its centre and its 3 corners on the texture
    cen = UV[idx].mean(1)
    col = (sample(img, cen) * 2 + sample(img, UV[idx[:, 0]]) + sample(img, UV[idx[:, 1]]) + sample(img, UV[idx[:, 2]])) / 5
    L = luma(col)
    sat = col.max(1) - col.min(1)
    t = otsu(L)
    dark_hair = np.median(L[L < t]) < np.median(L[L >= t]) * 0.6
    # hair is the darker class for dark hair; skin is also warmer (more saturated)
    hair = (L < t) if dark_hair else ((L >= t) & (sat < 0.25))
    # face skin: the warm part of the other class (a white or cool shirt is not skin); the
    # neck below the chin is narrower than the face and is cut off by its width
    cy = P[idx].mean(1)[:, 1]
    warm = (col[:, 0] - col[:, 2]) > 0.08
    body = (~hair & ~warm).sum() > 0.05 * len(idx)   # a white / cool shirt: a bust, not a head
    skin_t = ~hair & warm if body else ~hair
    sk_v = np.unique(idx[skin_t])
    sy, sxv = P[sk_v, 1], P[sk_v, 0]
    chin = sy.min()
    if body:
        edges = np.linspace(sy.min(), sy.max(), 21)
        wid = np.array([np.ptp(sxv[(sy >= a) & (sy < b)]) if ((sy >= a) & (sy < b)).sum() > 2 else 0
                        for a, b in zip(edges[:-1], edges[1:])])
        chin = edges[np.nonzero(wid > 0.55 * wid.max())[0][0]]
    face_skin = skin_t & (cy >= chin)
    sk_v = np.unique(idx[face_skin])
    top = P[sk_v, 1].max()
    # the scalp under the hair (skin above the forehead) shows through the gaps between the
    # locks once the head is gone: it is painted as hair instead
    hair |= cy > chin + 0.72 * (top - chin)
    lab = components(idx, hair, P)
    print('  luma threshold', round(t, 3), 'dark hair' if dark_hair else 'light hair', int(hair.sum()), 'hair tris before cleanup')
    for L_ in np.unique(lab[hair]):
        m = hair & (lab == L_)
        if m.sum() < 25:
            hair[m] = False
    # eyebrows, lashes and eyes: dark, on the front of the face, below the fringe
    c = P[idx].mean(1)
    sx = P[sk_v, 0]
    half = (sx.max() - sx.min()) / 2
    front = P[sk_v, 2].max()
    # the skin's top here is the hairline on the forehead: well below it, on the front, is face
    face = (c[:, 2] > front - 0.35 * (top - chin)) & (cy < top - 0.12 * (top - chin)) \
        & (np.abs(c[:, 0] - (sx.max() + sx.min()) / 2) < 0.75 * half)
    # the fringe hangs over the same place, down to the lashes: only the dark triangles at the
    # height of the eyes (lashes, irises, the mouth below) are features. The eyes are found by
    # their whites (bright, grey) on the face.
    white = face & ~hair & (luma(col) > 0.8) & (sat < 0.12) & (cy > chin)
    if white.sum() >= 4:
        wy = cy[white]
        cut = wy.max() + 0.1 * (wy.max() - wy.min())
    else:
        cut = np.inf  # no eyes found: every dark triangle on the face goes, as before
    feat = hair & face & (cy < cut)
    print('  face features dropped', int(feat.sum()), 'of', int((hair & face).sum()), 'dark tris on the face')
    global EYE
    # eye height of the model: only when its eyes were found (their whites), for the fit
    EYE = (float(np.median(cy[feat])) if white.sum() >= 4 and feat.sum() > 10 else None, chin)
    hair &= ~feat
    print('  face skin', int(face_skin.sum()), 'tris, chin', round(chin, 3), 'top', round(top, 3))
    return hair, (face_skin if body else ~hair)


def smooth_normals(P, idx):
    """area-weighted vertex normals, shared across the UV seams (softer anime shading)"""
    _, weld = np.unique(np.round(P, 5), axis=0, return_inverse=True)
    weld = weld.ravel()
    fn = np.cross(P[idx[:, 1]] - P[idx[:, 0]], P[idx[:, 2]] - P[idx[:, 0]])
    acc = np.zeros((weld.max() + 1, 3))
    for k in range(3):
        np.add.at(acc, weld[idx[:, k]], fn)
    n = acc[weld]
    return n / (np.linalg.norm(n, axis=1, keepdims=True) + 1e-12)


def shrinkwrap(qb, head, gap=1.02, thick=1.0):
    """Seat the hair on the game head. In each direction seen from the skull centre (bins of
    15 x 15 degrees), the inner surface of the hair (its low radius percentile: the scalp
    side) is moved onto the head envelope of every character (curly_hair.Head) plus a small
    gap. The hair's thickness above that surface is scaled by `thick` (1 = kept, < 1 = the
    volume is pulled in against the head). Both are smoothed between bins so locks stay whole."""
    from curly_hair import to_design, to_bone
    p = to_design(qb) - head.C
    r = np.linalg.norm(p, axis=1)
    d = p / r[:, None]
    NPh, NTh = 24, 12
    phi = np.degrees(np.arctan2(d[:, 0], d[:, 2]))
    th = np.degrees(np.arcsin(np.clip(d[:, 1], -1, 1)))
    fp = (phi + 180) / 360 * NPh - 0.5
    ft = np.clip((th + 90) / 180 * NTh - 0.5, 0, NTh - 1.001)
    ip, it = np.round(fp).astype(int) % NPh, np.clip(np.round(ft).astype(int), 0, NTh - 1)
    tgt = np.full((NPh, NTh), np.nan)
    rin = np.full((NPh, NTh), np.nan)
    for a in range(NPh):
        for b in range(NTh):
            m = (ip == a) & (it == b)
            if m.sum() < 4:
                continue
            ph_c = (a + 0.5) / NPh * 360 - 180
            th_c = (b + 0.5) / NTh * 180 - 90
            dc = np.array([np.sin(np.radians(ph_c)) * np.cos(np.radians(th_c)), np.sin(np.radians(th_c)),
                           np.cos(np.radians(ph_c)) * np.cos(np.radians(th_c))])
            tgt[a, b] = head.radius(dc[None])[0] * gap
            rin[a, b] = np.percentile(r[m], 12)

    def fill_smooth(g):
        # fill empty bins from their neighbours, then smooth (wrap in azimuth)
        import warnings
        for _ in range(40):
            if not np.isnan(g).any():
                break
            nb = np.stack([np.roll(g, 1, 0), np.roll(g, -1, 0),
                           np.pad(g, ((0, 0), (1, 0)), constant_values=np.nan)[:, :-1],
                           np.pad(g, ((0, 0), (0, 1)), constant_values=np.nan)[:, 1:]])
            with np.errstate(all="ignore"), warnings.catch_warnings():
                warnings.simplefilter("ignore")
                fill = np.nanmean(nb, 0)
            g = np.where(np.isnan(g), fill, g)
        g = np.nan_to_num(g)
        for _ in range(2):
            pad = np.pad(g, ((0, 0), (1, 1)), mode="edge")
            g = (g * 2 + np.roll(g, 1, 0) + np.roll(g, -1, 0) + pad[:, :-2] + pad[:, 2:]) / 6
        return g
    tgt, rin = fill_smooth(tgt), fill_smooth(rin)
    # bilinear lookup per vertex
    p0, t0 = np.floor(fp).astype(int), np.floor(ft).astype(int)
    a, b = fp - p0, ft - t0

    def look(g):
        return ((1 - a) * (1 - b) * g[p0 % NPh, t0] + a * (1 - b) * g[(p0 + 1) % NPh, t0]
                + (1 - a) * b * g[p0 % NPh, t0 + 1] + a * b * g[(p0 + 1) % NPh, t0 + 1])
    off = tgt - rin
    print("  shrinkwrap offset range", round(float(off.min()), 3), round(float(off.max()), 3), "thickness x", thick)
    o = look(tgt) + thick * (r - look(rin)) - r
    out = d * (r + o)[:, None]
    # nape: the short back of the pixie stops above the nape of the longer game skulls (Arin):
    # the lower back is drawn down a little so the inside of the hair does not show
    back = np.clip(-out[:, 2] / head.rz, 0, 1) ** 1.5
    below = np.maximum(0.25 - out[:, 1], 0)
    out[:, 1] -= 0.35 * below * back
    # floor: the bins are coarse (15 degrees) and seat only the inner percentile, so some
    # vertices (a fringe over the forehead, the deep inner layer) stay under the faces of the
    # game heads and the forehead pokes through. Every vertex is kept on or above the fine
    # envelope of every face (curly_hair.Head.radius) with the same gap.
    rn = np.linalg.norm(out, axis=1)
    dn = out / rn[:, None]
    floor = head.radius(dn) * gap
    low = rn < floor
    print("  vertices lifted onto the head envelope", int(low.sum()))
    out = dn * np.maximum(rn, floor)[:, None]
    return to_bone(head.C + out)


def fit(P, skin_v, heads):
    """design space (x side, y up, z front) -> head-bone space of the reference head"""
    h = heads[FOLDER]
    s_ = P[skin_v]
    lo, hi = np.percentile(s_, 0.5, axis=0), np.percentile(s_, 99.5, axis=0)
    half = (hi[0] - lo[0]) / 2
    top, front, cx = hi[1], hi[2], (hi[0] + lo[0]) / 2
    return h, half, top, front, cx


def toon_texture(P, N, UV, idx, img, up):
    """grey anime shading baked on the UVs: (SIZE, SIZE) RGB"""
    H = W = SIZE
    out = np.zeros((H, W)); cov = np.zeros((H, W), bool)
    hair_mean = None
    L_img = luma(img)
    rng = np.random.default_rng(3)
    light = np.array([0.35, 0.75, 0.55]); light /= np.linalg.norm(light)
    ytop, ybot = P[:, 1].max(), P[:, 1].min()
    for t in idx:
        uv = UV[t] * [W, H]
        x0, y0 = np.floor(uv.min(0)).astype(int); x1, y1 = np.ceil(uv.max(0)).astype(int)
        xs, ys = np.meshgrid(np.arange(max(x0, 0), min(x1 + 1, W)), np.arange(max(y0, 0), min(y1 + 1, H)))
        if not xs.size:
            continue
        p = np.c_[xs.ravel() + 0.5, ys.ravel() + 0.5]
        a, b, c = uv
        d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
        if abs(d) < 1e-9:
            continue
        w0 = ((b[1] - c[1]) * (p[:, 0] - c[0]) + (c[0] - b[0]) * (p[:, 1] - c[1])) / d
        w1 = ((c[1] - a[1]) * (p[:, 0] - c[0]) + (a[0] - c[0]) * (p[:, 1] - c[1])) / d
        w2 = 1 - w0 - w1
        ins = (w0 >= -0.02) & (w1 >= -0.02) & (w2 >= -0.02)
        if not ins.any():
            continue
        Wb = np.c_[w0, w1, w2][ins]
        n = Wb @ N[t]; n /= np.linalg.norm(n, axis=1, keepdims=True) + 1e-9
        pos = Wb @ P[t]
        ndl = n @ light
        # three flat tones, soft steps
        sm = lambda e0, e1, x: np.clip((x - e0) / (e1 - e0), 0, 1)  # noqa: E731
        tone = 0.42 + 0.26 * sm(-0.05, 0.05, ndl) + 0.17 * sm(0.55, 0.62, ndl)
        # angel ring: a band a third of the way down, on the outward faces, broken in strands
        hf = (ytop - pos[:, 1]) / max(ytop - ybot, 1e-6)
        out_ = np.clip(n[:, 1] * 0.3 + np.hypot(n[:, 0], n[:, 2]) * 0.9, 0, 1)
        band = np.exp(-((hf - 0.3) / 0.07) ** 2) * out_
        brk = 0.5 + 0.5 * np.sin(np.arctan2(pos[:, 0], pos[:, 2]) * 23 + rng.uniform(0, 6.28))
        tone += 0.22 * band * (brk > 0.35)
        # a little of the original strand detail, posterized
        src = L_img[np.clip(((Wb @ UV[t])[:, 1] % 1) * (img.shape[0] - 1), 0, img.shape[0] - 1).astype(int),
                    np.clip(((Wb @ UV[t])[:, 0] % 1) * (img.shape[1] - 1), 0, img.shape[1] - 1).astype(int)]
        yy, xx = ys.ravel()[ins], xs.ravel()[ins]
        out[yy, xx] = tone
        cov[yy, xx] = True
        if hair_mean is None:
            hair_mean = []
        hair_mean.append((yy, xx, src))
    # strand detail relative to the hair's mean brightness
    allsrc = np.concatenate([s for _, _, s in hair_mean])
    m = np.median(allsrc)
    for yy, xx, s in hair_mean:
        out[yy, xx] *= np.clip(1 + 0.6 * (np.round(np.clip(s / max(m, 1e-3), 0.4, 1.6) * 3) / 3 - 1), 0.75, 1.2)
    # pad the islands so the seams do not show the background
    for _ in range(6):
        grown = out.copy(); g = cov.copy()
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            sh = np.roll(np.roll(out, dy, 0), dx, 1); sc = np.roll(np.roll(cov, dy, 0), dx, 1)
            add = ~g & sc
            grown[add] = sh[add]; g |= add
        out, cov = grown, g
    out[~cov] = 0.55
    im = Image.fromarray((np.clip(out, 0, 1) * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(0.6))
    return im.convert("RGB")


def write_rigged(path, Pq, Nq, UV, idx, tex_name, P_design):
    """mesh in the head-bone space of the template -> skinned GLB on the template skeleton"""
    j, data = load_glb(TEMPLATE)
    M = head_ibm(j, data)
    Minv = np.linalg.inv(M)
    p = (np.c_[Pq, np.ones(len(Pq))] @ Minv.T)[:, :3].astype(np.float32)
    n = Nq @ Minv[:3, :3].T
    n = (n / np.linalg.norm(n, axis=1, keepdims=True)).astype(np.float32)
    sk = j["skins"][0]
    names = [j["nodes"][k]["name"] for k in sk["joints"]]
    head = names.index("Bip01 Head")
    # weights: the head, except long locks below the ears, which go to the game's chains
    joints = np.zeros((len(p), 4), np.uint8); weights = np.zeros((len(p), 4), np.float32)
    joints[:, 0] = head; weights[:, 0] = 1
    ibm = accessor(j, data, sk["inverseBindMatrices"]).reshape(-1, 4, 4)
    bone_pos = {nm: (np.linalg.inv(ibm[k].T) @ np.array([0, 0, 0, 1.0]))[:3] for k, nm in enumerate(names)}
    # head-space positions of the chain bones
    # side chains only: the back chain (Bip01 Ponytail1) swings far in the game keys and
    # throws the whole back of a wide hairstyle backwards
    chains = [c for c in ("Bone_L_Ponytail", "Bone_R_Ponytail") if c in names]
    cpos = {c: (M @ np.r_[bone_pos[c], 1])[:3] for c in chains}
    hh = heads_ref()
    ear = hh["top"] + 0.75 * (hh["chin"] - hh["top"])  # below this (head-bone X grows downward), locks swing
    t = np.clip((Pq[:, 0] - ear) / (0.5 * (hh["chin"] - hh["top"])), 0, 1)
    if chains and (t > 0).any() and not os.environ.get("NOCHAIN"):
        d = np.stack([np.linalg.norm(Pq - cpos[c], axis=1) for c in chains], 1)
        near = d.argmin(1)
        joints[:, 1] = [names.index(chains[k]) for k in near]
        weights[:, 1] = t * 0.45
        weights[:, 0] = 1 - weights[:, 1]
    # buffers
    blobs = []

    def add(arr, target=None):
        b = arr.tobytes()
        off = sum(len(x) for x in blobs)
        blobs.append(b + b"\0" * (-len(b) % 4))
        bv = {"buffer": 0, "byteOffset": off, "byteLength": len(b)}
        if target:
            bv["target"] = target
        return bv
    ib = accessor(j, data, sk["inverseBindMatrices"]).astype(np.float32)
    views, accs = [], []

    def acc(arr, ctype, typ, target=None, minmax=False):
        views.append(add(arr, target))
        a = {"bufferView": len(views) - 1, "componentType": ctype, "count": len(arr), "type": typ}
        if minmax:
            a["min"], a["max"] = arr.min(0).tolist(), arr.max(0).tolist()
        accs.append(a)
        return len(accs) - 1
    a_ibm = acc(ib.reshape(-1, 16), 5126, "MAT4")
    a_p = acc(p, 5126, "VEC3", 34962, True)
    a_n = acc(n, 5126, "VEC3", 34962)
    a_uv = acc(UV.astype(np.float32), 5126, "VEC2", 34962)
    a_j = acc(joints, 5121, "VEC4", 34962)
    a_w = acc(weights, 5126, "VEC4", 34962)
    a_i = acc(idx.astype(np.uint32).ravel(), 5125, "SCALAR", 34963)
    sk["inverseBindMatrices"] = a_ibm
    j["accessors"], j["bufferViews"] = accs, views
    j["materials"] = [{"name": tex_name, "pbrMetallicRoughness": {"metallicFactor": 0.0, "roughnessFactor": 0.9},
                       "doubleSided": True, "extras": {"texture": tex_name, "slot": 0}}]
    j["meshes"] = [{"name": "hair", "primitives": [{"attributes": {"POSITION": a_p, "NORMAL": a_n, "TEXCOORD_0": a_uv,
                                                                  "JOINTS_0": a_j, "WEIGHTS_0": a_w},
                                                   "indices": a_i, "material": 0}]}]
    for nd in j["nodes"]:
        if "mesh" in nd:
            nd["mesh"] = 0
    j.pop("animations", None)
    blob = b"".join(blobs)
    j["buffers"] = [{"byteLength": len(blob)}]
    write_glb(j, bytearray(blob), path)


_heads = None


def heads_ref():
    return json.load(open("data/hair/heads.json", encoding="utf-8"))[FOLDER]


def main():
    heads = json.load(open("data/hair/heads.json", encoding="utf-8"))
    from curly_hair import Head
    head = Head(json.load(open("viewer/manifest.json", encoding="utf-8")), heads, os.path.abspath("viewer"))
    entries = []
    for gid, (fr, ks, dy, thick) in GEN.items():
        P, N, UV, idx, img = read_raw(os.path.join(OUT, "_raw", f"{gid}.glb"))
        hair, skin = split(P, UV, idx, img)
        N = smooth_normals(P, idx)
        skin_v = np.unique(idx[skin])
        h, half, top, front, cx = fit(P, skin_v, heads)
        sk = h["skull"]
        s = h["half"] / half * ks
        if EYE[0] is not None:
            # the hair covers the cheeks of these models: the face width under-reads, and
            # the height from the eyes to the chin is the surer measure
            s_eye = (h["chin"] - h["eye"]) / (EYE[0] - EYE[1])
            print("  scale by width", round(s, 3), "by eye-chin", round(s_eye, 3))
        # design (x side, y up, z front) -> head bone (X down, Y side, Z front)
        Hf = h["chin"] - h["top"]
        if EYE[0] is not None:
            # the fringe ends where it ends on the model's own face: eyes on the game eyes,
            # chin on the game chin (sized on the width, the fringe floated above the forehead)
            s = s_eye * ks
            X = h["eye"] + dy * Hf - s * (P[:, 1] - EYE[0])
        else:
            X = sk["crown"] + dy * Hf - s * (P[:, 1] - top)
        q = np.c_[X, s * (P[:, 0] - cx), h["front"] + s * (P[:, 2] - front)]
        q = shrinkwrap(q, head, thick=thick)
        # normals of the moved surface, in head-bone space
        N = smooth_normals(q, idx)
        nq = N
        # keep the hair triangles and their vertices only
        hidx = idx[hair]
        used = np.unique(hidx)
        remap = -np.ones(len(P), np.int64); remap[used] = np.arange(len(used))
        from curly_hair import to_design
        tex = toon_texture(to_design(q[used]), to_design(nq[used]), UV[used], remap[hidx], img, None)
        tex_name = f"gen_{gid}_hair.png"
        tex.save(os.path.join(OUT, tex_name))
        write_rigged(os.path.join(OUT, f"{gid}.glb"), q[used], nq[used], UV[used], remap[hidx], tex_name, P[used])
        print(gid, len(hidx), "hair tris of", len(idx), "| scale", round(s, 3))
        entries.append({"model": f"gen_{gid}", "id": f"gen_{gid}", "name": f"gen {gid}", "fr": fr,
                        "glb": f"../{OUT}/{gid}.glb", "folder": FOLDER, "owner": FOLDER, "textures": [],
                        "over": False, "tris": int(len(hidx)), "texture": tex_name, "texture_url": f"../{OUT}/{tex_name}"})
    path = "data/hair/combos.json"
    cur = json.load(open(path, encoding="utf-8")) if os.path.exists(path) else []
    cur = [e for e in cur if not e["model"].startswith("gen_")] + entries
    json.dump(cur, open(path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)


if __name__ == "__main__":
    main()
