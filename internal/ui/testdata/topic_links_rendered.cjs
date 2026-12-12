// MEL-914: a link added in a topic shows only in that topic; Main and other
// topics show group-wide links only. The Links sheet makes scope explicit
// (this topic by default, or the whole group) and saves only that scope.
// Production Comic and Office packages over the public Host API with inert
// local data, at desktop and phone widths.
const fs = require('node:fs'), path = require('node:path'), http = require('node:http');
const assert = require('node:assert/strict');
const { chromium } = require(process.env.AGENTNET_PLAYWRIGHT);
const assets = path.resolve(process.env.MEL914_ASSETS || path.join(__dirname, '../static'));
const evidence = process.env.AGENTNET_SCREENSHOTS;
assert(evidence, 'AGENTNET_SCREENSHOTS must be outside the repository');
fs.mkdirSync(evidence, { recursive: true, mode: 0o700 });
const boot = `
const skin=new URL(location).searchParams.get('skin');
const conv='c'.repeat(64),at='2026-12-12T10:00:00Z',A='1'.repeat(32),B='2'.repeat(32);
const person=(label,address,key)=>({person:label.toLowerCase().padEnd(32,'a'),label,address,fingerprint:key,state:'pinned',devices:[{address,fingerprint:key}]});
const me=person('Ruslan','ruslan/desk','own-key'),peer=person('Sergey','sergey/laptop','peer-key');me.state='self';
const topics=[{id:A,title:'Listing images'},{id:B,title:'Ads report'}].map(t=>({...t,conv,last:t.title,last_at:at,count:1,unread:0,review:0,running:0,waiting:false,pending:false,state:'active',quiet_since:at}));
const msg=(id,body,topic)=>({id,lid:id,from:peer.address,dir:'in',body,kind:'message',at,state:'stored',actions:[],...(topic?{topic}:{})});
const messages=[msg('a'.repeat(32),'Main flow message'),...topics.map(t=>msg(t.id.replace(/./g,'d').slice(0,31)+t.id[0],t.title+' message',t.id))];
let groupLinks=[{name:'Group drive',url:'https://example.com/group-drive'}],groupRev=3;
let topicMap={[A]:{links:[{name:'Repo',url:'https://github.com/example/repo'},{name:'A only',url:'https://example.com/a-only'}],rev:2,writer:'own-key'},[B]:{links:[{name:'Repo',url:'https://github.com/example/repo'}],rev:1,writer:'own-key'}};
const resources=()=>{const topics={},topic_meta={};for(const [id,v] of Object.entries(topicMap)){topic_meta[id]={rev:v.rev,writer:v.writer};if(v.links.length)topics[id]=v.links;}return {links:groupLinks,topics,topic_meta,rev:groupRev,writer:'own-key',lid:'f'.repeat(32)};};
const thread=()=>({id:conv,kind:'group',title:'Amazon_team',peer:{label:'Amazon_team',address:'',state:''},role:'member',members:[{...me},{...peer,admin:true}],frozen:'',agents:[],guests:[],topics,messages,resources:resources()});
const overview={version:'fixture',topic_list:true,seq:1,me:{address:me.address,fingerprint:me.fingerprint},person:me,persons:true,agents:true,files:false,controls:false,role:'person',people:[peer],review:[],links:[],reminders:[],threads:[],topics:[],dms:[{id:conv,kind:'group',title:'Amazon_team',peer:{label:'Amazon_team',address:'',state:''},count:3,unread:0}],directory:{current:true,members:[{address:me.address,presence:'connected'},{address:peer.address,presence:'connected'}]},quarantine:[]};
window.fixture={saves:[],delayMs:0,failNext:false,release:null,peerUpdateTopic:(id,links)=>{const cur=topicMap[id]||{links:[],rev:0,writer:''};topicMap[id]={links:links.map(l=>({name:l.name,url:l.url})),rev:cur.rev+1,writer:'peer-key'};changed&&changed({keys:['c:'+conv]});}};let open,changed;
const host={version:1,platform:'daemon',workspace:{id:'default',name:'MEL-914 fixture',endpoint:location.origin,address:me.address,realm:'',state:'enrolled'},workspaces:null,skins:[],onSkinsChange(){return()=>{};},onOpen(fn){open=fn;},listen(fn){changed=fn;return()=>{};},stage:async()=>{throw Error('No fixture files');},file:async()=>{throw Error('No fixture files');},api:async(p,body)=>{
 if(p.startsWith('/api/dm/resources')){
  fixture.saves.push(structuredClone(body));
  if(fixture.delayMs>0)await new Promise(r=>{fixture.release=r;setTimeout(r,fixture.delayMs);});
  if(fixture.failNext){fixture.failNext=false;throw Object.assign(Error('Simulated save failure'),{status:500});}
  const scope=body.topic||'';
  if(!scope){if(body.rev!==groupRev)throw Object.assign(Error('Resources changed'),{status:409});groupLinks=body.links.map(l=>({name:l.name,url:l.url}));groupRev++;}
  else{const cur=topicMap[scope]||{links:[],rev:0,writer:''};if(body.rev!==cur.rev||body.writer!==cur.writer)throw Object.assign(Error('Resources changed'),{status:409});topicMap[scope]={links:body.links.map(l=>({name:l.name,url:l.url})),rev:cur.rev+1,writer:'own-key'};}
  return resources();
 }
 if(p.startsWith('/api/overview'))return structuredClone(overview);
 if(p.startsWith('/api/dm?'))return thread();
 if(p.startsWith('/api/topics?'))return {topics:structuredClone(topics),matched:topics.length};
 if(p.startsWith('/api/agents'))return {host:peer.address,local:false,agents:[],sessions:[]};
 if(p.includes('/groups/invitations'))return [];
 if(p.startsWith('/api/typing/status'))return {send:false,scopes:[]};
 return {};
}};
const base='/assets/skins/'+skin+'/',manifest=await(await fetch(base+'skin.json')).json();
if(manifest.document){const css=new CSSStyleSheet();css.replaceSync((await(await fetch(base+manifest.document)).text()).replaceAll('url(m/','url('+base+'m/'));document.adoptedStyleSheets=[css];}
const shadow=document.querySelector('#skin').attachShadow({mode:'open'}),css=new CSSStyleSheet();css.replaceSync(await(await fetch(base+manifest.style)).text());shadow.adoptedStyleSheets=[css];
const root=document.createElement('div');root.className='skin-root';shadow.append(root);await(await import(base+manifest.entry)).mount(root,host);
window.openChat=()=>open(conv,'conversation');window.ready=true;
`;
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  if (u.pathname === '/') { res.setHeader('Content-Type', 'text/html'); res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1,interactive-widget=resizes-content"><style>body{margin:0}#skin{height:100dvh}</style><div id="skin"></div><script type="module" src="/boot.mjs"></script>'); return; }
  if (u.pathname === '/boot.mjs') { res.setHeader('Content-Type', 'text/javascript'); res.end(boot); return; }
  if (u.pathname.startsWith('/assets/')) {
    let file = path.resolve(assets, '.' + u.pathname.slice(7));
    // As static/skins.go serves them: Office's unchanged files are Comic's.
    const office = path.join(assets, 'skins/office') + path.sep;
    if (file.startsWith(office) && !fs.existsSync(file)) file = path.join(assets, 'skins/comic', file.slice(office.length));
    if (file.startsWith(assets + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) {
      res.setHeader('Content-Type', file.endsWith('.mjs') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : file.endsWith('.json') ? 'application/json' : 'application/octet-stream');
      res.end(fs.readFileSync(file)); return;
    }
  }
  res.statusCode = 404; res.end('No fixture route');
});


