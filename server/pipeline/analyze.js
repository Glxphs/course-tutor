import { jobActivity } from '../llm/activity.js';
import { usage } from '../llm/usage.js';
// "I'm done uploading" → map each document → reduce into chapters, question bank and style guide.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { getTopics, getBank, newId } from '../store.js';
import { run, prompt } from '../llm/provider.js';
import { mapSchema, reduceSchema, classifySchema } from '../schemas.js';
import { getCourse, saveCourse, coursePath, courseDir, readJson, writeJson, pageText, pageImageRel } from '../store.js';
import { KIND_LABEL } from './context.js';
import { getItem } from './items.js';
import { preserveLegacySets, bankVersion } from './sessionItems.js';

const QUESTION_KINDS = ['paper', 'exercises', 'scheme'];

function chunks(n, size) {
  const out = [];
  for (let s = 1; s <= n; s += size) out.push([s, Math.min(n, s + size - 1)]);
  return out;
}

export async function mapDoc(courseId, doc, ctx, provider = run) {
  const size = QUESTION_KINDS.includes(doc.kind) ? 8 : 18;
  const ranges = chunks(doc.pageCount, size);
  const results = [];
  for (const [i, [a,b]] of ranges.entries()) {
    const pages = [];
    for (let n = a; n <= b; n++) pages.push(doc.textOnly
      ? `--- part ${n} ---\n${pageText(courseId, doc.id, n)}`
      : `--- page ${n} (image: ${pageImageRel(doc.id, n)}) ---\n${pageText(courseId, doc.id, n) || '(no text extracted — read the image)'}`);
    const p = `Document metadata:
- docId: ${doc.id}
- name: ${doc.name}
- kind: ${KIND_LABEL[doc.kind] || doc.kind}${doc.year ? `\n- year: ${doc.year}` : ''}${doc.paperOf ? `\n- mark scheme / solutions for docId ${doc.paperOf}` : ''}
- total ${doc.textOnly ? 'parts' : 'pages'}: ${doc.pageCount}; this chunk: ${a}-${b}${ranges.length > 1 ? ` (chunk ${i + 1} of ${ranges.length})` : ''}
${doc.textOnly ? `- This is a text document (${doc.format || 'text'}) split into parts; there are no page images. Use part numbers as page numbers.` : ''}

Extracted page text follows.${doc.textOnly ? '' : ' Page images are in the paths shown.'}

${pages.join('\n\n')}`;
    const digest = crypto.createHash('sha256').update(JSON.stringify([doc.hash,p,prompt('map'),mapSchema,doc.analysisRevision])).digest('hex');
    const checkpoint = coursePath(courseId,'docs',doc.id,'checkpoints',`${a}-${b}.json`);
    const prior = readJson(checkpoint,null);
    if (prior?.digest === digest && prior.data) {
      if (ctx.trackUsage) usage.reused('map');
      results.push(prior.data);
      ctx.progress(`Reused ${doc.name} pages ${a}-${b}`);
      continue;
    }
    ctx.progress('Reading ' + doc.name + ', ' + (doc.textOnly ? 'parts ' : 'pages ') + a + '-' + b, {
      readingDoc:doc.id, range:{first:a,last:b,parts:!!doc.textOnly},
    });
    const imagePaths = doc.textOnly ? [] : pages.map((_, i) => pageImageRel(doc.id, a + i));
    const r = await provider({ imagePaths, system: prompt('map'), prompt: p, schema: mapSchema, cwd: courseDir(courseId), task: 'map', onEvent: jobActivity(ctx).onEvent });
    writeJson(checkpoint,{digest,data:r.data});
    ctx.progress(`Analysed ${doc.name} pages ${a}-${b}`);
    results.push(r.data);
  }
  const merged = { summary: '', sections: [], terms: [], notation: [], questions: [], styleObservations: '', paperMeta: null };
  for (const r of results) {
    merged.summary += (merged.summary ? '\n' : '') + r.summary;
    merged.sections.push(...r.sections);
    merged.terms.push(...r.terms);
    merged.notation.push(...r.notation);
    merged.questions.push(...r.questions);
    if (r.styleObservations) merged.styleObservations += (merged.styleObservations ? '\n' : '') + r.styleObservations;
    if (!merged.paperMeta && r.paperMeta?.title) merged.paperMeta = r.paperMeta;
  }
  merged.notation = [...new Set(merged.notation)];
  return merged;
}

