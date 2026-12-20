const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require(process.env.AGENTNET_PLAYWRIGHT);
const opened=[];
// Tap-to-viewer time on this instant fixture, bound 1100 ms; a held read
// (loading line at the tap) is filechip_text_rendered_check.cjs's case.
const timed=async(label,click,dialog)=>{const t=Date.now();await click();await dialog.waitFor();const ms=Date.now()-t;opened.push(label+' '+ms+'ms');assert.ok(ms<1100,label+' viewer opened in '+ms+'ms');};
const text='Agent result — UTF-8\n<script>window.previewExecuted=true</script>\n<img src=x onerror=window.previewExecuted=true>\n';
const markdown="\ufeff# Margin\r\n\r\n**Gross** _profit_ and `net`.\r\n\r\n- Revenue\r\n- Costs\r\n\r\n1. Review\r\n\r\n> Verify inputs\r\n\r\n| Item | USD |\r\n| --- | ---: |\r\n| Profit | 42 |\r\n\r\n```js\r\nconst total = 42;\r\n```\r\n\r\n[Guide](https://preview.invalid/guide) ![Remote image](https://preview.invalid/pixel) [Unsafe](javascript:alert) [Mention](agentnet:agent/no-rights)\r\n\r\n<script>window.previewExecuted=true</script>\r\n<img src=https://preview.invalid/raw onerror=window.previewExecuted=true>\r\n";
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.AGENTNET_CHROMIUM||'/usr/bin/chromium',args:['--no-sandbox','--disable-dev-shm-usage']});
 try {for(const phone of [false,true]){
  const ctx=await browser.newContext({viewport:phone?{width:390,height:844}:{width:1440,height:900},acceptDownloads:true});
  const p=await ctx.newPage(),errors=[];p.on('pageerror',e=>errors.push(String(e)));
  let external=0;await ctx.route('https://preview.invalid/**',r=>{external++;return r.abort();});
  await p.goto(process.argv[2]);await p.getByRole('button',{name:/^Bob/}).first().click();
  await p.getByRole('button',{name:'Preview agent-result.txt',exact:true}).waitFor();
  assert.equal(await p.getByRole('button',{name:'Preview unsafe.html',exact:true}).count(),0);
  let fetched=0;p.on('request',r=>{if(new URL(r.url()).pathname.startsWith('/api/files/'))fetched++;});
  await p.waitForTimeout(100);assert.equal(fetched,0,'text fetch is explicit');
  // The viewer opens at the tap with a loading line; content follows the read.
  const dialog=p.getByRole('dialog',{name:'agent-result.txt',exact:true});
  await timed((phone?'390 ':'1440 ')+'agent-result.txt',()=>p.getByRole('button',{name:'Preview agent-result.txt',exact:true}).click(),dialog);
  await dialog.locator('[data-file-viewer="text"][data-phase="ready"]').waitFor();
  assert.equal(await dialog.locator('pre').textContent(),text);
  assert.equal(await dialog.locator('script,img').count(),0,'file bytes remain escaped text');
  assert.equal(await p.evaluate(()=>window.previewExecuted),undefined);
  if(process.env.AGENTNET_SCREENSHOTS){fs.mkdirSync(process.env.AGENTNET_SCREENSHOTS,{recursive:true,mode:0o700});await p.evaluate(()=>document.fonts.ready);await p.waitForTimeout(350);assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'preview fits viewport');await p.screenshot({path:path.join(process.env.AGENTNET_SCREENSHOTS,'text-preview-'+(phone?'390':'1440')+'.png')});}
  const download=p.waitForEvent('download');await dialog.getByRole('button',{name:'Download',exact:true}).click();
  const d=await download;assert.equal(d.suggestedFilename(),'agent-result.txt');assert.equal(fs.readFileSync(await d.path(),'utf8'),text);
  await dialog.getByRole('button',{name:'Close',exact:true}).click();await dialog.waitFor({state:'hidden'});
  // A non-text file opens the viewer at the tap and shows why inside it;
  // its Download keeps the exact bytes already read, without another fetch.
  const bad=p.getByRole('dialog',{name:'bad-utf8.txt',exact:true});
  await timed((phone?'390 ':'1440 ')+'bad-utf8.txt',()=>p.getByRole('button',{name:'Preview bad-utf8.txt',exact:true}).click(),bad);
  await bad.getByRole('alert').filter({hasText:'not UTF-8 text'}).waitFor();
  assert.equal(await bad.getByRole('button',{name:'Retry preview bad-utf8.txt',exact:true}).count(),0,'a decoded read needs no Retry');
  const badSave=p.waitForEvent('download');await bad.getByRole('button',{name:'Download',exact:true}).click();
  const b=await badSave;assert.equal(b.suggestedFilename(),'bad-utf8.txt');assert.deepEqual(fs.readFileSync(await b.path()),Buffer.from([0xff,0xfe]),'Download preserves original bytes');
  await bad.getByRole('button',{name:'Close',exact:true}).click();await bad.waitFor({state:'hidden'});
  const unsafe=p.waitForEvent('download');await p.getByRole('button',{name:'Download unsafe.html',exact:true}).click();
  const u=await unsafe;assert.equal(u.suggestedFilename(),'unsafe.html');assert.equal(fs.readFileSync(await u.path(),'utf8'),text);
  assert.equal(await p.evaluate(()=>window.previewExecuted),undefined);assert.equal(fetched,3);
  for(const name of ['contribution-margin.md','sent-notes.MD']){
   const before=fetched,doc=p.getByRole('dialog',{name,exact:true});
   await timed((phone?'390 ':'1440 ')+name,()=>p.getByRole('button',{name:'Preview '+name,exact:true}).click(),doc);
   await doc.locator('[data-file-viewer="text"][data-phase="ready"]').waitFor();
   assert.equal(await doc.locator('p.font-bold').filter({hasText:/^Margin$/}).count(),1,'heading is formatted');
   assert.equal(await doc.locator('strong').textContent(),'Gross');assert.equal(await doc.locator('em').textContent(),'profit');
   assert.equal(await doc.locator('ul li').count(),2);assert.equal(await doc.locator('ol li').count(),1);
   assert.match(await doc.locator('blockquote').textContent(),/Verify inputs/);assert.equal(await doc.locator('table tbody td').count(),2);
   assert.equal(await doc.locator('pre code').textContent(),'const total = 42;');assert.equal(await doc.locator('p > code').textContent(),'net');
   assert.equal(await doc.getByRole('link',{name:'Guide',exact:true}).getAttribute('href'),'https://preview.invalid/guide');
   assert.equal(await doc.locator('script,img,iframe,[href^="javascript:"],[href^="data:"],[href^="agentnet:"]').count(),0,'Markdown is inert document content');
   assert.equal(await p.evaluate(()=>window.previewExecuted),undefined);assert.equal(external,0,'images are links, never fetched');
   assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'document fits viewport');
   if(process.env.AGENTNET_SCREENSHOTS&&name==='contribution-margin.md')await p.screenshot({path:path.join(process.env.AGENTNET_SCREENSHOTS,'markdown-preview-'+(phone?'390':'1440')+'.png')});
   const downloading=p.waitForEvent('download');await doc.getByRole('button',{name:'Download',exact:true}).click();
   const saved=await downloading;assert.equal(saved.suggestedFilename(),name);assert.deepEqual(fs.readFileSync(await saved.path()),Buffer.from(markdown),'Download preserves original bytes');
   assert.equal(fetched,before+1,'preview fetches once; Download reuses the exact bytes');
   await doc.getByRole('button',{name:'Close',exact:true}).click();await doc.waitFor({state:'hidden'});
  }
  assert.equal(fetched,5);assert.equal(external,0);
  assert.deepEqual(errors,[]);await ctx.close();
 }console.log('viewer open: '+opened.join(', '));console.log('text preview rendered PASS');}finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
