import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { api } from '../lib/api';
import { CourseBundle } from '../lib/types';
import { courseMastery } from '../lib/mastery.js';
import { Mastery } from './Mastery';
import { pct } from './Common';

export type QuizCount = {correct:number;answered:number};
export type QuizCounts = Record<string,QuizCount>;

export function quizTotal(topics:{id:string}[], counts:QuizCounts) {
  const total={correct:0,answered:0};
  for (const topic of topics) {
    const count=counts[topic.id];
    if (!count) continue;
    total.correct+=count.correct;
    total.answered+=count.answered;
  }
  return total;
}

export function QuizTally({count}:{count:QuizCount}) {
  if(!count.answered) return null;
  return <span className='quiz-tally'>Quiz: {count.correct}/{count.answered} correct</span>;
}

/** Quiz results per topic, loaded once the course has topics. */
export function useQuizCounts(bundle:CourseBundle|null) {
  const [counts,setCounts]=useState<QuizCounts>({});
  const [failed,setFailed]=useState(false);
  const id=bundle?.course.id;
  const ready=!!bundle?.topics;
  useEffect(()=>{
    if(!id || !ready) return;
    let live=true;
    setCounts({});setFailed(false);
    api.get<QuizCounts>(`/api/courses/${id}/evidence/quiz-progress`)
      .then(data=>{if(live) setCounts(data);})
      .catch(()=>{if(live) setFailed(true);});
    return ()=>{live=false;};
  },[id,ready]);
  return {counts,failed};
}

const WEEK=7*24*60*60*1000;

/** The top of the course home: where to pick up, what this week looked like, then overall mastery. */
export function CourseSnapshot({bundle}:{bundle:CourseBundle}) {
  const {course,topics,progress}=bundle;
  const {counts,failed}=useQuizCounts(bundle);
  if(!topics) return null;
  const allSubs=topics.chapters.flatMap(c=>c.subtopics);
  const learned=allSubs.filter(s=>progress.subtopics[s.id]?.learned).length;
  const {score,assessed}=courseMastery(topics.chapters,progress);
  const since=Date.now()-WEEK;
  const recent=progress.history.filter(h=>Date.parse(h.at)>=since);
  const chapters=new Set(recent.map(h=>h.chapterId)).size;
  const attempts=progress.history.length;
  const avg=attempts ? progress.history.slice(-30).reduce((a,h)=>a+h.pct,0)/Math.min(30,attempts)*100 : null;
  const root=`/c/${course.id}`;
  return <>
    <section className='course-mastery course-home' aria-label='Course progress'>
      <div className='course-next'>
        {progress.last
          ? <Link className='resume-course' to={progress.last.path}><span>Pick up where you left off<ArrowRight size={16}/></span>{progress.last.label}</Link>
          : <Link className='resume-course' to={`${root}/learn`}><span>Start learning<ArrowRight size={16}/></span>Choose a chapter to begin</Link>}
        <p className='course-momentum'>
          {recent.length
            ? <><strong>{recent.length}</strong> {recent.length===1?'answer':'answers'} marked this week{chapters>1 ? ` across ${chapters} chapters` : ''}</>
            : 'Nothing marked yet this week.'}
          {' · '}<strong>{learned}</strong> of {allSubs.length} topics learned
        </p>
      </div>
      <div>
        <Mastery name={course.name} score={score}/>
        {failed ? <div className='muted small'>Quiz results unavailable</div> : <QuizTally count={quizTotal(allSubs,counts)}/>}
        <div className='muted small'>{assessed} of {topics.chapters.length} chapters assessed · <Link to={`${root}/progress`}>See progress</Link></div>
      </div>
    </section>
    <details className='mastery-details small'><summary>How mastery is calculated</summary>
      <p>Course mastery averages all chapters. Each chapter averages all its topics. Unassessed chapters and topics count as 0%.</p>
      <p>Quiz results count the latest answer to each question, including retries. They are separate from exercise mastery.</p>
      <p>Weak topics are assessed topics below 70% mastery and topics with missed quiz questions.</p>
      {!!attempts && <p>{attempts} answers marked · {pct(avg)} average on the last {Math.min(30,attempts)}</p>}
    </details>
  </>;
}
