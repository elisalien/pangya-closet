"""Head measurements and new hairstyles made from the game's own hair models.

1. heads: for every character, the face mesh is measured in the space of the head bone
   (Bip01_Head: -X = up, Y = left/right, +Z = front). The viewer uses it to fit a
   hairstyle of one character on another character's head (scale + offset).
2. variants: every hairstyle that falls below the chin also gets shorter cuts. The strands
   are folded up toward a cut line (compressed, not removed), so the tips stay closed and
   the painted texture stays on the hair:
     - "court": cut at mid-ear,
     - "mi-long": cut at the shoulders (only for hair that goes past them).

Usage: python -I tools/hair_variants.py viewer/manifest.json [--heads-only]
Writes data/hair/heads.json, data/hair/variants.json and data/hair/<folder>/<model>_<cut>.glb.
"""
import glob
import json
import os
import struct
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(__file__))
from nail_masks import load_glb, accessor  # noqa: E402

OUT = "data/hair"
CUTS = {
    # name: (cut line relative to the face (0 = top of face, 1 = chin), how much of
    #        the length below the line is kept, min hair length below the line, in face heights)
    "court": (0.72, 0.12, 0.65),
    "mi-long": (1.6, 0.18, 0.7),
}
LABELS = {"court": "coupe courte", "mi-long": "coupe mi-longue"}
NAPE = 1.08  # cut line at the back of the head (same scale as CUTS): the nape, just under the chin line


def soft_limit(v, lo, hi, m):
    """v unchanged between lo and hi; past them it bends back and stays within m of the limit"""
    v = np.asarray(v, np.float64)
    out = v.copy()
    a, b = v < lo, v > hi
    out[a] = lo - m * np.tanh((lo - v[a]) / m)
    out[b] = hi + m * np.tanh((v[b] - hi) / m)
    return out


def head_ibm(j, data):
    sk = j["skins"][0]
    names = [j["nodes"][k]["name"].replace(" ", "_") for k in sk["joints"]]
    if "Bip01_Head" not in names:
        return None
    ibm = accessor(j, data, sk["inverseBindMatrices"]).reshape(-1, 4, 4)
    return ibm[names.index("Bip01_Head")].T  # glTF matrices are column-major


def positions(j, data):
    """[(accessor index, head-local points)] for every primitive"""
    M = head_ibm(j, data)
    if M is None:
        return None, []
    out, seen = [], set()
    for m in j["meshes"]:
        for pr in m["primitives"]:
            a = pr["attributes"]["POSITION"]
            if a in seen:
                continue
            seen.add(a)
            p = accessor(j, data, a).astype(np.float64)
            out.append((a, (np.c_[p, np.ones(len(p))] @ M.T)[:, :3], pr))
    return M, out


def measure_face(glb):
    j, data = load_glb(glb)
    _, prims = positions(j, data)
    p = np.concatenate([q for _, q, _ in prims])
    # robust extent: ignore a few stray vertices (ahoge, ear tips)
    lo, hi = np.percentile(p, 0.5, axis=0), np.percentile(p, 99.5, axis=0)
    return {"top": float(lo[0]), "chin": float(hi[0]), "half": float((hi[1] - lo[1]) / 2), "front": float(hi[2])}


def measure_skull(glbs, face):
    """Outer surface of a close-fitting hairstyle, from all the character's hairstyles.

    The face model is only a front mask, so the skull is only known through the hair laid
    on it. For each hairstyle: its crown, its half width and its back over the upper skull.
    Tall hairstyles (buns, ears, ahoge) and big volumes are many, so the value taken is the
    one of the tightest quarter (not the median)."""
    rows = []
    for glb in glbs:
        j, data = load_glb(glb)
        _, prims = positions(j, data)
        if not prims:
            continue
        p = np.concatenate([q for _, q, _ in prims])
        if len(p) < 50:
            continue
        crown = np.percentile(p[:, 0], 0.5)
        h = face["chin"] - crown
        band = p[(p[:, 0] > crown + 0.25 * h) & (p[:, 0] < crown + 0.45 * h)]
        if len(band) < 20:
            continue
        rows.append((crown, (np.percentile(band[:, 1], 98) - np.percentile(band[:, 1], 2)) / 2,
                     np.percentile(band[:, 2], 2)))
    if not rows:
        return None
    r = np.array(rows)
    return {"crown": float(np.percentile(r[:, 0], 75)), "half": float(np.percentile(r[:, 1], 25)),
            "back": float(np.percentile(r[:, 2], 75)), "n": len(rows)}


