// The browser engine keeps up with the daemon's faster reads: a chat list
// without building each chat, changes that name their chat, group_refs=0.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Engine,memoryStore} from '../static/engine.mjs';
import * as wire from '../static/wire.mjs';

const store=memoryStore(),e=new Engine({store,base:'https://synthetic.invalid',fetch:async()=>{throw Error('no network');}});
const device=async(address,label)=>{const keys=await wire.newKeys(),pub=await wire.publicEntry(keys,address);return {keys,address,pub,fp:await wire.fingerprint(pub),roster:await wire.newRoster(keys,address,label)};};
const me=await device('owner/phone','Owner');
e.keys=me.keys;e.address=me.address;e.pub=me.pub;e.fp=me.fp;e.me=await e.personRecord([me.roster],'self',null);
await store.write([{s:'kv',k:'identity',v:{keys:e.keys,address:e.address,fingerprint:e.fp}},{s:'kv',k:'person',v:e.me}]);await e.pinDevices(e.me);
let at=1790000000000,n=0;
const id=()=>(++n).toString(16).padStart(32,'0');
const chats=[];
for(let i=0;i<6;i++){
  const p=await device(`peer${i}/desk`,'Peer '+i),person=await e.personRecord([p.roster],'pinned',null);
  const root=await wire.newRoot(e.keys,{person:e.me.person,roster:e.me.hash,address:e.address,fingerprint:e.fp},{person:person.person,roster:person.hash}),conv=await wire.rootID(root);
  await store.write([{s:'persons',k:person.person,v:person},{s:'pins',k:p.address,v:{address:p.address,json:wire.marshalPublic(p.pub),fingerprint:p.fp,pending:null}},{s:'convs',k:conv,v:{id:conv,root:wire.rootJSON(root),peer:person.person,created:root.created,creator:e.address}}]);
  const turn=(out,fields={})=>{const x=id();return {s:out?'outbox':'inbox',k:x,v:{id:x,lid:id(),conv,kind:'message',body:'turn '+x,at:at+=1000,v:2,...(out?{to:p.address,person:person.person,state:'delivered'}:{from:p.address,fp:p.fp,person:person.person,read:false}),...fields}};};
  const control=(sub,ref,body)=>{const x=id();return {s:'inbox',k:x,v:{id:x,lid:x,conv,control:true,sub,from:p.address,fp:p.fp,person:person.person,ref,body:JSON.stringify(body),at:at+=1000}};};
  const sent=turn(true),kept=turn(false,{read:true}),gone=turn(false),edited=turn(false);
  const foreign=turn(true); // only its own author edits or deletes a message
  await store.write([sent,kept,gone,edited,foreign,control(wire.SubRetraction,{id:gone.v.lid,fingerprint:p.fp},{}),control(wire.SubRevision,{id:edited.v.lid,fingerprint:p.fp},{rev:1,text:'edited words '+i}),
    control(wire.SubRetraction,{id:foreign.v.lid,fingerprint:e.fp},{}),control(wire.SubReaction,{id:sent.v.lid,fingerprint:e.fp},{emoji:'👍',op:'add',n:1}),...(i%2?[turn(false,{attachments:[{name:'plan.pdf',size:3}],body:''})]:[])]);
  chats.push({conv,p,last:i%2?turn:edited});
}
// --- the chat list says what each open chat says
const views=new Map();for(const c of chats)views.set(c.conv,await e.dm(c.conv));
const real={all:store.all,byConv:store.byConv,dm:e.dm},reads={};
store.all=s=>{reads[s]=(reads[s]||0)+1;return real.all(s);};store.byConv=(s,c)=>{reads['byConv/'+s]=(reads['byConv/'+s]||0)+1;return real.byConv(s,c);};
e.dm=async()=>{throw Error('the chat list built a whole chat');};
const list=await e.overview(false);
e.dm=real.dm;store.all=real.all;store.byConv=real.byConv;
for(const {conv} of chats){
  const open=views.get(conv),row=list.dms.find(d=>d.id===conv),last=open.messages.at(-1);
  assert.equal(row.unread,open.messages.filter(m=>m.unread&&!m.deleted).length,'the list counts what the open chat shows unread');
  assert.equal(row.count,open.messages.length);
  assert.equal(row.last,last.deleted?'Message deleted':last.edited?last.text:last.attachments.length?'📎 plan.pdf':last.body,'the list shows the open chat\'s last words');
  assert(open.messages.some(m=>m.deleted)&&open.messages.some(m=>m.edited),'the fixture deletes and edits');
}
assert.equal(list.unread_total,list.dms.reduce((t,d)=>t+d.unread,0));
assert(list.unread_total>0);
assert.deepEqual((await e.api('/api/unread')).rows.map(r=>r.id).sort(),[...views.values()].flatMap(v=>v.messages.filter(m=>m.unread&&!m.deleted).map(m=>m.id)).sort(),'review lists exactly the unread turns');
assert(reads.inbox===1&&reads.outbox===1&&!reads['byConv/inbox']&&!reads['byConv/outbox'],'every chat\'s messages are read once for the list, never per chat: '+JSON.stringify(reads));

