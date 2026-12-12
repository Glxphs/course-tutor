import fs from 'node:fs';
import { getTopics, getProgress, getCourse, coursePath, newId, readJson, writeJson } from './store.js';
import { getItem, generateQuestion, challengeGrade } from './pipeline/items.js';
import { runningJobs } from './jobs.js';
import { saveSession } from './pipeline/practice.js';
import { checkAnswer, publicQuiz } from './pipeline/quiz.js';

const DAY = 86400000;
const bad = message => Object.assign(new Error(message), { kind: 'bad_request' });
const canonical = ref => ref.split(':').slice(0, 2).join(':');
const normal = text => text.trim().toLowerCase().replace(/\s+/g, ' ');
const files = dir => fs.existsSync(dir) ? fs.readdirSync(dir) : [];
const views = id => coursePath(id, 'solution-views.json');
const attempt = (id, aid, name) => {
  if (!/^a[0-9a-f]{10}$/.test(aid)) throw bad('Invalid attempt');
  return coursePath(id, 'attempts', aid, name);
};

function visibleGrade(id, aid) {
  const grade = readJson(attempt(id, aid, 'grade.json'), null);
  if (!grade?.ref || grade.attemptId !== aid) return null;
  const sid = grade.ref.split(':')[2];
  if (sid) {
    if (!/^s[0-9a-f]{10}$/.test(sid)) return null;
    const session = readJson(coursePath(id, 'sessions', sid, 'session.json'), null);
    if (!session || (session.settings.deferred && session.status !== 'finished')) return null;
  }
  return grade;
}

// Use immutable attempt data where available. Older grades only support whole-question history.
function gradeRows(id, opened) {
  const rows = [];
  for (const aid of files(coursePath(id, 'attempts'))) {
    if (!/^a[0-9a-f]{10}$/.test(aid)) continue;
    const g = visibleGrade(id, aid);
    if (!g || !g.maxMarks) continue;
    const q = g.question || getItem(id, g.ref) || {};
    const key = canonical(g.ref);
    const seen = opened[key] && opened[key] < g.at;
    const assisted = !!(g.tutorUsed || g.previouslySubmitted || seen);
    const parts = g.parts?.length ? g.parts : [{ label: 'Whole question', awarded: g.marksAwarded, max: g.maxMarks, category: 'unclassified', index: 0 }];
    for (const p of parts) rows.push({
      id: `${aid}-${p.index}`, attemptId: aid, key, sessionRef: g.ref.split(':').length === 3 ? g.ref : undefined, index: p.index, at: g.at, label: p.label,
      title: q.title || (g.ref.startsWith('L:') ? 'Lesson exercise' : 'Practice question'),
      chapterId: q.chapterId || '', topicId: p.topicId || (q.subtopicIds?.length === 1 ? q.subtopicIds[0] : ''),
      skill: p.skill || '', category: p.category, awarded: p.awarded, max: p.max, difficulty: q.difficulty,
      hints: p.hintsUsed ?? g.hintsUsed ?? 0, tutor: !!g.tutorUsed, exposed: !!seen,
      independent: typeof g.tutorUsed === 'boolean' ? !assisted && !(p.hintsUsed ?? g.hintsUsed) : null,
    });
  }
  return rows;
}

// Notebook retries may precede their parents on disk. Prompt text is unique
// within an original round, but focused retries can change question indices.
function latestQuizAnswers(history) {
  const rounds = new Map(history.map(r => [r.id, r]));
  const roots = new Map();
  function rootOf(round) {
    const path = new Set();
    let current = round;
    while (!roots.has(current.id) && !path.has(current.id)) {
      path.add(current.id);
      const parent = rounds.get(current.retryOf) || rounds.get(current.fullRoundId);
      if (!parent) break;
      current = parent;
    }
    const root = roots.get(current.id) || current.id;
    for (const id of path) roots.set(id, root);
    return root;
  }
  const latest = new Map();
  for (const round of history) {
    const root = rootOf(round);
    for (const [index, question] of round.questions.entries()) {
      const response = round.responses[index];
      if (typeof response?.right !== 'boolean') continue;
      const key = JSON.stringify([root, question.promptMd]);
      const prior = latest.get(key);
      if (!prior || prior.at < response.at || (prior.at === response.at && round.id !== root)) latest.set(key, response);
    }
  }
  return new Set(latest.values());
}

