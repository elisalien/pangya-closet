"""New clothes made from the game's own garments: reshaped models and derived textures.

Casual and streetwear basics, built on the T-shirts, sweaters, hoodies, trousers and sneakers
of every character:

- textures (from the garment's own texture: its folds and seams are kept, its print removed
  when the recipe asks for a plain fabric):
    plain colours, heather grey, wool knit (the rib pattern is taken from the game's white
    knit sweater, f_ts_16-03), Breton stripes, camouflage, tie-dye, denim washes, full black
    or white sneakers.
- models (vertices of the game model moved or added, skinning kept):
    "col roulé": a rolled turtleneck grown from the neckline loop, skinned to the neck bone;
    "oversize": the garment inflated along its normals, longer hem;
    "large": trousers widened toward the ankle (wide leg / baggy).

Usage: python -I tools/clothes_variants.py viewer/manifest.json [--only female,male]
Writes data/clothes/<folder>/*.png|*.glb and data/clothes/variants.json, which the viewer
adds after the game's items ({"textures": {key: [path, null]}, "items": {folder: {slot: [...]}}}).
"""
import json
import zlib
import os
import re
import struct
import sys

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

sys.path.insert(0, os.path.dirname(__file__))
from nail_masks import load_glb  # noqa: E402

OUT = "data/clothes"
TEX = 256  # derived textures are written at this size (game textures are 64-256)
KNIT_SRC = ("female", "f_ts_16-03.jpg")

# ---------------------------------------------------------------- selection
CATS = {
    # category: (slot, regex on the French name, how many models per character)
    "tee": ("top", r"\bt-shirt|débardeur", 2),
    "knit": ("top", r"\bpull|tricot|col roulé", 2),
    "hoodie": ("top", r"capuche|sweat|survêtement|haut de surv|blouson|parka", 2),
    "denim": ("bottom", r"\bjean|denim", 2),
    "pants": ("bottom", r"pantalon|cargo|bas de surv|\bshort\b", 2),
    "sneakers": ("shoes", r"basket", 1),
}
SKIP = re.compile(r"bikini|bain|robe|salopette|nuit|cuir|dentelle|ruban|maillot", re.I)

# colours (sRGB hex)
PLAIN = {"blanc cassé": "#ece6da", "noir": "#26272b", "marine": "#27324a", "sauge": "#9aa98d",
         "terracotta": "#b8613f", "gris chiné": "#a3a3a6", "sable": "#cdb894", "kaki": "#6b6b45",
         "crème": "#ede2c8", "camel": "#b88a55", "bordeaux": "#6d2333", "vert forêt": "#2f4a36",
         "moutarde": "#c79a2e", "lilas": "#a99ac4", "blanc": "#f2f2f0"}
CAMO = {"camo urbain": ["#5b5e63", "#8b8f94", "#2e3033", "#b9bcbf"],
        "camo kaki": ["#5d6339", "#8a8656", "#3b3a26", "#a89a6b"],
        "camo désert": ["#c2a878", "#9c8158", "#e0cfa5", "#6e5a3f"]}
TIEDYE = {"tie-dye pastel": ["#f5b6c8", "#b7d8f5", "#f8e3a1", "#c8b6f0"],
          "tie-dye néon": ["#ff4fa3", "#35d0ff", "#c6ff3a", "#ff9a2e"]}
STRIPES = {"marinière": ("#f1efe8", "#23305a"), "rayé noir": ("#f1efe8", "#202124")}
DENIM = {"denim noir": ("#2b2c30", 0.35), "denim délavé": ("#9fb7d4", 0.75), "denim gris": ("#76797f", 0.45)}

# pixel "cybersigil" chest prints: (shirt colour, ink colour, glyph seed)
SIGIL = {"sigil noir": ("#1f2023", "#f2f2f0", 0), "sigil blanc": ("#ece6da", "#1f2023", 2),
         "sigil néon": ("#1f2023", "#9dff3a", 4), "sigil gris": ("#a3a3a6", "#1f2023", 5)}

# all-over Y2K pixel prints: (base colour, sprite colour, second sprite colour)
Y2K = {"y2k rose": ("#f7c6dd", "#ffffff", "#ff4fa3"), "y2k bleu": ("#bfe0ff", "#ffffff", "#7a5cff"),
       "y2k noir": ("#1f2023", "#c6ff3a", "#d9dce3"), "y2k lilas": ("#cbb8f2", "#ffffff", "#ff7ac4")}
SPRITES = [  # 9 x 9 pixel sprites (1 = colour 1, 2 = colour 2)
    ["000010000", "000111000", "000111000", "111111111", "011111110", "001111100", "011101110", "110000011", "000000000"],
    ["000000000", "011000110", "122101221", "122212221", "122222221", "012222210", "001222100", "000121000", "000010000"],
    ["000000000", "110000011", "121000121", "122101221", "012212210", "001111100", "012212210", "121000121", "110000011"],
    ["000010000", "000010000", "000121000", "011222110", "000121000", "000010000", "000010000", "000000000", "000000000"],
]

# what each category gets: list of (model op or None, texture recipe)
PLAN = {
    "tee": [(None, "plain:blanc cassé"), (None, "plain:noir"), (None, "heather:gris chiné"),
            (None, "plain:sauge"), (None, "stripes:marinière"),
            ("oversize", "plain:noir"), ("oversize", "heather:gris chiné"), ("oversize", "tiedye:tie-dye pastel"),
            ("oversize", "y2k:y2k noir"), ("oversize", "plain:blanc cassé"), (None, "y2k:y2k bleu"),
            (None, "sigil:sigil blanc"), (None, "sigil:sigil néon"), ("oversize", "sigil:sigil gris"),
            ("turtleneck", "knit:crème"), ("turtleneck", "knit:camel"), ("turtleneck", "knit:noir"),
            ("turtleneck", "knit:bordeaux"), ("turtleneck", "knit:gris chiné")],
    "knit": [(None, "knit:crème"), (None, "knit:camel"), (None, "knit:vert forêt"), (None, "knit:gris chiné"),
             ("turtleneck", "knit:crème"), ("turtleneck", "knit:moutarde"), ("turtleneck", "knit:marine")],
    "hoodie": [(None, "plain:noir"), (None, "heather:gris chiné"), (None, "y2k:y2k rose"),
               (None, "tiedye:tie-dye néon"), ("oversize", "plain:noir"), ("oversize", "plain:sable"),
               ("oversize", "y2k:y2k lilas"), ("oversize", "plain:lilas")],
    "denim": [(None, "denim:denim noir"), (None, "denim:denim délavé"), ("wide", "denim:denim délavé"),
              ("wide", "denim:denim noir"), ("wide", "denim:denim gris")],
    "pants": [(None, "plain:noir"), (None, "plain:kaki"), ("wide", "plain:noir"), ("wide", "plain:kaki"),
              ("wide", "plain:sable")],
    "sneakers": [(None, "plain:blanc"), (None, "plain:noir"), (None, "plain:sable")],
}
# extra variants for one game item: (folder, model) -> [(model op, recipe)]
SPECIAL = {
    # Hana's cat parka "Parka Ponta" as a plain hoodie: ears and top tab removed
    ("female", "f_ts_05_!pv!la!ha"): [("noears", "tone:gris chiné"), ("noears", "tone:noir"), ("noears", "tone:sable"),
                                      ("noears", "tone:sauge"), ("noears", "tone:bordeaux"), ("noears", "y2k:y2k rose"),
                                      ("noears", "y2k:y2k noir")],
}
# clean-up applied to a game item before any variant: (folder, model) -> op
PRE = {
    # Karen Araragi's track top: chest bow, its ribbons and the small bow at the waist removed
    ("female", "f_ts_70_!hn!pv!la"): "nobow",
}
OP_LABEL = {"oversize": "oversize", "turtleneck": "col roulé", "wide": "jambes larges"}
STYLE = {"plain": "uni", "heather": "", "knit": "laine", "stripes": "", "camo": "", "tiedye": "", "denim": ""}


# ---------------------------------------------------------------- glb in / out
NCOMP = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}
DT = {5126: np.float32, 5123: np.uint16, 5125: np.uint32, 5121: np.uint8}


