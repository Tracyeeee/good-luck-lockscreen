"use strict";

const get = id => document.getElementById(id);
const form = get("wish-form");
const canvas = get("canvas");
const download = get("download");
download.addEventListener('click',()=>{
  try{if(state.recipe)WishlyCommerce.purchase(snapshotWork(state.recipe,state.withText),canvas).catch(showRenderError);}catch(error){showRenderError(error);}
});
const dateParts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
  year:"numeric", month:"2-digit", day:"2-digit", timeZone:"Asia/Shanghai",
}).formatToParts(new Date()).map(part => [part.type, part.value]));
const date = [dateParts.year,dateParts.month,dateParts.day].join("-");
get("phone-date").textContent = new Intl.DateTimeFormat("zh-CN", {
  month:"long", day:"numeric", weekday:"long", timeZone:"Asia/Shanghai",
}).format(new Date());
get("birth").max = date;
const state = {input:null, recipe:null, withText:false, variation:0, url:null, renderId:0};
let appliedPersonal = null;
function personalKey(){return JSON.stringify(['zodiac','birth','birth-time','birth-zone','custom-zone'].map(id=>get(id).value));}
function showAppliedPersonal(){const node=get('personal-applied');node.hidden=!appliedPersonal;node.textContent=appliedPersonal?'已采用个人配图：'+[appliedPersonal.value.zodiac,appliedPersonal.value.element&&appliedPersonal.value.element+'元素'].filter(Boolean).join(' · '):'';}
const images = new Map();
let suggestion = null;
let suggestionVersion = 0;
const uploadInput = get("upload-file");
const uploadStatus = get("upload-status");
const uploadHint = uploadStatus.textContent;
let uploaded = null;
let uploadRequest = 0;
const themes = Object.entries(wallpaper.themes);
const artUrl = (id,size='preview') => globalThis.WALLPAPER_ART?.[id] ?? "art/" + id + ".jpg?size="+size+"&v=2";
const exportError = error => error.name === "SecurityError"
  ? "浏览器限制了此页面导出。请在浏览器中打开念念 Wishly 网站后重试。"
  : error.message;

function choices(target, name, entries, selected) {
  target.replaceChildren();
  for (const [value, label, icon] of entries) {
    const option = document.createElement("label");
    option.className = "choice";
    const radio = document.createElement("input");
    radio.type = "radio";
    radio.name = name;
    radio.value = value;
    radio.checked = value === selected;
    option.append(radio);
    if (icon) {
      const symbol = document.createElement("span");
      symbol.className = "theme-icon";
      symbol.setAttribute("aria-hidden", "true");
      symbol.textContent = icon;
      option.append(symbol);
    }
    option.append(document.createTextNode(label));
    target.append(option);
  }
}

function configureTheme(theme, selected = "auto") {
  get("wish").placeholder = wallpaper.themes[theme].example;
  const references = get("references");
  references.replaceChildren();
  get("reference-auto").checked = selected === "auto";
  for (const art of wallpaper.references(theme)) {
    const label = document.createElement("label");
    label.className = "reference-card";
    const radio = document.createElement("input");
    radio.type = "radio";
    radio.name = "reference";
    radio.value = art.id;
    radio.checked = selected === art.id;
    const image = document.createElement("img");
    image.src = artUrl(art.id,'thumb');
    image.decoding='async';image.width=240;image.height=534;
    image.alt = "";
    image.loading = "lazy";
    if (art.style === "tarot") label.classList.add("tarot-card");
    const title = document.createElement("span");
    title.textContent = art.name;
    label.append(radio,image,title);
    references.append(label);
  }
  updateReferenceSummary();
}

function updateReferenceSummary() {
  const id = new FormData(form).get("reference");
  get("reference-summary").textContent = id === "upload" ? "我的参考图"
    : wallpaper.artworks.find(art => art.id === id)?.name ?? "选图、上传或调整氛围";
}

choices(get("themes"), "theme", themes.map(([key,item]) => [key,item.name,item.icon]), "career");
choices(get("styles"), "style", Object.entries(wallpaper.styles).map(([key,item]) => [key,item.name]), "soft");
configureTheme("career");
get("zodiac").add(new Option("请选择", ""));
for (const [name] of wallpaper.zodiac) get("zodiac").add(new Option(name, name));

