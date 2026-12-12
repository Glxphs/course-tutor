import fs from 'node:fs';
import { coursePath, getBank, getTopics, readJson, writeJson } from './store.js';
import { evidence } from './evidence.js';
import { buildSession, settingsFor } from './pipeline/practice.js';

const DAY = 86400000;
const invalid = message => Object.assign(new Error(message), { kind: 'bad_request' });
const dateKey = ms => new Date(ms).toISOString().slice(0, 10);
function day(date) {
  const value = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(value) || dateKey(value) !== date) throw invalid('Choose a valid date.');
  return value;
}
const minutes = n => Number.isInteger(n) && n >= 0 && n <= 720;
const defaults = { exam: '', target: 75, chapters: [], weekly: [30,30,30,30,30,30,30] };
const file = id => coursePath(id, 'planner.json');
const load = id => readJson(file(id), { settings: defaults, days: {} });

export function validatePlan(input, chapters) {
  if (!input || !Array.isArray(input.weekly) || input.weekly.length !== 7 || !input.weekly.every(minutes)) throw invalid('Enter 0 to 720 minutes per day.');
  if (!Number.isInteger(input.target) || input.target < 1 || input.target > 100) throw invalid('Enter a target grade between 1 and 100.');
  if (!Array.isArray(input.chapters) || input.chapters.some(id => !chapters.some(c => c.id === id))) throw invalid('Check the selected chapters.');
  if (input.exam !== '') day(input.exam);
  return { exam: input.exam, weekly: input.weekly, target: input.target, chapters: [...new Set(input.chapters)] };
}

// Allocate each paper question once, including questions tagged to multiple topics.
export function topicStats({ chapters, rows, skills }, bank, papers, times) {
  const topics = chapters.flatMap(ch => ch.subtopics.map(t => ({ ...t, chapterId: ch.id, chapter: ch.title,
    papers: new Set(), paperMarks: 0, bank: 0, attempts: 0, seconds: 0, earned: 0, max: 0, mistakes: 0,
    independent: 0, possible: 0, samples: 0, last: 0, lastIndependent: 0, due: null, skill: '' })));
  const lookup = new Map(topics.map(t => [t.id, t]));
  for (const q of bank) {
    const tagged = [...new Set(q.subtopicIds)].map(id => lookup.get(id)).filter(Boolean);
    for (const t of tagged) {
      t.bank++;
      if (papers.has(q.docId)) {
        t.papers.add(q.docId);
        t.paperMarks += (q.marks || 0) / tagged.length;
      }
    }
  }
  for (const r of rows) {
    const t = lookup.get(r.topicId);
    if (!t) continue;
    t.last = Math.max(t.last, Date.parse(r.at));
    t.attempts++;
    t.earned += r.awarded;
    t.max += r.max;
    if (!r.resolved && r.awarded < r.max) t.mistakes++;
    if (r.independent && r.first && !r.quiz) {
      t.independent += r.awarded;
      t.possible += r.max;
      t.samples++;
      t.lastIndependent = Math.max(t.lastIndependent, Date.parse(r.at));
    }
  }
  for (const skill of skills) {
    const t = lookup.get(skill.topicId);
    if (t && (t.due == null || skill.next < t.due)) { t.due = skill.next; t.skill = skill.name; }
  }
  for (const [topic, seconds] of times) if (lookup.has(topic)) lookup.get(topic).seconds += seconds;
  return topics.map(t => ({ ...t, papers: t.papers.size }));
}

// Bounds are scenarios for uncovered topics, not a predicted exam score.
export function readiness(topics) {
  const covered = topics.filter(t => t.possible > 0);
  if (!covered.length) return null;
  const score = covered.reduce((sum,t) => sum + t.independent / t.possible, 0);
  return { low: Math.floor(score / topics.length * 100), high: Math.ceil((score + topics.length - covered.length) / topics.length * 100),
    tested: covered.length, samples: covered.reduce((sum,t) => sum + t.samples, 0) };
}

