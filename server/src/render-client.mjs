import {fork,execFile} from 'node:child_process';
import {Renderer} from './render.mjs';
export class RenderClient {
  constructor({timeout=45000,worker=new URL('./render-worker.mjs',import.meta.url)}={}){this.tail=Promise.resolve();this.pending=0;this.child=null;this.identity=new Renderer();this.timeout=timeout;this.worker=worker;this.closed=false;}
  version(job){return this.identity.version(job);}
  async render(job){
    if(this.closed)throw Error('RENDERER_STOPPED');
    if(this.pending>=4)throw Error('RENDERER_BUSY');this.pending++;
    const result=this.tail.then(()=>{if(this.closed)throw Error('RENDERER_STOPPED');return this.perform(job);});this.tail=result.catch(()=>{});
    try{return await result;}finally{this.pending--;}
  }
  terminate(child){
    if(process.platform==='win32')return new Promise(resolve=>execFile('taskkill',['/pid',String(child.pid),'/T','/F'],()=>resolve()));
    try{process.kill(-child.pid,'SIGKILL');}catch{child.kill('SIGKILL');}return Promise.resolve();
  }
  perform(job){return new Promise((resolve,reject)=>{
    const child=fork(this.worker,[],{detached:process.platform!=='win32',stdio:['ignore','ignore','ignore','ipc']});this.child=child;
    let done=false,result;
    const finish=async error=>{if(done)return;done=true;clearTimeout(timer);await this.terminate(child);if(this.child===child)this.child=null;error?reject(error):resolve(result);};
    const timer=setTimeout(()=>finish(Error('RENDER_TIMEOUT')),this.timeout);
    child.once('error',e=>finish(e));child.once('exit',code=>finish(code===0&&result?null:Error('RENDER_WORKER_EXIT')));
    child.once('message',m=>{if(m.error)return finish(Error(m.error));result={final:Buffer.from(m.final,'base64'),preview:Buffer.from(m.preview,'base64')};});
    child.send(job,e=>{if(e)finish(e);});
  });}
  async close(){this.closed=true;if(this.child)await this.terminate(this.child);await this.tail;}
}
