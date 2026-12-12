import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, followJob, JobEvent, updateJob } from '../lib/api';
import { CourseBundle, rememberLast } from '../lib/types';
import { ErrorBox, JobStatus, MathMarkdown } from '../components/Common';
import { PublicItem, WorkArea } from '../components/WorkArea';
import { Icon } from '../components/Icon';
import { prepareQuizzesByDefault } from '../components/QuickQuiz';

type Lesson = { subtopicId: string; chapterId: string; title: string; tutorialMd: string; item: PublicItem; next: { chapterId: string; subtopicId: string | null; sameChapter: boolean } | null };

export function LearnPage() {
  const { id, subId } = useParams() as { id: string; subId: string };
  return <TopicLesson key={`${id}:${subId}`} id={id} subId={subId}/>;
}

function TopicLesson({id,subId}:{id:string;subId:string}) {
  const nav = useNavigate();
  const [b, setB] = useState<CourseBundle | null>(null);
  const [lesson, setLesson] = useState<Lesson | null>(null);
  const [events, setEvents] = useState<JobEvent[]>([]);
  const [error, setError] = useState<any>(null);
  const [gen, setGen] = useState(false);

  useEffect(() => { api.get<CourseBundle>(`/api/courses/${id}`).then(setB); }, [id]);

  const [attempt,retry]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    const {signal}=controller;
    const url=`/api/courses/${id}/lessons/${subId}`;
    async function load() {
      setError(null); setEvents([]);
      try {
        const saved=await api.get<Lesson>(url);
        if (!signal.aborted) setLesson(saved);
      } catch (e:any) {
        if (signal.aborted) return;
        if (e.kind!=='not_found') {setError(e);return;}
        setGen(true);
        try {
          const {jobId}=await api.post(url,{prepareQuizzes:prepareQuizzesByDefault()});
          if(signal.aborted) return;
          const result=await followJob<Lesson>(jobId,ev=>setEvents(x=>updateJob(x,ev)),signal);
          if(!signal.aborted) setLesson(result);
        } catch (error) {
          if(!signal.aborted) setError(error);
        } finally {
          if(!signal.aborted) setGen(false);
        }
      }
    }
    void load();
    return ()=>controller.abort();
  },[id,subId,attempt]);

  const chapter = b?.topics?.chapters.find((c) => c.subtopics.some((s) => s.id === subId));
  const idx = chapter ? chapter.subtopics.findIndex((s) => s.id === subId) : -1;
  const sub = chapter?.subtopics[idx];

  useEffect(() => {
    if (sub) rememberLast(id, `/c/${id}/learn/${subId}`, sub.title);
  }, [sub?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // prefetch the next lesson in the background once this one is ready
  useEffect(() => {
    try {
      if (lesson?.next?.subtopicId && localStorage.getItem('prefetch-lessons')==='on') api.post(`/api/courses/${id}/lessons/${lesson.next.subtopicId}/prefetch`,{prepareQuizzes:prepareQuizzesByDefault()}).catch(() => {});
    } catch { /* Background generation requires saved consent. */ }
  }, [lesson?.subtopicId]); // eslint-disable-line react-hooks/exhaustive-deps

  const nextChapter = () => {
    const chs = b?.topics?.chapters || [];
    const sel = b?.course.selectedChapters.length ? b.course.selectedChapters : chs.map((c) => c.id);
    const i = chs.findIndex((c) => c.id === chapter?.id);
    return chs.slice(i + 1).find((c) => sel.includes(c.id)) || null;
  };

  const heading = (
    <div className="lesson-head">
      <div className="crumbs"><Link to={`/c/${id}/learn`}>{b?.course.name || 'Course'}</Link> / {chapter?.title}</div>
      {chapter && chapter.subtopics.length > 1 && (
        <label className="topic-switch">
          <span>Topic {idx + 1} of {chapter.subtopics.length}</span>
          <select aria-label="Topic in this chapter" value={subId} onChange={e => nav(`/c/${id}/learn/${e.target.value}`)}>
            {chapter.subtopics.map((s, i) => <option key={s.id} value={s.id}>{i + 1}. {s.title}{b?.progress.subtopics[s.id]?.learned ? ' ✓' : ''}</option>)}
          </select>
        </label>
      )}
      <h1>{lesson?.title || sub?.title || 'Loading…'}</h1>
      {sub && sub.objectives.length > 0 && <details className="objectives-toggle"><summary>Learning objectives</summary><ul className="objectives">{sub.objectives.map((o) => <li key={o}>{o}</li>)}</ul></details>}
    </div>
  );

  if (!lesson) {
    return (
      <div className="page">
        {heading}
        {gen && <JobStatus events={events} label="Writing your lesson…" />}
        {!gen && !error && <div className="skeleton" style={{ height: 300 }} />}
        <ErrorBox error={error} onRetry={()=>retry(n=>n+1)} />
      </div>
    );
  }

  const footer = (g: any) => {
    if (!g) return null;
    const nc = nextChapter();
    return (
      <div className="next-box">
        {lesson.next?.subtopicId ? (
          <>
            <div><div className="eyebrow">Up next</div><div>{chapter?.subtopics[idx + 1]?.title}</div></div>
            <button className="btn primary" onClick={() => nav(`/c/${id}/learn/${lesson.next!.subtopicId}`)}>Next topic <Icon name="chevronRight" size={16} /></button>
          </>
        ) : (
          <>
            <div><div className="eyebrow">Chapter complete</div><div>You've finished “{chapter?.title}”.</div></div>
            <div className="row">
              <Link className="btn" to={`/c/${id}/practice?chapter=${chapter?.id}`}>Practise this chapter</Link>
              {nc && <button className="btn primary" onClick={() => nav(`/c/${id}/learn/${nc.subtopics[0].id}`)}>Next chapter: {nc.title} <Icon name="chevronRight" size={16} /></button>}
              <Link className="btn" to={`/c/${id}/learn`}>All chapters</Link>
            </div>
          </>
        )}
      </div>
    );
  };

  return (
    <WorkArea
      key={subId}
      courseId={id}
      itemRef={lesson.item.ref}
      item={lesson.item}
      heading={heading}
      before={<>{events.at(-1)?.type === 'done' && <JobStatus events={events} label='Lesson generated' />}</>}
      tutorial={lesson.tutorialMd}
      showChat
      onGraded={() => api.get<CourseBundle>(`/api/courses/${id}`).then(setB)}
      footer={footer}
    />
  );
}