form.addEventListener("input", event => {
  if (!event.target.closest("#suggestion")) clearSuggestion();
  if (appliedPersonal && ['zodiac','birth','birth-time','birth-zone','custom-zone'].includes(event.target.id)) {
    appliedPersonal=null;showAppliedPersonal();state.input={...state.input,personal:null};render().catch(showRenderError);
  }
});
form.addEventListener("change", event => {
  if (event.target.name === "theme") {
    configureTheme(event.target.value);
    generate(readInput(),{preview:true});
  }
  if (event.target.name === "reference") updateReferenceSummary();
  get("birth-time-field").hidden = !get("birth").value;
  get("birth-zone-field").hidden = !get("birth").value || !get("birth-time").value;
  get("custom-zone-field").hidden = get("birth-zone-field").hidden || get("birth-zone").value !== "other";
});

function setUploadStatus(message, error = false) {
  uploadStatus.textContent = message;
  uploadStatus.toggleAttribute("data-error", error);
}

function readUpload(url) {
  return new Promise((resolve,reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("这张图无法打开。请试试 JPG、PNG 或 WebP。"));
    image.src = url;
  });
}



let uploadedPortrait = null;
let portraitRequest = 0;
let portraitOrder = [];
const maxPortraits = 6; // Matches the work-save and server-render limits.
const portraitChoices = get("portrait-choices");
const clearPortraits = document.createElement("button");
clearPortraits.id = "portrait-clear";
clearPortraits.type = "button";
clearPortraits.className = "portrait-choice";
clearPortraits.textContent = "清空人物";
portraitChoices.append(clearPortraits);
for (const person of [...portraits.people,{id:"upload",name:"我的头像",note:"自己上传"}]) {
  const label = document.createElement("label");
  label.className = "portrait-choice";
  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.name = "portrait";
  checkbox.value = person.id;
  checkbox.disabled = person.id === "upload";
  label.append(checkbox);
  const order = document.createElement("b");
  order.className = "portrait-order";
  order.hidden = true;
  label.append(order);
  if (person.path) {
    const thumb = document.createElement("canvas");
    thumb.width = 100;
    thumb.height = 100;
    thumb.setAttribute("aria-hidden","true");
    label.append(thumb);
    loadPerson(person).then(result => portraits.thumbnail(thumb,result.image)).catch(() => {
      thumb.hidden = true;
    });
  }
  const title = document.createElement("span");
  title.textContent = person.name;
  const note = document.createElement("small");
  note.textContent = person.note;
  label.append(title,note);
  portraitChoices.append(label);
}

let activePortraitId = "";
let portraitGesture = null;
let portraitFrame = null;
const portraitEdits = new Map();

function syncPortraitEditor() {
  const selected=state.recipe?.portrait ?? [];
  const editor=get("portrait-editor");
  const outline=get("portrait-selection");
  editor.hidden=!selected.length;
  canvas.dataset.editable=String(Boolean(selected.length));
  if(!selected.some(person => person.id===activePortraitId)) activePortraitId=selected[0]?.id ?? "";
  const target=get("portrait-target");
  const key=selected.map(person => person.id).join(",");
  if(target.dataset.people!==key) {
    target.replaceChildren(...selected.map(person => new Option(person.name+" · "+(person.note || "自己上传"),person.id)));
    target.dataset.people=key;
  }
  target.value=activePortraitId;
  const edit=portraitEdits.get(activePortraitId) ?? {x:0,y:0,scale:1};
  get("portrait-individual-size").value=Math.round(edit.scale*100);
  get("portrait-scale-value").textContent=Math.round(edit.scale*100)+"%";
  const box=portraits.geometry(selected,canvas.width,canvas.height).find(box => box.person.id===activePortraitId);
  outline.hidden=!box;
  if(!box) return;
  const left=Math.max(0,box.x),top=Math.max(0,box.y);
  const right=Math.min(canvas.width,box.x+box.width),bottom=Math.min(canvas.height,box.y+box.height);
  outline.hidden=right<=left || bottom<=top;
  outline.style.left=(left/canvas.width*100)+"%";
  outline.style.top=(top/canvas.height*100)+"%";
  outline.style.width=((right-left)/canvas.width*100)+"%";
  outline.style.height=((bottom-top)/canvas.height*100)+"%";
  get("portrait-scale-handle").setAttribute("aria-label","拖动缩放"+box.person.name);
}

function previewPortraitEdit() {
  state.input={...state.input,portrait:readPortrait()};
  if(portraitFrame!==null) return;
  portraitFrame=requestAnimationFrame(() => {
    portraitFrame=null;
    render({exportImage:false}).catch(showRenderError);
  });
}

function finishPortraitEdit() {
  if(portraitFrame!==null) cancelAnimationFrame(portraitFrame);
  portraitFrame=null;
  updatePortrait();
}

