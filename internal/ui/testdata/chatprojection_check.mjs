import { Engine, memoryStore, openIDB } from '../static/engine.mjs';
import { projectDeviceThreads, readThreadRows, readChatView } from '../static/chatprojection.mjs';
let checks=0;const check=(yes,why)=>{if(!yes)throw Error(why);checks++;};
const browser=typeof window!=='undefined',name='chat-projection-'+Date.now(),store=browser?await openIDB(name):memoryStore();
const engine=new Engine({store,base:'https://synthetic.invalid',fetch:async()=>{throw Error('No network during saved chat read');}});
engine.address='owner/desk';engine.fp='a'.repeat(64);
const peer='other/desk',id='1'.repeat(32),answer='2'.repeat(32),conv='3'.repeat(64);
await store.write([
 {s:'outbox',k:id,v:{v:1,id,to:peer,kind:'question',body:'selected question',at:1000,state:'delivered'}},
 {s:'inbox',k:answer,v:{v:1,id:answer,from:peer,fp:'b'.repeat(64),kind:'answer',body:'selected answer',reply_to:id,at:2000,read:true}},
 {s:'outbox',k:'c',v:{v:3,id:'c',control:true,aside:true,sub:'revision',to:peer,at:3000,ref:{id,fingerprint:engine.fp},body:'{"rev":1,"text":"edited question"}'}},
 {s:'inbox',k:'dm',v:{v:2,id:'dm',conv,from:peer,at:1000,body:'selected DM'}},
]);
// Forty MiB of unrelated history must not be materialized by a selected read.
const payload='x'.repeat(2048);
for(let start=0;start<20000;start+=500){
 const ops=[];
 for(let i=start;i<start+500;i++)ops.push({s:i%2?'inbox':'outbox',k:'unrelated-'+i,v:{v:i%2?2:1,id:'unrelated-'+i,conv:i%2?'other-conv':undefined,from:'another/device',to:'another/device',at:i,kind:'message',body:payload}});
 await store.write(ops);
}
const all=store.all.bind(store);store.all=async s=>{if(['inbox','outbox'].includes(s))throw Error('Unscoped '+s+' read');return all(s);};
const started=performance.now(),view=await engine.thread(id),threadMS=performance.now()-started;
check(view.peer===peer&&view.messages.length===2,'selected thread ignores unrelated history');
check(view.messages.find(m=>m.id===id).edited&&view.messages.find(m=>m.id===id).text==='edited question','selected thread applies its same-peer revision');
const rows=await readThreadRows(store,id);check(rows.inbox.length===1&&rows.outbox.length===2,'thread index includes same-peer controls');
// Opening a stored answer also triggers the one-shot delivery refresh.
// It must use the same scoped rows as the thread, even with a large archive.
{
 const original=await store.get('outbox',id),called=[],call=engine.call;
 await store.write([{s:'outbox',k:id,v:{...original,state:'custody'}}]);
 engine.call=async(method,path)=>{called.push([method,path]);return null;};
 try{await engine.refreshThread(answer);}finally{engine.call=call;}
 check(called.length===1&&called[0][0]==='GET'&&called[0][1]==='/v1/messages/'+id,'refresh follows only the selected answer to its outgoing parent');
 await store.write([{s:'outbox',k:id,v:original}]);
}
const dmStart=performance.now(),dm=await readChatView(store,{me:null,fingerprint:engine.fp},conv),dmMS=performance.now()-dmStart;
check(dm.inbox.length===1&&dm.outbox.length===0&&dm.inbox[0].id==='dm','DM query loads only selected message rows');
// A metadata change updates the peer index in the same transaction; original
// transport endpoints still win over old copied metadata.
await store.write([{s:'inbox',k:answer,v:{...await store.get('inbox',answer),device_history:{peer:'wrong/device',direction:'out'}}}]);
check((await readThreadRows(store,id)).inbox.length===1,'native original ignores stale peer metadata');
await store.write([{s:'inbox',k:'imported',v:{v:1,id:'imported',from:'owner/phone',history:true,replica:true,at:4000,kind:'question',device_history:{peer,direction:'out'}}}]);
check((await store.byThreadPeer('inbox',peer)).some(m=>m.id==='imported'),'imported own-history uses its verified projected peer');

