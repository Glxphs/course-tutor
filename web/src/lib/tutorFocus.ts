// The quiz question currently on screen, by where it is shown ('check' inside the reading, 'quiz' on the Check step).
// Read when the student sends a tutor message, so the tutor knows what "this question" means.
export type FocusQuestion = { where: string; number: number; total: number; prompt: string; options: string[]; selected?: string; right?: boolean; explanation?: string };
const slots = new Map<string, FocusQuestion>();
export const setFocus = (slot: string, question?: FocusQuestion) => { if (question) slots.set(slot, question); else slots.delete(slot); };
export const getFocus = (slot: string) => slots.get(slot);
