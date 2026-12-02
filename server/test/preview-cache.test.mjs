import test from 'node:test';
import assert from 'node:assert/strict';
import {PreviewCache} from '../src/preview-cache.mjs';
import {fileURLToPath} from 'node:url';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const file=fileURLToPath(new URL('../src/render.mjs',import.meta.url));
test('public preview disk cache survives a process restart',async()=>{
  const directory=mkdtempSync(join(tmpdir(),'wishly-previews-'));let calls=0;
  const render=async()=>{calls++;return Buffer.from('public-watermarked-preview');};
  try{const a=await new PreviewCache({directory,render}).get(file,'thumb');const b=await new PreviewCache({directory,render}).get(file,'thumb');assert.equal(calls,1);assert.equal(a.etag,b.etag);}
  finally{rmSync(directory,{recursive:true,force:true});}
});
test('duplicate preview requests share one transformation and sizes remain independent',async()=>{
  let calls=0;
  const c=new PreviewCache({render:async(_,size)=>{calls++;return Buffer.from(size);}});
  const all=await Promise.all(Array.from({length:10},()=>c.get(file,'thumb')));
  assert.equal(calls,1);assert.ok(all.every(x=>x===all[0]));
  assert.equal((await c.get(file,'preview')).bytes.toString(),'preview');assert.equal(calls,2);
  assert.equal((await c.get(file,'thumb')).etag,all[0].etag);assert.equal(calls,2);
});
test('transform concurrency and memory remain bounded',async()=>{
  let active=0,peak=0;const releases=[];
  const c=new PreviewCache({concurrency:2,maxBytes:8,render:async()=>{
    active++;peak=Math.max(peak,active);await new Promise(r=>releases.push(r));active--;return Buffer.from('1234');
  }});
  const pending=['a','b','c','d'].map(size=>c.get(file,size));
  for(let n=0;n<4;n++){await new Promise(r=>setImmediate(r));releases.shift()();}
  await Promise.all(pending);assert.equal(peak,2);assert.ok(c.bytes<=8);assert.ok(c.cache.size<=2);
});
