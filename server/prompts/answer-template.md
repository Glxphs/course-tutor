## Answer template (`answerTemplateSvg`)
The student answers by handwriting with a pen tablet on a page that is 1000 units wide. When a question asks them to fill in a table, complete or label a diagram, plot on given axes, fill blanks in code, trace an algorithm in a grid, mark nodes of a given tree/graph, shade a region, etc., print that structure on their page the way the exam paper would, so they can write straight into it.

- Return `""` when a blank page is enough: written working, derivations, proofs, short or one-word answers. Do not add boxes just for decoration.
- Otherwise return ONE standalone SVG: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 H" width="1000" height="H">…</svg>`, with H the height you need (at most 1600).
- Print ONLY what the question already gives: column headers, given data values, axes with ticks and labels, the given part of a diagram, code with `______` blanks. NEVER print anything that is part of the answer.
- Size for handwriting: empty cells at least 64 units tall and wide enough for the expected entry; plot areas at least 400 × 300. Keep a 20-unit margin.
- Multi-part questions: put a small label like "(b)" above each region; only parts that need a structure get a region. Leave the rest of the page to the student (they write below the template).
- Style so it is clearly printed, not handwriting: lines `stroke="#7a8599" stroke-width="2" fill="none"`, text `fill="#5b6475" font-family="Arial, sans-serif" font-size="24"` (20–28). No coloured fills (white or none only).
- Text is plain SVG text, NOT LaTeX: write maths with Unicode (x₁, x², √, ≤, ≥, ≠, θ, Σ, ŷ, →) or `<tspan baseline-shift="sub" font-size="16">`.
- Forbidden: `<script>`, `<foreignObject>`, `<image>`, `<style>`, external links or URLs, event attributes.