(async () => {
  let browser;
  const errors = [];let passed = 0;
  try {
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const origin = 'http://127.0.0.1:' + server.address().port;
    browser = await chromium.launch({ headless: true, executablePath: process.env.AGENTNET_CHROMIUM || '/usr/bin/chromium', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
    const A = '1'.repeat(32), B = '2'.repeat(32);
    for (const skin of ['comic', 'office']) for (const phone of [false, true]) {
      const tag = skin + (phone ? '-phone' : '-desktop');
      const ctx = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' } : { viewport: { width: 1280, height: 860 }, reducedMotion: 'reduce' });
      await ctx.route('**/*', r => new URL(r.request().url()).origin === origin ? r.continue() : r.abort());
      const page = await ctx.newPage(); page.setDefaultTimeout(10000);
      page.on('pageerror', e => errors.push(tag + ': ' + e.stack));
      page.on('console', m => { if (m.type() === 'error') errors.push(tag + ': console ' + m.text()); });
      const click = l => phone ? l.tap() : l.click();
      const links = async () => { await click(page.getByRole('button', { name: 'Links', exact: true }).first()); const d = page.getByRole('dialog'); await d.waitFor(); return d; };
      const closeSheet = async d => { await click(d.getByRole('button', { name: 'Close', exact: true }).last()); await d.waitFor({ state: 'detached' }); };
      const titles = { [A]: 'Listing images', [B]: 'Ads report' };
      // Open a topic the way a person does: its chip when the bar shows it,
      // else from All topics (a phone bar may show fewer chips).
      const topic = async id => {
        const chip = page.locator('[data-part="topic-bar"] button[data-topic="' + id + '"]');
        if (await chip.count() && await chip.first().isVisible()) await click(chip.first());
        else {
          await click(page.locator('[data-part="topic-bar"] button[aria-haspopup="dialog"], [data-part="topic-bar"] button[aria-label^="All topics"]').first());
          await click(page.getByRole('dialog').getByText(titles[id], { exact: true }).first());
        }
        await page.waitForFunction(id => document.querySelector('#skin').shadowRoot.querySelector('[data-part="topic-bar"] [data-topic="' + id + '"][aria-current="true"]'), id);
      };
      try {
        await page.goto(origin + '/?skin=' + skin);
        await page.waitForFunction(() => window.ready); await page.evaluate(() => openChat());
        await page.locator('[data-part="topic-bar"]').waitFor();
        // Main: group-wide links only, no topic's own link.
        let d = await links();
        await d.getByRole('heading', { name: 'Group links' }).waitFor();
        assert.equal(await d.getByRole('link', { name: /Group drive/ }).count(), 1, tag + ': Main shows group links');
        assert.equal(await d.getByRole('link', { name: /A only|Repo/ }).count(), 0, tag + ': Main shows a topic link');
        await click(d.getByRole('button', { name: 'Edit links' }));
        await d.getByText('These links show in Main and every topic of the group.').waitFor();
        assert.equal(await d.getByRole('radio').count(), 0, tag + ': Main offers a topic scope');
        await click(d.getByRole('button', { name: 'Cancel edit' }));
        await closeSheet(d);
        // Topic A: its own links and group-wide links, never topic B's.
        await topic(A);
        d = await links();
        const own = d.getByRole('region', { name: 'This topic’s links' }), group = d.getByRole('region', { name: 'Whole group links' });
        assert.equal(await own.getByRole('link').count(), 2, tag + ': topic A own links');
        assert.equal(await own.getByRole('link', { name: /A only/ }).count(), 1);
        assert.equal(await group.getByRole('link').count(), 1, tag + ': topic A group links');
        await page.screenshot({ path: path.join(evidence, 'mel914-' + tag + '-topic-a.png') });
        // Add a link: scope defaults to this topic, and only this topic is saved.
        await click(d.getByRole('button', { name: 'Edit links' }));
        assert.equal(await d.getByRole('radio', { name: /This topic only/ }).isChecked(), true, tag + ': default scope is this topic');
        assert.equal(await d.getByRole('radio', { name: /Whole group/ }).isChecked(), false);
        await click(d.getByRole('button', { name: 'Add link' }));
        await d.getByRole('textbox', { name: 'Name' }).nth(2).fill('Spec');
        await d.getByRole('textbox', { name: 'URL' }).nth(2).fill('https://example.com/spec');
        // A changed draft keeps its scope until saved or cancelled.
        assert.equal(await d.getByRole('radio', { name: /Whole group/ }).isDisabled(), true, tag + ': scope locked while edited');
        await page.screenshot({ path: path.join(evidence, 'mel914-' + tag + '-edit-topic.png') });
        // Delayed backend (500ms): Save shows immediate local update + "Saving…"
        // and Close remains immediately enabled while the request is still in flight.
        await page.evaluate(() => { fixture.delayMs = 500; });
        const t0 = Date.now();
        await click(d.getByRole('button', { name: 'Save topic links' }));
        await d.getByRole('region', { name: 'This topic’s links' }).getByRole('link', { name: /Spec/ }).waitFor();
        await d.getByText('Saving…', { exact: true }).waitFor();
        const feedback = Date.now() - t0;
        assert.equal(await d.getByRole('button', { name: 'Close', exact: true }).last().isEnabled(), true, tag + ': Close must stay enabled while saving');
        await closeSheet(d); // closes immediately before the 500ms backend completes!
        await page.evaluate(() => { fixture.delayMs = 0; });
        await page.waitForTimeout(550);
        let saves = await page.evaluate(() => fixture.saves);
        assert.deepEqual(saves.at(-1), { conv: 'c'.repeat(64), topic: A, links: [{ name: 'Repo', url: 'https://github.com/example/repo' }, { name: 'A only', url: 'https://example.com/a-only' }, { name: 'Spec', url: 'https://example.com/spec' }], rev: 2, writer: 'own-key' }, tag + ': topic save');
        // Failing backend: shows explicit Not saved error, restores confirmed links, Retry succeeds!
        d = await links();
        await d.getByRole('region', { name: 'This topic’s links' }).getByRole('link', { name: /Spec/ }).waitFor();
        await click(d.getByRole('button', { name: 'Edit links' }));
        await click(d.getByRole('radio', { name: /Whole group/ }));
        assert.equal(await d.getByRole('textbox', { name: 'Name' }).count(), 1, tag + ': group draft holds group links');
        await click(d.getByRole('button', { name: 'Add link' }));
        await d.getByRole('textbox', { name: 'Name' }).nth(1).fill('Calendar');
        await d.getByRole('textbox', { name: 'URL' }).nth(1).fill('https://example.com/calendar');
        await page.evaluate(() => { fixture.failNext = true; });
        await click(d.getByRole('button', { name: 'Save group links' }));
        await d.getByText(/Not saved:.*Simulated save failure/).waitFor();
        assert.equal(await d.getByRole('region', { name: 'Whole group links' }).getByRole('link', { name: /Calendar/ }).count(), 0, tag + ': failed save restored confirmed list');
        await click(d.getByRole('button', { name: 'Retry', exact: true }));
        await d.getByRole('region', { name: 'Whole group links' }).getByRole('link', { name: /Calendar/ }).waitFor();
        await page.waitForTimeout(100);
        await closeSheet(d);
        saves = await page.evaluate(() => fixture.saves);
        assert.deepEqual(saves.at(-1), { conv: 'c'.repeat(64), links: [{ name: 'Group drive', url: 'https://example.com/group-drive' }, { name: 'Calendar', url: 'https://example.com/calendar' }], rev: 3, writer: 'own-key' }, tag + ': group save');
        // Topic B: group links (both) and its own Repo; never topic A's.
        await topic(B);
        d = await links();
        const ownB = d.getByRole('region', { name: 'This topic’s links' });
        await d.getByRole('region', { name: 'Whole group links' }).getByRole('link', { name: /Calendar/ }).waitFor();
        assert.equal(await ownB.getByRole('link').count(), 1, tag + ': topic B own links');
        assert.equal(await d.getByRole('link', { name: /A only|Spec/ }).count(), 0, tag + ': topic A link leaked into B');
        await page.screenshot({ path: path.join(evidence, 'mel914-' + tag + '-topic-b.png') });
        // Conflict on Retry: fail a Topic B save at rev 1, have a peer update
        // Topic B to rev 2 ("Peer runbook"), then click Retry. Retry MUST send
        // the original rev 1 / own-key (getting 409) and NEVER erase Peer runbook;
        // Edit draft MUST surface the conflict notice.
        await click(d.getByRole('button', { name: 'Edit links' }));
        await click(d.getByRole('button', { name: 'Add link' }));
        await d.getByRole('textbox', { name: 'Name' }).nth(1).fill('Stale draft');
        await d.getByRole('textbox', { name: 'URL' }).nth(1).fill('https://example.com/stale');
        await page.evaluate(() => { fixture.failNext = true; });
        await click(d.getByRole('button', { name: 'Save topic links' }));
        await d.getByText(/Not saved:.*Simulated save failure/).waitFor();
        await page.evaluate(id => { fixture.peerUpdateTopic(id, [{ name: 'Repo', url: 'https://github.com/example/repo' }, { name: 'Peer runbook', url: 'https://example.com/peer' }]); }, B);
        await ownB.getByRole('link', { name: /Peer runbook/ }).waitFor();
        await d.getByText(/Links changed while your save failed/).waitFor();
        await click(d.getByRole('button', { name: 'Retry', exact: true }));
        await d.getByText(/Not saved:.*Resources changed/).waitFor();
        saves = await page.evaluate(() => fixture.saves);
        assert.equal(saves.at(-1).rev, 1, tag + ': Retry must send original rev 1, not peer rev 2');
        assert.equal(saves.at(-1).writer, 'own-key', tag + ': Retry must send original writer');
        assert.equal(await ownB.getByRole('link', { name: /Peer runbook/ }).count(), 1, tag + ': peer link preserved after stale Retry');
        await click(d.getByRole('button', { name: 'Edit draft', exact: true }));
        await d.getByText(/The links changed while you were editing/).waitFor();
        await click(d.getByRole('button', { name: 'Discard draft and load latest links' }));
        await click(d.getByRole('button', { name: 'Cancel edit' }));
        await closeSheet(d);
        console.log(JSON.stringify({ tag, saveToClosedMs: feedback }));
        assert.ok(feedback < 1100, tag + ': save feedback ' + feedback + ' ms');
        passed++;
      } catch (e) { throw new Error(tag + ': ' + e.message + '\n' + errors.join('\n')); } finally { await ctx.close(); }
    }
    assert.deepEqual(errors, []);
    console.log('PASS MEL-914 topic links ' + passed + ' skin/viewport combinations');
  } finally {
    if (browser) await browser.close();
    server.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
