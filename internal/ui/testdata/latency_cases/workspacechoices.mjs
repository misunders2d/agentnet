// Synthetic memberships only: no real workspace, account, relay or invitation is touched.
// Each write waits the held-write delay (normal pass: 25 ms) and can be refused once.
const memberships=[{...host.workspace,endpoint:location.origin,address:overview.me.address},{id:'wc-other',name:'Fixture other',hub_name:'Fixture other hub',state:'enrolled',endpoint:'https://other.fixture.invalid',address:'fixture/wc-other'},{id:'wc-leave',name:'Fixture leaving',state:'enrolled',endpoint:'https://leave.fixture.invalid',address:'fixture/wc-leave'}],gone=[{id:'wc-closed',name:'Fixture closed',state:'disconnected',endpoint:'https://closed.fixture.invalid',address:'fixture/wc-closed'}],bags={};
let selected=host.workspace.id;const wcRefusals={list:1,select:0,rename:0,disconnect:0,join:0,reconnect:0};reports.hostCalls=[];reports.workspaceSelects=[];
const refused=(kind,text)=>{if(wcRefusals[kind]){wcRefusals[kind]--;throw Object.assign(Error(text),kind==='join'?{retryID:'wc-join-retry'}:{});}};
const owned=async(name,body,run)=>{const c={name,request:clone(body),start:performance.now()};reports.hostCalls.push(c);try{await pause(writeDelay||25);const v=run();c.ok=true;return v;}catch(e){c.ok=false;c.error=e.message;throw e;}finally{c.result=performance.now();}};
host.workspaces={list:()=>memberships,active:()=>selected,has:id=>memberships.some(w=>w.id===id),onChange:()=>()=>{},state:id=>bags[id]||(bags[id]={}),
 select:id=>{reports.workspaceSelects.push(id);refused('select','Synthetic switch refused; still on this workspace');assert(memberships.some(w=>w.id===id),'unknown fixture membership');selected=id;},
 rename:(id,name)=>owned('workspace.rename',{id,name},()=>{refused('rename','Synthetic rename refused; label unchanged');const w=memberships.find(w=>w.id===id);assert(w,'exact renamed membership');w.name=name;return w;}),
 disconnect:id=>owned('workspace.disconnect',{id},()=>{refused('disconnect','Synthetic leave refused; still a member');const i=memberships.findIndex(w=>w.id===id);assert(i>0&&id!==selected,'exact non-active membership left');const [w]=memberships.splice(i,1);gone.push({...w,state:'disconnected'});}),
 disconnected:async()=>{await pause(25);refused('list','Synthetic left-workspace list unavailable');return clone(gone);},
 join:body=>owned('workspace.join',body,()=>{
  refused('join','Synthetic invitation refused.');
  const named=body.invite==='agentnet-invite-v1:fixture-named';
  assert(body.agent==='fixture-laptop'&&(named?body.name==='Fixture named'&&!body.id:
   /^agentnet-invite-v1:fixture-token(-2)?$/.test(body.invite)&&!body.name),'exact synthetic join body');
  const id=named?'wc-named':body.id||'wc-joined';
  const w={id,name:body.name||'',hub_name:'Fixture joined',state:'enrolled',endpoint:'https://'+id+'.fixture.invalid',address:'fixture/'+id};
  assert(!memberships.some(m=>m.id===w.id),'join made a second membership');memberships.push(w);return{workspace:w};
 }),
 reconnect:id=>owned('workspace.reconnect',{id},()=>{refused('reconnect','Synthetic relay unreachable; saved identity retained');const i=gone.findIndex(w=>w.id===id);assert(i>=0,'exact left membership');const [w]=gone.splice(i,1);memberships.push({...w,state:'enrolled'});})};