function startPortraitGesture(event, resize) {
  if(event.button!==0 || portraitGesture) return;
  const rect=canvas.getBoundingClientRect();
  const point={x:(event.clientX-rect.left)/rect.width*canvas.width,y:(event.clientY-rect.top)/rect.height*canvas.height};
  const selected=state.recipe?.portrait ?? [];
  const box=resize ? portraits.geometry(selected,canvas.width,canvas.height).find(box => box.person.id===activePortraitId)
    : portraits.hitTest(selected,canvas.width,canvas.height,point.x,point.y);
  if(!box) return;
  activePortraitId=box.person.id;
  const edit=portraitEdits.get(activePortraitId) ?? {x:0,y:0,scale:1};
  portraitGesture={pointerId:event.pointerId,source:event.currentTarget,resize,rect,box,edit:{...edit},
    clientX:event.clientX,clientY:event.clientY,point};
  event.currentTarget.setPointerCapture(event.pointerId);
  event.preventDefault();
  syncPortraitEditor();
}

function movePortraitGesture(event) {
  const gesture=portraitGesture;
  if(!gesture || event.pointerId!==gesture.pointerId) return;
  const dx=(event.clientX-gesture.clientX)/gesture.rect.width;
  const dy=(event.clientY-gesture.clientY)/gesture.rect.height;
  const next={...gesture.edit};
  if(gesture.resize) {
    const centerX=gesture.box.x+gesture.box.width/2,centerY=gesture.box.y+gesture.box.height/2;
    const original=Math.hypot(gesture.point.x-centerX,gesture.point.y-centerY);
    const current=Math.hypot(gesture.point.x+dx*canvas.width-centerX,gesture.point.y+dy*canvas.height-centerY);
    next.scale=Math.max(.4,Math.min(2.5,gesture.edit.scale*current/Math.max(1,original)));
  } else {
    next.x=Math.max(-1,Math.min(1,gesture.edit.x+dx));
    next.y=Math.max(-1,Math.min(1,gesture.edit.y+dy));
  }
  portraitEdits.set(activePortraitId,next);
  previewPortraitEdit();
  event.preventDefault();
}

function endPortraitGesture(event) {
  if(!portraitGesture || event.pointerId!==portraitGesture.pointerId) return;
  const source=portraitGesture.source;
  portraitGesture=null;
  if(source.hasPointerCapture(event.pointerId)) source.releasePointerCapture(event.pointerId);
  finishPortraitEdit();
}

canvas.addEventListener("pointerdown",event => startPortraitGesture(event,false));
get("portrait-scale-handle").addEventListener("pointerdown",event => startPortraitGesture(event,true));
for(const target of [canvas,get("portrait-scale-handle")]) {
  target.addEventListener("pointermove",movePortraitGesture);
  target.addEventListener("pointerup",endPortraitGesture);
  target.addEventListener("pointercancel",endPortraitGesture);
  target.addEventListener("lostpointercapture",endPortraitGesture);
}
get("portrait-target").addEventListener("change",event => {
  activePortraitId=event.target.value;
  syncPortraitEditor();
});
get("portrait-individual-size").addEventListener("input",event => {
  if(!activePortraitId) return;
  const edit=portraitEdits.get(activePortraitId) ?? {x:0,y:0,scale:1};
  portraitEdits.set(activePortraitId,{...edit,scale:Number(event.target.value)/100});
  get("portrait-scale-value").textContent=event.target.value+"%";
  previewPortraitEdit();
});
get("portrait-individual-size").addEventListener("change",finishPortraitEdit);
get("portrait-individual-reset").addEventListener("click",() => {
  portraitEdits.delete(activePortraitId);
  finishPortraitEdit();
});

for (const [id,layout] of Object.entries(portraits.layouts)) get("portrait-layout").add(new Option(layout.name,id));

function readPortrait() {
  return portraitOrder.flatMap(id => {
    const checkbox = portraitChoices.querySelector('[value="'+id+'"]');
    if (!checkbox.checked) return [];
    const person = id === "upload" ? uploadedPortrait : portraits.people.find(person => person.id === id);
    if (!person) return [];
    return [{...person,transform:portraitEdits.get(id),layout:get("portrait-layout").value,size:Number(get("portrait-size").value),
      opacity:Number(get("portrait-opacity").value),x:Number(get("portrait-x").value),y:Number(get("portrait-y").value)}];
  });
}

