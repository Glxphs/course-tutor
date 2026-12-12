import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api';
import { CourseBundle } from '../lib/types';
import { Empty } from '../components/Common';
import { Icon } from '../components/Icon';
import { PracticeBuilder } from './PracticeBuilder';

type Paper = { docId: string; kind: string; name: string; title: string; year: number | null; durationMinutes: number | null; totalMarks: number; questionCount: number; attempted: number; hasScheme: boolean };

export function PracticePage() {
  const { id } = useParams() as { id: string };
  const [sp] = useSearchParams();
  return <PracticeView key={`${id}?${sp}`} id={id} sp={sp} />;
}

function PracticeView({id, sp}: {id: string; sp: URLSearchParams}) {
  const nav = useNavigate();
  const [b, setB] = useState<CourseBundle | null>(null);
  const [papers, setPapers] = useState<Paper[] | null>(null);
  const [chapter, setChapter] = useState(sp.get('chapter') || '');
  const [sub, setSub] = useState('');
  const [mode, setMode] = useState<'variant' | 'new'>('variant');
  const [view, setView] = useState(chapter && !sp.has('topic') ? 'topic' : 'builder');
  const [error, setError] = useState(false);
  const [count, setCount] = useState<number | null>(null);

  useEffect(() => {
    api.get<CourseBundle>(`/api/courses/${id}`).then((x) => { setB(x); if (!x.topics?.chapters.some(c => c.id === chapter)) setChapter(x.course.selectedChapters[0] || x.topics?.chapters[0]?.id || ''); }).catch(() => setError(true));
    api.get<Paper[]>(`/api/courses/${id}/papers`).then(setPapers).catch(() => setError(true));
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let live = true;
    setCount(null);
    if (sub) api.get<unknown[]>(`/api/courses/${id}/bank?subtopicId=${encodeURIComponent(sub)}`).then(q => { if (live) setCount(q.length); }).catch(() => { if (live) setError(true); });
    return () => { live = false; };
  }, [id, sub]);
  if (error) return <div className="page"><Empty title="Could not load practice"><button className="btn" onClick={() => location.reload()}>Retry</button></Empty></div>;

  if (!b) return <div className="page"><div className="skeleton" style={{ height: 300 }} /></div>;
  if (!b.topics) return <div className="page"><Empty title="Analyse your materials first"><Link className="btn primary" to={`/c/${id}/upload`}>Go to materials</Link></Empty></div>;

  const chs = b.topics.chapters;
  const ch = chs.find((c) => c.id === chapter);
  const available = sub ? count : b.bankStats[chapter] || 0;
  const level = b.progress.adaptive[chapter] ?? 0;
  const exams = (papers || []).filter((p) => p.kind === 'paper');
  const sheets = (papers || []).filter((p) => p.kind !== 'paper');

  const paperRow = (p: Paper) => (
    <button key={p.docId} className="paper-row" onClick={() => nav(`/c/${id}/paper/${p.docId}`)}>
      <div className="paper-year">{p.year || '—'}</div>
      <div className="paper-main">
        <div>{p.title}</div>
        <div className="muted small">{p.questionCount} questions{p.totalMarks ? ` · ${p.totalMarks} marks` : ''}{p.durationMinutes ? ` · ${p.durationMinutes} min` : ''}{p.hasScheme ? ' · mark scheme' : ''}</div>
      </div>
      <div className="muted small">{p.attempted ? `${p.attempted}/${p.questionCount} done` : 'Not started'}</div>
      <Icon name="chevronRight" />
    </button>
  );

  return (
    <div className="page practice-page">
      <div className="page-head"><h1>Practice</h1></div>
      <div className="view-switch" role="group" aria-label="Practice mode">
        <button aria-pressed={view === 'builder'} onClick={() => setView('builder')}>Build a set</button>
        <button aria-pressed={view === 'topic'} onClick={() => setView('topic')}>By topic</button>
        <button aria-pressed={view === 'papers'} onClick={() => setView('papers')}>Papers &amp; exercises</button>
      </div>
      <section className='card' hidden={view !== 'builder'}><PracticeBuilder bundle={b} papers={exams} visible={view === 'builder'} requested={sp.getAll('topic')} chapter={sp.get('chapter')} /></section>

      <section className='card' hidden={view !== 'papers'}>
        <h2><Icon name="clock" /> Full past paper</h2>
        <p className="muted small">Work through a whole paper from start to finish with an optional timer. Each question is marked against the uploaded mark scheme when there is one.</p>
        {papers === null && <div className="skeleton" style={{ height: 60 }} />}
        {papers && !exams.length && <p className="muted">No past papers uploaded. <Link to={`/c/${id}/upload`}>Add some</Link>.</p>}
        <div className="paper-list">{exams.map(paperRow)}</div>
        {sheets.length > 0 && (
          <details><summary>Exercise and tutorial sheets ({sheets.length})</summary><div className="paper-list">{sheets.map(paperRow)}</div></details>
        )}
      </section>

      <section className='card' hidden={view !== 'topic'}>
        <div className="form-row">
          <label>Chapter
            <select value={chapter} onChange={(e) => { setChapter(e.target.value); setSub(''); }}>
              {chs.map((c) => <option key={c.id} value={c.id}>{c.title}{b.bankStats[c.id] ? ` (${b.bankStats[c.id]} past Qs)` : ''}</option>)}
            </select>
          </label>
          <label>Topic (optional)
            <select value={sub} onChange={(e) => setSub(e.target.value)}>
              <option value="">Whole chapter</option>
              {ch?.subtopics.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
            </select>
          </label>
        </div>
        <div className="two-col">
          <div className="option-card">
            <h3>Past-paper questions on this topic</h3>
            <p className="muted small">Every question from the uploaded papers and exercise sheets tagged with this {sub ? 'topic' : 'chapter'}, newest first.</p>
            <button className="btn primary" disabled={!available} onClick={() => nav(`/c/${id}/bank/${chapter}${sub ? `?sub=${sub}` : ''}`)}>
              {available === null ? 'Checking…' : available ? `Start (${available} ${available === 1 ? 'question' : 'questions'})` : 'No matching questions'}
            </button>
          </div>
          <div className="option-card">
            <h3>Generated questions (adaptive)</h3>
            <p className="muted small">New questions at past-paper difficulty, adjusted to your recent scores. Current level: <strong>{level > 0.25 ? 'harder end' : level < -0.25 ? 'easier end' : 'typical exam'}</strong> of the course's range.</p>
            <div className="segmented" role="radiogroup" aria-label="Question type">
              <button role="radio" aria-checked={mode === 'variant'} className={mode === 'variant' ? 'on' : ''} onClick={() => setMode('variant')}>Past-paper variants</button>
              <button role="radio" aria-checked={mode === 'new'} className={mode === 'new' ? 'on' : ''} onClick={() => setMode('new')}>Completely new</button>
            </div>
            <button className="btn primary" disabled={!ch} onClick={() => nav(`/c/${id}/gen/${chapter}?mode=${mode}${sub ? `&sub=${sub}` : ''}`)}><Icon name="spark" size={16} /> Generate question</button>
          </div>
        </div>
      </section>
    </div>
  );
}
