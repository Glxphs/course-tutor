import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, BookmarkPlus, Trash2, ChevronRight, X, Search } from 'lucide-react';
import { practicePool, type BankItem } from '../lib/practicePool.js';
import { api, followJob, JobEvent, updateJob } from '../lib/api';
import { CourseBundle } from '../lib/types';
import { ErrorBox, JobStatus } from '../components/Common';

type Paper = { docId: string; title: string; durationMinutes: number | null; totalMarks: number; questionCount: number };
type Recent = { id: string; title: string; created: number; status: string; count: number };
type Pending = {id:string; created:number; count:number; ready:number; stale:boolean};
export type Options = {
  chapterIds: string[]; topics: string[]; excluded: string[]; paper: string; exam: boolean;
  source: string; strategy: string; count: number; minutes: number; marks: number; level: number;
  targetMinutes?: number; batch?: boolean;
  hide: boolean; hints: boolean; deferred: boolean; unseen: boolean;
};
type Preset = { id: string; name: string; settings: Options };
const strategies = { balanced: 'Balanced by chapter', random: 'Random', weak: 'Weakest topics', adaptive: 'Adaptive difficulty', weighted: 'Past-paper weighting', unseen: 'Unseen questions', combined: 'Multiple concepts' };
const toggle = (list: string[], id: string) => list.includes(id) ? list.filter(k => k !== id) : [...list, id];

