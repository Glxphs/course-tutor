import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { Bookmark, ChevronLeft, ChevronRight, ExternalLink, Pencil, Printer, RefreshCw, Save, Search, Sparkles, Trash2, X } from 'lucide-react';
import { api, enc, JobEvent, startAndFollow, updateJob } from '../lib/api';
import { ErrorBox, JobStatus, MathMarkdown } from './Common';

type Source = { docId: string; page: number };
type Page = Source & { name: string; text: string; image: boolean; matches: number };
type Note = { id: string; kind: string; body: string; updated: string; version: number; source?: Source };
type Variant = { markdown: string; steps: { prediction: string; reveal: string }[] };
type Study = { notes: Note[]; sources: Page[]; variants: Record<string,Variant> };
type Hit = { course: string; courseId: string; sid: string; label: string; excerpt: string; noteId?: string };
const formats = ['Revision','Formulas','Definitions','Algorithms','Mistakes','Syntax','Final day'];
const modes = ['Standard','Quick revision','In depth','From scratch','Exam focused'];

export function useStudyTools(course: string, sid: string, open: () => void) {
  const base = `/api/courses/${course}/study`;
  const [data,setData] = useState<Study>({ notes:[], sources:[], variants:{} });
  const [panel,setPanel] = useState<''|'Sources'|'Notes'>('');
  const [page,setPage] = useState(0);
  const [busy,setBusy] = useState('');
  const [events,setEvents] = useState<JobEvent[]>([]);
  const [error,setError] = useState<Error | null>(null);
  const [focus,setFocus] = useState('');
  const [loaded,setLoaded] = useState(false);
  const show = (tab: 'Sources'|'Notes') => { setPanel(tab); open(); };
  const load = async (query = '') => {
    const result = await api.get<Study>(`${base}?sid=${enc(sid)}&q=${enc(query.slice(0,900))}`);
    setData(result); setPage(0); setLoaded(true);
  };
  useEffect(() => {
    if (!sid) return;
    void load().catch(setError);
    const note = new URLSearchParams(location.search).get('note');
    if (note) { setFocus(note); show('Notes'); }
  }, [base,sid]);
  const remember = (n: Note) => {
    setData(d => ({ ...d, notes:[n, ...d.notes.filter(v => v.id !== n.id)] }));
    setFocus(n.id); show('Notes');
  };
  const save = async (body: string, kind = 'Note', previous?: Note, source?: Source) => {
    setError(null);
    try {
      const n = previous ? await api.put<Note>(`${base}/notes/${previous.id}`, { body,version:previous.version })
        : await api.post<Note>(`${base}/notes`, { sid,body,kind,source });
      remember(n); return true;
    } catch (e: any) { setError(e); return false; }
  };
  const compose = async <T,>(task: string, fields: object) => {
    setBusy(task); setEvents([]); setError(null);
    try { return await startAndFollow<T>(api.post(`${base}/compose`, { sid,...fields }), e => setEvents(prev => updateJob(prev,e))); }
    catch (e: any) { setError(e); } finally { setBusy(''); }
  };
  return { course,base,sid,data,setData,focus,setFocus,page,setPage,load,panel,setPanel,show,busy,compose,remember,save,setError,loaded,
    status:<>{busy && <JobStatus events={events} courseId={course} label={busy} />}<ErrorBox error={error} /></> };
}
type Tools = ReturnType<typeof useStudyTools>;

import { PartNavigator, type useSectionChecks } from './SectionChecks';

function Example({ steps, course }: { steps: Variant['steps']; course: string }) {
  const [shown,setShown] = useState(0);
  return <section className='worked-example'><h3>Worked example</h3>
    {steps.slice(0,shown+1).map((step,i) => <div key={i}>
      <MathMarkdown text={step.prediction} courseId={course} />
      <textarea aria-label={`Prediction ${i+1}`} rows={2} placeholder='Your prediction' />
      {i < shown ? <MathMarkdown text={step.reveal} courseId={course} /> : <button className='btn' onClick={() => setShown(i+1)}>Reveal step {i+1}</button>}
    </div>)}
  </section>;
}

