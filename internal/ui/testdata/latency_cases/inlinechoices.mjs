// Exact executor identity makes the answer a verified reply in this chat.
const inlineAgent=catalog.agents[0].record.id;
const inlinePID='b'.repeat(32);
const inlineTarget={address:overview.me.address,fingerprint:overview.me.fingerprint,agent_id:inlineAgent};
view.agents.push({pid:inlinePID,agent_id:inlineAgent,host:{...me,address:overview.me.address,
 fingerprint:overview.me.fingerprint},state:'active',state_text:'Active',can_ask:true,
 can_decide:false,host_here:true,inviter:me,invited:now,tasks_from:[],shared:[],missing:0,held:0});
const inlineRow=(digit,fields)=>{
 const id=digit.repeat(32);
 const message={id,lid:id,at:now,dir:'out',from:overview.me.address,kind:'question',
  pid:inlinePID,target:inlineTarget,can:[],actions:[],reactions:[],...fields};
 view.messages.push(message);
 return message;
};
const inlineAsked=inlineRow('3',{body:'Which fixture reply belongs here?',exec:{state:'answered',host:overview.me.address,attempt:1}});
inlineRow('4',{kind:'message',body:'An unrelated intervening chat message'});
const inlineAnswered=inlineRow('5',{dir:'in',kind:'answer',body:'The exact verified fixture reply',
 verified_agent:true,agent_id:inlineAgent,reply_to:inlineAsked.id});
const inlineWaiting=inlineRow('6',{body:'Check the approved fixture budget',job_detail:'Which budget should I use?',
 exec:{state:'needs_human',host:overview.me.address,attempt:1},actions:['resolve']});
const inlineQuiet=inlineRow('7',{body:'Check the fixture window',
 exec:{state:'needs_human',host:overview.me.address,attempt:1},actions:['resolve']});
const inlineProposal=inlineRow('8',{dir:'in',kind:'answer',status:'proposal',body:'Suggest checking the fixture inventory',
 verified_agent:true,agent_id:inlineAgent});
const inlineApproved=inlineRow('9',{kind:'task',body:'Check the approved fixture inventory',
 proposal:{proposal_id:inlineProposal.id},exec:{state:'answered',host:overview.me.address,attempt:1}});
const inlineStopped=inlineRow('a',{dir:'in',from:peer.address,kind:'task',body:'Interrupted fixture task',
 state:'interrupted',actions:['accept','resolve']});
const inlineGroup={origin:'ui',send_group:'b'.repeat(32),send_group_author:overview.me.fingerprint,
 body:'One fixture question sent to two agents'};
const inlinePrimary=inlineRow('c',inlineGroup);
const inlineSecondary=inlineRow('d',{...inlineGroup,pid:'e'.repeat(32),target:{...inlineTarget,agent_id:'2'.repeat(32)}});
view.agents.push({...view.agents.at(-1),pid:inlineSecondary.pid,agent_id:inlineSecondary.target.agent_id});
const inlineOriginal=inlineRow('f',{kind:'message',origin:'ui',body:'Original fixture message',can:['edit']});
const inlineEdited='Replacement fixture message';
const inlineEditRefusal='Synthetic edit refusal';
let inlineEdits=0;
const inlineForward=inlineRow('2',{kind:'message',body:[
 'Shared by Fixture at '+now+' · quoted topic snapshot from another chat.',
 '', 'Original speakers and times below are attributed by the person sharing this snapshot. Source tasks and permissions stay in the source chat. Quoted mention links are inert. Later messages and running work remain there.',
 '', 'Fixture author — '+now, '', '> '+inlineOriginal.body, '',
 '[Open source message](agentnet:message/'+inlineOriginal.id+'?conv='+view.id+')',''
].join('\n')});
view.agents[0].shared=[inlineOriginal.id];
const inlineJoined=inlineRow('0',{kind:'message',event_type:'accept',event:'Fixture agent joined this DM.'});
const inlineTopic='e'.repeat(32);
view.topics.push({id:inlineTopic,conv:view.id,title:'Fixture move destination',state:'active',count:1,last_at:now});
const inlineMoved=inlineRow('e',{kind:'message',body:'Fixture message moved out of Main flow',topic:inlineTopic});
const inlineMove=inlineRow('1',{dir:'in',kind:'message',verified_agent:true,agent_id:inlineAgent,
 origin:'agent:organization',body:'Moved one fixture message',claimed_key:overview.me.fingerprint,
 topic_event:{action:'move',moves:[{lid:inlineMoved.lid,author:overview.me.fingerprint,hash:'3'.repeat(64),topic:inlineTopic}],
 request:{lid:inlineAsked.lid,author:overview.me.fingerprint,hash:'4'.repeat(64)}}});
