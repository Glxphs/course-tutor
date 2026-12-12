// In-process job registry with Server-Sent Events. Every LLM action runs as a job.
import crypto from 'node:crypto';

const jobs = new Map();
const MAX_AGE = 60 * 60 * 1000;

export function startJob(meta, fn) {
  const job = { id: crypto.randomUUID(), ...meta, status: 'running', events: [], result: null, error: null, createdAt: Date.now(), listeners: new Set() };
  jobs.set(job.id, job);
  const emit = (ev) => {
    if (ev.type === 'text' && job.type !== 'chat') return;
    const e = { startedAt: job.createdAt, t: Date.now(), ...ev };
    if (e.type === 'text') job.preview = e;
    else if (e.type === 'done' || e.type === 'error') { job.finishedAt = e.t; delete job.preview; }
    else job.events.push(e);
    for (const l of job.listeners) l(e);
  };
  const ctx = { progress: (msg, extra) => emit({ type: 'progress', msg, ...extra }), emit };
  Promise.resolve()
    .then(() => fn(ctx))
    .then((result) => { job.status = 'done'; job.result = result; emit({ type: 'done', result }); })
    .catch((err) => {
      job.status = 'error';
      job.error = { kind: err.kind || 'failed', message: err.message || String(err) };
      console.error(`[job ${meta.type}]`, err.message);
      emit({ type: 'error', error: job.error });
    });
  for (const [id, j] of jobs) if (Date.now() - j.createdAt > MAX_AGE && j.status !== 'running') jobs.delete(id);
  return job;
}

export const getJob = (id) => jobs.get(id);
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
    return {id:j.id,courseId:j.courseId,type:j.type,status:j.status,startedAt:j.createdAt,finishedAt:j.finishedAt,target,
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