function showPortraitSelection() {
  const selected = readPortrait();
  get("portrait-adjust").hidden = !selected.length;
  get("portrait-summary").textContent = selected.length ? "已选 "+selected.length+" / "+maxPortraits+" 人 · 按选择顺序同框" : "最多 "+maxPortraits+" 人 · 自动抠图同框";
  for (const checkbox of portraitChoices.querySelectorAll("input")) {
    checkbox.disabled = (checkbox.value === "upload" && !uploadedPortrait) || (!checkbox.checked && selected.length >= maxPortraits);
    const badge=checkbox.parentElement.querySelector(".portrait-order");
    badge.hidden=!checkbox.checked;
    badge.textContent=String(portraitOrder.indexOf(checkbox.value)+1);
  }
  const credit = get("portrait-credit");
  credit.replaceChildren();
  credit.hidden = !selected.some(person => person.source);
  for (const person of selected.filter(person => person.source)) {
    const link = document.createElement("a");
    link.href = person.source;
    link.target = "_blank";
    link.rel = "noopener";
    link.textContent = person.name+" · "+person.credit;
    credit.append(link,document.createElement("br"));
  }
}

function portraitHint() {
  return portraitOrder.length >= maxPortraits
    ? "已选满 "+maxPortraits+" 个人物（含上传头像），请先取消一位再选择。"
    : "最多同时选择 "+maxPortraits+" 个人物（含上传头像），按选择顺序排列。";
}

function updatePortrait({notice=""} = {}) {
  showPortraitSelection();
  state.input = {...state.input,portrait:readPortrait()};
  get("preview-status").textContent = "预览";
  get("portrait-status").textContent = notice || (portraitOrder.length ? "正在抠图并合成人物，首次加载需要片刻…" : portraitHint());
  clearSuggestion();
  const pending = render(),version = state.renderId;
  pending.then(() => {
    if (version !== state.renderId) return;
    get("portrait-status").textContent = notice || portraitHint();
  }).catch(error => {
    if (version !== state.renderId) return;
    get("portrait-status").textContent=exportError(error);
    showRenderError(error);
  });
}

function resetPortrait() {
  const layout = portraits.layouts[get("portrait-layout").value];
  for (const key of ["x","y","size","opacity"]) get("portrait-"+key).value = layout[key];
}

portraitChoices.addEventListener("change", event => {
  const checkbox=event.target;
  if (checkbox.checked && !portraitOrder.includes(checkbox.value)) {
    if (portraitOrder.length >= maxPortraits) {
      checkbox.checked=false;
      showPortraitSelection();
      get("portrait-status").textContent=portraitHint();
      return;
    }
    portraitOrder.push(checkbox.value);
  }
  else if (!checkbox.checked) portraitOrder=portraitOrder.filter(id => id!==checkbox.value);
  updatePortrait();
});
clearPortraits.addEventListener("click", () => {
  for(const input of portraitChoices.querySelectorAll("input")) input.checked=false;
  portraitOrder=[];
  updatePortrait();
});
get("portrait-layout").addEventListener("change", () => {
  resetPortrait();
  updatePortrait();
});
for (const key of ["x","y","size","opacity"]) get("portrait-"+key).addEventListener("input",updatePortrait);
get("portrait-reset").addEventListener("click", () => {
  portraitEdits.clear();
  get("portrait-layout").value = "group";
  resetPortrait();
  updatePortrait();
});
get("pick-portrait").addEventListener("click", () => get("portrait-file").click());
get("portrait-file").addEventListener("change", async () => {
  const file = get("portrait-file").files[0];
  get("portrait-file").value = "";
  if (!file) return;
  const request = ++portraitRequest;
  const status = get("portrait-status");
  if (file.size > 15*1024*1024 || !/^image\/(jpeg|png|webp)$/.test(file.type)) {
    status.textContent = "请上传 15 MB 以内的 JPG、PNG 或 WebP。";
    return;
  }
  const url = URL.createObjectURL(file);
  status.textContent = "正在读取照片并自动抠图…";
  try {
    const original = await readUpload(url);
    if (request !== portraitRequest) { URL.revokeObjectURL(url); return; }
    if (original.naturalWidth*original.naturalHeight > 60000000) throw new Error("图片尺寸过大，请缩小后重试。");
    const image = await personCutout.extract(original);
    if (request !== portraitRequest) { URL.revokeObjectURL(url); return; }
    if (uploadedPortrait) URL.revokeObjectURL(uploadedPortrait.url);
    portraitEdits.delete("upload");
    uploadedPortrait = {id:"upload",name:"我的头像",image,url,ready:true};
    const checkbox = portraitChoices.querySelector('[value="upload"]');
    checkbox.disabled = false;
    const canSelect = portraitOrder.includes("upload") || portraitOrder.length < maxPortraits;
    checkbox.checked = canSelect;
    if (canSelect && !portraitOrder.includes("upload")) portraitOrder.push("upload");
    let thumb=checkbox.parentElement.querySelector("canvas");
    if(!thumb) {
      thumb=document.createElement("canvas");
      thumb.setAttribute("aria-hidden","true");
      checkbox.parentElement.insertBefore(thumb,checkbox.parentElement.querySelector("span"));
    }
    portraits.thumbnail(thumb,image);
    get("remove-portrait").hidden = false;
    updatePortrait({notice:canSelect ? "" : "头像已准备好。当前已选满 "+maxPortraits+" 人，请先取消一位，再选择“我的头像”。"});
  } catch (error) {
    URL.revokeObjectURL(url);
    if (request === portraitRequest) status.textContent = exportError(error);
  }
});
get("remove-portrait").addEventListener("click", () => {
  ++portraitRequest;
  if (uploadedPortrait) URL.revokeObjectURL(uploadedPortrait.url);
  uploadedPortrait = null;
  portraitOrder=portraitOrder.filter(id => id!=="upload");
  const checkbox = portraitChoices.querySelector('[value="upload"]');
  checkbox.checked=false;
  checkbox.disabled=true;
  checkbox.parentElement.querySelector("canvas")?.remove();
  get("remove-portrait").hidden = true;
  updatePortrait();
});

