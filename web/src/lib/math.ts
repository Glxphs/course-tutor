// Markdown + LaTeX (KaTeX) + inline SVG renderer, sanitised with DOMPurify.
import MarkdownIt from 'markdown-it';
import katex from 'katex';
import 'katex/contrib/mhchem';
import DOMPurify from 'dompurify';
import hljs from 'highlight.js/lib/core';
import python from 'highlight.js/lib/languages/python';
import javascript from 'highlight.js/lib/languages/javascript';
import typescript from 'highlight.js/lib/languages/typescript';
import sql from 'highlight.js/lib/languages/sql';
import java from 'highlight.js/lib/languages/java';
import cpp from 'highlight.js/lib/languages/cpp';
import c from 'highlight.js/lib/languages/c';
import json from 'highlight.js/lib/languages/json';
import bash from 'highlight.js/lib/languages/bash';
import xml from 'highlight.js/lib/languages/xml';
import css from 'highlight.js/lib/languages/css';
import r from 'highlight.js/lib/languages/r';
import matlab from 'highlight.js/lib/languages/matlab';

for (const [name, grammar] of Object.entries({ python, javascript, typescript, sql, java, cpp, c, json, bash, xml, css, r, matlab })) {
  hljs.registerLanguage(name, grammar);
}

const md = new MarkdownIt({
  html: true, linkify: false, breaks: false, typographer: false,
  highlight(source, language) {
    if (!language || !hljs.getLanguage(language) || source.length > 50000) return '';
    return hljs.highlight(source, { language, ignoreIllegals: true }).value;
  },
});

let currentCourse = '';
const defaultImage = md.renderer.rules.image!;
md.renderer.rules.image = (tokens, idx, options, env, self) => {
  const t = tokens[idx];
  const src = t.attrGet('src') || '';
  const m = /^page:([A-Za-z0-9_-]+):(\d+)$/.exec(src);
  const mm = /^media:([A-Za-z0-9._-]+)$/.exec(src);
  if (m && currentCourse) {
    t.attrSet('src', `/api/courses/${currentCourse}/docs/${m[1]}/pages/${m[2]}.png`);
    t.attrSet('class', 'page-figure');
    t.attrSet('loading', 'lazy');
  } else if (mm && currentCourse) {
    t.attrSet('src', `/api/courses/${currentCourse}/media/${mm[1]}`);
    t.attrSet('class', 'media-figure');
    t.attrSet('loading', 'lazy');
  }
  return defaultImage(tokens, idx, options, env, self);
};

const macros: Record<string, string> = {};

function renderTex(tex: string, display: boolean) {
  try {
    return katex.renderToString(tex, { displayMode: display, throwOnError: false, strict: 'ignore', trust: false, macros, output: 'htmlAndMathml' });
  } catch {
    return `<code class="tex-error">${tex.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]!))}</code>`;
  }
}

/** Render Markdown with $..$, $$..$$, \(..\), \[..\] and bare \begin{env}..\end{env} maths. */
export function renderMarkdown(src: string, courseId = ''): string {
  currentCourse = courseId;
  const stash: string[] = [];
  const put = (html: string) => `MATHPH${stash.push(html) - 1}XEND`;
  let s = String(src ?? '');

  // protect code first so maths inside code is left alone
  const code: string[] = [];
  // An in-progress streamed fence may not have a closing line yet.
  s = s.replace(/^( {0,3})(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ {0,3}\2[ \t]*$|(?![\s\S]))|`[^`\n]+`/gm, (m) => `CODEPH${code.push(m) - 1}XEND`);

  s = s.replace(/\$\$([\s\S]+?)\$\$/g, (_, t) => `\n\n${put(renderTex(t, true))}\n\n`);
  s = s.replace(/\\\[([\s\S]+?)\\\]/g, (_, t) => `\n\n${put(renderTex(t, true))}\n\n`);
  s = s.replace(/\\\(([\s\S]+?)\\\)/g, (_, t) => put(renderTex(t, false)));
  s = s.replace(/(^|[^\\$])\$(?!\s)((?:\\\$|[^$\n]|\n(?!\n))+?)\$(?!\d)/g, (_, pre, t) => pre + put(renderTex(t, false)));
  // Only promote bare environments after all delimited expressions are protected.
  // A matrix inside an inline equation belongs with its variable and surrounding terms.
  s = s.replace(/(^|[^\\$])\\begin\{(equation\*?|align\*?|aligned|gather\*?|multline\*?|cases|pmatrix|bmatrix|array)\}([\s\S]+?)\\end\{\2\}/g,
    (_, pre, env, body) => `${pre}\n\n${put(renderTex(`\\begin{${env}}${body}\\end{${env}}`, true))}\n\n`);
  s = s.replace(/\\\$/g, '$');

  s = s.replace(/CODEPH(\d+)XEND/g, (_, i) => code[Number(i)]);
  let html = md.render(s);
  html = DOMPurify.sanitize(html, { ADD_TAGS: ['marker'], ADD_ATTR: ['marker-end', 'marker-start', 'refX', 'refY', 'orient', 'markerWidth', 'markerHeight', 'loading'], FORBID_TAGS: ['style', 'form', 'input', 'button', 'iframe'] });
  html = html.replace(/MATHPH(\d+)XEND/g, (_: string, i: string) => stash[Number(i)]);
  return html;
}
