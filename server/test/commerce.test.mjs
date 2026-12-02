import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import vm from 'node:vm';
import sharp from 'sharp';
import {Payments} from '../src/payments.mjs';
import {Works} from '../src/works.mjs';
import {Entitlements} from '../src/entitlements.mjs';
import {Renderer,root,artworks} from '../src/render.mjs';
import {createCommerceApp} from '../src/commerce-server.mjs';
import {RenderClient} from '../src/render-client.mjs';

test('real renderer produces a distinct watermarked preview and clean private final',async()=>{
  const renderer=new RenderClient();
  try{
    const output=await renderer.render({kind:'wallpaper_download',artId:artworks[0].id});
    assert.ok(output.final.length>10000);assert.ok(output.preview.length>10000);
    assert.notDeepEqual(output.final,output.preview);
    const c=vm.createContext({});vm.runInContext(readFileSync(join(root,'wallpaper.js'),'utf8')+`;globalThis.recipe=wallpaper.build({theme:'career',reference:'career-letter',style:'soft',wish:'测试文字',variation:0});`,c);
    const recipe=JSON.parse(JSON.stringify(c.recipe));recipe.portrait=[];
    const personalized=await renderer.render({kind:'personalized_download',artId:'career-letter',recipe,withText:true});
    assert.notDeepEqual(personalized.preview,personalized.final);
    const upload='data:image/png;base64,'+(await sharp({create:{width:100,height:200,channels:4,background:{r:100,g:80,b:140,alpha:1}}}).png().toBuffer()).toString('base64');
    recipe.art={id:'upload'};recipe.upload={bitmap:upload,crop:.5};
    recipe.portrait=[{id:'kris',layout:'group',size:125,opacity:100,x:50,y:100,transform:{x:0,y:0,scale:1}}];
    const uploaded=await renderer.render({kind:'personalized_download',artId:'upload',recipe,withText:false});
    assert.ok(uploaded.final.length>10000);
  }finally{await renderer.close();}
});

test('HTTP commerce binds prices and work versions, protects originals, and rechecks tickets',async()=>{
  const gateway={checkNotifySignV2:d=>d.sign==='valid',pageExecute:()=>'<form></form>'};
  const p=new Payments({gateway,appId:'test-app',sellerId:'test-seller'});
  const renderer={render:async()=>({final:Buffer.from('private-original'),preview:Buffer.from('watermarked-preview')})};
  const works=new Works(p.db,renderer),accounts=new Entitlements(p.db),server=createCommerceApp({payments:p,works,accounts});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
  let cookie='';
  const request=(path,method='GET',data)=>fetch(origin+path,{method,headers:{cookie,Origin:origin,...(data?{'Content-Type':'application/json'}:{})},...(data?{body:JSON.stringify(data)}:{})});
  const json=async(path,method,data)=>{const r=await request(path,method,data);assert.ok(r.ok,await r.clone().text());return r.json();};
  try{
    const registered=await request('/api/auth/register','POST',{username:'alice',password:'correct horse battery'});assert.equal(registered.status,200);cookie=registered.headers.get('set-cookie').split(';')[0];
    const a=await json('/api/works','POST',{kind:'wallpaper_download',artId:'career-letter',title:'测试作品',recipe:{upload:'ignored'}});
    const same=await json('/api/works','POST',{kind:'wallpaper_download',artId:'career-letter',title:'改标题不产生新版本'});assert.equal(a.id,same.id);
    const order=await json('/api/orders','POST',{workId:a.id,amount:1,productId:'fake'});assert.equal(order.amount,10);
    assert.equal((await json('/api/orders','POST',{workId:a.id})).id,order.id);
    assert.equal((await request('/api/works/'+a.id+'/ticket','POST')).status,403);
    assert.equal(await(await request('/api/works/'+a.id+'/preview')).text(),'watermarked-preview');
    const notification={app_id:'test-app',seller_id:'test-seller',notify_id:'N1',notify_type:'trade_status_sync',sign_type:'RSA2',sign:'valid',out_trade_no:order.id,total_amount:'0.10',trade_status:'TRADE_SUCCESS',trade_no:'202612020001'};
    const post=()=>fetch(origin+'/api/alipay/notify',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams(notification)});
    assert.equal(await(await post()).text(),'success');assert.equal(await(await post()).text(),'success');
    const ticket=await json('/api/works/'+a.id+'/ticket','POST');
    assert.equal(await(await request(ticket.url)).text(),'private-original');
    assert.equal((await json('/api/me')).works.length,1);
    p.db.prepare("UPDATE works SET original=NULL,status='FAILED' WHERE id=?").run(a.id);
    const recovered=await json('/api/works/'+a.id+'/ticket','POST');
    assert.equal(await(await request(recovered.url)).text(),'private-original');
    assert.equal((await json('/api/me')).orders.length,1);
    assert.equal((await json('/api/orders','POST',{workId:a.id})).id,order.id);
    await assert.rejects(()=>p.refund(order.id,accounts.authenticate(cookie.split('=')[1]),'0.10'),/REFUND_REQUIRES_SUPPORT/);
    const oldCookie=cookie;cookie='';
    assert.equal((await request(ticket.url)).status,401);
    const bob=await request('/api/auth/register','POST',{username:'bobby',password:'another secure password'});cookie=bob.headers.get('set-cookie').split(';')[0];
    assert.equal((await request('/api/works/'+a.id+'/preview')).status,404);assert.equal((await request(ticket.url)).status,400);
    cookie=oldCookie;
    p.db.prepare('UPDATE download_tickets SET expires=0').run();assert.equal((await request(ticket.url)).status,400);
    const newTicket=await json('/api/works/'+a.id+'/ticket','POST');
    p.db.prepare("UPDATE orders SET status='REFUNDED' WHERE id=?").run(order.id);assert.equal((await request(newTicket.url)).status,403);
    assert.equal((await request('/server/data/sandbox.sqlite')).status,404);assert.equal((await request('/.alipay-sandbox.json')).status,404);
    const staticImage=await request('/art/career-letter.jpg');assert.equal(staticImage.status,200);assert.equal(staticImage.headers.get('content-type'),'image/webp');
    assert.match(staticImage.headers.get('cache-control'),/public/);
    const cached=await fetch(origin+'/art/career-letter.jpg',{headers:{'If-None-Match':staticImage.headers.get('etag')}});assert.equal(cached.status,304);
    const small=await request('/art/career-letter.jpg?size=thumb&v=2');
    const smallBytes=Buffer.from(await small.arrayBuffer()),largeBytes=Buffer.from(await staticImage.arrayBuffer());
    assert.ok(smallBytes.length<largeBytes.length);assert.equal((await sharp(smallBytes).metadata()).width,240);
    assert.equal((await request('/api/me')).headers.get('cache-control'),'no-store');
    assert.equal((await request('/')).status,200);
  }finally{server.closeAllConnections();await new Promise(r=>server.close(r));p.close();}
});

