import test from 'node:test';
import assert from 'node:assert/strict';
import {Payments} from '../src/payments.mjs';
import {Works} from '../src/works.mjs';
import {Entitlements} from '../src/entitlements.mjs';
import {Renderer} from '../src/render.mjs';
import {createCommerceApp} from '../src/commerce-server.mjs';
import sharp from 'sharp';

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
    assert.deepEqual(errors,[]);await page.close();
  }finally{await renderer.close();server.closeAllConnections();await new Promise(r=>server.close(r));p.close();}
});
