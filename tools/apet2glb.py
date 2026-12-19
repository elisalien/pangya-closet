"""Convert PangYa character animations (.apet) to .glb (one glTF animation per motion).

.apet layout (blocks, see pet2glb.py):
- BONE: names + parents only (no matrices).
- ANIM: repeated [bone_id][positions][rotations][scalings][orientation flags (v1.3)]
  keys: time in seconds; position xyz; rotation quaternion xyzw stored inverted; scale xyz.
  Each key is the bone's full local transform (T * R * S), PangYa space.
- MOTI: named motions = frame ranges (30 fps) on the shared timeline.

Mirror to glTF space (X negated): position (-x, y, z); quaternion (x, -y, -z, w).

Output nodes carry bone names only; the viewer binds the clips to the
character skeleton by name. A "rest" pose is not needed: every animated bone has keys.

Usage:
    python apet2glb.py <in.apet> <out.glb>
    python apet2glb.py --all <avatar_dir> <out_dir>
"""

import os
import struct
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from pet2glb import GlbWriter, Reader, dec  # noqa: E402

FPS = 30.0


def read_fixed(r):
    n = r.u32()
    return r.read(n).split(b"\0")[0] if n else b""


def parse_apet(path):
    with open(path, "rb") as fh:
        top = Reader(fh.read())
    version = (1, 0)
    bones, anims, motions = [], [], []
    while True:
        hdr = top.read(8)
        if len(hdr) < 8:
            break
        bid, size = hdr[:4], struct.unpack("<I", hdr[4:])[0]
        r = Reader(top.read(size))
        if bid == b"VERS":
            minor, major = r.u8(), r.u8()
            version = (major, minor)
        elif bid == b"BONE":
            n = r.u8()
            if n == 0:
                n = r.u16()
            for _ in range(n):
                bones.append((dec(r.cstr()), r.bone_id()))
        elif bid == b"ANIM":
            while True:
                b = r.bone_id()
                if b == -1:
                    break
                pos = [r.f(4) for _ in range(r.u32())]
                rot = [r.f(5) for _ in range(r.u32())]
                sca = [r.f(4) for _ in range(r.u32())]
                if version >= (1, 3):
                    for _ in range(r.u32()):
                        r.f(2)
                anims.append((b, pos, rot, sca))
        elif bid == b"MOTI":
            for _ in range(r.u32()):
                name = dec(read_fixed(r))
                start, end = r.u32(), r.u32()
                nxt = dec(read_fixed(r))
                read_fixed(r)
                r.f(1)
                read_fixed(r)
                motions.append((name, start, end, nxt))
    return bones, anims, motions


def slice_keys(keys, t0, t1):
    """Keys inside [t0, t1], plus boundary keys so the clip starts/ends on the right pose."""
    times = np.array([k[0] for k in keys])
    i0 = max(0, np.searchsorted(times, t0 - 1e-4, "left") - 0)
    i1 = np.searchsorted(times, t1 + 1e-4, "right")
    sel = keys[i0:i1]
    if not sel:
        # hold the last key before the range
        j = max(0, np.searchsorted(times, t0, "right") - 1)
        sel = [keys[j]]
    return sel


def convert(path, out_path):
    bones, anims, motions = parse_apet(path)
    w = GlbWriter()
    g = w.gltf
    for name, parent in bones:
        g["nodes"].append({"name": name})
    for i, (name, parent) in enumerate(bones):
        if 0 <= parent < len(bones):
            g["nodes"][parent].setdefault("children", []).append(i)
    g["scenes"][0]["nodes"] = [i for i, (_, p) in enumerate(bones) if not (0 <= p < len(bones))]

    if not motions:
        last = max((k[0] for _, p, r, s in anims for k in p + r + s), default=0)
        motions = [("all", 0, int(round(last * FPS)), "")]

    g["animations"] = []
    for name, start, end, nxt in motions:
        t0, t1 = start / FPS, end / FPS
        samplers, channels = [], []

        def add(node, path_, keys, conv, ncomp, atype):
            sel = slice_keys(keys, t0, t1)
            times = np.array([max(0.0, k[0] - t0) for k in sel], np.float32)
            vals = np.array([conv(k[1:]) for k in sel], np.float32).reshape(len(sel), ncomp)
            # glTF requires strictly increasing times
            times, idx = np.unique(times, return_index=True)
            vals = vals[idx]
            ti = w.add_accessor(times.reshape(-1, 1), 5126, "SCALAR", minmax=True)
            vi = w.add_accessor(vals, 5126, atype)
            samplers.append({"input": ti, "output": vi, "interpolation": "LINEAR"})
            channels.append({"sampler": len(samplers) - 1, "target": {"node": node, "path": path_}})

        for b, pos, rot, sca in anims:
            if not (0 <= b < len(bones)):
                continue
            if pos:
                add(b, "translation", pos, lambda v: (-v[0], v[1], v[2]), 3, "VEC3")
            if rot:
                # stored inverted: conjugate, then mirror X -> (x, -y, -z, w) ; combined: (-x, y, z, w)
                add(b, "rotation", rot, lambda v: (-v[0], v[1], v[2], v[3]), 4, "VEC4")
            if sca:
                add(b, "scale", sca, lambda v: (v[0], v[1], v[2]), 3, "VEC3")
        if channels:
            g["animations"].append({"name": name, "samplers": samplers, "channels": channels,
                                    "extras": {"next": nxt, "frames": [start, end]}})
    w.write(out_path)
    return len(g["animations"])


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    if sys.argv[1] == "--all":
        src, dst = sys.argv[2], sys.argv[3]
        for folder in sorted(os.listdir(src)):
            d = os.path.join(src, folder)
            if not os.path.isdir(d):
                continue
            for f in os.listdir(d):
                if f.lower().endswith(".apet"):
                    out = os.path.join(dst, folder, f[:-5] + ".anim.glb")
                    n = convert(os.path.join(d, f), out)
                    print("%s/%s: %d motions, %.1f MB" % (folder, f, n, os.path.getsize(out) / 1e6))
    else:
        print(convert(sys.argv[1], sys.argv[2]), "motions")


if __name__ == "__main__":
    main()
