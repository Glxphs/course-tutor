import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { approvedText, challengeGrade, compareGrade, hint, hintStage, transcribe } from '../server/pipeline/items.js';
import { chat, startChat, startHint, dismissHint, startGrade, dismissGrade, lessonPublic, getState } from '../server/pipeline/items.js';
import { resolveTask } from '../server/llm/provider.js';
import { getJob, studyActivity } from '../server/jobs.js';
import { coursePath, createCourse, deleteCourse, getProgress, readJson, saveProgress, writeJson } from '../server/store.js';

const original = { ref:'L:t', attemptId:'a0000000001', at:'2026-12-01T01:00:00Z', maxMarks:4, marksAwarded:1,
  transcriptionMd:'Original work', feedbackMd:'First feedback', masteryEstimate:25, parts:[{index:0, topicId:'t', skill:'Algebra', awarded:1,max:4}],
  criteria:[{point:'Method',awarded:1,max:4,comment:'Partial'}] };
const candidate = { ...original, marksAwarded:3, masteryEstimate:75, feedbackMd:'Revised',
  criteria:[{point:'Method',awarded:3,max:4,comment:'Accepted'}], parts:[{index:0,topicId:'bad',awarded:3,max:4,feedback:'Revised method'}] };
function setup(t) {
  const {id} = createCourse('Disposable assessment');
  t.after(() => deleteCourse(id));
  writeJson(coursePath(id,'lessons','t.json'),{chapterId:'ch',subtopicId:'t',exercise:{promptMd:'Solve.',marks:4},solutionMd:'HIDDEN'});
  return id;
}

test('reopening a tutor stream reuses one job and does not overwrite concurrent hints',async t=>{
  const id=setup(t);
  const other=setup(t);
  let calls=0;
  const {promise,resolve}=Promise.withResolvers();
  const invoke=async()=>{calls++;return promise;};
  const jobId=startChat(id,'L:t','Where should I start?',invoke);
  const job=getJob(jobId);
  const finished=new Promise((done,reject)=>job.listeners.add(e=>{
    if(e.type==='done')done(e.result);
    if(e.type==='error')reject(new Error(e.error.message));
  }));
  assert.equal(startChat(id,'L:t',' Where should I start? ',invoke),jobId);
  assert.throws(()=>startChat(id,'L:t','A second message',invoke),/still answering/);
  assert.deepEqual(lessonPublic(id,'t').item.pendingChat,{jobId,message:'Where should I start?'});
  assert.equal(lessonPublic(other,'t').item.pendingChat,undefined);
  assert.ok(!JSON.stringify(studyActivity()).includes('Where should I start?'));
  await hint(id,'L:t',undefined,null,0,undefined,async()=>({data:{hintMd:'Check the units.'}}));
  resolve({text:'What information is given?',sessionId:'test-chat'});
  assert.equal((await finished).answer,'What information is given?');
  assert.equal(calls,1);
  const saved=getState(id,'L:t');
  assert.equal(saved.hintsGiven[0].hintMd,'Check the units.');
  assert.deepEqual(saved.chat.map(m=>m.text),['Where should I start?','What information is given?']);
  assert.equal(lessonPublic(id,'t').item.pendingChat,undefined);
});

