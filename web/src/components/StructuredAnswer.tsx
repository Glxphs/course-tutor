import { useId, useRef, useState } from 'react';
import { Columns3, Plus, Rows3, Trash2, Undo2, Redo2, Check, Link2 } from 'lucide-react';
import { appendNode, editCell, edgeLine, gridProgress, removeNode, type Diagram, type DiagramKind, type Grid, type GridKind, type Vertex } from '../lib/structured';

type Editor<T,K> = { value:T; kind:K; change:(next:T)=>void; disabled:boolean };

function useHistory<T>(value:T,change:(v:T)=>void,disabled:boolean) {
  const before=useRef<T[]>([]),after=useRef<T[]>([]);
  function commit(next:T) {
    if (disabled || next===value) return;
    before.current=[...before.current.slice(-49),value];
    after.current=[];
    change(next);
  }
  function move(from:T[],to:T[]) {
    if (disabled || !from.length) return;
    to.push(value);
    change(from.pop()!);
  }
  const controls=<>
    <button type="button" className="iconbtn" title="Undo" disabled={!before.current.length} onClick={()=>move(before.current,after.current)}><Undo2 size={17}/></button>
    <button type="button" className="iconbtn" title="Redo" disabled={!after.current.length} onClick={()=>move(after.current,before.current)}><Redo2 size={17}/></button>
  </>;
  return {commit,controls};
}

export function GridEditor({value:g,kind,change,disabled}:Editor<Grid,GridKind>) {
  const {commit,controls}=useHistory(g,change,disabled);
  const {rows,original}=g;
  const {done,total}=gridProgress(g,kind);
  const count=rows[0].length;
  const classification=kind==='classify';
  const addRow=()=>commit({...g,rows:[...rows,[String(rows.length),...Array(count-1).fill('')]]});
  const addColumn=()=>commit({...g,rows:rows.map((r,i)=>[...r,i?'':classification?String.fromCharCode(64+count):`x${count-1}`])});
  return <fieldset className="structured-editor" disabled={disabled}>
    <div className="structure-bar">
      <button className="btn" type="button" disabled={rows.length>50} onClick={addRow}><Rows3 size={16}/>Add row</button>
      <button className="btn" type="button" disabled={count>=10} onClick={addColumn}><Columns3 size={16}/>Add column</button>
      <span className="spacer"/><span className="muted small" role="status">{done}/{total} {classification?'rows':'fields'}</span>{controls}
    </div>
    <div className="structure-scroll"><table className="answer-grid" aria-label={classification?'Classification grid':'Trace table'}>
      <thead><tr>{rows[0].map((heading,j)=><th key={j} scope="col">
        {original[0]?.[j] || <input aria-label={`Column ${j+1} heading`} value={heading} maxLength={30} onChange={e=>commit(editCell(g,kind,0,j,e.target.value))}/>}
        {j>0 && j>=(original[0]?.length || 0) && count>(classification?3:2) && <button type="button" className="iconbtn" title={`Remove column ${j+1}`} onClick={()=>commit({...g,rows:rows.map(row=>row.filter((_,k)=>k!==j))})}><Trash2 size={14}/></button>}
      </th>)}<th aria-label="Row actions"/></tr></thead>
      <tbody>{rows.slice(1).map((row,index)=>{
        const i=index+1;
        return <tr key={i}>{row.map((cell,j)=>{
          const label=`Row ${i}, ${rows[0][j] || `column ${j+1}`}`;
          return <td key={j}>{original[i]?.[j] || (classification && j>0 ?
            <button className="class-choice" type="button" aria-pressed={!!cell} aria-label={label} onClick={()=>commit(editCell(g,kind,i,j,''))}>{cell && <Check size={19}/>}</button> :
            <input aria-label={label} value={cell} maxLength={60} autoComplete="off" onChange={e=>commit(editCell(g,kind,i,j,e.target.value))}/>)}</td>;
        })}<td>{i>=original.length && rows.length>2 && <button type="button" title={`Remove row ${i}`} className="iconbtn" onClick={()=>commit({...g,rows:rows.filter((_,k)=>k!==i)})}><Trash2 size={15}/></button>}</td></tr>;
      })}</tbody>
    </table></div>
  </fieldset>;
}