let inlineUndos=0;
const inlineUndoRefusal='Synthetic undo refusal';
const inlineAPI=host.api;
const inlineWrites=[];
const inlineRefusal='Synthetic inline handling refusal';
host.api=async(path,body)=>{
 if(path==='/api/topic/organization/undo'){
  assert(body.conv===view.id&&body.lid===inlineMove.lid&&body.author===inlineMove.claimed_key&&
   /^[0-9a-f]{32}$/.test(body.id),'exact fixture move undo');
  await pause(25);
  if(++inlineUndos===1)throw Error(inlineUndoRefusal);
  inlineMoved.topic='';
  emit();
  return [];
 }
 if(path==='/api/message/edit'){
  assert(body.id===inlineOriginal.id&&body.text===inlineEdited,'exact fixture edit');
  await pause(25);
  inlineEdits++;
  throw Error(inlineEditRefusal);
 }
 if(path!=='/api/act'||body?.do!=='resolve')return inlineAPI(path,body);
 assert([inlineWaiting.id,inlineQuiet.id].includes(body.id)&&Object.keys(body).sort().join(',')==='do,id','exact inline resolution');
 const attempt=inlineWrites.push(body);
 await pause(25);
 if(attempt===1)throw Error(inlineRefusal);
 const message=[inlineWaiting,inlineQuiet].find(m=>m.id===body.id);
 message.exec={...message.exec,state:'resolved'};
 message.actions=[];
 emit();
 return {note:'Fixture handling recorded'};
};

// --- actions ---
await chat();
const row=m=>root.querySelector('[data-mid="'+m.id+'"]');
const flash=m=>row(m)?.getAnimations().some(animation=>animation.playState==='running');
const jump=async(id,button,target)=>tap(id,button,()=>flash(target),'exact destination highlights',
 ()=>flash(target)&&onScreen(row(target)));
await jump('inlinechoices.view-reply',control('View reply',row(inlineAsked)),inlineAnswered);
await jump('inlinechoices.answer-to',control(/^↳ answer to /,row(inlineAnswered)),inlineAsked);
await tap('inlinechoices.request-details',control(/Answered/,row(inlineAsked)),
 ()=>onScreen(sheet('Message details'))&&sheet('Message details').textContent.includes(inlineAsked.id),
 'details name the exact answered request');
await closeSheet('inlinechoices.close-details','Message details');
await jump('inlinechoices.view-proposal',control('View proposal',row(inlineApproved)),inlineProposal);
const approved=row(inlineApproved).querySelector('[data-approved-task-text]');
await tap('inlinechoices.approved-text',approved.querySelector('summary'),
 ()=>approved.open&&[...approved.querySelectorAll('p')].some(p=>p.textContent===inlineApproved.body&&onScreen(p)),
 'the exact approved task text becomes visible');
const turn=()=>row(inlineWaiting)?.querySelector('[data-agent-needs-you]');
await tap('inlinechoices.reply-in-composer',control('Reply',turn()),()=>{
 const cancel=control('Cancel reply');
 return onScreen(cancel)&&cancel.parentElement.textContent.includes(inlineWaiting.body);
},'composer displays the exact source request');
await tap('inlinechoices.cancel-reply',control('Cancel reply'),()=>!control('Cancel reply'),'composer drops the linked reply');
assert(inlineWrites.length===0&&!reports.apiCalls.some(c=>c.path==='/api/operator/decide'||c.path==='/api/request/followup'),
 'starting or cancelling an inline reply does not continue execution');
const label='Mark as handled';
const title='Mark as handled?';
const confirm=()=>control(label,sheet(title));
const pending=m=>brief(()=>onScreen(row(m)?.querySelector('[data-dismiss-pending]')));
const openHandle=(id,area)=>tap(id,control(label,area),()=>onScreen(sheet(title)),'exact request handling confirmation opens');
await openHandle('inlinechoices.handle-turn',turn());
await tap('inlinechoices.handle-refused',confirm(),pending(inlineWaiting),'clarification shows handling pending',
 ()=>inlineWrites.length===1&&inlineWaiting.exec.state==='needs_human'&&onScreen(control(label,turn()))&&visibleText(inlineRefusal));
await retire();
await openHandle('inlinechoices.handle-turn-retry',turn());
await tap('inlinechoices.handle-turn-confirm',confirm(),pending(inlineWaiting),'clarification shows handling pending',
 ()=>inlineWrites.length===2&&inlineWaiting.exec.state==='resolved'&&!turn()&&inlineQuiet.exec.state==='needs_human');
await retire();
await openHandle('inlinechoices.handle-without-detail',row(inlineQuiet));
await tap('inlinechoices.handle-without-detail-confirm',confirm(),pending(inlineQuiet),'request without a detail shows handling pending',
 ()=>inlineWrites.length===3&&inlineQuiet.exec.state==='resolved'&&!control(label,row(inlineQuiet)));
assert(inlineWrites.map(write=>write.id).join()=== [inlineWaiting.id,inlineWaiting.id,inlineQuiet.id].join(),
 'only the exact requested resolutions were attempted');

await retire();
const stopped=()=>row(inlineStopped)?.querySelector('[data-terminal-request]');
await tap('inlinechoices.stopped-disclose',stopped()?.querySelector('summary'),
 ()=>stopped().open&&onScreen(control('Message actions',stopped())),
 'interrupted request exposes its own message actions');
await tap('inlinechoices.stopped-actions',control('Message actions',stopped()),
 ()=>onScreen(sheetAction('Details')),'interrupted message actions sheet becomes visible');

