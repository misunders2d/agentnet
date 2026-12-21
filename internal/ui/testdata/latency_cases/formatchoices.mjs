const formattingDraft='before\nselected\nafter';
if(suite==='formatchoices'&&matchMedia('(pointer: coarse)').matches){
 Object.assign(view.messages.at(-1),{can:['edit'],body:formattingDraft});
}
// --- actions ---
if(suite==='formatchoices'){
 await chat();
 const touch=matchMedia('(pointer: coarse)').matches;
 let field=text();
 if(touch){
  const row=()=>root.querySelector('[data-mid="'+view.messages.at(-1).id+'"]');
  const editor=()=>row()?.querySelector('textarea[aria-label="New text"]');
  const actions=row()?.querySelector('button[aria-label="Message actions"]');
  assert(actions,'missing fixture message actions');
  // Focus reveals the keyboard-accessible action on a coarse pointer.
  actions.focus();
  await tap('formatchoices.message-menu',actions,()=>onScreen(control('Edit')),'fixture message menu offers Edit');
  await tap('formatchoices.message-edit',control('Edit'),()=>onScreen(editor()),'fixture message editor is visible');
  field=editor();
 }
 const draft=formattingDraft, from=7, to=15;
 const mirror=field.parentElement.querySelector('[data-composer-measure]');
 const present=value=>onScreen(field)&&field.value===value&&(!mirror||mirror.textContent===value+'\u200b');
 const choice=name=>[...scope().querySelectorAll('[role="menuitem"]')].find(el=>
  shown(el)&&!el.closest('[data-ending-style]')&&el.firstChild?.textContent?.trim()===name);
 const selected=()=>field.value.slice(field.selectionStart,field.selectionEnd);
 const select=(start=from,end=to)=>{
  field.focus();
  field.setSelectionRange(start,end);
 };
 const open=async(id,ready)=>{
  await retire();
  await contextMenu('formatchoices.context-'+id,field,()=>onScreen(ready()),'exact textarea context menu visible');
 };
 const format=async(id,name,expected)=>{
  if(touch){
   await retire();
   const wrapper=field.parentElement;
   assert(wrapper,'missing inline editor formatting wrapper');
   const trigger=()=>control('Formatting',wrapper);
   await until(()=>onScreen(trigger()),'Formatting button follows the exact inline editor selection');
   await tap('formatchoices.touch-menu-'+id,trigger(),()=>onScreen(choice(name))&&selected()==='selected','touch selection menu keeps the exact selection');
  }else{
   await open(id,()=>choice('Formatting'));
   await tap('formatchoices.submenu-'+id,choice('Formatting'),()=>onScreen(choice(name)),'format choices visible');
  }
  await tap('formatchoices.'+id,choice(name),expected,'exact '+name+' effect on selected draft',()=>expected()&&!choice(name));
 };
 if(touch){
  assert(present(draft),'inline editor opens with the exact fixture text');
  select();
  await format('touch-bold','Bold',()=>present('before\n**selected**\nafter')&&selected()==='selected');
 }else{
  for(const [id,name,initial,wanted,start,end] of [
   ['bold','Bold',draft,'before\n**selected**\nafter'],
   ['italic','Italic',draft,'before\n*selected*\nafter'],
   ['underline','Underline',draft,'before\n^^selected^^\nafter'],
   ['strike','Strikethrough',draft,'before\n~~selected~~\nafter'],
   ['code','Monospace',draft,'before\n`selected`\nafter'],
   ['quote','Quote',draft,'before\n> selected\nafter'],
   ['hidden','Hidden text',draft,'before\n||selected||\nafter'],
   ['clear','Clear formatting','before\n**selected**\nafter',draft,7,19],
  ]){
   await fill('formatchoices.draft-'+id,field,initial);
   select(start,end);
   await format(id,name,()=>present(wanted)&&selected()==='selected');
  }
  const link=()=>sheet('Add link'), url=()=>link()?.querySelector('[aria-label="Link URL"]');
  select();
  await format('link','Link',()=>onScreen(url())&&control('Apply link',link())?.disabled&&field.value===draft);
  await tap('formatchoices.cancel',control('Cancel',link()),()=>!link()&&present(draft),'link editor closes and draft stays intact');
  await retire();
  select();
  await format('link-again','Link',()=>onScreen(url())&&control('Apply link',link())?.disabled&&field.value===draft);
  const href='https://fixture.invalid/selected';
  await fill('formatchoices.url',url(),href,()=>onScreen(url())&&url().value===href&&!control('Apply link',link()).disabled,'exact URL enables Apply link');
  await tap('formatchoices.apply',control('Apply link',link()),()=>!link()&&present('before\n[selected](<'+href+'>)\nafter')&&selected()==='selected','only the selection becomes the exact link');
  await fill('formatchoices.edit-draft',field,draft);
  const clipboard=Object.getOwnPropertyDescriptor(navigator,'clipboard');
  const execute=document.execCommand;
  let stored='', puts=0, reads=0, denied=false;
  Object.defineProperty(navigator,'clipboard',{configurable:true,value:{
   writeText:async value=>{
    puts++;
    if(denied)throw Error('Synthetic clipboard refusal');
    stored=value;
   },
   readText:async()=>{reads++;return stored;},
  }});
  const edit=async(id,name,feedback,complete=feedback)=>{
   await open(id,()=>choice(name));
   await tap('formatchoices.'+id,choice(name),feedback,'exact '+name+' effect on the draft or its selection',()=>complete()&&!choice(name));
  };
  document.execCommand=function(command,...args){
   if(denied&&command==='copy')return false;
   return execute.call(this,command,...args);
  };
  try{
   denied=true;
   select();
   const cutKeys=/Mac|iPhone|iPad/.test(navigator.platform||navigator.userAgent)?'⌘X':'Ctrl+X';
   await edit('cut-refused','Cut',()=>present(draft)&&selected()==='selected'&&
    visibleText('Couldn’t access the clipboard here. Use '+cutKeys+' to cut.'),()=>present(draft)&&puts===1&&stored==='');
   denied=false;
   select();
   await edit('copy','Copy',()=>!choice('Copy')&&present(draft)&&selected()==='selected'&&puts===2&&stored==='selected');
   select();
   await edit('cut','Cut',()=>present('before\n\nafter'),()=>present('before\n\nafter')&&puts===3&&stored==='selected');
   await edit('undo','Undo',()=>present(draft));
   await edit('redo','Redo',()=>present('before\n\nafter'));
   select(from,from);
   await edit('paste','Paste',()=>present(draft),()=>present(draft)&&reads===1);
   select(0,0);
   await edit('select-all','Select all',()=>present(draft)&&selected()===draft);
  }finally{
   document.execCommand=execute;
   Object.defineProperty(navigator,'clipboard',clipboard);
  }
 }
}
