// MEL-937: a newly linked browser device must admit group-context and finish
// history-archive import when packet.memberships contains historical events
// signed by now-removed/revoked devices, verifying each against its exact
// authenticated person_chain step e.author.roster without calling live sendKey
// or granting removed devices any current authority or future access.
import assert from 'node:assert/strict';
import {Engine,memoryStore} from '../static/engine.mjs';
import * as wire from '../static/wire.mjs';
import {compressPart} from '../static/historyarchive.mjs';

const utf8=new TextEncoder();
const realm='7'.repeat(32);
const blobs=new Map(),pubs=new Map(),revoked=new Set(),chains=new Map(),profiles=new Map(),agentQueries=[];
const json=(v,status=200)=>new Response(v==null?null:JSON.stringify(v),{status});
let chainOverride=null;

const makeFetch=(extra=null)=>async(url,o={})=>{
 const u=new URL(url),p=u.pathname;
 if(extra){const r=await extra(u,p,o);if(r)return r;}
 if(p==='/v1/version')return json({features:['env2','env3','person2','caps','notify1'],realm_id:realm});
 if(p==='/v1/blobs'){const b=JSON.parse(o.body);blobs.set(b.id,{...b,received:0,state:'uploading',bytes:new Uint8Array(b.size)});const {bytes,...s}=blobs.get(b.id);return json(s);}
 if(p.startsWith('/v1/blobs/')){
  const id=p.split('/')[3],b=blobs.get(id);
  if(!b)return json({error:'not found'},404);
  if(p.endsWith('/data'))return new Response(b.bytes);
  if(o.method==='PUT'){const bytes=new Uint8Array(o.body);b.bytes.set(bytes,Number(u.searchParams.get('offset')));b.received+=bytes.length;}
  if(p.endsWith('/complete'))b.state='stored';
  const {bytes,...s}=b;return json(s);
 }
 if(p.endsWith('/profile')){const prof=profiles.get(p.slice(11,-8));return prof?json(prof):json({error:'not found'},404);}
 if(p.startsWith('/v1/persons/')&&p.endsWith('/chain')){
  const person=p.slice(12,-6),after=Number(u.searchParams.get('after'));
  const records=chainOverride&&chainOverride.person===person?chainOverride.records:chains.get(person);
  if(!records)return json({error:'not found'},404);
  return json({records:records.filter(r=>r.seq>after),more:false});
 }
 if(/^\/v1\/agents\/[^/]+\/[^/]+$/.test(p)){
  const addr=p.slice(11);
  agentQueries.push(addr);
  const pub=pubs.get(addr);
  if(!pub)return json({error:'not found'},404);
  return json({public:JSON.parse(wire.marshalPublic(pub)),...(revoked.has(addr)?{revoked:true}:{})});
 }
 if(p==='/v1/messages')return json({state:'custody'});
 if(p.endsWith('/wait'))return json({state:'custody'});
 if(p.endsWith('/ack'))return json(null,204);
 throw Error('Unexpected synthetic route '+p);
};

const capsList=[wire.CapEnv2,wire.CapPerson,wire.CapRootSync,wire.CapReadSync,wire.CapGroup,wire.CapRoom,wire.CapOwnSyncV2,wire.CapOwnSyncV3,wire.CapControl,wire.CapHistoryArchive,wire.CapExternalParticipation,wire.CapHumanParticipation,wire.CapConversationAudience];
async function publishCaps(e){
 const session=wire.newID();
 profiles.set(e.address,{person:JSON.parse(wire.rosterJSON(e.roster)),sessions:[session],caps:[JSON.parse(wire.capsJSON(await wire.newCaps(e.keys,e.address,session,capsList)))],live:true});
}
async function newDevice(address){
 const e=new Engine({store:memoryStore(),base:'https://synthetic.invalid',fetch:makeFetch()});
 e.keys=await wire.newKeys();e.address=address;e.pub=await wire.publicEntry(e.keys,address);e.fp=await wire.fingerprint(e.pub);e.realm=realm;e.connected=false;
 pubs.set(address,e.pub);
 return e;
}
async function newPerson(address){
 const e=await newDevice(address);
 e.roster=await wire.newRoster(e.keys,address,address.split('/')[0]);
 e.me=await e.personRecord([e.roster],'self',null);
 chains.set(e.me.person,[JSON.parse(wire.rosterJSON(e.roster))]);
 await e.store.write([{s:'kv',k:'identity',v:{keys:e.keys,address,fingerprint:e.fp}},{s:'kv',k:'person',v:e.me}]);
 await e.pinDevices(e.me);await publishCaps(e);
 return e;
}
async function linkSibling(owner,address){
 const e=await newDevice(address);
 const join=await wire.joinConsent(e.keys,address,owner.me.person,owner.me.seq+1,owner.me.hash);
 const humans=[...await wire.rosterHumans(owner.roster),e.fp];
 const next=await wire.nextRoster(owner.keys,owner.address,owner.roster,[...owner.me.devices.map(d=>pubs.get(d.address)),e.pub],join,owner.roster.label,humans);
 const steps=[...await Promise.all(chains.get(owner.me.person).map(r=>wire.parseRoster(r))),next];
 owner.roster=next;owner.me=await owner.personRecord(steps,'self',owner.me);
 e.roster=next;e.me=await e.personRecord(steps,'self',null);
 chains.set(owner.me.person,steps.map(r=>JSON.parse(wire.rosterJSON(r))));
 await owner.store.write([{s:'kv',k:'person',v:owner.me}]);await owner.pinDevices(owner.me);
 await e.store.write([{s:'kv',k:'person',v:e.me},{s:'kv',k:'identity',v:{keys:e.keys,address,fingerprint:e.fp}}]);await e.pinDevices(e.me);
 await publishCaps(owner);await publishCaps(e);
 return e;
}
async function removeAndRevoke(owner,removed){
 const kept=owner.me.devices.filter(d=>d.address!==removed.address).map(d=>pubs.get(d.address));
 const humans=(await wire.rosterHumans(owner.roster)).filter(fp=>fp!==removed.fp);
 const next=await wire.nextRoster(owner.keys,owner.address,owner.roster,kept,null,owner.roster.label,humans);
 const steps=[...await Promise.all(chains.get(owner.me.person).map(r=>wire.parseRoster(r))),next];
 owner.roster=next;owner.me=await owner.personRecord(steps,'self',owner.me);
 chains.set(owner.me.person,steps.map(r=>JSON.parse(wire.rosterJSON(r))));
 await owner.store.write([{s:'kv',k:'person',v:owner.me}]);await owner.pinDevices(owner.me);
 await publishCaps(owner);
 revoked.add(removed.address);
}

