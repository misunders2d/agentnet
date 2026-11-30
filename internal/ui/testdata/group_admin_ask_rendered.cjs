// Owner decision A (2026-11-30): a member of a group whose admins are all gone
// asks a relay admin, and a relay admin answers on Approvals. Actual Store,
// RoomPanel and OksView, trusted clicks, held and refused writes, invented data.
// Local feedback never grants a role: the group stays as it was until a newer
// signed state arrives.
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http');
const {execFileSync}=require('node:child_process'),{chromium}=require(process.env.AGENTNET_PLAYWRIGHT);
const web=path.resolve(__dirname,'../web'),work=fs.mkdtempSync(path.join(os.tmpdir(),'agentnet-group-admin-ask-'));
const entry=`
import React from 'react';import {createRoot} from 'react-dom/client';
import {Store,useStore} from './src/store';import {StoreContext} from './src/context';import {OwnedContext} from './src/owned';
import {RoomPanel,RoomSheet} from './src/features/RoomPanel';import {GroupChanges} from './src/features/GroupAdmin';import {OksView,needsYouCount} from './src/features/Approvals';
const root=document.getElementById('root'),app=document.getElementById('app'),portals=document.getElementById('portals');
const view=new URL(location.href).searchParams.get('view');
const self={person:'self',label:'Fixture member',address:'self/laptop',state:'self',admin:false},gone={person:'gone',label:'Departed admin',address:'gone/laptop',state:'pinned',admin:true};
const group={seq:1,id:'group-one',kind:'group',title:'Fixture group',role:'member',members:[self,gone],peer:gone,created:'2026-01-01T00:00:00Z',messages:[],agents:[],guests:[],no_admin:view!=='live'};
const ask={conv:'group-two',bootstrap:'boot-two',person:{person:'asker',label:'Fixture asker',email:'asker@example.invalid',address:'asker/phone',state:'pinned'},returning:false,created:'2026-01-02T00:00:00Z'};
const overview={seq:1,version:'fixture',role:'person',groups:true,me:{address:self.address},person:{...self,devices:[]},people:[gone],dms:[group],threads:[],needs_you:[],group_admin_asks:view==='review'?[ask]:[]};
const f=window.fixture={writes:[],decisions:[],reads:0,group,overview};
const host={platform:'daemon',workspace:{id:'group-admin-ask',state:'enrolled'},listen(){return()=>{}},async api(p,b){
 if(p.startsWith('/api/overview'))return structuredClone(overview);
 if(p.startsWith('/api/dm?')){f.reads++;return structuredClone(group)}
 if(p==='/api/groups/manage')return new Promise((resolve,reject)=>f.writes.push({b,resolve,reject}));
 if(p==='/api/groups/admin-requests')return new Promise((resolve,reject)=>f.decisions.push({b,resolve,reject}));
 if(p.startsWith('/api/agents'))return {agents:[]};if(p.startsWith('/api/typing'))return {typists:[]};return {};
}};
const store=new Store(host);f.store=store;
f.finish=(list,index,fail=false)=>{const w=f[list][index];if(fail){w.reject(Error('Invented relay refusal'));return;}if(list==='decisions'){overview.group_admin_asks=[];overview.seq++;w.resolve({recorded:true});}else w.resolve({queued:false});};
f.appointed=async()=>{group.members=[{...self,admin:true},gone];group.no_admin=false;group.seq++;overview.seq++;await store.refetch()};
function App(){const s=useStore(store,s=>s);return <><button onClick={()=>store.setPanel(true)}>Open members</button><output aria-label="Needs attention">{needsYouCount(s.overview)}</output><h1>{s.dm?.title||'Chats'}</h1><GroupChanges/><textarea aria-label="Unrelated draft"/>{view==='review'?<OksView/>:<><RoomPanel/><RoomSheet/></>}</>}
await store.start();if(view==='review')store.showTab('oks');else await store.openChat({kind:'dm',id:'group-one'});
createRoot(app).render(<OwnedContext.Provider value={{root,app,portals}}><StoreContext.Provider value={store}><App/></StoreContext.Provider></OwnedContext.Provider>);
`;
const aliases={'optimistic.mjs':'static/optimistic.mjs','pictures.mjs':'static/pictures.mjs','person-topics.mjs':'skins/shared/person-topics.mjs','reaction-preferences.mjs':'skins/shared/reaction-preferences.mjs','collective-mentions.mjs':'skins/shared/collective-mentions.mjs','drive-space.mjs':'skins/shared/drivespace.mjs','drive-setup.mjs':'skins/shared/drivespace-setup.mjs'};
fs.cpSync(path.join(web,'src'),path.join(work,'src'),{recursive:true});
for(const [a,b] of Object.entries(aliases))fs.copyFileSync(path.resolve(web,'../',b),path.join(work,'src',a));
fs.symlinkSync(path.join(web,'node_modules'),path.join(work,'node_modules'),'dir');
const js=require(path.join(web,'node_modules/esbuild')).buildSync({stdin:{contents:entry,resolveDir:work,loader:'tsx'},bundle:true,format:'esm',target:'es2022',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},write:false}).outputFiles[0].text;
execFileSync(process.execPath,[path.join(web,'node_modules/@tailwindcss/cli/dist/index.mjs'),'-i',path.join(work,'src/styles.css'),'-o',path.join(work,'style.css'),'--minify'],{cwd:work,stdio:'pipe'});
const css=fs.readFileSync(path.join(work,'style.css'));
const server=http.createServer((req,res)=>{const u=new URL(req.url,'http://fixture');if(u.pathname==='/entry.mjs'){res.setHeader('Content-Type','text/javascript');return res.end(js)}if(u.pathname==='/style.css'){res.setHeader('Content-Type','text/css');return res.end(css)}res.setHeader('Content-Type','text/html');res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Group admin fixture</title><link rel="icon" href="data:,"><link rel="stylesheet" href="/style.css"><div id="root" class="an-root"><div id="app" class="an-app"></div><div id="portals"></div></div><script type="module" src="/entry.mjs"></script>')});
const timings=[],shots=process.env.AGENTNET_SCREENSHOTS;
async function timed(label,act,done){const t0=Date.now();await act();await done();const ms=Date.now()-t0;timings.push(label+' '+ms+'ms');assert.ok(ms<1100,label+' took '+ms+'ms');}
(async()=>{let browser;try{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));browser=await chromium.launch({headless:true,executablePath:process.env.AGENTNET_CHROMIUM||undefined});
 const base='http://127.0.0.1:'+server.address().port+'/';
 for(const width of [1440,390]){
  const open=async(page)=>{const panel=width===390?page.getByRole('dialog',{name:'In this chat',exact:true}):page.getByRole('complementary',{name:'In this chat'});await page.getByRole('button',{name:'Open members',exact:true}).click();await panel.waitFor();return panel;};
  // A group with a working admin offers no request.
  {const page=await browser.newPage({viewport:{width,height:900}}),errors=[];page.on('pageerror',e=>errors.push(String(e)));page.setDefaultTimeout(5000);
   await page.goto(base+'?view=live');const panel=await open(page);await panel.getByRole('button',{name:'Leave group…',exact:true}).waitFor();
   assert.equal(await panel.getByRole('button',{name:'Ask relay admin…',exact:true}).count(),0,'asked over a working admin');
   assert.deepEqual(errors,[]);await page.close();}
  // Ask: pending at once, refusal says why, Try again, then "Asked".
  {const page=await browser.newPage({viewport:{width,height:900}}),errors=[];page.on('pageerror',e=>errors.push(String(e)));page.setDefaultTimeout(5000);
   await page.goto(base+'?view=ask');await page.getByRole('textbox',{name:'Unrelated draft'}).fill('Keep while asking');let panel=await open(page);
   await panel.getByText('This group has no admin: each one deleted their account or lost all their devices.',{exact:true}).waitFor();
   assert.equal(await panel.getByRole('button',{name:'Rename group…',exact:true}).count(),0,'a member can rename');
   if(shots)await page.screenshot({path:path.join(shots,'group-no-admin-'+width+'.png')});
   const sheet=page.getByRole('dialog',{name:'Ask to become “Fixture group”’s admin?'});
   await timed('ask sheet opens '+width,()=>panel.getByRole('button',{name:'Ask relay admin…',exact:true}).click(),()=>sheet.waitFor());
   await timed('asking shown '+width,()=>sheet.getByRole('button',{name:'Ask relay admin',exact:true}).click(),()=>page.getByRole('status').filter({hasText:'Asking a relay admin…'}).first().waitFor());
   assert.deepEqual(await page.evaluate(()=>fixture.writes.map(w=>w.b)),[{conv:'group-one',action:'ask-admin'}]);
   assert.equal(await page.evaluate(()=>fixture.store.get().views['group-one'].members.find(m=>m.person==='self').admin),false,'asking granted admin');
   await page.evaluate(()=>fixture.finish('writes',0,true));await page.getByRole('alert').filter({hasText:'Invented relay refusal'}).first().waitFor();
   await page.getByRole('button',{name:'Try group change again',exact:true}).first().click();await page.waitForFunction(()=>fixture.writes.length===2);
   await page.evaluate(()=>fixture.finish('writes',1));await page.getByRole('status').filter({hasText:'Asked. You become admin once a relay admin says yes.'}).first().waitFor();
   if(shots)await page.screenshot({path:path.join(shots,'group-admin-asked-'+width+'.png')});
   // The appointment arrives as a newer signed state: the card leaves and Rename appears.
   await page.evaluate(()=>fixture.appointed());await page.getByRole('region',{name:'Group changes',exact:true}).waitFor({state:'hidden'});
   if(width===390&&!(await panel.isVisible()))panel=await open(page);
   await panel.getByRole('button',{name:'Rename group…',exact:true}).waitFor();
   assert.equal(await page.locator('textarea[aria-label="Unrelated draft"]').inputValue(),'Keep while asking');
   assert.deepEqual(errors,[]);await page.close();}
  // Relay admin: Decline hides the card at once and restores it on refusal;
  // Make admin asks to confirm, then hides it until the relay records it.
  {const page=await browser.newPage({viewport:{width,height:900}}),errors=[];page.on('pageerror',e=>errors.push(String(e)));page.setDefaultTimeout(5000);
   await page.goto(base+'?view=review');const title=page.getByText('Fixture asker asks to become a group’s admin',{exact:true});await title.waitFor();
   assert.equal(await page.getByRole('status',{name:'Needs attention'}).or(page.locator('output[aria-label="Needs attention"]')).first().textContent(),'1');
   if(shots)await page.screenshot({path:path.join(shots,'group-admin-review-'+width+'.png')});
   await timed('decline hides '+width,()=>page.getByRole('button',{name:'Decline',exact:true}).click(),()=>title.waitFor({state:'hidden'}));
   await page.evaluate(()=>fixture.finish('decisions',0,true));await page.getByRole('alert').filter({hasText:'Invented relay refusal'}).waitFor();await title.waitFor();
   const confirm=page.getByRole('dialog',{name:'Make Fixture asker the group’s admin?'});
   await timed('confirm opens '+width,()=>page.getByRole('button',{name:'Make admin',exact:true}).click(),()=>confirm.waitFor());
   await confirm.getByRole('button',{name:'Details'}).click();await confirm.getByText('asker@example.invalid',{exact:true}).waitFor();
   await timed('approve hides '+width,()=>confirm.getByRole('button',{name:'Make admin',exact:true}).click(),()=>title.waitFor({state:'hidden'}));
   assert.deepEqual(await page.evaluate(()=>fixture.decisions.map(d=>d.b)),[{conv:'group-two',bootstrap:'boot-two',person:'asker',approve:false},{conv:'group-two',bootstrap:'boot-two',person:'asker',approve:true}]);
   await page.evaluate(()=>fixture.finish('decisions',1));await page.waitForFunction(()=>document.querySelector('output[aria-label="Needs attention"]').textContent==='0');
   assert.equal(await title.count(),0,'the decided request came back');
   assert.deepEqual(errors,[]);await page.close();}
 }
 console.log('GroupAdminAsk PASS '+timings.join(', '));
}finally{await browser?.close();await new Promise(r=>server.close(r));fs.rmSync(work,{recursive:true,force:true})}})().catch(e=>{console.error(e.stack||e);process.exitCode=1});
