import fs from 'node:fs';
import path from 'node:path';
import yazl from 'yazl';
import { coursePath, courseDir, getTopics, newId, readJson, safeId, saveCourse, writeJson } from './store.js';

const retention = 30 * 86400000;
const conflict = message => Object.assign(new Error(message), { status:409 });
const trashFile = id => coursePath(id,'trash.json');
const entries = id => readJson(trashFile(id),[]);
const location = (id, batch) => {
  if (!/^r[a-f0-9]{10}$/.test(batch)) throw conflict('Invalid file group');
  return coursePath(id,'trash',batch);
};

function prune(id) {
  const all = entries(id);
  const live = all.filter(group => group.removed + retention > Date.now());
  if (live.length === all.length) return live;
  for (const group of all) if (!live.includes(group)) fs.rmSync(location(id,group.id),{recursive:true,force:true});
  writeJson(trashFile(id),live);
  return live;
}

function transfer(course,group,restore,commit) {
  const root = location(course.id,group.id);
  const moved = [];
  try {
    for (const doc of group.docs) {
      if (!safeId(doc.id)) throw conflict('Invalid file identifier');
      for (const relative of [['docs',doc.id],['analysis',`doc-${doc.id}.json`]]) {
        const live = coursePath(course.id,...relative);
        const archived = path.join(root,...relative);
        const [src,dest] = restore ? [archived,live] : [live,archived];
        if (!fs.existsSync(src)) {
          if (restore && doc.status === 'ready' && relative[0] === 'docs') throw conflict('Source files unavailable.');
          continue;
        }
        if (fs.existsSync(dest)) throw conflict('Destination already exists.');
        fs.mkdirSync(path.dirname(dest),{recursive:true});
        fs.renameSync(src,dest);
        moved.push([src,dest]);
      }
    }
    commit();
  } catch (error) {
    for (const [src,dest] of moved.reverse()) fs.renameSync(dest,src);
    throw error;
  }
}

import { getItem } from './pipeline/items.js';
import { preserveLegacySets } from './pipeline/sessionItems.js';

export function trashMaterials(c,docs) {
  preserveLegacySets(c.id,getItem);
  const all = prune(c.id);
  const ids = new Set(docs.map(d=>d.id));
  const group = { id:newId('r'),removed:Date.now(),docs,order:c.docs.map(d=>d.id),analysis:c.analysis,
    links:c.docs.filter(d=>ids.has(d.paperOf)).map(d=>[d.id,d.paperOf]) };
  transfer(c,group,false,()=>{
    c.docs = c.docs.filter(d=>!ids.has(d.id));
    for (const d of c.docs) if (ids.has(d.paperOf)) d.paperOf=null;
    if (!c.docs.length) c.analysis={status:'none'};
    writeJson(trashFile(c.id),[group,...all]);
    try {saveCourse(c);} catch (e) {writeJson(trashFile(c.id),all);throw e;}
  });
  return c;
}

export function restoreMaterials(c,batch) {
  const all=prune(c.id);
  const group=all.find(g=>g.id===batch);
  if (!group) throw conflict('This group has expired or was already restored.');
  if (group.docs.some(d=>c.docs.some(active=>active.id===d.id || (d.hash && d.hash===active.hash)))) throw conflict('A matching file is already uploaded. Remove the duplicate before restoring.');
  transfer(c,group,true,()=>{
    c.docs.push(...group.docs);
    const order=new Map(group.order.map((id,i)=>[id,i]));
    c.docs.sort((a,b)=>(order.get(a.id)??Infinity)-(order.get(b.id)??Infinity));
    for (const [id,target] of group.links) {
      const doc=c.docs.find(d=>d.id===id);
      if (doc && !doc.paperOf) doc.paperOf=target;
    }
    if (c.analysis.status==='none' && c.docs.length===group.order.length && c.docs.every(d=>order.has(d.id))) c.analysis=group.analysis;
    writeJson(trashFile(c.id),all.filter(g=>g!==group));
    try {saveCourse(c);} catch (e) {writeJson(trashFile(c.id),all);throw e;}
  });
  return c;
}

export function backup(id) {
  const zip = new yazl.ZipFile();
  function add(dir, prefix) {
    for (const entry of fs.readdirSync(dir,{withFileTypes:true})) {
      if (entry.isSymbolicLink() || entry.name.endsWith('.tmp') || (!prefix && entry.name==='work')) continue;
      const full = path.join(dir,entry.name);
      const name = prefix + entry.name;
      if (entry.isDirectory()) add(full,`${name}/`);
      else if (entry.isFile()) zip.addFile(full,`${id}/${name}`,{compress:!name.endsWith('.png')});
    }
  }
  add(courseDir(id),'');
  return zip;
}

export function recoveryRoutes(app,{wrap,course,editableMaterials}) {
  const root='/api/courses/:id';
  app.get(`${root}/recovery`,wrap(async (req,res)=>{
    const c=course(req);
    const cached=c.docs.filter(d=>{
      const entry=readJson(coursePath(c.id,'analysis',`doc-${d.id}.json`),null);
      return d.status==='ready' && entry?.data && entry.hash===d.hash && entry.revision===d.analysisRevision;
    });
    const chapters=getTopics(c.id)?.chapters || [];
    res.json({trash:prune(c.id).map(g=>({id:g.id,names:g.docs.map(d=>d.name),expires:g.removed+retention})),
      cached:cached.map(d=>d.id),impact:Object.fromEntries(c.docs.map(d=>[d.id,chapters.filter(ch=>ch.subtopics.some(t=>t.sources?.some(s=>s.docId===d.id))).map(ch=>ch.title)]))});
  }));
  app.post(`${root}/restore/:batch`,wrap(async (req,res)=>res.json(restoreMaterials(editableMaterials(req),req.params.batch))));
  app.get(`${root}/backup`,wrap(async (req,res)=>{
    const c=course(req);
    const zip=backup(c.id);
    res.attachment(`${c.id}-backup.zip`);
    zip.on('error',e=>res.destroy(e));
    zip.outputStream.pipe(res);
    zip.end();
  }));
}
