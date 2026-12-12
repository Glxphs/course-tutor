// The session owns the question number. Only remove an explicit leading heading,
// never numbered subparts, references in prose, or marks assigned to a subpart.
const heading = /^\s*(?:#{1,6}[ \t]+)?(\*\*|__)?(?:problem|question|q\.?)[ \t]*#?\d+(?![\w.]\d|\w)([.:)]|[ \t]*[-–—])?/i;
const points = /^[ \t]*(?:\(|\[)(\d+(?:\.\d+)?)[ \t]*(?:points?|pts?\.?|marks?)(?:\)|\])/i;

export function generatedPrompt(source, marks) {
  if (typeof source !== 'string') return source;
  const prefix = source.match(heading);
  if (!prefix) return source;
  const [,bold,punctuation] = prefix;
  let body = source.slice(prefix[0].length);
  const closed = !!bold && body.startsWith(bold);
  if (closed) body = body.slice(bold.length);
  const total = body.match(points);
  if (!punctuation && !closed && !total && !/^[ \t]*(?:\r?\n|$)/.test(body)) return source;
  if (total && Number(total[1]) === marks) body = body.slice(total[0].length);
  if (bold && !closed) {
    if (!body.startsWith(bold)) return source;
    body = body.slice(bold.length);
  }
  body = body.replace(/^[ \t]*(?:[:.–—-][ \t]+)?/,'').trimStart();
  return body || source;
}
