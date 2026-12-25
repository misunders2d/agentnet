// Public, self-chosen person pictures. Never use this field for authority.
export const MaxPictureBytes = 65536;
export const MaxPicturePixels = 256;
// Container hints only; the native media decoder still decides codec support.
// An MP4 family file is a video when its index (moov) lists a picture track,
// whatever brands it names: phones write iso6, av01, dash and others. Only box
// headers on the way to each track's handler are read, never the media. Sound
// alone plays too, except in files that call themselves M4A/M4B; HEIC and AVIF
// pictures have no index, and their sequences' handler is "pict".
export function sniffVideo(b) {
  if (!(b instanceof Uint8Array)) return "";
  const at = (i,s) => [...s].every((c,j) => b[i+j] === c.charCodeAt(0));
  if (b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return "video/webm";
  if (b.length >= 4 && at(0,"OggS")) return "video/ogg";
  if (b.length < 16 || !at(4,"ftyp")) return "";
  const view = new DataView(b.buffer,b.byteOffset,b.byteLength), n = view.getUint32(0);
  if (n < 16 || n > 1024 || n > b.length || n % 4) return "";
  // Calls visit(start,end) with the contents of each box of a type directly
  // inside from..to, keeping none, until one visit returns true.
  const each = (type,from,to,visit) => {
    for (let i=from, size, head; i+8<=to; i+=size) {
      size = view.getUint32(i); head = 8;
      if (size === 1 && i+16<=to) { size = Number(view.getBigUint64(i+8)); head = 16; }
      else if (size === 0) size = to-i;
      if (size < head || size > to-i) return false;
      if (at(i+4,type) && visit(i+head,i+size)) return true;
    }
    return false;
  };
  let sound = false, picture = false;
  const film = each("moov",n,b.length,(f,t) => each("trak",f,t,(f,t) => each("mdia",f,t,(f,t) => each("hdlr",f,t,(f,t) => {
    if (t-f < 12) return false;
    sound ||= at(f+8,"soun"); picture ||= at(f+8,"pict");
    return at(f+8,"vide");
  }))));
  if (!film && (!sound || picture || at(8,"M4A ") || at(8,"M4B "))) return "";
  for (let i=8;i+4<=n;i+=i===8?8:4) if (at(i,"qt  ")) return "video/quicktime";
  return "video/mp4";
}
// MEL-845: WAV, or MP3 by ID3 tag or a valid MPEG layer III frame header
// (WHATWG mimesniff "mp3 without ID3": no reserved version, bitrate or rate).
export function sniffAudio(b) {
  if (!(b instanceof Uint8Array)) return "";
  const at = (i,s) => [...s].every((c,j) => b[i+j] === c.charCodeAt(0));
  if (b.length >= 12 && at(0,"RIFF") && at(8,"WAVE")) return "audio/wav";
  if (b.length >= 3 && at(0,"ID3")) return "audio/mpeg";
  return b.length >= 4 && b[0] === 0xff && (b[1] & 0xe6) === 0xe2 && (b[1] & 0x18) !== 0x08 && b[2] >> 4 !== 15 && (b[2] & 0x0c) !== 0x0c ? "audio/mpeg" : "";
}
const pictureChunks = ["IHDR","PLTE","IDAT","IEND","tRNS","sRGB","gAMA","cHRM","pHYs"];
// WebKit canvas adds color-profile chunks. Keep the server's PNG contract,
// removing ancillary metadata without changing pixels or weakening validation.
export function cleanPicturePNG(b) {
  if (!(b instanceof Uint8Array) || ![137,80,78,71,13,10,26,10].every((n,i)=>b[i]===n)) throw Error("Could not read this picture. Choose another photo.");
  const view=new DataView(b.buffer,b.byteOffset,b.byteLength), parts=[b.subarray(0,8)];
  let off=8, first=true, ended=false;
  while(off+12<=b.length) {
    const n=view.getUint32(off), type=String.fromCharCode(...b.subarray(off+4,off+8));
    if(n>b.length-off-12 || (first && (type!=="IHDR" || n!==13))) throw Error("Could not read this picture. Choose another photo.");
    if(pictureChunks.includes(type)) parts.push(b.subarray(off,off+n+12));
    else if(!(b[off+4]&32)) throw Error("Could not read this picture. Choose another photo.");
    off+=n+12;first=false;
    if(type==="IEND") { ended=n===0 && off===b.length;break; }
  }
  if(!ended) throw Error("Could not read this picture. Choose another photo.");
  const out=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let at=0;
  for(const part of parts){out.set(part,at);at+=part.length;}
  return out;
}

// Native reads happen only in response to a paste, after browser files. Native
// image + text pastes attach the image; text-only pastes keep their usual text.
// Spreadsheet cells and HTML tables paste as a Markdown table, as GitHub's
// composer does (github/paste-markdown): the clipboard holds an HTML table,
// its tab-separated text becomes the rows, the first row the header. One
// column or one cell stays plain lines. Paste as plain text keeps the
// clipboard text as it is (MEL-714). Returns whether it pasted.
export function pasteTable(e, insertText, plain=false) {
  const data=e.clipboardData, text=data?.getData("text/plain")||"";
  if(plain||!text||!/<table/i.test(data?.getData("text/html")||""))return false;
  e.preventDefault();
  insertText(tableMarkdown(text)||text.replace(/\r\n?/g,"\n").replace(/\n+$/,""));
  return true;
}

// tableMarkdown reads tab-separated rows (Excel quotes a cell holding a tab,
// line break or quote) as a Markdown table; "" for fewer than two rows or columns.
export function tableMarkdown(text) {
  const rows=[];let row=[],cell="",quoted=false,start=true;
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(quoted){if(c==='"'&&text[i+1]==='"'){cell+='"';i++;}else if(c==='"')quoted=false;else cell+=c;continue;}
    if(start&&c==='"'){quoted=true;start=false;continue;}
    start=false;
    if(c==="\t"){row.push(cell);cell="";start=true;}
    else if(c==="\n"||c==="\r"){if(c==="\r"&&text[i+1]==="\n")i++;row.push(cell);rows.push(row);row=[];cell="";start=true;}
    else cell+=c;
  }
  if(cell!==""||row.length){row.push(cell);rows.push(row);}
  while(rows.length&&rows.at(-1).every(c=>c===""))rows.pop();
  const cols=Math.max(0,...rows.map(r=>r.length));
  if(rows.length<2||cols<2)return "";
  const esc=s=>s.replace(/\r?\n|\r/g," ").replace(/\|/g,"\\|").trim()||"\u00a0";
  const line=r=>"| "+Array.from({length:cols},(_,i)=>esc(r[i]??"")).join(" | ")+" |";
  return [line(rows[0]),"|"+" --- |".repeat(cols),...rows.slice(1).map(line)].join("\n");
}

