import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { coursePath, COURSES, saveCourse, writeJson, newId } from '../server/store.js';
import { buildSession, pendingSets, sessionFor } from '../server/pipeline/practice.js';
import { generateQuestion, hint, getItem, publicItem, ensureBankTemplate } from '../server/pipeline/items.js';
import { saveSession } from '../server/pipeline/practice.js';
import { figurePath } from '../server/pipeline/sessionItems.js';
import { sourceContext } from '../server/pipeline/context.js';
import { compose, saveNote } from '../server/studyTools.js';
import { getTopics,readJson } from '../server/store.js';
import { structuredData } from '../server/llm/structured.js';
import { generateSchema } from '../server/schemas.js';

const ctx={progress(){}};
test('nested subquestions isolate hint levels, history and saved progress',async t=>{
  const {course:{id}}=fixture(t);
  writeJson(coursePath(id,'lessons','t.json'),{subtopicId:'t',chapterId:'ch',exercise:{promptMd:'(a) Vectors\n(i) Find the basis.\n(ii) Compute the dimension.\n(b) Draw the vector.'}});
  const requests=[];
  const invoke=async o=>{
    requests.push(o);
    return {data:{hintMd:`Hint body ${requests.length}`,observedWork:''}};
  };
  const ask=(index,level)=>hint(id,'L:t','data:image/png;base64,AAAA',ctx,level,index,invoke);
  assert.equal((await ask(0)).stage,'Concept');
  assert.equal((await ask(0)).stage,'Formula');
  assert.equal((await ask(1)).stage,'Concept');
  assert.match(requests[1].prompt,/Hint body 1/);
  assert.match(requests[2].system,/subquestion \(a\)\(ii\) only/);
  assert.doesNotMatch(requests[2].prompt,/Hint body/);
  assert.equal((await ask(2,2)).stage,'First step');
  assert.equal((await ask(undefined)).stage,'Concept');
  for (const invalid of [-1,3,1.5,'1',null]) await assert.rejects(ask(invalid),{kind:'bad_request'});
  assert.equal(requests.length,5);
  const saved=publicItem(id,getItem(id,'L:t')).hintsGiven;
  assert.deepEqual(saved.map(h=>h.partLabel),['(a)(i)','(a)(i)','(a)(ii)','(b)',undefined]);
  assert.deepEqual(fs.readdirSync(coursePath(id,'work')),[]);
});

test('saved practice keeps original questions, private solutions and figures across changes',async t=>{
  const {course:{id}}=fixture(t);
  const file=coursePath(id,'question-bank.json');
  const q={id:'q1',docId:'d1',textLatex:'(a) Original\n(b) Second',answerLatex:'PRIVATE',figurePages:[1],marks:4};
  writeJson(file,[q]);
  const pages=coursePath(id,'docs','d1','pages');
  fs.mkdirSync(pages,{recursive:true});
  const src=path.join(pages,'001.png');
  fs.writeFileSync(src,'original figure');
  const sid=newId('s'),ref=`B:q1:${sid}`;
  const session={id:sid,questions:[{ref}],settings:{deferred:true},status:'active'};
  saveSession(id,session);
  writeJson(file,[{...q,textLatex:'Replacement',answerLatex:'OTHER',answerTemplate:'different'}]);
  fs.rmSync(src);
  saveSession(id,session);
  const original=getItem(id,ref);
  assert.equal(original.solutionMd,'PRIVATE');
  assert.equal(fs.readFileSync(coursePath(id,figurePath(original.figures[0])),'utf8'),'original figure');
  assert.equal((await ensureBankTemplate(id,'q1',ctx,ref)).answerTemplateSvg,'');
  assert.doesNotMatch(JSON.stringify(publicItem(id,original)),/PRIVATE|OTHER|asset/);
  assert.doesNotMatch(JSON.stringify(sessionFor(id,sid)),/PRIVATE|OTHER/);
  const retry=newId('s');
  saveSession(id,{...session,id:retry,questions:[{ref:`B:q1:${retry}`}]},original);
  assert.equal(getItem(id,`B:q1:${retry}`).promptMd,q.textLatex);
});
test('checkpoint replacement retries transient sharing violations and keeps the last good copy on failure',{skip:process.platform!=='win32'},t=>{
  const {course}=fixture(t);
  const file=coursePath(course.id,'checkpoint.json');
  writeJson(file,{saved:1});
  const rename=fs.renameSync;
  let attempts=0;
  t.mock.method(fs,'renameSync',(src,dest)=>{
    if (dest===file && ++attempts!==2) throw Object.assign(new Error('locked'),{code:'EPERM'});
    rename(src,dest);
  });
  writeJson(file,{saved:2});
  assert.equal(attempts,2);
  assert.throws(()=>writeJson(file,{saved:3}),/locked/);
  assert.equal(attempts,7);
  assert.deepEqual(readJson(file),{saved:2});
  assert.ok(!fs.readdirSync(coursePath(course.id)).some(name=>name.endsWith('.tmp')));
});
test('local format recovery preserves literal punctuation, code and LaTeX and rejects incomplete questions',()=>{
  const data={promptMd:'```js\nconst a="x,]";\n```\n$\\frac{a}{b}$,}',marks:1,answerTemplateSvg:'',solutionMd:'x',markingScheme:[{point:'Answer',marks:1}],hints:['a','b','c'],subtopicIds:['t'],difficulty:2,basedOn:''};
  const raw=JSON.stringify(data);
  const events=[];
  const fenced='```json\n'+raw.slice(0,-1).replace('"c"]','"c",]')+',}\n```';
  assert.deepEqual(structuredData(fenced,generateSchema,e=>events.push(e)),data);
  assert.equal(events.length,1);
  assert.equal(structuredData(raw.slice(0,-6),generateSchema),undefined);
  assert.equal(structuredData('['+raw+']',generateSchema),undefined);
  assert.equal(structuredData(JSON.stringify({...data,hints:[]}),generateSchema),undefined);
  assert.equal(structuredData('```json\n{"marks":1,}\n```',generateSchema),undefined);
});

