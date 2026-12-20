"""Hats and hair accessories separated from the default hair they carry.

Many of the game's hats (and a few items sold as hairstyles: crowns, fox masks, the SSAF cap)
are modelled with a copy of the character's default hair inside them, painted with the hair
texture (often pressed flat under the brim). Worn as they are, they bring the default hair
back over any other hairstyle.

For every hat-slot and hair-slot item, in the space of the head bone:
  - the triangles painted with a hair (or skin: scalp patches) texture whose three vertices
    lie on or near the character's default hair (base "ha" + "hb") are that copy: they are
    removed, and so are the scraps of hair left around them. What else the item has keeps
    its hair (a ponytail hanging from a hat);
  - an item that loses its default hair is worn over any hairstyle: it no longer hides the
    hair ("ha", "hb"). A hair-slot item left with no hair of its own, or one that covers too
    little of the scalp to be a hairstyle (crowns, painted with their own texture), is an
    accessory: the viewer lists it with the hats.
A hairstyle (hair-slot item that keeps hair of its own) is never cut.

Usage: python -I tools/hat_split.py viewer/manifest.json
Writes data/hair/acc/<folder>/<model>.glb and data/hair/hat_split.json:
  {folder: {model (lower case): {"glb": url or null, "acc": bool, "hides": [...]}}}
"""
import json
import os
import sys

import numpy as np
from scipy.spatial import cKDTree

sys.path.insert(0, os.path.dirname(__file__))
from nail_masks import load_glb, accessor  # noqa: E402
from hair_variants import head_ibm, write_glb  # noqa: E402

OUT = "data/hair"
# a vertex this close to the default hair is on it, in skull heights (crown to chin): loose in a
# hat (the copy is pressed flat under it), tight in a hair-slot item (a haircut close to the
# default one is still a haircut)
COPY_TOL = {"hat": 0.15, "hair": 0.04}
STRAY = 0.4      # a hat's hair piece that never goes farther than this from the default hair is a copy of it
SCRAP = 0.12      # hair left in pieces smaller than this share of the hair removed: removed too
WIG = 0.35       # a hat whose own hair covers this share of the scalp is a wig
ORNAMENT = 0.25   # share of an item that is not hair for its near-default hair to count as a copy
COVER_TOL = 0.08  # scalp coverage: an item vertex this close to a default hair vertex
COVER_MAX = 0.3   # an item covering less of the upper default hair is an accessory


def strippable(tex):
    t = tex.lower()
    return "hair" in t or "skin" in t


def is_hair_tex(tex):
    return "hair" in tex.lower()


def head_points(j, data, M, pr):
    p = accessor(j, data, pr["attributes"]["POSITION"]).astype(np.float64)
    return (np.c_[p, np.ones(len(p))] @ M.T)[:, :3]


def tex_of(j, pr):
    mat = j["materials"][pr["material"]] if "material" in pr else {}
    return (mat.get("extras") or {}).get("texture") or mat.get("name") or ""


def all_points(path):
    j, data = load_glb(path)
    M = head_ibm(j, data)
    if M is None:
        return np.zeros((0, 3))
    return np.concatenate([head_points(j, data, M, pr) for m in j["meshes"] for pr in m["primitives"]])


def islands(q, idx):
    """label of the connected piece of every triangle (vertices welded by position)"""
    _, weld = np.unique(np.round(q, 4), axis=0, return_inverse=True)
    weld = weld.ravel()
    par = np.arange(weld.max() + 1 if len(weld) else 1)

    def root(x):
        while par[x] != x:
            par[x] = par[par[x]]
            x = par[x]
        return x
    for t in idx:
        r = [root(weld[v]) for v in t]
        for x in r[1:]:
            par[root(x)] = root(r[0])
    return np.array([root(weld[t[0]]) for t in idx])


def split(path, tree, H, upper, tol, whole=False):
    """(kept triangles per primitive, hair triangles removed, own hair left, scalp coverage)"""
    j, data = load_glb(path)
    M = head_ibm(j, data)
    if M is None:
        return None
    out, removed, own_hair, pts, hair_pts = [], 0, 0, [], []
    for m in j["meshes"]:
        for pr in m["primitives"]:
            if "indices" not in pr:
                continue
            q = head_points(j, data, M, pr)
            idx = accessor(j, data, pr["indices"]).reshape(-1, 3)
            keep = np.ones(len(idx), bool)
            if strippable(tex_of(j, pr)):
                d, _ = tree.query(q)
                near = d < tol * H
                keep = ~near[idx].all(axis=1)
                lab = islands(q, idx)
                if whole:
                    # a hat's copy is often reshaped (twin tails moved, hair pressed under a
                    # brim): each piece goes whole when it is mostly on the default hair or
                    # never strays far from it, else stays whole (no strands cut in two)
                    for L in np.unique(lab):
                        piece = lab == L
                        far = d[np.unique(idx[piece])].max()
                        keep[piece] = not (np.mean(~keep[piece]) >= 0.5 or far < STRAY * H)
                else:
                    gone = int((~keep).sum())
                    # scraps of the copy left around it (a strand's edge just past the tolerance)
                    for L in np.unique(lab[keep]) if gone else []:
                        piece = (lab == L) & keep
                        if piece.sum() < SCRAP * gone and (lab == L).sum() > piece.sum():
                            keep[piece] = False
                removed += int((~keep).sum())
            if is_hair_tex(tex_of(j, pr)):
                own_hair += int(keep.sum())
            if keep.any():
                pts.append(q[np.unique(idx[keep])])
                if is_hair_tex(tex_of(j, pr)):
                    hair_pts.append(pts[-1])
            out.append((pr, keep))
    def cover(P):
        return float(np.mean(cKDTree(np.concatenate(P)).query(upper)[0] < COVER_TOL * H)) if P else 0.0
    return j, data, out, removed, own_hair, cover(pts), cover(hair_pts)


