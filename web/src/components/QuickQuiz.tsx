import { useEffect, useId, useRef, useState } from 'react';
import { ArrowRight, CheckCircle2, CircleX, RotateCcw, RefreshCw, ExternalLink } from 'lucide-react';
import { api, followJob, JobEvent, updateJob } from '../lib/api';
import { ErrorBox, JobStatus, MathMarkdown } from './Common';
import { quizNumber } from '../lib/quizNumber.js';
import { setFocus } from '../lib/tutorFocus';

type Feedback = {
  answer: string | number[]; right: boolean; confidence: string; explanation: string;
  reasons?: string[]; correct?: number[]; value?: number; tolerance?: number;
};
export type Question = {
  kind: 'single' | 'multiple' | 'boolean' | 'number'; options: string[]; promptMd: string;
  source: { docId: string; page: number } | null; feedback: Feedback | null;
};
const retryLabels = {missed:'Missed', unsure:'Unsure', review:'Missed or unsure', all:'Full quiz'};
type RetryScope = keyof typeof retryLabels;
export type Quiz = { id: string; questions: Question[]; retryScope?: RetryScope; originalCount?: number };

function QuizRetry({ quiz, busy, retry }: {quiz: Quiz; busy: boolean; retry: (scope: RetryScope) => void}) {
  const missed = quiz.questions.filter(q => !q.feedback?.right).length;
  const unsure = quiz.questions.filter(q => q.feedback?.confidence === 'unsure').length;
  const review = quiz.questions.filter(q => !q.feedback?.right || q.feedback?.confidence === 'unsure').length;
  const all = quiz.originalCount ?? quiz.questions.length;
  const counts = {missed,unsure,review,all};
  const options: RetryScope[] = [];
  if (missed && missed < all) options.push('missed');
  if (unsure && unsure < all && (review !== missed || review !== unsure)) options.push('unsure');
  if (review > Math.max(missed,unsure) && review < all) options.push('review');
  options.push('all');
  const [scope,setScope] = useState<RetryScope>(options[0]);
  return <div className='row quiz-retry'>
    {options.length > 1 && <select aria-label='Questions to retry' value={scope} disabled={busy} onChange={e=>setScope(e.target.value as RetryScope)}>
      {options.map(key=><option key={key} value={key}>{retryLabels[key]} ({counts[key]})</option>)}
    </select>}
    <button type='button' className='btn' disabled={busy} onClick={() => retry(scope)}><RotateCcw size={16} />{options.length===1 ? 'Retry full quiz' : 'Retry'}</button>
  </div>;
}
type QuizDraft = { chosen: number[]; number: string; confidence: string };
const emptyDraft: QuizDraft = {chosen:[],number:'',confidence:''};

function readQuizDraft(key: string | undefined, q: Question): QuizDraft {
  if (!key || q.feedback) return emptyDraft;
  try {
    const data = JSON.parse(sessionStorage.getItem(key) || 'null');
    if (typeof data?.number === 'string' && data.number.length <= 120 && Array.isArray(data.chosen)
      && data.chosen.every((i:number) => Number.isInteger(i) && i>=0 && i<q.options.length)
      && ['','likely','certain','unsure'].includes(data.confidence)) return data;
  } catch { /* Session storage may be unavailable. */ }
  return emptyDraft;
}

export function prepareQuizzesByDefault() {
  try { return localStorage.getItem('quiz-prefetch') !== 'off'; } catch { return true; }
}

