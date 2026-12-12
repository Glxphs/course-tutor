import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ChevronRight, Plus, RotateCcw, Search } from 'lucide-react';
import { Mastery } from '../components/Mastery';
import { api } from '../lib/api';

type Chapter = { id: string; title: string; total: number; learned: number; current: boolean; next?: string; mastery: number | null; attempts: number };
type Summary = { id: string; name: string; docs: number; analysis: { status: string }; outline: Chapter[]; chapters: number; subtopics: number; learned: number; mastery: number | null; last: { path: string; label: string } | null };

function CourseCard({ course: c, query }: { course: Summary; query: string }) {
  const root = `/c/${c.id}`;
  const ready = c.outline.length > 0;
  const resume = ready && c.last?.path?.startsWith(`${root}/`) ? c.last : null;
  const match = query && !c.name.toLowerCase().includes(query) && c.outline.find(ch => ch.title.toLowerCase().includes(query));
  const status = c.analysis.status === 'running' ? 'Analysing materials' : c.analysis.status === 'error' ? 'Analysis needs attention' : c.docs ? 'Ready to analyse' : 'No materials yet';
  return <article className='course-tile'>
    <h2><Link to={ready ? root : `${root}/upload`}>{c.name}<ChevronRight size={19} aria-hidden/></Link></h2>
    <div className='subject-meta'>{ready ? `${c.chapters} ${c.chapters===1?'chapter':'chapters'} · ${c.subtopics} ${c.subtopics===1?'topic':'topics'}` : `${c.docs} ${c.docs===1?'file':'files'} · ${status}`}</div>
    {ready && <Mastery name={c.name} score={c.mastery}/>}
    <div className='tile-foot'>
      {match ? <Link to={match.next ? `${root}/learn/${match.next}` : root}>{match.title}</Link> : ready ? <>
        <span>{c.learned} of {c.subtopics} topics learned</span>
        {resume && <Link title={resume.label} to={resume.path}>Resume</Link>}
      </> : <span className='tile-action'>{c.docs ? 'Manage materials' : 'Add materials'}</span>}
    </div>
  </article>;
}

type Deleted = { id: string; name: string; docs: number; deletedAt: string; expiresAt: string };

function RecentlyDeleted({ onRestored }: { onRestored: () => void }) {
  const [list, setList] = useState<Deleted[]>([]);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const load = () => api.get<Deleted[]>('/api/trash/courses').then(setList).catch(() => {});
  useEffect(() => { void load(); }, []);
  if (!list.length) return null;
  const restore = async (c: Deleted) => {
    setBusy(c.id); setError('');
    try { await api.post(`/api/trash/courses/${c.id}/restore`); await load(); onRestored(); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(''); }
  };
  const date = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  return <details className="material-trash">
    <summary>Recently deleted ({list.length})</summary>
    {error && <p className="err small" role="alert">{error}</p>}
    <ul className="deleted-courses">
      {list.map(c => <li key={c.id} className="row">
        <span><strong>{c.name}</strong> <span className="muted small">· deleted {date(c.deletedAt)} · removed for good after {date(c.expiresAt)}</span></span>
        <span className="spacer" />
        <button className="btn" disabled={!!busy} onClick={() => restore(c)}><RotateCcw size={16} />{busy === c.id ? 'Restoring…' : 'Restore'}</button>
      </li>)}
    </ul>
  </details>;
}

export function Home() {
  const [courses, setCourses] = useState<Summary[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [search, setSearch] = useState('');
  const query = search.trim().toLowerCase();
  const visible = courses?.filter(c => c.name.toLowerCase().includes(query) || c.outline.some(ch => ch.title.toLowerCase().includes(query)));
  const nav = useNavigate();
  const load = () => {
    setError('');
    api.get<Summary[]>('/api/courses').then(setCourses).catch(() => setError('Could not load your courses.'));
  };
  useEffect(load, []);
  useEffect(() => {
    window.addEventListener('materials-changed', load);
    return () => window.removeEventListener('materials-changed', load);
  }, []);
  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      const course = await api.post('/api/courses', { name: name.trim() });
      nav(`/c/${course.id}/upload`);
    } catch { setError('Could not create the course. Please try again.'); }
    finally { setBusy(false); }
  };
  const empty = courses?.length === 0;
  return <div className="page library">
    <div className="library-head">
      <h1>My courses</h1>
      {!adding && <button className="btn primary" onClick={() => setAdding(true)}><Plus size={18} />New course</button>}
    </div>
    {adding && <form className="newcourse" onSubmit={create}>
      <label htmlFor="course-name">Course name</label>
      <input autoFocus required maxLength={120} id="course-name" placeholder="e.g. Linear Algebra" value={name} onChange={e => setName(e.target.value)} />
      <button className="btn primary" disabled={busy || !name.trim()}>Create course</button>
      <button className="btn" disabled={busy} type="button" onClick={() => { setAdding(false); setName(''); setError(''); }}>Cancel</button>
    </form>}
    {error && <div role="alert" className="errorbox">{error}{!courses && <button className="btn" onClick={load}>Retry</button>}</div>}
    {!courses && !error && <div className="skeleton" style={{ height: 130 }} />}
    {empty && !adding && <p className="muted">No courses yet. Create a course to add your notes, slides or past papers.</p>}
    {!!courses?.length && (courses.length > 1 || courses[0].chapters > 3) && <div className="library-search">
      <label className="search-field"><Search size={17} /><input type="search" aria-label="Search courses" placeholder='Find a course or chapter' value={search} onChange={e => setSearch(e.target.value)} /></label>
      {query && <button className="linkbtn" onClick={() => setSearch('')}>Clear search</button>}
    </div>}
    {query && !visible?.length && <p className="muted" role="status">No matches for “{search}”.</p>}
    <div className='course-grid'>{visible?.map(c => <CourseCard key={c.id} course={c} query={query} />)}</div>
    <RecentlyDeleted onRestored={load} />
  </div>;
}
