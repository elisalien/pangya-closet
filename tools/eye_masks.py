"""Build iris masks for the face textures, so the viewer can recolor the eyes.

For each character's default face model, the face texture is analysed:
iris pixels are coloured pixels (far from the skin colour) that touch the white
of the eye. Output: data/eyes/<folder>/<texture>_iris.png (white = iris) and
data/eyes/index.json  {"<folder>/<texture lower>": "<png url>"}.

Usage: python tools/eye_masks.py data/extracted/data data/glb viewer
"""
import json
import os
import sys

import numpy as np
from PIL import Image, ImageFilter

sys.path.insert(0, os.path.dirname(__file__))
import pet2glb  # noqa: E402


# Iris circles in UV space (u, v, radius), read off each face texture.
# One circle = mirrored UVs (both eyes share it); two = one per eye.
# "solid": the iris fills its circle (pale / multi-colour irises), skip the skin test.
# "ellipse" (u, v, rx, ry): measured iris outline; everything inside but the white is iris.
# "sat": inside the circle, keep every strongly saturated pixel (iris larger than a circle,
#        partly hidden by the eyelid); low-saturation skin and white sclera stay out.
EYES = {
    "male": [(0.145, 0.238, 0.05, 0.05, "ellipse")],
    "female": [(0.15, 0.246, 0.058, 0.055, "ellipse")],
    "a_azer": [],  # eyes drawn closed: nothing to recolor
    "c_cesillia": [(0.372, 0.508, 0.056, 0.064, "ellipse")],
    "d_max": [(0.257, 0.333, 0.026, 0.017, "ellipse")],
    "e_kooh": [(0.348, 0.411, 0.063, 0.063, "ellipse"), (0.662, 0.413, 0.063, 0.064, "ellipse")],
    "g_arin": [(0.362, 0.312, 0.048, 0.06, "ellipse"), (0.652, 0.312, 0.048, 0.06, "ellipse")],
    "h_kaz": [(0.355, 0.43, 0.043, 0.034, "ellipse"), (0.64, 0.43, 0.043, 0.034, "ellipse")],
    "i_lucia": [(0.318, 0.368, 0.05, 0.053, "ellipse"), (0.672, 0.368, 0.05, 0.053, "ellipse")],
    "j_nell": [(0.35, 0.305, 0.05, 0.05, "ellipse"), (0.655, 0.303, 0.05, 0.05, "ellipse")],
    "k_spika": [(0.30, 0.35, 0.068, "solid"), (0.695, 0.35, 0.068, "solid"),
                (0.295, 0.355, 0.105, "sat"), (0.70, 0.355, 0.105, "sat")],
    "mm_nuri": [(0.305, 0.447, 0.063, 0.077, "ellipse"), (0.688, 0.447, 0.063, 0.077, "ellipse")],
    "ff_hana": [(0.318, 0.337, 0.063, 0.072, "ellipse"), (0.686, 0.337, 0.063, 0.072, "ellipse")],
    "cc_cesillia": [(0.315, 0.352, 0.064, 0.056, "ellipse"), (0.682, 0.352, 0.064, 0.056, "ellipse")],
}


