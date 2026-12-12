import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowRight, Check, ChevronRight, RotateCcw, Sparkles } from 'lucide-react';
import { ErrorBox, JobStatus, MathMarkdown } from '../components/Common';
import { Question, QuizQuestion } from '../components/QuickQuiz';
import { PartGrade } from '../components/PartAnswers';
import { api, JobEvent, startAndFollow, updateJob } from '../lib/api';
import { practiceLink } from '../lib/practiceLink';
import { PracticeTabs } from '../components/PracticeTabs';
import { ExamReadiness } from './Today';

type Skill = { name: string; topicId: string; status: string; correct: number; total: number; independent: number; retained: number; due: boolean; next: number };
type Row = {
  id: string; attemptId?: string; index: number; title: string; label: string; at: string; chapterId: string; topicId: string;
  skill: string; category: string; awarded: number; max: number; first: boolean; independent: boolean | null;
  exposed: boolean; hints: number; tutor: boolean; confidence?: string; difficulty?: number; resolved?: string; quiz?: { question: Question; latest: boolean };
};
type Evidence = { chapters: { id: string; title: string; subtopics: { id: string; title: string; completed: boolean }[] }[]; rows: Row[]; skills: Skill[] };
type Work = { prompt: string; transcription: string; feedback: string; parts?: PartGrade[]; images: string[] };
const date = (value: string | number) => new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const apiRoot = (id: string) => `/api/courses/${id}/evidence`;

function Attempt({ course, row, topic, refresh, focused = false, more = false }: { course: string; row: Row; topic?: string; refresh: () => void; focused?: boolean; more?: boolean }) {
  const base = apiRoot(course);
  const nav = useNavigate();
  const [work, setWork] = useState<Work>();
  const [solution, setSolution] = useState('');
  const [error, setError] = useState<Error | null>(null);
  const [busy, setBusy] = useState(false);
  const [events, setEvents] = useState<JobEvent[]>([]);
  const q = row.quiz?.question;
  const [retry, setRetry] = useState<Question | undefined>(() => focused && q ? { ...q, feedback: null } : undefined);
  const f = q?.feedback;
  const selected = f && Array.isArray(f.answer) ? f.answer.map(i => q?.options[i]).join(', ') : String(f?.answer ?? '');
  const start = async (variant: boolean) => {
    if (!variant && q) { setRetry({ ...q, feedback: null }); return; }
    setBusy(true); setError(null); setEvents([]);
    try {
      const s = await startAndFollow<{ id: string }>(api.post(`${base}/${row.id}/retry`, { variant }), e => setEvents(prev => updateJob(prev,e)));
      nav(`/c/${course}/session/${s.id}`);
    } catch (e: any) { setError(e); } finally { setBusy(false); }
  };
  const check = async (answer: number[] | string, confidence: string) => {
    setBusy(true); setError(null);
    try { setRetry(await api.post(`${base}/${row.id}/check`, { answer, confidence })); }
    catch (e: any) { setError(e); } finally { setBusy(false); }
  };
  const part = work?.parts?.[row.index];
  const retryForm = retry && <div className='quick-quiz'>
    <QuizQuestion question={retry} courseId={course} busy={busy} check={check} complete
      nextLabel={focused ? (more ? 'Next question' : retry.feedback?.right ? 'Finish review' : 'Try again') : 'Back to notebook'}
      next={() => { if (!focused) setRetry(undefined); refresh(); }} />
    {!focused && !retry.feedback && <button disabled={busy} className='linkbtn' onClick={() => setRetry(undefined)}>Cancel retry</button>}
  </div>;
  if (focused) return <section className='missed-question' aria-label='Quiz retry'>
    <h2>{row.title}</h2>
    <p className='small muted'>{topic} · {date(row.at)}</p>
    {retryForm}
    <ErrorBox error={error} />
  </section>;
  return <details className='evidence-line' onToggle={e => {
    if (e.currentTarget.open && !q && !work) api.get<Work>(`${base}/${row.attemptId}`).then(setWork).catch(setError);
  }}>
    <summary>
      <ChevronRight size={17} /><div><strong>{row.skill || topic || row.title}</strong>
        <div className='small muted'>{row.title} · {row.label} · {date(row.at)}{row.awarded < row.max && row.category !== 'unclassified' ? ` · ${row.category}` : ''}</div>
      </div>
      <span className='spacer' />{row.resolved && <Check size={17} color='var(--good)' aria-label='Resolved' />}<b>{row.awarded}/{row.max}</b>
    </summary>
    <div className='evidence-body'>
      {retry ? retryForm : <>
        <div className='row'>
          <button className='btn' disabled={busy} onClick={() => start(false)}><RotateCcw size={16} />Retry</button>
          {row.chapterId && <><button className='btn' disabled={busy} onClick={() => start(true)}><Sparkles size={16} />Similar question</button>
            {topic ? <Link to={practiceLink(course, [row.topicId], row.chapterId)}>Practise topic</Link>
              : <Link to={`/c/${course}/practice?chapter=${encodeURIComponent(row.chapterId)}`}>Practise chapter</Link>}</>}
        </div>
        {busy && <JobStatus events={events} courseId={course} label='Preparing question…' />}
        <p className='muted small'>{[topic, row.first ? 'First attempt' : 'Repeat', row.independent === null ? 'Assistance unknown' : row.independent ? 'Independent' : 'Assisted or repeated', row.hints && `${row.hints} hints`, row.exposed && 'Prior solution shown', row.tutor && 'Tutor used', row.confidence, row.difficulty && `Level ${row.difficulty}/5`, row.resolved && `Resolved ${date(row.resolved)}`].filter(Boolean).join(' · ')}</p>
        <MathMarkdown text={q?.promptMd || work?.prompt || ''} courseId={course} />
        {q?.source && <a href={`/api/courses/${course}/docs/${encodeURIComponent(q.source.docId)}/pages/${q.source.page}.png`} target='_blank' rel='noreferrer'>Source page {q.source.page}</a>}
        {work?.images.length ? <details><summary>Original work</summary>{work.images.map(image => <img key={image} loading='lazy' className='page-figure' src={`${base}/${row.attemptId}/${image}`} alt='Original submitted answer' />)}</details> : null}
        <h3>Your answer</h3><MathMarkdown text={q ? selected : work?.transcription || ''} courseId={course} />
        <h3>Feedback</h3><MathMarkdown text={f?.explanation || part?.feedback || work?.feedback || ''} courseId={course} />
        {work && !solution && <button className='linkbtn' onClick={() => api.post(`${base}/${row.attemptId}/view`).then(result => setSolution(result.solution)).catch(setError)}>Show model solution</button>}
        {solution && <MathMarkdown text={solution} courseId={course} />}
      </>}
      <ErrorBox error={error} />
    </div>
  </details>;
}

