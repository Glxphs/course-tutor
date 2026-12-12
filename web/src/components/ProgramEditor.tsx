import { useEffect, useRef, useState } from 'react';
import { Play, Square, FlaskConical } from 'lucide-react';
import { basicSetup } from 'codemirror';
import { EditorView, keymap } from '@codemirror/view';
import { EditorState, Compartment } from '@codemirror/state';
import { indentWithTab } from '@codemirror/commands';
import { python } from '@codemirror/lang-python';
import { javascript } from '@codemirror/lang-javascript';
import { sql, SQLite } from '@codemirror/lang-sql';
import { cpp } from '@codemirror/lang-cpp';
import { java } from '@codemirror/lang-java';
import { oneDark } from '@codemirror/theme-one-dark';
import type { Program } from '../lib/answers';

const languages = { Python: python, JavaScript: javascript, SQL: () => sql({dialect:SQLite}), 'C++': cpp, Java: java };
type Props = { value: Program; change: (v:Program) => void; disabled:boolean; exam:boolean };
export default function ProgramEditor({ value,change,disabled,exam }:Props) {
  const parent = useRef<HTMLDivElement>(null);
  const latest = useRef({value,change});
  latest.current = {value,change};
  const editor = useRef<EditorView | null>(null);
  const access = useRef(new Compartment());
  const worker = useRef<Worker | null>(null);
  const timer = useRef<number>(0);
  const [busy,setBusy] = useState(false);
  const [result,setResult] = useState<{error?:string; output?:string; passed?:boolean}>();
  const runnable = !exam && ['Python','JavaScript','SQL'].includes(value.language);
  const lock = (locked:boolean) => [EditorState.readOnly.of(locked), EditorView.editable.of(!locked)];
  const stop = () => { worker.current?.terminate(); worker.current=null; clearTimeout(timer.current); setBusy(false); };
  useEffect(() => {
    const theme = new Compartment();
    const color = () => document.documentElement.dataset.theme === 'dark' ? oneDark : [];
    const view = new EditorView({parent:parent.current!,doc:latest.current.value.value,extensions:[
      basicSetup,keymap.of([indentWithTab]),theme.of(color()),access.current.of(lock(disabled)),
      languages[value.language as keyof typeof languages](),
      EditorView.contentAttributes.of({'aria-label':`Code answer ${value.label}`,spellcheck:'false'}),
      EditorView.updateListener.of(update => {
        if (!update.docChanged) return;
        setResult(undefined);
        latest.current.change({...latest.current.value,value:update.state.doc.toString()});
      }),
    ]});
    editor.current=view;
    const observer = new MutationObserver(() => view.dispatch({effects:theme.reconfigure(color())}));
    observer.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
    return () => {observer.disconnect();view.destroy();editor.current=null;stop();};
  },[value.language]);
  useEffect(() => { editor.current?.dispatch({effects:access.current.reconfigure(lock(disabled || busy))}); },[disabled,busy]);
  const run = (testing:boolean) => {
    if (!runnable || disabled || busy) return;
    setResult(undefined); setBusy(true);
    try {
      const w = new Worker(new URL('../lib/program.worker.ts',import.meta.url),{type:'module'});
      worker.current=w;
      w.onmessage=({data}) => {
        stop();
        setResult({...data,passed:testing && !data.error && value.expected?.trim() ? data.output === value.expected.trimEnd() : undefined});
      };
      w.onerror=() => {stop(); setResult({error:'Could not start the interpreter.'});};
      timer.current=window.setTimeout(() => {stop();setResult({error:'Execution time limit reached.'});},6000);
      w.postMessage({language:value.language,source:value.value + (testing ? '\n' + (value.tests || '') : '')});
    } catch (e:any) {stop();setResult({error:e.message});}
  };
  return <div className='program-editor'>
    <div className='row program-head'>
      <select aria-label='Programming language' disabled={disabled || busy} value={value.language} onChange={e => {setResult(undefined);change({...value,language:e.target.value});}}>
        {Object.keys(languages).map(l => <option key={l}>{l}</option>)}
      </select><span className='spacer'/>
      {runnable && (busy ? <button className='btn' onClick={stop}><Square size={14}/>Stop</button> : <button className='btn' onClick={() => run(false)} disabled={disabled || !value.value.trim()}><Play size={15}/>Run</button>)}
    </div>
    <div ref={parent} />
    {runnable && <details className='program-tests'><summary>Test case</summary>
      <textarea aria-label='Test code' rows={3} placeholder='Test code' value={value.tests || ''} disabled={disabled || busy} onChange={e => {setResult(undefined);change({...value,tests:e.target.value});}} />
      <textarea aria-label='Expected output' rows={2} placeholder='Expected output' value={value.expected || ''} disabled={disabled || busy} onChange={e => {setResult(undefined);change({...value,expected:e.target.value});}} />
      <button className='btn' disabled={disabled || busy || !value.value.trim()} onClick={() => run(true)}><FlaskConical size={15}/>Run test</button>
    </details>}
    {result && <div className='program-output' role='status'>
      <strong>{result.error ? 'Error' : result.passed === undefined ? 'Output' : result.passed ? 'Test passed' : 'Output differs'}</strong>
      <pre>{result.error || result.output || 'No output'}</pre>
    </div>}
  </div>;
}
