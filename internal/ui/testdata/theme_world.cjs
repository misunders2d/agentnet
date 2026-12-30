// A fictional workspace that shows a skin's usual screens with ordinary
// content: people, agents, tags, tables, topics, requests. No relay, no real
// data. Used by the theme check (theme_check.cjs) in any browser engine.
//   node theme_world.cjs            prints its address and serves until stopped
//   ?skin=office&theme=dark&open=group|dm|empty|visits|reading
// AGENTNET_THEME_ASSETS is the static directory (default ../static);
// AGENTNET_THEME_SKINS adds packages as id=directory, comma separated.
const fs = require('node:fs'), path = require('node:path'), http = require('node:http');
const assets = path.resolve(process.env.AGENTNET_THEME_ASSETS || path.join(__dirname, '../static'));
const extra = Object.fromEntries((process.env.AGENTNET_THEME_SKINS || '').split(',').filter(Boolean).map(s => s.split('=')));

function boot() {
  const q = new URL(location).searchParams, skin = q.get('skin') || 'office';
  const hex = c => c.repeat(32), conv = c => c.repeat(64);
  const me = { person: hex('1'), label: 'Aster Lindqvist', address: 'aster/laptop', state: 'self', devices: [{ address: 'aster/laptop', name: 'laptop', human: true, this: true }, { address: 'aster/phone', name: 'phone', human: true }] };
  const person = (c, label, device) => ({ person: hex(c), label, address: label.split(' ')[0].toLowerCase() + '/' + device, state: 'pinned', devices: [{ address: label.split(' ')[0].toLowerCase() + '/' + device, name: device }] });
  const brin = person('2', 'Brin Okafor', 'desktop'), cora = person('3', 'Cora Valdez', 'laptop'), dune = person('4', 'Dune Marsh', 'phone');
  const now = Date.now(), at = min => new Date(now - min * 60e3).toISOString();
  const agent = (pid, id, host, extra) => ({ pid: hex(pid), agent_id: hex(id), state: 'active', state_text: 'Active', host, inviter: me, invited_by: me, invited: at(300), shared: [], member: true, can_ask: true, can_dismiss: true, tasks_from: [], missing: 0, ...extra });
  const claude = agent('5', 'a', me, { host_here: true }), codex = agent('6', 'b', brin);
  let n = 0;
  const id = () => (++n).toString(16).padStart(32, '0');
  const say = (from, min, body, more) => { const i = id(); return { id: i, lid: i, kind: 'message', body, at: at(min), from: from.address, dir: from === me ? 'out' : 'in', state: from !== me ? 'stored' : more?.via ? '' : 'delivered', delivery: from === me ? 'delivered' : undefined, actions: [], can: from === me ? ['react', 'reply', 'edit', 'delete'] : ['react', 'reply'], reactions: [], ...more }; };
  const turn = (a, min, body, more) => say(a.host, min, body, { dir: a.host === me ? 'out' : 'in', pid: a.pid, agent_author_pid: a.pid, agent_id: a.agent_id, origin: 'agent:' + a.agent_id, verified_agent: true, can: ['react', 'reply'], ...more });
  const tag = (kind, i, name) => '[@' + name + '](agentnet:' + kind + '/' + i + ')';
  const report = 'Checked all three suppliers against last month. **Two are late, one is fine.**\n\n| Supplier | Ordered | Arrived | Open | Average delay | Next delivery | Note |\n|---|---:|---:|---:|---:|---|---|\n| Harbor Textiles | 1,200 | 960 | 240 | 6 days | Monday, dock 2 | Waiting for the customs paper |\n| Northfield Linen | 800 | 800 | 0 | 0 days | none planned | On time for five months |\n| Quill and Sons | 450 | 180 | 270 | 11 days | not confirmed | Did not answer two emails |\n\nWhat I would do next:\n\n- Move the Friday promotion to towels, because sheets from Harbor Textiles will not be here before Monday and we would oversell by about two hundred sets.\n- Ask Quill and Sons for a written date. If there is none by noon, order the missing 270 from Northfield, who confirmed they can ship this week.\n- Keep the current price until the stock is back.\n\n```\nopen = ordered - arrived\nHarbor 240 | Northfield 0 | Quill 270\n```\n\n' + tag('person', me.person, 'Aster Lindqvist') + ' should I send the email to Quill and Sons, or do you want to call them yourself?';
  const long = 'I went through the photos from the first round. The second and the fourth look closest to what we discussed: the light is soft, the fabric reads as cotton, and nothing in the background fights with the product. The first one is too dark on the left side, and the third shows a wrinkle right across the middle that we would have to retouch. My vote is the fourth for the main picture and the second for the size chart.';
  const group = { id: conv('a'), kind: 'group', peer: brin, title: 'Spring launch', role: 'member', mine: true, created: at(9000), members: [{ ...me, admin: true }, brin, cora, dune], guests: [], agents: [claude, codex], frozen: '',
    topics: [{ id: hex('c'), conv: conv('a'), title: 'Photo selection', last: long.slice(0, 60), last_at: at(200), count: 14, unread: 2, state: 'active', pending: false, review: 0, running: 0 }, { id: hex('d'), conv: conv('a'), title: 'Supplier delays', last: 'Two are late', last_at: at(400), count: 6, unread: 0, state: 'active', pending: false, review: 0, running: 0 }] };
  const asked = say(me, 64, 'Which suppliers are late this month?', { kind: 'question', pid: claude.pid, target: { address: me.address, agent_id: claude.agent_id }, exec: { state: 'answered', host: me.address, attempt: 1 } });
  const photo = say(brin, 190, long, { reactions: [{ emoji: '👍', by: [{ id: cora.person, label: 'Cora Valdez' }, { id: me.person, label: 'Aster Lindqvist' }], mine: true }, { emoji: '🎉', by: [{ id: dune.person, label: 'Dune Marsh' }] }] });
  group.messages = [
    say(cora, 1500, 'Morning! The samples are here.'), photo,
    say(me, 186, 'Fourth one for me too.', { via: 'aster/phone' }), say(me, 185, 'Can we have it by Thursday? ' + tag('person', cora.person, 'Cora Valdez') + ' ' + tag('agent', codex.pid, 'Codex')),
    say(cora, 180, 'Thursday works. ' + tag('person', me.person, 'Aster Lindqvist') + ' please send me the sizes.', { quote: photo.id, reply_to: photo.id }),
    say(dune, 120, 'ok'), asked, turn(claude, 61, report, { reply_to: asked.id, kind: 'answer', status: 'done' }),
    turn(codex, 40, 'The size chart is ready. ' + tag('person', brin.person, 'Brin Okafor') + ' please check the inches before it goes out.', { edited: true, text: 'The size chart is ready, with inches. ' + tag('person', brin.person, 'Brin Okafor') + ' please check it before it goes out.' }),
    say(me, 12, 'I will call them. ' + tag('person', brin.person, 'Brin Okafor') + ' can you check with Northfield how fast they could really ship?'),
    say(me, 11, 'Before noon, please.'),
    say(brin, 3, 'On it. See https://example.test/northfield/contacts for the number.', { unread: true }),
  ];
  const dm = { id: conv('b'), kind: 'dm', peer: brin, role: 'member', mine: true, created: at(20000), members: [me, brin], guests: [], agents: [claude], frozen: '', topics: [{ id: hex('e'), conv: conv('b'), title: 'Budget for May', last: 'Let us keep it flat.', last_at: at(700), count: 4, unread: 1, state: 'active', pending: false, review: 0, running: 0 }],
    messages: [say(brin, 260, 'Did the invoice go out?'), say(me, 255, 'Yes, this morning.'), say(brin, 254, 'Great, thank you!', { reactions: [{ emoji: '❤️', by: [{ id: me.person, label: 'Aster Lindqvist' }], mine: true }] }), say(me, 20, long), say(brin, 9, 'Agreed. ' + tag('person', me.person, 'Aster Lindqvist') + ' lunch at one?'), say(me, 2, 'Sure', { delivery: 'custody', state: 'custody' })] };
  const empty = { ...dm, id: conv('c'), peer: dune, members: [me, dune], agents: [], topics: [], messages: [] };
  // Agents coming and going around one answer, as a busy chat collects it.
  const past = { state: 'dismissed', state_text: 'Dismissed', can_ask: false, can_dismiss: false, missing: 24 };
  const guests = [agent('7', 'a', me, past), agent('8', 'b', cora, { ...past, inviter: cora }), agent('9', 'b', cora, { inviter: cora, missing: 24 }), agent('e', 'c', me, { host_here: true, missing: 45 })];
  const record = (a, type, by, min) => say(a.host, min, '', { kind: 'event', event: ({ invite: by + ' invited the agent into this DM.', accept: 'The agent joined this DM.', dismiss: by + ' dismissed the agent.' })[type], event_type: type, event_by: by, pid: a.pid, can: [] });
  const visits = { ...dm, id: conv('e'), peer: cora, members: [me, cora], agents: guests, topics: [{ ...dm.topics[0], id: hex('a'), conv: conv('e'), title: 'Winter catalogue' }], messages: [
    record(guests[0], 'invite', 'You', 90), record(guests[0], 'accept', 'You', 90), record(guests[1], 'invite', 'Cora Valdez', 89), record(guests[1], 'accept', 'Cora Valdez', 89),
    say(cora, 80, 'What is holding the catalogue back?'),
    turn(guests[0], 70, '**Main hurdle: photos that look real and still sell.**\n\n- **Sales:** the drawn pages got no orders in the first week and were taken down on Tuesday. The pictures may not be the only cause: that week was planned for visits, not orders.\n- **Quality:** the December notes mention flat light, weak first pages, and boxes that change size from one picture to the next.\n- **Direction:** mix in real customer photos, about seven drawn pages for every three real ones.\n\n' + tag('person', me.person, 'Aster Lindqvist') + ', correct me if something else is the bigger problem.', { reactions: [{ emoji: '👍', by: [{ id: me.person, label: 'Aster Lindqvist' }], mine: true }, { emoji: '👀', by: [{ id: cora.person, label: 'Cora Valdez' }] }] }),
    record(guests[0], 'dismiss', 'You', 60), record(guests[1], 'dismiss', 'Cora Valdez', 41), record(guests[2], 'accept', 'Cora Valdez', 40), record(guests[2], 'invite', 'Cora Valdez', 39), record(guests[3], 'accept', 'You', 20), record(guests[3], 'invite', 'You', 20)] };
  // Read from the middle: runs longer than the window, your own sent from the phone.
  const lines = n => Array.from({ length: n }, (_, i) => long + ' Part ' + (i + 1) + '.');
  const reading = { ...group, id: conv('f'), title: 'Page review', topics: [], messages: [
    ...lines(5).map((t, i) => say(brin, 95 - i / 2, 'Brin ' + t)), ...lines(5).map((t, i) => say(me, 60 - i / 2, 'Phone ' + t, { via: 'aster/phone' })),
    ...lines(5).map((t, i) => say(claude.host, 40 - i / 2, 'Agent ' + t, { dir: 'out', pid: claude.pid, agent_author_pid: claude.pid, agent_id: claude.agent_id, origin: 'agent:' + claude.agent_id, verified_agent: true, can: ['react', 'reply'] })), say(cora, 5, 'Thanks, all clear.')] };
  const views = { [reading.id]: reading, [group.id]: group, [dm.id]: dm, [empty.id]: empty, [visits.id]: visits };
  const summary = v => ({ id: v.id, kind: v.kind, role: v.role, title: v.title || '', peer: v.peer, members: v.members, created: v.created, count: v.messages.length, last: v.messages.at(-1)?.body || '', last_at: v.messages.at(-1)?.at || v.created, last_dir: v.messages.at(-1)?.dir, unread: v.messages.filter(m => m.unread).length, held: 0, waiting: 0, guests: 0 });
  const ask = { conv: dm.id, id: hex('f'), reason: 'agent_awaiting', peer: brin.address, kind: 'task', excerpt: 'Update the price list for May and send it to the shop', why: 'Not approved', actions: ['accept', 'decline', 'approve'], at: at(30), pid: claude.pid, target: { address: me.address, agent_id: claude.agent_id } };
  const overview = { version: 'fictional', seq: 1, topic_list: true, me: { address: me.address, fingerprint: 'own' }, person: me, persons: true, agents: true, groups: true, group_invitations: [], files: { max_count: 8, max_file: 1048576, max_message: 2097152 }, controls: true, role: 'admin', people: [brin, cora, dune], review: [], links: [], reminders: [], remind: true, schedules: true, threads: [], dms: [group, dm, empty, visits, reading].map(summary), directory: { current: true, members: [me, brin, cora, dune].map((p, i) => ({ address: p.address, presence: i === 3 ? 'offline' : 'connected' })) }, quarantine: [], needs_you: [ask], held: [], agent_devices: [brin.address, cora.address], unread_total: 1, alert_total: 1 };
  // Scheduled messages in every place one can be: on the server, on its way there, here only, being cancelled, waiting for a look.
  const later = (i, v, min, body, x) => ({ id: hex(i), conv: v.id, topic: '', body, due: at(-min), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, rev: 1, state: 'pending', sync: 'server', audience: { persons: v.members.map(p => p.person), pids: [] }, files: null, ...x });
  const scheduled = [
    later('1', dm, -30, 'Can you check the invoice?', { state: 'needs_review', detail: 'The people in this chat changed.' }), later('2', group, 55, 'Good morning! Please send me the final sizes before noon.'),
    later('3', dm, 900, 'Happy birthday! I hope the whole day goes the way you want it to, and that the evening is even better.', { sync: 'saving' }),
    later('4', group, 1500, 'The photos for the first page, as promised.', { topic: hex('c'), sync: 'device', files: [{ name: 'photos.zip', size: 120000, sha256: 'a'.repeat(64) }] }), later('5', dm, 2000, 'See you at the station.', { state: 'cancelled', sync: 'cancelling' })];
  let changed, open;
  window.world = { group, dm, empty, visits, reading, overview, requests: [], open: (...a) => open(...a), change: () => changed?.({ type: 'change', seq: ++overview.seq }) };
  const host = { version: 1, platform: 'daemon', workspace: { id: 'fictional', name: 'Fictional workspace', address: me.address, realm: 'fictional' }, workspaces: null, skins: [], skin: { id: skin }, skinURL: '/assets/skins/' + skin + '/',
    listen(fn) { changed = fn; return () => {}; }, onOpen(fn) { open = fn; }, onSkinsChange() { return () => {}; }, selectSkin() {}, file() { throw Error('No fixture files'); }, stage() { throw Error('No fixture files'); },
    api: async (p, body) => {
      const url = new URL(p, location.origin); world.requests.push(url.pathname);
      if (url.pathname === '/api/overview') return structuredClone(overview);
      if (world.onMessageChange && url.pathname.startsWith("/api/message/")) return world.onMessageChange(url.pathname, body);
      if (url.pathname === '/api/dm') return structuredClone(views[url.searchParams.get('id')]);
      if (url.pathname === '/api/topics') { const rows = views[url.searchParams.get('conv')]?.topics || []; return { topics: structuredClone(rows), matched: rows.length }; }
      if (url.pathname.startsWith('/api/typing/status')) return { send: false, scopes: [] };
      if (url.pathname.startsWith('/api/agents')) {
        const host = url.searchParams.get('host') || me.address, local = host === me.address, here = local ? [[claude.agent_id, 'Claude', 'claude'], [hex('c'), 'Gemini', 'agy']] : [[codex.agent_id, 'Codex', 'codex']];
        return { host, agents: here.map(([id, label, harness]) => ({ record: { id, label, harness, host, host_key: 'key-' + host, enabled: true } })), sessions: [], local };
      }
      if (url.pathname === '/api/schedules') { const q = url.searchParams; return structuredClone(q.get('id') ? scheduled.find(r => r.id === q.get('id')) : scheduled.filter(r => !q.get('conv') || r.conv === q.get('conv'))); }
      if (url.pathname.includes('/invitations')) return [];
      if (url.pathname === '/api/act' && body.do === 'read') { for (const v of Object.values(views)) { for (const m of v.messages) if (body.ids.includes(m.id)) delete m.unread; } for (const d of overview.dms) d.unread = views[d.id].messages.filter(m => m.unread).length; overview.unread_total = overview.dms.reduce((sum, d) => sum + d.unread, 0); setTimeout(() => world.change(), 0); return { note: 'Read.' }; }
      if (url.pathname === '/api/storage') return { local: { scope: 'daemon', location: '/home/aster/agentnet', known: { files: 214, bytes: 48e6 }, complete: true, exclusions: '', areas: [{ directory: 'files', label: 'Received files', kind: 'plaintext', status: 'available', usage: { files: 200, bytes: 40e6 }, lifetime: 'Until you delete the chat' }, { directory: 'store', label: 'Messages', kind: 'encrypted', status: 'available', usage: { files: 14, bytes: 8e6 }, lifetime: 'Until you delete the chat' }] }, remote: { status: 'unavailable', reason: 'offline' } };
      if (url.pathname === '/api/storage/cache') return { files: [{ id: 'one', size: 40e6, sha256: 'a'.repeat(64) }], usage: { files: 1, bytes: 40e6 } };
      if (body) return { note: 'Fictional.' };
      return {};
    } };
  return { skin, host, theme: q.get('theme') || 'light', conv: views[{ group: group.id, dm: dm.id, empty: empty.id, visits: visits.id, reading: reading.id }[q.get('open')]]?.id };
}

