// Synthetic profile only: no account, picture, device link, approval or relay is touched.
// The outer logger holds each write (normal pass: none) and records ok/failed; this layer refuses once on request.
const pcRefuse={setup:0,service:0,label:0,picture:0,remove:0,decide:0,link:0},pcLag={picture:false,remove:false},pcAPI=host.api,pcLink='6'.repeat(32);
// The native host permits local blob images. It rejects data URLs.
let pcURL;
const pcPicture=blob=>{if(pcURL)URL.revokeObjectURL(pcURL);pcURL=URL.createObjectURL(blob);return pcURL;};
me.picture='fixture-old';me.picture_url=pcPicture(await new Promise(resolve=>{const c=document.createElement('canvas');c.width=c.height=32;const x=c.getContext('2d');x.fillStyle='#3a8f6b';x.fillRect(0,0,32,32);x.fillStyle='#ffd43b';x.fillRect(8,8,16,16);c.toBlob(resolve,'image/png');}));
me.devices=[{address:overview.me.address,name:'Fixture laptop',fingerprint:overview.me.fingerprint,this:true},{address:'fixture/phone',name:'Fixture phone',fingerprint:'7'.repeat(64),this:false}];
overview.links=[{id:pcLink,name:'Fixture incoming phone',address:'fixture/new-phone',fingerprint:'8'.repeat(64),state:'pending',requested_at:now,expires:future}];
// Starts without a person (role unset); setup creates the person that the rest of the suite edits.
overview.person=null;overview.role='unset';
host.api=async(path,body)=>{
 if(body!==undefined&&path==='/api/person'){await pause(25);if(pcRefuse.setup){pcRefuse.setup--;throw Error('Synthetic setup refused; no person made');}me.label=body.label;overview.person=me;overview.role='person';emit();return{person:clone(me),note:'Fixture person ready'};}
 if(body!==undefined&&path==='/api/person/label'){await pause(25);if(pcRefuse.label){pcRefuse.label--;throw Error('Synthetic name refused; label unchanged');}me.label=body.label;emit();return clone(me);}
 if(body!==undefined&&path==='/api/person/picture'){await pause(25);if(pcRefuse.picture){pcRefuse.picture--;throw Error(body.png?'Synthetic picture refused; picture unchanged':'Synthetic removal refused; picture kept');}
  if(pcLag.picture){assert(!body.png,'only removal lags');return{...clone(me),picture:undefined,picture_url:undefined};}
  if(body.png){me.picture='fixture-new';me.picture_url=pcPicture(new Blob([Uint8Array.from(atob(body.png),c=>c.charCodeAt(0))],{type:'image/png'}));}else{delete me.picture;delete me.picture_url;}emit();return clone(me);}
 if(body!==undefined&&path==='/api/device/service'){await pause(25);assert(pcRefuse.service,'service role must only be refused in this suite');pcRefuse.service--;throw Error('Synthetic service choice refused; still unset');}
 // Lag: the server answers before its next overview shows the change (no push), as a late-landing save does.
 if(body!==undefined&&path==='/api/device/remove'){await pause(25);if(pcRefuse.remove){pcRefuse.remove--;throw Error('Synthetic removal refused; device kept');}assert(body.address==='fixture/phone'&&pcLag.remove,'exact lagging device removal');return{note:'Fixture device removal stored'};}
 if(body!==undefined&&path==='/api/device/decide'&&pcRefuse.decide){await pause(25);pcRefuse.decide--;throw Error('Synthetic approval refused; still waiting');}
 if(body!==undefined&&path==='/api/device/link'&&pcRefuse.link){await pause(25);pcRefuse.link--;throw Object.assign(Error('Synthetic link refused: no new devices right now'),{status:409});}
 return pcAPI(path,body);
};

