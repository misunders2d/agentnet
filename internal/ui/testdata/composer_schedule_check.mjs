import assert from 'node:assert/strict';
import {stripTypeScriptTypes} from 'node:module';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../web/src/features/Composer.schedule-model.ts',import.meta.url),'utf8');
const model=await import('data:text/javascript,'+encodeURIComponent(stripTypeScriptTypes(source)));
const {captureSchedule,submitSchedule,localScheduleTime,scheduleDue,scheduleReason,scheduleEdit,unchangedScheduledFiles}=model;
const file=new File(['real bytes'],'same.txt'),draft={text:'[@Casey](agentnet:person/abc) exact',topic:'topic',replyTo:'reply',files:[{key:'one',file,name:file.name,size:file.size,type:''}]};
const audience={persons:['person'],pids:['pid'],author_pid:'author'};
const due=Date.now()+3600000,id='a'.repeat(32);
const attempt=captureSchedule(id,'conv',draft.text,draft,new Date(due).toISOString(),'UTC',audience);
audience.persons.push('widened');draft.text='new typing';
assert.deepEqual(attempt.payload.audience.persons,['person']);assert.notEqual(attempt.draft.text,draft.text);
let stage=0,created=0,rows=new Map(),posts=[];
const api={stage:async f=>{assert.equal(f,file);return 'stage'+(++stage)},discard:async()=>{},createSchedule:async payload=>{
 posts.push(structuredClone(payload));assert.equal(payload.files[0],'stage'+stage);
 const canonical=JSON.stringify({...payload,files:['verified exact bytes']});
 if(rows.has(payload.id)&&rows.get(payload.id)!==canonical)throw Object.assign(Error('conflict'),{code:'scheduled_id_conflict'});
 rows.set(payload.id,canonical);if(!created++)throw Error('response lost');return {id:payload.id,state:'pending'};
}};
await assert.rejects(submitSchedule(api,attempt),/response lost/);assert.equal(rows.size,1);
await submitSchedule(api,attempt);assert.equal(rows.size,1);assert.equal(stage,2);assert.equal(posts[0].id,posts[1].id);
assert.deepEqual({...posts[0],files:undefined},{...posts[1],files:undefined});
const changed=captureSchedule(id,'conv','different',attempt.draft,attempt.payload.due,'UTC',attempt.payload.audience);
await assert.rejects(submitSchedule(api,changed),/conflict/);assert.equal(rows.size,1);
assert.throws(()=>captureSchedule(id,'conv','text',draft,new Date(0).toISOString(),'UTC',audience),/future/);
assert.equal(scheduleDue(localScheduleTime(new Date(due))).slice(0,16),new Date(due).toISOString().slice(0,16));
const current={...attempt.draft,text:'new typing',files:[...attempt.files,{key:'two',file:new File(['new'],'new.txt')}]};
assert.equal(unchangedScheduledFiles(current,attempt).length,1);assert.equal(current.text,'new typing');assert.equal(current.files.length,2);
assert.equal(unchangedScheduledFiles({...current,newTopic:true},attempt),null);
assert.equal(unchangedScheduledFiles({...current,topic:'other'},attempt),null);
assert.equal(unchangedScheduledFiles({...current,files:[{...attempt.files[0],file:new File(['changed'],'same.txt')}]},attempt).length,0);
const row={id,rev:4,conv:'conv',topic:'topic',body:'old',due:attempt.payload.due,timezone:'UTC',audience:attempt.payload.audience,files:[{name:'same.txt',size:10,sha256:'x'}]};
const edit=scheduleEdit(row,'edited',attempt.payload.due,'UTC',false);
assert.equal(edit.rev,4);assert(!('audience'in edit));assert(!('files'in edit));
assert.deepEqual(scheduleEdit(row,'edited',attempt.payload.due,'UTC',true,audience).files,[]);
assert.equal(scheduleEdit(row,'edited',attempt.payload.due,'UTC',false,audience).audience,audience);
const eligible={supported:true,conv:'conv',ordinary:true};assert.equal(scheduleReason(eligible),'');
for(const flag of ['frozen','visitor','gone','missing','followup'])assert(scheduleReason({...eligible,[flag]:true}),flag);
assert(scheduleReason({...eligible,ordinary:false}));assert(scheduleReason({...eligible,supported:false}));
{
 // Two tagged agents in a topic the message opens: one save, a copy each.
 let n=0;const newID=()=>(++n).toString(16).padStart(32,'0'),fresh=model.scheduleTopic({...attempt.draft,topic:'old',newTopic:true},newID);
 const two=captureSchedule(id,'conv','ask both',fresh,attempt.payload.due,'UTC',attempt.payload.audience,['p1','p2'],newID),[a,b]=two.payloads;
 assert.equal(two.payload,a);assert.equal(a.id,id);assert.notEqual(b.id,id);assert.deepEqual([a.ask_pid,b.ask_pid],['p1','p2']);assert.equal(a.kind,'question');assert(a.send_group&&a.send_group===b.send_group);assert.equal(a.topic,fresh.topic);assert.notEqual(a.topic,'old');assert.equal(b.topic,a.topic);
 const alone=captureSchedule(id,'conv','ask one',attempt.draft,attempt.payload.due,'UTC',attempt.payload.audience,['p1'],newID);assert.equal(alone.payloads.length,1);assert(!('send_group' in alone.payload));assert(!('ask_pid' in attempt.payload));
 const sent=[],cancelled=[];let refuse=true,lost=false;
 const api={stage:async()=>'s'+sent.length,discard:async()=>{},createSchedule:async p=>{sent.push(p);if(refuse&&p.id===b.id)throw Error('The scheduled message is unavailable or could not be saved.');return {id:p.id,rev:3,state:'pending'};},cancelSchedule:async(...x)=>{if(lost)throw Error('offline');cancelled.push(x);return {id:x[0],rev:4,state:'cancelled'};},schedule:async id=>({id,rev:3,state:'pending'})};
 await assert.rejects(submitSchedule(api,two),e=>model.scheduleRefused(e));assert.deepEqual(cancelled,[[id,3]],'the copy already saved is taken back');
 lost=true;await assert.rejects(submitSchedule(api,two),e=>!model.scheduleRefused(e)&&/may still be sent/.test(model.scheduleSaveNote(e)));
 refuse=false;sent.length=0;assert.equal((await submitSchedule(api,two)).id,id);assert.deepEqual(sent.map(p=>p.id),[id,b.id]);assert.notEqual(sent[0].files[0],sent[1].files[0],'each copy has its own files');
 await assert.rejects(submitSchedule({...api,createSchedule:async p=>({id:p.id,state:'cancelled'})},alone),e=>model.scheduleRefused(e));
 // Afterwards the composer is back where it was, not in a topic that does not exist yet.
 const current={...attempt.draft,topic:'old',newTopic:true},left=model.clearScheduledDraft({...current,text:two.draft.text},two);assert.equal(left.newTopic,false);assert.equal(left.topic,'old');assert.equal(left.text,'');
 const typed=model.clearScheduledDraft({...current,text:'more'},two);assert.equal(typed.newTopic,true);assert.equal(typed.text,'more');
 const same=(asks,draft=fresh)=>model.sameSchedule(two,'ask both',draft,asks,localScheduleTime(new Date(a.due)),a.audience);assert(same(['p1','p2']));assert(same(['p1','p2'],{...fresh,topic:'newer'}));assert(!same(['p1']));assert(!same(['p1','p2'],{...fresh,newTopic:false}));
}
console.log('PASS real scheduling model: immutable payload/files/audience; lost response same-ID re-stage one row; conflict/past guards; changed draft/file/topic; edits retain audience/files; eligibility/timezone');
const opaque={workspace:'bound-host',name:file.name,size:file.size,arrayBuffer:()=>file.arrayBuffer()};
await submitSchedule({stage:async()=>opaque,discard:async()=>{},createSchedule:async p=>{assert.equal(p.files[0],opaque,'browser opaque wrapper remains unmodified');assert.equal(new TextDecoder().decode(await p.files[0].arrayBuffer()),'real bytes');return{id:p.id};}},attempt);
assert.throws(()=>scheduleEdit({...row,files:[]},'',attempt.payload.due,'UTC',false),/message|attachment/);
console.log('PASS browser same-host opaque File handle preserves actual bytes, and empty edit is refused');
const previousTZ=process.env.TZ;
try {
 process.env.TZ='America/New_York';
 assert.throws(()=>scheduleDue('2030-02-30T12:00'),'a normalized invalid date is not the chosen day');
 assert.throws(()=>scheduleDue('2030-03-10T02:30'),'DST gap must not silently become 03:30');
 assert.equal(scheduleDue('2030-03-10T03:30'),'2030-03-10T07:30:00.000Z');
 assert(model.scheduleSummary('2030-01-20T14:45').includes('UTC−05:00'));
 assert(model.scheduleSummary('2030-07-20T14:45').includes('UTC−04:00'));
 assert(model.scheduleSummary('2030-11-03T06:30:00.000Z').includes('UTC−05:00'),'saved absolute instant keeps its actual DST offset');
 assert.throws(()=>scheduleDue(''));
} finally { if(previousTZ===undefined)delete process.env.TZ;else process.env.TZ=previousTZ; }
