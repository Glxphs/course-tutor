// In-process job registry with Server-Sent Events. Every LLM action runs as a job.
import crypto from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';

const jobs = new Map();
// Every LLM call made while a job runs can see that job (its type and abort signal) without
// threading ctx through each pipeline function.
const jobContext = new AsyncLocalStorage();
export const currentJob = () => jobContext.getStore();

/** Job types the student may stop. Chat has its own interrupted-reply handling. */
export const CANCELLABLE = new Set(['analyze','lesson','quiz','tutorial','revision','generate','buildSet','markSet','grade','hint','transcribe','template','challenge']);
export const cancelledError = () => Object.assign(new Error('You stopped this task.'), { kind: 'cancelled' });

const MAX_AGE = 60 * 60 * 1000;

export function startJob(meta, fn) {
  const controller = new AbortController();
  const job = { id: crypto.randomUUID(), ...meta, status: 'running', events: [], result: null, error: null, createdAt: Date.now(), listeners: new Set(), controller };
  jobs.set(job.id, job);
  const emit = (ev) => {
    if (ev.type === 'text' && job.type !== 'chat') return;
    const e = { startedAt: job.createdAt, t: Date.now(), ...ev };
    if (e.type === 'text') job.preview = e;
    else if (e.type === 'done' || e.type === 'error') { job.finishedAt = e.t; delete job.preview; }
    else job.events.push(e);
    for (const l of job.listeners) l(e);
  };
  const ctx = { progress: (msg, extra) => emit({ type: 'progress', msg, ...extra }), emit, signal: controller.signal };
  jobContext.run({ type: job.type, signal: controller.signal }, () => Promise.resolve().then(() => fn(ctx)))
    .then((result) => {
      if (job.status !== 'running') return;
      job.status = 'done'; job.result = result; emit({ type: 'done', result });
    })
    .catch((err) => {
      if (job.status !== 'running') return;
      if (controller.signal.aborted) err = cancelledError();
      job.status = 'error';
      job.error = { kind: err.kind || 'failed', message: err.message || String(err) };
      console.error(`[job ${meta.type}]`, err.message);
      emit({ type: 'error', error: job.error });
    });
  for (const [id, j] of jobs) if (Date.now() - j.createdAt > MAX_AGE && j.status !== 'running') jobs.delete(id);
  return job;
}

export const getJob = (id) => jobs.get(id);

/** Stop a running job: any LLM call it is making is killed and later calls fail at once. */
export function cancelJob(id) {
  const job = jobs.get(id);
  if (!job) return { ok: false, status: 404, error: 'Task not found.' };
  if (!CANCELLABLE.has(job.type)) return { ok: false, status: 400, error: 'This task cannot be stopped.' };
  if (job.status === 'running') job.controller.abort();
  return { ok: true };
}
export const runningJobs = (pred) => [...jobs.values()].filter((j) => j.status === 'running' && pred(j));

const tracked = new Set(['lesson','quiz','tutorial','revision','buildSet','markSet','grade','generate','challenge','transcribe','hint']);

function activityTarget(j) {
  const base = `/c/${encodeURIComponent(j.courseId)}`;
  const session = j.sessionId || (j.type==='buildSet' && j.result?.id);
  if (session) {
    const path = `${base}/session/${encodeURIComponent(session)}`;
    if (!Number.isInteger(j.questionNumber) || j.questionNumber < 1) return path;
    const params = new URLSearchParams({question:String(j.questionNumber)});
    if (j.type === 'hint' && Number.isInteger(j.partIndex) && j.partIndex >= 0) params.set('part',String(j.partIndex+1));
    if (j.type === 'grade' && j.status === 'done') params.set('tab','review');
    return `${path}?${params}`;
  }
  if (j.type === 'challenge') return `/review?course=${encodeURIComponent(j.courseId)}`;
  if (!j.subId) return `${base}/practice`;
  const lesson = `${base}/learn/${encodeURIComponent(j.subId)}`;
  if (j.type === 'quiz') return `${lesson}?tab=quiz`;
  if (j.type === 'grade') return `${lesson}?tab=${j.status==='done' ? 'review' : 'exercise'}`;
  if (j.type === 'hint') return `${lesson}?tab=exercise${Number.isInteger(j.partIndex) ? `&part=${j.partIndex+1}` : ''}`;
  return lesson;
}

export function studyActivity() {
  const recent = Date.now() - 15 * 60 * 1000;
  return [...jobs.values()].filter(j=>tracked.has(j.type) && (j.status==='running' || j.finishedAt>recent)).reverse().map(j=>{
    const target = activityTarget(j);
    const progress = j.events.findLast(e=>e.type==='progress')?.msg;
    const privateTask = j.type === 'hint' || j.type === 'grade';
    const failure = j.type === 'hint' ? 'Could not prepare hint' : 'Could not mark answer';
    // Automatic preparation (quizzes made when a lesson opens) failing is not something the student asked for or must act on.
    return {id:j.id,courseId:j.courseId,type:j.type,status:j.status,startedAt:j.createdAt,finishedAt:j.finishedAt,target,cancellable:CANCELLABLE.has(j.type),automatic:!!j.automatic,
      message:privateTask ? (j.status==='error' ? failure : undefined) : j.status==='running' ? progress?.slice(0,200) : j.error?.message?.slice(0,200)};
  });
}

export function sseHandler(req, res) {
  const job = jobs.get(req.params.jobId);
  if (!job) return res.status(404).json({ error: 'job not found' });
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  const send = (e) => res.write(`data: ${JSON.stringify(e)}\n\n`);
  for (const e of job.events) send(e);
  if (job.preview) send(job.preview);
  if (job.status === 'done') send({ type: 'done', result: job.result, startedAt: job.createdAt, t: job.finishedAt });
  if (job.status === 'error') send({ type: 'error', error: job.error, startedAt: job.createdAt, t: job.finishedAt });
  if (job.status !== 'running') return res.end();
  const l = (e) => { send(e); if (e.type === 'done' || e.type === 'error') res.end(); };
  job.listeners.add(l);
  const ping = setInterval(() => res.write(': ping\n\n'), 15000);
  req.on('close', () => { clearInterval(ping); job.listeners.delete(l); });
}
