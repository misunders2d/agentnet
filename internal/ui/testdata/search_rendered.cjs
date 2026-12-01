// Message search in the real skins over a real daemon (search_rendered_test.go):
// type, see the message hits, narrow to Links, open the chat at the link.
const assert = require('node:assert/strict');
const { chromium } = require(process.env.AGENTNET_PLAYWRIGHT);
const url = process.env.SEARCH_URL, link = process.env.SEARCH_LINK, plain = process.env.SEARCH_PLAIN, topic = process.env.SEARCH_TOPIC;
assert(url && link && plain && topic, 'SEARCH_URL, SEARCH_LINK, SEARCH_PLAIN and SEARCH_TOPIC');

const visible = (page, id) => page.evaluate((id) => {
  const sr = document.getElementById('skin')?.shadowRoot || document;
  const el = sr.querySelector('[data-message-ids~="' + CSS.escape(id) + '"]') || sr.querySelector('[data-mid="' + CSS.escape(id) + '"]');
  if (!el) return false;
  const r = el.getBoundingClientRect();
  let top = 0, bottom = innerHeight;
  for (let p = el.parentElement; p; p = p.parentElement) if (/auto|scroll|hidden|clip/.test(getComputedStyle(p).overflowY)) { const b = p.getBoundingClientRect(); top = Math.max(top, b.top); bottom = Math.min(bottom, b.bottom); }
  return r.height > 0 && r.bottom > top && r.top < bottom;
}, id);