// Build participants: Alice (old + desk), Bob, Outside (old + keep).
const aliceOld=await newPerson('alice/old');
const aliceR0Hash=aliceOld.me.hash;
const aliceDesk=await linkSibling(aliceOld,'alice/desk');
const bob=await newPerson('bob/laptop');
const outsideOld=await newPerson('outside/old');
const outsideR0Hash=outsideOld.me.hash;
const outsideKeep=await linkSibling(outsideOld,'outside/keep');

// Build a real signed GroupRoot, GroupState(seq=0), and GroupCommit(seq=0).
const ts=Math.floor(Date.now()/1000)-60;
const rootMembers=[
 {person:aliceOld.me.person,roster:aliceR0Hash},
 {person:bob.me.person,roster:bob.me.hash},
].sort((a,b)=>a.person<b.person?-1:1);
const groupRoot=await wire.signGroupRoot(aliceOld.keys,{
 v:wire.GroupRootVersion,kind:'group',realm,nonce:wire.newID(),created:ts,title:'Historical Group',
 creator:{person:aliceOld.me.person,roster:aliceR0Hash,address:aliceOld.address,fingerprint:aliceOld.fp},
 members:rootMembers,admins:[aliceOld.me.person],
});
const conv=await wire.rootID(groupRoot);
const aliceAdm=await wire.signGroupAdmission(aliceOld.keys,{conv,realm,person:aliceOld.me.person,roster:aliceR0Hash,seq:0,prev:'',history:null,by:aliceOld.fp});
const bobAdm=await wire.signGroupAdmission(bob.keys,{conv,realm,person:bob.me.person,roster:bob.me.hash,seq:0,prev:'',history:null,by:bob.fp});
const aliceAdmHash=await wire.groupAdmissionHash(aliceAdm),bobAdmHash=await wire.groupAdmissionHash(bobAdm);
const stateMembers=[
 {person:aliceOld.me.person,roster:aliceR0Hash,admin:true,admission:aliceAdm},
 {person:bob.me.person,roster:bob.me.hash,admin:false,admission:bobAdm},
].sort((a,b)=>a.person<b.person?-1:1);
const groupState=await wire.signGroupState(aliceOld.keys,{
 v:1,conv,realm,seq:0,prev:'',title:'Historical Group',actor:aliceOld.me.person,actor_roster:aliceR0Hash,by:aliceOld.fp,
 members:stateMembers,
});
const stateHash=await wire.groupStateHash(groupState);
const groupCommit=await wire.signGroupCommit(aliceOld.keys,{
 bootstrap:aliceOld.fp,v:1,conv,realm,seq:0,prev:'',hash:stateHash,admins:[aliceOld.me.person],
 writer:aliceOld.address,actor:aliceOld.me.person,actor_roster:aliceR0Hash,ciphertext:new Uint8Array([1,2,3]),
});

// Historical memberships signed while aliceOld and outsideOld were still active.
const memberPID=wire.newID();
const memberInvite=await wire.signEvent(aliceOld.keys,{
 v:1,conv,pid:memberPID,type:'invite',prev:'',
 author:{person:aliceOld.me.person,roster:aliceR0Hash,address:aliceOld.address,fingerprint:aliceOld.fp,group_admission:aliceAdmHash},
 ts,host:{person:bob.me.person,address:bob.address,fingerprint:bob.fp},
 grant:null,audience:'room',task_keys:[aliceOld.fp],note:'historical member agent',
 group:{seq:0,hash:stateHash,host_role:'member',host_admission:bobAdmHash,task_admissions:[aliceAdmHash]},
});
const memberScope=await wire.signEvent(aliceOld.keys,await wire.scopeOf(memberInvite,ts+1));
const memberAccept=await wire.signEvent(bob.keys,{
 v:1,conv,pid:memberPID,type:'accept',prev:await wire.eventHash(memberInvite),
 author:{person:bob.me.person,roster:bob.me.hash,address:bob.address,fingerprint:bob.fp,group_admission:bobAdmHash},
 ts:ts+2,host:null,grant:null,audience:'',task_keys:null,note:'',
});

