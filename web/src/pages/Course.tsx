import { useEffect, useRef, useState } from 'react';
import { useShortcuts } from '../lib/shortcuts';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api';
import { Chapter, CourseBundle } from '../lib/types';
import { Empty, MathMarkdown, pct } from '../components/Common';
import { Mastery } from '../components/Mastery';
import { courseMastery } from '../lib/mastery.js';
import { ChevronDown, ArrowRight, Search, Target } from 'lucide-react';
import { QuizCounts, QuizTally, quizTotal, useQuizCounts } from '../components/CourseSnapshot';

type Issue = {ref:string;reason:string;detail:string;prompt:string;created:number};
function Reports({id}:{id:string}) {
  const [issues,setIssues]=useState<Issue[]>([]);
  const [error,setError]=useState('');
  const url=`/api/courses/${id}/reports`;
  useEffect(()=>{api.get<Issue[]>(url).then(setIssues).catch(e=>setError(e.message));},[url]);
  if(error) return <p className="err" role="alert">{error}</p>;
  if(!issues.length) return null;
  return <details className="material-trash"><summary>Question reports ({issues.length})</summary>
    {issues.map(r=><div className="recovery-line" key={r.ref}>
      <div><strong>{r.reason}</strong> · {new Date(r.created).toLocaleDateString()}
        <MathMarkdown text={r.prompt} courseId={id}/><p>{r.detail}</p>
      </div>
      <button className="btn" onClick={()=>api.del(`${url}/${encodeURIComponent(r.ref)}`).then(()=>setIssues(list=>list.filter(i=>i.ref!==r.ref))).catch(e=>setError(e.message))}>Resolve</button>
    </div>)}
  </details>;
}

function practicePath(courseId:string, topics:{id:string}[]) {
  const query=new URLSearchParams();
  for (const topic of topics) query.append('topic',topic.id);
  return `/c/${courseId}/practice?${query}`;
}

function ReviewTopics({bundle,counts}:{bundle:CourseBundle;counts:QuizCounts}) {
  const {course,progress,topics}=bundle;
  const review=topics?.chapters.flatMap(ch=>ch.subtopics.flatMap(topic=>{
    const mastery=progress.subtopics[topic.id]?.mastery;
    const quiz=counts[topic.id];
    const missed=quiz ? quiz.answered-quiz.correct : 0;
    if (!(mastery!=null && mastery<70) && !missed) return [];
    return [{id:topic.id,title:topic.title,chapter:ch.title,mastery,missed}];
  })) || [];
  if (!review.length) return null;
  return <details className='course-review'>
    <summary><ChevronDown size={17} aria-hidden/>Weak topics ({review.length})</summary>
    <ul>{review.map(topic=><li key={topic.id}>
      <div><span className='muted small'>{topic.chapter}</span>
        <Link to={`/c/${course.id}/learn/${topic.id}`}>{topic.title}</Link></div>
      <div className='review-reasons'>
        {topic.mastery!=null && topic.mastery<70 && <span>{pct(topic.mastery)} mastery</span>}
        {topic.missed>0 && <Link to={`/c/${course.id}/review?view=missed&topic=${encodeURIComponent(topic.id)}`}>{topic.missed} missed {topic.missed===1?'question':'questions'}</Link>}
      </div>
      <Link className='text-action' aria-label={`Practice ${topic.title}`} to={practicePath(course.id,[topic])}>Practice <ArrowRight size={15}/></Link>
    </li>)}</ul>
    {review.length>1 && <Link className='btn primary' to={practicePath(course.id,review)}><Target size={16}/>Practice all {review.length} topics</Link>}
  </details>;
}

