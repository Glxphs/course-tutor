import { useSyncExternalStore } from 'react';
import { api, followJob, JobEvent, updateJob } from './api';
import { CourseBundle, Doc } from './types';
import { Scan } from './importFiles';

// The PDF reader is large, so load it the first time a PDF is uploaded rather than with the app.
let pdfReader: Promise<typeof import('pdfjs-dist')> | undefined;
function loadPdf() {
  return pdfReader ??= Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]).then(([pdfjs, worker]) => {
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
    return pdfjs;
  });
}

type Pending = { key: string; file: File; hash: string; path: string; kind: Doc['kind']; year: string; paperOf: string; state: 'queued' | 'processing' | 'done' | 'error'; done: number; total: number; error?: string };

const TEXT_RE = /\.(ipynb|json|md|txt)$/i;

/** Text documents (notebooks, JSON, Markdown, text) become text-only "parts" of ~7000 characters. */
function textParts(name: string, raw: string): string[] {
  let blocks: string[] = [];
  if (/\.ipynb$/i.test(name)) {
    const nb = JSON.parse(raw);
    const src = (x: any) => (Array.isArray(x) ? x.join('') : String(x ?? ''));
    for (const c of nb.cells || []) {
      if (c.cell_type === 'markdown') blocks.push(src(c.source));
      else if (c.cell_type === 'code') {
        let b = '```python\n' + src(c.source) + '\n```';
        const outs: string[] = [];
        for (const o of c.outputs || []) {
          if (o.text) outs.push(src(o.text));
          else if (o.data?.['text/plain'] && !o.data?.['image/png']) outs.push(src(o.data['text/plain']));
          else if (o.data?.['image/png']) outs.push('[image output]');
          else if (o.ename) outs.push(`${o.ename}: ${o.evalue}`);
        }
        const out = outs.join('\n').trim();
        if (out) b += '\nOutput:\n```\n' + (out.length > 1500 ? out.slice(0, 1500) + '\n…' : out) + '\n```';
        blocks.push(b);
      }
    }
  } else if (/\.json$/i.test(name)) {
    const j = JSON.parse(raw);
    blocks = Array.isArray(j) ? j.map((x) => JSON.stringify(x, null, 1)) : [JSON.stringify(j, null, 1)];
  } else blocks = raw.split(/\n(?=#)|\n\n/);
  const parts: string[] = [];
  let cur = '';
  for (const b of blocks) {
    if (cur && cur.length + b.length > 7000) { parts.push(cur); cur = ''; }
    if (b.length > 7000) { for (let i = 0; i < b.length; i += 7000) parts.push(b.slice(i, i + 7000)); continue; }
    cur += (cur ? '\n\n' : '') + b;
  }
  if (cur.trim()) parts.push(cur);
  return parts.length ? parts : [''];
}

async function sha256(buf: ArrayBuffer) {
  const h = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Turn a PDF or image into per-page {text, png}. */
async function* pagesOf(file: File, buf: ArrayBuffer): AsyncGenerator<{ n: number; total: number; text: string; image: string }> {
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
    const pdf = await (await loadPdf()).getDocument({ data: new Uint8Array(buf) }).promise;
    try { for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const tc = await page.getTextContent();
      let text = '';
      for (const it of tc.items as any[]) { text += it.str ?? ''; text += it.hasEOL ? '\n' : (it.str ? ' ' : ''); }
      const vp1 = page.getViewport({ scale: 1 });
      const scale = Math.min(150 / 72, 1700 / vp1.width);
      const vp = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(vp.width); canvas.height = Math.ceil(vp.height);
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      yield { n, total: pdf.numPages, text: text.replace(/[ \t]+\n/g, '\n').trim(), image: canvas.toDataURL('image/png') };
      page.cleanup();
    } } finally { await pdf.destroy(); }
  } else {
    const bmp = await createImageBitmap(new Blob([buf], { type: file.type }));
    const scale = Math.min(1, 1700 / bmp.width);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * scale); canvas.height = Math.round(bmp.height * scale);
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close();
    yield { n: 1, total: 1, text: '', image: canvas.toDataURL('image/png') };
  }
}

async function countPages(file: File, buf: ArrayBuffer) {
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
    const pdf = await (await loadPdf()).getDocument({ data: new Uint8Array(buf.slice(0)) }).promise;
    const n = pdf.numPages; await pdf.destroy(); return n;
  }
  return 1;
}

type Materials = {
  id: string; name: string; pending: Pending[]; skipped: string[]; notice: string;
  scanning: boolean; uploading: boolean; checked: number; checking: number;
  job?: { id: string; events: JobEvent[]; t0: number };
  result?: 'uploaded' | 'analysed' | 'error'; error?: Error;
};

// Store work by course, independently of the currently mounted route.
const listeners = new Set<() => void>();
const subscribe = (notify: () => void) => { listeners.add(notify); return () => { listeners.delete(notify); }; };
let states: Record<string, Materials> = {};
const snapshot = () => states;
export const useMaterials = () => useSyncExternalStore(subscribe, snapshot);
export const materialBusy = (s: Materials) => s.scanning || s.uploading || !!s.job;
export const fileProgress = (pending: Pending[]) => pending.reduce((total,p) => total +
  (p.state === 'processing' && p.total ? p.done / p.total : Number(p.state === 'done' || p.state === 'error')), 0) / Math.max(pending.length,1) * 100;

