import assert from 'node:assert/strict';
import {Engine,memoryStore} from '../static/engine.mjs';
import * as wire from '../static/wire.mjs';
import {backgroundCopy} from '../static/historywindow.mjs';
let checks=0;const check=(x,m)=>{assert.ok(x,m);checks++;};
const pubs=new Map(),chains=new Map(),profiles=new Map(),posts=[];
const json=(v,status=200)=>new Response(v==null?null:JSON.stringify(v),{status});
const fetch=async(url,o={})=>{
 const u=new URL(url),p=u.pathname;
 if(p==='/v1/version')return json({features:['env2','person2','caps','notify1']});
 if(p.endsWith('/profile'))return json(profiles.get(p.slice(11,-8)));
 if(p.startsWith('/v1/persons/')&&p.endsWith('/chain'))return json({records:chains.get(p.slice(12,-6)).filter(r=>r.seq>Number(u.searchParams.get('after'))),more:false});
 if(/^\/v1\/agents\/[^/]+\/[^/]+$/.test(p))return json({public:JSON.parse(wire.marshalPublic(pubs.get(p.slice(11))))});
 if(p==='/v1/messages'){const e=wire.parseEnvelope(o.body);await wire.verifyEnvelope(e,pubs.get(e.from).sign_key);posts.push(o.body);return json({state:'custody'});}
 if(p.endsWith('/wait'))return json({state:'custody'});
 if(p.endsWith('/ack'))return json(null,204);
 throw Error('Unexpected synthetic route '+p);
};
async function caps(e,names=[wire.CapEnv2,wire.CapPerson,wire.CapRootSync,wire.CapReadSync,wire.CapRoom]){
 const session=wire.newID();profiles.set(e.address,{person:JSON.parse(wire.rosterJSON(e.roster)),sessions:[session],caps:[JSON.parse(wire.capsJSON(await wire.newCaps(e.keys,e.address,session,names)))],live:true});
}
async function device(address){
 const e=new Engine({store:memoryStore(),base:'https://synthetic.invalid',fetch});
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
 await wire.verifyNext(next,owner.roster);
 const steps=[...await Promise.all(chains.get(owner.me.person).map(r=>wire.parseRoster(r))),next];
 owner.roster=next;owner.me=await owner.personRecord(steps,'self',owner.me);e.roster=next;e.me=await e.personRecord(steps,'self',null);
 chains.set(owner.me.person,steps.map(r=>JSON.parse(wire.rosterJSON(r))));
 await owner.store.write([{s:'kv',k:'person',v:owner.me}]);await owner.pinDevices(owner.me);
 await e.store.write([{s:'kv',k:'person',v:e.me},{s:'kv',k:'identity',v:{keys:e.keys,address,fingerprint:e.fp}}]);await e.pinDevices(e.me);await caps(e);await caps(owner);return e;
}
async function receive(raw,e){const env=wire.parseEnvelope(raw);await e.admit(raw,env);return env.id;}
async function rootCopies(e,conv){return(await e.store.all('outbox')).filter(r=>r.sub===wire.SubRootSync&&(!conv||r.conv===conv));}

