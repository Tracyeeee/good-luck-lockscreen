import test from 'node:test';
import assert from 'node:assert/strict';
import {Payments} from '../src/payments.mjs';
import {Works} from '../src/works.mjs';
import {Entitlements} from '../src/entitlements.mjs';
import {Renderer} from '../src/render.mjs';
import {createCommerceApp} from '../src/commerce-server.mjs';
import sharp from 'sharp';

test('payment return automatically reveals paid download without manual query or success copy',async()=>{
  const image=await sharp({create:{width:54,height:120,channels:3,background:'#665577'}}).png().toBuffer();
  let orderId;
  const p=new Payments({gateway:{exec:async()=>({code:'10000',out_trade_no:orderId,total_amount:'0.10',trade_status:'WAIT_BUYER_PAY'})}}),works=new Works(p.db,{render:async()=>({final:image,preview:image})});
  const server=createCommerceApp({payments:p,works,accounts:new Entitlements(p.db)}),renderer=new Renderer();
  await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
  try{
    const browser=await renderer.browser(),page=await browser.newPage({viewport:{width:390,height:844}});
    await page.goto(origin);await page.locator('#download:enabled').waitFor();await page.locator('#download').click();await page.locator('#purchase-pay:enabled').waitFor();
    const o=await page.evaluate(async()=>{const workId=document.getElementById('purchase-image').src.match(/works\/([a-f0-9]{64})/)[1];return (await fetch('/api/orders',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({workId})})).json();});orderId=o.id;
    await page.goto(origin+'/payment-return?order='+o.id);await page.locator('#purchase-pay:enabled').waitFor();
    assert.equal(await page.locator('#purchase-refresh').count(),0);assert.equal(await page.locator('#purchase-download').isHidden(),true);
    p.apply({out_trade_no:o.id,total_amount:'0.10',trade_status:'TRADE_SUCCESS',trade_no:'445566'},false);
    await page.locator('#purchase-download:visible').waitFor({timeout:10000});
    assert.equal(await page.locator('#purchase-status').innerText(),'');assert.equal(await page.locator('#purchase-pay').isHidden(),true);
    assert.equal(p.db.prepare('SELECT COUNT(*) AS n FROM orders').get().n,1);await page.close();
  }finally{await renderer.close();server.closeAllConnections();await new Promise(r=>server.close(r));p.close();}
});

