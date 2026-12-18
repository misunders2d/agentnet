// Real encrypted archive bytes and signed own roster; availability fixture only.
import assert from 'node:assert/strict';
import {Engine,memoryStore} from '../static/engine.mjs';
import * as wire from '../static/wire.mjs';
const e=new Engine({store:memoryStore(),base:'https://fixture.invalid',fetch:async()=>new Response(JSON.stringify({state:'custody'}))});
e.keys=await wire.newKeys();e.address='owner/desk';e.pub=await wire.publicEntry(e.keys,e.address);e.fp=await wire.fingerprint(e.pub);
const phoneKeys=await wire.newKeys(),phone=await wire.publicEntry(phoneKeys,'owner/phone'),phoneFP=await wire.fingerprint(phone);
const first=await wire.newRoster(e.keys,e.address,'Fixture owner'),next=await wire.nextRoster(e.keys,e.address,first,[e.pub,phone],await wire.joinConsent(phoneKeys,phone.address,first.person,1,await wire.rosterHash(first)),first.label,[e.fp,phoneFP]);
e.me=await e.personRecord([first,next],'self',null);
await e.store.write([{s:'kv',k:'person',v:e.me},{s:'kv',k:'identity',v:{keys:e.keys,address:e.address,fingerprint:e.fp}},...e.me.devices.map(d=>({s:'pins',k:d.address,v:{address:d.address,json:d.json,fingerprint:d.fingerprint,pending:null}}))]);
e.connected=true;e.queueOutbox=()=>{};e.changed=()=>{};e.runHistory=async()=>{};e.uploadBlob=async()=>{};e.supports=async()=>[true,'',false];
let available=true;
e.ctlSupport=async(_address,_pin,cap)=>[cap!==wire.CapTopicContext||available,'peer_update: tpc1 required'];
const root=await wire.newRoot(e.keys,{person:e.me.person,roster:e.me.hash,address:e.address,fingerprint:e.fp},{person:wire.newID(),roster:'c'.repeat(64)}),conv=await wire.rootID(root),pid=wire.newID(),ref={lid:wire.newID(),fingerprint:e.fp};
const event=await wire.signEvent(e.keys,{conv,pid,type:'invite',ts:1,author:{person:e.me.person,roster:e.me.hash,address:e.address,fingerprint:e.fp},host:{person:e.me.person,address:e.address,fingerprint:e.fp},audience:'conversation',topic:wire.newID(),grant:[ref],snapshots:[{...ref,hash:'b'.repeat(64)}]});
const item={v:1,id:wire.newID(),lid:wire.newID(),from:e.address,from_key:e.fp,ts:1,at:1000,kind:'message',pid,sub:'event',body:wire.eventJSON(event),attachments:[]},id=wire.newID(),body=wire.historyJSON(item);
const envelope=await wire.seal({v:2,id,lid:wire.newID(),from:e.address,to:phone.address,ts:1,kind:'message',conv,root:wire.rootJSON(root),sub:'history',body,replica:true},e.keys,phone);
const child={id,to:phone.address,recipient_fp:phoneFP,conv,sub:'history',body,envelope,at:1000,state:'archive_staged',archive_chunk:''};
await e.store.write([{s:'outbox',k:id,v:child}]);
await e.archives().wake();
let jobs=await e.store.prefix('kv','history-archive/out/'),job=jobs[0];
assert.equal(job.required_cap,wire.CapTopicContext);
const firstDescriptor=await e.store.get('outbox',job.id);
await e.store.write([{s:'outbox',k:id,v:{...await e.store.get('outbox',id),body:''}},{s:'outbox',k:job.id,v:{...firstDescriptor,state:'expired'}}]);
await e.archives().receipt({...firstDescriptor,state:'expired'});await e.archives().wake();
jobs=await e.store.prefix('kv','history-archive/out/');job=jobs.find(j=>j.id!==firstDescriptor.id);
assert.equal(job.required_cap,wire.CapTopicContext);
const descriptor=await e.store.get('outbox',job.id),sealed=descriptor.envelope;
assert.equal((await e.store.get('outbox',id)).envelope,envelope);
available=false;await e.post({...descriptor});
assert.equal((await e.store.get('outbox',job.id)).state,'waiting');
assert.equal((await e.store.get('outbox',job.id)).envelope,sealed);
available=true;await e.post({...descriptor,state:'queued'});
assert.equal((await e.store.get('outbox',job.id)).envelope,sealed);
assert.equal((await e.store.get('outbox',job.id)).state,'custody');
console.log('Browser snapshot archive: body erasure, repack, independent waiting and same sealed ciphertext release passed');
// The receiver accepts that part, so the window holds no part in flight
// and a one-entry tail packs at once.
await e.archives().receipt({...await e.store.get('outbox',job.id),state:'delivered'});
// A shared-title child keeps its independent reader gate after plaintext loss,
// restart, expiry and repack; org/mention and base requirements remain present.
let titleAvailable=true;
e.ctlSupport=async(_address,_pin,cap)=>[cap!==wire.CapSharedTopicTitle||titleAvailable,'peer_update: ttl1 required'];
const rename={v:1,id:wire.newID(),lid:wire.newID(),from:e.address,from_key:e.fp,ts:1,at:2000,kind:'message',body:'',topic:wire.newID(),topic_event:{action:'rename',title:'Shared archive title',rev:1},attachments:[]};
const renameID=wire.newID(),renameBody=wire.historyJSON(rename),renameEnvelope=await wire.seal({v:2,id:renameID,lid:wire.newID(),from:e.address,to:phone.address,ts:1,kind:'message',conv,root:wire.rootJSON(root),sub:'history',body:renameBody,replica:true},e.keys,phone);
const renameChild={id:renameID,to:phone.address,recipient_fp:phoneFP,conv,sub:'history',body:renameBody,envelope:renameEnvelope,at:2000,state:'archive_staged',archive_chunk:'',mention_cap:true,organization_cap:true};
Object.assign(renameChild,wire.retainedAgentActionRequirements(renameChild));assert.equal(renameChild.shared_title_cap,true);
await e.store.write([{s:'outbox',k:renameID,v:renameChild}]);await e.archives().wake();
const titleJob=(await e.store.prefix('kv','history-archive/out/')).find(j=>j.children.includes(renameID));assert.equal(titleJob.shared_title_cap,true);
const titleDescriptor=await e.store.get('outbox',titleJob.id);assert.equal(titleDescriptor.shared_title_cap,true);
await e.store.write([{s:'outbox',k:renameID,v:{...await e.store.get('outbox',renameID),body:'',shared_title_cap:false}},{s:'outbox',k:titleJob.id,v:{...titleDescriptor,state:'expired'}}]);
const restarted=new Engine({store:e.store,base:e.base,fetch:e.fetch});for(const k of ['keys','address','pub','fp','me','connected','queueOutbox','changed','runHistory','uploadBlob','supports','ctlSupport'])restarted[k]=e[k];
await restarted.archives().wake();
const repacked=(await e.store.prefix('kv','history-archive/out/')).find(j=>j.id!==titleJob.id&&j.children.includes(renameID));assert.ok(repacked);assert.equal(repacked.shared_title_cap,true);assert.equal(repacked.mention_cap,true);assert.equal(repacked.organization_cap,true);
const retained=await e.store.get('outbox',repacked.id);assert.equal(retained.shared_title_cap,true);assert.equal((await e.store.get('outbox',renameID)).shared_title_cap,true);assert.equal((await e.store.get('outbox',renameID)).envelope,renameEnvelope);
titleAvailable=false;await restarted.post({...retained});assert.equal((await e.store.get('outbox',retained.id)).state,'waiting');
titleAvailable=true;await restarted.post({...retained,state:'queued'});assert.equal((await e.store.get('outbox',retained.id)).state,'custody');assert.equal((await e.store.get('outbox',retained.id)).envelope,retained.envelope);
console.log('Browser shared-title archive: durable independent gate, body loss, restart, repack and exact ciphertext release passed');

