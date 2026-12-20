"""Blue channel of the iris masks (data/eyes/*/*_iris.png): the eye opening (iris + white).

The iris styles (viewer/irises.js) draw a clean iris ellipse. Cut by the red mask (the game
iris, ragged, highlights left out) its edge was torn and the game highlight showed through. It
is cut by the eye opening instead: the iris, the white of the eye and the highlights near each
iris ellipse (EYES in irises.js), holes closed. The blink's lids are drawn black over the whole
mask, so they hide this channel too.

Run from the project root: python tools/iris_fill.py
"""
import json
import re

import numpy as np
from PIL import Image, ImageFilter


def eyes_table(path="viewer/irises.js"):
    src = open(path, encoding="utf-8").read()
    block = src[src.index("export const EYES"):]
    block = block[:block.index("};")]
    return {k: json.loads(v) for k, v in re.findall(r"(\w+): (\[\[.*?\]\]),", block)}


def fill_mask(r, face, ellipses):
    """The eye opening around each iris: the iris mask, the white of the eye and the game
    highlights, holes closed."""
    h, w = r.shape
    yy, xx = np.mgrid[0:h, 0:w]
    f = np.asarray(face.convert("RGB").resize((w, h), Image.BICUBIC), dtype=np.float32)
    lum = f.mean(2)
    sat = (f.max(2) - f.min(2)) / np.maximum(f.max(2), 1)
    zone = np.zeros((h, w), np.float32)
    for u, v, rx, ry, *_ in ellipses:
        d = np.sqrt((((xx + 0.5) / w - u) / (rx * 2.4)) ** 2 + (((yy + 0.5) / h - v) / (ry * 1.6)) ** 2)
        zone = np.maximum(zone, (d < 1).astype(np.float32))
    # white of the eye and highlights: bright, unsaturated (skin is saturated, lashes dark)
    white = np.clip((lum - 140) / 40, 0, 1) * np.clip((0.22 - sat) / 0.1, 0, 1) * zone
    m = np.maximum(r / 255 * zone, white)
    im = Image.fromarray((m * 255).astype(np.uint8))
    k = max(3, int(round(7 * w / 256)) | 1)
    im = im.filter(ImageFilter.MaxFilter(k)).filter(ImageFilter.MinFilter(k))
    # soft edge; not eroded: the lid line must not cut into the drawn iris
    im = im.filter(ImageFilter.GaussianBlur(0.8 * w / 256))
    return np.asarray(im)


def main():
    eyes = eyes_table()
    index = json.load(open("data/eyes/index.json", encoding="utf-8"))
    for key, rel in index.items():
        folder = key.split("/")[0]
        if not eyes.get(folder):
            continue
        path = "data/eyes/" + rel.split("data/eyes/")[1]
        face = Image.open("data/extracted/data/avatar/" + key)
        r, g, _ = Image.open(path).convert("RGB").split()
        b = fill_mask(np.asarray(r), face, eyes[folder])
        Image.merge("RGB", (r, g, Image.fromarray(b))).save(path)
        print(folder, "iris px", int((np.asarray(r) > 127).sum()), "opening", int((b > 127).sum()))


if __name__ == "__main__":
    main()
