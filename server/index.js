// Course Tutor server. Binds to 127.0.0.1 only: a personal, single-user app.
import express from 'express';
import { courseMastery } from '../web/src/lib/mastery.js';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { exec } from 'node:child_process';
import {
  PROVIDERS, ROOT, getSettings, saveSettings, listCourses, getCourse, saveCourse, createCourse,
  coursePath, getTopics, getBank, getProgress, safeId, newId, readJson, writeJson, getStyleGuide, emptyCourseProgress,
  trashCourse, listTrashedCourses, restoreCourse,
} from './store.js';
import { startJob, getJob, cancelJob, sseHandler, runningJobs, studyActivity } from './jobs.js';
import { preflight, TASKS, listModels, resolveTask, run } from './llm/provider.js';
import { analyzeCourse } from './pipeline/analyze.js';
import { quizRoutes, prepareLessonQuizzes } from './pipeline/quiz.js';
import { sessionAccess, sessionRoutes } from './sessionRoutes.js';
import { evidenceRoutes } from './evidence.js';
import { plannerRoutes } from './planner.js';
import { studyRoutes } from './studyTools.js';
import { recoveryRoutes, trashMaterials } from './materialRecovery.js';
import { usage } from './llm/usage.js';
import { dismissGrade, dismissHint, transcribe } from './pipeline/items.js';
import { figurePath } from './pipeline/sessionItems.js';
import { ensureLesson, lessonPublic, nextSubtopic, getItem, publicItem, startHint, startGrade, startChat, generateQuestion, parseRef, ensureBankTemplate } from './pipeline/items.js';

const PORT = Number(process.env.PORT || 5178);
const HOST = '127.0.0.1';
const app = express();
const LOCAL_ORIGIN = new RegExp(`^http://(127\\.0\\.0\\.1|localhost|\\[::1\\]):${PORT}$`);

// --- loopback-only, DNS-rebinding and cross-site guard ---
app.use((req, res, next) => {
  const ra = req.socket.remoteAddress || '';
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ra)) return res.status(403).end('Local access only');
  const host = (req.headers.host || '').toLowerCase();
  if (!new RegExp(`^(127\\.0\\.0\\.1|localhost|\\[::1\\]):${PORT}$`).test(host)) return res.status(403).end('Bad host');
  // Another website open in the browser can still send simple requests to this port. The API only answers
  // the app's own pages. Opening the app itself from a link elsewhere stays allowed.
  if (req.path.startsWith('/api/')) {
    const site = req.headers['sec-fetch-site'];
    if (site && site !== 'same-origin' && site !== 'none') return res.status(403).end('Cross-site request refused');
    const origin = req.headers.origin;
    if (origin && !LOCAL_ORIGIN.test(origin)) return res.status(403).end('Cross-site request refused');
  }
  next();
});
app.use(express.json({ limit: '40mb' }));

const wrap = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (e) {
    const status = e.kind === 'bad_request' ? 400 : e.status || 500;
    res.status(status).json({ error: e.message, kind: e.kind || 'failed' });
  }
};
const bad = (msg) => Object.assign(new Error(msg), { kind: 'bad_request' });
function course(req) {
  if (!safeId(req.params.id)) throw bad('bad course id');
  const c = getCourse(req.params.id);
  if (!c) throw Object.assign(new Error('Course not found'), { status: 404 });
  return c;
}
const job = (res, meta, fn) => { const j = startJob(meta, fn); res.json({ jobId: j.id }); };
quizRoutes(app, { wrap, course, job });
sessionRoutes(app, { wrap, course, job });
evidenceRoutes(app, { wrap, course, job });
plannerRoutes(app, { wrap, course, job });
studyRoutes(app, { wrap, course, job });
recoveryRoutes(app, { wrap, course, editableMaterials });