const outsidePID=wire.newID();
const outsideInvite=await wire.signEvent(aliceOld.keys,{
 v:1,conv,pid:outsidePID,type:'invite',prev:'',
 author:{person:aliceOld.me.person,roster:aliceR0Hash,address:aliceOld.address,fingerprint:aliceOld.fp,group_admission:aliceAdmHash},
 ts:ts+3,host:{person:outsideOld.me.person,address:outsideOld.address,fingerprint:outsideOld.fp},
 grant:null,audience:'room',task_keys:null,note:'historical outside agent',
 group:{seq:0,hash:stateHash,host_role:'visitor',task_admissions:null},
});
const outsideScope=await wire.signEvent(aliceOld.keys,await wire.scopeOf(outsideInvite,ts+4));
const outsideAccept=await wire.signEvent(outsideOld.keys,{
 v:1,conv,pid:outsidePID,type:'accept',prev:await wire.eventHash(outsideInvite),
 author:{person:outsideOld.me.person,roster:outsideR0Hash,address:outsideOld.address,fingerprint:outsideOld.fp},
 ts:ts+5,host:null,grant:null,audience:'',task_keys:null,note:'',
});
const outsideDismiss=await wire.signEvent(outsideOld.keys,{
 v:1,conv,pid:outsidePID,type:'dismiss',prev:await wire.eventHash(outsideAccept),
 author:{person:outsideOld.me.person,roster:outsideR0Hash,address:outsideOld.address,fingerprint:outsideOld.fp},
 ts:ts+6,host:null,grant:null,audience:'',task_keys:null,note:'',
});

const memberships=[memberInvite,memberScope,memberAccept,outsideInvite,outsideScope,outsideAccept,outsideDismiss];

// Remove and revoke both old devices before linking the fresh browser devices.
await removeAndRevoke(aliceDesk,aliceOld);
await removeAndRevoke(outsideKeep,outsideOld);
const alicePostRemovalHash=aliceDesk.me.hash;

const makeCarrier=async(from,to,sub,bodyObj,blobPayload)=>{
 const sealed=await wire.encryptFile(utf8.encode(blobPayload),sub+'.json',to.pub);
 blobs.set(sealed.attachment.blob.id,{id:sealed.attachment.blob.id,size:sealed.ct.length,sha256:sealed.attachment.blob.sha256,state:'stored',bytes:sealed.ct});
 const id=wire.newID();
 const raw=await wire.seal({
  v:2,id,lid:id,from:from.address,to:to.address,ts:ts+10,kind:'message',conv,root:wire.rootJSON(groupRoot),
  sub,body:wire.groupCarrierJSON({...bodyObj,to_key:to.fp}),attachments:[sealed.attachment],
 },from.keys,to.pub);
 return {raw,env:wire.parseEnvelope(raw),blob:{id:sealed.attachment.blob.id,ct:wire.b64(sealed.ct)}};
};

const proofPayload=wire.groupJournalJSON({records:[groupCommit],more:false});
const basePacket={root:groupRoot,proof:null,state:groupState,withdrawals:null};
const contextPayload=(m=memberships)=>wire.groupContextJSON({...basePacket,memberships:m});

// ---- A. Direct group-context admission on a newly linked browser device ----
const aliceBrowser=await linkSibling(aliceDesk,'alice/browser');
assert.equal(await aliceBrowser.store.get('pins',aliceOld.address),undefined,'fresh browser has no pin for removed own device');
assert.equal(await aliceBrowser.store.get('pins',outsideOld.address),undefined,'fresh browser has no pin for removed outside device');

agentQueries.length=0;
const proofCopy=await makeCarrier(aliceDesk,aliceBrowser,wire.SubGroupProof,{v:1,seq:0,hash:groupCommit.hash},proofPayload);
const ctxCopy=await makeCarrier(aliceDesk,aliceBrowser,wire.SubGroupContext,{v:1,seq:0,hash:stateHash},contextPayload());
await aliceBrowser.admit(proofCopy.raw,proofCopy.env);
await aliceBrowser.admit(ctxCopy.raw,ctxCopy.env);

assert.ok((await aliceBrowser.store.get('kv','group/'+conv))?.context,'browser admits group-context with historical revoked signers');
assert.equal((await aliceBrowser.store.get('kv','room-memberships/'+conv))?.length,memberships.length,'all verified historical membership records stored');
assert.equal(await aliceBrowser.store.get('held',ctxCopy.env.id),undefined,'group-context is not held');
assert.equal(agentQueries.includes(aliceOld.address),false,'roomMembershipOps never queries live directory for removed own device');
assert.equal(agentQueries.includes(outsideOld.address),false,'roomMembershipOps never queries live directory for removed outside device');
assert.equal(await aliceBrowser.store.get('pins',aliceOld.address),undefined,'removed own device gains no pin');
assert.equal(await aliceBrowser.store.get('pins',outsideOld.address),undefined,'removed outside device gains no pin');
assert.equal(aliceBrowser.me.devices.some(d=>d.address===aliceOld.address),false,'removed own device stays absent from current devices');
const storedOutside=await aliceBrowser.store.get('persons',outsideOld.me.person);
assert.ok(storedOutside&&storedOutside.state==='pinned','outside person chain pinned via authenticated chain');
assert.equal(storedOutside.devices.some(d=>d.address===outsideOld.address),false,'removed outside device stays absent from current devices');