// A paste whose web event carries no text and no file may still hold text the
// web view did not offer: WebKitGTK gives none for WPS Office cells, whose
// picture flavour is unreadable, so nothing was pasted. The native shell's
// clipboard text then wins over its picture; a picture with no text (a
// screenshot) still attaches. A box that takes no files (files:false) only
// recovers the text.
export function pastePictures(e, add, {clipboardImage:read, clipboardText:readText, insertText=()=>{}, error=()=>{}, plain=false, files:takeFiles=true}={}) {
  // Paste as plain text (Ctrl+Shift+V) keeps the clipboard's text, even when
  // it also holds a picture, as Excel cells do (MEL-714).
  if(plain&&e.clipboardData?.getData("text/plain"))return;
  if(!takeFiles)read=undefined;
  const files=[...(e.clipboardData?.files||[])];
  if(files.length){if(!takeFiles)return;e.preventDefault();add(files);return;}
  const text=e.clipboardData?.getData("text/plain")||"";
  const recover=!text&&typeof readText==="function";
  if(typeof read!=="function"&&!recover)return;
  e.preventDefault();
  const picture=()=>{
    if(typeof read!=="function")return;
    return Promise.resolve().then(()=>read()).then(file=>{
      if(file)add([file]);else if(text)insertText(text);
    }).catch(()=>{if(text)insertText(text);else error("Could not paste the picture. Choose it with Add files instead.");});
  };
  if(!recover)return picture();
  // A text read that fails (too long) shows why and attaches nothing: the
  // clipboard holds text, so its picture is not what the person pasted.
  return Promise.resolve().then(()=>readText()).then(native=>{
    if(typeof native==="string"&&native)insertText(native.replace(/\r\n?/g,"\n").replace(/\n$/,""));
    else return picture();
  },()=>error("Could not paste this text. It may be too long; paste a smaller part."));
}

