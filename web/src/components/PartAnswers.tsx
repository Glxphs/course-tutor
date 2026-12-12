import { Fragment, useId, useMemo, lazy, Suspense } from 'react';
import { CodeXml, Sigma } from 'lucide-react';
import { FormulaEditor } from './FormulaEditor';
const ProgramEditor = lazy(() => import('./ProgramEditor'));
import { Keyboard, ListChecks, NotebookPen, PencilLine } from 'lucide-react';
import { Answers, blankCell, countBlanks, inputBlocks, Part, partMode } from '../lib/answers';
import { MathMarkdown } from './Common';
import { InkCanvas } from './InkCanvas';
import { tablePad } from '../lib/ink';
import { extras, newGrid, type ExtraMode } from '../lib/structured';
import { DiagramEditor, GridEditor } from './StructuredAnswer';

export function ModePicker({ inline, choose, disabled }: { inline: boolean; choose: (perQuestion: boolean) => void; disabled: boolean }) {
  return <div className="mode-picker" role="group" aria-label="Answer layout">
    <button type="button" aria-pressed={inline} disabled={disabled} onClick={() => choose(true)}><ListChecks size={17} />Per question</button>
    <button type="button" aria-pressed={!inline} disabled={disabled} onClick={() => choose(false)}><NotebookPen size={17} />Full sheet</button>
  </div>;
}

type Props = { courseId: string; answers: Answers; change: (a: Answers) => void; disabled: boolean; exam?: boolean };