export function PracticeBuilder({ bundle, papers, visible, requested, chapter }: { bundle: CourseBundle; papers: Paper[]; visible: boolean; requested: string[]; chapter: string | null }) {
  const { course, topics } = bundle;
  const chapters = topics!.chapters;
  const all = chapters.map(c => c.id);
  const byTopic = new Map(chapters.flatMap(c => c.subtopics.map(t => [t.id, { ...t, chapter: c.id }] as const)));
  const targeted = requested.length > 0;
  const valid = requested.every(id => byTopic.has(id) && (!chapter || byTopic.get(id)?.chapter === chapter));
  const initial = valid ? [...new Set(requested)] : [];
  const scopeFor = (ids: string[]) => all.filter(ch => ids.some(id => byTopic.get(id)?.chapter === ch));
  const base = `/api/courses/${course.id}/sessions`;
  const nav = useNavigate();
  const [recent, setRecent] = useState<Recent[]>([]);
  const [pending,setPending]=useState<Pending[]>([]);
  const [provider,setProvider]=useState('');
  const [presets, setPresets] = useState<Preset[]>([]);
  const [settings, set] = useState<Options>({ chapterIds: targeted ? scopeFor(initial) : all, topics: initial, excluded: [], paper: '', exam: false, source: targeted || Object.values(bundle.bankStats).some(Boolean) ? 'bank' : 'ai', strategy: 'balanced', count: 5, minutes: 0, marks: 0, level: 0, hide: false, hints: true, deferred: false, unseen: false });
  const update = (patch: Partial<Options>) => set(old => ({ ...old, ...patch }));
  const [scope, setScope] = useState(targeted ? 'topics' : 'course');
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState(!initial.length);
  const [stale, setStale] = useState(!valid);
  const [bank, setBank] = useState<BankItem[]>();
  const [bankError, setBankError] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!visible) return;
    let current = true;
    setBankError(false);
    api.get<BankItem[]>(`/api/courses/${course.id}/bank?view=practice`)
      .then(data => { if (current) setBank(data); })
      .catch(() => { if (current) setBankError(true); });
    return () => { current = false; };
  }, [course.id, visible, retry]);
  const [unit,setUnit]=useState<'count'|'marks'|'targetMinutes'>('count');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [events, setEvents] = useState<JobEvent[]>([]);
  const live = useRef(false);
  const shown = useRef(visible);
  shown.current = visible;
  const paper = papers.find(p => p.docId === settings.paper);
  const s = settings;
  const load = async () => {
    const data = await api.get(base);
    if (!live.current) return;
    setRecent(data.sessions); setPresets(data.presets);
    setPending(data.pending || []);
    if (data.jobs.length) void follow(data.jobs[0], false);
  };
  useEffect(() => { live.current = true; load().catch(setError); return () => { live.current = false; }; }, [base]);
  const follow = async (job: string, open: boolean) => {
    setBusy(true);
    try {
      const result = await followJob<{ id: string }>(job, e => setEvents(prev => updateJob(prev, e)));
      if (!live.current) return;
      if (open && shown.current) nav(`/c/${course.id}/session/${result.id}`);
      else await load();
    } catch (e: any) {
      setError(e);
      if (live.current) await api.get(base).then(data=>setPending(data.pending||[])).catch(()=>{});
    } finally { setBusy(false); }
  };
  const start = async (resume?:string) => {
    setError(null); setEvents([]); setBusy(true);
    try {
      const {jobId}=await api.post(base,resume?{resume,providerOnce:provider||undefined}:s);
      setProvider(''); await follow(jobId,true);
    }
    catch (e: any) { setError(e); setBusy(false); }
  };
  const save = async () => {
    const name = prompt('Preset name')?.trim();
    if (!name) return;
    try { setPresets(await api.post(`${base}/presets`, { name, settings: s })); }
    catch (e: any) { setError(e); }
  };
  const range = (first: string, last: string) => {
    const a = all.indexOf(first), b = all.indexOf(last);
    update({ chapterIds: all.slice(Math.min(a,b), Math.max(a,b) + 1) });
  };
  const selectTopics = (topics: string[]) => {
    setStale(false);
    if (!topics.length) setEditing(true);
    update({ topics, chapterIds: scopeFor(topics) });
  };
  const restore = (preset: Options) => {
    if (preset.topics.some(t => !byTopic.has(t) || !preset.chapterIds.includes(byTopic.get(t)!.chapter)) ||
      preset.chapterIds.some(id => !all.includes(id)) || preset.excluded.some(id => !course.docs.some(d => d.id === id)) ||
      (preset.paper && !papers.some(p => p.docId === preset.paper))) {
      setError(new Error('This preset references removed topics or files. Your current selection is unchanged.'));
      return;
    }
    setError(null); setStale(false); setSearch(''); setEditing(false);
    set(preset.topics.length ? { ...preset, chapterIds: scopeFor(preset.topics) } : preset);
    setUnit(preset.targetMinutes ? 'targetMinutes' : preset.marks ? 'marks' : 'count');
    setScope(preset.paper ? 'paper' : preset.topics.length ? 'topics' : preset.chapterIds.length === all.length ? 'course' : 'range');
  };
  const selected = scope !== 'topics' || s.topics.length > 0;
  const available = bank && selected ? practicePool(bank, s, q => !!q.progress?.attempts).length : undefined;
  const needsPair = !paper && s.strategy === 'combined' && s.source !== 'bank' && !chapters.some(ch =>
    s.chapterIds.includes(ch.id) && ch.subtopics.filter(t => !s.topics.length || s.topics.includes(t.id)).length >= 2);
  const usable = selected && !needsPair && (s.source !== 'bank' || (available ?? 0) > 0) && (scope === 'paper' ? !!paper : !!s[unit]);
  const query = search.trim().toLowerCase();
  const matches = chapters.map(ch => ({...ch, subtopics: ch.subtopics.filter(t => `${ch.title} ${t.title}`.toLowerCase().includes(query))})).filter(ch => ch.subtopics.length);
  const sources = course.docs.filter(d => ['paper','exercises'].includes(d.kind));
  return <div className='practice-builder'>
    {!busy && pending.length>0 && <div>
      {pending.some(p=>!p.stale) && <label>Resume with <select value={provider} onChange={e=>setProvider(e.target.value)}>
        <option value=''>Configured provider</option><option value='codex'>Codex</option><option value='claude'>Claude Code</option><option value='antigravity'>Antigravity</option>
        <option value='api'>Direct API</option>
      </select></label>}
      {pending.map(p=><div className='row resume-practice' key={p.id}>
        <span>{p.ready} of {p.count} prepared · {new Date(p.created).toLocaleString()}</span>
        {p.stale?<span className='warn'>Materials changed</span>:<button className='btn' onClick={()=>start(p.id)}>Resume generation <ArrowRight size={16}/></button>}
        <button className='iconbtn' aria-label='Discard incomplete set' title='Discard incomplete set' onClick={async()=>{
          if(!confirm('Discard this incomplete set?')) return;
          try {await api.post(`${base}/${p.id}/discard`);await load();} catch(e:any){setError(e);}
        }}><Trash2 size={16}/></button>
      </div>)}
    </div>}
    {recent.filter(r => r.status !== 'finished').slice(0,1).map(r => <Link key={r.id} className='row resume-practice' to={`/c/${course.id}/session/${r.id}`}>
      <strong>{r.status === 'marking' ? 'View marking' : 'Resume'}: {r.title}</strong><span className='muted small'>{r.count} questions</span><ChevronRight size={16} />
    </Link>)}
    {!!presets.length && <div className='row preset-row'><strong>Saved sets</strong>{presets.map(p => <div key={p.id} className='row'>
      <button className='linkbtn' onClick={() => restore(p.settings)}>{p.name}</button>
      <button className='iconbtn' title={`Remove ${p.name}`} onClick={() => api.del(`${base}/presets/${p.id}`).then(setPresets).catch(setError)}><Trash2 size={14} /></button>
    </div>)}</div>}
    <form onSubmit={e => { e.preventDefault(); if (usable && !busy) void start(); }}>
      <div className='form-row'>
        <label>Coverage<select value={scope} onChange={e => {
          const mode = e.target.value;
          setScope(mode); setStale(false); setEditing(true); setSearch('');
          update({ chapterIds: all, topics: [], paper: mode === 'paper' ? papers[0].docId : '',
            ...(mode === 'paper' ? { minutes: papers[0].durationMinutes || 0, exam: true } : scope === 'paper' ? {minutes: 0, exam: false} : {}) });
        }}>
          <option value='course'>Entire course</option><option value='range'>Chapter range</option><option value='topics'>Selected topics</option>
          {!!papers.length && <option value='paper'>Match a past paper</option>}
        </select></label>
        <label>Question source<select value={s.source} onChange={e => update({ source: e.target.value })}>
          <option value='bank'>{paper ? 'Original paper' : 'Uploaded questions'}</option><option value='ai'>{paper ? 'AI variants' : 'AI-generated'}</option><option value='mixed'>Mixed</option>
        </select></label>
      </div>
      {scope === 'range' && <div className='form-row'>
        <label>From<select value={s.chapterIds[0]} onChange={e => range(e.target.value, s.chapterIds.at(-1)!)}>{chapters.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}</select></label>
        <label>Through<select value={s.chapterIds.at(-1)} onChange={e => range(s.chapterIds[0], e.target.value)}>{chapters.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}</select></label>
      </div>}
      {scope === 'topics' && <div className='practice-topics'>
        {stale && <p role='alert'>This topic selection is no longer available. Choose topics from the current course.</p>}
        <div className='row'><strong>{s.topics.length ? `${s.topics.length} ${s.topics.length === 1 ? 'topic' : 'topics'} selected` : 'Choose topics'}</strong><span className='spacer' />
          {selected && <button className='linkbtn' type='button' aria-expanded={editing} onClick={() => setEditing(!editing)}>{editing ? 'Done' : 'Edit topics'}</button>}
          {s.topics.length > 1 && <button className='linkbtn' type='button' onClick={() => { selectTopics([]); setSearch(''); }}>Clear all</button>}
        </div>
        {selected && <div className='row selected-topics'>{s.topics.map(id => <button type='button' key={id} aria-label={`Remove ${byTopic.get(id)?.title}`} onClick={() => selectTopics(toggle(s.topics,id))}>{byTopic.get(id)?.title}<X size={15} /></button>)}</div>}
        {editing && <>
          <label className='topic-search'><Search size={16} /><input type='search' aria-label='Find a topic' placeholder='Find a chapter or topic' value={search} onChange={e => setSearch(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') e.preventDefault(); }} /></label>
          <div className='topic-picker'>{matches.map(ch => <details key={`${ch.id}:${!!query}`} open={!!query || chapters.length === 1 || ch.subtopics.some(t => s.topics.includes(t.id))}>
            <summary>{ch.title} <span className='muted small'>{ch.subtopics.filter(t => s.topics.includes(t.id)).length || ''}</span></summary>
            {ch.subtopics.map(t => <label key={t.id}><input type='checkbox' checked={s.topics.includes(t.id)} onChange={() => selectTopics(toggle(s.topics, t.id))} />{t.title}</label>)}
          </details>)}{!matches.length && <p className='small muted'>No topics found.</p>}</div>
        </>}
      </div>}
      {scope === 'paper' ? <div className='form-row'><label>Paper structure<select value={s.paper} onChange={e => update({ paper: e.target.value, minutes: papers.find(p => p.docId === e.target.value)?.durationMinutes || 0 })}>
        {papers.map(p => <option key={p.docId} value={p.docId}>{p.title} ({p.questionCount} questions, {p.totalMarks} marks)</option>)}
      </select></label></div> : <div className='form-row'>
        <label>Selection<select value={s.strategy} onChange={e => update({ strategy: e.target.value })}>
          {Object.entries(strategies).map(([k,v]) => <option value={k} key={k}>{v}</option>)}
        </select></label>
        <label>Length<div className='set-length'><input type='number' aria-label='Set length' min={1} max={unit==='targetMinutes' ? 600 : unit==='marks' ? 500 : 50} required value={s[unit] || ''} onChange={e => update({[unit]:+e.target.value})} />
          <select aria-label='Length unit' value={unit} onChange={e => {
            const next=e.target.value as typeof unit;
            setUnit(next); update({count:s.count || 5,marks:next==='marks'?20:0,targetMinutes:next==='targetMinutes'?30:0});
          }}><option value='count'>questions</option><option value='marks'>target marks</option><option value='targetMinutes'>target minutes</option></select>
        </div></label>
      </div>}
      {!paper && unit==='targetMinutes' && <p className='muted small'>{papers.some(p=>p.durationMinutes && p.totalMarks && !s.excluded.includes(p.docId)) ? 'Estimated from past-paper timing' : 'Estimated at 1.5 minutes per mark'} · Up to 50 questions</p>}
      <div className='row practice-flags'>
        <label className='row'><input type='checkbox' checked={s.exam} disabled={!!paper} onChange={e => update({ exam: e.target.checked })} />Exam conditions</label>
        <label className='row'><input type='checkbox' checked={!!s.minutes} onChange={e => update({ minutes: e.target.checked ? 30 : 0 })} />Timer</label>
        {!!s.minutes && <label className='row'><input type='number' aria-label='Minutes' min={1} max={600} value={s.minutes} onChange={e => update({ minutes: +e.target.value })} />min</label>}
      </div>
      {s.exam && <p className='muted small'>No hints or tutor. Feedback after submission.</p>}
      <details className='practice-more'><summary>More options</summary>
        {!paper && s.source!=='bank' && <label className='row'><input type='checkbox' checked={!!s.batch} onChange={e=>update({batch:e.target.checked})}/>Generate matching AI questions in pairs (experimental)</label>}
        <div className='form-row'>
          {!paper && <label>Difficulty<select value={s.level} onChange={e => update({ level: +e.target.value })}><option value={0}>Any level</option>{[1,2,3,4,5].map(n => <option key={n} value={n}>Level {n}</option>)}</select></label>}
          <label>Feedback<select disabled={s.exam} value={s.exam || s.deferred ? 'end' : 'each'} onChange={e => update({ deferred: e.target.value === 'end' })}><option value='each'>After each question</option><option value='end'>At the end</option></select></label>
        </div>
        <div className='row practice-flags'>
          <label className='row'><input type='checkbox' disabled={s.exam} checked={!s.exam && s.hints} onChange={e => update({ hints: e.target.checked })} />Allow hints</label>
          <label className='row'><input type='checkbox' disabled={s.exam} checked={s.exam || s.hide} onChange={e => update({ hide: e.target.checked })} />Hide topic labels</label>
          {!paper && s.source !== 'ai' && <label className='row'><input type='checkbox' disabled={s.strategy === 'unseen'} checked={s.strategy === 'unseen' || s.unseen} onChange={e => update({ unseen: e.target.checked })} />Exclude attempted questions</label>}
        </div>
        {!paper && s.source !== 'ai' && !!sources.length && <details><summary>Exclude uploaded sets</summary>{sources.map(d => <label className='row' key={d.id}><input type='checkbox' checked={s.excluded.includes(d.id)} onChange={() => update({ excluded: toggle(s.excluded, d.id) })} />{d.name}</label>)}</details>}
      </details>
      {selected && <div className='practice-availability small' role='status'>
        {needsPair ? 'Choose two topics in the same chapter for multi-concept generation.' : s.source === 'ai' ? 'Starting this set uses AI generation.' : bankError ? <>Could not check questions. <button type='button' className='linkbtn' onClick={() => setRetry(n => n + 1)}>Retry</button></> : available === undefined ? 'Checking uploaded questions…' : <>
          {available ? `${available} matching uploaded ${available === 1 ? 'question' : 'questions'}` : 'No matching uploaded questions.'}
          {s.source === 'mixed' ? ' This set also uses AI generation.' : !available && !paper ? <> <button type='button' className='linkbtn' onClick={() => update({source:'ai'})}>Switch to AI-generated</button></> :
            !paper && unit === 'count' && available > 0 && available < s.count && ` · This set will contain ${available} of ${s.count} requested.`}
        </>}
      </div>}
      <div className='row'>
        <button className='btn primary' disabled={!usable || busy} type='submit'>{busy ? 'Preparing…' : s.exam ? 'Start exam' : 'Start practice'} <ArrowRight size={16} /></button>
        <button className='btn ghost' type='button' disabled={!usable} onClick={save}><BookmarkPlus size={16} />Save preset</button>
      </div>
      {busy && <JobStatus events={events} courseId={course.id} label='Preparing your set…' />}
      <ErrorBox error={error} />
    </form>
    {!!recent.length && <details className='practice-history'><summary>Session history ({recent.length})</summary>
      {recent.map(r => <Link key={r.id} className='paper-row' to={`/c/${course.id}/session/${r.id}`}><span className='paper-main'>{r.title} · {r.count} questions</span><span className='muted small'>{new Date(r.created).toLocaleDateString()} · {r.status}</span><ChevronRight size={16} /></Link>)}
    </details>}
  </div>;
}
