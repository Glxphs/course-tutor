// Shared engine routing, concurrency limit, prompts and schema retry.
import fs from 'node:fs';
import path from 'node:path';
import { runClaude, resolveClaudePath, LlmError } from './claudeCode.js';
import { runAntigravity, resolveAgyPath } from './antigravity.js';
import { runCodex, resolveCodexPath, checkCodexLogin } from './codex.js';
import { execFile } from 'node:child_process';
import { getSettings, ROOT } from '../store.js';
import { createPreview } from './preview.js';
import { usage } from './usage.js';

/** Every kind of LLM call the app makes. `light` tasks default to the cheaper "reading files" model. */
export const TASKS = [
  { id: 'classify', label: 'Identify uploaded files', light: true },
  { id: 'map', label: 'Read uploaded files (many calls)', light: true },
  { id: 'organise', label: 'Build chapters, topics and the style guide' },
  { id: 'lesson', label: 'Write lessons and their exercises' },
  { id: 'generate', label: 'Write practice questions' },
  { id: 'template', label: 'Answer spaces for past-paper questions', light: true },
  { id: 'hint', label: 'Hints' },
  { id: 'grade', label: 'Marking' },
  { id: 'chat', label: 'Tutor chat' },
];

/** Which engine, model and effort a task runs with (per-task override, else the global defaults). */
export function resolveTask(task, settings = getSettings(), once) {
  const def = TASKS.find((t) => t.id === task) || { id: task };
  const t = once ? {} : settings.tasks?.[task] || {};
  const provider = once || t.provider || settings.provider;
  const fallback = {
    claude: def.light ? settings.analysisModel : settings.model,
    antigravity: (def.light && settings.agyAnalysisModel) || settings.agyModel,
    codex: (def.light && settings.codexAnalysisModel) || settings.codexModel,
  }[provider];
  return { task, provider, model: t.model || fallback || '', effort: t.effort || settings.effort || '' };
}

let modelCache = null;
/** Model choices for the Settings page: Claude aliases plus whatever `agy models` lists. */
export async function listModels() {
  if (modelCache && Date.now() - modelCache.at < 10 * 60 * 1000) return modelCache.data;
  const claude = [
    { id: 'opus', label: 'Opus (latest)' }, { id: 'sonnet', label: 'Sonnet (latest)' }, { id: 'haiku', label: 'Haiku (latest)' }, { id: 'fable', label: 'Fable (latest)' },
    { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' }, { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' }, { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' }, { id: 'claude-fable-5-2', label: 'Claude Fable 5.2' },
  ];
  let antigravity = [];
  const exe = resolveAgyPath(getSettings().agyPath);
  if (exe) {
    antigravity = await new Promise((resolve) => execFile(exe, ['models'], { timeout: 30000, windowsHide: true }, (e, out) => {
      resolve(String(out || '').split(/\r?\n/).map((l) => l.split('\t')).filter((p) => p.length >= 2 && /^[A-Za-z0-9._-]+$/.test(p[0].trim())).map(([id, label]) => ({ id: id.trim(), label: label.trim() })));
    }));
  }
  modelCache = { at: Date.now(), data: { claude, antigravity, agyFound: !!exe } };
  return modelCache.data;
}

const MAX_CONCURRENT = 3;
let active = 0;
const waiters = [];
async function acquire() {
  if (active < MAX_CONCURRENT) { active++; return; }
  await new Promise((r) => waiters.push(r));
  active++;
}
function release() { active--; const w = waiters.shift(); if (w) w(); }

const promptCache = new Map();
export function prompt(name) {
  if (!promptCache.has(name)) promptCache.set(name, fs.readFileSync(path.join(ROOT, 'server', 'prompts', `${name}.md`), 'utf8'));
  return promptCache.get(name);
}

function baseSystem(settings) {
  return `${prompt('base')}\n\n${settings.capability === 'readonly' ? prompt('tools-readonly') : prompt('tools-full')}`;
}

const engines = {
  claude: { name: 'Claude Code', run: runClaude, find: s => resolveClaudePath(s.claudePath) },
  antigravity: { name: 'Antigravity', run: runAntigravity, find: s => resolveAgyPath(s.agyPath) },
  codex: { name: 'Codex', run: runCodex, find: s => resolveCodexPath(s.codexPath) },
};

/**
 * @param {{system:string, prompt:string, schema?:object, cwd:string, sessionId?:string, resume?:string,
 *          onEvent?:Function, timeoutMs?:number, task:string}} o   task: one of TASKS (picks engine/model/effort)
 */
export async function run(o) {
  const settings = getSettings();
  const r = resolveTask(o.task, settings, o.providerOnce);
  const system = o.system ? `${baseSystem(settings)}\n\n${o.system}` : baseSystem(settings);
  const timeoutMs = o.timeoutMs ?? (settings.capability === 'readonly' ? 6 : 12) * 60 * 1000;
  const progress = msg => o.onEvent?.({ type: 'progress', msg });
  const preview = o.onPreview && createPreview(o.task, o.onPreview, progress);
  const call = () => usage.run({provider:r.provider,task:o.usageTask || r.task}, () => engines[r.provider].run({ ...o, preview, system, settings: { ...settings, effort: r.effort }, model: r.model || undefined, timeoutMs }));
  if (active >= MAX_CONCURRENT) progress('Waiting for an available tutor');
  await acquire();
  try {
    progress(engines[r.provider].name + ' is working on ' + ({ lesson: 'your lesson', grade: 'your answer', chat: 'your question', hint: 'your hint', generate: 'a practice question', template: 'the answer space', map: 'the document', organise: 'the course outline', classify: 'the course files' }[o.task] || 'the request'));
    try {
      return await call();
    } catch (e) {
      if (e.kind === 'schema' && !o.resume) {
        preview?.reset();
        o.onEvent?.({ type: 'progress', msg: 'Retrying: the answer did not match the expected format.' });
        return await call();
      }
      throw e;
    }
  } finally {
    preview?.close();
    release();
  }
}

export async function preflight(testConnection = false) {
  const settings = getSettings();
  const { name, find, run } = engines[settings.provider];
  const exe = find(settings);
  if (!exe) return { ok: false, provider: settings.provider, name, kind: 'not_found', message: `${name} executable not found.` };
  try {
    for (const t of TASKS) {
      const other = engines[resolveTask(t.id, settings).provider];
      if (other.name !== name && !other.find(settings)) {
        throw new LlmError('not_found', `${other.name} is set for "${t.label}" but its executable was not found.`);
      }
    }
    if (settings.provider === 'codex') {
      await checkCodexLogin(exe);
      return { ok: true, provider: settings.provider, name, exe, message: 'Signed in' };
    }
    if (!testConnection) return { ok: true, provider: settings.provider, name, exe, localOnly: true, message: 'Installed. Sign-in not checked.' };
    const quick = { ...settings, model: 'haiku', effort: '', capability: 'readonly' };
    const r = await usage.run({provider:settings.provider,task:'connection'},()=>run({ prompt: 'Reply with exactly: ok', system: 'Reply tersely.', cwd: ROOT, settings: quick, timeoutMs: 120000 }));
    return { ok: /ok/i.test(r.text), provider: settings.provider, name, exe, message: 'Connected' };
  } catch (e) {
    return { ok: false, provider: settings.provider, name, exe, kind: e.kind, message: e.message };
  }
}

export { LlmError };
