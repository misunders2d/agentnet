// HTML file viewer (Message.files.html.tsx, static/htmlview.go) in Comic and
// Office, desktop and phone widths: it opens at once, renders a report's
// inline styles and script offline, holds every request and navigation a
// hostile page tries, offers links instead of following them, loads online
// content only on request, and closes with X or Escape from inside the page.
// The page frames /html-frame, which frames the sandboxed shell; the frame
// document's child-src 'self' holds the shell's own navigations (the
// Navigation API is off in an opaque origin), the YouTube player URL the
// page itself may frame included: they end on the engine's blocked page.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require(process.env.AGENTNET_PLAYWRIGHT);
const start=new URL(process.argv[2]),shots=process.argv[3]||process.env.AGENTNET_SCREENSHOTS||'';
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const launch=args=>chromium.launch({headless:true,executablePath:process.env.AGENTNET_CHROMIUM||'/usr/bin/chromium',args:['--no-sandbox','--disable-dev-shm-usage',...args]});

async function context(browser,skin,phone){
 const ctx=await browser.newContext({serviceWorkers:'block',acceptDownloads:true,reducedMotion:'reduce',
  viewport:phone?{width:390,height:844}:{width:1440,height:900},hasTouch:phone,isMobile:phone});
 await ctx.addInitScript(skin=>{try{if(location.protocol==='http:'&&self.origin!=='null')localStorage.setItem('agentnet.skin',skin)}catch(_){}},skin);
 const external=[];
 // Requests that reach the network layer. (CDP also reports loads a policy
 // blocked, as DevTools lists "blocked:csp"; those never leave.)
 await ctx.route('**/*',route=>{const u=new URL(route.request().url());if(u.origin===start.origin)return route.continue();if(!external.includes(u.href))external.push(u.href);return route.abort();});
 // Sockets the engine opened (routeWebSocket would replace WebSocket inside
 // the page, before the page's policy is consulted).
 const sockets=pg=>pg.on('websocket',ws=>external.push(ws.url()));
 ctx.on('page',sockets);
 return {ctx,external};
}
const pathOf=u=>{try{return new URL(u).pathname}catch(_){return ''}};
// The viewer's live shell (page > /html-frame > /html-view) once the file's
// page has run, with what the page recorded at that moment (its delayed
// navigations may replace the frame later). A replaced frame may still be
// detaching.
async function ready(p,online,global){
 const own=online?'-online':'';
 for(let i=0;i<110;i++){
  for(const f of p.frames()){
   const up=f.parentFrame();
   if(f.isDetached()||!up||up.parentFrame()!==p.mainFrame()||pathOf(up.url())!=='/html-frame'+own||pathOf(f.url())!=='/html-view'+own)continue;
   const seen=await f.evaluate(g=>g==='__hostile'?(window.__hostile&&window.__hostile.ran==='yes'?JSON.parse(JSON.stringify(window.__hostile)):null):window[g]===true,global).catch(()=>null);
   if(seen)return {frame:f,seen};
  }
  await wait(50);
 }
 throw new Error('no viewer frame ran '+global+'; frames: '+p.frames().map(f=>f.url()).join(' '));
}
async function openChat(p){await p.goto(start.href);await p.getByRole('button',{name:/^Bob/}).first().click();await p.getByRole('button',{name:'View weekly-report.html',exact:true}).waitFor();}

