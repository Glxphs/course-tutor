import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const source = readFileSync(new URL('../web/src/lib/importFiles.ts', import.meta.url), 'utf8');
const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
const { droppedFiles, selectedFiles } = await import(`data:text/javascript,${encodeURIComponent(js)}`);

const file = name => ({ name, isDirectory: false, file: done => done(new File(['notes'], name)) });
const folder = (name, ...batches) => ({ name, isDirectory: true, createReader: () => ({ readEntries: done => done(batches.shift() || []) }) });
const item = entry => ({ kind: 'file', webkitGetAsEntry: () => entry, getAsFile: () => null });

test('walks every batch, subfolder and loose file without collapsing matching names', async () => {
  const first = Array.from({ length: 100 }, (_, i) => file(`${i}.pdf`));
  const root = folder('Course', first, [folder('Unit', [file('0.pdf')]), file('slides.pptx')]);
  const scan = await droppedFiles({ items: [item(root), item(file('Other.TXT'))] });
  assert.equal(scan.files.length, 102);
  assert.equal(scan.files[100].path, 'Course/Unit/0.pdf');
  assert.equal(scan.files[101].path, 'Other.TXT');
  assert.match(scan.skipped[0], /export to PDF/);
});

test('unreadable and hidden entries do not stop a batch', async () => {
  const bad = { name: 'bad', file: (_, fail) => fail(new Error()) };
  const scan = await droppedFiles({ items: [item(folder('root', [bad, folder('.git'), file('valid.md')]))] });
  assert.equal(scan.skipped.length, 2);
  assert.equal(scan.files[0].path, 'root/valid.md');
});

test('picker and plain file fallback preserve relative paths and skip empty files', async () => {
  const nested = Object.assign(new File(['{}'], 'lab.ipynb'), { webkitRelativePath: 'labs/week1/lab.ipynb' });
  const files = [nested, new File([], 'empty.txt')];
  assert.equal(selectedFiles(files).files[0].path, 'labs/week1/lab.ipynb');
  assert.equal((await droppedFiles({ files })).skipped.length, 1);
});
