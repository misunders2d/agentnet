// Actual Comic/Office Composer under a stalled host and concurrent sync, in a
// long chat with retained sends and saved drafts. Trusted input only
// (keyboard.press/mouse via CDP); latency is measured in the page with the
// Event Timing API (input to next paint) and from the Send pointerdown to the
// frame that shows the pending bubble with the field cleared. Storage calls
// per keystroke are counted: they must not grow with retained sends.
// Inert local data: no relay, identity, model or external request.
const fs = require('node:fs'), path = require('node:path'), http = require('node:http');
const assert = require('node:assert/strict');
const { chromium } = require(process.env.AGENTNET_PLAYWRIGHT);
const assets = path.resolve(process.env.AGENTNET_TOPIC_ASSETS || path.join(__dirname, '../static'));
const evidence = process.env.AGENTNET_SCREENSHOTS;
assert(evidence, 'AGENTNET_SCREENSHOTS must be outside the repository');
fs.mkdirSync(evidence, { recursive: true, mode: 0o700 });
const list = (name, fallback) => (process.env[name] || fallback).split(',').filter(Boolean);
const skins = list('COMPOSER_SKINS', 'comic,office'), kinds = list('COMPOSER_KINDS', 'dm,group,topic,agent');
const widths = list('COMPOSER_WIDTHS', '1280,390').map(Number), rowsList = list('COMPOSER_ROWS', '1000').map(Number);
const retainedList = list('COMPOSER_RETAINED', '0,40').map(Number), throttle = Number(process.env.COMPOSER_CPU || 4);
const savedChats = Number(process.env.COMPOSER_SAVED_CHATS ?? 100), syncMs = Number(process.env.COMPOSER_SYNC_MS ?? 250);

