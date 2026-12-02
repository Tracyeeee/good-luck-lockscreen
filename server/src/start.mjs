import { mkdirSync,existsSync,writeFileSync,unlinkSync } from 'node:fs';
import {resolve,join} from 'node:path';
import { fileURLToPath } from 'node:url';
import { Payments } from './payments.mjs';
import { createCommerceApp } from './commerce-server.mjs';
import {Entitlements} from './entitlements.mjs';
import {Works} from './works.mjs';
import {RenderClient} from './render-client.mjs';
import {FileStore} from './file-store.mjs';
import {backupData} from './backup.mjs';
import {DatabaseSync} from 'node:sqlite';
import { loadSandbox,configPath } from './config.mjs';

if(process.env.NODE_ENV==='production') throw Error('This harness is sandbox-only, not a production checkout.');
process.umask(0o077);
const data=resolve(process.env.WISHLY_DATA_DIR||fileURLToPath(new URL('../data/',import.meta.url)));
mkdirSync(data,{recursive:true});
if(existsSync(join(data,'sandbox.sqlite'))){
  const check=new DatabaseSync(join(data,'sandbox.sqlite'),{readOnly:true});
  let version=0;try{version=check.prepare("SELECT version FROM schema_versions WHERE name='works-files'").get()?.version||0;}catch{}finally{check.close();}
  if(version<3){const backups=join(data,'backups');mkdirSync(backups,{recursive:true,mode:0o700});await backupData(data,join(backups,'before-files-'+Date.now()));console.log('Verified pre-migration backup saved.');}
}
let sandbox={};
if(existsSync(configPath))sandbox=loadSandbox();else console.log('Payment sandbox not configured; preview and accounts remain available.');
const payments=new Payments({file:join(data,'sandbox.sqlite'),...sandbox});
const renderer=new RenderClient(),works=new Works(payments.db,renderer,{files:new FileStore(join(data,'files'))}),accounts=new Entitlements(payments.db);
const app=createCommerceApp({payments,works,accounts,publicOrigin:process.env.PUBLIC_ORIGIN||'',previewDirectory:join(data,'previews'),trustProxy:process.env.TRUST_LOOPBACK_PROXY==='1'});
const port=Number(process.env.PORT||8787);
if(!Number.isInteger(port)||port<1024||port>65535) throw Error('INVALID_PORT');
app.listen(port,'127.0.0.1',()=>{
  console.log(`Sandbox only: http://127.0.0.1:${port}`);
});
const timer=setInterval(()=>payments.reconcile().catch(()=>{}),15000);
timer.unref();
const maintenance=setInterval(()=>{
  const lock=join(data,'backup.lock');try{writeFileSync(lock,String(process.pid),{flag:'wx',mode:0o600});}catch(e){if(e.code!=='EEXIST')console.error('Maintenance lock unavailable');return;}
  try{works.cleanup();payments.db.prepare('DELETE FROM sessions WHERE expires<?').run(Date.now());payments.db.prepare('DELETE FROM account_sessions WHERE expires<?').run(Date.now());}catch(e){console.error('Maintenance failed:',e.code||'MAINTENANCE_ERROR');}finally{unlinkSync(lock);}
  works.recover().catch(()=>{});
},60000);maintenance.unref();
for(const signal of ['SIGINT','SIGTERM']) process.on(signal,()=>{clearInterval(timer);clearInterval(maintenance);app.close(async()=>{await renderer.close();payments.close();process.exit(0);})});
