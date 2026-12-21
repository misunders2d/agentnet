// Open a device request with the local thread read stalled. The original
// read deliberately finishes last and must not replace the retried view.
const linkID='8'.repeat(32), linkBody='Original fixture request waiting here';
const linkTopic={id:linkID,peer:peer.address,title:'Fixture waiting thread',last:linkBody,last_at:now,count:1};
overview.threads=[linkTopic];
overview.role='admin';
overview.review=[
 {id:linkID,peer:peer.address,kind:'question',reason:'held',why:linkBody,excerpt:'A short excerpt',at:now},
 {id:'relay-storage',kind:'message',reason:'relay_storage',notice:true,why:'Fixture Drive needs attention',excerpt:'Open Storage',at:now},
];
overview.quarantine=Array.from({length:13},(_,i)=>({id:(i+1).toString(16).padStart(32,'0'),peer:'retained-'+i+'/pc',
 code:'proof_pending',detail:'Retained fixture '+i,at:new Date(Date.parse(now)-i*1000).toISOString()}));
const linkAPI=host.api.bind(host);
let linkReads=0,releaseLink;
host.api=async(path,body)=>{
 const url=new URL(path,location.href);
 if(url.pathname!=='/api/thread')return linkAPI(path,body);
 assert(url.searchParams.get('id')===linkID,'only the selected request may load');
 const n=++linkReads;
 if(n===1)await new Promise(resolve=>{releaseLink=resolve;});
 else await pause(250);
 if(n===2)throw Error('Fixture thread read refused');
 return {id:linkID,peer:peer.address,key:{pinned:peer.fingerprint},topic:linkTopic,messages:[{
  id:linkID,lid:linkID,dir:'in',from:peer.address,kind:'question',at:now,state:'held',actions:['accept'],
  body:n===1?'Obsolete first snapshot':linkBody,delivery:'delivered',can:[],reactions:[]}]};
};
// --- actions ---
const notice=()=>active('[data-relay-storage]');
await tap('requestlinks.requests',button(/^Requests/),()=>onScreen(notice()),'relay notice is visible in Requests');
await tap('requestlinks.storage',control('Open Storage',notice()),()=>visibleText('What AgentNet keeps and where.'),'the exact storage destination opens');
await settings('About');
const diagnostics=()=>active('section[aria-labelledby="sync-diagnostics"]');
await tap('requestlinks.details',control('Technical details'),()=>!!diagnostics(),'technical details expose sync records');
const records=diagnostics().querySelector('details'),groups=()=>records.querySelectorAll('ul > li');
await tap('requestlinks.records',records.querySelector('summary'),()=>records.open&&groups().length===12,'initial twelve retained groups appear');
await tap('requestlinks.more',control('Show more problems'),()=>groups().length===13&&onScreen(groups()[12])&&
 groups()[12].textContent.includes('Retained fixture 12')&&!control('Show more problems'),'the last group appears at the button');
const request=()=>active('[data-card="r:'+linkID+'"]');
await tap('requestlinks.return',button(/^Requests/),()=>onScreen(request()),'the waiting request is visible');
const words=request().querySelector('details');
await tap('requestlinks.message',words.querySelector('summary'),()=>words.open&&onScreen(words.querySelector('p'))&&
 words.querySelector('p').textContent===linkBody,'the full original request is disclosed');
const opening=()=>active('section[aria-busy="true"][aria-label^="Opening "]');
await tap('requestlinks.thread',request().querySelector('[data-open]'),()=>onScreen(opening())&&linkReads===1,'destination appears during a stuck read');
// Wait for the actual six-second slow-open affordance outside the input measurement.
await until(()=>opening()&&control('Try again',opening()),'stalled thread offers retry',7100);
const trying=n=>brief(()=>onScreen(opening())&&visibleText('Trying again…')&&linkReads===n);
await tap('requestlinks.retry-refused',control('Try again',opening()),trying(2),
 'a second read starts before the first response',()=>visibleText('Fixture thread read refused')&&onScreen(control('Try again',opening())));
const ready=()=>{const row=active('[data-mid="'+linkID+'"]');return onScreen(row)&&row.textContent.includes(linkBody);};
await tap('requestlinks.retry',control('Try again',opening()),trying(3),
 'retry starts a fresh read and acknowledges it locally',ready);
releaseLink();
await until(()=>reports.apiCalls.filter(c=>c.path.startsWith('/api/thread?')&&c.result!=null).length===3,'all thread reads settled');
await frame();await frame();
assert(ready()&&!root.textContent.includes('Obsolete first snapshot')&&linkReads===3,'stale response did not replace the selected request');
