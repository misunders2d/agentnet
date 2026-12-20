// Only invented server members and a synthetic DM are involved.
const contactName='Contact-fixture-41', contactAddress='contact-fixture-41/laptop';
const retreatName='Contact-fixture-01', retreatAddress='contact-fixture-01/laptop';
const contactID='ad'.repeat(32), refusal='Synthetic contact refused by the server.';
const previouslyKnown=overview.people.find(p=>p.address===peer.address)||peer;
const contactPeer={...clone(previouslyKnown),label:contactName,address:contactAddress,person:'ad'.repeat(32),devices:[]};
overview.directory.current=true;
overview.directory.members.push(...Array.from({length:41},(_,i)=>({
 address:'contact-fixture-'+String(i+1).padStart(2,'0')+'/laptop',presence:'connected',joined:1
})));
const contactAPI=host.api, attempts=[];
const agentID='ac'.repeat(16), threadID='ab'.repeat(16), agentTitle=contactName+' Agent';
const agentBinding={agent_id:agentID,agent_host:peer.address,agent_key:previouslyKnown.devices?.find(d=>d.address===peer.address)?.fingerprint||previouslyKnown.fingerprint||binding.agent_key};
overview.agent_devices=[peer.address];
const thread={...agentBinding,id:threadID,peer:peer.address,title:'Contact fixture agent topic',last_at:now,count:1};
const agentRecord={id:agentID,host:peer.address,host_key:agentBinding.agent_key,label:agentTitle,harness:'pi'};
const agentMarker='Exact retained contact fixture agent message';
host.api=async(path,body)=>{
 const url=new URL(path,location.href);
 if(url.pathname==='/api/dm/new'){
  assert([contactAddress,retreatAddress].includes(body?.address)&&Object.keys(body).length===1,'exact synthetic new DM target');
  attempts.push(body.address);
  await pause(100);
  if(attempts.length<3)throw Error(refusal);
  assert(attempts.length===3&&body.address===contactAddress,'unexpected duplicate or redirected DM creation');
  overview.people.push(contactPeer);
  overview.threads.push(thread);
  overview.dms.push({...overview.dms[0],id:contactID,peer:contactPeer,count:0,last:'',last_id:'',unread:0});
  return {id:contactID};
 }
 if(url.pathname==='/api/dm'&&url.searchParams.get('id')===contactID){
  await pause(chatLoadDelay);
  return clone({...view,id:contactID,peer:contactPeer,messages:[],topics:[],main_topic:{unread:0}});
 }
 if(body===undefined&&url.pathname==='/api/agents'&&url.searchParams.get('host')===peer.address)
  return {host:peer.address,local:false,harnesses:[],agents:[{record:agentRecord,enabled:true}]};
 if(url.pathname==='/api/thread'&&url.searchParams.get('id')===threadID){
  await pause(chatLoadDelay);
  return clone({id:threadID,peer:peer.address,topic:thread,key:{pinned:agentBinding.agent_key},
   messages:[{...view.messages[0],quote:undefined,body:agentMarker}]});
 }
 return contactAPI(path,body);
};

// --- actions ---
const picker=()=>sheet('New chat');
const row=name=>[...(picker()?.querySelectorAll('[data-new-chat-choice]')||[])].find(b=>[...b.querySelectorAll('.font-bold')].some(s=>s.textContent===name));
const search=()=>picker()?.querySelector('input[placeholder="Search people"]');
const review=name=>picker()?.querySelector('section[aria-label="Starting chat with '+name+'"]');
const status=name=>review(name)?.querySelector('[role="status"]');
const writes=()=>reports.apiCalls.filter(c=>c.path==='/api/dm/new');
const exact=(i,address,ok)=>writes().length===i+1&&writes()[i].request.address===address&&writes()[i].ok===ok;
const refused=(name,i,address)=>{const alert=review(name)?.querySelector('[role="alert"]');return onScreen(alert)&&alert.textContent.includes(refusal)&&exact(i,address,false)&&!overview.dms.some(d=>d.id===contactID);};
const pending=(name,i,address)=>brief(()=>onScreen(status(name))&&status(name).textContent==='Starting this chat…'&&writes().length===i+1&&writes()[i].request.address===address&&writes()[i].result===undefined);
const trigger=()=>control('New')||control('New chat');
const open=async id=>await tap(id,trigger(),()=>onScreen(search()),'New Chat shows its people search');
await open('contactchoices.open');
assert(!row(contactName)&&row(retreatName),'initial server list has its first page only');
await tap('contactchoices.more-server',control('Show more server members (1)',picker()),()=>onScreen(row(contactName))&&!control('Show more server members (1)',picker()),'server directory adds its final exact member and removes the consumed control');
const find=async(name,id)=>await fill(id,search(),name,()=>search()?.value===name&&onScreen(row(name))&&picker().querySelectorAll('[data-new-chat-choice]').length===1,'shows only the named server member');
await find(retreatName,'contactchoices.find-retreat');
await tap('contactchoices.refused-before-back',row(retreatName),pending(retreatName,0,retreatAddress),'starting card names the selected member before refusal',()=>refused(retreatName,0,retreatAddress));
await tap('contactchoices.back',control('Back to people',review(retreatName)),()=>!review(retreatName)&&onScreen(search())&&onScreen(row(retreatName)),'people search and exact member restored',()=>search()?.value===retreatName&&exact(0,retreatAddress,false)&&!review(retreatName));
await find(contactName,'contactchoices.find-contact');
await tap('contactchoices.person',row(contactName),pending(contactName,1,contactAddress),'starting card names the exact member before refusal',()=>refused(contactName,1,contactAddress));
const ready=()=>onScreen(root.querySelector('[data-part="conversation"][aria-label="'+contactName+'"] [data-part="timeline"]'));
await tap('contactchoices.retry',control('Try starting chat again',review(contactName)),pending(contactName,2,contactAddress),'retry clears refusal and shows the same destination pending',()=>!picker()&&ready()&&exact(2,contactAddress,true));
assert(attempts.join('|')===[retreatAddress,contactAddress,contactAddress].join('|')&&overview.dms.filter(d=>d.id===contactID).length===1,'one refusal before Back, one refused contact attempt and one successful retry');
if(!onScreen(trigger())){
 await tap('contactchoices.back-to-chats',control('Back to chats'),()=>onScreen(trigger()),'chat list and New Chat trigger restored');
}
await retire();
await open('contactchoices.reopen');
const agentRow=()=>[...(picker()?.querySelectorAll('[data-new-chat-choice]')||[])].find(b=>[...b.querySelectorAll('span')].some(s=>s.textContent==='Agent')&&b.textContent.includes(agentTitle));
await fill('contactchoices.find-agent',search(),contactName,()=>onScreen(row(contactName))&&!!agentRow(),'the same search shows a person and a separate Agent choice');
const agentReady=()=>visibleText(agentMarker)&&!picker();
const agentOpened=()=>!picker()&&[...root.querySelectorAll('section[aria-busy="true"]')].some(el=>onScreen(el)&&el.getAttribute('aria-label')?.includes(agentTitle));
await tap('contactchoices.agent',agentRow(),()=>agentOpened()||agentReady(),'the exact agent opens instead of creating a person chat',()=>agentReady()&&reports.apiCalls.some(c=>c.path.startsWith('/api/thread?')&&new URL(c.path,location.href).searchParams.get('id')===threadID&&c.ok)&&exact(2,contactAddress,true));
assert(!reports.apiCalls.some(c=>['/api/dm/send','/api/send'].includes(c.path)),'starting or opening a conversation sends no message');
