import { practicePool } from '../../web/src/lib/practicePool.js';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { getBank, getProgress, getTopics, coursePath, readJson, writeJson, getCourse, newId } from '../store.js';
import { generateQuestion, getItem } from './items.js';
import { preserveQuestions } from './sessionItems.js';

const bad = message => Object.assign(new Error(message), { kind: 'bad_request' });
const pick = (value, values) => {
  if (!values.includes(value)) throw bad('Invalid practice option');
  return value;
};
const number = (n, min, max) => {
  if (!Number.isInteger(n) || n < min || n > max) throw bad(`Choose a whole number from ${min} to ${max}.`);
  return n;
};
const ids = (values, valid) => {
  if (!Array.isArray(values) || values.some(v => !valid.includes(v))) throw bad('This selection has changed. Check the course topics.');
  return [...new Set(values)];
};

export function settingsFor(course, input) {
  const chapters = getTopics(course.id)?.chapters || [];
  const chapterIds = ids(input.chapterIds, chapters.map(ch => ch.id));
  const scope = chapters.filter(ch => chapterIds.includes(ch.id));
  const topics = ids(input.topics, scope.flatMap(ch => ch.subtopics.map(s => s.id)));
  const excluded = ids(input.excluded, course.docs.map(d => d.id));
  if (!scope.length) throw bad('Choose at least one chapter.');
  const paper = input.paper ? pick(input.paper, course.docs.filter(d => d.kind === 'paper').map(d => d.id)) : '';
  const exam = !!input.exam || !!paper;
  const targetMinutes = paper ? 0 : number(input.targetMinutes ?? 0, 0, 600);
  if (targetMinutes && input.marks) throw bad('Choose either minutes or marks as the target.');
  return { chapterIds, topics, excluded, paper, exam, targetMinutes,
    ...(input.batch===true && !paper && input.source!=='bank' ? {batch:true} : {}),
    source: pick(input.source, ['bank', 'ai', 'mixed']),
    strategy: pick(input.strategy, ['random', 'balanced', 'weak', 'adaptive', 'weighted', 'unseen', 'combined']),
    count: number(input.count, 1, 50), minutes: number(input.minutes, 0, 600), marks: number(input.marks, 0, 500),
    level: number(input.level, 0, 5), hide: exam || !!input.hide, hints: !exam && !!input.hints,
    deferred: exam || !!input.deferred, unseen: !!input.unseen || input.strategy === 'unseen' };
}

export function paperPace(course, bank, excluded = []) {
  const rates = [];
  for (const doc of course.docs) {
    if (doc.kind !== 'paper' || excluded.includes(doc.id)) continue;
    const meta = readJson(coursePath(course.id,'analysis',`doc-${doc.id}.json`), null)?.data?.paperMeta;
    if (!(meta?.durationMinutes > 0)) continue;
    const rows = bank.filter(q => q.docId === doc.id);
    const marks = meta.totalMarks || (rows.every(q => q.marks > 0) && rows.reduce((n,q)=>n+q.marks,0));
    if (marks > 0) rates.push(meta.durationMinutes / marks);
  }
  rates.sort((a,b)=>a-b);
  const mid = Math.floor(rates.length / 2);
  return { minutesPerMark: rates.length ? (rates.length % 2 ? rates[mid] : (rates[mid-1]+rates[mid])/2) : 1.5, papers: rates.length };
}

// Keep the first (highest-priority) way to meet a budget, using each question at most once.
function fitBudget(rows, budget) {
  const best = new Map([[0,[]]]);
  for (const row of rows) {
    for (const [total, picked] of [...best]) {
      const next = total + row.cost;
      if (next > budget || picked.length >= 50 || best.has(next)) continue;
      best.set(next,[...picked,row]);
      if (next === budget) return best.get(next);
    }
  }
  return best.get(Math.max(...best.keys()));
}

