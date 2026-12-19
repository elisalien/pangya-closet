"""Assemble the publishable site (site/) from the local viewer.

The site holds no game asset: visitors import their own PangYa client in the browser
(site/import-worker.js), and site/sw.js serves the data to the viewer from browser storage.

Copies viewer/index.html, main.js, extras.js, marks.js, body.js, world.js and style.css into site/viewer/ (index.html starts
boot.js instead of main.js) and merges the French names from data/i18n into site/i18n/.

Usage: python tools/build_site.py
"""
import json
import os
import re
import shutil

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SITE = os.path.join(ROOT, "site")


def main():
    vdir = os.path.join(SITE, "viewer")
    os.makedirs(vdir, exist_ok=True)
    for f in ("main.js", "extras.js", "marks.js", "body.js", "world.js", "style.css"):
        shutil.copyfile(os.path.join(ROOT, "viewer", f), os.path.join(vdir, f))

    html = open(os.path.join(ROOT, "viewer", "index.html"), encoding="utf-8").read()
    m = re.search(r'<script type="module" src="main\.js\?v=(\w+)"></script>', html)
    if not m:
        raise SystemExit("viewer/index.html: main.js script tag not found")
    version = m.group(1)
    html = html.replace(m.group(0), '<script type="module" src="boot.js?v=%s"></script>' % version)
    # The local viewer loads three.js from viewer/lib (offline use); the public site keeps the CDN.
    cdn = "https://cdn.jsdelivr.net/npm/three@0.170.0/"
    for local, remote in (("./lib/three/build/", cdn + "build/"), ("./lib/three/examples/jsm/", cdn + "examples/jsm/")):
        if local not in html:
            raise SystemExit("viewer/index.html: importmap entry %s not found" % local)
        html = html.replace(local, remote)
    open(os.path.join(vdir, "index.html"), "w", encoding="utf-8", newline="\n").write(html)
    boot = os.path.join(vdir, "boot.js")
    src = open(boot, encoding="utf-8").read()
    src = re.sub(r"main\.js\?v=[^']*'", "main.js?v=%s'" % version, src)
    open(boot, "w", encoding="utf-8", newline="\n").write(src)

    i18n = os.path.join(ROOT, "data", "i18n")
    out = os.path.join(SITE, "i18n")
    os.makedirs(out, exist_ok=True)
    items = {}
    for fn in sorted(os.listdir(i18n)):
        if fn.startswith("items_") and fn.endswith(".fr.json"):
            items.update(json.load(open(os.path.join(i18n, fn), encoding="utf-8")))
    json.dump(items, open(os.path.join(out, "items.fr.json"), "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    shutil.copyfile(os.path.join(i18n, "motions.fr.json"), os.path.join(out, "motions.fr.json"))

    open(os.path.join(SITE, ".nojekyll"), "w").close()
    print("site/ ready: viewer v%s, %d French item names" % (version, len(items)))


if __name__ == "__main__":
    main()
