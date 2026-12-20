// The message rail (T3 Code's timeline minimap) in the packaged Comic and
// Office skins: a people-only DM, a group and an agent chat at 1440 and 390
// CSS px, with normal (640) and 10x (6400) message histories. Fictional data
// behind a fictional host API; no Hub, network or harness.
//   node message_rail_rendered.cjs        (AGENTNET_SCREENSHOTS for evidence)
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {chromium}=require(process.env.AGENTNET_PLAYWRIGHT||'playwright-core');
const assets=path.resolve(__dirname,'../static'),evidence=process.env.AGENTNET_SCREENSHOTS;
if(evidence)fs.mkdirSync(evidence,{recursive:true,mode:0o700});
const skins=(process.env.AGENTNET_RAIL_SKINS||'comic,office').split(',');
const manifest=id=>({...JSON.parse(fs.readFileSync(path.join(assets,'skins',id,'skin.json'))),digest:'0'.repeat(64)});
const hex=(n,len=32)=>n.toString(16).padStart(len,'0');
const agentID='e'.repeat(32),dmID='a'.repeat(64),groupID='b'.repeat(64),threadID='c'.repeat(32),base=Date.parse('2026-11-20T08:00:00Z');
const me={person:'1'.repeat(32),label:'Tester',address:'tester/laptop',state:'self',devices:[{address:'tester/laptop',fingerprint:'own'},{address:'tester/desk',fingerprint:'desk'}]};
const casey={person:'2'.repeat(32),label:'Casey',address:'casey/desktop',state:'pinned',devices:[]};
const robin={person:'3'.repeat(32),label:'Robin',address:'robin/phone',state:'pinned',devices:[]};
const LIMIT=1100;
// The first messages exercise the card's plain-text projection.
const special=[
 'Kickoff ||secret launch code|| for the harbor plan\nSecond line of the kickoff',
 '<img src=x onerror="window.railXss=1"> literal markup stays text',
 null, // deleted
 '', // attachment only
 // MEL-891: a 25-line message and a 25-line reply keep the card about five lines tall.
 Array.from({length:25},(_,j)=>'Long harbor log line '+(j+1)+' with enough words to wrap inside the card').join('\n'),
 Array.from({length:25},(_,j)=>'Long reply line '+(j+1)+' with enough words to wrap inside the card').join('\n'),
 '', // the next author's file-only message makes the long text above use its own remainder
];
const words=['Harbor schedule','Dock inventory','Crane maintenance','Ferry timetable','Pier lighting','Cargo manifest','Tide report','Berth plan'];
function dmMessages(count,people){
 return Array.from({length:count},(_,i)=>{
  const from=people[i%people.length],out=from===me;
  const body=i<special.length?special[i]:words[i%words.length]+' #'+(i+1)+'\nDetails for step '+(i+1)+': check the '+words[(i+3)%words.length].toLowerCase()+' and reply with any change before noon.';
  return {id:hex(i+1),lid:hex(i+1),dir:out?'out':'in',from:out?me.address:from.address,kind:'message',body:body??'',deleted:body===null?true:undefined,
   at:new Date(base+i*120e3).toISOString(),state:out?'delivered':'',actions:[],reactions:[],
   ...(i===3||i===6?{attachments:[{index:2,name:i===3?'berth-plan.pdf':'follow-up.pdf',size:2048,openable:true}]}:{})};
 });
}
function threadMessages(count){
 return Array.from({length:count},(_,i)=>{const out=i%2===0;
  return {id:hex(0x900000+i),dir:out?'out':'in',from:me.address,to:me.address,kind:out?'question':'answer',body:out?'Question '+(i/2+1)+': what changed in the build?':'Answer '+((i-1)/2+1)+': the build now runs the rail check.\nMore detail on the second line.',
   at:new Date(base+i*60e3).toISOString(),state:out?'answered':'',author:{label:out?'You':'Codex'},...(out?{target:{address:me.address,fingerprint:'own',agent_id:agentID}}:{})};});
}
let fixture;
function reset(count){
 const dm={id:dmID,created:new Date(base).toISOString(),kind:'dm',peer:casey,mine:true,role:'member',members:[me,casey],agents:[],guests:[],frozen:'',messages:dmMessages(count,[casey,me]),topics:[],can_send:true};
 const group={id:groupID,created:new Date(base).toISOString(),kind:'group',title:'Harbor crew',peer:casey,mine:true,role:'admin',members:[me,casey,robin],agents:[],guests:[],frozen:'',messages:dmMessages(60,[casey,robin,me]),topics:[],can_send:true};
 const thread={id:threadID,peer:me.address,key:{pinned:'own'},approved:true,task_grant:'',messages:threadMessages(40)};
 const row=(v,title)=>({id:v.id,created:v.created,peer:v.peer,kind:v.kind,role:v.role,count:v.messages.length,title,last:v.messages.at(-1).body.split('\n')[0],last_at:v.messages.at(-1).at,unread:0,held:0,waiting:0,guests:0});
 fixture={views:{[dmID]:dm,[groupID]:group},threads:{[threadID]:thread}};
 fixture.overview={version:'fictional',seq:1,topic_list:true,me:{address:me.address,fingerprint:'own'},person:me,persons:true,agents:true,files:{max_count:8,max_file:10485760,max_message:20971520},controls:false,role:'person',people:[casey,robin],review:[],links:[],reminders:[],
  threads:[{id:threadID,peer:me.address,agent_host:me.address,agent_key:'own',agent_id:agentID,title:'Build check',last:'Answer',last_at:thread.messages.at(-1).at,count:thread.messages.length,review:0,unread:0,running:0,waiting:false,state:'active',quiet_since:thread.messages.at(-1).at}],
  dms:[row(dm,'Casey'),row(group,'Harbor crew')],directory:{current:true,members:[me,casey,robin].map(p=>({address:p.address,presence:'connected'}))},quarantine:[],needs_you:[],held:[],agent_devices:[me.address]};
 fixture.overview.me.agent=true;
}
const json=(res,v)=>{res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(v));};
const server=http.createServer(async(req,res)=>{
 const u=new URL(req.url,'http://127.0.0.1'),p=u.pathname;
 if(p==='/favicon.ico'||/^\/assets\/icon-(192|512)\.png$/.test(p)){res.writeHead(204).end();return;}
 if(p==='/'){res.setHeader('Content-Type','text/html');res.end(fs.readFileSync(path.join(assets,'index.html')));return;}
 if(p==='/assets/skins/index.json'){json(res,['comic','office'].map(manifest));return;}
 if(p.startsWith('/assets/')){
  let file=path.resolve(assets,p.slice('/assets/'.length));
  const office=path.join(assets,'skins/office')+path.sep;
  if(file.startsWith(office)&&!fs.existsSync(file))file=path.join(assets,'skins/comic',file.slice(office.length)); // as static/skins.go serves Office's unchanged files
  if(file.startsWith(assets+path.sep)&&fs.existsSync(file)&&fs.statSync(file).isFile()){res.setHeader('Content-Type',/\.(mjs|js)$/.test(file)?'text/javascript':file.endsWith('.css')?'text/css':file.endsWith('.json')?'application/json':file.endsWith('.woff2')?'font/woff2':'application/octet-stream');res.end(fs.readFileSync(file));return;}
 }
 if(p==='/api/workspaces'){json(res,[{id:'default',handle:'d'.repeat(32),state:'enrolled',name:'Fictional harbor workspace',address:me.address,realm:'3'.repeat(32),endpoint:'https://fixture.invalid'}]);return;}
 if(p.endsWith('/events')){res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache'});res.write(': ready\n\n');return;}
 const api=p.replace(/^\/workspaces\/default\/[a-f0-9]{32}/,'');
 if(api.startsWith('/api/')){
  for await(const _ of req);
  if(api==='/api/overview'){json(res,fixture.overview);return;}
  if(api==='/api/dm'){json(res,fixture.views[u.searchParams.get('id')]);return;}
  if(api==='/api/thread'){json(res,fixture.threads[u.searchParams.get('id')]);return;}
  if(api==='/api/agents'){json(res,{host:me.address,local:true,harnesses:[],agents:[{record:{v:1,id:agentID,host:me.address,host_key:'own',label:'Codex',ts:1,harness:'codex'},enabled:true,default:true,responder:{ready:true}}]});return;}
  if(api==='/api/groups/invitations'){json(res,[]);return;}
  if(api==='/api/typing/status'){json(res,{send:false,scopes:[]});return;}
  if(api==='/api/topics'){json(res,{topics:[],matched:0});return;}
  json(res,{});return;
 }
 res.writeHead(404).end('No rail fixture route');
});
const frames=page=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
// Input-to-visible: the trusted input's timestamp, then the first frame the condition holds.
async function since(page,type,act,cond,arg){
 await page.evaluate(type=>{window.railInput=null;document.addEventListener(type,e=>{if(e.isTrusted&&window.railInput===null)window.railInput=performance.now();},{capture:true});},type);
 await act();
 // Polled every frame: the figure includes up to one frame of polling.
 await page.waitForFunction(cond,arg,{polling:'raf'});
 const ms=await page.evaluate(()=>window.railInput===null?null:performance.now()-window.railInput);
 assert.notEqual(ms,null,'trusted '+type+' recorded');
 return Math.round(ms);
}
(async()=>{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const origin='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({headless:true,executablePath:process.env.AGENTNET_CHROMIUM||'/usr/bin/chromium'});
 const results=[];
 try{
  for(const skin of skins)for(const [history,count] of [['normal',640],['10x',6400]])for(const width of [1440,390]){
   reset(count);
   const phone=width<=400,wide=!phone;
   const context=await browser.newContext({viewport:{width,height:900},deviceScaleFactor:2,hasTouch:phone,isMobile:phone,reducedMotion:'reduce'});
   await context.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
   await context.addInitScript(skin=>{try{localStorage.setItem('agentnet.skin',skin);}catch{}},skin);
   const page=await context.newPage(),errors=[];page.setDefaultTimeout(10000);
   page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
   const row={skin,history,width};
   await page.goto(origin+'/?skin='+skin+'#conv='+dmID+'&workspace=default');
   const log=page.locator('[data-part=timeline]');await log.waitFor();
   await page.locator('[data-mid="'+hex(count)+'"]').waitFor();
   const rail=page.locator('[data-part=message-rail]'),ticks=page.locator('[data-part=message-rail-ticks]');
   if(phone){
    // Touch and narrow: no rail, no reserved column, no page overflow.
    assert.equal(await rail.isVisible(),false,'rail hidden at '+width);
    assert.equal(await rail.locator('[data-rail-tick]').count(),0,'hidden rail should build no ticks');
    assert.equal(await log.getAttribute('data-rail'),null,'no rail padding on a phone');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'no horizontal overflow');
    if(evidence&&history==='normal')await page.screenshot({path:path.join(evidence,'rail-'+skin+'-'+width+'.png')});
    assert.deepEqual(errors,[]);results.push({...row,rail:'hidden'});console.log(JSON.stringify({...row,rail:'hidden',result:'PASS'}));await context.close();continue;
   }
   await ticks.waitFor();
   await page.locator('[data-rail-tick][data-in-view=true]').first().waitFor({state:'attached'});
   if(history==='10x'){
    // A fine-pointer window can narrow and widen without reopening the chat.
    await page.setViewportSize({width:590,height:900});
    await rail.waitFor({state:'hidden'});
    await page.waitForFunction(()=>!document.querySelector('#skin').shadowRoot.querySelector('[data-rail-tick]'));
    await page.setViewportSize({width,height:900});
    await ticks.waitFor();
    await page.locator('[data-rail-tick][data-in-view=true]').first().waitFor({state:'attached'});
   }
   const geo=await page.evaluate(()=>{const s=document.querySelector('#skin').shadowRoot,r=s.querySelector('[data-part=message-rail-ticks]').getBoundingClientRect(),bubbles=[...s.querySelectorAll('[data-part=bubble]')].map(b=>b.getBoundingClientRect().left),ticks=s.querySelectorAll('[data-rail-tick]').length,log=s.querySelector('[data-part=timeline]'),box=log.parentElement;
    return {right:r.right,height:r.height,firstBubble:Math.min(...bubbles),ticks,pad:log.dataset.rail||'',overflow:box.scrollWidth>box.clientWidth};});
   assert(geo.right<=geo.firstBubble,'rail stays clear of message bubbles: '+JSON.stringify(geo));
   assert.equal(geo.overflow,false,'timeline has no horizontal overflow');
   assert(geo.ticks>=2&&geo.ticks<=Math.floor(geo.height/5)+2,'ticks never overflow the rail: '+JSON.stringify(geo));
   assert.equal(await page.locator('[data-rail-tick][data-in-view=true]').last().getAttribute('data-rail-tick').then(t=>t.split(' ').includes(hex(count))),true,'latest message tick lit at the bottom');
   Object.assign(row,{ticks:geo.ticks,pad:geo.pad||'gutter'});
   // At rest the rail is one thin line with a lit segment; the ladder is hidden.
   const line=page.locator('[data-part=message-rail-line]');
   const rest=await page.evaluate(()=>{const s=document.querySelector('#skin').shadowRoot,l=s.querySelector('[data-part=message-rail-line]'),seg=l.firstElementChild,ladder=s.querySelector('[data-rail-tick]').parentElement;
    return {line:getComputedStyle(l).opacity,width:l.getBoundingClientRect().width,seg:!seg.hidden&&seg.getBoundingClientRect().height>0,ladder:getComputedStyle(ladder).opacity};});
   assert(rest.line==='1'&&rest.width<=3&&rest.seg&&rest.ladder==='0','rest shows a thin line with a lit segment, ladder hidden: '+JSON.stringify(rest));
   if(evidence&&history==='normal')await page.screenshot({path:path.join(evidence,'rail-'+skin+'-'+width+'-rest.png')});
   // Hover: the ladder opens and the card appears with the message's first line and the reply.
   const box=await ticks.boundingBox();
   row.hoverMs=await since(page,'mousemove',()=>page.mouse.move(box.x+box.width/2,box.y+box.height-2),()=>!!document.querySelector('#skin').shadowRoot.querySelector('[data-part=message-rail-card]'));
   const card=page.locator('[data-part=message-rail-card]');
   assert.match(await card.innerText(),/#\d+/,'card names the hovered message');
   assert.equal(await line.getAttribute('data-open'),'true','hover opens the ladder');
   assert.match(await card.locator('[data-part=message-rail-time]').innerText(),/\d:\d\d/,'card says when the message was sent');
   if(evidence&&history==='normal')await page.screenshot({path:path.join(evidence,'rail-'+skin+'-'+width+'-hover.png')});
   await page.mouse.move(box.x+box.width+300,box.y);await card.waitFor({state:'detached'});
   // Click the top tick: the first message comes into view, in a bounded number of rows.
   row.clickMs=await since(page,'click',()=>page.mouse.click(box.x+box.width/2,box.y+1),id=>{const s=document.querySelector('#skin').shadowRoot,el=s.querySelector('[data-mid="'+id+'"]');if(!el)return false;const b=s.querySelector('[data-part=timeline]').parentElement.getBoundingClientRect(),r=el.getBoundingClientRect();return r.bottom>b.top&&r.top<b.bottom;},hex(1));
   await page.waitForTimeout(1500);
   row.rowsAfterFarJump=await page.locator('[data-part=timeline] [data-mid]').count();
   assert(row.rowsAfterFarJump<=200,'a far jump mounts one page, not the history: '+row.rowsAfterFarJump);
   await page.waitForFunction(()=>document.querySelector('#skin').shadowRoot.querySelector('[data-rail-tick][data-in-view=true]')?.dataset.railTick.split(' ').includes('00000000000000000000000000000001'));
   // Keyboard: focus ring, Home/arrows move the card, Escape hides it, Enter jumps.
   await page.locator('[data-part=composer] textarea').first().focus().catch(()=>{});
   await ticks.focus();await page.keyboard.press('Home');
   const ring=await ticks.evaluate(b=>({visible:b.matches(':focus-visible'),outline:getComputedStyle(b).outlineStyle,width:getComputedStyle(b).outlineWidth}));
   assert(ring.visible&&ring.outline!=='none'&&parseFloat(ring.width)>=2,'visible focus ring: '+JSON.stringify(ring));
   const text=async()=>(await card.innerText()).replace(/\s+/g,' ');
   const first=await text();
   assert(first.includes('Kickoff')&&!first.includes('secret launch code')&&!first.includes('||'),'spoiler stays hidden: '+first);
   await page.keyboard.press('ArrowDown');const second=await text();
   assert(second.includes('<img src=x onerror')&&await page.evaluate(()=>window.railXss===undefined),'markup is literal text: '+second);
   await page.keyboard.press('ArrowDown');assert((await text()).includes('Deleted message'),'deleted message titled');
   await page.keyboard.press('ArrowDown');assert((await text()).includes('berth-plan.pdf'),'attachment-only titled by its file');
   // Card size: the snippet is clamped to 3 lines (title 1 line, sender 1 line), the full text stays in the DOM.
   const size=()=>card.evaluate(c=>{const s=c.lastElementChild,lh=parseFloat(getComputedStyle(s).lineHeight),cs=getComputedStyle(c);
    return {lh,snippet:s.getBoundingClientRect().height,clipped:s.scrollHeight>s.clientHeight+1,text:s.textContent,display:getComputedStyle(s).display,
     lines:(c.clientHeight-parseFloat(cs.paddingTop)-parseFloat(cs.paddingBottom))/lh};});
   await page.keyboard.press('Home');const short=await size();
   assert(!short.clipped&&short.snippet<=short.lh*3+1,'short card unclamped: '+JSON.stringify(short));
   for(let k=0;k<4;k++)await page.keyboard.press('ArrowDown');
   const long=await size();
   assert(long.text.includes('Long reply line 25'),'reply text kept, only clipped visually: '+long.text.slice(-60));
   assert(long.clipped&&long.snippet<=long.lh*3+1&&long.lines<=5.5,'long reply card stays about 5 lines: '+JSON.stringify({...long,text:undefined}));
   await page.keyboard.press('ArrowDown');const longOwn=await size();
   assert(longOwn.text.includes('Long reply line 20'),'the card falls back to the selected message body');
   assert(longOwn.clipped&&longOwn.snippet<=longOwn.lh*3+1&&longOwn.lines<=5.5,'own-text fallback stays about 5 lines: '+JSON.stringify({...longOwn,text:undefined}));
   if(evidence&&history==='normal')await page.screenshot({path:path.join(evidence,'rail-'+skin+'-'+width+'-long.png')});
   Object.assign(row,{longCardLines:Math.round(long.lines*10)/10});
   await page.keyboard.press('Home');for(let k=0;k<3;k++)await page.keyboard.press('ArrowDown');
   await page.keyboard.press('Escape');await card.waitFor({state:'detached'});
   await page.keyboard.press('End');
   row.enterMs=await since(page,'keydown',()=>page.keyboard.press('Enter'),id=>{const s=document.querySelector('#skin').shadowRoot,el=s.querySelector('[data-mid="'+id+'"]');if(!el)return false;const b=s.querySelector('[data-part=timeline]').parentElement.getBoundingClientRect(),r=el.getBoundingClientRect();return r.bottom>b.top&&r.top<b.bottom;},hex(count));
   assert.equal(await ticks.evaluate(b=>b.getRootNode().activeElement===b),true,'focus stays on the rail after Enter');
   await page.keyboard.press('Home');
   row.spaceMs=await since(page,'keydown',()=>page.keyboard.press(' '),id=>{const s=document.querySelector('#skin').shadowRoot,el=s.querySelector('[data-mid="'+id+'"]');if(!el)return false;const b=s.querySelector('[data-part=timeline]').parentElement.getBoundingClientRect(),r=el.getBoundingClientRect();return r.bottom>b.top&&r.top<b.bottom;},hex(1));
   // Scrolling: in-view strips follow without layout reads; frame gaps recorded.
   const scroll=await page.evaluate(async()=>{const s=document.querySelector('#skin').shadowRoot,box=s.querySelector('[data-part=timeline]').parentElement;const gaps=[];let last=performance.now();box.scrollTop=box.scrollHeight;await new Promise(r=>requestAnimationFrame(r));
    for(let i=0;i<60;i++){box.scrollTop-=120;await new Promise(r=>requestAnimationFrame(r));const now=performance.now();gaps.push(now-last);last=now;}
    gaps.sort((a,b)=>a-b);return {p50:Math.round(gaps[30]),max:Math.round(gaps.at(-1)),lit:s.querySelectorAll('[data-rail-tick][data-in-view=true]').length};});
   assert(scroll.lit>=1,'strips in view stay lit while scrolling');
   row.scrollFrameP50=scroll.p50;row.scrollFrameMax=scroll.max;
   for(const k of ['hoverMs','clickMs','enterMs','spaceMs'])assert(row[k]<LIMIT,k+' '+row[k]+'ms');
   // The group and the agent chat show the rail too.
   for(const [name,title,last] of [['group','Harbor crew',hex(60)],['agent','Codex',hex(0x900000+39)]]){
    await page.locator('[data-part=chat-row]').filter({hasText:title}).first().click();
    await page.locator('[data-part=timeline] [data-mid="'+last+'"]').waitFor();
    await page.waitForFunction(()=>document.querySelector('#skin').shadowRoot.querySelectorAll('[data-part=timeline]').length===1);
    await ticks.waitFor();
    const n=await page.locator('[data-rail-tick]').count();assert(n>=2,name+' rail ticks');
    const b=await ticks.boundingBox();await page.mouse.move(b.x+b.width/2,b.y+b.height/2);await card.waitFor();
    row[name]=(await text()).slice(0,60);
    if(evidence&&history==='normal')await page.screenshot({path:path.join(evidence,'rail-'+skin+'-'+width+'-'+name+'.png')});
   }
   if(history==='10x'){
    // MEL-942: each Earlier page observes only the rows it adds. No press
    // rescans every retained row, and the rail still lights revealed rows.
    await page.locator('[data-part=chat-row]').filter({hasText:'Casey'}).first().click();
    await page.locator('[data-part=timeline] [data-mid="'+hex(count)+'"]').waitFor();
    await page.waitForFunction(()=>document.querySelector('#skin').shadowRoot.querySelectorAll('[data-part=timeline]').length===1);
    await page.locator('[data-rail-tick][data-in-view=true]').first().waitFor({state:'attached'});
    await page.evaluate(()=>{const s=document.querySelector('#skin').shadowRoot,qsa=Element.prototype.querySelectorAll;window.railRescans=0;window.railQsa=qsa;
     Element.prototype.querySelectorAll=function(sel){const log=s.querySelector('[data-part=timeline]');if(String(sel).includes('data-mid')&&log&&(this===log||this.contains(log)))window.railRescans++;return qsa.call(this,sel);};});
    const mounted=()=>page.evaluate(()=>document.querySelector('#skin').shadowRoot.querySelectorAll('[data-part=timeline] [data-mid]').length);
    const before=await mounted();
    for(let k=0;k<5;k++){const n=await mounted();await page.locator('[data-part=timeline] > button',{hasText:'Earlier messages'}).click();await page.waitForFunction(n=>document.querySelector('#skin').shadowRoot.querySelectorAll('[data-part=timeline] [data-mid]').length>n,n);await frames(page);}
    row.earlierRows=(await mounted())-before;
    row.earlierRescans=await page.evaluate(()=>{Element.prototype.querySelectorAll=window.railQsa;return window.railRescans;});
    assert(row.earlierRows>=5*80,'five Earlier presses reveal five pages: '+row.earlierRows);
    assert.equal(row.earlierRescans,0,'an Earlier press rescanned every retained row');
    await page.evaluate(()=>document.querySelector('#skin').shadowRoot.querySelector('[data-part=timeline] [data-mid]').scrollIntoView({block:'start'}));
    await page.waitForFunction(()=>{const s=document.querySelector('#skin').shadowRoot,b=s.querySelector('[data-part=timeline]').parentElement.getBoundingClientRect();
     const top=[...s.querySelectorAll('[data-part=timeline] [data-mid]')].find(r=>{const x=r.getBoundingClientRect();return x.bottom>b.top&&x.top<b.bottom;});
     return !!top&&[...s.querySelectorAll('[data-rail-tick][data-in-view=true]')].some(t=>t.dataset.railTick.split(' ').includes(top.dataset.mid));});
   }
   assert.deepEqual(errors,[]);
   results.push(row);console.log(JSON.stringify({...row,result:'PASS'}));
   await context.close();
  }
 }finally{await browser.close();server.close();}
 console.log('message rail PASS '+results.length);
})().catch(e=>{console.error(e);process.exitCode=1;server.close();});
