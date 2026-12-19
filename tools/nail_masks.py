"""Build fingernail masks for the hand textures.

The fingertips are found from the hand mesh itself: triangles skinned to the last
finger bones (Bip01 X Finger01/11/21/31/41) are rasterised in UV space. Inside that
region the nails are the pixels whose colour stands out from the fingertip skin
(lighter / pinker). The viewer uses the mask to keep nails in tune with the skin tone
and to paint nail polish.

Usage: python tools/nail_masks.py data/extracted/data data/glb viewer
Writes data/nails/<folder>/<texture>_nail.png and data/nails/index.json.
"""
import glob
import json
import os
import re
import struct
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from scipy import ndimage

DISTAL = re.compile(r"Finger\d1$")


def load_glb(path):
    b = open(path, "rb").read()
    jl = struct.unpack("<I", b[12:16])[0]
    return json.loads(b[20:20 + jl]), b[20 + jl + 8:]


def accessor(j, data, i):
    a = j["accessors"][i]
    bv = j["bufferViews"][a["bufferView"]]
    n = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}[a["type"]]
    dt = {5126: np.float32, 5123: np.uint16, 5125: np.uint32, 5121: np.uint8}[a["componentType"]]
    off = bv.get("byteOffset", 0) + a.get("byteOffset", 0)
    arr = np.frombuffer(data, dt, a["count"] * n, off)
    return arr.reshape(a["count"], n) if n > 1 else arr


def fingertips(glb):
    """{texture name: [uv triangles of the distal finger segments]}"""
    j, data = load_glb(glb)
    if not j.get("skins"):
        return {}
    names = [j["nodes"][k]["name"] for k in j["skins"][0]["joints"]]
    out = {}
    for m in j["meshes"]:
        for pr in m["primitives"]:
            at = pr["attributes"]
            if "JOINTS_0" not in at or "TEXCOORD_0" not in at or "material" not in pr:
                continue
            tex = j["materials"][pr["material"]].get("name", "").lower()
            joints, weights = accessor(j, data, at["JOINTS_0"]), accessor(j, data, at["WEIGHTS_0"])
            uv = accessor(j, data, at["TEXCOORD_0"])
            idx = accessor(j, data, pr["indices"]).reshape(-1, 3) if "indices" in pr else np.arange(len(uv)).reshape(-1, 3)
            dom = joints[np.arange(len(joints)), weights.argmax(1)]
            distal = np.array([bool(DISTAL.search(names[d])) for d in dom])
            tris = [uv[t] for t in idx if distal[t].sum() >= 2]
            out.setdefault(tex, []).extend(tris)
    return out


def nail_mask(img, tris):
    w, h = img.size
    region = Image.new("L", (w, h), 0)
    d = ImageDraw.Draw(region)
    for t in tris:
        d.polygon([(float(u) * w, float(v) * h) for u, v in t], fill=255)
    reg = np.asarray(region) > 0
    if reg.sum() < 20:
        return None, region
    a = np.asarray(img.convert("RGB"), dtype=np.float32)
    skin = np.median(a[reg], axis=0)
    lum = a @ np.array([0.299, 0.587, 0.114], dtype=np.float32)
    skin_lum = float(skin @ np.array([0.299, 0.587, 0.114]))
    # nails: lighter than the fingertip skin, or a clearly different (pinker) colour
    diff = np.linalg.norm(a - skin, axis=2)
    hue = np.asarray(img.convert("RGB").convert("HSV"), dtype=np.float32)[..., 0] * (360 / 255)
    skin_hue = float(np.asarray(Image.fromarray(np.uint8([[skin]])).convert("HSV"), dtype=np.float32)[0, 0, 0] * (360 / 255))
    dh = np.abs((hue - skin_hue + 180) % 360 - 180)
    # lighter than the skin (natural nails), or a clearly other colour (painted nails);
    # skin-hued darker spots (knuckle shading) stay out
    m = np.maximum(np.clip((lum - skin_lum - 6) / 18, 0, 1),
                   np.clip((diff - 22) / 20, 0, 1) * np.maximum(np.clip((lum - skin_lum + 12) / 10, 0, 1),
                                                                  np.clip((dh - 14) / 8, 0, 1)))
    # nails drawn as a closed outline with skin inside: take the inside and the outline
    line = (diff > 18) & (lum < skin_lum - 8) & reg
    closed = ndimage.binary_closing(line, structure=np.ones((3, 3)))
    inside = ndimage.binary_fill_holes(closed) & ~closed
    # keep nail-sized holes only
    lab, n = ndimage.label(inside)
    if n:
        sizes = ndimage.sum(inside, lab, range(1, n + 1))
        inside = np.isin(lab, np.nonzero(sizes <= 30 * (w * h) / 65536)[0] + 1)
    inside = ndimage.binary_dilation(inside, iterations=1) & reg
    m = np.maximum(m, inside.astype(np.float32))
    m *= np.clip((lum - 70) / 40, 0, 1)  # dark outline stays as it is
    m = m * reg
    # a nail is a small blob: drop larger shapes (bracelets, rings, painted details)
    lab, n = ndimage.label(m > 0.35)
    if n:
        sizes = ndimage.sum(np.ones_like(m), lab, range(1, n + 1))
        too_big = np.isin(lab, np.nonzero(sizes > 40 * (w * h) / 65536)[0] + 1)
        m[ndimage.binary_dilation(too_big, iterations=2)] = 0
    # median removes stray pixels; the max filter then covers the nail's own rim (outline, old polish)
    im = Image.fromarray((m * 255).astype(np.uint8)).filter(ImageFilter.MedianFilter(3)).filter(ImageFilter.MaxFilter(3))
    im = Image.fromarray((np.asarray(im) * reg).astype(np.uint8))
    return im.filter(ImageFilter.GaussianBlur(0.6 * w / 256)), region


def main(data_dir, glb_dir, viewer_dir):
    out_dir = os.path.join(os.path.dirname(os.path.abspath(glb_dir)), "nails")
    index = {}
    for glb in sorted(glob.glob(os.path.join(glb_dir, "*", "*_hn_def*.glb"))):
        folder = os.path.basename(os.path.dirname(glb))
        for tex, tris in fingertips(glb).items():
            if not tris:
                continue
            src = next(iter(glob.glob(os.path.join(data_dir, "avatar", folder, tex)) or
                            glob.glob(os.path.join(data_dir, "avatar", "*", tex))), None)
            if not src:
                print("missing texture", folder, tex)
                continue
            mask, _ = nail_mask(Image.open(src), tris)
            if mask is None:
                continue
            os.makedirs(os.path.join(out_dir, folder), exist_ok=True)
            name = os.path.splitext(tex)[0] + "_nail.png"
            mask.save(os.path.join(out_dir, folder, name))
            index[f"{folder}/{tex}"] = f"../data/nails/{folder}/{name}"
            cover = np.asarray(mask).astype(np.float32).sum() / 255 / mask.size[0] / mask.size[1] * 100
            print(f"{folder:12s} {tex:20s} {len(tris):4d} tris {cover:.2f}% nail")
    json.dump(index, open(os.path.join(out_dir, "index.json"), "w"), indent=1)


if __name__ == "__main__":
    main(*sys.argv[1:4])
