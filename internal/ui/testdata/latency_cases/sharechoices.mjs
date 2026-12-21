// Two synthetic invitation routes, each restricted to the exact reviewed history.
view.kind=overview.dms[0].kind='group';
view.title=overview.dms[0].title='Vitalii sharing choices';
view.messages=Array.from({length:16},(_,i)=>{
 const id=(500+i).toString(16).padStart(32,'0');
 return {...view.messages[0],id,lid:id,topic:'',body:'Sharing context '+i,
  at:new Date(Date.now()-(16-i)*3600e3).toISOString(),
  group_ref:{lid:id,author:me.fingerprint,hash:'8'.repeat(64)},
  attachments:i===15?[{name:'reviewed.txt',size:12,sha256:'1'.repeat(64)}]:[]};
});
const reviewed=view.messages.at(-1),teamPerson=peers[0],guestPerson=peers[1];
const shareNote='Only the reviewed line and file';
const shareCalls={team:0,guest:0};
const shareAPI=host.api;
host.api=async(path,body)=>{
 const url=new URL(path,location.origin);
 if(url.pathname==='/api/teams/snapshot'){
  assert(JSON.stringify(body)===JSON.stringify({teams:[teams.teams[0].id]}),'exact reviewed list snapshot');
  await pause(120);
  return {realm_id:'fixture',sources:[],persons:[{id:teamPerson.person}],at:1};
 }
 if(url.pathname==='/api/dm'&&url.searchParams.get('group_refs')==='1'){
  assert(url.searchParams.get('id')===view.id,'exact group reference lookup');
  return clone(view);
 }
 if(path==='/api/groups/invitations')return clone(overview.group_invitations||[]);
 if(path==='/api/groups/invite'||path==='/api/dm/guest/invite'){
  const team=path==='/api/groups/invite';
  const exact=team?{conv:view.id,person:teamPerson.person,history:{refs:[reviewed.group_ref]}}
    :{conv:view.id,topic:'',host:guestPerson.address,share:[reviewed.lid],note:shareNote};
  assert(JSON.stringify(body)===JSON.stringify(exact),'exact reviewed recipient, scope, history and note: '+JSON.stringify(body));
  const attempt=++shareCalls[team?'team':'guest'];
  assert(attempt<=2,'unexpected duplicate invite');
  await pause(120);
  if(attempt===1)throw Error('Synthetic exact invitation refused');
  if(!team)return {pid:'b'.repeat(32),state:'pending'};
  const row={id:'a'.repeat(32),conv:view.id,direction:'out',status:'pending',title:view.title,inviter:me.person,target:body.person,history:body.history.refs};
  overview.group_invitations=[row];emit();return clone(row);
 }
 return shareAPI(path,body);
};

