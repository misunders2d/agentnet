// GIFs and stickers in the composer and in messages (MEL-951), in each skin:
// a desktop with ordinary motion, and a phone with touch and reduced motion.
// argv: page address, skins. Synthetic chats only (composer_media_picker_rendered_test.go).
const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require(process.env.AGENTNET_PLAYWRIGHT);
const shots = process.env.AGENTNET_SCREENSHOTS;
const start = new URL(process.argv[2]), skins = process.argv[3].split(',');
const party = '🎉 [GIF · Party · an1/party]', rocket = '🚀 [Sticker · Rocket · an1/rocket]', wave = '👋 [GIF · Wave · an1/wave]';

async function check(browser, skin, phone) {
  const tag = skin + (phone ? '-phone' : '-desktop'), ms = {};
  const context = await browser.newContext({viewport: phone ? {width: 390, height: 844} : {width: 1440, height: 900},
    hasTouch: phone, isMobile: phone, deviceScaleFactor: phone ? 3 : 1, reducedMotion: phone ? 'reduce' : 'no-preference', colorScheme: phone ? 'dark' : 'light'});
  const page = await context.newPage(), errors = [], outside = [];
  page.setDefaultTimeout(6000);
  page.on('pageerror', error => errors.push(String(error)));
  page.on('console', message => { if (/Content Security Policy/.test(message.text())) errors.push(message.text()); });
  page.on('request', request => { if (!/^(blob|data):/.test(request.url()) && new URL(request.url()).origin !== start.origin) outside.push(request.url()); });
  const fixture = async name => { const r = await context.request.get(start.origin + '/fixture-media/' + name); return name === 'sent' ? (await r.json()) || [] : null; };
  const shot = name => page.screenshot({path: path.join(shots, 'media-picker-' + tag + '-' + name + '.png')});
  const timed = async (name, act, seen) => {
    await page.evaluate(() => { window.actAt = 0; const on = e => { window.actAt ||= e.timeStamp; }; for (const t of ['pointerdown', 'keydown']) window.addEventListener(t, on, {capture: true, once: true}); });
    await act(); await seen.waitFor();
    ms[name] = Math.round(await seen.evaluate(() => new Promise(done => requestAnimationFrame(() => done(performance.now() - window.actAt)))));
    assert(ms[name] < 1100, tag + ' ' + name + ' ' + ms[name] + ' ms');
  };
  try {
    await fixture('reset');
    await page.goto(start.href);
    if (skin !== 'comic') await page.goto(start.origin + '/?skin=' + skin);
    const open = async name => {
      const back = page.getByRole('button', {name: /^(Back|All chats|Back to chats)/}).first();
      if (phone && await back.isVisible()) await back.click();
      await page.getByRole('button', {name}).first().click();
    };
    await open(/^Bob/);
    const composer = page.locator('form[data-part="composer"]'), field = composer.locator('textarea'), send = composer.locator('[data-part="send"]');
    const button = composer.getByRole('button', {name: 'GIFs and stickers', exact: true}), picker = page.locator('[data-media-picker]');
    const chip = composer.locator('[data-composer-media] [data-media-item]');
    const bubble = id => page.locator('[data-mid="' + id + '"]');
    const tile = name => picker.locator('[data-media-tile]').and(page.getByRole('button', {name, exact: true}));
    const openPicker = () => button.click().then(() => picker.waitFor());
    await field.waitFor();

    // What arrived: exact whole lines are pictures, among their captions;
    // anything else is the readable text it is, and asks for nothing.
    const mixed = bubble('m-mixed');
    await mixed.waitFor(); await mixed.scrollIntoViewIfNeeded();
    await mixed.locator('[data-media-item="an1/grin"] [data-animated-state="' + (phone ? 'paused' : 'playing') + '"]').waitFor();
    const said = await mixed.innerText();
    assert(said.includes('Before the picture') && said.includes('After the picture') && !said.includes('an1/grin'), said);
    assert.equal(await bubble('m-sticker').locator('[data-media-item="an1/rocket"]').count(), 1);
    assert.equal(await bubble('m-list').locator('[data-media-item="an1/target"]').count(), 1);
    assert.equal(await bubble('m-list').locator('li [data-media-item]').count(), 0);
    const inert = bubble('m-inert');
    assert.equal(await inert.locator('[data-media-item]').count(), 0);
    assert((await inert.innerText()).includes('an9/unknown'));
    if (phone) {
      await mixed.getByRole('button', {name: 'Play Grin GIF', exact: true}).click();
      await mixed.locator('[data-animated-state="playing"]').waitFor();
    }
    await shot('received');
    if (!phone) { // words after a picture can still be quoted (MEL-905)
      const after = mixed.getByText('After the picture');
      const box = await after.evaluate(el => { const r = document.createRange(), t = el.firstChild; r.setStart(t, 0); r.setEnd(t, 5); const s = getSelection(); s.removeAllRanges(); s.addRange(r); const b = r.getBoundingClientRect(); return {x: b.x + 8, y: b.y + 8}; });
      await page.mouse.click(box.x, box.y, {button: 'right'});
      await page.getByRole('dialog').getByRole('button', {name: 'Quote', exact: true}).click();
      await composer.getByText('After', {exact: true}).waitFor();
      await composer.getByRole('button', {name: 'Cancel reply', exact: true}).click();
    }

    // The tools fit: nothing overlaps Send, and every tool is a full target.
    const fits = () => composer.locator('[data-part="composer-tools"]').evaluate(row => {
      const all = [...row.querySelectorAll('button')].map(b => b.getBoundingClientRect()).filter(b => b.width);
      return {side: document.documentElement.scrollWidth <= innerWidth, overflow: row.scrollWidth <= row.clientWidth + 1,
        clear: all.every((b, i) => !i || b.left >= all[i - 1].right - 1), least: Math.min(...all.map(b => Math.min(b.width, b.height)))};
    });
    const row = await fits();
    assert(row.side && row.overflow && row.clear && row.least >= (phone ? 44 : 40), tag + ' tools ' + JSON.stringify(row));

    // Open, search, favorite, choose. Choosing never sends.
    await field.fill('Release **done**');
    await timed('open', () => button.click(), picker);
    await picker.locator('canvas:not(.hidden)').first().waitFor();
    if (!phone) assert.equal(await page.evaluate(() => { let a = document.activeElement; while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement; return a?.getAttribute('aria-label'); }), 'Search GIFs');
    const size = await picker.boundingBox(), view = page.viewportSize();
    assert(size.x >= 0 && size.x + size.width <= view.width && size.y >= 0 && size.y + size.height <= view.height, tag + ' picker inside ' + JSON.stringify(size));
    // All twelve choices fit without scrolling on a tall desktop.
    if (!phone) assert.equal(await picker.getByRole('tabpanel').evaluate(panel => {
      const bounds = panel.getBoundingClientRect();
      return [...panel.querySelectorAll('[data-media-tile]')].filter(tile => {
        const r = tile.getBoundingClientRect();
        return r.top >= bounds.top && r.bottom <= bounds.bottom;
      }).length;
    }), 12, tag + ' show complete rows, including the third');
    await shot('picker');
    const search = picker.getByRole('searchbox');
    await timed('search', () => search.pressSequentially('hoo'), picker.getByRole('region', {name: 'Results'}));
    assert.equal(await picker.locator('[data-media-tile]').count(), 1);
    await timed('favorite', () => picker.getByRole('button', {name: 'Favorite Party', exact: true}).click(), picker.locator('[aria-pressed="true"]'));
    await search.fill('rocket');
    await picker.getByRole('button', {name: 'Show 1 in Stickers', exact: true}).click();
    await tile('Rocket sticker').waitFor();
    await picker.getByRole('tab', {name: 'GIFs'}).click();
    await search.fill('');
    const favorites = picker.getByRole('region', {name: 'Favorites', exact: true});
    await timed('choose', () => favorites.getByRole('button', {name: 'Party GIF', exact: true}).click(), chip);
    await picker.waitFor({state: 'detached'});
    assert.equal(await chip.getAttribute('data-media-item'), 'an1/party');
    assert.equal(await field.inputValue(), 'Release **done**', 'typed words stay, with no marker in the field');
    assert(!(await composer.innerText()).includes('an1/'), 'no technical text beside the draft');
    assert.deepEqual(await fixture('sent'), [], 'a choice never sends');
    await shot('draft');

    // Another choice takes its place; words go on around it; keyboard on a desktop.
    await openPicker();
    if (phone) { await picker.getByRole('tab', {name: 'Stickers'}).click(); await tile('Rocket sticker').click(); }
    else {
      await picker.getByRole('tab', {name: 'GIFs'}).focus(); await page.keyboard.press('ArrowRight');
      await page.keyboard.press('Tab'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowUp'); await page.keyboard.press('Home');
      await page.keyboard.press('Enter');
    }
    await picker.waitFor({state: 'detached'});
    assert.equal(await chip.count(), 1);
    assert.equal(await chip.getAttribute('data-media-item'), 'an1/rocket');
    if (!phone) await page.waitForFunction(() => { let a = document.activeElement; while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement; return a?.tagName === 'TEXTAREA'; });
    await field.press('End'); await field.pressSequentially(' now');
    assert.equal(await field.inputValue(), 'Release **done** now');

    // The draft survives a reload and a visit elsewhere, with its reply.
    await page.waitForTimeout(400);
    await page.reload();
    await field.or(page.getByRole('button', {name: /^Bob/})).first().waitFor();
    if (!await field.isVisible()) await open(/^Bob/);
    await chip.waitFor();
    assert.equal(await field.inputValue(), 'Release **done** now');
    if (phone) { await bubble('m-sticker').getByRole('button', {name: 'Message actions'}).focus(); await page.keyboard.press('Enter'); }
    else await bubble('m-sticker').locator('[data-message-bubble]').click({button: 'right', position: {x: 6, y: 6}});
    await page.getByRole('dialog').getByRole('button', {name: 'Reply', exact: true}).click();
    const reply = composer.getByText('Replying to', {exact: false});
    await reply.waitFor();
    assert((await composer.innerText()).includes('🚀 Rocket sticker'), 'a reply names the sticker in words');

    // Send with the answer held: the message and its picture show at once.
    await fixture('hold');
    const sending = page.locator('[data-from="me"] [data-media-item="an1/rocket"]');
    await timed('send', () => send.click(), sending);
    assert.equal(await chip.count(), 0); assert.equal(await field.inputValue(), '');
    assert.deepEqual(await fixture('sent'), []);
    await field.fill('typed meanwhile');
    await fixture('release');
    await page.waitForFunction(() => true); await page.waitForTimeout(300);
    let sent = await fixture('sent');
    assert.equal(sent.length, 1);
    assert.deepEqual([sent[0].body, sent[0].quote], ['Release **done** now\n\n' + rocket, 'm-sticker']);
    assert.equal(await field.inputValue(), 'typed meanwhile');
    await field.fill('');

    // A picture alone can be sent; a refusal gives the same draft back.
    await openPicker();
    await picker.getByRole('region', {name: 'Recent', exact: true}).getByRole('button', {name: /^Favorite /}).first().waitFor();
    await picker.getByRole('tab', {name: 'GIFs'}).click();
    await tile('Wave GIF').first().click();
    await fixture('refuse');
    await send.click();
    await composer.getByText('Synthetic refusal', {exact: false}).waitFor();
    await chip.waitFor();
    assert.equal(await chip.getAttribute('data-media-item'), 'an1/wave');
    assert.equal((await fixture('sent')).length, 1);
    await send.click();
    await page.locator('[data-from="me"] [data-media-item="an1/wave"]').waitFor();
    await page.waitForTimeout(300);
    sent = await fixture('sent');
    assert.equal(sent[1].body, wave);
    if (!phone) await page.getByRole('button', {name: /^Bob/}).first().filter({hasText: '👋 Wave GIF'}).waitFor();

    // Editing keeps the picture and offers only the words.
    const mine = page.locator('[data-from="me"]').filter({has: page.locator('[data-media-item="an1/rocket"]')});
    if (phone) { await mine.getByRole('button', {name: 'Message actions'}).focus(); await page.keyboard.press('Enter'); }
    else await mine.locator('[data-message-bubble]').click({button: 'right', position: {x: 6, y: 6}});
    await page.getByRole('dialog').getByRole('button', {name: 'Edit', exact: true}).click();
    const words = page.getByRole('textbox', {name: 'New text'});
    assert.equal(await words.inputValue(), 'Release **done** now');
    await words.fill('Release shipped');
    await page.getByRole('button', {name: 'Save', exact: true}).click();
    await mine.getByText('Release shipped').waitFor();
    assert.equal(await mine.locator('[data-media-item="an1/rocket"]').count(), 1);

    // Favorites are still here; one can be taken off again. Escape closes.
    await openPicker();
    await favorites.getByRole('button', {name: 'Favorite Party', exact: true}).click();
    await favorites.waitFor({state: 'detached'});
    await page.keyboard.press('Escape');
    await picker.waitFor({state: 'detached'});

    // Your own animated file goes the ordinary attachment way, with the choice.
    await openPicker();
    const chooser = page.waitForEvent('filechooser');
    await picker.getByRole('button', {name: 'Add your own', exact: true}).click();
    await (await chooser).setFiles({name: 'mine.gif', mimeType: 'image/gif', buffer: Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')});
    await composer.getByText('mine.gif').first().waitFor();
    await openPicker(); await tile('Party GIF').first().click();
    await composer.getByRole('button', {name: 'Remove Party', exact: true}).click();
    assert.equal(await chip.count(), 0);
    assert.equal(await composer.getByText('mine.gif').count() > 0, true, 'removing the picture leaves the file');
    await composer.getByRole('button', {name: /Remove.*mine\.gif/}).first().click();

    // A group, its agent: the same choice, sent where the message was addressed.
    await open(/^Media group/);
    await page.locator('form[data-conv="picture-chat"]').waitFor({state: 'detached'}); // the chat being left fades out first
    await field.waitFor();
    await field.focus(); await field.pressSequentially('@');
    await page.getByRole('option').filter({hasNotText: /everyone|agents|Bob/i}).first().click();
    await field.pressSequentially('look');
    await openPicker(); await tile('Party GIF').first().click();
    await chip.waitFor();
    assert.match(await field.inputValue(), /^@.+ look$/, 'the mention stays');
    await shot('agent');
    await send.click();
    await page.locator('[data-from="me"] [data-media-item="an1/party"]').waitFor();
    await page.waitForTimeout(300);
    sent = await fixture('sent');
    const ask = sent.at(-1);
    assert.deepEqual([ask.via, ask.pid], ['ask', '1'.repeat(32)]);
    assert.match(ask.body, /^@.+ look\n\n/); assert(ask.body.endsWith('\n\n' + party));

    // A topic: the same choice stays in that topic.
    await open(/^Bob/);
    await page.locator('form[data-conv="media-group"]').waitFor({state: 'detached'});
    await page.getByRole('button', {name: /^All topics/}).click();
    await page.getByRole('dialog', {name: 'All topics', exact: true}).getByRole('button', {name: /^Trip ideas/}).first().click();
    await page.getByRole('button', {name: /^Trip ideas, open topic/}).waitFor();
    await openPicker(); await tile('Party GIF').first().click();
    await chip.waitFor(); await shot('topic');
    await send.click();
    await page.locator('[data-from="me"] [data-media-item="an1/party"]').first().waitFor();
    await page.waitForTimeout(300);
    sent = await fixture('sent');
    assert.deepEqual([sent.at(-1).via, sent.at(-1).topic, sent.at(-1).body], ['dm', '2'.repeat(32), party]);

    if (phone) { // the narrowest phones: the tools never cover Send
      await page.setViewportSize({width: 320, height: 640});
      const narrow = await composer.locator('[data-part="composer-tools"]').evaluate(row => {
        const tools = row.querySelector('[aria-label="GIFs and stickers"]').parentElement.getBoundingClientRect();
        return {side: document.documentElement.scrollWidth <= innerWidth, clear: tools.right <= row.querySelector('[aria-label="Schedule…"]').getBoundingClientRect().left + 1};
      });
      assert(narrow.side && narrow.clear, tag + ' 320px tools ' + JSON.stringify(narrow));
      await openPicker();
      const box = await picker.boundingBox();
      assert(box.x >= 0 && box.x + box.width <= 320 && box.y >= 0 && box.y + box.height <= 640, tag + ' 320px picker ' + JSON.stringify(box));
      await shot('narrow');
    }
    assert.deepEqual(errors, []); assert.deepEqual(outside, [], 'nothing outside this page is asked');
    console.log(JSON.stringify({tag, ms}));
  } catch (error) { await shot('failed').catch(() => {}); error.message = tag + ': ' + error.message; throw error; }
  finally { await context.close(); }
}

(async () => {
  const browser = await chromium.launch({headless: true, executablePath: process.env.AGENTNET_CHROMIUM || '/usr/bin/chromium', args: ['--disable-dev-shm-usage']});
  try { for (const skin of skins) for (const phone of [false, true]) await check(browser, skin, phone); }
  finally { await browser.close(); }
  console.log('composer media picker rendered PASS');
})().catch(error => { console.error(error); process.exit(1); });
