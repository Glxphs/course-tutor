import { useEffect, useRef, useState } from 'react';
import { ChevronRight, MessageSquareText, Send, X } from 'lucide-react';
import { api, JobEvent, startAndFollow, updateJob } from '../lib/api';
import { ErrorBox, JobStatus, MathMarkdown } from './Common';
import type { Grade } from './WorkArea';

export type Challenge = {
  original: Pick<Grade, 'marksAwarded' | 'criteria' | 'feedbackMd'>;
  reason: string; explanation: string; at: string;
};

export function GradeReview({ course, attempt, score, max, review, onReviewed }: {
  course: string; attempt: string; score: number; max: number; review?: Challenge; onReviewed: (g: Grade) => void;
}) {
  const [reason,setReason] = useState('');
  const [busy,setBusy] = useState(false);
  const [events,setEvents] = useState<JobEvent[]>([]);
  const [error,setError] = useState<Error | null>(null);
  const request = async () => {
    if (busy || !reason.trim()) return;
    setBusy(true); setError(null); setEvents([]);
    try {
      const result = await startAndFollow<Grade>(api.post(`/api/courses/${course}/evidence/${attempt}/challenge`, { reason }), e => setEvents(prev => updateJob(prev,e)));
      onReviewed(result);
    } catch (e:any) { setError(e); } finally { setBusy(false); }
  };
  if (review) return <section className='grade-comparison'>
    <div className='row'><strong>Grade review</strong><span className='spacer' />Original {review.original.marksAwarded}/{max} · Reviewed {score}/{max}</div>
    <MathMarkdown text={review.explanation} courseId={course} />
    <details><summary>Original feedback</summary>
      <p>{review.reason}</p><MathMarkdown text={review.original.feedbackMd} courseId={course} />
      {review.original.criteria?.map((c,i) => <div key={i}><strong>{c.awarded}/{c.max}</strong><MathMarkdown text={`${c.point}: ${c.comment}`} courseId={course} /></div>)}
    </details>
  </section>;
  return <details className='grade-challenge'>
    <summary><MessageSquareText size={16} />Challenge grade</summary>
    <form onSubmit={e => {e.preventDefault(); void request();}}>
      <label>Which marks should be reconsidered, and why?
        <textarea required rows={3} maxLength={4000} value={reason} disabled={busy} onChange={e => setReason(e.target.value)} />
      </label>
      <div className='row'><span className='muted small'>The reviewed score may go up or down.</span><span className='spacer' />
        <button className='btn' disabled={busy || !reason.trim()}><Send size={15} />Request review</button>
      </div>
    </form>
    {busy && <JobStatus events={events} label='Reviewing the original submission…' courseId={course} />}
    <ErrorBox error={error} onRetry={request} />
  </details>;
}

export type MissingAnswer = {index:number; label:string; detail:string};

export function AnswerCheckDialog({missing, checkingWriting, cancel, jump, proceed}: {
  missing:MissingAnswer[]; checkingWriting:boolean; cancel:()=>void; jump:(index:number)=>void; proceed:()=>void;
}) {
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const dialog=ref.current!;
    dialog.showModal();
    return ()=>dialog.close();
  },[]);
  return <dialog ref={ref} className='answer-check' onCancel={cancel} aria-labelledby='answer-check-title'>
    <div className='row'>
      <h2 id='answer-check-title'>{missing.length?'Unfinished answers':'Your answer is blank'}</h2>
      <span className='spacer'/>
      <button type='button' className='iconbtn' title='Close' aria-label='Close' onClick={cancel}><X size={18}/></button>
    </div>
    {missing.length>0 && <ul>{missing.map(p=><li key={p.index}>
      <button type='button' onClick={()=>jump(p.index)}>
        <strong>Part {p.label}</strong><span className='spacer'/><span className='muted'>{p.detail}</span>
        <ChevronRight size={16} aria-hidden/>
      </button>
    </li>)}</ul>}
    <p className='muted small'>{checkingWriting?'Checking your handwriting uses an AI request.':'Grading uses an AI request.'}</p>
    <div className='answer-check-actions'>
      <button type='button' className='btn primary' onClick={cancel}>Keep working</button>
      <button type='button' className='btn ghost' onClick={proceed}>{checkingWriting?'Check anyway':'Submit anyway'}</button>
    </div>
  </dialog>;
}

export function TranscriptionDialog({ images, initial, confirm, cancel }: {
  images: string[]; initial: string; confirm: (text:string) => void; cancel: () => void;
}) {
  const [text,setText] = useState(initial);
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog className='transcript-dialog' ref={ref} aria-labelledby='transcript-heading' onCancel={cancel}>
    <div className='row'><h2 id='transcript-heading'>Check handwriting</h2><span className='spacer' /><button className='iconbtn' title='Cancel' onClick={cancel}><X size={18} /></button></div>
    <div className='transcript-panes'>
      <div>{images.map((src,i) => <img src={src} alt={`Your answer, page ${i+1}`} key={i} />)}</div>
      <textarea aria-label='Transcription' maxLength={40000} value={text} onChange={e => setText(e.target.value)} />
    </div>
    <div className='row'><button className='btn ghost' onClick={cancel}>Back to answer</button><span className='spacer' />
      <button className='btn primary' disabled={!text.trim()} onClick={() => confirm(text)}>Confirm and mark</button></div>
  </dialog>;
}
