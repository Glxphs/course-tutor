import test from 'node:test';
import assert from 'node:assert/strict';
import { practicePool } from '../web/src/lib/practicePool.js';

const bank = [
  { chapterId:'a', subtopicIds:['a1'], docId:'one', difficulty:1 },
  { chapterId:'b', subtopicIds:['b1','a1'], docId:'two', difficulty:2 },
  { chapterId:'b', subtopicIds:['b2'], docId:'two', difficulty:1 },
];
const matches = patch => practicePool(bank, {chapterIds:['a'],topics:['a1'],excluded:[],...patch}, q => q === bank[0]);

test('topic coverage includes secondary tags once while chapter ranges use primary chapters', () => {
  assert.deepEqual(matches({}), bank.slice(0,2));
  assert.deepEqual(matches({topics:['a1','b1'],chapterIds:['a','b']}), bank.slice(0,2));
  assert.deepEqual(matches({topics:[]}), [bank[0]]);
});

test('set preview respects exclusions, difficulty, attempted questions and paper blueprints', () => {
  assert.deepEqual(matches({excluded:['two']}), [bank[0]]);
  assert.deepEqual(matches({strategy:'unseen'}), [bank[1]]);
  assert.deepEqual(matches({level:2}), [bank[1]]);
  assert.deepEqual(matches({strategy:'combined'}), [bank[1]]);
  assert.deepEqual(matches({paper:'two',excluded:['two']}), bank.slice(1));
});
