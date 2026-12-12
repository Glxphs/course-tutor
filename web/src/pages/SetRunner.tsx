// Runs a set of bank questions: a full past paper (mode "paper") or all past questions on a topic (mode "bank").
import { useEffect, useMemo, useRef, useState } from 'react';
import { activeDoc, sheetTemplate } from '../lib/answers';
import { readDraft } from '../lib/drafts';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api, enc, JobEvent, startAndFollow, updateJob } from '../lib/api';
import { exportPNGs, InkDoc, isEmptyDoc, loadTemplate } from '../lib/ink';
import { CourseBundle, rememberLast } from '../lib/types';
import { Empty, ErrorBox, JobStatus, pct } from '../components/Common';
import { Grade, WorkArea } from '../components/WorkArea';
import { Icon } from '../components/Icon';

type BankQ = { ref: string; id: string; title: string; qNo: string; part: string; marks: number | null; difficulty: number | null; progress: { bestPct: number; lastPct: number } | null };
type Paper = { docId: string; title: string; year: number | null; durationMinutes: number | null; instructions: string; totalMarks: number };

function Timer({ minutes, storageKey }: { minutes: number; storageKey: string }) {
  const [start] = useState(() => { try { const v = Number(sessionStorage.getItem(storageKey)); if (v) return v; const n = Date.now(); sessionStorage.setItem(storageKey, String(n)); return n; } catch { return Date.now(); } });
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(i); }, []);
  const left = Math.round(minutes * 60 - (now - start) / 1000);
  const a = Math.abs(left);
  const s = `${left < 0 ? '+' : ''}${Math.floor(a / 3600) ? `${Math.floor(a / 3600)}:` : ''}${String(Math.floor((a % 3600) / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`;
  return <span className={`timer ${left < 0 ? 'over' : left < 300 ? 'low' : ''}`} title={left < 0 ? 'Over time' : 'Time remaining'}><Icon name="clock" size={16} /> {s}</span>;
}

