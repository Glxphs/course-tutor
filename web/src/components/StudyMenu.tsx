import { useEffect, useRef, useState } from 'react';
import { Ellipsis, Flag, Maximize2, Minimize2, NotebookPen, Trash2, X } from 'lucide-react';
import { api } from '../lib/api';

type Panel = 'menu' | 'scratch' | 'report';
const reasons = ['Unclear wording','Missing information','Incorrect solution','Wrong topic','Other'];

export function StudyMenu({courseId,itemRef}:{courseId:string;itemRef:string}) {
  const key=`scratch:${courseId}:${itemRef}`;
  const [focus,setFocus]=useState(false);
  const [panel,setPanel]=useState<Panel>('menu');
  const [scratch,setScratch]=useState(()=>{try {return localStorage.getItem(key) || '';} catch {return '';}});
  const [failed,setFailed]=useState(false);
  const [reason,setReason]=useState(reasons[0]);
  const [detail,setDetail]=useState('');
  const [status,setStatus]=useState('');
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    document.body.classList.toggle('study-focus',focus);
    const escape=(event:KeyboardEvent)=>{
      if(event.key==='Escape' && !document.querySelector('dialog[open]')) setFocus(false);
    };
    window.addEventListener('keydown',escape);
    return ()=>{document.body.classList.remove('study-focus');window.removeEventListener('keydown',escape);};
  },[focus]);
  const save=(value:string)=>{
    setScratch(value);
    try {if(value) localStorage.setItem(key,value); else localStorage.removeItem(key);setFailed(false);}
    catch {setFailed(true);}
  };
  const report=async()=>{
    setStatus('Saving…');
    try {
      await api.put(`/api/courses/${courseId}/reports/${encodeURIComponent(itemRef)}`,{reason,detail});
      setStatus('Saved to course reports.');
    } catch (err) {setStatus((err as Error).message);}
  };
  const close=()=>dialog.current?.close();
  return <>
    <button className="iconbtn study-more" title="Study tools" aria-label="Study tools" onClick={()=>{setPanel('menu');dialog.current?.showModal();}}><Ellipsis size={20}/></button>
    <dialog className="study-menu" ref={dialog} aria-labelledby="study-menu-title" onClick={e=>{if(e.target===dialog.current)close();}}>
      <section>
        <div className="row"><h2 id="study-menu-title">{panel==='menu'?'Study tools':panel==='scratch'?'Scratchpad':'Report a question'}</h2><span className="spacer"/><button className="iconbtn" aria-label="Close study tools" onClick={close}><X size={18}/></button></div>
        {panel==='menu' && <div className="study-actions">
          <button onClick={()=>{setFocus(!focus);close();}}>{focus?<Minimize2 size={18}/>:<Maximize2 size={18}/>}{focus?'Exit focus mode':'Focus mode'}</button>
          <button onClick={()=>setPanel('scratch')}><NotebookPen size={18}/>Scratchpad</button>
          <button onClick={()=>setPanel('report')}><Flag size={18}/>Report a question</button>
        </div>}
        {panel==='scratch' && <>
          <textarea aria-label="Scratch work" rows={10} value={scratch} onChange={e=>save(e.target.value)}/>
          <div className="row"><span className={failed?'err':'muted small'} role="status">{failed?'Could not save on this device.':'Private to this device · Excluded from grading'}</span><span className="spacer"/>
            <button className="iconbtn" disabled={!scratch} title="Clear scratchpad" aria-label="Clear scratchpad" onClick={()=>{if(confirm('Clear this scratchpad?'))save('');}}><Trash2 size={17}/></button></div>
        </>}
        {panel==='report' && <>
          <select aria-label="Issue" value={reason} onChange={e=>{setReason(e.target.value);setStatus('');}}>{reasons.map(r=><option key={r}>{r}</option>)}</select>
          <textarea aria-label="Report details" placeholder="Details (optional)" rows={4} value={detail} maxLength={2000} onChange={e=>{setDetail(e.target.value);setStatus('');}}/>
          <div className="row"><span role="status">{status}</span><span className="spacer"/><button className="btn primary" disabled={status==='Saving…'} onClick={report}>Save report</button></div>
        </>}
      </section>
    </dialog>
  </>;
}
