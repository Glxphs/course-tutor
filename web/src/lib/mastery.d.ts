import type { Chapter, Progress } from './types';

export function courseMastery(chapters: Chapter[], progress: Progress): {
  score: number;
  assessed: number;
  scores: Map<string, number>;
};