export function QuizRecovery({error, retry, remaining, saved, partOnly=false}: {
  error:{message:string;kind?:string};retry:(providerOnce?:string)=>void;
  remaining?:number;saved?:number;partOnly?:boolean;
}) {
  const [provider,setProvider]=useState('');
  const section=remaining!=null;
  const label=section ? 'part checks' : 'lesson quiz';
  return <section className='quiz-recovery' aria-label={`Resume ${label}`}>
    <ErrorBox error={error}/>
    {section && <p className='muted small'>{saved} saved · {remaining} remaining</p>}
    <div className='row wrap'>
      {error.kind!=='local_limit' && <select aria-label={`Provider for ${label} only`} value={provider} onChange={e=>setProvider(e.target.value)}>
        <option value=''>Configured provider</option><option value='claude'>Claude Code</option><option value='codex'>Codex</option><option value='antigravity'>Antigravity</option>
        <option value='api'>Direct API</option>
      </select>}
      <button className='btn' type='button' onClick={()=>retry(provider || undefined)}><RotateCcw size={15}/>{section ? partOnly ? 'Retry this part' : 'Resume checks' : 'Retry lesson quiz'}</button>
    </div>
  </section>;
}

export function QuickQuiz({ courseId, subId, onChange, proceed, auto, setAuto }: {
  auto:boolean; setAuto:(value:boolean)=>void;
  courseId: string; subId: string; onChange: (q: Quiz) => void; proceed: () => void;
}) {
  const base = `/api/courses/${courseId}/lessons/${encodeURIComponent(subId)}/quiz`;
  const [quiz, setQuiz] = useState<Quiz>();
  const [index, setIndex] = useState(0);
  const [events, setEvents] = useState<JobEvent[]>([]);
  const [busy, setBusy] = useState('load');
  const [error, setError] = useState<{ message: string } | null>(null);
  const [failedGeneration,setFailedGeneration]=useState<'new'|'ensure'>();
  const current = useRef(0);
  const request = async (action: string, data = {}) => {
    const version = ++current.current;
    let generation=action==='new' ? 'new' as const : action==='ensure' ? 'ensure' as const : undefined;
    setFailedGeneration(undefined);
    setBusy(action); setError(null); setEvents([]);
    try {
      let result = action === 'load' ? await api.get(base) : await api.post(base, { action, roundId: quiz?.id, ...data });
      if (action==='load' && auto && !result.quiz && !result.jobId && !result.paused && version===current.current) {
        generation='ensure';
        result=await api.post(base,{action:'ensure',automatic:true});
      }
      if(result.paused){generation='ensure';throw result.paused;}
      if (action==='load' && result.jobId) generation='ensure';
      if (version !== current.current) return;
      const next: Quiz | null = result.jobId ? await followJob<Quiz>(result.jobId, e => setEvents(prev => updateJob(prev, e))) : result.quiz;
      if (version !== current.current || !next) return;
      if (quiz && quiz.id !== next.id) {
        try { quiz.questions.forEach((_,i) => sessionStorage.removeItem(`${base}:${quiz.id}:${i}`)); }
        catch { /* Storage disabled. */ }
      }
      setQuiz(next); onChange(next);
      if (action !== 'check') {
        const first = next.questions.findIndex(q => !q.feedback);
        setIndex(first < 0 ? next.questions.length : first);
      }
    } catch (e: any) {
      if (version === current.current) {setError(e);setFailedGeneration(generation);}
    } finally { if (version === current.current) setBusy(''); }
  };
  useEffect(() => {
    void request('load');
    return () => { current.current++; };
  }, [base]);
  const questions = quiz?.questions || [];
  const question = questions[index];
  const outstanding = questions.findIndex(q => !q.feedback);
  const total = questions.length;
  const complete = !!quiz && outstanding === -1;
  const next = () => {
    const later = questions.findIndex((q, i) => i > index && !q.feedback);
    setIndex(later >= 0 ? later : complete ? total : outstanding);
  };
  return <div className='quick-quiz'>
    {quiz?.retryScope && <div className='small muted quiz-scope'>{retryLabels[quiz.retryScope]} · Retrying {total} of {quiz.originalCount} questions</div>}
    <div className='row'>
      <h2>{!quiz ? 'Quick quiz' : question ? `Question ${index + 1} of ${total}` : `${questions.filter(q => q.feedback?.right).length} of ${total} correct`}</h2>
      <span className='spacer' />
      {!complete && <button className='linkbtn' onClick={proceed}>Skip to exercise</button>}
    </div>
    {quiz && <div className='row quiz-nav' aria-label='Quiz questions'>
      {questions.map((q, i) => <button key={i} className='btn' aria-current={i === index ? 'step' : undefined} onClick={() => setIndex(i)} disabled={!!busy}>
        {i + 1}{q.feedback && (q.feedback.right ? <CheckCircle2 size={16} color='var(--good)' aria-label='correct' /> : <CircleX size={16} color='var(--low)' aria-label='incorrect' />)}
      </button>)}
      {complete && <button className='linkbtn' onClick={() => setIndex(total)}>Results</button>}
    </div>}
    {busy && busy !== 'check' && <JobStatus events={events} courseId={courseId} label='Preparing your quiz…' />}
    {error && failedGeneration ? <QuizRecovery error={error} retry={providerOnce=>request(failedGeneration,{providerOnce})}/> : <ErrorBox error={error} onRetry={() => request('load')} />}
    {!busy && !quiz && !error && <button className='btn primary' onClick={() => request('ensure')}>Generate quick quiz</button>}
    {quiz && question && <QuizQuestion key={`${quiz.id}:${index}`} draftKey={`${base}:${quiz.id}:${index}`} question={question} courseId={courseId} busy={!!busy}
      check={(answer, confidence) => request('check', { index, answer, confidence })} next={next} complete={complete}
      focus={{ slot: 'quiz', where: 'Full-lesson quiz', number: index + 1, total }} />}
    {quiz && !question && <>
      <QuizRetry key={quiz.id} quiz={quiz} busy={!!busy} retry={scope=>request('retry',{scope})} />
      {questions.map((q, i) => <details key={i} className='quiz-review'>
        <summary>Question {i + 1} · {q.feedback?.right ? 'Correct' : 'Missed'}{q.feedback?.confidence && ` · ${q.feedback.confidence}`}</summary>
        <MathMarkdown text={q.promptMd} courseId={courseId} />
        <MathMarkdown text={q.feedback?.explanation || ''} courseId={courseId} />
        <button className='linkbtn' onClick={() => setIndex(i)}>{q.kind==='number' ? 'Review answer' : 'See answer choices'}</button>
      </details>)}
      <div className='row'>
        <button className='btn primary' onClick={proceed}>Try the exercise <ArrowRight size={16} /></button>
        {!failedGeneration && <button className='btn' disabled={!!busy} onClick={() => request('new')}><RefreshCw size={16} />Generate new quiz</button>}
      </div>
    </>}
    <label className='row muted small quiz-prefetch'><input type='checkbox' checked={auto} onChange={e => {
      setAuto(e.target.checked);
      try { localStorage.setItem('quiz-prefetch', e.target.checked ? 'on' : 'off'); } catch { /* In memory only. */ }
      if (e.target.checked && !quiz && !busy) void request('ensure');
    }} />Prepare all part checks and the lesson quiz automatically</label>
  </div>;
}

