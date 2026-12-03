// MEL-889 in Chromium on Comic and Office: with the chat list collapsed the
// Chats rail item shows the unread count (the app badge's alert_total); a
// phone's Chats tab shows the same. Opening the chat clears it at the next
// frame; muted-only unread leaves a dot; a read from another device (a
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
      if (!phone) await chats.click(); // show the list again to open Bob
      // Input to the count leaving, measured in the page frame by frame.
      await page.evaluate(() => {
        const w = window.__mel889 = {};
        addEventListener('pointerdown', () => { w.t0 = performance.now(); }, { capture: true, once: true });
        const tick = () => { const b = document.getElementById('skin')?.shadowRoot?.querySelector('[data-part=chats-unread]'); if (w.t0 && (!b || b.textContent.trim() === '')) w.ms = performance.now() - w.t0; else requestAnimationFrame(tick); };
        requestAnimationFrame(tick);
      });
      await rows.filter({ hasText: 'Bob' }).first().click();
      const ms = await page.waitForFunction(() => window.__mel889.ms, null, { timeout: 3000 }).then((h) => h.jsonValue());
      assert.ok(ms < 1100, tag + ': reading cleared the count in ' + ms + ' ms');
      timings.push(tag + ' read-clears-count ' + ms.toFixed(0) + 'ms');
      if (phone) await page.goBack().catch(() => {});
      else await chats.click();
      await badge.waitFor();
      assert.equal(await badge.getAttribute('data-muted'), '', tag + ': muted-only unread is a dot');
      assert.equal(await chats.getAttribute('aria-description'), 'Unread in muted chats', tag + ': spoken dot');
      if (shots) await page.screenshot({ path: path.join(shots, 'chatsbadge-' + skin + '-' + width + '-dot.png') });
      // Another device reads Carol: only the server changes.
      assert.equal(await act(page, 'read', carol), 200, tag + ': remote read');
      await badge.waitFor({ state: 'detached', timeout: 5000 });
      assert.equal(await chats.getAttribute('aria-description'), null, tag + ': no description when nothing is unread');
      if (shots) await page.screenshot({ path: path.join(shots, 'chatsbadge-' + skin + '-' + width + '-clear.png') });
      assert.deepEqual(errors, [], tag + ': page errors');
      await ctx.close();
    }
    console.log(timings.join('\n'));
    console.log('chats badge rendered PASS: Comic and Office at 1280 (collapsed list) and 390 — count, cleared by reading, muted-only dot, cleared by a read elsewhere');
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