// Ensure removed devices gain no current authority or future access.
const evs=await aliceBrowser.convEvents(conv);
const dmM=await aliceBrowser.dmMembers({id:conv,kind:'group',root:wire.rootJSON(groupRoot)},evs);
const resolvedMember=aliceBrowser.resolveAgent(memberPID,evs,dmM);
const resolvedOutside=aliceBrowser.resolveAgent(outsidePID,evs,dmM);
assert.notEqual(resolvedOutside.state,'active','revoked outside host does not resolve active');
assert.equal(resolvedMember.taskKeys.includes(aliceOld.fp),false,'removed inviter holds no live task key');
await aliceBrowser.sendDM({conv,body:'LIVE_AFTER_HISTORICAL_ADMIT'});
const sentCopies=(await aliceBrowser.store.all('outbox')).filter(r=>r.conv===conv&&!r.sub&&!r.aside);
assert.ok(sentCopies.length>=1,'live group send succeeds');
assert.equal(sentCopies.some(r=>r.to===aliceOld.address||r.to===outsideOld.address),false,'future group turns never seal to removed/revoked devices');

// Live message sent by revoked aliceOld is still rejected by live admission.
const liveFromOld=await wire.seal({
 v:2,id:wire.newID(),lid:wire.newID(),from:aliceOld.address,to:aliceBrowser.address,ts:ts+20,kind:'message',conv,root:wire.rootJSON(groupRoot),body:'FORGED_LIVE_FROM_REVOKED',replica:true,
},aliceOld.keys,aliceBrowser.pub);
await assert.rejects(()=>aliceBrowser.admitInner(liveFromOld,wire.parseEnvelope(liveFromOld)),/removed from the server/);
console.log('PASS A: browser direct group-context admission with revoked historical signers and zero live authority');

// ---- B. Legacy store fallback (no p.steps, no group.rosters[R0]) ----
{
 const legacy=await linkSibling(aliceDesk,'alice/legacy-browser');
 const pCopy=await makeCarrier(aliceDesk,legacy,wire.SubGroupProof,{v:1,seq:0,hash:groupCommit.hash},proofPayload);
 await legacy.admit(pCopy.raw,pCopy.env);
 const meNoSteps={...legacy.me};delete meNoSteps.steps;
 legacy.me=meNoSteps;await legacy.store.write([{s:'kv',k:'person',v:meNoSteps}]);
 const g=await legacy.store.get('kv','group/'+conv);
 delete g.rosters[aliceR0Hash];
 await legacy.store.write([{s:'kv',k:'group/'+conv,v:g}]);
 const cCopy=await makeCarrier(aliceDesk,legacy,wire.SubGroupContext,{v:1,seq:0,hash:stateHash},contextPayload([memberInvite,memberScope,memberAccept]));
 await legacy.admit(cCopy.raw,cCopy.env);
 assert.ok((await legacy.store.get('kv','group/'+conv))?.context,'legacy store verifies historical membership via authenticated chain fallback');
 console.log('PASS B: legacy store authenticated chain fallback');
}

// ---- C. Negative browser engine paths (all fail closed, install nothing) ----
const negBase=await linkSibling(aliceDesk,'alice/neg-browser');
const freshWithProof=async()=>{
 const b=new Engine({store:memoryStore(),base:'https://synthetic.invalid',fetch:makeFetch()});
 b.keys=negBase.keys;b.address=negBase.address;b.pub=negBase.pub;b.fp=negBase.fp;b.realm=realm;b.connected=false;
 b.roster=negBase.roster;b.me=structuredClone(negBase.me);
 await b.store.write([{s:'kv',k:'identity',v:{keys:b.keys,address:b.address,fingerprint:b.fp}},{s:'kv',k:'person',v:b.me}]);
 await b.pinDevices(b.me);
 const pCopy=await makeCarrier(aliceDesk,b,wire.SubGroupProof,{v:1,seq:0,hash:groupCommit.hash},proofPayload);
 await b.admit(pCopy.raw,pCopy.env);
 return b;
};

// C1: post-removal roster claimed by removed device.
{
 const b=await freshWithProof('neg-post-removal');
 const badInv=await wire.signEvent(aliceOld.keys,{...memberInvite,author:{...memberInvite.author,roster:alicePostRemovalHash}});
 const badScope=await wire.signEvent(aliceOld.keys,await wire.scopeOf(badInv,ts+1));
 const badAcc=await wire.signEvent(bob.keys,{...memberAccept,prev:await wire.eventHash(badInv)});
 const cCopy=await makeCarrier(aliceDesk,b,wire.SubGroupContext,{v:1,seq:0,hash:stateHash},contextPayload([badInv,badScope,badAcc]));
 await assert.rejects(()=>b.admitInner(cCopy.raw,cCopy.env),e=>e.reason==='invalid');
 assert.equal((await b.store.get('kv','group/'+conv)).context,'','post-removal roster rejected without installing context');
 assert.equal(await b.store.get('kv','room-memberships/'+conv),undefined,'no memberships installed');
}

