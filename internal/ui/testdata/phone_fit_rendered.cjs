// MEL-887: a phone group chat with an agent, several topics and group links
// keeps every header action on screen at 320–412 px, portrait and landscape,
// at default and enlarged text (Android WebView's font scale, simulated by
// scaling every font size of the skin), in Comic and Office; and focusing the
// composer changes no geometry of the header, topic bar or composer row.
// Production skin packages over the public Host API with inert local data.
const fs = require('node:fs'), path = require('node:path'), http = require('node:http');
const assert = require('node:assert/strict');
const { chromium } = require(process.env.AGENTNET_PLAYWRIGHT);
const assets = path.resolve(process.env.MEL887_ASSETS || path.join(__dirname, '../static'));
const evidence = process.env.AGENTNET_SCREENSHOTS;
assert(evidence, 'AGENTNET_SCREENSHOTS must be outside the repository');
fs.mkdirSync(evidence, { recursive: true, mode: 0o700 });
const boot = `
const skin=new URL(location).searchParams.get('skin'),kind=new URL(location).searchParams.get('kind');
const conv='c'.repeat(64),at='2026-12-03T10:00:00Z';
const person=(label,address,key)=>({person:label.toLowerCase().padEnd(32,'a'),label,address,fingerprint:key,state:'pinned',devices:[{address,fingerprint:key}]});
const me=person('Ruslan','ruslan/phone','own-key'),peer=person('Sergey','sergey/laptop','peer-key'),third=person('Vitalii','vitalii/desktop','third-key');me.state='self';
const titles=['Amazon listing images review','Weekly ads report','Inventory reorder','Pricing check'];
const topics=titles.map((title,i)=>({id:String(i+1).repeat(32),conv,title,last:title,last_at:at,count:1,unread:i===2?2:0,review:0,running:0,waiting:false,pending:false,state:'active',quiet_since:at}));
const msg=(id,body,topic)=>({id,lid:id,from:peer.address,dir:'in',body,kind:'message',at,state:'stored',actions:[],...(topic?{topic}:{})});
const messages=[msg('a'.repeat(32),'Main flow message'),...topics.map((t,i)=>msg(t.id,t.title+' message',t.id))];
const agent={pid:'8'.repeat(32),agent_id:'7'.repeat(32),host:peer,name:'Pi',member:true,state:'active',state_text:'Active',inviter:peer,invited:at,host_here:false,can_ask:true,can_dismiss:true,shared:[],held:0,missing:0};
const thread={id:conv,kind:'group',title:'Amazon_team',peer:{label:'Amazon_team',address:'',state:''},role:'member',members:[{...me},{...peer,admin:true},third],frozen:'',agents:[agent],guests:[],topics,messages,resources:{rev:1,writer:'',links:[{name:'Drive',url:'https://example.com/drive'}]}};
// A two-person chat with topics: no links, no agent, the same header actions.
if(kind==='dm')Object.assign(thread,{kind:'dm',title:'',peer,members:[{...me},peer],agents:[],resources:undefined});
const overview={version:'fixture',topic_list:true,seq:1,me:{address:me.address,fingerprint:me.fingerprint},person:me,persons:true,agents:true,files:false,controls:false,role:'person',people:[peer,third],review:[],links:[],reminders:[],threads:[],topics:[],dms:[{id:conv,kind:thread.kind,title:thread.title,peer:thread.peer,count:5,unread:0}],directory:{current:true,members:[{address:me.address,presence:'connected'},{address:peer.address,presence:'connected'}]},quarantine:[]};
window.fixture={requests:[]};let open,changed;
window.markRead=()=>{for(const t of topics)t.unread=0;changed?.({type:'change',seq:++overview.seq});};
const host={version:1,platform:'daemon',workspace:{id:'default',name:'MEL-887 fixture',endpoint:location.origin,address:me.address,realm:'',state:'enrolled'},workspaces:null,skins:[],onSkinsChange(){return()=>{};},onOpen(fn){open=fn;},listen(fn){changed=fn;return()=>{};},stage:async()=>{throw Error('No fixture files');},file:async()=>{throw Error('No fixture files');},api:async(p,body)=>{
 fixture.requests.push({path:p,body});const url=new URL(p,location.origin);
 if(p.startsWith('/api/overview'))return structuredClone(overview);
 if(p.startsWith('/api/dm?'))return structuredClone(thread);
 if(p.startsWith('/api/topics?'))return {topics:structuredClone(topics),matched:topics.length};
 if(p.startsWith('/api/agents'))return {host:peer.address,local:false,agents:[],sessions:[]};
 if(p.includes('/groups/invitations'))return [];
 if(p.startsWith('/api/typing/status'))return {send:false,scopes:[]};
 return {};
}};
const base='/assets/skins/'+skin+'/',manifest=await(await fetch(base+'skin.json')).json();
if(manifest.document){const css=new CSSStyleSheet();css.replaceSync((await(await fetch(base+manifest.document)).text()).replaceAll('url(m/','url('+base+'m/'));document.adoptedStyleSheets=[css];}
const shadow=document.querySelector('#skin').attachShadow({mode:'open'}),css=new CSSStyleSheet();css.replaceSync(await(await fetch(base+manifest.style)).text());shadow.adoptedStyleSheets=[css];
// Android WebView scales every font size (px included) by the system font
// scale, and nothing else: here every font size of the skin (px, and
// Tailwind's rem --text-* sizes); spacing and boxes stay as they are.
window.textScale=(scale)=>{
 if(scale===1)return;
 const extra=new CSSStyleSheet(),out=[];
 const size=v=>{const m=/^(-?[0-9.]+)(px|rem)$/.exec(v.trim());return m?(m[1]*(m[2]==='rem'?16:1)*scale)+'px':'';};
 const walk=(rules,wrap)=>{for(const r of rules){
  if(r.cssRules&&!r.style){const head=r.cssText.slice(0,r.cssText.indexOf('{'));walk(r.cssRules,s=>wrap(head+'{'+s+'}'));continue;}
  if(!r.style)continue;const decl=[];
  for(const prop of r.style){if(!(prop==='font-size'||/^--text-[a-z0-9]+$/.test(prop)))continue;const v=size(r.style.getPropertyValue(prop));if(v)decl.push(prop+':'+v);}
  if(decl.length)out.push(wrap(r.selectorText+'{'+decl.join(';')+'}'));
 }};
 walk(css.cssRules,s=>s);extra.replaceSync(out.join('\\n'));shadow.adoptedStyleSheets=[css,extra];
};
window.textScale(Number(new URL(location).searchParams.get('text'))||1);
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

// Geometry of the phone chat's rows and the header's controls, from the shadow tree.
const measure = () => {
  const root = document.querySelector('#skin').shadowRoot, vw = document.documentElement.clientWidth;
  const box = el => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), r: Math.round(r.right) }; };
  const head = root.querySelector('[data-part="conversation-head"]'), bar = root.querySelector('[data-part="topic-bar"]');
  const composer = root.querySelector('form[data-part="composer"]'), tools = root.querySelector('[data-part="composer-tools"]');
  const controls = [...head.querySelectorAll('button')].filter(b => b.getBoundingClientRect().width > 0).map(b => ({ name: b.getAttribute('aria-label') || b.textContent.trim(), ...box(b), scroll: b.scrollWidth > b.clientWidth + 1 }));
  // The tap target: how many px of a vertical line through the control's
  // centre land on it (a 36 px chip extends its target with ::before).
  const hit = b => { const r = b.getBoundingClientRect(), x = r.left + r.width / 2; let n = 0; for (let y = Math.floor(r.top) - 8; y <= r.bottom + 8; y++) { const e = root.elementFromPoint(x, y); if (e && b.contains(e)) n++; } return n; };
  const hitX = b => { const r = b.getBoundingClientRect(), y = r.top + r.height / 2; let n = 0; for (let x = Math.floor(r.left) - 8; x <= r.right + 8; x++) { const e = root.elementFromPoint(x, y); if (e && b.contains(e)) n++; } return n; };
  const barControls = [...bar.querySelectorAll('button')].map(b => ({ name: b.getAttribute('aria-label') || b.textContent.trim(), ...box(b), hit: hit(b), hitX: hitX(b), rw: b.getBoundingClientRect().width, rh: b.getBoundingClientRect().height }));
  const timeline = root.querySelector('[data-part="conversation"]');
  return { vw, vh: innerHeight, pageScroll: document.documentElement.scrollWidth - vw, head: box(head), headScroll: head.scrollWidth - head.clientWidth,
    guest: box(head.parentElement.querySelector('.bg-guest-bg')), bar: box(bar), barScroll: bar.scrollWidth - bar.clientWidth, composer: box(composer), tools: box(tools),
    controls, barControls, conversation: box(timeline),
    // Text taller than its row: a fixed-height row clips or spills it.
    vclip: [head, head.parentElement.querySelector('.bg-guest-bg'), bar, tools].filter(Boolean).map(el => Math.max(0, ...[el, ...el.querySelectorAll('*')].map(e => e.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom))).map(Math.round) };
};

(async () => {
  let browser;
  const errors = [];let passed = 0;
  try {
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const origin = 'http://127.0.0.1:' + server.address().port;
    browser = await chromium.launch({ headless: true, executablePath: process.env.AGENTNET_CHROMIUM || '/usr/bin/chromium', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
    // The corners of the range: narrowest and widest phones, default and 2x text.
    const skins = ['comic', 'office'], widths = [320, 412], texts = [1, 2];
    const cells = [];
    for (const skin of skins) {
      for (const text of texts) for (const width of widths) for (const landscape of [false, true]) cells.push({ skin, text, width, landscape, kind: 'group' });
      // The other chat kind at the tightest cell (AGENTS.md: every chat kind).
      cells.push({ skin, text: texts[texts.length - 1], width: widths[0], landscape: false, kind: 'dm' });
    }
    for (const { skin, text, width, landscape, kind } of cells) {
      // Landscape phones: the short side is the height (a 412 px wide phone is ~915 px long).
      const viewport = landscape ? { width: Math.round(width * 2.2), height: width } : { width, height: Math.round(width * 2.1) };
      const tag = skin + '-' + kind + '-' + width + (landscape ? 'l' : 'p') + '-text' + text;
      const ctx = await browser.newContext({ viewport, isMobile: true, hasTouch: true, reducedMotion: 'reduce', colorScheme: 'light' });
      await ctx.route('**/*', r => new URL(r.request().url()).origin === origin ? r.continue() : r.abort());
      const page = await ctx.newPage(); page.setDefaultTimeout(10000);
      page.on('pageerror', e => errors.push(tag + ': ' + e.stack));
      page.on('response', r => { if (r.status() >= 400) errors.push(tag + ': HTTP ' + r.status() + ' ' + r.url()); });
      page.on('console', m => { if (m.type() === 'error') errors.push(tag + ': console ' + m.text()); });
      try {
        await page.goto(origin + '/?skin=' + skin + '&kind=' + kind + '&text=' + text);
        await page.waitForFunction(() => window.ready); await page.evaluate(() => openChat());
        await page.locator('[data-part="topic-bar"]').waitFor();
        // Open a topic the way a person does: its chip when the bar shows one,
        // else from All topics. Reading it clears its unread count (a push).
        const chip = page.locator('[data-part="topic-bar"] button[data-topic]').first();
        if (await chip.count()) await chip.tap();
        else {
          await page.locator('[data-part="topic-bar"] button[aria-haspopup="dialog"], [data-part="topic-bar"] button[aria-label^="All topics"]').first().tap();
          await page.getByRole('dialog').getByText('Amazon listing images review', { exact: true }).first().tap();
        }
        await page.waitForTimeout(300);
        const tapped = await page.evaluate(measure);
        await page.evaluate(() => markRead());
        await page.waitForTimeout(300);
        const before = await page.evaluate(measure);
        await page.screenshot({ path: path.join(evidence, tag + '.png') });
        // Tap the message field, as the keyboard starts to open on a phone.
        // The tapped topic chip still has focus.
        const field = page.getByRole('form', { name: 'Write a message' }).getByRole('textbox');
        await field.tap();
        await page.waitForTimeout(400);
        const focused = await page.evaluate(measure);
        await field.fill('Draft kept');
        // The keyboard: Android's adjustResize shortens the WebView.
        await page.setViewportSize({ width: viewport.width, height: Math.round(viewport.height * (landscape ? 0.45 : 0.55)) });
        await page.waitForTimeout(400);
        const keyboard = await page.evaluate(measure);
        await page.screenshot({ path: path.join(evidence, tag + '-keyboard.png') });
        passed++;
        const geometry = m => ({ head: m.head && [m.head.y, m.head.h], guest: m.guest && [m.guest.y, m.guest.h], bar: [m.bar.y, m.bar.h], tools: [m.tools.y, m.tools.h], chips: m.barControls.map(c => [c.name, c.x, c.w]) });
        console.log(JSON.stringify({ tag, head: before.head.h, guest: before.guest?.h, bar: before.bar.h, composer: before.composer.h, vh: before.vh, headScroll: before.headScroll, vclip: before.vclip.join('/'),
          controls: before.controls.map(c => c.name.slice(0, 14) + '@' + c.x + '-' + c.r + 'x' + c.h).join(' '), readMoved: JSON.stringify(tapped.barControls.map(c => [c.name, c.x])) !== JSON.stringify(before.barControls.map(c => [c.name, c.x])),
          focus: JSON.stringify(geometry(before)) === JSON.stringify(geometry(focused)) ? 'same' : 'CHANGED' }));
        const vw = before.vw;
        assert.ok(before.pageScroll <= 0, tag + ': page scrolls sideways by ' + before.pageScroll);
        assert.ok(before.headScroll <= 0, tag + ': header overflows by ' + before.headScroll);
        for (const c of before.controls) {
          assert.ok(c.x >= 0 && c.r <= vw, tag + ': header control "' + c.name + '" clipped at ' + c.x + '–' + c.r + ' of ' + vw);
          assert.ok(c.h >= 44 && c.w >= 44, tag + ': header control "' + c.name + '" tap target ' + c.w + 'x' + c.h);
        }
        for (const name of ['Back to chats', 'Bring someone in', 'More', ...(kind === 'group' ? ['Links'] : [])]) assert.ok(before.controls.some(c => c.name === name), tag + ': ' + name + ' missing');
        for (let i = 1; i < before.controls.length; i++) assert.ok(before.controls[i].x >= before.controls[i - 1].r - 1, tag + ': header controls overlap: ' + before.controls[i - 1].name + ' / ' + before.controls[i].name);
        for (const c of before.barControls) assert.ok(c.x >= 0 && c.r <= vw && c.hit >= 44 && c.hitX >= 44, tag + ': topic control "' + c.name + '" ' + JSON.stringify(c));
        // The person chat's New topic button itself is 44x44: no pseudo-element extension.
        if (kind === 'dm') { const n = before.barControls.find(c => c.name === 'New topic'); assert.ok(n && n.rw >= 44 && n.rh >= 44, tag + ': New topic box ' + JSON.stringify(n)); }
        assert.deepEqual(before.vclip, before.vclip.map(() => 0), tag + ': text spills out of its row (enlarged text)');
        // Focus changes nothing above or around the field.
        assert.deepEqual(geometry(focused), geometry(before), tag + ': layout changed on message field focus');
        // With the keyboard up: the field keeps focus and its draft, above the keyboard.
        assert.equal(await field.inputValue(), 'Draft kept', tag + ': draft kept');
        assert.equal(await field.evaluate(el => el.getRootNode().activeElement === el), true, tag + ': field keeps focus');
        // In landscape the keyboard leaves ~150 px, less than the header and
        // bars above the field: a known gap, not asserted here.
        if (!landscape) assert.ok(keyboard.composer.y + keyboard.composer.h <= keyboard.vh + 1 && keyboard.pageScroll <= 0, tag + ': composer above the keyboard ' + JSON.stringify(keyboard.composer) + ' of ' + keyboard.vh);
        if (!landscape && text === 1) {
          // Compact on a phone: header, guest bar, topics and composer
          // together leave the messages close to two thirds of the screen
          // (before MEL-887: 283 of 672 px at 320 px wide).
          const chrome = before.head.h + (before.guest?.h || 0) + before.bar.h + before.composer.h;
          assert.ok(chrome <= 0.37 * before.vh, tag + ': chat controls take ' + chrome + ' of ' + before.vh + ' px');
        }
      } catch (e) { throw new Error(tag + ': ' + e.message + '\n' + errors.join('\n')); } finally { await ctx.close(); }
    }
    assert.deepEqual(errors, []);
    console.log('PASS MEL-887 phone fit ' + passed + ' combinations');
  } finally {
    if (browser) await browser.close();
    server.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
