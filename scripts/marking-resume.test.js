import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createCourse, deleteCourse, newId, coursePath, writeJson } from '../server/store.js';
import { sessionRoutes, sessionAccess } from '../server/sessionRoutes.js';
import { saveSession, sessionFor, sessionPath } from '../server/pipeline/practice.js';

test('interrupted deferred grading resumes with the chosen provider and preserves completed grades', async t=>{
  const course=createCourse('Disposable marking test');
  const {id}=course;
  t.after(()=>deleteCourse(id));
  const sid=newId('s');
  const questions=[0,1,2].map(i=>({ref:`B:q${i}:${sid}`,marks:2,seconds:0,flagged:false}));
  writeJson(coursePath(id,'question-bank.json'),questions.map((_,i)=>({id:`q${i}`,textLatex:`Question ${i}`,marks:2})));
  saveSession(id,{id:sid,questions,index:0,status:'active',settings:{deferred:true,hints:false}});
  const calls=[],events=[];
  const handlers=new Map();
  const app=Object.fromEntries(['get','put','post','patch','delete'].map(method=>[method,(route,handler)=>handlers.set(method+route,handler)]));
  const register=()=>sessionRoutes(app,{wrap:f=>f,course:()=>course,
    job:(res,meta,run)=>res.json(run({progress:(msg,extra)=>events.push({msg,...extra}),emit:()=>{}})),
    markAnswer:async (courseId,ref,answer,ctx,provider)=>{
      assert.equal(courseId,id);
      const i=questions.findIndex(q=>q.ref===ref);
      assert.deepEqual(answer.labels,[`part ${i}`]);
      calls.push([i,provider]);
      if (calls.length===2) throw Object.assign(Error('credits exhausted'),{kind:'usage_limit'});
      const aid=newId('a');
      const state=crypto.createHash('sha1').update(ref).digest('hex').slice(0,16);
      writeJson(coursePath(id,'attempts',aid,'grade.json'),{marksAwarded:1,maxMarks:2,solutionMd:'PRIVATE'});
      writeJson(coursePath(id,'state',state+'.json'),{ref,attempts:[aid]});
    }});
  register();
  const request=async(method,suffix='',body={},index)=>{
    let response;
    const handler=handlers.get(`${method}/api/courses/:id/sessions/:sid${suffix}`);
    await handler({params:{id,sid,index},body},{json:value=>{response=value;}});
    return response;
  };
  for (const i of questions.keys()) await request('put','/answers/:index',{images:['data:image/png;base64,AAAA'],labels:[`part ${i}`]},i);
  await assert.rejects(request('post','/finish',{indices:[0,1,2]}),{kind:'usage_limit'});
  register();
  const paused=await request('get');
  assert.deepEqual(paused.marking,{total:3,complete:1,next:2});
  assert.doesNotMatch(JSON.stringify(paused),/awarded|PRIVATE/);
  assert.throws(()=>sessionAccess(id,questions[1].ref,'submit'));
  await assert.rejects(request('post','/finish',{providerOnce:'bad'}),{kind:'bad_request'});
  await request('post','/finish',{providerOnce:'codex',indices:[]});
  assert.deepEqual(calls,[[0,undefined],[1,undefined],[1,'codex'],[2,'codex']]);
  assert.equal(events.at(-1).marking.complete,3);
  assert.doesNotMatch(JSON.stringify(events),/PRIVATE/);
  const finished=await request('get');
  assert.equal(finished.status,'finished');
  assert.deepEqual(finished.questions.map(q=>q.awarded),[1,1,1]);
  assert.equal(fs.existsSync(sessionPath(id,sid,'answer-0.json')),false);
  assert.doesNotMatch(JSON.stringify(sessionFor(id,sid)),/codex|providerOnce|PRIVATE/);
});
