import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Flag, Pause, Play, ListChecks, Clock, Send } from 'lucide-react';
import { api, enc, followJob, JobEvent, updateJob } from '../lib/api';
import { activeDoc, answerParts, reviewAnswer, sheetTemplate, type AnswerReview } from '../lib/answers';
import { usesSplitDraft } from '../lib/answers';
import { readDraft } from '../lib/drafts';
import { exportPNGs, loadTemplate } from '../lib/ink';
import { ErrorBox, JobStatus, ProgressBar } from '../components/Common';
import { WorkArea, PublicItem } from '../components/WorkArea';
import type { Options } from './PracticeBuilder';

type Question = { ref: string; marks: number | null; awarded?: number; flagged: boolean; seconds: number };
type ReviewFilter = 'all' | 'unfinished' | 'missed' | 'blank' | 'flagged';
type Marking = {total:number; complete:number; next:number|null};
type Session = { title: string; questions: Question[]; index: number; settings: Options; status: 'active' | 'marking' | 'paused' | 'finished'; jobId?: string; estimate?:number; marking?:Marking };
const clock = (n: number) => `${n < 0 ? '+' : ''}${Math.floor(Math.abs(n) / 60)}:${String(Math.abs(n) % 60).padStart(2,'0')}`;

export function SessionRunner() {
  const { id, sid } = useParams() as { id: string; sid: string };
  return <PracticeSession key={`${id}:${sid}`} id={id} sid={sid} />;
}