const normPart = (p) => String(p || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const qKey = (q) => `${String(q.qNo).replace(/\D/g, '')}|${normPart(q.part)}`;

function buildBank(course, analyses) {
  const bank = [];
  const used = new Set();
  for (const doc of course.docs) {
    if (!['paper', 'exercises'].includes(doc.kind)) continue;
    const a = analyses[doc.id];
    if (!a) continue;
    a.questions.forEach((q, i) => {
      let id = `${doc.id}-q${String(q.qNo).replace(/[^A-Za-z0-9]/g, '')}${normPart(q.part)}` || `${doc.id}-${i}`;
      while (used.has(id)) id += 'x';
      used.add(id);
      bank.push({
        id, docId: doc.id, docKind: doc.kind, source: a.paperMeta?.title || doc.name, year: doc.year || a.paperMeta?.year || null,
        order: i, qNo: String(q.qNo), part: q.part || '', marks: q.marks, textLatex: q.textLatex,
        pages: q.pages, figurePages: q.figurePages, answerLatex: q.answerLatex || '', answerSource: q.answerLatex ? 'official' : '',
        chapterId: null, subtopicIds: [], difficulty: null,
      });
    });
  }
  // attach mark schemes (explicit link, else the paper with the matching file name, else the only paper of that year)
  const stem = (n) => String(n || '').toLowerCase().replace(/(mark[\s_-]*scheme|scheme|solutions?|soln|sol|answers?|paper|questions?|ms)\b/g, '').replace(/[^a-z0-9]+/g, '');
  const paperFor = (doc) => {
    if (doc.paperOf) return doc.paperOf;
    const papers = course.docs.filter((d) => d.kind === 'paper' || d.kind === 'exercises');
    const byName = papers.filter((p) => stem(p.name) === stem(doc.name));
    if (byName.length === 1) return byName[0].id;
    const byYear = papers.filter((p) => doc.year && p.year === doc.year && p.kind === 'paper');
    if (byYear.length === 1) return byYear[0].id;
    return null;
  };
  for (const doc of course.docs) {
    if (doc.kind !== 'scheme' || !analyses[doc.id]) continue;
    const target = paperFor(doc);
    if (!target) continue;
    for (const s of analyses[doc.id].questions) {
      if (!s.answerLatex) continue;
      const tq = bank.find((q) => q.docId === target && qKey(q) === qKey(s))
        || bank.find((q) => q.docId === target && String(q.qNo).replace(/\D/g, '') === String(s.qNo).replace(/\D/g, '') && !normPart(s.part));
      const target_ = tq;
      if (target_) { target_.answerLatex = (target_.answerLatex ? `${target_.answerLatex}\n\n` : '') + s.answerLatex; target_.answerSource = 'official'; }
    }
  }
  return bank;
}

/** Let the model decide what each "auto" document is (slides, paper, scheme, ...), its year, and scheme↔paper pairs. */
export async function classifyDocs(courseId, ctx, provider = run) {
  const course = getCourse(courseId);
  const ready = course.docs.filter((d) => d.status === 'ready');
  const pending = ready.filter((d) => d.kind === 'auto');
  if (!pending.length) return;
  ctx.progress(`Identifying ${pending.length} new ${pending.length===1 ? 'file' : 'files'}…`);
  // Keep first-page evidence for possible paper/solution pairs. Previously
  // labelled reading material needs only its identity as course context.
  const isReading = d => d.kind === 'notes' || d.kind === 'slides';
  const reading = ready.filter(isReading);
  const related = ready.filter(d=>d.kind!=='auto' && !isReading(d));
  const labels = reading.map(d=>JSON.stringify([d.id,d.kind,d.name,d.detectedTitle || '',d.year || '']));
  const block = (d) => {
    const first = [1, 2].filter((n) => n <= d.pageCount).map((n) => pageText(courseId, d.id, n)).join('\n').slice(0, 1500);
    return `## docId ${d.id}: "${d.name}" (${d.format || 'pdf'}, ${d.pageCount} ${d.textOnly ? 'parts' : 'pages'})${d.kind !== 'auto' ? ` — already labelled by the student as ${d.kind}` : ''}${d.textOnly ? '' : `\nFirst page image: ${pageImageRel(d.id, 1)}`}\nStart of text:\n${first || '(no text: read the image)'}`;
  };
  const sections = [];
  if (labels.length) sections.push(`# Already identified reading material (id, kind, name, title, year; context only)\n${labels.join('\n')}`);
  if (related.length) sections.push(`# Other labelled files (for matching papers and solutions only)\n\n${related.map(block).join('\n\n')}`);
  sections.push(`# Classify these\n${pending.map(d=>d.id).join(', ')}\n\n${pending.map(block).join('\n\n')}`);
  const r = await provider({
    imagePaths: [...related, ...pending].filter(d => !d.textOnly).map(d => pageImageRel(d.id, 1)),
    system: prompt('classify'),
    prompt: sections.join('\n\n'),
    schema: classifySchema, cwd: courseDir(courseId), task: 'classify', onEvent: jobActivity(ctx).onEvent,
  });
  const fresh = getCourse(courseId);
  const requested = new Set(pending.map(d=>d.id));
  for (const c of r.data.docs) {
    if (!requested.has(c.docId)) continue;
    const d = fresh.docs.find((x) => x.id === c.docId && x.kind === 'auto');
    if (!d || !KIND_LABEL[c.kind]) continue;
    d.kind = c.kind; d.autoKind = true; d.detectedTitle = c.title; d.hasSolutions = c.hasSolutions;
    if (!d.year && c.year && ['paper', 'scheme', 'exercises'].includes(c.kind)) d.year = c.year;
  }
  // Apply pairings after all labels, since a scheme may precede its paper.
  for (const c of r.data.docs) {
    if (!requested.has(c.docId) || !c.pairsWithDocId) continue;
    const d = fresh.docs.find(x=>x.id===c.docId);
    const paper = fresh.docs.find(x=>x.id===c.pairsWithDocId && x.status==='ready');
    if (d?.kind==='scheme' && !d.paperOf && ['paper','exercises'].includes(paper?.kind)) d.paperOf=paper.id;
  }
  // anything the model skipped is treated as notes
  for (const d of fresh.docs) if (requested.has(d.id) && d.kind === 'auto' && d.status === 'ready') { d.kind = 'notes'; d.autoKind = true; }
  saveCourse(fresh);
  ctx.progress(`Identified: ${r.data.docs.map((c) => `${c.title || c.docId} → ${KIND_LABEL[c.kind] || c.kind}`).join('; ')}`);
}

export function preserveOutline(previous, next, changed, selective) {
  if (!previous?.chapters?.length) return next;
  const affected = ch => ch.subtopics.some(t => t.sources?.some(s => changed.has(s.docId)));
  if (!selective) return next;
  const old = new Map(previous.chapters.map(ch => [ch.id,ch]));
  const keep = previous.chapters.filter(ch => !affected(ch));
  const reserved = new Set(keep.flatMap(ch => ch.subtopics.map(t => t.id)));
  const updates = next.filter(ch => old.has(ch.id) ? affected(old.get(ch.id)) : affected(ch));
  if (updates.some(ch => ch.subtopics.some(t => reserved.has(t.id)))) throw new Error('Updated topics conflict with a preserved chapter. The current outline was kept.');
  const merged = previous.chapters.map(ch => updates.find(n => n.id === ch.id) || ch);
  return merged.concat(updates.filter(ch => !old.has(ch.id)));
}

export function archiveAffected(id,previous,chapters,changed,moved=[]) {
  const byId = new Map(chapters.flatMap(ch => ch.subtopics.map(t => [t.id,t])));
  const batch = newId('v');
  const archived = [];
  for (const ch of previous?.chapters || []) for (const t of ch.subtopics) {
    if (!/^[\w.-]{1,64}$/.test(t.id) || t.id.includes('..')) continue;
    const next = byId.get(t.id);
    if (next && t.title === next.title && JSON.stringify(t.objectives) === JSON.stringify(next.objectives) && JSON.stringify(t.sources) === JSON.stringify(next.sources) && !t.sources?.some(s => changed.has(s.docId))) continue;
    for (const folder of ['lessons','tutorials']) {
      const source = coursePath(id,folder,`${t.id}.json`);
      if (!fs.existsSync(source)) continue;
      fs.mkdirSync(coursePath(id,'previous-lessons',batch,folder),{recursive:true});
      const dest = coursePath(id,'previous-lessons',batch,folder,`${t.id}.json`);
      fs.renameSync(source,dest);
      moved.push([source,dest]);
      archived.push(t.id);
    }
  }
  return archived;
}

export async function analyzeCourse(courseId, ctx, selected = [], provider = run) {
  let course = getCourse(courseId);
  const previous = getTopics(courseId);
  const changed = new Set([...(course.analysis.pending || []),...selected]);
  const selective = !!previous?.chapters?.length && (selected.length > 0 || !!course.analysis.selective);
  // New revision keys invalidate selected files only. Retain the previous cache until the replacement succeeds.
  for (const d of course.docs) if (selected.includes(d.id)) d.analysisRevision = newId('v');
  course.analysis = { status: 'running', startedAt: new Date().toISOString(), selective, pending:[...changed] };
  saveCourse(course);
  try {
    await classifyDocs(courseId, ctx, provider);
    course = getCourse(courseId);
    const docs = course.docs.filter((d) => d.status === 'ready');
    if (!docs.length) throw Object.assign(new Error('Upload at least one document first.'), { kind: 'failed' });
    const analyses = {};
    ctx.progress(`Reading ${docs.length} document(s)…`, { total: docs.length });
    const pending = [...docs];
    let reusedDocs = 0;
    let failure;
    const processDoc = async doc => {
      const file = coursePath(courseId, 'analysis', `doc-${doc.id}.json`);
      const cached = readJson(file, null);
      if (cached?.data && cached.hash === doc.hash && cached.revision === doc.analysisRevision) {
        analyses[doc.id] = cached.data;
        reusedDocs++;
        if (ctx.trackUsage) usage.reused('map');
        ctx.progress(`Using cached analysis of ${doc.name}`, { doneDoc: doc.id, reusedDoc:true });
        return;
      }
      changed.add(doc.id);
      // Reload first: the student may rename the course or pick chapters while files are read.
      const latest = getCourse(courseId);
      latest.analysis = { ...latest.analysis, pending: [...changed] };
      saveCourse(latest);
      ctx.progress(`Analysing ${doc.name} (${doc.pageCount} ${doc.textOnly ? 'parts' : 'pages'})…`, {readingDoc:doc.id});
      const data = await mapDoc(courseId, doc, ctx, options => {
        if (failure) throw failure;
        return provider(options);
      });
      writeJson(file, { hash: doc.hash, revision:doc.analysisRevision, data });
      analyses[doc.id] = data;
      ctx.progress(`Finished ${doc.name}`, { doneDoc: doc.id });
    };
    await Promise.all(Array.from({length:3},async () => {
      while (pending.length && !failure) {
        try { await processDoc(pending.shift()); } catch (e) { failure ||= e; }
      }
    }));
    if (failure) throw failure;

    course = getCourse(courseId);
    const bank = buildBank(course, analyses);
    if (reusedDocs) ctx.progress(`Reused saved analysis for ${reusedDocs} of ${docs.length} files.`);

    const docBlocks = docs.map((d) => {
      const a = analyses[d.id];
      return `## ${d.name} [docId ${d.id}] — ${KIND_LABEL[d.kind]}${d.year ? ` ${d.year}` : ''}, ${d.pageCount} pages
Summary: ${a.summary}
Sections:\n${a.sections.map((s) => `- ${s.title} (pp. ${s.pages.join(',')}): ${s.keyPoints.join('; ')}`).join('\n')}
${a.terms.length ? `Terms:\n${a.terms.slice(0, 60).map((t) => `- ${t.term} (p${t.page}): ${t.definition.slice(0, 300)}`).join('\n')}` : ''}
${a.notation.length ? `Notation: ${a.notation.join(' | ')}` : ''}
${a.styleObservations ? `Style notes: ${a.styleObservations}` : ''}
${a.paperMeta?.title ? `Paper: ${JSON.stringify(a.paperMeta)}` : ''}`;
    }).join('\n\n');
    const qBlock = bank.map((q) => `- ${q.id} | ${q.source} ${q.year || ''} Q${q.qNo}${q.part ? `(${q.part})` : ''} [${q.marks ?? '?'}]: ${q.textLatex.replace(/\s+/g, ' ').slice(0, 280)}`).join('\n');
    const outlineKey=crypto.createHash('sha256').update(JSON.stringify([docBlocks,qBlock,docs.map(d=>[d.hash,d.analysisRevision]),prompt('base'),prompt('reduce'),reduceSchema])).digest('hex');
    if (!changed.size && previous?.outlineKey===outlineKey && previous.chapters?.length && fs.existsSync(coursePath(courseId,'style-guide.md')) && fs.existsSync(coursePath(courseId,'question-bank.json'))) {
      course.analysis={status:'done',at:new Date().toISOString(),docIds:docs.map(d=>d.id)};
      saveCourse(course);
      if (ctx.trackUsage) usage.reused('organise');
      ctx.progress('Reused the saved chapters, question tags and style guide');
      return {chapters:previous.chapters.length,questions:bank.length};
    }
    ctx.progress(`Extracted ${bank.length} past-paper/exercise questions. Organising chapters and topics…`, {organising:true});
    const r = await provider({
      system: prompt('reduce'),
      prompt: `# Document analyses\n\n${docBlocks}\n\n# Questions (tag every id)\n${qBlock || '(none)'}${previous?.chapters ? `\nPreserve existing chapter and topic IDs. Never reuse old IDs for different concepts. ${selective ? 'Only update chapters linked to these documents: '+ [...changed].join(', ') : ''}\n${JSON.stringify(previous.chapters.map(ch=>[ch.id,ch.title,ch.subtopics.map(s=>[s.id,s.title])]))}` : ''}`,
      schema: reduceSchema,
      task: 'organise', onEvent: jobActivity(ctx).onEvent,
      cwd: courseDir(courseId),
      timeoutMs: 10 * 60 * 1000,
    });
    const red = r.data;
    red.chapters = preserveOutline(previous,red.chapters,changed,selective);
    for (const list of [red.chapters,red.chapters.flatMap(ch=>ch.subtopics)]) {
      if (!list.length || new Set(list.map(x=>x.id)).size!==list.length || list.some(x=>typeof x.id!=='string' || !/^[\w-][\w.-]{0,63}$/.test(x.id) || x.id.includes('..'))) throw new Error('The new outline has missing or conflicting IDs. The previous outline was kept.');
    }
    for (const t of red.questionTags) {
      const q = bank.find((b) => b.id === t.questionId);
      if (q) { q.chapterId = t.chapterId; q.subtopicIds = t.subtopicIds; q.difficulty = t.difficulty; }
    }
    const oldBank = new Map(getBank(courseId).map(q => [q.id,q]));
    for (const q of bank) {
      const prior = oldBank.get(q.id);
      if (!prior || changed.has(q.docId) || bankVersion(prior)!==bankVersion(q)) continue;
      q.answerTemplate = prior.answerTemplate;
      if (!q.answerLatex && prior.answerSource === 'ai') { q.answerLatex=prior.answerLatex; q.answerSource='ai'; }
      if (selective && red.chapters.some(ch => ch.id===prior.chapterId && prior.subtopicIds.every(id=>ch.subtopics.some(t=>t.id===id)))) {
        q.chapterId=prior.chapterId; q.subtopicIds=prior.subtopicIds; q.difficulty=prior.difficulty;
      }
    }
    course = getCourse(courseId);
    const chapterIds = red.chapters.map((c) => c.id);
    course.selectedChapters = (course.selectedChapters || []).filter((id) => chapterIds.includes(id));
    course.analysis = { status: 'done', at: new Date().toISOString(), docIds: docs.map((d) => d.id) };
    const moved = [];
    const snapshot = ['question-bank.json','topics.json','style-guide.md'].map(name=>{
      const file=coursePath(courseId,name);
      return [file,fs.existsSync(file)?fs.readFileSync(file):null];
    });
    try {
      preserveLegacySets(courseId,getItem);
      archiveAffected(courseId,previous,red.chapters,changed,moved);
      writeJson(coursePath(courseId, 'question-bank.json'), bank);
      writeJson(coursePath(courseId, 'topics.json'), { chapters: red.chapters, difficultyAnchor: red.difficultyAnchor, outlineKey, createdAt: new Date().toISOString() });
      fs.writeFileSync(coursePath(courseId, 'style-guide.md'), red.styleGuideMd);
      saveCourse(course);
    } catch (err) {
      for (const [source,dest] of moved.reverse()) fs.renameSync(dest,source);
      for (const [file,contents] of snapshot) {
        if (contents===null) fs.rmSync(file,{force:true});
        else fs.writeFileSync(file,contents);
      }
      throw err;
    }
    ctx.progress(`Done: ${red.chapters.length} chapters, ${red.chapters.reduce((n, c) => n + c.subtopics.length, 0)} topics.`);
    return { chapters: red.chapters.length, questions: bank.length };
  } catch (e) {
    course = getCourse(courseId);
    if (!course) throw e;
    course.analysis = { status: 'error', error: e.message, at: new Date().toISOString(), selective, pending:[...changed] };
    saveCourse(course);
    throw e;
  }
}
