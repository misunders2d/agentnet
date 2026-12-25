const cardRequest=(n,body,state,actions,extra={})=>{
 const id=n.toString(16).padStart(32,'0');
 return {id,lid:id,body,state,actions,dir:'in',from:peer.address,kind:'question',
  delivery:'delivered',origin:'ui',at:now,can:[],reactions:[],author:{label:peer.label},...extra};
};
const cardQuestion=cardRequest(7401,'Fixture question for a personal answer\n'+
 'This is the exact retained question text. '.repeat(8),'held',['reply','accept','approve','decline']);
const cardTask=cardRequest(7402,'Fixture task for standing permission','awaiting',['accept','accept_always','reply','decline'],{kind:'task',proposal:{
 question_id:cardQuestion.id,question:'Exact fixture question behind the task',asker:peer.address,
 proposal_id:'7399'.padStart(32,'0'),proposal:'Exact fixture suggestion for this task',confirmed_by:peer.address,
}});
const cardRunning=cardRequest(7403,'Fixture running question','running',['cancel']);
const cardInterrupted=cardRequest(7404,'Fixture interrupted question','interrupted',['accept','reply','resolve'],{detail:'Exact original fixture result'});
const cardProposal=cardRequest(7405,'Exact proposed fixture task','proposal',['do_it'],{kind:'answer'});
delete cardProposal.author;
view.messages.push(cardProposal);
const cardThreadID='7400'.padStart(32,'0');
const cardTopic={id:cardThreadID,peer:peer.address,title:'Fixture approval thread',
 last:'Exact fixture approval thread preview',last_at:now,count:4};
const cardThread={id:cardThreadID,peer:peer.address,key:{pinned:peer.fingerprint},
 approved:false,task_grant:'',topic:cardTopic,messages:[cardQuestion,cardTask,cardRunning,cardInterrupted]};
overview.threads.push(cardTopic);
const cardWrites=new Map([
 ['approve',{id:peer.address,apply:()=>{cardThread.approved=true;}}],
 ['accept_always',{id:cardTask.id,apply:()=>{cardThread.task_grant='active';cardTask.state='running';cardTask.actions=['cancel'];}}],
 ['cancel',{id:cardRunning.id,apply:()=>{cardRunning.state='cancelled';cardRunning.actions=['accept','reply'];}}],
 ['accept',{id:cardRunning.id,apply:()=>{cardRunning.state='running';cardRunning.actions=['cancel'];}}],
 ['resolve',{id:cardInterrupted.id,apply:()=>{cardInterrupted.state='resolved';cardInterrupted.actions=[];}}],
]);
const cardAPI=host.api.bind(host);
host.api=async(path,body)=>{
 const route=new URL(path,location.href);
 if(route.pathname==='/api/thread'&&route.searchParams.get('id')===cardThreadID){
  await pause(chatLoadDelay);
  return clone(cardThread);
 }
 const write=path==='/api/act'&&cardWrites.get(body?.do);
 if(!write)return cardAPI(path,body);
 body=JSON.parse(JSON.stringify(body)); // what is sent: an unset field is not
 assert(Object.keys(body).length===2&&body.id===write.id&&!write.done,'exact card decision and authorization target');
 await pause(90);
 if(!write.refused){write.refused=true;throw Error('Fixture card decision refused: '+body.do);}
 write.apply();
 write.done=true;
 emit();
 return {note:'Fixture card decision recorded'};
};

// --- actions ---
const cardTap=(id,...args)=>tap('cardchoices.'+id,...args);
const threadRow=[...root.querySelectorAll('[data-part="chat-row"]')].find(el=>el.textContent.includes(cardTopic.last));
const row=m=>root.querySelector('[data-mid="'+m.id+'"]');
const openCardChat=async(id,button,message)=>{
 const title=button.querySelector('[data-part="chat-title"]').textContent.trim();
 const opening=()=>[...root.querySelectorAll('section[aria-busy="true"]')].some(s=>s.getAttribute('aria-label')==='Opening '+title&&onScreen(s));
 const ready=()=>onScreen(row(message)?.closest('[data-part="timeline"]'));
 await cardTap(id,button,()=>opening()||ready(),'selected chat header appears, then its exact request loads',ready);
};
await openCardChat('open-thread',threadRow,cardQuestion);
const choice=(m,name)=>row(m)&&control(name,row(m));
const writeCalls=op=>reports.apiCalls.filter(c=>c.path==='/api/act'&&(!op||c.request?.do===op));
await until(()=>choice(cardQuestion,'Show all of it'),'long question card visible');
const expand=choice(cardQuestion,'Show all of it');
const text=expand.previousElementSibling;
await cardTap('full-text',expand,()=>!text.classList.contains('line-clamp-4')&&expand.textContent==='Show less','exact full question expands');
await cardTap('less-text',expand,()=>text.classList.contains('line-clamp-4')&&expand.textContent==='Show all of it','question returns to its preview');
const answer=async(m,id)=>{
 const count=writeCalls().length;
 await cardTap(id,choice(m,'Answer it yourself'),()=>onScreen(control('Don’t answer it here'))&&control('Don’t answer it here').parentElement.textContent.includes(m.body.split('\n')[0]),'composer shows the selected question as the reply target');
 assert(writeCalls().length===count,'personal reply selection must not authorize execution');
 await cardTap(id+'-clear',control('Don’t answer it here'),()=>!control('Don’t answer it here'),'composer reply target clears');
};
await answer(cardQuestion,'answer-awaiting');
const provenance=choice(cardTask,'How this task was chosen');
await cardTap('task-provenance',provenance,()=>provenance.getAttribute('aria-expanded')==='true'&&
 visibleText('Your agent suggested: '+cardTask.proposal.proposal),'exact proposal provenance expands');

