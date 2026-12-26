// MEL-821 in Chromium: Office is built in and what a profile that never
// chose a skin opens, with no network beyond this program. A saved choice
// (Comic included) is kept; a gallery Office moves to the built-in one with
// its theme; nothing is recorded for a profile that never chose; an older
// program's catalog without Office opens Comic. MEL-823: Office's message
// column fills a laptop's conversation pane; Comic keeps its 880px column.
//   node office_default_rendered.cjs DAEMON_URL_WITH_TOKEN
const { openTools } = require('./message_tools.cjs');
const path = require('path'), assert = require('node:assert/strict');
const { chromium } = require(process.env.AGENTNET_PLAYWRIGHT || 'playwright-core');
const [target] = process.argv.slice(2);
const shots = process.env.AGENTNET_SCREENSHOTS;
const origin = new URL(target).origin;
(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.AGENTNET_CHROMIUM || '/usr/bin/chromium' });
  const lines = [];
  // One fresh profile per case; anything outside this program fails (offline).
  const open = async ({ storage = {}, width = 1280, height = 800, scheme = 'light', touch = false, catalog = null, catalogOffline = false, stalled = false, url = target } = {}) => {
    const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: scheme, hasTouch: touch, isMobile: touch });
    const outside = [];
    await ctx.route((u) => u.origin !== origin, (route) => { outside.push(route.request().url()); return route.abort(); });
    if (stalled) await ctx.route(/\/assets\/skins\/(index|(?:office|comic)\/skin)\.json$/, () => {}); // neither metadata request completes
    if (catalogOffline) await ctx.route(/\/assets\/skins\/index\.json$/, (route) => route.abort());
    if (catalog) await ctx.route(/\/assets\/skins\/index\.json$/, async (route) => { const r = await route.fetch(); await route.fulfill({ response: r, json: catalog(await r.json()) }); });
    await ctx.addInitScript((s) => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v); } }, storage);
    const page = await ctx.newPage(), errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(url);
    await page.waitForFunction(() => document.getElementById('skin')?.shadowRoot?.querySelector('[data-part=rail], [data-part=tabs], nav[aria-label=Main]'), null, { timeout: 15000 });
    return { ctx, page, errors, outside };
  };
  const state = (page) => page.evaluate(() => {
    const sr = document.getElementById('skin')?.shadowRoot;
    const on = [...(sr?.querySelectorAll('link[rel=stylesheet]') || [])].filter((l) => l.media !== 'not all').map((l) => new URL(l.href).pathname).filter((p) => p.startsWith('/assets/skins/'));
    return { skin: on.map((p) => p.split('/')[3]).join(','), saved: localStorage.getItem('agentnet.skin'), bar: !!document.getElementById('skin-bar'),
      theme: sr?.querySelector('.an-root')?.getAttribute('data-theme') || '', card: !!document.querySelector('.skin-card') || !!sr?.querySelector('.skin-card') };
  });
  // MEL-823: the message column's width and its pane's, with a chat open.
  const column = async (page) => {
    await page.locator('[data-part=chat-row]').filter({ hasText: 'Vitalii' }).first().click();
    await page.locator('[data-part=timeline] [data-part=bubble]').first().waitFor();
    return page.evaluate(() => {
      const tl = document.getElementById('skin').shadowRoot.querySelector('[data-part=timeline]');
      const a = tl.getBoundingClientRect(), b = tl.parentElement.getBoundingClientRect();
      const bubbles = [...tl.querySelectorAll('[data-part=bubble]')];
      const long = bubbles.filter(el => el.textContent.includes('Это длинное сообщение'));
      return {
        pane: Math.round(b.width), timeline: Math.round(a.width), left: Math.round(a.left - b.left),
        short: Math.round(bubbles.find(el => el.textContent.includes('Got it.')).getBoundingClientRect().width),
        long: long.map(el => Math.round(el.getBoundingClientRect().width)),
      };
    });
  };
  const assertBubbleWidths = (col, min, max, view) => {
    assert.equal(col.long.length, 2, view + ' rendered both long messages');
    assert(col.long.every(width => width >= min && width <= max), view + ' long bubbles fit ' + JSON.stringify(col));
    assert(col.short < 160, view + ' short message stays snug ' + JSON.stringify(col));
  };
  const checkContrast = async (page, touch) => {
    const ratios = await page.locator('[data-part=composer-field]').evaluate((frame, touch) => {
      const root = frame.getRootNode();
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d', {willReadFrequently: true});
      const rgba = color => {
        ctx.clearRect(0, 0, 1, 1);
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 1, 1);
        const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
        return [r, g, b, a / 255];
      };
      const blend = ([r, g, b, alpha], back) =>
        [r, g, b].map((v, i) => v * alpha + back[i] * (1 - alpha));
      const lum = rgb => rgb.map(c => c / 255).map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
        .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
      const ratio = (el, prop = 'color', color) => {
        if (!el) throw new Error('contrast target missing');
        const layers = [];
        let opacity = 1;
        for (let node = el; node; node = node.parentElement) {
          const css = getComputedStyle(node);
          layers.unshift(rgba(css.backgroundColor));
          opacity *= +css.opacity;
        }
        const back = layers.reduce((base, layer) => blend(layer, base), [255, 255, 255]);
        const fg = rgba(color || getComputedStyle(el)[prop]);
        fg[3] *= opacity;
        const a = lum(back), b = lum(blend(fg, back));
        return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      };
      const drafts = frame.querySelector('[data-composer-measure]').parentElement;
      const svgRatio = selector => ratio(frame.querySelector(selector), 'stroke');
      const bubble = '[data-part=bubble]';
      const text = {
        draft: ratio(drafts),
        placeholder: ratio(drafts.querySelector('.text-muted')),
        formattingLabel: ratio(frame.querySelector('button[aria-label=Formatting] span')),
        incoming: ratio(root.querySelector('[data-from=person] ' + bubble + ' p')),
        outgoing: ratio(root.querySelector('[data-from=me] ' + bubble + ' p')),
        timestamp: ratio(root.querySelector('[data-part=timeline] [data-part=message] time')),
      };
      if (!touch) {
        text.chatTitle = ratio(root.querySelector('[aria-current=true] [data-part=chat-title]'));
        text.chatPreview = ratio(root.querySelector('[aria-current=true] [data-part=chat-preview] .truncate'));
        text.chatTime = ratio(root.querySelector('[aria-current=true] [data-part=chat-time]'));
      }
      // MEL-834: the open chat's inset mark against its own row and the next row.
      const rows = [...root.querySelectorAll('[data-part=chat-row]')], open = root.querySelector('[data-part=chat-row][aria-current=true]'), mark = open && getComputedStyle(open).boxShadow.match(/rgba?\([^)]*\)/)?.[0];
      return {
        text,
        icons: {
          idleSend: svgRatio('[data-part=send] svg'),
          inactiveFormatting: svgRatio('[data-part=composer-format] svg'),
          ...(touch ? {} : { openMark: ratio(open, null, mark), openMarkNext: ratio(rows[rows.indexOf(open) + 1], null, mark) }),
        },
      };
    }, touch);
    for (const [name, ratio] of Object.entries(ratios.text)) assert(ratio >= 4.5, name + ' contrast ' + ratio);
    for (const [name, ratio] of Object.entries(ratios.icons)) assert(ratio >= 3, name + ' contrast ' + ratio);
    return Object.fromEntries(Object.entries(ratios).map(([kind, values]) =>
      [kind, Object.fromEntries(Object.entries(values).map(([name, ratio]) => [name, +ratio.toFixed(2)]))]));
  };
  const checkComposer = async (page, touch) => {
    const frame = page.locator('[data-part=composer-field]');
    const toggle = frame.getByRole('button', { name: 'Formatting', exact: true });
    const strip = frame.getByRole('group', { name: 'Formatting options' });
    const measure = () => frame.evaluate(el => {
      const get = part => el.querySelector('[data-part=' + part + ']');
      const bar = get('composer-format'), tools = get('composer-tools'), field = el.querySelector('textarea');
      const height = node => Math.round(node.getBoundingClientRect().height);
      const target = (row, selector) => height(row.querySelector(selector));
      return {
        formatting: height(bar), tools: height(tools), formatTarget: target(bar, 'button'), toolTarget: target(tools, 'button'),
        send: height(get('send')), icon: height(bar.querySelector('svg')),
        draft: [getComputedStyle(field).fontSize, getComputedStyle(field).lineHeight],
        divider: getComputedStyle(el.closest('[data-part=composer]')).borderTopWidth,
        band: [getComputedStyle(el.closest('[data-part=composer]')).backgroundColor, getComputedStyle(el.closest('[data-part=conversation]')).backgroundColor],
        sendText: get('send').textContent.trim(),
      };
    });
    const tools = frame.locator('[data-part=composer-tools]');
    const before = (await tools.boundingBox()).height;
    if (touch) await toggle.tap(); else await toggle.click(); // closed by default (owner 2026-12-20)
    await strip.waitFor();
    const m = await measure();
    assert.deepEqual(m.draft, ['16px', '24px'], 'draft text and line height ' + JSON.stringify(m));
    assert.equal(m.band[0], m.band[1], 'no second band behind the composer frame ' + JSON.stringify(m.band));
    if (touch) {
      assert.deepEqual([m.formatTarget, m.toolTarget, m.send, m.tools], [44, 44, 44, before], 'phone Aa keeps targets and row height');
    } else {
      assert.deepEqual([m.formatting, m.tools, m.formatTarget, m.toolTarget, m.send, m.icon], [37, 44, 32, 40, 40, 18], 'compact desktop composer (tools and Send 40px, owner 2026-12-04) ' + JSON.stringify(m));
      assert.equal(m.divider, '0px', 'composer outline is the only divider');
      assert.equal(m.sendText, '', 'plain Send uses the icon');
      await toggle.click();
      await strip.waitFor({ state: 'hidden' });
      await toggle.click();
      await strip.waitFor();
    }
    return m;
  };
  try {
    for (const view of [{ tag: 'desk-light', width: 1280, height: 800, scheme: 'light' }, { tag: 'phone-dark', width: 390, height: 844, scheme: 'dark', touch: true }]) {
      // A new profile, offline: built-in Office, nothing saved, no host skin bar.
      const t0 = Date.now();
      const fresh = await open(view);
      let s = await state(fresh.page);
      assert.deepEqual([s.skin, s.saved, s.bar, s.card], ['office', null, false, false], view.tag + ' fresh: ' + JSON.stringify(s));
      lines.push(view.tag + ' fresh profile opens Office offline in ' + (Date.now() - t0) + ' ms; agentnet.skin stays unset; outside requests blocked: ' + fresh.outside.length);
      if (shots) await fresh.page.screenshot({ path: path.join(shots, 'office-default-' + view.tag + '.png') });
      await fresh.page.reload(); await fresh.page.waitForFunction(() => document.getElementById('skin')?.shadowRoot?.querySelector('.an-root'));
      s = await state(fresh.page);
      assert.deepEqual([s.skin, s.saved], ['office', null], view.tag + ' fresh reload');
      // MEL-823: no empty side gutters on a laptop; the phone is unchanged.
      // Long text stops at 40rem, about 75 characters at 16px (owner, 2026-12-25).
      const col = await column(fresh.page);
      assert.equal(col.timeline, col.pane, view.tag + ' Office message column fills its pane ' + JSON.stringify(col));
      assertBubbleWidths(col, view.touch ? 245 : 632, view.touch ? 318 : 640, view.tag);
      if (!view.touch) {
        for (const bubble of await fresh.page.locator('[data-part=bubble]').filter({ hasText: 'Это длинное сообщение' }).all()) {
          await openTools(bubble.locator('xpath=ancestor::*[@data-mid][1]'));
          const actions = bubble.getByRole('button', { name: 'More actions' });
          const box = await actions.boundingBox();
          assert(box && box.x >= view.width - col.pane && box.x + box.width <= view.width, 'message actions fit inside the pane');
        }
      }
      lines.push(view.tag + ' Office message column ' + JSON.stringify(col));
      // MEL-834: a short topic's tab stays snug; the header is 52px and every
      // enabled button in it keeps a 44px target (the DM's title too, below).
      // The outgoing card can still be mounted during a phone transition.
      // Measure the header containing the control we just opened.
      const chrome = (header = fresh.page.locator('[data-part=conversation-head]')) => header.evaluate((head) => {
        const sr = head.getRootNode(), box = (el) => el.getBoundingClientRect();
        const tab = [...sr.querySelectorAll('[data-part=topic-bar] [data-topic]')].find((el) => !el.closest('[inert]') && el.textContent.includes('хеллоу!'));
        return { head: box(head).height, tab: tab && box(tab).width, buttons: [...head.querySelectorAll('button:enabled')].map((b) => [b.getAttribute('aria-label') || b.textContent.trim(), Math.round(box(b).width), Math.round(box(b).height)]) };
      });
      const fits = (c) => c.head <= 52 && c.buttons.length && c.buttons.every(([, w, h]) => w >= 44 && h >= 44);
      const topicChrome = await chrome();
      assert(topicChrome.tab <= 160 && fits(topicChrome), view.tag + ' Office chrome ' + JSON.stringify(topicChrome));
      lines.push(view.tag + ' Office chrome ' + JSON.stringify(topicChrome));
      if (shots) await fresh.page.screenshot({ path: path.join(shots, 'office-default-' + view.tag + '-chat.png') });
      lines.push(view.tag + ' Office composer ' + JSON.stringify(await checkComposer(fresh.page, view.touch)));
      lines.push(view.tag + ' Office contrast ' + JSON.stringify(await checkContrast(fresh.page, view.touch)));
      if (shots) await fresh.page.locator('[data-part=composer-field]').screenshot({ path: path.join(shots, 'office-composer-' + view.tag + '.png') });
      if (view.touch) await fresh.page.getByRole('button', { name: 'Back to chats' }).tap();
      await fresh.page.locator('[data-part=chat-row]').filter({ hasText: 'Dana' }).first().click();
      const title = fresh.page.getByRole('button', { name: /Dana.*Who’s in this chat/ });
      await title.waitFor();
      const dmChrome = await chrome(fresh.page.locator('[data-part=conversation-head]').filter({ has: title }));
      assert(fits(dmChrome) && dmChrome.buttons.some(([name]) => /Who’s in this chat/.test(name)), view.tag + ' Office DM header ' + JSON.stringify(dmChrome));
      lines.push(view.tag + ' Office DM header ' + JSON.stringify(dmChrome));
      assert.deepEqual(fresh.errors, [], view.tag + ' fresh errors');
      await fresh.ctx.close();
    }
    if (process.env.OFFICE_FRESH_ONLY) { console.log(lines.join('\n')); console.log('office default rendered PASS'); return; }
    const cases = [
      ['saved Comic stays Comic', { 'agentnet.skin': 'comic', 'agentnet.skin.package': 'comic' }, ['comic', 'comic']],
      ['saved Office stays Office', { 'agentnet.skin': 'office' }, ['office', 'office']],
      ['legacy default opens Comic', { 'agentnet.skin': 'default' }, ['comic', 'comic']],
      ['gallery Office moves to built-in Office with its theme', { 'agentnet.skin': 'local:office', 'agentnet.skin.package': 'local:office', 'office.theme': 'dark' }, ['office', 'office'], 'dark'],
      ['a saved skin missing for now opens Comic and is kept', { 'agentnet.skin': 'local:pulp', 'agentnet.skin.package': 'local:pulp' }, ['comic', 'local:pulp']],
    ];
    for (const [name, storage, want, theme] of cases) {
      const c = await open({ storage });
      const s = await state(c.page);
      assert.deepEqual([s.skin, s.saved], want, name + ': ' + JSON.stringify(s));
      if (theme) assert.equal(s.theme, theme, name + ': theme kept');
      assert.equal(s.bar, false, name + ': built-in skins carry their own skin choice');
      assert.deepEqual(c.errors, [], name);
      lines.push(name + ': ' + s.skin + ', agentnet.skin=' + s.saved + (theme ? ', theme ' + s.theme : ''));
      await c.ctx.close();
    }
    { // MEL-823: Office's column stops at 1040px on a big screen; Comic keeps 880px.
      const big = await open({ width: 1920, height: 1080, scheme: "dark" });
      const col = await column(big.page);
      assert.deepEqual([col.timeline, col.left], [1040, Math.round((col.pane - 1040) / 2)], 'Office on 1920 ' + JSON.stringify(col));
      assertBubbleWidths(col, 632, 640, 'Office 1920');
      await checkComposer(big.page, false);
      lines.push('desk-dark Office contrast ' + JSON.stringify(await checkContrast(big.page, false)));
      if (shots) await big.page.locator('[data-part=composer-field]').screenshot({ path: path.join(shots, 'office-composer-desk-dark.png') });

      if (shots) await big.page.screenshot({ path: path.join(shots, 'office-default-wide-chat.png') });
      await big.ctx.close();
      const comic = await open({ storage: { 'agentnet.skin': 'comic' } });
      const c = await column(comic.page);
      assert.equal(c.timeline, 880, 'Comic keeps its 880px column at 1280 ' + JSON.stringify(c));
      lines.push('Office 1920 column ' + JSON.stringify(col) + '; Comic 1280 column ' + JSON.stringify(c));
      await comic.ctx.close();
    }
    // Choosing Comic on a new profile (Settings selectSkin = ?skin=comic) is recorded.
    const chose = await open();
    assert.equal((await state(chose.page)).skin, 'office');
    await chose.page.goto(origin + '/?skin=comic'); await chose.page.waitForFunction(() => document.getElementById('skin')?.shadowRoot?.querySelector('.an-root'));
    assert.deepEqual(Object.values(await state(chose.page)).slice(0, 2), ['comic', 'comic'], 'chosen Comic is recorded');
    await chose.page.goto(origin + '/'); await chose.page.waitForFunction(() => document.getElementById('skin')?.shadowRoot?.querySelector('.an-root'));
    assert.equal((await state(chose.page)).skin, 'comic', 'chosen Comic opens next time');
    lines.push('choosing Comic on a new profile is recorded and kept');
    await chose.ctx.close();
    for (const [storage, want] of [[{}, ["office", null]], [{ "agentnet.skin": "comic" }, ["comic", "comic"]]]) {
      for (const condition of [{ catalogOffline: true }, { stalled: true }]) {
        const c = await open({ storage, ...condition });
        const s = await state(c.page);
        assert.deepEqual([s.skin, s.saved], want, "unavailable metadata preserves the intended built-in skin");
        assert.deepEqual(c.errors, []);
        assert.deepEqual(c.outside, []);
        await c.ctx.close();
      }
    }
    const officeLink = new URL(target);
    officeLink.searchParams.set("skin", "local:office");
    const migratedLink = await open({ storage: { "agentnet.skin": "local:office" }, url: officeLink.href });
    assert.deepEqual(Object.values(await state(migratedLink.page)).slice(0, 2), ["office", "office"], "old Office links still open Office");
    await migratedLink.ctx.close();
    // A catalog without Office (an older program serving this page's files).
    const older = await open({ catalog: (list) => list.filter((s) => s.id !== 'office') });
    assert.deepEqual(Object.values(await state(older.page)).slice(0, 2), ['comic', null], 'catalog without Office opens Comic, records nothing');
    lines.push('catalog without Office: Comic, nothing recorded');
    await older.ctx.close();
    console.log(lines.join('\n'));
    console.log('office default rendered PASS');
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
