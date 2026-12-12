import { lazy, Suspense, useEffect, useState } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useLocation, useMatch } from 'react-router-dom';
import { api } from './lib/api';
import { BookOpen, ChartNoAxesColumn, FolderOpen, GraduationCap, Moon, Settings, Sun, Target } from 'lucide-react';
import { MaterialActivity } from './components/MaterialActivity';

type Status = { ok: boolean; message: string; kind?: string; checking?: boolean; name?: string; localOnly?: boolean };

import { ArrowLeft, CalendarDays } from 'lucide-react';

// Each page loads on first visit, so opening the app doesn't download the editor, PDF reader and runners up front.
const Home = lazy(() => import('./pages/Home').then(m => ({ default: m.Home })));
const CoursePage = lazy(() => import('./pages/Course').then(m => ({ default: m.CoursePage })));
const UploadPage = lazy(() => import('./pages/Upload').then(m => ({ default: m.UploadPage })));
const LearnPage = lazy(() => import('./pages/Learn').then(m => ({ default: m.LearnPage })));
const PracticePage = lazy(() => import('./pages/Practice').then(m => ({ default: m.PracticePage })));
const SetRunner = lazy(() => import('./pages/SetRunner').then(m => ({ default: m.SetRunner })));
const GenRunner = lazy(() => import('./pages/GenRunner').then(m => ({ default: m.GenRunner })));
const SettingsPage = lazy(() => import('./pages/Settings').then(m => ({ default: m.SettingsPage })));
const SessionRunner = lazy(() => import('./pages/SessionRunner').then(m => ({ default: m.SessionRunner })));
const EvidencePage = lazy(() => import('./pages/Evidence').then(m => ({ default: m.EvidencePage })));
const Today = lazy(() => import('./pages/Today').then(m => ({ default: m.Today })));

function StatusChip() {
  const [s, setS] = useState<Status | null>(null);
  useEffect(() => {
    let t: number;
    let version = 0;
    const poll = async () => {
      const n = ++version;
      clearTimeout(t);
      const x: Status = await api.get<Status>('/api/status').catch(() => ({ ok: false, message: 'Server not reachable' }));
      if (version !== n) return;
      setS(x);
      t = window.setTimeout(poll, x.checking ? 2000 : x.ok ? 60000 : 10000);
    };
    poll();
    window.addEventListener('engine-change', poll);
    return () => { ++version; clearTimeout(t); window.removeEventListener('engine-change', poll); };
  }, []);
  const state = !s || s.checking ? 'wait' : s.ok ? 'ok' : 'bad';
  const text = state === 'wait' ? 'Connecting…' : state === 'ok' ? (s?.localOnly ? s.message : `${s?.name || 'AI'} connected`) : s?.kind === 'not_logged_in' ? 'Sign in to tutor' : 'Tutor offline';
  // A working engine needs no words in the top bar: just a dot, with the details on hover.
  return (
    <Link to="/settings" className={`status-chip ${state}`} title={s?.message || text} aria-label={`Tutor status: ${text}`}>
      <span className="dot" />{state !== 'ok' && <span>{text}</span>}
    </Link>
  );
}

function CourseNav({ id }: { id: string }) {
  const root = `/c/${encodeURIComponent(id)}`;
  const [name, setName] = useState('');
  useEffect(() => {
    let live = true;
    const load = () => api.get<{id:string; name:string}[]>('/api/courses').then(courses => {
      if (live) setName(courses.find(c => c.id === id)?.name || '');
    }).catch(() => {});
    load();
    window.addEventListener('materials-changed', load); // also fired after a rename
    return () => { live = false; window.removeEventListener('materials-changed', load); };
  }, [id]);
  const reviewing = !!useMatch('/c/:id/review');
  return <nav className='sidebar course-nav' aria-label='Course navigation'>
    <div className='course-context'>
      <Link to='/'><ArrowLeft aria-hidden/>All courses</Link>
      <strong title={name}>{name || 'Course'}</strong>
    </div>
    <NavLink to={root} end><CalendarDays/>Today</NavLink>
    <NavLink to={`${root}/learn`} end><BookOpen/>Learn</NavLink>
    <NavLink to={`${root}/practice`} className={({isActive}) => isActive || reviewing ? 'active' : ''}><Target/>Practice</NavLink>
    <NavLink to={`${root}/progress`}><ChartNoAxesColumn/>Progress</NavLink>
    <NavLink to={`${root}/upload`} className={({isActive}) => `nav-setup ${isActive ? 'active' : ''}`}><FolderOpen/>Materials</NavLink>
  </nav>;
}

