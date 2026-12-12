import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createInterface } from 'node:readline';
import { LlmError } from './claudeCode.js';
import { structuredData } from './structured.js';

export function resolveCodexPath(override) {
  const windows = process.platform === 'win32';
  const candidates = [override, process.env.CODEX_PATH];
  for (const dir of (process.env.PATH || '').split(path.delimiter).filter(Boolean)) {
    candidates.push(path.join(dir, windows ? 'codex.exe' : 'codex'));
    // Avoid invoking npm's Windows .cmd shim through a shell.
    if (windows) candidates.push(path.join(dir, 'node_modules', '@openai', 'codex', 'bin', 'codex.js'));
  }
  return candidates.find(p => { try { return p && fs.statSync(p).isFile(); } catch { return false; } }) || null;
}

function command(exe, args) {
  return exe.endsWith('.js') ? [process.execPath, [exe, ...args]] : [exe, args];
}

function failure(message) {
  const kind = /not logged in|sign in|login|unauthorized|401/i.test(message) ? 'not_logged_in'
    : /quota|rate limit|usage limit|429/i.test(message) ? 'usage_limit' : 'failed';
  return new LlmError(kind, `Codex: ${message.trim().slice(0, 500)}`);
}

export function checkCodexLogin(exe) {
  return new Promise((resolve, reject) => {
    execFile(...command(exe, ['login', 'status']), { windowsHide: true, timeout: 15000 }, (error, out, err) => {
      if (error) reject(failure(err || out || error.message)); else resolve();
    });
  });
}

export async function runCodex(o) {
  const exe = resolveCodexPath(o.settings.codexPath);
  if (!exe) throw new LlmError('not_found', 'Install Codex CLI or set its path in Settings.');
  if (o.preview) return streamCodex(exe, o);
  const args = ['exec', '--json', '--ignore-user-config', '--skip-git-repo-check', '--sandbox',
    o.settings.capability === 'readonly' ? 'read-only' : 'workspace-write'];
  if (o.model) args.push('--model', o.model);
  if (o.settings.effort) args.push('-c', `model_reasoning_effort="${o.settings.effort}"`);
  if (o.task !== 'chat') args.push('--ephemeral');
  const temp = o.schema && fs.mkdtempSync(path.join(os.tmpdir(), 'course-tutor-'));
  try {
    if (o.schema) {
      const schema = path.join(temp, 'schema.json');
      fs.writeFileSync(schema, JSON.stringify(o.schema));
      args.push('--output-schema', schema);
    }
    if (o.resume) args.push('resume', o.resume);
    args.push('-');
    const prompt = o.resume ? o.prompt : `${o.system}\n\nUse view_image for course images and handwritten answers.\n\n${o.prompt}`;
    return await new Promise((resolve, reject) => {
      const child = spawn(...command(exe, args), { cwd: o.cwd, windowsHide: true, timeout: o.timeoutMs ?? 600000 });
      const stop = () => { child.kill(); reject(new LlmError('cancelled', 'You stopped this task.')); };
      o.signal?.addEventListener('abort', stop, { once: true });
      child.on('exit', () => o.signal?.removeEventListener('abort', stop));
      let sessionId = o.resume, text = '', error = '', stderr = '', usage;
      const lines = createInterface({ input: child.stdout });
      lines.on('line', line => {
        let event;
        try { event = JSON.parse(line); } catch { return; }
        if (event.type === 'thread.started') sessionId = event.thread_id;
        if (event.type === 'turn.completed') usage = event.usage;
        if (event.type === 'turn.failed') error = event.error?.message || 'Task failed';
        if (event.type === 'item.started' && event.item?.type !== 'agent_message') o.onEvent?.({ type: 'tool', name: event.item?.type });
        if (event.type === 'item.completed' && event.item?.type === 'agent_message') text = String(event.item.text || '').trim();
      });
      child.stderr.setEncoding('utf8').on('data', chunk => { stderr = (stderr + chunk).slice(-2000); });
      child.on('error', e => reject(failure(e.message)));
      child.stdin.on('error', e => { if (e.code !== 'EPIPE') reject(failure(e.message)); });
      child.on('close', code => {
        if (child.killed) return reject(new LlmError('timeout', 'Codex timed out.'));
        if (code !== 0 || error || !text) return reject(failure(error || stderr || 'No answer received.'));
        if (o.task === 'chat' && !sessionId) return reject(failure('Missing chat session ID.'));
        try {
          const data = o.schema ? structuredData(text,o.schema,o.onEvent) : undefined;
          if (o.schema && (!data || typeof data !== 'object' || Array.isArray(data))) throw new Error('Expected an object');
          resolve({ text, data, sessionId, usage });
        } catch { reject(Object.assign(new LlmError('schema', 'Codex returned invalid JSON.', text),{usage})); }
      });
      child.stdin.end(prompt);
    });
  } finally {
    if (temp) fs.rmSync(temp, { recursive: true, force: true });
  }
}

