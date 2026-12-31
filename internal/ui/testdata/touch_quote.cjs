// MEL-905. The touch paths use real touch events from the bubble through
// Quote. Keyboard entry and adjustments are exercised separately.
const assert = require('node:assert/strict');
const path = require('node:path');
const button = (page, name) => page.getByRole('dialog').getByRole('button', { name, exact: true });
const picker = page => page.locator('[data-quote-picker]');
// Read the glyph position, then send real touch events. No selection API.
async function tapWord(page, text, last = false) {
  const point = await picker(page).evaluate((root, { text, last }) => {
    const nodes = [...root.querySelectorAll('[data-at]')];
    const el = (last ? nodes.reverse() : nodes).find(n => n.textContent.includes(text));
    if (!el) throw Error('No word ' + text);
    const at = last ? el.textContent.lastIndexOf(text) : el.textContent.indexOf(text);
    const r = document.createRange();
    r.setStart(el.firstChild, at);
    r.setEnd(el.firstChild, at + text.length);
    const box = root.parentElement.getBoundingClientRect();
    const initial = r.getClientRects()[0];
    if (initial.top < box.top || initial.bottom > box.bottom) root.parentElement.scrollTop += initial.top - box.top - 60;
    const rect = r.getClientRects()[0];
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }, { text, last });
  await page.touchscreen.tap(point.x, point.y);
}
const selected = page => picker(page).locator('mark').evaluateAll(nodes => nodes.map(n => n.textContent).join(''));

async function hold(page, prose, move = false) {
  if (!move) await prose.evaluate(el => {
    if (!el.hasAttribute('data-quote-picker')) el.scrollIntoView({ block: 'center' });
  });
  const point = await prose.evaluate(el => {
    if (el.hasAttribute('data-quote-picker')) {
      const r = el.parentElement.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height * 0.75 };
    }
    const r = el.getBoundingClientRect();
    return { x: r.left + 22, y: r.top < 160 ? innerHeight / 2 : r.top + 12 };
  });
  const cdp = await page.context().newCDPSession(page);
  const send = (type, p) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [p] : [] });
  await send('touchStart', point);
  try {
    if (move) for (let i = 1; i <= 6; i++) await send('touchMove', { ...point, y: point.y - 20 * i });
    if (!move) await page.waitForTimeout(350);
  } finally {
    await send('touchEnd');
    await cdp.detach();
  }
}

async function openPicker(page, id) {
  const prose = page.locator('[data-mid="' + id + '"] [data-quote-root]');
  await hold(page, prose);
  const sheet = page.getByRole('dialog');
  await button(page, 'Select text').waitFor({ timeout: 1100 });
  assert.equal(await sheet.count(), 1);
  assert.equal(await button(page, 'Quote').count(), 0);
  const start = performance.now();
  await button(page, 'Select text').tap();
  await picker(page).waitFor({ timeout: 1100 });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const ms = Math.round(performance.now() - start);
  assert(ms < 1100);
  assert(await button(page, 'Quote').isDisabled());
  return ms;
}

