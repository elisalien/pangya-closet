"""Audit: items worn over the hair that still carry hair close to the default hair.

For every character, every hat-slot item (after data/hair/hat_split.json) and every combo worn
"over": hair-textured vertices lying on the character's default hair (base ha + hb) are a
second head of hair once another hairstyle is worn. Prints the items with such leftovers,
worst first, and writes data/hair/hair_audit.json {folder: {model: share}} for the viewer.

Usage: python -I tools/audit_hair.py viewer/manifest.json
"""
import json
import os
import sys

import numpy as np
from scipy.spatial import cKDTree

sys.path.insert(0, os.path.dirname(__file__))
from nail_masks import load_glb, accessor  # noqa: E402
from hair_variants import head_ibm  # noqa: E402
from hat_split import all_points, head_points, tex_of, is_hair_tex  # noqa: E402

TOL = 0.06    # a hair vertex this close to the default hair (skull heights) doubles it
MIN = 0.15    # share of the default hair's upper part that leftovers must cover to count


def hair_pts(path):
    j, data = load_glb(path)
    M = head_ibm(j, data)
    if M is None:
        return np.zeros((0, 3))
    P = [head_points(j, data, M, pr) for m in j["meshes"] for pr in m["primitives"]
         if "indices" in pr and is_hair_tex(tex_of(j, pr))]
    return np.concatenate(P) if P else np.zeros((0, 3))


def main(manifest_path):
    sys.stdout.reconfigure(encoding="utf-8")
    m = json.load(open(manifest_path, encoding="utf-8"))
    root = os.path.dirname(os.path.abspath(manifest_path))
    disk = lambda u: os.path.normpath(os.path.join(root, u))  # noqa: E731
    heads = json.load(open("data/hair/heads.json", encoding="utf-8"))
    split = json.load(open("data/hair/hat_split.json", encoding="utf-8"))
    res, rows = {}, []
    for c in m["characters"]:
        folder = c["folder"]
        hd = heads.get(folder) or {}
        crown = (hd.get("skull") or {}).get("crown", hd.get("top"))
        H = hd["chin"] - crown
        B = np.concatenate([all_points(disk(c["base"][code]["glb"])) for code in ("ha", "hb") if code in c["base"]])
        eye = hd["eye"] if hd.get("eye") is not None else crown + 0.6 * H
        upper = B[B[:, 0] < eye]
        sp = split.get(folder, {})
        seen = set()
        for slot in ("hat", "hair"):
            for it in c["slots"].get(slot, []):
                key = it["model"].lower()
                e = sp.get(key)
                if key in seen or it.get("proc") or it.get("combo"):
                    continue
                hides = [h.lower() for h in (e["hides"] if e else it.get("hides") or [])]
                over = (slot == "hat" or (e and e.get("acc"))) and "ha" not in hides
                if not over:
                    continue
                seen.add(key)
                glb = (e or {}).get("glb") or it["glb"]
                p = disk(glb)
                if not os.path.exists(p):
                    continue
                P = hair_pts(p)
                if not len(P):
                    continue
                cover = float(np.mean(cKDTree(P).query(upper)[0] < TOL * H))
                if cover >= MIN:
                    res.setdefault(folder, {})[key] = round(cover, 3)
                    rows.append((cover, folder, it["model"], it.get("fr") or it.get("name")))
    for cover, folder, model, name in sorted(rows, reverse=True):
        print(f"{cover:.2f} {folder:12s} {model:30s} {name}")
    print(len(rows), "items", file=sys.stderr)
    with open("data/hair/hair_audit.json", "w", encoding="utf-8") as f:
        json.dump(res, f, ensure_ascii=False, indent=0)


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "viewer/manifest.json")