async function loadPerson(person) {
  if(person.ready) return person;
  const original = person.image ?? await loadImage("portrait:"+person.id,person.path);
  const image = await personCutout.extract(original,person.crop,person.path);
  return {...person,image,ready:true};
}

function loadPortrait(selected) {
  return Promise.all((selected ?? []).map(loadPerson));
}

get("pick-file").addEventListener("click", () => uploadInput.click());
uploadInput.addEventListener("change", async () => {
  const file = uploadInput.files[0];
  uploadInput.value = "";
  if (!file) return;
  const request = ++uploadRequest;
  if (file.size > 15 * 1024 * 1024) {
    setUploadStatus("请上传 15 MB 以内的图片。", true);
    return;
  }
  if (file.type && !/^image\/(jpeg|png|webp|avif|heic|heif)$/i.test(file.type)) {
    setUploadStatus("请选择 JPG、PNG、WebP、AVIF 或浏览器支持的 HEIC 图片。", true);
    return;
  }
  setUploadStatus("正在读取图片…");
  const url = URL.createObjectURL(file);
  try {
    const image = await readUpload(url);
    if (request !== uploadRequest) {
      URL.revokeObjectURL(url);
      return;
    }
    if (image.naturalWidth * image.naturalHeight > 60000000) {
      throw new Error("图片尺寸过大，请缩小图片后重新选择。");
    }
    if (uploaded) URL.revokeObjectURL(uploaded.url);
    uploaded = {image,url};
    get("uploaded-thumb").src = url;
    get("uploaded-thumb").style.objectPosition = "50% 50%";
    get("crop").value = "50";
    get("upload-preview").hidden = false;
    get("reference-upload").disabled = false;
    get("reference-upload").checked = true;
    setUploadStatus("已选用上传图。调整裁切位置后，点击生成。");
    updateReferenceSummary();
    clearSuggestion();
  } catch (problem) {
    URL.revokeObjectURL(url);
    if (request === uploadRequest) setUploadStatus(problem.message, true);
  }
});

get("remove-upload").addEventListener("click", () => {
  ++uploadRequest;
  if (uploaded) URL.revokeObjectURL(uploaded.url);
  uploaded = null;
  get("uploaded-thumb").removeAttribute("src");
  get("upload-preview").hidden = true;
  const reference = get("reference-upload");
  if (reference.checked) get("reference-auto").checked = true;
  reference.disabled = true;
  setUploadStatus(uploadHint);
  updateReferenceSummary();
  clearSuggestion();
  if (state.input.reference === "upload") {
    state.input = {...state.input,reference:"auto",upload:null};
    state.variation = 0;
    render().catch(showRenderError);
  }
});

get("crop").addEventListener("input", event => {
  const position = event.target.value + "%";
  get("uploaded-thumb").style.objectPosition = position + " " + position;
  clearSuggestion();
});
get("crop").addEventListener("change", () => {
  if (!uploaded || state.input.upload?.image !== uploaded.image || get("reference-upload").checked === false) return;
  state.input.upload = {...state.input.upload,crop:Number(get("crop").value)/100};
  render().catch(showRenderError);
});
const artDialog = get("art-dialog");
const artCanvas = get("art-canvas");
const artDownload = get("art-download");
artDownload.addEventListener('click',()=>{
  if(activeArtwork)WishlyCommerce.purchase({kind:'wallpaper_download',artId:activeArtwork.art.id,title:activeArtwork.art.name},artCanvas).catch(error=>{artStatus.textContent=error.message;artStatus.hidden=false;});
});
const artStatus = get("art-status");
let activeArtwork = null;
let artPreviewVersion = 0;
let artPreviewUrl = null;

