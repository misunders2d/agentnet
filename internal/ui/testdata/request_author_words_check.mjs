import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../web/src/features/Approvals.words.ts',import.meta.url),'utf8');
const body=source.match(/export function askerOf\([^\n]+\{\n([\s\S]*?)\n\}/)?.[1];
assert.ok(body,'actual approval-card attribution source');
const mine={person:'owner',label:'Sergey',address:'admin/phone',devices:[{address:'admin/laptop'}]};
const owns=(p,address)=>p?.address===address||p?.devices?.some(d=>d.address===address);
const asker=new Function('m','o','names','dm','isThreadMsg','isMine','personName','niceDevice','agentName','agentWhere',body);
const overview={me:{address:'admin/laptop'},person:mine};
const agent={pid:'source-pid',agent_id:'codex-id',host:{...mine,address:'admin/laptop'}};
const dm={kind:'group',agents:[agent],members:[mine]};
const call=m=>asker(m,overview,{'codex-id':'Codex'},dm,()=>false,(a,o)=>owns(o.person,a),p=>p.label,a=>a, (id,n)=>n[id]||'Your agent',()=> 'Your agent · Laptop');
const child={id:'child',pid:'target-pid',agent_author_pid:'source-pid',verified_agent:true,from:'admin/laptop',dir:'out',kind:'question'};
const result=call(child);
assert.equal(result.agent,true,'verified own-host child is an agent request');
assert.equal(result.you,false,'an agent host is not its human owner');
assert.equal(result.name,'Codex');
assert.equal(result.seed,'codex-id');
assert.equal(call({...child,agent_author_pid:undefined,verified_agent:false}).you,true,'own human request remains You');
assert.equal(call({...child,from:'impostor/host'}).agent,false,'author participation must match the actual host');
assert.equal(call({...child,verified_agent:false}).agent,false,'claimed PID alone is not verification');
// The agent a request went to is named with its real owner: a request of yours
// to someone else's agent that failed never reads "Your Claude".
const mineBody=source.match(/export function myAgent\([^\n]+\{\n([\s\S]*?)\n\}/)?.[1];
assert.ok(mineBody,'actual request-agent wording source');
const agentOf=new Function('m','names','o','dm','participationOf','personOf','agentName','agentWhere','niceDevice',mineBody);
const other={person:'other',label:'Vitalii',address:'vitalii/desk',devices:[{address:'vitalii/desk'}]};
const own=(p,me)=>p.person===me.person?'Your':p.label+'’s';
const agents=[{pid:'theirs',agent_id:'claude-id',host:other},{pid:'mine',agent_id:'codex-id',host:{...mine,address:'admin/laptop'}}];
const words=(m,people=[mine,other])=>agentOf(m,{'codex-id':'Codex','claude-id':'Claude'},overview,{agents},(m,dm)=>dm.agents.find(a=>a.pid===m.pid),
  a=>people.find(p=>owns(p,a))||null,(id,n,host,me)=>own(host,me)+' '+n[id],(host,a,me)=>own(host,me)+' agent · '+a,a=>a);
const sent={dir:'out',kind:'question',target:{address:'vitalii/desk',agent_id:'claude-id'},exec:{state:'failed',host:'vitalii/desk'}};
assert.deepEqual([words({...sent,pid:'theirs'}).name,words({...sent,pid:'theirs'}).where],['Vitalii’s Claude','Vitalii’s agent · vitalii/desk']);
assert.equal(words({...sent,pid:'gone'}).name,'Vitalii’s Claude','a dismissed agent is still its owner’s');
assert.equal(words({...sent,pid:'theirs'},[mine]).name,'Vitalii’s Claude','an owner known only from the chat');
assert.equal(words({dir:'in',kind:'task',pid:'mine'}).name,'Your Codex');
console.log('PASS request author: verified own agent, own human, mismatched host, unverified PID; the asked agent’s real owner');
