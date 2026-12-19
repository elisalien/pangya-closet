"""Curly hairstyles assembled from pieces of the game's own hairstyles ("Frankenstein" combos).

A combo is a game hair model, cut down to some of its pieces (the drills of Kooh's
"Coiffure roulée", the curly loops of her "Couettes bouclées"), or a whole game model worn as
a hairstyle (the afro, sold in the hat slot). The viewer wears it like a hairstyle of another
character (fitted on the head with heads.json); a combo that keeps the wearer's own hair
("over": true) is added on top of it instead of replacing it.

A piece is a connected group of triangles (vertices welded by position). The pieces kept are
chosen on their extent in the space of the head bone, in units of the owner's face:
  side = |left/right| / face half-width, up = (height - crown) / (chin - crown).

Usage: python -I tools/hair_combos.py viewer/manifest.json
Writes data/hair/combo/<id>.glb and data/hair/combos.json.
"""
import json
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(__file__))
from nail_masks import load_glb, accessor  # noqa: E402
from hair_variants import positions, write_glb  # noqa: E402

OUT = "data/hair/combo"

# id: (owner folder, game model file, French name, keep(piece) or None for the whole model,
#      wear over the character's own hair)
COMBOS = {
    "anglaises": ("e_kooh", "e_ha_01", "Anglaises (vrilles de Kooh)",
                  lambda pc: pc["side_max"] >= 1.3, True),
    "couettes": ("e_kooh", "e_ha_45", "Couettes bouclées (boucles de Kooh)",
                 lambda pc: pc["side_max"] >= 1.3, True),
    "afro": ("female", "f_ha_a11", "Afro (coiffure afro du jeu)", None, False),
}


def pieces(j, data, heads, folder):
    """[(primitive, triangle indices of one piece, extent)] for every primitive"""
    h = heads[folder]
    crown, H = h["skull"]["crown"], h["chin"] - h["skull"]["crown"]
    _, prims = positions(j, data)
    by_pos = {a: q for a, q, _ in prims}
    out = []
    for m in j["meshes"]:
        for pr in m["primitives"]:
            q = by_pos[pr["attributes"]["POSITION"]]
            idx = accessor(j, data, pr["indices"]).reshape(-1, 3)
            _, weld = np.unique(np.round(q, 4), axis=0, return_inverse=True)
            weld = weld.ravel()
            par = np.arange(weld.max() + 1)

            def root(x):
                while par[x] != x:
                    par[x] = par[par[x]]
                    x = par[x]
                return x
            for t in idx:
                r = [root(weld[v]) for v in t]
                for x in r[1:]:
                    par[x] = r[0]
            lab = np.array([root(weld[t[0]]) for t in idx])
            for L in np.unique(lab):
                tri = np.nonzero(lab == L)[0]
                p = q[np.unique(idx[tri])]
                ext = {"tris": len(tri), "side_max": float(np.abs(p[:, 1]).max() / h["half"]),
                       "up_min": float((p[:, 0].min() - crown) / H), "up_max": float((p[:, 0].max() - crown) / H)}
                out.append((pr, tri, ext))
    return out


def cut(src, dst, heads, folder, keep):
    j, data = load_glb(src)
    buf = bytearray(data)
    kept = {}
    for pr, tri, ext in pieces(j, data, heads, folder):
        if keep(ext):
            kept.setdefault(id(pr), (pr, []))[1].extend(tri.tolist())
    total = 0
    for m in j["meshes"]:
        prims = []
        for pr in m["primitives"]:
            if id(pr) not in kept:
                continue
            tri = sorted(kept[id(pr)][1])
            acc = j["accessors"][pr["indices"]]
            idx = accessor(j, data, pr["indices"]).reshape(-1, 3)[tri].ravel()
            bv = j["bufferViews"][acc["bufferView"]]
            off = bv.get("byteOffset", 0) + acc.get("byteOffset", 0)
            raw = idx.astype({5123: np.uint16, 5125: np.uint32, 5121: np.uint8}[acc["componentType"]]).tobytes()
            buf[off:off + len(raw)] = raw  # fewer triangles: written over the start of the old list
            acc["count"] = len(idx)
            acc.pop("min", None)
            acc.pop("max", None)
            prims.append(pr)
            total += len(tri)
        m["primitives"] = prims
    # nodes whose mesh lost every primitive: drop the mesh reference
    for n in j["nodes"]:
        if "mesh" in n and not j["meshes"][n["mesh"]]["primitives"]:
            del n["mesh"]
            n.pop("skin", None)
    write_glb(j, buf, dst)
    return total


def main(manifest_path):
    m = json.load(open(manifest_path, encoding="utf-8"))
    root = os.path.dirname(os.path.abspath(manifest_path))
    heads = json.load(open("data/hair/heads.json", encoding="utf-8"))
    os.makedirs(OUT, exist_ok=True)
    out = []
    for cid, (folder, model, fr, keep, over) in COMBOS.items():
        c = next(c for c in m["characters"] if c["folder"] == folder)
        it = next(it for s in c["slots"].values() for it in s if it["model"].lower() == model)
        src = os.path.normpath(os.path.join(root, it["glb"]))
        if keep:
            dst = os.path.join(OUT, f"{cid}.glb")
            tris = cut(src, dst, heads, folder, keep)
            glb = f"../{OUT}/{cid}.glb"
        else:
            j, data = load_glb(src)
            tris = sum(accessor(j, data, p["indices"]).size // 3 for mm in j["meshes"] for p in mm["primitives"])
            glb = it["glb"]
        out.append({"model": f"combo_{cid}", "id": f"combo_{cid}", "name": f"combo {cid} ({model})", "fr": fr,
                    "glb": glb, "folder": folder, "owner": folder, "textures": it.get("textures", []),
                    "over": over, "tris": tris})
        print(cid, tris, "tris")
    # keep the generated hairstyles (tools/gen_hair.py) listed in the same file
    path = "data/hair/combos.json"
    gen = [e for e in json.load(open(path, encoding="utf-8")) if e["model"].startswith("gen_")] if os.path.exists(path) else []
    json.dump(out + gen, open(path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "viewer/manifest.json")
