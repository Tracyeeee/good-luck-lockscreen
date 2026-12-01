import {createHash,randomBytes} from 'node:crypto';
import {catalog} from './catalog.mjs';

export class Works {
  constructor(db,renderer){
    this.db=db;this.renderer=renderer;this.inflight=new Map();
    db.exec(`CREATE TABLE IF NOT EXISTS works(id TEXT PRIMARY KEY,owner TEXT NOT NULL,kind TEXT NOT NULL,art_id TEXT NOT NULL,title TEXT NOT NULL,manifest TEXT NOT NULL,status TEXT NOT NULL,original BLOB,preview BLOB,created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS download_tickets(token_hash TEXT PRIMARY KEY,owner TEXT NOT NULL,work_id TEXT NOT NULL,expires INTEGER NOT NULL);`);
  }
  get(id,owner){const w=this.db.prepare('SELECT id,owner,kind,art_id,title,status,created FROM works WHERE id=? AND owner=?').get(id,owner);if(!w)throw Error('WORK_NOT_FOUND');return w;}
  list(owner){return this.db.prepare(`SELECT w.id,w.kind,w.title,w.status,w.created,p.order_id FROM works w JOIN purchased_works p ON p.work_id=w.id AND p.owner=w.owner WHERE w.owner=? ORDER BY w.created DESC LIMIT 100`).all(owner);}
  async save(owner,input){
    if(!catalog[input.kind]||typeof input.artId!=='string'||input.artId.length>80)throw Error('INVALID_WORK');
    const job={kind:input.kind,artId:input.artId,...(input.kind==='personalized_download'?{recipe:input.recipe,withText:input.withText===true}:{}),renderVersion:1};
    const manifest=JSON.stringify(job);
    if(manifest.length>30e6)throw Error('BODY_TOO_LARGE');
    // Login may transfer an existing guest work; preserve that immutable version ID.
    const same=this.db.prepare('SELECT id FROM works WHERE owner=? AND manifest=? LIMIT 1').get(owner,manifest);
    const id=same?.id||createHash('sha256').update(owner+'\n'+manifest).digest('hex');
    const existing=this.db.prepare('SELECT status FROM works WHERE id=?').get(id);
    if(existing?.status==='READY')return this.get(id,owner);
    if(this.inflight.has(id))return this.inflight.get(id);
    if([...this.inflight.keys()].length>=4)throw Error('RENDERER_BUSY');
    const task=(async()=>{
      this.db.prepare("INSERT OR IGNORE INTO works(id,owner,kind,art_id,title,manifest,status,created) VALUES(?,?,?,?,?,?,'PENDING',?)").run(id,owner,job.kind,job.artId,String(input.title||'我的壁纸').slice(0,100),manifest,Date.now());
      try{const output=await this.renderer.render(JSON.parse(manifest));
        this.db.prepare("UPDATE works SET original=?,preview=?,status='READY' WHERE id=?").run(output.final,output.preview,id);
        return this.get(id,owner);
      }catch(error){this.db.prepare("UPDATE works SET status='FAILED' WHERE id=?").run(id);throw error;}
    })();this.inflight.set(id,task);
    try{return await task;}finally{this.inflight.delete(id);}
  }
  preview(id,owner){this.get(id,owner);return this.db.prepare("SELECT preview FROM works WHERE id=? AND status='READY'").get(id)?.preview;}
  permitted(id,owner){
    const w=this.get(id,owner);
    const grant=this.db.prepare(`SELECT p.order_id FROM purchased_works p JOIN orders o ON o.id=p.order_id LEFT JOIN refunds r ON r.order_id=o.id WHERE p.owner=? AND p.work_id=? AND o.status='PAID' AND r.id IS NULL`).get(owner,id);
    if(!grant)throw Error('PAYMENT_REQUIRED');return w;
  }
  async ticket(id,owner){
    this.permitted(id,owner);
    const stored=this.db.prepare('SELECT original,status,manifest FROM works WHERE id=? AND owner=?').get(id,owner);
    if(!stored.original||stored.status!=='READY'){
      try{const output=await this.renderer.render(JSON.parse(stored.manifest));
        this.db.prepare("UPDATE works SET original=?,preview=?,status='READY' WHERE id=?").run(output.final,output.preview,id);
      }catch{throw Error('DOWNLOAD_NOT_READY');}
    }
    this.permitted(id,owner);const token=randomBytes(32).toString('hex');
    this.db.prepare('DELETE FROM download_tickets WHERE expires<?').run(Date.now());
    this.db.prepare('INSERT INTO download_tickets VALUES(?,?,?,?)').run(createHash('sha256').update(token).digest('hex'),owner,id,Date.now()+120000);return token;
  }
  download(token,owner){
    if(typeof token!=='string'||! /^[a-f0-9]{64}$/.test(token))throw Error('DOWNLOAD_EXPIRED');
    const t=this.db.prepare('SELECT * FROM download_tickets WHERE token_hash=? AND owner=? AND expires>?').get(createHash('sha256').update(token).digest('hex'),owner,Date.now());
    if(!t)throw Error('DOWNLOAD_EXPIRED');this.permitted(t.work_id,owner);
    const row=this.db.prepare("SELECT original FROM works WHERE id=? AND status='READY'").get(t.work_id);
    if(!row?.original)throw Error('DOWNLOAD_NOT_READY');
    this.db.prepare('UPDATE purchased_works SET delivered=? WHERE owner=? AND work_id=?').run(Date.now(),owner,t.work_id);return row.original;
  }
}
