const primary=teams.teams[0];
const {id:agentID,host:agentHost,host_key:agentKey}=catalog.agents[0].record;
const targetAgent={id:agentID,host:agentHost,host_key:agentKey};
const otherAgent={...targetAgent,id:'2'.repeat(32)};
primary.agents=[targetAgent,otherAgent];
const legacy={...clone(primary),id:'7'.repeat(32),version:1,name:'Legacy fixture list',members:[peer.person],agents:[],managers:[peer.person],member:false,manager:false};
teams.teams.push(legacy);
const baseTeamAPI=host.api;
let checkLists=false;
let selectionMode='refuse', rejectJoin=true, rejectCreate=true, releaseSelection;
const createdName='Fixture recreated list';
host.api=async(path,body)=>{
 if(path==='/api/teams'&&checkLists)await pause(writeDelay||90);
 if(path==='/api/teams/snapshot'){
  assert(body.teams.length===1&&body.teams[0]===primary.id,'snapshot names the exact list');
  const mode=selectionMode;
  if(mode==='cancel')await new Promise(resolve=>{releaseSelection=resolve;});
  else await pause(25);
  if(mode==='refuse')throw Error('Synthetic list selection refused');
  return {realm_id:'fixture',sources:[],persons:(mode==='initial'?[peer.person]:mode==='cancel'?[peers[0].person]:[peer.person,me.person,peers[0].person]).map(id=>({id})),at:1};
 }
 if(path==='/api/team'&&body?.op==='create'){
  assert(body.name===createdName&&body.v===2,'exact creation request');
  if(rejectCreate){rejectCreate=false;await pause(25);throw Error('Synthetic list creation refused');}
 }
 if(path==='/api/team'&&body?.team===primary.id){
  await pause(25);
  assert(body.op==='agent-remove'&&Object.keys(targetAgent).every(key=>body.agent?.[key]===targetAgent[key]),'exact agent removal tuple');
  primary.agents=[otherAgent];
  primary.seq++;
  emit();
  return clone(primary);
 }
 if(path==='/api/team'&&body?.team===legacy.id){
  await pause(25);
  assert(body.op===(legacy.member?'leave':'join'),'exact membership operation');
  if(rejectJoin){rejectJoin=false;throw Error('Synthetic membership refused');}
  legacy.member=body.op==='join';
  legacy.members=legacy.member?[peer.person,me.person]:[peer.person];
  legacy.seq++;
  emit();
  return clone(legacy);
 }
 return baseTeamAPI(path,body);
};

