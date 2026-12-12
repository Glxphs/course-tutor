import fs from 'node:fs';
import path from 'node:path';
import { DATA, readJson, writeJson } from '../store.js';

const valid = n => Number.isSafeInteger(n) && n >= 0;
export function tokenCounts(provider,result) {
  const u = result?.usage ?? result?.raw?.usage ?? result?.raw?.usageMetadata;
  if (!u) return;
  let input = u.prompt_tokens ?? u.input_tokens ?? u.inputTokens ?? u.promptTokenCount;
  let cached = u.prompt_tokens_details?.cached_tokens ?? u.cached_input_tokens ?? u.cachedInputTokens ?? u.cachedContentTokenCount;
  const output = u.completion_tokens ?? u.output_tokens ?? u.outputTokens ?? u.candidatesTokenCount;
  if (!valid(input) || !valid(output)) return;
  let written;
  // Claude reports uncached input separately. Codex includes reads in input.
  if (provider === 'claude') {
    cached = u.cache_read_input_tokens;
    written = u.cache_creation_input_tokens;
    if (!valid(cached) || !valid(written)) return;
    input += cached + written;
  }
  if (!valid(input)) return;
  return {input,output,...(valid(cached) && cached<=input ? {cached} : {}),...(valid(written) ? {written} : {})};
}

function dayKey(date, offset = 0) {
  const local = new Date(date);
  local.setDate(local.getDate() - offset);
  return [local.getFullYear(),local.getMonth()+1,local.getDate()].map(n=>String(n).padStart(2,'0')).join('-');
}

// Allocate the slot before contacting a provider. Exclusive creation also covers
// two local preview servers using the same data directory at the same time.
export function usageMeter(root = path.join(DATA,'ai-usage'), clock = () => new Date()) {
  const config = path.join(root,'limits.json');
  const settings = () => readJson(config,{dailyLimit:0,paused:false});
  const entries = dir => fs.existsSync(dir) ? fs.readdirSync(dir).filter(f=>/^\d+\.json$/.test(f)) : [];
  function configure({dailyLimit,paused} = {}) {
    if (!Number.isInteger(dailyLimit) || dailyLimit<0 || dailyLimit>10000 || typeof paused!=='boolean') {
      throw Object.assign(new Error('Choose a daily limit between 0 and 10,000.'),{kind:'bad_request'});
    }
    writeJson(config,{dailyLimit,paused});
  }
  function reserve(meta) {
    const now=clock();
    const day=dayKey(now);
    const dir=path.join(root,day);
    const {dailyLimit,paused}=settings();
    if (paused) throw Object.assign(new Error('AI requests are paused in Settings.'),{kind:'local_limit'});
    fs.mkdirSync(dir,{recursive:true});
    let slot=entries(dir).length;
    const record={provider:meta.provider,task:meta.task,startedAt:now.getTime(),status:'running'};
    while (!dailyLimit || slot<dailyLimit) {
      const file=path.join(dir,`${++slot}.json`);
      try { fs.writeFileSync(file,JSON.stringify(record),{flag:'wx'}); }
      catch (err) { if (err.code==='EEXIST') continue; throw err; }
      if (slot===1) {
        for (const key of fs.readdirSync(root)) {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || key>=dayKey(now,6)) continue;
          const old=path.join(root,key);
          if (fs.lstatSync(old).isSymbolicLink() || !fs.lstatSync(old).isDirectory()) continue;
          for (const name of [...entries(old),'reuse.log']) fs.rmSync(path.join(old,name),{force:true});
          try {fs.rmdirSync(old);} catch { /* Preserve unrelated files. */ }
        }
      }
      return (status,tokens)=>writeJson(file,{...record,status,tokens});
    }
    throw Object.assign(new Error(`Daily limit of ${dailyLimit} AI requests reached. The counter resets at local midnight. You can change the limit in Settings.`),{kind:'local_limit'});
  }
  async function run(meta,call) {
    const finish=reserve(meta);
    let status='failed', response;
    try {
      const result=response=await call();
      status='done';
      return result;
    } catch (err) {
      response=err;
      if (err.kind==='usage_limit') status='limited';
      throw err;
    } finally {
      // A recording failure must never discard a finished answer or trigger a retry.
      try { finish(status,tokenCounts(meta.provider,response)); } catch (err) { console.warn('Could not update usage status:',err.code); }
    }
  }
  function reused(task) {
    const dir=path.join(root,dayKey(clock()));
    try {
      fs.mkdirSync(dir,{recursive:true});
      if (/^[a-z]+$/.test(task)) fs.appendFileSync(path.join(dir,'reuse.log'),task+'\n');
    } catch (err) { console.warn('Could not log local reuse:',err.code); }
  }
  function summary() {
    const now=clock();
    const days=Array.from({length:7},(_,i)=>{
      const date=dayKey(now,i);
      const dir=path.join(root,date);
      const files=entries(dir);
      const groups=new Map();
      for (const name of files) {
        const row=readJson(path.join(dir,name),{});
        const provider=row.provider || 'unknown',task=row.task || 'unknown';
        const key=`${provider}/${task}`;
        if (!groups.has(key)) groups.set(key,{provider,task,count:0,failed:0,limited:0});
        const group=groups.get(key);
        group.count++;
        const t=row.tokens;
        if (valid(t?.input) && valid(t.output)) {
          const totals=group.tokens ??= {reported:0,input:0,output:0,cacheReports:0,cacheBase:0,cached:0,written:0,writeReports:0};
          totals.reported++;
          totals.input+=t.input;
          totals.output+=t.output;
          if (valid(t.cached)) { totals.cacheReports++; totals.cacheBase+=t.input; totals.cached+=t.cached; }
          if (valid(t.written)) { totals.writeReports++; totals.written+=t.written; }
        }
        if (row.status==='limited') group.limited++;
        if (row.status==='failed' || row.status==='limited') group.failed++;
      }
      const log=path.join(dir,'reuse.log');
      const reused=fs.existsSync(log) ? fs.readFileSync(log,'utf8').split('\n').filter(Boolean).length : 0;
      return {date,count:files.length,reused,groups:[...groups.values()]};
    });
    return {...settings(),days};
  }
  return {configure,run,summary,reused};
}

export const usage=usageMeter();
