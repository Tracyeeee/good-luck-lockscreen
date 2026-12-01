import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

test('purchase prototype preserves orders and retries failed generation without a new charge',()=>{
  const nodes=new Map(), listeners={};
  const document={querySelector:s=>{if(!nodes.has(s))nodes.set(s,{innerHTML:'',focus(){},showModal(){},close(){}});return nodes.get(s);},addEventListener:(name,fn)=>{listeners[name]=fn;}};
  let hash='';
  const location={get hash(){return hash;},set hash(value){hash=value.startsWith('#')?value:'#'+value;}};
  const context=vm.createContext({document,location,window:{addEventListener(){},scrollTo(){}}});
  vm.runInContext(readFileSync(new URL('../../purchase-preview/purchase.js',import.meta.url),'utf8'),context);
  const run=s=>vm.runInContext(s,context);
  run('state.user=true;buy();buy()');
  assert.equal(run('state.orders.length'),1);
  run("state.current.status='done';buy()");
  assert.equal(run('state.orders.length'),1);
  assert.equal(run('location.hash'),'#works');
  run("state.personal=true;buy()");
  assert.equal(run('state.orders.length'),2);
  const click=action=>listeners.click({target:{closest:selector=>selector==='[data-action]'?{dataset:{action}}:null}});
  click('paid');click('start');
  assert.equal(run('state.current.status'),'making');
  click('fail');assert.equal(run('state.current.status'),'failed');
  click('start');click('finish');
  assert.equal(run('state.current.status'),'done');
  assert.equal(run('state.orders.length'),2);
});