const stoppedDialog=sheetAction('Details')?.closest('[role="dialog"]');
const stoppedTitle=stoppedDialog?.querySelector('h2')?.textContent;
await closeSheet('inlinechoices.stopped-actions-close',stoppedTitle);
const outcomes=row(inlinePrimary)?.querySelector('[data-agent-outcomes]');
const secondary=()=>outcomes?.querySelector('[data-agent-outcome="'+inlineSecondary.id+'"]');
const secondaryActions=()=>secondary()&&control(/^Actions for /,secondary());
const outcomeSummary=outcomes?.querySelector('summary');
outcomeSummary?.scrollIntoView({block:'center'});
await tap('inlinechoices.outcomes',outcomeSummary,
 ()=>outcomes.open&&onScreen(secondaryActions()),
 'grouped send exposes its second exact agent outcome');
// Details sits below the fold in a short window. Match the visible sheet
// to the selected agent and original question, including duplicate names.
const outcomeAgent=secondaryActions().getAttribute('aria-label').slice('Actions for '.length);
const outcomeSheet=()=>sheetAction('Details')?.closest('[role="dialog"]');
await tap('inlinechoices.outcome-actions',secondaryActions(),()=>{
 const box=outcomeSheet(),heading=box?.querySelector('h2');
 return onScreen(heading)&&heading.textContent.startsWith(outcomeAgent)&&box.textContent.includes(inlineSecondary.body)&&onScreen(control('Reply',box));
},'the secondary outcome opens its own actions');
const outcomeTitle=outcomeSheet().querySelector('h2').textContent;
await closeSheet('inlinechoices.outcome-actions-close',outcomeTitle);
const openOriginal=row(inlineForward)?.querySelector('[data-forwarded-item] button');
await jump('inlinechoices.forward-original',openOriginal,inlineOriginal);

const original=()=>row(inlineOriginal);
const editor=()=>original()?.querySelector('textarea[aria-label="New text"]');
const editPending=brief(()=>onScreen(original()?.querySelector('[data-message-change="pending"]')));
const editFailed=n=>()=>inlineEdits===n&&onScreen(original()?.querySelector('[data-message-change="failed"]'))&&
 original().textContent.includes(inlineEditRefusal)&&original().textContent.includes(inlineOriginal.body);
await contextMenu('inlinechoices.edit-actions',original().querySelector('[data-message-bubble]'),
 ()=>onScreen(sheetAction('Edit')),'exact message edit action visible');
await tap('inlinechoices.edit-open',sheetAction('Edit'),()=>onScreen(editor()),'exact message editor opens');
await retire();
await fill('inlinechoices.edit-text',editor(),inlineEdited,()=>editor()?.value===inlineEdited,'typed replacement appears');
await tap('inlinechoices.edit-refused',control('Save',original()),editPending,'exact message shows edit pending',editFailed(1));
await tap('inlinechoices.edit-again',control('Edit again',original()),()=>onScreen(editor())&&editor().value===inlineEdited,
 'the exact failed edit reopens with its retained text');
await tap('inlinechoices.edit-retry-refused',control('Save',original()),editPending,'reopened edit shows pending again',editFailed(2));
await tap('inlinechoices.edit-discard',control('Discard edit',original()),
 ()=>!original().querySelector('[data-message-change]')&&original().textContent.includes(inlineOriginal.body)&&inlineEdits===2,
 'discard removes only the local failed edit');

await tap('inlinechoices.joined-details',row(inlineJoined)?.querySelector('[data-event-action]'),
 ()=>onScreen(row(inlineJoined)?.querySelector('[data-event-details]')),'joined line opens its full record');
await tap('inlinechoices.joined-history',row(inlineJoined)?.querySelector('[data-event-details] [data-event-action]'),
 ()=>[...scope().querySelectorAll('[role="dialog"] li')].some(li=>onScreen(li)&&li.textContent.endsWith(inlineOriginal.body)),
 'joined agent disclosure shows the exact earlier message shared with it');
const historyTitle=[...scope().querySelectorAll('[role="dialog"] h2')].find(h=>/^What .* saw$/.test(h.textContent))?.textContent;
await closeSheet('inlinechoices.joined-history-close',historyTitle);
const undo=()=>control('Undo topic move',row(inlineMove));
const restoring=brief(()=>onScreen(control('Restoring…',row(inlineMove))));
await tap('inlinechoices.undo-move-refused',undo(),restoring,'exact move shows restoring',
 ()=>inlineUndos===1&&inlineMoved.topic===inlineTopic&&onScreen(undo())&&visibleText(inlineUndoRefusal));
await tap('inlinechoices.undo-move-retry',undo(),restoring,'exact move returns to restoring',
 ()=>inlineUndos===2&&inlineMoved.topic===''&&onScreen(control('Topic move undone',row(inlineMove)))&&
 root.querySelector('[data-mid="'+inlineMoved.id+'"]')?.textContent.includes(inlineMoved.body)&&
 reports.apiCalls.filter(c=>c.path==='/api/topic/organization/undo'&&c.ok===true).length===1);
