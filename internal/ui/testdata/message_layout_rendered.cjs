// The message layout, tags and one message menu (owner, 2026-12-25;
// docs/INTERACTION_COVERAGE.md, "Message layout, tags and the message menu").
const assert = require('node:assert/strict'), path = require('node:path');
const { chromium, webkit } = require(process.env.AGENTNET_PLAYWRIGHT);
const { start } = require('./theme_world.cjs');

// A message asked of several agents got only as far as the copy that got least far.
const source = require('node:fs').readFileSync(path.join(__dirname, '../web/src/features/Message.tsx'), 'utf8'), at = source.indexOf('function sentState');
const sentState = require('node:vm').runInNewContext(require('node:module').stripTypeScriptTypes(source.slice(at, source.indexOf('/** metaMark', at))) + '\nsentState', { problem: s => ['waiting', 'expired', 'not_delivered'].includes(s) });
for (const [states, want] of [[['delivered', 'delivered'], 'delivered'], [['delivered', 'custody'], 'custody'], [['delivered', 'queued'], 'queued'], [['queued', 'not_delivered'], 'not_delivered'], [['delivered', ''], '']])
  assert.equal(sentState({}, states.map(state => ({ state }))).s, want, 'the mark of a message to several agents: ' + states);
assert.equal(sentState({ state: 'custody', delivery: 'delivered' }).s, 'delivered', 'everyone counted wins over one copy');

