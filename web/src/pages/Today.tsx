import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowRight, CalendarDays, ChevronRight, ClipboardCheck, Save, Undo2 } from 'lucide-react';
import { api, enc, startAndFollow } from '../lib/api';
import { Empty, ErrorBox } from '../components/Common';
import { CourseSnapshot } from '../components/CourseSnapshot';
import { CourseBundle } from '../lib/types';
import { practiceLink } from '../lib/practiceLink';

type Settings = { exam: string; target: number; chapters: string[]; weekly: number[] };
type Topic = { id: string; chapterId: string; chapter: string; title: string; bank: number; papers: number; paperMarks: number;
  earned: number; max: number; seconds: number; independent: number; possible: number; samples: number };
type Task = { id: string; kind: string; minutes: number; done: boolean; detail: string };
type Day = { date: string; budget: number; tasks: Task[] };
type Plan = { settings: Settings; chapters: { id: string; title: string }[]; days: Day[]; topics: Topic[]; available: number; papers: number;
  readiness: { low: number; high: number; tested: number; samples: number } | null; resume?: { id: string; title: string } };
const weekday = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
const pretty = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined,{ weekday:'short', month:'short', day:'numeric' });
const localDate = () => {
  const date = new Date();
  return { date: new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0,10), offset: date.getTimezoneOffset() };
};
const duration = (seconds: number) => seconds ? `${Math.floor(Math.round(seconds)/60)}:${String(Math.round(seconds)%60).padStart(2,'0')}` : '-';

function Planner({ plan, save, cancel, busy }: { plan: Plan; save: (settings: Settings) => void; cancel: () => void; busy: boolean }) {
  const [s, set] = useState(plan.settings);
  const scope = plan.chapters.filter(c => !s.chapters.length || s.chapters.includes(c.id)).map(c => c.id);
  const [selected, choose] = useState(scope);
  return <form className='plan-edit' onSubmit={e => { e.preventDefault(); save({ ...s, chapters: selected.length === plan.chapters.length ? [] : selected }); }}>
    <div className='form-row'>
      <label>Exam date<input type='date' value={s.exam} onChange={e => set({ ...s, exam: e.target.value })} /></label>
      <label>Target grade (%)<input required type='number' min={1} max={100} value={s.target || ''} onChange={e => set({ ...s, target: +e.target.value })} /></label>
    </div>
    <h3>Available minutes</h3>
    <div className='plan-week'>{[1,2,3,4,5,6,0].map(i => <label key={i}>{weekday[i]}
      <input type='number' min={0} max={720} required value={Number.isNaN(s.weekly[i]) ? '' : s.weekly[i]} onChange={e => set({ ...s, weekly: s.weekly.map((v,k) => k === i ? e.target.valueAsNumber : v) })} />
    </label>)}</div>
    <div className='row'><h3>Exam scope</h3><span className='spacer' />
      <button type='button' className='linkbtn' onClick={() => choose(selected.length === plan.chapters.length ? [] : plan.chapters.map(c => c.id))}>{selected.length === plan.chapters.length ? 'Clear all' : 'Select all'}</button>
    </div>
    <div className='plan-scope'>{plan.chapters.map(c => <label key={c.id}><input type='checkbox' checked={selected.includes(c.id)} onChange={() => choose(selected.includes(c.id) ? selected.filter(id => id !== c.id) : [...selected,c.id])} />{c.title}</label>)}</div>
    <div className='row'><button className='btn primary' disabled={!selected.length || busy}><Save size={16} />Save plan</button>
      <button className='btn ghost' type='button' onClick={cancel}>Cancel</button></div>
  </form>;
}

/** Exam readiness and the topic breakdown, shown on the Progress page. */
export function ExamReadiness({ id }: { id: string }) {
  const nav = useNavigate();
  const [plan, setPlan] = useState<Plan>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const base = `/api/courses/${id}/plan`;
  useEffect(() => {
    let live = true;
    const { date, offset } = localDate();
    api.get<Plan>(`${base}?date=${date}&offset=${offset}`).then(p => { if (live) setPlan(p); }).catch(e => { if (live) setError(e); });
    return () => { live = false; };
  }, [base]);
  const diagnostic = async () => {
    setError(null); setBusy(true);
    try {
      const result = await startAndFollow<{id: string}>(api.post(`${base}/diagnostic`));
      nav(`/c/${id}/session/${result.id}`);
    } catch (e: any) { setError(e); } finally { setBusy(false); }
  };
  if (!plan) return error ? <ErrorBox error={error} /> : <div className='skeleton' style={{height:120}} />;
  return <><ErrorBox error={error} /><Insights plan={plan} id={id} diagnostic={diagnostic} busy={busy} /></>;
}