export function quizProgress(id) {
  const result=Object.create(null);
  const available=new Set(files(coursePath(id,'quizzes')));
  for (const chapter of getTopics(id)?.chapters || []) for (const t of chapter.subtopics) {
    if (!/^[a-z0-9_.-]{1,64}$/i.test(t.id) || t.id.includes('..') || !available.has(`${t.id}.json`)) continue;
    const history=readJson(coursePath(id,'quizzes',`${t.id}.json`),[]);
    const latest=latestQuizAnswers(history);
    if (latest.size) result[t.id]={answered:latest.size,correct:[...latest.values()].filter(r=>r.right).length};
  }
  return result;
}

function quizRows(id, chapters) {
  const rows = [];
  for (const chapter of chapters) for (const t of chapter.subtopics) {
    if (!/^[a-z0-9_.-]{1,64}$/i.test(t.id) || t.id.includes('..')) continue;
    const history = readJson(coursePath(id, 'quizzes', `${t.id}.json`), []);
    const latest = latestQuizAnswers(history);
    for (const r of history) for (const [i, q] of r.questions.entries()) {
      const response = r.responses[i];
      if (!response) continue;
      rows.push({ id: `${r.id}-${i}`, key: `Q:${t.id}:${normal(q.promptMd)}`, index: i, at: response.at,
        title: r.sectionTitle || 'Quick quiz', label: `Question ${i + 1}`, chapterId: chapter.id, topicId: t.id,
        skill: q.skill, category: 'unclassified', awarded: +response.right, max: 1,
        confidence: response.confidence, independent: !r.retryOf, exposed: !!r.retryOf, hints: 0,
        quiz: { round: r.id, latest: latest.has(response), question: publicQuiz(r).questions[i] },
      });
    }
  }
  return rows;
}

export function summarise(rows, now = Date.now()) {
  const skills = new Map(), seen = new Set(), outstanding = new Map();
  const sorted = [...rows].sort((a,b) => a.at.localeCompare(b.at));
  for (const row of sorted) {
    const when = Date.parse(row.at);
    const origin = row.quiz ? row.key : `${row.key}:${row.index}`;
    row.first = !seen.has(origin);
    seen.add(origin);
    const passed = row.awarded >= row.max;
    const skillKey = row.skill && row.topicId ? JSON.stringify([row.topicId, normal(row.skill)]) : null;
    const matches = [origin, skillKey].filter(Boolean);
    if (!passed) {
      for (const key of matches) {
        if (!outstanding.has(key)) outstanding.set(key, []);
        outstanding.get(key).push(row);
      }
    } else if (row.independent) {
      for (const key of matches) {
        for (const old of outstanding.get(key) || []) {
          if (!old.resolved && old.at < row.at) old.resolved = row.at;
        }
        outstanding.delete(key);
      }
    }
    if (!skillKey) continue;
    if (!skills.has(skillKey)) skills.set(skillKey, { topicId: row.topicId, name: row.skill, total: 0, correct: 0, independent: 0, retained: 0, streak: 0, last: 0, previousPass: 0 });
    const skill = skills.get(skillKey);
    skill.total++;
    if (passed) skill.correct++;
    if (row.independent) {
      skill.independent++;
      if (passed && skill.previousPass && when - skill.previousPass >= 2 * DAY) {
        skill.retained++;
        skill.previousPass = when;
      }
      if (passed) skill.previousPass ||= when;
      else { skill.previousPass = 0; skill.retained = 0; }
      skill.streak = passed ? skill.streak + 1 : 0;
    }
    if (!passed) { skill.streak = 0; skill.previousPass = 0; skill.retained = 0; }
    skill.last = when;
    skill.next = when + [1,2,4,7,14,30][Math.min(5, skill.streak)] * DAY;
    skill.due = skill.next <= now;
    skill.status = skill.streak >= 2 && skill.retained ? 'Retained' : skill.streak ? 'Developing' : passed ? 'Needs independent practice' : 'Needs review';
  }
  return { rows: sorted.reverse(), skills: [...skills.values()].sort((a,b) => a.next - b.next) };
}

export function evidence(id) {
  const chapters = getTopics(id)?.chapters || [];
  const progress = getProgress(id);
  const opened = readJson(views(id), {});
  const { rows, skills } = summarise([...gradeRows(id, opened), ...quizRows(id, chapters)]);
  return { rows, skills, chapters: chapters.map(ch => ({ id: ch.id, title: ch.title, subtopics: ch.subtopics.map(t => ({ id: t.id, title: t.title, completed: !!progress.subtopics[t.id]?.learned })) })) };
}

