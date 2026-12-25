// The message layout, tags and one message menu (owner, 2026-12-25;
// docs/INTERACTION_COVERAGE.md, "Message layout, tags and the message menu").
const assert = require('node:assert/strict'), path = require('node:path');
const { chromium } = require(process.env.AGENTNET_PLAYWRIGHT);
const { start } = require('./theme_world.cjs');

(async () => {
  const world = await start(), browser = await chromium.launch({ executablePath: process.env.AGENTNET_CHROMIUM });
  const run = async (skin, width, open) => {
    const name = skin + ' ' + open + ' ' + width, touch = width < 600;
    const page = await browser.newPage({ viewport: { width, height: 860 }, hasTouch: touch, isMobile: touch }), errors = [];
    page.setDefaultTimeout(8000);
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(world.origin + '/?skin=' + skin + '&theme=light&open=' + open);
    await page.waitForFunction(() => window.ready);
    const bubble = text => page.locator('[data-part=bubble]', { hasText: text }).first();
    const box = locator => locator.evaluate(el => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width }; });
    const [mine, theirs] = open === 'dm' ? ['Yes, this morning', 'Great, thank you'] : ['Fourth one for me too', 'Morning! The samples'];
    await bubble(mine).scrollIntoViewIfNeeded();
    const wide = width >= 1024, a = await box(bubble(mine)), b = await box(bubble(theirs));
    if (wide) assert(Math.abs(a.left - b.left) < 1, name + ': everything starts at the left ' + JSON.stringify([a, b]));
    else assert(a.left > b.left + 4 && a.right > b.right + 4, name + ': your own messages stay on the right ' + JSON.stringify([a, b]));
    const colour = text => bubble(text).evaluate(el => getComputedStyle(el).backgroundColor);
    assert.notEqual(await colour(mine), await colour(theirs), name + ': your own messages have their own colour');
    if (open === 'group') {
      // The same agent invited twice: an agent's own message still carries no line of device, code and delivery under it.
      await page.evaluate(() => { const twin = world.group.agents[0]; world.group.agents.push({ ...twin, pid: '7'.repeat(32) }); world.change(); });
      const said = page.locator('[data-part=message]').filter({ has: bubble('Checked all three suppliers') }).first();
      await page.waitForTimeout(300);
      assert.doesNotMatch(await said.innerText(), /aaaaaaaa|Delivered/, name + ': no device line under an agent\u2019s message');
    }
    const row = page.locator('[data-part=message]').filter({ has: bubble(mine) }).first();
    if (wide) {
      // Name and time on top, the face beside them; the time is not repeated in the bubble.
      const head = await row.evaluate(el => ({ face: el.querySelector('[data-part=message-face]').getBoundingClientRect().top, time: el.querySelector('time').getBoundingClientRect().bottom, bubble: el.querySelector('[data-part=bubble]').getBoundingClientRect().top, inside: el.querySelectorAll('[data-part=bubble] time').length }));
      assert(head.face <= head.bubble && head.time <= head.bubble && !head.inside, name + ': face, name and time on top ' + JSON.stringify(head));
      // The bar: on the top right corner of a wide message, beside a narrow one, never over the words.
      for (const text of [mine, 'I went through the photos']) {
        await bubble(text).evaluate(el => el.scrollIntoView({ block: 'center' })); // at the pane's top edge the bar slides down to stay in view
        await bubble(text).hover();
        const bar = bubble(text).locator('[data-part=message-tools]');
        await bar.waitFor();
        const at = await bubble(text).evaluate(el => {
          const words = document.createRange(), body = [...el.querySelectorAll('p')].find(p => p.textContent.trim());
          words.selectNodeContents(body);
          const t = el.querySelector('[data-part=message-tools]').getBoundingClientRect();
          const covered = [...words.getClientRects()].some(r => r.right > t.left + 1 && r.left < t.right - 1 && r.bottom > t.top + 3 && r.top < t.bottom - 3);
          const e = el.getBoundingClientRect();
          return { covered: covered && t.left < e.right, top: t.top - e.top, right: t.right - e.right, left: t.left - e.right, height: t.height };
        });
        assert(!at.covered && at.top <= 6 && at.height <= 40 && (at.right <= 0 || at.left >= 0), name + ': the bar keeps the words clear ' + JSON.stringify(at));
      }
      // "…" and a right-click open the same small menu; no window over the chat.
      const menu = page.locator('[data-message-menu]'), items = async () => { await menu.waitFor(); const list = await menu.locator('[role^=menuitem]').evaluateAll(all => all.map(el => el.getAttribute('aria-label') || el.textContent.trim())); await page.keyboard.press('Escape'); await menu.waitFor({ state: 'detached' }); return list; };
      await bubble(mine).scrollIntoViewIfNeeded();
      await bubble(mine).hover();
      await bubble(mine).getByRole('button', { name: 'More actions', exact: true }).click();
      const dots = await items();
      await bubble(mine).click({ button: 'right', position: { x: 12, y: 12 } });
      assert.equal(await page.getByRole('dialog').count(), 0, name + ': a right-click opens no window');
      assert.deepEqual(await items(), dots, name + ': one message menu');
      assert.deepEqual(dots.slice(0, 1).concat(dots.includes('More reactions') ? 'More reactions' : [], dots.includes('Reply') ? 'Reply' : []), ['React 👍', 'More reactions', 'Reply'], name + ': reactions first ' + dots);
      // Reply from the menu lands in the message box; a reaction from it shows at once.
      await bubble(mine).click({ button: 'right', position: { x: 12, y: 12 } });
      await menu.getByRole('menuitem', { name: 'Reply', exact: true }).click();
      await page.getByRole('button', { name: 'Cancel reply', exact: true }).waitFor();
      assert(await page.evaluate(() => document.querySelector('#skin').shadowRoot.activeElement?.matches('[data-part=composer] textarea')), name + ': reply puts the cursor in the message box');
      await bubble(mine).click({ button: 'right', position: { x: 12, y: 12 } });
      await menu.getByRole('menuitem', { name: 'Edit', exact: true }).click();
      const editor = page.getByRole('textbox', { name: 'New text', exact: true });
      await editor.waitFor(); await menu.waitFor({ state: 'detached' });
      assert(await editor.evaluate(el => el.getRootNode().activeElement === el), name + ': edit puts the cursor in the editor');
      await page.keyboard.press('Escape'); await editor.waitFor({ state: 'detached' });
    }
    if (open === 'group') {
      const report = await box(bubble('Checked all three suppliers')), text = await box(bubble('I went through the photos'));
      if (wide) {
        const words = await bubble('Checked all three suppliers').evaluate(el => Math.max(...[...el.querySelectorAll('p,li')].map(p => p.getBoundingClientRect().width)));
        assert(text.width <= 641 && words <= 641 && (width === 1280 ? report.width > text.width + 40 : report.width >= text.width), name + ': text keeps a readable line, a table uses the chat ' + JSON.stringify({ text: text.width, words, report: report.width }));
      }
      const tags = await page.locator('[data-tag]').evaluateAll(all => Object.fromEntries(all.map(el => [el.dataset.tag, getComputedStyle(el).backgroundColor])));
      assert.deepEqual(Object.keys(tags).sort(), ['agent', 'person', 'you'], name + ': tags ' + JSON.stringify(tags));
      assert.equal(tags.person, 'rgba(0, 0, 0, 0)', name + ': another person reads like a link');
      assert(/^rgb\(/.test(tags.you), name + ': your own tag is solid ' + tags.you);
    }
    // Opening the side panel must not move messages to the other side.
    if (width === 1280) {
      await page.locator('[data-part=conversation-head]').getByRole('button', { name: 'More', exact: true }).click();
      await page.getByRole('menuitem', { name: 'In this chat' }).click();
      await page.locator('aside[aria-label="In this chat"]').waitFor();
      const c = await box(bubble(mine)), d = await box(bubble(theirs));
      assert(Math.abs(c.left - d.left) < 1, name + ': the side panel keeps the layout');
    }
    if (process.env.AGENTNET_LAYOUT_SHOTS) await page.screenshot({ path: path.join(process.env.AGENTNET_LAYOUT_SHOTS, name.replaceAll(' ', '-') + '.png') });
    assert.deepEqual(errors, [], name);
    await page.close();
    return name;
  };
  try {
    const cases = [];
    for (const skin of ['comic', 'office']) for (const width of [1280, 1024, 800, 390]) for (const open of ['group', 'dm']) cases.push([skin, width, open]);
    const done = [];
    for (let i = 0; i < cases.length; i += 4) done.push(...await Promise.all(cases.slice(i, i + 4).map(c => run(...c))));
    console.log('PASS ' + done.join('; '));
  } finally { await browser.close(); world.server.close(); }
})().catch(e => { console.error(e.stack || e); process.exitCode = 1; });
