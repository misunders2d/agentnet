// All access requests terminate in this synthetic workspace.
const accessPath='/api/google/access';
const member='member@fixture.invalid', invitee='invitee@fixture.invalid', domain='team.fixture.invalid';
const emailEntry=(email,domain_member=false)=>({email,domain_member,admin:false,denied:false});
const access={
 workspace_url:'https://workspace.fixture.invalid',enabled:true,can_admin:true,
 emails:[emailEntry(member,true)],domains:[]
};
const baseAccessAPI=host.api;
let refuseAccess=false;
host.api=async(path,body)=>{
 if(path!==accessPath)return baseAccessAPI(path,body);
 if(body===undefined){
  await pause(120);
  return clone(access);
 }
 if(!writeDelay)await pause(40);
 if(refuseAccess){
  refuseAccess=false;
  throw Error('Synthetic access change refused');
 }
 const {email,domain,remove}=body;
 if(email){
  assert([member,invitee].includes(email),'unexpected synthetic email');
  let entry=access.emails.find(e=>e.email===email);
  if(!entry){entry=emailEntry(email);access.emails.push(entry);}
  entry.denied=remove;
 }else{
  assert(domain==='team.fixture.invalid','unexpected synthetic domain');
  access.domains=remove?[]:[domain];
 }
 return {};
};

// --- actions ---
await settings('Workspaces');
const emailInput=()=>scope().querySelector('#invite-google-email');
const domainInput=()=>scope().querySelector('#invite-google-domain');
await until(()=>emailInput()&&domainInput(),'synthetic workspace access form loaded');
const progress=()=>scope().querySelector('[aria-label="Workspace access change"]');
const writes=()=>reports.apiCalls.filter(c=>c.path===accessPath&&c.method==='write');
const reads=()=>reports.apiCalls.filter(c=>c.path===accessPath&&c.method==='read');
const rowButton=(target,label)=>{
 const span=[...scope().querySelectorAll('span')].find(e=>e.textContent===target||e.textContent.startsWith(target+' · '));
 return span&&control(label,span.parentElement);
};
const change=async(id,button,body,target,confirmed,{check,dismiss}={})=>{
 const before=clone(access), count=writes().length;
 const exact=c=>c?.request.remove===body.remove&&c.request.email===body.email&&c.request.domain===body.domain&&Object.keys(c.request).length===2;
 const pending=brief(()=>{
  const p=progress(), w=writes();
  return onScreen(p?.querySelector('h2'))&&p.querySelector('h2').textContent==='Changing workspace access'&&
   onScreen(p.querySelector('p'))&&p.querySelector('p').textContent===target&&
   w.length===count+(refused?2:1)&&exact(w.at(-1))&&w.at(-1).result===undefined&&JSON.stringify(access)===JSON.stringify(before);
 });
 let refused=false;
 refuseAccess=true;
 await tap('identitychoices.'+id+'-refused',button,pending,'exact access change visible before response',()=>{
  // The error renders before useLoad starts refreshing access. Retry is
  // disabled during that read. Require the fresh result, not the old button.
  const w=writes(), refresh=reads().at(-1);
  return w.length===count+1&&exact(w.at(-1))&&w.at(-1).ok===false&&
   refresh?.start>=w.at(-1).result&&refresh.ok===true&&
   onScreen(progress()?.querySelector('[role="alert"]'))&&progress().textContent.includes('Synthetic access change refused')&&
   control('Retry access change',progress())?.disabled===false&&JSON.stringify(access)===JSON.stringify(before);
 });
 if(check){
  const readCount=reads().length;
  await tap('identitychoices.check',control('Check current access',progress()),
   brief(()=>onScreen(control('Checking access…',progress()))&&control('Checking access…',progress()).disabled),
   'current-access read visibly pending',
   ()=>reads().length===readCount+1&&reads().at(-1).ok===true&&writes().length===count+1&&
    progress()?.querySelector('[aria-label="Current access"]')?.textContent==='Last checked email status: no individual access entry.');
 }
 if(dismiss){
  await tap('identitychoices.dismiss',control('Dismiss status',progress()),()=>!progress(),'review disappears immediately',
   ()=>!progress()&&emailInput()?.value===invitee&&writes().length===count+1&&JSON.stringify(access)===JSON.stringify(before));
  return;
 }
 refused=true;
 await tap('identitychoices.'+id+'-retry',control('Retry access change',progress()),pending,'exact retry visible before response',
  ()=>!progress()&&writes().length===count+2&&exact(writes().at(-1))&&writes().at(-1).ok===true&&confirmed());
};
await fill('identitychoices.email',emailInput(),invitee);
await change('email-dismiss',control('Invite by email'),{email:invitee,remove:false},'Invite '+invitee,undefined,{check:true,dismiss:true});
await change('email-invite',control('Invite by email'),{email:invitee,remove:false},'Invite '+invitee,
 ()=>!!rowButton(invitee,'Remove access')&&access.emails.length===2);
await fill('identitychoices.domain',domainInput(),domain);
await change('domain-allow',control('Allow domain'),{domain,remove:false},'Allow new sign-ins from @'+domain,
 ()=>!!rowButton('@'+domain,'Remove domain')&&access.domains.join()===domain);
await change('domain-remove',rowButton('@'+domain,'Remove domain'),{domain,remove:true},'Block new sign-ins from @'+domain,
 ()=>!rowButton('@'+domain,'Remove domain')&&access.domains.length===0&&!!rowButton(member,'Remove access')&&access.emails[0].domain_member);
await change('email-remove',rowButton(member,'Remove access'),{email:member,remove:true},'Remove access for '+member,
 ()=>!!rowButton(member,'Invite again')&&access.emails[0].denied&&!!rowButton(invitee,'Remove access'));
await change('email-reinvite',rowButton(member,'Invite again'),{email:member,remove:false},'Invite '+member,
 ()=>!!rowButton(member,'Remove access')&&!access.emails[0].denied&&access.emails.length===2);
