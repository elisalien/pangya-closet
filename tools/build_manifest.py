"""Build viewer/manifest.json from the extracted JP data and the converted .glb files.

Sources:
- Character.iff: the 14 characters and their skeleton (<x>_def.bpet).
- Part.iff (JP layout, 568-byte records): item id, name, model (.mpet), part
  type and up to 6 texture overrides (color variants).

Field offsets in a JP Part.iff record (found by inspecting the data):
    0 Active u32 | 4 ID u32 | 8 Name[64] (cp932) | 72 Level u8 | 73 Icon[40]
    192 MPet[40] | 232 PartType u32 | 236 SlotBitmap u32 | 240 u32 | 244 Texture1..6 [40 each]

Item id bits: (id >> 18) & 0xFF = character index (matches Character.iff id & 0xFF).
Default body pieces (face, hands, thighs, ...) have (id & 0xE00) in (0x400, 0x600).
Model names carry hide flags: "f_ts_01_!pv!la" hides the pv and la pieces.

Usage:
    python build_manifest.py <extracted_root> <glb_root> <viewer_dir>
    e.g. python tools/build_manifest.py data/extracted/data data/glb viewer
"""

import json
import os
import re
import struct
import sys
import zipfile

ICONS = {}  # filled in main() from data/icons/index.json

IMG_EXT = (".jpg", ".dds", ".tga", ".png", ".bmp")


def glb_clip_names(anim_dir, anim):
    """Animation names of a character's .anim.glb (its JSON chunk), or None.
    The viewer borrows the clips a character lacks from the others (shared motions)."""
    if not anim:
        return None
    path = os.path.join(anim_dir, os.path.basename(anim))
    try:
        with open(path, "rb") as fh:
            fh.read(12)
            n = struct.unpack("<I", fh.read(4))[0]
            fh.read(4)
            return [a.get("name") for a in json.loads(fh.read(n)).get("animations", [])]
    except (OSError, ValueError, struct.error):
        return None

# UI slot from the model code (second token of the file name)
def slot_for(code, model):
    m = model.lower()
    if code == "ha":
        return "hat" if re.match(r"^[a-z]+_ha_a", m) else "hair"
    if code == "fc":
        return "face_acc" if re.match(r"^[a-z]+_fc_a", m) else "face"
    return {"ts": "top", "pv": "bottom", "hn": "gloves", "ft": "shoes",
            "wi": "back", "tl": "back", "hb": "hair"}.get(code, "accessory")


INTL_NAMES = {
    "male": "Nuri", "female": "Hana", "a_azer": "Azer", "c_cesillia": "Cecilia", "d_max": "Max",
    "e_kooh": "Kooh", "g_arin": "Arin", "h_kaz": "Kaz", "i_lucia": "Lucia", "j_nell": "Nell",
    "k_spika": "Spika", "mm_nuri": "Nuri R", "ff_hana": "Hana R", "cc_cesillia": "Cecilia R",
}

# which base piece a slot replaces (face items are overlays: they hide the face only with a !fc flag)
REPLACES = {"hair": "ha", "top": "ts", "bottom": "pv", "gloves": "hn", "shoes": "ft"}


def stem_of(model):
    """Model name without hide flags and without a trailing variant number: I_HN_07_!AM -> i_hn_07."""
    s = re.sub(r"_!.*$", "", model.lower())
    return s


def cstr(b, enc="latin-1"):
    b = b.split(b"\0")[0]
    try:
        return b.decode(enc)
    except UnicodeDecodeError:
        return b.decode("latin-1")


def records(data):
    count = struct.unpack_from("<H", data, 0)[0]
    size = (len(data) - 8) // count
    return [data[8 + i * size: 8 + (i + 1) * size] for i in range(count)]


def code_of(model):
    parts = model.lower().split("_")
    return parts[1] if len(parts) > 1 else ""


def hides_of(model):
    return [h.lower() for h in re.findall(r"!([a-zA-Z]+)", model)]