async function touchQuotes(page, skin, room) {
  const form = page.locator('[data-part=composer]'), field = form.locator('textarea');
  const src = '9'.repeat(32), dlg = page.getByRole('dialog');
  const requests = () => page.evaluate(() => fixture.requests.filter(r => r.path === '/api/dm/send'));
  const cancel = async () => { await button(page, 'Cancel').tap(); await dlg.waitFor({ state: 'hidden' }); };
  const prose = page.locator('[data-mid="' + src + '"] [data-quote-root]');
  // Flush setup scrolling before arming the chat swipe. Nothing may pause
  // between touchStart and touchMove or the app can interpret a long press.
  const before = await prose.evaluate(async el => {
    el.scrollIntoView({ block: 'center', behavior: 'instant' });
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const chat = el.closest('[data-part="timeline"]').parentElement;
    window.scrollFinished = false;
    chat.addEventListener('scrollend', () => { window.scrollFinished = true; }, { once: true });
    return el.getBoundingClientRect().top;
  });
  await hold(page, prose, true);
  // Only the next chat hold needs a stationary target. Picker feedback is
  // measured at the first visible movement, before the fling ends.
  await page.waitForFunction(() => window.scrollFinished, null, { timeout: 1100 });
  assert.equal(await dlg.count(), 0, 'a scroll opens no sheet');
  assert(await prose.evaluate(el => el.getBoundingClientRect().top) < before, 'the chat scrolled');
  await field.fill('Keep my draft');
  await openPicker(page, src);
  const visible = await picker(page).innerText();
  assert(visible.includes('The secret word is plain here.'), 'picker opened the intended message');
  assert.equal(visible.match(/secret word/g).length, 1, 'only public words appear');
  await tapWord(page, 'Check');
  await tapWord(page, 'after');
  assert(await button(page, 'Quote').isDisabled(), 'never cross a spoiler');
  await cancel();
  assert.equal(await field.inputValue(), 'Keep my draft');
  assert.equal(await form.getByRole('button', { name: 'Cancel reply' }).count(), 0);
  await openPicker(page, '5'.repeat(32));
  assert.equal(await picker(page).locator('a').count(), 0);
  await tapWord(page, 'Read');
  await tapWord(page, 'first');
  assert(await button(page, 'Quote').isDisabled(), 'never quote a shortened URL');
  await cancel();
  await openPicker(page, src);
  await tapWord(page, 'relay');
  assert.equal(await selected(page), 'relay');
  await tapWord(page, 'ask');
  assert.equal(await selected(page), 'relay, then ask');
  await button(page, 'Move start later').tap();
  await button(page, 'Move end earlier').tap();
  assert.equal(await selected(page), 'elay, then as');
  await button(page, 'Move start earlier').tap();
  await button(page, 'Move end later').tap();
  await page.screenshot({ path: path.join(process.env.AGENTNET_SCREENSHOTS, skin + '-' + room + '-touch-quote.png') });
  const start = performance.now();
  await button(page, 'Quote').tap();
  await form.getByText('relay, then ask', { exact: true }).waitFor({ timeout: 1100 });
  const ms = Math.round(performance.now() - start);
  assert(ms < 1100);
  assert.equal((await requests()).length, 0);
  await form.locator('[data-part=send]').tap();
  await page.waitForFunction(() => fixture.requests.some(r => r.path === '/api/dm/send'));
  const [{ body }] = await requests();
  assert.equal(body.body, '> **relay**, then ask\n> [](agentnet:quote/v1/' + '8'.repeat(32) + '/19/15)\n\nKeep my draft');
  assert.equal(body.quote, src);
  assert.equal(body.reply_to, src);
  await page.locator('[data-reply-quote=fragment]').filter({ hasText: /relay, then ask$/ }).filter({ hasNotText: /drain/ }).first().waitFor({ timeout: 1100 });
  // Quote the second occurrence inside a reply in a topic, excluding its
  // own quote header. A hold in the active editor stays with the editor.
  await page.getByRole('button', { name: 'Warehouse', exact: true }).tap();
  const reply = page.locator('[data-mid="topic-reply"]');
  await hold(page, reply.locator('[data-quote-root]'));
  await button(page, 'Edit').tap();
  const editor = reply.getByRole('textbox', { name: 'New text' });
  await hold(page, editor);
  assert.equal(await dlg.count(), 0);
  assert.equal(await editor.inputValue(), 'Which relay? Check the relay again.');
  await reply.getByRole('button', { name: 'Cancel', exact: true }).tap();
  await openPicker(page, 'topic-reply');
  assert.equal(await picker(page).innerText(), 'Which relay? Check the relay again.');
  await tapWord(page, 'relay', true);
  await button(page, 'Move end earlier').tap();
  await button(page, 'Quote').tap();
  await form.getByText('rela', { exact: true }).waitFor({ timeout: 1100 });
  await field.fill('Topic reply');
  await form.locator('[data-part=send]').tap();
  await page.waitForFunction(() => fixture.requests.filter(r => r.path === '/api/dm/send').length === 2);
  const sent = (await requests())[1].body;
  assert.equal(sent.topic, '1'.repeat(32));
  assert.equal(sent.quote, 'topic-reply');
  assert.equal(sent.body, '> rela\n> [](agentnet:quote/v1/topic-reply/23/4)\n\nTopic reply');
  console.log('touch quote PASS', skin, room, ms);
}