// --- actions ---
// WorkspaceSwitcher: the rail coin (desktop) or the chat-list pill (phone), over synthetic memberships only.
// Input feedback and confirmed state are separate predicates; refusals keep the exact membership unchanged.
const ws=host.workspaces,here=host.workspace.id,calls=name=>reports.hostCalls.filter(c=>c.name===name),running=name=>{const c=calls(name).at(-1);return !!c&&c.result===undefined;};
const trigger=name=>control('Workspace: '+name+'. Switch or join another'),menu=()=>sheet('Workspaces');
const row=name=>{const m=menu();return m&&[...m.querySelectorAll('li')].find(li=>li.querySelector('.font-bold')?.textContent===name);},pick=name=>row(name)?.querySelector('button');
const alertOf=text=>[...scope().querySelectorAll('[role="alert"]')].find(el=>onScreen(el)&&el.textContent.includes(text));
// Toasts are pointer-transparent; their own Dismiss control is the hit-test target that proves nothing covers them.
const uncovered=el=>{if(!el)return false;const r=el.getBoundingClientRect(),hit=shadow.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return !!hit&&(hit===el||el.contains(hit));};
const closing=d=>()=>!!d&&(d.hasAttribute('data-ending-style')||!d.isConnected);
const openMenu=async(id,name='Fixture',complete)=>{await retire();await tap(id,trigger(name),()=>!!menu()&&pick(name)?.getAttribute('aria-current')==='true','workspace menu visible with '+name+' marked current',complete);};
await openMenu('workspacechoices.open','Fixture',()=>!!alertOf('Couldn’t list the workspaces you left: Synthetic left-workspace list unavailable')&&!row('Fixture closed')&&pick('Fixture other')?.disabled===false);
let d=menu();await tap('workspacechoices.pick-current',pick('Fixture'),closing(d),'menu leaves at input; current pick selects nothing',()=>!d.isConnected&&!reports.workspaceSelects.length&&ws.active()===here&&!!trigger('Fixture'));
await openMenu('workspacechoices.reopen-listed','Fixture',()=>!!row('Fixture closed')&&!alertOf('Couldn’t list the workspaces you left'));
wcRefusals.select=1;d=menu();
await tap('workspacechoices.switch-refused',pick('Fixture other'),closing(d),'menu leaves at input',()=>!d.isConnected&&!!alertOf('Synthetic switch refused; still on this workspace')&&ws.active()===here&&!!trigger('Fixture')&&reports.workspaceSelects.join()==='wc-other');
await openMenu('workspacechoices.reopen-switch');d=menu();
await tap('workspacechoices.switch',pick('Fixture other'),()=>closing(d)()&&!!trigger('Fixture other'),'menu leaves and coin names the exact chosen workspace at input',()=>!d.isConnected&&ws.active()==='wc-other'&&reports.workspaceSelects.join()==='wc-other,wc-other'&&!!trigger('Fixture other'));
await openMenu('workspacechoices.reopen-other','Fixture other',()=>pick('Fixture')?.getAttribute('aria-current')===null&&row('Fixture other')?.textContent.includes('You’re here'));d=menu();
await tap('workspacechoices.switch-back',pick('Fixture'),()=>closing(d)()&&!!trigger('Fixture'),'coin names the original workspace at input',()=>!d.isConnected&&ws.active()===here&&reports.workspaceSelects.join()==='wc-other,wc-other,'+here);
await openMenu('workspacechoices.rename-menu');
await tap('workspacechoices.rename-open',control('Rename Fixture other…'),()=>!!sheet('Rename Fixture other'),'rename sheet for the exact membership',()=>!!sheet('Rename Fixture other')&&!menu());
const rs=()=>sheet('Rename Fixture other')||sheet('Rename Fixture alias'),renamed=()=>ws.list().find(w=>w.id==='wc-other').name;
await fill('workspacechoices.rename-text',rs().querySelector('input'),'Fixture alias');
const savingName=brief(()=>control('Saving…',rs())?.disabled===true&&running('workspace.rename'));
wcRefusals.rename=1;await tap('workspacechoices.rename-refused',control('Save',rs()),savingName,'exact rename pending at input',
 ()=>{const c=calls('workspace.rename');return c.length===1&&c[0].ok===false&&c[0].request.id==='wc-other'&&c[0].request.name==='Fixture alias'&&!!alertOf('Synthetic rename refused; label unchanged')&&control('Save',rs())?.disabled===false&&renamed()==='Fixture other';});
await tap('workspacechoices.rename-save',control('Save',rs()),brief(()=>control('Saving…',rs())?.disabled===true&&running('workspace.rename')),'rename retry pending at input',
 ()=>!rs()&&calls('workspace.rename').at(-1).ok===true&&renamed()==='Fixture alias'&&visibleText('Renamed to Fixture alias on this device.'));
await openMenu('workspacechoices.own-name-menu');
await tap('workspacechoices.own-name-open',control('Rename Fixture alias…'),()=>!!sheet('Rename Fixture alias'),'rename sheet for the renamed membership');
const os=sheet('Rename Fixture alias');
await tap('workspacechoices.own-name',control('Use the workspace’s own name',os),brief(()=>control('Saving…',os)?.disabled===true&&running('workspace.rename')),'clearing the label pending at input',
 ()=>!sheet('Rename Fixture alias')&&calls('workspace.rename').at(-1).request.name===''&&renamed()===''&&visibleText('Using the workspace’s own name, Fixture other hub.'));
