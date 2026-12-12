// Titles show inside <select> options and short labels, where KaTeX can't render.
// Turn simple inline LaTeX into readable Unicode instead of leaving raw source.
const symbols: [string, string][] = Object.entries({
  '\\mathbb{R}': 'ℝ', '\\mathbb{N}': 'ℕ', '\\mathbb{Z}': 'ℤ', '\\mathbb{Q}': 'ℚ', '\\mathbb{C}': 'ℂ', '\\mathbb{F}': '𝔽',
  '\\subseteq': '⊆', '\\subset': '⊂', '\\infty': '∞', '\\in': '∈', '\\notin': '∉', '\\times': '×', '\\cdot': '·',
  '\\rightarrow': '→', '\\to': '→', '\\mapsto': '↦', '\\leq': '≤', '\\le': '≤', '\\geq': '≥', '\\ge': '≥', '\\neq': '≠',
  '\\oplus': '⊕', '\\otimes': '⊗', '\\odot': '⊙', '\\circ': '∘', '\\cup': '∪', '\\cap': '∩', '\\emptyset': '∅',
  '\\forall': '∀', '\\exists': '∃', '\\sum': 'Σ', '\\prod': 'Π', '\\int': '∫', '\\partial': '∂', '\\nabla': '∇',
  '\\alpha': 'α', '\\beta': 'β', '\\gamma': 'γ', '\\delta': 'δ', '\\epsilon': 'ε', '\\theta': 'θ', '\\lambda': 'λ',
  '\\mu': 'μ', '\\pi': 'π', '\\sigma': 'σ', '\\phi': 'φ', '\\omega': 'ω', '\\Delta': 'Δ', '\\Sigma': 'Σ', '\\Omega': 'Ω',
  '\\ldots': '…', '\\dots': '…', '\\cdots': '⋯',
}).sort((a, b) => b[0].length - a[0].length);
const sup: Record<string, string> = { '+': '⁺', '-': '⁻', '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹', n: 'ⁿ', T: 'ᵀ', '*': '*' };
const sub: Record<string, string> = { '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄', '5': '₅', '6': '₆', '7': '₇', '8': '₈', '9': '₉', i: 'ᵢ', j: 'ⱼ', k: 'ₖ', m: 'ₘ', n: 'ₙ' };

function tex(source: string) {
  let s = source;
  for (const [command, glyph] of symbols) s = s.split(command).join(glyph);
  s = s.replace(/\\(?:mathrm|text|mathbf|mathit|operatorname|mathcal)\{([^}]*)\}/g, '$1')
    .replace(/\^\{?([+\-0-9nT*])\}?/g, (_, c: string) => sup[c])
    .replace(/_\{?([0-9ijkmn])\}?/g, (_, d: string) => sub[d])
    .replace(/\\[a-zA-Z]+/g, '')
    .replace(/[{}]/g, '');
  return s.trim();
}

export const plainMath = (text: string) => text.replace(/\$\$?([^$]+?)\$\$?|\\\((.+?)\\\)/g, (_, a?: string, b?: string) => tex(a ?? b ?? ''));

const base = (title: string) => title.replace(/ \(\d+\)$/, '');

/** A lesson part title as plain, readable text: maths converted, and a heading split over several
 *  parts (numbered "(2)", "(3)"… by the splitter) marked as continued. Pass the previous part's title. */
export const partTitle = (title: string, previous?: string) => {
  const continued = previous !== undefined && title !== base(title) && base(title) === base(previous);
  return plainMath(continued ? `${base(title)} (continued)` : title);
};