// --- status & settings ---
let status = { ok: false, message: 'Checking…', checking: true };
let statusVersion = 0;
async function refreshStatus(testConnection = false) {
  const version = ++statusVersion;
  status = { checking: true };
  const result = await preflight(testConnection);
  if (version === statusVersion) status = { ...result, checking: false, at: Date.now() };
  return status;
}
app.get('/api/status', (req, res) => res.json(status));
app.post('/api/status/refresh', wrap(async (req, res) => res.json(await refreshStatus(true))));
app.get('/api/settings', (req, res) => { const s = getSettings(); res.json({ ...s, apiKeyPresent: !!process.env.ANTHROPIC_API_KEY, taskList: TASKS.map((t) => ({ ...t, effective: resolveTask(t.id, s) })) }); });
app.get('/api/models', wrap(async (req, res) => res.json(await listModels())));
app.put('/api/settings', wrap(async (req, res) => {
  const previous = getSettings();
  const s = saveSettings(req.body || {});
  const connectionChanged = ['provider','authMode','claudePath','codexPath','agyPath','apiEndpoint','apiModel','apiAnalysisModel','apiEffort'].some(k=>s[k]!==previous[k])
    || Object.hasOwn(req.body || {}, 'apiKey') || !!req.body?.tasks;
  if (connectionChanged && process.env.SKIP_AI_PREFLIGHT !== '1') void refreshStatus();
  res.json({ ...s, apiKeyPresent: !!process.env.ANTHROPIC_API_KEY, taskList: TASKS.map((t) => ({ ...t, effective: resolveTask(t.id, s) })) });
}));
app.get('/api/ai-usage',wrap(async (_,res)=>res.json(usage.summary())));
app.put('/api/ai-usage',wrap(async (req,res)=>{
  usage.configure(req.body || {});
  res.json(usage.summary());
}));

// --- courses ---
function courseSummary(c) {
  const topics = getTopics(c.id);
  let p;
  try { p = getProgress(c.id); } catch { p = emptyCourseProgress(); } // one damaged file shouldn't hide every course
  const subs = topics?.chapters.flatMap((ch) => ch.subtopics) || [];
  const learned = subs.filter((s) => p.subtopics[s.id]?.learned).length;
  const { score, scores } = courseMastery(topics?.chapters || [], p);
  const outline = (topics?.chapters || []).map(ch => ({
    id: ch.id, title: ch.title, total: ch.subtopics.length,
    learned: ch.subtopics.filter(s => p.subtopics[s.id]?.learned).length,
    next: (ch.subtopics.find(s => !p.subtopics[s.id]?.learned) || ch.subtopics[0])?.id,
    current: ch.subtopics.some(s => p.last?.path?.split('?')[0] === `/c/${c.id}/learn/${s.id}`)
      || ['gen','bank'].some(mode => p.last?.path?.split('?')[0] === `/c/${c.id}/${mode}/${ch.id}`),
    mastery: scores.get(ch.id), attempts: p.chapters[ch.id]?.attempts || 0,
  }));
  return { id: c.id, name: c.name, updatedAt: c.updatedAt, docs: c.docs.length, analysis: c.analysis, outline, chapters: outline.length, subtopics: subs.length, learned, mastery: score, last: p.last };
}
app.get('/api/courses', wrap(async (req, res) => res.json(listCourses().map(courseSummary))));
app.post('/api/courses', wrap(async (req, res) => res.json(createCourse(req.body?.name))));
app.get('/api/courses/:id', wrap(async (req, res) => {
  const c = course(req);
  const bank = getBank(c.id);
  const running = runningJobs((j) => j.courseId === c.id && j.type === 'analyze')[0];
  res.json({
    course: c, topics: getTopics(c.id), progress: getProgress(c.id), hasStyleGuide: !!getStyleGuide(c.id),
    bankStats: bank.reduce((acc, q) => { if (q.chapterId) acc[q.chapterId] = (acc[q.chapterId] || 0) + 1; return acc; }, {}),
    analyzeJobId: running?.id || null,
  });
}));
app.patch('/api/courses/:id', wrap(async (req, res) => {
  const c = course(req);
  if (typeof req.body?.name === 'string') {
    const name = req.body.name.trim().slice(0, 120);
    if (!name) throw bad('Enter a course name.');
    c.name = name;
  }
  if (Array.isArray(req.body?.selectedChapters)) c.selectedChapters = req.body.selectedChapters.filter((x) => typeof x === 'string').slice(0, 100);
  res.json(saveCourse(c));
}));
app.delete('/api/courses/:id', wrap(async (req, res) => {
  const c = course(req);
  if (runningJobs((j) => j.courseId === c.id).length) {
    throw Object.assign(new Error('This course has tasks running. Wait for them to finish, or stop them, then delete it.'), { status: 409 });
  }
  trashCourse(c.id);
  res.json({ ok: true });
}));
app.get('/api/trash/courses', wrap(async (req, res) => res.json(listTrashedCourses())));
app.post('/api/trash/courses/:id/restore', wrap(async (req, res) => {
  if (!safeId(req.params.id)) throw bad('bad course id');
  res.json(restoreCourse(req.params.id));
}));
app.get('/api/courses/:id/style-guide', wrap(async (req, res) => { course(req); res.json({ md: getStyleGuide(req.params.id), anchor: getTopics(req.params.id)?.difficultyAnchor || '' }); }));

