import { parse } from 'partial-json';

// Detect output sections by key only. Neither hidden fields nor their values
// are forwarded, even while the structured answer is incomplete.
const stages = {
  lesson: { tutorialMd: 'Writing the tutorial', exercise: 'Preparing the exercise', solutionMd: 'Preparing the model answer', markingScheme: 'Building the marking scheme', hints: 'Preparing hints' },
  generate: { promptMd: 'Writing the question', answerTemplateSvg: 'Preparing the answer space', solutionMd: 'Preparing the model answer', markingScheme: 'Building the marking scheme', hints: 'Preparing hints' },
  grade: { transcriptionMd: 'Transcribing your answer', solutionMd: 'Preparing the reference answer', criteria: 'Checking marking criteria', marksAwarded: 'Recording the score', feedbackMd: 'Writing feedback', misconceptions: 'Summarising areas to review' },
  hint: { hintMd: 'Writing your hint', observedWork: 'Summarising your work' },
};

export function createPreview(task, emit, onStage) {
  const seen = new Set();
  const stage = label => {
    if (!label || seen.has(label)) return;
    seen.add(label);
    onStage?.(label);
  };
  let raw = '', shown = '', timer;
  const publish = () => {
    timer = undefined;
    if (task !== 'chat') {
      try {
        const value = parse(raw.replace(/^\s*```(?:json)?\s*/i, ''));
        for (const key of Object.keys(value || {})) {
          if (Object.hasOwn(stages[task] || {}, key)) stage(stages[task][key]);
        }
      } catch { return; } // incomplete escape or field name
      return;
    }
    if (raw) stage('Writing a reply');
    if (raw !== shown) {
      shown = raw;
      emit({ type: 'text', text: raw });
    }
  };
  return {
    append(chunk) {
      raw += chunk;
      timer ??= setTimeout(publish, 80);
    },
    reset() {
      clearTimeout(timer);
      timer = undefined;
      raw = '';
      seen.clear();
      if (shown) emit({ type: 'text', text: '' });
      shown = '';
    },
    close() { clearTimeout(timer); },
  };
}
