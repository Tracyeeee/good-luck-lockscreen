import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,unlinkSync,utimesSync,existsSync,mkdirSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import sharp from 'sharp';
import {Payments} from '../src/payments.mjs';
import {Works} from '../src/works.mjs';
import {FileStore} from '../src/file-store.mjs';
import {backupData} from '../src/backup.mjs';
import {RenderClient} from '../src/render-client.mjs';
import {GuestRecovery} from '../src/guest-recovery.mjs';

const fake={version:()=> 'v1',render:async()=>({final:Buffer.from('original'),preview:Buffer.from('watermarked')})};
const input={kind:'wallpaper_download',artId:'career-letter'};
const paid=(p,w)=>{const o=p.createWorkOrder(w.owner,w);p.apply({out_trade_no:o.id,seller_id:'seller',total_amount:'0.10',trade_no:'12345',trade_status:'TRADE_SUCCESS'});return o;};

test('historical blobs and embedded uploads migrate idempotently without changing paid IDs',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'wishly-migrate-')),files=new FileStore(join(dir,'files'));
  const p=new Payments({gateway:{},sellerId:'seller'});
  try{
    p.db.exec('CREATE TABLE works(id TEXT PRIMARY KEY,owner TEXT,kind TEXT,art_id TEXT,title TEXT,manifest TEXT,status TEXT,original BLOB,preview BLOB,created INTEGER)');
    const bytes=await sharp({create:{width:10,height:20,channels:4,background:'#aabbcc'}}).png().toBuffer();
    const recipe={art:{id:'upload'},upload:{bitmap:'data:image/png;base64,'+bytes.toString('base64'),crop:.5},portrait:[]};
    p.db.prepare('INSERT INTO works VALUES(?,?,?,?,?,?,?,?,?,?)').run('a'.repeat(64),'owner','personalized_download','upload','历史作品',JSON.stringify({kind:'personalized_download',artId:'upload',recipe,withText:false,renderVersion:1}),'READY',Buffer.from('legacy-final'),Buffer.from('legacy-preview'),Date.now());
    const w=new Works(p.db,fake,{files});
    const row=p.db.prepare('SELECT * FROM works').get();assert.equal(row.original,null);assert.equal(row.preview,null);assert.ok(!row.manifest.includes('base64'));
    assert.equal(files.get(row.original_key).toString(),'legacy-final');
    const saved=await w.save('owner',{kind:'personalized_download',artId:'upload',recipe,withText:false});assert.equal(saved.id,row.id);
    new Works(p.db,fake,{files});assert.equal(p.db.prepare('SELECT COUNT(*) AS n FROM works').get().n,1);
  }finally{p.close();rmSync(dir,{recursive:true,force:true});}
});

test('runtime upgrades preserve the purchased version and private ownership',async()=>{
  const p=new Payments({gateway:{},sellerId:'seller'});let calls=0,version='v1';
  const renderer={version:()=>version,render:async()=>{calls++;return fake.render();}};
  const w=new Works(p.db,renderer);
  try{
    const a=await w.save('alice',input),b=await w.save('bob',{artId:input.artId,kind:input.kind});
    assert.notEqual(a.id,b.id);assert.equal(calls,1);assert.throws(()=>w.get(a.id,'bob'),/WORK_NOT_FOUND/);
    const o=paid(p,a);version='v2';const c=await w.save('alice',input);assert.equal(a.id,c.id);assert.equal(calls,1);assert.equal(c.purchased,true);assert.equal(c.orderId,o.id);
    const old=p.db.prepare('SELECT original_key FROM works WHERE id=?').get(a.id);unlinkSync(w.files.path(old.original_key));
    await assert.rejects(()=>w.ticket(a.id,'alice'),/DOWNLOAD_NOT_READY/);assert.equal(p.order(o.id,'alice').status,'PAID');
  }finally{p.close();}
});

