import test from 'node:test';
import assert from 'node:assert/strict';
import {Payments} from '../src/payments.mjs';
import {Works} from '../src/works.mjs';
import {Entitlements} from '../src/entitlements.mjs';
import {Renderer} from '../src/render.mjs';
import {createCommerceApp} from '../src/commerce-server.mjs';

test('mobile page keeps creation, gallery purchase and guest recovery within existing dialogs',async()=>{
  const p=new Payments({gateway:{}}),works=new Works(p.db,{render:async()=>({final:Buffer.from('original'),preview:Buffer.from('preview')})});
  const server=createCommerceApp({payments:p,works,accounts:new Entitlements(p.db)}),renderer=new Renderer();
  await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
  try{
    const browser=await renderer.browser(),page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true}),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
    await page.goto(origin,{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>!document.getElementById('download').disabled);
    await page.locator('#generate').click();await page.waitForFunction(()=>!document.getElementById('download').disabled);
    await page.locator('#download').click();await page.locator('#purchase-pay:enabled').waitFor();
    assert.match(await page.locator('#purchase-price').innerText(),/0.99/);await page.locator('#purchase-close').click();
    await page.locator('.gallery-card').first().click();await page.locator('#art-download:enabled').waitFor();await page.locator('#art-download').click();
    await page.locator('#purchase-pay:enabled').waitFor();assert.match(await page.locator('#purchase-price').innerText(),/0.10/);await page.locator('#purchase-close').click();await page.locator('#art-close').click();
    await page.locator('#my-open').click();await page.locator('#guest-recovery summary').click();await page.locator('#recovery-create').click();
    await page.waitForFunction(()=>document.getElementById('recovery-code').value.length===48);const code=await page.locator('#recovery-code').inputValue();
    await page.locator('#recovery-input').fill(code);await page.locator('#recovery-form button').click();await page.locator('#recovery-status').filter({hasText:'购买记录已恢复'}).waitFor();
    assert.deepEqual(errors,[]);await page.close();
  }finally{await renderer.close();server.closeAllConnections();await new Promise(r=>server.close(r));p.close();}
});
