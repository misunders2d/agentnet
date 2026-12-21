// Invented folders and one synthetic default agent. No disk, native agent or real setting is touched.
const pathAPI=host.api,pathReads=[],pathWrites=[],pathDirs={'/':['fixture','fixture-drive'],'/fixture':['work','closed'],'/fixture/work':[],'/fixture/closed':[],'/fixture-drive':[]};
let pathClosed=true,pathRefusal=true,pathReread=null,linkAttempts=0;
host.api=async(path,body)=>{
 const u=new URL(path,location.origin);
 if(u.pathname==='/api/device/link'){
  assert(host.platform!=='daemon'&&body&&Object.keys(body).length===0,'only request a one-use link');
  await pause(120);
  if(++linkAttempts===1)throw Error('Synthetic app link refused');
 }
 if(u.pathname==='/api/folders'){
  assert(body===undefined,'folder browsing only reads');
  const asked=u.searchParams.get('path');pathReads.push(asked);
  await pause(70);
  const at=asked||'/fixture';
  if(at==='/fixture/closed'&&pathClosed)throw Error('Synthetic folder cannot be read');
  assert(pathDirs[at],'exact invented folder '+at);
  return{path:at,home:'/fixture',roots:['/','/fixture-drive'],parent:at==='/'?'':at.slice(0,at.lastIndexOf('/'))||'/',dirs:pathDirs[at].map(name=>({name,path:(at==='/'?'':at)+'/'+name}))};
 }
 if(u.pathname!=='/api/responder')return pathAPI(path,body);
 if(body===undefined){if(pathReread)await pathReread;return pathAPI(path,body);}
 pathWrites.push(clone(body));
 await pause(70);
 if(pathRefusal){pathRefusal=false;throw Error('Synthetic default save refused');}
 return pathAPI(path,body);
};

