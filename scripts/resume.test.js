import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { analyzeCourse, classifyDocs } from '../server/pipeline/analyze.js';
import { resolveTask } from '../server/llm/provider.js';
import { createCourse, deleteCourse, coursePath, saveCourse, getCourse, writeJson, getTopics } from '../server/store.js';

const ctx={progress(){},emit(){}};
test('a one-time provider choice takes priority without changing saved task settings',()=>{
  const settings={provider:'claude',codexAnalysisModel:'reader',codexModel:'writer',tasks:{organise:{provider:'antigravity',model:'custom'}}};
  assert.equal(resolveTask('map',settings,'codex').model,'reader');
  assert.equal(resolveTask('organise',settings,'codex').model,'writer');
  assert.equal(resolveTask('organise',settings).provider,'antigravity');
  assert.equal(resolveTask('organise',settings).model,'custom');
});
const mapped={data:{summary:'summary',sections:[],terms:[],notation:[],questions:[]}};
function setup(t,count=2) {
  const c=createCourse('Resume test');
  t.after(()=>deleteCourse(c.id));
  const file=(...parts)=>coursePath(c.id,...parts);
  c.docs=Array.from({length:count},(_,i)=>({id:`d${i}`,kind:'notes',status:'ready',name:`Doc${i}`,pageCount:23,textOnly:true,hash:`hash${i}`}));
  const chapters=c.docs.map((d,i)=>({id:`ch${i}`,title:`Chapter ${i}`,subtopics:[{id:`ch${i}.1`,title:`Topic ${i}`,sources:[{docId:d.id}]}]}));
  for (const [i,d] of c.docs.entries()) {
    writeJson(file('analysis',`doc-${d.id}.json`),{hash:d.hash,data:mapped.data});
    writeJson(file('lessons',`ch${i}.1.json`),{id:i});
  }
  writeJson(file('topics.json'),{chapters});
  saveCourse(c);
  return {c,file,chapters};
}

