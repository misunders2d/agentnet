// Scheduled messages on every device of their person (client heldschedule.go;
// relay API: protocol.ScheduleCommit). A schedule is saved here first and at
// once; this module then seals it as the ordinary sender would and gives the
// copies to the relay, which sends them at their time. Telegram's scheduled
// messages live on its server the same way: every client lists and changes one
// set there, and Send now is a request to the server too.
//
// One sender: once a commit may have reached the relay (scheduleGiven) no
// device sends the message itself, not even Send now, which only moves its
// time. A schedule that never reached a relay is sent from here as before.
//
// A schedule's record keeps, in held: rev, the relay's revision it shows (with
// that revision's state and author); tried, the revision of a commit whose
// answer is not known yet; synced, when it is what the relay has.
import * as wire from './wire.mjs';

// Marks on the guard a scheduled message gives the ordinary sender: dispatch
// is its reserved ID; hold (at, keep) takes the sealed copies instead of the outbox.
export const scheduledDispatch=Symbol('scheduled dispatch'), scheduledHold=Symbol('scheduled hold');
const none=Object.freeze({rev:0,state:'',author:'',tried:0,synced:false});
const held=row=>row.held||none;
export const scheduleGiven=row=>held(row).rev>0||held(row).tried>0;
// scheduleOpen: the person still has something to see or wait for.
export const scheduleOpen=row=>['pending','dispatching','needs_review'].includes(row.state)||row.state==='cancelled'&&scheduleGiven(row)&&!held(row).synced;
// scheduleWhere says where it is (client ScheduledSend.where): 'device', only
// here, and this device must be on; 'server', sent whatever is on; 'saving' and
// 'cancelling', the change is not on the server yet: the earlier version counts.
export function scheduleWhere(row) {
  const h=held(row),given=scheduleGiven(row);
  if(row.state==='sent'||row.state==='cancelled'&&!(given&&!h.synced))return '';
  if(row.state==='cancelled')return 'cancelling';
  if(!given)return 'device';
  return !h.synced||h.tried>0||h.state!=='held'?'saving':'server';
}

const othersWait=30_000;       // the author's device seals a stale message again first
const fileRetry=10*60_000;
const batchBytes=600<<10;      // one staging request, under the relay's body limit
const viewBody=64<<10;         // a longer text is read from the ordinary copy
const nudgeAfter=1000,retryMax=45_000;
const path=id=>'/v1/schedules/'+id;
const sealKey=(id,rev)=>'held/'+id+'/'+rev;
const receiptKey=id=>'held-receipt/'+id;
// endedSealOps forgets what was sealed for a schedule that ends here before the relay ever had it.
export const endedSealOps=row=>scheduleGiven(row)?[]:[{s:'files',k:sealKey(row.id,1),v:undefined}];

