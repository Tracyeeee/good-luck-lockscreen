"use strict";
globalThis.WishlyCommerce=(()=>{
  const el=id=>document.getElementById(id),dialog=el('purchase-dialog');
  let pending=null,work=null,order=null,authenticated=false,busy=false,resume=false;
  const errors={AUTH_REQUIRED:'当前购买会话不可用，请确认浏览器允许本站 Cookie，再重新打开作品。已付款订单不要重复支付。',INVALID_ACCOUNT:'账号需为 4–32 位字母数字或下划线，密码需为 12–128 位。',INVALID_CREDENTIALS:'账号或密码不正确。',ACCOUNT_EXISTS:'这个账号已存在，请登录或更换账号。',RATE_LIMITED:'操作较频繁，请稍后重试。',RENDERER_BUSY:'正在处理其他作品，请稍后重试。',RENDERER_NOT_CONFIGURED:'服务器尚未配置图片合成，请稍后重试。',SANDBOX_NOT_CONFIGURED:'支付宝沙箱尚未配置，暂不能付款。',PAYMENT_REQUIRED:'尚未确认购买，请先查询订单。',DOWNLOAD_EXPIRED:'下载链接已过期，请重新点击下载。',DOWNLOAD_NOT_READY:'已付款，下载准备中，请稍后重试。',QUERY_NOT_CONFIRMED:'支付结果仍在确认，请稍后查询，避免重复付款。',WORK_NOT_FOUND:'作品暂不可用，请查看订单或联系站点运营者。'};
  const status=text=>{el('purchase-status').textContent=text;};
  Object.assign(errors,{INVALID_RECOVERY_CODE:'找回码不正确或已失效，请检查后重试。',LOGOUT_REQUIRED:'请先退出账号，再恢复访客购买记录。',ORDER_EXPIRED:'付款时限已到，请查询此订单结果；确认关闭后可重新下单。',STORAGE_BUSY:'文件服务暂时繁忙，请稍后重试。已付款订单不要再次支付。',RENDER_TIMEOUT:'图片处理超时，请重试当前作品。已付款权益会保留。'});
  async function api(path,method='GET',data){
    let response;try{response=await fetch(path,{method,headers:data?{'Content-Type':'application/json'}:{},credentials:'same-origin',...(data?{body:JSON.stringify(data)}:{})});}catch{throw Error('网络连接失败，请重试。已付款订单不要重复支付。');}
    const type=response.headers.get('content-type')||'';
    if(!type.includes('application/json'))throw Error('当前页面未连接购买后端。请从本站 Node 服务打开，免费制作仍可使用。');
    const result=await response.json();if(!response.ok)throw Error(errors[result.error]||'操作未完成，请重试或稍后查看订单。');return result;
  }
  function actions(){
    if(!el('purchase-pay'))return;
    el('purchase-pay').hidden=(!pending&&!order)||(order&&order.status!=='PENDING');
    el('purchase-pay').disabled=busy;
    el('purchase-refresh').hidden=!order;el('purchase-refresh').disabled=busy;
    el('purchase-download').hidden=order?.status!=='PAID';el('purchase-download').disabled=busy;
  }
  async function run(fn){if(busy)return;busy=true;actions();try{await fn();}catch(e){status(e.message);}finally{busy=false;actions();}}
  async function environment(){
    const me=await api('/api/me');authenticated=me.authenticated;
    el('purchase-mode').textContent=me.sandbox?'支付宝沙箱测试 · 非正式交易。上线前还需完成签约与正式配置。':'支付宝支付';
    if(!me.configured)el('purchase-mode').textContent+=' 当前尚未配置支付。';
    el('purchase-auth').hidden=authenticated;actions();return me;
  }
  function describe(name,kind){el('purchase-name').textContent=name;el('purchase-type').textContent=kind==='wallpaper_download'?'普通壁纸下载 · 当前这张':'个性化壁纸下载 · 当前版本';el('purchase-price').textContent=kind==='wallpaper_download'?'¥0.10':'¥0.99';}
  async function purchase(input,canvas){
    if(busy)return;
    pending=JSON.parse(JSON.stringify(input));work=null;order=null;resume=false;
    describe(input.title,input.kind);
    try{el('purchase-image').src=canvas.toDataURL('image/png');}catch{el('purchase-image').src='/art/'+encodeURIComponent(input.artId)+'.jpg';}
    status('购买当前版本；关闭后继续调整，修改后的版本将单独确认。');
    if(!dialog.open)dialog.showModal();await run(environment);
  }
  function showOrder(){
    if(order.status==='PAID')status('已付款，作品已解锁。点击下载无水印版；失败可重试，不再次收费。');
    else if(order.status==='REFUNDED')status('此订单已退款。');
    else if(order.status==='CLOSED')status('订单已关闭。可返回作品重新确认购买。');
    else status('订单尚未确认付款。若已完成支付宝付款，请查询支付结果，避免重复付款。');actions();
  }
  async function openOrder(id){
    if(!dialog.open)dialog.showModal();resume=true;pending=null;work=null;order=null;
    const me=await environment();
    order=await api('/api/orders/'+encodeURIComponent(id));work={id:order.workId};
    const found=me.orders.find(x=>x.id===id);describe(found?.product_id==='wallpaper_download'?'已购图库作品':'我的个性化作品',found?.product_id);
    el('purchase-image').src='/api/works/'+work.id+'/preview';
    if(order.status==='PENDING'){try{order=await api('/api/orders/'+id+'/refresh','POST');}catch(e){status(e.message);actions();return;}}
    showOrder();
  }
  el('purchase-pay').onclick=()=>run(async()=>{
    if(!work){status('正在保存当前版本并准备高清文件…');work=await api('/api/works','POST',pending);el('purchase-image').src='/api/works/'+work.id+'/preview';}
    if(!order)order=await api('/api/orders','POST',{workId:work.id});
    if(order.status==='PAID'){showOrder();return;}
    sessionStorage.setItem('wishly-return',order.id);
    // Fetch keeps the same-origin check even in embedded browsers whose native
    // form navigation sends a null Origin. Render only our SDK checkout response.
    const checkout=await fetch('/api/orders/'+order.id+'/checkout',{method:'POST',credentials:'same-origin'});
    if(!checkout.ok){const error=await checkout.json();throw Error(errors[error.error]||'暂时无法打开收银台，请稍后重试同一订单。');}
    const html=await checkout.text();document.open();document.write(html);document.close();
  });
  el('purchase-refresh').onclick=()=>run(async()=>{order=await api('/api/orders/'+order.id+'/refresh','POST');showOrder();});
  el('purchase-download').onclick=()=>run(async()=>{
    status('正在准备无水印文件…');const ticket=await api('/api/works/'+(work?.id||order.workId)+'/ticket','POST');
    const response=await fetch(ticket.url,{credentials:'same-origin'});
    if(!response.ok){let message='下载未完成，请重试，不会再次收费。';try{const r=await response.json();message=errors[r.error]||message;}catch{}throw Error(message);}
    const url=URL.createObjectURL(await response.blob()),a=document.createElement('a');a.href=url;a.download='念念-Wishly.png';a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);status('下载已发起。如未保存成功，可再次下载，不重复收费。');
  });
  el('account-form').onsubmit=event=>{event.preventDefault();const mode=event.submitter?.value||'login';run(async()=>{
    await api('/api/auth/'+mode,'POST',{username:el('account-name').value,password:el('account-password').value});el('account-password').value='';
    await environment();status('已登录，可以购买当前版本。');
    const id=sessionStorage.getItem('wishly-return');if(resume&&id)await openOrder(id);
  });};
  el('purchase-close').onclick=()=>{if(!busy)dialog.close();};
  dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
  function node(tag,text){const n=document.createElement(tag);if(text)n.textContent=text;return n;}
  async function my(){
    const drawer=el('my-dialog');if(!drawer.open)drawer.showModal();el('my-status').textContent='正在读取…';
    try{
      const me=await api('/api/me');authenticated=me.authenticated;el('my-login').hidden=authenticated;el('my-logout').hidden=!authenticated;
      el('my-works').replaceChildren();el('my-orders').replaceChildren();
      el('my-status').textContent=authenticated?'已登录。已购同版本可重复下载。':'访客可直接购买。同一版本重复下载不收费；可保存找回码或选择登录，方便换设备找回。';
      el('guest-recovery').hidden=authenticated;
      for(const w of me.works){const row=node('article');row.className='my-item';const img=node('img');img.src='/api/works/'+w.id+'/preview';img.alt=w.title;row.append(img,node('h4',w.title));const b=node('button','下载已购作品');b.className='button secondary';b.onclick=()=>{drawer.close();run(()=>openOrder(w.order_id));};row.append(b);el('my-works').append(row);}
      if(!me.works.length)el('my-works').textContent='还没有已购作品，先免费做一张喜欢的壁纸。';
      const labels={PENDING:'待付款／待确认',PAID:'已付款',CLOSED:'已关闭',REFUNDED:'已退款'};
      for(const o of me.orders){if(!o.work_id)continue;const row=node('article');row.className='my-item';row.append(node('h4',(o.product_id==='wallpaper_download'?'普通壁纸下载':'个性化壁纸下载')+' · ¥'+(o.amount/100).toFixed(2)),node('p',labels[o.status]||o.status),node('p',o.id));const b=node('button','查看订单');b.className='button quiet';b.onclick=()=>{drawer.close();run(()=>openOrder(o.id));};row.append(b);el('my-orders').append(row);}
      if(!me.orders.some(o=>o.work_id))el('my-orders').textContent='暂无订单。';
    }catch(e){el('my-status').textContent=e.message;}
  }
  el('my-open').onclick=my;el('my-close').onclick=()=>el('my-dialog').close();
  el('recovery-create').onclick=async()=>{
    const b=el('recovery-create');if(b.disabled)return;b.disabled=true;
    try{const r=await api('/api/guest/recovery','POST');el('recovery-code').value=r.code;el('recovery-result').hidden=false;el('recovery-code').select();el('recovery-status').textContent='请复制并妥善保存，关闭此页面后不会再次显示。';}catch(e){el('recovery-status').textContent=e.message;}finally{b.disabled=false;}
  };
  el('recovery-form').onsubmit=async e=>{
    e.preventDefault();const b=e.currentTarget.querySelector('button');if(b.disabled)return;b.disabled=true;
    try{await api('/api/guest/restore','POST',{code:el('recovery-input').value.trim()});el('recovery-input').value='';el('recovery-code').value='';el('recovery-result').hidden=true;await my();el('recovery-status').textContent='购买记录已恢复。';}catch(error){el('recovery-status').textContent=error.message;}finally{b.disabled=false;}
  };
  el('my-login').onclick=()=>{el('my-dialog').close();pending=null;order=null;work=null;resume=false;el('purchase-name').textContent='保存你的心愿作品';el('purchase-type').textContent='登录／注册';el('purchase-price').textContent='';el('purchase-image').removeAttribute('src');el('purchase-auth').open=true;dialog.showModal();run(environment);};
  el('my-logout').onclick=async()=>{try{await api('/api/auth/logout','POST');await my();}catch(e){el('my-status').textContent=e.message;}};
  const id=new URLSearchParams(location.search).get('order');
  if(location.pathname==='/payment-return'&&id&&/^SB[a-f0-9]{32}$/.test(id)){
    sessionStorage.setItem('wishly-return',id);run(()=>openOrder(id));
  }
  return {purchase};
})();
