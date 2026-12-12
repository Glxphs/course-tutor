import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

const server = await createServer({configFile:false, server:{middlewareMode:true, hmr:false}, optimizeDeps:{noDiscovery:true}});
const { questionParts, inputBlocks, activeDoc, blankCell, countBlanks, reviewAnswer } = await server.ssrLoadModule('/web/src/lib/answers.ts');
const { tablePad, contentBottom, isEmptyDoc } = await server.ssrLoadModule('/web/src/lib/ink.ts');
const {newGrid,editCell,gridProgress,appendNode,removeNode}=await server.ssrLoadModule('/web/src/lib/structured.ts');
await server.close();

test('trace cells preserve source entries and classification allows one choice per row',()=>{
  const template=[['Step','x','y'],['1','4',''],['2','','']];
  const grid=newGrid('(a)','trace',template);
  assert.deepEqual(gridProgress(grid,'trace'),{done:0,total:3});
  assert.equal(editCell(grid,'trace',1,1,'7'),grid);
  const next=editCell(grid,'trace',1,2,'0');
  assert.deepEqual(gridProgress(next,'trace'),{done:1,total:3});
  assert.equal(template[1][2],'');
  let choices=newGrid('(b)','classify');
  choices=editCell(choices,'classify',1,1,'');
  choices=editCell(choices,'classify',1,2,'');
  assert.deepEqual(choices.rows[1],['1','','X']);
  assert.deepEqual(gridProgress(choices,'classify'),{done:1,total:3});
  assert.deepEqual(gridProgress(editCell(choices,'classify',1,2,''),'classify'),{done:0,total:3});
});

test('diagram and grid export follows active modes and preserves hidden drafts',t=>{
  globalThis.document={createElement:()=>({getContext:()=>({measureText:text=>({width:text.length*12})})})};
  t.after(()=>{delete globalThis.document;});
  const tree=appendNode({label:'(a)',nodes:[],edges:[]});
  const child=appendNode(tree,tree.nodes[0]);
  const deep=appendNode(child,child.nodes[1]);
  assert.deepEqual(removeNode(deep,2,true),tree);
  assert.equal(removeNode(deep,2,false).nodes.length,2);
  const grid=editCell(newGrid('(b)','trace'),'trace',1,1,'18');
  const answers={mode:'type',typed:{},pads:{},tree:{0:deep},trace:{1:grid},partModes:{0:'tree',1:'trace'}};
  const parts=[{label:'(a)',prompt:'Create tree'},{label:'(b)',prompt:'Trace'}];
  const active=activeDoc({answers});
  assert.equal(active.strokes.filter(s=>s.tool==='arrow').length,2);
  assert.equal(active.strokes.filter(s=>s.tool==='ellipse').length,3);
  assert.ok(active.tables[0].top>contentBottom({...active,tables:[]}));
  assert.equal(active.tables[0].rows[1][1],'18');
  assert.deepEqual(reviewAnswer({answers},parts),{started:true,missing:['(b) (1/6 fields)']});
  answers.partModes={0:'type',1:'draw'};
  assert.equal(isEmptyDoc(activeDoc({answers})),true);
  assert.equal(reviewAnswer({answers},parts).started,false);
  assert.equal(answers.tree[0].nodes.length,3);
});

test('review checks every visible response field, not hidden modes or test inputs',()=>{
  const parts=questionParts('(a) Complete ___ and ___.\n(b) Complete this table.\n\n|Step|Count|\n|---|---|\n|A| |\n|B| |\n\n(c) Code\n(d) Math\n(e) Draw');
  const value={label:'response',value:'0'};
  const answers={mode:'type',typed:{'0:0:0':value,'1:1:0:1':value,'2:response':value},partModes:{2:'code',3:'math',4:'draw'},
    programs:{2:{value:' ',tests:'test'}},formulas:{3:{value:'',units:'m',working:'proof'}},pads:{}};
  const review=()=>reviewAnswer({answers},parts);
  assert.deepEqual(review(),{started:true,missing:['(a) (1/2 fields)','(b) (1/2 fields)','(c)','(e)']});
  answers.typed['0:0:1']=value;
  answers.typed['1:1:1:1']=value;
  answers.programs[2].value='print(0)';
  assert.deepEqual(review().missing,['(e)']);
  answers.mode='sheet';
  assert.deepEqual(reviewAnswer({strokes:[],answers},parts),{started:false,sheet:true,missing:[]});
});