function closeArtwork() {
  ++artPreviewVersion;
  if (artPreviewUrl) URL.revokeObjectURL(artPreviewUrl);
  artPreviewUrl = null;
  activeArtwork = null;
  artDownload.removeAttribute("href");
  artDownload.disabled=true;
  artDialog.close();
}

get("art-close").addEventListener("click", closeArtwork);
artDialog.addEventListener("cancel", event => {
  event.preventDefault();
  closeArtwork();
});
artDialog.addEventListener("click", event => {
  if (event.target === artDialog) closeArtwork();
});
get("art-customize").addEventListener("click", () => {
  const {art,theme} = activeArtwork;
  const radio = Array.from(form.elements.theme).find(input => input.value === theme);
  radio.checked = true;
  configureTheme(theme,art.id);
  generate(readInput(),{preview:true});
  closeArtwork();
  radio.scrollIntoView({block:"nearest",inline:"nearest",behavior:"instant"});
  get("studio").scrollIntoView();
  get("generate").focus({preventScroll:true});
});

async function previewArtwork(art, theme) {
  activeArtwork = {art,theme};
  const version = ++artPreviewVersion;
  get("art-title").textContent = art.name;
  get("art-description").textContent = art.description;
  artCanvas.setAttribute("aria-label",art.name + "壁纸大图");
  artCanvas.hidden = true;
  artStatus.textContent = "正在加载大图…";
  artStatus.hidden = false;
  artDownload.removeAttribute("href");
  artDownload.disabled=true;
  artDialog.showModal();

  try {
    const image = await loadImage(art.id);
    if (version !== artPreviewVersion || !artDialog.open) return;
    const recipe = wallpaper.build({theme:art.theme,reference:art.id,style:"soft",wish:"",variation:0});
    paint(artCanvas,image,recipe,false);
    WishlyWatermark.draw(artCanvas);
    artCanvas.hidden = false;
    artStatus.hidden = true;
    artDownload.disabled=false;
  } catch (error) {
    if (version !== artPreviewVersion || !artDialog.open) return;
    artStatus.textContent = exportError(error);
    artStatus.hidden = false;
  }
}

const gallery = get("gallery-cards");
let galleryStyle = "";
for (const [id,name] of [["","全部"],...Object.entries(wallpaper.galleryStyles)]) {
  const option = document.createElement("button");
  option.className = "choice";
  option.type = "button";
  option.textContent = name;
  option.setAttribute("aria-pressed",String(!id));
  option.addEventListener("click", () => {
    galleryStyle = id;
    for (const sibling of get("style-filter").children) sibling.setAttribute("aria-pressed",String(sibling === option));
    showGallery();
  });
  get("style-filter").append(option);
}
for (const [id,theme] of themes) {
  get("intent-filter").add(new Option(theme.name,id));
}
get("intent-filter").addEventListener("change",showGallery);
showGallery();

function showGallery() {
  const filter = get("intent-filter").value;
  const pool = filter ? wallpaper.references(filter) : wallpaper.artworks;
  const options = galleryStyle ? pool.filter(art => art.style === galleryStyle) : pool;
  gallery.replaceChildren();
  for (const art of options) {
    const theme = filter || art.theme;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "gallery-card" + (art.style === "tarot" ? " tarot-card" : "");
    button.dataset.artId = art.id;
    const image = document.createElement("img");
    image.src = artUrl(art.id,'thumb');
    image.decoding='async';image.width=240;image.height=534;
    image.alt = "";
    image.loading = "lazy";
    const caption = document.createElement("span");
    const title = document.createElement("strong");
    title.textContent = art.name;
    const use = document.createElement("small");
    use.textContent = wallpaper.themes[theme].name;
    caption.append(title,use);
    button.append(image,caption);
    button.addEventListener("click", () => previewArtwork(art,theme));
    gallery.append(button);
  }
  get("gallery-empty").hidden = options.length > 0;
}

