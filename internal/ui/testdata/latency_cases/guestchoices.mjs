// Outbound proposals and guest history belong to a synthetic group.
view.kind=overview.dms[0].kind='group';
view.title=overview.dms[0].title='Fixture guest choices';
view.members=[{...me,admin:true},{...peer,admin:false}];
const proposals=[
 {id:'c'.repeat(32),target:peers[1].person,conv:view.id,direction:'out',status:'pending',can_cancel:true},
 {id:'d'.repeat(32),target:peers[2].person,conv:view.id,direction:'out',status:'stale',can_refresh:true},
];
overview.people=[...(overview.people||[]).filter(p=>!proposals.some(i=>i.target===p.person)),
 {...peers[1],label:'Fixture retract member'},{...peers[2],label:'Fixture refresh member'}];
overview.group_invitations=[...proposals];
const previewGuest={pid:'e'.repeat(32),host:{...peers[3],label:'Robin Guest'},inviter:peer,
 state:'invited',state_text:'',shared:[],missing:0,held:0};
const unresolvedGuest={...previewGuest,pid:'a'.repeat(32),state:'pending',state_text:'Fixture participation awaiting verification'};
view.guests=[previewGuest,unresolvedGuest];
const pastAgent={pid:'1'.repeat(32),host:peers[4],inviter:peer,agent_id:'fixture-return',
 state:'dismissed',state_text:'',shared:[],missing:0,invited:'2026-12-08T00:00:00Z'};
view.agents=[pastAgent,{...pastAgent,pid:'2'.repeat(32),invited:'2026-12-07T00:00:00Z'}];
const refusals=new Set(proposals.map(i=>i.id));
const guestAPI=host.api.bind(host);
host.api=async(path,body)=>{
 if(path!=='/api/groups/cancel'&&path!=='/api/groups/refresh')return guestAPI(path,body);
 const retract=path==='/api/groups/cancel',proposal=proposals[retract?0:1];
 assert(body?.id===proposal.id&&overview.group_invitations.includes(proposal),'exact current outbound proposal');
 await pause(90);
 if(refusals.delete(proposal.id))throw Error('Fixture invitation write refused');
 const fresh={...proposal,id:'f'.repeat(32),status:'pending',can_refresh:false,can_cancel:true};
 overview.group_invitations=retract?overview.group_invitations.filter(i=>i!==proposal):
  overview.group_invitations.map(i=>i===proposal?fresh:i);
 emit();
 return retract?{cancelled:true}:clone(fresh);
};

// --- actions ---
await chat();
const guestTap=(id,...args)=>tap('guestchoices.'+id,...args);
const panel=()=>sheet('In this chat')||active('aside[aria-label="In this chat"]');
await guestTap('open-panel',control(/Who’s in this chat/),()=>onScreen(panel()),'exact group room panel becomes visible');
const inviteRow=name=>[...(panel()?.querySelectorAll('ul[aria-label="Invited people"] > li')||[])]
 .find(li=>li.querySelector('p')?.textContent===name);
for(const [i,action,name,title,confirm] of [
 [0,'cancel','Fixture retract member','Retract invitation for Fixture retract member?','Retract invitation'],
 [1,'refresh','Fixture refresh member','Send a fresh invitation to Fixture refresh member?','Send fresh invitation'],
]){
 const dialog=()=>sheet(title),proposal=proposals[i],row=()=>inviteRow(name);
 const calls=()=>reports.apiCalls.filter(c=>c.path==='/api/groups/'+action);
 const unchanged=()=>overview.group_invitations.includes(proposal);
 const running=count=>brief(()=>calls().length===count&&calls().at(-1)?.ok===undefined&&
  unchanged()&&!!dialog()&&control('Saving…',dialog())?.disabled===true&&onScreen(control('Saving…',dialog())));
 await guestTap(action+'-review',control(i?'Refresh invitation':'Retract invitation',row()),
  ()=>onScreen(dialog()),'confirmation names the exact invited person');
 await guestTap(action+'-refused',control(confirm,dialog()),running(1),'exact invitation confirmation is visibly pending',
  ()=>calls().length===1&&calls()[0].ok===false&&unchanged()&&!!dialog()&&
   control(confirm,dialog())?.disabled===false&&onScreen(dialog().querySelector('[role="alert"]'))&&
   dialog().querySelector('[role="alert"]').textContent==='Fixture invitation write refused');
 await guestTap(action+'-retry',control(confirm,dialog()),running(2),'same invitation confirmation is visibly pending on retry',
  ()=>calls().length===2&&calls()[1].ok===true&&!unchanged()&&!dialog()&&
   (i?onScreen(control('Retract invitation',row()))&&row()?.textContent.includes('waiting for them to accept'):
    !row()&&!!inviteRow('Fixture refresh member')));
 assert(calls().every(c=>c.request?.id===proposal.id),'refusal and retry target the same exact proposal');
 await retire();
}
const guestCard=()=>panel()&&active('article[aria-label="Robin Guest, invited"]',panel());
await guestTap('preview',control('What Robin Guest would see',guestCard()),
 ()=>onScreen(sheet('What Robin Guest would see'))&&sheet('What Robin Guest would see').textContent.includes('Nothing from before.'),
 'exact guest preview shows the history boundary');
await closeSheet('guestchoices.preview-close','What Robin Guest would see');
await guestTap('troubleshooting',control('Troubleshooting',panel()),
 ()=>onScreen(sheet('Chat diagnostics'))&&sheet('Chat diagnostics').textContent.includes(unresolvedGuest.state_text),
 'diagnostics open on the exact unresolved participation record');

await closeSheet('guestchoices.diagnostics-close','Chat diagnostics');
const pastList=()=>panel()&&active('ul[aria-label="Past agents"]',panel());
await guestTap('past-agents',control('Past agents (1)',panel()),
 ()=>onScreen(pastList()?.querySelector('li')),'the latest past agent visit is visible');
await guestTap('earlier-agents',control('Show earlier',panel()),
 ()=>onScreen(panel()?.querySelector('ul[aria-label="Show earlier"] li')),'the older visit by the same agent is visible');
const rejoin=control(/^Invite again: /,pastList());
const reads=()=>reports.apiCalls.filter(c=>c.path.startsWith('/api/dm?')).length;
const beforeRejoin=reads();
await guestTap('past-agent-invite-again',rejoin,()=>onScreen(sheet('Bring someone in')),
 'the selected past agent opens the picker before the participation check',
 ()=>onScreen(sheet('Bring someone in'))&&reads()>beforeRejoin&&onScreen(sheet('Bring someone in').querySelector('input')));
await closeSheet('guestchoices.rejoin-close','Bring someone in');
if(!panel())await guestTap('reopen-panel',control(/Who’s in this chat/),()=>onScreen(panel()),'group room reopens');
await guestTap('bring-someone-in',control('Bring someone in',panel()),
 ()=>onScreen(sheet('Bring someone in')),'the invitation picker opens for the group');
