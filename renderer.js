"use strict";
(()=>{
function paintTarot(ctx,image,w,h) {
  const background = ctx.createLinearGradient(0,0,w,h);
  background.addColorStop(0,"#251832");
  background.addColorStop(.56,"#39283a");
  background.addColorStop(1,"#171321");
  ctx.fillStyle = background;
  ctx.fillRect(0,0,w,h);
  glow(ctx,w,h,.5,.53,[212,178,135],.33,.7);
  const scale = Math.min(w*.78/image.width,h*.54/image.height);
  const iw = image.width*scale, ih = image.height*scale;
  ctx.save();
  ctx.shadowColor = "#090611";
  ctx.shadowBlur = w*.04;
  ctx.shadowOffsetY = w*.014;
  ctx.drawImage(image,(w-iw)/2,h*.55-ih/2,iw,ih);
  ctx.restore();
}

function rgba(color, opacity) {
  return "rgba(" + color.join(",") + "," + opacity + ")";
}

function glow(ctx, w, h, x, y, color, opacity, radius) {
  const gradient = ctx.createRadialGradient(w*x,h*y,0,w*x,h*y,w*radius);
  gradient.addColorStop(0,rgba(color,opacity));
  gradient.addColorStop(1,rgba(color,0));
  ctx.fillStyle = gradient;
  ctx.fillRect(0,0,w,h);
}

function motif(ctx,w,h,shape,color,opacity) {
  ctx.save();
  ctx.strokeStyle = rgba(color,opacity);
  ctx.lineWidth = Math.max(1,w*.0018);
  const drawArc = (x,y,rx,ry,start,end) => {
    ctx.beginPath();
    ctx.ellipse(w*x,h*y,w*rx,w*ry,0,start,end);
    ctx.stroke();
  };
  const line = (x1,y1,x2,y2) => {
    ctx.beginPath();
    ctx.moveTo(w*x1,h*y1);
    ctx.lineTo(w*x2,h*y2);
    ctx.stroke();
  };
  switch (shape) {
    case "ripple":
      drawArc(.5,.64,.29,.032,.1,Math.PI-.1);
      drawArc(.5,.654,.34,.04,.2,Math.PI-.2);
      break;
    case "pair":
      drawArc(.35,.66,.125,.12,1.2,3.0);
      drawArc(.65,.66,.125,.12,.15,1.94);
      break;
    case "line":
      ctx.beginPath();
      ctx.moveTo(w*.33,h*.72);
      ctx.lineTo(w*.67,h*.43);
      ctx.stroke();
      break;
    case "horizon":
      ctx.beginPath();
      ctx.moveTo(w*.12,h*.62);
      ctx.lineTo(w*.88,h*.62);
      ctx.stroke();
      break;
    case "halo":
      drawArc(.5,.54,.26,.26,3.3,6.1);
      break;
    case "branch":
      line(.22,.79,.43,.52);
      line(.30,.69,.23,.59);
      line(.33,.65,.47,.61);
      line(.37,.60,.31,.50);
      break;
    case "ray":
      line(.43,.68,.22,.53);
      line(.43,.68,.34,.48);
      line(.43,.68,.54,.48);
      break;
    case "terrace":
      line(.20,.62,.80,.62);
      line(.26,.65,.74,.65);
      line(.31,.68,.69,.68);
      break;
  }
  ctx.restore();
}

function paint(target, image, recipe, withText) {
  const {width:w,height:h} = target;
  // Reset the bitmap so earlier draws cannot taint later exports.
  target.width = w;
  const ctx = target.getContext("2d", {alpha:false});
  const scale = Math.max(w/image.width,h/image.height) * (recipe.style.zoom + recipe.variation.zoom);
  const iw = image.width*scale, ih = image.height*scale;
  const crop = recipe.upload?.crop;
  if (recipe.art.style === "tarot") {
    paintTarot(ctx,image,w,h);
  } else {
    ctx.fillStyle = "#1b152a";
    ctx.fillRect(0,0,w,h);
    ctx.drawImage(image,(w-iw)*(crop ?? recipe.variation.x),(h-ih)*(crop ?? .54),iw,ih);
  }
  const color = recipe.color;
  const intensity = recipe.style.intensity;
  const variationColor = recipe.variation.color;
  if (recipe.style.brightness !== 0) {
    ctx.fillStyle = recipe.style.brightness > 0 ? "rgba(246,220,230,.10)" : "rgba(8,5,23,.18)";
    ctx.fillRect(0,0,w,h);
  }
  const shift = (recipe.seed % 37) / 100;
  glow(ctx,w,h,.31+shift,.55,color,.24*intensity,.85);
  if (recipe.variation.zoom) glow(ctx,w,h,recipe.variation.x,.31,variationColor,.33,.98);
  if (recipe.star) glow(ctx,w,h,recipe.star.x,recipe.star.y,recipe.star.color,.42*intensity,1.05);
  motif(ctx,w,h,recipe.motif,recipe.color,.18*intensity);
  if (recipe.element) {
    glow(ctx,w,h,.34,.65,recipe.element.color,.22*intensity,.64);
    motif(ctx,w,h,recipe.element.motif,recipe.element.color,.55*intensity);
  }

  const shade = ctx.createLinearGradient(0,0,0,h);
  shade.addColorStop(0,"rgba(12,8,28,.45)");
  shade.addColorStop(.28,"rgba(12,8,28,.03)");
  shade.addColorStop(.65,"rgba(12,8,28,0)");
  shade.addColorStop(1,withText ? "rgba(12,8,28,.66)" : "rgba(12,8,28,.20)");
  ctx.fillStyle = shade;
  ctx.fillRect(0,0,w,h);

  portraits.draw(ctx,recipe.portrait,w,h);

  if (withText) {
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = recipe.element?.textColor ?? "#fff2ff";
    ctx.shadowColor = "rgba(18,9,33,.9)";
    ctx.shadowBlur = w*.018;
    ctx.font = '600 ' + Math.round(w*.054) + 'px "Songti SC","SimSun","Microsoft YaHei",serif';
    ctx.fillText(recipe.phrase,w/2,h*.843,w*.82);
    const note = recipe.wish;
    if (note) {
      const chars = Array.from(note);
      const text = chars.length > 25 ? chars.slice(0,24).join("") + "…" : chars.join("");
      ctx.fillStyle = "#eadcef";
      ctx.font = Math.round(w*.027) + 'px "Microsoft YaHei","PingFang SC",sans-serif';
      ctx.fillText(text,w/2,h*.884,w*.80);
    }
    ctx.shadowBlur = 0;
  }
}


globalThis.WishlyRenderer={paint};
})();