// progress "continue where I left off"
app.put('/api/courses/:id/last', wrap(async (req, res) => {
  const c = course(req);
  const p = getProgress(c.id);
  p.last = { path: String(req.body?.path || '').slice(0, 300), label: String(req.body?.label || '').slice(0, 200), at: new Date().toISOString() };
  writeJson(coursePath(c.id, 'progress.json'), p);
  res.json(p.last);
}));

// --- documents ---
const KINDS = ['auto', 'slides', 'notes', 'exercises', 'paper', 'scheme', 'other'];
function docMeta(body, existing = {}) {
  const d = { ...existing };
  if (body.name != null) d.name = String(body.name).slice(0, 200);
  if (body.kind != null) { if (!KINDS.includes(body.kind)) throw bad('bad kind'); d.kind = body.kind; d.autoKind = false; }
  if (body.year !== undefined) d.year = body.year ? Number(body.year) || null : null;
  if (body.paperOf !== undefined) d.paperOf = body.paperOf && safeId(body.paperOf) ? body.paperOf : null;
  return d;
}
function editableMaterials(req) {
  const c = course(req);
  if (runningJobs(j => j.type === 'analyze' && j.courseId === c.id).length) {
    throw Object.assign(new Error('Wait for course analysis to finish before changing files.'), { status: 409 });
  }
  return c;
}