function loadImage(id, path = artUrl(id)) {
  if (images.has(id)) return images.get(id);
  const image = new Image();
  // Request readable pixels even when the page runs in a sandboxed browser frame.
  image.crossOrigin = "anonymous";
  const source = new URL(path,document.baseURI);
  const localFile = source.protocol === "file:";
  if(localFile)return Promise.reject(new Error('请通过本站服务打开网页。'));
  const promise = new Promise((resolve,reject) => {
    image.onload = () => resolve(image);
    image.onerror = () => {
      images.delete(id);
      reject(new Error(localFile ? "底图加载失败，请联网后重试，或直接打开念念 Wishly 网站。"
        : "底图加载失败，请刷新后重试。"));
    };
  });
  images.set(id,promise);
  image.src = source.href;
  return promise;
}

const {paint}=WishlyRenderer;

function toggleText() {
  get("with-text").setAttribute("aria-pressed", String(state.withText));
  get("without-text").setAttribute("aria-pressed", String(!state.withText));
}

async function render({exportImage = true} = {}) {
  const version = ++state.renderId;
  const input = state.input;
  const withText = state.withText;
  const recipe = wallpaper.build({...input, variation:state.variation});
  get("download-status").textContent = "正在合成壁纸…";
  download.removeAttribute("href");
  download.disabled=true;
  const [image,portrait] = await Promise.all([
    recipe.upload?.image ?? loadImage(recipe.art.id),loadPortrait(input.portrait),
  ]);
  recipe.portrait = portrait;
  if (version !== state.renderId) return;
  paint(canvas,image,recipe,withText);
  WishlyWatermark.draw(canvas);
  state.recipe = recipe;
  const ordinary=WishlyComposition.ordinary({kind:'personalized_download',artId:recipe.art.id,recipe,withText},wallpaper);
  download.textContent=ordinary?'¥0.10 下载这张 ↓':'¥0.99 下载无水印版 ↓';
  syncPortraitEditor();
  get("result-tags").textContent = [recipe.name,recipe.art.name,recipe.portrait.map(person => person.name).join("、"),recipe.star?.label,recipe.element?.label,
    state.variation && recipe.upload ? recipe.variation.name : ""].filter(Boolean).join(" · ");
  const details = get("result-details");
  details.replaceChildren(...recipe.details.map(value => {
    const row = document.createElement("li");
    row.textContent = value;
    return row;
  }));
  details.hidden = !recipe.details.length;
  get("variation").textContent = recipe.upload ? "换一种效果" : "换一张图";
  const count = wallpaper.references(recipe.theme).length;
  get("variation-count").textContent = recipe.upload ? "" : (state.variation+1) + " / " + count;
  get("result-title").textContent = recipe.phrase;
  get("result-reason").textContent = recipe.reason;
  canvas.setAttribute("aria-label", [recipe.name+"锁屏壁纸",recipe.portrait.map(person => person.name).join("、"),recipe.phrase].filter(Boolean).join("，"));
  if (!exportImage) return;
  download.disabled=false;
  get("download-status").textContent="";
}

function bitmap(image){
  if(image instanceof HTMLCanvasElement)return image.toDataURL('image/png');
  const c=document.createElement('canvas');c.width=image.naturalWidth||image.width;c.height=image.naturalHeight||image.height;
  c.getContext('2d').drawImage(image,0,0);return c.toDataURL('image/png');
}
function snapshotWork(recipe,withText){
  const copy=JSON.parse(JSON.stringify(recipe,(key,value)=>key==='image'?undefined:value));
  if(recipe.upload)copy.upload={crop:recipe.upload.crop,bitmap:bitmap(recipe.upload.image||state.input.upload.image)};
  copy.portrait=recipe.portrait.map(person=>{
    const p=JSON.parse(JSON.stringify(person,(key,value)=>key==='image'?undefined:value));
    if(person.id==='upload')p.bitmap=bitmap(person.image);return p;
  });
  return {kind:'personalized_download',artId:recipe.art.id,title:recipe.name+' · '+recipe.art.name,withText,recipe:copy};
}

function showRenderError(error) {
  get("download-status").textContent = exportError(error);
}

function readInput() {
  const values = new FormData(form);
  return {
    portrait:readPortrait(), theme:values.get("theme"), style:values.get("style"), wish:values.get("wish"), reference:values.get("reference"),
    upload:values.get("reference") === "upload" && uploaded ? {image:uploaded.image,crop:Number(get("crop").value)/100} : null,
    personal:appliedPersonal?.key===personalKey()?{...appliedPersonal.value}:null,
  };
}