class Glb:
    def __init__(self, path):
        self.j, data = load_glb(path)
        self.arr = []
        for a in self.j["accessors"]:
            bv = self.j["bufferViews"][a["bufferView"]]
            n, dt = NCOMP[a["type"]], DT[a["componentType"]]
            off = bv.get("byteOffset", 0) + a.get("byteOffset", 0)
            x = np.frombuffer(data, dt, a["count"] * n, off).copy()
            self.arr.append(x.reshape(a["count"], n) if n > 1 else x)
        sk = self.j["skins"][0]
        self.names = [self.j["nodes"][k]["name"] for k in sk["joints"]]
        ibm = self.arr[sk["inverseBindMatrices"]].reshape(-1, 4, 4)
        self.bone = {n: np.linalg.inv(ibm[i].T)[:3, 3] for i, n in enumerate(self.names)}

    def prims(self):
        for pr in self.j["meshes"][0]["primitives"]:
            tex = self.j["materials"][pr["material"]].get("extras", {}).get("texture", "")
            yield pr, tex

    def save(self, path):
        blob, views = bytearray(), []
        for i, (a, x) in enumerate(zip(self.j["accessors"], self.arr)):
            x = np.ascontiguousarray(x.astype(DT[a["componentType"]]))
            blob += b"\0" * (-len(blob) % 4)
            views.append({"buffer": 0, "byteOffset": len(blob), "byteLength": x.nbytes})
            blob += x.tobytes()
            a["bufferView"], a["count"] = i, len(x)
            a.pop("byteOffset", None)
            if a["type"] == "VEC3" and a["componentType"] == 5126:
                a["min"], a["max"] = x.min(0).tolist(), x.max(0).tolist()
        self.j["bufferViews"], self.j["buffers"] = views, [{"byteLength": len(blob)}]
        js = json.dumps(self.j, separators=(",", ":")).encode()
        js += b" " * (-len(js) % 4)
        blob += b"\0" * (-len(blob) % 4)
        with open(path, "wb") as f:
            f.write(struct.pack("<III", 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(blob)))
            f.write(struct.pack("<II", len(js), 0x4E4F534A) + js)
            f.write(struct.pack("<II", len(blob), 0x004E4942) + bytes(blob))


def is_skin(tex):
    return "skin" in tex.lower()


def weld(P):
    _, inv = np.unique(np.round(P, 4), axis=0, return_inverse=True)
    return inv.ravel()


def garment_verts(g):
    """indices of the vertices used by the garment (non-skin) and by the skin primitives"""
    cloth, skin = set(), set()
    for pr, tex in g.prims():
        (skin if is_skin(tex) else cloth).update(g.arr[pr["indices"]].tolist())
    return np.array(sorted(cloth)), np.array(sorted(skin))


def smooth_normals(P, N, idx_w):
    """normals averaged over welded positions (no crack along the UV seams)"""
    acc = np.zeros((idx_w.max() + 1, 3))
    np.add.at(acc, idx_w, N)
    acc /= np.maximum(np.linalg.norm(acc, axis=1, keepdims=True), 1e-9)
    return acc[idx_w]


def skin_falloff(g, P, cloth, skin, radius):
    """0 on the garment vertices that touch a skin piece (neck, wrists), 1 farther than radius"""
    w = np.ones(len(P))
    if len(skin):
        from scipy.spatial import cKDTree
        d, _ = cKDTree(P[skin]).query(P[cloth])
        w[cloth] = np.clip(d / radius, 0, 1) ** 1.5
    return w


# ---------------------------------------------------------------- model ops
def op_oversize(g):
    pr0 = g.j["meshes"][0]["primitives"][0]["attributes"]
    P, N = g.arr[pr0["POSITION"]], g.arr[pr0["NORMAL"]]
    cloth, skin = garment_verts(g)
    neck, pelvis = g.bone["Bip01 Neck"], g.bone["Bip01 Pelvis"]
    H = neck[1] - pelvis[1]
    w = skin_falloff(g, P, cloth, skin, 0.35 * H)
    Ns = smooth_normals(P, N, weld(P))
    m = np.zeros(len(P), bool)
    m[cloth] = True
    d = (0.055 * H) * w
    P2 = P.copy()
    P2[m] += Ns[m] * d[m, None]
    # longer, looser body: the hem (below the waist line) drops, the lower body widens a bit more
    low = m & (P[:, 1] < pelvis[1] + 0.45 * H)
    t = np.clip((pelvis[1] + 0.45 * H - P[:, 1]) / (0.45 * H), 0, 1)
    P2[low, 1] -= 0.18 * H * t[low] * w[low]
    P2[low] += Ns[low] * (0.03 * H * t[low] * w[low])[:, None]
    g.arr[pr0["POSITION"]] = P2.astype(np.float32)
    return True


def op_shorten(g):
    """a long top (sweater dress, tunic) folded up to the hips so it sits over trousers and
    skirts: the length below the hip line is compressed (tips stay closed, texture kept) and
    the lower part pushed out a little, over the waistband of the bottom."""
    at = g.j["meshes"][0]["primitives"][0]["attributes"]
    P, N = g.arr[at["POSITION"]], g.arr[at["NORMAL"]]
    cloth, skin = garment_verts(g)
    neck, pelvis = g.bone["Bip01 Neck"], g.bone["Bip01 Pelvis"]
    H = neck[1] - pelvis[1]
    if not len(cloth) or P[cloth, 1].min() > pelvis[1] - 0.25 * H:
        return False
    hem = pelvis[1] - 0.12 * H
    Ns = smooth_normals(P, N, weld(P))
    P2 = P.copy()
    m = np.zeros(len(P), bool)
    m[cloth] = True
    d = hem - P[:, 1]
    below = m & (d > 0)
    P2[below, 1] = hem - 0.06 * H * (1 - np.exp(-d[below] / (0.06 * H)))
    # over the waistband: lower body pushed out, fading in from the waist
    t = np.clip((pelvis[1] + 0.35 * H - P[:, 1]) / (0.35 * H), 0, 1)
    P2[m] += Ns[m] * (0.05 * H * t[m])[:, None]
    g.arr[at["POSITION"]] = P2.astype(np.float32)
    return True


def op_wide(g):
    pr0 = g.j["meshes"][0]["primitives"][0]["attributes"]
    P = g.arr[pr0["POSITION"]]
    cloth, skin = garment_verts(g)
    P2 = P.copy()
    for side in ("R", "L"):
        th, ca, ft = (g.bone[f"Bip01 {side} {b}"] for b in ("Thigh", "Calf", "Foot"))
        sel = cloth[(np.sign(P[cloth, 0]) == np.sign(th[0])) & (P[cloth, 1] < th[1])]
        if not len(sel):
            continue
        y = P[sel, 1]
        # leg axis at the vertex height (thigh -> calf -> foot)
        ys = np.array([ft[1], ca[1], th[1]])
        cx = np.interp(y, ys, [ft[0], ca[0], th[0]])
        cz = np.interp(y, ys, [ft[2], ca[2], th[2]])
        t = np.clip((th[1] - y) / (th[1] - ft[1]), 0, 1)
        s = 1 + 0.75 * t ** 1.3
        P2[sel, 0] = cx + (P[sel, 0] - cx) * s
        P2[sel, 2] = cz + (P[sel, 2] - cz) * s
        # the hem falls a little on the shoe
        P2[sel, 1] -= 0.12 * np.clip((t - 0.8) / 0.2, 0, 1)
    g.arr[pr0["POSITION"]] = P2.astype(np.float32)
    return True


def boundary_loops(idx, w):
    """closed loops of boundary edges (welded ids), as lists of welded ids"""
    from collections import Counter, defaultdict
    E = Counter()
    for a, b, c in w[idx]:
        for e in ((a, b), (b, c), (c, a)):
            E[tuple(sorted(e))] += 1
    adj = defaultdict(list)
    for (a, b), c in E.items():
        if c == 1:
            adj[a].append(b)
            adj[b].append(a)
    loops, seen = [], set()
    for s in adj:
        if s in seen:
            continue
        loop, prev, cur = [s], None, s
        seen.add(s)
        while True:
            nxt = [n for n in adj[cur] if n != prev and (n not in seen or (n == s and len(loop) > 2))]
            if not nxt:
                break
            if nxt[0] == s:
                loops.append(loop)
                break
            prev, cur = cur, nxt[0]
            loop.append(cur)
            seen.add(cur)
    return loops


