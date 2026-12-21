"""Add the avatar models of the other regional clients to the viewer.

tools/region_diff.py keeps, per client, the files that JP 987 does not have
(data/regions/<client>/files). This script takes the new avatar models among them,
converts them to .glb, copies their textures and shop icons, and finds their item
records (name, icon, colour variants) in the Part.iff of the regional clients.

Writes data/region_items/:
- glb/<folder>/<model>.glb, tex/<folder>/<texture>, icons/<folder>/<icon>.png
- variants.json {"textures": {...}, "items": {folder: {slot: [item, ...]}}}, loaded by the
  viewer like data/clothes/variants.json; items carry "fr" (French name) and "region".
- data/i18n/items_regions.txt: the item names, to translate in items_regions.fr.json.

Part.iff record layout per record size (offset of the model name; the name is at 8, the
icon at 49, the part type 40 bytes after the model, the 6 textures 52 bytes after it):
568 JP 192, 544 US 8xx / KR 192-52, 528 US 806 152, 512 EU / TH / SG 144, 500 TW 108.
The newest TH (7xx, 8xx) and SG 320 / BR 300 databases are encrypted and not read.

Usage: python -I tools/build_region_items.py
"""
import glob
import io
import json
import os
import re
import struct
import sys
import zipfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from build_manifest import REPLACES, hides_of, slot_for, code_of  # noqa: E402
from pet2glb import convert  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data")
REGIONS = os.path.join(DATA, "regions")
JP_AVATAR = os.path.join(DATA, "extracted", "data", "avatar")
JP_GLB = os.path.join(DATA, "glb")
OUT = os.path.join(DATA, "region_items")
URL = "../data/region_items"

MODEL_OFF = {568: 192, 544: 168, 528: 152, 512: 144, 500: 108}
IMG_EXT = (".jpg", ".dds", ".tga", ".png", ".bmp")
SLOT_FR = {"hair": "Coiffure", "hat": "Chapeau", "face": "Visage", "face_acc": "Accessoire visage",
           "top": "Haut", "bottom": "Bas", "gloves": "Gants", "shoes": "Chaussures", "back": "Dos",
           "accessory": "Accessoire"}
FOLDER_FIX = {"fmale": "female"}  # typo folder of a KR client
# model name prefix of each character's own models
PREFIX = {"male": "m", "female": "f", "a_azer": "a", "c_cesillia": "c", "d_max": "d", "e_kooh": "e",
          "g_arin": "g", "h_kaz": "h", "i_lucia": "i", "j_nell": "j", "k_spika": "k", "mm_nuri": "mm",
          "ff_hana": "ff", "cc_cesillia": "cc"}
CHARS = {"male", "female", "a_azer", "c_cesillia", "d_max", "e_kooh", "g_arin", "h_kaz",
         "i_lucia", "j_nell", "k_spika", "mm_nuri", "ff_hana", "cc_cesillia"}
# name encodings per database (US / EU / TH / SG are English)
ENC = {"pangya.iff": None, "pangya_gb.iff": "cp1252", "pangya_us.iff": "cp1252",
       "pangya_eu.iff": "cp1252", "pangya_th.iff": "cp1252", "pangya_sg.iff": "cp1252",
       "pangya_tw.iff": "big5", "pangya_idnes.iff": "cp1252"}
# order in which the clients' databases are asked for a model: English first, newest first
PREF = ["US", "SIN", "TH", "EU", "ID", "BR", "KR", "TW"]


def client_key(name):
    m = re.match(r"PangYa_Client_([A-Z]+)_(\d+)", name)
    return (PREF.index(m.group(1)) if m and m.group(1) in PREF else 99, -int(m.group(2)) if m else 0)


def cstr(b, enc):
    b = b.split(b"\0")[0]
    try:
        return b.decode(enc)
    except (UnicodeDecodeError, LookupError):
        return b.decode("latin-1")


def norm(name):
    return re.sub(r"\s", "", name.lower())


