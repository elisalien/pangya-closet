"""Extract files from classic PangYa PC .pak archives.

Python port of the pak reader in pangbox/pangfiles (refs/pangfiles/pak).
Paks are processed in sorted name order, so later paks override earlier
ones, the same way the game client loads them.

Usage:
    python pak_extract.py <client_dir> <out_dir> [--region jp] [--match REGEX] [--list]
"""

import argparse
import glob
import os
import re
import struct
import sys

KEYS = {
    "us": (0x03F607A9, 0x036F5A3E, 0x011002B4, 0x04AB00EA),
    "jp": (0x020A5FD4, 0x01EEBDFF, 0x02B3C6A0, 0x04F6A3E1),
    "th": (0x050AD33B, 0x00BAFF09, 0x0452FFDA, 0x02CB4422),
    "eu": (0x01E986D8, 0x05818479, 0x03D2B0BB, 0x02C9B030),
    "id": (0x01640DB7, 0x01455A9B, 0x027F1AB7, 0x05918B54),
    "kr": (0x0485B576, 0x05148E02, 0x05141D96, 0x028FA9D6),
}

TRAILER_LEN = 9
FILE_BASIC, FILE_LZ, FILE_DIR, FILE_LZ2 = 0x00, 0x01, 0x02, 0x03
ENTRY_XOR, ENTRY_XTEA, ENTRY_BASIC = 0x10, 0x20, 0x80
VALUE_PAD = (0xFF21, 0x834F, 0x675F, 0x0034, 0xF237, 0x815F, 0x4765, 0x0233)
M32 = 0xFFFFFFFF


def xtea_decrypt_block(key, data):
    v0, v1 = struct.unpack("<II", data)
    delta = 0x61C88647
    s = 0xE3779B90
    for _ in range(16):
        v1 = (v1 - ((((v0 << 4) ^ (v0 >> 5)) + v0) ^ (s + key[(s >> 11) & 3]))) & M32
        s = (s + delta) & M32
        v0 = (v0 - ((((v1 << 4) ^ (v1 >> 5)) + v1) ^ (s + key[s & 3]))) & M32
    return struct.pack("<II", v0, v1)


def xtea_decrypt(key, data):
    return b"".join(xtea_decrypt_block(key, data[i:i + 8]) for i in range(0, len(data), 8))


def decompress(ftype, packed):
    if ftype == FILE_BASIC:
        return bytes(packed)
    out = bytearray()
    counter = seq = realseq = 0
    j, n = 0, len(packed)
    lz2 = ftype == FILE_LZ2
    while j < n:
        if counter == 0:
            seq = realseq = packed[j]
            j += 1
            if lz2:
                seq ^= 0xC8
        else:
            seq >>= 1
        if seq & 1:
            value = packed[j] | (packed[j + 1] << 8)
            j += 2
            if lz2:
                value ^= VALUE_PAD[(realseq >> 3) & 7]
            off = value & 0xFFF
            size = (value >> 12) + 2
            # Same as Go's copy() after growing the buffer by `size` zero bytes:
            # memmove semantics, so an overlapping source reads the zeros.
            start = len(out) - off
            out.extend(b"\0" * size)
            out[-size:] = bytes(out[start:start + size])
        else:
            out.append(packed[j])
            j += 1
        counter = (counter + 1) & 7
    return bytes(out)


def table_matches(data, list_off, count, implicit):
    end = len(data) - TRAILER_LEN
    off = list_off
    for _ in range(count):
        if off > end - 14:
            return False
        path_len, etype = data[off], data[off + 1] & 0xF0
        if etype == 0:
            etype = implicit
        if etype == ENTRY_XTEA:
            if path_len == 0 or path_len % 8:
                return False
        elif etype in (ENTRY_XOR, ENTRY_BASIC):
            path_len += 1
        else:
            return False
        off += 14 + path_len
    return off == end


