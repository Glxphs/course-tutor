import { useEffect, useMemo, useRef, useState } from 'react';
import { lessonSections } from '../lib/lessonSections.js';
import { partTitle } from '../lib/plainTitle';
import { ArrowRight, BookOpen, CheckCircle2, ChevronDown, ListChecks, RotateCcw } from 'lucide-react';
import { api, followJob, updateJob, type JobEvent } from '../lib/api';
import { ErrorBox, JobStatus } from './Common';
import { QuizQuestion, QuizRecovery, type Quiz } from './QuickQuiz';

type Part = { key:string; title:string; quiz:Quiz|null; score?:{answered:number;correct:number;total:number} };
type Response = { sections?:Part[]; jobId?:string; sectionKey?:string;paused?:{kind:string;message:string} };
type Request = {action:'ensure'|'check'|'retry';key:string;roundId?:string;index?:number;answer?:string|number[];confidence?:string;scope?:string;providerOnce?:string};

export function useSectionChecks(courseId:string,sid:string,mode:string,auto:boolean,markdown?:string) {
  const base=`/api/courses/${courseId}/lessons/${encodeURIComponent(sid)}/quiz/sections`;
  const pieces=useMemo(()=>lessonSections(markdown || ''),[markdown]);
  const positionKey=`reading:${base}:${mode}`;
  const [position,setPosition]=useState<{key:string;index:number}>();
  const saved=useMemo(()=>{
    try { return Number.parseInt(localStorage.getItem(positionKey) || '0',10) || 0; } catch { return 0; }
  },[positionKey]);
  const current=Math.max(0,Math.min(pieces.length-1,position?.key===positionKey ? position.index : saved));
  const [parts,setParts]=useState<Part[]>([]);
  const [events,setEvents]=useState<JobEvent[]>([]);
  const [busy,setBusy]=useState('');
  const [saving,setSaving]=useState('');
  const [preparing,setPreparing]=useState('');
  const [saveError,setSaveError]=useState<{key:string;error:Error}>();
  const [error,setError]=useState<Error|null>(null);
  const [opened,setOpened]=useState(-1);
  const watcher=useRef<AbortController|null>(null);
  const submission=useRef<AbortController|null>(null);
  // A background result can predate a local answer. Only fill missing checks
  // unless the response is for the part the student just submitted.
  const merge=(incoming:Part[],edited?:string)=>setParts(prev=>{
    if (!prev.length) return incoming;
    return prev.map((p,i)=>{
      const next=incoming[i];
      return next?.key===p.key && (!p.quiz || edited===p.key) ? next : p;
    });
  });
  const request=async (body?:Request)=>{
    const edit=body?.action==='check' || body?.action==='retry';
    const slot=edit ? submission : watcher;
    if(slot.current) return;
    const controller=new AbortController();
    slot.current=controller;
    const url=`${base}?mode=${encodeURIComponent(mode)}`;
    if(edit){setSaving(body.key);setSaveError(undefined);}
    else {
      setBusy(body?.action || 'load'); setError(null); setEvents([]);
      setPreparing(body?.scope==='part' ? body.key : '');
    }
    try {
      let data=body ? await api.post<Response>(base,{...body,mode}) : await api.get<Response>(url);
      if(controller.signal.aborted) return;
      if(data.sections) merge(data.sections,edit ? body.key : undefined);
      const missing=data.sections?.find(p=>!p.quiz);
      if(!body && auto && missing && !data.jobId && !data.paused){
        setBusy('ensure');
        data=await api.post<Response>(base,{action:'ensure',scope:'all',key:missing.key,mode,automatic:true});
        if(controller.signal.aborted) return;
        if(data.sections) merge(data.sections);
      }
      if(data.paused){setError(Object.assign(new Error(data.paused.message),{kind:data.paused.kind}));return;}
      if(data.jobId){
        setBusy('ensure');
        if(data.sectionKey) setPreparing(data.sectionKey);
        const saved=await followJob<Part[]>(data.jobId,e=>{
          if(controller.signal.aborted) return;
          setEvents(prev=>updateJob(prev,e));
          if('checksSaved' in e && e.checksSaved && body?.scope!=='part') {
            void api.get<Response>(url).then(snapshot=>{
              if(watcher.current===controller && snapshot.sections) merge(snapshot.sections);
            }).catch(()=>{});
          }
        },controller.signal);
        if(!controller.signal.aborted) merge(saved);
      }
    } catch(e) {
      if(controller.signal.aborted) return;
      const latest=await api.get<Response>(url).catch(()=>null);
      if(controller.signal.aborted) return;
      if(latest?.sections) merge(latest.sections,edit ? body.key : undefined);
      if(edit) setSaveError({key:body.key,error:e as Error});
      else setError(e as Error);
    } finally {
      if(slot.current===controller){slot.current=null;if(edit) setSaving('');else setBusy('');}
    }
  };
  useEffect(()=>{
    setParts([]);setOpened(-1);setError(null);setBusy('');setSaving('');setSaveError(undefined);setPreparing('');
    if(markdown) void request();
    return ()=>{for(const ref of [watcher,submission]){ref.current?.abort();ref.current=null;}};
  },[base,mode,markdown,auto]);
  const open=(index:number)=>{
    setOpened(index);
    const part=parts[index];
    if(part && !part.quiz && !busy && !error) void request({action:'ensure',scope:auto ? 'all' : 'part',key:part.key});
  };
  const visit=(index:number,start=false)=>{
    if (!pieces[index]) return;
    setPosition({key:positionKey,index});
    try {localStorage.setItem(positionKey,String(index));} catch { /* Use in-memory position. */ }
    if(start) open(index); else setOpened(-1);
    requestAnimationFrame(()=>{
      const target=document.getElementById(`concept-${index}`);
      const pane=target?.closest('.pane-left');
      if(pane) pane.scrollTop=0;
      if(start) jump(index,true); else target?.focus({preventScroll:true});
    });
  };
  const pending=parts.findIndex(part=>part.key===preparing);
  const status=busy==='ensure' ? <JobStatus events={events} courseId={courseId} label={pending<0 ? 'Preparing section checks…' : `Preparing part ${pending+1}…`}/> : null;
  return {parts,pieces,current,visit,busy,saving,saveError,error,opened,open,setOpened,request,status,courseId,base,auto};
}
type Checks=ReturnType<typeof useSectionChecks>;
const answered=(q:Quiz)=>q.questions.filter(item=>item.feedback).length;
const correct=(q:Quiz)=>q.questions.filter(item=>item.feedback?.right).length;
function score({quiz,score:result}:Part){
  if(!quiz) return 'Not started';
  if(result && result.answered===result.total) return `${result.correct}/${result.total} correct`;
  const n=answered(quiz), total=quiz.questions.length;
  return n===total ? `${correct(quiz)}/${total} correct` : n ? `${n}/${total} answered` : `${total} questions`;
}

