// Zip directory reader and classic PangYa .pak reader (port of tools/pak_extract.py).
// A "reader" is { size, read(offset, length) -> Uint8Array } (synchronous).
(function (PG) {
  'use strict';
  const u16 = (b, o) => b[o] | (b[o + 1] << 8);
  const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
  const u64 = (b, o) => u32(b, o) + u32(b, o + 4) * 4294967296;
  const latin1 = (b) => { let s = ''; for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return s; };
  PG.u16 = u16; PG.u32 = u32; PG.latin1 = latin1;

  // ---------- zip ----------
  function zipEntries(reader) {
    const tailLen = Math.min(reader.size, 65557 + 20);
    const tail = reader.read(reader.size - tailLen, tailLen);
    let e = -1;
    for (let i = tail.length - 22; i >= 0; i--) if (u32(tail, i) === 0x06054b50) { e = i; break; }
    if (e < 0) throw new Error("ce fichier n'est pas un zip");
    let count = u16(tail, e + 10), cdSize = u32(tail, e + 12), cdOff = u32(tail, e + 16);
    if (e >= 20 && u32(tail, e - 20) === 0x07064b50) {
      const z = reader.read(u64(tail, e - 12), 56);
      if (u32(z, 0) === 0x06064b50) { count = u64(z, 32); cdSize = u64(z, 40); cdOff = u64(z, 48); }
    }
    const cd = reader.read(cdOff, cdSize);
    const out = [];
    for (let p = 0, i = 0; i < count && u32(cd, p) === 0x02014b50; i++) {
      const flags = u16(cd, p + 8), method = u16(cd, p + 10);
      let csize = u32(cd, p + 20), usize = u32(cd, p + 24);
      const nlen = u16(cd, p + 28), xlen = u16(cd, p + 30), clen = u16(cd, p + 32);
      let lho = u32(cd, p + 42);
      const nameBytes = cd.subarray(p + 46, p + 46 + nlen);
      const name = flags & 0x800 ? new TextDecoder().decode(nameBytes) : latin1(nameBytes);
      for (let x = p + 46 + nlen, xe = x + xlen; x + 4 <= xe;) {
        const id = u16(cd, x), sz = u16(cd, x + 2);
        if (id === 1) {
          let q = x + 4;
          if (usize === 0xFFFFFFFF) { usize = u64(cd, q); q += 8; }
          if (csize === 0xFFFFFFFF) { csize = u64(cd, q); q += 8; }
          if (lho === 0xFFFFFFFF) { lho = u64(cd, q); q += 8; }
        }
        x += 4 + sz;
      }
      out.push({ name, method, csize, usize, lho });
      p += 46 + nlen + xlen + clen;
    }
    return out;
  }

  function zipDataOffset(reader, entry) {
    const h = reader.read(entry.lho, 30);
    if (u32(h, 0) !== 0x04034b50) throw new Error('zip: en-tête local invalide pour ' + entry.name);
    return entry.lho + 30 + u16(h, 26) + u16(h, 28);
  }

  // Streams one entry to sink(chunk). Methods: 0 stored, 8 deflate, 9 deflate64.
  function zipExtract(reader, entry, sink, onRead) {
    let pos = zipDataOffset(reader, entry);
    const end = pos + entry.csize;
    const source = {
      read(n) {
        const len = Math.min(n, end - pos);
        if (len <= 0) return new Uint8Array(0);
        const b = reader.read(pos, len); pos += len;
        if (onRead) onRead(pos - (end - entry.csize), entry.csize);
        return b;
      },
    };
    if (entry.method === 0) { for (let b; (b = source.read(1 << 22)).length;) sink(b); return entry.csize; }
    if (entry.method !== 8 && entry.method !== 9) throw new Error('zip: méthode de compression ' + entry.method + ' non gérée');
    return PG.inflate(source, sink, entry.method === 9);
  }

  function zipReadAll(reader, entry) {
    const buf = new Uint8Array(entry.usize);
    let n = 0;
    zipExtract(reader, entry, (c) => { buf.set(c, n); n += c.length; });
    return buf;
  }

  // ---------- pak ----------
  const KEYS = {
    us: [0x03F607A9, 0x036F5A3E, 0x011002B4, 0x04AB00EA],
    jp: [0x020A5FD4, 0x01EEBDFF, 0x02B3C6A0, 0x04F6A3E1],
    th: [0x050AD33B, 0x00BAFF09, 0x0452FFDA, 0x02CB4422],
    eu: [0x01E986D8, 0x05818479, 0x03D2B0BB, 0x02C9B030],
    id: [0x01640DB7, 0x01455A9B, 0x027F1AB7, 0x05918B54],
    kr: [0x0485B576, 0x05148E02, 0x05141D96, 0x028FA9D6],
  };
  const TRAILER = 9;
  const FILE_DIR = 0x02, FILE_LZ2 = 0x03, FILE_BASIC = 0x00;
  const E_XOR = 0x10, E_XTEA = 0x20, E_BASIC = 0x80;
  const PAD = [0xFF21, 0x834F, 0x675F, 0x0034, 0xF237, 0x815F, 0x4765, 0x0233];

  function xtea(key, b) { // decrypts in place, 8-byte blocks
    for (let i = 0; i + 8 <= b.length; i += 8) {
      let v0 = u32(b, i), v1 = u32(b, i + 4);
      let s = 0xE3779B90;
      for (let r = 0; r < 16; r++) {
        v1 = (v1 - ((((v0 << 4) ^ (v0 >>> 5)) + v0) ^ (s + key[(s >>> 11) & 3]))) >>> 0;
        s = (s + 0x61C88647) >>> 0;
        v0 = (v0 - ((((v1 << 4) ^ (v1 >>> 5)) + v1) ^ (s + key[s & 3]))) >>> 0;
      }
      b[i] = v0; b[i + 1] = v0 >>> 8; b[i + 2] = v0 >>> 16; b[i + 3] = v0 >>> 24;
      b[i + 4] = v1; b[i + 5] = v1 >>> 8; b[i + 6] = v1 >>> 16; b[i + 7] = v1 >>> 24;
    }
    return b;
  }

  function tableMatches(t, count, implicit) {
    const end = t.length;
    let off = 0;
    for (let i = 0; i < count; i++) {
      if (off > end - 14) return false;
      let plen = t[off]; let et = t[off + 1] & 0xF0;
      if (et === 0) et = implicit;
      if (et === E_XTEA) { if (plen === 0 || plen % 8) return false; }
      else if (et === E_XOR || et === E_BASIC) plen += 1;
      else return false;
      off += 14 + plen;
    }
    return off === end;
  }

  const eucKr = new TextDecoder('euc-kr');

  function readTable(t, count, key, implicit, limit) {
    const out = [];
    let off = 0;
    for (let i = 0; i < count && i < limit; i++) {
      const hdr = t.slice(off, off + 14);
      off += 14;
      if ((hdr[1] & 0xF0) === 0) hdr[1] |= implicit;
      const et = hdr[1] & 0xF0;
      if (et === E_XTEA) {
        const d = xtea(key, Uint8Array.of(hdr[2], hdr[3], hdr[4], hdr[5], hdr[10], hdr[11], hdr[12], hdr[13]));
        hdr.set(d.subarray(0, 4), 2); hdr.set(d.subarray(4, 8), 10);
      }
      const plen = hdr[0], ftype = hdr[1] & 0x0F, foff = u32(hdr, 2), packed = u32(hdr, 6);
      let real = u32(hdr, 10);
      let raw;
      if (et === E_XOR) {
        raw = t.slice(off, off + plen).map((b) => b ^ 0x71);
        off += plen + 1;
        real = (real ^ 0x71) >>> 0;
      } else if (et === E_XTEA) {
        raw = xtea(key, t.slice(off, off + plen));
        off += plen;
        const z = raw.indexOf(0);
        if (z >= 0) raw = raw.subarray(0, z);
        else { let e = raw.length; while (e && raw[e - 1] === 0xCD) e--; raw = raw.subarray(0, e); }
      } else {
        raw = t.subarray(off, off + plen);
        off += plen + 1;
      }
      out.push({ path: eucKr.decode(raw).replace(/\\/g, '/'), ftype, foff, packed, real });
    }
    return out;
  }

  // -> [{path, ftype, foff, packed, real}] (directories skipped)
  function pakList(reader, region) {
    const tr = reader.read(reader.size - TRAILER, TRAILER);
    const listOff = u32(tr, 0), count = u32(tr, 4);
    if (tr[8] !== 0x12) throw new Error('pak: signature 0x' + tr[8].toString(16) + ' (pas un pak classique)');
    const t = reader.read(listOff, reader.size - TRAILER - listOff);
    let implicit = E_XOR;
    if (tableMatches(t, count, E_XTEA) && !tableMatches(t, count, E_XOR)) implicit = E_XTEA;
    if (!region) {
      region = 'jp';
      for (const [r, key] of Object.entries(KEYS)) {
        let names;
        try { names = readTable(t, count, key, implicit, 20); } catch (e) { continue; }
        if (names.length && names.every((n) => /^[\x20-\x7e]*$/.test(n.path))) { region = r; break; }
      }
    }
    return { region, entries: readTable(t, count, KEYS[region], implicit, Infinity).filter((e) => e.ftype !== FILE_DIR) };
  }

  // Custom LZ77 (types 1 and 3). Same quirk as the Go/Python reader: an overlapping copy reads zeros.
  function pakDecompress(ftype, p, real) {
    if (ftype === FILE_BASIC) return p;
    let out = new Uint8Array(Math.max(real, 64)), n = 0;
    const grow = (k) => { if (n + k > out.length) { const b = new Uint8Array(Math.max(out.length * 2, n + k)); b.set(out.subarray(0, n)); out = b; } };
    const lz2 = ftype === FILE_LZ2;
    let counter = 0, seq = 0, realseq = 0;
    for (let j = 0, len = p.length; j < len;) {
      if (counter === 0) { seq = realseq = p[j++]; if (lz2) seq ^= 0xC8; } else seq >>= 1;
      if (seq & 1) {
        let v = p[j] | (p[j + 1] << 8); j += 2;
        if (lz2) v ^= PAD[(realseq >> 3) & 7];
        const off = v & 0xFFF, size = (v >> 12) + 2;
        const old = n;
        grow(size);
        let start = old - off;
        if (start < 0) start = Math.max(0, start + old + size); // Python negative slice
        for (let k = 0; k < size; k++) { const s = start + k; out[n++] = s < old ? out[s] : 0; }
      } else { grow(1); out[n++] = p[j++]; }
      counter = (counter + 1) & 7;
    }
    return out.subarray(0, n);
  }

  PG.zipEntries = zipEntries; PG.zipExtract = zipExtract; PG.zipReadAll = zipReadAll;
  PG.pakList = pakList; PG.pakDecompress = pakDecompress;
})(globalThis.PG = globalThis.PG || {});