export function pictureCrop(width,height,zoom=1,x=width/2,y=height/2) {
  zoom=Math.max(1,Math.min(4,zoom));
  const side=Math.min(width,height)/zoom;
  x=Math.max(side/2,Math.min(width-side/2,x));y=Math.max(side/2,Math.min(height-side/2,y));
  return {zoom,x,y,side};
}
export function validatePicture(b) {
  if (!(b instanceof Uint8Array) || b.length < 33 || b.length > MaxPictureBytes || ![137,80,78,71,13,10,26,10].every((n,i)=>b[i]===n)) throw Error("Picture must be a PNG up to 64 KB.");
  const view = new DataView(b.buffer,b.byteOffset,b.byteLength), w=view.getUint32(16), h=view.getUint32(20);
  if (!w || w!==h || w>MaxPicturePixels) throw Error("Picture must be square and at most 256 pixels.");
  let off=8, first=true, pixels=false;
  for (;;) {
    if (off+12>b.length) throw Error("Incomplete PNG.");
    const n=view.getUint32(off), type=String.fromCharCode(...b.subarray(off+4,off+8));
    if (n>b.length-off-12 || (first && (type!=="IHDR" || n!==13))) throw Error("Invalid PNG.");
    if (!pictureChunks.includes(type)) throw Error("Crop the image to remove metadata first.");
    if(type==="IDAT") pixels=true;
    off+=n+12;first=false;
    if(type==="IEND") { if(n!==0 || off!==b.length || !pixels) throw Error("Invalid PNG.");break; }
  }
}
export function avatarPicture(overview, seed, name="") {
  // Most rows name this person or the first chat peer. Do not copy/filter the
  // entire directory before that exact lookup can stop at its first match.
  const matches = p=>p&&(p.person===seed || p.address===seed || (p.devices||[]).some(d=>d.address===seed));
  const exact = matches(overview?.person)?overview.person:(overview?.people||[]).find(matches);
  if (exact) return exact.picture_url || "";
  // Legacy surfaces hand the avatar a label. Duplicate labels never guess.
  const people = [overview?.person,...(overview?.people||[])].filter(Boolean);
  const labels = people.filter(p=>p.label===(name||seed));
  const unique = [...new Map(labels.map(p=>[p.person||p.address,p])).values()];
  return unique.length===1 ? unique[0].picture_url||"" : "";
}

