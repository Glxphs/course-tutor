import fs from 'node:fs';
import { coursePath, newId, readJson, writeJson } from './store.js';
import { getState, grade, parseRef } from './pipeline/items.js';
import { buildSession, pendingSets, saveSession, sessionFor, sessionPath, settingsFor } from './pipeline/practice.js';
import { runningJobs } from './jobs.js';

const bad = message => Object.assign(new Error(message), { kind: 'bad_request' });
const ongoing = (id, sid) => runningJobs(j => j.courseId === id && j.sessionId === sid && j.type === 'markSet')[0];
const presets = id => coursePath(id, 'practice-presets.json');
const staged = (id, sid, index) => sessionPath(id, sid, `answer-${index}.json`);

function markingProgress(id,session) {
  const pending=session.pending || [];
  const remaining=pending.filter(i=>!getState(id,session.questions[i].ref).attempts.length);
  return {total:pending.length,complete:pending.length-remaining.length,next:remaining.length ? remaining[0]+1 : null};
}

function snapshot(id, session) {
  const jobId = ongoing(id, session.id)?.id;
  const results = session.status === 'finished' || !session.settings.deferred;
  const questions = session.questions.map(q => {
    if (!results) return q;
    const last = getState(id, q.ref).attempts.at(-1);
    const g = last && readJson(coursePath(id, 'attempts', last, 'grade.json'), null);
    return g ? { ...q, awarded: g.marksAwarded, marks: g.maxMarks } : q;
  });
  const marking=session.status==='marking' ? markingProgress(id,session) : undefined;
  return { ...session, questions, jobId, marking };
}

// The same bank item can be in several independent sets. Resolve access against the exact ref.
export function sessionAccess(id, ref, action) {
  const { rest } = parseRef(ref);
  if (rest.length === 1) return null;
  if (rest.length !== 2) throw bad('Invalid item reference');
  const s = sessionFor(id, rest[1]);
  if (!s.questions.some(q => q.ref === ref)) throw bad('Question not in this session');
  if (action === 'read') return s;
  if (s.status !== 'active') throw bad('This session is locked.');
  if ((action === 'submit' && s.settings.deferred) || (['hint', 'chat'].includes(action) && !s.settings.hints)) throw bad('Unavailable under these practice rules.');
  return s;
}

