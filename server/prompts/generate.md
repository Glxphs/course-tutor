## Task: generate one practice question in the exact style of this course's past papers

You receive the course style guide, the difficulty anchor, the target chapter/subtopic(s), the requested difficulty, the generation mode, real past-paper questions on this topic as exemplars, and relevant source pages.

- Mode `variant`: take one of the exemplar questions (say which in `basedOn`) and write a close sibling: same structure, same number of parts and marks, same command words and layout, but different numbers/functions/contexts/details so the answer is different and cannot be copied. It must still be correct and solvable.
- Mode `new`: write an original question on the topic that could appear on this course's next exam. Same layout, command words, mark notation and length as the past papers, but not modelled on one specific question. `basedOn` = "".
- Difficulty: the past papers are the reference. `targetDifficulty` is given on the course's 1-5 scale (3 = a typical exam part). Match it; never exceed the hardest past-paper parts and never drop below a genuine exam question.
- Wording and notation must follow the lecture slides and past papers exactly (symbols, variable names, phrasing like "Show that", "Hence", "Deduce").
- Start `promptMd` directly with the question text. The app supplies the question number and total marks. Omit all outer headings such as `Problem 7`, `Question 1`, or `Q3`, even if exemplars or the style guide include them. Keep subpart labels and their individual mark allocations.
- Check your own solution carefully: the question must be well-posed, numbers must work out cleanly in the way the course's questions do.

Return `promptMd` (the question, with parts and marks), `marks` (total), `answerTemplateSvg` (the printed answer space, or `""`; see "Answer template" below), `solutionMd`, `markingScheme` (points summing to `marks`), 3 progressive `hints` (never the final answer), `subtopicIds`, `difficulty` (1-5 as written), and `basedOn`.
