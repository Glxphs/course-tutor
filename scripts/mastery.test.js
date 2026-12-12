import test from 'node:test';
import assert from 'node:assert/strict';
import { courseMastery } from '../web/src/lib/mastery.js';

function result(rows) {
  const progress = { chapters: { removed: { mastery: 100 } }, subtopics: { old: { mastery: 100 } } };
  const chapters = rows.map((row, i) => ({
    id: String(i),
    subtopics: row.map((mastery, j) => {
      const id = `${i}.${j}`;
      if (mastery != null) progress.subtopics[id] = { mastery };
      return { id };
    }),
  }));
  return courseMastery(chapters, progress);
}

test('empty and untouched outlines ignore marks from removed chapters and topics', () => {
  for (const rows of [[], [[null], [null, null]]]) {
    const { score, assessed } = result(rows);
    assert.equal(score, 0);
    assert.equal(assessed, 0);
  }
});

test('unassessed chapters count as zero but only real marks count as assessments', () => {
  const { score, assessed } = result([[80], [0], [null]]);
  assert.equal(score, 27);
  assert.equal(assessed, 2);
});

test('a perfect mark covers only the assessed topic within its chapter', () => {
  const { score, scores } = result([[100, null, null, null], [null]]);
  assert.equal(scores.get('0'), 25);
  assert.equal(scores.get('1'), 0);
  assert.equal(score, 13);
});

test('only full mastery rounds to 100 even in large outlines', () => {
  const perfect = Array(250).fill(100);
  assert.equal(result([perfect, [100]]).score, 100);
  const partial = result([[...perfect, null]]);
  assert.equal(partial.scores.get('0'), 99);
  assert.equal(partial.score, 99);
  assert.equal(result([...perfect.map(n => [n]), [null]]).score, 99);
});

test('a chapter with no topic breakdown uses its recorded mark', () => {
  const progress = { chapters: { a: { mastery: 85 } }, subtopics: {} };
  assert.equal(courseMastery([{ id: 'a', subtopics: [] }], progress).score, 85);
});
