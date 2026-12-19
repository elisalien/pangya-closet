"""Convert the shop icons (data/ui/shop_myroom/fashions/<folder>/<icon>.tga) to small PNGs.

Writes data/icons/<folder>/<icon>.png (lower-case names) and data/icons/index.json
{"<folder>/<icon>": "../data/icons/<folder>/<icon>.png"}; build_manifest.py uses it
to give each item an "icon" url.

Usage: python tools/build_icons.py data/extracted/data data/icons
"""
import json
import os
import sys

from PIL import Image

SIZE = 96


def main(data_dir, out_dir):
    src_root = os.path.join(data_dir, "ui", "shop_myroom", "fashions")
    index = {}
    for folder in sorted(os.listdir(src_root)):
        d = os.path.join(src_root, folder)
        if not os.path.isdir(d):
            continue
        os.makedirs(os.path.join(out_dir, folder.lower()), exist_ok=True)
        for fn in os.listdir(d):
            stem, ext = os.path.splitext(fn)
            if ext.lower() not in (".tga", ".png", ".jpg", ".dds"):
                continue
            key = f"{folder.lower()}/{stem.lower()}"
            out = os.path.join(out_dir, folder.lower(), stem.lower() + ".png")
            try:
                im = Image.open(os.path.join(d, fn)).convert("RGBA")
            except Exception as e:  # noqa: BLE001 - skip unreadable icons
                print("skip", fn, e)
                continue
            im.thumbnail((SIZE, SIZE), Image.LANCZOS)
            im.save(out, optimize=True)
            index[key] = f"../data/icons/{folder.lower()}/{stem.lower()}.png"
    json.dump(index, open(os.path.join(out_dir, "index.json"), "w"), indent=0)
    print(len(index), "icons")


if __name__ == "__main__":
    main(*sys.argv[1:3])
