import fs from 'node:fs/promises';
import path from 'node:path';
import { cancelledError } from '../jobs.js';
import { apiKeyFor } from '../store.js';
import { LlmError } from './claudeCode.js';
import { completionEndpoint, localEndpoint } from './apiEndpoint.js';
import { structuredData } from './structured.js';

export function checkApi(settings, model = settings.apiModel) {
  if (!settings.apiEndpoint || !model) throw new LlmError('configuration', 'Set the API endpoint and model in Settings.');
  const endpoint = completionEndpoint(settings.apiEndpoint);
  if (!settings.apiKeyConfigured && !localEndpoint(new URL(endpoint))) {
    throw new LlmError('configuration', 'Enter the API key in Settings.');
  }
  return endpoint;
}

// Paths come from the pipeline, never from matching text in an upload or chat.
async function userContent({ prompt, imagePaths, cwd, onEvent }, signal) {
  if (!imagePaths?.length) return prompt;
  const parts = [{ type: 'text', text: prompt }];
  const root = await fs.realpath(cwd);
  for (const name of new Set(imagePaths)) {
    signal.throwIfAborted();
    const label = name.replaceAll('\\', '/');
    if (!/^(?:docs\/[\w-]+\/pages\/\d+|attempts\/[\w-]+\/answer-\d+|work\/[\w-]+|sessions\/figures\/[a-f0-9]{64})\.png$/.test(label)) {
      throw new LlmError('failed', 'Invalid course image reference.');
    }
    const file = await fs.realpath(path.join(root, label)).catch(() => null);
    if (!file?.startsWith(root + path.sep)) throw new LlmError('failed', 'A required course image is unavailable.');
    onEvent?.({ type: 'tool', name: 'Read', input: { file_path: label } });
    const png = await fs.readFile(file, { encoding: 'base64', signal });
    parts.push({ type: 'text', text: label }, { type: 'image_url', image_url: { url: `data:image/png;base64,${png}` } });
  }
  return parts;
}

async function readReply(response, preview) {
  if (!response.headers.get('content-type')?.includes('text/event-stream')) {
    const json = await response.json();
    return { text: json.choices?.[0]?.message?.content, usage: json.usage };
  }
  let pending = '', text = '', usage, finished = false;
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    const lines = (pending + chunk).split('\n');
    pending = lines.pop();
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') return { text, usage };
      const event = JSON.parse(data);
      if (event.error) throw new LlmError('failed', 'The API stopped generating the reply.');
      usage = event.usage ?? usage;
      const choice = event.choices?.[0];
      if (choice?.finish_reason) finished = true;
      const delta = choice?.delta?.content;
      if (typeof delta === 'string') { text += delta; preview?.append(delta); }
    }
  }
  if (!finished) throw new LlmError('failed', 'The API reply was interrupted.');
  return { text, usage };
}

function httpError(status) {
  if (status === 401 || status === 403) return new LlmError('api_auth', `API access denied (${status}). Check the key and model permissions in Settings.`);
  if (status === 429 || status === 402) return new LlmError('usage_limit', `API rate or credit limit reached (${status}).`);
  return new LlmError('failed', `API request failed (HTTP ${status}). Check the endpoint, model and support for the supplied content.`);
}

export async function runApi(o) {
  const model = o.model || o.settings.apiModel;
  const endpoint = checkApi(o.settings, model);
  const key = apiKeyFor(endpoint);
  if (!key && !localEndpoint(new URL(endpoint))) throw new LlmError('configuration', 'Check your API key in Settings.');
  const timeout = AbortSignal.timeout(o.timeoutMs ?? 360000);
  const signal = o.signal ? AbortSignal.any([timeout, o.signal]) : timeout;
  const headers = { 'Content-Type': 'application/json' };
  if (key) headers.Authorization = `Bearer ${key}`;
  const system = o.schema ? `${o.system}\n\nReturn only a JSON object matching this JSON Schema. Escape backslashes in JSON strings.\n${JSON.stringify(o.schema)}` : o.system;
  try {
    const content = await userContent(o, signal);
    const messages = [{ role: 'system', content: system }, { role: 'user', content }];
    const response = await fetch(endpoint, {
      method: 'POST', headers, signal, redirect: 'error',
      body: JSON.stringify({ model, messages, reasoning_effort: o.settings.effort || undefined, stream: !!o.preview && o.task === 'chat' }),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw httpError(response.status);
    }
    const result = await readReply(response, o.preview);
    if (typeof result.text !== 'string' || !result.text.trim()) throw new LlmError('failed', 'The API returned no message. Check that it supports Chat Completions.');
    if (o.schema) {
      result.data = structuredData(result.text, o.schema, o.onEvent);
      if (!result.data) throw Object.assign(new LlmError('schema', 'The API response did not match the requested format.'), { usage: result.usage });
    }
    return result;
  } catch (error) {
    if (o.signal?.aborted) throw cancelledError();
    if (timeout.aborted) throw new LlmError('timeout', 'The API request timed out.');
    if (error instanceof LlmError) throw error;
    // Provider error bodies and transport diagnostics may contain sensitive request data.
    throw new LlmError('failed', 'Could not read the API response. Check the connection and Chat Completions endpoint.');
  }
}
