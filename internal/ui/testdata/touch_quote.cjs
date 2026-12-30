// MEL-905. Trusted touch input only, from the bubble through Quote. No
// selection API, synthetic menu, mouse or keyboard to choose the passage.
const assert = require('node:assert/strict');
const path = require('node:path');
const button = (page, name) => page.getByRole('dialog').getByRole('button', { name, exact: true });
const picker = page => page.locator('[data-quote-picker]');
const word = (page, text) => picker(page).getByText(text, { exact: true }).first();
const selected = page => picker(page).locator('mark').evaluateAll(nodes => nodes.map(n => n.textContent).join(''));

async function hold(page, prose, move = false) {
  await prose.evaluate(el => el.scrollIntoView({ block: 'center' }));
  const point = await prose.evaluate(el => {
    const r = el.getBoundingClientRect();
    return { x: r.left + 22, y: r.top + 12 };
  });
  const cdp = await page.context().newCDPSession(page);
  const send = (type, p) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [p] : [] });
  await send('touchStart', point);
  try {
    if (move) for (let i = 1; i <= 6; i++) await send('touchMove', { ...point, y: point.y - 20 * i });
    await page.waitForTimeout(350);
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
  assert(performance.now() - start < 1100);
  assert(await button(page, 'Quote').isDisabled());
}

async function touchQuotes(page, skin, room) {
  const form = page.locator('[data-part=composer]'), field = form.locator('textarea');
  const src = '9'.repeat(32), dlg = page.getByRole('dialog');
  const requests = () => page.evaluate(() => fixture.requests.filter(r => r.path === '/api/dm/send'));
  const cancel = async () => { await button(page, 'Cancel').tap(); await dlg.waitFor({ state: 'hidden' }); };
  const prose = page.locator('[data-mid="' + src + '"] [data-quote-root]');
  const before = await prose.evaluate(el => { el.scrollIntoView({ block: 'center' }); return el.getBoundingClientRect().top; });
  await hold(page, prose, true);
  assert.equal(await dlg.count(), 0, 'a scroll opens no sheet');
  assert(await prose.evaluate(el => el.getBoundingClientRect().top) < before, 'the chat scrolled');
  await field.fill('Keep my draft');
  await openPicker(page, src);
  assert.equal((await picker(page).innerText()).match(/secret word/g).length, 1, 'only public words appear');
  await word(page, 'Check').tap();
  await word(page, 'after').tap();
  assert(await button(page, 'Quote').isDisabled(), 'never cross a spoiler');
  await cancel();
  assert.equal(await field.inputValue(), 'Keep my draft');
  assert.equal(await form.getByRole('button', { name: 'Cancel reply' }).count(), 0);
  await openPicker(page, '5'.repeat(32));
  assert.equal(await picker(page).locator('a').count(), 0);
  await word(page, 'Read').tap();
  await word(page, 'first').tap();
  assert(await button(page, 'Quote').isDisabled(), 'never quote a shortened URL');
  await cancel();
  await openPicker(page, src);
  await word(page, 'relay').tap();
  assert.equal(await selected(page), 'relay');
  await word(page, 'ask').tap();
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
  await picker(page).getByText('relay', { exact: true }).last().tap();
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

module.exports = { openPicker, touchQuotes, word, button, hold };