test('revision sheets share one request and saved note; edits, refresh, and changed evidence bypass reuse',async t=>{
  const {course}=fixture(t);
  const {id}=course;
  const topic=getTopics(id).chapters[0].subtopics[0];
  writeJson(coursePath(id,'lessons','t.json'),{tutorialMd:'Add vectors.'});
  let calls=0,hits=0;
  const invoke=async()=>({data:{markdown:`Sheet ${++calls}`}});
  const make=(patch={})=>compose(id,topic,{kind:'Formulas',...patch},ctx,invoke,{reused(){hits++;}});
  const [a,b]=await Promise.all([make(),make()]);
  assert.equal(a.id,b.id);
  assert.equal((await make()).id,a.id);
  assert.equal(hits,2);
  assert.equal(calls,1);
  saveNote(id,{version:a.version,body:'Student edit'},a.id);
  assert.notEqual((await make()).id,a.id);
  await make({refresh:true});
  writeJson(coursePath(id,'progress.json'),{subtopics:{t:{mastery:80}}});
  await make();
  course.docs[0].analysisRevision='changed';
  saveCourse(course);
  await make();
  assert.equal(calls,5);
  assert.equal(readJson(coursePath(id,'study-notes.json'),[]).find(n=>n.id===a.id).body,'Student edit');
});
const options={chapterIds:['ch'],topics:['t'],excluded:[],source:'ai',count:3,strategy:'balanced',level:2};
function pages(course,texts) {
  const dir=coursePath(course.id,'docs','d1','pages');
  fs.mkdirSync(dir,{recursive:true});
  texts.forEach((text,i)=>fs.writeFileSync(path.join(dir,`${String(i+1).padStart(3,'0')}.txt`),text));
}

test('retrieval ranks only linked original pages, falls back without a match, and ignores old analysis',t=>{
  const {course,sources}=fixture(t);
  pages(course,['Prerequisites','Other material','Determinant worked example: $ad-bc$']);
  const read=title=>sourceContext(course.id,sources,2,4000,ctx,[{title,sources}]);
  assert.match(read('Determinant'),/\$ad-bc\$/);
  assert.match(read('Vectors'),/Other material/);
  assert.doesNotMatch(read('Vectors'),/part 3/);
  const file=coursePath(course.id,'analysis','doc-d1.json');
  const data={sections:[{pages:[3],title:'Vectors',keyPoints:['Hidden index label']} ]};
  writeJson(file,{hash:'initial',data});
  assert.match(read('Vectors'),/part 3/);
  assert.doesNotMatch(read('Vectors'),/Hidden index label/);
  writeJson(file,{hash:'outdated',data});
  assert.match(read('Vectors'),/Other material/);
  assert.doesNotMatch(sourceContext(course.id,[{docId:'d1',pages:[1,2]}],2,4000,ctx,[{title:'Determinant',sources}]),/part 3/);
});