const boot = `
const q=new URL(location).searchParams,kind=q.get('kind'),skin=q.get('skin'),rows=Number(q.get('rows')),retained=Number(q.get('retained')),saved=Number(q.get('saved'));
const conv=(q.has('stash')&&kind==='topic'?'d':'c').repeat(64),at='2026-10-05T10:00:00Z',hex=n=>n.toString(16).padStart(32,'0');
const person=(label,address,key)=>({person:label.toLowerCase().padEnd(32,'a'),label,address,fingerprint:key,state:'pinned',devices:[{address,fingerprint:key}]});
const me=person('Sergey','sergey/laptop','own-key'),peer=person('Vitalii','vitalii/desktop','peer-key');me.state='self';
const agentID='6'.repeat(32),topicID='1'.repeat(32);
const topics=[{id:topicID,...(kind==='agent'?{peer:peer.address,agent_host:peer.address,agent_key:peer.fingerprint,agent_id:agentID}:{conv}),title:'Topic 1',last:'Topic message',last_at:at,count:1,unread:0,review:0,running:0,waiting:false,pending:false,state:'active',quiet_since:at}];
const row=(i,extra)=>({id:hex(i+256),lid:hex(i+256),from:peer.address,dir:'in',body:'Retained message '+i,kind:'message',at,state:'stored',actions:[],...extra});
const messages=Array.from({length:rows},(_,i)=>row(i,kind==='agent'?{to:me.address,author:{label:peer.label,about:'Fixture'},from_key:peer.fingerprint,agent_id:agentID,kind:i%2?'answer':'message'}:kind==='topic'&&i%2?{topic:topicID}:{}));
if(kind==='agent'&&rows)Object.assign(messages[0],{id:topicID,lid:topicID}); // a device thread opens at its first message
const thread=kind==='agent'?{id:topicID,peer:peer.address,key:{pinned:peer.fingerprint},approved:false,task_grant:'',agent_id:agentID,topic:topics[0],messages}
 :{id:conv,kind:kind==='dm'?'dm':'group',title:kind==='dm'?'':'Team launch',peer:kind==='dm'?peer:{label:'Team launch',address:'',state:''},role:'member',members:[{...me,admin:true},peer],frozen:'',agents:[],guests:[],topics,messages};
const overview={version:'fixture',topic_list:true,seq:1,me:{address:me.address,fingerprint:me.fingerprint},person:me,persons:true,agents:true,files:false,controls:false,role:'person',people:[peer],review:[],links:[],reminders:[],
 threads:kind==='agent'?topics:[],topics:kind==='agent'?[{peer:peer.address,agent_host:peer.address,agent_key:peer.fingerprint,agent_id:agentID,total:1,archived:0,archived_unread:0,latest:topics[0]}]:[],agent_devices:kind==='agent'?[peer.address]:[],
 dms:kind==='agent'?[]:[{id:conv,kind:thread.kind,title:thread.title,peer:thread.peer,count:rows,unread:0}],directory:{current:true,members:[{address:me.address,presence:'connected'},{address:peer.address,presence:'connected'}]},quarantine:[]};
// Saved state a heavy user has: drafts in other chats and kept originals of
// earlier sends in this chat (records this window's sends never held).
const store=skin==='office'?'office':'agentnet.messenger',key=store+'.drafts.default',owner={workspace:'default',handle:'',endpoint:location.origin,realm:'',address:me.address,fingerprint:me.fingerprint};
if(!sessionStorage.getItem('seeded')){sessionStorage.setItem('seeded','1');
 const map={};for(let i=0;i<saved;i++){const c=hex(i+1).repeat(2),r={text:'Saved draft '+i,__an_draft_revision:hex(i+9000)};localStorage.setItem(key+'.draft.v1.'+c,JSON.stringify({...r,__an_draft_write:hex(i+19000)}));map[c]=r;}
 if(saved)localStorage.setItem(key,JSON.stringify(map));
 for(let i=0;i<retained;i++){const id=hex(i+70000);localStorage.setItem(key+'.send-recovery.v1.'+id,JSON.stringify({version:1,id,conversation:thread.id,owner,draft:{text:'Kept original '+i},revision:'',hadFiles:false}));}
}
window.fixture={overview,thread,requests:[],held:[],ops:{},events:[],keys:[]};
// Each key: its time, its next animation frame, and the storage calls of its
// own handling (keydown to the end of input, React's flush included).
addEventListener('keydown',e=>{const k={at:e.timeStamp,snap:{...fixture.ops}};fixture.keys.push(k);requestAnimationFrame(f=>{k.frame=f-e.timeStamp;});},true);
addEventListener('input',()=>{const k=fixture.keys.at(-1);if(k&&!k.ops)queueMicrotask(()=>{k.ops=Object.fromEntries(Object.keys(fixture.ops).map(m=>[m,fixture.ops[m]-(k.snap[m]||0)]));});});
// Storage calls, counted per method (the regression's deterministic measure).
for(const m of ['key','getItem','setItem','removeItem']){const f=Storage.prototype[m];Storage.prototype[m]=function(...a){fixture.ops[m]=(fixture.ops[m]||0)+1;return f.apply(this,a);};}
const lenDesc=Object.getOwnPropertyDescriptor(Storage.prototype,'length');Object.defineProperty(Storage.prototype,'length',{get(){fixture.ops.length=(fixture.ops.length||0)+1;return lenDesc.get.call(this);}});
new PerformanceObserver(l=>{for(const e of l.getEntries())fixture.events.push({name:e.name,start:e.startTime,duration:e.duration,delay:e.processingStart-e.startTime,processing:e.processingEnd-e.processingStart,id:e.interactionId});}).observe({type:'event',buffered:true,durationThreshold:16});
let changed;
const refresh=()=>changed?.({type:'change',seq:++overview.seq});
window.syncTick=()=>{if(q.get('append')==='0')return refresh();const id=hex(900000+overview.seq);thread.messages.push(row(overview.seq,{id,lid:id,body:'Concurrent sync '+overview.seq,at:new Date().toISOString(),...(kind==='agent'?{to:me.address,author:{label:peer.label,about:'Fixture'},from_key:peer.fingerprint,agent_id:agentID,kind:'answer'}:{})}));if(kind!=='agent')overview.dms[0].count++;refresh();};
// A held send settles only when the test says: ok, refuse (definite 400) or lost (no answer).
window.settle=(body,how)=>{const h=fixture.held.find(h=>h.body.body===body&&!h.done);if(!h)throw Error('not held: '+body);h.done=true;
 if(how==='ok'){thread.messages.push({...row(0),id:h.body.id,lid:h.body.id,from:me.address,dir:'out',body:h.body.body,state:'delivered',at:new Date().toISOString(),...(kind==='agent'?{to:peer.address,kind:'question',author:{label:'You',about:''}}:{topic:h.body.topic||undefined})});refresh();h.resolve({id:h.body.id,lid:h.body.id,state:'delivered'});}
 else if(how==='refuse')h.reject(Object.assign(Error('Synthetic refusal'),{status:400}));else h.reject(Error('Synthetic lost response'));};
const sends=new Set(['/api/dm/send','/api/send','/api/dm/agent/ask']);
const host={version:1,platform:'daemon',workspace:{id:'default',name:'Composer fixture',endpoint:location.origin,address:me.address,realm:'',state:'enrolled'},workspaces:null,skins:[],onSkinsChange(){return()=>{};},onOpen(fn){window.openTarget=fn;},listen(fn){changed=fn;return()=>{};},
 stage:async()=>{throw Error('No fixture files');},file:async()=>{throw Error('No fixture files');},api:async(p,body)=>{
 fixture.requests.push({path:p,body});
 if(sends.has(p))return new Promise((resolve,reject)=>fixture.held.push({path:p,body,resolve,reject}));
 if(p.startsWith('/api/overview'))return structuredClone(overview);
 if(p.startsWith('/api/dm?')||p.startsWith('/api/thread?'))return structuredClone(thread);
 if(p.startsWith('/api/topics?'))return {topics:structuredClone(topics),matched:topics.length};
 if(p.startsWith('/api/typing/status'))return {send:false,scopes:[]};
 if(p.startsWith('/api/agents'))return {host:peer.address,agents:[{record:{id:agentID,host:peer.address,host_key:peer.fingerprint,label:'Pi',harness:'pi'},enabled:true}],sessions:[],local:false};
 if(p.includes('/groups/invitations'))return [];return {};
}};
if (q.has('stash')) {
  overview.files={max_count:8,max_file:100<<20};
  host.savedReadOnly=q.has('readonly');
  host.platform=q.get('platform')||'daemon';
  host.workspace.handle=crypto.randomUUID();
  host.workspace.realm=q.get('realm')||'';
  host.workspace.id=q.get('workspace')||'default';
  if(q.has('device')) overview.me.fingerprint='other-key';
  if(q.has('owner')) me.person='other-person';
  if(kind==='agent'&&q.has('plainDevice')){
    delete thread.agent_id;
    overview.agent_devices=[];
    for(const topic of [thread.topic,overview.topics[0]]){
      delete topic.agent_id;
      topic.agent_host=me.address;
      topic.agent_key=me.fingerprint;
    }
    for(const m of messages){delete m.agent_id;m.kind='message';}
    thread.agent_host_key={pinned:q.get('devicePin')||me.fingerprint};
    if(q.has('peerPin'))thread.key.pinned=q.get('peerPin');
  }
  if(q.has('linked')) peer.devices.push({address:'vitalii/phone',fingerprint:'another-key'});
  if(q.has('absent')) thread.peer=overview.dms[0].peer=null;
  if(q.has('frozen')) thread.frozen='Identity check pending.';
  if(q.has('conflict')) peer.state='conflict';
  if(q.has('joined')) thread.members.push(person('New member','new/phone','new-key'));
  if(q.has('collision')) Object.assign(messages[0],{lid:messages.at(-1).id,topic:topicID});
  if(q.has('incomingOnly')) messages.at(-1).id=hex(401);
  if(q.has('browserDM')) delete thread.kind;
  if(q.has('peer')) peer.fingerprint=peer.devices[0].fingerprint='rotated-key';
  if(kind!=='agent') thread.agents=[{pid:hex(31),agent_id:agentID,invited:at,state:'active',can_ask:true,host:{...peer,fingerprint:q.get('hostkey')||peer.fingerprint},inviter:me,shared:[],tasks_from:[]}];
  if(q.has('agentChanged')) thread.agents[0].agent_id=hex(54);
  if(q.has('unavailable')) thread.agents=[];
  if(q.has('helper')) thread.agents.push({...thread.agents[0],pid:hex(40),agent_id:hex(41)});
  window.fixture.host=host;
  if(q.has('seed')){
    const replyTo=messages.at(-1).id;
    const draft={text:'[@Pi](agentnet:agent/'+hex(31)+') [@Vitalii](agentnet:person/'+peer.person+') hold this',
      agent:hex(31),replyTo,plainReply:true,quote:{to:replyTo,at:0,len:8,text:'Retained'}};
    localStorage.setItem(key,JSON.stringify({[conv]:draft}));
    fixture.seed=draft;
  }
}
const base='/assets/skins/'+skin+'/',manifest=await(await fetch(base+'skin.json')).json();
if(manifest.document){const css=new CSSStyleSheet();css.replaceSync((await(await fetch(base+manifest.document)).text()).replaceAll('url(m/','url('+base+'m/'));document.adoptedStyleSheets=[css];}
const shadow=document.querySelector('#skin').attachShadow({mode:'open'}),css=new CSSStyleSheet();css.replaceSync(await(await fetch(base+manifest.style)).text());shadow.adoptedStyleSheets=[css];
const root=document.createElement('div');root.className='skin-root';shadow.append(root);await(await import(base+manifest.entry)).mount(root,host);
window.shadowRootEl=shadow;window.ready=true;
// From the Send pointerdown to the first frame showing that pending bubble with the field cleared.
window.armSend=text=>{window.sendShown=new Promise(done=>{let down;
 const shown=()=>{const f=shadow.querySelector('form[aria-label="Write a message"] textarea');return f&&!f.value.includes(text)&&[...shadow.querySelectorAll('[data-mid]')].some(r=>r.textContent.includes(text));};
 const check=()=>{if(down===undefined||!shown())return;obs.disconnect();clearTimeout(late);requestAnimationFrame(()=>setTimeout(()=>done(performance.now()-down)));};
 const obs=new MutationObserver(check);obs.observe(shadow,{subtree:true,childList:true,characterData:true,attributes:true});
 const start=e=>{down=e.timeStamp;removeEventListener('pointerdown',start,true);removeEventListener('keydown',start,true);check();};
 addEventListener('pointerdown',start,true);addEventListener('keydown',start,true);
 const late=setTimeout(()=>{obs.disconnect();done(-1);},5000);});};
`;
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  if (u.pathname === '/') { res.setHeader('Content-Type', 'text/html'); res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0}#skin{height:100dvh}</style><div id="skin"></div><script type="module" src="/boot.mjs"></script>'); return; }
  if (u.pathname === '/boot.mjs') { res.setHeader('Content-Type', 'text/javascript'); res.end(boot); return; }
  if (u.pathname.startsWith('/assets/')) {
    // build.sh removes files identical to Comic from the Office overlay.
    // Resolve its shared modules and fonts the same way the built-in host does.
    let file = path.resolve(assets, '.' + u.pathname.slice(7));
    if (u.pathname.startsWith('/assets/skins/office/m/') && !fs.existsSync(file)) {
      file = path.resolve(assets, 'skins/comic', u.pathname.slice('/assets/skins/office/'.length));
    }
    if (file.startsWith(assets + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) {
      res.setHeader('Content-Type', file.endsWith('.mjs') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : file.endsWith('.json') ? 'application/json' : 'application/octet-stream');
      res.end(fs.readFileSync(file)); return;
    }
  }
  res.statusCode = 404; res.end('No fixture route');
});
const pct = (a, p) => a.length ? a.slice().sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))] : 0;

