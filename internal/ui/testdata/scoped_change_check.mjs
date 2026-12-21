// The actual Store under scoped change events (GET /events "scope"): another chat's
// change leaves the open chat as it is; its own, no chat's, or an unscoped one reads it.
import assert from 'node:assert/strict';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { registerYouTubeMarkedFallback } from './youtube_marked_fixture.mjs';
const root=pathToFileURL(process.env.AGENTNET_SOURCE+'/internal/ui/');
registerYouTubeMarkedFallback(root);
registerHooks({load(url,context,next){
 if(url.includes('/web/src/')&&url.endsWith('.ts'))return {format:'module',shortCircuit:true,source:stripTypeScriptTypes(readFileSync(new URL(url),'utf8').replace('constructor(readonly host: Host) {','constructor(host: Host) { this.host = host;'))};
 return next(url,context);
},resolve(specifier,context,next){
 const parent=context.parentURL||'';
 if(parent.includes('/web/src/')){
  if(specifier==='react')return next('data:text/javascript,export const useSyncExternalStore=()=>{};',context);
  if(specifier==='./skin/brand')return next('data:text/javascript,export const skin={storage:"agentnet.messenger"};',context);
  if(specifier==='./optimistic.mjs')return next(new URL('static/optimistic.mjs',root).href,context);
  if(specifier==='./person-topics.mjs')return next(new URL('skins/shared/person-topics.mjs',root).href,context);
  if(specifier==='./linkText')return next(new URL('skins/shared/link-text.mjs',root).href,context);
  if(specifier.startsWith('.')&&!/\.(ts|tsx|mjs|js)$/.test(specifier))return next(new URL(specifier+'.ts',parent).href,context);
 }
 return next(specifier,context);
}});
// Store.start listens for other windows' draft writes (B6); this check has one window.
globalThis.window??={addEventListener(){},removeEventListener(){}};
const {Store,unsentIn}=await import(new URL('web/src/store.ts',root));
const saved=new Map();globalThis.localStorage={getItem:k=>saved.get(k)||null,setItem:(k,v)=>saved.set(k,v)};
globalThis.document={visibilityState:'visible',hasFocus:()=>true,addEventListener(){},removeEventListener(){}};

