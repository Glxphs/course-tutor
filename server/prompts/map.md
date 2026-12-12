## Task: analyse one chunk of one uploaded document

You will receive the document's metadata (id, kind, name, year) and the extracted text of a range of its pages. Produce a faithful, structured analysis of those pages.

- `summary`: 3-8 sentences on what these pages cover.
- `sections`: the logical sections in page order, each with the pages it spans and its key points written in the course's own wording.
- `terms`: important definitions, theorems, laws, formulas and named methods. Copy the definition wording as written in the material (as LaTeX/Markdown), with its page number.
- `notation`: symbols and conventions used (e.g. "$\hat{\beta}$ denotes the OLS estimator", "vectors are bold").
- `questions`: ONLY for past papers, exercise sheets, tutorial sheets, mark schemes and solution documents. One entry per smallest gradeable part (e.g. Q2(b)(ii)). For each:
  - `qNo` (e.g. "2"), `part` (e.g. "b(ii)", or "" if none), `marks` (number, or null if not shown).
  - `textLatex`: the question VERBATIM, character for character in wording, converted to Markdown + LaTeX. Include the shared stem/preamble of the parent question if the part depends on it (prefix it so the part is self-contained). Do not paraphrase. Do not fix the examiner's wording.
  - `pages`: page numbers where it appears; `figurePages`: pages containing a figure/table/graph the question needs (else []).
  - `answerLatex`: for mark schemes or documents with solutions, the official answer/marking points verbatim (Markdown + LaTeX, keep "M1/A1/B1"-style codes if present); else "".
- `styleObservations`: for past papers and exercise sheets, how questions are written: command words ("Show that", "Hence", "Derive"), how marks are shown, sub-part structure, how data/constants are given, typical length, difficulty. For notes/slides: how the lecturer phrases things and notational habits.
- `paperMeta`: for past papers: title, year, duration in minutes, total marks, rubric/instructions (else empty strings / nulls).

Accuracy matters more than speed: for past papers, exercise sheets and mark schemes, Read EVERY page image in your range to transcribe maths correctly, because PDF text extraction mangles equations. For slides/notes, Read page images when the text is sparse, garbled, or the page has formulas/diagrams.
