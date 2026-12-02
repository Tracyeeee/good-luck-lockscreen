import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {Payments} from '../src/payments.mjs';
import {Works} from '../src/works.mjs';
import {Entitlements} from '../src/entitlements.mjs';
import {createCommerceApp} from '../src/commerce-server.mjs';
import {rules,composition} from '../src/render.mjs';
import {hash} from '../src/file-store.mjs';

const recipe=(extra={})=>({...JSON.parse(JSON.stringify(rules.build({theme:'career',reference:'career-letter',style:'soft',wish:'',variation:0}))),portrait:[],...extra});
const input=(extra={})=>({kind:'personalized_download',artId:'career-letter',recipe:recipe(),withText:false,...extra});
async function fixture(){
  const image=await sharp({create:{width:1080,height:2400,channels:3,background:'#765489'}}).png().toBuffer();
  const p=new Payments({gateway:{checkNotifySignV2:()=>true},sellerId:'seller',appId:'app'}),seen=[];
  const renderer={version:()=> 'v1',render:async job=>{seen.push(job);return {final:image,preview:image};}},works=new Works(p.db,renderer);
  const server=createCommerceApp({payments:p,works,accounts:new Entitlements(p.db)});await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const origin='http://127.0.0.1:'+server.address().port;let cookie='';
  const request=(path,method='GET',data)=>fetch(origin+path,{method,headers:{cookie,Origin:origin,...(data?{'Content-Type':'application/json'}:{})},...(data?{body:JSON.stringify(data)}:{})});
  const me=await request('/api/me');cookie=me.headers.get('set-cookie').split(';')[0];const owner=p.session(cookie.split('=')[1]).owner;
  return {p,works,seen,renderer,owner,origin,request,json:async(path,method,data)=>{const r=await request(path,method,data);assert.ok(r.ok,await r.clone().text());return r.json();},close:async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));p.close();}};
}
function pay(f,work,trade='12345'){const o=f.p.createWorkOrder(f.owner,work);f.p.apply({out_trade_no:o.id,seller_id:'seller',total_amount:(o.amount/100).toFixed(2),trade_status:'TRADE_SUCCESS',trade_no:trade});return o;}

test('server prices unedited studio output at 10 fen and genuine customizations at 99 fen',async()=>{
  const f=await fixture();try{
    const ordinary=await f.json('/api/works','POST',input());assert.equal(ordinary.kind,'wallpaper_download');assert.equal(ordinary.amount,10);
    const direct=await f.json('/api/works','POST',{kind:'wallpaper_download',artId:'career-letter',recipe:{portrait:[{id:'kris'}]}});assert.equal(direct.id,ordinary.id);assert.equal(f.seen[0].kind,'wallpaper_download');
    assert.equal((await f.json('/api/works','POST',input({withText:true}))).amount,99);
    assert.equal((await f.json('/api/works','POST',input({recipe:recipe({portrait:[{id:'kris',layout:'group',size:125,x:50,y:100,opacity:100}]})}))).amount,99);
    const dark=recipe();dark.style=JSON.parse(JSON.stringify(rules.styles.dark));assert.equal((await f.json('/api/works','POST',input({recipe:dark}))).amount,99);
    const meta=recipe();meta.art.name='改标题';meta.details=['改说明'];assert.equal((await f.json('/api/works','POST',input({recipe:meta}))).id,ordinary.id);
    const expected=composition.ordinary(input(),rules);assert.equal(expected,true);
  }finally{await f.close();}
});

test('legacy paid IDs are backfilled and reused across runtime upgrades without another order',async()=>{
  const f=await fixture();try{
    const w=await f.works.save(f.owner,input({withText:true})),o=pay(f,w);const before=f.seen.length;
    f.p.db.prepare('UPDATE works SET composition_key=NULL WHERE id=?').run(w.id);
    const upgraded=new Works(f.p.db,{...f.renderer,version:()=> 'different-runtime'}, {files:f.works.files});
    const again=await upgraded.save(f.owner,input({withText:true}));assert.equal(again.id,w.id);assert.equal(again.orderId,o.id);assert.equal(again.purchased,true);assert.equal(f.seen.length,before);
    assert.equal(f.p.createWorkOrder(f.owner,again).id,o.id);assert.equal(f.p.list(f.owner).length,1);
    const ticket=await upgraded.ticket(w.id,f.owner);assert.ok(upgraded.download(ticket,f.owner).length>0);
  }finally{await f.close();}
});

test('private preview sizes remain authorized, compressed, cached and retained by cleanup',async()=>{
  const f=await fixture();try{
    const w=await f.works.save(f.owner,{kind:'wallpaper_download',artId:'career-letter'});
    const small=await f.request('/api/works/'+w.id+'/preview?size=thumb');assert.equal(small.status,200);assert.equal(small.headers.get('content-type'),'image/webp');assert.equal(small.headers.get('cache-control'),'no-store');
    const bytes=Buffer.from(await small.arrayBuffer());assert.equal((await sharp(bytes).metadata()).width,240);
    const large=await f.request('/api/works/'+w.id+'/preview?size=preview');assert.equal((await sharp(Buffer.from(await large.arrayBuffer())).metadata()).width,540);
    assert.equal((await f.request('/api/works/'+w.id+'/preview?size=original')).status,400);
    assert.equal((await fetch(f.origin+'/api/works/'+w.id+'/preview?size=thumb')).status,401);
    const key=f.p.db.prepare("SELECT file_key FROM work_previews WHERE size='thumb'").get().file_key;f.works.cleanup();assert.ok(f.works.files.has(key));assert.equal(f.p.db.prepare('SELECT COUNT(*) AS n FROM work_previews').get().n,2);
  }finally{await f.close();}
});

