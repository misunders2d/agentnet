// Embedded Comic and Office, with an inert public host and synthetic chat data.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(process.env.AGENTNET_PLAYWRIGHT);
const origin = new URL(process.argv[2]).origin;
const evidence = process.env.AGENTNET_SCREENSHOTS;
const conv = 'c'.repeat(64);
const owner = { person: 'a'.repeat(32), label: 'Casey', address: 'casey/laptop', fingerprint: 'casey-key', state: 'self', admin: true };
const member = { person: 'b'.repeat(32), label: 'Morgan', address: 'morgan/phone', fingerprint: 'morgan-key', state: 'pinned' };
const catalog = Object.fromEntries(['Pi', 'Claude', 'Codex', 'Analyst'].map((label, i) => [label, {
  enabled: true, record: { id: String(i + 1).repeat(32), label, harness: label, host: owner.address, host_key: owner.fingerprint },
}]));
const at = (day, hour = 10) => `2026-10-${String(day).padStart(2, '0')}T${hour}:00:00Z`;
const agent = (pid, label, state, day, missing = 0) => ({
  pid, agent_id: catalog[label].record.id, host: owner, host_here: true, inviter: owner,
  state, state_text: state, invited: at(day), missing, shared: [], tasks_from: [],
  can_ask: state === 'active', can_dismiss: state === 'active' || state === 'invited',
});
const event = (pid, type, day, hour, by = 'you') => ({
  id: pid + '-' + type, pid, dir: 'out', from: owner.address, kind: 'event', at: at(day, hour),
  event: 'Participation record', event_type: type, event_by: by,
});
const message = (id, day) => ({
  id, lid: id, from: member.address, dir: 'in', kind: 'message', at: at(day), body: 'Fixture message ' + id,
  group_ref: { lid: id, author: member.fingerprint, hash: 'e'.repeat(64) },
});
const group = {
  seq: 1, id: conv, kind: 'group', title: 'Studio', role: 'member', peer: { label: 'Studio' }, members: [owner, member],
  created: at(1), guests: [],
  topics: [{ id: 'topic-a', title: 'Launch' }, { id: 'topic-b', title: 'Pricing' }],
  agents: [
    agent('pi-older', 'Pi', 'dismissed', 13, 2),
    agent('pi-latest', 'Pi', 'dismissed', 17, 4),
    agent('claude-past', 'Claude', 'dismissed', 16),
    { ...agent('codex-now', 'Codex', 'active', 20), topic: 'topic-a' },
    { ...agent('codex-again', 'Codex', 'active', 20), topic: 'topic-b' },
    agent('analyst-invite', 'Analyst', 'invited', 20),
  ],
  messages: [
    event('pi-older', 'invite', 13, 10), event('pi-older', 'accept', 13, 11), event('pi-older', 'dismiss', 13, 12, 'Morgan'),
    event('claude-past', 'invite', 16, 10), event('claude-past', 'dismiss', 16, 12),
    message('between-visits', 16),
    event('pi-latest', 'invite', 17, 10), event('pi-latest', 'accept', 17, 11), event('pi-latest', 'dismiss', 17, 12),
    message('after-latest', 20),
  ],
};
const overview = {
  version: 'fixture', seq: 1, role: 'person', persons: true, controls: true, agents: true,
  me: owner, person: owner, people: [member], threads: [], review: [], quarantine: [],
  dms: [{ id: conv, kind: 'group', title: group.title, peer: group.peer, count: group.messages.length, unread: 0 }],
  directory: { current: true, members: [{ address: owner.address, presence: 'connected' }] },
};