def op_turtleneck(g, rect, seg=8):
    """add a rolled turtleneck. Low poly like the game models (8 sides, 5 rings). Each ring
    follows the real cross-section of the body at its height (neck, then shoulders at the
    base): per angular sector, the outermost vertex of the model + a small margin, so the
    collar hugs the neck all around instead of being a round tube.
    rect: (u0, v0, u1, v1) plain fabric area of the garment texture for the collar's UVs."""
    prims = g.j["meshes"][0]["primitives"]
    at = prims[0]["attributes"]
    cloth_pr = [pr for pr, tex in g.prims() if not is_skin(tex)]
    if not cloth_pr or any(pr["attributes"] != at for pr in prims):
        return False
    P = g.arr[at["POSITION"]]
    neck, head = g.bone["Bip01 Neck"], g.bone["Bip01 Head"]
    nh = head[1] - neck[1]
    Q = P[np.unique(np.concatenate([g.arr[pr["indices"]] for pr in prims]))]
    if Q[:, 1].max() < neck[1] + 0.2 * nh:  # the model does not reach the neck
        return False
    # front neckline of the fabric: too low (off-shoulder, wide boat neck) = no turtleneck;
    # else the collar starts just inside it, so no skin shows between them
    cl, _ = garment_verts(g)
    fc = P[cl][(np.abs(P[cl][:, 0]) < 0.35) & (P[cl][:, 2] < 0)]
    if not len(fc) or fc[:, 1].max() < neck[1] + 0.1 * nh:
        return False
    yb, yt = min(neck[1] - 0.15 * nh, fc[:, 1].max() - 0.1 * nh), neck[1] + 0.68 * nh
    near = Q[(np.abs(Q[:, 0]) < 0.9 * nh) & (Q[:, 1] > neck[1]) & (Q[:, 1] < yt)]
    if len(near) < 6:
        return False
    cx, cz = 0.0, float((near[:, 2].min() + near[:, 2].max()) / 2)

    def section(y, tol):
        """outer radius per sector at height y (sector k centred on angle 2*pi*k/seg)"""
        sel = Q[np.abs(Q[:, 1] - y) < tol]
        ang = np.arctan2(sel[:, 2] - cz, sel[:, 0] - cx)
        r = np.hypot(sel[:, 0] - cx, sel[:, 2] - cz)
        out = np.full(seg, np.nan)
        for k in range(seg):
            c = 2 * np.pi * k / seg - np.pi / 2
            d = np.abs((ang - c + np.pi) % (2 * np.pi) - np.pi)
            m = (d < np.pi / seg * 1.2) & (r < 1.2 * nh)
            if m.any():
                out[k] = r[m].max()
        if np.isnan(out).all():
            return None
        ok = ~np.isnan(out)
        idx = np.arange(seg)
        return np.interp(idx, idx[ok], out[ok], period=seg)

    r_neck = section(neck[1] + 0.35 * nh, 0.3 * nh)
    r_base = section(yb, 0.12 * nh)
    if r_neck is None:
        return False
    if r_base is None:
        r_base = r_neck * 1.3
    r_base = np.minimum(r_base, r_neck * 1.6)
    mg = 0.06 * nh
    # (radius per sector, height): base on the shoulders, up the neck, rolled rim, fold down
    rings = [(r_base + mg * 0.5, yb), (r_neck + mg, neck[1] + 0.2 * nh), (r_neck + mg, yt),
             (r_neck + 2.4 * mg, yt - 0.02 * nh), (r_neck + 2.6 * mg, neck[1] + 0.3 * nh)]
    jn = g.names.index("Bip01 Neck")
    js = g.names.index("Bip01 Spine2") if "Bip01 Spine2" in g.names else None
    u0, v0, u1, v1 = rect
    newP, newN, newUV, newJ, newW, rows = [], [], [], [], [], []
    start = len(P)
    jdt, wdt = g.arr[at["JOINTS_0"]].dtype, g.arr[at["WEIGHTS_0"]].dtype
    for ri, (rad, y) in enumerate(rings):
        row = []
        for k in range(seg + 1):  # last column repeats the first one (UV seam at the back)
            a = 2 * np.pi * k / seg - np.pi / 2
            d = np.array([np.cos(a), 0, np.sin(a)])
            newP.append(np.array([cx, y, cz]) + d * rad[k % seg])
            newN.append(d)
            newUV.append([u0 + (u1 - u0) * k / seg, v0 + (v1 - v0) * ri / (len(rings) - 1)])
            t = 0.5 if (ri == 0 and js is not None) else 0.0
            newJ.append([jn, js if js is not None else 0, 0, 0])
            newW.append([1 - t, t, 0, 0])
            row.append(start + len(newP) - 1)
        rows.append(row)
    tris = []
    for ra, rb in zip(rows[:-1], rows[1:]):
        for k in range(seg):
            tris += [ra[k], rb[k], ra[k + 1], ra[k + 1], rb[k], rb[k + 1]]
    for key, new, dt in (("POSITION", newP, np.float32), ("NORMAL", newN, np.float32), ("TEXCOORD_0", newUV, np.float32),
                         ("JOINTS_0", newJ, jdt), ("WEIGHTS_0", newW, wdt)):
        arr = np.array(new, np.float64)
        if key == "WEIGHTS_0" and wdt != np.float32:
            arr = np.round(arr * np.iinfo(wdt).max)
        g.arr[at[key]] = np.concatenate([g.arr[at[key]], arr.astype(dt)])
    pr = cloth_pr[0]
    g.arr[pr["indices"]] = np.concatenate([g.arr[pr["indices"]], np.array(tris, dtype=g.arr[pr["indices"]].dtype)])
    return True


def boundary_loops(T, w):
    """holes of a triangle list (vertex indices T, welded ids w): each loop as vertex indices,
    ordered so that a fan over it faces the same way as the triangles around it."""
    W = w[T]
    rep, nxt = {}, {}
    count = {}
    for t, tw in zip(T, W):
        for k in range(3):
            a, b = tw[k], tw[(k + 1) % 3]
            rep.setdefault(a, t[k])
            key = (min(a, b), max(a, b))
            count[key] = count.get(key, 0) + 1
    for tw in W:
        for k in range(3):
            a, b = tw[k], tw[(k + 1) % 3]
            if count[(min(a, b), max(a, b))] == 1:
                nxt[b] = a  # the fill runs the edge the other way
    loops, seen = [], set()
    for s in nxt:
        if s in seen:
            continue
        lp, x = [], s
        while x in nxt and x not in seen:
            seen.add(x)
            lp.append(x)
            x = nxt[x]
        if x == s and len(lp) >= 3:
            loops.append(np.array([rep[v] for v in lp]))
    return loops