export function CoursePage() {
  const { id } = useParams();
  const [sp] = useSearchParams();
  const nav = useNavigate();
  const [b, setB] = useState<CourseBundle | null>(null);
  const {counts}=useQuizCounts(b);
  const [query,setQuery]=useState('');
  const search=useRef<HTMLInputElement>(null);
  useShortcuts({'/':()=>search.current?.focus()});
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [style, setStyle] = useState<{ md: string; anchor: string } | null>(null);

  const [studying, setStudying] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const load = () => { setLoadError(false); api.get<CourseBundle>(`/api/courses/${id}`).then(setB).catch(() => setLoadError(true)); };
  useEffect(load, [id]);
  useEffect(() => {
    window.addEventListener('materials-changed', load);
    return () => window.removeEventListener('materials-changed', load);
  }, [id]);
  if (loadError) return <div className="page"><Empty title="Could not open this course"><div className="row"><Link to="/">My courses</Link><button className="btn" onClick={load}>Retry</button></div></Empty></div>;
  if (!b) return <div className="page"><div className="skeleton" style={{ height: 300 }} /></div>;
  const { course, topics, progress } = b;

  if (!topics) {
    return (
      <div className="page">
        <h1>{course.name}</h1>
        <Empty title={course.analysis.status === 'running' ? 'Analysing your materials…' : 'Upload your materials to begin'} icon="upload">
          <p className="muted">{course.analysis.status === 'error' ? `The last analysis did not finish: ${course.analysis.error}` : 'Add your course documents and select Analyse course.'}</p>
          <Link className="btn primary" to={`/c/${id}/upload`}>Go to materials</Link>
        </Empty>
      </div>
    );
  }

  const selected = new Set(course.selectedChapters);
  const firstPick = !course.selectedChapters.length;
  const toggle = async (chId: string) => {
    const next = selected.has(chId) ? course.selectedChapters.filter((x) => x !== chId) : [...course.selectedChapters, chId];
    const order = topics.chapters.map((c) => c.id).filter((x) => next.includes(x));
    setB({ ...b, course: { ...course, selectedChapters: order } });
    await api.patch(`/api/courses/${id}`, { selectedChapters: order });
  };
  const selectAll = async () => {
    const all = topics.chapters.map((c) => c.id);
    setB({ ...b, course: { ...course, selectedChapters: all } });
    await api.patch(`/api/courses/${id}`, { selectedChapters: all });
  };

  const learnedIn = (ch: Chapter) => ch.subtopics.filter((s) => progress.subtopics[s.id]?.learned).length;
  const nextIn = (ch: Chapter) => ch.subtopics.find((s) => !progress.subtopics[s.id]?.learned) || ch.subtopics[0];

  const allSubs = topics.chapters.flatMap((c) => c.subtopics);
  const learned = allSubs.filter((s) => progress.subtopics[s.id]?.learned).length;
  const {scores} = courseMastery(topics.chapters, progress);
  const needle = query.trim().toLowerCase();
  const found = needle ? topics.chapters.flatMap(ch => ch.subtopics.filter(s => s.title.toLowerCase().includes(needle)).map(s => ({...s, chapter: ch.title}))) : [];
  // The filter only helps once some chapters are left out.
  const filtering = selected.size > 0 && selected.size < topics.chapters.length;

  const chapterCard = (ch: Chapter) => {
    const l = learnedIn(ch);
    const cp = progress.chapters[ch.id];
    const isSel = selected.has(ch.id);
    return (
      <div key={ch.id} className={`card chapter ${isSel ? 'selected' : firstPick ? '' : 'unselected'}`}>
        <div className='chapter-line'>
          <div className='chapter-name'>
            <h3>{ch.title}</h3>
            <div className='muted small'>{l} of {ch.subtopics.length} topics learned · {cp?.attempts ? `${cp.attempts} ${cp.attempts === 1 ? 'answer' : 'answers'} marked` : 'not practised yet'}{b.bankStats[ch.id] ? ` · ${b.bankStats[ch.id]} past questions` : ''}</div>
            <QuizTally count={quizTotal(ch.subtopics,counts)}/>
          </div>
          <Mastery chapter name={ch.title} score={scores.get(ch.id)}/>
        </div>
        <div className="chapter-top">
          <button className='linkbtn topic-toggle' onClick={() => setOpen(o => ({...o,[ch.id]:!o[ch.id]}))} aria-expanded={!!open[ch.id]} aria-controls={`topics-${ch.id}`}><ChevronDown size={16}/>{open[ch.id] ? 'Hide' : 'Show'} topics</button>
          <label className="check">
            <input type="checkbox" checked={isSel} aria-label={`Study ${ch.title}`} onChange={() => toggle(ch.id)} />
            <span>{isSel ? 'Studying' : 'Study this'}</span>
          </label>
          <span className="spacer" />
          {isSel && <>
            <Link className='text-action' to={`/c/${id}/practice?chapter=${ch.id}`}>Practice</Link>
            {!!ch.subtopics.length && <button className='btn' onClick={()=>nav(`/c/${id}/learn/${nextIn(ch).id}`)}>{l === 0 ? 'Start learning' : l === ch.subtopics.length ? 'Revisit' : 'Continue learning'}<ArrowRight size={16}/></button>}
          </>}
        </div>
        <div id={`topics-${ch.id}`} hidden={!open[ch.id]}>
          {ch.summary && <p className='muted small'>{ch.summary}</p>}
          <ol className="subtopics">
            {ch.subtopics.map((s) => {
              const sp2 = progress.subtopics[s.id];
              return (
                <li key={s.id}>
                  <span className={`dot ${sp2?.learned ? (sp2.lastPct >= 0.7 ? 'good' : 'mid') : ''}`} aria-hidden />
                  <div className='topic-result'>
                    <Link to={`/c/${id}/learn/${s.id}`}>{s.title}</Link>
                    <span className="muted small"> · {pct(sp2?.mastery ?? 0)}{sp2?.mastery == null && ' (unassessed)'}</span>
                    <div className='topic-shortcuts'>
                    {counts[s.id] && <Link to={`/c/${id}/learn/${s.id}?tab=quiz`} className='topic-quiz' title={`See ${s.title} check results`}>
                      <QuizTally count={counts[s.id]}/><ArrowRight size={14} aria-hidden/>
                    </Link>}
                    <Link className='topic-practice' aria-label={`Practice ${s.title}`} to={practicePath(course.id,[s])}><Target size={15}/>Practice</Link>
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      </div>
    );
  };

  return (
    <div className="page course-detail">
      <div className="page-head">
        <div>
          <h1>Learn</h1>
          <p className="muted">{topics.chapters.length} chapters · {learned} of {allSubs.length} topics learned</p>
        </div>
      </div>

      {sp.get('analysed') && <div className="notice">Analysis complete. Choose the chapters you want to study below.</div>}

      <Reports id={course.id} />

      {firstPick && (
        <div className="notice">
          <div><strong>Which chapters do you want to study?</strong> Tick them below. You can change this any time.</div>
          <button className="btn" onClick={selectAll}>Select all</button>
        </div>
      )}

      <ReviewTopics bundle={b} counts={counts}/>
      <div className="section-tools">
        <h2>Chapters</h2>
        <label className='search-field topic-search'><Search size={17} aria-hidden/>
          <input ref={search} type='search' aria-label='Find a topic' placeholder='Find a topic  ( / )' value={query} onChange={e => setQuery(e.target.value)} /></label>
        {filtering && <div className="view-switch" role="group" aria-label="Chapter filter">
          <button aria-pressed={!studying} onClick={() => setStudying(false)}>All ({topics.chapters.length})</button>
          <button aria-pressed={studying} onClick={() => setStudying(true)}>Studying ({selected.size})</button>
        </div>}
      </div>
      {needle ? <ul className='topic-results' aria-label='Matching topics'>
        {found.map(s => <li key={s.id}><Link to={`/c/${id}/learn/${s.id}`}>{s.title}</Link><span className='muted small'>{s.chapter}{progress.subtopics[s.id]?.learned ? ' · learned' : ''}</span></li>)}
        {!found.length && <li className='muted'>No topic matches “{query.trim()}”.</li>}
      </ul>
      : <div className="chapters">{topics.chapters.filter(ch => !(filtering && studying) || selected.has(ch.id)).map(chapterCard)}</div>}

      <details className="styleguide" onToggle={(e) => { if ((e.target as HTMLDetailsElement).open && !style) api.get(`/api/courses/${id}/style-guide`).then(setStyle); }}>
        <summary>How the tutor writes questions for this course (style guide)</summary>
        {style ? <><MathMarkdown text={style.md} courseId={id} /><p className="muted small"><strong>Difficulty anchor:</strong> {style.anchor}</p></> : <div className="skeleton" style={{ height: 80 }} />}
      </details>
    </div>
  );
}
