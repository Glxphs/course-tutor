import { useEffect, useState } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useLocation, useMatch } from 'react-router-dom';
import { api } from './lib/api';
import { BookOpen, ChartNoAxesColumn, FolderOpen, GraduationCap, Moon, Settings, Sun, Target } from 'lucide-react';
import { Home } from './pages/Home';
import { CoursePage } from './pages/Course';
import { MaterialActivity } from './components/MaterialActivity';
import { UploadPage } from './pages/Upload';
import { LearnPage } from './pages/Learn';
import { PracticePage } from './pages/Practice';
import { SetRunner } from './pages/SetRunner';
import { GenRunner } from './pages/GenRunner';
import { SettingsPage } from './pages/Settings';

type Status = { ok: boolean; message: string; kind?: string; checking?: boolean; name?: string; localOnly?: boolean };

import { SessionRunner } from './pages/SessionRunner';
import { EvidencePage } from './pages/Evidence';
import { ArrowLeft, CalendarDays, NotebookTabs } from 'lucide-react';
import { Today } from './pages/Today';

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
  return (
    <Link to="/settings" className={`status-chip ${state}`} title={s?.message}>
      <span className="dot" /> {state === 'wait' ? 'Connecting…' : state === 'ok' ? `${s?.name || 'AI'} ${s?.localOnly ? 'installed' : 'connected'}` : s?.kind === 'not_logged_in' ? 'Sign in to tutor' : 'Tutor offline'}
    </Link>
  );
}

function CourseNav({ id }: { id: string }) {
  const root = `/c/${encodeURIComponent(id)}`;
  const [name, setName] = useState('');
  useEffect(() => {
    let live = true;
    api.get<{id:string; name:string}[]>('/api/courses').then(courses => {
      if (live) setName(courses.find(c => c.id === id)?.name || '');
    }).catch(() => {});
    return () => { live = false; };
  }, [id]);
  return <nav className='sidebar course-nav' aria-label='Course navigation'>
    <div className='course-context'>
      <Link to='/'><ArrowLeft aria-hidden/>All courses</Link>
      <strong title={name}>{name || 'Course'}</strong>
    </div>
    <NavLink to={root} end><BookOpen/>Learn</NavLink>
    <NavLink to={`${root}/practice`}><Target/>Practice</NavLink>
    <NavLink to={`${root}/upload`}><FolderOpen/>Materials</NavLink>
    <NavLink to={`${root}/today`}><CalendarDays/>Today</NavLink>
    <NavLink to={`${root}/review`}><NotebookTabs/>Review</NavLink>
    <NavLink to={`${root}/progress`}><ChartNoAxesColumn/>Progress</NavLink>
  </nav>;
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
  const mode = dark ? 'Light mode' : 'Dark mode';
  const courseId = useMatch('/c/:id/*')?.params.id;
  return (
    <div className={`app ${wide ? 'wide' : ''}`}>
      <header className="topbar">
        <Link to="/" className="brand"><GraduationCap size={32} aria-hidden />Course Tutor</Link>
        <span className="spacer" />
        <MaterialActivity />
        <StatusChip />
        <button className="theme-switch" title={mode} aria-label={mode} onClick={toggle}>
          {dark ? <Sun size={19} /> : <Moon size={19} />}<span>{mode}</span>
        </button>
        <Link to="/settings" className="iconbtn" aria-label="Settings" title="Settings"><Settings size={19}/></Link>
      </header>
      <div className="workspace">
      {!wide && courseId && <CourseNav key={courseId} id={courseId} />}
      <main className="main">
        <Routes>
          <Route path='/c/:id/today' element={<Today key={loc.pathname} />} />
          <Route path='/c/:id/session/:sid' element={<SessionRunner key={loc.pathname} />} />
          <Route path="/" element={<Home />} />
          {['today','practice','materials','progress','review'].map(section =>
            <Route key={section} path={`/${section}`} element={<LegacySection section={section === 'materials' ? 'upload' : section} />} />)}
          <Route path='/c/:id/progress' element={<EvidencePage key={loc.pathname} />} />
          <Route path='/c/:id/review' element={<EvidencePage key={loc.pathname} review />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/c/:id" element={<CoursePage key={loc.pathname} />} />
          <Route path="/c/:id/upload" element={<UploadPage key={loc.pathname} />} />
          <Route path="/c/:id/learn/:subId" element={<LearnPage key={loc.pathname} />} />
          <Route path="/c/:id/practice" element={<PracticePage key={loc.pathname + loc.search} />} />
          <Route path="/c/:id/paper/:docId" element={<SetRunner mode="paper" />} />
          <Route path="/c/:id/bank/:chapterId" element={<SetRunner mode="bank" />} />
          <Route path="/c/:id/gen/:chapterId" element={<GenRunner key={loc.pathname + loc.search} />} />
          <Route path="*" element={<div className="page"><h1>Not found</h1><Link to="/">Home</Link></div>} />
        </Routes>
      </main>
      </div>
    </div>
  );
}