export function heldSchedules(e,Hold,StoreConflict,HubError,retryable) {
  let supported=false,listed=false,list=new Map(),later=new Map(),run=null,again=false,dirty=false,timer=null,failing=false,failed=1000,open=0;
  const keptHere=new Set(); // files known to be kept on this device
  const ready=()=>supported&&listed&&e.connected&&!e.closing&&!e.revoked;
  const isOpen=s=>['held','stale'].includes(s.state);

  // ---- when to look: the relay's list, a change of a schedule, or any change
  // here while some are open (devices and audiences move); never a clock
  // except to retry what failed.
  function connected(on){supported=!!on;listed=false;list=new Map();later=new Map();failing=false;failed=1000;stopTimer();}
  function disconnected(){connected(false);}
  function stopTimer(){if(timer!=null)e.scheduleClearTimeout(timer);timer=null;}
  function after(ms){stopTimer();timer=e.scheduleSetTimeout(()=>{timer=null;wake();},Math.min(2147483647,Math.max(0,ms)));}
  function onList(data){
    let value;try{value=JSON.parse(data);}catch{return;}
    if(!Array.isArray(value?.schedules))return;
    list=new Map(value.schedules.filter(s=>wire.validID(s?.id)&&Number.isSafeInteger(s.rev)&&s.rev>0).map(s=>[s.id,s]));listed=true;
    return wake();
  }
  // note keeps what the relay just answered, so a list sent before that
  // answer does not ask about the schedule again.
  function note(s){if(isOpen(s))list.set(s.id,s);else list.delete(s.id);}
  function nudge(){
    if(!open||!ready()||failing)return;
    if(run){dirty=true;return;}
    if(timer==null)after(nudgeAfter);
  }
  function wake(){
    if(!ready())return Promise.resolve();
    if(run){again=true;return run;}
    stopTimer();
    const current=(async()=>{
      let next=0;
      do {
        again=dirty=false;failing=false;
        try{next=await sync();failed=1000;}
        catch(error){failing=true;next=e.now()+failed;failed=Math.min(2*failed,retryMax);if(!retryable(error)&&error?.name!=='AbortError')console.warn('scheduled messages: '+String(error?.message||error));}
      } while(again&&ready());
      return next;
    })().then(next=>{run=null;if(!ready())return;if(next)after(next-e.now());if(dirty)nudge();},()=>{run=null;});
    run=current;return current;
  }
  const settled=()=>run;

  // ---- records
  const key=id=>e.scheduledKey(id);
  async function swap(old,next,ops=[],checks=[]){
    try{await e.store.write([{s:'kv',k:key(next.id),v:next},...ops],[{s:'kv',k:key(next.id),v:old},...checks]);return true;}
    catch(error){if(error instanceof StoreConflict)return false;throw error;}
  }
  const set=(row,patch,fields={})=>swap(row,{...row,...fields,held:{...held(row),...patch}});
  async function missing(files){
    for(const f of files||[])if(!keptHere.has(f.sha256)){if(!await e.store.get('files','kept/'+f.sha256))return true;keptHere.add(f.sha256);}
    return false;
  }
  const others=me=>me.devices.filter(d=>d.address!==e.address&&me.human_keys?.includes(d.fingerprint));

  // sync looks at every schedule that differs from the relay's and returns
  // when to look again without news (0: never). One that fails holds back no other.
  async function sync(){
    const me=await e.store.get('kv','person');
    if(!e.ownTopicWriter(me)){open=0;return 0;} // only a person's own human device has schedules
    let failure=null,next=0;
    const fail=error=>{failure=!failure||retryable(failure)?error:failure;},soon=at=>{if(!next||at<next)next=at;};
    try{await receipts();}catch(error){fail(error);}
    try{await resealMoved(me);}catch(error){fail(error);}
    const rows=(await e.scheduledSends(true)),known=new Map(rows.map(r=>[r.id,r])),ids=[];
    open=rows.filter(scheduleOpen).length;
    for(const row of rows.filter(scheduleOpen)) {
      const h=held(row),remote=list.get(row.id),same=remote&&remote.rev===h.rev&&remote.state===h.state&&!h.tried;
      // Not on the relay: given to it, unless its time is here already, when
      // this device sends it itself (scheduledWake).
      if(!scheduleGiven(row)&&!remote){if(row.state!=='pending'||h.synced||h.state==='cancelled'||Date.parse(row.due)<=e.now())continue;} // one withdrawn there stays with this device (withdrawAsk)
      else if(same&&row.state==='needs_review')continue; // the person decides
      else if(same&&h.synced&&h.state==='held'&&!await missing(row.files))continue;
      ids.push(row.id);
    }
    // One closed here already is newer than a list that still has it.
    for(const [id,s] of list){const row=known.get(id);if(!row||!scheduleOpen(row)&&held(row).rev<s.rev)ids.push(id);}
    for(const id of ids) {
      if(!ready())return 0;
      const at=later.get(id),row=known.get(id);
      if(at>e.now()&&!(row&&!held(row).synced)){soon(at);continue;}
      try{const wait=await reconcile(id);if(wait){later.set(id,e.now()+wait);soon(e.now()+wait);}}
      catch(error){if(error instanceof HubError&&error.status===0&&!e.connected)return 0;fail(error);}
    }
    if(failure)throw failure;
    return next;
  }

  // reconcile brings one schedule and the relay's set of it together. What the
  // relay answers decides; a local change is then made on top of it. It returns
  // how long to leave it alone, if it should be.
  async function reconcile(id){
    for(let attempt=0;attempt<4;attempt++) { // each lost race looks again at what won
      const row=await e.scheduledSend(id);
      if(row&&['sent','dispatching'].includes(row.state))return 0;
      let remote=null;
      if(!row||scheduleGiven(row)||list.has(id)) {
        try{remote=await e.call('GET',path(id));note(remote);}
        catch(error) {
          const gone=error instanceof HubError&&error.status===404;
          // What the list says of it may be older than what the relay did since: the next look asks again.
          if(gone||row&&scheduleGiven(row))list.delete(id);
          if(!gone)throw error;
        }
      }
      const result=await once(row,remote);
      if(result!==true)return result||0;
    }
    list.delete(id);
    return 2000;
  }

  // once returns true to look again, or how long to wait (see reconcile).
  async function once(row,remote){
    if(!remote) {
      if(!row)return 0;
      const h=held(row);
      if(h.rev>0)return forgotten(row);
      if(h.tried>0) { // that commit never arrived
        if(await set(row,{tried:0})){e.changed();e.scheduledWake(false);} // its time may be here: then this device sends it
        return true;
      }
      return row.state!=='pending'||Date.parse(row.due)<=e.now()?0:give(row,0);
    }
    if(!isOpen(remote)){if(row)await close(row,remote);return 0;}
    const mine=remote.author===e.address,h=row&&held(row);
    if(row&&h.tried===remote.rev&&mine){await confirm(row.id,remote);return true;} // the answer to that commit was lost
    if(row&&(h.tried>remote.rev||h.rev>remote.rev||mine&&h.rev<remote.rev)) {
      // That commit never arrived, or one side was restored from a backup:
      // what this device shows is given again on top of what the relay has.
      await set(row,{rev:remote.rev,state:remote.state,author:remote.author,tried:0,synced:false});return true;
    }
    if(row?.state==='cancelled')return h.synced?0:withdraw(row,remote);
    if(!row||h.rev<remote.rev)return adopt(row,remote);
    if(h.state!==remote.state){if(await set(row,{state:remote.state,author:remote.author}))e.changed();return true;}
    let wait=0;
    try{await fetchFiles(row,remote);}catch(error){if(retryable(error)||error instanceof StoreConflict)throw error;wait=fileRetry;}
    if(row.state!=='pending'||h.synced&&remote.state==='held')return wait;
    if(h.synced&&!mine&&remote.why!=='author'&&!later.has(row.id))return othersWait;
    return give(row,remote.rev);
  }

  // give seals row and makes it the relay's revision after base.
  async function give(row,base){
    const rev=base+1;
    let seal=await kept(row,rev);
    if(!seal) {
      try{await sealRow(row,rev);}catch(error){return sealFailed(row,error);}
      if(!(seal=await kept(row,rev)))return true; // it changed meanwhile
    }
    let committing=false;
    try {
      for(const c of seal.copies)if(c.relay)for(const f of c.row.files||[])await e.uploadBlob(c.row.to,f.attachment.blob,f.ct);
      await stage(row.id,rev,seal);
      // From here the relay may send it, so this device no longer does: the
      // same record as its own dispatch, so exactly one of them wins.
      if(!await set(row,{tried:rev}))return true;
      committing=true;
      const done=await e.call('PUT',path(row.id),seal.request);
      note(done);await confirm(row.id,done);return true;
    } catch(error) {
      const from=error instanceof HubError,limited=from&&error.status===429;
      if(!from&&committing||retryable(error)&&!limited)throw error; // not known whether it arrived: tried stays, and the relay says
      for(;;) { // refused, or its encrypted file is gone from here: nothing of it counts
        const current=await e.scheduledSend(row.id);
        if(!current||held(current).tried!==rev||await set(current,{tried:0}))break;
      }
      e.changed();e.scheduledWake(false);
      if(limited)throw error; // too many wait there: until one goes, this device sends it itself
      await drop(row.id,rev,rev);
      if(error.code==='schedule_changed')return true;
      if(from&&error.status===413)return sealFailed(row,error); // the relay's limits: the person decides
      throw error; // a newer group record or roster comes by the ordinary sync
    }
  }

  // sealFailed keeps the ordinary sender's words for a schedule that cannot be
  // sealed: waiting for the network or chat records changes nothing the person
  // sees; anything else is theirs to review.
  async function sealFailed(row,error){
    if(error instanceof StoreConflict||error?.code==='scheduled_stale')return true;
    const alone=error?.code==='held_alone';
    if(alone&&!scheduleGiven(row)){await set(row,{synced:true});return 0;}
    if(error?.code==='held_sent') {
      const checks=[];if(await swap(row,{...row,state:'sent',detail:'',diagnostic:''},await e.scheduledReferenceOps(row.files,[],checks),checks))e.changed();
      return 0;
    }
    const refusal=alone?{detail:"A recipient's app needs an update first. Review the schedule.",diagnostic:error.message}:e.scheduledRefusal(error);
    if(refusal.waiting)throw error;
    if(error?.code==='scheduled_ask') {
      if(held(row).rev>0&&!(row=await withdrawAsk(row)))return true;
      refusal.detail+=' This message was not sent.';
    }
    const detail=refusal.detail+(held(row).rev>0&&held(row).state==='held'?' The version saved earlier still goes out at its time.':'');
    if(row.state==='pending'&&await swap(row,{...row,state:'needs_review',detail,diagnostic:refusal.diagnostic}))e.changed();
    return 0;
  }

  // withdrawAsk takes a message for an agent that left the chat, or changed, off
  // the relay: the version there would still go to that agent's device. From
  // then on only this device could send it.
  async function withdrawAsk(row){
    try{note(await e.call('DELETE',path(row.id)+'?rev='+held(row).rev));}
    catch(error){if(error instanceof HubError&&error.status===409&&error.code==='schedule_changed')return null;throw error;} // sent, or changed elsewhere: that decides
    const next={...row,held:{...none,state:'cancelled'}};
    if(!await swap(row,next))return null;
    await drop(row.id,0,held(row).rev);
    return next;
  }

  // forgotten: the relay lost a message it held (a restored backup). Whether
  // it went out is not known, so only the person decides.
  async function forgotten(row){
    if(row.state==='cancelled'){await set(row,{synced:true});await drop(row.id,0,held(row).rev+1);return 0;}
    const {held:_forgotten,...rest}=row;
    if(await swap(row,{...rest,state:'needs_review',detail:'The server no longer has this message, and it is not known whether it was sent. Check the chat.',diagnostic:''}))e.changed();
    return 0;
  }

  async function withdraw(row,remote){
    let done;
    try{done=await e.call('DELETE',path(row.id)+'?rev='+remote.rev);}
    catch(error){if(error instanceof HubError&&error.status===409&&error.code==='schedule_changed')return true;throw error;} // sent, or changed elsewhere: cancelled again on top of that
    note(done);await close(row,done);return 0;
  }

  // confirm records that the relay holds what this device sealed.
  async function confirm(id,remote){
    const seal=await e.store.get('files',sealKey(id,remote.rev));
    for(;;) {
      const row=await e.scheduledSend(id);
      if(!row||held(row).tried!==remote.rev)break;
      // A change made here since it was sealed stays to be given next.
      if(await set(row,{rev:remote.rev,state:remote.state,author:remote.author,tried:0,synced:seal?.row_rev===row.rev},row.state==='pending'?{detail:'',diagnostic:''}:{}))break;
    }
    later.delete(id);
    await drop(id,0,remote.rev-1);
    // The relay holds the files. A waiting copy's stay: this device sends that
    // one itself, once its reader can take it.
    if(seal)await e.store.write([{s:'files',k:sealKey(id,remote.rev),v:{...seal,copies:seal.copies.map(c=>c.relay&&c.row.files?{...c,row:sentFiles(c.row)}:c)}}]);
    e.changed();
  }
  const sentFiles=row=>row.files?{...row,files:row.files.map(f=>({...f,ct:null,uploaded:true}))}:row;

  // basisOf is what a sealed message was sealed against: its audience, every
  // person's current devices and the group's record, and the agent it asks. When
  // it moves, the message is sealed again.
  async function basisOf({conv,topic,ask},checks=[]){
    const {audience,members,events}=await e.scheduledAudience(conv,topic,checks),me=await e.groupRead(checks,'kv','person');
    const group=members.group?{conv,bootstrap:members.group.root.creator.fingerprint,hash:await wire.groupStateHash(members.group.state)}:null;
    return {basis:JSON.stringify({audience,rosters:[...members.values()].map(p=>p.person+' '+p.hash).sort(),self:me.hash,...(group?{group:group.hash}:{}),...(ask?{asked:asked(e.resolveAgent(ask.pid,events,members))}:{})}),group};
  }

  const asked=p=>[p.state,p.held,p.host?.address,p.host?.fingerprint,p.agent_id||''].join(' ');

  // resealMoved marks what this device sealed for an audience or devices that
  // changed since, and what only it could send but another own device can see now.
  async function resealMoved(me){
    const seen=new Map();
    for(const row of await e.scheduledSends()) {
      const h=held(row);
      if(row.state!=='pending'||!h.synced||h.tried||h.rev>0&&h.author!==e.address)continue;
      if(!h.rev){if(others(me).length)await set(row,{synced:false});continue;}
      const seal=await e.store.get('files',sealKey(row.id,h.rev)),scope=row.conv+'/'+row.topic+'/'+(row.ask?.pid||'');
      if(!seen.has(scope))seen.set(scope,await basisOf(row).then(b=>b.basis,()=>'')); // an unreadable chat is met when the relay or the person asks
      if(seen.get(scope)&&seen.get(scope)!==seal?.basis)await set(row,{synced:false});
    }
  }

  // sealRow seals row for the relay's revision rev, through the ordinary sender
  // and all of its checks, and keeps the copies here.
  async function sealRow(row,rev){
    await drop(row.id,rev,rev);
    if((await e.store.byConv('outbox',row.conv)).some(r=>r.lid===row.id))throw Object.assign(Error('This send is already kept here.'),{code:'held_sent'});
    if(!e.scheduledWithin((await e.scheduledAudience(row.conv,row.topic)).audience,row.audience))throw e.scheduledError('scheduled_audience','The audience grew; review the scheduled message.');
    const files=[];for(const f of row.files)files.push({name:f.name,size:f.size,bytes:await e.scheduledFileBytes(f)});
    // Whole seconds there, and never early. Send now, or its time passed
    // before it reached the relay: now.
    const now=e.now(),wanted=Date.parse(row.due),atOnce=wanted<=now,due=atOnce?Math.floor(now/1000):Math.ceil(wanted/1000);
    let sealed=null;
    const beforeStore=async()=>{throw Error('A held message is never stored for sending here.');};
    beforeStore[scheduledDispatch]=row.id;
    beforeStore[scheduledHold]={at:due*1000,keep:async(copies,checks,ops)=>{
      const current=await e.groupRead(checks,'kv',key(row.id));
      if(!current||current.rev!==row.rev||current.state!=='pending')throw e.scheduledError('scheduled_stale','The scheduled message changed.');
      await e.scheduledGuard(row,copies,checks);
      if(copies.some(c=>c.at!==due*1000))throw Error('A held copy names another time.');
      sealed={copies,checks,ops,...await basisOf(row,checks)};
    }};
    await e.scheduledMessage(row,files,beforeStore);
    if(!sealed)throw Error('The scheduled message was not prepared.');
    const copies=[];
    for(const c of sealed.copies) {
      let relay=false;
      if(c.state==='queued') { // the ordinary checks of its reader, as before any handover
        const probe={...c,detail:''};
        if(!await revoked(c))await e.postStored(probe,true); // which may learn that it was removed
        if(await revoked(c)){c.state='not_delivered';c.detail='That device was removed from the server.';}
        else if(probe.state==='waiting'){c.state='waiting';c.detail=probe.detail;}
        else if(probe.state!=='queued')throw Error(probe.detail||'A copy of this message was refused.');
        else if(probe.detail)throw new HubError(0,'',probe.detail);
        else relay=true;
      } else if(c.state==='waiting'&&/^server_unavailable/.test(c.detail||''))throw new HubError(0,'',c.detail); // what it can read is not known now
      // Everyone would see the request but the agent it is for.
      if(row.ask&&!relay&&c.to===row.ask.host)throw alone();
      copies.push({relay,row:c});
    }
    // Only the relay's own copies count: when nobody else can be sent one yet,
    // this device sends the message, once its reader can take it.
    const own=new Set((await e.store.get('kv','person')).devices.map(d=>d.address)),others=copies.filter(c=>!own.has(c.row.to));
    if(!(others.length?others:copies).some(c=>c.relay))throw alone();
    copies.push(...await views(row,rev,due,copies));
    const request={v:1,base:rev-1,due,copies:copies.filter(c=>c.relay).length,...(atOnce?{now:true}:{}),...(sealed.group?{group:sealed.group}:{})};
    await e.store.write([{s:'files',k:sealKey(row.id,rev),v:{held:true,rev,row_rev:row.rev,basis:sealed.basis,request,ops:sealed.ops,copies}}],sealed.checks);
  }

  const alone=()=>Object.assign(Error('This message has no copy the server could send.'),{code:'held_alone'});
  const revoked=async c=>(await e.store.get('kv','revoked-device/'+c.to+'/'+c.recipient_fp))?.fingerprint===c.recipient_fp;

  // views describes the schedule privately to each other human device of this person.
  async function views(row,rev,due,copies){
    const me=await e.store.get('kv','person'),out=[];
    for(const d of others(me)) {
      const pin=await e.store.get('pins',d.address);
      if(!pin||pin.pending||pin.fingerprint!==d.fingerprint||await revoked({to:d.address,recipient_fp:d.fingerprint}))continue; // it gets no ordinary copy either
      const long=new TextEncoder().encode(row.body).length>viewBody&&copies.some(c=>c.relay&&c.row.to===d.address),id=wire.newID();
      const ask=row.ask,view={v:ask?2:1,id:row.id,rev,conv:row.conv,topic:row.topic||'',body:long?'':row.body,body_in_copy:long,reply_to:row.reply_to||'',quote:row.quote||'',due,timezone:row.timezone,
        persons:row.audience.persons,pids:row.audience.pids,author_pid:row.audience.author_pid||'',files:row.files,...(ask?{ask}:{})};
      const envelope=await wire.seal({v:wire.Version2,id,from:e.address,to:d.address,ts:due,kind:'message',sub:wire.SubScheduleView,replica:true,body:JSON.stringify(view)},e.keys,await e.pubOf(pin));
      out.push({relay:true,view:true,row:{id,to:d.address,envelope}});
    }
    return out;
  }

  // kept is what row was sealed as for rev, when it is still what row says and
  // for whom: an interrupted upload goes on with the same bytes.
  async function kept(row,rev){
    const seal=await e.store.get('files',sealKey(row.id,rev));
    if(!seal||seal.row_rev!==row.rev)return null;
    const basis=await basisOf(row).then(b=>b.basis,()=>'');
    return basis===seal.basis?seal:null; // sealing again says what changed
  }
  async function stage(id,rev,seal){
    let batch=[],size=0,first=true;
    const flush=async()=>{await e.call('POST',path(id)+'/copies?rev='+rev+(first?'&first=1':''),'{"copies":['+batch.join(',')+']}');batch=[];size=0;first=false;};
    for(const c of seal.copies)if(c.relay) {
      if(size&&size+c.row.envelope.length>batchBytes)await flush();
      batch.push('{"envelope":'+c.row.envelope+(c.view?',"view":true':'')+'}');size+=c.row.envelope.length+64;
    }
    await flush();
  }
  async function drop(id,from,to){
    const ops=[];
    for(let rev=Math.max(1,from);rev<=to;rev++)if(await e.store.get('files',sealKey(id,rev)))ops.push({s:'files',k:sealKey(id,rev),v:undefined});
    if(ops.length)await e.store.write(ops);
  }

  // close follows the end of the relay's set. What this device sealed becomes
  // its sent message here, exactly as if it had posted the copies.
  async function close(first,remote){
    const id=first.id;
    for(;;) {
      const checks=[],row=await e.scheduledSend(id);if(!row||row.state==='sent')break;
      const sent=remote.state==='sent',ops=[],posted=[];
      const seal=sent&&remote.author===e.address?await e.store.get('files',sealKey(id,remote.rev-1)):null; // the relay's last step was sending it
      const already=(await e.store.byConv('outbox',row.conv)).some(r=>r.lid===id);
      if(seal&&!already) {
        let order=Math.max(await e.outboxOrderMark(),e.outboxOrderSeen||0,e.now());
        const rows=seal.copies.filter(c=>!c.view).map(c=>c.relay?(posted.push(c.row.id),{...sentFiles(c.row),state:'custody',detail:'',handover_started:true,send_order:++order}):{...c.row,send_order:++order});
        for(const r of rows){if(await e.groupRead(checks,'outbox',r.id))throw Error('Local send id already exists.');ops.push({s:'outbox',k:r.id,v:r});}
        // A receipt may have come before its row did (receipts).
        ops.push(...seal.ops,...posted.map(k=>({s:'kv',k:receiptKey(k),v:{id:k}})),...e.outboxOrderOps(order),...await e.reminderReplyOps(rows,checks));
      }
      if(row.state!=='cancelled')ops.push(...await e.scheduledReferenceOps(row.files,[],checks));
      const late=sent&&!held(row).synced&&seal?.row_rev!==row.rev;
      if(await swap(row,{...row,rev:row.rev+1,state:sent?'sent':'cancelled',detail:late?'It was sent before the last change reached the server.':'',diagnostic:'',
        held:{rev:remote.rev,state:remote.state,author:remote.author,tried:0,synced:true}},ops,checks)) {
        e.changed(true,row.conv);
        if(ops.some(o=>o.s==='outbox')) {
          e.queueOutbox(); // a copy that waited for its reader
          if(row.ask)e.retryHeld().catch(()=>{}); // its agent may have answered before this device knew it was sent
        }
        break;
      }
    }
    later.delete(id);
    await drop(id,0,remote.rev);
    await receipts();
  }
  // receipts asks once what became of each copy the relay posted for this
  // device: a receipt that came before the row was stored is not repeated.
  async function receipts(){
    for(const {id} of await e.store.prefix('kv','held-receipt/')) {
      try{const r=await e.call('GET','/v1/messages/'+id);if(r?.state)await e.setOutState(id,r.state);}
      catch(error){if(retryable(error))throw error;}
      await e.store.write([{s:'kv',k:receiptKey(id),v:undefined}]);
    }
  }

  // adopt shows here what another device of this person scheduled or changed. A
  // change made here meanwhile gives way to the one the relay took.
  async function adopt(row,remote){
    let v;
    try{v=await openView(remote);}
    catch(error) {
      const removed=error.code==='held_author'&&remote.why==='author';
      if(error.code!=='held_unread'&&!removed)throw error; // of a new device too: this person's record comes by the ordinary sync
      if(row)return unreadable(row,remote);
      // Nothing readable says what it is: its author's device was removed
      // before this one saw it. The relay does not send it as it is.
      return fileRetry;
    }
    const checks=[],files=v.files.map(f=>({sha256:f.sha256,size:f.size,name:f.name}));
    const audience={persons:v.persons,pids:v.pids,...(v.author_pid?{author_pid:v.author_pid}:{})};
    const next={id:v.id,conv:v.conv,topic:v.topic,body:v.body,...(v.reply_to?{reply_to:v.reply_to}:{}),...(v.quote?{quote:v.quote}:{}),due:new Date(v.due*1000).toISOString(),timezone:v.timezone,
      rev:(row?.rev||0)+1,state:'pending',audience,files,...(v.ask?{ask:v.ask}:{}),...(row&&!held(row).synced&&held(row).rev>0?{detail:'Changed on another of your devices.'}:{}),
      held:{rev:remote.rev,state:remote.state,author:remote.author,tried:0,synced:true}};
    const ops=await e.scheduledReferenceOps(row?.files,files,checks);
    if(await swap(row||undefined,next,ops,checks)){later.delete(v.id);await drop(v.id,0,remote.rev);e.changed();}
    return true;
  }
  // unreadable: another device changed the message and this one cannot read what
  // it says now. It shows what it knew, and the person saves that over the
  // change or cancels it.
  async function unreadable(row,remote){
    const detail=remote.state==='held'?'It was changed on another of your devices, and that change cannot be read here. The changed version still goes out at its time. Save this one over it, or cancel it.'
      :'It was changed on a device that is no longer yours, and that change cannot be read here. Check the message and save it again, or cancel it.';
    if(await swap(row,{...row,rev:row.rev+1,state:'needs_review',detail,diagnostic:'',held:{rev:remote.rev,state:remote.state,author:remote.author,tried:0,synced:true}}))e.changed();
    return true;
  }
  // authorOf is the key of the device that sealed remote. Only a current human
  // device of this person can say what the person scheduled.
  async function authorOf(remote){
    const me=await e.store.get('kv','person'),d=me.devices.find(d=>d.address===remote.author),pin=d&&await e.store.get('pins',d.address);
    if(!d||!me.human_keys?.includes(d.fingerprint)||!pin||pin.pending||pin.fingerprint!==d.fingerprint)throw coded('held_author','Its author is not a current device of this person.');
    return e.pubOf(pin);
  }
  const coded=(code,message)=>Object.assign(Error(message),{code});
  // openView reads remote's description for this device.
  async function openView(remote){
    const author=await authorOf(remote);let view=null,ordinary=null;
    try {
      for(const c of remote.copies||[]) {
        const n=await wire.open(c.envelope,e.keys,e.address,author);
        if(c.view&&n.sub===wire.SubScheduleView)view=wire.parseScheduleView(n.body);
        else if(!c.view&&!n.sub&&n.lid===remote.id)ordinary=n;
      }
    } catch(error){throw coded('held_unread',String(error?.message||error));}
    // The relay names the revision; the author's own words must be about it, or
    // an older version could come back as the newest.
    if(!view||view.id!==remote.id||view.rev!==remote.rev)throw coded('held_unread','No description of it for this device.');
    if(view.body_in_copy) {
      if(!ordinary||ordinary.ts!==view.due||ordinary.conv!==view.conv||(ordinary.topic||'')!==view.topic)throw coded('held_unread','Its text is not readable here.');
      view.body=ordinary.body;
    }
    return view;
  }
  // fetchFiles keeps here the files of a schedule made on another device, so
  // this one can show it, change it and seal it again.
  async function fetchFiles(row,remote){
    if(remote.author===e.address||!await missing(row.files))return;
    const author=await authorOf(remote);
    for(const c of remote.copies||[])if(!c.view)for(const a of (await wire.open(c.envelope,e.keys,e.address,author)).attachments) {
      const k='kept/'+a.sha256;
      if(!row.files.some(f=>f.sha256===a.sha256&&f.size===a.size)||await e.store.get('files',k))continue;
      if(a.size>wire.BrowserMaxFile)throw Error('A file of this message is too large to keep in this browser.');
      const ct=await e.getBytes('/v1/blobs/'+a.blob.id+'/data',a.blob.size);
      if(ct.length!==a.blob.size||wire.hex(await wire.sha256(ct))!==a.blob.sha256)throw Error('The file is not the one that was scheduled.');
      await e.store.write([{s:'files',k,v:{attachment:a,ct}}],[{s:'files',k,v:undefined}]);
    }
    if(await missing(row.files))throw Error('Its files are not in this device\'s copy.');
    e.changed();
  }
  return {connected,disconnected,onList,wake,nudge,settled};
}
