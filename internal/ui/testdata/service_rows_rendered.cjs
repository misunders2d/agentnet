// A run of participation records is one quiet centered line that says what came
// of it ("Your agent left"), never a card or a pile of lines (owner, 2026-11-27
// and 2026-12-25). Pressing it shows each record in full. Synthetic data only.
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http');
const {execFileSync}=require('node:child_process'),{chromium}=require(process.env.AGENTNET_PLAYWRIGHT);
const web=path.resolve(__dirname,'../web'),work=fs.mkdtempSync(path.join(os.tmpdir(),'agentnet-service-rows-'));
const entry=`
import React from 'react';import {createRoot} from 'react-dom/client';
import {Store} from './src/store';import {StoreContext} from './src/context';import {OwnedContext} from './src/owned';
import {Conversation} from './src/features/Conversation';
const root=document.getElementById('root'),app=document.getElementById('app'),portals=document.getElementById('portals');
const self={person:'self',label:'Fixture owner',address:'self/laptop',fingerprint:'self-key',state:'self',admin:true},other={person:'peer',label:'Fixture peer',address:'peer/desktop',fingerprint:'peer-key',state:'pinned'};
const agent={pid:'agent-one',host:self,agent_id:'1'.repeat(32),state:'active',state_text:'Active',host_here:true,shared:['m0'],missing:16,can_ask:true,can_dismiss:true,inviter:self,invited:'2026-11-25T13:21:00Z',tasks_from:[],held:0,can_decide:false};
const at=i=>new Date(Date.parse('2026-11-25T13:00:00Z')+i*60000).toISOString();
const messages=[{id:'m0',lid:'m0',from:other.address,dir:'in',kind:'message',body:'Here is the price list for the overstock items.',at:at(0)}];
const kinds=[['invite','Fixture owner invited the agent into this group.'],['accept','The agent joined this group.'],['dismiss','Fixture owner dismissed the agent.']];
for(let i=0;i<9;i++){const [type,event]=kinds[i%3];messages.push({id:'e'+i,lid:'e'+i,from:self.address,dir:'out',kind:'event',event,event_type:type,event_by:'You',pid:'agent-one',at:at(i+1)});}
messages.push({id:'m1',lid:'m1',from:other.address,dir:'in',kind:'message',body:'Thanks, that is clear.',at:at(12)});
// Two agents of one person with one name, a person's own agent back again, and an invitation still open.
const visitor=(pid,host,id,more)=>({...agent,pid,host,agent_id:id.repeat(32),host_here:false,...more}),spare={...self,address:'self/desktop'};
const second=[visitor('two',self,'1'),visitor('three',spare,'2'),visitor('four',other,'3',{inviter:other}),visitor('five',other,'3',{inviter:other}),visitor('six',other,'4',{state:'invited'})];
for(const [i,[pid,type,by]] of [['two','accept','You'],['three','accept','You'],['four','dismiss','Fixture peer'],['five','accept','Fixture peer'],['five','invite','Fixture peer'],['six','invite','You']].entries())messages.push({id:'f'+i,lid:'f'+i,from:self.address,dir:'out',kind:'event',event:kinds.find(k=>k[0]===type)[1],event_type:type,event_by:by,pid,at:at(13+i)});
const group={seq:1,id:'group-one',kind:'group',title:'Fixture group',role:'member',members:[self,other],peer:other,created:'2026-01-01T00:00:00Z',messages,agents:[agent,...second],guests:[]};
const overview={seq:1,version:'fixture',role:'person',groups:true,agents:true,me:{address:self.address,fingerprint:self.fingerprint},person:{...self,devices:[]},people:[other],dms:[group],threads:[],needs_you:[],agent_devices:[self.address]};
const host={platform:'daemon',workspace:{id:'service-rows',state:'enrolled'},listen(){return()=>{}},async api(p){
 if(p.startsWith('/api/overview'))return structuredClone(overview);
 if(p.startsWith('/api/dm?'))return structuredClone(group);
 if(p.startsWith('/api/agents'))return {agents:[]};if(p.startsWith('/api/typing'))return {typists:[]};return {};
}};
const store=new Store(host);window.fixture={store,arrive(){group.seq++;group.messages.push({id:'late',lid:'late',from:self.address,dir:'out',kind:'event',event:kinds[2][1],event_type:'dismiss',event_by:'You',pid:'two',at:at(30)});return store.refreshOpen();}};
await store.start();await store.openChat({kind:'dm',id:'group-one'});
createRoot(app).render(<OwnedContext.Provider value={{root,app,portals}}><StoreContext.Provider value={store}><div style={{height:'100vh',display:'flex',flexDirection:'column'}}><Conversation o={{kind:'dm',id:'group-one'}}/></div></StoreContext.Provider></OwnedContext.Provider>);
`;
const aliases={'optimistic.mjs':'static/optimistic.mjs','pictures.mjs':'static/pictures.mjs','person-topics.mjs':'skins/shared/person-topics.mjs','reaction-preferences.mjs':'skins/shared/reaction-preferences.mjs','collective-mentions.mjs':'skins/shared/collective-mentions.mjs','drive-space.mjs':'skins/shared/drivespace.mjs','drive-setup.mjs':'skins/shared/drivespace-setup.mjs'};
// Each built-in skin: Comic is the source; Office overlays its skin files (build.sh).
const bundles={};
for(const skin of ['comic','office']){
 const dir=path.join(work,skin);fs.mkdirSync(dir);
 fs.cpSync(path.join(web,'src'),path.join(dir,'src'),{recursive:true});
 if(skin==='office')for(const f of fs.readdirSync(path.resolve(web,'../skins/office/overlay')))fs.copyFileSync(path.resolve(web,'../skins/office/overlay',f),path.join(dir,'src/skin',f));
 for(const [a,b] of Object.entries(aliases))fs.copyFileSync(path.resolve(web,'../',b),path.join(dir,'src',a));
 fs.symlinkSync(path.join(web,'node_modules'),path.join(dir,'node_modules'),'dir');
 const js=require(path.join(web,'node_modules/esbuild')).buildSync({stdin:{contents:entry,resolveDir:dir,loader:'tsx'},bundle:true,format:'esm',target:'es2022',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},write:false}).outputFiles[0].text;
 execFileSync(process.execPath,[path.join(web,'node_modules/@tailwindcss/cli/dist/index.mjs'),'-i',path.join(dir,'src/styles.css'),'-o',path.join(dir,'style.css'),'--minify'],{cwd:dir,stdio:'pipe'});
 bundles[skin]={js,css:fs.readFileSync(path.join(dir,'style.css'))};
}
const server=http.createServer((req,res)=>{const [skin,file]=req.url.slice(1).split('/');const b=bundles[skin];if(b&&file==='entry.mjs'){res.setHeader('Content-Type','text/javascript');return res.end(b.js)}if(b&&file==='style.css'){res.setHeader('Content-Type','text/css');return res.end(b.css)}res.setHeader('Content-Type','text/html');res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Service rows fixture</title><link rel="icon" href="data:,"><link rel="stylesheet" href="/'+(bundles[skin]?skin:'comic')+'/style.css"><div id="root" class="an-root"><div id="app" class="an-app"></div><div id="portals"></div></div><script type="module" src="/'+(bundles[skin]?skin:'comic')+'/entry.mjs"></script>')});
(async()=>{let browser;const reports=[];try{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));browser=await chromium.launch({headless:true,executablePath:process.env.AGENTNET_CHROMIUM||undefined});
 for(const skin of ['comic','office'])for(const width of [1440,390]){
  const page=await browser.newPage({viewport:{width,height:900},deviceScaleFactor:2}),errors=[];page.on('pageerror',e=>errors.push(String(e)));page.setDefaultTimeout(5000);
  await page.goto('http://127.0.0.1:'+server.address().port+'/'+skin+'/');
  const rows=page.locator('[data-event=participation]');await rows.first().waitFor();
  assert.equal(await rows.count(),2,'one line for each run');
  if(process.env.AGENTNET_SERVICE_ROWS_EVIDENCE)await page.screenshot({path:process.env.AGENTNET_SERVICE_ROWS_EVIDENCE+'-'+skin+'-'+width+'.png'});
  const said=async i=>(await rows.nth(i).innerText()).replace(/\s+/g,' ').trim(),time=/ · \d{1,2}:\d{2}( [AP]M)?$/;
  assert.match(await said(0),time);assert.equal((await said(0)).replace(time,''),'Your agent on Laptop joined and left');
  // Whoever left and came back in one run joined; a device only where two would read alike; an open invitation is its own words.
  assert.equal((await said(1)).replace(time,''),'Your agent on Laptop, your agent on Desktop and Fixture peer’s agent on Desktop joined · You invited Fixture peer’s agent on Desktop');
  assert.equal(await page.locator('[data-message-ids]').first().getAttribute('data-message-ids'),'e0 e1 e2 e3 e4 e5 e6 e7 e8','every record stays readable and reachable');
  const box=await rows.nth(0).boundingBox();assert(box.height<=(width===390?46:34),skin+' '+width+': folded row '+box.height);
  const look=await rows.nth(0).evaluate(n=>{const c=getComputedStyle(n);return {border:c.borderTopWidth,bg:c.backgroundColor,img:n.querySelectorAll('img,svg:not([aria-hidden])').length,size:getComputedStyle(n.querySelector('button')).fontSize}});
  assert.deepEqual(look,{border:'0px',bg:'rgba(0, 0, 0, 0)',img:0,size:'14px'});
  // Keyboard: the arrow keys reach the line from a neighbouring message, Enter opens it.
  const line=rows.nth(0).getByRole('button').first();
  await line.focus();await page.keyboard.press('ArrowDown');
  assert.equal(await line.evaluate(b=>document.activeElement!==b),true,'ArrowDown leaves the line');
  await page.keyboard.press('ArrowUp');assert.equal(await line.evaluate(b=>document.activeElement===b),true,'ArrowUp returns to the line');
  await page.keyboard.press('Enter');assert.equal(await line.getAttribute('aria-expanded'),'true');
  const records=rows.nth(0).locator('[data-event-record]');assert.equal(await records.count(),6,'an invitation that was taken up is told by its joining');
  for(let i=0;i<6;i++){const h=(await records.nth(i).boundingBox()).height;assert(h<=(width===390?62:40),'one plain line each '+h);}
  // Each saw-N button's hit area is its own: a neighbouring row never takes its click.
  assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll('[data-event-details] [data-event-action]')].map(b=>{const r=b.getBoundingClientRect();return [r.top+1,r.top+r.height/2,r.bottom-1].every(y=>document.elementFromPoint(r.left+r.width/2,y)?.closest('[data-event-action]')===b)}).filter(ok=>!ok)),[],'service buttons keep their own hit area');
  const joined=await records.nth(0).innerText();for(const part of ['joined to help','invited by you','saw 17 messages'])assert(joined.includes(part),part+' in '+JSON.stringify(joined));
  assert.match(await records.nth(1).innerText(),/left · dismissed by you/);
  const sawButton=records.nth(0).getByRole('button',{name:/ saw 17 messages, show them$/});
  await sawButton.focus();await page.keyboard.press('Enter');await page.getByRole('dialog').waitFor();await page.keyboard.press('Escape');await page.getByRole('dialog').waitFor({state:'hidden'});
  // The dialog hands focus back after it closes, a frame later.
  await sawButton.evaluate(b=>new Promise((ok,fail)=>{const end=Date.now()+2000;(function wait(){if(document.activeElement===b)ok();else if(Date.now()>end)fail(Error('focus returns to the service button'));else requestAnimationFrame(wait)})()}));
  await sawButton.click();await page.getByRole('dialog').waitFor();
  if(process.env.AGENTNET_SERVICE_ROWS_EVIDENCE)await page.screenshot({path:process.env.AGENTNET_SERVICE_ROWS_EVIDENCE+'-'+skin+'-sheet-'+width+'.png'});
  await page.keyboard.press('Escape');await page.getByRole('dialog').waitFor({state:'hidden'});
  await line.click();assert.equal(await records.count(),0,'a second press folds it again');
  // Someone leaves while the last line is open: the same line grows and stays open.
  await rows.nth(1).getByRole('button').first().click();const before=await rows.nth(1).locator('[data-event-record]').count();
  await page.evaluate(()=>window.fixture.arrive());await page.waitForFunction(()=>document.querySelector('[data-message-ids$=" late"]'));
  assert.equal(await rows.count(),2,'the newcomer joins the last line');assert.equal(await rows.nth(1).locator('[data-event-record]').count(),before+1,'open details stay open and show the new record');
  assert.deepEqual(errors,[]);reports.push({skin,width,row:box.height});await page.close();
 }
 console.log(JSON.stringify({ok:true,reports,scope:'a run of participation records is one quiet line; each record in full and what it saw open by mouse and keyboard'}));
 }finally{await browser?.close();await new Promise(r=>server.close(r));fs.rmSync(work,{recursive:true,force:true})}
})().catch(e=>{console.error(e.stack);process.exitCode=1});
