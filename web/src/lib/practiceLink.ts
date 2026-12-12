export function practiceLink(course: string, topics: string[], chapter?: string) {
  const params = new URLSearchParams();
  if (chapter) params.set('chapter', chapter);
  for (const topic of new Set(topics)) params.append('topic', topic);
  return `/c/${course}/practice?${params}`;
}