test('incremental classification omits previous lecture excerpts and keeps evidence for paper matching',async t=>{
  const {c,file}=setup(t,12);
  for (const [i,d] of c.docs.entries()) {
    d.kind=i%2 ? 'notes' : 'slides';
    d.textOnly=false;
    d.detectedTitle=`Lecture ${i}`;
    writeJson(file('docs',d.id,'pages','001.txt'),'Previous lecture excerpt '.repeat(80));
  }
  const add=(id,kind,content)=>{
    c.docs.push({id,kind,name:`${id}.pdf`,status:'ready',pageCount:1,hash:id});
    writeJson(file('docs',id,'pages','001.txt'),content);
  };
  add('oldpaper','paper','Existing exam form A');
  add('answers','auto','New solutions form A');
  add('key','auto','Solutions for worksheet B');
  add('worksheet','auto','Worksheet B');
  add('unmatched','auto','Other solutions');
  saveCourse(c);
  await classifyDocs(c.id,ctx,async opt=>{
    assert.equal(opt.task,'classify');
    assert.doesNotMatch(opt.prompt,/Previous lecture excerpt|docs\/d\d+\/pages/);
    assert.match(opt.prompt,/Lecture 11/);
    assert.match(opt.prompt,/Existing exam form A/);
    assert.match(opt.prompt,/New solutions form A/);
    assert.match(opt.prompt,/docs\/answers\/pages\/001.png/);
    assert.match(opt.prompt,/docs\/oldpaper\/pages\/001.png/);
    assert.match(opt.prompt,/# Classify these\nanswers, key, worksheet, unmatched\n/);
    assert.ok(opt.prompt.length<3000);
    t.diagnostic(`Classification prompt: ${opt.prompt.length} characters; omitted 12 x 1500 characters of cached lecture excerpts.`);
    return {data:{docs:[
      {docId:'answers',kind:'scheme',pairsWithDocId:'oldpaper'},
      {docId:'key',kind:'scheme',pairsWithDocId:'worksheet'},
      {docId:'worksheet',kind:'exercises'},
      {docId:'unmatched',kind:'scheme',pairsWithDocId:'d0'},
      {docId:'oldpaper',kind:'notes'},
    ]}};
  });
  const files=new Map(getCourse(c.id).docs.map(d=>[d.id,d]));
  assert.equal(files.get('oldpaper').kind,'paper');
  assert.equal(files.get('answers').paperOf,'oldpaper');
  assert.equal(files.get('key').paperOf,'worksheet');
  assert.equal(files.get('unmatched').paperOf,undefined);
  await classifyDocs(c.id,ctx,()=>assert.fail('Nothing left to classify'));
});

test('unchanged course reuses full documents and the outline without provider calls',async t=>{
  const {c,chapters}=setup(t);
  await analyzeCourse(c.id,ctx,[],async opt=>{
    assert.equal(opt.task,'organise');
    return {data:{chapters,questionTags:[],styleGuideMd:'saved style'}};
  });
  const before=getTopics(c.id);
  const events=[];
  await analyzeCourse(c.id,{...ctx,progress:(message,meta)=>events.push({message,...meta})},[],()=>assert.fail('Unexpected provider call'));
  assert.deepEqual(getTopics(c.id),before);
  assert.deepEqual(events.filter(e=>e.doneDoc).map(e=>e.doneDoc),['d0','d1']);
  assert.equal(events.filter(e=>e.reusedDoc).length,2);
  assert.ok(!events.some(e=>e.organising || e.readingDoc));
  assert.ok(events.some(e=>e.message.includes('Reused saved analysis for 2 of 2 files')));
  assert.ok(!events.some(e=>e.message.includes('Organising chapters')));
});

test('provider switch resumes page groups and preserves unrelated lessons and chapter data',async t=>{
  const {c,file,chapters}=setup(t);
  const calls=[];
  await assert.rejects(analyzeCourse(c.id,ctx,['d0'],async opt=>{
    calls.push(opt.task);
    if (calls.length===2) throw Error('Usage limit');
    return mapped;
  }),/Usage limit/);
  assert.deepEqual(calls,['map','map']);
  assert.equal(getCourse(c.id).analysis.selective,true);
  assert.ok(fs.existsSync(file('lessons','ch0.1.json')));
  const updated=chapters.map(ch=>({...ch,title:ch.title+' updated'}));
  const reduce={data:{chapters:updated,questionTags:[],styleGuideMd:'style'}};
  const resumed=[];
  const steps=[];
  await analyzeCourse(c.id,{...ctx,progress:(_,meta)=>{if (meta) steps.push(meta);}},[],async opt=>{
    resumed.push(opt.task);
    if (opt.task==='organise') return reduce;
    assert.match(opt.prompt,/this chunk: 19-23/);
    return mapped;
  });
  assert.deepEqual(resumed,['map','organise']);
  assert.deepEqual(steps.filter(step=>step.range),[{readingDoc:'d0',range:{first:19,last:23,parts:true}}]);
  assert.deepEqual(steps.filter(step=>step.reusedDoc).map(step=>step.doneDoc),['d1']);
  assert.equal(steps.filter(step=>step.organising).length,1);
  assert.deepEqual(getTopics(c.id).chapters,[updated[0],chapters[1]]);
  assert.equal(fs.existsSync(file('lessons','ch0.1.json')),false);
  assert.ok(fs.existsSync(file('lessons','ch1.1.json')));
  assert.equal(getCourse(c.id).analysis.status,'done');
});

test('failed outline commit restores the previous lessons and retry only organises',async t=>{
  const {c,file,chapters}=setup(t);
  const data={chapters,questionTags:[]};
  await assert.rejects(analyzeCourse(c.id,ctx,['d0'],async opt=>opt.task==='map'?mapped:{data}),/data/);
  assert.ok(fs.existsSync(file('lessons','ch0.1.json')));
  assert.deepEqual(getTopics(c.id),{chapters});
  await analyzeCourse(c.id,ctx,[],async opt=>{
    assert.equal(opt.task,'organise');
    return {data:{...data,styleGuideMd:'ok'}};
  });
});

test('a provider limit stops new page groups and queued documents',async t=>{
  const {c}=setup(t,7);
  let calls=0;
  await assert.rejects(analyzeCourse(c.id,ctx,c.docs.map(d=>d.id),async ()=>{
    if (++calls===1) throw Error('No credits');
    await new Promise(resolve=>setTimeout(resolve,15));
    return mapped;
  }),/No credits/);
  assert.equal(calls,3);
});
