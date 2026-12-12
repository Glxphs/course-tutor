// JSON schemas passed to Claude Code via --json-schema (structured output).
const str = { type: 'string' };
const int = { type: 'integer' };
const num = { type: 'number' };
const arr = (items) => ({ type: 'array', items });
const obj = (properties, required = Object.keys(properties)) => ({ type: 'object', properties, required, additionalProperties: false });
const nullable = (t) => ({ anyOf: [t, { type: 'null' }] });

const markingScheme = arr(obj({ point: str, marks: num }));
const hints = { type: 'array', items: str, minItems: 3, maxItems: 3 };

export const mapSchema = obj({
  summary: str,
  sections: arr(obj({ title: str, pages: arr(int), keyPoints: arr(str) })),
  terms: arr(obj({ term: str, definition: str, page: int })),
  notation: arr(str),
  questions: arr(obj({
    qNo: str, part: str, marks: nullable(num), textLatex: str,
    pages: arr(int), figurePages: arr(int), answerLatex: str,
  })),
  styleObservations: str,
  paperMeta: obj({ title: str, year: nullable(int), durationMinutes: nullable(int), totalMarks: nullable(num), instructions: str }),
});

export const reduceSchema = obj({
  chapters: arr(obj({
    id: str, title: str, summary: str,
    subtopics: arr(obj({
      id: str, title: str, objectives: arr(str),
      sources: arr(obj({ docId: str, pages: arr(int) })),
    })),
  })),
  questionTags: arr(obj({ questionId: str, chapterId: str, subtopicIds: arr(str), difficulty: int })),
  styleGuideMd: str,
  difficultyAnchor: str,
});

export const lessonSchema = obj({
  title: str,
  tutorialMd: str,
  exercise: obj({ promptMd: str, marks: num, answerTemplateSvg: str }),
  solutionMd: str,
  markingScheme,
  hints,
});

export const generateSchema = obj({
  promptMd: str, marks: num, answerTemplateSvg: str, solutionMd: str, markingScheme, hints,
  subtopicIds: arr(str), difficulty: int, basedOn: str,
});

export const hintSchema = obj({ hintMd: str, observedWork: str });
export const transcriptSchema = obj({ transcriptionMd: str });

export const quizSchema = obj({ questions: { ...arr(obj({
  kind: { type: 'string', enum: ['single', 'multiple', 'boolean', 'number'] },
  promptMd: str, skill: str, options: arr(str), correct: arr(int), reasons: arr(str),
  value: num, tolerance: num, explanation: str, docId: str, page: int,
})), minItems: 3, maxItems: 5 } });

export const gradeSchema = obj({
  transcriptionMd: str,
  schemeSource: { type: 'string', enum: ['official', 'prepared', 'ai'] },
  solutionMd: str,
  criteria: arr(obj({ point: str, awarded: num, max: num, comment: str })),
  parts: arr(obj({
    index: int, label: str, topicId: str, skill: str, awarded: num, max: num, feedback: str,
    category: { type: 'string', enum: ['correct', 'concept', 'calculation', 'formula', 'programming', 'missing explanation', 'interpretation', 'incomplete'] },
  })),
  marksAwarded: num,
  maxMarks: num,
  feedbackMd: str,
  misconceptions: arr(str),
  masteryEstimate: num,
});

export const challengeSchema = obj({ grade: gradeSchema, explanation: str });

export const classifySchema = obj({
  docs: arr(obj({
    docId: str,
    kind: { type: 'string', enum: ['slides', 'notes', 'exercises', 'paper', 'scheme', 'other'] },
    year: nullable(int),
    pairsWithDocId: str,
    hasSolutions: { type: 'boolean' },
    title: str,
  })),
});

export const templateSchema = obj({ templates: arr(obj({ questionId: str, answerTemplateSvg: str })) });
