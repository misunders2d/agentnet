// Invented device request, browser-shaped overview and clipboard answers. The host chooser is the shipped
// skinbar.mjs, reached through host.controls; nothing is selected, installed, copied to the OS or approved.
const slLink={id:'5'.repeat(32),name:'Fixture settings phone',address:'fixture/settings-phone',fingerprint:'8'.repeat(64),state:'pending',requested_at:now,expires:new Date(Date.now()+3600000).toISOString()};
overview.links=[slLink];
// The Android runner injects this script into WebView with no module base URL.
const {mountSkinBar}=await import(new URL('/assets/skinbar.mjs',location.href).href);
const slChosen=[],slBar=mountSkinBar(document.body,{skins:()=>host.skins,selected:{id:'comic',name:'Comic'},home:{id:'comic',name:'Comic'},choose:id=>slChosen.push(id),host:()=>host,workspaces:null});
await slBar.ready;slBar.claim();
host.controls={open:trigger=>slBar.open(trigger),claim:()=>()=>{}};
// Each clipboard answer is held until the case releases it: first the fixture's refusal, then an
// invented success that reaches no real clipboard.
const slRefuse=navigator.clipboard.writeText;let slAnswer=null;
navigator.clipboard.writeText=async text=>{
 const first=!reports.copyAttempts.length;
 await new Promise(done=>{slAnswer=done;});slAnswer=null;
 if(first)return slRefuse(text);
 reports.copyAttempts.push({text,nativeEffect:false});
};

// --- actions ---
const slHeading=text=>[...scope().querySelectorAll('h1,h2')].some(h=>onScreen(h)&&h.textContent===text);
await tap('settinglinks.settings',button('Settings'),()=>!!control(/^Needs your OK/),'Settings list shows the waiting device request');
const slBanner=control(/^Needs your OK/);
assert(slBanner.textContent.includes('“'+slLink.name+'” asks to join as you'),'banner names the exact waiting device');
await tap('settinglinks.device-request',slBanner,()=>slHeading('Your devices')&&onScreen(control('No, refuse it'))&&visibleText(slLink.name),
 'Your devices opens at the exact waiting request');
assert(overview.links.length===1&&!reports.apiCalls.some(c=>c.path==='/api/device/decide'),'opening the request decides nothing');

// Coding agents on a browser device: the other published systems. Only the overview says so on a daemon host.
const slDaemon=host.platform==='daemon';
if(slDaemon){overview.device={online:true};emit();}
await settings('Coding agents');
const slInstall=()=>active('section[aria-label="Connect an agent on your computer"]');
await until(()=>slInstall()?.querySelector('details'),'published platform choices loaded');
const slSystems=slInstall().querySelector('details'),slLinks=()=>[...slSystems.querySelectorAll('a')].filter(a=>a.checkVisibility()&&onScreen(a)).map(a=>a.textContent).join();
assert(slSystems.querySelector('summary').textContent==='Other systems'&&!slLinks(),'other systems start folded');
await tap('settinglinks.other-systems',slSystems.querySelector('summary'),()=>slSystems.open&&slLinks()==='macOS,Windows','exactly the other published systems visible; none opened');
if(slDaemon){delete overview.device;emit();}

await settings('Appearance');
const slOpen=control('AgentNet controls'),slHost=slBar.element.shadowRoot;
const slChooser=()=>{const d=slHost.querySelector('dialog[aria-label="AgentNet controls"]'),b=d?.querySelector('.home'),r=d?.open&&b.getBoundingClientRect();
 return !!r&&r.width>0&&b.contains(slHost.elementFromPoint(r.left+r.width/2,r.top+r.height/2));};
await tap('settinglinks.host-controls',slOpen,slChooser,'the host’s own chooser is open and on top');
slHost.querySelector('dialog[aria-label="AgentNet controls"]').dispatchEvent(new Event('cancel',{cancelable:true}));
await until(()=>!slBar.busy()&&shadow.activeElement===slOpen,'chooser closes and returns focus to its opener');
assert(!slChosen.length,'opening the chooser selects no skin');
slBar.element.remove();

if(slDaemon){
 await settings('Permissions');
 const terminal=control('In a terminal');
 await tap('settinglinks.terminal',terminal,()=>terminal.getAttribute('aria-expanded')==='true'&&!!control('Copy agentnet approvals'),'terminal commands disclosed');
 const cmd='agentnet unapprove PERSON-or-ADDRESS',code=[...scope().querySelectorAll('code')].find(c=>c.textContent===cmd),row=code.parentElement.parentElement;
 // The clipboard may take time or refuse. The pressed command must say so itself: the shared
 // toast appears only after the answer and names no command.
 for(const [id,done] of [['refused','Copy didn’t work here'],['retry','Copied']]){
  const status=()=>row.querySelector('[role=status]'),count=reports.copyAttempts.length;
  await tap('settinglinks.copy-'+id,row.querySelector('button'),()=>!!slAnswer&&onScreen(status())&&status().textContent==='Copying…'&&row.querySelector('button').disabled,'the exact command shows its own copy in progress while the clipboard has not answered');
  assert(slAnswer&&reports.copyAttempts.length===count,'clipboard answer still held');
  slAnswer();
  await until(()=>reports.copyAttempts.length===count+1&&onScreen(status())&&status().textContent.includes(done)&&!row.querySelector('button').disabled,'exact copy outcome '+id);
  assert(reports.copyAttempts.at(-1).text===cmd,'exact command copied');
 }
 assert(!reports.apiCalls.some(c=>c.method==='write'),'copying a command runs and changes nothing');
}
