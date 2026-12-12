import { jobActivity } from '../server/llm/activity.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { createPreview } from '../server/llm/preview.js';
import { runCodex } from '../server/llm/codex.js';
import { startJob, sseHandler } from '../server/jobs.js';

if (process.argv[2] === 'app-server') {
  const send = event => console.log(JSON.stringify(event));
  for await (const line of createInterface({ input: process.stdin })) {
    const { id, method, params } = JSON.parse(line);
    if (method === 'initialize') send({ id, result: {} });
    if (method === 'thread/start') {
      assert.equal(params.sandbox, 'read-only');
      assert.equal(params.approvalPolicy, 'never');
      send({ id, result: { thread: { id: 'test' } } });
    }
    if (method === 'turn/start') {
      const part = { threadId: 'test', itemId: 'answer' };
      send({ id, result: {} });
      send({ method: 'item/reasoning/textDelta', params: { ...part, delta: 'private' } });
      send({ method: 'item/agentMessage/delta', params: { ...part, delta: 'First' } });
      await delay(200);
      send({ method: 'item/agentMessage/delta', params: { ...part, delta: ' part' } });
      send({ method: 'item/completed', params: { ...part, item: { type: 'agentMessage', text: 'First part' } } });
      send({ method: 'turn/completed', params: { ...part, turn: { status: 'completed' } } });
    }
  }
} else {
  test('activity exposes only measured phases and safe tool descriptions', async () => {
    const events = [];
    const activity = jobActivity({ emit: e => events.push(e), progress: (msg,extra) => events.push({ msg,...extra }) });
    activity.onEvent({type:'thinking', active:true, text:'PRIVATE'});
    await delay(10);
    activity.onEvent({type:'thinking', active:false});
    activity.onEvent({type:'tool',name:'Read',input:{file_path:'C:/PRIVATE/docs/x/pages/008.png'}});
    activity.onEvent({type:'tool',name:'Bash',input:{command:'PRIVATE'}});
    activity.onEvent({type:'tool',name:'StructuredOutput',input:{solutionMd:'PRIVATE'}});
    assert.equal(events.length,4);
    assert.ok(events[1].thinkingMs > 0);
    assert.equal(events[2].msg,'Opening course page 8');
    assert.ok(!JSON.stringify(events).includes('PRIVATE'));
  });

  test('grading stages appear once and reveal no hidden field values', async () => {
    const events = [];
    const preview = createPreview('grade', e=>events.push(e.text), msg=>events.push(msg));
    preview.append('{"transcriptionMd":"PRIVATE","criteria":[{"point":"PRIVATE"}],');
    await delay(120);
    preview.append('"feedbackMd":"Visible"}');
    await delay(120);
    preview.close();
    assert.deepEqual(events,['Transcribing your answer','Checking marking criteria','Writing feedback']);
  });

  test('non-chat work reports stages without sending drafts, including on retry', async () => {
    for (const [task, field] of Object.entries({ lesson: 'tutorialMd', generate: 'promptMd', hint: 'hintMd', grade: 'feedbackMd' })) {
      const seen = [];
      const stages = [];
      const preview = createPreview(task, event => seen.push(event.text), stage => stages.push(stage));
      preview.append(`{"solutionMd":"private","${field}":"Try \\"this\\"`);
      await delay(120);
      preview.append(' next","markingScheme":"private"}');
      await delay(120);
      preview.reset();
      preview.append('bad json');
      preview.close();
      assert.deepEqual(seen, []);
      assert.ok(stages.some(stage => stage.startsWith('Writing')));
    }
  });

  test('non-chat jobs never publish or replay text, and deliver the final result', async () => {
    for (const type of ['lesson','generate','buildSet','markSet','quiz','grade','tutorial','revision','hint','analyze']) {
      const received=[];
      const job=startJob({type},ctx=>{
        ctx.progress('Working');
        ctx.emit({type:'text',text:'draft'});
        assert.equal(job.preview,undefined);
        return 'finished';
      });
      job.listeners.add(e=>received.push(e));
      await new Promise(resolve=>setImmediate(resolve));
      assert.deepEqual(received.map(e=>e.type),['progress','done']);
      assert.deepEqual(job.events.map(e=>e.type),['progress']);
      assert.equal(job.result,'finished');
    }
  });

  test('Codex sends a real draft before completion, without reasoning or duplicate messages', async () => {
    const seen = [];
    const preview = createPreview('chat', event => seen.push(event.text));
    const result = await runCodex({ task: 'chat', cwd: process.cwd(), preview, prompt: 'hello', timeoutMs: 5000,
      settings: { codexPath: fileURLToPath(import.meta.url), capability: 'readonly' } });
    preview.close();
    assert.deepEqual(seen, ['First']);
    assert.equal(result.text, 'First part');
    assert.equal(result.sessionId, 'test');
  });

  test('late subscribers get the current draft and a single final result', async t => {
    const gate = Promise.withResolvers();
    const job = startJob({ type: 'chat' }, async ctx => {
      ctx.emit({ type: 'text', text: 'F' });
      ctx.emit({ type: 'text', text: 'First' });
      await gate.promise;
      return { answer: 'First part' };
    });
    const server = createServer((req, res) => { req.params = { jobId: job.id }; sseHandler(req, res); });
    server.listen(0, '127.0.0.1');
    t.after(() => { gate.resolve(); server.close(); server.closeAllConnections(); });
    await once(server, 'listening');
    const url = `http://127.0.0.1:${server.address().port}`;
    const stream = await fetch(url);
    const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader();
    const draft = await reader.read();
    assert.equal(JSON.parse(draft.value.slice(6)).text, 'First');
    gate.resolve();
    const final = await reader.read();
    assert.equal(JSON.parse(final.value.slice(6)).result.answer, 'First part');
    assert.equal((await reader.read()).done, true);
    assert.equal(job.preview, undefined);
    assert.equal((await (await fetch(url)).text()).split('data: ').length, 2);
  });
}
