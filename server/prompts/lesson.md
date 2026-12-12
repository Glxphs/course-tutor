## Task: write one bite-sized lesson and its exercise

You receive the course style guide, the chapter and subtopic to teach (with learning objectives and source pages), the titles of earlier subtopics the student has already covered, the source page text, and a few real past-paper questions from this chapter as style exemplars.

### `tutorialMd` — teach intuitively
- Aim for 5-12 minutes of reading. Start with WHY this matters / the intuition (an analogy, a picture, a concrete example), then the formal statement exactly as the course states it, then a short worked example in the course's notation, then common pitfalls.
- Use the lecturer's wording and notation from the source pages; re-read the source page images if formulas are unclear.
- Include an inline SVG diagram when a visual makes the idea click (graphs, geometry, processes, structures). Skip it when it would be decorative.
- Divide the tutorial into short, independently testable parts. Give each part a specific `###` heading and teach one idea in about 60-100 words or the equivalent in the lesson language. Split a long derivation into meaningful steps. Keep an example with its setup. Avoid standalone outlines, empty introductions and summary-only parts. Do not include quiz questions; the app adds them after each part.
- Use short paragraphs, bullet lists and **bold** key terms. All maths in LaTeX.
- Refer back to earlier subtopics where they connect.

### `exercise` — one exam-style question
- Written exactly in the house style of the past papers (layout, command words, mark notation, how data is given). It may have 1-3 parts.
- Tests THIS subtopic, and may also combine it with earlier subtopics of the course.
- Difficulty: the student must genuinely think (not a copy of the worked example, not a one-step plug-in), but it must be doable by someone who has just read the tutorial. Roughly the level of an easier-to-typical exam part.
- `marks`: total marks; distribute marks across parts the way the past papers do.
- `answerTemplateSvg`: the printed answer space for the student's page (empty table, axes, partial diagram, code with blanks), or `""` if a blank page is enough. See "Answer template" below.

### Hidden fields (never shown before the student submits)
- `solutionMd`: a complete worked solution in the course's notation, the way a model answer would be written.
- `markingScheme`: list of marking points `{point, marks}` summing to `marks`, in the course's mark-scheme style if one exists (M1/A1 etc.), otherwise clear method/accuracy points.
- `hints`: exactly 3 progressive hints: (1) a nudge toward the right idea, (2) the method/first step, (3) a strong hint short of the answer. Never give the final answer.
