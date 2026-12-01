import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { product } from './payments.mjs';

const page=readFileSync(new URL('../web/index.html',import.meta.url));
async function body(req) {
  let text='';
  for await(const chunk of req) {text+=chunk;if(Buffer.byteLength(text)>16384) throw Error('BODY_TOO_LARGE')}
  return text;
}
function form(text) {
  const values=new URLSearchParams(text), result=Object.create(null);
  for(const [key,value] of values) {if(Object.hasOwn(result,key)) throw Error('DUPLICATE_PARAMETER');result[key]=value}
  return result;
}
export function createApp({payments, publicOrigin=''}) {
  if(publicOrigin) {
    const url=new URL(publicOrigin);
    if(url.protocol!=='https:'||url.origin!==publicOrigin||url.username||url.password) throw Error('INVALID_PUBLIC_ORIGIN');
  }
  return createServer(async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('X-Frame-Options','DENY');
    const send=(status,data,type='application/json; charset=utf-8')=>{
      res.writeHead(status,{'Content-Type':type});res.end(type.startsWith('application/json')?JSON.stringify(data):data);
    };
    try {
      const local='http://127.0.0.1:'+serverPort(res);
      const hosts=[new URL(local).host,...(publicOrigin?[new URL(publicOrigin).host]:[])];
      if(!hosts.includes(req.headers.host)) return send(400,{error:'INVALID_HOST'});
      const origin=publicOrigin||local;
      const path=new URL(req.url,local).pathname;
      if(path==='/api/alipay/notify'&&req.method==='POST') {
        try {
          if(!(req.headers['content-type']||'').startsWith('application/x-www-form-urlencoded')) throw Error('INVALID_CONTENT_TYPE');
          payments.notify(form(await body(req)));
          return send(200,'success','text/plain; charset=utf-8');
        } catch {return send(400,'fail','text/plain; charset=utf-8')}
      }
      if(!['GET','POST'].includes(req.method)) return send(405,{error:'METHOD_NOT_ALLOWED'});
      if(req.method==='POST'&&req.headers.origin!==origin) return send(403,{error:'ORIGIN_DENIED'});
      const token=(req.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith('sb_session='))?.slice(11);
      const session=payments.session(token);
      if(session.token) res.setHeader('Set-Cookie',`sb_session=${session.token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800${publicOrigin?'; Secure':''}`);
      if((path==='/'||path==='/payment-return')&&req.method==='GET') return send(200,page,'text/html; charset=utf-8');
      if(path==='/api/me'&&req.method==='GET') return send(200,{sandbox:true,configured:!!payments.gateway,
        notificationConfigured:!!publicOrigin,balance:payments.balance(session.owner),product,orders:payments.list(session.owner)});
      if(path==='/api/orders'&&req.method==='POST') {
        if(!(req.headers['content-type']||'').startsWith('application/json')) return send(415,{error:'INVALID_CONTENT_TYPE'});
        const data=JSON.parse(await body(req));
        const order=payments.create(session.owner,data.productId);
        return send(201,{id:order.id});
      }
      const match=path.match(/^\/api\/orders\/(SB[a-f0-9]{32})\/(checkout|refresh|close|refund|refund-query)$/);
      if(match&&req.method==='POST') {
        if(match[2]==='refresh') {await payments.refresh(match[1],session.owner);return send(200,{ok:true})}
        if(match[2]==='close') {await payments.closeOrder(match[1],session.owner);return send(200,{ok:true})}
        if(match[2]==='refund-query') {const r=await payments.refreshRefund(match[1],session.owner);return send(200,{status:r.status})}
        if(match[2]==='refund') {
          const order=payments.order(match[1],session.owner);
          const r=await payments.refund(order.id,session.owner,(order.amount/100).toFixed(2));
          return send(200,{status:r.status});
        }
        return send(200,payments.checkout(match[1],session.owner,origin,publicOrigin),'text/html; charset=utf-8');
      }
      return send(404,{error:'NOT_FOUND'});
    } catch(error) {
      const known=new Set(['ORDER_NOT_FOUND','ORDER_NOT_PENDING','ORDER_NOT_PAID','REFUND_NOT_FOUND','REFUND_QUERY_TOO_EARLY','INVALID_REFUND_AMOUNT','PAYMENT_RESULT_PENDING','SANDBOX_NOT_CONFIGURED','INVALID_PRODUCT','TRADE_MISMATCH','QUERY_NOT_CONFIRMED','INVALID_AMOUNT','UNKNOWN_TRADE_STATUS','INVALID_TRADE_NO','BODY_TOO_LARGE']);
      const message=known.has(error.message)?error.message:'REQUEST_FAILED';
      return send(message==='ORDER_NOT_FOUND'?404:message==='SANDBOX_NOT_CONFIGURED'?503:400,{error:message});
    }
  });
}
function serverPort(res) {return res.socket.localPort}
