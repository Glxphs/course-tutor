import test from 'node:test';
import assert from 'node:assert/strict';
import { startJob,studyActivity } from '../server/jobs.js';

test('practice tasks link to a specific question without leaking answers or item refs',async()=>{
  const meta={courseId:'c3',sessionId:'s3',questionNumber:2,itemRef:'B:private:s3'};
  const work=ctx=>{
    ctx.progress('private details');
    return {images:['private image'],solutionMd:'private solution',answer:'private response'};
  };
  const hint=startJob({...meta,type:'hint',partIndex:0},work);
  const grade=startJob({...meta,type:'grade'},work);
  const unknown=startJob({...meta,type:'hint',questionNumber:0},work);
  const task=job=>studyActivity().find(t=>t.id===job.id);
  await Promise.resolve();
  assert.equal(task(hint).target,'/c/c3/session/s3?question=2&part=1');
  assert.equal(task(grade).target,'/c/c3/session/s3?question=2');
  assert.equal(task(unknown).target,'/c/c3/session/s3');
  assert.doesNotMatch(JSON.stringify([task(hint),task(grade)]),/private/);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(task(grade).target,'/c/c3/session/s3?question=2&tab=review');
  assert.doesNotMatch(JSON.stringify([task(hint),task(grade)]),/private/);
});

test('background activity links to results without exposing generated content or submitted answers',async()=>{
  const meta={courseId:'c1'};
  const j=startJob({...meta,type:'buildSet'},ctx=>{
    ctx.emit({type:'text',text:'private'});
    return {id:'s1',answer:'private'};
  });
  startJob({...meta,type:'grade',subId:'ch1.1'},()=>({answer:'private'}));
  startJob({...meta,type:'chat'},()=>({text:'private'}));
  assert.equal(studyActivity().find(t=>t.id===j.id).status,'running');
  await new Promise(resolve=>setImmediate(resolve));
  const rows=studyActivity().filter(t=>t.courseId===meta.courseId);
  assert.equal(rows.length,2);
  assert.equal(rows[0].target,'/c/c1/learn/ch1.1?tab=review');
  assert.equal(rows[1].target,'/c/c1/session/s1');
  assert.ok(!JSON.stringify(rows).includes('private'));
});

test('lesson tasks point to their tab and expose no hint text or student work',async()=>{
  const meta={courseId:'c2',subId:'ch2.1'};
  const quiz=startJob({...meta,type:'quiz'},()=>({}));
  const hint=startJob({...meta,type:'hint',partIndex:1},ctx=>{
    ctx.progress('private wording');
    return {hintMd:'private result'};
  });
  const grade=startJob({...meta,type:'grade'},()=>({}));
  const session=startJob({...meta,type:'hint',sessionId:'s2',partIndex:0},()=>({}));
  const task=job=>studyActivity().find(t=>t.id===job.id);
  assert.equal(task(quiz).target,'/c/c2/learn/ch2.1?tab=quiz');
  assert.equal(task(grade).target,'/c/c2/learn/ch2.1?tab=exercise');
  assert.equal(task(session).target,'/c/c2/session/s2');
  await Promise.resolve();
  assert.doesNotMatch(JSON.stringify(task(hint)),/private/);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(task(grade).target,'/c/c2/learn/ch2.1?tab=review');
  assert.equal(task(hint).target,'/c/c2/learn/ch2.1?tab=exercise&part=2');
  assert.doesNotMatch(JSON.stringify(task(hint)),/private/);
});

test('activity rows say whether the app started the work by itself, so its failures can stay quiet',async()=>{
  const fail=()=>{throw new Error('Engine not found');};
  const automatic=startJob({courseId:'c9',subId:'ch1.1',type:'quiz',automatic:true},fail);
  const asked=startJob({courseId:'c9',subId:'ch1.1',type:'quiz',automatic:false},fail);
  await new Promise(resolve=>setImmediate(resolve));
  const row=job=>studyActivity().find(t=>t.id===job.id);
  assert.equal(row(automatic).status,'error');
  assert.equal(row(automatic).automatic,true);
  assert.equal(row(asked).automatic,false);
});
