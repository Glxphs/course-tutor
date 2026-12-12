// Helpers that assemble course context for prompts.
import { getCourse, getTopics, getBank, getStyleGuide, pageImageRel, getProgress } from '../store.js';
import { selectPages } from './retrieval.js';

export const KIND_LABEL = {
  slides: 'Lecture slides', notes: 'Lecture notes', exercises: 'Exercise / tutorial sheet',
  paper: 'Past paper', scheme: 'Mark scheme / solutions', other: 'Other material', auto: 'Unclassified',
};

export function findSubtopic(courseId, subId) {
  const topics = getTopics(courseId);
  if (!topics) return null;
  for (const ch of topics.chapters) {
    const i = ch.subtopics.findIndex((s) => s.id === subId);
    if (i >= 0) return { chapter: ch, sub: ch.subtopics[i], index: i, topics };
  }
  return null;
}

/** Topics the student has met before this one: earlier topics of the same chapter, plus earlier chapters they chose to study or have learned. Titles only (ids are internal). */
export function earlierSubtopics(courseId, subId, limit = 12) {
  const topics = getTopics(courseId);
  const selected = new Set(getCourse(courseId).selectedChapters || []);
  const learned = getProgress(courseId).subtopics || {};
  const home = topics?.chapters.find((c) => c.subtopics.some((s) => s.id === subId));
  const out = [];
  for (const ch of topics?.chapters || []) for (const s of ch.subtopics) {
    if (s.id === subId) return out.slice(-limit);
    if (ch === home || selected.has(ch.id) || learned[s.id]?.learned) out.push(`${s.title} (chapter: ${ch.title})`);
  }
  return out.slice(-limit);
}

/** Source pages as text, with image paths, capped. */
export function sourceContext(courseId, sources = [], maxPages = 14, maxChars = 45000, ctx, topics = [], imagePaths) {
  const course = getCourse(courseId);
  const parts = [];
  const documents = new Map();
  const textParts = new Map();
  for (const {doc,n,text} of selectPages(course,sources,maxPages,maxChars,topics)) {
    const label=`${doc.name} [docId ${doc.id}]`;
    if (doc.textOnly) {
      const complete=text.length>=256 && text.length<6000;
      const prior=complete && textParts.get(text);
      parts.push(`--- ${label} part ${n} (text document) ---\n${prior ? `Identical to ${prior}` : text}`);
      if (!prior && complete) textParts.set(text,`${label} part ${n}`);
    } else {
      imagePaths?.push(pageImageRel(doc.id, n));
      parts.push(`--- ${label} page ${n} (image: ${pageImageRel(doc.id, n)}) ---\n${text || '(no extractable text: read the image)'}`);
    }
    if (!documents.has(doc)) documents.set(doc,[]);
    documents.get(doc).push(n);
  }
  for (const [doc,loaded] of documents) {
    const unit = doc.textOnly ? 'part' : 'page';
    ctx?.progress('Loaded ' + doc.name + ', ' + unit + (loaded.length === 1 ? ' ' : 's ') + loaded.join(', '), { source: true });
  }
  return parts.join('\n\n') || '(no source pages linked)';
}

export function exemplars(courseId, { chapterId, subtopicIds = [], n = 3, excludeIds = [] }) {
  const bank = getBank(courseId).filter((q) => !excludeIds.includes(q.id));
  const score = (q) => (q.subtopicIds || []).filter((s) => subtopicIds.includes(s)).length * 3 + (q.chapterId === chapterId ? 1 : 0) + (q.docKind === 'paper' ? 0.5 : 0);
  return bank.map((q) => [score(q), q]).filter(([s]) => s > 0).sort((a, b) => b[0] - a[0]).slice(0, n).map(([, q]) => q);
}

export function formatExemplars(list) {
  if (!list.length) return '(no past-paper questions on this topic; follow the style guide)';
  return list.map((q) => `### ${q.source} — Q${q.qNo}${q.part ? `(${q.part})` : ''}${q.marks != null ? ` [${q.marks} marks]` : ''}  (id ${q.id}, difficulty ${q.difficulty ?? '?'})\n${q.textLatex}${q.answerLatex ? `\n\n_Official answer:_\n${q.answerLatex}` : ''}`).join('\n\n');
}

export function styleBlock(courseId) {
  const topics = getTopics(courseId);
  return `# Course house style\n${getStyleGuide(courseId) || '(none yet)'}\n\n# Difficulty anchor\n${topics?.difficultyAnchor || ''}`;
}

export function chapterDifficultyAnchor(courseId, chapterId) {
  const ds = getBank(courseId).filter((q) => q.chapterId === chapterId && q.docKind === 'paper' && q.difficulty).map((q) => q.difficulty).sort();
  if (!ds.length) return 3;
  return ds[Math.floor(ds.length / 2)];
}