def measure_eye(glb, mask_png):
    """Height of the irises in head-bone space (the "up" axis), or None: points spread over
    every face triangle, kept where their UV falls on the iris mask (tools/eye_masks.py)."""
    from PIL import Image
    if not os.path.exists(mask_png):
        return None
    mask = np.asarray(Image.open(mask_png).convert("RGB"), dtype=np.float32)[:, :, 0] / 255  # iris = red
    H, W = mask.shape
    j, data = load_glb(glb)
    M = head_ibm(j, data)
    if M is None:
        return None
    bc = np.array([(a, b, 1 - a - b) for a in np.linspace(0, 1, 7) for b in np.linspace(0, 1, 7) if a + b <= 1])
    ups, ws = [], []
    for m in j["meshes"]:
        for pr in m["primitives"]:
            if "TEXCOORD_0" not in pr["attributes"] or "indices" not in pr:
                continue
            p = accessor(j, data, pr["attributes"]["POSITION"]).astype(np.float64)
            uv = accessor(j, data, pr["attributes"]["TEXCOORD_0"]).astype(np.float64) % 1
            tri = accessor(j, data, pr["indices"]).reshape(-1, 3)
            q = (np.c_[p, np.ones(len(p))] @ M.T)[:, 0]
            u = np.einsum("tk,sk->ts", uv[tri][:, :, 0], bc).ravel()
            v = np.einsum("tk,sk->ts", uv[tri][:, :, 1], bc).ravel()
            x = np.einsum("tk,sk->ts", q[tri], bc).ravel()
            w = mask[np.clip((v * H).astype(int), 0, H - 1), np.clip((u * W).astype(int), 0, W - 1)]
            ups.append(x[w > 0.5]); ws.append(w[w > 0.5])
    up = np.concatenate(ups) if ups else np.zeros(0)
    return float(np.median(up)) if len(up) >= 10 else None


def write_glb(j, data, path):
    js = json.dumps(j, separators=(",", ":")).encode()
    js += b" " * (-len(js) % 4)
    bin_ = bytes(data) + b"\0" * (-len(data) % 4)
    total = 12 + 8 + len(js) + 8 + len(bin_)
    with open(path, "wb") as f:
        f.write(struct.pack("<III", 0x46546C67, 2, total))
        f.write(struct.pack("<II", len(js), 0x4E4F534A) + js)
        f.write(struct.pack("<II", len(bin_), 0x004E4942) + bin_)


def make_cut(glb, face, cut, out_path):
    j, data = load_glb(glb)
    M, prims = positions(j, data)
    if M is None:
        return False
    line, keep, need = CUTS[cut]
    x0 = face["top"] + (face["chin"] - face["top"]) * line
    # at the back of the head the cut line goes down to the nape (a bob): the hair laid on the
    # back of the skull stays. Cut at mid-ear all round, the fold lifted that cap and the bare
    # back of the face model showed under the hair.
    xn = max(x0, face["top"] + (face["chin"] - face["top"]) * NAPE)
    skull = face.get("skull") or {}
    z_ear = face["front"] - 1.2 * face["half"]
    z_back = min(skull.get("back", face["front"] - 2.0 * face["half"]), z_ear - 0.3 * face["half"])
    # only hair that really falls past the cut (long hair, not sideburns), measured on the
    # 2 % lowest vertices so a stray ribbon end does not count
    lowest = np.percentile(np.concatenate([q[:, 0] for _, q, _ in prims]), 98)
    if lowest - x0 < need * (face["chin"] - face["top"]):
        return False
    buf = bytearray(data)
    Minv = np.linalg.inv(M)
    sk = j["skins"][0]
    head = [j["nodes"][k]["name"].replace(" ", "_") for k in sk["joints"]].index("Bip01_Head")

    def view(i):
        acc = j["accessors"][i]
        bv = j["bufferViews"][acc["bufferView"]]
        n = {"VEC4": 4, "VEC3": 3}[acc["type"]]
        dt = {5126: np.float32, 5123: np.uint16, 5121: np.uint8}[acc["componentType"]]
        off = bv.get("byteOffset", 0) + acc.get("byteOffset", 0)
        if bv.get("byteStride", n * np.dtype(dt).itemsize) != n * np.dtype(dt).itemsize:
            raise ValueError("interleaved")
        return np.frombuffer(buf, dt, acc["count"] * n, off).reshape(-1, n), off

    for a, q, pr in prims:
        q = q.copy()
        # cut line of each vertex: mid-ear in front and on the sides, the nape at the back
        s = np.clip((z_ear - q[:, 2]) / max(z_ear - z_back, 1e-6), 0, 1)
        xl = x0 + (xn - x0) * s * s * (3 - 2 * s)
        below = q[:, 0] > xl
        d = q[below, 0] - xl[below]
        # smooth fold: short overhang is kept almost as is, long strands end near the line
        q[below, 0] = xl[below] + d * keep + (1 - keep) * 0.12 * (1 - np.exp(-d / 0.12))
        # Long hair widens over the shoulders: once folded up to the cut, those ends would
        # stick out sideways. Pull them back inside a box around the skull (soft limit, acting
        # only past the box: inside it nothing moves, so the hair laid on the skull is never
        # pushed into the head; blended in over the first part of the fold so the cut line
        # stays continuous).
        t = np.clip(d / 0.3, 0, 1)
        hw = face["half"] * 1.2
        q[below, 1] = q[below, 1] + t * (soft_limit(q[below, 1], -hw, hw, 0.25 * hw) - q[below, 1])
        back, front = min(face["front"] - 2.0 * face["half"], z_back - 0.15 * face["half"]), face["front"] * 0.9
        z = q[below, 2]
        q[below, 2] = z + t * (soft_limit(z, back, front, 0.25 * face["half"]) - z)
        p = (np.c_[q, np.ones(len(q))] @ Minv.T)[:, :3].astype(np.float32)
        acc = j["accessors"][a]
        bv = j["bufferViews"][acc["bufferView"]]
        off = bv.get("byteOffset", 0) + acc.get("byteOffset", 0)
        stride = bv.get("byteStride", 12)
        if stride != 12:
            return False
        buf[off:off + p.nbytes] = p.tobytes()
        acc["min"], acc["max"] = p.min(0).tolist(), p.max(0).tolist()
        # The folded ends sit far from the strand bones they were skinned to (those bones hang
        # lower), so any swing of those bones would fling them out sideways. Hand them over to
        # the head bone, progressively from the cut line down.
        at = pr["attributes"]
        if "JOINTS_0" in at and "WEIGHTS_0" in at:
            try:
                (jv, joff), (wv, woff) = view(at["JOINTS_0"]), view(at["WEIGHTS_0"])
            except ValueError:
                continue
            J, W = jv.copy(), wv.astype(np.float64)
            if wv.dtype != np.float32:
                W /= np.iinfo(wv.dtype).max
            t = np.zeros(len(q))
            t[below] = np.clip(d / 0.1, 0, 1)
            # head weight goes in the slot already holding the head bone, else the weakest one
            has = (J == head) & (W > 0)
            slot = np.where(has.any(1), has.argmax(1), W.argmin(1))
            r = np.arange(len(W))
            hw = np.where(J[r, slot] == head, W[r, slot], 0)
            W *= (1 - t)[:, None]
            W[r, slot] = hw * (1 - t) + t
            J[r, slot] = head
            W /= np.maximum(W.sum(1, keepdims=True), 1e-9)
            if wv.dtype != np.float32:
                W = np.round(W * np.iinfo(wv.dtype).max)
            buf[joff:joff + jv.nbytes] = J.astype(jv.dtype).tobytes()
            buf[woff:woff + wv.nbytes] = W.astype(wv.dtype).tobytes()
    write_glb(j, buf, out_path)
    return True


