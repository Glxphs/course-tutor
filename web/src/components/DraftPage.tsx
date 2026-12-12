import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { InkDoc } from '../lib/ink';
import { InkCanvas } from './InkCanvas';

// A scribble page for working things out while reading or answering part by part.
// It is stored apart from the answer and is never sent for marking.
export function DraftPage({ courseId, itemRef }: { courseId: string; itemRef: string }) {
  const url = `/api/courses/${courseId}/items/${encodeURIComponent(itemRef)}/scratch`;
  const [doc, setDoc] = useState<InkDoc | null>();
  const [failed, setFailed] = useState(false);
  const pending = useRef<InkDoc | null>(null);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => {
    let live = true;
    setDoc(undefined);
    api.get<InkDoc | null>(url).then(d => { if (live) setDoc(d && Array.isArray(d.strokes) ? d : null); }).catch(() => { if (live) setDoc(null); });
    const flush = () => {
      window.clearTimeout(timer.current);
      const next = pending.current;
      if (!next) return;
      pending.current = null;
      void api.put(url, next).then(() => setFailed(false), () => { if (live) setFailed(true); });
    };
    window.addEventListener('pagehide', flush);
    return () => { live = false; window.removeEventListener('pagehide', flush); flush(); };
  }, [url]);
  const save = (next: InkDoc) => {
    pending.current = next;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      const d = pending.current; pending.current = null;
      if (d) void api.put(url, d).then(() => setFailed(false), () => setFailed(true));
    }, 800);
  };
  if (doc === undefined) return <div className='skeleton' style={{ flex: 1 }} />;
  return <>
    <p className='small muted draft-note'>Scratch work only: this page is saved for you but never marked.{failed && ' Could not save the latest changes.'}</p>
    <InkCanvas key={itemRef} initial={doc} onChange={save} />
  </>;
}
