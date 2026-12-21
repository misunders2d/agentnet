const moreAPI=host.api, moreWrites=[];
harnesses.find(h=>h.name==="claude").found=true;
const exactAgent=catalog.agents[0].record;
me.agents=[{...exactAgent,address:exactAgent.host,agent_id:exactAgent.id,dms:[{conv:view.id,pid:'d'.repeat(32),state:'active'}]}];
const otherAgent={...exactAgent,id:'8'.repeat(32),host:peer.address,host_key:'8'.repeat(64),label:'Visiting fixture agent'};
const otherOwner=overview.people.find(person=>person.address===peer.address);
assert(otherOwner,'fixture has the visiting agent owner');
otherAgent.host_key=otherOwner.devices?.find(d=>d.address===peer.address)?.fingerprint||otherOwner.fingerprint||otherAgent.host_key;
otherOwner.agents=[{address:peer.address,agent_id:otherAgent.id,dms:[{conv:view.id,pid:'e'.repeat(32),state:'active'}]}];
const historyHost='retired-fixture/laptop', historyKey='9'.repeat(64), historyId='9'.repeat(32);
const historyTopic={id:historyId,peer:historyHost,agent_host:historyHost,agent_key:historyKey,agent_legacy:true,
 title:'Saved fixture exchange',last:'Original fixture question',last_at:now,count:1,review:1,unread:0,running:0,state:'needs_human'};
host.api=async(path,body)=>{
 const url=new URL(path,location.origin);
 if(url.pathname==='/api/thread'&&url.searchParams.get('id')===historyId)
  return{id:historyId,peer:historyHost,key:{pinned:historyKey},approved:true,topic:historyTopic,messages:[]};
 if(url.pathname!=='/api/agents')return moreAPI(path,body);
 if(!body&&url.searchParams.get('host')===peer.address)
  return{host:peer.address,local:false,harnesses:[],agents:[{record:otherAgent,enabled:true}]};
 if(!body)return moreAPI(path,body);
 moreWrites.push(clone(body));
 if(body.action==='create')return{...await moreAPI(path,body),published:false};
 assert(body.action==='publish','only explicit publication retries');
 const attempts=moreWrites.filter(w=>w.action==='publish').length;
 await pause(180);
 return{saved:true,published:attempts>1};
};

// --- actions ---
// Returning to the list preserves its scroll position. The named section
// can still be visible in a short window with its heading above the fold.
const catalogVisible=()=>onScreen(active('section[aria-label="Your agents"]'));
const openAgents=async id=>{
 if(!button(/^Agents\b/))await tap('agentmore.back-'+id,control('Back to chats'),()=>!!button(/^Agents\b/),'chat list and Agents navigation return');
 await tap('agentmore.'+id,button(/^Agents\b/),catalogVisible,'Your agents section visible');
};
await openAgents('open');
const ready=()=>[...root.querySelectorAll('[data-part="conversation"]')].some(
 section=>section.getAttribute('aria-label')===peer.label&&onScreen(section.querySelector('[data-part="timeline"]')));