def op_noears(g, tex_img):
    """turn an animal hood into a plain hood: the ear corners are pulled back onto the
    rounded hood (ellipsoid fitted on the hood below the ears), the inner-ear faces
    (pink in the texture) and small pieces sitting on top (tab) are removed."""
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components
    at = g.j["meshes"][0]["primitives"][0]["attributes"]
    P, UV = g.arr[at["POSITION"]].copy(), g.arr[at["TEXCOORD_0"]]
    head = g.bone["Bip01 Head"]
    nh = head[1] - g.bone["Bip01 Neck"][1]
    w = weld(P)
    img = np.asarray(tex_img.convert("RGB"), np.float64) / 255
    hh, ww = img.shape[:2]
    cloth = [(pr, tex) for pr, tex in g.prims() if not is_skin(tex) and "hair" not in tex.lower()]
    keep_v = set()
    for pr, tex in cloth:
        T = g.arr[pr["indices"]].reshape(-1, 3)
        # pieces: connected components of the welded mesh
        W = w[T]
        n = w.max() + 1
        k, lab = connected_components(coo_matrix((np.ones(2 * len(W)), (np.r_[W[:, 0], W[:, 1]], np.r_[W[:, 1], W[:, 2]])),
                                                 shape=(n, n)), directed=False)
        tl = lab[W[:, 0]]
        big = np.bincount(tl).argmax()
        drop = np.zeros(len(T), bool)
        for L in np.unique(tl):
            q = P[T[tl == L].ravel()]
            if L != big and q[:, 1].min() > head[1] + 1.5 * nh:  # tab / bow on top of the hood
                drop[tl == L] = True
        uvc = UV[T].mean(1) % 1.0
        col = img[(uvc[:, 1] * hh).astype(int).clip(0, hh - 1), (uvc[:, 0] * ww).astype(int).clip(0, ww - 1)]
        pink = (col[:, 0] - col[:, 1] > 0.22) & (col[:, 0] > 0.55) & (P[T].mean(1)[:, 1] > head[1] + nh)
        drop |= pink
        before = {frozenset(w[lp]) for lp in boundary_loops(T, w)}
        T = T[~drop]
        # the inner-ear faces were the only cover of the ear's footprint: close the small holes
        # they leave (the main openings of the hood were there before and stay)
        fill = [lp for lp in boundary_loops(T, w) if len(lp) <= 8 and frozenset(w[lp]) not in before]
        add = [(lp[0], lp[i], lp[i + 1]) for lp in fill for i in range(1, len(lp) - 1)]
        if add:
            T = np.concatenate([T, np.array(add, T.dtype)])
        g.arr[pr["indices"]] = T.ravel()
        keep_v.update(T.ravel().tolist())
    hood = P[sorted(keep_v)]
    hood = hood[hood[:, 1] > head[1]]
    if len(hood) < 20:
        return False
    cy = head[1] + 1.9 * nh
    band = hood[np.abs(hood[:, 1] - cy) < 0.4 * nh]
    if len(band) < 4:
        return False
    rx = np.percentile(np.abs(band[:, 0]), 90)
    cz = (band[:, 2].min() + band[:, 2].max()) / 2
    rz = (band[:, 2].max() - band[:, 2].min()) / 2
    ry = np.percentile(hood[np.abs(hood[:, 0]) < 0.4 * rx, 1], 97) - cy
    # front flap of the animal face (muzzle / visor) hanging in front of the forehead
    for pr, tex in cloth:
        T = g.arr[pr["indices"]].reshape(-1, 3)
        c3 = P[T].mean(1)
        flap = (c3[:, 2] < cz - 0.55 * rz) & (np.abs(c3[:, 0]) < 0.6 * rx) & (c3[:, 1] > head[1] + 0.4 * nh) & (c3[:, 1] < cy + 0.25 * ry)
        T, c3 = T[~flap], c3[~flap]
        # teeth left on the cut rim: a triangle held by one edge hangs over the bangs with a gap
        # beside it; drop them until the front rim is clean
        front = (c3[:, 2] < cz - 0.3 * rz) & (c3[:, 1] > head[1])
        for _ in range(4):
            W = np.sort(w[T], 1)
            E = np.concatenate([W[:, [0, 1]], W[:, [1, 2]], W[:, [0, 2]]])
            _, inv, cnt = np.unique(E, axis=0, return_inverse=True, return_counts=True)
            free = (cnt[inv.ravel()] == 1).reshape(3, -1).sum(0)
            tooth = front & (free >= 2)
            if not tooth.any():
                break
            T, c3, front = T[~tooth], c3[~tooth], front[~tooth]
        g.arr[pr["indices"]] = T.ravel()
    up = P[:, 1] > cy
    e = np.sqrt((P[:, 0] / rx) ** 2 + ((P[:, 1] - cy) / ry) ** 2 + ((P[:, 2] - cz) / rz) ** 2)
    m = up & (e > 1)
    c = np.array([0, cy, cz])
    P[m] = c + (P[m] - c) / e[m, None]
    # hood opening: the front rim goes above the bangs (hair pieces of the model), so the
    # fringe comes out under the hood instead of being covered
    hair = [pr for pr, tex in g.prims() if "hair" in tex.lower()]
    if hair:
        hv = P[np.unique(np.concatenate([g.arr[pr["indices"]] for pr in hair]))]
        fr = hv[hv[:, 2] < cz - 0.3 * rz]
        if len(fr):
            top = fr[:, 1].max() + 0.03 * nh
            sel = np.zeros(len(P), bool)
            sel[sorted(keep_v)] = True
            sel &= (np.abs(P[:, 0]) < 0.7 * rx) & (P[:, 2] < cz - 0.45 * rz) & (P[:, 1] > head[1] + 0.4 * nh) & (P[:, 1] < top)
            t = np.clip(1 - np.abs(P[sel, 0]) / (0.7 * rx), 0, 1) ** 0.5
            P[sel, 1] = P[sel, 1] + (top - P[sel, 1]) * t
    g.arr[at["POSITION"]] = P.astype(np.float32)
    return True


def op_nobow(g):
    """remove the small separate pieces sitting on the front of the torso (bows, ribbons).
    The models face -Z."""
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components
    at = g.j["meshes"][0]["primitives"][0]["attributes"]
    P = g.arr[at["POSITION"]]
    w = weld(P)
    neck, pelvis = g.bone["Bip01 Neck"], g.bone["Bip01 Pelvis"]
    removed = 0
    for pr, tex in g.prims():
        if is_skin(tex):
            continue
        T = g.arr[pr["indices"]].reshape(-1, 3)
        W = w[T]
        n = w.max() + 1
        _, lab = connected_components(coo_matrix((np.ones(2 * len(W)), (np.r_[W[:, 0], W[:, 1]], np.r_[W[:, 1], W[:, 2]])),
                                                 shape=(n, n)), directed=False)
        tl = lab[W[:, 0]]
        cnt = np.bincount(tl)
        drop = np.zeros(len(T), bool)
        for L in np.unique(tl):
            q = P[T[tl == L].ravel()]
            small = cnt[L] < 0.3 * cnt.max()
            front = q[:, 2].mean() < -0.3 and np.abs(q[:, 0]).max() < 0.45
            torso = pelvis[1] - 0.2 < q[:, 1].mean() < neck[1]
            if small and front and torso:
                drop[tl == L] = True
        removed += drop.sum()
        g.arr[pr["indices"]] = T[~drop].ravel()
    return removed > 0


def raster_positions(g, tex_name, size):
    """per texel of a garment texture: 3D bind-pose position and face normal (nan = unused)"""
    at = g.j["meshes"][0]["primitives"][0]["attributes"]
    P, UV = g.arr[at["POSITION"]], g.arr[at["TEXCOORD_0"]]
    pos = np.full((size, size, 3), np.nan)
    nrm = np.zeros((size, size, 3))
    for pr, tex in g.prims():
        if tex.lower() != tex_name.lower():
            continue
        for t in g.arr[pr["indices"]].reshape(-1, 3):
            uv = UV[t] % 1.0 * size
            x0, y0 = np.floor(uv.min(0)).astype(int)
            x1, y1 = np.ceil(uv.max(0)).astype(int)
            x0, y0, x1, y1 = max(x0, 0), max(y0, 0), min(x1, size - 1), min(y1, size - 1)
            if x1 < x0 or y1 < y0:
                continue
            yy, xx = np.mgrid[y0:y1 + 1, x0:x1 + 1] + 0.5
            a, b, c = uv
            den = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
            if abs(den) < 1e-9:
                continue
            l1 = ((b[1] - c[1]) * (xx - c[0]) + (c[0] - b[0]) * (yy - c[1])) / den
            l2 = ((c[1] - a[1]) * (xx - c[0]) + (a[0] - c[0]) * (yy - c[1])) / den
            l3 = 1 - l1 - l2
            ins = (l1 > -0.02) & (l2 > -0.02) & (l3 > -0.02)
            q = P[t]
            fnorm = np.cross(q[1] - q[0], q[2] - q[0])
            fnorm /= max(np.linalg.norm(fnorm), 1e-9)
            pp = l1[..., None] * q[0] + l2[..., None] * q[1] + l3[..., None] * q[2]
            ys, xs = np.nonzero(ins)
            pos[ys + y0, xs + x0] = pp[ys, xs]
            nrm[ys + y0, xs + x0] = fnorm
    return pos, nrm


def sigil(seed, n=32):
    """symmetric thorny pixel glyph ("cybersigil") on an n x n grid"""
    rng = np.random.default_rng(seed)
    im = Image.new("L", (n, n), 0)
    d = ImageDraw.Draw(im)
    c = n // 2
    d.line([(c, int(n * 0.04)), (c, int(n * 0.96))], fill=255)
    k, y0 = int(n * rng.uniform(0.08, 0.13)), int(n * rng.uniform(0.35, 0.5))
    d.polygon([(c, y0 - k), (c + k, y0), (c, y0 + k), (c - k, y0)], outline=255)
    for _ in range(rng.integers(4, 7)):
        x, y = c, rng.uniform(0.12, 0.85) * n
        ang = rng.uniform(-1.2, 0.6)
        pts = [(x, y)]
        L, steps = rng.uniform(0.18, 0.42) * n, rng.integers(3, 6)
        for _ in range(steps):
            ang += rng.uniform(-0.9, 0.9)
            x += np.cos(ang) * L / steps
            y += np.sin(ang) * L / steps
            pts.append((min(x, n - 2), min(max(y, 1), n - 2)))
        d.line(pts, fill=255)
        for (x1, y1), (x2, y2) in zip(pts[:-1], pts[1:]):
            if rng.random() < 0.7:
                mx, my, dx, dy = (x1 + x2) / 2, (y1 + y2) / 2, x2 - x1, y2 - y1
                s_ = rng.choice([-1, 1]) * rng.uniform(0.25, 0.5)
                d.line([(mx, my), (mx + dx * 0.35 - dy * s_, my + dy * 0.35 + dx * s_)], fill=255)
        if rng.random() < 0.5:
            x, y = pts[-1]
            a0 = int(rng.integers(0, 360))
            d.arc([x - 2, y - 2, x + 2, y + 2], a0, a0 + 200, fill=255)
    a = np.array(im) > 0
    return a | a[:, ::-1]


