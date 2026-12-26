// Authority reads and their write-time checks cost the rows of one
// conversation (t5-delivery): a conv index on inbox and outbox, added by a
// new database version over existing rows, and exact compare-and-set over
// that conversation's rows, absence included. Generated rows only.
const assert=typeof window==='undefined'?(await import('node:assert/strict')).default:{
 equal:(a,b,m)=>{if(a!==b)throw Error((m||'Values differ')+': '+a+' !== '+b);},
 deepEqual:(a,b,m)=>{if(JSON.stringify(a)!==JSON.stringify(b))throw Error((m||'Structures differ')+': '+JSON.stringify(a));},
 ok:(x,m)=>{if(!x)throw Error(m||'Expected truthy');},
 rejects:async(fn,re)=>{try{await fn();}catch(e){if(re.test(e.message))return;throw e;}throw Error('Expected rejection '+re);},
};
import {Engine,memoryStore,openIDB} from '../static/engine.mjs';
import * as wire from '../static/wire.mjs';
import {listMessages, readChatView} from '../static/chatprojection.mjs';
const realIDB=typeof window!=='undefined';let checks=0;
const check=(x,m)=>{assert.ok(x,m);checks++;};
const convA='a'.repeat(64),convB='b'.repeat(64),id=n=>n.toString(16).padStart(32,'0');
const row=(n,conv,extra={})=>({id:id(n),lid:id(n),conv,at:1000+n,ts:1,kind:'message',body:'generated '+n,fp:'f'.repeat(64),...extra});
const inbox=[row(3,convA),row(1,convA),row(5,convB),row(2,convA,{sub:'event',state:'held',status:'review_notice'}),row(4,convB),{id:id(6),v:1,at:7,kind:'message',body:'device thread'}];
const keys=await wire.newKeys(),address='self/phone',fingerprint=await wire.fingerprint(await wire.publicEntry(keys,address));
const legacy=row(8,convB,{to:'peer/desk',state:'failed',detail:'update_required',envelope:'same sealed bytes',
  fp:fingerprint,control:true,aside:true,sub:wire.SubReaction,person:'peer',ref:{id:id(5),fingerprint}});
