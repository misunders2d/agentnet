// "Choose your agents" with the owner's Zenbook catalog: Codex, Claude and Pi
// made together, and "Zenbook" (Codex too, same folder) an hour later; the
// existing Codex row is also the default, in another folder. The real Comic
// package on an inert host (no Hub, credentials or harness). It checks the
// default setting, exact existing-row selection, older Codex preselection,
// review without a required choice, and apply once without editing other
// agents. Run by TestComicDefaultAgentSetupRendered.
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), assert = require('node:assert/strict');
const { chromium } = require(process.env.AGENTNET_PLAYWRIGHT || 'playwright-core');
const root = path.resolve(__dirname, '../static'), evidence = process.env.AGENTNET_SETUP_SCREENSHOTS || process.env.AGENTNET_SCREENSHOTS;
assert(evidence, 'private screenshot directory required'); fs.mkdirSync(evidence, { recursive: true, mode: 0o700 });
const local = 'sergey/zenbook', projects = '/home/sergey/projects', other = '/home/sergey/other';
const ids = { codex: '52e7fc64'+'0'.repeat(24), claude: 'c1a0de00'+'0'.repeat(24), pi: 'b1000000'+'0'.repeat(24), zenbook: '09a818fd'+'0'.repeat(24), legacyCodex: 'c0de0000'+'0'.repeat(24) };
const me = { person: 'sergey', label: 'Sergey', address: local, state: 'self', devices: [{ address: local, fingerprint: 'local-key' }] };
const overview = { version: 'fixture', seq: 1, me: { address: local, fingerprint: 'local-key', responder: 'codex', responder_dir: other, agent: true }, person: me, persons: true, agents: true, role: 'person', people: [], review: [], links: [], reminders: [], threads: [], dms: [], directory: { current: true, members: [] }, quarantine: [], files: { max_count: 8, max_file: 100000, max_message: 200000 } };
const found = [{ name: 'claude', found: true }, { name: 'codex', found: true }, { name: 'pi', found: true }];
const responder = { chosen: true, manual: false, agent_id: ids.codex, harness: 'codex', dir: other, ready: true, harnesses: found };
const named = (id, label, harness, ts, dir=projects) => ({ record: { v: 1, id, host: local, host_key: 'local-key', label, harness, ts }, enabled: true, responder: { chosen: true, manual: false, harness, dir, ready: true, harnesses: null } });
const catalog = { host: local, local: true, harnesses: found, agents: [{...named(ids.legacyCodex, 'Codex', 'codex', 1791280000),enabled:false,responder:null}, named(ids.claude, 'Claude', 'claude', 1791280000), named(ids.pi, 'Pi', 'pi', 1791280000), {...named(ids.zenbook, 'Zenbook', 'codex', 1791283600),enabled:false,responder:null}, {...named(ids.codex, 'Codex', 'codex', 1792529957, other),default:true}] };
const tool = (id, label) => ({ id, label, detected: true, configured: true, registered: true, supported: true, state: 'connected', note: 'Fixture native setup.' });
const tools = [tool('claude', 'Claude Code'), tool('codex', 'Codex'), tool('pi', 'Pi')];
const boot = `
const seed=${JSON.stringify({ overview, responder, catalog, tools, local, ids })};
window.fixture={...structuredClone(seed),requests:[]};
const picker=new URLSearchParams(location.search).get('picker');
if(picker){
 fixture.catalog.harnesses.push({name:'omp',found:true},{name:'agy',found:false,install:{os:'Windows',url:'https://antigravity.google/docs/getting-started/?app=antigravity&tab=cli'}});
 fixture.responder.harnesses=fixture.catalog.harnesses;
 fixture.tools.push({id:'agy',label:'Antigravity',detected:false,supported:false,state:'unsupported',install:fixture.catalog.harnesses.at(-1).install});
}
const host={version:1,platform:'daemon',workspace:{id:'default',name:'Default agent fixture',endpoint:location.origin,address:seed.local,realm:'',state:'enrolled'},workspaces:null,skins:[],onSkinsChange(){return()=>{};},onOpen(){},listen(fn){fixture.notify=fn;return()=>{};},api:async(p,body)=>{
fixture.requests.push({path:p,body:structuredClone(body)});
if(p.startsWith('/api/overview'))return structuredClone(fixture.overview);
if(p==='/api/responder'&&body){
let selected=body.agent_id?fixture.catalog.agents.find(a=>a.enabled&&a.record.id===body.agent_id):fixture.catalog.agents.find(a=>a.enabled&&a.responder?.harness===body.harness);
if(!body.manual&&!selected)throw Error('fixture: existing harness identity must be reused');
if(selected&&!body.agent_id)selected.responder={...selected.responder,dir:body.dir};
if(fixture.managerMode&&selected&&body.agent_id)for(const a of fixture.catalog.agents)if(a!==selected&&a.record.harness===selected.record.harness){a.enabled=false;a.responder=null;}
for(const a of fixture.catalog.agents)a.default=a===selected&&!body.manual;
fixture.responder={...fixture.responder,...(selected?.responder||{}),chosen:true,manual:body.manual,agent_id:body.manual?'':selected.record.id,ready:!body.manual,harnesses:fixture.catalog.harnesses};fixture.overview.me.responder=fixture.responder.harness;fixture.overview.me.responder_dir=fixture.responder.dir;fixture.overview.seq++;return structuredClone(fixture.responder);}
if(p==='/api/responder'){
 const snapshot=structuredClone(fixture.responder);
 if(fixture.holdResponder){
  fixture.holdResponder=false;
  await new Promise((resolve,reject)=>fixture.resumeResponder=fail=>{
   fixture.resumeResponder=null;
   if(fail)reject(Error('Cannot check programs right now'));else resolve();
  });
 }
 return snapshot;
}
if(p==='/api/agents'&&body){
if(body.action==='publish'){if(fixture.gate)await fixture.gate;return {saved:true,published:!fixture.publishBlocked,note:''};}
if(fixture.managerMode){const a=fixture.catalog.agents.find(a=>a.record.id===body.id);if(!a)throw Error('fixture: manager must retain the exact existing ID');
if(body.action==='disable'){a.enabled=false;a.responder=null;a.default=false;if(fixture.responder.agent_id===a.record.id)fixture.responder={...fixture.responder,agent_id:'',manual:true,ready:false};}
else if(body.action==='update'){if(!body.harness||!body.dir?.startsWith('/'))throw Error('fixture: missing configuration must be entered explicitly');a.enabled=true;a.record.harness=body.harness;a.responder={chosen:true,manual:false,harness:body.harness,dir:body.dir,ready:true,harnesses:null};}
else throw Error('fixture: management must not create a new identity');fixture.overview.seq++;return {saved:true,published:true,note:''};}
throw Error('fixture: no agent change expected');}
if(p.startsWith('/api/agents'))return structuredClone(fixture.catalog);
if(p==='/api/assistant-setup'&&fixture.gate)await fixture.gate;
if(p==='/api/assistant-setup')return {local:true,harnesses:structuredClone(fixture.tools),...(body?{review_id:'rev-1',note:''}:{})};
if(picker && p.startsWith('/api/folders')){
 if(body) {
  if(body.name==='Exists')throw Error('That name already exists here.');
  if(fixture.hold)await new Promise(resolve=>fixture.release=resolve);
  return {name:body.name,path:body.path+'/'+body.name};
 }
 const path=new URL(p,location.origin).searchParams.get('path')||'/work';
 return {path,home:'/work',parent:path.slice(0,path.lastIndexOf('/'))||'/',dirs:[],can_create:true};
}
if(p==='/api/folders')return {path:'/home/sergey/explicit-repair',parent:'/home/sergey',home:'/home/sergey',roots:['/'],dirs:[],truncated:false};
if(p==='/api/groups/invitations')return [];if(p.startsWith('/api/typing/status'))return {send:false,scopes:[]};if(p.includes('/topics'))return {topics:[],placements:[]};if(p==='/api/approvals')return {questions:[],tasks:[]};return {};
}};
const base=picker==='office'?'/assets/skins/office/':'/assets/skins/comic/',manifest=await(await fetch(base+'skin.json')).json();
if(manifest.document){const css=new CSSStyleSheet();css.replaceSync(await(await fetch(base+manifest.document)).text());document.adoptedStyleSheets=[css];}
const shadow=document.querySelector('#skin').attachShadow({mode:'open'}),css=new CSSStyleSheet();css.replaceSync(await(await fetch(base+manifest.style)).text());shadow.adoptedStyleSheets=[css];
const skinRoot=document.createElement('div');skinRoot.className='skin-root';shadow.append(skinRoot);const module=await import(base+manifest.entry);await module.mount(skinRoot,host);window.ready=true;
`;
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  if (u.pathname === '/') { res.setHeader('Content-Type', 'text/html'); res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0}#skin{height:100dvh}</style><div id="skin"></div><script type="module" src="/boot.mjs"></script>'); return; }
  if (u.pathname === '/boot.mjs') { res.setHeader('Content-Type', 'text/javascript'); res.end(boot); return; }
  if (u.pathname.startsWith('/assets/')) {
    let file = path.resolve(root, '.' + u.pathname.slice(7));
    if (u.pathname.startsWith('/assets/skins/office/') && !fs.existsSync(file)) file = path.resolve(root, '.' + u.pathname.slice(7).replace('/skins/office/', '/skins/comic/'));
    if (file.startsWith(root + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) {
      res.setHeader('Content-Type', file.endsWith('.mjs') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : file.endsWith('.json') ? 'application/json' : file.endsWith('.woff2') ? 'font/woff2' : 'application/octet-stream');
      res.end(fs.readFileSync(file)); return;
    }
  }
  res.statusCode = 404; res.end('fixture route missing');
});

