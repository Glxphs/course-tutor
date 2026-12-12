import { questionParts } from './questionParts.js';
export { questionParts } from './questionParts.js';
import MarkdownIt from 'markdown-it';
import { contentBottom, emptyDoc, InkDoc, isEmptyDoc, Stroke, textLayout } from './ink';
import { diagramStrokes, extras, gridProgress, type Diagram, type Grid, type ExtraMode } from './structured';

export type PartMode = 'type' | 'draw' | 'code' | 'math' | ExtraMode;
export type Program = { label: string; language: string; value: string; tests?: string; expected?: string };
export type Formula = { label: string; value: string; units: string; working: string };
export type Mode = 'sheet' | PartMode;
export type Answers = {
  // Existing drafts use the inline mode as the default for every part.
  mode: Mode;
  lastInline?: PartMode;
  partModes?: Record<number, PartMode>;
  programs?: Record<string, Program>;
  formulas?: Record<string, Formula>;
  graph?: Record<string,Diagram>;
  tree?: Record<string,Diagram>;
  trace?: Record<string,Grid>;
  classify?: Record<string,Grid>;
  typed: Record<string, { label: string; value: string }>;
  pads: Record<string, { label: string; doc: InkDoc }>;
};
export type Draft = InkDoc & { answers?: Answers };
export type Part = import('./questionParts.js').QuestionPart;

// Existing drafts address the old split by index. Keep those fields editable.
export function usesSplitDraft(a?: Answers) {
  if (!a) return false;
  const records = [a.typed,a.pads,a.programs,a.formulas,a.graph,a.tree,a.trace,a.classify];
  return Object.keys(a.partModes || {}).some(key => Number(key)>0) || records.some(record =>
    Object.entries(record || {}).some(([key,value]) => Number(key.split(':')[0])>0 || value.label?.startsWith('(')));
}

export function inlineDefault(answers: Answers): PartMode {
  return answers.mode === 'sheet' ? answers.lastInline ?? 'type' : answers.mode;
}

export function partMode(answers: Answers, index: number): PartMode {
  return answers.partModes?.[index] ?? inlineDefault(answers);
}

export function preferredMode(): Mode {
  try {
    const value = localStorage.getItem('answer-mode');
    if (value === 'type' || value === 'draw') return value;
  } catch { /* storage disabled */ }
  return 'sheet';
}

const md = new MarkdownIt({ html: true });

