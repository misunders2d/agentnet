// Actual Store, conversation Header, Agents tab and Toasts: a chat's mute and
// an agent's "Use as default" change on screen at input, before a held write
// answers; a failure restores the current state and says so; duplicate input
// sends nothing extra; a stale or newer overview never resurrects an old
// state. Invented data only. Timings are trusted input to DOM.
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http');
const {execFileSync}=require('node:child_process'),{chromium}=require(process.env.AGENTNET_PLAYWRIGHT||'playwright-core');
const web=path.resolve(__dirname,'../web'),work=fs.mkdtempSync(path.join(os.tmpdir(),'agentnet-instant-'));
const shots=process.env.AGENTNET_SCREENSHOTS;
const entry=`
import React,{useState} from 'react';import {createRoot} from 'react-dom/client';
import {Store,useStore} from './src/store';import {StoreContext} from './src/context';import {OwnedContext} from './src/owned';
import {Conversation} from './src/features/Conversation';import {Header} from './src/features/Conversation.header';import {UnreadReview} from './src/features/Approvals.unread';import {AgentsView} from './src/features/AgentsView';import {Toasts} from './src/features/Status';
const root=document.getElementById('root'),app=document.getElementById('app'),portals=document.getElementById('portals');
root.dataset.theme=matchMedia('(prefers-color-scheme:dark)').matches?'dark':'light';
const conv='d'.repeat(64),person=(id,label,address)=>({person:id,label,address,state:'pinned',devices:[{address}]});
const f=window.fixture={calls:[],mutes:[],hold:false,fail:false,held:[],stale:false,def:'a1',seq:1,holdDM:false,failDM:false,dmHeld:[]};
const overview=()=>({seq:f.seq,version:'fixture',unread_total:1,me:{address:'bea/laptop',fingerprint:'bea-key'},
 notify:{available:true,native:true,enabled:true,pending:false,mutes:f.stale?[]:[...f.mutes],allowed:[]},
 person:{person:'bea',label:'Bea',address:'bea/laptop',state:'self',devices:[{address:'bea/laptop'}],agents:[]},
 people:[person('dan','Dan','dan/laptop')],dms:[{id:conv,peer:person('dan','Dan','dan/laptop'),last_at:'2026-12-19T10:00:00Z'}],threads:[],needs_you:[]});
const msg='e'.repeat(32),dm={seq:1,id:conv,kind:'dm',peer:person('dan','Dan','dan/laptop'),agents:[],guests:[],messages:[{id:msg,lid:msg,dir:'in',from:'dan/laptop',claimed_key:'dan-key',kind:'message',body:'Unread hello',at:'2026-12-19T10:00:00Z',can:[],reactions:[]}]};
const unreadRow={key:'k1',kind:'chat',conv,id:msg,lid:msg,author:'dan-key',dir:'in',at:'2026-12-19T10:00:00Z',label:'Dan',preview:'Unread hello'};
const rec=(id,label,harness)=>({v:1,id,host:'bea/laptop',host_key:'bea-key',label,ts:1,harness});
const catalog=()=>({host:'bea/laptop',local:true,harnesses:[{name:'claude',found:true},{name:'codex',found:true}],
 agents:[{record:rec('a1','Claude here','claude'),enabled:f.off!=='a1',default:f.def==='a1',responder:{harness:'claude',ready:true,dir:'/work'}},
  {record:rec('a2','Codex here','codex'),enabled:f.off!=='a2',default:f.def==='a2',responder:{harness:'codex',ready:true,dir:'/work'}}]});
const responder=()=>({agent_id:f.def,chosen:true,manual:false,harness:f.def==='a1'?'claude':'codex',dir:'/work',harnesses:[]});
const write=async(p,b,apply)=>{f.calls.push({p,b:structuredClone(b)});if(f.hold)await new Promise(r=>f.held.push(r));if(f.fail||f.failOne){f.failOne=false;throw Error('Invented relay refusal');}apply();f.seq++;};
const host={platform:'daemon',workspace:{id:'quick',state:'enrolled'},listen(){return()=>{}},async api(p,b){
 if(p.startsWith('/api/overview')){if(f.failOverview)throw Error('Invented overview outage');return overview();}
 if(p.startsWith('/api/dm?')){const v=structuredClone(dm);if(f.holdDM)await new Promise(r=>f.dmHeld.push(r));if(f.failDM)throw Error('Invented read failure');return v;}
 if(p.startsWith('/api/unread'))return {seq:f.seq,rows:[structuredClone(unreadRow)],total:1};
 if(p==='/api/notify/mute'){await write(p,b,()=>{f.mutes=b.muted?[...new Set([...f.mutes,b.conv])]:f.mutes.filter(x=>x!==b.conv);});return {note:'Saved.'};}
 if(p==='/api/responder'&&b){await write(p,b,()=>{f.def=b.agent_id;});return responder();}
 if(p==='/api/agents'&&b?.action==='disable'){
  await write(p,b,()=>{f.off=b.id;});
  return {saved:true,published:true,agent:catalog().agents.find(a=>a.record.id===b.id)};
 }
 if(f.failAgents&&(p==='/api/responder'||p.startsWith('/api/agents')))throw Error('Invented agents outage');
 if(p==='/api/responder')return responder();
 if(p.startsWith('/api/agents'))return catalog();
 if(p.startsWith('/api/typing'))return {entries:[]};return {};
}};
const store=new Store(host);f.store=store;f.release=()=>{f.hold=false;for(const r of f.held.splice(0))r();};f.releaseDM=()=>{f.holdDM=false;for(const r of f.dmHeld.splice(0))r();};
function App(){const verifying=useStore(store,s=>s.verifying&&s.open),o=useStore(store,s=>s.overview),view=useStore(store,s=>s.dm),[n,setN]=useState(0),[tab,setTab]=useState('chat');
 const ctx={conv,dm:view,thread:null,overview:o,names:{},canReply:true};
 return <div className="flex h-full flex-col"><nav className="flex gap-2 p-2"><button onClick={()=>setN(n+1)}>Unrelated {n}</button><button onClick={()=>setTab(tab==='chat'?'agents':'chat')}>Show {tab==='chat'?'agents':'chat'}</button><button onClick={()=>setTab('review')}>Show review</button><span data-store-tab>{useStore(store,s=>s.tab)}</span></nav>
 {verifying?<Conversation o={verifying}/>:tab==='chat'?(view&&<Header ctx={ctx} wide={matchMedia('(min-width: 768px)').matches} helpers={[]} canInvite={false}/>):tab==='review'?<UnreadReview/>:<AgentsView/>}<Toasts/></div>;}
await store.start();await store.open({kind:'dm',id:conv});
createRoot(app).render(<OwnedContext.Provider value={{root,app,portals}}><StoreContext.Provider value={store}><App/></StoreContext.Provider></OwnedContext.Provider>);
window.fixture.ready=true;
`;
const aliases={'optimistic.mjs':'static/optimistic.mjs','pictures.mjs':'static/pictures.mjs','person-topics.mjs':'skins/shared/person-topics.mjs','reaction-preferences.mjs':'skins/shared/reaction-preferences.mjs','collective-mentions.mjs':'skins/shared/collective-mentions.mjs','drive-space.mjs':'skins/shared/drivespace.mjs','drive-setup.mjs':'skins/shared/drivespace-setup.mjs'};
fs.cpSync(path.join(web,'src'),path.join(work,'src'),{recursive:true});
// AGENTNET_INSTANT_OVERLAY: a built-in skin's overlay (skins/office/overlay) checked on the same flows.
if(process.env.AGENTNET_INSTANT_OVERLAY)fs.cpSync(process.env.AGENTNET_INSTANT_OVERLAY,path.join(work,'src','skin'),{recursive:true,filter:file=>path.basename(file)!=='fonts'});
for(const [a,b] of Object.entries(aliases))fs.copyFileSync(path.resolve(web,'../',b),path.join(work,'src',a));
fs.symlinkSync(path.join(web,'node_modules'),path.join(work,'node_modules'),process.platform==='win32'?'junction':'dir');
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
  const head=page.locator('[data-part="conversation-head"]'),more=head.getByRole('button',{name:'More'});
  const menuItem=name=>page.getByRole('menuitem',{name});
  await page.evaluate(()=>{fixture.calls=[];fixture.mutes=[];fixture.def='a1';});await page.evaluate(()=>fixture.store.refetch());
  if(process.env.AGENTNET_INSTANT_ONLY!=='default'){
  // Mute, held: the header says so at once, the menu flips, other controls respond, a stale overview cannot undo it.
  await page.evaluate(()=>{fixture.hold=true;});
  await more.click();
  await timed('mute shown',()=>menuItem('Mute notifications').click(),()=>head.getByText('Muting…',{exact:true}).waitFor());
  await more.click();await menuItem('Turn notifications on').waitFor();await page.keyboard.press('Escape');
  await page.evaluate(()=>{fixture.stale=true;return fixture.store.refetch();});
  await head.getByText('Muting…',{exact:true}).waitFor();
  await timed('unrelated while mute held',()=>page.getByRole('button',{name:/^Unrelated/}).click(),()=>page.getByRole('button',{name:/^Unrelated [1-9]/}).waitFor());
  if(shots)await page.screenshot({path:path.join(shots,'mute-pending-'+width+'.png')});
  await page.evaluate(()=>{fixture.stale=false;fixture.failOverview=true;fixture.release();});
  await page.getByText('This chat won’t notify you',{exact:true}).waitFor();
  await head.getByText('Muted',{exact:true}).waitFor();
  assert.deepEqual(await calls(page),['/api/notify/mute {"conv":"'+'d'.repeat(64)+'","muted":true}']);
  if(shots)await page.screenshot({path:path.join(shots,'mute-confirmed-'+width+'.png')});
  await page.evaluate(()=>{fixture.failOverview=false;});
  // Quick inverse while held: one request at a time, in order, ending unmuted.
  await page.evaluate(()=>{fixture.calls=[];fixture.hold=true;});
  await more.click();
  await timed('unmute shown',()=>menuItem('Turn notifications on').click(),()=>head.getByText('Unmuting…',{exact:true}).waitFor());
  await more.click();await menuItem('Mute notifications').click();await head.getByText('Muting…',{exact:true}).waitFor();
  await more.click();await menuItem('Turn notifications on').click();await head.getByText('Unmuting…',{exact:true}).waitFor();
  assert.equal((await calls(page)).length,1,'one mute request in flight per chat');
  await page.evaluate(()=>fixture.release());
  await head.getByText('Muted',{exact:true}).waitFor({state:'detached'});
  await page.waitForFunction(()=>fixture.calls.length>=1&&fixture.held.length===0&&fixture.mutes.length===0&&fixture.store.state.muteChanges&&!Object.keys(fixture.store.state.muteChanges).length);
  const order=(await calls(page)).map(c=>JSON.parse(c.slice(c.indexOf('{'))).muted);
  assert.equal(order.at(-1),false,'last request is the latest choice: '+order);
  for(let i=1;i<order.length;i++)assert.notEqual(order[i],order[i-1],'no repeated request: '+order);
  assert.ok(!await head.getByText(/Muting…|Unmuting…|Muted/).count(),'header unmuted');
  // A refusal while a later inverse is pending never discards that choice.
  await page.evaluate(()=>{fixture.calls=[];fixture.hold=true;fixture.failOne=true;});
  await more.click();await menuItem('Mute notifications').click();
  await more.click();await menuItem('Turn notifications on').click();
  await head.getByText('Unmuting…',{exact:true}).waitFor();
  await page.evaluate(()=>fixture.release());
  await page.waitForFunction(()=>!Object.keys(fixture.store.state.muteChanges).length);
  assert.deepEqual(await page.evaluate(()=>fixture.calls.map(c=>c.b.muted)),[true,false]);
  assert.equal(await page.getByText(/Could not mute this chat/).count(),0);
  // Failure: shown at once, then restored with the reason.
  await page.evaluate(()=>{fixture.calls=[];fixture.fail=true;fixture.hold=true;});
  await more.click();
  await timed('mute shown before failure',()=>menuItem('Mute notifications').click(),()=>head.getByText('Muting…',{exact:true}).waitFor());
  await page.evaluate(()=>fixture.release());
  await timed('failure restored',async()=>{},()=>page.getByText('Could not mute this chat: Invented relay refusal',{exact:true}).waitFor());
  assert.ok(!await head.getByText(/Muting…|Muted/).count(),'failure restores unmuted header');
  await more.click();await menuItem('Mute notifications').waitFor();await page.keyboard.press('Escape');
  await page.evaluate(()=>{fixture.fail=false;});
  // A newer synchronized mute from another device shows when nothing is pending.
  await page.evaluate(()=>{fixture.mutes=['d'.repeat(64)];fixture.seq++;return fixture.store.refetch();});
  await head.getByText('Muted',{exact:true}).waitFor();
  await page.evaluate(()=>{fixture.mutes=[];fixture.seq++;return fixture.store.refetch();});
  await head.getByText('Muted',{exact:true}).waitFor({state:'detached'});

  }
  const clearToasts=()=>page.evaluate(()=>{for(const t of fixture.store.state.toasts)fixture.store.dismissToast(t.id);});
  await clearToasts();
  // Use as default, held: the Default tag moves at once; buttons can't send twice.
  await page.getByRole('button',{name:'Show agents'}).click();
  const card=label=>page.locator('article').filter({hasText:label});
  await card('Codex here').getByRole('button',{name:'Use as default'}).waitFor();
  await page.evaluate(()=>{fixture.calls=[];fixture.hold=true;});
  await timed('default shown',()=>card('Codex here').getByRole('button',{name:'Use as default'}).click(),()=>card('Codex here').getByText('Default',{exact:true}).waitFor());
  assert.ok(!await card('Claude here').getByText('Default',{exact:true}).count(),'old default tag leaves at once');
  assert.ok(!await page.getByRole('button',{name:'Use as default'}).count()||await page.getByRole('button',{name:'Use as default'}).isDisabled(),'no second default request while saving');
  await page.getByText('Saving Codex here…',{exact:true}).waitFor();
  if(shots)await page.screenshot({path:path.join(shots,'default-pending-'+width+'.png')});
  const roundTrip=async()=>{
    await page.getByRole('button',{name:'Show chat'}).click();
    await page.getByRole('button',{name:'Show agents'}).click();
    await card('Codex here').getByText('Default',{exact:true}).waitFor();
  };
  await roundTrip();
  await card('Codex here').getByText('Saving…',{exact:true}).waitFor();
  await page.evaluate(()=>{fixture.failAgents=true;fixture.release();});
  await page.getByText('Codex here answers requests that don’t name an agent.',{exact:true}).waitFor();
  await page.getByText('Codex · Laptop',{exact:true}).waitFor();
  await roundTrip();
  await page.getByText('Codex · Laptop',{exact:true}).waitFor();
  await page.evaluate(()=>{fixture.failAgents=false;});
  assert.deepEqual((await calls(page)).length,1);
  // Failure: the tag goes back with the reason.
  await page.evaluate(()=>{fixture.calls=[];fixture.fail=true;fixture.hold=true;});
  await timed('default shown before failure',()=>card('Claude here').getByRole('button',{name:'Use as default'}).click(),()=>card('Claude here').getByText('Default',{exact:true}).waitFor());
  await page.evaluate(()=>fixture.release());
  await page.getByText('Invented relay refusal',{exact:true}).waitFor();
  await card('Codex here').getByText('Default',{exact:true}).waitFor();
  await card('Claude here').getByRole('button',{name:'Use as default'}).waitFor();
  await page.evaluate(()=>{fixture.fail=false;});

  // Two different agents can be turned off without losing either pending
  // choice. A refusal only returns its own row to the confirmed state.
  await clearToasts();
  await page.evaluate(()=>{fixture.calls=[];fixture.hold=true;});
  const turningOff=label=>card(label).getByText('Turning off…',{exact:true});
  for(const label of ['Codex here','Claude here']){
    await card(label).getByRole('switch').click();
    await timed('turn off '+label,()=>page.getByRole('button',{name:'Turn off',exact:true}).click(),()=>turningOff(label).waitFor());
    assert(await card(label).getByRole('switch').isDisabled());
    assert.equal(await card(label).getByRole('switch').getAttribute('aria-checked'),'true');
  }
  await roundTrip();
  await turningOff('Codex here').waitFor();
  await turningOff('Claude here').waitFor();
  assert(await card('Claude here').getByRole('button',{name:'Use as default'}).isDisabled());
  assert.deepEqual(await page.evaluate(()=>fixture.calls.map(c=>[c.b.action,c.b.id])),[['disable','a2'],['disable','a1']]);
  await page.evaluate(()=>{fixture.failOne=true;fixture.held.shift()();});
  await page.getByText('Invented relay refusal',{exact:true}).waitFor();
  assert.equal(await turningOff('Codex here').count(),0);
  assert(await card('Codex here').getByRole('switch').isEnabled());
  assert.equal(await card('Codex here').getByRole('switch').getAttribute('aria-checked'),'true');
  await turningOff('Claude here').waitFor();
  await page.evaluate(()=>fixture.release());
  await turningOff('Claude here').waitFor({state:'detached'});
  await page.getByText('Claude here is off.',{exact:true}).waitFor();
  assert.equal((await calls(page)).length,2);

  await clearToasts();
  // This isolated unread-row caller tests the kit's exact landing contract.
  // Requests no longer mounts this row. A stale copy must stay hidden and unread.
  await page.getByRole('button',{name:'Show review'}).click();
  const row=page.locator('[data-unread-key="k1"] button');await row.waitFor();
  const opening=page.locator('section[aria-busy=true]').getByText('Dan',{exact:true});
  await page.evaluate(()=>{fixture.store.showTab('oks');fixture.holdDM=true;fixture.failDM=true;});
  await timed('unread destination shown',()=>row.click(),()=>opening.waitFor());
  assert.equal(await page.locator('[data-store-tab]').textContent(),'chats');
  assert.equal(await page.getByText('Unread hello',{exact:true}).count(),0);
  const unrelated=page.getByRole('button',{name:/^Unrelated/});
  const nextCount=Number((await unrelated.textContent()).split(' ')[1])+1;
  await timed('unrelated while unread held',()=>unrelated.click(),()=>page.getByRole('button',{name:'Unrelated '+nextCount,exact:true}).waitFor());
  if(shots)await page.screenshot({path:path.join(shots,'review-pending-'+width+'.png')});
  await page.evaluate(()=>fixture.releaseDM());
  await page.getByText('Invented read failure',{exact:true}).waitFor();
  await row.waitFor();
  assert.equal(await page.locator('[data-store-tab]').textContent(),'oks','failure restores Review');
  await page.evaluate(()=>{fixture.holdDM=true;fixture.failDM=false;});
  await row.click();await opening.waitFor();
  await page.evaluate(()=>{fixture.store.close();fixture.releaseDM();});
  await row.waitFor();
  assert.equal(await page.locator('[data-store-tab]').textContent(),'oks','Back cancels a slow read');
  await page.evaluate(()=>{fixture.holdDM=true;});
  await row.click();await opening.waitFor();
  await page.evaluate(()=>fixture.releaseDM());
  await page.waitForFunction(()=>fixture.store.state.open?.focus==='e'.repeat(32));
  assert.equal(await page.locator('[data-store-tab]').textContent(),'chats');
  await page.evaluate(()=>{fixture.store.close();fixture.holdDM=true;void fixture.store.openLinkTarget('d'.repeat(64),'topic',{topic:'main'});});
  await opening.waitFor();
  await page.evaluate(()=>{fixture.store.showTab('settings');fixture.releaseDM();});
  await opening.waitFor({state:'detached'});
  assert.equal(await page.locator('[data-store-tab]').textContent(),'settings','stale link cannot steal focus');
  assert.deepEqual(errors,[]);await page.close();
 }
 console.log('Instant feedback PASS '+timings.join(', '));
}finally{if(browser)await browser.close();server.close();fs.rmSync(work,{recursive:true,force:true});}})().catch(e=>{console.error(e);process.exit(1);});