test('hint follow-ups quote just the selected part and survive chat recovery and provider changes',async t=>{
  const id=setup(t), other=setup(t);
  writeJson(coursePath(id,'lessons','t.json'),{chapterId:'ch',subtopicId:'t',exercise:{promptMd:'(a) Find x.\n(b) Find y.',marks:4}});
  const makeHint=(index, hintMd)=>hint(id,'L:t',undefined,null,0,index,async()=>({data:{hintMd,observedWork:'Private observation'}}),'Private work');
  const first=await makeHint(0,'Unrelated cue');
  await new Promise(resolve=>setTimeout(resolve,5));
  const second=await makeHint(1,'Use the coefficient.');
  const calls=[];
  const invoke=async opts=>{calls.push(opts);return {text:'A reply',sessionId:'tutor-session'};};
  const ask=(course,at)=>startChat(course,'L:t','Why?',invoke,'claude',at);
  assert.throws(()=>ask(other,second.at),/unavailable/);
  assert.throws(()=>ask(id,'unknown'),/unavailable/);
  const jobId=ask(id,second.at);
  assert.equal(ask(id,second.at),jobId);
  assert.throws(()=>ask(id,first.at),/still answering/);
  assert.deepEqual(lessonPublic(id,'t').item.pendingChat,{jobId,message:'Why?',hintAt:second.at});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(getJob(jobId).status,'done');
  assert.match(calls[0].prompt,/"part":"\(b\)"/);
  assert.match(calls[0].prompt,/Use the coefficient/);
  assert.doesNotMatch(calls[0].prompt,/Unrelated cue|Private/);
  assert.equal(getState(id,'L:t').chat[0].hintAt,second.at);
  await chat(id,'L:t','Explain this one.',null,invoke,'claude',first.at);
  assert.equal(calls[1].resume,'tutor-session');
  assert.match(calls[1].prompt,/Unrelated cue/);
  assert.doesNotMatch(calls[1].prompt,/Use the coefficient|Private/);
  await chat(id,'L:t','Compare those.',null,invoke,'api');
  assert.match(calls[2].prompt,/Use the coefficient/);
  assert.doesNotMatch(calls[2].prompt,/Private/);
  await chat(id,'L:t','More detail?',null,invoke,'api');
  assert.equal(calls[3].resume,undefined);
  assert.match(calls[3].prompt,/Compare those\./);
  assert.match(calls[3].prompt,/A reply/);
});

test('a one-time chat retry transfers only completed turns and leaves defaults unchanged',async t=>{
  const id=setup(t);
  const configured=resolveTask('chat').provider;
  const alternate=configured==='codex'?'claude':'codex';
  const calls=[];
  const invoke=async opts=>{
    calls.push(opts);
    if(calls.length===2)throw new Error('Usage limit');
    return {sessionId:`session-${calls.length}`,text:`Response ${calls.length}`};
  };
  assert.throws(()=>startChat(id,'L:t','Test',invoke,'other'),/Unknown provider/);
  await chat(id,'L:t','Where to begin?',null,invoke);
  await assert.rejects(chat(id,'L:t','Can you clarify?',null,invoke),/Usage limit/);
  assert.equal(calls[1].resume,configured==='api' ? undefined : 'session-1');
  assert.equal(getState(id,'L:t').chat.length,2);
  await chat(id,'L:t','Can you clarify?',null,invoke,alternate);
  assert.equal(calls[2].providerOnce,alternate);
  assert.equal(calls[2].resume,undefined);
  assert.match(calls[2].prompt,/Where to begin/);
  assert.match(calls[2].prompt,/Response 1/);
  assert.equal(calls[2].prompt.split('Can you clarify?').length,2);
  assert.equal(resolveTask('chat').provider,configured);
  await chat(id,'L:t','Next step?',null,invoke);
  assert.equal(calls[3].providerOnce,undefined);
  assert.equal(calls[3].resume,undefined);
  assert.match(calls[3].prompt,/Response 3/);
  await chat(id,'L:t','Thanks',null,invoke);
  if (configured==='api') {
    assert.equal(calls[4].resume,undefined);
    assert.match(calls[4].prompt,/Response 4/);
    assert.match(calls[4].prompt,/Thanks$/);
  } else {
    assert.equal(calls[4].resume,'session-4');
    assert.equal(calls[4].prompt,'Thanks');
  }
  assert.equal(getState(id,'L:t').chat.length,8);
});

