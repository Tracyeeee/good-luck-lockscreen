import { DatabaseSync } from 'node:sqlite';
import { randomBytes, createHash } from 'node:crypto';
import {catalog} from './catalog.mjs';
import {migrate,addColumn} from './migrations.mjs';
import {readCursor,cursorPage} from './pagination.mjs';

export const product = Object.freeze({id:'sandbox-3', name:'好运锁屏沙箱测试次数包', cents:1, credits:3});
export const gatewayUrl = 'https://openapi-sandbox.dl.alipaydev.com/gateway.do';
export function cents(value) {
  if(typeof value==='number'&&Number.isFinite(value)) value=String(value);
  if(typeof value!=='string'||!/^\d{1,8}(\.\d{1,2})?$/.test(value)) throw Error('INVALID_AMOUNT');
  const [whole, fraction='']=value.split('.');
  return Number(whole)*100+Number(fraction.padEnd(2,'0'));
}
export class Payments {
  constructor({file=':memory:', gateway, appId, sellerId,environment='sandbox',paymentsEnabled=true}) {
    if(!['sandbox','production'].includes(environment))throw Error('INVALID_PAYMENT_ENVIRONMENT');
    this.environment=environment;this.prefix=environment==='production'?'PR':'SB';
    this.gateway=gateway; this.appId=appId; this.sellerId=sellerId;this.paymentsEnabled=paymentsEnabled;
    this.db=new DatabaseSync(file);
    try{
      const hasIdentity=this.db.prepare("SELECT 1 FROM sqlite_master WHERE name='payment_environment'").get();
      const identity=hasIdentity?this.db.prepare('SELECT * FROM payment_environment WHERE id=1').get():null;
      if(identity&&(identity.environment!==environment||(identity.app_id&&appId&&identity.app_id!==appId)||(identity.seller_id&&sellerId&&identity.seller_id!==sellerId)))throw Error('PAYMENT_ENVIRONMENT_IDENTITY_MISMATCH');
      if(!identity&&environment==='production'&&this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name IN ('works','orders','sessions','accounts')").get())throw Error('PRODUCTION_REQUIRES_CLEAN_DATABASE');
      this.db.exec('CREATE TABLE IF NOT EXISTS payment_environment(id INTEGER PRIMARY KEY CHECK(id=1),environment TEXT NOT NULL,app_id TEXT,seller_id TEXT)');
      if(!identity)this.db.prepare('INSERT INTO payment_environment VALUES(1,?,?,?)').run(environment,appId||null,sellerId||null);
      else this.db.prepare('UPDATE payment_environment SET app_id=COALESCE(app_id,?),seller_id=COALESCE(seller_id,?) WHERE id=1').run(appId||null,sellerId||null);
    }catch(error){this.db.close();throw error;}
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY, expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY, owner TEXT NOT NULL, amount INTEGER NOT NULL,
        credits INTEGER NOT NULL, status TEXT NOT NULL, trade_no TEXT UNIQUE, created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS credits(order_id TEXT PRIMARY KEY REFERENCES orders(id), owner TEXT NOT NULL,
        amount INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS notifications(id TEXT PRIMARY KEY,order_id TEXT NOT NULL,trade_no TEXT NOT NULL,event TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS refunds(id TEXT PRIMARY KEY,order_id TEXT UNIQUE NOT NULL REFERENCES orders(id),
        amount INTEGER NOT NULL,status TEXT NOT NULL,created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS checks(order_id TEXT PRIMARY KEY,next_check INTEGER NOT NULL);
    `);
    migrate(this.db,'payments',1,()=>{
      for(const field of ['product_id','work_id'])addColumn(this.db,'orders',field,'TEXT');
      addColumn(this.db,'sessions','owner','TEXT');
      this.db.exec('CREATE INDEX IF NOT EXISTS orders_owner_created ON orders(owner,created); CREATE INDEX IF NOT EXISTS sessions_owner ON sessions(owner);');
    });
    this.db.exec(`CREATE TABLE IF NOT EXISTS purchased_works(owner TEXT NOT NULL,work_id TEXT NOT NULL,order_id TEXT NOT NULL UNIQUE REFERENCES orders(id),delivered INTEGER,PRIMARY KEY(owner,work_id));`);
    this.db.exec("CREATE TABLE IF NOT EXISTS payment_events(order_id TEXT PRIMARY KEY,state TEXT NOT NULL)");
  }
  close(){this.db.close()}
  session(token,maxAge=7*86400000) {
    const hash=t=>createHash('sha256').update(t).digest('hex');
    if(token&&/^[a-f0-9]{64}$/.test(token)) {
      const owner=hash(token);
      const row=this.db.prepare('SELECT owner FROM sessions WHERE token_hash=? AND expires>?').get(owner,Date.now());if(row)return {owner:row.owner||owner};
    }
    token=randomBytes(32).toString('hex');
    const owner=hash(token);
    this.db.prepare('INSERT INTO sessions(token_hash,expires,owner) VALUES(?,?,?)').run(owner,Date.now()+maxAge,owner);
    return {owner,token};
  }
  list(owner) {return this.db.prepare(`SELECT o.id,o.amount,o.credits,o.status,o.created,o.product_id,o.work_id,r.id AS refund_id,r.status AS refund_status
    FROM orders o LEFT JOIN refunds r ON r.order_id=o.id WHERE owner=? ORDER BY o.created DESC LIMIT 30`).all(owner)}
  balance(owner) {return this.db.prepare('SELECT COALESCE(SUM(amount),0) AS value FROM credits WHERE owner=?').get(owner).value}
  order(id,owner) {
    if(typeof id!=='string'||!id.startsWith(this.prefix))throw Error('ORDER_NOT_FOUND');
    const order=this.db.prepare('SELECT * FROM orders WHERE id=? AND owner=?').get(id,owner);
    if(!order) throw Error('ORDER_NOT_FOUND');
    return order;
  }
  view(id,owner){
    const o=this.order(id,owner),r=this.db.prepare('SELECT status FROM refunds WHERE order_id=?').get(id);
    const w=o.work_id?this.db.prepare('SELECT title,kind,status FROM works WHERE id=? AND owner=?').get(o.work_id,owner):null;
    return {id:o.id,status:o.status,workId:o.work_id,amount:o.amount,productId:o.product_id||w?.kind,productName:catalog[o.product_id||w?.kind]?.name||'历史测试订单',title:w?.title||'我的壁纸',refundStatus:r?.status||null,downloadAllowed:o.status==='PAID'&&(!r||r.status==='FAILED'),workStatus:w?.status,created:o.created};
  }
  page(owner,cursor){const [time,id]=readCursor(cursor);const rows=this.db.prepare("SELECT id,created FROM orders WHERE owner=? AND work_id IS NOT NULL AND (created<? OR (created=? AND id<?)) ORDER BY created DESC,id DESC LIMIT 21").all(owner,time,time,id);const page=cursorPage(rows);return {...page,items:page.items.map(o=>this.view(o.id,owner))};}
  pendingForWork(owner,id){return this.db.prepare("SELECT o.id FROM orders o JOIN works w ON w.id=o.work_id JOIN works current ON current.id=? WHERE o.owner=? AND o.status='PENDING' AND w.composition_key=current.composition_key ORDER BY o.created DESC LIMIT 1").get(id,owner);}
  create(owner, productId) {
    if(this.environment==='production')throw Error('LEGACY_PRODUCT_NOT_ALLOWED');
    if(!this.gateway) throw Error('SANDBOX_NOT_CONFIGURED');
    if(productId!==product.id) throw Error('INVALID_PRODUCT');
    const id=this.prefix+randomBytes(16).toString('hex');
    this.db.prepare('INSERT INTO orders(id,owner,amount,credits,status,trade_no,created) VALUES(?,?,?,?,?,?,?)').run(id,owner,product.cents,product.credits,'PENDING',null,Date.now());
    return this.order(id,owner);
  }
  createWorkOrder(owner,work){
    if(!this.paymentsEnabled||!this.gateway)throw Error(this.environment==='production'?'PAYMENTS_NOT_ENABLED':'SANDBOX_NOT_CONFIGURED');
    const item=catalog[work.kind];if(!item||work.owner!==owner||work.status!=='READY')throw Error('INVALID_WORK');
    const purchased=this.db.prepare('SELECT order_id FROM purchased_works WHERE owner=? AND work_id=?').get(owner,work.id);
    if(purchased){const o=this.order(purchased.order_id,owner);if(o.status==='PAID')return o;}
    const pending=this.pendingForWork(owner,work.id);
    if(pending)return this.order(pending.id,owner);
    const id=this.prefix+randomBytes(16).toString('hex');
    this.db.prepare("INSERT INTO orders(id,owner,amount,credits,status,created,product_id,work_id) VALUES(?,?,?,0,'PENDING',?,?,?)").run(id,owner,item.cents,Date.now(),item.id,work.id);
    return this.order(id,owner);
  }
  checkout(id,owner,origin,notifyOrigin) {
    if(!this.paymentsEnabled||!this.gateway)throw Error(this.environment==='production'?'PAYMENTS_NOT_ENABLED':'SANDBOX_NOT_CONFIGURED');
    const order=this.order(id,owner);
    if(order.status!=='PENDING') throw Error('ORDER_NOT_PENDING');
    if(Date.now()-order.created>=15*60000)throw Error('ORDER_EXPIRED');
    return this.gateway.pageExecute('alipay.trade.page.pay','POST',{
      returnUrl:origin+'/payment-return?order='+encodeURIComponent(id),
      ...(notifyOrigin?{notifyUrl:notifyOrigin+'/api/alipay/notify'}:{}),
      bizContent:{out_trade_no:id,total_amount:(order.amount/100).toFixed(2),subject:catalog[order.product_id]?.name??product.name,
        product_code:'FAST_INSTANT_TRADE_PAY',timeout_express:Math.max(1,Math.floor((order.created+15*60000-Date.now())/60000))+'m'}
    });
  }
  apply(data, requireSeller=true) {
    if(typeof data.out_trade_no!=='string'||!data.out_trade_no.startsWith(this.prefix))throw Error('ORDER_NOT_FOUND');
    const order=this.db.prepare('SELECT * FROM orders WHERE id=?').get(data.out_trade_no);
    if(!order) throw Error('ORDER_NOT_FOUND');
    if((requireSeller||data.seller_id!=null)&&data.seller_id!==this.sellerId) throw Error('TRADE_MISMATCH');
    if(cents(data.total_amount)!==order.amount) throw Error('TRADE_MISMATCH');
    if(order.trade_no&&data.trade_no!==order.trade_no)throw Error('TRADE_MISMATCH');
    if(!['WAIT_BUYER_PAY','TRADE_CLOSED','TRADE_SUCCESS','TRADE_FINISHED'].includes(data.trade_status)) throw Error('UNKNOWN_TRADE_STATUS');
    if(['TRADE_SUCCESS','TRADE_FINISHED'].includes(data.trade_status)) {
      if(typeof data.trade_no!=='string'||!/^\d{1,64}$/.test(data.trade_no)) throw Error('INVALID_TRADE_NO');
      if(order.trade_no&&order.trade_no!==data.trade_no) throw Error('TRADE_MISMATCH');
      this.db.exec('BEGIN IMMEDIATE');
      try {
        if(order.status!=='REFUNDED') {
          this.db.prepare('UPDATE orders SET status=?,trade_no=? WHERE id=?').run('PAID',data.trade_no,order.id);
          if(order.work_id)this.db.prepare('INSERT OR IGNORE INTO purchased_works(owner,work_id,order_id) VALUES(?,?,?)').run(order.owner,order.work_id,order.id);
          else this.db.prepare('INSERT OR IGNORE INTO credits VALUES(?,?,?)').run(order.id,order.owner,order.credits);
        }
        this.db.exec('COMMIT');
      } catch(error) {this.db.exec('ROLLBACK');throw error}
    } else if(order.status==='PAID'&&data.trade_status==='TRADE_CLOSED') {
      // A verified terminal close after payment indicates a fully refunded trade.
      this.completeRefund({order_id:order.id,id:null});
    } else if(!['PAID','REFUNDED'].includes(order.status)&&data.trade_status==='TRADE_CLOSED') {
      this.db.prepare('UPDATE orders SET status=? WHERE id=?').run('CLOSED',order.id);
    }
    return this.order(order.id,order.owner);
  }
  notify(data) {
    if(data.app_id!==this.appId) throw Error('APP_MISMATCH');
    if(!this.gateway||data.sign_type!=='RSA2'||!data.sign||!this.gateway.checkNotifySignV2(data)) throw Error('INVALID_SIGNATURE');
    if(data.notify_type!=='trade_status_sync'||!data.notify_id||!data.trade_no) throw Error('INVALID_NOTIFICATION');
    const order=this.db.prepare('SELECT * FROM orders WHERE id=?').get(data.out_trade_no);
    if(!order||data.seller_id!==this.sellerId||cents(data.total_amount)!==order.amount) throw Error('TRADE_MISMATCH');
    if(order.trade_no&&data.trade_no!==order.trade_no)throw Error('TRADE_MISMATCH');
    const event=[data.trade_status,data.out_biz_no||'',data.gmt_refund||'',data.refund_fee||''].join('|');
    const prior=this.db.prepare('SELECT * FROM notifications WHERE id=?').get(data.notify_id);
    if(prior) {
      if(prior.order_id!==order.id||prior.trade_no!==data.trade_no||prior.event!==event) throw Error('TRADE_MISMATCH');
      return order;
    }
    // Refund and settlement events never issue purchase credits.
    if(!data.out_biz_no&&!data.gmt_refund&&!data.refund_fee) this.apply(data);
    else {
      // Refund-like notifications trigger a signed query; their amounts alone do not revoke access.
      this.db.prepare('INSERT OR REPLACE INTO checks VALUES(?,0)').run(order.id);
      this.db.prepare("INSERT INTO payment_events(order_id,state) VALUES(?,'PENDING') ON CONFLICT(order_id) DO UPDATE SET state='PENDING'").run(order.id);
    }
    this.db.prepare('INSERT INTO notifications VALUES(?,?,?,?)').run(data.notify_id,order.id,data.trade_no,event);
    return this.order(order.id,order.owner);
  }
  async refresh(id,owner) {
    const order=this.order(id,owner);
    if(!this.gateway) throw Error('SANDBOX_NOT_CONFIGURED');
    // The supplied guide uses the v2 protocol. Require SDK response verification.
    const response=await this.gateway.exec('alipay.trade.query',{bizContent:{out_trade_no:id}},{validateSign:true});
    if(response.code!=='10000') {
      if(response.sub_code==='ACQ.TRADE_NOT_EXIST'&&order.status==='PENDING'&&Date.now()-order.created>=15*60000){this.db.prepare("UPDATE orders SET status='CLOSED' WHERE id=? AND status='PENDING'").run(id);return this.order(id,owner);}
      throw Error('QUERY_NOT_CONFIRMED');
    }
    if(response.out_trade_no!==id) throw Error('TRADE_MISMATCH');
    // Query authenticates the configured merchant; seller_id is not guaranteed in its schema.
    const result=this.apply(response,false);this.db.prepare("UPDATE payment_events SET state='CHECKED' WHERE order_id=?").run(id);return result;
  }
  async execute(method,bizContent) {
    if(!this.gateway) throw Error('SANDBOX_NOT_CONFIGURED');
    const r=await this.gateway.exec(method,{bizContent},{validateSign:true});
    if(r.code!=='10000') throw Error('PAYMENT_RESULT_PENDING');
    return r;
  }
  async closeOrder(id,owner) {
    const order=await this.refresh(id,owner);
    if(order.status==='CLOSED')return order;
    if(order.status!=='PENDING') throw Error('ORDER_NOT_PENDING');
    const r=await this.execute('alipay.trade.close',{out_trade_no:id});
    if(r.out_trade_no!==id) throw Error('TRADE_MISMATCH');
    this.db.prepare("UPDATE orders SET status='CLOSED' WHERE id=? AND status='PENDING'").run(id);
    return this.order(id,owner);
  }
  async refund(id,owner,amountText) {
    const order=this.order(id,owner),amount=cents(amountText);
    if(order.work_id&&this.db.prepare('SELECT delivered FROM purchased_works WHERE order_id=?').get(id)?.delivered)throw Error('REFUND_REQUIRES_SUPPORT');
    // Sandbox pack has no consumption feature; refund the complete unused pack only.
    if(amount!==order.amount||amount<=0) throw Error('INVALID_REFUND_AMOUNT');
    let refund=this.db.prepare('SELECT * FROM refunds WHERE order_id=?').get(id);
    if(!refund) {
      if(order.status!=='PAID') throw Error('ORDER_NOT_PAID');
      refund={id:'RF'+randomBytes(16).toString('hex'),order_id:id,amount,status:'PENDING',created:Date.now()};
      this.db.prepare('INSERT INTO refunds VALUES(?,?,?,?,?)').run(refund.id,id,amount,refund.status,refund.created);
    }
    if(refund.status==='SUCCEEDED') return refund;
    const r=await this.execute('alipay.trade.refund',{out_trade_no:id,refund_amount:(amount/100).toFixed(2),
      out_request_no:refund.id,refund_reason:'沙箱测试次数包退款'});
    if(r.out_trade_no!==id||r.trade_no!==order.trade_no) throw Error('TRADE_MISMATCH');
    if(r.fund_change==='Y') {
      if(cents(r.refund_fee)!==amount) throw Error('TRADE_MISMATCH');
      this.completeRefund(refund);
    }
    return this.db.prepare('SELECT * FROM refunds WHERE id=?').get(refund.id);
  }
  completeRefund(refund) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare("UPDATE refunds SET status='SUCCEEDED' WHERE order_id=?").run(refund.order_id);
      this.db.prepare("UPDATE orders SET status='REFUNDED' WHERE id=?").run(refund.order_id);
      this.db.prepare('UPDATE credits SET amount=0 WHERE order_id=?').run(refund.order_id);
      this.db.prepare('DELETE FROM purchased_works WHERE order_id=?').run(refund.order_id);
      this.db.exec('COMMIT');
    } catch(error) {this.db.exec('ROLLBACK');throw error}
  }
  async refreshRefund(id,owner) {
    const order=this.order(id,owner),refund=this.db.prepare('SELECT * FROM refunds WHERE order_id=?').get(id);
    if(!refund) throw Error('REFUND_NOT_FOUND');
    if(refund.status==='SUCCEEDED') return refund;
    if(Date.now()-refund.created<10000) throw Error('REFUND_QUERY_TOO_EARLY');
    const r=await this.execute('alipay.trade.fastpay.refund.query',{out_trade_no:id,out_request_no:refund.id});
    if(r.out_trade_no!==id||r.trade_no!==order.trade_no||r.out_request_no!==refund.id||cents(r.refund_amount)!==refund.amount) throw Error('TRADE_MISMATCH');
    if(r.refund_status==='REFUND_SUCCESS') this.completeRefund(refund);
    return this.db.prepare('SELECT * FROM refunds WHERE id=?').get(refund.id);
  }
  async reconcile() {
    if(this.reconciling||!this.gateway) return;
    this.reconciling=true;
    try {
      const rows=this.db.prepare(`SELECT o.* FROM orders o LEFT JOIN checks c ON c.order_id=o.id
        WHERE (o.status='PENDING' OR EXISTS(SELECT 1 FROM payment_events e WHERE e.order_id=o.id AND e.state='PENDING')) AND COALESCE(c.next_check,0)<=? ORDER BY COALESCE(c.next_check,0),o.created LIMIT 10`).all(Date.now());
      for(const order of rows) {
        this.db.prepare('INSERT OR REPLACE INTO checks VALUES(?,?)').run(order.id,Date.now()+(Date.now()-order.created>86400000?3600000:60000));
        try {await this.refresh(order.id,order.owner)} catch {/* Unknown results remain pending for retry. */}
      }
      for(const r of this.db.prepare("SELECT r.order_id,o.owner FROM refunds r JOIN orders o ON o.id=r.order_id WHERE r.status='PENDING' AND r.created<? LIMIT 10").all(Date.now()-10000)) {
        try {await this.refreshRefund(r.order_id,r.owner)} catch {/* Preserve original refund request. */}
      }
    } finally {this.reconciling=false}
  }
}
