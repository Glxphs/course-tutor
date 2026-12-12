export type QuestionPart = { label: string; prompt: string; stem?: string; choices?: {label:string; body:string}[]; multiple?:boolean };
export function questionParts(source: string, legacy?: boolean): QuestionPart[];
