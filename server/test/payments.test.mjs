import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Payments, cents, product } from '../src/payments.mjs';
import { createApp } from '../src/server.mjs';

function fixture(file) {
  let result;
  const calls=[];
  const gateway={checkNotifySignV2:p=>p.sign==='valid',
    pageExecute:(method,verb,params)=>{calls.push({method,verb,params});return '<form></form>'},
    exec:async(method,params,options)=>{calls.push({method,params,options});if(result instanceof Error)throw result;return result}};
  const payments=new Payments({file,gateway,appId:'test-app',sellerId:'test-seller'});
  const session=payments.session();
  const order=payments.create(session.owner,product.id);
  const notification={app_id:'test-app',seller_id:'test-seller',notify_id:'N1',notify_type:'trade_status_sync',
    sign_type:'RSA2',sign:'valid',out_trade_no:order.id,total_amount:'0.01',trade_status:'TRADE_SUCCESS',trade_no:'202611300001'};
  return {payments,session,order,notification,calls,setResult:r=>{result=r}};
}

test('fixed-point amounts and server-owned product price',()=>{
  assert.equal(cents('12.3'),1230);assert.equal(cents(.01),1);
  for(const bad of ['0.001','1e3','-1','NaN'])assert.throws(()=>cents(bad));
  const f=fixture();assert.equal(f.order.amount,1);assert.throws(()=>f.payments.create(f.session.owner,'fake'));
  f.payments.close();
});
test('signature, application, seller and amount are all checked',()=>{
  const f=fixture();
  for(const change of [{sign:'invalid'},{app_id:'other-app'},{seller_id:'other-seller'},{total_amount:'0.02'},{out_trade_no:'missing'},{notify_type:'unknown'}]) {
    assert.throws(()=>f.payments.notify({...f.notification,...change}));
    assert.equal(f.payments.balance(f.session.owner),0);
  }
  f.payments.close();
});
test('notifications and credit issuance remain idempotent after restart',()=>{
  const dir=mkdtempSync(join(tmpdir(),'wallpaper-payment-')),file=join(dir,'test.sqlite');
  const f=fixture(file);
  try {
    f.payments.notify(f.notification);f.payments.notify(f.notification);
    f.payments.notify({...f.notification,notify_id:'N2',trade_status:'TRADE_FINISHED'});
    assert.equal(f.payments.balance(f.session.owner),3);f.payments.close();
    const reopened=new Payments({file,gateway:{checkNotifySignV2:()=>true},appId:'test-app',sellerId:'test-seller'});
    try {reopened.notify(f.notification);assert.equal(reopened.balance(f.session.owner),3)}finally{reopened.close()}
  }finally{try{f.payments.close()}catch{}rmSync(dir,{recursive:true,force:true})}
});
test('refund-like events do not issue purchase credits',()=>{
  const f=fixture();
  for(const change of [{out_biz_no:'refund'},{gmt_refund:'2026-11-30 10:00:00'},{refund_fee:'0.01'}])
    f.payments.notify({...f.notification,notify_id:JSON.stringify(change),...change});
  assert.equal(f.payments.balance(f.session.owner),0);f.payments.close();
});
test('verified query is scoped to owner, order and amount; unknown results stay pending',async()=>{
  const f=fixture();
  await assert.rejects(()=>f.payments.refresh(f.order.id,'another-owner'));
  f.setResult({...f.notification,code:'10000',seller_id:undefined,trade_status:'WAIT_BUYER_PAY'});
  await f.payments.refresh(f.order.id,f.session.owner);
  assert.equal(f.payments.balance(f.session.owner),0);assert.equal(f.calls.at(-1).options.validateSign,true);
  f.setResult({...f.notification,code:'10000',out_trade_no:'other'});
  await assert.rejects(()=>f.payments.refresh(f.order.id,f.session.owner));
  f.setResult(Error('network timeout'));await assert.rejects(()=>f.payments.refresh(f.order.id,f.session.owner));
  assert.equal(f.payments.order(f.order.id,f.session.owner).status,'PENDING');
  f.setResult({...f.notification,code:'10000',seller_id:undefined});
  await f.payments.refresh(f.order.id,f.session.owner);assert.equal(f.payments.balance(f.session.owner),3);
  f.payments.close();
});
test('pending transactions are reconciled independently of browser and after restart',async()=>{
  const f=fixture();f.setResult({...f.notification,code:'10000',seller_id:undefined});
  await f.payments.reconcile();assert.equal(f.payments.balance(f.session.owner),3);f.payments.close();
});
test('old pending orders keep reconciling and expired unpaid checkouts close only after a verified result',async()=>{
  const f=fixture();
  try{
    f.payments.db.exec('UPDATE orders SET created=0');assert.throws(()=>f.payments.checkout(f.order.id,f.session.owner,'http://localhost'),/ORDER_EXPIRED/);
    f.setResult(Error('network error'));await f.payments.reconcile();assert.equal(f.payments.order(f.order.id,f.session.owner).status,'PENDING');
    f.payments.db.exec('DELETE FROM checks');f.setResult({code:'40004',sub_code:'ACQ.TRADE_NOT_EXIST'});await f.payments.reconcile();assert.equal(f.payments.order(f.order.id,f.session.owner).status,'CLOSED');
  }finally{f.payments.close();}
});
test('refund notifications require a signed query before externally closed paid trades revoke access',async()=>{
  const f=fixture();
  try{
    f.payments.notify(f.notification);f.payments.notify({...f.notification,notify_id:'refund-outside',out_biz_no:'external',refund_fee:'0.01',trade_status:'TRADE_CLOSED'});
    assert.equal(f.payments.balance(f.session.owner),3);
    f.setResult({...f.notification,seller_id:undefined,code:'10000',trade_status:'TRADE_CLOSED'});await f.payments.reconcile();
    assert.equal(f.payments.balance(f.session.owner),0);assert.equal(f.payments.order(f.order.id,f.session.owner).status,'REFUNDED');
    f.payments.notify({...f.notification,notify_id:'late-paid'});assert.equal(f.payments.balance(f.session.owner),0);
  }finally{f.payments.close();}
});
test('refund retries preserve original request and uncertain results do not revoke credits',async()=>{
  const f=fixture();f.payments.notify(f.notification);
  await assert.rejects(()=>f.payments.refund(f.order.id,f.session.owner,'0.02'));
  f.setResult(Error('timeout'));await assert.rejects(()=>f.payments.refund(f.order.id,f.session.owner,'0.01'));
  const first=f.calls.at(-1).params.bizContent.out_request_no;
  assert.equal(f.payments.balance(f.session.owner),3);
  f.setResult({code:'10000',out_trade_no:f.order.id,trade_no:f.notification.trade_no,fund_change:'N'});
  await f.payments.refund(f.order.id,f.session.owner,'0.01');
  assert.equal(f.calls.at(-1).params.bizContent.out_request_no,first);
  f.payments.db.prepare('UPDATE refunds SET created=0').run();
  f.setResult({code:'10000',out_trade_no:f.order.id,trade_no:f.notification.trade_no,out_request_no:first,refund_amount:'0.01',refund_status:'REFUND_SUCCESS'});
  await f.payments.refreshRefund(f.order.id,f.session.owner);
  assert.equal(f.payments.balance(f.session.owner),0);
  f.payments.notify({...f.notification,notify_id:'late-success'});
  assert.equal(f.payments.balance(f.session.owner),0);assert.equal(f.payments.order(f.order.id,f.session.owner).status,'REFUNDED');
  f.payments.close();
});
test('only pending orders may close, with verified query and close response',async()=>{
  const f=fixture();
  f.setResult({...f.notification,code:'10000',trade_status:'WAIT_BUYER_PAY'});
  await f.payments.closeOrder(f.order.id,f.session.owner);
  assert.equal(f.payments.order(f.order.id,f.session.owner).status,'CLOSED');
  assert.equal(f.calls.at(-1).method,'alipay.trade.close');
  assert.equal(f.calls.at(-1).options.validateSign,true);f.payments.close();
});
test('HTTP: real return route, origin protection, form notifications and owner isolation',async()=>{
  const f=fixture(),server=createApp({payments:f.payments});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const origin='http://127.0.0.1:'+server.address().port;
  const cookie='sb_session='+f.session.token;
  try {
    const landing=await fetch(origin+'/payment-return?out_trade_no=forged&trade_status=TRADE_SUCCESS',{headers:{cookie}});
    assert.equal(landing.status,200);assert.match(await landing.text(),/支付宝沙箱/);assert.equal(f.payments.balance(f.session.owner),0);
    const evil=await fetch(origin+'/api/orders',{method:'POST',headers:{cookie,Origin:'https://other.example','Content-Type':'application/json'},body:JSON.stringify({productId:product.id})});
    assert.equal(evil.status,403);
    const unauthorized=await fetch(origin+'/api/orders/'+f.order.id+'/refresh',{method:'POST',headers:{Origin:origin}});
    assert.equal(unauthorized.status,404);
    const checkout=await fetch(origin+'/api/orders/'+f.order.id+'/checkout',{method:'POST',headers:{cookie,Origin:origin}});
    assert.equal(checkout.status,200);assert.equal(f.calls.at(-1).params.returnUrl,origin+'/payment-return?order='+f.order.id);
    assert.equal(f.calls.at(-1).params.notifyUrl,undefined);
    const post=payload=>fetch(origin+'/api/alipay/notify',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams(payload)});
    assert.equal(await(await post({...f.notification,sign:'invalid'})).text(),'fail');
    assert.equal(await(await post(f.notification)).text(),'success');
    assert.equal(await(await post(f.notification)).text(),'success');
    assert.equal(f.payments.balance(f.session.owner),3);
    const duplicate=await fetch(origin+'/api/alipay/notify',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:'sign=valid&sign=invalid'});
    assert.equal(await duplicate.text(),'fail');
  }finally{server.closeAllConnections();await new Promise(r=>server.close(r));f.payments.close()}
});