// `exec --json` reports finished messages. The local stdio app server exposes
// individual text deltas and accepts the same output schemas and thread IDs.
function streamCodex(exe, o) {
  return new Promise((resolve, reject) => {
    const child = spawn(...command(exe, ['app-server', '--stdio', '-c', 'mcp_servers={}', '-c', 'plugins={}']),
      { cwd: o.cwd, windowsHide: true });
    let finished = false, threadId, itemId, text = '', stderr = '', usage, turnId;
    const steps = new Map();
    const timer = setTimeout(() => finish(new LlmError('timeout', 'Codex timed out.')), o.timeoutMs ?? 600000);
    const stop = () => finish(new LlmError('cancelled', 'You stopped this task.'));
    o.signal?.addEventListener('abort', stop, { once: true });
    function finish(error) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      o.signal?.removeEventListener('abort', stop);
      child.stdin.end();
      child.kill();
      if (error) return reject(error);
      if (!text.trim()) return reject(failure('No answer received.'));
      try {
        const data = o.schema ? structuredData(text,o.schema,o.onEvent) : undefined;
        if (o.schema && (!data || typeof data !== 'object' || Array.isArray(data))) throw new Error();
        resolve({ text: text.trim(), data, sessionId: threadId, usage });
      } catch { reject(Object.assign(new LlmError('schema', 'Codex returned invalid JSON.', text),{usage})); }
    }
    const send = (method, params, id) => child.stdin.write(JSON.stringify({ method, params, id }) + '\n');
    child.once('error', e => finish(failure(e.message)));
    child.stdin.on('error', e => finish(failure(e.message)));
    child.stderr.setEncoding('utf8').on('data', s => { stderr = (stderr + s).slice(-1500); });
    child.once('close', () => finish(failure(stderr || 'Streaming connection closed.')));
    createInterface({ input: child.stdout }).on('line', line => {
      if (finished) return;
      let event;
      try { event = JSON.parse(line); } catch { return; }
      const { id, method, params: p, result, error } = event;
      if (error) return finish(failure(error.message || 'Streaming request failed.'));
      if (method && id != null) return finish(failure('Interactive approval requested during tutoring.'));
      if (id === 1) {
        send('initialized', {});
        const options = { cwd: o.cwd, model: o.model || undefined, approvalPolicy: 'never',
          sandbox: o.settings.capability === 'readonly' ? 'read-only' : 'workspace-write' };
        if (o.resume) send('thread/resume', { ...options, threadId: o.resume }, 2);
        else send('thread/start', { ...options, ephemeral: o.task !== 'chat',
          developerInstructions: `${o.system}\nUse view_image for course images and handwritten answers.` }, 2);
      } else if (id === 2) {
        threadId = result?.thread?.id;
        if (!threadId) return finish(failure('Missing thread ID.'));
        send('turn/start', { threadId, input: [{ type: 'text', text: o.prompt }],
          effort: o.settings.effort || undefined, outputSchema: o.schema }, 3);
      } else if (id === 3) {
        turnId = result?.turn?.id;
      } else if (threadId && p?.threadId === threadId) {
        if (method === 'thread/tokenUsage/updated' && (!turnId || turnId === p.turnId)) {
          // A resumed thread's total includes previous turns. Count each new model step once.
          const step = p.tokenUsage?.last;
          const key = p.tokenUsage?.total?.totalTokens;
          if (step && Number.isSafeInteger(key)) {
            steps.set(key,step);
            usage = {};
            for (const field of ['inputTokens','cachedInputTokens','outputTokens']) {
              const values = [...steps.values()].map(s=>s[field]);
              if (values.every(Number.isSafeInteger)) usage[field] = values.reduce((n,v)=>n+v,0);
            }
          }
        }
        if ((method === 'item/started' || method === 'item/completed') && p.item?.type === 'reasoning') {
          o.onEvent?.({ type: 'thinking', active: method === 'item/started' });
        } else if (method === 'item/started' && ['imageView', 'commandExecution', 'mcpToolCall', 'fileSearch'].includes(p.item?.type)) {
          o.onEvent?.({ type: 'tool', name: p.item.type, input: { file_path: p.item.path } });
        } else if (method === 'item/agentMessage/delta') {
          if (itemId !== p.itemId) {
            itemId = p.itemId;
            text = '';
            o.preview.reset();
          }
          text += p.delta;
          o.preview.append(p.delta);
        } else if (method === 'item/completed' && p.item?.type === 'agentMessage') {
          text = p.item.text;
        } else if (method === 'turn/completed') {
          finish(p.turn.status === 'completed' ? null : failure(p.turn.error?.message || p.turn.status));
        }
      }
    });
    send('initialize', { clientInfo: { name: 'course_tutor', title: 'Course Tutor', version: '0.1.0' } }, 1);
  });
}