const a=await person('alice/desk'),b=await person('bob/desk'),p=await sibling(a,'alice/phone');
for(const e of [a,p])await e.store.write([{s:'persons',k:b.me.person,v:{...b.me,state:'pinned'}},{s:'pins',k:b.address,v:{address:b.address,json:wire.marshalPublic(b.pub),fingerprint:b.fp,pending:null}}]);
const conv='c'.repeat(64),old={id:wire.newID(),lid:wire.newID(),conv,from:b.address,fp:b.fp,kind:'message',body:'old',read:false,at:1},fresh={...old,id:wire.newID(),lid:wire.newID(),body:'new',at:2};
for(const e of [a,p])await e.store.write([{s:'inbox',k:old.id,v:old},{s:'inbox',k:fresh.id,v:fresh}]);
await a.markRead([old.id]);await a.syncReadMarks();
let row=(await a.store.all('outbox')).find(r=>r.sub===wire.SubReadSync);check(row&&!wire.parseEnvelope(row.envelope).attn,'quiet encrypted exact read marker');
await a.post(row);await receive(row.envelope,p);await p.readSyncRun;
check((await p.store.get('inbox',old.id)).read,'same human read converged');check(!(await p.store.get('inbox',fresh.id)).read,'newer unseen retained');
const future={conv,fingerprint:b.fp,lid:wire.newID()},record={v:1,person:a.me.person,roster:a.me.hash,refs:[future]},body=JSON.stringify(record);
const envelope=await wire.seal({v:2,id:wire.newID(),from:p.address,to:a.address,ts:1,kind:'message',sub:wire.SubReadSync,replica:true,body},p.keys,a.pub);
await receive(envelope,a);await a.readSyncRun;
const pending={...old,id:wire.newID(),lid:future.lid,read:false},ops=[{s:'inbox',k:pending.id,v:pending}],checks2=[];await a.applyReadArrivals(ops,checks2);await a.store.write(ops,checks2);check((await a.store.get('inbox',pending.id)).read,'marker before future original applies exact tuple');
const changed={...pending,id:wire.newID(),fp:p.fp,read:false},wrong=[{s:'inbox',k:changed.id,v:changed}],wrongChecks=[];await a.applyReadArrivals(wrong,wrongChecks);check(!wrong[0].v.read,'changed author key is another reference');
await assert.rejects(()=>a.readSyncAuthority(record,b.address,b.fp,a.address,a.fp),/current own-human/);checks++;
await p.store.write([{s:'kv',k:'person',v:{...p.me,human_keys:[p.fp]}}]);await assert.rejects(()=>p.readSyncAuthority(record,a.address,a.fp,p.address,p.fp),/current own-human/);checks++;await p.store.write([{s:'kv',k:'person',v:p.me}]);
await a.store.write([{s:'outbox',k:row.id,v:{...row,state:'queued'}}]);const offlinePosts=posts.length;const offlineFetch=a.fetch;a.fetch=async()=>{throw new TypeError('Failed to fetch');};await a.post({...row,state:'queued'});check((await a.store.get('outbox',row.id)).state==='queued'&&posts.length===offlinePosts,'offline carrier durable and retryable');a.fetch=offlineFetch;
await caps(p,[wire.CapEnv2,wire.CapPerson,wire.CapRoom]);const sent=posts.length;
await a.store.write([{s:'outbox',k:row.id,v:{...row,state:'queued'}}]);await a.post({...row,state:'queued'});check((await a.store.get('outbox',row.id)).state==='waiting'&&posts.length===sent,'legacy rm1 reader waits');
const restarted=new Engine({store:a.store,base:a.base,fetch});Object.assign(restarted,{keys:structuredClone(a.keys),address:a.address,pub:a.pub,fp:a.fp,me:a.me,connected:false});
await restarted.syncReadMarks();check((await a.store.all('outbox')).filter(r=>r.sub===wire.SubReadSync&&JSON.stringify(r.read_refs)===JSON.stringify(row.read_refs)).length===1,'restart reconciliation idempotent');
await caps(p);row=await a.store.get('outbox',row.id);const original=row.envelope;await restarted.post(row);check((await a.store.get('outbox',row.id)).envelope===original&&posts.length===sent+1,'restoration retries unchanged ciphertext');
const batchOps=[];for(let i=0;i<65;i++){const ref={conv,fingerprint:b.fp,lid:wire.newID()};batchOps.push({s:'kv',k:restarted.readMarkKey(a.me.person,ref),v:{owner:a.me.person,ref}});}await a.store.write(batchOps);const beforeBatch=(await a.store.all('outbox')).filter(o=>o.sub===wire.SubReadSync).length;await restarted.syncReadMarks();const batches=(await a.store.all('outbox')).filter(o=>o.sub===wire.SubReadSync);check(batches.length===beforeBatch+2&&batches.every(o=>wire.parseReadSync(o.body).refs.length<=64),'65 refs encrypt as two bounded carriers');
const heldBatch=batches.find(o=>wire.parseReadSync(o.body).refs.length===64);await a.store.write([{s:'outbox',k:heldBatch.id,v:{...heldBatch,state:'quarantined'}}]);
for(let wake=0;wake<3;wake++)await restarted.syncReadMarks();
check((await a.store.all('outbox')).filter(o=>o.sub===wire.SubReadSync).length===batches.length,'quarantined full read batch survives repeated recovery wakes without replacement');
check((await a.store.get('outbox',heldBatch.id)).envelope===heldBatch.envelope,'quarantined read carrier retains exact ciphertext');
const nextRef={conv,fingerprint:b.fp,lid:wire.newID()};await a.store.write([{s:'kv',k:restarted.readMarkKey(a.me.person,nextRef),v:{owner:a.me.person,ref:nextRef}}]);await restarted.syncReadMarks();
const afterHeld=(await a.store.all('outbox')).filter(o=>o.sub===wire.SubReadSync);check(afterHeld.length===batches.length+1&&afterHeld.filter(o=>!batches.some(old=>old.id===o.id)).every(o=>wire.parseReadSync(o.body).refs.length===1),'new read fact remains independently sendable beside held batch');
await a.store.write([{s:'pins',k:p.address,v:{...(await a.store.get('pins',p.address)),pending:{fingerprint:b.fp}}}]);await assert.rejects(()=>a.readSyncGate(row),/key changed/);checks++;
await assert.rejects(()=>wire.seal({v:2,id:wire.newID(),from:a.address,to:p.address,ts:1,kind:'message',conv,sub:wire.SubReadSync,replica:true,body},a.keys,p.pub),/quiet rootless/);checks++;
await p.store.write([{s:'kv',k:'person',v:{...p.me,state:'conflict'}}]);await assert.rejects(()=>p.readSyncAuthority(record,a.address,a.fp,p.address,p.fp),/current own-human/);checks++;
check(!wire.capsReads({caps:[wire.CapRoom]},wire.CapReadSync),'rm1 does not imply rd1');

