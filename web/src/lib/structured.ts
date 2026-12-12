import type { Stroke } from './ink';

export type GridKind = 'trace' | 'classify';
export type DiagramKind = 'graph' | 'tree';
export type ExtraMode = GridKind | DiagramKind;
export type Grid = { label:string; rows:string[][]; original:string[][] };
export type Vertex = { id:number; name:string; x:number; y:number };
export type Edge = { from:number; to:number; weight:string; directed:boolean };
export type Diagram = { label:string; nodes:Vertex[]; edges:Edge[] };
export const extras = {graph:'Graph',tree:'Tree',trace:'Trace table',classify:'Classification'} as const;

export function newGrid(label:string, kind:GridKind, template?:string[][]): Grid {
  const rows=template || (kind==='trace'
    ? [['Step','x','y'],['1','',''],['2','',''],['3','','']]
    : [['Item','A','B'],['1','',''],['2','',''],['3','','']]);
  return {label,rows,original:template || []};
}

export function gridProgress(grid:Grid,kind:GridKind) {
  let done=0, total=0;
  for (const [i,row] of grid.rows.entries()) {
    if (!i) continue;
    const required=row.filter((_,j)=>(j>0 || (kind==='trace' && !!grid.original[i])) && !grid.original[i]?.[j]);
    if (!required.length) continue;
    if (kind==='classify') {
      total++;
      if (required.some(cell=>cell.trim())) done++;
    } else {
      total+=required.length;
      done+=required.filter(cell=>cell.trim()).length;
    }
  }
  return {done,total};
}

export function editCell(grid:Grid,kind:GridKind,i:number,j:number,value:string) {
  if (grid.original[i]?.[j]) return grid;
  const row=[...grid.rows[i]];
  if (kind==='classify' && i && j) {
    const selected=row[j];
    row.forEach((_,k)=>{ if (k && !grid.original[i]?.[k]) row[k]=''; });
    row[j]=selected?'':'X';
  } else row[j]=value;
  return {...grid,rows:grid.rows.map((r,k)=>k===i?row:r)};
}

export function appendNode(d:Diagram, parent?:Vertex):Diagram {
  const id=Math.max(0,...d.nodes.map(n=>n.id))+1;
  const name=id<=26?String.fromCharCode(64+id):String(id);
  const positions=Array.from({length:30},(_,i)=>({x:100+(i%5)*200,y:80+Math.floor(i/5)*140}));
  const vacant=positions.filter(p=>d.nodes.every(n=>Math.hypot(n.x-p.x,n.y-p.y)>92));
  const distance=(p:{x:number;y:number})=>Math.abs((parent?.x ?? 500)-p.x)+Math.abs((parent?parent.y+140:80)-p.y)*3;
  const point=vacant.sort((a,b)=>distance(a)-distance(b))[0];
  if (!point) return d;
  return {...d,nodes:[...d.nodes,{id,name,...point}],edges:parent?[...d.edges,{from:parent.id,to:id,weight:'',directed:true}]:d.edges};
}

export function removeNode(d:Diagram,id:number,tree:boolean):Diagram {
  const removed=new Set([id]);
  if (tree) for (const current of removed) for (const edge of d.edges) if (edge.from===current) removed.add(edge.to);
  return {...d,nodes:d.nodes.filter(n=>!removed.has(n.id)),edges:d.edges.filter(e=>!removed.has(e.from) && !removed.has(e.to))};
}

export function edgeLine(nodes:Vertex[],edge:Edge) {
  const a=nodes.find(n=>n.id===edge.from)!;
  const b=nodes.find(n=>n.id===edge.to)!;
  const angle=Math.atan2(b.y-a.y,b.x-a.x);
  const dx=45*Math.cos(angle), dy=45*Math.sin(angle);
  return {x1:a.x+dx,y1:a.y+dy,x2:b.x-dx,y2:b.y-dy,x:(a.x+b.x)/2+dy*.42,y:(a.y+b.y)/2-dx*.42};
}

// Use the same page coordinates for the editable diagram and the submission.
export function diagramStrokes(d:Diagram,top:number):Stroke[] {
  const strokes:Stroke[]=[];
  const color='#1d3048';
  function label(text:string,x:number,y:number) {
    if (!text) return;
    const size=Math.min(30,Math.floor(105/text.length));
    strokes.push({tool:'text',text,color,size,points:[[Math.max(6,x-text.length*size*.29),top+y-size*.68,.5]]});
  }
  for (const edge of d.edges) {
    const line=edgeLine(d.nodes,edge);
    strokes.push({tool:edge.directed?'arrow':'line',color,size:4,points:[[line.x1,top+line.y1,.5],[line.x2,top+line.y2,.5]]});
    label(edge.weight,line.x,line.y);
  }
  for (const n of d.nodes) {
    strokes.push({tool:'ellipse',color,size:4,points:[[n.x-44,top+n.y-44,.5],[n.x+44,top+n.y+44,.5]]});
    label(n.name,n.x,n.y);
  }
  return strokes;
}