// C2: wrong signing key for bound historical roster.
{
 const b=await freshWithProof('neg-wrong-key');
 const badInv=await wire.signEvent(aliceDesk.keys,{...memberInvite});
 const cCopy=await makeCarrier(aliceDesk,b,wire.SubGroupContext,{v:1,seq:0,hash:stateHash},contextPayload([badInv,memberScope,memberAccept]));
 await assert.rejects(()=>b.admitInner(cCopy.raw,cCopy.env),e=>e.reason==='invalid');
 assert.equal(await b.store.get('kv','room-memberships/'+conv),undefined);
}

// C3: invalid signature bit flip.
{
 const b=await freshWithProof('neg-bad-sig');
 const badSig=new Uint8Array(memberInvite.sig);badSig[0]^=0xff;
 const badInv={...memberInvite,sig:badSig};
 const cCopy=await makeCarrier(aliceDesk,b,wire.SubGroupContext,{v:1,seq:0,hash:stateHash},contextPayload([badInv,memberScope,memberAccept]));
 await assert.rejects(()=>b.admitInner(cCopy.raw,cCopy.env),e=>e.reason==='invalid');
 assert.equal(await b.store.get('kv','room-memberships/'+conv),undefined);
}

// C4: absent history (unknown roster hash not in person chain).
{
 const b=await freshWithProof('neg-absent-roster');
 const badInv=await wire.signEvent(aliceOld.keys,{...memberInvite,author:{...memberInvite.author,roster:'a'.repeat(64)}});
 const cCopy=await makeCarrier(aliceDesk,b,wire.SubGroupContext,{v:1,seq:0,hash:stateHash},contextPayload([badInv,memberScope,memberAccept]));
 await assert.rejects(()=>b.admitInner(cCopy.raw,cCopy.env),e=>e.reason==='proof_pending');
 assert.equal(await b.store.get('kv','room-memberships/'+conv),undefined);
}

// C5: unrelated identity (person mismatch with Alice's roster hash).
{
 const b=await freshWithProof('neg-unrelated-person');
 const badInv=await wire.signEvent(aliceOld.keys,{...memberInvite,author:{...memberInvite.author,person:bob.me.person}});
 const cCopy=await makeCarrier(aliceDesk,b,wire.SubGroupContext,{v:1,seq:0,hash:stateHash},contextPayload([badInv,memberScope,memberAccept]));
 await assert.rejects(()=>b.admitInner(cCopy.raw,cCopy.env),e=>e.reason==='proof_pending');
 assert.equal(await b.store.get('kv','room-memberships/'+conv),undefined);
}

// C6: frozen person conflict.
{
 const b=await freshWithProof('neg-frozen-person');
 const outsideStored={...outsideKeep.me,state:'conflict'};
 await b.store.write([{s:'persons',k:outsideKeep.me.person,v:outsideStored}]);
 const cCopy=await makeCarrier(aliceDesk,b,wire.SubGroupContext,{v:1,seq:0,hash:stateHash},contextPayload([outsideInvite,outsideScope,outsideAccept,outsideDismiss]));
 await assert.rejects(()=>b.admitInner(cCopy.raw,cCopy.env),e=>e.reason==='identity_conflict');
 assert.equal(await b.store.get('kv','room-memberships/'+conv),undefined);
}

// C7: unauthenticated chain served for an unpinned outside person.
{
 const b=await freshWithProof('neg-unauth-chain');
 const fakeOutside=structuredClone(chains.get(outsideOld.me.person));
 fakeOutside[0].sig='A'.repeat(86)+'=='; // corrupted step 0 signature
 chainOverride={person:outsideOld.me.person,records:fakeOutside};
 try{
  const cCopy=await makeCarrier(aliceDesk,b,wire.SubGroupContext,{v:1,seq:0,hash:stateHash},contextPayload([outsideInvite,outsideScope,outsideAccept,outsideDismiss]));
  await assert.rejects(()=>b.admitInner(cCopy.raw,cCopy.env),e=>e.reason==='proof_pending');
  assert.equal(await b.store.get('persons',outsideOld.me.person),undefined,'unauthenticated chain is never pinned');
  assert.equal(await b.store.get('kv','room-memberships/'+conv),undefined);
 }finally{chainOverride=null;}
}

