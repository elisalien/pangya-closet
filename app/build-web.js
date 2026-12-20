// Runs tools/build_app.py with the Python of the machine: "python" on Windows, "python3" on
// macOS and Linux (where "python" is often missing). Used by the npm scripts.
'use strict';
const { spawnSync } = require('child_process');
const path = require('path');

const script = path.join(__dirname, '..', 'tools', 'build_app.py');
const tries = process.platform === 'win32' ? ['python', 'py', 'python3'] : ['python3', 'python'];
for (const exe of tries) {
  const r = spawnSync(exe, [script], { stdio: 'inherit' });
  if (r.error && r.error.code === 'ENOENT') continue;
  process.exit(r.status === null ? 1 : r.status);
}
console.error('Python introuvable (essayé : ' + tries.join(', ') + '). Installe Python 3.');
process.exit(1);
