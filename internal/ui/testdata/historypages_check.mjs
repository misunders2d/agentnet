// Browser receiver for on-demand history pages (MEL-646).
const assert={ok:(x,m)=>{if(!x)throw Error(m)}};
import {Engine,memoryStore,openIDB} from '../static/engine.mjs';
import * as wire from '../static/wire.mjs';
const browser=typeof window!=='undefined',fetched=[],acks=[];
let holdPageFetch;
let checks=0;const check=(x,m)=>{assert.ok(x,m);checks++;};
const blobs=new Map(),pubs=new Map(),chains=new Map(),profiles=new Map(),engines=[];
const json=(v,status=200)=>new Response(v==null?null:JSON.stringify(v),{status});
const fetch=async(url,o={})=>{
 const u=new URL(url),p=u.pathname;
 // Blob state replies carry no bytes, as the relay's do.
 const state=({bytes,...b})=>json(b);
 if(p==='/v1/blobs'){const b=JSON.parse(o.body);blobs.set(b.id,{...b,received:0,state:'uploading',bytes:new Uint8Array(b.size)});return state(blobs.get(b.id));}
 if(p.startsWith('/v1/blobs/')){const id=p.split('/')[3],b=blobs.get(id);if(p.endsWith('/data')){fetched.push(id);if(holdPageFetch){const fail=await holdPageFetch();if(fail)return json({error:'temporarily unavailable'},503);}if(!b)return json({error:'not found'},404);return new Response(b.bytes);}if(o.method==='PUT'){const bytes=new Uint8Array(o.body);b.bytes.set(bytes,Number(u.searchParams.get('offset')));b.received+=bytes.length;}if(p.endsWith('/complete'))b.state='stored';return state(b);}
 if(p==='/v1/version')return json({features:['env2','env3','person2','caps','notify1']});
 if(p.endsWith('/profile'))return json(profiles.get(p.slice(11,-8)));
 if(p.startsWith('/v1/persons/')&&p.endsWith('/chain'))return json({records:chains.get(p.slice(12,-6)).filter(r=>r.seq>Number(u.searchParams.get('after'))),more:false});
 if(/^\/v1\/agents\/[^/]+\/[^/]+$/.test(p))return json({public:JSON.parse(wire.marshalPublic(pubs.get(p.slice(11))))});
 if(p==='/v1/messages')return json({state:'custody'});
 if(p.endsWith('/wait'))return json({state:'custody'});
 if(p.endsWith('/ack')){
  // As the Hub's ackAttachments: only attachments=keep|release, once, alone.
  const keys=[...u.searchParams.keys()],v=u.searchParams.getAll('attachments');
  if(keys.length&&(keys.length!==1||v.length!==1||!['keep','release'].includes(v[0])))return json({error:'attachments must be keep or release, once'},400);
  acks.push(p.split('/')[3]+':'+(v[0]||''));return json(null,204);
 }
 throw Error('Unexpected synthetic route '+p);
};
const archiveCaps=[wire.CapEnv2,wire.CapPerson,wire.CapRootSync,wire.CapReadSync,wire.CapRoom,wire.CapOwnSyncV2,wire.CapOwnSyncV3,wire.CapControl,wire.CapHistoryArchive];
async function caps(e,names=archiveCaps){
 const session=wire.newID();profiles.set(e.address,{person:JSON.parse(wire.rosterJSON(e.roster)),sessions:[session],caps:[JSON.parse(wire.capsJSON(await wire.newCaps(e.keys,e.address,session,names)))],live:true});
}
async function device(address){
 const name='archive-pages-'+wire.newID(),store=browser?await openIDB(name):memoryStore(),e=new Engine({store,base:'https://synthetic.invalid',fetch});e.fixtureStoreName=name;engines.push(e);
 e.keys=await wire.newKeys();e.address=address;e.pub=await wire.publicEntry(e.keys,address);e.fp=await wire.fingerprint(e.pub);e.connected=false;pubs.set(address,e.pub);return e;
}
async function person(address){
 const e=await device(address);e.roster=await wire.newRoster(e.keys,address,address.split('/')[0]);e.me=await e.personRecord([e.roster],'self',null);
 chains.set(e.me.person,[JSON.parse(wire.rosterJSON(e.roster))]);
 await e.store.write([{s:'kv',k:'identity',v:{keys:e.keys,address,fingerprint:e.fp}},{s:'kv',k:'person',v:e.me}]);await e.pinDevices(e.me);await caps(e);return e;
}
async function sibling(owner,address){
 const e=await device(address),join=await wire.joinConsent(e.keys,address,owner.me.person,owner.me.seq+1,owner.me.hash);
 const humans=[...await wire.rosterHumans(owner.roster),e.fp];
 const next=await wire.nextRoster(owner.keys,owner.address,owner.roster,[...owner.me.devices.map(d=>pubs.get(d.address)),e.pub],join,owner.roster.label,humans);
 const steps=[...await Promise.all(chains.get(owner.me.person).map(r=>wire.parseRoster(r))),next];
 owner.roster=next;owner.me=await owner.personRecord(steps,'self',owner.me);e.roster=next;e.me=await e.personRecord(steps,'self',null);
 chains.set(owner.me.person,steps.map(r=>JSON.parse(wire.rosterJSON(r))));
 await owner.store.write([{s:'kv',k:'person',v:owner.me}]);await owner.pinDevices(owner.me);
 await e.store.write([{s:'kv',k:'person',v:e.me},{s:'kv',k:'identity',v:{keys:e.keys,address,fingerprint:e.fp}}]);await e.pinDevices(e.me);await caps(e);await caps(owner);return e;
}