// --- actions ---
// Settings.profile.tsx choices the qualified profile suite leaves out: person setup refusal/check/edit/retry,
// the service choice review, name refusal/edit/retry,
// late-landing name check, picture editor save refusal/retry, picture removal refusal/retry/check,
// request details, approval refusal/retry, device removal refusal/retry/check and device-link refusal/retry. Input feedback and confirmed result are separate predicates.
const pcWrites=path=>reports.apiCalls.filter(c=>c.method==='write'&&c.path===path),pcRunning=path=>{const c=pcWrites(path).at(-1);return !!c&&c.result===undefined;};
const pcAlert=(text,box=scope())=>[...box.querySelectorAll('[role="alert"]')].find(el=>onScreen(el)&&el.textContent.includes(text));
const pcClosing=d=>()=>!!d&&(d.hasAttribute('data-ending-style')||!d.isConnected);
const heading=text=>[...scope().querySelectorAll('h1,h2')].some(h=>onScreen(h)&&h.textContent===text);
const setupField=()=>active('#settings-new-name'),setupButton=()=>control('Set up my person'),setupReview=()=>active('section[aria-label="Person setup"]');
const setups=()=>pcWrites('/api/person').map(c=>c.request.label+':'+c.ok).join();
const settingUp=brief(()=>!!setupReview()&&setupReview().textContent.includes('Setting up your person')&&setupReview().textContent.includes('Fixture Setup Name')&&!control('Retry person setup',setupReview())&&pcRunning('/api/person'));
const refusedSetup=count=>()=>{const r=setupReview(),c=pcWrites('/api/person');return !!r&&r.textContent.includes('Person setup needs review')&&!!pcAlert('Could not confirm setup. Synthetic setup refused; no person made',r)&&c.length===count&&c.at(-1).ok===false&&c.at(-1).request.label==='Fixture Setup Name'&&!overview.person&&control('Retry person setup',r)?.disabled===false&&control('Check setup status',r)?.disabled===false;};
if(!control(/^Your devices/))await tap('settings.enter-'+suite,button('Settings'),()=>!!control(/^Your devices/),'settings section list visible');
// Wide Settings opens on Profile already; the phone list needs the row.
if(!heading('Set up your person'))await tap('profilechoices.setup-open',buttons().find(b=>b.dataset.part==='settings-row'&&b.textContent.includes('Set up your person')),()=>heading('Set up your person'),'exact person setup page visible',()=>heading('Set up your person')&&!!setupField()&&setupButton()?.disabled===true);
if(host.platform==='daemon'){
 await tap('profilechoices.service-review',control('It is a service or bot…'),()=>!!sheet('A service or bot'),'service choice explained before anything changes');
 let pcService=sheet('A service or bot');await tap('profilechoices.service-keep',control('Keep it',pcService),pcClosing(pcService),'review leaves at input; still unset',()=>!sheet('A service or bot')&&overview.role==='unset'&&!reports.apiCalls.some(c=>c.method==='write')&&!!control('It is a service or bot…'));
 await retire();await tap('profilechoices.service-review-again',control('It is a service or bot…'),()=>!!sheet('A service or bot'),'service choice explained again');
 // Success would end the person flow, so only the refused commit runs here.
 pcService=sheet('A service or bot');pcRefuse.service=1;
 await tap('profilechoices.service-refused',control('It is a service or bot',pcService),brief(()=>pcClosing(pcService)()&&control('Saving as a service or bot…')?.disabled===true&&pcRunning('/api/device/service')),'review leaves and the exact choice shows saving at input',
  ()=>!sheet('A service or bot')&&!!pcAlert('Synthetic service choice refused; still unset')&&control('It is a service or bot…')?.disabled===false&&overview.role==='unset'&&pcWrites('/api/device/service').map(c=>c.ok).join()==='false');
}
await fill('profilechoices.setup-text',setupField(),'Fixture Setup Name');
pcRefuse.setup=1;await tap('profilechoices.setup-refused',setupButton(),settingUp,'exact setup pending at input',refusedSetup(1));
const pcCheck=()=>control('Checking setup…',setupReview()),pcReads=()=>reports.apiCalls.filter(c=>c.method==='read'&&c.path.startsWith('/api/overview')).length,pcReadsBefore=pcReads();
await tap('profilechoices.setup-check',control('Check setup status',setupReview()),brief(()=>pcCheck()?.disabled===true&&control('Retry person setup',setupReview())?.disabled===true),'exact check pending at input; retry held',
 ()=>!pcCheck()&&pcReads()>pcReadsBefore&&refusedSetup(1)());
await tap('profilechoices.setup-edit-again',control('Edit setup name',setupReview()),()=>!setupReview()&&setupField()?.value==='Fixture Setup Name','form returns with the exact refused name',
 ()=>!setupReview()&&setupField()?.value==='Fixture Setup Name'&&setupButton()?.disabled===false&&setups()==='Fixture Setup Name:false');
