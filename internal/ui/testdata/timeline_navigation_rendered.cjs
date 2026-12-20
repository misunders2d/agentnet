// Actual Timeline/MessageView: navigation reuses unchanged retained bubbles.
// Instrument only the real memoized component's invocation, not its output.
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http');
const {chromium}=require(process.env.AGENTNET_PLAYWRIGHT),web=path.resolve(__dirname,'../web'),work=fs.mkdtempSync(path.join(os.tmpdir(),'agentnet-timeline-navigation-'));
fs.cpSync(path.join(web,'src'),path.join(work,'src'),{recursive:true});
const aliases={'optimistic.mjs':'static/optimistic.mjs','pictures.mjs':'static/pictures.mjs','person-topics.mjs':'skins/shared/person-topics.mjs','reaction-preferences.mjs':'skins/shared/reaction-preferences.mjs','collective-mentions.mjs':'skins/shared/collective-mentions.mjs','drive-space.mjs':'skins/shared/drivespace.mjs','drive-setup.mjs':'skins/shared/drivespace-setup.mjs'};
for(const [a,b]of Object.entries(aliases))fs.copyFileSync(path.resolve(web,'../',b),path.join(work,'src',a));
const deps=process.env.AGENTNET_WEB_DEPS || path.join(web,'node_modules');
fs.symlinkSync(deps,path.join(work,'node_modules'),'dir');
const message=path.join(work,'src/features/Message.tsx'),original=fs.readFileSync(message,'utf8'),needle='function MessageView(p: MessageProps) {';
assert(original.includes(needle));fs.writeFileSync(message,original.replace(needle,needle+' window.fixture.renders.push(p.m.id);'));
if(process.env.AGENTNET_TIMELINE_BASELINE)fs.copyFileSync(process.env.AGENTNET_TIMELINE_BASELINE,path.join(work,'src/features/Conversation.timeline.tsx'));
const entry=`
import React,{useState} from 'react';import {createRoot} from 'react-dom/client';
import {Store} from './src/store';import {StoreContext} from './src/context';import {OwnedContext} from './src/owned';import {Timeline} from './src/features/Conversation.timeline';
const root=document.getElementById('root'),app=document.getElementById('app'),portals=document.getElementById('portals'),id=n=>String(n).padStart(32,'0');
window.fixture={renders:[]};const query=new URL(location).searchParams,count=Number(query.get('count'))||100;
const messages=Array.from({length:count},(_,i)=>({id:id(i+1),lid:id(i+1),dir:'out',from:'self/laptop',kind:'message',body:'Retained message '+(i+1),at:new Date(1793016000000+i*60000).toISOString(),can:['react'],reactions:[]}));
messages.at(-1).quote=id(count-12);
const overview={me:{address:'self/laptop'},person:{person:'self',label:'Me'},people:[],reminders:[]},dm={id:'chat',kind:'dm',peer:{person:'peer',label:'Peer'},messages,agents:[],guests:[]},ctx={conv:'chat',dm,thread:null,overview,names:{},canReply:true};
const store=new Store({platform:'daemon',workspace:{id:'navigation',state:'enrolled'},async api(){return{};}}),select=()=>{};
function App(){const [rows,setRows]=useState(messages);
fixture.move=(n,before)=>setRows(list=>{
 const copy=[...list], [row]=copy.splice(copy.findIndex(m=>m.id===id(n)),1);
 copy.splice(copy.findIndex(m=>m.id===id(before)),0,row);
 return copy;
});
fixture.remove=ids=>setRows(list=>list.filter(m=>!ids.includes(Number(m.id))));const [focus,setFocus]=useState(id(query.has('old')?1:count)),[seq,setSeq]=useState(0),[visit,setVisit]=useState({scope:'first'});return <div className="flex h-full flex-col"><nav><button onClick={()=>{setFocus(id(count-8));setSeq(s=>s+1);}}>Notification</button><button onClick={()=>{setFocus(id(count/2));setSeq(s=>s+1);}}>Middle</button><button onClick={()=>{setVisit({scope:'new'});setFocus(id(count));setSeq(s=>s+1);}}>New visit</button></nav><Timeline ctx={ctx} messages={rows} focus={focus} focusSeq={seq} readVisit={visit} selected={null} onSelect={select} empty={null}/><form data-conv="chat"><textarea aria-label="Draft"/></form></div>}
createRoot(app).render(<OwnedContext.Provider value={{root,app,portals}}><StoreContext.Provider value={store}><App/></StoreContext.Provider></OwnedContext.Provider>);
`;
const js=require(path.join(deps,'esbuild')).buildSync({stdin:{contents:entry,resolveDir:work,loader:'tsx'},bundle:true,format:'esm',target:'es2022',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},write:false}).outputFiles[0].text;
const styles=Object.fromEntries(['comic','office'].map(skin=>[skin,fs.readFileSync(path.resolve(web,'../static/skins',skin,'style.css'))]));
const server=http.createServer((q,r)=>{if(q.url==='/entry.mjs'){r.setHeader('Content-Type','text/javascript');return r.end(js)}if(q.url==='/style.css'||q.url==='/office.css'){r.setHeader('Content-Type','text/css');return r.end(styles[q.url==='/office.css'?'office':'comic'])}r.setHeader('Content-Type','text/html');r.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="data:,"><link rel="stylesheet" href="/'+(q.url.includes('skin=office')?'office.css':'style.css')+'"><style>body{margin:0}#root,#app{height:100vh}nav,form{padding:12px}nav button{min-height:44px;margin-right:20px}</style><div id="root" class="an-root"><div id="app" class="an-app"></div><div id="portals"></div></div><script type="module" src="/entry.mjs"></script>')});
(async()=>{let browser;try{await new Promise(r=>server.listen(0,'127.0.0.1',r));browser=await chromium.launch({headless:true,executablePath:process.env.AGENTNET_CHROMIUM});
 const failures=[];
 for(const skin of ['comic','office'])for(const width of [1440,390])for(const key of ['Tab','Shift+Tab']){
  const page=await browser.newPage({viewport:{width,height:900},reducedMotion:'reduce'});
  await page.goto('http://127.0.0.1:'+server.address().port+'/?count=256&skin='+skin);
  const earlier=page.getByRole('button',{name:'Earlier messages',exact:true});
  await earlier.waitFor({state:'attached'});
  const sample=()=>page.evaluate(async()=>{
   for(let frame=0;frame<5;frame++)await new Promise(requestAnimationFrame);
   const log=document.querySelector('[data-part=timeline]'),box=log.parentElement;
   const button=[...log.querySelectorAll('button')].find(el=>el.textContent==='Earlier messages');
   const r=button.getBoundingClientRect(), b=box.getBoundingClientRect();
   const rows=[...log.querySelectorAll('[data-mid]')];
   return {ids:rows.map(el=>el.dataset.mid),top:box.scrollTop,buttonTop:r.top-b.top,
    visible:r.top>=b.top-1&&r.bottom<=b.bottom+1,focused:document.activeElement===button,
    anchorFocused:document.activeElement===rows.at(-24),
    rowTop:rows.at(-24).getBoundingClientRect().top-b.top};
  });
  if(key==='Shift+Tab')await page.getByRole('textbox',{name:'Draft'}).click();
  const initial=await sample();
  for(let n=0;n<12;n++){
   await page.keyboard.press(key);
   if(await earlier.evaluate(el=>document.activeElement===el))break;
  }
  const focused=await sample();
  await page.keyboard.press(key==='Tab'?'Enter':'Space');
  const activated=await sample();
  console.log(JSON.stringify({skin,width,key,...Object.fromEntries(
   Object.entries({initial,focused,activated}).map(([name,{ids,...geometry}])=>[name,{count:ids.length,...geometry}]))}));
  try{
   assert.equal(initial.ids.length,24);
   assert.ok(focused.focused&&focused.visible,'focused Earlier messages must stay visible');
   assert.ok(!initial.visible&&focused.top<initial.top,'native focus should scroll the button into view');
   assert.deepEqual(focused.ids,initial.ids,'focus alone must not prepend');
   assert.equal(activated.ids.length,104,'activation must prepend exactly 80 rows');
   assert.deepEqual(activated.ids.slice(-24),initial.ids,'existing messages must stay in order');
   assert.ok(activated.anchorFocused&&activated.rowTop>=0,'focus must follow the visible reading anchor');
   assert.ok(Math.abs(activated.rowTop-focused.rowTop)<2,'activation must preserve the reading anchor');
   await page.mouse.move(width/2,450);
   await page.mouse.wheel(0,-activated.top);
   const wheel=await sample();
   assert.ok(wheel.ids.length>104&&wheel.ids.length<=120,'wheel must still preload a small page');
  }catch(error){failures.push(skin+' '+width+' '+key+': '+error.message);}
  await page.close();
 }
 assert.deepEqual(failures,[]);
 if(process.env.AGENTNET_EARLIER_KEYBOARD_ONLY)return;
 for(const width of [1440,390])for(const count of [100,1000]){
  const page=await browser.newPage({viewport:{width,height:900},reducedMotion:'reduce'}),errors=[];page.on('pageerror',e=>errors.push(String(e)));page.setDefaultTimeout(5000);
  await page.goto('http://127.0.0.1:'+server.address().port+'/?count='+count);
  const row=n=>page.locator('[data-mid="'+String(n).padStart(32,'0')+'"]');await row(count).waitFor();
  // Keep several pages mounted; navigation must not redraw any unchanged row.
  // Preparation reaches the top; automatic prepend may remove Earlier before
  // a click becomes actionable. Measured navigation below still uses real input.
  for(let i=0;i<20;i++){
   const before=await page.locator('[data-mid]').count();if(before>=Math.min(count,200))break;
   await page.locator('[data-part="timeline"]').evaluate(el=>{el.parentElement.scrollTop=0;});
   await page.waitForFunction(before=>document.querySelectorAll('[data-mid]').length>before,before);
  }
  const retained=await page.locator('[data-mid]').count();assert(retained>=Math.min(count,200));
  const visible=async n=>{await page.waitForFunction(id=>{const row=document.querySelector('[data-mid="'+id+'"]'),box=document.querySelector('[data-part="timeline"]').parentElement,r=row?.getBoundingClientRect(),b=box.getBoundingClientRect();return r&&r.bottom>b.top&&r.top<b.bottom;},String(n).padStart(32,'0'));};
  const measure=async(label,action,target,max)=>{await page.evaluate(()=>fixture.renders=[]);await action();await visible(target);const renders=await page.evaluate(()=>fixture.renders.length);assert(renders<=max,label+' redrew '+renders+' of '+retained+' retained bubbles');assert.equal(await row(target).locator('[data-message-bubble]').getAttribute('tabindex'),'0');assert.equal(await page.locator('[data-mid]').count(),retained);console.log(JSON.stringify({width,count,label,retained,renders}));};
  await measure('notification',()=>page.getByRole('button',{name:'Notification',exact:true}).click(),count-8,2);
  await measure('quote',()=>row(count).getByRole('button',{name:new RegExp('Retained message '+(count-12)+'$')}).click(),count-12,4);
  await measure('new-visit',()=>page.getByRole('button',{name:'New visit',exact:true}).click(),count,2);
  await measure('quote-after-new-visit',()=>row(count).getByRole('button',{name:new RegExp('Retained message '+(count-12)+'$')}).click(),count-12,4);
  await page.getByRole('textbox',{name:'Draft'}).fill('Keep typing');assert.equal(await page.getByRole('textbox',{name:'Draft'}).inputValue(),'Keep typing');assert.deepEqual(errors,[]);await page.close();
 }
 // A notification from an old reading position and a second exact jump
 // inside the intervening history must both land in the first visible page.
 for(const width of [1440,390]){
  const count=4000,page=await browser.newPage({viewport:{width,height:900},reducedMotion:'reduce'}),errors=[];
  page.on('pageerror',e=>errors.push(String(e)));page.setDefaultTimeout(5000);
  await page.goto('http://127.0.0.1:'+server.address().port+'/?old=1&count='+count);
  const row=n=>page.locator('[data-mid="'+String(n).padStart(32,'0')+'"]');
  await row(1).waitFor();
  assert.ok(await page.locator('[data-mid]').count()<=80);
  for(const [name,n] of [['Notification',count-8],['Middle',count/2]]){
   const control=page.getByRole('button',{name,exact:true});
   await control.evaluate(button=>button.addEventListener('pointerdown',e=>{if(e.isTrusted)window.started=e.timeStamp;},{once:true}));
   await control.click();
   const sample=await page.evaluate(id=>new Promise(resolve=>{
    const box=document.querySelector('[data-part="timeline"]').parentElement;
    function frame(){
     const r=document.querySelector('[data-mid="'+id+'"]')?.getBoundingClientRect(),b=box.getBoundingClientRect();
     const ms=performance.now()-window.started,visible=!!r&&r.bottom>b.top&&r.top<b.bottom;
     if(visible||ms>=1100)resolve({visible,ms,mounted:document.querySelectorAll('[data-mid]').length});else requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
   }),String(n).padStart(32,'0'));
   console.log(JSON.stringify({width,count,name,...sample}));
   assert.ok(sample.visible&&sample.ms<1100&&sample.mounted<=240,'distant jump '+JSON.stringify(sample));
   assert.equal(await row(1).count(),1,'previously revealed message retained');
   assert.equal(await row(count-8).count(),1);
   assert.equal(await row(n).locator('[data-message-bubble]').getAttribute('tabindex'),'0');
  }
  await page.getByRole('textbox',{name:'Draft'}).pressSequentially('Hello');
  assert.equal(await page.getByRole('textbox',{name:'Draft'}).inputValue(),'Hello');
  const settle=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))));
  const edges=()=>page.evaluate(()=>{
   const entries=[...document.querySelectorAll('[data-mid],[data-history-gap]')];
   return entries.flatMap((e,i)=>e.hasAttribute('data-history-gap')?[[Number(entries[i-1].dataset.mid),Number(entries[i+1].dataset.mid)]]:[]);
  });
  await settle();
  assert.equal((await edges()).length,2);
  for(const above of [true,false]){
   // Approach each gap from the middle page. Reveal the adjacent row on
   // the correct side, keeping the already visible reading position still.
   const index=above?0:1,[a,b]=(await edges())[index],anchor=above?b:a;
   const before=await page.locator('[data-history-gap]').nth(index).evaluate((gap,{above,anchor})=>{
    const log=gap.closest('[data-part=timeline]'),box=log.parentElement;
    box.scrollTop+=gap.getBoundingClientRect().top-box.getBoundingClientRect().top-(above?10:box.clientHeight-40);
    return log.querySelector('[data-mid="'+String(anchor).padStart(32,'0')+'"]').getBoundingClientRect().top;
   },{above,anchor});
   await row(above?b-1:a+1).waitFor({state:'attached'});await settle();
   const after=await row(anchor).evaluate(el=>el.getBoundingClientRect().top);
   assert.ok(Math.abs(after-before)<2,'jump page drifted '+(after-before));
  }
  const [a,b]=(await edges())[0];
  // A synced removal of either edge must not expand the entire gap.
  await page.evaluate(ids=>fixture.remove(ids),[a+1,b]);await row(b).waitFor({state:'detached'});await settle();
  await page.getByRole('textbox',{name:'Draft'}).press('!');
  await page.getByRole('button',{name:'Middle',exact:true}).click();await settle();
  const kept=await page.locator('[data-mid]').evaluateAll(els=>els.map(el=>Number(el.dataset.mid)));
  assert.ok(kept.length<=240,'intervening history grew without input: '+kept.length);
  assert.equal((await edges()).length,2);
  assert.ok(kept.every((id,i)=>i===0||id>kept[i-1]),'duplicate or reordered row');
  // A newly resolved order can move a boundary into another unloaded page.
  // The row moved, not the intervening pages.
  const [[left],[right,last]]=await edges();
  await page.evaluate(([n,to])=>fixture.move(n,to),[left+2,Math.floor((right+last)/2)]);
  await settle();
  const moved=await page.locator('[data-mid]').evaluateAll(els=>els.map(el=>Number(el.dataset.mid)));
  assert.ok(moved.length<=240,'order update materialized '+moved.length+' rows');
  assert.ok(kept.every(n=>moved.includes(n)),'order update hid a visited row');
  assert.equal(new Set(moved).size,moved.length,'duplicate across reordered gaps');
  assert.equal(await page.getByRole('textbox',{name:'Draft'}).inputValue(),'Hello!');
  assert.deepEqual(errors,[]);await page.close();
 }
}finally{await browser?.close();await new Promise(r=>server.close(r));fs.rmSync(work,{recursive:true,force:true});}})().catch(e=>{console.error(e.stack);process.exitCode=1});
