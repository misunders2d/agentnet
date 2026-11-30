import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {stripTypeScriptTypes} from 'node:module';
import {runInNewContext} from 'node:vm';
// Owner, 2026-11-11: bringing an agent into a group must offer every real
// message of the chat as context, including replies of the owner's own
// agents and messages sent from the owner's other devices. On any one
// device those arrive as copies (replica). Only guest excerpts and messages
// of an earlier DM stay out.
const source=await readFile(process.argv[2]||new URL('../web/src/features/RoomPanel.model.ts',import.meta.url),'utf8');
const {shareable}=runInNewContext(stripTypeScriptTypes(source.replace(/^import .*;$/gm,'')).replace(/\bexport /g,'')+'\n({shareable})',{
  firstLine:s=>s?.trim()||'',eventKind:()=>'',agentName:()=>'',agentWhere:()=>'',deviceKind:()=>'',niceDevice:()=>'',personName:()=>'',
});
const msgs=[
  {id:'human',body:'David on his Mac'},
  {id:'mine-here',body:'Me on this laptop',dir:'out'},
  {id:'mine-phone',body:'Me on my phone',dir:'out',replica:true},
  {id:'own-pi',body:'Your Pi answered on Bezos',origin:'agent:pi',dir:'out',replica:true},
  {id:'own-codex',body:'Your Codex answered',origin:'agent:codex',dir:'out',replica:true},
  {id:'other-agent',body:'David’s Codex answered',origin:'agent:codex'},
  {id:'excerpt',body:'An excerpt shared with a guest',excerpt_pid:'p1',replica:true},
  {id:'old-dm',body:'From an earlier DM',other_dm:true},
  {id:'synced',body:'A history copy',replica:true,synced_from:'admin/phone'},
  {id:'event',body:'joined',event:'joined'},
  {id:'gone',body:'deleted',deleted:true},
  // Owner, 2026-11-30: a failed "ping" still on screen made Bring in refuse
  // ("not an earlier message of this DM"): unsent sends are not messages yet.
  {id:'failed-send',body:'ping',dir:'out',state:'failed',queued_send:{state:'needs_review',rev:1}},
  {id:'sending',body:'on its way',dir:'out',state:'queued',queued_send:{state:'pending',rev:1}},
  // The screen's own send ledger (static/optimistic.mjs) shows a send before
  // and after the host keeps it: neither is a message of the DM yet.
  {id:'local-sending',body:'just typed',dir:'out',state:'queued',delivery:'queued',_local:true},
  {id:'local-failed',body:'ping',dir:'out',delivery:'failed',_local:true,_failed:true},
];
const ids=shareable({role:'member',messages:msgs}).map(m=>m.id);
assert.deepEqual(ids,['human','mine-here','mine-phone','own-pi','own-codex','other-agent'],'every real message is shareable, own copies and agents included');
// A guest who may bring others in (an active topic hosted here) is offered
// that topic's real messages, never its unsent sends.
const guests=[{host_here:true,can_send:true,state:'active',held:false,topic:'t1'}];
const guest=shareable({role:'human_guest',guests,messages:[
  {id:'g-real',body:'real',topic:'t1'},
  {id:'g-failed',body:'ping',topic:'t1',dir:'out',queued_send:{state:'needs_review',rev:1}},
  {id:'g-local',body:'typed',topic:'t1',dir:'out',_local:true},
]}).map(m=>m.id);
assert.deepEqual(guest,['g-real'],'a guest is offered real messages of its topic, never unsent sends');
console.log('PASS bring-in context offers own agents’ and own other devices’ messages; guest excerpts, earlier DMs and unsent sends stay out');