def read_parts(path, client):
    """Part.iff records of a regional database: model -> [record dict]."""
    try:
        z = zipfile.ZipFile(path)
        data = z.read("Part.iff")
    except (zipfile.BadZipFile, KeyError):
        return {}
    count = struct.unpack_from("<H", data, 0)[0]
    size = (len(data) - 8) // count
    mo = MODEL_OFF.get(size)
    if mo is None:
        return {}
    enc = ENC.get(os.path.basename(path).lower()) or {"KR": "cp949", "TW": "big5"}.get(client.split("_")[2], "cp1252")
    out = {}
    for i in range(count):
        r = data[8 + i * size: 8 + (i + 1) * size]
        if struct.unpack_from("<I", r, 0)[0] == 0:
            continue
        model = cstr(r[mo:mo + 40], "latin-1")
        if not model:
            continue
        name = cstr(r[8:48], enc)
        if enc == "cp1252" and re.search(r"[\x80-\xff]", name):
            ko = cstr(r[8:48], "cp949")
            if re.search(r"[\uac00-\ud7a3]", ko):
                name = ko
        out.setdefault(norm(model), []).append({
            "id": struct.unpack_from("<I", r, 4)[0], "name": name, "model": model,
            "icon": cstr(r[49:89], "latin-1"), "enc": enc,
            "textures": [cstr(r[mo + 52 + 40 * k: mo + 92 + 40 * k], "latin-1") for k in range(6)],
        })
    return out


def flagless(model):
    """Model name without its hide flags: E_TS_38_!am!pv -> e_ts_38."""
    return re.sub(r"_?!.*$", "", norm(model))


def find_file(folder_dirs, name):
    """First file named `name` (case and spaces ignored) in the given folders."""
    want = norm(name)
    for d in folder_dirs:
        if not os.path.isdir(d):
            continue
        for f in os.listdir(d):
            if norm(f) == want:
                return os.path.join(d, f)
    return None


