import {createHash,randomBytes} from 'node:crypto';
import {catalog} from './catalog.mjs';
import {FileStore,canonical,hash} from './file-store.mjs';
import {migrate,addColumn} from './migrations.mjs';
import sharp from 'sharp';
import {composition,rules} from './render.mjs';
import {readCursor,cursorPage} from './pagination.mjs';
const allowedRecipe=new Set(['art','upload','portrait','color','motif','wish','style','star','element','variation','seed','phrase']);
function sanitize(job){if(job.recipe)for(const key of Object.keys(job.recipe))if(!allowedRecipe.has(key))delete job.recipe[key];return job;}
const identity=(job,renderer)=>hash(JSON.stringify(canonical(job))+'\n'+(renderer.version?.(job)||'legacy-renderer'));

export class Works {
  constructor(db,renderer,{files=new FileStore()}={}){
    this.db=db;this.renderer=renderer;this.files=files;this.inflight=new Map();this.renders=new Map();this.preparing=0;this.previewTasks=new Map();this.previewTail=Promise.resolve();
    db.exec(`CREATE TABLE IF NOT EXISTS works(id TEXT PRIMARY KEY,owner TEXT NOT NULL,kind TEXT NOT NULL,art_id TEXT NOT NULL,title TEXT NOT NULL,manifest TEXT NOT NULL,status TEXT NOT NULL,original BLOB,preview BLOB,created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS download_tickets(token_hash TEXT PRIMARY KEY,owner TEXT NOT NULL,work_id TEXT NOT NULL,expires INTEGER NOT NULL);`);
    migrate(db,'works-files',3,()=>{
      for(const field of ['original_key','preview_key','recipe_hash','render_version'])addColumn(db,'works',field,'TEXT');
      addColumn(db,'works','composition_key','TEXT');
      db.exec('CREATE INDEX IF NOT EXISTS works_owner_recipe ON works(owner,recipe_hash); CREATE INDEX IF NOT EXISTS orders_owner_work ON orders(owner,work_id); CREATE INDEX IF NOT EXISTS orders_pending ON orders(status,created);');
      db.exec('CREATE INDEX IF NOT EXISTS works_owner_composition ON works(owner,composition_key); CREATE TABLE IF NOT EXISTS work_previews(work_id TEXT NOT NULL,size TEXT NOT NULL,source_key TEXT NOT NULL,file_key TEXT NOT NULL,PRIMARY KEY(work_id,size));');
    });
    // Export historical blobs before clearing them; migration is idempotent and preserves IDs.
    for(const row of db.prepare('SELECT id FROM works WHERE original IS NOT NULL OR preview IS NOT NULL').all()){
      const w=db.prepare('SELECT original,preview FROM works WHERE id=?').get(row.id);
      const a=w.original?files.put(w.original):null,b=w.preview?files.put(w.preview):null;
      db.prepare('UPDATE works SET original_key=COALESCE(?,original_key),preview_key=COALESCE(?,preview_key),original=NULL,preview=NULL WHERE id=?').run(a,b,row.id);
    }
    for(const row of db.prepare('SELECT id,manifest FROM works WHERE recipe_hash IS NULL').all()){
      const job=sanitize(JSON.parse(row.manifest));job.renderVersion=2;
      for(const asset of [job.recipe?.upload,...(job.recipe?.portrait||[])].filter(Boolean))if(asset.bitmap){
        if(!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(asset.bitmap))throw Error('INVALID_LEGACY_IMAGE');
        asset.assetKey=files.put(Buffer.from(asset.bitmap.split(',')[1],'base64'));delete asset.bitmap;
      }
      const manifest=JSON.stringify(canonical(job));
      db.prepare('UPDATE works SET manifest=?,recipe_hash=? WHERE id=?').run(manifest,identity(job,renderer),row.id);
    }
    for(const row of db.prepare('SELECT id,manifest FROM works WHERE composition_key IS NULL').all())db.prepare('UPDATE works SET composition_key=? WHERE id=?').run(hash(composition.key(JSON.parse(row.manifest),rules)),row.id);
    db.exec("UPDATE works SET status='FAILED' WHERE status='PENDING'");
    db.exec(`CREATE TABLE IF NOT EXISTS render_jobs(work_id TEXT PRIMARY KEY,state TEXT NOT NULL,attempts INTEGER NOT NULL,error TEXT,updated INTEGER NOT NULL);
      UPDATE render_jobs SET state='INTERRUPTED',error='SERVICE_RESTARTED' WHERE state='RUNNING';
      INSERT OR IGNORE INTO render_jobs SELECT id,'INTERRUPTED',0,'SERVICE_RESTARTED',created FROM works WHERE status='FAILED';`);
  }
  get(id,owner){
    const w=this.db.prepare('SELECT id,owner,kind,art_id,title,status,created,manifest FROM works WHERE id=? AND owner=?').get(id,owner);if(!w)throw Error('WORK_NOT_FOUND');
    const purchase=this.db.prepare("SELECT o.id,o.status,o.product_id,o.amount,r.status AS refund_status FROM purchased_works p JOIN orders o ON o.id=p.order_id LEFT JOIN refunds r ON r.order_id=o.id WHERE p.owner=? AND p.work_id=?").get(owner,id);
    const kind=purchase?.status==='PAID'?(purchase.product_id||w.kind):(composition.ordinary(JSON.parse(w.manifest),rules)?'wallpaper_download':w.kind);delete w.manifest;
    return {...w,kind,productId:kind,amount:purchase?.status==='PAID'?purchase.amount:catalog[kind].cents,orderId:purchase?.id||null,purchased:purchase?.status==='PAID',refundStatus:purchase?.refund_status||null,downloadAllowed:purchase?.status==='PAID'&&(!purchase.refund_status||purchase.refund_status==='FAILED')};
  }
  list(owner){return this.db.prepare(`SELECT w.id,w.kind,w.title,w.status,w.created,p.order_id FROM works w JOIN purchased_works p ON p.work_id=w.id AND p.owner=w.owner WHERE w.owner=? ORDER BY w.created DESC LIMIT 100`).all(owner);}
  page(owner,cursor){const [time,id]=readCursor(cursor);return cursorPage(this.db.prepare(`SELECT w.id,w.kind,w.title,w.status,w.created,p.order_id,r.status AS refund_status FROM works w JOIN purchased_works p ON p.work_id=w.id AND p.owner=w.owner JOIN orders o ON o.id=p.order_id LEFT JOIN refunds r ON r.order_id=o.id WHERE w.owner=? AND o.status='PAID' AND (w.created<? OR (w.created=? AND w.id<?)) ORDER BY w.created DESC,w.id DESC LIMIT 21`).all(owner,time,time,id));}
  async save(owner,input){
    if(this.preparing>=4)throw Error('RENDERER_BUSY');this.preparing++;
    try{return await this.prepareSave(owner,input);}finally{this.preparing--;}
  }
  async prepareSave(owner,input){
    if(!catalog[input.kind]||typeof input.artId!=='string'||input.artId.length>80)throw Error('INVALID_WORK');
    const raw={kind:input.kind,artId:input.artId,...(input.kind==='personalized_download'?{recipe:input.recipe,withText:input.withText===true}:{}),renderVersion:2};
    if(JSON.stringify(raw).length>30e6)throw Error('BODY_TOO_LARGE');
    if(this.inflight.size>=4)throw Error('RENDERER_BUSY');
    let job=sanitize(canonical(JSON.parse(JSON.stringify(raw))));
    if(job.recipe){
      if(!Array.isArray(job.recipe.portrait)||job.recipe.portrait.length>6)throw Error('INVALID_RECIPE');
      const entries=[job.recipe.upload,...job.recipe.portrait].filter(Boolean);
      for(const asset of entries){
        if(typeof asset!=='object'||Array.isArray(asset))throw Error('INVALID_RECIPE');
        // Asset hashes are internal: knowing a file hash never grants access to an upload.
        delete asset.assetKey;
        if(asset.bitmap){
        if(!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(asset.bitmap)||asset.bitmap.length>16e6)throw Error('INVALID_IMAGE');
        const bytes=Buffer.from(asset.bitmap.split(',')[1],'base64');
        await sharp(bytes,{limitInputPixels:20e6}).stats();
        asset.assetKey=this.files.put(bytes);delete asset.bitmap;
        }
      }
    }
    if(job.kind==='personalized_download'&&composition.ordinary(job,rules))job={kind:'wallpaper_download',artId:job.artId,renderVersion:2};
    const manifest=JSON.stringify(canonical(job));
    if(manifest.length>65536)throw Error('INVALID_RECIPE');
    // Login may transfer an existing guest work; preserve that immutable version ID.
    const digest=identity(job,this.renderer);
    const compositionKey=hash(composition.key(job,rules));
    const same=this.db.prepare(`SELECT w.id FROM works w WHERE w.owner=? AND w.composition_key=? ORDER BY EXISTS(SELECT 1 FROM purchased_works p JOIN orders o ON o.id=p.order_id WHERE p.work_id=w.id AND o.status='PAID') DESC,w.created DESC LIMIT 1`).get(owner,compositionKey);
    const id=same?.id||createHash('sha256').update(owner+'\n'+compositionKey).digest('hex');
    const existing=this.db.prepare('SELECT status FROM works WHERE id=?').get(id);
    if(existing&&(existing.status==='READY'||this.get(id,owner).purchased))return this.get(id,owner);
    if(!existing&&this.db.prepare('SELECT COUNT(*) AS n FROM works w WHERE owner=? AND NOT EXISTS(SELECT 1 FROM orders o WHERE o.work_id=w.id)').get(owner).n>=50)throw Error('RATE_LIMITED');
    if(this.inflight.has(id))return this.inflight.get(id);
    if([...this.inflight.keys()].length>=4)throw Error('RENDERER_BUSY');
    const task=(async()=>{
      this.db.prepare("INSERT OR IGNORE INTO works(id,owner,kind,art_id,title,manifest,status,created) VALUES(?,?,?,?,?,?,'PENDING',?)").run(id,owner,job.kind,job.artId,String(input.title||'我的壁纸').slice(0,100),manifest,Date.now());
      this.db.prepare("UPDATE works SET status='PENDING',recipe_hash=?,composition_key=? WHERE id=?").run(digest,compositionKey,id);
      const storedManifest=this.db.prepare('SELECT manifest FROM works WHERE id=?').get(id).manifest;
      try{await this.renderStored(id,storedManifest);
        return this.get(id,owner);
      }catch(error){this.db.prepare("UPDATE works SET status='FAILED' WHERE id=?").run(id);throw error;}
    })();this.inflight.set(id,task);
    try{return await task;}finally{this.inflight.delete(id);}
  }
  async renderStored(id,manifest){
    if(this.renders.has(id))return this.renders.get(id);
    const task=this.performStored(id,manifest);this.renders.set(id,task);
    try{return await task;}finally{this.renders.delete(id);}
  }
  async performStored(id,manifest){
    this.db.prepare("INSERT INTO render_jobs VALUES(?,'RUNNING',1,NULL,?) ON CONFLICT(work_id) DO UPDATE SET state='RUNNING',attempts=attempts+1,error=NULL,updated=excluded.updated").run(id,Date.now());
    try{
    const job=JSON.parse(manifest);
    for(const asset of [job.recipe?.upload,...(job.recipe?.portrait||[])].filter(Boolean))if(asset.assetKey)asset.bitmap='data:image/png;base64,'+this.files.get(asset.assetKey).toString('base64');
    const version=this.renderer.version?.(job)||'legacy-renderer';
    const prior=this.db.prepare('SELECT original_key,render_version FROM works WHERE id=?').get(id);
    if(prior.render_version&&prior.render_version!==version)throw Error('RENDER_VERSION_UNAVAILABLE');
    const shared=this.db.prepare("SELECT original_key,preview_key FROM works WHERE recipe_hash=(SELECT recipe_hash FROM works WHERE id=?) AND render_version=? AND status='READY' LIMIT 1").get(id,version);
    const output=shared&&this.files.has(shared.original_key)&&this.files.has(shared.preview_key)?{final:this.files.get(shared.original_key),preview:this.files.get(shared.preview_key)}:await this.renderer.render(job);
    const original=this.files.put(output.final),preview=this.files.put(output.preview);
    if(prior.original_key&&prior.original_key!==original)throw Error('RENDER_VERSION_UNAVAILABLE');
    this.db.prepare("UPDATE works SET original_key=?,preview_key=?,render_version=?,status='READY' WHERE id=?").run(original,preview,version,id);
    this.db.prepare("UPDATE render_jobs SET state='SUCCEEDED',updated=? WHERE work_id=?").run(Date.now(),id);
    }catch(e){this.db.prepare("UPDATE render_jobs SET state='FAILED',error=?,updated=? WHERE work_id=?").run(String(e.message).slice(0,100),Date.now(),id);this.db.prepare("UPDATE works SET status='FAILED' WHERE id=?").run(id);throw e;}
  }
  async recover(){
    if(this.recovering)return;this.recovering=true;
    try{for(const w of this.db.prepare("SELECT w.id,w.manifest FROM works w JOIN render_jobs j ON j.work_id=w.id WHERE j.state IN ('INTERRUPTED','FAILED') AND j.attempts<3 AND j.updated<? AND w.created>? ORDER BY w.created LIMIT 2").all(Date.now()-60000,Date.now()-7*86400000)){
      try{await this.renderStored(w.id,w.manifest);}catch{/* Job retains its error for support and bounded retry. */}
    }}finally{this.recovering=false;}
  }
  cleanup(now=Date.now()){
    const stale=this.db.prepare("SELECT id FROM works w WHERE created<? AND NOT EXISTS(SELECT 1 FROM orders o WHERE o.work_id=w.id)").all(now-7*86400000);
    for(const w of stale)if(!this.inflight.has(w.id)&&!this.renders.has(w.id)){
      this.db.prepare('DELETE FROM work_previews WHERE work_id=?').run(w.id);
      this.db.prepare('DELETE FROM render_jobs WHERE work_id=?').run(w.id);this.db.prepare('DELETE FROM works WHERE id=?').run(w.id);
    }
    const refs=new Set();for(const w of this.db.prepare('SELECT original_key,preview_key,manifest FROM works').all()){
      if(w.original_key)refs.add(w.original_key);if(w.preview_key)refs.add(w.preview_key);
      const job=JSON.parse(w.manifest);for(const a of [job.recipe?.upload,...(job.recipe?.portrait||[])].filter(Boolean))if(a.assetKey)refs.add(a.assetKey);
    }
    for(const p of this.db.prepare('SELECT file_key FROM work_previews').all())refs.add(p.file_key);
    this.files.sweep(refs,now-86400000);
    this.db.prepare('DELETE FROM download_tickets WHERE expires<?').run(now);
  }
  async preview(id,owner,size){
    this.get(id,owner);const row=this.db.prepare('SELECT preview_key FROM works WHERE id=?').get(id);if(!row?.preview_key||!this.files.has(row.preview_key))return null;
    if(!size)return this.files.get(row.preview_key);
    if(!['thumb','preview'].includes(size))throw Error('INVALID_PREVIEW_SIZE');
    const cached=this.db.prepare('SELECT file_key FROM work_previews WHERE work_id=? AND size=? AND source_key=?').get(id,size,row.preview_key);
    if(cached&&this.files.has(cached.file_key))return this.files.get(cached.file_key);
    const key=id+':'+size+':'+row.preview_key;if(this.previewTasks.has(key))return this.previewTasks.get(key);if(this.previewTasks.size>=32)throw Error('RENDERER_BUSY');
    const task=this.previewTail.then(async()=>{const small=size==='thumb';const bytes=await sharp(this.files.get(row.preview_key)).resize({width:small?240:540,height:small?534:1200,fit:'inside',withoutEnlargement:true}).webp({quality:small?65:78}).toBuffer();const file=this.files.put(bytes);this.db.prepare('INSERT INTO work_previews VALUES(?,?,?,?) ON CONFLICT(work_id,size) DO UPDATE SET source_key=excluded.source_key,file_key=excluded.file_key').run(id,size,row.preview_key,file);return bytes;});
    this.previewTail=task.catch(()=>{});this.previewTasks.set(key,task);try{return await task;}finally{this.previewTasks.delete(key);}
  }
  permitted(id,owner){
    const w=this.get(id,owner);
    if(w.refundStatus==='PENDING')throw Error('REFUND_PENDING');
    const grant=this.db.prepare(`SELECT p.order_id FROM purchased_works p JOIN orders o ON o.id=p.order_id LEFT JOIN refunds r ON r.order_id=o.id WHERE p.owner=? AND p.work_id=? AND o.status='PAID' AND (r.id IS NULL OR r.status='FAILED')`).get(owner,id);
    if(!grant)throw Error('PAYMENT_REQUIRED');return w;
  }
  async ticket(id,owner){
    this.permitted(id,owner);
    const stored=this.db.prepare('SELECT original_key,status,manifest FROM works WHERE id=? AND owner=?').get(id,owner);
    if(!this.files.has(stored.original_key)||stored.status!=='READY'){
      try{await this.renderStored(id,stored.manifest);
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
    const row=this.db.prepare("SELECT original_key FROM works WHERE id=? AND status='READY'").get(t.work_id);
    if(!this.files.has(row?.original_key))throw Error('DOWNLOAD_NOT_READY');
    this.db.prepare('UPDATE purchased_works SET delivered=? WHERE owner=? AND work_id=?').run(Date.now(),owner,t.work_id);return this.files.get(row.original_key);
  }
}
