// Two synthetic groups with different verified admin states.
overview.groups=true;
Object.assign(view,{kind:'group',role:'member',title:'Vitalii launch',members:[{...me,admin:true},{...peer,admin:false}]});
Object.assign(overview.dms[0],{kind:view.kind,title:view.title,role:view.role});
const orphan={...clone(view),id:'d'.repeat(64),title:'Fixture orphaned group',no_admin:true,members:[{...me,admin:false}]};
overview.dms.push({...overview.dms[0],id:orphan.id,title:orphan.title});
const adminAPI=host.api;
const adminAttempts={remove:0,'ask-admin':0};
let checkMode='',checkCount=0;
host.api=async(path,body)=>{
 const url=new URL(path,location.origin);
 if(url.pathname==='/api/dm'){
  const id=url.searchParams.get('id');
  if(id===view.id&&checkMode){
   const mode=checkMode;
   checkMode='';
   checkCount++;
   await pause(writeDelay||100);
   if(mode==='refuse')throw Error('Synthetic group check refused');
  }
  if(id===orphan.id)return clone(orphan);
 }
 if(url.pathname==='/api/groups/manage'){
  const {action,conv,person}=body;
  assert(action==='remove'&&conv===view.id&&person===peer.person||
   action==='ask-admin'&&conv===orphan.id&&!person,'exact synthetic group mutation');
  await pause(100);
  if(++adminAttempts[action]===1)throw Error('Synthetic '+action+' refusal');
  if(action==='ask-admin')return {queued:false};
 }
 return adminAPI(path,body);
};

// --- actions ---
const panel=()=>sheet('In this chat')||active('aside[aria-label="In this chat"]');
const openPanel=id=>tap(id,control(/Who’s in this chat/),()=>!!panel(),'member panel visible');
const card=()=>panel()?.querySelector('section[aria-label="Group changes"]');
const cardText=words=>!!card()?.textContent.includes(words)&&onScreen(card());
const cardButton=name=>card()&&control(name,card());
const writes=()=>reports.apiCalls.filter(c=>c.path==='/api/groups/manage');
const removal=()=>view.members.some(m=>m.person===peer.person);
const pendingRemove=brief(()=>removal()&&cardText('Vitalii: removal requested')&&cardText('Saving this change…'));
const failedRemove=()=>removal()&&cardText('Synthetic remove refusal')&&writes().length===1&&writes()[0].ok===false;
await chat();
await openPanel('adminchoices.members');
await tap('adminchoices.member-menu',control(/^Change Vitalii in/),()=>onScreen(control('Remove from group…'))&&onScreen(control('Make admin…')),'non-admin member menu shows both real options');
const removalTitle='Remove Vitalii from the group?';
await tap('adminchoices.remove-open',control('Remove from group…'),()=>!!sheet(removalTitle),'removal review names Vitalii',()=>!!sheet(removalTitle)&&removal()&&!writes().length);
await retire();
await tap('adminchoices.remove-refused',control('Remove',sheet(removalTitle)),pendingRemove,'removal pending with current membership preserved',failedRemove);
await retire();
const checking=brief(()=>cardButton('Checking group…')?.disabled===true&&removal());
checkMode='refuse';
await tap('adminchoices.check-refused',cardButton('Check group change'),checking,'exact group check in flight',()=>checkCount===1&&cardText('Synthetic group check refused')&&!!cardButton('Check group change')&&failedRemove());
checkMode='recover';
await tap('adminchoices.check-retry',cardButton('Check group change'),checking,'group check retries without another write',()=>checkCount===2&&!cardText('Synthetic group check refused')&&!!cardButton('Check group change')&&failedRemove());
await tap('adminchoices.retry-change',cardButton('Try group change again'),pendingRemove,'the same removal is pending again',()=>writes().length===2&&writes()[1].ok===true&&!removal()&&!card()&&!control(/^Change Vitalii in/));

if(sheet('In this chat'))await closeSheet('adminchoices.members-close','In this chat');
else await tap('adminchoices.members-close',control('Close panel'),()=>!panel(),'member panel closed');
const orphanRow=()=>[...root.querySelectorAll('[data-part="chat-row"]')].find(row=>row.textContent.includes(orphan.title));
if(innerWidth<1024)await tap('adminchoices.back',control('Back to chats'),()=>onScreen(orphanRow()),'chat list shows the orphaned group');
const orphanReady=()=>onScreen(root.querySelector('[data-part="conversation"][aria-label="'+orphan.title+'"] [data-part="timeline"]'));
await tap('adminchoices.orphan',orphanRow(),()=>orphanReady()||onScreen(root.querySelector('section[aria-label="Opening '+orphan.title+'"]')),'orphaned group opens',orphanReady);
await openPanel('adminchoices.orphan-members');
assert(!control('Rename group…')&&!control(/^Change .* in /),'no admin controls for ordinary member');
const askTitle='Ask to become “'+orphan.title+'”’s admin?';
const openAsk=id=>tap(id,control('Ask relay admin…',panel()),()=>!!sheet(askTitle),'relay admin review names the orphaned group');
const ask=id=>tap(id,control('Ask relay admin',sheet(askTitle)),brief(()=>cardText('Asking a relay admin…')),'relay admin request pending',()=>id.endsWith('refused')
 ?cardText('Synthetic ask-admin refusal')&&writes().length===3&&writes()[2].ok===false
 :cardText('Asked. You become admin once a relay admin says yes.')&&writes().length===4&&writes()[3].ok===true);
await openAsk('adminchoices.ask-admin-open');
await retire();
await ask('adminchoices.ask-refused');
await retire();
await tap('adminchoices.dismiss-change',cardButton('Dismiss'),()=>!card()&&onScreen(control('Ask relay admin…',panel())),'failed request dismissed and original member option restored',()=>!card()&&writes().length===3&&!control('Rename group…'));
await openAsk('adminchoices.ask-reopen');
await retire();
await ask('adminchoices.ask-recovered');
assert(!orphan.members[0].admin&&!control('Rename group…'),'acknowledged request granted no verified admin role');
