import { coursePath, pageText, readJson, safeId } from '../store.js';

// Index only metadata from the same document revision. The prompt always uses
// original pages, never the extracted terms or generated section summaries.
function annotations(courseId,doc) {
  const record=readJson(coursePath(courseId,'analysis',`doc-${doc.id}.json`),null);
  const index=new Map();
  if (!doc.hash || record?.hash!==doc.hash || record.revision!==doc.analysisRevision) return index;
  const add=(n,label)=>index.set(n,`${index.get(n)||''} ${label}`);
  for (const section of record.data?.sections || []) {
    const label=[section.title,...(section.keyPoints||[])].join(' ');
    for (const n of section.pages || []) add(n,label);
  }
  for (const term of record.data?.terms || []) add(term.page,term.term);
  return index;
}

const words=text=>new Set(text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]{3,}/gu)||[]);
const hits=(terms,text)=>{
  let n=0;
  for (const term of terms) if (text.has(term)) n++;
  return n;
};

export function selectPages(course,sources,maxPages,maxChars,topics=[]) {
  const docs=new Map(course.docs.map(doc=>[doc.id,doc]));
  const pages=new Map();
  for (const src of sources) {
    const doc=docs.get(src.docId);
    if (!doc || !safeId(doc.id) || (doc.status && doc.status!=='ready')) continue;
    for (const n of src.pages || []) {
      const key=`${doc.id}/${n}`;
      if (!Number.isInteger(n) || n<1 || n>doc.pageCount || pages.has(key)) continue;
      pages.set(key,{doc,n,key,order:pages.size});
    }
  }
  function take(rows) {
    const result=[];
    let used=0;
    for (const row of rows) {
      if (result.length>=maxPages || used>=maxChars) break;
      row.text??=pageText(course.id,row.doc.id,row.n).slice(0,6000);
      used+=row.text.length;
      result.push(row);
    }
    return result;
  }
  const original=take(pages.values());
  if (!topics.length || original.length===pages.size || !original.length) return original;

  const queries=topics.map(topic=>({
    title:words(topic.title||''),objectives:words((topic.objectives||[]).join(' ')),
    linked:new Set((topic.sources||[]).flatMap(s=>(s.pages||[]).map(n=>`${s.docId}/${n}`))),
  }));
  const indexes=new Map();
  const ranked=[...pages.values()];
  for (const row of ranked) {
    const {doc,n}=row;
    if (!indexes.has(doc.id)) indexes.set(doc.id,annotations(course.id,doc));
    row.text??=pageText(course.id,doc.id,n).slice(0,6000);
    const body=words(row.text);
    const tags=words(indexes.get(doc.id).get(n)||'');
    row.scores=queries.map(q=>{
      if (!q.linked.has(row.key)) return 0;
      const titleHits=hits(q.title,body);
      const objectiveHits=hits(q.objectives,body);
      if (!titleHits && objectiveHits<2 && !hits(q.title,tags)) return 0;
      return 4*titleHits+objectiveHits+2*hits(q.title,tags)+hits(q.objectives,tags);
    });
    row.score=Math.max(...row.scores);
  }
  if (!ranked.some(row=>row.score)) return original;
  // Keep the opening context, original scans and the strongest evidence per
  // skill before filling the remaining budget. Restore reading order afterwards.
  const priority=new Set(original.filter((row,i)=>i===0 || (!row.doc.textOnly && !row.text.trim())));
  for (const [i,q] of queries.entries()) {
    const best=ranked.filter(row=>q.linked.has(row.key)).sort((a,b)=>b.scores[i]-a.scores[i])[0];
    if (best) priority.add(best);
  }
  ranked.sort((a,b)=>b.score-a.score);
  const selected=take(new Set([...priority,...ranked]));
  if (original.some(row=>!row.doc.textOnly && !row.text.trim() && !selected.includes(row))) return original;
  return selected.sort((a,b)=>a.order-b.order);
}
