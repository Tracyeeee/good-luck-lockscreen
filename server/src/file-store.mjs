import {createHash,randomBytes} from 'node:crypto';
import {mkdirSync,writeFileSync,renameSync,readFileSync,existsSync,mkdtempSync,readdirSync,statSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
export const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
export function canonical(value){
  if(Array.isArray(value))return value.map(canonical);
  if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().filter(k=>value[k]!==undefined).map(k=>[k,canonical(value[k])]));
  if(typeof value==='number'&&!Number.isFinite(value))throw Error('INVALID_RECIPE');
  return value;
}
export class FileStore {
  constructor(directory=mkdtempSync(join(tmpdir(),'wishly-files-')),{maxBytes=2*1024**3}={}){this.directory=directory;this.maxBytes=maxBytes;mkdirSync(directory,{recursive:true,mode:0o700});this.bytes=this.entries().reduce((n,f)=>n+f.size,0);}
  path(key){if(typeof key!=='string'||! /^[a-f0-9]{64}$/.test(key))throw Error('INVALID_FILE');return join(this.directory,key);}
  put(bytes){const key=hash(bytes),path=this.path(key);if(!existsSync(path)){if(this.bytes+bytes.length>this.maxBytes)throw Error('STORAGE_BUSY');const temp=path+'.'+randomBytes(8).toString('hex')+'.tmp';try{writeFileSync(temp,bytes,{mode:0o600,flag:'wx'});renameSync(temp,path);this.bytes+=bytes.length;}finally{if(existsSync(temp))unlinkSync(temp);}}return key;}
  get(key){return readFileSync(this.path(key));}
  has(key){return !!key&&existsSync(this.path(key));}
  entries(){return readdirSync(this.directory).filter(n=>/^[a-f0-9]{64}(\.[a-f0-9]+\.tmp)?$/.test(n)).map(key=>({key,...statSync(join(this.directory,key))}));}
  sweep(referenced,before){for(const f of this.entries())if(f.mtimeMs<before&&!referenced.has(f.key)){unlinkSync(join(this.directory,f.key));this.bytes-=f.size;}}
}
