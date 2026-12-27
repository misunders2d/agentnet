const engines=require(process.env.AGENTNET_PLAYWRIGHT);
const fs=require('node:fs');
const {isWindowsMediaCandidate,classifyWindowsMedia,runMediaProbe}=require('./latency_media_probe.cjs');
const trustedFiles=(process.env.AGENTNET_TRUSTED_INTERACTION_FILES||'').split(',').filter(Boolean);
const trustedInventory=process.env.AGENTNET_INTERACTION_INVENTORY?JSON.parse(fs.readFileSync(process.env.AGENTNET_INTERACTION_INVENTORY,'utf8')):null;
const trustedOnly=process.env.AGENTNET_TRUSTED_ONLY_ID||'';
const trustedBackend=process.env.AGENTNET_TRUSTED_BACKEND||'';
const runtimeCrawl=process.env.AGENTNET_RUNTIME_CRAWL==='1';
const namedTrusted=process.env.AGENTNET_NAMED_TRUSTED==='1';
// Named-expectation mode: give each requested exact element real Playwright input until the report is ready.
async function dispatchNamedText(page,target,touch,{value,focusOnly}){
 if(touch)await target.tap({timeout:2000});else await target.click({timeout:2000});
 if(focusOnly)return;
 await target.press('ControlOrMeta+A',{timeout:2000});
 // Browser editing events preserve one replacement for search and controlled inputs.
 if(value==='')await target.press('Backspace',{timeout:2000});
 else await page.keyboard.insertText(value);
}
async function dispatchNamedSelect(page,target,keys){
 await target.scrollIntoViewIfNeeded({timeout:2000});
 if(!await target.isVisible()||!await target.isEnabled())throw Error('select is hidden or disabled');
 await target.focus({timeout:2000});
 if(!keys.length)throw Error('no fresh enabled option transition');
 for(const key of keys)await page.keyboard.press(key);
}
async function dispatchNamedCalendar(page,target,{type,keys,value}){
 await target.scrollIntoViewIfNeeded({timeout:2000});
 if(!await target.isVisible()||!await target.isEnabled())throw Error('calendar field is hidden or disabled');
 if(await target.getAttribute('type')!==type)throw Error('calendar field type changed');
 // Reset Chromium's segmented focus, including on a field focused by showPicker().
 await target.blur({timeout:2000});
 await target.focus({timeout:2000});
 for(const key of keys){
  await page.keyboard.press(key);
  if(await target.inputValue({timeout:2000})===value)return;
 }
 throw Error('native calendar keyboard sequence did not reach the requested value');
}
const namedFileNames={
 'compose.portable-file':['portable-proof.txt'],
 'soundchoices.wav':['Audio.wav'],
 'media.photo-select':['fixture-photo.png'],
 'media.video-select':['fixture-video.mp4','fixture-video.webm'],
 'media.unsupported-select':['fixture-unsupported.mp4'],
};
async function dispatchNamedFile(page,target,request,dir,touch){
 const {name,bytes}=request.file;
 const names=Object.hasOwn(namedFileNames,request.action_id)&&namedFileNames[request.action_id];
 const fixedName=names&&names.find(candidate=>candidate===name);
 if(!fixedName||!Array.isArray(bytes)||!bytes.length||bytes.length>4*1024*1024||
    !bytes.every(value=>Number.isInteger(value)&&value>=0&&value<=255))throw Error('invalid synthetic file fixture');
 const path=require('node:path');
 const file=path.join(fs.mkdtempSync(path.join(dir,'selection-')),fixedName);
 fs.writeFileSync(file,Buffer.from(bytes),{mode:0o600});
 const [chooser]=await Promise.all([
  page.waitForEvent('filechooser',{timeout:2000}),
  touch?target.tap({timeout:2000}):target.click({timeout:2000}),
 ]);
 if(await chooser.element().getAttribute('data-an-file-picker')!==String(request.seq))
  throw Error('chooser opened for a different file input');
 await chooser.setFiles(file,{timeout:2000});
}
async function waitReportNamed(page,touch,wait,files){
 const dir=files?fs.mkdtempSync(require('node:path').join(require('node:os').tmpdir(),'agentnet-file-')):null;
 try{await driveNamedReport(page,touch,wait,dir);}
 finally{if(dir)fs.rmSync(dir,{recursive:true,force:true});}
}
// Repeated locator traversal walks every shadow host in all 4,000 rows.
// Hit-test the exact Earlier button instead. The page still requires trusted
// input, the owning handler and a fresh prepend after the click.
async function pressEarlier(page,seq,touch){
 const {x,y}=await page.evaluate(seq=>{
  const root=document.querySelector('#fixture').shadowRoot;
  const targets=root.querySelectorAll('[data-an-named-target="'+seq+'"]');
  const button=targets[0];
  if(targets.length!==1||button.disabled||button.textContent!=='Earlier messages')throw Error('Earlier button unavailable');
  // Reveal the explicit page control through its focus path. A direct
  // scroll near the edge preloads history and moves the button before
  // touch dispatch. The wheel scenario measures that path separately.
  button.focus({preventScroll:true});
  if(root.activeElement!==button)throw Error('Earlier button not focused');
  button.scrollIntoView({block:'nearest',behavior:'instant'});
  const r=button.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;
  if(!button.contains(root.elementFromPoint(x,y)))throw Error('Earlier button obscured');
  return{x,y};
 },seq);
 if(touch)await page.touchscreen.tap(x,y);else await page.mouse.click(x,y);
}
// Real upward wheel over the exact named scroller. Hit-test a point inside it
// (no locator walk of 4,000 rows), move there, then one wheel event. The page
// requires that trusted wheel, the scroller's own scroll and fresh rows.
async function dispatchNamedWheel(page,seq,deltaY){
 const {x,y}=await page.evaluate(seq=>{
  const root=document.querySelector('#fixture').shadowRoot;
  const targets=root.querySelectorAll('[data-an-named-target="'+seq+'"]');
  const box=targets[0];
  if(targets.length!==1)throw Error('wheel target unavailable');
  const r=box.getBoundingClientRect(),top=Math.max(0,r.top),bottom=Math.min(innerHeight,r.bottom);
  const x=r.x+r.width/2,y=(top+bottom)/2,hit=root.elementFromPoint(x,y);
  if(!(bottom>top)||!hit||!box.contains(hit))throw Error('wheel target obscured');
  return{x,y};
 },seq);
 await page.mouse.move(x,y);
 await page.mouse.wheel(0,deltaY);
}
async function driveNamedReport(page,touch,wait,dir){let last=0;const end=Date.now()+wait;for(;;){const next=await (await page.waitForFunction(last=>window.latencyReport?{done:true}:window.__anNamedRequest?.seq>last?window.__anNamedRequest:null,last,{timeout:Math.max(1,end-Date.now())})).jsonValue();if(next.done)return;last=next.seq;const target=page.locator(`[data-an-named-target="${next.seq}"]`);let error=null;try{if(next.file){if(!dir)throw Error('file driver unavailable');await dispatchNamedFile(page,target,next,dir,touch);}else if(next.double)await target.dblclick({timeout:2000});else if(next.context)await target.click({button:'right',timeout:2000});else if(next.text)await dispatchNamedText(page,target,touch,next.text);else if(next.selectKeys)await dispatchNamedSelect(page,target,next.selectKeys);else if(next.calendar)await dispatchNamedCalendar(page,target,next.calendar);else if(next.wheel)await dispatchNamedWheel(page,next.seq,next.wheel.deltaY);else if(next.action_id.startsWith('history.earlier-'))await pressEarlier(page,next.seq,touch);else if(touch)await target.tap({timeout:2000});else await target.click({timeout:2000});if(next.intervene){/* self-test only: a second real input on another element before ack */const other=page.locator(`[data-an-named-intervene="${next.seq}"]`);if(touch)await other.tap({timeout:2000});else await other.click({timeout:2000});}}catch(e){if(next.file){error='trusted file chooser dispatch failed';}else if(next.text){error='trusted text dispatch failed';}else if(next.calendar){error='trusted calendar dispatch failed: '+String(e.message).slice(0,240);}else if(next.selectKeys){error='trusted select dispatch failed: '+String(e.message).slice(0,240);}else{const diagMs=Math.max(0,Math.min(500,end-Date.now()));let diagTimer;const snap=await Promise.race([page.evaluate(seq=>{try{const sh=document.querySelector('#fixture')?.shadowRoot,el=sh?.querySelector(`[data-an-named-target="${seq}"]`),pick=n=>n?{tag:n.tagName.toLowerCase(),role:n.getAttribute('role'),control:n.getAttribute('data-an-control')}:null,css=n=>{if(!n)return null;const c=getComputedStyle(n);return{pointerEvents:c.pointerEvents,visibility:c.visibility,display:c.display,opacity:c.opacity,zIndex:c.zIndex,inert:n.inert===true,dataOpen:n.hasAttribute('data-open'),dataClosed:n.hasAttribute('data-closed'),startingStyle:n.hasAttribute('data-starting-style'),endingStyle:n.hasAttribute('data-ending-style')};};if(!el)return{seq,found:false,at:performance.now()};const r=el.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2,hit=sh.elementFromPoint(x,y),menu=el.closest('[role=menu]'),positioner=menu?.parentElement||null,trigger=menu?.id?sh.querySelector(`[aria-controls="${CSS.escape(menu.id)}"]`):null;return{seq,found:true,at:performance.now(),rect:{x:r.x,y:r.y,width:r.width,height:r.height},point:{x,y},viewport:{width:innerWidth,height:innerHeight},hit:pick(hit),hitIsTarget:hit===el||!!(hit&&el.contains(hit)),targetInHit:!!(hit&&hit.contains(el)),target:pick(el),targetStyle:css(el),menu:css(menu),positioner:pick(positioner)&&{...pick(positioner),...css(positioner)},trigger:trigger?{expanded:trigger.getAttribute('aria-expanded'),popupOpen:trigger.hasAttribute('data-popup-open'),control:trigger.getAttribute('data-an-control')}:null};}catch(err){return{seq,found:null,error:String(err?.message||err).slice(0,200)};}},next.seq).catch(err=>({seq:next.seq,found:null,error:'evaluate failed: '+String(err?.message||err).slice(0,200)})),new Promise(r=>{diagTimer=setTimeout(()=>r({seq:next.seq,found:null,error:'snapshot not returned within '+diagMs+' ms (the page evaluation itself is not cancelled; the outer cgroup bound still applies)'}),diagMs);})]);clearTimeout(diagTimer);console.log(JSON.stringify({namedDispatchDiag:{...snap,requestSeq:next.seq,snapshot:'after the final failed click attempt (Playwright timeout); earlier attempts not sampled'}}));error=String(e?.message||e).replace(/([?&](?:token|key|secret|auth)[^=]*=)[^&\s"']+/gi,'$1[redacted]').replace(/https?:\/\/[^\s"']+/g,u=>u.split('?')[0]).slice(0,2000);}}await page.evaluate(r=>{window.__anNamedReply=r;},{seq:next.seq,ok:!error,error});}}
const runtimeOnly=process.env.AGENTNET_RUNTIME_CRAWL_ONLY||'';
const trustedControls=(trustedInventory?.controls||[]).filter(r=>r.population==='comic-react'&&trustedFiles.some(f=>r.source_ref.path.endsWith('/'+f))&&(!trustedOnly||r.definition_id===trustedOnly));
const trustedByID=new Map(trustedControls.map(r=>[r.definition_id,r]));
const esc=value=>value.replace(/\\/g,'\\\\').replace(/"/g,'\\"');
async function trustedControlIDs(page){
 return page.evaluate(files=>{const root=document.querySelector('#fixture')?.shadowRoot;const shown=el=>{if(!el||!el.getClientRects().length)return false;for(let p=el;p&&p.nodeType===1;p=p.parentElement){const s=getComputedStyle(p);if(s.display==='none'||s.visibility==='hidden'||s.opacity==='0')return false;}return true;};return [...root.querySelectorAll('[data-an-control]')].filter(el=>shown(el)&&files.some(file=>el.getAttribute('data-an-control').includes('/'+file+'#'))).map(el=>el.getAttribute('data-an-control'));},trustedFiles);
}
function intentFor(row,tag){
 const h=(row?.handlers||[]).join(',');
 if(/onSubmit/.test(h))return {class:'mutates',target:'named form submit result',input:'submit'};
 if(/onKeyDown/.test(h))return {class:'types',target:'focused control key response',input:'keyboard'};
 if(['input','textarea'].includes(tag)||/onChange|onSelect/.test(h))return {class:'types',target:'control value',input:'keyboard'};
 if(tag==='summary'||/onToggle|Switch|Radio/.test(h+row?.element))return {class:'toggles',target:'expanded/checked state',input:''};
 if(/Menu\.Trigger|Popover\.Trigger|onOpenChange/.test(row?.element+' '+h))return {class:'opens',target:'named menu or dialog',input:''};
 if(/onClick|onPointer/.test(h)||tag==='button')return {class:'opens',target:'named local panel/menu/dialog',input:''};
 return {class:'read-only',target:'focused rendered control',input:''};
}
async function oracleStart(page,control_id,intent){
 return page.evaluate(({id,intent})=>{const root=document.querySelector('#fixture').shadowRoot,el=root.querySelector(`[data-an-control="${CSS.escape(id)}"]`);const visible=e=>!!e&&!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden'&&getComputedStyle(e).display!=='none';const state=()=>({value:el?.value??'',open:!!el?.open,expanded:el?.getAttribute('aria-expanded')||'',pressed:el?.getAttribute('aria-pressed')||'',checked:el?.getAttribute('aria-checked')||'',dialogs:[...root.querySelectorAll('[role=dialog],[role=alertdialog],[role=menu],[data-open]')].filter(visible).map(e=>e.getAttribute('aria-label')||e.getAttribute('role')||e.textContent?.slice(0,80)||'').sort(),focused:el?.contains(root.activeElement)||root.activeElement===el,requests:(window.__anTrustedApiCalls||[]).length});const before=state();window.__anIntentOracle=new Promise(resolve=>{const end=performance.now()+1000,check=()=>{const after=state();let pass=false;if(intent==='types')pass=after.value!==before.value;if(intent==='toggles')pass=after.open!==before.open||after.expanded!==before.expanded||after.pressed!==before.pressed||after.checked!==before.checked;if(intent==='opens')pass=JSON.stringify(after.dialogs)!==JSON.stringify(before.dialogs)||after.expanded!==before.expanded;if(intent==='mutates')pass=after.requests>before.requests&&(JSON.stringify(after.dialogs)!==JSON.stringify(before.dialogs)||after.value!==before.value);if(intent==='read-only')pass=after.focused&&!before.focused;if(pass)return resolve({pass:true,at:performance.now(),before,after});if(performance.now()>=end)return resolve({pass:false,at:null,before,after});requestAnimationFrame(check);};requestAnimationFrame(check);});return performance.now();},{id:control_id,intent:intent.class});
}
async function trustedInteraction(page,control_id,{suite,width,height,touch,row,state_path}){
 const results=[];
  const base={control_id,suite,viewport:`${width}x${height}`,state_path,backend:trustedBackend||'warm',intent_class:'unassigned',intent_target:'unassigned',input_kind:touch?'tap':'click'};
  try{
   const locator=page.locator(`[data-an-control="${esc(control_id)}"]`).first();
   if(!await locator.isVisible({timeout:250})) { results.push({...base,status:'unreachable',reason:'state path completed but no DOM binding rendered for this source row'});return results; }
   const tag=await locator.evaluate(el=>el.tagName.toLowerCase());
   const intent=intentFor(row,tag);base.intent_class=intent.class;base.intent_target=intent.target;const before=await oracleStart(page,control_id,intent);
   if(intent.input==='submit'){base.input_kind='keyboard';const field=locator.locator('input,textarea').first();if(await field.count())await field.press('Enter',{timeout:1000});else await locator.locator('button[type=submit]').first().click({timeout:1000});}
   else if(intent.input==='keyboard'||['input','textarea'].includes(tag)){base.input_kind='keyboard';await locator.click({timeout:1000});if(intent.input==='keyboard')await locator.press('ArrowDown');else {await locator.press('Control+A');await locator.type(' trusted');}}
   else if(touch)await locator.tap({timeout:1000});else await locator.click({timeout:1000});
   const asserted=await page.evaluate(()=>window.__anIntentOracle),after=await page.evaluate(id=>({fired:(window.__anFiredControlIds||window.latencyReport?.firedControlIds||[]).some(x=>x===id||x.startsWith(id+'#')),at:performance.now()}),control_id),elapsed=asserted.at===null?null:asserted.at-before,within_bound=elapsed!==null&&elapsed<1000;
   const reason=!after.fired?'trusted input did not fire tagged handler':!asserted.pass?'intent oracle did not observe '+intent.target:!within_bound?'intent assertion exceeded 1000 ms':'intent assertion passed';
   results.push({...base,fired_trusted:after.fired,change_asserted:asserted.pass,assertion_kind:intent.class,within_bound,input_to_visible_local_change_ms:elapsed,observed_visible_change:asserted,status:after.fired&&asserted.pass&&within_bound?'executed-pass':'executed-fail',reason,fixture_only:true,native_db_sync_contention:'not_run'});
  }catch(error){results.push({...base,status:'executed-fail',reason:String(error.message||error),fired_trusted:false,change_asserted:false,within_bound:false,input_to_visible_local_change_ms:null,observed_visible_change:null,fixture_only:true,native_db_sync_contention:'not_run'});}
 return results;
}
const runtimeSelector='button,a[href],input,select,textarea,summary,[contenteditable],[tabindex]:not([tabindex="-1"]),[role="button"],[role="link"],[role="menuitem"],[role="tab"],[role="switch"],[role="checkbox"],[role="radio"],[role="option"]';
async function runtimeControls(page){return page.evaluate(selector=>{const root=document.querySelector('#fixture')?.shadowRoot,shown=e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return r.width>0&&r.height>0&&s.display!=='none'&&s.visibility!=='hidden'&&s.pointerEvents!=='none';},name=e=>(e.getAttribute('aria-label')||e.getAttribute('alt')||e.labels?.[0]?.textContent||e.innerText||e.value||'').replace(/\s+/g,' ').trim().slice(0,160),region=e=>{const r=e.closest('[aria-label],[aria-labelledby],section,main,nav,[role=dialog],[role=menu]');return r?(r.getAttribute('aria-label')||r.getAttribute('aria-labelledby')||r.tagName.toLowerCase()):'document';},role=e=>e.getAttribute('role')||e.tagName.toLowerCase();if(!root)return[];const rows=[];for(const e of root.querySelectorAll(selector)){const r=e.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;if(!shown(e)||!e.contains(root.elementFromPoint(x,y)))continue;const identity=[role(e),name(e),region(e)].join('|');const occurrence=rows.filter(x=>x.base_identity===identity).length;let row;rows.push(row={identity:identity+'|instance:'+occurrence,base_identity:identity,role:role(e),name:name(e),region:region(e),tag:e.tagName.toLowerCase(),control_id:e.closest('[data-an-control]')?.getAttribute('data-an-control')||null,control_id_self:e.hasAttribute('data-an-control'),input_type:e.getAttribute('type')||'',options_count:e.options?.length,current:e.getAttribute('aria-current'),disabled:!!e.disabled||e.getAttribute('aria-disabled')==='true',selected:e.getAttribute('aria-selected'),pressed:e.getAttribute('aria-pressed'),instances:0,x,y});row.instances++;}return rows;},runtimeSelector);}
async function runtimeSnapshot(page){return page.evaluate(()=>{window.__anRuntimeSnapshot=()=>{const root=document.querySelector('#fixture')?.shadowRoot,visible=e=>!!e?.getClientRects().length&&getComputedStyle(e).display!=='none'&&getComputedStyle(e).visibility!=='hidden',text=[...(root?.querySelectorAll('h1,h2,h3,h4,p,button,a[href],input,select,textarea,summary,[role],[aria-live],[role=status]')||[])].filter(visible).map(e=>`${e.getAttribute('role')||e.tagName}:${e.getAttribute('aria-label')||(e.matches('input,textarea,select')?e.value:e.textContent)||''}:${e.getAttribute('aria-expanded')||''}:${e.getAttribute('aria-checked')||''}:${e.getAttribute('aria-pressed')||''}:${e.getAttribute('aria-selected')||''}:${e.getAttribute('aria-current')||''}:${e.disabled||false}:${e.checked||false}`).join('\n').slice(0,12000),dialogs=[...(root?.querySelectorAll('[role=dialog],[role=alertdialog],[role=menu]')||[])].filter(visible).map(e=>e.getAttribute('aria-label')||e.getAttribute('role')),status=[...(root?.querySelectorAll('[role=status],[role=alert],[aria-live]')||[])].filter(visible).map(e=>e.textContent?.trim().slice(0,240)),active=root?.activeElement;return{text,dialogs,status,focus:active?(active.getAttribute('aria-label')||active.tagName):'',url:location.href};};return window.__anRuntimeSnapshot();});}
async function runtimeObserve(page,before){
 return page.evaluate(before=>{
  const timing=window.__anRuntimeTiming={input_at:null,visible_at:null,feedback_ms:null};
  const start=event=>{if(timing.input_at===null){timing.input_at=performance.now();timing.is_trusted=event.isTrusted;timing.input_event=event.type;timing.pointer_type=event.pointerType||'';}};
  for(const type of ['pointerdown','touchstart','keydown','input','click'])document.addEventListener(type,start,{capture:true,once:true});
  const baseline=JSON.stringify({...before,focus:''}),deadline=performance.now()+4000;
  function frame(){
   const now=window.__anRuntimeSnapshot();
   if(timing.input_at!==null&&JSON.stringify({...now,focus:''})!==baseline){timing.first_visible_snapshot=now;timing.visible_at=performance.now();timing.feedback_ms=timing.visible_at-timing.input_at;return;}
   if(performance.now()<deadline)requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
 },before);
}

async function runtimeBinding(page,cdp,control){try{const token='an-'+Math.random().toString(36).slice(2);const hit=await page.evaluate(({selector,identity,token})=>{const root=document.querySelector('#fixture')?.shadowRoot;if(!root)return false;const name=e=>(e.getAttribute('aria-label')||e.getAttribute('alt')||e.labels?.[0]?.textContent||e.innerText||e.value||'').replace(/\s+/g,' ').trim().slice(0,160),region=e=>{const r=e.closest('[aria-label],[aria-labelledby],section,main,nav,[role=dialog],[role=menu]');return r?(r.getAttribute('aria-label')||r.getAttribute('aria-labelledby')||r.tagName.toLowerCase()):'document';},role=e=>e.getAttribute('role')||e.tagName.toLowerCase();for(const e of root.querySelectorAll(selector)){if([role(e),name(e),region(e)].join('|')===identity.replace(/\|instance:\d+$/,'')){e.__anRuntimeToken=token;return true;}}return false;},{selector:runtimeSelector,identity:control.identity,token});if(!hit)return{bound:false,reason:'control disappeared before binding'};const expression=`(()=>{const r=document.querySelector('#fixture').shadowRoot,e=[...r.querySelectorAll('*')].find(x=>x.__anRuntimeToken===${JSON.stringify(token)}),k=e&&Object.keys(e).find(x=>x.startsWith('__reactProps$'));if(!k)return null;return Object.values(e[k]).find(v=>typeof v==='function')||null})()`;const v=await cdp.send('Runtime.evaluate',{expression,returnByValue:false});if(!v.result.objectId)return{bound:false,reason:'no React handler function on DOM node'};const detail=await cdp.send('Debugger.getFunctionDetails',{functionId:v.result.objectId});const loc=detail.location;if(!loc)return{bound:false,reason:'handler has no CDP function location'};const src=await cdp.send('Debugger.getScriptSource',{scriptId:loc.scriptId});return{bound:false,reason:src.scriptSource.includes('sourceMappingURL=')?'source map mapping not implemented':'bundle has no source map for file:line binding',bundle_location:{script_id:loc.scriptId,line:loc.lineNumber+1,column:loc.columnNumber+1}};}catch(e){return{bound:false,reason:'CDP binding error: '+String(e.message||e)};}}
const runtimeTargetLabels={
 "agents.default-manual-save": "Save",
 "agents.default-program-save": "Save",
 "agents.disable": "Turn off",
 "agents.make-current": "Use as current",
 "agents.new-create": "Create agent",
 "agents.repair-enable": "Turn on",
 "agents.setup-apply-error": "Apply changes",
 "agents.setup-review": "Review changes",
 "agents.simulated-review": "Review changes",
 "compose.schedule-save": "Save schedule",
 "outbox.reminder-cancel": "Cancel",
 "outbox.reminder-done": "Reminder done:",
 "outbox.reminder-move-save": "Move it",
 "outbox.schedule-cancel": "Cancel schedule",
 "outbox.schedule-save": "Save schedule changes",
 "outbox.schedule-sendnow": "Send now",
 "permissions.confirm-own-tasks-off": "Remove permission",
 "permissions.confirm-own-tasks-on": "Allow future tasks",
 "permissions.confirm-questions-off": "Stop automatic answers",
 "permissions.confirm-questions-on": "Answer automatically",
 "devices.request-refuse": "No, refuse it",
 "review.device-approve": "Yes, it’s mine",
 "review.device-refuse": "Refuse",
 "review.native-allow-error": "Allow this action",
 "review.native-deny": "Deny this action",
 "review.native-retry": "Retry response",
 "storage.drive-disconnect-error": "Disconnect Drive",
 "storage.drive-move-error": "Move attachments",
 "storage.quota-save": "Save relay quota",
 "topics.reopen": "Reopen",
 "profile.name-save": "Save"
};
function runtimePriority(state,control){
 const action=state.split('/').at(-1),label=runtimeTargetLabels[action];
 if(label&&(control.name===label||(label.endsWith(':')&&control.name.startsWith(label))))return 100;
 if(action.startsWith('notifications.preview-')&&control.tag==='select')return 100;
 if(control.role.startsWith('menuitem'))return 20;
 if(control.tag==='select'||/^(Save|Create agent|Turn off|Turn on|Use as current|Apply changes|Review changes|Move it|Send now|No, refuse it|Refuse|Retry response|Disconnect Drive|Move attachments|Reopen)/.test(control.name))return 10;
 return control.name==='Cancel'?1:0;
}
async function runtimeTrial(page,cdp,{url,suite,width,height,touch}){const discovered=await runtimeControls(page),activate=async control=>{if(control.tag==='select'){const direction=await page.evaluate(({x,y})=>{const el=document.querySelector('#fixture').shadowRoot.elementFromPoint(x,y);return el?.selectedIndex<el?.options?.length-1?'ArrowDown':'ArrowUp';},control);await page.mouse.click(control.x,control.y);await page.keyboard.press(direction);await page.keyboard.press('Enter');}else if(['input','textarea'].includes(control.tag)){await page.mouse.click(control.x,control.y);await page.keyboard.press('Control+A');await page.keyboard.type('runtime');}else if(touch)await page.touchscreen.tap(control.x,control.y);else await page.mouse.click(control.x,control.y);},queue=discovered.filter(c=>!runtimeOnly||c.identity===runtimeOnly||(runtimeOnly.startsWith('label:')&&c.name===runtimeOnly.slice(6))).sort((a,b)=>runtimePriority(url.searchParams.get('runtimeState')||'',b)-runtimePriority(url.searchParams.get('runtimeState')||'',a)).map(c=>({...c,depth:0,parent_identity:''})),rows=[],seen=new Set();console.log(JSON.stringify({runtimeDiscovered:discovered,state:url.searchParams.get('runtimeState'),suite,viewport:{width,height},backend:trustedBackend}));while(queue.length&&(!Number(process.env.AGENTNET_RUNTIME_CRAWL_CONTROL_LIMIT)||rows.length<Number(process.env.AGENTNET_RUNTIME_CRAWL_CONTROL_LIMIT))){const control=queue.shift(),key=control.depth+'|'+control.parent_identity+'|'+control.identity;if(seen.has(key))continue;seen.add(key);await page.goto(url.href);await page.waitForFunction(()=>window.__agentnetTrustedCheckpoint,null,{timeout:20000});await page.evaluate(mode=>window.__runtimeBackend=mode,trustedBackend);if(control.parent_identity){const parent=(await runtimeControls(page)).find(x=>x.identity===control.parent_identity);if(!parent){rows.push({identity:control.identity,instances:control.instances,depth:control.depth,parent_identity:control.parent_identity,outcome:'blocked',reason:'parent control absent after reset'});console.log(JSON.stringify({runtimeControl:{...control,...rows[rows.length-1],verdict:'harness_artifact',verdict_reason:rows[rows.length-1].reason},state:url.searchParams.get('runtimeState'),suite,viewport:{width,height},backend:trustedBackend}));await page.evaluate(()=>window.__agentnetTrustedResume?.());continue;}await activate(parent);await page.waitForTimeout(100);}const current=(await runtimeControls(page)).find(x=>x.identity===control.identity);if(!current){rows.push({identity:control.identity,instances:control.instances,depth:control.depth,parent_identity:control.parent_identity,outcome:'blocked',reason:'not present after state path replay'});console.log(JSON.stringify({runtimeControl:{...control,...rows[rows.length-1],verdict:'harness_artifact',verdict_reason:rows[rows.length-1].reason},state:url.searchParams.get('runtimeState'),suite,viewport:{width,height},backend:trustedBackend}));await page.evaluate(()=>window.__agentnetTrustedResume?.());continue;}await page.evaluate(mode=>window.__runtimeBackend=mode, trustedBackend);const apiStart=await page.evaluate(()=>window.__anTrustedApiCalls.length);const firedStart=await page.evaluate(()=>(window.__anFiredLog||[]).length);const binding=current.control_id?{bound:true,control_id:current.control_id,self:!!current.control_id_self,reason:current.control_id_self?'the element carries its source definition':'nearest tagged ancestor'}:{bound:false,reason:'no tagged element: untagged bundle, or a control the source scan does not name'},before=await runtimeSnapshot(page),started=await page.evaluate(()=>performance.now());await runtimeObserve(page,before);try{await activate(current);const changed=await page.waitForFunction(before=>{const root=document.querySelector('#fixture')?.shadowRoot,visible=e=>!!e?.getClientRects().length&&getComputedStyle(e).display!=='none'&&getComputedStyle(e).visibility!=='hidden',text=[...(root?.querySelectorAll('h1,h2,h3,h4,p,button,a[href],input,select,textarea,summary,[role],[aria-live],[role=status]')||[])].filter(visible).map(e=>`${e.getAttribute('role')||e.tagName}:${e.getAttribute('aria-label')||(e.matches('input,textarea,select')?e.value:e.textContent)||''}:${e.getAttribute('aria-expanded')||''}:${e.getAttribute('aria-checked')||''}:${e.getAttribute('aria-pressed')||''}:${e.getAttribute('aria-selected')||''}:${e.getAttribute('aria-current')||''}:${e.disabled||false}:${e.checked||false}`).join('\n').slice(0,12000),dialogs=[...(root?.querySelectorAll('[role=dialog],[role=alertdialog],[role=menu]')||[])].filter(visible).map(e=>e.getAttribute('aria-label')||e.getAttribute('role')),status=[...(root?.querySelectorAll('[role=status],[role=alert],[aria-live]')||[])].filter(visible).map(e=>e.textContent?.trim().slice(0,240)),active=root?.activeElement,now={text,dialogs,status,focus:active?(active.getAttribute('aria-label')||active.tagName):'',url:location.href};return JSON.stringify({...now,focus:''})!==JSON.stringify({...before,focus:''})?now:false;},before,{timeout:3000}).catch(()=>null),painted=changed?await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(resolve))):null,ended=await page.evaluate(()=>performance.now()),timing=await page.evaluate(()=>window.__anRuntimeTiming),hasChange=!!changed||typeof timing?.feedback_ms==='number',after=timing?.first_visible_snapshot||(changed?await changed.jsonValue():await runtimeSnapshot(page)),ms=hasChange?(timing?.feedback_ms??ended-started):null,outcome=hasChange?(ms<1000?'changed_within_1000ms':'changed_late'):'no_visible_change';rows.push({...current,depth:control.depth,parent_identity:control.parent_identity,binding,input_kind:['input','textarea','select'].includes(current.tag)?'keyboard':'mouse',outcome,input_to_visible_change_ms:ms,driver_elapsed_ms:ended-started,browser_frame_timing:timing,before,after});if(hasChange&&control.depth===0){const children=await runtimeControls(page);for(const child of children)if(!discovered.some(x=>x.identity===child.identity))queue.push({...child,depth:1,parent_identity:control.identity});}}catch(e){rows.push({...current,depth:control.depth,parent_identity:control.parent_identity,binding,outcome:'blocked',reason:String(e.message||e),before});}const row=rows[rows.length-1];row.apiCalls=await page.evaluate(start=>(window.__anTrustedApiCalls||[]).slice(start),apiStart);row.fired_handlers=await page.evaluate(start=>(window.__anFiredLog||[]).slice(start),firedStart);if(row.outcome==='no_visible_change'||row.outcome==='changed_late'){row.verdict='untriaged';row.verdict_reason='No product defect established';try{await page.goto(url.href);await page.waitForFunction(()=>window.__agentnetTrustedCheckpoint,null,{timeout:20000});await page.evaluate(mode=>window.__runtimeBackend=mode,trustedBackend);if(control.parent_identity){const parent=(await runtimeControls(page)).find(x=>x.identity===control.parent_identity);if(parent)await activate(parent);}const retry=(await runtimeControls(page)).find(x=>x.identity===control.identity);if(retry){await page.evaluate(mode=>window.__runtimeBackend=mode,trustedBackend);const retryBefore=await runtimeSnapshot(page);await page.mouse.click(retry.x,retry.y);await page.waitForTimeout(1100);const retryAfter=await runtimeSnapshot(page);row.plain_click_confirmation={before:retryBefore,after:retryAfter,changed:JSON.stringify({...retryBefore,focus:''})!==JSON.stringify({...retryAfter,focus:''})};if(row.plain_click_confirmation.changed){row.verdict='harness_artifact';row.verdict_reason='Fresh plain click produced DOM feedback; original measurement not reproducible';}else if(retry.disabled){row.verdict='legitimate_no_change';row.verdict_reason='Disabled control ignores input by design';}else if(['input','textarea','select'].includes(retry.tag)){row.verdict='legitimate_no_change';row.verdict_reason='Plain click only focuses field; value edit requires appropriate keyboard input';}}else{row.verdict='harness_artifact';row.verdict_reason='Control absent during fresh plain-click confirmation';}}catch(e){row.verdict='harness_artifact';row.verdict_reason='Fresh replay failed: '+e.message;}}if(row.outcome==='blocked'){row.verdict='harness_artifact';row.verdict_reason=row.reason;}console.log(JSON.stringify({runtimeControl:row,state:url.searchParams.get('runtimeState'),suite,viewport:{width,height},backend:trustedBackend}));await page.evaluate(()=>window.__agentnetTrustedResume?.()).catch(()=>{});}rows.complete=queue.length===0;return rows;}
(async()=>{
 const failures=[],qualificationCounts={executed_pass:0,failed:0,not_executed:0,diagnostic:0};
 for(const name of (process.env.AGENTNET_LATENCY_ENGINES||'chromium').split(',')){
  if(!engines[name])throw Error('Unknown Playwright engine '+name);
  const executablePath=process.env.AGENTNET_CHROMIUM||(!process.env.AGENTNET_LATENCY_CHANNEL&&process.platform==='linux'&&fs.existsSync('/usr/bin/chromium')?'/usr/bin/chromium':undefined);
  const browser=await engines[name].launch(name==='chromium'?{executablePath,channel:process.env.AGENTNET_LATENCY_CHANNEL,headless:true,args:['--no-sandbox']}:{headless:true});
  let mediaProbe; // One independent control pair per failing engine, reused across widths.
  try{for(const suite of (process.env.AGENTNET_LATENCY_SUITES||'history,navigation,settings,unread,actions').split(',')){
   const sizes=(process.env.AGENTNET_LATENCY_VIEWPORTS||'1440x960').split(',');
   if(!runtimeCrawl&&['topics','compose','storage','media'].includes(suite))sizes.push('320x592');
   if(!runtimeCrawl&&['topics','compose'].includes(suite))sizes.push('360x640');
   for(const size of new Set(sizes)){
   for(const pagePart of suite==='teams'?['list','group']:suite==='history'&&process.env.AGENTNET_LATENCY_HISTORY_SCALE==='10'&&!runtimeCrawl&&!trustedFiles.length?['older','recent']:['']){
   const [width,height]=size.split('x').map(Number);if(!(width>0&&height>0))throw Error('Invalid fixture viewport');
   const touch=process.env.AGENTNET_LATENCY_TOUCH==='1';
   const reducedMotion=suite==='media'&&size==='320x592'?'reduce':undefined;
   const context=await browser.newContext({viewport:{width,height},hasTouch:touch,reducedMotion,...(touch&&name!=='firefox'?{isMobile:true}:{})}),page=await context.newPage(),errors=[];if((process.env.PROBE_BLOCK||'none')!=='none')await context.route(new RegExp(process.env.PROBE_BLOCK),r=>r.abort());if(process.env.PROBE_CSS)await context.addInitScript(css=>{const old=Element.prototype.attachShadow;Element.prototype.attachShadow=function(o){const r=old.call(this,o),sheet=new CSSStyleSheet();sheet.replaceSync(css);const put=()=>{if(!r.adoptedStyleSheets.includes(sheet)){r.adoptedStyleSheets=[...r.adoptedStyleSheets,sheet];window.probePut=(window.probePut||0)+1;}};put();let n=0;const again=()=>{put();if(n++<60)requestAnimationFrame(again);};again();return r;};const top=()=>{const e=document.createElement('style');e.textContent=css;document.documentElement.append(e);};document.documentElement?top():addEventListener('DOMContentLoaded',top,{once:true});},process.env.PROBE_CSS);
   let trace;if(process.env.AGENTNET_LATENCY_PROFILE){if(name!=='chromium')throw Error('CDP profiling requires Chromium');trace=await context.newCDPSession(page);await trace.send('Profiler.enable');await trace.send('Profiler.start');await trace.send('Tracing.start',{categories:'devtools.timeline,v8,blink.user_timing',transferMode:'ReturnAsStream'});}
   page.on('pageerror',e=>errors.push(String(e)));
   const url=new URL(process.env.LATENCY_URL);url.searchParams.set('token',process.env.LATENCY_TOKEN);if(namedTrusted){url.searchParams.set('named','1');if(name==='chromium')url.searchParams.set('namedFiles','1');if(name==='chromium'&&!touch)url.searchParams.set('namedWheel','1');}url.searchParams.set('suite',suite);if(process.env.PROBE_WAIT)url.searchParams.set('probeWait',process.env.PROBE_WAIT);if(trustedFiles.length||runtimeCrawl){url.searchParams.set('trusted','1');if(trustedFiles.length)url.searchParams.set('trustedFile',trustedFiles[0]);if(runtimeCrawl)url.searchParams.set('runtimeCrawl','1');if(trustedBackend)url.searchParams.set('trustedBackend',trustedBackend);}if(process.env.AGENTNET_LATENCY_PAINT_DIAGNOSTIC)url.searchParams.set('paintDiagnostic',process.env.AGENTNET_LATENCY_PAINT_DIAGNOSTIC);if(process.env.AGENTNET_LATENCY_CHAT_DELAY)url.searchParams.set('chatLoadDelay',process.env.AGENTNET_LATENCY_CHAT_DELAY);if(process.env.AGENTNET_LATENCY_WRITE_DELAY)url.searchParams.set('writeDelay',process.env.AGENTNET_LATENCY_WRITE_DELAY);if(process.env.AGENTNET_LATENCY_PEOPLE)url.searchParams.set('people',process.env.AGENTNET_LATENCY_PEOPLE);url.searchParams.set('platform',process.env.AGENTNET_LATENCY_HOST_PLATFORM||'daemon');if(pagePart)url.searchParams.set('pagePart',pagePart);
   if(process.env.AGENTNET_LATENCY_HISTORY_SCALE)url.searchParams.set('historyScale',process.env.AGENTNET_LATENCY_HISTORY_SCALE);
   if(suite==='filechoices'&&process.platform==='win32')url.searchParams.set('windowsAudioPort',name);
   const reportWait=process.env.AGENTNET_LATENCY_WRITE_DELAY?200000:20000;
   try{let trustedRows=[],report,runtimeRows=[];if(runtimeCrawl){url.searchParams.set('runtimeWide','1');await page.goto(url.href);await page.waitForFunction(()=>window.latencyReport,null,{timeout:reportWait});report=await page.evaluate(()=>window.latencyReport);const states=await page.evaluate(()=>window.__runtimeStates||[]);report.runtime_states=states;console.log(JSON.stringify({runtimeDiscovery:states,fixture_ok:report.ok,fixture_error:report.error,suite,viewport:{width,height},backend:trustedBackend}));const cdp=await context.newCDPSession(page);for(const state of [...new Set(states)].filter(state=>(!process.env.AGENTNET_RUNTIME_CRAWL_STATE||state===process.env.AGENTNET_RUNTIME_CRAWL_STATE)&&(!process.env.AGENTNET_RUNTIME_CRAWL_STATES||process.env.AGENTNET_RUNTIME_CRAWL_STATES.split(',').includes(state))).sort((a,b)=>Number(/profile.name-save|navigation\/new-chat-dialog-open|default-manual-save|default-program-save|agents\.(disable|make-current|new-create|repair-enable|setup-apply-error|setup-review|simulated-review)|schedule-save|reminder-cancel|reminder-done|reminder-move-save|schedule-cancel|schedule-sendnow|confirm-own-tasks|confirm-questions|request-refuse|device-approve|device-refuse|native-allow-error|native-deny|native-retry|drive-disconnect-error|drive-move-error|quota-save|topics.reopen|notifications.preview/.test(b))-Number(/profile.name-save|navigation\/new-chat-dialog-open|default-manual-save|default-program-save|agents\.(disable|make-current|new-create|repair-enable|setup-apply-error|setup-review|simulated-review)|schedule-save|reminder-cancel|reminder-done|reminder-move-save|schedule-cancel|schedule-sendnow|confirm-own-tasks|confirm-questions|request-refuse|device-approve|device-refuse|native-allow-error|native-deny|native-retry|drive-disconnect-error|drive-move-error|quota-save|topics.reopen|notifications.preview/.test(a)))){url.searchParams.set('runtimeState',state);await page.goto(url.href);try{await page.waitForFunction(()=>window.__agentnetTrustedCheckpoint,null,{timeout:reportWait});const controls=await runtimeTrial(page,cdp,{url,suite,width,height,touch});runtimeRows.push({state,controls,complete:controls.complete});console.log(JSON.stringify({runtimeState:state,suite,viewport:{width,height},backend:trustedBackend,complete:controls.complete,controls}));}catch(e){runtimeRows.push({state,error:String(e)});}}}else{const planned=trustedControls.length?trustedControls:[];if(trustedFiles.length&&planned.length){for(const row of planned){url.searchParams.set('trustedID',row.definition_id);await page.goto(url.href);await page.waitForFunction(()=>window.__agentnetTrustedCheckpoint||window.latencyReport,null,{timeout:reportWait});if(!await page.evaluate(()=>!!window.__agentnetTrustedCheckpoint)){trustedRows.push({control_id:row.definition_id,suite,viewport:`${width}x${height}`,status:'unreachable',reason:'fixture route did not expose a trusted state checkpoint',state_path:'unavailable',intent_class:'unassigned',intent_target:'unassigned',fixture_only:true,native_db_sync_contention:'not_run'});report=await page.evaluate(()=>window.latencyReport);continue;}const checkpoint=await page.evaluate(()=>window.__agentnetTrustedCheckpoint);trustedRows.push(...await trustedInteraction(page,row.definition_id,{suite,width,height,touch,row,state_path:checkpoint.state_path}));await page.evaluate(rows=>{window.__anTrustedInteractions=rows;window.__agentnetTrustedResume?.();},trustedRows);await page.waitForFunction(()=>window.latencyReport,null,{timeout:reportWait});report=await page.evaluate(()=>window.latencyReport);}}else{await page.goto(url.href);if(namedTrusted)await waitReportNamed(page,touch,reportWait,name==='chromium');else await page.waitForFunction(()=>window.latencyReport,null,{timeout:reportWait});report=await page.evaluate(()=>window.latencyReport);if(trustedFiles.length){for(const id of await trustedControlIDs(page))trustedRows.push(...await trustedInteraction(page,id,{suite,width,height,touch,row:trustedByID.get(id),state_path:'completed-fixture'}));}}}try{if(!report)report=await page.evaluate(()=>window.latencyReport); }catch(e){console.log(JSON.stringify({engine:name,suite,timeout:String(e),progress:await page.evaluate(()=>window.latencyProgress)}));throw e;}
   if(process.env.PROBE_CSS)report.probePut=await page.evaluate(()=>window.probePut||0);report.requestedViewport={width,height,isMobile:touch&&name!=='firefox'};if(report.viewport?.width!==width)throw Error('Fixture layout viewport '+report.viewport?.width+' differs from requested '+width);
   report.trusted_interactions=trustedRows;
   if(runtimeCrawl)report.runtime_crawl={states:runtimeRows};
   if(trace){const {profile}=await trace.send('Profiler.stop');fs.writeFileSync(process.env.AGENTNET_LATENCY_PROFILE.replace(/\.json$/,`-${suite}-${width}${pagePart?'-'+pagePart:''}-cpu.json`),JSON.stringify(profile));const finished=new Promise(resolve=>trace.once('Tracing.tracingComplete',resolve));await trace.send('Tracing.end');const {stream}=await finished;let data='';for(;;){const chunk=await trace.send('IO.read',{handle:stream});data+=chunk.data;if(chunk.eof)break;}await trace.send('IO.close',{handle:stream});fs.writeFileSync(process.env.AGENTNET_LATENCY_PROFILE.replace(/\.json$/,`-${suite}-${width}${pagePart?'-'+pagePart:''}.json`),data);}
   if(process.env.LATENCY_EVIDENCE)await page.screenshot({path:process.env.LATENCY_EVIDENCE.replace(/\.png$/,`-${name}-${suite}-${width}${pagePart?'-'+pagePart:''}.png`)});
   if(!report.ok){report.failureDOM=await page.evaluate(named=>{
    const root=document.querySelector('#fixture')?.shadowRoot;
    if(!named)return root?.innerHTML.slice(-16000);
    const copy=document.createElement('div');
    for(const child of root?.childNodes||[])copy.appendChild(child.cloneNode(true));
    for(const input of copy.querySelectorAll('input'))input.removeAttribute('value');
    for(const textarea of copy.querySelectorAll('textarea'))textarea.textContent='';
    return copy.innerHTML.slice(-16000);
   },namedTrusted);report.failureScroll=await page.evaluate(()=>({x:scrollX,y:scrollY,body:document.body.getBoundingClientRect().toJSON(),scrolling:document.scrollingElement?.scrollTop}));report.failureGeometry=await page.evaluate(()=>[...document.querySelector('#fixture').shadowRoot.querySelectorAll('h2,h3,button,input')].filter(e=>e.getClientRects().length).map(e=>({tag:e.tagName,label:e.getAttribute('aria-label')||e.textContent,disabled:e.disabled,top:e.getBoundingClientRect().top,bottom:e.getBoundingClientRect().bottom})).filter(e=>/Choose your agents|Check the changes|Review changes|Apply changes|Back|Set up Codex|Your agents|Connect an agent|Change default setting/.test(e.label)));}
   if(namedTrusted&&suite==='media'&&!trustedFiles.length&&!runtimeCrawl){
    const cropOwners=trustedInventory?.controls.filter(row=>row.kind==='native-property-handler'&&row.source_ref.path==='internal/ui/static/pictures.mjs');
    if(cropOwners?.length){
     for(const [action,owner] of [['zoom','more'],['reset','reset'],['cancel','cancel']]){
      const id='files.crop-'+action;
      const expected=cropOwners.find(row=>row.element===owner)?.definition_id;
      const proof=report.actions?.find(row=>row.id===id)?.trusted;
      if(!expected||proof?.control_id!==expected||proof.status!=='executed-pass')
       errors.push(id+': missing exact trusted crop handler and visible result');
     }
    }
   }
   const candidate={platform:process.platform,engine:name,suite,report,driverErrors:errors};
   if(isWindowsMediaCandidate(candidate)&&!mediaProbe){try{mediaProbe=await runMediaProbe(browser);}catch(e){mediaProbe={probeError:String(e.stack||e)};}}
   const unsupported=classifyWindowsMedia({...candidate,probe:mediaProbe});
   const measured=Array.isArray(report.feedbackFailures)&&!report.feedbackFailures.length&&Array.isArray(report.actions)&&report.actions.length>0&&report.actions.every(a=>Number.isFinite(a?.feedbackMs)&&a.feedbackMs>=0&&a.feedbackMs<1100&&a.feedbackBoundPassed===true);// A missing or failing local-feedback measurement never passes.
   const execution=unsupported?'not_executed':report.ok&&!errors.length&&!report.pageErrors?.length&&measured?(report.paintDiagnostic?'diagnostic':'executed_pass'):'failed';qualificationCounts[execution]++;
   console.log(JSON.stringify({engine:name,engineVersion:browser.version(),runnerOS:process.platform,...report,driverPageErrors:errors,execution,...(mediaProbe?{independentMediaProbe:mediaProbe}:{}),...(unsupported?{unsupportedTestPort:unsupported}:{})}));
   if(execution==='failed')failures.push(name+'/'+suite+'/'+width+(pagePart?'/'+pagePart:'')+': '+(report.error||[...(report.pageErrors||[]),...errors].join(';')));
   }catch(e){
    qualificationCounts.failed++;
    failures.push(name+'/'+suite+'/'+width+(pagePart?'/'+pagePart:'')+': '+e.message);
    // Startup can fail before the first timed action sets latencyProgress.
    const progress=await page.evaluate(()=>window.latencyProgress??{readyState:document.readyState,mounted:!!document.querySelector('#fixture')?.shadowRoot?.firstElementChild}).catch(()=>null);
    console.log(JSON.stringify({engine:name,suite,pagePart,viewport:{width,height},ok:false,execution:'failed',driverError:String(e),driverPageErrors:errors,progress}));
   }finally{await context.close();}
   }
  }}}finally{await browser.close();}
 }
 console.log(JSON.stringify({qualificationSummary:qualificationCounts,countedUnit:'engine/suite/viewport/page partition; functional guard outcomes, not per-control smoothness. not_executed cells retain ok:false and partial actions only.'}));
 if(failures.length)throw Error('Responsiveness fixture failures: '+failures.join('\n'));
})().catch(e=>{console.error(e.stack);process.exitCode=1;});
