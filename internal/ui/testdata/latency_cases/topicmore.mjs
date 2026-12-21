// Invented topics only. Every topic read is answered after a real delay, so
// each step can prove what is on screen while the answer is still pending.
const topicWord='Paging harbor';
const topicReads=[];
let pageRefusals=0;
const topicRow=(prefix,i,extra)=>({id:prefix+(i+1).toString(16).padStart(31,'0'),title:topicWord+' '+String(i+1).padStart(2,'0'),renamed:true,state:'active',last:'Paging note '+(i+1),
 last_at:new Date(Date.parse(now)-60000*(i+1)).toISOString(),count:1,unread:0,running:0,review:0,...extra});
const foundTopics=Array.from({length:20},(_,i)=>topicRow('a',i,{peer:peer.address,...binding}));
// More than one 200-topic page of possible destinations for a move.
const moveTopics=Array.from({length:205},(_,i)=>topicRow('c',i,{peer:peer.address,...binding}));
view.kind=overview.dms[0].kind='group';
view.title=overview.dms[0].title='Fixture paged topics';
view.topics=Array.from({length:65},(_,i)=>topicRow('b',i,{conv:view.id}));

const topicAPI=host.api;
host.api=async(path,body)=>{
 const url=new URL(path,location.href);
 if(url.pathname==='/api/thread'){
  await pause(chatLoadDelay);
  const topic=foundTopics.find(t=>t.id===url.searchParams.get('id'));
  assert(topic,'exact fixture topic');
  return {id:topic.id,peer:peer.address,key:{pinned:peer.fingerprint},approved:false,task_grant:'',topic:clone(topic),
   messages:[{id:topic.id,lid:topic.id,from:peer.address,from_key:peer.fingerprint,to:me.address,agent_id:topic.agent_id,dir:'in',body:'Paged move original',kind:'message',at:now,state:'stored',actions:[],can:[],author:{label:peer.label}}]};
 }
 if(url.pathname!=='/api/topics')return topicAPI(path,body);
 const get=k=>url.searchParams.get(k)||'',move=!get('conv')&&!get('q'),search=!get('conv')&&!move;
 assert(move?get('agent_id')===binding.agent_id&&get('limit')==='200':search?get('q')===topicWord:get('conv')===view.id&&get('state')==='active','topic page names its exact list');
 const rows=move?moveTopics:search?foundTopics:view.topics,start=Number(get('before')||0),end=start+Number(get('limit'));
 const read={search,start,limit:Number(get('limit')),done:false,refused:pageRefusals>0};
 topicReads.push(read);
 if(read.refused)pageRefusals--;
 await pause(writeDelay||160);
 read.done=true;
 if(read.refused)throw Error('Fixture topic list unavailable');
 return {topics:clone(rows.slice(start,end)),matched:rows.length,...(end<rows.length?{next:String(end)}:{})};
};

// --- actions ---
const refusalText='Fixture topic list unavailable';
const waiting=()=>topicReads.at(-1)?.done===false;
// Both lists use the same paging. Every pending state must be on screen
// before its read is answered.
const paged=(box,list,size,total,more)=>{
 const count=()=>box()?.querySelectorAll('ul[aria-label="'+list+'"] > li').length||0;
 const alert=()=>[...(box()?.querySelectorAll('[role="alert"]')||[])].find(e=>shown(e)&&e.textContent.includes(refusalText));
 const next=n=>control(more+' ('+(total-n)+')',box());
 return {count,alert,next,retry:()=>alert()&&control('Try again',alert()),
  held:n=>waiting()&&onScreen(next(n))&&next(n).disabled&&count()===n&&!alert(),
  ready:n=>count()===n&&!alert()&&next(n)?.disabled===false};
};
// Starts and refusals, in order: one input is one read of the exact page.
const reads=want=>{
 const got=topicReads.map(r=>r.start+(r.refused?' refused':'')).join();
 assert(got===want,'topic reads '+got+', expected '+want);
 topicReads.length=0;
};

const field=()=>active('[data-part="list"] input[type="search"]');
const openSearch=async id=>{if(!field())await tap(id,control('Search chats'),()=>onScreen(field()),'chat search input visible');};
const found=paged(()=>active('[data-part="list"]'),'Matching topics',8,20,'Show more topics');
await openSearch('topicmore.search-open');
await fill('topicmore.search',field(),topicWord,()=>field()?.value===topicWord,'exact topic query visible',()=>found.ready(8));
pageRefusals=1;
await tap('topicmore.search-more-refused',found.next(8),()=>found.held(8),'next-page control disabled and first page retained while pending',
 ()=>onScreen(found.alert())&&found.count()===8&&found.next(8)?.disabled===false);