module.exports = { server };
if (require.main === module) (async () => {
  let browser; const results = [];
  try {
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const origin = 'http://127.0.0.1:' + server.address().port;
    browser = await chromium.launch({ headless: true, executablePath: process.env.AGENTNET_CHROMIUM || '/usr/bin/chromium' });
    for (const skin of skins) for (const kind of kinds) for (const width of widths) for (const rows of rowsList) for (const retained of retainedList) {
      const tag = [skin, kind, width, rows + 'rows', retained + 'kept'].join('-'), touch = process.env.COMPOSER_TOUCH ? process.env.COMPOSER_TOUCH === '1' : width < 500;
      const ctx = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: touch, reducedMotion: 'reduce' });
      await ctx.route('**/*', r => new URL(r.request().url()).origin === origin ? r.continue() : r.abort());
      const page = await ctx.newPage(); page.setDefaultTimeout(15000);
      const errors = []; page.on('pageerror', e => errors.push(e.stack || e.message));
      try {
        await page.goto(origin + '/?' + new URLSearchParams({ skin, kind, rows, retained, saved: savedChats, append: process.env.COMPOSER_SYNC_APPEND ?? '1' }));
        await page.waitForFunction(() => window.ready);
        await page.evaluate(k => k === 'agent' ? openTarget('1'.repeat(32), 'message') : openTarget('c'.repeat(64), 'conversation'), kind);
        const composer = page.locator('form[aria-label="Write a message"]'), field = composer.locator('textarea'), sendBtn = composer.locator('[data-part="send"]');
        // A device thread opens at its first message; in the topic case odd rows are the topic's.
        await page.locator('[data-mid]').filter({ hasText: 'Retained message ' + (kind === 'agent' ? 0 : kind === 'topic' ? (rows - 1) & ~1 : rows - 1) }).first().waitFor();
        if (retained) {
          // The Saved messages list follows each way its kept originals change,
          // although it no longer redraws on keystrokes: Discard, Put back, another window.
          const banner = n => page.getByRole('button', { name: new RegExp('^Saved messages \\(' + n + '\\)') }).locator('visible=true').first(); // a phone shows it above the list and the chat
          await banner(retained).waitFor(); await banner(retained).click();
          const sheet = page.getByRole('dialog');
          await sheet.getByRole('button', { name: 'Discard', exact: true }).first().click(); await banner(retained - 1).waitFor();
          await sheet.getByRole('button', { name: 'Put back in draft' }).first().click(); await banner(retained - 2).waitFor();
          assert.match(await field.inputValue(), /^Kept original \d+$/, tag + ' put back fills the draft');
          await page.keyboard.press('Escape');
          const other = await ctx.newPage(); await other.goto(origin + '/no-such-page');
          await other.evaluate(() => { const k = Object.keys(localStorage).find(k => k.includes('.send-recovery.v1.')); localStorage.removeItem(k); });
          await other.close(); await banner(retained - 3).waitFor();
          await field.fill(''); await page.waitForTimeout(400);
        }
        // Kept originals belong to Main flow: the topic is chosen after Put back.
        if (kind === 'topic') { await page.getByRole('button', { name: /Topic 1/ }).first().click(); await page.locator('[data-mid]').filter({ hasText: 'Retained message ' + (rows - 1) }).first().waitFor(); }
        const cdp = await ctx.newCDPSession(page);
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttle });
        await field.click();
        // Typing: trusted keystrokes, first quiet (storage calls per key are
        // then deterministic), then while the host pushes changes.
        // Wall-clock times of compositor frames: when the screen could next change.
        const shots = [];
        if (process.env.COMPOSER_SCREENCAST) { cdp.on('Page.screencastFrame', f => { shots.push(f.metadata.timestamp * 1000); cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {}); }); await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 5, maxWidth: 160, maxHeight: 160 }); }
        const origin0 = await page.evaluate(() => performance.timeOrigin);
        const typeMeasured = async (text, phase) => {
          await page.evaluate(() => { fixture.keys.length = 0; });
          if (process.env.COMPOSER_PROFILE) { await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 200 }); await cdp.send('Profiler.start'); }
          for (const ch of text) await page.keyboard.press(ch === ' ' ? 'Space' : ch, { delay: 0 });
          if (process.env.COMPOSER_PROFILE) {
            // Self time by function while typing (an optional diagnosis, not an assertion).
            const { profile } = await cdp.send('Profiler.stop'), self = new Map(), byId = new Map(profile.nodes.map(n => [n.id, n]));
            const dt = profile.timeDeltas; profile.samples.forEach((id, i) => { const f = byId.get(id).callFrame, k = (f.functionName || '(anon)') + ' ' + f.url.split('/').pop() + ':' + f.lineNumber; self.set(k, (self.get(k) || 0) + (dt[i] || 0) / 1000); });
            console.log('PROFILE ' + tag + ' ' + phase + '\n' + [...self].sort((a, b) => b[1] - a[1]).slice(0, Number(process.env.COMPOSER_PROFILE_TOP || 25)).map(([k, v]) => '  ' + v.toFixed(1) + ' ms ' + k).join('\n'));
          }
          // Entries come at their presentation: wait until each key has one or 1.5 s passed.
          const keys = await page.evaluate(async () => {
            const keys = fixture.keys.splice(0), last = keys.at(-1)?.at || 0, has = k => fixture.events.some(e => e.name === 'keydown' && Math.abs(e.start - k.at) < 1);
            while (keys.some(k => !has(k)) && performance.now() - last < 1500) await new Promise(r => setTimeout(r, 50));
            return keys.map(k => { const e = fixture.events.find(e => e.name === 'keydown' && Math.abs(e.start - k.at) < 1); return { at: k.at, frame: k.frame, ops: k.ops || {}, duration: e?.duration, processing: e?.processing }; });
          });
          // A key with no entry painted within 16 ms, or not within 1.5 s: the screencast tells which.
          const shown = keys.map(k => { const t = origin0 + k.at, f = shots.find(x => x >= t); return f === undefined ? undefined : Math.round(f - t); });
          const dur = keys.map(k => k.duration || 0), opsMax = {};
          for (const k of keys) for (const [m, n] of Object.entries(k.ops)) opsMax[m] = Math.max(opsMax[m] || 0, n);
          return { keys: keys.length, entries: keys.filter(k => k.duration !== undefined).length, max: Math.round(Math.max(0, ...dur)), p95: Math.round(pct(dur, 0.95)),
            frameMax: Math.round(Math.max(0, ...keys.map(k => k.frame || 0))), procMax: Math.round(Math.max(0, ...keys.map(k => k.processing || 0))), opsMax,
            ...(process.env.COMPOSER_SCREENCAST ? { shownMax: Math.max(0, ...shown.filter(x => x !== undefined)), shownP95: pct(shown.filter(x => x !== undefined), 0.95), unshown: shown.filter(x => x === undefined).length } : {}) };
        };
        // The same typing in a plain textarea beside the skin: this browser's floor.
        await page.evaluate(() => { const t = document.createElement('textarea'); t.id = 'control'; t.style.cssText = 'position:fixed;left:0;bottom:0;width:120px;height:24px;opacity:.01'; document.body.append(t); });
        await page.locator('#control').focus();
        const control = await typeMeasured('Typing while ', 'control');
        await field.click();
        // The first key of a new draft writes its saved-map entry at once; the rest wait for the pause.
        await page.keyboard.press('T'); await page.waitForTimeout(400);
        const quiet = await typeMeasured('yping while ', 'quiet');
        await page.evaluate(ms => { if (ms) window.syncTimer = setInterval(syncTick, ms); }, syncMs);
        const syncing = await typeMeasured('it syncs and stalls', 'sync');
        // The plain textarea again, now during the same pushes: what any field gets here.
        await page.locator('#control').focus(); const controlSync = await typeMeasured('during sync', 'control-sync'); await field.focus();
        const typed = 'Typing while it syncs and stalls';
        assert.equal(await field.inputValue(), typed, tag + ' typed text kept');
        if (kind === 'agent') {
          // Device conversations are read-only now: the draft stays and Send submits nothing.
          await sendBtn.click(); await page.waitForTimeout(200);
          assert.equal(await field.inputValue(), typed, tag + ' read-only draft kept');
          assert.equal(await page.evaluate(() => fixture.requests.filter(r => r.body?.body).length), 0, tag + ' read-only Send submits nothing');
          await page.evaluate(() => clearInterval(window.syncTimer)); await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
          assert.deepEqual(errors, [], tag + ' page errors');
          const r = { tag, control, quiet, syncing, controlSync, readOnly: true }; results.push(r); console.log('PASS ' + JSON.stringify(r));
          continue;
        }
        // Send: pointerdown on Send to the pending bubble with a cleared field.
        await page.evaluate(t => armSend(t), typed); const shown = page.evaluate(() => sendShown);
        await sendBtn.click();
        await page.keyboard.type('Newer draft', { delay: 0 }); // typed at once, host still stalled
        const sendMs = Math.round(await shown);
        assert.ok(sendMs >= 0 && sendMs < 1100, tag + ' Send to pending bubble ' + sendMs + ' ms');
        const rowA = page.locator('[data-mid]').filter({ hasText: typed });
        await rowA.locator('[data-local-send="waiting"]').first().waitFor();
        assert.equal(await rowA.count(), 1, tag + ' one pending row');
        // Duplicate input: Send twice on one draft gives one request and one row.
        await field.fill('');
        await page.keyboard.type('Dup once', { delay: 0 });
        await page.evaluate(() => armSend('Dup once')); const shown2 = page.evaluate(() => sendShown);
        // On a phone layout Enter is a new line: a double tap on Send there.
        if (touch || width < 1024) await sendBtn.click({ clickCount: 2, delay: 0 }); else { await page.keyboard.press('Enter'); await page.keyboard.press('Enter'); }
        const enterMs = Math.round(await shown2);
        assert.ok(enterMs >= 0 && enterMs < 1100, tag + ' second Send to pending bubble ' + enterMs + ' ms');
        await page.keyboard.type('Newer draft', { delay: 0 });
        await page.waitForTimeout(200);
        assert.equal(await page.locator('[data-mid]').filter({ hasText: 'Dup once' }).count(), 1, tag + ' duplicate Enter shows one row');
        // A third held send to refuse, then settle: ok, refused, lost.
        await field.fill(''); await page.keyboard.type('Refuse me', { delay: 0 }); if (touch || width < 1024) await sendBtn.click(); else await page.keyboard.press('Enter');
        await page.locator('[data-mid]').filter({ hasText: 'Refuse me' }).first().waitFor();
        await page.keyboard.type('Newer draft', { delay: 0 });
        assert.equal(await page.locator('[data-mid] [data-local-send="waiting"]').count(), 3, tag + ' three pending, none confirmed');
        // Later sends wait behind the held one (order kept): each is submitted once it settles.
        const heldNow = b => page.waitForFunction(b => fixture.held.some(h => h.body.body === b && !h.done), b);
        await page.evaluate(() => settle('Typing while it syncs and stalls', 'ok'));
        await heldNow('Dup once'); await page.evaluate(() => settle('Dup once', 'lost'));
        await heldNow('Refuse me'); await page.evaluate(() => settle('Refuse me', 'refuse'));
        assert.equal(await page.evaluate(() => fixture.requests.filter(r => r.body?.body === 'Dup once').length), 1, tag + ' duplicate Enter sent once');
        await page.waitForFunction(() => !window.shadowRootEl.querySelector('[data-mid] [data-local-send="waiting"]'));
        await page.locator('[data-mid]').filter({ hasText: 'Refuse me' }).locator('[data-send-retry]').waitFor();
        await page.locator('[data-mid]').filter({ hasText: 'Dup once' }).locator('[data-send-retry]').waitFor();
        assert.equal(await page.locator('[data-mid]').filter({ hasText: typed }).count(), 1, tag + ' confirmed once');
        assert.equal(await field.inputValue(), 'Newer draft', tag + ' newer draft survives every outcome');
        // Retry of the lost one resends the same id once.
        await page.locator('[data-mid]').filter({ hasText: 'Dup once' }).locator('[data-send-retry]').click();
        await page.waitForFunction(() => fixture.requests.filter(r => r.body?.body === 'Dup once').length === 2);
        const ids = await page.evaluate(() => fixture.requests.filter(r => r.body?.body === 'Dup once').map(r => r.body.id));
        assert.equal(ids[0], ids[1], tag + ' retry keeps its id');
        await page.evaluate(() => clearInterval(window.syncTimer));
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
        await page.screenshot({ path: path.join(evidence, tag + '.png') });
        assert.deepEqual(errors, [], tag + ' page errors');
        const r = { tag, control, quiet, syncing, controlSync, sendMs, enterMs };
        results.push(r); console.log('PASS ' + JSON.stringify(r));
      } catch (e) {
        await page.screenshot({ path: path.join(evidence, tag + '-failure.png') }).catch(() => {});
        throw new Error(tag + ': ' + (e.stack || e) + (errors.length ? '\npage errors: ' + errors.join('\n') : ''));
      } finally { await ctx.close(); }
    }
    // Deterministic invariant: a keystroke's own handling saves its draft (a
    // few reads and one write) and scans no saved storage, whatever is kept or saved.
    for (const r of results) for (const phase of ['quiet', 'syncing']) {
      const o = r[phase].opsMax;
      assert.ok(!o.key && !o.length && (o.getItem || 0) <= 8 && (o.setItem || 0) <= 2, r.tag + ' ' + phase + ' keystroke storage calls: ' + JSON.stringify(o));
    }
    console.log('composer latency: ' + results.length + ' combinations');
  } finally { await browser?.close(); server.close(); }
})().catch(e => { console.error(e); process.exit(1); });
