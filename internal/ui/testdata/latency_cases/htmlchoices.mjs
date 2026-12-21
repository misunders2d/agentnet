// HTML file viewer (Message.files.html.tsx) over two synthetic, script-free pages read through the
// fixture's Host.file. On Android the instrumentation captures and cancels the native export.
const htmlAndroid=host.platform==='android';

// --- actions ---
// Viewer toolbar and navigation: View, a refused read and its recovery, Next/Previous, Download, More with
// Load/Block online content, the banner's Load online content, the link offer's Dismiss/Open, and Close.
await chat();
const htmlMsg=view.messages.at(-1),htmlID=htmlMsg.id,page=t=>new TextEncoder().encode('<!doctype html><title>'+t+'</title><p style="color:#246">'+t+'</p>');
const htmlFiles=[['fixture-report.html','Fixture report'],['fixture-notes.html','Fixture notes']].map(([name,t],index)=>({index,name,bytes:page(t)}));
for(const f of htmlFiles)presentationFiles.set(htmlID+':'+f.index,f.bytes);
htmlMsg.attachments=htmlFiles.map(f=>({index:f.index,name:f.name,size:f.bytes.length,openable:true}));emit();
const viewRow=name=>control('View '+name),viewer=()=>active('[data-html-viewer]'),titled=name=>viewer()?.querySelector('h1,h2,h3')?.textContent===name;
// The host's same-origin frame document is readable; the shell it frames (and the file in it) is opaque.
const frameOf=()=>viewer()?.querySelector('iframe'),shell=()=>{const f=frameOf()?.contentDocument?.querySelector('iframe');return f?new URL(f.src).pathname:'';};
const ready=(name,mode)=>titled(name)&&shell()===(mode==='online'?'/html-view-online':'/html-view')&&frameOf()?.title===name&&new URL(frameOf().src).pathname===(mode==='online'?'/html-frame-online':'/html-frame')&&viewer().getAttribute('data-html-viewer')===mode&&viewer().querySelector('[data-html-network]')?.getAttribute('data-html-network')===mode;
const noOnline=()=>!bannerLoad()&&!control('More',viewer())&&viewer()?.querySelector('[data-html-network]')?.textContent.includes('Scripts and internet content are off in this view.');
const disabledOnline=()=>htmlAndroid?noOnline():bannerLoad()?.disabled===true;
const loading=name=>titled(name)&&!frameOf()&&viewer().querySelector('[role=status]')?.textContent.startsWith('Loading page…')&&control('Download '+name,viewer())?.disabled===true&&disabledOnline();
const bannerLoad=()=>{const b=viewer()?.querySelector('[data-html-network]');return b&&control('Load online content',b);},menuItem=name=>{const m=active('[role="menu"]');return m&&control(name,m);};
const reads=index=>reports.fileCalls.filter(c=>c.id===htmlID&&c.index===index).map(c=>c.result===undefined?'refused':'read').join();
await until(()=>viewRow('fixture-report.html'),'synthetic HTML file row offered');
failReadOnce=htmlID+':0';
await tap('htmlchoices.view-refused',viewRow('fixture-report.html'),brief(()=>loading('fixture-report.html')),'viewer opens at input with the page loading and Download disabled',
 ()=>viewer()?.querySelector('[role=alert]')?.textContent==='Couldn’t open this page: Synthetic file read interrupted'&&control('Download fixture-report.html',viewer())?.disabled===true&&disabledOnline()&&!frameOf()&&reads(0)==='refused');
await tap('htmlchoices.next',control('Next file',viewer()),brief(()=>loading('fixture-notes.html')),'title names the next file at input while it loads',
 ()=>ready('fixture-notes.html','offline')&&!control('Next file',viewer())&&!!control('Previous file',viewer())&&reads(1)==='read');
await tap('htmlchoices.previous-recovers',control('Previous file',viewer()),brief(()=>loading('fixture-report.html')),'title names the refused file at input while it is read again',
 ()=>ready('fixture-report.html','offline')&&!viewer().querySelector('[role=alert]')&&control('Download fixture-report.html',viewer())?.disabled===false&&reads(0)==='refused,read');