export function courseTasks(id: string) {
  const empty: Materials = { id, name: '', pending: [], skipped: [], notice: '', scanning: false, uploading: false, checked: 0, checking: 0 };
  const get = () => states[id] ?? empty;
  const set = (patch: Partial<Materials>) => {
    states = { ...states, [id]: { ...get(), ...patch } };
    listeners.forEach(fn => fn());
  };
  const refresh = () => window.dispatchEvent(new CustomEvent('materials-changed', {detail:id}));
  const setPending = (fn: Pending[] | ((p: Pending[]) => Pending[])) => set({pending:typeof fn === 'function' ? fn(get().pending) : fn});
  const update = (key: string, patch: Partial<Pending>) => setPending(list => list.map(p => p.key === key ? {...p,...patch} : p));

  async function scan(input: Scan | Promise<Scan>) {
    if (materialBusy(get())) return;
    set({scanning:true, checked:0, checking:0, notice:'', skipped:[], error:undefined, result:undefined});
    try {
      const {files, skipped} = await input;
      set({checking:files.length});
      const {course} = await api.get<CourseBundle>('/api/courses/' + id);
      const known = new Map(course.docs.filter(d=>d.hash).map(d=>[d.hash, d.status === 'ready' ? 'already uploaded as ' + d.name : 'incomplete upload for ' + d.name + '; remove it before retrying']));
      for (const p of get().pending) known.set(p.hash, 'already queued as ' + p.path);
      const list: Pending[] = [];
      for (const {file,path} of files.sort((a,b)=>a.path.localeCompare(b.path,undefined,{numeric:true}))) {
        try {
          const hash = await sha256(await file.arrayBuffer());
          const duplicate = known.get(hash);
          if (duplicate) skipped.push(path + ': ' + duplicate);
          else {
            known.set(hash, 'already queued as ' + path);
            list.push({key:hash,hash,file,path,kind:'auto',year:'',paperOf:'',state:'queued',done:0,total:0});
          }
        } catch { skipped.push(path + ': could not read this file'); }
        set({checked:get().checked + 1});
      }
      set({pending:[...get().pending,...list],skipped,notice:list.length ? '' : 'No new files to upload.'});
    } catch (error) { set({error:error as Error,result:'error'}); }
    finally { set({scanning:false}); }
  }

  async function processAll(thenAnalyse = false) {
    if (materialBusy(get()) || !get().pending.length) return;
    const queue = get().pending;
    set({uploading:true,notice:'',error:undefined,result:undefined});
    let uploaded = 0;
    for (const p of queue) {
      update(p.key, { state: 'processing', done: 0, total: 0, error: undefined });
      let created: Doc | undefined;
      try {
        const buf = await p.file.arrayBuffer();
        const hash = p.hash;
        const parts = TEXT_RE.test(p.file.name) ? textParts(p.file.name, new TextDecoder().decode(buf)) : null;
        const total = parts ? parts.length : await countPages(p.file, buf);
        if (total > 600) throw new Error('Split this document into files of at most 600 pages.');
        update(p.key, { total });
        const name = p.path.replace(/\.[^.]+$/, '');
        created = await api.post<Doc>(`/api/courses/${id}/docs`, {
          name: name.length > 200 ? '…' + name.slice(-199) : name, kind: p.kind, year: p.year || null,
          paperOf: p.kind === 'scheme' ? p.paperOf || null : null, pageCount: total, hash,
          textOnly: !!parts, format: p.file.name.split('.').pop()!.toLowerCase(),
        });
        const url = `/api/courses/${id}/docs/${created.id}`;
        const pages = parts ? parts.map((text, k) => ({ n: k + 1, text })) : pagesOf(p.file, buf);
        for await (const pg of pages) {
          await api.put(`${url}/pages/${pg.n}`, pg);
          update(p.key, { done: pg.n });
        }
        await api.post(`${url}/complete`);
        uploaded++;
        update(p.key, { state: 'done' });
      } catch (e: any) {
        if (e.kind === 'duplicate') {
          set({ skipped: [...get().skipped, p.path + ': ' + e.message] });
          update(p.key, { state: 'done' });
          continue;
        }
        if (created) {
          const idToCheck = created.id;
          // A failed completion response might still have committed successfully.
          await api.get<CourseBundle>(`/api/courses/${id}`).then(b => {
            if (b.course.docs.some(d => d.id === idToCheck && d.status === 'uploading')) return api.del(`/api/courses/${id}/docs/${idToCheck}`);
          }).catch(() => {});
        }
        update(p.key, { state: 'error', error: e.message });
      }
    }
    const failed = get().pending.filter(p => p.state === 'error');
    set({ uploading:false, pending:failed, result:failed.length ? 'error' : 'uploaded',
      notice:uploaded + (uploaded === 1 ? ' file uploaded.' : ' files uploaded.') + (failed.length ? ' ' + failed.length + ' failed.' : '') });
    refresh();
    if (thenAnalyse && !failed.length) await analyse();
  }

  async function analyse(existing?: string, selected?: string[], providerOnce?: string) {
    if (materialBusy(get())) return;
    set({job:{id:existing || '',events:[],t0:Date.now()},result:undefined,error:undefined,notice:''});
    try {
      const jobId = existing || (await api.post('/api/courses/' + id + '/analyze',{ selected, providerOnce })).jobId;
      set({job:{...get().job!,id:jobId}});
      await followJob(jobId, e => {
        const job = get().job;
        if (job) set({job:{...job,events:updateJob(job.events,e)}});
      });
      set({job:undefined,result:'analysed',notice:'Analysis complete.'});
    } catch (error) { set({job:undefined,result:'error',error:error as Error}); }
    refresh();
  }
  return {get,set,scan,processAll,analyse,update,setPending};
}

export async function resumeAnalyses() {
  const jobs = await api.get<{courseId:string; name:string; jobId:string}[]>('/api/active-analyses');
  for (const job of jobs) {
    const tasks = courseTasks(job.courseId);
    tasks.set({name:job.name});
    void tasks.analyse(job.jobId);
  }
}
