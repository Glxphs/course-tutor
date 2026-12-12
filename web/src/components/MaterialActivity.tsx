import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Activity, CheckCircle2, CircleAlert, X } from 'lucide-react';
import { courseTasks, fileProgress, materialBusy, resumeAnalyses, useMaterials } from '../lib/materialTasks';
import { ProgressBar } from './Common';
import { AnalysisStatus } from './AnalysisStatus';
import { api, cancelJob } from '../lib/api';

const labels:Record<string,string> = {lesson:'Lesson',quiz:'Quick quiz',tutorial:'Tutorial',revision:'Revision sheet',buildSet:'Practice set',markSet:'Marking',grade:'Grading',generate:'Question',challenge:'Grade review',transcribe:'Handwriting',hint:'Hint'};
type Task = {id:string;name:string;type:string;target:string;status:'running'|'done'|'error';message?:string;startedAt:number;finishedAt?:number;cancellable?:boolean;automatic?:boolean};
function taskAction(task: Task) {
  if (task.target.includes('/session/')) {
    const params = new URLSearchParams(task.target.split('?')[1]);
    const question = params.get('question'), part = params.get('part');
    if (!question) return 'View session';
    const action = task.type === 'hint' ? 'View hint' : task.status === 'done' ? 'View feedback' : 'View question';
    return `${action} for Q${question}${part ? `, part ${part}` : ''}`;
  }
  if (task.target.startsWith('/review')) return 'View review';
  if (!task.target.includes('/learn/')) return 'View practice';
  if (task.type === 'quiz') return 'Open check';
  if (task.type === 'hint') {
    const part = new URLSearchParams(task.target.split('?')[1]).get('part');
    return part ? `View hint for part ${part}` : 'View hint';
  }
  if (task.type === 'grade') return task.status === 'done' ? 'View feedback' : 'View exercise';
  return 'View lesson';
}
function useStudyActivity() {
  const [list,setList]=useState<Task[]>([]);
  const [dismissed,setDismissed]=useState<string[]>(()=>{
    try {return JSON.parse(sessionStorage.getItem('dismissed-tasks') || '[]');} catch {return [];}
  });
  useEffect(()=>{
    let timer:number, version=0;
    const refresh=async()=>{
      const request=++version;
      clearTimeout(timer);
      let interval=12000;
      try {
        const rows=await api.get<Task[]>('/api/study-activity');
        if (request!==version) return;
        setList(rows);
        if (rows.some(row=>row.status==='running')) interval=2000;
      } catch { /* reconnect when the server returns */ }
      if (version===request) timer=window.setTimeout(refresh,interval);
    };
    void refresh();
    window.addEventListener('study-job',refresh);
    window.addEventListener('focus',refresh);
    return ()=>{version++;clearTimeout(timer);window.removeEventListener('study-job',refresh);window.removeEventListener('focus',refresh);};
  },[]);
  const dismiss=(id:string)=>{
    const ids=[...dismissed,id].slice(-200);
    setDismissed(ids);
    try {sessionStorage.setItem('dismissed-tasks',JSON.stringify(ids));} catch { /* private browser */ }
  };
  // Preparation the app started by itself shows while it runs (so it can be stopped), but a failure stays
  // on the lesson that needs it instead of raising an alert for work the student never asked for.
  return {tasks:list.filter(t=>!dismissed.includes(t.id) && !(t.automatic && t.status==='error')),dismiss};
}

