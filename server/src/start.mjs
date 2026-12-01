import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Payments } from './payments.mjs';
import { createCommerceApp } from './commerce-server.mjs';
import {Entitlements} from './entitlements.mjs';
import {Works} from './works.mjs';
import {Renderer} from './render.mjs';
import { loadSandbox } from './config.mjs';

if(process.env.NODE_ENV==='production') throw Error('This harness is sandbox-only, not a production checkout.');
const data=fileURLToPath(new URL('../data/',import.meta.url));
mkdirSync(data,{recursive:true});
let sandbox={};
try{sandbox=loadSandbox();}catch{console.log('Payment sandbox not configured; preview and accounts remain available.');}
const payments=new Payments({file:data+'sandbox.sqlite',...sandbox});
const renderer=new Renderer(),works=new Works(payments.db,renderer),accounts=new Entitlements(payments.db);
const app=createCommerceApp({payments,works,accounts,publicOrigin:process.env.PUBLIC_ORIGIN||''});
const port=Number(process.env.PORT||8787);
if(!Number.isInteger(port)||port<1024||port>65535) throw Error('INVALID_PORT');
app.listen(port,'127.0.0.1',()=>{
  console.log(`Sandbox only: http://127.0.0.1:${port}`);
});
const timer=setInterval(()=>payments.reconcile().catch(()=>{}),15000);
timer.unref();
for(const signal of ['SIGINT','SIGTERM']) process.on(signal,()=>{clearInterval(timer);app.close(async()=>{await renderer.close();payments.close();process.exit(0);})});