export function PartNavigator({checks,overview}:{checks:Checks;overview:()=>void}) {
  const {current,pieces,parts,visit,busy,error}=checks;
  const ready=parts.filter(p=>p.quiz).length;
  const complete=parts.filter(p=>p.score && p.score.answered===p.score.total).length;
  const status=error ? 'Checks not ready yet' : busy==='load' ? 'Loading checks…'
    : ready<pieces.length ? `${ready}/${pieces.length} checks ready`
    : complete ? `${complete}/${pieces.length} checks complete` : 'All checks ready';
  return <div className='reader-position'>
    <div className='reading-progress'>
      <label className='reading-part'>
        <span aria-live='polite'>Part {current+1} of {pieces.length}</span>
        {pieces.length>1 && <><ChevronDown size={16} aria-hidden/>
          <select aria-label='Jump to lesson part' value={current} onChange={e=>visit(Number(e.target.value))}>
            {pieces.map((piece,index)=>{
              const part=parts[index];
              const label=part?.quiz ? part.score?.answered ? score(part) : 'Ready' : busy==='ensure' ? 'Preparing' : '';
              return <option key={index} value={index}>{piece.title===`Part ${index+1}` ? piece.title : `${index+1}. ${partTitle(piece.title,pieces[index-1]?.title)}`}{label && ` · ${label}`}</option>;
            })}
          </select>
        </>}
      </label>
      <progress aria-label='Reading position' value={current+1} max={pieces.length}/>
      <button className='linkbtn reader-checks' type='button' onClick={overview} title='Open the checks overview'>
        {complete===pieces.length ? <CheckCircle2 size={16}/> : <ListChecks size={16}/>}<span aria-live='polite'>{status}</span>
      </button>
    </div>
  </div>;
}

export function SectionOverview({checks,visit}:{checks:Checks;visit:(index:number,start:boolean)=>void}) {
  const {parts,busy,error,request,status}=checks;
  const done=parts.filter(p=>p.score ? p.score.answered===p.score.total : p.quiz && answered(p.quiz)===p.quiz.questions.length).length;
  const missing=parts.find(p=>!p.quiz);
  return <section className='check-overview' aria-label='Section checks'>
    <div className='row wrap'><h2>Section checks</h2><span className='spacer'/>
      {!!parts.length && <span className='muted small'>{done} of {parts.length} complete</span>}</div>
    {status}
    {error && missing ? <QuizRecovery error={error} saved={parts.filter(p=>p.quiz).length} remaining={parts.filter(p=>!p.quiz).length}
      retry={providerOnce=>request({action:'ensure',scope:'all',key:missing.key,providerOnce})}/> : <ErrorBox error={error} onRetry={!parts.length ? ()=>request() : undefined}/>}
    {parts.map((part,index)=><div key={part.key} className='check-row'>
      <button className='linkbtn check-title' type='button' onClick={()=>visit(index,false)} title='Reread this part'><BookOpen size={16}/><span>{index+1}. {partTitle(part.title,parts[index-1]?.title)}</span></button>
      <button className='linkbtn' type='button' disabled={!part.quiz && !!busy} aria-label={`Open check ${index+1}: ${partTitle(part.title,parts[index-1]?.title)}`} onClick={()=>visit(index,true)}>{score(part)} <ArrowRight size={16}/></button>
    </div>)}
    {missing && !busy && !error && <button type='button' className='btn primary' onClick={()=>request({action:'ensure',scope:'all',key:missing.key})}><ListChecks size={16}/>{parts.some(p=>p.quiz) ? 'Prepare remaining checks' : 'Prepare all checks'}</button>}
  </section>;
}

