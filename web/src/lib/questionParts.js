import MarkdownIt from 'markdown-it';
const md = new MarkdownIt({ html: true });
const marker = /^\s*(?:#{1,6}\s*)?(?:[-+]\s+)?(?:\*\*|__)?(?:part\s+)?(?:\(([a-z]|[ivx]+|\d+)\)|([a-z]|[ivx]+|\d+)[.)](?=\s|\*\*|$))/i;

// Keep the original source (including equations and fences). A parent heading and
// its introduction travel with the first child, without an extra response box.
export function questionParts(source, legacy = false) {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const protectedLines = new Set();
  for (const token of md.parse(source, {})) {
    if (token.map && ['fence','code_block','html_block','table_open'].includes(token.type)) {
      for (let i = token.map[0]; i < token.map[1]; i++) protectedLines.add(i);
    }
  }
  const marks = [];
  let math = false;
  lines.forEach((line, at) => {
    if (protectedLines.has(at)) return;
    if ((line.match(/\$\$/g)?.length || 0) % 2) math = !math;
    if (math) return;
    const match = line.match(marker);
    if (match) {
      const name = match[1] || match[2];
      const child = line.slice(match[0].length).match(/^\s*\(([ivx]+)\)/i);
      marks.push({ at, raw: name, name: child ? `${name})(${child[1]}` : name, numeric: /^\d+$/.test(name) });
    }
  });
  // Numbered instructions before labelled questions are context, not answers.
  const labelled = marks.some(m => !m.numeric);
  const starts = marks.filter(m => !m.numeric || !labelled);
  if (!starts.length) return [{ label: '1', prompt: source }];
  if (!legacy) {
    const grouped = groupedTask(lines, starts);
    if (grouped) return [{label:'1',prompt:source,...grouped}];
  }
  const parts = [];
  let start = 0, parent = '';
  for (const [i, m] of starts.entries()) {
    const next = starts[i + 1];
    const roman = /^(?:i{1,3}|iv|v|vi{1,3}|ix|x)$/i.test(m.name);
    if (!roman || (m.name === 'i' && starts[i-1]?.name === 'h')) parent = '';
    if (!roman && next?.name.toLowerCase() === 'i' && m.name !== 'h') {
      parent = `(${m.name})`;
      continue;
    }
    const end = next?.at ?? lines.length;
    parts.push({ label: `${parent}(${m.name})`, prompt: lines.slice(start, end).join('\n').trim() });
    if (m.name.includes(')(')) parent = `(${m.name.split(')(')[0]})`;
    start = end;
  }
  return parts;
}

// Only group a complete sequence of options following a single stem. Lowercase
// tasks, code, tables and references to other parts keep their existing layout.
function groupedTask(lines, starts) {
  const first = starts.findIndex(m => m.raw === 'A');
  if (first < 0) return null;
  const options = starts.slice(first);
  if (options.length < 2 || options.length > 8 || options.some((m,i) => m.raw !== 'ABCDEFGH'[i])) return null;
  const stem = lines.slice(0,options[0].at).join('\n').trim();
  const tail = lines.slice(options.at(-1).at+1).join('\n').trim();
  if (!stem) return null;
  if (!first && /^(?:prove|show)\b.*\bequivalent\b/i.test(tail)) return {};
  if (first && (!starts.slice(0,first).every((m,i) => m.raw === ['i','ii','iii','iv','v','vi'][i]) || !options.some(m => /\(i+\)/.test(lines[m.at])))) return null;
  const explicit = /\b(?:choose|select|pick|multiple.choice|which of (?:the|these))\b/i.test(stem);
  if (!explicit && (options.length < 3 || (!stem.includes('?') && !first))) return null;
  if (options.some(m => /\bpart\s+\(?[A-H]\)?|^\s*(?:\*\*)?\(?[A-H][.)]\s+(?:prove|show|derive|calculate|explain|find|determine)\b/i.test(lines[m.at]))) return null;
  const choices = options.map((m,i) => ({
    label:m.raw, body:lines.slice(m.at,options[i+1]?.at).join('\n').trim(),
  }));
  const multiple = /\b(?:select|choose|pick|mark)\s+(?:all|every|two|three|four|more than one)|\bmultiple (?:answers|selections)\b/i.test(stem);
  return {stem,choices,multiple};
}
