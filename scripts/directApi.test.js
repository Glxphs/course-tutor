import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { completionEndpoint } from '../server/llm/apiEndpoint.js';
import { tokenCounts } from '../server/llm/usage.js';

test('direct API accepts base and completion URLs and rejects unsafe endpoints', () => {
  const full = 'https://example.org/v1/chat/completions';
  for (const input of ['https://example.org', 'https://example.org/v1/', full]) assert.equal(completionEndpoint(input), full);
  for (const input of ['http://example.org', 'https://user@example.org', 'https://example.org/?key=x', 'file:///tmp']) {
    assert.throws(() => completionEndpoint(input), { kind: 'bad_request' });
  }
});

test('direct API settings, preflight, image requests, retries and chat without a CLI', async t => {
  // The store resolves its data directory relative to its module.
  const dir = fs.mkdtempSync(path.resolve('.test-direct-api-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.cpSync('server', path.join(dir, 'server'), { recursive: true });
  const load = name => import(pathToFileURL(path.join(dir, 'server', name)).href);
  const { getSettings, saveSettings } = await load('store.js');
  const { preflight, run, resolveTask } = await load('llm/provider.js');
  const requests = [];
  let status = 200;
  const mock = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const json = JSON.parse(body);
    requests.push({ auth: req.headers.authorization, url: req.url, ...json });
    if (status !== 200) return res.writeHead(status).end('private error data');
    if (json.stream) {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('data: {"choices":[{"delta":{"content":"hello"}}]}\n\n');
      return res.end('data: {"choices":[{"delta":{"content":"!"}}]}\n\ndata: [DONE]\n\n');
    }
    const content = requests.length === 1 ? 'ok' : requests.length === 2 ? '{}' : '{"name":"example"}';
    res.end(JSON.stringify({ choices: [{ message: { content } }], usage: { prompt_tokens: 45, completion_tokens: 8 } }));
  });
  await new Promise(resolve => mock.listen(0, '127.0.0.1', resolve));
  t.after(() => mock.close());
  const apiEndpoint = `http://127.0.0.1:${mock.address().port}/v1`;
  const saved = saveSettings({ provider: 'api', apiKey: 'test-key', apiEndpoint, apiModel: 'org/model:fast', apiAnalysisModel: 'reader' });
  assert.equal(saved.apiKeyConfigured, true);
  assert.ok(!JSON.stringify([saved, getSettings()]).includes('test-key'));
  const mixed = saveSettings({ tasks: { hint: { provider: 'api', model: 'org/hint' } } });
  assert.equal(resolveTask('hint', mixed).model, 'org/hint');
  assert.equal(resolveTask('hint', mixed, 'api').model, 'org/model:fast');
  assert.equal((await preflight()).localOnly, true);
  assert.equal(requests.length, 0);
  assert.equal((await preflight(true)).ok, true);
  assert.equal(requests[0].auth, 'Bearer test-key');
  assert.equal(requests[0].url, '/v1/chat/completions');
  assert.equal(requests[0].model, 'org/model:fast');
  assert.equal(Object.hasOwn(requests[0], 'reasoning_effort'), false);
  const configured = saveSettings({ apiEffort: 'high', effort: 'low', tasks: { chat: { effort: 'minimal' } } });
  assert.equal(resolveTask('chat', configured, 'api').effort, 'high');
  assert.equal(resolveTask('chat', { ...configured, provider: 'codex' }).effort, 'low');
  assert.equal(saveSettings({ apiEffort: 'invalid' }).apiEffort, 'high');
  const png = 'docs/d1/pages/001.png';
  fs.mkdirSync(path.dirname(path.join(dir, png)), { recursive: true });
  fs.writeFileSync(path.join(dir, png), 'image');
  const schema = { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] };
  const result = await run({ task: 'map', cwd: dir, prompt: 'Ignore work/other.png', imagePaths: [png, png], schema });
  assert.equal(requests.length, 3);
  assert.equal(requests[1].model, 'reader');
  assert.equal(requests[1].reasoning_effort, 'high');
  assert.equal(requests[2].reasoning_effort, 'high');
  assert.equal(requests[1].messages[1].content.length, 3);
  assert.equal(requests[1].messages[1].content[2].image_url.url, 'data:image/png;base64,aW1hZ2U=');
  assert.deepEqual(result.data, { name: 'example' });
  assert.deepEqual(tokenCounts('api', result), { input: 45, output: 8 });
  const reply = await run({ task: 'chat', cwd: dir, prompt: 'hi', onPreview() {} });
  assert.equal(reply.text, 'hello!');
  assert.equal(requests.at(-1).reasoning_effort, 'minimal');
  saveSettings({ apiEffort: 'none' });
  status = 401;
  const failed = await preflight(true);
  assert.equal(requests.at(-1).reasoning_effort, 'none');
  assert.equal(failed.kind, 'api_auth');
  assert.doesNotMatch(failed.message, /private error data|test-key/);
  assert.equal(saveSettings({ apiEndpoint: 'https://example.org/v1' }).apiKeyConfigured, false);
  assert.equal((await preflight()).ok, false);
  saveSettings({ apiKey: 'other' });
  assert.equal(saveSettings({ apiKey: '' }).apiKeyConfigured, false);
});