function AnswerPart({ part, index, courseId, answers, change, disabled, exam = false }: Props & { part: Part; index: number }) {
  const groupId = useId();
  const blocks = useMemo(() => inputBlocks(part.prompt).map(block => block.kind === 'text'
    ? { ...block, blanks: countBlanks(block.source) } : block), [part.prompt]);
  const grids = useMemo(() => blocks.flatMap(block => block.kind === 'table'
    ? [block.rows.map(row => row.map(cell => blankCell(cell) ? '' : cell.replace(/[$*`]/g, '')))] : []), [blocks]);
  const firstField = blocks.findIndex(block => block.kind === 'table' || block.blanks > 0);
  const mode = partMode(answers, index);
  const picker = <div className="part-method">
    <span>Answer {part.label}</span>
    <div className="mode-picker" role="group" aria-label={`Answer method for ${part.label}`}>
      {([['type', 'Type', Keyboard], ['draw', 'Draw', PencilLine], ['code', 'Code', CodeXml], ['math', 'Math', Sigma]] as const).map(([value, label, Glyph]) =>
        <button key={value} type="button" aria-pressed={mode === value} disabled={disabled}
          onClick={() => change({ ...answers, partModes: { ...answers.partModes, [index]: value } })}>
          <Glyph size={16} />{label}
        </button>)}
      <select disabled={disabled} aria-label={`More answer methods for ${part.label}`} className={mode in extras?'extra-active':''} value={mode in extras?mode:''} onChange={e=>change({...answers,partModes:{...answers.partModes,[index]:e.target.value as ExtraMode}})}>
        <option value="" disabled>More</option>
        {Object.entries(extras).map(([key,title])=><option key={key} value={key}>{title}</option>)}
      </select>
    </div>
  </div>;
  if (mode==='graph' || mode==='tree' || mode==='trace' || mode==='classify') {
    const template=grids.length===1 && (mode!=='classify' || grids[0].slice(1).every(row=>row[0] && row.slice(1).every(c=>!c))) ? grids[0] : undefined;
    return <>
      <MathMarkdown text={part.prompt} courseId={courseId}/>{picker}
      {mode==='tree' || mode==='graph' ?
        <DiagramEditor key={mode} kind={mode} disabled={disabled} value={answers[mode]?.[index] || {label:part.label,nodes:[],edges:[]}}
          change={v=>change({...answers,[mode]:{...answers[mode],[index]:v}})}/> :
        <GridEditor key={mode} kind={mode} disabled={disabled} value={answers[mode]?.[index] || newGrid(part.label,mode,template)}
          change={v=>change({...answers,[mode]:{...answers[mode],[index]:v}})}/>}
    </>;
  }
  if (mode === 'code' || mode === 'math') {
    const language = /\bsql\b|\bselect\b.*\bfrom\b/i.test(part.prompt) ? 'SQL' : /javascript|```js\b/i.test(part.prompt) ? 'JavaScript' : /\bjava\b/i.test(part.prompt) ? 'Java' : /c\+\+|```cpp/i.test(part.prompt) ? 'C++' : 'Python';
    return <>
      <MathMarkdown text={part.prompt} courseId={courseId} />
      {picker}
      {mode === 'code' ? <Suspense fallback={<div className='skeleton' style={{height:200}} />}>
        <ProgramEditor disabled={disabled} exam={exam} value={answers.programs?.[index] || { label:part.label,language,value:'' }}
          change={program => change({...answers,programs:{...answers.programs,[index]:program}})} />
      </Suspense> : <FormulaEditor disabled={disabled} value={answers.formulas?.[index] || {label:part.label,value:'',units:'',working:''}}
        change={formula => change({...answers,formulas:{...answers.formulas,[index]:formula}})} />}
    </>;
  }
  if (mode === 'draw') return <>
    {blocks.map((block, b) => block.kind === 'text' && <MathMarkdown key={b} text={block.source} courseId={courseId} />)}
    {picker}
    <InkCanvas key={grids.length} compact initial={tablePad(answers.pads[index]?.doc, grids)} disabled={disabled}
      onChange={doc => change({ ...answers, pads: { ...answers.pads, [index]: { label: part.label, doc } } })} />
  </>;
  const field = (id: string, name: string) => {
    const key = `${index}:${id}`;
    const label = `${part.label} ${name}`.trim();
    return {
      disabled, 'aria-label': label, value: answers.typed[key]?.value || '',
      onChange: (e: React.ChangeEvent<HTMLTextAreaElement | HTMLInputElement>) => change({ ...answers,
        typed: { ...answers.typed, [key]: { label, value: e.target.value } },
      }),
    };
  };
  if (part.choices && part.stem) {
    const key = `${index}:choice`;
    const selected = answers.typed[key]?.value.split(', ').filter(Boolean) || [];
    const select = (labels:string[]) => change({...answers,typed:{...answers.typed,[key]:{label:'Selected answer',value:labels.sort().join(', ')}}});
    return <>
      <MathMarkdown text={part.stem} courseId={courseId} />
      {picker}
      <fieldset className='paper-choices' disabled={disabled}>
        <legend>{part.multiple ? 'Select all that apply' : 'Select one answer'}</legend>
        {part.choices.map(({label,body}) => <label key={label} className='quiz-choice'>
          <input type={part.multiple ? 'checkbox' : 'radio'} name={groupId} checked={selected.includes(label)}
            onChange={()=>select(!part.multiple ? [label] : selected.includes(label) ? selected.filter(l=>l!==label) : [...selected,label])}/>
          <div><MathMarkdown text={body} courseId={courseId}/></div>
        </label>)}
        <button type='button' className='linkbtn' disabled={!selected.length} onClick={()=>select([])}>Clear selection</button>
      </fieldset>
      <textarea className='part-response' rows={2} placeholder='Additional working' {...field('response','Working')} />
    </>;
  }
  const code = /```|\b(?:output|program|code)\b/i.test(part.prompt);
  const table = blocks.some(b => b.kind === 'table');
  let blanks = 0, tables = 0;
  return <>
    {blocks.map((block, b) => {
      if (block.kind === 'text') {
        const body = block.source;
        const spaces = Array.from({length: block.blanks});
        return <div key={b}>
          <MathMarkdown text={body} courseId={courseId} />
          {b === firstField && picker}
          {spaces.length > 0 && <div className="fill-fields">{spaces.map((_, n) => {
            const name = `Blank ${++blanks}`;
            return <label key={n}>{name}<input {...field(`${b}:${n}`, name)} /></label>;
          })}</div>}
        </div>;
      }
      const [headers, ...rows] = block.rows;
      tables++;
      return <Fragment key={b}>
        {b === firstField && picker}
        <div className="entry-grid"><table aria-label={`Answer table ${part.label}`}>
        <thead><tr>{headers.map((h, j) => <th scope="col" key={j}><MathMarkdown text={h} courseId={courseId} /></th>)}</tr></thead>
        <tbody>{rows.map((row, i) => <tr key={i}>{row.map((cell, j) => {
          const name = `Table ${tables}, row ${i + 1}, ${headers[j] || `column ${j + 1}`}`;
          return <td key={j}>{blankCell(cell) ? <input autoComplete="off" {...field(`${b}:${i}:${j}`, name)} /> : <MathMarkdown text={cell} courseId={courseId} />}</td>;
        })}</tr>)}</tbody>
      </table></div></Fragment>;
    })}
    {firstField < 0 && picker}
    <textarea className={code ? 'part-response code-response' : 'part-response'} rows={table || blanks ? 2 : code ? 3 : 4}
      placeholder={table && /prediction|predicted/i.test(part.prompt) ? 'Your prediction' : table || blanks ? 'Additional answer or working' : 'Your answer'} spellCheck={!code} {...field('response', 'Answer')} />
  </>;
}

export type PartGrade = { index: number; label: string; skill: string; category: string; feedback: string; awarded: number; max: number; hintsUsed?: number };

export function PartFeedback({ result, courseId }: { result: PartGrade; courseId: string }) {
  return <div className='part-feedback'>
    <div className='row'><strong>{result.label} · {result.skill}</strong><span className='spacer' />{result.awarded}/{result.max}</div>
    {!!result.hintsUsed && <div className='small muted'>{result.hintsUsed} {result.hintsUsed===1?'hint':'hints'} used</div>}
    <MathMarkdown text={result.feedback} courseId={courseId} />
  </div>;
}

export function PartAnswers({ parts, results, hints, ...props }: Props & { parts: Part[]; results?: PartGrade[]; hints?: (index:number)=>React.ReactNode }) {
  return <div className="part-answers">{parts.map((part, index) => <section key={index} tabIndex={-1} data-part={index} aria-label={`Question ${part.label}`}>
    <AnswerPart {...props} part={part} index={index} />
    {hints?.(index)}
    {results?.[index] && <PartFeedback result={results[index]} courseId={props.courseId} />}
  </section>)}</div>;
}
