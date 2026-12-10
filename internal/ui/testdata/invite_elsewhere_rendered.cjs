// MEL-864 (owner, 2026-11-30: "any of my signed in devices should be able to
// confirm"): on a device that does not run the agent, Approvals' invitation
// card decides it there. Actual Store and OksView, trusted clicks, held and
// refused writes, invented data. Pending shows at once; a sent decision
// leaves Needs attention; a refusal says why and the buttons come back.
// Local feedback never accepts anything: the agent joins once its own
// computer's record arrives.
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http');
const {execFileSync}=require('node:child_process'),{chromium}=require(process.env.AGENTNET_PLAYWRIGHT);
const web=path.resolve(__dirname,'../web'),work=fs.mkdtempSync(path.join(os.tmpdir(),'agentnet-invite-elsewhere-'));
const entry=`
import React from 'react';import {createRoot} from 'react-dom/client';
import {Store,useStore} from './src/store';import {StoreContext} from './src/context';import {OwnedContext} from './src/owned';
import {OksView,needsYouCount} from './src/features/Approvals';import {Toasts} from './src/features/Status';import {PendingInvitations} from './src/features/RoomPanel';
const view=new URL(location.href).searchParams.get('view');
const root=document.getElementById('root'),app=document.getElementById('app'),portals=document.getElementById('portals');
const self={person:'self',label:'Fixture owner',address:'self/phone',state:'self'},peer={person:'peer',label:'Fixture inviter',address:'peer/laptop',state:'pinned'};
const laptop={person:'self',label:'Fixture owner',address:'self/laptop',state:'self'};
const agent={pid:'pid-one',pids:['pid-one'],state:'invited',state_text:'Fixture inviter invited your agent on self/laptop. Nothing runs unless you accept.',host:laptop,host_here:false,inviter:peer,shared:[],missing:0,tasks_from:[],held:0,invited:'2026-01-01T00:00:00Z',can_decide:true,can_dismiss:true,can_ask:false};
const dm={seq:1,id:'dm-one',kind:'dm',peer,members:[self,peer],created:'2026-01-01T00:00:00Z',messages:[],agents:[agent],guests:[]};
const item={reason:'agent_invite',conv:'dm-one',pid:'pid-one',peer:'peer/laptop',why:'Fixture inviter invited your agent on self/laptop. Nothing runs unless you accept.',excerpt:'Please look at the fixture',at:'2026-01-02T00:00:00Z',actions:['accept','decline']};
const overview={seq:1,version:'fixture',role:'person',me:{address:self.address},person:{...self,devices:[]},people:[peer],dms:[dm],threads:[],needs_you:[item]};
const f=window.fixture={writes:[],overview};
const host={platform:'browser',workspace:{id:'invite-elsewhere',state:'enrolled'},listen(){return()=>{}},async api(p,b){
 if(p.startsWith('/api/overview'))return structuredClone(overview);
 if(p.startsWith('/api/dm?'))return structuredClone(dm);
 if(p==='/api/dm/agent/decide')return new Promise((resolve,reject)=>f.writes.push({b,resolve,reject}));
 if(p.startsWith('/api/agents'))return {agents:[]};if(p.startsWith('/api/typing'))return {typists:[]};return {};
}};
const store=new Store(host);f.store=store;
f.finish=(i,fail=false)=>{const w=f.writes[i];if(fail){w.reject(Error('Invented host refusal'));return;}
 const sent={...agent,deciding:w.b.accept?'accept':'decline',can_decide:false,state_text:'Sent to self/laptop.'};
 overview.needs_you=[];overview.seq++;dm.agents=[sent];dm.seq++;w.resolve(sent);};
function App(){const s=useStore(store,s=>s);const t=s.views['dm-one'];return <><output aria-label="Needs attention">{needsYouCount(s.overview)}</output><textarea aria-label="Unrelated draft"/>{view==='chat'?(t?<PendingInvitations t={t}/>:null):<OksView/>}<Toasts/></>}
await store.start();if(view==='chat')await store.openChat({kind:'dm',id:'dm-one'});else store.showTab('oks');
createRoot(app).render(<OwnedContext.Provider value={{root,app,portals}}><StoreContext.Provider value={store}><App/></StoreContext.Provider></OwnedContext.Provider>);
`;
const aliases={'optimistic.mjs':'static/optimistic.mjs','pictures.mjs':'static/pictures.mjs','person-topics.mjs':'skins/shared/person-topics.mjs','reaction-preferences.mjs':'skins/shared/reaction-preferences.mjs','collective-mentions.mjs':'skins/shared/collective-mentions.mjs','drive-space.mjs':'skins/shared/drivespace.mjs','drive-setup.mjs':'skins/shared/drivespace-setup.mjs'};
fs.cpSync(path.join(web,'src'),path.join(work,'src'),{recursive:true});
for(const [a,b] of Object.entries(aliases))fs.copyFileSync(path.resolve(web,'../',b),path.join(work,'src',a));
fs.symlinkSync(path.join(web,'node_modules'),path.join(work,'node_modules'),'dir');
const js=require(path.join(web,'node_modules/esbuild')).buildSync({stdin:{contents:entry,resolveDir:work,loader:'tsx'},bundle:true,format:'esm',target:'es2022',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},write:false}).outputFiles[0].text;
execFileSync(process.execPath,[path.join(web,'node_modules/@tailwindcss/cli/dist/index.mjs'),'-i',path.join(work,'src/styles.css'),'-o',path.join(work,'style.css'),'--minify'],{cwd:work,stdio:'pipe'});
const css=fs.readFileSync(path.join(work,'style.css'));
const server=http.createServer((req,res)=>{const u=new URL(req.url,'http://fixture');if(u.pathname==='/entry.mjs'){res.setHeader('Content-Type','text/javascript');return res.end(js)}if(u.pathname==='/style.css'){res.setHeader('Content-Type','text/css');return res.end(css)}res.setHeader('Content-Type','text/html');res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Invite elsewhere fixture</title><link rel="icon" href="data:,"><link rel="stylesheet" href="/style.css"><div id="root" class="an-root"><div id="app" class="an-app"></div><div id="portals"></div></div><script type="module" src="/entry.mjs"></script>')});
const timings=[],shots=process.env.AGENTNET_SCREENSHOTS;
async function timed(label,act,done){const t0=Date.now();await act();await done();const ms=Date.now()-t0;timings.push(label+' '+ms+'ms');assert.ok(ms<1100,label+' took '+ms+'ms');}
(async()=>{let browser;try{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));browser=await chromium.launch({headless:true,executablePath:process.env.AGENTNET_CHROMIUM||undefined});
 const base='http://127.0.0.1:'+server.address().port+'/';
 for(const width of [1440,390]){
  const page=await browser.newPage({viewport:{width,height:900}}),errors=[];page.on('pageerror',e=>errors.push(String(e)));page.setDefaultTimeout(5000);
  await page.goto(base);await page.locator('textarea[aria-label="Unrelated draft"]').fill('Keep while deciding');
  const join=page.getByRole('button',{name:'Let it join',exact:true}),decline=page.getByRole('button',{name:'Decline',exact:true});
  await join.waitFor();await page.waitForFunction(()=>!document.querySelector('button[disabled]')||[...document.querySelectorAll('button')].some(b=>b.textContent==='Let it join'&&!b.disabled));
  assert.equal(await page.locator('output[aria-label="Needs attention"]').textContent(),'1');
  assert.equal(await page.getByText('Decide there',{exact:false}).count(),0,'read-only on a device that can decide');
  if(shots)await page.screenshot({path:path.join(shots,'invite-elsewhere-'+width+'.png')});
  // Refused: pending at once, then the reason, and the buttons are back.
  await timed('let it join pending '+width,()=>join.click(),()=>page.getByRole('button',{name:'Letting it join…',exact:true}).waitFor());
  assert.deepEqual(await page.evaluate(()=>fixture.writes.map(w=>w.b)),[{pid:'pid-one',accept:true}]);
  await page.evaluate(()=>fixture.finish(0,true));await page.getByText('Invented host refusal').first().waitFor();
  await join.waitFor();assert.equal(await join.isDisabled(),false,'buttons stay disabled after a refusal');
  // Sent: the card leaves Needs attention; nothing claims the agent joined.
  await timed('let it join again pending '+width,()=>join.click(),()=>page.getByRole('button',{name:'Letting it join…',exact:true}).waitFor());
  await page.evaluate(()=>fixture.finish(1));
  await page.getByText('Sent to your other device. Your agent joins once it confirms.').first().waitFor();
  await page.waitForFunction(()=>document.querySelector('output[aria-label="Needs attention"]').textContent==='0');
  assert.equal(await page.getByText('Your agent joined.',{exact:true}).count(),0,'claimed the agent joined');
  assert.equal(await page.locator('textarea[aria-label="Unrelated draft"]').inputValue(),'Keep while deciding');
  if(shots)await page.screenshot({path:path.join(shots,'invite-elsewhere-sent-'+width+'.png')});
  assert.deepEqual(errors,[]);await page.close();
  // The chat's own invitation card: the same decision, from the chat.
  {const page=await browser.newPage({viewport:{width,height:900}}),errors=[];page.on('pageerror',e=>errors.push(String(e)));page.setDefaultTimeout(5000);
   await page.goto(base+'?view=chat');const card=page.getByRole('region',{name:'Invitations waiting for you'});await card.waitFor();
   const join=card.getByRole('button',{name:'Let it join',exact:true});
   if(shots)await page.screenshot({path:path.join(shots,'invite-elsewhere-chat-'+width+'.png')});
   await timed('chat let it join pending '+width,()=>join.click(),()=>page.waitForFunction(()=>[...document.querySelectorAll('button')].some(b=>b.textContent==='Letting it join…'&&b.disabled)));
   assert.deepEqual(await page.evaluate(()=>fixture.writes.map(w=>w.b)),[{pid:'pid-one',accept:true}]);
   await page.evaluate(()=>fixture.finish(0,true));await page.getByText('Invented host refusal').first().waitFor();
   await page.waitForFunction(()=>[...document.querySelectorAll('button')].some(b=>b.textContent==='Let it join'&&!b.disabled));
   await join.click();await page.waitForFunction(()=>fixture.writes.length===2);await page.evaluate(()=>fixture.finish(1));
   await page.getByText('Sent to your other device.',{exact:false}).first().waitFor();
   await card.waitFor({state:'detached'});
   assert.equal(await page.getByText('joined — it sees only',{exact:false}).count(),0,'claimed the agent joined');
   assert.deepEqual(errors,[]);await page.close();}
 }
 console.log('Invite decided from another own device PASS: '+timings.join(', '));
}finally{if(browser)await browser.close();server.close();fs.rmSync(work,{recursive:true,force:true});}})().catch(e=>{console.error(e);process.exit(1)});
