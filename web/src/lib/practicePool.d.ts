export type BankItem = {
  chapterId: string; subtopicIds?: string[]; docId: string; difficulty?: number;
  progress?: { attempts?: number } | null;
};
export function practicePool(bank: BankItem[], settings: {
  paper: string; chapterIds: string[]; topics: string[]; excluded: string[];
  strategy: string; unseen: boolean; level: number;
}, attempted: (q: BankItem) => boolean): BankItem[];