// Reading a sent own-device question must acknowledge its exact incoming copy.
// Restore the pins/owner deliberately changed by the admission checks above.
await a.store.write([{s:'pins',k:p.address,v:{...(await a.store.get('pins',p.address)),pending:null}}]);
await p.store.write([{s:'kv',k:'person',v:p.me}]);
{
const qid=wire.newID(),aid=wire.newID(),sid=wire.newID();
const qenv=await wire.seal({v:1,id:qid,from:a.address,to:p.address,ts:1,kind:'question',body:"what's your cpu?"},a.keys,p.pub);
const sentQuestion={id:qid,to:p.address,kind:'question',body:"what's your cpu?",envelope:qenv,at:10,state:'delivered'};
const receivedQuestion={...sentQuestion,from:a.address,fp:a.fp,read:false,state:'answered',attempts:1};
const receivedAnswer={id:aid,from:p.address,fp:p.fp,kind:'answer',reply_to:qid,body:'Intel Core i7-1165G7',at:11,read:false};
await a.store.write([{s:'outbox',k:qid,v:sentQuestion},{s:'inbox',k:aid,v:receivedAnswer}]);
await p.store.write([{s:'inbox',k:qid,v:receivedQuestion},{s:'inbox',k:sid,v:{...receivedQuestion,id:sid,body:'unseen sibling',state:'awaiting',attempts:0}}]);
await a.markRead([qid,aid]);await a.syncReadMarks();
for(const r of (await a.store.all('outbox')).filter(r=>r.sub===wire.SubReadSync))await receive(r.envelope,p);
check((await p.store.get('inbox',qid)).read,'visible own sent question read converges to original recipient');
check(!(await p.store.get('inbox',sid)).read,'unseen sibling remains unread');
check((await p.store.get('inbox',qid)).state==='answered'&&(await p.store.get('inbox',qid)).attempts===1,'reading preserves execution');



const own=await a.store.get('kv','person');
assert.equal(await a.sentReadRef({...sentQuestion,envelope:''},own),null,'missing signed provenance excluded');
assert.equal(await a.sentReadRef({...sentQuestion,device_history:{author_fp:p.fp}},own),null,'device-history replica excluded');
assert.equal(await a.sentReadRef({...sentQuestion,fp:p.fp},own),null,'mismatched stored author excluded');
assert.equal(await a.sentReadRef(sentQuestion,{...own,human_keys:[p.fp]}),null,'agent host cannot create outgoing marks');
assert.equal(await a.sentReadRef(sentQuestion,{...own,state:'conflict'}),null,'frozen owner cannot create outgoing marks');
const alien=await wire.seal({v:1,id:qid,from:b.address,to:p.address,ts:1,kind:'question',body:'foreign'},b.keys,p.pub);
assert.equal(await a.sentReadRef({...sentQuestion,envelope:alien},own),null,'foreign signed outbox cannot acquire local author');
const num=(await a.store.all('kv')).filter(v=>v?.owner===own.person&&v.ref?.lid===qid).length;
await a.markRead([qid,qid]);await a.readSyncRun;
assert.equal((await a.store.all('kv')).filter(v=>v?.owner===own.person&&v.ref?.lid===qid).length,num,'outgoing exact mark idempotent');
const selfID=wire.newID(),selfenv=await wire.seal({v:1,id:selfID,from:a.address,to:a.address,ts:1,kind:'answer',body:'self reply'},a.keys,a.pub);
await a.store.write([{s:'inbox',k:selfID,v:{id:selfID,from:a.address,fp:a.fp,kind:'answer',body:'self reply',read:false}},{s:'outbox',k:selfID,v:{id:selfID,to:a.address,kind:'answer',envelope:selfenv}}]);
await a.markRead([selfID,selfID]);await a.readSyncRun;
assert((await a.store.get('inbox',selfID)).read,'same-ID self answer inbox marked');
assert.equal((await a.store.all('kv')).filter(v=>v?.owner===own.person&&v.ref?.lid===selfID).length,1,'same-ID self answer mark unique');
checks+=9;
}

