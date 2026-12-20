const linkTopic='1'.repeat(32), linkWriter='own-key';
const resourceLink=(name,path)=>({name,url:'https://fixture.invalid/'+path});
const drive=resourceLink('Group drive','drive'), repo=resourceLink('Repo','repo');
const only=resourceLink('A only','a-only'), peerRunbook=resourceLink('Peer runbook','peer');
view.kind=overview.dms[0].kind='group';
view.title=overview.dms[0].title='Vitalii resource links';
view.topics=[{id:linkTopic,conv:view.id,title:'Listing images',renamed:true,state:'active',last:'Listing images message',last_at:now,count:1,unread:0}];
view.messages.push({...view.messages[0],id:'d'.repeat(32),lid:'d'.repeat(32),topic:linkTopic,body:'Listing images message'});
const resources=view.resources={links:[drive],topics:{[linkTopic]:[repo,only]},topic_meta:{[linkTopic]:{rev:2,writer:linkWriter}},rev:3,writer:linkWriter};
const linkBaseAPI=host.api;
let refuseLinkSave=false,holdLinkRead=false,linkReadStarted=false,releaseLinkRead;
const linkGate=new Promise(resolve=>{releaseLinkRead=resolve;});
host.api=async(path,body)=>{
 if(holdLinkRead&&path.startsWith('/api/dm?')){linkReadStarted=true;await linkGate;}
 if(path!=='/api/dm/resources')return linkBaseAPI(path,body);
 assert(body.conv===view.id&&(!body.topic||body.topic===linkTopic),'exact link destination');
 if(!writeDelay)await pause(65);
 const meta=body.topic?resources.topic_meta[body.topic]:resources;
 if(refuseLinkSave){refuseLinkSave=false;throw Error('Synthetic link save refusal');}
 if(body.rev!==meta.rev||body.writer!==meta.writer)throw Object.assign(Error('Resources changed'),{status:409});
 if(body.topic)resources.topics[body.topic]=clone(body.links);
 else resources.links=clone(body.links);
 meta.rev++;
 return clone(resources);
};

// --- actions ---
const id=step=>'linkchoices.'+step;
const links=()=>sheet('Links')||sheet('Group links');
const key=name=>links()&&control(name,links());
const btn=(step,name,feedback,description,complete)=>tap(id(step),key(name),feedback,description,complete);
const names=()=>[...(links()?.querySelectorAll('fieldset input:not([type])')||[])];
const urls=()=>[...(links()?.querySelectorAll('fieldset input[type=url]')||[])];
const radio=scope=>links()?.querySelectorAll('input[name=link-scope]')[scope];
const anchor=link=>[...(links()?.querySelectorAll('a')||[])].find(a=>a.href===link.url&&a.firstChild?.textContent===link.name&&shown(a));
const inSection=(link,section)=>anchor(link)?.closest('section')?.getAttribute('aria-label')===section;
const open=async(step,title,check)=>tap(id(step),control('Links'),()=>!!sheet(title)&&check(),'exact links for '+title);
const edit=(step,check)=>btn(step,'Edit links',check,'editor shows the exact scoped links');
const close=(step,title)=>closeSheet(id(step),title);
const writes=()=>reports.apiCalls.filter(c=>c.path==='/api/dm/resources');
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const result=(count,ok,topic,base,expected)=>{const calls=writes(),c=calls.at(-1);return calls.length===count&&c.ok===ok&&c.request.conv===view.id&&(c.request.topic||'')===topic&&c.request.rev===base&&c.request.writer===linkWriter&&same(c.request.links,expected);};
const alertHas=message=>[...(links()?.querySelectorAll('[role=alert]')||[])].some(a=>shown(a)&&a.textContent.includes(message));
const pending=link=>brief(()=>!!anchor(link)&&!names().length&&[...links().querySelectorAll('[role=status]')].some(s=>shown(s)&&s.textContent==='Saving…')&&writes().at(-1)?.result===undefined);

await chat();
await open('main-open','Group links',()=>!!anchor(drive)&&!anchor(repo));
await edit('main-edit',()=>names()[0]?.value===drive.name&&!radio(0));
await btn('cancel','Cancel edit',()=>!names().length&&!!anchor(drive),'original group link returns',()=>!!anchor(drive)&&writes().length===0);
await close('main-close','Group links');

