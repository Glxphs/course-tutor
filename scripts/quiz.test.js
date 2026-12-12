import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import { checkAnswer, prepareQuestions, publicQuiz, quizRoutes, generateChecks } from '../server/pipeline/quiz.js';
import { lessonSections } from '../web/src/lib/lessonSections.js';
import { startJob } from '../server/jobs.js';
import { prepareLessonQuizzes } from '../server/pipeline/quiz.js';
import { createCourse, coursePath, deleteCourse, readJson, writeJson } from '../server/store.js';
import { evidence, quizProgress } from '../server/evidence.js';

const choice = { kind: 'single', promptMd: '2+2?', skill: 'Addition', options: ['3', '4'], correct: [1], reasons: ['One too few', 'Two pairs'], explanation: 'Count both pairs.', docId: 'doc', page: 1 };
const multiple = { ...choice, kind: 'multiple', promptMd: 'Even numbers?', options: ['2', '4', '5'], correct: [0, 1], reasons: ['Even', 'Even', 'Odd'] };
const binary = { ...choice, kind: 'boolean', promptMd: '3 is even.', options: ['True', 'False'], reasons: ['Odd', 'Odd'] };
const numeric = { ...choice, kind: 'number', promptMd: '1 divided by 3?', value: 0.333, tolerance: 0.003, page: 25 };
const questions = prepareQuestions([choice, multiple, binary, numeric], [{ docId: 'doc', pages: [1] }]);

test('course quiz tallies count the latest answer across focused and notebook retries',t=>{
  const {id}=createCourse('Disposable quiz totals');
  t.after(()=>deleteCourse(id));
  writeJson(coursePath(id,'topics.json'),{chapters:[{id:'ch1',subtopics:[{id:'ch1.1'},{id:'ch1.2'}]}]});
  const file=coursePath(id,'quizzes','ch1.1.json');
  const first={id:'base',questions,responses:{0:{right:true,at:'2026-01-01'},1:{right:false,at:'2026-01-01'}}};
  const focus={id:'focus',retryOf:'base',questions:[questions[1]],responses:{0:{right:true,at:'2026-01-02'}}};
  const notebook={id:'again',notebook:true,retryOf:'focus',questions:focus.questions,responses:{0:{right:false,at:'2026-01-03'}}};
  writeJson(file,[first,focus]);
  assert.deepEqual(quizProgress(id)['ch1.1'],{correct:2,answered:2});
  writeJson(file,[first,focus,notebook,{...first,id:'other',sectionKey:'different',responses:{0:{right:false,at:'2026-01-04'}}}]);
  writeJson(coursePath(id,'quizzes','removed.json'),[first]);
  const totals=quizProgress(id);
  assert.deepEqual(Object.keys(totals),['ch1.1']);
  assert.deepEqual(totals['ch1.1'],{correct:1,answered:3});
});

test('whole lesson prepares all checks and the lesson quiz once, with no reader attached',async t=>{
  const {id}=createCourse('Disposable whole lesson');
  t.after(()=>deleteCourse(id));
  const sid='ch1.1';
  const tutorialMd=Array.from({length:7},(_,i)=>`### Concept ${i+1}\n\nExplanation ${i+1}.`).join('\n\n');
  writeJson(coursePath(id,'topics.json'),{chapters:[{id:'ch1',subtopics:[{id:sid,title:'Addition',sources:[],objectives:[]}]}]});
  writeJson(coursePath(id,'lessons',`${sid}.json`),{title:'Addition',subtopicId:sid,chapterId:'ch1',tutorialMd,exercise:{promptMd:'Find the sum.',marks:2}});
  let calls=0;
  const invoke=async ({schema})=>{
    calls++;
    if(schema.properties.questions) return {data:{questions:[choice,multiple,binary]}};
    return {data:Object.fromEntries(schema.required.map(k=>[k,[1,2].map(n=>({...choice,promptMd:`${k} question ${n}`,options:['3','4','5'],reasons:['Low','Right','High']}))]))};
  };
  const jobs=prepareLessonQuizzes(id,sid,invoke);
  assert.equal(jobs.length,2);
  assert.ok(jobs.every(job=>job.automatic===true),'quizzes made when a lesson opens are marked automatic');
  assert.deepEqual(prepareLessonQuizzes(id,sid,invoke).map(j=>j.id),jobs.map(j=>j.id));
  await new Promise(resolve=>setImmediate(resolve));
  for(const job of jobs) assert.equal(job.status,'done',job.error?.message);
  const saved=readJson(coursePath(id,'quizzes',`${sid}.json`),[]);
  assert.equal(saved.filter(q=>q.sectionKey).length,7);
  assert.equal(saved.filter(q=>q.sectionKey).flatMap(q=>q.questions).length,14);
  assert.equal(saved.filter(q=>!q.sectionKey).length,1);
  assert.deepEqual(prepareLessonQuizzes(id,sid,invoke),[]);
  assert.equal(calls,3);
});

