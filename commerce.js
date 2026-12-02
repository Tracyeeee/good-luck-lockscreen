"use strict";
globalThis.WishlyCommerce=(()=>{
  const el=id=>document.getElementById(id),dialog=el('purchase-dialog');
  let pending=null,work=null,order=null,authenticated=false,busy=false,prepared=false,configured=false,recoveryExists=false,resume=false;
  const cursors={works:null,orders:null},loading={works:false,orders:false};let collectionGeneration=0;
  const errors={AUTH_REQUIRED:'购买会话不可用，请确认允许本站 Cookie。已付款订单不要重复支付。',INVALID_ACCOUNT:'账号需为 4–32 位字母数字或下划线，密码需为 12–128 位。',INVALID_CREDENTIALS:'账号或密码不正确。',ACCOUNT_EXISTS:'这个账号已存在，请登录或更换账号。',RATE_LIMITED:'操作较频繁，请稍后重试。',RENDERER_BUSY:'正在处理其他作品，请稍后重试。',RENDERER_NOT_CONFIGURED:'图片服务暂不可用，请稍后重试。',SANDBOX_NOT_CONFIGURED:'支付宝沙箱尚未配置，暂不能付款。',PAYMENT_REQUIRED:'尚未确认购买，请先查询订单。',REFUND_PENDING:'退款处理中，下载暂不可用。请勿重复购买。',DOWNLOAD_EXPIRED:'下载链接已过期，请重新点击下载。',DOWNLOAD_NOT_READY:'已付款，文件正在准备，请稍后重试，不会再次收费。',QUERY_NOT_CONFIRMED:'支付结果仍在确认，请稍后查询，避免重复付款。',PAYMENT_RESULT_PENDING:'支付结果待确认，请稍后查询，避免重复付款。',WORK_NOT_FOUND:'作品暂不可用，请查看订单或联系运营者。',INVALID_RECOVERY_CODE:'找回码不正确或已失效。',LOGOUT_REQUIRED:'请先退出账号，再恢复访客记录。',ORDER_EXPIRED:'付款时限已到，请查询此订单结果；确认关闭后可重新下单。',STORAGE_BUSY:'文件服务暂时繁忙，请稍后重试。已付款订单不要再次支付。',RENDER_TIMEOUT:'图片处理超时，请重试当前作品。已付款权益保留。'};
  const status=text=>{el('purchase-status').textContent=text;};
  errors.ORDER_REVIEW_REQUIRED='这张作品有需要核对的旧订单，请先查询并确认关闭，避免重复付款。';
  errors.PAYMENTS_NOT_ENABLED='正式收款尚未开放，请稍后再试。';
  async function api(path,method='GET',data){
    let response;try{response=await fetch(path,{method,headers:data?{'Content-Type':'application/json'}:{},credentials:'same-origin',...(data?{body:JSON.stringify(data)}:{})});}catch{throw Error('网络连接失败，请重试。已付款订单不要重复支付。');}
    if(!(response.headers.get('content-type')||'').includes('application/json'))throw Error('当前页面未连接购买服务，请通过本站服务打开。');
    const result=await response.json();if(!response.ok)throw Error(errors[result.error]||'操作未完成，请重试或查看订单。');return result;
  }
  function actions(){
    if(!el('purchase-pay'))return;
    el('purchase-pay').hidden=!prepared||!work||!!work.purchased||order?.requiresReview||(!!order&&order.status!=='PENDING');el('purchase-pay').disabled=busy||!configured;
    el('purchase-close-order').hidden=!order?.requiresReview;el('purchase-close-order').disabled=busy;
    el('purchase-refresh').hidden=!order;el('purchase-refresh').disabled=busy;
    el('purchase-download').hidden=order?.status!=='PAID'||!order.downloadAllowed;el('purchase-download').disabled=busy;
    el('purchase-reorder').hidden=order?.status!=='CLOSED';el('purchase-reorder').disabled=busy||!prepared;
    el('purchase-prepare').hidden=(!pending&&!work)||prepared||busy;el('purchase-prepare').disabled=busy;
    el('purchase-save-recovery').hidden=authenticated||order?.status!=='PAID';el('purchase-save-recovery').disabled=busy;
    el('purchase-save-recovery').textContent=recoveryExists?'找回码已生成':'保存访客找回码';
  }
  async function run(fn){if(busy)return;busy=true;actions();try{await fn();}catch(e){status(e.message);}finally{busy=false;actions();}}
  async function environment(){
    const me=await api('/api/me?summary=1');authenticated=me.authenticated;configured=me.configured;recoveryExists=me.recoveryExists;
    el('purchase-mode').textContent=me.sandbox?'支付宝沙箱测试 · 非正式交易。':'支付宝支付';if(!configured)el('purchase-mode').textContent+=' 当前尚未配置支付。';
    el('purchase-auth').hidden=authenticated;actions();return me;
  }
  function describe(value){
    const kind=value.productId||value.kind;el('purchase-name').textContent=value.title||'我的壁纸';
    el('purchase-type').textContent=kind==='wallpaper_download'?'普通壁纸下载 · 当前这张':'个性化壁纸下载 · 当前版本';
    el('purchase-price').textContent=Number.isInteger(value.amount)?'¥'+(value.amount/100).toFixed(2):'确认价格中…';
  }
  async function preview(){
    const img=el('purchase-image');img.src='/api/works/'+work.id+'/preview?size=preview';
    try{await img.decode();}catch{throw Error('预览加载失败，请重试。尚未发起付款。');}
  }
  function showOrder(){
    if(order.requiresReview)status('发现同一作品的旧待确认订单，原金额为 ¥'+(order.amount/100).toFixed(2)+'。请先查单；确认未付并关闭后，再按当前价格重新下单。不会自动修改原订单金额。');
    else if(order.refundStatus==='PENDING')status('退款处理中，下载暂不可用。请勿重复购买。');
    else if(order.status==='PAID')status('已付款，当前版本可直接下载；失败可重试，不再次收费。'+(!authenticated&&!recoveryExists?' 建议保存访客找回码，方便换设备恢复。':''));
    else if(order.status==='REFUNDED')status('此订单已退款，购买权益已撤销。');
    else if(order.status==='CLOSED')status('订单已确认关闭。可以用这张已保存的作品重新下单，无需再次上传。');
    else status('请确认这张作品和订单金额。若已完成付款，请查询支付结果，避免重复付款。');actions();
  }
  async function prepare(){
    prepared=false;status('正在准备当前作品并确认价格…');
    work=await api('/api/works','POST',pending);describe(work);
    if(work.orderId||work.pendingOrderId){order=await api('/api/orders/'+(work.orderId||work.pendingOrderId));if(order.workId!==work.id)work=await api('/api/works/'+order.workId+'/state');describe(order);showOrder();}
    try{await preview();prepared=true;}catch(e){if(order?.status==='PAID'){showOrder();status('已付款，预览暂不可用；仍可尝试下载，不需要重新支付。');return;}throw e;}
    if(order)showOrder();else status('作品已准备好，请确认这张画面和价格后付款。');
  }
  function clearRecoveryDisplay(){el('purchase-recovery-code').value='';el('purchase-recovery-result').hidden=true;}
  async function purchase(input,canvas){
    if(busy)return;pending=JSON.parse(JSON.stringify(input));work=null;order=null;prepared=false;resume=false;clearRecoveryDisplay();
    describe({title:input.title,kind:input.kind});try{el('purchase-image').src=canvas.toDataURL('image/png');}catch{el('purchase-image').removeAttribute('src');}
    if(!dialog.open)dialog.showModal();await run(async()=>{await environment();await prepare();});
  }
  async function openOrder(id){
    if(!dialog.open)dialog.showModal();resume=true;pending=null;work=null;order=null;prepared=false;clearRecoveryDisplay();
    await environment();order=await api('/api/orders/'+encodeURIComponent(id));work=await api('/api/works/'+order.workId+'/state');describe(order);
    try{await preview();prepared=true;}catch{status('预览暂不可用。订单记录和已付款权益会保留。');}
    if(order.status==='PENDING'){try{order=await api('/api/orders/'+id+'/refresh','POST');}catch(e){showOrder();status(e.message);return;}}
    showOrder();
  }
  el('purchase-prepare').onclick=()=>run(pending?prepare:async()=>{await preview();prepared=true;showOrder();});
  el('purchase-pay').onclick=()=>run(async()=>{
    if(!prepared||!work)throw Error('请先等待作品和预览准备完成。');
    if(!order)order=await api('/api/orders','POST',{workId:work.id});
    describe(order);if(order.status!=='PENDING'||order.requiresReview){showOrder();return;}
    sessionStorage.setItem('wishly-return',order.id);
    const checkout=await fetch('/api/orders/'+order.id+'/checkout',{method:'POST',credentials:'same-origin'});
    if(!checkout.ok){const e=await checkout.json();throw Error(errors[e.error]||'暂时无法打开收银台，请查询同一订单。');}
    const html=await checkout.text();document.open();document.write(html);document.close();
  });
  el('purchase-refresh').onclick=()=>run(async()=>{order=await api('/api/orders/'+order.id+'/refresh','POST');describe(order);showOrder();});
  el('purchase-reorder').onclick=()=>run(async()=>{order=await api('/api/orders','POST',{workId:work.id});describe(order);showOrder();});
  el('purchase-close-order').onclick=()=>run(async()=>{await api('/api/orders/'+order.id+'/close','POST');order=await api('/api/orders/'+order.id);work=await api('/api/works/'+order.workId+'/state');describe(order);showOrder();});
  el('purchase-download').onclick=()=>run(async()=>{
    status('正在准备无水印文件…');const ticket=await api('/api/works/'+work.id+'/ticket','POST');const response=await fetch(ticket.url,{credentials:'same-origin'});
    if(!response.ok){let message='下载未完成，请重试，不会再次收费。';try{const r=await response.json();message=errors[r.error]||message;}catch{}throw Error(message);}
    const url=URL.createObjectURL(await response.blob()),a=document.createElement('a');a.href=url;a.download='念念-Wishly.png';a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);status('下载已发起。如未保存成功，可再次下载，不重复收费。');
  });
  el('purchase-save-recovery').onclick=()=>run(async()=>{
    const r=await api('/api/guest/recovery','POST');recoveryExists=true;
    if(!r.code){status('找回码已生成，请使用此前保存的码。需要更换时，可在“我的”中主动重新生成。');return;}
    el('purchase-recovery-code').value=r.code;el('purchase-recovery-result').hidden=false;el('purchase-recovery-code').select();status('请复制并妥善保存找回码；它可以恢复访客购买记录。');
  });
  el('account-form').onsubmit=e=>{e.preventDefault();const mode=e.submitter?.value||'login';run(async()=>{
    await api('/api/auth/'+mode,'POST',{username:el('account-name').value,password:el('account-password').value});el('account-password').value='';clearRecoveryDisplay();
    el('recovery-code').value='';el('recovery-result').hidden=true;await environment();
    if(pending){order=null;await prepare();}else if(order)await openOrder(order.id);else status('已登录，当前访客记录已合并。原访客找回码已失效，请保存账号密码。');
  });};
  el('purchase-close').onclick=()=>{if(!busy)dialog.close();};dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
  function node(tag,text){const n=document.createElement(tag);if(text)n.textContent=text;return n;}
  const labels={PENDING:'待付款／待确认',PAID:'已付款',CLOSED:'已关闭',REFUNDED:'已退款'};
  async function loadPage(kind,reset=false){
    const generation=collectionGeneration;if(loading[kind]===generation)return;loading[kind]=generation;const b=el('my-'+kind+'-more');b.disabled=true;
    try{const result=await api('/api/my/'+kind+(cursors[kind]?'?cursor='+encodeURIComponent(cursors[kind]):''));if(generation!==collectionGeneration)return;
      const list=el('my-'+kind);if(reset)list.replaceChildren();
      for(const item of result.items){
        const row=node('article');row.className='my-item';
        if(kind==='works'){const img=node('img');img.src='/api/works/'+item.id+'/preview?size=thumb';img.alt=item.title;img.loading='lazy';img.decoding='async';img.width=60;img.height=115;row.append(img,node('h4',item.title));}
        else row.append(node('h4',item.productName+' · ¥'+(item.amount/100).toFixed(2)),node('p',item.refundStatus==='PENDING'?'退款处理中':labels[item.status]||item.status),node('p',item.id));
        const button=node('button',kind==='works'?(item.refund_status==='PENDING'?'查看退款进度':'下载已购作品'):'查看订单');button.className='button secondary';button.onclick=()=>{el('my-dialog').close();run(()=>openOrder(kind==='works'?item.order_id:item.id));};row.append(button);list.append(row);
      }
      if(reset&&!result.items.length)list.textContent=kind==='works'?'还没有已购作品，先做一张喜欢的壁纸。':'暂无订单。';cursors[kind]=result.nextCursor;b.hidden=!result.nextCursor;
    }catch(e){if(generation===collectionGeneration)el('my-status').textContent=e.message;}finally{if(loading[kind]===generation){loading[kind]=null;b.disabled=false;}}
  }
  async function my(){
    const drawer=el('my-dialog');if(!drawer.open)drawer.showModal();el('my-status').textContent='正在读取…';
    try{const me=await api('/api/me?summary=1');authenticated=me.authenticated;recoveryExists=me.recoveryExists;el('my-login').hidden=authenticated;el('my-logout').hidden=!authenticated;el('guest-recovery').hidden=authenticated;
      el('recovery-create').textContent=recoveryExists?'重新生成找回码（旧码失效）':'生成找回码';
      el('my-status').textContent=authenticated?'已登录。已购版本可重复下载；请妥善保存账号密码。':'无需登录即可购买。保存访客找回码，方便换设备恢复；相同已购版本重复下载不收费。';
      collectionGeneration++;cursors.works=null;cursors.orders=null;el('my-works').replaceChildren();el('my-orders').replaceChildren();await Promise.all([loadPage('works',true),loadPage('orders',true)]);
    }catch(e){el('my-status').textContent=e.message;}
  }
  for(const kind of ['works','orders'])el('my-'+kind+'-more').onclick=()=>loadPage(kind);
  el('my-open').onclick=my;el('my-close').onclick=()=>el('my-dialog').close();
  el('recovery-create').onclick=async()=>{const b=el('recovery-create');if(b.disabled)return;b.disabled=true;
    try{const r=await api('/api/guest/recovery','POST',{rotate:recoveryExists});recoveryExists=true;b.textContent='重新生成找回码（旧码失效）';if(r.code){el('recovery-code').value=r.code;el('recovery-result').hidden=false;el('recovery-code').select();el('recovery-status').textContent='请复制并妥善保存；重新生成的旧码将失效。';}else el('recovery-status').textContent='已有找回码。需要更换时请主动重新生成。';}catch(e){el('recovery-status').textContent=e.message;}finally{b.disabled=false;}
  };
  el('recovery-form').onsubmit=async e=>{e.preventDefault();const b=e.currentTarget.querySelector('button');if(b.disabled)return;b.disabled=true;
    try{await api('/api/guest/restore','POST',{code:el('recovery-input').value.trim()});el('recovery-input').value='';el('recovery-code').value='';el('recovery-result').hidden=true;await my();el('recovery-status').textContent='购买记录已恢复。';}catch(error){el('recovery-status').textContent=error.message;}finally{b.disabled=false;}
  };
  el('my-login').onclick=()=>{el('my-dialog').close();pending=null;order=null;work=null;prepared=false;resume=false;clearRecoveryDisplay();el('purchase-name').textContent='保存你的心愿作品';el('purchase-type').textContent='登录／注册';el('purchase-price').textContent='';el('purchase-image').removeAttribute('src');el('purchase-auth').open=true;dialog.showModal();run(environment);};
  el('my-logout').onclick=async()=>{try{await api('/api/auth/logout','POST');await my();}catch(e){el('my-status').textContent=e.message;}};
  const id=new URLSearchParams(location.search).get('order');if(location.pathname==='/payment-return'&&id&&/^(?:SB|PR)[a-f0-9]{32}$/.test(id)){sessionStorage.setItem('wishly-return',id);run(()=>openOrder(id));}
  return {purchase};
})();
