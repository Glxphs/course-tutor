// Shared by the builder preview and session planning. Each bank item counts once.
export function practicePool(bank, settings, attempted) {
  const s = settings;
  if (s.paper) return bank.filter(q => q.docId === s.paper);
  const chapters = new Set(s.chapterIds), topics = new Set(s.topics), excluded = new Set(s.excluded);
  // A question's primary chapter can differ from a selected secondary topic.
  return bank.filter(q => !excluded.has(q.docId)
    && (topics.size ? q.subtopicIds?.some(id => topics.has(id)) : chapters.has(q.chapterId))
    && (!(s.unseen || s.strategy === 'unseen') || !attempted(q)) && (!s.level || s.level === q.difficulty)
    && (s.strategy !== 'combined' || q.subtopicIds?.length >= 2));
}
