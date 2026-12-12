type Ratio = { n: bigint; d: bigint };
export function quizNumber(answer: string): Ratio | null;
export function withinTolerance(actual: Ratio, value: number, tolerance: number): boolean;