function Progress({ data, course }: { data: Evidence; course: string }) {
  const topics = data.chapters.flatMap(c => c.subtopics);
  const practised = topics.filter(t => data.rows.some(r => r.topicId === t.id));
  const due = data.skills.filter(s => s.due && topics.some(t => t.id === s.topicId));
  const dueTopics = [...new Set(due.map(s => s.topicId))];
  return <>
    <p className='muted'>{topics.filter(t => t.completed).length} of {topics.length} topics learned · {practised.length} practised{due.length ? ` · ${due.length} ${due.length === 1 ? 'skill' : 'skills'} to revisit` : ''}</p>
    {due.length > 0 && <div className='review-due'>
      <div className='row'><strong>Time to revisit</strong><span className='spacer' />
        <Link className='row' to={practiceLink(course, dueTopics)}>Practise {dueTopics.length === 1 ? 'this topic' : `all ${dueTopics.length} topics`} <ArrowRight size={16} /></Link>
      </div>
      <div className='row small'>{due.slice(0,4).map(s => <Link key={`${s.topicId}:${s.name}`} to={`/c/${course}/learn/${s.topicId}`}>{s.name}</Link>)}{due.length > 4 && `${due.length - 4} more`}</div>
    </div>}
    {data.chapters.map(ch => {
      const marks = data.rows.filter(r => r.chapterId === ch.id);
      return <details className='evidence-line' key={ch.id}>
        <summary><ChevronRight size={17} /><strong>{ch.title}</strong><span className='spacer' /><span className='muted small'>{marks.length ? `${marks.length} ${marks.length === 1 ? 'answer' : 'answers'} marked` : 'Not practised yet'}</span></summary>
        <div className='evidence-body'>
          <div className='row'><Link to={`/c/${course}/practice?chapter=${encodeURIComponent(ch.id)}`}>Practise chapter</Link><Link to={`/c/${course}/review?chapter=${encodeURIComponent(ch.id)}`}>Mistakes</Link></div>
          {ch.subtopics.map(t => {
            const skills = data.skills.filter(s => s.topicId === t.id);
            const responses = marks.filter(r => r.topicId === t.id);
            return <details key={t.id} className='evidence-line'>
              <summary><ChevronRight size={16} /><span>{t.title}</span><span className='spacer' /><span className='small muted'>{responses.length ? `${responses.filter(r => r.awarded === r.max).length}/${responses.length} fully correct` : 'Not practised yet'}</span></summary>
              {skills.map(skill => <div key={skill.name} className='skill-line'>
                <div className='row'><strong>{skill.name}</strong><span className='spacer' />{skill.status}</div>
                <div className='muted small'>{skill.correct}/{skill.total} correct · {skill.independent} independent · {skill.retained} delayed successes · {skill.due ? 'Revisit now' : `Revisit ${date(skill.next)}`}</div>
              </div>)}
              <div className='row skill-line'><Link to={practiceLink(course, [t.id], ch.id)}>Practise topic</Link>
              <Link to={`/c/${course}/learn/${t.id}`}>Open lesson</Link>
              <Link to={`/c/${course}/bank/${ch.id}?sub=${encodeURIComponent(t.id)}`}>Past questions</Link></div>
            </details>;
          })}
        </div>
      </details>;
    })}
  </>;
}

