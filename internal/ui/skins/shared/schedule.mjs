// Shared scheduled-message UI. Entries supply their existing draft/host binding;
// this never invokes ordinary Send, switches workspaces or installs a timer.
import {captureSchedule,clearScheduledDraft,localScheduleTime,scheduleDue,scheduleEdit,scheduleNote,scheduleReason,scheduleRefused,scheduleSaveNote,scheduleStanding,scheduleSummary,scheduleTopic,scheduleWaiting,submitSchedule} from './schedule-model.mjs';
import {scheduleSaveIDs,scheduleSaves} from './schedule-saves.mjs';
import {collectivePlain} from './collective-mentions.mjs';

const states=Object.freeze({pending:'Pending',dispatching:'Preparing to send',sent:'Queued to send',cancelled:'Cancelled',needs_review:'Needs review'});
// A message as it reads: a tag is its name, not its address.
const shown=body=>collectivePlain(body||'').replace(/\[@([^\[\]\r\n]{1,80})\]\(agentnet:(?:person|guest|agent)\/[A-Za-z0-9_-]{1,64}\)/g,'@$1');
const mutable=row=>row.state==='pending'||row.state==='needs_review';
const statusOf=row=>scheduleStanding(row).label||states[row.state]||'Unavailable';
// The words under a schedule's status; a review reason is the status itself.
const explain=(p,row)=>{if(!p)return;p.textContent=row&&row.state!=='needs_review'?noteOf(row):'';p.hidden=!p.textContent;};
const noteOf=row=>row.state==='needs_review'?reviewReason(row):scheduleStanding(row).detail||row.state==='sent'&&row.detail||'';
// The host's own safe words for why it stopped (MEL-908); older rows have none.
const reviewReason=row=>typeof row.detail==='string'&&row.detail?row.detail:'The chat, audience or attachments need review before sending.';
const zone=()=>Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC';
const freezeAudience=a=>Object.freeze({...a,persons:Object.freeze([...(a.persons||[])]),pids:Object.freeze([...(a.pids||[])])});
const defaultAudience=a=>[...(a.persons||[]).map(id=>'Verified participant ('+id.slice(0,8)+')'),...(a.pids||[]).map(id=>'Invited participant ('+id.slice(0,8)+')')].join(', ')||'No recipients';