def sigil_print(out, g, tex_name, seed, ink, size):
    """stamp a pixel sigil on the chest, projected from the front in 3D (not stretched by the UVs)"""
    pos, nrm = raster_positions(g, tex_name, size)
    if "Bip01 Neck" not in g.bone or "Bip01 Pelvis" not in g.bone:
        return out
    neck, pelvis = g.bone["Bip01 Neck"], g.bone["Bip01 Pelvis"]
    H = neck[1] - pelvis[1]
    cy, half = pelvis[1] + 0.55 * H, 0.3 * H
    glyph = sigil(seed)
    n = glyph.shape[0]
    with np.errstate(invalid="ignore"):
        gx = ((pos[..., 0] + half) / (2 * half) * n)
        gy = ((cy + half - pos[..., 1]) / (2 * half) * n)
        ok = (nrm[..., 2] < -0.25) & (gx >= 0) & (gx < n) & (gy >= 0) & (gy < n) & ~np.isnan(pos[..., 0])
    hit = np.zeros(ok.shape, bool)
    ys, xs = np.nonzero(ok)
    hit[ys, xs] = glyph[gy[ys, xs].astype(int), gx[ys, xs].astype(int)]
    out[hit] = ink
    return out


def y2k_print(out, g, tex_name, cols, size):
    """all-over pixel sprites, projected in 3D (front/back on X-Y, sides on Z-Y), so they
    are not stretched by the UV layout"""
    pos, nrm = raster_positions(g, tex_name, size)
    if "Bip01 Neck" not in g.bone or "Bip01 Pelvis" not in g.bone:
        return out
    neck, pelvis = g.bone["Bip01 Neck"], g.bone["Bip01 Pelvis"]
    cell = 0.2 * (neck[1] - pelvis[1])
    px = cell / 13  # sprite pixel size (9 px sprite + margin in a 13 px cell)
    side = np.abs(nrm[..., 0]) > np.abs(nrm[..., 2])
    with np.errstate(invalid="ignore"):
        h = np.where(side, pos[..., 2] * np.sign(nrm[..., 0] + 1e-9), pos[..., 0])
        v = -pos[..., 1]
        ci, cj = np.floor(v / cell), np.floor(h / cell + 0.5 * (np.floor(v / cell) % 2))
        lx = np.floor((h / cell + 0.5 * (ci % 2) - cj) * 13).astype(int) - 2
        ly = np.floor((v / cell - ci) * 13).astype(int) - 2
    valid = ~np.isnan(pos[..., 0]) & (lx >= 0) & (lx < 9) & (ly >= 0) & (ly < 9)
    ys, xs = np.nonzero(valid)
    k = ((ci[ys, xs] * 7 + cj[ys, xs] * 3).astype(int)) % len(SPRITES)
    for idx in range(len(SPRITES)):
        spr = np.array([[int(c) for c in row] for row in SPRITES[idx]])
        sel = k == idx
        val = spr[ly[ys[sel], xs[sel]], lx[ys[sel], xs[sel]]]
        for c in (1, 2):
            m = val == c
            out[ys[sel][m], xs[sel][m]] = cols[c - 1]
    return out


# ---------------------------------------------------------------- textures
def hex_rgb(h):
    return np.array([int(h[i:i + 2], 16) for i in (1, 3, 5)], np.float64) / 255


def uv_mask(g, tex_name, size):
    """texels covered by the triangles that use this texture"""
    im = Image.new("L", (size, size), 0)
    dr = ImageDraw.Draw(im)
    for pr, tex in g.prims():
        if tex.lower() != tex_name.lower():
            continue
        uv = g.arr[pr["attributes"]["TEXCOORD_0"]]
        for t in g.arr[pr["indices"]].reshape(-1, 3):
            p = uv[t] % 1.0 * size  # PangYa UVs: top-left origin, like the image rows
            dr.polygon([tuple(x) for x in p], fill=255)
    m = np.array(im) > 0
    return ndimage.binary_dilation(m, iterations=2)


def skin_like(rgb, ref, loose=False):
    """texels of the character's own skin colour (skin painted inside a garment texture)"""
    if ref is None:
        return np.zeros(rgb.shape[:2], bool)
    # chroma (colour without its light) close to the skin, at any shading
    lum = rgb.sum(-1, keepdims=True) + 1e-6
    ch, rch = rgb / lum, ref / ref.sum()
    rl = ref.sum()
    l = lum[..., 0]
    if loose:
        # also the paler, darker or less clean skin of a patch's rim (blend with the fabric)
        return (np.linalg.norm(ch - rch, axis=-1) < 0.06) & (l > 0.3 * rl) & (l < 1.35 * rl)
    return (np.linalg.norm(ch - rch, axis=-1) < 0.035) & (l > 0.45 * rl) & (l < 1.15 * rl)


def skin_area(rgb, mask, ref):
    """skin painted inside the garment, as whole patches. The strict colour test alone left
    holes in the patches (shaded or JPEG-noisy skin texels) and a ragged rim (texels blending
    skin into the fabric): those took the new pattern, stripe specks and a pale fringe inside
    the skin, plain to see once the viewer darkens the skin."""
    core = mask & skin_like(rgb, ref)
    if not core.any():
        return core
    # only solid skin is cleaned up: cream or beige fabric next to a pale skin passes the colour
    # test in scattered texels, and filling around those took whole garments for skin (Lucia's
    # cream shirt and corset). Solid: what survives an opening, and the skin texels around it.
    solid = ndimage.binary_dilation(ndimage.binary_opening(core, iterations=2), iterations=2) & core
    if not solid.any():
        return core
    # the rim: texels of a skin-like colour next to the patch (blend of skin and fabric)
    s = ndimage.binary_dilation(solid, iterations=4, mask=mask & skin_like(rgb, ref, loose=True)) | solid
    # one-texel notches along the edge
    s |= ndimage.binary_closing(s, iterations=1) & mask

    # fabric specks inside a patch (most of their rim in the garment is skin) are skin
    fab = mask & ~s
    lab, k = ndimage.label(fab)
    for i, sl in enumerate(ndimage.find_objects(lab), 1):
        if sl is None:
            continue
        sl = tuple(slice(max(0, a.start - 1), a.stop + 1) for a in sl)
        c = lab[sl] == i
        n = c.sum()
        if n >= 400:
            continue
        rim = ndimage.binary_dilation(c) & ~c & mask[sl]
        # small: mostly skin around; larger (a pale highlight): skin all around
        if rim.any() and s[sl][rim].mean() > (0.7 if n < 80 else 0.9):
            s[sl] |= c
    # skin specks on the fabric are fabric
    lab, k = ndimage.label(s)
    if k:
        sizes = ndimage.sum(s, lab, range(1, k + 1))
        s &= ~np.isin(lab, 1 + np.flatnonzero(sizes < 8))
    # scattered skin-coloured texels away from the solid skin stay as the strict test says
    return s | core


_skin = {}


def skin_ref(manifest, char):
    """sRGB skin colour of a character: median of its hand texture"""
    f = char["folder"]
    if f not in _skin:
        _skin[f] = None
        it = char["base"].get("hn") or char["base"].get("fc")
        if it:
            g = Glb(os.path.normpath(os.path.join("viewer", it["glb"])))
            for _, tex in g.prims():
                p = texture_path(manifest, tex, f)
                if p and os.path.exists(p):
                    rgb = np.asarray(Image.open(p).convert("RGB").resize((TEX, TEX)), np.float64) / 255
                    m = uv_mask(g, tex, TEX)
                    if m.sum() > 50:
                        _skin[f] = np.median(rgb[m], 0)
                        break
    return _skin[f]


def blur_masked(x, m, sigma):
    num = ndimage.gaussian_filter(np.where(m, x, 0.0), sigma)
    den = ndimage.gaussian_filter(m.astype(np.float64), sigma)
    return num / np.maximum(den, 1e-6)