// Try again reloads what is listed; the next page needs its own input.
await tap('topicmore.search-retry',found.retry(),()=>found.held(8),'refusal clears and the list shows it is loading',()=>found.ready(8));
await tap('topicmore.search-more',found.next(8),()=>found.held(8),'next-page control disabled and first page retained while pending',()=>found.ready(16));
reads('0,8 refused,0,8');
await tap('topicmore.search-clear',control('Clear search')||control('Cancel'),()=>!field()?.value&&!found.count(),'query and its topics leave');

await chat();
const all=()=>sheet('All topics');
const listed=paged(all,'Active topics',30,65,'Show more');
pageRefusals=1;
await tap('topicmore.all-open',control(/^All topics/),()=>!!all(),'all topics opens',()=>onScreen(listed.alert()));
await tap('topicmore.all-retry',listed.retry(),()=>waiting()&&!listed.alert()&&visibleText('Loading topics…'),'refusal is replaced by the loading line',()=>listed.ready(30));
await tap('topicmore.all-more',listed.next(30),()=>listed.held(30),'next-page control disabled and first page retained while pending',()=>listed.ready(60));
reads('0 refused,0,30');

// Collect these so one run names every control that still leaves the person
// without a visible pending state or refusal. A second after the answer is
// late enough to call it missing.
const silent=[];
const check=async(id,el,pending,description,complete)=>{
 const before=topicReads.length;
 let answered;
 const within=(visible,what)=>()=>{
  if(visible())return true;
  if(topicReads.length>before&&!waiting()&&performance.now()-(answered??=performance.now())>1000)throw Error(id+': '+what);
  return false;
 };
 try{await tap(id,el,within(pending,'no visible pending state before the answer'),description,within(complete,'answer never shown'));}
 catch(e){silent.push(e.message);}
 await until(()=>!waiting(),'topic read answered');
};
pageRefusals=1;
await check('topicmore.all-more-refused',listed.next(60),()=>listed.held(60),'next-page control disabled and listed topics retained while pending',
 ()=>onScreen(listed.alert())&&listed.count()===60);
await closeSheet('topicmore.all-close','All topics');
if(control('Back to chats'))await tap('topicmore.back',control('Back to chats'),()=>onScreen(control('Search chats'))||onScreen(field()),'chat list returns');
await openSearch('topicmore.search-reopen');
pageRefusals=1;
await fill('topicmore.search-refused',field(),topicWord,()=>field()?.value===topicWord,'exact topic query visible',()=>onScreen(found.alert()));
await check('topicmore.search-retry-empty',found.retry(),()=>waiting()&&!found.alert()&&!visibleText('Nothing matches'),'refusal clears without claiming that nothing matches while pending',
 ()=>found.ready(8));

const original=()=>root.querySelector('[data-mid="'+foundTopics[0].id+'"] [data-message-bubble]');
await tap('topicmore.open-topic',control(new RegExp('^'+foundTopics[0].title+','),active('[data-part="list"]')),
 ()=>onScreen(active('section[aria-busy="true"]'))||onScreen(original()),'found topic visibly opens',()=>onScreen(original()));
await retire();
await contextMenu('topicmore.move-actions',original(),()=>!!sheetAction('Move to topic…'),'message offers a move');
const move=()=>sheet('Move selected messages'),load=()=>control('Load more topics',move());
await tap('topicmore.move-open',sheetAction('Move to topic…'),()=>!!move(),'move sheet visible',()=>!!load());
await retire();
const places=()=>[...move().querySelectorAll('select option')].map(o=>o.value).filter(v=>v&&v!=='new');
const moveAlert=()=>[...move().querySelectorAll('[role="alert"]')].find(e=>e.textContent.includes(refusalText));
const loading=()=>waiting()&&!moveAlert()&&(!load()||load().disabled);
topicReads.length=0;
pageRefusals=1;
await check('topicmore.move-more-refused',load(),loading,'next destinations shown pending',()=>onScreen(moveAlert())&&!!load()&&!load().disabled);
await check('topicmore.move-more',load(),loading,'refusal clears and next destinations shown pending',
 ()=>places().length===205&&new Set(places()).size===205&&!load()&&!moveAlert());
reads('200 refused,200');
assert(!silent.length,silent.join('; '));