// Samples without replacement. A paper blueprint keeps its original order and mark allocation.
export function planSet(settings, chapters, bank, progress, paperIds, random = Math.random) {
  const s = settings;
  if (s.paper) {
    const rows = practicePool(bank, s).sort((a, b) => a.order - b.order);
    if (!rows.length) throw bad('No questions found in this paper.');
    if (s.source === 'bank') return rows.map(q => ({ ref: `B:${q.id}`, marks: q.marks }));
    return rows.map((q, i) => {
      if (s.source === 'mixed' && i % 2 === 0) return { ref: `B:${q.id}`, marks: q.marks };
      if (!chapters.some(ch => ch.id === q.chapterId)) throw bad('This paper has unassigned questions. Choose the original paper or another blueprint.');
      return { chapterId: q.chapterId, topicIds: q.subtopicIds || [], exemplar: q, marks: q.marks, difficulty: q.difficulty };
    });
  }
  const allowed = chapters.filter(ch => s.chapterIds.includes(ch.id));
  const pool = practicePool(bank, s, q => progress.bank[q.id]?.attempts);
  const targets = allowed.flatMap(ch => {
    const topics = ch.subtopics.filter(t => !s.topics.length || s.topics.includes(t.id));
    if (s.strategy === 'combined' && topics.length < 2) return [];
    return topics.map((t, i) => ({ chapterId: ch.id, subtopicIds: s.strategy === 'combined' ? [t.id, topics[(i + 1) % topics.length].id] : [t.id] }));
  });
  const weights = new Map();
  for (const docId of paperIds) {
    if (s.excluded.includes(docId)) continue;
    const rows = pool.filter(q=>q.docId===docId);
    const total = rows.reduce((sum,q)=>sum+(q.marks || 1),0);
    for (const q of rows) weights.set(q.chapterId,(weights.get(q.chapterId) || 0) + (q.marks || 1)/total);
  }
  const used = new Map();
  const usage = key => used.get(key) || 0;
  function rank(q) {
    const skillIds = q.subtopicIds || [];
    const mastery = skillIds.length ? Math.min(...skillIds.map(id => progress.subtopics[id]?.mastery ?? 50)) : progress.chapters[q.chapterId]?.mastery ?? 50;
    const repeat = usage(q.chapterId) + (skillIds.length ? Math.min(...skillIds.map(usage)) : 0);
    const noise = random();
    switch (s.strategy) {
      case 'balanced': return usage(q.chapterId) * 100 + repeat + noise;
      case 'weak': return mastery + repeat * 5 + noise;
      case 'adaptive': return Math.abs((q.difficulty ?? 3) - (3 + (progress.adaptive[q.chapterId] ?? 0))) * 15 + mastery / 5 + repeat * 3 + noise;
      case 'weighted': return weights.size ? (usage(q.chapterId) + noise) / (weights.get(q.chapterId) || 0.0001) : usage(q.chapterId) + noise;
      default: return noise;
    }
  }
  const result = [];
  const pace = s.minutesPerMark || 1.5;
  const timed = !!s.targetMinutes;
  const budget = timed ? s.targetMinutes * 10 : s.marks * 10;
  const cost = marks => timed ? Math.max(1, Math.round((marks || 4)*pace*10)) : Math.round(marks*10);
  const record = q => {
    for (const key of [q.chapterId, ...(q.subtopicIds || [])]) used.set(key, usage(key) + 1);
  };
  if (budget && s.source === 'bank') {
    const candidates = pool.filter(q=>cost(q.marks)>0 && cost(q.marks)<=budget);
    const ordered = [];
    while (candidates.length) {
      let best=0, score=Infinity;
      for (const [index,q] of candidates.entries()) {
        const r=rank(q);
        if (r<score) { score=r; best=index; }
      }
      const [q]=candidates.splice(best,1);
      record(q);
      ordered.push({q,cost:cost(q.marks)});
    }
    const picked = fitBudget(ordered,budget);
    if (!picked.length) throw bad('No matching questions fit. Increase the target or widen the selection.');
    return picked.map(({q})=>({ref:`B:${q.id}`,marks:q.marks}));
  }
  let remaining = budget;
  for (let i = 0; i < (budget ? 50 : s.count); i++) {
    const eligible = pool.filter(q => !budget || (cost(q.marks) > 0 && cost(q.marks) <= remaining));
    const ai = s.source === 'ai' || (s.source === 'mixed' && (i % 2 || !eligible.length));
    const choices = ai ? targets : eligible;
    if (!choices.length) break;
    const [{ q }] = choices.map(q => ({ q, score: rank(q) })).sort((a, b) => a.score - b.score);
    const marks = ai ? (budget ? Math.min(8,Math.floor(remaining / (timed ? pace * 10 : 10))) : null) : q.marks;
    if (ai && marks===0) break;
    record(q);
    if (ai) result.push({ chapterId: q.chapterId, topicIds: q.subtopicIds, difficulty: s.level, marks });
    else {
      pool.splice(pool.indexOf(q), 1);
      result.push({ ref: `B:${q.id}`, marks });
    }
    if (budget && (remaining -= cost(marks)) <= 0) break;
  }
  if (!result.length) throw bad('No matching questions. Broaden the scope or change the question source.');
  return result;
}

export const sessionPath = (id, sid, ...parts) => {
  if (!/^s[a-f0-9]{10}$/.test(sid)) throw bad('Invalid session');
  return coursePath(id, 'sessions', sid, ...parts);
};
export function saveSession(id,session,original) {
  const file=sessionPath(id,session.id,'session.json');
  if (!fs.existsSync(file)) preserveQuestions(id,session,getItem,original);
  writeJson(file,session);
}
export const sessionFor = (id, sid) => {
  const session = readJson(sessionPath(id, sid, 'session.json'), null);
  if (!session) throw bad('Session not found');
  return session;
};

