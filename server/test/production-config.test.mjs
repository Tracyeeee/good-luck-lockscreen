import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync,readFileSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve,relative,sep} from 'node:path';
import {backupData} from '../src/backup.mjs';
import {paymentEnvironment,requireOutside} from '../src/payment-environment.mjs';
import {loadProduction} from '../src/config.mjs';
import {Payments} from '../src/payments.mjs';
import {Works} from '../src/works.mjs';
import {Entitlements} from '../src/entitlements.mjs';
import {createCommerceApp} from '../src/commerce-server.mjs';
import {cursorPage,readCursor} from '../src/pagination.mjs';

const env=()=>({NODE_ENV:'production',ALIPAY_ENV:'production',PUBLIC_ORIGIN:'https://wishly.asia',WISHLY_DATA_DIR:resolve('test-production-data'),ALIPAY_PRODUCTION_CONFIG:resolve('test-production-config.json')});
function removeTestDirectory(path){const r=relative(resolve(tmpdir()),resolve(path));assert.ok(r&&!r.startsWith('..'+sep)&&r!=='..'&&!resolve(path).startsWith(resolve(tmpdir())+sep+'..'));assert.match(r,/^wishly-(prod-config|env|production-backup)-/);rmSync(path,{recursive:true,force:true});}
test('production requires explicit isolated settings and defaults to payment disabled',()=>{
  assert.equal(paymentEnvironment({}).environment,'sandbox');
  const mode=paymentEnvironment(env());assert.equal(mode.enabled,false);assert.equal(mode.database,'production.sqlite');
  assert.equal(paymentEnvironment({...env(),PAYMENTS_ENABLED:'1'}).enabled,true);
  for(const change of [{PUBLIC_ORIGIN:''},{PUBLIC_ORIGIN:'http://wishly.asia'},{WISHLY_DATA_DIR:''},{ALIPAY_PRODUCTION_CONFIG:''},{ALIPAY_ENV:'sandbox'},{NODE_ENV:'development'}])assert.throws(()=>paymentEnvironment({...env(),...change}));
  assert.throws(()=>requireOutside(resolve('server/secrets/key'),resolve('server')));
  assert.throws(()=>requireOutside(resolve('server/..inside/key'),resolve('server')));
});

test('production config uses fixed gateway and raw separate key files; no actual credentials',()=>{
  const folder=mkdtempSync(join(tmpdir(),'wishly-prod-config-')),project=join(folder,'project');mkdirSync(project);
  // Public test strings, consumed by a fake SDK factory; these are not RSA keys.
  const key=join(folder,'key'),pub=join(folder,'public'),path=join(folder,'config.json');writeFileSync(key,'dGVzdA==',{mode:0o600});writeFileSync(pub,'cHVibGlj',{mode:0o600});
  const config={environment:'production',appId:'2026120300000001',sellerId:'2088000000000001',keyType:'PKCS1',signType:'RSA2',privateKeyFile:key,alipayPublicKeyFile:pub};let options;
  const save=value=>writeFileSync(path,JSON.stringify(value),{mode:0o600});
  try{
    save(config);loadProduction(path,{projectRoot:project,sdkFactory:o=>{options=o;return {};}});
    assert.equal(options.gateway,'https://openapi.alipay.com/gateway.do');assert.equal(options.keyType,'PKCS1');assert.equal(options.privateKey,'dGVzdA==');
    save({...config,privateKey:'not allowed'});assert.throws(()=>loadProduction(path,{projectRoot:project,sdkFactory:()=>({})}),/PRIVATE_FILES/);
    save({...config,environment:'sandbox'});assert.throws(()=>loadProduction(path,{projectRoot:project,sdkFactory:()=>({})}),/INVALID_PRODUCTION_CONFIG/);
    save(config);writeFileSync(key,'dGVzdA==\n');assert.throws(()=>loadProduction(path,{projectRoot:project,sdkFactory:()=>({})}),/KEY_FORMAT/);
  }finally{removeTestDirectory(folder);}
});

test('database identity prevents production from adopting sandbox data or another application',()=>{
  const dir=mkdtempSync(join(tmpdir(),'wishly-env-')),file=join(dir,'db.sqlite');
  const p=new Payments({file,environment:'sandbox',appId:'sandbox-app',sellerId:'seller'});p.close();
  try{assert.throws(()=>new Payments({file,environment:'production',appId:'production-app',sellerId:'seller'}),/IDENTITY_MISMATCH/);assert.throws(()=>new Payments({file,environment:'sandbox',appId:'another-app',sellerId:'seller'}),/IDENTITY_MISMATCH/);}
  finally{removeTestDirectory(dir);}
});