async function mount({ skin, host, theme, conv }) {
  const base = '/assets/skins/' + skin + '/', manifest = await (await fetch(base + 'skin.json')).json();
  localStorage.setItem('agentnet.theme', theme); localStorage.setItem(skin + '.theme', theme); localStorage.setItem(skin + '-theme', theme);
  if (manifest.document) {
    const sheet = new CSSStyleSheet(), kept = new CSSStyleSheet(); sheet.replaceSync(await (await fetch(base + manifest.document)).text());
    for (const rule of sheet.cssRules) if (!(rule instanceof CSSImportRule)) kept.insertRule(rule.cssText.replace(/url\(\s*(["']?)([^"')]*)\1\s*\)/g, (_, q, u) => 'url("' + new URL(u, new URL(base + manifest.document, location.href)).href + '")'), kept.cssRules.length);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, kept];
  }
  const shadow = document.querySelector('#skin').attachShadow({ mode: 'open' }), css = new CSSStyleSheet(); css.replaceSync(await (await fetch(base + manifest.style)).text()); shadow.adoptedStyleSheets = [css];
  const root = document.createElement('div'); root.className = 'skin-root'; shadow.append(root);
  await (await import(base + manifest.entry)).mount(root, host);
  if (conv) world.open(conv, 'conversation');
  await document.fonts.ready; window.ready = true;
}

const types = { '.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
function asset(name) {
  const [, , id, ...rest] = name.split('/'), roots = [extra[id] && path.join(extra[id], ...rest), path.join(assets, ...name.split('/').slice(1)), path.join(assets, 'skins/comic', ...rest)];
  return roots.filter(Boolean).find(f => (f.startsWith(assets + path.sep) || extra[id] && f.startsWith(extra[id])) && fs.existsSync(f) && fs.statSync(f).isFile());
}
async function start({ fixedTime } = {}) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/') { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0}#skin{height:100dvh}</style><div id="skin"></div><script src="/audit.js"></script><script type="module" src="/boot.mjs"></script>'); return; }
    if (url.pathname === '/audit.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(fs.readFileSync(path.join(__dirname, 'theme_audit.js'))); return; }
    if (url.pathname === '/boot.mjs') { res.setHeader('Content-Type', 'text/javascript'); res.end('const boot=' + boot + ';\nconst mount=' + mount + ';\nawait mount(boot());'); return; }
    const file = url.pathname.startsWith('/assets/') && asset(path.posix.normalize(url.pathname.slice(7)));
    if (file) { res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream'); res.end(fs.readFileSync(file)); return; }
    res.statusCode = 404; res.end('No fictional route');
  });
  await new Promise(done => server.listen(Number(process.env.PORT || 0), '127.0.0.1', done));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const open = async (page, route) => {
    // All discovery and replay pages in a theme run share one wall clock.
    // setFixedTime leaves the app's timers and animation frames running.
    if (fixedTime !== undefined) await page.clock.setFixedTime(fixedTime);
    await page.goto(origin + route);
  };
  return { server, origin, open };
}
module.exports = { start };
if (require.main === module) void start().then(({ origin }) => console.log(origin));