const outbox=[row(9,convA,{to:'peer/desk',state:'custody'}),legacy];
const name='conv-index-'+Math.random().toString(16).slice(2);
let st;
if(realIDB) {
 // The shipped v5 schema with rows already in it: version 6 adds the index over them.
 const old=await new Promise((resolve,reject)=>{const q=indexedDB.open(name,5);q.onupgradeneeded=()=>{const d=q.result;for(const s of ['kv','pins','persons','convs','inbox','outbox','held','lids','receipts','files','erased'])d.createObjectStore(s);
  for(const s of ['inbox','outbox']){const o=q.transaction.objectStore(s);o.createIndex('history_pos','history_pos');o.createIndex('device_arrival','device_arrival');if(s==='inbox')o.createIndex('history_arrival','history_arrival');}};q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error);});
 await new Promise((resolve,reject)=>{const tx=old.transaction(['inbox','outbox'],'readwrite');for(const r of inbox)tx.objectStore('inbox').put(r,r.id);for(const r of outbox)tx.objectStore('outbox').put(r,r.id);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});
 let updates=0;
 old.close();st=await openIDB(name,undefined,()=>updates++);
 check(updates===1,'upgrading a saved database announces the update');
 const current=await openIDB(name,undefined,()=>updates++);current.close();
 check(updates===1,'opening an up-to-date database does not announce an update');
 const v=await new Promise((resolve,reject)=>{const q=indexedDB.open(name);q.onsuccess=()=>{const d=q.result,info={version:d.version,indexes:['inbox','outbox'].map(s=>[...d.transaction(s).objectStore(s).indexNames].sort().join())};d.close();resolve(info);};q.onerror=()=>reject(q.error);});
 check(v.version===17&&v.indexes[0]==='control_ref,conv,device_arrival,history_arrival,history_pos,lid,state,status,thread_peer,transfer_lid,transfer_meta,transfer_topic'&&v.indexes[1]==='archive_pending,control_ref,conv,delivery_at,device_arrival,history_pos,lane_demote,lid,recipient_state,state,sub,thread_peer,transfer_lid,transfer_meta,transfer_topic','existing v5 database gains conversation and pending-state indexes without losing history: '+JSON.stringify(v));
} else {st=memoryStore();await st.write([...inbox.map(r=>({s:'inbox',k:r.id,v:r})),...outbox.map(r=>({s:'outbox',k:r.id,v:r}))]);}
check((await st.inboxStates(['held'])).map(r=>r.id).join()===id(2),'state index selects persisted pending row without historical messages');
check((await st.inboxStatus('review_notice')).map(r=>r.id).join()===id(2),'status index selects persisted report rows without historical scan');
check((await st.outboxControls()).map(r=>r.id).join()===legacy.id,'control index finds pre-upgrade copies for repair');
assert.deepEqual((await st.byConv('inbox',convA)).map(r=>r.id),[id(1),id(2),id(3)],'one conversation, existing rows, key order');checks++;
assert.deepEqual((await st.byConv('outbox',convB)).map(r=>r.id),[id(8)]);checks++;
check((await st.byConv('inbox','c'.repeat(64))).length===0,'unknown conversation reads nothing');
const late=row(7,convA);await st.write([{s:'inbox',k:late.id,v:late}]);
check((await st.byConv('inbox',convA)).map(r=>r.id).join()===[id(1),id(2),id(3),id(7)].join(),'rows written after the upgrade are indexed');
// authorityRows reads only the conversation: no whole-store read.
const e=new Engine({store:st,base:'https://isolated.invalid',fetch:async()=>{throw Error('no network');}});
const all=st.all;st.all=async s=>{if(s==='inbox'||s==='outbox')throw Error('whole-store read of '+s);return all(s);};
const fresh=async scope=>{const c=[];const rows=await e.authorityRows(scope,c);return {rows,c};};
try{
 const {rows}=await fresh({conv:convA});check(rows.length===5&&rows.every(r=>r.conv===convA),'authority rows of one conversation come from its index');
 const events=await fresh({conv:convA,sub:'event'});check(events.rows.length===1&&events.rows[0].id===id(2),'narrower scopes still filter exactly');
}finally{st.all=all;}
// The write-time check stays exact for the conversation and ignores others.
const conflict=/storage changed during verification/;
const guarded=async(change,why,conflicts=true)=>{
 const {c}=await fresh({conv:convA});await st.write(change);
 if(conflicts){await assert.rejects(()=>st.write([{s:'kv',k:'guarded',v:why}],c),conflict);check(await st.get('kv','guarded')!==why,why);}
 else{await st.write([{s:'kv',k:'guarded',v:why}],c);check(await st.get('kv','guarded')===why,why);}
};
await guarded([{s:'inbox',k:id(4),v:{...inbox[4],body:'other conversation changed'}}],'another conversation changing does not fail the write',false);
await guarded([{s:'outbox',k:id(8),v:{...outbox[1],state:'custody'}}],'another conversation outbox change does not fail it',false);
await guarded([{s:'inbox',k:id(1),v:{...inbox[1],body:'edited'}}],'a changed row of the conversation fails it');
await guarded([{s:'inbox',k:id(10),v:row(10,convA)}],'an added row of the conversation fails it (absence is guarded)');
await guarded([{s:'inbox',k:id(3)}],'a removed row of the conversation fails it');
await guarded([{s:'inbox',k:id(5),v:{...inbox[2],conv:convA}}],'a row moving into the conversation fails it');
await guarded([{s:'outbox',k:id(9),v:{...outbox[0],body:'edited sent'}}],'a changed sent row of the conversation fails it');
await guarded([{s:'outbox',k:id(9),v:{...outbox[0],body:'edited sent',state:'delivered'}}],'delivery progress of a sent row never fails it',false);
// A reply can name a physical copy or any copy's logical ID. Both
// namespaces are global, even if a local match was already found.
{
 const parent=row(100,convA,{lid:id(101)}), peer=row(102,convA,{lid:parent.lid,to:'peer/desk'});
 const save=(s,v)=>st.write([{s,k:v.id,v}]), remove=(s,k)=>st.write([{s,k}]);
 const view=new Engine({store:st,base:'https://isolated.invalid',fetch:async()=>{throw Error('no network');}});
 const scoped=st.byConv;let pageReads=0;
 st.all=async s=>{if(['inbox','outbox'].includes(s))throw Error('reply read the entire '+s);return all(s);};
 st.byConv=(s,conv)=>{pageReads++;check(conv===convA,'only scan the requested chat for excerpts');return scoped(s,conv);};
 try{
  check(await view.groupReply(convA,id(1))===id(1),'reply to a pre-upgrade inbox row');
  check(await view.groupReply(convA,id(9))===id(9),'reply to a pre-upgrade outbox row');
  await save('inbox',parent);await save('outbox',peer);
  for(const ref of [parent.id,parent.lid,peer.id])check(await view.groupReply(convA,ref)===parent.lid,'all exact copies use the same logical parent');
  await save('outbox',row(103,convB,{lid:parent.id}));
  await assert.rejects(()=>view.groupReply(convA,parent.id),/ambiguous/);
  await remove('outbox',id(103));
  await save('outbox',row(101,convB,{lid:parent.lid}));
  await assert.rejects(()=>view.groupReply(convA,parent.lid),/ambiguous/);
  view.continuityDMs=async()=>[{id:convA},{id:convB}];
  check(await view.logicalReply(convA,parent.lid,true,'Conversation',true)===parent.lid,'verified DM continuity still permits copies in both chats');
  await save('outbox',row(101,convA,{lid:id(104)}));
  await assert.rejects(()=>view.groupReply(convA,parent.lid),/ambiguous/);
  await save('outbox',row(101,convB,{control:true}));
  await save('inbox',row(105,convB,{aside:true,lid:parent.lid}));
  check(await view.groupReply(convA,parent.lid)===parent.lid&&pageReads===0,'no chat scan on a hit, even with unrelated controls and asides');
  const fingerprint=Array(4).fill('eeeeeeee').join('-'),lid=id(106),pid=id(107);
  const excerpt=row(108,convA,{sub:'excerpt',pid,body:JSON.stringify({v:1,from:'peer/desk',lid,id:id(109),kind:'message',from_key:fingerprint,ts:10,body:'selected'})});
  await save('inbox',excerpt);
  const grant=[];view.agentConv=async()=>({info:{grant}});
  await assert.rejects(()=>view.groupReply(convA,lid),/exact signed grant/);
  grant.push({fingerprint,lid});view.isRetracted=async()=>false;
  for(const ref of [lid,excerpt.id])check(await view.groupReply(convA,ref)===lid,'selected context needs its verified grant');
  view.isRetracted=async()=>true;
  await assert.rejects(()=>view.groupReply(convA,lid),/deleted selected context/);
  check(await view.groupReply(convA,id(110),false)===id(110),'optional missing reference kept');
  await assert.rejects(()=>view.groupReply(convA,id(110)),/not kept/);
 }finally{st.all=all;st.byConv=scoped;}
}
// An older control can need both startup repairs. Neither one should
// materialize the outbox, and retry must keep the new local author.
{
 await st.write([{s:'kv',k:'identity',v:{keys,address,fingerprint}},{s:'kv',k:'person',v:{person:'self'}},
   {s:'outbox',k:legacy.id,v:legacy}]);
 st.all=async s=>{if(s==='outbox')throw Error('startup read the entire outbox');return all(s);};
 try{
  await e.load();await e.load();
  const fixed=await st.get('outbox',legacy.id);
  check(fixed.person==='self'&&fixed.state==='queued'&&fixed.detail===''&&fixed.envelope===legacy.envelope,'exact local author and retry repairs survive restart');
 }finally{st.all=all;}
}
// Real IndexedDB used to do one read per message even when every
// attention or chat register was absent. Count requests and verify exact reads in
// dense, sparse, interleaved and unusually crowded key ranges.
if(realIDB)for(const prefix of ['attention/'+id(1)+'/'+convA+'/','deleted-account/','room-memberships/']){
 const keys=Array.from({length:128},(_,i)=>prefix+id(i*2));
 const requested=[...keys].reverse().concat(keys[1]);
 const put=rows=>st.write(rows.map(k=>({s:'kv',k,v:{key:k}})));
 const probe=async(present,gets,all)=>{
  const methods=['get','getAll','getAllKeys'],proto=IDBObjectStore.prototype;
  const original=methods.map(k=>proto[k]),calls={get:[],getAll:[],getAllKeys:[]};
  let values;
  try{
   for(const [i,k] of methods.entries())proto[k]=function(...args){
    if(this.name==='kv')calls[k].push(args);
    return original[i].apply(this,args);
   };
   values=await st.getMany('kv',requested);
  }finally{methods.forEach((k,i)=>{proto[k]=original[i];});}
  assert.deepEqual(values,requested.map(k=>present.has(k)?{key:k}:undefined),'requested order, repeats and absence');checks++;
  check(calls.getAllKeys.length===1&&calls.getAllKeys[0][1]===keys.length+1,'only a bounded key probe');
  check(calls.get.length===gets&&calls.getAll.length===all,'only exact point reads or one safe range read');
  check(calls.get.every(([k])=>requested.includes(k)),'an unrelated value is never loaded');
 };
 await probe(new Set(),0,0);
 const some=keys.filter((_,i)=>i%3===0);
 await put(some);await probe(new Set(some),0,1);
 await put([prefix+id(1)]);await probe(new Set(some),some.length,0);
 await put(keys);await probe(new Set(keys),requested.length,0);
}
// Refresh on open asks for the same final 20 custody IDs in primary-key
// order. No delivered bodies should cross the IndexedDB boundary in a
// large settled chat, and other conversations can never gain a lookup.
{
 const chat='4'.repeat(64),peer='5'.repeat(64),tiny='6'.repeat(64);
 const write=async(base,n,c,state)=>st.write(Array.from({length:n},(_,i)=>{
  const v=row(base+n-i,c,{state});return {s:'outbox',k:v.id,v};
 }));
 const probe=async(c,allowBodies=false)=>{
  const expected=(await st.byConv('outbox',c)).filter(r=>r.state==='custody').slice(-20).map(r=>r.id);
  const get=realIDB&&IDBIndex.prototype.getAll,paths=[],call=e.call;
  if(realIDB)IDBIndex.prototype.getAll=function(...args){
   if(this.objectStore.name==='outbox'&&!allowBodies)check(this.name==='state'&&args[0]==='custody','no full chat body read');
   return get.apply(this,args);
  };
  try{
   e.call=async(method,path)=>{paths.push([method,path]);return null;};
   await e.refreshDM(c);
  }finally{e.call=call;if(realIDB)IDBIndex.prototype.getAll=get;}
  assert.deepEqual(paths,expected.map(k=>['GET','/v1/messages/'+k]));
 };
 await write(3000,200,chat,'delivered');await probe(chat);
 await write(5000,1,chat,'custody');await probe(chat);
 await write(4000,48,chat,'custody');await write(6000,51,peer,'custody');
 await probe(chat);
 await write(7000,1,tiny,'custody');await probe(tiny,true);
 await probe('7'.repeat(64),true);
}
if (realIDB) {
  check(st.messageMark === undefined, "a store without the device lock cannot reuse rows");
  const lockedName = name + "-locked";
  await navigator.locks.request(lockedName, async lock => {
    const held = await openIDB(lockedName, lock);
    try {
      const before = held.messageMark;
      const write = held.write([{s:"inbox", k:id(1), v:row(1,convA)}]);
      check(held.messageMark !== before, "opening an inbox writer invalidates rows before returning");
      await write;
      const after = held.messageMark;
      await held.write([{s:"kv", k:"unrelated", v:true}]);
      check(held.messageMark === after, "an unrelated preference keeps the rows valid");
      await held.write([{s:"outbox", k:id(9), v:outbox[0]}]);
      check(held.messageMark !== after, "outbox changes also invalidate the list");
      const sent = held.messageMark;
      await held.write([{s:"inbox", k:id(1)}]);
      check(held.messageMark !== sent, "deletions invalidate the list");

      const put = (n, conv, body) => ({s:"inbox",k:id(n),v:row(n,conv,{body})});
      await held.write([put(2,convA,"old"),put(4,convA,"unchanged"),put(6,convA,"removed")]);
      const all=held.all, original=await listMessages(held, "inbox");
      const page = await readChatView(held, {}), scoped = held.byConv;
      held.byConv=async ()=>{ throw Error("a warm chat must use the list index"); };
      const reads=[];
      held.all=async s=>{ if (s==="inbox" || s==="outbox") reads.push(s); return all(s); };
      // A list requested behind a pending transaction must see stored values
      // in key order. The older list can still be rendering concurrently.
      const writing=held.write([put(7,convB,"last"),put(1,convA,"first"),put(2,convB,"edit"),
        {s:"inbox",k:id(6)},put(3,convB,"middle")]);
      const family=await readChatView(held, {}, [convA,convB]);
      assert.deepEqual(family.inbox,[...await scoped("inbox",convA),...await scoped("inbox",convB)]);
      assert.deepEqual(page.inbox.map(m=>m.body),["old","unchanged","removed"]);
      held.byConv=scoped;
      const updated=await listMessages(held, "inbox");
      await writing;
      assert.deepEqual(updated,await all("inbox"));
      assert.deepEqual(original.map(m=>m.body),["old","unchanged","removed"]);
      check(!reads.length && updated[3]===original[1],"only changed keys read back");
      await held.write([{s:"kv",k:"unrelated",v:false}]);
      check(updated===await listMessages(held, "inbox"),"preferences keep the saved rows");
      await assert.rejects(()=>held.write([put(2,convB,"refused")],[{s:"kv",k:"unrelated",v:true}]),conflict);
      const refused=await listMessages(held, "inbox");
      assert.deepEqual(refused,await all("inbox"));
      // A later write can commit while an older read is returning its result.
      // The reader must not clear that write's invalidation.
      const readMany=held.getMany;
      held.getMany=async (...args)=>{
        const result=await readMany(...args);
        await held.write([put(2,convA,"newer")]);
        return result;
      };
      await held.write([put(2,convA,"before")]);
      const prior=await listMessages(held, "inbox");
      held.getMany=readMany;
      const current=await listMessages(held, "inbox");
      check(refused[1].body==="edit" && prior[1].body==="before" && current[1].body==="newer",
        "a late list read preserves the next write");
      // Legacy keys can differ from their value's id. A fresh read preserves
      // these rows even when a new record has that same id.
      await held.write([{s:"outbox",k:"legacy",v:outbox[0]}]);
      await listMessages(held, "outbox");
      await held.write([{s:"outbox",k:outbox[0].id,v:outbox[0]}]);
      assert.deepEqual(await listMessages(held, "outbox"),await all("outbox"));
      assert.deepEqual(reads,["outbox","outbox"]);
      await held.write(Array.from({length:257},(_,i)=>({s:"inbox",k:id(1000+i)})));
      assert.deepEqual(await listMessages(held, "inbox"),await all("inbox"));
      assert.deepEqual(reads,["outbox","outbox","inbox"]);
    } finally { held.close(); }
  });
  await new Promise((resolve,reject) => {
    const q=indexedDB.deleteDatabase(lockedName);
    q.onsuccess=resolve;
    q.onerror=()=>reject(q.error);
  });
}
console.log('conv index PASS: '+checks+' checks ('+(realIDB?'IndexedDB upgrade':'memory')+')');
st.close();if(realIDB){await new Promise(r=>{const q=indexedDB.deleteDatabase(name);q.onsuccess=q.onerror=r;});window.convIndexResult={ok:true,checks,storage:'IndexedDB'};}
