// MEL-952 follow-up: a page opened again reads its first messages while the
// relay's version answer, which names the workspace realm, is still on its
// way. A real stream over the phone's saved store: group rows of that batch
// wait for the realm and then show once; a real refusal stays a refusal.
import * as wire from '../static/wire.mjs';
import {Engine} from '../static/engine.mjs';
import {world,check,checks,id} from './human_engine_check.mjs';

const realm='f'.repeat(32),features=['env2','env3','person2','caps','notify1'],version=r=>new Response(JSON.stringify({features,realm_id:r}));
const names=[wire.CapEnv2,wire.CapPerson,wire.CapControl,wire.CapAgentIdentity,wire.CapExternalParticipation,wire.CapHumanParticipation,wire.CapGroupHumanParticipation,wire.CapGroupInvitationControl,wire.CapGroup,wire.CapRoom,wire.CapGuestAgent,wire.CapTopicParticipation,wire.CapConversationAudience,wire.CapTopicContext];
let clock=1790000000123;
const w=await world(),{alice:a,bob:b,carol:host,mallory:gone,agent}=w,phone=await w.sibling(a,'alice/phone',true);
for(const e of w.users){
  e.now=()=>clock;e.realm=realm;e.featureList=null;
  const base=e.fetch;e.fetch=async(u,o)=>new URL(u).pathname==='/v1/version'?version(realm):base(u,o);
  await w.caps(e,names);
}
const {records}=await (await a.fetch('https://synthetic.invalid/v1/persons/'+a.me.person+'/chain?after=-1')).json(),steps=await Promise.all(records.map(r=>wire.parseRoster(r)));
for(const e of [b,host,gone]){const n=await e.personRecord(steps,'pinned',await e.store.get('persons',a.me.person));await e.store.write([{s:'persons',k:n.person,v:n}]);await e.pinDevices(n);}

// Everyone but a phone that is away receives what the engines sealed.
const got=new Set();let away=false;
const settle=async()=>{
  for(let i=0;i<4;i++)for(const e of [a,b,host,gone,...(away?[]:[phone])]){await w.drain(e,env=>!got.has(env.id)&&got.add(env.id));await e.retryHeld();if(e.recoveringGroups)await e.recoveringGroups;await e.recoverGroupIntents();}
  if(away)for(const s of w.users)for(const r of await s.store.all('outbox'))if(r.to===phone.address&&['queued','waiting'].includes(r.state))await s.post(r);
};
const step=async f=>{clock+=7000;const r=await f();await settle();return r;};
const group=async(title,people)=>{
  const conv=await step(()=>a.createGroup(title));
  for(const p of people){const invited=await step(()=>a.inviteGroup({conv,person:p.me.person}));await step(()=>p.decideGroup({id:invited.id,accept:true}));}
  return conv;
};
const chat=async(e,conv)=>await e.groupRecord(conv)||await e.store.get('convs',conv);
const say=(e,conv,body)=>step(()=>e.sendDM({conv,body}));
const invite=async conv=>{
  const {pid}=await step(()=>a.inviteAgent({conv,host:host.address,agent_id:agent.id}));
  await step(async()=>{const {info}=await host.agentConv(pid);await host.sendExternal(await chat(host,conv),{kind:'message',sub:'event',pid,body:wire.eventJSON(await wire.signEvent(host.keys,{conv,pid,type:'accept',prev:info.invite,ts:Math.floor(clock/1000),author:host.author()}))},info);});
  return pid;
};
// This engine supplies the native host's signer; browsers never run a model.
const answer=(conv,pid,asked,body)=>step(async()=>{
  const row=(await b.store.all('outbox')).find(r=>r.lid===asked.lid&&r.to===host.address),{to:_,...req}=await wire.open(row.envelope,host.keys,host.address,b.pub);
  await host.store.write([{s:'held',k:req.id,v:undefined},{s:'inbox',k:req.id,v:{...req,fp:b.fp,at:clock,state:'answered'}},{s:'lids',k:b.fp+'/'+req.lid,v:{id:req.id,conv,hash:await wire.groupHistoryContentHash(conv,req)}}]);
  const human={...req.human};delete human.author_pid;
  await host.sendExternal(await chat(host,conv),{kind:'answer',agent_id:agent.id,pid,reply_to:asked.lid,body,human},(await host.agentConv(pid)).info);
});

