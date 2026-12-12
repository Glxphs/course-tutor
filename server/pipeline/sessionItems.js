import crypto from 'node:crypto';
import fs from 'node:fs';
import { coursePath, pageImageRel, readJson, safeId, writeJson } from '../store.js';

const digest = input => crypto.createHash('sha256').update(input).digest('hex');
const validSession = sid => /^s[a-f0-9]{10}$/.test(sid);
function privateFile(id,ref) {
  const parts=ref.split(':');
  if (parts.length!==3 || !validSession(parts[2])) return null;
  return coursePath(id,'sessions',parts[2],'questions',digest(ref)+'.json');
}

// Solutions, marking points and future hints never go in session.json.
export function savedItem(id,ref) {
  const file=privateFile(id,ref);
  if (!file || !fs.existsSync(file)) return null;
  const item=readJson(file,null);
  if (!item || item.ref!==ref) throw new Error('Could not read the original practice question.');
  return item;
}

export function figurePath(f) {
  if (/^[a-f0-9]{64}$/.test(f.asset)) return `sessions/figures/${f.asset}.png`;
  if (!safeId(f.docId) || !Number.isInteger(f.page) || f.page<1) throw new Error('Invalid question figure');
  return pageImageRel(f.docId,f.page);
}

function keepFigure(id,f) {
  if (f.asset) return f;
  const src=coursePath(id,figurePath(f));
  if (!fs.existsSync(src)) return f;
  const bytes=fs.readFileSync(src);
  const saved={...f,asset:digest(bytes)};
  fs.mkdirSync(coursePath(id,'sessions','figures'),{recursive:true});
  const dest=coursePath(id,figurePath(saved));
  if (!fs.existsSync(dest)) fs.writeFileSync(dest,bytes,{flag:'wx'});
  return saved;
}

export function preserveQuestions(id,session,resolve,original) {
  for (const {ref} of session.questions || []) {
    if (!ref.endsWith(`:${session.id}`)) throw new Error('Question belongs to another set.');
    const file=privateFile(id,ref);
    if (!file || fs.existsSync(file)) continue;
    const base=ref.split(':').slice(0,2).join(':');
    const item=original && original.ref.split(':').slice(0,2).join(':')===base ? original : resolve(id,base);
    if (!item) continue; // Legacy sets can reference material that is already missing.
    const figures=(item.figures||[]).map(f=>keepFigure(id,f));
    writeJson(file,{...item,ref,figures});
  }
}

export function preserveLegacySets(id,resolve) {
  const dir=coursePath(id,'sessions');
  if (!fs.existsSync(dir)) return;
  for (const sid of fs.readdirSync(dir).filter(validSession)) {
    const session=readJson(coursePath(id,'sessions',sid,'session.json'),null);
    if (session?.id===sid) preserveQuestions(id,session,resolve);
  }
}

// Only fill fields that did not exist at creation. Never replace an original scheme.
export function supplementItem(id,ref,{answerTemplateSvg,solutionMd}) {
  const item=savedItem(id,ref);
  if (item?.type!=='B') return;
  if (item.answerTemplateSvg===undefined && answerTemplateSvg!==undefined) item.answerTemplateSvg=answerTemplateSvg;
  if (!item.solutionMd && solutionMd) { item.solutionMd=solutionMd; item.schemeSource='ai'; }
  writeJson(privateFile(id,ref),item);
}

export function bankVersion(q) {
  return digest(JSON.stringify([q.id,q.docId,q.qNo,q.part,q.textLatex,q.marks,q.pages,q.figurePages]));
}