const boot = `
const { group, overview, catalog } = ${JSON.stringify({ group, overview, catalog })};
const params = new URL(location.href).searchParams;
const count = Number(params.get('history'));
const older = Array.from({length: count}, (_, i) => ({
  id: 'history-' + i, dir: 'out', from: overview.me.address, kind: 'message',
  at: '2026-10-01T10:00:00Z', body: 'Earlier message ' + i,
}));
group.messages.unshift(...older);
overview.dms[0].count = group.messages.length;
let open;
const fixture = window.fixture = { group, overview, writes: [], holdNext: false, reads: 0 };
const host = {
  version: 1, platform: 'daemon',
  workspace: { id: 'default', name: 'Fixture', address: overview.me.address, state: 'enrolled' },
  onOpen(fn) { open = fn; }, onSkinsChange() { return () => {}; }, listen() { return () => {}; },
  async api(route, body) {
    if (route.startsWith('/api/overview')) return structuredClone(overview);
    if (route.startsWith('/api/dm?')) {
      if (fixture.holdNext && !new URL(route, location.origin).searchParams.has('limit')) {
        fixture.holdNext = false;
        fixture.reads++;
        await new Promise((resolve, reject) => {
          fixture.finish = (fail) => {
            delete fixture.finish;
            if (fail) reject(Error('Synthetic conversation unavailable'));
            else resolve();
          };
        });
      }
      return structuredClone(group);
    }
    if (route.startsWith('/api/agents')) return { host: overview.me.address, local: true, agents: Object.values(catalog), sessions: [] };
    if (route === '/api/dm/agent/dismiss') {
      fixture.writes.push({ route, body });
      const a = group.agents.find(agent => agent.pid === body.pid);
      a.state = 'dismissed';
      a.can_dismiss = false;
      group.seq++;
      return structuredClone(a);
    }
    if (route.includes('/invite') && body) fixture.writes.push({ route, body });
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
window.openGroup = () => open(group.id, 'conversation');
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

async function screenshot(page, name, focus) {
  await focus.scrollIntoViewIfNeeded();
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: path.join(evidence, name + '.png'), animations: 'disabled' });
}

async function check(browser, skin, width, olderCount) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width === 390, isMobile: width === 390 });
  const errors = [];
  try {
    await context.route(url => url.origin !== origin, route => route.abort());
    await context.route(url => url.origin === origin && url.pathname === '/past-agents-fixture', route => route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0}#skin{height:100dvh}</style><div id="skin"></div><script type="module" src="/past-agents-fixture.mjs"></script>',
    }));
    await context.route('**/past-agents-fixture.mjs', route => route.fulfill({ contentType: 'text/javascript', body: boot }));
    const page = await context.newPage();
    page.setDefaultTimeout(7000);
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(origin + '/past-agents-fixture?skin=' + skin + '&history=' + olderCount);
    await page.waitForFunction(() => !!window.openGroup);
    await page.evaluate(() => window.openGroup());
    const openPanel = async () => {
      await page.getByRole('button', { name: 'More', exact: true }).click();
      await page.getByRole('menuitem', { name: 'In this chat', exact: true }).click();
    };
    const panel = page.getByRole(width === 390 ? 'dialog' : 'complementary', { name: 'In this chat', exact: true });
    await openPanel();
    const codexRow = panel.getByRole('listitem', { name: 'Your Codex, guest', exact: true });
    await codexRow.waitFor();
    assert.equal(await codexRow.count(), 1, 'one row per agent, not per topic invitation');
    await codexRow.getByText(/2 topics: Launch, Pricing/).waitFor();
    await panel.getByRole('article', { name: 'Your Analyst, invited' }).waitFor();
    const past = panel.getByRole('button', { name: 'Past agents (2)', exact: true });
    const latest = panel.getByRole('list', { name: 'Past agents', exact: true });
    const earlierButton = panel.getByRole('button', { name: 'Show earlier', exact: true });
    const earlier = panel.getByRole('list', { name: 'Show earlier', exact: true });
    assert.equal(await past.getAttribute('aria-expanded'), 'false');
    assert.equal(await latest.count(), 0);
    assert.equal(await panel.getByText('Your Pi', { exact: true }).count(), 0);
    assert.equal(await panel.getByRole('button', { name: /Bring back/ }).count(), 0);
    if (olderCount === 10) await screenshot(page, `${skin}-${width}-collapsed`, past);

    const measurements = [await feedback(past, latest)];
    assert.equal(await past.getAttribute('aria-expanded'), 'true');
    const rows = latest.getByRole('listitem');
    assert.equal(await rows.count(), 2);
    assert.match(await rows.nth(0).innerText(), /Your Pi\nthis computer · .+ · saw 4 · dismissed by you/);
    assert.match(await rows.nth(1).innerText(), /Your Claude\n.+ · invite cancelled by you/);
    assert.equal(await earlierButton.getAttribute('aria-expanded'), 'false');
    assert.equal(await earlier.count(), 0);
    const bring = latest.getByRole('button', { name: 'Bring back: Your Pi', exact: true });
    const inviteAgain = latest.getByRole('button', { name: 'Invite again: Your Claude', exact: true });
    assert.equal(await bring.innerText(), '');
    assert.equal(await inviteAgain.innerText(), '');
    const target = await bring.boundingBox();
    assert(target.width >= 44 && target.height >= 44, 'compact icon retains a 44px target');
    if (olderCount === 10) await screenshot(page, `${skin}-${width}-expanded`, earlierButton);

    measurements.push(await feedback(earlierButton, earlier));
    assert.equal(await earlierButton.getAttribute('aria-expanded'), 'true');
    assert.match(await earlier.getByRole('listitem').innerText(), /Your Pi\n.+ · saw 2 · dismissed by Morgan/);
    await earlierButton.click();
    await earlier.waitFor({ state: 'hidden' });
    await past.click();
    await latest.waitFor({ state: 'hidden' });
    await past.press('Space');
    await latest.waitFor();

    const dialog = page.getByRole('dialog', { name: 'Bring someone in', exact: true });
    const opening = dialog.getByText('Opening the invitation picker…', { exact: true });
    const hold = () => page.evaluate(() => { window.fixture.holdNext = true; });
    const waitRead = () => page.waitForFunction(() => !!window.fixture.finish);
    const finish = fail => page.evaluate(failed => window.fixture.finish(failed), fail);
    const candidate = name => dialog.getByRole('radiogroup', { name: 'Who to bring in' }).getByRole('radio', { name: new RegExp('^' + name) });
    const closePicker = () => dialog.getByRole('button', { name: 'Close', exact: true }).click();

    await hold();
    measurements.push(await feedback(bring, opening));
    await waitRead();
    assert.equal(await dialog.getByRole('button').count(), 1, 'only Close while the exact refresh is held');
    await finish(true);
    await dialog.waitFor({ state: 'hidden' });
    await page.getByText('Synthetic conversation unavailable', { exact: true }).waitFor();
    await bring.waitFor();

    await hold();
    await feedback(inviteAgain, opening);
    await waitRead();
    await closePicker();
    await finish(false);
    await dialog.waitFor({ state: 'hidden' });
    await inviteAgain.waitFor();

    await hold();
    measurements.push(await feedback(bring, opening));
    await waitRead();
    const startConfirm = performance.now();
    await finish(false);
    await candidate('Pi').waitFor();
    assert(await candidate('Pi').isChecked(), 'exact previous agent is preselected');
    const confirmMs = Math.round(performance.now() - startConfirm);
    await dialog.getByText('Since they left · 1 message', { exact: true }).waitFor();
    await closePicker();

    if (width === 390) {
      await openPanel();
      assert.equal(await past.getAttribute('aria-expanded'), 'false', 'reopened phone panel starts collapsed');
      await past.click();
    }
    await inviteAgain.click();
    await candidate('Claude').waitFor();
    assert(await candidate('Claude').isChecked(), 'cancelled invitation still opens with its agent preselected');
    await closePicker();
    if (width === 390) {
      await openPanel();
      await past.click();
    }
    await earlierButton.click();
    await earlier.getByRole('button', { name: 'Bring back: Your Pi', exact: true }).click();
    await candidate('Pi').waitFor();
    assert(await candidate('Pi').isChecked(), 'an older row still opens its own invite flow');
    await dialog.getByText('Since they left · 2 messages', { exact: true }).waitFor();
    await closePicker();

    if (width === 390) {
      await openPanel();
      await past.click();
    }
    await hold();
    await feedback(bring, opening);
    await waitRead();
    await page.evaluate(() => {
      const { group, overview } = window.fixture;
      const old = group.agents.find(agent => agent.pid === 'pi-latest');
      group.agents.push({ ...old, pid: 'pi-returned', state: 'active', can_dismiss: true });
      group.seq++;
      overview.seq++;
    });
    await finish(false);
    await dialog.waitFor({ state: 'hidden' });
    await page.locator('[data-status-popup]').getByText('Already in this chat', { exact: true }).waitFor();
    await panel.getByRole('button', { name: 'Past agents (1)', exact: true }).waitFor();
    assert.equal(await bring.count(), 0, 'a concurrent rejoin removes the stale action');
    assert.equal(await latest.getByText('Your Pi', { exact: true }).count(), 0, 'an agent here now is not also past');
    assert.equal(await panel.getByRole('button', { name: 'Show earlier', exact: true }).count(), 0, 'nor its earlier visits');

    const codexAgain = panel.getByRole('listitem', { name: 'Your Codex, guest', exact: true });
    if (await codexAgain.locator(':scope > button').getAttribute('aria-expanded') === 'false') await codexAgain.locator(':scope > button').click();
    await codexAgain.getByRole('button', { name: 'Dismiss from all topics', exact: true }).click();
    const snack = panel.getByRole('status').filter({ hasText: 'left · dismissed by you' });
    await snack.getByRole('button', { name: 'Bring back', exact: true }).waitFor();
    assert.deepEqual((await page.evaluate(() => window.fixture.writes)).map(w => w.body.pid).sort(), ['codex-again', 'codex-now'], 'one Dismiss ends every topic invitation of that agent');
    assert.deepEqual(errors, []);
    console.log(`PASS ${skin} ${width}px +${olderCount} history: local ${measurements.join('/')} ms, released refresh to picker ${confirmMs} ms`);
  } catch (error) {
    throw new Error(`${skin} ${width}px +${olderCount} history${errors.length ? ': ' + errors.join(', ') : ''}`, { cause: error });
  } finally {
    await context.close();
  }
}

(async () => {
  fs.mkdirSync(evidence, { recursive: true, mode: 0o700 });
  const browser = await chromium.launch({ headless: true, executablePath: process.env.AGENTNET_CHROMIUM || '/usr/bin/chromium' });
  try {
    for (const skin of ['comic', 'office']) {
      for (const width of [1440, 390]) {
        for (const olderCount of [10, 100]) await check(browser, skin, width, olderCount);
      }
    }
    console.log('Past agents rendered PASS');
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
