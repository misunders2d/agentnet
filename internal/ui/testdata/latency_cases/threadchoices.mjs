const fixtureTopic='1'.repeat(32), fixtureThread='7'.repeat(32);
const fixtureBody='Exact fixture topic message', deviceBody='Exact fixture device message';
const fixtureURL='https://fixture.invalid/thread/'+fixtureThread;
Object.assign(view,{kind:'group',title:'Vitalii built-in room',role:'member',members:[{...me,admin:true}]});
Object.assign(overview.dms[0],{kind:view.kind,title:view.title,role:view.role});
overview.my_agents=view.id;
view.topics=[{id:fixtureTopic,conv:view.id,title:'Fixture plans',renamed:true,state:'active',count:1,last:fixtureBody,last_at:now}];
view.messages.push({...view.messages.at(-1),id:fixtureTopic,lid:fixtureTopic,topic:fixtureTopic,body:fixtureBody});
// The newer device row also contains the group contact's name.
const deviceSummary={id:fixtureThread,peer:peer.address,title:'Fixture device chat',last:deviceBody,last_at:future,count:1,state:'active'};
overview.threads=[deviceSummary];
const deviceThread={id:fixtureThread,peer:peer.address,key:{pending:false},approved:false,task_grant:'device',topic:deviceSummary,
 messages:[{...view.messages.at(-1),id:fixtureThread,lid:fixtureThread,body:deviceBody,topic:undefined}]};
let copiedLink, pastedLink, promptText, refusePermission=true;
Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async value=>{copiedLink=value;}}});
window.prompt=label=>{promptText=label;return fixtureURL;};
host.linkTo=({conv,topic})=>'https://fixture.invalid/chat/'+conv+'/'+topic;
host.openLink=async value=>{
 pastedLink=value;
 assert(value===fixtureURL,'exact pasted fixture link');
 await openTarget(fixtureThread,'thread');
};
const threadBaseAPI=host.api;
const permissionOps=['approve','unapprove','revoke_tasks'];
host.api=async(path,body)=>{
 const url=new URL(path,location.href);
 if(url.pathname==='/api/thread'){
  assert(url.searchParams.get('id')===fixtureThread,'exact fixture device thread');
  await pause(chatLoadDelay);
  return clone(deviceThread);
 }
 if(path!=='/api/act'||!permissionOps.includes(body?.do))return threadBaseAPI(path,body);
 assert(body.id===peer.address,'exact permission target');
 if(!writeDelay)await pause(85);
 if(refusePermission){refusePermission=false;throw Error('Synthetic device permission refused');}
 if(body.do==='revoke_tasks')deviceThread.task_grant='';
 else deviceThread.approved=body.do==='approve';
 emit();
 return {};
};

// --- actions ---
await chat();
const step=(name,...args)=>tap('threadchoices.'+name,...args);
const header=()=>active('[data-part="conversation-head"]');
const menuItem=name=>control(name);
const menu=async(name,item)=>{
 await retire();
 await step(name+'-menu',control('More',header()),()=>!!menuItem(item),'exact chat menu opens');
};
const dismissStatus=async(name,message)=>{
 const status=[...scope().querySelectorAll('[data-status-popup]')].find(e=>onScreen(e)&&e.textContent.includes(message));
 if(status)await step(name,control('Dismiss status',status),()=>!status.isConnected,'exact status closes');
};
const copy=async(name,label,topic)=>{
 const expected='https://fixture.invalid/chat/'+view.id+'/'+topic;
 await menu(name,label);
 const target=menuItem(label);
 if(topic!== 'main'){
  const r=target.getBoundingClientRect();
  const hit=scope().elementFromPoint(r.x+r.width/2,r.y+r.height/2);
  assert(!hit?.closest('[data-status-popup]'),'previous copy status stays below the topic link control');
 }
 await step(name,menuItem(label),()=>copiedLink===expected&&!menuItem(label),'menu closes and the exact scoped link reaches fixture clipboard',()=>copiedLink===expected&&visibleText('Link copied'));
};
await copy('copy-chat','Copy chat link','main');