async function deviceQuote(page, skin) {
  const id = '7'.repeat(32);
  await page.evaluate(id => openFixtureMessage(id), id);
  await openPicker(page, id);
  await tapWord(page, 'warehouse');
  await button(page, 'Quote').tap();
  const form = page.locator('[data-part=composer]');
  await form.getByText('Answering Brin', { exact: true }).waitFor({ timeout: 1100 });
  await form.locator('textarea').fill('Stock checked');
  await form.locator('[data-part=send]').tap();
  await page.waitForFunction(() => fixture.requests.some(r => r.path === '/api/act' && r.body.do === 'reply'));
  const answer = await page.evaluate(() => fixture.requests.find(r => r.path === '/api/act' && r.body.do === 'reply').body);
  assert.equal(answer.id, id);
  assert.equal(answer.body, '> warehouse\n\nStock checked', 'answers use the inline fragment');
  console.log('device quote PASS', skin);
}

async function pickerChecks(page, skin) {
  const id = '7'.repeat(32), row = page.locator('[data-mid="' + id + '"]');
  const dialog = page.getByRole('dialog'), status = dialog.getByRole('status'), quote = button(page, 'Quote');
  const change = patch => page.evaluate(({ id, patch }) => {
    const m = fixture.thread.messages.find(m => m.id === id);
    Object.assign(m, { edited: true, revision: (m.revision || 0) + 1 }, patch);
    reloadFixture();
  }, { id, patch });
  await row.getByRole('button', { name: /^(Message|More) actions$/ }).press('Enter');
  await button(page, 'Select text').press('Enter');
  const slider = dialog.getByRole('slider', { name: 'Word' });
  await button(page, 'Close').press('Tab');
  assert(await slider.evaluate(el => el.getRootNode().activeElement === el));
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowRight');
  assert.match(await slider.getAttribute('aria-valuetext'), /^words, 2 of 2$/);
  await page.keyboard.press('Space');
  assert.equal(await selected(page), 'Plain words');
  await button(page, 'Move start later').press('Enter');
  assert.match(await status.textContent(), /Start 2, end 11. Selected: lain words/);
  const ax = await dialog.ariaSnapshot();
  assert.match(ax, /slider "Word"/);
  assert.match(ax, /Selected: lain words/);
  await change({ text: 'Updated words' });
  await picker(page).getByText('Updated words').waitFor();
  assert.equal(await selected(page), '');
  assert(await quote.isDisabled());
  await tapWord(page, 'Updated');
  await change({ text: '', attachments: [{ name: 'report.txt', size: 12, id: 'file-1' }] });
  await dialog.waitFor({ state: 'hidden' });
  const link = 'https://example.test/**route**/' + 'x'.repeat(70);
  const sticker = '🥁 [Sticker · Bongo fox · an1/ablobfoxbongo]';
  const gif = '🎞️ [GIF · KLIPY · synthetic]';
  const text = 'Left [' + link + '](' + link + ') right ||private||\n\n' + sticker + '\n' + gif +
    '\n\n`' + sticker + '`\n\n```\n' + gif + '\n```\n\nFinish';
  await change({ text });
  await row.getByText('Finish', { exact: false }).first().waitFor();
  await openPicker(page, id);
  const shown = await picker(page).textContent();
  assert(shown.includes('example.test/…') && !shown.includes('route') && !shown.includes('private'));
  assert.equal(shown.split(sticker).length, 2, 'only inline code shows the literal sticker');
  assert.equal(shown.split(gif).length, 2, 'only fenced code shows the literal GIF');
  await tapWord(page, 'Left');
  await button(page, 'Move end later').tap();
  await button(page, 'Move end later').tap();
  assert(await quote.isDisabled());
  await button(page, 'Move end later').tap();
  assert.equal(await selected(page), 'Left  ', 'one step past the whole link');
  await tapWord(page, 'Bongo');
  assert.equal(await selected(page), 'Bongo');
  await tapWord(page, 'synthetic');
  assert(await quote.isEnabled(), 'both code literals are selectable');
  await tapWord(page, 'Finish');
  const projection = 'Left ' + link.replaceAll('**', '') + ' right [Hidden text]\n' + [sticker, gif, sticker, gif, 'Finish'].join('\n');
  assert.match(await status.textContent(), new RegExp('Start ' + (projection.indexOf('Finish') + 1) + ','));
  await quote.tap();
  const form = page.locator('[data-part=composer]');
  await form.locator('textarea').fill('After media');
  await form.locator('[data-part=send]').tap();
  await page.waitForFunction(() => fixture.requests.some(r => r.path === '/api/dm/send'));
  const sent = await page.evaluate(() => fixture.requests.find(r => r.path === '/api/dm/send').body);
  assert.equal(sent.quote, id);
  assert.equal(sent.body, '> Finish\n> [](agentnet:quote/v1/' + '6'.repeat(32) + '/' + projection.indexOf('Finish') + '/6)\n\nAfter media');
  await change({ text: 'A ' + 'x'.repeat(1022) + ' Z' });
  await row.getByText(/A xxx/).waitFor();
  await openPicker(page, id);
  await picker(page).getByText(/A xxx/).waitFor();
  await tapWord(page, 'A');
  await tapWord(page, 'xxx');
  await button(page, 'Move end later').tap();
  assert(await quote.isEnabled());
  assert.doesNotMatch(await status.textContent(), /1,024/);
  await button(page, 'Move end later').tap();
  assert(await quote.isDisabled());
  assert.match(await status.textContent(), /1,024/);
  await tapWord(page, 'A');
  await button(page, 'Move end later').tap();
  await button(page, 'Move start later').tap();
  assert.equal(await selected(page), ' ');
  assert(await quote.isDisabled());
  assert.doesNotMatch(await status.textContent(), /Selected:/);
  await change({ deleted: true });
  await dialog.waitFor({ state: 'hidden' });
  await openPicker(page, '9'.repeat(32));
  await tapWord(page, 'relay');
  await page.evaluate(() => { fixture.thread.frozen = 'Verification pending'; reloadFixture(); });
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await page.locator('[data-part=composer]').getByRole('button', { name: 'Cancel reply' }).count(), 0);
  console.log('picker keyboard, privacy and live changes PASS', skin);
}

