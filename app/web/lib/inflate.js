// Raw DEFLATE and Deflate64 decoder (the PangYa client zip uses Deflate64, which browsers cannot read).
// Classic script: defines PG.inflate. Works in pages, workers, service workers and Node (vm).
(function (PG) {
  'use strict';
  const LBASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
  const LEXT = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
  const DBASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537,
    2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577, 32769, 49153];
  const DEXT = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13, 14, 14];
  const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
  const FB = 10, FMASK = (1 << FB) - 1;
  const WIN = 1 << 22; // output buffer; the last 64 KiB stay as the back-reference window
  const LIMIT = WIN - 65540;

  // Huffman table: fast lookup on FB bits, canonical (puff-style) decoding for longer codes.
  function huff(lengths, n) {
    const count = new Uint16Array(16), offs = new Uint16Array(16), symbol = new Uint16Array(n);
    for (let i = 0; i < n; i++) count[lengths[i]]++;
    count[0] = 0;
    for (let l = 1; l < 16; l++) offs[l] = offs[l - 1] + count[l - 1];
    for (let i = 0; i < n; i++) if (lengths[i]) symbol[offs[lengths[i]]++] = i;
    const fast = new Uint32Array(1 << FB);
    let code = 0;
    const next = new Uint16Array(16);
    for (let l = 1; l < 16; l++) { code = (code + count[l - 1]) << 1; next[l] = code; }
    for (let i = 0; i < n; i++) {
      const l = lengths[i];
      if (!l || l > FB) continue;
      let c = next[l]++, r = 0;
      for (let k = 0; k < l; k++) { r = (r << 1) | (c & 1); c >>= 1; }
      for (let j = r; j < (1 << FB); j += 1 << l) fast[j] = (i << 4) | l;
    }
    return { fast, count, symbol };
  }

  let FIXED = null;
  function fixed() {
    if (FIXED) return FIXED;
    const l = new Uint8Array(288);
    l.fill(8, 0, 144); l.fill(9, 144, 256); l.fill(7, 256, 280); l.fill(8, 280, 288);
    const d = new Uint8Array(32).fill(5);
    FIXED = [huff(l, 288), huff(d, 32)];
    return FIXED;
  }

  // source: { read(n) -> Uint8Array (empty at end) } ; sink(chunk: Uint8Array view, copy it if kept)
  function inflate(source, sink, deflate64) {
    let inBuf = new Uint8Array(0), inPos = 0;
    let bb = 0, bc = 0;
    const out = new Uint8Array(WIN);
    let op = 0, flushed = 0, total = 0;

    const byte = () => {
      if (inPos >= inBuf.length) {
        inBuf = source.read(1 << 22);
        inPos = 0;
        if (!inBuf.length) return 0; // past the end: zero padding
      }
      return inBuf[inPos++];
    };
    const need = (n) => { while (bc < n) { bb |= byte() << bc; bc += 8; } };
    const bits = (n) => {
      if (!n) return 0;
      need(n);
      const v = bb & ((1 << n) - 1);
      bb >>>= n; bc -= n;
      return v;
    };
    const flush = () => {
      if (op > flushed) { sink(out.subarray(flushed, op)); total += op - flushed; }
      if (op > 65536) { out.copyWithin(0, op - 65536, op); op = 65536; }
      flushed = op;
    };
    const decode = (h) => {
      need(15);
      const e = h.fast[bb & FMASK];
      if (e) { const l = e & 15; bb >>>= l; bc -= l; return e >>> 4; }
      let code = 0, first = 0, index = 0;
      for (let len = 1; len < 16; len++) {
        code |= (bb >>> (len - 1)) & 1;
        const count = h.count[len];
        if (code - count < first) { bb >>>= len; bc -= len; return h.symbol[index + (code - first)]; }
        index += count; first += count; first <<= 1; code <<= 1;
      }
      throw new Error('inflate: bad code');
    };

    const nd = deflate64 ? 32 : 30;
    let last = 0;
    while (!last) {
      last = bits(1);
      const type = bits(2);
      if (type === 0) {
        bb >>>= bc & 7; bc -= bc & 7;
        const len = bits(16), nlen = bits(16);
        if ((len ^ 0xFFFF) !== nlen) throw new Error('inflate: bad stored block');
        if (op > LIMIT) flush();
        for (let i = 0; i < len; i++) out[op++] = bits(8);
        continue;
      }
      let lit, dist;
      if (type === 1) [lit, dist] = fixed();
      else if (type === 2) {
        const hlit = bits(5) + 257, hdist = bits(5) + 1, hclen = bits(4) + 4;
        const cl = new Uint8Array(19);
        for (let i = 0; i < hclen; i++) cl[ORDER[i]] = bits(3);
        const clh = huff(cl, 19);
        const lens = new Uint8Array(hlit + hdist);
        for (let i = 0; i < hlit + hdist;) {
          const s = decode(clh);
          if (s < 16) { lens[i++] = s; continue; }
          let rep, v = 0;
          if (s === 16) { if (!i) throw new Error('inflate: repeat with no length'); v = lens[i - 1]; rep = 3 + bits(2); }
          else if (s === 17) rep = 3 + bits(3);
          else rep = 11 + bits(7);
          if (i + rep > hlit + hdist) throw new Error('inflate: too many lengths');
          while (rep--) lens[i++] = v;
        }
        lit = huff(lens.subarray(0, hlit), hlit);
        dist = huff(lens.subarray(hlit), hdist);
      } else throw new Error('inflate: bad block type');

      for (;;) {
        const s = decode(lit);
        if (s < 256) { out[op++] = s; if (op > LIMIT) flush(); continue; }
        if (s === 256) break;
        const k = s - 257;
        if (k >= 29) throw new Error('inflate: bad length code');
        const len = deflate64 && k === 28 ? 3 + bits(16) : LBASE[k] + bits(LEXT[k]);
        const ds = decode(dist);
        if (ds >= nd) throw new Error('inflate: bad distance code');
        const d = DBASE[ds] + bits(DEXT[ds]);
        if (d > op) throw new Error('inflate: distance too far back');
        let from = op - d;
        if (d >= len) { out.copyWithin(op, from, from + len); op += len; }
        else for (let i = 0; i < len; i++) out[op++] = out[from++];
        if (op > LIMIT) flush();
      }
    }
    flush();
    return total;
  }

  // Whole-buffer helper: inflate a Uint8Array, return a Uint8Array.
  function inflateBytes(data, deflate64, sizeHint) {
    let done = false;
    const src = { read() { if (done) return new Uint8Array(0); done = true; return data; } };
    let buf = new Uint8Array(sizeHint || data.length * 4 + 1024), n = 0;
    inflate(src, (c) => {
      if (n + c.length > buf.length) {
        const b = new Uint8Array(Math.max(buf.length * 2, n + c.length));
        b.set(buf.subarray(0, n)); buf = b;
      }
      buf.set(c, n); n += c.length;
    }, deflate64);
    return buf.subarray(0, n);
  }

  PG.inflate = inflate;
  PG.inflateBytes = inflateBytes;
})(globalThis.PG = globalThis.PG || {});
