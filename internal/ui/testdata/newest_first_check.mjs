// MEL-952: a relay replays newest first, so a turn can reach this device
// before the invitation and consent it names. Missing evidence waits and then
// shows the exact turn once; a refusal stays a refusal. Signed synthetic loop:
// every copy below is sealed by its sending engine unless a case forges one.
import * as wire from '../static/wire.mjs';
import {Engine} from '../static/engine.mjs';
import {world,check,checks,id} from './human_engine_check.mjs';

const names=[wire.CapEnv2,wire.CapPerson,wire.CapAgentIdentity,wire.CapExternalParticipation,wire.CapHumanParticipation,wire.CapGroupHumanParticipation,wire.CapGroupInvitationControl,wire.CapGroup,wire.CapRoom,wire.CapGuestAgent,wire.CapTopicParticipation,wire.CapConversationAudience,wire.CapTopicContext,wire.CapControl];
let clock=1790000000123;
const setup=async group=>{
  const w=await world(),{alice:a,bob:b,carol:host,agent}=w;let phone=await w.sibling(a,'alice/phone',true);
  for(const e of w.users){
    e.now=()=>clock;e.realm='f'.repeat(32);e.featureList=null;
    const base=e.fetch;e.fetch=async(u,o)=>new URL(u).pathname==='/v1/version'?new Response(JSON.stringify({features:['env2','env3','person2','caps','notify1'],realm_id:'f'.repeat(32)})):base(u,o);
    await w.caps(e,names);
  }
  // The others learn the phone from alice's signed person record.
  const {records}=await (await a.fetch('https://synthetic.invalid/v1/persons/'+a.me.person+'/chain?after=-1')).json(),steps=await Promise.all(records.map(r=>wire.parseRoster(r)));
  for(const e of [b,host]){const n=await e.personRecord(steps,'pinned',await e.store.get('persons',a.me.person));await e.store.write([{s:'persons',k:n.person,v:n}]);await e.pinDevices(n);}
  // Each engine receives a post once after setup; what waits is its own retry.
  const got=new Set();let once=false;
  const settle=async()=>{for(let i=0;i<3;i++)for(const e of [a,b,host]){await w.drain(e,env=>!once||!got.has(env.id)&&got.add(env.id));await e.retryHeld();}};
  let conv=w.conv;
  if(group){
    conv=await a.createGroup('Loop');
    const invited=await a.inviteGroup({conv,person:b.me.person});await w.drain(b);await b.decideGroup({id:invited.id,accept:true});await w.drain(a);
    if(a.recoveringGroups)await a.recoveringGroups;await a.recoverGroupIntents();
  } else await a.sendDM({conv,body:'hello'});
  await settle();await w.drain(phone);await phone.retryHeld();await w.drain(phone);await settle();
  once=true;const seen=new Set();
  // take: the copies the engines have sealed for the phone since the last look.
  const take=async()=>{
    for(const s of w.users)for(const r of await s.store.all('outbox'))if(r.to===phone.address&&['queued','waiting'].includes(r.state))await s.post(r);
    const out=[];
    for(const raw of w.posts){const env=wire.parseEnvelope(raw);if(env.to!==phone.address||seen.has(env.id))continue;seen.add(env.id);
      const n=await wire.open(raw,phone.keys,phone.address,w.users.find(u=>u.address===env.from).pub);out.push({raw,env,n,event:n.sub==='event'?wire.parseEvent(n.body):null});}
    return out;
  };
  await take();
  const chat=async e=>await e.groupRecord(conv)||await e.store.get('convs',conv);
  const step=async f=>{clock+=7000;const r=await f();await settle();return r;};
  const invite=()=>step(async()=>(await a.inviteAgent({conv,host:host.address,agent_id:agent.id})).pid);
  const accept=pid=>step(async()=>{const info=(await host.agentConv(pid)).info;await host.sendExternal(await chat(host),{kind:'message',sub:'event',pid,body:wire.eventJSON(await wire.signEvent(host.keys,{conv,pid,type:'accept',prev:info.invite,ts:Math.floor(clock/1000),author:host.author()}))},info);});
  const ask=(e,pid,body)=>step(()=>e.askAgent({pid,body}));
  // This engine supplies the native host's signer; browsers never run a model.
  const answer=(from,pid,asked,body)=>step(async()=>{
    const row=(await from.store.all('outbox')).find(r=>r.lid===asked.lid&&r.to===host.address),{to:_,...req}=await wire.open(row.envelope,host.keys,host.address,from.pub);
    await host.store.write([{s:'held',k:req.id,v:undefined},{s:'inbox',k:req.id,v:{...req,fp:from.fp,at:clock,state:'answered'}},{s:'lids',k:from.fp+'/'+req.lid,v:{id:req.id,conv,hash:await wire.groupHistoryContentHash(conv,req)}}]);
    const human=req.human?{...req.human}:null;if(human)delete human.author_pid;
    if(!human) { // a DM's outside helper answers each device of its two people
      const lid=id();for(const e of [a,b,phone])w.posts.push(await w.from(host,e,{kind:'answer',agent_id:agent.id,pid,reply_to:asked.lid,body,lid,ts:Math.floor(clock/1000)}));
      return;
    }
    await host.sendExternal(await chat(host),{kind:'answer',agent_id:agent.id,pid,reply_to:asked.lid,body,...(human?{human}:{})},(await host.agentConv(pid)).info);
  });
  const deliver=async list=>{for(const m of list){clock+=50;await phone.onMessage(m.raw);await phone.retryHeld();}};
  // history: what our own computer discloses to this phone about one helper.
  const history=async (pid,events=false)=>{
    const dev=a.me.devices.find(d=>d.address===phone.address),mine=[...await a.store.all('inbox'),...await a.store.all('outbox')].filter((m,i,all)=>m.conv===conv&&(events?m.sub==='event':!m.sub)&&!m.control&&m.pid===pid&&all.findIndex(o=>o.lid===m.lid)===i);
    for(const m of mine){const r=await a.historyCopy(dev,await chat(a),a.itemOf(m,!!m.to));await a.store.write([{s:'outbox',k:r.id,v:{...r,recipient_fp:dev.fingerprint}}]);}
    return (await take()).filter(m=>m.n.sub==='history');
  };
  // settled: every un-awaited look the engine started is over too.
  const settled=async()=>{for(let i=0;i<3;i++){await phone.retryHeld();await phone.retryPendingReceives();await new Promise(r=>setTimeout(r,55));}};
  const shown=async()=>(await phone.convMessages(conv,await phone.store.all('inbox'),await phone.store.all('outbox'))).filter(m=>!m.sub&&m.body!=='hello');
  const state=async()=>(await phone.agentConv(pid).catch(()=>({info:{state:'none'}}))).info.state;
  const held=async m=>(await phone.store.get('held',m.env.id))?.reason||'';
  // reopen: the saved store under a new engine, as when the app starts again.
  const reopen=async()=>{
    const e=new Engine({store:phone.store,base:phone.base,fetch:phone.fetch,now:()=>clock});e.fixtureStoreName=phone.fixtureStoreName;e.realm=phone.realm;e.pub=phone.pub;
    await e.load();w.users[w.users.indexOf(phone)]=e;phone=e;await e.retryHeld();
  };
  const alerts=async()=>(await phone.notifySenders(await phone.notifyState())).some(s=>s.address===host.address&&s.fingerprint===host.fp);
  let pid='';
  return {w,a,b,host,agent,phone,conv,chat,take,history,invite,accept,ask,answer,deliver,settled,shown,held,settle,step,state,reopen,alerts,use:v=>pid=v};
};

