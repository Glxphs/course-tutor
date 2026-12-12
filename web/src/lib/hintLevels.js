export const hintLevels = ['Concept', 'Formula', 'First step', 'Partial solution'];

export function nextHintLevel(history) {
  let next = 0;
  for (const hint of history) {
    const level = hintLevels.indexOf(hint.stage);
    next = level < 0 ? next + 1 : Math.max(next, level + 1);
  }
  return Math.min(next, hintLevels.length - 1);
}
