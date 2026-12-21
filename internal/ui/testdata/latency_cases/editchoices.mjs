const editChoiceMessage=view.messages.at(-1);
Object.assign(editChoiceMessage,{dir:'out',from:me.address,can:['edit'],revision:1});
delete editChoiceMessage.quote;
const editChoiceAPI=host.api;
host.api=async(path,body)=>{
 if(path==='/api/message/edit'){
  await pause(25);
  throw Error('Synthetic conflict edit refused');
 }
 return editChoiceAPI(path,body);
};

// --- actions ---
await chat();
const row=()=>root.querySelector('[data-mid="'+editChoiceMessage.id+'"]');
const editor=()=>row()?.querySelector('textarea[aria-label="New text"]');
const edit=async step=>{
 await retire();
 await contextMenu('editchoices.'+step+'-menu',row().querySelector('[data-message-bubble]'),()=>onScreen(sheetAction('Edit')),'exact message edit action is visible');
 await tap('editchoices.'+step,sheetAction('Edit'),()=>onScreen(editor()),'exact message editor is visible');
 await retire();
};
const writes=()=>reports.apiCalls.filter(call=>call.path==='/api/message/edit');
const local='Unsaved fixture edit',remote='Fixture updated elsewhere';
await edit('open');
await fill('editchoices.draft',editor(),local);
Object.assign(editChoiceMessage,{body:remote,revision:2});
emit();
const stale=()=>row()?.querySelector('[data-edit-stale-base]');
await until(()=>onScreen(stale())&&control('Save',row())?.disabled,'pushed revision invalidates the open edit');
await tap('editchoices.reload',control('Reload latest',row()),()=>!stale()&&onScreen(editor())&&editor().value===local&&!control('Save',row())?.disabled,'reload retains typed edit on the latest base');
assert(writes().length===0,'reloading the base does not write');
const pending=()=>!editor()&&onScreen(row()?.querySelector('[data-message-change="pending"]'))&&row()?.textContent.includes(local);
const refused=()=>writes().length===1&&writes()[0].ok===false&&row()?.textContent.includes(remote)&&onScreen(control('Edit again',row()));
await tap('editchoices.save-refused',control('Save',row()),brief(pending),'exact pending edit appears while the write is outstanding',refused);
await tap('editchoices.reopen-refused',control('Edit again',row()),()=>onScreen(editor())&&editor().value===local,'refused text reopens in the exact editor');
assert(editor().value===local,'refusal retains the exact typed text');
await tap('editchoices.cancel',control('Cancel',row()),()=>!editor()&&row()?.textContent.includes(remote),'cancel restores the exact confirmed message');
await edit('reopen-cancelled');
assert(editor().value===remote&&writes().length===1&&writes()[0].request.id===editChoiceMessage.id&&writes()[0].request.text===local,'cancel discards the refused draft without another write');
await tap('editchoices.close-clean',control('Cancel',row()),()=>!editor(),'clean edit closes locally');
