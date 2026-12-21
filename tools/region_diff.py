"""Keep the files of another PangYa client that the project does not have yet.

Reads the projectg*.pak archives of a client zip (from the Pangya Inventory
archive), compares every file with what is already known, and extracts only the
new ones (path never seen) or changed ones (same path, different size).

Known files: data/filelist.tsv (JP 987) plus data/regions/seen.tsv, which grows
with each client processed, so a file shared by several regions is saved once.
Process the newest clients first to keep the latest version of a file.

Output, per client:
    data/regions/<client>/files/...      the new and changed files
    data/regions/<client>/diff.tsv       status, path, size, pak
    data/regions/<client>/filelist.tsv   every file of the client

Usage:
    python region_diff.py <client.zip> [--name PangYa_Client_KR_839] [--work DIR]
"""

import argparse
import os
import shutil
import sys
import tempfile
import zipfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from pak_extract import KEYS, FILE_DIR, decompress, read_table  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data")
REGIONS = os.path.join(DATA, "regions")
SEEN = os.path.join(REGIONS, "seen.tsv")
SEVEN_ZIP = shutil.which("7z") or r"C:\Program Files\7-Zip\7z.exe"


def extract_with_7z(zip_path, work):
    """Unpack only the projectg*.pak files, flat, into work."""
    import subprocess
    for f in os.listdir(work):
        os.remove(os.path.join(work, f))
    subprocess.run([SEVEN_ZIP, "e", "-y", "-o" + work, zip_path, "projectg*.pak", "-r"],
                   check=True, stdout=subprocess.DEVNULL)
    return [os.path.join(work, f) for f in os.listdir(work) if f.lower().endswith(".pak")]


def unpack_paks(src, work, name):
    """Copy the projectg*.pak files of a client zip (or a folder of paks) into work."""
    if os.path.isdir(src):
        paks = []
        for f in os.listdir(src):
            if f.lower().startswith("projectg") and f.lower().endswith(".pak"):
                paks.append(os.path.join(work, f))
                shutil.copyfile(os.path.join(src, f), paks[-1])
        return paks
    with zipfile.ZipFile(src) as z:
        members = [m for m in z.infolist()
                   if os.path.basename(m.filename.replace("\\", "/")).lower().startswith("projectg")
                   and m.filename.lower().endswith(".pak")]
        if not members:
            sys.exit("%s: no projectg*.pak in zip" % name)
        paks = []
        try:
            for m in members:
                dst = os.path.join(work, os.path.basename(m.filename.replace("\\", "/")))
                with z.open(m) as zsrc, open(dst, "wb") as o:
                    shutil.copyfileobj(zsrc, o, 1 << 20)
                paks.append(dst)
        except NotImplementedError:
            # deflate64 and other methods Python cannot read: fall back to 7-Zip
            paks = extract_with_7z(src, work)
    return paks


def clean_names(names):
    # Names are decoded as EUC-KR, so Korean folder names are fine; a wrong key
    # gives control characters or U+FFFD instead.
    good = [n for n in names if n and "\ufffd" not in n and all(c.isprintable() for c in n)]
    return len(good) / max(len(names), 1)


def pick_key(data):
    """Best key for this pak: the one whose first paths read as plain text."""
    best, best_score = None, 0.0
    for region, key in KEYS.items():
        try:
            names = [p for (p, *_), _ in zip(read_table(data, key), range(50))]
        except Exception:
            continue
        score = clean_names(names)
        if score > best_score:
            best, best_score = region, score
        if score == 1.0:
            break
    return best, best_score


def load_known():
    known = {}
    for path in (os.path.join(DATA, "filelist.tsv"), SEEN):
        if not os.path.exists(path):
            continue
        with open(path, encoding="utf-8", errors="replace") as f:
            for line in f:
                parts = line.rstrip("\n").split("\t")
                if len(parts) >= 2 and parts[1].isdigit():
                    known.setdefault(parts[0].lower(), set()).add(int(parts[1]))
    return known


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("zip")
    ap.add_argument("--name", default=None)
    ap.add_argument("--work", default=None, help="folder for the unpacked paks (deleted after)")
    args = ap.parse_args()
    sys.stdout.reconfigure(encoding="utf-8")

    name = args.name or os.path.splitext(os.path.basename(args.zip))[0]
    out = os.path.join(REGIONS, name)
    work = tempfile.mkdtemp(prefix="pak_", dir=args.work)
    try:
        paks = unpack_paks(args.zip, work, name)
        paks.sort(key=lambda p: os.path.basename(p).lower())

        index, bad = {}, []
        for pak in paks:
            with open(pak, "rb") as f:
                data = f.read()
            region, score = pick_key(data)
            if region is None or score < 0.9:
                bad.append(os.path.basename(pak))
                print("  %s: unreadable table (best key %s, %.0f%%)" % (os.path.basename(pak), region, score * 100))
                continue
            n = 0
            for path, ftype, foff, packed, real in read_table(data, KEYS[region]):
                if ftype == FILE_DIR:
                    continue
                index[path.lower()] = (pak, path, ftype, foff, packed, real)
                n += 1
            print("  %s: %d files (key %s)" % (os.path.basename(pak), n, region))

        known = load_known()
        diff = []
        for low, item in sorted(index.items()):
            sizes = known.get(low)
            if sizes is None:
                diff.append(("new", item))
            elif item[5] not in sizes:
                diff.append(("changed", item))

        os.makedirs(out, exist_ok=True)
        with open(os.path.join(out, "filelist.tsv"), "w", encoding="utf-8") as f:
            for low, (pak, path, _, _, _, real) in sorted(index.items()):
                f.write("%s\t%d\t%s\n" % (path, real, os.path.basename(pak)))

        by_pak = {}
        for status, item in diff:
            by_pak.setdefault(item[0], []).append((status, item))
        saved = 0
        with open(os.path.join(out, "diff.tsv"), "w", encoding="utf-8") as tsv:
            for pak, items in by_pak.items():
                with open(pak, "rb") as f:
                    data = f.read()
                for status, (_, path, ftype, foff, packed, real) in items:
                    try:
                        blob = decompress(ftype, data[foff:foff + packed])
                    except Exception as e:
                        print("  failed %s: %s" % (path, e))
                        continue
                    dst = os.path.join(out, "files", *path.split("/"))
                    os.makedirs(os.path.dirname(dst), exist_ok=True)
                    with open(dst, "wb") as o:
                        o.write(blob)
                    tsv.write("%s\t%s\t%d\t%s\n" % (status, path, real, os.path.basename(pak)))
                    saved += 1

        with open(SEEN, "a", encoding="utf-8") as f:
            for status, (_, path, _, _, _, real) in diff:
                f.write("%s\t%d\t%s\n" % (path, real, name))

        new = sum(1 for s, _ in diff if s == "new")
        print("%s: %d files, %d new, %d changed, %d saved%s" % (
            name, len(index), new, len(diff) - new, saved,
            (", unreadable paks: " + " ".join(bad)) if bad else ""))
    finally:
        shutil.rmtree(work, ignore_errors=True)


if __name__ == "__main__":
    main()