function Insights({ plan, id, diagnostic, busy }: { plan: Plan; id: string; diagnostic: () => void; busy: boolean }) {
  const r = plan.readiness;
  const [order, setOrder] = useState('paper');
  const score = (t: Topic) => t.possible ? t.independent / t.possible : -1;
  const topics = [...plan.topics].sort((a,b) => order === 'paper' ? b.paperMarks - a.paperMarks : order === 'time' ? b.seconds - a.seconds : score(a) - score(b));
  return <section className='plan-insights'>
    <div className='row'><h2>Exam readiness</h2><span className='spacer' />
      {!!plan.available && <button className='btn' disabled={busy} onClick={diagnostic}><ClipboardCheck size={17} />Start diagnostic</button>}
    </div>
    {r ? <><p><strong>{r.low === r.high ? `${r.low}%` : `${r.low} to ${r.high}%`}</strong> across {r.tested} of {plan.topics.length} practised topics · {r.samples} independent first-attempt parts</p>
      <p className='muted small'>Equal topic weights, with topics not yet practised scored at 0% and 100% for the two bounds. This is a coverage estimate, not a forecast.</p></>
      : <p className='muted'>No independent first-attempt marks yet.</p>}
    <div className='row'><strong>Topic breakdown</strong><span className='spacer' /><select aria-label='Sort topics' value={order} onChange={e => setOrder(e.target.value)}>
      <option value='paper'>Most past marks</option><option value='weak'>Not practised and weakest</option><option value='time'>Most time spent</option>
    </select></div>
    <div className='plan-table'><table><thead><tr><th>Topic</th><th>Papers</th><th>Past marks</th><th>Independent</th><th>All marks</th><th>Time</th></tr></thead>
      <tbody>{topics.map(t => <tr key={t.id}>
        <td><Link to={`/c/${id}/learn/${enc(t.id)}`}>{t.title}</Link><div className='muted small'>{t.chapter} · <Link to={practiceLink(id,[t.id],t.chapterId)} aria-label={`Practise ${t.title}`}>Practise</Link></div></td>
        <td>{plan.papers ? `${t.papers}/${plan.papers}` : '-'}</td><td>{+t.paperMarks.toFixed(1)}</td>
        <td>{t.possible ? `${t.independent}/${t.possible}` : 'Not practised'}</td><td>{t.max ? `${t.earned}/${t.max}` : '-'}</td><td>{duration(t.seconds)}</td>
      </tr>)}</tbody></table></div>
    <p className='muted small'>Shared paper marks are split between topics. Time includes submitted practice sessions with topic tags. Past papers describe previous exams only.</p>
  </section>;
}