async function generate(input, {preview = false} = {}) {
  const button = get("generate");
  if (!preview && button.disabled) return;
  clearSuggestion();
  const previousInput = state.input;
  const previousVariation = state.variation;
  const previousWithText = state.withText;
  state.input = input;
  state.variation = 0;
  state.withText = previousInput?.theme !== input.theme ? false : previousWithText;
  toggleText();
  if (preview) get("preview-status").textContent = "预览";
  else button.disabled = true;
  get("error").hidden = true;
  const pending = render();
  const version = state.renderId;
  try {
    await pending;
    if (preview || version !== state.renderId) return;
    get("preview-status").textContent = "已生成";
    if (matchMedia("(max-width: 680px)").matches) get("result").scrollIntoView({block:"start"});
    get("result").focus({preventScroll:true});
  } catch (problem) {
    if (version !== state.renderId) return;
    if (!preview) {
      state.input = previousInput;
      state.variation = previousVariation;
      state.withText = previousWithText;
      toggleText();
    }
    get("error").textContent = exportError(problem);
    get("error").hidden = false;
    showRenderError(problem);
  } finally {
    if (!preview) button.disabled = false;
  }
}

function clearSuggestion() {
  ++suggestionVersion;
  suggestion = null;
  get("suggestion").hidden = true;
  get("personal-error").hidden = true;
}

async function previewSuggestion() {
  const version = ++suggestionVersion;
  const apply = get("apply-suggestion");
  const summary = get("suggestion-summary");
  apply.disabled = true;
  summary.textContent = "正在预览配图建议…";
  try {
    const input = {...suggestion.input,personal:{...suggestion.personal,element:get("suggestion-element").value}};
    const recipe = wallpaper.build({...input,variation:0});
    const image = recipe.upload?.image ?? await loadImage(recipe.art.id);
    recipe.portrait = await loadPortrait(input.portrait);
    if (version !== suggestionVersion) return;
    paint(get("suggestion-preview"),image,recipe,false);
    WishlyWatermark.draw(get("suggestion-preview"));
    summary.textContent = "底图「" + recipe.art.name + "」。" + (recipe.details.join("") || "你可以仅按心愿生成。");
    apply.disabled = recipe.details.length === 0;
  } catch (error) {
    if (version === suggestionVersion) summary.textContent = error.message;
  }
}

get("suggest").addEventListener("click", () => {
  clearSuggestion();
  const zodiac = get("zodiac").value;
  const birth = get("birth").value;
  const time = get("birth-time").value;
  const zone = get("birth-zone").value === "other" ? get("custom-zone").value.trim() : get("birth-zone").value;
  try {
    if (!get("birth").validity.valid) throw new Error("请填写有效的公历出生日期。");
    if (!zodiac && !birth) throw new Error("请选择星座，或填写出生日期。");
    const chart = birth ? bazi.chartPillars(globalThis.Solar,birth,time,zone) : null;
    const candidates = get("suggestion-element");
    candidates.replaceChildren();
    for (const element of chart?.candidates ?? []) candidates.add(new Option(element + "元素",element));
    get("suggestion-element-field").hidden = !candidates.length;
    get("suggestion-chart").textContent = !chart ? zodiac + " · 星座配图"
      : chart.mode === "day" ? chart.dayStem + " · 日干五行灵感"
      : chart.pillars.join(" · ") + (chart.candidates.length ? " · 简化扶抑候选" : " · 此命盘暂无明确五行建议");
    suggestion = {input:readInput(),personal:{zodiac,mode:chart?.mode}};
    get("suggestion").hidden = false;
    previewSuggestion();
  } catch (error) {
    get("personal-error").textContent = error.message;
    get("personal-error").hidden = false;
  }
});
get("suggestion-element").addEventListener("change",previewSuggestion);
get("apply-suggestion").addEventListener("click", () => {
  if (!suggestion) return;
  appliedPersonal={key:personalKey(),value:{...suggestion.personal,element:get("suggestion-element").value}};
  showAppliedPersonal();generate(readInput());
});
get("skip-suggestion").addEventListener("click", () => {appliedPersonal=null;showAppliedPersonal();generate(readInput());});
form.addEventListener("submit", event => {
  event.preventDefault();
  generate(readInput());
});

get("variation").addEventListener("click", () => {
  const total = state.input.upload ? 3 : wallpaper.references(state.input.theme).length;
  state.variation = (state.variation+1)%total;
  render().catch(showRenderError);
});
for (const [id,flag] of [["with-text",true],["without-text",false]]) {
  get(id).addEventListener("click", () => {
    if (state.withText === flag) return;
    state.withText = flag;
    toggleText();
    render().catch(showRenderError);
  });
}

state.input = readInput();
render().catch(showRenderError);
