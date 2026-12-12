import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Pencil, Trash2 } from 'lucide-react';
import { api } from '../lib/api';

/** Rename or delete a course. Deleted courses go to "Recently deleted" on the home page for 30 days. */
export function CourseManage({ id, name, disabled, onRenamed, show = 'all' }: { id: string; name: string; disabled?: boolean; onRenamed: (name: string) => void; show?: 'all' | 'rename' | 'delete' }) {
  const nav = useNavigate();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const rename = async (e: React.FormEvent) => {
    e.preventDefault();
    const next = draft.trim();
    if (!next || busy) return;
    setBusy(true); setError('');
    try {
      await api.patch(`/api/courses/${id}`, { name: next });
      onRenamed(next);
      setEditing(false);
      window.dispatchEvent(new Event('materials-changed'));
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  };
  const remove = async () => {
    if (!confirm(`Delete “${name}”? You can restore it from Recently deleted on the home page for 30 days.`)) return;
    setBusy(true); setError('');
    try {
      await api.del(`/api/courses/${id}`);
      nav('/');
    } catch (err) { setError((err as Error).message); setBusy(false); }
  };

  if (editing) return <form className="row course-rename" onSubmit={rename}>
    <label className="sr-only" htmlFor="course-rename">Course name</label>
    <input id="course-rename" autoFocus required maxLength={120} value={draft} onChange={e => setDraft(e.target.value)} />
    <button className="btn primary" disabled={busy || !draft.trim()}>Save</button>
    <button className="btn" type="button" disabled={busy} onClick={() => { setEditing(false); setDraft(name); setError(''); }}>Cancel</button>
    {error && <span className="err small" role="alert">{error}</span>}
  </form>;
  return <>
    {show !== 'delete' && <button className="btn" disabled={busy} onClick={() => { setDraft(name); setEditing(true); }}><Pencil size={16} />Rename</button>}
    {show !== 'rename' && <button className="btn danger" disabled={busy || disabled} title={disabled ? 'Wait for running work to finish first' : undefined} onClick={remove}><Trash2 size={16} />Delete course</button>}
    {error && <span className="err small" role="alert">{error}</span>}
  </>;
}
