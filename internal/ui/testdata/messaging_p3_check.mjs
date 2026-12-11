import assert from "node:assert/strict";
import {runInNewContext} from "node:vm";
import {stripTypeScriptTypes} from "node:module";
import {readFile} from "node:fs/promises";
import {Engine,memoryStore,deliveryOf,deliveryFor,outText} from "../static/engine.mjs";
const cases=JSON.parse(await readFile(new URL("delivery_vectors.json",import.meta.url)));
for(const v of cases)assert.equal(deliveryFor(v.copies,v.target||""),v.want,v.name);
// A message asked of the agent on one device is delivered when that device has it.
{
 const copy=(to,state,extra={})=>({to,person:to.split("/")[0],own:to.startsWith("me/"),state,...extra});
 for(const [name,target,copies,want] of [
  ["own target still offline","me/desk",[copy("me/desk","custody"),copy("me/phone","delivered"),copy("bob/desk","delivered")],"custody"],
  ["own target delivered, replicas offline","me/desk",[copy("me/desk","delivered"),copy("me/phone","custody")],"delivered"],
  ["peer target still offline","bob/desk",[copy("bob/desk","custody"),copy("bob/phone","delivered"),copy("me/phone","delivered")],"custody"],
  ["peer target delivered, siblings offline","bob/desk",[copy("bob/desk","delivered"),copy("bob/phone","custody"),copy("me/phone","queued")],"delivered"],
  ["group: another person still counts","bob/desk",[copy("bob/desk","delivered"),copy("bob/phone","custody"),copy("carol/desk","custody"),copy("carol/phone","queued")],"custody"],
  ["group: everyone has it","bob/desk",[copy("bob/desk","delivered"),copy("bob/phone","queued"),copy("carol/desk","delivered"),copy("carol/phone","custody")],"delivered"],
  ["group: own target, the others have it","me/desk",[copy("me/desk","custody"),copy("me/phone","delivered"),copy("carol/desk","delivered")],"custody"],
  ["suspended target is not delivered","bob/desk",[copy("bob/desk","custody",{suspended:true}),copy("bob/phone","delivered"),copy("carol/desk","delivered")],"custody"],
  ["suspended own target","me/desk",[copy("me/desk","waiting",{suspended:true}),copy("me/phone","delivered")],"waiting"],
  ["another person's suspended device never counts","bob/desk",[copy("bob/desk","delivered"),copy("carol/desk","custody",{suspended:true})],"delivered"],
  ["target of no known person drops nobody else's","bob/desk",[copy("bob/desk","delivered",{person:""}),copy("carol/desk","custody",{person:""})],"custody"],
 ]) assert.equal(deliveryFor(copies,target),want,name);
 const plain=[copy("bob/desk","custody"),copy("bob/phone","delivered"),copy("me/phone","custody")];
 for(const target of ["","me/laptop",undefined]) {assert.equal(deliveryFor(plain,target),deliveryOf(plain),"no copy for target "+target);assert.equal(deliveryFor(plain,target),"delivered");}
 assert.equal(deliveryFor([],"bob/desk"),"");
 const frozen=Object.freeze([Object.freeze(copy("me/desk","delivered",{suspended:true}))]);assert.equal(deliveryFor(frozen,"me/desk"),"delivered","copies are not changed");
 // As the conversation shows it: the message's own target decides.
 const engine=new Engine({store:memoryStore(),base:"https://synthetic.invalid",fetch:()=>{throw Error("No network");}}),conv="c".repeat(64);
 engine.me={person:"me",devices:[{address:"me/browser"},{address:"me/desk"},{address:"me/phone"}]};
 const row=(id,to,state,target)=>({id,lid:target?"asked":"plain",conv,to,person:to.split("/")[0],state,at:1,...(target?{target:{address:target}}:{})});
 const shown=await engine.convMessages(conv,[],[row("1","bob/desk","custody","bob/desk"),row("2","bob/phone","delivered","bob/desk"),row("3","bob/desk","custody"),row("4","bob/phone","delivered")]);
 const by=lid=>shown.find(m=>m.lid===lid).delivery;
 assert.equal(by("asked"),"custody");assert.equal(by("plain"),"delivered");
}
const store=memoryStore(),e=new Engine({store,base:"https://synthetic.invalid",fetch:()=>{throw Error("No network");}}),id="a".repeat(32);
await store.write([{s:"outbox",k:id,v:{id,state:"custody",body:"hello"}}]);
await e.dispatch("receipt",JSON.stringify({id,state:"delivered",seq:1}));
assert.equal((await store.get("outbox",id)).state,"delivered");
await e.receiverOutboxProgress({id,state:"custody",body:"hello"},true);
assert.equal((await store.get("outbox",id)).state,"delivered","late POST response cannot undo pushed delivery");
for(const state of ["waiting","failed","not_delivered","delivered"]){
 await store.write([{s:"outbox",k:id,v:{id,state}}]);
 await e.dispatch("receipt",JSON.stringify({id,state:"expired",seq:2}));
 assert.equal((await store.get("outbox",id)).state,state);
}
await store.write([{s:"outbox",k:id,v:{id,state:"quarantined"}}]);
await e.dispatch("receipt",JSON.stringify({id,state:"delivered",seq:3}));
assert.equal((await store.get("outbox",id)).state,"delivered");
await e.dispatch("receipt",JSON.stringify({id:"b".repeat(32),state:"delivered",seq:9}));
assert.equal(await store.get("kv","receipt-cursor"),9);
for(const bad of ["no JSON",JSON.stringify({id,state:"done",seq:10}),JSON.stringify({id,state:"expired",seq:0}),JSON.stringify({id,state:"expired",seq:10,extra:true})]) await e.dispatch("receipt",bad);
assert.equal(await store.get("kv","receipt-cursor"),9,"invalid events do not advance the cursor");
let flushed = 0;
e.refreshTyping = async () => {}; e.fillListed = async () => {}; e.retryHeld = async () => {};
e.flushOutbox = async () => { flushed++; };
await e.dispatch("members", JSON.stringify({members:[]}));
assert.equal(flushed,1,"updated signed caps/member event retries waiting copies before any ping");
// Execute each shipped selector: a waiting original member is never confused
// with the guest host, and an ambiguous display label grants no DM target.
const me={person:"me",label:"Self",state:"self",address:"self/desk"},bob={person:"bob",label:"Bob",address:"bob/desk"},carol={person:"carol",label:"Carol",address:"carol/phone"};
for(const skin of ["comic"]) {
  const source=await readFile(new URL("../web/src/features/RoomPanel.model.ts",import.meta.url),"utf8");
  const fn=source.match(/export function guestUpdatePeople[\s\S]*?\n}/)[0].replace("export ","");
  const select=runInNewContext("("+stripTypeScriptTypes(fn)+")");
  const result=select(["Bob"],[carol,bob,me],"me");assert.equal(result.length,1,skin);assert.equal(result[0].address,"bob/desk",skin);
  assert.equal(select(["Self"],[carol,bob,me],"me").length,0,skin+" never opens a DM to self");
  assert.equal(select(["Bob"],[carol,bob,{...bob,person:"other",address:"other/phone"}],"me").length,0,skin+" ambiguous name");
}
// Restore replay lowers the cursor, so subsequent disconnected receipts are replayed.
await e.dispatch("receipt",JSON.stringify({id:"b".repeat(32),state:"delivered",seq:1}));
assert.equal(await store.get("kv","receipt-cursor"),1);
for(const terminal of ["delivered","expired","quarantined"]) {
  await store.write([{s:"outbox",k:id,v:{id,state:terminal}}]);
  for(const stale of ["queued","custody","waiting","failed","not_delivered","quarantined","expired"]) {
    await e.receiverOutboxProgress({id,state:stale});
    assert.equal((await store.get("outbox",id)).state,terminal,terminal+" cannot become "+stale);
  }
}
const waits=JSON.parse(await readFile(new URL("waiting_vectors.json",import.meta.url)));
for(const v of waits)assert.equal(outText("waiting",v.peer,v.detail),v.want,v.name);
// Scope checks keep signed content checks while excluding transport progress.
await store.write([{s:"outbox",k:id,v:{id,conv:"scope",state:"custody",detail:"",body:"SIGNED"}}]);
const scope=[];await e.authorityRows({conv:"scope"},scope);
await e.dispatch("receipt",JSON.stringify({id,state:"delivered",seq:2}));
await store.write([{s:"kv",k:"test-result",v:true}],scope);
await store.write([{s:"outbox",k:id,v:{...await store.get("outbox",id),body:"ALTERED"}}]);
await assert.rejects(()=>store.write([{s:"kv",k:"test-result",v:false}],scope),/storage changed/);
for(const skin of ["comic"]) {
 const source=await readFile(new URL("../web/src/features/RoomPanel.model.ts",import.meta.url),"utf8");
 let fn=source.match(/(?:export )?function guestUpdateDraft\(member[^)]*\) {[\s\S]*?\n}/)[0].replace("export ","");
 fn=stripTypeScriptTypes(fn);
 const draft=runInNewContext("("+fn+")");
 assert.match(draft(false),/bring you into a chat/);assert.match(draft(true),/Our chat needs it for a guest/);
 for(const member of [false,true])assert.match(draft(member),/https:\/\/github.com\/misunders2d\/agentnet\/releases/,skin+" always includes update link");
}
console.log("PASS delivery and receipt checks");