(async()=>{
 const browser=await launch([]);
 try{
  for(const skin of ['comic','office'])for(const phone of [false,true]){
   const tag=skin+'-'+(phone?'390':'1440');
   const {ctx,external}=await context(browser,skin,phone);
   const p=await ctx.newPage();p.setDefaultTimeout(5500);
   const errors=[];p.on('pageerror',e=>errors.push(String(e.stack||e)));
   let fileReads=0;p.on('request',r=>{if(new URL(r.url()).pathname.startsWith('/api/files/'))fileReads++;});
   await openChat(p);
   assert.equal(await p.getByRole('button',{name:'View hostile.HTM',exact:true}).count(),1,'.HTM is a page too');
   assert.equal(await p.getByRole('button',{name:'View notes.txt',exact:true}).count(),0,'only HTML files get View');
   assert.equal(fileReads,0,'nothing is fetched before View');

   // View opens the overlay at once; the bytes arrive 600 ms later.
   const t0=Date.now();await p.getByRole('button',{name:'View weekly-report.html',exact:true}).click();
   const dialog=p.getByRole('dialog',{name:'weekly-report.html',exact:true});await dialog.waitFor();
   const shown=Date.now()-t0;
   assert.equal(await dialog.getByRole('status').filter({hasText:'Loading page'}).count(),1,'loading shows before the bytes');
   assert(shown<1100,'viewer feedback '+shown+' ms');
   console.log(tag+' viewer feedback '+shown+' ms');
   assert.equal(await dialog.getByText(/^Bob · .+ · weekly-report\.html$/).count(),1,'sender, time and name');
   const report=(await ready(p,false,'__reportRan')).frame;
   assert.equal(await report.locator('#kpi').textContent(),'Revenue 42','inline script ran offline');
   assert.equal(await report.locator('#kpi').evaluate(e=>getComputedStyle(e).color),'rgb(10, 20, 30)','inline style applied offline');
   assert.match(await report.locator('h1').textContent(),/€$/,'UTF-8 text');
   assert.equal(await dialog.getByText('Offline view: images, fonts and scripts from the internet are blocked.').count(),1);
   await report.locator('#toc').click();await wait(150);
   assert(await report.evaluate(()=>scrollY)>0,'a fragment link scrolls inside the page');
   assert.equal(await p.locator('[data-html-link-offer]').count(),0,'fragment links are not offered');
   if(shots){await wait(300);await p.screenshot({path:path.join(shots,'html-viewer-report-'+tag+'.png')});}
   // A link is offered, never followed from the page; Open goes to the browser.
   await report.locator('#source').click();
   const offer=p.locator('[data-html-link-offer]');await offer.waitFor();
   assert.match(await offer.textContent(),/https:\/\/outside\.invalid\/page/);
   await wait(200);assert.deepEqual(external,[],'an offered link has not been opened');
   if(shots)await p.screenshot({path:path.join(shots,'html-viewer-offer-'+tag+'.png')});
   await offer.getByRole('button',{name:'Dismiss',exact:true}).click();await offer.waitFor({state:'hidden'});
   await report.locator('#source').click();await offer.waitFor();
   const popup=ctx.waitForEvent('page');await offer.getByRole('link',{name:'Open in browser'}).click();
   const opened=await popup;await wait(300);
   assert.deepEqual(external,['https://outside.invalid/page'],'only the link the person opened');
   await opened.close();external.length=0;
   assert.equal(await report.locator('#kpi').textContent(),'Revenue 42','the page stays');
   const downloading=p.waitForEvent('download');await dialog.getByRole('button',{name:'Download weekly-report.html',exact:true}).click();
   const saved=await downloading;assert.equal(saved.suggestedFilename(),'weekly-report.html');
   assert.match(fs.readFileSync(await saved.path(),'utf8'),/Revenue "\+\(6\*7\)/,'Download keeps the original bytes');
   assert.equal(await dialog.getByRole('button',{name:'Previous file',exact:true}).count(),0);
   const arrow=await dialog.getByRole('button',{name:'Next file',exact:true}).boundingBox(),vw=p.viewportSize().width;
   assert(arrow.x>vw/2&&arrow.x+arrow.width<=vw,'Next sits on the right, on screen: '+JSON.stringify(arrow));

   // Next file: the hostile page. Offline, nothing leaves: its own
   // navigations end on the engine's blocked page, the app page stays.
   await dialog.getByRole('button',{name:'Next file',exact:true}).click();
   const hostileDialog=p.getByRole('dialog',{name:'hostile.HTM',exact:true});await hostileDialog.waitFor();
   const {frame:hostile,seen:r}=await ready(p,false,'__hostile');
   for(const k of ['cookie','storage','session','parentDoc','parentStore','topHref'])assert.match(r[k],/^blocked:/,k+' '+r[k]);
   assert.equal(r.origin,'null','opaque origin');assert.equal(r.open,'null','window.open blocked');
   assert.equal(r.tauri,'undefined/undefined');assert.equal(r.android,'undefined');
   await wait(1800); // meta refresh (1 s), the form and the delayed location changes, the player URL
   assert.deepEqual(external,[],'offline: no outside request, no player navigation');
   assert.notEqual(await hostile.evaluate(()=>window.__hostile&&window.__hostile.fetch).catch(()=>'gone'),'sent');
   assert.equal(p.url().replace(/#.*/,''),start.origin+'/','the app page did not navigate');
   assert.equal(await p.evaluate(()=>window.__hostile),undefined,'nothing ran in the app page');
   assert(pathOf(hostile.url())==='/html-view'||hostile.url().startsWith('chrome-error:'),'the frame stayed or was blocked by frame-src: '+hostile.url());
   assert.equal(await hostileDialog.getByRole('button',{name:'Next file',exact:true}).count(),0);
   if(shots)await p.screenshot({path:path.join(shots,'html-viewer-hostile-'+tag+'.png')});
   await hostileDialog.getByRole('button',{name:'Previous file',exact:true}).click();
   await dialog.waitFor();const again=(await ready(p,false,'__reportRan')).frame;
   // Escape inside the page closes the viewer.
   await again.locator('h1').click();await p.keyboard.press('Escape');
   await dialog.waitFor({state:'hidden'});
   assert.deepEqual(external,[]);

   // Online content: on request only, for this file, and still no navigation.
   await p.getByRole('button',{name:'View hostile.HTM',exact:true}).click();await hostileDialog.waitFor();
   await ready(p,false,'__hostile');
   await wait(300);assert.deepEqual(external,[],'reopened offline');
   await hostileDialog.getByRole('button',{name:'Load online content',exact:true}).click();
   await ready(p,true,'__hostile');
   await wait(1800);
   for(const u of ['https://leak.invalid/pixel.png','https://leak.invalid/fetch','wss://leak.invalid/ws'])assert(external.includes(u),'online loads remote content '+u+': '+external.join(' '));
   assert(!external.some(u=>/\/(top|refresh|self|assign|open|blank|form|frame)$/.test(u)||u.includes('youtube')),'online still holds navigations, popups and frames: '+external.join(' '));
   assert.equal(p.url().replace(/#.*/,''),start.origin+'/');
   assert.match(await p.locator('[data-html-network]').textContent(),/Online content is loaded/);
   assert.equal(await p.locator('[data-html-link-offer]').count(),0,'a script-made click offers nothing');
   if(shots)await p.screenshot({path:path.join(shots,'html-viewer-online-'+tag+'.png')});
   await hostileDialog.getByRole('button',{name:'More',exact:true}).click();
   await p.getByRole('menuitem',{name:'Block online content'}).click();
   await ready(p,false,'__hostile');
   external.length=0;await wait(1500);assert.deepEqual(external,[],'blocked again');
   await hostileDialog.getByRole('button',{name:'More',exact:true}).click();
   await p.getByRole('menuitem',{name:'Load online content'}).click();
   await ready(p,true,'__hostile');
   await hostileDialog.getByRole('button',{name:'Close',exact:true}).click();await hostileDialog.waitFor({state:'hidden'});
   // Reopening starts offline again.
   external.length=0;
   await p.getByRole('button',{name:'View hostile.HTM',exact:true}).click();await hostileDialog.waitFor();
   await ready(p,false,'__hostile');
   await wait(1500);assert.deepEqual(external,[],'a new open is offline');
   await hostileDialog.getByRole('button',{name:'Close',exact:true}).click();await hostileDialog.waitFor({state:'hidden'});

   // The shell opened as a top-level page is still sandboxed and empty.
   for(const shell of ['/html-view','/html-view-online']){
    const top=await ctx.newPage();await top.goto(start.origin+shell);
    const seen=await top.evaluate(()=>{const t=f=>{try{return String(f())}catch(e){return 'blocked:'+e.name}};
     return {origin:self.origin,cookie:t(()=>document.cookie),storage:t(()=>localStorage.length),body:document.body.innerHTML}});
    assert.deepEqual(seen,{origin:'null',cookie:'blocked:SecurityError',storage:'blocked:SecurityError',body:''},shell);
    await top.close();
   }
   // The frame document opened as a top-level page frames nothing.
   for(const frame of ['/html-frame','/html-frame-online']){
    const top=await ctx.newPage();await top.goto(start.origin+frame);await wait(100);
    assert.equal(await top.locator('iframe').count(),0,frame);
    await top.close();
   }
   assert.deepEqual(errors.filter(e=>e.includes('/assets/')),[],'app errors');
   await ctx.close();
  }
 }finally{await browser.close();}

 console.log('html viewer rendered PASS');
})().catch(e=>{console.error(e);process.exit(1)});
