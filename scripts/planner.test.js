import test from 'node:test';
import assert from 'node:assert/strict';
import { readiness, schedule, topicStats, validatePlan } from '../server/planner.js';

const date = '2026-12-12';
const settings = { weekly: [0,40,40,40,40,40,30], target: 80, exam: '2026-12-16', chapters: [] };
const chapters = [{ id: 'c', title: 'Chapter', subtopics: [{ id: 'a' }, { id: 'b' }, { id: 'd' }] }];
const data = { chapters, skills: [{ topicId: 'b', next: Date.parse('2026-12-10T00:00:00Z'), name: 'Recall' }], rows: [
  { topicId: 'a', first: true, independent: true, awarded: 3, max: 4, at: '2026-12-05T03:00:00Z' },
  { topicId: 'a', first: false, independent: true, awarded: 4, max: 4, at: '2026-12-06T03:00:00Z' },
  { topicId: 'b', first: true, independent: false, awarded: 4, max: 4, at: '2026-12-05T03:00:00Z' },
  { topicId: 'b', first: true, independent: true, quiz: {}, awarded: 1, max: 1, at: '2026-12-06T03:00:00Z' },
] };
const bank = [{ docId: 'p', subtopicIds: ['a','b'], marks: 4 }, { docId: 'p', subtopicIds: ['b'], marks: 3 }];
const topics = topicStats(data,bank,new Set(['p']),new Map([['a',41]]));

test('readiness uses independent first attempts and preserves uncertainty for untested topics', () => {
  assert.equal(readiness([]),null);
  assert.equal(readiness(topics.slice(1)),null);
  assert.deepEqual(readiness(topics), { tested: 1, samples: 1, low: 25, high: 92 });
  assert.equal(topics[0].seconds,41);
  assert.equal(topics[0].paperMarks,2);
  assert.equal(topics[1].paperMarks,5);
  assert.equal(topics[1].papers,1);
});

test('due skills lead, days off stay clear, forecasts fit budgets and stop on the exam', () => {
  const forecast = schedule(topics,{ settings, days: {} },date,-480);
  assert.equal(forecast[0].tasks[0].detail,'Recall');
  assert.equal(forecast[1].tasks.length,0);
  assert.equal(forecast.at(-1).date,settings.exam);
  for (const d of forecast) assert.ok(d.tasks.reduce((n,t) => n + t.minutes,0) <= d.budget);
  assert.deepEqual(schedule(topics,{ settings, days: {} },'2026-12-17',0),[]);
});

test('local date boundaries, overrides, completed work and missed reviews survive rescheduling', () => {
  const days = { [date]: { minutes: 7, done: [] } };
  const planned = schedule(topics,{settings,days},date,-480);
  assert.equal(planned[0].tasks[0].minutes,7);
  const next = { ...settings, weekly: Array(7).fill(10) };
  assert.equal(schedule(topics,{settings:next,days},'2026-12-13',-480)[0].tasks[0].id,'b');
  days[date].done = planned[0].tasks;
  assert.equal(schedule(topics,{settings:next,days},date,-480)[0].tasks[0].done,true);
  assert.notEqual(schedule(topics,{settings:next,days},'2026-12-13',-480)[0].tasks[0].id,'b');
  const recent = [{ ...topics[0], last: Date.parse('2026-12-11T18:00:00Z') }];
  assert.equal(schedule(recent,{settings,days:{}},date,-480)[0].tasks.length,0);
  assert.equal(schedule(recent,{settings,days:{}},date,0)[0].tasks.length,1);
});

test('planner validates scope, calendar dates and time limits', () => {
  assert.deepEqual(validatePlan(settings,chapters),settings);
  for (const patch of [{ exam: '2026-02-30' },{ weekly: [0] },{ weekly:Array(7).fill(-1) },{ target: 101 },{ chapters:['missing'] }]) {
    assert.throws(() => validatePlan({...settings,...patch},chapters));
  }
});