// Producer completion and actual carrier receipts remain separate facts.
for(const skin of ["comic"]) {
 const source=await readFile(new URL("../web/src/features/Settings.profile.tsx",import.meta.url),"utf8");
 const raw=source.match(/function copyWords[\s\S]*?\n}/)[0];
 const words=runInNewContext("("+stripTypeScriptTypes(raw)+")",{state:{overview:{device:{}}}});
 const done={state:"done",name:"phone",done:4,total:4};
 for(const [patch,want] of [
  [{},"History prepared here · delivery confirmation unavailable"],
  [{delivery_known:true},"No message history waiting to send from this device"],
  [{delivery_known:true,delivered:7},"7 history copies delivered · nothing waiting to send here"],
  [{delivery_known:true,queued:2},"2 waiting to send"],
  [{delivery_known:true,custody:3},"3 on the server, waiting for the device"],
  [{delivery_known:true,blocked:1},"1 blocked history copies"],
  [{deferred:2},"2 pending history items"],
  [{delivery_known:true,retained:5},"5 history items accepted for background import"],
  [{delivery_known:true,queued:2,retained:5},"2 waiting to send · 5 history items accepted for background import"],
 ]) assert.equal(words({...done,...patch}),want,skin+" producer and receipt evidence stay distinct");
 assert.equal(words({state:"running",name:"phone",done:0,total:0}),"Preparing history on this device",skin+" unknown producer progress is not phone delivery");
 assert(/stopped/.test(words({state:"ended",name:"phone",done:4,total:4})),skin+" ended stays stopped");
}
