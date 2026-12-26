// MEL-741/742: actual Store and Timeline, delayed invented native provider.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http');
const engines=require(process.env.AGENTNET_PLAYWRIGHT),engineName=process.env.AGENTNET_READ_SCROLL_ENGINE||'chromium',browserType=engines[engineName],web=path.resolve(__dirname,'../web'),work=fs.mkdtempSync(path.join(os.tmpdir(),'agentnet-read-scroll-'));
assert(browserType,'Unknown Playwright engine: '+engineName);
fs.cpSync(path.join(web,'src'),path.join(work,'src'),{recursive:true});
for(const[a,b]of Object.entries({'optimistic.mjs':'static/optimistic.mjs','pictures.mjs':'static/pictures.mjs','person-topics.mjs':'skins/shared/person-topics.mjs','reaction-preferences.mjs':'skins/shared/reaction-preferences.mjs','collective-mentions.mjs':'skins/shared/collective-mentions.mjs','drive-space.mjs':'skins/shared/drivespace.mjs','drive-setup.mjs':'skins/shared/drivespace-setup.mjs'}))fs.copyFileSync(path.resolve(web,'../',b),path.join(work,'src',a));
fs.symlinkSync(path.join(web,'node_modules'),path.join(work,'node_modules'),'dir');
const entry=`import React,{useSyncExternalStore} from 'react';import {createRoot} from 'react-dom/client';
import {Store} from './src/store';import {StoreContext} from './src/context';import {OwnedContext} from './src/owned';import {Timeline} from './src/features/Conversation.timeline';import { App as Comic } from './src/App';
const root=document.getElementById('root'),app=document.getElementById('app'),portals=document.getElementById('portals'),q=new URL(location).searchParams,count=Number(q.get('count'))||5,none=q.has('none'),rich=q.has('rich'),id=n=>String(n).padStart(32,'0'),conv='c'.repeat(64),fp='11111111-11111111-11111111-11111111',first=q.has('card')?1:count>5?count-40:1;
const richAtt=new Set(Array.from({length:37},(_,k)=>Math.round(k*(count-1)/36)));
const messages=Array.from({length:count},(_,i)=>({id:id(i+1),lid:id(i+1),dir:rich&&i%2?'out':'in',from:rich&&i%2?'self/laptop':'peer/laptop',claimed_key:fp,kind:'message',body:rich?('Message **'+(i+1)+'** with *formatted* markdown and \`code\`.'+(i%2===0?'\\n\\n- Bullet A for row '+(i+1)+'\\n- Bullet B with [link](https://example.com/'+(i+1)+')':'')):i+1===first&&count>5&&!q.has('card')?Array.from({length:90},(_,n)=>'Tall unread paragraph '+n).join('\\n\\n'):'Message '+(i+1),at:new Date(1793016000000+i*60000).toISOString(),unread:!none&&i+1>=first,...(!none&&i+1>=first?{attention:{rev:1,writer:fp}}:{}),...(rich&&i>2&&i%3===0?{quote:id(i-1),reply_to:id(i-1)}:{}),...(rich&&richAtt.has(i)?{attachments:[{index:0,name:i%2===0?'photo-'+(i+1)+'.png':'report-'+(i+1)+'.pdf',size:124000,openable:true}]}:{}),can:['react','reply'],reactions:[]}));
const overview={seq:1,version:'test',me:{address:'self/laptop'},person:{person:'self',label:'Me'},people:[],reminders:[],threads:[],dms:[{id:conv,kind:'dm',peer:{person:'peer',label:'Peer'},unread:messages.filter(m=>m.unread).length}],unread_total:messages.filter(m=>m.unread).length,alert_total:messages.filter(m=>m.unread).length};
let listener,olderState=q.has('network')?'available':'';window.fixture={messages,requests:[],older:[],id,first,conv,
 async connected(current,status='listed'){overview.directory={current,status};overview.seq++;await store.refetch();},
 async landOlder(){messages.unshift({id:id(0),lid:id(0),dir:'in',from:'peer/laptop',kind:'message',body:'Earlier from Hub',at:'2026-10-01T00:00:00Z',can:[],reactions:[]});overview.seq++;await store.refetch();},
 commit(index){const req=this.requests[index];for(const m of messages)if(req.body.ids.includes(m.id)&&JSON.stringify(req.body.attention?.[m.id])===JSON.stringify(m.attention)){m.unread=false;delete m.attention;}overview.seq++;overview.dms[0].unread=messages.filter(m=>m.unread).length;overview.unread_total=overview.alert_total=overview.dms[0].unread;req.resolve({});},reject(index){this.requests[index].reject(Error('Invented read failure'));},async refresh(){await store.refetch();},async backlog(){messages.push({id:id(count+1),lid:id(count+1),dir:'in',kind:'message',body:'Catch-up row',at:new Date().toISOString(),unread:true,attention:{rev:9,writer:fp}});overview.seq++;overview.dms[0].unread++;overview.unread_total++;overview.alert_total++;await store.refetch();}};
const store=new Store({platform:'android',android:{visible:()=>true,onVisibility:()=>()=>{}},workspace:{id:'read-scroll',state:'enrolled'},listen(fn){listener=fn;return()=>{};},async file(){return new Promise(()=>{});},async api(p,b){if(p.startsWith('/api/overview'))return structuredClone(overview);if(p.startsWith('/api/dm?'))return{id:conv,seq:overview.seq,kind:'dm',peer:{person:'peer',label:'Peer'},history_older:olderState,messages:structuredClone(messages),agents:[],guests:[]};if(p==='/api/dm/history/older')return new Promise((resolve,reject)=>fixture.older.push({body:b,resolve,reject}));if(p==='/api/act'&&b.do==='read')return new Promise((resolve,reject)=>fixture.requests.push({body:b,resolve,reject}));if(p.startsWith('/api/agents'))return{agents:[]};return{};}});fixture.store=store;
fixture.open=()=>{fixture.input=performance.now();fixture.feedback=null;store.open({kind:'dm',id:conv});requestAnimationFrame(function measure(){const box=document.querySelector('[data-part="timeline"]')?.parentElement,bar=box?.querySelector('[aria-label="Unread messages"]');const placed=box&&(none?box.scrollHeight-box.scrollTop-box.clientHeight<2:bar&&Math.abs(bar.getBoundingClientRect().top-box.getBoundingClientRect().top)<2);if((count>5?placed:box&&store.get().dm?.messages.every(m=>!m.unread)))fixture.feedback=performance.now()-fixture.input;else requestAnimationFrame(measure);});};
function App(){const s=useSyncExternalStore(store.subscribe,store.get),ctx={conv,dm:s.dm,thread:null,overview:s.overview,names:{},canReply:true};const [clicks,setClicks]=React.useState(0);return <div className="flex h-full flex-col"><nav><button onClick={fixture.open}>Open</button><button onClick={()=>{store.close();}}>Close</button><button onClick={()=>store.open({kind:'dm',id:conv,focus:id(first+2)})}>Exact</button><button onClick={()=>setClicks(c=>c+1)}>In-page ping {clicks}</button><input aria-label="In-page draft" /><span data-badge>{s.overview?.dms?.[0]?.unread}</span><span data-total>{s.overview?.unread_total}</span></nav>{s.dm&&<Timeline key={s.readVisit?.scope} ctx={ctx} messages={s.dm.messages} focus={s.open?.focus} unread readVisit={s.readVisit} selected={null} onSelect={()=>{}} empty={null}/>}<div data-errors>{s.toasts.map(t=>t.text).join(' ')}</div></div>}
await store.start();createRoot(app).render(<OwnedContext.Provider value={{root,app,portals}}><StoreContext.Provider value={store}>{q.has('card')?<Comic/>:<App/>}</StoreContext.Provider></OwnedContext.Provider>);`;
const js=require(path.join(web,'node_modules/esbuild')).buildSync({stdin:{contents:entry,resolveDir:work,loader:'tsx'},bundle:true,format:'esm',target:'es2022',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},write:false}).outputFiles[0].text,css=fs.readFileSync(path.resolve(web,'../static/skins/comic/style.css'));
const server=http.createServer((q,r)=>{if(q.url==='/entry.mjs'){r.setHeader('Content-Type','text/javascript');return r.end(js);}if(q.url==='/style.css'){r.setHeader('Content-Type','text/css');return r.end(css);}r.setHeader('Content-Type','text/html');r.end('<!doctype html><title>Read and scroll regression</title><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="data:,"><link rel="stylesheet" href="/style.css"><style>body{margin:0}#root,#app{height:100vh}nav{padding:12px}nav button{min-height:44px;margin-right:20px}</style><div id="root" class="an-root"><div id="app" class="an-app"></div><div id="portals"></div></div><script type="module" src="/entry.mjs"></script>');});
(async()=>{let browser;try{await new Promise(r=>server.listen(0,'127.0.0.1',r));browser=await browserType.launch(engineName==='chromium'?{headless:true,executablePath:process.env.AGENTNET_CHROMIUM}:{headless:true});
 const base='http://127.0.0.1:'+server.address().port;
 // A page whose script never arrived only shows as a missing button: say which request failed.
 const newPage=browser.newPage.bind(browser);
 browser.newPage=async options=>{const page=await newPage(options);page.on('requestfailed',r=>console.error('request failed: '+r.url()+' '+r.failure()?.errorText));return page;};
 // Back retains the outgoing phone card through its animation. Resetting
 // the scroll position of that inert card must not queue another Hub page.
 {
  const page=await browser.newPage({viewport:{width:390,height:844},reducedMotion:'no-preference'}),errors=[];
  page.on('pageerror',err=>errors.push(String(err)));
  await page.goto(base+'/?card&network&count=449');
  const chat=page.getByRole('button',{name:/Peer.*unread/}),card=page.locator('[data-card]');
  await chat.click();
  await card.locator('[data-mid="'+String(1).padStart(32,'0')+'"]').waitFor();
  await card.getByRole('button',{name:'Latest',exact:true}).click();
  await card.locator('[data-mid="'+String(449).padStart(32,'0')+'"]').waitFor();
  assert.equal(await page.evaluate(()=>fixture.older.length),0,'no implicit history at Latest');
  await card.getByRole('button',{name:'Back to chats',exact:true}).click();
  await card.waitFor({state:'detached'});
  assert.equal(await page.evaluate(()=>fixture.older.length),0,'Back must not queue an older page');
  await chat.click();
  await card.getByRole('button',{name:'Latest',exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>fixture.older.length),0,'reopening must not queue an older page');
  assert.deepEqual(errors,[]);
  console.log('Back after Latest keeps older history on demand');
  await page.close();
 }
 for(const width of [1440,390]){
  for(const count of [1,20]){
   const page=await browser.newPage({viewport:{width,height:700},reducedMotion:'reduce'}),errors=[];
   page.on('pageerror',err=>errors.push(String(err)));
   await page.goto(base+'/?network&none&count='+count);
   await page.getByRole('button',{name:'Open',exact:true}).click();
   const row=page.locator('[data-part="older-history"]'),timeline=page.locator('[data-part="timeline"]');
   await row.waitFor({state:'attached'});
   assert.equal(await page.evaluate(()=>fixture.older.length),0,'opening a cached chat must not fetch old pages');
   const measure=await page.evaluate(()=>{
    const box=document.querySelector('[data-part="timeline"]').parentElement,button=box.querySelector('[data-part="older-history"]'),start=performance.now();
    if(box.scrollTop>0){box.scrollTop=0;box.dispatchEvent(new Event('scroll'));}else button.click();
    return new Promise(resolve=>requestAnimationFrame(function observe(){
     if(box.querySelector('[data-part="older-history"][data-state="loading"]'))resolve(performance.now()-start);
     else if(performance.now()-start<1100)requestAnimationFrame(observe);
     else resolve(Infinity);
    }));
   });
   assert(measure<1100,'Loading feedback took '+measure+'ms');
   assert.equal(await page.evaluate(()=>fixture.older.length),1);
   await page.getByRole('button',{name:'In-page ping 0'}).click();
   await page.getByRole('button',{name:'In-page ping 1'}).waitFor();
   await page.evaluate(()=>fixture.connected(false,'not_listed'));
   assert.match(await row.innerText(),/Loading earlier messages/);
   await page.evaluate(()=>fixture.connected(false));
   assert.match(await row.innerText(),/Waiting for connection/);
   await page.evaluate(()=>fixture.older[0].reject(Error('Invented page failure')));
   const retry=row.getByRole('button',{name:'Try again'});
   await retry.waitFor();await retry.click();
   await row.filter({hasText:'Waiting for connection'}).waitFor();
   await page.evaluate(()=>fixture.connected(true));
   await row.filter({hasText:'Loading earlier messages'}).waitFor();
   assert.equal(await page.evaluate(()=>fixture.older.length),2);
   const anchor=timeline.locator('[data-mid]').first(),oldTop=await anchor.evaluate(el=>el.getBoundingClientRect().top);
   await page.evaluate(()=>fixture.landOlder());
   await timeline.getByText('Earlier from Hub').waitFor({state:'attached'});
   const drift=await page.evaluate(top=>Math.abs(document.querySelector('[data-mid="'+fixture.id(1)+'"]').getBoundingClientRect().top-top),oldTop);
   assert(drift<2,'Hub prepend displaced the reading anchor by '+drift+'px');
   await page.evaluate(()=>fixture.older[1].resolve({history_older:'loading'}));
   await row.and(page.getByRole('button',{name:'Earlier messages',exact:true})).waitFor({state:'attached'});
   assert.equal(await page.evaluate(()=>fixture.older.length),2,'a received page must not request another page automatically');
   assert.deepEqual(errors,[]);
   console.log(JSON.stringify({surface:'Comic/'+engineName,width,count,feedbackMs:measure,anchorDriftPx:drift,checks:['on-demand-scroll','failure','retry','stale-response','no-page-chain']}));
   await page.close();
  }
  for(const count of [240,2400])for(const none of [false,true]){
   const page=await browser.newPage({viewport:{width,height:900},reducedMotion:'reduce'}),errors=[];page.on('pageerror',e=>errors.push(String(e)));await page.goto(base+'/?count='+count+(none?'&none':''));await page.getByText('Open',{exact:true}).click();
   const aligned=()=>page.waitForFunction(none=>{const box=document.querySelector('[data-part="timeline"]')?.parentElement;if(!box)return false;if(none)return box.scrollHeight-box.scrollTop-box.clientHeight<2;const bar=box.querySelector('[aria-label="Unread messages"]');return bar&&Math.abs(bar.getBoundingClientRect().top-box.getBoundingClientRect().top)<2;},none);
   await aligned();await page.waitForFunction(()=>fixture.feedback!==null);const feedback=await page.evaluate(()=>fixture.feedback);assert(feedback<1000,JSON.stringify({width,count,none,feedback}));
   let wheelFeedback;
   if(!none){
    const geometry=await page.evaluate(()=>{const box=document.querySelector('[data-part="timeline"]').parentElement,row=box.querySelector('[data-mid="'+fixture.id(fixture.first)+'"]'),bar=box.querySelector('[aria-label="Unread messages"]');return{height:row.getBoundingClientRect().height,viewport:box.clientHeight,rowTop:row.getBoundingClientRect().top,barBottom:bar.getBoundingClientRect().bottom};});assert(geometry.height>geometry.viewport);assert(Math.abs(geometry.rowTop-geometry.barBottom)<40);
    await page.evaluate(()=>{const bar=document.querySelector('[aria-label="Unread messages"]'),img=document.createElement('img');img.id='layout-shift';bar.before(img);img.src='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="240"/>');});await page.locator('#layout-shift').evaluate(img=>img.decode());await aligned();
    await page.evaluate(async()=>{fixture.messages.unshift({id:'older',dir:'in',kind:'message',body:'Earlier history',at:'2026-10-01T00:00:00Z'});await fixture.refresh();});await aligned();
    const box=page.locator('[data-part="timeline"]').locator('..');await box.hover();
    await page.evaluate(()=>{const box=document.querySelector('[data-part="timeline"]').parentElement;box.addEventListener('wheel',()=>{const input=performance.now();requestAnimationFrame(function measure(){const bar=box.querySelector('[aria-label="Unread messages"]');if(bar.getBoundingClientRect().top<box.getBoundingClientRect().top-100)fixture.wheelFeedback=performance.now()-input;else requestAnimationFrame(measure);});},{once:true});});await page.mouse.wheel(0,330);await page.waitForFunction(()=>{const bar=document.querySelector('[aria-label="Unread messages"]'),box=bar.closest('[data-part="timeline"]').parentElement;return bar.getBoundingClientRect().top<box.getBoundingClientRect().top-100;});
    await page.waitForFunction(()=>fixture.wheelFeedback!==undefined);wheelFeedback=await page.evaluate(()=>fixture.wheelFeedback);assert(wheelFeedback<1000);
    await page.evaluate(()=>{document.querySelector('[data-part="timeline"]').style.paddingTop='180px';});await page.waitForFunction(()=>{const bar=document.querySelector('[aria-label="Unread messages"]'),box=bar.closest('[data-part="timeline"]').parentElement;return bar.getBoundingClientRect().top<box.getBoundingClientRect().top-100;});
    await page.getByText('Exact',{exact:true}).click();await page.waitForFunction(()=>{const row=document.querySelector('[data-mid="'+fixture.id(fixture.first+2)+'"]'),box=row?.closest('[data-part="timeline"]').parentElement;return row&&row.getBoundingClientRect().top>=box.getBoundingClientRect().top;});
   }
   await page.getByText('Close',{exact:true}).click();await page.getByText('Open',{exact:true}).click();await aligned();await page.waitForFunction(()=>fixture.feedback!==null);const warmFeedback=await page.evaluate(()=>fixture.feedback);assert(warmFeedback<1000);
   console.log(JSON.stringify({surface:'Comic/Android-host',width,count,none,feedbackMs:feedback,warmFeedbackMs:warmFeedback,wheelFeedbackMs:wheelFeedback,checks:none?['bottom']:['tall-unread','image','older-history','user-scroll','exact']}));
   if(process.env.AGENTNET_READ_SCROLL_EVIDENCE){fs.mkdirSync(process.env.AGENTNET_READ_SCROLL_EVIDENCE,{recursive:true});await page.screenshot({path:path.join(process.env.AGENTNET_READ_SCROLL_EVIDENCE,'comic-'+width+'-'+count+'-'+none+'.png')});}
   assert.deepEqual(errors,[]);await page.close();
  }
  const page=await browser.newPage({viewport:{width,height:900}});await page.goto(base+'/?count=5');await page.getByText('Open',{exact:true}).click();await page.waitForFunction(()=>fixture.requests.length===1&&document.querySelector('[data-badge]').textContent==='0'&&document.querySelector('[data-total]').textContent==='0');
  await page.waitForFunction(()=>fixture.feedback!==null);const feedback=await page.evaluate(()=>fixture.feedback);assert(feedback<1000);assert(await page.evaluate(()=>fixture.messages.every(m=>m.unread)&&fixture.store.get().dm.messages.every(m=>!m.unread)));
  await page.evaluate(()=>fixture.refresh());assert.equal(await page.locator('[data-badge]').textContent(),'0');
  await page.evaluate(()=>fixture.backlog());await page.waitForFunction(()=>fixture.requests.length===2&&fixture.store.get().dm.messages.every(m=>!m.unread));assert.equal(await page.locator('[data-badge]').textContent(),'0');
  await page.evaluate(()=>fixture.reject(0));await page.waitForFunction(()=>document.querySelector('[data-errors]').textContent.includes('Reopen this chat to retry')&&document.querySelector('[data-badge]').textContent==='5');
  await page.getByText('Close',{exact:true}).click();await page.getByText('Open',{exact:true}).click();await page.waitForFunction(()=>fixture.requests.length===3&&document.querySelector('[data-badge]').textContent==='0');
  await page.evaluate(()=>{fixture.commit(1);fixture.commit(2);});await page.waitForFunction(()=>fixture.messages.every(m=>!m.unread)&&fixture.store.get().dm.messages.every(m=>!m.unread));assert.equal(await page.locator('[data-total]').textContent(),'0');
  console.log(JSON.stringify({surface:'Comic/Android-host',width,readFeedbackMs:feedback,checks:['five-pending','stale-refresh','backlog-generation','failure-restore','retry','native-commit']}));await page.close();
 }
 // MEL-931: sustained mousewheel scrolling across actual prepends (257 synthetic
 // deduped rows, 37 attachment placeholders, formatted replies, 1428x867, read DM)
 // must advance in bounded chunks, keep the reading anchor, reach every message
 // without loss or duplicates, and keep in-page controls responsive.
 {
  const page=await browser.newPage({viewport:{width:1428,height:867},reducedMotion:'reduce'}),errors=[];
  page.on('pageerror',e=>errors.push(String(e)));
  await page.goto(base+'/?count=257&none=1&rich=1');
  await page.getByText('Open',{exact:true}).click();
  await page.waitForFunction(()=>{const tl=document.querySelector('[data-part="timeline"]');return tl&&tl.querySelectorAll('[data-mid]').length===24;});
  const box=page.locator('[data-part="timeline"]').locator('..');
  await box.hover();
  // In-page wheel control (no prepend boundary): measure baseline frame gap.
  const runWheelBurst=async(startTop,events)=>{
   await page.evaluate(top=>{const el=document.querySelector('[data-part="timeline"]').parentElement;el.scrollTop=top;el.dispatchEvent(new Event('scroll'));},startTop);
   await page.evaluate(()=>{
    const tl=document.querySelector('[data-part="timeline"]'),el=tl.parentElement;
    const frames=[],mounts=[];let running=true,last=tl.querySelectorAll('[data-mid]').length;
    const mo=new MutationObserver(()=>{const c=tl.querySelectorAll('[data-mid]').length;if(c!==last){mounts.push({from:last,to:c,delta:c-last,scrollTop:el.scrollTop});last=c;}});
    mo.observe(tl,{childList:true,subtree:true}); // rows sit in groups of one author's messages
    const raf=t=>{if(!running)return;frames.push(t);requestAnimationFrame(raf);};
    requestAnimationFrame(raf);
    window.__wheelStop=()=>{running=false;mo.disconnect();const gaps=[];for(let i=1;i<frames.length;i++)gaps.push(+(frames[i]-frames[i-1]).toFixed(1));return{maxGap:Math.max(...gaps,0),mounts,mounted:tl.querySelectorAll('[data-mid]').length,scrollTop:el.scrollTop};};
   });
   for(let i=0;i<events;i++){await page.mouse.wheel(0,-95);await page.waitForTimeout(32);}
   await page.waitForTimeout(80);
   return page.evaluate(()=>window.__wheelStop());
  };
  const initialHeight=await page.evaluate(()=>document.querySelector('[data-part="timeline"]').parentElement.scrollHeight);
  const inPage=await runWheelBurst(Math.max(1200,initialHeight-900),10);
  assert.equal(inPage.mounts.length,0,'in-page wheel control must not prepend');
  // Measure 3 sustained wheel bursts at ~500px from top; each must cross actual prepends.
  const boundaries=[];
  for(let b=0;b<3;b++){
   const res=await runWheelBurst(500,32);
   assert(res.mounts.length>=1,'wheel burst '+b+' must trigger at least one prepend');
   for(const m of res.mounts)assert(m.delta<=24,'scroll prepend must stay bounded, got '+m.delta);
   boundaries.push(res);
  }
  // Check anchor preservation across an explicit scroll prepend step.
  const anchorDrift=await page.evaluate(async()=>{
   const tl=document.querySelector('[data-part="timeline"]'),el=tl.parentElement;
   el.scrollTop=500;el.dispatchEvent(new Event('scroll'));
   await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
   const beforeCount=tl.querySelectorAll('[data-mid]').length;
   el.scrollTop=200;
   const br=el.getBoundingClientRect(),anchor=[...tl.querySelectorAll('[data-mid]')].find(r=>r.getBoundingClientRect().bottom>br.top&&r.getBoundingClientRect().top<br.bottom);
   const beforeTop=anchor.getBoundingClientRect().top;
   el.dispatchEvent(new Event('scroll'));
   await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
   const afterCount=tl.querySelectorAll('[data-mid]').length;
   return{beforeCount,afterCount,drift:Math.abs(anchor.getBoundingClientRect().top-beforeTop)};
  });
  assert(anchorDrift.afterCount>anchorDrift.beforeCount,'anchor check must observe a prepend');
  assert(anchorDrift.drift<2,'reading anchor drifted '+anchorDrift.drift+'px on scroll prepend');
  // In-page controls remain responsive right after sustained wheel bursts.
  const pingStart=Date.now();
  await page.getByRole('button',{name:'In-page ping 0',exact:true}).click();
  await page.getByRole('button',{name:'In-page ping 1',exact:true}).waitFor();
  const pingMs=Date.now()-pingStart;
  assert(pingMs<1000,'in-page button took '+pingMs+'ms');
  const draft=page.getByLabel('In-page draft');
  await draft.fill('Still responsive after wheel');
  assert.equal(await draft.inputValue(),'Still responsive after wheel');
  // Reach every earlier message down to #1 without loss or duplicates.
  const reached=await page.evaluate(async()=>{
   const tl=document.querySelector('[data-part="timeline"]'),el=tl.parentElement;
   for(let i=0;i<30&&tl.querySelectorAll('[data-mid]').length<257;i++){
    const before=tl.querySelectorAll('[data-mid]').length;
    el.scrollTop=10;el.dispatchEvent(new Event('scroll'));
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    if(tl.querySelectorAll('[data-mid]').length<=before)break;
   }
   const ids=[...tl.querySelectorAll('[data-mid]')].map(r=>r.dataset.mid);
   return{count:ids.length,unique:new Set(ids).size,first:ids[0],last:ids.at(-1)};
  });
  assert.equal(reached.count,257,'all 257 messages reachable');
  assert.equal(reached.unique,257,'no duplicate message rows');
  assert.equal(reached.first,String(1).padStart(32,'0'),'reached oldest message #1');
  assert.equal(reached.last,String(257).padStart(32,'0'),'retained latest message #257');
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({surface:'Comic/'+engineName,width:1428,height:867,count:257,inPageMaxGapMs:inPage.maxGap,boundaryMaxGapMs:boundaries.map(b=>b.maxGap),mounts:boundaries.map(b=>b.mounts.map(m=>m.from+'->'+m.to)),anchorDriftPx:anchorDrift.drift,inPageControlMs:pingMs,reached,checks:['mel931-sustained-wheel','bounded-prepends','anchor','in-page-controls','reach-all']}));
  await page.close();
 }
}finally{await browser?.close();await new Promise(r=>server.close(r));fs.rmSync(work,{recursive:true,force:true});}})().catch(e=>{console.error(e.stack);process.exitCode=1;});
