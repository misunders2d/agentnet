// MEL-915 in Chromium on Comic and Office: the chat filter pills (All, People, Agents,
// Groups, and on phones Outbox, which is a Chats filter since 2026-12-20) all fit
// inside their row, with nothing clipped, at the desktop list's own widths (first,
// narrowest, widest) and on phones; a row too narrow for one line wraps to a second.
// Each keeps its target size and filters the list when pressed.
// Classic scrollbars are kept on (Playwright hides them): they take 15px of the
// list column on a real Linux or Windows desktop.
//   node filter_pills_rendered.cjs DAEMON_URL_WITH_TOKEN [SKIN]
const path = require('path'), assert = require('node:assert/strict');
const { chromium } = require(process.env.AGENTNET_PLAYWRIGHT || 'playwright-core');
const [target, skin = 'comic'] = process.argv.slice(2);
const shots = process.env.AGENTNET_SCREENSHOTS;
const wanted = ['All', 'People', 'Agents', 'Groups'];
(async () => {
  const browser = await chromium.launch({ headless: true, ignoreDefaultArgs: ['--hide-scrollbars'], executablePath: process.env.AGENTNET_CHROMIUM || '/usr/bin/chromium' });
  const problems = [];
  try {
    // [width, height, touch, list width key or null]
    for (const [width, height, touch, resize] of [
      [1280, 800, false, null], [1024, 768, false, null], [1440, 900, false, null],
      [1280, 800, false, 'Home'], [1280, 800, false, 'End'], [1024, 768, true, null], [1024, 768, true, 'Home'],
      [375, 812, true, null], [390, 844, true, null], [360, 740, true, null], [320, 568, true, null],
    ]) {
      const tag = width + 'x' + height + (touch ? ' touch' : '') + (resize ? ' list ' + resize : '');
      const ok = (yes, why) => { if (!yes) problems.push(tag + ': ' + why); };
      const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch && width < 1000 });
      await ctx.addInitScript((id) => localStorage.setItem('agentnet.skin', id), skin);
      const page = await ctx.newPage(), errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(target);
      if (width >= 1024) {
        const recent = page.getByRole('group', { name: 'Chat list layout' }).getByRole('button', { name: 'Recent' });
        await recent.click();
        if (resize) { await page.getByRole('separator', { name: 'Resize the list' }).focus(); await page.keyboard.press(resize); }
      }
      const row = page.getByRole('group', { name: 'Show', exact: true });
      await row.waitFor();
      await page.evaluate(() => document.fonts.ready);
      ok(await page.evaluate((id) => !!document.getElementById('skin').shadowRoot.querySelector('link[href*="/assets/skins/' + id + '/"]'), skin), 'the skin is not ' + skin);
      const m = await row.evaluate((el) => {
        const r = (x) => { const b = x.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height }; };
        const s = getComputedStyle(el), box = r(el);
        return { box, inner: { left: box.left + parseFloat(s.paddingLeft), right: box.right - parseFloat(s.paddingRight) }, scroll: el.scrollWidth, client: el.clientWidth,
          bar: ((s) => s ? s.offsetWidth - s.clientWidth : 0)(el.closest('.overflow-y-auto')),
          pills: [...el.querySelectorAll('button')].map((b) => ({ label: b.textContent, target: r(b), pill: r(b.firstElementChild), font: getComputedStyle(b.firstElementChild).fontSize,
            text: b.firstElementChild.scrollWidth <= b.firstElementChild.clientWidth })) };
      });
      const lines = new Set(m.pills.map((p) => Math.round(p.target.top))).size;
      const n = (x) => x.toFixed(1);
      console.log(tag + ': row ' + n(m.box.left) + '..' + n(m.box.right) + ' scroll/client ' + m.scroll + '/' + m.client + ' scrollbar ' + m.bar + ' lines ' + lines + ' | '
        + m.pills.map((p) => p.label + ' ' + n(p.pill.left) + '..' + n(p.pill.right) + ' (' + n(p.target.width) + 'x' + n(p.target.height) + ')').join(', '));
      const expect = width >= 1024 ? wanted : [...wanted, 'Outbox']; // desktops keep Outbox as a list tab
      ok(JSON.stringify(m.pills.map((p) => p.label)) === JSON.stringify(expect), 'pills are ' + m.pills.map((p) => p.label));
      ok(m.scroll <= m.client, 'the row overflows (' + m.scroll + ' > ' + m.client + ')');
      ok(m.box.right <= width, 'the row leaves the screen');
      // One line when the pills fit; a second line only when they cannot.
      const need = m.pills.reduce((w, p) => w + p.target.width, 0) + 4 * (m.pills.length - 1);
      ok(lines === 1 || lines === 2 && need > m.inner.right - m.inner.left, lines + ' lines for ' + n(need) + 'px of pills in ' + n(m.inner.right - m.inner.left) + 'px');
      const least = touch ? 44 : 32;
      for (const p of m.pills) {
        ok(p.pill.left >= m.inner.left - 0.5 && p.pill.right <= m.inner.right + 0.5, p.label + ' is clipped: ' + n(p.pill.left) + '..' + n(p.pill.right) + ' outside ' + n(m.inner.left) + '..' + n(m.inner.right));
        ok(p.text, p.label + ' text does not fit its pill');
        ok(p.target.width >= least && p.target.height >= least, p.label + ' target ' + n(p.target.width) + 'x' + n(p.target.height) + ' under ' + least);
        ok(parseFloat(p.font) >= 14, p.label + ' text ' + p.font);
      }
      // Targets never overlap.
      for (const [i, a] of m.pills.entries()) for (const b of m.pills.slice(i + 1))
        ok(a.target.right <= b.target.left + 0.5 || b.target.right <= a.target.left + 0.5 || a.target.bottom <= b.target.top + 0.5 || b.target.bottom <= a.target.top + 0.5, a.label + ' and ' + b.label + ' overlap');
      const groups = row.getByRole('button', { name: 'Groups' });
      if (shots) await page.screenshot({ path: path.join(shots, 'filterpills-' + tag.replace(/ /g, '-') + '.png') });
      if (touch) await groups.tap(); else await groups.click();
      ok(await groups.getAttribute('aria-pressed') === 'true', 'Groups was not chosen');
      const chats = page.getByRole('list', { name: 'Chats', exact: true }).locator('[data-part=chat-row]');
      ok(await chats.count() === 1 && await chats.first().getByText('Ops group').isVisible(), 'Groups does not show just the group');
      ok(!errors.length, 'page errors ' + errors);
      await ctx.close();
    }
    assert.deepEqual(problems, []);
    console.log('filter pills rendered PASS: ' + skin);
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
