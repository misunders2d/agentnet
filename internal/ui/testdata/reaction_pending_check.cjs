// Real Store + reaction components, private source bundle and synthetic host.
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http');
const {createRequire}=require('node:module'),{execFileSync}=require('node:child_process');
const webDir=path.resolve(__dirname,'../web'),web=createRequire(path.join(webDir,'package.json'));
const {chromium}=require(process.env.AGENTNET_PLAYWRIGHT||'playwright');
const work=fs.mkdtempSync(path.join(os.tmpdir(),'agentnet-reaction-pending-'));
const entry=`
import React from'react';import{createRoot}from'react-dom/client';
import{Store,useStore}from'./src/store';import{StoreContext}from'./src/context';import{OwnedContext}from'./src/owned';import{Reactions,useReact}from'./src/features/Message.reactions';
import{loadEmojiFont}from'./src/features/Emoji';
const root=document.getElementById('root'),app=document.getElementById('app'),portals=document.getElementById('portals');
loadEmojiFont('daemon');
const conv='c'.repeat(64),id='a'.repeat(32),person='linked-person';let kind='dm',store,overview,view,listeners=new Set();
const peer={id:'peer',label:'Peer'},agent={id:'assistant',label:'Agent',assistant:true,pid:'agent-pid',agent_id:'named-agent'};
const f=window.fixture={calls:[],reads:[],timings:{},holdNextRead:false,heldReads:[],failRead:false};
f.reset=(mode='dm',mine=false)=>{store?.stop();listeners=new Set();kind=mode;overview={seq:1,me:{address:'self/phone'},person:{person,label:'Me',address:'self/desk',devices:[{address:'self/phone'}]},people:[],needs_you:[],reminders:[]};
 const m={id,lid:'b'.repeat(32),dir:'in',from:'peer/desk',kind:'message',at:new Date().toISOString(),body:'Chosen exact message',can:['react'],reactions:[{emoji:'👍',mine,by:[peer,agent,...(mine?[{id:mode==='thread'?'self/phone':person,label:'Me'}]:[])]}],...(mode==='thread'?{author:{label:'Peer',about:'Fixture'}}:{})};
 view={id:conv,kind:mode==='group'?'group':'dm',peer:{person:'peer',address:'peer/desk',label:'Peer'},messages:[m],agents:[],guests:[],topics:[],can_send:true,key:{pinned:'key'}};
 f.generation=(f.generation||0)+1;f.active=0;f.calls=[];f.reads=[];f.timings={};f.holdNextRead=false;f.heldReads=[];f.failRead=false;
 const host={version:1,platform:'daemon',workspace:{id:'fixture-'+mode},listen(fn){listeners.add(fn);return()=>listeners.delete(fn)},async api(p,b){
  if(p==='/api/message/react')return new Promise((resolve,reject)=>{f.calls.push({body:structuredClone(b),start:performance.now(),resolve,reject});});
  if(p.startsWith('/api/dm?')||p.startsWith('/api/thread?')){const snapshot=structuredClone(view);f.reads.push({at:performance.now(),snapshot});if(f.holdNextRead){f.holdNextRead=false;await new Promise(r=>f.heldReads.push(r));}if(f.failRead)throw Error('History unavailable');return snapshot;}
  if(p.startsWith('/api/overview'))return structuredClone(overview);if(p.startsWith('/api/typing'))return{entries:[]};if(p.startsWith('/api/agents'))return{agents:[]};return{};
 }};
 store=new Store(host);f.store=store;store.set({open:{kind:mode==='thread'?'thread':'dm',id:conv},pending:null,dm:mode==='thread'?null:structuredClone(view),thread:mode==='thread'?structuredClone(view):null,views:{[conv]:structuredClone(view)},overview,conn:'live'});store.listen();return store;};
f.finish=(n,fail=false,push=true)=>{const call=f.calls[n];if(!call)throw Error('No pending request '+n);if(fail){call.reject(Error('Reaction could not be stored. Try again when connected.'));return;}
 const m=view.messages.find(m=>m.id===call.body.id&&m.dir===call.body.dir);if(!m)throw Error('Wrong exact target');const self=kind==='thread'?'self/phone':person;
 let r=m.reactions.find(r=>r.emoji===call.body.emoji);if(!r){r={emoji:call.body.emoji,mine:false,by:[]};m.reactions.push(r);}r.by=r.by.filter(b=>b.assistant||b.id!==self);r.mine=!call.body.remove;if(r.mine)r.by.push({id:self,label:'Me'});m.reactions=m.reactions.filter(r=>r.by.length);call.durable=performance.now();f.timings.durable=call.durable;call.resolve({note:'Stored'});if(push)f.emit();};
f.emit=()=>{for(const fn of listeners)fn({type:'change',seq:++overview.seq});};
f.peer=()=>{const r=view.messages[0].reactions.find(r=>r.emoji==='👍');r.by.push({id:'other-peer',label:'Other peer'});f.emit();};
f.linkedRemove=()=>{const r=view.messages[0].reactions.find(r=>r.emoji==='👍');r.mine=false;r.by=r.by.filter(b=>b.assistant||b.id!==person);};
f.stale=()=>{f.holdNextRead=true;void store.refreshOpen();};
f.releaseReads=()=>{for(const r of f.heldReads.splice(0))r();};
f.choose=(emoji='👍',remove=false)=>store.react({...(kind==='thread'?{}:{conv}),id,dir:'in',emoji,remove});
f.other=()=>{const o={kind:kind==='thread'?'thread':'dm',id:'d'.repeat(64)},v={...structuredClone(view),id:o.id};store.set({open:o,pending:null,dm:kind==='thread'?null:v,thread:kind==='thread'?v:null,views:{...store.get().views,[o.id]:v}});};
f.deleted=()=>{view.messages[0].deleted=true;f.emit();};
f.back=()=>{const o={kind:kind==='thread'?'thread':'dm',id:conv};store.set({open:o,pending:null,dm:kind==='thread'?null:structuredClone(view),thread:kind==='thread'?structuredClone(view):null,views:{...store.get().views,[conv]:structuredClone(view)}});};
f.sameView=()=>store.refreshOpen();
f.grouped=async()=>{view.messages.push({...structuredClone(view.messages[0]),id:'e'.repeat(32)});await store.refreshOpen();f.active=1;f.render();};
f.reset();
function Panel(){const dm=useStore(store,s=>s.dm),thread=useStore(store,s=>s.thread),m=(dm||thread).messages[f.active||0],ctx={conv:(dm||thread).id,dm,thread,overview,canReply:true,names:{}};const react=useReact(m,ctx);return <div data-workspace={store.host.workspace.id} data-generation={f.generation}><button id="add" onClick={()=>{f.timings={input:performance.now(),remove:false};react('👍',false);}}>Add chosen reaction</button><button id="remove" onClick={()=>{f.timings={input:performance.now(),remove:true};react('👍',true);}}>Remove chosen reaction</button><section id="chips"><Reactions m={m} ctx={ctx} can={true} wide={true}/></section><div id="errors">{useStore(store,s=>s.toasts).map(t=><p key={t.id}>{t.text}</p>)}</div></div>}
// Frame timestamps are measured in the browser, independent of Node/RPC delay.
// Separate a late DOM update from a stalled renderer. Sample just the
// first frame after input, independently of the pending-state observer.
document.addEventListener('click',event=>{
 if(event.target.id!=='add')return;
 const timing=f.timings;
 requestAnimationFrame(()=>{timing.nextFrame=performance.now();});
});
new MutationObserver(()=>{
 const timing=f.timings;if(!timing.input)return;
 const pending=!!app.querySelector('#chips [data-reaction-pending]'),mine=!!app.querySelector('#chips [aria-pressed="true"]');
 const m=(store.get().dm||store.get().thread)?.messages[f.active||0];
 if(pending&&mine===!timing.remove)timing.pendingDOM??=performance.now();
 if(pending&&mine===!timing.remove&&!timing.pendingPaint)requestAnimationFrame(()=>{if(f.timings===timing&&app.querySelector('#chips [data-reaction-pending]'))timing.pendingPaint??=performance.now();});
 if(!pending&&timing.durable&&!!m?.reactions?.some(r=>r.emoji==='👍'&&r.mine)===!timing.remove&&!timing.authoritativePaint)requestAnimationFrame(()=>{if(f.timings===timing&&!app.querySelector('#chips [data-reaction-pending]'))timing.authoritativePaint??=performance.now();});
}).observe(app,{subtree:true,childList:true,attributes:true});
const reactRoot=createRoot(app);f.render=()=>reactRoot.render(<OwnedContext.Provider value={{root,app,portals}}><StoreContext.Provider value={store}><Panel key={store.host.workspace.id}/></StoreContext.Provider></OwnedContext.Provider>);f.render();f.setup=(mode,mine)=>{f.reset(mode,mine);f.render();};
`;
const aliases={'optimistic.mjs':'static/optimistic.mjs','pictures.mjs':'static/pictures.mjs','person-topics.mjs':'skins/shared/person-topics.mjs','reaction-preferences.mjs':'skins/shared/reaction-preferences.mjs','collective-mentions.mjs':'skins/shared/collective-mentions.mjs','drive-space.mjs':'skins/shared/drivespace.mjs','drive-setup.mjs':'skins/shared/drivespace-setup.mjs'};
fs.cpSync(path.join(webDir,'src'),path.join(work,'src'),{recursive:true});for(const[k,v]of Object.entries(aliases))fs.copyFileSync(path.resolve(webDir,'../',v),path.join(work,'src',k));fs.symlinkSync(path.join(webDir,'node_modules'),path.join(work,'node_modules'),'dir');
const bundle=web('esbuild').buildSync({stdin:{contents:entry,resolveDir:work,loader:'tsx'},bundle:true,format:'esm',platform:'browser',target:'es2022',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},write:false,logLevel:'silent'}).outputFiles[0].text;
const cssFile=path.join(work,'style.css');execFileSync(process.execPath,[path.join(webDir,'node_modules/@tailwindcss/cli/dist/index.mjs'),'-i',path.join(work,'src/styles.css'),'-o',cssFile,'--minify'],{cwd:work,stdio:'pipe'});const css=fs.readFileSync(cssFile,'utf8');
// Serve the same document-level font faces as the installed Comic skin.
// Only package assets are routable. No filesystem paths come from requests.
const skinDir=path.resolve(webDir,'../static/skins/comic');
const manifest=JSON.parse(fs.readFileSync(path.join(skinDir,'skin.json'),'utf8'));
const assets=new Map([
 ['/style.css',['text/css',css]],
 ['/fixture.mjs',['text/javascript',bundle]],
 ['/'+manifest.document,['text/css',fs.readFileSync(path.join(skinDir,manifest.document))]],
]);
for(const file of manifest.files.filter(file=>file.startsWith('m/fonts/'))){
 assets.set('/'+file,['font/woff2',fs.readFileSync(path.join(skinDir,file))]);
}
const server=http.createServer((req,res)=>{
 const asset=assets.get(req.url);
 if(asset){res.setHeader('Content-Type',asset[0]);return res.end(asset[1]);}
 if(req.url!=='/'){res.writeHead(404);return res.end();}
 res.setHeader('Content-Type','text/html');
 res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="data:,">
 <link rel="stylesheet" href="/${manifest.document}"><link rel="stylesheet" href="/style.css">
 <style>body{font:16px system-ui}button{min-height:44px;margin:3px}#chips{padding:12px}</style>
 <div id="root" class="an-root" data-theme="light"><div id="app" class="an-app relative"></div><div id="portals" class="an-portals"></div></div>
 <script type="module" src="/fixture.mjs"></script>`);
});
(async()=>{let browser;try{await new Promise(r=>server.listen(0,'127.0.0.1',r));browser=await chromium.launch({executablePath:process.env.AGENTNET_CHROMIUM||'/usr/bin/chromium',headless:true});const page=await browser.newPage({viewport:{width:1000,height:700}}),errors=[];page.on('pageerror',e=>errors.push(String(e)));await page.goto('http://127.0.0.1:'+server.address().port);await page.locator('#add').waitFor();
 assert(await page.evaluate(()=>Array.from(document.fonts).some(face=>face.family==='Twemoji')),
  'installed Comic document stylesheet must register Twemoji');
 const report=[];
 const chips=page.locator('#chips'),own=()=>chips.locator('[aria-pressed="true"]');
 const reset=async(mode='dm',mine=false)=>{const generation=await page.evaluate(({mode,mine})=>{fixture.setup(mode,mine);return fixture.generation;},{mode,mine});await page.waitForFunction(generation=>Number(document.querySelector('[data-generation]')?.dataset.generation)===generation,generation);await page.locator('#add').waitFor();};
 const settled=async()=>page.waitForFunction(()=>!document.querySelector('#chips [data-reaction-pending]'));
 const count=async n=>page.waitForFunction(n=>fixture.calls.length===n,n);
 for(const mode of ['dm','group','thread']){
  await reset(mode);
  await page.locator('#add').click();
  try{await page.waitForFunction(()=>Number.isFinite(fixture.timings.pendingPaint),{},{timeout:500});}
  catch(e){
   const diagnostic=await page.evaluate(()=>({
    timings:fixture.timings,now:performance.now(),calls:fixture.calls.length,visibility:document.visibilityState,
    pending:!!document.querySelector('#chips [data-reaction-pending]'),
    pressed:!!document.querySelector('#chips [aria-pressed="true"]'),
    emoji:Array.from(document.fonts).find(face=>face.family==='Twemoji')?.status,
    text:document.querySelector('#chips')?.textContent,errors:document.querySelector('#errors')?.textContent
   }));
   console.log(JSON.stringify({case:mode+' pending timeout',diagnostic}));throw e;
  }
  const pending=await page.evaluate(()=>({input:fixture.timings.input,dom:fixture.timings.pendingDOM,frame:fixture.timings.nextFrame,paint:fixture.timings.pendingPaint,calls:fixture.calls.length,durable:fixture.calls[0]?.durable,pending:document.querySelector('#chips').textContent,authoritative:(fixture.store.get().dm||fixture.store.get().thread).messages[0].reactions[0].mine}));
  assert(pending.paint-pending.input<500,'local pending reaction exceeds owner’s 500ms target');assert(!pending.durable,'pending paint precedes deliberately delayed durable API');assert.equal(pending.authoritative,false,'local feedback never mutates authoritative DTO');assert.match(pending.pending,/updating|saving|pending/i,'pending is truthful');
  await page.evaluate(()=>{fixture.frames=[];fixture.frameTimes=[];fixture.sampling=true;const tick=()=>{if(!fixture.sampling)return;fixture.frames.push(document.querySelectorAll('#chips [aria-pressed="true"]').length);fixture.frameTimes.push(performance.now());requestAnimationFrame(tick);};requestAnimationFrame(tick);});
  if(mode==='dm'&&process.env.AGENTNET_REACTION_EVIDENCE){fs.mkdirSync(process.env.AGENTNET_REACTION_EVIDENCE,{recursive:true});await page.screenshot({path:path.join(process.env.AGENTNET_REACTION_EVIDENCE,'pending-dm.png')});}
  // Model the reported slow durable write while observing pending first.
  await page.waitForTimeout(600);await page.waitForFunction(()=>fixture.frames.length>=6,{},{timeout:1000});await page.evaluate(()=>fixture.finish(0));await settled();await page.waitForFunction(()=>Number.isFinite(fixture.timings.authoritativePaint));assert.equal(await own().count(),1);
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const frames=await page.evaluate(()=>{fixture.sampling=false;return fixture.frames;});assert(frames.length>5&&frames.every(n=>n===1),'pending-to-authoritative handoff never flickers a chip: '+JSON.stringify({mode,frames}));
  const timing=await page.evaluate(()=>({input:fixture.timings.input,durable:fixture.calls[0].durable,paint:fixture.timings.authoritativePaint,body:fixture.calls[0].body}));
  assert.equal(timing.body.conv,mode==='thread'?undefined:'c'.repeat(64));assert.equal(timing.body.id,'a'.repeat(32));assert.equal(timing.body.dir,'in');assert.equal(timing.body.emoji,'👍');
  const frameGaps=await page.evaluate(()=>fixture.frameTimes.slice(1).map((at,i)=>at-fixture.frameTimes[i]));
  report.push({case:mode+' delayed add',localPending:pending.paint-pending.input,domMs:pending.dom-pending.input,nextFrameMs:pending.frame-pending.input,durableAPI:timing.durable-timing.input,authoritativePaint:timing.paint-timing.input,sampledFrames:frames.length,maxFrameGap:Math.max(0,...frameGaps)});
  await page.locator('#remove').click();await page.waitForFunction(()=>!document.querySelector('#chips [aria-pressed="true"]'),{},{timeout:500});assert.match(await chips.innerText(),/Updating your reaction/);assert.match(await chips.innerText(),/👍/);assert.equal(await chips.getByRole('img',{name:/an agent/}).count(),1,'agent mark survives local removal');await count(2);await page.evaluate(()=>fixture.finish(1));await settled();assert.equal(await own().count(),0);
 }
 await reset();await page.locator('#add').click();await count(1);await page.evaluate(()=>fixture.finish(0,true));await settled();assert.equal(await own().count(),0);await page.getByText('Reaction could not be stored. Try again when connected.',{exact:true}).waitFor();assert.equal(await chips.getByRole('img',{name:/an agent/}).count(),1);report.push({case:'rollback',ok:true});
 await reset();await page.locator('#add').click();await count(1);await page.evaluate(()=>{fixture.choose('👍',false);fixture.choose('👍',false);fixture.peer();});await page.waitForFunction(()=>document.querySelector('#chips').textContent.includes('3'));assert.equal(await own().count(),1);assert.equal(await page.evaluate(()=>fixture.calls.length),1,'duplicate add dispatches once');assert.match(await chips.locator('[aria-pressed="true"]').getAttribute('aria-label'),/Other peer/);await page.evaluate(()=>fixture.finish(0));await settled();assert.equal(await own().count(),1);assert.match(await own().getAttribute('aria-label'),/Other peer/);report.push({case:'duplicate input and peer push',ok:true});
 await reset();await page.locator('#add').click();await count(1);await page.locator('#remove').click();assert.equal(await own().count(),0);await page.evaluate(()=>fixture.finish(0));await count(2);assert.equal(await own().count(),0,'older add completion does not overwrite newer remove');await page.locator('#add').click();assert.equal(await own().count(),1);await page.evaluate(()=>fixture.finish(1));await count(3);assert.equal(await own().count(),1,'older remove completion does not overwrite newer add');await page.evaluate(()=>fixture.finish(2));await settled();assert.deepEqual(await page.evaluate(()=>fixture.calls.map(c=>c.body.remove)),[false,true,false]);assert.equal(await own().count(),1);report.push({case:'latest repeated intent serialized',ok:true});
 await reset();await page.evaluate(()=>{fixture.choiceWork=[fixture.choose('👍'),fixture.choose('🎉')];});await count(2);await page.evaluate(()=>fixture.finish(1));await page.evaluate(()=>fixture.finish(0));await page.evaluate(()=>Promise.all(fixture.choiceWork));await page.waitForFunction(()=>document.querySelectorAll('#chips [aria-pressed="true"]').length===2&&!document.querySelector('#chips [data-reaction-pending]'));await settled();assert.equal(await own().count(),2,'independent emoji responses may arrive in either order');report.push({case:'out-of-order independent responses',ok:true});
 await reset();await page.locator('#add').click();await count(1);await page.evaluate(()=>{fixture.other();fixture.back();});await page.locator('#remove').click();assert.equal(await page.evaluate(()=>fixture.calls.length),1,'revisit queues behind the old exact control');await page.evaluate(()=>fixture.finish(0));await count(2);assert.equal(await own().count(),0,'old-view completion does not replace revisited remove intent');await page.evaluate(()=>fixture.finish(1));await settled();assert.equal(await own().count(),0);report.push({case:'revisited exact control remains serialized',ok:true});
 await reset();await page.locator('#add').click();await count(1);await page.evaluate(()=>{fixture.failRead=true;fixture.finish(0,false,false);});await page.getByText('History unavailable',{exact:true}).waitFor();assert.equal(await own().count(),1);assert.equal(await chips.locator('[data-reaction-pending]').count(),1,'committed write retains pending feedback until projection recovers');await page.evaluate(()=>{fixture.failRead=false;fixture.emit();});await settled();assert.equal(await own().count(),1);report.push({case:'durable success with projection recovery',ok:true});
 await reset();await page.locator('#add').click();await count(1);await page.evaluate(()=>{fixture.finish(0,false,false);fixture.linkedRemove();});await settled();assert.equal(await own().count(),0,'fresh authoritative later linked-device intent wins over the old pending add');assert.equal(await chips.getByRole('img',{name:/an agent/}).count(),1);report.push({case:'later linked-device authoritative intent wins',ok:true});
 await reset();await page.evaluate(()=>fixture.stale());await page.waitForFunction(()=>fixture.heldReads.length===1);await page.locator('#add').click();await count(1);await page.evaluate(()=>fixture.finish(0));await settled();assert.equal(await own().count(),1);assert.equal(await page.evaluate(()=>fixture.heldReads.length),1,'R1 post-commit load completes before old read release');await page.evaluate(()=>fixture.releaseReads());await page.evaluate(()=>fixture.sameView());assert.equal(await own().count(),1);report.push({case:'R1 stale-history bypass retained',ok:true});
 await reset('group');await page.evaluate(()=>fixture.grouped());await page.locator('#add').click();await count(1);assert.equal(await page.evaluate(()=>fixture.calls[0].body.id),'e'.repeat(32),'grouped same-LID copies retain chosen physical message ID');await page.evaluate(()=>fixture.finish(0));await settled();assert.equal(await own().count(),1);report.push({case:'exact grouped target',ok:true});
 await reset();await page.evaluate(async()=>{for(const c of [{conv:'d'.repeat(64),id:'a'.repeat(32),dir:'in'},{conv:'c'.repeat(64),id:'f'.repeat(32),dir:'in'},{conv:'c'.repeat(64),id:'a'.repeat(32),dir:'out'}])await fixture.store.react({...c,emoji:'👍'});});assert.equal(await page.evaluate(()=>fixture.calls.length),0,'wrong view/message/direction never dispatches');
 await page.locator('#add').click();await count(1);await page.evaluate(()=>{fixture.other();fixture.finish(0,true);});await page.waitForFunction(()=>!document.querySelector('#chips [data-reaction-pending]'));assert.equal(await page.locator('#errors').innerText(),'','late old-view errors suppressed');assert.equal(await own().count(),0);report.push({case:'wrong target and closed view',ok:true});
 await reset();await page.locator('#add').click();await count(1);await page.evaluate(()=>{fixture.store.set({tab:'settings'});fixture.finish(0,true);});await settled();assert.equal(await page.locator('#errors').innerText(),'','a hidden chat does not send its late error into Settings');assert.equal(await own().count(),0);report.push({case:'hidden chat tab completion fenced',ok:true});
 await reset();await page.locator('#add').click();await count(1);await page.evaluate(()=>{fixture.old=fixture.calls[0];fixture.setup('group',false);fixture.old.reject(Error('OLD WORKSPACE ERROR'));});await page.locator('[data-workspace="fixture-group"]').waitFor();assert.equal(await page.locator('#errors').innerText(),'');assert.equal(await own().count(),0);assert.equal(await page.evaluate(()=>fixture.calls.length),0);report.push({case:'old workspace completion fenced',ok:true});
 await reset();await page.locator('#add').click();await count(1);await page.evaluate(()=>fixture.deleted());await page.waitForFunction(()=>!document.querySelector('#chips').textContent);await page.evaluate(()=>fixture.finish(0,true));assert.equal(await page.locator('#errors').innerText(),'');assert.equal(await chips.innerText(),'');report.push({case:'deletion',ok:true});
 assert(await page.evaluate(()=>Array.from(document.fonts).some(face=>face.family==='Twemoji'&&face.status==='loaded')),
  'installed Comic emoji font must load during the interaction');
 assert.deepEqual(errors,[]);console.log(JSON.stringify({ok:true,report,pageErrors:errors}));

 }finally{await browser?.close();server.closeAllConnections();await new Promise(r=>server.close(r));fs.rmSync(work,{recursive:true,force:true});}})().catch(e=>{console.error(e.stack);process.exitCode=1;});
