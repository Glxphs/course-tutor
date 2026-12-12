import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import { once } from 'node:events';
import { evidence, evidenceRoutes, quizProgress, summarise } from '../server/evidence.js';
import { saveSession } from '../server/pipeline/practice.js';
import { createCourse, deleteCourse, coursePath, readJson, writeJson } from '../server/store.js';

const row = (day, awarded, independent = true, key = `B:${day}`) => ({ at: `2026-01-0${day}T00:00:00.000Z`, key, label: 'a', index: 0, topicId: 't', skill: 'Factorisation', awarded, max: 2, independent });

test('only independent correct responses resolve mistakes and retention requires a delay', () => {
  const failure = row(1, 1);
  const assisted = row(2, 2, false, 'B:1');
  const early = summarise([assisted, failure]);
  assert.equal(early.rows[0].first, false);
  assert.equal(failure.resolved, undefined);
  assert.equal(early.skills[0].streak, 0);
  const later = summarise([failure, assisted, row(3, 2), row(4, 2), row(5, 2)]);
  assert.equal(failure.resolved, row(3, 2).at);
  assert.equal(later.skills[0].retained, 1);
  assert.equal(later.skills[0].independent, 4);
  assert.equal(later.skills[0].status, 'Retained');
  assert.equal(later.skills[0].due, true);
});

test('same skill labels in different topics do not resolve each other', () => {
  const a = row(1, 0);
  const b = { ...row(2, 2), topicId: 'other' };
  assert.equal(summarise([a,b]).skills.length, 2);
  assert.equal(a.resolved, undefined);
});

function fixture(t) {
  const c = createCourse('Disposable evidence test');
  t.after(() => deleteCourse(c.id));
  const file = (...p) => coursePath(c.id, ...p);
  writeJson(file('topics.json'), { chapters: [{ id: 'ch', title: 'Chapter', subtopics: [{ id: 't', title: 'Topic' }] }] });
  const save = (attemptId, grade) => writeJson(file('attempts', attemptId, 'grade.json'), {
    attemptId, at: '2026-01-01T00:00:00Z', ref: 'B:b', maxMarks: 2, marksAwarded: 1, solutionMd: 'Private key', ...grade,
  });
  return { c, file, save };
}

test('hints only affect independent evidence for their own part; old hints cover the whole item',async t=>{
  const {partHintCounts}=await import('../server/pipeline/items.js');
  const {c,save}=fixture(t);
  const prompt='(a) Sketch the graph.\n(b) Solve the equation.';
  const parts=['(a)','(b)'].map((label,index)=>({...row(1,1),label,index,max:1}));
  const targeted={partIndex:0,partLabel:'(a)'};
  const counts=partHintCounts(prompt,parts,[targeted]);
  assert.deepEqual(counts,[1,0]);
  assert.deepEqual(partHintCounts(prompt,parts,[targeted,{}]),[2,1]);
  assert.deepEqual(partHintCounts(prompt,parts,[{...targeted,partLabel:'(b)'}]),[1,1]);
  save('a0000000001',{tutorUsed:false,hintsUsed:1,parts:parts.map((p,i)=>({...p,hintsUsed:counts[i]}))});
  const rows=evidence(c.id).rows.sort((a,b)=>a.index-b.index);
  assert.deepEqual(rows.map(r=>[r.hints,r.independent]),[[1,false],[0,true]]);
  save('a0000000001',{tutorUsed:false,hintsUsed:1,parts});
  assert.ok(evidence(c.id).rows.every(r=>!r.independent));
});

test('legacy grades, solution exposure and partially marked exams stay distinct', t => {
  const { c, file, save } = fixture(t);
  save('a0000000001', {});
  const sid = 's0000000001';
  const s = { id: sid, settings: { deferred: true }, status: 'marking' };
  saveSession(c.id, s);
  writeJson(file('solution-views.json'), { 'B:b': '2026-01-02T00:00:00Z' });
  save('a0000000002', { ref: `B:b:${sid}`, tutorUsed: false, at: '2026-01-03T00:00:00Z', parts: [row(3,1)] });
  const before = evidence(c.id);
  assert.equal(before.rows.length, 1);
  assert.equal(before.rows[0].independent, null);
  assert.equal(before.skills.length, 0);
  saveSession(c.id, { ...s, status: 'finished' });
  const after = evidence(c.id);
  assert.equal(after.rows.length, 2);
  assert.equal(after.rows[0].exposed, true);
  assert.equal(after.skills[0].independent, 0);
  assert.ok(!JSON.stringify(after).includes('Private key'));
});

test('retrying a quiz error keeps the lesson round intact and reveals no unanswered keys', async t => {
  const { c, file } = fixture(t);
  const q = { kind: 'single', options: ['A','B'], correct: [1], promptMd: 'Test', skill: 'Skill', explanation: 'Feedback' };
  const quiz = { id: 'q1', questions: [q, { ...q, explanation: 'UNSEEN' }], responses: { 0: { answer: [0], right: false, at: '2026-01-01T00:00:00Z' } } };
  const path = file('quizzes', 't.json');
  writeJson(path, [quiz]);
  const app = express();
  app.use(express.json());
  evidenceRoutes(app, { course: () => c, wrap: fn => fn });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}/api/courses/${c.id}/evidence`;
  assert.ok(!(await fetch(url).then(r => r.text())).includes('UNSEEN'));
  const result = await fetch(`${url}/q1-0/check`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ answer: [1], confidence: 'likely' }) }).then(r => r.json());
  assert.equal(result.feedback.right, true);
  assert.deepEqual(readJson(path, []).at(-1), quiz);
  assert.deepEqual(quizProgress(c.id).t, { answered: 1, correct: 1 });
  assert.deepEqual(evidence(c.id).rows.map(r => r.quiz.latest), [true, false]);
  assert.equal(evidence(c.id).rows[0].independent, false);
});

test('notebook and tally agree on older, reindexed and out-of-order attempts', t => {
  const { c, file } = fixture(t);
  const q = { promptMd: 'Repeated prompt', skill: 'Signs', options: ['A', 'B'] };
  const round = (id, day, right, retryOf) => ({ id, retryOf, questions:[q], responses:{0:{right, at:`2026-01-0${day}`}} });
  const original = round('first',1,false);
  original.questions.unshift({ ...q, promptMd:'Unanswered' });
  original.responses = {1:original.responses[0]};
  const focused = round('focused',2,true,'first');
  const retry = {...round('retry',3,false,'focused'),notebook:true};
  const other = {...round('other',4,true),sectionKey:'another'};
  for (const history of [[retry,focused,other,original], [original,focused,retry,other]]) {
    writeJson(file('quizzes','t.json'), history);
    assert.deepEqual(quizProgress(c.id).t,{answered:2,correct:1});
    const misses = evidence(c.id).rows.filter(r=>r.quiz.latest && r.awarded < r.max);
    assert.deepEqual(misses.map(r=>r.id),['retry-0']);
  }
  writeJson(file('quizzes','t.json'), [round('a',1,false,'b'),round('b',2,true,'a')]);
  assert.deepEqual(quizProgress(c.id).t,{answered:1,correct:1});
});
