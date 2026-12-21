// Invented skins end in this fixture: no gallery, browser storage or reload.
const galleryListeners=new Set(),galleryLists=[],galleryInstalls=[],galleryChosen=[],galleryPictures=[];
let galleryPictureRefused=true,releaseGallery;
const galleryItem=(id,name,state,previews=0)=>({id,name,description:name+' is a fixture skin.',version:'1.0.0',api:1,state,installed:state==='installed'?'local:'+id:'',previews,alts:Array.from({length:previews},(_,i)=>name+' picture '+(i+1))});
const galleryItems=[galleryItem('pulp','Pulp','install',3),galleryItem('diner','Diner','update'),galleryItem('later','Later','incompatible')];
galleryItems[1].installed='local:diner';
galleryItems[2].agentnet='v99.0.0';
const galleryStored=(id,name)=>({id:'local:'+id,name,api:1,local:true});
host.skins.push(galleryStored('noir','Noir'),galleryStored('diner','Diner'));
host.onSkinsChange=fn=>{galleryListeners.add(fn);return()=>galleryListeners.delete(fn);};
host.selectSkin=id=>{galleryChosen.push(id);throw Error('Synthetic skin choice refused');};
host.gallery={
 list:async options=>{
  const call={fresh:!!options?.fresh};galleryLists.push(call);
  await pause(writeDelay||100);
  if(galleryLists.length===1)throw Error('Synthetic gallery unavailable');
  // The read after an install stays open until the case has looked at the card.
  if(galleryInstalls.at(-1)?.ok)await new Promise(resolve=>{releaseGallery=resolve;});
  call.ok=true;
  return{release:'fixture',skins:clone(galleryItems)};
 },
 preview:async(id,index)=>{
  galleryPictures.push(id+':'+index);
  await pause(writeDelay||100);
  if(index===1&&galleryPictureRefused){galleryPictureRefused=false;throw Error('Synthetic picture refused');}
  return new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="'+['#b3261e','#1e5eb3','#1e8a4a'][index]+'"/></svg>'],{type:'image/svg+xml'});
 },
 install:async id=>{
  const call={id};galleryInstalls.push(call);
  await pause(writeDelay||100);
  call.ok=galleryInstalls.filter(c=>c.id===id).length===2;
  if(!call.ok)throw Error('Synthetic '+id+' package refused');
  const item=galleryItems.find(s=>s.id===id);
  Object.assign(item,{state:'installed',installed:'local:'+id});
  if(!host.skins.some(s=>s.id===item.installed))host.skins.push(galleryStored(id,item.name));
  for(const fn of galleryListeners)fn();
  return item.installed;
 }
};

// --- actions ---
await settings('Appearance');
const gallery=()=>active('section[aria-labelledby="appearance-gallery"]');
const inGallery=name=>gallery()&&control(name,gallery());
// The outer Skin section also holds the gallery, so name its own rows.
const inList=name=>[...active('section[aria-labelledby="appearance-skin"]').querySelectorAll('button')].find(b=>shown(b)&&label(b)===name&&!b.closest('[aria-labelledby="appearance-gallery"]'));
const galleryAlert=text=>[...gallery().querySelectorAll('[role="alert"]')].some(e=>onScreen(e)&&e.textContent===text);
const stay=async(id,name)=>{
 await tap('gallerychoices.'+id,control('Stay in Comic',sheet('Use '+name+'?')),()=>!sheet('Use '+name+'?'),'the '+name+' question closes and Comic stays');
 assert(!galleryChosen.length,'staying never chooses a skin');
 await retire();
};

await until(()=>gallery()?.textContent.includes('Synthetic gallery unavailable'),'first gallery read refused');
await tap('gallerychoices.list-retry',inGallery('Try again'),
 brief(()=>galleryLists.length===2&&!galleryLists[1].ok&&!gallery().textContent.includes('Synthetic gallery unavailable')&&!inGallery('Try again')),
 'the refusal gives way to one fresh gallery read',()=>galleryLists.length===2&&galleryLists[1].fresh&&galleryLists[1].ok&&!!inGallery('Install Pulp'));
const needs=inGallery('Needs AgentNet v99.0.0');
assert(needs?.disabled&&!inGallery('Install Later')&&!inGallery('Use Later'),'an incompatible skin offers no action');

const picture=n=>{const i=[...gallery().querySelectorAll('img')].find(e=>e.alt==='Pulp picture '+n);return onScreen(i)&&i.complete&&i.naturalWidth>0;};
const position=n=>[...gallery().querySelectorAll('span')].some(e=>onScreen(e)&&e.textContent===n+' of 3');
await until(()=>picture(1),'first picture of Pulp');
const turning=n=>brief(()=>position(n)&&![1,2,3].some(picture));
await tap('gallerychoices.picture-refused',inGallery('Next picture of Pulp'),turning(2),'position moves to the second picture while it loads',
 ()=>position(2)&&gallery().textContent.includes('This picture could not be shown.'));
await tap('gallerychoices.picture-next',inGallery('Next picture of Pulp'),turning(3),'position moves to the third picture while it loads',()=>position(3)&&picture(3));
await tap('gallerychoices.picture-previous',inGallery('Previous picture of Pulp'),turning(2),'position returns to the refused picture while it loads again',()=>position(2)&&picture(2));
assert(galleryPictures.join()==='pulp:0,pulp:1,pulp:2,pulp:1','each turn reads exactly one picture');

await tap('gallerychoices.stored-use',inList('Use Noir'),()=>onScreen(sheet('Use Noir?')),'the stored skin asks before a reload');
await stay('stored-stay','Noir');

const stale=[];
for(const [id,name,verb,busy] of [['pulp','Pulp','Install','Installing…'],['diner','Diner','Update','Updating…']]){
 const button=()=>inGallery(verb+' '+name),calls=()=>galleryInstalls.filter(c=>c.id===id);
 const pending=n=>brief(()=>button()?.disabled&&button().textContent===busy&&calls().length===n&&calls()[n-1].ok===undefined&&!galleryAlert('Synthetic '+id+' package refused'));
 await tap('gallerychoices.'+id+'-refused',button(),pending(1),name+' shows its own work before the host answers',
  ()=>calls()[0].ok===false&&galleryAlert('Synthetic '+id+' package refused')&&button()?.disabled===false&&!sheet('Use '+name+'?'));
 releaseGallery=undefined;
 await tap('gallerychoices.'+id+'-retry',button(),pending(2),name+' retry clears the refusal and shows its own work',
  ()=>calls().length===2&&calls()[1].ok&&onScreen(sheet('Use '+name+'?')));
 await stay(id+'-stay',name);
 await until(()=>releaseGallery,'gallery read after the '+name+' package was stored');
 if(button()&&!button().disabled)stale.push(verb+' '+name);
 releaseGallery();
 await until(()=>!!inGallery('Use '+name),name+' is marked as stored');
}

await tap('gallerychoices.installed-use',inGallery('Use Pulp'),()=>onScreen(sheet('Use Pulp?')),'the installed gallery skin asks before a reload');
const refused=()=>visibleText('Synthetic skin choice refused');
await tap('gallerychoices.choose-refused',control('Use Pulp',sheet('Use Pulp?')),()=>!sheet('Use Pulp?')&&refused(),
 'the question closes and the exact refusal is shown',()=>!sheet('Use Pulp?')&&refused()&&!!inGallery('Use Pulp')&&!inGallery('Use Pulp').disabled);
assert(galleryChosen.join()==='local:pulp','one exact skin choice');
// Last, so a stale card cannot hide the other results.
assert(!stale.length,'offered again after the host stored it: '+stale.join(', '));