const topicChip=()=>active('[data-part="topic-bar"] [data-topic="'+linkTopic+'"]');
await tap(id('topic'),topicChip(),()=>topicChip()?.getAttribute('aria-current')==='true','Listing images selected',()=>visibleText('Listing images message'));
await open('topic-open','Links',()=>inSection(repo,'This topic’s links')&&inSection(drive,'Whole group links'));
await edit('topic-edit',()=>radio(0)?.checked&&names()[1]?.value===only.name);
await tap(id('whole-group'),radio(1),()=>radio(1)?.checked&&names().length===1&&names()[0].value===drive.name,'exact group draft replaces the topic draft');
await tap(id('topic-only'),radio(0),()=>radio(0)?.checked&&names()[1]?.value===only.name,'exact topic draft returns');
await btn('remove','Remove link 2',()=>names().length===1&&names()[0].value===repo.name&&radio(1)?.disabled,'only A only is removed; scope switch is unavailable');
await btn('add','Add link',()=>names().length===2&&names()[1].value===''&&urls()[1].value==='','a blank replacement row appears');
const spec=resourceLink('Spec','spec'), topicDraft=[repo,spec];
await fill(id('name'),names()[1],spec.name,()=>names()[1]?.value===spec.name&&urls()[1].value==='','name changes in the replacement row');
await btn('invalid','Save topic links',()=>alertHas('Use a full http:// or https:// URL'),'blank URL refused in the editor',()=>alertHas('Use a full http:// or https:// URL')&&names()[1]?.value===spec.name&&writes().length===0);
await fill(id('url'),urls()[1],spec.url,()=>urls()[1]?.value===spec.url&&names()[1].value===spec.name,'URL changes in the exact replacement row');
refuseLinkSave=true;
await btn('topic-refused','Save topic links',pending(spec),'replacement visible while the topic save is pending',
 ()=>result(1,false,linkTopic,2,topicDraft)&&inSection(only,'This topic’s links')&&!anchor(spec)&&alertHas('Synthetic link save refusal'));
holdLinkRead=true;
await btn('retry','Retry',pending(spec),'same replacement returns while retry is pending',
 ()=>result(2,true,linkTopic,2,topicDraft)&&inSection(spec,'This topic’s links')&&!anchor(only)&&!key('Retry')&&same(resources.topics[linkTopic],topicDraft));

await until(()=>linkReadStarted,'confirmed save refresh started');
await edit('group-edit',()=>radio(0)?.checked&&names()[1]?.value===spec.name);
holdLinkRead=false;releaseLinkRead();
await tap(id('group-scope'),radio(1),()=>radio(1)?.checked&&names()[0]?.value===drive.name,'group draft selects the group revision');
const calendar=resourceLink('Calendar','calendar');
await fill(id('group-name'),names()[0],calendar.name);
await fill(id('group-url'),urls()[0],calendar.url);
await btn('group-save','Save group links',pending(calendar),'group replacement visible while saving',
 ()=>result(3,true,'',3,[calendar])&&inSection(calendar,'Whole group links')&&inSection(spec,'This topic’s links')&&!anchor(drive));

await edit('stale-edit',()=>radio(0)?.checked&&names()[1]?.value===spec.name);
await btn('stale-remove','Remove link 2',()=>names().length===1&&names()[0].value===repo.name,'Spec leaves only the draft');
resources.topics[linkTopic]=[repo,peerRunbook];
Object.assign(resources.topic_meta[linkTopic],{rev:4,writer:'peer-key'});
emit();
await until(()=>visibleText('The links changed while you were editing.'),'peer revision reaches the open draft');
await btn('stale-save','Save topic links',pending(repo),'stale draft shown only while pending',
 ()=>result(4,false,linkTopic,3,[repo])&&inSection(peerRunbook,'This topic’s links')&&alertHas('Resources changed'));
await btn('recover-draft','Edit draft',()=>names().length===1&&names()[0].value===repo.name&&!!key('Discard draft and load latest links'),'original stale draft returns with a reload choice');
await btn('reload','Discard draft and load latest links',()=>names()[1]?.value===peerRunbook.name&&!key('Discard draft and load latest links'),'latest peer revision replaces the stale draft');
await btn('peer-cancel','Cancel edit',()=>inSection(peerRunbook,'This topic’s links')&&!names().length,'peer link returns without another write',()=>inSection(peerRunbook,'This topic’s links')&&writes().length===4);
await close('topic-close','Links');
const mainChip=()=>control(/^Main(?: flow)?$/,active('[data-part="topic-bar"]'));
await tap(id('return-main'),mainChip(),()=>mainChip()?.getAttribute('aria-pressed')==='true','Main selected again');
await open('return-links','Group links',()=>!!anchor(calendar)&&!anchor(peerRunbook));
await edit('discard-edit',()=>names()[0]?.value===calendar.name);
await fill(id('discard-name'),names()[0],'Draft calendar');
const draftCalendar={...calendar,name:'Draft calendar'};
refuseLinkSave=true;
await btn('discard-refused','Save group links',pending(draftCalendar),'renamed group link shown while pending',
 ()=>result(5,false,'',4,[draftCalendar])&&!!anchor(calendar)&&!anchor(draftCalendar)&&!!key('Discard'));
await btn('discard','Discard',()=>!key('Discard')&&!!anchor(calendar),'refusal clears and the confirmed group link stays',()=>!key('Retry')&&!!anchor(calendar)&&writes().length===5);
const returned=links();
await tap(id('footer-close'),[...returned.querySelectorAll('button')].find(b=>b.textContent.trim()==='Close'),
 ()=>returned.hasAttribute('data-ending-style')||!returned.isConnected,'footer closes the returned group sheet',()=>!returned.isConnected);
await retire();
view.frozen='Synthetic read-only group';
emit();
await until(()=>visibleText('Synthetic read-only group'),'frozen group projection');
await open('frozen-open','Group links',()=>!!anchor(calendar)&&!key('Edit links'));
await close('frozen-close','Group links');