test('repeated text is sent once with both references, but scans and truncated prefixes stay distinct',t=>{
  const {course,sources}=fixture(t);
  const paragraph='Worked example: $A=x+y$. '.repeat(20);
  pages(course,[paragraph,paragraph,paragraph.replace('x+y','x-y')]);
  const result=sourceContext(course.id,sources);
  assert.match(result,/part 2 .*\nIdentical to Notes .*part 1/);
  assert.match(result,/x-y/);
  assert.ok(result.length<3*paragraph.length);
  pages(course,[paragraph.repeat(14)+'x',paragraph.repeat(14)+'y','Example']);
  assert.doesNotMatch(sourceContext(course.id,sources),/Identical/);
  course.docs[0].textOnly=false;
  saveCourse(course);
  pages(course,['Overview','','Determinant']);
  const scans=sourceContext(course.id,sources,2,1000,ctx,[{title:'Determinant',sources}]);
  assert.match(scans,/002.png/);
  assert.doesNotMatch(scans,/003.png/);
});
function fixture(t) {
  const id=newId('test');
  const dir=coursePath(id);
  fs.mkdirSync(dir);
  t.after(()=>{
    assert.equal(path.dirname(path.resolve(dir)),path.resolve(COURSES));
    assert.match(path.basename(dir),/^test[a-f0-9]{10}$/);
    fs.rmSync(dir,{recursive:true,force:true});
  });
  const course=saveCourse({id,docs:[{id:'d1',name:'Notes',pageCount:3,textOnly:true,hash:'initial'}]});
  const sources=[{docId:'d1',pages:[1,1,2]},{docId:'d1',pages:[2,3]}];
  writeJson(coursePath(id,'topics.json'),{chapters:[{id:'ch',title:'Algebra',subtopics:[{id:'t',title:'Vectors',objectives:['Add'],sources}]}]});
  return {course,sources};
}

test('duplicate source references use one page slot and share a prefix across mark changes',async t=>{
  const {course,sources}=fixture(t);
  const text=sourceContext(course.id,sources,3);
  assert.equal(text.match(/part 1 /g).length,1);
  assert.match(text,/part 3 /);
  const prompts=[];
  for(const marks of [2,4]) {
    await assert.rejects(generateQuestion(course.id,{chapterId:'ch',topicIds:['t'],mode:'new',marks},ctx,async o=>{
      prompts.push(o.prompt); throw Error('stop');
    }),/stop/);
  }
  assert.equal(prompts[0].split('# Mode:')[0],prompts[1].split('# Mode:')[0]);
  assert.ok(prompts[0].indexOf('part 3 ')<prompts[0].indexOf('exactly 2 marks'));
});

test('resume retains random plan and finished slots, accepts a one-time engine, hides solutions',async t=>{
  const {course}=fixture(t);
  let calls=0;
  const generate=async(_,o)=>{
    calls++;
    if(calls===2) throw Error('credits');
    if(calls>2) assert.equal(o.providerOnce,'codex');
    return {ref:`G:g${calls}`,marks:4,solutionMd:'PRIVATE'};
  };
  await assert.rejects(buildSession(course,options,ctx,{generate}),/credits/);
  const [draft]=pendingSets(course);
  assert.equal(draft.ready,1);
  assert.doesNotMatch(JSON.stringify(draft),/PRIVATE|topicIds|plan/);
  await buildSession(course,null,ctx,{resume:draft.id,providerOnce:'codex',generate});
  assert.equal(calls,4);
  assert.deepEqual(pendingSets(course),[]);
  const session=sessionFor(course.id,draft.id);
  assert.equal(session.questions[0].ref,`G:g1:${draft.id}`);
  assert.doesNotMatch(JSON.stringify(session),/PRIVATE|providerOnce/);
  await assert.rejects(buildSession(course,null,ctx,{resume:draft.id,generate}),/no longer pending/);
});

test('pending generation checks material revisions before sending anything',async t=>{
  const {course}=fixture(t);
  const generate=async()=>{throw Error('offline');};
  await assert.rejects(buildSession(course,options,ctx,{generate}),/offline/);
  course.docs[0].hash='changed';
  saveCourse(course);
  const [draft]=pendingSets(course);
  assert.equal(draft.stale,true);
  await assert.rejects(buildSession(course,null,ctx,{resume:draft.id,generate}),/materials changed/);
});

test('pair generation keeps an independent valid solution and retries only a bad rubric',async t=>{
  const {course}=fixture(t);
  const good={promptMd:'Add a and b.',marks:2,answerTemplateSvg:'',solutionMd:'a+b',markingScheme:[{point:'Add',marks:2}],hints:['First','Second','Third'],subtopicIds:['t'],difficulty:2,basedOn:''};
  const calls=[];
  const generate=(id,slot,ctx)=>generateQuestion(id,slot,ctx,async o=>{
    calls.push(slot.pair);
    return {data:slot.pair?{questions:[{...good,marks:3},good]}:{...good,promptMd:'Add c and d.',solutionMd:'c+d'}};
  });
  const {id}=await buildSession(course,{...options,count:2,batch:true},ctx,{generate});
  assert.deepEqual(calls,[true,undefined]);
  const {questions}=sessionFor(course.id,id);
  assert.equal(new Set(questions.map(q=>q.ref)).size,2);
  assert.equal(fs.readdirSync(coursePath(course.id,'generated')).length,2);
});
