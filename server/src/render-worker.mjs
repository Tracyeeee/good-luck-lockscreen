import {Renderer} from './render.mjs';
const renderer=new Renderer();
process.once('message',async job=>{
  let message;
  try{const r=await renderer.render(job);message={final:r.final.toString('base64'),preview:r.preview.toString('base64')};}
  catch(e){message={error:e.message};}
  finally{await renderer.close();process.send(message,()=>process.disconnect());}
});
