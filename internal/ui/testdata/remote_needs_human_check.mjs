import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import model from './comic_model.mjs';
// Load the actual approval and message modules, including their shared helpers.
const features=new URL('../web/src/features/',import.meta.url);
registerHooks({resolve(specifier,context,next){
 if(context.parentURL?.startsWith(features.href) && (specifier==='../model'||specifier==='./Message.model'))
  return next(new URL(specifier+'.ts',context.parentURL).href,context);
 return next(specifier,context);
}});
const words=await import(new URL('Approvals.words.ts',features));
const host='owner/bezos',local='owner/zenbook',id='request',key='verified-key',attempt=2;
const m={id,from:'owner/linux-laptop',to:host,dir:'out',kind:'question',body:'Who is Bernard?',author:{},history:true,exec:{host,state:'needs_human',attempt,detail:'needs_human'},continuation:{host,id,key,attempt}};
const person={person:'own',address:local,devices:[{address:local},{address:host},{address:m.from}]};
const base={me:{address:local,agent:true},person,review:[]};
assert.equal(words.myAgent(m,{},base).address,host,'remote execution must not become the local agent');
assert.equal(words.myAgentSeed(m,base),host);
assert.equal(words.myAgent({...m,continuation:undefined,exec:undefined},{},base).address,local,'local fallback unchanged');
assert.equal(words.myAgent({...m,target:{address:'owner/named',agent_id:'named'}},{named:'Named'},base).address,'owner/named','explicit target takes precedence');
const item={id,key,attempt,kind:'question',state:'needs_human',excerpt:'Professional memory unavailable; provide a surname.'};
const notice=(items,at=100,received='2026-10-11T11:44:00Z')=>({id:'notice',peer:host,notice:true,at:received,report:{v:2,host,at,items}});
const overview=(notices)=>({...base,review:notices});
assert.equal(words.remoteNeedsHumanDetail(m,overview([notice([item])])),item.excerpt);
for(const changed of [{id:'other'},{key:'other'},{attempt:3},{state:'answered'},{conv:true},{kind:'task'}])
 assert.equal(words.remoteNeedsHumanDetail(m,overview([notice([{...item,...changed}])])),'','different exact request never supplies detail');
assert.equal(words.remoteNeedsHumanDetail(m,overview([{...notice([item]),peer:'owner/other'}])),'');
assert.equal(words.remoteNeedsHumanDetail(m,overview([{...notice([item]),report:{...notice([item]).report,host:'owner/other'}}])),'');
assert.equal(words.remoteNeedsHumanDetail(m,overview([notice([item],100),notice([],'1970-01-01T00:01:41Z')])),'','browser ISO snapshot supersedes numeric seconds');
assert.equal(words.remoteNeedsHumanDetail(m,overview([notice([item]),notice([],101)])),'','newer empty snapshot suppresses old reason');
assert.equal(words.remoteNeedsHumanDetail(m,overview([notice([item]),notice([],100,'2026-10-11T11:43:59Z')])),'','same-timestamp settled empty wins');
assert.equal(words.remoteNeedsHumanDetail(m,overview([notice([item]),notice([{...item,key:'other'}],101)])),'','no fallback into an older matching snapshot');
assert.equal(words.remoteNeedsHumanDetail({...m,exec:{...m.exec,state:'answered'}},overview([notice([item])])),'','terminal card never retains old blocker');
assert.equal(words.remoteNeedsHumanDetail({...m,continuation:undefined},overview([notice([item])])),'','no inferred continuation authority');
assert.deepEqual(m.continuation,{host,id,key,attempt},'presentation preserves exact reply/resolve binding');
const waiting={kind:'question',dir:'in',pid:'invitation',state:'awaiting',exec:{state:'awaiting'}};
assert.equal(words.phaseOf({...waiting,actions:['accept']}),'decide');
assert.equal(words.waitsElsewhere(waiting),true);
const dismissed={...waiting,state:'not_run',job_detail:'not run: the agent left the chat'};
assert.equal(words.phaseOf(dismissed),null,'a dismissal supersedes the old approval card');
assert.equal(words.waitsElsewhere(dismissed),false);
for (const state of ['done','answered','resolved','declined','proposal','unavailable'])
 assert.equal(words.phaseOf({...m,exec:{...m.exec,state},actions:['continue']}),null,'a confirmed terminal outcome cannot display an old continuation as a new human decision');
assert.equal(words.phaseOf({...m,actions:['continue']}),null,'a needs_human result is the agent\u2019s chat message, never a card');
assert.equal(words.phaseOf({...m,continuation:undefined,dir:'in',state:'needs_human',actions:['reply','accept','resolve']}),null,'no Ask again/Mark as handled card on the host either');
assert.equal(words.phaseOf({...m,kind:'answer',body:'@Sergey Which budget should I use?',continuation:undefined,exec:undefined,actions:[]} ),null,'ordinary signed chat clarification never creates a separate decision form');
const old=notice([item],100),empty=notice([],101);
assert.equal(model.latestReviewReport([old,empty]),empty,'newest empty report settles historical blockers');
assert.equal(model.latestReviewReport([old,notice([],100)]).report.items.length,0,'settled snapshot wins a same-second tie');
const iso=notice([],'1970-01-01T00:01:41Z');
assert.equal(model.latestReviewReport([old,iso]),iso,'ISO browser report time participates in ordering');
const own={...base,person:{...person,state:'self',devices:[{address:local,human:true},{address:host}]}};
assert.deepEqual(model.ownReportResolution({...item,result:{state:'resolved',refused:''}},host,own),null,'host-confirmed resolution offers no further human decision');
assert.equal(model.ownReportResolution(item,host,own).attempt,attempt,'a current blocker retains an exact explicit resolution');
assert.equal(model.ownReportResolution({...item,result:{state:'needs_human',refused:'request changed'}},host,own).attempt,attempt,'a refused decision never closes a blocker');
assert.equal(model.ownReportResolution({...item,attempt:3},host,own).attempt,3,'a new blocked attempt remains distinct from an earlier resolved attempt');
console.log('Remote needs-human host and exact latest report detail PASS');