async function longQuotes(page, skin) {
  const frame = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const measure = async fn => {
    const start = performance.now();
    await fn(); await frame();
    const ms = Math.round(performance.now() - start);
    assert(ms < 1100, ms + 'ms to visible feedback');
    return ms;
  };
  for (const [count, size, dense] of [[120, 30000, false], [1200, 100000, false], [1200, 100000, true]]) {
    const id = 'long-' + count + (dense ? '-dense' : '');
    await page.evaluate(({ id, count, size, dense }) => {
      const line = dense ? 'A1: ok, B2: 4, C3: 0. ' : 'Before dispatch, **check** the warehouse count against the invoice. Record each difference and notify the carrier.\n\n';
      fixture.thread.messages = Array.from({ length: count }, (_, i) => {
        const last = i === count - 1, key = last ? id : 'history-' + i;
        return { id: key, lid: key, dir: 'in', from: 'brin/desktop', kind: 'message',
          body: last ? line.repeat(Math.ceil(size / line.length)) + 'Final shipment' : 'Warehouse note ' + i,
          at: new Date(Date.parse('2026-10-05T08:00:00Z') + 1000 * i).toISOString() };
      });
      fixture.overview.dms[0].count = count;
      reloadFixture();
    }, { id, count, size, dense });
    await page.locator('[data-mid="' + id + '"]').waitFor();
    assert.equal(await page.evaluate(() => fixture.thread.messages.length), count);
    const open = await openPicker(page, id);
    const root = picker(page);
    const nodes = await root.locator('*').count();
    assert(nodes < size / 100);
    const before = await root.evaluate(el => el.parentElement.scrollTop);
    const scroll = await measure(async () => {
      await hold(page, root, true);
      await page.waitForFunction(before => document.querySelector('#skin').shadowRoot.querySelector('[data-quote-picker]').parentElement.scrollTop > before, before, { timeout: 1100 });
      assert.equal(await selected(page), '');
    });
    // Jump to the far end after proving the gesture moved the picker.
    await root.evaluate(el => el.parentElement.scrollTop = el.parentElement.scrollHeight);
    await frame();
    const tap = await measure(() => tapWord(page, 'shipment'));
    assert.equal(await selected(page), 'shipment');
    const adjust = await measure(() => button(page, 'Move start later').tap());
    assert.equal(await selected(page), 'hipment');
    const confirm = await measure(() => button(page, 'Quote').tap());
    const form = page.locator('[data-part=composer]');
    await form.getByText('hipment', { exact: true }).waitFor({ timeout: 1100 });
    await form.getByRole('button', { name: 'Cancel reply' }).tap();
    console.log('long quote PASS', skin, { count, size, dense, nodes, open, scroll, tap, adjust, confirm });
  }
}

