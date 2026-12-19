"""Batch-convert PangYa .pet/.mpet models to .glb with Blender (headless).

Uses the Acrisio-Filho io_scene_mpet importer from refs/acrisio_mpet,
loaded for this run only (Blender preferences are not changed).

Usage:
    blender -b --factory-startup -P blender_pet2glb.py -- <in_dir> <out_dir> [--match REGEX] [--anim]
"""

import argparse
import importlib
import os
import re
import sys
import traceback

import bpy

HERE = os.path.dirname(os.path.abspath(__file__))
REFS = os.path.join(HERE, "..", "refs")


def load_addon():
    sys.path.insert(0, os.path.abspath(REFS))
    mod = importlib.import_module("acrisio_mpet")
    try:
        mod.register()
    except Exception:
        traceback.print_exc()
    return mod


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def convert(path, out_path, anim):
    reset_scene()
    bpy.ops.import_.pangya_pet(
        filepath=path,
        files=[{"name": os.path.basename(path)}],
        directory=os.path.dirname(path) + os.sep,
        anim_enable=anim,
        collisionBox_enable=False,
        specular_material_filter_enable=True,
    )
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        export_skins=True,
        export_animations=anim,
        export_yup=True,
        export_apply=False,
    )


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    ap = argparse.ArgumentParser()
    ap.add_argument("in_dir")
    ap.add_argument("out_dir")
    ap.add_argument("--match", default=None)
    ap.add_argument("--anim", action="store_true")
    args = ap.parse_args(argv)

    load_addon()
    rx = re.compile(args.match, re.I) if args.match else None
    todo = []
    for root, _, files in os.walk(args.in_dir):
        for f in files:
            if f.lower().endswith((".pet", ".mpet")):
                p = os.path.join(root, f)
                rel = os.path.relpath(p, args.in_dir)
                if not rx or rx.search(rel.replace("\\", "/")):
                    todo.append((p, rel))

    ok, failed = 0, []
    for i, (p, rel) in enumerate(sorted(todo)):
        out = os.path.join(args.out_dir, os.path.splitext(rel)[0] + ".glb")
        if os.path.exists(out):
            ok += 1
            continue
        try:
            convert(p, out, args.anim)
            ok += 1
        except Exception as e:
            failed.append((rel, repr(e)))
        if i % 25 == 0:
            print("[pet2glb] %d / %d" % (i, len(todo)), flush=True)

    print("[pet2glb] done: %d ok, %d failed" % (ok, len(failed)), flush=True)
    with open(os.path.join(args.out_dir, "_failed.txt"), "w", encoding="utf-8") as f:
        for rel, err in failed:
            f.write("%s\t%s\n" % (rel, err))


if __name__ == "__main__":
    main()
