overview.message_search=true;
overview.groups=true;
const searchWord='Fixture compass';
const searchReads=[];
const agentPrefix='Compass session',remoteAgents=[];
// Keep the seeded DM visible on narrow screens. These 41 saved sessions
// belong behind it, regardless of the seed clock on the host.
overview.dms[0].last_at=now;
const sessionTime=new Date(Date.parse(now)-60000).toISOString();
const agentKey=peer.devices?.find(d=>d.address===peer.address)?.fingerprint||peer.fingerprint||'33333333-44444444-55555555-66666666';
const {record}=catalog.agents[0];
for(let i=0;i<41;i++){
 const id=(i+500).toString(16).padStart(32,'0');
 const label=agentPrefix+' '+String(i+1).padStart(2,'0');
 remoteAgents.push({record:{...record,id,label,host:peer.address,host_key:agentKey,harness:'codex-chat'},enabled:true});
 overview.threads.push({id,peer:peer.address,agent_host:peer.address,agent_key:agentKey,agent_id:id,title:label,last_at:sessionTime,count:1,unread:0,running:0});
}

const targetMessage=view.messages.at(-1);
targetMessage.body=searchWord+' first page https://example.invalid/compass';
const searchHit=(id,text)=>({id,kind:'dm',conv:view.id,from:peer.address,dir:'in',at:now,text});
const searchAPI=host.api;
let searchRefused=false;
const groupTitle='Fixture search review',groupID='d'.repeat(64);
const groupWrites=[];

host.api=async(path,body)=>{
 const url=new URL(path,location.href);
 if(url.pathname==='/api/agents'&&url.searchParams.get('host')===peer.address)return {host:peer.address,local:false,agents:remoteAgents,harnesses:[]};
 if(url.pathname==='/api/groups/new'){
  assert(body.title===groupTitle,'creation must name the exact group');
  groupWrites.push('create');
  await pause(writeDelay||160);
  overview.dms.push({...overview.dms[0],id:groupID,kind:'group',title:groupTitle,role:'admin',members:[me],count:0,unread:0,last:'',last_id:''});
  return {id:groupID};
 }
 if(url.pathname==='/api/groups/invite'){
  assert(body.conv===groupID&&body.person===peers[0].person,'invitation must target the exact group and person');
  groupWrites.push('invite');
  await pause(writeDelay||160);
  throw Error('Fixture group invitation refused');
 }
 if(url.pathname==='/api/dm'&&url.searchParams.get('id')===groupID){
  await pause(chatLoadDelay);
  return {...clone(view),id:groupID,kind:'group',title:groupTitle,role:'admin',members:[me],messages:[],topics:[]};
 }
 if(url.pathname!=='/api/search')return searchAPI(path,body);
 const q=url.searchParams.get('q'),filter=url.searchParams.get('filter')||'',before=url.searchParams.get('before')||'';
 if(q!==searchWord)return {hits:[]};
 const read={filter,before,done:false};
 searchReads.push(read);
 await pause(writeDelay||160);
 read.done=true;
 if(filter==='links'&&!searchRefused){
  searchRefused=true;
  throw Error('Fixture search temporarily unavailable');
 }
 if(filter==='files'||!filter)return {hits:[]};
 if(before==='fixture-next')return {hits:[searchHit('e'.repeat(32),searchWord+' destination')]};
 assert(!before,'unexpected search cursor');
 return {hits:[searchHit(targetMessage.id,targetMessage.body),...Array.from({length:19},(_,i)=>searchHit((i+100).toString(16).padStart(32,'0'),searchWord+' archived '+i))],next:'fixture-next'};
};

