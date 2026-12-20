"""Copy the local viewer into the desktop app (app/web/viewer/) and merge the French names.

The app holds no game asset: it downloads the PangYa client (app/main.js), imports it in its
browser storage (app/web/import-worker.js), and app/web/sw.js serves the data to the viewer.

Copies every file of viewer/ except manifest.json (built at import) and icon-source.png, with
three.js from viewer/lib (works offline). index.html starts boot.js instead of main.js.
Merges data/i18n/items_*.fr.json into app/web/i18n/.

Usage: python tools/build_app.py
"""
import json
import os
import re
import shutil

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WEB = os.path.join(ROOT, "app", "web")
SKIP = {"manifest.json", "icon-source.png", "index.html"}


def main():
    src = os.path.join(ROOT, "viewer")
    vdir = os.path.join(WEB, "viewer")
    os.makedirs(vdir, exist_ok=True)
    # start from a clean copy: files removed from viewer/ must not stay in the installers
    # (boot.js is the app's own entry point, kept)
    for name in os.listdir(vdir):
        if name == "boot.js":
            continue
        q = os.path.join(vdir, name)
        shutil.rmtree(q) if os.path.isdir(q) else os.remove(q)
    for name in os.listdir(src):
        if name in SKIP:
            continue
        a, b = os.path.join(src, name), os.path.join(vdir, name)
        if os.path.isdir(a):
            shutil.rmtree(b, ignore_errors=True)
            shutil.copytree(a, b)
        else:
            shutil.copyfile(a, b)

    html = open(os.path.join(src, "index.html"), encoding="utf-8").read()
    m = re.search(r'<script type="module" src="main\.js\?v=(\w+)"></script>', html)
    if not m:
        raise SystemExit("viewer/index.html: main.js script tag not found")
    version = m.group(1)
    html = html.replace(m.group(0), '<script type="module" src="boot.js?v=%s"></script>' % version)
    open(os.path.join(vdir, "index.html"), "w", encoding="utf-8", newline="\n").write(html)
    boot = os.path.join(vdir, "boot.js")
    code = open(boot, encoding="utf-8").read()
    code = re.sub(r"main\.js\?v=[^']*'", "main.js?v=%s'" % version, code)
    open(boot, "w", encoding="utf-8", newline="\n").write(code)

    i18n = os.path.join(ROOT, "data", "i18n")
    out = os.path.join(WEB, "i18n")
    os.makedirs(out, exist_ok=True)
    items = {}
    for fn in sorted(os.listdir(i18n)):
        if fn.startswith("items_") and fn.endswith(".fr.json"):
            items.update(json.load(open(os.path.join(i18n, fn), encoding="utf-8")))
    json.dump(items, open(os.path.join(out, "items.fr.json"), "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    shutil.copyfile(os.path.join(i18n, "motions.fr.json"), os.path.join(out, "motions.fr.json"))
    print("app/web ready: viewer v%s, %d French item names" % (version, len(items)))


if __name__ == "__main__":
    main()