export function DiagramEditor({value:d,kind,change,disabled}:Editor<Diagram,DiagramKind>) {
  const {commit,controls}=useHistory(d,change,disabled);
  const marker=useId().replace(/:/g,'');
  const tree=kind==='tree';
  const [selected,select]=useState<number>();
  const [drag,setDrag]=useState<Vertex>();
  const dragRef=useRef<Vertex | undefined>(undefined);
  const [target,setTarget]=useState(0);
  const [directed,setDirected]=useState(false);
  const nodes=d.nodes.map(n=>drag?.id===n.id?drag:n);
  const current=nodes.find(n=>n.id===selected) || nodes[0];
  const choices=nodes.filter(n=>n!==current && !d.edges.some(e=>(e.from===current.id && e.to===n.id) || (e.from===n.id && e.to===current.id && !(directed && e.directed))));
  const to=choices.find(n=>n.id===target) || choices[0];
  function add() {
    const next=appendNode(d,tree?current:undefined);
    if (next===d) return;
    commit(next);
    if (!tree || !current) select(next.nodes.at(-1)?.id);
  }
  function replace(vertex:Vertex) {
    commit({...d,nodes:d.nodes.map(n=>n.id===vertex.id?vertex:n)});
  }
  function position(n:Vertex,x:number,y:number) {
    const next={...n,x:Math.max(62,Math.min(938,Math.round(x))),y:Math.max(62,Math.min(800,Math.round(y)))};
    return nodes.some(v=>v.id!==n.id && Math.hypot(next.x-v.x,next.y-v.y)<100)?n:next;
  }
  const addLabel=tree?(current?'Add child':'Add root'):'Add node';
  return <fieldset className="structured-editor" disabled={disabled}>
    <div className="structure-bar">
      <button type="button" className="btn" disabled={appendNode(d,tree?current:undefined)===d} onClick={add}><Plus size={16}/>{addLabel}</button>
      {current && <><input className="vertex-name" aria-label="Node label" maxLength={8} value={current.name} onChange={e=>replace({...current,name:e.target.value})}/>
        <button type="button" className="iconbtn" title={tree?'Remove branch':'Remove node'} onClick={()=>{commit(removeNode(d,current.id,tree));select(undefined);}}><Trash2 size={16}/></button></>}
      <span className="spacer"/>{controls}
    </div>
    <svg className="diagram-surface" viewBox="0 0 1000 865" role="group" aria-label={tree?'Tree diagram':'Graph diagram'}>
      <defs><marker id={marker} markerWidth="7" markerHeight="7" refX="6" refY="3" orient="auto"><path d="M0,0 L6,3 L0,6" fill="none" stroke="currentColor"/></marker></defs>
      {d.edges.map((edge,i)=>{
        const {x,y,x1,y1,x2,y2}=edgeLine(nodes,edge);
        return <g key={i}><line x1={x1} y1={y1} x2={x2} y2={y2} stroke="currentColor" strokeWidth={4} markerEnd={edge.directed?`url(#${marker})`:undefined}/>
          <text x={x} y={y} fontSize={Math.min(30,105/edge.weight.length)}>{edge.weight}</text></g>;
      })}
      {nodes.map(n=><g key={n.id} role="button" tabIndex={disabled?-1:0} aria-label={`Node ${n.name}`} aria-disabled={disabled} aria-pressed={n.id===current?.id} transform={`translate(${n.x},${n.y})`}
        onKeyDown={e=>{
          if (disabled) return;
          if (e.key==='Enter'||e.key===' ') {e.preventDefault();select(n.id);return;}
          const delta:Record<string,number[]>={ArrowRight:[20,0],ArrowLeft:[-20,0],ArrowUp:[0,-20],ArrowDown:[0,20]};
          if (!delta[e.key]) return;
          e.preventDefault(); select(n.id);
          replace(position(n,n.x+delta[e.key][0],n.y+delta[e.key][1]));
        }}
        onPointerDown={e=>{
          if (disabled || !e.isPrimary || e.button!==0) return;
          select(n.id); e.currentTarget.setPointerCapture(e.pointerId);
          dragRef.current=n;
        }}
        onPointerMove={e=>{
          if (disabled || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
          const matrix=e.currentTarget.ownerSVGElement!.getScreenCTM();
          if (!matrix) return;
          const p=new DOMPoint(e.clientX,e.clientY).matrixTransform(matrix.inverse());
          dragRef.current=position(n,p.x,p.y); setDrag(dragRef.current);
        }}
        onPointerCancel={()=>{setDrag(undefined);dragRef.current=undefined;}}
        onPointerUp={()=>{
          const next=dragRef.current;
          if (next && next.id===n.id && (next.x!==current.x || next.y!==current.y || drag)) replace(next);
          setDrag(undefined);dragRef.current=undefined;
        }}>
        <circle r={44} strokeWidth={4}/><text fontSize={Math.min(32,105/n.name.length)}>{n.name}</text>
      </g>)}
    </svg>
    {!tree && nodes.length>1 && <div className="structure-bar">
      <strong>{current.name}</strong><select aria-label="Connect to" value={to?.id || ''} disabled={!to} onChange={e=>setTarget(Number(e.target.value))}>
        {choices.map(n=><option key={n.id} value={n.id}>{n.name}</option>)}
      </select>
      <label className="row"><input type="checkbox" checked={directed} onChange={e=>setDirected(e.target.checked)}/>Directed</label>
      <button type="button" className="btn" disabled={!to} onClick={()=>commit({...d,edges:[...d.edges,{from:current.id,to:to.id,directed,weight:''}]})}><Link2 size={16}/>Connect</button>
    </div>}
    {d.edges.map((e,i)=>{
      if (e.from!==current.id && e.to!==current.id) return null;
      const label=`${nodes.find(n=>n.id===e.from)?.name} ${e.directed?'to':'and'} ${nodes.find(n=>n.id===e.to)?.name}`;
      return <div key={i} className="structure-bar"><span>{label}</span>
        <input className="edge-label" placeholder="Weight" maxLength={8} aria-label={`Edge label ${i+1}`} value={e.weight} onChange={ev=>commit({...d,edges:d.edges.map((edge,k)=>k===i?{...edge,weight:ev.target.value}:edge)})}/>
        {!tree && <button type="button" className="iconbtn" title={`Remove edge ${label}`} onClick={()=>commit({...d,edges:d.edges.filter((_,k)=>k!==i)})}><Trash2 size={16}/></button>}
      </div>;
    })}
  </fieldset>;
}
