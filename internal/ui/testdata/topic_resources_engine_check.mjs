// MEL-914: topic-scoped links on the real browser Engine, byte-identical to Go.
import {assert,world} from './human_engine_check.mjs';
import * as wire from '../static/wire.mjs';
import {Engine} from '../static/engine.mjs';
const base=[wire.CapEnv2,wire.CapPerson,wire.CapAgentIdentity,wire.CapExternalParticipation,wire.CapHumanParticipation,wire.CapConversationAudience,wire.CapGroupHumanParticipation,wire.CapGroupInvitationControl,wire.CapGroup,wire.CapRoom,wire.CapTopicParticipation,wire.CapTopicContext,wire.CapSharedTopicTitle];
const w=await world();
async function ready(e,caps){e.realm='f'.repeat(32);e.featureList=null;const fetch=e.fetch;e.fetch=async(url,o)=>new URL(url).pathname==='/v1/version'?new Response(JSON.stringify({features:['env2','env3','person2','caps','notify1'],realm_id:'f'.repeat(32)})):fetch(url,o);await w.caps(e,caps);}
const {alice:a,bob:b,carol:c}=w;
for(const e of [a,b])await ready(e,[...base,wire.CapTopicResources]);
await ready(c,[...base,wire.CapConversationResources]); // a v0.11.28 reader: res1 only
// Wire: res2 implies res1; topic is an exact id, omitted when empty, Go key order.
assert.equal(wire.capsReads({caps:[wire.CapTopicResources]},wire.CapConversationResources),true);
assert.equal(wire.capsReads({caps:[wire.CapConversationResources]},wire.CapTopicResources),false);
const A='a'.repeat(32),B='b'.repeat(32);
assert.equal(wire.resourceLinksJSON([{name:'G',url:'https://example.com/g'},{name:'T',url:'https://example.com/t',topic:A}]),'[{"name":"G","url":"https://example.com/g"},{"name":"T","url":"https://example.com/t","topic":"'+A+'"}]');
assert.deepEqual(wire.parseResourceLinks([{name:'G',url:'https://example.com/g',topic:''}]),[{name:'G',url:'https://example.com/g'}]);
for(const topic of ['main','A'.repeat(32),7])assert.throws(()=>wire.parseResourceLinks([{name:'G',url:'https://example.com/g',topic}]));
assert.equal(wire.scopedResources({action:'resources',resources:[{name:'G',url:'https://example.com/g'}]}),false);
assert.equal(wire.scopedResources({action:'resources',resources:[{name:'T',url:'https://example.com/t',topic:A}]}),true);

const conv=await a.createGroup('Topic links');
for(const m of [b,c]){const invite=await a.inviteGroup({conv,person:m.me.person});await w.drain(m);await m.retryHeld();await m.decideGroup({id:invite.id,accept:true});await w.drain(a);if(a.recoveringGroups)await a.recoveringGroups;await a.recoverGroupIntents();await w.drain(m);await m.retryHeld();}
await w.drain(b);await b.retryHeld();await w.drain(c);await c.retryHeld();
const repo={name:'Repo',url:'https://github.com/example/same'};
const group=await a.api('/api/dm/resources',{conv,links:[repo],rev:0,writer:''});
assert.deepEqual(group.links,[repo]);assert.equal(Object.hasOwn(group,'topics'),false);
assert.equal(JSON.stringify((await a.sharedTopicTitle(conv,'')).resources),JSON.stringify([repo])); // legacy shape kept
await w.drain(b);await w.drain(c);
assert.deepEqual(await c.conversationResources(conv),group); // res1 reader still gets group-wide registers
const inA=await a.api('/api/dm/resources',{conv,topic:A,links:[repo,{name:'A only',url:'https://example.com/a-only'}],rev:group.rev,writer:group.writer});
const inB=await a.api('/api/dm/resources',{conv,topic:B,links:[repo],rev:inA.rev,writer:inA.writer});
assert.deepEqual(inB.links,[repo]);
assert.deepEqual(inB.topics,{[A]:[{...repo,topic:A},{name:'A only',url:'https://example.com/a-only',topic:A}],[B]:[{...repo,topic:B}]});
await assert.rejects(()=>a.api('/api/dm/resources',{conv,topic:'main',links:[],rev:inB.rev,writer:inB.writer}),/Invalid/);
await assert.rejects(()=>a.api('/api/dm/resources',{conv,topic:B,links:[{...repo,topic:A}],rev:inB.rev,writer:inB.writer}),/scope/);
const scopedRows=(await a.store.all('outbox')).filter(r=>r.conv===conv&&r.lid===inB.lid);
assert.ok(scopedRows.length>=2&&scopedRows.every(r=>r.resources_cap&&r.topic_resources_cap));
await w.drain(b);await b.retryHeld();await w.drain(c);await c.retryHeld();
assert.deepEqual(await b.conversationResources(conv),inB);
assert.deepEqual((await b.api('/api/dm?id='+conv)).resources,inB);
const toCarol=scopedRows.find(r=>r.to===c.address);
assert.equal(toCarol.state,'waiting'); // waits for res2, never quarantined by the old strict decoder
assert.deepEqual(await c.conversationResources(conv),group);
// Targeted edit: removing A's same-named, same-URL link keeps B and group-wide.
const edited=await b.api('/api/dm/resources',{conv,topic:A,links:[{name:'A only',url:'https://example.com/a-only'}],rev:inB.rev,writer:inB.writer});
assert.deepEqual(edited.links,[repo]);assert.deepEqual(edited.topics,{[A]:[{name:'A only',url:'https://example.com/a-only',topic:A}],[B]:[{...repo,topic:B}]});
// A scope-unaware skin posts {conv,links,rev,writer}: group-wide only.
await w.drain(a);
const cleared=await a.api('/api/dm/resources',{conv,links:[],rev:edited.rev,writer:edited.writer});
assert.deepEqual(cleared.links,[]);assert.deepEqual(cleared.topics,edited.topics);
await w.drain(b);
assert.deepEqual(await b.conversationResources(conv),cleared);
const restarted=new Engine({store:b.store,base:b.base,fetch:b.fetch,now:b.now});
await restarted.load();await restarted.features();
assert.deepEqual((await restarted.api('/api/dm?id='+conv)).resources,cleared);
// The res1 reader upgrades: the waiting copies deliver.
await ready(c,[...base,wire.CapTopicResources]);
await a.retryHeld();await a.flush?.();await w.drain(c);await c.retryHeld();
assert.deepEqual(await c.conversationResources(conv),cleared);
console.log('PASS topic resources: res2 implies res1, Go byte order, scoped API split, targeted topic edits, scope-unaware edits keep topic links, res1 readers wait then receive after upgrade, restart');