export function countBlanks(source: string) {
  const text = md.parse(source, {}).filter(t => t.type === 'inline').map(t => t.content).join('\n');
  return text.replace(/`[^`]*`/g, '').match(/(?<!\w)_{3,}(?!\w)|\[\s{2,}\]|\\underline\{\\(?:quad|qquad|hspace\{[^}]+\})\}/g)?.length || 0;
}

export type Block = { kind: 'text'; source: string } | { kind: 'table'; rows: string[][] };

// Some exercises give data only on the printed page. Read the grid as text,
// without mounting the supplied SVG in the page.
export function answerParts(prompt: string, svg?: string, legacy = false) {
  const parts = questionParts(prompt,legacy);
  if (parts[0]?.choices) return parts;
  if (!svg) return parts;
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
  const n = (el: Element, attr: string) => Number(el.getAttribute(attr));
  const texts = [...doc.querySelectorAll('text')].map(el => ({ x: n(el,'x'), y: n(el,'y'), value: el.textContent?.trim() || '' }));
  const lines = [...doc.querySelectorAll('line')].map(el => ({x:n(el,'x1'), y:n(el,'y1'), end:n(el,'x2'), bottom:n(el,'y2')}));
  for (const rect of doc.querySelectorAll('rect')) {
    const x = n(rect,'x'), y = n(rect,'y'), end = x + n(rect,'width'), bottom = y + n(rect,'height');
    lines.push({x,y,end,bottom:y}, {x,y:bottom,end,bottom}, {x,y,end:x,bottom}, {x:end,y,end,bottom});
  }
  const sorted = (a: number[]) => [...new Set(a)].sort((a,b) => a-b);
  const spans = new Set(lines.filter(l => l.y === l.bottom).map(l => `${l.x}:${l.end}`));
  for (const span of spans) {
    const [left,right] = span.split(':').map(Number);
    const ys = sorted(lines.filter(l => l.x === left && l.end === right && l.y === l.bottom).map(l => l.y));
    if (ys.length < 3 || ys.length > 101) continue;
    const xs = sorted(lines.filter(l => l.x === l.end && l.x >= left && l.x <= right && l.y <= ys[0] && l.bottom >= ys[ys.length-1]).map(l => l.x));
    if (xs.length < 3 || xs.length > 31 || xs[0] !== left || xs[xs.length-1] !== right) continue;
    const rows = ys.slice(1).map((bottom,i) => xs.slice(1).map((end,j) => texts
      .filter(t => t.x >= xs[j] && t.x < end && t.y > ys[i] && t.y <= bottom)
      .map(t => t.value).join(' ').replace(/\s+/g,' ').replace(/[|<>\[\]\\]/g, '\\$&')));
    if (!rows[0].some(Boolean) || !rows.slice(1).some(row => row.some(blankCell))) continue;
    const label = texts.filter(t => t.y <= ys[0] && /^\([a-z0-9]+\)/i.test(t.value)).sort((a,b) => b.y-a.y)[0]?.value;
    const part = parts.length === 1 ? parts[0] : parts.find(p => label ? label.startsWith(p.label) : /table|grid/i.test(p.prompt));
    if (!part || inputBlocks(part.prompt).some(b => b.kind === 'table')) continue;
    rows.splice(1,0,rows[0].map(() => '---'));
    part.prompt += '\n\n' + rows.map(row => `| ${row.join(' | ')} |`).join('\n');
  }
  return parts;
}
export const blankCell = (s: string) => /^(?:\s*|[_…?]{1,}|\.{3,}|\$?\\(?:square|Box|dots|cdots|ldots|blank|boxed\{\s*\}|underline\{\s*\})\$?|\[\s*\])$/i.test(s.trim());

export function inputBlocks(source: string): Block[] {
  const blocks: Block[] = [];
  const lines = source.split('\n');
  const tokens = md.parse(source, {});
  let start = 0;
  for (const [i, token] of tokens.entries()) {
    if (token.type !== 'table_open' || !token.map) continue;
    const rows: string[][] = [];
    for (let k = i + 1; k < tokens.length && tokens[k].type !== 'table_close'; k++) {
      const cell = tokens[k];
      if (cell.type === 'tr_open') rows.push([]);
      if (cell.type === 'inline') rows[rows.length - 1].push(cell.content);
    }
    if (!rows.slice(1).some(row => row.some(blankCell))) continue;
    if (token.map[0] > start) blocks.push({ kind: 'text', source: lines.slice(start, token.map[0]).join('\n') });
    blocks.push({ kind: 'table', rows });
    start = token.map[1];
  }
  if (start < lines.length) blocks.push({ kind: 'text', source: lines.slice(start).join('\n') });
  return blocks;
}

export function sheetTemplate(prompt: string) {
  if (!prompt.includes('|')) return '';
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const add = (tag: string, attrs: Record<string,string | number>, text = '') => {
    const el = document.createElementNS(svg.namespaceURI, tag);
    for (const [k,v] of Object.entries(attrs)) el.setAttribute(k,String(v));
    el.textContent = text;
    svg.appendChild(el);
  };
  let y = 0;
  for (const part of questionParts(prompt)) for (const block of inputBlocks(part.prompt)) {
    if (block.kind !== 'table') continue;
    y += 40;
    add('text', {x:20, y:y-10, 'font-size':22}, part.label);
    const width = 960 / block.rows[0].length;
    for (const row of block.rows) {
      row.forEach((value,j) => {
        const x = 20 + width*j;
        add('rect', {x,y,width,height:68,fill:'none',stroke:'#8190a4'});
        if (blankCell(value)) return;
        const label = value.replace(/[$*]/g,'');
        const size = Math.min(23, (width - 12) / (label.length * .6));
        add('text', {x:x+width/2,y:y+41,'text-anchor':'middle','font-size':size}, label);
      });
      y += 68;
    }
  }
  svg.setAttribute('viewBox', '0 0 1000 ' + (y+10));
  svg.setAttribute('font-family', 'Arial');
  return y ? new XMLSerializer().serializeToString(svg) : '';
}

export type AnswerReview = { started: boolean; sheet?: boolean; missing: string[] };

export function reviewAnswer(draft: Draft | null, parts: Part[], statuses?: ('empty'|'partial'|'answered')[]): AnswerReview {
  if (!draft) return { started:false, missing:[] };
  const a = draft.answers;
  if (!a || a.mode === 'sheet') return { started:!isEmptyDoc(draft), sheet:true, missing:[] };
  const missing: string[] = [];
  let started = false;
  for (const [index,part] of parts.entries()) {
    const previous = missing.length;
    const mode = partMode(a,index);
    const pad = a.pads[index];
    const formula = a.formulas?.[index];
    let filled = false;
    if (mode==='graph' || mode==='tree') filled=!!a[mode]?.[index]?.nodes.length;
    if (mode==='trace' || mode==='classify') {
      const grid=a[mode]?.[index];
      if (grid) {
        const {done,total}=gridProgress(grid,mode);
        filled=done>0;
        if (filled && done<total) missing.push(`${part.label} (${done}/${total} ${mode==='trace'?'fields':'rows'})`);
      }
    }
    if (mode === 'draw') filled = !!pad && !isEmptyDoc(pad.doc);
    if (mode === 'code') filled = !!a.programs?.[index]?.value.trim();
    if (mode === 'math') filled = !!(formula?.value.trim() || formula?.working.trim());
    if (mode === 'type') {
      const has = (id:string) => !!a.typed[`${index}:${id}`]?.value.trim();
      const required: string[] = [];
      if (part.choices) required.push('choice');
      else for (const [b,block] of inputBlocks(part.prompt).entries()) {
        if (block.kind === 'text') {
          const count = countBlanks(block.source);
          for (let n=0;n<count;n++) required.push(`${b}:${n}`);
        } else {
          block.rows.slice(1).forEach((row,i)=>row.forEach((value,j)=>{
            if (blankCell(value)) required.push(`${b}:${i}:${j}`);
          }));
        }
      }
      const done = required.filter(has).length;
      filled = has('response') || done>0;
      if (filled && done < required.length) missing.push(`${part.label} (${done}/${required.length} fields)`);
    }
    if (!filled) missing.push(part.label);
    if (statuses) statuses[index]=!filled?'empty':previous===missing.length?'answered':'partial';
    started ||= filled;
  }
  return {started,missing};
}

// Compose only the active answers into the same page model used by hints,
// submissions and whole-paper marking. Empty pads add no marks to the page.
export function activeDoc(draft: Draft, onlyPart?: number): InkDoc {
  const { answers, ...sheet } = draft;
  if (!answers || answers.mode === 'sheet') return sheet;
  const out = emptyDoc();
  let top = 18;
  const addText = (text: string, label = false) => {
    const stroke: Stroke = { tool: 'text', points: [[20, top, .5]], text, color: label ? '#33588a' : '#131820', size: label ? 22 : 27 };
    out.strokes.push(stroke);
    top = textLayout(stroke).bottom + (label ? 6 : 22);
  };
  const order = (a: string, b: string) => a.localeCompare(b, 'en', {numeric: true});
  // Typed field keys start with the part index; pad keys are the index itself.
  const records=[answers.pads,answers.programs,answers.formulas,answers.graph,answers.tree,answers.trace,answers.classify];
  const keys = [...Object.keys(answers.typed), ...new Set(records.flatMap(r=>Object.keys(r || {})))].sort(order);
  for (const key of keys) {
    if (onlyPart !== undefined && Number(key.split(':',1)[0]) !== onlyPart) continue;
    const mode = partMode(answers, Number(key.split(':', 1)[0]));
    if (key.includes(':')) {
      const { label, value } = answers.typed[key];
      if (mode === 'type' && value.trim()) {
        addText(label, true);
        addText(value);
      }
      continue;
    }
    if (mode==='trace' || mode==='classify') {
      const grid=answers[mode]?.[key];
      if (grid && gridProgress(grid,mode).done) {
        addText(`${grid.label} · ${extras[mode]}`,true);
        (out.tables ??= []).push({top,rows:grid.rows});
        top=contentBottom(out)+30;
      }
      continue;
    }
    if (mode==='graph' || mode==='tree') {
      const diagram=answers[mode]?.[key];
      if (diagram?.nodes.length) {
        addText(`${diagram.label} · ${extras[mode]}`,true);
        out.strokes.push(...diagramStrokes(diagram,top));
        top=contentBottom(out)+30;
      }
      continue;
    }
    if (mode === 'code') {
      const program = answers.programs?.[key];
      if (program?.value.trim()) {
        addText(`${program.label} · ${program.language}`, true);
        addText(program.value.replace(/\t/g,'    '));
      }
      continue;
    }
    if (mode === 'math') {
      const formula = answers.formulas?.[key];
      if (formula && (formula.value.trim() || formula.working.trim())) {
        addText(`${formula.label} · Mathematics`, true);
        addText([formula.working, [formula.value,formula.units].filter(Boolean).join(' ')].filter(Boolean).join('\n'));
      }
      continue;
    }
    const pad = answers.pads[key];
    if (mode !== 'draw' || !pad || isEmptyDoc(pad.doc)) continue;
    const { label, doc } = pad;
    addText(label, true);
    for (const table of doc.tables ?? []) {
      (out.tables ??= []).push({ ...table, top: table.top + top });
    }
    for (const stroke of doc.strokes) out.strokes.push({ ...stroke, points: stroke.points.map(([x,y,p]) => [x, y + top, p]) });
    top += contentBottom(doc) + 35;
  }
  out.height = Math.max(out.height, top + 60);
  return out;
}