app.post('/api/courses/:id/docs', wrap(async (req, res) => {
  const c = editableMaterials(req);
  const pageCount = Number(req.body?.pageCount);
  if (!Number.isInteger(pageCount) || pageCount < 1 || pageCount > 600) throw bad('pageCount 1-600');
  const doc = { id: newId('d'), ...docMeta(req.body || {}), pageCount, status: 'uploading', hash: String(req.body?.hash || '').slice(0, 80), uploadedAt: new Date().toISOString(), textOnly: !!req.body?.textOnly, format: String(req.body?.format || 'pdf').slice(0, 20) };
  if (!doc.kind) doc.kind = 'auto';
  if (doc.hash) {
    const match = c.docs.find(d => d.hash === doc.hash);
    if (match) {
      const message = match.status === 'ready' ? 'Already uploaded as ' + match.name : 'An incomplete upload exists for ' + match.name + '. Remove it before retrying.';
      return res.status(409).json({ kind: match.status === 'ready' ? 'duplicate' : 'incomplete', error: message });
    }
  }
  c.docs.push(doc);
  saveCourse(c);
  res.json(doc);
}));
app.put('/api/courses/:id/docs/:docId/pages/:n', wrap(async (req, res) => {
  const c = editableMaterials(req);
  const doc = c.docs.find((d) => d.id === req.params.docId);
  const n = Number(req.params.n);
  if (!doc || doc.status !== 'uploading' || !Number.isInteger(n) || n < 1 || n > doc.pageCount) throw bad('bad doc/page');
  const dir = coursePath(c.id, 'docs', doc.id, 'pages');
  fs.mkdirSync(dir, { recursive: true });
  const base = path.join(dir, String(n).padStart(3, '0'));
  if (!doc.textOnly) {
    const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(req.body?.image || ''));
    if (!m) throw bad('image must be a PNG data URL');
    fs.writeFileSync(`${base}.png`, Buffer.from(m[1], 'base64'));
  }
  fs.writeFileSync(`${base}.txt`, String(req.body?.text || '').slice(0, 100000));
  res.json({ ok: true });
}));
app.post('/api/courses/:id/docs/:docId/complete', wrap(async (req, res) => {
  const c = editableMaterials(req);
  const doc = c.docs.find((d) => d.id === req.params.docId);
  if (!doc) throw bad('no such doc');
  const dir = coursePath(c.id, 'docs', doc.id, 'pages');
  const missing = [];
  for (let n = 1; n <= doc.pageCount; n++) if (!fs.existsSync(path.join(dir, `${String(n).padStart(3, '0')}.${doc.textOnly ? 'txt' : 'png'}`))) missing.push(n);
  if (missing.length) throw bad(`missing pages ${missing.slice(0, 10).join(',')}`);
  if (!doc.hash) doc.hash = crypto.randomUUID();
  doc.status = 'ready';
  res.json(saveCourse(c).docs.find((d) => d.id === doc.id));
}));
app.patch('/api/courses/:id/docs/:docId', wrap(async (req, res) => {
  const c = editableMaterials(req);
  const i = c.docs.findIndex((d) => d.id === req.params.docId);
  if (i < 0) throw bad('no such doc');
  const before = c.docs[i];
  c.docs[i] = docMeta(req.body || {}, before);
  if (before.kind !== c.docs[i].kind || before.paperOf !== c.docs[i].paperOf || before.year !== c.docs[i].year) {
    // Invalidate analysis without changing the fingerprint of the original bytes.
    fs.rmSync(coursePath(c.id, 'analysis', 'doc-' + before.id + '.json'), { force: true });
  }
  res.json(saveCourse(c).docs[i]);
}));
function removeMaterials(c, docs) {
  return trashMaterials(c,docs);
}
app.delete('/api/courses/:id/docs/:docId', wrap(async (req, res) => {
  const c = editableMaterials(req);
  const doc = c.docs.find(d => d.id === req.params.docId);
  if (!doc) throw bad('no such document');
  res.json(removeMaterials(c, [doc]));
}));
app.delete('/api/courses/:id/docs', wrap(async (req, res) => {
  const c = editableMaterials(req);
  const ids = req.body?.docIds;
  if (!Array.isArray(ids) || ids.length !== c.docs.length || c.docs.some(d => !ids.includes(d.id))) {
    return res.status(409).json({ error: 'The file list changed. Review the current files before deleting them.' });
  }
  res.json(removeMaterials(c, c.docs));
}));
app.get('/api/courses/:id/docs/:docId/pages/:file', wrap(async (req, res) => {
  const c = course(req);
  const m = /^(\d{1,3})\.png$/.exec(req.params.file);
  if (!safeId(req.params.docId) || !m) throw bad('bad page');
  const f = coursePath(c.id, 'docs', req.params.docId, 'pages', `${m[1].padStart(3, '0')}.png`);
  if (!fs.existsSync(f)) return res.status(404).end();
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.sendFile(f);
}));

