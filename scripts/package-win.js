// Builds the Windows installer: stages the app in build/app with production dependencies and this
// Node.js runtime, then compiles installer/CourseTutor.iss with Inno Setup (ISCC) into dist-installer/.
// Run `npm run build` first. Set ISCC to the compiler's path if it is not in the default place.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const app = path.join(root, 'build', 'app');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
if (process.platform !== 'win32') throw new Error('The Windows installer must be built on Windows.');
if (!fs.existsSync(path.join(root, 'web', 'dist', 'index.html'))) throw new Error('Run `npm run build` first.');

fs.rmSync(app, { recursive: true, force: true });
fs.mkdirSync(app, { recursive: true });
const copy = (from, to = from) => fs.cpSync(path.join(root, from), path.join(app, to), { recursive: true });
for (const item of ['server', 'web/dist', 'package.json', 'package-lock.json', 'README.md', 'LICENSE']) copy(item);
// The server shares these plain-JS modules with the interface.
for (const name of fs.readdirSync(path.join(root, 'web', 'src', 'lib')).filter(n => n.endsWith('.js'))) copy(`web/src/lib/${name}`);
copy('installer/Course Tutor.cmd', 'Course Tutor.cmd');
copy('installer/app.ico', 'app.ico');
fs.mkdirSync(path.join(app, 'node'));
fs.copyFileSync(process.execPath, path.join(app, 'node', 'node.exe'));
console.log(`Bundled Node.js ${process.version}. Installing production dependencies…`);
execFileSync('npm', ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: app, stdio: 'inherit', shell: true });

const iscc = process.env.ISCC || [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, path.join(process.env.LOCALAPPDATA || '', 'Programs')]
  .map(dir => dir && path.join(dir, 'Inno Setup 6', 'ISCC.exe')).find(file => file && fs.existsSync(file));
if (!iscc) { console.log(`Staged the app in ${app}. Install Inno Setup 6 (or set ISCC) to build the installer.`); process.exit(0); }
execFileSync(iscc, [`/DAppVersion=${pkg.version}`, path.join(root, 'installer', 'CourseTutor.iss')], { stdio: 'inherit' });
console.log(`Installer written to ${path.join(root, 'dist-installer')}`);