test('duplicate hint requests share a job and expose only progress metadata for the exact item',async t=>{
  const id=setup(t), other=setup(t);
  writeJson(coursePath(id,'lessons','t.json'),{chapterId:'ch',subtopicId:'t',exercise:{promptMd:'(a) Find x.\n(b) Find y.',marks:4}});
  const request={partIndex:1,level:2,workText:'private working for part b'};
  const {promise,resolve}=Promise.withResolvers();
  let calls=0;
  const invoke=async()=>{calls++; return promise;};
  const jobId=startHint(id,'L:t',request,invoke);
  const job=getJob(jobId);
  const finished=new Promise((done,reject)=>job.listeners.add(e=>{
    if(e.type==='done')done(e.result);
    if(e.type==='error')reject(new Error(e.error.message));
  }));
  assert.equal(startHint(id,'L:t',{...request},invoke),jobId);
  for (const change of [{partIndex:0},{level:1},{workText:'other answer'}]) {
    assert.throws(()=>startHint(id,'L:t',{...request,...change},invoke),{status:409});
  }
  assert.deepEqual(lessonPublic(id,'t').item.pendingHint,{jobId,partIndex:1,work:'text'});
  assert.equal(lessonPublic(other,'t').item.pendingHint,undefined);
  assert.equal(lessonPublic(id,'t').item.hintsGiven.length,0);
  assert.ok(!JSON.stringify([job,studyActivity(),lessonPublic(id,'t')]).includes(request.workText));
  resolve({data:{hintMd:'Look for the coefficient of y.',observedWork:''}});
  const result=await finished;
  assert.equal(result.partLabel,'(b)');
  assert.equal(calls,1);
  assert.equal(lessonPublic(id,'t').item.pendingHint,undefined);
  assert.equal(getState(id,'L:t').hintsGiven.length,1);
});

test('a failed hint preserves only the selected work for one scoped provider retry',async t=>{
  const id=setup(t), other=setup(t);
  writeJson(coursePath(id,'lessons','t.json'),{chapterId:'ch',subtopicId:'t',exercise:{promptMd:'(a) Find x.\n(b) Find y.',marks:4}});
  const request={partIndex:1,level:2,workText:'private original answer'};
  const calls=[];
  const invoke=async opts=>{
    calls.push(opts);
    if (!opts.providerOnce) throw Object.assign(new Error('Test quota'),{kind:'usage_limit'});
    return {data:{hintMd:'Check the coefficient.',observedWork:''}};
  };
  const configured=resolveTask('hint').provider;
  const providerOnce=configured==='codex'?'claude':'codex';
  const retryJobId=startHint(id,'L:t',request,invoke);
  await new Promise(resolve=>setImmediate(resolve));
  const failed=lessonPublic(id,'t').item;
  assert.deepEqual(failed.failedHint,{jobId:retryJobId,kind:'usage_limit',work:'text',partIndex:1});
  assert.doesNotMatch(JSON.stringify([failed,getJob(retryJobId),studyActivity()]),/private original answer/);
  assert.equal(failed.hintsGiven.length,0);
  const retry={retryJobId,providerOnce,partIndex:0,level:0,workText:'changed answer'};
  assert.throws(()=>startHint(other,'L:t',retry,invoke),{status:409});
  assert.throws(()=>startHint(id,'L:t',{...retry,providerOnce:'invalid'},invoke),/Unknown provider/);
  const second=startHint(id,'L:t',retry,invoke);
  assert.equal(startHint(id,'L:t',retry,invoke),second);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(calls.length,2);
  assert.equal(calls[1].providerOnce,providerOnce);
  assert.equal(calls[1].prompt,calls[0].prompt);
  assert.equal(calls[1].system,calls[0].system);
  assert.equal(lessonPublic(id,'t').item.failedHint,undefined);
  assert.equal(getState(id,'L:t').hintsGiven.length,1);
  assert.equal(resolveTask('hint').provider,configured);
  assert.throws(()=>startHint(id,'L:t',retry,invoke),{status:409});
  const again=startHint(id,'L:t',request,invoke);
  await new Promise(resolve=>setImmediate(resolve));
  dismissHint(id,'L:t',retryJobId);
  assert.equal(lessonPublic(id,'t').item.failedHint.jobId,again);
  dismissHint(id,'L:t',again);
  assert.equal(lessonPublic(id,'t').item.failedHint,undefined);
});