def iris_mask(img, circles):
    """Soft iris mask: how far each pixel is from the skin colour, inside an iris circle.

    The mask is progressive (0..255) so the recolor fades out on anti-aliased edges
    instead of leaving a hard rim of tinted skin.
    """
    a = np.asarray(img.convert("RGB"), dtype=np.float32)
    h, w, _ = a.shape
    lum = a @ np.array([0.299, 0.587, 0.114], dtype=np.float32)
    mx, mn = a.max(2), a.min(2)
    sat = (mx - mn) / np.maximum(mx, 1)
    skin = np.median(a.reshape(-1, 3), axis=0)
    dist = np.linalg.norm(a - skin, axis=2)
    yy, xx = np.mgrid[0:h, 0:w]
    # for "sat" circles: hue away from the skin hue (eyelid crease, blush) and not a dark lash line
    hue = np.asarray(img.convert("RGB").convert("HSV"), dtype=np.float32)[..., 0] * (360 / 255)
    skin_hue = float(np.asarray(Image.fromarray(np.uint8([[np.median(a.reshape(-1, 3), axis=0)]])).convert("HSV"), dtype=np.float32)[0, 0, 0] * (360 / 255))
    dh = np.abs((hue - skin_hue + 180) % 360 - 180)
    hue_off = np.clip((dh - 12) / 10, 0, 1)  # strongly saturated pixels pass whatever their hue
    circle = np.zeros((h, w), np.float32)
    solid = np.zeros((h, w), np.float32)
    satm = np.zeros((h, w), np.float32)
    satc = np.zeros((h, w), np.float32)
    for u, v, r, *flags in circles:
        if "ellipse" in flags:
            d = np.sqrt((((xx + 0.5) / w - u) / r) ** 2 + (((yy + 0.5) / h - v) / flags[0]) ** 2)
            solid = np.maximum(solid, np.clip((1.08 - d) / 0.12, 0, 1))
            continue
        d = np.sqrt(((xx + 0.5) / w - u) ** 2 + ((yy + 0.5) / h - v) ** 2) / r
        if "sat" in flags:
            satc = np.maximum(satc, np.clip((0.95 - d) / 0.12, 0, 1))
            satm = np.maximum(satm, np.clip((1.1 - d) / 0.2, 0, 1) * np.clip((lum - 60) / 30, 0, 1)
                              * np.maximum(np.clip((sat - 0.28) / 0.14, 0, 1) * hue_off, np.clip((sat - 0.4) / 0.1, 0, 1)))
        elif "solid" in flags:
            solid = np.maximum(solid, np.clip((1.05 - d) / 0.15, 0, 1))
        else:
            circle = np.maximum(circle, np.clip((1.35 - d) / 0.25, 0, 1))  # feathered edge; lashes inside are harmless (black stays black)
    skin_sat = (skin.max() - skin.min()) / max(skin.max(), 1)
    # far from the skin colour, or clearly more saturated than skin (gold / amber irises)
    not_skin = np.maximum(np.clip((dist - 22) / 35, 0, 1), np.clip((sat - skin_sat - 0.08) / 0.1, 0, 1))
    not_white = 1 - np.clip((lum - 200) / 30, 0, 1) * np.clip((0.18 - sat) / 0.1, 0, 1)
    m = np.maximum(circle * not_skin, solid) * not_white
    im = Image.fromarray((m * 255).astype(np.uint8))
    # shrink by one pixel so the tint stays off the eyelid line, then soften
    im = im.filter(ImageFilter.MinFilter(3))
    if satm.any():
        # close the holes left by white highlights (they stay white under the colour blend anyway)
        sm = Image.fromarray((satm * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(5)).filter(ImageFilter.MinFilter(5))
        sm = (np.asarray(sm, dtype=np.float32) * satc * np.clip((lum - 60) / 30, 0, 1)).astype(np.uint8)
        im = Image.fromarray(np.maximum(np.asarray(im), sm))
    im = im.filter(ImageFilter.GaussianBlur(0.7 * w / 256))
    # green channel: mean luminance of the iris, the reference brightness for the recolor
    mk = np.asarray(im, dtype=np.float32) / 255
    avg = float((lum / 255 * mk).sum() / max(mk.sum(), 1e-3))
    g = Image.new("L", im.size, int(round(avg * 255)))
    return Image.merge("RGB", (im, g, Image.new("L", im.size, 0)))


def main(data_dir, glb_dir, viewer_dir):
    manifest = json.load(open(os.path.join(viewer_dir, "manifest.json"), encoding="utf-8"))
    out_root = os.path.join(os.path.dirname(os.path.abspath(glb_dir)), "eyes")
    index = {}
    for c in manifest["characters"]:
        folder = c["folder"]
        model = c["base"]["fc"]["model"]
        p = pet2glb.parse(os.path.join(data_dir, "avatar", folder, model + ".mpet"))
        counts = np.bincount(p["mesh"]["texmap"], minlength=len(p["textures"]))
        tex = p["textures"][int(counts.argmax())]
        src = os.path.join(data_dir, "avatar", folder, tex)
        if not os.path.exists(src):
            print("missing", src)
            continue
        if not EYES.get(folder):
            continue
        mask = iris_mask(Image.open(src), EYES[folder])
        os.makedirs(os.path.join(out_root, folder), exist_ok=True)
        name = os.path.splitext(tex)[0] + "_iris.png"
        mask.save(os.path.join(out_root, folder, name))
        index[f"{folder}/{tex.lower()}"] = f"../data/eyes/{folder}/{name}"
        print(folder, tex, f"{(np.asarray(mask)[..., 0] > 127).mean() * 100:.2f}% iris, mean lum {np.asarray(mask)[0, 0, 1]}")
    json.dump(index, open(os.path.join(out_root, "index.json"), "w"), indent=1)


if __name__ == "__main__":
    main(*sys.argv[1:4])
