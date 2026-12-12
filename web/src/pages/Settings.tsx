import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { Icon } from '../components/Icon';
import { UsageSettings } from '../components/UsageSettings';
import { Save, Trash2 } from 'lucide-react';

type Engine = 'claude' | 'antigravity' | 'codex' | 'api';
type TaskOverride = { provider: '' | Engine; model: string; effort: string };
type TaskInfo = { id: string; label: string; light?: boolean; effective: { provider: Engine; model: string; effort: string } };
type Settings = {
  provider: Engine; capability: 'full' | 'readonly'; model: string; analysisModel: string; effort: string; authMode: 'subscription' | 'apikey'; claudePath: string;
  agyModel: string; agyAnalysisModel: string; agyPath: string; apiKeyPresent: boolean; bankTemplates: 'on' | 'off';
  codexModel: string; codexAnalysisModel: string; codexPath: string;
  apiEndpoint: string; apiModel: string; apiAnalysisModel: string; apiEffort: string; apiKeyConfigured: boolean;
  tasks: Record<string, TaskOverride>; taskList: TaskInfo[];
};
type Models = { claude: { id: string; label: string }[]; antigravity: { id: string; label: string }[]; agyFound: boolean };
const ENGINE_NAME: Record<Engine, string> = { claude: 'Claude Code', antigravity: 'Antigravity', codex: 'Codex', api: 'Direct API' };
const EFFORTS: [string, string][] = [['', 'Default'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['xhigh', 'Extra high'], ['max', 'Max']];
const API_EFFORTS: [string, string][] = [['', 'Default'], ['none', 'None'], ['minimal', 'Minimal'], ...EFFORTS.slice(1)];

function TaskModels({ s, models, onSave }: { s: Settings; models: Models | null; onSave: (tasks: Record<string, TaskOverride>) => void }) {
  const ov = (id: string): TaskOverride => s.tasks?.[id] || { provider: '', model: '', effort: '' };
  const set = (id: string, patch: Partial<TaskOverride>) => {
    const cur = ov(id);
    const next = { ...cur, ...patch };
    if (patch.provider !== undefined && patch.provider !== cur.provider) next.model = ''; // a model name belongs to one engine
    onSave({ [id]: next });
  };
  const customised = Object.keys(s.tasks || {}).length > 0;
  return (
    <section className="card">
      <details open={customised}>
      <summary>Models for each task</summary>
      <datalist id="models-claude">{models?.claude.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</datalist>
      <datalist id="models-antigravity">{models?.antigravity.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</datalist>
      <div className="table-wrap">
        <table className="task-table">
          <thead><tr><th>Task</th><th>Engine</th><th>Model</th><th>Effort</th></tr></thead>
          <tbody>
            {s.taskList.map((t) => {
              const o = ov(t.id);
              const eng = (o.provider || s.provider) as Engine;
              const efforts = eng === 'api' ? API_EFFORTS : EFFORTS;
              return (
                <tr key={t.id}>
                  <td className="task-name">{t.label}<div className="eff">Now: {ENGINE_NAME[t.effective.provider]} · {t.effective.model || 'engine default'}{t.effective.effort ? ` · ${t.effective.effort}` : ''}</div></td>
                  <td>
                    <select aria-label={`Engine for ${t.label}`} value={o.provider} onChange={(e) => set(t.id, { provider: e.target.value as TaskOverride['provider'] })}>
                      <option value="">Default ({ENGINE_NAME[s.provider]})</option>
                      <option value="claude">Claude Code</option>
                      <option value="codex">Codex</option>
                      <option value="api">Direct API</option>
                      <option value="antigravity" disabled={models ? !models.agyFound : false}>Antigravity{models && !models.agyFound ? ' (not found)' : ''}</option>
                    </select>
                  </td>
                  <td>
                    <input key={`${t.id}-${eng}-${o.model}`} aria-label={`Model for ${t.label}`} list={`models-${eng}`} defaultValue={o.model}
                      placeholder={`Default (${(!o.provider || o.provider === s.provider) && !o.model ? t.effective.model || 'engine default' : 'engine default'})`}
                      onBlur={(e) => e.target.value.trim() !== o.model && set(t.id, { model: e.target.value.trim() })}
                      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
                  </td>
                  <td>
                    <select aria-label={`Effort for ${t.label}`} value={efforts.some(([v]) => v === o.effort) ? o.effort : ''} onChange={(e) => set(t.id, { effort: e.target.value })}>
                      {efforts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="muted small">Use a model ID from your provider, or leave it blank for the default model.</p>
      {customised && <button className="btn" onClick={() => onSave(Object.fromEntries(s.taskList.map((t) => [t.id, { provider: '', model: '', effort: '' }])))}>Reset all tasks to default</button>}
      </details>
    </section>
  );
}

function ApiSettings({ s, onSaved }: { s: Settings; onSaved: (next: Settings) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(form: HTMLFormElement, remove: boolean) {
    setBusy(true);
    setError('');
    try {
      const fields = Object.fromEntries(new FormData(form));
      if (!String(fields.apiKey).trim()) delete fields.apiKey;
      const next = await api.put<Settings>('/api/settings', remove ? { apiKey: '' } : fields);
      form.reset();
      onSaved(next);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  return <form key={JSON.stringify([s.apiEndpoint,s.apiModel,s.apiAnalysisModel,s.apiEffort,s.apiKeyConfigured])}
    onSubmit={e => { e.preventDefault(); void submit(e.currentTarget, false); }}>
    <label className="field">API endpoint
      <input type="url" required name="apiEndpoint" defaultValue={s.apiEndpoint} placeholder="https://example.com/v1" />
    </label>
    <p className="small muted">OpenAI-compatible base URL or full Chat Completions URL. This endpoint receives course content and submitted work.</p>
    <label className="field">API key
      <input type="password" name="apiKey" autoComplete="new-password" placeholder={s.apiKeyConfigured ? 'Key saved. Leave blank to keep it.' : 'Bearer key (optional on localhost)'} />
    </label>
    <p className="small muted">Stored in plain text in <code>data/settings.json</code>. Changing the endpoint clears the saved key.</p>
    <label className="field">Default model
      <input required name="apiModel" defaultValue={s.apiModel} placeholder="Model ID" />
    </label>
    <label className="field">Model for reading files and preparing answer spaces
      <input name="apiAnalysisModel" defaultValue={s.apiAnalysisModel} placeholder="Same as default model" />
    </label>
    <label className="field">Thinking effort
      <select name="apiEffort" defaultValue={s.apiEffort}>
        {API_EFFORTS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
    </label>
    <p className="small muted">PDFs and handwritten answers require a model that accepts images. Direct API calls have no file, code or web tools.</p>
    <div className="row">
      <button type="submit" className="btn primary" disabled={busy}><Save size={16}/>Save API settings</button>
      {s.apiKeyConfigured && <button type="button" className="btn" disabled={busy} onClick={e => submit(e.currentTarget.form!, true)}><Trash2 size={16}/>Remove key</button>}
    </div>
    {error && <p role="alert" className="err">{error}</p>}
  </form>;
}

export function SettingsPage() {
  const [s, setS] = useState<Settings | null>(null);
  const [status, setStatus] = useState<any>(null);
  const [saved, setSaved] = useState(false);
  const [checking, setChecking] = useState(false);
  const [prefetch,setPrefetch]=useState(()=>{try{return localStorage.getItem('prefetch-lessons')==='on';}catch{return false;}});
  const [storageError,setStorageError]=useState(false);
  const [models, setModels] = useState<Models | null>(null);
  useEffect(() => { api.get<Settings>('/api/settings').then(setS); api.get<Models>('/api/models').then(setModels).catch(() => {}); }, []);
  useEffect(() => {
    let active = true;
    let timer: number;
    const poll = async () => {
      const next = await api.get<any>('/api/status').catch(() => ({ message: 'Server not reachable' }));
      if (!active) return;
      setStatus(next);
      if (next.checking) timer = window.setTimeout(poll, 1500);
    };
    poll();
    window.addEventListener('engine-change', poll);
    return () => { active = false; clearTimeout(timer); window.removeEventListener('engine-change', poll); };
  }, []);
  if (!s) return <div className="page"><div className="skeleton" style={{ height: 300 }} /></div>;

  const save = async (patch: Partial<Settings>) => {
    setS({ ...s, ...patch, tasks: patch.tasks ? { ...s.tasks, ...patch.tasks } : s.tasks });
    const fresh = await api.put<Settings>('/api/settings', patch);
    window.dispatchEvent(new Event('engine-change'));
    setS((cur) => cur && { ...cur, ...fresh }); // server recomputes what each task will use
    setSaved(true); setTimeout(() => setSaved(false), 1500);
  };
  const check = async () => {
    setChecking(true);
    try { setStatus(await api.post('/api/status/refresh')); window.dispatchEvent(new Event('engine-change')); }
    finally { setChecking(false); }
  };

  return (
    <div className="page narrow">
      <div className="crumbs"><Link to="/">All courses</Link> / Settings</div>
      <h1>Settings</h1>

      <section className="card">
        <h2>AI engine</h2>
        <label className="field">Engine
          <select value={s.provider} onChange={(e) => save({ provider: e.target.value as Engine })}>
            <option value="claude">Claude Code (claude)</option>
            <option value="codex">Codex CLI (codex)</option>
            <option value="antigravity">Antigravity CLI (agy)</option>
            <option value="api">Direct API (OpenAI-compatible)</option>
          </select>
        </label>
        <div className={`status-line ${status?.ok ? 'ok' : 'bad'}`}>
          <span className="dot" /> {status ? (status.checking ? 'Checking…' : status.ok && !status.localOnly ? `${status.name || 'Engine'} connected` : status.message) : 'Checking…'}
          <span className="spacer" />
          <button className="btn" onClick={check} disabled={checking}><Icon name="refresh" size={16} /> {checking ? 'Checking…' : 'Check again'}</button>
        </div>
        {status?.localOnly && <p className="small muted">A manual connection check uses one AI request.</p>}
        {status?.exe && <p className="muted small">Using: <code>{status.exe}</code></p>}
        {status?.kind === 'not_logged_in' && <p className="warn small">Open a terminal and run <code>{s.provider === 'codex' ? 'codex login' : s.provider === 'antigravity' ? 'agy login' : 'claude auth login'}</code>, then press “Check again”.</p>}

        {s.provider === 'api' ? <ApiSettings s={s} onSaved={next => {
          setS(next);
          window.dispatchEvent(new Event('engine-change'));
          setSaved(true); setTimeout(() => setSaved(false), 1500);
        }} /> : <>
        <label className="field">What the tutor may do
          <select value={s.capability} onChange={(e) => save({ capability: e.target.value as Settings['capability'] })}>
            <option value="full">Full: run code to check answers and plot figures, search the web, write files in the course folder</option>
            <option value="readonly">Read-only: only read the course files (faster, safest)</option>
          </select>
        </label>
        <p className="muted small">Identifying and reading uploaded files, and copying answer spaces from past papers, always run read-only.</p>

        {s.provider === 'codex' ? (
          <div key="codex">
            <label className="field">Default model
              <input defaultValue={s.codexModel} placeholder="Codex default" onBlur={e => e.target.value !== s.codexModel && save({ codexModel: e.target.value.trim() })} />
            </label>
            <label className="field">Model for reading files and preparing answer spaces
              <input defaultValue={s.codexAnalysisModel} placeholder="Same as default model" onBlur={e => e.target.value !== s.codexAnalysisModel && save({ codexAnalysisModel: e.target.value.trim() })} />
            </label>
            <label className="field">Codex executable
              <input defaultValue={s.codexPath} placeholder="Find automatically" onBlur={e => e.target.value !== s.codexPath && save({ codexPath: e.target.value.trim() })} />
            </label>
          </div>
        ) : s.provider === 'claude' ? (
          <>
            <label className="field">Sign-in method
              <select value={s.authMode} onChange={(e) => save({ authMode: e.target.value as Settings['authMode'] })}>
                <option value="subscription">My Claude subscription (Claude Code's own login)</option>
                <option value="apikey">Anthropic API key from .env</option>
              </select>
            </label>
            {s.authMode === 'apikey' && <p className={`small ${s.apiKeyPresent ? 'muted' : 'warn'}`}>{s.apiKeyPresent ? 'ANTHROPIC_API_KEY found in the environment.' : 'Put ANTHROPIC_API_KEY=... in the .env file next to start.cmd, then restart the app.'}</p>}
            <label className="field">Default model (lessons, questions, hints, marking, chat)
              <select value={s.model} onChange={(e) => save({ model: e.target.value })}>
                <option value="opus">Opus (best quality, default)</option>
                <option value="sonnet">Sonnet (faster)</option>
                <option value="fable">Fable</option>
                <option value="haiku">Haiku (fastest, lowest quality)</option>
              </select>
            </label>
            <label className="field">Default light model (identifying and reading files, answer spaces)
              <select value={s.analysisModel} onChange={(e) => save({ analysisModel: e.target.value })}>
                <option value="sonnet">Sonnet (default: good and quick)</option>
                <option value="opus">Opus (most accurate, slower)</option>
                <option value="haiku">Haiku</option>
              </select>
            </label>
            <label className="field">Claude Code executable (blank = find automatically)
              <input defaultValue={s.claudePath} placeholder="C:\\...\\claude.exe" onBlur={(e) => e.target.value !== s.claudePath && save({ claudePath: e.target.value.trim() })} />
            </label>
          </>
        ) : (
          <>
            <label className="field">Model for lessons, questions, hints and marking (blank = agy default; see <code>agy models</code>)
              <input defaultValue={s.agyModel} placeholder="e.g. gemini-4-neon-high or claude-opus-5-5-high" onBlur={(e) => e.target.value !== s.agyModel && save({ agyModel: e.target.value.trim() })} />
            </label>
            <label className="field">Model for reading uploaded files (blank = same as above)
              <input defaultValue={s.agyAnalysisModel} placeholder="e.g. gemini-4-neon-medium" onBlur={(e) => e.target.value !== s.agyAnalysisModel && save({ agyAnalysisModel: e.target.value.trim() })} />
            </label>
            <label className="field">agy executable (blank = find automatically)
              <input defaultValue={s.agyPath} placeholder="C:\\...\\agy.exe" onBlur={(e) => e.target.value !== s.agyPath && save({ agyPath: e.target.value.trim() })} />
            </label>
          </>
        )}
        <label className="field">Thinking effort
          <select value={s.effort} onChange={(e) => save({ effort: e.target.value })}>
            <option value="">Default</option>
            <option value="low">Low</option>
            <option value="medium">Medium</option>
            <option value="high">High</option>
            <option value="xhigh">Extra high</option>
          </select>
        </label>
        </>}
        <label className="field">Answer spaces for past-paper questions
          <select value={s.bankTemplates} onChange={(e) => save({ bankTemplates: e.target.value as Settings['bankTemplates'] })}>
            <option value="on">On: print the paper's empty tables and diagrams on your answer page (one extra call per problem, first time only)</option>
            <option value="off">Off: always start from a blank page</option>
          </select>
        </label>
        <label className="row"><input type="checkbox" checked={prefetch} onChange={e=>{
          try {localStorage.setItem('prefetch-lessons',e.target.checked?'on':'off');setPrefetch(e.target.checked);setStorageError(false);}
          catch {setStorageError(true);}
        }}/>Prepare the next lesson in the background (uses AI credits)</label>
        {storageError && <p className="err">Could not save this preference on this device.</p>}
        {saved && <p className="muted small">Saved.</p>}
      </section>

      <UsageSettings />

      <TaskModels s={s} models={models} onSave={(tasks) => save({ tasks } as Partial<Settings>)} />

      <section className="card">
        <h2>How this app uses the AI</h2>
        <ul className="small">
          <li>Course Tutor sends course content to the selected provider through a local CLI or directly to your API endpoint.</li>
          <li>It is a personal tool: the server only accepts connections from this computer (127.0.0.1) and has no accounts or sharing.</li>
          <li>CLI calls start in this course's folder. In Full mode the tutor can run code, search the web and write files there (it is told to stay inside the course folder); in Read-only mode it can only read the course files. Your MCP servers, plugins and global instructions are not loaded for Claude Code calls.</li>
          <li>Usage counts toward your normal plan limits. Subscription logins are for your own individual use: if you build this for other people, switch to an API key.</li>
        </ul>
      </section>
    </div>
  );
}
