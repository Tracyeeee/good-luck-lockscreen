"use strict";
// Effective drawing inputs only; labels, credits and runtime versions are not billable edits.
globalThis.WishlyComposition=(()=>{
  const stable=v=>Array.isArray(v)?v.map(stable):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().filter(k=>v[k]!==undefined).map(k=>[k,stable(v[k])])):v;
  const pick=(v,keys)=>Object.fromEntries(keys.filter(k=>v?.[k]!==undefined).map(k=>[k,v[k]]));
  function visual(r,withText){
    return stable({artId:r.art?.id,upload:r.upload?pick(r.upload,['crop','assetKey','bitmap']):null,
      portrait:(r.portrait||[]).map(p=>({...pick(p,['id','layout','size','opacity','x','y','transform']),...(p.id==='upload'?pick(p,['assetKey','bitmap']):{})})),
      color:r.color,motif:r.motif,style:pick(r.style,['zoom','intensity','brightness']),
      star:r.star?pick(r.star,['x','y','color']):null,element:r.element?pick(r.element,withText?['color','motif','textColor']:['color','motif']):null,
      variation:pick(r.variation,['zoom','x','color']),seed:(r.seed||0)%37,withText:withText===true,
      ...(withText?{phrase:r.phrase,wish:r.wish}:{}),});
  }
  function ordinary(input,rules){
    if(input.kind==='wallpaper_download')return true;
    if(input.withText||!input.recipe||input.artId==='upload')return false;
    const art=rules.artworks.find(a=>a.id===input.artId);if(!art)return false;
    const expected=rules.build({theme:art.theme,reference:art.id,style:'soft',wish:'',variation:0});expected.portrait=[];
    return JSON.stringify(visual(input.recipe,false))===JSON.stringify(visual(expected,false));
  }
  function key(job,rules){return JSON.stringify(stable(ordinary(job,rules)?{kind:'wallpaper_download',artId:job.artId}:{kind:job.kind,artId:job.artId,recipe:visual(job.recipe,job.withText)}));}
  return {visual,ordinary,key};
})();
