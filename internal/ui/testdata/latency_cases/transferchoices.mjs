// Selected-history contribution. Whole-topic relocation is covered by transferdetails.
const tcSource=messageBatch.at(-1);
const tcFile={index:0,name:'fixture-selected.txt',size:24,openable:true};
const tcUnavailable={index:1,name:'fixture-unavailable.txt',size:24,openable:false};
tcSource.attachments=[tcFile,tcUnavailable];
const tcTopic={id:'2'.repeat(32),title:'Fixture active topic',state:'active'};
const tcNew={...destination,id:'e'.repeat(64),title:'Fixture new destination'};
const tcCreate='/api/groups/new',tcPreview=contributionPath+'preview';
overview.groups=true;
overview.dms.push(destination);
let tcCreates=0,tcCreated=false;
const tcAPI=host.api;
host.api=async(path,body)=>{
 const url=new URL(path,location.href),id=url.searchParams.get('id');
 if(url.pathname==='/api/dm'&&(id===destination.id||id===tcNew.id&&tcCreated)){
  const group=id===tcNew.id?tcNew:destination;
  await pause(150);
  return {...view,...group,role:'member',topics:[tcTopic],messages:[],members:[me],agents:[],guests:[]};
 }
 if(path===tcCreate){
  assert(JSON.stringify(body)===JSON.stringify({title:tcNew.title}),'exact group name and request');
  await pause(150);
  if(++tcCreates===1)throw Error('Synthetic destination creation refused');
  assert(tcCreates===2&&!tcCreated,'one retry creates one destination');
  tcCreated=true;
  return {id:tcNew.id};
 }
 if(path===tcPreview){
  await pause(150);
  assert(body.source===view.id&&body.destination===tcNew.id&&JSON.stringify(body.ids)===JSON.stringify([tcSource.id])&&body.topic===''&&!body.new_topic&&!body.title&&JSON.stringify(body.files)==='[]','only the selected history in the new group main flow, without attachments');
  return {...body,audience:[],items:[{id:tcSource.id}],body:tcSource.body};
 }
 assert(!path.startsWith(contributionPath)&&path!=='/api/groups/invite','cancel scenario must never share or invite');
 return tcAPI(path,body);
};

