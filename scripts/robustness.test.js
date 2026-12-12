import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startJob, cancelJob, getJob } from '../server/jobs.js';
import { createLimiter, run, READ_ONLY_TASKS, taskCapability } from '../server/llm/provider.js';
import { readJson } from '../server/store.js';

const settle = () => new Promise(resolve => setImmediate(resolve));

test('stopping a job aborts its signal and reports it as cancelled', async () => {
  let seen;
  const job = startJob({ type: 'analyze', courseId: 'cx' }, ctx => new Promise((_, reject) => {
    seen = ctx.signal;
    ctx.signal.addEventListener('abort', () => reject(new Error('engine killed')));
  }));
  await settle();
  assert.deepEqual(cancelJob(job.id), { ok: true });
  await settle();
  assert.equal(seen.aborted, true);
  assert.equal(getJob(job.id).status, 'error');
  assert.equal(getJob(job.id).error.kind, 'cancelled');
});

test('chat and unknown jobs cannot be stopped from the API', () => {
  const chat = startJob({ type: 'chat', courseId: 'cx' }, () => new Promise(() => {}));
  assert.equal(cancelJob(chat.id).ok, false);
  assert.equal(cancelJob('missing').status, 404);
});

test('an LLM call made inside a stopped job fails before starting an engine', async () => {
  const job = startJob({ type: 'lesson', courseId: 'cx' }, async () => {
    await new Promise(resolve => setTimeout(resolve, 20));
    return run({ task: 'lesson', prompt: 'x', cwd: os.tmpdir() });
  });
  cancelJob(job.id);
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.equal(getJob(job.id).error.kind, 'cancelled');
});

test('the limiter keeps a slot for urgent work and serves it first', async () => {
  const limiter = createLimiter(2, 1);
  const bulk = [await limiter.acquire(false), await limiter.acquire(false)];
  assert.equal(limiter.busy(false), true);
  assert.equal(limiter.busy(true), false);
  const urgent = await limiter.acquire(true);
  assert.deepEqual(limiter.stats(), { total: 3, bulk: 2, queued: 0 });

  const order = [];
  const queuedBulk = limiter.acquire(false).then(release => { order.push('bulk'); return release; });
  const queuedUrgent = limiter.acquire(true).then(release => { order.push('urgent'); return release; });
  bulk[0]();
  await settle();
  assert.deepEqual(order, ['urgent']);
  urgent();
  (await queuedUrgent)();
  await settle();
  // Releasing the urgent slots made room, so the queued background call has started.
  bulk[1]();
  (await queuedBulk)();
  assert.deepEqual(order, ['urgent', 'bulk']);
  assert.deepEqual(limiter.stats(), { total: 0, bulk: 0, queued: 0 });
});

test('a queued call leaves the queue when its job is stopped', async () => {
  const limiter = createLimiter(1, 0);
  const release = await limiter.acquire(false);
  const controller = new AbortController();
  const waiting = limiter.acquire(false, controller.signal);
  controller.abort();
  await assert.rejects(waiting, e => e.kind === 'cancelled');
  assert.equal(limiter.stats().queued, 0);
  release();
  assert.deepEqual(limiter.stats(), { total: 0, bulk: 0, queued: 0 });
});

test('tasks that read raw uploads always run read-only', () => {
  for (const task of ['classify', 'map', 'template']) {
    assert.ok(READ_ONLY_TASKS.has(task));
    assert.equal(taskCapability(task, { capability: 'full' }), 'readonly');
  }
  assert.equal(taskCapability('lesson', { capability: 'full' }), 'full');
  assert.equal(taskCapability('grade', { capability: 'readonly' }), 'readonly');
});

test('a damaged JSON file is copied aside, and strict reads refuse to return the fallback', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tutor-json-'));
  try {
    const file = path.join(dir, 'progress.json');
    assert.deepEqual(readJson(file, { empty: true }, { strict: true }), { empty: true });
    fs.writeFileSync(file, '{"history": [');
    assert.equal(readJson(file, null), null);
    assert.equal(fs.readFileSync(`${file}.damaged`, 'utf8'), '{"history": [');
    assert.throws(() => readJson(file, {}, { strict: true }), e => e.kind === 'damaged');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