// --- actions ---
const settingsRows=()=>onScreen(control(/^Your devices/));
const chatsNav=()=>button(/^Chats/);
const newChat=()=>control('New')||control('New chat');
overview.person=null;
emit();
await until(()=>!!control('Choose my name'),'unnamed fixture is reflected in Chats');
await tap('searchchoices.list-name',control('Choose my name'),settingsRows,'name action opens Settings');
await tap('searchchoices.list-return',chatsNav(),()=>onScreen(control('Choose my name')),'unnamed Chats view returns');
await tap('searchchoices.new-unnamed',newChat(),()=>!!sheet('New chat')&&onScreen(control('Choose my name',sheet('New chat'))),'new chat shows the name requirement');
await tap('searchchoices.picker-name',control('Choose my name',sheet('New chat')),()=>settingsRows()&&!sheet('New chat'),'name action closes New chat and opens Settings');
await retire();
overview.person=me;
overview.links=[{id:'f'.repeat(32),state:'pending',name:'Fixture joining tablet',address:'fixture/tablet',requested_at:now,expires:future}];
emit();
const attention=()=>active('[data-part="attention-banner"]');
await tap('searchchoices.chats-attention',chatsNav(),()=>onScreen(attention())&&attention().textContent.includes('Fixture joining tablet'),'Chats shows the exact pending tablet');
await tap('searchchoices.attention',attention(),()=>visibleText('Fixture joining tablet')&&!onScreen(attention()),'the pending tablet is visible in Requests');
overview.links=[];
emit();
await tap('searchchoices.chats-return',chatsNav(),()=>onScreen(newChat())&&!attention(),'Chats returns with the synthetic request removed');

const field=()=>active('[data-part="list"] input[type="search"]');
if(!field())await tap('searchchoices.open',control('Search chats'),()=>onScreen(field()),'chat search input visible');
const filters=()=>active('[aria-label="Search in"]');
const chip=name=>filters()&&control(name,filters());
const pressed=name=>onScreen(chip(name))&&chip(name).getAttribute('aria-pressed')==='true';
await fill('searchchoices.query',field(),searchWord,()=>field()?.value===searchWord&&pressed('All'),'exact query and scope controls visible',
 ()=>searchReads.some(r=>!r.filter&&r.done));
const finding=()=>onScreen(active('[data-part="message-results"] [role="status"]'))&&visibleText('Searching messages…');
const refusal=()=>active('[data-part="message-results"] [role="alert"]');
await tap('searchchoices.links',chip('Links'),brief(()=>pressed('Links')&&finding()),'Links selected and search shown pending',
 ()=>onScreen(refusal())&&refusal().textContent.includes('Fixture search temporarily unavailable')&&searchReads.filter(r=>r.filter==='links').length===1);
const hit=suffix=>[...scope().querySelectorAll('[data-part="message-hit"]')].find(b=>b.textContent.includes(searchWord+suffix));
await tap('searchchoices.retry',control('Try again',refusal()),brief(()=>!refusal()&&finding()),'refusal clears and the same lookup restarts',
 ()=>onScreen(hit(' first page'))&&!!control('Show more links')&&searchReads.filter(r=>r.filter==='links'&&!r.before).length===2);
const moreLinks=()=>control('Show more links');
const loadingLinks=()=>control('Loading…',active('[data-part="message-results"]'));
await tap('searchchoices.more',moreLinks(),brief(()=>onScreen(loadingLinks())&&loadingLinks().disabled&&!moreLinks()&&!!hit(' first page')),'pagination shows its control loading and retains the first page',
 ()=>!!hit(' first page')&&!!hit(' destination')&&!moreLinks()&&searchReads.filter(r=>r.filter==='links'&&r.before==='fixture-next'&&r.done).length===1);
await tap('searchchoices.files',chip('Files'),()=>pressed('Files')&&!hit(' destination'),'Files selection hides the previous Links results',
 ()=>visibleText('No files match “'+searchWord+'”.')&&searchReads.filter(r=>r.filter==='files'&&r.done).length===1);
await tap('searchchoices.links-again',chip('Links'),()=>pressed('Links'),'Links selection restored',
 ()=>!!moreLinks()&&!!hit(' first page'));
const opening=()=>active('section[aria-busy="true"][aria-label="Opening '+peer.label+'"]');
const timeline=()=>active('[data-part="conversation"][aria-label="'+peer.label+'"] [data-part="timeline"]');
await tap('searchchoices.hit',hit(' first page'),()=>onScreen(opening())||onScreen(timeline()),'matching chat visibly opens',
 ()=>onScreen(timeline()?.querySelector('[data-mid="'+targetMessage.id+'"]')));

