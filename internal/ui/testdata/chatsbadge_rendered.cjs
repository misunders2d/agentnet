// MEL-889 in Chromium on Comic and Office: with the chat list collapsed the
// Chats rail item shows the unread count (the app badge's alert_total); a
// phone's Chats tab shows the same. Opening the chat turns the count into the
// muted-only dot (under 1100 ms on desktop, measured input to visible dot); a read from another device (a
// server-side read the page only hears about) clears the dot.
//   node chatsbadge_rendered.cjs DAEMON_URL_WITH_TOKEN
const path = require('path'), assert = require('node:assert/strict');
const { chromium } = require(process.env.AGENTNET_PLAYWRIGHT || 'playwright-core');
const [target] = process.argv.slice(2);
const shots = process.env.AGENTNET_SCREENSHOTS;
const carol = ['c', 'd'].map((x) => 'c'.repeat(31) + x), bob = ['b', 'c', 'd'].map((x) => 'b'.repeat(31) + x);
const act = (page, what, ids) => page.evaluate(async ([what, ids]) => (await fetch('/api/act', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ do: what, ids }) })).status, [what, ids]);
(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.AGENTNET_CHROMIUM || '/usr/bin/chromium' });
  const timings = [];
  try {
    for (const skin of ['comic', 'office']) for (const [width, height] of [[1280, 720], [390, 844]]) {
      const phone = width < 600, tag = skin + ' ' + width;
      const ctx = await browser.newContext({ viewport: { width, height }, ...(phone ? { hasTouch: true, isMobile: true } : {}) });
      await ctx.addInitScript((skin) => { try { localStorage.setItem('agentnet.skin', skin); } catch (_) { /* opaque */ } }, skin);
      const page = await ctx.newPage(), errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(target);
      assert.equal(await act(page, 'unread', [...bob, ...carol]), 200, 'start: Bob 3 and muted Carol 2 unread');
      const nav = page.getByRole('navigation', { name: 'Main' });
      const chats = nav.getByRole('button', { name: 'Chats', exact: true });
      const badge = chats.locator('[data-part=chats-unread]');
      const rows = page.locator('[data-part=chat-row]');
      await rows.filter({ hasText: 'Bob' }).first().waitFor({ timeout: 15000 });
      if (!phone) {
        await chats.click(); // the active Chats item collapses the list
        await page.waitForFunction(() => document.getElementById('skin')?.shadowRoot?.querySelector('#an-list-column[data-hidden]'), null, { timeout: 3000 });
      }
      if (shots) await page.screenshot({ path: path.join(shots, 'chatsbadge-' + skin + '-' + width + '-count.png') });
      await badge.waitFor({ timeout: 5000 });
      assert.equal((await badge.innerText()).trim(), '3', tag + ': count of unmuted unread');
      assert.equal(await chats.getAttribute('aria-description'), '3 unread', tag + ': spoken count, name still Chats');
      if (phone) {
        // Even "99+" sits beside the tab's icon, never over it, down to a 320px phone
        // (inside its own tab from 360px; at 320px it may reach the tab's empty edge).
        for (const w of [411, 390, 360, 320]) {
          await page.setViewportSize({ width: w, height });
          const g = await badge.evaluate((b) => {
            const text = b.textContent; b.textContent = '99+';
            const r = (n) => n.getBoundingClientRect(), icon = r(b.parentElement.querySelector('svg')), mark = r(b), tab = r(b.parentElement);
            b.textContent = text;
            return { iconRight: icon.right, iconTop: icon.top, badgeLeft: mark.left, badgeRight: mark.right, tabRight: tab.right };
          });
          assert.ok(g.badgeLeft >= g.iconRight - 0.5, tag + ' at ' + w + 'px: 99+ badge clear of the icon ' + JSON.stringify(g));
          if (w >= 360) assert.ok(g.badgeRight <= g.tabRight, tag + ' at ' + w + 'px: 99+ badge inside its tab ' + JSON.stringify(g));
        }
        await page.setViewportSize({ width, height });
      }
      if (!phone) {
        await chats.click(); // show the list again to open Bob
        // Desktop keeps the rail in view: input to the count becoming the
        // muted dot, measured in the page frame by frame.
        await page.evaluate(() => {
          const w = window.__mel889 = {}, root = () => document.getElementById('skin')?.shadowRoot;
          addEventListener('pointerdown', () => { w.t0 = performance.now(); }, { capture: true, once: true });
          const tick = () => { const b = root()?.querySelector('[data-part=chats-unread]'); if (w.t0 && b && b.hasAttribute('data-muted') && b.getBoundingClientRect().width > 0) w.ms = performance.now() - w.t0; else requestAnimationFrame(tick); };
          requestAnimationFrame(tick);
        });
        await rows.filter({ hasText: 'Bob' }).first().click();
        const ms = await page.waitForFunction(() => window.__mel889.ms, null, { timeout: 3000 }).then((h) => h.jsonValue());
        assert.ok(ms < 1100, tag + ': reading turned the count into the dot in ' + ms + ' ms');
        timings.push(tag + ' read-count-to-dot ' + ms.toFixed(0) + 'ms');
        await chats.click(); // collapse again
      } else {
        // The phone's open chat covers the tabs: read Bob, go Back to chats,
        // and check the tab once the card has left.
        // Back only once Bob's read was accepted, so the open chat really read.
        const read = page.waitForResponse((r) => r.url().endsWith('/api/act') && r.request().method() === 'POST' && (r.request().postData() || '').includes('"read"') && bob.some((id) => (r.request().postData() || '').includes(id)), { timeout: 5000 });
        await rows.filter({ hasText: 'Bob' }).first().tap();
        assert.equal((await read).status(), 200, tag + ': Bob read');
        await page.getByRole('button', { name: 'Back to chats', exact: true }).tap();
        await page.waitForFunction(() => !document.getElementById('skin')?.shadowRoot?.querySelector('[data-card]'), null, { timeout: 3000 });
      }
      await page.waitForFunction(() => document.getElementById('skin')?.shadowRoot?.querySelector('[data-part=chats-unread][data-muted]'), null, { timeout: 3000 });
      await badge.waitFor({ state: 'visible' });
      assert.equal(await badge.getAttribute('data-muted'), '', tag + ': muted-only unread is a dot');
      assert.ok(await badge.isVisible(), tag + ': dot visible');
      assert.equal(await chats.getAttribute('aria-description'), 'Unread in muted chats', tag + ': spoken dot');
      if (shots) await page.screenshot({ path: path.join(shots, 'chatsbadge-' + skin + '-' + width + '-dot.png') });
      // Another device reads Carol: only the server changes.
      assert.equal(await act(page, 'read', carol), 200, tag + ': remote read');
      await badge.waitFor({ state: 'detached', timeout: 5000 });
      assert.ok(await chats.isVisible(), tag + ': Chats item in view, without a badge');
      assert.equal(await chats.getAttribute('aria-description'), null, tag + ': no description when nothing is unread');
      if (shots) await page.screenshot({ path: path.join(shots, 'chatsbadge-' + skin + '-' + width + '-clear.png') });
      assert.deepEqual(errors, [], tag + ': page errors');
      await ctx.close();
    }
    console.log(timings.join('\n'));
    console.log('chats badge rendered PASS: Comic and Office at 1280 (collapsed list) and 390 (after Back to chats) — count, reading leaves the muted-only dot, a read elsewhere clears it');
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
