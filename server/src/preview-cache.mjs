import {statSync,readFileSync,mkdirSync,writeFileSync,renameSync,existsSync,readdirSync,unlinkSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {previewAsset} from './render.mjs';

// Only public, watermarked images enter this bounded cache; paid files never do.
export class PreviewCache {
  constructor({render=previewAsset,maxBytes=24*1024*1024,concurrency=2,directory,maxDiskBytes=256*1024*1024}={}){
    this.render=render;this.maxBytes=maxBytes;this.concurrency=concurrency;
    this.cache=new Map();this.inflight=new Map();this.queue=[];this.active=0;this.bytes=0;
    this.directory=directory;this.maxDiskBytes=maxDiskBytes;this.fingerprints=new Map();if(directory)mkdirSync(directory,{recursive:true,mode:0o700});
  }
  get(file,variant='preview'){
    const stat=statSync(file),stamp=[stat.mtimeMs,stat.ctimeMs,stat.size].join('|');
    let fingerprint=this.fingerprints.get(file);if(fingerprint?.stamp!==stamp){fingerprint={stamp,hash:createHash('sha256').update(readFileSync(file)).digest('hex')};if(this.fingerprints.size>=1000)this.fingerprints.clear();this.fingerprints.set(file,fingerprint);}
    const key=createHash('sha256').update([fingerprint.hash,variant,this.render.toString(),'preview-v3'].join('|')).digest('hex');
    const cached=this.cache.get(key);
    if(cached){this.cache.delete(key);this.cache.set(key,cached);return Promise.resolve(cached);}
    if(this.inflight.has(key))return this.inflight.get(key);
    if(this.queue.length>=100)return Promise.reject(Error('RENDERER_BUSY'));
    const promise=new Promise((resolve,reject)=>{this.queue.push({file,variant,key,resolve,reject});});
    this.inflight.set(key,promise);this.drain();return promise;
  }
  drain(){
    while(this.active<this.concurrency&&this.queue.length){
      const task=this.queue.shift();this.active++;
      Promise.resolve().then(async()=>{
        const path=this.directory&&join(this.directory,task.key+'.webp');
        if(path&&existsSync(path))return readFileSync(path);
        const bytes=await this.render(task.file,task.variant);
        if(path&&bytes.length<=this.maxDiskBytes){
          const entries=readdirSync(this.directory).filter(n=>/^[a-f0-9]{64}\.webp$/.test(n)).map(n=>({path:join(this.directory,n),...statSync(join(this.directory,n))})).sort((a,b)=>a.mtimeMs-b.mtimeMs);
          let total=entries.reduce((n,f)=>n+f.size,0);for(const f of entries){if(total+bytes.length<=this.maxDiskBytes)break;unlinkSync(f.path);total-=f.size;}
          const temp=path+'.tmp';writeFileSync(temp,bytes,{mode:0o600});renameSync(temp,path);
        }return bytes;
      }).then(bytes=>{
        const entry={bytes,etag:'"'+createHash('sha256').update(bytes).digest('hex')+'"'};
        if(bytes.length<=this.maxBytes){
          while(this.bytes+bytes.length>this.maxBytes&&this.cache.size){const key=this.cache.keys().next().value;this.bytes-=this.cache.get(key).bytes.length;this.cache.delete(key);}
          this.cache.set(task.key,entry);this.bytes+=bytes.length;
        }
        task.resolve(entry);
      },task.reject).finally(()=>{this.inflight.delete(task.key);this.active--;this.drain();});
    }
  }
}
