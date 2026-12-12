// Only repair delimiters outside JSON strings. Never synthesize missing fields,
// close truncated responses, or rewrite mathematical expressions or code.
function stripTrailingCommas(text) {
  let quoted=false, start=0, out='';
  for (let i=0;i<text.length;i++) {
    if (quoted && text[i]==='\\') { i++; continue; }
    if (text[i]==='"') quoted=!quoted;
    if (quoted || text[i]!==',') continue;
    let next=i+1;
    while (next<text.length && /\s/.test(text[next])) next++;
    if (text[next]===']' || text[next]==='}') {
      out+=text.slice(start,i);
      start=i+1;
    }
  }
  return out+text.slice(start);
}

// The study schemas use this subset of JSON Schema. Unknown shapes fail closed.
function matches(value,schema) {
  if (schema.anyOf) return schema.anyOf.some(option=>matches(value,option));
  if (schema.enum && !schema.enum.includes(value)) return false;
  switch (schema.type) {
    case 'null': return value===null;
    case 'boolean': case 'string': return typeof value===schema.type;
    case 'integer': return Number.isInteger(value);
    case 'number': return Number.isFinite(value);
    case 'array': return Array.isArray(value) && value.length>=(schema.minItems??0) && value.length<=(schema.maxItems??Infinity)
      && value.every(item=>matches(item,schema.items));
    case 'object': return !!value && typeof value==='object' && !Array.isArray(value)
      && (schema.required||[]).every(k=>Object.hasOwn(value,k))
      && Object.keys(value).every(k=>Object.hasOwn(schema.properties,k) ? matches(value[k],schema.properties[k]) : schema.additionalProperties!==false);
    default: return false;
  }
}

export function structuredData(text,schema,onEvent) {
  if (typeof text!=='string') return undefined;
  let data;
  try { data=JSON.parse(text); }
  catch {
    const start=text.indexOf('{'), end=text.lastIndexOf('}');
    if (start<0 || end<=start || /[\[\]]/.test(text.slice(0,start)+text.slice(end+1))) return undefined;
    try { data=JSON.parse(stripTrailingCommas(text.slice(start,end+1))); }
    catch { return undefined; }
    if (!matches(data,schema)) return undefined;
    onEvent?.({type:'progress',msg:'Recovered the response format locally'});
    return data;
  }
  return matches(data,schema) ? data : undefined;
}