// Catch the viewer's download before the desktop document listener creates
// its own one-use anchor or saves to disk. Android exercises native export.
const intents=[],capture=e=>{
 const a=e.composedPath().find(n=>n instanceof HTMLAnchorElement);
 if(!a||a.getRootNode()!==shadow)return;
 e.preventDefault();
 if(a.hasAttribute('download')&&!htmlAndroid)e.stopPropagation();
 intents.push({download:a.download,href:a.href,target:a.target});
};
window.addEventListener('click',capture,true);
try{
 await tap('htmlchoices.download',control('Download fixture-report.html',viewer()),()=>intents.some(i=>i.download==='fixture-report.html'),'download link for the exact file handed over at input',
  ()=>intents.length===1&&intents[0].href.startsWith('blob:')&&ready('fixture-report.html','offline'));
 const saved=new Uint8Array(await(await fetch(intents[0].href)).arrayBuffer());assert(saved.length===htmlFiles[0].bytes.length&&saved.every((v,i)=>v===htmlFiles[0].bytes[i]),'htmlchoices: Download changed the exact original bytes');
 if(htmlAndroid){
  assert(noOnline()&&ready('fixture-report.html','offline'),'Android always keeps HTML offline and offers no online control');
 }else{
  await tap('htmlchoices.more',control('More',viewer()),()=>!!menuItem('Load online content'),'More menu offers Load online content');
  await tap('htmlchoices.menu-online',menuItem('Load online content'),()=>viewer()?.getAttribute('data-html-viewer')==='online'&&visibleText('Scripts and internet content are on'),'online warning replaces the offline notice at input',
   ()=>ready('fixture-report.html','online')&&!active('[role="menu"]')&&!bannerLoad()&&reads(0)==='refused,read');
  await retire();
  await tap('htmlchoices.more-online',control('More',viewer()),()=>!!menuItem('Block online content'),'More menu offers Block online content');
  await tap('htmlchoices.menu-block',menuItem('Block online content'),()=>viewer()?.getAttribute('data-html-viewer')==='offline'&&!!bannerLoad(),'offline notice and its Load control return at input',
   ()=>ready('fixture-report.html','offline')&&!active('[role="menu"]')&&bannerLoad()?.disabled===false&&reads(0)==='refused,read');
  await retire();
  await tap('htmlchoices.banner-online',bannerLoad(),()=>viewer()?.getAttribute('data-html-viewer')==='online'&&!bannerLoad(),'banner Load switches this file online at input',()=>ready('fixture-report.html','online')&&reads(0)==='refused,read');
 }
 const mode=htmlAndroid?'offline':'online';
 // A link click inside the opaque shell is relayed by the host's frame document; the fixture cannot click
 // there, so it stands in for that relay alone (exact source and origin). Only the page's own offer is measured.
 const offerBar=()=>active('[data-html-link-offer]'),relay=url=>window.dispatchEvent(new MessageEvent('message',{data:{agentnetHtmlView:'open',url},origin:location.origin,source:frameOf().contentWindow}));
 relay('https://fixture.invalid/report');await until(()=>offerBar()?.textContent.includes('https://fixture.invalid/report'),'relayed link offered');
 await tap('htmlchoices.offer-dismiss',control('Dismiss',offerBar()),()=>!offerBar(),'link offer leaves at input',()=>!offerBar()&&ready('fixture-report.html',mode)&&!intents.some(i=>i.href.includes('fixture.invalid')));
 relay('https://fixture.invalid/next');await until(()=>offerBar()?.textContent.includes('https://fixture.invalid/next'),'second relayed link offered');
 await tap('htmlchoices.offer-open',offerBar().querySelector('a'),()=>!offerBar()&&intents.some(i=>i.href==='https://fixture.invalid/next'),'offer leaves and the exact link is handed to the browser at input',
  ()=>!offerBar()&&intents.filter(i=>i.href==='https://fixture.invalid/next'&&i.target===(htmlAndroid?'_self':'_blank')).length===1&&ready('fixture-report.html',mode));
}finally{window.removeEventListener('click',capture,true);}
const open=viewer();
await tap('htmlchoices.close',control('Close',open),()=>open.hasAttribute('data-ending-style')||!open.isConnected,'viewer starts closing at input',
 ()=>!open.isConnected&&!viewer()&&shadow.activeElement===viewRow('fixture-report.html')&&reports.fileCalls.filter(c=>c.id===htmlID).length===3);
await tap('htmlchoices.view',viewRow('fixture-report.html'),brief(()=>loading('fixture-report.html')),'a fresh viewer opens at input, offline again',
 ()=>ready('fixture-report.html','offline')&&reads(0)==='refused,read,read');
const again=viewer();await tap('htmlchoices.close-again',control('Close',again),()=>again.hasAttribute('data-ending-style')||!again.isConnected,'viewer starts closing at input',()=>!again.isConnected&&!viewer());