const chip=()=>active('[data-part="topic-bar"] [data-topic="'+fixtureTopic+'"]');
await step('select-topic',chip(),()=>chip()?.getAttribute('aria-current')==='true','exact fixture topic selected',()=>visibleText(fixtureBody)||[...scope().querySelectorAll('[data-message-bubble]')].some(b=>shown(b)&&b.textContent.includes(fixtureBody)));
await copy('copy-topic','Copy topic link',fixtureTopic);
await dismissStatus('clear-topic-copy','Link copied');
await menu('built-in','In this chat');
assert(!control('Rename group…')&&!control('Leave group…'),'built-in room hides rename and leave');
await step('built-in-panel',menuItem('In this chat'),()=>onScreen(active('[data-built-in-group]')),'room panel explains built-in group protections');
if(sheet('In this chat'))await closeSheet('threadchoices.built-in-close','In this chat');
else await step('built-in-close',control('Close panel'),()=>!active('aside[aria-label="In this chat"]'),'room panel closes');
await menu('open-link','Open link…');
const openLinkReady=()=>{
 const bubble=active('[data-mid="'+fixtureThread+'"] [data-message-bubble]');
 return onScreen(bubble)&&bubble.textContent.includes(deviceBody);
};
await step('open-link',menuItem('Open link…'),()=>promptText==='Paste an AgentNet link'&&pastedLink===fixtureURL&&!menuItem('Open link…'),'paste is handed to the fixture host and the menu closes',openLinkReady);

const writes=()=>reports.apiCalls.filter(c=>c.path==='/api/act'&&permissionOps.includes(c.request?.do));
const pending=word=>header()?.querySelector('[data-grant=pending]')?.textContent===word;
const permission=async(name,label,confirm,word,op,result,check)=>{
 await menu(name,label);
 await step(name,menuItem(label),()=>!!control(confirm),'exact device permission confirmation opens');
 await step(name+'-confirm',control(confirm),brief(()=>!control(confirm)&&pending(word)&&writes().at(-1)?.result===undefined),
  'device header shows the permission pending before reply',
  ()=>!pending(word)&&writes().at(-1)?.ok===result&&check());
 const last=writes().at(-1);
 assert(last.request.do===op&&last.request.id===peer.address,'exact device permission operation');
};
const allow='Answer their questions automatically…', deny='Stop answering their questions automatically…';
// Native permissions belong to the daemon that runs this device's agents.
const grants=host.platform==='daemon';
if(grants){
 const approve=(name,result,check)=>permission(name,allow,'Answer automatically','Turning on automatic answers…','approve',result,check);
 await approve('approve-refused',false,()=>!deviceThread.approved&&visibleText('Synthetic device permission refused'));
 assert(writes().length===1,'one refused request');
 await dismissStatus('clear-refusal','Synthetic device permission refused');
 await approve('approve-retry',true,()=>deviceThread.approved);
 assert(writes().length===2,'one retry request');
 await permission('unapprove',deny,'Stop automatic answers','Turning off automatic answers…','unapprove',true,()=>!deviceThread.approved);
 await permission('revoke-tasks','Stop running their tasks without asking…','Remove permission','Removing task permission…','revoke_tasks',true,()=>!deviceThread.task_grant);
}
await menu('delete-chat','Delete chat…');
assert(!!menuItem(allow)===grants&&!menuItem(deny)&&!menuItem('Stop running their tasks without asking…'),'permissions off on daemon, absent on portable devices');
const deleteTitle='Delete this whole chat from your devices?';
await step('delete-chat',menuItem('Delete chat…'),()=>!!sheet(deleteTitle)&&sheet(deleteTitle).textContent.includes('one topic'),'exact whole-device-chat deletion scope is shown');
await closeSheet('threadchoices.delete-cancel',deleteTitle);
assert(writes().length===(grants?4:0)&&!reports.apiCalls.some(c=>c.method==='write'&&c.path.includes('delete')),'only the daemon changes permissions; delete cancelled');