export function QuizQuestion({ question: q, courseId, busy, check, next, complete, draftKey, nextLabel, focus }: {
  nextLabel?: string;
  focus?: { slot: string; where: string; number: number; total: number };
  draftKey?: string;
  question: Question; courseId: string; busy: boolean; check: (answer: number[] | string, confidence: string) => void;
  next: () => void; complete: boolean;
}) {
  const [draft, setDraft] = useState(() => readQuizDraft(draftKey, q));
  const {chosen,number,confidence} = draft;
  const [invalid,setInvalid] = useState(false);
  const numberId = useId();
  const input = useRef<HTMLInputElement>(null);
  const f = q.feedback;
  useEffect(() => {
    if (!draftKey) return;
    try {
      if (f || (!chosen.length && !number && !confidence)) sessionStorage.removeItem(draftKey);
      else sessionStorage.setItem(draftKey,JSON.stringify(draft));
    } catch { /* The current answer still works without storage. */ }
  },[draftKey,draft,f]);
  const selected = Array.isArray(f?.answer) ? f.answer : chosen;
  const picked = q.kind === 'number' ? (typeof f?.answer === 'string' ? f.answer : number) : selected.map(i => String.fromCharCode(65 + i)).join(', ');
  useEffect(() => {
    if (!focus) return;
    setFocus(focus.slot, { where: focus.where, number: focus.number, total: focus.total, prompt: q.promptMd, options: q.kind === 'number' ? [] : q.options,
      selected: picked || undefined, right: f ? f.right : undefined, explanation: f?.explanation });
    return () => setFocus(focus.slot);
  }, [focus?.slot, focus?.where, focus?.number, focus?.total, q, picked, f]);
  const multiple = q.kind === 'multiple';
  const numeric = q.kind === 'number';
  return <form onSubmit={e => {
    e.preventDefault();
    if (busy || f) return;
    if (numeric && !quizNumber(number)) { setInvalid(true); input.current?.focus(); return; }
    check(numeric ? number : chosen, confidence);
  }}>
    <MathMarkdown text={q.promptMd} courseId={courseId} />
    {multiple && <p className='muted small'>Select all that apply.</p>}
    {numeric ? <div className='quiz-number'>
      <label htmlFor={numberId}>Your answer</label>
      <input id={numberId} ref={input} type='text' aria-label='Numeric answer' placeholder='0.5, 1/2, 5e-1' maxLength={120} autoComplete='off' spellCheck={false}
        required disabled={busy || !!f} aria-invalid={invalid} aria-describedby={invalid ? `${numberId}-error` : undefined}
        value={typeof f?.answer === 'string' ? f.answer : number} onChange={e => { setInvalid(false); setDraft({...draft,number:e.target.value}); }} />
      {invalid && <span className='small' role='alert' id={`${numberId}-error`}>Enter a number or fraction with a nonzero denominator.</span>}
    </div> : q.options.map((option, i) => {
      const correct = f?.correct?.includes(i);
      return <label key={i} className={`quiz-choice ${correct ? 'right' : f && selected.includes(i) ? 'wrong' : ''}`}>
        <input type={multiple ? 'checkbox' : 'radio'} name='option' checked={selected.includes(i)} disabled={busy || !!f}
          onChange={() => setDraft({...draft,chosen:!multiple ? [i] : chosen.includes(i) ? chosen.filter(n => n !== i) : [...chosen, i]})} />
        <div><MathMarkdown text={option} courseId={courseId} />
          {f && <div className='small muted'><b>{correct ? 'Correct choice' : 'Incorrect choice'}</b><MathMarkdown text={f.reasons?.[i] || ''} courseId={courseId} /></div>}
        </div>
      </label>;
    })}
    {f ? <div aria-live='polite' className='quiz-result'>
      <strong>{f.right ? 'Correct' : 'Not quite'}{numeric && ` · Answer: ${f.value}${f.tolerance ? ` ± ${f.tolerance}` : ''}`}</strong>
      <MathMarkdown text={f.explanation} courseId={courseId} />
      <div className='row'>
        {q.source && <a className='row small' target='_blank' rel='noreferrer' href={`/api/courses/${courseId}/docs/${encodeURIComponent(q.source.docId)}/pages/${q.source.page}.png`}>Source page {q.source.page} <ExternalLink size={14} /></a>}
        <span className='spacer' /><button className='btn primary' type='button' onClick={next}>{nextLabel ?? (complete ? 'See results' : 'Next question')}<ArrowRight size={16} /></button>
      </div>
    </div> : <div className='row quiz-result'>
      <select aria-label='Confidence' value={confidence} onChange={e => setDraft({...draft,confidence:e.target.value})} disabled={busy}>
        <option value=''>Confidence (optional)</option><option value='unsure'>Unsure</option><option value='likely'>Fairly sure</option><option value='certain'>Certain</option>
      </select><span className='spacer' />
      <button className='btn primary' type='submit' disabled={busy || (numeric ? !number.trim() : !chosen.length)}>Check answer</button>
    </div>}
  </form>;
}
