import MarkdownIt from 'markdown-it';

const parser = new MarkdownIt({html:true});
const lengthOf = text => text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[^\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/gu)?.length || 0;

// Only use top-level Markdown blocks as break points. A display equation or
// inline diagram can span several blocks, including blank lines.
export function lessonSections(markdown) {
  const lines=markdown.split(/\r?\n/);
  const tokens=parser.parse(markdown,{});
  const parts=[];
  let start=0, title='', continuation=0, words=0, hasHeading=false, end='', previous='';
  function finish(until) {
    const body=lines.slice(start,until).join('\n').trimEnd();
    if (body.trim()) parts.push({body,title:title ? title+(continuation ? ` (${continuation+1})` : '') : `Part ${parts.length+1}`});
    start=until;
    words=0;
    continuation++;
  }
  for (const [i,token] of tokens.entries()) {
    if (token.level || !token.map || token.nesting===-1) continue;
    const [from,to]=token.map;
    const block=lines.slice(from,to).join('\n').trim();
    if (!end && token.type==='heading_open') {
      if (words && (hasHeading || words>=35)) finish(from);
      title=tokens[i+1].content.replace(/[*`]/g,'').slice(0,140);
      continuation=0;
      hasHeading=true;
      continue;
    }
    const size=lengthOf(block);
    const prose=token.type==='paragraph_open' && !/^(\$\$|\\\[|\\begin\{|<svg\b|!\[)/.test(block);
    if (!end && words>=55 && words+size>110 && prose && size>=12 && !/[:：]$/.test(previous)) finish(from);
    words+=size;
    previous=block;
    if (token.type==='fence' || token.type==='code_block') continue;
    for (const match of block.matchAll(/\$\$|\\\[|\\\]|\\begin\{[^}]+\}|\\end\{[^}]+\}|<svg\b|<\/svg>/g)) {
      const marker=match[0];
      if (end) { if (marker===end) end=''; }
      else if (marker.startsWith('\\begin')) end=marker.replace('begin','end');
      else end=({'$$':'$$','\\[':'\\]','<svg':'</svg>'})[marker] || '';
    }
  }
  finish(lines.length);
  return parts;
}
