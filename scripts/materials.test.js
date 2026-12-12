import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { createHash, randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { COURSE_TRASH } from '../server/store.js';

// Exercise the API only against a new, disposable course.
test('file identity survives edits and removal requires the exact confirmed set', async t => {
  const socket = createServer().listen(0,'127.0.0.1');
  await once(socket,'listening');
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  const child = spawn(process.execPath, ['server/index.js'], {env:{...process.env,PORT:String(port),SKIP_AI_PREFLIGHT:'1',SKIP_STARTUP_RECOVERY:'1'},windowsHide:true,stdio:'ignore'});
  t.after(async () => { if (child.exitCode === null) { child.kill(); await once(child,'exit'); } });
  const root = 'http://127.0.0.1:' + port + '/api/courses';
  const request = (url,method='GET',body) => fetch(url,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  for (let n=0;n<80;n++) {
    try { if ((await request(root)).ok) break; } catch { /* wait for startup */ }
    await delay(50);
  }
  const name = 'materials-test-' + randomUUID();
  const course = await (await request(root,'POST',{name})).json();
  assert.equal(course.name,name);
  const path = root + '/' + course.id;
  const docs = path + '/docs';
  try {
    const file = {name:'lesson',kind:'notes',pageCount:1,textOnly:true,hash:createHash('sha256').update('lesson').digest('hex')};
    const first = await (await request(docs,'POST',file)).json();
    assert.equal((await request(docs,'POST',file)).status,409);
    const url = docs + '/' + first.id;
    assert.ok((await request(url+'/pages/1','PUT',{text:'lesson'})).ok);
    assert.ok((await request(url+'/complete','POST',{})).ok);
    const edited = await (await request(url,'PATCH',{kind:'slides',year:2025})).json();
    assert.equal(edited.hash,file.hash);
    const duplicate = await request(docs,'POST',{...file,name:'renamed'});
    assert.equal(duplicate.status,409);
    assert.equal((await duplicate.json()).kind,'duplicate');
    const second = await (await request(docs,'POST',{...file,hash:createHash('sha256').update('changed').digest('hex')})).json();
    assert.ok(second.id && second.id !== first.id);
    assert.equal((await request(docs,'DELETE',{docIds:[first.id]})).status,409);
    assert.equal((await (await request(path)).json()).course.docs.length,2);
    assert.ok((await request(docs,'DELETE',{docIds:[first.id,second.id]})).ok);
    const after = (await (await request(path)).json()).course;
    assert.equal(after.name,name);
    assert.equal(after.docs.length,0);
    const recovery = await (await request(path+'/recovery')).json();
    const restore = path+'/restore/'+recovery.trash[0].id;
    assert.equal(recovery.trash[0].names.length,2);
    assert.ok((await request(restore,'POST',{})).ok);
    assert.equal((await request(restore,'POST',{})).status,409);
    const zip=Buffer.from(await (await request(path+'/backup')).arrayBuffer());
    assert.equal(zip.readUInt32LE(0),0x04034b50);
    assert.ok(zip.includes(Buffer.from(`${course.id}/docs/${first.id}/pages/001.txt`)));
    assert.ok((await request(docs,'DELETE',{docIds:[first.id,second.id]})).ok);
    assert.ok((await request(docs,'POST',file)).ok);
    const conflict=(await (await request(path+'/recovery')).json()).trash[0];
    assert.equal((await request(path+'/restore/'+conflict.id,'POST',{})).status,409);
  } finally {
    await request(path,'DELETE');
    // Deleting moves a course to Recently deleted. Remove the test course for good.
    rmSync(join(COURSE_TRASH,course.id),{recursive:true,force:true});
  }
});