test('disabling new payments preserves signed reconciliation and paid downloads',async()=>{
  let queried=0,order;
  const gateway={exec:async(method,request,options)=>{queried++;assert.equal(method,'alipay.trade.query');assert.equal(options.validateSign,true);return {code:'10000',out_trade_no:order.id,total_amount:'0.10',trade_no:'12345',trade_status:'TRADE_SUCCESS'};}};
  const p=new Payments({environment:'production',gateway,appId:'prod-app',sellerId:'prod-seller'}),works=new Works(p.db,{render:async()=>({final:Buffer.from('image'),preview:Buffer.from('preview')})});
  try{
    const w=await works.save('owner',{kind:'wallpaper_download',artId:'career-letter'});order=p.createWorkOrder('owner',w);p.paymentsEnabled=false;
    assert.throws(()=>p.createWorkOrder('owner',w),/PAYMENTS_NOT_ENABLED/);assert.throws(()=>p.checkout(order.id,'owner','https://wishly.asia'),/PAYMENTS_NOT_ENABLED/);
    await p.refresh(order.id,'owner');assert.equal(queried,1);assert.equal(works.get(w.id,'owner').downloadAllowed,true);
    const ticket=await works.ticket(w.id,'owner');assert.equal(works.download(ticket,'owner').toString(),'image');
  }finally{p.close();}
});

test('production backup names its isolated database and preserves the merchant identity',async()=>{
  const folder=mkdtempSync(join(tmpdir(),'wishly-production-backup-')),source=join(folder,'source'),destination=join(folder,'snapshot');mkdirSync(source);
  const p=new Payments({file:join(source,'production.sqlite'),environment:'production',appId:'prod-app',sellerId:'seller'});
  try{
    await backupData(source,destination,{database:'production.sqlite'});
    assert.equal(JSON.parse(readFileSync(join(destination,'COMPLETE.json'),'utf8')).database,'production.sqlite');assert.equal(existsSync(join(destination,'sandbox.sqlite')),false);
    const restored=new Payments({file:join(destination,'production.sqlite'),environment:'production',appId:'prod-app',sellerId:'seller'});restored.close();
    assert.throws(()=>new Payments({file:join(destination,'production.sqlite'),environment:'sandbox'}),/IDENTITY_MISMATCH/);
  }finally{p.close();removeTestDirectory(folder);}
});

test('production orders, cookie, environment and download entitlement remain isolated',async()=>{
  const p=new Payments({environment:'production',gateway:{pageExecute:()=>'<form></form>'},appId:'prod-app',sellerId:'prod-seller'}),works=new Works(p.db,{render:async()=>({final:Buffer.from('image'),preview:Buffer.from('preview')})});
  const app=createCommerceApp({payments:p,works,accounts:new Entitlements(p.db),publicOrigin:'https://wishly.asia'});await new Promise(r=>app.listen(0,'127.0.0.1',r));const local='http://127.0.0.1:'+app.address().port;
  try{
    const response=await fetch(local+'/api/me?summary=1'),me=await response.json(),cookie=response.headers.get('set-cookie');assert.equal(me.sandbox,false);assert.equal(me.environment,'production');assert.match(cookie,/wishly_prod_guest=/);assert.match(cookie,/Secure/);
    const token=cookie.split(';')[0].split('=')[1],owner=p.session(token).owner,w=await works.save(owner,{kind:'wallpaper_download',artId:'career-letter'}),o=p.createWorkOrder(owner,w);assert.match(o.id,/^PR[a-f0-9]{32}$/);assert.equal(o.amount,10);
    assert.throws(()=>p.create(owner,'sandbox-3'),/LEGACY_PRODUCT/);assert.throws(()=>p.order('SB'+o.id.slice(2),owner),/ORDER_NOT_FOUND/);
    await assert.rejects(()=>works.ticket(w.id,owner),/PAYMENT_REQUIRED/);
    assert.equal(readCursor(cursorPage([{id:o.id,created:1},{id:'PR'+'a'.repeat(32),created:0}],1).nextCursor)[1],o.id);
    p.apply({out_trade_no:o.id,seller_id:'prod-seller',total_amount:'0.10',trade_status:'TRADE_SUCCESS',trade_no:'12345'});assert.equal(works.get(w.id,owner).downloadAllowed,true);
  }finally{app.closeAllConnections();await new Promise(r=>app.close(r));p.close();}
});
