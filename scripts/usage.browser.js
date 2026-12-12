import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { usageMeter } from '../server/llm/usage.js';

const {chromium}=await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const probe=createServer().listen(0,'127.0.0.1');
await once(probe,'listening');
const port=probe.address().port;
await new Promise(resolve=>probe.close(resolve));
const root=`http://127.0.0.1:${port}`;
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'course-usage-browser-'));
const child=spawn(process.execPath,['--input-type=module','-e',`
  import { usage, usageMeter } from './server/llm/usage.js';
  Object.assign(usage,usageMeter(process.env.TEST_USAGE));
  await import('./server/index.js');
`],{windowsHide:true,env:{...process.env,TEST_USAGE:temp,PORT:String(port),SKIP_AI_PREFLIGHT:'1',SKIP_STARTUP_RECOVERY:'1'}});
child.stderr.pipe(process.stderr);
let browser;
try {
  const date=new Date();
  const meter=usageMeter(temp,()=>date);
  date.setDate(date.getDate()-1);
  await meter.run({provider:'codex',task:'map'},()=>({usage:{input_tokens:200,cached_input_tokens:180,output_tokens:60}}));
  date.setDate(date.getDate()+1);
  await meter.run({provider:'claude',task:'quiz'},()=>({raw:{usage:{input_tokens:40,cache_creation_input_tokens:10,cache_read_input_tokens:50,output_tokens:12}}}));
  meter.reused('lesson');
  await assert.rejects(meter.run({provider:'antigravity',task:'lesson'},()=>{throw Object.assign(Error('credits'),{kind:'usage_limit'});}));
  for(let i=0;i<80;i++) {
    try {if((await fetch(`${root}/api/ai-usage`)).ok) break;} catch { /* startup */ }
    await delay(50);
  }
  browser=await chromium.launch({channel:'msedge',headless:true});
  for(const width of [1320,375]) {
    meter.configure({dailyLimit:0,paused:false});
    const page=await browser.newPage({viewport:{width,height:820}});
    page.setDefaultTimeout(6000);
    const errors=[];
    page.on('pageerror',err=>errors.push(err.message));
    if(width===375) await page.addInitScript(()=>localStorage.setItem('course-theme','dark'));
    let fail=true;
    await page.route('**/api/**',route=>{
      const req=route.request();
      if(req.url().endsWith('/models')) return route.fulfill({json:{claude:[],antigravity:[],agyFound:false}});
      if(req.url().endsWith('/ai-usage') && req.method()==='PUT') {
        if(fail) {fail=false;return route.fulfill({status:500,json:{error:'Could not save limits'}});}
        return route.continue();
      }
      return req.method()==='GET'?route.continue():route.abort();
    });
    await page.goto(`${root}/settings`);
    const usage=page.getByRole('region',{name:'AI usage'});
    const input=usage.getByLabel('Daily request limit');
    const paused=usage.getByLabel('Pause new AI requests');
    const save=usage.getByRole('button',{name:'Save limits'});
    await usage.getByText('2 requests today').waitFor();
    await input.fill('2');
    await save.click();
    await usage.getByText('Could not save limits').waitFor();
    assert.equal(await input.inputValue(),'2');
    await save.click();
    await usage.getByText('Limit reached').waitFor();
    assert.equal(meter.summary().dailyLimit,2);
    await paused.check(); await save.click();
    await usage.getByText('New requests paused').waitFor();
    await page.reload();
    await usage.getByText('New requests paused').waitFor();
    assert.ok(await paused.isChecked());
    assert.equal(await input.inputValue(),'2');
    await usage.getByText('Requests by provider and task').click();
    await usage.getByText('Quick quizzes').waitFor();
    await usage.getByText('50.0%').waitFor();
    await usage.getByText('Token counts reported for 1 of 2',{exact:false}).waitFor();
    await usage.getByText('1 failed (1 provider limit)').waitFor();
    await usage.getByLabel('Usage period').selectOption('week');
    await usage.getByText('Reading files').waitFor();
    await usage.getByText('76.7%').waitFor();
    await usage.getByText('230',{exact:true}).waitFor();
    await usage.getByText('3 requests',{exact:true}).waitFor();
    assert.ok(await usage.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    assert.ok(await usage.locator('button,input,select').evaluateAll(els=>els.every(el=>el.getBoundingClientRect().right<=window.innerWidth)));
    await input.fill(''); await paused.uncheck(); await save.click();
    await usage.getByText('Saved',{exact:true}).waitFor();
    assert.equal(meter.summary().paused,false);
    assert.equal(meter.summary().dailyLimit,0);
    assert.deepEqual(errors,[]);
    console.log('Usage settings passed',width);
    await page.close();
  }
} finally {
  await browser?.close();
  if(child.exitCode===null){child.kill();await once(child,'exit');}
  fs.rmSync(temp,{recursive:true,force:true});
}
