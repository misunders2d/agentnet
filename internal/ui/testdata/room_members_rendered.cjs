// "In this chat" as a compact members list (owner, 2026-12-01: "sidebar is
// also horrible ux"; "I have 13 agents here, why do I have to scroll for a
// minute to see them all?"). Embedded Comic and Office over an inert host
// with synthetic data shaped like the owner's "My agents" room: 13 topic
// participations of 4 agents (Claude and Codex on this laptop, Pi on two
// devices), and a second room with 10 distinct agents for the fit check.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(process.env.AGENTNET_PLAYWRIGHT);
const origin = new URL(process.argv[2]).origin;
const evidence = process.env.AGENTNET_SCREENSHOTS;
const conv = 'c'.repeat(64), wide = 'd'.repeat(64);
const owner = { person: 'a'.repeat(32), label: 'Casey', address: 'casey/laptop', fingerprint: 'casey-key', state: 'self', admin: true };
const bezos = { ...owner, address: 'casey/bezos', fingerprint: 'bezos-key' };
const labels = ['Claude', 'Codex', 'Pi', 'Analyst', 'Builder', 'Scout', 'Writer', 'Tester', 'Planner', 'Keeper'];
const catalog = Object.fromEntries(labels.map((label, i) => [label, {
  enabled: true, record: { id: String(i).repeat(32), label, harness: label.toLowerCase(), host: owner.address, host_key: owner.fingerprint },
}]));
catalog.PiBezos = { enabled: true, record: { id: 'f'.repeat(32), label: 'Pi', harness: 'pi', host: bezos.address, host_key: bezos.fingerprint } };
const at = (hour, min = 0) => `2026-12-01T${String(hour).padStart(2, '0')}:${String(min).padStart(2, '0')}:00Z`;
const topics = ['Task from Claude', 'Sergey asked', 'FYI from Codex', 'Release check', 'Inbox sweep', 'Bug triage', 'Notes'].map((title, i) => ({
  id: String(i + 1).repeat(32), conv, title, state: 'open', last: at(9 + i), count: 2, unread: 0,
}));
const agent = (pid, key, host, topic, hour, extra = {}) => ({
  pid, agent_id: catalog[key].record.id, host, host_here: host === owner, inviter: owner, member: true, topic,
  state: 'active', state_text: 'Participates only in this topic. Its owner decides what runs. Earlier shared copies remain.',
  invited: at(hour), missing: 0, shared: [], tasks_from: [], can_ask: true, can_dismiss: true, ...extra,
});
const event = (pid, type, hour, min) => ({
  id: pid + '-' + type, pid, dir: 'out', from: owner.address, kind: 'event', at: at(hour, min),
  event: 'Participation record', event_type: type, event_by: 'you',
});
// The owner's room: Claude and Pi·Bezos in six job topics each, Codex in one,
// Pi on the laptop in Main flow, and a Pi·Bezos visit that ended earlier.
const parts = [];
topics.slice(0, 6).forEach((t, i) => {
  parts.push(agent('claude-' + i, 'Claude', owner, t.id, 9 + i));
  parts.push(agent('pibezos-' + i, 'PiBezos', bezos, t.id, 9 + i));
});
parts.push(agent('codex-0', 'Codex', owner, topics[6].id, 15));
parts.push(agent('pi-main', 'Pi', owner, '', 16));
parts.push(agent('pibezos-old', 'PiBezos', bezos, topics[0].id, 8, { state: 'dismissed', can_dismiss: false }));
const mine = {
  seq: 1, id: conv, kind: 'group', title: 'My agents', role: 'member', peer: { label: 'My agents' }, members: [owner],
  created: at(1), guests: [], topics, agents: parts,
  messages: parts.flatMap(p => [event(p.pid, 'invite', Number(p.invited.slice(11, 13)), 0), event(p.pid, 'accept', Number(p.invited.slice(11, 13)), 1)]),
};
mine.messages.push(event('pibezos-old', 'dismiss', 8, 30));
// Ten different agents, each in two topics: twenty participations.
const many = {
  ...mine, id: wide, title: 'Ten agents', peer: { label: 'Ten agents' }, topics: topics.map(t => ({ ...t, conv: wide })),
  agents: labels.flatMap((label, i) => [0, 1].map(n => agent(label + '-' + n, label, owner, topics[(i + n) % 7].id, 9 + n))),
  messages: [],
};
const overview = {
  version: 'fixture', seq: 1, role: 'person', persons: true, controls: true, agents: true,
  me: owner, person: { ...owner, devices: [{ address: owner.address, fingerprint: owner.fingerprint }, { address: bezos.address, fingerprint: bezos.fingerprint }] },
  people: [], threads: [], review: [], quarantine: [],
  dms: [mine, many].map(g => ({ id: g.id, kind: 'group', title: g.title, peer: g.peer, count: g.messages.length, unread: 0 })),
  directory: { current: true, members: [{ address: owner.address, presence: 'connected' }, { address: bezos.address, presence: 'connected' }] },
};