test('code and math drafts export only the active response and omit tests and hidden modes', t => {
  globalThis.document = {createElement:()=>({getContext:()=>({measureText:text=>({width:text.length*12})})})};
  t.after(()=>{delete globalThis.document;});
  const answers={mode:'type',partModes:{0:'code',1:'math'},typed:{'0:response':{label:'(a)',value:'hidden'}},pads:{},
    programs:{0:{label:'(a)',language:'Python',value:'print(6)',tests:'secret',expected:'6'}},
    formulas:{1:{label:'(b)',value:'3.0',units:'m',working:'six halves'}}};
  const strokes=()=>activeDoc({answers}).strokes.map(s=>s.text);
  assert.deepEqual(strokes(),['(a) · Python','print(6)','(b) · Mathematics','six halves\n3.0 m']);
  answers.partModes[0]='draw';
  answers.partModes[1]='type';
  assert.deepEqual(strokes(),[]);
  assert.equal(answers.programs[0].tests,'secret');
});

test('drawing tables are paper, not ink, and follow their part into the exported answer', t => {
  globalThis.document = {createElement:()=>({getContext:()=>({measureText:text=>({width:text.length*12})})})};
  t.after(() => { delete globalThis.document; });
  const grids = [[['Point','Distance'],['A',''],['B','']]];
  const doc = tablePad(undefined, grids);
  assert.ok(isEmptyDoc(doc));
  assert.ok(doc.height > contentBottom(doc));
  const answers = {mode:'draw',typed:{},pads:{0:{label:'(a)',doc}}};
  assert.ok(isEmptyDoc(activeDoc({answers})));
  doc.strokes.push({tool:'pen',color:'#000',size:4,points:[[630,140,.5]]});
  const output = activeDoc({answers});
  assert.equal(output.tables.length,1);
  assert.equal(output.strokes[1].points[0][1]-output.tables[0].top,140-doc.tables[0].top);
  assert.ok(contentBottom(output) > output.strokes[1].points[0][1]);
  assert.deepEqual(tablePad(structuredClone(doc),grids),doc);
  const old = {...doc,tables:undefined};
  const migrated = tablePad(old,grids);
  assert.ok(migrated.strokes[0].points[0][1] > contentBottom(doc));
  assert.equal(old.strokes[0].points[0][1],140);
});

test('keeps instructions and fenced code with the first answerable part', () => {
  const source = '1. Prepare\n2. Train\n\n**(a)** Explain\n~~~python\n(b)\n~~~\n\n**(b)** Predict';
  const parts = questionParts(source);
  assert.deepEqual(parts.map(p => p.label), ['(a)','(b)']);
  assert.match(parts[0].prompt, /Prepare/);
  assert.match(parts[0].prompt, /python/);
  assert.equal(questionParts('One unlabelled task').length,1);
  assert.equal(questionParts('1. Explain\n2. Calculate').length,2);
});

test('pairs repeated roman labels with their parent without extra answer boxes', () => {
  const parts = questionParts('**(a)**\n(i) A\n(ii) B\n**(b)**\n(i) C\n(ii) D');
  assert.deepEqual(parts.map(p => p.label), ['(a)(i)','(a)(ii)','(b)(i)','(b)(ii)']);
  assert.deepEqual(questionParts('(a)(i) A\n(ii) B').map(p => p.label), ['(a)(i)','(a)(ii)']);
});

