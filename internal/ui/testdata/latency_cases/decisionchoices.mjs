// Synthetic requests and invitations. A refusal leaves every projection intact.
const decisionItem=(n,excerpt,reason,actions,extra={})=>({
 id:n.toString(16).padStart(32,'0'),conv:view.id,peer:peer.address,
 kind:'task',reason,excerpt,actions,at:new Date().toISOString(),...extra,
});
const allowItem=decisionItem(7101,'Fixture one-time request','agent_awaiting',['accept']);
const declineItem=decisionItem(7102,'Fixture declined request','agent_awaiting',['decline']);
const heldItem=decisionItem(7103,'Fixture question for the person','person_turn',['resolve'],{kind:'question'});
const invitation=(n,excerpt,role,extra)=>decisionItem(n,excerpt,'agent_invite',['accept','decline'],{
 role,pid:(n+100).toString(16).padStart(32,'0'),...extra,
});
const joinGuest=invitation(7104,'Fixture guest to join','human');
const declineGuest=invitation(7105,'Fixture guest to decline','human');
const joinAgent=invitation(7106,'Fixture agent to allow','agent');
const declineAgent=invitation(7107,'Fixture agent to decline','agent');
const guestFallback=invitation(7108,'Fixture guest decision fallback','human',{conv:'7'.repeat(64)});
const agentFallback=invitation(7109,'Fixture agent decision fallback','agent',{conv:'8'.repeat(64)});
const fallbackChats=new Map([guestFallback,agentFallback].map(item=>[item.conv,item]));
overview.needs_you=[allowItem,declineItem,joinGuest,declineGuest,joinAgent,declineAgent,guestFallback,agentFallback];
overview.held=[heldItem];
view.guests=[joinGuest,declineGuest].map(item=>({
 pid:item.pid,host:me,inviter:peer,state:'invited',state_text:'Invited',
 shared:[],missing:0,held:0,host_here:true,can_decide:true,
}));
view.agents=[joinAgent,declineAgent].map(item=>({
 pid:item.pid,host:me,inviter:peer,agent_id:'7'.repeat(32),state:'invited',
 state_text:'Invited',shared:[],tasks_from:[],host_here:true,can_decide:true,
}));
overview.groups=true;
for(const [id,item] of fallbackChats){
 overview.dms.push({...overview.dms[0],id,kind:'group',title:item.excerpt});
}
const declineReason='Fixture declines this exact request';
const decisionWrites=new Map([
 [allowItem.id,{item:allowItem,path:'/api/act',request:{do:'accept',id:allowItem.id},refuse:true}],
 [declineItem.id,{item:declineItem,path:'/api/act',request:{do:'decline',id:declineItem.id,reason:declineReason},refuse:true}],
 [heldItem.id,{item:heldItem,path:'/api/act',request:{do:'resolve',id:heldItem.id}}],
 ...[[joinGuest,true],[declineGuest,false],[joinAgent,true],[declineAgent,false]].map(([item,accept])=>
  [item.pid,{item,path:'/api/dm/'+(item.role==='human'?'guest':'agent')+'/decide',request:{pid:item.pid,accept},refuse:accept}],
 ),
]);
const openedFallbackChats=new Set();
const decisionAPI=host.api.bind(host);
host.api=async(path,body)=>{
 const url=new URL(path,location.href);
 const fallback=fallbackChats.get(url.searchParams.get('id'));
 if(url.pathname==='/api/dm'&&fallback){
  if(!openedFallbackChats.has(fallback.conv))throw Error('Fixture invitation preview unavailable');
  await pause(chatLoadDelay);
  return clone({...view,id:fallback.conv,kind:'group',title:fallback.excerpt,agents:[],guests:[]});
 }
 const decision=path==='/api/act'&&['accept','decline','resolve'].includes(body?.do);
 if(!decision&&!['/api/dm/guest/decide','/api/dm/agent/decide'].includes(path))return decisionAPI(path,body);
 body=JSON.parse(JSON.stringify(body)); // what is sent: an unset field is not
 const write=decisionWrites.get(body?.id||body?.pid);
 assert(write?.path===path&&!write.done&&Object.keys(body).length===Object.keys(write.request).length&&
  Object.entries(write.request).every(([key,value])=>body[key]===value),'exact decision, no standing grant');
 await pause(90);
 if(write.refuse){
  write.refuse=false;
  throw Error(write.item.excerpt+' refused');
 }
 write.done=true;
 overview.needs_you=overview.needs_you.filter(item=>item!==write.item);
 overview.held=overview.held.filter(item=>item!==write.item);
 if(body.pid){
  const record=[...view.guests,...view.agents].find(item=>item.pid===body.pid);
  record.state=body.accept?'active':'declined';
  record.can_decide=false;
  emit();
  return clone(record);
 }
 emit();
 return {note:'Fixture exact decision recorded'};
};