export function SetRunner({ mode }: { mode: 'paper' | 'bank' }) {
  const { id, docId, chapterId } = useParams() as { id: string; docId?: string; chapterId?: string };
  const [sp] = useSearchParams();
  const sub = sp.get('sub') || '';
  const [qs, setQs] = useState<BankQ[] | null>(null);
  const [paper, setPaper] = useState<Paper | null>(null);
  const [b, setB] = useState<CourseBundle | null>(null);
  const [i, setI] = useState(0);
  const [hints, setHints] = useState(mode === 'bank');
  const [timed, setTimed] = useState(() => { try { return mode === 'paper' && !!sessionStorage.getItem(`timer-${id}-${docId}`); } catch { return false; } });
  const [results, setResults] = useState<Record<string, number>>({});
  const [activity, setActivity] = useState<JobEvent[]>([]);
  const [bulk, setBulk] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<any>(null);
  const storageKey = `timer-${id}-${docId}`;

  useEffect(() => {
    api.get<CourseBundle>(`/api/courses/${id}`).then(setB).catch(setError);
    const q = mode === 'paper' ? `docId=${enc(docId!)}` : sub ? `subtopicId=${enc(sub)}` : `chapterId=${enc(chapterId!)}`;
    api.get<BankQ[]>(`/api/courses/${id}/bank?${q}`).then((list) => {
      setQs(list);
      const r: Record<string, number> = {};
      list.forEach((x) => { if (x.progress) r[x.ref] = x.progress.lastPct; });
      setResults(r);
      const firstUndone = list.findIndex((x) => !x.progress);
      if (mode === 'bank' && firstUndone > 0) setI(firstUndone);
    }).catch(setError);
    if (mode === 'paper') api.get<Paper[]>(`/api/courses/${id}/papers`).then((ps) => setPaper(ps.find((p) => p.docId === docId) || null)).catch(setError);
  }, [id, docId, chapterId, sub, mode]);

  const chapter = b?.topics?.chapters.find((c) => c.id === chapterId);
  const title = mode === 'paper' ? `${paper?.title || 'Past paper'}${paper?.year ? ` (${paper.year})` : ''}` : `Past questions: ${sub ? chapter?.subtopics.find((s) => s.id === sub)?.title : chapter?.title || ''}`;
  // Prepare the next problem's printed answer space in the background (cached on the server after the first time).
  useEffect(() => {
    if (!qs) return;
    const cur = qs[i];
    const next = qs.slice(i + 1).find((x) => x.qNo !== cur?.qNo || !cur);
    if (next) api.post(`/api/courses/${id}/items/${enc(next.ref)}/template`, {}).catch(() => {});
  }, [qs, i]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (b && (paper || mode === 'bank')) rememberLast(id, location.pathname + location.search, title); }, [b, paper]); // eslint-disable-line react-hooks/exhaustive-deps

  const total = useMemo(() => {
    if (!qs) return null;
    let got = 0; let max = 0;
    for (const q of qs) if (results[q.ref] != null) { got += results[q.ref] * (q.marks || 1); max += q.marks || 1; }
    return { got, max };
  }, [qs, results]);

  const flushRef = useRef<(() => Promise<void>) | null>(null);
  if (!qs) return <div className="page">{error ? <ErrorBox error={error} onRetry={() => location.reload()} /> : <div className="skeleton" style={{ height: 300 }} />}</div>;
  if (!qs.length) return <div className="page"><Empty title="No questions found"><Link to={`/c/${id}/practice`}>Back to practice</Link></Empty></div>;
  const q = qs[Math.min(i, qs.length - 1)];

  const onGraded = (g: Grade) => setResults((r) => ({ ...r, [q.ref]: g.maxMarks ? g.marksAwarded / g.maxMarks : 0 }));

  // Only the selected mode counts as an answer, even if another draft has ink.
  const submitAll = async () => {
    const todo: { q: BankQ; d: InkDoc; sheet: boolean }[] = [];
    setBulk({ done: 0, total: 0 });
    try {
      await flushRef.current?.();
      for (const x of qs) {
        if (results[x.ref] != null) continue;
        const draft = await readDraft(`/api/courses/${id}/items/${enc(x.ref)}`);
        if (!draft) continue;
        const d = activeDoc(draft);
        if (!isEmptyDoc(d)) todo.push({ q: x, d, sheet: !draft.answers || draft.answers.mode === 'sheet' });
      }
    } catch (e: any) { setError(e); return; }
    finally { setBulk(null); }
    if (!todo.length) { alert('No unmarked answers found.'); return; }
    if (!confirm(`Mark ${todo.length} answer(s) now? This runs one after another and may take a few minutes.`)) return;
    setBulk({ done: 0, total: todo.length }); setError(null);
    for (const [k, t] of todo.entries()) {
      setActivity([]);
      try {
        const it = t.sheet ? await api.get<{ answerTemplateSvg?: string; promptMd: string }>(`/api/courses/${id}/items/${enc(t.q.ref)}`) : null;
        const tpl = await loadTemplate(it?.answerTemplateSvg || sheetTemplate(it?.promptMd || ''));
        const g = await startAndFollow<Grade>(api.post(`/api/courses/${id}/items/${enc(t.q.ref)}/submit`, { images: exportPNGs(t.d, 1.25, 1400, tpl), strokes: t.d }), e => setActivity(x => updateJob(x,e)));
        setResults((r) => ({ ...r, [t.q.ref]: g.maxMarks ? g.marksAwarded / g.maxMarks : 0 }));
      } catch (e: any) { setError({ message: `${t.q.title}: ${e.message}`, kind: e.kind }); break; }
      setBulk({ done: k + 1, total: todo.length });
    }
    setBulk(null);
  };

  const heading = (
    <div className="runner-head">
      <div className="crumbs"><Link to={`/c/${id}`}>{b?.course.name || 'Course'}</Link> / <Link to={`/c/${id}/practice`}>Practice</Link></div>
      <div className="runner-title">
        <h1>{title}</h1>
        <span className="spacer" />
        {mode === 'paper' && paper?.durationMinutes && (timed ? <Timer minutes={paper.durationMinutes} storageKey={storageKey} /> : <button className="btn ghost" onClick={() => setTimed(true)}><Icon name="clock" size={16} /> Start {paper.durationMinutes}-min timer</button>)}
        {timed && <button className="linkbtn" onClick={() => { if (confirm('Reset the paper timer? Your answers will be kept.')) { try { sessionStorage.removeItem(storageKey); } catch {} setTimed(false); } }}>Reset timer</button>}
      </div>
      {mode === 'paper' && paper?.instructions && i === 0 && <p className="muted small rubric">{paper.instructions}</p>}
      <nav className="qnav" aria-label="Questions">
        {qs.map((x, k) => (
          <button key={x.ref} className={`qbtn ${k === i ? 'on' : ''} ${results[x.ref] != null ? (results[x.ref] >= 0.7 ? 'good' : results[x.ref] >= 0.4 ? 'mid' : 'low') : ''}`} onClick={() => setI(k)} title={x.title}>
            {mode === 'paper' ? `${x.qNo}${x.part ? x.part : ''}` : k + 1}
          </button>
        ))}
      </nav>
      <div className="runner-tools">
        <label className="check"><input type="checkbox" checked={hints} onChange={(e) => setHints(e.target.checked)} /> <span>Allow hints{mode === 'paper' ? ' (off = exam conditions)' : ''}</span></label>
        <span className="spacer" />
        {total && total.max > 0 && <span className="muted small">Marked so far: {Math.round(total.got * 10) / 10}/{total.max} ({pct((total.got / total.max) * 100)})</span>}
        {mode === 'paper' && <button className="btn" onClick={submitAll} disabled={!!bulk}>{bulk ? bulk.total ? `Marking ${bulk.done}/${bulk.total}…` : 'Checking answers…' : 'Mark all answers'}</button>}
      </div>
      {!!bulk?.total && <JobStatus key={bulk.done} events={activity} label={'Marking answer ' + (bulk.done + 1) + ' of ' + bulk.total} />}
      <ErrorBox error={error} />
    </div>
  );

  return (
    <WorkArea
      key={q.ref}
      flushRef={flushRef}
      marking={!!bulk}
      courseId={id}
      itemRef={q.ref}
      heading={heading}
      allowHints={hints}
      exam={mode === 'paper' && timed}
      showChat={mode === 'bank'}
      onGraded={onGraded}
      footer={() => (
        <div className="next-box">
          <button className="btn" disabled={i === 0} onClick={() => setI(i - 1)}><Icon name="chevronLeft" size={16} /> Previous</button>
          <span className="muted small">Question {i + 1} of {qs.length}</span>
          {i < qs.length - 1 ? <button className="btn primary" onClick={() => setI(i + 1)}>Next question <Icon name="chevronRight" size={16} /></button> : <Link className="btn primary" to={`/c/${id}/practice`}>Finish</Link>}
        </div>
      )}
    />
  );
}
