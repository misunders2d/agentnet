// MIXED-1 (browser side): own-device sync carriers store no inbox row. The
// engine receipts each as delivered when it admits it, and keeps that it
// did past the receipt's flush: a relay's re-delivery is receipted again,
// never admitted or applied a second time (client store.seen).
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Engine,memoryStore,HubError} from '../static/engine.mjs';
import * as wire from '../static/wire.mjs';
let checks=0;const check=(x,m)=>{assert.ok(x,m);checks++;};
const pubs=new Map(),chains=new Map(),profiles=new Map(),acks=[];
const json=(v,status=200)=>new Response(v==null?null:JSON.stringify(v),{status});
const fetch=async(url,o={})=>{
 const u=new URL(url),p=u.pathname;
 if(p==='/v1/version')return json({features:['env2','person2','caps','notify1']});
 if(p.endsWith('/profile'))return json(profiles.get(p.slice(11,-8)));
 if(p.startsWith('/v1/persons/')&&p.endsWith('/chain'))return json({records:chains.get(p.slice(12,-6)).filter(r=>r.seq>Number(u.searchParams.get('after'))),more:false});
 if(/^\/v1\/agents\/[^/]+\/[^/]+$/.test(p))return json({public:JSON.parse(wire.marshalPublic(pubs.get(p.slice(11))))});
 if(p==='/v1/messages'){const e=wire.parseEnvelope(o.body);await wire.verifyEnvelope(e,pubs.get(e.from).sign_key);return json({state:'custody'});}
 if(p.endsWith('/wait'))return json({state:'custody'});
 if(p.startsWith('/v1/messages/')&&p.endsWith('/ack')){acks.push({id:p.slice(13,-4),state:JSON.parse(o.body).state});return json({id:p.slice(13,-4),state:JSON.parse(o.body).state});}
 throw Error('Unexpected synthetic route '+p);
};
async function caps(e,extra=[]){
 const names=[wire.CapEnv2,wire.CapPerson,wire.CapRootSync,wire.CapReadSync,wire.CapOwnSyncV2,wire.CapTopicStateSync,wire.CapRoom,...extra];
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
const settle=async e=>{for(let i=0;i<4;i++){if(e.topicSyncRun)await e.topicSyncRun;if(e.topicMarkSyncRun)await e.topicMarkSyncRun;if(e.readSyncRun)await e.readSyncRun;if(e.invitationSyncRun)await e.invitationSyncRun;}};
const delivered=id=>acks.filter(x=>x.id===id&&x.state==='delivered').length;

const a=await person('alice/desk'),b=await person('bob/desk'),p=await sibling(a,'alice/phone');
for(const e of [a,p])await e.store.write([{s:'persons',k:b.me.person,v:{...b.me,state:'pinned'}},{s:'pins',k:b.address,v:{address:b.address,json:wire.marshalPublic(b.pub),fingerprint:b.fp,pending:null}}]);
let admits=0;const admit=p.admit.bind(p);p.admit=async(...x)=>{admits++;return admit(...x);};

// receive: one carrier of sub from the laptop, through the phone's stream
// entry (onMessage), its receipts flushed. It returns the carrier.
async function receive(sub){
 const rows=(await a.store.all('outbox')).filter(o=>o.sub===sub&&o.to===p.address&&o.state==='queued');
 check(rows.length===1,sub+': one carrier queued');
 const row=rows[0];await a.post(row);
 const before=admits;await p.onMessage(row.envelope);await p.flushReceipts();await settle(p);
 check(admits===before+1&&delivered(row.id)===1,sub+': admitted once and receipted delivered');
 check(!await p.store.get('receipts',row.id)&&await p.store.get('kv','sync-carrier/'+row.id),sub+': its admission outlives the flushed receipt');
 return row;
}
// again: the relay pushes the carrier once more (it missed the receipt).
// What it applied is undone first: it is receipted again, never re-applied.
async function again(row,key){
 const sub=row.sub;check(!!await p.store.get('kv',key),sub+': applied');
 await p.store.write([{s:'kv',k:key,v:undefined}]);
 const before=admits,receipts=delivered(row.id);await p.onMessage(row.envelope);await p.flushReceipts();await settle(p);
 check(admits===before&&delivered(row.id)===receipts+1,sub+': a re-delivery is receipted again without admission');
 check(!await p.store.get('kv',key),sub+': a re-delivery applies nothing');
}

// Read state.
const conv='c'.repeat(64),turn={id:wire.newID(),lid:wire.newID(),conv,from:b.address,fp:b.fp,kind:'message',body:'to read',read:false,at:1};
for(const e of [a,p])await e.store.write([{s:'inbox',k:turn.id,v:turn}]);
await a.markRead([turn.id]);await a.syncReadMarks();
let row=await receive(wire.SubReadSync);await again(row,p.readMarkKey(a.me.person,wire.parseReadSync(row.body).refs[0]));

// A private topic name, then a topic mark.
const topic=wire.newID(),original={v:2,id:topic,lid:topic,conv,topic,from:b.address,fp:b.fp,kind:'message',body:'Automatic title',read:false,at:1,ts:1};
await a.store.write([{s:'inbox',k:topic,v:original}]);
const titleChecks=[],legacyTitle={type:'topic-state',peer:conv,topic,title:'Private name'};
await a.store.write([{s:'kv',k:'topic/'+conv+'/'+topic,v:legacyTitle},...await a.topicTitleOps(conv,topic,legacyTitle.title,titleChecks)],titleChecks);
await a.syncTopicTitles();await settle(a);
row=await receive(wire.SubTopicSync);await again(row,p.topicTitleKey(a.me.person,wire.parseTopicSync(row.body).titles[0]));
await a.changeChatTopic('archive',{conv,id:topic});await settle(a);
row=await receive(wire.SubTopicStateSync);await again(row,p.topicMarkKey(a.me.person,wire.parseTopicStateSync(row.body).marks[0]));

// An outgoing invitation's view.
const realm=wire.newID(),title='Receipted invitation';
const root=await wire.signGroupRoot(a.keys,{v:wire.GroupRootVersion,kind:'group',realm,title,creator:{person:a.me.person,roster:a.me.hash,address:a.address,fingerprint:a.fp},members:[{person:a.me.person,roster:a.me.hash}],admins:[a.me.person],nonce:wire.newID(),created:1});
const gconv=await wire.rootID(root),admission=await wire.signGroupAdmission(a.keys,{conv:gconv,realm,person:a.me.person,roster:a.me.hash,seq:0,prev:'',history:null,by:a.fp});
const state=await wire.signGroupState(a.keys,{v:1,conv:gconv,realm,seq:0,prev:'',title,members:[{person:a.me.person,roster:a.me.hash,admin:true,admission}],actor:a.me.person,actor_roster:a.me.hash,by:a.fp});
const proposal={v:1,root,state,withdrawals:null,target:b.me.person,roster:b.me.hash,seq:1,prev:await wire.groupStateHash(state),history:null,nonce:wire.newID()},id=await wire.groupInvitationID(proposal);
await a.store.write([{s:'kv',k:'group-invitation/out/'+id,v:{type:'group-invitation',id,direction:'out',status:'pending',proposal,inviter:a.address,owner:a.me.person,fp:a.fp}}]);
await a.syncInvitations();
row=await receive(wire.SubInvitationSync);await again(row,p.invitationViewKey(a.fp,id));

// Shared strict wire limits, including direct and conversation messages.
for(const v of JSON.parse(await readFile(new URL("delivery_sync_vectors.json",import.meta.url)))){
 const batch={v:v.legacy?2:3,person:a.me.person,roster:a.me.hash,refs:[],deliveries:Array.from({length:v.count||1},()=>({
  conv:v.direct?"":conv,fingerprint:a.fp,lid:wire.newID(),hash:v.invalidHash?"bad":conv,state:v.state
 }))};
 if(v.duplicate)batch.deliveries.push(batch.deliveries[0]);
 if(v.mixed)batch.refs.push({conv,fingerprint:a.fp,lid:batch.deliveries[0].lid});
 const parse=()=>wire.parseReadSync(JSON.stringify(batch));
 if(v.valid)assert.doesNotThrow(parse,v.name);else assert.throws(parse,v.name);
}

// Old sessions receive no delivery traffic. Upgrade, backfill once, deliver
// the carrier ahead of the message, and advance via the actual receipt path.
{
 await settle(a);
 const original={v:2,id:wire.newID(),lid:wire.newID(),conv,to:b.address,person:b.me.person,kind:"message",body:"from desk",topic:wire.newID(),at:a.now(),state:"custody"};
 const ownCopy={...original,id:wire.newID(),to:p.address,person:a.me.person,own:true,state:"delivered"};
 await a.store.write([original,ownCopy].map(v=>({s:"outbox",k:v.id,v})));
 const carriers=async()=> (await a.store.outboxSub(wire.SubReadSync)).filter(r=>r.required_cap===wire.CapReadSyncV3);
 await a.syncDeliveries();
 check((await carriers()).length===0,"no rd3 carrier for an old reader");
 await caps(p,[wire.CapReadSyncV3,wire.CapReadSyncV2]);
 a.resetProfileCache(false);
 // A message the relay takes while the phone is still being looked up.
 const during={...original,id:wire.newID(),lid:wire.newID(),body:"sent meanwhile",at:a.now()+60000},profile=a.profile.bind(a);
 a.profile=async address=>{const found=await profile(address);if(address===p.address)await a.store.write([{s:"outbox",k:during.id,v:during}]);return found;};
 await a.syncDeliveries();a.profile=profile;
 await a.syncDeliveries();
 const first=await receive(wire.SubReadSync),batch=wire.parseReadSync(first.body);
 check(batch.deliveries.length===2&&batch.deliveries.every(d=>d.state==="custody"),"own delivery never counts as peer delivery");
 check(batch.deliveries.some(d=>d.lid===during.lid),"a message sent as the phone was found has its check");
 const copy={id:ownCopy.id,lid:original.lid,conv,topic:original.topic,from:a.address,fp:a.fp,own:true,kind:"message",body:original.body,at:original.at};
 const shown=async m=>(await p.convMessages(conv,[m],[]))[0].delivery;
 check(await shown(copy)==="custody","one check when the original arrives later");
 check(!await shown({...copy,body:"different"}),"no check on different content");
 check(!await shown({...copy,lid:wire.newID()}),"no inferred check");
 await a.dispatch("receipt",JSON.stringify({id:original.id,state:"delivered",seq:1}));
 await a.syncDeliveries();
 const last=await receive(wire.SubReadSync);
 check(await shown(copy)==="delivered","peer receipt advances the check");
 await p.onMessage(last.envelope);
 await p.onMessage(first.envelope);
 await p.flushReceipts();
 check(await shown(copy)==="delivered","late duplicate does not downgrade");
 await a.syncDeliveries();
 check((await carriers()).length===2,"no per-copy flood or repeat sweep");
 // What the relay says when asked counts as much as what it pushed.
 await a.setOutState(during.id,"delivered");await a.syncDeliveries();await receive(wire.SubReadSync);
 check(await shown({...copy,id:wire.newID(),lid:during.lid,body:during.body,topic:during.topic,at:during.at})==="delivered","a delivery learned by asking the relay reaches the phone");
 // One reader has it, the other's device waits. Once that one is suspended
 // nobody waits for it, here or on the phone.
 const pair={...original,id:wire.newID(),lid:wire.newID(),body:"two readers",state:"delivered"};
 await a.store.write([pair,{...pair,id:wire.newID(),to:"cara/desk",person:"d".repeat(32),state:"custody"}].map(v=>({s:"outbox",k:v.id,v})));
 await a.store.write([{s:"kv",k:"delivery-dirty/"+p.fp+"/"+conv+"/"+pair.lid,v:{conv,lid:pair.lid,id:pair.id}}]);
 await a.syncDeliveries();await receive(wire.SubReadSync);
 const pairCopy={...copy,id:wire.newID(),lid:pair.lid,topic:pair.topic,body:pair.body};
 check(await shown(pairCopy)==="custody","one check while a reader's device waits");
 a.members={list:[{address:"cara/desk",suspended:true}]};
 await a.keepMemberFacts({});await a.syncDeliveries();await receive(wire.SubReadSync);
 check(await shown(pairCopy)==="delivered","two checks once that device is suspended");
 const pin=await p.store.get("pins",a.address),fake=structuredClone(batch);
 fake.deliveries[0].fingerprint=b.fp;
 await assert.rejects(p.admitReadSync({body:JSON.stringify(fake)},{from:a.address},pin));
 const revoked="revoked-device/"+a.address+"/"+a.fp;
 await p.store.write([{s:"kv",k:revoked,v:{address:a.address,fingerprint:a.fp}}]);
 await assert.rejects(p.admitReadSync({body:first.body},{from:a.address},pin));
 check(!await shown(copy),"revoked signer excluded");
}
check(acks.every(x=>x.state==='delivered'),'no carrier was ever receipted as anything but delivered');
// A receipt can be upgraded while the Hub commits the page. Only the
// unchanged rows may disappear, and a legacy response covers just one ID.
{
 const e=new Engine({store:memoryStore(),base:'https://synthetic.invalid',fetch});
 e.featureList=['ack-page1'];
 const fill=async rows=>e.store.write(rows.map(v=>({s:'receipts',k:v.id,v})));
 const rows=Array.from({length:201},()=>({id:wire.newID(),state:'quarantined'}));
 await fill(rows);
 let upgraded,held=true;
 const posts=[];
 e.call=async(method,path,body)=>{
  const ids=[path.slice(13,45),...(body.also||[])];
  posts.push({ids,path,body});
  if(held)throw new HubError(503,'','busy');
  if(!upgraded){upgraded=ids[1];await fill([{id:upgraded,state:'delivered'}]);}
  return {processed:ids};
 };
 await e.flushReceipts();
 check(posts.length===1&&posts[0].ids.length===100&&(await e.store.all('receipts')).length===201,'failed page kept intact');
 held=false;await e.flushReceipts();
 check(!(await e.store.all('receipts')).length&&posts.some(p=>p.body.state==='delivered'&&p.ids.includes(upgraded)),'the newer receipt survived the older page confirmation');
 check(posts.every(p=>p.ids.length<=100&&new Set(p.ids).size===p.ids.length),'bounded receipt pages without duplicates');
 const direct=rows.slice(0,3);await fill(direct);
 const attempts=[];
 e.call=async(method,path,body)=>{attempts.push({path,body});return {id:path.slice(13,45),state:body.state};};
 await e.flushReceipts();
 check(attempts.length===4&&attempts[0].body.also?.length===2&&direct.every(r=>attempts.some(a=>!a.body.also&&a.path.includes(r.id))),'an individual response cannot retire the remaining IDs');
 attempts.length=0;await fill([{...rows[0],state:'delivered',attachments:'keep'},{...rows[1],state:'delivered'}]);
 await e.flushReceipts();
 check(attempts.length===2&&attempts.every(a=>!a.body.also)&&attempts.some(a=>a.path.endsWith('/ack?attachments=keep')),'attachment retention stays individual');
 const mixed=rows.slice(0,100).map((r,i)=>({...r,state:i===1||i===3?'quarantined':'delivered',
   ...(i===2||i===4?{attachments:i===2?'keep':'release'}:{})}));
 await fill(mixed);posts.length=0;
 e.call=async(method,path,body)=>{
  const ids=[path.slice(13,45),...(body.also||[])];
  posts.push({ids,path,body});return {processed:ids};
 };
 await e.flushReceipts();
 check(posts.length===4&&posts.flatMap(p=>p.ids).length===100&&!(await e.store.all('receipts')).length,
   'one page per disposition and two separate attachment instructions, got '+posts.length+' requests');
 check(mixed.every(r=>posts.some(p=>p.ids.includes(r.id)&&p.body.state===r.state&&
   (r.attachments?p.ids.length===1&&p.path.endsWith('?attachments='+r.attachments):!p.path.includes('?')))),
   'every disposition and attachment instruction stayed on its own ID');
 await fill(mixed);
 const send=e.call;
 let confirmed;
 e.call=async(...args)=>{
  if(confirmed)throw new HubError(503,'','second response lost');
  const result=await send(...args);confirmed=new Set(result.processed);return result;
 };
 await e.flushReceipts();
 const pending=await e.store.all('receipts');
 check(confirmed.size+pending.length===mixed.length&&pending.every(r=>!confirmed.has(r.id)),
   'only the confirmed group was retired after a partial failure');
 e.call=send;await e.flushReceipts();
 check(!(await e.store.all('receipts')).length,'remaining dispositions retried');
}
console.log('own sync receipt browser checks',checks);
