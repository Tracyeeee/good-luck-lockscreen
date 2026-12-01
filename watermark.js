"use strict";
globalThis.WishlyWatermark={draw(canvas){
  const c=canvas.getContext('2d'),w=canvas.width,h=canvas.height;
  c.save();c.translate(w/2,h/2);c.rotate(-Math.PI/7);
  c.font=`500 ${Math.max(14,Math.round(w*.029))}px "Microsoft YaHei",sans-serif`;
  c.textAlign='center';c.textBaseline='middle';
  c.lineWidth=Math.max(1,w*.001);c.strokeStyle='rgba(20,12,35,.28)';c.fillStyle='rgba(255,255,255,.27)';
  for(let y=-h;y<=h;y+=w*.24)for(let x=-w*1.5;x<=w*1.5;x+=w*.49){c.strokeText('念念 Wishly · 预览',x,y);c.fillText('念念 Wishly · 预览',x,y);}
  c.restore();
}};
