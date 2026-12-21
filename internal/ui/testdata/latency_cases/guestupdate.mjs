const updateGuest={...peers[3],label:'Fixture outdated guest'};
const updateExisting={...peers[4],label:'Fixture existing contact'};
const updateID='4a'.repeat(16), newUpdateID='4b'.repeat(16);
const updateDM=(id,contact)=>({...clone(view),id,kind:'dm',title:'',peer:contact,members:[],agents:[],guests:[],topics:[],messages:[]});
const existingUpdateDM=updateDM(updateID,updateExisting),newUpdateDM=updateDM(newUpdateID,updateGuest);
const updateRow=dm=>({...overview.dms[0],id:dm.id,kind:'dm',title:'',peer:dm.peer,unread:0});
overview.dms.push(updateRow(existingUpdateDM));
overview.people=[...(overview.people||[]),updateGuest,updateExisting];
view.kind=overview.dms[0].kind='group';
view.title=overview.dms[0].title='Fixture guest update room';
view.members=[{...me,admin:true},peer,updateExisting];
view.guests=[{pid:'4c'.repeat(16),host:updateGuest,inviter:me,state:'invited',shared:[],missing:0,held:0,
 needs_update:[updateExisting.label,updateGuest.label]}];

const beforeGuestUpdate=host.api.bind(host);
let updateAttempt=0, releaseUpdateRead, holdUpdateRead=false;
const updateRefusal='Fixture refused to open the guest chat';
host.api=async(path,body)=>{
 if(path==='/api/dm/new'){
  assert(body?.address===updateGuest.address,'create targets the exact outdated guest');
  const attempt=++updateAttempt;
  await pause(650);
  if(attempt===1)throw Error(updateRefusal);
  overview.dms.push(updateRow(newUpdateDM));
  return {id:newUpdateID};
 }
 const url=new URL(path,location.href),id=url.searchParams.get('id');
 if(url.pathname==='/api/dm'&&[updateID,newUpdateID].includes(id)){
  if(id===updateID&&holdUpdateRead&&!releaseUpdateRead){
   await new Promise(resolve=>{releaseUpdateRead=resolve;});
  }
  return clone(id===updateID?existingUpdateDM:newUpdateDM);
 }
 return beforeGuestUpdate(path,body);
};

// --- actions ---
const updateTap=(id,...args)=>tap('guestupdate.'+id,...args);
const roomPanel=()=>sheet('In this chat')||active('aside[aria-label="In this chat"]');
const panelControl=()=>control(/Who’s in this chat/);
const showRoom=async id=>{
 if(!roomPanel())await updateTap(id,panelControl(),()=>onScreen(roomPanel()),'guest room panel is visible');
};
const listedUpdate=name=>[...root.querySelectorAll('[data-part="chat-row"]')].find(row=>row.textContent.includes(name));
const updateConversation=name=>[...root.querySelectorAll('[data-part="conversation"]')].find(el=>el.getAttribute('aria-label')===name);
const composer=name=>updateConversation(name)?.querySelector('[data-part="composer-field"] textarea');
const existingText='Fixture draft already in this DM';
const newerText='Fixture newer text typed while history is held';
const guestCard=()=>roomPanel()?.querySelector('article[aria-label="Fixture outdated guest, invited"]');
const ask=name=>guestCard()&&control('Ask '+name+' to update',guestCard());
const creates=()=>reports.apiCalls.filter(c=>c.path==='/api/dm/new');
const sends=()=>reports.apiCalls.filter(c=>['/api/send','/api/dm/send'].includes(c.path));

await updateTap('prime-existing',listedUpdate(updateExisting.label),()=>onScreen(composer(updateExisting.label)),
 'exact existing contact composer is visible');
await fill('guestupdate.existing-draft',composer(updateExisting.label),existingText,
 ()=>composer(updateExisting.label)?.value===existingText,'existing text is visible');
if(innerWidth<1024)await updateTap('back-to-list',control('Back to chats'),()=>onScreen(listedUpdate(view.title)),'room is visible on the chat list');
await chat();
await showRoom('open-panel');
const disclosure=[...roomPanel().querySelectorAll('summary')].find(el=>el.textContent==='About agents and guests here');
assert(disclosure,'guest explanation disclosure exists');
// Opening the last row must reveal its text even at the bottom of a short window.
disclosure.scrollIntoView({block:'end',behavior:'instant'});
await updateTap('about',disclosure,()=>disclosure.parentElement.open&&onScreen(disclosure.parentElement.querySelector('p')),'guest explanation is visible');
await updateTap('about-close',disclosure,()=>!disclosure.parentElement.open,'guest explanation collapses');

const checkExisting=async()=>{
 const priorCreates=creates().length;
 holdUpdateRead=true;
 await updateTap('existing',ask(updateExisting.label),()=>onScreen(composer(updateExisting.label)),
  'cached existing contact opens before history returns');
 await until(()=>!!releaseUpdateRead,'existing DM history held',3000);
 const heldRead=reports.apiCalls.findLast(c=>c.path.startsWith('/api/dm?')&&c.path.includes(updateID)&&c.ok===undefined);
 assert(heldRead,'exact cached contact history request is in flight');
 assert(composer(updateExisting.label)?.value===existingText,'opening existing DM lost its pre-existing draft');
 await fill('guestupdate.newer-draft',composer(updateExisting.label),newerText,
  ()=>composer(updateExisting.label)?.value===newerText,'newer text is visible while history is held');
 holdUpdateRead=false;
 releaseUpdateRead();
 await until(()=>heldRead.ok===true,'existing history answered',3000);
 await frame();
 assert(composer(updateExisting.label)?.value===newerText,'held existing DM history overwrote the newer draft');
 assert(creates().length===priorCreates&&!sends().length,'existing DM reuse creates or sends nothing');
};

const checkNew=async()=>{
 for(const attempt of [1,2]){
  const pending=brief(()=>{
   const opening=guestCard()&&control('Opening chat…',guestCard());
   return onScreen(opening)&&opening.disabled&&creates().length===attempt&&creates().at(-1).ok===undefined;
  });
  const complete=()=>attempt===1
   ? creates().length===1&&creates()[0].ok===false&&visibleText(updateRefusal)&&ask(updateGuest.label)?.disabled===false
   : creates().length===2&&creates()[1].ok===true&&onScreen(composer(updateGuest.label))&&
     composer(updateGuest.label).value.startsWith('Could you update AgentNet?');
  await updateTap(attempt===1?'new-refused':'new-retry',ask(updateGuest.label),pending,
   'exact guest trigger shows disabled Opening chat… while its request is held',complete);
 }
 assert(!sends().length,'guest update never sends');
};
const returnToRoom=async()=>{
 if(innerWidth<1024)await updateTap('back-after-update',control('Back to chats'),
  ()=>onScreen(listedUpdate(view.title)),'room returns to the chat list');
 await updateTap('reopen-room',listedUpdate(view.title),
  ()=>onScreen(updateConversation(view.title)?.querySelector('[data-part="timeline"]')),'original guest room is visible');
 await showRoom('reopen-panel');
};
if(writeDelay){
 await checkNew();
 await returnToRoom();
 await checkExisting();
}else{
 await checkExisting();
 await returnToRoom();
 await checkNew();
}