// Before the page closes: a group without an agent, one with an agent whose
// first participation ended, and a member who was removed.
await step(()=>a.sendDM({conv:w.conv,body:'dm before'}));
const plain=await group('Plain',[b,gone]),room=await group('Room',[b]);
const earlier=await say(b,plain,'earlier');const removedTurn=await say(gone,plain,'by a member');
await step(()=>a.manageGroup({conv:plain,action:'remove',person:gone.me.person}));
const ended=await invite(room),old=await step(()=>b.askAgent({pid:ended,body:'old question'}));await answer(room,ended,old,'old answer');
await step(()=>a.dismissAgent(ended));const pid=await invite(room);
const shown=async(e,conv)=>(await e.convMessages(conv,await e.store.all('inbox'),await e.store.all('outbox'))).filter(m=>!m.sub&&!m.control).map(m=>m.body).sort();
check(JSON.stringify(await shown(phone,plain))===JSON.stringify(['by a member','earlier']),'the phone holds the group before it closes, got '+await shown(phone,plain));
check((await phone.agentConv(ended)).info.state==='dismissed'&&(await phone.agentConv(pid)).info.state==='active','the phone knows the ended and the active participation');
check((await phone.store.all('held')).length===0,'nothing is held before it closes');

// While it is closed.
const mine=async()=>{const out=[];for(const raw of w.posts){const env=wire.parseEnvelope(raw);if(env.to===phone.address)out.push({raw,env,n:await wire.open(raw,phone.keys,phone.address,w.users.find(u=>u.address===env.from).pub)});}return out;};
const before=new Set((await mine()).map(m=>m.env.id));away=true;
await say(b,plain,'plain turn');await say(b,room,'turn with an audience');await say(a,room,'from our computer');
const told=await say(b,plain,'only by history');
await step(async()=>{const row=(await b.store.all('inbox')).find(m=>m.conv===plain&&m.lid===removedTurn.lid)||null;check(!!row,'bob keeps that turn');const own=(await b.store.all('outbox')).find(m=>m.lid===earlier.lid);await b.messageControl('react',{conv:plain,id:own.id,dir:'out',emoji:'👍'});});
const asked=await step(()=>b.askAgent({pid,body:'question'}));await answer(room,pid,asked,'its answer');
const fresh=await group('Fresh',[b]);await say(b,fresh,'first in a new group');
await say(b,w.conv,'direct message');
const dev=a.me.devices.find(d=>d.address===phone.address),source=(await a.store.all('inbox')).find(m=>m.lid===told.lid),copy=await a.historyCopy(dev,await chat(a,plain),a.itemOf(source,false));
await a.store.write([{s:'outbox',k:copy.id,v:{...copy,recipient_fp:dev.fingerprint}}]);await settle();
const all=(await mine()).filter(m=>!before.has(m.env.id)),batch=all.filter(m=>m.n.lid!==told.lid);

// Real refusals, sealed by the devices that would send them.
const forge=async(sender,n,fields)=>{const {to:_,from:__,...rest}=n,env={...rest,id:id(),lid:id(),ts:Math.floor(clock/1000),from:sender.address,to:phone.address,...fields},raw=await wire.seal(env,sender.keys,phone.pub);return {raw,env:wire.parseEnvelope(raw),n:env};};
const all0=await mine(),turn=batch.find(m=>m.n.body==='plain turn').n,question=batch.find(m=>m.n.kind==='question').n,oldAnswer=all0.find(m=>m.n.body==='old answer').n,carrier=batch.find(m=>m.n.sub===wire.SubGroupProof).n;
const strange=await wire.signGroupRoot(a.keys,{...wire.parseGroupRoot(carrier.root),sig:undefined,realm:'e'.repeat(32),nonce:id()});
const refused=[
  ['a removed member',await forge(gone,turn,{body:'refused: removed',fan:undefined})],
  ['a person never listed',await forge(host,turn,{body:'refused: stranger',fan:undefined})],
  ['a wrong epoch',await forge(b,question,{body:'refused: epoch',target:{...question.target,group_admission:'e'.repeat(64)}})],
  ['an ended agent',await forge(host,oldAnswer,{body:'refused: ended'})],
  ['a group of another realm',await forge(a,carrier,{conv:await wire.rootID(strange),root:wire.rootJSON(strange)})],
];
const kinds=[
  ['a plain turn',m=>m.n.body==='plain turn'],['a turn with an audience',m=>m.n.body==='turn with an audience'&&m.n.human&&!m.n.pid],
  ['our own computer\'s turn',m=>m.n.body==='from our computer'&&m.n.replica],['a history copy',m=>m.n.sub==='history'],
  ['a reaction',m=>m.n.sub===wire.SubReaction],['a question',m=>m.n.kind==='question'],['an answer',m=>m.n.kind==='answer'],
  ['a group carrier',m=>m.n.sub===wire.SubGroupProof],['a new group\'s first turn',m=>m.n.body==='first in a new group'],
];
for(const [what,is] of kinds)check(batch.some(is),'the batch holds '+what);
const direct=batch.find(m=>m.n.body==='direct message');check(!!direct,'the batch holds a direct message');

