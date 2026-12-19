// Actual Store, Permissions, device chat Header, Profile (service or bot),
// Held back and Toasts: a confirmed permission change, the service-or-bot
// choice and a held-back archive show saving on the asking screen at input,
// before a held write answers; a permission stays saving until the saved
// grants are read back (no enabled old row beside the success notice); a
// refusal restores the control with its reason; repeated input sends one
// request; unrelated controls keep responding. Invented data only. Timings
// are trusted input to DOM.
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http');
const {execFileSync}=require('node:child_process'),{chromium}=require(process.env.AGENTNET_PLAYWRIGHT||'playwright-core');
const web=path.resolve(__dirname,'../web'),work=fs.mkdtempSync(path.join(os.tmpdir(),'agentnet-trust-permission-'));
const shots=process.env.AGENTNET_SCREENSHOTS;
const entry=`
import React,{useState} from 'react';import {createRoot} from 'react-dom/client';
import {Store,useStore} from './src/store';import {StoreContext} from './src/context';import {OwnedContext} from './src/owned';
import {Header} from './src/features/Conversation.header';import {Permissions,useGrants} from './src/features/AgentsView.grants';
import {ProfileSection} from './src/features/Settings.profile';import {HeldBack} from './src/features/Approvals.held';import {Toasts} from './src/features/Status';
const root=document.getElementById('root'),app=document.getElementById('app'),portals=document.getElementById('portals');
root.dataset.theme=matchMedia('(prefers-color-scheme:dark)').matches?'dark':'light';
const f=window.fixture={overviewReads:0,approvalReads:0,calls:[],q:new Set(),tasks:new Set(),hold:false,fail:false,held:[],holdReads:false,reads:[],noPerson:false,role:'unset',quarantine:[],seq:1};
const at='2026-12-19T10:00:00Z',dan={person:'dan',label:'Dan',address:'dan/laptop',state:'pinned',devices:[{address:'dan/laptop'}]};
const overview=()=>({seq:f.seq,version:'fixture',persons:true,role:f.role,me:{address:'bea/laptop',fingerprint:'bea-key'},
 person:f.noPerson?undefined:{person:'bea',label:'Bea',address:'bea/laptop',state:'self',devices:[{address:'bea/laptop'}],agents:[]},
 people:[dan],dms:[],threads:[{id:'t1',peer:'dan/laptop',title:'',last:'',last_at:at,count:1,review:0,unread:0,running:0,waiting:false,key_changed:false,notices:0}],
 needs_you:[],quarantine:structuredClone(f.quarantine)});
const write=async(p,b,apply)=>{f.calls.push({p,b:structuredClone(b)});if(f.hold)await new Promise(r=>f.held.push(r));if(f.fail)throw Error('Invented refusal');apply();f.seq++;};
const host={platform:'daemon',workspace:{id:'trust-permission',state:'enrolled'},listen(){return()=>{}},async api(p,b){
 if(p.startsWith('/api/overview')){f.overviewReads++;return overview();}
 if(p.startsWith('/api/approvals')){f.approvalReads++;const v={questions:[...f.q].map(address=>({address,status:'active'})),tasks:[...f.tasks].map(person=>({person,status:'active'}))};if(f.holdReads)await new Promise(r=>f.reads.push(r));return v;}
 if(p==='/api/act'){await write(p,b,()=>{if(b.do==='approve')f.q.add(b.id);else if(b.do==='unapprove')f.q.delete(b.id);else if(b.do==='grant_tasks')f.tasks.add(b.id);else if(b.do==='revoke_tasks')f.tasks.delete(b.id);else if(b.do==='archive_held_batch')f.quarantine=f.quarantine.filter(q=>!b.held.some(h=>h.id===q.id));});return {note:b.do==='archive_held_batch'?'Archived '+b.held.length+' notices':'Saved.'};}
 if(p==='/api/device/service'){await write(p,b,()=>{f.role='service';});return {note:'Saved.'};}
 if(p.startsWith('/api/agents'))return {agents:[]};if(p.startsWith('/api/typing'))return {entries:[]};return {};
}};
const store=new Store(host);f.store=store;
f.release=()=>{f.hold=false;for(const r of f.held.splice(0))r();};f.releaseReads=()=>{f.holdReads=false;for(const r of f.reads.splice(0))r();};
function Grants(){return <Permissions grants={useGrants()}/>;}
function App(){const o=useStore(store,s=>s.overview),[n,setN]=useState(0),[tab,setTab]=useState('chat');
 const thread={id:'t1',peer:'dan/laptop',key:{pinned:'dan-key'},approved:f.q.has('dan/laptop'),task_grant:'',messages:[]};
 const ctx={conv:'t1',dm:null,thread,overview:o,names:{},canReply:true};
 return <div className="flex h-full flex-col"><nav className="flex flex-wrap gap-2 p-2"><button onClick={()=>setN(n+1)}>Unrelated {n}</button>
  {['chat','permissions','profile','held'].map(t=><button key={t} onClick={()=>setTab(t)}>Show {t}</button>)}</nav>
  {!o?null:tab==='chat'?<Header ctx={ctx} wide={matchMedia('(min-width: 768px)').matches} helpers={[]} canInvite={false}/>:tab==='permissions'?<Grants/>:tab==='profile'?<ProfileSection/>:<HeldBack o={o} diagnostics/>}<Toasts/></div>;}
await store.start();
createRoot(app).render(<OwnedContext.Provider value={{root,app,portals}}><StoreContext.Provider value={store}><App/></StoreContext.Provider></OwnedContext.Provider>);
f.ready=true;
`;
const aliases={'optimistic.mjs':'static/optimistic.mjs','pictures.mjs':'static/pictures.mjs','person-topics.mjs':'skins/shared/person-topics.mjs','reaction-preferences.mjs':'skins/shared/reaction-preferences.mjs','collective-mentions.mjs':'skins/shared/collective-mentions.mjs','drive-space.mjs':'skins/shared/drivespace.mjs','drive-setup.mjs':'skins/shared/drivespace-setup.mjs'};
fs.cpSync(path.join(web,'src'),path.join(work,'src'),{recursive:true});
// AGENTNET_TRUST_OVERLAY: a built-in skin's overlay (skins/office/overlay) checked on the same flows.
if(process.env.AGENTNET_TRUST_OVERLAY)fs.cpSync(process.env.AGENTNET_TRUST_OVERLAY,path.join(work,'src','skin'),{recursive:true,filter:file=>path.basename(file)!=='fonts'});
for(const [a,b] of Object.entries(aliases))fs.copyFileSync(path.resolve(web,'../',b),path.join(work,'src',a));
fs.symlinkSync(path.join(web,'node_modules'),path.join(work,'node_modules'),'dir');
const js=require(path.join(web,'node_modules/esbuild')).buildSync({stdin:{contents:entry,resolveDir:work,loader:'tsx'},bundle:true,format:'esm',target:'es2022',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},write:false}).outputFiles[0].text;
execFileSync(process.execPath,[path.join(web,'node_modules/@tailwindcss/cli/dist/index.mjs'),'-i',path.join(work,'src/styles.css'),'-o',path.join(work,'style.css'),'--minify'],{cwd:work,stdio:'pipe'});
const css=fs.readFileSync(path.join(work,'style.css'));
const server=http.createServer((req,res)=>{const u=new URL(req.url,'http://fixture');if(u.pathname==='/entry.mjs'){res.setHeader('Content-Type','text/javascript');return res.end(js)}if(u.pathname==='/style.css'){res.setHeader('Content-Type','text/css');return res.end(css)}res.setHeader('Content-Type','text/html');res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><style>html,body{height:100%;margin:0;}</style><div id="root" class="an-root"><div id="app" class="an-app relative"></div><div id="portals" class="an-portals"></div></div><script type="module" src="/entry.mjs"></script>')});
const timings=[];
async function timed(label,act,done){const t0=Date.now();await act();await done();const ms=Date.now()-t0;timings.push(label+' '+ms+'ms');assert.ok(ms<1100,label+' took '+ms+'ms');}
const calls=page=>page.evaluate(()=>fixture.calls.map(c=>c.p+' '+JSON.stringify(c.b)));
(async()=>{let browser;try{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));browser=await chromium.launch({headless:true,executablePath:process.env.AGENTNET_CHROMIUM||'/usr/bin/chromium'});
 for(const width of [1280,390]){
  const page=await browser.newPage({viewport:{width,height:860},hasTouch:width<600,colorScheme:width<600?'dark':'light'}),errors=[];page.setDefaultTimeout(5000);page.on('pageerror',e=>errors.push(String(e)));
  await page.goto('http://127.0.0.1:'+server.address().port+'/');await page.waitForFunction(()=>window.fixture?.ready);
  const unrelated=async label=>{const button=page.getByRole('button',{name:/^Unrelated/}),before=await button.textContent();
   await timed(label,()=>button.click(),()=>page.waitForFunction(b=>[...document.querySelectorAll('button')].some(x=>/^Unrelated/.test(x.textContent)&&x.textContent!==b),before));};
  const clearToasts=()=>page.evaluate(()=>{for(const t of fixture.store.state.toasts)fixture.store.dismissToast(t.id);});
  const confirm=page.getByRole('alertdialog');

  // Permissions: held write, then held read-back; the row says Saving… throughout.
  await page.getByRole('button',{name:'Show permissions'}).click();
  const on=page.getByRole('button',{name:'Turn on automatic answers for Dan'});await on.waitFor();
  await page.evaluate(()=>{fixture.calls=[];fixture.hold=true;});
  await on.focus();await page.keyboard.press('Enter');await confirm.waitFor();await page.waitForFunction(()=>document.activeElement?.closest('[role=alertdialog]')!=null);
  await page.keyboard.press('Escape');await confirm.waitFor({state:'detached'});
  await page.waitForFunction(n=>n===document.activeElement,await on.elementHandle());
  assert.deepEqual(await calls(page),[],'cancel restores focus without saving');
  await on.click();await confirm.getByRole('button',{name:'Answer automatically',exact:true}).waitFor();
  const saving=page.getByRole('button',{name:'Turning on automatic answers for Dan'});
  await timed('permission saving shown',()=>confirm.getByRole('button',{name:'Answer automatically',exact:true}).click(),()=>saving.getByText('Saving…',{exact:true}).waitFor());
  assert.equal(await saving.isDisabled(),true,'no second request from the saving row');
  assert.equal(await page.getByText(/now answers/).count(),0,'no success before the answer');
  await unrelated('unrelated while permission held');
  if(shots)await page.screenshot({path:path.join(shots,'permission-saving-'+width+'.png')});
  // Leaving and coming back while the write runs keeps it saving; the device chat's header says so too.
  await page.getByRole('button',{name:'Show chat'}).click();
  await page.locator('[data-part="conversation-head"]').getByText('Turning on automatic answers…',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Show permissions'}).click();
  await saving.getByText('Saving…',{exact:true}).waitFor();
  await page.evaluate(()=>{fixture.holdReads=true;fixture.overviewReads=fixture.approvalReads=0;fixture.release();});
  await page.getByText(/^Your agent now answers Dan.* questions without asking you\.$/).waitFor();
  await page.waitForFunction(()=>fixture.reads.length>0);
  assert.equal(await saving.isDisabled(),true,'row stays saving until the saved grants are read back');
  assert.equal(await page.getByRole('button',{name:'Turn on automatic answers for Dan'}).count(),0,'no enabled old row beside the success notice');
  await page.evaluate(()=>fixture.releaseReads());
  const off=page.getByRole('button',{name:'Turn off automatic answers for Dan'});await off.waitFor();
  assert.deepEqual(await page.evaluate(()=>[fixture.overviewReads,fixture.approvalReads]),[1,1],'save and change event share one overview and permission list');
  assert.deepEqual(await calls(page),['/api/act {"do":"approve","id":"dan/laptop"}']);
  // Refusal: saving at once, then the row comes back with the reason.
  await page.evaluate(()=>{fixture.calls=[];fixture.hold=true;fixture.fail=true;});
  await off.click();
  await timed('permission saving before refusal',()=>confirm.getByRole('button',{name:'Stop automatic answers',exact:true}).click(),()=>page.getByRole('button',{name:'Turning off automatic answers for Dan'}).waitFor());
  await page.evaluate(()=>fixture.release());
  await page.getByText('Invented refusal',{exact:true}).first().waitFor();
  await off.waitFor();assert.equal(await off.isEnabled(),true,'refusal restores the row');
  await page.evaluate(()=>{fixture.fail=false;});

  // Only the chosen task permission is busy. No optimistic grant or removal.
  for(const [before,ok,busy,after,action] of [
    ['on','Allow future tasks','Allowing tasks without asking','off','grant_tasks'],
    ['off','Remove permission','Removing task permission','on','revoke_tasks'],
  ]){
   await clearToasts();
   await page.evaluate(()=>{fixture.calls=[];fixture.hold=true;});
   const toggle=which=>page.getByRole('button',{name:'Turn '+which+' tasks without asking for My devices'});
   await toggle(before).click();
   const pending=page.getByRole('button',{name:busy+' for My devices'});
   await timed(action,()=>confirm.getByRole('button',{name:ok,exact:true}).click(),()=>pending.waitFor());
   assert.equal(await pending.isDisabled(),true);
   assert.equal(await toggle(after).count(),0);
   assert.equal(await off.isEnabled(),true);
   await page.evaluate(()=>fixture.release());
   await toggle(after).waitFor();
   assert.deepEqual(await calls(page),['/api/act '+JSON.stringify({do:action,id:'bea'})]);
  }

  await clearToasts();
  // Device chat header: the confirmation closes and the header says what is saving.
  await page.getByRole('button',{name:'Show chat'}).click();
  const head=page.locator('[data-part="conversation-head"]');
  await head.getByRole('button',{name:'More'}).click();
  await page.getByRole('menuitem',{name:/Stop answering their questions automatically/}).click();
  await page.evaluate(()=>{fixture.calls=[];fixture.hold=true;});
  await timed('header saving shown',()=>confirm.getByRole('button',{name:'Stop automatic answers',exact:true}).click(),()=>head.getByText('Turning off automatic answers…',{exact:true}).waitFor());
  await confirm.waitFor({state:'hidden'});
  await unrelated('unrelated while header permission held');
  if(shots)await page.screenshot({path:path.join(shots,'header-saving-'+width+'.png')});
  await page.evaluate(()=>fixture.release());
  await head.getByText('Turning off automatic answers…',{exact:true}).waitFor({state:'detached'});
  await head.getByRole('button',{name:'More'}).click();await page.getByRole('menuitem',{name:/Answer their questions automatically/}).waitFor();await page.keyboard.press('Escape');
  assert.deepEqual(await calls(page),['/api/act {"do":"unapprove","id":"dan/laptop"}']);

  await clearToasts();
  // Service or bot: saving on its button at once; a refusal re-enables it; success reads the role back.
  await page.evaluate(()=>{fixture.noPerson=true;fixture.role='unset';fixture.seq++;return fixture.store.refetch();});
  await page.getByRole('button',{name:'Show profile'}).click();
  const service=page.getByRole('button',{name:'It is a service or bot…',exact:true}),serviceSaving=page.getByRole('button',{name:'Saving as a service or bot…',exact:true});
  await page.evaluate(()=>{fixture.calls=[];fixture.hold=true;fixture.fail=true;});
  await service.click();
  await timed('service saving shown',()=>confirm.getByRole('button',{name:'It is a service or bot',exact:true}).click(),()=>serviceSaving.waitFor());
  assert.equal(await serviceSaving.isDisabled(),true);
  await page.getByLabel('Your name',{exact:true}).fill('Bea');
  assert.equal(await page.getByRole('button',{name:'Set up my person'}).isDisabled(),true);
  await page.getByRole('button',{name:'Show chat'}).click();
  await page.getByRole('button',{name:'Show profile'}).click();
  await serviceSaving.waitFor();
  assert.equal(await page.getByText('This computer is a service or bot, so it has no person.',{exact:false}).count(),0,'no service card before the answer');
  await unrelated('unrelated while service held');
  if(shots)await page.screenshot({path:path.join(shots,'service-saving-'+width+'.png')});
  await page.evaluate(()=>fixture.release());
  await page.getByText('Invented refusal',{exact:true}).first().waitFor();
  await service.waitFor();assert.equal(await service.isEnabled(),true,'refusal restores the button');
  await page.evaluate(()=>{fixture.fail=false;fixture.hold=true;});
  await service.click();await confirm.getByRole('button',{name:'It is a service or bot',exact:true}).click();await serviceSaving.waitFor();
  await page.evaluate(()=>fixture.release());
  await page.getByText('This computer is a service or bot, so it has no person.',{exact:false}).waitFor();
  assert.equal((await calls(page)).length,2);

  await clearToasts();
  // Held back: a group's archive says Archiving… at once; the notice leaves after the answer.
  await page.evaluate(()=>{fixture.noPerson=false;fixture.role='person';fixture.quarantine=[{id:'q1',code:'invalid',peer:'zed/box',at:'2026-12-19T09:00:00Z',can_archive:true,notice_reason:'invalid'}];fixture.seq++;return fixture.store.refetch();});
  await page.getByRole('button',{name:'Show held'}).click();
  await page.getByText('Retained sync records',{exact:false}).click();
  const archive=page.getByRole('button',{name:'Archive this notice',exact:true});await archive.waitFor();
  await page.evaluate(()=>{fixture.calls=[];fixture.hold=true;});
  await timed('archive shown',()=>archive.click(),()=>page.getByRole('button',{name:'Archiving…',exact:true}).waitFor());
  assert.equal(await page.getByRole('button',{name:'Archiving…',exact:true}).count(),1,'only the pressed archive says so');
  await unrelated('unrelated while archive held');
  if(shots)await page.screenshot({path:path.join(shots,'archive-pending-'+width+'.png')});
  await page.evaluate(()=>fixture.release());
  await page.getByText('Retained sync records',{exact:false}).waitFor({state:'detached'});
  assert.deepEqual(await calls(page),['/api/act {"do":"archive_held_batch","held":[{"id":"q1","reason":"invalid","detail_code":""}]}']);

  assert.deepEqual(errors,[]);await page.close();
 }
 console.log('Trust permission PASS '+timings.join(', '));
}finally{if(browser)await browser.close();server.close();fs.rmSync(work,{recursive:true,force:true});}})().catch(e=>{console.error(e);process.exit(1);});