pcRefuse.setup=1;await tap('profilechoices.setup-refused-again',setupButton(),settingUp,'exact setup pending again at input',refusedSetup(2));
await tap('profilechoices.setup-retry',control('Retry person setup',setupReview()),settingUp,'retry clears the refusal and shows the same exact name pending',
 ()=>heading('Profile')&&!setupReview()&&active('#settings-name')?.value==='Fixture Setup Name'&&overview.person===me&&setups()==='Fixture Setup Name:false,Fixture Setup Name:false,Fixture Setup Name:true');
const pcOriginal=me.label,nameField=()=>active('#settings-name'),nameSave=()=>nameField()?.closest('form')?.querySelector('button[type="submit"]'),review=()=>active('section[aria-label="Name change"]');
const labels=()=>pcWrites('/api/person/label').map(c=>c.request.label+':'+c.ok).join();
const saving=label=>brief(()=>!!review()&&review().textContent.includes('Saving your name')&&review().textContent.includes(label)&&!control('Retry name change',review())&&pcRunning('/api/person/label'));
const refusedName=(label,count)=>()=>{const r=review(),c=pcWrites('/api/person/label');return !!r&&r.textContent.includes('Name change needs review')&&r.textContent.includes(label)&&!!pcAlert('Could not confirm this name. Synthetic name refused; label unchanged',r)&&r.textContent.includes('Current name: '+pcOriginal)&&c.length===count&&c.at(-1).ok===false&&c.at(-1).request.label===label&&me.label===pcOriginal&&control('Retry name change',r)?.disabled===false;};
// Setup leaves this same page showing the new person's Profile card.
await fill('profilechoices.name-text',nameField(),'Fixture Refused Name');
await until(()=>nameSave()&&label(nameSave())==='Save'&&!nameSave().disabled,'exact profile Save ready');
pcRefuse.label=1;await tap('profilechoices.name-refused',nameSave(),saving('Fixture Refused Name'),'exact name pending at input',refusedName('Fixture Refused Name',1));
await tap('profilechoices.name-edit-again',control('Edit name again',review()),()=>!review()&&nameField()?.value==='Fixture Refused Name','form returns with the exact refused name',
 ()=>!review()&&nameField()?.value==='Fixture Refused Name'&&!!nameSave()&&labels()==='Fixture Refused Name:false'&&me.label===pcOriginal);
await fill('profilechoices.name-text-again',nameField(),'Fixture Retry Name');
pcRefuse.label=1;await tap('profilechoices.name-refused-again',nameSave(),saving('Fixture Retry Name'),'exact edited name pending at input',refusedName('Fixture Retry Name',2));
await tap('profilechoices.name-retry',control('Retry name change',review()),saving('Fixture Retry Name'),'retry clears the refusal and shows the same exact name pending',
 ()=>!review()&&me.label==='Fixture Retry Name'&&nameField()?.value==='Fixture Retry Name'&&!nameSave()&&labels()==='Fixture Refused Name:false,Fixture Retry Name:false,Fixture Retry Name:true');
await fill('profilechoices.name-text-late',nameField(),'Fixture Late Name');
pcRefuse.label=1;await tap('profilechoices.name-refused-late',nameSave(),saving('Fixture Late Name'),'exact late name pending at input',
 ()=>{const r=review();return !!r&&r.textContent.includes('Name change needs review')&&r.textContent.includes('Current name: Fixture Retry Name')&&control('Check name status',r)?.disabled===false&&pcWrites('/api/person/label').at(-1).ok===false&&me.label==='Fixture Retry Name';});
// The refused save lands on the server afterwards without a push; Check name status reads it, with no second write.
me.label='Fixture Late Name';
await tap('profilechoices.name-check',control('Check name status',review()),()=>!review()&&nameField()?.value==='Fixture Late Name','current server name read: review leaves, form shows it',
 ()=>!review()&&nameField()?.value==='Fixture Late Name'&&!nameSave()&&labels().split(',').length===4);
