export type Doc = { id: string; name: string; kind: 'auto' | 'slides' | 'notes' | 'exercises' | 'paper' | 'scheme' | 'other'; autoKind?: boolean; detectedTitle?: string; year: number | null; paperOf: string | null; pageCount: number; status: 'uploading' | 'ready'; hash: string };
export type Course = { id: string; name: string; docs: Doc[]; selectedChapters: string[]; analysis: { status: 'none' | 'running' | 'done' | 'error'; error?: string; at?: string } };
export type Subtopic = { id: string; title: string; objectives: string[]; sources: { docId: string; pages: number[] }[] };
export type Chapter = { id: string; title: string; summary: string; subtopics: Subtopic[] };
export type Topics = { chapters: Chapter[]; difficultyAnchor: string };
export type Progress = {
  subtopics: Record<string, { attempts: number; lastPct: number; bestPct: number; mastery: number; learned?: boolean; lastAt: string }>;
  chapters: Record<string, { attempts: number; mastery: number; lastAt: string }>;
  bank: Record<string, { attempts: number; bestPct: number; lastPct: number; lastAt: string }>;
  adaptive: Record<string, number>;
  history: { ref: string; type: string; chapterId: string; pct: number; at: string }[];
  last: { path: string; label: string; at: string } | null;
};
export type CourseBundle = { course: Course; topics: Topics | null; progress: Progress; bankStats: Record<string, number>; hasStyleGuide: boolean; analyzeJobId: string | null };

export const KIND_LABELS: Record<Doc['kind'], string> = {
  auto: 'Auto-detect', slides: 'Lecture slides', notes: 'Lecture notes', exercises: 'Exercises / tutorials', paper: 'Past paper', scheme: 'Mark scheme / solutions', other: 'Other',
};

export function rememberLast(courseId: string, path: string, label: string) {
  fetch(`/api/courses/${courseId}/last`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path, label }) }).catch(() => {});
}
