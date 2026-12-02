import {statSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {previewAsset} from './render.mjs';

// Only public, watermarked images enter this bounded cache; paid files never do.
export class PreviewCache {
  constructor({render=previewAsset,maxBytes=24*1024*1024,concurrency=2}={}){
    this.render=render;this.maxBytes=maxBytes;this.concurrency=concurrency;
    this.cache=new Map();this.inflight=new Map();this.queue=[];this.active=0;this.bytes=0;
  }
  get(file,variant='preview'){
    const stat=statSync(file),key=[file,stat.mtimeMs,stat.size,variant].join('|');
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
      Promise.resolve().then(()=>this.render(task.file,task.variant)).then(bytes=>{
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