// Marks just made here overtake a full background window and history work
// under way; marks from another own device, and what does not fit, do not.
{
const carriers=async()=>(await a.store.outboxSub(wire.SubReadSync));
const known=new Set((await carriers()).map(r=>r.id)),added=async()=>(await carriers()).filter(r=>!known.has(r.id));
const message=async()=>{const m={...old,id:wire.newID(),lid:wire.newID(),read:false};await a.store.write([{s:'inbox',k:m.id,v:m}]);return m;};
const stuck=Array.from({length:50},()=>wire.newID());
await a.store.write(stuck.map(id=>({s:'outbox',k:id,v:{id,to:p.address,recipient_fp:p.fp,sub:wire.SubTopicSync,state:'custody',at:1,body:'{}'}})));
let release;const blocked=a.withHistoryProduction(()=>new Promise(r=>{release=r;}));
const m=await message();await a.markRead([m.id]);await a.freshReadRun;
let rows=await added();
check(rows.length===1&&rows[0].fresh_live&&!backgroundCopy(rows[0])&&wire.parseReadSync(rows[0].body).refs[0].lid===m.lid,'a fresh mark passes a full window and running history work');
await receive(rows[0].envelope,p);
const late={...old,id:wire.newID(),lid:m.lid,read:false},lateOps=[{s:'inbox',k:late.id,v:late}];await p.applyReadArrivals(lateOps,[]);
check(lateOps[0].v.read,'the message arriving after its mark is already read');
const ref=a.attentionRef(m),fact=a.attentionKey(a.me.person,ref);
await a.store.write([{s:'kv',k:fact,v:{key:fact,owner:a.me.person,ref,state:'unread',rev:1,writer:a.fp}}]);a.sendFreshReads([fact]);await a.freshReadRun; // as markUnread
rows=(await added()).filter(r=>r.required_cap===wire.CapReadSyncV2);
check(rows.length===1&&rows[0].fresh_live&&wire.parseReadSync(rows[0].body).marks[0].state==='unread','a mark made unread again is as fast');
// One attention carrier waits at a time; another device's own state never goes back to it.
await a.store.write([{s:'outbox',k:rows[0].id,v:{...rows[0],state:'waiting'}},{s:'kv',k:fact,v:{key:fact,owner:a.me.person,ref,state:'read',rev:2,writer:a.fp}}]);a.sendFreshReads([fact]);await a.freshReadRun;
check((await added()).length===2,'a later generation waits behind the pending attention carrier');
await a.store.write([{s:'outbox',k:rows[0].id,v:rows[0]},{s:'kv',k:fact,v:{key:fact,owner:a.me.person,ref,state:'unread',rev:1,writer:a.fp}}]);
const theirs={...ref,lid:wire.newID()},theirKey=a.attentionKey(a.me.person,theirs);
await a.store.write([{s:'kv',k:theirKey,v:{key:theirKey,owner:a.me.person,ref:theirs,state:'unread',rev:2,writer:p.fp}}]);a.sendFreshReads([theirKey]);await a.freshReadRun;
check((await added()).length===2,'attention written by another device is not sent back live');
await a.store.write([{s:'kv',k:theirKey,v:undefined}]);
release();await blocked;await a.readSyncRun;
check((await added()).length===2,'neither mark is sent a second time in the background');
await a.dispatch('receipt',JSON.stringify({id:rows[0].id,state:'delivered',seq:1e6}));await a.readSyncRun;

await a.store.write(stuck.map(id=>({s:'outbox',k:id,v:undefined})));
const heard={conv,fingerprint:b.fp,lid:wire.newID()};
await a.store.write([{s:'kv',k:a.readMarkKey(a.me.person,heard),v:{owner:a.me.person,ref:heard}}]);await a.syncReadMarks();
rows=(await added()).slice(2);
check(rows.length===1&&!rows[0].fresh_live&&backgroundCopy(rows[0]),'a mark not made here stays in the background');
for(const r of rows)known.add(r.id);

// A background turn that reads the marks just as one is made leaves it to the
// live lane.
{
const before=new Set((await carriers()).map(r=>r.id)),ref={conv,fingerprint:b.fp,lid:wire.newID()},key=a.readMarkKey(a.me.person,ref),prefix=a.store.prefix;
a.store.prefix=async(...args)=>{
  if(args[1].startsWith('read-mark/')){a.store.prefix=prefix;await a.store.write([{s:'kv',k:key,v:{owner:a.me.person,ref}}]);a.sendFreshReads([key]);}
  return prefix(...args);
};
await a.syncReadMarks();await a.freshReadRun;await a.syncReadMarks();
rows=(await carriers()).filter(r=>!before.has(r.id));
check(rows.length===1&&rows[0].fresh_live,'a mark made during a background turn is sent once');
for(const r of rows)known.add(r.id);
}

const live=Array.from({length:200},()=>wire.newID());
await a.store.write(live.map(id=>({s:'outbox',k:id,v:{id,to:p.address,recipient_fp:p.fp,sub:wire.SubReadSync,fresh_live:true,state:'custody',at:1,body:'{}'}})));
for(const id of live)known.add(id);
const before=new Set((await added()).map(r=>r.id)),over=await message();await a.markRead([over.id]);await a.freshReadRun;await a.readSyncRun;
rows=(await added()).filter(r=>!before.has(r.id));
check(rows.length===1&&!rows[0].fresh_live&&wire.parseReadSync(rows[0].body).refs[0].lid===over.lid,'a full live window leaves the mark to the background lane');
}
console.log('read sync browser checks',checks);