const pause=ms=>new Promise(r=>setTimeout(r,ms));
const conv='a'.repeat(64),old='d'.repeat(64),other='c'.repeat(64);
const me={address:'fixture/laptop',fingerprint:'11111111-11111111-11111111-11111111',responder:'',responder_dir:'',agent:false};
async function world(scope){
 let fn,dm=0,overview=0;
 const host={platform:'daemon',workspace:{id:Math.random()+''},listen:f=>{fn=f;return ()=>{};},api:async path=>{
  if(path.startsWith('/api/overview')){overview++;return {version:'fixture',me,groups:true,dms:[],threads:[],people:[]};}
  if(path.startsWith('/api/dm?')){dm++;return {id:conv,kind:'dm',peer:{},messages:[],agents:[],guests:[],topics:[],...(scope?{scope}:{})};}
  if(path.startsWith('/api/agents'))return {agents:[]};if(path.startsWith('/api/typing'))return {entries:[]};return {};
 }};
 const store=new Store(host);await store.start();await store.open({kind:'dm',id:conv});await pause(50);
 let seq=10;
 const send=async keys=>{dm=0;overview=0;fn({type:'change',seq:++seq,...(keys?{keys}:{})});await pause(50);return {dm,overview};};
 return {store,send,disconnect:()=>fn({type:'disconnect'})};
}
{
 // A tap during backoff wakes the same recovery loop. Another tap during
 // the read must not open a second stream or leave a scheduled read behind.
 const {store,disconnect}=await world();
 const read=store.api.overview;
 let reads=0,release;
 const blocked=new Promise(resolve=>{release=resolve;});
 store.api.overview=async()=>{reads++;await blocked;return read();};
 disconnect();
 assert.equal(reads,0);
 store.retryNow();
 await new Promise(setImmediate);
 assert.equal(reads,1,'manual retry starts before the scheduled delay');
 assert.equal(store.get().retrying,true);
 store.retryNow();
 release();
 await new Promise(setImmediate);
 assert.equal(store.get().conn,'live');
 assert.equal(store.get().retrying,false);
 assert.equal(store.wakeRecovery,undefined);
 assert.equal(reads,1,'one in-flight reconnect');
 disconnect();
 store.stop();
 await new Promise(setImmediate);
 assert.equal(store.recovering,false,'workspace stop releases a delayed recovery');
 assert.equal(reads,1,'no read after workspace stop');
}
{
 const w=await world(['c:'+conv,'c:'+old]);
 assert.deepEqual(await w.send(['c:'+other]),{dm:0,overview:1},'another chat moved: the list only');
 assert.deepEqual(await w.send([]),{dm:1,overview:1},'no keys: everything');
 assert.deepEqual(await w.send(['c:'+conv]),{dm:1,overview:1},'the open chat moved');
 assert.deepEqual(await w.send(['c:'+other,'c:'+old]),{dm:1,overview:1},'its continuity family moved');
 assert.deepEqual(await w.send(['h','c:'+other]),{dm:0,overview:1},'history-copy progress is the list\'s');
 for(const k of ['*','p:peer'])assert.deepEqual(await w.send([k]),{dm:1,overview:1},k+' is no one chat');
 assert.deepEqual(await w.send(undefined),{dm:1,overview:1},'an unscoped change reads everything');
 w.store.stop();
}
{
 const w=await world(undefined);
 assert.deepEqual(await w.send(['c:'+other]),{dm:1,overview:1},'a view that does not say its scope reads again');
 w.store.stop();
}
// Snapshots labelled with the change they were read at: a change they already
// include reads nothing again; anything newer, or of unknown order, still does.
{
 let fn,seq=20,dm=0,overview=0,hold,agents=[],threads=[];
 const remote=[],other='fixture/desktop';
 const host={platform:'daemon',workspace:{id:Math.random()+''},listen:f=>{fn=f;return ()=>{};},api:async path=>{
  if(path.startsWith('/api/overview')){overview++;const at=seq;await hold;return {seq:at,version:'fixture',me,groups:true,dms:[],threads,people:[]};}
  if(path.startsWith('/api/dm?')){assert.match(path,/group_refs=0/,'an ordinary open asks for no invite history');dm++;const at=seq;await hold;return {seq:at,id:conv,kind:'dm',peer:{},messages:[],agents,guests:[],topics:[],scope:['c:'+conv]};}
  if(path.startsWith('/api/agents?')){remote.push(path);return {host:other,agents:[]};}
  if(path.startsWith('/api/agents'))return {agents:[]};if(path.startsWith('/api/typing'))return {entries:[]};return {};
 }};
 const store=new Store(host);await store.start();await store.open({kind:'dm',id:conv});await store.refetch();await pause(50);
 const during=async what=>{dm=0;overview=0;await what();await pause(50);return {dm,overview};};
 const change=(n,keys)=>during(()=>fn({type:'change',seq:n,...(keys?{keys}:{})}));
 assert.deepEqual(await change(20),{dm:0,overview:0},'what is shown already includes it');
 assert.deepEqual(await change(19,['c:'+conv]),{dm:0,overview:0},'an older change too');
 seq=21;assert.deepEqual(await change(21),{dm:1,overview:1},'a newer change reads once');
 assert.deepEqual(await during(()=>store.refetch()),{dm:1,overview:1},'a refresh of its own always reads: a lost reply may follow a save');
 // This person's own write: its reply and its change arrive in either order.
 seq=22;assert.deepEqual(await during(()=>{void store.refetch();fn({type:'change',seq:22});}),{dm:1,overview:1},'write, then its change: one read');
 seq=23;assert.deepEqual(await during(()=>{const since=store.changeSeq;fn({type:'change',seq:23});assert.notEqual(store.changeSeq,since);void store.refetch(false,store.changeSeq);}),{dm:1,overview:1},'its change, then the write: one read');
 // A change the read under way began too early for reads again.
 let go;hold=new Promise(r=>go=r);
 assert.deepEqual(await during(async()=>{void store.refetch();await pause(10);seq=24;fn({type:'change',seq:24});await pause(10);hold=undefined;go();}),{dm:2,overview:2},'a read begun before the change is not the last');
 // Another computer's catalog is asked for an agent not yet looked for, not per message.
 threads=[{id:'t'.repeat(32),peer:other,agent_host:other,agent_id:'a'.repeat(32),agent_key:'k',last_at:''}];
 for(let i=0;i<4;i++){seq++;await change(seq);}
 assert.equal(remote.length,1,'ordinary changes ask that computer once');
 agents=[{pid:'p',agent_id:'b'.repeat(32),host:{address:other},state:'active'}];seq++;await change(seq);seq++;await change(seq);
 assert.equal(remote.length,2,'an agent new here is looked for');
 // A restarted AgentNet counts its changes from the start again.
 seq=1;await during(async()=>{fn({type:'restart'});await pause(1500);});
 assert.equal(remote.length,3,'a reconnect reads the catalogs again');
 seq=2;assert.equal((await change(2)).overview,1,'a change after a restart is new, however small its number');
 store.stop();
}
// MEL-928: history-only ("h") scoped changes skip agent catalog reloads and open-chat refetches,
// and failed remote agent catalog lookups back off instead of retrying on every change.
{
 let fn, seq = 100, overview = 0, localAgents = 0, remoteAgents = 0, failRemote = true;
 const remoteHost = 'fixture/offline-peer';
 const dmId = 'e'.repeat(64), deletedId = 'f'.repeat(32);
 const host = {
  platform: 'daemon', workspace: { id: Math.random() + '' },
  listen: f => { fn = f; return () => {}; },
  api: async path => {
   if (path.startsWith('/api/overview')) {
    overview++;
    return { seq, version: 'fixture', me, groups: true, dms: [{ id: dmId }], threads: [{ id: 't'.repeat(32), peer: remoteHost, agent_host: remoteHost, agent_id: 'a'.repeat(32), agent_key: 'k', last_at: '' }], people: [] };
   }
   if (path.startsWith('/api/agents?')) {
    remoteAgents++;
    if (failRemote) throw new Error('offline');
    return { host: remoteHost, agents: [] };
   }
   if (path.startsWith('/api/agents')) { localAgents++; return { agents: [] }; }
   if (path.startsWith('/api/dm?')) return { seq, id: dmId, kind: 'dm', peer: {}, messages: [{ id: deletedId, dir: 'out', kind: 'message', deleted: true, body: '' }], agents: [], guests: [], topics: [], scope: ['c:' + dmId] };
   if (path.startsWith('/api/typing')) return { entries: [] };
   return {};
  },
 };
 const store = new Store(host);
 await store.start();
 await pause(60);
 assert.equal(remoteAgents, 1, 'initial load tries remote catalog once');
 overview = 0; localAgents = 0; remoteAgents = 0;
 seq = 101; fn({ type: 'change', seq: 101, keys: ['h'] }); await pause(60);
 assert.equal(overview, 1, 'history-only change reloads overview');
 assert.equal(localAgents, 0, 'history-only change skips local /api/agents');
 assert.equal(remoteAgents, 0, 'history-only change skips remote /api/agents');
 overview = 0; fn({ type: 'change', seq: 101, keys: ['h'] }); await pause(60);
 assert.equal(overview, 0, 'history-only change advances loadedSeq');
 seq = 102; fn({ type: 'change', seq: 102, keys: ['*'] }); await pause(60);
 assert.equal(localAgents, 1, 'ordinary change refreshes local agents');
 assert.equal(remoteAgents, 0, 'failed remote catalog lookup is backed off on next change');
 // MEL-928: history-only snapshot returning a higher seq must NOT swallow a subsequent ordinary '*' change at that seq.
 overview = 0; localAgents = 0;
 const contentBefore = store.state.contentRevision;
 seq = 104; fn({ type: 'change', seq: 103, keys: ['h'] }); await pause(60);
 assert.equal(overview, 1, 'h=103 fetches overview returning snapshot seq=104');
 assert.equal(localAgents, 0, 'h=103 skips catalog refresh');
 assert.equal(store.state.contentRevision, contentBefore, 'h=103 does not bump contentRevision');
 overview = 0; fn({ type: 'change', seq: 104, keys: ['*'] }); await pause(60);
 assert.equal(overview, 1, '*=104 still refreshes overview after h=103 returned seq=104');
 assert.equal(localAgents, 1, '*=104 refreshes catalogs');
 assert.equal(store.state.contentRevision, contentBefore + 1, '*=104 bumps contentRevision');
 // MEL-927: landing on a deleted message shows an explicit deleted notice, not a reconnect error.
 await store.openMessage(deletedId, { conv: dmId });
 await pause(60);
 assert.equal(store.state.messageLanding?.error, 'That message was deleted.', 'deleted reminder landing explains deletion');
 // Opening a deleted DM message without context.conv must keep the deleted notice across ordinary pushes,
 // including a push that arrives while the DM lookup is still in flight.
 await store.openMessage(deletedId);
 await pause(60);
 assert.equal(store.state.messageLanding?.error, 'That message was deleted.', 'legacy deleted DM landing explains deletion');
 seq = 105; fn({ type: 'change', seq: 105, keys: ['*'] }); await pause(60);
 assert.equal(store.state.messageLanding?.error, 'That message was deleted.', 'ordinary push does not revert deleted notice to reconnect error');
 let releaseDM;
 const origApi = host.api;
 host.api = async path => {
  if (path.startsWith('/api/dm?')) {
   await new Promise(r => { releaseDM = r; });
   return origApi(path);
  }
  return origApi(path);
 };
 const delayedOpen = store.openMessage(deletedId);
 await pause(30);
 assert.equal(typeof releaseDM, 'function', 'deleted DM lookup is in flight');
 seq = 106; fn({ type: 'change', seq: 106, keys: ['*'] });
 await pause(20);
 releaseDM();
 await delayedOpen;
 await pause(60);
 assert.equal(store.state.messageLanding?.error, 'That message was deleted.', 'queued automatic retry from in-flight push does not revert deleted notice');
 host.api = origApi;
 store.stop();
}
// MEL-928: delayed pre-restart overview(101) resolving after restart must never freeze post-restart seq=1/2 updates.
{
 let fn, seq = 100, overviewCalls = 0, releaseStale;
 const host = {
  platform: 'daemon', workspace: { id: Math.random() + '' },
  listen: f => { fn = f; return () => {}; },
  api: async path => {
   if (path.startsWith('/api/overview')) {
    const call = ++overviewCalls;
    if (call === 2) {
     await new Promise(r => { releaseStale = r; });
     return { seq: 101, version: 'fixture', me, groups: true, dms: [], threads: [], people: [] };
    }
    return { seq, version: 'fixture', me, groups: true, dms: [], threads: [], people: [] };
   }
   if (path.startsWith('/api/agents')) return { agents: [] };
   return {};
  },
 };
 const store = new Store(host);
 await store.start(); await pause(40);
 seq = 101; fn({ type: 'change', seq: 101, keys: ['*'] }); await pause(30);
 assert.equal(typeof releaseStale, 'function', 'stale overview request is in flight');
 seq = 1; fn({ type: 'restart' });
 releaseStale();
 await pause(1200);
 const before = overviewCalls;
 seq = 2; fn({ type: 'change', seq: 2, keys: ['*'] }); await pause(60);
 assert.ok(overviewCalls > before, 'post-restart seq=2 triggers overview refresh even after delayed pre-restart seq=101');
 store.stop();
}
console.log('scoped change events read again only the views they touch PASS');