// C8: forked chain on fallback disagrees with pinned hashes.
{
 const b=await freshWithProof('neg-forked-chain');
 const meNoSteps={...b.me};delete meNoSteps.steps;
 b.me=meNoSteps;await b.store.write([{s:'kv',k:'person',v:meNoSteps}]);
 const g=await b.store.get('kv','group/'+conv);
 delete g.rosters[aliceR0Hash];
 await b.store.write([{s:'kv',k:'group/'+conv,v:g}]);
 // Serve a validly signed DIFFERENT step 1 (fork at seq <= b.me.seq) for Alice.
 const r0=await wire.parseRoster(chains.get(aliceOld.me.person)[0]);
 const forkR1=await wire.nextRoster(aliceOld.keys,aliceOld.address,r0,[aliceOld.pub],null,'forked-alice');
 chainOverride={person:aliceOld.me.person,records:[JSON.parse(wire.rosterJSON(r0)),JSON.parse(wire.rosterJSON(forkR1))]};
 try{
  const cCopy=await makeCarrier(aliceDesk,b,wire.SubGroupContext,{v:1,seq:0,hash:stateHash},contextPayload([memberInvite,memberScope,memberAccept]));
  await assert.rejects(()=>b.admitInner(cCopy.raw,cCopy.env),e=>e.reason==='identity_conflict');
  assert.equal(await b.store.get('kv','room-memberships/'+conv),undefined);
 }finally{chainOverride=null;}
}
console.log('PASS C: all 8 negative browser membership proof cases fail closed');

// ---- D. Actual browser history-archive v2 import progressing past the group ----
{
 const archiveBrowser=await linkSibling(aliceDesk,'alice/archive-browser');
 archiveBrowser.connected=true;
 const pCopy=await makeCarrier(aliceDesk,archiveBrowser,wire.SubGroupProof,{v:1,seq:0,hash:groupCommit.hash},proofPayload);
 const cCopy=await makeCarrier(aliceDesk,archiveBrowser,wire.SubGroupContext,{v:1,seq:0,hash:stateHash},contextPayload());

 // Entry 2: a group history message inside Group G.
 const groupHistID=wire.newID();
 const groupHistItem=wire.historyJSON({
  id:groupHistID,lid:groupHistID,from:aliceDesk.address,from_key:aliceDesk.fp,
  ts:ts+30,at:(ts+30)*1000,kind:'message',body:'GROUP_MSG_AFTER_HISTORICAL_CONTEXT',
  attachments:[],group_admission:aliceAdmHash,
 });
 const groupHistRaw=await wire.seal({
  v:2,id:wire.newID(),lid:groupHistID,from:aliceDesk.address,to:archiveBrowser.address,
  ts:ts+31,kind:'message',conv,root:wire.rootJSON(groupRoot),sub:'history',replica:true,body:groupHistItem,
 },aliceDesk.keys,archiveBrowser.pub);

 // Entry 3: an ordinary direct device-history message AFTER Group G in the same archive part.
 const afterID=wire.newID();
 const afterBody=JSON.stringify({
  v:1,person:aliceDesk.me.person,roster:aliceDesk.me.hash,recipient:bob.address,recipient_key:bob.fp,
  item:JSON.parse(wire.historyJSON({id:afterID,lid:afterID,from:aliceDesk.address,from_key:aliceDesk.fp,ts:ts+40,at:(ts+40)*1000,kind:'message',body:'DIRECT_MSG_AFTER_GROUP_IN_ARCHIVE',attachments:[]})),
 });
 const afterRaw=await wire.seal({
  v:2,id:wire.newID(),from:aliceDesk.address,to:archiveBrowser.address,
  ts:ts+41,kind:'message',sub:wire.SubDeviceHistory,replica:true,body:afterBody,
 },aliceDesk.keys,archiveBrowser.pub);

 const chunk={
  v:2,
  entries:[
   {envelope:JSON.parse(pCopy.raw),blobs:[pCopy.blob]},
   {envelope:JSON.parse(cCopy.raw),blobs:[cCopy.blob]},
   {envelope:JSON.parse(groupHistRaw),blobs:[]},
   {envelope:JSON.parse(afterRaw),blobs:[]},
  ],
 };
 const sealedPart=await wire.encryptFile(await compressPart(utf8.encode(JSON.stringify(chunk))),'agentnet-history-v2.json.gz',archiveBrowser.pub);
 blobs.set(sealedPart.attachment.blob.id,{id:sealedPart.attachment.blob.id,size:sealedPart.ct.length,sha256:sealedPart.attachment.blob.sha256,state:'stored',bytes:sealedPart.ct});
 const archiveID=wire.newID();
 const manifest={v:1,person:aliceDesk.me.person,roster:aliceDesk.me.hash,count:chunk.entries.length,format:wire.HistoryArchiveFormat};
 const descriptorRaw=await wire.seal({
  v:2,id:archiveID,from:aliceDesk.address,to:archiveBrowser.address,ts:ts+50,kind:'message',
  sub:wire.SubHistoryArchive,replica:true,body:JSON.stringify(manifest),attachments:[sealedPart.attachment],
 },aliceDesk.keys,archiveBrowser.pub);

 agentQueries.length=0;
 await archiveBrowser.admit(descriptorRaw,wire.parseEnvelope(descriptorRaw));
 for(let i=0;i<8&&(await archiveBrowser.store.get('kv','history-archive/in/'+archiveID))?.state!=='done';i++){
  await archiveBrowser.archives().wake();
  if(archiveBrowser.archiveRun)await archiveBrowser.archiveRun;
 }
 const job=await archiveBrowser.store.get('kv','history-archive/in/'+archiveID);
 assert.equal(job?.state,'done','history-archive import finishes instead of stalling on historical memberships: '+JSON.stringify(job));
 assert.equal(job.index,chunk.entries.length,'all 4 archive entries processed');
 assert.equal(job.error,'','archive job has no error');
 assert.equal(await archiveBrowser.store.get('files','archive/'+archiveID),undefined,'completed archive part is released');
 assert.ok((await archiveBrowser.store.get('kv','group/'+conv))?.context,'group context admitted during archive import');
 assert.equal((await archiveBrowser.store.get('kv','room-memberships/'+conv))?.length,memberships.length,'historical memberships persisted during archive import');
 assert.equal((await archiveBrowser.store.all('held')).length,0,'no archive child left held');
 const inbox=await archiveBrowser.store.all('inbox');
 assert.ok(inbox.some(r=>r.body==='GROUP_MSG_AFTER_HISTORICAL_CONTEXT'),'group message after group-context imported');
 assert.ok(inbox.some(r=>r.body==='DIRECT_MSG_AFTER_GROUP_IN_ARCHIVE'),'archive progressed past group to subsequent message');
 assert.equal(agentQueries.includes(aliceOld.address),false,'archive import never queries live directory for removed own device');
 assert.equal(agentQueries.includes(outsideOld.address),false,'archive import never queries live directory for removed outside device');
 assert.equal(await archiveBrowser.store.get('pins',aliceOld.address),undefined,'removed own device stays unpinned after archive import');
 assert.equal(await archiveBrowser.store.get('pins',outsideOld.address),undefined,'removed outside device stays unpinned after archive import');
 console.log('PASS D: browser history-archive import admits group with revoked historical signers and progresses past group');
}

