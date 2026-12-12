// Used by start.cmd. Exits 0 when work is needed, 1 when everything is up to date.
//   node scripts/stale.js deps   -> package-lock.json changed since the last `npm install`
//   node scripts/stale.js build  -> the interface sources changed since the last `npm run build`
// Uses only Node built-ins, so it runs before dependencies are installed.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const mtime = (rel) => { try { return fs.statSync(path.join(root, rel)).mtimeMs; } catch { return 0; } };

function newest(rel) {
  const full = path.join(root, rel);
  let stat;
  try { stat = fs.statSync(full); } catch { return 0; }
  if (!stat.isDirectory()) return stat.mtimeMs;
  return fs.readdirSync(full).reduce((max, name) => Math.max(max, newest(path.join(rel, name))), stat.mtimeMs);
}

const checks = {
  deps: () => !mtime('node_modules/.package-lock.json') || mtime('package-lock.json') > mtime('node_modules/.package-lock.json'),
  build: () => {
    const built = mtime('web/dist/index.html');
    return !built || ['web/src', 'web/index.html', 'web/tsconfig.json', 'vite.config.js', 'package-lock.json'].some((rel) => newest(rel) > built);
  },
};

const check = checks[process.argv[2]];
if (!check) {
  console.error('Usage: node scripts/stale.js deps|build');
  process.exit(2);
}
process.exit(check() ? 0 : 1);
