// Smoke tests for the Claude Code adapter. Run: node scripts/smoke.js [testName...]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { runClaude, resolveClaudePath } from '../server/llm/claudeCode.js';

const settings = { model: process.env.SMOKE_MODEL || 'sonnet' };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-smoke-'));
const system = 'You are a test harness assistant. Follow instructions exactly.';

function png(w, h, rgb) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3; const inside = x > w / 4 && x < 3 * w / 4 && y > h / 4 && y < 3 * h / 4; const c = inside ? rgb : [255, 255, 255]; raw[o] = c[0]; raw[o + 1] = c[1]; raw[o + 2] = c[2]; }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const tests = {
  async ping() {
    const r = await runClaude({ prompt: 'Reply with exactly the word: pong', system, cwd: dir, settings });
    return { ok: /pong/i.test(r.text), info: r.text };
  },
  async isolation() {
    const r = await runClaude({ prompt: 'List the exact names of every tool you can call, comma-separated, nothing else. Then on a new line say whether you see any CLAUDE.md or user memory instructions (yes/no).', system, cwd: dir, settings });
    const bad = /mcp__|Bash|PowerShell|Write|Edit|WebFetch/.test(r.text);
    return { ok: !bad, info: r.text };
  },
  async latex() {
    const want1 = '\\frac{a}{b}';
    const want2 = '\\begin{align} x &= 1 \\\\ y &= 2 \\end{align}';
    const schema = { type: 'object', properties: { md: { type: 'string' } }, required: ['md'], additionalProperties: false };
    const r = await runClaude({
      prompt: `Return md containing a short markdown paragraph that includes, character for character, the inline math $${want1}$ and the display block $$${want2}$$ and the text "\\textbf{bold}".`,
      system, cwd: dir, settings, schema,
    });
    const md = r.data?.md || '';
    return { ok: md.includes(want1) && md.includes('\\begin{align}') && md.includes('\\\\') && md.includes('\\textbf'), info: md };
  },
  async image() {
    fs.writeFileSync(path.join(dir, 'square.png'), png(64, 64, [220, 20, 20]));
    const r = await runClaude({ prompt: 'Use the Read tool on square.png in the current directory. What colour is the square? Answer with one word.', system, cwd: dir, settings });
    return { ok: /red/i.test(r.text), info: r.text };
  },
  async resume() {
    const id = crypto.randomUUID();
    await runClaude({ prompt: 'Remember the secret number 4817. Reply only OK.', system, cwd: dir, settings, sessionId: id });
    const r = await runClaude({ prompt: 'What was the secret number? Reply with the number only.', system, cwd: dir, settings, resume: id });
    return { ok: /4817/.test(r.text), info: r.text };
  },
};

console.log('claude executable:', resolveClaudePath());
const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(tests);
let failed = 0;
for (const n of names) {
  const t0 = Date.now();
  try {
    const { ok, info } = await tests[n]();
    if (!ok) failed++;
    console.log(`${ok ? 'PASS' : 'FAIL'} ${n} (${((Date.now() - t0) / 1000).toFixed(1)}s)\n  ${String(info).replace(/\n/g, '\n  ')}`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${n}: [${e.kind}] ${e.message}`);
  }
}
fs.rmSync(dir, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
