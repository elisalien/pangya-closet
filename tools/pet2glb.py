"""Convert PangYa .pet / .mpet / .bpet models to glTF binary (.glb).

Own implementation of the format, written from the documentation in
retreev/Documentation and the structures in refs/acrisio_mpet/pet.py.

Format notes:
- File = sequence of blocks: 4-byte id, u32 size, payload (VERS, TEXT, BONE, MESH, ...).
- BONE: local 4x3 matrices (column-major), relative to the parent bone.
- MESH: each vertex is stored in the space of its first weighted bone.
  Bind-pose position = G[bone0] * v, where G is the model-space bone matrix.
- PangYa space is Y-up and mirrored on X compared to glTF: X is negated
  (positions and matrices) and the triangle winding is flipped.

Output:
- .bpet -> skeleton only (joint nodes).
- .pet / .mpet -> joint nodes + one skinned mesh, one primitive per texture.
  Textures are NOT embedded: each material carries extras.texture (the file
  name in the model's folder) so the viewer can load it and swap color variants.

Usage:
    python pet2glb.py <in_dir> <out_dir> [--match REGEX]
"""

import argparse
import io
import json
import os
import re
import struct
import sys

import numpy as np

S = np.diag([-1.0, 1.0, 1.0, 1.0])  # X mirror


class Reader(io.BytesIO):
    def u8(self):
        return self.read(1)[0]

    def i8(self):
        return struct.unpack("<b", self.read(1))[0]

    def u16(self):
        return struct.unpack("<H", self.read(2))[0]

    def u32(self):
        return struct.unpack("<I", self.read(4))[0]

    def f(self, n):
        return struct.unpack("<%df" % n, self.read(4 * n))

    def cstr(self):
        b = bytearray()
        while True:
            c = self.read(1)
            if not c or c == b"\0":
                return bytes(b)
            b += c

    def bone_id(self):
        b = self.u8()
        if b == 0xFF:
            return -1
        if b == 0xFE:
            v = struct.unpack("<h", self.read(2))[0]
            return -1 if v == -1 else v
        return b


def dec(b):
    for enc in ("cp949", "cp932", "latin-1"):
        try:
            return b.decode(enc)
        except UnicodeDecodeError:
            pass


def parse(path):
    ext = os.path.splitext(path)[1].lower()
    is_mpet = ext == ".mpet"
    with open(path, "rb") as fh:
        data = fh.read()
    top = Reader(data)
    version = (1, 0)
    model = {"textures": [], "bones": [], "mesh": None}
    while True:
        hdr = top.read(8)
        if len(hdr) < 8:
            break
        bid, size = hdr[:4], struct.unpack("<I", hdr[4:])[0]
        r = Reader(top.read(size))
        if bid == b"VERS":
            minor, major = r.u8(), r.u8()
            version = (major, minor)
        elif bid == b"TEXT":
            for _ in range(r.u32()):
                fn = dec(r.read(32).split(b"\0")[0])
                r.read(12)  # flag, group, pad, diffuse, handle
                model["textures"].append(fn)
        elif bid == b"BONE":
            n = r.u8()
            if n == 0:
                n = r.u16()
            for _ in range(n):
                name = dec(r.cstr())
                parent = r.bone_id()
                m = r.f(12)
                if version >= (1, 3):
                    r.f(1)
                model["bones"].append((name, parent, m))
        elif bid == b"MESH":
            model["mesh"] = parse_mesh(r, is_mpet, version)
    return model


def parse_mesh(r, is_mpet, version):
    if is_mpet:
        for _ in range(r.u8()):
            r.read(20)
    nv = r.u32()
    pos = np.zeros((nv, 3))
    weights = []
    for i in range(nv):
        pos[i] = r.f(3)
        if is_mpet:
            r.f(1)
        ws, total = [], 0
        while total < 0xFF:
            w = r.u8()
            b = r.bone_id()
            total += w
            ws.append((b, w / 255.0))
        if len(ws) < 2:
            r.read(2)
        weights.append(ws)
    npoly = r.u32()
    corners = []  # (vertex index, u, v)
    for _ in range(npoly):
        for _ in range(3):
            idx = r.u32()
            r.f(3)  # stored normal, recomputed later
            n_uv = r.u8() if version >= (1, 2) else 1
            uvs = [r.f(2) for _ in range(n_uv)]
            u, v = uvs[0] if uvs else (0.0, 0.0)
            corners.append((idx, u, v))
    texmap = [r.i8() for _ in range(npoly)]
    return {"pos": pos, "weights": weights, "corners": corners, "texmap": texmap}


