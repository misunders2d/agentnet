// Source-driven reaction/control regression. Synthetic local host, real Store,
// message components, CSS and Base UI; no generated production assets changed.
const { openTools } = require('./message_tools.cjs');
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http');
const {createRequire}=require('node:module'),{execFileSync}=require('node:child_process');
const webDir=path.resolve(__dirname,'../web'),web=createRequire(path.join(webDir,'package.json'));
const engines=require(process.env.AGENTNET_PLAYWRIGHT),engine=process.env.AGENTNET_INTERACTION_ENGINE||'chromium';
const work=fs.mkdtempSync(path.join(os.tmpdir(),'agentnet-interaction-'));
const entry=`
import React from 'react';import{createRoot}from'react-dom/client';
import{Store,useStore}from'./src/store';import{StoreContext}from'./src/context';import{OwnedContext}from'./src/owned';import{MessageView}from'./src/features/Message';import{Timeline}from'./src/features/Conversation.timeline';import{AllTopics}from'./src/features/Conversation.alltopics';import{loadEmojiFont}from'./src/features/Emoji';
const root=document.getElementById('root'),app=document.getElementById('app'),portals=document.getElementById('portals');
const conv='c'.repeat(64),overview={me:{address:'alice/laptop'},person:{person:'alice',address:'alice/laptop',label:'Alice',state:'self',devices:[]},people:[{person:'bob',address:'bob/laptop',label:'Bob'}],reminders:[],needs_you:[],seq:1};
const msg=(i)=>({id:String(i).padStart(32,'0'),lid:String(i).padStart(32,'0'),dir:'in',from:'bob/laptop',kind:'message',body:'Exact message '+i+' '+('A wrapping line of message text. '.repeat(i%2?3:18)),at:new Date().toISOString(),can:['react'],actions:[],reactions:[],state:'delivered'});
const unreadContract=${process.env.AGENTNET_INTERACTION_UNREAD_CONTRACT==='1'};
const keyboardContract=${process.env.AGENTNET_INTERACTION_KEYBOARD==='1'};const popupContract=${process.env.AGENTNET_INTERACTION_POPUPS==='1'};
let view={id:conv,peer:overview.people[0],messages:Array.from({length:unreadContract||keyboardContract?400:24},(_,i)=>msg(i+1)),can_send:true,agents:[],guests:[]};
if(unreadContract&&location.search==='?short')view.messages=[{...msg(1),body:'First unread'}];
if(unreadContract)view.messages[0].unread=true;
if(keyboardContract)view.messages.at(-1).body+=' [Fixture documentation](https://example.invalid/fixture)';
const contractVisit={scope:'fixture',firstUnread:unreadContract?view.messages[0].id:undefined};
const fixture=window.fixture={calls:[],timings:{},hold:false,offline:false,emit(){for(const fn of listeners)fn({type:'change',seq:2});}};
const listeners=new Set();const host={version:1,platform:'daemon',workspace:{id:'interaction',state:'enrolled'},listen(fn){listeners.add(fn);return()=>listeners.delete(fn)},async api(p,b){
 fixture.calls.push({p,b,at:performance.now()});
 if(p.startsWith('/api/dm?')){const result=structuredClone(view);fixture.timings.projectionStarted=performance.now();if(fixture.hold){fixture.hold=false;await new Promise(r=>fixture.release=r);}fixture.timings.projectionReturned=performance.now();return result;}
 if(p==='/api/storage/retry_send'){await new Promise(r=>setTimeout(r,30));view.messages.at(-1).detail='';view.messages.at(-1).state='queued';fixture.emit();return{id:b.id,retried:1};}
 if(p==='/api/message/react'){fixture.timings.actionStarted=performance.now();if(fixture.offline)throw Error('Reaction could not be stored. Try again when connected.');const m=view.messages.find(m=>m.id===b.id);if(!m)throw Error('Wrong target');m.reactions=b.remove?[]:[{emoji:b.emoji,mine:true,by:[{id:'alice',label:'Alice'}]}];fixture.timings.durable=performance.now();fixture.emit();return{note:'Stored'};}
 if(p==='/api/message/edit'){const m=view.messages.find(m=>m.id===b.id);if(!m)throw Error('Wrong edit target');m.body=b.text;fixture.emit();return{note:'Stored'};}
 if(p==='/api/act'&&b?.do==='unread'){for(const m of view.messages)if(b.ids.includes(m.id))m.unread=true;fixture.emit();return{note:'Stored'};}
 if(p.startsWith('/api/overview'))return structuredClone(overview);if(p.startsWith('/api/typing'))return{entries:[],preferences:{send:false,show:false}};if(p.startsWith('/api/agents'))return{agents:[]};return{};
}};
const store=new Store(host);store.alive=true;const initial=structuredClone(view);store.set({open:{kind:'dm',id:conv},dm:initial,views:{[conv]:initial},overview,conn:'live'});store.listen();fixture.store=store;
fixture.stale=()=>{fixture.hold=true;void store.refreshOpen();};
fixture.failure=async(code,admin)=>{overview.role=admin?'admin':'member';const m=view.messages.at(-1);Object.assign(m,{dir:'out',from:'alice/laptop',state:'failed',detail:'send_error:'+code+': Actual producer reason.',state_text:'Not sent'});await store.refreshOpen();};
fixture.newArrival=async()=>{view.messages.push({...msg(view.messages.length+1),body:'Just arrived',unread:true});await store.refreshOpen();};
fixture.many=()=>{view={...view,messages:Array.from({length:400},(_,i)=>msg(i+1))};void store.refreshOpen();};
fixture.editable=async()=>{Object.assign(view.messages.at(-1),{dir:'out',from:'alice/laptop',can:['react','edit','delete']});await store.refreshOpen();};
fixture.clear=async()=>{view.messages=[];await store.refreshOpen();};
fixture.snapshot=()=>structuredClone(view);
// MEL-900: pushed changes during a press. append adds a new message; drop removes one; typing is a change with no new content.
fixture.append=()=>{view.messages.push(msg(view.messages.length+1));fixture.emit();};fixture.drop=id=>{view.messages=view.messages.filter(m=>m.id!==id);fixture.emit();};
// As main.tsx does. Without its emoji font a popup measures the system's cold one.
if(popupContract)loadEmojiFont(host.platform);
function App(){const[topics,setTopics]=React.useState(false);const dm=useStore(store,s=>s.dm);const ctx={conv,dm,overview,canReply:true,names:{}};const toasts=useStore(store,s=>s.toasts);return <>{unreadContract||keyboardContract?<div className="flex h-full flex-col">{keyboardContract&&<button id="before-log">Before messages</button>}<Timeline ctx={ctx} messages={dm.messages} readVisit={contractVisit} selected={null} onSelect={()=>{}} empty={null}/>{keyboardContract&&<form data-conv={conv}><textarea aria-label="Fixture composer"/></form>}</div>:dm.messages.map(m=><MessageView key={m.id} m={m} ctx={ctx} all={dm.messages}/>)}<>{popupContract&&<><button onClick={()=>setTopics(true)}>Open all topics fixture</button><AllTopics open={topics} onOpenChange={setTopics} peer="bob/laptop" conv={conv} agent="Bob" flat={{topics:[],loading:false,failed:"",canSelect:()=>true,detail:()=>"",choose:()=>{},change:async()=>undefined}}/></>}</><div aria-live="polite">{toasts.map(t=><p key={t.id}>{t.text}</p>)}</div></>}
createRoot(app).render(<OwnedContext.Provider value={{root,app,portals}}><StoreContext.Provider value={store}><App/></StoreContext.Provider></OwnedContext.Provider>);
`;
const aliases={'optimistic.mjs':'static/optimistic.mjs','pictures.mjs':'static/pictures.mjs','person-topics.mjs':'skins/shared/person-topics.mjs','reaction-preferences.mjs':'skins/shared/reaction-preferences.mjs','collective-mentions.mjs':'skins/shared/collective-mentions.mjs','drive-space.mjs':'skins/shared/drivespace.mjs','drive-setup.mjs':'skins/shared/drivespace-setup.mjs'};
fs.cpSync(path.join(webDir,'src'),path.join(work,'src'),{recursive:true});
if(process.env.INTERACTION_BASELINE)for(const f of['store.ts','context.tsx','features/Message.tsx','features/Message.reactions.tsx','features/Message.actions.tsx'])fs.writeFileSync(path.join(work,'src',f),execFileSync('git',['show','HEAD:internal/ui/web/src/'+f],{cwd:webDir}));
if(process.env.INTERACTION_BASELINE&&(process.env.AGENTNET_INTERACTION_UNREAD_CONTRACT==='1'||process.env.AGENTNET_INTERACTION_KEYBOARD==='1'))fs.writeFileSync(path.join(work,'src/features/Conversation.timeline.tsx'),execFileSync('git',['show','HEAD:internal/ui/web/src/features/Conversation.timeline.tsx'],{cwd:webDir}));
for(const[k,v]of Object.entries(aliases))fs.copyFileSync(path.resolve(webDir,'../',v),path.join(work,'src',k));
fs.symlinkSync(path.join(webDir,'node_modules'),path.join(work,'node_modules'),'dir');
const result=web('esbuild').buildSync({stdin:{contents:entry,resolveDir:work,loader:'tsx'},bundle:true,format:'esm',platform:'browser',target:'es2022',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},write:false,logLevel:'silent'});
const bundle=result.outputFiles[0].text;
const cssFile=path.join(work,'style.css');execFileSync(process.execPath,[path.join(webDir,'node_modules/@tailwindcss/cli/dist/index.mjs'),'-i',path.join(work,'src/styles.css'),'-o',cssFile,'--minify'],{cwd:work,stdio:'pipe'});
const css=fs.readFileSync(cssFile,'utf8')+'\nbody{margin:0}.an-root{height:100vh}.an-app{height:100%;overflow:auto;padding:60px 24px}';
const comic=path.resolve(webDir,'../static/skins/comic'),documentCSS=process.env.AGENTNET_INTERACTION_POPUPS==='1'?'<link rel="stylesheet" href="/document.css">':'';
const server=http.createServer((req,res)=>{const u=new URL(req.url,'http://local');if(u.pathname==='/'){res.setHeader('Content-Type','text/html');return res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>AgentNet interaction fixture</title><link rel="icon" href="data:,">'+documentCSS+'<link rel="stylesheet" href="/style.css"><div id="root" class="an-root" data-theme="'+(u.searchParams.get('theme')||'light')+'"><div id="app" class="an-app"></div><div id="portals"></div></div><script type="module" src="/fixture.mjs"></script>');}if(u.pathname==='/fixture.mjs'){res.setHeader('Content-Type','text/javascript');return res.end(bundle);}if(u.pathname==='/style.css'){res.setHeader('Content-Type','text/css');return res.end(css);}if(process.env.AGENTNET_INTERACTION_POPUPS==='1'&&/^\/(document\.css|m\/fonts\/[\w.-]+)$/.test(u.pathname)&&fs.existsSync(path.join(comic,u.pathname))){res.setHeader('Content-Type',u.pathname.endsWith('.css')?'text/css':'font/woff2');return res.end(fs.readFileSync(path.join(comic,u.pathname)));}res.writeHead(404).end();});
(async()=>{let browser,failed;try{await new Promise(r=>server.listen(0,'127.0.0.1',r));browser=await (engine==='webkit'?engines.webkit.launch({headless:process.env.AGENTNET_INTERACTION_HEADED!=='1'}):engines.chromium.launch({executablePath:process.env.AGENTNET_CHROMIUM||'/usr/bin/chromium',headless:true,args:['--no-sandbox']}));
 if(process.env.AGENTNET_INTERACTION_POPUPS==='1'){
  for(const reducedMotion of ['no-preference','reduce'])for(const [width,kind] of [[1440,'menu'],[1440,'reactions'],[1440,'delete'],[1440,'topics'],[390,'topics']]){
   const page=await browser.newPage({viewport:{width,height:900},reducedMotion}),errors=[];page.on('pageerror',e=>errors.push(String(e)));await page.goto('http://127.0.0.1:'+server.address().port);await page.evaluate(()=>fixture.editable());
   await page.waitForFunction(()=>[...document.fonts].some(f=>f.family.includes('Twemoji')&&f.status==='loaded'));
   const row=page.locator('[data-mid]').last();await row.scrollIntoViewIfNeeded();if(kind!=='topics')await openTools(row);
   let trigger=kind==='topics'?page.getByRole('button',{name:'Open all topics fixture',exact:true}):row.getByRole('button',{name:kind==='reactions'?'React':'More actions',exact:true});await trigger.scrollIntoViewIfNeeded();
   if(kind==='delete'){await trigger.click();trigger=page.getByRole('menuitem',{name:'Delete…',exact:true});}
   await trigger.evaluate(el=>{
    fixture.popupTrigger=el;fixture.popupInput=[];
    for(const type of ['pointerdown','pointerup','click'])document.addEventListener(type,e=>fixture.popupInput.push({type,at:performance.now(),trusted:e.isTrusted,expected:e.composedPath().includes(el),target:{tag:e.target.tagName,role:e.target.getAttribute('role'),label:e.target.getAttribute('aria-label'),id:e.target.id}}),true);
    el.addEventListener('click',()=>{fixture.popupStart=performance.now();const raf=requestAnimationFrame,cancel=cancelAnimationFrame,pending=new Map();let seq=1000000;window.requestAnimationFrame=f=>{const id=++seq;pending.set(id,f);return id;};window.cancelAnimationFrame=id=>pending.delete(id);fixture.popupFrame=false;requestAnimationFrame(()=>fixture.popupFrame=true);fixture.resumePopup=()=>{window.requestAnimationFrame=raf;window.cancelAnimationFrame=cancel;for(const f of pending.values())raf(f);pending.clear();};},{capture:true,once:true});
   });
   const rect=await trigger.boundingBox();await page.mouse.click(rect.x+rect.width/2,rect.y+rect.height/2);
   const selector=kind==='menu'?'[role=menu]':kind==='delete'?'[role=alertdialog]':'[role=dialog]';
   try{
    await page.waitForFunction(selector=>{const el=document.querySelector('#portals '+selector);if(!el?.getClientRects().length)return false;const rect=el.getBoundingClientRect();if(rect.right<=0||rect.left>=innerWidth||rect.bottom<=0||rect.top>=innerHeight)return false;for(let p=el;p&&p.nodeType===1;p=p.parentElement){const s=getComputedStyle(p);if(s.opacity==='0'||s.visibility==='hidden'||s.display==='none')return false;}fixture.popupVisible=performance.now();return true;},selector,{polling:10,timeout:500});
   }catch(error){
    const diagnostic=await page.evaluate(selector=>{
     const describe=el=>{const s=getComputedStyle(el);return{tag:el.tagName,id:el.id,role:el.getAttribute('role'),label:el.getAttribute('aria-label'),connected:el.isConnected,expanded:el.getAttribute('aria-expanded'),rect:el.getBoundingClientRect().toJSON(),opacity:s.opacity,visibility:s.visibility,display:s.display,transform:s.transform};};
     return{at:performance.now(),input:fixture.popupInput,start:fixture.popupStart??null,framePassed:fixture.popupFrame??null,expectedTrigger:describe(fixture.popupTrigger),popups:[...document.querySelectorAll('#portals '+selector)].map(el=>{const ancestors=[];for(let p=el;p&&p.nodeType===1;p=p.parentElement)ancestors.push(describe(p));return ancestors;})};
    },selector);
    console.error(JSON.stringify({popupFailure:{engine,kind,width,reducedMotion,clickPoint:{x:rect.x+rect.width/2,y:rect.y+rect.height/2},pageErrors:errors,...diagnostic}}));throw error;
   }
   const result=await page.evaluate(()=>({feedbackMs:fixture.popupVisible-fixture.popupStart,framePassed:fixture.popupFrame}));assert(result.feedbackMs<500,kind+' at '+width+' px opened in '+result.feedbackMs+' ms');assert.equal(result.framePassed,false,'animation callbacks must remain held');
   if(kind==='topics')await page.getByRole('dialog',{name:'All topics',exact:true}).getByRole('button',{name:/^Done\b/}).waitFor();
   if(kind==='menu')await page.getByRole('menuitem',{name:'Details',exact:true}).waitFor();
   if(kind==='reactions')await page.getByRole('dialog').locator('[frimousse-root]').waitFor();
   if(kind==='delete'){const keep=page.getByRole('button',{name:'Keep it',exact:true});await keep.waitFor();const box=await keep.boundingBox();await page.mouse.click(box.x+box.width/2,box.y+box.height/2);assert.equal(await page.evaluate(()=>fixture.snapshot().messages.at(-1).deleted),undefined,'cancel must preserve message');}
   await page.evaluate(()=>fixture.resumePopup());assert.deepEqual(errors,[]);console.log(JSON.stringify({engine,kind,width,reducedMotion,...result}));await page.close();
  }
  return;
 }
 if(process.env.AGENTNET_INTERACTION_KEYBOARD==='1'){
  const page=await browser.newPage({viewport:{width:1440,height:900}}),errors=[];page.on('pageerror',e=>errors.push(String(e)));await page.goto('http://127.0.0.1:'+server.address().port);const bubbles=page.locator('[data-message-bubble][tabindex]');await bubbles.last().waitFor();const stops=await bubbles.evaluateAll(bs=>bs.filter(b=>b.tabIndex===0).length);console.log(JSON.stringify({engine,keyboardBubbleStops:stops,mounted:await bubbles.count()}));assert.equal(stops,1,'every retained message is a Tab stop');
  const entry=page.locator('[data-message-bubble][tabindex="0"]');await entry.focus();const id=await entry.evaluate(b=>b.closest('[data-mid]').dataset.mid),timings=[];
  for(const key of ['ArrowUp','ArrowDown']){const started=Date.now(),before=await page.evaluate(()=>document.activeElement.closest('[data-mid]').dataset.mid);await page.keyboard.press(key);await page.waitForFunction(before=>document.activeElement?.hasAttribute('data-message-bubble')&&document.activeElement.closest('[data-mid]').dataset.mid!==before,before);timings.push({key,driverToFocusMs:Date.now()-started});}
  assert.equal(await page.evaluate(()=>document.activeElement.closest('[data-mid]').dataset.mid),id);await page.evaluate(()=>document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp',isComposing:true,bubbles:true})));assert.equal(await page.evaluate(()=>document.activeElement.closest('[data-mid]').dataset.mid),id,'composition changed reading row');
  const visited=[];for(let i=0;i<9;i++){await page.keyboard.press('Tab');const focus=await page.evaluate(()=>({label:document.activeElement.getAttribute('aria-label')||document.activeElement.textContent,id:document.activeElement.closest('[data-mid]')?.dataset.mid,href:document.activeElement.getAttribute('href')}));visited.push(focus);if(focus.label==='Fixture composer')break;assert.equal(focus.id,id,'Tab crossed into another retained message');}
  assert.equal(visited.at(-1).label,'Fixture composer','Tab did not leave message controls for composer');assert(visited.some(v=>v.href==='https://example.invalid/fixture'),'actual message link was skipped');assert(visited.some(v=>v.label==='More actions'),'message actions were skipped');
  await page.getByRole('textbox',{name:'Fixture composer'}).fill('First\nSecond');await page.keyboard.press('ArrowUp');assert.equal(await page.getByRole('textbox',{name:'Fixture composer'}).inputValue(),'First\nSecond');assert(await page.getByRole('textbox',{name:'Fixture composer'}).evaluate(el=>el===document.activeElement),'composer arrows were stolen');
  let reverse=0;for(;reverse<9;reverse++){await page.keyboard.press('Shift+Tab');if(await page.getByRole('button',{name:'Before messages',exact:true}).evaluate(el=>el===document.activeElement))break;}assert(reverse<9,'reverse Tab traversed retained history');assert.deepEqual(errors,[]);console.log(JSON.stringify({ok:true,engine,keyboard:{bubbleStops:stops,mounted:await bubbles.count(),arrows:true,compositionPreserved:true,tabSequence:visited,reverseTabs:reverse+1,timings},pageErrors:errors}));await page.close();return;
 }
 if(process.env.AGENTNET_INTERACTION_UNREAD_CONTRACT==='1'){
  const page=await browser.newPage({viewport:{width:1440,height:900}}),errors=[];page.on('pageerror',e=>errors.push(String(e)));await page.goto('http://127.0.0.1:'+server.address().port);await page.locator('[role=log]').waitFor();
  await page.waitForFunction(()=>document.querySelectorAll('[data-mid]').length>0);await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  const result=await page.evaluate(()=>{const id='1'.padStart(32,'0'),row=document.querySelector('[data-mid="'+id+'"]'),log=document.querySelector('[role=log]'),r=row?.getBoundingClientRect(),v=log.getBoundingClientRect();return{unreadPropOmitted:true,firstUnread:id,mounted:!!row,visible:!!r&&r.bottom>v.top&&r.top<v.bottom,divider:!!document.querySelector('[aria-label="Unread messages"]'),readWrites:fixture.calls.filter(c=>c.p==='/api/act'&&c.b?.do==='read'),mountedRows:document.querySelectorAll('[data-mid]').length};});
  console.log(JSON.stringify({engine,...result,pageErrors:errors}));assert.deepEqual(errors,[]);assert.equal(result.readWrites.length,0,'unregistered component visit must not authorize reads');assert(result.visible&&result.divider,'authoritative firstUnread was ignored without legacy unread flag');assert(result.mountedRows<=80,'old entry bypassed the history page bound');
  await page.evaluate(()=>fixture.newArrival());
  await page.getByRole('button',{name:'1 new',exact:true}).waitFor();
  // MEL-952. A short unread landing never emits a scroll event. A new
  // message already on screen must remain visible and clickable.
  await page.setViewportSize({width:390,height:844});
  await page.goto(page.url()+'?short');
  await page.getByRole('separator',{name:'Unread messages',exact:true}).waitFor();
  await page.evaluate(()=>fixture.newArrival());
  const newest=page.locator('[data-mid]').filter({hasText:'Just arrived'});
  await newest.waitFor();
  await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  assert.equal(await page.getByRole('button',{name:'1 new',exact:true}).isVisible(),false,'new-message button covers the newest visible row');
  assert(await newest.evaluate(row=>{const b=row.getBoundingClientRect(),scroller=row.closest('[role=log]').parentElement;
   return scroller.scrollHeight===scroller.clientHeight&&row.contains(document.elementFromPoint(b.left+b.width/2,b.top+b.height/2));
  }),'short unread entry must leave the new message unobstructed');
  assert.deepEqual(errors,[]);await page.close();return;
 }
 if(process.env.AGENTNET_INTERACTION_REVIEW==='1'){
  assert.equal(engine,'chromium','CDP touch regression requires Chromium');const reports=[],errors=[];
  for(const [hold,motion,lateTimer] of [[250,'reduce',false],[470,'reduce',false],[650,'reduce',false],[650,'no-preference',false],[650,'reduce',true]]){
   const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true,reducedMotion:motion}),page=await context.newPage();page.on('pageerror',e=>errors.push(String(e)));
   await page.goto('http://127.0.0.1:'+server.address().port);await page.locator('[data-mid]').last().scrollIntoViewIfNeeded();
   await page.locator('[data-mid]').last().getByRole('button',{name:'Message actions',exact:true}).focus();await page.keyboard.press('Enter');const target=page.getByRole('button',{name:'Mark unread from here',exact:true});await target.tap({trial:true});const box=await target.boundingBox();
   await page.getByRole('dialog').getByRole('button',{name:'Close',exact:true}).tap();await page.getByRole('dialog').waitFor({state:'detached'});
   const point={x:Math.round(box.x+box.width/2),y:Math.round(box.y+box.height/2)};
   // A legitimately tall message makes the overlap deterministic across
   // normal/reduced sheet motion, without moving the held touch pointer.
   await page.locator('[data-mid]').last().locator('[data-message-bubble]').evaluate(el=>{el.style.minHeight='900px';el.scrollIntoView({block:'end'});});
   const overlap=await page.evaluate(({x,y})=>{const b=document.querySelector('[data-mid]:last-child [data-message-bubble]');return{inside:!!document.elementFromPoint(x,y)?.closest('[data-message-bubble]'),under:document.elementFromPoint(x,y)?.outerHTML.slice(0,300),bubble:b?.getBoundingClientRect().toJSON(),viewport:{width:innerWidth,height:innerHeight}};},point);
   assert(overlap.inside,JSON.stringify({problem:'controlled press point must be inside a real message bubble',hold,motion,point,overlap}));
   await page.evaluate(lateTimer=>{fixture.touch=[];fixture.gestureTimers=[];fixture.touchVisible=0;new MutationObserver(()=>{const el=document.querySelector('[role=dialog]');if(!fixture.touchVisible&&fixture.touch.some(e=>e.type==='pointerdown')&&el&&el.getBoundingClientRect().width&&getComputedStyle(el).opacity==='1')fixture.touchVisible=performance.now();}).observe(document.getElementById('portals'),{subtree:true,childList:true,attributes:true});const start=window.setTimeout,stop=window.clearTimeout,tracked=new Set();window.setTimeout=(fn,ms,...args)=>{if(ms!==200)return start(fn,ms,...args);const id=start(()=>{fixture.gestureTimers.push({kind:'fired',id,at:performance.now()});fn(...args);},lateTimer?1500:ms);tracked.add(id);fixture.gestureTimers.push({kind:'scheduled',id,at:performance.now()});return id;};window.clearTimeout=id=>{if(tracked.has(id))fixture.gestureTimers.push({kind:'cleared',id,at:performance.now()});stop(id);};for(const type of ['pointerdown','pointermove','pointerup','pointercancel','click','contextmenu'])window.addEventListener(type,e=>fixture.touch.push({type,id:e.pointerId,pointer:e.pointerType,detail:e.detail,at:performance.now()}),true);},lateTimer);
   const cdp=await context.newCDPSession(page),started=Date.now();await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});await page.waitForTimeout(hold);
   await page.waitForFunction(()=>fixture.touchVisible>0,null,{polling:10,timeout:500});
   const held=await page.evaluate(({x,y})=>({at:performance.now(),feedbackMs:fixture.touchVisible-fixture.touch.find(e=>e.type==='pointerdown').at,sincePress:performance.now()-fixture.touch.find(e=>e.type==='pointerdown').at,dialog:!!document.querySelector('[role=dialog]'),under:document.elementFromPoint(x,y)?.closest('button')?.textContent,target:[...document.querySelectorAll('[role=dialog] button')].find(b=>b.textContent==='Mark unread from here')?.getBoundingClientRect().toJSON(),actions:fixture.calls.filter(c=>c.b!==undefined).length}),point);
   await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});const released=Date.now();await page.waitForTimeout(30);
   const writes=await page.evaluate(()=>fixture.calls.filter(c=>c.b!==undefined));const open=await page.getByRole('dialog').count();
   reports.push({lateTimer,holdRequested:hold,holdActual:released-started,motion,point,overlap,held,releaseWrites:writes,openAfterRelease:open,events:await page.evaluate(()=>fixture.touch),timers:await page.evaluate(()=>fixture.gestureTimers)});console.log(JSON.stringify({touchCase:reports.at(-1)}));
   if(!process.env.INTERACTION_BASELINE){assert(held.dialog);assert(held.feedbackMs<500,'long press local feedback exceeds owner 500 ms bound: '+held.feedbackMs);assert.match(held.under||'',motion==='reduce'?/^Mark unread from here$/:/^Mark unread(?: from here)?$/,'release is aimed at an actual sheet action (normal sheet may still be sliding)');assert.equal(writes.length,0,'opening finger release invoked an action');assert.equal(open,1,'opening finger release dismissed sheet');
    const intentional=held.target,tap={x:intentional.x+intentional.width/2,y:intentional.y+intentional.height/2};await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[tap]});await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await page.waitForFunction(()=>fixture.calls.some(c=>c.p==='/api/act'&&c.b?.do==='unread'));
    // The guard's window runs on browser input time, not the driver's later
    // API-result observation (which may itself wait for another frame).
    const gap=await page.evaluate(()=>{const end=fixture.touch.find(e=>e.type==='pointerup'),next=fixture.touch.find(e=>e.type==='pointerdown'&&e.at>end.at);return next.at-end.at;});console.log(JSON.stringify({intentionalTapGapMs:gap}));assert(gap<400,'intentional tap should exercise active compatibility-click window: '+gap);
   }
   await context.close();
  }
  console.log(JSON.stringify({touchEvidence:reports}));
  if(!process.env.INTERACTION_BASELINE){
   const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true,reducedMotion:'reduce'}),page=await context.newPage();page.on('pageerror',e=>errors.push(String(e)));await page.goto('http://127.0.0.1:'+server.address().port);const row=page.locator('[data-mid]').last();await row.scrollIntoViewIfNeeded();const b=await row.locator('[data-message-bubble]').boundingBox(),point={x:b.x+20,y:Math.max(5,b.y+20)};const cdp=await context.newCDPSession(page);
   // Ordinary taps and a native scroll gesture must not become a context menu.
   await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await page.waitForTimeout(260);assert.equal(await page.getByRole('dialog').count(),0,'ordinary tap opened a context menu');
   await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:point.x,y:point.y+24}]});await page.waitForTimeout(260);await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});assert.equal(await page.getByRole('dialog').count(),0,'scrolling opened a context menu');
   await row.scrollIntoViewIfNeeded();const afterScroll=await row.locator('[data-message-bubble]').boundingBox();Object.assign(point,{x:afterScroll.x+20,y:Math.max(5,afterScroll.y+20)});
   const captures=async()=>{const result=await cdp.send('Runtime.evaluate',{expression:'document.getElementById("root")'});return(await cdp.send('DOMDebugger.getEventListeners',{objectId:result.result.objectId})).listeners.filter(l=>l.type==='click'&&l.useCapture).length;};
   const baseline=await captures();await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});await page.getByRole('dialog').waitFor();assert.equal(await captures(),baseline+1,'opening gesture guard missing');await cdp.send('Input.dispatchTouchEvent',{type:'touchCancel',touchPoints:[]});assert.equal(await captures(),baseline,'cancel leaked click capture');await page.getByRole('dialog').getByRole('button',{name:'Close',exact:true}).tap();await page.getByRole('dialog').waitFor({state:'detached'});
   await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});await page.getByRole('dialog').waitFor();assert.equal(await captures(),baseline+1);await page.evaluate(()=>fixture.clear());await row.waitFor({state:'detached'});assert.equal(await captures(),baseline,'unmount leaked click capture');await cdp.send('Input.dispatchTouchEvent',{type:'touchCancel',touchPoints:[]});assert.equal(await page.evaluate(()=>fixture.calls.filter(c=>c.b!==undefined).length),0);reports.push({cancelRemovesCapture:true,unmountRemovesCapture:true});await context.close();
  }
  if(!process.env.INTERACTION_BASELINE){
   // MEL-900: a pushed change (a new message, a typing/presence change) during a long-press
   // never replaces the held message: same node, its sheet opens, its action targets it.
   // Genuine removal of the held message cancels the press; nothing opens and nothing runs.
   const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true,reducedMotion:'reduce'}),page=await context.newPage();page.on('pageerror',e=>errors.push(String(e)));await page.goto('http://127.0.0.1:'+server.address().port);
   const cdp=await context.newCDPSession(page),rows=page.locator('[data-mid]');await rows.last().waitFor();
   const press=async id=>{const bubble=page.locator('[data-mid="'+id+'"] [data-message-bubble]');await bubble.scrollIntoViewIfNeeded();const b=await bubble.boundingBox(),point={x:Math.round(b.x+20),y:Math.round(b.y+Math.min(20,b.height/2))};
    await page.evaluate(id=>{fixture.heldNode=document.querySelector('[data-mid="'+id+'"] [data-message-bubble]');fixture.heldRow=fixture.heldNode.closest('[data-mid]');},id);
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});return point;};
   const held=(await rows.nth(-2).getAttribute('data-mid')),before=await rows.count();
   // The push starts on the press's own pointerdown, so it lands while the finger is down without a driver round trip.
   await page.evaluate(()=>window.addEventListener('pointerdown',()=>{fixture.pushedAt=performance.now();fixture.append();fixture.emit();},{capture:true,once:true}));
   await press(held);
   await page.waitForFunction(n=>document.querySelectorAll('[data-mid]').length===n+1,before,{timeout:1000});
   const during=await page.evaluate(({id})=>({ms:performance.now()-fixture.pushedAt,sameNode:fixture.heldNode.isConnected&&document.querySelector('[data-mid="'+id+'"] [data-message-bubble]')===fixture.heldNode,sameRow:fixture.heldRow.isConnected,openedBeforeRedraw:!!document.querySelector('[role=dialog]')}),{id:held});
   assert(during.sameNode&&during.sameRow,'MEL-900: a pushed redraw replaced the held message during the press: '+JSON.stringify(during));
   await page.getByRole('dialog').waitFor({timeout:1000});
   await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await page.waitForTimeout(30);
   const afterRelease=await page.evaluate(id=>({sameNode:document.querySelector('[data-mid="'+id+'"] [data-message-bubble]')===fixture.heldNode,open:document.querySelectorAll('[role=dialog]').length,writes:fixture.calls.filter(c=>c.b!==undefined).length}),held);
   assert(afterRelease.sameNode,'MEL-900: held message replaced by the time of release');assert.equal(afterRelease.open,1,'MEL-900: held press did not open its actions after a push');assert.equal(afterRelease.writes,0,'MEL-900: opening release invoked an action');
   await page.waitForTimeout(450);await page.getByRole('dialog').getByRole('button',{name:'Mark unread from here',exact:true}).tap();await page.waitForFunction(()=>fixture.calls.some(c=>c.p==='/api/act'&&c.b?.do==='unread'));
   const acted=await page.evaluate(()=>fixture.calls.find(c=>c.p==='/api/act'&&c.b?.do==='unread').b.id);assert.equal(acted,held,'MEL-900: the action after a pushed redraw targeted another message');
   await page.getByRole('dialog').waitFor({state:'detached'}).catch(()=>{});
   // Genuine removal: the held message itself is gone before the hold completes.
   const gone=await rows.nth(-5).getAttribute('data-mid'),writesBefore=await page.evaluate(()=>fixture.calls.filter(c=>c.b!==undefined).length);
   await press(gone);await page.evaluate(id=>fixture.drop(id),gone);await page.locator('[data-mid="'+gone+'"]').waitFor({state:'detached',timeout:1000});
   await page.waitForTimeout(400);const removed={dialog:await page.getByRole('dialog').count(),writes:await page.evaluate(()=>fixture.calls.filter(c=>c.b!==undefined).length)-writesBefore};
   await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await page.waitForTimeout(30);removed.afterRelease=await page.getByRole('dialog').count();
   assert.equal(removed.dialog,0,'MEL-900: a removed message still opened actions');assert.equal(removed.afterRelease,0);assert.equal(removed.writes,0,'MEL-900: removal during a press ran an action');
   const evidence={mel900:{held,pushToRedrawMs:Math.round(during.ms),during,afterRelease,actedOn:acted,removed:{id:gone,...removed}}};reports.push(evidence);console.log(JSON.stringify(evidence));await context.close();
  }
  const editTimings=[];const page=await browser.newPage({viewport:{width:1440,height:900}});page.on('pageerror',e=>errors.push(String(e)));await page.goto('http://127.0.0.1:'+server.address().port);await page.evaluate(()=>fixture.editable());const row=page.locator('[data-mid]').last();
  const edit=async()=>{await row.scrollIntoViewIfNeeded();await openTools(row);await row.getByRole('button',{name:'More actions',exact:true}).click();await page.getByRole('menuitem',{name:'Edit',exact:true}).click();return row.getByRole('textbox',{name:'New text',exact:true});};
  for(const key of ['Enter','Control+Enter','Meta+Enter']){const area=await edit();await area.fill('Saved with '+key);const started=Date.now();await area.press(key);if(process.env.INTERACTION_BASELINE&&key==='Enter'){reports.push({editEnterSaved:await area.count()===0});await area.press('Escape');continue;}await area.waitFor({state:'detached'});try{await row.locator('[data-message-bubble]').filter({hasText:'Saved with '+key}).waitFor({timeout:3000});editTimings.push({key,driverToVisibleMs:Date.now()-started});}catch(e){throw Error(JSON.stringify({key,text:await row.innerText(),fixture:await page.evaluate(()=>({calls:fixture.calls,source:fixture.snapshot().messages.at(-1),dto:fixture.store.get().dm.messages.at(-1)}))}));}}
  const area=await edit();await area.fill('First');await area.press('Shift+Enter');await area.press('x');assert.equal(await area.inputValue(),'First\nx');const before=await page.evaluate(()=>fixture.calls.filter(c=>c.p==='/api/message/edit').length);
  await area.evaluate(el=>el.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true})));assert.equal(await page.evaluate(()=>fixture.calls.filter(c=>c.p==='/api/message/edit').length),before,'IME Enter submitted edit');await area.press('Escape');
  assert.deepEqual(errors,[]);console.log(JSON.stringify({ok:!process.env.INTERACTION_BASELINE,touchAndEdit:reports,edit:{plainEnter:!process.env.INTERACTION_BASELINE,ctrlMeta:true,shiftNewline:true,compositionPreserved:true,timings:editTimings},pageErrors:errors}));if(process.env.INTERACTION_BASELINE)assert(reports.every(r=>!r.releaseWrites?.length&&r.openAfterRelease!==0&&r.editEnterSaved!==false),'baseline reproduces opening-release action or missing Enter save');await page.close();return;
 }
 const page=await browser.newPage({viewport:{width:1440,height:900}}),errors=[];
 // A press that did nothing (macOS, December 28, 2026, once) is explained by what the page received.
 failed=async()=>{console.error('last input: '+JSON.stringify(await page.evaluate(()=>({received:window.received,menus:document.querySelectorAll('[data-message-menu]').length,open:document.querySelectorAll('[data-popup-open]').length,fullscreen:!!document.fullscreenElement,width:innerWidth,now:Math.round(performance.now())}))));};
 await page.addInitScript(()=>{const log=window.received=[];for(const type of ['pointerdown','pointerup','click','keydown','focusin','focusout','resize','blur','fullscreenchange'])window.addEventListener(type,e=>{const at=e.composedPath?.()[0];log.push([Math.round(performance.now()),type,e.key||at?.closest?.('[aria-label]')?.getAttribute('aria-label')?.slice(0,40)||at?.nodeName||'window']);if(log.length>60)log.shift();},true);});
 page.on('pageerror',e=>errors.push(String(e)));page.on('console',m=>{if(['error','warning'].includes(m.type()))errors.push(m.text());});await page.goto('http://127.0.0.1:'+server.address().port);await page.locator('[data-mid]').last().waitFor();
 const report={engine};
 if(process.env.AGENTNET_INTERACTION_HEADED==='1'){
  // The macOS runner exercises a real WebKit window and fullscreen state.
  // Its normal and half-width cases below keep the same target assertions.
  await page.locator('[data-mid]').last().scrollIntoViewIfNeeded();
  await page.mouse.click(5,5);
  await page.evaluate(()=>document.documentElement.requestFullscreen());
  await page.waitForFunction(()=>!!document.fullscreenElement);
  const fullRow=page.locator('[data-mid]').last();await fullRow.scrollIntoViewIfNeeded();await openTools(fullRow);
  await fullRow.getByRole('button',{name:'More actions',exact:true}).click();
  await page.getByRole('menuitem',{name:'Copy text',exact:true}).waitFor();await page.keyboard.press('Escape');
  // The browser may take this Escape to leave full screen; the menu then needs its own.
  report.fullscreen=true;await page.evaluate(()=>document.fullscreenElement?document.exitFullscreen():undefined);
  await page.waitForFunction(()=>!document.fullscreenElement);const left=page.locator('[data-message-menu]');if(await left.count())await page.keyboard.press('Escape');await left.waitFor({state:'detached'});
  await page.setViewportSize({width:1440,height:900});
 }
 let row=page.locator('[data-mid]').last();await row.scrollIntoViewIfNeeded();await openTools(row);await row.getByRole('button',{name:'More actions',exact:true}).click();await page.getByRole('menuitem',{name:'Copy text',exact:true}).waitFor();await page.keyboard.press('Escape');
 await openTools(row);await row.getByRole('button',{name:'More actions',exact:true}).click();await page.getByRole('menuitem',{name:'Details',exact:true}).click();await page.getByRole('dialog').getByRole('button',{name:'Close',exact:true}).click();await page.getByRole('dialog').waitFor({state:'detached'});const neighbour=page.locator('[data-mid]').nth(22);await neighbour.hover();await page.waitForTimeout(200);report.staleToolbarOpacity=await row.evaluate(el=>{const button=el.querySelector('[aria-label="More actions"]');return button?getComputedStyle(button.parentElement).opacity:'0';});if(process.env.INTERACTION_GEOMETRY_ONLY){console.log(JSON.stringify(report));return;}if(!process.env.INTERACTION_BASELINE)assert.equal(Number(report.staleToolbarOpacity),0,'mouse-dismissed older toolbar persists above hovered message');await openTools(row);await row.getByRole('button',{name:'More actions',exact:true}).focus();await page.keyboard.press('Enter');await page.getByRole('menuitem',{name:'Details',exact:true}).waitFor();await page.keyboard.press('Escape');
 report.toolbar=await row.evaluate(el=>{const b=el.querySelector('[data-message-bubble]').getBoundingClientRect(),t=el.querySelector('[data-part=message-tools]').getBoundingClientRect();return{bubble:{top:b.top,bottom:b.bottom,left:b.left,right:b.right},control:{top:t.top,bottom:t.bottom,left:t.left,right:t.right}};});
 assert(Math.abs(report.toolbar.control.bottom-report.toolbar.bubble.bottom)<=8,'the controls sit on the bottom corner of their own message '+JSON.stringify(report.toolbar));
 // The open row stays inside a chat that gets narrower (macOS, December 28, 2026: "…" was left outside it),
 // with its menu open and closed. It may also close, where the mouse is no longer over it.
 if(!process.env.INTERACTION_BASELINE)for(const menu of [false,true]){
  await page.setViewportSize({width:1440,height:900});await page.mouse.move(2,2);await openTools(row);const more=row.getByRole('button',{name:'More actions',exact:true}),copy=page.getByRole('menuitem',{name:'Copy text',exact:true});
  if(menu){await more.click();await copy.waitFor();await copy.hover();await page.evaluate(()=>window.openMenu=document.querySelector('[data-message-menu]'));}
  // Resizing can dismiss a hovered toolbar between count() and evaluate().
  // Read presence and geometry together. An open menu must keep its trigger.
  const at=()=>more.evaluateAll((buttons,menu)=>{
   if(!buttons.length)return {closed:true,inside:!menu};
   if(buttons.length!==1)throw Error('Expected one More actions button');
   const b=buttons[0],r=b.getBoundingClientRect(),c=(b.closest('[role=log]')?.parentElement||document.documentElement).getBoundingClientRect();
   return {left:Math.round(r.left),right:Math.round(r.right),chat:[c.left,c.right].map(Math.round),inside:r.left>=c.left&&r.right<=c.right};
  },menu);
  await page.setViewportSize({width:800,height:800});let place;for(let i=0;i<20&&!(place=await at()).inside;i++)await page.waitForTimeout(50);assert(place.inside,'a narrower window leaves the message controls outside the chat '+JSON.stringify({menu,...place}));
  if(menu){await copy.waitFor();assert(await page.evaluate(()=>window.openMenu.isConnected&&window.openMenu.contains(window.openMenu.getRootNode().activeElement)),'the open menu was rebuilt as its row moved');await page.keyboard.press('Escape');await copy.waitFor({state:'detached'});}
 }
 await page.setViewportSize({width:800,height:800});await openTools(row);report.halfWidthControls=await row.getByRole('button',{name:'More actions',exact:true}).count();
 if(process.env.INTERACTION_BASELINE){await page.setViewportSize({width:1440,height:900});await page.waitForTimeout(100);await row.hover();}
 if(!process.env.INTERACTION_BASELINE)assert.equal(report.halfWidthControls,1,'mouse controls remain available below desktop layout breakpoint');
 await openTools(row);await row.getByRole('button',{name:'More actions',exact:true}).click();await page.getByRole('menuitem',{name:'Copy text',exact:true}).waitFor();await page.keyboard.press('Escape');
 // Owner, 2026-12-04: a phone width draws no bordered "•••" beside each message, even with a mouse;
 // the control stays in the tab order and shows itself (44px) when focused.
 // Blur first: closing the 800px menu hands focus back to this control.
 // WebKit's Tab skips buttons by default (Safari); Option/Alt+Tab reaches every control.
 if(!process.env.INTERACTION_BASELINE){await page.setViewportSize({width:390,height:800});await page.waitForTimeout(100);await row.scrollIntoViewIfNeeded();await row.hover();const more=row.getByRole('button',{name:'More actions',exact:true});await more.evaluate(b=>b.blur());report.phoneMore=await more.evaluate(b=>{const r=b.getBoundingClientRect();return{w:r.width,h:r.height};});assert(report.phoneMore.w<=1,'phone width draws no More actions button beside the message '+JSON.stringify(report.phoneMore));const onMore=()=>more.evaluate(b=>b.getRootNode().activeElement===b);await row.evaluate(r=>{const all=[...r.getRootNode().querySelectorAll('a[href],button,input,textarea,select,[tabindex]:not([tabindex="-1"])')].filter(e=>!e.disabled&&!r.contains(e)&&(r.compareDocumentPosition(e)&Node.DOCUMENT_POSITION_PRECEDING));all.at(-1)?.focus();});let tabs=0;while(!(await onMore())&&tabs<60){await page.keyboard.press(engine==='webkit'?'Alt+Tab':'Tab');tabs++;}report.phoneMoreTabs=tabs;assert(await onMore(),'Tab order reaches the phone More actions control '+tabs);report.phoneMoreFocused=await more.boundingBox();assert(report.phoneMoreFocused&&report.phoneMoreFocused.height>=44&&report.phoneMoreFocused.width>=44,'focused phone More actions shows a 44px target '+JSON.stringify(report.phoneMoreFocused));await page.keyboard.press('Enter');await page.getByRole('button',{name:'Copy text',exact:true}).waitFor();await page.keyboard.press('Escape');await page.getByRole('button',{name:'Copy text',exact:true}).waitFor({state:'hidden'});for(let i=0;i<40&&!(await onMore());i++)await page.waitForTimeout(50);assert(await onMore(),'Escape hands focus back to More actions');}
 await page.setViewportSize({width:1440,height:900});await page.waitForTimeout(100);
 for(const count of[24,400]){if(count===400){await page.evaluate(()=>fixture.many());await page.waitForFunction(()=>fixture.store.get().dm.messages.length===400);}row=page.locator('[data-mid]').last();await row.scrollIntoViewIfNeeded();await page.mouse.move(2,2);await row.hover();
 await page.evaluate(baseline=>{fixture.stale();if(baseline)setTimeout(()=>fixture.release(),1200);},!!process.env.INTERACTION_BASELINE);await openTools(row);const quick=row.getByRole('button',{name:'React 👍',exact:true});await quick.waitFor();await quick.evaluate(button=>{fixture.timings.driverRequest=performance.now();button.addEventListener('click',()=>fixture.timings.selected=performance.now(),{capture:true,once:true});const row=document.querySelector('[data-mid="'+fixture.store.get().dm.messages.at(-1).id+'"]');const observer=new MutationObserver(()=>{if(fixture.timings.selected&&row.querySelector('[aria-pressed="true"]')){fixture.timings.feedback=performance.now();fixture.timings.feedbackPending=!!row.querySelector('[data-reaction-pending="true"]');observer.disconnect();}});observer.observe(row,{subtree:true,childList:true,attributes:true});});await quick.click();
 await row.locator('[aria-pressed="true"]').waitFor({timeout:1500});const feedback=await page.evaluate(()=>fixture.timings.feedback-fixture.timings.selected);
 await page.waitForFunction(()=>{const m=fixture.store.get().dm.messages.at(-1),row=document.querySelector('[data-mid="'+m.id+'"]');return m.reactions.some(r=>r.emoji==='👍'&&r.mine)&&!row.querySelector('[data-reaction-pending="true"]');});await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));const timing=await page.evaluate(()=>({...fixture.timings,paint:performance.now()}));report['reaction'+count]={feedback,feedbackPending:timing.feedbackPending,driverActionabilityMs:timing.selected-timing.driverRequest,api:timing.durable-timing.selected,committedPaint:timing.paint-timing.selected,commitProof:'authoritative DTO plus pending marker gone, two-frame paint opportunity'};
 await page.evaluate(()=>fixture.release());await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));assert(await page.evaluate(()=>fixture.store.get().dm.messages.at(-1).reactions.some(r=>r.emoji==='👍'&&r.mine)),'stale projection replaced committed reaction');await row.locator('[aria-pressed="true"]').click();await page.waitForFunction(()=>{const m=fixture.store.get().dm.messages.at(-1),row=document.querySelector('[data-mid="'+m.id+'"]');return !m.reactions.some(r=>r.mine)&&!row.querySelector('[data-reaction-pending="true"]');});await row.locator('[aria-pressed="true"]').waitFor({state:'detached'});
 }
 await page.evaluate(()=>fixture.offline=true);await openTools(row);await row.getByRole('button',{name:'React 👍',exact:true}).click();await page.getByText('Reaction could not be stored. Try again when connected.',{exact:true}).waitFor();assert.equal(await row.locator('[aria-pressed="true"]').count(),0);
 await page.evaluate(()=>{fixture.offline=false;document.querySelector('#root').setAttribute('data-theme','dark')});await row.hover();
 for(const admin of[false,true]){await page.evaluate(admin=>fixture.failure('relay_quota',admin),admin);const error=row.locator('[data-send-error="relay_quota"]');await error.waitFor();assert.equal(await error.getByRole('button',{name:'Open Storage',exact:true}).count(),admin?1:0);assert(!await row.evaluate(el=>el.textContent.includes('send_error:')),'producer code shown raw');assert.equal((await error.innerText()).split('The workspace attachment quota is full.').length-1,1,'reason repeated');await error.getByRole('button',{name:'Retry this message',exact:true}).evaluate(b=>{b.click();b.click()});await error.waitFor({state:'detached'});}
 const retries=await page.evaluate(()=>fixture.calls.filter(c=>c.p==='/api/storage/retry_send'));assert.equal(retries.length,2,'one exact retry per action, no double click');for(const r of retries){assert.equal(r.b.conv,'c'.repeat(64));assert.equal(r.b.id,(400).toString().padStart(32,'0'));}
 for(const code of['file_too_large','relay_disk_full','local_disk_full','network_unavailable']){await page.evaluate(code=>fixture.failure(code,false),code);await row.locator('[data-send-error="'+code+'"]').waitFor();assert(!await row.evaluate(el=>el.textContent.includes('send_error:')));}
 await page.setViewportSize({width:390,height:844});await page.waitForTimeout(80);await row.scrollIntoViewIfNeeded();await row.click({button:'right'});await page.locator('[data-message-menu]').waitFor();await page.keyboard.press('Escape');assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'narrow mouse layout overflow');
 await page.screenshot({path:process.env.INTERACTION_EVIDENCE||path.join(work,'interaction.png')});assert.deepEqual(errors,[]);console.log(JSON.stringify({ok:true,...report,pageErrors:errors}));
 }catch(e){await failed?.().catch(()=>{});throw e;}finally{await browser?.close();await new Promise(r=>server.close(r));fs.rmSync(work,{recursive:true,force:true});}})().catch(e=>{console.error(e.stack);process.exitCode=1;});