def glb_textures(path):
    with open(path, "rb") as fh:
        fh.read(12)
        n = struct.unpack("<I", fh.read(4))[0]
        fh.read(4)
        gl = json.loads(fh.read(n))
    return [m.get("extras", {}).get("texture") for m in gl.get("materials", []) if m.get("extras", {}).get("texture")]


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    clients = sorted(d for d in os.listdir(REGIONS) if os.path.isdir(os.path.join(REGIONS, d)))
    jp_names = set()
    with open(os.path.join(DATA, "filelist.tsv"), encoding="utf-8", errors="replace") as f:
        for line in f:
            jp_names.add(norm(line.split("\t")[0]))

    # 1. new avatar models: model stem -> (client, folder, file path)
    models = {}
    for c in clients:
        diff = os.path.join(REGIONS, c, "diff.tsv")
        if not os.path.exists(diff):
            continue
        for line in open(diff, encoding="utf-8"):
            st, path = line.split("\t")[:2]
            seg = path.split("/")
            if st != "new" or len(seg) != 4 or seg[1] != "avatar" or not re.search(r"\.m?pet$", seg[3], re.I):
                continue
            if re.search(r"_def\.", seg[3], re.I):  # a character's default model
                continue
            if norm(path) in jp_names:  # a JP model with a stray space in its name
                continue
            folder = FOLDER_FIX.get(seg[2].lower(), seg[2].lower())
            if folder not in CHARS:
                continue
            stem = norm(os.path.splitext(seg[3])[0])
            # another character's model filed in this folder by a regional client (TH a_azer holds
            # Cecilia's C_TS_73 and C_FT_57): converted on this skeleton it comes out broken
            # (Azer in a boxy skirt with no thighs): it goes to the character it was made for
            pfx = re.match(r"([a-z]+)_", stem)
            owner = next((k for k, v in PREFIX.items() if pfx and v == pfx.group(1)), folder)
            folder = owner
            src = os.path.join(REGIONS, c, "files", path)
            if stem not in models and os.path.exists(src):
                models[stem] = (c, folder, src)
    print(len(models), "new models")

    # 2. item records from every readable regional database, best client first
    parts = []
    for c in sorted(clients, key=client_key):
        for iff in glob.glob(os.path.join(REGIONS, c, "files", "data", "pangya*.iff")):
            p = read_parts(iff, c)
            if p:
                parts.append((c, p))

    jp_parts = {}
    zj = zipfile.ZipFile(os.path.join(DATA, "extracted", "data", "pangya_jp.iff"))
    pdata = zj.read("Part.iff")
    for i in range(struct.unpack_from("<H", pdata, 0)[0]):
        r = pdata[8 + i * 568: 8 + (i + 1) * 568]
        mdl = cstr(r[192:232], "latin-1")
        if mdl:
            jp_parts.setdefault(norm(mdl), []).append({"name": cstr(r[8:72], "cp932")})
    jp_tex = {norm(f) for d in os.listdir(JP_AVATAR) if os.path.isdir(os.path.join(JP_AVATAR, d))
              for f in os.listdir(os.path.join(JP_AVATAR, d))}

    # JP models (flagless stem -> glb url, model name, glb file) and JP items (stem + textures)
    jp_glb, jp_items = {}, set()
    for folder in os.listdir(JP_GLB):
        if os.path.isdir(os.path.join(JP_GLB, folder)):
            for f in os.listdir(os.path.join(JP_GLB, folder)):
                if f.lower().endswith(".glb"):
                    jp_glb.setdefault((folder, flagless(f[:-4])),
                                      (f"../data/glb/{folder}/{f}", f[:-4], os.path.join(JP_GLB, folder, f)))
    for ch in json.load(open(os.path.join(ROOT, "viewer", "manifest.json"), encoding="utf-8"))["characters"]:
        for lst in ch["slots"].values():
            for it in lst:
                jp_items.add((it["folder"], flagless(it["model"]), tuple(t.lower() for t in it.get("textures") or [])))

    # 3. convert, copy textures and icons, write the items
    textures, items, names, missing_tex, subs, dropped = {}, {}, set(), set(), [], 0
    for stem, (client, folder, src) in sorted(models.items()):
        # the same model as a JP one, only with other hide flags (US e_ts_38_!am!pv = JP e_ts_38_!pv):
        # the JP model and flags are used, and only the new colours of it are kept
        jp = jp_glb.get((folder, flagless(stem)))
        if jp:
            gout = jp[2]
        else:
            gout = os.path.join(OUT, "glb", folder, stem + ".glb")
            os.makedirs(os.path.dirname(gout), exist_ok=True)
            try:
                convert(src, gout)
            except Exception as e:  # noqa: BLE001
                print("  convert failed", stem, e)
                continue
        # texture folders: the model's folder, then z_common, then any character's folder;
        # in the model's own client first, then the other clients
        tex_dirs = [os.path.dirname(src)]
        for c in [client] + sorted(clients, key=client_key):
            base = os.path.join(REGIONS, c, "files", "data", "avatar")
            tex_dirs += [os.path.join(base, folder), os.path.join(base, "z_common")]
            if os.path.isdir(base):
                tex_dirs += [os.path.join(base, d) for d in sorted(os.listdir(base))]
        recs, rclient = [], client
        for c, p in parts:
            if stem in p:
                recs, rclient = p[stem], c
                break
        if not recs:  # same item for another character (the "z" common series): borrow its name
            for c, p in parts + [("JP", jp_parts)]:
                for m2, rs in p.items():
                    if m2.split("_", 1)[-1] == stem.split("_", 1)[-1] and m2 != stem:
                        r = rs[0]
                        recs = [{"id": 0, "name": r["name"], "model": os.path.splitext(os.path.basename(src))[0],
                                 "icon": "", "textures": [], "borrowed": True}]
                        rclient = c if c == "JP" else client
                        break
                if recs:
                    break
            rclient = client
        if not recs:  # no item record: one item named after the model
            recs = [{"id": 0, "name": "", "model": os.path.splitext(os.path.basename(src))[0], "icon": "", "textures": []}]
        needed = set(t.lower() for t in glb_textures(gout))
        for r in recs:
            needed.update(t.lower() for t in r["textures"] if t)
        for t in needed:
            key = f"{folder}/{t}"
            if norm(t) in jp_tex:
                continue  # already in the manifest's texture index (bare name)
            f = find_file(tex_dirs, t)
            if not f:
                missing_tex.add(key)
                continue
            dst = os.path.join(OUT, "tex", folder, t)
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            with open(f, "rb") as a, open(dst, "wb") as b:
                b.write(a.read())
            mask = find_file(tex_dirs, os.path.splitext(t)[0] + "_mask" + os.path.splitext(t)[1])
            murl = None
            if mask:
                mdst = os.path.join(OUT, "tex", folder, os.path.basename(mask).lower())
                with open(mask, "rb") as a, open(mdst, "wb") as b:
                    b.write(a.read())
                murl = f"{URL}/tex/{folder}/{os.path.basename(mask).lower()}"
            entry = [f"{URL}/tex/{folder}/{t}", murl]
            textures[key] = entry
            textures.setdefault(f"{folder}/{os.path.splitext(t)[0]}", entry)
            textures.setdefault(t, entry)  # bare name: other characters' items may use it
        seen = set()
        for r in recs:
            kind = r["id"] & 0xE00
            if kind in (0x400, 0x600):
                continue  # default body piece
            texs = list(r["textures"])
            sig = (r["name"], tuple(texs))
            if sig in seen:
                continue
            seen.add(sig)
            model = jp[1] if jp else r["model"]
            if jp and (not any(texs) or (folder, flagless(stem), tuple(t.lower() for t in texs)) in jp_items):
                dropped += 1
                continue  # nothing JP does not have
            code = code_of(model)
            slot = slot_for(code, model)
            name = re.sub(r"\s*[（(][^()（）]*[)）]\s*$", "", r["name"]).strip()
            if set(name) <= {"?", " "}:  # names lost to the EU client's code page
                name = ""
            if name:
                names.add(name)
            it = {"id": r["id"], "name": name or model, "model": model,
                  "glb": jp[0] if jp else f"{URL}/glb/{folder}/{stem}.glb", "folder": folder,
                  "textures": texs if any(texs) else [], "hides": hides_of(model),
                  "replaces": REPLACES.get(slot), "region": rclient[len("PangYa_Client_"):]}
            icon = r["icon"]
            if icon:
                idirs = [os.path.join(REGIONS, c, "files", "data", "ui", "shop_myroom", "fashions", d)
                         for c in clients for d in (folder, "z_common")]
                isrc = None
                for ext in (".tga", ".png", ".jpg", ".dds"):
                    isrc = find_file(idirs, icon + ext)
                    if isrc:
                        break
                if isrc:
                    from PIL import Image
                    safe = re.sub(r"[^a-z0-9_.-]", "_", norm(icon))  # "[2#..." names: # would cut the url
                    dst = os.path.join(OUT, "icons", folder, safe + ".png")
                    os.makedirs(os.path.dirname(dst), exist_ok=True)
                    try:
                        im = Image.open(isrc).convert("RGBA")
                        im.thumbnail((96, 96), Image.LANCZOS)
                        im.save(dst, optimize=True)
                        it["icon"] = f"{URL}/icons/{folder}/{safe}.png"
                    except Exception:  # noqa: BLE001
                        pass
            msub = re.search(r"_sub_?([a-z]+)?$", stem)
            if msub:
                it["replaces"] = msub.group(1)
                subs.append((folder, re.sub(r"_sub(_[a-z]+)?$", "", stem), it))
                continue
            items.setdefault(folder, {}).setdefault(slot, []).append(it)

    # companion pieces (*_SUB_<code>): worn with the region item of the same model stem
    for folder, parent, sub in subs:
        for lst in items.get(folder, {}).values():
            for it in lst:
                st = re.sub(r"_!.*$", "", norm(it["model"]))
                if st == parent or st.startswith(parent + "_"):
                    it.setdefault("subs", []).append({k: sub[k] for k in ("model", "glb", "folder", "textures", "replaces")})

    # 4. French names
    i18n = os.path.join(DATA, "i18n")
    with open(os.path.join(i18n, "items_regions.txt"), "w", encoding="utf-8") as f:
        f.write("\n".join(sorted(names)) + "\n")
    frp = os.path.join(i18n, "items_regions.fr.json")
    fr = json.load(open(frp, encoding="utf-8")) if os.path.exists(frp) else {}
    untranslated = 0
    sp = os.path.join(i18n, "region_series.fr.json")
    series_fr = json.load(open(sp, encoding="utf-8")) if os.path.exists(sp) else {}
    slot_of = {id(it): slot for sl in items.values() for slot, lst in sl.items() for it in lst}
    for slots in items.values():
        for lst in slots.values():
            for it in lst:
                t = fr.get(it["name"])
                if not t:  # no record (newest TH database is encrypted): slot, series and region
                    untranslated += 1
                    series = re.sub(r"_?!.*$", "", it["model"]).split("_", 2)[-1].upper()
                    t = series_fr.get(series) or "%s %s" % (SLOT_FR.get(slot_of[id(it)], "Objet"), series)
                it["fr"] = t
    with open(os.path.join(OUT, "variants.json"), "w", encoding="utf-8") as f:
        json.dump({"textures": textures, "items": items}, f, ensure_ascii=False, separators=(",", ":"))
    n = sum(len(v) for s in items.values() for v in s.values())
    print(f"{dropped} JP models with other hide flags and no new colour left out")
    print(f"{n} items, {len(textures)} textures, {len(names)} names ({untranslated} items without French name)")
    for folder in sorted(items):
        print("  %-12s %s" % (folder, {k: len(v) for k, v in sorted(items[folder].items())}))
    if missing_tex:
        print("missing textures:", len(missing_tex), sorted(missing_tex)[:10])


if __name__ == "__main__":
    main()