// MEL-963. Bob named Alice's desk and old phone. Alice's fresh browser
// first sees the original invitation after the old key disappeared.
{
 const e=aliceBrowser, chat=await e.groupRecord(conv), pid=wire.newID(), author=memberAccept.author;
 const invite=await wire.signEvent(bob.keys,{...memberInvite,pid,author,task_keys:[aliceDesk.fp,aliceOld.fp],
  group:{...memberInvite.group,task_admissions:[aliceAdmHash,aliceAdmHash]}});
 const accepted=await wire.signEvent(bob.keys,{...memberAccept,pid,prev:await wire.eventHash(invite)});
 const evidence=async events=>Promise.all(events.map(async e=>({e,hash:await wire.eventHash(e)})));
 const events=await evidence([invite,accepted]);
 const m=await e.dmMembers(chat,events);
 assert.equal(m.roomEvents.size,0);
 assert.equal(e.resolveAgent(pid,events.slice(0,1),m).state,'invited');
 const active=e.resolveAgent(pid,events,m);
 assert.equal(active.state,'active');
 assert.deepEqual(active.taskKeys,[aliceDesk.fp]);
 const witness=inv=>e.groupHistoryWitness(chat,{pid,group_history:{root:groupRoot,state:groupState,memberships:[inv]}});
 const past=await witness(invite);
 const historical=await e.dmMembers(chat,events.slice(0,1),[],past);
 assert.deepEqual(e.resolveAgent(pid,events.slice(0,1),historical).taskKeys,[aliceDesk.fp]);
 assert(!historical.epochs.has(aliceOld.fp));
 for(const [key,epoch] of [[aliceOld.fp,bobAdmHash],[outsideOld.fp,aliceAdmHash]]){
  const wrong=await wire.signEvent(bob.keys,{...invite,task_keys:[key],group:{...invite.group,task_admissions:[epoch]}});
  const records=await evidence([wrong]);
  assert(!e.resolveAgent(pid,records,await e.dmMembers(chat,records)).invite);
  await assert.rejects(witness(wrong),/epochs differ/);
 }

 // MEL-964. Read signed events from the group ledger, without a DM root.
 // Model the asker's own copy and a synchronized copy of the same person's turn.
 const end=await wire.signEvent(bob.keys,{conv,pid,type:'dismiss',author,prev:await wire.eventHash(accepted),ts:ts+9});
 const topic=wire.newID(),requests=[],statuses=[];
 for(const selected of ['',topic])for(const replica of [false,true]){
  const id=wire.newID(),lid=wire.newID(),sender=replica?aliceDesk:e;
  requests.push({id,lid,conv,pid,kind:'question',topic:selected,body:'Waiting for approval',at:ts*1000,state:'delivered',
   target:{address:bob.address,fingerprint:bob.fp},...(replica?{from:sender.address,fp:sender.fp,own:true,replica:true}:{to:bob.address})});
  statuses.push({id:wire.newID(),lid:wire.newID(),conv,control:true,sub:wire.SubStatus,from:bob.address,fp:bob.fp,
   ref:{id:lid,fingerprint:sender.fp},body:JSON.stringify({state:'awaiting',n:1,at:ts})});
 }
 const install=async events=>e.store.write([{s:'kv',k:'room-memberships/'+conv,v:events.map(wire.eventJSON)}]);
 const pending=async unavailable=>{
  const read=await e.readView(conv);
  assert(!read.convs.some(c=>c.id===conv));
  read.inbox.push(...statuses);
  if(unavailable)read.parts.set(conv,Promise.reject(Error('Group proof pending')));
  const {main_topic,topics}=await e.chatTopicSummaries(conv,requests,read);
  return [main_topic,topics.find(t=>t.id===topic)].map(t=>(t.pending_ids||[]).sort());
 };
 await install([invite,accepted]);
 const before=['',topic].map(id=>requests.filter(r=>r.topic===id).map(r=>r.id).sort());
 assert.deepEqual(await pending(),before);
 await install([invite,accepted,end]);
 assert.deepEqual(await pending(true),before);
 assert.deepEqual(await pending(),[[],[]]);
 // Incoming group copies have no local job. Only the exact unstarted
 // approval settles, including on a linked viewer of another person's turn.
 const observed=[];
 for(const [state,attempt] of [['awaiting',0],['awaiting',1],['running',1],['failed',1],['answered',1]]){
  const id=wire.newID(),lid=wire.newID();
  const row={...requests[0],id,lid,from:bob.address,fp:bob.fp,replica:true,state:''};
  const status={...statuses[0],id:wire.newID(),lid:wire.newID(),ref:{id:lid,fingerprint:bob.fp},body:JSON.stringify({state,attempt,n:1,at:ts})};
  await e.store.write([row,status].map(v=>({s:'inbox',k:v.id,v})));
  observed.push([id,attempt?state:'not_run']);
 }
 const thread=await e.groupThread(conv);
 for(const [id,expected] of observed){
  const row=thread.messages.find(r=>r.id===id);
  assert.equal(row?.dir,'in');
  assert.equal(row.exec?.state,expected);
  if(expected==='not_run')assert.equal(row.exec.detail,'not run: the agent left the chat');
 }
 console.log('PASS E: retired task device, exact signed admissions, Main and topic approvals');
}