export function TutorialReader({ tools:t, checks,mode,setMode,check,finish }: { tools: Tools; checks:ReturnType<typeof useSectionChecks>; mode:string; setMode:(mode:string)=>void;check:(index:number)=>React.ReactNode;finish:()=>void }) {
  const [selection,setSelection] = useState('');
  const [response,setResponse] = useState('');
  const [changes,setChanges] = useState<Record<string,string>>({});
  const article = useRef<HTMLElement>(null);
  const variant = t.data.variants[mode];
  const {pieces,current:i,visit}=checks;
  const piece=pieces[i]?.body || '';
  const last=i===pieces.length-1;
  useEffect(()=>{setSelection('');setResponse('');},[i]);
  const change = async (next: string, refresh = false) => {
    if (refresh || (next !== 'Standard' && !t.data.variants[next])) {
      const v = await t.compose<Variant>('Writing tutorial…',{mode:next,refresh});
      if (!v) return;
      t.setData(d => ({ ...d,variants:{ ...d.variants,[next]:v } }));
    }
    setChanges({}); setMode(next); setSelection(''); setResponse('');
  };
  useEffect(() => {
    const capture = () => {
      const s = window.getSelection();
      if (!s?.isCollapsed && s && article.current?.contains(s.anchorNode) && article.current.contains(s.focusNode) && !s.anchorNode?.parentElement?.closest('.section-check')) {
        const value = s.toString().trim();
        if (value) { setSelection(value); setResponse(''); }
      }
    };
    document.addEventListener('selectionchange',capture);
    return () => document.removeEventListener('selectionchange',capture);
  }, []);
  const act = async (action: string) => {
    if (action === 'Show source') { t.show('Sources'); await t.load(selection).catch(t.setError); return; }
    if (action === 'Save note') { await t.save(selection); return; }
    const result = await t.compose<{markdown:string}>('Reading selection…',{ action,selection });
    if (result) setResponse(result.markdown);
  };
  return <>
    <div className='reader-actions'>
      <div className='row'>
        <select aria-label='Tutorial mode' disabled={!!t.busy || !t.loaded} value={mode} onChange={e => change(e.target.value)}>{modes.map(m => <option key={m}>{m}</option>)}</select>
        <button className='iconbtn' title='Regenerate tutorial' disabled={!!t.busy} onClick={() => change(mode,true)}><RefreshCw size={16}/></button>
        <span className='spacer' />
        <button className='iconbtn' title='Bookmark lesson' onClick={() => t.save(`${mode}: ${document.querySelector('.lesson-head h1')?.textContent || t.sid}`,'Bookmark')}><Bookmark size={18} /></button>
      </div>
      {selection && <div className='row selection-actions'>
        {['Explain','Simplify','Give an example','Ask a question','Show source','Save note'].map(action => <button className='linkbtn' key={action} disabled={!!t.busy} onClick={() => act(action)}>{action}</button>)}
        <button className='iconbtn' title='Dismiss selection' onClick={() => { setSelection(''); setResponse(''); window.getSelection()?.removeAllRanges(); }}><X size={16}/></button>
      </div>}
      {response && <div className='selection-response'><MathMarkdown text={response} courseId={t.course} /><button className='linkbtn' onClick={() => t.save(response,'Explanation')}>Save explanation</button></div>}
      {!t.panel && t.status}
    </div>
    <PartNavigator checks={checks} overview={finish}/>
    <article className='tutorial' ref={article}>
      <section className='reader-section' key={`${mode}:${i}`} tabIndex={-1} id={`concept-${i}`} aria-label={`Part ${i+1} of ${pieces.length}`}>
        <button className='iconbtn' title={`Rewrite section ${i+1}`} disabled={!!t.busy} onClick={async () => {
          const replacement = await t.compose<{markdown:string}>('Rewriting section…',{mode,section:changes[i] || piece});
          if (replacement) setChanges(prev => ({ ...prev,[i]:replacement.markdown }));
        }}><RefreshCw size={14}/></button>
        <MathMarkdown text={changes[i] || piece} courseId={t.course} />
        {changes[i] && <div className='row'><button className='linkbtn' onClick={() => setChanges(prev => ({ ...prev,[i]:'' }))}>Restore original</button>
          <button className='linkbtn' onClick={() => t.save(changes[i])}>Save as note</button></div>}
        {changes[i] && <p className='small muted'>The check covers the original explanation.</p>}
        {check(i)}
      </section>
      {last && !!variant?.steps?.length && <Example key={variant.markdown} steps={variant.steps} course={t.course} />}
      <nav className='part-pagination' aria-label='Lesson parts'>
        <button type='button' className='btn ghost' disabled={i===0} onClick={()=>visit(i-1)}><ChevronLeft size={17}/>Previous</button>
        <button type='button' className='btn primary' onClick={()=>last ? finish() : visit(i+1)}>{last ? 'Quiz overview' : 'Next'}<ChevronRight size={17}/></button>
      </nav>
    </article>
  </>;
}

