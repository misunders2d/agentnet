// Production Comic against an inert public Host. No relay, model or user data.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const {chromium}=require(process.env.AGENTNET_PLAYWRIGHT),assets=path.resolve(process.env.AGENTNET_TOPIC_ASSETS||path.join(__dirname,'../static')),evidence=process.env.AGENTNET_SCREENSHOTS;
assert(evidence);fs.mkdirSync(evidence,{recursive:true,mode:0o700});
const boot=`
const kind=new URL(location).searchParams.get('kind'),source='c'.repeat(64),dest='d'.repeat(64),topic='1'.repeat(32),at='2026-10-25T10:00:00Z';
const me={person:'a'.repeat(32),label:'Atlas',address:'atlas/laptop',fingerprint:'11111111-11111111-11111111-11111111',state:'self',devices:[]},peer={person:'b'.repeat(32),label:'Briar',address:'briar/desk',fingerprint:'22222222-22222222-22222222-22222222',state:'pinned',devices:[]};
const t={id:topic,peer:peer.address,...(kind==='agent'?{}:{conv:source}),title:'Launch decisions',last:'Retained source message',last_at:at,count:77,unread:0,review:0,running:0,waiting:false,pending:false,state:'active',quiet_since:at};
const m={id:topic,lid:topic,kind:'message',body:'Retained source message',dir:'in',from:peer.address,at,state:'stored',actions:[],...(kind==='agent'?{to:me.address,author:{label:'Briar',about:'Fixture author'}}:{topic})};
const thread=kind==='agent'?{id:topic,peer:peer.address,key:{pinned:peer.fingerprint},topic:t,messages:[m]}:{id:source,kind:kind==='group'?'group':'dm',title:kind==='group'?'Source team':'',peer,role:'member',members:[me,peer],frozen:'',agents:[],guests:[],topics:[t],messages:[m]};
const destination={id:dest,kind:kind==='group'?'dm':'group',title:'Destination workspace',peer,role:'member',members:[me,peer],frozen:'',agents:[],guests:[],topics:[],messages:[]};
const overview={version:'fixture',topic_list:true,seq:1,me,person:me,persons:true,agents:true,files:false,controls:false,role:'person',people:[peer],review:[],links:[],reminders:[],threads:kind==='agent'?[t]:[],topics:kind==='agent'?[{peer:peer.address,total:1,archived:0,archived_unread:0,latest:t}]:[],dms:[...(kind==='agent'?[]:[{id:source,kind:thread.kind,title:thread.title,peer,count:77,unread:0}]),{id:dest,kind:destination.kind,title:destination.title,peer,count:0,unread:0}],directory:{current:true,members:[]},quarantine:[]};
let open,change,review=null,pointer=null;window.fixture={requests:[],queued:0,lose:true,held:{}};
// Slow checks hold one request: before it runs, or (late) after it ran, so its
// answer arrives after newer actions. fail rejects it without running it.
fixture.hold=(key,opt={})=>{let release;const wait=new Promise(r=>release=r);fixture.held[key]={...opt,wait,release,armed:true,started:false};};
fixture.release=key=>fixture.held[key].release();
const recipients=Array.from({length:18},(_,i)=>({person:peer.person,address:'recipient'+(i+1)+'/desk',fingerprint:peer.fingerprint,label:'Recipient '+(i+1),role:'member'}));
const header=()=>review?structuredClone({...review,audience:recipients.slice(0,16),audience_total:recipients.length,audience_next:16}):null,host={version:1,platform:'daemon',workspace:{id:'default',name:'Transfer fixture',endpoint:location.origin,address:me.address,realm:'',state:'enrolled'},workspaces:null,skins:[],onSkinsChange(){return()=>{}},onOpen(fn){open=fn},listen(fn){change=fn;return()=>{}},stage:async()=>{throw Error('No uploads')},file:async()=>{throw Error('No files')},api:async(p,b)=>{
 fixture.requests.push({path:p,body:b});
 const key=p==='/api/topic/transfer/page'&&b?.audience_after!==undefined?'audience':p.split('?')[0],h=fixture.held[key]?.armed?fixture.held[key]:null;
 if(h){h.armed=false;h.started=true;if(!h.late){await h.wait;if(h.fail)throw Error(h.fail);}}
 const r=await handle(p,b);if(h?.late)await h.wait;return r;
}};
async function handle(p,b){const u=new URL(p,location.origin);
 if(p.startsWith('/api/overview'))return structuredClone(overview);
 if(p.startsWith('/api/dm?'))return structuredClone(u.searchParams.get('id')===dest?destination:thread);
 if(p.startsWith('/api/thread?'))return structuredClone(thread);
 if(p==='/api/topic/transfer/location')return b.source===source||kind==='agent'&&b.thread===topic?pointer:null;
 if(p==='/api/topic/transfer/status')return header();
 if(p==='/api/topic/transfer/preview'){review={...b,id:'4'.repeat(32),token:'5'.repeat(64),created_at:at,cutoff:1,total_items:77,total_batches:2,total_files:10,total_bytes:1200000,cursor:0,state:'review',audience:[{person:me.person,address:me.address,fingerprint:me.fingerprint,label:'Atlas',role:'member'},{person:peer.person,address:peer.address,fingerprint:peer.fingerprint,label:'Briar',role:'member'}],audience_pending:false};return header()}
 if(p==='/api/topic/transfer/page'&&b.audience_after!==undefined)return {id:review.id,token:review.token,audience:recipients.slice(b.audience_after,b.audience_after+16),audience_total:recipients.length,audience_next:b.audience_after+16<recipients.length?b.audience_after+16:0,body:'',items:[]};
 if(p==='/api/topic/transfer/page')return{id:review.id,token:review.token,after:b.after,next:b.after+1,done:b.after===1,items:[{id:topic,lid:topic,author:peer.fingerprint,hash:'6'.repeat(64),from:peer.address,sent_at:at,body:'Source quotation '+(b.after+1),files:[]}],body:'Shared snapshot part '+(b.after+1)+'\\n\\n> Retained source message. Email a@b.example stays readable.\\n\\nMention links in quoted text are inert.'};
 if(p==='/api/topic/transfer/cancel'){review.state='canceled';return header()}
 if(p==='/api/topic/transfer/apply'){if(b.cursor===review.cursor&&review.state!=='canceled'){review.cursor++;fixture.queued++;if(review.cursor===2){review.state='queued';pointer={scope:source,topic,destination:dest,destination_topic:'',operation:review.id,at:1,writer:me.fingerprint,revision:1,available:true};destination.messages=[{...m,id:review.id,lid:review.id,topic:'',body:'Destination inert quotation',dir:'out',from:me.address,state:'queued'}];}else review.state='partial';}if(fixture.lose){fixture.lose=false;throw Error('Synthetic response lost after durable queue; reopen to resume exact snapshot.')}return header()}
 if(p.startsWith('/api/topics?'))return{topics:[t],matched:1};if(p.startsWith('/api/typing/status'))return{send:false,scopes:[]};if(p.includes('/groups/invitations'))return[];return{};
}
const base='/assets/skins/'+(new URL(location).searchParams.get('skin')||'comic')+'/',manifest=await(await fetch(base+'skin.json')).json();if(manifest.document){const css=new CSSStyleSheet();css.replaceSync((await(await fetch(base+manifest.document)).text()).replaceAll('url(m/','url('+base+'m/'));document.adoptedStyleSheets=[css]};const shadow=document.querySelector('#skin').attachShadow({mode:'open'}),css=new CSSStyleSheet();css.replaceSync(await(await fetch(base+manifest.style)).text());shadow.adoptedStyleSheets=[css];const root=document.createElement('div');root.className='skin-root';shadow.append(root);await(await import(base+manifest.entry)).mount(root,host);window.openSource=()=>open(kind==='agent'?topic:source,kind==='agent'?'message':'topic',{topic});window.ready=true;
`;
async function openContinuation(page,kind,width) {
 assert.equal(await page.getByRole('button',{name:'Continue topic elsewhere…',exact:true}).count(),0,'no standalone continuation call to action');
 await page.getByRole('button',{name:'More',exact:true}).click();
 await page.screenshot({path:path.join(evidence,kind+'-'+width+'-menu.png')});
 const started=Date.now();
 await page.getByRole('menuitem',{name:'Continue topic elsewhere…',exact:true}).click();
 await page.getByRole('dialog').waitFor({state:'visible'});
 const feedbackMs=Date.now()-started;
 assert(feedbackMs<1000,'menu action opens local review under one second');
 console.log(JSON.stringify({kind,width,continuationFeedbackMs:feedbackMs}));
}
// Held and failing reads/writes, tapped at phone width in each built-in skin:
// every tap shows its own local change at once, and late answers never land.
async function slow(browser,base){
 for(const skin of ['comic','office'])for(const kind of ['dm','group','agent']){
  const tag=skin+' '+kind,ctx=await browser.newContext({viewport:{width:390,height:900},hasTouch:true,isMobile:true,reducedMotion:'reduce'}),page=await ctx.newPage(),errors=[],times={};page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base+'/?kind='+kind+'&skin='+skin);await page.waitForFunction(()=>window.ready);await page.evaluate(()=>{fixture.lose=false;openSource();});
  const hold=(key,opt)=>page.evaluate(([k,o])=>fixture.hold(k,o),[key,opt||{}]),release=key=>page.evaluate(k=>fixture.release(k),key),count=path=>page.evaluate(p=>fixture.requests.filter(r=>r.path===p).length,path);
  const feedback=async(name,act,shown)=>{const t=Date.now();await act();await shown.waitFor();times[name]=Date.now()-t;assert(times[name]<1100,tag+': '+name+' local feedback '+times[name]+'ms');};
  const launch=async()=>{await page.getByRole('button',{name:'More',exact:true}).tap();await page.getByRole('menuitem',{name:'Continue topic elsewhere…',exact:true}).tap();const d=page.getByRole('dialog');await d.waitFor();return d};
  let sheet=await launch();const dest=sheet.getByLabel('Destination chat or group'),btn=name=>sheet.getByRole('button',{name,exact:true}).last();
  // A failed destination read leaves no stale error behind the next choice.
  await hold('/api/dm',{fail:'Synthetic destination read failed.'});await dest.selectOption('d'.repeat(64));await sheet.getByRole('status').filter({hasText:'Reading the chat…'}).waitFor();await release('/api/dm');await sheet.getByRole('alert').filter({hasText:'Synthetic destination read failed.'}).waitFor();
  await dest.selectOption('');await hold('/api/dm');await feedback('destination',()=>dest.selectOption('d'.repeat(64)),sheet.getByRole('status').filter({hasText:'Reading the chat…'}));
  assert.equal(await sheet.getByRole('alert').count(),0,tag+': old destination error cleared');assert(await btn('Review whole topic').isDisabled());await release('/api/dm');await sheet.getByLabel('Destination topic').waitFor();
  // Preview write, then a failing first part read: no endless reading status.
  await hold('/api/topic/transfer/preview');await hold('/api/topic/transfer/page',{fail:'Synthetic part read failed.'});
  await feedback('review',()=>btn('Review whole topic').tap(),btn('Reviewing…'));assert.equal(await btn('Pause and close').count(),0,tag+': a review has nothing to pause');await release('/api/topic/transfer/preview');
  await sheet.getByRole('status').filter({hasText:'Reading exact source references…'}).waitFor();assert.equal(await btn('Continue with this snapshot').isDisabled(),true);
  await release('/api/topic/transfer/page');await sheet.getByRole('alert').filter({hasText:'Synthetic part read failed.'}).waitFor();await sheet.getByText('This part was not read. Close and reopen to read it again.').waitFor();await page.screenshot({path:path.join(evidence,'slow-'+skin+'-'+kind+'-failed.png')});
  assert.equal(await sheet.getByRole('status').filter({hasText:'Reading exact source references…'}).count(),0,tag+': failed read stops claiming progress');
  await btn('Close').tap();await sheet.waitFor({state:'hidden'});sheet=await launch();await sheet.getByText('Shared snapshot part 1',{exact:false}).waitFor();
  // Held part and recipient reads: each shows its own target at once; the write controls stay as they were.
  await sheet.getByLabel('I reviewed the audience and the whole-topic snapshot.').tap();
  await hold('/api/topic/transfer/page');await feedback('next part',()=>btn('Next part').tap(),sheet.getByText('Reading part 2 of 2…',{exact:true}));
  assert(await sheet.getByText('Quotation preview 1 of 2',{exact:true}).isVisible(),tag+': held part retains the label for the displayed text');
  await hold('audience');await feedback('next recipients',()=>btn('Next recipients').tap(),sheet.getByRole('status').filter({hasText:'Reading recipients…'}));
  assert.equal(await btn('Queuing…').count(),0,tag+': a read never claims queuing');assert.equal(await btn('Pause and close').count(),0,tag+': a read never says pause');
  assert.equal(await btn('Continue with this snapshot').isEnabled(),true,tag+': write control stays usable during reads');assert.equal(await btn('Choose a fresh snapshot').count(),1);
  assert(await btn('Next part').isDisabled()&&await btn('Next recipients').isDisabled(),tag+': a held read cannot be sent twice');
  await page.screenshot({path:path.join(evidence,'slow-'+skin+'-'+kind+'-reading.png')});
  await release('audience');await sheet.getByText('Recipient 17 (recipient17/desk) · member',{exact:true}).waitFor();await release('/api/topic/transfer/page');await sheet.getByText('Shared snapshot part 2',{exact:false}).waitFor();
  // Failed part and recipient reads restore what was shown and re-enable their pagers.
  await hold('/api/topic/transfer/page',{fail:'Synthetic part read failed.'});await btn('Previous part').tap();await sheet.getByText('Reading part 1 of 2…',{exact:true}).waitFor();await release('/api/topic/transfer/page');
  await sheet.getByRole('alert').filter({hasText:'Synthetic part read failed.'}).waitFor();await sheet.getByText('Quotation preview 2 of 2',{exact:true}).waitFor();assert(await btn('Previous part').isEnabled());await sheet.getByText('Shared snapshot part 2',{exact:false}).waitFor();
  await hold('audience',{fail:'Synthetic recipients read failed.'});await btn('Previous recipients').tap();await release('audience');await sheet.getByRole('alert').filter({hasText:'Synthetic recipients read failed.'}).waitFor();
  await sheet.getByText('Recipient 17 (recipient17/desk) · member',{exact:true}).waitFor();assert(await btn('Previous recipients').isEnabled(),tag+': recipients pager usable after failure');
  // A late part answer for a replaced snapshot never lands.
  await hold('/api/topic/transfer/page');await btn('Previous part').tap();await sheet.getByText('Reading part 1 of 2…',{exact:true}).waitFor();
  await btn('Choose a fresh snapshot').tap();await dest.waitFor();await release('/api/topic/transfer/page');await page.waitForTimeout(100);
  assert.equal(await sheet.getByRole('alert').count(),0);assert.equal(await sheet.getByText('Quotation preview',{exact:false}).count(),0,tag+': stale part stays dropped');
  await hold('/api/topic/transfer/preview',{fail:'Synthetic review failed.'});await btn('Review whole topic').tap();await release('/api/topic/transfer/preview');await sheet.getByRole('alert').filter({hasText:'Synthetic review failed.'}).waitFor();
  await btn('Review whole topic').tap();await sheet.getByText('Shared snapshot part 1',{exact:false}).waitFor();await sheet.getByLabel('I reviewed the audience and the whole-topic snapshot.').tap();
  // Replacing a snapshot ends ownership of its in-flight cancel, including a late refusal.
  await hold('/api/topic/transfer/cancel',{fail:'Old cancel was refused.'});
  await btn('Cancel remaining').tap();await btn('Canceling…').waitFor();
  await btn('Choose a fresh snapshot').tap();await dest.waitFor();
  await btn('Review whole topic').tap();await sheet.getByText('Shared snapshot part 1',{exact:false}).waitFor();
  await release('/api/topic/transfer/cancel');
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
  assert.equal(await sheet.getByRole('alert').count(),0,tag+': old cancel must not report against the new snapshot');
  await sheet.getByLabel('I reviewed the audience and the whole-topic snapshot.').tap();
  // A failed cancel restores the controls; nothing claims canceled.
  await hold('/api/topic/transfer/cancel',{fail:'Synthetic cancel failed.'});await btn('Cancel remaining').tap();await btn('Canceling…').waitFor();await page.screenshot({path:path.join(evidence,'slow-'+skin+'-'+kind+'-canceling.png')});await release('/api/topic/transfer/cancel');
  await sheet.getByRole('alert').filter({hasText:'Synthetic cancel failed.'}).waitFor();assert(await btn('Cancel remaining').isEnabled()&&await btn('Continue with this snapshot').isEnabled(),tag+': controls back after failed cancel');assert.equal(await sheet.getByText('Canceled.',{exact:false}).count(),0);
  // A part answer that arrives after Cancel never revives the canceled snapshot.
  await hold('/api/topic/transfer/apply',{late:true});await feedback('continue',()=>btn('Continue with this snapshot').tap(),btn('Queuing…'));await btn('Pause and close').waitFor();
  await page.waitForFunction(()=>fixture.held['/api/topic/transfer/apply'].started);
  await hold('/api/topic/transfer/cancel');const before=await count('/api/topic/transfer/cancel');
  await feedback('cancel',()=>btn('Cancel remaining').tap(),btn('Canceling…'));await btn('Canceling…').evaluate(b=>{b.click();b.click();});assert(await btn('Queuing…').isDisabled());
  await release('/api/topic/transfer/cancel');await sheet.getByText('Canceled. 1 already queued parts keep their delivery status.',{exact:true}).waitFor();assert.equal(await btn('Pause and close').count(),0,tag+': nothing left to pause once canceled');
  await release('/api/topic/transfer/apply');await btn('Close').waitFor();await page.waitForTimeout(100);
  assert.equal(await count('/api/topic/transfer/cancel')-before,1,tag+': one cancel request');assert.equal(await count('/api/topic/transfer/apply'),1,tag+': loop stopped after cancel');
  assert.equal(await sheet.getByText('Canceled.',{exact:false}).count(),1,tag+': late part answer did not revive the snapshot');assert.equal(await btn('Resume this snapshot').count(),0);
  await page.screenshot({path:path.join(evidence,'slow-'+skin+'-'+kind+'.png')});
  await btn('Close').tap();await sheet.waitFor({state:'hidden'});assert.deepEqual(errors,[]);
  console.log('TOPIC TRANSFER SLOW PASS '+tag+' '+JSON.stringify(times));await ctx.close();
 }
}
const server=http.createServer((req,res)=>{const u=new URL(req.url,'http://127.0.0.1');if(u.pathname==='/'){res.setHeader('Content-Type','text/html');res.end('<!doctype html><title>Topic transfer fixture</title><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0}#skin{height:100dvh}</style><div id="skin"></div><script type="module" src="/boot.mjs"></script>');return}if(u.pathname==='/boot.mjs'){res.setHeader('Content-Type','text/javascript');res.end(boot);return}let file=path.resolve(assets,u.pathname.replace(/^\/assets\//,''));
 if(!file.startsWith(assets+path.sep)){res.writeHead(403);res.end();return}
 // Like builtinSkin, read the identical chunks and fonts embedded just once.
 const shared=path.join(assets,'skins','office','m')+path.sep;
 if(file.startsWith(shared)&&!fs.existsSync(file))file=path.join(assets,'skins','comic','m',file.slice(shared.length));
 try{res.setHeader('Content-Type',file.endsWith('.mjs')?'text/javascript':file.endsWith('.css')?'text/css':'application/json');res.end(fs.readFileSync(file))}catch{res.writeHead(404);res.end()}});
(async()=>{await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port,browser=await chromium.launch({executablePath:process.env.AGENTNET_CHROMIUM,headless:true,args:['--no-sandbox']});try{if(process.env.AGENTNET_TRANSFER_SLOW){await slow(browser,base);return}for(const kind of ['dm','group','agent'])for(const width of [1280,390]){const ctx=await browser.newContext({viewport:{width,height:900},reducedMotion:'reduce'}),page=await ctx.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(base+'/?kind='+kind);await page.waitForFunction(()=>window.ready);await page.evaluate(()=>openSource());await openContinuation(page,kind,width);let sheet=page.getByRole('dialog');await sheet.getByLabel('Destination chat or group').selectOption('d'.repeat(64));await sheet.getByRole('button',{name:'Review whole topic',exact:true}).click();await sheet.getByText('77 source messages · 10 files · 2 quotation parts').waitFor();const preview=await page.evaluate(()=>fixture.requests.findLast(r=>r.path==='/api/topic/transfer/preview').body);if(kind==='agent'){assert.equal(preview.thread,'1'.repeat(32));assert.equal(preview.peer,'briar/desk');}else{assert.equal(preview.source,'c'.repeat(64));assert.equal(preview.topic,'1'.repeat(32));}await sheet.getByRole('button',{name:'Next recipients',exact:true}).click();await sheet.getByText('Recipient 17 (recipient17/desk) · member',{exact:true}).waitFor();await sheet.getByRole('button',{name:'Previous recipients',exact:true}).click();await page.screenshot({path:path.join(evidence,kind+'-'+width+'-preview-initial.png')});await sheet.getByRole('button',{name:'Next part',exact:true}).click();await sheet.getByText('Quotation preview 2 of 2').waitFor();await page.screenshot({path:path.join(evidence,kind+'-'+width+'-preview.png')});assert.equal(await page.evaluate(()=>fixture.queued),0);await sheet.getByLabel('I reviewed the audience and the whole-topic snapshot.').check();await sheet.getByRole('button',{name:'Continue with this snapshot',exact:true}).click();await sheet.getByRole('alert').filter({hasText:'Synthetic response lost'}).waitFor();await sheet.getByRole('button',{name:'Close',exact:true}).last().click();await openContinuation(page,kind,width);sheet=page.getByRole('dialog');await sheet.getByText('1 of 2 parts queued.',{exact:false}).waitFor();await sheet.getByLabel('I reviewed the audience and the whole-topic snapshot.').check();await sheet.getByRole('button',{name:'Resume this snapshot',exact:true}).click();await sheet.getByText('All quotation parts queued.',{exact:false}).waitFor();assert.equal(await page.evaluate(()=>fixture.queued),2);await sheet.getByRole('button',{name:'Open destination',exact:true}).click();await page.getByText('Destination inert quotation',{exact:false}).first().waitFor();await page.waitForFunction(()=>document.querySelector('#skin').shadowRoot.querySelectorAll('[data-part=conversation]').length===1);await page.screenshot({path:path.join(evidence,kind+'-'+width+'-destination.png')});await page.evaluate(()=>openSource());await page.getByText('This topic’s snapshot continued in another chat.',{exact:false}).first().waitFor();await page.waitForFunction(()=>document.querySelector('#skin').shadowRoot.querySelectorAll('[data-part=conversation]').length===1);await page.screenshot({path:path.join(evidence,kind+'-'+width+'-source.png')});await page.getByRole('button',{name:'Open destination',exact:true}).first().click();await page.getByText('Destination inert quotation',{exact:false}).first().waitFor();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);assert.deepEqual(errors,[]);console.log('TOPIC TRANSFER RENDERED PASS '+kind+' '+width);await ctx.close()}}finally{await browser.close();server.close()}})().catch(e=>{console.error(e);server.close();process.exitCode=1});
