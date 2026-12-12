export class ApiError extends Error {
  kind: string;
  status?: number;
  constructor(message: string, kind = 'failed', status?: number) { super(message); this.kind = kind; this.status = status; }
}

async function req<T>(method: string, url: string, body?: unknown): Promise<T> {
  const r = await fetch(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch {
    // Not JSON: a plain-text refusal, a proxy error page or a cut-off response.
    if (r.ok) throw new ApiError('The server sent a response the app could not read.', 'failed', r.status);
  }
  if (!r.ok) throw new ApiError(data?.error || (!data && text.trim() && text.length < 300 ? text.trim() : `HTTP ${r.status}`), data?.kind || (r.status === 404 ? 'not_found' : 'failed'), r.status);
  if (data?.jobId && method==='POST') window.dispatchEvent(new Event('study-job'));
  return data as T;
}

export const api = {
  get: <T = any>(u: string) => req<T>('GET', u),
  post: <T = any>(u: string, b: unknown = {}) => req<T>('POST', u, b),
  put: <T = any>(u: string, b: unknown) => req<T>('PUT', u, b),
  patch: <T = any>(u: string, b: unknown) => req<T>('PATCH', u, b),
  del: <T = any>(u: string, body?: unknown) => req<T>('DELETE', u, body),
};

export type JobEvent = {
  type: 'progress' | 'tool' | 'text' | 'done' | 'error'; msg?: string; text?: string; result?: any;
  error?: { kind: string; message: string }; t?: number; startedAt?: number; thinking?: boolean; thinkingMs?: number; source?: boolean;
  total?: number; doneDoc?: string; reusedDoc?: boolean; readingDoc?: string; organising?: boolean;
  range?: {first:number;last:number;parts:boolean};
};

// Text events are snapshots. Retain only the newest draft, including after reconnects.
export function updateJob(events: JobEvent[], e: JobEvent) {
  if (e.type === 'done' || e.type === 'error') {
    return [...events.filter(prev => prev.type !== 'text'), {type: e.type, t: e.t ?? Date.now(), startedAt: e.startedAt}];
  }
  if (e.type === 'text') return [...events.filter(prev => prev.type !== 'text'), e];
  return [...events, e];
}

/** Follow a server job over SSE until it finishes. */
export function followJob<T = any>(jobId: string, onEvent?: (e: JobEvent) => void, signal?: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const es = new EventSource(`/api/jobs/${jobId}/events`);
    let finished = false;
    const abort = () => { finished = true; es.close(); reject(signal?.reason); };
    signal?.addEventListener('abort',abort,{once:true});
    let received = 0;
    es.onmessage = (m) => {
      if (finished) return;
      const e = JSON.parse(m.data) as JobEvent;
      if (e.type === 'progress' || e.type === 'tool') received++;
      onEvent?.(e);
      if (e.type === 'done') { finished = true; es.close(); resolve(e.result as T); }
      if (e.type === 'error') { finished = true; es.close(); reject(new ApiError(e.error?.message || 'failed', e.error?.kind)); }
    };
    es.onerror = async () => {
      if (finished) return;
      es.close();
      // connection dropped: fall back to polling the job's final state
      for (let i = 0; i < 600 && !finished; i++) {
        try {
          const j = await api.get(`/api/jobs/${jobId}`);
          if (finished) return;
          for (const step of (j.events || []).slice(received)) { onEvent?.(step); received++; }
          if (j.preview) onEvent?.(j.preview);
          if (j.status === 'done' || j.status === 'error') onEvent?.({type: j.status, t: j.finishedAt, startedAt: j.startedAt});
          if (j.status === 'done') return resolve(j.result);
          if (j.status === 'error') return reject(new ApiError(j.error?.message, j.error?.kind));
        } catch (err) { return reject(err); }
        await new Promise((r) => setTimeout(r, 2000));
      }
      reject(new ApiError('Lost contact with the server', 'failed'));
    };
  });
}

export async function startAndFollow<T = any>(start: Promise<{ jobId: string }>, onEvent?: (e: JobEvent) => void): Promise<T> {
  const { jobId } = await start;
  return followJob<T>(jobId, onEvent);
}

export const enc = encodeURIComponent;

/** Ask the server to stop a running task. Its follower then rejects with kind 'cancelled'. */
export const cancelJob = (jobId: string) => req<{ ok: true }>('POST', `/api/jobs/${encodeURIComponent(jobId)}/cancel`, {});