function jump(index:number,check=false){
  const target=document.getElementById(`${check?'check':'concept'}-${index}`);
  target?.focus({preventScroll:true});target?.scrollIntoView({block:'start'});
}

export function SectionCheck({checks,index}:{checks:Checks;index:number}) {
  const {parts,opened,setOpened,open,busy,status,error,request}=checks;
  const part=parts[index];
  if(!part) return error ? <ErrorBox error={error} onRetry={()=>request()}/> : null;
  const expanded=opened===index;
  const quiz=part.quiz;
  const complete=quiz && answered(quiz)===quiz.questions.length;
  return <div className='section-check' id={`check-${index}`} tabIndex={-1}>
    <button className='check-toggle' type='button' aria-expanded={expanded} aria-label={`Quick check for section ${index+1}`} onClick={()=>expanded ? setOpened(-1) : open(index)}>
      {complete ? <CheckCircle2 size={17}/> : <ListChecks size={17}/>}Quick check
      <span className='spacer'/><span className='small muted'>{quiz ? score(part) : busy==='ensure' ? 'Preparing…' : error ? 'Retry' : '2 questions'}</span><ChevronDown size={16}/>
    </button>
    {expanded && <div className='check-body'>
      {!quiz && status}<ErrorBox error={checks.saveError?.key===part.key ? checks.saveError.error : null}/>
      {quiz ? <SectionRound key={quiz.id} checks={checks} quiz={quiz} index={index}/> : error ?
        <QuizRecovery error={error} saved={parts.filter(p=>p.quiz).length} remaining={parts.filter(p=>!p.quiz).length} partOnly={!checks.auto}
          retry={providerOnce=>request({action:'ensure',scope:checks.auto?'all':'part',key:part.key,providerOnce})}/> :
        !busy && <button className='btn' type='button' onClick={()=>request({action:'ensure',scope:checks.auto?'all':'part',key:part.key})}>{checks.auto?'Prepare remaining checks':'Prepare this check'}</button>}
    </div>}
  </div>;
}

function SectionRound({checks,quiz,index}:{checks:Checks;quiz:Quiz;index:number}) {
  const {parts,base,courseId,saving:busy,request,setOpened}=checks;
  const part=parts[index];
  const total=quiz.questions.length;
  const cursor=`${base}:${quiz.id}:cursor`;
  const [current,setCurrent]=useState(()=>{
    const first=quiz.questions.findIndex(q=>!q.feedback);
    const limit=first<0 ? total : first;
    try {
      const last=Number(sessionStorage.getItem(cursor) ?? limit);
      if(Number.isInteger(last) && last>=0 && last<=limit) return last;
    } catch { /* Resume at the first unanswered question. */ }
    return limit;
  });
  useEffect(()=>{try { sessionStorage.setItem(cursor,String(current)); } catch { /* Optional. */ }},[cursor,current]);
  const question=quiz.questions[current];
  const complete=answered(quiz)===total;
  const send={key:part.key,roundId:quiz.id};
  const review=()=>jump(index);
  const change=(n:number)=>{setCurrent(n);requestAnimationFrame(()=>jump(index,true));};
  return <>
    <div className='row wrap check-caption'>
      <strong>{quiz.retryScope && 'Retry · '}{question ? `Question ${current+1} of ${total}` : `${correct(quiz)} of ${total} correct`}</strong>
      <span className='spacer'/><button className='linkbtn' onClick={review}><BookOpen size={15}/> Reread this part</button>
    </div>
    {question ? <QuizQuestion key={current} draftKey={`${base}:${quiz.id}:${current}`} courseId={courseId} busy={!!busy} question={question}
      check={(answer,confidence)=>request({...send,action:'check',index:current,answer,confidence})}
      complete={complete && current===total-1} next={()=>change(current+1)}
      focus={{slot:'check',where:`Quick check for part ${index+1}: ${partTitle(part.title,parts[index-1]?.title)}`,number:current+1,total}}/> : <div className='row wrap'>
      <button className='linkbtn' onClick={()=>change(0)}>Review answers</button>
      <button className='btn' disabled={!!busy} onClick={()=>request({...send,action:'retry',scope:correct(quiz)<total ? 'missed' : 'all'})}><RotateCcw size={15}/>{correct(quiz)<total ? 'Retry missed' : 'Retry section'}</button>
      {quiz.retryScope && correct(quiz)<total && <button className='linkbtn' disabled={!!busy} onClick={()=>request({...send,action:'retry',scope:'all'})}>Retry section</button>}
      <button className='linkbtn' onClick={()=>{setOpened(-1);requestAnimationFrame(()=>jump(index,true));}}>Close results</button>
    </div>}
  </>;
}