async function glyph(prose, word, edge) {
  return prose.evaluate((host, { word, edge }) => {
    const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
    for (let n; n = walker.nextNode();) {
      const at = n.data.indexOf(word);
      if (at < 0) continue;
      const r = document.createRange();
      r.setStart(n, at);
      r.setEnd(n, at + word.length);
      const box = r.getClientRects()[0];
      return { x: edge ? box[edge] : box.left + box.width / 2, y: box.top + box.height / 2 };
    }
    throw Error('Missing ' + word);
  }, { word, edge });
}

async function drag(page, from, to, pause = true) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type, p) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [p] : [] });
  await send('touchStart', from);
  try {
    if (pause) await page.waitForTimeout(340);
    for (let i = 1; i <= 8; i++) await send('touchMove', {
      x: from.x + (to.x - from.x) * i / 8, y: from.y + (to.y - from.y) * i / 8,
    });
  } finally {
    await send('touchEnd');
    await cdp.detach();
  }
}

async function oversizedHandle(page, layer, quote) {
  const id = '7'.repeat(32);
  await page.evaluate(id => {
    const m = fixture.thread.messages.find(m => m.id === id);
    Object.assign(m, { edited: true, revision: 2, text: 'Start here ' + 'i'.repeat(1040) + ' Finish' });
    reloadFixture();
  }, id);
  const prose = page.locator('[data-mid="' + id + '"] [data-quote-root]').filter({ hasText: 'Finish' });
  await prose.evaluate(el => el.scrollIntoView({ block: 'center' }));
  const start = await glyph(prose, 'Start'), here = await glyph(prose, 'here'), finish = await glyph(prose, 'Finish');
  await page.touchscreen.tap(start.x, start.y);
  await layer.waitFor({ timeout: 1100 });
  await drag(page, start, here);
  await quote.waitFor({ timeout: 1100 });
  assert(await quote.isEnabled());
  const handle = layer.locator('[data-quote-handle=end]');
  const original = await handle.elementHandle();
  const adjust = async (from, to) => {
    const rect = await handle.boundingBox();
    const center = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    await drag(page, center, { x: to.x, y: center.y + to.y - from.y }, false);
    await quote.waitFor({ timeout: 1100 });
    assert(await original.evaluate(el => el.isConnected), 'keep the active touch target through release');
    assert.equal(await layer.locator('[data-quote-handle]').count(), 2);
  };
  await adjust(here, finish);
  assert(await quote.isDisabled());
  assert.match(await layer.getByRole('status').textContent(), /1,024/);
  await adjust(finish, here);
  assert(await quote.isEnabled());
  // A small refinement ends inside the handle's own hit area.
  // A synthesized click can hit the text while the handle is transparent
  // to hit testing, closing the selection instead of refining it.
  await handle.evaluate(el => {
    window.handleClick = false;
    el.getRootNode().addEventListener('click', () => { window.handleClick = true; }, { capture: true, once: true });
  });
  await adjust(here, await glyph(prose, 'here', 'right'));
  assert.equal(await page.evaluate(() => window.handleClick), false, 'handle release must not produce a click');
  await quote.tap();
  const form = page.locator('[data-part=composer]');
  await form.getByText('Start here', { exact: true }).waitFor({ timeout: 1100 });
  await form.getByRole('button', { name: 'Cancel reply' }).tap();
}

