// --- actions ---
await chat();
const message=view.messages.at(-1);
const pictures=[];
for(const [index,width,color] of [[0,1800,'#a23'],[1,1600,'#286']]){
 const canvas=document.createElement('canvas');
 canvas.width=width;canvas.height=1200;
 const ctx=canvas.getContext('2d');
 ctx.fillStyle=color;ctx.fillRect(0,0,width,1200);
 const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
 const bytes=new Uint8Array(await blob.arrayBuffer()),name='fixture-album-'+index+'.png';
 presentationFiles.set(message.id+':'+index,bytes);
 pictures.push({index,name,size:bytes.length,openable:true,width,bytes});
}
message.attachments=pictures.map(({index,name,size,openable})=>({index,name,size,openable}));
const looseName="fixture-picture-bytes.bin";
presentationFiles.set(message.id+":2",pictures[0].bytes);
message.attachments.push({index:2,name:looseName,size:pictures[0].size,openable:true});
emit();
const tile=i=>control('Open picture '+pictures[i].name);
const stage=()=>active('[role="region"][aria-label="Image: drag to pan, pinch or scroll to zoom"]');
const viewer=()=>stage()?.closest('[role="dialog"]');
const button=name=>viewer()&&control(name,viewer());
const image=()=>stage()?.querySelector('img');
const level=()=>viewer()?.querySelector('output[aria-label="Zoom level"]')?.textContent;
const shown=i=>image()?.alt===pictures[i].name&&image().naturalWidth===pictures[i].width&&image().getBoundingClientRect().width>0&&viewer()?.querySelector('h1,h2,h3')?.textContent===pictures[i].name;
const fit=i=>Math.min(1,stage().clientWidth/pictures[i].width,stage().clientHeight/1200);
const scaled=(i,scale)=>shown(i)&&level()===Math.round(scale*100)+'%'&&Math.abs(image().getBoundingClientRect().width-pictures[i].width*scale)<1;
const atFit=i=>shown(i)&&scaled(i,fit(i))&&button('Zoom out')?.disabled===true;
await until(()=>[0,1].every(i=>tile(i)?.querySelector('img')?.naturalWidth===pictures[i].width),'both album thumbnails decoded');
await tap('picturechoices.tile',tile(0),()=>atFit(0),'first image decoded at fit',()=>atFit(0)&&button('Previous image')?.disabled===true&&button('Next image')?.disabled===false);
await tap('picturechoices.next',button('Next image'),()=>atFit(1),'second image decoded at fit',()=>atFit(1)&&button('Next image')?.disabled===true&&button('Previous image')?.disabled===false);
await tap('picturechoices.previous',button('Previous image'),()=>atFit(0),'first image restored at fit',()=>atFit(0)&&button('Previous image')?.disabled===true&&button('Next image')?.disabled===false);
await tap('picturechoices.zoom-in',button('Zoom in'),()=>scaled(0,fit(0)*1.25),'first image rendered at 125% of fit',()=>scaled(0,fit(0)*1.25)&&button('Zoom out')?.disabled===false);
await tap('picturechoices.zoom-out',button('Zoom out'),()=>atFit(0),'first image returns to its fitted dimensions');
if(named){
 const double=async(id,expected,description)=>{
  const el=stage();
  await measure(id,()=>{el.click();el.click();},expected,description,expected,{double:true});
 };
 await double('picturechoices.double-enlarge',()=>shown(0)&&scaled(0,Math.max(2*fit(0),1)),'double-click enlarges the first image');
 await double('picturechoices.double-fit',()=>atFit(0),'second double-click restores the first image to fit');
}
await tap('picturechoices.actual-size',button('100%'),()=>scaled(0,1),'first image renders at its natural pixel dimensions',()=>scaled(0,1)&&button('Zoom out')?.disabled===false);
const downloads=[];
const capture=e=>{
 const a=e.composedPath().find(n=>n instanceof HTMLAnchorElement&&n.hasAttribute('download'));
 if(!a||a.getRootNode()!==shadow)return;
 e.preventDefault();e.stopPropagation();
 downloads.push({name:a.download,url:a.href});
};
window.addEventListener('click',capture,true);
try{
 await tap('picturechoices.download',button('Download'),()=>downloads.some(d=>d.name===pictures[0].name),'download intent names the displayed original',
  ()=>downloads.length===1&&downloads[0].url.startsWith('blob:')&&scaled(0,1));
 const bytes=new Uint8Array(await(await fetch(downloads[0].url)).arrayBuffer());
 assert(bytes.length===pictures[0].bytes.length&&bytes.every((b,i)=>b===pictures[0].bytes[i]),'download intent carries the exact original PNG');
}finally{window.removeEventListener('click',capture,true);}

if(named&&button('Copy image')?.hasAttribute('data-an-control')){
 const clipboard=navigator.clipboard,attempts=[];
 clipboard.write=async items=>{
  const attempt={types:items[0].types};attempts.push(attempt);
  if(attempts.length===1){await pause(100);throw Error('Synthetic clipboard refusal');}
  const png=await items[0].getType('image/png');
  attempt.bytes=new Uint8Array(await png.arrayBuffer());
 };
 const copy=()=>button('Copy image');
 const copying=brief(()=>copy()?.textContent.includes('Copying…')&&copy()?.getAttribute('aria-disabled')==='true');
 const refused=()=>viewer()?.querySelector('[role="alert"]')?.textContent==='Couldn’t copy this image. Try again or use Download.';
 try{
  await tap('picturechoices.copy-refused',copy(),copying,'copy shows pending at input',
   ()=>refused()&&attempts.length===1&&copy()?.getAttribute('aria-disabled')!=='true');
  await tap('picturechoices.copy-retry',copy(),copying,'copy retry shows pending at input',
   ()=>copy()?.textContent.trim()==='Copied'&&!refused()&&attempts.length===2&&attempts[1].types.join()==='image/png');
  assert(attempts[1].bytes?.length===pictures[0].bytes.length&&attempts[1].bytes.every((b,i)=>b===pictures[0].bytes[i]),'clipboard substitute received exact original PNG');
 }finally{delete clipboard.write;}
}
await tap('picturechoices.close',button('Close'),()=>!stage(),'viewer closes and reveals the album',()=>!stage()&&!!tile(0));
window.addEventListener('click',capture,true);
try{
 await tap('picturechoices.loose-download',control('Download '+looseName),
  brief(()=>control('Download '+looseName)?.disabled===true),'exact file row shows a pending read',
  ()=>downloads.length===2&&downloads[1].name===looseName&&!!control('Use as my picture'));
}finally{window.removeEventListener('click',capture,true);}
const crop=()=>active('dialog[aria-label="Your profile picture"][open]');
await tap('picturechoices.loose-crop',control('Use as my picture'),()=>!!crop(),'separately downloaded picture opens the crop editor',
 ()=>!!crop()?.querySelector('canvas[aria-label="Picture crop preview"]')&&control('Save picture',crop())?.disabled===false);
await tap('picturechoices.loose-crop-cancel',control('Cancel',crop()),()=>!crop(),'crop editor leaves and the file remains available',
 ()=>!crop()&&!!control('Download '+looseName)&&!!control('Use as my picture'));