// The picture editor is a native modal dialog: its own text and buttons are the feedback, not the page behind it.
const editor=()=>active('dialog[aria-label="Your profile picture"][open]'),pictureStatus=()=>[...scope().querySelectorAll('[role="status"]')].find(e=>onScreen(e)&&/^(Saving|Removing) picture…$|^Picture change saved/.test(e.textContent));
const pictures=()=>pcWrites('/api/person/picture').map(c=>(c.request.png?'save':'remove')+':'+c.ok).join();
await tap('profilechoices.picture-choose',control('Choose picture'),()=>!!editor(),'picture editor open',()=>!!editor()&&!!editor().querySelector('canvas[aria-label="Picture crop preview"]')&&control('Save picture',editor())?.disabled===false&&!pictures());
const level=editor().querySelector('output[aria-label="Zoom level"]'),originalLevel=level.textContent;
await tap('profilechoices.zoom-in',control('Zoom in',editor()),()=>level.textContent!==originalLevel&&!control('Zoom out',editor()).disabled,'profile crop magnified');
await tap('profilechoices.zoom-out',control('Zoom out',editor()),()=>level.textContent===originalLevel&&control('Zoom out',editor()).disabled,'profile crop restored at minimum zoom');
const savingPicture=brief(()=>!!editor()&&editor().querySelector('[role="alert"]')?.textContent==='Saving…'&&control('Save picture',editor())?.disabled===true&&control('Cancel',editor())?.disabled===true&&pcRunning('/api/person/picture'));
pcRefuse.picture=1;await tap('profilechoices.picture-save-refused',control('Save picture',editor()),savingPicture,'exact picture save pending inside the open editor',
 ()=>!!editor()&&editor().querySelector('[role="alert"]')?.textContent==='Synthetic picture refused; picture unchanged'&&control('Save picture',editor())?.disabled===false&&control('Cancel',editor())?.disabled===false&&pictures()==='save:false'&&me.picture==='fixture-old');
await tap('profilechoices.picture-save',control('Save picture',editor()),savingPicture,'picture retry pending inside the editor',
 ()=>!editor()&&me.picture==='fixture-new'&&!pictureStatus()&&control('Remove picture')?.disabled===false&&control('Choose picture')?.disabled===false&&pictures()==='save:false,save:true');
const removing=brief(()=>pictureStatus()?.textContent==='Removing picture…'&&!control('Remove picture')&&control('Choose picture')?.disabled===true&&pcRunning('/api/person/picture'));
pcRefuse.picture=1;await tap('profilechoices.picture-remove-refused',control('Remove picture'),removing,'exact removal pending at input',
 ()=>!pictureStatus()&&control('Remove picture')?.disabled===false&&!!pcAlert('Synthetic removal refused; picture kept')&&me.picture==='fixture-new'&&pictures()==='save:false,save:true,remove:false');
pcLag.picture=true;await tap('profilechoices.picture-remove',control('Remove picture'),removing,'removal retry pending at input',
 ()=>pictureStatus()?.textContent==='Picture change saved; checking current state…'&&!!control('Check picture status')&&visibleText('Picture removed.')&&me.picture==='fixture-new'&&pictures()==='save:false,save:true,remove:false,remove:true');
// The saved removal reaches the server's overview later without a push; Check picture status reads it.
pcLag.picture=false;delete me.picture;delete me.picture_url;URL.revokeObjectURL(pcURL);
await tap('profilechoices.picture-check',control('Check picture status'),()=>!pictureStatus()&&!control('Check picture status')&&!control('Remove picture'),'current picture state read: saved notice and Remove leave',
 ()=>!pictureStatus()&&!control('Remove picture')&&control('Choose picture')?.disabled===false&&pcWrites('/api/person/picture').length===4);
await settings('Your devices');
const req=()=>active('section[aria-label="New device Fixture incoming phone"]'),approving=brief(()=>visibleText('Approving Fixture incoming phone…')&&pcRunning('/api/device/decide'));
const decisions=()=>pcWrites('/api/device/decide').map(c=>c.request.id+':'+c.request.accept+':'+c.ok).join();
const rd=control('Details',req());await tap('profilechoices.request-details',rd,()=>rd.getAttribute('aria-expanded')==='true','exact request details expanded',
 ()=>rd.getAttribute('aria-expanded')==='true'&&[...req().querySelectorAll('*')].some(e=>!e.children.length&&e.textContent==='8'.repeat(64)&&onScreen(e)));