function Sources({tools:t}:{tools:Tools}) {
  const pages = t.data.sources;
  const p = pages[t.page];
  if (!p) return <p className='muted'>{t.loaded ? 'No linked pages for this topic.' : 'Loading pages…'}</p>;
  const url = `/api/courses/${t.course}/docs/${enc(p.docId)}/pages/${p.page}.png`;
  return <>
    <div className='row source-nav'>
      <button className='iconbtn' disabled={!t.page} title='Previous source' onClick={() => t.setPage(t.page-1)}><ChevronLeft size={17}/></button>
      <select aria-label='Source page' value={t.page} onChange={e => t.setPage(+e.target.value)}>{pages.map((src,i) => <option key={i} value={i}>{src.name} · {src.page}</option>)}</select>
      <button className='iconbtn' disabled={t.page === pages.length-1} title='Next source' onClick={() => t.setPage(t.page+1)}><ChevronRight size={17}/></button>
      <button className='iconbtn' title='Bookmark page' onClick={() => t.save(`${p.name} · Page ${p.page}`,'Bookmark',undefined,{docId:p.docId,page:p.page})}><Bookmark size={17}/></button>
    </div>
    {p.image && <a href={url} target='_blank' rel='noreferrer'><img className='page-figure' src={url} alt={`${p.name}, page ${p.page}`} /><span className='row small'>Open full page <ExternalLink size={14}/></span></a>}
    {!!p.text && (p.image ? <details><summary>Extracted text</summary><pre>{p.text}</pre></details> : <pre>{p.text}</pre>)}
  </>;
}