function PracticeSession({id,sid}: {id:string;sid:string}) {
  const route = useLocation();
  const navigate = useNavigate();
  const openedTask = useRef<string | undefined>(undefined);
  const question = new URLSearchParams(route.search).get('question');
  const requested = question && /^[1-9]\d*$/.test(question) ? Number(question)-1 : -1;
  const initialQuestion = useRef(requested);
  const base = `/api/courses/${id}/sessions/${sid}`;
  const itemUrl = (ref: string) => `/api/courses/${id}/items/${enc(ref)}`;
  const [session, setSession] = useState<Session>();
  const [i, select] = useState(0);
  const [review, setReview] = useState(false);
  const [filter,setFilter]=useState<ReviewFilter>('all');
  const [answered, setAnswered] = useState<AnswerReview[]>([]);
  const [waiting, setWaiting] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState<Error | null>(null);
  const [events, setEvents] = useState<JobEvent[]>([]);
  const [provider,setProvider]=useState('');
  const flush = useRef<(() => Promise<void>) | null>(null);
  const times = useRef<number[]>([]);
  const [elapsed, setElapsed] = useState(0);
  const active = session?.status === 'active';
  const finished = session?.status === 'finished';
  const load = async (initial = false) => {
    const s = await api.get<Session>(base);
    const target = initial && s.questions[initialQuestion.current] ? initialQuestion.current : -1;
    const direct = target >= 0 && (s.status === 'active' || s.status === 'finished');
    if (direct && s.status === 'active' && target !== s.index) {
      await api.patch(base, {index:target});
    }
    times.current = s.questions.map(q => q.seconds);
    setElapsed(times.current.reduce((a,b) => a + b, 0));
    setSession(s); select(direct ? target : s.index); setReview(s.status === 'finished' && !direct); setFilter('all');
    return s;
  };
  const follow = async (jobId: string) => {
    setBusy('Marking your set…'); setEvents([]);
    try {
      await followJob(jobId, e => {
        const {marking}=e as JobEvent & {marking?:Marking};
        if (marking) setSession(current=>current && {...current,marking});
        setEvents(x => updateJob(x, e));
      });
    } finally { setBusy(''); await load(); }
  };
  useEffect(() => { load(true).then(s => { if (s.jobId) return follow(s.jobId); }).catch(setError); }, [base]);
  useEffect(() => {
    if (!active || review || busy || waiting) return;
    const save = () => { void api.patch(base, { index: i, seconds: times.current[i] }).catch(setError); };
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      times.current[i]++;
      setElapsed(t => t + 1);
      if (times.current[i] % 10 === 0) save();
    }, 1000);
    window.addEventListener('pagehide', save);
    return () => { window.clearInterval(timer); window.removeEventListener('pagehide', save); };
  }, [i, active, review, busy, waiting, base]);
  // Reuse the normal question transition so a task link flushes the visible draft.
  useEffect(()=>{
    if (!session || busy || waiting || (!active && !finished) || openedTask.current === route.key) return;
    openedTask.current = route.key;
    if (!Number.isInteger(requested) || !session.questions[requested]) return;
    if (review || requested !== i) void jump(requested,true);
  },[route.key,requested,session,busy,waiting,active,finished,review,i]);
  const back = <Link to={`/c/${id}/practice`}>Practice</Link>;
  if (!session) return <div className='page'>{back}{!error && <div className='skeleton' style={{height:140}} />}<ErrorBox error={error} /></div>;
  const { questions: qs, settings: s } = session;
  const q = qs[i];
  const locked = !!busy || waiting;
  const transition = async (action: () => Promise<void>) => {
    if (locked) return;
    setError(null); setBusy('Saving…');
    try {
      await flush.current?.();
      if (active) await api.patch(base, { index: i, seconds: times.current[i] });
      await action();
    } catch (e: any) { setError(e); } finally { setBusy(''); }
  };
  const jump = (index: number, fromTask = false) => transition(async () => {
    if (active) await api.patch(base, { index });
    if (!fromTask && question !== null) navigate({ search:`?question=${index+1}` },{replace:true});
    select(index); setReview(false);
  });
  const pause = () => transition(async () => {
    const status = active ? 'paused' : 'active';
    await api.patch(base, { index: i, status });
    setSession({ ...session, status });
  });
  const flag = () => transition(async () => {
    await api.patch(base, { index: i, flagged: !q.flagged });
    setSession({ ...session, questions: qs.map((x,k) => k === i ? { ...x, flagged: !x.flagged } : x) });
  });
  const overview = () => transition(async () => {
    if (active) {
      const list: AnswerReview[] = [];
      for (let offset=0;offset<qs.length;offset+=4) {
        const batch = await Promise.all(qs.slice(offset,offset+4).map(async x=>{
          if (x.awarded != null) return {started:true,missing:[]};
          const path = itemUrl(x.ref);
          const draft = await readDraft(path);
          if (!draft?.answers || draft.answers.mode==='sheet') return reviewAnswer(draft,[]);
          const item = await api.get<PublicItem>(path);
          return reviewAnswer(draft,answerParts(item.promptMd,item.answerTemplateSvg,usesSplitDraft(draft.answers)));
        }));
        list.push(...batch);
      }
      setAnswered(list);
    }
    if (question !== null) navigate({ search:'' },{replace:true});
    setReview(true);
  });
  const finish = () => transition(async () => {
    const indices: number[] = [];
    if (active) for (const [index, x] of qs.entries()) {
      if (!answered[index]?.started || x.awarded != null) continue;
      setBusy(`Preparing answer ${index + 1} of ${qs.length}…`);
      const path = itemUrl(x.ref);
      const draft = await readDraft(path);
      if (!draft) throw new Error('Could not load a saved answer. Check the question and try again.');
      const strokes = activeDoc(draft);
      const item = await api.get<PublicItem>(path);
      const labels = answerParts(item.promptMd, item.answerTemplateSvg).map(p => p.label);
      const template = !draft.answers || draft.answers.mode === 'sheet' ? await loadTemplate(item.answerTemplateSvg || sheetTemplate(item.promptMd)) : undefined;
      const images = exportPNGs(strokes, 1.25, 1400, template);
      await api.put(`${base}/answers/${index}`, { images, strokes, labels });
      indices.push(index);
    }
    const { jobId } = await api.post(`${base}/finish`, active ? {indices} : {providerOnce:provider||undefined});
    setProvider('');
    setSession({ ...session, status: 'marking', marking:session.marking || {total:indices.length,complete:0,next:null} });
    await follow(jobId);
  });
  const countdown = !!s.minutes && !finished;
  const remaining = countdown ? s.minutes * 60 - elapsed : elapsed;
  const timer = <span className={`timer ${remaining < 0 ? 'over' : ''}`} title={countdown ? 'Time remaining' : 'Active time'}><Clock size={15} /> {clock(remaining)}{finished && ' spent'}</span>;
  if (session.status === 'paused' || session.status === 'marking') return <div className='page narrow'>
    {back}<h1>{session.title}</h1>
    {session.status === 'paused' ? <div className='row'>{timer}<button className='btn primary' onClick={pause} disabled={locked}><Play size={16} />Resume</button></div>
      : <section className='marking-progress' aria-label='Marking progress'>
        {!!session.marking?.total && <>
          <div className='row' role='status'><strong>{session.marking.complete} of {session.marking.total} answers marked</strong>
            <span className='spacer'/>
            {session.marking.next!=null && <span className='muted small'>{busy?'Marking':'Next'}: Q{session.marking.next}</span>}
          </div>
          <ProgressBar label='Answers marked' value={100*session.marking.complete/session.marking.total}/>
        </>}
        {busy ? <JobStatus events={events} courseId={id} label={busy} /> : <div className='marking-resume'>
          {session.marking && session.marking.complete < session.marking.total && <label>Provider for remaining answers
            <select value={provider} onChange={e=>setProvider(e.target.value)}>
              <option value=''>Configured provider</option><option value='codex'>Codex</option><option value='claude'>Claude Code</option><option value='antigravity'>Antigravity</option>
              <option value='api'>Direct API</option>
            </select>
          </label>}
          <button className='btn primary' onClick={finish} disabled={locked}><Play size={16}/>Resume marking</button>
        </div>}
      </section>}
    <ErrorBox error={error} />
  </div>;
  if (review) {
    const rows=qs.map((question,index)=>({question,index,
      blank:finished ? question.awarded==null : !answered[index]?.started,
      unfinished:!answered[index]?.started || !!answered[index]?.missing.length,
      missed:question.awarded!=null && question.marks!=null && question.awarded<question.marks,
    }));
    const blank = rows.filter(row=>row.blank).length;
    const partial = answered.filter(v => v.started && v.missing.length).length;
    const marks = qs.reduce((n,x) => n + (x.marks || 0),0);
    const awarded = qs.reduce((n,x) => n + (x.awarded || 0),0);
    const known=marks>0 && qs.every(x=>x.marks!=null);
    const flagged=qs.filter(x=>x.flagged).length;
    const filters: {id:ReviewFilter;label:string;items:typeof rows}[]=[
      {id:'all',label:'All',items:rows},
      finished ? {id:'missed',label:'Lost marks',items:rows.filter(r=>r.missed)}
        : {id:'unfinished',label:'Unfinished',items:rows.filter(r=>r.unfinished)},
      {id:'blank',label:'Unanswered',items:rows.filter(r=>r.blank)},
      {id:'flagged',label:'Flagged',items:rows.filter(r=>r.question.flagged)},
    ];
    const visible=filters.find(f=>f.id===filter)?.items??rows;
    return <div className='page narrow session-summary'>
      {back}<h1>{finished ? 'Results' : 'Review answers'}</h1>
      <div className='row'><strong>{session.title}</strong><span className='spacer' />{timer}</div>
      <div className='set-overview'>
        {finished && <div className='row set-score'>
          <strong>{awarded} / {marks} {known?'marks':'known marks'}</strong>
          {known && <><span className='spacer'/><strong>{Math.round(100*awarded/marks)}%</strong></>}
        </div>}
        {finished ? known && <ProgressBar value={100*awarded/marks} label='Marks earned'/> :
          <ProgressBar value={100*(qs.length-blank-partial)/qs.length} label='Questions completed'/>}
        <div className='small muted'>{finished ? `${qs.length-blank} marked · ${blank} unanswered` : `${blank} unanswered · ${partial} incomplete`} · {flagged} flagged</div>
      </div>
      {session.estimate && <p className='muted small'>Estimated {session.estimate} min · Target {s.targetMinutes} min</p>}
      {active && <div className='row'>
        <button className='btn' disabled={locked} onClick={() => jump(i)}>Back to questions</button>
        <button className='btn primary' disabled={locked} onClick={()=>{
          if ((!blank && !partial) || confirm(`${blank} unanswered, ${partial} incomplete. Submit the set now?`)) void finish();
        }}><Send size={16} />{busy || 'Submit set'}</button>
      </div>}
      <ErrorBox error={error} />
      <div className='review-filters' role='group' aria-label='Filter questions'>{filters.map(f=><button key={f.id} type='button' disabled={locked} aria-pressed={filter===f.id} onClick={()=>setFilter(f.id)}>
        {f.label} <span>{f.items.length}</span>
      </button>)}</div>
      {!visible.length && <div className='review-empty' role='status'>No questions match this filter. <button type='button' className='linkbtn' onClick={()=>setFilter('all')}>Show all</button></div>}
      <div className='paper-list'>{visible.map(({question:x,index:k,missed}) => <button key={x.ref} className='paper-row' disabled={locked} onClick={() => jump(k)}>
        <strong>Q{k + 1}</strong>{x.flagged && <Flag size={16} aria-label='Flagged' />}<span className='paper-main'>{x.awarded != null ? <span className={missed?'warn':'full-marks'}>{x.awarded} / {x.marks ?? '?'}{missed && x.marks!=null && <span className='small muted'> · {+(x.marks-x.awarded).toFixed(3)} lost</span>}</span> : finished || !answered[k]?.started ? 'Unanswered' : answered[k].sheet ? 'Sheet started' : answered[k].missing.length ? <span className='warn'>Incomplete: {answered[k].missing.join(', ')}</span> : 'Answered'}</span>
        <span className='muted small'>{clock(times.current[k])}</span><ChevronRight size={16} />
      </button>)}</div>
    </div>;
  }
  return <>
    <div className='session-bar row'>
      {back}{timer}
      <div className='row session-step'>
        <button className='iconbtn' title='Previous question' disabled={locked || !i} onClick={() => jump(i - 1)}><ChevronLeft size={18} /></button>
        <select aria-label='Question' value={i} disabled={locked} onChange={e => jump(+e.target.value)}>{qs.map((x,k) => <option key={x.ref} value={k}>Q{k + 1} / {qs.length}{x.flagged ? ' *' : ''}</option>)}</select>
        <button className='iconbtn' title='Next question' disabled={locked || i === qs.length - 1} onClick={() => jump(i + 1)}><ChevronRight size={18} /></button>
      </div>
      {active && <button className='iconbtn' disabled={locked} title='Flag question' aria-pressed={q.flagged} onClick={flag}><Flag size={18} fill={q.flagged ? 'currentColor' : 'none'} /></button>}
      <span className='spacer' />
      {active && <button className='iconbtn' disabled={locked} title='Pause' onClick={pause}><Pause size={18} /></button>}
      <button className='btn primary' disabled={locked} onClick={overview}><ListChecks size={16} />{finished ? 'Results' : 'Review'}</button>
    </div>
    <ErrorBox error={error} />
    <WorkArea key={q.ref} courseId={id} itemRef={q.ref} questionNumber={i+1} flushRef={flush} onWaiting={setWaiting} exam={s.exam}
      allowHints={active && s.hints} showChat={active && s.hints} deferred={s.deferred || finished} marking={finished || !!busy}
      onGraded={g => setSession(prev => prev && ({ ...prev, questions: prev.questions.map((x,k) => k === i ? { ...x, awarded: g.marksAwarded, marks: g.maxMarks } : x) }))} />
  </>;
}