const boot = `
const { mine, many, overview, catalog } = ${JSON.stringify({ mine, many, overview, catalog })};
const params = new URL(location.href).searchParams;
let open;
const fixture = window.fixture = { chats: { [mine.id]: mine, [many.id]: many }, overview, writes: [] };
const host = {
  version: 1, platform: 'daemon',
  workspace: { id: 'default', name: 'Fixture', address: overview.me.address, state: 'enrolled' },
  onOpen(fn) { open = fn; }, onSkinsChange() { return () => {}; }, listen() { return () => {}; },
  async api(route, body) {
    if (route.startsWith('/api/overview')) return structuredClone(overview);
    if (route.startsWith('/api/dm?')) return structuredClone(fixture.chats[new URL(route, location.origin).searchParams.get('id')] || mine);
    if (route.startsWith('/api/agents')) {
      const host = new URL(route, location.origin).searchParams.get('host') || overview.me.address;
      return { host, local: host === overview.me.address, agents: Object.values(catalog).filter(a => a.record.host === host), sessions: [] };
    }
    if (route === '/api/dm/agent/dismiss') {
      fixture.writes.push({ route, body });
      for (const chat of Object.values(fixture.chats)) {
        const a = chat.agents.find(agent => agent.pid === body.pid);
        if (a) { a.state = 'dismissed'; a.can_dismiss = false; chat.seq++; return structuredClone(a); }
      }
      return {};
    }
    if (route.includes('/groups/invitations')) return [];
    if (route.includes('/topics')) return { topics: [], placements: [] };
    if (route.includes('/typing')) return { send: false, scopes: [], typists: [] };
    return {};
  },
};
const base = '/assets/skins/' + params.get('skin') + '/';
const manifest = await (await fetch(base + 'skin.json')).json();
const css = async file => {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(await (await fetch(base + file)).text());
  return sheet;
};
if (manifest.document) document.adoptedStyleSheets = [await css(manifest.document)];
const shadow = document.querySelector('#skin').attachShadow({ mode: 'open' });
shadow.adoptedStyleSheets = [await css(manifest.style)];
const root = document.createElement('div');
root.className = 'skin-root';
shadow.append(root);
await (await import(base + manifest.entry)).mount(root, host);
window.openChat = id => open(id, 'conversation');
`;

async function feedback(trigger, visible) {
  await trigger.click({ trial: true });
  const start = performance.now();
  await trigger.click();
  await visible.waitFor({ timeout: 1100 });
  const ms = Math.round(performance.now() - start);
  assert(ms < 1100, 'local feedback under 1100 ms: ' + ms);
  return ms;
}

async function shot(page, name) {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: path.join(evidence, name + '.png'), animations: 'disabled' });
}

