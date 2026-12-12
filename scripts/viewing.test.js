import test from 'node:test';
import assert from 'node:assert/strict';
import { viewingNote } from '../server/pipeline/items.js';

test('the tutor note describes the open check question and keeps the answer back until it is checked', () => {
  const note = viewingNote({ step: 'Read', part: { number: 3, total: 8, title: 'Eigenvalues' },
    question: { where: 'Quick check for part 3', number: 1, total: 2, prompt: 'Which?', options: ['a', 'b'], selected: 'B' } });
  assert.match(note, /Reading part 3 of 8: Eigenvalues/);
  assert.match(note, /question 1 of 2\nWhich\?\n  A\. a\n  B\. b/);
  assert.match(note, /current choice: B/);
  assert.match(note, /do not give the answer/);
  const checked = viewingNote({ question: { where: 'Quiz', number: 2, total: 2, prompt: 'Why?', right: false, explanation: 'Because.' } });
  assert.match(checked, /Already checked: incorrect\. Explanation shown: Because\./);
});

test('the tutor note ignores unknown fields and caps long text', () => {
  assert.equal(viewingNote(undefined), '');
  assert.equal(viewingNote('Read'), '');
  assert.equal(viewingNote({ secret: 'x', question: { prompt: 42 } }), '');
  const note = viewingNote({ step: 'Read', part: { number: 1, total: 1, title: 'T', text: 'x'.repeat(10000) },
    question: { where: 'Q', number: 1, total: 1, prompt: 'p'.repeat(10000), options: Array(20).fill('o') } });
  assert.ok(note.length < 7000);
  assert.ok(!note.includes('  I. o'));
});
