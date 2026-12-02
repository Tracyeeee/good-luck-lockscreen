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
import { loadSandbox,loadProduction,loadPaymentSettings } from './config.mjs';

process.umask(0o077);
const settings=loadPaymentSettings(),configPath=settings.configPath;
let paymentConfig={};
if(settings.environment==='production')paymentConfig=loadProduction(configPath);
else if(existsSync(configPath))paymentConfig=loadSandbox(configPath);
else console.log('Payment sandbox not configured; previews remain available.');
const data=resolve(process.env.WISHLY_DATA_DIR||fileURLToPath(new URL('../data/',import.meta.url)));
mkdirSync(data,{recursive:true});
const databasePath=join(data,settings.database);
if(settings.environment==='production'&&existsSync(join(data,'sandbox.sqlite')))throw Error('PRODUCTION_REQUIRES_SEPARATE_DATA_DIRECTORY');
if(existsSync(databasePath)){
  const check=new DatabaseSync(databasePath,{readOnly:true});
  let version=0;try{version=check.prepare("SELECT version FROM schema_versions WHERE name='works-files'").get()?.version||0;}catch{}finally{check.close();}
  if(version<3){const backups=join(data,'backups');mkdirSync(backups,{recursive:true,mode:0o700});await backupData(data,join(backups,'before-files-'+Date.now()),{database:settings.database});console.log('Verified pre-migration backup saved.');}
}
const payments=new Payments({file:databasePath,environment:settings.environment,paymentsEnabled:settings.enabled,...paymentConfig});
const renderer=new RenderClient(),works=new Works(payments.db,renderer,{files:new FileStore(join(data,'files'))}),accounts=new Entitlements(payments.db);
const app=createCommerceApp({payments,works,accounts,publicOrigin:process.env.PUBLIC_ORIGIN||'',previewDirectory:join(data,'previews'),trustProxy:process.env.TRUST_LOOPBACK_PROXY==='1'});
const port=Number(process.env.PORT||8787);
if(!Number.isInteger(port)||port<1024||port>65535) throw Error('INVALID_PORT');
app.listen(port,'127.0.0.1',()=>{
  console.log(`${settings.environment}, payments ${settings.enabled?'enabled':'disabled'}: http://127.0.0.1:${port}`);
});
const timer=setInterval(()=>payments.reconcile().catch(()=>{}),15000);
timer.unref();
const maintenance=setInterval(()=>{
  const lock=join(data,'backup.lock');try{writeFileSync(lock,String(process.pid),{flag:'wx',mode:0o600});}catch(e){if(e.code!=='EEXIST')console.error('Maintenance lock unavailable');return;}
  try{works.cleanup();payments.db.prepare('DELETE FROM sessions WHERE expires<?').run(Date.now());payments.db.prepare('DELETE FROM account_sessions WHERE expires<?').run(Date.now());}catch(e){console.error('Maintenance failed:',e.code||'MAINTENANCE_ERROR');}finally{unlinkSync(lock);}
  works.recover().catch(()=>{});
},60000);maintenance.unref();
for(const signal of ['SIGINT','SIGTERM']) process.on(signal,()=>{clearInterval(timer);clearInterval(maintenance);app.close(async()=>{await renderer.close();payments.close();process.exit(0);})});
