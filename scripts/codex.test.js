import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runCodex, checkCodexLogin } from '../server/llm/codex.js';
import { resolveTask } from '../server/llm/provider.js';
import { hintSchema } from '../server/schemas.js';

// Run this same script as a fake CLI in the subprocess launched by the adapter.
const args = process.argv.slice(2);
if (args[0] === 'login') {
  assert.equal(args[1], 'status');
} else if (args[0] === 'exec') {
  const prompt = fs.readFileSync(0, 'utf8');
  const emit = event => console.log(JSON.stringify(event));
  emit({ type: 'thread.started', thread_id: 'thread-1' });
  assert.equal(args.at(-1), '-');
  assert.ok(args.includes('--json'));
  let text;
  if (args.includes('--output-schema')) {
    const file = args[args.indexOf('--output-schema') + 1];
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), hintSchema);
    assert.ok(args.includes('--ephemeral') && args.includes('read-only'));
    assert.ok(args.includes('test-model') && args.includes('model_reasoning_effort="medium"'));
    assert.ok(prompt.includes('Tutor instructions'));
    text = prompt.endsWith('broken') ? 'bad json' : JSON.stringify({ hintMd: 'Try again', observedWork: file });
  } else {
    assert.ok(!args.includes('--ephemeral') && args.includes('workspace-write'));
    if (args.includes('resume')) {
      assert.equal(args.at(-2), 'thread-1');
      assert.equal(prompt, 'follow up');
    } else assert.ok(prompt.includes('Tutor instructions'));
    text = 'Chat reply';
  }
  emit({ type: 'item.completed', item: { type: 'agent_message', text } });
} else {
  const settings = { provider: 'codex', codexModel: 'test-model', codexAnalysisModel: 'light',
    codexPath: fileURLToPath(import.meta.url), capability: 'readonly', effort: 'medium' };
  const call = { settings, model: settings.codexModel, system: 'Tutor instructions', prompt: 'Question', cwd: process.cwd() };

  test('global and per-task provider selection', () => {
    assert.equal(resolveTask('classify', settings).model, 'light');
    assert.equal(resolveTask('grade', settings).model, 'test-model');
    const mixed = { ...settings, provider: 'claude', tasks: { hint: { provider: 'codex' } } };
    assert.equal(resolveTask('hint', mixed).model, 'test-model');
    assert.equal(resolveTask('lesson', mixed).provider, 'claude');
  });
  test('login, schema, cleanup and invalid output', async () => {
    await checkCodexLogin(settings.codexPath);
    const request = { ...call, task: 'hint', schema: hintSchema };
    const { data } = await runCodex(request);
    assert.equal(data.hintMd, 'Try again');
    assert.equal(fs.existsSync(data.observedWork), false);
    await assert.rejects(runCodex({ ...request, prompt: 'broken' }), { kind: 'schema' });
  });
  test('chat resumes the returned thread', async () => {
    const chat = { ...call, task: 'chat', settings: { ...settings, capability: 'full' } };
    const { sessionId } = await runCodex(chat);
    assert.equal(sessionId, 'thread-1');
    const reply = await runCodex({ ...chat, resume: sessionId, prompt: 'follow up' });
    assert.equal(reply.text, 'Chat reply');
  });
}
