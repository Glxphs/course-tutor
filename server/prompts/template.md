## Task: prepare answer spaces for past-paper questions

You receive one problem from an uploaded past paper or exercise sheet: each part's id, its verbatim text, and the page images it appears on (Read them: they show the exact tables, diagrams and blanks the original paper printed for the answer).

For EACH part listed, decide whether the student needs a printed answer structure on their handwriting page (see "Answer template" below) and return it in `templates` as `{questionId, answerTemplateSvg}`. Copy the layout of the original paper's answer space (same table headers, rows and given values, same diagram), but leave every answer cell empty. Parts that only need free writing get `""`. A part that refers to a table or figure given in an earlier part may need that structure repeated.