test('reading parts keep Markdown examples together and divide long explanations',()=>{
  const prose='example '.repeat(65).trim();
  const code='```python\n### not a title\n\nprint(1)\n```';
  const math='$$\nA=1\n\nB=2\n$$';
  const parts=lessonSections(`# Course\n\n### First\n\n${prose}\n\n${code}\n\n${math}\n\n${prose}\n\n#### Last\n\nA | B\n---|---\n1 | 2`);
  assert.deepEqual(parts.map(p=>p.title),['First','First (2)','Last']);
  assert.ok(parts[0].body.includes(code) && parts[0].body.includes(math));
  assert.equal(parts[1].body,prose);
  assert.ok(parts[2].body.endsWith('1 | 2'));
});

test('section checks recover saved batches, keep keys private and isolate retries and tutorial versions',async t=>{
  const c=createCourse('Disposable reading checks');
  t.after(()=>deleteCourse(c.id));
  const sid='ch1.1', path=dir=>coursePath(c.id,dir,`${sid}.json`);
  writeJson(coursePath(c.id,'topics.json'),{chapters:[{id:'ch1',subtopics:[{id:sid,title:'Test',sources:[],objectives:[]}]}]});
  writeJson(path('lessons'),{tutorialMd:Array.from({length:7},(_,i)=>`### Idea ${i+1}\n\nRead ${i+1}.`).join('\n\n')});
  writeJson(path('tutorials'),{'In depth':{markdown:'### Expanded\n\nExample'}});
  writeJson(path('quizzes'),[{id:'cumulative',responses:{},questions}]);
  const app=express();
  const calls=[];
  const providers=[];
  const invoke=async ({schema,prompt,providerOnce})=>{
    providers.push(providerOnce);
    calls.push(schema.required);
    assert.deepEqual(Object.keys(JSON.parse(prompt).sections),schema.required);
    const qs=[0,1].map(n=>({...choice,promptMd:`Add ${n}`,options:['3','4','5'],reasons:['Low','Yes','High']}));
    if(calls.length===2) return {data:{section7:[choice,qs[1]]}};
    return {data:Object.fromEntries(schema.required.map(k=>[k,qs]))};
  };
  let finish;
  const gate=new Promise(resolve=>{finish=resolve;});
  let job;
  app.use(express.json());
  quizRoutes(app,{course:()=>c,wrap:fn=>fn,job:(res,meta,fn)=>{
    job=startJob(meta,async ctx=>{await gate;return fn(ctx);});
    res.json({jobId:job.id});
  },generateSections:(...args)=>generateChecks(...args,invoke)});
  app.use((err,req,res,next)=>res.status(400).json({error:err.message}));
  const server=app.listen(0,'127.0.0.1');
  t.after(()=>server.close());
  await once(server,'listening');
  const url=`http://127.0.0.1:${server.address().port}/api/courses/${c.id}/lessons/${sid}/quiz`;
  const get=(suffix='/sections')=>fetch(url+suffix).then(r=>r.json());
  const post=body=>fetch(url+'/sections',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}).then(r=>r.json());
  const key=(await get()).sections[0].key;
  const ensure={action:'ensure',key};
  const started=await post(ensure);
  assert.ok(started.jobId);
  assert.equal(job.automatic,false,'a check the student asked for is not automatic');
  assert.deepEqual(await post(ensure),started);
  assert.equal((await get()).jobId,started.jobId);
  assert.equal((await get('')).jobId,undefined);
  finish();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(job.status,'error');
  assert.equal((await get()).paused.kind,'failed');
  assert.equal((await get('')).paused,undefined);
  assert.equal((await get('/sections?mode=In%20depth')).paused,undefined);
  assert.equal((await post({...ensure,automatic:true})).paused.kind,'failed');
  assert.deepEqual(prepareLessonQuizzes(c.id,sid,invoke),[]);
  assert.equal(calls.length,2);
  assert.equal((await get()).sections.filter(s=>s.quiz).length,6);
  assert.ok((await post({...ensure,providerOnce:'unknown'})).error);
  const beforeResume=(await get()).sections.slice(0,6);
  await post({...ensure,providerOnce:'codex'});
  assert.equal(job.status,'done');
  assert.deepEqual(providers,[undefined,undefined,'codex']);
  assert.equal((await get()).paused,undefined);
  assert.deepEqual((await get()).sections.slice(0,6),beforeResume);
  const {sections}=await post(ensure);
  assert.equal(calls.length,3);
  assert.deepEqual(calls[2],['section7']);
  assert.ok(sections.every(s=>s.quiz.questions.length===2 && s.quiz.questions.every(q=>!q.feedback && !('correct' in q))));
  const roundId=sections[0].quiz.id;
  const check={action:'check',key,roundId,index:0,answer:[0]};
  assert.equal((await post(check)).sections[0].quiz.questions[0].feedback.right,false);
  await post({...check,index:1,answer:[1]});
  const retry=(await post({action:'retry',roundId,key,scope:'missed'})).sections;
  assert.equal(retry[0].quiz.questions.length,1);
  assert.deepEqual(retry[0].score,{answered:2,correct:1,total:2});
  assert.equal(retry[0].quiz.questions[0].feedback,null);
  const corrected=await post({...check,roundId:retry[0].quiz.id,answer:[1]});
  assert.deepEqual(corrected.sections[0].score,{answered:2,correct:2,total:2});
  const restart=await post({action:'retry',key,roundId:retry[0].quiz.id,scope:'all'});
  assert.deepEqual(restart.sections[0].score,{answered:0,correct:0,total:2});
  assert.deepEqual(retry[1],sections[1]);
  assert.ok((await post(check)).error);
  assert.equal((await get('')).quiz.id,'cumulative');
  assert.equal((await get('/sections?mode=In%20depth')).sections[0].quiz,null);
  assert.ok((await get('/sections?mode=invalid')).error);
  writeJson(path('lessons'),{tutorialMd:'Updated.'});
  assert.ok((await post(ensure)).error);
  writeJson(path('lessons'),{tutorialMd:'### One\n\nFirst.\n\n### Two\n\nSecond.\n\n### Three\n\nThird.'});
  const changed=(await get()).sections;
  const one={action:'ensure',scope:'part',key:changed[1].key};
  assert.ok((await post({...one,scope:'unknown'})).error);
  await post(one);
  assert.equal(job.status,'done');
  assert.deepEqual(calls.at(-1),['section2']);
  assert.equal(providers.at(-1),undefined);
  const cached=await post(one);
  assert.deepEqual(cached.sections.map(s=>!!s.quiz),[false,true,false]);
  assert.equal(calls.length,4);
  await post({...one,scope:'all'});
  assert.deepEqual(calls.at(-1),['section1','section3']);
  assert.equal((await get()).sections[1].quiz.id,cached.sections[1].quiz.id);
  writeJson(path('lessons'),{tutorialMd:' '});
  assert.ok((await get()).error);
});