const shared=engine.address, key='b'.repeat(64), host={host:peer,fingerprint:key,agent_id:''};
const sample=(id,fields={})=>({v:1,id,at:1000,kind:'message',...fields});
await store.write([
 {s:'outbox',k:'self',v:sample('self',{from:shared,to:shared,fp:engine.fp})},
 {s:'inbox',k:'self',v:sample('self',{from:shared,fp:engine.fp})},
 {s:'outbox',k:'collision',v:sample('collision',{from:shared,to:shared,fp:engine.fp})},
 {s:'inbox',k:'collision',v:sample('collision',{from:peer,fp:key})},
 {s:'outbox',k:'legacy',v:sample('legacy',{to:peer,kind:'question',destination:{...host,fingerprint:''}})},
 {s:'inbox',k:'legacy-status',v:sample('legacy-status',{from:peer,fp:key,kind:'answer',reply_to:'legacy',destination:host})},
 {s:'outbox',k:'ambiguous',v:sample('ambiguous',{to:peer,kind:'question',destination:{...host,fingerprint:''}})},
 {s:'inbox',k:'ambiguous-first',v:sample('ambiguous-first',{from:peer,fp:key,kind:'result',reply_to:'ambiguous',destination:host})},
 {s:'inbox',k:'ambiguous-second',v:sample('ambiguous-second',{from:peer,fp:key,kind:'message',status:'progress',reply_to:'ambiguous',destination:{...host,fingerprint:'c'.repeat(64)}})},
]);
const relevant=await readThreadRows(store,'legacy');
for(const table of ['inbox','outbox'])relevant[table].push(...(await store.byThreadPeer(table,shared)));
const saved=projectDeviceThreads(relevant,{address:shared,fingerprint:engine.fp,erased:()=>false}).flat();
check(saved.filter(m=>m.id==='self').length===1,'own transport copies appear once');
check(saved.filter(m=>m.id==='collision').length===2,'an unrelated original with the same ID stays visible');
check(saved.find(m=>m.id==='legacy').destination.fingerprint===key,'the exact legacy result identifies the host key');
check(saved.find(m=>m.id==='ambiguous').destination.fingerprint==='','conflicting legacy results do not select a host key');

const chain=Array.from({length:30000},(_,i)=>({v:1,id:String(i),from:peer,at:i,reply_to:i?String(i-1):'',kind:'message'}));
const chainStart=performance.now(),groups=projectDeviceThreads({inbox:chain,outbox:[]},{address:engine.address,fingerprint:engine.fp,erased:()=>false}),chainMS=performance.now()-chainStart;
check(groups.length===1&&groups[0].length===chain.length,'long reply chain grouped once without copying each bucket');
// Plain replies under a deleted first message have no destination. Newest-first
// rows once overflowed the stack; oldest-first rows re-walked the chain per reply.
let orphanMS=0;
for(const newest of [true,false]){
 const orphan=Array.from({length:20000},(_,i)=>({v:1,id:'o'+i,from:peer,fp:'b'.repeat(64),at:i,reply_to:i?'o'+(i-1):'',kind:'message'}));
 if(newest)orphan.reverse();
 const start=performance.now(),projected=projectDeviceThreads({inbox:orphan,outbox:[]},{address:engine.address,fingerprint:engine.fp,erased:m=>m.id==='o0'}),ms=performance.now()-start;orphanMS=Math.max(orphanMS,ms);
 check(projected.length===1&&projected[0].length===orphan.length-1&&projected[0].every(m=>m.destination===null),'replies under a deleted root stay one thread without a destination');
 check(ms<5000,'deleted-root chain resolves in linear time ('+Math.round(ms)+' ms)');
}
// A colliding peer row with a repeated ID ends the walk and inherits nothing;
// the other row of the cycle still resolves through its own walk.
for(const extra of [[{v:1,id:'ca',kind:'question',to:peer,recipient_fp:'b'.repeat(64),at:3}],[{v:1,id:'ca',reply_to:'cq',kind:'message',to:peer,at:3},{v:1,id:'cq',kind:'question',to:peer,recipient_fp:'b'.repeat(64),at:0}]]){
 const looped=[{v:1,id:'ca',reply_to:'cb',kind:'message',from:peer,fp:'b'.repeat(64),at:1},{v:1,id:'cb',reply_to:'ca',kind:'message',from:peer,fp:'b'.repeat(64),at:2}];
 const rows=projectDeviceThreads({inbox:looped,outbox:extra},{address:engine.address,fingerprint:engine.fp,erased:()=>false}).flat();
 check(rows.find(m=>m.id==='ca'&&m.stored_in).destination===null&&rows.find(m=>m.id==='cb').destination?.fingerprint==='b'.repeat(64),'a repeated ID never lends the colliding row a destination');
}
store.close();if(browser)await new Promise((resolve,reject)=>{const r=indexedDB.deleteDatabase(name);r.onsuccess=resolve;r.onerror=()=>reject(r.error);});
const result={ok:true,checks,unrelated:20000,thread_ms:threadMS,dm_ms:dmMS,chain_ms:chainMS,orphan_ms:orphanMS};
if(browser)window.chatProjectionResult=result;else console.log(JSON.stringify(result));
