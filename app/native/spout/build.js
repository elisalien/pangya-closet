// Builds the Spout sender (spout.node) for Windows x64 and arm64 into bin/, with node-gyp and
// Visual Studio Build Tools (C++ workload, plus "MSVC ARM64" for arm64). The binaries are kept in
// git, so the installers (CI included) do not need a compiler. N-API: no rebuild per Electron
// version. Usage: npm run build:spout [-- x64 arm64] (x64 by default)
'use strict';
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

if (process.platform !== 'win32') { console.log('Spout : Windows seulement, rien à compiler.'); process.exit(0); }
const dir = __dirname;
const gyp = require.resolve('node-gyp/bin/node-gyp.js', { paths: [path.join(dir, '..', '..')] });
const archs = process.argv.slice(2).length ? process.argv.slice(2) : ['x64'];
fs.mkdirSync(path.join(dir, 'bin'), { recursive: true });
let failed = 0;
for (const arch of archs) {
  const r = spawnSync(process.execPath, [gyp, 'rebuild', `--arch=${arch}`], { cwd: dir, stdio: 'inherit' });
  if (r.status !== 0) { console.error(`Spout ${arch} : échec de la compilation`); failed++; continue; }
  const out = path.join(dir, 'bin', `spout-win32-${arch}.node`);
  fs.copyFileSync(path.join(dir, 'build', 'Release', 'spout.node'), out);
  console.log('->', path.relative(dir, out));
}
process.exit(failed ? 1 : 0);