// Recovery preserves Bob's original signed slot. Verified aliases can prove
// retired devices, but neither an email match alone nor a different epoch can.
{
 const e=aliceBrowser, chat=await e.groupRecord(conv), old=await e.store.get('persons',bob.me.person);
 const fresh=await newPerson('bob/recovered'), phone=await linkSibling(fresh,'bob/phone');
 await removeAndRevoke(fresh,phone);
 const email='bob@example.com';
 await e.store.write([
  {s:'persons',k:old.person,v:{...old,email}},
  {s:'persons',k:fresh.me.person,v:{...fresh.me,email,state:'pinned'}},
  {s:'kv',k:'revoked-device/'+bob.address,v:{address:bob.address,fingerprint:bob.fp}},
 ]);
 const author={person:e.me.person,roster:e.me.hash,address:e.address,fingerprint:e.fp,group_admission:aliceAdmHash};
 const sign=(fp,epoch)=>wire.signEvent(e.keys,{...memberInvite,pid:wire.newID(),author,host:{person:e.me.person,address:e.address,fingerprint:e.fp},
  task_keys:[e.fp,fp],group:{...memberInvite.group,host_admission:aliceAdmHash,task_admissions:[aliceAdmHash,epoch]}});
 const check=async (invite,valid,active=false)=>{
  const {pid}=invite,events=[{e:invite,hash:await wire.eventHash(invite)}],m=await e.dmMembers(chat,events);
  const p=e.resolveAgent(pid,events,m);
  const witness=()=>e.groupHistoryWitness(chat,{pid,group_history:{...basePacket,memberships:[invite]}});
  assert.equal(p.state==='invited',valid);
  if(!valid){
   await assert.rejects(witness,/Historical invite epochs differ/);
   return;
  }
  const expected=active?invite.task_keys:[e.fp];
  assert.deepEqual(p.taskKeys,expected);
  assert.equal(m.epochs.has(invite.task_keys[1]),active);
  const past=await e.dmMembers(chat,events,[],await witness());
  assert.deepEqual(e.resolveAgent(pid,events,past).taskKeys,expected);
 };
 await check(await sign(phone.fp,bobAdmHash),false);
 await e.store.write([{s:'kv',k:'continuity-head/'+old.person,v:{person:old.person,hash:old.hash}}]);
 assert.equal((await e.logicalPersons()).get(old.person),fresh.me.person);
 await check(await sign(bob.fp,bobAdmHash),true);
 await check(await sign(phone.fp,bobAdmHash),true);
 await check(await sign(phone.fp,aliceAdmHash),false);
 const invite=await sign(fresh.fp,bobAdmHash),wrong=await sign(fresh.fp,aliceAdmHash);
 await check(invite,true,true);
 await check(wrong,false);
 const latest=await newPerson('bob/latest');
 await e.store.write([
  {s:'persons',k:latest.me.person,v:{...latest.me,email,state:'pinned'}},
  {s:'kv',k:'revoked-device/'+fresh.address,v:{address:fresh.address,fingerprint:fresh.fp}},
  {s:'kv',k:'continuity-head/'+fresh.me.person,v:{person:fresh.me.person,hash:fresh.me.hash}},
 ]);
 const aliases=await e.logicalPersons();
 assert.equal(aliases.get(old.person),latest.me.person);
 assert.equal(aliases.get(fresh.me.person),latest.me.person);
 await check(invite,true);
 await check(wrong,false);
 await check(await sign(phone.fp,bobAdmHash),true);
 console.log('PASS F: retired task keys after verified recovery');
}
