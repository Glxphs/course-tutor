import test from 'node:test';
import assert from 'node:assert/strict';
import {generatedPrompt} from '../web/src/lib/generatedPrompt.js';
import {getItem} from '../server/pipeline/items.js';
import {createCourse,coursePath,deleteCourse,readJson,writeJson} from '../server/store.js';

test('copied question headings disappear without changing subparts or prose',()=>{
  const body='This problem has three parts.\n\n(a) Solve $x=7$. (4 points)\n(b) Refer to Problem 7.';
  for (const prefix of ['**Problem 7. (20 points)** ', '**Problem 7. (20 points)**\n\n','### Question 12: [20 marks]\n', 'Q7. ', '**Question 2**: ', 'Problem 1\n']) {
    assert.equal(generatedPrompt(prefix+body,20),body);
  }
  for (const text of ['Question 7 asks for a proof.', 'Problem 7.2 is optional.', '(a) Problem 7.', '1. Compute x', 'Q7 is a circuit.', '```\nProblem 7.\n```']) assert.equal(generatedPrompt(text,20),text);
  assert.equal(generatedPrompt('Problem 7. (4 points) Find x.',20),'(4 points) Find x.');
});

test('saved practice prompts are cleaned on read without rewriting source files or past papers',t=>{
  const {id}=createCourse('Question numbering fixture');
  t.after(()=>deleteCourse(id));
  const promptMd='**Problem 7. (15 points)**\n\n(a) Find x.\n(b) Check x.';
  const file=coursePath(id,'generated','g1.json');
  writeJson(file,{promptMd,marks:15});
  writeJson(coursePath(id,'question-bank.json'),[{id:'b1',textLatex:promptMd,marks:15}]);
  assert.equal(getItem(id,'G:g1:s123').promptMd,'(a) Find x.\n(b) Check x.');
  assert.equal(getItem(id,'B:b1:s123').promptMd,promptMd);
  assert.equal(readJson(file).promptMd,promptMd);
});