function CoursePlan({ id }: { id: string }) {
  const [clock, setClock] = useState(localDate);
  const [plan, setPlan] = useState<Plan>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [edit, setEdit] = useState(false);
  const base = `/api/courses/${id}/plan`;
  const url = `${base}?date=${clock.date}&offset=${clock.offset}`;
  const today = plan?.days[0];
  const [budget, setBudget] = useState('');
  const apply = (p: Plan) => { setPlan(p); setBudget(String(p.days[0]?.budget ?? 0)); };
  useEffect(() => {
    const timer = window.setInterval(() => setClock(localDate()), 60000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    let live = true;
    api.get<Plan>(url).then(p => { if (live) apply(p); }).catch(e => { if (live) setError(e); });
    return () => { live = false; };
  }, [url]);
  const change = async (patch: { settings?: Settings; minutes?: number | null; topic?: string; done?: boolean }) => {
    setError(null); setBusy(true);
    if (plan && today && patch.topic && typeof patch.done === 'boolean') {
      const done = patch.done;
      const tasks = today.tasks.map(t => t.id === patch.topic ? { ...t, done } : t);
      setPlan({ ...plan, days: [{ ...today, tasks }, ...plan.days.slice(1)] });
    }
    try { apply(await api.patch<Plan>(url, patch)); setEdit(false); }
    catch (e: any) { setPlan(plan); setError(e); } finally { setBusy(false); }
  };
  if (!plan) return error ? <ErrorBox error={error} /> : <div className='skeleton' style={{height:120}} />;
  if (!plan.chapters.length) return <p><Link to={`/c/${id}/upload`}>Analyse course materials</Link> to create a study plan.</p>;
  const topic = new Map(plan.topics.map(t => [t.id,t]));
  const path = (task: Task, t: Topic) => {
    if (task.kind === 'Correct') return `/c/${id}/review?chapter=${enc(t.chapterId)}&topic=${enc(t.id)}`;
    if (task.kind === 'Practise') return practiceLink(id,[t.id],t.chapterId);
    return `/c/${id}/learn/${enc(t.id)}`;
  };
  const exam = plan.settings.exam;
  const spent = today?.tasks.reduce((n,t) => n + (t.done ? t.minutes : 0),0) || 0;
  return <>
    <div className='row plan-head'>
      <h2>Study plan</h2>
      <span className='spacer' /><button className='linkbtn row' onClick={() => setEdit(!edit)}><CalendarDays size={17} />{edit ? 'Close planner' : 'Edit plan'}</button>
    </div>
    <ErrorBox error={error} />
    {edit ? <Planner plan={plan} save={settings => change({settings})} cancel={() => setEdit(false)} busy={busy} /> : <>
      {plan.resume && <Link className='plan-resume row' to={`/c/${id}/session/${plan.resume.id}`}>Unfinished practice set: {plan.resume.title}<ArrowRight size={16} /></Link>}
      <div className='row plan-budget'>
        <div><h3>{pretty(clock.date)}</h3><span className='muted small'>{exam ? `Exam ${pretty(exam)} · ` : ''}Target {plan.settings.target}%</span></div>
        <span className='spacer' />
        {today && <form className='row' onSubmit={e => { e.preventDefault(); void change({minutes:+budget}); }}>
          <label className='row'>Today<input type='number' aria-label='Available minutes today' value={budget} min={0} max={720} required onChange={e => setBudget(e.target.value)} />min</label>
          {budget !== String(today.budget) && <button className='iconbtn' disabled={busy} title='Apply time budget'><Save size={18} /></button>}
          {today.budget !== plan.settings.weekly[new Date(`${clock.date}T12:00:00`).getDay()] && <button className='iconbtn' disabled={busy} type='button' onClick={() => change({minutes:null})} title='Reset to weekly availability'><Undo2 size={17} /></button>}
        </form>}
      </div>
      {!today ? <p>The exam date has passed.</p> : <>
        {today.tasks.length > 0 && <div className='plan-completion'><progress aria-label='Daily plan completion' value={spent} max={Math.max(1,today.budget,spent)} /><span className='small muted'>{spent} of {today.budget} min completed</span></div>}
        {today.tasks.map(task => {
          const t = topic.get(task.id)!;
          return <div className='plan-task' key={task.id}>
            <input type='checkbox' aria-label={`Complete ${t.title}`} checked={task.done} disabled={busy} onChange={() => change({topic:t.id,done:!task.done})} />
            <Link to={path(task,t)}><strong>{t.title}</strong><span className='muted small'>{task.kind} · {task.detail || t.chapter}</span></Link>
            <span className='muted small'>{task.minutes} min</span><ChevronRight size={16} />
          </div>;
        })}
        {!today.tasks.length && <p className='muted'>{today.budget ? 'No more topics scheduled today.' : 'Day off'}</p>}
      </>}
      {plan.days.length > 1 && <section className='plan-next'><h3>Coming up</h3>
        {plan.days.slice(1).map(d => <details key={d.date}><summary><ChevronRight size={15} /><strong>{pretty(d.date)}</strong><span className='spacer' /><span className='muted small'>{d.budget ? `${d.tasks.length} topics · ${d.budget} min available` : 'Day off'}</span></summary>
          {d.tasks.map(t => <div className='row' key={t.id}>{t.kind}: {topic.get(t.id)?.title}<span className='spacer' />{t.minutes} min</div>)}
        </details>)}
      </section>}
    </>}
  </>;
}

export function Today() {
  const { id = '' } = useParams();
  const [b, setB] = useState<CourseBundle | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const load = () => { setError(null); api.get<CourseBundle>(`/api/courses/${id}`).then(setB).catch(setError); };
  useEffect(load, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    window.addEventListener('materials-changed', load);
    return () => window.removeEventListener('materials-changed', load);
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (error) return <div className='page narrow'><ErrorBox error={error} onRetry={load} /></div>;
  if (!b) return <div className='page narrow'><div className='skeleton' style={{height:300}} /></div>;
  if (!b.topics) return <div className='page narrow'>
    <div className='page-head'><h1>{b.course.name}</h1></div>
    <Empty title={b.course.analysis.status === 'running' ? 'Analysing your materials…' : 'Add your materials to begin'} icon='upload'>
      <p className='muted'>{b.course.analysis.status === 'error' ? `The last analysis did not finish: ${b.course.analysis.error}` : 'Upload lecture notes, exercises and past papers, then select Analyse course. Your study plan appears here afterwards.'}</p>
      <Link className='btn primary' to={`/c/${id}/upload`}>Go to materials</Link>
    </Empty>
  </div>;
  return <div className='page narrow today'>
    <div className='page-head'><h1>Today</h1></div>
    <CourseSnapshot bundle={b} />
    <CoursePlan id={id} />
  </div>;
}
