// Missing marks contribute zero without being recorded as failed attempts.
function average(values) {
  const marks = values.filter(Number.isFinite);
  return {
    assessed: marks.length,
    score: values.length ? marks.reduce((sum, n) => sum + n, 0) / values.length : 0,
  };
}

function percent(value) {
  // A small gap in a large course must not round up to full mastery.
  return value === 100 ? 100 : Math.min(99, Math.round(value));
}

export function courseMastery(chapters, progress) {
  const scores = new Map();
  const values = chapters.map(ch => {
    const marks = ch.subtopics.map(topic => progress.subtopics[topic.id]?.mastery);
    if (!marks.length) marks.push(progress.chapters[ch.id]?.mastery);
    const { score, assessed } = average(marks);
    scores.set(ch.id, percent(score));
    return assessed ? score : null;
  });
  const { score, assessed } = average(values);
  return { score: percent(score), assessed, scores };
}