def read_table(data, key):
    list_off, count, sig = struct.unpack("<IIB", data[-TRAILER_LEN:])
    if sig != 0x12:
        raise ValueError("bad signature 0x%02x (not a classic pak)" % sig)
    implicit = ENTRY_XOR
    if table_matches(data, list_off, count, ENTRY_XTEA) and not table_matches(data, list_off, count, ENTRY_XOR):
        implicit = ENTRY_XTEA
    off = list_off
    for _ in range(count):
        hdr = bytearray(data[off:off + 14])
        off += 14
        if hdr[1] & 0xF0 == 0:
            hdr[1] |= implicit
        etype = hdr[1] & 0xF0
        if etype == ENTRY_XTEA:
            dec = xtea_decrypt(key, bytes(hdr[2:6] + hdr[10:14]))
            hdr[2:6], hdr[10:14] = dec[0:4], dec[4:8]
        path_len, ftype, foff, packed, real = struct.unpack("<BBIII", bytes(hdr))
        if etype == ENTRY_XOR:
            raw = bytes(b ^ 0x71 for b in data[off:off + path_len])
            off += path_len + 1
            real ^= 0x71
        elif etype == ENTRY_XTEA:
            raw = xtea_decrypt(key, data[off:off + path_len])
            off += path_len
            z = raw.find(b"\0")
            raw = raw[:z] if z >= 0 else raw.rstrip(b"\xCD")
        else:
            raw = data[off:off + path_len]
            off += path_len + 1
        path = raw.decode("euc-kr", errors="replace").replace("\\", "/")
        yield path, ftype & 0x0F, foff, packed, real


def detect_region(data):
    for region, key in KEYS.items():
        try:
            names = [p for p, *_ in zip(read_table(data, key), range(20))]
        except Exception:
            continue
        if names and all(n[0].isprintable() and n[0].isascii() for n in names):
            return region
    return "jp"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("client_dir")
    ap.add_argument("out_dir")
    ap.add_argument("--region", default=None, choices=sorted(KEYS))
    ap.add_argument("--match", default=None, help="regex on the file path, case-insensitive")
    ap.add_argument("--list", action="store_true", help="only list paths")
    args = ap.parse_args()
    sys.stdout.reconfigure(encoding="utf-8")

    paks = sorted(glob.glob(os.path.join(args.client_dir, "projectg*.pak")), key=str.lower)
    if not paks:
        sys.exit("no projectg*.pak in " + args.client_dir)
    rx = re.compile(args.match, re.I) if args.match else None

    # last pak wins, like the client
    index = {}
    for pak in paks:
        with open(pak, "rb") as f:
            data = f.read()
        region = args.region or detect_region(data)
        n = 0
        for path, ftype, foff, packed, real in read_table(data, KEYS[region]):
            if ftype == FILE_DIR:
                continue
            index[path.lower()] = (pak, path, ftype, foff, packed, real)
            n += 1
        print("%s: %d files (region %s)" % (os.path.basename(pak), n, region), file=sys.stderr)

    selected = [v for k, v in sorted(index.items()) if not rx or rx.search(k)]
    if args.list:
        for pak, path, ftype, foff, packed, real in selected:
            print("%s\t%d\t%s" % (path, real, os.path.basename(pak)))
        return

    by_pak = {}
    for item in selected:
        by_pak.setdefault(item[0], []).append(item)
    done = 0
    for pak, items in by_pak.items():
        with open(pak, "rb") as f:
            data = f.read()
        for _, path, ftype, foff, packed, real in items:
            blob = decompress(ftype, data[foff:foff + packed])
            dst = os.path.join(args.out_dir, *path.split("/"))
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            with open(dst, "wb") as o:
                o.write(blob)
            done += 1
            if done % 500 == 0:
                print("  %d / %d" % (done, len(selected)), file=sys.stderr)
    print("extracted %d files to %s" % (done, args.out_dir), file=sys.stderr)


if __name__ == "__main__":
    main()