test('paper choices form one answer, including statement combinations and multi-select',()=>{
  const prompt='Which statements are correct?\n(i) The first.\n(ii) The second.\n(iii) The third.\nA. (i) only\nB. (ii) only\nC. (iii) only\nD. None';
  const parts=questionParts(prompt);
  assert.equal(parts.length,1);
  assert.equal(parts[0].choices.length,4);
  assert.equal(parts[0].choices[0].body,'A. (i) only');
  assert.equal(parts[0].multiple,false);
  assert.match(parts[0].stem,/The third/);
  assert.equal(questionParts(prompt,true).length,7);
  const draft={answers:{mode:'type',typed:{'0:response':{value:'reason'}},pads:{}}};
  assert.equal(reviewAnswer(draft,parts).missing.length,1);
  draft.answers.typed['0:choice']={value:'A'};
  assert.deepEqual(reviewAnswer(draft,parts),{started:true,missing:[]});
  assert.ok(questionParts('Select all prime numbers.\n(A) 2\n(B) 3\n(C) 4')[0].multiple);
  assert.equal(questionParts('Two assertions:\n(A) X\n(B) Y\nProve that these are equivalent.').length,1);
  assert.equal(questionParts('What can you deduce?\nA. Find x.\nB. Explain y.\nC. Prove z.').length,3);
  assert.equal(questionParts('(a) Which?\n(b) Show your work.').length,2);
});

test('keeps complete data tables read-only and locates individual response cells', () => {
  const data = '| x | y |\n|---|---|\n| 1 | 2 |';
  const blocks = inputBlocks(data+'\n\nFinish this:\n\n'+data+'\n| 2 | |\n| 3 | ___ |\n\nPredict:');
  assert.deepEqual(blocks.map(b=>b.kind),['text','table','text']);
  assert.equal(blocks[1].rows.flat().filter(blankCell).length,2);
  assert.match(blocks[0].source,/1 \| 2/);
  assert.match(blocks[2].source,/Predict/);
});

test('only visible blanks create fields', () => {
  assert.equal(countBlanks('Complete ___ and ____\n\n~~~\n___\n~~~'),2);
});

test('grading uses only the active mode, skips blank answers and leaves originals intact', () => {
  globalThis.document = {createElement:()=>({getContext:()=>({measureText:t=>({width:t.length*12})})})};
  const page = {v:1,height:1400,background:'blank',strokes:[{tool:'pen',points:[[4,20,.5]],size:3,color:'#000'}]};
  const answers = {mode:'sheet',typed:{'1:response':{label:'(b)',value:'test'},'0:response':{label:'(a)',value:' '}},pads:{0:{label:'(a)',doc:page}}};
  const draft = {...page, answers};
  assert.deepEqual(activeDoc(draft),page);
  assert.deepEqual(activeDoc(page),page);
  answers.mode='type';
  assert.deepEqual(activeDoc(draft).strokes.map(s=>s.text),['(b)','test']);
  answers.mode='draw';
  const drawing = activeDoc(draft);
  assert.deepEqual(drawing.strokes.map(s=>s.tool),['text','pen']);
  assert.ok(drawing.strokes[1].points[0][1]>20);
  assert.equal(page.strokes[0].points[0][1],20);
  assert.equal(activeDoc({...draft,answers:{...answers,pads:{}}}).strokes.length,0);
  delete globalThis.document;
});

test('mixed answers are ordered by part, with hidden fields and pads excluded', t => {
  globalThis.document = {createElement:()=>({getContext:()=>({measureText:text=>({width:text.length*12})})})};
  t.after(() => { delete globalThis.document; });
  const page = {v:1,height:1400,background:'blank',strokes:[{tool:'pen',points:[[4,20,.5]],size:3,color:'#000'}]};
  const answers = {
    mode:'type', partModes:{1:'draw',2:'type',3:'draw'},
    typed:{'2:response':{label:'(c)',value:'last'}, '1:response':{label:'(b)',value:'hidden'},
      '0:1:0:1':{label:'(a) table',value:'42'},'3:response':{label:'(d)',value:'hidden'}},
    pads:{1:{label:'(b)',doc:page},2:{label:'hidden drawing',doc:page}},
  };
  const strokes = () => activeDoc(structuredClone({...page,answers})).strokes.map(s=>s.text ?? s.tool);
  assert.deepEqual(strokes(),['(a) table','42','(b)','pen','(c)','last']);
  answers.mode = 'sheet';
  assert.deepEqual(strokes(),['pen']);
  answers.mode = 'draw';
  assert.deepEqual(strokes(),['(b)','pen','(c)','last']);
});