test('cleanup removes abandoned drafts and orphans but keeps every ordered work',async()=>{
  const p=new Payments({gateway:{},sellerId:'seller'}),w=new Works(p.db,fake);
  try{
    const keep=await w.save('buyer',input);paid(p,keep);const draft=await w.save('draft',input);
    p.db.exec('UPDATE works SET created=0');
    const orphan=w.files.put(Buffer.from('orphan'));utimesSync(w.files.path(orphan),new Date(0),new Date(0));
    w.cleanup();assert.ok(w.get(keep.id,'buyer'));assert.throws(()=>w.get(draft.id,'draft'));
    assert.equal(w.files.has(orphan),false);const ticket=await w.ticket(keep.id,'buyer');assert.equal(w.download(ticket,'buyer').toString(),'original');
  }finally{p.close();}
});

test('verified snapshot restores paid downloads and guest recovery without regenerating images',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'wishly-backup-')),source=join(dir,'live'),dest=join(dir,'backup');mkdirSync(source);
  let p=new Payments({file:join(source,'sandbox.sqlite'),gateway:{},sellerId:'seller'});
  try{
    let w=new Works(p.db,fake,{files:new FileStore(join(source,'files'))});const session=p.session(),a=await w.save(session.owner,input),o=paid(p,a);
    const recovery=new GuestRecovery(p.db),code=recovery.issue(session.owner);assert.notEqual(p.session(recovery.restore(code)).owner,undefined);
    mkdirSync(join(source,'assets'));writeFileSync(join(source,'assets','sample.jpg'),'asset');
    const result=await backupData(source,dest);assert.equal(result.files,2);assert.ok(existsSync(join(dest,'COMPLETE.json')));assert.ok(!existsSync(join(source,'backup.lock')));
    assert.equal(readFileSync(join(dest,'assets','sample.jpg'),'utf8'),'asset');assert.equal(JSON.parse(readFileSync(join(dest,'COMPLETE.json'),'utf8')).assets.length,1);
    p.close();p=new Payments({file:join(dest,'sandbox.sqlite'),gateway:{},sellerId:'seller'});
    w=new Works(p.db,{...fake,render:()=>{throw Error('must not render');}},{files:new FileStore(join(dest,'files'))});
    const restored=p.session(new GuestRecovery(p.db).restore(code));assert.equal(restored.owner,session.owner);assert.equal(p.list(restored.owner)[0].id,o.id);
    const ticket=await w.ticket(a.id,restored.owner);assert.equal(w.download(ticket,restored.owner).toString(),'original');
    assert.equal(readFileSync(join(dest,'files',p.db.prepare('SELECT original_key FROM works').get().original_key)).toString(),'original');
  }finally{p.close();rmSync(dir,{recursive:true,force:true});}
});

test('interrupted jobs resume with a bounded automatic retry count',async()=>{
  const p=new Payments({gateway:{}});let fail=true;
  const renderer={...fake,render:async()=>{if(fail)throw Error('RENDER_TIMEOUT');return fake.render();}};
  try{
    const w=new Works(p.db,renderer);await assert.rejects(()=>w.save('owner',input));
    p.db.exec("UPDATE render_jobs SET state='RUNNING',updated=0");fail=false;
    const restarted=new Works(p.db,renderer,{files:w.files});await restarted.recover();
    assert.equal(p.db.prepare('SELECT status FROM works').get().status,'READY');assert.equal(p.db.prepare('SELECT attempts FROM render_jobs').get().attempts,2);
  }finally{p.close();}
});

test('timed out child cannot block the next render job',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'wishly-worker-')),path=join(dir,'worker.mjs');
  writeFileSync(path,"process.once('message',m=>{if(m.hang)setInterval(()=>{},1000);else process.send({final:'b2s=',preview:'cHJldmlldw=='},()=>process.disconnect());});");
  const client=new RenderClient({timeout:1500,worker:path});
  try{const first=client.render({hang:true}),second=client.render({hang:false});await assert.rejects(()=>first,/RENDER_TIMEOUT/);assert.equal((await second).final.toString(),'ok');}
  finally{await client.close();rmSync(dir,{recursive:true,force:true});}
});