if(!wideComposer)await tap('searchchoices.back-from-hit',control('Back to chats'),()=>onScreen(field())||onScreen(newChat()),'chat list returns after opening the search hit');
if(!wideComposer&&control('Cancel')&&field())await tap('searchchoices.cancel-after-hit',control('Cancel'),()=>!field()&&onScreen(newChat()),'chat search closes to the list');
const picker=()=>sheet('New chat')||sheet('New group');
await tap('searchchoices.new',control('New')||control('New chat'),()=>onScreen(picker()?.querySelector('input[type="search"]')),'new chat picker visibly opens');
const agentField=()=>picker()?.querySelector('input[type="search"]');
const agentHeading=()=>[...(picker()?.querySelectorAll('h3')||[])].find(h=>h.textContent==='Agents you talk to');
const agentRows=()=>[...(agentHeading()?.nextElementSibling?.querySelectorAll('button[data-new-chat-choice]')||[])];
const moreAgents=()=>[...(picker()?.querySelectorAll('button')||[])].find(b=>label(b)==='Show more agents (1)');
const tailAgent=()=>agentRows().find(b=>b.textContent.includes(agentPrefix+' 41'));
await fill('searchchoices.agent-query',agentField(),agentPrefix,
 ()=>onScreen(agentRows()[0])&&agentRows()[0].textContent.includes(agentPrefix+' 01'),'exact first matching agent is visible',
 ()=>agentRows().length===40&&!!moreAgents()&&!tailAgent());
await tap('searchchoices.more-agents',moreAgents(),()=>onScreen(tailAgent())&&!moreAgents(),'exact final agent appears and pagination control leaves');
await tap('searchchoices.clear-agent-query',control('Clear search',picker()),()=>agentField()?.value===''&&!tailAgent(),'query clears and agent results retire');
const groupOption=()=>control(/^New group/,picker());
await tap('searchchoices.group',groupOption(),()=>onScreen(picker()?.querySelector('form input:not([type])')),'group name field visible');
const nameField=()=>picker()?.querySelector('form input:not([type])');
const create=()=>control('Create group',picker());
await fill('searchchoices.group-name',nameField(),groupTitle,()=>nameField()?.value===groupTitle&&create()?.disabled===false,'exact group name enables creation');
const personOption=[...picker().querySelectorAll('label')].find(l=>l.textContent.trim()===peers[0].label)?.querySelector('input[type="checkbox"]');
await tap('searchchoices.group-person',personOption,()=>personOption.checked&&onScreen(control('Remove '+peers[0].label,picker())),'only the selected person appears as a chip');
const review=()=>active('section[aria-label="Creating group “'+groupTitle+'”"]');
const refused=()=>visibleText('Could not confirm this step. Fixture group invitation refused')&&!!control('Use group without remaining invitations',review());
await tap('searchchoices.group-create',create(),brief(()=>onScreen(review()?.querySelector('[role="status"]'))),'exact group review visible while creating',
 ()=>refused()&&groupWrites.join()==='create,invite');
await tap('searchchoices.group-back',control('Back to people',review()),()=>onScreen(groupOption())&&!review(),'creation review closes to people',
 ()=>groupWrites.join()==='create,invite');
await tap('searchchoices.group-resume',groupOption(),()=>onScreen(review())&&refused(),'same group review and invitation refusal restored');
await tap('searchchoices.group-use',control('Use group without remaining invitations',review()),
 ()=>!review()&&(onScreen(active('section[aria-label="Opening '+groupTitle+'"]'))||onScreen(active('[data-part="conversation"][aria-label="'+groupTitle+'"]'))),
 'exact existing group opens',
 ()=>!!sheet('Bring someone in')&&reports.apiCalls.some(c=>c.ok&&c.path.startsWith('/api/dm?id='+groupID+'&'))&&groupWrites.join()==='create,invite');
const inviteSheet=sheet('Bring someone in');
await tap('searchchoices.group-close-invite',control('Close',inviteSheet),
 ()=>inviteSheet.hasAttribute('data-ending-style')||!inviteSheet.isConnected,'invitation prompt closes',
 ()=>!inviteSheet.isConnected&&onScreen(active('[data-part="conversation"][aria-label="'+groupTitle+'"]'))&&groupWrites.join()==='create,invite');
