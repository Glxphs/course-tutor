## Task: build the course structure from all document analyses

You receive per-document analyses (summaries, sections, terms, notation, style notes) and the list of extracted past-paper/exercise questions (id + opening text). The student has finished uploading. Organise the course for study.

1. `chapters`: the course's big topics, in teaching order (follow the lecture order when there are lectures). Typically 4-12 chapters. Use the course's own chapter/lecture titles where they exist. Each chapter has:
   - `id`: "ch1", "ch2", ... ; `title`; `summary` (2-3 sentences).
   - `subtopics`: bite-sized learning units in order, each teachable in ~10 minutes with one exercise (typically 3-8 per chapter). Each has `id` ("ch1.1", "ch1.2", ...), `title`, `objectives` (2-4 "the student can ..." statements, in course wording), and `sources` (the docId and page numbers where it is taught, so the tutor can reread them).
2. `questionTags`: for EVERY question id given, the chapter id, the subtopic ids it tests (one or more), and `difficulty` 1-5 relative to this course's own exam (3 = a typical exam part).
3. `styleGuideMd`: a precise house-style guide (Markdown, 300-900 words) that another writer could follow to write NEW questions indistinguishable from this course's past papers, and tutorials that sound like this lecturer. Cover: question layout and numbering, how marks are shown, command words and their frequency, how givens/data/constants are stated, typical number of parts and their progression (easy lead-in to harder "hence" parts), the notation and symbol conventions, wording habits from the lecture slides, and the typical difficulty and length of a question part. Quote short real examples.
4. `difficultyAnchor`: 2-4 sentences describing what a typical exam question in this course demands (steps, techniques, time), used to calibrate generated questions.

If there are no past papers, base the style on exercise sheets; if neither, on the lecture material, and say so in the style guide.