test('older orders use original product and price; keyset pages have no missing or duplicate records',async()=>{
  const f=await fixture();try{
    const all=[];for(let i=0;i<35;i++){
      const w=await f.works.save(f.owner,{kind:'wallpaper_download',artId:rules.artworks[i].id,title:'作品 '+i});const o=pay(f,w,String(100000+i));all.push({w,o});
    }
    const old=await f.json('/api/orders/'+all[0].o.id);assert.equal(old.amount,10);assert.equal(old.productId,'wallpaper_download');assert.equal(old.title,'作品 0');assert.equal(old.downloadAllowed,true);
    for(const kind of ['works','orders']){let cursor=null,items=[];do{const page=await f.json('/api/my/'+kind+(cursor?'?cursor='+encodeURIComponent(cursor):''));assert.ok(page.items.length<=20);items.push(...page.items);cursor=page.nextCursor;}while(cursor);assert.equal(items.length,35);assert.equal(new Set(items.map(x=>x.id)).size,35);}
    assert.equal((await f.request('/api/my/works?cursor=bad')).status,400);
    const summary=await f.json('/api/me?summary=1');assert.equal(summary.orders,undefined);assert.equal(summary.works,undefined);
  }finally{await f.close();}
});

test('refund progress is distinct from unpaid state; confirmed-closed orders can reuse the saved work',async()=>{
  const f=await fixture();try{
    const w=await f.works.save(f.owner,input({withText:true})),o=pay(f,w);
    f.p.db.prepare("INSERT INTO refunds VALUES('refund',?,99,'PENDING',?)").run(o.id,Date.now());
    const view=await f.json('/api/orders/'+o.id);assert.equal(view.status,'PAID');assert.equal(view.refundStatus,'PENDING');assert.equal(view.downloadAllowed,false);
    const ticket=await f.request('/api/works/'+w.id+'/ticket','POST');assert.equal(ticket.status,409);assert.equal((await ticket.json()).error,'REFUND_PENDING');
    const draft=await f.works.save(f.owner,{kind:'wallpaper_download',artId:'career-letter'}),closed=f.p.createWorkOrder(f.owner,draft);
    f.p.db.prepare("UPDATE orders SET status='CLOSED' WHERE id=?").run(closed.id);
    const fresh=await f.json('/api/orders','POST',{workId:draft.id});assert.notEqual(fresh.id,closed.id);assert.equal(fresh.workId,draft.id);assert.equal(fresh.amount,10);
  }finally{await f.close();}
});

test('saving a receipt twice does not silently rotate the guest recovery code',async()=>{
  const f=await fixture();try{
    const first=await f.json('/api/guest/recovery','POST');assert.equal(first.code.length,48);
    const second=await f.json('/api/guest/recovery','POST');assert.equal(second.code,null);
    assert.equal((await f.request('/api/guest/restore','POST',{code:first.code})).status,200);
    const rotated=await f.json('/api/guest/recovery','POST',{rotate:true});assert.notEqual(rotated.code,first.code);
    assert.equal((await f.request('/api/guest/restore','POST',{code:first.code})).status,400);
  }finally{await f.close();}
});

test('legacy 99-fen pending order is reviewed and verified closed before a new 10-fen order',async()=>{
  const f=await fixture();try{
    const id='a'.repeat(64),job={...input(),renderVersion:2},key=hash(composition.key(job,rules));
    const png=await sharp({create:{width:20,height:40,channels:3,background:'#abcdef'}}).png().toBuffer(),file=f.works.files.put(png);
    f.p.db.prepare("INSERT INTO works(id,owner,kind,art_id,title,manifest,status,created,original_key,preview_key,composition_key,recipe_hash) VALUES(?,?,?,?,?,?,'READY',?,?,?,?,?)").run(id,f.owner,'personalized_download','career-letter','旧订单作品',JSON.stringify(job),Date.now(),file,file,key,'legacy');
    const old='SB'+'b'.repeat(32);f.p.db.prepare("INSERT INTO orders(id,owner,amount,credits,status,created,product_id,work_id) VALUES(?,?,99,0,'PENDING',?,'personalized_download',?)").run(old,f.owner,Date.now(),id);
    const w=await f.json('/api/works','POST',input());assert.equal(w.id,id);assert.equal(w.amount,10);assert.equal(w.pendingOrderId,old);
    const review=await f.json('/api/orders','POST',{workId:id});assert.equal(review.id,old);assert.equal(review.amount,99);assert.equal(review.requiresReview,true);
    assert.equal((await f.request('/api/orders/'+old+'/checkout','POST')).status,400);assert.equal(f.p.list(f.owner).length,1);
    f.p.gateway.exec=async method=>({code:'10000',out_trade_no:old,...(method==='alipay.trade.query'?{total_amount:'0.99',trade_status:'WAIT_BUYER_PAY'}:{})});
    await f.json('/api/orders/'+old+'/close','POST');const fresh=await f.json('/api/orders','POST',{workId:id});assert.notEqual(fresh.id,old);assert.equal(fresh.amount,10);assert.equal(fresh.requiresReview,false);assert.equal(f.p.order(old,f.owner).amount,99);
  }finally{await f.close();}
});
