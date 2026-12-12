import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { usageMeter, tokenCounts } from '../server/llm/usage.js';

test('cache reads are included exactly once; missing values stay unknown',async t=>{
  const {meter}=fixture(t);
  meter.configure({dailyLimit:1,paused:false});
  meter.reused('lesson');
  await meter.run(meta,()=>({usage:{inputTokens:100,cachedInputTokens:70,outputTokens:10}}));
  const day=meter.summary().days[0];
  assert.equal(day.reused,1);
  assert.equal(day.count,1);
  assert.equal(day.groups[0].tokens.cacheBase,100);
  assert.equal(day.groups[0].tokens.cached,70);
  assert.deepEqual(tokenCounts('claude',{raw:{usage:{input_tokens:5,cache_creation_input_tokens:25,cache_read_input_tokens:70,output_tokens:20}}}),{input:100,cached:70,written:25,output:20});
  assert.deepEqual(tokenCounts('antigravity',{raw:{usageMetadata:{promptTokenCount:200,candidatesTokenCount:50}}}),{input:200,output:50});
  assert.equal(tokenCounts('antigravity',{raw:{status:'SUCCESS'}}),undefined);
  assert.deepEqual(tokenCounts('codex',{usage:{input_tokens:10,cached_input_tokens:11,output_tokens:0}}),{input:10,output:0});
});

function fixture(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'course-tutor-usage-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const now=new Date(2026,11,31,23,59,59);
  const clock=()=>now;
  return {dir,now,meter:usageMeter(dir,clock),second:usageMeter(dir,clock)};
}
const meta={provider:'codex',task:'lesson',prompt:'PRIVATE',answer:'PRIVATE'};

test('concurrent jobs and other local sessions share a cap before execution',async t=>{
  const {meter,second}=fixture(t);
  meter.configure({dailyLimit:1,paused:false});
  const gate=Promise.withResolvers();
  let calls=0;
  const call=()=>{calls++;return gate.promise;};
  const running=meter.run(meta,call);
  await assert.rejects(second.run(meta,call),{kind:'local_limit'});
  assert.equal(calls,1);
  assert.equal(meter.summary().days[0].count,1);
  second.configure({dailyLimit:0,paused:true});
  gate.resolve('PRIVATE');
  assert.equal(await running,'PRIVATE');
  await assert.rejects(meter.run(meta,call),{kind:'local_limit'});
  assert.equal(calls,1);
  meter.configure({dailyLimit:0,paused:false});
  await second.run(meta,call);
  assert.equal(calls,2);
  assert.equal(meter.summary().days[0].count,2);
});

test('attempts include failures and retries but exclude prompts, results and errors',async t=>{
  const {dir,meter}=fixture(t);
  await assert.rejects(meter.run(meta,()=>{throw Error('PRIVATE');}));
  await meter.run(meta,()=>({text:'PRIVATE'}));
  await assert.rejects(meter.run({...meta,provider:'antigravity',task:'map'},()=>{throw Object.assign(Error('PRIVATE'),{kind:'usage_limit'});}));
  const today=meter.summary().days[0];
  assert.equal(today.count,3);
  assert.deepEqual(today.groups.find(g=>g.provider==='codex'),{provider:'codex',task:'lesson',count:2,failed:1,limited:0});
  assert.equal(today.groups.find(g=>g.task==='map').limited,1);
  const folder=path.join(dir,today.date);
  for (const name of fs.readdirSync(folder)) assert.doesNotMatch(fs.readFileSync(path.join(folder,name),'utf8'),/PRIVATE/);
});

test('daily cap rolls over at local midnight and the log retains seven calendar days',async t=>{
  const {meter,now,dir}=fixture(t);
  meter.configure({dailyLimit:1,paused:false});
  await meter.run(meta,()=>1);
  now.setSeconds(60);
  assert.equal(meter.summary().days[0].date,'2027-01-01');
  assert.equal(meter.summary().days[0].count,0);
  assert.equal(meter.summary().days[1].count,1);
  for(let day=1;day<=7;day++) {
    now.setDate(day);
    await meter.run(meta,()=>day);
  }
  assert.equal(meter.summary().days.length,7);
  assert.equal(fs.existsSync(path.join(dir,'2026-12-31')),false);
  assert.equal(meter.summary().dailyLimit,1);
});

test('invalid limits do not replace the previous settings',t=>{
  const {meter}=fixture(t);
  meter.configure({dailyLimit:24,paused:true});
  for(const dailyLimit of [-1,'2',4.5,10001,null]) assert.throws(()=>meter.configure({dailyLimit,paused:false}),{kind:'bad_request'});
  assert.throws(()=>meter.configure({dailyLimit:2,paused:'false'}),{kind:'bad_request'});
  assert.equal(meter.summary().dailyLimit,24);
  assert.equal(meter.summary().paused,true);
});