(async () => {
  const browser = await chromium.launch({ headless: true });
  const lines = [];
  try {
    for (const skin of ['comic', 'office']) for (const width of [1280, 390]) for (const how of ['click', 'enter']) {
      const ctx = await browser.newContext({ viewport: { width, height: 860 } });
      await ctx.addInitScript((skin) => { try { localStorage.setItem('agentnet.skin', skin); } catch (_) { /* opaque */ } }, skin);
      const page = await ctx.newPage(), errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.setDefaultTimeout(10000);
      await page.goto(url);
      await page.waitForFunction(() => document.getElementById('skin')?.shadowRoot?.querySelector('[data-part=chat-row]'), null, { timeout: 15000 });
      const on = await page.evaluate(() => [...(document.getElementById('skin')?.shadowRoot?.querySelectorAll('link[rel=stylesheet]') || [])].filter((l) => l.media !== 'not all').map((l) => new URL(l.href).pathname).filter((p) => p.startsWith('/assets/skins/')).map((p) => p.split('/')[3]).join(','));
      assert.equal(on, skin, 'skin in use');
      const tag = skin + ' ' + width + ' ' + how;
      const box = page.getByPlaceholder('Search chats and messages', { exact: true });
      if (!(await box.isVisible())) await page.getByRole('button', { name: 'Search chats', exact: true }).click();
      const t0 = Date.now();
      await box.fill('youtube');
      const hits = page.locator('[data-part="message-hit"]');
      await hits.nth(1).waitFor();
      const shown = Date.now() - t0;
      assert.equal(await hits.count(), 2, tag + ': both messages that say youtube');
      assert.match(await hits.nth(0).innerText(), /watch it on youtube tonight/, tag + ': newest first');
      assert.match(await hits.nth(1).innerText(), /youtube\.com\/watch/, tag + ': the older link');
      assert.equal(await hits.nth(0).locator('mark').first().innerText(), 'youtube', tag + ': the query is highlighted');
      const chips = page.getByRole('group', { name: 'Search in', exact: true });
      assert.equal(await chips.getByRole('button', { name: 'All', exact: true }).getAttribute('aria-pressed'), 'true');
      if (how === 'enter') {
        // Arrows walk from the box into the hits and back; Files narrows to
        // file names (none here); Show more pages on.
        const focused = () => page.evaluate(() => { const a = document.getElementById('skin').shadowRoot.activeElement; const all = [...document.getElementById('skin').shadowRoot.querySelectorAll('[data-part="message-hit"]')]; return a?.tagName === 'INPUT' ? 'box' : a?.dataset.part === 'chat-row' ? 'chat' : all.indexOf(a); });
        const chatRows = await page.locator('[data-part="chat-row"]').count();
        await box.focus();
        await box.press('ArrowDown');
        for (let i = 1; i < chatRows; i++) { assert.equal(await focused(), 'chat', tag + ': chat rows come first'); await page.keyboard.press('ArrowDown'); }
        if (chatRows) { assert.equal(await focused(), 'chat', tag + ': the last chat row'); await page.keyboard.press('ArrowDown'); }
        assert.equal(await focused(), 0, tag + ': ArrowDown reaches the first hit after ' + chatRows + ' chat rows');
        await page.keyboard.press('ArrowDown');
        assert.equal(await focused(), 1, tag + ': ArrowDown to the next hit');
        await page.keyboard.press('ArrowUp');
        await page.keyboard.press('ArrowUp');
        assert.equal(await focused(), chatRows ? 'chat' : 'box', tag + ': ArrowUp from the first hit returns to the last chat row or the box');
        await chips.getByRole('button', { name: 'Files', exact: true }).click();
        assert.equal(await chips.getByRole('button', { name: 'Files', exact: true }).getAttribute('aria-pressed'), 'true');
        await page.getByText('No files match “youtube”.', { exact: true }).waitFor();
        assert.equal(await hits.count(), 0, tag + ': no file is named youtube');
        await chips.getByRole('button', { name: 'All', exact: true }).click();
        await box.fill('pallets');
        await hits.nth(19).waitFor();
        assert.equal(await hits.count(), 20, tag + ': one page of 20');
        await page.getByRole('button', { name: 'Show more messages', exact: true }).click();
        await hits.nth(39).waitFor();
        assert.match(await hits.nth(39).innerText(), /Shipment note 20:/, tag + ': the next page continues, newest first');
        // A failed page says so and Try again repeats it.
        await page.route('**/api/search?*', (r) => r.fulfill({ status: 500, contentType: 'text/plain', body: 'test failure' }));
        await box.fill('clip from');
        const failed = page.getByRole('alert').filter({ hasText: 'Messages couldn’t be searched' });
        await failed.waitFor();
        assert.equal(await hits.count(), 0, tag + ': no hits from a failed page');
        await page.unroute('**/api/search?*');
        await failed.getByRole('button', { name: 'Try again', exact: true }).click();
        await hits.first().waitFor();
        assert.match(await hits.first().innerText(), /clip from yesterday/, tag + ': Try again found it');
        await box.fill('youtube');
        await hits.nth(1).waitFor();
      }
      await chips.getByRole('button', { name: 'Links', exact: true }).click();
      assert.equal(await chips.getByRole('button', { name: 'Links', exact: true }).getAttribute('aria-pressed'), 'true');
      await page.getByRole('heading', { name: 'Links', exact: true }).waitFor();
      await page.waitForFunction(() => { const sr = document.getElementById('skin').shadowRoot; const h = sr.querySelectorAll('[data-part="message-hit"]'); return h.length === 1 && /youtube\.com/.test(h[0].textContent); });
      assert.equal(await page.locator('[data-part="chat-row"]').count(), 0, tag + ': Links lists messages only');
      assert.equal(await visible(page, link), false, tag + ': the link is not on screen before the jump');
      if (how === 'click') await hits.first().click();
      else { await box.focus(); await box.press('Enter'); }
      await page.waitForFunction((id) => { const sr = document.getElementById('skin').shadowRoot; return !!(sr.querySelector('[data-message-ids~="' + CSS.escape(id) + '"]') || sr.querySelector('[data-mid="' + CSS.escape(id) + '"]')); }, link);
      let seen = false;
      for (let i = 0; i < 40 && !seen; i++) { seen = await visible(page, link); if (!seen) await page.waitForTimeout(50); }
      assert(seen, tag + ': the chat opens at the link');
      if (how === 'click') {
        // A hit in a named topic names the topic and opens it at the message.
        await page.goto(url);
        await page.waitForFunction(() => document.getElementById('skin')?.shadowRoot?.querySelector('[data-part=chat-row]'), null, { timeout: 15000 });
        if (!(await box.isVisible())) await page.getByRole('button', { name: 'Search chats', exact: true }).click();
        await box.fill('dock recap');
        await hits.first().waitFor();
        assert.equal(await hits.count(), 1, tag + ': one topic hit');
        assert.match(await hits.first().innerText(), / · Friday recap/, tag + ': the hit names its topic');
        await hits.first().click();
        seen = false;
        for (let i = 0; i < 60 && !seen; i++) { seen = await visible(page, topic); if (!seen) await page.waitForTimeout(50); }
        assert(seen, tag + ': the topic opens at its message');
        assert.equal(await visible(page, link), false, tag + ': the Main flow link is not shown in the topic');
      }
      assert.deepEqual(errors, [], tag + ': page errors');
      lines.push(tag + ': hits shown ' + shown + ' ms after typing; Links narrowed to 1; opened at the link' + (how === 'enter' ? '; arrows, Files, Show more and Try again checked' : '; topic hit opened its topic'));
      await ctx.close();
    }
  } finally { await browser.close(); }
  console.log(lines.join('\n'));
  console.log('search rendered PASS');
})().catch((e) => { console.error(e.stack); process.exitCode = 1; });
