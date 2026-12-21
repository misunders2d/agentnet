// MEL-952: a delayed older direct message must not outrank a newer group in
// Recent, now or after a cold reload. Real signed turns, synthetic world.
import {Engine} from '../static/engine.mjs';
import * as wire from '../static/wire.mjs';
import {world,check,checks} from './human_engine_check.mjs';
import model from './comic_model.mjs';

const start=1790000000000;
let clock=start;
const w=await world(),{alice:a,bob:b}=w;
const names=[wire.CapEnv2,wire.CapPerson,wire.CapAgentIdentity,wire.CapHumanParticipation,wire.CapGroupHumanParticipation,wire.CapGroupInvitationControl,wire.CapGroup,wire.CapRoom,wire.CapConversationAudience];
for(const e of w.users){e.now=()=>clock;e.realm='f'.repeat(32);await w.caps(e,names);}
const group=await b.createGroup('Newer group');
const invited=await b.inviteGroup({conv:group,person:a.me.person});
await w.drain(a);await a.decideGroup({id:invited.id,accept:true});await w.drain(b);
if(b.recoveringGroups)await b.recoveringGroups;
await b.recoverGroupIntents();await w.drain(a);await a.retryHeld();await w.drain(a);

// Sent first, delivered last: the direct message arrives after the group's.
const at=s=>{clock=start+s*1000;};
at(30);await a.sendDM({conv:w.conv,body:'hello'});await w.drain(b);
at(60);await b.sendDM({conv:w.conv,body:'older direct message'});
at(120);await b.sendDM({conv:group,body:'newer group message'});
at(180);await w.drain(a,env=>env.ts>=start/1000+120);
at(240);await w.drain(a);

const recent=async e=>{const o=await e.overview();return {o,rows:model.chatList(o,{}).map(r=>[r.key,r.last,r.lastAt])};};
const want=[['dm:'+group,'newer group message',new Date(start+120000).toISOString()],['person:'+b.me.person,'older direct message',new Date(start+60000).toISOString()]];
const verify=async(e,when)=>{
  const {o,rows}=await recent(e),dm=o.dms.find(d=>d.id===w.conv);
  check(JSON.stringify(rows.map(r=>[r[0],r[1],new Date(r[2]).toISOString()]))===JSON.stringify(want),when+': Recent follows the signed send, got '+JSON.stringify(rows));
  check(o.dms[0].id===group,when+': the host list itself has the same order');
  check(dm.unread===1&&dm.last==='older direct message',when+': the late message stays unread and visible');
};
const late=(await a.store.all('inbox')).find(m=>m.body==='older direct message');
check(late.at===start+240000&&late.ts===start/1000+60,'the fixture arrival is later than the signed send');
await verify(a,'open app');

// The same saved store under a new Engine is what reopening the app reads.
const cold=new Engine({store:a.store,now:()=>clock,base:a.base,fetch:a.fetch});
Object.assign(cold,{keys:a.keys,address:a.address,pub:a.pub,fp:a.fp,me:a.me,realm:a.realm,connected:false});
await verify(cold,'cold reload');

// A sender's clock ahead of ours counts from the arrival: it never holds a
// chat above later turns.
at(300);const ahead=await w.from(b,a,{body:'clock ahead',origin:'ui',ts:start/1000+86400,attachments:[]});await w.receive(ahead,a);
check((await recent(a)).rows[0][1]==='clock ahead','a turn just received is the newest activity');
at(360);await b.sendDM({conv:group,body:'after it'});await w.drain(a);
const {rows}=await recent(a);
check(rows[0][1]==='after it'&&new Date(rows[1][2]).getTime()===start+300000,'a future-dated turn counts from its arrival, got '+JSON.stringify(rows));
// Our own turn keeps its acceptance time.
at(420);await a.sendDM({conv:w.conv,body:'mine'});
const own=(await recent(a)).rows[0];
check(own[0]==='person:'+b.me.person&&new Date(own[2]).getTime()===start+420000,'a local turn counts from its acceptance, got '+JSON.stringify(own));
console.log(JSON.stringify({ok:true,checks}));