// --- a change names its chat; any doubt reads everything again
const told=[];e.listen((seq,keys)=>told.push(keys));
const [a,b]=chats.map(c=>c.conv);
e.changed(false,a);assert.deepEqual(told.pop(),['c:'+a]);
e.changed();assert.equal(told.pop(),undefined,'a broad change names no chat');
e.changed(true,a);assert.deepEqual(told.pop(),['c:'+a],'the first arrival is told at once');
e.changed(true,a);e.changed(true,b);e.changed(true,b);assert.equal(told.length,0,'a burst waits');
e.changed(false,a);assert.deepEqual(told.pop().sort(),['c:'+a,'c:'+b].sort(),'a burst names every chat it touched');
e.changed(true,a);e.changed(true);e.changed(false,b);assert.equal(told.pop(),undefined,'one broad change in a burst widens it');
e.changed(false,b);assert.deepEqual(told.pop(),['c:'+b],'and only that burst');
const open=await e.api('/api/dm?id='+a);
assert.deepEqual(open.scope,['c:'+a],'an open chat says which keys it shows');
assert(Number.isSafeInteger(open.seq)&&open.messages.length>0);
// real paths: a sent copy's receipt belongs to its chat
const row=(await store.byConv('outbox',a)).find(r=>!r.control);await store.write([{s:'outbox',k:row.id,v:{...row,state:'custody'}}]);
assert.equal(e.burst.timer,null,'the local flush cancels the pending arrival timer');
e.burst.told=-Infinity; // idle again, before a new receipt burst
told.length=0;
await e.dispatch('receipt',JSON.stringify({id:row.id,state:'delivered',seq:1}));
assert.deepEqual(told.pop(),['c:'+a],'a receipt touches its own chat');
await e.dispatch('receipt',JSON.stringify({id:'f'.repeat(32),state:'delivered',seq:2}));e.tell();
assert.equal(told.pop(),undefined,'a receipt of nothing kept here names no chat');
// the two browser transports pass them on
for(const [file,seam] of [['loader.js','browser.listen((seq, keys) =>'],['workspaces.mjs','entry.engine.listen((seq,keys)=>']])assert(readFileSync(new URL('../static/'+file,import.meta.url),'utf8').includes(seam),file+' passes the keys on');

// --- group_refs=0 leaves out the content hashes, and only them
const group='d'.repeat(64),realm='3'.repeat(32),members=[{person:e.me.person,roster:e.me.hash}];
const groupRoot={v:wire.GroupRootVersion,kind:'group',realm,nonce:'4'.repeat(32),created:1,title:'Team',creator:{person:e.me.person,roster:e.me.hash,address:e.address,fingerprint:e.fp},members,admins:[e.me.person]};
const state={v:1,conv:group,realm,seq:0,prev:'',title:'Team',actor:e.me.person,actor_roster:e.me.hash,by:e.fp,members:members.map(m=>({...m,admin:true,admission:{conv:group,realm,person:m.person,roster:m.roster,seq:0,prev:'',by:e.fp}}))};
const gid=id();await store.write([{s:'kv',k:'group/'+group,v:{root:JSON.stringify(groupRoot),context:JSON.stringify({root:groupRoot,state}),records:[]}},{s:'outbox',k:gid,v:{id:gid,lid:id(),conv:group,kind:'message',body:'hi team',at:at+=1000,v:2,to:'peer0/desk',person:chats[0].p.roster.person,state:'delivered'}}]);
Object.assign(e,{groupCurrentState:async()=>({root:groupRoot,state}),groupPeople:async()=>[{person:e.me.person,label:'You'}],groupAdminsGone:async()=>false,conversationResources:async()=>({links:[],rev:0,writer:'',lid:''})});
const participations=e.participationsOf;e.participationsOf=async()=>[];
const full=await e.api('/api/dm?id='+group),light=await e.api('/api/dm?id='+group+'&group_refs=0');
const sent=v=>v.messages.find(m=>m.id===gid);
assert(wire.validHash(sent(full).group_ref?.hash),'an invitation sheet gets each message\'s reference');
assert.equal(sent(light).group_ref,undefined);
assert.equal(sent(light).body,'hi team');
delete sent(full).group_ref;const bare=v=>JSON.parse(JSON.stringify({...v,seq:0}));
assert.deepEqual(bare(light),bare(full),'nothing else differs');
assert.deepEqual(light.scope,['c:'+group]);
e.participationsOf=participations;
e.stop();console.log('PASS light chat list, scoped changes and group_refs');