def main():
    root, glb_root, viewer_dir = sys.argv[1:4]
    avatar = os.path.join(root, "avatar")
    sys.stdout.reconfigure(encoding="utf-8")

    def rel(p):
        return os.path.relpath(p, viewer_dir).replace("\\", "/")

    # shop icons from tools/build_icons.py: "<folder>/<icon>" -> png url; bare "<icon>" as fallback
    global ICONS
    ICONS = {}
    icon_index = os.path.join(os.path.dirname(os.path.abspath(glb_root)), "icons", "index.json")
    if os.path.exists(icon_index):
        for k, v in json.load(open(icon_index)).items():
            ICONS[k] = v
            ICONS.setdefault(k.split("/", 1)[1], v)

    # model index: lower stem -> (folder, glb path)
    models = {}
    for folder in sorted(os.listdir(avatar)):
        gdir = os.path.join(glb_root, folder)
        if not os.path.isdir(gdir):
            continue
        for f in os.listdir(gdir):
            if f.lower().endswith(".glb"):
                models.setdefault(f[:-4].lower(), (folder, rel(os.path.join(gdir, f))))

    # texture index: lower name (with and without extension) -> [file url, mask url or None]
    textures = {}
    for folder in sorted(os.listdir(avatar)):
        d = os.path.join(avatar, folder)
        if not os.path.isdir(d):
            continue
        files = {f.lower(): f for f in os.listdir(d)}
        for low, f in files.items():
            stem, ext = os.path.splitext(low)
            if ext not in IMG_EXT or stem.endswith("_mask"):
                continue
            mask = files.get(stem + "_mask" + ext)
            entry = [rel(os.path.join(d, f)), rel(os.path.join(d, mask)) if mask else None]
            textures.setdefault(folder + "/" + low, entry)
            textures.setdefault(folder + "/" + stem, entry)
            textures.setdefault(low, entry)
            textures.setdefault(stem, entry)

    z = zipfile.ZipFile(os.path.join(root, "pangya_jp.iff"))
    chars = {}
    for r in records(z.read("Character.iff")):
        cid = struct.unpack_from("<I", r, 4)[0]
        name = cstr(r[8:72], "cp932")
        model = re.findall(rb"[\x21-\x7e]{3,39}", r[192:])
        skel_name = None
        for s in model:
            if s.decode().lower() + "" in models or (s.decode().lower()) in models:
                skel_name = s.decode().lower()
                break
        if not skel_name or skel_name not in models:
            continue
        folder, glb = models[skel_name]
        anim_dir = os.path.join(os.path.dirname(glb_root.rstrip("/\\")), "anim", folder)
        anim = None
        if os.path.isdir(anim_dir):
            anim = next((rel(os.path.join(anim_dir, f)) for f in os.listdir(anim_dir) if f.endswith(".anim.glb")), None)
        label = INTL_NAMES.get(folder, folder)
        chars[cid & 0xFF] = {"name": "%s (%s)" % (label, name), "folder": folder, "skeleton": glb,
                             "animations": anim, "clips": glb_clip_names(anim_dir, anim),
                             "base": {}, "slots": {}}

    skipped = 0
    subs = {}  # char index -> list of companion pieces (id & 0xE00 == 0x200, model *_SUB_<code>)
    for r in records(z.read("Part.iff")):
        if struct.unpack_from("<I", r, 0)[0] == 0:
            continue
        iid = struct.unpack_from("<I", r, 4)[0]
        char = chars.get((iid >> 18) & 0xFF)
        model = cstr(r[192:232])
        if char is None or not model:
            continue
        m = models.get(model.lower())
        if m is None:
            skipped += 1
            continue
        ptype = struct.unpack_from("<I", r, 232)[0]
        texs = [cstr(r[244 + 40 * i: 284 + 40 * i]) for i in range(6)]
        item = {"id": iid, "name": cstr(r[8:72], "cp932") or model, "model": model, "glb": m[1],
                "folder": m[0], "textures": texs if any(texs) else [], "hides": hides_of(model)}
        icon = cstr(r[73:113]).lower()
        if icon:
            url = ICONS.get(f"{m[0].lower()}/{icon}") or ICONS.get(f"z_common/{icon}") or ICONS.get(icon)
            if url:
                item["icon"] = url
        code = code_of(model)
        kind = iid & 0xE00
        if kind in (0x400, 0x600):
            char["base"].setdefault(code, item)  # default body piece; first one per code wins
            continue
        if kind == 0x200 or "_sub" in model.lower():
            msub = re.search(r"_sub_?([a-z]+)?$", model.lower())
            item["replaces"] = msub.group(1) if msub and msub.group(1) else None
            item["parent"] = re.sub(r"_sub(_[a-z]+)?$", "", model.lower())
            subs.setdefault((iid >> 18) & 0xFF, []).append(item)
            continue
        item["replaces"] = REPLACES.get(slot_for(code, model))
        char["slots"].setdefault(slot_for(code, model), []).append(item)

    # attach companion pieces to the items they belong to (same model stem)
    for idx, lst in subs.items():
        char = chars[idx]
        uniq = {}
        for s in lst:
            uniq.setdefault(s["model"].lower(), s)
        for items in char["slots"].values():
            for it in items:
                st = stem_of(it["model"])
                found = [s for s in uniq.values() if s["parent"] == st or st.startswith(s["parent"] + "_")]
                if found:
                    it["subs"] = [{k: s[k] for k in ("model", "glb", "folder", "textures", "replaces")} for s in found]

    # French names (data/i18n/items_*.fr.json, keyed by the name without the "(character)" suffix),
    # motion labels and iris masks, when they exist
    data_root = os.path.dirname(os.path.abspath(glb_root))
    i18n = os.path.join(data_root, "i18n")
    fr = {}
    for fn in sorted(os.listdir(i18n)) if os.path.isdir(i18n) else []:
        if fn.startswith("items_") and fn.endswith(".fr.json"):
            fr.update(json.load(open(os.path.join(i18n, fn), encoding="utf-8")))
    strip = lambda n: re.sub(r"\s*[（(][^()（）]*[)）]\s*$", "", n).strip()
    for c in chars.values():
        for items in c["slots"].values():
            for it in items:
                t = fr.get(strip(it["name"]))
                if t:
                    it["fr"] = t
    out = {"characters": [chars[k] for k in sorted(chars)], "textures": textures}
    mo = os.path.join(i18n, "motions.fr.json")
    if os.path.exists(mo):
        out["motions"] = json.load(open(mo, encoding="utf-8"))
    eyes = os.path.join(data_root, "eyes", "index.json")
    if os.path.exists(eyes):
        out["eyes"] = json.load(open(eyes, encoding="utf-8"))
    with open(os.path.join(viewer_dir, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    for c in out["characters"]:
        print("%-8s %-10s base=%-28s items=%d" % (c["folder"], c["name"], ",".join(sorted(c["base"])),
                                              sum(len(v) for v in c["slots"].values())))
    print("items without model:", skipped, "| textures indexed:", len(textures))


if __name__ == "__main__":
    main()