test('guest buys without registration, keeps private access, and can later bind purchases to an account',async()=>{
  const p=new Payments({gateway:{checkNotifySignV2:d=>d.sign==='valid'},appId:'test-app',sellerId:'test-seller'});
  const works=new Works(p.db,{render:async()=>({final:Buffer.from('private'),preview:Buffer.from('preview')})}),accounts=new Entitlements(p.db);
  const server=createCommerceApp({payments:p,works,accounts});await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const origin='http://127.0.0.1:'+server.address().port;
  let cookie='';
  const req=(path,method='GET',data)=>fetch(origin+path,{method,headers:{cookie,Origin:origin,...(data?{'Content-Type':'application/json'}:{})},...(data?{body:JSON.stringify(data)}:{})});
  const json=async(path,method,data)=>{const r=await req(path,method,data);assert.ok(r.ok,await r.clone().text());return r.json();};
  try{
    const me=await req('/api/me');const info=await me.json();assert.equal(info.authenticated,false);assert.equal(info.guest,true);cookie=me.headers.get('set-cookie').split(';')[0];const guestCookie=cookie;
    assert.match(cookie,/wishly_guest=/);
    const work=await json('/api/works','POST',{kind:'wallpaper_download',artId:'career-letter'});
    const order=await json('/api/orders','POST',{workId:work.id});assert.equal(order.amount,10);
    p.notify({app_id:'test-app',seller_id:'test-seller',notify_id:'guest-N1',notify_type:'trade_status_sync',sign_type:'RSA2',sign:'valid',out_trade_no:order.id,total_amount:'0.10',trade_status:'TRADE_SUCCESS',trade_no:'202612020002'});
    const ticket=await json('/api/works/'+work.id+'/ticket','POST');assert.equal(await(await req(ticket.url)).text(),'private');
    const recovery=await json('/api/guest/recovery','POST');assert.match(recovery.code,/^[a-f0-9]{48}$/);
    cookie='';const restore=await req('/api/guest/restore','POST',{code:recovery.code});assert.equal(restore.status,200);cookie=restore.headers.get('set-cookie').split(';')[0];assert.equal((await json('/api/me')).orders[0].id,order.id);
    const account=await req('/api/auth/register','POST',{username:'guest_saved',password:'a sufficiently long password'});assert.equal(account.status,200);cookie=account.headers.getSetCookie().find(c=>c.startsWith('wishly_session=')).split(';')[0];
    const saved=await json('/api/me');assert.equal(saved.authenticated,true);assert.equal(saved.works.length,1);assert.equal(saved.orders[0].id,order.id);
    const restored=await json('/api/works','POST',{kind:'wallpaper_download',artId:'career-letter'});assert.equal(restored.id,work.id);
    assert.equal((await json('/api/orders','POST',{workId:restored.id})).id,order.id);
    assert.equal(await(await req(ticket.url)).text(),'private');
    cookie=guestCookie;assert.equal((await req('/api/orders/'+order.id)).status,401);
    cookie='';assert.equal((await req('/api/guest/restore','POST',{code:recovery.code})).status,400);
  }finally{server.closeAllConnections();await new Promise(r=>server.close(r));p.close();}
});