def main(manifest_path):
    m = json.load(open(manifest_path, encoding="utf-8"))
    root = os.path.dirname(os.path.abspath(manifest_path))
    disk = lambda u: os.path.normpath(os.path.join(root, u))  # noqa: E731
    heads = {c["folder"]: measure_face(disk(c["base"]["fc"]["glb"])) for c in m["characters"]}
    for c in m["characters"]:
        hair = [c["base"]["ha"]] + [it for it in c["slots"].get("hair", []) if not it.get("proc")]
        heads[c["folder"]]["skull"] = measure_skull([disk(it["glb"]) for it in hair], heads[c["folder"]])
        masks = sorted(glob.glob(os.path.join("data", "eyes", c["folder"], "*_iris.png")))
        heads[c["folder"]]["eye"] = measure_eye(disk(c["base"]["fc"]["glb"]), masks[0]) if masks else None
    if "--heads-only" in sys.argv:
        json.dump(heads, open(os.path.join(OUT, "heads.json"), "w", encoding="utf-8"), indent=1)
        return
    variants = {}
    for c in m["characters"]:
        folder = c["folder"]
        os.makedirs(os.path.join(OUT, folder), exist_ok=True)
        done = {}
        items = [c["base"]["ha"]] + c["slots"].get("hair", [])
        for it in items:
            for cut in CUTS:
                key = (it["model"], cut)
                if key not in done:
                    name = f"{it['model'].replace('!', '')}_{cut}.glb"
                    out = os.path.join(OUT, folder, name)
                    done[key] = f"../{OUT}/{folder}/{name}" if make_cut(disk(it["glb"]), heads[folder], cut, out) else None
                if not done[key]:
                    continue
                v = dict(it)
                v.update(glb=done[key], model=f"{it['model']}~{cut}", variant=cut,
                         fr=f"{it.get('fr') or ('Coiffure de base' if it is items[0] else it['name'])} · {LABELS[cut]}")
                v.pop("replaces", None)
                v["replaces"] = "ha"
                variants.setdefault(folder, []).append(v)
        print(folder, len(variants.get(folder, [])), "variants")
    json.dump(heads, open(os.path.join(OUT, "heads.json"), "w", encoding="utf-8"), indent=1)
    json.dump(variants, open(os.path.join(OUT, "variants.json"), "w", encoding="utf-8"), ensure_ascii=False)


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "viewer/manifest.json")