const ls=()=>sheet('Leave Fixture leaving?'),leaveButton=()=>ls()&&control('Leave Fixture leaving',ls());
await openMenu('workspacechoices.leave-menu');
await tap('workspacechoices.leave-review',control('Leave Fixture leaving…'),()=>!!ls(),'leave review names the exact membership',()=>!!ls()&&visibleText('This device stops getting messages from Fixture leaving.')&&visibleText('To come back, reconnect it from the workspace menu'));
d=ls();await tap('workspacechoices.leave-stay',control('Stay',d),closing(d),'review leaves at input',()=>!d.isConnected&&!calls('workspace.disconnect').length&&ws.has('wc-leave'));
await openMenu('workspacechoices.leave-menu-again');
await tap('workspacechoices.leave-review-again',control('Leave Fixture leaving…'),()=>!!ls(),'leave review again for the exact membership');
const leaving=brief(()=>!!ls()&&control('Leaving…',ls())?.disabled===true&&running('workspace.disconnect'));
await tap('workspacechoices.leave',leaveButton(),leaving,'exact leave pending at input',
 ()=>!ls()&&!ws.has('wc-leave')&&visibleText('You left Fixture leaving.')&&calls('workspace.disconnect').map(c=>c.request.id+':'+c.ok).join()==='wc-leave:true'&&ws.active()===here);
const rb=name=>menu()&&control('Reconnect '+name,menu());
await openMenu('workspacechoices.reconnect-menu','Fixture',()=>!!rb('Fixture closed')&&!!rb('Fixture leaving')&&!control('Leave Fixture leaving…'));
const reconnecting=brief(()=>rb('Fixture closed')?.textContent.includes('Reconnecting…')&&rb('Fixture closed').disabled&&rb('Fixture leaving')?.disabled&&!rb('Fixture leaving').textContent.includes('Reconnecting…')&&running('workspace.reconnect'));
wcRefusals.reconnect=1;await tap('workspacechoices.reconnect-refused',rb('Fixture closed'),reconnecting,'only the exact row reconnecting at input',
 ()=>{const a=alertOf('Couldn’t reconnect: Synthetic relay unreachable; saved identity retained');return !!a&&a.closest('li')?.textContent.includes('Fixture closed')&&rb('Fixture closed')?.disabled===false&&!ws.has('wc-closed')&&calls('workspace.reconnect').map(c=>c.request.id+':'+c.ok).join()==='wc-closed:false';});
d=menu();await tap('workspacechoices.reconnect',rb('Fixture closed'),reconnecting,'reconnect retry pending at input',
 ()=>!d.isConnected&&ws.has('wc-closed')&&ws.active()===here&&!reports.workspaceSelects.includes('wc-closed')&&visibleText('Reconnected Fixture closed. Its chats and keys are back.')&&calls('workspace.reconnect').map(c=>c.request.id+':'+c.ok).join()==='wc-closed:false,wc-closed:true');
// The disconnected list arrives after the popup opens. The last action must
// remain reachable without shifting the app or moving the top-left trigger.
const tallMenu=innerWidth>=1024;
if(tallMenu)for(let i=0;i<16;i++)gone.push({id:'saved-'+i,name:'Saved '+i,state:'disconnected',endpoint:'https://saved.fixture.invalid',address:'fixture/saved-'+i});
await openMenu('workspacechoices.join-menu','Fixture',tallMenu?()=>!!rb('Saved 15'):undefined);
if(tallMenu){
 const popup=menu(),box=popup.getBoundingClientRect();
 assert(box.top>=0&&box.bottom<=innerHeight&&popup.scrollHeight>popup.clientHeight,
   'long workspace switcher scrolls inside the viewport');
}
await tap('workspacechoices.join-open',control('Join a workspace…'),()=>!!sheet('Join a workspace'),'invitation form visible',()=>!!sheet('Join a workspace')&&!menu());
const js=()=>sheet('Join a workspace'),joining=brief(()=>!!js()&&control('Joining…',js())?.disabled===true&&running('workspace.join'));
await fill('workspacechoices.join-invite',js().querySelector('textarea'),'https://joined.fixture.invalid/#agentnet-invite-v1:fixture-token');
await fill('workspacechoices.join-device',js().querySelector('input[placeholder="laptop"]'),'fixture-laptop');
wcRefusals.join=1;await tap('workspacechoices.join-refused',control('Join',js()),joining,'exact join pending at input',
 ()=>{const c=calls('workspace.join'),a=alertOf('Synthetic invitation refused.');return c.length===1&&c[0].ok===false&&c[0].request.invite==='agentnet-invite-v1:fixture-token'&&c[0].request.agent==='fixture-laptop'&&!('id' in c[0].request)&&!!a&&a.textContent.includes('it continues this same join')&&control('Join',js())?.disabled===false&&ws.list().length===3;});