test('mobile page keeps creation, gallery purchase and guest recovery within existing dialogs',async()=>{
  const image=await sharp({create:{width:540,height:1200,channels:3,background:'#665577'}}).png().toBuffer();
  const p=new Payments({gateway:{}}),works=new Works(p.db,{render:async()=>({final:image,preview:image})});
  const server=createCommerceApp({payments:p,works,accounts:new Entitlements(p.db)}),renderer=new Renderer();
  await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
  try{
    const browser=await renderer.browser(),page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true}),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
    await page.goto(origin,{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>!document.getElementById('download').disabled);
    await page.locator('#generate').click();await page.waitForFunction(()=>!document.getElementById('download').disabled);
    await page.route('**/api/works/*/preview?size=preview',route=>route.fulfill({status:503,body:'temporary failure'}),{times:1});
    await page.locator('#download').click();await page.locator('#purchase-prepare').waitFor();assert.equal(await page.locator('#purchase-pay').isHidden(),true);assert.equal(p.db.prepare('SELECT COUNT(*) AS n FROM orders').get().n,0);await page.locator('#purchase-prepare').click();
    await page.locator('#purchase-pay:enabled').waitFor();
    assert.match(await page.locator('#purchase-price').innerText(),/0.10/);
    assert.equal(await page.locator('#purchase-image').evaluate(img=>img.naturalWidth),540);assert.equal(p.db.prepare('SELECT COUNT(*) AS n FROM orders').get().n,0);
    const bought=await page.evaluate(async()=>{const workId=document.getElementById('purchase-image').src.match(/works\/([a-f0-9]{64})/)[1];return (await fetch('/api/orders',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({workId})})).json();});
    p.apply({out_trade_no:bought.id,total_amount:'0.10',trade_status:'TRADE_SUCCESS',trade_no:'223344'},false);
    await page.locator('#purchase-close').click();await page.locator('#download').click();await page.locator('#purchase-download').waitFor();
    assert.equal(await page.locator('#purchase-pay').isHidden(),true);assert.equal(p.db.prepare('SELECT COUNT(*) AS n FROM orders').get().n,1);
    await page.locator('#purchase-save-recovery').click();await page.waitForFunction(()=>document.getElementById('purchase-recovery-code').value.length===48);
    const receipt=await page.locator('#purchase-recovery-code').inputValue();await page.locator('#purchase-save-recovery').click();assert.equal(await page.locator('#purchase-recovery-code').inputValue(),receipt);
    await page.locator('#purchase-close').click();
    await page.locator('#with-text').click();await page.locator('#generate').click();await page.waitForFunction(()=>!document.getElementById('download').disabled);
    assert.equal(await page.locator('#with-text').getAttribute('aria-pressed'),'true');await page.locator('#download').click();await page.locator('#purchase-pay:enabled').waitFor();assert.match(await page.locator('#purchase-price').innerText(),/0.99/);await page.locator('#purchase-close').click();
    await page.locator('#personal > summary').click();await page.locator('#zodiac').selectOption('白羊座');await page.locator('#suggest').click();await page.locator('#apply-suggestion:enabled').waitFor();await page.locator('#apply-suggestion').click();
    await page.waitForFunction(()=>!document.getElementById('download').disabled);await page.locator('#generate').click();await page.waitForFunction(()=>!document.getElementById('download').disabled);
    assert.equal(await page.evaluate(()=>state.recipe.star.label),'白羊座');assert.equal(await page.locator('#personal-applied').isVisible(),true);
    await page.locator('#zodiac').selectOption('金牛座');await page.waitForFunction(()=>!document.getElementById('download').disabled);assert.equal(await page.evaluate(()=>state.recipe.star),null);
    await page.locator('#themes input[value="love"]').check();assert.equal(await page.locator('#without-text').getAttribute('aria-pressed'),'true');
    await page.locator('.gallery-card').first().click();await page.locator('#art-download:enabled').waitFor();await page.locator('#art-download').click();
    await page.locator('#purchase-pay:enabled').waitFor();assert.match(await page.locator('#purchase-price').innerText(),/0.10/);await page.locator('#purchase-close').click();await page.locator('#art-close').click();
    await page.locator('#my-open').click();await page.locator('#guest-recovery summary').click();await page.locator('#recovery-create').click();
    await page.waitForFunction(()=>document.getElementById('recovery-code').value.length===48);const code=await page.locator('#recovery-code').inputValue();
    await page.locator('#recovery-input').fill(code);await page.locator('#recovery-form button').click();await page.locator('#recovery-status').filter({hasText:'购买记录已恢复'}).waitFor();
    await page.locator('#my-close').click();
    await page.locator('#portrait-options > summary').click();
    const presets=page.locator('#portrait-choices input:not([value="upload"])'),upload=page.locator('#portrait-choices input[value="upload"]');
    for(let i=0;i<6;i++)await presets.nth(i).check();
    assert.equal(await page.locator('#portrait-choices input:checked').count(),6);assert.equal(await upload.isDisabled(),true);
    const png=await sharp({create:{width:80,height:120,channels:4,background:'#00000000'}}).composite([{input:Buffer.from('<svg width="80" height="120"><rect x="10" y="10" width="60" height="110" fill="#8899aa"/></svg>')}]).png().toBuffer();
    await page.locator('#portrait-file').setInputFiles({name:'my-avatar.png',mimeType:'image/png',buffer:png});
    await page.locator('#portrait-status').filter({hasText:'头像已准备好'}).waitFor();
    assert.equal(await upload.isChecked(),false);assert.equal(await upload.isDisabled(),true);
    assert.equal(await page.locator('#portrait-choices input:checked').count(),6);
    await presets.first().uncheck();assert.equal(await upload.isEnabled(),true);await upload.check();
    await page.waitForFunction(()=>!document.getElementById('download').disabled);
    assert.equal(await page.locator('#portrait-choices input:checked').count(),6);assert.equal(await presets.first().isDisabled(),true);
    // Even a synthetic seventh selection is rejected without removing any chosen portrait.
    await presets.first().evaluate(input=>{input.checked=true;input.dispatchEvent(new Event('change',{bubbles:true}));});
    assert.equal(await presets.first().isChecked(),false);assert.equal(await page.locator('#portrait-choices input:checked').count(),6);
    // Replacing the selected upload at capacity keeps its selection and never adds a seventh.
    await page.locator('#portrait-file').setInputFiles({name:'replacement.png',mimeType:'image/png',buffer:png});
    await page.waitForFunction(()=>document.getElementById('portrait-status').textContent.includes('已选满')&&!document.getElementById('download').disabled);
    assert.equal(await upload.isChecked(),true);assert.equal(await page.locator('#portrait-choices input:checked').count(),6);
    const payload=await page.evaluate(()=>snapshotWork(state.recipe,state.withText));
    const save=async data=>page.evaluate(async input=>{const r=await fetch('/api/works',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)});return {status:r.status,data:await r.json()};},data);
    assert.equal((await save(payload)).status,201);
    payload.recipe.portrait.push({...payload.recipe.portrait[0]});const rejected=await save(payload);assert.equal(rejected.status,400);assert.equal(rejected.data.error,'INVALID_RECIPE');
    await page.locator('#remove-portrait').click();assert.equal(await presets.first().isEnabled(),true);assert.equal(await upload.isDisabled(),true);
    await page.locator('#portrait-clear').click();assert.equal(await page.locator('#portrait-choices input:checked').count(),0);
    assert.equal(await page.locator('#portrait-choices input:not([value="upload"]):enabled').count(),6);
    await page.locator('.gallery-card[data-art-id="career-steps"]').click();await page.locator('#art-download:enabled').waitFor();await page.locator('#art-download').click();await page.locator('#purchase-pay:enabled').waitFor();
    const legacyWork=await page.locator('#purchase-image').evaluate(img=>img.src.match(/works\/([a-f0-9]{64})/)[1]),legacyOwner=p.db.prepare('SELECT owner FROM works WHERE id=?').get(legacyWork).owner,legacyOrder='SB'+'c'.repeat(32);
    p.db.prepare("INSERT INTO orders(id,owner,amount,credits,status,created,product_id,work_id) VALUES(?,?,99,0,'PENDING',?,'personalized_download',?)").run(legacyOrder,legacyOwner,Date.now(),legacyWork);
    await page.locator('#purchase-close').click();await page.locator('#art-download').click();await page.locator('#purchase-close-order').waitFor();assert.equal(await page.locator('#purchase-pay').isHidden(),true);assert.match(await page.locator('#purchase-price').innerText(),/0.99/);
    p.gateway.exec=async method=>({code:'10000',out_trade_no:legacyOrder,...(method==='alipay.trade.query'?{total_amount:'0.99',trade_status:'WAIT_BUYER_PAY'}:{})});
    await page.locator('#purchase-close-order').click();await page.locator('#purchase-reorder:enabled').waitFor();await page.locator('#purchase-reorder').click();await page.locator('#purchase-pay:enabled').waitFor();assert.match(await page.locator('#purchase-price').innerText(),/0.10/);assert.equal(p.order(legacyOrder,legacyOwner).amount,99);
    await page.locator('#purchase-close').click();await page.locator('#art-close').click();
    assert.deepEqual(errors,[]);await page.close();
  }finally{await renderer.close();server.closeAllConnections();await new Promise(r=>server.close(r));p.close();}
});
