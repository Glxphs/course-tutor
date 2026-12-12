import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../lib/api';
import { CourseBundle, Doc, KIND_LABELS } from '../lib/types';
import { ErrorBox, ProgressBar } from '../components/Common';
import { AnalysisStatus, analysisProgress } from '../components/AnalysisStatus';
import { accepted, droppedFiles, selectedFiles } from '../lib/importFiles';
import { courseTasks, fileProgress, materialBusy, useMaterials } from '../lib/materialTasks';
import { CloudUpload, Download, FilePlus2, FolderOpen, RotateCcw, Search, Trash2, X } from 'lucide-react';
import { Icon } from '../components/Icon';
import { CourseManage } from '../components/CourseManage';

type Recovery = { cached:string[]; impact:Record<string,string[]>; trash:{id:string; names:string[]; expires:number}[] };

export function UploadPage() {
  const { id = '' } = useParams();
  const tasks = useMemo(() => courseTasks(id), [id]);
  const current = useMaterials()[id] ?? tasks.get();
  const { pending, job, scanning, skipped, notice, uploading: busyUploading } = current;
  const { setPending, update } = tasks;
  const progress = useMemo(()=>job && analysisProgress(job.events),[job]);
  const [bundle, setBundle] = useState<CourseBundle | null>(null);
  const [drag, setDrag] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [providerOnce,setProviderOnce]=useState('');
  const [recovery, setRecovery] = useState<Recovery>({cached:[],impact:{},trash:[]});
  const version = useRef(0);
  const load = async () => {
    const request = ++version.current;
    const [b,info] = await Promise.all([api.get<CourseBundle>('/api/courses/' + id),api.get<Recovery>(`/api/courses/${id}/recovery`)]);
    if (request !== version.current) return;
    setRecovery(info);
    setSelected(list=>list.filter(key=>b.course.docs.some(d=>d.id===key && d.status==='ready')));
    setBundle(b);
    tasks.set({name:b.course.name});
    if (b.analyzeJobId) void tasks.analyse(b.analyzeJobId);
  };
  useEffect(() => {
    const refresh = () => { load().catch(setError); };
    refresh();
    window.addEventListener('materials-changed', refresh);
    return () => { version.current++; window.removeEventListener('materials-changed', refresh); };
  }, [id]);
  const docs = bundle?.course.docs || [];
  const papers = docs.filter(d => d.kind === 'paper' || d.kind === 'exercises');
  const choose = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files?.length) void tasks.scan(selectedFiles(e.target.files));
    e.target.value = '';
  };
  const removeAll = async () => {
    if (!confirm('Move all ' + docs.length + ' files to Trash, including files hidden by search? You can restore them for 30 days. Lessons and progress will be kept.')) return;
    setDeleting(true); setError(null);
    try {
      await api.del('/api/courses/' + id + '/docs', {docIds:docs.map(d => d.id)});
      tasks.set({notice:'All uploaded files moved to Trash.',skipped:[],result:undefined,error:undefined});
      setPending(list => list.map(p => ({...p, paperOf:''})));
      setQuery('');
    } catch (err) { setError(err as Error); }
    finally { await load().catch(setError); setDeleting(false); }
  };
  const restore = async (batch:string) => {
    setDeleting(true); setError(null);
    try {
      await api.post(`/api/courses/${id}/restore/${batch}`,{});
      tasks.set({notice:'Files restored.',skipped:[],result:undefined,error:undefined});
      setQuery('');
      await load();
    } catch (err) { setError(err as Error); }
    finally { setDeleting(false); }
  };
  const editDoc = (d: Doc, patch: Partial<Doc>) => api.patch(`/api/courses/${id}/docs/${d.id}`, patch).then(load).catch(setError);
  const removeDoc = async (d: Doc) => {
    if (!confirm(`Move ${d.name} to Trash for 30 days?`)) return;
    setDeleting(true); setError(null);
    try {
      await api.del('/api/courses/' + id + '/docs/' + d.id);
      tasks.set({notice:`Moved ${d.name} to Trash.`,skipped:[],result:undefined,error:undefined});
      setPending(list => list.map(p => p.paperOf === d.id ? {...p,paperOf:''} : p));
      await load();
    } catch (err) { setError(err as Error); }
    finally { setDeleting(false); }
  };

  const locked = materialBusy(current) || deleting || !bundle;
  const complete = pending.filter(p => p.state === 'done' || p.state === 'error').length;
  const failed = pending.filter(p => p.state === 'error').length;
  const visibleDocs = docs.filter(d => `${d.name} ${d.detectedTitle || ''} ${KIND_LABELS[d.kind]}`.toLowerCase().includes(query.trim().toLowerCase()));
  const ready = docs.filter((d) => d.status === 'ready');
  const kinds = new Set(ready.map((d) => d.kind));
  const anyAuto = ready.some((d) => d.kind === 'auto');
  const interrupted = !job && !bundle?.analyzeJobId && ['error','running'].includes(bundle?.course.analysis.status || '');
  const remaining = ready.length-recovery.cached.length;
  const fileStatus = (d:Doc) => {
    if (d.status!=='ready') return '';
    if (progress) return progress.fileLabel(d.id);
    if (recovery.cached.includes(d.id)) return 'Analysed';
    return interrupted ? 'Pending analysis' : '';
  };
  const affected = [...new Set(selected.flatMap(key=>recovery.impact[key] || []))];
  const canAnalyse = !locked && !pending.length && ready.length === docs.length;
  // Only demote the button once every uploaded file is part of the saved analysis.
  const analysed = !interrupted && bundle?.course.analysis.status === 'done' && !!bundle.topics && ready.every(d => recovery.cached.includes(d.id));
  const fileName = (name: string) => {
    const cut = name.lastIndexOf('/');
    return cut < 0 ? <span className='file-name'>{name}</span> : <><span className='file-name'>{name.slice(cut + 1)}</span><span className='file-folder'>{name.slice(0, cut)}</span></>;
  };

  return (
    <div className="page materials-page">
      <div className="page-head">
        <div>
          <h1>Course materials</h1>
        </div>
        <div className="row wrap">
          {bundle && <CourseManage id={id} name={bundle.course.name} disabled={locked} show='rename'
            onRenamed={name => { setBundle(b => b && { ...b, course: { ...b.course, name } }); tasks.set({ name }); }} />}
          <a className="btn" href={`/api/courses/${id}/backup`} download><Download size={16}/>Course backup</a>
          {!!ready.length && !job && (analysed
            ? <button className="btn" disabled={!canAnalyse} onClick={() => {
                if (!confirm('Analyse the course again? This rebuilds the chapter list using AI. Unchanged files are reused.')) return;
                setSelected([]); void tasks.analyse();
              }}><Icon name="spark" />Re-analyse</button>
            : <button className="btn primary" disabled={!canAnalyse} onClick={() => {setSelected([]); void tasks.analyse(undefined,undefined,interrupted && providerOnce || undefined);setProviderOnce('');}}><Icon name="spark" />{interrupted ? 'Resume analysis' : 'Analyse course'}</button>)}
        </div>
      </div>
      <ErrorBox error={error || current.error || null} onRetry={!bundle ? () => { setError(null); load().catch(setError); } : undefined} />
      {job && <AnalysisStatus job={job} progress={progress}/>}
      {interrupted && <div className="recovery-line" role="status">
        <div><strong>Analysis paused. {recovery.cached.length} of {ready.length} files saved.</strong>
          {!current.error && bundle?.course.analysis.error && <p>{bundle.course.analysis.error}</p>}
          <p className="muted small">{remaining ? `${remaining} ${remaining===1 ? 'file remains' : 'files remain'}. Completed page groups are saved.` : 'Next: organise chapters and topics.'}</p></div>
        <label className="field">Provider for this retry
          <select value={providerOnce} onChange={e=>setProviderOnce(e.target.value)}>
            <option value="">Saved task settings</option><option value="codex">Codex</option><option value="claude">Claude Code</option><option value="antigravity">Antigravity</option>
            <option value="api">Direct API</option>
          </select>
        </label>
        <Link to="/settings">Settings</Link>
      </div>}
      {!!recovery.trash.length && <details className="material-trash">
        <summary>Trash ({recovery.trash.reduce((n,g)=>n+g.names.length,0)})</summary>
        {recovery.trash.map(g=><div className="recovery-line" key={g.id}>
          <div>{g.names.join(', ')}<div className="muted small">Expires {new Date(g.expires).toLocaleDateString()}</div></div>
          <button className="btn" disabled={locked} onClick={()=>restore(g.id)}><RotateCcw size={15}/>Restore</button>
        </div>)}
      </details>}

      <div className={`dropzone ${drag ? 'over' : ''}`} aria-busy={scanning}
        onDragOver={e => { e.preventDefault(); e.dataTransfer.dropEffect = locked ? 'none' : 'copy'; setDrag(!locked); }}
        onDragLeave={e => { if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setDrag(false); }}
        onDrop={async e => {
          e.preventDefault(); setDrag(false);
          if (locked) return;
          await tasks.scan(droppedFiles(e.dataTransfer));
        }}>
        <CloudUpload size={32} aria-hidden />
        <strong role="status">{scanning ? current.checking ? 'Checking files ' + current.checked + '/' + current.checking : 'Reading folder…' : drag ? 'Release to add files' : 'Drop files or folders here'}</strong>
        <div className="muted small">PDF, PNG, JPG, WebP, Jupyter notebooks, JSON, Markdown and text</div>
        <div className="row">
          <button className="btn" disabled={locked} onClick={() => inputRef.current?.click()}><FilePlus2 size={17} />Choose files</button>
          <button className="btn" disabled={locked} onClick={() => folderRef.current?.click()}><FolderOpen size={17} />Choose folder</button>
        </div>
        <input ref={inputRef} type="file" multiple accept={accepted} hidden onChange={choose} />
        <input ref={folderRef} type="file" multiple {...{ webkitdirectory: '' }} hidden onChange={choose} />
      </div>
      {notice && <p className="muted" role="status">{notice} {current.result === 'analysed' && <Link to={'/c/' + id + '/learn?analysed=1'}>View chapters</Link>}</p>}
      {!!skipped.length && <details className="skips"><summary>Skipped {skipped.length} {skipped.length === 1 ? 'item' : 'items'}</summary><ul>{skipped.map((s,i) => <li key={i}>{s}</li>)}</ul></details>}

      {pending.length > 0 && (
        <section className="file-section">
          <div className="section-tools">
            <h2>{busyUploading ? `Uploading ${complete} of ${pending.length}` : `Upload queue (${pending.length})`}</h2>
            <button className="btn" disabled={locked} onClick={() => { setPending([]); tasks.set({notice:'',result:undefined,error:undefined}); }}>Clear queue</button>
            <button className="btn" onClick={() => tasks.processAll()} disabled={locked}><CloudUpload size={17} />{busyUploading ? 'Uploading…' : failed === pending.length ? 'Retry failed files' : `Upload ${pending.length} ${pending.length === 1 ? 'file' : 'files'}`}</button>
            {!busyUploading && <button className="btn primary" disabled={locked || docs.length !== ready.length} onClick={() => tasks.processAll(true)}><Icon name="spark" />Upload and analyse</button>}
          </div>
          {busyUploading && <ProgressBar value={fileProgress(pending)} label="Upload progress" />}
          {!!failed && <p role="alert" className="err">{failed} failed. Retry or remove these files before analysis.</p>}
          <fieldset disabled={locked} className="table-wrap"><table className="files">
            <thead><tr><th>File</th><th>Type</th><th>Year</th><th>Mark scheme for</th><th /></tr></thead>
            <tbody>
              {pending.map((p) => (
                <tr key={p.key}>
                  <td>{p.path}{p.state === 'processing' && <div className="muted small">Page {p.done}/{p.total || '…'}</div>}{p.state === 'done' && <Icon name="check" />}{p.error && <div className="err small">{p.error}</div>}</td>
                  <td><select aria-label={`Type for ${p.path}`} value={p.kind} onChange={(e) => update(p.key, { kind: e.target.value as Doc['kind'] })}>{Object.entries(KIND_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></td>
                  <td><input className="year" value={p.year} disabled={p.state === 'processing'} onChange={(e) => update(p.key, { year: e.target.value.replace(/\D/g, '').slice(0, 4) })} placeholder="—" aria-label="Year" /></td>
                  <td>{p.kind === 'scheme' ? <select aria-label={`Paper for ${p.path}`} value={p.paperOf} onChange={(e) => update(p.key, { paperOf: e.target.value })}><option value="">(match by year/name)</option>{papers.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select> : <span className="muted">—</span>}</td>
                  <td><button className="iconbtn" aria-label={`Remove ${p.path}`} title="Remove from queue" onClick={() => setPending((x) => x.filter((y) => y.key !== p.key))}><X size={17} /></button></td>
                </tr>
              ))}
            </tbody>
          </table></fieldset>
        </section>
      )}

      <section className="file-section">
        <div className="section-tools"><h2>Uploaded files ({ready.length})</h2>
          {!!docs.length && <label className="search-field"><Search size={17} /><input type="search" aria-label="Find materials" placeholder="Find materials" value={query} onChange={e => setQuery(e.target.value)} /></label>}
        </div>
        {!!selected.length && <div className="recovery-line">
          <div><strong>{selected.length} selected</strong><p className="small muted">{affected.length ? `Linked chapters: ${affected.join(', ')}` : 'No linked chapters yet.'}</p></div>
          <button className="btn" disabled={locked} onClick={()=>setSelected([])}>Clear selection</button>
          <button className="btn primary" disabled={!canAnalyse} onClick={()=>{
            if (!confirm(`Read ${selected.length} selected file(s) again using AI? This replaces their saved analysis. Other completed files will be reused.`)) return;
            void tasks.analyse(undefined,selected); setSelected([]);
          }}>Reanalyse selected</button>
        </div>}
        {!visibleDocs.length && <p className="muted">{query ? 'No matching materials.' : bundle ? 'No uploaded files yet.' : 'Loading…'}</p>}
        {visibleDocs.length > 0 && (
          <fieldset disabled={locked} className="table-wrap"><table className="files">
            <thead><tr><th>File</th><th>Type</th><th>Year</th><th>Mark scheme for</th><th>Pages</th><th /></tr></thead>
            <tbody>
              {visibleDocs.map((d) => (
                <tr key={d.id}>
                  <td><label className="material-choice"><input type="checkbox" aria-label={`Select ${d.name}`} disabled={d.status!=='ready'} checked={selected.includes(d.id)} onChange={e=>setSelected(e.target.checked ? [...selected,d.id] : selected.filter(key=>key!==d.id))}/><span>{fileName(d.name)}{fileStatus(d) && <span className="muted small">{fileStatus(d)}</span>}</span></label>{d.status !== 'ready' && <div className="err small">{busyUploading ? 'Uploading…' : 'Incomplete upload: remove and upload again'}</div>}</td>
                  <td>
                    <select aria-label={`Type for ${d.name}`} value={d.autoKind ? 'auto' : d.kind} onChange={(e) => editDoc(d, { kind: e.target.value as Doc['kind'] })}>{Object.entries(KIND_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
                    {d.autoKind && d.kind !== 'auto' && <div className="muted small">Detected: {KIND_LABELS[d.kind]}{d.detectedTitle ? ` · ${d.detectedTitle}` : ''}</div>}
                  </td>
                  <td><input className="year" defaultValue={d.year || ''} onBlur={(e) => { const v = e.target.value.replace(/\D/g, '').slice(0, 4); if (String(d.year || '') !== v) editDoc(d, { year: (v ? Number(v) : null) as any }); }} aria-label="Year" placeholder="—" /></td>
                  <td>{d.kind === 'scheme' ? <select aria-label={`Paper for ${d.name}`} value={d.paperOf || ''} onChange={(e) => editDoc(d, { paperOf: e.target.value || null })}><option value="">(match by name)</option>{papers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select> : <span className="muted">—</span>}</td>
                  <td className="num">{d.pageCount}</td>
                  <td><button className="iconbtn" title="Remove material" aria-label={`Remove ${d.name}`} onClick={() => removeDoc(d)}><Trash2 size={17} /></button></td>
                </tr>
              ))}
            </tbody>
          </table></fieldset>
        )}
      </section>

      {!!ready.length && <div className="analyze-card">
        <div>
          {bundle?.course.analysis.status === 'done' && <p className="muted small">Reanalysis rebuilds the chapter list and reuses unchanged files.</p>}
          {ready.length > 0 && !anyAuto && !kinds.has('paper') && <p className="warn small">Tip: without past papers, generated questions will follow the exercise sheets' style instead.</p>}
        </div>
      </div>}

      {bundle && <section className='danger-zone' aria-labelledby='danger-title'>
        <h2 id='danger-title'>Remove</h2>
        <p className='muted small'>Deleted files are kept in the trash on this page; a deleted course can be restored from the home page for 30 days.</p>
        <div className='row wrap'>
          {!!docs.length && <button className="btn danger delete-materials" disabled={locked} onClick={removeAll}><Trash2 size={16} />Delete all files</button>}
          <CourseManage id={id} name={bundle.course.name} disabled={locked} show='delete' onRenamed={() => {}} />
        </div>
      </section>}
    </div>
  );
}
