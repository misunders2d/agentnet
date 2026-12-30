// Desktop app controls and an injected Android notification bridge.
// Neither callback talks to an installer, a command, or the operating system.
const notifyCalls={check:0,update:0,replace:0,connection:0,alerts:0,battery:0,background:0};
const notifyAttempt=async(name)=>{
 const attempt=++notifyCalls[name];
 await pause(writeDelay||110);
 if(attempt===1)throw Error('Synthetic '+name+' refused');
};
let notifyConnected=false,connectionReads=0;
host.android={
 onVisibility:()=>()=>{},
 visible:()=>true,
 notificationStatus:async()=>({granted:true,app_granted:true}),
 notificationSettings:async()=>{await notifyAttempt('alerts');return{opened:true};},
 connectionAppSettings:async()=>{await notifyAttempt('battery');return{opened:true};},
 connectionSettings:async()=>{await notifyAttempt('background');return{opened:true};},
 connection:async()=>{
  if(++connectionReads===1)throw Error('Synthetic connection read failed');
  if(connectionReads===2)await pause(writeDelay||110);
  return{enabled:notifyConnected,badging:false};
 },
 setConnection:async enabled=>{
  assert(enabled===true,'exact background connection choice');
  await notifyAttempt('connection');
  notifyConnected=enabled;
  return{enabled,badging:false};
 },
};
if(host.platform==='daemon'){
 host.appStatus=async()=>({version:'1.0.0',app_update_supported:true,cli_path:'/fixture/agentnet',cli_state:'custom'});
 host.appCheckUpdate=async()=>{
  await notifyAttempt('check');
  return{version:'1.0.0',latest:'2.0.0',state:'available'};
 };
 host.appUpdate=async()=>{
  await notifyAttempt('update');
  return{message:'Synthetic updater accepted the request'};
 };
 host.appReplaceCommand=async()=>{
  await notifyAttempt('replace');
  return{cli_state:'installed'};
 };
}

// --- actions ---
await settings('Notifications');
await until(()=>control('Retry connection check'),'failed connection read offers retry');
control('Retry connection check').scrollIntoView({block:'center'});await frame();
await tap('notifychoices.connection-read-retry',control('Retry connection check'),
 brief(()=>!control('Retry connection check')&&visibleText('Checking background connection…')&&connectionReads===2),
 'replace a failed connection check with the pending read',
 ()=>connectionReads===2&&visibleText('Background connection is off'));
for(const [kind,name,reason] of [
 ['alerts','Android notification settings','Chat activity channel'],
 ['battery','Open Android app info','Settings → Apps → AgentNet'],
 ['background','Background notification settings','Background connection notification category'],
]){
 for(const [attempt,id] of [[1,'refused'],[2,'retry']]){
  await until(()=>control(name),'native settings shortcut '+name);
  control(name).scrollIntoView({block:'center'});await frame();
  await tap('notifychoices.'+kind+'-'+id,control(name),
   brief(()=>control('Opening '+name+'…')?.disabled===true&&notifyCalls[kind]===attempt&&!visibleText(reason)),
   'only the selected Android shortcut shows a pending request',
   ()=>notifyCalls[kind]===attempt&&control(name)?.disabled===false&&visibleText(reason)===(attempt===1));
 }
}
const connection=()=>active('[role="switch"][aria-label="Background connection"]');
const connectionReady=checked=>connection()?.getAttribute('aria-checked')===String(checked)&&
 !connection().disabled&&connection().getAttribute('aria-disabled')!=='true';
await until(()=>connectionReady(false),'synthetic background connection loaded');
for(const [attempt,id] of [[1,'refused'],[2,'retry']]){
 connection().scrollIntoView({block:"center"});await frame();
 await tap('notifychoices.connection-'+id,connection(),
  brief(()=>connection()?.getAttribute('aria-checked')==='true'&&visibleText('Changing background connection…')&&
   !notifyConnected&&notifyCalls.connection===attempt),
  'show the selected connection state while its request is held',
  ()=>notifyCalls.connection===attempt&&connectionReady(attempt===2)&&notifyConnected===(attempt===2)&&
   !visibleText('Changing background connection…')&&(attempt===2||visibleText('Synthetic connection refused')));
}

if(host.platform==='daemon'){
 await settings('About');
 const check=()=>control('Check for updates');
 const update=()=>control('Update AgentNet');
 await until(()=>check()&&update(),'synthetic installed app controls');
 for(const [attempt,id] of [[1,'refused'],[2,'retry']]){
  check().scrollIntoView({block:"center"});await frame();
  await tap('notifychoices.check-'+id,check(),
   brief(()=>control('Checking…')?.disabled===true&&notifyCalls.check===attempt&&!visibleText('Version 2.0.0 is available.')),
   'show update check pending before a version is known',
   ()=>notifyCalls.check===attempt&&check()?.disabled===false&&
    visibleText(attempt===1?'Couldn’t check for updates: Synthetic check refused':'Version 2.0.0 is available.'));
 }
 for(const [attempt,id] of [[1,'refused'],[2,'retry']]){
  update().scrollIntoView({block:"center"});await frame();
  await tap('notifychoices.update-'+id,update(),
   brief(()=>control('Updating…')?.disabled===true&&notifyCalls.update===attempt),
   'show the pending app update before the injected reply',
   ()=>notifyCalls.update===attempt&&update()?.disabled===false&&
    visibleText(attempt===1?'Synthetic update refused':'Synthetic updater accepted the request'));
 }

 await settings('Coding agents');
 const title='Replace your AgentNet command?';
 const replace=()=>control('Replace command…');
 await until(()=>replace()?.disabled===false,'synthetic custom command');
 const openReplace=id=>tap(id,replace(),()=>!!sheet(title)&&!!control('Replace command',sheet(title)),
  'show confirmation for replacing the custom command');
 await openReplace('notifychoices.replace-open');
 await closeSheet('notifychoices.replace-cancel',title);
 assert(notifyCalls.replace===0,'cancel leaves the custom command alone');
 for(const [attempt,id] of [[1,'refused'],[2,'retry']]){
  await openReplace('notifychoices.replace-open-'+id);
  const dialog=sheet(title);
  await tap('notifychoices.replace-'+id,control('Replace command',dialog),
   brief(()=>(dialog.hasAttribute('data-ending-style')||!dialog.isConnected)&&control('Replacing…')?.disabled===true&&notifyCalls.replace===attempt&&!visibleText('Synthetic replace refused')),
   'close confirmation and show Replacing while the outcome is pending',
   ()=>!dialog.isConnected&&notifyCalls.replace===attempt&&
    (attempt===1?replace()?.disabled===false&&visibleText('Synthetic replace refused'):
     !replace()&&visibleText('Your tools can use this copy of AgentNet.')));
  await retire();
 }
}