const opening=()=>onScreen(active('section[aria-label="Opening '+peer.label+'"]'))||ready();
if(host.platform==='daemon'){
 await until(()=>control('New agent'),'local catalog loaded');
 await tap('agentmore.helping-open',control("Open your chat with "+peer.label),opening,'Helping in opens its exact conversation',ready);
 await openAgents('return-from-helping');
}
const visiting=()=>control(/Visiting fixture agent/);
await until(visiting,'current visiting agent with one active participation');
await tap('agentmore.link-row',visiting(),opening,'visiting agent row opens its exact conversation',ready);
if(host.platform==='daemon'){
 await openAgents('return-to-local');
 const editor=()=>sheet('New agent');
 const radio=name=>editor()?.querySelector('input[name="agent-harness"][value="'+name+'"]');
 const openEditor=()=>tap('agentmore.editor-open',control('New agent'),()=>onScreen(editor()),'New agent editor visible');
 await openEditor();
 await tap('agentmore.editor-cancel',control('Cancel',editor()),()=>!editor(),'New agent editor closes',()=>!editor()&&moreWrites.length===0);
 await retire();
 await tap('agentmore.connect',control('Connect an agent'),()=>onScreen(active('section[aria-label="Set up your agents"]')),'setup wizard visible');
 const focusedStep=title=>shadow.activeElement?.matches('section[aria-label="Set up your agents"] h3')&&shadow.activeElement.textContent===title&&onScreen(shadow.activeElement);
 await until(()=>focusedStep('Choose your agents')&&control('Review changes')?.disabled===false,'ready exact setup review');
 const setupPi=active('input[aria-label="Set up Pi"]');
 if(setupPi?.checked){
  // WebKitGTK can still be scrolling to the focused heading. Finish that
  // frame before positioning the next input, then check its actual bounds.
  await frame();
  setupPi.scrollIntoView({block:'center',behavior:'instant'});
  await until(()=>onScreen(setupPi),'Pi checkbox is visible before selecting the exact agent');
  await tap('agentmore.review-only-codex',setupPi,()=>onScreen(setupPi)&&!setupPi.checked,'only the configured exact Codex agent is selected');
 }
 await tap('agentmore.review',control('Review changes'),brief(()=>onScreen(control('Reading changes…'))),'review read visibly pending',()=>focusedStep('Check the changes')&&!!control('Apply changes'));
 await tap('agentmore.review-back',control('Back'),()=>focusedStep('Choose your agents')&&!!active('input[aria-label="Set up Codex"]')&&!control('Apply changes'),'review returns to focused visible choices without applying');
 assert(!reports.apiCalls.some(c=>c.request?.action==='apply'),'Back did not apply setup');
 await tap('agentmore.setup-exit',control('Back'),()=>!!control('New agent'),'setup returns to named agents');
 assert(!moreWrites.length,'cancelling and reviewing make no catalog writes');

 // Exercise a different installed harness, so the controlled radio must change.
 await openEditor();
 const initial=editor().querySelector('input[name="agent-harness"]:checked')?.value;
 const chosen=['pi','claude'].find(name=>name!==initial&&radio(name)&&!radio(name).disabled);
 await tap('agentmore.harness-radio',radio(chosen),()=>onScreen(radio(chosen))&&radio(chosen).checked,'different installed program visibly selected');
 await fill('agentmore.name',active('#agent-name'),'Fixture republish');
 await tap('agentmore.folder-open',control('Choose folder: Works in',editor()),()=>onScreen(sheet('Choose a folder')),'folder picker visible');
 await until(()=>control(/^Use “/,sheet('Choose a folder')),'fixture folder loaded');
 await tap('agentmore.folder-select',control(/^Use “/,sheet('Choose a folder')),()=>!sheet('Choose a folder')&&!!control('Change folder: Works in',editor()),'selected folder shown on the editor');
 await retire();
 const retry=()=>control('Share again');
 await tap('agentmore.create',control('Create agent',editor()),brief(()=>onScreen(control('Creating Fixture republish…',editor()||root))),'exact create pending',()=>!editor()&&!!retry());
 await retire();

 for(const [attempt,id] of [[1,'publish-refused'],[2,'publish-retry']]){
  const row=retry().parentElement;
  const pending=brief(()=>onScreen(row)&&control('Sharing…',row)?.disabled===true&&!visibleText('Shared.'));
  const completed=()=>reports.apiCalls.filter(c=>c.request?.action==='publish'&&c.result!=null).length===attempt&&
   (attempt===1?retry()?.disabled===false&&visibleText('Sharing wasn’t confirmed. Try sharing again.'):!row.isConnected&&visibleText('Shared.'));
  await tap('agentmore.'+id,retry(),pending,'publication row visibly pending before the host answers',completed);
  assert(moreWrites.filter(w=>w.action==='publish').length===attempt,'one publish request per explicit action');
  const results=[...scope().querySelectorAll('[data-status-popup]')].filter(el=>/Shared\.|Sharing wasn’t confirmed/.test(el.textContent));
  assert(results.length===1&&results[0].textContent.includes(attempt===1?'Try sharing again.':'Shared.'),'the latest catalog result replaces the previous result');
  if(attempt===2)await tap('agentmore.dismiss-shared',control('Dismiss status',results[0]),()=>!results[0].isConnected,'dismiss the confirmed share before opening a request');
 }
}

// The configured-target recovery click has a separate rendered test. This
// retired host has no current target and exposes the fallback navigation.
if(!button(/^Requests/))await tap('agentmore.back-from-visit',control('Back to chats'),()=>!!button(/^Requests/),'phone navigation returns after visiting a chat');
overview.threads.push(historyTopic);
overview.review=[{id:historyId,peer:historyHost,kind:'question',reason:'needs_human',why:'Original fixture question',at:now}];
emit();
await tap('agentmore.requests',button(/^Requests/),()=>!!control(/Review it\.$/),'exact saved request shown in Requests');
const recovery=()=>active('section[aria-label="Agent history"]');
await tap('agentmore.saved-request',control(/Review it\.$/),()=>onScreen(recovery()),'saved request opens its history banner');
await tap('agentmore.recovery-open-agents',control('Open Agents',recovery()),()=>catalogVisible()&&!onScreen(recovery()),'fallback opens Agents from saved history');
