import { useEffect, useRef, useState } from 'react';
import { RefreshCw, Save } from 'lucide-react';
import { api } from '../lib/api';
import { ProgressBar } from './Common';

const empty = {reported:0,input:0,output:0,cacheReports:0,cacheBase:0,cached:0,written:0,writeReports:0};
type Tokens = typeof empty;
type Group = { provider: string; task: string; count: number; failed: number; limited: number; tokens?: Tokens };
type Usage = { dailyLimit: number; paused: boolean; days: { date: string; count: number; reused?: number; groups: Group[] }[] };
function add(a:Tokens=empty,b:Tokens=empty) {
  const result={...a};
  for(const key of Object.keys(empty) as (keyof Tokens)[]) result[key]+=b[key];
  return result;
}
const fmt=(n:number)=>n.toLocaleString();
const providers: Record<string,string> = { claude:'Claude Code', codex:'Codex', antigravity:'Antigravity', api:'Direct API' };
const tasks: Record<string,string> = {
  classify:'File identification', map:'Reading files', organise:'Chapter outline', lesson:'Lessons',
  tutorial:'Tutorials', revision:'Revision sheets', quiz:'Quick quizzes', generate:'Practice questions',
  template:'Answer spaces', hint:'Hints', grade:'Grading', chat:'Tutor chat', connection:'Connection checks',
};