// On-demand history pages (MEL-646) at a browser receiver: a Go source names a
// page's chat and send-time range in the signed descriptor's attachment name.
// The browser catalogs and acknowledges a page at once, fetches only the
// newest page of a chat with nothing to show, fetches one older page per
// request, never fetches a deleted chat's pages, and shows a page the Hub no
// longer holds as unavailable. Its acks ask the relay to keep a waiting
// page (?attachments=keep) and release it once imported, unavailable or
// deleted past; nothing is fetched ahead of a request. Synthetic relay; real
// seals and ciphertext.
const desk=await person('pages/desk'),phone=await sibling(desk,'pages/phone'),peer=await person('pages-peer/desk');
for(const e of [desk,phone])await e.store.write([{s:'persons',k:peer.me.person,v:{...peer.me,state:'pinned'}},{s:'pins',k:peer.address,v:{address:peer.address,json:wire.marshalPublic(peer.pub),fingerprint:peer.fp,pending:null}}]);
const ops=[];
for(let j=0;j<3;j++){const id=wire.newID(),m={id,from:desk.address,to:peer.address,ts:j+1,kind:'message',body:'paged '+j,attachments:[]};ops.push({s:'outbox',k:id,v:{...m,v:1,at:(j+1)*1000,fp:peer.fp,envelope:await wire.seal(m,desk.keys,peer.pub),state:'delivered'}});}
await desk.store.write(ops);
desk.connected=true;
const settle=async e=>{for(let i=0;i<64;i++){const active=[e.historyRun,e.archiveRun,e.importRun,e.outboxPass,e.syncOutboxPass,e.receiptsRun].filter(Boolean);if(!active.length)return;await Promise.all(active);}throw Error('workers did not settle');};
for(let i=0;i<8;i++){await desk.runHistory();await settle(desk);}
const part=(await desk.store.outboxSub(wire.SubHistoryArchive)).find(r=>r.state==='custody');
check(part,'source uploaded one part to reuse as page ciphertext');
const sealed=JSON.parse(part.envelope),opened=await wire.open(part.envelope,phone.keys,phone.address,desk.pub);
const pageName=p=>'agentnet-history-page.'+wire.b64(new TextEncoder().encode(JSON.stringify(p))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')+'.json.gz';
const descriptor=async(conv,first,last,attachment=opened.attachments[0])=>{
 const id=wire.newID(),data=await wire.seal({v:2,id,from:desk.address,to:phone.address,ts:sealed.ts,kind:'message',sub:wire.SubHistoryArchive,replica:true,body:opened.body,attachments:[{...attachment,name:pageName({conv,first,last})}]},desk.keys,phone.pub);
 return {id,data};
};
const job=id=>phone.store.get('kv','history-archive/in/'+id);
const receipt=id=>phone.store.get('receipts',id);
const acked=(id,what)=>acks.includes(id+':'+what);
phone.connected=true;
// Each page here reuses one 3-row part; the phone's recent window is one
// such page (Go historyPageEntries, lowered as Go tests lower it).
phone.historyPageEntries=3;
const step=async()=>{await phone.archives().wake();await settle(phone);await phone.flushReceipts();}; // receipts go with the next receive batch
// Pages normally arrive newest first, but a held descriptor can be admitted
// after an older one: the newest page by range still comes eagerly.
const mid=await descriptor('chat-a',2,2),newest=await descriptor('chat-a',3,3),oldest=await descriptor('chat-a',1,1);
await phone.admit(mid.data,wire.parseEnvelope(mid.data));
check((await receipt(mid.id))?.state==='delivered'&&(await receipt(mid.id))?.attachments==='keep'&&!(await job(mid.id)).retained,'a page is acknowledged at admission with keep, before its ciphertext is fetched');
check((await job(mid.id)).conv==='chat-a'&&(await job(mid.id)).last===2,'page catalogued with its chat and range');
await step();
check(fetched.length===1&&(await job(mid.id)).state==='done','the only page of an empty chat comes eagerly');
check(acked(mid.id,'keep')&&acked(mid.id,'release'),'its keep went to the relay, then its release once imported');
await phone.admit(newest.data,wire.parseEnvelope(newest.data));await step();
check(fetched.length===2&&(await job(newest.id)).state==='done','a newer page admitted later still comes eagerly');
await phone.admit(oldest.data,wire.parseEnvelope(oldest.data));await step();await step();
// The relay keeps its ciphertext for this device (keep ack); nothing is
// fetched before the reader scrolls there.
check(fetched.length===2&&(await job(oldest.id)).state!=='done'&&!(await job(oldest.id)).retained&&acked(oldest.id,'keep')&&!acked(oldest.id,'release'),'an older page waits on the relay, kept, not fetched');
check((await phone.olderHistoryField('chat-a')).history_older==='available','older history offered');
const asked=await phone.requestOlderHistory('chat-a');
check(asked.history_older==='loading'&&(await job(oldest.id)).requested===true,'request answers loading at once and marks the newest waiting page');
await step();
check(fetched.length===3&&(await job(oldest.id)).state==='done'&&acked(oldest.id,'release'),'one request fetches and imports exactly one page, then releases it');
check(!(await phone.olderHistoryField('chat-a')).history_older,'nothing older left');
const older=await descriptor('chat-a',1,1);await phone.admit(older.data,wire.parseEnvelope(older.data));await step();
check(fetched.length===3&&(await phone.olderHistoryField('chat-a')).history_older==='available'&&(await job(older.id)).state!=='done','a page no newer than one already in waits on the relay');
// A chat deleted after its pages: nothing is offered or fetched; the relay
// is told to release the waiting page.
// An earlier build kept this page's ciphertext here ahead of a request.
await phone.store.write([{s:'files',k:'archive/'+older.id,v:{ct:blobs.get(opened.attachments[0].blob.id).bytes}},{s:'kv',k:'history-archive/in/'+older.id,v:{...await job(older.id),retained:true}}]);
await phone.loadErased(); // as the engine's start does
await phone.store.write([...phone.deletedAtOp('chat-a',10)]);await phone.loadErased(); // what a delete here or a synced one writes
await settle(phone); // no explicit wake: the deletion itself sweeps kept pages
check(!(await phone.store.get('files','archive/'+older.id))&&!(await job(older.id)).retained,'a deletion removes its kept page ciphertext at once');
check((await job(older.id)).released===true&&acked(older.id,'release'),'a deletion releases its waiting page on the relay');
check(!(await phone.olderHistoryField('chat-a')).history_older,'deleted chat offers no older history');
await phone.requestOlderHistory('chat-a');await phone.archives().wake();await settle(phone);
check(fetched.length===3&&!(await job(older.id)).requested,'deleted chat fetches nothing');
// A chat listed late (no messages yet): only its newest page comes eagerly.
await phone.store.write([{s:'inbox',k:'live-late',v:{id:'live-late',conv:'chat-late',from:peer.address,to:phone.address,ts:99,kind:'message',body:'live first',state:'new'}}]); // a live message that came first does not hide recent history
const lateNew=await descriptor('chat-late',2,3),lateOld=await descriptor('chat-late',1,1);
// A Go source sends a chat's pages newest first (recent-first catch-up).
for(const d of [lateNew,lateOld])await phone.admit(d.data,wire.parseEnvelope(d.data));
await phone.archives().wake();await settle(phone);
check(fetched.length===4&&(await job(lateNew.id)).state==='done'&&(await job(lateOld.id)).state!=='done'&&!(await job(lateOld.id)).retained,'late-listed chat fetches and imports its newest page only; the older one waits on the relay');
// The Hub no longer holds a page: unavailable, no retry loop.
const gone=await descriptor('chat-gone',1,2,{...opened.attachments[0],blob:{...opened.attachments[0].blob,id:wire.newID()}});
await phone.admit(gone.data,wire.parseEnvelope(gone.data));
await phone.archives().wake();await settle(phone);
const goneFetches=fetched.length;
await phone.archives().wake();await settle(phone);
check((await job(gone.id)).state==='gone'&&fetched.length===goneFetches&&acked(gone.id,'release'),'a page gone from the Hub ends without retry and is released');
check((await phone.olderHistoryField('chat-gone')).history_older==='unavailable','gone page shows unavailable');
// A page whose writer has since left this person ends unavailable.
const orphan=await descriptor('chat-orphan',1,2);
await phone.admit(orphan.data,wire.parseEnvelope(orphan.data));
const ownRecord=await phone.store.get('kv','person');
await phone.store.write([{s:'kv',k:'person',v:{...ownRecord,devices:ownRecord.devices.filter(d=>d.address!==desk.address)}}]);
await phone.requestOlderHistory('chat-orphan');await phone.archives().wake();await settle(phone);
check((await job(orphan.id)).state==='gone'&&(await phone.olderHistoryField('chat-orphan')).history_older==='unavailable','a page from a removed device ends unavailable, not failed');
await phone.archives().wake();await settle(phone);
check(!(await phone.store.get('files','archive/'+orphan.id))&&!(await job(orphan.id)).retained,'an unavailable page keeps no ciphertext');
await phone.store.write([{s:'kv',k:'person',v:ownRecord}]);
// A page an earlier build kept on this device imports from that copy, with
// no fetch, even once the relay no longer holds it.
const keptNew=await descriptor('chat-kept',2,2),keptOld=await descriptor('chat-kept',1,1);
for(const d of [keptNew,keptOld])await phone.admit(d.data,wire.parseEnvelope(d.data));
await phone.archives().wake();await settle(phone);
const keptBlob=blobs.get(opened.attachments[0].blob.id);
await phone.store.write([{s:'files',k:'archive/'+keptOld.id,v:{ct:keptBlob.bytes}},{s:'kv',k:'history-archive/in/'+keptOld.id,v:{...await job(keptOld.id),retained:true}}]);
check((await job(keptOld.id)).state!=='done','older page kept here by an earlier build, not imported');
blobs.delete(opened.attachments[0].blob.id); // hub cleanup --delivered-older-than
const keptFetches=fetched.length;
await phone.requestOlderHistory('chat-kept');await phone.archives().wake();await settle(phone);
check((await job(keptOld.id)).state==='done'&&fetched.length===keptFetches&&!(await phone.olderHistoryField('chat-kept')).history_older,'kept page imports after the relay removed it');
// The writer's key in question (another key offered, undecided): its older
// page neither imports nor ends; once the pinned key is kept, it imports.
blobs.set(opened.attachments[0].blob.id,keptBlob);
const keyNew=await descriptor('chat-key',2,2),keyOld=await descriptor('chat-key',1,1);
for(const d of [keyNew,keyOld])await phone.admit(d.data,wire.parseEnvelope(d.data));
await phone.archives().wake();await settle(phone);
const deskPin=await phone.store.get('pins',desk.address);
await phone.store.write([{s:'pins',k:desk.address,v:{...deskPin,pending:{json:wire.marshalPublic(peer.pub),fingerprint:peer.fp}}}]);
await phone.requestOlderHistory('chat-key');await phone.archives().wake();await settle(phone);
check(!['done','gone'].includes((await job(keyOld.id)).state),'a page whose writer key is in question neither imports nor ends');
await phone.store.write([{s:'pins',k:desk.address,v:deskPin}]);
await phone.requestOlderHistory('chat-key');await phone.archives().wake();await settle(phone);
check((await job(keyOld.id)).state==='done','after the pinned key is kept the page imports');
// An eager part (no page name) keeps the retained-before-ack contract.
check(opened.attachments[0].name==='agentnet-history-v2.json.gz'&&wire.parseHistoryPageName(opened.attachments[0].name)===null,'legacy part name is not a page');
// A waiting page an earlier build catalogued (plain ack, no keep marker) is
// acknowledged once more with keep; its body is not fetched.
const interimNew=await descriptor('chat-interim',2,2),interimOld=await descriptor('chat-interim',1,1);
for(const d of [interimNew,interimOld])await phone.admit(d.data,wire.parseEnvelope(d.data));
await step();
const {keep:_,...interimJob}=await job(interimOld.id);
await phone.store.write([{s:'kv',k:'history-archive/in/'+interimOld.id,v:interimJob}]);
const interimFetches=fetched.length,interimAcks=acks.filter(a=>a===interimOld.id+':keep').length;
await step();
check((await job(interimOld.id)).keep===true&&acks.filter(a=>a===interimOld.id+':keep').length===interimAcks+1&&fetched.length===interimFetches,'an interim waiting page is acknowledged once more with keep, not fetched');
await step();
check(acks.filter(a=>a===interimOld.id+':keep').length===interimAcks+1,'that keep is sent once');
// Recent window (Go TestHistoryPagesRecentWindow): a source's first page can
// be a sliver, and the chat's next newest rows come in the next page, older
// or in the same second. With nothing asked, the window is topped up page
// by page, newest first, until one page of rows (7 here) is in; older pages
// wait on the relay. Distinct seconds and one shared second alike.
phone.historyPageEntries=7;
await step(); // other chats' waiting pages that a 7-row window now wants come first
for(const [conv,ranges] of [['chat-window',[[4,5],[3,4],[2,3],[1,2]]],['chat-second',[[5,5],[5,5],[5,5],[5,5]]]]){
 const pages=[];for(const [first,last] of ranges)pages.push(await descriptor(conv,first,last));
 const before=fetched.length;
 for(const d of pages)await phone.admit(d.data,wire.parseEnvelope(d.data));
 await step();
 const states=await Promise.all(pages.map(async d=>(await job(d.id)).state));
 check(fetched.length===before+3&&states.slice(0,3).every(x=>x==='done'),conv+': the newest pages come until the window holds 7 rows (3+3+3): '+states+', '+(fetched.length-before)+' fetched');
 check(states[3]!=='done'&&!(await job(pages[3].id)).retained&&acked(pages[3].id,'keep')&&(await phone.olderHistoryField(conv)).history_older==='available',conv+': the page past the window waits on the relay, kept');
 await step();
 check(fetched.length===before+3,conv+': nothing more is fetched without a request');
 await phone.requestOlderHistory(conv);await step();
 check(fetched.length===before+4&&(await job(pages[3].id)).state==='done',conv+': one request fetches the next older page');
}
phone.historyPageEntries=3;

// Add the index to a v14 catalog and check both the hot read and a warm pass.
async function checkLargeCatalog(){
 const name='archive-catalog-'+wire.newID(),prefix='history-archive/in/';
 const waiting={id:'waiting',conv:'selected',last:5,index:0,state:'pending',keep:true,requested:true,error:'import_pending'};
 const old=await new Promise((resolve,reject)=>{
  const req=indexedDB.open(name,14);
  req.onupgradeneeded=()=>{
   const kv=req.result.createObjectStore('kv');
   for(let i=0;i<1024;i++){
    const done='done-'+i,older='older-'+i;
    kv.put({id:done,conv:'busy',last:1025+i,index:200,state:'done'},prefix+done);
    kv.put({id:older,conv:'busy',last:i+1,index:0,state:'pending',keep:true},prefix+older);
   }
   kv.put(waiting,prefix+waiting.id);
   kv.put({id:'gone',conv:'selected',last:4,state:'gone'},prefix+'gone');
   kv.put({id:'other-kv',conv:'selected',last:6,state:'pending'},'unrelated-record');
  };
  req.onerror=()=>reject(req.error);
  req.onsuccess=()=>resolve(req.result);
 });
 // While an old tab is open the new tab gets a clear refusal. Its retry must keep the rows.
 let lateUpgrade=false;
 try{
  const blocked=await openIDB(name,undefined,()=>{lateUpgrade=true;}).then(db=>{db.close();return null;},err=>err);
  check(blocked?.upgradeBlocked&&blocked.message==='storage is blocked by another tab','an open old tab reports the blocked upgrade');
 }finally{old.close();}
 const store=await openIDB(name),catalog=new Engine({store});
 check(!lateUpgrade,'a late unblocked upgrade leaves the original refusal visible');
 const second=await openIDB(name);
 try{
  let scans=0,attempts=0;
  const readPrefix=store.prefix;
  store.prefix=(s,key)=>{if(s==='kv'&&key===prefix)scans++;return readPrefix(s,key);};
  catalog.archiveSwept=true;
  catalog.readSyncAuthority=async()=>{attempts++;throw Error('unexpected archive import');};
  check((await catalog.olderHistoryField('selected')).history_older==='failed'&&scans===0,'index finds a v14 failed request without reading the full catalog');
  const passes=await catalog.archives().wake();
  check(passes.every(result=>result.status==='fulfilled')&&scans===1&&attempts===0,'a warm pass reads the catalog once and skips older pages behind a full recent window');
  await second.write([{s:'kv',k:prefix+waiting.id,v:{...waiting,state:'done'}}]);
  check((await catalog.olderHistoryField('selected')).history_older==='unavailable','index sees committed state from another connection and ignores unrelated KV records');
  catalog.deletedAt=new Map([['selected',4]]);
  check(!(await catalog.olderHistoryField('selected')).history_older&&scans===1,'indexed views exclude pages at the deletion cutoff');
 }finally{
  second.close();
  store.close();
 }
}

if(browser){
 const conv='chat-retry', recent=await descriptor(conv,2,2), older=await descriptor(conv,1,1);
 const dm=await phone.api('/api/dm/new',{address:peer.address});
 for(const d of [recent,older])await phone.admit(d.data,wire.parseEnvelope(d.data));
 await step();
 let enter,release;
 const entered=new Promise(resolve=>enter=resolve),blocked=new Promise(resolve=>release=resolve);
 holdPageFetch=()=>{enter();return blocked;};
 let failedAt;
 const unlisten=phone.listen(()=>phone.olderHistoryField(conv).then(field=>{
  if(field.history_older==='failed')failedAt??=performance.now();
 }));
 const before=fetched.length, start=performance.now();
 const loading=await phone.api('/api/dm/history/older',{id:conv});
 const loadingMs=Math.round(performance.now()-start);
 check(loading.history_older==='loading'&&loadingMs<1100,'the request returns loading before the blob replies');
 await entered;
 const navigateStart=performance.now(), openedDM=await phone.api('/api/dm?id='+dm.id+'&group_refs=0');
 const navigateMs=Math.round(performance.now()-navigateStart);
 check(openedDM.id===dm.id&&navigateMs<1100,'another chat opens while the page fetch is blocked');
 check((await phone.requestOlderHistory(conv)).history_older==='loading'&&fetched.length===before+1,'repeated request does not fetch another page');
 const sendID=wire.newID(),sendStart=performance.now();
 await phone.api('/api/dm/send',{ id:sendID, conv:dm.id, body:'while history waits' });
 const queuedMs=Math.round(performance.now()-sendStart);
 const copies=await phone.store.transferOriginal('outbox',dm.id,sendID);
 check(queuedMs<1100&&copies.some(row=>row.to===peer.address),'an unrelated DM queues durably while the page fetch is blocked');
 // Let any already scheduled loading notification settle before the failure.
 await new Promise(resolve=>setTimeout(resolve,350));
 const failureStart=performance.now();
 release(true);
 await settle(phone);
 for(let i=0;i<100&&!failedAt;i++)await new Promise(resolve=>setTimeout(resolve,10));
 const failureMs=Math.round(failedAt-failureStart);
 check(failureMs<1100,'a failed fetch must notify the view after the loading event');
 check((await job(older.id)).index===0&&!acked(older.id,'release'),'temporary failure keeps the exact page without releasing it');
 holdPageFetch=null;
 await step();
 check(fetched.length===before+1&&(await phone.olderHistoryField(conv)).history_older==='failed','unrelated wakes preserve the failed state until the reader retries');
 await phone.requestOlderHistory(conv);await step();
 const finished=await job(older.id),released=acked(older.id,'release');
 check(fetched.length===before+2&&finished.state==='done'&&released,`retry fetches the same retained page and releases it after import (${fetched.length-before} fetches, ${finished.state}, release=${released})`);
 unlisten();
 await checkLargeCatalog();
 for(const e of engines){await settle(e);await e.close();e.store.close();}
 window.earlierHistoryFeedbackResult={ok:true,checks,loadingMs,navigateMs,queuedMs,failureMs};
}
console.log('history pages browser receiver checks',checks);