for(const group of [true,false]) {
  const where=group?'group: ':'DM: ',x=await setup(group),{w,a,b,host,agent,phone,conv}=x;
  // 1. A recoverable dependency.
  const pid=x.use(await x.invite());await x.accept(pid);
  const asked=await x.ask(a,pid,'our question');await x.answer(a,pid,asked,'its answer');
  const other=await x.ask(b,pid,'their question');await x.answer(b,pid,other,'their answer');
  const copies=await x.take(),turns=copies.filter(m=>!m.n.sub),events=copies.filter(m=>m.event),want=['our question','its answer','their question','their answer'];
  check(turns.length===4&&events.some(m=>m.event.type==='accept'),where+'the engines sealed every turn and the consent for the phone, got '+copies.map(m=>m.n.kind+'/'+(m.event?.type||'')));
  await x.deliver([...turns].reverse());
  const early=await Promise.all(turns.map(x.held));
  check((await x.shown()).length===0,where+'nothing shows before its invitation is verified here');
  check(early.every(r=>r==='proof_pending'),where+'a turn before its invitation waits, got '+early);
  await x.deliver(events.filter(m=>m.event.type!=='accept').reverse());
  check((await x.shown()).length===0,where+'nor before the consent');
  check(!await x.alerts(),where+'an agent whose consent has not come may not alert this phone');
  await x.reopen();
  check((await x.shown()).length===0&&(await Promise.all(turns.map(x.held))).every(r=>r==='proof_pending'),where+'reopening keeps what waits');
  await x.deliver(events.filter(m=>m.event.type==='accept'));await x.settled();
  const once=async when=>{
    const rows=await x.shown(),lids=turns.map(m=>m.n.lid).sort();
    check(JSON.stringify(rows.map(m=>m.body))===JSON.stringify(want),where+when+': each exact turn once in signed order, got '+JSON.stringify(rows.map(m=>m.body)));
    check(JSON.stringify(rows.map(m=>m.lid).sort())===JSON.stringify(lids),where+when+': the same logical messages');
  };
  await once('evidence came');
  check(await x.alerts(),where+'its active agent may alert this phone');
  await x.reopen();await x.settled();await once('reopened');
  check((await phone.store.all('held')).length===0,where+'no notice stays behind');
  // 2. The same logical turns again: redelivery and our own computer's history.
  await x.deliver(turns);await x.settled();await once('redelivered');
  const history=await x.history(pid);check(history.length>=4,where+'our computer sealed its history, got '+history.length);
  await x.deliver(history);await x.settled();await once('history came');
  // 3. Nothing runs again: this device keeps inert copies and asks nobody.
  check((await phone.store.all('inbox')).every(m=>!['conv_held','held','agent_waiting','running'].includes(m.state)),where+'no copy here is a job');
  check(!(await phone.store.all('outbox')).some(m=>['question','task'].includes(m.kind)),where+'the phone asked nothing');
  for(const q of [asked,other])check([...await host.store.all('inbox'),...await host.store.all('held')].filter(m=>m.lid===q.lid).length===1,where+'the host has one executable request');

  // 4. An end that comes before the consent it follows waits and then counts.
  await x.step(()=>a.dismissAgent(pid));await x.deliver(await x.take());await x.settled();check(await x.state()==='dismissed',where+'the first helper ended here');
  const ended=x.use(await x.invite());await x.accept(ended);
  const last=await x.ask(a,ended,'before the end');await x.answer(a,ended,last,'answer before the end');
  const before=await x.take();
  await x.step(()=>a.dismissAgent(ended));const ends=(await x.take()).filter(m=>m.event?.type==='dismiss'&&m.n.pid===ended);
  check(ends.length>0,where+'the end reached the phone queue');
  // A group holds that end; a DM stores it uncounted.
  await x.deliver([...ends,...before.filter(m=>m.event&&m.event.type!=='accept').reverse()]);
  check(await x.state()==='invited'&&(await Promise.all(ends.map(x.held))).every(r=>r===(group?'proof_pending':'')),where+'an end before its consent waits, got '+await x.state()+' '+await Promise.all(ends.map(x.held)));
  await x.deliver(before.filter(m=>m.event?.type==='accept'));await x.settled();
  check(await x.state()==='dismissed',where+'the end counts once its consent is here, got '+await x.state());
  check((await phone.store.all('held')).every(h=>!ends.some(m=>m.env.id===h.id)),where+'the end leaves no notice');
  check(!await x.alerts(),where+'an ended agent may not alert this phone');

  // 5. Genuine refusals stay refused, whatever comes later.
  const turn=before.find(m=>m.n.kind==='answer'),question=before.find(m=>m.n.kind==='question'&&!m.n.sub);
  const forge=async(sender,n,fields)=>{const {to:_,from:__,...rest}=n,env={...rest,id:id(),lid:id(),ts:Math.floor(clock/1000),from:sender.address,to:phone.address,...fields},raw=await wire.seal(env,sender.keys,phone.pub);return {raw,env:wire.parseEnvelope(raw),n:env};};
  const shownBefore=(await x.shown()).length;
  const refused=[
    ['output after the end',await forge(host,turn.n,{body:'refused: after the end'})],
    ['output dated before the end',await forge(host,turn.n,{body:'refused: backdated',ts:turn.n.ts})],
    ['a request to the ended helper',await forge(a,question.n,{body:'refused: ended'})],
  ];
  await x.deliver(refused.map(r=>r[1]));await x.settled();
  // A fresh invitation of the same helper is new evidence; it revives nothing.
  const again=x.use(await x.invite());await x.accept(again);
  const live=await x.ask(a,again,'asked again');await x.answer(a,again,live,'answered again');
  const fresh=await x.take(),q=fresh.find(m=>m.n.kind==='question'),r=fresh.find(m=>m.n.kind==='answer');
  await x.deliver(fresh);await x.settled();check(await x.state()==='active',where+'the helper is invited again');
  refused.push(
    ['output by another host',await forge(b,r.n,{body:'refused: wrong host'})],
    ['request to another agent',await forge(a,q.n,{body:'refused: wrong agent',target:{...q.n.target,agent_id:'9'.repeat(32)}})],
    ['an unlisted person',await forge(w.mallory,q.n,{body:'refused: stranger'})]);
  await x.deliver(refused.slice(3).map(r=>r[1]));await x.settled();
  for(const [what,m] of refused){const reason=await x.held(m);check(reason==='invalid',where+what+' is refused for good, got '+(reason||'admitted'));}
  // An invitation that never comes shows nothing either.
  const orphan=await forge(a,q.n,{body:'refused: unknown participation',pid:id()});
  await x.deliver([orphan]);await x.settled();
  check(await x.held(orphan)==='proof_pending',where+'an unknown participation keeps waiting');
  const rows=await x.shown();
  check(!rows.some(m=>/^refused/.test(m.body))&&rows.length===shownBefore+2,where+'no refused turn shows, got '+JSON.stringify(rows.map(m=>m.body)));

  // 6. A helper invited, used and ended while this phone was away: the end,
  // the turns, the consent, then the invitation. The end always wins. A live
  // turn read after it is refused, as its date is only the sender's claim, so
  // which of them show depends on the retry order; our own computer's history
  // then shows each one once.
  await x.step(()=>a.dismissAgent(again));await x.deliver(await x.take());await x.settled();
  const store=phone.store,after=store.after.bind(store);
  for(const endFirst of [true,false]) {
    const when=where+(endFirst?'the end is read first: ':'the turns are read first: '),gone=x.use(await x.invite());await x.accept(gone);
    const mark=(await x.shown()).length,said=[endFirst+' our question',endFirst+' its answer',endFirst+' their question',endFirst+' their answer'];
    const one=await x.ask(a,gone,said[0]);await x.answer(a,gone,one,said[1]);const two=await x.ask(b,gone,said[2]);await x.answer(b,gone,two,said[3]);
    const sent=await x.take();await x.step(()=>a.dismissAgent(gone));const over=(await x.take()).filter(m=>m.event),ids=new Set(over.map(m=>m.env.id));
    store.after=async(s,...rest)=>{const rows=await after(s,...rest);return s==='held'?rows.sort((l,r)=>(ids.has(l.id)-ids.has(r.id))*(endFirst?-1:1)):rows;};
    const type=t=>sent.filter(m=>m.event?.type===t);
    await x.deliver([...over,...sent.filter(m=>!m.n.sub).reverse(),...type('accept'),...type('invite'),...type('scope')]);await x.settled();
    check(await x.state()==='dismissed',when+'the helper is ended here, got '+await x.state());
    const live=(await x.shown()).slice(mark).map(m=>m.body);
    check(live.every(v=>said.includes(v))&&new Set(live).size===live.length,when+'no turn shows twice, got '+live);
    await x.deliver(await x.history(gone));await x.settled();
    const all=(await x.shown()).slice(mark).map(m=>m.body);
    check(JSON.stringify(all)===JSON.stringify(said),when+'our own history shows each turn once in signed order, got '+all);
    check(await x.state()==='dismissed'&&!await x.alerts(),when+'history revives nothing');
    check((await store.all('inbox')).every(m=>!['conv_held','held','agent_waiting','running'].includes(m.state)),when+'no copy is a job');
  }
  store.after=after;

  // 7. Another phone that saw nothing live and never met this host: our own
  // computer's history can bring the end and the consent before the invitation.
  const y=await setup(group),past=y.use(await y.invite());await y.accept(past);await y.take();await y.step(()=>y.a.dismissAgent(past));await y.take();
  const told=await y.history(past,true),kind=m=>wire.parseEvent(JSON.parse(m.n.body).body).type,rank={dismiss:0,accept:1,invite:2,scope:3};
  told.sort((l,r)=>rank[kind(l)]-rank[kind(r)]);
  const late=told.filter(m=>kind(m)==='dismiss'),consent=told.find(m=>kind(m)==='accept'),rest=told.filter(m=>m!==consent&&!late.includes(m));
  check(late.length&&consent&&rest.some(m=>kind(m)==='invite'),where+'our computer disclosed each event, got '+told.map(kind));
  await y.deliver([...late,consent]);const waiting=await y.held(consent);
  check(waiting==='proof_pending',where+'a consent told before its invitation waits, got '+(waiting||'admitted'));
  await y.deliver(rest);await y.settled();
  const left=await Promise.all(told.map(y.held));
  check(await y.state()==='dismissed'&&left.every(v=>!v),where+'told history ends the helper here, got '+await y.state()+' '+left);
}
console.log(JSON.stringify({ok:true,checks}));