// figures the tutor generated (full mode) under <course>/media/
const MEDIA_TYPES = { '.png': 'image/png', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
app.get('/api/courses/:id/media/:file', wrap(async (req, res) => {
  const c = course(req);
  const f = req.params.file;
  if (!/^[A-Za-z0-9._-]{1,120}$/.test(f) || f.includes('..') || !MEDIA_TYPES[path.extname(f).toLowerCase()]) throw bad('bad file');
  const full = coursePath(c.id, 'media', f);
  if (!fs.existsSync(full)) return res.status(404).end();
  res.setHeader('Content-Type', MEDIA_TYPES[path.extname(f).toLowerCase()]);
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.sendFile(full);
}));

// --- analysis ---
app.get('/api/active-analyses', wrap(async (_, res) => {
  res.json(runningJobs(j => j.type === 'analyze').map(j => ({ courseId: j.courseId, name: getCourse(j.courseId)?.name, jobId: j.id })));
}));
app.post('/api/courses/:id/analyze', wrap(async (req, res) => {
  const c = course(req);
  const running = runningJobs((j) => j.courseId === c.id && j.type === 'analyze')[0];
  if (running) return res.json({ jobId: running.id });
  if (c.docs.some(d => d.status === 'uploading')) throw bad('Finish or remove incomplete uploads first.');
  if (!c.docs.length) throw bad('Upload at least one file first.');
  const selected = req.body?.selected ?? [];
  if (!Array.isArray(selected) || selected.some(id => !safeId(id) || !c.docs.some(d => d.id === id && d.status === 'ready'))) throw bad('Invalid file selection');
  const once = req.body?.providerOnce;
  if (once !== undefined && !PROVIDERS.includes(once)) throw bad('Unknown provider');
  job(res, { type: 'analyze', courseId: c.id }, (ctx) => analyzeCourse(c.id, {...ctx,trackUsage:true}, selected, options=>run({...options,providerOnce:once})));
}));

// --- lessons ---
app.get('/api/courses/:id/lessons/:subId', wrap(async (req, res) => {
  const c = course(req);
  const l = lessonPublic(c.id, req.params.subId);
  if (!l) return res.status(404).json({ error: 'not generated' });
  res.json({ ...l, next: nextSubtopic(c.id, req.params.subId) });
}));
app.post(['/api/courses/:id/lessons/:subId', '/api/courses/:id/lessons/:subId/prefetch'], wrap(async (req, res) => {
  const c = course(req);
  const { subId } = req.params;
  const [existing] = runningJobs(j => j.type === 'lesson' && j.courseId === c.id && j.subId === subId);
  if (existing) return res.json({ jobId: existing.id });
  // A prefetch is the app preparing the next lesson by itself; its failure should not raise an alert.
  job(res, { type: 'lesson', courseId: c.id, subId, automatic: req.path.endsWith('/prefetch') }, async (ctx) => {
    const l = await ensureLesson(c.id, subId, ctx);
    if (req.body?.prepareQuizzes === true && l?.tutorialMd?.trim()) {
      ctx.progress('Reading ready. Preparing part checks and the lesson quiz');
      prepareLessonQuizzes(c.id,subId);
    }
    return { ...l, next: nextSubtopic(c.id, subId) };
  });
}));

// --- items (exercise / bank / generated) ---
const itemOf = (c, ref) => { parseRef(ref); const it = getItem(c.id, ref); if (!it) throw Object.assign(new Error('Question not found'), { status: 404 }); return it; };
const reportsFile = id => coursePath(id,'reports.json');
app.get('/api/courses/:id/reports',wrap(async(req,res)=>{
  res.json(readJson(reportsFile(course(req).id),[]));
}));
app.put('/api/courses/:id/reports/:ref',wrap(async(req,res)=>{
  const c=course(req);
  const ref=req.params.ref;
  const item=itemOf(c,ref);
  const {reason,detail}=req.body || {};
  if (!['Unclear wording','Missing information','Incorrect solution','Wrong topic','Other'].includes(reason) || typeof detail!=='string' || detail.length>2000) throw bad('Invalid report.');
  const file=reportsFile(c.id);
  const report={ref,reason,detail:detail.trim(),prompt:item.promptMd,created:Date.now()};
  writeJson(file,[report,...readJson(file,[]).filter(r=>r.ref!==ref)]);
  res.json(report);
}));
app.delete('/api/courses/:id/reports/:ref',wrap(async(req,res)=>{
  const file=reportsFile(course(req).id);
  writeJson(file,readJson(file,[]).filter(r=>r.ref!==req.params.ref));
  res.json({ok:true});
}));
app.use('/api/courses/:id/items/:ref', (req, res, next) => {
  try {
    req.practice = sessionAccess(course(req).id, req.params.ref, req.method === 'GET' ? 'read' : req.path.slice(1));
    next();
  } catch (e) { res.status(400).json({ error: e.message, kind: 'bad_request' }); }
});
app.get('/api/courses/:id/items/:ref', wrap(async (req, res) => {
  const c = course(req);
  const item = publicItem(c.id, itemOf(c, req.params.ref));
  const s = req.practice;
  if (s && s.status !== 'finished') {
    if (s.settings.hide) Object.assign(item, { title: '', chapterId: '', subtopicIds: [], difficulty: undefined });
    if (s.settings.deferred) Object.assign(item, { lastGrade: null, attempts: 0 });
  }
  if (s?.status === 'finished') item.templateStatus = 'ready';
  res.json(item);
}));
app.get('/api/courses/:id/items/:ref/figures/:index',wrap(async(req,res)=>{
  const c=course(req);
  const item=itemOf(c,req.params.ref);
  const figure=item.figures?.[Number(req.params.index)];
  if (!figure?.asset) return res.sendStatus(404);
  res.sendFile(coursePath(c.id,figurePath(figure)));
}));
function practiceQuestion(req) {
  if (!req.practice) return undefined;
  const index = req.practice.questions.findIndex(q=>q.ref===req.params.ref);
  return index < 0 ? undefined : index + 1;
}
app.post('/api/courses/:id/items/:ref/hint', wrap(async (req, res) => {
  const c = course(req); itemOf(c, req.params.ref);
  if (req.body?.dismissJobId) {
    dismissHint(c.id,req.params.ref,req.body.dismissJobId);
    return res.json({ok:true});
  }
  res.json({jobId:startHint(c.id,req.params.ref,req.body,undefined,practiceQuestion(req))});
}));
app.post('/api/courses/:id/items/:ref/transcribe', wrap(async (req, res) => {
  const c = course(req);
  if (req.practice?.settings.deferred) throw bad('Transcription unavailable during a deferred assessment.');
  job(res, { type: 'transcribe', courseId:c.id }, ctx => transcribe(c.id, req.params.ref, req.body?.images, ctx));
}));
app.post('/api/courses/:id/items/:ref/submit', wrap(async (req, res) => {
  const c = course(req); itemOf(c, req.params.ref);
  if (req.body?.dismissJobId) {
    dismissGrade(c.id,req.params.ref,req.body.dismissJobId);
    return res.json({ok:true});
  }
  res.json({jobId:startGrade(c.id,req.params.ref,req.body || {},undefined,practiceQuestion(req))});
}));
app.post('/api/courses/:id/items/:ref/chat', wrap(async (req, res) => {
  const c = course(req); itemOf(c, req.params.ref);
  res.json({jobId:startChat(c.id, req.params.ref, req.body?.message, undefined, req.body?.providerOnce, req.body?.hintAt, req.body?.viewing)});
}));
app.post('/api/courses/:id/items/:ref/template', wrap(async (req, res) => {
  const c = course(req); const it = itemOf(c, req.params.ref);
  if (it.type !== 'B') return res.json({ answerTemplateSvg: it.answerTemplateSvg || '' });
  job(res, { type: 'template', courseId: c.id }, (ctx) => ensureBankTemplate(c.id, it.bankId, ctx,it.ref));
}));
const draftFile = (c, ref) => coursePath(c.id, 'drafts', `${crypto.createHash('sha1').update(ref).digest('hex').slice(0, 16)}.json`);
app.get('/api/courses/:id/items/:ref/draft', wrap(async (req, res) => { const c = course(req); parseRef(req.params.ref); res.json(readJson(draftFile(c, req.params.ref), null)); }));
app.put('/api/courses/:id/items/:ref/draft', wrap(async (req, res) => { const c = course(req); parseRef(req.params.ref); writeJson(draftFile(c, req.params.ref), req.body); res.json({ ok: true }); }));
// The draft page: scratch ink kept apart from the answer and never marked.
const scratchFile = (c, ref) => coursePath(c.id, 'scratch', `${crypto.createHash('sha1').update(ref).digest('hex').slice(0, 16)}.json`);
app.get('/api/courses/:id/items/:ref/scratch', wrap(async (req, res) => { const c = course(req); parseRef(req.params.ref); res.json(readJson(scratchFile(c, req.params.ref), null)); }));
app.put('/api/courses/:id/items/:ref/scratch', wrap(async (req, res) => {
  const c = course(req); parseRef(req.params.ref);
  if (!req.body || !Array.isArray(req.body.strokes)) throw bad('Expected an ink page');
  writeJson(scratchFile(c, req.params.ref), req.body); res.json({ ok: true });
}));

// --- practice ---
app.get('/api/courses/:id/papers', wrap(async (req, res) => {
  const c = course(req);
  const bank = getBank(c.id);
  const p = getProgress(c.id);
  const papers = c.docs.filter((d) => d.kind === 'paper' || d.kind === 'exercises').map((d) => {
    const qs = bank.filter((q) => q.docId === d.id);
    const meta = readJson(coursePath(c.id, 'analysis', `doc-${d.id}.json`), null)?.data?.paperMeta || {};
    return { docId: d.id, kind: d.kind, name: d.name, title: meta.title || d.name, year: d.year || meta.year || null, durationMinutes: meta.durationMinutes || null, instructions: meta.instructions || '', totalMarks: qs.reduce((s, q) => s + (q.marks || 0), 0), questionCount: qs.length, attempted: qs.filter((q) => p.bank[q.id]).length, hasScheme: qs.some((q) => q.answerSource === 'official') };
  }).filter((x) => x.questionCount);
  papers.sort((a, b) => (b.year || 0) - (a.year || 0));
  res.json(papers);
}));
app.get('/api/courses/:id/bank', wrap(async (req, res) => {
  const c = course(req);
  const p = getProgress(c.id);
  let qs = getBank(c.id);
  if (req.query.docId) qs = qs.filter((q) => q.docId === req.query.docId);
  if (req.query.chapterId) qs = qs.filter((q) => q.chapterId === req.query.chapterId);
  if (req.query.subtopicId) qs = qs.filter((q) => (q.subtopicIds || []).includes(req.query.subtopicId));
  if (req.query.view === 'practice') {
    return res.json(qs.map(({id, docId, chapterId, subtopicIds, difficulty}) => ({
      docId, chapterId, subtopicIds, difficulty, progress: { attempts: p.bank[id]?.attempts || 0 }
    })));
  }
  if (!req.query.docId) qs = [...qs].sort((a, b) => (b.year || 0) - (a.year || 0) || a.order - b.order);
  res.json(qs.map((q) => ({ ref: `B:${q.id}`, id: q.id, title: `${q.source}${q.year ? ` (${q.year})` : ''} — Q${q.qNo}${q.part ? `(${q.part})` : ''}`, qNo: q.qNo, part: q.part, marks: q.marks, difficulty: q.difficulty, chapterId: q.chapterId, subtopicIds: q.subtopicIds, progress: p.bank[q.id] || null })));
}));
app.post('/api/courses/:id/generate', wrap(async (req, res) => {
  const c = course(req);
  const { chapterId, subtopicId, mode } = req.body || {};
  if (!safeId(String(chapterId || '').replace(/\./g, '_'))) throw bad('chapterId required');
  job(res, { type: 'generate', courseId: c.id }, (ctx) => generateQuestion(c.id, { chapterId, subtopicId: subtopicId || null, mode: mode === 'variant' ? 'variant' : 'new' }, ctx));
}));

// --- jobs ---
app.get('/api/study-activity', wrap(async (_,res)=>{
  const names=new Map();
  const rows=studyActivity();
  for (const row of rows) {
    if (!names.has(row.courseId)) names.set(row.courseId,getCourse(row.courseId)?.name);
    row.name=names.get(row.courseId);
  }
  res.json(rows.filter(row=>row.name));
}));
app.get('/api/jobs/:jobId', (req, res) => { const j = getJob(req.params.jobId); if (!j) return res.status(404).json({ error: 'not found' }); res.json({ id: j.id, type: j.type, status: j.status, result: j.result, error: j.error, events: j.events, preview: j.preview, startedAt: j.createdAt, finishedAt: j.finishedAt }); });
app.get('/api/jobs/:jobId/events', sseHandler);
app.post('/api/jobs/:jobId/cancel', (req, res) => {
  const r = cancelJob(req.params.jobId);
  res.status(r.ok ? 200 : r.status).json(r.ok ? { ok: true } : { error: r.error, kind: r.status === 404 ? 'not_found' : 'bad_request' });
});
app.use('/api', (req, res) => res.status(404).json({ error: 'not found' }));
// Errors raised outside `wrap`, such as a malformed or oversized JSON body, still get the API's JSON shape.
app.use('/api', (err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = err.status || err.statusCode || 500;
  const error = err.type === 'entity.parse.failed' ? 'The request body was not valid JSON.'
    : err.type === 'entity.too.large' ? 'The request was too large.'
    : status < 500 ? err.message : 'Server error.';
  if (status >= 500) console.error('[api]', err);
  res.status(status).json({ error, kind: status < 500 ? 'bad_request' : 'failed' });
});

// --- frontend ---
// WEB_DIST lets a test build be served without replacing the build a running copy is using.
const dist = process.env.WEB_DIST ? path.resolve(process.env.WEB_DIST) : path.join(ROOT, 'web', 'dist');
app.use(express.static(dist));
app.get('/{*splat}', (req, res) => {
  const index = path.join(dist, 'index.html');
  if (fs.existsSync(index)) res.sendFile(index); else res.status(500).send('Frontend not built. Run: npm run build');
});

// Cleanup from a previous run. Called once this process owns the port, so no other copy of the app is
// running and nothing it finds can belong to live work.
function sweepPromptFiles(dir) {
  // Antigravity calls pass their prompt through a file in <cwd>/.tutor.
  let names = [];
  try { names = fs.readdirSync(path.join(dir, '.tutor')); } catch { return; }
  for (const name of names) if (/^(prompt-[\w-]+\.md|schema-[\w-]+\.json)$/.test(name)) fs.rmSync(path.join(dir, '.tutor', name), { force: true });
}
function recoverFromLastRun() {
  sweepPromptFiles(ROOT);
  for (const { id } of listCourses()) {
    sweepPromptFiles(coursePath(id));
    // Jobs live in memory, so an analysis still marked as running was cut off when the app last closed.
    // Mark it as stopped so the course pages offer Resume instead of showing "Analysing…" forever.
    const c = getCourse(id);
    if (c?.analysis?.status !== 'running') continue;
    c.analysis = { ...c.analysis, status: 'error', error: 'The app closed before the analysis finished.', at: new Date().toISOString() };
    writeJson(coursePath(id, 'course.json'), c); // keep updatedAt, so the course list order doesn't change
  }
}

const url = `http://${HOST}:${PORT}`;
const openBrowser = () => exec(process.platform === 'win32' ? `start "" "${url}"` : process.platform === 'darwin' ? `open "${url}"` : `xdg-open "${url}"`);
const server = app.listen(PORT, HOST, (err) => {
  if (err) return; // handled by server.on('error')
  console.log(`Course Tutor running at ${url}  (local only)`);
  // Test servers share data/ with other tests running at the same time, so they skip this.
  if (process.env.SKIP_STARTUP_RECOVERY !== '1') try { recoverFromLastRun(); } catch (e) { console.error('[startup]', e.message); }
  if (process.env.SKIP_AI_PREFLIGHT === '1') status = { ok: false, message: 'Connection check skipped. Check in Settings.' };
  else refreshStatus().then((s) => console.log(`${s.name || 'Engine'}:`, s.ok ? 'connected' : `${s.kind}: ${s.message}`));
  if (process.argv.includes('--open')) openBrowser();
});
server.on('error', (e) => {
  if (e.code !== 'EADDRINUSE') throw e;
  console.log(`Port ${PORT} is already in use: Course Tutor is probably already running. Opening ${url}`);
  if (process.argv.includes('--open')) openBrowser();
  setTimeout(() => process.exit(0), 500);
});
