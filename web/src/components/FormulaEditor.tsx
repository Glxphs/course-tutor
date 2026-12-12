import { useRef } from 'react';
import katex from 'katex';
import { Grid2X2, Radical, Superscript, Subscript, Divide, Pi, Equal } from 'lucide-react';
import type { Formula } from '../lib/answers';

const snippets = [
  ['Fraction',Divide,'\\frac{#}{}'],['Exponent',Superscript,'^{#}'],['Subscript',Subscript,'_{#}'],['Square root',Radical,'\\sqrt{#}'],
  ['Pi',Pi,'\\pi #'],['Matrix',Grid2X2,'\\begin{bmatrix}# & 0 \\\\ 0 & 1\\end{bmatrix}'],['Aligned proof',Equal,'\\begin{aligned}# &= \\\\ &= \\end{aligned}'],
] as const;

function Preview({ source }: { source:string }) {
  if (!source.trim()) return null;
  try {
    const html = katex.renderToString(source,{ displayMode:true, trust:false, throwOnError:true, maxExpand:300, maxSize:12 });
    return <div className='formula-preview' dangerouslySetInnerHTML={{__html:html}} />;
  } catch { return <div className='small muted'>Incomplete expression</div>; }
}

export function FormulaEditor({value,change,disabled}:{value:Formula;change:(f:Formula)=>void;disabled:boolean}) {
  const field = useRef<HTMLTextAreaElement>(null);
  const insert = (template:string) => {
    const el=field.current!;
    const a=el.selectionStart,b=el.selectionEnd;
    const [left,right]=template.split('#');
    const next=value.value.slice(0,a)+left+value.value.slice(a,b)+right+value.value.slice(b);
    change({...value,value:next});
    requestAnimationFrame(()=>{el.focus();el.setSelectionRange(a+left.length,b+left.length);});
  };
  return <div className='formula-editor'>
    <div className='row' role='toolbar' aria-label='Math symbols'>{snippets.map(([title,Icon,template])=><button type='button' className='iconbtn' title={title} disabled={disabled} key={title} onClick={()=>insert(template)}><Icon size={17}/></button>)}</div>
    <textarea ref={field} aria-label='LaTeX answer' disabled={disabled} spellCheck={false} rows={3} placeholder='LaTeX' value={value.value} onChange={e=>change({...value,value:e.target.value})}/>
    <div className='formula-line'><Preview source={value.value} /><input aria-label='Units' placeholder='Units' value={value.units} disabled={disabled} onChange={e=>change({...value,units:e.target.value})}/></div>
    <textarea aria-label='Working or proof' placeholder='Working or proof' disabled={disabled} rows={3} value={value.working} onChange={e=>change({...value,working:e.target.value})}/>
  </div>;
}