function revision(course) {
  return crypto.createHash('sha256').update(JSON.stringify([
    course.docs.map(d=>[d.id,d.hash,d.kind,d.analysisRevision]), getTopics(course.id),
  ])).digest('hex');
}

const pendingFile=(id,sid)=>sessionPath(id,sid,'pending.json');
export function pendingSets(course) {
  const dir=coursePath(course.id,'sessions');
  if (!fs.existsSync(dir)) return [];
  const current=revision(course);
  return fs.readdirSync(dir).filter(sid=>/^s[a-f0-9]{10}$/.test(sid)).flatMap(sid=>{
    if (fs.existsSync(sessionPath(course.id,sid,'session.json'))) return [];
    const draft=readJson(pendingFile(course.id,sid),null);
    if (!draft) return [];
    return [{id:sid,created:draft.created,count:draft.plan.length,ready:draft.questions.filter(Boolean).length,stale:current!==draft.revision}];
  }).sort((a,b)=>b.created-a.created);
}

export async function buildSession(course, settings, ctx, {resume,providerOnce,generate=generateQuestion}={}) {
  const { id } = course;
  const sid = resume || newId('s');
  const file=pendingFile(id,sid);
  const saved=resume && readJson(file,null);
  const version=revision(course);
  if (resume) {
    if (!saved || fs.existsSync(sessionPath(id,sid,'session.json'))) throw bad('This set is no longer pending.');
    if (saved.revision!==version) throw bad('Course materials changed. Start a new set.');
    settings=saved.settings;
  }
  const bank = getBank(id);
  if (!saved && settings.targetMinutes) {
    const pace=paperPace(course,bank,settings.excluded);
    settings={...settings,minutesPerMark:pace.minutesPerMark,pacePapers:pace.papers};
  }
  const plan = saved?.plan ?? planSet(settings, getTopics(id).chapters, bank, getProgress(id), course.docs.filter(d => d.kind === 'paper').map(d => d.id));
  const questions = saved?.questions ?? [];
  const checkpoint = saved || {plan,questions,settings,revision:version,created:Date.now()};
  const persist=()=>{
    const current=getCourse(id);
    if (!current || revision(current)!==version) throw bad('Course materials changed. Start a new set.');
    writeJson(file,checkpoint);
  };
  if (saved) ctx.progress(`Resuming with ${questions.filter(Boolean).length} of ${plan.length} questions saved`);
  else if (plan.some(slot=>!slot.ref)) persist();
  const standalone=new Set();
  for (const [index,slot] of plan.entries()) {
    if (questions[index]) continue;
    let { ref, marks } = slot;
    if (!ref) {
      const other=settings.batch && !slot.exemplar && !standalone.has(index) ? plan.findIndex((s,i)=>i>index && !questions[i] && !standalone.has(i) && !s.ref && !s.exemplar && s.chapterId===slot.chapterId && s.difficulty===slot.difficulty && s.marks===marks && JSON.stringify(s.topicIds)===JSON.stringify(slot.topicIds)) : -1;
      if (other!==-1) {
        ctx.progress(`Preparing questions ${index+1} and ${other+1} of ${plan.length}`);
        const pair=await generate(id,{...slot,mode:'new',providerOnce,pair:true},ctx);
        for (const [k,i] of [index,other].entries()) {
          const item=pair[k];
          if (item) questions[i]={ref:`${item.ref}:${sid}`,marks:item.marks,seconds:0,flagged:false};
          else standalone.add(i);
        }
        persist();
        if (questions[index]) continue;
      }
      ctx.progress(`Preparing question ${index + 1} of ${plan.length}`);
      const item = await generate(id, { ...slot, providerOnce, mode: slot.exemplar ? 'variant' : 'new' }, ctx);
      ref = item.ref;
      marks = item.marks;
    }
    questions[index]={ ref: `${ref}:${sid}`, marks: marks ?? null, seconds: 0, flagged: false };
    if (!slot.ref) persist();
  }
  if (!getCourse(id)) throw bad('Course no longer exists');
  const doc = course.docs.find(d => d.id === settings.paper);
  const meta = doc && readJson(coursePath(id, 'analysis', `doc-${doc.id}.json`), null)?.data?.paperMeta;
  const title = settings.diagnostic ? 'Diagnostic assessment' : doc ? `${settings.source === 'bank' ? 'Exam' : 'Mock'}: ${meta?.title || doc.name}` : settings.exam ? 'Mock exam' : 'Practice set';
  const estimate = settings.targetMinutes ? Math.ceil(questions.reduce((n,q)=>n+(q.marks || 4),0)*settings.minutesPerMark) : undefined;
  const session = { id: sid, created: Date.now(), title, settings, estimate, questions, index: 0, status: 'active' };
  saveSession(id, session);
  fs.rmSync(file,{force:true});
  return { id: sid };
}