test('quiz rejects ambiguous keys, duplicates and ungrounded citations', () => {
  assert.equal(questions[3].source, null);
  assert.deepEqual(questions[0].source, { docId: 'doc', page: 1 });
  for (const q of [binary, { ...choice, correct: [2] }, { ...choice, options: ['A', 'a'] }, { ...choice, reasons: [] }, { ...numeric, tolerance: -1 }]) {
    assert.throws(() => prepareQuestions([q, binary, multiple], []));
  }
});

test('quiz scores exact sets, booleans and numeric boundaries without coercing blanks', () => {
  assert.equal(checkAnswer(multiple, [1, 0], 'likely').right, true);
  assert.equal(checkAnswer(multiple, [1], '').right, false);
  assert.equal(checkAnswer(binary, [1], '').right, true);
  assert.equal(checkAnswer(numeric, '0.33', '').right, true);
  assert.equal(checkAnswer(numeric, '0.32', '').right, false);
  for (const answer of ['', ' ', null, 'Infinity', '0x01', '3a']) assert.throws(() => checkAnswer(numeric, answer, ''));
  for (const answer of [[1, 1], [-1], ['1'], [], [0, 1]]) assert.throws(() => checkAnswer(choice, answer, ''));
});

test('numeric quizzes compare equivalent fractions and decimal bounds without rounding answers', () => {
  const half = {...numeric,value:0.5,tolerance:0};
  for (const input of ['1/2','0.5','5e-1',' 1.5 / 3 ','-1 / -2','1\u20442','+5.E-1']) {
    const result = checkAnswer(half,input,'likely');
    assert.equal(result.right,true,input);
    assert.equal(result.answer,input);
  }
  assert.ok(checkAnswer(numeric,'1/3','').right);
  assert.ok(checkAnswer(numeric,'336/1000','').right);
  assert.ok(!checkAnswer(numeric,'0.33600000000000000001','').right);
  assert.ok(!checkAnswer(half,'50000000000000001/100000000000000000','').right);
  assert.ok(checkAnswer({...half,value:-0.5},'\u22121/2','').right);
  for (const input of ['1/0','0/-0','1/','/2','1/2/3','2+1','1e309','1e-9999','0x10/2','1'.repeat(121)]) {
    assert.throws(()=>checkAnswer(half,input,''),/nonzero denominator/);
  }
});