// --- actions ---
const decisionTap=(id,...args)=>tap('decisionchoices.'+id,...args);
const card=item=>[...scope().querySelectorAll('article')].find(el=>shown(el)&&el.textContent.includes(item.excerpt));
const choice=(item,name)=>card(item)&&control(name,card(item));
const opened=()=>[...scope().querySelectorAll('h1,h2')].some(el=>el.textContent==='Requests'&&onScreen(el));
const openRequests=id=>decisionTap(id,button(/^Requests/),opened,'exact Requests cards visible');
await openRequests('open');
const checkDecision=(item,outcomes)=>{
 const write=decisionWrites.get(item.pid||item.id);
 const calls=reports.apiCalls.filter(call=>call.path===write.path&&(call.request?.id||call.request?.pid)===(item.pid||item.id));
 assert(JSON.stringify(calls.map(call=>call.ok))===JSON.stringify(outcomes),'exact request outcomes for '+item.excerpt);
};
const allowReady=()=>choice(allowItem,'Allow once')?.disabled===false;
const allowing=brief(()=>onScreen(choice(allowItem,'Allowing…')));
await decisionTap('allow-refused',choice(allowItem,'Allow once'),allowing,'exact request is allowing once',
 ()=>allowReady()&&visibleText(allowItem.excerpt+' refused'));
checkDecision(allowItem,[false]);
await decisionTap('allow-retry',choice(allowItem,'Allow once'),allowing,'same exact request is allowing once again',()=>!card(allowItem));
checkDecision(allowItem,[false,true]);

for(const [id,item,buttonName,pending] of [
 ['guest-join',joinGuest,'Join conversation','Joining…'],
 ['guest-decline',declineGuest,'No thanks','Declining…'],
 ['agent-join',joinAgent,'Let it join','Letting it join…'],
 ['agent-decline',declineAgent,'Decline','Declining…'],
]){
 await until(()=>choice(item,buttonName)?.disabled===false,'decision enabled for '+item.excerpt);
 const feedback=brief(()=>onScreen(choice(item,pending)));
 const refused=item===joinGuest||item===joinAgent;
 if(refused){
  await decisionTap(id+'-refused',choice(item,buttonName),feedback,'exact invitation decision is pending',
   ()=>choice(item,buttonName)?.disabled===false&&visibleText(item.excerpt+' refused'));
  checkDecision(item,[false]);
 }
 await decisionTap(refused?id+'-retry':id,choice(item,buttonName),feedback,
  'exact invitation shows the selected decision pending',()=>!card(item));
 checkDecision(item,refused?[false,true]:[true]);
}

for(const [id,item,title,name] of [
 ['decline',declineItem,'Decline this task?','Decline'],
 ['held',heldItem,'Mark as handled?','Mark as handled'],
]){
 await decisionTap(id+'-open',choice(item,name),()=>onScreen(sheet(title)),'exact decision sheet opens');
 checkDecision(item,[]);
 if(item===declineItem){
  const field=sheet(title).querySelector('textarea');
  await fill('decisionchoices.decline-reason',field,declineReason,()=>field.value===declineReason,'exact decline explanation visible');
 }
 const confirm=(suffix,complete)=>{
  const dialog=sheet(title);
  return decisionTap(id+suffix,control(name,dialog),
   brief(()=>dialog.hasAttribute('data-ending-style')||!dialog.isConnected),
   'exact confirmation sheet starts closing',()=>!dialog.isConnected&&complete());
 };
 if(item===declineItem){
  await confirm('-refused',()=>choice(item,name)?.disabled===false&&visibleText(item.excerpt+' refused'));
  checkDecision(item,[false]);
  await decisionTap(id+'-reopen',choice(item,name),()=>onScreen(sheet(title)),'exact decline sheet reopens',
   ()=>sheet(title)?.querySelector('textarea')?.value===declineReason);
 }
 await confirm('-confirm',()=>!card(item)&&decisionWrites.get(item.id).done);
 checkDecision(item,item===declineItem?[false,true]:[true]);
 await retire();
}

for(const [id,item] of [['guest-fallback',guestFallback],['agent-fallback',agentFallback]]){
 await until(()=>choice(item,'Decide in chat'),'failed invitation preview offers exact chat');
 const ready=()=>onScreen(active('[data-part="conversation"][aria-label="'+item.excerpt+'"]'));
 const opening=()=>onScreen(active('section[aria-busy="true"][aria-label="Opening '+item.excerpt+'"]'));
 const decisionCalls=()=>reports.apiCalls.filter(c=>decisionWrites.has(c.request?.id||c.request?.pid)).length;
 const before=decisionCalls();
 openedFallbackChats.add(item.conv);
 await decisionTap(id,choice(item,'Decide in chat'),()=>opening()||ready(),'selected invitation chat opens',ready);
 assert(decisionCalls()===before,
  'fallback navigation must not issue a decision');
 if(item===guestFallback){
  if(!button(/^Requests/))await decisionTap('back-to-chats',button('Back to chats'),
   ()=>onScreen(button(/^Requests/)),'chat list navigation returns with Requests available');
  // A short phone can restore the previous reading position below the title.
  await decisionTap('return-to-requests',button(/^Requests/),
   ()=>opened()||button(/^Requests/)?.getAttribute('aria-current')==='page'&&onScreen(choice(agentFallback,'Decide in chat')),
   'Requests returns at its heading or at the next visible invitation');
 }
}
assert(!reports.apiCalls.some(c=>c.method==='write'&&(c.path==='/api/approve'||
 c.path==='/api/act'&&['approve','grant_tasks','accept_always'].includes(c.request?.do))),
 'request and invitation decisions never write standing approval');