const decide=async(op,m,trigger,titlePattern,confirm,complete,pending)=>{
 const dialog=()=>[...scope().querySelectorAll('[role="dialog"]')].find(d=>shown(d)&&titlePattern.test(d.querySelector('h2')?.textContent||''));
 for(const refused of [true,false]){
  const disclosure=row(m)?.querySelector('[data-terminal-request]');
  if(disclosure&&!disclosure.open){
   await cardTap(op+'-restore-details',disclosure.querySelector('summary'),
    ()=>disclosure.open&&shown(choice(m,trigger)),'restored request details reveal the same decision');
  }
  await cardTap(op+(refused?'-open':'-reopen'),choice(m,trigger),()=>onScreen(dialog()),'exact decision confirmation visible');
  assert(writeCalls(op).length===(refused?0:1),'opening confirmation must not write');
  const d=dialog();
  await cardTap(op+(refused?'-refused':'-confirm'),control(confirm,d),
   brief(()=> (d.hasAttribute('data-ending-style')||!d.isConnected)&&pending()),
   'confirmation closes and selected action shows local feedback',
   refused?()=>!d.isConnected&&(op==='resolve'?!!row(m)?.querySelector('[data-terminal-request]'):choice(m,trigger)?.disabled===false)&&visibleText('Fixture card decision refused: '+op):()=>!d.isConnected&&complete());
  assert(JSON.stringify(writeCalls(op).map(c=>c.ok))===JSON.stringify(refused?[false]:[false,true]),'one exact write per confirmation');
  await retire();
 }
};
await decide('approve',cardQuestion,/^Approve /,/^Approve /,/^Approve /,
 ()=>cardThread.approved&&choice(cardQuestion,'Allow once')?.disabled===false,
 ()=>choice(cardQuestion,/^Approve /)?.disabled===true);
await decide('accept_always',cardTask,/^Always allow /,/^Always allow /,'Always allow',
 ()=>!!choice(cardTask,'Stop'),()=>choice(cardTask,/^Always allow /)?.disabled===true);
await decide('cancel',cardRunning,'Stop',/^Stop .*\?$/,'Stop',
 ()=>!!row(cardRunning)?.querySelector('[data-terminal-request]'),
 ()=>choice(cardRunning,'Stopping…')?.disabled===true);
const stopped=row(cardRunning).querySelector('[data-terminal-request]');
await cardTap('stopped-details',stopped.querySelector('summary'),()=>stopped.open&&shown(choice(cardRunning,'Answer it yourself')),'exact stopped card actions revealed');
await answer(cardRunning,'answer-stopped');
for(const refused of [true,false]){
 await cardTap(refused?'rerun-refused':'rerun-confirm',choice(cardRunning,'Run it again'),
  brief(()=>choice(cardRunning,'Starting…')?.disabled===true),'exact stopped request shows Starting…',
  refused?()=>choice(cardRunning,'Run it again')?.disabled===false&&visibleText('Fixture card decision refused: accept'):()=>!!choice(cardRunning,'Stop'));
 assert(JSON.stringify(writeCalls('accept').map(c=>c.ok))===JSON.stringify(refused?[false]:[false,true]),'one exact write per run-again tap');
}
const interrupted=row(cardInterrupted).querySelector('[data-terminal-request]');
await cardTap('interrupted-details',interrupted.querySelector('summary'),()=>interrupted.open&&shown(choice(cardInterrupted,'Mark as handled')),'interrupted request exposes its handling action');
await decide('resolve',cardInterrupted,'Mark as handled',/^Mark as handled\?$/,'Mark as handled',
 ()=>!!row(cardInterrupted)?.querySelector('[data-request-result]'),
 ()=>onScreen(row(cardInterrupted)?.querySelector('[data-dismiss-pending]')));
const result=row(cardInterrupted).querySelector('[data-request-result]');
await cardTap('original-result',result.querySelector('summary'),()=>result.open&&shown([...result.querySelectorAll('p')].find(p=>p.textContent==='Exact original fixture result')),'original result disclosed on the exact closed request');

if(innerWidth<1024){
 await cardTap('back-to-chats',control('Back to chats'),()=>!!initialChat(),'chat list returns for the proposal');
}
const proposalRow=()=>root.querySelector('[data-mid="'+cardProposal.id+'"]');
const personal=[...root.querySelectorAll('[data-part="chat-row"]')].find(el=>
 el.textContent.includes(peer.label)&&!el.textContent.includes(cardTopic.last));
await openCardChat('open-proposal-chat',personal,cardProposal);
const proposalTitle='Change suggested task';
await cardTap('proposal-edit',control('Change…',proposalRow()),()=>onScreen(sheet(proposalTitle)),'exact proposal editor opens');
const proposalDialog=sheet(proposalTitle);
const proposalDraft=proposalDialog.querySelector('textarea');
assert(proposalDraft.value===cardProposal.body,'editor shows the stored proposal');
const previousWrites=writeCalls().length;
await cardTap('proposal-footer-cancel',control('Cancel',proposalDialog),
 brief(()=>proposalDialog.hasAttribute('data-ending-style')||!proposalDialog.isConnected),
 'proposal footer Cancel starts closing its editor',
 ()=>!proposalDialog.isConnected&&!!control('Do it',proposalRow()));
assert(writeCalls().length===previousWrites,'cancel must not submit the proposal');
