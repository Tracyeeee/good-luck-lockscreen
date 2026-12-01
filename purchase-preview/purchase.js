'use strict';
const items=[{id:'career',name:'接心仪 Offer',subtitle:'城市天际线 · 为新的机会留一点期待',image:'../art/career.jpg'},{id:'love',name:'遇见正缘',subtitle:'温柔相遇 · 把期待放进日常',image:'../art/love.jpg'},{id:'wealth',name:'财富积累',subtitle:'丰盛意象 · 看见每一步积累',image:'../art/wealth.jpg'}];
const state={user:false,selected:items[0],personal:false,orders:[],current:null,resume:'gallery'};
const app=document.querySelector('#app'),login=document.querySelector('#login');
const go=route=>{if(location.hash==='#'+route)render();else location.hash=route;};
const button=(text,action,style='primary')=>`<button class="${style}" data-action="${action}">${text}</button>`;
const money=o=>o.personal?'0.99':'0.10';
const title=o=>o.personal?'个性化壁纸制作':'普通壁纸下载';
const current=()=>state.current;
const visual=item=>`<div class="visual"><img src="${item.image}" alt="${item.name}壁纸预览"><small>预览图 · 实际文件参数将在正式接入后展示</small></div>`;
const summary=o=>`<div class="mini"><img src="${o.item.image}" alt="${o.item.name}"><div><h3>${o.item.name}</h3><p>${title(o)} · ${o.personal?'本次配置对应一张成品':'仅当前选中的这一张'}</p><strong>¥${money(o)}</strong></div></div>`;
const labels={pending:'待付款',paid:'已付款 · 待制作',making:'制作中',failed:'制作失败 · 权益已返还',done:'已完成',unknown:'支付结果确认中'};
function render(){
 const route=location.hash.slice(1)||'gallery',o=current();
 document.querySelector('#account').textContent=state.user?'演示账户':'登录';
 if(route==='gallery')app.innerHTML=`<div class="top"><div class="eyebrow">WISHLY COLLECTION</div><h1>给心愿，选一张画面。</h1><p>先看喜欢的，再决定带走哪一张。</p><span class="tag">普通壁纸 ¥0.10／张 · 个性化制作 ¥0.99／次</span></div><div class="grid">${items.map(i=>`<article class="tile"><a href="#detail" data-item="${i.id}"><img src="${i.image}" alt="${i.name}"></a><div class="body"><h3>${i.name}</h3><p>${i.subtitle}</p><a class="secondary" href="#detail" data-item="${i.id}">查看大图 · ¥0.10</a></div></article>`).join('')}</div>`;
 else if(route==='detail'||route==='personal'){
  state.personal=route==='personal';const i=state.selected,p=state.personal;
  app.innerHTML=`<a class="back" href="#gallery">← 返回壁纸灵感</a><div class="split">${visual(i)}<div><div class="eyebrow">${p?'YOUR PERSONAL WALLPAPER':'A LITTLE WISH, EVERY DAY'}</div><h1>${p?'确认你的专属壁纸':i.name}</h1><p>${i.subtitle}</p><div class="card stack"><div><span class="tag">${p?'个性化制作':'图库原图'}</span><div class="price">¥${p?'0.99':'0.10'} <small>／${p?'次':'当前这张'}</small></div></div>${p?'<div><div class="line"><span>心愿</span>接心仪 Offer 等所选主题</div><div class="line"><span>演示配置</span>人物、文字与构图自定义</div><p class="hint">此处展示确认页结构，尚未连接制作台真实草稿。</p></div>':''}<p class="hint">${p?'包含一次制作及成品下载。失败返还制作权益，可重新制作。':'购买仅对应当前选中的这一张。演示方案支持已购同版本重复下载。'}</p><div class="buybar">${button(p?'¥0.99 制作并下载':'¥0.10 下载这张','buy')}</div>${p?'<a href="#detail">← 返回原图详情</a>':'<a class="secondary" href="#personal">用这张做个性化壁纸 ↗</a>'}</div><p class="hint">壁纸承载心愿的视觉表达，不承诺现实结果。</p></div></div>`;
 }else if(route==='checkout'&&o){
  app.innerHTML=`<a class="back" href="#${o.personal?'personal':'detail'}">← 返回作品</a><div class="split">${visual(o.item)}<div><div class="eyebrow">ONE WALLPAPER, ONE WISH</div><h1>确认这份心意。</h1><div class="card">${summary(o)}<div class="line"><span>订单</span>${o.id}</div><div class="line"><span>应付金额</span><strong>¥${money(o)}</strong></div><div class="payment"><span class="alipay">支</span><strong>支付宝</strong><span style="margin-left:auto">◉</span></div><p class="hint">${o.personal?'付款后确认开始制作，制作失败返还本次权益。':'购买当前壁纸版本；已购版本可再次下载。'}<br>原型未配置真实协议、客服和退款服务。</p><div class="buybar">${button('预览支付宝付款流程 ¥'+money(o),'pay')}</div><p class="hint">演示操作不会调用支付宝或创建真实交易。</p></div></div></div>`;
 }else if(route==='payment'&&o){
  app.innerHTML=`<div class="status"><div class="eyebrow">PAYMENT PREVIEW</div><h1>等待支付宝付款</h1><p>真实接入后，这里将跳转到支付宝收银台。</p><div class="card">${summary(o)}<div class="payment"><span class="alipay">支</span>支付宝 · 流程演示</div></div><div class="demo">选择一个演示结果，检查后续页面。<div class="actions">${button('模拟支付成功','paid')}${button('模拟结果待确认','unknown','secondary')}${button('取消付款','cancel','secondary')}</div></div></div>`;
 }else if(route==='result'&&o){
  const pending=o.status==='unknown',done=o.status==='done';
  app.innerHTML=`<div class="status"><div class="symbol">${pending?'◌':'✦'}</div><div class="eyebrow">${pending?'CONFIRMING':'A WISH TO KEEP'}</div><h1>${pending?'正在确认支付结果':o.personal?'已付款，可以开始制作':'已付款，壁纸已解锁'}</h1><p>${pending?'结果尚未确定，请先查看订单，避免重复付款。':o.personal?'准备好后，开始制作你的专属画面。':'这张画面，留给每天看见的心愿。'}</p><div class="card">${summary(o)}</div><div class="actions" style="justify-content:center;margin-top:25px">${pending?button('查看订单','orders'):o.personal&&!done?button('开始制作 · 预留本次权益','start'):button('查看已购作品','works')}</div>${pending?`<div class="demo">演示查单确认后的状态 ${button('模拟查单成功','paid','secondary')}</div>`:''}</div>`;
 }else if(route==='progress'&&o){
  const failed=o.status==='failed',done=o.status==='done';
  app.innerHTML=`<div class="status"><div class="symbol">${done?'✦':failed?'↻':'◌'}</div><h1>${done?'你的专属壁纸做好了':failed?'本次未完成':'正在制作你的壁纸'}</h1><p>${done?'制作权益已确认扣除，作品已保存。':failed?'本次制作权益已返还，可重新制作。此提示不表示款项已退款。':'本次权益已预留。正式版关闭页面后仍可从订单继续查看。'}</p>${visual(o.item)}<div class="actions" style="justify-content:center;margin-top:24px">${done?button('查看我的作品','works'):failed?button('使用返还权益重新制作','start'):''}${button('查看订单','orders','secondary')}</div>${!failed&&!done?`<div class="demo">制作状态演示<div class="actions">${button('模拟制作成功','finish')}${button('模拟制作失败并返还','fail','secondary')}</div></div>`:''}</div>`;
 }else if(route==='works'){
  const owned=state.orders.filter(x=>x.status==='done');app.innerHTML=`<div class="top"><div class="eyebrow">YOUR COLLECTION</div><h1>留在身边的心愿。</h1><p>这里保存已购买和制作完成的作品。原型记录仅保留在本次页面内。</p></div>${owned.length?`<div class="grid">${owned.map(x=>`<article class="tile"><img src="${x.item.image}" alt="${x.item.name}"><div class="body"><span class="tag">已购 · 演示</span><h3>${x.item.name}</h3><p>${title(x)} · ${x.id}</p><a class="primary" download="wishly-demo-${x.item.id}.jpg" href="${x.item.image}">下载演示样图</a></div></article>`).join('')}</div>`:`<div class="card empty"><h2>还没有保存的作品</h2><p>从一张喜欢的壁纸开始。</p><a class="primary" href="#gallery">去选壁纸</a></div>`}`;
 }else if(route==='orders'){
  app.innerHTML=`<div class="top"><div class="eyebrow">YOUR ORDERS</div><h1>每一份心意，都有记录。</h1><p>付款状态与制作状态分别记录。此处均为演示订单。</p></div><div class="stack">${state.orders.length?state.orders.map(x=>`<article class="card order">${summary(x)}<div class="right"><span class="tag">${labels[x.status]}</span><p>${x.id}</p>${button(x.status==='pending'?'继续支付':x.status==='unknown'?'查看支付状态':x.status==='done'?'查看作品':'查看制作',`open:${x.id}`,'secondary')}</div></article>`).join(''):'<div class="card empty"><h2>暂无订单</h2><a class="primary" href="#gallery">浏览壁纸</a></div>'}</div>`;
 }else{go('gallery');return;}
 app.focus({preventScroll:true});window.scrollTo(0,0);
}
function buy(){if(!state.user){state.resume='buy';login.showModal();return;}const prior=state.orders.find(o=>o.item.id===state.selected.id&&o.personal===state.personal);if(prior&&prior.status!=='pending'){state.current=prior;go(prior.status==='done'?'works':prior.status==='unknown'?'result':prior.status==='paid'?'result':'progress');return;}const existing=prior;state.current=existing||{id:'DEMO-'+String(state.orders.length+1).padStart(4,'0'),item:state.selected,personal:state.personal,status:'pending'};if(!existing)state.orders.push(state.current);go('checkout');}
document.addEventListener('click',e=>{
 const item=e.target.closest('[data-item]');if(item)state.selected=items.find(i=>i.id===item.dataset.item);
 const el=e.target.closest('[data-action]');if(!el)return;const a=el.dataset.action,o=current();
 if(a==='buy')buy();else if(a==='pay')go('payment');else if(a==='cancel')go('checkout');else if(a==='paid'){o.status=o.personal?'paid':'done';go('result');}else if(a==='unknown'){o.status='unknown';go('result');}else if(a==='start'&&['paid','failed'].includes(o.status)){o.status='making';go('progress');}else if(a==='finish'&&o.status==='making'){o.status='done';go('progress');}else if(a==='fail'&&o.status==='making'){o.status='failed';go('progress');}else if(['orders','works'].includes(a))go(a);else if(a.startsWith('open:')){state.current=state.orders.find(x=>x.id===a.slice(5));const s=current().status;go(s==='pending'?'checkout':s==='unknown'?'result':s==='done'?'works':s==='paid'?'result':'progress');}
});
document.querySelector('#account').onclick=()=>{state.resume='gallery';login.showModal();};
document.querySelector('#demo-login').onclick=()=>{state.user=true;login.close();if(state.resume==='buy')buy();else render();};
window.addEventListener('hashchange',render);render();
