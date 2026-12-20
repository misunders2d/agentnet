// Execute the actual Chat-with and permissions-line components without a
// browser (Codex review of the design branch, 2026-12-20):
// - Chat with opens an agent's existing chat only for that exact host key, in
//   its newest open topic, never a done or archived one;
// - a My agents room still loading is not "no chat": the click waits for the
//   store's shared read, and a failed read says so instead of starting over;
// - the Agents page counts one verified person once and never your own devices.
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const esbuild = require('../web/node_modules/esbuild');
const base = process.env.AGENTNET_PANEL_SOURCE || path.join(__dirname, '../web/src');
const jsx = (tag, props, ...children) => ({tag, props:{...props, children:children.flat(Infinity).filter(x => x !== false && x != null)}});
const nodes = tree => tree && typeof tree === 'object' ? [tree, ...(tree.props?.children || []).flatMap(nodes)] : [];
function load(file, globals, extra = '') {
  const source = fs.readFileSync(path.join(base, file), 'utf8').replace(/^import[\s\S]*?from[^;]+;/gm, '');
  const env = {module:{exports:{}}, jsx, Fragment:'Fragment', console, Date, Map, Set, WeakMap, Promise, Error, JSON, ...globals};
  env.exports = env.module.exports;
  vm.runInNewContext(esbuild.transformSync(source + extra, {loader:file.endsWith('tsx') ? 'tsx' : 'ts', jsxFactory:'jsx', jsxFragment:'Fragment', format:'cjs'}).code, env);
  return env.module.exports;
}

const room = 'r'.repeat(64), host = 'sergey/zenbook', key = 'zen-key', agentId = 'a'.repeat(32);
const target = {host, agentId, hostKey:key, label:'Zenbook agent', local:false};
const agent = (topic, fp = key, state = 'active') => ({topic, agent_id:agentId, state, host:{address:host, fingerprint:fp}});
const view = (agents, topics) => ({id:room, agents, topics});

(async () => {
  // One store stub per case: the overview names the room; views hold what was read.
  const make = ({cached, read}) => {
    const calls = {open:[], toast:[], prefetch:0, sheet:false};
    const store = {state:{overview:{my_agents:room}, views:cached ? {[room]:cached} : {}},
      prefetch(){ calls.prefetch++; return read(); },
      showTab(){}, openUnread(o, t){ calls.open.push([o.id, t]); return Promise.resolve(); },
      toast(text, tone){ calls.toast.push([text, tone]); }};
    const mod = load('features/AgentChat.tsx', {
      useState: initial => [typeof initial === 'function' ? initial() : initial, v => { calls.sheet = v; }],
      useEffect(fn){ fn(); }, useRef: current => ({current}),
      useStore: (s, select) => select(s.state), useApp: () => store, useAgentNames: () => ({}),
      myAgentsRoomId: o => o?.my_agents, niceDevice: h => h, Button:'Button', Sheet:'Sheet', AgentModelReport:'AgentModelReport',
    }, '\nexport {agentTopic};');
    const button = () => nodes(mod.AgentChatButton({target})).find(n => n.tag === 'Button');
    return {mod, calls, button};
  };

  // Exact host key, newest open topic.
  const {mod} = make({cached:null, read:() => Promise.resolve(null)});
  const topics = [{id:'old', last_at:'2026-12-01'}, {id:'new', last_at:'2026-12-10'}, {id:'done', last_at:'2026-12-19', state:'done'}, {id:'gone', last_at:'2026-12-20', state:'archived'}];
  assert.equal(mod.agentTopic(view([agent('old'), agent('new'), agent('done'), agent('gone')], topics), target), 'new', 'newest open topic; never done or archived');
  assert.equal(mod.agentTopic(view([agent('new', 'older-key')], topics), target), undefined, 'a re-keyed host never reopens an earlier participation');
  assert.equal(mod.agentTopic(view([agent('new', key, 'dismissed')], topics), target), undefined, 'only an active participation');

  // Cached room with a chat: opens it at once.
  let c = make({cached:view([agent('new')], topics), read:() => assert.fail('cached view needs no read')});
  await c.button().props.onClick();
  assert.deepEqual(c.calls.open, [[room, 'new']]); assert.equal(c.calls.sheet, false);

  // Room still loading: waits for the shared read, then opens the existing chat.
  let release; c = make({cached:null, read:() => new Promise(r => { release = r; })});
  const click = c.button().props.onClick();
  assert.equal(c.calls.sheet, false, 'loading is not "no chat": nothing new opens yet');
  release(view([agent('new')], topics)); await click;
  assert.deepEqual(c.calls.open, [[room, 'new']], 'opens the existing chat once read');
  assert(c.calls.prefetch >= 1, 'read through the store’s shared prefetch');

  // Failed read: says so, starts nothing.
  c = make({cached:null, read:() => Promise.resolve(null)});
  await c.button().props.onClick();
  assert.equal(c.calls.sheet, false); assert.deepEqual(c.calls.open, []); assert.equal(c.calls.toast[0]?.[1], 'error');

  // Read, no chat with this agent yet: the first-chat form.
  c = make({cached:view([], topics), read:() => assert.fail('cached view needs no read')});
  await c.button().props.onClick();
  assert.equal(c.calls.sheet, true, 'first chat asks for the opening message');

  // Permissions line: one person once, own devices never, paused never.
  const grantsMod = load('features/AgentsView.grants.tsx', {
    useState: initial => [typeof initial === 'function' ? initial() : initial, () => {}], useEffect(){},
    useStore: (s, select) => select(s.state), Button:'Button', Details:'Details', DeviceGrantConfirm:'DeviceGrantConfirm',
    useApp: () => ({state:{overview:{person:{person:'me'}, people:[{person:'ann', devices:[{address:'ann/phone'}, {address:'ann/desk'}]}]}}, showTab(){}}),
    capital: s => s, deviceWords: s => s,
  });
  const who = grants => nodes(grantsMod.PermissionsLine({grants})).find(n => n.tag === 'span' && n.props.className === 'font-semibold').props.children.join('');
  assert.equal(who([{peer:'me', person:'me', approved:true, tasks:'active'}]), 'Only you', 'your own grant is you');
  assert.equal(who([{peer:'ann/phone', approved:false, tasks:'', nativeTasks:'active'}, {peer:'ann/desk', approved:true, tasks:'', questionStatus:'active'}]), 'You and 1 other', 'two of Ann’s devices are one person');
  assert.equal(who([{peer:'bob', person:'bob', approved:true, tasks:'', questionStatus:'paused'}]), 'Only you', 'a paused grant allows nothing');
  assert.equal(who([{peer:'me/phone', approved:true, tasks:'active', ownDevice:{address:'me/phone'}}]), 'Only you', 'your own devices never count');
  console.log('agent chat existing check PASS: exact host key, newest open topic, loading never reads as no chat, failed read says so; one person counted once');
})().catch(e => { console.error(e); process.exitCode = 1; });