// --- actions ---
await settings('People lists','People & agent lists');
const requests=path=>reports.apiCalls.filter(c=>c.path===path);
const snapshots=()=>requests('/api/teams/snapshot');
const changes=()=>requests('/api/team');
const check=async(id,label,region=scope)=>{
 const reads=requests('/api/teams').length,before=changes().length;
 checkLists=true;
 try{
  await tap('teamchoices.'+id,control(label,region()),
   brief(()=>control('Checking lists…',region())?.disabled===true&&!requests('/api/teams').at(-1)?.result),
   'read-only list check starts on the pressed control',
   ()=>control(label,region())?.disabled===false&&requests('/api/teams').length===reads+1&&
    requests('/api/teams').at(-1).ok&&changes().length===before);
 }finally{checkLists=false;}
};
await check('read-again','Read lists again');
const chooseList=async(id,name)=>tap(id,control(new RegExp('^'+name)),()=>!!sheet(name),'exact list opens');
await chooseList('teamchoices.open','Fixture list');
const group=()=>sheet('New group'), chips=()=>group()?.querySelector('[aria-label="Selected people"]');
const reading=brief(()=>group()?.querySelector('[role="status"]')?.textContent.includes(primary.name));
await tap('teamchoices.group',control('Select for a conversation…',sheet(primary.name)),reading,'group review names the list being read',()=>group()?.querySelector('[role="alert"]')?.textContent==='Synthetic list selection refused'&&snapshots().length===1&&snapshots()[0].ok===false);
selectionMode='initial';
await tap('teamchoices.group-retry',control('Try again',group()),reading,'group review reads the same list again',()=>chips()?.textContent.includes(peer.label)&&snapshots().length===2&&snapshots()[1].ok===true);
await retire();
const listForm=()=>[...group().querySelectorAll('fieldset')].find(f=>f.querySelector('legend')?.textContent==='Add people from a list');
const add=()=>control('Add list’s people',listForm());
const selection=()=>listForm().querySelector('section[aria-label="Pending selection from Fixture list"]');
const chosenNames=()=>[...chips().querySelectorAll('button')].map(li=>li.textContent).join('|');
const initialNames=chosenNames();
const pick=async id=>fill(id,listForm().querySelector('select'),primary.id,()=>add()?.disabled===false,'choosing this list enables expansion');
const pending=brief(()=>selection()?.querySelector('[role="status"]')?.textContent==='Checking this list’s current people…'&&add()?.disabled===true);
selectionMode='refuse';
await pick('teamchoices.pick-list');
await tap('teamchoices.add-refused',add(),pending,'exact list selection is pending',()=>selection()?.querySelector('[role="alert"]')?.textContent.includes('Synthetic list selection refused')&&chosenNames()===initialNames&&snapshots().length===3&&snapshots()[2].ok===false);
selectionMode='success';
await tap('teamchoices.retry-selection',control('Retry list selection',selection()),pending,'same list selection is pending again',()=>!selection()&&chips()?.textContent.includes(peers[0].label)&&chips()?.textContent.includes(peer.label)&&chips().querySelectorAll('button').length===2&&snapshots().length===4&&snapshots()[3].ok===true);
selectionMode='cancel';
await pick('teamchoices.pick-cancel-list');
await tap('teamchoices.add-to-cancel',add(),pending,'exact list selection pending before cancellation');
await tap('teamchoices.cancel-selection',control('Cancel list selection',selection()),()=>!selection(),'pending selection disappears immediately',()=>!selection()&&chips().querySelectorAll('button').length===2);
await tap('teamchoices.remove-group-chip',control('Remove '+peers[0].label,chips()),()=>chosenNames()===initialNames,'only the exact selected person is removed');
await until(()=>!!releaseSelection,'canceled snapshot reached synthetic backend');
releaseSelection();
await until(()=>snapshots()[4]?.ok===true,'canceled snapshot finished');
await frame();
assert(!selection()&&chosenNames()===initialNames&&snapshots().length===5,'late snapshot must not reopen selection');
await closeSheet('teamchoices.close-group','New group');
await chooseList('teamchoices.legacy-open',legacy.name);
const detail=()=>sheet(legacy.name);
const card=()=>active('section[aria-label="Pending change to Legacy fixture list"]');
const membership=(op,ok,count)=>changes().length===count&&changes().at(-1)?.request.team===legacy.id&&changes().at(-1)?.request.op===op&&changes().at(-1)?.ok===ok;
const joining=brief(()=>!!control('Joining…',detail())&&card()?.textContent.includes('Saving list change'));
await tap('teamchoices.join-refused',control('Join list',detail()),joining,'exact list shows joining',()=>membership('join',false,1)&&card()?.textContent.includes('Synthetic membership refused')&&!legacy.member&&legacy.members.join()===peer.person);
await retire();
await check('check-membership','Check list change',card);
await tap('teamchoices.join-retry',control('Retry list change',card()),joining,'retry shows joining',()=>membership('join',true,2)&&!card()&&legacy.members.join()===[peer.person,me.person].join()&&!!control('Leave list',detail()));
await tap('teamchoices.leave',control('Leave list',detail()),brief(()=>!detail()&&!!card()?.textContent.includes('Leave list')),'detail closes and exact leave is pending',()=>membership('leave',true,3)&&!card()&&legacy.members.join()===peer.person&&!!control(/^Legacy fixture list/));
await retire();
await chooseList('teamchoices.agent-list-open',primary.name);
const agentRows=()=>[...sheet(primary.name).querySelectorAll('ul[aria-label="Agents in this list"] li')];
const targetRow=()=>agentRows().find(row=>row.textContent.includes('Fixture Codex'));
await until(targetRow,'exact agent appears with its catalog name');
await tap('teamchoices.remove-agent',control('Remove agent',targetRow()),brief(()=>!targetRow()&&agentRows().length===1&&!!active('section[aria-label="Pending change to Fixture list"]')),
 'only the targeted agent disappears while its removal is pending',
 ()=>membershipOperationSaved());
function membershipOperationSaved(){
 const calls=changes(), c=calls.at(-1);
 return calls.length===4&&c.request.team===primary.id&&c.request.op==='agent-remove'&&c.ok===true&&primary.agents.length===1&&primary.agents[0].id===otherAgent.id&&agentRows().length===1&&!targetRow();
}
assert(!reports.apiCalls.some(c=>['/api/groups/create','/api/groups/invite'].includes(c.path)),'selection never sends an invitation');

await closeSheet('teamchoices.close-agent-list',primary.name);
const createField=()=>[...root.querySelectorAll('label')].find(el=>el.textContent==='New list name')?.querySelector('input');
const creation=()=>active('section[aria-label="Pending people list"]');
const creating=brief(()=>creation()?.querySelector('[role="status"]')?.textContent==='Creating this list…'&&creation()?.textContent.includes(createdName));
await fill('teamchoices.create-draft',createField(),createdName,()=>control('Create list')?.disabled===false,'exact name enables list creation');
await tap('teamchoices.create-refused',control('Create list'),creating,'exact draft shows pending creation',
 ()=>changes().length===5&&changes()[4].ok===false&&creation()?.querySelector('[role="alert"]')?.textContent.includes('Synthetic list creation refused')&&!teams.teams.some(t=>t.name===createdName));
await check('check-creation','Check people lists',creation);
await tap('teamchoices.create-retry',control('Try creating list again',creation()),creating,'same name shows pending creation again',
 ()=>changes().length===6&&changes()[5].ok===true&&teams.teams.filter(t=>t.name===createdName).length===1&&!!sheet(createdName)&&!creation());
