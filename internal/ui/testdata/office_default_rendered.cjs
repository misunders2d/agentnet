// MEL-821 in Chromium: Office is built in and what a profile that never
// chose a skin opens, with no network beyond this program. A saved choice
// (Comic included) is kept; a gallery Office moves to the built-in one with
// its theme; nothing is recorded for a profile that never chose; an older
// program's catalog without Office opens Comic. MEL-823: Office's message
// column fills a laptop's conversation pane; Comic keeps its 800px column.
//   node office_default_rendered.cjs DAEMON_URL_WITH_TOKEN
const path = require('path'), assert = require('node:assert/strict');
const { chromium } = require(process.env.AGENTNET_PLAYWRIGHT || 'playwright-core');
const [target] = process.argv.slice(2);
const shots = process.env.AGENTNET_SCREENSHOTS;
const origin = new URL(target).origin;
(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.AGENTNET_CHROMIUM || '/usr/bin/chromium' });
  const lines = [];
  // One fresh profile per case; anything outside this program fails (offline).
  const open = async ({ storage = {}, width = 1280, height = 800, scheme = 'light', touch = false, catalog = null, catalogOffline = false, url = target, scale = 1 } = {}) => {
    const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: scheme, hasTouch: touch, isMobile: touch, deviceScaleFactor: scale });
    const outside = [];
    await ctx.route((u) => u.origin !== origin, (route) => { outside.push(route.request().url()); return route.abort(); });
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
      const ratio = (el, prop = 'color') => {
        if (!el) throw new Error('contrast target missing');
        const layers = [];
        let opacity = 1;
        for (let node = el; node; node = node.parentElement) {
          const css = getComputedStyle(node);
          layers.unshift(rgba(css.backgroundColor));
          opacity *= +css.opacity;
        }
        const back = layers.reduce((base, layer) => blend(layer, base), [255, 255, 255]);
        const fg = rgba(getComputedStyle(el)[prop]);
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
        timestamp: ratio(root.querySelector(bubble + ' time')),
      };
      if (!touch) {
        text.chatTitle = ratio(root.querySelector('[aria-current=true] [data-part=chat-title]'));
        text.chatPreview = ratio(root.querySelector('[aria-current=true] [data-part=chat-preview] .truncate'));
        text.chatTime = ratio(root.querySelector('[aria-current=true] [data-part=chat-time]'));
      }
      return {
        text,
        icons: {
          idleSend: svgRatio('[data-part=send] svg'),
          inactiveFormatting: svgRatio('[data-part=composer-format] svg'),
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
    if (touch) await toggle.tap();
    await strip.waitFor();
    const m = await measure();
    assert.deepEqual(m.draft, ['16px', '24px'], 'draft text and line height ' + JSON.stringify(m));
    assert.equal(m.band[0], m.band[1], 'no second band behind the composer frame ' + JSON.stringify(m.band));
    if (touch) {
      assert.deepEqual([m.formatTarget, m.toolTarget, m.send, m.tools], [44, 44, 44, before], 'phone Aa keeps targets and row height');
    } else {
      assert.deepEqual([m.formatting, m.tools, m.formatTarget, m.toolTarget, m.send, m.icon], [37, 36, 32, 32, 32, 18], 'compact desktop composer ' + JSON.stringify(m));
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
      const col = await column(fresh.page);
      assert.equal(col.timeline, col.pane, view.tag + ' Office message column fills its pane ' + JSON.stringify(col));
      assertBubbleWidths(col, view.touch ? 245 : 600, view.touch ? 318 : 608, view.tag);
      if (!view.touch) {
        for (const bubble of await fresh.page.locator('[data-part=bubble]').filter({ hasText: 'Это длинное сообщение' }).all()) {
          await bubble.hover();
          const actions = bubble.getByRole('button', { name: 'More actions' });
          const box = await actions.boundingBox();
          assert(box && box.x >= view.width - col.pane && box.x + box.width <= view.width, 'message actions fit inside the pane');
        }
      }
      lines.push(view.tag + ' Office message column ' + JSON.stringify(col));
      if (shots) await fresh.page.screenshot({ path: path.join(shots, 'office-default-' + view.tag + '-chat.png') });
      lines.push(view.tag + ' Office composer ' + JSON.stringify(await checkComposer(fresh.page, view.touch)));
      lines.push(view.tag + ' Office contrast ' + JSON.stringify(await checkContrast(fresh.page, view.touch)));
      if (shots) await fresh.page.locator('[data-part=composer-field]').screenshot({ path: path.join(shots, 'office-composer-' + view.tag + '.png') });
      assert.deepEqual(fresh.errors, [], view.tag + ' fresh errors');
      await fresh.ctx.close();
    }
    if (process.env.OFFICE_FRESH_ONLY) { console.log(lines.join('\n')); console.log('office default rendered PASS'); return; }
    // MEL-834: Office's chat chrome. In rendered pixels (1x and 1.5x) the
    // open chat's mark keeps 3:1 against its own row and its neighbour
    // (WCAG 1.4.11); a short topic's tab stays snug; the header is shorter.
    for (const view of [{ tag: 'desk-light', scheme: 'light' }, { tag: 'desk-light-1.5x', scheme: 'light', scale: 1.5 }, { tag: 'desk-dark', scheme: 'dark' },
      { tag: 'narrow-light', scheme: 'light', width: 900 }, { tag: 'phone-light', scheme: 'light', width: 390, height: 844, touch: true }]) {
      const c = await open(view);
      await c.page.locator('[data-part=chat-row]').filter({ hasText: 'Vitalii' }).first().click();
      await c.page.locator('[data-part=topic-bar] [data-topic]').filter({ hasText: 'хеллоу!' }).waitFor();
      const m = await c.page.evaluate(() => {
        const sr = document.getElementById('skin').shadowRoot, box = (el) => el.getBoundingClientRect();
        const tab = [...sr.querySelectorAll('[data-part=topic-bar] [data-topic]')].find((el) => el.textContent.includes('хеллоу!'));
        const row = sr.querySelector('[data-part=chat-row][aria-current=true]'), rows = [...sr.querySelectorAll('[data-part=chat-row]')];
        const next = row && rows[rows.indexOf(row) + 1];
        const r = row && box(row), n = next && box(next);
        const head = sr.querySelector('[data-part=conversation-head]'), h = box(head);
        // Nothing in the header spills out of it; its buttons keep 44px targets.
        const spill = [...head.querySelectorAll('*')].filter((el) => { const b = box(el); return b.height && (b.top < h.top - 0.5 || b.bottom > h.bottom + 0.5); }).length;
        const targets = [...head.querySelectorAll(':scope > button:not(.text-left), :scope > * > button')].map((el) => Math.round(box(el).height));
        return { head: h.height, spill, targets, bar: box(sr.querySelector('[data-part=topic-bar]')).height, tab: box(tab).width,
          rows: r && n ? { left: r.left, top: r.top, right: r.right, height: r.height, next: n.top } : null };
      });
      lines.push(view.tag + ' Office chrome: header ' + m.head + 'px, topic bar ' + m.bar + 'px, short topic tab ' + m.tab + 'px, header controls ' + m.targets.join('/') + 'px');
      assert(m.tab <= 160, view.tag + ' short topic tab stays snug ' + JSON.stringify(m));
      assert(m.head <= 52 && m.spill === 0 && m.targets.length && m.targets.every((t) => t >= 44), view.tag + ' compact header keeps its controls ' + JSON.stringify(m));
      if (!view.width) { // a laptop: the list and the open chat side by side
        await c.page.mouse.move(900, 300); // not hovering the row
        const { left, top, right, height, next } = m.rows;
        const clip = { x: left, y: top, width: right - left, height: next - top + height };
        const png = (await c.page.screenshot({ clip })).toString('base64');
        // The mark (2px in from the left edge, mid-row) against the open row's
        // own padding and the next row at the same spot.
        const px = await c.page.evaluate(async ({ png, pts }) => {
          const bytes = Uint8Array.from(atob(png), (ch) => ch.charCodeAt(0));
          const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
          const cv = new OffscreenCanvas(bmp.width, bmp.height), g = cv.getContext('2d');
          g.drawImage(bmp, 0, 0);
          const k = bmp.width / pts.w;
          return pts.at.map(([x, y]) => [...g.getImageData(Math.floor(x * k), Math.floor(y * k), 1, 1).data.slice(0, 3)]);
        }, { png, pts: { w: clip.width, at: [[2, height / 2], [clip.width - 12, 3], [2, next - top + height / 2]] } });
        const lum = (rgb) => rgb.map((v) => v / 255).map((v) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
        const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return +((x + 0.05) / (y + 0.05)).toFixed(2); };
        const [mark, own, neighbour] = px;
        const got = { mark, own, neighbour, vsOwn: ratio(mark, own), vsNeighbour: ratio(mark, neighbour) };
        lines.push(view.tag + ' open chat mark ' + JSON.stringify(got));
        assert(got.vsOwn >= 3 && got.vsNeighbour >= 3, view.tag + ' open chat stands out 3:1 ' + JSON.stringify(got));
      }
      if (shots) await c.page.screenshot({ path: path.join(shots, 'office-chrome-' + view.tag + '.png') });
      assert.deepEqual(c.errors, [], view.tag + ' chrome errors');
      await c.ctx.close();
    }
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
    { // MEL-823: Office's column stops at 1040px on a big screen; Comic keeps 800px.
      const big = await open({ width: 1920, height: 1080, scheme: "dark" });
      const col = await column(big.page);
      assert.deepEqual([col.timeline, col.left], [1040, Math.round((col.pane - 1040) / 2)], 'Office on 1920 ' + JSON.stringify(col));
      assertBubbleWidths(col, 600, 608, 'Office 1920');
      await checkComposer(big.page, false);
      lines.push('desk-dark Office contrast ' + JSON.stringify(await checkContrast(big.page, false)));
      if (shots) await big.page.locator('[data-part=composer-field]').screenshot({ path: path.join(shots, 'office-composer-desk-dark.png') });

      if (shots) await big.page.screenshot({ path: path.join(shots, 'office-default-wide-chat.png') });
      await big.ctx.close();
      const comic = await open({ storage: { 'agentnet.skin': 'comic' } });
      const c = await column(comic.page);
      assert.equal(c.timeline, 800, 'Comic keeps its 800px column at 1280 ' + JSON.stringify(c));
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
      const c = await open({ storage, catalogOffline: true });
      const s = await state(c.page);
      assert.deepEqual([s.skin, s.saved], want, "offline catalog preserves the intended built-in skin");
      assert.deepEqual(c.errors, []);
      await c.ctx.close();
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
