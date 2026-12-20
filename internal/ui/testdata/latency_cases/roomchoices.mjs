// Invented guest records. Mutations run behind the fixture's write delay.
const roomGuest=(n,label,state,flags)=>({
 pid:n.toString(16).padStart(32,'0'),host:{...peers[n],label},inviter:peer,
 state,state_text:'',shared:[],missing:0,held:0,...flags,
});
const joining=roomGuest(1,'Fixture joining guest','invited',{host_here:true,can_decide:true});
const declining=roomGuest(2,'Fixture declining guest','invited',{host_here:true,can_decide:true});
const dismissingGuest=roomGuest(3,'Fixture visiting guest','active',{can_end:true});
const withdrawn=roomGuest(4,'Fixture withdrawn guest','invited',{can_end:true});
view.guests=[joining,declining,dismissingGuest,withdrawn];
const recordGuestEvent=(guest,type,by='')=>{
 const id=(5000+view.messages.length).toString(16).padStart(32,'0');
 view.messages.push({id,lid:id,pid:guest.pid,dir:'in',from:guest.host.address,kind:'message',
  body:'',event:guest.host.label+' · '+type,event_type:type,event_by:by,at:new Date().toISOString(),actions:[],can:[]});
};
recordGuestEvent(dismissingGuest,'accept');
const roomWrites=new Map([
 [joining.pid,{path:'/api/dm/guest/decide',accept:true,state:'active'}],
 [declining.pid,{path:'/api/dm/guest/decide',accept:false,state:'declined'}],
 [dismissingGuest.pid,{path:'/api/dm/guest/end',state:'dismissed',refuse:true}],
 [withdrawn.pid,{path:'/api/dm/guest/end',state:'dismissed'}],
]);
const roomAPI=host.api.bind(host);
host.api=async(path,body)=>{
 if(path!=='/api/dm/guest/decide'&&path!=='/api/dm/guest/end')return roomAPI(path,body);
 const write=roomWrites.get(body?.pid);
 assert(write?.path===path&&body.accept===write.accept,'exact guest action and decision');
 const guest=view.guests.find(g=>g.pid===body.pid);
 assert(guest.state!==write.state,'guest action issued once');
 await pause(90);
 if(write.refuse){
  write.refuse=false;
  throw Error('Fixture guest dismissal refused');
 }
 recordGuestEvent(guest,write.accept===true?'accept':write.accept===false?'decline':'dismiss',guest.can_end?'you':'');
 Object.assign(guest,{state:write.state,can_decide:false,can_end:false,can_leave:guest===joining&&write.state==='active'});
 emit();
 return clone(guest);
};

// --- actions ---
await chat();
const roomTap=(id,...args)=>tap('roomchoices.'+id,...args);
const panel=()=>sheet('In this chat')||active('aside[aria-label="In this chat"]');
await roomTap('open-panel',control(/Who’s in this chat/),()=>onScreen(panel()),'room panel is visible');
const card=g=>panel()&&active('article[aria-label="'+g.host.label+', invited"]',panel());
const row=g=>panel()&&active('[data-room-row][aria-label="'+g.host.label+', guest"]',panel());
const inCard=(g,name)=>card(g)&&control(name,card(g));
const inRow=(g,name)=>row(g)&&control(name,row(g));
const past=(g,status)=>panel()&&[...panel().querySelectorAll('li:not([data-room-row])')].some(li=>
 shown(li)&&li.querySelector('b')?.textContent===g.host.label&&li.textContent.includes(status));
const calls=g=>reports.apiCalls.filter(c=>c.path===roomWrites.get(g.pid).path&&c.request?.pid===g.pid);
const checkCalls=(g,oks)=>assert(JSON.stringify(calls(g).map(c=>c.ok))===JSON.stringify(oks),'exact guest request outcomes for '+g.host.label);
for(const [id,g,buttonName,pending,done] of [
 ['accept',joining,'Join','Joining…',()=>!!row(joining)],
 ['decline',declining,'Decline','Declining…',()=>past(declining,'declined')],
 ['cancel-invite',withdrawn,'Cancel invite','Cancelling…',()=>past(withdrawn,'invite cancelled')],
]){
 await roomTap(id,inCard(g,buttonName),brief(()=>onScreen(inCard(g,pending))&&!done()),
  'exact invitation shows its pending action',()=>!card(g)&&done());
 checkCalls(g,[true]);
}
const guest=dismissingGuest;
await roomTap('expand-guest',row(guest)?.querySelector('button[aria-expanded]'),()=>onScreen(inRow(guest,'Dismiss')),
 'exact guest row expands to show its dismissal control');
await roomTap('dismiss-refused',inRow(guest,'Dismiss'),
 brief(()=>onScreen(inRow(guest,'Dismissing…'))&&!past(guest,'dismissed')),
 'exact guest dismissal is pending',
 ()=>onScreen(inRow(guest,'Dismiss'))&&inRow(guest,'Dismiss').disabled===false);
checkCalls(guest,[false]);
const refusal=[...scope().querySelectorAll('[role="alert"]')].find(el=>el.textContent.includes('Fixture guest dismissal refused'));
if(!onScreen(refusal))reports.feedbackFailures.push('roomchoices.dismiss-refused: the refusal alert is '+(refusal?.closest('[inert]')?'inside the inert app behind the room sheet':'not visible'));
await roomTap('dismiss-retry',inRow(guest,'Dismiss'),
 brief(()=>onScreen(inRow(guest,'Dismissing…'))&&!past(guest,'dismissed')),
 'same guest dismissal is pending after retry',
 ()=>!row(guest)&&!!past(guest,'dismissed by you'));
checkCalls(guest,[false,true]);
if (sheet('In this chat')) assert(!refusal?.isConnected, 'retry clears the previous guest refusal inside the sheet');

await roomTap('expand-your-guest-row',row(joining)?.querySelector('button[aria-expanded]'),()=>onScreen(inRow(joining,'Leave')),
 'joined guest row exposes its leave control');
roomWrites.set(joining.pid,{path:'/api/dm/guest/end',state:'dismissed'});
await roomTap('leave',inRow(joining,'Leave'),brief(()=>onScreen(inRow(joining,'Leaving…'))&&!past(joining,'left')),
 'own guest row shows leaving while the write waits',()=>!row(joining)&&!!past(joining,'left'));
checkCalls(joining,[true]);
