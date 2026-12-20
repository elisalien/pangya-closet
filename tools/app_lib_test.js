// Node checks for the browser port (app/web/lib) against the Python pipeline outputs.
// Usage: node tools/app_lib_test.js <test> [args]
//   zip <zip> <entryBasename>      inflate one zip entry, compare with data/client/<entry>
//   pak                            extract avatar/iff/icons from data/client, compare with data/extracted
//   pet [regex]                    convert models, compare with data/glb
//   apet <folder>                  convert one animation set, compare with data/anim
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
for (const f of ['inflate', 'archive', 'convert']) vm.runInThisContext(fs.readFileSync(path.join(ROOT, 'app/web/lib', f + '.js'), 'utf8'), { filename: f });
const PG = globalThis.PG;

const fileReader = (p) => {
  const fd = fs.openSync(p, 'r');
  return { size: fs.fstatSync(fd).size, read(off, len) { const b = Buffer.alloc(len); fs.readSync(fd, b, 0, len, off); return new Uint8Array(b.buffer, b.byteOffset, len); } };
};
const eq = (a, b) => a.length === b.length && Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;

function parseGlb(b) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const jl = dv.getUint32(12, true);
  const json = JSON.parse(Buffer.from(b.subarray(20, 20 + jl)).toString('utf8'));
  const bin = b.subarray(28 + jl);
  return { json, bin };
}
function accessor(g, i) {
  const a = g.json.accessors[i], v = g.json.bufferViews[a.bufferView];
  const T = { 5126: Float32Array, 5123: Uint16Array, 5125: Uint32Array }[a.componentType];
  const n = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[a.type] * a.count;
  return new T(g.bin.slice(v.byteOffset, v.byteOffset + n * T.BYTES_PER_ELEMENT).buffer);
}
function maxDiff(a, b) { if (a.length !== b.length) return Infinity; let m = 0; for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i])); return m; }

const tests = {
  zip(zipPath, name) {
    const r = fileReader(zipPath);
    const e = PG.zipEntries(r).find((x) => path.basename(x.name).toLowerCase() === name.toLowerCase());
    const ref = fs.readFileSync(path.join(ROOT, 'data/client', name));
    const out = Buffer.alloc(e.usize); let n = 0;
    const t = Date.now();
    PG.zipExtract(r, e, (c) => { out.set(c, n); n += c.length; });
    const s = (Date.now() - t) / 1000;
    console.log(name, 'method', e.method, n, 'bytes', s.toFixed(1), 's', (n / 1e6 / s).toFixed(0), 'MB/s', 'identical:', eq(out, ref));
  },
  pak() {
    const dir = path.join(ROOT, 'data/client');
    const paks = fs.readdirSync(dir).filter((f) => /^projectg[89].*\.pak$/i.test(f)).sort((a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : 1));
    const rx = /^data\/avatar\/|^data\/pangya_jp\.iff$|^data\/ui\/shop_myroom\/fashions\//;
    const index = new Map();
    const t = Date.now();
    for (const p of paks) {
      const r = fileReader(path.join(dir, p));
      const { region, entries } = PG.pakList(r);
      for (const e of entries) if (rx.test(e.path.toLowerCase())) index.set(e.path.toLowerCase(), { p, r, e });
      process.stderr.write(p + ' ' + region + ' ' + entries.length + '\n');
    }
    let ok = 0, bad = 0, missing = 0, bytes = 0;
    for (const [k, { r, e }] of index) {
      const out = PG.pakDecompress(e.ftype, r.read(e.foff, e.packed), e.real);
      bytes += out.length;
      const ref = path.join(ROOT, 'data/extracted', k);
      if (!fs.existsSync(ref)) { missing++; continue; }
      if (eq(out, fs.readFileSync(ref))) ok++; else { bad++; if (bad < 5) console.log('DIFF', k); }
    }
    console.log('files', index.size, 'ok', ok, 'bad', bad, 'missing ref', missing, (bytes / 1e6).toFixed(0), 'MB', ((Date.now() - t) / 1000).toFixed(1), 's');
  },
  pet(rx = '.') {
    const re = new RegExp(rx, 'i');
    const av = path.join(ROOT, 'data/extracted/data/avatar');
    let n = 0, worst = 0, worstName = '', structBad = 0;
    const t = Date.now();
    for (const folder of fs.readdirSync(av).sort()) {
      const d = path.join(av, folder);
      if (!fs.statSync(d).isDirectory()) continue;
      for (const f of fs.readdirSync(d)) {
        const m = /^(.*)\.(mpet|pet|bpet)$/i.exec(f);
        if (!m || !re.test(folder + '/' + f)) continue;
        const { glb } = PG.petToGlb(new Uint8Array(fs.readFileSync(path.join(d, f))), m[2].toLowerCase(), f);
        const a = parseGlb(glb), b = parseGlb(new Uint8Array(fs.readFileSync(path.join(ROOT, 'data/glb', folder, m[1] + '.glb'))));
        n++;
        if (a.json.accessors.length !== b.json.accessors.length || JSON.stringify(a.json.materials) !== JSON.stringify(b.json.materials)
          || a.json.nodes.length !== b.json.nodes.length) { structBad++; if (structBad < 5) console.log('STRUCT', folder, f); continue; }
        for (let i = 0; i < a.json.accessors.length; i++) {
          const dd = maxDiff(accessor(a, i), accessor(b, i));
          if (dd > worst) { worst = dd; worstName = `${folder}/${f} accessor ${i} (${a.json.accessors[i].type})`; }
        }
        for (let i = 0; i < a.json.nodes.length; i++) if (a.json.nodes[i].matrix) {
          const dd = maxDiff(a.json.nodes[i].matrix, b.json.nodes[i].matrix);
          if (dd > worst) { worst = dd; worstName = `${folder}/${f} node ${i}`; }
        }
      }
    }
    console.log('models', n, 'struct mismatch', structBad, 'max diff', worst, worstName, ((Date.now() - t) / 1000).toFixed(1), 's');
  },
  apet(folder) {
    const d = path.join(ROOT, 'data/extracted/data/avatar', folder);
    const f = fs.readdirSync(d).find((x) => x.toLowerCase().endsWith('.apet'));
    const t = Date.now();
    const glb = PG.apetToGlb(new Uint8Array(fs.readFileSync(path.join(d, f))));
    const s = (Date.now() - t) / 1000;
    const a = parseGlb(glb), b = parseGlb(new Uint8Array(fs.readFileSync(path.join(ROOT, 'data/anim', folder, f.slice(0, -5) + '.anim.glb'))));
    let worst = 0;
    for (let i = 0; i < b.json.accessors.length; i++) worst = Math.max(worst, maxDiff(accessor(a, i), accessor(b, i)));
    console.log(f, 'anims', a.json.animations.length, '/', b.json.animations.length, 'accessors', a.json.accessors.length, '/', b.json.accessors.length,
      'max diff', worst, (glb.length / 1e6).toFixed(1), 'MB', s.toFixed(1), 's');
  },
};
tests[process.argv[2]](...process.argv.slice(3));