async function check(browser, skin, width, height) {
  const phone = width === 390;
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: phone, isMobile: phone });
  const errors = [];
  try {
    await context.route(url => url.origin !== origin, route => route.abort());
    await context.route(url => url.origin === origin && url.pathname === '/room-members-fixture', route => route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0}#skin{height:100dvh}</style><div id="skin"></div><script type="module" src="/room-members-fixture.mjs"></script>',
    }));
    await context.route('**/room-members-fixture.mjs', route => route.fulfill({ contentType: 'text/javascript', body: boot }));
    const page = await context.newPage();
    page.setDefaultTimeout(7000);
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(origin + '/room-members-fixture?skin=' + skin);
    await page.waitForFunction(() => !!window.openChat);
    const panel = page.getByRole(phone ? 'dialog' : 'complementary', { name: 'In this chat', exact: true });
    const openPanel = async id => {
      await page.evaluate(id => window.openChat(id), id);
      await page.getByRole('button', { name: 'More', exact: true }).click();
      await page.getByRole('menuitem', { name: 'In this chat', exact: true }).click();
      await panel.waitFor();
    };
    const closePanel = () => phone ? page.keyboard.press('Escape') : panel.getByRole('button', { name: 'Close panel', exact: true }).click();
    const rows = panel.locator('[data-room-row]');
    const measurements = [];

    // The owner's room: one row per agent, its topics on the row.
    await openPanel(conv);
    await rows.first().waitFor();
    assert.equal(await rows.count(), 4, '13 participations of 4 agents are 4 rows');
    const names = await rows.evaluateAll(list => list.map(row => row.getAttribute('aria-label')));
    assert.equal(names.filter(n => /^Your Pi/.test(n)).length, 2, 'Pi on the laptop and Pi on Bezos are different agents: ' + names.join(' / '));
    assert.match(await panel.innerText(), /Agents\s*4\b/i, 'the Agents heading counts distinct agents');
    const pi = rows.filter({ hasText: 'Bezos' });
    assert.equal(await pi.count(), 1, 'Pi·Bezos shows once');
    assert.match(await pi.innerText(), /6 topics: /);
    assert.match(await panel.innerText(), /Claude, Pi, Codex’s owner/, 'the owner note names each agent once');
    for (const t of ['Task from Claude', 'Sergey asked', 'FYI from Codex']) assert.match(await pi.innerText(), new RegExp(t));
    assert.equal(await panel.getByText('Participates only in this topic', { exact: false }).count(), 0, 'explanations are not repeated per row');
    const row = await rows.first().boundingBox();
    assert(row.height <= 52, 'a closed row is compact: ' + row.height);
    const past = panel.getByRole('button', { name: /^Past agents/ });
    assert.equal(await past.count(), 0, 'a present agent never shows under Past');
    await shot(page, `${skin}-${width}-my-agents`);

    // Open Pi·Bezos: each topic keeps its own What it saw and Remove.
    const toggle = pi.getByRole('button', { expanded: false });
    const scopes = pi.getByRole('list', { name: /^Where Your Pi takes part/ });
    measurements.push(await feedback(toggle, scopes));
    assert.equal(await scopes.locator('[data-scope]').count(), 6);
    await scopes.getByRole('button', { name: 'Remove from all topics', exact: true }).waitFor();
    const saw = scopes.getByRole('button', { name: 'What Your Pi saw in Task from Claude', exact: true });
    await saw.click();
    const sheet = page.getByRole('dialog', { name: /^What your Pi saw/ });
    await sheet.waitFor();
    await page.keyboard.press('Escape');
    await sheet.waitFor({ state: 'hidden' });
    if (phone && !(await panel.isVisible())) await openPanel(conv);
    await shot(page, `${skin}-${width}-my-agents-open`);
    const remove = panel.getByRole('button', { name: 'Remove agent from Sergey asked', exact: true });
    await remove.click({ trial: true });
    const start = performance.now();
    await remove.click();
    await page.waitForFunction(() => window.fixture.writes.length === 1, null, { timeout: 1100 });
    measurements.push(Math.round(performance.now() - start));
    assert.deepEqual(await page.evaluate(() => window.fixture.writes), [{ route: '/api/dm/agent/dismiss', body: { pid: 'pibezos-1' } }]);
    await closePanel();

    // Ten different agents fit at once on a laptop screen, without scrolling.
    await openPanel(wide);
    await rows.nth(9).waitFor();
    assert.equal(await rows.count(), 10);
    if (!phone) {
      const fit = await rows.nth(9).evaluate(el => {
        let box = el.parentElement;
        while (box && getComputedStyle(box).overflowY !== 'auto') box = box.parentElement;
        const r = el.getBoundingClientRect(), b = box.getBoundingClientRect();
        return { bottom: r.bottom, limit: Math.min(b.bottom, innerHeight), scrolled: box.scrollTop };
      });
      assert.equal(fit.scrolled, 0);
      assert(fit.bottom <= fit.limit, `10th agent visible without scrolling: ${fit.bottom} > ${fit.limit}`);
    }
    const overflow = await panel.evaluate(el => el.scrollWidth - el.clientWidth);
    assert(overflow <= 0, 'no sideways scroll: ' + overflow);
    await shot(page, `${skin}-${width}-ten-agents`);
    assert.deepEqual(errors, []);
    console.log(`PASS ${skin} ${width}x${height}: local ${measurements.join('/')} ms`);
  } catch (error) {
    throw new Error(`${skin} ${width}x${height}${errors.length ? ': ' + errors.join(', ') : ''}`, { cause: error });
  } finally {
    await context.close();
  }
}

(async () => {
  fs.mkdirSync(evidence, { recursive: true, mode: 0o700 });
  const browser = await chromium.launch({ headless: true, executablePath: process.env.AGENTNET_CHROMIUM || '/usr/bin/chromium' });
  try {
    for (const skin of ['comic', 'office']) {
      await check(browser, skin, 1366, 768);
      await check(browser, skin, 390, 844);
    }
    console.log('Room members rendered PASS');
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
