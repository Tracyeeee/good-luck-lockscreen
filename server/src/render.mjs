import {readFileSync,existsSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {chromium} from 'playwright-core';
import sharp from 'sharp';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';

export const root=fileURLToPath(new URL('../../',import.meta.url));
export const assetRoot=resolve(process.env.WISHLY_ASSET_DIR||join(root,'art'));
const context=vm.createContext({});
vm.runInContext(readFileSync(join(root,'wallpaper.js'),'utf8')+';globalThis.catalog=wallpaper.artworks;globalThis.rules=wallpaper;',context);
vm.runInContext(readFileSync(join(root,'composition.js'),'utf8'),context);
export const composition=context.WishlyComposition,rules=context.rules;
export const artworks=JSON.parse(JSON.stringify(context.catalog));
const scripts=['wallpaper.js','portraits.js','renderer.js','watermark.js'].map(x=>readFileSync(join(root,x),'utf8'));
const sources=new Map();
function original(id){
  if(!artworks.some(a=>a.id===id))throw Error('INVALID_ARTWORK');
  if(!sources.has(id)&&sources.size>=8)sources.delete(sources.keys().next().value);
  if(!sources.has(id))sources.set(id,'data:image/jpeg;base64,'+readFileSync(join(assetRoot,id+'.jpg')).toString('base64'));
  return sources.get(id);
}
async function normalize(data){
  if(typeof data!=='string'||!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(data)||data.length>16e6)throw Error('INVALID_IMAGE');
  const bytes=Buffer.from(data.split(',')[1],'base64');
  return 'data:image/png;base64,'+(await sharp(bytes,{limitInputPixels:20e6}).png().toBuffer()).toString('base64');
}
export class Renderer {
  constructor(){this.waiting=0;this.tail=Promise.resolve();}
  version(job){
    const h=createHash('sha256');for(const script of scripts)h.update(script);
    h.update(readFileSync(join(root,'server/package-lock.json')));
    h.update(process.platform+'|'+(process.env.RENDER_ENV_VERSION||'default'));
    if(job.artId!=='upload')h.update(original(job.artId));
    const pc=vm.createContext({});vm.runInContext(scripts[1]+';globalThis.people=portraits.people;',pc);
    for(const p of job.recipe?.portrait||[])if(p.id!=='upload'){const person=pc.people.find(x=>x.id===p.id);if(!person)throw Error('INVALID_RECIPE');h.update(readFileSync(resolve(assetRoot,person.path.slice(4))));}
    return h.digest('hex');
  }
  async browser(){
    if(!this.instance){
      const executablePath=process.env.CHROMIUM_PATH||['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Google/Chrome/Application/chrome.exe','/usr/bin/chromium','/usr/bin/chromium-browser','/usr/bin/google-chrome'].find(existsSync);
      if(!executablePath)throw Error('RENDERER_NOT_CONFIGURED');
      this.instance=await chromium.launch({executablePath,headless:true});
    }
    return this.instance;
  }
  async render(job){
    if(this.waiting>=4)throw Error('RENDERER_BUSY');
    this.waiting++;
    const result=this.tail.then(()=>this.perform(job));this.tail=result.catch(()=>{});
    try{return await result;}finally{this.waiting--;}
  }
  async perform(job){
    const art=artworks.find(a=>a.id===job.artId)||(job.kind==='personalized_download'&&job.artId==='upload'&&job.recipe?.upload?{id:'upload',name:'我的参考图',description:'用户上传底图'}:null);if(!art)throw Error('INVALID_ARTWORK');
    let recipe=job.recipe;
    if(job.kind==='personalized_download'){
      if(!recipe||recipe.art?.id!==art.id||!Array.isArray(recipe.portrait)||recipe.portrait.length>6)throw Error('INVALID_RECIPE');
      // Only local catalog files or normalized embedded uploads are loaded; no user URLs.
      for(const person of recipe.portrait){
        if(person.id==='upload')person.bitmap=await normalize(person.bitmap);
        else{
          const pc=vm.createContext({});vm.runInContext(scripts[1]+';globalThis.people=portraits.people;',pc);
          const found=pc.people.find(p=>p.id===person.id);if(!found)throw Error('INVALID_RECIPE');
          const bitmap=await sharp(resolve(assetRoot,found.path.slice(4))).resize({width:1200,height:1200,fit:'inside',withoutEnlargement:true}).trim({background:'#00000000',threshold:1}).png().toBuffer();
          person.bitmap='data:image/png;base64,'+bitmap.toString('base64');
        }
      }
    }else if(job.kind!=='wallpaper_download')throw Error('INVALID_PRODUCT');
    const source=job.kind==='personalized_download'&&recipe?.upload?await normalize(recipe.upload.bitmap):original(art.id);
    const browser=await this.browser(),page=await browser.newPage();
    try{
      await page.route('**/*',route=>route.abort());
      await page.setContent('<!doctype html><canvas id="out" width="1080" height="2400"></canvas>');
      for(const content of scripts)await page.addScriptTag({content});
      const output=await page.evaluate(async({job,art,source})=>{
        const image=src=>new Promise((resolve,reject)=>{const i=new Image();i.onload=()=>resolve(i);i.onerror=reject;i.src=src;});
        const canvas=document.querySelector('#out');
        if(job.kind==='wallpaper_download'){
          // Ordinary download is always the canonical gallery image; client recipe is ignored.
          const r=wallpaper.build({theme:art.theme,reference:art.id,style:'soft',wish:'',variation:0});r.portrait=[];
          WishlyRenderer.paint(canvas,await image(source),r,false);
        }else{
          const r=job.recipe;r.art=art;
          r.portrait=await Promise.all(r.portrait.map(async p=>({...p,image:await image(p.bitmap)})));
          WishlyRenderer.paint(canvas,await image(source),r,job.withText===true);
        }
        const final=canvas.toDataURL('image/png');WishlyWatermark.draw(canvas);
        return {final,preview:canvas.toDataURL('image/png')};
      },{job,art,source});
      return {final:Buffer.from(output.final.split(',')[1],'base64'),preview:Buffer.from(output.preview.split(',')[1],'base64')};
    }finally{await page.close();}
  }
  async close(){if(this.instance)await this.instance.close();}
}

export async function previewAsset(file,variant='preview'){
  const thumb=variant==='thumb';
  const base=await sharp(file,{limitInputPixels:25e6}).resize({width:thumb?240:540,height:thumb?534:1200,fit:'inside',withoutEnlargement:true}).png().toBuffer();
  const {width,height}=await sharp(base).metadata();
  const font=thumb?11:17,stepX=thumb?135:250,stepY=thumb?85:130;
  const lines=[];for(let y=25;y<height;y+=stepY)for(let x=0;x<width;x+=stepX)lines.push(`<text x="${x}" y="${y}" fill="white" fill-opacity="0.36" stroke="#241735" stroke-width="0.35" font-size="${font}" font-family="sans-serif">Wishly · 预览</text>`);
  return sharp(base).composite([{input:Buffer.from(`<svg width="${width}" height="${height}">${lines.join('')}</svg>`),blend:'atop'}]).webp({quality:thumb?65:78,alphaQuality:90}).toBuffer();
}