// --- actions ---
await chat();
const tc=(id)=>'transferchoices.'+id;
const tcBubble=()=>root.querySelector('[data-mid="'+tcSource.id+'"] [data-message-bubble]');
const tcBar=()=>root.querySelector('[data-message-selection]');
const tcSelected=()=>onScreen(tcBar())&&tcBar().textContent.includes('1 message selected')&&tcBubble()?.classList.contains('ring-agent-ink');
const tcSheet=()=>sheet('Continue in a group'),tcForm=()=>sheet('Create a destination group');
const tcButton=name=>{const d=tcSheet()||tcForm();return d&&control(name,d);};
const tcSelect=i=>tcSheet()?.querySelectorAll('select')[i];
const tcReview=()=>tcButton('Review history and audience');
const tcReady=id=>tcSelect(0)?.value===id&&tcSelect(1)?.value===''&&tcReview()?.disabled===false;
const tcCalls=path=>reports.apiCalls.filter(c=>c.path===path);
const tcCheck=name=>[...(tcSheet()?.querySelectorAll('label')||[])].find(l=>l.textContent.startsWith(name))?.querySelector('input[type=checkbox]');
await until(()=>onScreen(tcBubble()),'exact history source visible');
await contextMenu(tc('source-menu'),tcBubble(),()=>onScreen(control('Select')),'exact source menu offers Select');
await tap(tc('select-source'),control('Select'),tcSelected,'exact source is selected');
await retire();
await tap(tc('open'),control('Continue in a group',tcBar()),()=>!!tcSelect(0)&&tcReview()?.disabled===true,'destination form opens with no eligible review');
await fill(tc('destination'),tcSelect(0),destination.id,()=>tcSelect(0)?.value===destination.id&&tcReview()?.disabled===true,'chosen group appears while review waits',()=>tcReady(destination.id));
await fill(tc('clear-destination'),tcSelect(0),'',()=>tcSelect(0)?.value===''&&!tcSelect(1)&&tcReview()?.disabled===true,'Choose a group clears the destination topic and disables review');
await tap(tc('create-open'),tcButton('Create a group'),()=>onScreen(tcForm()?.querySelector('input[placeholder="For example, Savannah rush order"]')),'embedded group form replaces destination choices');
await tap(tc('create-back'),tcButton('Back to people'),()=>!!tcSelect(0)&&tcSelect(0).value===''&&!tcForm(),'Back restores empty destination choices');
await tap(tc('create-reopen'),tcButton('Create a group'),()=>!!tcForm(),'embedded group form reopens');
await fill(tc('group-name'),tcForm().querySelector('input[placeholder="For example, Savannah rush order"]'),tcNew.title,()=>tcButton('Create group')?.disabled===false,'exact group name enables creation');
const tcPending=brief(()=>[...(tcForm()?.querySelectorAll('[role=status]')||[])].some(e=>onScreen(e)&&e.textContent==='Creating the group…'));
await tap(tc('create-refused'),tcButton('Create group'),tcPending,'group form shows creation pending',()=>tcCalls(tcCreate).length===1&&tcCalls(tcCreate)[0].ok===false&&!tcCreated&&onScreen(tcButton('Try creating this group again'))&&onScreen(tcForm()?.querySelector('[role=alert]'))&&tcForm().textContent.includes('Synthetic destination creation refused'));
// The fallback option renders already selected. Changing away clears its target and removes it.
await tap(tc('create-retry'),tcButton('Try creating this group again'),tcPending,'retry replaces refusal with pending creation',()=>tcCreated&&tcCalls(tcCreate).length===2&&tcCalls(tcCreate)[1].ok===true&&tcReady(tcNew.id)&&tcSelect(0).selectedOptions[0]?.textContent===tcNew.title&&!tcForm());
await fill(tc('existing-topic'),tcSelect(1),tcTopic.id,()=>tcSelect(1)?.value===tcTopic.id&&tcReview()?.disabled===false,'exact active topic selected');
await fill(tc('main-flow'),tcSelect(1),'',()=>tcSelect(1)?.value===''&&tcSelect(1)?.selectedOptions[0]?.textContent==='Main flow'&&tcReview()?.disabled===false,'Main flow replaces the named active topic');
assert(tcCheck(tcFile.name)?.checked&&tcCheck(tcUnavailable.name)?.disabled&&!tcCheck(tcUnavailable.name).checked,'openable file starts checked; unavailable file cannot be selected');
await tap(tc('uncheck-file'),tcCheck(tcFile.name),()=>tcCheck(tcFile.name)?.checked===false&&!tcCheck(tcUnavailable.name)?.checked,'only the openable file is unchecked');
await tap(tc('recheck-file'),tcCheck(tcFile.name),()=>tcCheck(tcFile.name)?.checked===true&&!tcCheck(tcUnavailable.name)?.checked,'openable file restored; unavailable file still excluded');
await tap(tc('omit-file'),tcCheck(tcFile.name),()=>tcCheck(tcFile.name)?.checked===false,'file omitted for review');
await tap(tc('review'),tcReview(),brief(()=>tcButton('Checking…')?.disabled===true&&tcSheet()?.querySelector('fieldset')?.disabled===true),'review pending with exact choices frozen',()=>tcCalls(tcPreview).length===1&&tcCalls(tcPreview)[0].ok===true&&onScreen(tcButton('Share selected history'))&&tcSheet().textContent.includes('Share with “'+tcNew.title+'”'));
await tap(tc('change-selection'),tcButton('Change selection or destination'),()=>tcReady(tcNew.id)&&tcCheck(tcFile.name)?.checked===false&&!tcButton('Share selected history'),'choice form replaces review and retains exact destination and file selection');
const tcDialog=tcSheet();
await tap(tc('cancel'),tcButton('Cancel'),()=>!tcSheet()&&!!tcBar(), 'closing returns to the source selection',()=>!tcDialog.isConnected&&tcSelected()&&tcCalls(tcPreview).length===1&&!tcCalls(contributionPath+'apply').length);