(async () => {
  const world = await start(), browser = await chromium.launch({ executablePath: process.env.AGENTNET_CHROMIUM });
  const run = async (skin, width, open, theme = "light") => {
    const name = skin + ' ' + theme + ' ' + open + ' ' + width, touch = width < 600;
    const page = await browser.newPage({ viewport: { width, height: 860 }, hasTouch: touch, isMobile: touch }), errors = [];
    page.setDefaultTimeout(8000);
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(world.origin + '/?skin=' + skin + '&theme=' + theme + '&open=' + open);
    await page.waitForFunction(() => window.ready);
    const bubble = text => page.locator('[data-part=bubble]', text === 'ok' ? { has: page.locator('[data-quote-root]', { hasText: /^ok/ }) } : { hasText: text }).first();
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
    const openMore = async text => { await bubble(text).hover(); await bubble(text).locator('[data-part=message-tools]').hover(); await bubble(text).getByRole('button', { name: 'More actions', exact: true }).click(); };
    // MEL-966: verify the visible order, including the actual glyphs. A
    // frequently used plus belongs in the menu, never on the fixed row.
    const checkRow = async (at, left = false) => {
      const row = await at.evaluate((el, left) => {
        const tools = el.querySelector('[data-part=message-tools]'), box = tools.getBoundingClientRect();
        const bubble = el.getBoundingClientRect(), log = el.closest('[role=log]').parentElement.getBoundingClientRect();
        const expected = left ? Math.min(bubble.left - 26, bubble.right - box.width) : Math.max(bubble.left, bubble.right + 26 - box.width);
        const buttons = [...tools.querySelectorAll('button')].sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
        return {
          labels: buttons.map(b => b.getAttribute('aria-label')),
          icons: buttons.slice(0, 3).map(b => b.textContent),
          picker: buttons[3]?.title,
          offset: box.left - expected, bottom: box.bottom - bubble.bottom,
          inside: box.left >= log.left && box.right <= log.right && box.height <= 36,
          blocked: buttons.filter(b => {
            const r = b.getBoundingClientRect();
            return !b.contains(el.getRootNode().elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
          }).map(b => b.getAttribute('aria-label')),
        };
      }, left);
      assert.deepEqual(row.labels, ['React 👍', 'React ❤️', 'React 😂', 'React', 'Reply', 'More actions'], name);
      assert.deepEqual(row.icons, ['👍', '❤️', '😂'], name);
      assert.equal(row.picker, 'All emoji', name);
      assert(row.inside && Math.abs(row.offset) <= 2 && Math.abs(row.bottom) <= 9, name + ': bottom edge ' + JSON.stringify(row));
      assert.deepEqual(row.blocked, [], name);
    };
    const hoverRow = async (text, left, shot) => {
      const at = bubble(text), bar = at.locator('[data-part=message-tools]');
      await at.evaluate(el => el.scrollIntoView({ block: el.offsetHeight > innerHeight / 2 ? 'end' : 'center' }));
      await at.hover();
      await bar.waitFor();
      const corner = await bar.evaluate(el => {
        const r = el.getBoundingClientRect(), bubble = el.closest('[data-message-bubble]'), b = bubble.getBoundingClientRect();
        const mark = [...bubble.querySelectorAll('[data-part=message-time]')].pop().getBoundingClientRect();
        return { width: r.width, height: r.height, round: getComputedStyle(el).borderTopLeftRadius,
          left: b.left - r.right, right: r.left - b.right, bottom: r.bottom - b.bottom,
          overMark: r.left < mark.right && r.right > mark.left, buttons: el.querySelectorAll('button').length };
      });
      assert(corner.buttons === 1 && corner.width === corner.height && corner.width <= 36 && (corner.round === '50%' || parseFloat(corner.round) >= corner.width / 2)
        && Math.abs(left ? corner.left : corner.right) <= 10 && Math.abs(corner.bottom) <= 9 && !corner.overMark, name + ': one round button on the corner ' + JSON.stringify(corner));
      const capture = async label => {
        if (!process.env.AGENTNET_LAYOUT_SHOTS || !shot) return;
        await bar.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
        await page.screenshot({ path: path.join(process.env.AGENTNET_LAYOUT_SHOTS, [skin, theme, width, shot, label].join('-') + '.png') });
      };
      await capture('corner');
      await bar.hover();
      await bar.getByRole('button', { name: 'More actions', exact: true }).waitFor();
      await checkRow(at, left);
      await capture('row');
    };
    await page.evaluate(() => localStorage.setItem('agentnet.messenger.reaction-usage.v1', JSON.stringify([['➕', 99]])));
    if (touch) {
      const prose = bubble(mine).locator('[data-quote-root]').first(), sheet = page.getByRole('dialog');
      await prose.scrollIntoViewIfNeeded();
      const point = await prose.evaluate(el => {
        const word = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode();
        const range = document.createRange();
        range.setStart(word, 0); range.setEnd(word, 3);
        const r = range.getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
      });
      const cdp = await page.context().newCDPSession(page);
      const checkHold = async () => {
        assert.equal(await sheet.count(), 1, name + ': precisely one action sheet');
        assert.equal(await sheet.getByRole('button', { name: 'Quote', exact: true }).count(), 0);
        await sheet.getByRole('button', { name: 'Copy text', exact: true }).waitFor();
        assert.equal(await prose.evaluate(el => (el.getRootNode().getSelection?.() || getSelection()).toString()), '');
        assert.equal(await prose.evaluate(el => getComputedStyle(el.closest('[data-message-bubble]')).userSelect), 'none');
      };
      try {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
        await sheet.waitFor();
        // Stay down past Chromium's native long-press threshold.
        await page.waitForTimeout(750);
        await checkHold();
      } finally {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await cdp.detach();
      }
      await checkHold();
      await page.keyboard.press('Escape');
      await sheet.waitFor({state:'hidden'});
      assert.notEqual(await prose.evaluate(el => getComputedStyle(el.closest('[data-message-bubble]')).userSelect), 'none');
    }
    if (width === 800) {
      // A narrower window with a mouse has the same controls, on the inner side of your own messages.
      // "Sure" is short enough that the bar must align to the opposite edge.
      for (const text of [mine, theirs, ...(open === 'dm' ? ['Sure'] : [])]) {
        await hoverRow(text, text !== theirs, open === 'dm' && text === mine ? 'own' : '');
        await bubble(text).getByRole('button', { name: 'More actions', exact: true }).click();
        await page.locator('[data-message-menu]').waitFor();
        await page.keyboard.press('Escape'); await page.locator('[data-message-menu]').waitFor({ state: 'detached' });
        assert.equal(await bubble(text).getByRole('button', { name: /^React ./ }).count(), 3, name + ': a few emoji');
        await page.mouse.move(2, 2);
      }
    }
    if (wide) {
      // The name and the face are on top; the time ends the bubble's last line.
      await row.evaluate(el => el.scrollIntoView({ block: 'center' })); // at the pane's top edge the face slides down to stay in view
      const head = await row.evaluate(el => { const top = s => el.querySelector(s).getBoundingClientRect().top, bubble = top('[data-part=bubble]'), name = top('[data-part=message-name]'); return { name, bubble, face: [...el.closest('[data-part=message-rows]').querySelectorAll('[data-part=message-face]')].map(f => f.getBoundingClientRect().top).find(t => Math.abs(t - name) < 24) }; });
      assert(head.face <= head.bubble && head.name <= head.bubble, name + ': face and name on top ' + JSON.stringify(head));
      // One small button on the message's corner; pointing at it opens the row (owner, 2026-12-26).
      for (const text of [mine, 'I went through the photos', ...(open === 'group' ? ['Checked all three suppliers', 'ok'] : [])]) {
        const shot = width === 1280 && open === 'group' ? text === 'ok' ? 'short' : text === 'I went through the photos' ? 'long' : '' : '';
        await hoverRow(text, false, shot);
        await page.mouse.move(2, 2);
        await bubble(text).locator('[data-part=message-tools]').waitFor({ state: 'detached' });
      }
      // No room above: the row opens in view all the same.
      await bubble(mine).evaluate(el => el.scrollIntoView({ block: 'start' }));
      await bubble(mine).hover(); await bubble(mine).locator('[data-part=message-tools]').hover();
      await bubble(mine).getByRole('button', { name: 'More actions', exact: true }).waitFor();
      const seen = await bubble(mine).evaluate(el => { const log = el.closest('[role=log]').getBoundingClientRect(); return [...el.querySelectorAll('[data-part=message-tools] button')].every(b => { const r = b.getBoundingClientRect(); return r.top >= log.top - 1 && r.bottom <= log.bottom + 1; }); });
      assert(seen, name + ': the row stays in view at the top of the chat');
      await checkRow(bubble(mine)); await page.mouse.move(2, 2);
      // "…" and a right-click open the same small menu; no window over the chat.
      const menu = page.locator('[data-message-menu]'), items = async () => { await menu.waitFor(); const list = await menu.locator('[role^=menuitem]').evaluateAll(all => all.map(el => el.getAttribute('aria-label') || el.textContent.trim())); await page.keyboard.press('Escape'); await menu.waitFor({ state: 'detached' }); return list; };
      await bubble(mine).scrollIntoViewIfNeeded();
      await openMore(mine);
      const dots = await items();
      // Something chosen, or a press elsewhere, with the mouse away from it: the row goes too, not only its menu or window.
      const gone = async what => { await page.waitForFunction(() => !document.querySelector('#skin').shadowRoot.querySelector('[data-part=message-tools][data-open]'), null, { timeout: 2000 }).catch(() => assert.fail(name + ': the row stays open after ' + what)); };
      await openMore(mine); await menu.getByRole('menuitem', { name: 'Copy text', exact: true }).click(); await menu.waitFor({ state: 'detached' });
      await page.mouse.move(2, 2); await gone('a choice in the menu');
      await openMore(mine); await menu.waitFor(); await page.mouse.click(2, 2); await menu.waitFor({ state: 'detached' }); await gone('a press outside the menu');
      await bubble(mine).hover(); await bubble(mine).locator('[data-part=message-tools]').hover(); await bubble(mine).getByRole('button', { name: 'React', exact: true }).click();
      await page.getByRole('dialog').waitFor(); await page.mouse.click(2, 2); await page.getByRole('dialog').waitFor({ state: 'detached' }); await gone('a press outside the emoji');
      await bubble(mine).click({ button: 'right', position: { x: 12, y: 12 } });
      assert.equal(await page.getByRole('dialog').count(), 0, name + ': a right-click opens no window');
      const all = await items();
      assert.deepEqual(all.filter(n => !/^(React .|More reactions$|Reply$)/.test(n)), dots, name + ': one message menu; the row beside "…" already has the emoji and Reply');
      assert(all[0] === 'React ➕' && all.includes('More reactions') && all.includes('Reply'), name + ': reactions first ' + all);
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
    if (wide) {
      // Selected words can be quoted from "…" as from a right-click.
      await bubble(theirs).evaluate(el => { const p = el.querySelector('[data-quote-root]'), words = document.createTreeWalker(p, NodeFilter.SHOW_TEXT).nextNode(), at = document.createRange(); at.setStart(words, 0); at.setEnd(words, 5); const now = el.getRootNode().getSelection?.() || getSelection(); now.removeAllRanges(); now.addRange(at); });
      await openMore(theirs);
      assert.equal(await page.locator('[data-message-menu]').getByRole('menuitem', { name: 'Reply', exact: true }).count(), 0);
      await page.locator('[data-message-menu]').getByRole('menuitem', { name: 'Quote and Reply', exact: true }).click();
      await page.getByRole('button', { name: 'Cancel reply', exact: true }).waitFor();
      assert.match(await page.locator('[data-part=composer]').innerText(), new RegExp(theirs.slice(0, 5)), name + ': the words picked are quoted');
      await page.getByRole('button', { name: 'Cancel reply', exact: true }).click();
    }
    // What stands under a message comes and goes: the sender's face follows its
    // bubble without changing any row's height, which would lay the chat out twice.
    const faces = await page.evaluate(async () => {
      const root = document.querySelector('#skin').shadowRoot, frame = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))), errors = [];
      const rows = root.querySelector('[data-part=message-rows]'), tails = [...rows.querySelectorAll('[data-part=message-tail]')], height = () => rows.getBoundingClientRect().height;
      const failed = e => errors.push(e.message); addEventListener('error', failed);
      const before = height(), added = tails.map(tail => { const line = document.createElement('div'); line.style.height = '120px'; tail.append(line); return line; });
      await frame(); const grown = height() - before;
      const low = [...rows.querySelectorAll('[data-part=message-run]')].filter(run => { const face = run.querySelector('[data-part=message-face]').getBoundingClientRect(), near = [...rows.querySelectorAll('[data-part=bubble]')].filter(b => b.getBoundingClientRect().top < face.bottom).pop(); return near && face.bottom > near.getBoundingClientRect().bottom + 1; }).length;
      for (const line of added) line.remove();
      await frame(); removeEventListener('error', failed);
      return { runs: rows.querySelectorAll('[data-part=message-run]').length, low, grown: Math.round(grown), want: 120 * tails.length, back: Math.round(height() - before), errors };
    });
    assert(faces.runs > 0 && !faces.low && faces.grown === faces.want && faces.back === 0 && !faces.errors.length, name + ': the sender\u2019s face follows its message ' + JSON.stringify(faces));
    // Every message says when, inside itself, and yours how far it got.
    const said = await page.locator('[data-part=bubble]').evaluateAll(all => all.map(el => { const b = el.getBoundingClientRect(), t = [...el.querySelectorAll('[data-part=message-time]')].pop()?.getBoundingClientRect(); return { text: el.textContent.slice(0, 40), mine: el.closest('[data-from]').dataset.from === 'me', mark: !!el.querySelector('[data-delivery]'), corner: t && t.width > 0 && b.right - t.right < 24 && b.bottom - t.bottom < 16 }; }));
    assert(said.length > 5 && said.every(x => x.corner && (!x.mine || x.mark)), name + ': time and mark in every message ' + JSON.stringify(said.filter(x => !x.corner || x.mine && !x.mark)));
    if (open === 'group') {
      const report = await box(bubble('Checked all three suppliers')), text = await box(bubble('I went through the photos'));
      if (wide) {
        const words = await bubble('Checked all three suppliers').evaluate(el => Math.max(...[...el.querySelectorAll('p,li')].map(p => p.getBoundingClientRect().width)));
        assert(text.width <= 641 && words <= 641 && (width === 1280 ? report.width > text.width + 10 : report.width >= text.width), name + ': text keeps a readable line, a table uses the chat ' + JSON.stringify({ text: text.width, words, report: report.width }));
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
    const pulp = process.env.AGENTNET_THEME_SKINS?.split(',').some(s => s.startsWith('pulp='));
    for (const skin of ['comic', 'office', ...(pulp ? ['pulp'] : [])]) {
      for (const theme of skin === 'pulp' ? ['light', 'dark'] : ['dark']) {
        cases.push([skin, 1280, 'group', theme], [skin, 800, 'dm', theme]);
      }
    }
    const done = [];
    for (const c of cases) done.push(await run(...c));
    // The desktop app's own engine keeps a selection to itself: words marked with the mouse are quoted there too.
    if (require('node:fs').existsSync(webkit.executablePath())) {
      const app = await webkit.launch();
      try {
        const page = await app.newPage({ viewport: { width: 1280, height: 860 } }); page.setDefaultTimeout(8000);
        await page.goto(world.origin + '/?skin=office&theme=light&open=dm'); await page.waitForFunction(() => window.ready);
        const said = page.locator('[data-part=bubble]', { hasText: 'Great, thank you' }).first(), menu = page.locator('[data-message-menu]');
        await said.locator('[data-quote-root]').dblclick({ position: { x: 12, y: 12 } });
        await said.locator('[data-part=message-tools]').hover(); await said.getByRole('button', { name: 'More actions', exact: true }).click();
        await menu.getByRole('menuitem', { name: 'Quote and Reply', exact: true }).click();
        await page.getByRole('button', { name: 'Cancel reply', exact: true }).waitFor();
        assert.match(await page.locator('[data-part=composer]').innerText(), /Great/, 'the marked word is quoted in WebKit');
        done.push('webkit quote');
      } finally { await app.close(); }
    } else { assert.notEqual(process.env.AGENTNET_THEME_DESKTOP, 'webkit', 'WebKit is asked for but not installed'); console.log('SKIP the quote in WebKit: not installed here'); }
    console.log('PASS ' + done.join('; '));
  } finally { await browser.close(); world.server.close(); }
})().catch(e => { console.error(e.stack || e); process.exitCode = 1; });
