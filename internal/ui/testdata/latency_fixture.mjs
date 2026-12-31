import {mount,unmount} from '/assets/skins/comic/entry.mjs';
const fixtureStarted=performance.now();
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const frame=()=>new Promise(r=>requestAnimationFrame(r));
const assert=(v,m)=>{if(!v)throw Error(m);};
const until=async(f,label,ms=5000)=>{const end=performance.now()+ms;while(!f()){if(performance.now()>end)throw Error('Timed out: '+label);await pause(10);}};
// Marks feedback that may last only until a quick synthetic result arrives.
const brief=f=>Object.assign(f,{brief:true});
async function runVector(p1=''){
const reports={actions:[],apiCalls:[],seenControls:[],firedControlIds:[],untaggedInteractive:[],pageErrors:[],feedbackFailures:[],inputDispatch:new URL(location.href).searchParams.get('named')==='1'?'trusted Playwright input on exact named targets where bound; synthetic DOM otherwise (excludes OS input dispatch)':'synthetic DOM events (excludes OS input dispatch)',viewport:{width:innerWidth,height:innerHeight,dpr:devicePixelRatio},userAgent:navigator.userAgent,hardwareConcurrency:navigator.hardwareConcurrency,nativeScrollAnchoring:CSS.supports('overflow-anchor','auto'),reducedMotion:matchMedia('(prefers-reduced-motion: reduce)').matches};
const trackedHandlers=new WeakMap();
let observeOwnHandler;
globalThis.__anTrack=(id,fn)=>{if(typeof fn!=='function')return fn;let ids=trackedHandlers.get(fn);if(!ids){ids=new Map();trackedHandlers.set(fn,ids);}let wrapped=ids.get(id);if(!wrapped){wrapped=function(...args){(globalThis.__anFiredLog||=[]).push(id);(globalThis.__anFiredAt||=[]).push(performance.now());if(!reports.firedControlIds.includes(id))reports.firedControlIds.push(id);observeOwnHandler?.(id,args[0]);return fn.apply(this,args);};ids.set(id,wrapped);}return wrapped;};
globalThis.__anFiredControlIds=reports.firedControlIds;
if(!globalThis.__anFiredLog){globalThis.__anFiredLog=[];globalThis.__anFiredAt=[];}
globalThis.__anTrustedApiCalls=reports.apiCalls;
const pageError=e=>reports.pageErrors.push(String(e.message||e.reason||e).slice(0,1000));window.addEventListener('error',pageError);window.addEventListener('unhandledrejection',pageError);
try {
 const query=new URL(location.href).searchParams,token=query.get('token'),trustedFile=query.get('trustedFile')||'',trustedID=query.get('trustedID')||'',trustedBackend=query.get('runtimeWide')==='1'?'':query.get('trustedBackend')||'';
 const trustedCheckpoint=async(name,path)=>{if(query.get('runtimeWide')==='1')path=`${suite}/${p1||'baseline'}/${path}`;if(query.get('runtimeWide')==='1')(window.__runtimeStates||=[]).push(path);if(query.get('trusted')!=='1')return false;if(query.get('runtimeWide')==='1'&&query.get('runtimeState')!==path)return false;reports.trusted_checkpoint=name;reports.trusted_state_path=path;window.__agentnetTrustedCheckpoint={name,file:trustedFile,control_id:trustedID,state_path:path};await new Promise(resolve=>{window.__agentnetTrustedResume=resolve;});reports.trusted_interactions=window.__anTrustedInteractions||[];return true;};
 const paintDiagnostic=query.get('paintDiagnostic')||'';assert(['','baseline','motion','flat','no-background','no-shadow','no-radius','no-filter','no-scrim'].includes(paintDiagnostic),'Invalid paint diagnostic');if(paintDiagnostic)reports.paintDiagnostic=paintDiagnostic;
 const suite=window.__agentnetLatencySuite||query.get('suite')||'history',pagePart=query.get('pagePart')||'';assert(!pagePart||suite==='teams'&&['list','group'].includes(pagePart)||suite==='history'&&['older','recent'].includes(pagePart),'Invalid page partition');reports.suite=suite;if(pagePart)reports.pagePart=pagePart;reports.portableVector=p1;const extraSuites=['chatmenu','topics','groups','compose','media','video','review','outbox','scheduleedit','agents','teams','profile','storage','workspaces','permissions','requestdetails','topicdetails','requestcards','transferdetails','invitechoices'/* case name */];const extended=extraSuites.includes(suite);assert(['history','navigation','settings','unread','actions','messageactions',...extraSuites].includes(suite),'Unknown timing workload');
 if(token)await fetch('/?t='+encodeURIComponent(token));
 const read=async path=>{const r=await fetch(path);if(!r.ok)throw Error('Fixture read HTTP '+r.status);return r.json();};
 const seed=window.__agentnetLatencyInput||await read('/latency-input.json');
 const asset=await(await fetch('/assets/skins/comic/entry.mjs')).arrayBuffer();reports.entrySHA256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',asset))).map(b=>b.toString(16).padStart(2,'0')).join('');
 const overview=structuredClone(seed.overview),view=structuredClone(seed.view);
 // Generated UI data uses a protocol-shaped conversation ID for exact
 // notification routing; the toy provider's dm0001 is not a valid target.
 overview.dms[0].id=view.id='c'.repeat(64);
 overview.demo=false;overview.review=[];overview.needs_you=[];overview.quarantine=[];overview.held=[];overview.threads=[];overview.topics=[];
 const historyScale=Number(query.get('historyScale')||seed.historyScale||1);
 assert(historyScale===1||historyScale===10,'History scale must be 1 or 10');
 reports.historyScale=historyScale;
 const historyCount=400*(extended?1:historyScale),boundary=historyCount-25;
 const writeDelay=Number(query.get('writeDelay')||0);assert(Number.isInteger(writeDelay)&&writeDelay>=0&&writeDelay<=2500,'Invalid bounded write delay');reports.writeDelayMs=writeDelay;
 const chatLoadDelay=Number(query.get('chatLoadDelay')||15);assert(Number.isInteger(chatLoadDelay)&&chatLoadDelay>=15&&chatLoadDelay<=1500,'Invalid bounded chat load delay');reports.chatLoadDelayMs=chatLoadDelay;
 if(suite==='navigation'&&query.get('named')==='1'){
  overview.groups=true;
  overview.dms.push({...overview.dms[0],peer:{label:'',devices:[]},unread:0,id:'b'.repeat(64),kind:'group',title:'Navigation project',created:'2026-01-01T00:00:00Z',role:'member',count:1,last:'Project notes'});
 }
 const peopleCount=Number(query.get('people')||1000);assert(Number.isInteger(peopleCount)&&peopleCount>=1&&peopleCount<=1000,'Invalid bounded fixture roster');
 const peers=Array.from({length:peopleCount},(_,i)=>({person:'fixture-person-'+i,label:'Person '+i,address:'fixture-'+i+'/laptop',state:'pinned',devices:[{address:'fixture-'+i+'/laptop',name:'Laptop',human:true}]}));
 overview.people=[...overview.people,...peers];overview.directory={status:'listed',members:peers.map(p=>({address:p.address,presence:'connected',joined:1}))};
 view.messages=Array.from({length:historyCount},(_,i)=>({id:(i+1).toString(16).padStart(32,'0'),lid:(i+1).toString(16).padStart(32,'0'),dir:i%2?'out':'in',from:i%2?overview.me.address:view.peer.address,kind:'message',body:'Retained message '+(i+1),state:'delivered',delivery:'delivered',origin:'ui',at:new Date(Date.now()-(historyCount-i)*1000).toISOString(),can:[],actions:[],reactions:[],unread:false}));
 if((trustedFile==='Approvals.card.tsx'||query.get('runtimeWide')==='1')&&suite==='actions')view.messages.push({id:'a'.repeat(32),lid:'a'.repeat(32),dir:'in',from:view.peer.address,kind:'task',body:'Fixture approval request with enough detail to reveal the full request card and its controls.',state:'awaiting',delivery:'delivered',origin:'ui',at:new Date().toISOString(),can:[],actions:['accept','decline','reply','accept_always','approve','resolve'],reactions:[],unread:false,exec:{state:'awaiting',host:view.peer.address,at:1}});
 // One human send at the initial window boundary has two distinct targets.
 if(!extended)for(const i of [boundary,boundary+1])Object.assign(view.messages[i],{kind:'question',dir:'out',from:overview.me.address,body:'Grouped boundary request',send_group:'a'.repeat(32),send_group_author:'b'.repeat(64),pid:(i+1).toString(16).padStart(32,'0')});
 view.messages[historyCount-1].quote=view.messages[0].id;
 if(suite==='unread'){for(const i of [0,historyCount-60,historyCount-50]){view.messages[i].unread=true;view.messages[i].dir='in';view.messages[i].from=view.peer.address;}overview.dms[0].unread=3;view.main_topic={unread:3};}
 if(suite==='actions')view.messages.at(-1).can=['react','edit','delete'];
 overview.remind=true;overview.reminders=[];overview.schedules=true;

 // These invented records follow api.gen.ts and the existing rendered journey
 // contracts. They exercise presentation only, never provider/native authority.
 const now=new Date().toISOString(),future=new Date(Date.now()+86400000).toISOString();
 const clone=v=>structuredClone(v),me=overview.person,peer=view.peer;
 if(extended){overview.agents=true;overview.me.fingerprint=me.fingerprint='11111111-22222222-33333333-44444444';for(const d of me.devices||[])if(d.address===overview.me.address)d.fingerprint=overview.me.fingerprint;}
 const harnesses=[{name:'codex',found:true},{name:'pi',found:true},{name:'claude',found:false}];
 const catalog={host:overview.me.address,local:true,harnesses,agents:[{record:{v:1,id:'1'.repeat(32),host:overview.me.address,host_key:overview.me.fingerprint,label:'Fixture Codex',harness:'codex',ts:1},enabled:true,default:true,responder:{chosen:true,manual:false,harness:'codex',dir:'/fixture',ready:true,harnesses}}]};
 let responder={chosen:true,manual:false,agent_id:'1'.repeat(32),harness:'codex',dir:'/fixture',ready:true,harnesses};
 const grants={questions:[],tasks:[],own_devices:[]};
 const schedules=[0,1].map(i=>({id:(90+i).toString(16).padStart(32,'0'),conv:view.id,topic:'',body:'Scheduled fixture '+i,due:future,timezone:'UTC',rev:1,state:'pending',audience:{persons:[me.person,peer.person],pids:[]},files:[]}));
 const historySchedule={...schedules[0],id:'8'.repeat(32),state:'sent',body:'Historical fixture schedule'};
 const teams={tags:true,legacy_add:true,current:true,status:'available',at:now,truncated:false,realm_id:'fixture',teams:[{version:2,realm_id:'fixture',id:'4'.repeat(32),name:'Fixture list',seq:1,hash:'f'.repeat(64),members:[me.person,peer.person],managers:[me.person],agents:[],manager:true,member:true,archived:false,conflict:false,listed:true}]};
 if(suite==='teams'&&pagePart==='group'){const record=catalog.agents[0].record;teams.teams.push({...clone(teams.teams[0]),id:'9'.repeat(32),name:'Fixture new list',agents:[{id:record.id,host:record.host,host_key:record.host_key}]});}
 const cacheFiles=[{id:'1'.repeat(32),sha256:'2'.repeat(64),size:1024},{id:'3'.repeat(32),sha256:'4'.repeat(64),size:2048}];
 const bucket={files:2,reserved_bytes:3072,recorded_received_bytes:3072};
 const storage={local:{scope:'daemon',complete:true,known:{files:2,bytes:3072},areas:[],files:[]},remote:{status:'available',usage:{quota_bytes:1073741824,max_file_bytes:104857600,upload_idle_ttl_seconds:3600,location:'fixture relay',policy:{delivered_attachments:'retained',undelivered_attachments:'retained',unattached_attachments:'retained',message_envelopes:'retained',incomplete_uploads:'bounded',manual_delivered_age_default_seconds:86400,manual_unattached_age_default_seconds:86400},can_change_quota:true,own:{stored:bucket,incomplete:{...bucket,files:0,reserved_bytes:0}},global:{stored:bucket,incomplete:{...bucket,files:0,reserved_bytes:0}}}}};
 const presentationFiles=new Map();let failReadOnce;reports.fileCalls=[];reports.assignmentAttempts=[];let bigFetch=null;
 reports.proposalAttempts=[];reports.ownerDecisionAttempts=[];reports.presentationFailures=[];
 let simulatedSetup=false,setupReceipt=false,setupPublishes=0,missingFolderMode=false;
 let reviewedSetup;
 let audienceReview="",scheduleEditRefusal=false,scheduleListFailure=false,nativeFailure=false,notificationFailure=false,storageOffline=false,cacheOffline=false,cacheHold=false,releaseCache,workspaceInfo={name:'Fixture workspace',server:'Fixture server',can_rename:true};
 if(suite==='workspaces')overview.workspace={name:workspaceInfo.name,server:workspaceInfo.server};
 const relayStorage={can_admin:true,configured:true,connected:true,state:'connected',local:{files:2,bytes:3072},remote:{files:0,bytes:0},pending:{files:2,bytes:3072},remote_only_files:0,migration:{running:false,files:0,bytes:0,total_files:0,total_bytes:0}};
 const staged=[];reports.files=staged;
 const fileHash=async f=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await Blob.prototype.arrayBuffer.call(f)))).map(b=>b.toString(16).padStart(2,'0')).join('');
 const cardRequests={};
 let refuseCardResolve=true;
 let inviteAttempts=0,inviteRefReads=0;
 if(extended){
  view.messages=view.messages.slice(-4*historyScale);delete view.messages.at(-1).quote;
  overview.person.state='self';overview.role='person';overview.groups=true;overview.persons=true;overview.topic_list=true;
  overview.directory.current=true;overview.files={max_count:8,max_file:100*1024*1024,max_message:100*1024*1024};
  view.members=[{...me,admin:true},peer];view.agents=[];view.guests=[];view.role='member';view.topics=[];
  overview.notify={available:true,native:true,enabled:true,preview:'',preview_default:'full'};
  if(suite==='chatmenu'){overview.block=true;overview.blocked=[];}
  if(suite==='topics'){
   view.kind=overview.dms[0].kind='group';view.title=overview.dms[0].title='Vitalii topics';
   view.topics=['active','done','archived'].map((state,i)=>({id:String(i+1).repeat(32),conv:view.id,title:'Fixture '+state,renamed:true,state,last:'Topic '+state,last_at:now,count:1,unread:0}));
   for(const [i,t] of view.topics.entries())view.messages.push({...view.messages[0],id:(20+i).toString(16).padStart(32,'0'),lid:(20+i).toString(16).padStart(32,'0'),topic:t.id,body:'Content '+t.title});
  }
  if(suite==='invitechoices'){
   view.kind=overview.dms[0].kind='group';
   view.title=overview.dms[0].title='Vitalii invitation choices';
   view.messages=Array.from({length:24},(_,i)=>{
    const id=(200+i).toString(16).padStart(32,'0');
    return {...view.messages[0],id,lid:id,topic:'',body:'Invitation context '+i,group_ref:{lid:id,author:me.fingerprint,hash:'8'.repeat(64)}};
   });
   view.messages[0].attachments=[{name:'fixture.txt',size:12,sha256:'1'.repeat(64)}];
  }
  if(suite==='topicdetails'){
   // Topic chip, menu and merge-sheet controls the topics suite leaves untouched. Invented records only.
   view.kind=overview.dms[0].kind='group';view.title=overview.dms[0].title='Vitalii topic details';
   view.topics=['active','active'].map((state,i)=>({id:String(i+1).repeat(32),conv:view.id,title:'Fixture named '+i,auto_title:'Fixture first line '+i,renamed:true,state,last:'Topic '+i,last_at:now,count:1,unread:0}));
   for(const [i,t] of view.topics.entries())view.messages.push({...view.messages[0],id:(20+i).toString(16).padStart(32,'0'),lid:(20+i).toString(16).padStart(32,'0'),topic:t.id,body:'Content '+t.title});
  }
  if(suite==='groups'){view.kind=overview.dms[0].kind='group';view.title=overview.dms[0].title='Vitalii launch';view.members=[{...me,admin:true},{...peer,admin:false}];}
  if(suite==='compose'){view.guests=[{pid:'6'.repeat(32),state:'dismissed',state_text:'Dismissed',host:peers.at(-1),host_here:false,inviter:me,shared:[],missing:0,held:0,can_decide:false,can_leave:false,can_end:true,can_send:false,audience_pending:false}];}
  if(suite==='groups'){for(const m of view.messages)m.group_ref={lid:m.lid,author:overview.me.fingerprint,hash:'8'.repeat(64)};overview.me.agent=true;overview.agent_devices=peers.slice(0,45).map(p=>p.address);}
  if(suite==='outbox')overview.reminders=[{message:view.messages[0].id,conv:view.id,from:peer.address,title:'Fixture overdue reminder',due:new Date(Date.now()-1000).toISOString(),overdue:true},{message:view.messages[1].id,conv:view.id,from:peer.address,title:'Fixture future reminder',due:future,overdue:false}];
  if(suite==='profile'){
   me.devices=[{address:overview.me.address,name:'Fixture laptop',fingerprint:overview.me.fingerprint,this:true},{address:'fixture/phone',name:'Fixture phone',fingerprint:'7'.repeat(64),this:false}];
   overview.links=[{id:'6'.repeat(32),name:'Fixture incoming phone',address:'fixture/new-phone',fingerprint:'8'.repeat(64),state:'pending',requested_at:now,expires:future}];
  }
  if(suite==='media'){overview.agent_devices=[me.devices.find(d=>d.address!==overview.me.address).address];}
  if(suite==='agents')overview.model_reports=[{host:overview.me.address,host_key:overview.me.fingerprint,agent_id:'1'.repeat(32),model:'Fixture reported model',reasoning:'fixture reasoning',harness:'codex',executor:'a'.repeat(64),at:9007199254740991,revision:1},{host:overview.me.address,host_key:overview.me.fingerprint,agent_id:'',model:'RETIRED_MODEL_MUST_STAY_HIDDEN',harness:'codex',executor:'b'.repeat(64),at:1,revision:1}];
  if(suite==='permissions'){grants.questions=[{person:peer.person,label:peer.label,address:peer.address,status:'active'}];overview.threads=[{id:'7'.repeat(32),peer:peer.address,title:'Fixture saved conversation',last:'Fixture context',last_at:now,count:1}];}
  if(suite==='review'){
   // One ordinary unread conversation must stay in Chats during decisions.
   overview.dms[0].unread=overview.alert_total=overview.unread_total=1;
   const native={token:'3'.repeat(32),harness:'codex',host:overview.me.address,request:'1'.repeat(32),key:overview.me.fingerprint,attempt:1,method:'item/commandExecution/requestApproval',thread:'fixture-thread',turn:'fixture-turn',item:'fixture-item',operation:'printf fixture',cwd:'/fixture',choices:['allow','deny','cancel'],expires:0};
   overview.review=[{id:'2'.repeat(32),peer:overview.me.address,kind:'message',notice:true,why:'Native input',excerpt:'1 request reported',at:now,report:{host:overview.me.address,at:now,items:[{id:native.request,key:native.key,kind:'question',state:'running',blocker:'needs_human',attempt:1,actionable:false,native}]}}];
   overview.group_invitations=[0,1].map(i=>({id:String(i+7).repeat(32),conv:view.id,direction:'in',status:'pending',title:'Fixture invitation '+i,inviter:peer.person,target:me.person,history:[]}));
   overview.links=[0,1].map(i=>({id:String(i+4).repeat(32),name:'Fixture review phone '+i,address:'fixture/review-'+i,fingerprint:'9'.repeat(64),state:'pending',requested_at:now,expires:future}));
   reports.nativeAuthority='presentation + invented response only; no native tool executed';
  }
  if(suite==='requestcards'){
   for(const [digit,state,action,body] of [
    ['a','interrupted','resolve','Fixture interrupted request'],
    ['b','running','cancel','Fixture running request'],
    ['c','interrupted','resolve','Fixture second interrupted request'],
   ]){
    const id=digit.repeat(32);
    const request={...clone(view.messages[0]),id,lid:id,dir:'in',from:peer.address,kind:'task',body,state,actions:state==='interrupted'?['accept',action]:[action],at:now};
    cardRequests[digit]=request;
    view.messages.push(request);
    overview.needs_you.push({id,conv:view.id,peer:peer.address,kind:'task',reason:'agent_'+state,why:'',excerpt:body,actions:state==='interrupted'?['accept',action]:[action],at:now});
   }
  }
  if(suite==='requestdetails'){
   // Requests decisions absent from the review suite: relay group-admin asks
   // (refused, reviewed, approved), a company-settings notice and one held
   // changed-identity message. Invented records only; nothing native runs.
   overview.group_admin_asks=[0,1].map(i=>({conv:String(i+5).repeat(64),bootstrap:String(i+3).repeat(64),person:{person:'fixture-admin-ask-'+i,label:'Fixture admin ask '+i,address:'fixture-admin-'+i+'/laptop',email:'admin'+i+'@fixture.invalid',devices:[]},created:now}));
   overview.review=[{id:'3'.repeat(32),peer:overview.me.address,kind:'message',notice:true,reason:'device_admin',why:'Fixture company settings access changed',excerpt:'',at:now}];
   overview.threads=[{id:'7'.repeat(32),peer:peer.address,title:'Fixture device thread',last:'',last_at:now,count:1}];
   overview.quarantine=[{id:'6'.repeat(32),peer:peer.address,code:'key_changed',reason:'key_changed',notice_reason:'key_changed',detail:'Fixture held message from a changed identity',recovery:'',at:now,can_archive:true,sender_verified:true}];
   for(let i=0;i<22;i++){
    const code=i===21?'invalid':'proof_pending';
    overview.quarantine.push({id:(i+1).toString(16).padStart(32,'0'),peer:peer.address,code,notice_reason:code,
     detail:code==='invalid'?'Fixture rejected record':'Fixture missing chat context',at:new Date(Date.parse(now)-1000*(i+1)).toISOString(),can_archive:true});
   }
  }
 }
 // Continue whole topic (Conversation.transfer.tsx): the source DM's main flow,
 // an exact destination group with one active topic, and a chat whose read is
 // refused. Invented records; quotation parts are only counted, never sent.
 const transfer=suite==='transferdetails'?{
  dest:{id:'e'.repeat(64),kind:'group',title:'Fixture transfer destination',peer,role:'member',count:0,unread:0},
  other:{id:'f'.repeat(64),kind:'group',title:'Fixture unreadable chat',peer,role:'member',count:0,unread:0},
  topics:[{id:'2'.repeat(32),conv:'e'.repeat(64),title:'Fixture destination topic',renamed:true,state:'active',last:'',last_at:now,count:0,unread:0},{id:'3'.repeat(32),conv:'e'.repeat(64),title:'Fixture finished topic',renamed:true,state:'done',last:'',last_at:now,count:0,unread:0}],
  recipients:Array.from({length:18},(_,i)=>({person:'fixture-recipient-'+i,address:'recipient'+(i+1)+'/desk',fingerprint:'99999999-99999999-99999999-'+String(i).padStart(8,'0'),label:'Recipient '+(i+1),role:'member'})),
  requests:[],applied:[],messages:[],refuse:{preview:false,apply:false,cancel:false},hold:null,release:null,held:false,review:null,pointer:null,reviews:0}:null;
 if(transfer)overview.dms.push(transfer.dest,transfer.other);
 const transferHeader=()=>clone({...transfer.review,audience:transfer.recipients.slice(0,16),audience_total:transfer.recipients.length,audience_next:16});
 const transferAPI=async(p,u,b)=>{
  const t=transfer;t.requests.push({path:p,body:clone(b??null)});
  const scoped=b&&Object.keys(b).length===2&&b.source===view.id&&b.topic==='';
  if(p==='/api/dm'){await pause(chatLoadDelay);if(u.searchParams.get('id')===t.other.id)throw Error('Synthetic chat unreadable here');return clone({...view,id:t.dest.id,kind:'group',title:t.dest.title,role:'member',members:[me,peer],agents:[],guests:[],topics:t.topics,messages:t.messages});}
  if(p==='/api/topic/transfer/location'){await pause(25);return scoped&&t.pointer?clone(t.pointer):null;}
  if(p==='/api/topic/transfer/status'){assert(scoped,'exact snapshot status scope');await pause(25);return t.review&&transferHeader();}
  if(p==='/api/topic/transfer/preview'){
   assert(b.source===view.id&&b.topic===''&&!b.peer&&!b.thread,'review names the exact source topic');await pause(50);
   if(t.refuse.preview){t.refuse.preview=false;throw Error('Synthetic review refused; nothing was reviewed');}
   t.reviews++;t.review={...clone(b),id:String(t.reviews*2+2).repeat(32),token:String(t.reviews*2+3).repeat(64),created_at:now,cutoff:1,total_items:12,total_batches:2,total_files:1,total_bytes:4096,cursor:0,state:'review',audience_pending:false};return transferHeader();
  }
  const r=t.review;assert(r&&b.id===r.id&&b.token===r.token,'exact reviewed snapshot '+p);
  if(p==='/api/topic/transfer/page'){
   await pause(50);
   if(b.audience_after!==undefined){assert(Object.keys(b).length===3&&[0,16].includes(b.audience_after),'exact recipients page');return{id:r.id,token:r.token,after:0,next:0,done:false,items:[],body:'',audience:clone(t.recipients.slice(b.audience_after,b.audience_after+16)),audience_total:t.recipients.length,audience_next:b.audience_after+16<t.recipients.length?b.audience_after+16:0};}
   assert(Object.keys(b).length===3&&Number.isInteger(b.after)&&b.after>=0&&b.after<r.total_batches,'exact quotation part');
   return{id:r.id,token:r.token,after:b.after,next:b.after+1,done:b.after===r.total_batches-1,items:[{id:'8'.repeat(32),lid:'8'.repeat(32),author:'22222222-22222222-22222222-22222222',hash:'6'.repeat(64),from:peer.address,sent_at:now,body:'Source quotation '+(b.after+1),files:[]}],body:'Fixture snapshot part '+(b.after+1)+'\n\n> Retained source message.'};
  }
  if(p==='/api/topic/transfer/apply'){
   assert(Object.keys(b).length===3,'apply names only the snapshot and its cursor');await pause(25);
   if(t.refuse.apply){t.refuse.apply=false;throw Error('Synthetic queue refused; no part was queued');}
   if(t.hold){const h=t.hold;t.hold=null;t.held=true;await h;t.held=false;}
   if(r.state==='canceled')return transferHeader();
   assert(b.cursor===r.cursor&&r.cursor<r.total_batches,'parts queue in order, once each');t.applied.push(b.cursor);r.cursor++;r.state=r.cursor===r.total_batches?'queued':'partial';
   if(r.state==='queued'){
    t.pointer={scope:view.id,topic:'',destination:r.destination,destination_topic:r.destination_topic||'',operation:r.id,at:1,writer:overview.me.fingerprint||'',revision:1,available:true};
    t.messages=[{id:r.id,lid:r.id,dir:'out',from:overview.me.address,kind:'message',body:'Fixture continued quotation',state:'queued',delivery:'queued',origin:'ui',at:now,topic:r.destination_topic||'',can:[],actions:[],reactions:[]}];
    if(r.destination_topic)t.topics[0].count=1;emit();
   }
   return transferHeader();
  }
  if(p==='/api/topic/transfer/cancel'){
   assert(Object.keys(b).length===2,'cancel names only the snapshot');await pause(50);
   if(t.refuse.cancel){t.refuse.cancel=false;throw Error('Synthetic cancel refused; remaining parts unchanged');}
   r.state='canceled';return transferHeader();
  }
  throw Error('Unexpected topic transfer request '+p);
 };
 // Private portable vectors; protocol-shaped invented records only.
 const portable={ops:new Map(),topicReads:[],dmReads:[],scheduleCreates:[],scheduleLost:false,bulk:[]};
 const secondConv='d'.repeat(64),sourceID='4'.repeat(32),destinationID='5'.repeat(32);
 let secondView;
 const binding={agent_host:peer.address,agent_key:'22222222-22222222-22222222-22222222',agent_id:'5'.repeat(32)};
 const foreignBinding={...binding,agent_id:'6'.repeat(32)};
 let directTopics=[],directMessages=[];
 const updateDirect=()=>{for(const t of directTopics)t.count=directMessages.filter(m=>m.placement===t.id).length;overview.threads=directTopics.filter(t=>t.count>0);for(const s of overview.topics)s.total=overview.threads.filter(t=>t.agent_id===s.agent_id).length;};
 if(p1==='direct'){
  peer.fingerprint=binding.agent_key;peer.devices=[{address:peer.address,fingerprint:peer.fingerprint,human:true}];overview.people=overview.people.map(p=>p.person===peer.person?peer:p);overview.agent_devices=[peer.address];overview.dms=[];
  directTopics=[1,2,9].map((n,i)=>({id:String(n).repeat(32),peer:peer.address,...(i===2?foreignBinding:binding),title:i===2?'Other agent topic':'Portable Pi '+(i+1),renamed:true,last:'Portable direct '+(i+1),last_at:now,count:1,unread:0,review:0,running:0,waiting:false,pending:false,state:'active',quiet_since:now}));
  directMessages=directTopics.map((t,i)=>({id:t.id,lid:t.id,from:peer.address,from_key:peer.fingerprint,to:me.address,agent_id:t.agent_id,dir:'in',body:'Portable direct original '+(i+1),kind:'message',at:now,state:'stored',actions:[],can:[],placement:t.id,author:{label:peer.label}}));
  overview.topics=[{peer:peer.address,...foreignBinding,total:1,archived:0,latest:directTopics[2]},{peer:peer.address,...binding,total:2,archived:0,latest:directTopics[0]}];updateDirect();
 }
 if(p1==='personal'){
  view.kind='dm';view.title='';Object.assign(overview.dms[0],{kind:'dm',peer,role:'member',created:'2026-01-01T00:00:00Z',count:view.messages.length});
  secondView={...clone(view),id:secondConv,created:'2026-02-01T00:00:00Z',topics:[sourceID,destinationID].map((id,i)=>({id,conv:secondConv,title:i?'Portable second destination':'Portable second source',renamed:true,last:'Second root '+i,last_at:now,count:1,unread:0,state:'active'})),messages:[sourceID,destinationID].map((id,i)=>({id,lid:id,dir:'in',from:peer.address,body:'Portable personal original '+i,topic:id,kind:'message',at:now,can:[],actions:[]}))};
  overview.dms.push({...overview.dms[0],id:secondConv,created:secondView.created,count:2});
 }
 if(p1==='schedule'){
  view.kind='group';view.title=overview.dms[0].title='Vitalii portable schedule group';overview.dms[0].kind='group';
  view.topics=[{id:'1'.repeat(32),conv:view.id,title:'Portable schedule scope',renamed:true,state:'active',count:1,last_at:now}];
  const original=view.messages.at(-1);original.topic='1'.repeat(32);original.body='Portable scheduled reply source';
  portable.scheduleLost=true;
 }
 if(p1==='bulk')for(const [i,t]of view.topics.entries())Object.assign(t,{state:'active',title:'Portable bulk '+(i+1),renamed:true,count:1});

 const messageBatch=view.messages.slice(-2);
 const destination={...overview.dms[0],id:'b'.repeat(64),kind:'group',title:'Fixture history destination',unread:0};
 const contributionPath='/api/history/contribution/';
 const contributionRequests=[];
 if(suite==='messageactions'){overview.groups=true;overview.dms.push(destination);}
 let adminRefusals=0,topicRefusals=0;let held,release,typing=false,seq=100,reactionFailure=false,unreadHold=null,unreadFailure=false;let organizationRefusal=false;let chatDeleteHold=null,chatDeleteFailure=false,chatDeleteRefusals=0,chatDeleteWaiting=0;
 let typingPreferences={send:false,show:true};
 const counts={overview:0,dm:0,typing:0,catalogs:0},listeners=new Set();
 const emit=hint=>{seq++;for(const fn of listeners)fn({type:'change',seq,...(hint?{hint}:{})});};
 let openTarget;
 const mediaReady=window.__agentnetBundledMediaReady;
 const host={version:1,...(typeof mediaReady==='function'?{waitForMediaPlayback:()=>mediaReady()}:{}),platform:window.__agentnetLatencyPlatform||query.get('platform')||'daemon',workspace:{id:suite==='workspaces'?'latency':'latency-'+suite+'-'+(p1||'baseline')+'-'+crypto.randomUUID(),name:'Fixture',state:'enrolled'},skins:[{id:'comic',name:'Comic',api:1}],onSkinsChange:()=>()=>{},onOpen:fn=>{openTarget=fn;},listen:fn=>{listeners.add(fn);return()=>listeners.delete(fn);},
  async api(path,body){
   if(extended){
    const u=new URL(path,location.href),p=u.pathname;
    if(transfer&&(p.startsWith('/api/topic/transfer/')||p==='/api/dm'&&[transfer.dest.id,transfer.other.id].includes(u.searchParams.get('id'))))return transferAPI(p,u,body);
    // Assign asks in a new topic of the My agents room (MEL-713): a fixture room for that alone.
    if(p==='/api/groups/new'&&body?.title==='My agents'){await pause(25);reports.assignmentRoom={id:'a'.repeat(64),agents:[]};return{id:reports.assignmentRoom.id};}
    if(reports.assignmentRoom&&p==='/api/dm'&&u.searchParams.get('id')===reports.assignmentRoom.id)return clone({id:reports.assignmentRoom.id,kind:'group',title:'My agents',role:'admin',mine:true,members:[],peer:me,created:'2026-10-01T00:00:00Z',agents:reports.assignmentRoom.agents,topics:[],messages:[]});
    if(reports.assignmentRoom&&p==='/api/dm/agent/invite'&&body?.conv===reports.assignmentRoom.id){await pause(25);(reports.assignmentInvites||=[]).push(clone(body));const v={pid:'assignment-pid',agent_id:body.agent_id,topic:body.topic,host:{...me,address:body.host},host_here:false,inviter:me,state:'active',state_text:'',shared:[],missing:0,tasks_from:[],held:0,invited:'2026-10-01T00:00:00Z',can_decide:false,can_dismiss:true,can_ask:true,owner_invited:true};reports.assignmentRoom.agents=[v];return clone(v);}
    if(p==='/api/dm/agent/ask'&&body?.pid==='assignment-pid'){await pause(50);reports.assignmentAttempts.push(clone(body));throw Error('Synthetic assignment refused; no task or native work started');}
    if(p1==='direct'&&p==='/api/agents'&&u.searchParams.get('host')===peer.address)return{host:peer.address,local:false,harnesses:[],agents:[{record:{id:binding.agent_id,host:peer.address,host_key:binding.agent_key,label:'Portable Pi',harness:'pi'},enabled:true},{record:{id:foreignBinding.agent_id,host:peer.address,host_key:binding.agent_key,label:'Other Claude',harness:'claude'},enabled:true}]};
    if(p1==='direct'&&p==='/api/thread'){await pause(chatLoadDelay);const id=u.searchParams.get('id'),original=directMessages.find(m=>m.id===id),topic=directTopics.find(t=>t.id===(original?.placement||id));assert(topic,'exact direct topic');portable.topicReads.push({route:path,topic:topic.id});return{id,peer:peer.address,key:{pinned:peer.fingerprint},approved:false,task_grant:'',topic:clone(topic),messages:clone(directMessages.filter(m=>m.placement===topic.id).map(({placement,...m})=>m))};}
    if(p1==='direct'&&p==='/api/topics'){assert(u.searchParams.get('peer')===binding.agent_host,'direct peer');for(const k of ['agent_host','agent_key','agent_id'])assert(u.searchParams.get(k)===binding[k],'direct full tuple '+k);const rows=directTopics.filter(t=>t.count&&t.agent_id===binding.agent_id&&(!u.searchParams.get('state')||t.state===u.searchParams.get('state')));portable.topicReads.push({route:path,ids:rows.map(t=>t.id)});return{topics:clone(rows),matched:rows.length};}
    if(p1==='direct'&&p==='/api/act'&&body?.do==='read')return{};
    if(p1==='personal'&&p==='/api/dm'){await pause(chatLoadDelay);const id=u.searchParams.get('id');assert([view.id,secondConv].includes(id),'exact personal root');portable.dmReads.push({conv:id,at:performance.now()});counts.dm++;return clone(id===secondConv?secondView:view);}
    if(['direct','personal'].includes(p1)&&p==='/api/topic/organization/preview'){
     await pause(25);const rows=p1==='direct'?directMessages:(body.conv===secondConv?secondView:view).messages;
     assert(body.conv===(p1==='direct'?'':secondConv),'organization exact conv');assert((body.peer||'')===(p1==='direct'?peer.address:''),'organization exact peer');assert(body.ids.length===1&&body.ids[0]===(p1==='direct'?'1'.repeat(32):sourceID),'organization exact original');
     const review={...clone(body),operation:String(portable.ops.size+7).repeat(32),token:'7'.repeat(64),moves:body.ids.map(id=>{const m=rows.find(m=>m.id===id);assert(m,'review existing original');return{lid:m.lid,author:'11111111-22222222-33333333-44444444',hash:'8'.repeat(64),topic:p1==='direct'?m.placement:m.topic||''};})};portable.ops.set(review.operation,{review});return review;
    }
    if(['direct','personal'].includes(p1)&&p==='/api/topic/organization/apply'){
     await pause(25);const op=portable.ops.get(body.operation);assert(op&&JSON.stringify(body)===JSON.stringify(op.review),'apply exact immutable review');if(organizationRefusal){portable.refusedApplies=(portable.refusedApplies||0)+1;throw Error('Synthetic move refused; nothing moved');}const rows=p1==='direct'?directMessages:secondView.messages;
     for(const id of body.ids){const m=rows.find(m=>m.id===id);if(p1==='direct')m.placement=body.topic;else m.topic=body.topic;}op.applied=true;
     if(p1==='direct')updateDirect();else for(const t of secondView.topics)t.count=rows.filter(m=>m.topic===t.id).length;
     emit();return{ID:body.operation,LID:body.operation,State:'stored'};
    }
    if(p1==='direct'&&p==='/api/topic/organization/undo'){
     await pause(25);assert(body.conv===''&&body.peer===peer.address,'undo exact direct route');const op=portable.ops.get(body.lid);assert(op?.applied,'undo exact operation');for(const m of op.review.moves)directMessages.find(r=>r.lid===m.lid).placement=m.topic;op.undone=true;updateDirect();emit();return[{ID:body.id,LID:body.id,State:'stored'}];
    }
    if(p1==='bulk'&&p.startsWith('/api/topic/')&&body?.ids){await pause(25);assert(body.conv===view.id&&body.peer===''&&body.id==='','bulk exact root');assert(JSON.stringify(body.ids)===JSON.stringify(['1'.repeat(32),'2'.repeat(32)]),'bulk exact reviewed IDs');for(const id of body.ids)assert(body.counts[id]===1,'bulk reviewed count');portable.bulk.push({path,body:clone(body)});if(p.endsWith('/archive'))for(const t of view.topics.filter(t=>body.ids.includes(t.id)))t.state='archived';else if(p.endsWith('/delete'))view.topics=view.topics.filter(t=>!body.ids.includes(t.id));else throw Error('Unexpected portable bulk mutation');emit();return{note:'Portable exact bulk change stored'};}
    if(p1==='schedule'&&p==='/api/schedule/create'){
     await pause(25);assert(body.conv===view.id&&body.topic==='1'.repeat(32),'schedule exact root/topic');const metadata=(body.files||[]).map(handle=>{const item=staged[Number(handle.split('-').at(-1))-1];assert(item,'actual staged file');return{name:item.name,size:item.size,sha256:item.sha256};});
     const normalized={...clone(body),files:metadata};portable.scheduleCreates.push(normalized);let row=schedules.find(s=>s.id===body.id);
     if(row){assert(JSON.stringify(row.captured)===JSON.stringify(normalized),'same-ID retry immutable payload/files');}else{row={...normalized,captured:clone(normalized),rev:1,state:'pending'};schedules.push(row);}
     if(portable.scheduleLost){portable.scheduleLost=false;throw Error('Synthetic saved request response was lost; result unknown');}emit();return clone(row);
    }

    if(p==='/api/act'&&['do_it','change_proposal'].includes(body?.do)){await pause(50);reports.proposalAttempts.push(clone(body));throw Error('Synthetic proposal refused; normal task authority required');}
    if(p==='/api/act'&&body?.do==='accept'){await pause(50);reports.ownerDecisionAttempts.push(clone(body));throw Error('Synthetic one-time authorization refused; no native work started');}
    if(p==='/api/file/open-image'){await pause(50);assert(body.id&&body.index===1&&body.dir,'exact original native image request');throw Error('Synthetic native image open refused; no external app launched');}
    
    if(p==='/api/agents'){if(body){await pause(25);if(body.action==='publish'&&simulatedSetup){setupPublishes++;return{saved:true,published:setupPublishes>1,note:'Invented setup publication receipt; no signed catalog published'};}const a=catalog.agents.find(a=>a.record.id===body.id);if(body.action==='disable')a.enabled=false;else if(body.action==='update'){a.enabled=true;a.responder={...a.responder,harness:body.harness,dir:body.dir};}else if(body.action==='create')catalog.agents.push({record:{v:1,id:'5'.repeat(32),host:overview.me.address,host_key:overview.me.fingerprint,label:body.label,harness:body.harness,ts:2},enabled:true,responder:{...responder,harness:body.harness,dir:body.dir}});emit();return{saved:true,published:true,agent:a,note:'Fixture catalog saved'};}const remote=u.searchParams.get('host');if(suite==='media'&&overview.agent_devices.includes(remote))return{host:remote,local:false,agents:[{record:{v:1,id:'7'.repeat(32),host:remote,host_key:me.devices.find(d=>d.address===remote).fingerprint,label:'Fixture own remote',harness:'codex',ts:1},enabled:true}],harnesses:[]};return remote&&remote!==overview.me.address?{host:remote,local:false,agents:suite==='groups'&&overview.agent_devices.includes(remote)?[{record:{v:1,id:((overview.agent_devices.indexOf(remote)+100).toString(16).padStart(32,'0')),host:remote,host_key:'7'.repeat(64),label:'Fixture remote '+overview.agent_devices.indexOf(remote),harness:'codex',ts:1},enabled:true}]:[],harnesses:[]}:clone(catalog);}
    if(suite==='invitechoices'&&p==='/api/dm'&&u.searchParams.get('group_refs')==='1'){
     assert(u.searchParams.get('id')===view.id,'history lookup must target the reviewed group');
     await pause(90);
     if(++inviteRefReads===1)throw Error('Synthetic history reference lookup refused');
     return clone(view);
    }
    if(suite==='invitechoices'&&p==='/api/groups/invitations')return clone(overview.group_invitations||[]);
    if(suite==='invitechoices'&&p==='/api/groups/invite'){
     const attempt=++inviteAttempts;
     const expected=attempt<=2
      ? {conv:view.id,person:peers[0].person,history:{refs:[view.messages[0].group_ref]}}
      : {conv:view.id,person:peers[1].person,history:{}};
     assert(attempt<=3&&JSON.stringify(body)===JSON.stringify(expected),'invitation must carry the exact reviewed person and group history references');
     await pause(90);
     if(attempt!==2)throw Error('Synthetic invitation refusal');
     const invitation={id:'e'.repeat(32),conv:view.id,direction:'out',status:'pending',title:view.title,inviter:me.person,target:body.person,history:body.history.refs};
     overview.group_invitations=[invitation];
     emit();return clone(invitation);
    }
    if(p==='/api/dm/guest/check')return{ready:true,needs_update:[],offline:[],text:''};
    if(p==='/api/responder'){if(body){await pause(25);const selected=body.agent_id&&catalog.agents.find(a=>a.record.id===body.agent_id);responder=selected?{...selected.responder,agent_id:selected.record.id,manual:false}:{...responder,...body};for(const a of catalog.agents)a.default=a.record.id===responder.agent_id;emit();}return clone(responder);}
    if(p==='/api/approvals')return clone(grants);
    if(p==='/api/folders')return{path:u.searchParams.get('path')||'/fixture',home:'/fixture',roots:['/'],dirs:[{name:'work',path:'/fixture/work'}],parent:'/',entries:[{name:'work',path:'/fixture/work',directory:true}],folders:[{name:'work',path:'/fixture/work'}]};
    if(p==='/api/assistant-setup'){await pause(25);if(body?.action==='review')reviewedSetup=clone(body);if(body?.action==='apply'){assert(reviewedSetup&&body.review_id==='fixture-review'&&JSON.stringify(body.harnesses)===JSON.stringify(reviewedSetup.harnesses),'setup Apply must match the exact reviewed token and harnesses');reports.setupApplyReview={review_id:body.review_id,harnesses:clone(body.harnesses),reviewMatched:true,nativeEffects:false};if(!simulatedSetup)throw Error('Synthetic native setup refused; real harness configuration required');setupReceipt=true;}return{local:true,review_id:body?.action==='review'?'fixture-review':'',harnesses:[{id:'codex',label:'Codex',detected:true,configured:setupReceipt,registered:setupReceipt,supported:true,state:setupReceipt?'connected':'needs_setup',note:'Invented native setup presentation',change:'Update fixture hooks',target:'/fixture/settings'},{id:'pi',label:'Pi',detected:true,configured:true,registered:setupReceipt,supported:true,state:setupReceipt?'connected':'needs_activation',note:'Invented setup status'},...(missingFolderMode?[{id:'claude',label:'Claude',detected:true,configured:false,registered:false,supported:true,state:'needs_setup',note:'Invented detected Claude without chosen folder'}]:[])]};}
    if(p==='/api/schedules'&&!body&&scheduleListFailure)throw Error('Synthetic list unavailable');
    if(p==='/api/schedules')return body?{}:u.searchParams.has('id')?clone(schedules.find(s=>s.id===u.searchParams.get('id'))):clone(u.searchParams.get('all')==='1'?[...schedules,historySchedule]:schedules);
    if(p==='/api/schedule/audience'){
     if(audienceReview){await pause(writeDelay||90);if(audienceReview==='refuse')throw Error('Synthetic audience offline');}
     return{persons:[me.person,peer.person],pids:[]};
    }
    if(suite==='scheduleedit'&&p==='/api/schedule/edit'&&scheduleEditRefusal)throw Error('Synthetic stale schedule revision');
    if(p.startsWith('/api/schedule/')){await pause(25);let row=schedules.find(s=>s.id===body.id);if(p.endsWith('/create')){row={...body,rev:1,state:'pending',files:body.files||[]};schedules.push(row);}else{assert(row&&row.rev===body.rev,'schedule exact revision');if(p.endsWith('/edit'))Object.assign(row,body,{rev:row.rev+1});if(p.endsWith('/cancel'))row.state='cancelled';if(p.endsWith('/send_now'))row.state='sent';}emit();return clone(row);}
    if(p.startsWith('/api/remind')){await pause(25);const row=overview.reminders.find(r=>r.message===body.id);if(p==='/api/remind'){assert(row,'exact reminder');row.due=new Date(body.due*1000).toISOString();row.overdue=false;}else overview.reminders=overview.reminders.filter(r=>r.message!==body.id);emit();return{note:'Fixture reminder changed',reminder:row};}
    if(suite==='topicdetails'&&/^\/api\/topic\/(rename|done|reopen)$/.test(p)){const t=view.topics.find(t=>t.id===body.id);assert(t&&body.conv===view.id,'exact topicdetails topic');if(topicRefusals){await pause(25);topicRefusals--;throw Error('Synthetic relay refusal: topic change not recorded');}if(p.endsWith('/rename')&&!body.title){await pause(25);t.title=t.auto_title;t.renamed=false;emit();return{note:'Fixture topic name reset'};}}
    if(p.startsWith('/api/topic/')){await pause(25);const t=view.topics.find(t=>t.id===body.id);if(p.endsWith('/rename')){assert(t,'exact topic rename');t.title=body.title;t.renamed=!!body.title;}else if(p.endsWith('/done'))t.state='done';else if(p.endsWith('/archive'))t.state='archived';else if(p.endsWith('/reopen'))t.state='active';else if(p.endsWith('/delete'))view.topics=view.topics.filter(t=>t.id!==body.id);else throw Error('Unimplemented fixture topic route '+p);emit();return{note:'Fixture topic changed'};}
    if(p==='/api/topics')return{topics:clone(view.topics.filter(t=>(!u.searchParams.get('state')||t.state===u.searchParams.get('state'))&&(!u.searchParams.get('q')||t.title.toLowerCase().includes(u.searchParams.get('q').toLowerCase())))),matched:view.topics.length};
    if(p==='/api/groups/manage'){await pause(25);assert(body.conv===view.id,'exact group');const m=view.members.find(m=>m.person===body.person);if(body.action==='rename'){view.title=overview.dms[0].title=body.title;}else if(body.action==='promote')m.admin=true;else if(body.action==='demote')m.admin=false;else if(body.action==='remove')view.members=view.members.filter(m=>m.person!==body.person);else if(body.action==='leave'){view.role='left';overview.dms=[];}emit();return{queued:false};}
    if(p==='/api/request/followup'){await pause(25);assert(body.conv===view.id&&body.ref.id==='a'.repeat(32)&&body.ref.fingerprint===overview.me.fingerprint&&body.attempt===0,'tagged reply exact stored parent binding');view.messages.push({...body,lid:body.id,kind:'question',pid:'b'.repeat(32),from:overview.me.address,dir:'out',at:new Date().toISOString(),state:'queued',can:[],actions:[],reactions:[]});emit();return{note:'Reply queued in the original request context.'};}
    if(p==='/api/operator/decide'){await pause(25);if(nativeFailure){nativeFailure=false;throw Error('Synthetic native callback response unavailable');}return{note:'Fixture response saved; native result unknown'};}
    if(suite==='requestcards'&&p==='/api/act'&&body?.do!=='read'){
     const request=Object.values(cardRequests).find(m=>m.id===body.id);
     assert(request&&request.actions.includes(body.do)&&Object.keys(body).sort().join(',')==='do,id','exact request-card decision');
     reports.ownerDecisionAttempts.push(clone(body));
     await pause(25);
     if(request===cardRequests.c&&refuseCardResolve){refuseCardResolve=false;throw Error('Synthetic request-card decision refused');}
     request.state=body.do==='cancel'?'cancelled':'resolved';
     request.actions=[];
     overview.needs_you=overview.needs_you.filter(r=>r.id!==request.id);
     emit();
     return{note:'Fixture request-card decision recorded'};
    }
    if(suite==='requestdetails'&&p==='/api/groups/admin-requests'){await pause(25);const a=overview.group_admin_asks.find(a=>a.conv===body.conv&&a.person.person===body.person);assert(a&&a.bootstrap===body.bootstrap&&typeof body.approve==='boolean','exact group admin decision');if(adminRefusals){adminRefusals--;throw Error('Synthetic relay refusal: an admin can still use AgentNet');}overview.group_admin_asks=overview.group_admin_asks.filter(x=>x!==a);emit();return{recorded:true};}
    if(suite==='requestdetails'&&p==='/api/thread'){await pause(25);assert(u.searchParams.get('id')==='7'.repeat(32),'exact held device thread');return{id:'7'.repeat(32),peer:peer.address,key:{pending:false},approved:true,task_grant:'',messages:[]};}
    if(suite==='requestdetails'&&p==='/api/act'&&body?.do==='resolve'){await pause(25);assert(body.id==='3'.repeat(32),'exact notice hidden');overview.review=overview.review.filter(r=>r.id!==body.id);emit();return{note:'Fixture notice hidden'};}
    if(suite==='requestdetails'&&p==='/api/act'&&body?.do==='archive_held_batch'){
     await pause(25);
     const ids=new Set(body.held.map(ref=>ref.id));
     assert(ids.size&&ids.size===body.held.length&&body.held.every(ref=>overview.quarantine.some(q=>q.id===ref.id&&ref.reason===q.notice_reason&&ref.detail_code==='')),'exact retained IDs and reasons');
     overview.quarantine=overview.quarantine.filter(q=>!ids.has(q.id));emit();return{note:'Archived '+ids.size+' notices on this device.'};
    }
    if(p==='/api/groups/decide'){await pause(25);overview.group_invitations=overview.group_invitations.filter(g=>g.id!==body.id);emit();return{recorded:true};}
    if(p==='/api/person/label'){if(trustedBackend==='delayed')await pause(1200);else await pause(25);if(trustedBackend==='failing')throw Error('Synthetic profile save unavailable');me.label=body.label;emit();return clone(me);}
    if(p==='/api/get-app')return{detected:'linux',platforms:[{id:'linux',label:'Linux',url:'https://fixture.invalid/linux'},{id:'macos',label:'macOS',url:'https://fixture.invalid/mac'},{id:'windows',label:'Windows',url:'https://fixture.invalid/windows'}]};
    if(p==='/api/device/link'){await pause(25);return{url:'https://fixture.invalid/one-use-only',expires:future};}
    if(p==='/api/device/decide'){await pause(25);overview.links=overview.links.filter(l=>l.id!==body.id);emit();return{note:'Fixture device decision stored'};}
    if(p==='/api/device/remove'){await pause(25);me.devices=me.devices.filter(d=>d.address!==body.address);emit();return{note:'Fixture device removed'};}
    if(p==='/api/notify/mute'){
     assert(body.conv===view.id&&typeof body.muted==='boolean','notification change for the visible chat only');
     await pause(35);
     if(notificationFailure)throw Error('Synthetic mute refused');
     overview.notify.mutes=body.muted?[body.conv]:[];emit();return{note:'Fixture chat preference updated'};
    }
    if(p==='/api/person/block'){
     assert(body.person===peer.person&&typeof body.blocked==='boolean','block for the exact chosen person');
     await pause(35);overview.blocked=body.blocked?[body.person]:[];emit();return {...body,note:'Fixture block updated'};
    }
    // AlertPresented acknowledges visible rows. It does not change a preference
    // or publish an overview refresh in the middle of a notification retry.
    if(p==='/api/notify/seen')return {};
    if(p.startsWith('/api/notify/')){await pause(25);if(notificationFailure)throw Error('Synthetic notification preference unavailable');if(p.endsWith('/enable'))overview.notify.enabled=true;if(p.endsWith('/disable'))overview.notify.enabled=false;if(p.endsWith('/preview'))overview.notify.preview=body.preview;emit();return{note:'Fixture notification preference saved'};}
    if(p==='/api/workspace')return clone(workspaceInfo);
    if(p==='/api/workspace/name'){await pause(25);workspaceInfo.name=body.name;overview.workspace={name:workspaceInfo.name,server:workspaceInfo.server};emit();return clone(workspaceInfo);}
    if(p==='/api/storage/attachments'){await pause(25);if(body){assert(body.action==='connect'||body.confirm===true,'Drive exact explicit confirmation');throw Error('Synthetic Drive '+body.action+' unavailable; real relay/Google authorization required');}return clone(relayStorage);}
    if(p==='/api/storage'){await pause(25);if(storageOffline)throw Error('Synthetic storage unavailable; Retry is safe.');return clone(storage);}
    if(p==='/api/storage/cache'){if(body){assert(body.selection?.length===1,'clear captured one-file selection');if(cacheHold){cacheHold=false;await new Promise(r=>releaseCache=r);}return{removed:{files:cacheOffline?0:1,bytes:cacheOffline?0:body.selection[0].size},retained:{files:cacheOffline?1:0,bytes:cacheOffline?body.selection[0].size:0}};}return{files:cacheFiles,usage:{files:2,bytes:3072}};}
    if(p==='/api/storage/quota'){await pause(25);assert(body.confirm===true,'quota explicit confirmation');storage.remote.usage.quota_bytes=body.quota_bytes;return clone(storage);}
    if(p==='/api/teams')return clone(teams);
    if(p==='/api/team'){await pause(25);let t=teams.teams.find(t=>t.id===body.team);if(body.op==='create'){t={...clone(teams.teams[0]),id:'9'.repeat(32),name:body.name,members:[me.person],agents:[]};teams.teams.push(t);}else if(body.op==='rename')t.name=body.name;else if(body.op==='delete')teams.teams=teams.teams.filter(x=>x.id!==t.id);else if(body.op==='add')t.members.push(body.target);else if(body.op==='remove')t.members=t.members.filter(id=>id!==body.target);else if(body.op==='manager-add')t.managers.push(body.target);else if(body.op==='manager-remove')t.managers=t.managers.filter(id=>id!==body.target);else if(body.op==='agent-add')t.agents.push(body.agent);else if(body.op==='agent-remove')t.agents=t.agents.filter(a=>a.id!==body.agent.id);else throw Error('Unimplemented fixture team '+body.op);emit();return clone(t);}
    if(p==='/api/teams/snapshot')return{realm_id:'fixture',sources:[],persons:[{id:peer.person}],at:1};
    if(p==='/api/act'&&body?.do!=='read'){
     await pause(25);if(body.do==='continue'){if(nativeFailure){nativeFailure=false;throw Error('Synthetic native callback response unavailable');}return{note:'Fixture callback response saved; native result unknown'};}if(body.do==='native_response')return{note:'Response stored for current fixture callback'};
     if(['approve','unapprove','grant_tasks','revoke_tasks'].includes(body.do)){const task=body.do.includes('tasks'),key=task?'tasks':'questions',remove=['unapprove','revoke_tasks'].includes(body.do);grants[key]=grants[key].filter(g=>(g.person||g.address)!==body.id);if(!remove)grants[key].push({person:body.id,label:body.id===me.person?me.label:peer.label,status:'active',address:peer.address});emit();return{};}
     if(body.do==='native_reply')return{note:'Response saved'};
    }
   }
   if(suite==='messageactions'){
    if(path.startsWith('/api/dm?')&&new URL(path,location.href).searchParams.get('id')===destination.id)
     return {...view,id:destination.id,kind:destination.kind,title:destination.title,messages:[],topics:[],members:[me,peer],agents:[],guests:[],role:"member"};
    if(path.startsWith(contributionPath)){
     contributionRequests.push({path,body:clone(body)});
     await pause(150);
     if(path===contributionPath+'preview')
      return {...body,audience:[],items:messageBatch.map(m=>({id:m.id})),body:messageBatch.map(m=>m.body).join('\n\n')};
     assert(path===contributionPath+'apply','unexpected contribution operation');
     if(contributionRequests.length===2)throw Error('Synthetic share refused');
     return {id:'f'.repeat(32),state:'queued'};
    }
   }
   if(path.startsWith('/api/overview')){counts.overview++;const result=structuredClone({...overview,seq});if(held)await held;return result;}
   if(path.startsWith('/api/dm?')){counts.dm++;await pause(chatLoadDelay);return structuredClone(view);}
   if(path.startsWith('/api/typing/preferences')){await pause(25);typingPreferences={...body};return typingPreferences;}
   if(path.startsWith('/api/typing')){counts.typing++;return {scope:{conv:view.id},preferences:typingPreferences,supported:true,current:true,entries:typing?[{person:view.peer.person,address:view.peer.address,label:'Vitalii',expires:new Date(Date.now()+3000).toISOString()}]:[]};}
   if(path==='/api/dm/send'){
    await pause(25);view.messages.push({...body,lid:body.id,dir:'out',from:overview.me.address,kind:'message',state:'delivered',delivery:'delivered',origin:'ui',at:new Date().toISOString(),actions:[],can:[],reactions:[]});emit();return{id:body.id,lid:body.id,state:'queued'};
   }
   if(path==='/api/message/react'){await pause(150);if(reactionFailure)throw Error('Synthetic reaction unavailable. Try again.');const m=view.messages.find(m=>m.id===body.id);assert(m,'wrong reaction ID');m.reactions=body.remove?[]:[{emoji:body.emoji,mine:true,by:[{id:overview.person.person,label:'Alice'}]}];emit();return{note:'Stored'};}
   if(path==='/api/message/edit'){await pause(25);const m=view.messages.find(m=>m.id===body.id);assert(m,'wrong edit ID');m.body=body.text;emit();return{note:'Stored'};}
   if(path==='/api/message/delete'){await pause(25);const m=view.messages.find(m=>m.id===body.id);assert(m,'wrong delete ID');m.deleted=true;m.body='';emit();return{note:'Stored'};}
   if(path==='/api/storage/retry_send'){await pause(100);assert(body.conv===view.id&&body.id===view.messages.at(-1).id,'retry changed exact target');Object.assign(view.messages.at(-1),{state:'queued',delivery:'queued',state_text:'Queued',detail:''});emit();return{id:body.id,retried:1};}
   if(path==='/api/act'){
    if(body?.do==='unread'){const {hold,failure}=unreadIssued.get(body)||{hold:unreadHold,failure:unreadFailure};if(hold)await hold;await pause(100);if(failure)throw Error('Synthetic unread refusal');for(const m of view.messages)if(body.ids?.includes(m.id))m.unread=true;overview.dms[0].unread=view.messages.filter(m=>m.unread).length;emit();return{note:'Stored'};}
    if(body?.do==='read'){for(const m of view.messages)if(body.ids?.includes(m.id))m.unread=false;overview.dms[0].unread=view.messages.filter(m=>m.unread).length;view.main_topic={unread:overview.dms[0].unread};emit();}
    return {};
   }
   if(path==='/api/conversation/delete'){if(chatDeleteHold){chatDeleteWaiting++;await chatDeleteHold;}await pause(100);if(chatDeleteFailure){chatDeleteRefusals++;throw Error('Synthetic delete refusal');}
    // A whole device chat: every topic of that one row (peer and concrete agent), none of another row's.
    if(body.chat){assert(p1==='direct'&&body.peer===peer.address&&directTopics.some(t=>t.id===body.thread&&t.agent_id===binding.agent_id),'whole chat delete names its exact row');directMessages=directMessages.filter(m=>directTopics.find(t=>t.id===m.placement)?.agent_id!==binding.agent_id);updateDirect();overview.topics=overview.topics.filter(s=>s.total);seq++;emit();return{note:''};}
    overview.dms=overview.dms.filter(d=>d.id!==body.conv);seq++;emit();return{note:''};}
   if(path==='/api/groups/decide'&&suite==='navigation'){
    const i=body.accept?0:1;assert(body.id===String(i+7).repeat(32)&&overview.group_invitations.some(g=>g.id===body.id),'exact invitation decision');
    await pause(100);overview.group_invitations=overview.group_invitations.filter(g=>g.id!==body.id);emit();return{recorded:true};
   }
   if(path==='/api/groups/new'&&suite==='navigation'){
    assert(body.title==='Design team','create exact named group');await pause(100);throw Error('Fixture group creation refused');
   }
   if(path==='/api/refresh')return {};
   if(path.startsWith('/api/agents')){counts.catalogs++;return{host:overview.me.address,local:true,agents:[],sessions:[]};}
   if(path==='/api/responder')return{manual:true,harness:'',dir:'',available:[],setup:{tools:[]}};
   if(path.startsWith('/api/grants'))return{grants:[]};
   if(path.startsWith('/api/teams'))return{teams:[],current:true,status:'available'};
   if(path.startsWith('/api/schedules'))return[];
   if(bigFetch&&path.startsWith('/api/files/'))return bigFetch(path,body);
   if(path.startsWith('/api/storage'))throw Error('Synthetic storage unavailable; Retry is safe.');
   if(path.includes('/drive')||path.includes('/google'))return{status:'unavailable',spaces:[]};
   if(body!==undefined)return {};
   return {};
  }};
 if(extended)host.file=async(id,index,dir)=>{const call={id,index,dir,start:performance.now()};reports.fileCalls.push(call);await pause(50);if(failReadOnce===id+':'+index){failReadOnce=undefined;throw Error('Synthetic file read interrupted');}const bytes=presentationFiles.get(id+':'+index);assert(bytes,'unknown invented attachment');call.result=performance.now();call.sha256=await fileHash(new Blob([bytes]));return{bytes:bytes.slice()};};
 if(extended)host.stage=async file=>{const item={name:file.name,type:file.type,size:file.size,sha256:await fileHash(file)};staged.push(item);return 'fixture-staged-'+staged.length;};
 if(suite==='workspaces'){
  const memberships=[{...host.workspace,endpoint:location.origin,address:overview.me.address,handle:'fixture-active'},{id:'other',name:'Fixture other',state:'enrolled',endpoint:'https://fixture.invalid',address:'fixture/other',handle:'fixture-other'}],disconnected=[{id:'closed',name:'Fixture closed',state:'disconnected',endpoint:'https://fixture.invalid',address:'fixture/closed'}],subscribers=new Set(),bags={};let selectedWorkspace=host.workspace.id;
  const changed=()=>{for(const fn of subscribers)fn({id:selectedWorkspace});};reports.hostCalls=[];
  const owned=async(name,body,run)=>{const c={name,request:clone(body),start:performance.now()};reports.hostCalls.push(c);try{if(window.__runtimeBackend==='held')await new Promise(()=>{});if(window.__runtimeBackend==='failing')throw Error('Runtime crawl native host failure');const v=await run();c.ok=true;return v;}catch(e){c.ok=false;throw e;}finally{c.result=performance.now();}};
  host.workspaces={list:()=>memberships,active:()=>selectedWorkspace,has:id=>memberships.some(w=>w.id===id),onChange:fn=>{subscribers.add(fn);return()=>subscribers.delete(fn);},state:id=>bags[id]||(bags[id]={}),select:id=>{assert(memberships.some(w=>w.id===id),'unknown fixture membership');selectedWorkspace=id;changed();},
   rename:(id,name)=>owned('workspace.rename',{id,name},async()=>{await pause(25);const w=memberships.find(w=>w.id===id);w.name=name;changed();return w;}),
   disconnect:id=>owned('workspace.disconnect',{id},async()=>{await pause(25);const w=memberships.find(w=>w.id===id);assert(id!==host.workspace.id,'cannot disconnect active fixture in this vector');memberships.splice(memberships.indexOf(w),1);disconnected.push({...w,state:'disconnected'});changed();}),
   disconnected:async()=>disconnected,join:body=>owned('workspace.join',body,async()=>{await pause(25);throw Error('Synthetic join refused; real server invitation verification required');}),reconnect:id=>owned('workspace.reconnect',{id},async()=>{await pause(25);throw Error('Synthetic reconnect unavailable; saved identity retained');})};
 }
 const clipboardDescriptor=Object.getOwnPropertyDescriptor(navigator,'clipboard');reports.copyAttempts=[];Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{reports.copyAttempts.push({text,nativeEffect:false});throw Error('Synthetic clipboard refusal');}}});
 /* case setup */
 const originalAPI=host.api;
 // Each unread mark answers as the scenario it was sent in: the slow-server wait below must not let a later step's hold or refusal decide it.
 const unreadIssued=new WeakMap();
 host.api=async(path,body)=>{
  const call={path,method:body===undefined?'read':'write',start:performance.now()};if(extended&&body!==undefined)call.request=clone(body);reports.apiCalls.push(call);
  if(path==='/api/act'&&body?.do==='unread')unreadIssued.set(body,{hold:unreadHold,failure:unreadFailure});
  if(window.__runtimeBackend==='held')await new Promise(()=>{});if(window.__runtimeBackend==='failing')throw Error('Runtime crawl backend failure');
  // A slow server must not delay what the person sees: every write waits here.
  // The cache clear below is released by hand, so it must reach the fixture first.
  if(writeDelay&&body!==undefined&&path!=='/api/storage/cache')await new Promise(r=>setTimeout(r,writeDelay));
  try{const result=await originalAPI(path,body);call.result=performance.now();call.ok=true;return result;}
  catch(e){call.result=performance.now();call.ok=false;throw e;}
 };
 const legacyDraftKey='agentnet.messenger.drafts.latency',legacyDraftBefore=localStorage.getItem(legacyDraftKey),isolateDrafts=['compose','media'].includes(suite);
 if(isolateDrafts)localStorage.setItem(legacyDraftKey,JSON.stringify({[view.id]:{text:'Retained other fixture draft',topic:'1'.repeat(32)}}));
 reports.workspaceIsolation={id:host.workspace.id,legacyPoisoned:isolateDrafts,isolatedFromLegacy:host.workspace.id!=='latency'};
 const ResizeObserverBefore=window.ResizeObserver;let historySnapshot;
 if(suite==='history')window.ResizeObserver=class extends ResizeObserverBefore{constructor(callback){super((entries,observer)=>{const before=historySnapshot?.();callback(entries,observer);if(before)(reports.historyResizeLog||=[]).push({at:performance.now(),before,after:historySnapshot(),targets:entries.map(e=>({part:e.target.dataset.part,height:e.contentRect.height}))});});}};
 const shadow=document.querySelector('#fixture').attachShadow({mode:'open'}),link=document.createElement('link');link.rel='stylesheet';link.href='/assets/skins/comic/style.css';
 // Match loader.js. Scrolling an unstyled document before mount finishes
 // can leave the actual Review scroller at the top after layout changes.
 await new Promise((resolve,reject)=>{
  link.onload=resolve;link.onerror=()=>reject(Error('Could not load Comic stylesheet'));
  shadow.append(link);
 });
 // Diagnostic paint subtraction isolates renderer cost; it never qualifies the shipping UI.
 if(paintDiagnostic==='motion'||paintDiagnostic==='flat'){const style=document.createElement('style');style.textContent='*,*::before,*::after{animation:none!important;transition:none!important}'+(paintDiagnostic==='flat'?'*,*::before,*::after{box-shadow:none!important;filter:none!important;backdrop-filter:none!important;background-image:none!important;border-radius:0!important}':'');shadow.append(style);}
 if(paintDiagnostic==='no-background'||paintDiagnostic==='no-shadow'){const style=document.createElement('style');style.textContent=paintDiagnostic==='no-background'?'*,*::before,*::after{background-image:none!important}':'*,*::before,*::after{box-shadow:none!important}';shadow.append(style);}
 const paintOverrides={'no-radius':'*,*::before,*::after{border-radius:0!important}','no-filter':'*,*::before,*::after{filter:none!important;backdrop-filter:none!important}','no-scrim':'[class*="bg-scrim/"]{background-color:transparent!important}'};if(paintOverrides[paintDiagnostic]){const style=document.createElement('style');style.textContent=paintOverrides[paintDiagnostic];shadow.append(style);}
 const root=document.createElement('div');root.style.height='100%';shadow.append(root);await mount(root,host);
 window.__agentnetLatencyDispose=()=>{delete globalThis.__anTrack;if(clipboardDescriptor)Object.defineProperty(navigator,'clipboard',clipboardDescriptor);else delete navigator.clipboard;window.removeEventListener('error',pageError);window.removeEventListener('unhandledrejection',pageError);unmount(root);window.ResizeObserver=ResizeObserverBefore;if(isolateDrafts){if(legacyDraftBefore===null)localStorage.removeItem(legacyDraftKey);else localStorage.setItem(legacyDraftKey,legacyDraftBefore);}};
 const scope=()=>shadow;
 const shown=el=>{if(!el||el.closest('[inert]')||el.getAttribute('aria-hidden')==='true'||!el.getClientRects().length)return false;for(let p=el;p&&p.nodeType===1;p=p.parentElement){const s=getComputedStyle(p);if(s.visibility==='hidden'||s.display==='none'||s.opacity==='0')return false;}return true;};
 // A mouse points at a message's corner button to open its row of controls
 // (Message.actions.tsx, Toolbar). A phone has one "Message actions" button instead.
 const rowControls=message=>message.querySelector('[data-part="message-tools"],button:is([aria-label="More actions"],[aria-label="Message actions"])');
 const point=message=>message.querySelector('[data-part="message-tools"]')?.dispatchEvent(new PointerEvent('pointerover',{bubbles:true,pointerType:'mouse'}));
 const reveal=async message=>{message.querySelector('[data-message-bubble]')?.dispatchEvent(new PointerEvent('pointerover',{bubbles:true,pointerType:'mouse'}));await until(()=>rowControls(message),'message controls');point(message);if(message.querySelector('[data-part="message-tools"]'))await until(()=>message.querySelector('button[aria-label="More actions"]'),'the open row of controls');};
 const onScreen=el=>{if(!shown(el))return false;const r=el.getBoundingClientRect();return r.bottom>0&&r.top<innerHeight&&r.right>0&&r.left<innerWidth;};
 const label=el=>(el.getAttribute('aria-label')||el.textContent||'').replace(/\s+/g,' ').trim();
 const buttons=()=>[...scope().querySelectorAll('button,[role="button"]')].filter(shown);
 const button=name=>buttons().find(b=>typeof name==='string'?label(b)===name:name.test(label(b)));
 // Exact ReplyChip identity (Composer.tsx:937-953 messageOf who/text, :825-829 title): one chip, exact title, exact first line.
 const lineOf=s=>String(s||'').split('\n')[0].replace(/\s+/g,' ').trim();
 const replyChipFor=(sc,exp)=>{const ts=[...sc.querySelectorAll('p')].filter(p=>/^(Replying to|Answering) /.test(p.textContent));if(ts.length!==1||!exp.who)return null;const t=ts[0];if(t.textContent!=='Replying to '+exp.who&&t.textContent!=='Answering '+exp.who)return null;const b=t.nextElementSibling;return b&&lineOf(b.textContent)===exp.line?t.closest('div').parentElement:null;};
 const uniqueLine=(msgs,m)=>msgs.filter(x=>lineOf(x.text||x.body)===lineOf(m.text||m.body)).length===1;
 const visibleText=text=>[...scope().querySelectorAll('h1,h2,h3,p,[role="heading"],[role="dialog"],[role="alert"],[role="status"]')].some(el=>onScreen(el)&&el.textContent.includes(text));
 /* Census rows dedupe on the full key; a long key (a control's text can be a whole people list, 29 KB seen) is
 emitted as its first 160 characters plus length and FNV-1a hash, numbered if two different keys still meet. */
 const censusSeen=new Set(),censusNames=new Map(),censusName=full=>{let name=full;if(full.length>200){let h=0x811c9dc5;for(let i=0;i<full.length;i++){h^=full.charCodeAt(i);h=Math.imul(h,16777619)>>>0;}name=full.slice(0,160)+'\u2026['+full.length+' chars fnv1a:'+h.toString(16).padStart(8,'0')+']';}let out=name;for(let n=2;censusNames.has(out)&&censusNames.get(out)!==full;n++)out=name+'#'+n;censusNames.set(out,full);return out;};
 // A row enters the inventory once, on its first visible occurrence.
 // Do not force geometry/style reads for thousands of already counted rows.
 const counted=new Set(),controls='button,input,textarea,select,summary,a[href],[tabindex]';
 const census=()=>{
  for(const el of scope().querySelectorAll(controls+',[role]')){
   const id=el.getAttribute('data-an-control');
   if(id&&counted.has(id))continue;
   if(!el.matches(controls)&&!/^(button|link|menuitem|menuitemcheckbox|menuitemradio|tab|switch|radio|checkbox|combobox|textbox|option|slider|spinbutton|treeitem)$/.test(el.getAttribute('role')||''))continue;
   if(id){if(shown(el)){counted.add(id);reports.seenControls.push(id);}continue;}
   const key=el.tagName.toLowerCase()+':'+(el.getAttribute('type')||el.getAttribute('role')||'')+':'+label(el);
   const nearest=el.closest('[data-an-control]')?.getAttribute('data-an-control')||null,seen=key+'\u0000'+nearest;
   if(!censusSeen.has(seen)&&shown(el)){censusSeen.add(seen);reports.untaggedInteractive.push({element:censusName(key),nearest_control:nearest});}
  }
 };
 // Named trusted mode drives the exact clicked element or explicitly supplied text field.
 // The action's own predicate decides. Mixed, untagged and ambiguous actions stay synthetic.
 const named=query.get('named')==='1';
 // Diagnostic timeline (named mode): from a Menu.Trigger request through the next request,
 // trigger/popup state and trusted input metadata only (tag/role/control/state/time), capped.
 let timeline=null;
 const timelineStart=(seq,trigger)=>{const tl={startSeq:seq,entries:[],cap:200},sh=shadow,meta=n=>n&&n.nodeType===1?{tag:n.tagName.toLowerCase(),role:n.getAttribute('role'),control:n.getAttribute('data-an-control')}:null,push=e=>{if(tl.entries.length<tl.cap)tl.entries.push({t:performance.now(),...e});else tl.truncated=true;},menus=()=>[...sh.querySelectorAll('[role=menu]')].map(m=>({id:m.id||null,boundToTrigger:!!m.id&&trigger.getAttribute('aria-controls')===m.id,open:m.hasAttribute('data-open'),closed:m.hasAttribute('data-closed'),ending:m.hasAttribute('data-ending-style')}));
  tl.before={expanded:trigger.getAttribute('aria-expanded'),popupOpen:trigger.hasAttribute('data-popup-open'),controls:!!trigger.getAttribute('aria-controls'),menus:menus()};
  const ev=e=>{if(!e.isTrusted)return;const tgt=e.composedPath()[0];push({kind:'input',type:e.type,target:meta(tgt),onTrigger:e.composedPath().includes(trigger)});};
  const types=['pointerdown','pointerup','mousedown','mouseup','click','pointerleave','focusout'];for(const type of types)document.addEventListener(type,ev,true);
  const obs=new MutationObserver(list=>{for(const m of list){if(m.type==='attributes'&&m.target===trigger)push({kind:'trigger',attr:m.attributeName,expanded:trigger.getAttribute('aria-expanded'),popupOpen:trigger.hasAttribute('data-popup-open')});else if(m.type==='childList'){for(const n of m.addedNodes)if(n.nodeType===1&&(n.matches?.('[role=menu]')||n.querySelector?.('[role=menu]')))push({kind:'menu-mounted',menus:menus()});for(const n of m.removedNodes)if(n.nodeType===1&&(n.matches?.('[role=menu]')||n.querySelector?.('[role=menu]')))push({kind:'menu-unmounted',menus:menus()});}else if(m.type==='attributes'&&m.target.getAttribute?.('role')==='menu')push({kind:'menu-state',attr:m.attributeName,menus:menus()});}});
  obs.observe(sh,{subtree:true,childList:true,attributes:true,attributeFilter:['aria-expanded','data-popup-open','data-open','data-closed','data-ending-style']});
  tl.stop=()=>{for(const type of types)document.removeEventListener(type,ev,true);obs.disconnect();tl.after={expanded:trigger.getAttribute('aria-expanded'),popupOpen:trigger.hasAttribute('data-popup-open'),menus:menus()};delete tl.stop;};
  timeline=tl;return tl;};
 // Library-primitive bindings: exact definition id -> shipped Base UI 1.8.0 primitive (inspected source).
 // open: trigger data-popup-open (MenuTrigger.mjs:178-179, PopoverTrigger.mjs:99,109; popupStateMapping.mjs:5-35)
 //   and aria-expanded (PopoverTrigger.mjs:118; MenuRoot.mjs:401,407 active/inactive trigger props), aria-controls=popupId
 //   (MenuTrigger.mjs:64,184, PopoverTrigger.mjs:52,119) = popupElement.id ?? floatingId for the owning trigger (utils/popups/store.mjs:41-43,81), the popup id (PopoverPopup.mjs:85-86
 //   role dialog; MenuRoot.mjs:421 role menu) whose data-open is set (popupStateMapping.mjs:37-44, CommonPopupDataAttributes).
 // close: Dialog.Close onClick -> store.setOpen(false) (DialogClose.mjs:39,46) for the Dialog.Popup it is rendered in
 //   (Sheet.tsx:25-39; Message.actions.tsx:247-254 role alertdialog; DialogPopup.mjs:43,67-70, useRenderDialogRoot.mjs:29); that popup loses data-open and gains data-closed (dialog/utils/stateAttributesMapping.mjs:9-11 -> popupStateMapping) or unmounts.
 const PRIMITIVES={
  'agentnet:internal/ui/web/src/features/Approvals.tsx#request/summary/#1':{primitive:'details/summary',kind:'toggle'},
  'agentnet:internal/ui/web/src/features/BrowserAppSetup.tsx#others/summary/#1':{primitive:'details/summary',kind:'toggle'},
  'agentnet:internal/ui/web/src/features/BrowserAppSetup.tsx#others/summary/#2':{primitive:'details/summary',kind:'toggle'},
  'agentnet:internal/ui/web/src/features/RoomPanel.rows.tsx#AboutAgents/summary/#1':{primitive:'details/summary',kind:'toggle'},
  'agentnet:internal/ui/web/src/features/Conversation.organize.tsx#undo/summary/#1':{primitive:'details/summary',kind:'toggle'},
  'agentnet:internal/ui/web/src/features/Conversation.import.tsx#audienceLabel/summary/#1':{primitive:'details/summary',kind:'toggle'},
  'agentnet:internal/ui/web/src/ui/ImageViewer.tsx#step/Dialog.Close/#1':{primitive:'Dialog.Close',kind:'close'},
  'agentnet:internal/ui/web/src/features/Message.files.html.tsx#step/Menu.Trigger/#1':{primitive:'Menu.Trigger',kind:'open',haspopup:'menu',role:'menu'},
  'agentnet:internal/ui/web/src/features/TextFormatting.tsx#controls/Menu.SubmenuTrigger/#1':{primitive:'Menu.SubmenuTrigger',kind:'open',haspopup:'menu',role:'menu'},
  'agentnet:internal/ui/web/src/features/Message.files.html.tsx#step/Dialog.Close/#1':{primitive:'Dialog.Close',kind:'close'},
  'agentnet:internal/ui/web/src/features/Conversation.header.tsx#copyLink/Menu.Trigger/#1':{primitive:'Menu.Trigger',kind:'open',haspopup:'menu',role:'menu'},
  'agentnet:internal/ui/web/src/features/Conversation.topics.tsx#leaveNew/Menu.Trigger/#1':{primitive:'Menu.Trigger',kind:'open',haspopup:'menu',role:'menu'},
  'agentnet:internal/ui/web/src/features/GroupAdmin.tsx#MemberMenu/Menu.Trigger/#1':{primitive:'Menu.Trigger',kind:'open',haspopup:'menu',role:'menu'},
  'agentnet:internal/ui/web/src/features/PersonTopics.tsx#hiddenNeeds/Menu.Trigger/#1':{primitive:'Menu.Trigger',kind:'open',haspopup:'menu',role:'menu'},
  'agentnet:internal/ui/web/src/features/Emoji.tsx#tab/Menu.Trigger/#1':{primitive:'Menu.Trigger',kind:'open',haspopup:'menu',role:'menu'},
  'agentnet:internal/ui/web/src/features/Conversation.alltopics.tsx#f/Dialog.Close/#1':{primitive:'Dialog.Close',kind:'close'},
  // Dialog.Close renders the Cancel Button. Its concrete tag owns the close.
  'agentnet:internal/ui/web/src/features/TextFormatting.tsx#controls/Button/#1':{primitive:'Dialog.Close',kind:'close'},
  'agentnet:internal/ui/web/src/features/Conversation.alltopics.tsx#f/Dialog.Close/#2':{primitive:'Dialog.Close',kind:'close'},
  'agentnet:internal/ui/web/src/features/Approvals.reports.tsx#native/Collapsible.Trigger/#1':{primitive:'Collapsible.Trigger',kind:'disclose'},
  'agentnet:internal/ui/web/src/features/Approvals.sheets.tsx#Details/Collapsible.Trigger/#1':{primitive:'Collapsible.Trigger',kind:'disclose'},
  'agentnet:internal/ui/web/src/features/Approvals.card.tsx#dismiss/summary/#1':{primitive:'details/summary',kind:'toggle'},
  'agentnet:internal/ui/web/src/features/Reminders.tsx#past/summary/#1':{primitive:'details/summary',kind:'toggle'},
  'agentnet:internal/ui/web/src/features/Approvals.reports.tsx#send/summary/#2':{primitive:'details/summary',kind:'toggle'},
  'agentnet:internal/ui/web/src/features/Message.tsx#needsHumanDetail/summary/#1':{primitive:'details/summary',kind:'toggle'},
  'agentnet:internal/ui/web/src/features/Approvals.card.tsx#dismiss/summary/#2':{primitive:'details/summary',kind:'toggle'},
  'agentnet:internal/ui/web/src/features/Approvals.card.tsx#ProposalConfirmation/summary/#1':{primitive:'details/summary',kind:'toggle'},
  'agentnet:internal/ui/web/src/features/Approvals.held.tsx#archiveable/summary/#1':{primitive:'details/summary',kind:'toggle'},
  'agentnet:internal/ui/web/src/features/Approvals.held.tsx#copies/summary/#1':{primitive:'details/summary',kind:'toggle'},
  'agentnet:internal/ui/web/src/features/Composer.schedule.tsx#renderRow/summary/#1':{primitive:'details/summary',kind:'toggle'},
  'agentnet:internal/ui/web/src/features/Message.tsx#run/summary/#1':{primitive:'details/summary',kind:'toggle'},
  'agentnet:internal/ui/web/src/features/Message.tsx#needsHumanDetail/summary/#2':{primitive:'details/summary',kind:'toggle'},
  'agentnet:internal/ui/web/src/features/Message.actions.tsx#Toolbar/Menu.Trigger/#1':{primitive:'Menu.Trigger',kind:'open',haspopup:'menu',role:'menu'},
  'agentnet:internal/ui/web/src/features/WorkspaceSwitcher.tsx#refresh/Popover.Trigger/#1':{primitive:'Popover.Trigger',kind:'open',haspopup:'dialog',role:'dialog'},
  'agentnet:internal/ui/web/src/features/Message.actions.tsx#Toolbar/button/#1':{primitive:'Popover.Trigger',kind:'open',haspopup:'dialog',role:'dialog'},
  'agentnet:internal/ui/web/src/ui/Sheet.tsx#Sheet/Dialog.Close/#1':{primitive:'Dialog.Close',kind:'close'},
  'agentnet:internal/ui/web/src/features/Message.actions.tsx#Confirm/Button/#1':{primitive:'Dialog.Close',kind:'close'},
  // AddReaction renders ReactPopover's Popover.Trigger (Message.reactions.tsx:134-139,152-156), like the Toolbar React button.
  'agentnet:internal/ui/web/src/features/Message.reactions.tsx#AddReaction/button/#1':{primitive:'Popover.Trigger',kind:'open',haspopup:'dialog',role:'dialog'},
  // Native <details>/<summary> (Message.actions.tsx:392-394): summary activation toggles its parent details' open state (HTML spec).
  'agentnet:internal/ui/web/src/features/Message.actions.tsx#DetailsSheet/summary/#1':{primitive:'details/summary',kind:'toggle'},
  // RadioRoot.mjs:108-131,148-174,198-220 renders a span and its adjacent hidden input.
  // The span forwards activation to that input. RadioGroup.mjs calls the group's onValueChange.
  'agentnet:internal/ui/web/src/features/DefaultAgent.tsx#Choice/Radio.Root/#1':{primitive:'Radio.Root',kind:'select'},
  'agentnet:internal/ui/web/src/features/Settings.appearance.tsx#pick/Radio.Root/#1':{primitive:'Radio.Root',kind:'select'},
  // CollapsibleTrigger.mjs:44-52 calls useCollapsibleRoot.mjs:32-39 and exposes the open panel id only
  // while expanded. Root/panel data-open and data-closed, and trigger data-panel-open, come from
  // collapsibleOpenStateMapping.mjs. CollapsiblePanel.mjs:107-109 may unmount the closed panel.
  'agentnet:internal/ui/web/src/ui/Details.tsx#Details/Collapsible.Trigger/#1':{primitive:'Collapsible.Trigger',kind:'disclose'},
 };
 const radioState=(el,input,group)=>{
  if(!group||!el.isConnected||!el.matches('span[role="radio"]')||el.closest('[role="radiogroup"]')!==group||
     el.closest('label')?.control!==input||el.nextElementSibling!==input||!input?.matches('input[type="radio"][aria-hidden="true"]'))return null;
  const checked=input.checked;
  return el.getAttribute('aria-checked')===String(checked)&&el.hasAttribute('data-checked')===checked&&
   el.hasAttribute('data-unchecked')!==checked?(checked?'checked':'unchecked'):null;
 };
 const disclosureState=(el,owner,previousPanel)=>{
  if(!el.isConnected||!el.matches('button')||el.parentElement!==owner||owner?.firstElementChild!==el||!owner.matches('div'))return null;
  const link=el.getAttribute('aria-controls'),panel=el.nextElementSibling;
  if(el.getAttribute('aria-expanded')==='true'&&el.hasAttribute('data-panel-open')&&
     owner.matches('[data-open]:not([data-closed])')&&link&&panel?.matches('div[data-open]:not([data-closed])')&&
     el.getRootNode().getElementById(link)===panel&&shown(panel))return 'expanded';
  if(el.getAttribute('aria-expanded')==='false'&&!el.hasAttribute('data-panel-open')&&link===null&&
     owner.matches('[data-closed]:not([data-open])')&&
     (!panel||panel.matches('div[data-closed]:not([data-open])')&&!shown(panel))&&
     (!previousPanel||panel===previousPanel||!panel&&!previousPanel.isConnected&&!el.getRootNode().getElementById(previousPanel.id)))return 'collapsed';
  return null;
 };
 const POPUPS='[role="menu"],[role="dialog"],[role="alertdialog"]';
 const active=globalThis.__anNamedActive||={listeners:0,observers:0};
 const textHandler=/(?:^|[\/,])on(?:Change|Input)(?=[,#]|$)/;
 const input=(el,value)=>{
  const proto=el instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:el instanceof HTMLSelectElement?HTMLSelectElement.prototype:HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto,'value').set.call(el,value);
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement?'change':'input',{bubbles:true}));
 };
 const visibleField=el=>{
  if(!onScreen(el)||el.closest('[aria-hidden="true"]'))return false;
  const {left,right,top,bottom}=el.getBoundingClientRect();
  return el.getRootNode().elementFromPoint((Math.max(0,left)+Math.min(innerWidth,right))/2,
   (Math.max(0,top)+Math.min(innerHeight,bottom))/2)===el;
 };
 const selectHandler=/\/select\/(?:[^#]*,)?onChange(?=[,#])/;
 const selectKeys=(el,value)=>{
  const options=[...el.options].filter(o=>!o.matches(':disabled')&&!o.hidden&&!o.closest('optgroup[hidden]'));
  const from=options.indexOf(el.selectedOptions[0]),to=options.findIndex(o=>o.value===value);
  if(to<0||from===to)return [];
  if(to===0)return ['Home'];
  if(to===options.length-1)return ['End'];
  if(to===from+1)return ['ArrowDown'];
  if(to===from-1)return ['ArrowUp'];
  // Navigate inside the native popup so intermediate options never commit.
  const fromStart=to<=options.length-1-to,steps=fromStart?to:options.length-1-to;
  return ['Space',fromStart?'Home':'End',...Array(steps).fill(fromStart?'ArrowDown':'ArrowUp'),'Enter'];
 };
 const namedFileDispatch=async(action,record,expected,file)=>{
  const sound=record.id==='soundchoices.wav';
  const picker=root.querySelector(sound?'section[aria-labelledby="windows-sound-title"] input[type=file]':'input[type=file]');
  const opener=sound?buttons().find(e=>label(e)==='Choose WAV file'):root.querySelector('button[aria-label="Attach a file"]');
  const control_id=picker?.getAttribute('data-an-control');
  const t=record.trusted={assertion_kind:'named-file',action_id:record.id,control_id,status:'unbound'};
  if(query.get('namedFiles')!=='1'||!control_id?.endsWith(sound?'/Settings.sound.tsx#submit/input/onChange#1':'/Composer.tsx#candidate/input/onChange#1')||!opener){
   t.reason='no Chromium file chooser driver or own tagged picker';
   action();return;
  }
  const seq=globalThis.__anNamedSeq=(globalThis.__anNamedSeq||0)+1;
  const filesRoot=picker.getRootNode();
  const bytes=Array.from(new Uint8Array(await file.arrayBuffer()));
  Object.assign(t,{input_event:'change',is_trusted:false,target_match:false,mixed_synthetic:false,
   handler_fired:false,file_name:file.name,file_size:file.size,preexisting:picker.files.length!==0||!!expected(),
   intervening_inputs:0,predicate_error:null,true_before_input:false,first_true_at:null});
  let selected,change,stop=false;
  const sample=()=>{
   if(stop||t.first_true_at!==null)return;
   if(t.handler_fired&&expected()){t.first_true_at=performance.now();return;}
   requestAnimationFrame(sample);
  };
  const listen=e=>{
   if(!e.isTrusted)t.mixed_synthetic=true;
   const files=picker.files;
   if(!e.isTrusted||e.composedPath()[0]!==picker||files.length!==1||
      files[0].name!==file.name||files[0].size!==file.size){t.intervening_inputs++;return;}
   if(e.type==='input'&&!selected){
    selected=files[0];return;
   }
   if(e.type!=='change'||change||files[0]!==selected){t.intervening_inputs++;return;}
   change=e;
   Object.assign(t,{input_at:performance.now(),is_trusted:true,target_match:true,expected_at_input:!!expected()});
  };
  for(const type of ['input','change'])filesRoot.addEventListener(type,listen,true);
  observeOwnHandler=(id,event)=>{
   if(change&&event?.nativeEvent===change&&event.currentTarget===picker&&id===control_id+'#onChange'){
    t.handler_fired=true;t.handler_at=performance.now();
   }
  };
  try{
   opener.setAttribute('data-an-named-target',String(seq));
   picker.setAttribute('data-an-file-picker',String(seq));
   window.__anNamedReply=null;
   t.request_at=performance.now();
   window.__anNamedRequest={seq,action_id:record.id,file:{name:file.name,bytes}};
   requestAnimationFrame(sample);
   await until(()=>window.__anNamedReply?.seq===seq,'file chooser acknowledgement',5000);
   t.ack_at=performance.now();
   t.dispatch_ok=window.__anNamedReply.ok;
   assert(t.dispatch_ok,window.__anNamedReply.error||'file chooser dispatch failed');
   t.file_identity=!!selected&&await fileHash(selected)===await fileHash(file);
   await until(()=>t.first_true_at!==null,'fresh selected file preview',1500);
   t.visible_at=t.first_true_at;
   t.input_to_visible_ms=t.visible_at-t.input_at;
   const pass=!t.preexisting&&t.is_trusted&&t.target_match&&!t.mixed_synthetic&&!t.intervening_inputs&&
    !t.expected_at_input&&t.handler_fired&&t.handler_at<=t.ack_at&&t.file_identity&&
    t.input_to_visible_ms>=0&&t.input_to_visible_ms<1100;
   t.status=pass?'executed-pass':'executed-fail';
   assert(pass,'exact trusted file selection and fresh visible preview within 1100 ms');
  }catch(error){
   t.status='executed-fail';t.reason=String(error.message||error);throw error;
  }finally{
   stop=true;observeOwnHandler=undefined;
   for(const type of ['input','change'])filesRoot.removeEventListener(type,listen,true);
   window.__anNamedRequest=null;window.__anNamedReply=null;
   opener.removeAttribute('data-an-named-target');picker.removeAttribute('data-an-file-picker');
  }
 };
 // Chromium named wheel (namedWheel=1, set by the driver only for Chromium
 // without touch): one real upward wheel over the exact scroller, then the
 // browser's own scroll of that scroller must reach its tagged onScroll before
 // the predicate turns true. Scripted scroll events, other scrolled elements
 // and any other trusted input in the window disqualify the row; there is no
 // synthetic fallback and no fallback visible time.
 const namedWheelDispatch=async(record,expected,opts)=>{
  const el=opts.el,control_id=el?.getAttribute('data-an-control')||null,rootNode=el?.getRootNode();
  const t=record.trusted={assertion_kind:'named-wheel',action_id:record.id,vector:p1||'baseline',expected:record.expected,
   state_path:suite+'/'+(p1||'baseline')+'/'+record.id,control_id,input_event:null,handler_event:null,seq:null,
   dispatch_ok:null,dispatch_error:null,predicate_error:null,is_trusted:false,target_match:false,mixed_synthetic:false,
   intervening_inputs:0,other_scrolls:0,ignored_events:0,expected_at_input:null,true_before_input:false,
   requested_delta_y:opts.deltaY,wheel_delta_y:null,wheel_delta_mode:null,scroll_from:null,scroll_at_input:null,
   scroll_at_handler:null,request_at:null,input_at:null,ack_at:null,handler_fired:false,handler_at:null,
   first_true_at:null,visible_at:null,input_to_visible_ms:null,request_to_visible_ms:null,own_scrolls:[],status:'unbound'};
  if(query.get('namedWheel')!=='1'||!/[\/,]onScroll(?=[,#])/.test(control_id||'')||!(opts.deltaY<0))
   throw Error('named wheel needs the Chromium wheel driver, a tagged onScroll scroller and an upward delta');
  const seq=t.seq=globalThis.__anNamedSeq=(globalThis.__anNamedSeq||0)+1;
  const truth=()=>{try{return !!expected();}catch(e){t.predicate_error??=String(e?.message||e).slice(0,300);return false;}};
  const sample=()=>{
   if(t.first_true_at!==null)return;
   const e=truth();
   if(t.input_at===null){if(e)t.true_before_input=true;return;}
   if(e)t.first_true_at=performance.now();
  };
  // Chromium may scroll on the compositor before the main-thread wheel event,
  // so upward travel is measured from the position at request.
  let wheelSeen=false;const settledAt=()=>t.first_true_at===null;
  const wheelInput=e=>{
   if(!e.isTrusted){if(t.input_at!==null&&settledAt())t.mixed_synthetic=true;else t.ignored_events++;return;}
   if(t.request_at===null||e.timeStamp<t.request_at){t.ignored_events++;return;}
   wheelSeen=true;
   if(t.input_at!==null){if(settledAt())t.intervening_inputs++;return;}
   if(!e.composedPath().includes(el)||!(e.deltaY<0)){t.intervening_inputs++;return;}
   // The event timestamp includes time queued before the main thread handles the wheel.
   Object.assign(t,{expected_at_input:truth(),input_at:e.timeStamp,is_trusted:true,target_match:true,
    input_event:e.type,wheel_delta_y:e.deltaY,wheel_delta_mode:e.deltaMode,scroll_at_input:el.scrollTop});
  };
  const otherInput=e=>{if(e.isTrusted&&t.input_at!==null&&settledAt())t.intervening_inputs++;};
  // Scroll does not bubble or cross the shadow boundary: watch both trees in capture.
  const scrolled=e=>{
   if(t.input_at===null||!settledAt())return;
   if(!e.isTrusted){t.mixed_synthetic=true;return;}
   if(e.target!==el)t.other_scrolls++;
  };
  const others=['pointerdown','mousedown','touchstart','keydown'];
  const on=(node,type,fn)=>node.addEventListener(type,fn,{capture:true,passive:true});
  const off=(node,type,fn)=>node.removeEventListener(type,fn,true);
  on(document,'wheel',wheelInput);for(const type of others)on(document,type,otherInput);
  on(rootNode,'scroll',scrolled);if(rootNode!==document)on(document,'scroll',scrolled);
  observeOwnHandler=(id,event)=>{
   const native=event?.nativeEvent??event;
   if(id!==control_id+'#onScroll'||t.input_at===null||!native?.isTrusted||native.type!=='scroll'||
      native.target!==el||event.currentTarget!==el)return;
   const top=el.scrollTop;
   if(t.own_scrolls.length<40)t.own_scrolls.push({at:performance.now(),scroll_top:top,anchor_top:opts.anchor?.()??null,revealed:truth()});
   // Credit only travel the wheel itself can explain: above the request position, at most its delta.
   if(!t.handler_fired&&top<t.scroll_from&&top>=t.scroll_from+t.wheel_delta_y-1){t.handler_fired=true;t.handler_at=performance.now();t.handler_event='scroll';t.scroll_at_handler=top;}
  };
  const obs=new MutationObserver(sample);obs.observe(shadow,{subtree:true,childList:true,attributes:true,characterData:true});
  let polling=true;const poll=()=>{if(!polling)return;sample();requestAnimationFrame(poll);};
  let stopped=false;t.stop=()=>{if(stopped)return;stopped=true;polling=false;obs.disconnect();observeOwnHandler=undefined;
   off(document,'wheel',wheelInput);for(const type of others)off(document,type,otherInput);
   off(rootNode,'scroll',scrolled);if(rootNode!==document)off(document,'scroll',scrolled);};
  const target=opts.retarget||el;
  try{
   sample();requestAnimationFrame(poll);
   if(opts.selftest)el.dispatchEvent(new WheelEvent('wheel',{deltaY:-120,bubbles:true,composed:true}));
   opts.scripted?.();
   window.__anNamedReply=null;target.setAttribute('data-an-named-target',String(seq));
   t.scroll_from=el.scrollTop;t.request_at=performance.now();
   window.__anNamedRequest={seq,action_id:record.id,control_id,vector:t.vector,wheel:{deltaY:opts.deltaY}};
   const end=performance.now()+5000;while(window.__anNamedReply?.seq!==seq&&performance.now()<end)await pause(5);
   const reply=window.__anNamedReply?.seq===seq?window.__anNamedReply:null;
   t.ack_at=reply?performance.now():null;t.dispatch_ok=!!reply?.ok;t.dispatch_error=reply?reply.error||null:'no driver acknowledgement within 5 s';
   // The driver acknowledges once Chromium accepted the wheel; its event may land just after.
   if(t.dispatch_ok){const by=performance.now()+1000;while(!wheelSeen&&performance.now()<by)await pause(5);}
  }finally{
   window.__anNamedRequest=null;window.__anNamedReply=null;target.removeAttribute('data-an-named-target');
  }
  if(!t.dispatch_ok||t.input_at===null){t.stop();delete t.stop;t.status='executed-fail';
   t.reason=!t.dispatch_ok?'driver dispatch failed: '+t.dispatch_error:'no matching trusted upward wheel on the exact scroller';
   if(opts.expectFailure)return;globalThis.__anNamedStop=true;throw Error('named wheel stopped the cell at '+record.id+' (seq '+seq+'): '+t.reason);}
 };
 const namedDispatch=async(action,record,expected,opts={})=>{
  if(!named){action();return;}
  const text=opts.text,fieldID=text?.el.getAttribute('data-an-control');
  const editable=text?.el.matches('textarea,input:is([type="text"],[type="search"],[type="number"],[type="url"],[type="email"],[type="tel"],:not([type]))');
  const edit=editable&&fieldID&&(opts.selftest||textHandler.test(fieldID))?text:null;
  const select=opts.select?.el.matches('select:not([multiple])')&&
   (opts.selftest||selectHandler.test(opts.select.el.getAttribute('data-an-control')||''))?opts.select:null;
  const calendar=text?.calendar&&fieldID&&textHandler.test(fieldID)&&
   text.el.matches('input[type="date"],input[type="time"]')?text:null;
  const field=edit||select||calendar;
  const real=HTMLElement.prototype.click,picked=[],log=globalThis.__anFiredLog,firedAt=globalThis.__anFiredAt,before={fired:log.length,api:reports.apiCalls.length};
  const bubble=opts.context,context=bubble?.closest('[data-an-control*="onContextMenu"]');
  if(!field&&!context){
   HTMLElement.prototype.click=function(){picked.push(this);};
   try{action();}finally{HTMLElement.prototype.click=real;}
  }
  const mixed=log.length!==before.fired||reports.apiCalls.length!==before.api;
  const twice=opts.double&&picked.length===2&&picked[0]===picked[1];
  const el=field?.el||context||(picked.length===1||twice?picked[0]:null),control_id=el?.getAttribute('data-an-control')||null;
  const t=record.trusted={assertion_kind:'named-expectation',action_id:record.id,vector:p1||'baseline',expected:record.expected,state_path:suite+'/'+(p1||'baseline')+'/'+record.id,control_id,picked:picked.length,mixed_synthetic:mixed,seq:null,dispatch_ok:null,dispatch_error:null,predicate_error:null,expected_at_input:null,true_before_input:false,is_trusted:false,target_match:false,input_event:null,input_at:null,request_at:null,ack_at:null,first_true_at:null,visible_at:null,input_to_visible_ms:null,request_to_visible_ms:null,handler_fired:false,handler_at:null,ignored_events:0,status:'unbound'};
  if(!control_id||mixed){t.reason=text?.calendar?'calendar field has no own tagged change handler':opts.select?'native select has no own tagged change handler':text?'text field has no supported native text input with its own tagged edit handler':mixed?'action had synthetic side effects besides the click':picked.length>1?'ambiguous: several elements clicked':picked.length?'clicked element has no own data-an-control (a wrapper tag does not count)':'action is not an element click';for(const p of picked)real.call(p);return;}
  if(edit)Object.assign(t,{assertion_kind:'named-text',edit_at:null,field_visible:false,field_matches:false,intervening_inputs:0});
  if(calendar)Object.assign(t,{assertion_kind:'named-calendar',calendar_type:el.type,
   calendar_from:el.value,calendar_value:calendar.value,calendar_to:null,change_at:null,calendar_handler_event:null,
   trusted_change:false,calendar_event:null,field_visible:false,field_matches:false,intervening_inputs:0});
  const keys=select?selectKeys(el,select.value):null;
  let chosenOption;
  if(select)Object.assign(t,{assertion_kind:'named-select',change_at:null,trusted_change:false,
   selected_from:el.value,selected_at_input:null,selected_value:select.value,selected_to:null,
   field_visible:false,field_matches:false,intervening_inputs:0});
  // One page-wide request identity across vectors; the driver answers each exact seq.
  const seq=globalThis.__anNamedSeq=(globalThis.__anNamedSeq||0)+1;t.seq=seq;t.fired_from=log.length;
  if(!timeline&&/\/Menu\.Trigger\//.test(control_id))timelineStart(seq,el);
  const prim=(opts.primitives||PRIMITIVES)[control_id]||null,rootNode=el.getRootNode();let own=null,transitionState=null,nextState=null;
  if(prim){
   // Separate evidence kind: no tagged handler exists; the shipped primitive's own state is the proof.
   const openSet=()=>new Set([...rootNode.querySelectorAll(POPUPS)].filter(p=>p.hasAttribute('data-open')&&!p.hidden));
   const pre=openSet(),owner=prim.kind==='close'?el.closest('[role="dialog"],[role="alertdialog"]'):null;
   Object.assign(t,{assertion_kind:'primitive-'+prim.kind,primitive:prim.primitive,primitive_kind:prim.kind,own_at_input:null,owned_popup_role:null,owned_popup_preexisting:null,intervening_inputs:0,unrelated_changes:null,preexisting_open:pre.size});
   if(prim.kind==='open'){
    t.primitive_binding_ok=el.getAttribute('aria-haspopup')===prim.haspopup;
    const popupOf=()=>{const id=el.getAttribute('aria-controls');return id&&rootNode.getElementById?rootNode.getElementById(id):null;};
    own=()=>{if(el.getAttribute('aria-expanded')!=='true'||!el.hasAttribute('data-popup-open'))return false;const p=popupOf();if(!p||!p.isConnected||p.getAttribute('role')!==prim.role||!p.hasAttribute('data-open')||p.hidden)return false;t.owned_popup_role=p.getAttribute('role');t.owned_popup_preexisting=pre.has(p);return !pre.has(p);};
    t.unrelatedAt=()=>{const now=openSet(),p=popupOf();return [...now].filter(x=>x!==p&&!pre.has(x)).length+[...pre].filter(x=>!now.has(x)).length;};
   }else if(prim.kind==='select'||prim.kind==='disclose'||prim.kind==='toggle'){
    if(prim.kind==='toggle'){
     const box=el.tagName==='SUMMARY'&&el.parentElement?.tagName==='DETAILS'?el.parentElement:null;
     const others=[...rootNode.querySelectorAll('details')].filter(d=>d!==box),was=others.map(d=>d.open);
     transitionState=()=>box?.isConnected&&box.firstElementChild===el?(box.open?'expanded':'collapsed'):null;
     t.owned_popup_role='details';
     t.unrelatedAt=()=>others.filter((d,i)=>d.open!==was[i]).length;
    }else if(prim.kind==='select'){
     const input=el.nextElementSibling,group=el.closest('[role="radiogroup"]');
     transitionState=()=>radioState(el,input,group);
    }else{
     const disclosure=el.parentElement,previousPanel=el.getAttribute('aria-expanded')==='true'?el.nextElementSibling:null;
     const alreadyOpen=new Set(rootNode.querySelectorAll('div[data-open]'));
     transitionState=()=>{
      const state=disclosureState(el,disclosure,previousPanel);
      return state==='expanded'&&!previousPanel&&alreadyOpen.has(el.nextElementSibling)?null:state;
     };
    }
    const from=transitionState();
    nextState=prim.kind==='select'?'checked':from==='collapsed'?'expanded':'collapsed';
    t.primitive_binding_ok=prim.kind==='select'?from==='unchecked':from!==null;
    Object.assign(t,{primitive_from:from,primitive_at_input:null,primitive_to:null});
    own=()=>transitionState()===nextState&&shown(el);
    t.unrelatedAt??=()=>{const now=openSet();return [...pre].filter(p=>!now.has(p)).length+[...now].filter(p=>!pre.has(p)).length;};
   }else{
    t.primitive_binding_ok=!!owner&&pre.has(owner);t.owned_popup_role=owner?.getAttribute('role')||null;
    own=()=>!owner.isConnected||owner.hidden||!owner.hasAttribute('data-open')&&owner.hasAttribute('data-closed');
    t.unrelatedAt=()=>{const now=openSet();return [...pre].filter(x=>x!==owner&&!now.has(x)).length+[...now].filter(x=>!pre.has(x)).length;};
   }
   if(!t.primitive_binding_ok)own=()=>false;
  }
  const ownTruth=()=>{if(!own)return true;try{return own();}catch(e){t.predicate_error??='own-state: '+String(e?.message||e).slice(0,280);return false;}};
  const truth=()=>{try{return !!expected();}catch(e){t.predicate_error??=String(e?.message||e).slice(0,300);return false;}};
  // Before input any truth (app predicate, or the primitive's own state) fails; after it both must hold.
  const sample=()=>{
   if(t.first_true_at!==null)return;
   const e=truth(),o=own?ownTruth():e;
   if(t.input_at===null){if(e||own&&o)t.true_before_input=true;return;}
   if(!e||!o)return;
   if(edit){
    if(t.edit_at===null||el.value!==edit.value||!visibleField(el))return;
    t.field_visible=true;t.field_matches=true;
   }
   if(calendar){
    if(t.change_at===null||el.value!==calendar.value||!visibleField(el))return;
    t.calendar_to=el.value;t.field_visible=true;t.field_matches=true;
   }
   if(select){
    if(t.change_at===null||el.value!==select.value||!el.selectedOptions[0]?.label.trim()||!visibleField(el))return;
    // One native selection can identify both the handler and the actual
    // option. A replaced node with the same value only proves the field.
    if(chosenOption&&chosenOption===el.selectedOptions[0]&&chosenOption.closest('select')===el){
     t.option_visible=chosenOption.getAttribute('data-an-control');
     t.option_value=chosenOption.value;
    }
    t.selected_to=el.value;t.field_visible=true;t.field_matches=true;
   }
   t.first_true_at=performance.now();if(transitionState)t.primitive_to=nextState;if(own)t.unrelated_changes=t.unrelatedAt();
  };
  sample();const obs=new MutationObserver(sample);obs.observe(shadow,{subtree:true,childList:true,attributes:true,characterData:true});active.observers++;
  let polling=true;const poll=()=>{if(!polling)return;sample();requestAnimationFrame(poll);};requestAnimationFrame(poll);
  // Trusted input after the matching one and before the first own transition counts as intervening.
  const types=calendar?['keydown','keyup','pointerdown','input','change']:select?['keydown','pointerdown','input','change']:edit?['beforeinput','input']:['pointerdown','mousedown','touchstart','keydown'],after=e=>{if(!own||!e.isTrusted||t.input_at===null||t.first_true_at!==null||e.timeStamp<t.input_ts)return;if(!e.composedPath().includes(el)||e.type===t.input_event&&e.timeStamp>t.input_ts)t.intervening_inputs++;};
  const eventRoot=type=>(select||calendar)&&['input','change'].includes(type)?rootNode:document;
  if(!field)for(const type of types){document.addEventListener(type,after,true);active.listeners++;}
  let stopped=false;t.stop=()=>{if(stopped)return;stopped=true;polling=false;obs.disconnect();active.observers--;for(const type of types){eventRoot(type).removeEventListener(type,field?listen:after,true);active.listeners--;}};
  // The visible control for a visually hidden choice is its label. Start the
  // clock there, but require the browser's trusted click on that exact input,
  // plus its tagged handler and the same visible predicate as direct clicks.
  const labelTarget=el.matches('input.sr-only:is([type="radio"],[type="checkbox"])')&&el.closest('label');
  const viaLabel=labelTarget?.control===el,hit=context?bubble:viaLabel?labelTarget:el;
  const forwarded=e=>{
   if(e.isTrusted&&e.target===el&&t.input_at!==null&&hit.control===el){
    t.target_match=true;t.label_activation_at=performance.now();
   }
  };
  if(viaLabel){t.label_activation_at=null;el.addEventListener('click',forwarded,true);active.listeners++;}
  // A submit button may live outside its form. Follow the browser's
  // association and require that form's own handler with this submitter.
  const form=el.matches('button[type="submit"]')&&el.form;
  const ownerId=form&&form.getAttribute('data-an-control');
  const submit=ownerId&&/\/form\/(?:[^#]*,)?onSubmit(?=[,#])/.test(ownerId);
  const activation=e=>{
   if(e.isTrusted&&e.composedPath().includes(el)&&t.input_at!==null&&el.form===form)t.activation_at=performance.now();
  };
  // The driver may hover a picker or focus Earlier messages before pressing.
  // Only the subsequent click can count as activation.
  const preludesClick=/[\/,]onClick(?=[,#])/.test(control_id)&&/[\/,]on(?:MouseMove|PointerEnter|Focus)(?=[,#])/.test(control_id);
  const grid=control_id==='agentnet:internal/ui/web/src/features/Emoji.tsx#EmojiCell/button/#1';
  const pictureClick=/^agentnet:internal\/ui\/static\/pictures\.mjs#openPictureEditor\/(less|more|reset|cancel|accept)\/onClick#1$/.test(control_id);
  // The viewer handles presses, drag and zoom on the same element. Only
  // its trusted double-click can prove zoom, never the first pointerdown.
  const doubleClick=twice&&/[/,]onDoubleClick(?=[,#])/.test(control_id);
  const exactClick=!field&&!submit&&(context||doubleClick||preludesClick||grid||pictureClick);
  const activationType=context?'contextmenu':doubleClick?'dblclick':'click';
  const handlerName=context?'onContextMenu':doubleClick?'onDoubleClick':'onClick';
  let pressed;
  const captureClick=e=>{
   if(t.input_at!==null&&e.isTrusted&&e.composedPath().includes(hit)&&(!context||e.button===2)&&(!doubleClick||e.button===0&&e.detail===2)){
    pressed=e;t.activation_at=performance.now();t.activation_type=e.type;
   }
  };
  if(exactClick){
   el.addEventListener(activationType,captureClick,true);active.listeners++;
   // frimousse 0.4.0 forwards its gridcell's click through Picker.Root.
   const picker='agentnet:internal/ui/web/src/features/Emoji.tsx#keys/Picker.Root/onEmojiSelect,onKeyDown#1';
   const glyph=grid&&el.matches('button[role=gridcell][frimousse-emoji]')&&el.closest('[data-an-control="'+picker+'"]')&&el.textContent.trim();
   observeOwnHandler=(id,event)=>{
    if(!pressed?.eventPhase)return;
    if(grid?glyph&&id===picker+'#onEmojiSelect'&&event?.emoji?.replace('recent:','')===glyph:
       id===control_id+'#'+handlerName&&(event?.nativeEvent??event)===pressed&&event.currentTarget===el){
     t.activation_handler=id;t.handler_fired=true;t.handler_at??=performance.now();
    }
   };
  }
  if(submit){
   Object.assign(t,{assertion_kind:'named-submit',form_id:ownerId,activation_at:null,trusted_submit:false});
   el.addEventListener('click',activation,true);active.listeners++;
   observeOwnHandler=(id,event)=>{
    const native=event?.nativeEvent??event;
    if(id===ownerId+'#onSubmit'&&native?.type==='submit'&&native.isTrusted&&event.currentTarget===form&&
       native.target===form&&native.submitter===el&&el.form===form&&t.activation_at!==null){
     t.trusted_submit=true;t.handler_fired=true;t.handler_at??=performance.now();
    }
   };
  }
  // Correlate the owning handler with the same browser event, even when another
  // instance of the control shares its inventory ID.
  let fieldEvent;
  const editType=edit?.value===''?'deleteContentBackward':'insertText';
  // Chromium dispatches one beforeinput with the entire replacement, then
  // an input for each line and separator. All carry the final field value.
  const fragments=edit?.value?.includes('\n')?edit.value.split(/(\n)/):null;
  let fragment=0;
  if(field)observeOwnHandler=(id,event)=>{
   const native=event?.nativeEvent??event;
   if(fieldEvent&&native===fieldEvent&&event.currentTarget===el&&
      (id===control_id+'#onChange'||edit&&(id===control_id||id===control_id+'#onInput'))){
    t.handler_fired=true;t.handler_at??=performance.now();
    if(calendar)t.calendar_handler_event??=native.type;
   }
  };
  const exactSelect=e=>e.isTrusted&&e.composedPath()[0]===el&&
   rootNode.activeElement===el&&!el.matches(':disabled')&&visibleField(el);
  // A day-only increment can keep the rest of the date in range throughout.
  const calendarKeys=!calendar?null:el.type==='date'?
   (el.value.slice(0,8)===calendar.value.slice(0,8)&&Number(calendar.value.slice(8))-Number(el.value.slice(8))===1?
    ['ArrowRight','ArrowUp']:[...calendar.value.slice(5).replace('-','')+calendar.value.slice(0,4)]):
   [...String(Number(calendar.value.slice(0,2))%12||12).padStart(2,'0')+calendar.value.slice(3,5)+
    (Number(calendar.value.slice(0,2))<12?'a':'p')];
  let nextKey=0,calendarKey=null,calendarCompanion=null;
  const listen=e=>{
   const at=performance.now();
   if(calendar){
    const exact=exactSelect(e);
    if(!e.isTrusted&&['input','change'].includes(e.type))t.mixed_synthetic=true;
    if(t.request_at===null||e.timeStamp<t.request_at){t.ignored_events++;return;}
    if(exact&&e.type==='keydown'&&!e.repeat&&calendarKey===null&&e.key===calendarKeys[nextKey]&&
       (nextKey>0||el.value===t.calendar_from&&el.value!==calendar.value)){
     calendarKey=e.key;nextKey++;
     if(t.input_at===null){
      t.expected_at_input=truth();t.input_at=at;t.input_ts=e.timeStamp;
      t.is_trusted=true;t.target_match=true;t.input_event=e.type;
     }else if(t.change_at!==null)t.intervening_inputs++;
    }else if(exact&&e.type==='keyup'&&e.key===calendarKey){
     calendarKey=null;calendarCompanion=null;
    }else if(calendarKey!==null&&e.isTrusted&&e.type==='change'&&
             e.composedPath()[0]===el&&calendarCompanion===el.value){
     // Some segments move focus during input. A trailing change on that same
     // edit is redundant. It cannot establish a value or handler by itself here.
     calendarCompanion=null;
    }else if(exact&&calendarKey!==null&&['input','change'].includes(e.type)&&t.change_at===null){
     if(e.type==='input')calendarCompanion=el.value;
     if(el.value===calendar.value){
      fieldEvent=e;t.change_at=at;t.trusted_change=true;t.calendar_event=e.type;
     }
    }else if(t.input_at!==null){
     t.intervening_inputs++;
     if((t.calendar_unexpected??=[]).length<8)t.calendar_unexpected.push({type:e.type,key:e.key,
      exact,trusted:e.isTrusted,same_target:e.composedPath()[0]===el,value:el.value});
    }else t.ignored_events++;
    return;
   }
   if(select){
    if(!e.isTrusted&&['input','change'].includes(e.type))t.mixed_synthetic=true;
    const exact=exactSelect(e);
    if(t.input_at!==null){
     if(e.type==='change'&&exact&&t.change_at===null&&el.value===select.value){
      fieldEvent=e;t.change_at=at;t.trusted_change=true;
      const item=el.selectedOptions[0];
      if(item?.label.trim()&&!item.hidden&&!item.matches(':disabled')&&!item.closest('optgroup[hidden]')){
       chosenOption=item;t.option_at_change=item.getAttribute('data-an-control');
      }
     }else if(e.type==='keydown'&&exact&&(keys[nextKey]==='Space'?' ':keys[nextKey])===e.key){
      nextKey++;
     }else if(e.type!=='input'||!exact||t.change_at!==null||el.value!==select.value){
      t.intervening_inputs++;
     }
     return;
    }
    if(!exact||e.type!=='keydown'||(keys[0]==='Space'?' ':keys[0])!==e.key||
       el.value!==t.selected_from||el.value===select.value){t.ignored_events++;return;}
    nextKey++;t.selected_at_input=el.value;
   }else if(edit){
    const matches=e.isTrusted&&e.composedPath()[0]===el&&e.inputType===editType;
    if(t.input_at!==null){
     if(matches&&e.type==='input'&&el.value===edit.value&&
        (fragments?fragment<fragments.length&&(fragments[fragment]==='\n'?e.data===null:e.data===fragments[fragment]):t.edit_at===null)){
      if(fragments)fragment++;
      if(t.edit_at===null){fieldEvent=e;t.edit_at=performance.now();}
     }
     else {t.intervening_inputs++;if(!e.isTrusted)t.mixed_synthetic=true;}
     return;
    }
    if(!matches||e.type!=='beforeinput'||fragments&&e.data!==edit.value||el.value===edit.value||!visibleField(el)){t.ignored_events++;return;}
   }else{
    if(t.input_at!==null)return;
    if(!e.isTrusted||!e.composedPath().includes(hit)||context&&(e.type!=='pointerdown'||e.button!==2)){t.ignored_events++;return;}
   }
   t.expected_at_input=truth();if(own)t.own_at_input=ownTruth();if(transitionState)t.primitive_at_input=transitionState();t.input_at=field?at:performance.now();t.input_ts=e.timeStamp;t.is_trusted=true;t.target_match=!viaLabel;t.input_event=e.type;
  };
  const target=opts.retarget||hit;for(const type of types){eventRoot(type).addEventListener(type,listen,true);active.listeners++;}
  try{
   // Untrusted negative probes (unrelated target; optionally the exact target) run only in named
   // self-tests: before a real action an untrusted document pointerdown is itself an outside press.
   if(opts.selftest){document.documentElement.dispatchEvent(new Event('pointerdown',{bubbles:true}));if(opts.untrustedOnTarget)el.dispatchEvent(new Event('pointerdown',{bubbles:true,composed:true}));}
   opts.syntheticEdit?.();opts.syntheticSelect?.();
   window.__anNamedReply=null;target.setAttribute('data-an-named-target',String(seq));if(opts.selftest&&opts.intervene)opts.intervene.setAttribute('data-an-named-intervene',String(seq));t.request_at=performance.now();window.__anNamedRequest={seq,context:!!context,double:!!twice,vector:t.vector,action_id:record.id,control_id,intervene:!!(opts.selftest&&opts.intervene),...(edit&&{text:{value:edit.value,focusOnly:!!(opts.selftest&&opts.syntheticEdit)}}),...(select&&{selectKeys:keys}),...(calendar&&{calendar:{keys:calendarKeys,value:calendar.value,type:el.type}})};
   const end=performance.now()+5000;while(window.__anNamedReply?.seq!==seq&&performance.now()<end)await pause(5);
   const reply=window.__anNamedReply?.seq===seq?window.__anNamedReply:null;t.ack_at=reply?performance.now():null;t.dispatch_ok=!!reply?.ok;t.dispatch_error=reply?reply.error||null:'no driver acknowledgement within 5 s';
  }finally{
   if(field||submit||exactClick)observeOwnHandler=undefined;
   if(exactClick){el.removeEventListener(activationType,captureClick,true);active.listeners--;}
   if(submit){el.removeEventListener('click',activation,true);active.listeners--;}
   if(viaLabel){el.removeEventListener('click',forwarded,true);active.listeners--;}
   if(!field)for(const type of types){document.removeEventListener(type,listen,true);active.listeners--;}window.__anNamedRequest=null;window.__anNamedReply=null;target.removeAttribute('data-an-named-target');opts.intervene?.removeAttribute('data-an-named-intervene');if(timeline?.stop&&seq===timeline.startSeq+1){timeline.stop();t.timeline=timeline;}}
  // The owning handler must have run by the driver's completed-input acknowledgement.
  if(fragments)t.complete_multiline_input=fragment===fragments.length;
  if(!field&&!submit&&!exactClick){const i=log.slice(t.fired_from).findIndex(x=>x===control_id||x.startsWith(control_id+'#'));if(i>=0){t.handler_fired=true;t.handler_at=firedAt[t.fired_from+i]??null;}}
  if(calendar&&(!t.dispatch_ok||t.change_at===null)){
   t.stop();delete t.stop;t.status='unbound';
   t.reason=t.dispatch_error||'native keyboard edit did not emit the exact trusted calendar change';
   record.input='synthetic fallback after unqualified native calendar attempt';action();return;
  }
  if(calendar&&(!visibleField(el)||el.value!==calendar.value))t.intervening_inputs++;
  if(!t.dispatch_ok||t.input_at===null){t.stop();delete t.stop;t.status='executed-fail';t.reason=!t.dispatch_ok?'driver dispatch failed: '+t.dispatch_error:'no matching trusted input on the exact target';if(opts.expectFailure)return;globalThis.__anNamedStop=true;throw Error('named dispatch stopped the cell at '+record.id+' (seq '+seq+'): '+t.reason);}
 };
 const namedFinish=(record,visibleAt)=>{
  const t=record.trusted;if(!t||!t.stop)return;t.stop();delete t.stop;
  if(t.assertion_kind==='named-wheel'){
   // Own observed transition only: no fallback visible time.
   const v=t.visible_at=t.first_true_at;t.input_to_visible_ms=v===null?null:v-t.input_at;t.request_to_visible_ms=v===null?null:v-t.request_at;
   record.input='trusted wheel';record.syntheticRequestToVisibleMs=record.feedbackMs;record.feedbackMs=t.input_to_visible_ms;
   const ms=t.input_to_visible_ms,handlerOK=t.handler_fired&&Number.isFinite(t.handler_at)&&t.handler_at>=t.input_at&&v!==null&&t.handler_at<=v;
   const pass=t.predicate_error===null&&t.is_trusted&&t.target_match&&t.dispatch_ok&&!t.mixed_synthetic&&t.expected_at_input===false&&
    !t.true_before_input&&t.intervening_inputs===0&&t.other_scrolls===0&&t.wheel_delta_y<0&&t.wheel_delta_mode===0&&t.request_to_visible_ms<1100&&handlerOK&&t.scroll_at_handler<t.scroll_from&&t.scroll_at_handler>=t.scroll_from+t.wheel_delta_y-1&&ms>=0&&ms<1100;
   t.status=pass?'executed-pass':'executed-fail';
   t.reason=pass?'fresh rows after a trusted upward wheel and the scroller\'s own trusted onScroll':t.predicate_error!==null?'predicate error: '+t.predicate_error:
    t.true_before_input||t.expected_at_input?'expected state true before the matching trusted wheel':t.mixed_synthetic?'scripted wheel or scroll event inside the measured window':
    t.intervening_inputs?'intervening trusted input before the visible change':t.other_scrolls?'another element scrolled inside the measured window':
    t.request_to_visible_ms>=1100?'wheel request took at least 1100 ms':!t.handler_fired?'the scroller\'s own onScroll did not run from an upward trusted scroll':v===null?'fresh rows not observed':!handlerOK?'visible change before the owning onScroll ran':'input-to-visible not under 1100 ms';
   return;
  }
  const text=t.assertion_kind==='named-text',select=t.assertion_kind==='named-select',calendar=t.assertion_kind==='named-calendar',submit=t.assertion_kind==='named-submit',v=t.first_true_at??(text||select||calendar||submit?null:visibleAt);
  t.visible_at=v;t.input_to_visible_ms=v===null?null:v-t.input_at;t.request_to_visible_ms=v===null?null:v-t.request_at;
  record.input='trusted '+t.input_event;record.syntheticRequestToVisibleMs=record.feedbackMs;record.feedbackMs=t.input_to_visible_ms;
  delete t.unrelatedAt;delete t.input_ts;
  if(t.primitive){
   // Primitive rows never borrow a handler event: own-state transition only, with no fallback visible time.
   const ms=t.input_to_visible_ms,base=t.predicate_error===null&&t.is_trusted&&t.target_match&&t.dispatch_ok&&!t.mixed_synthetic&&t.expected_at_input===false&&t.own_at_input===false&&!t.true_before_input;
   const baselineOK=t.primitive_from===undefined||t.primitive_at_input===t.primitive_from;
   const pass=base&&t.primitive_binding_ok===true&&baselineOK&&t.first_true_at!==null&&t.intervening_inputs===0&&(t.primitive_kind==='open'||t.unrelated_changes===0)&&ms>=0&&ms<1100;
   t.status=pass?'executed-pass':'executed-fail';t.reason=pass?'owned '+t.primitive+' state transition after matching trusted input':t.predicate_error!==null?'predicate error: '+t.predicate_error:!t.primitive_binding_ok?'primitive binding not proven on the exact element':t.true_before_input||t.expected_at_input||t.own_at_input?'expected or own state true before the matching trusted input':!baselineOK?'owned primitive baseline differed at input':!base?'trusted input/dispatch invariants failed':t.first_true_at===null?'owned primitive transition not observed':t.intervening_inputs?'intervening trusted input before the owned transition':t.primitive_kind!=='open'&&t.unrelated_changes?'another popup changed in place of the owned one':'input-to-visible not under 1100 ms';
   return;
  }
  const ms=t.input_to_visible_ms,handlerOK=t.handler_fired&&Number.isFinite(t.handler_at)&&t.handler_at>=t.input_at&&t.handler_at<=v&&
   (t.label_activation_at===undefined||Number.isFinite(t.label_activation_at)&&t.label_activation_at>=t.input_at&&t.label_activation_at<=t.handler_at);
  const textOK=!text||Number.isFinite(v)&&t.field_visible&&t.field_matches&&
   t.intervening_inputs===0&&t.complete_multiline_input!==false&&Number.isFinite(t.edit_at)&&t.edit_at>=t.input_at&&t.edit_at<=t.handler_at;
  const selectOK=!(select||calendar)||Number.isFinite(v)&&t.field_visible&&t.field_matches&&t.trusted_change&&
   t.intervening_inputs===0&&Number.isFinite(t.change_at)&&t.change_at>=t.input_at&&t.change_at<=t.handler_at;
  const submitOK=!submit||Number.isFinite(v)&&t.trusted_submit&&Number.isFinite(t.activation_at)&&
   t.input_at<=t.activation_at&&t.activation_at<=t.handler_at&&t.handler_at<=t.ack_at;
  const pass=t.predicate_error===null&&t.is_trusted&&t.target_match&&t.dispatch_ok&&!t.mixed_synthetic&&t.expected_at_input===false&&!t.true_before_input&&handlerOK&&textOK&&selectOK&&submitOK&&ms>=0&&ms<1100;
  t.status=pass?'executed-pass':'executed-fail';t.reason=pass?'explicit local predicate true after matching trusted input and owning handler':t.predicate_error!==null?'predicate error: '+t.predicate_error:t.true_before_input||t.expected_at_input?'expected state true before the matching trusted input':!t.handler_fired?'owning tagged handler did not run by input acknowledgement':!submitOK?'unproven form submission':!textOK?'no exact, uninterrupted visible field edit':!selectOK?'no exact, uninterrupted visible native selection':!handlerOK?'visible change before the owning handler ran':'input-to-visible not under 1100 ms';
 };
 // Self-tests in this real page, with real driver input: pass, untrusted-on-target, true before
 // input, wrong target, visible before handler, and (first vector) a retained dispatch error.
 const namedSelfTests=async()=>{
  const box=document.createElement('div');box.style.cssText='position:fixed;left:0;top:0;z-index:2147483647;display:flex;max-width:100vw;flex-wrap:wrap;gap:4px;background:#fff';shadow.appendChild(box);
  const mk=(id,hidden)=>{const b=document.createElement('button');b.textContent=id;b.setAttribute('data-an-control','agentnet:selftest#'+id);b.style.cssText='width:56px;height:32px'+(hidden?';display:none':'');box.appendChild(b);return b;},out=document.createElement('output');box.appendChild(out);
  const run=async(id,el,expected,opts={})=>{const record={id:'selftest.'+id,expected:id};try{await namedDispatch(()=>opts.text?input(el,opts.text.value):el.click(),record,expected,{...opts,selftest:true});if(opts.settle){const end=performance.now()+opts.settle;while(record.trusted.first_true_at===null&&performance.now()<end)await pause(10);}namedFinish(record,performance.now());}catch(e){if(record.trusted)record.trusted.threw=String(e.message).slice(0,300);}finally{if(record.trusted?.stop){record.trusted.stop();delete record.trusted.stop;}}if(record.trusted){record.trusted.request_cleared=window.__anNamedRequest===null&&!shadow.querySelector('[data-an-named-target]');record.trusted.cleanup_ok=active.listeners===0&&active.observers===0;if(opts.expect)record.trusted.selftest_expect=opts.expect;(reports.namedSelfTests||=[]).push(record.trusted);}return record.trusted;};
  try{
   const pass=mk('pass');pass.addEventListener('click',__anTrack('agentnet:selftest#pass#onClick',()=>{out.textContent='pass';}));await run('pass',pass,()=>out.textContent==='pass',{untrustedOnTarget:true});
   for(const wrongOwner of [false,true]){
    const name=wrongOwner?'picture-wrong-owner':'picture-own-listener';
    const btn=mk(name),owner=wrongOwner?box:btn;
    const id='agentnet:internal/ui/static/pictures.mjs#openPictureEditor/more/onClick#1';
    btn.setAttribute('data-an-control',id);
    owner.onclick=__anTrack(id+'#onClick',()=>{out.textContent=name;});
    const proof=await run(name,btn,()=>out.textContent===name);
    assert(out.textContent===name&&proof.is_trusted&&proof.target_match&&
     proof.handler_fired===!wrongOwner&&proof.status===(wrongOwner?'executed-fail':'executed-pass'),
     'a picture handler must run on the exact clicked button');
    owner.onclick=null;btn.remove();
   }
   const before=mk('before');before.addEventListener('click',__anTrack('agentnet:selftest#before#onClick',()=>{}));await run('before',before,()=>true);
   const wrong=mk('wrong'),other=document.createElement('button');other.textContent='other';other.style.cssText='width:56px;height:32px';box.appendChild(other);wrong.addEventListener('click',__anTrack('agentnet:selftest#wrong#onClick',()=>{out.textContent='wrong';}));await run('wrong',wrong,()=>out.textContent==='wrong',{retarget:other,expectFailure:true});
   const early=mk('early');early.addEventListener('pointerdown',()=>{out.textContent='early';});early.addEventListener('click',__anTrack('agentnet:selftest#early#onClick',()=>{}));await run('early',early,()=>out.textContent==='early');
   const throws=mk('throws');throws.addEventListener('click',__anTrack('agentnet:selftest#throws#onClick',()=>{}));await run('throws',throws,()=>{throw Error('selftest predicate exception');});
   for(const handled of [true,false]){
    const name=handled?'click-after-hover':'hover-only',btn=mk(name),id='agentnet:selftest#'+name+'/button/onMouseMove,onClick#1';
    btn.setAttribute('data-an-control',id);
    const hover=__anTrack(id+'#onMouseMove',()=>{});
    btn.addEventListener('pointerdown',hover);
    const change=()=>{out.textContent=name;};
    btn.addEventListener('click',handled?__anTrack(id+'#onClick',change):change);
    await run(name,btn,()=>out.textContent===name);
    const proof=reports.namedSelfTests.at(-1);
    assert(proof.status===(handled?'executed-pass':'executed-fail')&&proof.handler_fired===handled&&proof.cleanup_ok&&proof.request_cleared,'hover cannot stand in for a click '+name);
    btn.remove();
   }
   const textField=(id,handle)=>{
    const el=document.createElement('input'),tag='agentnet:selftest#'+id;
    el.setAttribute('data-an-control',tag);el.style.cssText='width:80px;height:32px';el.value='initial';box.appendChild(el);
    if(handle)el.addEventListener('input',__anTrack(tag+'#onInput',handle));
    return el;
   };
   const enter=async(id,el,value,expected,opts={})=>run('text-'+id,el,expected,{text:{el,value},expectFailure:true,...opts});
   const passText=textField('text-pass',()=>{out.textContent='edited';});
   const edited=await enter('pass',passText,'replacement',()=>out.textContent==='edited');
   const cleared=await enter('clear',passText,'',()=>passText.value==='');
   const wrongText=textField('text-wrong',()=>{}),sameDefinition=textField('text-wrong',()=>{out.textContent='wrong field';});
   const misdirected=await enter('wrong',wrongText,'replacement',()=>out.textContent==='wrong field',{retarget:sameDefinition});
   const syntheticText=textField('text-synthetic',()=>{out.textContent='synthetic';});
   const forged=await enter('synthetic',syntheticText,'replacement',()=>out.textContent==='synthetic',{syntheticEdit:()=>{
    syntheticText.dispatchEvent(new InputEvent('beforeinput',{bubbles:true,composed:true,inputType:'insertText'}));
    input(syntheticText,'replacement');
   }});
   const noHandler=textField('text-no-handler');
   const unhandled=await enter('no-handler',noHandler,'replacement',()=>noHandler.value==='replacement');
   const staleText=textField('text-stale',()=>{});
   const stale=await enter('stale',staleText,'replacement',()=>true);
   const hiddenText=textField('text-hidden',()=>{hiddenText.hidden=true;});
   const hiddenEdit=await enter('hidden',hiddenText,'replacement',()=>hiddenText.value==='replacement');
   assert([edited,cleared].every(x=>x?.status==='executed-pass')&&
    [misdirected,forged].every(x=>x?.dispatch_ok===true&&x.input_at===null&&x.ignored_events>0)&&
    unhandled?.first_true_at!==null&&!unhandled?.handler_fired&&
    stale?.expected_at_input===true&&stale.true_before_input&&hiddenEdit?.field_visible===false&&
    [misdirected,forged,unhandled,stale,hiddenEdit].every(x=>x?.status==='executed-fail'&&x.cleanup_ok&&x.request_cleared),
    'named text self-tests must prove exact trusted entry and reject synthetic, wrong-target, unhandled, stale and hidden edits');
   const choice=(id,handle)=>{
    const el=document.createElement('select'),tag='agentnet:selftest#'+id;
    el.setAttribute('data-an-control',tag);
    for(const value of ['initial','first','target','last']){
     const opt=new Option(value,value);opt.setAttribute('data-an-control',tag+'-'+value);el.add(opt);
    }
    box.appendChild(el);
    if(handle)el.addEventListener('change',__anTrack(tag+'#onChange',handle));
    return el;
   };
   const choose=(id,el,expected,opts={})=>run('select-'+id,el,expected,
    {select:{el,value:'target'},expectFailure:true,...opts});
   const selected=choice('select-pass',()=>{out.textContent='selected';});
   const changed=await choose('pass',selected,()=>out.textContent==='selected');
   const wrongSelect=choice('select-wrong',()=>{}),otherSelect=choice('select-wrong',()=>{out.textContent='other select';});
   const wrongChoice=await choose('wrong',wrongSelect,()=>out.textContent==='other select',{retarget:otherSelect});
   const fake=choice('select-synthetic',()=>{out.textContent='synthetic select';});
   const forgedChoice=await choose('synthetic',fake,()=>out.textContent==='synthetic select',{syntheticSelect:()=>input(fake,'target')});
   const staleSelect=choice('select-stale',()=>{});
   const staleChoice=await choose('stale',staleSelect,()=>true);
   const hiddenSelect=choice('select-hidden',()=>{hiddenSelect.hidden=true;});
   const hiddenChoice=await choose('hidden',hiddenSelect,()=>hiddenSelect.value==='target');
   const noChangeHandler=choice('select-no-handler');
   const unhandledChoice=await choose('no-handler',noChangeHandler,()=>noChangeHandler.value==='target');
   assert(changed?.status==='executed-pass'&&changed.trusted_change&&changed.selected_to==='target'&&
    changed.option_at_change==='agentnet:selftest#select-pass-target'&&changed.option_visible===changed.option_at_change&&changed.option_value==='target'&&
    wrongChoice?.dispatch_ok&&wrongChoice.input_at===null&&otherSelect.value==='target'&&
    forgedChoice?.mixed_synthetic&&forgedChoice.input_at===null&&fake.value==='target'&&
    staleChoice?.expected_at_input&&staleChoice.true_before_input&&
    hiddenChoice?.trusted_change&&!hiddenChoice.field_visible&&
    unhandledChoice?.trusted_change&&unhandledChoice.field_visible&&!unhandledChoice.handler_fired&&
    [wrongChoice,forgedChoice,staleChoice,hiddenChoice,unhandledChoice].every(x=>x?.status==='executed-fail'&&x.cleanup_ok&&x.request_cleared),
    'named select self-tests require an exact trusted change and reject wrong, synthetic, stale, hidden and unhandled selections');
   // Transient local feedback that is gone before the driver's acknowledgement, through measure.
   const transient=mk('transient');transient.addEventListener('click',__anTrack('agentnet:selftest#transient#onClick',()=>{out.textContent='transient';setTimeout(()=>{out.textContent='';out.dataset.done='1';},0);}));
   await measure('selftest.transient',()=>transient.click(),()=>out.textContent==='transient','transient feedback before acknowledgement',()=>out.dataset.done==='1');{const a=reports.actions.pop();(reports.namedSelfTests||=[]).push({...a.trusted,measured_feedback_ms:a.feedbackMs,completed:a.stateVerified===true});}
   // A visually hidden choice must really activate. A label click alone,
   // even if its handler changes the expected text, cannot stand in for it.
   for(const block of [false,true]){
    const id=block?'label-blocked':'label-choice',lab=document.createElement('label'),choice=document.createElement('input');
    choice.type='radio';choice.className='sr-only';choice.setAttribute('data-an-control','agentnet:selftest#'+id);
    lab.append(choice,id);box.append(lab);
    const mark=__anTrack('agentnet:selftest#'+id+'#onChange',()=>{out.textContent=id;});
    choice.addEventListener('change',mark);
    if(block)lab.addEventListener('click',e=>{e.preventDefault();mark();});
    await run(id,choice,()=>out.textContent===id);
    const proof=reports.namedSelfTests.at(-1);
    assert(proof.status===(block?'executed-fail':'executed-pass')&&proof.target_match===!block&&
      proof.cleanup_ok&&proof.request_cleared,'hidden choice must prove exact browser activation '+id);
    lab.remove();
   }
   // Exact external submitter, another button on the same form and a synthetic submit.
   for(const mode of ['exact','other','synthetic']){
    const id='submit-'+mode,form=document.createElement('form'),button=mk(id),other=document.createElement('button');
    form.id=id;form.dataset.anControl='agentnet:selftest#'+id+'/form/onSubmit#1';
    form.appendChild(other);box.appendChild(form);button.type='submit';button.setAttribute('form',id);
    form.addEventListener('submit',__anTrack(form.dataset.anControl+'#onSubmit',e=>{e.preventDefault();out.textContent=id;}));
    if(mode!=='exact')button.addEventListener('click',e=>{
     e.preventDefault();
     if(mode==='other')form.requestSubmit(other);
     else form.dispatchEvent(new SubmitEvent('submit',{submitter:button,cancelable:true}));
    });
    await run(id,button,()=>out.textContent===id);
    const proof=reports.namedSelfTests.at(-1);
    assert(proof.assertion_kind==='named-submit'&&proof.status===(mode==='exact'?'executed-pass':'executed-fail')&&
      proof.cleanup_ok&&proof.request_cleared,'exact form submitter required '+id+' '+proof.reason);
    button.remove();form.remove();
   }
   // Library-primitive negatives: generic "a menu opened / a dialog closed" predicates hold in each, so only the
   // own-state ownership rule rejects them. Mock handlers are untagged, as the shipped primitives are.
   {const P={};let n=0;const sub=()=>{const d=document.createElement('div');box.appendChild(d);return d;};
    const pop=(c,role,open)=>{const d=document.createElement('div');d.id='an-selftest-pop-'+(++n);d.setAttribute('role',role);if(open)d.setAttribute('data-open','');else d.hidden=true;c.appendChild(d);return d;};
    const trig=(c,id)=>{const b=mk(id);c.appendChild(b);b.setAttribute('aria-haspopup','menu');b.setAttribute('aria-expanded','false');P['agentnet:selftest#'+id]={primitive:'Menu.Trigger',kind:'open',haspopup:'menu',role:'menu'};return b;};
    const openOn=(tr,p)=>{tr.setAttribute('aria-expanded','true');tr.setAttribute('data-popup-open','');tr.setAttribute('aria-controls',p.id);p.hidden=false;p.setAttribute('data-open','');};
    const closeD=d=>{d.removeAttribute('data-open');d.setAttribute('data-closed','');};
    const closer=(c,id,d)=>{const b=mk(id);d.appendChild(b);P['agentnet:selftest#'+id]={primitive:'Dialog.Close',kind:'close'};return b;};
    const anyMenu=c=>()=>!!c.querySelector('[role="menu"][data-open]'),fewerDialogs=(c,k)=>()=>c.querySelectorAll('[role="dialog"][data-open]').length<k;
    const prun=async(id,build,expect,extra={})=>{const c=sub();try{const{el,expected,intervene}=build(c);await run(id,el,expected,{primitives:P,expect,intervene,...extra});
     if(extra.ownedReason){
      const row=reports.namedSelfTests.at(-1);
      assert(row.action_id==='selftest.'+id&&row.is_trusted&&row.dispatch_ok&&row.primitive_binding_ok&&expected(),id+' reached the predicate on the bound target');
      assert(row.status==='executed-'+expect&&row.reason===extra.ownedReason&&row.cleanup_ok&&row.request_cleared,id+' ownership verdict: '+row.reason);
     }
    }finally{c.remove();}};
    await prun('prim-open-pass',c=>{const t=trig(c,'prim-open-pass'),m=pop(c,'menu');t.addEventListener('click',()=>openOn(t,m));return{el:t,expected:anyMenu(c)};},'pass');
    await prun('prim-close-pass',c=>{const d=pop(c,'dialog',true),b=closer(c,'prim-close-pass',d);b.addEventListener('click',()=>closeD(d));return{el:b,expected:fewerDialogs(c,1)};},'pass');
    await prun('prim-wrong-trigger',c=>{const t=trig(c,'prim-wrong-trigger'),t2=trig(c,'prim-wrong-trigger-other'),m=pop(c,'menu');t.addEventListener('click',()=>openOn(t2,m));return{el:t,expected:anyMenu(c)};},'fail');
    await prun('prim-wrong-popup',c=>{const t=trig(c,'prim-wrong-popup'),x=pop(c,'menu',true);t.addEventListener('click',()=>openOn(t,x));return{el:t,expected:()=>t.getAttribute('aria-expanded')==='true'};},'fail');
    await prun('prim-wrong-role',c=>{const t=trig(c,'prim-wrong-role'),x=pop(c,'dialog');t.addEventListener('click',()=>openOn(t,x));return{el:t,expected:()=>t.getAttribute('aria-expanded')==='true'};},'fail');
    await prun('prim-preexisting',c=>{const t=trig(c,'prim-preexisting'),m=pop(c,'menu');openOn(t,m);return{el:t,expected:anyMenu(c)};},'fail');
    await prun('prim-synthetic',c=>{const t=trig(c,'prim-synthetic'),m=pop(c,'menu');t.addEventListener('pointerdown',e=>{if(!e.isTrusted)openOn(t,m);});return{el:t,expected:anyMenu(c)};},'fail',{untrustedOnTarget:true});
    await prun('prim-early-unrelated',c=>{const t=trig(c,'prim-early-unrelated'),u=trig(c,'prim-early-unrelated-other');pop(c,'menu');const um=pop(c,'menu');t.addEventListener('pointerdown',()=>openOn(u,um));return{el:t,expected:anyMenu(c)};},'fail');
    await prun('prim-close-wrong',c=>{const d1=pop(c,'dialog',true),d2=pop(c,'dialog',true),b=closer(c,'prim-close-wrong',d1);b.addEventListener('click',()=>closeD(d2));return{el:b,expected:fewerDialogs(c,2)};},'fail');
    await prun('prim-intervening',c=>{const t=trig(c,'prim-intervening'),m=pop(c,'menu'),o=document.createElement('button');o.textContent='other';o.style.cssText='width:56px;height:32px';c.appendChild(o);t.addEventListener('click',()=>setTimeout(()=>openOn(t,m),300));return{el:t,expected:anyMenu(c),intervene:o};},'fail',{settle:1000});
    const det=(c,id)=>{const d=document.createElement('details'),s=document.createElement('summary');s.textContent=id;s.setAttribute('data-an-control','agentnet:selftest#'+id);s.style.cssText='display:block;width:120px;height:32px';d.appendChild(s);d.appendChild(document.createElement('p')).textContent='x';c.appendChild(d);P['agentnet:selftest#'+id]={primitive:'details/summary',kind:'toggle'};return{d,s};};
    await prun('prim-toggle-pass',c=>{const{d,s}=det(c,'prim-toggle-pass');return{el:s,expected:()=>d.open};},'pass');
    await prun('prim-toggle-close',c=>{const{d,s}=det(c,'prim-toggle-close');d.open=true;return{el:s,expected:()=>!d.open};},'pass');
    await prun('prim-toggle-wrong',c=>{const{s}=det(c,'prim-toggle-wrong'),o=document.createElement('details');c.appendChild(o);s.addEventListener('click',e=>{e.preventDefault();o.open=true;});return{el:s,expected:()=>o.open};},'fail');
    const missing={ownedReason:'owned primitive transition not observed'};
    const radio=(c,id)=>{
     const label=document.createElement('label'),el=document.createElement('span'),input=document.createElement('input');
     el.setAttribute('data-an-control','agentnet:selftest#'+id);el.setAttribute('role','radio');el.textContent='Radio';
     el.style.cssText='display:block;width:64px;height:32px';input.type='radio';input.hidden=true;input.setAttribute('aria-hidden','true');
     label.append(el,input);c.setAttribute('role','radiogroup');c.append(label);
     // Like Radio.Root, suppress the label's default activation of the hidden input.
     el.addEventListener('click',e=>e.preventDefault());
     P['agentnet:selftest#'+id]={primitive:'Radio.Root',kind:'select'};
     const mark=checked=>{el.setAttribute('aria-checked',String(checked));el.toggleAttribute('data-checked',checked);el.toggleAttribute('data-unchecked',!checked);};
     mark(false);
     return{el,mark,select:()=>{input.checked=true;mark(true);}};
    };
    await prun('prim-radio-neighbor',c=>{
     const target=radio(c,'prim-radio-neighbor'),other=radio(c,'prim-radio-other');
     target.el.addEventListener('click',other.select);
     return{el:target.el,expected:()=>other.el.getAttribute('aria-checked')==='true'};
    },'fail',missing);
    await prun('prim-radio-aria-only',c=>{
     const target=radio(c,'prim-radio-aria-only');
     target.el.addEventListener('click',()=>target.mark(true));
     return{el:target.el,expected:()=>target.el.getAttribute('aria-checked')==='true'};
    },'fail',missing);
    await prun('prim-radio-wrong-label',c=>{
     const target=radio(c,'prim-radio-wrong-label'),other=radio(c,'prim-radio-other-label');
     const otherInput=other.el.nextElementSibling;
     otherInput.id='prim-radio-foreign-input';
     target.el.addEventListener('click',()=>{
      target.el.closest('label').htmlFor=otherInput.id;
      target.select();
     });
     return{el:target.el,expected:()=>target.el.getAttribute('aria-checked')==='true'};
    },'fail',missing);
    await prun('prim-radio-synthetic',c=>{
     const target=radio(c,'prim-radio-synthetic');
     target.el.addEventListener('pointerdown',e=>{if(!e.isTrusted)target.select();});
     return{el:target.el,expected:()=>target.el.getAttribute('aria-checked')==='true'};
    },'fail',{untrustedOnTarget:true,ownedReason:'expected or own state true before the matching trusted input'});
    const disclosure=(c,id)=>{
     const owner=document.createElement('div'),el=mk(id),panel=document.createElement('div');
     owner.append(el);c.append(owner);panel.id='an-selftest-panel-'+(++n);panel.textContent='Panel';
     P['agentnet:selftest#'+id]={primitive:'Collapsible.Trigger',kind:'disclose'};
     const mark=(open,link=panel.id)=>{
      el.setAttribute('aria-expanded',String(open));el.toggleAttribute('data-panel-open',open);
      owner.toggleAttribute('data-open',open);owner.toggleAttribute('data-closed',!open);
      if(open)el.setAttribute('aria-controls',link);else el.removeAttribute('aria-controls');
     };
     const expand=()=>{panel.setAttribute('data-open','');owner.append(panel);mark(true);};
     mark(false);
     return{el,mark,expand,collapse:()=>{panel.remove();mark(false);},panel};
    };
    await prun('prim-disclosure-wrong-panel',c=>{
     const target=disclosure(c,'prim-disclosure-wrong-panel'),other=disclosure(c,'prim-disclosure-other-panel');
     target.el.addEventListener('click',()=>{other.expand();target.mark(true,other.panel.id);});
     return{el:target.el,expected:()=>target.el.getAttribute('aria-expanded')==='true'};
    },'fail',missing);
    await prun('prim-disclosure-wrong-collapse',c=>{
     const target=disclosure(c,'prim-disclosure-wrong-collapse'),other=disclosure(c,'prim-disclosure-other-collapse');
     target.expand();other.expand();
     target.el.addEventListener('click',()=>{other.collapse();target.mark(false);});
     return{el:target.el,expected:()=>target.el.getAttribute('aria-expanded')==='false'};
    },'fail',missing);
    await prun('prim-throws',c=>{const t=trig(c,'prim-throws'),m=pop(c,'menu');t.addEventListener('click',()=>openOn(t,m));return{el:t,expected:()=>{throw Error('selftest primitive predicate exception');}};},'fail');
   }
   // Wheel kind (Chromium driver, history suite only): pass despite an untrusted
   // wheel on the target; a scripted scroll plus untrusted wheel while the real
   // wheel lands on another scroller; a trusted scroll with no tagged own
   // handler; and a real wheel on a pane that cannot scroll up, whose own
   // handler is reached only by a dispatched scroll event.
   if(query.get('namedWheel')==='1'&&suite==='history'){
    const pane=id=>{const d=document.createElement('div'),inner=document.createElement('div');d.style.cssText='width:56px;height:32px;overflow-y:auto';inner.style.height='400px';d.append(inner);d.setAttribute('data-an-control','agentnet:selftest#'+id+'/div/onWheel,onScroll#1');box.appendChild(d);d.scrollTop=300;return d;};
    const wheelRun=async(id,el,opts={})=>{const record={id:'selftest.'+id,expected:id};try{await namedWheelDispatch(record,()=>out.textContent===id,{el,deltaY:-120,selftest:true,...opts});const end=performance.now()+1200;while(record.trusted.stop&&record.trusted.first_true_at===null&&performance.now()<end)await pause(10);namedFinish(record,performance.now());}catch(e){if(record.trusted)record.trusted.threw=String(e.message).slice(0,300);}finally{if(record.trusted?.stop){record.trusted.stop();delete record.trusted.stop;}}
     const t=record.trusted;t.request_cleared=window.__anNamedRequest===null&&!shadow.querySelector('[data-an-named-target]');t.cleanup_ok=observeOwnHandler===undefined;(reports.namedSelfTests||=[]).push(t);return t;};
    const own=(el,id)=>el.addEventListener('scroll',__anTrack(el.getAttribute('data-an-control')+'#onScroll',()=>{if(el.scrollTop<300)out.textContent=id;}));
    const good=pane('wheel-pass'),other=pane('wheel-other'),scripted=pane('wheel-scripted'),bare=pane('wheel-unhandled'),stuck=pane('wheel-dispatched');
    stuck.style.overscrollBehavior='contain';stuck.scrollTop=0;
    stuck.addEventListener('scroll',__anTrack(stuck.getAttribute('data-an-control')+'#onScroll',e=>{if(!e.isTrusted)out.textContent='wheel-dispatched';}));
    stuck.addEventListener('wheel',e=>{if(e.isTrusted)stuck.dispatchEvent(new Event('scroll'));},{passive:true});
    own(good,'wheel-pass');own(scripted,'wheel-scripted');bare.addEventListener('scroll',()=>{if(bare.scrollTop<300)out.textContent='wheel-unhandled';});
    await frame();await frame();
    const pass=await wheelRun('wheel-pass',good);
    const forged=await wheelRun('wheel-scripted',scripted,{retarget:other,expectFailure:true,scripted:()=>{scripted.scrollTop=250;}});
    const unhandled=await wheelRun('wheel-unhandled',bare);
    const dispatched=await wheelRun('wheel-dispatched',stuck);
    assert(pass.status==='executed-pass'&&pass.ignored_events>=1&&pass.handler_fired&&pass.cleanup_ok&&pass.request_cleared&&
     forged.status==='executed-fail'&&forged.input_at===null&&!forged.handler_fired&&forged.cleanup_ok&&
     unhandled.status==='executed-fail'&&!unhandled.handler_fired&&unhandled.cleanup_ok&&
     dispatched.status==='executed-fail'&&dispatched.input_at!==null&&dispatched.mixed_synthetic&&!dispatched.handler_fired&&dispatched.cleanup_ok,
     'named wheel self-tests require a trusted wheel on the exact scroller and its own onScroll; scripted scroll, untrusted wheel and other scrollers never qualify');
    for(const d of [good,other,scripted,bare,stuck])d.remove();
   }
   // Exact-reply predicate negatives (no input): wrong sender, prefix body, two chips, and duplicate first lines.
   {const chipBox=(who,line)=>{const d=document.createElement('div'),i=document.createElement('div'),t=document.createElement('p'),b=document.createElement('p');t.textContent=who;b.textContent=line;i.append(t,b);d.append(i);return d;};
    const box2=(...c)=>{const d=document.createElement('div');d.append(...c);return d;},exp={who:'yourself',line:'Retained message 400'};
    const cases=[['reply-identity-pass',box2(chipBox('Replying to yourself','Retained message 400')),true],['reply-identity-wrong-sender',box2(chipBox('Replying to Vitalii','Retained message 400')),false],['reply-identity-prefix-body',box2(chipBox('Replying to yourself','Retained message 40')),false],['reply-identity-two-chips',box2(chipBox('Replying to yourself','Retained message 400'),chipBox('Answering yourself','Retained message 400')),false]];
    for(const [id,el,want] of cases){const got=!!replyChipFor(el,exp);(reports.predicateSelfTests||=[]).push({id,expect:want,observed:got,ok:got===want});}
    const dup=[{body:'Grouped boundary request'},{body:'Grouped boundary request'},{body:'x'}];(reports.predicateSelfTests||=[]).push({id:'reply-identity-duplicate-line',expect:false,observed:uniqueLine(dup,dup[0]),ok:uniqueLine(dup,dup[0])===false},{id:'reply-identity-unique-line',expect:true,observed:uniqueLine(dup,dup[2]),ok:uniqueLine(dup,dup[2])===true});}
   // A real (non-expected-failure) dispatch failure must throw, stop, and click nothing synthetically.
   if(!globalThis.__anNamedErrorTested){globalThis.__anNamedErrorTested=true;const hidden=mk('error',true);let clicked=false;hidden.addEventListener('click',__anTrack('agentnet:selftest#error#onClick',()=>{clicked=true;}));await run('error',hidden,()=>false);const row=reports.namedSelfTests.at(-1);row.synthetic_click_after_failure=clicked;row.stop_flag=globalThis.__anNamedStop===true;globalThis.__anNamedStop=false;}
  }finally{box.remove();}
 };
 const measure=async(id,action,expected,description,complete=expected,opts={})=>{
  if(query.get('runtimeWide')==='1'){if(await trustedCheckpoint('measure',id))return;}
  window.latencyProgress={active:id,reports};
  if(!opts.contiguousPage||query.get('runtimeWide')==='1')census();
  assert(!expected(),id+' expected visible state already true before input');const record={id,expected:description,input:'synthetic DOM',start:performance.now(),apiStart:reports.apiCalls.length,hostStart:reports.hostCalls?.length||0},gaps=[];performance.mark('latency:'+id+':input');let running=true,last=record.start,rafCount=0;
  const menuFrames=[],menuSamples=[];
  const menuDiagnostic=id==='message.menu-open-0';
  const firstHiddenAncestor=el=>{
   if(!el)return{reason:'missing'};
   if(el.closest('[inert]'))return{reason:'inert'};
   if(el.getAttribute('aria-hidden')==='true')return{reason:'aria-hidden'};
   if(!el.getClientRects().length)return{reason:'no rect'};
   for(let p=el;p&&p.nodeType===1;p=p.parentElement){const s=getComputedStyle(p);if(s.visibility==='hidden'||s.display==='none'||s.opacity==='0')return{reason:'style',tag:p.tagName,class:String(p.className).slice(0,100),opacity:s.opacity,visibility:s.visibility,display:s.display,starting:p.hasAttribute('data-starting-style'),ending:p.hasAttribute('data-ending-style')};}
   return null;
  };
  const sampleMenu=()=>{if(menuSamples.length>=40)return;const details=[...scope().querySelectorAll('button,[role="menuitem"]')].find(b=>label(b)==='Details'),sheet=scope().querySelector('.an-sheet[data-open]');menuSamples.push({t:performance.now()-record.start,timeline:document.timeline?.currentTime??null,rafCount,sheet:!!sheet,starting:sheet?.hasAttribute('data-starting-style')??null,ending:sheet?.hasAttribute('data-ending-style')??null,opacity:sheet?getComputedStyle(sheet).opacity:null,detailsHidden:firstHiddenAncestor(details)});};
  const menuTimer=menuDiagnostic?setInterval(sampleMenu,80):null;
  if(menuDiagnostic)sampleMenu();
  const rememberFrames=entries=>{for(const e of entries){if(menuFrames.length>=12)break;menuFrames.push({start:e.startTime,duration:e.duration,blockingDuration:e.blockingDuration,renderStart:e.renderStart,styleAndLayoutStart:e.styleAndLayoutStart,scripts:Array.from(e.scripts||[]).slice(0,8).map(s=>({duration:s.duration,executionStart:s.executionStart,forcedStyleAndLayoutDuration:s.forcedStyleAndLayoutDuration,invokerType:s.invokerType,source:new URL(s.sourceURL||'',location.href).pathname.slice(0,180),function:String(s.sourceFunctionName||'').slice(0,120),position:s.sourceCharPosition}))});}};
  const menuObserver=typeof PerformanceObserver!=='undefined'&&PerformanceObserver.supportedEntryTypes.includes('long-animation-frame')?new PerformanceObserver(list=>rememberFrames(list.getEntries())):null;
  menuObserver?.observe({type:'long-animation-frame'});
  const watch=()=>{if(!running)return;const now=performance.now();rafCount++;if(record.firstFrameMs===undefined)record.firstFrameMs=now-record.start;gaps.push(now-last);last=now;requestAnimationFrame(watch);};requestAnimationFrame(watch);
  // Separate app/renderer delay from the fixture's own visibility-query cost.
  // Keep the same visible state and under-1100-ms acceptance; these are diagnostics.
  // A brief pending state can end between polls on a busy device; for those
  // predicates only, the observer checks each committed change.
  let seenAt;const mutations=new MutationObserver(list=>{const now=performance.now();if(record.firstMutationMs===undefined)record.firstMutationMs=now-record.start;if(record.firstStructuralMs===undefined&&list.some(m=>m.type!=='attributes'))record.firstStructuralMs=now-record.start;if(expected.brief&&seenAt===undefined){try{if(probe())seenAt=now;}catch{}}});mutations.observe(writeDelay?shadow:root,{subtree:true,childList:true,attributes:true,characterData:true});
  record.feedbackProbeMs=0;record.feedbackProbeMaxMs=0;
  const probe=()=>{const start=performance.now();try{return expected();}finally{const elapsed=performance.now()-start;record.feedbackProbeMs+=elapsed;record.feedbackProbeMaxMs=Math.max(record.feedbackProbeMaxMs,elapsed);}};
  try{if(named&&opts.file)await namedFileDispatch(action,record,opts.fileVisible||expected,opts.file);else if(named&&opts.wheel)await namedWheelDispatch(record,expected,opts.wheel);else await namedDispatch(action,record,expected,opts);record.dispatchMs=performance.now()-record.start;queueMicrotask(()=>{record.microtaskMs=performance.now()-record.start;});
   const trusted=record.trusted,needsObserved=trusted?.primitive||['named-text','named-select','named-wheel'].includes(trusted?.assertion_kind)||trusted?.assertion_kind==='named-calendar'&&trusted.status!=='unbound';
   await until(()=>trusted?.first_true_at!=null||(!needsObserved||trusted.input_at!=null&&performance.now()-trusted.input_at>=1000)&&(seenAt!==undefined||probe()),id+' visible feedback',3000+writeDelay*6);
   {const visibleAt=seenAt??performance.now();record.feedbackMs=trusted?.assertion_kind==='named-file'&&trusted.status==='executed-pass'?trusted.input_to_visible_ms:visibleAt-record.start;if(trusted?.assertion_kind==='named-file'&&trusted.status==='executed-pass')record.input='trusted change';namedFinish(record,visibleAt);}performance.mark('latency:'+id+':feedback');
   if((['named-select','named-wheel'].includes(trusted?.assertion_kind)||trusted?.assertion_kind==='named-calendar'&&trusted.status!=='unbound')&&trusted.status!=='executed-pass')reports.feedbackFailures.push(id+': '+trusted.reason);
   await until(complete,id+' completed visible state',3000+writeDelay*6);record.visibleMs=performance.now()-record.start;await frame();await frame();assert(complete(),id+' state lost before paint opportunity');record.paintMs=performance.now()-record.start;
   if(reports.hostCalls)record.hostResults=reports.hostCalls.slice(record.hostStart).map(c=>({...c,startMs:c.start-record.start,resultMs:c.result===undefined?null:c.result-record.start}));
   record.api=reports.apiCalls.slice(record.apiStart).map(c=>({path:c.path,method:c.method,startMs:c.start-record.start,resultMs:c.result===undefined?null:c.result-record.start,ok:c.ok??null}));
   const writes=record.api.filter(c=>c.method==='write'&&c.resultMs!==null&&c.ok===true),failed=record.api.filter(c=>c.method==='write'&&c.resultMs!==null&&c.ok===false),projections=record.api.filter(c=>(c.path.startsWith('/api/dm?')||p1&&c.path.startsWith('/api/thread?'))&&c.resultMs!==null&&c.ok===true);
   record.durableResultMs=writes.length?Math.max(...writes.map(c=>c.resultMs)):null;record.durableSource=writes.length?'synthetic host API result (not database persistence)':null;
   record.failedResultMs=failed.length?Math.max(...failed.map(c=>c.resultMs)):null;
   if(writeDelay){const started=record.api.filter(c=>c.method==='write');if(started.length)(reports.writeRows||=[]).push({id,writes:started.map(c=>c.path),firstWriteStartMs:Math.min(...started.map(c=>c.startMs)),firstMutationMs:record.firstMutationMs??null,firstStructuralMs:record.firstStructuralMs??null,feedbackMs:record.feedbackMs});}
   record.projectionResultMs=projections.length?Math.max(...projections.map(c=>c.resultMs)):null;
   record.frameMaxMs=Math.max(0,...gaps);record.frameP95Ms=gaps.sort((a,b)=>a-b)[Math.min(gaps.length-1,Math.floor(gaps.length*.95))]||0;
   record.stateVerified=true;record.feedbackBoundPassed=Number.isFinite(record.feedbackMs)&&record.feedbackMs<1100;record.ok=record.feedbackBoundPassed;if(!record.feedbackBoundPassed)reports.feedbackFailures.push(id+' local feedback exceeds owner’s under-1100-ms bound');census();
  }finally{running=false;mutations.disconnect();if(record.trusted?.stop){record.trusted.stop();delete record.trusted.stop;}if(menuDiagnostic){clearInterval(menuTimer);sampleMenu();record.frameMaxMs=Math.max(0,...gaps);const sorted=[...gaps].sort((a,b)=>a-b);record.frameP95Ms=sorted[Math.min(sorted.length-1,Math.floor(sorted.length*.95))]||0;record.rafCount=rafCount;reports.firstMenuVisibility={samples:menuSamples,finalTimeline:document.timeline?.currentTime??null,rafCount,visibility:document.visibilityState};}if(menuObserver){rememberFrames(menuObserver.takeRecords());menuObserver.disconnect();}if(record.feedbackMs>=200||record.visibleMs>=500)record.longAnimationFrames=menuFrames;if(id==='message.menu-open-0'){reports.firstMenuPerformance={longAnimationFrameSupported:!!menuObserver,inputStart:record.start,frames:menuFrames,chunkResources:performance.getEntriesByType('resource').filter(r=>r.name.includes('/m/chunks/')).slice(-12).map(r=>({path:new URL(r.name).pathname,start:r.startTime,duration:r.duration,bytes:r.decodedBodySize}))};}delete record.apiStart;delete record.hostStart;reports.actions.push(record);}
 };
 const measureText=(id,el,value,expected=()=>el.value===value,description,complete=expected)=>{
  const select=el instanceof HTMLSelectElement;
  return measure(id,()=>input(el,value),expected,description||(select?'exact selected option visible':'exact edited field value visible'),complete,{[select?'select':'text']:{el,value,calendar:[
   'groups.history-since-time','compose.portable-send-date','compose.portable-send-time',
   'scheduleedit.date','scheduleedit.time','scheduleedit.past-date','scheduleedit.retry-date','scheduleedit.retry-time',
   'outbox.portable-custom-time','outbox.portable-calendar-date',
  ].includes(id)}});
 };
 // Each vector uses this same page and driver. Exercise every driver self-test
 // once per page, before the first action. All product vectors still run.
 if(named&&!p1)await namedSelfTests();
 const initialChat=()=>[...root.querySelectorAll('[data-part="chat-row"]')].find(b=>{
  // A newer device conversation may contain the same contact name.
  const match=view.kind==='group'&&p1!=='direct'
   ? b.querySelector('[data-part="chat-title"]')?.textContent===view.title
   : b.textContent.includes(p1==='direct'?'Portable Pi':'Vitalii');
  return match&&onScreen(b);
 });
 const initialControl=suite==='connectchoices'?()=>buttons().find(b=>label(b)==='Try again'&&b.closest('[role="alert"]')&&onScreen(b)):initialChat;
 await until(initialControl,'visible initial chat or retry control');await frame();await frame();assert(initialControl(),'initial chat control disappeared before input');reports.initialControl={visible:true,paintOpportunityFrames:2,readyAtMs:performance.now(),fonts:document.fonts.status};
 if(suite==='messageactions'){
  const [older,newer]=messageBatch;
  const row=m=>root.querySelector('[data-mid="'+m.id+'"]');
  const bubble=m=>row(m)?.querySelector('[data-message-bubble]');
  const selected=m=>bubble(m)?.classList.contains('ring-agent-ink');
  const bar=()=>root.querySelector('[data-message-selection]');
  const count=n=>bar()?.querySelector('[aria-live]')?.textContent===n+' messages selected';
  const sheet=()=>[...scope().querySelectorAll('[role="dialog"]')].find(d=>shown(d)&&['Destination group','Who can receive this history'].some(t=>d.textContent.includes(t)));
  const inSheet=name=>[...(sheet()?.querySelectorAll('button')||[])].find(b=>label(b)===name&&shown(b));
  const sourceShown=()=>onScreen(bubble(newer)),opening=()=>[...root.querySelectorAll('section[aria-busy="true"]')].some(s=>s.getAttribute('aria-label')==='Opening '+peer.label&&onScreen(s));
  await measure('messageactions.open',()=>initialChat().click(),()=>opening()||sourceShown(),'exact selected conversation loading state or exact source message visible',sourceShown);
  const startSelection=async key=>{
   bubble(newer).dispatchEvent(new PointerEvent('pointerover',{bubbles:true,pointerType:'mouse'}));
   const more=()=>row(newer).querySelector('button:is([aria-label="More actions"],[aria-label="Message actions"])');
   await reveal(row(newer));await until(more,'source message menu trigger');more().focus();
   const selectAction=()=>[...scope().querySelectorAll('button,[role="menuitem"]')].find(e=>shown(e)&&label(e)==='Select');
   await measure('messageactions.menu-'+key,()=>more().click(),()=>onScreen(selectAction()),'exact message menu exposes Select');
   await measure('messageactions.select-'+key,()=>selectAction().click(),()=>selected(newer)&&onScreen(bar()),'only the selected source message is checked');
   await until(()=>!scope().querySelector('[data-ending-style]'),'initial menu retired');
  };
  await startSelection("invite");
  const toggle=()=>bubble(older).parentElement.closest('[data-an-control*="onClick"]')||bubble(older);
  assert(toggle(),'missing message selection target');
  await measure('messageactions.select-second',()=>toggle().click(),()=>count(2)&&selected(older)&&selected(newer),'both exact messages selected');
  await measure('messageactions.deselect-second',()=>toggle().click(),()=>!selected(older)&&selected(newer)&&bar()?.textContent.includes('1 message selected'),'only the original remains selected');
  await measure('messageactions.restore-batch',()=>toggle().click(),()=>count(2)&&selected(older)&&selected(newer),'restore both original selections');
  const invite=()=>[...scope().querySelectorAll('[role="dialog"]')].find(d=>onScreen(d)&&d.querySelector('h2')?.textContent==='Bring someone in');
  await measure('messageactions.batch-invite',()=>[...bar().querySelectorAll('button')].find(b=>label(b)==='Bring someone in').click(),()=>!!invite()&&!bar(),'batch invite opens and exits message selection');
  const cancelInvite=[...invite().querySelectorAll('button')].find(b=>label(b)==='Close');
  await measure('messageactions.invite-close',()=>cancelInvite.click(),()=>!invite()&&!bar(),'invite discarded, no pending selection');
  await until(()=>!scope().querySelector('[data-ending-style]'),'invite sheet retired');
  assert(!reports.apiCalls.some(c=>c.path.endsWith('/invite'))&&!contributionRequests.length,'no invitation or share made');
  await startSelection('share');
  await measure('messageactions.select-for-share',()=>toggle().click(),()=>count(2)&&selected(older)&&selected(newer),'same two sources ready to review');
  await measure('messageactions.continue-group',()=>button('Continue in a group').click(),()=>onScreen(sheet())&&sheet().textContent.includes('2 selected messages'),'share dialog shows two selected messages');
  const firstSheet=sheet();
  await measure('messageactions.cancel-share',()=>inSheet('Cancel').click(),()=>!shown(firstSheet)&&count(2)&&selected(older)&&selected(newer),'cancel restores the exact selection',()=>!firstSheet.isConnected&&count(2));
  assert(!contributionRequests.length,'cancel dispatched a contribution');
  button('Continue in a group').click();await until(()=>shown(sheet()),'share sheet reopened');
  const select=sheet().querySelector('select');
  await measure('messageactions.destination',()=>{select.value=destination.id;select.dispatchEvent(new Event('change',{bubbles:true}));},
   ()=>select.value===destination.id,'exact destination group selected',()=>select.value===destination.id&&!!inSheet('Review history and audience')&&!inSheet('Review history and audience').disabled,{select:{el:select,value:destination.id}});
  const topic=sheet().querySelectorAll('select')[1],field=()=>sheet().querySelector('input:not([type="checkbox"])');
  const pickTopic=(id,value,ready)=>measure('messageactions.'+id,()=>{topic.value=value;topic.dispatchEvent(new Event('change',{bubbles:true}));},
   ()=>topic.value===value&&ready(),'destination topic and matching review controls change together',undefined,{select:{el:topic,value}});
  await pickTopic('new-topic','new',()=>onScreen(field())&&inSheet('Review history and audience').disabled);
  await measureText('messageactions.new-topic-title',field(),'Second review',()=>field()?.value==='Second review'&&!inSheet('Review history and audience').disabled,'nonempty topic title enables review');
  await pickTopic('main-flow','',()=>!field()&&!inSheet('Review history and audience').disabled);
  const bothTexts=()=>!!sheet()&&messageBatch.every(m=>sheet().textContent.includes(m.body));
  await measure('messageactions.review',()=>inSheet('Review history and audience').click(),()=>!!inSheet('Checking…')?.disabled,'review visibly checks selected history',bothTexts);
  const preview=contributionRequests[0]?.body;
  assert(preview?.source===view.id&&!preview.topic&&!preview.new_topic&&!preview.title&&preview.destination===destination.id&&preview.ids.length===2&&messageBatch.every(m=>preview.ids.includes(m.id)),'wrong history preview scope');
  const history=sheet().querySelector('details');
  const historyToggle=history.querySelector('summary');
  await measure('messageactions.collapse-history',()=>historyToggle.click(),()=>!history.open&&onScreen(historyToggle),'reviewed history collapses in place');
  await measure('messageactions.expand-history',()=>historyToggle.click(),()=>history.open&&onScreen(historyToggle)&&bothTexts(),'same two reviewed messages are expanded again');
  await measure('messageactions.share-refused',()=>inSheet('Share selected history').click(),()=>!!inSheet('Sharing…')?.disabled&&!!inSheet('Cancel')?.disabled,
   'share in flight with cancel disabled',()=>!!inSheet('Retry this share')&&visibleText('Synthetic share refused')&&bothTexts());
  assert(contributionRequests.length===2&&JSON.stringify(contributionRequests[1].body.ids)===JSON.stringify(preview.ids),'apply changed the reviewed message IDs or repeated the write');
  assert(count(2)&&selected(older)&&selected(newer),'refusal leaves source selection intact');
  const openedDestination=()=>onScreen(root.querySelector('[data-part="conversation"][aria-label="'+destination.title+'"] [data-part="timeline"]'));
  await measure('messageactions.retry',()=>inSheet('Retry this share').click(),()=>!!inSheet('Sharing…')?.disabled&&!visibleText('Synthetic share refused'),
   'retry is pending, previous error cleared',()=>!sheet()&&openedDestination()&&visibleText('Selected history queued for the group.'));
  assert(contributionRequests.length===3&&JSON.stringify(contributionRequests[2])===JSON.stringify(contributionRequests[1]),'retry must submit the identical review exactly once');
  reports.contributionRequests=contributionRequests;
 }
 if(suite==='actions'){
  const message=view.messages.at(-1);let target=message.id;const row=()=>root.querySelector('[data-mid="'+target+'"]'),pending=()=>row()?.querySelector('[data-reaction-pending="true"]');
  await measure('navigation.actions-dm',()=>[...root.querySelectorAll('[data-part="chat-row"]')].find(b=>b.textContent.includes('Vitalii')).click(),()=>onScreen(root.querySelector('section[aria-busy="true"]'))||onScreen(row()),'opening feedback or exact action target visible',()=>onScreen(row()));
  if(query.get('runtimeCrawl')==='1'&&await trustedCheckpoint('runtime-crawl','actions/dm-open/messages-visible'))return {ok:true,...reports};
  if((trustedFile==='Conversation.header.tsx'||query.get('runtimeWide')==='1')&&await trustedCheckpoint('conversation-header','actions/dm-open/header-visible'))return {ok:true,...reports};
  if((trustedFile==='Approvals.card.tsx'||query.get('runtimeWide')==='1')&&await trustedCheckpoint('approval-card','actions/dm-open/pending-approval-card-visible'))return {ok:true,...reports};
  // Only measure layout and ancestor styles for matching menu labels.
  const item=name=>[...scope().querySelectorAll('button,[role="menuitem"]')].find(b=>label(b)===name&&!b.closest('[data-ending-style]')&&shown(b));
  const settled=()=>until(()=>!scope().querySelector('[data-ending-style]'),'previous popup retired');
  let menus=0;const menu=async()=>{await settled();row().querySelector('[data-message-bubble]').dispatchEvent(new PointerEvent('pointerover',{bubbles:true,pointerType:'mouse'}));await reveal(row());await until(()=>row().querySelector('button[aria-label="More actions"],button[aria-label="Message actions"]'),'message action control');const more=row().querySelector('button[aria-label="More actions"],button[aria-label="Message actions"]');more.focus();await measure('message.menu-open-'+menus++,()=>more.click(),()=>!!item('Details'),'message action menu visible');};
  // The chat's unread mark shows before the server answers (TDLib sets its own
  // first), stays with the answer held, and comes back off when refused.
  const runtimePhoneUnread=innerWidth<1024;
    const markedRow=()=>runtimePhoneUnread?!item('Mark unread'):[...root.querySelectorAll('[data-part="chat-row"][data-unread]')].some(b=>b.textContent.includes('Vitalii'));
  let releaseUnread;unreadHold=new Promise(r=>releaseUnread=r);
  await menu();await measure('unread.mark',()=>item('Mark unread').click(),markedRow,'chat row shows unread with the answer held');assert(markedRow(),'unread mark stays while held');
  const unreadCount=()=>Number([...root.querySelectorAll('[data-part="chat-row"][data-unread]')].find(b=>b.textContent.includes('Vitalii'))?.querySelector('[data-part="unread"]')?.firstChild?.textContent||0);
  // On a phone the count lives on the list, under the open chat: go there and read it, as a person would.
  const phoneList=async(step,want)=>{if(!runtimePhoneUnread)return;await settled();const chat=()=>[...root.querySelectorAll('[data-part="chat-row"]')].find(b=>b.textContent.includes('Vitalii'));await measure('unread.phone-list-'+step,()=>root.querySelector('button[aria-label="Back to chats"]').click(),()=>!!chat()&&(want?unreadCount()===want:!chat().hasAttribute('data-unread')),want?'phone chat list shows '+want+' unread':'phone chat list shows the refused mark taken back');await measure('unread.phone-reopen-'+step,()=>chat().click(),()=>onScreen(row()),'the same chat opens again from the list');await settled();};
  // A second mark adds to the first while both are unanswered, and a refusal takes back only its own.
  const second=view.messages.at(-2),third=view.messages.at(-4);target=second.id;await settled();await menu();
  await measure('unread.mark-second',()=>item('Mark unread').click(),()=>runtimePhoneUnread?!item('Mark unread'):unreadCount()===2,runtimePhoneUnread?'phone unread menu closes; the list count is read next':'second unanswered mark adds to the first');
  unreadHold=null;unreadFailure=true;target=third.id;await settled();await menu();
  await measure('unread.mark-third-refused',()=>item('Mark unread').click(),()=>runtimePhoneUnread?!item('Mark unread'):unreadCount()===3,runtimePhoneUnread?'phone unread menu closes before refusal; the list count is read next':'third mark adds before its refusal',()=>visibleText('Synthetic unread refusal')&&(runtimePhoneUnread||unreadCount()===2));
  unreadFailure=false;target=message.id;assert(!third.unread,'refused mark changed nothing');
  await phoneList('held',2);
  releaseUnread();await until(()=>!reports.apiCalls.some(c=>c.path==='/api/act'&&c.ok===undefined),'both unread marks answered');assert(reports.apiCalls.filter(c=>c.path==='/api/act'&&c.ok===true).length>=2,'both unread marks accepted');await settled();
  message.unread=second.unread=false;overview.dms[0].unread=0;seq++;emit();await until(()=>runtimePhoneUnread||!markedRow(),'chat read again for the refused case');
  unreadFailure=true;await menu();await measure('unread.mark-refused',()=>item('Mark unread').click(),markedRow,runtimePhoneUnread?'phone unread menu closes before refusal; the list count is read next':'chat row shows unread before the refusal',()=>visibleText('Synthetic unread refusal')&&(runtimePhoneUnread?reports.apiCalls.filter(c=>c.path==='/api/act'&&c.ok===false).length>=2:!markedRow()));unreadFailure=false;await settled();
  await phoneList('refused',0);
  if((trustedFile==='Message.tsx'||query.get('runtimeWide')==='1')&&await trustedCheckpoint('message-base','actions/dm-open/message-visible/no-sheet'))return {ok:true,...reports};await settled();row().querySelector('[data-message-bubble]').dispatchEvent(new PointerEvent('pointerover',{bubbles:true,pointerType:'mouse'}));await until(()=>rowControls(row()),'message controls');if(row().querySelector('[data-part="message-tools"]')){const focus=row().getRootNode().activeElement;if(row().contains(focus))focus.blur();await until(()=>!item('React 👍'),'the row closed after the menu');await measure('reaction.row-open',()=>point(row()),()=>!!item('React 👍'),'quick reactions beside the message');}else await menu();
  await measure('reaction.add',()=>item('React 👍').click(),()=>!!pending(),'explicit pending reaction feedback',()=>message.reactions.some(r=>r.mine)&&!pending()&&!!row().querySelector('[aria-pressed="true"]'));await settled();
  // AddReaction (shown once a reaction exists) opens this message's ReactPopover; closed again by a fixture (untimed) trigger click.
  {const add=row().querySelector('button[aria-label="Add a reaction"]');if(add){const own=()=>{const id=add.getAttribute('aria-controls'),d=id&&add.getRootNode().getElementById(id);return d&&d.hasAttribute('data-open')?d:null;};await measure('reaction.add-more-open',()=>add.click(),()=>!!own()&&onScreen(own()),'reaction choices open for this message');add.click();await until(()=>!own(),'reaction choices closed');await settled();}}
  await measure('reaction.remove',()=>row().querySelector('[aria-pressed="true"]').click(),()=>!!pending(),'explicit removal pending feedback',()=>!message.reactions.some(r=>r.mine)&&!pending()&&!row().querySelector('[aria-pressed="true"]'));
  reactionFailure=true;await settled();if(row().querySelector('[data-part="message-tools"]')){await reveal(row());await until(()=>item('React 👍'),'quick reactions');}else await menu();
  await measure('reaction.error',()=>item('React 👍').click(),()=>!!pending(),'pending feedback before actual failure',()=>visibleText('Synthetic reaction unavailable. Try again.')&&!pending()&&!row().querySelector('[aria-pressed="true"]'));reactionFailure=false;await settled();
  // Toolbar Reply (Message.actions.tsx:57 onClick=acts.reply -> Message.tsx:103 draft.replyTo) shows the Composer ReplyChip
  // (Composer.tsx:825-829, Composer.parts.tsx:58-63 <p> title). Absent Reply (can.reply false) stays unexecuted, never passed.
  {await settled();await reveal(row());const reply=row().querySelector('button[aria-label="Reply"]');const exp={who:message.dir==='out'&&!message.excerpt_pid&&!message.verified_agent?'yourself':null,line:lineOf(message.text||message.body)};const chip=()=>{const c=replyChipFor(scope(),exp);return c&&onScreen(c)?c:null;};if(reply&&exp.who&&uniqueLine(view.messages,message)){await measure('message.reply',()=>reply.click(),()=>!!chip(),'reply chip names this exact message (sender and unique first line) above the composer');const cancel=[...chip().querySelectorAll('button')].find(b=>['Cancel reply','Don’t answer it here'].includes(label(b)));assert(cancel,'reply chip cancel control');await measure('message.reply-cancel',()=>cancel.click(),()=>!chip()&&!visibleText('Replying to ')&&!visibleText('Answering '),'reply chip removed; original composer');}}
  await menu();await measure('message.edit-open',()=>item('Edit').click(),()=>onScreen(row().querySelector('textarea[aria-label="New text"]')),'inline editor visible');await settled();const edit=row().querySelector('textarea');
  await measureText('message.edit-text',edit,'Edited exact action target',()=>edit.value==='Edited exact action target','edited text visible');await measure('message.edit-save',()=>[...row().querySelectorAll('button')].find(b=>label(b)==='Save').click(),()=>!row().querySelector('textarea')&&row().textContent.includes('Edited exact action target'),'authoritative edited text replaces editor',()=>message.body==='Edited exact action target'&&!row().querySelector('textarea'));
  await menu();await measure('message.details-open',()=>item('Details').click(),()=>visibleText('Message details'),'exact message details visible');await settled();const detail=[...scope().querySelectorAll('[role="dialog"]')].find(d=>d.textContent.includes('Message details'));assert(detail.textContent.includes(message.id),'details wrong ID');{const sm=detail.querySelector('details>summary');if(sm){const box=sm.parentElement;await measure('message.details-technical',()=>sm.click(),()=>box.open&&onScreen(box.querySelector('dl')),'technical details expanded in this sheet');}}await measure('message.details-close',()=>detail.querySelector('button[aria-label="Close"]').click(),()=>detail.hasAttribute('data-ending-style')||!detail.isConnected,'details closing feedback',()=>!detail.isConnected);
  for(const admin of [false,true]){overview.role=admin?'admin':'member';Object.assign(message,{state:'failed',delivery:'failed',detail:'send_error:relay_quota: Synthetic producer reason.',state_text:'Not sent'});emit();await until(()=>row().querySelector('[data-send-error="relay_quota"]'),'producer error projection');const error=row().querySelector('[data-send-error="relay_quota"]');assert(!![...error.querySelectorAll('button')].find(b=>label(b)==='Open Storage')===admin,'admin/member storage action mismatch');await measure('retry.exact-'+(admin?'admin':'member'),()=>[...error.querySelectorAll('button')].find(b=>label(b)==='Retry this message').click(),()=>!!error.querySelector('button:disabled'),'retry visibly pending',()=>!row().querySelector('[data-send-error]')&&message.state==='queued');}
  await menu();await measure('message.copy-feedback',()=>item('Copy text').click(),()=>visibleText('Copied')||visibleText('Couldn’t copy here'),'clipboard outcome visible; OS clipboard persistence is separate');assert(visibleText('Couldn’t copy here')&&reports.copyAttempts.at(-1).text===message.body,'copy presentation must preserve exact original and surface synthetic refusal');reports.clipboardOutcome='synthetic refusal; OS clipboard untouched';await settled();
  await menu();await measure('message.select',()=>item('Select').click(),()=>visibleText('1 message selected')&&!!item('Stop selecting'),'exact message selected with explicit exit');await settled();
  const move=item('Move to topic');if(move){await measure('message.organize-open',()=>move.click(),()=>visibleText('Move selected messages'),'organization review for selected original visible');await settled();const organize=[...scope().querySelectorAll('[role="dialog"]')].find(d=>d.textContent.includes('Move selected messages'));assert(organize.textContent.includes('Edited exact action target'),'organization lost exact original');await measure('message.organize-cancel',()=>[...organize.querySelectorAll('button')].find(b=>label(b)==='Cancel').click(),()=>organize.hasAttribute('data-ending-style')||!organize.isConnected,'organization cancelled without applying move',()=>!organize.isConnected);await settled();}
  await measure('message.selection-stop',()=>item('Stop selecting').click(),()=>!item('Stop selecting')&&!!root.querySelector('[data-part="composer"]'),'selection exits to original composer');
  // MEL-910: the message menu's own "Move to topic…" replaces "Make a topic" and opens the same review with exactly this message, without selection mode.
  {await menu();assert(!item('Make a topic'),'Make a topic replaced by Move to topic…');const one=item('Move to topic…');assert(!!one===!!move,'direct move offered exactly where the selection move is');
   if(one?.getAttribute('role')==='menuitem'){
    const fine=matchMedia('(pointer: fine) and (not (any-pointer: coarse))').matches;
    assert(parseFloat(getComputedStyle(one).minHeight)===(fine?32:44),'overflow menu uses compact rows only for fine pointers');
   }
   if(one){await measure('message.move-one-open',()=>one.click(),()=>visibleText('Move selected messages')&&visibleText('1 message selected'),'single-message move review visible');await settled();assert(!item('Stop selecting'),'single-message move never enters selection mode');const sheetOne=[...scope().querySelectorAll('[role="dialog"]')].find(d=>d.textContent.includes('Move selected messages'));assert(sheetOne.textContent.includes('Edited exact action target'),'single move lost exact original');
    await measure('message.move-one-cancel',()=>[...sheetOne.querySelectorAll('button')].find(b=>label(b)==='Cancel').click(),()=>sheetOne.hasAttribute('data-ending-style')||!sheetOne.isConnected,'single move cancelled without applying',()=>!sheetOne.isConnected);await settled();}}
  // Timeline navigation (Conversation.timeline.tsx:279-306,312,436-442), all on the exact rows:
  // Earlier messages adds an older page; ReplyQuote (Message.tsx:293-303) jumps to and flashes the exact parent;
  // Latest returns the action target into view for the delete flow.
  {const ctl=text=>[...root.querySelectorAll('button[data-an-control]')].find(b=>shown(b)&&label(b)===text&&
     b.dataset.anControl.startsWith('agentnet:internal/ui/web/src/features/Conversation.timeline.tsx#'));
   const mounted=()=>[...root.querySelectorAll('[data-mid]')].map(e=>view.messages.findIndex(m=>m.id===e.dataset.mid||m.lid===e.dataset.mid)).filter(i=>i>=0);
   await settled();if(ctl('Earlier messages')){const min=Math.min(...mounted());await measure('history.earlier-page',()=>ctl('Earlier messages').click(),()=>Math.min(...mounted())<min,'an older page of exact messages appears above');}
   const parentId=message.quote,qb=parentId&&row()&&[...row().querySelectorAll('button')].find(b=>b.getAttribute('data-an-control')==='agentnet:internal/ui/web/src/features/Message.tsx#ReplyQuote/button/onClick#1');
   if(qb){const pel=()=>root.querySelector('[data-message-ids~="'+CSS.escape(parentId)+'"]')||root.querySelector('[data-mid="'+CSS.escape(parentId)+'"]');
    const flashed=()=>{const e=pel();return !!e&&onScreen(e)&&e.getAnimations().some(a=>a.playState==='running'&&(a.effect?.getKeyframes?.()||[]).some(k=>'backgroundColor' in k));};
    await measure('message.reply-quote-jump',()=>qb.click(),flashed,'exact quoted parent placed on screen and flashed');
    await until(()=>ctl('Latest'),'latest control after the jump',3000);
    await measure('history.latest',()=>ctl('Latest').click(),()=>onScreen(row()),'latest messages with the action target back in view');await settled();}}
  await menu();await measure('message.delete-confirm',()=>item('Delete…').click(),()=>visibleText('Delete this message?'),'delete requires concrete confirmation');await settled();const confirm=[...scope().querySelectorAll('[role="alertdialog"]')].find(shown);await measure('message.delete-cancel',()=>[...confirm.querySelectorAll('button')].find(b=>label(b)==='Keep it').click(),()=>confirm.hasAttribute('data-ending-style')||!confirm.isConnected,'cancel starts closing',()=>!confirm.isConnected);assert(!message.deleted,'cancel deleted message');await menu();item('Delete…').click();await until(()=>visibleText('Delete this message?'),'second explicit delete confirmation');const deleting=[...scope().querySelectorAll('[role="alertdialog"]')].find(shown);await measure('message.delete',()=>item('Delete').click(),()=>deleting.hasAttribute('data-ending-style')||!deleting.isConnected,'explicit delete starts closing confirmation',()=>!!message.deleted&&row().textContent.includes('Message deleted'));
  // A deleted chat leaves the list and closes before the server answers, stays
  // gone with the answer held, and comes back with the reason when refused.
  // Not onScreen: the confirmation makes everything behind it inert.
  const chatRow=()=>[...root.querySelectorAll('[data-part="chat-row"]')].find(b=>b.textContent.includes('Vitalii'));
  const chatOpen=()=>!!root.querySelector('button[aria-label="Back to chats"]');
  const askDeleteChat=async()=>{await settled();await until(()=>[...root.querySelectorAll('button')].some(b=>shown(b)&&label(b)==='More'),'chat menu');[...root.querySelectorAll('button')].find(b=>shown(b)&&label(b)==='More').click();await until(()=>item('Delete conversation…'),'delete conversation item');item('Delete conversation…').click();await until(()=>[...scope().querySelectorAll('[role="alertdialog"]')].find(shown),'delete conversation confirmation');await settled();return [...scope().querySelectorAll('[role="alertdialog"]')].find(shown);};
  chatDeleteFailure=true;let confirmChat=await askDeleteChat();
  const deletedConv=root.querySelector('form[data-conv]')?.dataset.conv;assert(deletedConv,'chat being deleted is open');
  {const pane=root.querySelector('form[data-conv="'+CSS.escape(deletedConv)+'"]')?.closest('[data-card],[data-swap-side]');assert(root.querySelectorAll('form[data-conv]').length===1&&!!pane&&pane.textContent.includes('Vitalii'),'the one open composer belongs to the selected synthetic chat');}
  // The closed chat stays mounted, inert and aria-hidden, while it animates away
  // (Motion.tsx Swap leaving side; App.tsx phone Card), and a quick refusal reopens it
  // first: what must change at once is what is shown, not what is mounted.
  const anyShown=selector=>[...root.querySelectorAll(selector)].some(shown);
  // The chat list itself (ChatList.tsx section, rendered even when empty) is shown —
  // not inert behind the dialog or under a phone card — and the exact chat is gone from it.
  const shownList=()=>[...root.querySelectorAll('section[aria-label="Chats"][data-part="list"]')].filter(shown);
  const deletedChatLeft=()=>{const lists=shownList();return lists.length===1&&![...lists[0].querySelectorAll('[data-part="chat-row"]')].some(b=>b.textContent.includes('Vitalii'))&&!chatRow()&&!anyShown('form[data-conv="'+CSS.escape(deletedConv)+'"]')&&(innerWidth>=1024||!anyShown('button[aria-label="Back to chats"]'));};
  await measure('chat.delete-refused',()=>[...confirmChat.querySelectorAll('button')].find(b=>label(b)==='Delete').click(),brief(deletedChatLeft),innerWidth<1024?'phone: chat leaves and closes before the refusal, then returns with why':'chat leaves the list before the refusal',()=>visibleText('Synthetic delete refusal')&&anyShown('form[data-conv="'+CSS.escape(deletedConv)+'"]')&&(innerWidth<1024?anyShown('button[aria-label="Back to chats"]'):!!chatRow()&&onScreen(row())));
  // A quick return keeps its place, also further up. A slow frame can outlast
  // the leaving side, which then opens anew: try until one really returned.
  const quickReturn=async(what,find,leave,back)=>{for(let tries=0;tries<10;tries++){
   await settled();await until(find,what+' to scroll');const box=find();box.scrollTop=Math.max(0,box.scrollHeight-box.clientHeight-600);await frame();await frame();const before=box.scrollTop;assert(before>0,what+' does not scroll');
   leave();await until(()=>box.closest('[inert]')||!box.isConnected,what+' left');await frame();back();await until(()=>{const now=find();return now&&!now.closest('[inert]');},what+' returned');await pause(80);
   if(find()!==box)continue;
   assert(Math.abs(box.scrollTop-before)<2,what+' lost its place: '+before+' → '+box.scrollTop);box.scrollTop=box.scrollHeight;await frame();await frame();return;
  }throw Error(what+' never returned before it was gone');};
  await quickReturn('chat',()=>[...root.querySelectorAll('[data-part="timeline"]')].find(shown)?.parentElement,()=>openTarget('','channel'),()=>chatRow().click());
  if(innerWidth>=1024){const side=()=>root.querySelector('[data-swap="list"] > [data-swap-side="current"]'),filler=document.createElement('div');filler.style.height='4000px';side().append(filler);
   await quickReturn('chat list',()=>{if(!filler.isConnected&&chatRow())side().append(filler);return side().contains(filler)?side():null;},()=>button('Settings').click(),()=>button('Chats').click());filler.remove();}
  chatDeleteFailure=false;let releaseChatDelete;chatDeleteHold=new Promise(r=>releaseChatDelete=r);confirmChat=await askDeleteChat();
  await measure('chat.delete',()=>[...confirmChat.querySelectorAll('button')].find(b=>label(b)==='Delete').click(),()=>innerWidth<1024?!chatOpen()&&!chatRow():!chatRow()&&!onScreen(row()),'chat leaves the list and closes with the server answer held');
  // Any write still unanswered also says so, wherever the person has gone since.
  const workingNotice=()=>scope().querySelector('[data-working]');await until(workingNotice,'working notice while the server is silent',1500);
  // A message arriving meanwhile brings the chat back: only what was deleted stays hidden.
  Object.assign(overview.dms.find(d=>d.id===view.id),{last_at:new Date().toISOString(),last_id:'f'.repeat(32)});seq++;emit();await until(chatRow,'newer message brings the chat back during the delete',3000);
  // Deleting what came back keeps it hidden even when the first delete is then refused.
  await until(()=>chatDeleteWaiting===1,'first delete at the server',3000);chatRow().click();await until(()=>onScreen(row()),'chat that came back opens',3000);let releaseSecondDelete;chatDeleteHold=new Promise(r=>releaseSecondDelete=r);confirmChat=await askDeleteChat();
  await measure('chat.delete-again',()=>[...confirmChat.querySelectorAll('button')].find(b=>label(b)==='Delete').click(),()=>innerWidth<1024?!chatOpen()&&!chatRow():!chatRow()&&!onScreen(row()),'chat that came back leaves again and closes with both answers held');
  await until(()=>chatDeleteWaiting===2,'second delete at the server',3000);chatDeleteRefusals=0;chatDeleteFailure=true;releaseChatDelete();await until(()=>chatDeleteRefusals===1,'first delete refused',3000);await pause(150);assert(!chatRow()&&!onScreen(row()),'a refused first delete brought back the chat a later delete is removing');chatDeleteFailure=false;
  chatDeleteHold=null;releaseSecondDelete();await until(()=>!overview.dms.some(d=>d.title==='Vitalii'||d.id===view.id),'chat delete confirmed');await pause(50);assert(!chatRow(),'confirmed delete brought the chat back');await until(()=>!workingNotice(),'working notice gone once answered',1500);
 }
 if(suite==='history'){
 const messageReady=()=>[...root.querySelectorAll('[data-part="message"]')].some(onScreen);
 await measure('navigation.open-dm',()=>[...root.querySelectorAll('button')].find(b=>b.textContent.includes('Vitalii')).click(),()=>onScreen(root.querySelector('section[aria-busy="true"]'))||messageReady(),'opening progress or retained rows visible',messageReady);await pause(100);
 // A departing pane stays mounted but inert during the existing animation.
 const timeline=()=>[...root.querySelectorAll('[data-part="timeline"]')].find(el=>!el.closest('[inert]')),scroll=()=>timeline().parentElement;
 const findRow=id=>timeline()?.querySelector('[data-mid="'+id+'"]');
 const rows=()=>[...(timeline()?.querySelectorAll('[data-mid]')||[])];
 const represented=()=>rows().flatMap(row=>(row.dataset.messageIds||row.dataset.mid).split(' '));
 const groupCount=()=>timeline().querySelectorAll('[data-part="message"]:not([data-send-target]),[data-send-group]').length;
 reports.initialMounted=rows().length;reports.initialGroups=groupCount();
 assert(groupCount()<=80,'initial history must mount at most 80 complete groups');
 const grouped=timeline().querySelector('[data-send-group]');
 assert(grouped?.querySelector('[data-message-ids]')?.getAttribute('data-message-ids')===view.messages.slice(boundary,boundary+2).map(m=>m.id).join(' '),'window split one explicit send');
 const outcomes=grouped.querySelector('[data-agent-outcomes]');
 await measure('history.group-outcomes-open',()=>outcomes.querySelector('summary').click(),()=>outcomes.querySelectorAll('[data-send-target]').length===2,'both exact outcomes available in the grouped message');
 assert([...outcomes.querySelectorAll('[data-send-target]')].map(el=>el.getAttribute('data-send-target')).join(' ')===view.messages.slice(boundary,boundary+2).map(m=>m.pid).join(' '),'grouped outcomes changed target identity');
 await measure('history.group-outcomes-close',()=>outcomes.querySelector('summary').click(),()=>!outcomes.open,'outcome details close without dropping grouped targets');
 assert(!findRow(view.messages[0].id),'old history mounted eagerly');
 // At 10x this suite is two pages: "older" loads every earlier message and
 // reads them, "recent" has the rest. Otherwise one page does it all.
 const scroller=scroll();let above;
 const arrive=async()=>{view.messages.push({...view.messages[2],id:'f'.repeat(32),lid:'f'.repeat(32),body:'Concurrent incoming row',at:new Date().toISOString()});emit();
  await until(()=>root.textContent.includes('1 new'),'true incoming row counted');await frame();await frame();};
 if(pagePart!=='older'){
 // Ordinary backward scrolling prepends history without counting own old
 // rows as arrivals or moving the visible anchor.
 // Chromium named runs (namedWheel) reach the reveal by one real upward wheel
 // on this exact scroller; every other run keeps the scripted scroll event.
 const wheelID=scroller.getAttribute('data-an-control')||'';
 const wheel=named&&query.get('namedWheel')==='1'&&/[\/,]onScroll(?=[,#])/.test(wheelID);
 let wheelDelta=0;
 if(wheel){
  // Park above the upward preload band (Conversation.timeline.tsx onScroll:
  // max(80, min(0.75 * clientHeight, 480))) so positioning reveals nothing,
  // then wheel into the band's middle: inside it and still above 0.
  const band=Math.max(80,Math.min(Math.round(scroller.clientHeight*.75),480)),park=band+200;
  assert(scroller.scrollHeight-scroller.clientHeight>park,'history too short to park above the preload band');
  const before=rows().length,fired=globalThis.__anFiredLog.length;scroller.scrollTop=park;
  await until(()=>globalThis.__anFiredLog.slice(fired).includes(wheelID+'#onScroll'),'parking scroll handled',2000);await frame();await frame();
  assert(rows().length===before&&Math.abs(scroller.scrollTop-park)<1,'parking above the preload band revealed history');
  wheelDelta=-(park-Math.round(band/2));reports.prependWheelSetup={band,park,deltaY:wheelDelta,clientHeight:scroller.clientHeight,scrollHeight:scroller.scrollHeight};
 }else scroller.scrollTop=40;
 const anchorRow=rows().find(r=>r.getBoundingClientRect().bottom>scroller.getBoundingClientRect().top);let anchorTop=anchorRow.getBoundingClientRect().top;
 historySnapshot=()=>({at:performance.now(),anchor:anchorRow.dataset.mid,connected:anchorRow.isConnected,sameTimeline:timeline()?.contains(anchorRow),anchorTop:anchorRow.getBoundingClientRect().top,scrollTop:scroller.scrollTop,scrollHeight:scroller.scrollHeight,viewport:scroller.getBoundingClientRect().toJSON()});
 // Fresh: rows not mounted before input, all above the first row mounted then.
 const initial=rows().length,initialIds=new Set(rows().map(r=>r.dataset.mid)),firstInitial=rows()[0];
 const olderRows=()=>{const now=rows(),fresh=now.filter(r=>!initialIds.has(r.dataset.mid));return now.length>initial&&fresh.length>0&&anchorRow.isConnected&&firstInitial.isConnected&&fresh.every(r=>!!(r.compareDocumentPosition(firstInitial)&Node.DOCUMENT_POSITION_FOLLOWING));};
 await measure('history.scroll-prepend',()=>scroller.dispatchEvent(new Event('scroll')),olderRows,'fresh older message rows appear above the rows mounted before input',olderRows,wheel?{wheel:{el:scroller,deltaY:wheelDelta,anchor:()=>anchorRow.getBoundingClientRect().top}}:{});
 if(wheel){
  // Real wheel travel moves the anchor by design: hold the reading position
  // the scroller had at its last own scroll before the reveal committed.
  const own=reports.actions.at(-1).trusted.own_scrolls,ref=own.filter(x=>!x.revealed).at(-1);
  assert(ref&&Number.isFinite(ref.anchor_top),'no own scroll before the wheel reveal');
  reports.prependWheel={ownScrolls:own.length,preRevealScrolls:own.filter(x=>!x.revealed).length,travelPx:ref.anchor_top-anchorTop,referenceScrollTop:ref.scroll_top};
  anchorTop=ref.anchor_top;
 }
 reports.prependDrift=Math.abs(anchorRow.getBoundingClientRect().top-anchorTop);
 assert(reports.prependDrift<2,'older reveal moved reading anchor');
 assert(![...root.querySelectorAll('button')].some(b=>/\d+ new/.test(b.textContent)),'old rows counted as incoming');
 // A genuine incoming row while reading history retains the same anchor.
 await arrive();
 reports.arrivalDrift=Math.abs(anchorRow.getBoundingClientRect().top-anchorTop);
 assert(reports.arrivalDrift<2,'incoming row moved older reading anchor');
 // Chromium native scroll anchoring preserves height changes above the viewport.
 above=rows().find(r=>r.getBoundingClientRect().bottom<scroller.getBoundingClientRect().top);
 if(above){reports.beforeHeightChange={...historySnapshot(),changedRow:above.dataset.mid,changedHeight:above.getBoundingClientRect().height};const grown=new Promise(resolve=>requestAnimationFrame(()=>{above.style.minHeight='240px';resolve();}));scroller.dispatchEvent(new Event('scroll'));await grown;await frame();await frame();reports.afterHeightChange=historySnapshot();reports.heightDrift=Math.abs(anchorRow.getBoundingClientRect().top-anchorTop);assert(reports.heightDrift<2,'late row height moved anchor');}
 if(above&&!reports.nativeScrollAnchoring){
  const chosen=scroller.scrollTop+100;scroller.scrollTop=chosen;above.style.minHeight='280px';await frame();await frame();
  reports.userScrollRaceDrift=Math.abs(scroller.scrollTop-chosen);assert(reports.userScrollRaceDrift<2,'resize fallback fought a new user scroll');
  const row=rows().find(r=>r.getBoundingClientRect().bottom>scroller.getBoundingClientRect().top),top=row.getBoundingClientRect().top;
  above.style.minHeight='320px';await frame();await frame();reports.newReadingAnchorDrift=Math.abs(row.getBoundingClientRect().top-top);assert(reports.newReadingAnchorDrift<2,'resize fallback retained the old reading anchor');
 }
 historySnapshot=undefined;
 // Explicit prepend fallback must also work with native anchoring disabled.
 scroller.style.overflowAnchor='none';
 // A trusted click brings the button into view first. Capture the row at
 // activation, before React prepends, in both the trusted and DOM runs.
 const earlierButton=[...root.querySelectorAll('button')].find(b=>b.textContent==='Earlier messages');
 let fallbackRow,fallbackTop,n;
 earlierButton.addEventListener('click',()=>{
  n=rows().length;
  fallbackRow=rows().find(r=>r.getBoundingClientRect().bottom>scroller.getBoundingClientRect().top);
  fallbackTop=fallbackRow.getBoundingClientRect().top;
 },{capture:true,once:true});
 await measure('history.earlier-without-native-anchoring',()=>earlierButton.click(),()=>n!==undefined&&rows().length>n,'older rows appear without native scroll anchoring');
 assert(fallbackRow?.isConnected,'prepend lost the row at activation');
 reports.prependFallbackDrift=Math.abs(fallbackRow.getBoundingClientRect().top-fallbackTop);assert(reports.prependFallbackDrift<2,'prepend fallback moved anchor');scroller.style.removeProperty('overflow-anchor');
 }else{scroller.scrollTop=40;await frame();await frame();await arrive();}
 const retained=timeline();
 if(pagePart!=='recent'){
 let reveals=2;
 // Scrolling the control into view can preload another page before the
 // click. Only the next change from the actual click earns feedback.
 // Keep the active timeline during this contiguous loop. Each press ends
 // with a full control census, also the next press's starting state until
 // we yield to the browser. A runtime checkpoint can interrupt that handoff.
 const firstMounted=()=>retained.querySelector('[data-mid]');
 const ranks=new Map(view.messages.map((m,i)=>[m.id,i]));
 reports.earlierPages=[];
 while(firstMounted()?.dataset.mid!==view.messages[0].id){
  const button=retained.querySelector('button');
  assert(retained.isConnected&&retained.parentElement===scroller&&!retained.closest('[inert]')&&button?.textContent==='Earlier messages','missing earlier page');
  let before;
  button.addEventListener('click',()=>{before=firstMounted();},{capture:true,once:true});
  const prepended=()=>!!before&&before.isConnected&&firstMounted()!==before;
  await measure('history.earlier-'+reveals,()=>button.click(),prepended,'additional retained rows appear',prepended,{contiguousPage:reveals>2});
  const at=ranks.get(before.dataset.mid),delta=at-ranks.get(firstMounted().dataset.mid);
  reports.earlierPages.push(delta);
  assert(delta>=Math.min(at,80),'explicit Earlier click revealed only '+delta+' messages at '+at);
  reveals++;
 }
 assert(timeline()===retained,'earlier messages replaced the active timeline');
 const all=represented();
 assert(all.length===view.messages.length&&new Set(all).size===view.messages.length&&all.every((id,i)=>id===view.messages[i].id),'history gap, duplicate or reordering');reports.olderReveals=reveals;
 // Each extra wrapper here costs thousands of nodes on a long chat exit.
 // The paragraph owns the quote range. The time ends its last line, in a part
 // no quote takes, and a sent message carries its delivery status there too.
 const plain=findRow(view.messages[0].id)?.querySelector('p[data-quote-root]');
 const clock=plain?.querySelector(':scope > [data-quote-skip] > time')||[...findRow(view.messages[0].id).querySelectorAll('time')].find(t=>!t.closest('[data-quote-root]')); // from lg the time stands beside the name
 assert(plain?.textContent.includes(view.messages[0].body)&&clock?.dateTime===view.messages[0].at&&clock.textContent&&clock.title,'plain incoming text or its compact, non-quoted time was lost');
 assert(findRow(view.messages[1].id)?.querySelector('[data-quote-skip] .sr-only')?.textContent.includes('Delivered'),'sent message lost its delivery status');
 // Ordinary messages and batches keep the same available width and natural
 // height even after 50 prepends. A shrinking flex item forces another sizing pass.
 const logStyle=getComputedStyle(retained),lineWidth=retained.clientWidth-parseFloat(logStyle.paddingLeft)-parseFloat(logStyle.paddingRight);
 // They share one grid, which is that item of the log.
 const rowGrid=retained.querySelector(':scope > [data-part="message-rows"]');
 assert(rowGrid&&getComputedStyle(rowGrid).flexShrink==='0','the rows of the log shrink');
 for(const row of [rowGrid.querySelector(':scope > div > [data-part="message"]'),grouped]){
  assert(row?.parentElement?.parentElement===rowGrid&&Math.abs(row.offsetWidth-lineWidth)<2,'retained history row no longer fills the log at its natural height');
 }
 // A normal scroll must not measure every already revealed row.
 scroller.scrollTop=Math.max(100,scroller.scrollHeight-scroller.clientHeight-200);await frame();await frame();
 const rectMethod=Element.prototype.getBoundingClientRect;let scrollGeometryReads=0;
 Element.prototype.getBoundingClientRect=function(...args){scrollGeometryReads++;return rectMethod.apply(this,args);};
 try{for(let i=0;i<10;i++)scroller.dispatchEvent(new Event('scroll'));}finally{Element.prototype.getBoundingClientRect=rectMethod;}
 reports.scrollGeometryReads=scrollGeometryReads;assert(scrollGeometryReads<=10,'an ordinary scroll measured '+scrollGeometryReads+' elements');
 // Detaching the jump button at the bottom stalled WebKit for a second
 // with 4,000 retained rows. It must stay mounted but leave the layout.
 const jumpButton=scroller.parentElement.querySelector(':scope > button');
 assert(jumpButton&&onScreen(jumpButton)&&/^(Latest|1 new)$/.test(label(jumpButton)),'missing jump to latest above the bottom');
 const bottomStart=performance.now();
 scroller.scrollTop=scroller.scrollHeight;scroller.dispatchEvent(new Event('scroll'));
 // Two quick frames can pass before the button's change is drawn: time that change.
 await until(()=>jumpButton.hidden||!jumpButton.isConnected,'jump button leaves at the bottom',1100);await frame();await frame();
 reports.returnToLatestMs=performance.now()-bottomStart;
 assert(jumpButton.isConnected&&jumpButton.hidden&&!jumpButton.getClientRects().length,'jump button removed or still visible at the bottom');
 assert(reports.returnToLatestMs<1100,'return to latest took '+reports.returnToLatestMs+'ms');
 // Only the faces some screens around the view are drawn: each message in view
 // still has its own sender's, wherever the reader goes, at the first frame there.
 const looks=new Map(),dirOf=new Map(view.messages.map(m=>[m.id,m.dir]));
 const faceless=(placed)=>{const kids=[...rowGrid.children],hasRoom=kids[0]?.getAttribute('aria-hidden')==='true',room=hasRoom?Number(/span (\d+)/.exec(kids[0].style.gridRow)?.[1]||0):0;
  const drawn=kids.filter(k=>k.dataset.part==='message-run'),spans=drawn.map(k=>[...k.style.gridRow.split('/').map(Number),k]),box=scroller.getBoundingClientRect();let inView=0;
  // Rows are in order: measure only those in view.
  const rows=kids.slice(hasRoom?1:0,kids.length-drawn.length),first=y=>{let a=0,b=rows.length;while(a<b){const mid=(a+b)>>1;if(rows[mid].getBoundingClientRect().bottom<y)a=mid+1;else b=mid;}return a;},start=first(box.top);
  const without=rows.slice(start,first(box.bottom)+1).flatMap((row,i)=>{const own=row.querySelector(':scope > [data-part="message"]'),r=own?.getBoundingClientRect(),dir=dirOf.get(own?.dataset.mid);
   if(!r||r.bottom<=box.top+1||r.top>=box.bottom-1||innerWidth<1024&&dir==='out')return [];
   inView++;const line=room+start+i+1,run=spans.find(([from,to])=>from<=line&&line<to)?.[2];if(!run)return [own.dataset.mid];
   const face=run.querySelector('[data-part="message-face"]').innerHTML;if(!looks.has(dir))looks.set(dir,face);
   assert(looks.get(dir)===face,'a message stands beside another sender\'s face');
   // It stops at the last bubble, above reactions and the delivery line.
   if(placed){const tail=row.querySelector('[data-part="message-tail"]'),end=run.firstElementChild.getBoundingClientRect().bottom,wanted=row.getBoundingClientRect().bottom-(tail?.getBoundingClientRect().height||0);assert(Math.abs(end-wanted)<2,'a face reaches '+(end-wanted)+'px past its last bubble');}
   return [];});
  return {without,inView,drawn:drawn.length};};
 const facesAt=(where,placed)=>{const seen=faceless(placed);reports.faces.push([where,seen.inView,seen.drawn]);
  assert(seen.inView>0&&!seen.without.length,'at '+where+' of a long chat '+seen.without.length+' of '+seen.inView+' messages in view have no face');
  assert(seen.drawn<=400,'a long chat draws '+seen.drawn+' faces');};
 // 400 messages are enough for this (each is its own sender's run): the whole
 // walk is there. At 10x a slow machine takes 0.2 s to draw each jump, so two.
 reports.faces=[];const place=scroller.scrollTop;for(const part of historyScale===10?[.5,1]:[.5,.1,0,.03,.8,1]){scroller.scrollTop=(scroller.scrollHeight-scroller.clientHeight)*part;await frame();facesAt(part);await frame();facesAt(part,true);}
 assert(innerWidth<1024||looks.size===2&&looks.get('in')!==looks.get('out'),'both senders have the same face');
 // A window made taller shows more messages without any scroll.
 if(historyScale===1){
 scroller.style.height='60px';await frame();await frame();scroller.scrollTop=(scroller.scrollHeight-60)*.5;await frame();await frame();const heldTop=scroller.scrollTop;
 scroller.style.height='';await frame();await frame();assert(Math.abs(scroller.scrollTop-heldTop)<2,'the taller window scrolled');facesAt('taller',true);
 }
 scroller.scrollTop=place;await frame();await frame();
 above||=rows()[0];above.style.minHeight='400px';await frame();await frame();reports.bottomResizeGap=Math.abs(scroller.scrollHeight-scroller.clientHeight-scroller.scrollTop);assert(reports.bottomResizeGap<2,'late height change lost bottom pin');
 }
 // Reopen resets the local window. An exact notification expands before
 // scrolling, and Reply still resolves an older unmounted parent.
 // A phone's long card must drop out of layout the moment it starts to
 // leave: the list restores its own scroll, which measures the whole page.
 // Read the rule itself, on the real rows, so a change of their structure
 // fails here on any machine and not only by time on a slow one.
 const phoneCard=retained.closest('[data-card]');
 const phoneRows=retained.querySelector(':scope > [data-part="message-rows"]');
 // Observe the real exit. Toggling inert here and restoring the chat just
 // for this check made WebKit lay out all 4,000 messages an extra time.
 const checkExit=phoneCard&&(phoneRows.childElementCount>500||phoneRows.hasAttribute('data-long'));
 let skipped=false, phoneDisplay;
 const exitObserver=checkExit?new MutationObserver(()=>{
  if(!phoneCard.inert||!retained.isConnected)return;
  phoneDisplay=getComputedStyle(phoneCard).display;
  skipped=phoneDisplay==='none'||getComputedStyle(retained.parentElement).contentVisibility==='hidden'&&getComputedStyle(phoneCard).contentVisibility==='visible';
 }):null;
 exitObserver?.observe(phoneCard,{attributes:true,attributeFilter:['inert']});
 // One measurement inside the leaving chat makes the browser style all of its
 // messages again. Count them: time alone shows it only on a slow machine.
 const plainRect=Element.prototype.getBoundingClientRect;let leavingReads=0;
 Element.prototype.getBoundingClientRect=function(...args){if(retained.closest('[inert]')?.contains(this))leavingReads++;return plainRect.apply(this,args);};
 performance.mark('latency:leaving');const closeStart=performance.now();
 try{
 openTarget('','channel');
 await until(()=>initialChat()&&(!retained.isConnected||retained.closest('[inert]')),'chat list after long history');
 await frame();await frame();
 }finally{exitObserver?.disconnect();Element.prototype.getBoundingClientRect=plainRect;}
 reports.leavingReads=leavingReads;
 reports.historyCloseMs=performance.now()-closeStart;performance.mark('latency:left');
 assert(reports.historyCloseMs<1100,'leaving long history took '+reports.historyCloseMs+'ms');
 if(checkExit)assert(skipped,'a long phone chat still takes part in layout while it leaves');
 if(checkExit&&CSS.supports('(-moz-appearance: none)'))assert(phoneDisplay==='none','Firefox must remove the long departing phone card from layout');
 assert(!leavingReads,'a leaving long chat was measured '+leavingReads+' times');
 // Swap deliberately retains this exact pane (and its window) if reopened
 // during exit. Wait for retirement before asserting a fresh mount.
 await until(()=>!root.querySelector('[data-part="timeline"]'),'departed pane retired');
 [...root.querySelectorAll('button')].find(b=>b.textContent.includes('Vitalii')).click();await until(()=>rows().length>0,'reopen history');
 assert(groupCount()<=80,'reopen mounted all history');
 if(pagePart!=='older'){
 await measure('history.notification-exact-target',()=>openTarget(view.messages[historyCount/2].id,'message',{conv:view.id}),()=>!!findRow(view.messages[historyCount/2].id),'exact previously unmounted notification target appears');
 const exact=findRow(view.messages[historyCount/2].id),rect=exact.getBoundingClientRect(),bounds=scroll().getBoundingClientRect();
 assert(rect.bottom>bounds.top&&rect.top<bounds.bottom,'exact notification target not scrolled into view');
 assert(!findRow(view.messages[0].id),'notification unnecessarily mounted oldest history');
 const quote=[...findRow(view.messages[historyCount-1].id).querySelectorAll('button')].find(b=>b.textContent.includes('Retained message 1'));
 assert(quote,'reply metadata lost its unmounted parent');await measure('history.quote-exact-parent',()=>quote.click(),()=>!!findRow(view.messages[0].id),'exact previously unmounted quoted parent appears');
 const parent=findRow(view.messages[0].id),parentRect=parent.getBoundingClientRect();assert(parentRect.bottom>scroll().getBoundingClientRect().top&&parentRect.top<scroll().getBoundingClientRect().bottom,'reply target not visible');
 reports.exactTargets=true;
 const expandedRows=rows().length;
 const laterID=view.messages[historyCount-50].id;
 await measure('history.notification-return',()=>openTarget(laterID,'message',{conv:view.id}),()=>onScreen(findRow(laterID)),'exact later notification appears while its earlier parent remains mounted');await frame();await frame();
 reports.monotonicTargets=!!findRow(view.messages[0].id)&&rows().length>=expandedRows;
 reports.targetRows={expanded:expandedRows,later:rows().length};
 assert(reports.monotonicTargets,'later target collapsed revealed history');

 const before={...counts};typing=true;await measure('presence.typing-burst',()=>{for(let i=0;i<1000;i++)emit('typing');},()=>root.querySelector('[data-part="typing"]')?.textContent.includes('is typing'),'typing status appears after 1000 push hints');
 assert(counts.dm===before.dm,'typing reloaded history');assert(counts.overview===before.overview,'typing reloaded overview');assert(counts.typing-before.typing<=2,'typing requests failed to coalesce');
 reports.typingBurst={events:1000,reads:counts.typing-before.typing,historyReads:counts.dm-before.dm};
 const previous=counts.dm;for(let i=0;i<1000;i++)emit('presence');await pause(80);assert(counts.dm===previous,'unrelated presence reloaded history');
 const bubble=root.querySelector('[data-mid="'+view.messages[0].id+'"]');
 held=new Promise(r=>release=r);
 view.messages[0].body='Edited while overview blocked';view.messages[0].reactions=[{emoji:'👍',by:[{id:'fixture-alice',label:'Alice'}]}];
 let start=performance.now();await measure('sync.edit-reaction-overview-blocked',()=>emit(),()=>bubble.textContent.includes('Edited while overview blocked')&&bubble.textContent.includes('👍'),'exact edited body and reaction visible while overview is held');
 reports.activeEditMs=Math.round(performance.now()-start);assert(held,'overview was not held');
 assert(root.querySelector('[data-mid="'+view.messages[0].id+'"]')===bubble,'unchanged bubble node lost');
 const box=root.querySelector('textarea'),setValue=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;
 start=performance.now();await measureText('composer.type',box,'Immediate local preview',()=>box.value==='Immediate local preview'&&[...root.querySelectorAll('button')].some(b=>/^Send/.test(b.getAttribute('aria-label')||'')&&!b.disabled),'draft text visible and React send control enabled');
 reports.typingPaintMs=Math.round(performance.now()-start);
 const send=[...root.querySelectorAll('button')].find(b=>/^Send/.test(b.getAttribute('aria-label')||''));assert(send,'send control missing');
 await measure('composer.send',()=>send.click(),()=>root.textContent.includes('Immediate local preview')&&box.value==='','draft cleared and exact local message visible',()=>view.messages.length===historyCount+2&&[...root.querySelectorAll('[data-part="message"]')].some(m=>m.textContent.includes('Immediate local preview')&&m.textContent.includes('Delivered')));
 reports.optimisticMs=Math.round(reports.actions.at(-1).feedbackMs);reports.storedDisplayMs=Math.round(reports.actions.at(-1).visibleMs);
 held=null;release();await pause(100);
 // A changed reaction/body must survive object sharing; a later unchanged
 // refresh must keep the same element and never erase the user's draft.
 setValue.call(box,'Keep my draft');box.dispatchEvent(new Event('input',{bubbles:true}));emit();await pause(80);assert(box.value==='Keep my draft','refresh erased draft');assert(bubble.textContent.includes('Edited while overview blocked'),'edit lost');
 const gaps=[];let last=performance.now();for(let i=0;i<40;i++){emit('typing');await frame();const now=performance.now();gaps.push(now-last);last=now;}
 gaps.sort((a,b)=>a-b);reports.frameP95Ms=Math.round(gaps[Math.floor(gaps.length*.95)]*10)/10;
 }
 }
 if(suite==='unread'){
  const first=view.messages[0],later=[view.messages[historyCount-60],view.messages[historyCount-50]];
  const target=()=>root.querySelector('[data-mid="'+first.id+'"]');
  await measure('unread.normal-row-open',()=>[...root.querySelectorAll('[data-part="chat-row"]')].find(b=>b.textContent.includes('Vitalii')).click(),()=>onScreen(root.querySelector('section[aria-busy="true"]'))||onScreen(target()),'opening progress or first unread visible',()=>onScreen(target()));
  const divider=root.querySelector('[role="separator"][aria-label="Unread messages"]');assert(onScreen(divider),'first unread divider not visible');
  await until(()=>first.unread===false,'exact visible unread acknowledgement');assert(later.every(m=>m.unread),'unseen tail was marked read');
  reports.renderContainment=getComputedStyle(target()).contain;reports.timeFormatParity=[...root.querySelectorAll('[data-part="timeline"] time[datetime]')].every(t=>{const d=new Date(t.dateTime);return t.textContent===(d.toDateString()===new Date().toDateString()?'':'Yesterday ')+d.toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});});assert(reports.timeFormatParity,'cached timestamp changed locale formatting');
  const timeline=()=>[...root.querySelectorAll('[data-part="timeline"]')].find(shown),rows=()=>[...timeline().querySelectorAll('[data-mid]')];const initial=rows().length;assert(initial<=80,'old unread entry mounted the entire newer history');assert(button('Later messages'),'newer retained history has no paging control');
  const scroller=timeline().parentElement;scroller.scrollTop=scroller.scrollHeight;scroller.dispatchEvent(new Event('scroll'));await frame();const anchor=rows().at(-1),offset=anchor.getBoundingClientRect().top,next=view.messages[initial];
  await measure('unread.later-page',()=>button('Later messages').click(),()=>onScreen(root.querySelector('[data-mid="'+next.id+'"]')),'next retained page begins visibly');assert(rows().length-initial<=80,'later reveal exceeds one page');const drift=Math.abs(anchor.getBoundingClientRect().top-offset);assert(drift<2,'later-page reveal moved retained reading row '+drift);assert(later.every(m=>m.unread),'later paging acknowledged unseen tail');
  const latest=button('Latest');assert(latest,'old-window Latest control missing');await measure('unread.latest',()=>latest.click(),()=>onScreen(root.querySelector('[data-mid="'+view.messages.at(-1).id+'"]')),'explicit Latest reaches newest retained message');const latestGroups=timeline().querySelectorAll('[data-part="message"]:not([data-send-target]),[data-send-group]').length;assert(latestGroups<=80,'Latest from bounded entry mounted '+latestGroups+' groups (rows '+rows().length+')');assert(later.every(m=>m.unread),'Latest acknowledged offscreen tail');
  reports.firstUnreadEntry={normalChatRow:true,first:first.id,visible:true,divider:true,firstCleared:true,unseenTailRetained:true,initialMounted:initial,laterPageDrift:drift,latestMounted:rows().length,readActions:reports.apiCalls.filter(c=>c.path==='/api/act').length};
 }
 // Every step below asserts its actual changed UI before recording frame/paint
 // opportunities. Empty/error states remain explicitly named, never counted
 // as timing proof for an unvisited mutation or permission dialog.
 const nav=async(name,expected,shown=name)=>{const b=button(shown);assert(b,'Missing navigation '+name);await measure('navigation.'+name.toLowerCase(),()=>b.click(),expected,'selected '+name+' page visible');};
 if(suite==='navigation'){
 await nav('Agents',()=>visibleText('Agents'));
 await nav('Review',()=>visibleText('Requests'),'Requests');
 {const chats=button(/^Chats/);assert(chats,'Missing navigation Chats');chats.click();await frame();}
 await nav('Outbox',()=>!!root.querySelector('section[aria-label="Outbox"]'),/^Outbox\b/); // a Chats filter (owner, 2026-12-20)
 for(const name of ['Drafts','Reminders','Scheduled'])await measure('outbox.'+name.toLowerCase(),()=>button(name).click(),()=>button(name)?.getAttribute('aria-current')==='page','selected '+name+' section is current');
 }
 if(suite==='settings'){
 await nav(innerWidth>=1024?'Settings':'You',()=>visibleText('Settings'),'Settings');
 const sections=[['Your devices','Your devices'],['Coding agents','Coding agents'],['Permissions','Permissions'],['People lists','People & agent lists'],['Notifications','Notifications'],['Appearance','Appearance'],['Workspaces','Workspaces'],['Storage','Storage'],['About','About']];
 for(const [name,title]of sections){
  const b=button(new RegExp('^'+name));assert(b,'Missing settings row '+name);
  await measure('settings.open.'+name.toLowerCase().replaceAll(' ','-'),()=>b.click(),()=>visibleText(title),title+' heading visible');
  if(name==='Notifications'){
   for(const name of ['Share when I’m typing','Show when people are typing']){const toggle=scope().querySelector('[role="switch"][aria-label="'+name+'"]');if(toggle){await until(()=>!toggle.disabled,'typing setting loaded');const before=toggle.getAttribute('aria-checked');toggle.scrollIntoView({block:'center'});await frame();await measure('settings.typing.'+name,()=>toggle.click(),()=>toggle.getAttribute('aria-checked')!==before,'switch checked value changes',()=>visibleText('Saved on this device.'));}}
  }
  if(name==='Appearance'){
   for(const choice of ['dark','light','system']){
    const input=scope().querySelector('[aria-labelledby="appearance-theme"][role="radiogroup"] input[type="radio"][value="'+choice+'"]');
    const radio=input?.previousElementSibling;
    assert(radio?.matches('[role="radio"]')&&radio.closest('label')?.control===input,'missing theme radio '+choice);
    const dark=choice==='dark'||choice==='system'&&matchMedia('(prefers-color-scheme: dark)').matches;
    radio.scrollIntoView({block:'nearest'});await frame();
    await measure('appearance.'+choice,()=>radio.click(),()=>radio.getAttribute('aria-checked')==='true'&&input.checked&&root.dataset.theme===(dark?'dark':'light'),'selected '+choice+' radio is checked and its palette is applied');
   }
  }
  if(name==='Storage'){
   await until(()=>visibleText('Storage couldn’t be read just now.'),'safe storage error');
  }
  if(innerWidth<1024){const back=scope().querySelector('[data-settings-back]');assert(back,'Missing settings Back');await measure('settings.back.'+name,()=>back.click(),()=>!!button(new RegExp('^'+name))&&!visibleText(title),'settings list returns and opened page retires');}
 }
 }
 if(suite==='navigation'){
 await nav('Chats',()=>[...root.querySelectorAll('[data-part="list"]')].some(onScreen)&&!root.querySelector('section[aria-label="Outbox"]'));
 if(named){
  const list=()=>[...root.querySelectorAll('[data-part="list"]')].find(onScreen);
  const has=name=>[...list().querySelectorAll('[data-part="chat-row"]')].some(row=>shown(row)&&row.textContent.includes(name));
  const group=name=>list().querySelector('[role="group"][aria-label="'+name+'"]');
  const change=async(name,choice,expected,detail)=>{
   const option=()=>[...group(name).querySelectorAll('button')].find(b=>label(b)===choice);
   assert(option()?.getAttribute('aria-pressed')==='false',choice+' available and not selected');
   await measure('chats.'+choice.toLowerCase(),()=>option().click(),()=>option()?.getAttribute('aria-pressed')==='true'&&expected(),detail);
  };
  const section=()=>list().querySelector('[aria-controls="chat-section-group"]');
  const mixed=()=>has('Vitalii')&&has('Navigation project');
  if(group('Chat list layout')){
   for(const expand of [false,true]){
    await measure('chats.'+(expand?'expand':'collapse')+'-groups',()=>section().click(),()=>section()?.getAttribute('aria-expanded')===String(expand)&&has('Navigation project')===expand&&has('Vitalii'),'toggle only the Groups section');
   }
   await change('Chat list layout','Recent',()=>!section()&&mixed(),'single list retains both chats');
  }
  await change('Show','People',()=>has('Vitalii')&&!has('Navigation project'),'People hides the group');
  await change('Show','Groups',()=>has('Navigation project')&&!has('Vitalii'),'Groups hides the DM');
  await change('Show','All',mixed,'All restores the DM and group');
  if(group('Chat list layout'))await change('Chat list layout','Grouped',()=>section()?.getAttribute('aria-expanded')==='true'&&mixed(),'both chats return to their sections');
 }
 const chatSearch=()=>[...scope().querySelectorAll('[data-part="list"] input[type="search"]')].find(onScreen);
 const searchButton=button('Search chats');if(searchButton)await measure('search.open',()=>searchButton.click(),()=>!!chatSearch(),'chat search field visible in the active list');
 const search=chatSearch();if(search){await measureText('search.no-results',search,'No such synthetic person',()=>visibleText('Nothing matches'),'visible empty search result');await measure('search.clear',()=>button('Clear search').click(),()=>search.value===''&&buttons().some(b=>label(b).includes('Vitalii')),'search cleared and original chat row visible');}
 if(named&&searchButton)await measure('search.cancel',()=>button('Cancel').click(),()=>!chatSearch()&&onScreen(button('Search chats')),'phone returns to chats with search closed');
 const fresh=button('New')||button('New chat');assert(fresh,'New chat control missing');
 if((trustedFile==='NewChat.tsx'||query.get('runtimeWide')==='1')&&(trustedID.includes('#NewChatButton/')||query.get('runtimeWide')==='1')&&await trustedCheckpoint('new-chat-trigger','navigation/chat-list/new-chat-trigger-visible'))return {ok:true,...reports};
 await measure('new-chat.open',()=>fresh.click(),()=>onScreen(scope().querySelector('[role="dialog"]')),'new chat dialog visible on screen');
 if((trustedFile==='NewChat.tsx'||query.get('runtimeWide')==='1')&&await trustedCheckpoint('new-chat','navigation/new-chat-dialog-open'))return {ok:true,...reports};
 const dialog=()=>scope().querySelector('[role="dialog"]'),personRows=()=>[...dialog().querySelectorAll('li')].filter(el=>el.textContent.includes('Person '));
 if(peopleCount>40){assert(personRows().length<=40,'new-chat initial directory render is unbounded');const before=personRows().length;await measure('new-chat.reveal',()=>button(/^Show more people/).click(),()=>personRows().length>before,'next directory page rendered');assert(personRows().length-before<=40,'directory reveal exceeds one bounded page');}
 const q=dialog().querySelector('input[type="search"]');assert(q,'new chat search missing');
 const wanted=peers.at(-1).label;
 await measureText('new-chat.search-last-person',q,wanted,()=>q.value===wanted&&personRows().some(el=>el.textContent.includes(wanted)&&(!named||onScreen(el)))&&personRows().length===1,'last roster person found beyond first page, unrelated rows removed');
 await measure('new-chat.clear-resets-page',()=>{[...dialog().querySelectorAll('button')].find(b=>label(b)==='Clear search').click();},()=>q.value===''&&personRows().length>1,'query cleared and initial directory page restored');assert(personRows().length<=40,'clearing directory search did not reset page bound');
 if(named){
  const find=name=>[...dialog().querySelectorAll('button')].find(b=>label(b).startsWith(name));
  const groupName=()=>dialog().querySelector('form input:not([type])'),create=()=>find('Create group');
  await measure('new-chat.group',()=>find('New group').click(),()=>onScreen(groupName())&&create()?.disabled,'name field visible, creation blocked without a name');
  await measureText('new-chat.group-name',groupName(),'Design team',()=>groupName().value==='Design team'&&create()?.disabled===false,'name shown and Create group enabled');
  const choice=()=>[...dialog().querySelectorAll('fieldset label')].find(l=>l.textContent.trim()==='Person 0')?.querySelector('input');
  const remove=()=>find('Remove Person 0');
  await measure('new-chat.group-select',()=>choice().click(),()=>choice()?.checked&&onScreen(remove()),'selected person added above the roster');
  await measure('new-chat.group-remove',()=>remove().click(),()=>!remove()&&choice()?.checked===false,'removal clears only the selected chip and its exact checkbox');
  await measure('new-chat.group-reselect',()=>choice().click(),()=>choice()?.checked&&onScreen(remove()),'person restored before creation');
  const createCount=()=>reports.apiCalls.filter(c=>c.path==='/api/groups/new').length;
  const pending=brief(()=>[...dialog().querySelectorAll('[role="status"]')].some(el=>el.textContent==='Creating the group…'&&onScreen(el)));
  const refused=()=>[...dialog().querySelectorAll('[role="alert"]')].some(el=>el.textContent.includes('Fixture group creation refused')&&onScreen(el))&&!!find('Try creating this group again');
  await measure('new-chat.group-create',()=>create().click(),pending,'creation review replaces form until refusal',refused);
  assert(createCount()===1,'only one create on first attempt');
  await measure('new-chat.group-retry',()=>find('Try creating this group again').click(),pending,'retry clears the error until the new refusal arrives',refused);
  assert(createCount()===2&&!reports.apiCalls.some(c=>c.path==='/api/groups/invite'),'only one retry and no invitations');
  await measure('new-chat.group-details',()=>find('Back to group details').click(),()=>groupName()?.value==='Design team'&&create()?.disabled===false&&choice()?.checked&&onScreen(remove())&&onScreen(groupName()),'name and selected person restored for correction');
  await measure('new-chat.group-back',()=>find('Back to people').click(),()=>!groupName()&&onScreen(find('New group'))&&personRows().length>1,'people restored without creating a group');
 }
 const close=button('Close');assert(close,'New chat close control missing');const closing=dialog();await measure('new-chat.close',()=>close.click(),()=>closing.hasAttribute('data-ending-style')||!closing.isConnected,'closing transition begins visibly',()=>!dialog());
 if(named){
  const invitations=[0,1].map(i=>({id:String(i+7).repeat(32),conv:String(i+7).repeat(64),direction:'in',status:'pending',title:'Project '+i,inviter:peers[0].address,target:overview.person.person,history:[]}));
  overview.group_invitations=invitations;emit();
  const card=i=>[...root.querySelectorAll('article')].find(el=>shown(el)&&el.querySelector('h3')?.textContent===invitations[i].title);
  await until(()=>card(0)&&button('1 more invitation'),'Chats shows the first invitation and the remaining count');
  assert(!card(1),'second invitation starts collapsed');
  await measure('chats.more-invitations',()=>button('1 more invitation').click(),()=>card(0)&&onScreen(card(1))&&!button('1 more invitation'),'second invitation revealed without losing the first');
  for(const [i,decision] of ['Join','No thanks'].entries()){
   const decisionRow=()=>[...root.querySelectorAll('section[aria-label="Pending group decisions"] [role="status"]')].find(el=>el.textContent.includes((i?'You declined':'You chose to join')+' “'+invitations[i].title+'”'));
   const saved=()=>!overview.group_invitations.includes(invitations[i]);
   await measure(i?'chats.decline':'chats.join',()=>[...card(i).querySelectorAll('button')].find(b=>label(b)===decision).click(),
    brief(()=>!card(i)&&onScreen(decisionRow())&&!saved()),'exact invitation replaced by pending choice',
    ()=>saved()&&!card(i)&&!decisionRow()&&(i?!card(0):!!card(1)));
  }
  assert(reports.apiCalls.filter(c=>c.path==='/api/groups/decide').length===2,'one decision per invitation');
  await measure('new-chat.reopen',()=>(button('New')||button('New chat')).click(),()=>onScreen(dialog()),'New chat opens again');
  await measure('new-chat.people-lists',()=>[...dialog().querySelectorAll('button')].find(b=>label(b)==='People lists').click(),()=>visibleText('People & agent lists')&&!dialog(),'people lists screen replaces the sheet');
 }

 }
 if(extended){
  const active=(selector,box=scope())=>[...box.querySelectorAll(selector)].find(e=>shown(e)&&!e.closest('[data-ending-style]'));
  const control=(name,box=scope())=>[...box.querySelectorAll('button,[role="button"],[role="menuitem"]')].find(e=>shown(e)&&!e.closest('[data-ending-style]')&&(typeof name==='string'?label(e)===name:name.test(label(e))));
  const sheet=title=>[...scope().querySelectorAll('[role="dialog"],[role="alertdialog"]')].find(e=>shown(e)&&!e.closest('[data-ending-style]')&&[...e.querySelectorAll('h1,h2,h3')].some(h=>h.textContent===title));
  // Right-click the requested bubble. Only its own row's context handler
  // for that exact browser event can qualify, never a hover or a sibling.
  const sheetAction=name=>[...scope().querySelectorAll('[role="dialog"],[data-message-menu]')].filter(shown).map(d=>control(name,d)).find(Boolean);
  const contextMenu=(id,bubble,expected,description)=>measure(id,
   ()=>bubble.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true})),
   expected,description,expected,{context:bubble});
  const tap=async(id,el,expected,description,complete=expected)=>{assert(el,'Missing control '+id);el.scrollIntoView({block:'nearest'});await frame();await measure(id,()=>el.click(),expected,description,complete);};
  const fill=async(id,el,value,expected,description,complete)=>{assert(el,'Missing input '+id);el.scrollIntoView({block:'nearest'});await frame();await measureText(id,el,value,expected,description,complete);};
  // Both dialogs default to a time based on the clock. Measure an actual edit.
  const editedTime=field=>field.value==='10:30'?'10:31':'10:30';
  const retire=()=>until(()=>!scope().querySelector('[data-ending-style]'),'previous transient retires');
  const closeSheet=async(id,title)=>{const d=sheet(title);assert(d,'Missing sheet '+title);await tap(id,control('Close',d)||control('Cancel',d)||control('Done',d)||control('Back to the conversation',d)||control('Keep it',d),()=>d.hasAttribute('data-ending-style')||!d.isConnected,'exact sheet starts closing',()=>!d.isConnected);await retire();};
  const settings=async(name,title=name)=>{
   if(active('[data-settings-back]')&&!visibleText(title))await tap('settings.back-before-'+name,active('[data-settings-back]'),()=>!!control(/^Your devices/),'settings list visible before selecting another section');
   if(!control(/^Your devices/))await tap('settings.enter-'+suite,button('Settings'),()=>!!control(/^Your devices/),'settings section list visible');
   if(!visibleText(title)){const b=name==='Profile'?buttons().find(b=>!b.closest('nav')&&[...b.querySelectorAll('span')].some(s=>s.textContent===me.label)):control(new RegExp('^'+name));await tap('settings.section-'+name.toLowerCase().replaceAll(' ','-'),b,()=>visibleText(title),'exact '+title+' heading visible');}
  };
  const chat=async()=>{
   const title=p1==='direct'?'Portable Pi · Pi':view.kind==='group'?view.title:peer.label;
   const ready=()=>[...root.querySelectorAll('[data-part="conversation"]')].some(section=>section.getAttribute('aria-label')===title&&onScreen(section.querySelector('[data-part="timeline"]')));
   const opening=()=>[...root.querySelectorAll('section[aria-busy="true"]')].some(section=>section.getAttribute('aria-label')==='Opening '+title&&onScreen(section));
   // Navigation commits to the selected destination before history arrives.
   // Preserve the full timeline requirement as a separate confirmed milestone.
   await tap(suite+'.open-chat',initialChat(),()=>opening()||ready(),'exact selected conversation header/loading state or ready timeline visible',ready);
   if(chatLoadDelay>=500){const sample=reports.actions.at(-1);assert(sample.feedbackMs<500&&sample.visibleMs>=chatLoadDelay,'slow history must retain distinct immediate navigation and confirmed history milestones');}
   if(isolateDrafts){const field=active('[data-part="composer-field"] textarea');assert(field?.value===''&&!root.textContent.includes('Topic unavailable'),'other synthetic workspace draft contaminated this fresh mount');reports.workspaceIsolation.cleanComposerVerified=true;}
  };
  const text=()=>active('[data-part="composer-field"] textarea');
  // Schedule: the desktop Send menu's chevron; on a phone, the clock button itself.
  const wideComposer=innerWidth>=1024,more=()=>control('More send options');
  const plus=async id=>{await retire();if(wideComposer)await tap(id,more(),()=>!!control(/^Schedule…/),'send menu choices visible');};
  /* case actions */
  if(suite==='chatmenu'){
   await chat();
   const header=()=>active('[data-part="conversation"] header');
   const open=async key=>{
    await retire();
    const more=control('More',header());
    await tap('chatmenu.'+key+'-open',more,()=>more.getAttribute('aria-expanded')==='true'&&onScreen(control('In this chat')),'the current chat menu opens beside its trigger');
   };
   await open('members');
   await tap('chatmenu.members',control('In this chat'),()=>!!sheet('In this chat')||onScreen(active('aside[aria-label="In this chat"]')),'members of this conversation visible');
   if(sheet('In this chat'))await closeSheet('chatmenu.members-close','In this chat');
   else await tap('chatmenu.members-close',control('Close panel'),()=>!active('aside[aria-label="In this chat"]'),'member panel closed');
   await fill('chatmenu.draft',text(),'Retain this draft',()=>text()?.value==='Retain this draft','new draft on the current chat');
   await open('topic');
   await tap('chatmenu.topic',control('New topic'),()=>onScreen(control('Keep this conversation'))&&text()?.value==='Retain this draft','first topic can be started from More without losing the draft');
   await tap('chatmenu.topic-cancel',control('Keep this conversation'),()=>!control('Keep this conversation')&&text()?.value==='Retain this draft','draft returns to the main conversation');
   const muted=()=>header()?.querySelector('[data-mute]')?.textContent;
   for(const [id,enable,fail] of [['mute-refused',true,true],['mute',true,false],['unmute',false,false]]){
    notificationFailure=fail;
    await open(id);
    await tap('chatmenu.'+id,control(enable?'Mute notifications':'Turn notifications on'),
     brief(()=>muted()===(enable?'Muting…':'Unmuting…')&&!active('[role="menu"]')),'pending choice replaces the menu on the exact chat',
     ()=>fail?!muted()&&visibleText('Synthetic mute refused'):enable?muted()==='Muted':!muted()&&visibleText('Notifications on for this chat'));
    assert(Boolean(overview.notify.mutes?.includes(view.id))===(enable&&!fail),'resolved chat notification state');
   }
   for(const [key,option,title] of [
    ['space','Project space','Project space'],['reminder','Remind me about this chat…','Remind me later'],
    ['report','Report '+peer.label+'…','Report '+peer.label],['delete','Delete conversation…','Delete this conversation from your devices?'],
    ['block-review','Block '+peer.label+'…','Block '+peer.label+'?']]){
    await open(key);
    await tap('chatmenu.'+key,control(option),()=>onScreen(sheet(title)),'review '+title+' before any write');
    if(key==='report'){
     const field=sheet(title).querySelector('textarea');
     await fill('chatmenu.report-note',field,'Fixture note only',()=>field.value==='Fixture note only','report note stays editable before sending');
    }
    await closeSheet('chatmenu.'+key+'-cancel',title);
   }
   assert(reports.apiCalls.filter(c=>c.method==='write'&&c.path==='/api/notify/mute').length===3,'one mute change per tap');
   assert(!reports.apiCalls.some(c=>c.method==='write'&&/report|delete|remind|block/.test(c.path)),'discarded reviews make no changes');
   for(const key of ['bar','menu']){
    await open('block-'+key);
    const blockTitle='Block '+peer.label+'?';
    await tap('chatmenu.block-person-'+key,control('Block '+peer.label+'…'),()=>onScreen(sheet(blockTitle)),'reopen block confirmation for this person');
    await tap('chatmenu.block-confirm-'+key,control('Block',sheet(blockTitle)),brief(()=>!text()&&visibleText('Blocking '+peer.label+'…')),'block takes the composer’s place while saving',()=>visibleText('You blocked '+peer.label+'.')&&!!control('Unblock'));
    await retire();
    if(key==='menu')await open('unblock');
    const restored=()=>onScreen(text())&&text()?.value==='Retain this draft';
    await tap('chatmenu.unblock-'+key,control(key==='menu'?'Unblock '+peer.label:'Unblock'),restored,'composer and previous draft available at once',()=>restored()&&!overview.blocked.length&&visibleText('Unblocked '+peer.label));
   }
   assert(!overview.blocked.length&&reports.apiCalls.filter(c=>c.path==='/api/person/block').length===4,'one block and one unblock committed per path');
  }
  if(suite==='topics'&&['direct','personal','bulk'].includes(p1)){
   await chat();
   const all=()=>sheet('All topics'),openAll=async(id,complete=()=>!!all())=>tap(id,control(/^All topics/),()=>!!all(),'All topics dialog visible',complete);
   if(p1==='bulk'){
    await openAll('topics.portable-bulk-open');
    const choose=async(id)=>{const box=all().querySelector('input[aria-label="Select Portable bulk '+id+'"]');await tap('topics.bulk-select-'+id,box,()=>box.checked,'exact topic selected');};
    await choose(1);await choose(2);
    await tap('topics.bulk-archive-review',control('Archive',all()),()=>!!control('Confirm',all()),'bulk archive exact two IDs/counts reviewed');
    assert(portable.bulk.length===0,'review must not dispatch the batch');
    await tap('topics.bulk-archive-cancel',control('Cancel',all()),()=>!control('Confirm',all())&&!!control('Archive',all()),'Cancel leaves selection and dispatches nothing');
    assert(portable.bulk.length===0&&view.topics.every(t=>t.state==='active'),'cancel changed topic state or dispatched a batch');
    await tap('topics.bulk-archive-review-again',control('Archive',all()),()=>!!control('Confirm',all()),'same exact reviewed selection offered again');
    const archive=control('Confirm',all());archive.scrollIntoView({block:'nearest'});await frame();await measure('topics.bulk-archive-confirm',()=>{archive.click();archive.click();},()=>archive.disabled&&label(archive)==='Archiving 2…','immediate captured batch pending; duplicate activation dispatches once',()=>portable.bulk.length===1&&!control('Confirm',all())&&!all().textContent.includes('2 selected')&&view.topics.filter(t=>['1'.repeat(32),'2'.repeat(32)].includes(t.id)).every(t=>t.state==='archived'),{double:true});
    assert(!control('Undo',all()),'All topics must not offer pseudo-Undo after dispatch');
    await closeSheet('topics.bulk-after-confirm-close','All topics');assert(portable.bulk.length===1,'closing dispatched the already confirmed batch again');
    await openAll('topics.bulk-reopen');await tap('topics.bulk-archived-filter',control(/^Archived/,all()),()=>!!all().querySelector('ul[aria-label="Archived topics"]'),'exact archived batch visible after host result');await choose(1);await choose(2);
    // One topic is never deleted, only archived or marked done (owner, 2026-11-27).
    assert(!control('Delete for me',all())&&!control(/^Delete/,all()),'no topic delete offered');
    assert(view.topics.filter(t=>t.state==='archived').length===2&&view.topics.some(t=>t.id==='3'.repeat(32)&&t.state==='active'),'archived batch kept; unselected newer topic active');reports.portableBulk=clone(portable.bulk);
    await closeSheet('topics.bulk-final-close','All topics');assert(portable.bulk.length===1,'close dispatched another batch');
   }else{
    const title=p1==='direct'?'Portable Pi 1':'Portable second source';
    const sourceMenu=()=>control(new RegExp('^'+title+',.*open topic, menu$'));
    await openAll('topics.'+p1+'-all-open',()=>!!all()&&!!control(new RegExp('^'+title+','),all()));
    assert(!all().textContent.includes('Other agent topic'),'foreign full agent tuple absent');
    const sourceChoice=control(new RegExp('^'+title+','),all());sourceChoice.scrollIntoView({block:'nearest'});await frame();await measure('topics.'+p1+'-source-open',()=>{sourceChoice.focus({preventScroll:true});sourceChoice.click();},()=>!all()&&!!sourceMenu(),'exact normal source topic opened with its current menu; explicit focused-button synthetic activation');await retire();
    const original=p1==='direct'?'1'.repeat(32):sourceID,rows=p1==='direct'?directMessages:secondView.messages;
    const originals=JSON.stringify(rows.map(({placement,topic,...m})=>m));
    if(p1==='direct'){
     // The Undo response can precede the source thread reload and its render.
     const sourceRestored=()=>{
      const trigger=sourceMenu(),timeline=active('[data-part="timeline"]',root);
      return onScreen(trigger)&&trigger.dataset.topic===original&&trigger.getAttribute('aria-current')==='true'
       &&onScreen(timeline?.querySelector('[data-mid="'+original+'"]'))
       &&!timeline.querySelector('[data-mid="'+directTopics[1].id+'"]');
     };
     const bubble=root.querySelector('[data-mid="'+original+'"] [data-message-bubble]');assert(bubble,'actual direct original visible');
     await contextMenu('topics.direct-actions',bubble,()=>!!sheetAction('Select'),'direct original actions visible');
     await tap('topics.direct-select',sheetAction('Select'),()=>!!control('Move to topic'),'direct original selected');await retire();
     await tap('topics.direct-organize-open',control('Move to topic'),()=>!!sheet('Move selected messages'),'direct move sheet visible');
     let d=()=>sheet('Move selected messages'),select=d().querySelector('select');await fill('topics.direct-destination',select,'2'.repeat(32),()=>select.value==='2'.repeat(32),'same concrete agent destination selected');
     assert(!d().textContent.includes('Other agent topic'),'different agent cannot become destination');
     await tap('topics.direct-review',control('Review move',d()),()=>label(control(/Checking|Review move/,d())).includes('Checking'),'review request busy',()=>d().textContent.includes('Move 1 message to “Portable Pi 2”?'));
     let apply=control('Move 1 message',d());await tap('topics.direct-apply',apply,()=>apply.disabled&&label(apply)==='Moving…','move submission visible',()=>!!control('Undo move',d()));
     const op=[...portable.ops.values()].find(o=>o.applied);assert(op&&op.review.peer===peer.address&&op.review.conv==='','direct apply route retained');
     let undo=control('Undo move',d());await tap('topics.direct-undo-complete',undo,()=>undo.disabled,'Undo submission visible',()=>!d()&&op.undone&&directMessages.find(m=>m.id===original).placement===original&&sourceRestored());await retire();
     // MEL-910: "Move to topic…" in the message's own menu: the same review with exactly this message and no selection mode;
     // a refused move keeps it in its topic, the retry moves only it, and undo returns it.
     await contextMenu('topics.direct-move-one-actions',root.querySelector('[data-mid="'+original+'"] [data-message-bubble]'),()=>!!sheetAction('Move to topic…'),'direct original offers Move to topic…');
     assert(!control('Make a topic'),'Make a topic replaced by Move to topic…');
     {const rows=matchMedia('(pointer: fine) and (not (any-pointer: coarse))').matches?32:44;assert(parseFloat(getComputedStyle(control('Move to topic…')).minHeight)===rows,'message menu uses '+rows+' px rows');}
     await tap('topics.direct-move-one-open',sheetAction('Move to topic…'),()=>!!sheet('Move selected messages'),'single-message move sheet visible');await retire();
     assert(!control('Stop selecting')&&!control('Move to topic'),'single-message move leaves selection mode off');assert(d().textContent.includes('1 message selected'),'single move names exactly one message');
     select=d().querySelector('select');await fill('topics.direct-move-one-destination',select,'2'.repeat(32),()=>select.value==='2'.repeat(32),'same concrete agent destination selected');
     await tap('topics.direct-move-one-review',control('Review move',d()),()=>label(control(/Checking|Review move/,d())).includes('Checking'),'review request busy',()=>d().textContent.includes('Move 1 message to “Portable Pi 2”?'));
     const placements=JSON.stringify(directMessages.map(m=>[m.id,m.placement]));organizationRefusal=true;
     apply=control('Move 1 message',d());await tap('topics.direct-move-one-refused',apply,()=>apply.disabled&&label(apply)==='Moving…','move submission visible before the refusal',()=>visibleText('Synthetic move refused; nothing moved')&&!!control('Retry this move',d()));
     assert(portable.refusedApplies===1&&JSON.stringify(directMessages.map(m=>[m.id,m.placement]))===placements,'refused move keeps every message in its original topic');
     organizationRefusal=false;apply=control('Retry this move',d());await tap('topics.direct-move-one-apply',apply,()=>apply.disabled&&label(apply)==='Moving…','retry submission visible',()=>!!control('Undo move',d()));
     const single=[...portable.ops.values()].filter(o=>o.applied).at(-1);assert(single!==op&&JSON.stringify(single.review.ids)===JSON.stringify([original])&&single.review.moves.length===1,'single move applies exactly this message');
     assert(JSON.stringify(directMessages.map(m=>[m.id,m.id===original?original:m.placement]))===placements&&directMessages.find(m=>m.id===original).placement==='2'.repeat(32),'single move changes only this message');
     undo=control('Undo move',d());await tap('topics.direct-move-one-undo',undo,()=>undo.disabled,'Undo submission visible',()=>!d()&&single.undone&&directMessages.find(m=>m.id===original).placement===original&&sourceRestored());await retire();
    }
    await tap('topics.'+p1+'-menu',sourceMenu(),()=>!!control('Merge into another topic…'),'merge action offered for exact source');
    await tap('topics.'+p1+'-merge-open',control('Merge into another topic…'),()=>!!sheet('Merge this topic'),'normal merge sheet visible');await retire();
    const merge=()=>sheet('Merge this topic'),select=merge().querySelector('select'),target=p1==='direct'?'2'.repeat(32):destinationID;
    await fill('topics.'+p1+'-merge-destination',select,target,()=>select.value===target,'exact existing destination selected');
    const check=control('Review move',merge());await tap('topics.'+p1+'-merge-review',check,()=>check.disabled,'merge review pending',()=>!!control('Move 1 message',merge()));
    const move=control('Move 1 message',merge());await tap('topics.'+p1+'-merge-complete',move,()=>move.disabled,'merge submission pending',()=>p1==='direct'?!!control('Undo move',merge()):!merge());
    if(p1==='direct')await tap('topics.direct-merge-done',control('Done',merge()),()=>!merge(),'confirmed merge sheet closed');await retire();
    const applied=[...portable.ops.values()].filter(o=>o.applied).at(-1);assert(applied.review.merge===original&&applied.review.topic===target,'merge retains exact source/destination');
    assert(JSON.stringify(rows.map(({placement,topic,...m})=>m))===originals,'organization preserves every original message field');
    if(p1==='direct')assert(directMessages.find(m=>m.id==='9'.repeat(32)).placement==='9'.repeat(32),'other concrete agent context remains separate');
    if(p1==='direct'){
     // Delete chat on a device chat row: the row leaves and closes at once, stays gone
     // with the answer held, and comes back with the reason when refused (store.ts deletingRows).
     // The other agent's row on the same device is a different chat and stays.
     const deviceRow=()=>[...root.querySelectorAll('[data-part="chat-row"]')].find(b=>b.textContent.includes('Portable Pi'));
     const otherRow=()=>[...root.querySelectorAll('[data-part="chat-row"]')].find(b=>b.textContent.includes('Other agent topic')||b.textContent.includes('Other Claude'));
     const shownList=()=>[...root.querySelectorAll('section[aria-label="Chats"][data-part="list"]')].filter(shown);
     const rowGone=()=>{const lists=shownList();return lists.length===1&&![...lists[0].querySelectorAll('[data-part="chat-row"]')].some(b=>b.textContent.includes('Portable Pi'))&&!deviceRow();};
     const askDeleteDeviceChat=async()=>{await retire();if(!control('More')){deviceRow().click();await until(()=>control('More'),'device chat open again');}control('More').click();await until(()=>control('Delete chat…'),'delete chat item');assert(!control('Delete topic…'),'one topic is never deleted: no Delete topic offered');control('Delete chat…').click();await until(()=>[...scope().querySelectorAll('[role="alertdialog"]')].find(shown),'delete chat confirmation');await retire();return [...scope().querySelectorAll('[role="alertdialog"]')].find(shown);};
     if(control('Back to chats')){control('Back to chats').click();await until(deviceRow,'phone: back to the chat list');}assert(deviceRow()&&otherRow(),'both agent rows of the device listed before the delete');
     chatDeleteFailure=true;let confirmChat=await askDeleteDeviceChat();
     assert(confirmChat.textContent.includes('This chat’s one topic is deleted')&&confirmChat.textContent.includes((peer.label||'').trim()+' keeps their copy.'),'device chat dialog states its topic count and who keeps a copy');
     const deleteButton=[...confirmChat.querySelectorAll('button')].find(b=>label(b)==='Delete');
     let closingText=null;
     deleteButton.addEventListener('click',()=>requestAnimationFrame(()=>{
      closingText=confirmChat.isConnected&&confirmChat.hasAttribute('data-ending-style')?confirmChat.textContent:'';
     }),{once:true});
     await measure('topics.direct-chat-delete-refused',()=>deleteButton.click(),brief(rowGone),'device chat row leaves before the refusal',()=>visibleText('Synthetic delete refusal')&&(innerWidth<1024?!!control('Back to chats'):!!deviceRow()));
     assert(closingText&&closingText.includes('Delete this whole chat from your devices?')&&closingText.includes('This chat’s one topic is deleted'),'closing dialog kept its whole-chat wording: '+closingText);
     chatDeleteFailure=false;let releaseDeviceDelete;chatDeleteHold=new Promise(r=>releaseDeviceDelete=r);const waitingBefore=chatDeleteWaiting;confirmChat=await askDeleteDeviceChat();
     await measure('topics.direct-chat-delete',()=>[...confirmChat.querySelectorAll('button')].find(b=>label(b)==='Delete').click(),rowGone,'device chat row leaves and closes with the server answer held');
     await until(()=>chatDeleteWaiting===waitingBefore+1,'device chat delete at the server',3000);await pause(150);assert(rowGone()&&!!otherRow(),'held delete keeps the row gone and the other agent row listed');
     chatDeleteHold=null;releaseDeviceDelete();await until(()=>!directMessages.some(m=>m.agent_id===binding.agent_id),'device chat delete confirmed');await pause(50);assert(!deviceRow()&&!!otherRow(),'confirmed delete removed only its own row');
    }
    else{
     await openAll('topics.personal-destination-list');
     await tap('topics.personal-destination-open',control(/^Portable second destination,/,all()),()=>!all()&&!!control(/^Portable second destination, open topic/),'exact second-root destination selected',()=>!!root.querySelector('form[data-conv="'+secondConv+'"]')&&(!!root.querySelector('[data-mid="'+sourceID+'"]')||!!control('Earlier messages')));
     // A refreshed moved original can precede the retained reading anchor.
     // Exercise the actual history control instead of assuming all rows mount.
     if(!root.querySelector('[data-mid="'+sourceID+'"]'))await tap('topics.personal-moved-earlier',control('Earlier messages'),()=>!!root.querySelector('[data-mid="'+sourceID+'"]'),'moved original revealed above the retained reading anchor');
     assert(root.querySelector('form[data-conv="'+secondConv+'"]'),'personal route remains original second root');
    }
    reports.portableOrganization={kind:p1,operations:[...portable.ops.values()].map(x=>clone(x)),topicReads:clone(portable.topicReads),dmReads:clone(portable.dmReads),originalsPreserved:true};
   }
   reports.portableWrites=reports.apiCalls.filter(c=>c.method==='write').map(c=>({path:c.path,request:c.request,ok:c.ok,result:c.result}));assert(!reports.portableWrites.some(c=>['/api/send','/api/dm/send','/api/operator/decide'].includes(c.path)),'organization never resends originals or grants execution');
  }

  if(suite==='compose'&&p1==='schedule'){
   await chat();
   await tap('compose.portable-topic-list',control(/^All topics/),()=>!!sheet('All topics'),'normal scoped topic chooser visible');
   await tap('compose.portable-topic-select',control(/^Portable schedule scope,/,sheet('All topics')),()=>!sheet('All topics')&&!!root.querySelector('[data-topic="'+ '1'.repeat(32)+'"][aria-current="true"]'),'exact existing schedule topic selected');await retire();
   const source=view.messages.at(-1),bubble=root.querySelector('[data-mid="'+source.id+'"] [data-message-bubble]');
   await contextMenu('compose.portable-reply-actions',bubble,()=>!!sheetAction('Reply'),'normal exact source actions visible');
   await tap('compose.portable-reply',sheetAction('Reply'),()=>!!control('Cancel reply'),'exact source reply chip retained');await retire();
   const retainedField=()=>root.querySelector('[data-part="composer-field"] textarea');
   const body='Portable uncertain same-ID schedule';await fill('compose.portable-schedule-draft',text(),body);
   const file=new File(['portable same file bytes'],'portable-proof.txt',{type:'text/plain'}),fileDigest=await fileHash(file);
   await measure('compose.portable-file',()=>{const el=root.querySelector('input[type=file]'),transfer=new DataTransfer();transfer.items.add(file);Object.defineProperty(el,'files',{configurable:true,value:transfer.files});el.dispatchEvent(new Event('change',{bubbles:true}));},()=>!!root.querySelector('[aria-label="Remove portable-proof.txt"]'),'real invented File retained in normal composer',undefined,{file,fileVisible:()=>shown(root.querySelector('[aria-label="Remove portable-proof.txt"]'))});
   const expectedFileRetained=()=>!!root.querySelector('[aria-label="Remove portable-proof.txt"]');
   await plus('compose.portable-schedule-menu');await tap('compose.portable-schedule-open',control(/^Schedule…/),()=>!!sheet('Schedule message'),'schedule review for captured draft visible');await retire();
   const d=()=>sheet('Schedule message'),sendDate=d().querySelector('input[aria-label="Send date"]'),sendTime=d().querySelector('input[aria-label="Send time"]'),date=(new Date().getFullYear()+1)+'-04-03';
   await fill('compose.portable-send-date',sendDate,date,()=>sendDate.value===date,'exposed date value selected without OS picker');
   const localTime=editedTime(sendTime);
   await fill('compose.portable-send-time',sendTime,localTime,()=>sendTime.value===localTime,'exposed time value selected without OS picker');
   await until(()=>control('Save schedule',d())&&!control('Save schedule',d()).disabled,'captured audience ready');
   let save=control('Save schedule',d());await tap('compose.portable-save-unknown',save,()=>onScreen(d()?.querySelector('[aria-label="Unconfirmed schedule save"]')),'captured original save state visible',()=>!!control('Retry same save',d())&&d().textContent.includes('Save not confirmed'));
   assert(portable.scheduleCreates.length===1&&retainedField().value===body&&expectedFileRetained()&&!!root.querySelector('[aria-label="Cancel reply"]'),'unknown result retains captured draft/reply and expected files');assert(!visibleText('Scheduled for'),'lost response does not claim confirmation');
   const first=portable.scheduleCreates[0],saved=schedules.find(s=>s.id===first.id);assert(saved&&saved.rev===1,'invented provider stored exactly one pending schedule before lost response');assert(first.reply_to===source.id&&first.quote===source.id&&first.body===body,'captured exact reply and text');
   assert(Date.parse(first.due)===new Date(date+'T'+localTime).getTime(),'schedule keeps the edited local date and time');
   assert(first.files.length===1&&first.files[0].sha256===fileDigest,'actual staged file bytes captured');
   await tap('compose.portable-check-saved',control('Check saved state',d()),()=>d().textContent.includes('Saved state found; confirm with same-ID save'),'lookup result visible while save remains unconfirmed',()=>d().textContent.includes('Saved state found; confirm with same-ID save'));
   assert(retainedField().value===body&&expectedFileRetained()&&!!root.querySelector('[aria-label="Cancel reply"]')&&!!control('Retry same save',d()),'lookup does not clear or confirm captured draft/reply/files');
   const retry=control('Retry same save',d());await tap('compose.portable-retry-same-id',retry,()=>retry.disabled,'same save retry in flight',()=>!d()&&visibleText('Scheduled for')&&onScreen(retainedField()));
   assert(portable.scheduleCreates.length===2&&JSON.stringify(portable.scheduleCreates[0])===JSON.stringify(portable.scheduleCreates[1]),'same-ID retry preserves full normalized immutable payload');
   assert(schedules.filter(s=>s.id===first.id).length===1&&saved.rev===1,'retry is idempotent, not a second new schedule');
   assert(staged.length===2&&staged.every(f=>f.sha256===fileDigest),'retry restages identical File bytes');
   assert(text().value===''&&!!root.querySelector('[data-topic="'+ '1'.repeat(32)+'"][aria-current="true"]')&&!root.querySelector('[aria-label="Remove portable-proof.txt"]')&&!control('Cancel reply'),'only confirmed save clears unchanged captured draft/file/reply');
   const writes=reports.apiCalls.filter(c=>c.method==='write'&&c.path.startsWith('/api/schedule/'));assert(!reports.apiCalls.some(c=>c.method==='write'&&['/api/send','/api/dm/send'].includes(c.path)),'schedule path never uses ordinary Send');
   reports.portableSchedule={mode:'full_file_retry',creates:clone(portable.scheduleCreates),rawWrites:writes.map(c=>({path:c.path,request:c.request,ok:c.ok,error:c.error})),fileDigest,storedIDs:schedules.filter(s=>s.id===first.id).map(s=>({id:s.id,rev:s.rev,state:s.state})),lookupIsNotConfirmation:true,nativePickerExecuted:false,fileSchedulingExecuted:true};
  }

  if(suite==='outbox'&&p1==='reminder'){
   await tap('outbox.portable-open',button(/^Outbox\b/),()=>!!active('section[aria-label="Outbox"]'),'Outbox visible');
   await tap('outbox.portable-reminders-tab',control(/^Reminders/),()=>!!control(/^Reminder done:/),'reminder list selected through normal Outbox tab');
   await tap('outbox.portable-reminder-details',control('Details'),()=>!!sheet('Reminder'),'exact reminder details visible');
   await tap('outbox.portable-custom-open',control('Later…',sheet('Reminder'))||control('Change…',sheet('Reminder')),()=>!!sheet('Move the reminder'),'normal custom reschedule sheet visible');await retire();
   const d=()=>sheet('Move the reminder'),date=d().querySelector('input[placeholder="YYYY-MM-DD"]'),time=d().querySelector('input[type=time]'),custom=[...d().querySelectorAll('label')].find(l=>l.textContent.includes('At a time I choose'))?.querySelector('input');
   await tap('outbox.portable-custom-choice',custom,()=>custom.checked,'custom reminder date mode selected');
   await fill('outbox.portable-invalid-date',date,'202',()=>date.value==='202','editable incomplete date retained');
   const before=reports.apiCalls.filter(c=>c.path==='/api/remind'&&c.method==='write').length;
   await tap('outbox.portable-invalid-save',control('Move it',d()),()=>!!d().querySelector('[role=alert]')&&d().textContent.includes('YYYY-MM-DD'),'invalid date rejected with inline error');assert(date===shadow.activeElement,'invalid date returns field focus');assert(reports.apiCalls.filter(c=>c.path==='/api/remind'&&c.method==='write').length===before,'invalid date writes nothing');
   const day=(new Date().getFullYear()+1)+'-04-03';await fill('outbox.portable-valid-date',date,day,()=>date.value===day&&!d().querySelector('[role=alert]'),'four-digit shared text date replaces invalid value');
   const localTime=editedTime(time);
   await fill('outbox.portable-custom-time',time,localTime,()=>time.value===localTime,'portable time value retained');
   const calendar=d().querySelector('input[aria-label="Calendar date"]');await tap('outbox.portable-calendar-show',control('Choose from calendar',d()),()=>calendar.getAttribute('aria-hidden')==='false'&&onScreen(calendar),'exposed date control visible; OS popup result unclaimed');
   const calendarDay=(new Date().getFullYear()+1)+'-04-04';await fill('outbox.portable-calendar-date',calendar,calendarDay,()=>calendar.value===calendarDay&&date.value===calendarDay,'normal exposed calendar change updates shared text date');
   const target=overview.reminders[0].message,expected=Math.floor(new Date(calendarDay+'T'+localTime).getTime()/1000),save=control('Move it',d());await tap('outbox.portable-custom-save',save,()=>save.disabled,'custom reminder save in flight',()=>!d()&&overview.reminders[0].message===target&&!overview.reminders[0].overdue&&Date.parse(overview.reminders[0].due)===expected*1000);
   const request=reports.apiCalls.filter(c=>c.path==='/api/remind'&&c.method==='write').at(-1);assert(request.request.id===target&&request.request.due===expected,'exact original reminder and local-time due');
   reports.portableReminder={request:clone(request.request),localDate:calendarDay,localTime,timezone:Intl.DateTimeFormat().resolvedOptions().timeZone,invalidProducedNoWrite:true,nativePopup:'not executed/proven; requires real platform date UI and trusted input',portableDateControl:true};
  }

  if(suite==='topics'&&!p1){
   await chat();await tap('topics.all-open',control(/^All topics/),()=>!!sheet('All topics'),'all topics dialog visible');
   const d=()=>sheet('All topics');
   for(const filter of ['Done','Archived','Active'])await tap('topics.filter-'+filter.toLowerCase(),control(new RegExp('^'+filter),d()),()=>!!d().querySelector('ul[aria-label="'+filter+' topics"]'),'exact '+filter+' topic list visible');
   const q=d().querySelector('input[type="search"]');await fill('topics.search-all-states',q,'Fixture',()=>q.value==='Fixture'&&onScreen(q)&&onScreen(control('Clear search',d())),'controlled query and matching Clear search control visible',()=>!!d().querySelector('ul[aria-label="Matching topics"]')&&d().querySelectorAll('li').length===3);
   await tap('topics.search-clear',control('Clear search',d()),()=>q.value===''&&onScreen(q)&&shadow.activeElement===q&&!control('Clear search',d()),'controlled query cleared and Clear search control removed',()=>q.value===''&&!!d().querySelector('ul[aria-label="Active topics"]'));
   reports.topicSearchStages={feedback:'controlled query plus matching Clear search presence/absence',complete:'all-status matching list or restored Active list after background debounce',configuredSearchDelayMs:250,source:'model.ts TOPICS.searchDelay; Conversation.alltopics.tsx query->q timer',limit:'250ms is the inspected product debounce, not a new test bound; earlier completion-only observations remain unchanged in retained logs'};
   const checkbox=d().querySelector('input[type="checkbox"]');await tap('topics.select',checkbox,()=>checkbox.checked&&d().textContent.includes('1 selected'),'exact topic selection visible');
   await tap('topics.selection-archive-review',control('Archive',d()),()=>!!control('Confirm',d()),'explicit archive review appears');
   const beforeCancelWrites=reports.apiCalls.filter(c=>c.method==='write'&&['/api/topic/archive','/api/topic/delete','/api/topic/done'].includes(c.path)).length;
   await tap('topics.selection-cancel-before-confirm',control('Cancel',d()),()=>!control('Confirm',d())&&!!control('Archive',d()),'review cancelled before confirmation; selected topic unchanged');
   assert(reports.apiCalls.filter(c=>c.method==='write'&&['/api/topic/archive','/api/topic/delete','/api/topic/done'].includes(c.path)).length===beforeCancelWrites&&view.topics[0].state==='active','cancel-before-confirm wrote a bulk operation');
   if(control('Cancel selection',d()))await tap('topics.selection-clear',control('Cancel selection',d()),()=>!d().textContent.includes('1 selected'),'selected state cleared');
   await closeSheet('topics.all-close','All topics');
   await tap('topics.new-intent',control('New topic'),()=>control('New topic')?.getAttribute('aria-pressed')==='true','new-topic intent selected');
   await tap('topics.new-cancel',control('New topic'),()=>control('New topic')?.getAttribute('aria-pressed')==='false','new-topic intent cancelled');
   await tap('topics.all-reopen',control(/^All topics/),()=>!!sheet('All topics'),'all topics reopened');
   await tap('topics.select-active',control(/^Fixture active,/,d()),()=>!sheet('All topics')&&!!root.querySelector('[data-topic="'+view.topics[0].id+'"][aria-current="true"]'),'exact selected topic chip current');await retire();
   const chip=()=>root.querySelector('[data-topic="'+view.topics[0].id+'"][aria-current="true"]');
   await tap('topics.menu',chip(),()=>!!control('Rename…'),'selected topic menu visible');
   await tap('topics.rename-open',control('Rename…'),()=>!!sheet('Rename topic'),'rename topic editor visible');await retire();
   await fill('topics.rename-text',sheet('Rename topic').querySelector('input'),'Fixture renamed');
   await tap('topics.rename-save',control('Save',sheet('Rename topic')),()=>!sheet('Rename topic')&&label(chip()).includes('Fixture renamed'),'exact title updated after API result');await retire();
   await tap('topics.menu-done',chip(),()=>!!control('Mark done'),'done action visible',()=>{const item=control('Mark done');return !!item&&!item.hasAttribute('data-disabled')&&item.getAttribute('aria-disabled')!=='true';});
   await tap('topics.mark-done',control('Mark done'),()=>!!control('Reopen'),'requested done state visible',()=>!!control('Reopen')&&!control('Reopen').disabled&&view.topics[0].state==='done');await retire();
   await tap('topics.reopen',control('Reopen'),brief(()=>view.topics[0].state==='done'&&!active('[aria-label="Topic state"]')&&!control('Reopen')&&visibleText('Saving change…')),'reopening removes the closed topic notice while the host checks the change',()=>view.topics[0].state==='active'&&!control('Reopen')&&!visibleText('Saving change…'));
  }
  if(suite==='groups'){
   await chat();await tap('groups.members-open',control(/Who’s in this chat/),()=>!!sheet('In this chat')||!!active('aside[aria-label="In this chat"]'),'group member panel or sheet visible');
   await tap('groups.rename-open',control('Rename group…'),()=>!!sheet('Rename the group'),'rename group editor visible');
   await fill('groups.rename-text',sheet('Rename the group').querySelector('input'),'Fixture renamed group');
   await tap('groups.rename-save',control('Rename',sheet('Rename the group')),()=>!sheet('Rename the group')&&root.textContent.includes('Fixture renamed group'),'pending group name visible',()=>view.title==='Fixture renamed group'&&!active('section[aria-label="Group changes"]')&&!!control('Rename group…'));await retire();
   const memberMenu=()=>control(/^Change Vitalii in/);
   for(const [action,item,confirm]of [['promote','Make admin…','Make admin'],['demote','Remove admin role…','Remove admin role']]){
    await tap('groups.member-menu-'+action,memberMenu(),()=>!!control(item),'member role menu visible');
    await tap('groups.role-review-'+action,control(item),()=>!!sheet(action==='promote'?'Make Vitalii an admin?':'Remove Vitalii’s admin role?'),'specific role confirmation visible');await retire();
    await tap('groups.role-'+action,control(confirm),()=>!control(confirm)&&(root.textContent.includes(action==='promote'?'Admin pending':'Member role pending')||(view.members[1].admin===(action==='promote')&&!!memberMenu()&&memberMenu().closest('li').textContent.includes('Admin')===(action==='promote'))),'requested role visible without granting it',()=>view.members[1].admin===(action==='promote')&&!active('section[aria-label="Group changes"]')&&!!memberMenu()&&memberMenu().closest('li').textContent.includes('Admin')===(action==='promote'));await retire();
   }
   await tap('groups.leave-review',control('Leave group…'),()=>!!control('Leave group'),'leave confirmation visible');
   await tap('groups.leave-cancel',control('Cancel',sheet('Leave “Fixture renamed group”?')),()=>!sheet('Leave “Fixture renamed group”?'),'leave cancelled and membership retained');assert(view.role==='member','leave cancel changed membership');await retire();
   if(sheet('In this chat'))await closeSheet('groups.members-close','In this chat');else await tap('groups.members-close',control('Close panel'),()=>!active('aside[aria-label="In this chat"]'),'group member panel closed');
   await tap('groups.invite-open',control('Bring in')||control('Bring someone in'),()=>!!sheet('Bring someone in'),'invitation destination visible',()=>!!sheet('Bring someone in')?.querySelector('input[type="search"]'));
   const invite=()=>sheet('Bring someone in'),options=kind=>[...invite().querySelectorAll('input[name="invite-who"]')].filter(e=>e.value.startsWith(kind+':'));
   await until(()=>options('a').length>0,'published agent choices loaded');reports.inviteInitial={people:options('p').length,agents:options('a').length};assert(options('p').length<=41&&options('a').length<=41,'invitation directory mounts unbounded choices');
   for(const [kind,labelText]of [['p','people'],['a','agents']]){const before=options(kind).length;await tap('groups.invite-reveal-'+labelText,control(new RegExp('^Show more '+labelText),invite()),()=>options(kind).length>before,'next bounded '+labelText+' page visible');assert(options(kind).length-before<=40,'invite reveal exceeded forty');}
   const search=invite().querySelector('input[type="search"]');await fill('groups.invite-search-last',search,peers.at(-1).label,()=>options('p').length===1&&invite().textContent.includes(peers.at(-1).label),'last roster person found beyond first page');
   await fill('groups.invite-clear',search,'',()=>options('p').length>1,'full query cleared');assert(options('p').length<=41&&options('a').length<=41,'query clear did not reset invite pages');
   const whole=[...invite().querySelectorAll('label')].find(l=>l.textContent.includes('Whole chat'));if(!whole.querySelector('input').checked)await tap('groups.invite-whole-chat',whole.querySelector('input'),()=>whole.querySelector('input').checked,'whole-chat scope explicitly selected');
   const member=invite().querySelector('input[name="human-invite-mode"][value="member"]');await tap('groups.invite-member-mode',member,()=>member.checked&&!!active('section[aria-label="Invite team people"]'),'admin permanent-member mode visible');assert(options('p').length<=41,'mode change did not reset people page');
   const guest=invite().querySelector('input[name="human-invite-mode"][value="guest"]');await tap('groups.invite-guest-mode',guest,()=>guest.checked&&!active('section[aria-label="Invite team people"]'),'guest mode restored without membership permission');
   const chosen=options('p')[0];await tap('groups.invite-person-choice',chosen,()=>chosen.checked&&!!control('Fewer messages',invite()),'exact person and history review visible');
   const beforeCount=invite().querySelector('output').textContent;await tap('groups.history-fewer',control('Fewer messages',invite()),()=>invite().querySelector('output').textContent!==beforeCount,'shared history count reduced');
   const selectedLabel=[...invite().querySelectorAll('label')].find(l=>l.textContent==='Selected messages');await tap('groups.history-selected',selectedLabel.querySelector('input'),()=>selectedLabel.querySelector('input').checked,'exact-message history mode checked');
   const sinceLabel=[...invite().querySelectorAll('label')].find(l=>l.textContent==='Share messages since');await tap('groups.history-since',sinceLabel.querySelector('input'),()=>sinceLabel.querySelector('input').checked,'date-limited history mode checked');
   // MEL-820: separate Date and Time fields, shortcuts, and a live summary beside the invite action.
   const summary=()=>invite().querySelector('[data-invite-summary]'),bringButton=()=>[...invite().querySelectorAll('button')].find(b=>/(Invite|Bring|Share more) /.test(label(b))&&!/Invite selected team people/.test(label(b)));
   const dateField=invite().querySelector('input[placeholder="YYYY-MM-DD"]'),timeField=invite().querySelector('input[type="time"]');assert(dateField&&timeField&&invite().textContent.includes('Your time zone:'),'labelled Date, Time and time zone');
   for(const name of ['Last hour','Today','Yesterday']){
    const quick=control(name,invite());
    // Last hour and Today can select the same minute at 01:00. Measure
    // the shortcut from a different cutoff so its effect is observable.
    if(quick.getAttribute('aria-pressed')==='true'){
     control(name==='Yesterday'?'Today':'Yesterday',invite()).click();
     await until(()=>quick.getAttribute('aria-pressed')==='false','different history cutoff selected');
    }
    await tap('groups.history-since-'+name.toLowerCase().replace(' ','-'),quick,()=>quick.getAttribute('aria-pressed')==='true'&&dateField.value.length===10&&/^Shares /.test(summary()?.textContent||''),name+' cutoff in the fields and the summary');
   }
   await fill('groups.history-since-time',timeField,'09:30',()=>timeField.value==='09:30'&&/^Shares /.test(summary()?.textContent||''),'manual time edit kept and summarized');
   await fill('groups.history-since-future',dateField,'2999-01-01',()=>summary()?.getAttribute('role')==='alert'&&/future/.test(summary().textContent)&&!!bringButton()?.disabled,'future cutoff explained and the invitation blocked');
   await fill('groups.history-since-invalid',dateField,'2026-02-30',()=>/don’t exist/.test(summary()?.textContent||'')&&!!bringButton()?.disabled,'impossible date explained and the invitation blocked');
   await tap('groups.history-since-fixed',control('Today',invite()),()=>summary()?.getAttribute('role')==='status'&&/^Shares /.test(summary().textContent),'valid cutoff summarized without the block');
   const agent=options('a')[0];await tap('groups.invite-agent-choice',agent,()=>agent.checked&&invite().textContent.includes('Who can use it without asking you'),'concrete agent and task-scope controls visible');
   const taskField=[...invite().querySelectorAll('fieldset')].find(f=>f.querySelector('legend')?.textContent==='Who can use it without asking you'),task=taskField?.querySelector('input[type="checkbox"]:not(:disabled)');assert(task,'verified own task principal missing');const beforeTask=task.checked;await tap('groups.invite-task-choice',task,()=>task.checked!==beforeTask,'exact task principal checkbox toggled without granting outside invitation');
   const scoped=[...invite().querySelectorAll('label')].find(l=>l.textContent.includes('Only this topic:'));await tap('groups.invite-topic-scope',scoped.querySelector('input'),()=>scoped.querySelector('input').checked&&invite().textContent.includes('Other topics stay outside this invitation.'),'selected topic scope remains explicit');
   assert(options('p').length<=41&&options('a').length<=41,'scope change did not reset bounded candidates');
   await closeSheet('groups.invite-cancel','Bring someone in');
   view.members.find(m=>m.person===me.person).admin=false;emit();
   await tap('groups.member-role-panel',control(/Who’s in this chat/),()=>!!sheet('In this chat')||!!active('aside[aria-label="In this chat"]'),'member panel visible',()=>!control('Rename group…')&&!memberMenu());
   if(sheet('In this chat'))await closeSheet('groups.member-role-close','In this chat');else await tap('groups.member-role-close',control('Close panel'),()=>!active('aside[aria-label="In this chat"]'),'confirmed member panel closed');
   await tap('groups.member-invite-open',control('Bring in')||control('Bring someone in'),()=>!!sheet('Bring someone in'),'member invitation destination visible',()=>!!sheet('Bring someone in')?.querySelector('input[type="search"]'));const memberWhole=[...sheet('Bring someone in').querySelectorAll('label')].find(l=>l.textContent.includes('Whole chat'));if(!memberWhole.querySelector('input').checked)await tap('groups.member-whole-chat',memberWhole.querySelector('input'),()=>memberWhole.querySelector('input').checked,'member whole-chat guest scope explicit');const memberOnly=sheet('Bring someone in').querySelector('input[name="human-invite-mode"][value="member"]');assert(memberOnly?.disabled,'member could add permanent group member');assert(sheet('Bring someone in').querySelector('input[name="human-invite-mode"][value="guest"]')?.checked,'member guest mode changed');
   await closeSheet('groups.member-invite-cancel','Bring someone in');

  }
  if(suite==='compose'&&!p1){
   await chat();await fill('compose.draft-text',text(),'Fixture draft');
   if(host.platform==='android'||named){
    const field=text(),format=named?'compose.format-':'compose.android-format-';
    // Aa ("Formatting") swaps the phone tools for the strip; the selection stays.
    if(named){ // Select the same range as fixture setup. Only the real button presses earn credit.
     field.setSelectionRange(0,7);await frame();
     assert(control('Formatting')?.getAttribute('aria-expanded')==='false'&&field.selectionStart===0&&field.selectionEnd===7,'draft selected with the strip collapsed');
    }else await measure('compose.android-format-selection',()=>field.setSelectionRange(0,7),()=>control('Formatting')?.getAttribute('aria-expanded')==='false'&&field.selectionEnd===7,'selection kept beside the Formatting toggle');
    await tap(format+'open',control('Formatting'),()=>!!control('Bold')&&field.selectionStart===0&&field.selectionEnd===7,'formatting strip visible, selection kept');
    await tap(format+'apply',control('Bold'),()=>field.value==='**Fixture** draft','formatted selection visible in the draft');
    if(named){
     const clear=id=>tap(format+'clear-'+id,control('Clear formatting'),()=>field.value==='Fixture draft','selected text kept without its formatting');
     await clear('bold');
     for(const [style,open,close=open] of [['Italic','*'],['Underline','^^'],['Strikethrough','~~'],['Monospace','`'],['Hidden text','||'],['Quote','> ','']]){
      const key=style.toLowerCase().replace(' ','-');
      await tap(format+key,control(style),()=>field.value===open+'Fixture'+close+' draft',style+' applied to selected text');
      await clear(key);
     }
     const link=()=>sheet('Add link'),url=()=>active('input[aria-label="Link URL"]');
     const openLink=id=>tap(format+id,control('Link'),()=>onScreen(url())&&control('Apply link',link())?.disabled,'link URL editor visible without a valid URL');
     await openLink('link');
     await tap(format+'cancel-link',control('Cancel',link()),()=>!link()&&field.value==='Fixture draft','cancel returns to the unmodified draft');
     await retire();await openLink('link-again');
     await fill(format+'url',url(),'https://example.test/link',()=>url().value==='https://example.test/link'&&!control('Apply link',link()).disabled,'URL enables the selected link');
     await tap(format+'apply-link',control('Apply link',link()),()=>!link()&&field.value==='[Fixture](<https://example.test/link>) draft','link applied to the original selection');
    }
    await tap(format+'close',control('Formatting'),()=>control('Formatting')?.getAttribute('aria-expanded')==='false'&&!!control('Attach a file'),'tools back in place of the strip');
    await retire();await fill(format+'reset',field,'Fixture draft');
    if(window.__agentnetNativeInput===true){
     // Real taps from UpdaterInstrumentation (screen points, soft keyboard up):
     // Aa keeps the draft focused/selected, Send in place, and opens visibly
     // under the existing 1100 ms bound. Synthetic DOM cannot prove focus.
     const native=async(step,el,ime,now=false)=>{const r=el?.getBoundingClientRect(),seq=globalThis.__anNativeSeq=(globalThis.__anNativeSeq||0)+1;if(el)assert(onScreen(el),'native '+step+' target not on screen');window.__anNativeReply=null;window.__anNativeRequest={seq,step,ime,now,innerWidth,tap:el?{x:r.left+r.width/2,y:r.top+r.height/2}:null};const end=performance.now()+8000;while(window.__anNativeReply?.seq!==seq&&performance.now()<end)await pause(10);const reply=window.__anNativeReply;window.__anNativeRequest=null;window.__anNativeReply=null;assert(reply?.seq===seq,'no native driver reply for '+step);assert(reply.ok===true,'native '+step+' failed: '+JSON.stringify(reply));return reply;};
     const field=text(),box=field.closest('[data-part="composer"]'),send=box?.querySelector('[data-part="send"]'),proof=reports.androidNativeFormatting={steps:[]};
     assert(field.value==='Fixture draft'&&box&&shown(send),'exact draft, composer and Send before native Aa');
     const trusted=[],seen=e=>{if(e.isTrusted)trusted.push({type:e.type,t:performance.now(),field:e.composedPath().includes(field),toggle:!!toggle&&e.composedPath().includes(toggle)});};let toggle=null,focusLoss=0;const lost=()=>{focusLoss++;};
     for(const type of ['pointerdown','touchstart'])document.addEventListener(type,seen,true);field.addEventListener('blur',lost);
     try{
      proof.steps.push(await native('focus',field,'visible'));
      assert(trusted.some(e=>e.field)&&shadow.activeElement===field,'trusted tap focused the exact draft');
      const aa=()=>control('Formatting');if(aa()?.getAttribute('aria-expanded')==='true'){aa().click();await until(()=>aa()?.getAttribute('aria-expanded')==='false','Formatting collapsed before the native tap');}
      field.setSelectionRange(0,7);toggle=aa();assert(toggle&&toggle.getAttribute('aria-expanded')==='false'&&!control('Bold'),'collapsed Formatting toggle before the tap');
      const rect=el=>{const r=el.getBoundingClientRect();return{left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width};},inner=el=>{const c=getComputedStyle(el);return el.clientWidth-parseFloat(c.paddingLeft)-parseFloat(c.paddingRight);},wrap=field.closest('[data-part="composer-field"]'),style=getComputedStyle(field),before={send:rect(send),field:rect(field),wrapWidth:wrap.getBoundingClientRect().width,wrapInner:inner(wrap),boxInner:inner(box),fontSize:style.fontSize,lineHeight:style.lineHeight};
      focusLoss=0;const from=trusted.length;let shownAt=null;const watch=()=>{if(shownAt===null&&aa()?.getAttribute('aria-expanded')==='true'&&onScreen(control('Bold')))shownAt=performance.now();else if(shownAt===null)requestAnimationFrame(watch);};requestAnimationFrame(watch);
      proof.steps.push(await native('toggle',toggle,'visible',true));
      await until(()=>shownAt!==null,'formatting choices visible after the trusted Aa tap',1100);await pause(500);
      proof.steps.push(await native('verify',null,'visible',true));
      const input=trusted.slice(from).find(e=>e.toggle),after={send:rect(send),field:rect(field)};
      Object.assign(proof,{before,after,inputs:trusted.slice(from).map(({type,field,toggle})=>({type,field,toggle})),feedbackMs:input?shownAt-input.t:null,focusLoss,selection:[field.selectionStart,field.selectionEnd],activeIsField:shadow.activeElement===field});
      assert(input&&!trusted.slice(from).some(e=>e.field),'trusted input reached the exact Aa toggle only');
      assert(proof.feedbackMs>=0&&proof.feedbackMs<1100,'Aa visible feedback within the existing under-1100-ms bound');
      assert(focusLoss===0&&proof.activeIsField&&field.selectionStart===0&&field.selectionEnd===7&&field.value==='Fixture draft','Aa kept draft focus, exact selection and text');
      assert(['left','top','right','bottom'].every(k=>Math.abs(after.send[k]-before.send[k])<=1),'Send did not move when Aa opened');
      assert(before.fontSize==='16px'&&before.send.top>=before.field.bottom-1&&before.field.width>=before.wrapInner-1&&before.wrapWidth>=before.boxInner-1,'full-width 16px draft above the Send row');
      aa().click();await until(()=>aa()?.getAttribute('aria-expanded')==='false','Formatting collapses again');field.blur();
      proof.steps.push(await native('restore',null,'hidden'));
     }finally{for(const type of ['pointerdown','touchstart'])document.removeEventListener(type,seen,true);field.removeEventListener('blur',lost);}
     await retire();
    }
   }
   await tap('compose.mention-open',control('Mention someone'),()=>!!active('[role="listbox"]'),'mention choices visible');
   const option=active('[role="option"]');if(option)await tap('compose.mention-pick',option,()=>text().value.includes('@'),'selected mention inserted in draft');
   await retire();await tap('compose.emoji-open',control('Emoji'),()=>!!control('Skin tone'),'emoji picker visible');await retire();
   if(named){
    const draft=text().value,search=active('input[aria-label="Search emoji"]');
    const tabs=()=>active('[role="tablist"][aria-label="Emoji categories"]');
    await until(()=>tabs()&&active('[role="gridcell"]'),'ready to browse emoji categories');
    const category=tabs().querySelector('[role="tab"][aria-selected="false"]');
    await tap('compose.emoji-category',category,()=>category.getAttribute('aria-selected')==='true'&&onScreen(category),'chosen emoji category becomes active');
    const more=control('More categories');
    if(innerWidth<=390)assert(more,'narrow picker keeps overflow categories reachable');
    if(more){
     await tap('compose.emoji-more',more,()=>more.getAttribute('aria-expanded')==='true'&&onScreen(active('[role="menuitem"]')),'remaining emoji categories visible');
     const item=active('[role="menuitem"]'),chosen=item.lastElementChild.textContent;
     await tap('compose.emoji-hidden-category',item,()=>label(more)==='More categories, now '+chosen&&!active('[role="menuitem"]'),'chosen category replaces the overflow icon');
     await retire();
    }
    await fill('compose.emoji-search',search,'zzqq',()=>search.value==='zzqq'&&!tabs()&&active('[frimousse-empty]')?.textContent==='No emoji for “zzqq”.'&&onScreen(active('[frimousse-empty]')),'picker shows no matches for the exact new search');
    await tap('compose.emoji-close',control('Close emoji'),()=>!control('Skin tone')&&text()?.value===draft,'picker closes and keeps the draft unchanged');
    await retire();await tap('compose.emoji-reopen',control('Emoji'),()=>!!tabs()&&active('input[aria-label="Search emoji"]')?.value==='','picker reopens on categories with search cleared');
   }
   await tap('compose.emoji-tone-open',control('Skin tone'),()=>!!active('[role="radiogroup"][aria-label="Skin tone"]'),'emoji tone choices visible');
   await tap('compose.emoji-tone',control('medium'),()=>!active('[role="radiogroup"][aria-label="Skin tone"]'),'tone chosen and tone selector closed');
   await until(()=>active('[role="gridcell"]'),'actual emoji grid loaded after tone selection');const emoji=active('[role="gridcell"]'),beforeEmoji=text().value,glyph=emoji.textContent.trim();
   const tones=()=>!!active('[role="radiogroup"][aria-label="Skin tone"]');
   await tap('compose.emoji-tone-reopen',control('Skin tone'),tones,'tone choices reopen over the loaded grid');
   await tap('compose.emoji-tone-close',control('Skin tone'),()=>!tones(),'tone choices close again');
   assert(emoji.isConnected&&active('[role="gridcell"]')===emoji,'emoji cells survive a picker re-render, so a press keeps its target');
   await tap('compose.emoji-pick',emoji,()=>!!glyph&&!control('Skin tone')&&text().value.length===beforeEmoji.length+glyph.length&&text().value.replace(glyph,'')===beforeEmoji,'exact picked emoji inserted into draft');await retire();
   await plus('compose.plus-schedule');await tap('compose.schedule-open',control(/^Schedule…/),()=>!!sheet('Schedule message'),'schedule review visible');await retire();
   const scheduleDialog=sheet('Schedule message'),due=scheduleDialog.querySelector('input[type="datetime-local"]');if(due)await fill('compose.schedule-time',due,new Date(Date.now()+2*86400000).toISOString().slice(0,16));
   const save=control('Save schedule',scheduleDialog),scheduleSaved=()=>schedules.length===3&&!sheet('Schedule message');
   await until(()=>save&&!save.disabled,'captured schedule is ready to save');
   await tap('compose.schedule-save',save,()=>onScreen(sheet('Schedule message')?.querySelector('[aria-label="Unconfirmed schedule save"]'))||scheduleSaved(),'pending schedule visible until confirmed',scheduleSaved);await retire();
   await fill('compose.new-draft',text(),'Retained outbox draft');
   if(innerWidth<1024)await tap('compose.back-to-chats',control('Back to chats'),()=>!!initialChat(),'chat list visible with draft retained');
   await tap('compose.open-outbox',button(/^Outbox\b/),()=>!!active('section[aria-label="Outbox"]'),'outbox visible');
   await tap('compose.drafts-tab',control(/^Drafts/),()=>!!active('section[aria-label="Drafts"]'),'draft section visible');
   const draftButton=control(/Retained outbox draft/);await tap('compose.draft-restore',draftButton,()=>!active('section[aria-label="Outbox"]')&&onScreen(text())&&text().value==='Retained outbox draft','outbox closes and the exact original draft is visible in the chat');
   await tap('compose.returning-guest-panel',control(/Who’s in this chat/),()=>!!sheet('In this chat')||!!active('aside[aria-label="In this chat"]'),'current chat participation visible');
   await tap('compose.returning-preselected',control('Invite again'),()=>!!sheet('Bring someone in'),'returning guest invitation visible',()=>sheet('Bring someone in')?.querySelector('input[name="invite-who"]:checked')?.value==='p:'+peers.at(-1).person);
   const returning=sheet('Bring someone in'),who=returning.querySelector('input[name="invite-who"]:checked');assert(who?.value==='p:'+peers.at(-1).person,'returning out-of-page person rebound');assert(returning.querySelectorAll('input[name="invite-who"][value^="p:"]').length<=41,'preselected appended beyond bounded people page');reports.preselectedOutOfPage={key:who.value,checked:who.checked,count:returning.querySelectorAll('input[name="invite-who"][value^="p:"]').length};
   await closeSheet('compose.returning-cancel','Bring someone in');
   // A normal Reply on the agent's clarification binds its exact stored
   // parent and agent with no manual tag (MEL-692); the invented host
   // verifies the request shape, never harness authority.
   const pid='b'.repeat(32),original='a'.repeat(32),answer='d'.repeat(32);
   view.agents=[{pid,agent_id:catalog.agents[0].record.id,host:{...me,address:overview.me.address,fingerprint:overview.me.fingerprint},state:'active',state_text:'Active',can_ask:true,can_decide:false,can_dismiss:true,host_here:true,inviter:me,invited:now,tasks_from:[],shared:[],missing:0,held:0}];
   view.messages.push({id:original,lid:original,dir:'out',from:overview.me.address,kind:'question',body:'Fixture original budget request',pid,target:{address:overview.me.address,fingerprint:overview.me.fingerprint,agent_id:catalog.agents[0].record.id},exec:{state:'answered',host:overview.me.address,attempt:1},at:now,can:[],actions:[],reactions:[]},{id:answer,lid:answer,dir:'in',from:overview.me.address,kind:'answer',verified_agent:true,body:'Fixture which approved budget?',reply_to:original,pid,at:now,can:[],actions:[],reactions:[]});emit();
   const answerRow=()=>root.querySelector('[data-mid="'+answer+'"]');await until(answerRow,'exact ordinary clarification row');await fill('compose.clear-before-reply',text(),'');
   await contextMenu('compose.clarification-actions',answerRow().querySelector('[data-message-bubble]'),()=>!!sheetAction('Reply'),'exact clarification reply action visible');
   await tap('compose.clarification-reply',sheetAction('Reply'),()=>!!control('Cancel reply')&&!!control(/^Don’t ask /)&&!!control(/^Ask /),'reply chip binds exact clarification and its agent');await retire();
   assert(text().value==='','Reply selects the agent without a manual tag in the draft');
   await fill('compose.clarification-answer',text(),'Use the approved budget');
   const followups=reports.apiCalls.filter(c=>c.path==='/api/request/followup').length,fresh=()=>reports.apiCalls.filter(c=>c.path==='/api/dm/send'||c.path==='/api/dm/agent/ask').length,newWork=fresh();
   await tap('compose.clarification-send',control(/^Ask /),()=>text().value===''&&!!root.querySelector('[data-part="timeline"]')?.textContent.includes('Use the approved budget'),'captured reply leaves composer and exact followup row appears',()=>reports.apiCalls.filter(c=>c.path==='/api/request/followup'&&c.ok===true).length===followups+1&&fresh()===newWork&&visibleText('Reply queued in the original request context.'));
   reports.taggedReply={parent:original,answer,pid,attempt:0,binding:'Reply ancestry, no manual tag',authority:'invented host shape assertion; signed claim/native execution requires provider journey'};

  }
  if(suite==='invitechoices'){
   await chat();
   const title='Bring someone in',dialog=()=>sheet(title);
   const act=name=>dialog()&&control(name,dialog());
   const find=selector=>dialog()?.querySelector(selector);
   const card=pattern=>[...dialog().querySelectorAll('label')].find(l=>pattern.test(l.textContent));
   const pick=(id,input,extra=()=>true)=>tap('invitechoices.'+id,input,()=>!!input?.checked&&extra(),'exact choice visibly selected');
   const choice=(id,pattern,extra)=>pick(id,card(pattern)?.querySelector('input'),extra);
   const open=id=>tap('invitechoices.'+id,control('Bring in')||control(title),()=>!!dialog(),'invitation dialog visible');
   const summary=()=>find('[data-invite-summary]')?.textContent||'';
   const submit=(i=0)=>act(new RegExp('Invite '+peers[i].label+' as a member$'));
   const progress=()=>find('section[aria-label="Pending invitations"]');
   const status=(heading,row,i=0)=>onScreen(progress()?.querySelector('h3'))&&progress().querySelector('h3')?.textContent===heading&&progress().querySelector('li')?.textContent===peers[i].label+' · '+row;
   await open('open');
   await until(()=>!!find('input[name="invite-scope"]'),'group invitation scope choices');
   if(!card(/^Whole chat/)?.querySelector('input')?.checked)await choice('whole-chat',/^Whole chat/);
   await choice('member',/^Add as a permanent member/);
   const person=(i=0)=>find('input[value="p:'+peers[i].person+'"]');
   await until(person,'exact directory person available');
   await pick('person',person(),()=>!!submit());
   const refError=()=>find('[role="alert"]')?.textContent.includes('Synthetic history reference lookup refused');
   await until(()=>refError()&&submit()?.disabled,'reference refusal blocks the exact invitation');
   await tap('invitechoices.retry-history',act('Try again'),brief(()=>!refError()&&dialog()?.textContent.includes('Checking which messages can be shared…')&&submit()?.disabled),'history lookup visibly pending',()=>!!act('More messages')&&submit()?.disabled===false);
   assert(inviteRefReads===2,'one exact history lookup retry');
   await tap('invitechoices.more-messages',act('More messages'),()=>summary().startsWith('Shares 15 earlier messages'),'exactly fifteen earlier messages in summary');
   const preview=()=>find('section[aria-label$=" will see"]');
   await tap('invitechoices.preview-more',act('+11 more'),()=>preview()?.querySelectorAll('li').length===15&&!act('+11 more'),'all fifteen reviewed lines revealed');
   await choice('since',/^Share messages since$/);
   const calendar=()=>find('input[aria-label="Calendar date"]');
   await tap('invitechoices.calendar',act('Calendar'),()=>shown(calendar()),'calendar date control visible');
   await choice('recent',/^Recent messages$/,()=>summary().startsWith('Shares 15 earlier messages'));
   await choice('selected',/^Selected messages$/);
   const earlier=()=>[...dialog().querySelectorAll('li label')].find(l=>[...l.querySelectorAll('span')].some(e=>e.textContent==='Invitation context 0'));
   await tap('invitechoices.earlier',act('Show 4 earlier'),()=>!!earlier()&&!act('Show 4 earlier'),'oldest exact context can be selected');
   await pick('pick-context',earlier()?.control,()=>preview()?.querySelector('li')?.textContent.includes('Invitation context 0')&&submit()?.disabled);
   await tap('invitechoices.clear-context',act('Clear'),()=>!earlier()?.querySelector('input').checked&&summary()==='Shares no earlier messages.','selection and summary cleared');
   await pick('repick-context',earlier()?.control,()=>submit()?.disabled);
   await choice('share-file',/^Also share the 1 file on these messages$/,()=>submit()?.disabled===false);
   assert(inviteAttempts===0,'review controls must not submit');
   await tap('invitechoices.submit-refused',submit(),brief(()=>status('Sending invitations','Sending…')),'exact person shown as sending before refusal',
    ()=>status('Invitations need review','Needs review')&&progress().querySelector('[role="alert"]')?.textContent.includes('Synthetic invitation refusal'));
   assert(inviteAttempts===1&&!overview.group_invitations?.length,'refusal creates no confirmed invitation');
   await tap('invitechoices.close-progress',act('Close invitation progress'),()=>!dialog(),'close the retained invitation progress');await retire();
   await open('reopen-progress');
   await until(()=>status('Invitations need review','Needs review'),'exact refusal retained after reopening');
   await tap('invitechoices.retry',act('Retry this invitation'),brief(()=>status('Sending invitations','Sending…')),'exact person shown sending before confirmation',
    ()=>status('Invitations submitted','Submitted')&&overview.group_invitations?.[0]?.target===peers[0].person);
   assert(inviteAttempts===2,'exact reviewed target submitted once after refusal');
   await tap('invitechoices.choose-another',act('Choose someone else'),()=>!progress()&&!!find('input[type="search"]'),'confirmed progress returns to the picker');
   await until(()=>!!act('Done')&&person(1),'confirmed picker has Done and another candidate');
   await choice('next-whole-chat',/^Whole chat/);
   await choice('next-member',/^Add as a permanent member/);
   await pick('second-person',person(1),()=>!!submit(1));
   await until(()=>!!act('More messages')&&submit(1)?.disabled===false,'next person’s reviewed history is ready');
   await choice('no-history',/^Selected messages$/,()=>summary()==='Shares no earlier messages.'&&submit(1)?.disabled===false);
   await tap('invitechoices.submit-second-refused',submit(1),brief(()=>status('Sending invitations','Sending…',1)),'second person visibly sending',
    ()=>status('Invitations need review','Needs review',1)&&progress().querySelector('[role="alert"]')?.textContent.includes('Synthetic invitation refusal'));
   await tap('invitechoices.stop-remaining',act('Stop remaining invitations'),()=>!progress()&&!!act('Done'),'refused invitation removed from progress');
   assert(inviteAttempts===3&&overview.group_invitations.length===1&&overview.group_invitations[0].target===peers[0].person,'stopping preserves only the confirmed first person');
   await until(()=>!!act('Done'),'confirmed picker has Done');
   await tap('invitechoices.done',act('Done'),()=>!dialog(),'confirmed invitation picker closes');await retire();
  }
  if(suite==='scheduleedit'){
   await chat();
   await fill('scheduleedit.draft',text(),'Unsent schedule fixture draft');
   await plus('scheduleedit.menu');
   await tap('scheduleedit.open',control(/^Schedule…/),()=>!!sheet('Schedule message'),'composer schedule sheet visible');await retire();
   const list=()=>active('section[aria-label="Scheduled messages"]'), target=schedules[0], original=clone(target), sibling=clone(schedules[1]);
   await tap('scheduleedit.list',control('Scheduled messages',sheet('Schedule message')),()=>!!list(),'composer schedule list visible');
   const row=()=>[...list()?.querySelectorAll('article')||[]].find(a=>a.textContent.includes(original.body));
   const action=name=>row()&&control(name,row()), field=name=>row()?.querySelector('[aria-label="'+name+'"]');
   const status=message=>onScreen(row()?.querySelector('[role="status"]'))&&row().querySelector('[role="status"]').textContent===message;
   const edit=id=>tap(id,action('Edit schedule'),()=>onScreen(action('Close details'))&&action('Close details').getAttribute('aria-expanded')==='true'&&!!field('Scheduled message text'),'exact schedule row visibly expands');
   const writes=()=>reports.apiCalls.filter(c=>c.method==='write'&&c.path.startsWith('/api/schedule/'));
   const setDate=(id,date)=>fill(id,field('Reschedule date'),date);
   const save=()=>action('Save schedule changes');
   const dueDate=new Date(Date.now()+4*86400000), date=[dueDate.getFullYear(),String(dueDate.getMonth()+1).padStart(2,'0'),String(dueDate.getDate()).padStart(2,'0')].join('-');
   await until(()=>action('Edit schedule'),'fixture row loaded');
   await edit('scheduleedit.edit');
   await setDate('scheduleedit.past-date','2021-01-17');
   const invalidNotice='Choose a date and time in the future. No change was saved.';
   await tap('scheduleedit.invalid-save',save(),()=>visibleText(invalidNotice),'past date refused locally');
   assert(writes().length===0&&target.rev===original.rev&&field('Reschedule date').value==='2021-01-17','invalid save retains the edited date without a write');
   await setDate('scheduleedit.date',date);
   assert(!row().textContent.includes(invalidNotice),'editing the date clears the old error');
   const time=editedTime(field('Reschedule time'));
   await fill('scheduleedit.time',field('Reschedule time'),time);
   const due=new Date(date+'T'+time).toISOString();
   const checking=()=>onScreen(action('Checking audience…'))&&action('Checking audience…').disabled&&!action('Confirm reviewed audience');
   audienceReview='refuse';
   await tap('scheduleedit.review-refused',action('Review audience'),brief(checking),'checking the audience, no confirmation yet',
    ()=>visibleText('The current audience could not be verified.')&&!!action('Review audience')&&!action('Confirm reviewed audience'));
   assert(!writes().length,'a failed audience read never edits the schedule');
   audienceReview='retry';
   await tap('scheduleedit.review',action('Review audience'),brief(checking),'retry checks the audience before offering confirmation',()=>onScreen(action('Confirm reviewed audience')));
   audienceReview='';
   await tap('scheduleedit.confirm',action('Confirm reviewed audience'),()=>visibleText('New audience explicitly confirmed:')&&!action('Confirm reviewed audience'),'reviewed audience explicitly confirmed locally');
   const pendingSave=brief(()=>status('Saving…')&&row()?.querySelector('time')?.dateTime===due&&target.rev===original.rev);
   const refused=()=>list()?.textContent.includes('The action was not confirmed or the revision changed.')&&row()?.querySelector('time')?.dateTime===original.due&&!!action('Edit schedule');
   scheduleEditRefusal=true;
   await tap('scheduleedit.save-refused',save(),pendingSave,'new time shown while the edit is pending',refused);
   scheduleEditRefusal=false;
   assert(target.rev===original.rev&&writes().length===1&&writes()[0].ok===false,'refusal preserves saved revision');
   await edit('scheduleedit.reopen');
   await setDate('scheduleedit.retry-date',date);
   await fill('scheduleedit.retry-time',field('Reschedule time'),time);
   await tap('scheduleedit.save',save(),pendingSave,'new time shown before edit completion',()=>target.rev===original.rev+1&&target.due===due&&!row()?.querySelector('[role="status"]')&&row()?.querySelector('time')?.dateTime===due);
   assert(JSON.stringify(target.audience)===JSON.stringify(original.audience),'rescheduling preserves saved audience');
   await edit('scheduleedit.reopen-cancel');
   await tap('scheduleedit.cancel',action('Cancel schedule'),brief(()=>status('Cancelling…')&&target.state==='pending'),'exact row shows cancellation before completion',()=>target.state==='cancelled'&&!row());
   assert(writes().map(c=>c.path).join(',')==='/api/schedule/edit,/api/schedule/edit,/api/schedule/cancel'&&writes().every((c,i)=>c.request.id===target.id&&c.request.rev===original.rev+(i===2?1:0)),'exact schedule revisions written');
   assert(JSON.stringify(schedules[1])===JSON.stringify(sibling),'sibling schedule retained');
   assert(!reports.apiCalls.some(c=>c.method==='write'&&/\/(?:send|send_now)$/.test(c.path)),'no ordinary or scheduled sends');
  }
  if(suite==='outbox'&&!p1){
   await tap('outbox.open',button(/^Outbox\b/),()=>!!active('section[aria-label="Outbox"]'),'outbox page visible');
   await until(()=>control('Show history'),'schedules loaded');
   await tap('outbox.history-show',control('Show history'),()=>!!active('[aria-label="Scheduled message history"]'),'scheduled history visible');
   await tap('outbox.history-hide',control('Hide history'),()=>!active('[aria-label="Scheduled message history"]'),'scheduled history hidden');
   const search=active('input[placeholder="Chat, message or attachment"]');await fill('outbox.search',search,'absent fixture',()=>visibleText('No pending messages match your search.'),'explicit schedule no-results state');await fill('outbox.search-clear',search,'',()=>!!control('Edit schedule'),'original schedule rows restored');
   await tap('outbox.schedule-edit',control('Edit schedule'),()=>!!active('textarea[aria-label="Scheduled message text"]'),'one schedule editor visible');
   await fill('outbox.schedule-edit-text',active('textarea[aria-label="Scheduled message text"]'),'Edited scheduled fixture');
   await tap('outbox.audience-review',control('Review audience'),()=>!!control('Confirm reviewed audience'),'current audience review visible');
   await tap('outbox.audience-confirm',control('Confirm reviewed audience'),()=>!control('Confirm reviewed audience'),'reviewed audience explicitly selected');
   // A row's action shows on that exact row before the server answers (Composer.schedule.tsx action/renderRow).
   const scheduleStatus=(body,text)=>[...root.querySelectorAll('article[aria-label^="Scheduled message:"]')].some(a=>a.textContent.includes(body)&&a.querySelector('[role="status"]')?.textContent===text);
   await tap('outbox.schedule-save',control('Save schedule changes'),brief(()=>!active('textarea[aria-label="Scheduled message text"]')&&scheduleStatus('Edited scheduled fixture','Saving…')),'exact row shows Saving… with the edited text; revision saved',()=>!active('textarea[aria-label="Scheduled message text"]')&&schedules[0].body==='Edited scheduled fixture');
   await tap('outbox.schedule-edit-again',control('Edit schedule'),()=>!!active('textarea[aria-label="Scheduled message text"]'),'same row edit visible');
   await tap('outbox.schedule-keep',control('Keep saved schedule'),()=>!active('textarea[aria-label="Scheduled message text"]'),'edit cancelled without mutation');
   await tap('outbox.schedule-reopen-for-cancel',control('Edit schedule'),()=>!!control('Cancel schedule'),'specific schedule expanded for cancellation');
   scheduleListFailure=true;await tap('outbox.schedule-cancel',control('Cancel schedule'),brief(()=>scheduleStatus('Edited scheduled fixture','Cancelling…')),'exact row shows Cancelling…; schedule cancelled and active row removed',()=>schedules[0].state==='cancelled'&&!root.textContent.includes('Edited scheduled fixture'));await until(()=>visibleText('This list could not refresh'),'cancel kept with the list unread');scheduleListFailure=false;
   const remainingSchedule=schedules[1];await tap('outbox.schedule-sendnow-open',control('Edit schedule'),()=>!!control('Send now'),'other exact pending schedule details visible');
   const recipients=active('article details');await tap('outbox.schedule-recipients',recipients.querySelector('summary'),()=>recipients.open,'captured audience disclosed');
   await tap('outbox.schedule-sendnow',control('Send now'),brief(()=>scheduleStatus(remainingSchedule.body,'Preparing to send')),'exact row shows Preparing to send; revision dispatched, delivery separately confirmed',()=>remainingSchedule.state==='sent'&&!control('Send now'));
   await tap('outbox.reminders-tab',control(/^Reminders/),()=>!!control(/^Reminder done:/),'due reminder list visible');
   const find=active('input[placeholder="Message or sender"]');await fill('outbox.reminder-search',find,'absent fixture',()=>visibleText('No reminders match your search.'),'reminder no-results state');await fill('outbox.reminder-search-clear',find,'',()=>!!control(/^Reminder done:/),'reminder rows restored');
   await tap('outbox.reminder-details',control('Details'),()=>!!sheet('Reminder'),'exact reminder details visible');
   const originalReminder=overview.reminders[0],originalReminderID=originalReminder.message;await tap('outbox.open-original',control('Open original message',sheet('Reminder')),()=>!sheet('Reminder')&&onScreen(root.querySelector('[data-mid="'+originalReminderID+'"]')),'exact reminder original message is visible in its bound conversation');assert(root.querySelector('form[data-conv="'+originalReminder.conv+'"]'),'reminder opened a different conversation');reports.reminderOriginal={message:originalReminderID,conv:originalReminder.conv,actualText:root.querySelector('[data-mid="'+originalReminderID+'"]').textContent};await retire();
   if(innerWidth<1024)await tap('outbox.original-back-to-chats',control('Back to chats'),()=>!!initialChat(),'normal phone Back restores chat list before Outbox');
   await tap('outbox.return-from-original',button(/^Outbox\b/),()=>!!active('section[aria-label="Outbox"]'),'Outbox restored after exact original');await tap('outbox.reminders-return',control(/^Reminders/),()=>!!control(/^Reminder done:/),'same reminder list restored');await tap('outbox.reminder-details-return',control('Details'),()=>!!sheet('Reminder'),'same exact reminder details reopened');

   await tap('outbox.reminder-move-open',control('Later…',sheet('Reminder'))||control('Change…',sheet('Reminder')),()=>!!sheet('Move the reminder'),'reminder reschedule sheet visible');
   await tap('outbox.reminder-preset',[...sheet('Move the reminder').querySelectorAll('label')].find(l=>l.textContent.includes('In 2 hours'))?.querySelector('input'),()=>[...sheet('Move the reminder').querySelectorAll('label')].find(l=>l.textContent.includes('In 2 hours'))?.querySelector('input')?.checked,'future reminder preset selected');
   const reminderPending=(id,text)=>[...root.querySelectorAll('[data-reminder-change]')].some(e=>e.dataset.reminderChange===id&&e.getAttribute('role')==='status'&&e.textContent.includes(text));
   const moveID=overview.reminders[0].message;await tap('outbox.reminder-move-save',control('Move it'),brief(()=>!sheet('Move the reminder')&&reminderPending(moveID,'Saving reminder…')),'exact reminder shows Saving reminder…; rescheduled reminder clears old attention',()=>!sheet('Move the reminder')&&!overview.reminders[0].overdue);await retire();
   if(sheet('Reminder'))await closeSheet('outbox.reminder-detail-close','Reminder');
   const done=control(/^Reminder done:/),id=overview.reminders[0].message;await tap('outbox.reminder-done',done,brief(()=>reminderPending(id,'Removing reminder…')),'exact reminder shows Removing reminder…; cleared after API result',()=>!overview.reminders.some(r=>r.message===id)&&!control('Reminder done: Fixture overdue reminder'));
   await tap('outbox.remaining-reminder-details',control('Details'),()=>!!sheet('Reminder'),'remaining exact reminder details visible');
   const cancelID=overview.reminders[0].message;await tap('outbox.reminder-cancel',control('Cancel',sheet('Reminder')),brief(()=>reminderPending(cancelID,'Removing reminder…')),'exact reminder shows Removing reminder…; cancelled, no reminder remains',()=>!overview.reminders.some(r=>r.message===cancelID)&&visibleText('No reminders pending on this device.'));

  }
  if(suite==='profile'){
   await settings('Profile');if((trustedFile==='Settings.profile.tsx'||query.get('runtimeWide')==='1')&&await trustedCheckpoint('settings-profile','profile/settings-profile-open'))return {ok:true,...reports};const field=active('#settings-name');await fill('profile.name-edit',field,'Fixture Alice');
   const profileSave=()=>active('#settings-name')?.closest('form')?.querySelector('button[type="submit"]');await until(()=>profileSave()&&label(profileSave())==='Save'&&!profileSave().disabled,'exact profile form Save control ready');
   await tap('profile.name-save',profileSave(),()=>!!active('section[aria-label="Name change"]')&&!active('#settings-name'),'exact name submitted with local pending profile',()=>me.label==='Fixture Alice'&&active('#settings-name')?.value==='Fixture Alice'&&!profileSave()&&!active('section[aria-label="Name change"]'));
   if(innerWidth<1024)await tap('profile.back',active('[data-settings-back]'),()=>!!control(/^Your devices/),'settings list visible again');
   await settings('Your devices');
   const details=control('Details');await tap('devices.details',details,()=>details.getAttribute('aria-expanded')==='true','exact device details expanded');
   await tap('devices.link-create',control('Add a device'),()=>!!sheet('Add a device'),'device-link dialog visible before link generation',()=>!!sheet('Add a device')&&!!active('code[aria-label="Link"]'));
   await tap('devices.link-copy',control('Copy link',sheet('Add a device')),()=>visibleText('Copy didn’t work here'),'explicit failed clipboard outcome; link remains available for manual copy');
   await closeSheet('devices.link-close','Add a device');
   await tap('devices.request-refuse',control('No, refuse it'),brief(()=>visibleText('Refusing Fixture incoming phone…')||!writeDelay&&(!control('No, refuse it')&&overview.links.length===0)),'device refusal pending, then exact request removed',()=>!control('No, refuse it')&&overview.links.length===0);
   await tap('devices.remove-review',control('Remove Fixture phone'),()=>!!sheet('Remove Fixture phone?'),'specific other device removal confirmation');
   await tap('devices.remove-cancel',control('Keep it'),()=>!sheet('Remove Fixture phone?'),'device removal cancelled');assert(me.devices.length===2,'cancel removed device');await retire();
   await tap('devices.remove-review-again',control('Remove Fixture phone'),()=>!!sheet('Remove Fixture phone?'),'specific removal reviewed again');
   await tap('devices.remove',control('Remove Fixture phone'),()=>!sheet('Remove Fixture phone?')&&(onScreen(active('[role="status"][aria-label="Removing Fixture phone"]'))||me.devices.length===1),'exact device removal pending locally or confirmed; dialog closes immediately',()=>me.devices.length===1&&!sheet('Remove Fixture phone?'));
  }
  if(suite==='permissions'){
   await settings('Permissions');
   if(host.platform!=='daemon'){
    const before=clone(grants),grantWrites=()=>reports.apiCalls.filter(c=>c.method==='write'&&(c.path==='/api/approve'||c.path==='/api/act'&&['approve','unapprove','grant_tasks','revoke_tasks'].includes(c.request?.do))).length,writes=grantWrites();
    const computer='Permissions are set on the computer that runs your agents.';
    const ownership=[...scope().querySelectorAll('p')].find(p=>p.textContent===computer);assert(ownership,'exact permission ownership explanation exists');ownership.scrollIntoView({block:'center'});await frame();
    assert(onScreen(ownership),'permission ownership explanation must be visible');
    assert(!scope().querySelector('#permissions-now')&&!control(/^Turn (on|off) (automatic answers|tasks without asking)/)&&!control('Stop automatic answers')&&!control('Allow future tasks'),'browser must not offer local execution grants');
    assert(JSON.stringify(grants)===JSON.stringify(before)&&grantWrites()===writes,'browser permission presentation mutated native grants');
    reports.permissionPresentation={nativeControls:false,grantWrites:0,grantsUnchanged:true,receivingComputerRequired:true};
   }else for(const [id,target,confirm,pending,result,done] of [
    ['questions-off',/^Turn off automatic answers for Vitalii/,'Stop automatic answers',/^Turning off automatic answers for Vitalii/,/^Turn on automatic answers for Vitalii/,()=>grants.questions.length===0],
    ['questions-on',/^Turn on automatic answers for Vitalii/,'Answer automatically',/^Turning on automatic answers for Vitalii/,/^Turn off automatic answers for Vitalii/,()=>grants.questions.length===1],
    ['own-tasks-on',/^Turn on tasks without asking for My devices/,'Allow future tasks',/^Allowing tasks without asking for My devices/,/^Turn off tasks without asking for My devices/,()=>grants.tasks.length===1],
    ['own-tasks-off',/^Turn off tasks without asking for My devices/,'Remove permission',/^Removing task permission for My devices/,/^Turn on tasks without asking for My devices/,()=>grants.tasks.length===0]
   ]){
    await tap('permissions.review-'+id,control(target),()=>!!control(confirm),'explicit scoped grant confirmation visible');
    const confirmed=()=>done()&&!control(confirm)&&!!control(result)&&!control(result).disabled;
    await tap('permissions.confirm-'+id,control(confirm),brief(()=>control(pending)?.disabled||confirmed()),'saving that permission or confirmed row visible',confirmed);await retire();
   }
  }
  if(suite==='agents'){
   await tap('agents.open',button(/^Agents\b/),()=>visibleText('Your agents'),'agents page visible');
   if(host.platform!=='daemon'){
    assert(visibleText('Your agents run on your computers. Ask them from here.')&&!control('Change default setting')&&!control('New agent'),'non-daemon host must not offer local agent configuration');
    await tap('agents.portable-setup-open',control('Connect an agent on your computer'),()=>!!active('section[aria-label="Connect an agent on your computer"]'),'remote setup instructions visible; native configuration is not offered here');
    const instruction=active('section[aria-label="Connect an agent on your computer"]');await until(()=>instruction.querySelector('details'),'invented published platform choices loaded');
    const systems=instruction.querySelector('details');await tap('agents.portable-systems',systems.querySelector('summary'),()=>systems.open,'other published installer link choices disclosed without navigation');
    assert([...instruction.querySelectorAll('a')].every(a=>new URL(a.href).hostname==='fixture.invalid'),'installer fixture links must remain invented');
    const link=control('Link the installed app to me',instruction);await tap('agents.portable-link',link,brief(()=>!!control('Making a link…',instruction)),'one-use app-link creation pending',()=>!!control('Make a new app link',instruction)&&instruction.textContent.includes('Return here to approve the new computer'));
    const manual=[...instruction.querySelectorAll('details')].find(d=>d.querySelector('summary')?.textContent==='App opened without the link?');await tap('agents.portable-link-details',manual.querySelector('summary'),()=>manual.open&&manual.textContent.includes('https://fixture.invalid/one-use-only'),'exact one-use link manual presentation visible');
    reports.agentPlatformVariant={host:host.platform,localConfigurationOffered:false,oneUseLinkIsApproval:false,installerNavigation:false,nativeEffects:false};
   }else{
   await until(()=>control('Change default setting'),'agent data loaded');
   const model=active('[data-agent-model="'+overview.me.address+'#'+catalog.agents[0].record.id+'"]');assert(model&&model.textContent.includes('Fixture reported model')&&model.textContent.includes('Timestamp unavailable')&&!root.textContent.includes('RETIRED_MODEL_MUST_STAY_HIDDEN'),'read-only model exact host/key/agent or unknown-time handling wrong');assert(![...root.querySelectorAll('select')].some(e=>/model/i.test(e.getAttribute('aria-label')||'')),'invented model chooser');reports.modelPresentation={host:overview.me.address,key:overview.me.fingerprint,agent:catalog.agents[0].record.id,readOnly:true,noModelChooser:true,timestampUnavailable:true};
   await tap('agents.default-open',control('Change default setting'),()=>!!active('[role="radiogroup"]'),'default choices visible');
   const manual=active('[role="radiogroup"]')?.querySelector('[role="radio"]');await tap('agents.default-manual-choice',manual,()=>manual.getAttribute('aria-checked')==='true','manual default selected locally');
   await tap('agents.default-cancel',control('Cancel'),()=>!!control('Change default setting'),'default edit cancelled');assert(!responder.manual,'cancel changed saved responder');
   await tap('agents.default-reopen',control('Change default setting'),()=>!!active('[role="radiogroup"]'),'default choices reopened');
   const noAgent=active('[role="radiogroup"]').querySelector('[role="radio"]');await tap('agents.default-manual-rechoose',noAgent,()=>noAgent.getAttribute('aria-checked')==='true','explicit manual default selected');
   // Held saves show the exact pending choice in place; the saved state is checked separately.
   const defaultPending=title=>{const s=[...scope().querySelectorAll('[role="status"]')].find(e=>onScreen(e)&&e.textContent.includes('Saving this choice…'));return !!s&&s.querySelector('p')?.textContent===title&&!control('Change default setting');};
   await tap('agents.default-manual-save',control('Save'),brief(()=>defaultPending('No default agent selected')&&!responder.manual),'exact manual choice shows Saving this choice…; manual default saved, no harness execution',()=>responder.manual&&!!control('Change default setting'));
   await tap('agents.default-program-open',control('Change default setting'),()=>!!active('[role="radiogroup"]'),'installed program default choices visible');
   const codex=[...active('[role="radiogroup"]').querySelectorAll('[role="radio"]')].find(e=>e.closest('label')?.querySelector('input[type=radio]')?.value==='codex');await tap('agents.default-program-choose',codex,()=>codex.getAttribute('aria-checked')==='true'&&!!control(/^(Choose|Change) folder: Works in$/),'same installed Codex program and its folder control visible');
   const folder=control('Choose folder: Works in');if(folder){await tap('agents.default-folder-open',folder,()=>!!sheet('Choose a folder'),'default working-folder browser visible');await until(()=>control(/^Use “/),'default folder loaded');await tap('agents.default-folder-choose',control(/^Use “/),()=>!sheet('Choose a folder'),'default folder choice returned');await retire();}
   await tap('agents.default-program-save',control('Save'),brief(()=>defaultPending('Codex selected as default')&&responder.manual),'exact Codex choice shows Saving this choice…; original installed program restored as default',()=>!responder.manual&&responder.harness==='codex'&&!!control('Change default setting'));
   await tap('agents.new-open',control('New agent'),()=>!!sheet('New agent'),'new named agent sheet visible');
   await fill('agents.new-name',active('#agent-name'),'Fixture Pi');
   await tap('agents.folder-open',control('Choose folder: Works in'),()=>!!sheet('Choose a folder'),'read-only folder browser visible');
   await until(()=>control(/^Use “/),'folder loaded');await tap('agents.folder-select',control(/^Use “/),()=>!sheet('Choose a folder')&&!!control('Change folder: Works in'),'selected folder returned to agent editor');await retire();
   await tap('agents.new-create',control('Create agent'),brief(()=>onScreen(control('Creating Fixture Pi…',sheet('New agent')))&&catalog.agents.length===1),'sheet shows Creating Fixture Pi…; named agent saved without execution',()=>catalog.agents.length===2&&!sheet('New agent'));await retire();
   const article=()=>[...root.querySelectorAll('article')].find(a=>a.textContent.includes('Fixture Pi'));
   const toggle=()=>article()?.querySelector('[role="switch"]');
   await tap('agents.disable-review',toggle(),()=>!!control('Turn off'),'disable confirmation visible');
   await tap('agents.disable',control('Turn off'),brief(()=>{const row=article();return !!row&&onScreen(row.querySelector('[role="status"]'))&&row.querySelector('[role="status"]').textContent==='Turning off…'&&toggle()?.getAttribute('aria-checked')==='true'&&catalog.agents[1].enabled;}),'exact agent row shows Turning off… while still on; specific agent disabled and removed from active list',()=>!catalog.agents[1].enabled&&!article());await retire();
   assert(!sheet('New agent'),'freeing a program must not reopen its finished creation form');
   await tap('agents.connect-open',control('Connect an agent'),()=>visibleText('Set up your agents')||visibleText('Choose your agents'),'native setup wizard or concrete unavailable state visible');
   await until(()=>control('Manage saved setups'),'retained setup controls loaded');const manage=control('Manage saved setups');await tap('agents.saved-setups-open',manage,()=>manage.getAttribute('aria-expanded')==='true','saved exact setups expanded');
   const saved=()=>root.querySelector('[data-agent-setup="'+catalog.agents[1].record.id+'"]');await tap('agents.repair-open',control('Repair or enable',saved()),()=>!!sheet('Turn on Fixture Pi'),'exact disabled setup repair editor visible');
   await tap('agents.repair-enable',control('Turn on',sheet('Turn on Fixture Pi')),brief(()=>onScreen(control('Turning on Fixture Pi…',sheet('Turn on Fixture Pi')))&&!catalog.agents[1].enabled&&!saved()?.textContent.includes('Enabled')),'sheet shows Turning on Fixture Pi… while the setup stays Disabled; same retained agent ID enabled',()=>catalog.agents[1].enabled&&!sheet('Turn on Fixture Pi')&&saved()?.textContent.includes('Enabled · Ready'));await retire();
   await tap('agents.make-current',control('Use as current',saved()),brief(()=>onScreen(control('Making this one current…',saved()))&&responder.agent_id!==catalog.agents[1].record.id&&!saved().textContent.includes('Current')),'exact setup row shows Making this one current… before it is Current; exact retained setup becomes current',()=>responder.agent_id===catalog.agents[1].record.id&&saved()?.textContent.includes('Current'));
   const nativeDetails=control('Native sessions');await tap('agents.native-details-open',nativeDetails,()=>nativeDetails.getAttribute('aria-expanded')==='true','exact native setup status details expanded');
   await tap('agents.native-details-close',nativeDetails,()=>nativeDetails.getAttribute('aria-expanded')==='false','native setup status details collapsed');
   const allLabel=[...root.querySelectorAll('label')].find(l=>l.textContent.includes('Choose all 2 found')),allBox=allLabel?.querySelector('input');assert(allBox,'two installed tools need exact choose-all control');
   if(allBox.checked)await tap('agents.setup-clear-all',allBox,()=>!allBox.checked&&control('Review changes').disabled,'clearing every tool disables native review');
   else {await tap('agents.setup-choose-all',allBox,()=>allBox.checked,'all exact found tools selected');await tap('agents.setup-clear-all',allBox,()=>!allBox.checked&&control('Review changes').disabled,'clearing every tool disables native review');}
   await tap('agents.setup-choose-all-again',allBox,()=>allBox.checked&&!control('Review changes').disabled,'same installed tools explicitly reselected');
   const beforeCheck=reports.apiCalls.filter(c=>c.path==='/api/assistant-setup').length;await tap('agents.setup-check-again',control('Check again'),()=>!!control('Looking…'),'native setup read progress visible',()=>!!control('Review changes')&&!control('Review changes').disabled);assert(!reports.apiCalls.slice(-8).some(c=>c.path==='/api/assistant-setup'&&c.request?.action==='apply'),'read/check must not apply setup');

   const checkbox=active('input[aria-label="Set up Codex"]');if(!checkbox.checked)await tap('agents.setup-choose',checkbox,()=>checkbox.checked,'installed program selected for native setup review');
   reports.setupReviewInput={dispatch:'synthetic DOM click; does not perform trusted pointer focus',activeTag:shadow.activeElement?.tagName,activeText:shadow.activeElement?.textContent,activeHeading:shadow.activeElement?.matches('h3')||false};
   const reviewButton=control('Review changes');reviewButton.scrollIntoView({block:'nearest'});await frame();
   await measure('agents.setup-review-focus',()=>reviewButton.focus({preventScroll:true}),()=>shadow.activeElement===reviewButton&&onScreen(reviewButton),'review control explicitly focused before keyboard-style activation; synthetic click alone does not move focus');
   const reviewHeadingShown=()=>onScreen([...root.querySelectorAll('h3')].find(h=>h.textContent==='Check the changes'))&&!!control('Apply changes');
   await tap('agents.setup-review',control('Review changes'),brief(()=>onScreen(control('Reading changes…'))&&!control('Apply changes')),'Review changes shows Reading changes…; exact reviewed setup heading visible; explicit Apply remains the following separately scrolled action',reviewHeadingShown);
   const reviewHeading=[...root.querySelectorAll('h3')].find(h=>h.textContent==='Check the changes');assert(onScreen(reviewHeading)&&shadow.activeElement===reviewHeading,'reviewed step must bring and focus its exact heading on screen');reports.setupReviewScreen={heading:reviewHeading.getBoundingClientRect().toJSON(),apply:control('Apply changes').getBoundingClientRect().toJSON(),headingFocused:true,inputRoute:'explicit focus then synthetic activation; not physical pointer/touch qualification'};
   await tap('agents.setup-apply-error',control('Apply changes'),brief(()=>onScreen(control('Applying…'))&&!visibleText('Synthetic native setup refused')&&!visibleText('Agent setup saved')),'Apply changes shows Applying… with nothing claimed saved; native setup refusal shown, no configuration written',()=>visibleText('Synthetic native setup refused; real harness configuration required')&&!control('Applying…')&&!visibleText('Agent setup saved'));
   const namedBeforeBack=catalog.agents.filter(a=>a.enabled).map(a=>({id:a.record.id,label:a.record.label,harness:a.record.harness})),defaultBeforeBack=responder.agent_id;
   const wizard=()=>active('section[aria-label="Set up your agents"]'),restoredNamed=()=>namedBeforeBack.every(a=>[...root.querySelectorAll('article')].some(row=>row.querySelector('[role="switch"]')&&row.textContent.includes(a.label)));
   await tap('agents.setup-back',control('Back'),()=>!wizard()&&onScreen(control('Connect an agent'))&&shadow.activeElement===control('Connect an agent')&&restoredNamed(),'wizard exits to its exact focused visible Connect opener and original named-agent rows');
   const namedAfterBack=catalog.agents.filter(a=>a.enabled).map(a=>({id:a.record.id,label:a.record.label,harness:a.record.harness}));assert(JSON.stringify(namedAfterBack)===JSON.stringify(namedBeforeBack)&&responder.agent_id===defaultBeforeBack,'Back changed original named agent IDs, harnesses or exact default');
   const returnedHeading=[...root.querySelectorAll('h2')].find(h=>h.textContent==='Your agents');reports.setupReturnContext={namedBefore:namedBeforeBack,namedAfter:namedAfterBack,defaultAgent:responder.agent_id,openerFocused:shadow.activeElement===control('Connect an agent'),opener:control('Connect an agent').getBoundingClientRect().toJSON(),wizardAbsent:!wizard(),pageHeadingObservation:returnedHeading?.getBoundingClientRect().toJSON(),targetCorrection:'actual caller opener focus/visibility and exact restored IDs; page-top heading is an observation, not the Back target'};
   // Exercise the returned-result presentation with an explicitly simulated
   // host receipt. No program settings, harness or signed catalog is changed.
   simulatedSetup=true;
   await tap('agents.simulated-result-open',control('Connect an agent'),()=>!!active('section[aria-label="Set up your agents"]'),'same local setup chooser reopened for invented result presentation');
   // The new step focuses its heading. Scrolling first lets that focus
   // undo the scroll and a scripted click can then hit an offscreen button.
   await until(()=>shadow.activeElement?.matches('h3')&&shadow.activeElement.textContent==='Choose your agents'&&onScreen(shadow.activeElement)&&control('Review changes'),'simulated result chooser focused');
   await frame();
   const nextReview=control('Review changes');nextReview.focus();nextReview.scrollIntoView({block:'center',behavior:'instant'});await frame();
   assert(shadow.activeElement===nextReview&&onScreen(nextReview)&&!nextReview.disabled,'simulated review control focused and visible before input');
   await measure('agents.simulated-review',()=>nextReview.click(),brief(()=>onScreen(control('Reading changes…'))&&!control('Apply changes')),'Review changes shows Reading changes…; exact reviewed simulated step visible before separately scrolled Apply',reviewHeadingShown);
   const apply=control('Apply changes');await tap('agents.simulated-apply',apply,brief(()=>!!control('Applying…')),'native-setup request pending; result host is explicitly invented',()=>visibleText('Agent setup saved')&&!!control('Share again'));
   const savedHeading=[...root.querySelectorAll('h3')].find(h=>h.textContent==='Agent setup saved');assert(onScreen(savedHeading)&&shadow.activeElement===savedHeading,'saved result must focus its exact visible heading');reports.setupSavedScreen={heading:savedHeading.getBoundingClientRect().toJSON(),focused:true,receiptInvented:true};
   assert(setupPublishes===1&&catalog.agents.map(a=>a.record.id).join(',')===['1'.repeat(32),'5'.repeat(32)].join(','),'simulated setup must reuse exact original agent IDs');
   await tap('agents.simulated-share-again',control('Share again'),brief(()=>!!control('Sharing…')),'publication retry pending in invented host',()=>setupPublishes===2&&!control('Share again')&&!root.textContent.includes('Saved here, but others can’t see'));
   await tap('agents.simulated-done',control('Done'),()=>!active('section[aria-label="Set up your agents"]')&&onScreen(control('Connect an agent'))&&shadow.activeElement===control('Connect an agent'),'result Done returns to exact setup opener');
   reports.setupResultPresentation={simulatedHostReceipt:true,nativeConfigurationWritten:false,signedCatalogPublished:false,originalAgentIDs:catalog.agents.map(a=>a.record.id),publicationAttempts:setupPublishes};
   // Same-stage validation: a detected third tool has no chosen folder.
   missingFolderMode=true;catalog.harnesses.find(h=>h.name==='claude').found=true;
   await tap('agents.missing-folder-open',control('Connect an agent'),()=>!!active('section[aria-label="Set up your agents"]'),'normal setup chooser reopened with detected unconfigured Claude');await until(()=>active('input[aria-label="Set up Claude"]'),'detected Claude choice ready');
   const claude=active('input[aria-label="Set up Claude"]');assert(!claude.checked,'new unconfigured Claude must not be silently selected');await tap('agents.missing-folder-choose',claude,()=>claude.checked,'exact Claude tool selected without a folder');
   const name=active('#setup-agent-claude');await fill('agents.missing-folder-draft',name,'Fixture Claude draft retained');
   const selections=()=>[...root.querySelectorAll('input[aria-label^="Set up "]')].map(e=>({label:e.getAttribute('aria-label'),checked:e.checked})),selectedBefore=JSON.stringify(selections()),catalogBefore=JSON.stringify(catalog.agents),responderBefore=JSON.stringify(responder),reviewBefore=JSON.stringify(reviewedSetup),writesBefore=reports.apiCalls.filter(c=>c.method==='write').length;
   const invalidReview=control('Review changes');invalidReview.scrollIntoView({block:'nearest'});await frame();await measure('agents.missing-folder-refused',()=>{invalidReview.focus({preventScroll:true});invalidReview.click();},()=>{const error=active('section[aria-label="Set up your agents"] [role=alert]');return onScreen(error)&&error.textContent==='Choose the folder the agent for Claude works in.'&&shadow.activeElement===error;},'same-stage missing-folder validation focuses its exact visible inline error; no review or config write');
   assert(name.value==='Fixture Claude draft retained'&&JSON.stringify(selections())===selectedBefore&&JSON.stringify(catalog.agents)===catalogBefore&&JSON.stringify(responder)===responderBefore&&JSON.stringify(reviewedSetup)===reviewBefore&&reports.apiCalls.filter(c=>c.method==='write').length===writesBefore,'missing folder validation changed choices/draft/token or wrote data/config');
   const invalid=active('section[aria-label="Set up your agents"] [role=alert]');reports.setupMissingFolder={error:invalid.textContent,rect:invalid.getBoundingClientRect().toJSON(),focused:shadow.activeElement===invalid,choicesPreserved:true,draftPreserved:true,reviewTokenPreserved:true,writes:0,nativeEffects:false};
   await tap('agents.missing-folder-back',control('Back'),()=>!active('section[aria-label="Set up your agents"]')&&shadow.activeElement===control('Connect an agent')&&onScreen(control('Connect an agent')),'validation form exits to exact setup opener');



   }
  }
  if(suite==='teams'){
   await settings('People lists','People & agent lists');
   const fields=()=>[...root.querySelectorAll('input')].filter(shown),d=()=>sheet('Fixture new list')||sheet('Fixture renamed list');
   const member=()=>[...d().querySelectorAll('ul[aria-label="Members"] li')].find(e=>e.textContent.includes('Vitalii'));
   if(pagePart==='group')await tap('teams.group-page-open',control(/^Fixture new list/),()=>!!d(),'invented exact post-add list snapshot opened for independent group-roster page');
   if(pagePart!=='group'){
   await fill('teams.create-name',fields()[0],'Fixture new list');
   await tap('teams.create',control('Create list'),()=>onScreen(active('section[aria-label="Pending people list"]'))||!!sheet('Fixture new list'),'named pending list appears before its background creation completes',()=>!!sheet('Fixture new list'));
   const nativeChoices=label=>[...d().querySelector('select[aria-label="'+label+'"]').options].map(o=>[o.value,o.label]);
   const choosePerson=(id,el,value)=>fill(id,el,value,
    ()=>el.value===value&&control('Add person',d())?.disabled===(value===''),
    value?'exact person selected and Add person enabled':'person prompt restored and Add person disabled');
   // Independent expected original order from the invented seed, before the
   // current bounded picker is read. Includes prompts and all eligible rows.
   const reference={people:[['','Choose a person'],[peer.person,peer.label],...peers.map(p=>[p.person,p.label])],devices:[['','This device'],...(me.devices||[]).filter(d=>d.address!==overview.me.address).map(d=>[d.address,me.label+' · '+(d.name||d.address)]),...(peer.devices||[]).map(d=>[d.address,peer.label+' · '+(d.name||d.address)]),...peers.map(p=>[p.address,p.label+' · Laptop'])]};
   const pendingField=d().querySelector('select[aria-label="Person"]').closest('fieldset');
   reports.rosterProof={initialPersonOptions:nativeChoices('Person').length,initialDeviceOptions:nativeChoices('Agent’s device').length};
   assert(reports.rosterProof.initialPersonOptions<=41&&reports.rosterProof.initialDeviceOptions<=41,'initial roster render must be bounded');
   const testRoster=async(label,noun,tail,expected)=>{
    const select=()=>d().querySelector('select[aria-label="'+label+'"]');
    const searchToggle=control('Search all '+noun,d());
    await tap('teams.proof-search-'+noun,searchToggle,()=>!!d().querySelector('input[type="search"]'),'full-roster search input visible');
    const search=d().querySelector('input[type="search"]');
    await fill('teams.proof-tail-query-'+noun,search,tail,()=>[...select().options].some(o=>o.value===tail),'exact tail ID/address beyond first page searchable');
    assert(select().options.length===2,'exact full ID/address query must return one original choice');
    if(noun==='people'){
     await fill('teams.proof-tail-label-'+noun,search,peers.at(-1).label,()=>search.value===peers.at(-1).label&&select().options.length===2&&select().options[1].value===tail,'same tail person found by full label');
     await fill('teams.proof-tail-address-'+noun,search,peers.at(-1).address,()=>search.value===peers.at(-1).address&&select().options.length===2&&select().options[1].value===tail,'same tail person found by device address');
    }
    const choose=noun==='people'?choosePerson:fill;
    await choose('teams.proof-tail-select-'+noun,select(),tail);
    await fill('teams.proof-keep-selected-'+noun,search,'no matching fixture identity',()=>search.value==='no matching fixture identity'&&select().value===tail&&select().options.length===2,'selected exact identity survives a different query');
    assert(select().selectedOptions[0].value===tail,'query changed selected exact identity');

    await tap('teams.proof-close-'+noun,control('Close '+noun+' search',d()),()=>!d().querySelector('input[type="search"]')&&shadow.activeElement===control('Search all '+noun,d()),'search closes to its exact focused opener and keeps selected identity');
    assert(select().value===tail,'closing search changed selection');
    let pages=0;
    while(control(new RegExp('^Show more '+noun),d())){
     const n=select().options.length,reveal=control(new RegExp('^Show more '+noun),d()),previousText=reveal.textContent;
     await tap('teams.roster-reveal-'+noun+'-'+pages,reveal,()=>!reveal.isConnected||reveal.textContent!==previousText,'next native option page changes remaining count');assert(select().options.length-n<=40,'native option reveal exceeded40');pages++;
     assert(pages<=30,'unbounded page loop');
    }
    const actual=nativeChoices(label);assert(JSON.stringify(actual)===JSON.stringify(expected),'complete original '+noun+' choices/order/labels changed');
    reports.rosterProof[noun]={tail,selected:select().value,pages,totalOptions:actual.length,exactOriginalChoices:true,sameSearchToggle:control('Search all '+noun,d())===searchToggle};
    await choose('teams.roster-reset-'+noun,select(),'');
   };
   await testRoster('Person','people',peers.at(-1).person,reference.people);
   await testRoster('Agent’s device','devices',peers.at(-1).address,reference.devices);
   await until(()=>!d().querySelector('select[aria-label="Agent"]').disabled&&[...d().querySelector('select[aria-label="Agent"]').options].some(o=>o.value===catalog.agents[0].record.id),'local exact catalog restored after remote choice');
   reports.rosterProof.remoteCatalog=reports.apiCalls.filter(c=>c.path.startsWith('/api/agents')).map(c=>c.path);
   assert(reports.rosterProof.remoteCatalog.some(p=>new URL(p,location.href).searchParams.get('host')===peers.at(-1).address),'tail device catalog lookup used a different address');
   const editedTeam=teams.teams[1],canEdit=()=>!!d().querySelector('select[aria-label="Person"]');
   reports.rosterProof.roles=[];
   for(const key of ['manager','archived','conflict']){
    const saved=editedTeam[key];editedTeam[key]=key!=='manager';emit();await until(()=>!canEdit(),'editing hidden for '+key);
    reports.rosterProof.roles.push(key);editedTeam[key]=saved;emit();await until(canEdit,'editing restored after '+key);
   }
   editedTeam.version=1;teams.legacy_add=false;emit();await until(()=>!canEdit(),'legacy editing requires legacy_add');
   teams.legacy_add=true;emit();await until(()=>canEdit()&&!d().querySelector('select[aria-label="Agent’s device"]'),'legacy list keeps people only');
   editedTeam.version=2;emit();await until(()=>!!d().querySelector('select[aria-label="Agent’s device"]'),'mixed list restored');
   reports.rosterProof.legacy=true;
   await tap('teams.proof-pending-search',control('Search all people',d()),()=>!!d().querySelector('input[type="search"]'),'search stays open for pending-state proof');
   const activePendingField=d().querySelector('select[aria-label="Person"]').closest('fieldset');
   reports.rosterProof.previousFieldReplaced=!pendingField.isConnected;
   const disabledObserver=new MutationObserver(()=>{if(activePendingField.disabled){reports.rosterProof.pendingControls=[...activePendingField.querySelectorAll('input,select,button')].map(e=>({tag:e.tagName,label:e.getAttribute('aria-label')||e.textContent.slice(0,60),disabled:e.matches(':disabled')}));reports.rosterProof.pendingAllDisabled=reports.rosterProof.pendingControls.every(e=>e.disabled);}});
   disabledObserver.observe(activePendingField,{attributes:true,attributeFilter:['disabled']});

   const person=d().querySelector('select[aria-label="Person"]');await choosePerson('teams.add-person-choice',person,peer.person);
   await tap('teams.add-person',control('Add person',d()),()=>!!d()?.querySelector('section[aria-label^="Pending change to "]')||teams.teams[1].members.includes(peer.person),'selected person appears pending before the list write',()=>teams.teams[1].members.includes(peer.person)&&d().textContent.includes('Vitalii'));
   assert(reports.rosterProof.pendingAllDisabled,'new search/select/more controls not disabled with pending API');disabledObserver.disconnect();
   await tap('teams.proof-close-pending-search',control('Close people search',d()),()=>!d().querySelector('input[type="search"]')&&shadow.activeElement===control('Search all people',d()),'search closed after pending result to exact focused opener');
   // An incoming roster update can remove the need for a search toggle.
   // Closing then returns to the unchanged, useful native chooser.
   const membersBeforeShrink=[...editedTeam.members],shrinkPerson=peers[0].person,writesBeforeShrink=reports.apiCalls.filter(c=>c.method==='write').length;
   await tap('teams.shrink-search-open',control('Search all people',d()),()=>!!d().querySelector('input[type="search"]'),'search open before invented incoming roster shrinks');
   const shrinkSelect=d().querySelector('select[aria-label="Person"]');await choosePerson('teams.shrink-selection',shrinkSelect,shrinkPerson);
   editedTeam.members=[...membersBeforeShrink,...peers.slice(39).map(p=>p.person)];emit();
   await until(()=>shrinkSelect.options.length===40&&!control(/^Show more people/,d())&&!!control('Close people search',d()),'incoming host roster leaves39 exact candidates while search stays open');
   assert(shrinkSelect.value===shrinkPerson,'incoming roster changed the still-eligible exact selection');
   await tap('teams.shrink-search-close',control('Close people search',d()),()=>!d().querySelector('input[type="search"]')&&!control('Search all people',d())&&shadow.activeElement===shrinkSelect&&onScreen(shrinkSelect),'search below40 closes to exact focused native chooser without a placeholder toggle');
   assert(shrinkSelect.isConnected&&shrinkSelect.value===shrinkPerson&&shrinkSelect.options.length===40,'shrinking search replaced chooser or changed exact selection');
   reports.rosterShrink={candidateCount:39,nativeOptions:40,nativeChooserPreserved:true,focused:true,visible:onScreen(shrinkSelect),rect:shrinkSelect.getBoundingClientRect().toJSON(),toggleAbsent:true,selected:shrinkSelect.value,hostUpdateInvented:true};
   editedTeam.members=membersBeforeShrink;emit();await until(()=>!!control('Search all people',d()),'original host roster restored');
   assert(JSON.stringify(editedTeam.members)===JSON.stringify(membersBeforeShrink)&&shrinkSelect.value===shrinkPerson&&reports.apiCalls.filter(c=>c.method==='write').length===writesBeforeShrink,'shrink proof changed original members/selection or issued a write');
   await choosePerson('teams.shrink-selection-reset',shrinkSelect,'');
   await tap('teams.manager-review',control('Make manager',member()),()=>!!control('Confirm change'),'exact person manager-role confirmation');
   await tap('teams.manager-add',control('Confirm change'),()=>!!d()?.querySelector('section[aria-label^="Pending change to "]')||teams.teams[1].managers.includes(peer.person),'requested manager role appears pending',()=>teams.teams[1].managers.includes(peer.person)&&member().textContent.includes('Manager'));await retire();
   await tap('teams.manager-remove-review',control('Take manager role',member()),()=>!!control('Confirm change'),'exact manager removal confirmation');
   await tap('teams.manager-remove',control('Confirm change'),()=>!!d()?.querySelector('section[aria-label^="Pending change to "]')||!teams.teams[1].managers.includes(peer.person),'manager removal appears pending',()=>!teams.teams[1].managers.includes(peer.person)&&!!control('Make manager',member()));await retire();
   const agentSelect=d().querySelector('select[aria-label="Agent"]'),agentID=catalog.agents[0].record.id;
   await until(()=>!agentSelect.disabled,'current agent catalog for list');
   await fill('teams.agent-choice',agentSelect,agentID,
    ()=>agentSelect.value===agentID&&control('Add agent',d())?.disabled===false,'exact agent selected and Add agent enabled');
   await tap('teams.agent-add',control('Add agent',d()),()=>!!d()?.querySelector('section[aria-label^="Pending change to "]')||teams.teams[1].agents.length===1,'exact agent appears pending without granting execution',()=>teams.teams[1].agents.length===1&&d().textContent.includes('Fixture Codex'));
   }
   if(pagePart!=='list'){
   await tap('teams.use-for-group',control('Select for a conversation…',d()),()=>!!sheet('New group'),'new-group review opens before reading the verified list',()=>!!sheet('New group')?.querySelector('[aria-label="Selected people"]')?.textContent.includes('Vitalii'));await retire();
   const group=sheet('New group');
   const roster=()=>[...group.querySelectorAll('fieldset')].find(f=>f.querySelector('legend')?.textContent==='People');
   const rows=()=>[...roster().querySelectorAll('label')].filter(l=>l.querySelector('input[type="checkbox"]'));
   const chips=()=>group.querySelector('[aria-label="Selected people"]');
   const preselected=rows().find(l=>l.textContent.includes('Vitalii'));
   reports.groupRosterProof={initialRows:rows().length,initialPeopleChip:chips().textContent,preselected:!!preselected?.querySelector('input').checked};
   assert(rows().length<=40,'new-group initial checkbox roster unbounded: '+rows().length);
   assert(reports.groupRosterProof.preselected&&chips().textContent.includes('Vitalii'),'initial signed snapshot selection lost');
   const initial=rows().length;
   await tap('teams.group-proof-reveal',control(/^Show more people/,group),()=>rows().length>initial,'next full-roster checkbox page rendered');
   assert(rows().length-initial===40,'reveal must add exactly40 rows while more than40 remain');
   reports.groupRosterProof.revealedRows=rows().length;
   const search=roster().querySelector('input[type="search"]'),tail=peers.at(-1);
   await fill('teams.group-proof-last-name',search,tail.label,()=>rows().length===1&&rows()[0].textContent.includes(tail.label),'last person beyond first page found by full name');
   assert(!rows()[0].querySelector('input').checked,'unselected tail was implicitly selected');
   await tap('teams.group-proof-select-tail',rows()[0].querySelector('input'),()=>rows()[0].querySelector('input').checked&&chips().textContent.includes(tail.label),'tail selection added without replacing initial person');
   assert(chips().textContent.includes('Vitalii'),'selecting tail replaced preselected person');

   await fill('teams.group-proof-filter-empty',search,'no matching fixture person',()=>rows().length===0&&roster().textContent.includes('No matching people.'),'empty search keeps selected chips');
   assert(chips().textContent.includes('Vitalii')&&chips().textContent.includes(tail.label),'filtering changed selected identities');
   await tap('teams.group-proof-clear',control('Clear search',roster()),()=>search.value===''&&rows().length===40&&shadow.activeElement===search,'clear resets query and page without changing selections');
   assert(chips().textContent.includes('Vitalii')&&chips().textContent.includes(tail.label),'clear changed selected identities');
   await fill('teams.group-proof-last-device',search,tail.address,()=>rows().length===1&&rows()[0].textContent.includes(tail.label),'same last person found by device address');
   assert(rows()[0].querySelector('input').checked,'selected tail identity lost on device search');
   reports.groupRosterProof.tail={person:tail.person,label:tail.label,address:tail.address,checked:true};

   await tap('teams.group-proof-clear-again',control('Clear search',roster()),()=>search.value===''&&rows().length===40&&shadow.activeElement===search,'second reset returns first page and focus to Search people');
   let pages=0;
   while(control(/^Show more people/,group)){
    const n=rows().length;await tap('teams.group-reveal-'+pages,control(/^Show more people/,group),()=>rows().length>n,'next exact eligible group roster page visible');
    assert(rows().length-n<=40,'later reveal exceeded page size');pages++;assert(pages<=30,'unbounded group page loop');
   }
   reports.groupRosterProof.fullRows=rows().length;reports.groupRosterProof.remainingRevealPages=pages;
   assert(rows().length===overview.people.filter(p=>p.state==='pinned'&&p.person&&p.person!==overview.person.person).length,'eligible results silently capped');
   assert(chips().textContent.includes('Vitalii')&&chips().textContent.includes(tail.label),'full reveal changed selected identities');
   reports.groupRosterProof.complete=true;

   assert(!reports.apiCalls.some(c=>c.method==='write'&&['/api/groups/create','/api/groups/invite'].includes(c.path)),'roster search/reveal/chips must not submit a group or invitation');
   await closeSheet('teams.group-cancel','New group');
   }
   if(pagePart!=='group'){
   if(pagePart==='list')await closeSheet('teams.list-page-close','Fixture new list');
   await tap('teams.list-reopen',control(/^Fixture new list/),()=>!!d(),'same managed list reopened');
   await tap('teams.person-remove-review',control('Remove',member()),()=>!!control('Confirm change'),'exact person removal confirmation');
   await tap('teams.person-remove',control('Confirm change'),()=>!member(),'person leaves the displayed list pending verification',()=>!teams.teams[1].members.includes(peer.person)&&!member());await retire();
   reports.peopleListDOM={personOptions:d().querySelector('select[aria-label="Person"]').options.length,agentOptions:d().querySelector('select[aria-label="Agent"]').options.length,claim:'actual rendered native select rows; count is not isolated cost attribution'};
   const rename=[...d().querySelectorAll('input')].find(e=>e.type!=='checkbox');await fill('teams.rename-text',rename,'Fixture renamed list');
   await tap('teams.rename',control('Rename list',d()),()=>!!sheet('Fixture renamed list'),'requested name appears before the list write',()=>!!sheet('Fixture renamed list')&&teams.teams[1].name==='Fixture renamed list');
   await tap('teams.delete-review',control('Delete list',d()),()=>!!control('Confirm change'),'delete list confirmation visible');
   await tap('teams.delete',control('Confirm change'),()=>!sheet('Fixture renamed list'),'exact list closes and leaves the local list before background deletion',()=>teams.teams.length===1&&!sheet('Fixture renamed list'));await retire();
   const q=fields().at(-1);await fill('teams.search',q,'missing list',()=>!control(/^Fixture list/),'list search removes unmatched row');await fill('teams.search-clear',q,'',()=>!!control(/^Fixture list/),'original list restored');
   }
  }
  const fixtureMP4=()=>new File([Uint8Array.from(atob('AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAcjbW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAC7gAAA4QAAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAwAAAql0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAA4QAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAUAAAAC0AAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAOEAAAAAAAABAAAAAAIhbWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAAAoAAAAMABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABzG1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAYxzdGJsAAAAuHN0c2QAAAAAAAAAAQAAAKhhdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAUAAtABIAAAASAAAAAAAAAABFExhdmM2My4xLjEwMiBsaWJ4MjY0AAAAAAAAAAAAAAAAGP//AAAALmF2Y0MBQsAM/+EAF2dCwAzaBQZ+fARAAAADAEAAAAUDxQqoAQAEaM4GcgAAABBwYXNwAAAAAQAAAAEAAAAUYnRydAAAAAAAACMAAAAAAAAAABhzdHRzAAAAAAAAAAEAAAAMAAAEAAAAABRzdHNzAAAAAAAAAAEAAAABAAAAHHN0c2MAAAAAAAAAAQAAAAEAAAABAAAAAQAAAERzdHN6AAAAAAAAAAAAAAAMAAADJQAAAa0AAAALAAAACwAAAAsAAAALAAAACwAAAAsAAAALAAAACwAAAAsAAAALAAAAQHN0Y28AAAAAAAAADAAAB+QAAA2IAAARtQAAFD0AABZKAAAY2gAAG20AAB1yAAAgEgAAIpIAACSfAAAnKwAAA6V0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAACAAAAAAAA4QAAAAAAAAAAAAAAAAEBAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAOEAAAAEAAABAAAAAAMdbWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAAC7gAAA5QBVxAAAAAAALWhkbHIAAAAAAAAAAHNvdW4AAAAAAAAAAAAAAABTb3VuZEhhbmRsZXIAAAACyG1pbmYAAAAQc21oZAAAAAAAAAAAAAAAJGRpbmYAAAAcZHJlZgAAAAAAAAABAAAADHVybCAAAAABAAACjHN0YmwAAAB+c3RzZAAAAAAAAAABAAAAbm1wNGEAAAAAAAAAAQAAAAAAAAAAAAEAEAAAAAC7gAAAAAAANmVzZHMAAAAAA4CAgCUAAgAEgICAF0AVAAAAAAC8WAAAvFgFgICABRGIVuUABoCAgAECAAAAFGJ0cnQAAAAAAAC8WAAAvFgAAAAgc3R0cwAAAAAAAAACAAAAOQAABAAAAAABAAABAAAAAHBzdHNjAAAAAAAAAAgAAAABAAAAAQAAAAEAAAACAAAABQAAAAEAAAAFAAAABAAAAAEAAAAGAAAABQAAAAEAAAAIAAAABAAAAAEAAAAJAAAABQAAAAEAAAALAAAABAAAAAEAAAAMAAAABQAAAAEAAAD8c3RzegAAAAAAAAAAAAAAOgAAAJEAAADDAAAAWgAAAGsAAAB2AAAAgQAAAIcAAACDAAAAdQAAAIkAAAB4AAAAgQAAAIgAAAB2AAAAgQAAAH0AAACQAAAAfwAAAIEAAAByAAAAhQAAAIAAAAB8AAAAewAAAIkAAACAAAAAhQAAAIIAAACBAAAAgAAAAHoAAACBAAAAiQAAAHYAAACDAAAAgAAAAIwAAAB9AAAAiQAAAIMAAAB+AAAAfAAAAHwAAAB8AAAAfQAAAIIAAAB8AAAAhwAAAH8AAACJAAAAewAAAIIAAAB8AAAAfgAAAH8AAABrAAAAsQAAAAUAAABEc3RjbwAAAAAAAAANAAAHUwAACwkAAA81AAARwAAAFEgAABZVAAAY5QAAG3gAAB19AAAgHQAAIp0AACSqAAAnNgAAABpzZ3BkAQAAAHJvbGwAAAACAAAAAf//AAAAHHNiZ3AAAAAAcm9sbAAAAAEAAAA6AAAAAQAAAGF1ZHRhAAAAWW1ldGEAAAAAAAAAIWhkbHIAAAAAAAAAAG1kaXJhcHBsAAAAAAAAAAAAAAAALGlsc3QAAAAkqXRvbwAAABxkYXRhAAAAAQAAAABMYXZmNjMuMS4xMDIAAAAIZnJlZQAAIgltZGF03ABMYXZjNjMuMS4xMDIAAnSoWuna9+PWsrc8c/jXEJaTJI8JJJJJACZL2Vxa7nTT1MxlPMWm1/RzkrnmP/5+85KoUeerxjLbcdZa1wOvYnHYmxVmerMlGto1s1VNVTVVGxz62UtlKpSqUqlKpSqUqlKpSqUmiSiSiSiSiSiSiSiSiSiSiSiSiSiSiSiSiSiSuAAAAlQGBf//UNxF6b3m2Ui3lizYINkj7u94MjY0IC0gY29yZSAxNjUgcjMyMjIgYjM1NjA1YSAtIEguMjY0L01QRUctNCBBVkMgY29kZWMgLSBDb3B5bGVmdCAyMDAzLTIwMjUgLSBodHRwOi8vd3d3LnZpZGVvbGFuLm9yZy94MjY0Lmh0bWwgLSBvcHRpb25zOiBjYWJhYz0wIHJlZj0xIGRlYmxvY2s9MDowOjAgYW5hbHlzZT0wOjAgbWU9ZGlhIHN1Ym1lPTAgcHN5PTEgcHN5X3JkPTEuMDA6MC4wMCBtaXhlZF9yZWY9MCBtZV9yYW5nZT0xNiBjaHJvbWFfbWU9MSB0cmVsbGlzPTAgOHg4ZGN0PTAgY3FtPTAgZGVhZHpvbmU9MjEsMTEgZmFzdF9wc2tpcD0xIGNocm9tYV9xcF9vZmZzZXQ9MCB0aHJlYWRzPTEgbG9va2FoZWFkX3RocmVhZHM9MSBzbGljZWRfdGhyZWFkcz0wIG5yPTAgZGVjaW1hdGU9MSBpbnRlcmxhY2VkPTAgYmx1cmF5X2NvbXBhdD0wIGNvbnN0cmFpbmVkX2ludHJhPTAgYmZyYW1lcz0wIHdlaWdodHA9MCBrZXlpbnQ9MjUwIGtleWludF9taW49MTAgc2NlbmVjdXQ9MCBpbnRyYV9yZWZyZXNoPTAgcmM9Y3JmIG1idHJlZT0wIGNyZj0zMi4wIHFjb21wPTAuNjAgcXBtaW49MCBxcG1heD02OSBxcHN0ZXA9NCBpcF9yYXRpbz0xLjQwIGFxPTAAgAAAAMlliIQ6EYoAAgJxwADUcAArJycnJycnJycnJycnJycnJycnJ11111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111114ABKJjaCV3WS8sj5ZTx/9f/b4606tTi59v/7P/n8da61epx/+3/9n/z+Otda1cv/x//Z/9vbrXGr4mg1+UjUa/pQo99INXpp5BiURlFROKJ1AUUfKcD6Uc3MB9NfynUAPpRRs5uYAa6KPlOoAa9xubmKZgA+juszDyMy6HPPghdHBPZ7p7P53Nkf5/zNmz+f8zZs/n/P3D1bNn8/b7hsjs92+4nG3t9qobJDtn4TbIMDAwMDAwMDAwMDAwMDIgYkSRIr3ABIPQQtHYhH1Yh0Ih0QhMevbvnv+3+/n2lcU1NI7bknGWOrS9CE1Z86CjRSLFjOyNpYFefYqObWJsaCivDDyYSOBs2MzMn394R8fDYz++gZPgwHuQEAAgASHAA9jQZFjYQr0Ih0Qp0IiVWXV/p/6eP9//Ky6rzWXune7mXWu0MqgSEZKRxZdZv+REZJUnAfmaAALrLrLrLl3799d++8dpftvv5UCy9I1EZN6yMhJYkNKJUQFL1TXLLoFwMIAqFV6aACICg4AD8NBjWVhknSiTQmNQiMis8+P/2/r/5f+a0zjNZePTz41WRvJCpsM7Ozs7SNU4n6eENg8X0ChQAAaNWiSiSaSaSZ/obXRuo56NdErtFFGtJrTMS26YIyjUlms0pyb0EAjITVC73S4ZVRGRiDwAkFiQSzFSTKOAA+DQI1lYZHUehMehNatt59/4/v+3/n/vvq8kkU4d/O9d5FU1VZBreeeeebmNMMZ+a/WU/aZgBz5X2mRlYRk95vPPPXvJZAx7zGKQkovZQHytjgrqaUq+BEgWVQzrIF2GcbKICdLLqyZlJLqhVySwSbxRHK0e/41lkJrk4BAE3rjgAAAGpQZogNr1/9f/X/1/9f/X/1/9f/X/1/9f/X/1/9f/X/1/9f/X/1/9f/X/1/9f/X/1/9f/X/1/9f/X/1/9f/X/1/9f/X/1/9f/X/1/9f/X/1/9f/X/1/9f/X/1/9f/X/1/9f/X/1/9f/X/1/9f/X/1/9f/X/1/9f/X/1/9f/X/1/9f/X/1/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'),c=>c.charCodeAt(0))],'fixture-video.mp4',{type:'video/mp4'});
  if(suite==='video'){
   assert(host.platform==='android','deferred playback workload requires the Android path');
   window.latencyProgress={active:'video.open-chat',reports};
   await chat();
   const mp4=fixtureMP4();
   const id='9'.repeat(32),name='android-deferred.mp4',attachment={index:0,name,size:mp4.size,openable:true,fetch:'wait'};
   const clip={id,lid:id,dir:'in',kind:'message',from:peer.address,at:now,body:'Deferred Android video fixture',reactions:[],unread:false,attachments:[attachment]};
   presentationFiles.set(id+':0',new Uint8Array(await mp4.arrayBuffer()));
   const calls=[];
   bigFetch=async path=>{
    const url=new URL(path,location.origin),action=url.pathname.split('/').at(-1);
    assert(url.pathname===`/api/files/${id}/0/${action}`&&url.searchParams.get('dir')==='in','deferred Play fetches the exact attachment');
    calls.push(action);await pause(300);
    if(action==='fetch')return{have:0,total:mp4.size,done:false,fetching:true};
    assert(action==='progress'&&calls.length===2,'deferred Play follows the existing download');
    attachment.fetch='';emit();return{have:mp4.size,total:mp4.size,done:true};
   };
   try{
    view.messages.push(clip);emit();
    const play=()=>control('Play video '+name),video=()=>active(`video[aria-label="${name}"]`);
    await until(play,'Play available before the Android download');
    await tap('video.android-deferred-play',play(),()=>!!active(`[role="progressbar"][aria-label="Downloading ${name}"]`),'download progress shown before the held response',()=>video()?.readyState>=1);
    const player=video();
    assert(player.paused&&player.videoWidth===320&&player.videoHeight===180,'downloaded MP4 is decoded and opens paused');
    window.latencyProgress.active='video.playback';
    player.muted=true;await player.play();
    await until(()=>player.currentTime>0,'downloaded H.264 MP4 advances');
    window.latencyProgress.active='video.seek';
    player.pause();player.currentTime=.5;
    await until(()=>!player.seeking&&Math.abs(player.currentTime-.5)<.1,'downloaded MP4 seeks while paused');
    assert(calls.join(',')==='fetch,progress','one download and one progress request');
    await tap('video.android-deferred-close',control('Close video '+name),()=>!video(),'deferred player closes');
    reports.androidDeferredVideo={played:true,paused:true,sought:true,requests:calls};
   }finally{bigFetch=null;}
  }
  if(suite==='media'){
   await chat();
   const canvas=document.createElement('canvas');canvas.width=768;canvas.height=512;const ctx=canvas.getContext('2d'),pixels=ctx.createImageData(canvas.width,canvas.height);let n=1;
   for(let i=0;i<pixels.data.length;i+=4){n=(n*1664525+1013904223)>>>0;pixels.data[i]=n>>>24;pixels.data[i+1]=n>>>16;pixels.data[i+2]=n>>>8;pixels.data[i+3]=255;}ctx.putImageData(pixels,0,0);
   const photo=new File([await new Promise(r=>canvas.toBlob(r,'image/png'))],'fixture-photo.png',{type:'image/png'});canvas.width=canvas.height=1;
   // Portable 3.003s 160x120 VP8 + Vorbis fixture; identical bytes are embedded
   // in source/export/Android, independent of proprietary H264/AAC decoders.
   const tinyWebM=new File([Uint8Array.from(atob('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'),c=>c.charCodeAt(0))],'fixture-video.webm',{type:'video/webm'});
   // Select source decoding independently of the product's compression encoder.
   // Windows WebKit can expose H264/AAC without a WebM/Vorbis decoder.
   // The clips are tiny, and one that cannot get 20% smaller is kept as it is.
   // Padding that both containers skip makes preparing them worthwhile.
   const padded=(file,head)=>{const pad=new Uint8Array(600000);pad.set(head);return new File([file,pad],file.name,{type:file.type});};
   const mp4=padded(fixtureMP4(),[0,9,0x27,0xc0,0x66,0x72,0x65,0x65]),webm=padded(tinyWebM,[0xec,1,0,0,0,0,9,0x27,0xb7]);
   const sources=[{file:mp4,contentType:'video/mp4; codecs="avc1.42c00c,mp4a.40.2"',sha256:'3f0a23f4a13a3acfa617717f8777a4ffb8b3746c75d9910e0ed2f67cb8950809',size:610580,duration:1.2,width:320,height:180,container:'mp4',videoCodec:'h264',audioCodec:'aac'},
    {file:webm,contentType:'video/webm; codecs="vp8,vorbis"',sha256:'6bfe145675a6afec7ff31f06065a1e6e24a05f24af5e1e762b7e2b5eeef92735',size:622298,duration:3.003,width:160,height:120,container:'webm',videoCodec:'vp8',audioCodec:'vorbis'}];
   const sourceProbe=document.createElement('video');reports.mediaSourceCapabilities=sources.map(source=>({contentType:source.contentType,canPlayType:sourceProbe.canPlayType(source.contentType)}));
   // canPlayType is a claim, not a decoder: Playwright WebKit on Windows answers "probably" for H.264/AAC and then loads no metadata
   // (run 42472472068). A source qualifies only once a probe element actually reads its metadata; none doing so is still a failure.
   reports.mediaSourceProbes=[];let selectedSource=null;
   for(const [index,source] of sources.entries()){if(reports.mediaSourceCapabilities[index].canPlayType==='')continue;const probe=document.createElement('video');probe.preload='metadata';probe.muted=true;const url=URL.createObjectURL(source.file);probe.src=url;
    let loaded=false;try{await until(()=>probe.readyState>=1||!!probe.error,'source probe metadata');loaded=probe.readyState>=1;}catch{}
    reports.mediaSourceProbes.push({contentType:source.contentType,loaded,error:probe.error?.code??null});probe.removeAttribute('src');probe.load();URL.revokeObjectURL(url);if(loaded){selectedSource=source;break;}}
   assert(selectedSource,'No supported real video source decoder; playback is unqualified');
   const video=selectedSource.file;reports.mediaSelectedSource={contentType:selectedSource.contentType,container:selectedSource.container,videoCodec:selectedSource.videoCodec,audioCodec:selectedSource.audioCodec};
   reports.mediaInputs=await Promise.all([photo,video].map(async f=>({name:f.name,size:f.size,type:f.type,sha256:await fileHash(f)})));
   assert(reports.mediaInputs[1].sha256===selectedSource.sha256&&video.size===selectedSource.size,'selected real source original bytes changed');
   const pick=file=>{const el=active('input[type="file"]')||root.querySelector('input[type="file"]');assert(el,'file picker missing');const transfer=new DataTransfer();transfer.items.add(file);Object.defineProperty(el,'files',{configurable:true,value:transfer.files});el.dispatchEvent(new Event('change',{bubbles:true}));};
   const tray=()=>active('ul[aria-label="Files to send"]'),row=()=>tray()?.querySelector('li'),busy=()=>!!control('Cancel preparation',tray()||root);
   const filePreview=(file,selector)=>shown(row()?.querySelector(selector))&&shown(control('Remove '+file.name,row()));
   // With reduced motion LocalPicture paints a still. Check the bytes of
   // the image actually drawn, never a re-encoded canvas or an empty frame.
   const previewSelector='img,canvas[data-local-preview]',drawn=new WeakMap(),previewContext=CanvasRenderingContext2D.prototype,draw=previewContext.drawImage;
   const photoSource=()=>{
    const el=row()?.querySelector(previewSelector);
    return shown(el)&&(el instanceof HTMLImageElement?(el.complete&&el.naturalWidth&&el.src):drawn.get(el));
   };
   const previewURL=async()=>{await until(photoSource,'decoded photo preview');return photoSource();};
   try{
    previewContext.drawImage=function(source,...rest){
     const result=draw.call(this,source,...rest);
     if(source instanceof HTMLImageElement&&this.canvas.hasAttribute('data-local-preview'))drawn.set(this.canvas,source.src);
     return result;
    };
    await measure('media.photo-select',()=>pick(photo),()=>!!photoSource(),'real selected photo preview visible',undefined,{file:photo,fileVisible:()=>!!photoSource()&&filePreview(photo,previewSelector)});
    await tap('media.photo-smaller',control('Smaller photo',row()),()=>busy()||row()?.textContent.includes('JPEG'),'accurate preparation feedback or completed photo result',()=>!busy()&&row()?.textContent.includes('JPEG'));
    const changed=await(await fetch(await previewURL())).blob();reports.photoPrepared={type:changed.type,size:changed.size,sha256:await fileHash(changed)};assert(changed.type==='image/jpeg'&&changed.size<photo.size*.9,'photo preparation did not produce bounded JPEG');
    await tap('media.photo-original',control('Original file',row()),()=>control('Original file',row())?.getAttribute('aria-pressed')==='true'&&row()?.textContent.includes('Original'),'explicit original choice restored');
    const restored=await(await fetch(await previewURL())).blob();assert(await fileHash(restored)===reports.mediaInputs[0].sha256,'photo original bytes changed');
    await tap('media.photo-remove',control('Remove fixture-photo.png'),()=>!tray(),'selected photo removed');
   }finally{previewContext.drawImage=draw;}
   await measure('media.video-select',()=>pick(video),()=>!!row()?.querySelector('video'),'real selected video preview visible',undefined,{file:video,fileVisible:()=>filePreview(video,'video')});
   const preview=row().querySelector('video');
   try{await until(()=>preview.readyState>=1,'actual video metadata');}catch(e){
    reports.videoMetadataFailure={readyState:preview.readyState,networkState:preview.networkState,errorCode:preview.error?.code??null,errorMessage:(preview.error?.message||'').slice(0,500),currentSrcScheme:preview.currentSrc.match(/^([a-z][a-z0-9+.-]*):/i)?.[1]||'',duration:Number.isFinite(preview.duration)?preview.duration:String(preview.duration),width:preview.videoWidth,height:preview.videoHeight};
    throw e;
   }
   reports.videoOriginalMetadata={duration:preview.duration,width:preview.videoWidth,height:preview.videoHeight};assert(Math.abs(preview.duration-selectedSource.duration)<.1&&preview.videoWidth===selectedSource.width&&preview.videoHeight===selectedSource.height,'capability-selected video original metadata changed');
   preview.muted=true;let playbackError;void preview.play().catch(e=>{playbackError=String(e.message||e);});
   try{await until(()=>preview.currentTime>0||playbackError,'actual portable video playback');assert(!playbackError,playbackError);}catch(e){reports.presentationFailures.push({id:'media.actual-playback',error:String(e.message||e)});}finally{preview.pause();}
   reports.videoOriginalPlayback={played:preview.currentTime>0,currentTime:preview.currentTime,error:playbackError,container:selectedSource.container,videoCodec:selectedSource.videoCodec,audioCodec:selectedSource.audioCodec};
   // Hold the real codec's capability check so this cancellation case cannot
   // accidentally finish the tiny clip between input and its paint opportunity.
   // Normal encoding/audio preservation has its own real-file rendered test.
   const encoder=globalThis.VideoEncoder,check=encoder?.isConfigSupported;let releaseCodec,codecReached=false;
   const codecGate=new Promise(resolve=>{releaseCodec=resolve;});
   if(check)encoder.isConfigSupported=async function(...args){codecReached=true;await codecGate;return check.apply(this,args);};
   try{
    await tap('media.video-prepare-start',control('Smaller video',row()),()=>busy(),'accurate video preparation progress visible');
    if(check)await until(()=>codecReached,'real video codec capability check');
    await tap('media.video-prepare-cancel',control('Cancel preparation',row()),()=>!busy()&&control('Original file',row())?.getAttribute('aria-pressed')==='true','cancel leaves original selected');
    reports.mediaCancellation={codecCheckHeld:!!check,codecCheckReached:codecReached,originalRestored:true};
   }finally{if(check)encoder.isConfigSupported=check;releaseCodec();}
   const videoRestored=await(await fetch(row().querySelector('video').src)).blob();assert(await fileHash(videoRestored)===reports.mediaInputs[1].sha256,'cancelled video original bytes changed');
   await fill('media.original-send-text',text(),'Exact original video');
   await tap('media.original-send',control('Send'),()=>!tray(),'composer hands off exact original',()=>staged.length===1&&view.messages.some(m=>m.body==='Exact original video'));
   assert(staged[0].sha256===reports.mediaInputs[1].sha256&&staged[0].size===video.size&&staged[0].type===video.type,'sent video changed exact original');
   const broken=new File([new Uint8Array([1,2,3,4])],'fixture-unsupported.mp4',{type:'video/mp4'});await measure('media.unsupported-select',()=>pick(broken),()=>!!tray(),'unsupported real File retained in tray',undefined,{file:broken,fileVisible:()=>filePreview(broken,'video')});
   const beforeUnsupported=row().querySelector('[role="status"]').textContent;await tap('media.unsupported-prepare',control('Smaller video',row()),()=>busy()||row()?.querySelector('[role="status"]')?.textContent!==beforeUnsupported,'unsupported processing progress or explicit fallback visible',()=>!busy()&&row()?.querySelector('[role="status"]')?.textContent!==beforeUnsupported&&row()?.textContent.toLowerCase().includes('original'));
   const unsupported=await(await fetch(row().querySelector('video').src)).blob();assert(await fileHash(unsupported)===await fileHash(broken),'unsupported fallback original changed');await tap('media.unsupported-remove',control('Remove fixture-unsupported.mp4'),()=>!tray(),'unsupported selection removed');
   // Incoming/readable file presentation uses real bytes through Host.file.
   // Android's earlier document handler exercises native export, cancelled by
   // the owned instrumentation monitor; other hosts capture only the link.
   const downloadCapture=e=>{const a=e.composedPath().find(n=>n instanceof HTMLAnchorElement&&n.hasAttribute('download'));if(!a)return;e.preventDefault();reports.downloadIntents.push({name:a.download,url:a.href,at:performance.now(),nativeEffect:host.platform==='android'?'native export; provider cancelled by test monitor':false});};
   reports.downloadIntents=[];shadow.addEventListener('click',downloadCapture,true);
   const fileMessage=view.messages.at(-1),fileID=fileMessage.id,md=new TextEncoder().encode('# Fixture text preview\n\nExact private **original** text.'),binary=new Uint8Array([0,255,0,1]);
   presentationFiles.set(fileID+':0',md);presentationFiles.set(fileID+':1',new Uint8Array(await photo.arrayBuffer()));presentationFiles.set(fileID+':2',binary);
   fileMessage.attachments=[{index:0,name:'fixture-preview.md',size:md.length,openable:true},{index:1,name:'fixture-picture.png',size:photo.size,openable:true},{index:2,name:'fixture-binary.txt',size:binary.length,openable:true}];emit();
   const textPreview=()=>sheet('fixture-preview.md'),textOpen=()=>control('Preview fixture-preview.md');await until(textOpen,'actual attachment preview offered');
   const opening=name=>sheet(name)?.querySelector('[role=status]')?.textContent.includes('Opening '+name+'…');
   await tap('files.text-preview',textOpen(),brief(()=>opening('fixture-preview.md')),'the pending viewer opens for the selected file',()=>!!textPreview()&&textPreview().textContent.includes('Exact private original text.'));
   assert(textPreview().querySelector('strong')?.textContent==='original','Markdown preview must render exact received text');
   await closeSheet('files.text-close','fixture-preview.md');
   failReadOnce=fileID+':0';
   const retryPreview=()=>control('Retry preview fixture-preview.md');
   await tap('files.text-interrupted',textOpen(),brief(()=>opening('fixture-preview.md')),'the viewer opens before the interrupted read returns',()=>!!retryPreview()&&textPreview()?.querySelector('[role=alert]')?.textContent.includes('Synthetic file read interrupted'));
   await tap('files.text-retry',retryPreview(),brief(()=>opening('fixture-preview.md')),'the viewer retries the same file',()=>textPreview()?.querySelector('strong')?.textContent==='original'&&!retryPreview()&&!textPreview().querySelector('[role=alert]'));
   await closeSheet('files.retry-close','fixture-preview.md');
   const download=control('Download fixture-preview.md');await tap('files.download-intent',download,brief(()=>{
    const label=active('[title="fixture-preview.md"]')?.nextElementSibling;
    return download.disabled&&onScreen(label)&&label.textContent==='Preparing download…';
   }),'download decrypt/read pending',()=>!download.disabled&&reports.downloadIntents.some(d=>d.name==='fixture-preview.md'));
   const handed=reports.downloadIntents.find(d=>d.name==='fixture-preview.md'),handedBytes=new Uint8Array(await(await fetch(handed.url)).arrayBuffer());assert(handedBytes.length===md.length&&handedBytes.every((v,i)=>v===md[i]),'download intent changed exact original bytes');reports.downloadOriginal={id:fileID,index:0,dir:fileMessage.dir,name:handed.name,sha256:await fileHash(new Blob([handedBytes])),exactBytes:true,providerWrite:'not_executed',claim:host.platform==='android'?'link bytes verified; native export and cancellation require instrumentation proof':'owned download-link intent captured; no OS save dialog or persisted-file claim'};
   await tap('files.binary-preview-refused',control('Preview fixture-binary.txt'),brief(()=>opening('fixture-binary.txt')),'the viewer checks the selected file before showing text',()=>sheet('fixture-binary.txt')?.querySelector('[role=alert]')?.textContent.includes('Couldn’t preview fixture-binary.txt:'));
   assert(!sheet('fixture-binary.txt').querySelector('pre')&&!control('Retry preview fixture-binary.txt')&&!!sheetAction('Download'),'binary content offers Download without text or read retry');
   await closeSheet('files.binary-preview-close','fixture-binary.txt');
   const picture=control('Open picture fixture-picture.png');await until(()=>picture?.querySelector('img')?.complete&&picture.querySelector('img').naturalWidth>0,'real picture thumbnail decoded');
   await tap('files.picture-open',picture,()=>!!active('[role="region"][aria-label="Image: drag to pan, pinch or scroll to zoom"]'),'exact original picture viewer visible');
   const zoom=()=>active('output[aria-label="Zoom level"]'),z=zoom().textContent;await tap('files.picture-zoom-in',control('Zoom in'),()=>zoom()?.textContent!==z,'viewer zoom level changed');
   const enlarged=zoom().textContent;await tap('files.picture-fit',control('Fit'),()=>zoom()?.textContent!==enlarged,'viewer fit restored');
   const crop=()=>active('dialog[aria-label="Your profile picture"][open]');await tap('files.picture-use-as-profile',control('Use as my picture'),()=>!!crop(),'real received picture crop editor visible',()=>!!crop()?.querySelector('canvas[aria-label="Picture crop preview"]')&&!control('Save picture',crop()).disabled);
   const cropZoom=crop().querySelector('output[aria-label="Zoom level"]'),beforeCrop=cropZoom.textContent;await tap('files.crop-zoom',control('Zoom in',crop()),()=>onScreen(cropZoom)&&cropZoom.textContent==='115%','real crop zoom level changed');await tap('files.crop-reset',control('Reset',crop()),()=>onScreen(cropZoom)&&cropZoom.textContent===beforeCrop,'exact original crop framing restored');
   const pictureWrites=()=>reports.apiCalls.filter(c=>c.method==='write'&&c.path==='/api/person/picture').length;
   const writesBeforeCancel=pictureWrites();
   const originalViewer=()=>active('[role="region"][aria-label="Image: drag to pan, pinch or scroll to zoom"]');
   await tap('files.crop-cancel',control('Cancel',crop()),()=>!crop(),'profile crop cancelled; original picture viewer retained',()=>!crop()&&!!originalViewer());
   assert(pictureWrites()===writesBeforeCancel,'crop cancel must not save a profile picture');
   if(host.platform==='daemon')await tap('files.picture-native-open-refused',control('Open in default app'),brief(()=>!!control('Opening…')),'native open trigger pending',()=>visibleText('Synthetic native image open refused; no external app launched'));
   const viewer=[...scope().querySelectorAll('[role="dialog"]')].find(d=>d.querySelector('output[aria-label="Zoom level"]'));await tap('files.picture-close',control('Close',viewer),()=>!active('[role="region"][aria-label="Image: drag to pan, pinch or scroll to zoom"]'),'exact picture viewer closed');await retire();
   const bubble=root.querySelector('[data-mid="'+fileID+'"] [data-message-bubble]');
   await contextMenu('assign.actions-open',bubble,()=>!!sheetAction('Assign to your agent…'),'exact source actions visible');
   await tap('assign.preview-open',sheetAction('Assign to your agent…'),()=>!!sheet('Assign to your agent'),'assignment preview names source and exact target choice');await retire();
   const assign=()=>sheet('Assign to your agent');await until(()=>assign().querySelector('select')?.options.length>1,'exact own agent options');
   assert(assign().textContent.includes(fileMessage.body)&&assign().textContent.includes('fixture-preview.md'),'assignment source text/files missing');
   const assignmentHost=host.platform==='daemon'?overview.me.address:overview.agent_devices[0],assignmentAgent=host.platform==='daemon'?catalog.agents[0].record.id:'7'.repeat(32);await fill('assign.target',assign().querySelector('select'),assignmentHost+'#'+assignmentAgent);
   const instruction=assign().querySelector('textarea');await fill('assign.blank',instruction,'',()=>instruction.value===''&&control('Send task',assign()).disabled,'blank assignment cannot submit');
   await fill('assign.instruction',instruction,'Review this exact selected original.');
   const chosen=[...assign().querySelectorAll('input[type=checkbox]')];assert(chosen.length===3&&chosen.every(c=>c.checked),'all available original files initially selected');
   for(const [i,c] of chosen.entries())if(i>0)await tap('assign.exclude-file-'+i,c,()=>!c.checked,'explicit original attachment excluded from new task');
   const beforeSends=reports.assignmentAttempts.length,send=control('Send task',assign());await tap('assign.refused',send,brief(()=>!!control('Sending task…',assign())),'exact assignment submission pending',()=>visibleText('Synthetic assignment refused; no task or native work started'));
   assert(reports.assignmentAttempts.length===beforeSends+1,'one exact assignment attempt');const firstAttempt=reports.assignmentAttempts.at(-1);const invited=reports.assignmentInvites.at(-1);assert(invited.host===assignmentHost&&invited.agent_id===assignmentAgent&&invited.topic===firstAttempt.topic&&firstAttempt.pid==='assignment-pid'&&firstAttempt.kind==='task'&&firstAttempt.body.includes('agentnet:message/'+fileID+'?conv='+view.id)&&firstAttempt.body.includes('> '+fileMessage.body),'assignment exact host/agent/original provenance lost');
   assert(staged.at(-1).sha256===reports.downloadOriginal.sha256,'assignment staged bytes differ from reviewed original');
   await until(()=>control('Retry this task',assign()),'retry offered after the refusal');const retry=control('Retry this task',assign());await tap('assign.retry-refused',retry,brief(()=>!!control('Sending task…',assign())),'same prepared assignment retry pending',()=>visibleText('Synthetic assignment refused; no task or native work started')&&!control('Sending task…',assign()));
   assert(reports.assignmentAttempts.at(-1).id===firstAttempt.id&&reports.assignmentAttempts.at(-1).body===firstAttempt.body,'retry changed prepared task ID/body');
   await closeSheet('assign.close','Assign to your agent');shadow.removeEventListener('click',downloadCapture,true);
   // A big received file waits for a tap (FileView.fetch "wait", Telegram-like):
   // progress shows before the request returns; a refused attempt keeps the
   // file offered with Retry; the next one completes through held progress
   // answers (each request carries the bytes already shown, no timer), and
   // the ordinary save action returns. Bytes are invented; no relay is used.
   const bigID='b'.repeat(32),bigSize=25*1024*1024,bigCalls=[];let bigAttempts=0,bigHave=0;
   bigFetch=async path=>{const u=new URL(path,location.origin),call={path:u.pathname,dir:u.searchParams.get('dir'),after:u.searchParams.get('after'),start:performance.now()};bigCalls.push(call);
    assert(u.pathname.startsWith('/api/files/'+bigID+'/0/')&&call.dir==='in','exact waiting file reference');
    if(u.pathname.endsWith('/fetch')){await pause(300);if(++bigAttempts===1)throw Error('Synthetic relay unavailable; Retry is safe.');bigHave=0;return{have:0,total:bigSize,done:false,fetching:true};}
    assert(Number(call.after)===bigHave,'progress asks past the bytes it showed');await pause(120);bigHave=Math.min(bigSize,bigHave+bigSize/4);
    if(bigHave>=bigSize){const m=view.messages.find(m=>m.id===bigID);m.attachments[0].fetch='';emit();return{have:bigSize,total:bigSize,done:true};}
    return{have:bigHave,total:bigSize,done:false,fetching:true};};
   view.messages.push({...clone(fileMessage),id:bigID,lid:bigID,dir:'in',from:peer.address,body:'Fixture big clip',reactions:[],unread:false,attachments:[{index:0,name:'fixture-clip.mp4',size:bigSize,openable:true,fetch:'wait'}]});emit();
   const bigOffer=()=>control(/^Download fixture-clip\.mp4, /),bigBar=()=>active('[role="progressbar"][aria-label="Downloading fixture-clip.mp4"]');await until(bigOffer,'big file offered for download');
   assert(!control('Play video fixture-clip.mp4')&&!control('Download fixture-clip.mp4'),'waiting video offers neither playback nor save');
   await tap('files.big-download-refused',bigOffer(),()=>!!bigBar(),'download progress visible before the request returns',()=>visibleText('Couldn’t download: Synthetic relay unavailable')&&!!control('Retry download fixture-clip.mp4'));
   await tap('files.big-download',control('Retry download fixture-clip.mp4'),()=>!!bigBar(),'download progress visible at once',()=>!bigBar()&&!!control('Download fixture-clip.mp4'));
   const steps=bigCalls.filter(c=>c.path.endsWith('/progress'));assert(steps.length===4&&steps.every((c,i)=>i===0||c.start>=steps[i-1].start),'one held progress answer per step');
   reports.bigFileDownload={attempts:bigAttempts,progressRequests:steps.length,calls:bigCalls.length};bigFetch=null;
   reports.filePresentation={fileID,fileCalls:reports.fileCalls,assignmentNativeEffects:false,downloadNativeEffect:host.platform==='android'?'native export; provider cancelled by test monitor':false,providerWrite:'not_executed',originalBytesVerified:true};

   // Reuse this engine's verified source for both the single video and the album.
   const videoID='c'.repeat(32),albumID='d'.repeat(32);
   const videoName='fixture-inline.'+selectedSource.container,albumName='fixture-album.'+selectedSource.container;
   const clip=new Uint8Array(await video.arrayBuffer());
   const movie=name=>({index:0,name,size:clip.length,openable:true});
   const incoming=(id,attachments)=>({...clone(fileMessage),id,lid:id,dir:'in',from:peer.address,body:'',unread:false,attachments});
   presentationFiles.set(videoID+':0',clip);
   presentationFiles.set(albumID+':0',clip);
   presentationFiles.set(albumID+':1',new Uint8Array(await photo.arrayBuffer()));
   view.messages.push(incoming(videoID,[movie(videoName)]),incoming(albumID,[movie(albumName),{index:1,name:'fixture-album.png',size:photo.size,openable:true}]));
   emit();
   const inlinePlay=()=>control('Play video '+videoName);
   const videoGroup=()=>active('[role="group"][aria-label="Video '+videoName+'"]');
   const inlinePlayer=()=>videoGroup()?.querySelector('video');
   const videoReady=el=>el?.readyState>=2&&el.videoWidth===selectedSource.width&&el.videoHeight===selectedSource.height;
   await until(inlinePlay,'incoming video offers Play');
   inlinePlay().scrollIntoView({block:'nearest'});
   await until(()=>inlinePlay()?.getAttribute('data-poster')==='ready','poster read finishes before Play');
   await tap('files.video-play',inlinePlay(),brief(()=>inlinePlay()?.getAttribute('aria-busy')==='true'&&!!control('Close video '+videoName)),
    'video shows loading and Close immediately',()=>videoReady(inlinePlayer()));
   await tap('files.video-close',control('Close video '+videoName),()=>!!inlinePlay()&&!inlinePlayer(),
    'Close unloads decoded video and restores Play',()=>!!inlinePlay()&&!inlinePlayer()&&!control('Close video '+videoName));

   const tile=()=>control('Open video '+albumName);
   const albumVideo=()=>active('[role="dialog"] [role="group"][aria-label="Video '+albumName+'"]');
   await until(tile,'album offers the exact video tile');
   await tap('files.album-video',tile(),()=>!!albumVideo()&&!!control('Close video '+albumName,albumVideo()),
    'album opens the selected video card while its read is pending',
    ()=>videoReady(albumVideo()?.querySelector('video')));
   reports.mediaProcessing='Photo conversion is actual CPU work and reported separately; video cancellation/unsupported choice measures UI. Actual codec output/audio/orientation/deadline qualification remains earlier media evidence.';
  }
  if(suite==='review'){
   await tap('review.open',button(/^Requests/),()=>[...scope().querySelectorAll('h1,h2')].some(h=>h.textContent==='Requests'&&onScreen(h))&&!!active('section[aria-label="Codex native request"]'),'Requests heading visible and native decision available');
   const unreadChats=()=>active('nav[aria-label="Main"] button[aria-description="1 unread"]');
   assert(onScreen(unreadChats())&&unreadChats().querySelector('[data-part="chats-unread"]')?.textContent==='1'&&!active('#review-unread-title')&&!active('[data-unread-key]'),'ordinary unread belongs in Chats, outside Requests');
   const card=active('section[aria-label="Codex native request"]');assert(card.textContent.includes('printf fixture'),'native card exact operation missing');
   const pendingResponse=text=>{const el=control(text,active('section[aria-label="Codex native request"]'));return el?.disabled===true&&onScreen(el);};
   const deny=control('Deny this action',card);assert(deny,'Missing control review.native-deny');deny.scrollIntoView({block:'nearest'});await frame();
   assert(onScreen(deny),'native deny control visible before input');
   await measure('review.native-deny',()=>deny.click(),brief(()=>pendingResponse('Sending denial…')),'invented callback response saved, native result explicitly pending',()=>card.textContent.includes('Response saved.'));
   assert(!card.textContent.includes('completed successfully'),'invented callback claimed execution');
   const report=overview.review[0].report,renew=()=>{report.items[0].native.token='4'.repeat(32);emit();};renew();await until(()=>!!control('Allow this action')&&!control('Allow this action').disabled,'new exact native token controls');nativeFailure=true;
   await tap('review.native-allow-error',control('Allow this action'),brief(()=>pendingResponse('Sending approval…')),'lost callback response exposes same-ID retry',()=>control('Retry response')?.disabled===false&&visibleText('Synthetic native callback response unavailable'));
   await tap('review.native-retry',control('Retry response'),brief(()=>pendingResponse('Sending approval…')),'same callback response saved while native outcome unknown',()=>!control('Retry response')&&active('section[aria-label="Codex native request"]')?.textContent.includes('Response saved.'));
   const responses=reports.apiCalls.filter(c=>c.request?.do==='continue'||c.request?.action==='continue').slice(-2);assert(responses.length===2&&responses[0].request.send_id===responses[1].request.send_id&&(responses[0].request.body||responses[0].request.text)===(responses[1].request.body||responses[1].request.text),'native retry changed exact prepared response');
   const groupCard=title=>[...root.querySelectorAll('article')].find(a=>a.textContent.includes(title));
   await tap('review.group-join',control('Join',groupCard('Fixture invitation 0')),()=>!groupCard('Fixture invitation 0'),'group choice leaves active attention immediately',()=>!overview.group_invitations.some(g=>g.title==='Fixture invitation 0'));
   await tap('review.group-refuse',control('No thanks',groupCard('Fixture invitation 1')),()=>!groupCard('Fixture invitation 1'),'exact declined invitation leaves attention immediately',()=>overview.group_invitations.length===0);
   await tap('review.device-approve-review',control('Approve device'),()=>!!control('Yes, it’s mine'),'concrete device authorization confirmation');
   await tap('review.device-approve',control('Yes, it’s mine'),brief(()=>visibleText('Approving Fixture review phone 0…')||!writeDelay&&(overview.links.length===1&&!sheet('Is “Fixture review phone 0” your device?'))),'device approval pending, then exact request recorded by the invented host',()=>overview.links.length===1&&!sheet('Is “Fixture review phone 0” your device?'));await retire();
   await tap('review.device-refuse',control('Refuse'),brief(()=>visibleText('Refusing Fixture review phone 1…')||!writeDelay&&(overview.links.length===0&&!control('Refuse'))),'device refusal pending, then other exact request removed',()=>overview.links.length===0&&!control('Refuse'));
   const collapse=control(/^Requests from your agents/);await tap('review.report-collapse',collapse,()=>collapse.getAttribute('aria-expanded')==='false','native request reports collapsed');
   await tap('review.report-expand',collapse,()=>collapse.getAttribute('aria-expanded')==='true'&&!!active('section[aria-label="Codex native request"]'),'native request report restored');
   const details=active('details');if(details)await tap('review.report-details',details.querySelector('summary'),()=>details.open,'report details expanded');
   await tap('review.return-chats',unreadChats(),()=>!!initialChat(),'normal chat list restored for exact proposed-task review');await chat();
   const proposal={...clone(view.messages[0]),id:'a'.repeat(32),lid:'a'.repeat(32),dir:'in',from:peer.address,kind:'answer',body:'Review the exact fixture release notes.\nKeep original provenance.',state:'proposal',can:[],actions:['do_it'],at:now};view.messages.push(proposal);emit();
   const proposalRow=()=>root.querySelector('[data-mid="'+proposal.id+'"]');await until(()=>proposalRow()&&control('Do it',proposalRow()),'exact suggested task offered');
   await tap('proposal.change-open',control('Change…',proposalRow()),()=>!!sheet('Change suggested task'),'exact suggestion editor visible');
   const change=()=>sheet('Change suggested task'),edit=change().querySelector('textarea');assert(edit.value===proposal.body,'proposal editor rebound original');
   await fill('proposal.blank',edit,'',()=>edit.value===''&&control('Send revised task',change()).disabled,'blank revised task disabled');
   await fill('proposal.edit',edit,'Review only this exact private fixture.');
   const original=change().querySelector('details');await tap('proposal.original-disclosure',original.querySelector('summary'),()=>original.open&&original.textContent.includes(proposal.body),'exact original suggestion disclosed');
   const noWrite=reports.proposalAttempts.length;await closeSheet('proposal.change-cancel','Change suggested task');assert(reports.proposalAttempts.length===noWrite,'editing/cancel sent a task');
   await tap('proposal.change-reopen',control('Change…',proposalRow()),()=>!!change(),'same exact proposal reopened');assert(change().querySelector('textarea').value===proposal.body,'cancelled draft changed original suggestion');
   await fill('proposal.revised-text',change().querySelector('textarea'),'Review only this exact private fixture.');
   const submit=control('Send revised task',change());try{await tap('proposal.revised-refused',submit,brief(()=>!!control('Sending…',change())),'revised task submission pending',()=>onScreen(change()?.querySelector('[role=alert]'))&&change().querySelector('[role=alert]').textContent==='Synthetic proposal refused; normal task authority required'&&!control('Sending…',change()));}catch(e){reports.presentationFailures.push({id:'proposal.revised-refused',error:String(e),alerts:[...scope().querySelectorAll('[role=alert]')].map(el=>({text:el.textContent,inert:!!el.closest('[inert]'),shown:shown(el),onScreen:onScreen(el),rect:el.getBoundingClientRect().toJSON()}))});}
   assert(change().querySelector('textarea').value==='Review only this exact private fixture.','refusal lost revised draft');assert(reports.proposalAttempts.at(-1).id===proposal.id&&reports.proposalAttempts.at(-1).body==='Review only this exact private fixture.','revised submission changed exact proposal/body');
   const refusal='Synthetic proposal refused; normal task authority required',inline=change().querySelector('[role=alert]');assert(onScreen(inline)&&!inline.closest('[inert]'),'refusal must be readable inside active modal');assert([...scope().querySelectorAll('[role=alert]')].filter(el=>el.textContent===refusal).length===1,'revised refusal must not duplicate a global toast');
   const firstRevision=clone(reports.proposalAttempts.at(-1)),attempts=reports.proposalAttempts.length,retryRevision=control('Send revised task',change());await tap('proposal.revised-retry-refused',retryRevision,brief(()=>!!control('Sending…',change())),'explicit revised retry pending',()=>reports.proposalAttempts.length===attempts+1&&onScreen(change()?.querySelector('[role=alert]'))&&!control('Sending…',change()));assert(JSON.stringify(reports.proposalAttempts.at(-1))===JSON.stringify(firstRevision)&&change().querySelector('textarea').value===firstRevision.body,'explicit retry changed original ID/body or lost retained revision');
   reports.proposalInlineRefusal={id:firstRevision.id,body:firstRevision.body,attempts:2,singleActiveInlineError:true,globalErrorDuplicated:false,rect:change().querySelector('[role=alert]').getBoundingClientRect().toJSON()};
   await closeSheet('proposal.refused-close','Change suggested task');
   const doIt=control('Do it',proposalRow());await tap('proposal.exact-refused',doIt,brief(()=>doIt.disabled),'original suggestion submission pending',()=>!doIt.disabled&&visibleText('Synthetic proposal refused; normal task authority required'));
   assert(reports.proposalAttempts.at(-1).do==='do_it'&&reports.proposalAttempts.at(-1).id===proposal.id&&!reports.proposalAttempts.at(-1).body,'Do it must preserve exact stored proposal identity');
   // Native/standing permissions stay concrete. Review and cancel their exact
   // forms, and demonstrate a refused one-time native authorization only.
   const request={...clone(view.messages[0]),id:'b'.repeat(32),lid:'b'.repeat(32),dir:'in',from:peer.address,kind:'task',body:'Fixture task requiring one exact owner decision',state:'awaiting',actions:['accept','accept_always','decline','approve','reply'],can:[],at:now};view.messages.push(request);emit();
   const requestRow=()=>root.querySelector('[data-mid="'+request.id+'"]');await until(()=>requestRow()&&control('Allow once',requestRow()),'exact current owner decision offered');
   await tap('review.decline-open',control('Decline',requestRow()),()=>!!sheet('Decline this task?'),'decline review names exact task');await fill('review.decline-reason',sheet('Decline this task?').querySelector('textarea'),'Keep this private fixture pending.');await closeSheet('review.decline-cancel','Decline this task?');
   const always=control(/^Always allow/,requestRow());await tap('review.standing-open',always,()=>!![...scope().querySelectorAll('[role="dialog"]')].find(d=>shown(d)&&d.querySelector('h2')?.textContent.startsWith('Always allow')),'concrete standing-permission review visible');
   const standing=[...scope().querySelectorAll('[role="dialog"]')].find(d=>shown(d)&&d.querySelector('h2')?.textContent.startsWith('Always allow'));assert(standing.textContent.includes('current and future verified devices')||standing.textContent.includes('exact device key'),'permission principal scope missing');
   const turnOff=control('Or turn it off in a terminal',standing);await tap('review.standing-terminal-details',turnOff,()=>turnOff.getAttribute('aria-expanded')==='true','existing terminal revocation command disclosed without running it');await closeSheet('review.standing-cancel',standing.querySelector('h2').textContent);
   const once=control('Allow once',requestRow());await tap('review.allow-once-refused',once,brief(()=>once.disabled),'one-time exact decision pending',()=>!once.disabled&&visibleText('Synthetic one-time authorization refused; no native work started'));
   assert(reports.ownerDecisionAttempts.at(-1).id===request.id&&request.state==='awaiting','refusal must leave exact request awaiting');
   reports.proposalPresentation={attempts:clone(reports.proposalAttempts),nativeEffects:false,refusedOnly:true};reports.ownerDecisionPresentation={attempts:clone(reports.ownerDecisionAttempts),nativeEffects:false,standingGrantWrites:0};

  }
  if(suite==='requestcards'){
   const row=m=>root.querySelector('[data-mid="'+m.id+'"]');
   const card=m=>[...root.querySelectorAll('article')].find(a=>a.querySelector("[data-open]")&&a.textContent.includes(m.body));
   const openSheet=async(id,button,title)=>tap(id,button,()=>onScreen(sheet(title)),'exact '+title+' confirmation visible');
   const cancel=async(id,title)=>{
    const d=sheet(title),writes=reports.ownerDecisionAttempts.length;
    await tap(id,control('Cancel',d),()=>d.hasAttribute('data-ending-style')||!d.isConnected,'confirmation starts closing',()=>!d.isConnected);
    await retire();
    assert(reports.ownerDecisionAttempts.length===writes,'Cancel sent a request-card decision');
   };
   const handled='Mark as handled?',mark='Mark as handled';
   await chat();
   const interrupted=cardRequests.a;
   const disclosure=()=>row(interrupted)?.querySelector('[data-terminal-request]');
   await until(()=>!!disclosure(),'exact interrupted request');
   await tap('requestcards.chat-disclose',disclosure().querySelector('summary'),()=>disclosure().open&&shown(control(mark,disclosure())),'interrupted request shows its handling action');
   await openSheet('requestcards.chat-handle-open',control(mark,disclosure()),handled);
   await cancel('requestcards.chat-handle-back',handled);
   await openSheet('requestcards.chat-handle-reopen',control(mark,disclosure()),handled);
   await tap('requestcards.chat-handle-confirm',control(mark,sheet(handled)),
    brief(()=>onScreen(row(interrupted)?.querySelector('[data-dismiss-pending]'))),
    'exact interrupted card shows handling feedback',
    ()=>interrupted.state==='resolved'&&!!row(interrupted)&&!row(interrupted).querySelector('[data-dismiss-pending]')&&!disclosure()&&!sheet(handled));
   await retire();

   if(innerWidth<1024)await tap('requestcards.back-to-chats',control('Back to chats'),()=>!!initialChat(),'phone chat list visible before Requests');
   const second=cardRequests.c,running=cardRequests.b;
   await tap('requestcards.open',button(/^Requests/),()=>!!card(second)&&onScreen(card(running)),'Requests shows exact interrupted and running cards');
   await openSheet('requestcards.list-handle-open',control(mark,card(second)),handled);
   await cancel('requestcards.list-handle-back',handled);
   await openSheet('requestcards.list-handle-reopen',control(mark,card(second)),handled);
   await tap('requestcards.list-handle-refused',control(mark,sheet(handled)),
    brief(()=>!card(second)&&!!card(running)),'only the selected request leaves attention immediately',
    ()=>!!card(second)&&control(mark,card(second))?.disabled===false&&!!card(running)&&visibleText('Synthetic request-card decision refused'));
   await retire();
   await openSheet('requestcards.list-handle-retry',control(mark,card(second)),handled);
   await tap('requestcards.list-handle-confirm',control(mark,sheet(handled)),
    brief(()=>!card(second)&&!!card(running)),'retried request leaves attention immediately',
    ()=>second.state==='resolved'&&!card(second)&&!!card(running)&&!sheet(handled));
   await retire();

   const stop='Stop this request?';
   await openSheet('requestcards.list-stop-open',control('Stop',card(running)),stop);
   await cancel('requestcards.list-stop-back',stop);
   await openSheet('requestcards.list-stop-reopen',control('Stop',card(running)),stop);
   const d=sheet(stop);
   await tap('requestcards.list-stop-confirm',control('Stop',d),
    brief(()=>!card(running)||control('Stop',card(running))?.disabled===true&&(d.hasAttribute('data-ending-style')||!d.isConnected)),
    'exact running request becomes non-actionable and confirmation closes',
    ()=>running.state==='cancelled'&&!card(running)&&!d.isConnected);
   const expected=[['resolve',interrupted.id],['resolve',second.id],['resolve',second.id],['cancel',running.id]];
   assert(JSON.stringify(reports.ownerDecisionAttempts.map(a=>[a.do,a.id]))===JSON.stringify(expected),'only exact decisions were attempted, including the explicit retry');
  }
  if(suite==='requestdetails'){
   const card=title=>[...root.querySelectorAll('article')].find(a=>shown(a)&&a.textContent.includes(title)),ask=i=>card('Fixture admin ask '+i+' asks');
   await tap('requestdetails.open',button(/^Requests/),()=>[...scope().querySelectorAll('h1,h2')].some(h=>h.textContent==='Requests'&&onScreen(h))&&!!ask(0)&&!!ask(1),'Requests heading and both exact group admin asks visible');
   const adminCalls=()=>reports.apiCalls.filter(c=>c.path==='/api/groups/admin-requests');
   // A refused decision leaves at input, then returns with the relay's reason.
   adminRefusals=1;
   await tap('requestdetails.admin-decline-refused',control('Decline',ask(1)),brief(()=>!ask(1)&&!!ask(0)),'declined ask leaves attention at input, other ask stays',()=>!!ask(1)&&onScreen(ask(1).querySelector('[role=alert]'))&&ask(1).querySelector('[role=alert]').textContent.includes('Synthetic relay refusal'));
   assert(adminCalls().length===1&&adminCalls()[0].request.approve===false&&adminCalls()[0].request.person==='fixture-admin-ask-1'&&overview.group_admin_asks.length===2,'refused decline must name exact ask and keep it');
   const title='Make Fixture admin ask 1 the group’s admin?';
   await tap('requestdetails.admin-review',control('Make admin',ask(1)),()=>!!sheet(title),'confirmation names exact member');
   assert(sheet(title).textContent.includes('The relay refuses this if an admin can still use AgentNet'),'confirmation must state relay refusal condition');
   const facts=control('Details',sheet(title));await tap('requestdetails.admin-details',facts,()=>facts.getAttribute('aria-expanded')==='true'&&sheet(title).textContent.includes('admin1@fixture.invalid')&&sheet(title).textContent.includes('fixture-admin-1/laptop'),'exact member email and device disclosed');
   {const d=sheet(title);await tap('requestdetails.admin-review-cancel',control('Cancel',d),()=>d.hasAttribute('data-ending-style')||!d.isConnected,'confirmation closes from its own Cancel',()=>!d.isConnected);await retire();}assert(adminCalls().length===1&&!!ask(1),'cancel sent a decision or dropped the ask');
   await tap('requestdetails.admin-review-again',control('Make admin',ask(1)),()=>!!sheet(title),'same confirmation reopened');
   await tap('requestdetails.admin-approve',control('Make admin',sheet(title)),brief(()=>!ask(1)&&!!ask(0)),'approved ask leaves attention at input, other ask stays',()=>!ask(1)&&!!ask(0)&&overview.group_admin_asks.length===1);
   assert(adminCalls().length===2&&adminCalls()[1].request.approve===true&&adminCalls()[1].request.person==='fixture-admin-ask-1','approval must name exact ask');await retire();
   const notice=()=>card('Fixture company settings access changed');
   await tap('requestdetails.notice-hide',control('Hide notice',notice()),brief(()=>!notice()),'hidden notice leaves attention at input',()=>!notice()&&visibleText('Notice hidden on this device')&&overview.review.length===0);
   assert(reports.apiCalls.filter(c=>c.request?.do==='resolve').length===1&&reports.apiCalls.find(c=>c.request?.do==='resolve').request.id==='3'.repeat(32),'one exact notice resolve');
   const heldRow=()=>[...root.querySelectorAll('section[aria-labelledby="oks-heldback"] li')].find(shown);
   if(host.platform==='daemon'){
    assert(heldRow()?.textContent.includes('Fixture held message from a changed identity'),'held changed-identity decision missing');
    await tap('requestdetails.held-check',control('Check and trust…',heldRow()),brief(()=>control('Checking…',heldRow())?.disabled===true),'identity check pending at input',()=>visibleText('Its identity is already trusted here.')&&!!control('Check and trust…',heldRow()));
    await tap('requestdetails.held-archive',control('Archive notice',heldRow()),brief(()=>control('Archiving…',heldRow())?.disabled===true),'exact held notice shows Archiving… at input',()=>!heldRow()&&!overview.quarantine.some(q=>q.id==='6'.repeat(32)));
   }else assert(!heldRow()&&!control('Check and trust…'),'browser and Android never offer a local trust decision');
   await settings('About');
   const technical=control('Technical details'),diagnostics=()=>active('section[aria-labelledby="sync-diagnostics"]');
   await tap('requestdetails.technical',technical,()=>technical.getAttribute('aria-expanded')==='true'&&!!diagnostics(),'technical details expose the retained records');
   const records=diagnostics().querySelector('details'),group=()=>[...records.querySelectorAll('li')].find(li=>li.textContent.includes('Fixture missing chat context'));
   await tap('requestdetails.retained',records.querySelector('summary'),()=>records.open&&!!group()&&shown(group()),'retained records include the pending context group');
   assert(!control('Check and trust…',records),'diagnostics must never grant trust');
   const copies=group().querySelector('details'),listed=()=>copies.querySelectorAll('li');
   await tap('requestdetails.copies',copies.querySelector('summary'),()=>copies.open&&listed().length===20,'first twenty individual retained copies');
   await tap('requestdetails.more-copies',control('Show more copies (1)',copies),()=>listed().length===21&&!control(/^Show more copies/,copies),'last retained copy appears');
   const last=listed()[20],lastID=(21).toString(16).padStart(32,'0'),archived=()=>reports.apiCalls.filter(c=>c.request?.do==='archive_held_batch').at(-1)?.request.held;
   assert(last.textContent.includes(lastID),'expected final notice in time order');
   await tap('requestdetails.copy-archive',control('Archive notice',last),brief(()=>control('Archiving…',last)?.disabled===true),'only the exact copy being archived is pending',
    ()=>listed().length===20&&!copies.textContent.includes(lastID)&&archived()?.length===1&&archived()[0].id===lastID);
   await tap('requestdetails.group-archive',control('Archive these 20 notices',group()),brief(()=>control('Archiving…',group())?.disabled===true),'the selected group is pending',
    ()=>!group()&&archived()?.length===20&&overview.quarantine.every(q=>q.code!=='proof_pending'));
   const left=overview.quarantine.map(q=>q.id);
   assert(left.length===(host.platform==='daemon'?1:2)&&left.includes((22).toString(16).padStart(32,'0')),'unrelated retained records did not survive');
   await tap('requestdetails.all-archive',control(/^Archive (1 notice|all 2 notices)$/,records),brief(()=>control('Archiving…',records)?.disabled===true),'remaining notices pending before archive confirmation',
    ()=>!diagnostics()&&!overview.quarantine.length&&archived()?.length===left.length&&archived().every(ref=>left.includes(ref.id)));
  }
  if(suite==='topicdetails'){
   await chat();const [t0]=view.topics,bar=()=>active('[data-part="topic-bar"]'),chip=()=>bar()?.querySelector('[data-topic="'+t0.id+'"]'),cur=()=>bar()?.querySelector('[data-topic="'+t0.id+'"][aria-current="true"]');
   const menu=()=>[...scope().querySelectorAll('[role="menu"]')].find(shown),item=name=>menu()&&control(name,menu()),openMenu=async(id,name)=>{await retire();await tap(id,cur(),()=>!!item(name),'open topic menu offers '+name);};
   const writes=()=>reports.apiCalls.filter(c=>c.method==='write'&&/^\/api\/topic\/(rename|done|reopen)$/.test(c.path)).length;
   // A chip leaves an unsent New topic intent and opens its topic: lit at input, current once loaded.
   // A phone bar without room shows no other chip (Conversation.topics.tsx room/compact): open it from All topics.
   if(!chip()){reports.topicChipUnreachable=innerWidth;await tap('topicdetails.all-open',control(/^All topics \(/),()=>!!sheet('All topics'),'all topics dialog visible');await tap('topicdetails.select',control(/^Fixture named 0,/,sheet('All topics')),()=>!sheet('All topics')&&/bg-ink/.test(chip()?.className||''),'chosen topic lit at input',()=>!!cur());}
   else{await tap('topicdetails.new-intent',control('New topic'),()=>control('New topic')?.getAttribute('aria-pressed')==='true','new-topic intent selected');
   await tap('topicdetails.chip-open',chip(),()=>control('New topic')?.getAttribute('aria-pressed')==='false'&&/bg-ink/.test(chip()?.className||''),'intent discarded and chosen chip lit at input',()=>!!cur()&&control('New topic')?.getAttribute('aria-pressed')==='false');}await retire();
   await openMenu('topicdetails.menu-all-open','All topics');
   await tap('topicdetails.menu-all',item('All topics'),()=>!!sheet('All topics'),'all topics dialog from the topic menu');await closeSheet('topicdetails.all-close','All topics');
   await openMenu('topicdetails.menu-rename','Rename…');await tap('topicdetails.rename-open',item('Rename…'),()=>!!sheet('Rename topic'),'rename sheet visible');
   assert(visibleText('Its first message: “Fixture first line 0”'),'automatic title not offered');const w0=writes();
   await tap('topicdetails.rename-reset',control(/^Use (its first message|automatic title for everyone)$/,sheet('Rename topic')),()=>!sheet('Rename topic'),'rename sheet leaves at input',()=>!t0.renamed&&label(cur()).includes('Fixture first line 0'));
   assert(writes()===w0+1&&reports.apiCalls.filter(c=>c.path==='/api/topic/rename').at(-1).request.title==='','reset must send one empty-title rename');
   await openMenu('topicdetails.menu-done','Mark done');await tap('topicdetails.mark-done',item('Mark done'),brief(()=>visibleText('Saving change…')),'pending change visible at input',()=>t0.state==='done'&&!!cur());
   // A refused reopen shows the pending change at input, then the relay's reason; the topic stays done.
   topicRefusals=1;await openMenu('topicdetails.menu-reopen-refused','Reopen');
   await tap('topicdetails.reopen-refused',item('Reopen'),brief(()=>visibleText('Saving change…')),'pending change visible at input',()=>visibleText('Synthetic relay refusal')&&t0.state==='done'&&!visibleText('Saving change…'));
   await openMenu('topicdetails.menu-reopen','Reopen');
   await tap('topicdetails.reopen',item('Reopen'),brief(()=>visibleText('Saving change…')),'pending change visible at input',()=>t0.state==='active'&&!visibleText('Saving change…'));
   // Merge review: new topic name and the selected-messages disclosure; Cancel writes nothing.
   const m0=reports.apiCalls.filter(c=>c.path.includes('/organization/')).length;
   await openMenu('topicdetails.menu-merge','Merge into another topic…');await tap('topicdetails.merge-open',item('Merge into another topic…'),()=>!!sheet('Merge this topic'),'merge sheet visible');
   const ms=()=>sheet('Merge this topic');
   await fill('topicdetails.merge-name',ms().querySelector('label input'),'Fixture merged',()=>ms().querySelector('label input').value==='Fixture merged'&&control('Review move',ms())?.disabled===false,'typed name enables Review move');
   const det=ms().querySelector('details');await tap('topicdetails.merge-selected',det.querySelector('summary'),()=>det.open&&det.textContent.includes('Content Fixture named 0'),'selected originals disclosed');
   await closeSheet('topicdetails.merge-cancel','Merge this topic');assert(reports.apiCalls.filter(c=>c.path.includes('/organization/')).length===m0,'cancelled merge wrote');
   const main=()=>bar()?.querySelector('button[aria-pressed]');
   await tap('topicdetails.main',main(),()=>main()?.getAttribute('aria-pressed')==='true','main chip chosen at input',()=>main()?.getAttribute('aria-pressed')==='true'&&!cur());
  }
  if(suite==='transferdetails'){
   // Continue whole topic: every reachable choice, preview page, pause, refusal and
   // retry. Pending feedback, the exact request and the confirmed result are separate.
   const T=transfer,sheetTitle='Continue whole topic',d=()=>sheet(sheetTitle),inD=name=>d()&&control(name,d());
   const textIn=s=>!!d()&&d().textContent.includes(s),status=s=>!!d()&&[...d().querySelectorAll('[role="status"]')].some(e=>shown(e)&&e.textContent===s);
   const alertIn=s=>!!d()&&[...d().querySelectorAll('[role="alert"]')].some(e=>shown(e)&&e.textContent.includes(s));
   const selects=()=>d()?[...d().querySelectorAll('select')]:[],titleField=()=>d()?.querySelector('input:not([type="checkbox"])'),confirm=()=>d()?.querySelector('input[type="checkbox"]');
   const footerClose=()=>d()&&[...d().querySelectorAll('button:not([aria-label])')].find(b=>shown(b)&&label(b)==='Close');
   const calls=path=>T.requests.filter(r=>r.path===path),preview='/api/topic/transfer/preview',apply='/api/topic/transfer/apply',cancel='/api/topic/transfer/cancel';
   const conversation=title=>root.querySelector('[data-part="conversation"][aria-label="'+title+'"]');
   const ready=title=>onScreen(conversation(title)?.querySelector('[data-part="timeline"]'));
   const opening=title=>[...root.querySelectorAll('section[aria-busy="true"]')].some(x=>x.getAttribute('aria-label')==='Opening '+title&&onScreen(x));
   const topicOpen=()=>!!conversation(T.dest.title)?.querySelector('[data-topic="'+'2'.repeat(32)+'"][aria-current="true"]');
   const banner=()=>[...root.querySelectorAll('[role="status"]')].find(e=>onScreen(e)&&e.textContent.startsWith('This topic’s snapshot continued in another chat.'));
   const pending='0 of 2 parts queued. Closing pauses the remaining parts; reopen here to resume.',paused='1 of 2 parts queued. Closing pauses the remaining parts; reopen here to resume.',queued='All quotation parts queued. Delivery follows each message’s status.';
   const reviewed=()=>textIn('12 source messages · 1 files · 2 quotation parts')&&textIn('Who can receive this snapshot (18)')&&textIn('Recipient 16 (recipient16/desk) · member');
   const closing=dd=>()=>dd.hasAttribute('data-ending-style')||!dd.isConnected;
   const noTransferWrites=()=>!calls(preview).length&&!calls(apply).length&&!calls(cancel).length;
   await chat();
   const header=()=>active('[data-part="conversation"] header');
   const open=async(key,complete,description)=>{
    await retire();
    const more=control('More',header());
    await tap('transferdetails.'+key+'-menu',more,()=>more.getAttribute('aria-expanded')==='true'&&onScreen(control('Continue topic elsewhere…')),'current chat menu offers whole-topic continuation');
    await tap('transferdetails.'+key,control('Continue topic elsewhere…'),()=>!!d()&&!control('Continue topic elsewhere…'),'whole-topic sheet replaces the menu at input',()=>!status('Reading saved snapshot…')&&complete());
   };
   const empty=()=>selects().length===1&&selects()[0].value===''&&inD('Review whole topic')?.disabled===true;
   await open('open-empty',empty);
   {const dd=d();await tap('transferdetails.dismiss',dd.querySelector('button[aria-label="Close"]'),closing(dd),'sheet starts closing from its own close control',()=>!dd.isConnected);await retire();}
   assert(noTransferWrites(),'opening and dismissing reviewed, queued or canceled nothing');
   await open('open',empty);
   await fill('transferdetails.destination-refused',selects()[0],T.other.id,()=>selects()[0]?.value===T.other.id&&(status('Reading the chat…')||alertIn('Synthetic chat unreadable here')),'exact chosen chat shows its own read state at input',
    ()=>alertIn('Synthetic chat unreadable here')&&selects().length===1&&inD('Review whole topic')?.disabled===true);
   const topicValues=()=>selects()[1]?[...selects()[1].options].map(o=>o.value).join():'';
   await fill('transferdetails.destination',selects()[0],T.dest.id,()=>selects()[0]?.value===T.dest.id&&!alertIn('Synthetic chat unreadable here'),'exact destination selected; previous read error cleared at input',
    ()=>topicValues()===',new,'+'2'.repeat(32)&&inD('Review whole topic')?.disabled===false);
   await fill('transferdetails.topic-new',selects()[1],'new',()=>selects()[1]?.value==='new'&&onScreen(titleField())&&inD('Review whole topic')?.disabled===true,'new topic asks for its name; review waits for it');
   await fill('transferdetails.topic-title',titleField(),'Fixture continued topic',()=>titleField()?.value==='Fixture continued topic'&&inD('Review whole topic')?.disabled===false,'named new topic enables review');
   await fill('transferdetails.topic-main',selects()[1],'',()=>selects()[1]?.value===''&&!titleField()&&inD('Review whole topic')?.disabled===false,'main flow drops the topic name');
   await fill('transferdetails.topic-existing',selects()[1],'2'.repeat(32),()=>selects()[1]?.value==='2'.repeat(32)&&!titleField()&&inD('Review whole topic')?.disabled===false,'exact active destination topic chosen');
   assert(noTransferWrites(),'choices are local until review');
   T.refuse.preview=true;
   await tap('transferdetails.review-refused',inD('Review whole topic'),brief(()=>inD('Reviewing…')?.disabled===true&&d().querySelector('fieldset')?.disabled===true),'review pending at input; choices locked',
    ()=>alertIn('Synthetic review refused')&&inD('Review whole topic')?.disabled===false&&selects()[1]?.value==='2'.repeat(32)&&!T.review);
   const exact=JSON.stringify({source:view.id,topic:'',destination:T.dest.id,destination_topic:'2'.repeat(32)});
   assert(calls(preview).length===1&&JSON.stringify(calls(preview)[0].body)===exact,'review names the exact source, destination chat and topic: '+JSON.stringify(calls(preview)));
   await tap('transferdetails.review',inD('Review whole topic'),brief(()=>inD('Reviewing…')?.disabled===true&&!alertIn('Synthetic review refused')),'retry pending at input; previous refusal cleared',
    ()=>reviewed()&&textIn('Quotation preview 1 of 2')&&textIn('Fixture snapshot part 1')&&status(pending)&&inD('Continue with this snapshot')?.disabled===true);
   assert(calls(preview).length===2&&JSON.stringify(calls(preview)[1].body)===exact&&!calls(apply).length,'retry repeats the identical review once and queues nothing');
   await tap('transferdetails.recipients-next',inD('Next recipients'),brief(()=>inD('Next recipients')?.disabled===true&&!!d().querySelector('ul[aria-busy="true"]')),'recipients list shows its read at input',
    ()=>textIn('Recipient 17 (recipient17/desk) · member')&&textIn('Recipient 18 (recipient18/desk) · member')&&!textIn('Recipient 1 (recipient1/desk)')&&inD('Previous recipients')?.disabled===false);
   await tap('transferdetails.recipients-previous',inD('Previous recipients'),brief(()=>inD('Previous recipients')?.disabled===true&&!!d().querySelector('ul[aria-busy="true"]')),'recipients list shows its read at input',
    ()=>textIn('Recipient 1 (recipient1/desk) · member')&&!textIn('Recipient 17 (')&&inD('Previous recipients')?.disabled===true);
   await tap('transferdetails.part-next',inD('Next part'),brief(()=>status('Reading part 2 of 2…')),'exact next part read at input',
    ()=>textIn('Quotation preview 2 of 2')&&textIn('Fixture snapshot part 2')&&inD('Next part')?.disabled===true&&inD('Previous part')?.disabled===false);
   await tap('transferdetails.part-previous',inD('Previous part'),brief(()=>status('Reading part 1 of 2…')),'exact previous part read at input',
    ()=>textIn('Quotation preview 1 of 2')&&textIn('Fixture snapshot part 1')&&inD('Previous part')?.disabled===true);
   await tap('transferdetails.confirm',confirm(),()=>confirm()?.checked===true&&inD('Continue with this snapshot')?.disabled===false,'reviewed confirmation enables continuing');
   T.refuse.apply=true;
   await tap('transferdetails.apply-refused',inD('Continue with this snapshot'),brief(()=>inD('Queuing…')?.disabled===true&&!!inD('Pause and close')),'queuing pending at input; closing would pause',
    ()=>alertIn('Synthetic queue refused')&&inD('Continue with this snapshot')?.disabled===false&&status(pending)&&!T.applied.length);
   T.hold=new Promise(r=>{T.release=r;});
   await tap('transferdetails.apply',inD('Continue with this snapshot'),()=>inD('Queuing…')?.disabled===true&&!!inD('Pause and close')&&!alertIn('Synthetic queue refused'),'queuing pending at input; previous refusal cleared',
    ()=>T.held&&inD('Queuing…')?.disabled===true&&status(pending));
   {const dd=d();await tap('transferdetails.pause',inD('Pause and close'),closing(dd),'closing at input pauses the remaining parts',()=>!dd.isConnected);await retire();}
   T.release();await until(()=>!T.held&&T.review.cursor===1,'part in flight answered');await pause(300);
   assert(T.applied.join()==='0'&&calls(apply).length===2&&T.review.state==='partial','pause stops before the next part: '+JSON.stringify(calls(apply).map(c=>c.body)));
   await open('resume-open',()=>status(paused)&&inD('Resume this snapshot')?.disabled===true&&textIn('Quotation preview 2 of 2'),'saved partial snapshot reopens');
   T.refuse.cancel=true;
   await tap('transferdetails.cancel-refused',inD('Cancel remaining'),brief(()=>inD('Canceling…')?.disabled===true),'cancel pending at input',
    ()=>alertIn('Synthetic cancel refused')&&inD('Cancel remaining')?.disabled===false&&!textIn('Canceled.')&&status(paused)&&T.review.state==='partial');
   await tap('transferdetails.resume-confirm',confirm(),()=>confirm()?.checked===true&&inD('Resume this snapshot')?.disabled===false,'reviewed confirmation enables resuming');
   await tap('transferdetails.resume',inD('Resume this snapshot'),brief(()=>inD('Queuing…')?.disabled===true&&!alertIn('Synthetic cancel refused')),'remaining part queuing at input; previous refusal cleared',
    ()=>status(queued)&&!!inD('Open destination')&&!inD('Cancel remaining')&&!confirm());
   assert(T.applied.join()==='0,1'&&calls(cancel).length===1&&T.review.state==='queued'&&T.messages.length===1&&T.messages.every(m=>m.state==='queued'&&m.delivery==='queued'),'each part queued once; queued is not reported as delivered');
   {const dd=d();await tap('transferdetails.open-destination',inD('Open destination'),()=>closing(dd)()&&(opening(T.dest.title)||ready(T.dest.title)||!!conversation(T.dest.title)),'sheet closes and the exact destination opens at input',
    ()=>!dd.isConnected&&ready(T.dest.title)&&topicOpen()&&!!conversation(T.dest.title)?.textContent.includes('Fixture continued quotation'));await retire();}
   if(!initialChat()&&control('Back to chats'))await tap('transferdetails.back',control('Back to chats'),()=>!!initialChat(),'chat list visible');
   await tap('transferdetails.source-reopen',initialChat(),()=>opening(peer.label)||ready(peer.label),'exact source conversation opening at input',()=>ready(peer.label)&&!!banner()&&!!control('Open destination',banner()));
   await open('done-open',()=>status(queued)&&!!inD('Choose a fresh snapshot')&&!!inD('Open destination'),'queued snapshot reopens as done');
   await tap('transferdetails.fresh',inD('Choose a fresh snapshot'),()=>selects()[0]?.value===T.dest.id&&!textIn('Quotation preview')&&!!inD('Review whole topic'),'fresh choice replaces the finished review locally');
   assert(calls(preview).length===2,'fresh choice reviews nothing by itself');
   await until(()=>selects().length===2&&inD('Review whole topic')?.disabled===false,'destination chat read for the fresh choice');
   await tap('transferdetails.review-fresh',inD('Review whole topic'),brief(()=>inD('Reviewing…')?.disabled===true),'fresh review pending at input',()=>reviewed()&&textIn('Quotation preview 1 of 2')&&status(pending)&&T.review.id==='6'.repeat(32));
   assert(calls(preview).length===3&&JSON.stringify(calls(preview)[2].body)===JSON.stringify({source:view.id,topic:'',destination:T.dest.id}),'fresh review names the exact destination main flow');
   await tap('transferdetails.cancel',inD('Cancel remaining'),brief(()=>inD('Canceling…')?.disabled===true),'cancel pending at input',
    ()=>status('Canceled. 0 already queued parts keep their delivery status.')&&!inD('Cancel remaining')&&!inD('Continue with this snapshot')&&!confirm());
   assert(calls(cancel).length===2&&calls(cancel)[1].body.id==='6'.repeat(32)&&T.applied.join()==='0,1','cancel names only the fresh snapshot and queues nothing');
   {const dd=d();await tap('transferdetails.close',footerClose(),closing(dd),'sheet starts closing from its footer Close',()=>!dd.isConnected);await retire();}
   await tap('transferdetails.banner-destination',control('Open destination',banner()),()=>opening(T.dest.title)||ready(T.dest.title)||!!conversation(T.dest.title),'private location opens the exact destination at input',()=>ready(T.dest.title)&&topicOpen()&&!!conversation(T.dest.title)?.textContent.includes('Fixture continued quotation'));
   assert(calls(apply).length===3&&calls(preview).length===3&&calls(cancel).length===2,'no extra transfer writes');
   assert(calls('/api/topic/transfer/location').length&&calls('/api/topic/transfer/location').every(c=>Object.keys(c.body).length===2&&(c.body.source===view.id&&c.body.topic===''||c.body.source===T.dest.id&&['','2'.repeat(32)].includes(c.body.topic)))&&calls('/api/topic/transfer/location').some(c=>c.body.source===view.id),'location lookups name only one chat topic each: '+JSON.stringify(calls('/api/topic/transfer/location').map(c=>c.body)));
  }
  if(suite==='storage'){
   await settings('Storage');await until(()=>control('Free up space…'),'storage loaded');
   // A section opened while the tab before it is still leaving starts at its
   // title, also when a slow frame holds back the list's last scroll event.
   if(innerWidth<1024){const hold=e=>e.stopImmediatePropagation();let met=false;for(let tries=0;tries<20&&!met;tries++){
    button('Chats').click();await until(()=>!control(/^Your devices/),'settings left');await retire();await pause(300);
    button('Settings').click();const open=()=>control(/^Your devices/)||active('[data-settings-back]');await until(open,'settings again');
    if(active('[data-settings-back]')){active('[data-settings-back]').click();await until(()=>control(/^Your devices/),'settings list again');}
    let box=control(/^Your devices/);while(box&&!(box.scrollHeight>box.clientHeight&&/auto|scroll/.test(getComputedStyle(box).overflowY)))box=box.parentElement;
    assert(box,'settings list scrolls');box.scrollTop=box.scrollHeight;await frame();await frame();assert(box.scrollTop>0,'settings list scrolled');
    const leaving=()=>!!root.querySelector('[data-swap="tab"] > [data-swap-side="leaving"]');shadow.addEventListener('scroll',hold,true);
    try{control(/^Storage/).click();met=leaving();await until(()=>visibleText('Storage'),'section opens at its title');await until(()=>!leaving(),'tab before it is gone');await pause(60);
     assert(visibleText('Storage')&&box.scrollTop===0,'an opened section went to the place of the list before it: '+box.scrollTop);}finally{shadow.removeEventListener('scroll',hold,true);}
   }assert(met,'no section was opened while the tab before it was leaving');await until(()=>control('Free up space…'),'storage loaded again');}
   await until(()=>control('Move existing attachments…'),'typed relay attachment controls loaded');
   await tap('storage.drive-move-review',control('Move existing attachments…'),()=>!!sheet('Move existing relay attachments?'),'encrypted relay move requires concrete review');
   await closeSheet('storage.drive-move-cancel','Move existing relay attachments?');
   await tap('storage.drive-move-review-again',control('Move existing attachments…'),()=>!!sheet('Move existing relay attachments?'),'same relay move reviewed again');
   await tap('storage.drive-move-error',control('Move attachments'),brief(()=>!sheet('Move existing relay attachments?')&&control('Starting move…')?.disabled===true&&!visibleText('Synthetic Drive move unavailable')),'review closes; card shows Starting move… before the relay answers; no migration claimed',()=>visibleText('Synthetic Drive move unavailable; real relay/Google authorization required')&&control('Move existing attachments…')?.disabled===false&&!scope().querySelector('progress'));await retire();
   await tap('storage.drive-disconnect-review',control('Disconnect Drive…'),()=>!!sheet('Disconnect this relay’s Drive?'),'workspace-wide disconnect confirmation visible');
   await tap('storage.drive-disconnect-error',control('Disconnect Drive'),brief(()=>!sheet('Disconnect this relay’s Drive?')&&control('Disconnecting…')?.disabled===true&&!visibleText('Synthetic Drive disconnect unavailable')),'review closes; card shows Disconnecting… before the relay answers; connection still shown',()=>visibleText('Synthetic Drive disconnect unavailable; real relay/Google authorization required')&&control('Disconnect Drive…')?.disabled===false);await retire();

   const quota=[...scope().querySelectorAll('label')].find(l=>l.textContent.includes('Relay quota (GiB)'))?.querySelector('input');
   await fill('storage.invalid-quota',quota,'0',()=>quota.getAttribute('aria-invalid')==='true'&&control('Review limit…')?.disabled,'invalid quota visibly refused');
   await fill('storage.quota-edit',quota,'2',()=>control('Review limit…')?.disabled===false,'valid reviewed quota enabled');
   await tap('storage.quota-review',control('Review limit…'),()=>!!sheet('Change everyone’s relay quota?'),'shared quota confirmation visible');
   await tap('storage.quota-save',control('Save relay quota'),brief(()=>{const d=sheet('Change everyone’s relay quota?');return !!d&&control('Saving…',d)?.disabled===true&&!visibleText('Relay quota saved.');}),'review shows Saving… before the relay answers; nothing claimed saved',()=>storage.remote.usage.quota_bytes===2147483648&&!sheet('Change everyone’s relay quota?')&&[...scope().querySelectorAll('label')].find(l=>l.textContent.includes('Relay quota (GiB)'))?.querySelector('input')?.value==='2');await retire();
   await tap('storage.cache-review',control('Free up space…'),()=>!!sheet('Clear this received cache?'),'captured received cache selection visible');
   await tap('storage.cache-cancel',control('Cancel',sheet('Clear this received cache?')),()=>!sheet('Clear this received cache?'),'cache review cancelled without removal');await retire();
   await tap('storage.cache-review-again',control('Free up space…'),()=>!!sheet('Clear this received cache?'),'captured selection reviewed again');cacheHold=true;
   await tap('storage.cache-clear-start',control('Verify and clear cache'),()=>!!control('Stop after this file'),'per-file verification progress visible');
   await tap('storage.cache-stop',control('Stop after this file'),()=>!!control('Stopping after this file…'),'stop request acknowledged before next file');releaseCache();await until(()=>visibleText('1 file cleared. Stopped before the next file.'),'bounded clear stopped');
   cacheOffline=true;await tap('storage.cache-offline-review',control('Free up space…'),()=>!!sheet('Clear this received cache?'),'offline candidates reviewed without claiming remote verification');
   await tap('storage.cache-offline-retain',control('Verify and clear cache'),()=>visibleText('0 files cleared. 2 files kept because another copy could not be verified.'),'unverified files explicitly retained');
   relayStorage.can_admin=false;storage.remote.usage.can_change_quota=false;
   await tap('storage.member-relay-refresh',control('Refresh storage status'),()=>!!control('Refreshing…'),'member relay status refresh feedback',()=>!control('Refreshing…')&&!control('Move existing attachments…')&&!control('Disconnect Drive…'));
   await tap('storage.member-quota-refresh',control('Read again'),()=>onScreen(control('Reading…')),'member storage refresh feedback',()=>onScreen(control('Read again'))&&!control('Reading…')&&!control('Review limit…'));
   assert(!control('Review limit…'),'member quota controls exposed');

  }
  if(suite==='workspaces'){
   await settings('Workspaces');await until(()=>control('Save for everyone'),'workspace information loaded');
   const field=[...scope().querySelectorAll('label')].find(l=>l.textContent.includes('Name for everyone'))?.querySelector('input');
   await fill('workspaces.shared-name-edit',field,'Fixture renamed workspace');
   const namePending=()=>root.querySelector('[aria-label="Workspace name change"]'),nameField=()=>[...scope().querySelectorAll('label')].find(l=>l.textContent.includes('Name for everyone'))?.querySelector('input');
   await tap('workspaces.shared-name-save',control('Save for everyone'),()=>onScreen(namePending())&&namePending().textContent.includes('Fixture renamed workspace'),'exact workspace name pending',()=>workspaceInfo.name==='Fixture renamed workspace'&&!namePending()&&nameField()?.value===workspaceInfo.name);
   await tap('workspaces.shared-name-clear',control('Clear'),()=>onScreen(namePending())&&namePending().textContent.includes('Clearing the name'),'workspace name clearing locally',()=>workspaceInfo.name===''&&!namePending()&&nameField()?.value==='');
   const other=()=>host.workspaces.list().find(w=>w.id==='other');
   const membershipRow=name=>[...root.querySelectorAll('li')].find(li=>li.textContent.includes(name)&&li.querySelector('button'));
   await tap('workspaces.switch-selection',control('Switch'),()=>host.workspaces.active()==='other'&&membershipRow('Fixture other')?.textContent.includes('In use'),'captured membership selection visible; actual transport remount separate');
   await tap('workspaces.switch-selection-back',control('Switch'),()=>host.workspaces.active()==='latency'&&membershipRow('Fixture')?.textContent.includes('In use'),'original captured membership selected again');
   await tap('workspaces.local-name-open',control('Rename Fixture other'),()=>!!sheet('Rename Fixture other'),'local workspace-name editor visible');
   await fill('workspaces.local-name-text',sheet('Rename Fixture other').querySelector('input'),'Fixture local alias');
   await tap('workspaces.local-name-save',control('Save',sheet('Rename Fixture other')),()=>other()?.name==='Fixture local alias'&&!sheet('Rename Fixture other'),'device-local name saved through captured host contract');await retire();
   await tap('workspaces.leave-review',control('Leave Fixture local alias'),()=>!!sheet('Leave Fixture local alias?'),'specific membership departure confirmation');
   await tap('workspaces.leave-cancel',control('Stay'),()=>!sheet('Leave Fixture local alias?'),'departure cancelled and membership retained');assert(other(),'cancel disconnected membership');await retire();
   await tap('workspaces.join-open',control('Join a workspace'),()=>!!sheet('Join a workspace'),'workspace invitation form visible');
   const joining=sheet('Join a workspace');await fill('workspaces.join-invite',joining.querySelector('textarea'),'fixture-invitation');await fill('workspaces.join-device-name',joining.querySelector('input[placeholder="laptop"]'),'fixture-laptop');
   await tap('workspaces.join-error',control('Join',joining),()=>control('Join',joining)?.disabled||visibleText('Synthetic join refused'),'accurate joining progress',()=>visibleText('Synthetic join refused; real server invitation verification required'));await closeSheet('workspaces.join-cancel','Join a workspace');
   await tap('workspaces.reconnect-error',control('Reconnect Fixture closed'),()=>control('Reconnect Fixture closed')?.disabled||visibleText('Synthetic reconnect unavailable'),'accurate reconnect progress',()=>visibleText('Synthetic reconnect unavailable; saved identity retained'));
   if(innerWidth<1024)await tap('workspaces.back',active('[data-settings-back]'),()=>!!control(/^About/),'settings list visible');
   await settings('About');const details=control('Technical details');await tap('about.technical-details',details,()=>details.getAttribute('aria-expanded')==='true','technical details expanded');
   await settings('Notifications');const toggle=()=>active('[role="switch"][aria-label="Notifications"]');
   // The switch shows the new setting optimistically. A reply can
   // arrive before the next overview makes the controls usable again.
   const notificationReady=()=>toggle()?.getAttribute('aria-disabled')!=='true'&&active('#notification-preview')?.disabled===false;
   await tap('notifications.disable',toggle(),()=>toggle()?.getAttribute('aria-disabled')==='true'||toggle()?.getAttribute('aria-checked')==='false','notification preference saving or off feedback',()=>overview.notify.enabled===false&&toggle()?.getAttribute('aria-checked')==='false'&&notificationReady());
   notificationFailure=true;await tap('notifications.enable-error',toggle(),brief(()=>toggle()?.getAttribute('aria-disabled')==='true'),'accurate pending before preference failure',()=>visibleText('Synthetic notification preference unavailable')&&toggle()?.getAttribute('aria-checked')==='false'&&notificationReady());notificationFailure=false;
   await tap('notifications.enable-retry',toggle(),()=>toggle()?.getAttribute('aria-disabled')==='true'||toggle()?.getAttribute('aria-checked')==='true','notification preference saving or on feedback',()=>overview.notify.enabled===true&&toggle()?.getAttribute('aria-checked')==='true'&&notificationReady());
   const preview=active('#notification-preview');
   for(const value of ['hidden','sender','full',''])await fill('notifications.preview-'+(value||'default'),preview,value,
    ()=>preview.value===value,'exact preview choice visible without requesting native permission',
    ()=>preview.value===value&&overview.notify.preview===value&&!preview.disabled);

  }
 }
 assert(reports.presentationFailures.length===0,'Presentation failures: '+reports.presentationFailures.map(x=>x.id+': '+x.error).join('; '));
 if(extended)assert(reports.actions.length>0,'extended workload has no measured actions');
 reports.hostPlatform=host.platform;reports.coverageClaim='Only named actions and seen-control census; unvisited source/role/state cells remain open';
 reports.people=peers.length;reports.retainedMessages=extended?view.messages.length:historyCount;reports.counts=counts;
 const percentile=(values,p)=>{const sorted=[...values].sort((a,b)=>a-b);return sorted.length?sorted[Math.min(sorted.length-1,Math.ceil(sorted.length*p)-1)]:null;};
 reports.families={};for(const family of new Set(reports.actions.map(a=>a.id.split('.')[0]))){const actions=reports.actions.filter(a=>a.id.split('.')[0]===family&&(a.ok||a.stateVerified));const values=actions.map(a=>a.feedbackMs);reports.families[family]={samples:values.length,p50:percentile(values,.5),p95:percentile(values,.95),max:values.length?Math.max(...values):null};}
 reports.routineOver200ms=reports.actions.filter(a=>(a.ok||a.stateVerified)&&a.feedbackMs>200&&!a.id.startsWith('presence.')&&!a.id.startsWith('sync.')).map(({id,feedbackMs,visibleMs,paintMs,frameMaxMs})=>({id,feedbackMs,visibleMs,paintMs,frameMaxMs}));
 reports.smooth=reports.routineOver200ms.length===0;reports.timingMeaning='family percentiles pool different named controls in one pass; not repeated per-control statistical confidence. Under 1000ms is the owner’s local-feedback acceptance ceiling; routine feedback above200ms is retained as an additional diagnostic. Background completion is measured separately.';
 // Held writes are no exemption: local feedback stays under the owner's bound.
 assert(reports.feedbackFailures.length===0,reports.feedbackFailures.join('; '));
 // With every write held, each control that writes still changes on screen in time.
 if(writeDelay)assert(!(reports.writeRows||[]).some(r=>!(r.firstStructuralMs<1000)),'Silent while the server is slow: '+(reports.writeRows||[]).filter(r=>!(r.firstStructuralMs<1000)).map(r=>r.id).join(', '));
 assert(reports.pageErrors.length===0,'Runtime errors: '+reports.pageErrors.join('; '));return {ok:true,...reports};
 }catch(e){
  // Only what is on screen: a chat with 4,000 messages drawn has so many buttons
  // that the report grew past Android's bound and the reason itself was lost.
  const onView=el=>{const r=el.getBoundingClientRect();return el.getClientRects().length>0&&r.bottom>0&&r.right>0&&r.top<innerHeight&&r.left<innerWidth;};
  reports.failureSnapshot={html:document.querySelector('#fixture')?.shadowRoot?.innerHTML.slice(-32000),topicBars:[...(document.querySelector('#fixture')?.shadowRoot?.querySelectorAll('[data-part="topic-bar"]')||[])].map(nav=>({rect:nav.getBoundingClientRect().toJSON(),clientWidth:nav.clientWidth,scrollWidth:nav.scrollWidth,padding:getComputedStyle(nav).padding,columnGap:getComputedStyle(nav).columnGap,controls:[...nav.querySelectorAll('button')].map(button=>({label:button.getAttribute('aria-label')||button.textContent,topic:button.dataset.topic,current:button.getAttribute('aria-current'),pressed:button.getAttribute('aria-pressed'),width:button.offsetWidth,rect:button.getBoundingClientRect().toJSON(),font:getComputedStyle(button).font}))})),controls:[...(document.querySelector('#fixture')?.shadowRoot?.querySelectorAll('button,[role=alert]')||[])].filter(el=>onView(el)).slice(0,150).map(el=>({label:(el.getAttribute('aria-label')||el.textContent).slice(0,200),ariaHidden:el.getAttribute('aria-hidden'),inert:!!el.closest('[inert]'),rect:el.getBoundingClientRect().toJSON()}))};return {ok:false,error:String(e.message||e)+'\n'+String(e.stack||''),...reports};}
}

window.latencyReport=null;
// A native page that never answers leaves nothing else to read: say every few
// seconds where it is, and whether the system still draws it.
const runName=encodeURIComponent(new URL(location.href).searchParams.get('run')||'');
let drawnAt=0;
const tell=()=>{if(!window.__agentnetLatencyInput)fetch('/latency-progress?run='+runName,{method:'POST',body:JSON.stringify({atMs:Math.round(performance.now()),lastFrameMs:Math.round(drawnAt),visible:document.visibilityState,focused:document.hasFocus(),action:window.latencyProgress?.active,done:window.latencyProgress?.reports?.actions?.length})}).catch(()=>{});requestAnimationFrame(now=>drawnAt=now);};
tell();const telling=setInterval(tell,4000);
const selectedSuite=window.__agentnetLatencySuite||new URL(location.href).searchParams.get('suite')||'history';
const vectors=selectedSuite==='topics'?['','direct','personal','bulk']:selectedSuite==='compose'?['','schedule']:selectedSuite==='outbox'?['','reminder']:[''];
const completed=[];
for(const vector of vectors){
 if(globalThis.__anNamedStop)break;
 if(completed.length){window.__agentnetLatencyDispose?.();delete window.__agentnetLatencyDispose;}
 const old=document.querySelector('#fixture');old.replaceWith(old.cloneNode(false));
 const report=await runVector(vector);for(const action of report.actions)action.vector=vector||'baseline';completed.push(report);
}
const actions=completed.flatMap(r=>r.actions),percentile=(values,p)=>{const a=[...values].sort((x,y)=>x-y);return a.length?a[Math.min(a.length-1,Math.ceil(a.length*p)-1)]:null;},families={};
for(const name of new Set(actions.map(a=>a.id.split('.')[0]))){const a=actions.filter(a=>a.id.split('.')[0]===name&&a.stateVerified),values=a.map(a=>a.feedbackMs);families[name]={samples:a.length,p50:percentile(values,.5),p95:percentile(values,.95),max:values.length?Math.max(...values):null};}
window.latencyReport={...completed[0],ok:completed.every(r=>r.ok),error:completed.filter(r=>!r.ok).map(r=>(r.portableVector||'baseline')+': '+r.error).join('\n')||undefined,actions,families,apiCalls:completed.flatMap(r=>r.apiCalls),seenControls:[...new Set(completed.flatMap(r=>r.seenControls))],pageErrors:completed.flatMap(r=>r.pageErrors),feedbackFailures:completed.flatMap(r=>r.feedbackFailures),routineOver200ms:completed.flatMap(r=>r.routineOver200ms||[]),smooth:completed.every(r=>r.smooth),variants:completed.map(({actions,apiCalls,...r})=>r),suiteVectors:vectors.map(v=>v||'baseline'),wholeWorkloadMs:performance.now()-fixtureStarted};
clearInterval(telling);
if(!window.__agentnetLatencyInput)for(let tries=0;tries<5;tries++){try{if((await fetch('/latency-report?run='+runName,{method:'POST',body:JSON.stringify(window.latencyReport)})).ok)break;}catch{}await new Promise(done=>setTimeout(done,300));}
