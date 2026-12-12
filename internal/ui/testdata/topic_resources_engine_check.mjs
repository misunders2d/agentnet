// MEL-914: per-scope topic-scoped links on the real browser Engine, byte-identical to Go.
import {assert,world} from './human_engine_check.mjs';
import * as wire from '../static/wire.mjs';
import {Engine} from '../static/engine.mjs';
const base=[wire.CapEnv2,wire.CapPerson,wire.CapAgentIdentity,wire.CapExternalParticipation,wire.CapHumanParticipation,wire.CapConversationAudience,wire.CapGroupHumanParticipation,wire.CapGroupInvitationControl,wire.CapGroup,wire.CapRoom,wire.CapTopicParticipation,wire.CapTopicContext,wire.CapSharedTopicTitle];
const w=await world();
async function ready(e,caps){e.realm='f'.repeat(32);e.featureList=null;const fetch=e.fetch;e.fetch=async(url,o)=>new URL(url).pathname==='/v1/version'?new Response(JSON.stringify({features:['env2','env3','person2','caps','notify1'],realm_id:'f'.repeat(32)})):fetch(url,o);await w.caps(e,caps);}
const {alice:a,bob:b,carol:c}=w;
for(const e of [a,b])await ready(e,[...base,wire.CapTopicResources]);
await ready(c,[...base,wire.CapConversationResources]); // a v0.11.28 reader: res1 only
// Wire: res2 implies res1; scope lives on envelope.topic, links keep exact legacy bytes.
assert.equal(wire.capsReads({caps:[wire.CapTopicResources]},wire.CapConversationResources),true);
assert.equal(wire.capsReads({caps:[wire.CapConversationResources]},wire.CapTopicResources),false);
const A='a'.repeat(32),B='b'.repeat(32);
assert.equal(wire.resourceLinksJSON([{name:'G',url:'https://example.com/g'},{name:'T',url:'https://example.com/t'}]),'[{"name":"G","url":"https://example.com/g"},{"name":"T","url":"https://example.com/t"}]');
assert.throws(()=>wire.parseResourceLinks([{name:'G',url:'https://example.com/g',topic:A}]));
assert.equal(wire.scopedResources({topic:'',topic_event:{action:'resources',resources:[{name:'G',url:'https://example.com/g'}]}}),false);
assert.equal(wire.scopedResources({topic:A,topic_event:{action:'resources',resources:[{name:'T',url:'https://example.com/t'}]}}),true);

const conv=await a.createGroup('Topic links');
for(const m of [b,c]){const invite=await a.inviteGroup({conv,person:m.me.person});await w.drain(m);await m.retryHeld();await m.decideGroup({id:invite.id,accept:true});await w.drain(a);if(a.recoveringGroups)await a.recoveringGroups;await a.recoverGroupIntents();await w.drain(m);await m.retryHeld();}
await w.drain(b);await b.retryHeld();await w.drain(c);await c.retryHeld();
const repo={name:'Repo',url:'https://github.com/example/same'};
const group=await a.api('/api/dm/resources',{conv,links:[repo],rev:0,writer:''});
assert.deepEqual(group.links,[repo]);assert.equal(Object.hasOwn(group,'topics'),false);
assert.equal(JSON.stringify((await a.sharedTopicTitle(conv,'')).resources),JSON.stringify([repo])); // legacy shape kept
await w.drain(b);await w.drain(c);
assert.deepEqual(await c.conversationResources(conv),group); // res1 reader still gets group-wide registers
// Concurrent edits to Topic A (by alice) and Topic B (by bob) before draining:
// both converge independently without erasing either topic!
const inA=await a.api('/api/dm/resources',{conv,topic:A,links:[repo,{name:'A only',url:'https://example.com/a-only'}],rev:0,writer:''});
const inB=await b.api('/api/dm/resources',{conv,topic:B,links:[repo],rev:0,writer:''});
await assert.rejects(()=>a.api('/api/dm/resources',{conv,topic:'main',links:[],rev:group.rev,writer:group.writer}),/Invalid/);
const scopedRows=(await a.store.all('outbox')).filter(r=>r.conv===conv&&r.lid===inA.topic_meta[A].lid);
assert.ok(scopedRows.length>=2&&scopedRows.every(r=>r.resources_cap&&r.topic_resources_cap));
await w.drain(a);await a.retryHeld();await w.drain(b);await b.retryHeld();await w.drain(c);await c.retryHeld();
const converged=await b.conversationResources(conv);
assert.deepEqual(converged.links,[repo]);
assert.deepEqual(converged.topics,{[A]:[repo,{name:'A only',url:'https://example.com/a-only'}],[B]:[repo]});
assert.deepEqual(await a.conversationResources(conv),converged);
assert.deepEqual((await b.api('/api/dm?id='+conv)).resources,converged);
const toCarol=scopedRows.find(r=>r.to===c.address);
assert.equal(toCarol.state,'waiting'); // waits for res2, never quarantined by the old strict decoder
assert.deepEqual(await c.conversationResources(conv),group);
// Targeted edit on A uses A's own rev/writer; concurrently clearing group-wide
// links (scope-unaware skin) keeps both A and B intact!
const editedA=await b.api('/api/dm/resources',{conv,topic:A,links:[{name:'A only',url:'https://example.com/a-only'}],rev:converged.topic_meta[A].rev,writer:converged.topic_meta[A].writer});
const clearedGroup=await a.api('/api/dm/resources',{conv,links:[],rev:converged.rev,writer:converged.writer});
await w.drain(a);await w.drain(b);
const afterBoth=await b.conversationResources(conv);
assert.deepEqual(afterBoth.links,[]);
assert.deepEqual(afterBoth.topics,{[A]:[{name:'A only',url:'https://example.com/a-only'}],[B]:[repo]});
assert.deepEqual(await a.conversationResources(conv),afterBoth);
// Explicit clear of B keeps A intact and preserves topic_meta[B] for future edits.
const clearedB=await a.api('/api/dm/resources',{conv,topic:B,links:[],rev:afterBoth.topic_meta[B].rev,writer:afterBoth.topic_meta[B].writer});
await w.drain(b);
assert.deepEqual(clearedB.topics,{[A]:[{name:'A only',url:'https://example.com/a-only'}]});
assert.equal(clearedB.topic_meta[B].rev,2);
assert.deepEqual(await b.conversationResources(conv),clearedB);
const restarted=new Engine({store:b.store,base:b.base,fetch:b.fetch,now:b.now});
await restarted.load();await restarted.features();
assert.deepEqual((await restarted.api('/api/dm?id='+conv)).resources,clearedB);
// The res1 reader upgrades: the waiting topic-scoped copies deliver.
await ready(c,[...base,wire.CapTopicResources]);
await a.retryHeld();await a.flush?.();await b.retryHeld();await b.flush?.();await w.drain(c);await c.retryHeld();
assert.deepEqual(await c.conversationResources(conv),clearedB);
console.log('PASS topic resources: res2 implies res1, independent per-scope registers, concurrent Topic A/B/group edits + explicit clears converge, res1 readers wait then receive after upgrade, restart');
