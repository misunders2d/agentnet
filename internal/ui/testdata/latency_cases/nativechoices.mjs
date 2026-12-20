// Only the fixture host receives these answers. No process accepts them.
const callback = {
  token:'4'.repeat(32), harness:'codex', host:overview.me.address,
  request:'1'.repeat(32), key:overview.me.fingerprint, attempt:2,
  thread:'fixture-thread', turn:'fixture-turn', item:'fixture-item', expires:0,
};
const question = {
  ...callback, method:'item/tool/requestUserInput', choices:['submit','cancel'],
  questions:[
    {id:'color', question:'Choose a color', options:[{label:'Blue'},{label:'Green'}]},
    {id:'note', question:'Name this choice'},
  ],
};
const item = {id:callback.request,key:callback.key,kind:'question',state:'running',
  blocker:'needs_human',attempt:callback.attempt,actionable:false,native:question};
const reportID = '2'.repeat(32);
overview.review = [{id:reportID,peer:callback.host,kind:'message',notice:true,
  why:'Native input',excerpt:'1 request reported',at:now,
  report:{host:callback.host,at:now,items:[item]}}];

// --- actions ---
const card = () => active('section[aria-label="Codex native request"]');
const field = label => card()?.querySelector('[aria-label="'+label+'"]');
const submit = () => card() && control('Send native answer',card());
const saved = () => card()?.textContent.includes('Response saved.') && !card().textContent.includes('completed successfully');
const pending = text => brief(() => {
  const target=card() && control(text,card());
  return target?.disabled && onScreen(target) && !saved();
});
const attempts = () => reports.apiCalls.filter(c => c.request?.do==='continue'||c.request?.action==='continue');
const check = (n,ok,answer) => {
  const writes=attempts(), c=writes.at(-1), r=c?.request;
  const local=host.platform!=='browser' && host.workspace.address===callback.host;
  assert(writes.length===n && c.ok===ok && r.id===callback.request && r.key===callback.key &&
    r.attempt===callback.attempt && r.send_id &&
    (local ? c.path==='/api/act' && r.do==='continue' :
      c.path==='/api/operator/decide' && r.action==='continue' && r.host===callback.host &&
        r.expect==='running' && r.report===reportID), 'one response for the current callback owner and attempt');
  assert((r.body||r.text)==='agentnet-native-response-v1\n'+JSON.stringify({token:item.native.token,...answer}),
    'exact answers for this token only');
  return r.send_id;
};
await tap('nativechoices.open',button(/^Requests/),()=>onScreen(card()) && submit()?.disabled,
  'incomplete native question cannot be submitted');
await fill('nativechoices.option',field('Choose a color'),'Green',
  ()=>field('Choose a color').value==='Green' && submit().disabled,'required note is still empty');
await fill('nativechoices.note',field('Name this choice'),'Orchard',
  ()=>field('Name this choice').value==='Orchard' && !submit().disabled,'both exact answers enable submission');
const answers={choice:'submit',answers:{color:'Green',note:'Orchard'}};
nativeFailure=true;
await tap('nativechoices.submit-refused',submit(),pending('Sending native answer…'),
  'answer is pending, no native result claimed',
  ()=>!!control('Retry response',card()) && visibleText('Synthetic native callback response unavailable') &&
    field('Choose a color').disabled && field('Name this choice').value==='Orchard' && field('Name this choice').disabled);
const first=check(1,false,answers);
await tap('nativechoices.submit-retry',control('Retry response',card()),pending('Sending native answer…'),
  'retry keeps the original answer until storage confirms',saved);
assert(check(2,true,answers)===first,'retry keeps its original send ID');

item.native={...callback,token:'5'.repeat(32),method:'mcpServer/elicitation/request',
  operation:'Fixture form',choices:['submit','deny','cancel'],fields:[
    {id:'share',title:'Share preview',type:'boolean',required:true},
    {id:'format',title:'File format',type:'string',required:true,enum:['PDF','PNG']},
    {id:'label',title:'File label',type:'string',required:true},
  ]};
emit();
await until(()=>field('Share preview') && submit()?.disabled && !saved(),'fresh callback without prior answers');
await fill('nativechoices.boolean',field('Share preview'),'false',
  ()=>field('Share preview').value==='false' && submit().disabled,'false is an explicit boolean answer');
await fill('nativechoices.enum',field('File format'),'PDF',
  ()=>field('File format').value==='PDF' && submit().disabled,'exact option still needs the file label');
await fill('nativechoices.label',field('File label'),'Sketch',
  ()=>field('File label').value==='Sketch' && !submit().disabled,'last required field enables Send');
await tap('nativechoices.submit-form',submit(),pending('Sending native answer…'),
  'native form pending for its new token',saved);
assert(check(3,true,{choice:'submit',values:{share:false,format:'PDF',label:'Sketch'}})!==first,
  'fresh form has its own send ID');

item.native={...callback,token:'6'.repeat(32),method:'item/permissions/requestApproval',
  operation:'Fixture request',choices:['allow','deny','cancel'],cancel_run:true};
emit();
await until(()=>card() && !!control('Allow this action',card()) && !saved(),'new decision on a separate callback');
await tap('nativechoices.cancel',control('Cancel',card()),pending('Sending cancellation…'),
  'cancel is pending until the host saves it',saved);
check(4,true,{choice:'cancel'});