async function inlineQuotes(page, skin, room) {
  const src = '9'.repeat(32);
  const prose = page.locator('[data-mid="' + src + '"] [data-quote-root]');
  const layer = page.locator('[data-inline-quote]');
  const quote = layer.getByRole('button', { name: 'Quote', exact: true });
  const form = page.locator('[data-part=composer]');
  const arm = async () => {
    await prose.evaluate(el => el.scrollIntoView({ block: 'center' }));
    const p = await glyph(prose, 'relay');
    await page.touchscreen.tap(p.x, p.y);
    await layer.getByText('Hold and drag to select text').waitFor({ timeout: 1100 });
    return p;
  };
  const before = await arm();
  await prose.evaluate(el => {
    window.scrollFinished = false;
    el.getRootNode().addEventListener('scrollend', () => { window.scrollFinished = true; }, { capture: true, once: true });
  });
  await drag(page, before, { x: before.x, y: before.y - 80 }, false);
  await layer.waitFor({ state: 'hidden', timeout: 1100 });
  await page.waitForFunction(() => window.scrollFinished, null, { timeout: 1100 });
  assert((await glyph(prose, 'relay')).y < before.y, 'scroll before hold');
  await form.locator('textarea').fill('Keep this');
  const relay = await arm();
  await drag(page, relay, await glyph(prose, 'after'));
  await quote.waitFor({ timeout: 1100 });
  assert(await quote.isDisabled(), 'cannot cross hidden text');
  assert.match(await layer.getByRole('status').textContent(), /hidden text, shortened links and media/);
  await layer.getByRole('button', { name: 'Cancel' }).tap();
  await oversizedHandle(page, layer, quote);
  await arm();
  await page.evaluate(() => {
    window.escapeLeaked = false;
    window.addEventListener('keydown', e => { if (e.key === 'Escape') window.escapeLeaked = true; }, { once: true });
  });
  if (room === 'dm') await page.keyboard.press('Escape');
  else await layer.getByRole('button', { name: 'Cancel' }).press('Escape');
  await layer.waitFor({ state: 'hidden', timeout: 1100 });
  assert.equal(await page.evaluate(() => window.escapeLeaked), false, 'Escape stays out of side panels');
  const start = await arm();
  await drag(page, start, await glyph(prose, 'ask'));
  await quote.waitFor({ timeout: 1100 });
  assert(await quote.isEnabled());
  assert.equal(await page.getByRole('dialog').count(), 0);
  const end = await layer.locator('[data-quote-handle=end]').boundingBox();
  const center = { x: end.x + end.width / 2, y: end.y + end.height / 2 };
  const then = await glyph(prose, 'then', 'right'), ask = await glyph(prose, 'ask');
  await drag(page, center, { x: then.x, y: center.y + then.y - ask.y }, false);
  await quote.waitFor({ timeout: 1100 });
  await page.screenshot({ path: path.join(process.env.AGENTNET_SCREENSHOTS, skin + '-' + room + '-inline-quote.png') });
  const time = performance.now();
  await quote.tap();
  await form.getByText('relay, then', { exact: true }).waitFor({ timeout: 1100 });
  const ms = Math.round(performance.now() - time);
  assert(ms < 1100);
  assert.equal(await form.locator('textarea').inputValue(), 'Keep this');
  assert.equal(await page.evaluate(() => fixture.requests.filter(r => r.path === '/api/dm/send').length), 0);
  await form.locator('[data-part=send]').tap();
  await page.waitForFunction(() => fixture.requests.some(r => r.path === '/api/dm/send'));
  const sent = await page.evaluate(() => fixture.requests.find(r => r.path === '/api/dm/send').body);
  assert.equal(sent.body, '> **relay**, then\n> [](agentnet:quote/v1/' + '8'.repeat(32) + '/19/11)\n\nKeep this');
  assert.equal(sent.quote, src);
  assert.equal(sent.reply_to, src);
  for (const change of ['edit', 'freeze']) {
    const relay = await arm();
    await drag(page, await glyph(prose, 'ask'), relay);
    await quote.waitFor({ timeout: 1100 });
    await page.evaluate(({ src, change }) => {
      if (change === 'edit') Object.assign(fixture.thread.messages.find(m => m.id === src), { revision: 2 });
      else fixture.thread.frozen = 'Verification pending';
      reloadFixture();
    }, { src, change });
    await layer.waitFor({ state: 'hidden', timeout: 1100 });
  }
  console.log('inline quote PASS', skin, room, ms);
}

module.exports = { inlineQuotes, openPicker, touchQuotes, tapWord, button, pickerChecks, longQuotes, deviceQuote, glyph, drag };
