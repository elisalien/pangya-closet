"""Build the app icon files from viewer/icon-source.png (the penguin of the Pangya Reborn
launcher, extracted at 256 px from "C:\\Program Files\\Pangya Reborn\\Pangya Reborn.exe").

    python tools\\build_app_icon.py

Writes viewer/icon-512.png, viewer/icon-192.png, viewer/favicon.png (window and web manifest)
viewer/app.ico (Windows shortcuts made by tools\\install_shortcut.ps1) and viewer/app.icns
(macOS app, app/package.json: the penguin on 824 px of a 1024 px canvas, Apple's icon grid).
"""

import os

from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "viewer")


def main():
    src = Image.open(os.path.join(OUT, "icon-source.png")).convert("RGBA")
    src.resize((512, 512), Image.LANCZOS).save(os.path.join(OUT, "icon-512.png"))
    src.resize((192, 192), Image.LANCZOS).save(os.path.join(OUT, "icon-192.png"))
    src.resize((64, 64), Image.LANCZOS).save(os.path.join(OUT, "favicon.png"))
    src.resize((256, 256), Image.LANCZOS).save(
        os.path.join(OUT, "app.ico"),
        sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
    mac = Image.new("RGBA", (1024, 1024), (0, 0, 0, 0))
    mac.alpha_composite(src.resize((824, 824), Image.LANCZOS), (100, 100))
    mac.save(os.path.join(OUT, "app.icns"))
    print("icons written to", OUT)


if __name__ == "__main__":
    main()
