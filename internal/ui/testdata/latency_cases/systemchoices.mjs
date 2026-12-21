// Host operations end in this fixture. No real membership or updater is used.
const systemMember={id:'system-fixture',name:'Fixture local',hub_name:'Fixture server',state:'enrolled',endpoint:location.origin,address:overview.me.address};
const systemRenames=[];
host.workspaces={
 list:()=>[systemMember],active:()=>systemMember.id,has:id=>id===systemMember.id,onChange:()=>()=>{},
 rename:async(id,name)=>{
  const call={id,name};systemRenames.push(call);
  await pause(writeDelay||100);
  assert(id===systemMember.id&&name==='Fixture alias','exact local workspace rename');
  call.ok=systemRenames.length===2;
  if(!call.ok)throw Error('Synthetic local rename refused');
  systemMember.name=name;
  return clone(systemMember);
 }
};
const systemBase=host.api;
let systemLanding=false,systemDMs=0,systemMissing=true;
const systemMessage={...view.messages.at(-1),id:'ab'.repeat(16),lid:'ab'.repeat(16),body:'Fixture notified message'};
let releaseSystemName, systemNameAttempts=0;
overview.workspace={name:workspaceInfo.name,server:workspaceInfo.server};
host.api=async(path,body)=>{
 const url=new URL(path,location.origin);
 if(systemLanding&&url.pathname==='/api/dm'&&url.searchParams.get('id')===view.id){
  systemDMs++;
  await pause(writeDelay||100);
  return clone({...view,messages:systemMissing?view.messages:[...view.messages,systemMessage]});
 }
 if(path==='/api/workspace')await pause(100);
 if(path==='/api/workspace/name'){
  systemNameAttempts++;
  if(systemNameAttempts===1)await new Promise(resolve=>{releaseSystemName=resolve;});
  if(systemNameAttempts===2&&!writeDelay)await pause(100);
  if(systemNameAttempts<3)throw Error('Synthetic shared rename refused');
 }
 return systemBase(path,body);
};
let systemUpdates=0,systemUpdateResult;
if(host.platform!=='browser'){
 host.appStatus=async()=>({app_update_supported:true});
 host.appUpdate=async()=>{
  systemUpdates++;
  await pause(writeDelay||100);
  systemUpdateResult=systemUpdates===1?'Synthetic update refused':'Synthetic update request accepted';
  if(systemUpdates===1)throw Error(systemUpdateResult);
  return{message:systemUpdateResult};
 };
}

// --- actions ---
await settings('Workspaces');
const renameButton=name=>control('Rename '+name);
const editLocal=()=>sheet('Rename Fixture local');
const openLocal=async id=>tap(id,renameButton('Fixture local'),()=>!!editLocal(),'Settings opens the exact workspace rename sheet');
await openLocal('systemchoices.local-open');
await fill('systemchoices.local-cancel-text',editLocal().querySelector('input'),'Discarded label');
await closeSheet('systemchoices.local-cancel','Rename Fixture local');
assert(!systemRenames.length&&systemMember.name==='Fixture local'&&!!renameButton('Fixture local'),'cancel keeps the local name without a write');
await openLocal('systemchoices.local-reopen');
await fill('systemchoices.local-text',editLocal().querySelector('input'),'Fixture alias');
const localPending=attempt=>brief(()=>control('Saving…',editLocal())?.disabled===true&&
 systemRenames.length===attempt&&systemRenames.at(-1)?.ok===undefined&&systemMember.name==='Fixture local');
await tap('systemchoices.local-refused',control('Save',editLocal()),localPending(1),'local rename is pending inside its sheet',
 ()=>systemRenames.length===1&&systemRenames[0].ok===false&&onScreen(editLocal()?.querySelector('[role="alert"]'))&&
 editLocal().textContent.includes('Synthetic local rename refused')&&control('Save',editLocal())?.disabled===false&&systemMember.name==='Fixture local');
await tap('systemchoices.local-retry',control('Save',editLocal()),localPending(2),'local rename retry is pending inside its sheet',
 ()=>!editLocal()&&systemRenames.length===2&&systemRenames[1].ok===true&&!!renameButton('Fixture alias'));
await retire();

const nameInput=()=>control('Save for everyone')?.closest('form')?.querySelector('input');
await until(()=>!!nameInput(),'admin workspace name is editable');
await fill('systemchoices.shared-text',nameInput(),'Fixture shared label');
const nameWrite=()=>reports.apiCalls.filter(c=>c.path==='/api/workspace/name');
await tap('systemchoices.shared-save',control('Save for everyone'),
 ()=>visibleText('Changing the name for everyone')&&nameWrite().length===1&&nameWrite()[0].result===undefined,
 'exact workspace name change appears before confirmation');
const working=()=>active('[data-working]');
await until(()=>working()&&releaseSystemName,'working notice while the exact write is held');
await tap('systemchoices.dismiss-working',control('Dismiss working status',working()),()=>!working(),
 'working notice leaves while the underlying write is still held',
 ()=>!working()&&nameWrite().length===1&&nameWrite()[0].result===undefined);