// --- actions ---
await chat();
const title='Bring someone in',dialog=()=>sheet(title);
const find=(selector,box=dialog())=>box?.querySelector(selector);
const act=(name,box=dialog())=>box&&control(name,box);
const run=(id,el,feedback,description,done)=>tap('sharechoices.'+id,el,feedback,description,done);
const labelFor=(pattern,box=dialog())=>[...box.querySelectorAll('label')].find(l=>pattern.test(l.textContent));
const pick=(id,pattern,feedback,box)=>run(id,labelFor(pattern,box)?.control,feedback,'exact sharing option changes');
const mode=name=>labelFor(new RegExp('^'+name+'$'))?.control?.checked;
const open=id=>run(id,control('Bring in')||control(title),()=>!!dialog(),'invitation sheet opens',()=>!!find('input[name="invite-scope"]')||!!find('section[aria-label="Pending invitations"]'));
const preview=box=>find('section[aria-label$=" will see"]',box);
const onlyLast=box=>preview(box)?.querySelectorAll('li').length===1&&preview(box).querySelector('li').textContent.includes(reviewed.body);
const lastChoice=()=>[...dialog().querySelectorAll('li label')].find(l=>[...l.querySelectorAll('span')].some(s=>s.textContent===reviewed.body));
const progress=()=>find('section[aria-label="Pending invitations"]');
const status=(heading,person,row)=>onScreen(progress()?.querySelector('h3'))&&progress().querySelector('h3').textContent===heading&&progress().querySelector('li')?.textContent===person.label+' · '+row;
const send=async(kind,person,button,complete)=>{
 const pending=brief(()=>status('Sending invitations',person,'Sending…'));
 await run(kind+'-refused',button,pending,'reviewed recipient visibly sending',
  ()=>status('Invitations need review',person,'Needs review')&&find('[role="alert"]',progress())?.textContent.includes('Synthetic exact invitation refused')&&shareCalls[kind]===1);
 await run(kind+'-retry',act('Retry this invitation'),pending,'same reviewed recipient visibly sending again',
  ()=>shareCalls[kind]===2&&complete());
};
await open('team-open');
if(!labelFor(/^Whole chat/)?.control?.checked)await pick('team-whole',/^Whole chat/,()=>labelFor(/^Whole chat/)?.control?.checked);
const teamBox=()=>find('section[aria-label="Invite team people"]');
await pick('team-member',/^Add as a permanent member/,()=>!!teamBox());
const list=()=>find('select',teamBox());
await until(()=>list()?.options.length>1,'synthetic people list available');
await fill('sharechoices.team-list',list(),teams.teams[0].id,()=>act('Add list’s people',teamBox())?.disabled===false,'exact named list can be reviewed');
await run('team-people',act('Add list’s people',teamBox()),()=>!!find('section[aria-label="Pending selection from Fixture list"]',teamBox()),'exact list review appears',()=>!!act('Remove '+teamPerson.label,teamBox()));
const teamInvite=()=>act('Invite selected team people',teamBox());
await pick('team-history',/^Share reviewed history with these people$/,()=>!!preview(teamBox())&&teamInvite()?.disabled,teamBox());
const count=()=>find('output',teamBox())?.textContent;
await run('more',act('More messages',teamBox()),()=>count()==='15','recent count rises to fifteen',()=>count()==='15'&&preview(teamBox())?.textContent.includes('+11 more'));
await run('fewer',act('Fewer messages',teamBox()),()=>count()==='10','recent count falls to ten',()=>count()==='10'&&preview(teamBox())?.textContent.includes('+6 more'));
await pick('team-selected',/^Selected messages$/,()=>mode('Selected messages')&&!!lastChoice(),teamBox());
await run('team-pick-file-message',lastChoice().control,()=>onlyLast(teamBox())&&teamInvite()?.disabled,'exact file message previewed, invitation blocked pending file consent');
await pick('team-file-consent',/^Also share the files on these messages$/,()=>teamInvite()?.disabled===false,teamBox());
assert(shareCalls.team===0,'recipient and file consent never send a request');
await send('team',teamPerson,teamInvite(),()=>status('Invitations submitted',teamPerson,'Submitted')&&overview.group_invitations?.[0]?.target===teamPerson.person);
await run('team-close',act('Close invitation progress'),()=>!dialog(),'invitation progress closes');
await retire();
await open('guest-open');
// Reopening the same chat may retain completed progress until acknowledged.
if(progress()){
 await run('team-done',act('Choose someone else'),()=>!progress()&&!!find('input[name="invite-scope"]'),'confirmed team submission returns to picker');
}
const topic=()=>labelFor(/^Only this topic:/)?.control;
if(!topic()?.checked)await pick('guest-topic',/^Only this topic:/,()=>topic()?.checked);
const person=()=>find('input[value="p:'+guestPerson.person+'"]');
await until(person,'exact guest candidate available');
const guestInvite=()=>act(new RegExp('Invite '+guestPerson.label+' as a guest$'));
await run('guest-person',person(),()=>person()?.checked&&!!guestInvite(),'exact guest appears on the confirmation');
const calendar=()=>find('input[aria-label="Calendar date"]');
await run('calendar-open',act('Calendar'),()=>shown(calendar()),'calendar date field becomes reachable');
const day=new Date();
day.setDate(day.getDate()-2);
const date=[day.getFullYear(),String(day.getMonth()+1).padStart(2,'0'),String(day.getDate()).padStart(2,'0')].join('-');
const dateInput=calendar();
dateInput.scrollIntoView({block:'nearest'});
await frame();
await measure('sharechoices.calendar-date',()=>input(dateInput,date),
 ()=>dateInput.value===date&&find('input[placeholder="YYYY-MM-DD"]')?.value===date,
 'calendar updates the reviewed cutoff',
 ()=>dateInput.value===date&&find('[data-invite-summary]')?.textContent.startsWith('Shares 16 earlier messages'),
 {text:{el:dateInput,value:date,calendar:true}});
const selectedCard=labelFor(/^Selected messages$/).parentElement;
await run('guest-selected-card',selectedCard,()=>mode('Selected messages')&&!!lastChoice(),'clicking the card body selects exact messages');
await until(lastChoice,'reviewable guest message');
if(!lastChoice().control.checked)await run('guest-pick-file-message',lastChoice().control,()=>onlyLast(dialog())&&guestInvite()?.disabled,'only the selected file message is previewed');
const guestFiles=/^Also share the 1 file on these messages$/;
if(!labelFor(guestFiles).control.checked)await pick('guest-file-consent',guestFiles,()=>guestInvite()?.disabled===false);
const note=()=>find('input[placeholder="A note for them (optional)"]');
await fill('sharechoices.note',note(),shareNote,()=>note()?.value===shareNote,'exact invitation note appears as entered');
assert(shareCalls.guest===0,'note and file consent never send a request');
await send('guest',guestPerson,guestInvite(),()=>!dialog()&&visibleText('Invited '+guestPerson.label+'; they decide whether to join.'));