test('individual grading retries only the original answer with a one-time provider choice',async t=>{
  const id=setup(t), other=setup(t);
  const submitted={images:['private page 1','private page 2'],labels:['(a)','(b)'],transcription:'private correction',strokes:{text:'private ink'},expectedAttempts:0};
  const calls=[];
  const mark=async (course,ref,answer,ctx,providerOnce)=>{
    calls.push({answer,providerOnce});
    if (!providerOnce) throw Object.assign(Error('Test quota'),{kind:'usage_limit'});
    return original;
  };
  const configured=resolveTask('grade').provider;
  const providerOnce=configured==='codex'?'claude':'codex';
  const retryJobId=startGrade(id,'L:t',submitted,mark);
  await new Promise(resolve=>setImmediate(resolve));
  const item=lessonPublic(id,'t').item;
  assert.deepEqual(item.failedGrade,{jobId:retryJobId,kind:'usage_limit',pages:2,reviewed:true});
  assert.equal(item.attempts,0);
  assert.doesNotMatch(JSON.stringify([item,getJob(retryJobId),studyActivity()]),/private/);
  const retry={retryJobId,providerOnce,images:['edited answer'],transcription:'unapproved'};
  assert.throws(()=>startGrade(other,'L:t',retry,mark),{kind:'expired'});
  assert.throws(()=>startGrade(id,'L:t',{...retry,providerOnce:'unknown'},mark),/Unknown provider/);
  const job=startGrade(id,'L:t',retry,mark);
  assert.equal(startGrade(id,'L:t',retry,mark),job);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(getJob(job).status,'done');
  assert.deepEqual(calls,[{answer:submitted,providerOnce:undefined},{answer:submitted,providerOnce}]);
  assert.equal(lessonPublic(id,'t').item.failedGrade,undefined);
  assert.equal(resolveTask('grade').provider,configured);
  assert.throws(()=>startGrade(id,'L:t',retry,mark),{kind:'expired'});
  const old=startGrade(id,'L:t',submitted,mark);
  await new Promise(resolve=>setImmediate(resolve));
  const replacement=startGrade(id,'L:t',{...submitted,images:['new version']},mark);
  await new Promise(resolve=>setImmediate(resolve));
  assert.throws(()=>startGrade(id,'L:t',{retryJobId:old},mark),{kind:'expired'});
  dismissGrade(id,'L:t',old);
  assert.equal(lessonPublic(id,'t').item.failedGrade.jobId,replacement);
  dismissGrade(id,'L:t',replacement);
  assert.equal(lessonPublic(id,'t').item.failedGrade,undefined);
});

test('individual marking is single-flight and stale or changed answers cannot silently resubmit',async t=>{
  const id=setup(t), other=setup(t);
  const request={images:['private response'],labels:['(a)'],transcription:'approved text',expectedAttempts:0};
  const {promise,resolve}=Promise.withResolvers();
  let calls=0;
  const mark=async()=>{calls++;return promise;};
  const jobId=startGrade(id,'L:t',request,mark);
  const job=getJob(jobId);
  const finished=new Promise((done,reject)=>job.listeners.add(e=>{
    if(e.type==='done')done(e.result);
    if(e.type==='error')reject(new Error(e.error.message));
  }));
  assert.equal(startGrade(id,'L:t',structuredClone(request),mark),jobId);
  for(const change of [{images:['changed']},{labels:['(b)']},{transcription:'other'}]) {
    assert.throws(()=>startGrade(id,'L:t',{...request,...change},mark),{status:409});
  }
  assert.throws(()=>startHint(id,'L:t',{}),{status:409});
  assert.equal(lessonPublic(id,'t').item.pendingGrade,jobId);
  assert.equal(lessonPublic(other,'t').item.pendingGrade,undefined);
  assert.equal(studyActivity().find(j=>j.id===jobId).target,`/c/${id}/learn/t?tab=exercise`);
  assert.doesNotMatch(JSON.stringify([job,studyActivity(),lessonPublic(id,'t')]),/private response|approved text/);
  resolve(original);
  assert.deepEqual(await finished,original);
  assert.equal(calls,1);
  assert.equal(lessonPublic(id,'t').item.pendingGrade,undefined);
  assert.throws(()=>startGrade(id,'L:t',{...request,expectedAttempts:1},mark),{status:409});
});

test('hint stages escalate, cap at a partial solution, and permit explicit selection', () => {
  assert.deepEqual([0,1,2,3,4].map(n=>hintStage(n)[0]),['Concept','Formula','First step','Partial solution','Partial solution']);
  assert.equal(hintStage(8,1)[0],'Formula');
  for(const value of [-1,4,'solution',1.5]) assert.throws(()=>hintStage(0,value));
});