export function evidenceRoutes(app, { wrap, course, job }) {
  const base = '/api/courses/:id/evidence';
  app.get(`${base}/quiz-progress`,wrap(async(req,res)=>res.json(quizProgress(course(req).id))));
  const gradeFor = req => {
    const { id } = course(req);
    const grade = visibleGrade(id, req.params.aid);
    if (!grade) throw bad('Attempt unavailable.');
    return grade;
  };
  app.get(base, wrap(async (req,res) => {
    const c = course(req);
    res.json({ name: c.name, ...evidence(c.id) });
  }));
  app.post(`${base}/:aid/challenge`, wrap(async (req,res) => {
    const grade = gradeFor(req);
    const { id, aid } = req.params;
    const existing = runningJobs(j => j.type === 'challenge' && j.courseId === id && j.aid === aid)[0];
    if (existing) return res.json({jobId:existing.id});
    job(res,{type:'challenge',courseId:id,aid},ctx => challengeGrade(id,grade,req.body?.reason,ctx));
  }));
  app.post(`${base}/:aid/view`, wrap(async (req,res) => {
    const g = gradeFor(req);
    const file = views(req.params.id);
    const opened = readJson(file, {});
    opened[canonical(g.ref)] ||= new Date().toISOString();
    writeJson(file, opened);
    res.json({ solution: g.solutionMd });
  }));
  app.get(`${base}/:aid`, wrap(async (req,res) => {
    const g = gradeFor(req);
    const { id, aid } = req.params;
    const source = g.question || getItem(id, g.ref);
    const images = files(coursePath(id, 'attempts', aid)).filter(f => /^answer-\d+\.png$/.test(f)).sort((a,b) => a.localeCompare(b, 'en', { numeric: true }));
    res.json({ prompt: source?.promptMd || '', transcription: g.transcriptionMd, feedback: g.feedbackMd, parts: g.parts, images, challenge:g.challenge, marksAwarded:g.marksAwarded, maxMarks:g.maxMarks });
  }));
  app.get(`${base}/:aid/:image`, wrap(async (req,res) => {
    gradeFor(req);
    const { id, aid, image } = req.params;
    if (!/^answer-\d+\.png$/.test(image)) throw bad('Invalid image');
    res.sendFile(attempt(id, aid, image));
  }));
  app.post(`${base}/:rowId/retry`, wrap(async (req,res) => {
    const { id } = course(req);
    const row = evidence(id).rows.find(r => r.id === req.params.rowId);
    if (!row) throw bad('Attempt unavailable.');
    const variant = req.body.variant === true;
    if (row.quiz && !variant) throw bad('Use quiz retry for this question.');
    const original = !row.quiz && getItem(id, row.sessionRef || row.key);
    if (!row.quiz && !original) throw bad('Original question no longer available.');
    job(res, { type: 'buildSet', courseId: id }, async ctx => {
      const item = variant ? await generateQuestion(id, { chapterId: row.chapterId, subtopicId: row.topicId, mode: 'variant', difficulty: row.difficulty,
        variantOf: { prompt: row.quiz?.question.promptMd || original.promptMd, skill: row.skill, part: row.label } }, ctx) : original;
      if (!getCourse(id)) throw bad('Course no longer exists.');
      const sid = newId('s');
      saveSession(id, { id: sid, created: Date.now(), title: variant ? 'Similar question' : 'Review attempt', index: 0, status: 'active',
        settings: { hints: false, deferred: true, hide: true, minutes: 0 },
        questions: [{ ref: `${canonical(item.ref)}:${sid}`, marks: item.marks, seconds: 0, flagged: false }] },variant ? undefined : original);
      return { id: sid };
    });
  }));
  app.post(`${base}/:rowId/check`, wrap(async (req,res) => {
    const { id } = course(req);
    const row = evidence(id).rows.find(r => r.id === req.params.rowId && r.quiz);
    if (!row) throw bad('Quiz unavailable.');
    const file = coursePath(id, 'quizzes', `${row.topicId}.json`);
    const rounds = readJson(file, []);
    const question = rounds.find(r => r.id === row.quiz.round).questions[row.index];
    const response = checkAnswer(question, req.body.answer, req.body.confidence);
    const retry = { id: newId('q'), notebook:true, retryOf: row.quiz.round, sectionTitle: row.title, questions: [question], responses: { 0: response }, started: response.at };
    // Keep the current lesson quiz last so a notebook retry never replaces it.
    rounds.splice(rounds.length - 1, 0, retry);
    writeJson(file, rounds);
    res.json(publicQuiz(retry).questions[0]);
  }));
}