class Fabric:
    """analysis of one garment texture: shading, fabric area, detail"""

    def __init__(self, img, mask, skin=None):
        rgb = np.asarray(img.convert("RGB").resize((TEX, TEX), Image.LANCZOS), np.float64) / 255
        self.uv = mask
        m = mask & ~skin_area(rgb, mask, skin)
        # a piece that is almost all skin keeps the strict test's few fabric texels
        if m.sum() < 50:
            m = mask & ~skin_like(rgb, skin)
        if m.sum() < 50:
            m = mask
        # skin texels the strict test misses (the patch's rim, blending into the old fabric;
        # specks and highlights inside it) are repainted as plain skin at their own brightness:
        # left as they were, the viewer's skin tone missed them too, a pale rim on a dark skin
        if skin is not None:
            rim = mask & ~m & ~skin_like(rgb, skin)
            lw = np.array([0.299, 0.587, 0.114])
            k = np.clip((rgb @ lw) / max(skin @ lw, 1e-3), 0.6, 1.1)
            rgb = np.where(rim[..., None], np.clip(skin * k[..., None], 0, 1), rgb)
        self.rgb, self.mask = rgb, m
        L = rgb @ np.array([0.299, 0.587, 0.114])
        self.L = L
        # dominant fabric colour and the texels close to it (prints, trims and logos are not)
        med = np.median(rgb[m], 0)
        dist = np.linalg.norm(rgb - med, axis=-1)
        fab = m & (dist < max(0.18, np.percentile(dist[m], 55)))
        if fab.sum() < 30:
            fab = m
        self.fabric = fab
        # shading: each colour area (body, sleeves, trims, print) is measured against its own
        # median light, so the folds stay and the colour areas, prints included, even out
        from scipy.cluster.vq import kmeans2
        px = rgb[m]
        k = min(6, max(1, len(px) // 40))
        _, lab = kmeans2(px, k, minit="++", seed=3)
        cl = np.full(m.shape, -1)
        cl[m] = lab
        sh = np.ones_like(L)
        for c in range(k):
            mc = cl == c
            if mc.sum() < 3:
                continue
            ref = max(np.median(L[mc]), 0.04)
            sh[mc] = (blur_masked(L, mc, 1.0) / ref)[mc]
        # thin dark strokes of one cluster against another (print outlines) become flat
        self.shade = ndimage.median_filter(sh, 3)
        # seams and fold lines (dark thin strokes), kept on every recipe
        self.detail = np.clip(L / np.maximum(blur_masked(L, m, 2.5), 1e-3), 0.55, 1.15)

    def rect(self):
        """(u0, v0, u1, v1) of a plain fabric area"""
        d = ndimage.distance_transform_edt(self.fabric)
        y, x = np.unravel_index(np.argmax(d), d.shape)
        r = max(2, d[y, x] * 0.7)
        return ((x - r) / TEX, (y - r) / TEX, (x + r) / TEX, (y + r) / TEX)


_knit = None


def knit_tile(manifest):
    """rib pattern (relative light) cut from the game's knit sweater texture"""
    global _knit
    if _knit is None:
        folder, name = KNIT_SRC
        im = Image.open(texture_path(manifest, name, folder)).convert("L")
        im = im.resize((im.width * TEX // 128, im.height * TEX // 128), Image.LANCZOS)
        L = np.asarray(im, np.float64) / 255
        hp = L / np.maximum(ndimage.gaussian_filter(L, 4), 1e-3)
        # the best ribbed area: strongest vertical-period contrast in a window
        h, w = hp.shape
        best, sel = -1, None
        size = TEX // 4
        for y in range(0, h - size, 8):
            for x in range(0, w - size, 8):
                win = hp[y:y + size, x:x + size]
                if L[y:y + size, x:x + size].mean() < 0.55:
                    continue
                score = np.abs(np.diff(win.mean(0))).mean() - np.abs(np.diff(win.mean(1))).mean()
                if score > best:
                    best, sel = score, win
        sel = sel / sel.mean()
        # make it seamless: mirror tile
        _knit = np.block([[sel, sel[:, ::-1]], [sel[::-1], sel[::-1, ::-1]]])
    return _knit


def tile(pattern, shape, scale=1.0):
    ph, pw = pattern.shape
    yy, xx = np.mgrid[0:shape[0], 0:shape[1]]
    return pattern[(yy / scale).astype(int) % ph, (xx / scale).astype(int) % pw]


def noise(shape, sigma, seed):
    r = np.random.default_rng(seed).standard_normal(shape)
    n = ndimage.gaussian_filter(r, sigma, mode="wrap")
    return (n - n.mean()) / (n.std() + 1e-9)


def render(fab, recipe, manifest, seed=1, cover_skin=False, geo=None):
    kind, name = recipe.split(":", 1)
    H = (TEX, TEX)
    sh = np.clip(fab.shade, 0.45, 1.35)[..., None]
    det = np.where(fab.fabric, fab.detail, 1.0)[..., None]
    if kind in ("plain", "heather", "knit"):
        col = np.broadcast_to(hex_rgb(PLAIN[name]), (*H, 3)).copy()
        out = col * sh * det ** 0.8
        if kind == "heather" or name == "gris chiné":
            out *= 1 + 0.07 * noise(H, 0.6, seed)[..., None]
        if kind == "knit":
            k = tile(knit_tile(manifest), H, 0.6)
            out *= (k ** 1.1)[..., None]
            out *= 1 + 0.03 * noise(H, 0.5, seed)[..., None]
    elif kind == "stripes":
        a, b = (hex_rgb(x) for x in STRIPES[name])
        period = TEX / 18
        s = ((np.arange(TEX) // (period / 2)) % 2).astype(bool)
        col = np.where(s[:, None, None], b, a) * np.ones((*H, 1))
        out = col * sh * det ** 0.8
    elif kind == "camo":
        cs = [hex_rgb(x) for x in CAMO[name]]
        n1, n2, n3 = noise(H, TEX / 22, seed), noise(H, TEX / 30, seed + 1), noise(H, TEX / 40, seed + 2)
        col = np.broadcast_to(cs[0], (*H, 3)).copy()
        col[n1 > 0.25] = cs[1]
        col[n2 > 0.55] = cs[2]
        col[n3 > 0.9] = cs[3]
        out = col * sh * det ** 0.8
    elif kind == "tiedye":
        cs = np.array([hex_rgb(x) for x in TIEDYE[name]])
        yy, xx = np.mgrid[0:TEX, 0:TEX] / TEX
        cy, cx = np.unravel_index(np.argmax(ndimage.distance_transform_edt(fab.fabric)), H)
        a = np.arctan2(yy - cy / TEX, xx - cx / TEX)
        r = np.hypot(yy - cy / TEX, xx - cx / TEX)
        f = (a / (2 * np.pi) + r * 3.2 + 0.08 * noise(H, 3, seed)) % 1.0 * len(cs)
        i0 = np.floor(f).astype(int) % len(cs)
        t = (f - np.floor(f))[..., None]
        t = np.clip((t - 0.35) / 0.3, 0, 1)
        col = cs[i0] * (1 - t) + cs[(i0 + 1) % len(cs)] * t
        out = col * sh * det ** 0.8
    elif kind == "tone":
        # one colour, but the garment's own light and dark areas (trims, pocket) are kept
        Lm = ndimage.median_filter(fab.L, 5)
        t = np.clip(Lm / max(np.median(Lm[fab.fabric]), 1e-3), 0.3, 1.3)[..., None]
        out = hex_rgb(PLAIN[name]) * t * (1 + 0.05 * noise(H, 0.6, seed)[..., None])
    elif kind == "sigil":
        shirt, ink, gseed = SIGIL[name]
        out = hex_rgb(shirt) * sh * det ** 0.8
        out = np.where((fab.uv if cover_skin else fab.mask)[..., None], out, fab.rgb)
        big = TEX * 2  # crisp pixels: the print is drawn at twice the size
        out = np.asarray(Image.fromarray((np.clip(out, 0, 1) * 255).astype(np.uint8)).resize((big, big), Image.LANCZOS),
                         np.float64) / 255
        if geo:
            out = sigil_print(out, geo[0], geo[1], gseed, hex_rgb(ink), big)
        return Image.fromarray((np.clip(out, 0, 1) * 255 + 0.5).astype(np.uint8))
    elif kind == "y2k":
        base, c1, c2 = (hex_rgb(x) for x in Y2K[name])
        out = base * sh * det ** 0.6
        out = np.where((fab.uv if cover_skin else fab.mask)[..., None], out, fab.rgb)
        big = TEX * 2
        out = np.asarray(Image.fromarray((np.clip(out, 0, 1) * 255).astype(np.uint8)).resize((big, big), Image.LANCZOS),
                         np.float64) / 255
        if geo:
            m2 = np.asarray(Image.fromarray(fab.uv if cover_skin else fab.mask).resize((big, big), Image.NEAREST))
            pr_ = y2k_print(out.copy(), geo[0], geo[1], (c1, c2), big)
            shb = np.asarray(Image.fromarray((np.clip(fab.shade, 0, 2) * 100).astype(np.uint8)).resize((big, big)), np.float64) / 100
            pr_ = np.where((pr_ != out).any(-1, keepdims=True), pr_ * np.clip(shb, 0.6, 1.15)[..., None], out)
            out = np.where(m2[..., None], pr_, out)
        return Image.fromarray((np.clip(out, 0, 1) * 255 + 0.5).astype(np.uint8))
    elif kind == "denim":
        tone, keep = DENIM[name]
        tone = hex_rgb(tone)
        # keep the painted denim (seams, rips, pockets), move its colour to the wash
        L = fab.L[..., None] / max(np.median(fab.L[fab.fabric]), 1e-3)
        out = tone * L
        # light stitches and rips stay as painted
        sat = fab.rgb.max(-1) - fab.rgb.min(-1)
        bright = ((fab.L > np.percentile(fab.L[fab.mask], 96)) & (sat < 0.25) & ~fab.fabric)[..., None]
        out = np.where(bright, fab.rgb * (0.6 + 0.4 * keep), out)
        out = out * (1 + 0.04 * noise(H, 0.7, seed)[..., None])
    else:
        raise ValueError(recipe)
    out = np.clip(out, 0, 1)
    # cover_skin: the neckline skin painted in the garment goes under the fabric (turtleneck)
    m = (fab.uv if cover_skin else fab.mask)[..., None]
    res = np.where(m, out, fab.rgb)
    return Image.fromarray((res * 255 + 0.5).astype(np.uint8))


# ---------------------------------------------------------------- tights
# name: (colour, opacity over the skin, pattern, pattern colour)
TIGHTS = {
    "opaques noirs": ("#1d1d21", 0.93, None, None),
    "voile noir": ("#18181b", 0.55, None, None),
    "résille": ("#141416", 0.0, "fishnet", "#141416"),
    "côtelés crème": ("#e9e0cc", 1.0, "rib", None),
    "côtelés gris": ("#8f9096", 1.0, "rib", None),
    "pois": ("#1d1d21", 0.92, "dots", "#f2f2f0"),
    "rayés": ("#f2f2f0", 1.0, "stripes", "#1d1d21"),
    "losanges": ("#3a2f4d", 0.95, "argyle", "#cbb8f2"),
    "bordeaux": ("#5e1f2c", 0.9, None, None),
    "rose y2k": ("#f7c6dd", 0.95, "stars", "#ff4fa3"),
}
LEG_PIECES = ("la", "lb", "lg")  # no feet: the tights stop at the ankle, under the shoes


def tights_texture(pieces, tex_name, recipe, size=1024):
    """one skin texture repainted as tights over the UVs of the leg pieces. Patterns are laid
    out in 3D around each leg (arc length around the leg axis x height), not in UV space."""
    col, alpha, pat, pcol = TIGHTS[recipe]
    src = pieces[0][2]
    rgb = np.asarray(Image.open(src).convert("RGB").resize((size, size), Image.LANCZOS), np.float64) / 255
    pos = np.full((size, size, 3), np.nan)
    for g, tex, _ in pieces:
        p, _n = raster_positions(g, tex, size)
        ok = ~np.isnan(p[..., 0])
        pos[ok] = p[ok]
    # leg bones: a piece is skinned to some of them only, and a missing bone left the arc
    # length at 0 on both legs: no dots, diamonds or stars at all (Cecilia R's polka dots came
    # out plain black)
    bone = {}
    for gp, _, _ in pieces:
        for k, b in gp.bone.items():
            bone.setdefault(k, b)
    valid = ~np.isnan(pos[..., 0])
    X, Y, Z = (np.nan_to_num(pos[..., i]) for i in range(3))
    # leg axis at each height
    u = np.zeros_like(X)
    for side in ("R", "L"):
        try:
            th, ca = (bone[f"Bip01 {side} {b}"] for b in ("Thigh", "Calf"))
            # one-piece legs skinned to thigh and calf only (Cecilia R, Kaz): the foot is
            # put a shin's length below the knee
            ft = bone.get(f"Bip01 {side} Foot", 2 * ca - th)
        except KeyError:
            continue
        m = valid & (np.sign(X) == np.sign(th[0]))
        ys = np.array([ft[1], ca[1], th[1]])
        cx = np.interp(Y, ys, [ft[0], ca[0], th[0]])
        cz = np.interp(Y, ys, [ft[2], ca[2], th[2]])
        ang = np.arctan2(Z - cz, X - cx)
        u[m] = (ang * 0.32)[m]  # arc length on a leg of radius ~0.32
    v = Y
    L = rgb @ np.array([0.299, 0.587, 0.114])
    shade = np.clip(L / max(np.median(L[valid]), 1e-3), 0.6, 1.25)[..., None]
    c = hex_rgb(col)
    a = np.full(L.shape, alpha)
    paint = np.broadcast_to(c, rgb.shape).copy()
    if pat == "fishnet":
        p_ = 0.11
        d1 = np.abs(((u + v) / p_) % 1 - 0.5)
        d2 = np.abs(((u - v) / p_) % 1 - 0.5)
        line = (d1 > 0.42) | (d2 > 0.42)
        a = np.where(line, 0.95, 0.0)
    elif pat == "rib":
        r = 0.5 + 0.5 * np.cos(u / 0.035 * np.pi)
        paint = paint * (0.82 + 0.18 * r)[..., None]
    elif pat == "dots":
        p_ = 0.16
        cu, cv = (u / p_) % 1 - 0.5, (v / p_ + 0.5 * np.floor(u / p_)) % 1 - 0.5
        dot = cu ** 2 + cv ** 2 < 0.08
        paint[dot] = hex_rgb(pcol)
    elif pat == "stripes":
        paint[((v / 0.09) % 1) < 0.5] = hex_rgb(pcol)
    elif pat == "argyle":
        p_ = 0.28
        du, dv = np.abs((u / p_) % 1 - 0.5), np.abs((v / (1.6 * p_)) % 1 - 0.5)
        dia = du + dv / 1.0 < 0.5
        cells = (np.floor(u / p_) + np.floor(v / (1.6 * p_))) % 2 == 0
        paint[dia & cells] = hex_rgb(pcol)
    elif pat == "stars":
        spr = np.array([[int(ch) for ch in row] for row in SPRITES[0]]) > 0
        cell = 0.2
        lx = np.floor(((u / cell) % 1) * 13).astype(int) - 2
        ly = np.floor(((-v / cell + 0.5 * np.floor(u / cell)) % 1) * 13).astype(int) - 2
        inside = (lx >= 0) & (lx < 9) & (ly >= 0) & (ly < 9)
        hit = np.zeros(L.shape, bool)
        hit[inside] = spr[ly[inside], lx[inside]]
        paint[hit] = hex_rgb(pcol)
    out = rgb * (1 - a[..., None]) + paint * shade * a[..., None]
    # a little sheen on the shins and knees
    out = np.where(valid[..., None], out, rgb)
    return Image.fromarray((np.clip(out, 0, 1) * 255 + 0.5).astype(np.uint8))


def make_tights(manifest, char):
    """items of the "tights" slot: the character's own leg pieces with tights textures"""
    folder = char["folder"]
    pieces = []
    for code in LEG_PIECES:
        it = char["base"].get(code)
        if not it:
            continue
        g = Glb(os.path.normpath(os.path.join("viewer", it["glb"])))
        for _, tex in g.prims():
            p = texture_path(manifest, tex, folder)
            if p and os.path.exists(p):
                pieces.append((g, tex, p, it, code))
    if not pieces:
        return {}, []
    tex0 = pieces[0][1]
    group = [(g, t, p) for g, t, p, _, _ in pieces if t.lower() == tex0.lower()]
    if not any("Bip01 R Thigh" in g.bone for g, _, _ in group):
        return {}, []
    reg, items = {}, []
    for recipe in TIGHTS:
        name = f"clo_tights_{slug(recipe)}.jpg"
        path = os.path.join(OUT, folder, name)
        if not os.path.exists(path) or "--force" in sys.argv:
            tights_texture(group, tex0, recipe).save(path, quality=92)
        reg[f"{folder}/{name}"] = [f"../{OUT}/{folder}/{name}", None]
        parts = []
        for g, t, p, it, code in pieces:
            if t.lower() != tex0.lower():
                continue
            parts.append({"model": it["model"], "glb": it["glb"], "folder": folder,
                          "textures": [name, "", "", t, "", ""], "replaces": code})
        first, subs = parts[0], parts[1:]
        items.append({"id": 0, "name": f"Collants {recipe}", "fr": f"Collants {recipe}",
                      "model": f"tights~{slug(recipe)}", "glb": first["glb"], "folder": folder,
                      "textures": first["textures"], "replaces": first["replaces"], "hides": [],
                      "subs": subs, "variant": f"tights:{recipe}", "style": "casual"})
    return reg, items


# ---------------------------------------------------------------- manifest helpers
def texture_path(manifest, name, folder):
    n = name.lower()
    T = manifest["textures"]
    hit = T.get(f"{folder}/{n}") or T.get(f"{folder}/{n}.jpg") or T.get(n) or T.get(n + ".jpg")
    return os.path.normpath(os.path.join("viewer", hit[0])) if hit else None


def effective_textures(item, g):
    """[(texture in the model, texture used by this item)] for the non-skin materials"""
    t = (item.get("textures") or []) + [""] * 6
    swap = {t[i + 3].lower(): t[i] for i in range(3) if t[i] and t[i + 3]}
    out = []
    for _, tex in g.prims():
        if is_skin(tex) or "hair" in tex.lower() or any(tex == a for a, _ in out):
            continue
        out.append((tex, swap.get(tex.lower(), tex)))
    return out


def slug(s):
    s = s.lower().replace("é", "e").replace("è", "e").replace("ê", "e").replace("à", "a").replace("è", "e")
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-")


def pick(char, cat):
    slot, rx, n = CATS[cat]
    rx = re.compile(rx, re.I)
    seen, out = set(), []
    for it in char["slots"].get(slot, []):
        fr = it.get("fr") or ""
        if it.get("proc") or it.get("variant") or not rx.search(fr) or SKIP.search(fr):
            continue
        if "ha" in (it.get("hides") or []) and cat != "hoodie":
            continue
        if it["model"].lower() in seen:
            continue
        seen.add(it["model"].lower())
        out.append(it)
        if len(out) >= n:
            break
    return out


def main(manifest_path):
    manifest = json.load(open(manifest_path, encoding="utf-8"))
    only = None
    if "--only" in sys.argv:
        only = set(sys.argv[sys.argv.index("--only") + 1].split(","))
    reg_tex, items = {}, {}
    taken = {}  # category per model: a model listed in two categories is done once
    for char in manifest["characters"]:
        folder = char["folder"]
        if only and folder not in only:
            continue
        os.makedirs(os.path.join(OUT, folder), exist_ok=True)
        count = 0
        for cat in CATS:
            for it in pick(char, cat):
                key = (folder, it["model"].lower())
                if key in taken:
                    continue
                taken[key] = cat
                src_glb = os.path.normpath(os.path.join("viewer", it["glb"]))
                if key in PRE:
                    gp = Glb(src_glb)
                    if {"nobow": op_nobow}[PRE[key]](gp):
                        src_glb = os.path.join(OUT, folder, f"{slug(it['model'])}_{PRE[key]}.glb")
                        gp.save(src_glb)
                        it = dict(it, glb=f"../{OUT}/{folder}/{slug(it['model'])}_{PRE[key]}.glb")
                if CATS[cat][0] == "top":
                    gp = Glb(src_glb)
                    try:
                        long_top = op_shorten(gp)
                    except KeyError:
                        long_top = False
                    if long_top:  # every variant of this model starts from the shortened one
                        src_glb = os.path.join(OUT, folder, f"{slug(it['model'])}_court.glb")
                        gp.save(src_glb)
                        it = dict(it, glb=f"../{OUT}/{folder}/{slug(it['model'])}_court.glb",
                                  hides=[h for h in it.get("hides") or [] if h not in ("pv", "la", "lg", "lb")])
                g0 = Glb(src_glb)
                texs = effective_textures(it, g0)
                fabs = {}
                for model_tex, used in texs:
                    p = texture_path(manifest, used, folder) or texture_path(manifest, model_tex, folder)
                    if not p or not os.path.exists(p):
                        continue
                    fabs[model_tex] = Fabric(Image.open(p), uv_mask(g0, model_tex, TEX), skin_ref(manifest, char))
                if not fabs:
                    continue
                base = slug(it["model"])
                glbs = {}
                for op, recipe in PLAN[cat] + SPECIAL.get(key, []):
                    # model
                    if op and op not in glbs:
                        g = Glb(src_glb)
                        try:
                            ok = {"oversize": lambda: op_oversize(g), "wide": lambda: op_wide(g),
                                  "noears": lambda: op_noears(g, Image.open(texture_path(manifest, texs[0][1], folder))),
                                  "turtleneck": lambda: op_turtleneck(g, next(iter(fabs.values())).rect())}[op]()
                        except (KeyError, ValueError) as e:  # a bone missing from this model
                            print("  skip", op, it["model"], e)
                            ok = False
                        if ok:
                            out = os.path.join(OUT, folder, f"{base}_{op}.glb")
                            g.save(out)
                            glbs[op] = f"../{OUT}/{folder}/{base}_{op}.glb".replace(os.sep, "/")
                        else:
                            glbs[op] = None
                    if op and not glbs[op]:
                        continue
                    if op == "wide" and re.search(r"jupe", it.get("fr") or "", re.I):
                        continue
                    if op == "turtleneck" and re.search(r"débardeur", it.get("fr") or "", re.I):
                        continue
                    # textures
                    t6 = ["", "", "", "", "", ""]
                    for i, (model_tex, fab) in enumerate(list(fabs.items())[:3]):
                        name = f"clo_{base}_{i}_{slug(recipe)}{'_tn' if op == 'turtleneck' else ''}{'_' + op if op == 'noears' or (op == 'oversize' and recipe.split(':')[0] in ('sigil', 'y2k')) else ''}.jpg"
                        path = os.path.join(OUT, folder, name)
                        if not os.path.exists(path) or "--force" in sys.argv:
                            gg = Glb(os.path.normpath(os.path.join("viewer", glbs[op]))) if op else g0
                            render(fab, recipe, manifest, seed=zlib.crc32(f"{base}{i}".encode()) % 1000,
                                   cover_skin=op in ("turtleneck", "noears"), geo=(gg, model_tex)).save(path, quality=90)
                        reg_tex[f"{folder}/{name}"] = [f"../{OUT}/{folder}/{name}", None]
                        t6[i], t6[i + 3] = name, model_tex
                    kind, cname = recipe.split(":", 1)
                    what = {"tee": "T-shirt", "knit": "Pull", "hoodie": it.get("fr") or "Sweat",
                            "denim": "Jean", "pants": "Pantalon", "sneakers": "Baskets"}[cat]
                    if op == "turtleneck":
                        what = "Col roulé"
                    elif op == "oversize":
                        what += " oversize"
                    elif op == "wide":
                        what += " large"
                    elif op == "noears":
                        what = "Hoodie"
                    if kind == "knit":
                        what += " en laine"
                    label = f"{what} {cname}".replace("  ", " ")
                    v = dict(it)
                    v.pop("icon", None)
                    v.update(textures=t6, variant=f"{op or 'tex'}:{recipe}",
                             model=f"{it['model']}~{op or 'tex'}~{slug(recipe)}",
                             fr=f"{label} · d'après {it.get('fr') or it['name']}",
                             style="streetwear" if (op in ("oversize", "wide") or kind in ("camo", "tiedye", "sigil", "y2k")) else "casual")
                    if op:
                        v["glb"] = glbs[op]
                    items.setdefault(folder, {}).setdefault(CATS[cat][0], []).append(v)
                    count += 1
        treg, titems = make_tights(manifest, char)
        reg_tex.update(treg)
        if titems:
            items.setdefault(folder, {})["tights"] = titems
            count += len(titems)
        print(folder, count, "items")
    json.dump({"textures": reg_tex, "items": items}, open(os.path.join(OUT, "variants.json"), "w", encoding="utf-8"),
              ensure_ascii=False)


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 and not sys.argv[1].startswith("--") else "viewer/manifest.json")
