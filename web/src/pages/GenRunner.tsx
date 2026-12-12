// Adaptive generated practice: one question at a time; the next one is prepared in the background.
import { useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api, followJob, JobEvent, updateJob } from '../lib/api';
import { CourseBundle, rememberLast } from '../lib/types';
import { ErrorBox, JobStatus } from '../components/Common';
import { PublicItem, WorkArea } from '../components/WorkArea';
import { Icon } from '../components/Icon';

export function GenRunner() {
  const { id, chapterId } = useParams() as { id: string; chapterId: string };
  const [sp] = useSearchParams();
  const mode = sp.get('mode') === 'new' ? 'new' : 'variant';
  const sub = sp.get('sub') || '';
  const [b, setB] = useState<CourseBundle | null>(null);
  const [item, setItem] = useState<PublicItem | null>(null);
  const [events, setEvents] = useState<JobEvent[]>([]);
  const [error, setError] = useState<any>(null);
  const [count, setCount] = useState(0);
  const prefetch = useRef<Promise<PublicItem> | null>(null);

  const startGen = () => {
    setEvents([]);
    return api.post(`/api/courses/${id}/generate`, { chapterId, subtopicId: sub || null, mode }).then(({ jobId }) => followJob<PublicItem>(jobId, (e) => setEvents((x) => updateJob(x, e))));
  };

  const next = async () => {
    setItem(null); setError(null);
    try {
      const p = prefetch.current || startGen();
      prefetch.current = null;
      const it = await p;
      setItem(it); setCount((c) => c + 1);
    } catch (e: any) { setError({ message: e.message, kind: e.kind }); }
  };

  useEffect(() => { api.get<CourseBundle>(`/api/courses/${id}`).then(setB); prefetch.current = null; next(); }, [id, chapterId, sub, mode]); // eslint-disable-line react-hooks/exhaustive-deps

  const chapter = b?.topics?.chapters.find((c) => c.id === chapterId);
  const title = `${mode === 'variant' ? 'Past-paper variants' : 'New questions'}: ${sub ? chapter?.subtopics.find((s) => s.id === sub)?.title : chapter?.title || ''}`;
  useEffect(() => { if (chapter) rememberLast(id, location.pathname + location.search, title); }, [chapter?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const onGraded = async () => {
    const nb = await api.get<CourseBundle>(`/api/courses/${id}`);
    setB(nb);
    // difficulty adapts to this score, so prepare the next question only now
    if (!prefetch.current) { prefetch.current = startGen(); prefetch.current.catch(() => { prefetch.current = null; }); }
  };

  const level = b?.progress.adaptive[chapterId] ?? 0;
  const heading = (
    <div className="runner-head">
      <div className="crumbs"><Link to={`/c/${id}`}>{b?.course.name || 'Course'}</Link> / <Link to={`/c/${id}/practice`}>Practice</Link></div>
      <div className="runner-title">
        <h1>{title}</h1>
        <span className="spacer" />
        <span className="chip" title="Adapts to your recent scores, always within the past papers' range">Level: {level > 0.25 ? 'harder' : level < -0.25 ? 'easier' : 'typical exam'}</span>
        <span className="muted small">Question {count}</span>
      </div>
    </div>
  );

  if (!item) {
    return (
      <div className="page">
        {heading}
        {!error && <JobStatus events={events} courseId={id} label="Writing a practice question…" />}
        <ErrorBox error={error} onRetry={next} />
      </div>
    );
  }

  return (
    <WorkArea
      key={item.ref}
      courseId={id}
      itemRef={item.ref}
      item={item}
      heading={heading}
      showChat
      onGraded={onGraded}
      footer={(g) => g && (
        <div className="next-box">
          <div><div className="eyebrow">Keep going</div><div className="muted small">The next question adjusts to this score.</div></div>
          <button className="btn primary" onClick={next}>Next question <Icon name="chevronRight" size={16} /></button>
        </div>
      )}
    />
  );
}
