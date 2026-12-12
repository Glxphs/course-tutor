import { useState } from 'react';
import { cancelJob, type JobEvent } from '../lib/api';
import { JobStatus, ProgressBar } from './Common';

export function analysisProgress(events: JobEvent[]) {
  const saved = new Map<string,boolean>();
  const reading = new Map<string,string>();
  let total = 0, organising = false;
  for (const event of events) {
    if (event.total) total = event.total;
    if (event.organising) organising = true;
    if (event.readingDoc && !saved.has(event.readingDoc)) {
      const r=event.range;
      const units = r?.parts ? 'part' : 'page';
      const range = r && (r.first===r.last ? `${units} ${r.first}` : `${units}s ${r.first}-${r.last}`);
      reading.set(event.readingDoc,range ? `Reading ${range}` : 'Reading');
    }
    if (event.doneDoc) {
      saved.set(event.doneDoc,!!event.reusedDoc);
      reading.delete(event.doneDoc);
    }
  }
  const reused = [...saved.values()].filter(Boolean).length;
  const queued = Math.max(0,total-saved.size-reading.size);
  const fileLabel = (id:string) => saved.has(id) ? (saved.get(id) ? 'Reused' : 'Saved') : reading.get(id) || (total ? 'Queued' : '');
  return { total, done:saved.size, reused, queued, reading:reading.size, organising, fileLabel };
}

export function AnalysisStatus({job,progress=analysisProgress(job.events)}:{
  job:{id?:string; events:JobEvent[]; t0:number};progress?:ReturnType<typeof analysisProgress>;
}) {
  const {total,done,reused,reading,queued,organising}=progress;
  const [stopping,setStopping]=useState(false);
  const label = organising ? 'Organising chapters and topics' : total ? 'Analysing files' : 'Preparing course materials';
  const stop = () => {
    if (!job.id || !confirm('Stop the analysis? Files already read are kept, and you can resume later.')) return;
    setStopping(true);
    cancelJob(job.id).catch(() => setStopping(false));
  };
  return <section aria-label='Course analysis progress' className='analysis-status'>
    <div className='row'>
      <JobStatus events={job.events} label={label} startedAt={job.t0}/>
      {job.id && <button type='button' className='btn' disabled={stopping} onClick={stop}>{stopping ? 'Stopping…' : 'Stop'}</button>}
    </div>
    {total>0 && <>
      <div className='analysis-counts small' role='status'>
        <strong>{done} of {total} files saved</strong>
        {reused>0 && <span>{reused} reused</span>}
        {reading>0 && <span>{reading} in progress</span>}
        {queued>0 && <span>{queued} queued</span>}
      </div>
      <ProgressBar label='Files saved' value={100*done/total}/>
    </>}
  </section>;
}