function NoteEntry({tools:t,n}:{tools:Tools;n:Note}) {
  const [editing,edit] = useState(false);
  const [body,setBody] = useState(n.body);
  const [printing,print] = useState(false);
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (n.id === t.focus && t.panel === 'Notes' && ref.current) {
      ref.current.open = true; ref.current.scrollIntoView({block:'nearest'});
    }
  },[t.focus,t.panel,n.id]);
  useEffect(() => { if (printing) { window.print(); print(false); } },[printing]);
  const entry = <MathMarkdown text={n.body} courseId={t.course} />;
  const page = t.data.sources.findIndex(p => p.docId === n.source?.docId && p.page === n.source.page);
  return <details className='study-note' ref={ref}>
    <summary>{n.kind} · {n.body.replace(/^#+\s*/, '').split('\n')[0].slice(0,70)}</summary>
    {editing ? <><textarea rows={10} aria-label='Edit note' value={body} onChange={e => setBody(e.target.value)} />
      <div className='row'><button className='btn primary' onClick={async () => { if (await t.save(body,n.kind,n)) edit(false); }}>Save</button><button className='btn ghost' onClick={() => edit(false)}>Cancel</button></div></> : <>
      {entry}
      <div className='row'>
        {page >= 0 && <button className='linkbtn' onClick={() => {t.setPage(page);t.show('Sources');}}>Open source</button>}
        <span className='spacer' />
        <button className='iconbtn' title='Edit note' onClick={() => {setBody(n.body);edit(true);}}><Pencil size={16}/></button>
        <button className='iconbtn' title='Print or save PDF' onClick={() => print(true)}><Printer size={16}/></button>
        <button className='iconbtn' title='Delete note' onClick={async () => {
          if (!confirm('Delete this note?')) return;
          try { await api.del(`${t.base}/notes/${n.id}`); t.setData(d => ({...d,notes:d.notes.filter(v => v.id !== n.id)})); }
          catch (e:any) { t.setError(e); }
        }}><Trash2 size={16}/></button>
      </div>
      {printing && createPortal(<article className='print-study'>{entry}</article>,document.body)}
    </>}
  </details>;
}

function Notes({tools:t}:{tools:Tools}) {
  const [body,setBody] = useState('');
  const [kind,setKind] = useState(formats[0]);
  const [query,setQuery] = useState('');
  const [hits,setHits] = useState<Hit[]>();
  return <>
    <form className='row note-search' onSubmit={async e => {
      e.preventDefault();
      try { setHits(await api.get<Hit[]>(`/api/study-search?q=${enc(query)}`)); } catch (e:any) {t.setError(e);}
    }}>
      <input type='search' placeholder='Search notes and lessons across courses' aria-label='Search all courses' value={query} onChange={e => {setQuery(e.target.value);setHits(undefined);}} />
      <button className='iconbtn' title='Search' disabled={!query.trim()}><Search size={18}/></button>
    </form>
    {hits && <div className='note-results'>
      <div className='row'>{hits.length} results<span className='spacer'/><button className='iconbtn' title='Close results' onClick={() => setHits(undefined)}><X size={16}/></button></div>
      {hits.map((h,i) => <Link key={i} to={`/c/${h.courseId}/learn/${enc(h.sid)}${h.noteId ? `?note=${enc(h.noteId)}` : ''}`} onClick={() => {setHits(undefined);if(h.noteId)t.setFocus(h.noteId);}}>{h.course} · {h.label}<div className='muted small'>{h.excerpt}</div></Link>)}
    </div>}
    <textarea rows={3} aria-label='New note' placeholder='New note' value={body} onChange={e => setBody(e.target.value)} />
    <div className='row note-actions'>
      <button className='btn' disabled={!body.trim()} onClick={async () => {if(await t.save(body))setBody('');}}><Save size={15}/>Save note</button>
      <span className='spacer'/>
      <select aria-label='Revision sheet type' value={kind} onChange={e => setKind(e.target.value)}>{formats.map(f => <option key={f}>{f}</option>)}</select>
      {t.data.notes.some(n=>n.kind===kind) && <button className='iconbtn' title='Generate a fresh revision sheet' disabled={!!t.busy} onClick={async () => {
        const note = await t.compose<Note>('Writing revision sheet…',{kind,refresh:true});
        if (note) t.remember(note);
      }}><RefreshCw size={16}/></button>}
      <button className='iconbtn' title='Generate revision sheet' disabled={!!t.busy} onClick={async () => {
        const note = await t.compose<Note>('Writing revision sheet…',{kind});
        if (note) t.remember(note);
      }}><Sparkles size={19}/></button>
    </div>
    {t.data.notes.map(n => <NoteEntry key={n.id} n={n} tools={t} />)}
  </>;
}

export function StudyPanel({ tools:t }: { tools:Tools }) {
  return <section className='pane study-library' hidden={!t.panel}>
    {t.panel && t.status}
    <div hidden={t.panel !== 'Sources'}>{t.panel === 'Sources' && <Sources tools={t} />}</div>
    <div hidden={t.panel !== 'Notes'}><Notes tools={t} /></div>
  </section>;
}