// Device-history wrapping a file-editing revision: prepare() persists
// revision_files_cap on live and staged copies before erasure, pack() detects
// SubDeviceHistory even on unflagged staged rows and persists on child + manifest,
// expiry + restart + repack preserves revision_files_cap alongside other required
// flags, and normal text-only edits stay ungated (revision_files_cap: false).
await restarted.archives().receipt({...await e.store.get('outbox',retained.id),state:'delivered'});
let ctl4Available=true;
restarted.ctlSupport=async(_address,_pin,cap)=>[cap!==wire.CapControlV2||ctl4Available,'peer_update: ctl4 required'];
const fileRevBody=JSON.stringify({rev:1,text:'with file',files:[{name:'a.txt',size:5,sha256:'a'.repeat(64)}]});
const textRevBody=JSON.stringify({rev:1,text:'plain edit only'});
const mkDevHist=async(revBody,id=wire.newID())=>{
  const item=JSON.parse(wire.historyJSON({v:1,id:wire.newID(),lid:wire.newID(),from:e.address,from_key:e.fp,ts:1,at:3000,kind:'message',sub:wire.SubRevision,body:revBody,ref:{id:wire.newID(),fingerprint:e.fp},attachments:[]}));
  const body=JSON.stringify({v:1,person:e.me.person,roster:e.me.hash,recipient:phone.address,recipient_key:phoneFP,item});
  const env=await wire.seal({v:2,id,from:e.address,to:phone.address,ts:1,kind:'message',sub:wire.SubDeviceHistory,replica:true,body},e.keys,phone);
  return {id,to:phone.address,recipient_fp:phoneFP,sub:wire.SubDeviceHistory,body,envelope:env,at:3000,state:'queued',required_cap:wire.CapOwnSyncV3};
};
// Live (fresh_live) SubDeviceHistory copies prepared through archives().prepare()
// persist revision_files_cap for file edits and leave text edits false.
const liveFile=await mkDevHist(fileRevBody);liveFile.fresh_live=true;
const liveText=await mkDevHist(textRevBody);liveText.fresh_live=true;
const liveOps=await restarted.archives().prepare([liveFile,liveText],[],[],e.me.devices.find(d=>d.address===phone.address));
assert.equal(liveOps.find(o=>o.k===liveFile.id).v.revision_files_cap,true);
assert.ok(!liveOps.find(o=>o.k===liveText.id).v.revision_files_cap);
// Pre-fix unflagged archive_staged SubDeviceHistory file-edit row + sibling with
// shared_title_cap & mention_cap: pack() persists revision_files_cap on BOTH
// child and manifest, and expiry + body erasure + restart + repack keeps all flags.
const stagedDevFile=await mkDevHist(fileRevBody);
stagedDevFile.state='archive_staged';stagedDevFile.archive_chunk='';
const siblingTextDev=await mkDevHist(textRevBody);
siblingTextDev.state='archive_staged';siblingTextDev.archive_chunk='';
const siblingID=wire.newID(),siblingBody=wire.historyJSON({v:1,id:wire.newID(),lid:wire.newID(),from:e.address,from_key:e.fp,ts:1,at:3100,kind:'message',body:'',topic:wire.newID(),topic_event:{action:'rename',title:'Sibling title',rev:2},attachments:[]});
const siblingEnv=await wire.seal({v:2,id:siblingID,lid:wire.newID(),from:e.address,to:phone.address,ts:1,kind:'message',conv,root:wire.rootJSON(root),sub:'history',body:siblingBody,replica:true},e.keys,phone);
const siblingRow={id:siblingID,to:phone.address,recipient_fp:phoneFP,conv,sub:'history',body:siblingBody,envelope:siblingEnv,at:3100,state:'archive_staged',archive_chunk:'',mention_cap:true,shared_title_cap:true};
await e.store.write([{s:'outbox',k:stagedDevFile.id,v:stagedDevFile},{s:'outbox',k:siblingTextDev.id,v:siblingTextDev},{s:'outbox',k:siblingID,v:siblingRow}]);
restarted.eagerHistory=true; // these flags mix in one eager part; chat text would otherwise ride in its own page (MEL-646)
await restarted.archives().wake();
const devJob=(await e.store.prefix('kv','history-archive/out/')).find(j=>j.children.includes(stagedDevFile.id));
assert.ok(devJob,'device-history file revision was packed');
assert.equal(devJob.revision_files_cap,true);
assert.equal(devJob.shared_title_cap,true);
assert.equal(devJob.mention_cap,true);
assert.equal((await e.store.get('outbox',stagedDevFile.id)).revision_files_cap,true,'pack persisted revision_files_cap on child before erasure');
assert.ok(!(await e.store.get('outbox',siblingTextDev.id)).revision_files_cap,'pack did not taint text-only sibling');
const devDesc=await e.store.get('outbox',devJob.id);
assert.equal(devDesc.revision_files_cap,true);
// Erase file-edit child body (keep text-only sibling body intact), expire
// descriptor, simulate restart, and repack.
await e.store.write([
  {s:'outbox',k:stagedDevFile.id,v:{...await e.store.get('outbox',stagedDevFile.id),body:'',revision_files_cap:false}},
  {s:'outbox',k:siblingID,v:{...await e.store.get('outbox',siblingID),body:''}},
  {s:'outbox',k:devJob.id,v:{...devDesc,state:'expired'}}
]);
const restarted2=new Engine({store:e.store,base:e.base,fetch:e.fetch});
for(const k of ['keys','address','pub','fp','me','connected','queueOutbox','changed','runHistory','uploadBlob','supports','ctlSupport'])restarted2[k]=restarted[k];
await restarted2.archives().wake();
const devRepacked=(await e.store.prefix('kv','history-archive/out/')).find(j=>j.id!==devJob.id&&j.children.includes(stagedDevFile.id));
assert.ok(devRepacked,'expired device-history archive was repacked');
assert.equal(devRepacked.revision_files_cap,true);
assert.equal(devRepacked.shared_title_cap,true);
assert.equal(devRepacked.mention_cap,true);
assert.equal((await e.store.get('outbox',stagedDevFile.id)).revision_files_cap,true);
assert.equal((await e.store.get('outbox',siblingTextDev.id)).revision_files_cap,false,'repack did not taint text-only sibling with intact body');
assert.equal((await e.store.get('outbox',stagedDevFile.id)).required_cap,wire.CapOwnSyncV3);
const devRetained=await e.store.get('outbox',devRepacked.id);
assert.equal(devRetained.revision_files_cap,true);
ctl4Available=false;await restarted2.post({...devRetained});
assert.equal((await e.store.get('outbox',devRetained.id)).state,'waiting');
ctl4Available=true;await restarted2.post({...devRetained,state:'queued'});
assert.equal((await e.store.get('outbox',devRetained.id)).state,'custody');
assert.equal((await e.store.get('outbox',devRetained.id)).envelope,devRetained.envelope);
// Text-only SubDeviceHistory packed alone must NOT require ctl4.
await restarted2.archives().receipt({...await e.store.get('outbox',devRetained.id),state:'delivered'});
const stagedDevText=await mkDevHist(textRevBody);
stagedDevText.state='archive_staged';stagedDevText.archive_chunk='';
await e.store.write([{s:'outbox',k:stagedDevText.id,v:stagedDevText}]);
await restarted2.archives().wake();
const textJob=(await e.store.prefix('kv','history-archive/out/')).find(j=>j.children.includes(stagedDevText.id));
assert.ok(textJob);
assert.equal(textJob.revision_files_cap,false);
const textDesc=await e.store.get('outbox',textJob.id);
assert.equal(textDesc.revision_files_cap,false);
ctl4Available=false;await restarted2.post({...textDesc});
assert.equal((await e.store.get('outbox',textDesc.id)).state,'custody');
console.log('Browser device-history revision_files_cap: prepare, pack, body erasure, restart, repack, other flags and text-only pass verified');