pcRefuse.decide=1;await tap('profilechoices.device-approve-refused',control('Yes, it’s mine',req()),approving,'exact approval pending at input',
 ()=>!visibleText('Approving Fixture incoming phone…')&&!!pcAlert('Synthetic approval refused; still waiting')&&control('Yes, it’s mine',req())?.disabled===false&&decisions()===pcLink+':true:false'&&overview.links.length===1);
await tap('profilechoices.device-approve',control('Yes, it’s mine',req()),approving,'approval retry pending at input',
 ()=>!req()&&!visibleText('Approving Fixture incoming phone…')&&visibleText('Fixture device decision stored')&&overview.links.length===0&&decisions()===pcLink+':true:false,'+pcLink+':true:true');
const rmSheet=()=>sheet('Remove Fixture phone?'),rmRow=()=>active('[role="status"][aria-label="Removing Fixture phone"]'),removals=()=>pcWrites('/api/device/remove').map(c=>c.request.address+':'+c.ok).join();
const rmPending=brief(()=>!rmSheet()&&rmRow()?.textContent.includes('Removing Fixture phone…')&&pcRunning('/api/device/remove'));
await tap('profilechoices.remove-review',control('Remove Fixture phone'),()=>!!rmSheet(),'exact removal reviewed');
pcRefuse.remove=1;await tap('profilechoices.remove-refused',control('Remove Fixture phone',rmSheet()),rmPending,'sheet leaves and the exact device shows removing at input',
 ()=>!rmRow()&&!!control('Remove Fixture phone')&&!!pcAlert('Synthetic removal refused; device kept')&&me.devices.length===2&&removals()==='fixture/phone:false');
await retire();await tap('profilechoices.remove-review-again',control('Remove Fixture phone'),()=>!!rmSheet(),'exact removal reviewed again');
pcLag.remove=true;await tap('profilechoices.remove',control('Remove Fixture phone',rmSheet()),rmPending,'removal retry pending at input',
 ()=>rmRow()?.textContent.includes('Removal saved; checking current device state…')&&!!control('Check removal status',rmRow())&&me.devices.length===2&&removals()==='fixture/phone:false,fixture/phone:true');
// The stored removal reaches the server's roster later without a push; Check removal status reads it.
pcLag.remove=false;me.devices=me.devices.filter(d=>d.address!=='fixture/phone');
await tap('profilechoices.remove-check',control('Check removal status',rmRow()),()=>!rmRow()&&!control('Remove Fixture phone'),'current roster read: the exact device row leaves',
 ()=>!rmRow()&&!control('Remove Fixture phone')&&[...scope().querySelectorAll('*')].some(e=>!e.children.length&&e.textContent==='1 device'&&onScreen(e))&&pcWrites('/api/device/remove').length===2);
const addSheet=()=>sheet('Add a device'),links=()=>pcWrites('/api/device/link').map(c=>c.ok).join();
pcRefuse.link=1;await tap('profilechoices.link-refused',control('Add a device'),()=>!!addSheet(),'device-link sheet open at input',
 ()=>!!addSheet()&&!!pcAlert('Synthetic link refused: no new devices right now',addSheet())&&!!control('Try again',addSheet())&&!active('code[aria-label="Link"]')&&links()==='false');
await tap('profilechoices.link-retry',control('Try again',addSheet()),brief(()=>!!addSheet()&&!pcAlert('Synthetic link refused',addSheet())&&!control('Try again',addSheet())&&visibleText('Making a one-use link…')),'retry clears the refusal and shows the new attempt',
 ()=>!!active('code[aria-label="Link"]',addSheet())&&!control('Try again',addSheet())&&links()==='false,true');
let pcSheet=addSheet();await tap('profilechoices.link-done',control('Done',pcSheet),pcClosing(pcSheet),'sheet leaves at input',()=>!pcSheet.isConnected||!addSheet());
// Wide Settings started on Profile; its row is tapped here so both widths cover it.
if(innerWidth>=1024){const row=buttons().find(b=>b.dataset.part==='settings-row'&&b.textContent.includes('Fixture Late Name'));await tap('profilechoices.profile-row',row,()=>heading('Profile')&&row.getAttribute('aria-current')==='page','exact Profile page and selected row',()=>heading('Profile')&&nameField()?.value==='Fixture Late Name');}
assert(reports.apiCalls.every(c=>c.method!=='write'||c.result!==undefined),'profilechoices: every synthetic write finished');
