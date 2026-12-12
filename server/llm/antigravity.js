// Antigravity CLI adapter: runs `agy -p` headless. agy takes the prompt only as an argument, so the full
// prompt (system + task) is written to a file in the course folder and the agent is told to read it.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { createInterface } from 'node:readline';
import { LlmError } from './claudeCode.js';
import { structuredData } from './structured.js';

export function resolveAgyPath(override) {
  const c = [];
  if (override) c.push(override);
  if (process.env.AGY_PATH) c.push(process.env.AGY_PATH);
  const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  c.push(path.join(local, 'agy', 'bin', process.platform === 'win32' ? 'agy.exe' : 'agy'));
  for (const dir of (process.env.PATH || '').split(path.delimiter)) if (dir) c.push(path.join(dir, process.platform === 'win32' ? 'agy.exe' : 'agy'));
  return c.find((p) => { try { return fs.statSync(p).isFile(); } catch { return false; } }) || null;
}

function classify(text) {
  const t = (text || '').toLowerCase();
  if (/sign in|login|log in|unauthenticated|credentials|auth/.test(t)) return 'not_logged_in';
  if (/quota|rate limit|resource exhausted|429|credits/.test(t)) return 'usage_limit';
  if (/timeout|timed out|deadline/.test(t)) return 'timeout';
  return 'failed';
}

export function runAntigravity(o) {
  const exe = resolveAgyPath(o.settings?.agyPath);
  if (!exe) return Promise.reject(new LlmError('not_found', 'Antigravity CLI (agy) not found. Install it or set its path in Settings.'));
  const full = o.settings?.capability !== 'readonly';
  const workDir = path.join(o.cwd, '.tutor');
  fs.mkdirSync(workDir, { recursive: true });
  const id = crypto.randomUUID();
  const promptFile = path.join(workDir, `prompt-${id}.md`);
  const schemaFile = path.join(workDir, `schema-${id}.json`);
  const body = o.resume
    ? o.prompt
    : `# Instructions (system)\n\n${o.system || ''}\n\n# Task\n\n${o.prompt}`;
  fs.writeFileSync(promptFile, body);
  if (o.schema) fs.writeFileSync(schemaFile, JSON.stringify(o.schema));

  const timeoutMs = o.timeoutMs ?? 10 * 60 * 1000;
  const args = ['--output-format', o.preview ? 'stream-json' : 'json', '--print-timeout', `${Math.round(timeoutMs / 1000)}s`, '--disable-slash-commands'];
  if (o.schema) args.push('--json-schema', schemaFile);
  const model = o.model || o.settings?.agyModel;
  if (model) args.push('--model', model);
  if (o.settings?.effort) args.push('--effort', o.settings.effort);
  if (o.resume) args.push('--conversation', o.resume);
  if (!full) args.push('--sandbox', '--mode', 'plan');
  const rel = path.relative(o.cwd, promptFile).replace(/\\/g, '/');
  args.push(`-p=Read the file ${rel} in the current directory and follow it exactly: it is your complete instructions and task. Do not modify or delete that file.${o.schema ? ' Return your final answer as the required structured JSON.' : ' Reply with the answer text only.'}`);

  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, { cwd: o.cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let res, stepIndex, err = '';
    const cleanup = () => { fs.rmSync(promptFile, { force: true }); fs.rmSync(schemaFile, { force: true }); };
    const timer = setTimeout(() => { child.kill(); cleanup(); reject(new LlmError('timeout', `Antigravity did not answer within ${Math.round(timeoutMs / 1000)} s.`)); }, timeoutMs + 30000);
    const stop = () => { clearTimeout(timer); child.kill(); cleanup(); reject(new LlmError('cancelled', 'You stopped this task.')); };
    o.signal?.addEventListener('abort', stop, { once: true });
    child.on('exit', () => o.signal?.removeEventListener('abort', stop));
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    createInterface({ input: child.stdout }).on('line', line => {
      let ev;
      try { ev = JSON.parse(line); } catch { return; }
      if (ev.event === 'result') res = ev.result;
      else if (ev.status) res = ev;
      const step = ev.step_update;
      if (step?.step_type === 'agent_response' && step.text_delta && o.preview) {
        if (stepIndex !== step.step_index) o.preview.reset();
        stepIndex = step.step_index;
        o.preview.append(step.text_delta);
      }
    });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => { clearTimeout(timer); cleanup(); reject(new LlmError('not_found', `Could not start Antigravity: ${e.message}`)); });
    child.on('close', (code) => {
      clearTimeout(timer); cleanup();
      if (!res) { const msg = (err || `exit code ${code}`).trim(); return reject(new LlmError(classify(msg), `Antigravity failed: ${msg.slice(0, 500)}`)); }
      if (res.status !== 'SUCCESS') { const msg = `${res.status}: ${res.error || res.response || err}`; return reject(new LlmError(classify(msg), `Antigravity error: ${msg.slice(0, 500)}`)); }
      let data = res.structured_output;
      if (o.schema && data == null) {
        data=structuredData(res.response,o.schema,o.onEvent);
        if (!data) return reject(Object.assign(new LlmError('schema','Antigravity returned no structured output.',res.response),{raw:res}));
      }
      resolve({ text: String(res.response || '').trim(), data, sessionId: res.conversation_id, raw: res });
    });
  });
}
