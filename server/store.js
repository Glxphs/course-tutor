// Tiny JSON-file store. Everything lives under data/.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA = path.join(ROOT, 'data');
export const COURSES = path.join(DATA, 'courses');
fs.mkdirSync(COURSES, { recursive: true });

export function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
export function writeJson(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
    // Windows readers can briefly deny replacement of an existing checkpoint.
    for (let attempt=0; ; attempt++) {
      try { fs.renameSync(tmp,file); return; }
      catch (error) {
        if (process.platform!=='win32' || !['EPERM','EBUSY','EACCES'].includes(error.code) || attempt>=4) throw error;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,5*2**attempt);
      }
    }
  } catch (error) {
    try { fs.rmSync(tmp,{force:true}); } catch { /* Preserve the original error. */ }
    throw error;
  }
}
export const newId = (prefix = '') => prefix + crypto.randomBytes(5).toString('hex');
export const safeId = (s) => /^[A-Za-z0-9_-]{1,64}$/.test(String(s || ''));

// ---------- settings ----------
const SETTINGS_FILE = path.join(DATA, 'settings.json');
const DEFAULT_SETTINGS = {
  provider: 'claude', capability: 'full',
  model: 'opus', analysisModel: 'sonnet', effort: '', authMode: 'subscription', claudePath: '',
  agyModel: '', agyAnalysisModel: '', agyPath: '',
  codexModel: '', codexAnalysisModel: '', codexPath: '',
  bankTemplates: 'on',
  tasks: {},
};
export const TASK_IDS = ['classify', 'map', 'organise', 'lesson', 'generate', 'template', 'hint', 'grade', 'chat'];
const MODEL_RE = /^[A-Za-z0-9._\[\]-]{0,80}$/;
const EFFORTS = ['', 'low', 'medium', 'high', 'xhigh', 'max'];
export const getSettings = () => ({ ...DEFAULT_SETTINGS, ...readJson(SETTINGS_FILE, {}) });
export function saveSettings(patch) {
  const allowed = {};
  for (const k of Object.keys(DEFAULT_SETTINGS)) if (k in patch && k !== 'tasks') allowed[k] = String(patch[k] ?? '');
  if (patch.tasks && typeof patch.tasks === 'object') {
    const tasks = { ...(getSettings().tasks || {}) };
    for (const [id, t] of Object.entries(patch.tasks)) {
      if (!TASK_IDS.includes(id) || !t || typeof t !== 'object') continue;
      const provider = ['claude', 'antigravity', 'codex'].includes(t.provider) ? t.provider : '';
      const model = MODEL_RE.test(String(t.model ?? '')) ? String(t.model ?? '') : '';
      const effort = EFFORTS.includes(t.effort) ? t.effort : '';
      if (provider || model || effort) tasks[id] = { provider, model, effort }; else delete tasks[id];
    }
    allowed.tasks = tasks;
  }
  if (allowed.bankTemplates && !['on', 'off'].includes(allowed.bankTemplates)) delete allowed.bankTemplates;
  if (allowed.authMode && !['subscription', 'apikey'].includes(allowed.authMode)) delete allowed.authMode;
  if (!['claude', 'antigravity', 'codex'].includes(allowed.provider)) delete allowed.provider;
  if (allowed.capability && !['full', 'readonly'].includes(allowed.capability)) delete allowed.capability;
  for (const k of ['model', 'analysisModel', 'agyModel', 'agyAnalysisModel', 'codexModel', 'codexAnalysisModel']) if (allowed[k] && !MODEL_RE.test(allowed[k])) delete allowed[k];
  if (allowed.effort && !EFFORTS.includes(allowed.effort)) delete allowed.effort;
  const s = { ...getSettings(), ...allowed };
  writeJson(SETTINGS_FILE, s);
  return s;
}

// ---------- courses ----------
export const courseDir = (id) => { if (!safeId(id)) throw new Error('bad course id'); return path.join(COURSES, id); };
export const coursePath = (id, ...p) => path.join(courseDir(id), ...p);

export function listCourses() {
  return fs.readdirSync(COURSES, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => readJson(path.join(COURSES, d.name, 'course.json'), null))
    .filter(Boolean)
    .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
}
export const getCourse = (id) => readJson(coursePath(id, 'course.json'), null);
export function saveCourse(c) { c.updatedAt = new Date().toISOString(); writeJson(coursePath(c.id, 'course.json'), c); return c; }
export function createCourse(name) {
  const c = { id: newId('c'), name: String(name || 'Untitled course').slice(0, 120), createdAt: new Date().toISOString(), docs: [], selectedChapters: [], analysis: { status: 'none' } };
  fs.mkdirSync(courseDir(c.id), { recursive: true });
  return saveCourse(c);
}
export function deleteCourse(id) { fs.rmSync(courseDir(id), { recursive: true, force: true }); }

export const getTopics = (id) => readJson(coursePath(id, 'topics.json'), null);
export const getBank = (id) => readJson(coursePath(id, 'question-bank.json'), []);
export const getStyleGuide = (id) => { try { return fs.readFileSync(coursePath(id, 'style-guide.md'), 'utf8'); } catch { return ''; } };

export function pageText(courseId, docId, n) {
  try { return fs.readFileSync(coursePath(courseId, 'docs', docId, 'pages', `${String(n).padStart(3, '0')}.txt`), 'utf8'); } catch { return ''; }
}
export const pageImageRel = (docId, n) => `docs/${docId}/pages/${String(n).padStart(3, '0')}.png`;

// ---------- progress ----------
const emptyProgress = () => ({ subtopics: {}, chapters: {}, bank: {}, adaptive: {}, history: [], last: null });
export const getProgress = (id) => ({ ...emptyProgress(), ...readJson(coursePath(id, 'progress.json'), {}) });
export const saveProgress = (id, p) => writeJson(coursePath(id, 'progress.json'), p);
