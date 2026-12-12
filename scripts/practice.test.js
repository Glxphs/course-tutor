import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSession, planSet, settingsFor, sessionFor, saveSession } from '../server/pipeline/practice.js';
import { sessionAccess } from '../server/sessionRoutes.js';
import { getItem, publicItem } from '../server/pipeline/items.js';
import { createCourse, deleteCourse, coursePath, writeJson } from '../server/store.js';

const chapters = ['a', 'b', 'c'].map(id => ({ id, subtopics: [{ id: id + '1' }, { id: id + '2' }] }));
const bank = chapters.flatMap(ch => ch.subtopics.map((t, i) => ({ id: t.id, chapterId: ch.id, textLatex: t.id, subtopicIds: [t.id], docId: `doc${i}`, marks: 4, difficulty: 3, order: i })));
const progress = { bank: { a1: { attempts: 1 } }, chapters: {}, subtopics: { b2: { mastery: 10 } }, adaptive: {} };
const defaults = { chapterIds: ['a','b','c'], topics: [], excluded: [], source: 'bank', strategy: 'balanced', count: 3, marks: 0, level: 0, minutes: 15 };
const plan = patch => planSet({ ...defaults, ...patch }, chapters, bank, progress, ['doc0'], () => 0.4);

test('duration budgets are separate from countdowns and fit combinations of questions',()=>{
  assert.equal(plan({targetMinutes:12,minutes:0}).length,2);
  assert.equal(plan({targetMinutes:12,minutes:90}).length,2);
  assert.throws(()=>plan({targetMinutes:1}),/fit/);
  const pool=[6,5,5].map((marks,i)=>({...bank[i],marks}));
  const set=planSet({...defaults,marks:10,strategy:'random'},chapters,pool,progress,[],()=>0.1);
  assert.deepEqual(set.map(q=>q.marks),[5,5]);
  assert.deepEqual(plan({source:'ai',targetMinutes:18}).map(q=>q.marks),[8,4]);
});

test('set creation uses the course paper pace and respects excluded papers',async t=>{
  const course=createCourse('Timing fixture');
  const {id}=course;
  t.after(()=>deleteCourse(id));
  course.docs=[{kind:'paper',id:'doc0'}];
  writeJson(coursePath(id,'topics.json'),{chapters});
  writeJson(coursePath(id,'question-bank.json'),bank);
  writeJson(coursePath(id,'analysis','doc-doc0.json'),{data:{paperMeta:{durationMinutes:24,totalMarks:12}}});
  const create=async patch=>{
    const settings=settingsFor(course,{...defaults,targetMinutes:12,...patch});
    return sessionFor(id,(await buildSession(course,settings)).id);
  };
  const timed=await create({});
  assert.equal(timed.questions.length,1);
  assert.equal(timed.estimate,8);
  assert.equal(timed.settings.pacePapers,1);
  assert.equal((await create({excluded:['doc0']})).questions.length,2);
  await assert.rejects(create({targetMinutes:601}));
  await assert.rejects(create({marks:10}));
});

test('balanced, weak, scoped and unseen practice select without replacement', () => {
  assert.deepEqual(plan({}).map(q => q.ref), ['B:a1','B:b1','B:c1']);
  assert.equal(plan({ strategy: 'weak' })[0].ref, 'B:b2');
  assert.deepEqual(plan({ topics: ['a1','b2'], unseen: true }).map(q => q.ref), ['B:b2']);
  assert.deepEqual(plan({ chapterIds: ['a','b'], excluded: ['doc1'] }).map(q => q.ref), ['B:a1','B:b1']);
  assert.equal(plan({ marks: 8 }).length, 2);
  const set = plan({ count: 10 });
  assert.equal(new Set(set.map(q => q.ref)).size, set.length);
  assert.throws(() => plan({ level: 5 }), /No matching/);
});

test('mixed, multi-concept and mock plans retain the chosen skills and paper allocations', () => {
  const mixed = plan({ source: 'mixed' });
  assert.ok(mixed[0].ref && mixed[1].topicIds && mixed[2].ref);
  const ai = plan({ source: 'ai', strategy: 'combined', chapterIds: ['b'], marks: 11 });
  assert.deepEqual(ai.map(q => q.marks), [8, 3]);
  assert.deepEqual(ai[0].topicIds, ['b1', 'b2']);
  const mock = plan({ source: 'ai', paper: 'doc1' });
  assert.deepEqual(mock.map(q => q.exemplar.id), ['a2','b2','c2']);
  assert.equal(mock.reduce((sum,q) => sum + q.marks,0), 12);
});

test('repeated sets isolate attempts and enforce timed exam policies on the server', async t => {
  const course = createCourse('Disposable practice fixture');
  const { id } = course;
  t.after(() => deleteCourse(id));
  writeJson(coursePath(id, 'topics.json'), { chapters });
  writeJson(coursePath(id, 'question-bank.json'), bank);
  const settings = settingsFor(course, { ...defaults, exam: true, hints: true, count: 1, topics: ['a1'] });
  assert.equal(settings.hints, false);
  assert.equal(settings.deferred, true);
  assert.equal(settings.hide, true);
  const first = sessionFor(id, (await buildSession(course, settings)).id);
  const second = sessionFor(id, (await buildSession(course, settings)).id);
  const ref = first.questions[0].ref;
  assert.notEqual(ref, second.questions[0].ref);
  assert.equal(publicItem(id, getItem(id, ref)).promptMd, 'a1');
  assert.throws(() => sessionAccess(id, `B:b2:${first.id}`, 'read'));
  for (const action of ['hint', 'chat', 'submit']) assert.throws(() => sessionAccess(id, ref, action));
  assert.equal(sessionAccess(id, ref, 'draft').id, first.id);
  first.status = 'finished';
  saveSession(id, first);
  assert.throws(() => sessionAccess(id, ref, 'draft'));
  assert.equal(sessionAccess(id, ref, 'read').status, 'finished');
  assert.throws(() => sessionFor(id, '../invalid'));
  assert.throws(() => settingsFor(course, { ...defaults, count: 200 }));
});
