// Scheduled messages held by the relay, with real signed Engine sends and a
// relay that keeps protocol.ScheduleCommit's rules (hub schedule.go). The real
// relay and a laptop: TestBrowserHeldScheduleLive.
import {assert,fixtureAssertionCount,world,id,now} from './human_engine_check.mjs';
import {HubError,openIDB} from '../static/engine.mjs';
import * as wire from '../static/wire.mjs';
let passed=0;
const fixtureStores=[];
const store=typeof process!=='undefined'?undefined:async()=>{const name='held-'+wire.newID(),s=await openIDB(name);s.fixtureStoreName=name;fixtureStores.push(s);return s;};
const caps=[wire.CapEnv2,wire.CapPerson,wire.CapControl,wire.CapAgentIdentity,wire.CapExternalParticipation,wire.CapHumanParticipation,wire.CapConversationAudience,wire.CapGroupHumanParticipation,wire.CapGroupInvitationControl,wire.CapGroup,wire.CapRoom,wire.CapTopicParticipation,wire.CapTopicContext,wire.CapSharedTopicTitle];
const reply=(v,status=200)=>new Response(JSON.stringify(v),{status});
async function setup(){
  const w=await world({store});let clock=now;w.clock=()=>clock;
  const sets=new Map(),relay=w.relay={sets,off:false,hook:null,puts:0,statuses:[]};
  const personOf=address=>w.users.find(u=>u.address===address)?.me.person;
  const shown=s=>({id:s.id,rev:s.rev,state:s.state,...(s.why?{why:s.why}:{}),due:s.due,author:s.author});
  const conflict=()=>reply({error:'changed',code:'schedule_changed'},409);
  relay.tell=async person=>{for(const e of w.users)if(e.connected&&e.me.person===person)await e.heldSchedules().onList(JSON.stringify({schedules:[...sets.values()].filter(s=>s.person===person&&['held','stale'].includes(s.state)).map(shown)}));};
  const serve=async(url,o)=>{
    const u=new URL(url),caller=o.headers['X-Agentnet-Agent'],person=personOf(caller),[,,,sid,what]=u.pathname.split('/'),rev=Number(u.searchParams.get('rev')),s=sets.get(sid);
    assert.ok(o.headers['X-Agentnet-Sig']);assert.ok(!s||s.person===person);
    if(what==='copies'){
      if(s?!['held','stale'].includes(s.state)||s.rev!==rev-1:rev!==1)return conflict();
      const k=sid+'/'+rev+'/'+caller;relay.staged??=new Map();if(u.searchParams.get('first')==='1')relay.staged.set(k,[]);
      for(const c of JSON.parse(o.body).copies){const env=wire.parseEnvelope(c.envelope);if(relay.revoked?.has(env.to))return reply({error:'removed',code:'recipient_revoked'},403);await wire.verifyEnvelope(env,w.users.find(x=>x.address===caller).pub.sign_key);assert.ok(!c.view||personOf(env.to)===person);relay.staged.get(k).push({env,raw:JSON.stringify(c.envelope),view:!!c.view});}
      return new Response(null,{status:204});
    }
    if(o.method==='PUT'){
      const c=JSON.parse(o.body);relay.puts++;
      if(s?!['held','stale'].includes(s.state)||s.rev!==c.base:c.base!==0)return s?.rev===c.base+1&&s.author===caller&&s.body===o.body?reply(shown(s)):conflict();
      const copies=relay.staged?.get(sid+'/'+(c.base+1)+'/'+caller)||[];
      assert.equal(copies.length,c.copies);assert.ok(copies.some(x=>!x.view),'a description alone is no message');assert.ok(copies.every(x=>x.view||x.env.ts===c.due),'every copy names its due time');
      for(const x of copies)for(const b of x.env.blobs)assert.equal(w.blobs.get(b.id)?.state,'stored','files come before the message');
      if(c.group)relay.group=c.group;
      const next={id:sid,rev:c.base+1,state:'held',due:c.now?Math.min(c.due,Math.floor((clock-(relay.behind||0))/1000)):c.due,author:caller,person,copies,body:o.body};sets.set(sid,next);
      return reply(shown(next));
    }
    if(!s)return reply({error:'not found',code:'not_found'},404);
    if(o.method==='DELETE'){
      if(!['held','stale'].includes(s.state)||s.rev!==rev)return s.state==='cancelled'&&s.rev===rev+1?reply(shown(s)):conflict();
      Object.assign(s,{state:'cancelled',rev:rev+1,copies:[]});return reply(shown(s));
    }
    return reply({...shown(s),copies:s.copies.filter(c=>c.env.to===caller).map(c=>({envelope:JSON.parse(c.raw),...(c.view?{view:true}:{})}))});
  };
  // release sends what is due, as the relay does with every device off.
  relay.release=()=>{for(const s of sets.values())if(s.state==='held'&&s.due*1000<=clock-(relay.behind||0)){for(const c of s.copies)if(!c.view)w.posts.push(c.raw);Object.assign(s,{state:'sent',rev:s.rev+1,copies:[]});}};
  w.wire=async e=>{
    e.now=()=>clock;e.realm='f'.repeat(32);e.featureList=null;const f=e.fetch;
    e.fetch=async(url,o={})=>{
      const p=new URL(url).pathname;
      if(relay.off)throw new TypeError('Failed to fetch');
      if(p==='/v1/version')return reply({features:['env2','env3','person2','caps','notify1'],realm_id:'f'.repeat(32)});
      if(p.startsWith('/v1/schedules/')){
        if(relay.hook){const r=await relay.hook(p,o);if(r)return r;}
        const r=await serve(url,o);if(relay.lose?.(p,o))throw new TypeError('Failed to fetch');return r;
      }
      if(o.method==='GET'&&/^\/v1\/messages\/[0-9a-f]{32}$/.test(p)){relay.statuses.push(p.slice(13));return reply({id:p.slice(13),state:'delivered'});}
      return f(url,o);
    };
    e.scheduleSetTimeout=(fn,ms)=>{(e.timers??=new Map()).set(e.timers.size+1,{fn,ms});return e.timers.size;};e.scheduleClearTimeout=n=>e.timers?.delete(n);
    await w.caps(e,caps);
  };
  for(const e of w.users)await w.wire(e);
  w.at=t=>{clock=t;};
  // on connects a device to a relay that holds schedules; sync lets it work.
  w.on=async(e,supported=true)=>{e.connected=true;e.queueOutbox=()=>{};e.heldSchedules().connected(supported);if(supported)await relay.tell(e.me.person);};
  w.off=e=>{e.connected=false;e.heldSchedules().disconnected();};
  w.sync=async(...devices)=>{for(let i=0;i<3;i++)for(const e of devices)if(e.connected){await relay.tell(e.me.person);await e.heldSchedules().wake();}};
  w.phone=async(owner=w.alice)=>{const e=await w.sibling(owner,owner.address.split('/')[0]+'/phone'+w.users.length,true);await w.wire(e);
    // The chat and its records reach a linked device as history; here they are copied.
    for(const s of ['convs','persons','pins'])for(const v of await owner.store.all(s))if(v.person!==e.me.person)await e.store.write([{s,k:v.id||v.address||v.person,v}]);
    for(const k of await owner.store.prefix('kv','group/'))if(k?.root)await e.store.write([{s:'kv',k:'group/'+(await wire.rootID(wire.parseGroupRoot(k.root))),v:k}]);
    for(const d of owner.me.devices){const u=w.users.find(u=>u.address===d.address);await e.store.write([{s:'pins',k:d.address,v:{address:d.address,json:wire.marshalPublic(u.pub),fingerprint:u.fp,pending:null}}]);}
    return e;};
  return w;
}
const input=(w,extra={})=>({conv:w.conv,body:'Later',due:new Date(w.clock()+3600_000).toISOString(),timezone:'Europe/Kyiv',...extra});
const shownOf=async(e,s)=>e.scheduledShown(await e.scheduledSend(s.id));
const copies=async(e,s)=>(await e.store.byConv('outbox',s.conv)).filter(r=>r.lid===s.id);
const got=async(e,s)=>(await e.store.byConv('inbox',s.conv)).filter(r=>r.lid===s.id&&!r.sub);
const at=due=>Math.ceil(Date.parse(due)/1000)*1000;
const only=typeof process!=='undefined'&&process.env.AGENTNET_HELD_CASE||'';let serial=0; // one case alone, by number
async function test(name,fn){if(only&&String(++serial)!==only)return;await fn();passed++;console.log('PASS '+name);}