releaseSystemName();
const namePanel=()=>active('section[aria-label="Workspace name change"]');
const nameReads=()=>reports.apiCalls.filter(c=>c.path==='/api/workspace');
// A refusal and returning to the editor both trigger an access recheck.
// A button enabled for a frame before that read starts isn't a final result.
const nameRefused=attempt=>nameWrite().length===attempt&&nameWrite().at(-1).ok===false&&
 nameReads().at(-1)?.start>=nameWrite().at(-1).result&&nameReads().at(-1).ok===true&&
 namePanel()?.textContent.includes('Synthetic shared rename refused')&&
 control('Retry workspace name',namePanel())?.disabled===false&&workspaceInfo.name==='Fixture workspace';
await until(()=>nameRefused(1),'shared name refusal after dismiss');
const readCount=nameReads().length;
await tap('systemchoices.shared-check',control('Check workspace name',namePanel()),
 brief(()=>control('Checking workspace name…',namePanel())?.disabled===true&&nameReads().length===readCount+1),
 'workspace check is pending without another write',
 ()=>nameReads().at(-1)?.ok===true&&nameRefused(1)&&namePanel().textContent.includes('Current name: Fixture workspace'));
await tap('systemchoices.shared-edit',control('Edit workspace name',namePanel()),
 ()=>!namePanel()&&nameInput()?.value==='Fixture shared label','editing restores the exact proposed name',
 ()=>!namePanel()&&nameInput()?.value==='Fixture shared label'&&nameWrite().length===1&&
 nameReads().length===readCount+2&&nameReads().at(-1).ok===true&&!control('Save for everyone').disabled);
const sharedPending=attempt=>brief(()=>visibleText('Changing the name for everyone')&&
 namePanel()?.textContent.includes('Fixture shared label')&&nameWrite().length===attempt&&
 nameWrite().at(-1).request.name==='Fixture shared label'&&nameWrite().at(-1).result===undefined);
await tap('systemchoices.shared-resubmit',control('Save for everyone'),sharedPending(2),
 'resubmitted workspace name pending',()=>nameRefused(2));
await tap('systemchoices.shared-retry',control('Retry workspace name',namePanel()),sharedPending(3),
 'workspace name retry pending before confirmation',
 ()=>nameWrite().length===3&&nameWrite().at(-1).ok===true&&overview.workspace.name==='Fixture shared label'&&nameInput()?.value==='Fixture shared label');

const landing=()=>active('[data-status-popup][aria-busy]');
const failedLanding=()=>landing()?.getAttribute('aria-busy')==='false'&&landing().textContent.includes('The notified message is not available in this chat.');
systemLanding=true;
openTarget(systemMessage.id,'message',{conv:view.id});
await until(failedLanding,'synthetic missing notification');
await tap('systemchoices.dismiss-landing',control('Dismiss',landing()),()=>!landing(),'the exact notification notice leaves',
 ()=>!landing()&&!active('[data-mid="'+systemMessage.id+'"]'));
openTarget(systemMessage.id,'message',{conv:view.id});
await until(failedLanding,'another synthetic missing notification');
const beforeRetry=systemDMs;
systemMissing=false;
await tap('systemchoices.retry-landing',control('Try again',landing()),
 brief(()=>landing()?.getAttribute('aria-busy')==='true'&&landing().textContent.includes('Opening the notified message')&&systemDMs===beforeRetry+1),
 'notification retry clears refusal and shows the exact lookup is pending',
 ()=>!landing()&&systemDMs===beforeRetry+1&&onScreen(active('[data-mid="'+systemMessage.id+'"]')));
systemLanding=false;

// UpdateRequired only offers the button on an app host with supported updates.
if(host.platform!=='browser'){
 overview.app=true;
 overview.update_required={latest:'99.0.0'};
 emit();
 const updateBanner=()=>control(/^Update now$|^Updating…$/)?.closest('[role="alert"]');
 await until(()=>!!updateBanner(),'synthetic required update on a supported app host');
 const updatePending=attempt=>brief(()=>control('Updating…',updateBanner())?.disabled===true&&systemUpdates===attempt&&
  !updateBanner().querySelector('[role="status"]'));
 for(const [attempt,id,result] of [[1,'update-refused','Synthetic update refused'],[2,'update-retry','Synthetic update request accepted']]){
  await tap('systemchoices.'+id,control('Update now',updateBanner()),updatePending(attempt),'required-update banner shows its pending request',
   ()=>systemUpdates===attempt&&systemUpdateResult===result&&updateBanner()?.querySelector('[role="status"]')?.textContent===result&&
    control('Update now',updateBanner())?.disabled===false);
 }
 delete overview.update_required;
 delete overview.app;
 emit();
 await until(()=>!updateBanner(),'synthetic update banner retires');
}