(async () => {
  let browser; const shots = [], timings = [];
  try {
    await new Promise((r) => server.listen(0, '127.0.0.1', r)); const origin = 'http://127.0.0.1:' + server.address().port;
    browser = await chromium.launch({ headless: true, executablePath: process.env.AGENTNET_CHROMIUM || '/usr/bin/chromium' });
    for (const width of [1280, 390]) {
      const context = await browser.newContext({ viewport: { width, height: 900 } }), page = await context.newPage(), errors = [];
      page.setDefaultTimeout(10000);
      await context.route('**/*', (r) => (new URL(r.request().url()).origin === origin ? r.continue() : r.abort()));
      page.on('pageerror', (e) => errors.push(e.stack));
      const requests = (route) => page.evaluate((route) => fixture.requests.filter((r) => r.path === route && r.body).map((r) => r.body), route);
      const fit = async () => assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'horizontal overflow');
      // Navigation now immediately paints its destination with a short entrance nudge.
      // Assert the stable screen, rather than a transient transform frame.
      const shot = async (name) => { await page.waitForTimeout(300); await fit(); const f = path.join(evidence, 'default-agent-' + name + '-' + width + '.png'); await page.screenshot({ path: f, fullPage: true }); shots.push(f); };
      await page.goto(origin); await page.waitForFunction(() => window.ready);
      await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Agents', exact: true }).click();

      // The default is a setting on an existing concrete row, with no extra chat.
      const yours = page.getByRole('region', { name: 'Your agents', exact: true });
      const card = yours.getByText('Default for requests without an agent', {exact:true}).locator('../..'); // the one-line setting and the choice that opens under it
      await yours.locator('article').filter({hasText:'Codex'}).filter({hasText:'Default'}).getByText('Default',{exact:true}).waitFor();
      assert.equal(await yours.locator('article').count(),3,'only one usable agent per harness is listed');
      assert.equal(await card.getByRole('button',{name:/Chat/}).count(),0,'default setting has no phantom chat');
      await card.getByRole('button', { name: 'Change default setting', exact: true }).click();
      await card.getByText('Answers for you', { exact: true }).waitFor();
      await shot('agents-card');
      await card.getByRole('button', { name: 'Cancel', exact: true }).click();
      await card.getByRole('button', { name: 'Change default setting', exact: true }).waitFor();
      assert.deepEqual(await requests('/api/responder'), [], 'Cancel saves nothing');

      // Choose your agents: the default agent first, with program, folder and state.
      await yours.getByRole('button', { name: 'Connect an agent', exact: true }).click();
      await page.getByRole('heading', { name: 'Choose your agents', exact: true }).waitFor();
      const def = page.getByRole('region', { name: 'Default agent', exact: true });
      await def.waitFor();
      const defText = await def.innerText();
      assert.match(defText, /Default agent\s*Ready/i);
      assert.match(defText, new RegExp('Codex works in ' + other));
      const codexTool = page.getByRole('checkbox', { name: 'Set up Codex', exact: true });
      assert((await def.boundingBox()).y < (await page.getByRole('checkbox', { name: 'Set up Claude Code', exact: true }).boundingBox()).y, 'default agent shows above the tools');
      assert(await codexTool.isChecked(), 'Codex starts chosen');

      // One Codex program, using the exact current configuration. The two
      // older saved rows are not presented as additional Codex agents.
      const codexItem = page.locator('li').filter({ has: codexTool });
      await codexItem.getByText('Codex is set up for chats, questions and approved tasks.', { exact: true }).waitFor();
      assert.equal(await codexItem.getByText(/agents run Codex/).count(), 0);
      assert.equal(await codexItem.locator('input[type=radio]:visible').count(), 0, 'saved configurations are collapsed');
      assert.match(await codexItem.innerText(), new RegExp(other));
      assert.doesNotMatch(await codexItem.innerText(), /Zenbook/);
      assert.equal(await codexItem.getByRole('button', {name:/Saved .* configurations/}).count(), 0, 'no duplicate configuration picker');
      await shot('choose');
      { const f = path.join(evidence, 'default-agent-codex-' + width + '.png'); await codexItem.screenshot({ path: f }); shots.push(f); }

      // Enter must not send a second request or drop focus on the page body.
      const button = name => page.getByRole('button', {name, exact:true});
      const focused = locator => locator.evaluate(el => el.matches(':focus'));
      const pressHeld = async (name, pending, {fail=false, move=false}={}) => {
        await page.evaluate(fail => {
          fixture.gate = new Promise((resolve,reject) => { fixture.release = () => {
            fixture.gate = null;
            if (fail) reject(Error('fixture: setup status unavailable')); else resolve();
          }; });
        }, fail);
        await button(name).focus();
        const start = Date.now();
        await page.keyboard.press('Enter'); await button(pending).waitFor();
        const feedbackMs = Date.now() - start;
        assert(feedbackMs < 1100, name + ' feedback took ' + feedbackMs + ' ms');
        timings.push({width, name, feedbackMs});
        await page.keyboard.press('Enter');
        await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
        assert(await focused(button(pending)), name + ' keeps focus while waiting');
        assert(await button(pending).isDisabled(), name + ' announces busy');
        const elsewhere = page.getByRole('navigation', {name:'Main'}).getByRole('button', {name:'Agents', exact:true});
        if (move) await elsewhere.focus();
        await page.evaluate(() => fixture.release());
        if (fail) await page.getByRole('alert').filter({hasText:'setup status unavailable'}).waitFor();
        if (fail || name === 'Check again') {
          await button(name).waitFor();
          assert(await focused(move ? elsewhere : button(name)), name + ' leaves focus where the reader put it');
        }
      };
      const statusReads = () => page.evaluate(() => fixture.requests.filter(r => r.path === '/api/assistant-setup' && !r.body).length);
      const beforeReads = await statusReads();
      await pressHeld('Check again', 'Looking…');
      await pressHeld('Check again', 'Looking…', {fail:true});
      await pressHeld('Check again', 'Looking…', {move:true});
      await page.getByRole('alert').waitFor({state:'detached'});
      assert.equal(await statusReads() - beforeReads, 3, 'one status read per press during duplicate input');
      assert.deepEqual(await requests('/api/assistant-setup'), [], 'Check again only reads');

      // Change the default agent right there: Claude, same folder.
      await def.getByRole('button', { name: 'Change default agent', exact: true }).click();
      await def.locator('label').filter({ hasText: 'Claude' }).filter({ hasText: 'Installed here' }).click();
      await shot('change-default');
      await def.getByRole('button', { name: 'Save', exact: true }).click();
      await def.getByText(new RegExp('Claude works in ' + other)).waitFor();
      assert.deepEqual(await requests('/api/responder'), [{ manual: false, harness: 'claude', dir: other }]);
      assert.match(await codexItem.innerText(), new RegExp(other), 'Codex keeps its exact identity after changing default harness');

      // Review keeps each current identity; applying creates no duplicate.
      await button('Check again').focus();
      await page.keyboard.press('Tab');
      assert(await focused(button('Review changes')), 'Tab reaches Review changes');
      await pressHeld('Review changes', 'Reading changes…', {fail:true});
      await page.keyboard.press('Enter');
      await page.getByRole('heading', { name: 'Check the changes', exact: true }).waitFor();
      const review = await page.getByRole('region', { name: 'Set up your agents', exact: true }).innerText();
      assert.match(review, /Existing setup: Codex/); assert.doesNotMatch(review, /Stays as it is: Zenbook|agents run Codex/);
      await shot('review');
      if (width === 390) await page.evaluate(() => { fixture.publishBlocked = true; });
      await pressHeld('Apply changes', 'Applying…');
      await page.getByRole('heading', { name: 'Agent setup saved', exact: true }).waitFor();
      assert.deepEqual((await requests('/api/agents')).map((b) => b.action), ['publish'], 'no agent is created, updated or turned off');
      assert.deepEqual((await requests('/api/assistant-setup')).map(b=>b.action),['review','review','apply'],'one refused review, one retry, one apply');
      if (width === 390) {
        await pressHeld('Share again', 'Sharing…', {fail:true});
        await page.evaluate(() => { fixture.publishBlocked = false; });
        await page.keyboard.press('Enter');
        await button('Share again').waitFor({state:'detached'});
        assert(await focused(button('Done')), 'focus moves to Done after confirmed publication');
        assert.deepEqual((await requests('/api/agents')).map(b=>b.action), ['publish','publish','publish']);
      }
      const unchanged=await page.evaluate(()=>fixture.catalog.agents.filter(a=>Object.values(fixture.ids).slice(0,5).includes(a.record.id)).map(a=>({record:a.record,responder:a.responder})));
      assert.deepEqual(unchanged,catalog.agents.map(a=>({record:a.record,responder:a.record.id===ids.claude?{...a.responder,dir:other}:a.responder})),'only the explicitly changed Claude working folder differs; all original IDs and retired records remain');

      // Selecting another existing concrete row changes only the default pointer.
      await page.getByRole('button', { name: 'Done', exact: true }).click();
      const piCard=yours.locator('article').filter({has:page.getByRole('button',{name:'Chat with Pi',exact:true})});
      await piCard.getByRole('button',{name:'Use as default',exact:true}).click();
      await page.waitForFunction(id=>fixture.responder.agent_id===id,ids.pi);
      await piCard.getByText('Default',{exact:true}).waitFor();
      assert.deepEqual(await requests('/api/responder'),[{manual:false,harness:'claude',dir:other},{agent_id:ids.pi,manual:false,harness:'',dir:''}]);
      assert.equal(await page.evaluate(()=>fixture.responder.agent_id),ids.pi,'default points to the exact existing Pi ID');
      assert.equal(await yours.locator('article').count(),3,'default changes never add a second identity for a harness');
      await page.getByRole('status').filter({hasText:'Pi answers requests'}).waitFor();
      assert.equal(await page.getByRole('status').filter({hasText:'Claude answers for you'}).count(), 0, 'superseded default is no longer announced');
      await shot('existing-default');
      await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name:'Settings', exact: true }).click();
      await page.getByRole('button', {name: /^Coding agents/}).click();
      await page.getByRole('heading', {name:'Coding agents',exact:true}).waitFor();
      await shot('settings');

      // Management is a collapsed repair surface, separate from active agents.
      // Reproduce an old ambiguous catalog without assigning a current Codex.
      await page.evaluate(()=>{
        fixture.managerMode=true;
        for(const id of [fixture.ids.legacyCodex,fixture.ids.codex,fixture.ids.zenbook]){
          const a=fixture.catalog.agents.find(a=>a.record.id===id);a.enabled=true;a.default=false;
          a.responder={chosen:true,manual:false,harness:'codex',dir:id===fixture.ids.zenbook?'/home/sergey/chosen-saved':'/home/sergey/older-saved',ready:true,harnesses:null};
        }
      });
      await pressHeld('Find them', 'Looking…', {fail:true});
      await page.keyboard.press('Enter');
      await page.getByRole('heading',{name:'Choose your agents',exact:true}).waitFor();
      const manager=page.getByRole('button',{name:'Manage saved setups',exact:true});await manager.waitFor();
      const exact=page.locator('[data-agent-setup="'+ids.zenbook+'"]');
      assert.equal(await exact.isVisible(),false,'saved configurations do not leak out of collapsed management');
      await manager.click();await exact.getByText('/home/sergey/chosen-saved',{exact:true}).waitFor();
      const writesBefore=(await requests('/api/agents')).length;
      await exact.getByRole('button',{name:'Use as current',exact:true}).click();
      await exact.getByText('Zenbook · Current',{exact:true}).waitFor();
      assert.equal(await page.evaluate(()=>fixture.responder.agent_id),ids.zenbook,'the clicked saved ID becomes current, not the first Codex record');
      assert.deepEqual((await requests('/api/responder')).at(-1),{agent_id:ids.zenbook,manual:false,harness:'',dir:''});
      assert.deepEqual(await page.evaluate(()=>fixture.catalog.agents.filter(a=>a.enabled&&a.record.harness==='codex').map(a=>a.record.id)),[ids.zenbook],'explicit selection resolves all legacy enabled duplicates');
      await exact.getByRole('button',{name:'Disable',exact:true}).click();
      await exact.getByText('Disabled',{exact:true}).waitFor();
      assert.equal(await page.evaluate(()=>fixture.catalog.agents.find(a=>a.record.id===fixture.ids.zenbook).responder),null,'disabled configuration really is unavailable');
      await exact.getByRole('button',{name:'Repair or enable',exact:true}).click();
      const repair=page.getByRole('dialog',{name:'Turn on Zenbook',exact:true});await repair.waitFor();
      const folder=repair.getByRole('group',{name:'Works in',exact:true});
      assert(await folder.getByText('No folder chosen yet',{exact:true}).isVisible(),'vanished responder is not cloned from another agent or guessed history');
      assert(await repair.getByRole('button',{name:'Turn on',exact:true}).isDisabled(),'explicit working folder is required');
      assert.equal(await repair.getByRole('radio',{name:/codex/i}).count(),1,'only the installed unoccupied program is offered');
      await folder.getByRole('button',{name:'Choose folder: Works in',exact:true}).click();
      const chooser=page.getByRole('dialog',{name:'Choose a folder',exact:true});await chooser.waitFor();
      await chooser.getByText('/home/sergey/explicit-repair',{exact:true}).waitFor();
      await chooser.getByRole('button',{name:'Use “explicit-repair”',exact:true}).click();
      await chooser.waitFor({state:'hidden'});await folder.getByText('/home/sergey/explicit-repair',{exact:true}).waitFor();
      await repair.getByRole('button',{name:'Turn on',exact:true}).click();
      await repair.waitFor({state:'hidden'});await exact.getByText('/home/sergey/explicit-repair',{exact:true}).waitFor();
      assert.deepEqual((await requests('/api/agents')).slice(writesBefore),[{action:'publish'},{action:'disable',id:ids.zenbook},{action:'update',id:ids.zenbook,harness:'codex',dir:'/home/sergey/explicit-repair'}]);
      assert.deepEqual(await page.evaluate(()=>fixture.catalog.agents.map(a=>a.record.id)),catalog.agents.map(a=>a.record.id),'all original current/retired IDs remain, without creating a setup');
      assert.equal(await exact.getByRole('button',{name:/Chat/}).count(),0,'management contains no active chat target');
      await shot('saved-setup-manager');
      assert.deepEqual(errors, []);
    }
    // Same picker on a narrow Office and wide Comic view. Synthetic Windows
    // host on Linux, no external requests and no real filesystem.
    for (const [skin,width] of [['comic',1280],['office',390]]) {
      const page = await browser.newPage({viewport:{width,height:850}});
      page.setDefaultTimeout(10000);
      await page.context().route('**/*', r => new URL(r.request().url()).origin===origin ? r.continue() : r.abort());
      await page.goto(origin+'?picker='+skin);
      const button = (name, scope=page) => scope.getByRole('button',{name,exact:true});
      const link = page.getByRole('link',{name:'Install Antigravity for Windows',exact:true});
      const snap = async name => {
        const file=path.join(evidence,skin+'-picker-'+name+'.png');
        await page.screenshot({path:file}); shots.push(file);
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      };
      await button('Agents',page.getByRole('navigation',{name:'Main'})).click();
      const hint = page.getByText(/PATH AgentNet started with.*relaunch.*restart/);
      const holdCheck = async scope => {
        await page.evaluate(()=>fixture.holdResponder=true);
        await button('Check installed programs',scope).click();
        await page.waitForFunction(()=>!!fixture.resumeResponder);
        await button('Checking programs…',scope).waitFor();
      };
      const releaseCheck = async fail => {
        await page.evaluate(fail=>fixture.resumeResponder(fail),fail);
        await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
      };
      const changeOverview = async () => {
        const before=await page.evaluate(()=>{
          const before=fixture.requests.filter(r=>r.path==='/api/approvals').length;
          fixture.notify({type:'change',seq:++fixture.overview.seq});
          return before;
        });
        // Permissions and the agent catalog subscribe to the same overview sequence.
        await page.waitForFunction(before=>fixture.requests.filter(r=>r.path==='/api/approvals').length>before,before);
      };
      await button('Change default setting').click();
      await hint.waitFor();
      await link.waitFor();
      assert.equal(await link.getAttribute('target'),'_blank');
      assert.match(await link.getAttribute('rel'),/noreferrer/);
      await button('Cancel').click();
      await button('New agent').click();
      const sheet=page.getByRole('dialog',{name:'New agent',exact:true});
      await link.waitFor();
      await sheet.getByLabel('Name',{exact:true}).fill('My agent');
      await button('Choose folder: Works in',sheet).click();
      await button('Use “work”').click();
      await holdCheck(sheet);
      await changeOverview();
      assert(await button('Checking programs…',sheet).isDisabled());
      await releaseCheck(true);
      await sheet.getByRole('alert').filter({hasText:'Cannot check programs'}).waitFor();
      await page.evaluate(()=>fixture.catalog.harnesses.at(-1).found=true);
      await holdCheck(sheet);
      await changeOverview();
      assert(await button('Checking programs…',sheet).isDisabled());
      // Hold the follow-up overview read. The explicit result must be usable first.
      await page.evaluate(()=>fixture.holdResponder=true);
      await releaseCheck(false);
      await page.waitForFunction(()=>!!fixture.resumeResponder);
      assert(await sheet.getByRole('radio',{name:/Antigravity/}).isEnabled());
      await releaseCheck(false);
      assert.equal(await sheet.getByRole('alert').count(),0);
      assert.equal(await sheet.getByLabel('Name',{exact:true}).inputValue(),'My agent');
      await sheet.getByText('/work',{exact:true}).waitFor();
      await button('Cancel',sheet).click();
      await page.evaluate(()=>fixture.catalog.harnesses.at(-1).found=false);
      await button('Connect an agent').click();
      const agy=page.getByRole('checkbox',{name:'Set up Antigravity'});
      assert(await agy.isDisabled());
      assert.equal(await link.getAttribute('href'),'https://antigravity.google/docs/getting-started/?app=antigravity&tab=cli');
      await hint.waitFor();
      await link.scrollIntoViewIfNeeded(); await snap('install');
      await page.getByRole('checkbox',{name:'Set up Pi',exact:true}).uncheck();
      await page.evaluate(()=>{
        fixture.catalog.harnesses.at(-1).found=true;
        fixture.tools.at(-1).detected=true;
      });
      await button('Check again').click();
      await link.waitFor({state:'detached'});
      assert(await agy.isEnabled());
      assert.equal(await page.getByRole('checkbox',{name:'Set up Pi',exact:true}).isChecked(),false);
      await agy.check();
      await button('Choose folder: Where Antigravity works').click();
      const picker=page.getByRole('dialog',{name:'Choose a folder',exact:true});
      const input=picker.getByLabel('Folder name');
      const writes=()=>page.evaluate(()=>fixture.requests.filter(r=>r.path==='/api/folders'&&r.body).map(r=>r.body));
      const newFolder=button('New folder',picker);
      const focused=locator=>locator.evaluate(el=>el.matches(':focus'));
      for(let i=0;i<10 && !await focused(newFolder);i++) await page.keyboard.press('Tab');
      assert(await focused(newFolder));
      await page.keyboard.press('Enter');
      assert(await button('Create folder').isDisabled());
      await page.keyboard.type('Discard me');
      await page.keyboard.press('Escape');
      await newFolder.waitFor();
      assert(await focused(newFolder),'Escape discards just the name and restores focus');
      await page.keyboard.press('Enter');
      assert.equal(await input.inputValue(),'');
      await page.keyboard.press('Tab');
      assert(await focused(button('Discard name')));
      await page.keyboard.press('Enter');
      assert(await focused(newFolder));
      assert.deepEqual(await writes(),[]);
      await page.keyboard.press('Enter');
      await page.keyboard.type('Exists');
      await page.keyboard.press('Tab');
      assert(await focused(button('Create folder')));
      await page.keyboard.press('Enter');
      await picker.getByRole('alert').filter({hasText:'already exists'}).waitFor();
      assert.equal(await input.inputValue(),'Exists');
      assert(await focused(input),'failed creation returns focus to the editable name');
      await snap('conflict');
      await page.keyboard.press('ControlOrMeta+a'); await page.keyboard.type('Outer'); await page.keyboard.press('Enter');
      await picker.getByText('/work/Outer',{exact:true}).waitFor();
      await button('New folder').click(); await input.fill('Late');
      await page.evaluate(()=>fixture.hold=true);
      const start=Date.now();
      await input.press('Enter'); await picker.getByRole('status').filter({hasText:'Creating'}).waitFor();
      const feedbackMs=Date.now()-start;
      assert(feedbackMs<1100); timings.push({width,name:'Create folder',feedbackMs});
      await page.keyboard.press('Enter');
      await button('Up').click();
      await picker.getByText('/work',{exact:true}).waitFor();
      await page.evaluate(()=>{fixture.hold=false;fixture.release();});
      await button('New folder').click(); await input.fill('Project'); await button('Create folder').click();
      await picker.getByText('/work/Project',{exact:true}).waitFor();
      await button('New folder').click(); await input.fill('Nested'); await button('Create folder').click();
      await picker.getByText('/work/Project/Nested',{exact:true}).waitFor();
      await snap('nested');
      await button('Use “Nested”').click();
      await picker.waitFor({state:'hidden'});
      await page.getByRole('region',{name:'Set up your agents'}).getByText('/work/Project/Nested',{exact:true}).waitFor();
      assert.deepEqual(await writes(),[{path:'/work',name:'Exists'},{path:'/work',name:'Outer'},{path:'/work/Outer',name:'Late'},{path:'/work',name:'Project'},{path:'/work/Project',name:'Nested'}]);
      assert.deepEqual(await page.evaluate(()=>fixture.requests.filter(r=>r.body&&['/api/agents','/api/assistant-setup','/api/responder'].includes(r.path))),[]);
      // A failed read cannot remove the inline choice or its retry. An older
      // responder snapshot must not roll back a later, confirmed default.
      await page.evaluate(()=>{
        const omp=fixture.catalog.harnesses.find(h=>h.name==='omp');
        omp.found=false;
        omp.install={os:'Windows',url:'https://github.com/can1357/oh-my-pi#install'};
      });
      await button('Check again').click();
      const panel=page.getByRole('region',{name:'Default agent',exact:true});
      await button('Change default agent',panel).click();
      await panel.locator('label').filter({hasText:'Claude'}).click();
      await holdCheck(panel);
      await releaseCheck(true);
      await panel.getByRole('alert').filter({hasText:'Cannot check programs'}).waitFor();
      assert(await panel.getByRole('radio',{name:/Claude/}).isChecked());
      await holdCheck(panel);
      await releaseCheck(false);
      assert.equal(await panel.getByRole('alert').count(),0);
      assert(await panel.getByRole('radio',{name:/Claude/}).isChecked());
      await holdCheck(panel);
      await button('Save',panel).click();
      await panel.getByText(new RegExp('Claude works in ' + other)).waitFor();
      await button('Check again').waitFor();
      await releaseCheck(false);
      assert.match(await panel.innerText(),new RegExp('Claude works in ' + other));
      await page.getByRole('region',{name:'Set up your agents'}).getByText('/work/Project/Nested',{exact:true}).waitFor();
      assert.deepEqual(await page.evaluate(()=>fixture.requests.filter(r=>r.path==='/api/responder'&&r.body).map(r=>r.body)),[{manual:false,harness:'claude',dir:other}]);
      await button('Back',page.getByRole('region',{name:'Set up your agents'})).click();
      const card=page.getByText('Default for requests without an agent',{exact:true}).locator('../..');
      await button('Change default setting',card).click();
      await card.locator('label').filter({hasText:'Pi'}).click();
      await holdCheck(card);
      await button('Save',card).click();
      await card.getByText(/^Pi · /).waitFor();
      await releaseCheck(false);
      assert.match(await card.innerText(),/Pi · /);
      assert.equal(await page.evaluate(()=>fixture.responder.agent_id),ids.pi);
      // The host also serves a standalone setup module for native integrations.
      if (skin==='comic') {
        await page.evaluate(async()=>{
          const {mountAssistantSetup}=await import('/assets/assistant-setup.mjs');
          const root=document.createElement('div'); document.body.replaceChildren(root);
          fixture.tools.at(-1).detected=false;
          fixture.catalog.harnesses.at(-1).found=false;
          await mountAssistantSetup({root,api:async(route,body)=>{
            if(body)throw Error('Unexpected setup write');
            return route==='/api/agents'?fixture.catalog:{local:true,harnesses:fixture.tools};
          }});
        });
        await button('Use AgentNet inside your tools').click();
        await link.waitFor();
        await hint.waitFor();
        await button('Check installed programs').focus();
        await page.keyboard.press('Shift+Tab');
        assert(await focused(link));
        assert((await link.boundingBox()).height>=44);
        assert(await link.evaluate(el=>el.matches(':focus-visible') && getComputedStyle(el).outlineWidth==='3px'));
        await page.evaluate(()=>fixture.catalog.harnesses.at(-1).found=true);
        await button('Check installed programs').click();
        await link.waitFor({state:'detached'});
        assert(await page.getByRole('checkbox',{name:'Connect Antigravity'}).isEnabled());
      }
      await page.close();
    }
    console.log(JSON.stringify({ ok: true, timings, shots }));
  } finally { if (browser) await browser.close(); server.close(); }
})().catch((e) => { console.error(e); process.exitCode = 1; });