// A shared editor, mounted only within the skin's own portal/root. Pointer,
// touch and keyboard controls all change the same bounded source-pixel crop.
// look carries the skin's own classes for the window and its buttons; without
// it the editor draws itself from the skin's colours.
export function openPictureEditor({into, save, src="", current="", look=null}) {
  return new Promise(resolve=>{
    const make=(tag,text)=>{const e=document.createElement(tag);if(text)e.textContent=text;return e;};
    const dialog=make("dialog"); dialog.setAttribute("aria-label","Your profile picture");
    Object.assign(dialog.style,{boxSizing:"border-box",margin:"auto",maxWidth:"calc(100vw - 24px)",width:"420px",maxHeight:"calc(100dvh - 24px)",overflowY:"auto",padding:"24px",font:"inherit"});
    if(look)dialog.className=look.dialog;else Object.assign(dialog.style,{borderRadius:"16px",background:"var(--an-surface, Canvas)",color:"var(--an-ink, CanvasText)",border:"2px solid currentColor",boxShadow:"5px 5px 0 var(--an-outline, currentColor)"});
    const heading=make("h2","Your profile picture"), note=make("p","Your picture is public on your workspace’s server. It does not prove who you are."), error=make("p");error.setAttribute("role","alert");
    Object.assign(heading.style,{fontSize:"20px",fontWeight:"700",lineHeight:"1.3",margin:"0 0 8px"});note.style.margin="0 0 16px";
    const input=make("input");input.type="file";input.hidden=true;input.accept="image/png,image/jpeg,image/webp,image/gif";input.setAttribute("aria-label","Choose picture");
    const choose=make("button","Choose photo");choose.type="button";choose.onclick=()=>input.click();
    const canvas=make("canvas");canvas.width=canvas.height=256;canvas.tabIndex=0;Object.assign(canvas.style,{width:"min(256px, 100%)",height:"auto",display:"block",margin:"20px auto 12px",borderRadius:"50%",border:look?"1px solid var(--an-muted)":"2px solid currentColor",boxSizing:"border-box",touchAction:"none",cursor:"grab",background:"var(--an-sunken, #eee)"});canvas.setAttribute("aria-label","Picture crop preview");canvas.setAttribute("aria-description","Drag or use arrow keys to move. Scroll, pinch, or use plus and minus to zoom. Home resets.");
    const hint=make("p","Drag to move · scroll or pinch to zoom");Object.assign(hint.style,{textAlign:"center",fontSize:"14px",margin:"8px 0"});
    const controls=make("div"), buttons=make("div");Object.assign(controls.style,{display:"flex",justifyContent:"center",alignItems:"center",gap:"10px"});Object.assign(buttons.style,{display:"flex",gap:"8px",flexWrap:"wrap",marginTop:"20px"});
    const less=make("button","−"),more=make("button","+"),reset=make("button","Reset"),level=make("output","100%");less.setAttribute("aria-label","Zoom out");more.setAttribute("aria-label","Zoom in");level.setAttribute("aria-label","Zoom level");level.style.minWidth="4ch";
    const accept=make("button","Save picture"), cancel=make("button","Cancel");accept.type=cancel.type="button";accept.disabled=true;
    for(const b of [accept,cancel,choose,less,more,reset]){b.type="button";if(look){b.className=b===accept?look.act:look.button;if(b===choose)b.style.width="100%";continue;}b.className="btn";Object.assign(b.style,{padding:"10px 14px",minHeight:"44px",border:"2px solid currentColor",borderRadius:"8px",font:"inherit",cursor:"pointer"});}
    if(!look){Object.assign(choose.style,{width:"100%",background:"var(--an-sunken, Canvas)",color:"inherit"});Object.assign(accept.style,{background:"var(--an-act, #ffd43b)",color:"var(--an-act-ink, #1b1530)",fontWeight:"700"});}
    let image=null, crop=null, owned="", busy=false, closed=false, loadID=0;
    const pointers=new Map();
    function enabled(){less.disabled=more.disabled=reset.disabled=!image||busy;less.disabled ||= crop?.zoom===1;more.disabled ||= crop?.zoom===4;}
    function change(zoom=crop.zoom,x=crop.x,y=crop.y){crop=pictureCrop(image.naturalWidth,image.naturalHeight,zoom,x,y);draw();enabled();}
    function center(){if(image)change(1,image.naturalWidth/2,image.naturalHeight/2);}
    less.onclick=()=>change(crop.zoom/1.15);more.onclick=()=>change(crop.zoom*1.15);reset.onclick=center;
    controls.append(less,level,more,reset);enabled();
    function draw(size=256) {
      canvas.width=canvas.height=size;const ctx=canvas.getContext("2d");if(!image)return;
      ctx.clearRect(0,0,size,size);ctx.drawImage(image,crop.x-crop.side/2,crop.y-crop.side/2,crop.side,crop.side,0,0,size,size);level.textContent=Math.round(crop.zoom*100)+"%";
    }
    canvas.addEventListener("wheel",e=>{if(!image||busy)return;e.preventDefault();change(crop.zoom*Math.exp(-e.deltaY*.002));},{passive:false});
    canvas.addEventListener("keydown",e=>{if(!image||busy)return;const step=crop.side/20;
      if(e.key==="Home")center();else if(e.key==="+"||e.key==="=")change(crop.zoom*1.15);else if(e.key==="-")change(crop.zoom/1.15);
      else if(e.key==="ArrowLeft")change(crop.zoom,crop.x-step,crop.y);else if(e.key==="ArrowRight")change(crop.zoom,crop.x+step,crop.y);
      else if(e.key==="ArrowUp")change(crop.zoom,crop.x,crop.y-step);else if(e.key==="ArrowDown")change(crop.zoom,crop.x,crop.y+step);else return;e.preventDefault();});
    const point=e=>({x:e.clientX,y:e.clientY}),distance=p=>Math.hypot(p[0].x-p[1].x,p[0].y-p[1].y),mid=p=>({x:p.reduce((s,v)=>s+v.x,0)/p.length,y:p.reduce((s,v)=>s+v.y,0)/p.length});
    canvas.addEventListener("pointerdown",e=>{if(!image||busy||(e.pointerType==="mouse"&&e.button!==0))return;e.preventDefault();pointers.set(e.pointerId,point(e));canvas.setPointerCapture(e.pointerId);canvas.style.cursor="grabbing";});
    canvas.addEventListener("pointermove",e=>{if(!pointers.has(e.pointerId)||!image||busy)return;e.preventDefault();const before=[...pointers.values()];pointers.set(e.pointerId,point(e));const after=[...pointers.values()],a=mid(before),b=mid(after),ratio=crop.side/canvas.getBoundingClientRect().width;
      change(before.length===2&&distance(before)>0?crop.zoom*distance(after)/distance(before):crop.zoom,crop.x-(b.x-a.x)*ratio,crop.y-(b.y-a.y)*ratio);});
    for(const event of ["pointerup","pointercancel","lostpointercapture"])canvas.addEventListener(event,e=>{pointers.delete(e.pointerId);if(!pointers.size)canvas.style.cursor="grab";});
    async function load(url) {
      const id=++loadID;error.textContent="";accept.disabled=true;image=null;enabled();
      try { const next=new Image();next.src=url;await next.decode();if(closed||id!==loadID)return;image=next;pointers.clear();center();accept.disabled=false; }
      catch { if(id===loadID)error.textContent="Could not open that picture. Choose a PNG, JPEG, WebP or GIF."; }
    }
    input.onchange=()=>{const file=input.files?.[0];if(!file)return;if(file.size>20*1024*1024){error.textContent="Choose an image up to 20 MB.";return;}if(owned)URL.revokeObjectURL(owned);owned=URL.createObjectURL(file);load(owned);};
    accept.onclick=async()=>{
      if(busy||!image)return;busy=true;accept.disabled=input.disabled=choose.disabled=cancel.disabled=true;enabled();error.textContent="Saving…";
      try {
        let bytes;
        for(const size of [256,192,128,96,64]) { draw(size);bytes=cleanPicturePNG(Uint8Array.from(atob(canvas.toDataURL("image/png").split(",")[1]),c=>c.charCodeAt(0)));if(bytes.length<=MaxPictureBytes)break; }
        if(bytes.length>MaxPictureBytes)throw Error("Picture is too detailed. Try a simpler image.");
        validatePicture(bytes);let binary="";for(const byte of bytes)binary+=String.fromCharCode(byte);const data=btoa(binary);
        await save(data);if(!closed){resolve(true);dialog.close();}
      } catch(e) { if(!closed){error.textContent=e.message||"Picture was not saved.";draw();} }
      finally { busy=false;if(!closed){accept.disabled=input.disabled=choose.disabled=cancel.disabled=false;enabled();} }
    };
    // Keep Escape in the native dialog. A viewer listening on the document
    // would close itself and prevent the browser's dialog cancel event.
    dialog.addEventListener("keydown",e=>{if(e.key==="Escape")e.stopPropagation();});
    cancel.onclick=()=>{if(!busy)dialog.close();};dialog.addEventListener("cancel",e=>{if(busy)e.preventDefault();});
    const opener=into.getRootNode().activeElement||document.activeElement; // focus inside the skin's shadow root
    dialog.addEventListener("close",()=>{closed=true;image=null;if(owned)URL.revokeObjectURL(owned);dialog.remove();resolve(false);if(opener?.isConnected)opener.focus();},{once:true});
    buttons.append(accept,cancel);dialog.append(heading,note,input,choose,canvas,hint,controls,error,buttons);into.append(dialog);dialog.showModal();choose.focus();
    if(src)load(src);else if(current)load(current);
  });
}