test('public quiz omits all private fields until each question is marked', () => {
  const view = publicQuiz({ id: 'q', questions, responses: { 0: checkAnswer(choice, [1], 'certain') } });
  assert.equal(view.questions[0].feedback.explanation, choice.explanation);
  for (const q of view.questions.slice(1)) {
    assert.equal(q.feedback, null);
    assert.deepEqual(Object.keys(q).sort(), ['feedback', 'kind', 'options', 'promptMd', 'source']);
  }
});

test('stored attempts survive refresh, double submissions and retries with stale tabs', async t => {
  const c = createCourse('Disposable quiz test');
  t.after(() => deleteCourse(c.id));
  const file = coursePath(c.id, 'quizzes', 'ch1.1.json');
  writeJson(file, [{ id: 'q', questions, responses: {} }]);
  const app = express();
  app.use(express.json());
  quizRoutes(app, { course: () => c, wrap: fn => fn });
  app.use((err, req, res, next) => res.status(400).json({ error: err.message }));
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}/api/courses/${c.id}/lessons/ch1.1/quiz`;
  const post = body => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json());
  const attempt = { action: 'check', roundId: 'q', index: 0, answer: [0], confidence: 'certain' };
  assert.ok((await post({action:'retry',scope:'missed',roundId:'q'})).error);
  assert.ok((await post({...attempt,index:3,answer:'1/0'})).error);
  assert.deepEqual(readJson(file,[])[0].responses,{});
  const checked=await post({...attempt,index:3,answer:'1/3'});
  assert.equal(checked.quiz.questions[3].feedback.right,true);
  assert.equal(readJson(file,[])[0].responses[3].answer,'1/3');
  const first = await post(attempt);
  assert.equal(first.quiz.questions[0].feedback.right, false);
  assert.deepEqual(await post({ ...attempt, answer: [1] }), first);
  assert.deepEqual(await fetch(url).then(r => r.json()), first);
  const retry = await post({ action: 'retry', roundId: 'q' });
  assert.notEqual(retry.quiz.id, 'q');
  assert.equal(retry.quiz.questions[0].feedback, null);
  assert.ok((await post(attempt)).error);
  assert.equal(readJson(file, [])[0].responses[0].confidence, 'certain');
});

test('focused retries preserve the full quiz, deduplicate missed and unsure answers, and remain repeat evidence', async t => {
  const c=createCourse('Disposable focused quiz');
  t.after(()=>deleteCourse(c.id));
  const file=coursePath(c.id,'quizzes','ch1.1.json');
  writeJson(coursePath(c.id,'topics.json'),{chapters:[{id:'ch1',subtopics:[{id:'ch1.1',title:'Test'}]}]});
  const responses={
    0:checkAnswer(choice,[0],'certain'),
    1:checkAnswer(multiple,[1],'unsure'),
    2:checkAnswer(binary,[1],'unsure'),
    3:checkAnswer(numeric,'1/3','likely'),
  };
  writeJson(file,[{id:'q',questions,responses}]);
  const app=express();
  app.use(express.json());
  quizRoutes(app,{course:()=>c,wrap:fn=>fn});
  app.use((err,req,res,next)=>res.status(400).json({error:err.message}));
  const server=app.listen(0,'127.0.0.1');
  t.after(()=>server.close());
  await once(server,'listening');
  const url=`http://127.0.0.1:${server.address().port}/api/courses/${c.id}/lessons/ch1.1/quiz`;
  const post=body=>fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}).then(r=>r.json());
  const retry=(roundId,scope)=>post({action:'retry',roundId,scope});
  assert.ok((await retry('q','injected')).error);
  const first=(await retry('q','review')).quiz;
  assert.deepEqual(first.questions.map(q=>q.promptMd),questions.slice(0,3).map(q=>q.promptMd));
  assert.equal(first.originalCount,4);
  assert.ok(first.questions.every(q=>!q.feedback && !('correct' in q)));
  assert.ok((await retry('q','all')).error);
  assert.ok((await retry(first.id,'missed')).error);
  for (const [index,answer] of [[1],[0],[1]].entries()) {
    await post({action:'check',roundId:first.id,index,answer,confidence:'likely'});
  }
  const rows=evidence(c.id).rows.filter(r=>r.quiz?.round===first.id);
  assert.equal(rows.length,3);
  assert.ok(rows.every(r=>r.exposed && !r.independent && !r.first));
  assert.ok((await retry(first.id,'unsure')).error);
  const second=(await retry(first.id,'missed')).quiz;
  assert.deepEqual(second.questions.map(q=>q.promptMd),[multiple.promptMd]);
  const full=(await retry(second.id,'all')).quiz;
  assert.deepEqual(full.questions.map(q=>q.promptMd),questions.map(q=>q.promptMd));
  assert.ok(full.questions.every(q=>!q.feedback));
  assert.deepEqual(readJson(file,[])[0].responses,responses);
});