test('hint history advances independently after manual choices and accepts blank or typed work', async t => {
  const id=setup(t);
  writeJson(coursePath(id,'lessons','t.json'),{chapterId:'ch',subtopicId:'t',exercise:{promptMd:'(a) Solve.\n(b) Explain.',marks:4},solutionMd:'HIDDEN'});
  const calls=[];
  const invoke=async input=>{
    calls.push(input);
    return {data:{hintMd:`Cue ${calls.length}`,observedWork:'Read the work'}};
  };
  const ask=(part,level,text,image)=>hint(id,'L:t',image,null,level,part,invoke,text);
  const first=await ask(0,2);
  assert.equal(first.stage,'First step');
  assert.equal(first.observedWork,'');
  assert.match(calls[0].prompt,/No work supplied/);
  assert.doesNotMatch(calls[0].prompt,/Image: work/);
  const second=await ask(1,undefined,'x = 5');
  assert.equal(second.stage,'Concept');
  assert.match(calls[1].prompt,/x = 5/);
  assert.doesNotMatch(calls[1].prompt,/Cue 1/);
  assert.equal((await ask(0,0)).stage,'Concept');
  assert.equal((await ask(0)).stage,'Partial solution');
  assert.equal((await ask(1)).stage,'Formula');
  await assert.rejects(ask(0,0,'a'.repeat(16001)),/Invalid hint work/);
  await assert.rejects(ask(0,0,'typed','data:image/png;base64,YQ=='),/Invalid hint work/);
  assert.equal(calls.length,5);
});

test('transcription omits the reference solution and cleans temporary handwriting on failure', async t => {
  const id=setup(t);
  const images=['data:image/png;base64,YQ=='];
  const result=await transcribe(id,'L:t',images,null,async input=>{
    assert.ok(!input.prompt.includes('HIDDEN'));
    assert.equal(fs.readdirSync(coursePath(id,'work')).length,1);
    return {data:{transcriptionMd:'x=5'}};
  });
  assert.equal(result.transcriptionMd,'x=5');
  await assert.rejects(transcribe(id,'L:t',images,null,async()=>{throw Error('offline');}));
  assert.deepEqual(fs.readdirSync(coursePath(id,'work')),[]);
  assert.equal(approvedText(' x=4 '),'x=4');
  assert.throws(()=>approvedText('  '));
  assert.throws(()=>approvedText('x'.repeat(40001)));
});

test('a review cannot change the rubric, overwrite the transcript, or reassign a skill',()=>{
  for(const patch of [{maxMarks:5},{marksAwarded:7},{parts:[]},{criteria:[]},{marksAwarded:2}]) {
    assert.throws(()=>compareGrade(original,{...candidate,...patch},'Request','Reviewed'));
  }
  const grade=compareGrade(original,{...candidate,transcriptionMd:'Changed'},'Request','Reviewed');
  assert.equal(grade.parts[0].topicId,'t');
  assert.equal(grade.transcriptionMd,'Original work');
  assert.equal(grade.challenge.original.marksAwarded,1);
  assert.equal(grade.marksAwarded,3);
});

test('challenge replaces one score without creating a second attempt',async t=>{
  const id=setup(t);
  const dir=coursePath(id,'attempts',original.attemptId);
  writeJson(`${dir}/grade.json`,original);
  fs.writeFileSync(`${dir}/answer-1.png`,Buffer.from([1]));
  const p=getProgress(id);
  p.history.push({ref:original.ref,attemptId:original.attemptId,type:'L',chapterId:'ch',subtopicIds:['t'],pct:.25,at:original.at,masteryEstimate:25});
  p.subtopics.t={attempts:1,mastery:25,lastPct:.25,bestPct:.25,lastAt:original.at};
  p.chapters.ch={attempts:1,mastery:25,lastAt:original.at};
  saveProgress(id,p);
  const provider=async()=>({data:{grade:candidate,explanation:'Method marks restored.'}});
  const reviewed=await challengeGrade(id,original,'Check method marks',null,provider);
  assert.equal(reviewed.challenge.original.feedbackMd,original.feedbackMd);
  assert.equal(readJson(`${dir}/grade.json`,null).marksAwarded,3);
  const updated=getProgress(id);
  assert.equal(updated.history.length,1);
  assert.equal(updated.history[0].pct,.75);
  assert.equal(updated.subtopics.t.mastery,75);
  assert.equal(updated.subtopics.t.learned,true);
  await assert.rejects(challengeGrade(id,reviewed,'Again',null,provider));
});