export function sessionRoutes(app, { wrap, course, job, markAnswer=grade }) {
  const base = '/api/courses/:id/sessions';
  const route = `${base}/:sid`;
  const current = req => sessionFor(course(req).id, req.params.sid);
  app.get(base, wrap(async (req, res) => {
    const { id } = course(req);
    const dir = coursePath(id, 'sessions');
    const sessions = (fs.existsSync(dir) ? fs.readdirSync(dir) : []).filter(k => /^s[a-f0-9]{10}$/.test(k)).map(sid => readJson(sessionPath(id, sid, 'session.json'), null)).filter(Boolean)
      .map(s => ({ id: s.id, title: s.title, created: s.created, count: s.questions.length, status: s.status })).sort((a,b) => b.created - a.created);
    const jobs = runningJobs(j => j.courseId === id && j.type === 'buildSet').map(j => j.id);
    res.json({ sessions, jobs, pending: jobs.length ? [] : pendingSets(course(req)), presets: readJson(presets(id), []) });
  }));
  app.post(base, wrap(async (req, res) => {
    const c = course(req);
    const {resume,providerOnce}=req.body;
    if (providerOnce && !['codex','claude','antigravity'].includes(providerOnce)) throw bad('Unknown provider');
    const options = resume ? null : settingsFor(c, req.body);
    const buildKey=JSON.stringify(resume || options);
    const active=runningJobs(j=>j.courseId===c.id && j.type==='buildSet' && j.buildKey===buildKey)[0];
    if (active) return res.json({jobId:active.id});
    job(res, { type: 'buildSet', courseId: c.id, buildKey }, ctx => buildSession(c, options, ctx,{resume,providerOnce}));
  }));
  app.post(`${base}/:sid/discard`, wrap(async(req,res)=>{
    const {id}=course(req);
    if (runningJobs(j=>j.courseId===id && j.type==='buildSet').length) throw bad('Wait for the current set to finish.');
    fs.rmSync(sessionPath(id,req.params.sid,'pending.json'),{force:true});
    res.json({ok:true});
  }));
  app.post(`${base}/presets`, wrap(async (req, res) => {
    const c = course(req);
    const name = String(req.body.name || '').trim().slice(0, 64);
    if (!name) throw bad('Enter a preset name');
    const options = settingsFor(c, req.body.settings);
    const next = [{ id: newId('p'), name, settings: options }, ...readJson(presets(c.id), []).filter(p => p.name !== name)];
    writeJson(presets(c.id), next);
    res.json(next);
  }));
  app.delete(`${base}/presets/:pid`, wrap(async (req, res) => {
    const file = presets(course(req).id);
    const next = readJson(file, []).filter(p => p.id !== req.params.pid);
    writeJson(file, next);
    res.json(next);
  }));
  app.get(route, wrap(async (req, res) => res.json(snapshot(req.params.id, current(req)))));
  app.patch(route, wrap(async (req, res) => {
    const s = current(req);
    const { index, seconds, flagged, status } = req.body;
    if (!['active', 'paused'].includes(s.status)) throw bad('Session is locked');
    if (!Number.isInteger(index) || !s.questions[index]) throw bad('Invalid question number');
    s.index = index;
    if (typeof flagged === 'boolean') s.questions[index].flagged = flagged;
    if (Number.isFinite(seconds) && seconds >= 0) s.questions[index].seconds = Math.max(s.questions[index].seconds, Math.round(seconds));
    if (['paused', 'active'].includes(status)) s.status = status;
    saveSession(req.params.id, s);
    res.json({ ok: true });
  }));
  app.put(`${route}/answers/:index`, wrap(async (req, res) => {
    const s = current(req);
    const index = Number(req.params.index);
    const { images, strokes, labels } = req.body;
    if (s.status !== 'active' || !Number.isInteger(index) || !s.questions[index]) throw bad('Invalid session or question');
    if (!Array.isArray(images) || images.length < 1 || images.length > 12 || images.some(v => typeof v !== 'string' || !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(v))) throw bad('Invalid answer images');
    writeJson(staged(req.params.id, s.id, index), { images, strokes, labels });
    res.json({ ok: true });
  }));
  app.post(`${route}/finish`, wrap(async (req, res) => {
    const s = current(req);
    const { id } = req.params;
    const providerOnce=req.body?.providerOnce;
    if (providerOnce!==undefined && (s.status!=='marking' || !['codex','claude','antigravity'].includes(providerOnce))) throw bad('Invalid marking provider.');
    const active = ongoing(id, s.id);
    if (active) return res.json({ jobId: active.id });
    if (s.status === 'active') {
      const indices = req.body.indices;
      if (!Array.isArray(indices) || indices.some(i => !Number.isInteger(i) || !s.questions[i] || !fs.existsSync(staged(id, s.id, i)))) throw bad('Some answers are missing. Please submit again.');
      s.pending = [...new Set(indices)];
      s.status = 'marking';
      saveSession(id, s);
    } else if (s.status !== 'marking') throw bad('Session is not active');
    job(res, { type: 'markSet', courseId: id, sessionId: s.id }, async ctx => {
      const progress=markingProgress(id,s);
      if (progress.complete) ctx.progress(`Resuming with ${progress.complete} of ${progress.total} answers marked`,{marking:progress});
      for (const i of s.pending) {
        const q = s.questions[i];
        if (!getState(id, q.ref).attempts.length) {
          ctx.progress(`Marking question ${i + 1} of ${s.questions.length}`,{marking:{...progress,next:i+1}});
          const answer = readJson(staged(id, s.id, i), null);
          if (!answer) throw bad('Could not read a saved answer.');
          await markAnswer(id, q.ref, answer, { progress: ctx.progress, emit: e => { if (e.type !== 'text') ctx.emit(e); } },providerOnce);
          progress.complete++;
          ctx.progress(`Saved grade for question ${i+1}`,{marking:{...progress,next:null}});
        }
      }
      s.status = 'finished';
      s.finished = Date.now();
      delete s.pending;
      saveSession(id, s);
      for (const i of s.questions.keys()) fs.rmSync(staged(id, s.id, i), { force: true });
      return { id: s.id };
    });
  }));
}
