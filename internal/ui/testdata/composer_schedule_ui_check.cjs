const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const esbuild=require('../web/node_modules/esbuild');
const source=n=>fs.readFileSync(require('node:path').join(__dirname,'../web/src/',n),'utf8');
const jsx=(tag,props,...children)=>typeof tag==='function'?tag({...props,children}):({tag,props:{...props,children:children.flat(Infinity).filter(x=>x!==false&&x!=null)}});
const nodes=t=>t&&typeof t==='object'?[t,...(t.props?.children||[]).flatMap(nodes)]:[];
const words=t=>t&&typeof t==='object'?(t.props?.children||[]).map(words).join(''):String(t??'');
function load(file,globals){const context={module:{exports:{}},jsx,Fragment:'Fragment',Date,Intl,Object,Error,console,...globals};context.exports=context.module.exports;const code=esbuild.transformSync(source(file).replace(/^import[\s\S]*?from[^;]+;/gm,''),{loader:file.endsWith('tsx')?'tsx':'ts',jsxFactory:'jsx',jsxFragment:'Fragment',format:'cjs'}).code;vm.runInNewContext(code,context);return context.module.exports;}
function hooks(){let cells=[],cursor=0,pending=[],renderFn,out,queued=false,alive=true;const render=()=>{cursor=0;pending=[];out=renderFn();for(const f of pending)f();return out;};const schedule=()=>{if(!queued){queued=true;queueMicrotask(()=>{queued=false;if(alive)render();});}};const react={useState:init=>{const i=cursor++;if(!cells[i])cells[i]={value:typeof init==='function'?init():init};return[cells[i].value,v=>{cells[i].value=typeof v==='function'?v(cells[i].value):v;schedule();}];},useRef:init=>{const i=cursor++;return cells[i]??(cells[i]={current:init});},useEffect:(fn,deps)=>{const i=cursor++,old=cells[i];if(!old||deps.some((d,j)=>d!==old.deps[j]))pending.push(()=>{old?.cleanup?.();cells[i]={deps,cleanup:fn()};});}};return {react,start:fn=>{renderFn=fn;return render();},render,get:()=>out,stop:()=>{alive=false;for(const c of cells)c?.cleanup?.();}};}
const drain=async()=>{for(let i=0;i<8;i++)await new Promise(r=>setImmediate(r));};
(async()=>{
 const {maskSpoilers}=await import('../static/spoilers.mjs');
 const quoteCodec=await import('../web/src/reply-quote.mjs');
 const pack=await import('../web/src/features/media-pack.mjs'),mediaText=await import('../web/src/features/media-text.mjs');
 const model=load('features/Composer.schedule-model.ts',{}),h=hooks();let revision=1,pane='create',sequence=0,saved=[],calls=[],stages=0,lose=true,conflict=false,rows=[],audience={persons:['person'],pids:[]},captures=0;
 const file=new File(['actual'],'draft.txt');let draft={text:'Captured exact encoded body',files:[{key:'f1',file,name:file.name,size:file.size,type:''}]};
 const api={stage:async f=>{assert(f instanceof File);stages++;return 'handle-'+stages;},discard:async()=>{},scheduleAudience:async()=>{calls.push(['audience']);return structuredClone(audience);},
  createSchedule:async d=>{calls.push(['create',structuredClone(d)]);if(!rows.some(r=>r.id===d.id))rows.push({...d,rev:1,state:'pending',files:[{name:file.name,size:file.size,sha256:'verified'}]});if(lose){lose=false;throw Error('lost response');}return structuredClone(rows.find(r=>r.id===d.id));},
  schedule:async id=>{calls.push(['lookup',id]);const row=rows.find(r=>r.id===id);if(!row)throw Object.assign(Error('Not found'),{status:404});return {...row,files:[{name:file.name,size:file.size,sha256:'not-proof'}]};},schedules:async(c,all)=>{calls.push(['list',c,all]);return structuredClone(rows.filter(r=>all||r.sync==='cancelling'||!['sent','cancelled'].includes(r.state)));},
  editSchedule:async d=>{calls.push(['edit',structuredClone(d)]);const row=rows.find(r=>r.id===d.id);assert.equal(d.rev,row.rev);Object.assign(row,d,{rev:row.rev+1});return row;},
  cancelSchedule:async(id,rev)=>{calls.push(['cancel',{id,rev}]);const row=rows.find(r=>r.id===id);assert.equal(row.rev,rev);if(conflict){conflict=false;row.rev++;throw Object.assign(Error('Revision changed'),{code:'scheduled_stale'});}row.rev++;row.state='cancelled';return row;},
  sendScheduleNow:async(id,rev)=>{calls.push(['now',{id,rev}]);const row=rows.find(r=>r.id===id);assert.equal(row.rev,rev);row.rev++;row.state='sent';return row;}};
 const storage=new Map(),localStorage={getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)};
 const host={platform:'daemon',workspace:{id:'ui',handle:'h'}},holder=load('schedule-saves.ts',{brand:{storage:'test'},localStorage,savedStorage:()=>localStorage/* schedule-saves.ts saves through savedStorage (B5) */});
 let slots={},ledger;const changed=()=>{for(const slot of ledger.takeConfirmed()){saved.push(slot.attempt);draft=model.clearScheduledDraft(draft,slot.attempt);}slots=ledger.snapshot();h.render();};
 ledger=holder.scheduleSaves(host,changed);
 const notices=[];const store={api,host,get:()=>({overview:{me:{address:'owner/device',fingerprint:'fixture-key'}}}),toast:(text,tone)=>notices.push({text,tone}),isActive:()=>true,beginScheduleSave:(c,a)=>ledger.begin(c,a),settleScheduleSave:(c,id,status,note)=>ledger.settle(c,id,status,note),forgetScheduleSave:(c,id)=>ledger.forget(c,id)};let props={pane,onPane:p=>{pane=p;props.pane=p;h.render();},conv:'a'.repeat(64),dm:{members:[],agents:[],guests:[],topics:[]},capture:()=>{captures++;return {draft:{...draft,files:[...draft.files]},body:draft.text};},reason:'',onSaved:a=>saved.push(a)};
 const retained=load('retained-text.ts',{...h.react,useApp:()=>store});
 const icons=Object.fromEntries(['ChevronDown','Clock','Paperclip','Pencil','Search','X'].map(n=>['Icon'+n,'icon'])),parts=load('features/Outbox.parts.tsx',{...icons,personName:p=>p?.label||'Someone'});
 const component=load('features/Composer.schedule.tsx',{scheduleSaveIDs:holder.scheduleSaveIDs,useAgentNames:()=>({}),agentName:(id,_n,p)=>p.label+'’s '+id,plain:s=>s,participants:dm=>(dm?.agents||[]).filter(a=>a.name).map(a=>({pid:a.pid,name:a.name})),...icons,...parts,...h.react,...model,...retained,...quoteCodec,...mediaText,MediaDraft:'MediaDraft',maskSpoilers,dueText:d=>new Date(d).toISOString(),useApp:()=>store,useStore:(_s,select)=>select({scheduleSaves:slots,contentRevision:revision,overview:{person:{person:'person',label:'Verified Casey',state:'self'},people:[]}}),Button:'Button',Sheet:'Sheet',sendID:()=>String(++sequence).padStart(32,'0')});
 const find=(tag,label)=>{const n=nodes(h.get()).find(n=>n.tag===tag&&(n.props['aria-label']===label||words(n).trim()===label));assert(n,tag+' '+label+' not found');return n;};
 const click=async label=>{const b=find('Button',label);assert(!b.props.disabled,label+' disabled');b.props.onClick();await drain();};
 h.start(()=>component.ScheduleDialogs(props));await drain();assert.equal(calls.filter(c=>c[0]==='audience').length,1);assert.equal(calls.filter(c=>c[0]==='create').length,0);
 assert.equal(captures,1);await click('Schedule message');assert.equal(captures,1,'current create navigation does not recapture draft');
 assert.equal(h.get().props.description,'The server sends it on time, even if your devices are off. Be online when you save.');
 assert(words(h.get()).includes('Verified Casey'),'creation shows exact audience without a disclosure');
 await click('Save schedule');assert.equal(saved.length,0);assert.equal(rows.length,1);assert.equal(stages,1);assert(words(h.get()).includes('Unconfirmed save'));
 draft={...draft,text:'New typing stays',files:[...draft.files,{key:'new',file:new File(['new'],'new.txt')}]};
 await click('Check saved state');assert.equal(saved.length,0,'GET descriptors never clear draft');assert(words(h.get()).includes('confirm with same-ID save'));
 await click('Retry same save');assert.equal(stages,2);assert.equal(rows.length,1);assert.equal(saved.length,1);assert.equal(saved[0].draft.text,'Captured exact encoded body');assert.equal(draft.text,'New typing stays');assert.equal(draft.files.length,1);
 assert.equal(pane,null,'confirmed save closes scheduling form and keeps the chat visible');assert.match(notices.at(-1).text,/Scheduled for .*Outbox → Scheduled/);assert.equal(notices.at(-1).tone,'ok');
 props.pane='list';pane='list';h.render();await drain(); // Only explicit management opens the list.
 const creates=calls.filter(c=>c[0]==='create');assert.equal(creates[0][1].id,creates[1][1].id);assert.notEqual(creates[0][1].files[0],creates[1][1].files[0]);
 // The confirmed-save transition may release its slot before the create pane closes.
 // List/history interactions must not capture another draft after that transition.
 const capturesAfterSave=captures;
 rows.push({...rows[0],id:'old-sent',state:'sent',body:'Older queued message'},{...rows[0],id:'old-cancelled',state:'cancelled',body:'Older cancelled message'});revision++;h.render();await drain();
 const articles=()=>nodes(h.get()).filter(n=>n.tag==='article');
 assert.equal(articles().length,1,'only pending work is initially rendered');assert.equal(find('Button','Show history').props['aria-expanded'],false);assert.equal(words(find('Button','Show history')).replace('icon',''),'History','no count is invented before history loads');assert.equal(calls.filter(c=>c[0]==='list').at(-1)[2],false);
 assert(!words(h.get()).includes('Older queued message'));assert(!words(h.get()).includes('Older cancelled message'));
 assert.equal(nodes(h.get()).filter(n=>n.tag==='time').length,1);assert.equal((words(h.get()).match(/Local timezone:/g)||[]).length,1);
 assert(!nodes(articles()[0]).some(n=>n.tag==='details'),'compact rows do not mount recipient details');
 await click('Edit schedule');const recipients=nodes(articles()[0]).find(n=>n.tag==='details');assert(recipients&&!recipients.props.open,'recipient details start collapsed');assert.equal(words(recipients.props.children[0]),'Recipients');assert(words(recipients).includes('Verified Casey'));assert(!words(recipients).includes('Saved timezone:'),'same saved timezone is not repeated');await click('Close details');
 { // Where a waiting message is; an unconfirmed cancel stays listed, and one that came too late is said.
  const before=rows.length,place=[['server','','even if your devices are off'],['device','Only on this device','must be on and online'],['saving','Not saved to the server yet','An earlier version can still be sent'],['cancelling','Cancelling…','can still be sent']];
  rows.push(...place.map(([sync],i)=>({...rows[0],id:'at-'+sync,sync,state:sync==='cancelling'?'cancelled':'pending',body:'at '+sync,due:new Date(Date.UTC(2036,0,1+i)).toISOString()})));revision++;h.render();await drain();
  const at=sync=>{const a=articles().find(n=>words(n).includes('at '+sync));assert(a,sync+' is listed');return a;};
  for(const [sync,label,detail]of place){
   assert(words(at(sync)).includes(label));const open=()=>nodes(at(sync)).find(n=>n.tag==='Button'&&/schedule$|details$/.test(n.props['aria-label']||''));open().props.onClick();await drain();
   assert(words(at(sync)).includes(detail),detail);assert.equal(words(at(sync)).includes('Send now'),sync!=='cancelling');open().props.onClick();await drain();
  }
  const late=rows.find(r=>r.id==='at-cancelling');Object.assign(late,{state:'sent',sync:undefined,detail:'It was sent before the last change reached the server.'});rows.find(r=>r.id==='at-server').due=new Date(Date.now()-1000).toISOString();revision++;h.render();await drain();
  assert(nodes(h.get()).some(n=>n.props.role==='status'&&words(n).includes(late.detail)),'a late cancel is said');assert(words(at('server')).includes('Sending…'));
  // The cancel was already too late when the list was first read after it: said all the same.
  const quick=rows.find(r=>r.id==='at-server'),cancel=api.cancelSchedule;quick.due=new Date(Date.UTC(2036,0,1)).toISOString();revision++;h.render();await drain();
  api.cancelSchedule=async()=>{Object.assign(quick,{state:'sent',sync:undefined,detail:'It went out before the cancel reached the server.'});return{...quick,state:'cancelled',sync:'cancelling',detail:''};};
  nodes(at('server')).find(n=>n.tag==='Button'&&/schedule$|details$/.test(n.props['aria-label']||'')).props.onClick();await drain();nodes(at('server')).find(n=>n.tag==='Button'&&words(n)==='Cancel schedule').props.onClick();await drain();
  assert(nodes(h.get()).some(n=>n.props.role==='status'&&words(n).includes(quick.detail)),'a cancel too late before the first refresh is said');api.cancelSchedule=cancel;
  // The lookup that explains it failed once: the next list asks again, and an answered one is not asked twice.
  const lost={...rows[0],id:'at-lost',sync:'cancelling',state:'cancelled',body:'at lost',due:new Date(Date.UTC(2036,0,9)).toISOString()};rows.push(lost);revision++;h.render();await drain();assert(at('lost'));
  const lookup=api.schedule;let asked=0;api.schedule=async id=>{if(id!=='at-lost')return lookup(id);if(!asked++)throw Error('offline');return lookup(id);};
  Object.assign(lost,{state:'sent',sync:undefined,detail:'It was sent while the lookup was offline.'});revision++;h.render();await drain();
  const said=()=>nodes(h.get()).some(n=>n.props.role==='status'&&words(n).includes(lost.detail));
  assert.equal(asked,1);assert(!said());revision++;h.render();await drain();assert(said(),'a failed lookup does not lose the late cancel');
  revision++;h.render();await drain();assert.equal(asked,2,'an answered lookup is not repeated');api.schedule=lookup;
  rows.splice(before);revision++;h.render();await drain();assert.equal(articles().length,1);
 }
 props.reason='Sending is paused in this chat.';h.render();await drain();assert(find('Button','Schedule message').props.disabled);assert(!find('Button','Scheduled messages').props.disabled);props.reason='';h.render();await drain();
 await click('Edit schedule');
 const removeFiles=()=>nodes(articles()[0]).find(n=>n.tag==='input'&&n.props.type==='checkbox');
 find('textarea','Scheduled message text').props.onChange({target:{value:'   '}});await drain();
 removeFiles().props.onChange({target:{checked:true}});await drain();
 await click('Save schedule changes');
 assert(words(h.get()).includes('Include a message or keep an attachment.'),'empty message explains what to correct');
 assert(!calls.some(c=>c[0]==='edit'),'empty schedule made no write');
 removeFiles().props.onChange({target:{checked:false}});await drain();
 assert(!words(h.get()).includes('Include a message or keep an attachment.'),'keeping the file clears the error');
 find('textarea','Scheduled message text').props.onChange({target:{value:'Edited same audience'}});await drain();
 find('input','Reschedule date').props.onChange({target:{value:'2030-10-20'}});await drain();find('input','Reschedule time').props.onChange({target:{value:'14:45'}});await drain();
 const beforeToggle=calls.length;await click('Show history');assert.equal(find('Button','Hide history').props['aria-expanded'],true);assert.equal(nodes(find('section','Scheduled message history')).filter(n=>n.tag==='article').length,2);assert.equal(find('textarea','Scheduled message text').props.value,'Edited same audience');
 await click('Hide history');assert(calls.slice(beforeToggle).every(c=>c[0]==='list'),'history visibility performs read-only API actions');assert.deepEqual(calls.slice(beforeToggle).map(c=>c[2]),[true,false],'history is loaded only on explicit open');assert.equal(find('input','Reschedule time').props.value,'14:45');assert.equal(captures,capturesAfterSave,'list and history changes never recapture draft');
 revision++;h.render();await drain();assert.equal(find('input','Reschedule date').props.value,'2030-10-20');assert.equal(find('input','Reschedule time').props.value,'14:45');
 await click('Save schedule changes');let change=calls.find(c=>c[0]==='edit')[1];assert.equal(change.due,new Date('2030-10-20T14:45').toISOString());assert.equal(change.rev,1);assert(!('audience'in change));assert(!('files'in change));
 // Reading an audience is not a save. A late answer cannot bind to a reopened editor.
 const readAudience=api.scheduleAudience;
 for(const close of ['Close details','sheet']){
  let release;api.scheduleAudience=()=>new Promise((resolve,reject)=>{release=()=>close==='sheet'?reject(Error('late')):resolve({persons:['stale'],pids:[]});});
  await click('Edit schedule');await click('Review audience');
  assert(find('Button','Checking audience…').props.disabled);
  assert(find('Button','Save schedule changes').props.disabled);
  assert(!find('Button','Close details').props.disabled);
  if(close==='sheet'){
   h.get().props.onOpenChange(false);await drain();assert.equal(pane,null);
   props.pane=pane='list';h.render();await drain();
  }else await click(close);
  await click('Edit schedule');release();await drain();
  assert(!words(h.get()).includes('Confirm reviewed audience'));
  assert(!words(h.get()).includes('could not be verified'));
  assert(!find('Button','Review audience').props.disabled);
  await click('Keep saved schedule');
 }
 api.scheduleAudience=readAudience;
 await click('Edit schedule');rows[0].state='dispatching';revision++;h.render();await drain();
 assert(!nodes(h.get()).some(n=>n.tag==='textarea'),'dispatched rows are read-only after a push');
 assert(!words(h.get()).includes('Save schedule changes'));
 await click('Close details');rows[0].state='pending';revision++;h.render();await drain();
 await click('Edit schedule');audience={persons:['person','new-person'],pids:[]};await click('Review audience');assert(words(h.get()).includes('Confirm reviewed audience'));assert(!words(h.get()).includes('New audience explicitly confirmed'));
 await click('Confirm reviewed audience');assert(words(h.get()).includes('New audience explicitly confirmed'));await click('Save schedule changes');change=calls.filter(c=>c[0]==='edit').at(-1)[1];assert.deepEqual(Array.from(change.audience.persons),['person','new-person']);
 await click('Edit schedule');await click('Send now');assert.equal(calls.filter(c=>c[0]==='now').at(-1)[1].rev,3);assert.equal(articles().length,0);assert(words(h.get()).includes('No scheduled messages in this chat.'));assert(!words(h.get()).includes('Queued to send'));
 await click('Show history');assert(words(h.get()).includes('Queued to send'));assert(!words(h.get()).includes('Delivered'));assert.equal(nodes(find('section','Scheduled message history')).filter(n=>n.tag==='article').length,3);
 revision++;h.render();await drain();assert.equal(find('Button','Hide history').props['aria-expanded'],true,'history visibility survives background refresh');await click('Hide history');
 rows.push({...rows[0],id:'cancel',rev:7,state:'pending'});revision++;h.render();await drain();conflict=true;await click('Edit schedule');await click('Cancel schedule');assert(words(h.get()).includes('revision changed'));assert.equal(rows.find(r=>r.id==='cancel').state,'pending');await click('Edit schedule');await click('Cancel schedule');assert.deepEqual(calls.filter(c=>c[0]==='cancel').at(-1)[1],{id:'cancel',rev:8});
 assert.equal(rows.length,4,'cancellation retains every saved record');assert.equal(articles().length,0);
 const differentTimezone=Intl.DateTimeFormat().resolvedOptions().timeZone==='Pacific/Honolulu'?'UTC':'Pacific/Honolulu';
 rows.push(...['dispatching','needs_review','future_state'].map((state,i)=>({...rows[0],id:'state'+i,state,detail:state==='needs_review'?'The chat audience changed. Review the schedule.':'PRIVATE REMOTE SECRET',rev:1,timezone:differentTimezone})));revision++;h.render();await drain();assert(!words(h.get()).includes('PRIVATE REMOTE SECRET'));assert(words(h.get()).includes('The chat audience changed. Review the schedule.'),'a stopped schedule says why in the list (MEL-908)');assert(words(h.get()).includes('Needs review'));assert(words(h.get()).includes('Preparing to send'));assert.equal(articles().length,3,'unknown states remain active, not hidden in history');assert.equal(nodes(find('section','Active scheduled messages')).filter(n=>n.tag==='article').length,3);
 assert(articles().some(row=>row.props['aria-label']==='Scheduled message: Unavailable'));assert(articles().every(row=>!nodes(row).some(n=>n.tag==='details')),'all20+compact rows keep details unmounted until selected');
 await click('View schedule');assert.equal(nodes(h.get()).filter(n=>n.tag==='details').length,1);assert(words(h.get()).includes('Saved timezone: '+differentTimezone));await click('Close details');await click('Edit schedule');
 await click('Show history');assert.equal(articles().length,7);assert.equal(nodes(h.get()).filter(n=>n.tag==='Button'&&words(n).trim()==='Send now').length,1,'history does not gain current actions');
 const count=calls.length;props.pane=null;h.render();await drain();revision++;h.render();await drain();assert.equal(calls.length,count,'closed list never refreshes');assert(!nodes(h.get()).some(n=>n.tag==='article'));
 props.pane='list';h.render();await drain();assert.equal(find('Button','Show history').props['aria-expanded'],false,'reopening list resets collapsed history');assert.equal(articles().length,3);assert.equal(captures,capturesAfterSave);
 await click('Schedule message');assert.equal(captures,capturesAfterSave+1,'explicit create navigation captures the current draft');assert(words(h.get()).includes('New typing stays'));
 let refuseCreate;api.createSchedule=()=>new Promise((_resolve,reject)=>{refuseCreate=reject;});await click('Save schedule');assert(find('Button','Schedule message').props.disabled,'busy creation navigation is disabled');assert(find('Button','Scheduled messages').props.disabled,'busy list navigation is disabled');
 refuseCreate(Object.assign(Error('different content'),{code:'scheduled_id_conflict'}));await drain();assert.equal(saved.length,1);assert(words(h.get()).includes('Save refused'));assert.equal(draft.text,'New typing stays');assert.equal(draft.files.length,1);

 { // Two tagged agents and a new topic: the form says so, each gets its copy, and the list names it.
  const before=rows.length,create=api.createSchedule,capture=props.capture,asks=['c'.repeat(32),'d'.repeat(32)],made=[];
  ledger.forget(props.conv,ledger.snapshot()[props.conv].id);props.dm={...props.dm,agents:[{pid:asks[0],name:'Codex of Casey'},{pid:asks[1],name:'Pi of Robin'}]};
  props.capture=()=>({draft:{text:'Ask both',newTopic:true,files:[]},body:'Ask both',asks});api.createSchedule=async d=>{made.push(d);const row={...d,rev:1,state:'pending',files:[]};rows.push(row);return row;};
  props.pane=pane='list';h.render();await drain();await click('Schedule message');assert(words(h.get()).includes('Opens a new topic. Asks Codex of Casey, Pi of Robin.'));await click('Save schedule');
  assert.deepEqual(made.map(d=>d.ask_pid),asks);assert(made[0].topic&&made[0].topic===made[1].topic&&made[0].send_group&&made[0].send_group===made[1].send_group&&made[0].id!==made[1].id&&made.every(d=>d.kind==='question'));
  props.pane=pane='list';revision++;h.render();await drain();{const text=articles().map(words);assert(text.some(t=>t.includes('Asks Codex of Casey'))&&text.some(t=>t.includes('Asks Pi of Robin')),'each row names its agent before it is opened');}
  props.dm={...props.dm,agents:[{pid:asks[0],agent_id:'Codex',host:{person:'casey',label:'Casey'}}]};revision++;h.render();await drain();assert(articles().map(words).some(t=>t.includes('Asks Casey’s Codex')),'an agent dismissed since keeps its name');
  rows.splice(before);api.createSchedule=create;props.capture=capture;props.dm={...props.dm,agents:[]};props.pane=pane='create';revision++;h.render();await drain();
 }
 const coldID='e'.repeat(32),coldConv='a'.repeat(64),tokenKey='agentnet.messenger.schedule-save.'+host.workspace.id;
 if(ledger.snapshot()[coldConv])ledger.forget(coldConv,ledger.snapshot()[coldConv].id);localStorage.setItem(tokenKey,JSON.stringify({v:1,conv:{[coldConv]:{id:coldID,conv:coldConv,files:[{name:'lost-file.txt',size:5}]}}}));
 ledger=holder.scheduleSaves({...host},changed);slots=ledger.snapshot();props.pane='create';const beforeCold=calls.length;h.render();await drain();assert.equal(calls.length,beforeCold,'cold token causes no audience/list/API calls');assert(!nodes(h.get()).some(n=>n.tag==='Button'&&words(n).trim()==='Retry same save'));
 await click('Check saved state');assert.equal(ledger.snapshot()[coldConv].id,coldID);assert(localStorage.getItem(tokenKey).includes(coldID),'GET not found keeps token');assert.equal(draft.text,'New typing stays');assert(!nodes(h.get()).some(n=>n.tag==='Button'&&words(n).trim()==='Save schedule'));
 rows.push({...rows[0],id:coldID,conv:coldConv,body:'Saved before reload'});await click('Check saved state');assert(ledger.snapshot()[coldConv]);assert.equal(draft.text,'New typing stays');await click('Keep draft and finish review');assert(!ledger.snapshot()[coldConv]);assert.equal(draft.text,'New typing stays');assert(!localStorage.getItem(tokenKey));
 h.stop();
 // The dedicated page lists all chats without loading each chat or mounting
 // hidden history/editors. Push replaces discovery rows, never an open edit.
 const ph=hooks(), seed=rows[0];rows=Array.from({length:20},(_,i)=>({...seed,id:String(i+100).padStart(32,'0'),conv:(i%2?'b':'a').repeat(64),body:'Scheduled '+i+' '+('long text '.repeat(300)),due:new Date(Date.UTC(2035,0,1,12,i)).toISOString(),state:'pending',rev:1}));
 rows.push(...Array.from({length:200},(_,i)=>({...seed,id:'history-'+i,state:'cancelled',body:'Hidden history '+i})));
 let pageTab='outbox';const pageStore={...store,get:()=>({tab:pageTab})};
 const pageRetained=load('retained-text.ts',{...ph.react,useApp:()=>pageStore});
 const page=load('features/Composer.schedule.tsx',{scheduleSaveIDs:holder.scheduleSaveIDs,useAgentNames:()=>({}),plain:s=>s,participants:dm=>(dm?.agents||[]).map(a=>({pid:a.pid,name:a.name})),...icons,...parts,dueText:d=>new Date(d).toISOString(),...ph.react,...model,...pageRetained,...quoteCodec,...mediaText,MediaDraft:'MediaDraft',maskSpoilers,useApp:()=>pageStore,useStore:(_s,select)=>select({tab:pageTab,scheduleSaves:slots,contentRevision:revision,overview:{dms:[{id:'a'.repeat(64),kind:'group',title:'Atlas team'},{id:'b'.repeat(64),kind:'group',title:'Second chat'}],people:[]},views:{}}),Button:'Button',Sheet:'Sheet',sendID:()=>{throw Error('listing allocates no send ID');}});
 ph.start(()=>page.ScheduleDialogs({page:true,pane:'list',onPane:()=>{},conv:'',reason:'',capture:()=>{throw Error('page never captures a new draft');}}));await drain();
 const pn=()=>nodes(ph.get()),pf=(tag,label)=>{const n=pn().find(n=>n.tag===tag&&(n.props['aria-label']===label||words(n).trim()===label));assert(n,tag+' '+label+' not found on Outbox');return n;};
 assert.deepEqual(calls.filter(c=>c[0]==='list').at(-1),['list','',false]);assert.equal(pn().filter(n=>n.tag==='article').length,20);assert(!pn().some(n=>n.tag==='textarea'||n.tag==='details'||n.tag==='img'||n.tag==='Sheet'));assert(!words(ph.get()).includes('Hidden history'));assert(words(ph.get()).includes('Atlas team'));assert(!words(ph.get()).includes('long text '.repeat(30)),'full bodies are not repeated in compact rows');
 pf('Button','Edit schedule').props.onClick();await drain();pf('textarea','Scheduled message text').props.onChange({target:{value:'Exact edit kept across push'}});pf('input','Reschedule time').props.onChange({target:{value:'14:45'}});await drain();
 rows[0].rev=9;rows[0].due=new Date(Date.parse(rows[0].due)+7200000).toISOString();revision++;ph.render();await drain();assert.equal(pf('textarea','Scheduled message text').props.value,'Exact edit kept across push');assert.equal(pf('input','Reschedule time').props.value,'14:45');assert.equal(pn().filter(n=>n.tag==='textarea').length,1);assert(nodes(pn().find(n=>n.tag==='article')).some(n=>n.tag==='textarea'&&n.props.value==='Exact edit kept across push'),'open editor does not move when saved due order changes');
 pf('Button','Save schedule changes').props.onClick();await drain();assert.equal(calls.filter(c=>c[0]==='edit').at(-1)[1].rev,1,'push cannot silently promote the captured revision');assert(words(ph.get()).includes('revision changed'));assert.equal(rows[0].rev,9);
 const search=pn().find(n=>n.tag==='input'&&n.props.type==='search');search.props.onChange({target:{value:'Second chat'}});await drain();assert.equal(pn().filter(n=>n.tag==='article').length,10);
 // MEL-908 review: Send now on a stopped row. Native refuses (throws), a browser
 // returns the stopped row; either way the actual compact Outbox row shows the
 // latest safe reason from the refreshed list, never the earlier one.
 const stopped=rows[1],stoppedArticle=()=>{const a=pn().filter(n=>n.tag==='article').find(n=>words(n).includes('Scheduled 1 long'));assert(a,'stopped row is listed');return a;};
 const inArticle=label=>{const b=nodes(stoppedArticle()).find(n=>n.tag==='Button'&&(n.props['aria-label']===label||words(n).trim()===label));assert(b,label+' in the stopped row');assert(!b.props.disabled,label+' disabled');return b;};
 inArticle('Edit schedule').props.onClick();await drain();
 const editor=nodes(stoppedArticle()).find(n=>n.tag==='textarea');
 editor.props.onChange({target:{value:'Unsaved edit'}});
 Object.assign(stopped,{state:'needs_review',detail:'The chat audience changed. Review the schedule.'});revision++;ph.render();await drain();
 assert.equal(stoppedArticle().props['aria-label'],'Scheduled message: Needs review');
 assert(words(stoppedArticle()).includes('The chat audience changed. Review the schedule.'),'open details reflect a deadline stop at the same revision');
 assert.equal(nodes(stoppedArticle()).find(n=>n.tag==='textarea').props.value,'Unsaved edit');
 inArticle('Close details').props.onClick();await drain();
 const keyWords="A recipient's security key changed. Verify it with them and trust it, then review the schedule.";
 api.sendScheduleNow=async(id,rev)=>{calls.push(['now',{id,rev}]);const row=rows.find(r=>r.id===id);assert.equal(row.rev,rev);Object.assign(row,{rev:row.rev+1,detail:keyWords});throw Object.assign(Error('The scheduled message is unavailable or could not be saved.'),{code:'schedule_refused'});};
 inArticle('Edit schedule').props.onClick();await drain();inArticle('Send now').props.onClick();await drain();
 assert.equal(calls.filter(c=>c[0]==='now').at(-1)[1].id,stopped.id);assert(words(stoppedArticle()).includes(keyWords),'refused Send now refreshes the compact row with the latest reason');assert(!words(stoppedArticle()).includes('The chat audience changed'),'the earlier reason is gone');
 assert(words(ph.get()).includes('The action was not confirmed'));assert(!nodes(stoppedArticle()).some(n=>n.tag==='details'),'the stopped row is compact again');
 const noDevice='No device of the other person can receive this message now. Review the schedule.';
 api.sendScheduleNow=async(id,rev)=>{calls.push(['now',{id,rev}]);const row=rows.find(r=>r.id===id);assert.equal(row.rev,rev);Object.assign(row,{rev:row.rev+2,detail:noDevice});return structuredClone(row);};
 const readSchedules=api.schedules;
 api.schedules=async()=>{throw Error('List unavailable');};
 inArticle('Edit schedule').props.onClick();await drain();inArticle('Send now').props.onClick();await drain();
 assert(words(stoppedArticle()).includes(noDevice),'a returned stopped row shows its latest reason');assert(!words(stoppedArticle()).includes(keyWords));
 assert(words(ph.get()).includes('This message still needs review. The list could not refresh.'));
 api.schedules=readSchedules;
 // MEL-951: a scheduled GIF is a saved reference. Only stickers ship in the
 // pack. Editing the caption keeps the GIF even after removing the sticker.
 const gif=pack.savedItem('klipy/gif/high-five'),sticker=pack.mediaPack.find(i=>i.kind==='sticker');
 const gifLine=pack.mediaText(gif),stickerLine=pack.mediaText(sticker);
 rows.unshift({...rows[2],id:'media',rev:1,state:'pending',detail:'',body:'Picture later\n\n'+gifLine+'\n'+stickerLine,due:new Date(Date.UTC(2034,0,1)).toISOString()});revision++;ph.render();await drain();
 const search2=pn().find(n=>n.tag==='input'&&n.props.type==='search');search2.props.onChange({target:{value:'Picture later'}});await drain();
 const preview=words(ph.get());
 assert(preview.includes('high five GIF')&&preview.includes(sticker.name+' sticker'));
 assert(!preview.includes(gifLine)&&!preview.includes(stickerLine),'no marker in the list');
 pf('Button','Edit schedule').props.onClick();await drain();
 assert.equal(pf('textarea','Scheduled message text').props.value,'Picture later');
 const mediaDraft=()=>pn().find(n=>n.tag==='MediaDraft').props;
 assert.deepEqual(mediaDraft().items.map(item=>item.id),[gif.id,sticker.id]);
 mediaDraft().onRemove(1);await drain();
 assert.deepEqual(mediaDraft().items.map(item=>item.id),[gif.id]);
 pf('textarea','Scheduled message text').props.onChange({target:{value:'Picture later, edited'}});await drain();pf('Button','Save schedule changes').props.onClick();await drain();
 assert.equal(calls.filter(c=>c[0]==='edit').at(-1)[1].body,'Picture later, edited\n\n'+gifLine);
 const beforeLeave=calls.length;pageTab='chats';ph.render();await drain();revision++;ph.render();await drain();assert.equal(calls.length,beforeLeave,'leaving animation never fetches schedules after switching tabs');ph.stop();
 // Execute the original shared clearSent guard after the actual schedule scope/file guard.
 const composer=source('features/Composer.tsx'),fn=composer.match(/^  function clearSent\([\s\S]*?^  }/m)[0];
 let current={text:'new typing',topic:'old',replyTo:'new reply',files:[{key:'same',file},{key:'new',file:new File(['new'],'new.txt')}]};
 const capture=model.captureSchedule('a'.repeat(32),'conv','old',{text:'old',topic:'old',replyTo:'old reply',files:[current.files[0]]},new Date(Date.now()+3600000).toISOString(),'UTC',{persons:[],pids:[]});
 const readTypes=require('node:module').stripTypeScriptTypes;
 const sameQuote=vm.runInNewContext(readTypes(composer.match(/^const draftQuote[^\n]+/m)[0]+'\n'+composer.match(/^const sameQuote[^\n]+/m)[0])+'\nsameQuote');
 const clear=vm.runInNewContext('('+readTypes(fn)+')',{EMPTY:{text:''},sameQuote,store:{get:()=>({drafts:{conv:current}}),setDraft:(_c,d)=>current=d}});
 clear('conv',capture.draft,model.unchangedScheduledFiles(current,capture));assert.equal(current.text,'new typing');assert.equal(current.replyTo,'new reply');assert.equal(current.files.length,1);assert.equal(current.files[0].key,'new');
 console.log('PASS actual ScheduleDialogs: active/history separation and counted toggle, progressive recipients, explicit create navigation, preview, uncertain same-ID recovery, lookup never clears, retained changed draft, revisions, audience edit/explicit confirmation, safe unknown states, closed push fence and original clearSent guard');
})().catch(e=>{console.error(e);process.exitCode=1;});