export function EvidencePage({ review = false }: { review?: boolean }) {
  const [params, setParams] = useSearchParams();
  const { id = '' } = useParams();
  const [data, setData] = useState<Evidence>();
  const [error, setError] = useState<Error | null>(null);
  const filter = params.get('view') || 'open';
  const missed = filter === 'missed';
  const exam = !review && filter === 'exam';
  const [category, setCategory] = useState('');
  const [version, refresh] = useState(0);
  const chapter = params.get('chapter') || '';
  useEffect(() => {
    if (!id) return;
    let live = true;
    setError(null); setData(undefined);
    api.get<Evidence>(apiRoot(id)).then(d => { if (live) setData(d); }).catch(e => { if (live) setError(e); });
    return () => { live = false; };
  }, [id, version]);
  const topics = new Map(data?.chapters.flatMap(c => c.subtopics.map(t => [t.id, t.title] as const)));
  const topic = params.get('topic');
  const changeScope = (value: string) => {
    setCategory('');
    setParams({ ...(value && {chapter:value}), ...(filter !== 'open' && {view:filter}) });
  };
  const rows = (data?.rows || []).filter(r => (!chapter || chapter === r.chapterId) && (!topic || r.topicId === topic));
  const categories = new Map<string, number>();
  for (const r of rows) if (r.awarded < r.max && r.category && r.category !== 'unclassified') categories.set(r.category, (categories.get(r.category) || 0) + 1);
  // The notebook is newest first. Retry oldest misses first so another wrong
  // answer moves to the end and cannot prevent reaching the next question.
  const misses = rows.filter(r => r.quiz?.latest && r.awarded < r.max).reverse();
  const shown = rows.filter(r => (filter === 'history' || (r.awarded < r.max && !!r.resolved === (filter === 'resolved'))) && (!category || r.category === category));
  const practiceTopics = [...new Set(shown.map(r => r.topicId).filter(t => topics.has(t)))];
  return <div className='page narrow evidence'>
    <div className='page-head'><h1>{review ? 'Practice' : 'Progress'}</h1></div>
    {review ? <PracticeTabs id={id} view='mistakes' /> : <div className='view-switch' role='group' aria-label='Progress view'>
      <button aria-pressed={!exam} onClick={() => setParams({})}>Mastery</button>
      <button aria-pressed={exam} onClick={() => setParams({view:'exam'})}>Exam readiness</button>
    </div>}
    {!review && exam ? <ExamReadiness id={id} /> : <>
    <div className='row'>
      {review && data && !topic && <><select aria-label='Chapter' value={chapter} onChange={e => changeScope(e.target.value)}>
        <option value=''>All chapters</option>{data.chapters.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}
      </select>
      {!missed && <select value={category} aria-label='Error type' onChange={e => setCategory(e.target.value)}><option value=''>All error types</option>{[...categories].map(([name,count]) => <option key={name} value={name}>{name} ({count})</option>)}</select>}</>}
    </div>
    <ErrorBox error={error} onRetry={() => refresh(n => n + 1)} />
    {!data && !error && <div className='skeleton' style={{height:130}} />}
    {data && !review && <Progress data={data} course={id} />}
    {review && data && <>
      {topic && <div className='row'><strong>{topics.get(topic) || 'Topic no longer available'}</strong><button className='linkbtn' onClick={() => changeScope(chapter)}>Show all topics</button></div>}
      <div className='view-switch' role='group' aria-label='Review status'>{[['open','To fix'],['missed',`Quiz misses (${misses.length})`],['resolved','Fixed'],['history','All attempts']].map(([key,label]) => <button key={key} aria-pressed={filter === key} onClick={() => {
        const next = new URLSearchParams(params);
        if (key === 'open') next.delete('view'); else next.set('view',key);
        setCategory(''); setParams(next);
      }}>{label}</button>)}</div>
      {missed ? (misses.length ? <Attempt key={`missed:${misses[0].id}`} focused more={misses.length > 1} course={id} row={misses[0]} topic={topics.get(misses[0].topicId)} refresh={() => refresh(n => n + 1)} /> :
        <div className='row review-practice'><span role='status'>No missed quiz questions left.</span><Link to={`/c/${id}`}>Back to course</Link></div>) : <>
      {[...categories].some(([,n]) => n > 1) && <p className='muted small'>Recurring errors: {[...categories].filter(([,n]) => n > 1).map(([name,n]) => `${name} (${n})`).join(' · ')}</p>}
      {practiceTopics.length > 0 && <div className='row review-practice'><span className='small muted'>{shown.length} {shown.length === 1 ? 'part' : 'parts'}</span><span className='spacer' />
        <Link className='row' to={practiceLink(id, practiceTopics, chapter)}>{practiceTopics.length === 1 ? 'Practise this topic' : `Practise ${practiceTopics.length} topics`} <ArrowRight size={16} /></Link>
      </div>}
      {!shown.length && <p className='muted'>{filter === 'history' ? 'No attempts yet.' : 'No matching mistakes.'}</p>}
      {shown.map(r => <Attempt key={r.id} course={id} row={r} topic={topics.get(r.topicId)} refresh={() => refresh(n => n + 1)} />)}
      </>}
    </>}
    </>}
  </div>;
}
