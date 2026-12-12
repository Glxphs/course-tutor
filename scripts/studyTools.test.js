import test from 'node:test';
import assert from 'node:assert/strict';
import { createCourse, coursePath, deleteCourse, writeJson } from '../server/store.js';
import { saveNote, searchStudy, sourcesFor } from '../server/studyTools.js';

function fixture(t) {
  const c = createCourse('Disposable notes fixture');
  t.after(() => deleteCourse(c.id));
  const sub = { id: 't.1', title: 'Test topic', sources: [{ docId: 'doc', pages:[1,2,3] }] };
  c.docs = [{ id:'doc', name:'Reading', status:'ready', textOnly:true, pageCount:2 }];
  writeJson(coursePath(c.id,'topics.json'), { chapters:[{id:'ch',subtopics:[sub]}] });
  return { c, sub };
}

test('annotations are scoped to the active lesson and reject stale updates', t => {
  const {c,sub} = fixture(t);
  const note = saveNote(c.id,{sid:sub.id,kind:'Note',body:'First draft'});
  const edited = saveNote(c.id,{body:'My edits',version:note.version},note.id);
  assert.equal(edited.version,2);
  assert.equal(edited.sid,sub.id);
  assert.throws(() => saveNote(c.id,{body:'Stale',version:1},note.id),/another tab/);
  assert.throws(() => saveNote(c.id,{sid:'../other',kind:'Note',body:'Invalid'}),/Invalid topic/);
  assert.throws(() => saveNote(c.id,{sid:sub.id,kind:'Bookmark',body:'Wrong page',source:{docId:'doc',page:90}}),/Unknown source/);
});

test('source matching ranks exact pages and excludes missing and out-of-bounds pages', t => {
  const { c, sub } = fixture(t);
  writeJson(coursePath(c.id,'docs','doc','pages','001.txt'), 'Introduction');
  writeJson(coursePath(c.id,'docs','doc','pages','002.txt'), 'Linear equations');
  const pages = sourcesFor(c, sub, 'Linear equations');
  assert.deepEqual(pages.map(p => p.page), [2,1]);
  assert.equal(pages[0].matches,2);
  assert.equal(pages[0].image,false);
  assert.deepEqual(sourcesFor({...c,docs:[]},sub),[]);
});

test('search includes saved notes and public lessons across courses but omits hidden solutions', t => {
  const {c,sub} = fixture(t);
  const second = fixture(t);
  const token = `unique_${c.id}`;
  saveNote(c.id,{sid:sub.id,kind:'Explanation',body:token});
  writeJson(coursePath(second.c.id,'lessons',`${sub.id}.json`), { tutorialMd:token, solutionMd:`secret_${token}` });
  assert.deepEqual(new Set(searchStudy(token).map(h => h.courseId)),new Set([c.id,second.c.id]));
  assert.deepEqual(searchStudy(`secret_${token}`),[]);
});
