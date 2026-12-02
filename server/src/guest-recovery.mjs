import {randomBytes,createHash} from 'node:crypto';
const digest=value=>createHash('sha256').update(value).digest('hex');
export class GuestRecovery {
  constructor(db){this.db=db;db.exec('CREATE TABLE IF NOT EXISTS guest_recovery(code_hash TEXT PRIMARY KEY,owner TEXT UNIQUE NOT NULL,created INTEGER NOT NULL)');}
  issue(owner){const code=randomBytes(24).toString('hex');this.db.prepare('INSERT INTO guest_recovery VALUES(?,?,?) ON CONFLICT(owner) DO UPDATE SET code_hash=excluded.code_hash,created=excluded.created').run(digest(code),owner,Date.now());return code;}
  exists(owner){return !!this.db.prepare('SELECT 1 FROM guest_recovery WHERE owner=?').get(owner);}
  ensure(owner){return this.exists(owner)?null:this.issue(owner);}
  restore(code){
    if(typeof code!=='string'||! /^[a-f0-9]{48}$/.test(code.trim()))throw Error('INVALID_RECOVERY_CODE');
    const row=this.db.prepare('SELECT owner FROM guest_recovery WHERE code_hash=?').get(digest(code.trim()));if(!row)throw Error('INVALID_RECOVERY_CODE');
    const token=randomBytes(32).toString('hex');this.db.prepare('INSERT INTO sessions(token_hash,owner,expires) VALUES(?,?,?)').run(digest(token),row.owner,Date.now()+365*86400000);return token;
  }
  revoke(owner){this.db.prepare('DELETE FROM guest_recovery WHERE owner=?').run(owner);this.db.prepare('DELETE FROM sessions WHERE owner=? OR token_hash=?').run(owner,owner);}
}