// --- actions ---
// Settings, Coding agents: the default agent's form (Undo and Save in its unsaved bar), the folder
// browser it opens, and the same choice from Set up your agents.
await settings('Coding agents');
if(host.platform!=='daemon'){
 const section=()=>active('section[aria-label="Connect an agent on your computer"]');
 await until(section,'remote setup instructions on a device without local tools');
 const link=()=>control('Link the installed app to me',section());
 const pendingLink=brief(()=>control('Making a link…',section())?.disabled===true&&!section().querySelector('[role="alert"]'));
 await tap('agentpathchoices.link-refused',link(),pendingLink,'link request pending without a grant',
  ()=>section().querySelector('[role="alert"]')?.textContent.includes('Synthetic app link refused')&&link()?.disabled===false);
 await tap('agentpathchoices.link-retry',link(),pendingLink,'retry retires the refusal before a link is issued',
  ()=>linkAttempts===2&&!!control('Make a new app link',section())&&section().textContent.includes('Return here to approve'));
 assert(!control('Default agent')&&!control('Find them')&&!pathWrites.length&&!pathReads.length&&
  !reports.apiCalls.some(c=>c.path==='/api/device/decide'),'no local agent controls, folder reads or link approvals');
}else{
await until(()=>control('Default agent'),'default agent loaded');
const folders=()=>sheet('Choose a folder');
const field=()=>[...scope().querySelectorAll('[role="group"]')].find(g=>shown(g)&&g.querySelector('p')?.textContent==='Works in');
const fieldAt=path=>!!field()&&[...field().querySelectorAll('span.font-mono')].some(s=>s.textContent===path&&onScreen(s));
const unsaved=()=>active('[role="region"][aria-label="Unsaved change"]');
const shownText=(text,box)=>!!box&&[...box.querySelectorAll('p')].some(p=>p.textContent===text&&onScreen(p));
const at=path=>!!folders()&&shownText(path,folders())&&!!control('Use “'+(path.split('/').at(-1)||path)+'”',folders());
const reading=brief(()=>shownText('Reading folders…',folders())&&control('Use this folder',folders())?.disabled===true);
const refused=()=>shownText('Synthetic folder cannot be read',folders())&&control('Use this folder',folders())?.disabled===true;
const inFolder=name=>control(name,folders());
// Each move: the old folder leaves at input and nothing can be picked, then exactly one read answers.
const move=async(id,name,path,asked=path,done=()=>at(path))=>{
 const n=pathReads.length;
 await tap('agentpathchoices.'+id,inFolder(name),reading,'old folder gone and folder reading visible',done);
 assert(pathReads.length===n+1&&pathReads[n]===asked,'one read of exactly '+asked);
};
const openFolders=async(id,path)=>{
 await tap('agentpathchoices.'+id,control('Change folder: Works in',field()),()=>!!folders(),'folder browser visible',()=>at(path));
};
await tap('agentpathchoices.default-open',control('Default agent'),()=>!!active('[role="radiogroup"]')&&!!control('Change folder: Works in'),'default choices and its folder visible');
field().scrollIntoView({block:'center'});await frame();
assert(fieldAt('/fixture')&&!unsaved(),'saved folder shown, nothing unsaved');

await openFolders('browse','/fixture');
await move('folder-row','work','/fixture/work');
await tap('agentpathchoices.folder-cancel',inFolder('Cancel'),()=>!folders(),'folder browser leaves',()=>!folders()&&fieldAt('/fixture')&&!unsaved());
await retire();

// A folder that cannot be read still offers Up, Home, the drives and another try.
await openFolders('browse-again','/fixture');
const closed=id=>move(id,'closed','/fixture/closed','/fixture/closed',refused);
await closed('folder-refused');
await move('step-up','Up','/fixture');
await closed('folder-refused-again');
await move('step-drive','/fixture-drive','/fixture-drive');
await move('home','Home','/fixture');
await closed('folder-refused-home');
await move('step-home','Home','/fixture',null);
await move('up','Up','/');
await move('drive','/fixture-drive','/fixture-drive');
await move('home-again','Home','/fixture');
await closed('folder-refused-retry');
pathClosed=false;
await move('folder-retry','Try again','/fixture/closed');
await move('retried-up','Up','/fixture');
await move('folder-pick','work','/fixture/work');
const pick=async id=>{
 await tap('agentpathchoices.'+id,inFolder('Use “work”'),()=>!folders()&&fieldAt('/fixture/work')&&onScreen(unsaved()),'picked folder and its unsaved change visible');
 await retire();
};
await pick('folder-use');
await tap('agentpathchoices.undo',control('Undo',unsaved()),()=>!unsaved()&&fieldAt('/fixture'),'saved folder back and unsaved change gone');
assert(!pathWrites.length&&responder.dir==='/fixture','browsing, picking and Undo save nothing');

await openFolders('browse-save','/fixture');
await move('folder-pick-again','work','/fixture/work');
await pick('folder-use-again');
const saving=brief(()=>[...scope().querySelectorAll('[role="status"]')].some(s=>onScreen(s)&&shownText('Codex selected as default',s)&&shownText('/fixture/work',s)&&s.textContent.includes('Saving this choice…'))&&!unsaved());
const said=text=>[...scope().querySelectorAll('[role="alert"],[role="status"]')].some(e=>onScreen(e)&&e.textContent.includes(text));
await tap('agentpathchoices.save-refused',control('Save',unsaved()),saving,'exact program and folder shown as saving',
 ()=>said('Synthetic default save refused')&&control('Save',unsaved()||root)?.disabled===false&&fieldAt('/fixture/work')&&responder.dir==='/fixture');
let releaseReread;pathReread=new Promise(r=>{releaseReread=r;});
await tap('agentpathchoices.save-retry',control('Save',unsaved()),saving,'same choice shown as saving again',
 ()=>said('Codex answers for you from now on.')&&!said('Synthetic default save refused')&&!unsaved()&&responder.dir==='/fixture/work');
assert(pathWrites.length===2&&pathWrites.every(w=>JSON.stringify(w)===JSON.stringify({manual:false,harness:'codex',dir:'/fixture/work'})),'refusal and retry each send the exact choice once');
// The confirmed answer is known here while any follow-up read is still held.
await frame();await frame();
const savedShown=fieldAt('/fixture/work'),revertedTo=field()?.querySelector('span.font-mono')?.textContent;
pathReread=null;releaseReread();
await until(()=>fieldAt('/fixture/work')&&!unsaved(),'saved folder shown after the read');

await tap('agentpathchoices.setup-find',control('Find them'),brief(()=>!!control('Looking…')),'setup read pending',()=>!!control('Review changes'));
const panel=()=>active('section[aria-label="Default agent"]');
assert(panel().textContent.includes('/fixture/work'),'setup shows the saved folder');
await tap('agentpathchoices.panel-change',control('Change default agent',panel()),()=>!!active('[role="radiogroup"]',panel())&&!control('Change default agent',panel()),'default choices visible in setup');
await tap('agentpathchoices.panel-cancel',control('Cancel',panel()),()=>!active('[role="radiogroup"]',panel())&&!!control('Change default agent',panel()),'default choices leave setup');
assert(pathWrites.length===2,'opening and cancelling in setup saves nothing');
// A confirmed save must not fall back to the previous folder until another read answers.
assert(savedShown,'saved folder reverted to '+revertedTo+' after the confirmed save');
}
