import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';

const digest = value => createHash('sha256').update(value).digest('hex');
const derive = (password,salt) => scryptSync(password,salt,64);
export class Entitlements {
  constructor(db) {
    this.db=db;
    db.exec(`CREATE TABLE IF NOT EXISTS accounts (id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, salt TEXT NOT NULL, password_hash TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS account_sessions (token_hash TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id), expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS entitlement_grants (order_id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id), quantity INTEGER NOT NULL CHECK(quantity>0), remaining INTEGER NOT NULL CHECK(remaining>=0));
      CREATE TABLE IF NOT EXISTS unlocked_works (account_id TEXT NOT NULL REFERENCES accounts(id), work_id TEXT NOT NULL, order_id TEXT NOT NULL REFERENCES entitlement_grants(order_id), created INTEGER NOT NULL, PRIMARY KEY(account_id,work_id));
      CREATE TABLE IF NOT EXISTS generation_reservations (id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id), order_id TEXT NOT NULL REFERENCES entitlement_grants(order_id), status TEXT NOT NULL CHECK(status IN ('RESERVED','SUCCEEDED','RELEASED')), work_id TEXT, created INTEGER NOT NULL);`);
  }
  register(username,password) {
    if(typeof username!=='string'||! /^[a-zA-Z0-9_]{4,32}$/.test(username)||typeof password!=='string'||password.length<12||password.length>128) throw Error('INVALID_ACCOUNT');
    const salt=randomBytes(16).toString('hex'),id=randomBytes(16).toString('hex');
    this.db.prepare('INSERT INTO accounts VALUES (?,?,?,?)').run(id,username.toLowerCase(),salt,derive(password,salt).toString('hex'));
    return id;
  }
  login(username,password) {
    if(typeof username!=='string'||typeof password!=='string'||password.length>128) throw Error('INVALID_CREDENTIALS');
    const row=this.db.prepare('SELECT * FROM accounts WHERE username=?').get(username.toLowerCase());
    if(!row||!timingSafeEqual(derive(password,row.salt),Buffer.from(row.password_hash,'hex'))) throw Error('INVALID_CREDENTIALS');
    const token=randomBytes(32).toString('hex');
    this.db.prepare('INSERT INTO account_sessions VALUES (?,?,?)').run(digest(token),row.id,Date.now()+30*86400000);
    return token;
  }
  authenticate(token) {
    if(typeof token!=='string'||! /^[a-f0-9]{64}$/.test(token)) return null;
    return this.db.prepare('SELECT account_id FROM account_sessions WHERE token_hash=? AND expires>?').get(digest(token),Date.now())?.account_id||null;
  }
  logout(token){this.db.prepare('DELETE FROM account_sessions WHERE token_hash=?').run(digest(token));}
  // Caller must invoke inside the same transaction that confirms a verified paid order.
  grant(orderId,accountId,quantity) {
    if(!Number.isInteger(quantity)||quantity<1) throw Error('INVALID_QUANTITY');
    const prior=this.db.prepare('SELECT * FROM entitlement_grants WHERE order_id=?').get(orderId);
    if(prior) {if(prior.account_id!==accountId||prior.quantity!==quantity) throw Error('GRANT_MISMATCH');return;}
    this.db.prepare('INSERT INTO entitlement_grants VALUES (?,?,?,?)').run(orderId,accountId,quantity,quantity);
  }
  balance(accountId) {return this.db.prepare('SELECT COALESCE(SUM(remaining),0) AS n FROM entitlement_grants WHERE account_id=?').get(accountId).n;}
  reserve(accountId,requestId) {
    if(typeof requestId!=='string'||! /^[a-zA-Z0-9_-]{16,128}$/.test(requestId)) throw Error('INVALID_REQUEST');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const prior=this.db.prepare('SELECT * FROM generation_reservations WHERE id=?').get(requestId);
      if(prior) {if(prior.account_id!==accountId) throw Error('RESERVATION_MISMATCH');this.db.exec('COMMIT');return prior;}
      const grant=this.db.prepare('SELECT order_id FROM entitlement_grants WHERE account_id=? AND remaining>0 ORDER BY rowid LIMIT 1').get(accountId);
      if(!grant) throw Error('INSUFFICIENT_CREDITS');
      this.db.prepare('UPDATE entitlement_grants SET remaining=remaining-1 WHERE order_id=?').run(grant.order_id);
      this.db.prepare("INSERT INTO generation_reservations VALUES(?,?,?,'RESERVED',NULL,?)").run(requestId,accountId,grant.order_id,Date.now());
      this.db.exec('COMMIT');return this.db.prepare('SELECT * FROM generation_reservations WHERE id=?').get(requestId);
    } catch(error) {this.db.exec('ROLLBACK');throw error;}
  }
  finish(accountId,requestId,workId) {
    if(typeof workId!=='string'||! /^[a-f0-9]{64}$/.test(workId)) throw Error('INVALID_WORK');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const r=this.db.prepare('SELECT * FROM generation_reservations WHERE id=? AND account_id=?').get(requestId,accountId);
      if(!r) throw Error('RESERVATION_NOT_FOUND');
      if(r.status==='SUCCEEDED') {if(r.work_id!==workId) throw Error('RESERVATION_MISMATCH');this.db.exec('COMMIT');return;}
      if(r.status!=='RESERVED') throw Error('RESERVATION_CLOSED');
      this.db.prepare('INSERT INTO unlocked_works VALUES(?,?,?,?)').run(accountId,workId,r.order_id,Date.now());
      this.db.prepare("UPDATE generation_reservations SET status='SUCCEEDED',work_id=? WHERE id=?").run(workId,requestId);
      this.db.exec('COMMIT');
    } catch(error) {this.db.exec('ROLLBACK');throw error;}
  }
  release(accountId,requestId) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const r=this.db.prepare('SELECT * FROM generation_reservations WHERE id=? AND account_id=?').get(requestId,accountId);
      if(!r) throw Error('RESERVATION_NOT_FOUND');
      if(r.status==='RELEASED') {this.db.exec('COMMIT');return;}
      if(r.status!=='RESERVED') throw Error('RESERVATION_CLOSED');
      this.db.prepare('UPDATE entitlement_grants SET remaining=remaining+1 WHERE order_id=?').run(r.order_id);
      this.db.prepare("UPDATE generation_reservations SET status='RELEASED' WHERE id=?").run(requestId);
      this.db.exec('COMMIT');
    } catch(error) {this.db.exec('ROLLBACK');throw error;}
  }
  unlock(accountId,workId) {
    if(typeof workId!=='string'||! /^[a-f0-9]{64}$/.test(workId)) throw Error('INVALID_WORK');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if(this.db.prepare('SELECT 1 FROM unlocked_works WHERE account_id=? AND work_id=?').get(accountId,workId)) {this.db.exec('COMMIT');return false;}
      const grant=this.db.prepare('SELECT order_id FROM entitlement_grants WHERE account_id=? AND remaining>0 ORDER BY rowid LIMIT 1').get(accountId);
      if(!grant) throw Error('INSUFFICIENT_CREDITS');
      this.db.prepare('UPDATE entitlement_grants SET remaining=remaining-1 WHERE order_id=? AND remaining>0').run(grant.order_id);
      this.db.prepare('INSERT INTO unlocked_works VALUES (?,?,?,?)').run(accountId,workId,grant.order_id,Date.now());
      this.db.exec('COMMIT');return true;
    } catch(error) {this.db.exec('ROLLBACK');throw error;}
  }
}