// open is the page opened again: a new engine over the saved store, whose
// stream brings rows at once. The version answer comes when told to.
const until=async(f,what)=>{for(let i=0;i<400;i++){if(await f())return;await new Promise(r=>setTimeout(r,10));}check(false,'timed out: '+what);};
const holds=[];
const open=async(rows,{stated=realm,engine=null,slow=true}={})=>{
  let release,stream,asks=0;const gate=slow?new Promise(r=>release=r):Promise.resolve(),e=engine||new Engine({store:phone.store,base:phone.base,now:()=>clock,fetch:null});
  e.fetch=async(u,o)=>{const p=new URL(u).pathname;if(p==='/v1/version'){asks++;await gate;return stated===null||stated===403?new Response('{}',{status:stated||503}):stated==='portal'?new Response('<html>sign in</html>'):typeof stated==='object'?new Response(JSON.stringify(stated)):version(stated);}
    if(p==='/v1/stream')return new Response(new ReadableStream({start(c){stream=c;c.enqueue(new TextEncoder().encode(rows.map(m=>'event: message\ndata: '+m.raw+'\n\n').join('')));}}));
    return phone.fetch(u,o);};
  if(!engine){e.fixtureStoreName=phone.fixtureStoreName;e.pub=phone.pub;const hold=e.hold.bind(e);e.hold=(env,data,reason,why,...rest)=>{holds.push({id:env.id,reason,why});return hold(env,data,reason,why,...rest);};await e.load();}
  let read=0;const receive=e.receiveStreamMessage.bind(e);e.receiveStreamMessage=(data,retry,pass)=>receive(data,retry,pass).finally(()=>{if(!retry)read++;});
  e.running=true;const run=e.streamOnce();
  await until(()=>read>=rows.length,'the first batch is read');
  return {e,state:r=>{stated=r;},beat:()=>stream.enqueue(new TextEncoder().encode('event: ping\ndata: {}\n\n')),asks:()=>asks,answer:()=>release?.(),close:async()=>{stream.close();await run;e.receiveStreamMessage=receive;}};
};
const settled=async e=>{for(let i=0;i<4;i++){await e.retryPendingReceives();await e.retryHeld();await new Promise(r=>setTimeout(r,55));}};
const why=m=>holds.filter(h=>h.id===m.env.id).map(h=>h.reason+': '+h.why).join(' | ');
const newest=[...batch,...refused.map(r=>r[1])].reverse();

const page=await open(newest),e=page.e;
check(!!await e.store.get('inbox',direct.env.id),'a direct message does not wait for the version answer');
for(const [what,is] of kinds)for(const m of batch.filter(is))check(!await e.store.get('held',m.env.id),what+' in the first batch is not refused, got '+why(m));
check(holds.length===0,'nothing is refused before the realm is known, got '+holds.map(h=>h.why));
for(const m of newest)if(m.n.root?JSON.parse(m.n.root).kind==='group':m.n.conv)check(!!await e.store.get('kv','receive-pending/'+m.env.id),'it waits, unreceipted: '+(m.n.sub||m.n.kind));
page.answer();await until(()=>e.realm===realm,'the version answer');await settled(e);
const cause={'a removed member':'Sender is not a current group device.','a person never listed':'Sender is not a current group device.','a wrong epoch':'Group requester admission changed.','an ended agent':'Assistant output is not from its exact active host.','a group of another realm':'group carrier exact key/realm differs'};
for(const [what,m] of refused)check(why(m)==='invalid: '+cause[what],what+' is refused by its own check, got '+why(m));
const once=async when=>{
  check(JSON.stringify(await shown(e,plain))===JSON.stringify(['by a member','earlier','only by history','plain turn']),when+': the plain group, got '+JSON.stringify(await shown(e,plain)));
  check(JSON.stringify(await shown(e,room))===JSON.stringify(['from our computer','its answer','old answer','old question','question','turn with an audience']),when+': the agent group, got '+JSON.stringify(await shown(e,room)));
  check(JSON.stringify(await shown(e,fresh))===JSON.stringify(['first in a new group']),when+': the new group, got '+JSON.stringify(await shown(e,fresh)));
  check((await e.store.all('inbox')).filter(m=>m.control&&m.sub===wire.SubReaction).length===1,when+': one reaction');
  for(const [what,m] of refused)check((await e.store.get('held',m.env.id))?.reason==='invalid',when+': '+what+' stays refused, got '+(why(m)||'no hold'));
  check((await e.store.all('held')).length===refused.length,when+': nothing else is held, got '+(await e.store.all('held')).map(h=>h.reason+'/'+h.detail_code));
  check((await e.store.prefix('kv','receive-pending/')).length===0,when+': nothing is left waiting');
};
await once('the realm is known');
check(page.asks()<=3,'the version is not asked per message, got '+page.asks());
await page.close();