export function mountSchedule({root,host,owner,context,capture,getDraft,setDraft,audienceText=defaultAudience,topicText=()=> 'Named topic',agentText=()=> 'an agent',subscribe,isCurrent=()=>true,onBlockingChange,outboxRoot,onOutboxChange,chatText=()=> 'Chat',getDrafts=()=>[],resumeDraft,getReminders=()=>[],getReminderHistory=()=>[],openOriginalSave}) {
  if(typeof owner!=='string'||!owner)throw Error('Supply the creating skin draft namespace.');
  const doc=root.ownerDocument,win=doc.defaultView,handle=host.workspace.handle;
  const node=(tag,text='',props={})=>{const n=doc.createElement(tag);n.textContent=text;Object.assign(n,props);return n;};
  const button=(text,run,disabled=false)=>{const b=node('button',text,{type:'button',className:'an-hit',disabled,onclick:()=>{if(active()&&!b.disabled)run();}});return b;};
  const para=(text,role)=>{const p=node('p',text,{className:'hint'});if(role)p.setAttribute('role',role);return p;};
  const field=(label,type,value,change)=>{const box=node('label',label),input=node(type==='textarea'?'textarea':'input','',{...(type==='textarea'?{}:{type}),value,disabled:busy});input.setAttribute('aria-label',label);input.oninput=()=>change(input.value);box.append(input);return box;};
  // asks: the agents a message is for, when it is a question.
  const asks=(pids,chat)=>pids?.length?'Asks '+pids.map(pid=>agentText(pid,chat)).join(', ')+'.':'';
  const newID=()=>Array.from(win.crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
  const timeFields=(label,value,change)=>{
    const box=node('fieldset','',{className:'an-schedule-time'}),fields=node('div','',{className:'an-schedule-fields'}),summary=para(scheduleSummary(value));
    const update=()=>{const local=date.children[0].value+'T'+time.children[0].value;change(local);summary.textContent=scheduleSummary(local);};
    const date=field(label+' date','date',value.split('T')[0],update),time=field(label+' time','time',value.split('T')[1]||'',update);
    fields.append(date,time);box.append(node('legend',label==='Send'?'When to send':'Change send time'),fields);if(pane!=='list')box.append(para('Local timezone: '+zone()));box.append(summary);return box;
  };
  let dead=false,pane=null,conv='',epoch=0,listRequest=0,busy=false,loading=false,notice='',snapshot=null,audience=null,due='',rows=[],selected=null,editBody='',editTime='',removeFiles=false,review=null,approved,found=null,forgetting=false,historyOpen=false,inOutbox=false,editing=false;
  let unsaved=new Set(),lastBlocking,ledger,off,historyRows=[],historyLoaded=false,historyLoading=false,historyRequest=0,selectedReminder=null,opening=null,changing=null,checking=null,listFailed=false;
  const menu=node('div','',{className:'topics-actions'}),hint=para(''),dialog=node('dialog','',{className:'topics-list an-schedule-dialog'}),content=node('div');
  const heading=node('h2'),runtime=para(scheduleNote);
  const entryButton=button('Schedule…',()=>{
    const draft=getDraft(context().conv),prepared=!!draft?.text?.trim()||!!draft?.files?.length;
    void (!eligibility()&&prepared?openCreate():openList());
  });
  const createButton=button('Schedule message',()=>{if(pane!=='create')void openCreate();}),listButton=button(outboxRoot?'Open Outbox':'Scheduled messages',()=>{if(pane!=='list')void openList();}),navigation=node('nav','',{className:'an-schedule-nav'});
  navigation.setAttribute('aria-label','Scheduling');navigation.append(createButton,listButton);
  const tabs=node('nav','',{className:'an-schedule-nav'}),tabButtons=new Map();tabs.setAttribute('aria-label','Outbox');
  for(const [key,label]of [['list','Scheduled'],['drafts','Drafts'],['reminders','Reminders']]){const tab=button(label,()=>void openOutbox(key));tabButtons.set(key,tab);tabs.append(tab);}
  menu.append(entryButton,hint);root.append(menu);
  const bound=()=>host.workspace.handle===handle;
  const active=()=>!dead&&bound()&&root.isConnected&&isCurrent();
  const viewing=(version=epoch)=>active()&&!!pane&&version===epoch&&(inOutbox||context().conv===conv)&&dialog.isConnected;
  const block=()=>Object.values(ledger.snapshot()).some(s=>!!s.attempt&&(s.status==='saving'||s.status==='uncertain'));
  const eligibility=()=>scheduleReason(context());
  const slot=()=>ledger.snapshot()[conv];
  const api={
    stage:file=>{if(!active())throw Error('The view changed. Your draft is kept.');return host.stage(file);},
    discard:ids=>bound()?host.api('/api/upload/discard',{ids}):Promise.resolve(),
    createSchedule:async payload=>{
      if(!active()){
        const ids=(payload.files||[]).filter(f=>typeof f==='string');if(ids.length)await api.discard(ids).catch(()=>{});
        throw Error('The view changed. Your draft is kept.');
      }
      return host.api('/api/schedule/create',payload);
    },
    cancelSchedule:(id,rev)=>host.api('/api/schedule/cancel',{id,rev}),
    schedule:id=>host.api('/api/schedules?'+new URLSearchParams({id})),
  };
  function changed(){
    if(!active())return;
    for(const saved of ledger.takeConfirmed()){
      if(!active())return;
      setDraft(saved.conv,clearScheduledDraft(getDraft(saved.conv),saved.attempt));
    }
    if(!active())return;
    const blocking=block();if(blocking!==lastBlocking){lastBlocking=blocking;onBlockingChange?.(blocking);}
    update();if(viewing())paint();
  }
  ledger=scheduleSaves(host,changed,owner);
  function update(repaint=true){
    if(!active())return;
    const c=context(),why=eligibility();createButton.disabled=busy||!!why;createButton.title=why;hint.textContent=why;
    listButton.disabled=busy||!c.supported||!c.conv||!c.ordinary||!!c.followup;
    listButton.title=listButton.disabled?(why||'Choose an ordinary human chat.') : '';
    entryButton.disabled=listButton.disabled;entryButton.title=listButton.title;
    if(pane&&!inOutbox&&conv!==c.conv)close();
    if(repaint&&viewing()&&inOutbox&&pane!=='list'&&!busy)paint();
  }
  function close(){
    const wasOutbox=inOutbox;inOutbox=false;opening=null;checking=null;listFailed=false;
    epoch++;listRequest++;historyRequest++;pane=null;selected=null;selectedReminder=null;review=null;approved=undefined;rows=[];snapshot=null;audience=null;found=null;forgetting=false;loading=false;notice='';historyOpen=false;historyRows=[];historyLoaded=false;historyLoading=false;
    if(dialog.open)dialog.close();dialog.remove();content.replaceChildren();
    if(wasOutbox)onOutboxChange?.(false);
  }
  function show(kind,global=false){
    close();inOutbox=global;conv=global?'':context().conv;pane=kind;heading.textContent=global?'Outbox':kind==='create'?'Schedule message':'Scheduled messages';dialog.setAttribute('aria-label',heading.textContent);
    dialog.className='topics-list an-schedule-dialog'+(global?' an-outbox-view':'');
    dialog.replaceChildren(heading,global?tabs:navigation,runtime,button('Close',close),content);(global?outboxRoot||root:root).append(dialog);dialog.showModal();if(global)onOutboxChange?.(true);paint();
    return epoch;
  }
  async function openCreate(){
    if(!active())return;
    update();
    // Eligibility controls new writes. A prior uncertain intent stays reviewable.
    const previous=ledger.snapshot()[context().conv];
    if(eligibility()&&(!previous||previous.status==='refused'))return;
    const version=show('create');if(slot()&&slot().status!=='refused')return;
    // Freeze the draft now; changes while the preview is open remain in the entry.
    const captured=capture(conv);snapshot={body:captured.body,asks:Object.freeze([...(captured.asks||[])]),draft:Object.freeze({...scheduleTopic(captured.draft,newID),files:Object.freeze((captured.draft.files||[]).map(f=>Object.freeze({...f})))})};due=localScheduleTime();loading=true;paint();
    try{const a=await host.api('/api/schedule/audience?'+new URLSearchParams({conv,topic:snapshot.draft.topic||''}));if(viewing(version))audience=freezeAudience(a);}
    catch{if(viewing(version))notice='The current audience could not be verified. Your draft is kept. Close and reopen to review it again.';}
    finally{if(viewing(version)){loading=false;paint();}}
  }
  async function openList(){
    if(outboxRoot)return openOutbox('list');
    if(!active())return;update();const c=context();if(!c.supported||!c.conv||!c.ordinary||c.followup)return;
    show('list');await refresh();
  }
  async function openOutbox(tab='list'){
    if(!active())return;
    const kind=tab==='scheduled'?'list':tab;if(!['list','drafts','reminders'].includes(kind))return;
    opening=null;checking=null;listFailed=false;selectedReminder=null;
    if(!inOutbox)show(kind,true);
    else{epoch++;listRequest++;historyRequest++;pane=kind;selected=null;editing=false;review=null;approved=undefined;historyOpen=false;historyRows=[];historyLoaded=false;historyLoading=false;notice='';loading=false;paint();}
    if(kind==='list'){
      if(!context().supported){notice='Scheduled messages are unavailable on this device. Update AgentNet to manage them here.';paint();return;}
      await refresh();
    }
  }
  // A change that came too late leaves the list like one that was made: say so.
  // Its answer is asked for again with the next list until it is here.
  function late(list,version){
    const gone=[...unsaved].filter(id=>!list.some(row=>row.id===id&&scheduleWaiting(row)));
    unsaved=new Set([...gone,...list.filter(row=>row.sync==='saving'||row.sync==='cancelling').map(row=>row.id)]);
    for(const id of gone)host.api('/api/schedules?'+new URLSearchParams({id})).then(row=>{
      if(!viewing(version)||!unsaved.delete(id))return;
      if(row.state==='sent'&&row.detail){notice=row.detail;if(!selected)paint();}
    },e=>{if(e?.status===404)unsaved.delete(id);});
  }
  async function refresh(){
    if(!viewing()||pane!=='list')return;
    const version=epoch,request=++listRequest,chat=conv;loading=true;listFailed=false;if(!selected)paint();
    try{const result=await host.api('/api/schedules?'+new URLSearchParams({...(!inOutbox?{conv:chat}:{}),all:inOutbox?'0':'1'}));if(viewing(version)&&request===listRequest){
      late(result||[],version);
      if(!selected)rows=result||[];
      else{
        const status=content.querySelector('[data-schedule-current]');
        const latest=(result||[]).find(row=>row.id===selected.id);
        if(status&&changing?.id!==selected.id)status.textContent=latest?(latest.state==='needs_review'?reviewReason(latest):statusOf(latest)):'This schedule changed. Reopen Scheduled to see its status.';
        if(changing?.id!==selected.id)explain(content.querySelector('[data-schedule-note]'),latest);
      }
    }}
    catch{if(viewing(version)&&request===listRequest)listFailed=true;}
    finally{if(viewing(version)&&request===listRequest){loading=false;if(!selected)paint();}}
  }
  async function loadHistory(){
    if(!viewing()||!inOutbox||pane!=='list'||!historyOpen)return;
    const version=epoch,request=++historyRequest;historyLoading=true;paint();
    try{const result=await host.api('/api/schedules?all=1');if(viewing(version)&&request===historyRequest){historyRows=(result||[]).filter(row=>!scheduleWaiting(row));historyLoaded=true;}}
    catch{if(viewing(version)&&request===historyRequest)notice='Schedule history could not be loaded. Close and reopen history to try again.';}
    finally{if(viewing(version)&&request===historyRequest){historyLoading=false;paint();}}
  }
  async function save(attempt){
    if(!viewing()||busy||eligibility())return;
    const chat=conv,version=epoch;busy=true;notice='';
    try{ledger.begin(chat,attempt);}catch{busy=false;notice='Resolve the original unconfirmed save before starting another schedule.';paint();return;}
    try{
      await submitSchedule(api,attempt);ledger.settle(chat,attempt.payload.id,'confirmed');
      if(viewing(version)){await openList();if(viewing())notice='Scheduled. It has not been sent yet.';}
    }catch(error){
      const refused=scheduleRefused(error);ledger.settle(chat,attempt.payload.id,refused?'refused':'uncertain',scheduleSaveNote(error));
    }finally{busy=false;if(viewing())paint();else update(false);}
  }
  function start(){
    if(!snapshot||!audience||busy||eligibility()||slot()&&slot().status!=='refused')return;
    try{
      void save(captureSchedule(newID(),conv,snapshot.body,snapshot.draft,scheduleDue(due),zone(),audience,snapshot.asks,newID));
    }catch{notice='Choose a future time and include a message or file. Your draft is kept.';paint();}
  }
  async function lookup(s){
    if(!viewing()||busy||s.status==='saving')return;
    const chat=conv,version=epoch;busy=true;found=null;paint();
    try{
      const ids=scheduleSaveIDs(s),rows=(await Promise.all(ids.map(id=>api.schedule(id).catch(()=>null)))).filter(Boolean);
      if(!rows.length||rows.some(row=>!ids.includes(row.id)||row.conv!==chat))throw Error('Different saved state.');
      ledger.settle(chat,s.id,'uncertain',rows.length<ids.length?'Found '+rows.length+' of '+ids.length+' copies, one for each agent. The others could not be confirmed. Your draft is kept.':s.attempt?'Saved state found; confirm with same-ID save. The lookup alone cannot verify attachment contents and does not clear your draft.':'Saved state found. Compare it with your draft before explicitly finishing this review. Your draft is kept.');
      if(viewing(version))found={id:s.id,rows};
    }catch{ledger.settle(chat,s.id,'uncertain','Saved state could not be confirmed. It may still be saved by an earlier request. This original intent is kept; no new ID was allocated.');}
    finally{busy=false;if(viewing())paint();else update(false);}
  }
  async function action(row,label,run){
    if(!viewing()||busy)return;
    const version=epoch;changing={id:row.id,label};busy=true;notice='';paint();
    try{
      const returned=await run();
      // It may be sent before the next list: that one leaving is to be explained too.
      unsaved.add(row.id);
      if(viewing(version)){
        // Reconcile the confirmed revision even if the follow-up list is offline.
        if(returned?.id===row.id&&returned.conv===row.conv)
          rows=rows.map(r=>r.id===row.id&&r.rev<=returned.rev?returned:r);
        selected=null;review=null;approved=undefined;await refresh();
      }
    }
    catch{if(viewing(version)){selected=null;review=null;approved=undefined;await refresh();if(viewing(version))notice='The action was not confirmed or the revision changed. Review the refreshed list before trying again. No audience was changed automatically.';}}
    finally{
      changing=null;busy=false;
      if(viewing()&&pane==='list'&&!viewing(version))void refresh();
      else if(viewing()&&pane==='list')paint();
      else update(false);
    }
  }
  async function reviewAudience(row){
    if(!viewing()||busy)return;
    const version=epoch,attempt={row};
    checking=attempt;review=null;notice='';paint();
    const current=()=>viewing(version)&&checking===attempt&&selected===row;
    try{const a=await host.api('/api/schedule/audience?'+new URLSearchParams({conv:row.conv,topic:row.topic||''}));if(current())review=freezeAudience(a);}
    catch{if(current())notice='The current audience could not be verified. The saved audience is unchanged.';}
    finally{if(current()){checking=null;paint();}}
  }
  function paintSlot(s){
    const box=node('section');box.setAttribute('aria-label','Unconfirmed schedule save');
    box.append(para(s.status==='saving'?'Saving schedule…':s.status==='refused'?'Save refused':s.status==='confirmed'?'Confirmed save for another skin':'Unconfirmed save'));
    if(s.attempt)box.append(para(shown(s.attempt.payload.body)),para(new Date(s.attempt.payload.due).toLocaleString()+' · '+s.attempt.payload.timezone));
    for(const f of s.files)box.append(para(f.name+' · '+f.size+' bytes'));
    box.append(para(s.note||''));if(!s.durable)box.append(para('This unconfirmed save won’t be remembered if the page reloads. Keep AgentNet open until you resolve it.','status'));
    if(s.status==='confirmed')box.append(para('Reopen the creating skin to apply its confirmed draft clear. Your draft here is kept.'));
    else{
      if(s.attempt)box.append(button('Retry same save',()=>void save(s.attempt),busy||s.status==='saving'||!!eligibility()));
      if(s.status!=='refused')box.append(button('Check saved state',()=>void lookup(s),busy||s.status==='saving'));
      box.append(button('Forget…',()=>{forgetting=true;paint();},busy||s.status==='saving'));
    }
    if(found?.id===s.id&&!s.attempt){
      for(const row of found.rows){
        box.append(para(shown(row.body)),...(row.ask_pid?[para(asks([row.ask_pid],conv))]:[]),para(new Date(row.due).toLocaleString()+' · '+statusOf(row)));
        for(const f of row.files||[])box.append(para(f.name+' · '+f.size+' bytes'));
      }
      box.append(para('Compare this saved state with your draft. Attachment names and sizes do not prove identical contents.'),button('Keep draft and finish review',()=>{ledger.forget(conv,s.id);found=null;void openList();},busy));
    }
    if(forgetting)box.append(para('It may already be scheduled. Check Scheduled messages before saving again.'),button('Forget unconfirmed save',()=>{ledger.forget(conv,s.id);forgetting=false;found=null;void openCreate();},busy||s.status==='saving'));
    content.append(box);
  }
  function paintCreate(){
    const s=slot();if(s&&s.status!=='refused')return;
    if(!snapshot)return;
    const form=node('form'),why=eligibility();form.onsubmit=e=>{e.preventDefault();start();};
    form.append(para(shown(snapshot.body)||'Attachment message'));for(const f of snapshot.draft.files||[])form.append(para(f.name));
    if(snapshot.draft.newTopic||snapshot.asks.length)form.append(para([snapshot.draft.newTopic?'Opens a new topic.':'',asks(snapshot.asks,conv)].filter(Boolean).join(' ')));
    form.append(timeFields('Send',due,v=>{due=v;}),para('Approved audience'),para(loading?'Verifying current audience…':audience?audienceText(audience,conv):'Audience unavailable'),para('Only the people listed here can get it. The chat is checked again before sending.'));
    if(why)form.append(para(why,'alert'));
    form.append(button(s?'Save changed schedule':'Save schedule',start,busy||loading||!audience||!!why));content.append(form);
  }
  function paintEdit(row,article){
    const waiting=checking?.row===row;
    article.append(field('Scheduled message text','textarea',editBody,v=>{editBody=v;}),timeFields('Reschedule',editTime,v=>{editTime=v;}));
    if(row.files?.length){const label=node('label','Remove all attachments'),check=node('input','',{type:'checkbox',checked:removeFiles,disabled:busy});check.setAttribute('aria-label','Remove all attachments');check.onchange=()=>{removeFiles=check.checked;};label.append(check);article.append(label);}
    article.append(para(approved?'New audience explicitly confirmed: '+audienceText(approved,row.conv):'Changing the text or time keeps the same recipients and attachments.'),button(waiting?'Checking audience…':'Review audience',()=>void reviewAudience(row),busy||waiting));
    if(review)article.append(para(audienceText(review,row.conv)),button('Confirm reviewed audience',()=>{approved=review;review=null;paint();},busy));
    article.append(button('Save schedule changes',()=>{
      try{const change=scheduleEdit(row,editBody,scheduleDue(editTime),zone(),removeFiles,approved);void action(row,'Saving changes…',()=>host.api('/api/schedule/edit',change));}
      catch{notice='Choose a future time and include a message or keep an attachment. No change was saved.';paint();}
    },busy||waiting),button('Keep saved schedule',()=>{checking=null;selected=null;review=null;approved=undefined;void refresh();},busy));
  }
  // An open belongs to this pane and this click. It never locks the writes
  // or another tab. The adapter checks current() before applying a late view.
  async function resume(label,run){
    if(!viewing()||opening||!run)return;
    const version=epoch,back=button('Back to '+(pane==='list'?'Scheduled':pane==='drafts'?'Drafts':'Reminders'),()=>{
      if(current()){opening=null;paint();}
    });
    const current=()=>opening===back&&viewing(version);
    opening=back;notice='';
    const status=para(label,'status');
    content.replaceChildren(status,back);back.focus?.();
    try{
      const result=await run(current);
      if(!current())return;
      if(result?.deleted)status.textContent='That message was deleted.';
      else close();
    }catch{
      if(!current())return;
      opening=null;notice='That original destination could not be opened. Try again when it is available.';paint();
    }
  }
  function paintDrafts(){
    const drafts=getDrafts().filter(d=>d.text?.trim()||d.files?.length);
    content.append(para('Unsent on this device. Files held in this window are not a promise of attachment persistence after reload.'));
    if(!drafts.length)content.append(para('No unsent drafts on this device.'));
    for(const draft of drafts){
      const article=node('article','',{className:'an-outbox-row'}),open=button('',()=>void resume('Opening draft in '+draft.title+'…',current=>resumeDraft(draft.key,draft.record,current)),!resumeDraft);
      open.className+=' an-outbox-summary an-outbox-draft';open.setAttribute('aria-label','Resume draft: '+draft.title);
      open.append(node('strong',draft.title,{className:'an-outbox-chat'}),node('span',draft.text?.trim().slice(0,140)||'Attachment draft',{className:'an-outbox-preview'}),node('span',draft.detail||'Unsent draft',{className:'hint an-outbox-meta'}));
      if(draft.files?.length)open.append(node('span',draft.files.map(f=>typeof f==='string'?f:f.name).join(', '),{className:'an-outbox-files'}));
      article.append(open);content.append(article);
    }
  }
  // Keep exact deletions after Back, even before the next overview catches up.
  const deletedReminders=new Set();
  function openOriginal(r){
    void resume('Opening message in '+(r.chat||r.title)+'…',async current=>{
      const result=await r.open(current);
      if(current()&&r.id&&result?.deleted)deletedReminders.add(r.id);
      return result;
    });
  }
  function paintReminders(){
    const reminders=getReminders();
    content.append(para('Personal reminders only. Nothing is sent.'));
    if(!reminders.length)content.append(para('No pending reminders.'));
    for(const source of reminders){
      const reminder=source.deleted||deletedReminders.has(source.id)?{...source,title:'Deleted message',open:null}:source;
      const article=node('article','',{className:'an-outbox-row'}),open=button('',()=>{selectedReminder=reminder.id;notice='';paint();});
      open.className+=' an-outbox-summary';open.setAttribute('aria-label','View reminder: '+reminder.title);
      open.append(node('time',reminder.when,{className:'an-schedule-when'}),node('strong',reminder.chat||reminder.title,{className:'an-outbox-chat'}),node('span',reminder.title+(reminder.detail?' · '+reminder.detail:''),{className:'an-outbox-preview'}),node('span',reminder.overdue?'Due':'Pending',{className:'hint an-outbox-status'}));article.append(open);
      if(selectedReminder===reminder.id){
        const detail=node('section','',{className:'an-schedule-detail'});detail.setAttribute('aria-label','Reminder details');detail.append(para(reminder.title));
        if(reminder.open)detail.append(button('Open message',()=>openOriginal(reminder)));
        for(const [label,run]of [['Change reminder',reminder.change],['Done',reminder.done],['Cancel reminder',reminder.cancel]])if(run)detail.append(button(label,()=>{Promise.resolve(run()).then(()=>{if(viewing())paint();},()=>{if(viewing()){notice='The reminder action was not confirmed. Refresh its current state before trying again.';paint();}});}));
        detail.append(button('Close details',()=>{selectedReminder=null;paint();}));article.append(detail);
      }
      content.append(article);
    }
    const past=getReminderHistory();
    if(!past.length)return;
    const history=node('details','',{className:'an-schedule-history',open:historyOpen});
    history.append(node('summary','History ('+past.length+')'));
    history.ontoggle=()=>{if(history.isConnected)historyOpen=history.open;};
    for(const r of past){
      const deleted=r.deleted||deletedReminders.has(r.id);
      const row=deleted?node('div'):button('',()=>openOriginal(r));
      row.className+=' an-outbox-summary';
      row.append(node('time',r.when,{className:'an-schedule-when'}),node('strong',r.chat,{className:'an-outbox-chat'}),
        node('span',deleted?'Deleted message':r.title,{className:'an-outbox-preview'}),node('span',r.state==='done'?'Done':'Cancelled',{className:'an-outbox-status'}));
      const article=node('article','',{className:'an-outbox-row'});article.append(row);history.append(article);
    }
    content.append(history);
  }
  function compactRow(row){
    const article=node('article','',{className:'an-outbox-row'}),open=button('',()=>{checking=null;selected=row;editing=false;notice='';paint();},busy);
    open.className+=' an-outbox-summary';open.setAttribute('aria-label','View scheduled message: '+chatText(row.conv));open.setAttribute('data-schedule-id',row.id);
    open.append(node('time',new Date(row.due).toLocaleString([], {dateStyle:'medium',timeStyle:'short'}),{className:'an-schedule-when',dateTime:row.due}),node('strong',chatText(row.conv),{className:'an-outbox-chat'}),node('span',shown(row.body).slice(0,140)||'Attachment message',{className:'an-outbox-preview'}),...(row.ask_pid?[node('span',asks([row.ask_pid],row.conv),{className:'hint'})]:[]),node('span',!selected&&changing?.id===row.id?changing.label:statusOf(row),{className:'hint an-outbox-status'}));
    if(row.state==='needs_review'){
      const reason=reviewReason(row);
      open.setAttribute('aria-description',reason);
      open.append(node('span',reason,{className:'hint an-outbox-reason'}));
    }
    article.append(open);
    if(selected?.id===row.id){
      const original=selected,detail=node('section','',{className:'an-schedule-detail'});detail.setAttribute('aria-label','Scheduled message details');
      detail.append(para(shown(original.body)||'Attachment message'),para(original.topic?topicText(original.topic,original.conv):'Main flow'),para(audienceText(original.audience||{},original.conv)));
      if(original.ask_pid)detail.append(para(asks([original.ask_pid],original.conv)));
      for(const file of original.files||[])detail.append(para(file.name));
      if(original.timezone&&original.timezone!==zone())detail.append(para('Saved timezone: '+original.timezone));
      const status=para(changing?.id===row.id?changing.label:row.state==='needs_review'?reviewReason(row):statusOf(row),'status');
      status.setAttribute('data-schedule-current','');detail.append(status);
      const why=para('');why.setAttribute('data-schedule-note','');explain(why,changing?.id===row.id?null:row);detail.append(why);
      if(mutable(original)){
        if(editing)paintEdit(original,detail);
        else detail.append(button('Edit schedule',()=>{editing=true;editBody=original.body;editTime=localScheduleTime(new Date(original.due));removeFiles=false;review=null;approved=undefined;paint();},busy),button('Send now',()=>void action(original,'Preparing to send…',()=>host.api('/api/schedule/send_now',{id:original.id,rev:original.rev})),busy),button('Cancel schedule',()=>void action(original,'Cancelling…',()=>host.api('/api/schedule/cancel',{id:original.id,rev:original.rev})),busy));
      }
      detail.append(button('Close details',()=>{checking=null;selected=null;editing=false;review=null;approved=undefined;void refresh();},busy));article.append(detail);
    }
    return article;
  }
  function paint(){
    if(!viewing()||opening)return;
    update(false);createButton.setAttribute('aria-pressed',String(pane==='create'));listButton.setAttribute('aria-pressed',String(pane==='list'));for(const [key,b]of tabButtons)b.setAttribute('aria-pressed',String(pane===key));runtime.hidden=inOutbox&&pane!=='list';
    content.replaceChildren();if(notice)content.append(para(notice,'status'));
    if(inOutbox&&pane==='drafts'){paintDrafts();return;}
    if(inOutbox&&pane==='reminders'){paintReminders();return;}
    if(pane==='create')paintCreate();const s=slot();if(s)paintSlot(s);
    if(pane!=='list')return;
    if(loading)content.append(para('Loading scheduled messages…','status'));
    if(listFailed)content.append(para(rows.length?'Could not refresh scheduled messages. Showing the last loaded list.':'Scheduled messages could not be loaded.','alert'),button('Try again',()=>void refresh()));
    content.append(para('Local timezone: '+zone()));
    if(inOutbox)for(const pending of Object.values(ledger.snapshot())){
      const original=node('article','',{className:'an-outbox-row'});original.append(para(chatText(pending.conv)+' · '+(pending.status==='saving'?'Saving schedule':'Unconfirmed save')),button('Review original save',()=>void resume('Opening saved schedule in '+chatText(pending.conv)+'…',current=>openOriginalSave(pending.conv,current)),busy||pending.status==='saving'||!openOriginalSave));content.append(original);
    }
    const history=inOutbox?historyRows:rows.filter(row=>!scheduleWaiting(row)),current=rows.filter(scheduleWaiting);
    if(!loading&&!listFailed&&!current.length&&context().supported)content.append(para('No scheduled messages here.'));
    const renderRow=row=>{
      const article=node('article','',{className:'an-schedule-row'});article.setAttribute('aria-label','Scheduled message: '+statusOf(row));
      article.append(node('time',new Date(row.due).toLocaleString([], {dateStyle:'medium',timeStyle:'short'}),{className:'an-schedule-when',dateTime:row.due}),node('p',shown(row.body)||'Attachment message',{className:'an-schedule-preview'}),para(statusOf(row)),para(row.topic?topicText(row.topic):'Main flow'));
      if(row.ask_pid)article.append(para(asks([row.ask_pid],row.conv)));
      for(const f of row.files||[])article.append(para(f.name));
      const recipients=node('details','',{className:'an-schedule-recipients'});recipients.append(node('summary','Recipients'),para(audienceText(row.audience||{},conv)));
      if(row.timezone&&row.timezone!==zone())recipients.append(para('Saved timezone: '+row.timezone));
      article.append(recipients);
      if(noteOf(row))article.append(para(noteOf(row)));
      if(changing?.id===row.id)article.append(para(changing.label,'status'));
      if(row.state==='dispatching')article.append(para('Preparing to send. Delivery is confirmed separately.'));
      if(mutable(row)){
        if(selected?.id===row.id)paintEdit(selected,article);
        else article.append(button('Edit schedule',()=>{selected=row;editBody=row.body;editTime=localScheduleTime(new Date(row.due));removeFiles=false;review=null;approved=undefined;notice='';paint();},busy),button('Send now',()=>void action(row,'Preparing to send…',()=>host.api('/api/schedule/send_now',{id:row.id,rev:row.rev})),busy),button('Cancel schedule',()=>void action(row,'Cancelling…',()=>host.api('/api/schedule/cancel',{id:row.id,rev:row.rev})),busy));
      }
      return article;
    };
    const render=inOutbox?compactRow:renderRow;
    for(const row of current)content.append(render(row));
    if(history.length||inOutbox){
      const section=node('section','',{className:'an-schedule-history',hidden:!historyOpen});
      section.setAttribute('aria-label','Schedule history');
      if(historyOpen&&historyLoading)section.append(para('Loading schedule history…','status'));
      if(historyOpen||!inOutbox)for(const row of history)section.append(render(row));
      const toggle=button('',()=>{
        historyOpen=!historyOpen;if(inOutbox){if(historyOpen)void loadHistory();else{historyRequest++;historyLoading=false;paint();}return;}section.hidden=!historyOpen;labelHistory();
      });
      const labelHistory=()=>{const label=historyOpen?'Hide history':'Show history';toggle.textContent=label+(!inOutbox||historyLoaded?' ('+history.length+')':'');toggle.setAttribute('aria-label',label);toggle.setAttribute('aria-expanded',String(historyOpen));};
      labelHistory();content.append(toggle,section);
    }
  }
  const cancel=e=>{e.preventDefault();close();};dialog.addEventListener('cancel',cancel);
  // Freeze the open editor and its original revision. Repainting on a host
  // push replaces native inputs/focus and used to discard the entire edit.
  // Save still uses CAS; closing the editor explicitly reloads current state.
  off=subscribe?.(()=>{if(viewing()&&pane==='list')void refresh();else if(viewing()&&pane!=='create'&&pane!=='list')paint();});changed();
  return {openCreate,openList,openOutbox,close,update,get blocking(){return block();},destroy(){if(dead)return;close();dead=true;off?.();ledger.dispose();dialog.removeEventListener('cancel',cancel);menu.remove();}};
}