await fill('workspacechoices.join-invite-new',js().querySelector('textarea'),'agentnet-invite-v1:fixture-token-2');
await tap('workspacechoices.join',control('Join',js()),joining,'join retry pending at input',
 ()=>{const c=calls('workspace.join');return c.length===2&&c[1].ok===true&&c[1].request.id==='wc-join-retry'&&c[1].request.invite==='agentnet-invite-v1:fixture-token-2'&&!!sheet('You joined Fixture joined')&&ws.list().filter(w=>w.id==='wc-join-retry').length===1&&ws.active()===here;});
d=sheet('You joined Fixture joined');await tap('workspacechoices.join-stay',control('Stay here',d),closing(d),'joined sheet leaves at input; nothing selected',()=>!d.isConnected&&ws.active()===here&&!reports.workspaceSelects.includes('wc-join-retry')&&!!trigger('Fixture'));
// The review remains modal on refusal. The reason and retry must be reachable inside it.
// A toast under the inert application root cannot report a refusal to the open sheet.
await openMenu('workspacechoices.leave-refused-menu');
await tap('workspacechoices.leave-refused-review',control('Leave Fixture other hub…'),()=>!!sheet('Leave Fixture other hub?'),'leave review names the exact membership');
const lo=()=>sheet('Leave Fixture other hub?'),leaveOther=()=>lo()&&control('Leave Fixture other hub',lo());
wcRefusals.disconnect=1;await tap('workspacechoices.leave-refused',leaveOther(),brief(()=>!!lo()&&control('Leaving…',lo())?.disabled===true&&running('workspace.disconnect')),'exact leave pending at input',
 ()=>{const a=alertOf('Synthetic leave refused; still a member');return !!a&&lo()?.contains(a)&&!a.closest('[inert]')&&uncovered(a)&&uncovered(leaveOther())&&leaveOther()?.disabled===false&&ws.has('wc-other')&&calls('workspace.disconnect').map(c=>c.request.id+':'+c.ok).join()==='wc-leave:true,wc-other:false';});
await tap('workspacechoices.leave-retry',leaveOther(),brief(()=>!!lo()&&!lo().querySelector('[role="alert"]')&&control('Leaving…',lo())?.disabled===true&&running('workspace.disconnect')),'retry clears the old refusal and shows the new attempt before the result',
 ()=>!lo()&&!ws.has('wc-other')&&ws.active()===here&&visibleText('You left Fixture other hub.')&&calls('workspace.disconnect').map(c=>c.request.id+':'+c.ok).join()==='wc-leave:true,wc-other:false,wc-other:true');
// A fresh invitation has no retry ID. The label must follow the newly joined
// workspace and Go to must pick it exactly once, only after confirmation.
await openMenu('workspacechoices.named-menu');
await tap('workspacechoices.named-open',control('Join a workspace…'),()=>!!js(),'a fresh join is available',()=>!!js()&&!menu());
await fill('workspacechoices.named-invite',js().querySelector('textarea'),'agentnet-invite-v1:fixture-named');
await fill('workspacechoices.named-label',js().querySelector('input[placeholder^="Leave empty"]'),'Fixture named');
const computer=js().querySelector('input[placeholder="laptop"]');
if(computer.value!=='fixture-laptop')await fill('workspacechoices.named-device',computer,'fixture-laptop');
const priorSwitches=reports.workspaceSelects.length;
await tap('workspacechoices.named-join',control('Join',js()),joining,'named join pending at input',
 ()=>!!sheet('You joined Fixture named')&&calls('workspace.join').length===3&&ws.has('wc-named')&&ws.active()===here&&reports.workspaceSelects.length===priorSwitches);
d=sheet('You joined Fixture named');
await tap('workspacechoices.named-go',control('Go to Fixture named',d),()=>closing(d)()&&!!trigger('Fixture named'),'new workspace is current on input',
 ()=>!d.isConnected&&ws.active()==='wc-named'&&reports.workspaceSelects.slice(priorSwitches).join()==='wc-named');
assert(reports.hostCalls.every(c=>c.result!==undefined&&['workspace.rename','workspace.disconnect','workspace.join','workspace.reconnect'].includes(c.name)),'workspacechoices: only finished synthetic host calls');
