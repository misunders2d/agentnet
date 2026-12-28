// Seed the durable metadata a prior window leaves behind, with no live attempt.
const recoveredSchedule=schedules[0];
recoveredSchedule.files=[{name:'recovered-fixture.txt',size:12}];
const recoveryKey='agentnet.messenger.schedule-save.'+host.workspace.id;
localStorage.setItem(recoveryKey,JSON.stringify({v:1,conv:{[view.id]:{
 id:recoveredSchedule.id,conv:view.id,files:recoveredSchedule.files
}}}));
const scheduleAPI=host.api;
host.api=async(path,body)=>{
 const result=await scheduleAPI(path,body);
 // The synthetic provider commits before losing the create response.
 if(path==='/api/schedule/create')throw Error('Synthetic schedule create response lost');
 return result;
};

// --- actions ---
await chat();
const draft='Draft preserved through schedule recovery';
await fill('saverecovery.draft',text(),draft);
await plus('saverecovery.menu');
const create=()=>sheet('Schedule message'),list=()=>active('section[aria-label="Outbox"]');
const slot=()=>active('[aria-label="Unconfirmed schedule save"]');
const reads=()=>reports.apiCalls.filter(c=>c.path.startsWith('/api/schedules')&&c.method!=='write');
const writes=()=>reports.apiCalls.filter(c=>c.method==='write'&&c.path.startsWith('/api/schedule/'));
const preserved=()=>root.querySelector('[data-part="composer-field"] textarea')?.value===draft;
await tap('saverecovery.open',control(/^Schedule…/),()=>!!slot(),'unconfirmed save from prior window visible',
 ()=>slot()?.textContent.includes('before reload')&&!control('Retry same save',slot())&&preserved());
await retire();
const lookup=control('Check saved state',slot());
const before=reads().length;
await tap('saverecovery.lookup',lookup,brief(()=>lookup.disabled||!!control('Keep draft and finish review',slot())),
 'saved-state check disables lookup, then shows the recovered save for comparison',
 ()=>!!control('Keep draft and finish review',slot())&&slot().textContent.includes(recoveredSchedule.body)&&preserved());
assert(reads().length===before+1&&!writes().length,'lookup is one read with no schedule mutation');
const row=()=>[...list()?.querySelectorAll('article')||[]].find(a=>a.textContent.includes(recoveredSchedule.body));
// Outbox replaces the phone chat. Its departing textarea may be gone
// before the next frame. Check the chat's saved draft throughout, then
// the visible composer again on return.
const draftKey='agentnet.messenger.drafts.'+host.workspace.id+'.draft.v1.'+view.id;
const keptInOutbox=()=>JSON.parse(localStorage.getItem(draftKey))?.text===draft&&(!root.querySelector('[data-part="composer-field"] textarea')||preserved());
await tap('saverecovery.release',control('Keep draft and finish review',slot()),()=>!!list()&&!slot(),
 'recovery card disappears and Scheduled messages opens',
 ()=>!!row()&&keptInOutbox()&&!localStorage.getItem(recoveryKey)&&!writes().length);
const checkbox=()=>row()?.querySelector('input[type="checkbox"]');
await tap('saverecovery.edit',control('Edit schedule',row()),()=>onScreen(control('Close details',row()))&&shown(checkbox())&&!checkbox().checked,
 'exact schedule expands and attachment removal defaults to unchecked');
await tap('saverecovery.remove-files',checkbox(),()=>onScreen(checkbox())&&checkbox().checked,
 'Remove all attachments visibly checked',()=>checkbox()?.checked&&!writes().length&&recoveredSchedule.files.length===1);
await tap('saverecovery.keep-saved',control('Keep saved schedule',row()),()=>!checkbox(),
 'editor closes without removing attachments',()=>row()?.textContent.includes('1 file')&&!writes().length);
// The production composer routes its list action to Outbox. Create is
// entered from the composer menu because Outbox has no create tab.
await tap('saverecovery.back-to-chat',button(/^Chats/),()=>!list()&&(!!text()||!!initialChat()),
 'Chats returns to the composer or conversation list');
if(!text())await chat();
assert(text()?.value===draft,'returning from Outbox lost the recovered draft');
await plus('saverecovery.create-menu');
await tap('saverecovery.create',control(/^Schedule…/),()=>!!create(),
 'Schedule message sheet opens',()=>control('Save schedule',create())?.disabled===false&&create().textContent.includes(draft));
await tap('saverecovery.save-unknown',control('Save schedule',create()),brief(()=>slot()?.textContent.includes('Saving schedule…')),
 'exact pending save visible before a lost response',
 ()=>slot()?.textContent.includes('Save not confirmed')&&!!control('Retry same save',slot())&&preserved());
const created=schedules.at(-1);
assert(created.body===draft&&created.conv===view.id&&writes().length===1&&writes()[0].ok===false,
 'one exact create with a lost response leaves the draft and provider row');
const forget=()=>control('Forget unconfirmed save',slot());
const warning=()=>visibleText('It may already be scheduled. Check Scheduled messages before saving again.');
await tap('saverecovery.forget-open',control('Forget…',slot()),()=>warning()&&!!forget(),
 'Forget warning and explicit confirmation visible',()=>warning()&&!!forget()&&!!localStorage.getItem(recoveryKey));
await closeSheet('saverecovery.forget-dismiss','Schedule message');
assert(!!localStorage.getItem(recoveryKey)&&preserved(),'dismissing Forget preserves token and draft');
await plus('saverecovery.menu-reopen');
await tap('saverecovery.reopen',control(/^Schedule…/),()=>!!slot(),
 'unconfirmed save returns after dismissal');
if(!forget())await tap('saverecovery.forget-reopen',control('Forget…',slot()),()=>warning()&&!!forget(),
 'Forget warning returns on request');
await tap('saverecovery.forget-confirm',forget(),()=>!slot()&&!warning(),
 'confirmation removes the recovery card',
 ()=>!localStorage.getItem(recoveryKey)&&preserved()&&writes().length===1&&schedules.includes(created));