await test('the relay sends it with its device off; it is shown sent once, with its receipt',async()=>{
 const w=await setup(),a=w.alice,s=await a.scheduleSend(input(w));assert.equal((await shownOf(a,s)).sync,'device');
 await w.on(a);const held=await shownOf(a,s);assert.equal(held.sync,'server');assert.equal(held.state,'pending');assert.ok(!('held' in held));assert.equal((await copies(a,s)).length,0);
 w.off(a);w.at(at(s.due)+5000);a.running=true;await a.scheduledWake();assert.equal((await a.dispatchScheduledSend(s.id)).state,'pending','a held message is never sent from here too');assert.equal((await copies(a,s)).length,0);a.running=false;
 w.relay.release();await w.drain(w.bob);const arrived=await got(w.bob,s);assert.equal(arrived.length,1);assert.equal(arrived[0].body,'Later');assert.equal(arrived[0].ts*1000,at(s.due));
 await w.on(a);const sent=await shownOf(a,s);assert.equal(sent.state,'sent');assert.ok(!('sync' in sent));
 const rows=await copies(a,s);assert.equal(rows.length,1);assert.equal(rows[0].state,'delivered');assert.equal(rows[0].at,at(s.due));assert.deepEqual(w.relay.statuses,[rows[0].id]);
 await w.sync(a);assert.equal((await copies(a,s)).length,1);assert.equal((await a.store.prefix('files','held/')).length,0);assert.equal((await a.store.prefix('kv','held-receipt/')).length,0);
});
await test('every own device lists it, changes it, and only its last words go out',async()=>{
 const w=await setup(),a=w.alice,b=await w.phone();await w.on(a);await w.on(b);
 const s=await a.scheduleSend(input(w));await w.sync(a,b);
 const seen=await shownOf(b,s);assert.equal(seen.sync,'server');assert.equal(seen.body,'Later');assert.equal(seen.timezone,'Europe/Kyiv');assert.equal(Date.parse(seen.due),at(s.due));assert.deepEqual(seen.audience,s.audience);
 assert.equal((await b.scheduledSends()).length,1);
 await b.editScheduledSend(s.id,seen.rev,input(w,{body:'Second words'}));assert.equal((await shownOf(b,s)).sync,'saving');await w.sync(b,a);
 const changed=await shownOf(a,s);assert.equal(changed.body,'Second words');assert.equal(changed.sync,'server');assert.equal((await shownOf(b,s)).sync,'server');
 w.off(a);const nowOne=await b.sendScheduledNow(s.id,(await b.scheduledSend(s.id)).rev);assert.equal(nowOne.state,'pending');await w.sync(b);
 w.relay.release();await w.drain(w.bob);assert.deepEqual((await got(w.bob,s)).map(r=>r.body),['Second words']);
 await w.sync(b);await w.on(a);for(const e of [a,b])assert.equal((await shownOf(e,s)).state,'sent');
 assert.equal((await copies(b,s)).length,2,'bob and the laptop');await w.drain(a);assert.equal((await got(a,s)).length,1);assert.equal((await copies(a,s)).length,0,'its own message once');
});
await test('cancelled on another device; a cancel that comes too late says it was sent',async()=>{
 const w=await setup(),a=w.alice,b=await w.phone();await w.on(a);await w.on(b);
 const s=await a.scheduleSend(input(w));await w.sync(a,b);w.off(a);
 w.off(b);await b.cancelScheduledSend(s.id,(await b.scheduledSend(s.id)).rev);assert.equal((await shownOf(b,s)).sync,'cancelling');assert.equal((await b.scheduledSends()).length,1,'still listed: it can still go out');
 await w.on(b);assert.equal((await b.scheduledSends()).length,0);assert.equal(w.relay.sets.get(s.id).state,'cancelled');await w.on(a);assert.equal((await shownOf(a,s)).state,'cancelled');
 const late=await a.scheduleSend(input(w));await w.sync(a,b);w.off(b);await b.cancelScheduledSend(late.id,(await b.scheduledSend(late.id)).rev);
 w.at(at(late.due));w.relay.release();await w.on(b);const told=await shownOf(b,late);assert.equal(told.state,'sent');assert.ok(/before the last change/.test(told.detail));
});
await test('files travel, open on the other device, are sealed again there and survive a lost upload',async()=>{
 const w=await setup(),a=w.alice,b=await w.phone(),bytes=new TextEncoder().encode('PRIVATE FILE'),file={name:'plan.txt',size:bytes.length,bytes};await w.on(a);await w.on(b);
 const s=await a.scheduleSend(input(w,{files:[file]}));await w.sync(a,b);
 const seen=await b.scheduledSend(s.id);assert.deepEqual(seen.files,s.files);assert.deepEqual(await b.scheduledFileBytes(seen.files[0]),bytes);assert.equal((await b.store.get('kv','schedule-file/'+s.files[0].sha256)).count,1);
 assert.ok((await a.store.prefix('files','held/')).every(v=>v.copies.every(c=>!c.row.files?.some(f=>f.ct))),'the relay holds the ciphertext');
 w.off(a);await b.editScheduledSend(s.id,seen.rev,input(w,{body:'With its file'}));await w.sync(b);w.at(at((await b.scheduledSend(s.id)).due));w.relay.release();await w.drain(w.bob);
 const m=(await got(w.bob,s))[0];assert.equal(m.body,'With its file');assert.deepEqual(await wire.decryptFile(w.blobs.get(m.attachments[0].blob.id).ct,m.attachments[0],w.bob.keys),bytes);
 await w.sync(b);assert.equal((await shownOf(b,s)).state,'sent');assert.equal(await b.store.get('kv','schedule-file/'+s.files[0].sha256),undefined);
});
await test('a lost answer is asked about: the message stays the relay\'s and goes out once',async()=>{
 const w=await setup(),a=w.alice;let lose=true;w.relay.lose=(p,o)=>lose&&o.method==='PUT';await w.on(a);
 const s=await a.scheduleSend(input(w));await w.sync(a);const h=(await a.scheduledSend(s.id));assert.equal(h.held.tried,0,'the relay said it has it');assert.equal(a.scheduledShown(h).sync,'server');assert.equal(w.relay.puts,1);
 // Offline before anything says so: not known, so this device does not send it.
 const t=await a.scheduleSend(input(w,{body:'Unknown'}));w.relay.hook=(p,o)=>{if(o.method!=='PUT'&&w.relay.sets.has(t.id))throw new TypeError('Failed to fetch');};await w.sync(a).catch(()=>{});
 const unknown=await a.scheduledSend(t.id);assert.equal(unknown.held.tried,1);assert.equal(a.scheduledShown(unknown).sync,'saving');w.at(at(t.due));w.off(a);a.running=true;await a.scheduledWake();a.running=false;assert.equal((await copies(a,t)).length,0);
 w.relay.hook=null;lose=false;w.relay.release();await w.on(a);assert.equal((await shownOf(a,t)).state,'sent');await w.drain(w.bob);assert.equal((await got(w.bob,t)).length,1);
 // A commit that never arrived is this device's again.
 lose=true;const u=await a.scheduleSend(input(w,{body:'Never there'}));w.relay.hook=(p,o)=>{if(o.method==='PUT'||o.method==='GET')throw new TypeError('Failed to fetch');};await w.sync(a);assert.equal((await a.scheduledSend(u.id)).held.tried,1);
 w.at(at(u.due));w.relay.hook=null;lose=false;a.running=true;await w.on(a);for(let i=0;i<4&&a.scheduledDrain;i++)await a.scheduledDrain;a.running=false;
 assert.equal((await shownOf(a,u)).state,'sent');assert.equal((await copies(a,u))[0].state,'queued','sent from here, late');
});
await test('a server without scheduled messages keeps them on this device',async()=>{
 const w=await setup(),a=w.alice;await w.on(a,false);const s=await a.scheduleSend(input(w));await a.heldSchedules().wake();assert.equal((await shownOf(a,s)).sync,'device');
 w.at(Date.parse(s.due));assert.equal((await a.dispatchScheduledSend(s.id)).state,'sent');assert.equal(w.relay.puts,0);assert.equal((await copies(a,s)).length,1);
});
await test('too many waiting there: this device sends it',async()=>{
 const w=await setup(),a=w.alice;w.relay.hook=(p,o)=>o.method==='PUT'?reply({error:'too many',code:'too_many'},429):null;await w.on(a);const s=await a.scheduleSend(input(w));await w.sync(a);
 assert.equal((await shownOf(a,s)).sync,'device');w.at(Date.parse(s.due));assert.equal((await a.dispatchScheduledSend(s.id)).state,'sent');assert.equal((await copies(a,s)).length,1);
});
await test('changed on two devices at once: the first the relay takes counts, the other says so',async()=>{
 const w=await setup(),a=w.alice,b=await w.phone();await w.on(a);await w.on(b);const s=await a.scheduleSend(input(w));await w.sync(a,b);w.off(a);w.off(b);
 await a.editScheduledSend(s.id,(await a.scheduledSend(s.id)).rev,input(w,{body:'From the laptop'}));await b.editScheduledSend(s.id,(await b.scheduledSend(s.id)).rev,input(w,{body:'From the phone'}));
 await w.on(b);await w.on(a);await w.sync(a,b);const one=await shownOf(a,s),two=await shownOf(b,s);assert.equal(one.body,'From the phone');assert.equal(two.body,'From the phone');assert.equal(one.detail,'Changed on another of your devices.');assert.equal(one.sync,'server');
});
await test('a new device of either person: the message is sealed again and shown there',async()=>{
 const w=await setup(),a=w.alice;await w.on(a);const s=await a.scheduleSend(input(w));await w.sync(a);assert.equal(w.relay.sets.get(s.id).copies.length,1);
 const later=await w.sibling(w.bob,'bob/later',true);await w.wire(later);const steps=later.me;
 const known=await a.store.get('persons',steps.person);await a.store.write([{s:'persons',k:steps.person,v:{...known,...steps,state:'pinned'}},{s:'pins',k:later.address,v:{address:later.address,json:wire.marshalPublic(later.pub),fingerprint:later.fp,pending:null}}]);
 await w.sync(a);assert.deepEqual(new Set(w.relay.sets.get(s.id).copies.map(c=>c.env.to)),new Set([w.bob.address,later.address]));
 const phone=await w.phone();await w.sync(a);assert.equal(w.relay.sets.get(s.id).copies.filter(c=>c.view).length,1);await w.on(phone);assert.equal((await shownOf(phone,s)).sync,'server');assert.equal((await shownOf(a,s)).sync,'server');
});
await test('the audience grew: the change waits for review, the approved version still counts',async()=>{
 const w=await setup(),a=w.alice;await w.on(a);const s=await a.scheduleSend(input(w));await w.sync(a);
 const p=await a.changeHuman('invite',{conv:w.conv,host:w.carol.address});await w.drain(w.carol);await w.carol.changeHuman('decide',{pid:p.pid,accept:true});await w.drain(a);
 await w.sync(a);const review=await shownOf(a,s);assert.equal(review.state,'needs_review');assert.ok(/audience changed.*still goes out/.test(review.detail));assert.equal(w.relay.sets.get(s.id).rev,1);const puts=w.relay.puts;await w.sync(a);assert.equal(w.relay.puts,puts);
 const audience=await a.scheduleAudience(w.conv);await a.editScheduledSend(s.id,review.rev,input(w,{audience}));await w.sync(a);assert.equal((await shownOf(a,s)).sync,'server');assert.ok(w.relay.sets.get(s.id).copies.some(c=>c.env.to===w.carol.address));
});
await test('its author\'s device was removed: another device seals it again',async()=>{
 const w=await setup(),a=w.alice,b=await w.phone();await w.on(a);await w.on(b);const s=await a.scheduleSend(input(w));await w.sync(a,b);w.off(a);
 const set=w.relay.sets.get(s.id);Object.assign(set,{state:'stale',why:'author'});await w.sync(b);assert.equal(set.state==='stale'&&w.relay.sets.get(s.id)!==set,true);assert.equal(w.relay.sets.get(s.id).author,b.address);assert.equal((await shownOf(b,s)).sync,'server');
 // Stale for another reason: the device that sealed it goes first.
 w.off(b);Object.assign(w.relay.sets.get(s.id),{state:'stale',why:'recipients'});await w.on(a);const rev=w.relay.sets.get(s.id).rev;await a.heldSchedules().wake();assert.equal(w.relay.sets.get(s.id).rev,rev,'it waits for the other device');assert.equal((await shownOf(a,s)).sync,'saving');
 w.at(w.clock()+31_000);await a.heldSchedules().wake();assert.equal(w.relay.sets.get(s.id).rev,rev+1);assert.equal(w.relay.sets.get(s.id).author,a.address);
});
await test('the server lost it: only the person decides',async()=>{
 const w=await setup(),a=w.alice;await w.on(a);const s=await a.scheduleSend(input(w));await w.sync(a);w.relay.sets.clear();await w.sync(a);
 const lost=await shownOf(a,s);assert.equal(lost.state,'needs_review');assert.ok(/not known whether it was sent/.test(lost.detail));assert.equal((await copies(a,s)).length,0);
});
await test('a private description delivered as a message is never one, and a broken one is not shown',async()=>{
 const w=await setup(),a=w.alice,b=await w.phone();await w.on(a);const s=await a.scheduleSend(input(w));await w.sync(a);
 const set=w.relay.sets.get(s.id),view=set.copies.find(c=>c.view);w.posts.push(view.raw);await w.drain(b);assert.equal((await b.store.get('held',view.env.id)).reason,'invalid');assert.equal((await b.store.byConv('inbox',w.conv)).filter(r=>r.id===view.env.id).length,0);assert.equal((await b.store.prefix('kv','schedule/')).length,0);
 w.off(a);set.rev++;await w.on(b);assert.equal(await b.scheduledSend(s.id),null);set.rev--;
 const ask={pid:s.id,kind:'task',host:'carol/desk',host_key:a.fp,agent_id:'',send_group:''},plain={id:s.id,rev:1,conv:w.conv,due:5,timezone:'',persons:[],pids:[]};assert.deepEqual(wire.parseScheduleView(JSON.stringify({v:2,ask,...plain})).ask,ask);
 for(const bad of [{v:1,ask},{v:2,ask:{...ask,kind:'message'}},{v:2,ask:{...ask,host:'x'}},{v:2,ask:{...ask,more:1}},{v:2,ask,quote:s.id}])assert.throws(()=>wire.parseScheduleView(JSON.stringify({...plain,...bad})));
 for(const bad of [{v:2},{rev:0},{due:0},{extra:1},{persons:['x']},{files:[{sha256:'x',size:1,name:'a'}]},{body:'x',body_in_copy:true}])assert.throws(()=>wire.parseScheduleView(JSON.stringify({v:1,id:s.id,rev:1,conv:w.conv,due:5,timezone:'',persons:[],pids:[],...bad})));
});
async function group(w){const {alice:a,bob:b}=w,conv=await a.createGroup('Held group'),inv=await a.inviteGroup({conv,person:b.me.person});await w.drain(b);await b.retryHeld();await b.decideGroup({id:inv.id,accept:true});await w.drain(a);if(a.recoveringGroups)await a.recoveringGroups;await a.recoverGroupIntents();await w.drain(b);await b.retryHeld();return conv;}
await test('group, topic, reply and a person who is a guest',async()=>{
 const w=await setup(),a=w.alice,conv=await group(w),topic=id();await a.sendDM({conv,topic,body:'Topic start'});await w.drain(w.bob);
 const first=(await a.store.byConv('outbox',conv)).find(r=>r.topic===topic);await w.on(a);
 const s=await a.scheduleSend(input(w,{conv,topic,reply_to:first.lid,quote:first.lid,body:'To the group'}));await w.sync(a);assert.equal((await shownOf(a,s)).sync,'server',JSON.stringify(await a.scheduledSend(s.id)));
 assert.equal(w.relay.group.conv,conv);const g=await a.store.get('kv','group/'+conv);assert.equal(w.relay.group.hash,await wire.groupStateHash(wire.parseGroupContext(g.context).state));
 w.at(at(s.due));w.relay.release();await w.drain(w.bob);const m=(await got(w.bob,s))[0];assert.equal(m.body,'To the group');assert.equal(m.topic,topic);assert.equal(m.reply_to,first.lid);await w.sync(a);assert.equal((await copies(a,s)).length,1);
 assert.ok((await a.store.prefix('kv','room-reader/'+conv+'/'+a.fp+'/'+s.id+'/')).length,'who could read it is kept, as for any group turn');
 const c=w.carol,p=await a.changeHuman('invite',{conv:w.conv,host:c.address});await w.drain(c);await w.drain(w.bob);await c.changeHuman('decide',{pid:p.pid,accept:true});await w.drain(a);await w.drain(w.bob);
 await w.on(c);const t=await c.scheduleSend(input(w,{body:'From a guest'}));await w.sync(c);assert.equal((await shownOf(c,t)).sync,'server',JSON.stringify(await c.scheduledSend(t.id)));
 w.at(at(t.due));w.relay.release();for(const e of [a,w.bob]){await w.drain(e);assert.equal((await got(e,t))[0]?.body,'From a guest');}
});
await test('one that fails holds back no other, and local changes do not become requests',async()=>{
 const w=await setup(),a=w.alice;await w.on(a);const bad=await a.scheduleSend(input(w,{body:'Refused'})),good=await a.scheduleSend(input(w,{body:'Fine'}));
 let requests=0;w.relay.hook=p=>{requests++;return p.includes(bad.id)?reply({error:'no'},503):null;};await a.heldSchedules().wake();assert.equal((await shownOf(a,good)).sync,'server');assert.ok((await shownOf(a,bad)).sync!=='server');
 const before=requests;for(let i=0;i<20;i++)a.changed();await Promise.resolve();assert.equal(requests,before);assert.ok([...a.timers.values()].some(t=>t.ms<=45_000),'it is tried again');
 w.relay.hook=null;await w.sync(a);assert.equal((await shownOf(a,bad)).sync,'server');
});
// invited is an agent of carol's in the chat of alice and bob, accepted there.
async function invited(w,...others){const {alice:a,bob:b,carol:c}=w,p=await a.inviteAgent({conv:w.conv,host:c.address,agent_id:w.agent.id});for(const e of [b,c,...others])await w.drain(e);const e=await w.accept(p.pid);for(const o of others)await w.receive(await w.from(c,o,{sub:'event',pid:p.pid,body:wire.eventJSON(e)}),o);return p.pid;}
const asked=async(w,s,from)=>{const out=[];for(const raw of w.posts){const env=wire.parseEnvelope(raw);if(env.to!==w.carol.address)continue;const n=await wire.open(raw,w.carol.keys,w.carol.address,from.pub).catch(()=>null);if(n?.lid===s.id)out.push(n);}return out;};
await test('a question or task for an agent goes to it from the relay, in the topic it opens',async()=>{
 const w=await setup(),a=w.alice,c=w.carol,b=await w.phone(),pid=await invited(w,b);await w.on(a);await w.on(b);
 for(const kind of ['question','task']){
  const topic=id(),group=id(),s=await a.scheduleSend(input(w,{body:'Exact '+kind,topic,ask_pid:pid,kind,send_group:group}));assert.equal(a.scheduledShown(s).ask_pid,pid);assert.ok(!('ask' in a.scheduledShown(s)));
  await w.sync(a,b);assert.equal((await shownOf(a,s)).sync,'server',JSON.stringify(await a.scheduledSend(s.id)));
  const there=await shownOf(b,s);assert.equal(there.ask_pid,pid);assert.equal(there.topic,topic);assert.equal(there.sync,'server');assert.deepEqual((await b.scheduledSend(s.id)).ask,(await a.scheduledSend(s.id)).ask);
  // Changed on the phone, it stays the same request to the same agent.
  await b.editScheduledSend(s.id,there.rev,input(w,{body:'Changed '+kind,topic}));await w.sync(b,a);assert.equal((await shownOf(b,s)).sync,'server',JSON.stringify(await b.scheduledSend(s.id)));assert.equal((await shownOf(a,s)).ask_pid,pid);
  w.at(at((await b.scheduledSend(s.id)).due));w.relay.release();const n=await asked(w,s,b);assert.equal(n.length,1);
  assert.equal(n[0].kind,kind);assert.equal(n[0].body,'Changed '+kind);assert.equal(n[0].topic,topic);assert.equal(n[0].replica,false);assert.equal(n[0].target.fingerprint,c.fp);assert.equal(n[0].target.agent_id,w.agent.id);assert.equal(n[0].pid,pid);
  await w.drain(w.bob);assert.equal((await got(w.bob,s))[0]?.kind,kind);await w.sync(a,b);for(const e of [a,b])assert.equal((await shownOf(e,s)).state,'sent');assert.equal((await copies(b,s)).length,3);
 }
});
await test('an agent that left before its time is not asked, on any device',async()=>{
 const w=await setup(),a=w.alice,b=await w.phone(),pid=await invited(w,b);await w.on(a);await w.on(b);
 const s=await a.scheduleSend(input(w,{ask_pid:pid,body:'Too late'}));await w.sync(a,b);assert.equal((await shownOf(b,s)).sync,'server');
 await a.dismissAgent(pid);await w.sync(a,b);const told=await shownOf(a,s);assert.equal(told.state,'needs_review');assert.equal(told.detail,'This agent is no longer active in this chat. This message was not sent.');assert.equal(w.relay.sets.get(s.id).state,'cancelled');assert.equal((await shownOf(b,s)).state,'cancelled');
 w.at(at(s.due)+1000);w.relay.release();a.running=true;await a.scheduledWake();a.running=false;assert.equal((await asked(w,s,a)).length,0);assert.equal((await copies(a,s)).length,0);
 await assert.rejects(()=>a.scheduleSend(input(w,{ask_pid:pid})),e=>e.code==='scheduled_ask');await a.cancelScheduledSend(s.id,told.rev);await w.sync(a);assert.equal((await a.scheduledSends()).length,0);
});
await test('the same request saved again is one; without the server this device asks',async()=>{
 const w=await setup(),a=w.alice,pid=await invited(w);await w.on(a,false);const one=input(w,{id:id(),ask_pid:pid,kind:'question',send_group:id(),body:'Once',topic:id()});
 const s=await a.scheduleSend(one);assert.equal((await a.scheduleSend(one)).rev,s.rev);for(const x of [{ask_pid:''},{kind:'task'},{send_group:id()}])await assert.rejects(()=>a.scheduleSend({...one,...x}),e=>e.code==='scheduled_id_conflict');
 w.at(Date.parse(s.due));const done=await a.dispatchScheduledSend(s.id);assert.equal(done.state,'sent',JSON.stringify(done));await w.drain(w.carol);const n=await asked(w,s,a);assert.equal(n.length,1);assert.equal(n[0].kind,'question');assert.equal(n[0].topic,one.topic);
});
const seals=e=>e.store.prefix('files','held/');
const removedDevice=(e,d)=>e.store.write([{s:'kv',k:'revoked-device/'+d.address+'/'+d.fp,v:{address:d.address,fingerprint:d.fp}}]);
await test('a removed device of either person gets nothing and stops nothing',async()=>{
 const w=await setup(),a=w.alice,b=await w.phone();const old=await w.sibling(w.bob,'bob/old',true);await w.wire(old);
 const known=await a.store.get('persons',old.me.person);await a.store.write([{s:'persons',k:old.me.person,v:{...known,...old.me,state:'pinned'}},{s:'pins',k:old.address,v:{address:old.address,json:wire.marshalPublic(old.pub),fingerprint:old.fp,pending:null}}]);
 w.relay.revoked=new Set([b.address,old.address]);await removedDevice(a,b);await removedDevice(a,old);await w.on(a);
 const s=await a.scheduleSend(input(w));await w.sync(a);assert.equal((await shownOf(a,s)).sync,'server',JSON.stringify(await a.scheduledSend(s.id)));
 assert.deepEqual(w.relay.sets.get(s.id).copies.map(c=>c.env.to),[w.bob.address]);assert.ok(![...(a.timers||new Map()).values()].some(t=>t.ms<60_000),'nothing is repeated');
});
await test('nobody else can read it yet: this device sends it, and the server is not said to',async()=>{
 const w=await setup(),a=w.alice,b=await w.phone();await w.on(a);await w.on(b);const first=await a.scheduleSend(input(w));await w.sync(a,b);
 await w.caps(w.bob,[]);const s=await a.scheduleSend(input(w));await w.sync(a);assert.equal((await shownOf(a,s)).sync,'device');assert.ok(!w.relay.sets.has(s.id));
 await a.editScheduledSend(first.id,(await a.scheduledSend(first.id)).rev,input(w,{body:'Changed'}));await w.sync(a);const told=await shownOf(a,first);assert.equal(told.state,'needs_review');assert.ok(/needs an update.*still goes out/.test(told.detail),told.detail);assert.equal(w.relay.sets.get(first.id).rev,1);
 w.at(Date.parse(s.due));assert.equal((await a.dispatchScheduledSend(s.id)).state,'sent');assert.equal((await copies(a,s)).length,2);
});
await test('an older description is no answer for a newer revision',async()=>{
 const w=await setup(),a=w.alice,b=await w.phone();await w.on(a);await w.on(b);const s=await a.scheduleSend(input(w,{body:'First words'}));await w.sync(a,b);
 const old=w.relay.sets.get(s.id).copies;await a.editScheduledSend(s.id,(await a.scheduledSend(s.id)).rev,input(w,{body:'Second words'}));await w.sync(a,b);assert.equal((await b.scheduledSend(s.id)).body,'Second words');
 w.off(a);Object.assign(w.relay.sets.get(s.id),{rev:3,copies:old});const puts=w.relay.puts;await w.sync(b);
 const told=await shownOf(b,s);assert.equal(told.body,'Second words');assert.equal(told.state,'needs_review');assert.equal(w.relay.puts,puts,'nothing old is sealed again');
});
await test('a change on a device removed since is said, and saved over',async()=>{
 const w=await setup(),a=w.alice,b=await w.phone();await w.on(a);await w.on(b);const s=await a.scheduleSend(input(w));await w.sync(a,b);w.off(a);
 await b.editScheduledSend(s.id,(await b.scheduledSend(s.id)).rev,input(w,{body:'From the lost phone'}));await w.sync(b);w.off(b);
 const me=await a.store.get('kv','person');await a.store.write([{s:'kv',k:'person',v:{...me,human_keys:me.human_keys.filter(k=>k!==b.fp)}}]);Object.assign(w.relay.sets.get(s.id),{state:'stale',why:'author'});
 await w.on(a);const told=await shownOf(a,s);assert.equal(told.state,'needs_review');assert.ok(/no longer yours/.test(told.detail));assert.equal(told.body,'Later');let asked=0;w.relay.hook=()=>{asked++;return null;};await w.sync(a);assert.equal(asked,0,'it is the person\'s, not asked about again');
 const audience=await a.scheduleAudience(w.conv);await a.editScheduledSend(s.id,told.rev,input(w,{body:'Saved again',audience}));await w.sync(a);assert.equal((await shownOf(a,s)).sync,'server',JSON.stringify(await a.scheduledSend(s.id)));assert.equal(w.relay.sets.get(s.id).rev,3);
});
await test('a file the server refuses is the person\'s to change; one lost here is encrypted again',async()=>{
 const w=await setup(),a=w.alice,bytes=new TextEncoder().encode('PRIVATE FILE'),file={name:'plan.txt',size:bytes.length,bytes};await w.on(a);
 const upload=a.uploadBlob.bind(a);let fail=()=>{throw Object.assign(new HubError(413,'file_too_large','too large'));};a.uploadBlob=(...x)=>fail(...x);
 const big=await a.scheduleSend(input(w,{files:[file]}));await w.sync(a);assert.equal((await shownOf(a,big)).state,'needs_review');assert.equal((await seals(a)).length,0);
 fail=()=>{throw new HubError(404,'','unknown or revoked recipient');};const s=await a.scheduleSend(input(w,{files:[file]}));await w.sync(a);assert.equal((await seals(a)).length,0,'the refused copies are not kept');
 fail=upload;w.relay.hook=(p,o)=>o.method==='POST'?reply({error:'busy'},503):null;await w.sync(a);const kept=await seals(a);assert.equal(kept.length,1);await a.store.write([{s:'files',k:'held/'+s.id+'/1',v:{...kept[0],copies:kept[0].copies.map(c=>({...c,row:{...c.row,files:c.row.files.map(f=>({...f,ct:null}))}}))}}]);
 w.relay.hook=null;w.blobs.clear();await w.sync(a);assert.equal((await shownOf(a,s)).sync,'server');
});
await test('changed before its file came here: the file follows and goes with it',async()=>{
 const w=await setup(),a=w.alice,b=await w.phone(),bytes=new TextEncoder().encode('PRIVATE FILE'),file={name:'plan.txt',size:bytes.length,bytes};await w.on(a);await w.on(b);
 const get=b.getBytes.bind(b);b.getBytes=async()=>{throw new HubError(0,'','cannot reach your server');};const s=await a.scheduleSend(input(w,{files:[file]}));await w.sync(a,b);
 await b.editScheduledSend(s.id,(await b.scheduledSend(s.id)).rev,input(w,{body:'New words'}));b.getBytes=get;await w.sync(b);assert.equal((await shownOf(b,s)).sync,'server',JSON.stringify(await b.scheduledSend(s.id)));
 w.at(at((await b.scheduledSend(s.id)).due));w.relay.release();await w.drain(w.bob);const m=(await got(w.bob,s))[0];assert.equal(m.body,'New words');assert.equal(m.attachments.length,1);
});
await test('ended here before the server had it: nothing sealed stays',async()=>{
 const w=await setup(),a=w.alice;w.relay.hook=(p,o)=>o.method==='PUT'?reply({error:'too many'},429):null;await w.on(a);
 const s=await a.scheduleSend(input(w)),t=await a.scheduleSend(input(w));await w.sync(a);assert.equal((await seals(a)).length,2);
 await a.cancelScheduledSend(s.id,s.rev);w.at(Date.parse(t.due));assert.equal((await a.dispatchScheduledSend(t.id)).state,'sent');assert.equal((await seals(a)).length,0);
});
await test('a long text stays in the description when that device has no other copy',async()=>{
 const w=await setup(),a=w.alice,b=await w.phone();await w.caps(b,[]);await w.on(a);await w.on(b);const body='x'.repeat(70<<10),s=await a.scheduleSend(input(w,{body}));await w.sync(a,b);
 assert.deepEqual(w.relay.sets.get(s.id).copies.filter(c=>c.env.to===b.address).map(c=>c.view),[true]);assert.equal((await b.scheduledSend(s.id))?.body.length,body.length);
 await w.caps(b,caps);const t=await a.scheduleSend(input(w,{body}));await w.sync(a,b);assert.equal(w.relay.sets.get(t.id).copies.filter(c=>c.env.to===b.address).length,2);assert.equal((await b.scheduledSend(t.id)).body.length,body.length);
});
await test('Send now goes out at once though this clock is ahead, and its end is never missed',async()=>{
 const w=await setup(),a=w.alice;w.relay.behind=4*60_000;await w.on(a);const s=await a.scheduleSend(input(w));await w.sync(a);
 // Sent, and told so, before the answer to the commit is here; then one lookup fails.
 let failed=false;w.relay.hook=(p,o)=>{const x=w.relay.sets.get(s.id);if(o.method==='GET'&&x?.state==='sent'&&!failed){failed=true;throw new TypeError('Failed to fetch');}return null;};
 const serve=a.fetch;a.fetch=async(url,o)=>{const r=await serve(url,o);if(o?.method==='PUT'){w.relay.release();a.heldSchedules().onList('{"schedules":[]}');}return r;};
 await a.sendScheduledNow(s.id,(await a.scheduledSend(s.id)).rev);await a.heldSchedules().wake();await a.heldSchedules().wake();assert.ok(failed);assert.equal((await shownOf(a,s)).state,'sent');await w.drain(w.bob);assert.equal((await got(w.bob,s)).length,1);
});
console.log(JSON.stringify({ok:true,checks:passed}));
if(typeof window!=='undefined'){for(const s of fixtureStores)s.close();window.heldScheduleResult={ok:true,storage:'IndexedDB',checks:passed,assertions:fixtureAssertionCount()};}
