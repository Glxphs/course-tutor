// Claude Code adapter: runs the official, unmodified `claude` binary in headless (-p) mode.
// The app never reads, copies or stores Claude credentials; the binary handles its own login.
import { spawn } from 'node:child_process';
import { structuredData } from './structured.js';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export class LlmError extends Error {
  constructor(kind, message, detail) {
    super(message);
    this.kind = kind; // not_found | not_logged_in | usage_limit | timeout | schema | failed
    this.detail = detail;
  }
}

export function resolveClaudePath(override) {
  const candidates = [];
  if (override) candidates.push(override);
  if (process.env.CLAUDE_PATH) candidates.push(process.env.CLAUDE_PATH);
  const appdata = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  candidates.push(path.join(appdata, 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'));
  candidates.push(path.join(os.homedir(), '.local', 'bin', 'claude.exe'));
  candidates.push(path.join(os.homedir(), '.local', 'bin', 'claude'));
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    candidates.push(path.join(dir, process.platform === 'win32' ? 'claude.exe' : 'claude'));
  }
  return candidates.find((p) => { try { return fs.statSync(p).isFile(); } catch { return false; } }) || null;
}

function classify(text) {
  const t = (text || '').toLowerCase();
  if (/not logged in|please run \/login|\/login|auth login|failed to authenticate|sign in again|invalid api key|authentication|unauthorized|oauth token/.test(t)) return 'not_logged_in';
  if (/usage limit|rate limit|limit reached|quota|overloaded|429/.test(t)) return 'usage_limit';
  return 'failed';
}

/**
 * Run one headless Claude Code call.
 * @param {object} o
 * @param {string} o.prompt      user prompt (sent on stdin)
 * @param {string} o.system      system prompt
 * @param {object} [o.schema]    JSON schema for structured output
 * @param {string} o.cwd         working directory (file tools are confined here)
 * @param {string} [o.sessionId] start a resumable session with this uuid
 * @param {string} [o.resume]    resume this session uuid
 * @param {object} o.settings    {claudePath, model, authMode, effort}
 * @param {number} [o.timeoutMs]
 * @param {(ev:object)=>void} [o.onEvent]  stream events (assistant text chunks / tool use)
 */
export function runClaude(o) {
  const exe = resolveClaudePath(o.settings?.claudePath);
  if (!exe) return Promise.reject(new LlmError('not_found', 'Claude Code executable not found. Install Claude Code or set its path in Settings.'));

  const full = o.settings?.capability !== 'readonly';
  // Full: every built-in tool (run Python to check answers and draw figures, web search, write files in
  // the course folder). Read-only: Read/Glob/Grep confined to the course folder.
  // Both: no MCP servers, no user CLAUDE.md/skills/plugins, so each call stays focused on the course.
  const tools = full
    ? ['Read', 'Glob', 'Grep', 'Write', 'Edit', 'Bash', 'PowerShell', 'WebSearch', 'WebFetch']
    : ['Read', 'Glob', 'Grep'];
  const args = [
    '-p',
    '--output-format', 'stream-json', '--verbose',
    '--tools', full ? 'default' : tools.join(','),
    '--allowed-tools', tools.join(','),
    '--strict-mcp-config',
    '--safe-mode',
    '--permission-mode', 'dontAsk',
    '--permission-prompts', 'none',
    '--disable-slash-commands',
  ];
  if (!full) args.push('--restricted');
  if (o.preview) args.push('--include-partial-messages');
  if (o.system && !o.resume) args.push('--system-prompt', o.system);
  const model = o.model || o.settings?.model;
  if (model) args.push('--model', model);
  if (o.settings?.effort) args.push('--effort', o.settings.effort);
  if (o.schema) args.push('--json-schema', JSON.stringify(o.schema));
  if (o.resume) args.push('--resume', o.resume);
  else if (o.sessionId) args.push('--session-id', o.sessionId);
  else args.push('--no-session-persistence');

  const env = { ...process.env };
  if (o.settings?.authMode === 'apikey') {
    if (!env.ANTHROPIC_API_KEY) return Promise.reject(new LlmError('not_logged_in', 'API-key mode is on but ANTHROPIC_API_KEY is not set in .env.'));
    args.push('--bare');
  } else {
    delete env.ANTHROPIC_API_KEY; // subscription mode: let the binary use its own login
  }

  const timeoutMs = o.timeoutMs ?? 6 * 60 * 1000;
  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, { cwd: o.cwd, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let buf = '';
    let stderr = '';
    let final = null;
    let lastText = '';
    let outputBlock = -1;
    const timer = setTimeout(() => {
      child.kill();
      reject(new LlmError('timeout', `Claude Code did not answer within ${Math.round(timeoutMs / 1000)} s.`));
    }, timeoutMs);

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        let ev;
        try { ev = JSON.parse(line); } catch { continue; }
        if (ev.type === 'result') final = ev;
        else if (ev.type === 'stream_event' && o.preview && !ev.parent_tool_use_id) {
          const part = ev.event;
          if (part?.type === 'content_block_start') {
            const block = part.content_block;
            if (block?.type === 'thinking' || block?.type === 'redacted_thinking') o.onEvent?.({ type: 'thinking', active: true });
            const structured = o.schema && block?.type === 'tool_use' && block.name === 'StructuredOutput';
            if (structured || block?.type === 'text') {
              outputBlock = part.index;
              o.preview.reset();
            } else outputBlock = -1;
          }
          if (part?.type === 'content_block_stop') o.onEvent?.({ type: 'thinking', active: false });
          if (part?.type === 'content_block_delta' && part.index === outputBlock) {
            if (part.delta.type === 'text_delta') o.preview.append(part.delta.text);
            if (part.delta.type === 'input_json_delta' && o.schema) o.preview.append(part.delta.partial_json);
          }
        } else if (ev.type === 'assistant' && o.onEvent) {
          for (const c of ev.message?.content || []) {
            if (c.type === 'text') lastText = c.text;
            if (c.type === 'tool_use') o.onEvent({ type: 'tool', name: c.name, input: c.input });
          }
        }
      }
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', (e) => { clearTimeout(timer); reject(new LlmError('not_found', `Could not start Claude Code: ${e.message}`)); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (buf.trim()) { try { const ev = JSON.parse(buf.trim()); if (ev.type === 'result') final = ev; } catch { /* ignore */ } }
      if (!final) {
        const msg = (stderr || lastText || `exit code ${code}`).trim();
        return reject(new LlmError(classify(msg), `Claude Code failed: ${msg.slice(0, 500)}`, stderr));
      }
      if (final.is_error || final.subtype !== 'success') {
        const msg = String(final.result || final.subtype || stderr || 'unknown error');
        const kind = final.subtype === 'error_max_structured_output_retries' ? 'schema' : classify(msg);
        return reject(new LlmError(kind, `Claude Code error: ${msg.slice(0, 500)}`, final));
      }
      let data = final.structured_output;
      if (o.schema && data === undefined) {
        data = structuredData(final.result,o.schema,o.onEvent);
        if (data === undefined) return reject(Object.assign(new LlmError('schema', 'Claude Code returned no structured output.', final.result),{usage:final.usage}));
      }
      resolve({ text: final.result, data, sessionId: final.session_id, costUsd: final.total_cost_usd, raw: final });
    });

    child.stdin.end(o.prompt, 'utf8');
  });
}

function extractJson(text) {
  if (!text) return undefined;
  const m = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = m ? m[1] : text;
  try { return JSON.parse(candidate); } catch { /* fallthrough */ }
  const s = candidate.indexOf('{'); const e = candidate.lastIndexOf('}');
  if (s >= 0 && e > s) { try { return JSON.parse(candidate.slice(s, e + 1)); } catch { /* ignore */ } }
  return undefined;
}