// The same page connects again: it knows the realm, and redelivery adds nothing.
const again=await open(newest,{engine:e});check(!!e.realm,'a page that stayed open keeps the realm');
again.answer();await settled(e);await once('redelivered');await again.close();

// A relay that states another realm, or none, still gets the group refused.
for(const [stated,what] of [['e'.repeat(32),'another realm'],['','no realm']]){
  const row=await forge(b,turn,{body:'refused: '+what,ts:Math.floor(clock/1000)}),p=await open([row],{stated});
  p.answer();await until(()=>p.e.realm===stated,'the version answer');await settled(p.e);
  check((await p.e.store.get('held',row.env.id))?.reason==='invalid','a relay stating '+what+' has the group refused, got '+(why(row)||'no hold'));
  await p.close();
}

// No version answer at all: the same shape of row waits, with no receipt, and
// the next opening that gets one shows it.
const late=await forge(b,turn,{body:'after a failed answer'}),none=await open([late],{stated:null});
none.answer();await settled(none.e);
check(!await none.e.store.get('held',late.env.id)&&!await none.e.store.get('receipts',late.env.id)&&!!await none.e.store.get('kv','receive-pending/'+late.env.id),'a failed version answer keeps the row waiting, got '+why(late));
await none.close();

// A failing or unreadable answer costs one lookup per pass, not one per row,
// and never uses up a row's tries: the same page shows them, newest last, at
// the next heartbeat after the real answer.
for(const [what,stated] of [['503',null],['403',403],['HTML','portal'],['a list',[]],['a numeric realm',{version:'dev',realm_id:42}]]){
  const rows=[];for(let i=0;i<8;i++){clock+=1000;rows.push(await forge(b,turn,{body:what+' '+i}));}
  const p=await open([...rows].reverse(),{stated,slow:false});
  // Queued sends ask for the version too, and fail for good on any other error.
  if(stated!==403){const e=await p.e.features().catch(e=>e);check([0,503].includes(e.status),'the lookup itself can be tried again after '+what+', got '+e);}
  await p.e.retryPendingReceives();const asked=p.asks();
  for(let i=0;i<5;i++)await p.e.retryPendingReceives();
  check(p.asks()-asked<=5,'one lookup per pass while the answer is '+what+', got '+(p.asks()-asked));
  for(const m of rows)check(!await p.e.store.get('held',m.env.id)&&!!await p.e.store.get('kv','receive-pending/'+m.env.id),'it still waits while the answer is '+what+', got '+why(m));
  // Outside a retry pass nothing reuses an earlier failure.
  for(let i=0;i<2;i++){const n=p.asks();await p.e.onMessage(rows[0].raw).catch(()=>{});check(p.asks()>n,'a row admitted outside a pass asks for itself while the answer is '+what);}
  p.state(realm);p.beat();
  await until(async()=>(await p.e.store.prefix('kv','receive-pending/')).length===0,'the heartbeat admits what waited after '+what);
  const order=(await p.e.convMessages(plain,await p.e.store.all('inbox'),await p.e.store.all('outbox'))).map(m=>m.body).filter(v=>v?.startsWith(what+' '));
  check(order.join()===rows.map(m=>m.n.body).join(),'they show in sent order, got '+order);
  await p.close();
}
const next=await open([]);next.answer();await until(()=>next.e.realm===realm,'the version answer');await settled(next.e);
check((await shown(next.e,plain)).filter(v=>v==='after a failed answer').length===1,'the next opening shows it once, got '+(why(late)||await shown(next.e,plain)));
await next.close();
console.log(JSON.stringify({ok:true,checks}));
process.exit(0);