// The study plan used to live at /today; the course home now shows it.
function TodayRedirect() {
  const { search } = useLocation();
  const id = useMatch('/c/:id/*')?.params.id || '';
  return <Navigate replace to={{ pathname: `/c/${encodeURIComponent(id)}`, search }} />;
}

function LegacySection({ section }: { section: string }) {
  const { search, hash } = useLocation();
  const params = new URLSearchParams(search);
  const id = params.get('course');
  params.delete('course');
  if (!id || !/^[a-zA-Z0-9_-]+$/.test(id)) return <Navigate replace to='/' />;
  return <Navigate replace to={{ pathname: `/c/${id}/${section}`, search: params.toString(), hash }} />;
}

export function App() {
  const loc = useLocation();
  const wide = /\/(learn|paper|bank|gen|session)\//.test(loc.pathname);
  const [dark, setDark] = useState(document.documentElement.dataset.theme === 'dark');
  const toggle = () => {
    const theme = dark ? 'light' : 'dark';
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem('course-theme', theme); } catch { /* Session only. */ }
    setDark(!dark);
  };
  const mode = dark ? 'Switch to light mode' : 'Switch to dark mode';
  const courseId = useMatch('/c/:id/*')?.params.id;
  return (
    <div className={`app ${wide ? 'wide' : ''}`}>
      <header className="topbar">
        <Link to="/" className="brand"><GraduationCap size={32} aria-hidden />Course Tutor</Link>
        <span className="spacer" />
        <MaterialActivity />
        <StatusChip />
        <button className="theme-switch" title={mode} aria-label={mode} onClick={toggle}>
          {dark ? <Sun size={19} /> : <Moon size={19} />}
        </button>
        <Link to="/settings" className="iconbtn" aria-label="Settings" title="Settings"><Settings size={19}/></Link>
      </header>
      <div className="workspace">
      {!wide && courseId && <CourseNav key={courseId} id={courseId} />}
      <main className="main">
        <Suspense fallback={<div className="page"><div className="skeleton" style={{ height: 300 }} /></div>}>
        <Routes>
          <Route path='/c/:id/today' element={<TodayRedirect />} />
          <Route path='/c/:id/session/:sid' element={<SessionRunner key={loc.pathname} />} />
          <Route path="/" element={<Home />} />
          {['today','practice','materials','progress','review'].map(section =>
            <Route key={section} path={`/${section}`} element={<LegacySection section={section === 'materials' ? 'upload' : section} />} />)}
          <Route path='/c/:id/progress' element={<EvidencePage key={loc.pathname} />} />
          <Route path='/c/:id/review' element={<EvidencePage key={loc.pathname} review />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/c/:id" element={<Today key={loc.pathname} />} />
          <Route path="/c/:id/learn" element={<CoursePage key={loc.pathname} />} />
          <Route path="/c/:id/upload" element={<UploadPage key={loc.pathname} />} />
          <Route path="/c/:id/learn/:subId" element={<LearnPage key={loc.pathname} />} />
          <Route path="/c/:id/practice" element={<PracticePage key={loc.pathname + loc.search} />} />
          <Route path="/c/:id/paper/:docId" element={<SetRunner mode="paper" />} />
          <Route path="/c/:id/bank/:chapterId" element={<SetRunner mode="bank" />} />
          <Route path="/c/:id/gen/:chapterId" element={<GenRunner key={loc.pathname + loc.search} />} />
          <Route path="*" element={<div className="page"><h1>Not found</h1><Link to="/">Home</Link></div>} />
        </Routes>
        </Suspense>
      </main>
      </div>
    </div>
  );
}