def write_kept(j, data, kept, dst):
    buf = bytearray(data)
    keep_of = {id(pr): k for pr, k in kept}
    for m in j["meshes"]:
        prims = []
        for pr in m["primitives"]:
            k = keep_of.get(id(pr))
            if k is None or k.all():
                prims.append(pr)
                continue
            if not k.any():
                continue
            acc = j["accessors"][pr["indices"]]
            idx = accessor(j, data, pr["indices"]).reshape(-1, 3)[k].ravel()
            bv = j["bufferViews"][acc["bufferView"]]
            off = bv.get("byteOffset", 0) + acc.get("byteOffset", 0)
            raw = idx.astype({5123: np.uint16, 5125: np.uint32, 5121: np.uint8}[acc["componentType"]]).tobytes()
            buf[off:off + len(raw)] = raw  # fewer triangles: written over the start of the old list
            acc["count"] = len(idx)
            acc.pop("min", None)
            acc.pop("max", None)
            prims.append(pr)
        m["primitives"] = prims
    for n in j["nodes"]:
        if "mesh" in n and not j["meshes"][n["mesh"]]["primitives"]:
            del n["mesh"]
            n.pop("skin", None)
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    write_glb(j, buf, dst)


def main(manifest_path):
    sys.stdout.reconfigure(encoding="utf-8")
    m = json.load(open(manifest_path, encoding="utf-8"))
    root = os.path.dirname(os.path.abspath(manifest_path))
    disk = lambda u: os.path.normpath(os.path.join(root, u))  # noqa: E731
    heads = json.load(open(os.path.join(OUT, "heads.json"), encoding="utf-8"))
    res = {}
    for c in m["characters"]:
        folder = c["folder"]
        hd = heads.get(folder) or {}
        crown = (hd.get("skull") or {}).get("crown", hd.get("top"))
        H = hd["chin"] - crown
        B = np.concatenate([all_points(disk(c["base"][code]["glb"])) for code in ("ha", "hb") if code in c["base"]])
        if not len(B):
            continue
        tree = cKDTree(B)
        eye = hd["eye"] if hd.get("eye") is not None else crown + 0.6 * H
        upper = B[B[:, 0] < eye]
        out, seen = {}, set()
        n = {"hat": 0, "acc": 0}
        for slot in ("hat", "hair"):
            for it in c["slots"].get(slot, []):
                key = it["model"].lower()
                if key in seen or it.get("proc") or it.get("combo") or it.get("variant"):
                    continue
                seen.add(key)
                r = split(disk(it["glb"]), tree, H, upper, COPY_TOL[slot], slot == "hat")
                if r is None:
                    continue
                if slot == "hair" and r[4]:
                    # hair close to the default hair but not a copy of it: the default hair
                    # reshaped around a big ornament (caps, buns of flowers) is still the
                    # default hair; a haircut with a small pin is a haircut
                    r2 = split(disk(it["glb"]), tree, H, upper, COPY_TOL["hat"], True)
                    tris = sum(len(k) for _, k in r2[2])
                    if not r2[4] and r2[3] and tris - r2[3] >= ORNAMENT * tris:
                        r = r2
                j, data, kept, removed, own_hair, cover, hair_cover = r
                # a wig (its own hair covers the head): worn as it is, instead of the hair
                if hair_cover >= WIG or removed < 0.3 * (removed + own_hair):
                    continue
                # costumes listed as hair (bikini sets hiding the body): left as they are
                if any(h.lower() not in ("ha", "hb", "fc") for h in it.get("hides") or []):
                    continue
                total = sum(len(k) for _, k in kept)
                left = sum(int(k.sum()) for _, k in kept)
                if not left:  # nothing but the default hair: a hairstyle (recoloured, retextured)
                    removed, own_hair, left = 0, 1, total
                # a hair-slot item is an accessory once it has no hair of its own: its hair was
                # all the default hair, or it never had any and covers little of the scalp
                acc = slot == "hat" or own_hair == 0 and (removed > 0 or cover < COVER_MAX)
                if not acc:
                    continue  # a hairstyle: kept whole
                hides = [h.lower() for h in it.get("hides") or []]
                entry = {"acc": bool(acc), "hides": hides}
                if removed:
                    name = key.replace("!", "") + ".glb"
                    dst = os.path.join(OUT, "acc", folder, name)
                    write_kept(j, data, kept, dst)
                    entry["glb"] = f"../{OUT}/acc/{folder}/{name}"
                    entry["hides"] = [h for h in hides if h not in ("ha", "hb")]
                elif slot == "hat":
                    continue  # a hat with no default hair in it: nothing to change
                else:
                    entry["hides"] = [h for h in hides if h not in ("ha", "hb")]
                out[key] = entry
                n["hat" if slot == "hat" else "acc"] += 1
                print(f"{folder:12s} {slot:4s} {it['model']:34s} removed={removed:4d}/{total:4d} hair_left={own_hair:4d} "
                      f"cover={cover:.2f}  {it.get('fr', '')}", flush=True)
        res[folder] = out
        print(folder, n, file=sys.stderr)
    with open(os.path.join(OUT, "hat_split.json"), "w", encoding="utf-8") as f:
        json.dump(res, f, ensure_ascii=False, indent=0)


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "viewer/manifest.json")
