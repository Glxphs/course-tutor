// Tiny JSON-file store. Everything lives under data/.
import { completionEndpoint } from './llm/apiEndpoint.js';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// COURSE_TUTOR_DATA moves your courses elsewhere (the installed app keeps them in your user profile).
export const DATA = process.env.COURSE_TUTOR_DATA ? path.resolve(process.env.COURSE_TUTOR_DATA) : path.join(ROOT, 'data');
export const COURSES = path.join(DATA, 'courses');
fs.mkdirSync(COURSES, { recursive: true });

/**
 * Read a JSON file. A missing file gives `fallback`. A file that exists but cannot be parsed is copied to
 * `<file>.damaged` first, so a later save cannot destroy the only copy. With `strict`, a damaged or unreadable
 * file throws instead of returning the fallback: use it for data the app saves back after reading.
 */
export function readJson(file, fallback, { strict = false } = {}) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (error) {
    if (error.code === 'ENOENT' || !strict) return fallback;
    throw error;
  }
  try { return JSON.parse(text); } catch {
    const backup = `${file}.damaged`;
    try { fs.copyFileSync(file, backup, fs.constants.COPYFILE_EXCL); console.error(`[store] Could not parse ${file}. Saved a copy as ${path.basename(backup)}.`); }
    catch { /* A copy from an earlier read already exists. */ }
    if (strict) throw Object.assign(new Error(`${path.basename(file)} is damaged, so it was left unchanged. A copy is saved as ${path.basename(backup)} in the course folder.`), { status: 500, kind: 'damaged' });
    return fallback;
  }
}
export function writeJson(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), { mode: file === SETTINGS_FILE ? 0o600 : 0o666 });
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
  apiEndpoint: '', apiModel: '', apiAnalysisModel: '', apiEffort: '',
  bankTemplates: 'on',
  tasks: {},
};
export const PROVIDERS = ['claude', 'antigravity', 'codex', 'api'];
const API_MODEL_RE = /^[A-Za-z0-9._:/+@-]{1,200}$/;
export const TASK_IDS = ['classify', 'map', 'organise', 'lesson', 'generate', 'template', 'hint', 'grade', 'chat'];
const MODEL_RE = /^[A-Za-z0-9._\[\]-]{0,80}$/;
const EFFORTS = ['', 'low', 'medium', 'high', 'xhigh', 'max'];
const API_EFFORTS = [...EFFORTS, 'none', 'minimal'];
export const validEffort = (provider, value) => (provider === 'api' ? API_EFFORTS : EFFORTS).includes(value);
export function getSettings() {
  const { apiKey, ...publicSettings } = readJson(SETTINGS_FILE, {});
  return { ...DEFAULT_SETTINGS, ...publicSettings, apiKeyConfigured: !!apiKey };
}
export function apiKeyFor(endpoint) {
  const saved = readJson(SETTINGS_FILE, {});
  return saved.apiEndpoint === endpoint ? saved.apiKey : undefined;
}
export function saveSettings(patch) {
  const previous = getSettings();
  const allowed = {};
  for (const k of Object.keys(DEFAULT_SETTINGS)) if (k in patch && k !== 'tasks') allowed[k] = String(patch[k] ?? '');
  if ('apiEndpoint' in allowed) allowed.apiEndpoint = allowed.apiEndpoint.trim() ? completionEndpoint(allowed.apiEndpoint) : '';
  for (const k of ['apiModel', 'apiAnalysisModel']) {
    if (!(k in allowed)) continue;
    allowed[k] = allowed[k].trim();
    if (allowed[k] && !API_MODEL_RE.test(allowed[k])) throw Object.assign(new Error('Enter a valid API model ID.'), { kind: 'bad_request' });
  }
  if (patch.tasks && typeof patch.tasks === 'object') {
    const tasks = { ...previous.tasks };
    for (const [id, t] of Object.entries(patch.tasks)) {
      if (!TASK_IDS.includes(id) || !t || typeof t !== 'object') continue;
      const provider = PROVIDERS.includes(t.provider) ? t.provider : '';
      const engine = provider || allowed.provider || previous.provider;
      const pattern = engine === 'api' ? API_MODEL_RE : MODEL_RE;
      const model = pattern.test(String(t.model ?? '')) ? String(t.model ?? '') : '';
      const effort = validEffort(engine, t.effort) ? t.effort : '';
      if (provider || model || effort) tasks[id] = { provider, model, effort }; else delete tasks[id];
    }
    allowed.tasks = tasks;
  }
  if (allowed.bankTemplates && !['on', 'off'].includes(allowed.bankTemplates)) delete allowed.bankTemplates;
  if (allowed.authMode && !['subscription', 'apikey'].includes(allowed.authMode)) delete allowed.authMode;
  if (!PROVIDERS.includes(allowed.provider)) delete allowed.provider;
  if (allowed.capability && !['full', 'readonly'].includes(allowed.capability)) delete allowed.capability;
  for (const k of ['model', 'analysisModel', 'agyModel', 'agyAnalysisModel', 'codexModel', 'codexAnalysisModel']) if (allowed[k] && !MODEL_RE.test(allowed[k])) delete allowed[k];
  if (allowed.effort && !EFFORTS.includes(allowed.effort)) delete allowed.effort;
  if (allowed.apiEffort && !API_EFFORTS.includes(allowed.apiEffort)) delete allowed.apiEffort;
  const { apiKeyConfigured, ...settings } = { ...previous, ...allowed };
  const key = 'apiKey' in patch ? String(patch.apiKey ?? '').trim() : apiKeyFor(settings.apiEndpoint);
  if (key && (!settings.apiEndpoint || !/^[!-~]{1,4096}$/.test(key))) {
    throw Object.assign(new Error('Enter the endpoint and a valid API key.'), { kind: 'bad_request' });
  }
  writeJson(SETTINGS_FILE, key ? { ...settings, apiKey: key } : settings);
  return { ...settings, apiKeyConfigured: !!key };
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

// ---------- deleted courses ----------
// Deleting a course moves its folder to data/trash/courses/<id>. It can be restored for 30 days, like removed files.
export const COURSE_TRASH = path.join(DATA, 'trash', 'courses');
const COURSE_RETENTION_MS = 30 * 86400000;
const conflict = (message) => Object.assign(new Error(message), { status: 409 });
const trashedDir = (id) => { if (!safeId(id)) throw new Error('bad course id'); return path.join(COURSE_TRASH, id); };

export function trashCourse(id) {
  const dest = trashedDir(id);
  fs.mkdirSync(COURSE_TRASH, { recursive: true });
  fs.rmSync(dest, { recursive: true, force: true });
  try { fs.renameSync(courseDir(id), dest); }
  catch (error) { throw conflict(`Could not move the course to Recently deleted (${error.code || error.message}). Close any open course files and try again.`); }
  writeJson(path.join(dest, 'deleted.json'), { at: new Date().toISOString() });
}

export function listTrashedCourses() {
  let names = [];
  try { names = fs.readdirSync(COURSE_TRASH, { withFileTypes: true }).filter((d) => d.isDirectory() && safeId(d.name)).map((d) => d.name); } catch { return []; }
  const list = [];
  for (const id of names) {
    const dir = trashedDir(id);
    const at = readJson(path.join(dir, 'deleted.json'), null)?.at;
    const deletedAt = Date.parse(at) || fs.statSync(dir).mtimeMs;
    if (deletedAt + COURSE_RETENTION_MS < Date.now()) { fs.rmSync(dir, { recursive: true, force: true }); continue; }
    const c = readJson(path.join(dir, 'course.json'), null);
    list.push({ id, name: c?.name || 'Untitled course', docs: c?.docs?.length || 0, deletedAt: new Date(deletedAt).toISOString(), expiresAt: new Date(deletedAt + COURSE_RETENTION_MS).toISOString() });
  }
  return list.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
}

export function restoreCourse(id) {
  const src = trashedDir(id);
  if (!fs.existsSync(src)) throw Object.assign(new Error('This course is no longer in Recently deleted.'), { status: 404 });
  if (fs.existsSync(courseDir(id))) throw conflict('A course with this ID already exists.');
  try { fs.renameSync(src, courseDir(id)); }
  catch (error) { throw conflict(`Could not restore the course (${error.code || error.message}). Try again.`); }
  fs.rmSync(coursePath(id, 'deleted.json'), { force: true });
  return getCourse(id);
}

export const getTopics = (id) => readJson(coursePath(id, 'topics.json'), null);
export const getBank = (id) => readJson(coursePath(id, 'question-bank.json'), []);
export const getStyleGuide = (id) => { try { return fs.readFileSync(coursePath(id, 'style-guide.md'), 'utf8'); } catch { return ''; } };

export function pageText(courseId, docId, n) {
  try { return fs.readFileSync(coursePath(courseId, 'docs', docId, 'pages', `${String(n).padStart(3, '0')}.txt`), 'utf8'); } catch { return ''; }
}
export const pageImageRel = (docId, n) => `docs/${docId}/pages/${String(n).padStart(3, '0')}.png`;

// ---------- progress ----------
const emptyProgress = () => ({ subtopics: {}, chapters: {}, bank: {}, adaptive: {}, history: [], last: null });
// Strict: progress is read, changed and saved back, so a damaged file must never be replaced by empty progress.
export const getProgress = (id) => ({ ...emptyProgress(), ...readJson(coursePath(id, 'progress.json'), {}, { strict: true }) });
export const emptyCourseProgress = emptyProgress;
export const saveProgress = (id, p) => writeJson(coursePath(id, 'progress.json'), p);
