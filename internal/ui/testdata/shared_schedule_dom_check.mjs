import assert from 'node:assert/strict';
import {mountSchedule} from '../skins/shared/schedule.mjs';
import {scheduleSaves} from '../skins/shared/schedule-saves.mjs';
import {captureSchedule} from '../skins/shared/schedule-model.mjs';

// Same supplied-ownerDocument harness convention as shared_video_file_check.
class Events {
 listeners=new Map();
 addEventListener(k,f){const set=this.listeners.get(k)||new Set();set.add(f);this.listeners.set(k,set);}
 removeEventListener(k,f){this.listeners.get(k)?.delete(f);}
 fire(k,extra={}){const e={type:k,target:this,currentTarget:this,preventDefault(){this.defaultPrevented=true;},...extra};this['on'+k]?.(e);for(const f of [...(this.listeners.get(k)||[])])f(e);return e;}
}
class Element extends Events {
 constructor(tag,doc){super();this.tagName=tag.toUpperCase();this.ownerDocument=doc;this.children=[];this.attributes=new Map();this.style={};this.textContent='';this.disabled=false;this.value='';this.open=false;}
 get isConnected(){return this.connected??this.parentNode?.isConnected??false;}
 append(...nodes){for(const n of nodes){n.remove();n.parentNode=this;this.children.push(n);}}
 replaceChildren(...nodes){for(const n of [...this.children])n.remove();this.append(...nodes);}
 remove(){if(this.parentNode){this.parentNode.children=this.parentNode.children.filter(n=>n!==this);this.parentNode=null;}}
 setAttribute(k,v){this.attributes.set(k,String(v));}
 getAttribute(k){return this.attributes.get(k)??null;}
 querySelector(s){return all(this).find(n=>n.getAttribute?.(s.slice(1,-1))!=null)||null;}
 click(){if(!this.disabled)this.fire('click');}
 showModal(){assert(this.isConnected);this.open=true;this.modalCalls=(this.modalCalls||0)+1;}
 close(){this.open=false;this.fire('close');}
}
const all=n=>[n,...n.children.flatMap(all)],words=n=>[n.textContent,...n.children.map(words)].join(' ');
const visible=n=>!n.hidden&&(!n.parentNode||visible(n.parentNode));
const visibleArticles=f=>all(f.root).filter(n=>n.tagName==='ARTICLE'&&visible(n));
const tick=async()=>{for(let i=0;i<10;i++)await new Promise(r=>setImmediate(r));};
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return{promise,resolve,reject};};
const saved=new Map();let denied=false;
globalThis.localStorage={getItem:k=>saved.get(k)||null,setItem:(k,v)=>{if(denied)throw Error('denied');saved.set(k,v);},removeItem:k=>{if(denied)throw Error('denied');saved.delete(k);}};
const conv='a'.repeat(64),other='b'.repeat(64);let serial=0,checks=0;
function fixture(options={}){
 const doc=new Events(),win=new Events();win.crypto=globalThis.crypto;doc.defaultView=win;doc.createElement=tag=>new Element(tag,doc);
 const root=doc.createElement('section');root.connected=true;const sentinel=doc.createElement('p');sentinel.textContent='Entry-owned';root.append(sentinel);
 const file=options.file||new File(['original actual bytes'],'draft.txt');
 const original={text:'[@Casey](agentnet:person/abc) captured encoded body',topic:'topic',replyTo:'reply',files:options.noFiles?[]:[{key:'one',name:file.name,size:file.size,file}]};
 const drafts=options.drafts||new Map([[conv,original],[other,{text:'other chat kept',files:[]}]]),state=options.state||{};
 const id=options.id||'dom-'+(++serial),calls=[],stages=[],discards=[],clears=[],blocks=[],pushes=new Set(),handles=new Map(),rows=options.rows||new Map(),canonical=new Map();let captures=0,off=0,current=true,lose=options.lose,lookup404=false,conflict=false,audience={persons:['approved-person'],pids:[],author_pid:'author'};
 const ctx={supported:true,conv,ordinary:true,...options.context};
 const host=options.host||{platform:options.platform||'daemon',workspace:{id,handle:'h'},workspaces:{state:()=>state}};
 host.stage=async actual=>{
  stages.push(actual);if(options.stage)return options.stage(actual,stages.length);
  const h=options.opaque?{workspace:id,name:actual.name,size:actual.size,arrayBuffer:()=>actual.arrayBuffer()}:'stage-'+stages.length;handles.set(h,actual);return h;
 };
 host.api=async(path,body)=>{
  calls.push({path,body});const url=new URL(path,'https://owned.invalid');
  if(url.pathname==='/api/schedule/audience')return options.audience?options.audience():structuredClone(audience);
  if(url.pathname==='/api/upload/discard'){discards.push(body.ids);for(const h of body.ids)handles.delete(h);return{};}
  if(url.pathname==='/api/schedules'){
   if(url.searchParams.has('id')){if(lookup404)throw Error('404 PRIVATE');const row=rows.get(url.searchParams.get('id'));if(!row)throw Error('404');options.look?.(row);return structuredClone(row);}
   return options.list?options.list():structuredClone([...rows.values()]);
  }
  if(url.pathname==='/api/schedule/create'){
   if(options.create)return options.create(body);
   const files=[];for(const h of body.files||[]){const actual=handles.get(h);assert(actual,'single-use actual staged handle');handles.delete(h);files.push({name:actual.name,size:actual.size,bytes:[...new Uint8Array(await actual.arrayBuffer())]});}
   const signature=JSON.stringify({...body,files});if(canonical.has(body.id))assert.equal(signature,canonical.get(body.id),'same-ID payload/file bytes and audience stay immutable');
   else{canonical.set(body.id,signature);rows.set(body.id,{...body,rev:1,state:'pending',files:files.map(f=>({name:f.name,size:f.size,sha256:'descriptor-not-proof'}))});}
   if(lose){lose=false;throw Error('lost PRIVATE response');}return structuredClone(rows.get(body.id));
  }
  if(['/api/schedule/edit','/api/schedule/cancel','/api/schedule/send_now'].includes(url.pathname)){
   if(options.holdAction)await options.holdAction;
   const row=rows.get(body.id);assert(row);assert.equal(body.rev,row.rev);
   if(conflict){conflict=false;row.rev++;throw Error('PRIVATE remote revision');}
   if(url.pathname.endsWith('/edit'))Object.assign(row,body);
   else if(url.pathname.endsWith('/cancel')){row.state='cancelled';options.cancel?.(row);}else Object.assign(row,{state:'sent',detail:''}); // a sent row's detail is the host's words
   row.rev++;return structuredClone(row);
  }
  throw Error('UNAUTHORIZED ROUTE '+path);
 };
 const controller=mountSchedule({root,host,...(options.outbox&&{outboxRoot:root,...options.outbox}),owner:options.owner||'skin.a',context:()=>ctx,capture:c=>{assert.equal(c,ctx.conv);captures++;const d=drafts.get(c)||{text:'',files:[]};return {body:d.text,draft:d,...(options.asks&&{asks:options.asks})};},agentText:id=>'Agent '+id[0].toUpperCase(),getDraft:c=>drafts.get(c)||{text:'',files:[]},setDraft:(c,d)=>{clears.push({conv:c,draft:d});drafts.set(c,d);options.onSetDraft?.();},audienceText:a=>[...(a.persons||[]),...(a.pids||[])].join(', ')||'No recipients',topicText:id=>id==='topic'?'Invoice review':'Named topic',subscribe:f=>{pushes.add(f);return()=>{off++;pushes.delete(f);};},isCurrent:()=>current,onBlockingChange:b=>blocks.push(b)});
 const button=(name,within=root)=>{const b=all(within).find(n=>n.tagName==='BUTTON'&&(n.textContent===name||n.getAttribute('aria-label')===name));assert(b,'missing button '+name+' in '+words(within));return b;};
 const click=async name=>{
  if(!all(root).some(n=>n.tagName==='BUTTON'&&n.textContent===name)&&(name==='Schedule message'||name==='Scheduled messages')){
   await (name==='Schedule message'?controller.openCreate():controller.openList());await tick();return;
  }
  const b=button(name);assert(!b.disabled,name+' disabled');b.click();await tick();
 };
 const input=(label,value)=>{const n=all(root).find(n=>['INPUT','TEXTAREA'].includes(n.tagName)&&n.getAttribute('aria-label')===label);assert(n,'missing field '+label);if(value!==undefined){n.value=value;n.fire('input');}return n;};
 const stop=()=>{controller.destroy();controller.destroy();assert.deepEqual(root.children,[sentinel]);assert.equal(off,1);assert.equal(pushes.size,0);assert.equal([...doc.listeners.values(),...win.listeners.values()].reduce((n,s)=>n+s.size,0),0);};
 return{root,doc,win,file,original,drafts,state,host,controller,calls,stages,discards,clears,blocks,rows,ctx,button,click,input,stop,push:()=>{for(const f of pushes)f();},setAudience:a=>{audience=a;},set404:v=>{lookup404=v;},setConflict:()=>{conflict=true;},setCurrent:v=>{current=v;},get captures(){return captures;}};
}
const count=(f,path)=>f.calls.filter(c=>c.path.startsWith(path)).length;
const row=(state='pending',id='1'.repeat(32),rev=1)=>({id,conv,topic:'topic',body:'scheduled text',reply_to:'reply',quote:'reply',due:new Date(Date.now()+3600000).toISOString(),timezone:'UTC',rev,state,audience:{persons:['approved-person'],pids:[]},files:[{name:'kept.txt',size:10,sha256:'not-proof'}],detail:'PRIVATE BACKEND LABEL /local/path'});
const ambient=['window','document','fetch','IntersectionObserver','MutationObserver'];const descriptors=ambient.map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)]);
for(const key of ambient)Object.defineProperty(globalThis,key,{configurable:true,get(){throw Error('ambient '+key+' used');}});
try{
 // A confirmed mutation is newer than the last list, even if the next GET fails.
 for(const change of ['Cancel schedule','Send now','Save schedule changes']){
  const r=row();let offline=false;
  const f=fixture({rows:new Map([[r.id,r]]),outbox:{},list:()=>{if(offline)throw Error('offline');return [structuredClone(r)];}});
  await f.controller.openOutbox();await f.click('View scheduled message: Chat');
  if(change==='Save schedule changes'){await f.click('Edit schedule');f.input('Scheduled message text','kept new text');}
  offline=true;await f.click(change);
  assert(words(f.root).includes('Could not refresh scheduled messages.'));
  if(change==='Save schedule changes'){
   assert(words(f.root).includes('kept new text'));await f.click('View scheduled message: Chat');await f.click('Cancel schedule');
   assert.equal(f.calls.find(c=>c.path==='/api/schedule/cancel').body.rev,2);
  }
  assert.equal(visibleArticles(f).length,0,'no stale active row remains');
  f.stop();checks++;
 }
 // An earlier uncertain intent can still be checked or forgotten in a paused chat.
 {
  const f=fixture({lose:true,outbox:{}});await f.controller.openCreate();await f.click('Save schedule');
  f.controller.close();f.ctx.frozen=true;await f.controller.openCreate();
  assert(f.button('Retry same save').disabled);
  await f.click('Check saved state');assert(words(f.root).includes('Saved state found'));
  await f.click('Forget…');await f.click('Forget unconfirmed save');
  assert.equal(count(f,'/api/schedule/create'),1);assert.equal(f.clears.length,0);
  f.stop();checks++;
 }
 // Closing the destination or choosing another tab retires even a request
 // that later succeeds. The action guard belongs to one click, not a chat ID.
 {
  const held=deferred(),attempts=[],record={text:'my draft'};
  const f=fixture({outbox:{
   getDrafts:()=>[{key:conv,title:'Saved chat',text:record.text,record}],
   resumeDraft:async(key,d,current)=>{assert.equal(key,conv);assert.equal(d,record);attempts.push(current);await held.promise;},
   getReminderHistory:()=>[{chat:'Saved chat',deleted:true,title:'Deleted private words',when:'Monday',state:'done'}]
  }});
  await f.controller.openOutbox('drafts');
  await f.click('Resume draft: Saved chat');
  assert(attempts[0]());assert(words(f.root).includes('Opening draft in Saved chat'));
  f.push();await tick();assert(attempts[0]());
  await f.click('Back to Drafts');assert(!attempts[0]());
  await f.click('Resume draft: Saved chat');assert(attempts[1]());
  await f.click('Reminders');assert(!attempts[1]());
  held.resolve();await tick();
  assert(words(f.root).includes('Deleted message'));assert(!words(f.root).includes('Deleted private words'));
  assert.equal(all(f.root).filter(n=>n.tagName==='DETAILS').flatMap(all).filter(n=>n.tagName==='BUTTON').length,0);
  f.stop();checks++;
 }
 for(const [action,label,path]of [['Cancel schedule','Cancelling…','cancel'],['Send now','Preparing to send…','send_now'],['Save schedule changes','Saving changes…','edit']]){
  const r=row(),held=deferred(),f=fixture({rows:new Map([[r.id,r]]),holdAction:held.promise,outbox:{getDrafts:()=>[{title:'Saved chat',text:'kept'}],resumeDraft:async()=>{}}});
  await f.controller.openOutbox();await f.click('View scheduled message: Chat');
  if(path==='edit'){await f.click('Edit schedule');f.input('Scheduled message text','changed');}
  await f.click(action);f.button(action).click();assert(f.button(action).disabled);
  assert(words(f.root).includes(label));assert.equal(count(f,'/api/schedule/'+path),1);assert.equal(r.state,'pending');
  f.push();await tick();assert(words(f.root).includes(label));
  await f.click('Drafts');assert(!f.button('Resume draft: Saved chat').disabled);
  held.resolve();await tick();assert(words(f.root).includes('Saved chat'));assert(!words(f.root).includes(label));f.stop();checks++;
 }
 // A failed load does not prove that the list is empty.
 {
  const r=row();let calls=0;
  const f=fixture({outbox:{},list:()=>{if(!calls++)throw Error('private');return [r];}});
  await f.controller.openOutbox();
  assert(!words(f.root).includes('No scheduled messages pending'));
  await f.click('Try again');assert.equal(calls,2);
  assert(f.button('View scheduled message: Chat'));assert(!words(f.root).includes('could not be loaded'));
  f.stop();checks++;
 }
 // Switching tabs while an audience lookup is pending must not lock the
 // reopened list or show a previous editor's approval.
 {
  const r=row(),held=deferred(),f=fixture({rows:new Map([[r.id,r]]),audience:()=>held.promise,outbox:{}});
  await f.controller.openOutbox();await f.click('View scheduled message: Chat');await f.click('Edit schedule');
  await f.click('Review audience');
  assert(words(f.root).includes('Checking audience…'));
  await f.click('Drafts');await f.click('Scheduled');await f.click('View scheduled message: Chat');await f.click('Edit schedule');
  held.resolve({persons:['previous'],pids:[]});await tick();
  assert(!words(f.root).includes('Confirm reviewed audience'));assert(!f.button('Review audience').disabled);
  f.stop();checks++;
 }
 // Public create API: native modal, explicit local/UTC time and verified ceiling.
 {
  const f=fixture();assert.equal(f.calls.length,0);assert.equal(f.captures,0);assert.deepEqual(f.blocks,[false]);f.push();await tick();assert.equal(f.calls.length,0);
  await f.click('Schedule message');const dialog=all(f.root).find(n=>n.tagName==='DIALOG');assert(dialog.open);assert.equal(dialog.modalCalls,1);assert.equal(f.input('Send date').type,'date');assert.equal(f.input('Send time').type,'time');assert.match(words(f.root),/UTC[+−]\d\d:\d\d/);assert(words(f.root).includes('approved-person'));assert.equal(count(f,'/api/schedule/create'),0);
  f.input('Send date','2000-01-01');f.input('Send time','00:00');await f.click('Save schedule');assert.equal(count(f,'/api/schedule/create'),0);assert(words(f.root).includes('future'));assert.equal(f.drafts.get(conv),f.original);
  f.controller.close();assert(!dialog.isConnected);assert(!dialog.open);f.push();await tick();assert.equal(count(f,'/api/schedules?'),0);f.stop();checks++;
 }
 // The actual lost-response path re-stages the SAME File, ID, encoded text,
 // reply/quote and approved audience, preserving newer typing and attachments.
 for(const opaque of [false,true]){
  const f=fixture({lose:true,opaque});await f.click('Schedule message');await f.click('Save schedule');assert.equal(f.rows.size,1);assert.equal(f.clears.length,0);assert(f.controller.blocking);assert(words(f.root).includes('Unconfirmed save'));assert(!words(f.root).includes('PRIVATE'));assert.equal(count(f,'/api/schedules?'),0,'no automatic GET');
  const first=f.calls.find(c=>c.path==='/api/schedule/create').body,extra=new File(['new'],'new.txt');
  f.drafts.set(conv,{...f.original,text:'new typing stays',replyTo:'new reply',files:[...f.original.files,{key:'two',name:extra.name,size:extra.size,file:extra}]});f.setAudience({persons:['newly-added'],pids:[]});
  await f.click('Check saved state');assert.equal(f.clears.length,0);assert(f.controller.blocking);assert(words(f.root).includes('lookup alone cannot verify'));
  await f.click('Retry same save');const posts=f.calls.filter(c=>c.path==='/api/schedule/create');assert.equal(posts.length,2);assert.equal(posts[0].body.id,posts[1].body.id);assert.notEqual(posts[0].body.files[0],posts[1].body.files[0]);assert.deepEqual(f.stages,[f.file,f.file]);assert.deepEqual(posts[1].body.audience.persons,['approved-person']);assert.equal(posts[1].body.reply_to,'reply');assert.equal(posts[1].body.quote,'reply');assert.equal(posts[1].body.topic,'topic');assert.equal(posts[1].body.body,first.body);assert.equal(f.rows.size,1);assert.equal(f.clears.length,1);assert.equal(f.drafts.get(conv).text,'new typing stays');assert.equal(f.drafts.get(conv).replyTo,'new reply');assert.deepEqual(f.drafts.get(conv).files.map(x=>x.file),[extra]);assert.equal(f.drafts.get(other).text,'other chat kept');assert.equal(f.controller.blocking,false);assert.deepEqual(f.blocks,[false,true,false]);assert(![...saved.values()].some(v=>v.includes(first.id)));f.stop();checks++;
 }
 // Same-name/size replacement Files and a changed topic never get cleared.
 for(const patch of ['file','topic']){
  const held=deferred(),f=fixture({create:()=>held.promise});await f.click('Schedule message');f.button('Save schedule').click();await tick();const body=f.calls.find(c=>c.path==='/api/schedule/create').body;
  const replacement=new File(['replacement same size'],'draft.txt');const changed=patch==='file'?{...f.original,files:[{...f.original.files[0],file:replacement}]}:{...f.original,topic:'another topic'};f.drafts.set(conv,changed);held.resolve({...row(),id:body.id});await tick();assert.equal(f.clears.length,1);if(patch==='file')assert.equal(f.drafts.get(conv).files[0].file,replacement);else assert.equal(f.drafts.get(conv),changed);f.stop();checks++;
 }
 // One external entry; existing-chat list stays reachable when creation is unavailable.
 for(const context of [{supported:false},{ordinary:false},{followup:true},{frozen:true},{visitor:true},{gone:'The agent left.'},{missing:true},{conv:''}]){
  const f=fixture({context}),listUnavailable=!f.ctx.supported||!f.ctx.conv||!f.ctx.ordinary||!!f.ctx.followup;
  assert.equal(all(f.root).filter(n=>n.tagName==='BUTTON').length,1);
  assert.equal(f.button('Schedule…').disabled,listUnavailable);
  await f.controller.openCreate();assert.equal(f.calls.length,0);
  if(!listUnavailable){await f.click('Schedule…');assert(f.button('Schedule message').disabled);assert(f.button('Schedule message').title);assert(!f.button('Scheduled messages').disabled);assert.equal(count(f,'/api/schedule/audience?'),0);assert.equal(count(f,'/api/schedules?'),1);}
  f.stop();checks++;
 }
 {
  const f=fixture({platform:'android'});assert(!f.button('Schedule…').disabled);await f.click('Schedule…');await f.click('Save schedule');assert.deepEqual(f.stages,[f.file],'the phone gives its file along');assert.equal(count(f,'/api/schedule/create'),1);f.stop();checks++;
  const text=fixture({platform:'android',noFiles:true});await text.click('Schedule…');assert(words(text.root).includes('Messages saved to the server go out on time, even if your devices are off.'));text.stop();checks++;
  const browser=fixture({platform:'browser',noFiles:true});await browser.click('Schedule…');assert(words(browser.root).includes('Messages saved to the server go out on time, even if your devices are off.'));await browser.click('Scheduled messages');assert.equal(count(browser,'/api/schedules?'),1);await browser.click('Schedule message');assert.equal(count(browser,'/api/schedule/audience?'),2);browser.stop();checks++;
 }
 // Empty/whitespace drafts enter the list; file-only drafts still enter creation.
 {
  const empty=fixture({noFiles:true});empty.drafts.set(conv,{text:'  ',files:[]});await empty.click('Schedule…');assert.equal(count(empty,'/api/schedules?'),1);assert.equal(count(empty,'/api/schedule/audience?'),0);assert.equal(empty.captures,0);assert(!empty.button('Schedule message').disabled);empty.stop();checks++;
  const attached=fixture();attached.drafts.set(conv,{...attached.original,text:''});await attached.click('Schedule…');assert.equal(count(attached,'/api/schedule/audience?'),1);assert.equal(count(attached,'/api/schedules?'),0);assert.equal(attached.captures,1);attached.stop();checks++;
 }
 // On Android too, another skin's save with a file is retried with that file.
 {
  const state={},host={platform:'android',workspace:{id:'android-original',handle:'h'},workspaces:{state:()=>state}},file=new File(['original'],'original.txt');
  const attempt=captureSchedule('d'.repeat(32),conv,'old file',{text:'old file',files:[{key:'original',name:file.name,size:file.size,file}]},new Date(Date.now()+3600000).toISOString(),'UTC',{persons:[],pids:[]});
  const ledger=scheduleSaves(host,()=>{},'foreign.skin');ledger.begin(conv,attempt);ledger.settle(conv,attempt.payload.id,'uncertain');ledger.dispose();
  const f=fixture({host,state,noFiles:true});await f.click('Schedule message');assert(!f.button('Retry same save').disabled);await f.click('Retry same save');assert.equal(f.stages.length,1);assert.equal(f.stages[0],file);assert.equal(count(f,'/api/schedule/create'),1);assert.equal(f.controller.blocking,false);f.stop();checks++;
 }
 // Existing cold token makes no request, permits self-reload, but blocks new ID.
 for(const found of [false,true]){
  const ws='cold-dom-'+(++serial),r=row(),key='agentnet.messenger.schedule-save.'+ws;const raw=JSON.stringify({v:1,conv:{[conv]:{id:r.id,conv,files:[{name:'kept.txt',size:10}]}}});saved.set(key,raw);
  const f=fixture({id:ws,rows:found?new Map([[r.id,r]]):undefined});assert.equal(f.calls.length,0);assert.equal(f.controller.blocking,false);await f.click('Schedule message');assert.equal(f.captures,0);assert.equal(count(f,'/api/schedule/audience?'),0);assert(!all(f.root).some(n=>n.textContent==='Save schedule'));
  await f.click('Check saved state');assert.equal(f.clears.length,0);assert.equal(saved.get(key),raw);assert.equal(count(f,'/api/schedule/create'),0);
  if(found){assert(words(f.root).includes('names and sizes do not prove'));await f.click('Keep draft and finish review');assert.equal(f.drafts.get(conv),f.original);assert(!saved.has(key));}
  else{assert(words(f.root).includes('may still be saved'));await f.click('Forget…');assert(words(f.root).includes('It may already be scheduled'));await f.click('Forget unconfirmed save');assert(!saved.has(key));assert.equal(f.clears.length,0);assert.equal(count(f,'/api/schedule/create'),0);}
  f.stop();checks++;
 }
 // GET 404 after an in-memory ambiguous response retains intent, token and ID.
 {
  const f=fixture({lose:true});await f.click('Schedule message');await f.click('Save schedule');const before=saved.get('agentnet.messenger.schedule-save.'+f.host.workspace.id);f.set404(true);await f.click('Check saved state');assert.equal(saved.get('agentnet.messenger.schedule-save.'+f.host.workspace.id),before);assert(f.controller.blocking);assert.equal(f.clears.length,0);assert.equal(count(f,'/api/schedule/create'),1);f.stop();checks++;
 }
 // Denied localStorage keeps originals in memory and exposes the reload guard.
 {
  denied=true;const f=fixture({lose:true});await f.click('Schedule message');await f.click('Save schedule');assert(f.controller.blocking);assert(words(f.root).includes('won’t be remembered'));await f.click('Retry same save');assert.equal(f.clears.length,1);assert.equal(f.controller.blocking,false);f.stop();denied=false;checks++;
 }
 // Revision actions retain scope; only a separately confirmed audience changes it.
 {
  const r=row(),f=fixture({rows:new Map([[r.id,r]])});await f.click('Scheduled messages');assert.equal(count(f,'/api/schedule/audience?'),0);await f.click('Edit schedule');f.input('Scheduled message text','edited text');await f.click('Save schedule changes');let edit=f.calls.filter(c=>c.path==='/api/schedule/edit').at(-1).body;assert.equal(edit.rev,1);assert(!('files'in edit));assert(!('audience'in edit));assert.equal(edit.topic,'topic');
  await f.click('Edit schedule');f.setAudience({persons:['approved-person','new-person'],pids:[]});await f.click('Review audience');assert(words(f.root).includes('Confirm reviewed audience'));assert(!words(f.root).includes('New audience explicitly confirmed'));await f.click('Confirm reviewed audience');assert(words(f.root).includes('New audience explicitly confirmed'));await f.click('Save schedule changes');edit=f.calls.filter(c=>c.path==='/api/schedule/edit').at(-1).body;assert.deepEqual(edit.audience.persons,['approved-person','new-person']);assert.equal(edit.rev,2);
  f.setConflict();await f.click('Cancel schedule');assert(words(f.root).includes('revision changed'));assert.equal(f.rows.get(r.id).state,'pending');assert.equal(count(f,'/api/schedule/create'),0);await f.click('Send now');const now=f.calls.find(c=>c.path==='/api/schedule/send_now').body;assert.deepEqual(now,{id:r.id,rev:4});assert.equal(visibleArticles(f).length,0);await f.click('Show history');assert.equal(visibleArticles(f).length,1);assert(words(visibleArticles(f)[0]).includes('Queued to send'));assert(!words(f.root).includes('Delivered'));assert(!words(f.root).includes('PRIVATE'));f.stop();checks++;
 }
 // Ordinary host pushes must not discard a time edit or replace its CAS base.
 {
  const r=row(),f=fixture({rows:new Map([[r.id,r]])});await f.click('Scheduled messages');await f.click('Edit schedule');
  const changed='2030-10-20T14:45';f.input('Reschedule date','2030-10-20');const time=f.input('Reschedule time','14:45');f.input('Scheduled message text','typing during a push');
  f.push();await tick();assert.equal(f.input('Reschedule date').value,'2030-10-20');assert.equal(f.input('Reschedule time'),time,'a push must not replace the focused native input');assert.equal(time.value,'14:45');assert.equal(f.input('Scheduled message text').value,'typing during a push');
  await f.click('Save schedule changes');const edit=f.calls.filter(c=>c.path==='/api/schedule/edit').at(-1).body;
  assert.equal(edit.due,new Date(changed).toISOString());assert.equal(edit.rev,1);assert.equal(edit.body,'typing during a push');assert(!('files'in edit));assert(!('audience'in edit));f.stop();checks++;
 }
 // A genuinely newer record must not silently promote the editor's revision.
 {
  const r=row(),f=fixture({rows:new Map([[r.id,r]])});await f.click('Scheduled messages');await f.click('Edit schedule');f.input('Reschedule date','2030-10-20');f.input('Reschedule time','18:30');
  f.rows.get(r.id).rev=9;f.rows.get(r.id).body='saved elsewhere';f.push();await tick();await f.click('Save schedule changes');
  assert.equal(f.calls.filter(c=>c.path==='/api/schedule/edit').at(-1).body.rev,1);assert.equal(f.rows.get(r.id).body,'saved elsewhere');assert(all(f.root).some(n=>n.getAttribute('role')==='status'));
  await f.click('Edit schedule');await f.click('Keep saved schedule');assert(!all(f.root).some(n=>n.getAttribute('aria-label')==='Reschedule time'));assert(words(f.root).includes('saved elsewhere'));f.stop();checks++;
 }
 // Active-first list, read-only history and unknown states retained; pushes keep disclosure choice.
 {
  const rs=new Map(['sent','cancelled','dispatching','needs_review','pending','future_state'].map((s,i)=>{const r=row(s,(i+1).toString().repeat(32));if(s==='needs_review')r.detail='No device of the other person can receive this message now. Review the schedule.';if(s==='sent')r.detail='';return[r.id,r];})),f=fixture({rows:rs});await f.click('Scheduled messages');
  const articles=visibleArticles(f);assert.equal(articles.length,4);assert.equal(articles[0].getAttribute('aria-label'),'Scheduled message: Preparing to send');assert.equal(all(articles[0]).filter(n=>n.tagName==='BUTTON').length,0);assert.equal(articles[3].getAttribute('aria-label'),'Scheduled message: Unavailable');assert.equal(all(f.root).filter(n=>n.textContent==='Edit schedule').length,2);assert(!words(f.root).includes('PRIVATE'));assert(words(f.root).includes('No device of the other person can receive this message now.'),'stopped row says why (MEL-908)');
  assert.equal(f.button('Show history').textContent,'Show history (2)');assert.equal(f.button('Show history').getAttribute('aria-expanded'),'false');
  for(const article of all(f.root).filter(n=>n.tagName==='ARTICLE')){
   const recipients=all(article).find(n=>n.tagName==='DETAILS');assert(recipients);assert(!recipients.open);assert.equal(recipients.children[0].tagName,'SUMMARY');assert.equal(recipients.children[0].textContent,'Recipients');assert(words(recipients).includes('approved-person'));assert(words(article).includes('kept.txt'));assert(words(article).includes('Invoice review'));assert(!words(article).includes('Topic: topic'));assert(!article.children.some(n=>n.textContent.includes('saved timezone')));
  }
  assert.equal(all(f.root).filter(n=>n.textContent.startsWith('Local timezone: ')).length,1);
  await f.click('Show history');assert.equal(visibleArticles(f).length,6);assert.equal(f.button('Hide history').getAttribute('aria-expanded'),'true');
  const history=all(f.root).find(n=>n.getAttribute('aria-label')==='Schedule history');assert.equal(all(history).filter(n=>n.tagName==='BUTTON').length,0);assert(words(history).includes('Queued to send'));assert(!words(history).includes('Delivered'));
  const before=count(f,'/api/schedules?');f.push();await tick();assert.equal(count(f,'/api/schedules?'),before+1);assert.equal(f.button('Hide history').getAttribute('aria-expanded'),'true');assert.equal(visibleArticles(f).length,6);
  await f.click('Edit schedule');const input=f.input('Reschedule time');await f.click('Hide history');assert.equal(f.input('Reschedule time'),input,'history toggle preserves native edit input');await f.click('Show history');assert.equal(f.input('Reschedule time'),input);await f.click('Keep saved schedule');
  await f.click('Cancel schedule');assert.equal(visibleArticles(f).length,6);assert.equal(f.button('Hide history').textContent,'Hide history (3)');assert.equal(count(f,'/api/schedule/cancel'),1);assert.equal(f.rows.size,6);
  f.controller.close();const closedCount=count(f,'/api/schedules?');f.push();await tick();assert.equal(count(f,'/api/schedules?'),closedCount);assert.equal(all(f.root).filter(n=>n.tagName==='ARTICLE').length,0);await f.controller.openList();assert.equal(visibleArticles(f).length,3);assert.equal(f.button('Show history').getAttribute('aria-expanded'),'false');f.stop();checks++;
 }
 // All-terminal records are history, never current work; toggle does not issue commands.
 {
  const r=row('cancelled'),f=fixture({rows:new Map([[r.id,r]])});await f.controller.openList();assert.equal(visibleArticles(f).length,0);assert(words(f.root).includes('No scheduled messages here.'));assert.equal(f.button('Show history').textContent,'Show history (1)');const before=f.calls.length;await f.click('Show history');assert.equal(visibleArticles(f).length,1);await f.click('Hide history');assert.equal(f.calls.length,before);assert.equal(f.rows.size,1);f.stop();checks++;
 }
 // Where each waiting message is; an unconfirmed cancel stays listed, and one
 // that came too late is said, not passed off as cancelled.
 for(const outbox of [undefined,{}]){
  const place=[['server','Pending','even if your devices are off'],['device','Only on this device','must be on and online'],['saving','Not saved to the server yet','An earlier version can still be sent'],['cancelling','Cancelling…','can still be sent']];
  const rs=new Map(place.map(([sync],i)=>{const r={...row(sync==='cancelling'?'cancelled':'pending',(i+1).toString().repeat(32)),sync,body:'at '+sync};return[r.id,r];})),f=fixture({rows:rs,...(outbox&&{outbox})});
  if(outbox)await f.controller.openOutbox();else await f.controller.openList();
  const shown=visibleArticles(f);assert.equal(shown.length,4);
  for(const [i,[,label,detail]]of place.entries()){assert(words(shown[i]).includes(label),label);if(!outbox)assert(words(shown[i]).includes(detail),detail);}
  if(!outbox)assert.equal(all(shown[3]).filter(n=>n.tagName==='BUTTON').length,0,'a cancel under way offers nothing more');
  const late=rs.get('4'.repeat(32));Object.assign(late,{state:'sent',detail:'It was sent before the last change reached the server.'});delete late.sync;f.push();await tick();
  assert(all(f.root).some(n=>n.getAttribute('role')==='status'&&n.textContent===late.detail),'a late cancel is said');
  rs.get('1'.repeat(32)).due=new Date(Date.now()-1000).toISOString();f.push();await tick();assert(words(visibleArticles(f)[0]).includes('Sending…'));
  f.stop();checks++;
  // The cancel was already too late when the list was first read after it: said all the same.
  const q=row('pending','5'.repeat(32));q.sync='server';const g=fixture({rows:new Map([[q.id,q]]),...(outbox&&{outbox})}),api=g.host.api;
  g.host.api=async(path,body)=>{if(path!=='/api/schedule/cancel')return api(path,body);Object.assign(q,{state:'sent',detail:'It went out before the cancel reached the server.'});delete q.sync;return{...q,state:'cancelled',sync:'cancelling',detail:''};};
  if(outbox){await g.controller.openOutbox();all(visibleArticles(g)[0]).find(n=>n.tagName==='BUTTON').click();await tick();}else await g.controller.openList();
  await g.click('Cancel schedule');await tick();
  assert(all(g.root).some(n=>n.getAttribute('role')==='status'&&n.textContent===q.detail),'a cancel too late before the first refresh is said');g.stop();checks++;
  // One failed question does not lose that answer: the next list asks again.
  const lost=row('pending','6'.repeat(32));lost.sync='cancelling';const h=fixture({rows:new Map([[lost.id,lost]]),...(outbox&&{outbox})}),ask=h.host.api;let down=true;
  h.host.api=async(path,body)=>{if(down&&path.startsWith('/api/schedules?id='))throw Error('offline');return ask(path,body);};
  if(outbox)await h.controller.openOutbox();else await h.controller.openList();
  Object.assign(lost,{state:'sent',detail:'It went out before the cancel reached the server.'});delete lost.sync;const said=()=>all(h.root).some(n=>n.getAttribute('role')==='status'&&n.textContent===lost.detail);
  h.push();await tick();assert(!said());down=false;h.push();await tick();assert(said(),'a late cancel is said once its answer can be read');
  const asked=count(h,'/api/schedules?id=');h.push();await tick();assert.equal(count(h,'/api/schedules?id='),asked,'and is not asked for again');h.stop();checks++;
  if(outbox){ // Open details follow the message: once it is saved, the advice for an unsaved one goes.
   const r=row('pending','7'.repeat(32));r.sync='saving';const d=fixture({rows:new Map([[r.id,r]]),outbox});await d.controller.openOutbox();all(visibleArticles(d)[0]).find(n=>n.tagName==='BUTTON').click();await tick();
   const note=()=>d.root.querySelector('[data-schedule-note]');
   assert(note().textContent.includes('An earlier version can still be sent'));r.sync='server';d.push();await tick();assert(!words(d.root).includes('An earlier version can still be sent'),'old advice goes');assert(note().textContent.includes('even if your devices are off'));d.stop();checks++;
  }
 }
 // Saved timezone is progressive only when different; the list names local time once.
 {
  const local=Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC',a={...row('pending','a'.repeat(32)),timezone:local},b={...row('pending','b'.repeat(32)),timezone:local==='UTC'?'Europe/London':'UTC'},f=fixture({rows:new Map([[a.id,a],[b.id,b]])});
  await f.controller.openList();const articles=visibleArticles(f),first=all(articles[0]).find(n=>n.tagName==='DETAILS'),second=all(articles[1]).find(n=>n.tagName==='DETAILS');assert(!words(first).includes('Saved timezone:'));assert(words(second).includes('Saved timezone: '+b.timezone));assert(!second.open);assert.equal(all(f.root).filter(n=>n.textContent.includes('Local timezone:')).length,1);await f.click('Edit schedule');assert.equal(all(f.root).filter(n=>n.textContent.includes('Local timezone:')).length,1);f.stop();checks++;
 }
 // Late result after destroy touches only the holder. Next same-owner mount
 // consumes it once, with no GET, navigation, normal send or draft clearing in old UI.
 {
  const held=deferred(),f=fixture({create:()=>held.promise});await f.click('Schedule message');f.button('Save schedule').click();await tick();const payload=f.calls.find(c=>c.path==='/api/schedule/create').body;f.stop();const calls=f.calls.length;held.resolve({id:payload.id});await tick();assert.equal(f.clears.length,0);assert.equal(f.calls.length,calls);assert.equal(f.drafts.get(conv),f.original);
  const next=fixture({host:{...f.host},state:f.state,drafts:f.drafts});assert.equal(next.clears.length,1);assert.equal(next.drafts.get(conv).text,'');assert.equal(next.calls.length,0);next.controller.update();assert.equal(next.clears.length,1);next.stop();checks++;
 }
 // Late A result while B is mounted cannot clear B; owner survives recovery.
 {
  const held=deferred(),f=fixture({create:()=>held.promise,owner:'skin.a'});await f.click('Schedule message');f.button('Save schedule').click();await tick();const payload=f.calls.find(c=>c.path==='/api/schedule/create').body;f.stop();
  const foreign=fixture({host:{...f.host},state:f.state,owner:'skin.b'});held.resolve({id:payload.id});await tick();assert.equal(foreign.clears.length,0);assert.equal(foreign.drafts.get(conv),foreign.original);await foreign.click('Schedule message');assert(words(foreign.root).includes('creating skin'));assert.equal(count(foreign,'/api/schedule/audience?'),0);foreign.stop();
  const own=fixture({host:{...f.host},state:f.state,owner:'skin.a',drafts:f.drafts});assert.equal(own.clears.length,1);own.stop();checks++;
 }
 // Entries may replace their view synchronously after a guarded draft clear.
 // That stopped renderer must not emit a later status callback or fetch a list.
 {
  let stop;const f=fixture({onSetDraft:()=>stop()});stop=()=>f.controller.destroy();await f.click('Schedule message');await f.click('Save schedule');assert.equal(f.clears.length,1);assert.deepEqual(f.blocks,[false,true]);assert.equal(count(f,'/api/schedules?'),0);f.stop();checks++;
 }
 // Several agents and a new topic: one save, a copy for each, all or none.
 {
  const asks=['c'.repeat(32),'d'.repeat(32)],draft=f=>f.drafts.set(conv,{...f.original,topic:undefined,newTopic:true,replyTo:undefined});
  const f=fixture({asks});draft(f);await f.click('Schedule message');assert(words(f.root).includes('Opens a new topic. Asks Agent C, Agent D.'));await f.click('Save schedule');
  const made=f.calls.filter(c=>c.path==='/api/schedule/create').map(c=>c.body);assert.deepEqual(made.map(b=>b.ask_pid),asks);assert.equal(new Set(made.map(b=>b.id)).size,2);
  assert(made.every(b=>b.kind==='question'&&b.send_group&&b.send_group===made[0].send_group&&b.topic&&b.topic===made[0].topic&&b.files.length===1));assert.equal(f.stages.length,2);assert.equal(f.drafts.get(conv).newTopic,false);
  await f.click('Scheduled messages');assert(words(f.root).includes('Asks Agent C.')&&words(f.root).includes('Asks Agent D.'));f.stop();checks++;
  const box=fixture({rows:new Map([[made[0].id,{...made[0],conv,body:'[@Casey](agentnet:person/abc) boxes left?',rev:1,state:'pending',files:[],audience:{persons:[],pids:[]}}]]),outbox:{onOutboxChange(){}}});await box.controller.openList();await tick();
  const listed=words(box.root);assert(listed.includes('Asks Agent C.')&&listed.includes('@Casey boxes left?')&&!listed.includes('agentnet:'),'the Outbox names the agent and reads tags as names');box.stop();checks++;
  const rows=new Map(),half=fixture({asks,rows,create:async b=>{if(b.ask_pid===asks[1])throw Object.assign(Error('changed'),{code:'scheduled_audience'});const r={...b,rev:1,state:'pending',files:[]};rows.set(b.id,r);return r;}});draft(half);
  await half.click('Schedule message');await half.click('Save schedule');assert.deepEqual([...rows.values()].map(r=>r.state),['cancelled'],'the copy already saved is taken back');assert.equal(half.clears.length,0,'the draft stays');half.stop();checks++;
  // A copy the server has not let go of can still be sent: the save stays open until it has.
  {
   const refuse=(rows)=>async b=>{if(b.ask_pid===asks[1])throw Object.assign(Error('changed'),{code:'scheduled_audience'});if(!rows.has(b.id))rows.set(b.id,{...b,rev:1,state:'pending',files:[]});return structuredClone(rows.get(b.id));};
   const timer=globalThis.setTimeout;globalThis.setTimeout=f=>setImmediate(f);
   try{
    const kept=new Map(),slow=fixture({asks,rows:kept,create:refuse(kept),cancel:row=>{row.sync='cancelling';}});draft(slow);
    await slow.click('Schedule message');await slow.click('Save schedule');for(let i=0;i<30;i++)await tick();
    assert.deepEqual([...kept.values()].map(r=>r.sync),['cancelling']);assert(words(slow.root).includes('may still be sent')&&!words(slow.root).includes('Save refused'),words(slow.root));assert(slow.button('Retry same save'));
    for(const row of kept.values())delete row.sync;
    await slow.click('Retry same save');for(let i=0;i<30;i++)await tick();
    assert(words(slow.root).includes('Save refused'));assert.equal(kept.size,1,'a retry makes no other copy');assert.equal(slow.clears.length,0);slow.stop();checks++;
    let looks=0;const soon=new Map(),quick=fixture({asks,rows:soon,create:refuse(soon),cancel:row=>{row.sync='cancelling';},look:row=>{if(row.sync&&++looks>1)delete row.sync;}});draft(quick);
    await quick.click('Schedule message');await quick.click('Save schedule');for(let i=0;i<30;i++)await tick();assert(words(quick.root).includes('Save refused'),'refused once the server has let go');quick.stop();checks++;
   }finally{globalThis.setTimeout=timer;}
  }
  // After a reload each agent's copy is looked for, not only the first.
  {
   const kept=new Map(),id='dom-many-'+serial,lost=fixture({id,asks,rows:kept,create:async b=>{if(b.ask_pid===asks[1])throw Error('lost PRIVATE response');const r={...b,rev:1,state:'pending',files:[]};kept.set(b.id,r);return r;}});draft(lost);
   await lost.click('Schedule message');await lost.click('Save schedule');const sent=lost.calls.filter(c=>c.path==='/api/schedule/create').map(c=>c.body);assert.equal(sent.length,2);lost.stop();
   const again=fixture({id,rows:kept});await again.click('Schedule message');await again.click('Check saved state');assert(words(again.root).includes('Found 1 of 2 copies'));
   kept.set(sent[1].id,{...sent[1],rev:1,state:'pending',files:[]});await again.click('Check saved state');
   assert(words(again.root).includes('Asks Agent C.')&&words(again.root).includes('Asks Agent D.'),words(again.root));assert.equal(count(again,'/api/schedule/create'),0);again.stop();checks++;
  }
 }
 // Partial stage failure and a view change during staging never POST a schedule.
 {
  const f=fixture({stage:async(_file,n)=>{if(n===2)throw Error('PRIVATE stage');return 'partial';}}),two=new File(['two'],'two.txt');f.drafts.set(conv,{...f.original,files:[...f.original.files,{key:'two',name:two.name,size:two.size,file:two}]});await f.click('Schedule message');await f.click('Save schedule');assert.deepEqual(f.discards,[['partial']]);assert.equal(count(f,'/api/schedule/create'),0);assert.equal(f.clears.length,0);assert(!words(f.root).includes('PRIVATE'));f.stop();checks++;
  const held=deferred(),late=fixture({stage:()=>held.promise});await late.click('Schedule message');late.button('Save schedule').click();await tick();late.stop();held.resolve('late-stage');await tick();assert.equal(count(late,'/api/schedule/create'),0);assert.deepEqual(late.discards,[['late-stage']]);assert.equal(late.clears.length,0);checks++;
 }
 // Handle and view fences discard late previews and prevent commands in another chat.
 {
  const held=deferred(),f=fixture({audience:()=>held.promise});void f.controller.openCreate();await tick();f.ctx.conv=other;f.controller.update();held.resolve({persons:['PRIVATE-LATE'],pids:[]});await tick();assert.equal(all(f.root).filter(n=>n.tagName==='DIALOG').length,0);assert(!words(f.root).includes('PRIVATE-LATE'));assert.equal(count(f,'/api/schedule/create'),0);f.stop();checks++;
  const hidden=fixture();hidden.host.workspace.handle='changed';await hidden.controller.openList();assert.equal(hidden.calls.length,0);hidden.stop();checks++;
 }
 // Close/Escape teardown is native and isolated to this supplied entry root.
 {
  const f=fixture();await f.click('Schedule message');const dialog=all(f.root).find(n=>n.tagName==='DIALOG');const e=dialog.fire('cancel');assert(e.defaultPrevented);assert(!dialog.open);assert(!dialog.isConnected);assert.equal(f.root.children.length,2);f.stop();checks++;
 }
 console.log('PASS shared schedule DOM: '+checks+' groups; immutable actual Files/opaque handles, lost response same-ID, current draft/owner fences, cold/404/denied recovery, explicit audience/revision actions, read-only states, closed push and late teardown; zero ordinary Send');
}finally{for(const [key,descriptor]of descriptors){if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key];}}