def local_matrix(m):
    return np.array([
        [m[0], m[3], m[6], m[9]],
        [m[1], m[4], m[7], m[10]],
        [m[2], m[5], m[8], m[11]],
        [0, 0, 0, 1.0],
    ])


def global_matrices(bones):
    g = []
    for name, parent, m in bones:
        loc = local_matrix(m)
        g.append(g[parent] @ loc if 0 <= parent < len(g) else loc)
    return g


class GlbWriter:
    def __init__(self):
        self.gltf = {"asset": {"version": "2.0", "generator": "pangya-creator pet2glb"},
                     "scenes": [{"nodes": []}], "scene": 0, "nodes": [],
                     "buffers": [], "bufferViews": [], "accessors": []}
        self.bin = bytearray()

    def add_accessor(self, arr, ctype, atype, target=None, minmax=False):
        arr = np.ascontiguousarray(arr)
        while len(self.bin) % 4:
            self.bin.append(0)
        view = {"buffer": 0, "byteOffset": len(self.bin), "byteLength": arr.nbytes}
        if target:
            view["target"] = target
        self.bin += arr.tobytes()
        self.gltf["bufferViews"].append(view)
        acc = {"bufferView": len(self.gltf["bufferViews"]) - 1, "componentType": ctype,
               "count": int(arr.shape[0]), "type": atype}
        if minmax:
            acc["min"] = arr.min(axis=0).tolist()
            acc["max"] = arr.max(axis=0).tolist()
        self.gltf["accessors"].append(acc)
        return len(self.gltf["accessors"]) - 1

    def write(self, path):
        while len(self.bin) % 4:
            self.bin.append(0)
        self.gltf["buffers"] = [{"byteLength": len(self.bin)}]
        js = json.dumps(self.gltf, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        js += b" " * (-len(js) % 4)
        total = 12 + 8 + len(js) + 8 + len(self.bin)
        os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
        with open(path, "wb") as f:
            f.write(struct.pack("<III", 0x46546C67, 2, total))
            f.write(struct.pack("<II", len(js), 0x4E4F534A) + js)
            f.write(struct.pack("<II", len(self.bin), 0x004E4942) + self.bin)


def smooth_normals(pos, tris):
    """Area-weighted normals, shared by all vertices at the same position (hides UV seams)."""
    key = np.round(pos, 4)
    _, group = np.unique(key, axis=0, return_inverse=True)
    group = group.reshape(-1)
    a, b, c = pos[tris[:, 0]], pos[tris[:, 1]], pos[tris[:, 2]]
    fn = np.cross(b - a, c - a)
    acc = np.zeros((group.max() + 1, 3))
    for k in range(3):
        np.add.at(acc, group[tris[:, k]], fn)
    n = acc[group]
    ln = np.linalg.norm(n, axis=1, keepdims=True)
    ln[ln == 0] = 1
    return (n / ln).astype(np.float32)


def convert(path, out_path):
    model = parse(path)
    bones = model["bones"]
    G = [S @ g @ S for g in global_matrices(bones)]
    w = GlbWriter()
    g = w.gltf

    # joint nodes
    joint_nodes = []
    for i, (name, parent, m) in enumerate(bones):
        loc = S @ local_matrix(m) @ S
        g["nodes"].append({"name": name, "matrix": loc.T.reshape(-1).tolist()})
        joint_nodes.append(len(g["nodes"]) - 1)
    roots = []
    for i, (name, parent, m) in enumerate(bones):
        if 0 <= parent < len(bones):
            g["nodes"][joint_nodes[parent]].setdefault("children", []).append(joint_nodes[i])
        else:
            roots.append(joint_nodes[i])

    mesh = model["mesh"]
    if mesh is None or not len(mesh["corners"]) or not bones:
        g["scenes"][0]["nodes"] = roots
        w.write(out_path)
        return {"bones": len(bones), "tris": 0}

    # bind-pose positions in model space
    pos = mesh["pos"]
    bind = np.zeros_like(pos)
    for i, ws in enumerate(mesh["weights"]):
        b0 = ws[0][0] if ws and 0 <= ws[0][0] < len(G) else -1
        p = np.array([-pos[i, 0], pos[i, 1], pos[i, 2], 1.0])
        bind[i] = (G[b0] @ p)[:3] if b0 >= 0 else p[:3]

    # joints / weights (top 4, normalized)
    nv = len(pos)
    joints = np.zeros((nv, 4), np.uint16)
    wts = np.zeros((nv, 4), np.float32)
    for i, ws in enumerate(mesh["weights"]):
        acc = {}
        for b, x in ws:
            if 0 <= b < len(bones) and x > 0:
                acc[b] = acc.get(b, 0) + x
        top = sorted(acc.items(), key=lambda t: -t[1])[:4] or [(0, 1.0)]
        s = sum(x for _, x in top)
        for k, (b, x) in enumerate(top):
            joints[i, k], wts[i, k] = b, x / s

    # unweld per corner (UVs live on polygon corners)
    corners = mesh["corners"]
    vidx = np.array([c[0] for c in corners], np.int64)
    vidx = np.clip(vidx, 0, nv - 1)
    uv = np.array([[c[1], c[2]] for c in corners], np.float32)
    P = bind[vidx].astype(np.float32)
    tris_all = np.arange(len(corners)).reshape(-1, 3)[:, ::-1]  # flip winding (mirror)
    N = smooth_normals(P.astype(np.float64), tris_all)

    attrs = {
        "POSITION": w.add_accessor(P, 5126, "VEC3", 34962, minmax=True),
        "NORMAL": w.add_accessor(N, 5126, "VEC3", 34962),
        "TEXCOORD_0": w.add_accessor(uv, 5126, "VEC2", 34962),
        "JOINTS_0": w.add_accessor(joints[vidx], 5123, "VEC4", 34962),
        "WEIGHTS_0": w.add_accessor(wts[vidx], 5126, "VEC4", 34962),
    }

    texmap = np.array(mesh["texmap"])
    g["materials"] = []
    prims = []
    for t in sorted(set(texmap.tolist())):
        sel = tris_all[texmap == t].astype(np.uint32).reshape(-1)
        tex = model["textures"][t] if 0 <= t < len(model["textures"]) else None
        g["materials"].append({
            "name": tex or "none",
            "pbrMetallicRoughness": {"metallicFactor": 0.0, "roughnessFactor": 0.9},
            "doubleSided": True,
            "extras": {"texture": tex, "slot": int(t)},
        })
        prims.append({"attributes": attrs, "indices": w.add_accessor(sel, 5125, "SCALAR", 34963),
                      "material": len(g["materials"]) - 1})

    ibm = np.array([np.linalg.inv(m).T.reshape(-1) for m in G], np.float32)
    g["skins"] = [{"joints": joint_nodes, "inverseBindMatrices": w.add_accessor(ibm, 5126, "MAT4")}]
    g["meshes"] = [{"name": os.path.basename(path), "primitives": prims}]
    g["nodes"].append({"name": os.path.splitext(os.path.basename(path))[0], "mesh": 0, "skin": 0})
    g["scenes"][0]["nodes"] = roots + [len(g["nodes"]) - 1]
    w.write(out_path)
    return {"bones": len(bones), "tris": len(corners) // 3}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("in_dir")
    ap.add_argument("out_dir")
    ap.add_argument("--match", default=None)
    ap.add_argument("--force", action="store_true")
    args = ap.parse_args()
    sys.stdout.reconfigure(encoding="utf-8")
    rx = re.compile(args.match, re.I) if args.match else None

    todo = []
    for root, _, files in os.walk(args.in_dir):
        for f in files:
            if f.lower().endswith((".pet", ".mpet", ".bpet")):
                rel = os.path.relpath(os.path.join(root, f), args.in_dir).replace("\\", "/")
                if not rx or rx.search(rel):
                    todo.append(rel)
    ok, failed = 0, []
    for i, rel in enumerate(sorted(todo)):
        out = os.path.join(args.out_dir, os.path.splitext(rel)[0] + ".glb")
        if os.path.exists(out) and not args.force:
            ok += 1
            continue
        try:
            convert(os.path.join(args.in_dir, rel), out)
            ok += 1
        except Exception as e:
            failed.append("%s\t%r" % (rel, e))
        if i % 250 == 0:
            print("  %d / %d" % (i, len(todo)), file=sys.stderr, flush=True)
    os.makedirs(args.out_dir, exist_ok=True)
    with open(os.path.join(args.out_dir, "_failed.txt"), "w", encoding="utf-8") as f:
        f.write("\n".join(failed))
    print("converted %d, failed %d" % (ok, len(failed)))


if __name__ == "__main__":
    main()
