import {createServer} from 'node:http';
import {readFileSync,realpathSync,statSync} from 'node:fs';
import {join,resolve,extname,sep} from 'node:path';
import {catalog} from './catalog.mjs';
import {root,assetRoot} from './render.mjs';
import {PreviewCache} from './preview-cache.mjs';
import {GuestRecovery} from './guest-recovery.mjs';

const staticFiles=new Set(['index.html','style.css','app.js','wallpaper.js','composition.js','portraits.js','person-cutout.js','bazi.js','renderer.js','watermark.js','commerce.js','commerce.css','vendor/lunar.js']);
async function body(req,max=65536){let length=0;const chunks=[];for await(const chunk of req){length+=chunk.length;if(length>max)throw Error('BODY_TOO_LARGE');chunks.push(chunk);}return Buffer.concat(chunks).toString('utf8');}
function parseForm(text){const out=Object.create(null);for(const [k,v]of new URLSearchParams(text)){if(Object.hasOwn(out,k))throw Error('DUPLICATE_PARAMETER');out[k]=v;}return out;}
export function createCommerceApp({payments,works,accounts,publicOrigin='',previewDirectory,trustProxy=false}){
  if(publicOrigin){const u=new URL(publicOrigin);if(u.protocol!=='https:'||u.origin!==publicOrigin)throw Error('INVALID_PUBLIC_ORIGIN');}
  const production=payments.environment==='production';if(production&&!publicOrigin)throw Error('PRODUCTION_ORIGIN_REQUIRED');
  const sessionName=production?'wishly_prod_session':'wishly_session',guestName=production?'wishly_prod_guest':'wishly_guest',secure=production||!!publicOrigin?'; Secure':'';
  const assetCache=new PreviewCache({directory:previewDirectory}),limits=new Map(),refreshes=new Map(),recovery=new GuestRecovery(payments.db);
  const orderView=(id,owner)=>{const o=payments.view(id,owner),w=o.workId?works.get(o.workId,owner):null;return {...o,requiresReview:o.status==='PENDING'&&!!w&&(o.amount!==w.amount||o.productId!==w.productId)};};
  const workView=w=>({...w,pendingOrderId:w.purchased?null:payments.pendingForWork(w.owner,w.id)?.id||null});
  function limit(key,max,interval=600000){const now=Date.now();for(const [k,r]of limits)if(r.until<now)limits.delete(k);let r=limits.get(key);if(!r){r={n:0,until:now+interval};limits.set(key,r);}if(++r.n>max)throw Error('RATE_LIMITED');}
  return createServer(async(req,res)=>{
    res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Frame-Options','DENY');
    const send=(status,value,type='application/json; charset=utf-8')=>{res.writeHead(status,{'Content-Type':type});res.end(type.startsWith('application/json')?JSON.stringify(value):value);};
    try{
      const local='http://127.0.0.1:'+res.socket.localPort,origin=publicOrigin||local;
      if(![new URL(local).host,...(publicOrigin?[new URL(publicOrigin).host]:[])].includes(req.headers.host))return send(400,{error:'INVALID_HOST'});
      const url=new URL(req.url,local),path=url.pathname;
      // Only a loopback Nginx configured to overwrite X-Real-IP may be trusted.
      const peer=req.socket.remoteAddress,ip=trustProxy&&['127.0.0.1','::1'].includes(peer)&&/^[a-fA-F0-9.:]{3,45}$/.test(req.headers['x-real-ip']||'')?req.headers['x-real-ip']:peer;
      if(path==='/api/alipay/notify'&&req.method==='POST'){
        try{if(!(req.headers['content-type']||'').startsWith('application/x-www-form-urlencoded'))throw Error();payments.notify(parseForm(await body(req)));return send(200,'success','text/plain');}catch{return send(400,'fail','text/plain');}
      }
      if(!['GET','POST'].includes(req.method))return send(405,{error:'METHOD_NOT_ALLOWED'});
      if(req.method==='POST'&&req.headers.origin!==origin)return send(403,{error:'ORIGIN_DENIED'});
      const readCookie=name=>(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(name+'='))?.slice(name.length+1);
      const token=readCookie(sessionName);
      const accountId=accounts.authenticate(token);
      const guestToken=readCookie(guestName);
      let guest=null;
      if(!accountId&&guestToken&&/^[a-f0-9]{64}$/.test(guestToken)){
        const found=payments.session(guestToken,365*86400000);
        if(!found.token)guest=found;
        else payments.db.prepare('DELETE FROM sessions WHERE token_hash=?').run(found.owner);
      }
      if(!accountId&&!guest&&((path==='/api/me'&&req.method==='GET')||(path==='/api/works'&&req.method==='POST'))){
        limit('guest:'+ip,120);
        guest=payments.session(undefined,365*86400000);res.setHeader('Set-Cookie',`${guestName}=${guest.token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=31536000${secure}`);
      }
      const owner=accountId||guest?.owner;
      const json=async()=>{if(!(req.headers['content-type']||'').startsWith('application/json'))throw Error('INVALID_CONTENT_TYPE');return JSON.parse(await body(req,path==='/api/works'?32*1024*1024:16384));};
      if(path==='/api/guest/restore'&&req.method==='POST'){
        if(accountId)throw Error('LOGOUT_REQUIRED');limit('recovery:'+ip,8);
        const token=recovery.restore((await json()).code);res.setHeader('Set-Cookie',`${guestName}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=31536000${secure}`);return send(200,{ok:true});
      }
      if(path==='/api/me'&&req.method==='GET')return send(200,{sandbox:!production,environment:payments.environment,configured:!!payments.gateway&&payments.paymentsEnabled,authenticated:!!accountId,guest:!accountId,recoveryExists:!accountId&&recovery.exists(owner),catalog:Object.values(catalog),...(url.searchParams.get('summary')==='1'?{}:{orders:payments.list(owner),works:works.list(owner)})});
      if(['/api/auth/register','/api/auth/login'].includes(path)&&req.method==='POST'){
        limit('auth:'+ip,30);
        const data=await json();if(path.endsWith('register')){limit('register:'+ip,5);accounts.register(data.username,data.password);}
        const session=accounts.login(data.username,data.password);
        const id=accounts.authenticate(session);
        if(guest){
          payments.db.exec('BEGIN IMMEDIATE');
          try{
            for(const table of ['works','orders','purchased_works','download_tickets'])payments.db.prepare(`UPDATE ${table} SET owner=? WHERE owner=?`).run(id,guest.owner);
            recovery.revoke(guest.owner);
            payments.db.exec('COMMIT');
          }catch(error){payments.db.exec('ROLLBACK');accounts.logout(session);throw error;}
        }
        res.setHeader('Set-Cookie',[`${sessionName}=${session}; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000${secure}`,`${guestName}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure}`]);return send(200,{ok:true});
      }
      if(path==='/api/auth/logout'&&req.method==='POST'){
        if(token)accounts.logout(token);res.setHeader('Set-Cookie',`${sessionName}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure}`);return send(200,{ok:true});
      }
      if(path.startsWith('/api/')){
        if(!owner)return send(401,{error:'AUTH_REQUIRED'});
        if(path==='/api/guest/recovery'&&req.method==='POST'){if(accountId)throw Error('GUEST_REQUIRED');limit('code:'+owner,5);const data=req.headers['content-type']?await json():{};return send(200,{code:data.rotate===true?recovery.issue(owner):recovery.ensure(owner),exists:true});}
        if(path==='/api/my/works'&&req.method==='GET')return send(200,works.page(owner,url.searchParams.get('cursor')));
        if(path==='/api/my/orders'&&req.method==='GET')return send(200,payments.page(owner,url.searchParams.get('cursor')));
        if(path==='/api/works'&&req.method==='POST'){
          limit('works:'+owner,30,3600000);limit('works-ip:'+ip,60,3600000);return send(201,workView(await works.save(owner,await json())));
        }
        let m=path.match(/^\/api\/works\/([a-f0-9]{64})\/(preview|ticket|state)$/);
        if(m){if(m[2]==='state'&&req.method==='GET')return send(200,workView(works.get(m[1],owner)));
          if(m[2]==='preview'&&req.method==='GET'){const size=url.searchParams.get('size')||undefined,b=await works.preview(m[1],owner,size);if(!b)throw Error('DOWNLOAD_NOT_READY');return send(200,b,size?'image/webp':'image/png');}
          if(m[2]==='ticket'&&req.method==='POST')return send(200,{url:'/api/downloads/'+await works.ticket(m[1],owner)});}
        m=path.match(/^\/api\/downloads\/([a-f0-9]{64})$/);
        if(m&&req.method==='GET'){const bytes=works.download(m[1],owner);res.setHeader('Content-Disposition','attachment; filename="Wishly.png"');return send(200,bytes,'image/png');}
        if(path==='/api/orders'&&req.method==='POST'){const data=await json();const o=payments.createWorkOrder(owner,works.get(data.workId,owner));return send(201,orderView(o.id,owner));}
        m=path.match(/^\/api\/orders\/((?:SB|PR)[a-f0-9]{32})(?:\/(checkout|refresh|close|refund|refund-query))?$/);
        if(m){
          const o=payments.order(m[1],owner);
          if(!m[2]&&req.method==='GET')return send(200,orderView(o.id,owner));
          if(req.method==='POST'){
            if(m[2]==='checkout'){if(orderView(o.id,owner).requiresReview)throw Error('ORDER_REVIEW_REQUIRED');return send(200,payments.checkout(o.id,owner,origin,publicOrigin),'text/html; charset=utf-8');}
            if(m[2]==='refresh'){
              for(const [id,time] of refreshes)if(Date.now()-time>60000)refreshes.delete(id);
              const last=refreshes.get(o.id)||0;if(Date.now()-last<5000)throw Error('RATE_LIMITED');refreshes.set(o.id,Date.now());
              await payments.refresh(o.id,owner);return send(200,orderView(o.id,owner));
            }
            if(m[2]==='close'){await payments.closeOrder(o.id,owner);return send(200,{ok:true});}
            // Refunds are handled via support until the actual refund policy is published.
          }
        }
        return send(404,{error:'NOT_FOUND'});
      }
      if(req.method!=='GET')return send(405,{error:'METHOD_NOT_ALLOWED'});
      const file=(path==='/'||path==='/payment-return')?'index.html':path.slice(1);
      if(staticFiles.has(file)){
        const mime={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8'}[extname(file)];
        return send(200,readFileSync(join(root,file)),mime);
      }
      if(/^vendor\/selfie-segmentation\/[a-zA-Z0-9_.-]+$/.test(file)){
        const base=realpathSync(join(root,'vendor','selfie-segmentation')),candidate=realpathSync(join(root,file));
        if(!candidate.startsWith(base+sep)||!statSync(candidate).isFile())return send(404,{error:'NOT_FOUND'});
        const mime=extname(file)==='.js'?'text/javascript; charset=utf-8':extname(file)==='.wasm'?'application/wasm':'application/octet-stream';
        return send(200,readFileSync(candidate),mime);
      }
      if(/^art\/[a-zA-Z0-9_./-]+\.(jpg|jpeg|png|webp)$/i.test(file)){
        const base=realpathSync(assetRoot),candidate=realpathSync(resolve(assetRoot,file.slice(4)));
        if(!candidate.startsWith(base+sep)||!statSync(candidate).isFile())return send(404,{error:'NOT_FOUND'});
        const variant=url.searchParams.get('size')==='thumb'?'thumb':'preview';
        const asset=await assetCache.get(candidate,variant);
        res.setHeader('Cache-Control','public, max-age=86400');res.setHeader('ETag',asset.etag);
        if(req.headers['if-none-match']===asset.etag){res.writeHead(304);return res.end();}
        return send(200,asset.bytes,'image/webp');
      }
      return send(404,{error:'NOT_FOUND'});
    }catch(error){
      const name=String(error.message||'');
      if(name==='PAYMENTS_NOT_ENABLED')return send(503,{error:name});
      if(name==='REFUND_PENDING')return send(409,{error:name});
      if(['INVALID_CURSOR','INVALID_PREVIEW_SIZE'].includes(name))return send(400,{error:name});
      if(['STORAGE_BUSY','RENDER_TIMEOUT','RENDERER_BUSY'].includes(name))return send(503,{error:name});
      if(['INVALID_RECOVERY_CODE','GUEST_REQUIRED','LOGOUT_REQUIRED','ORDER_EXPIRED','ORDER_REVIEW_REQUIRED'].includes(name))return send(400,{error:name});
      const known=new Set(['AUTH_REQUIRED','INVALID_ACCOUNT','INVALID_CREDENTIALS','BODY_TOO_LARGE','INVALID_CONTENT_TYPE','RATE_LIMITED','INVALID_WORK','INVALID_ARTWORK','INVALID_RECIPE','INVALID_IMAGE','RENDERER_BUSY','RENDERER_NOT_CONFIGURED','WORK_NOT_FOUND','PAYMENT_REQUIRED','DOWNLOAD_EXPIRED','DOWNLOAD_NOT_READY','ORDER_NOT_FOUND','ORDER_NOT_PENDING','SANDBOX_NOT_CONFIGURED','QUERY_NOT_CONFIRMED','PAYMENT_RESULT_PENDING']);
      const code=name.includes('UNIQUE constraint failed: accounts.username')?'ACCOUNT_EXISTS':known.has(name)?name:'REQUEST_FAILED';
      return send(code==='AUTH_REQUIRED'?401:code==='PAYMENT_REQUIRED'?403:code.endsWith('NOT_FOUND')?404:code==='RATE_LIMITED'?429:code.endsWith('NOT_CONFIGURED')?503:400,{error:code});
    }
  });
}
