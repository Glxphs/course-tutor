import { useEffect, useLayoutEffect, useMemo, useRef, useState, ReactNode } from 'react';
import { renderMarkdown } from '../lib/math';
import { JobEvent } from '../lib/api';
import { Icon } from './Icon';
import { Activity, ChevronDown, FileText, History, Search } from 'lucide-react';

export function MathMarkdown({ text, courseId, className = '' }: { text: string; courseId?: string; className?: string }) {
  const root = useRef<HTMLDivElement>(null);
  const content = useMemo(() => ({ __html: renderMarkdown(text, courseId) }), [text, courseId]);
  useLayoutEffect(() => {
    // Add controls only after sanitization. Markdown itself cannot create buttons.
    const bars: HTMLElement[] = [];
    for (const code of root.current!.querySelectorAll<HTMLElement>('pre > code')) {
      const lang = code.className.match(/language-([^\s]+)/)?.[1] || 'code';
      const bar = document.createElement('div');
      bar.className = 'code-bar';
      bar.textContent = lang;
      const copy = document.createElement('button');
      copy.type = 'button';
      copy.textContent = 'Copy code';
      copy.onclick = async () => {
        try {
          await navigator.clipboard.writeText(code.textContent || '');
          copy.textContent = 'Copied';
        } catch {
          window.getSelection()?.selectAllChildren(code);
          copy.textContent = 'Code selected';
        }
        setTimeout(() => { copy.textContent = 'Copy code'; }, 1800);
      };
      bar.append(copy);
      code.before(bar);
      bars.push(bar);
    }
    return () => bars.forEach(bar => bar.remove());
  }, [content]);
  return <div className={`prose ${className}`} ref={root} dangerouslySetInnerHTML={content} />;
}

export function ProgressBar({ value, label }: { value: number; label?: string }) {
  const v = Math.max(0, Math.min(100, Math.round(value)));
  return (
    <div className="pbar" role="progressbar" aria-valuenow={v} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
      <div className="pbar-fill" style={{ width: `${v}%` }} />
    </div>
  );
}

const ERROR_HELP: Record<string, string> = {
  not_logged_in: 'Sign in to the selected engine in Settings.',
  usage_limit: 'The usage limit was reached. Try again later.',
  local_limit: 'AI requests are paused by your settings.',
  timeout: 'The tutor took too long to respond.',
  not_found: 'The requested resource could not be found.',
  schema: 'The tutor returned an unexpected answer format.',
  cancelled: 'Stopped.',
};

export function ErrorBox({ error, onRetry }: { error: { message: string; kind?: string } | null; onRetry?: () => void }) {
  if (!error) return null;
  return (
    <div className="errorbox" role="alert">
      <div>
        <strong>{ERROR_HELP[error.kind || ''] || 'Something went wrong.'}</strong>
        <div className="muted small">{error.message}</div>
      </div>
      {onRetry && <button className="btn" onClick={onRetry}><Icon name="refresh" size={16} /> Retry</button>}
    </div>
  );
}

function duration(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return seconds < 60 ? seconds + 's' : Math.floor(seconds / 60) + 'm ' + seconds % 60 + 's';
}

export function JobStatus({ events, label, startedAt, courseId, streamChat = false }: { events: JobEvent[]; label: string; startedAt?: number; courseId?: string; streamChat?: boolean }) {
  const [now, setNow] = useState(Date.now);
  const [open, setOpen] = useState(false);
  const mounted = useRef(now);
  const history = useRef<HTMLOListElement>(null);
  const end = events.find(e => e.type === 'done' || e.type === 'error');
  const start = events[0]?.startedAt ?? startedAt ?? events[0]?.t ?? mounted.current;
  const steps = events.filter(e => e.msg);
  const last = steps.at(-1);
  const draft = streamChat ? events.find(e => e.type === 'text')?.text : undefined;
  const elapsed = duration((end?.t ?? now) - start);
  const thinking = steps.reduce((sum,e) => sum + (e.thinkingMs ?? 0), 0) + (last?.thinking && !end ? Math.max(0, now - (last.t ?? now)) : 0);
  const step = last?.thinkingMs != null ? 'Preparing the response' : last?.msg;
  useEffect(() => {
    if (end) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [end]);
  useLayoutEffect(() => {
    const log = history.current;
    if (log && !end) log.scrollTop = log.scrollHeight;
  }, [steps.length, open, end]);
  return <div className={'jobstatus' + (end ? ' finished' : '')}>
    <div className="job-activity">
      <button type="button" className="job-summary" aria-expanded={open} onClick={() => setOpen(!open)}>
        {end ? <History size={16} /> : <span className="spinner" aria-hidden />}
        <span className="job-heading">
          <span>{end?.type === 'error' ? 'Stopped' : label}</span>
          {!end && <span className="job-current" role="status">{step || (draft ? 'Writing' : 'Starting…')}</span>}
        </span>
        <span className="job-time"><span>{elapsed}{!end && ' elapsed'}</span>
          {(thinking > 0 || last?.thinking) && <small>{thinking > 0 && thinking < 1000 ? '<1s' : duration(thinking)} thinking</small>}
        </span>
        <ChevronDown size={16} className="job-arrow" />
      </button>
      {open && <ol className="job-steps" ref={history} aria-label="Activity history">
        {steps.map((e,i) => <li key={i}>
          <span>{duration((e.t ?? start) - start)}</span>
          {e.source ? <FileText size={15} /> : e.type === 'tool' ? <Search size={15} /> : <Activity size={15} />}
          <span>{e.thinkingMs != null ? 'Thought for ' + (e.thinkingMs < 1000 ? '<1s' : duration(e.thinkingMs)) : e.msg}</span>
        </li>)}
        {!steps.length && <li>Starting…</li>}
      </ol>}
    </div>
    {!end && draft && <div className="live-draft msg assistant" aria-busy="true"><MathMarkdown text={draft} courseId={courseId} /></div>}
  </div>;
}

export function Empty({ title, children, icon = 'book' }: { title: string; children?: ReactNode; icon?: string }) {
  return (
    <div className="empty">
      <div className="empty-icon"><Icon name={icon} size={28} /></div>
      <h3>{title}</h3>
      {children}
    </div>
  );
}

export function pct(n: number | null | undefined) { return n == null ? '—' : `${Math.round(n)}%`; }
