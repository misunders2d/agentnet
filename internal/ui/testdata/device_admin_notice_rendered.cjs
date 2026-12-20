// Actual Review and Store with held synthetic writes and overview refreshes.
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http');
const {execFileSync}=require('node:child_process'),{chromium}=require(process.env.AGENTNET_PLAYWRIGHT);
const web=path.resolve(__dirname,'../web'),work=fs.mkdtempSync(path.join(os.tmpdir(),'agentnet-device-admin-notice-'));
const entry=`
import React, {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Store} from './src/store';
import {StoreContext} from './src/context';
import {OwnedContext} from './src/owned';
import {OksView} from './src/features/Approvals';
import {Toasts} from './src/features/Status';
const root=document.getElementById('root'),app=document.getElementById('app'),portals=document.getElementById('portals');
const notice=(id,why)=>({id,why,at:'2026-12-19T10:00:00Z',kind:'message',reason:'device_admin',notice:true});
const overview={seq:1,version:'fixture',me:{address:'self/laptop',fingerprint:'fixture'},review:[notice('old','Previous access notice')],people:[],threads:[],dms:[]};
const f=window.fixture={writes:[]};
const store=new Store({platform:'daemon',workspace:{id:'device-admin-notice',state:'enrolled'},listen(){return()=>{}},async api(p,b){
 if(p.startsWith('/api/overview'))return structuredClone(overview);
 if(p==='/api/act')return new Promise((resolve,reject)=>f.writes.push({b,resolve,reject}));
 if(p.startsWith('/api/unread'))return {rows:[],total:0,seq:overview.seq};
 return {};
}});
f.refresh=async ({advance=false,replace=false,clear=false}={})=>{
 if(advance)overview.seq++;
 if(replace)overview.review=[notice('new','New access notice')];
 if(clear)overview.review=[];
 await store.refetch();
};
function App(){
 const [n,setN]=useState(0);
 return <><button onClick={()=>setN(n+1)}>Unrelated {n}</button><OksView/><Toasts/></>;
}
await store.start();
createRoot(app).render(<OwnedContext.Provider value={{root,app,portals}}><StoreContext.Provider value={store}><App/></StoreContext.Provider></OwnedContext.Provider>);
`;
const aliases={'optimistic.mjs':'static/optimistic.mjs','pictures.mjs':'static/pictures.mjs','person-topics.mjs':'skins/shared/person-topics.mjs','reaction-preferences.mjs':'skins/shared/reaction-preferences.mjs','collective-mentions.mjs':'skins/shared/collective-mentions.mjs','drive-space.mjs':'skins/shared/drivespace.mjs','drive-setup.mjs':'skins/shared/drivespace-setup.mjs'};
fs.cpSync(path.join(web,'src'),path.join(work,'src'),{recursive:true});
for(const [a,b] of Object.entries(aliases))fs.copyFileSync(path.resolve(web,'../',b),path.join(work,'src',a));
fs.symlinkSync(path.join(web,'node_modules'),path.join(work,'node_modules'),'dir');
const js=require(path.join(web,'node_modules/esbuild')).buildSync({stdin:{contents:entry,resolveDir:work,loader:'tsx'},bundle:true,format:'esm',target:'es2022',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},write:false}).outputFiles[0].text;
execFileSync(process.execPath,[path.join(web,'node_modules/@tailwindcss/cli/dist/index.mjs'),'-i',path.join(work,'src/styles.css'),'-o',path.join(work,'style.css'),'--minify'],{cwd:work,stdio:'pipe'});
const css=fs.readFileSync(path.join(work,'style.css'));
const server=http.createServer((req,res)=>{if(req.url==='/entry.mjs'){res.setHeader('Content-Type','text/javascript');return res.end(js)}if(req.url==='/style.css'){res.setHeader('Content-Type','text/css');return res.end(css)}res.setHeader('Content-Type','text/html');res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Device admin notice fixture</title><link rel="icon" href="data:,"><link rel="stylesheet" href="/style.css"><div id="root" class="an-root"><div id="app" class="an-app"></div><div id="portals"></div></div><script type="module" src="/entry.mjs"></script>')});
(async()=>{
 let browser;
 try {
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  browser=await chromium.launch({headless:true});
  const page=await browser.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(String(e)));
  page.setDefaultTimeout(2500);
  await page.goto('http://127.0.0.1:'+server.address().port);
  const hide=page.getByRole('button',{name:'Hide notice',exact:true});
  const old=page.getByText('Previous access notice',{exact:true});
  const pending=page.locator('[data-dismiss-pending]');
  await hide.evaluate(button=>button.addEventListener('pointerdown',e=>{
   if(e.isTrusted)fixture.start=performance.now();
  },{once:true}));
  await hide.click();
  await old.waitFor({state:'detached',timeout:1100});
  await pending.waitFor();
  const feedbackMs=await page.evaluate(()=>new Promise(resolve=>{
   requestAnimationFrame(()=>setTimeout(()=>resolve(performance.now()-fixture.start),0));
  }));
  assert(feedbackMs<1100,'input to pending feedback: '+feedbackMs);
  await page.getByRole('button',{name:'Unrelated 0'}).click();
  await page.getByRole('button',{name:'Unrelated 1'}).waitFor();
  await page.evaluate(()=>fixture.refresh());
  assert.equal(await old.count(),0,'same-sequence refresh leaves the notice hidden');
  await page.evaluate(()=>fixture.refresh({advance:true}));
  assert.equal(await old.count(),0,'unrelated newer snapshot leaves the same notice hidden');
  await page.evaluate(()=>fixture.writes[0].reject(Error('Invented notice refusal')));
  await old.waitFor();
  await page.getByText(/Invented notice refusal/).waitFor();
  await pending.waitFor({state:'detached'});
  await hide.evaluate(button=>{button.click();button.click();});
  await page.waitForFunction(()=>fixture.writes.length>=2);
  assert.deepEqual(await page.evaluate(()=>fixture.writes.map(w=>w.b)),[
   {do:'resolve',id:'old'}, {do:'resolve',id:'old'},
  ],'one write per attempt, even with duplicate input');
  await page.evaluate(()=>fixture.refresh({advance:true,replace:true}));
  await page.getByText('New access notice',{exact:true}).waitFor();
  await page.evaluate(()=>fixture.writes[1].reject(Error('Invented late refusal')));
  await page.getByText(/Invented late refusal/).waitFor();
  await pending.waitFor({state:'detached'});
  assert.equal(await old.count(),0,'late refusal cannot restore a removed notice');
  assert.equal(await hide.count(),1,'new notice remains actionable');
  await hide.click();
  await page.waitForFunction(()=>fixture.writes.length===3);
  await page.evaluate(async ()=>{
   await fixture.refresh({advance:true});
   fixture.writes[2].resolve({note:'Saved'});
  });
  await page.getByText('Notice hidden on this device. Company settings access is unchanged.',{exact:true}).waitFor();
  await pending.waitFor({state:'detached'});
  assert.equal(await hide.count(),0,'confirmation does not reveal a stale notice');
  await page.evaluate(()=>fixture.refresh({advance:true,clear:true}));
  assert.equal(await hide.count(),0,'confirmed absence keeps the notice hidden');
  assert.deepEqual(errors,[]);
  console.log('Device admin notice rendered PASS. Local feedback '+feedbackMs+' ms.');
 } finally {
  if(browser)await browser.close();
  server.close();
  fs.rmSync(work,{recursive:true,force:true});
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