export function UsageSettings() {
  const [usage,setUsage] = useState<Usage>();
  const [limit,setLimit] = useState<string>();
  const [paused,setPaused] = useState<boolean>();
  const [week,setWeek] = useState(false);
  const [saving,setSaving] = useState(false);
  const [saved,setSaved] = useState(false);
  const [error,setError] = useState('');
  const [saveError,setSaveError] = useState('');
  const version = useRef(0);
  const refresh = async () => {
    const request = ++version.current;
    try {
      const next = await api.get<Usage>('/api/ai-usage');
      if (request !== version.current) return;
      setUsage(next); setError('');
    } catch {
      if (request === version.current) setError('Usage unavailable. Check the local server.');
    }
  };
  useEffect(()=>{
    if (saving) return;
    void refresh();
    const focus = () => { if (!document.hidden) void refresh(); };
    document.addEventListener('visibilitychange',focus);
    const timer = window.setInterval(focus,30000);
    return ()=>{version.current++;clearInterval(timer);document.removeEventListener('visibilitychange',focus);};
  },[saving]);

  const cap = limit ?? (usage?.dailyLimit ? String(usage.dailyLimit) : '');
  const pause = paused ?? usage?.paused ?? false;
  const dirty = usage && (pause !== usage.paused || Number(cap) !== usage.dailyLimit);
  const save = async () => {
    version.current++;
    setSaving(true); setSaveError(''); setSaved(false);
    try {
      const next = await api.put<Usage>('/api/ai-usage',{dailyLimit:Number(cap),paused:pause});
      setUsage(next); setLimit(undefined); setPaused(undefined); setSaved(true);
    } catch (err) { setSaveError((err as Error).message); }
    finally { setSaving(false); }
  };
  const groups = new Map<string,Group>();
  const days = usage?.days.slice(0,week ? 7 : 1) ?? [];
  for (const day of days) for (const group of day.groups) {
    const key = `${group.provider}/${group.task}`;
    const row = groups.get(key);
    if (!row) groups.set(key,{...group});
    else { row.count += group.count; row.failed += group.failed; row.limited += group.limited; row.tokens=add(row.tokens,group.tokens); }
  }
  const totals=Array.from(groups.values()).reduce((acc,g)=>add(acc,g.tokens),empty);
  const requests=days.reduce((sum,d)=>sum+d.count,0);
  const reused=days.reduce((sum,d)=>sum+(d.reused??0),0);
  const today = usage?.days[0].count ?? 0;
  return <section className="card usage-settings" aria-labelledby="usage-title">
    <div className="row"><h2 id="usage-title">AI usage</h2><span className="spacer"/>
      <button type="button" className="iconbtn" title="Refresh usage" aria-label="Refresh usage" disabled={saving} onClick={refresh}><RefreshCw size={17}/></button>
    </div>
    {error && <p className="err" role="alert">{error}</p>}
    {!usage && !error && <p role="status">Loading usage...</p>}
    {usage && <>
      <div className="usage-total"><strong>{today}{usage.dailyLimit ? ` / ${usage.dailyLimit}` : ''} requests today</strong>
        {usage.paused ? <span className="warn">New requests paused</span> : usage.dailyLimit > 0 && today >= usage.dailyLimit ? <span className="warn">Limit reached</span> : null}
      </div>
      {!!usage.dailyLimit && <ProgressBar value={100*today/usage.dailyLimit} label="Daily AI requests"/>}
      <p className="small muted">All courses, including retries and connection prompts. Resets at local midnight. Provider credits may differ.</p>
      <form className="usage-controls" onSubmit={e=>{e.preventDefault();if(dirty && !saving) void save();}}>
        <label>Daily request limit<input type="number" placeholder="Unlimited" min={1} max={10000} step={1} value={cap} disabled={saving}
          onChange={e=>{setLimit(e.target.value);setSaved(false);}}/></label>
        <label className="row"><input type="checkbox" checked={pause} disabled={saving} onChange={e=>{setPaused(e.target.checked);setSaved(false);}}/>Pause new AI requests</label>
        <button className="btn" disabled={!dirty || saving}><Save size={16}/>{saving?'Saving...':'Save limits'}</button>
        {saved && <span className="small muted" role="status">Saved</span>}
      </form>
      {saveError && <p className="err" role="alert">{saveError}</p>}
      <details className="usage-breakdown">
        <summary>Requests by provider and task</summary>
        <div className="usage-total"><select aria-label="Usage period" value={week?'week':'today'} onChange={e=>setWeek(e.target.value==='week')}>
          <option value="today">Today</option><option value="week">Last 7 days</option>
        </select><strong>{requests} requests</strong></div>
        <dl className="token-totals">
          <div><dt>Input tokens</dt><dd>{totals.reported?fmt(totals.input):'N/A'}</dd></div>
          <div><dt>Output tokens</dt><dd>{totals.reported?fmt(totals.output):'N/A'}</dd></div>
          <div><dt>Local reuses</dt><dd>{fmt(reused)}</dd></div>
          <div><dt>Fresh input</dt><dd>{totals.cacheReports?fmt(totals.cacheBase-totals.cached):'N/A'}</dd></div>
          <div><dt>Cached input</dt><dd>{totals.cacheReports?fmt(totals.cached):'N/A'}</dd></div>
          <div><dt>Cached share</dt><dd>{totals.cacheBase?(totals.cached*100/totals.cacheBase).toFixed(1)+'%':'N/A'}</dd></div>
        </dl>
        <p className="small muted">Token counts reported for {totals.reported} of {requests} requests. Fresh and cached input cover {totals.cacheReports} requests.{totals.writeReports>0 && ` Fresh input includes ${fmt(totals.written)} tokens written to cache.`}</p>
        {Array.from(groups.values()).sort((a,b)=>b.count-a.count).map(g=><div className="usage-group" key={`${g.provider}/${g.task}`}>
          <div>{tasks[g.task] || g.task}<div className="muted small">{providers[g.provider] || g.provider}</div>
            {!!g.tokens?.reported && <div className="small">{fmt(g.tokens.input)} in · {fmt(g.tokens.output)} out{g.tokens.cacheReports>0 && ` · ${fmt(g.tokens.cached)} cached`}</div>}
          </div>
          <div>{g.count}{g.failed>0 && <div className="small warn">{g.failed} failed{g.limited>0 ? ` (${g.limited} provider limit)` : ''}</div>}</div>
        </div>)}
      </details>
    </>}
  </section>;
}