export function schedule(topics, plan, date, offset) {
  const { settings, days } = plan;
  const start = day(date);
  const end = settings.exam ? day(settings.exam) : start + 6 * DAY;
  const queue = topics.map(t => ({ ...t }));
  const forecast = [];
  const log = Object.entries(days).filter(([key]) => key <= date);
  for (const t of queue) {
    for (const [key, record] of log) {
      if (record.done?.some(d => d.id === t.id)) {
        const checked = day(key) + offset * 60000;
        t.last = Math.max(t.last, checked);
        t.checked = Math.max(t.checked || 0, checked);
      }
    }
  }
  for (let time = start; time <= end && forecast.length < 14; time += DAY) {
    const key = dateKey(time);
    const midnight = time + offset * 60000;
    const budget = days[key]?.minutes ?? settings.weekly[new Date(time).getUTCDay()];
    const done = (days[key]?.done || []).filter(d => topics.some(t => t.id === d.id));
    const tasks = done.map(d => ({ ...d, done: true }));
    let left = Math.max(0, budget - done.reduce((sum,d) => sum + d.minutes, 0));
    const rank = t => {
      const due = t.due != null && t.due < midnight + DAY;
      const deficit = t.possible ? Math.max(0, settings.target - t.independent / t.possible * 100) : 25;
      const gap = t.last ? Math.min(30,(midnight - t.last) / DAY) : 20;
      return (due ? 100 : 0) + Math.min(30,t.mistakes * 10) + deficit + gap + Math.min(15,t.paperMarks / 4);
    };
    const candidates = queue.filter(t => t.last < midnight && (!t.checked || t.checked + 2 * DAY <= midnight) && !done.some(d => d.id === t.id));
    candidates.sort((a,b) => rank(b) - rank(a));
    for (const t of candidates) {
      if (left < 1) break;
      const due = t.due != null && t.due < midnight + DAY;
      const kind = due ? 'Review' : t.mistakes ? 'Correct' : !t.completed && !t.attempts ? 'Learn' : 'Practise';
      const duration = Math.min(left, kind === 'Learn' ? 20 : kind === 'Practise' ? 15 : 10);
      tasks.push({ id: t.id, kind, minutes: duration, detail: due ? t.skill : '', done: false });
      t.last = midnight;
      t.checked = midnight;
      t.due = midnight + 3 * DAY;
      t.completed = true;
      t.mistakes = 0;
      left -= duration;
    }
    forecast.push({ date: key, budget, tasks });
  }
  return forecast;
}

function studyView(c, date, offset) {
  const plan = load(c.id);
  const data = evidence(c.id);
  const bank = getBank(c.id);
  const papers = new Set(c.docs.filter(d => d.kind === 'paper').map(d => d.id));
  const times = new Map();
  const byRef = new Map();
  for (const r of data.rows) if (r.sessionRef && r.topicId) {
    if (!byRef.has(r.sessionRef)) byRef.set(r.sessionRef, new Set());
    byRef.get(r.sessionRef).add(r.topicId);
  }
  let resume;
  const sessions = coursePath(c.id, 'sessions');
  for (const sid of fs.existsSync(sessions) ? fs.readdirSync(sessions) : []) {
    if (!/^s[0-9a-f]{10}$/.test(sid)) continue;
    const s = readJson(coursePath(c.id, 'sessions', sid, 'session.json'), null);
    if (!s) continue;
    if (s.status !== 'finished') {
      if (!resume || s.created > resume.created) resume = { id: s.id, title: s.title, created: s.created };
      continue;
    }
    for (const q of s.questions) {
      const tags = byRef.get(q.ref);
      if (tags) for (const topic of tags) times.set(topic, (times.get(topic) || 0) + q.seconds / tags.size);
    }
  }
  const scoped = data.chapters.filter(ch => !plan.settings.chapters.length || plan.settings.chapters.includes(ch.id));
  const topics = topicStats(data, bank, papers, times).filter(t => scoped.some(ch => ch.id === t.chapterId));
  const eligible = bank.filter(q => scoped.some(ch => ch.id === q.chapterId));
  return { settings: plan.settings, chapters: data.chapters.map(({ id, title }) => ({ id, title })), topics, papers: papers.size,
    readiness: readiness(topics), days: schedule(topics, plan, date, offset), resume, available: eligible.length };
}

export function plannerRoutes(app, { wrap, course, job }) {
  const base = '/api/courses/:id/plan';
  const context = req => {
    const c = course(req);
    const { date } = req.query;
    day(date);
    const offset = Number(req.query.offset);
    if (!Number.isInteger(offset) || Math.abs(offset) > 840) throw invalid('Invalid timezone');
    return { c, date, offset };
  };
  app.get(base, wrap(async (req,res) => {
    const { c, date, offset } = context(req);
    res.json(studyView(c, date, offset));
  }));
  app.patch(base, wrap(async (req,res) => {
    const { c, date, offset } = context(req);
    const plan = load(c.id);
    const body = req.body || {};
    if (body.settings) plan.settings = validatePlan(body.settings, getTopics(c.id)?.chapters || []);
    else {
      const today = plan.days[date] ||= { done: [] };
      if (minutes(body.minutes)) today.minutes = body.minutes;
      else if (body.minutes === null) delete today.minutes;
      else {
        const task = studyView(c, date, offset).days[0]?.tasks.find(t => t.id === body.topic);
        if (!task) throw invalid('The plan changed. Reload to see the latest tasks.');
        if (body.done === true && !task.done) today.done.push(task);
        else if (body.done === false) today.done = today.done.filter(d => d.id !== body.topic);
      }
    }
    writeJson(file(c.id), plan);
    res.json(studyView(c, date, offset));
  }));
  app.post(`${base}/diagnostic`, wrap(async (req,res) => {
    const c = course(req);
    const { settings } = load(c.id);
    const chapterIds = settings.chapters.length ? settings.chapters : (getTopics(c.id)?.chapters || []).map(ch => ch.id);
    const options = settingsFor(c, { chapterIds, topics: [], excluded: [], source: 'bank', strategy: 'balanced',
      count: Math.min(10, Math.max(5,chapterIds.length)), level: 0, minutes: 0, marks: 0, exam: true });
    job(res, { type: 'buildSet', courseId: c.id }, ctx => buildSession(c, { ...options, diagnostic: true }, ctx));
  }));
}