export function MaterialActivity() {
  const states = useMaterials();
  const {tasks,dismiss}=useStudyActivity();
  const active=tasks.filter(t=>t.status==='running');
  const entries = Object.values(states).filter(s => materialBusy(s) || s.pending.length || s.result);
  const running = entries.filter(materialBusy);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const location = useLocation();
  useEffect(() => { setOpen(false); }, [location]);
  useEffect(() => { resumeAnalyses().catch(() => {}); }, []);
  const warn = entries.some(s => s.pending.length || s.scanning || s.uploading);
  useEffect(() => {
    if (!warn) return;
    const before = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', before);
    return () => window.removeEventListener('beforeunload', before);
  }, [warn]);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); trigger.current?.focus(); } };
    document.addEventListener('pointerdown',away);
    document.addEventListener('keydown',escape);
    return () => { document.removeEventListener('pointerdown',away); document.removeEventListener('keydown',escape); };
  }, [open]);
  if (!entries.length && !tasks.length) return null;
  const first = running[0];
  const error = entries.some(s => s.result === 'error') || tasks.some(t=>t.status==='error');
  const queued = entries.some(s => s.pending.length);
  const count=running.length+active.length;
  const title = count > 1 ? count + ' active tasks' : active.length ? labels[active[0].type] : first?.uploading ? 'Uploading ' + Math.floor(fileProgress(first.pending)) + '%'
    : first?.job ? 'Analysing' : first?.scanning ? 'Checking files' : error ? 'Needs attention' : queued ? 'Files queued' : 'Complete';
  const Glyph = error ? CircleAlert : queued ? Activity : CheckCircle2;
  return <div className="material-activity" ref={box}>
    <button className="activity-toggle" ref={trigger} aria-label={'Background tasks: ' + title} title={title} aria-expanded={open} onClick={() => setOpen(!open)}>
      {count ? <span className="spinner" /> : <Glyph size={18} />}<span>{title}</span>
    </button>
    {open && <section className="activity-menu" aria-label="Background tasks">
      <div className="row"><strong>Background tasks</strong><span className="spacer" /><button className="iconbtn" aria-label="Close tasks" title="Close tasks" onClick={() => setOpen(false)}><X size={18} /></button></div>
      {tasks.map(t=><article key={t.id}>
        <div className="row"><strong>{labels[t.type]} · {t.name}</strong><span className="spacer" />
          {t.status==='running' && t.cancellable && <button className="btn small" aria-label={`Stop ${labels[t.type]}`} onClick={()=>cancelJob(t.id).then(()=>window.dispatchEvent(new Event('study-job'))).catch(()=>{})}>Stop</button>}
          {t.status!=='running' && <button className="iconbtn" title="Dismiss" aria-label={`Dismiss ${labels[t.type]}`} onClick={()=>dismiss(t.id)}><X size={16}/></button>}</div>
        <p className={t.status==='error'?'err':'muted'}>{t.status==='done' ? 'Complete' : t.message || (t.status==='error'?'Failed':'Working…')} · {Math.max(0,Math.floor(((t.finishedAt || Date.now())-t.startedAt)/1000))}s</p>
        <Link to={t.target} onClick={()=>setOpen(false)}>{taskAction(t)}</Link>
      </article>)}
      {entries.map(s => {
        const upload = s.pending.find(p => p.state === 'processing');
        return <article key={s.id}>
          <div className="row"><strong>{s.name}</strong><span className="spacer" />
            {!materialBusy(s) && !s.pending.length && <button className="iconbtn" aria-label={'Dismiss ' + s.name} title="Dismiss" onClick={() => { courseTasks(s.id).set({result:undefined}); if(entries.length === 1) setOpen(false); }}><X size={16} /></button>}
          </div>
          {s.job ? <AnalysisStatus job={s.job}/>
          : s.uploading ? <><p>Uploading {s.pending.filter(p=>p.state==='done').length} of {s.pending.length}</p>
            <ProgressBar label="Upload progress" value={fileProgress(s.pending)} />
            {upload && <p className="muted small">{upload.path}{upload.total > 0 && ' · Page ' + upload.done + '/' + upload.total}</p>}</>
          : <p role="status">{s.scanning ? s.checking ? 'Checking files ' + s.checked + '/' + s.checking : 'Reading folder…' : s.error?.message || s.notice || s.pending.length + ' queued'}</p>}
          <Link to={'/c/' + s.id + (s.result === 'analysed' ? '/learn?analysed=1' : '/upload')} onClick={() => setOpen(false)}>{s.result === 'analysed' ? 'View course' : 'View materials'}</Link>
        </article>;
      })}
    </section>}
  </div>;
}
