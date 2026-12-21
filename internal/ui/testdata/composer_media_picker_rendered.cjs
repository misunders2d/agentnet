// GIFs and stickers in the composer and in messages (MEL-951), in each skin:
// a desktop with ordinary motion, and a phone with touch and reduced motion.
// argv: page address, skins. Synthetic chats only (composer_media_picker_rendered_test.go).
const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require(process.env.AGENTNET_PLAYWRIGHT);
const shots = process.env.AGENTNET_SCREENSHOTS;
const start = new URL(process.argv[2]), skins = process.argv[3].split(',');

// The items come from the pack itself: any catalog with two GIFs and two stickers will do.
async function check(browser, skin, phone, {mediaPack, mediaText}) {
  const gifs = mediaPack.filter(i => i.kind === 'gif'), stickers = mediaPack.filter(i => i.kind === 'sticker');
  assert(gifs.length > 1 && stickers.length > 1, 'the pack has GIFs and stickers');
  const words = i => (i.name + ' ' + i.keywords).toLowerCase().split(/\s+/), finds = (i, q) => q.toLowerCase().split(/\s+/).every(w => words(i).some(h => h.startsWith(w)));
  const [clip, seen] = gifs, listed = stickers[0];
  const still = stickers.findLast(i => i !== listed && !gifs.some(g => finds(g, i.name))); // found by its name among stickers only
  const label = i => i.name + (i.kind === 'gif' ? ' GIF' : ' sticker'), exact = i => ({name: label(i), exact: true});
  const tag = skin + (phone ? '-phone' : '-desktop'), ms = {};
  const context = await browser.newContext({viewport: phone ? {width: 390, height: 844} : {width: 1440, height: 900},
    hasTouch: phone, isMobile: phone, deviceScaleFactor: phone ? 3 : 1, reducedMotion: phone ? 'reduce' : 'no-preference', colorScheme: phone ? 'dark' : 'light'});
  const page = await context.newPage(), errors = [], outside = [];
  page.setDefaultTimeout(6000);
  page.on('pageerror', error => errors.push(String(error)));
  page.on('console', message => { if (/Content Security Policy/.test(message.text())) errors.push(message.text()); });
  page.on('request', request => { if (!/^(blob|data):/.test(request.url()) && new URL(request.url()).origin !== start.origin) outside.push(request.url()); });
  const fixture = async (name, params) => { const r = await context.request.get(start.origin + '/fixture-media/' + name, {params}); return name === 'sent' ? (await r.json()) || [] : null; };
  const shot = name => page.screenshot({path: path.join(shots, 'media-picker-' + tag + '-' + name + '.png')});
  const timed = async (name, act, seen) => {
    await page.evaluate(() => { window.actAt = 0; const on = e => { window.actAt ||= e.timeStamp; }; for (const t of ['pointerdown', 'keydown']) window.addEventListener(t, on, {capture: true, once: true}); });
    await act(); await seen.waitFor();
    ms[name] = Math.round(await seen.evaluate(() => new Promise(done => requestAnimationFrame(() => done(performance.now() - window.actAt)))));
    assert(ms[name] < 1100, tag + ' ' + name + ' ' + ms[name] + ' ms');
  };
  try {
    await fixture('reset', {gif: mediaText(seen), sticker: mediaText(still), listed: mediaText(listed)});
    await page.goto(start.href);
    if (skin !== 'comic') await page.goto(start.origin + '/?skin=' + skin);
    const open = async name => {
      const back = page.getByRole('button', {name: /^(Back|All chats|Back to chats)/}).first();
      if (phone && await back.isVisible()) await back.click();
      await page.getByRole('button', {name}).first().click();
    };
    await open(/^Bob/);
    const composer = page.locator('form[data-part="composer"]'), field = composer.locator('textarea'), send = composer.locator('[data-part="send"]');
    const button = composer.getByRole('button', {name: 'GIFs and stickers', exact: true}), panel = page.locator('[data-composer-picker]'), picker = panel.locator('[data-picker-pane]:not(.invisible)');
    const emoji = composer.getByRole('button', {name: 'Emoji', exact: true}), tab = name => panel.getByRole('tab', {name, exact: true});
    const focused = () => page.evaluate(() => { let a = document.activeElement; while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement; return a?.getAttribute('aria-label') || a?.tagName; });
    const chip = composer.locator('[data-composer-media] [data-media-item]');
    const bubble = id => page.locator('[data-mid="' + id + '"]');
    const tile = item => picker.locator('[data-media-tile]').and(page.getByRole('button', exact(item)));
    const openPicker = async kind => { await button.click(); await panel.waitFor(); if (kind) await tab(kind).click(); };
    await field.waitFor();

    // What arrived: exact whole lines are pictures, among their captions;
    // anything else is the readable text it is, and asks for nothing.
    const mixed = bubble('m-mixed');
    await mixed.waitFor(); await mixed.scrollIntoViewIfNeeded();
    await mixed.locator('[data-media-item="' + seen.id + '"] [data-animated-state="' + (phone ? 'paused' : 'playing') + '"]').waitFor();
    const said = await mixed.innerText();
    assert(said.includes('Before the picture') && said.includes('After the picture') && !said.includes(seen.id), said);
    assert.equal(await bubble('m-sticker').locator('[data-media-item="' + still.id + '"]').count(), 1);
    assert.equal(await bubble('m-list').locator('[data-media-item="' + listed.id + '"]').count(), 1);
    assert.equal(await bubble('m-list').locator('li [data-media-item]').count(), 0);
    const inert = bubble('m-inert');
    assert.equal(await inert.locator('[data-media-item]').count(), 0);
    assert((await inert.innerText()).includes('an9/unknown'));
    if (phone) {
      await mixed.getByRole('button', {name: 'Play ' + label(seen), exact: true}).click();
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

    // One panel, three tabs; the two buttons are shortcuts into it.
    await field.fill('Release **done**');
    await timed('open', () => emoji.click(), panel);
    assert.deepEqual(await panel.getByRole('tablist').first().getByRole('tab').allTextContents(), ['Emoji', 'Stickers', 'GIFs']);
    await picker.locator('[role="row"] [frimousse-emoji]').first().waitFor();
    if (!phone) assert.equal(await focused(), 'Search emoji');
    const size = await panel.boundingBox(), view = page.viewportSize();
    assert(size.x >= 0 && size.x + size.width <= view.width && size.y >= 0 && size.y + size.height <= view.height, tag + ' picker inside ' + JSON.stringify(size));
    assert(size.height >= Math.min(view.height * .66, 700), tag + ' uses the height ' + JSON.stringify(size));
    await shot('emoji');
    await timed('switch', () => tab('GIFs').click(), picker.getByRole('region', {name: 'All GIFs'}));
    if (!phone) assert.equal(await focused(), 'Search GIFs');
    assert.equal(await panel.count(), 1); assert.deepEqual(await panel.boundingBox(), size, 'the panel never resizes between tabs');
    await emoji.click({force: true}); // its own button closes it, the other one changes the tab
    if (await panel.count()) await panel.waitFor({state: 'detached'});
    await emoji.click(); await picker.locator('[frimousse-root]').waitFor();
    await button.click({force: true}); await picker.getByRole('region', {name: 'All GIFs'}).waitFor();
    assert.equal(await panel.count(), 1);

    // GIFs: rows that fill the width, each clip near its own shape, playing in view.
    const state = phone ? 'still' : 'moving';
    await picker.locator('[data-media-state="' + state + '"]').first().waitFor();
    const mosaic = await picker.getByRole('region', {name: 'All GIFs'}).evaluate(region => {
      const rows = new Map(), whole = region.getBoundingClientRect();
      for (const el of region.querySelectorAll('[data-media-tile]')) { const r = el.getBoundingClientRect(), y = Math.round(r.top); rows.set(y, [...rows.get(y) || [], [Math.round(r.left - whole.left), Math.round(r.right - whole.left), Math.round(r.height)]]); }
      return {width: Math.round(whole.width), rows: [...rows.values()]};
    });
    assert.equal(mosaic.rows.flat().length, gifs.length);
    for (const row of mosaic.rows.slice(0, -1)) assert(row[0][0] === 0 && Math.abs(row.at(-1)[1] - mosaic.width) <= 1 && row.every(([l], i) => !i || l - row[i - 1][1] <= 4), tag + ' full rows ' + JSON.stringify(mosaic));
    if (new Set(gifs.map(i => i.width / i.height)).size > 1) assert(new Set(mosaic.rows.flat().map(([l, r]) => r - l)).size > 1, 'widths follow the clips');
    assert.equal(await picker.locator('[data-media-state="moving"]').count() > 0, !phone, 'reduced motion shows stills');
    const star = item => picker.getByRole('button', {name: 'Favorite ' + item.name, exact: true, includeHidden: true});
    if (!phone) { await panel.getByRole('tab', {name: 'GIFs'}).hover(); assert.equal(await star(clip).first().isVisible(), false, 'no star over a clip at rest'); }
    await shot('gifs');

    // Stickers: packs under their names, five across, and a strip that reaches each pack.
    await tab('Stickers').click();
    const packs = [...new Set(stickers.map(i => i.pack || 'Stickers'))];
    assert.deepEqual(await picker.getByRole('region').evaluateAll(all => all.map(r => r.getAttribute('aria-label'))), packs);
    const across = await picker.getByRole('region').first().evaluate(r => { const tops = [...r.querySelectorAll('[data-media-tile]')].map(t => Math.round(t.getBoundingClientRect().top)); return tops.filter(t => t === tops[0]).length; });
    assert.equal(across, Math.min(5, stickers.filter(i => (i.pack || 'Stickers') === packs[0]).length));
    await picker.locator('[data-media-state="still"]').first().waitFor();
    await shot('stickers');
    if (packs.length > 1) {
      const strip = picker.getByRole('navigation', {name: 'Sticker packs'}).getByRole('button', {name: packs.at(-1), exact: true});
      await strip.click();
      assert.equal(await strip.getAttribute('aria-current'), 'true');
      await picker.getByRole('region', {name: packs.at(-1), exact: true}).locator('[data-media-tile]').first().waitFor();
    }

    // Search, favorite, choose. Choosing never sends.
    await tab('GIFs').click();
    const search = picker.getByRole('searchbox'), results = picker.getByRole('region', {name: 'Results'});
    await timed('search', () => search.pressSequentially(clip.name), results);
    assert.equal(await picker.locator('[data-media-tile]').count(), gifs.filter(i => finds(i, clip.name)).length);
    const favorites = picker.getByRole('region', {name: 'Favorites', exact: true});
    if (!phone) {
      await tile(clip).hover();
      await timed('favorite', () => star(clip).click(), picker.locator('[aria-pressed="true"]'));
    }
    await search.fill(still.name);
    await picker.getByRole('button', {name: /^Show \d+ in Stickers$/}).click();
    await tile(still).waitFor();
    await tab('GIFs').click();
    await picker.getByRole('button', {name: 'Clear search', exact: true}).click();
    if (await picker.getByRole('group', {name: 'Search shortcuts'}).count()) {
      await picker.getByRole('group', {name: 'Search shortcuts'}).getByRole('button').first().click();
      await results.locator('[data-media-tile]').first().waitFor();
      await picker.getByRole('button', {name: 'Clear search', exact: true}).click();
    }
    await timed('choose', () => (phone ? tile(clip).first() : favorites.getByRole('button', exact(clip))).click(), chip);
    if (phone) { // a touch screen keeps the star on the choice itself
      await composer.getByRole('button', {name: 'Favorite ' + clip.name, exact: true}).click();
      await composer.locator('[aria-pressed="true"]').waitFor();
    }
    await panel.waitFor({state: 'detached'});
    assert.equal(await chip.getAttribute('data-media-item'), clip.id);
    assert.equal(await field.inputValue(), 'Release **done**', 'typed words stay, with no marker in the field');
    assert(!(await composer.innerText()).includes(clip.id), 'no technical text beside the draft');
    assert.deepEqual(await fixture('sent'), [], 'a choice never sends');
    await shot('draft');

    // Another choice takes its place; words go on around it; keyboard on a desktop.
    await openPicker();
    if (phone) { await tab('Stickers').click(); await tile(still).click(); }
    else {
      await tab('GIFs').focus(); await page.keyboard.press('ArrowLeft');
      assert.equal(await tab('Stickers').getAttribute('aria-selected'), 'true');
      await picker.getByRole('searchbox').fill(still.name);
      await picker.locator('[data-media-tile]').first().focus();
      await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowUp'); await page.keyboard.press('Home');
      for (const t = await tile(still).getAttribute('data-media-tile'); await picker.locator('[data-media-tile]:focus').getAttribute('data-media-tile') !== t;) await page.keyboard.press('ArrowRight');
      await page.keyboard.press('Enter');
    }
    await panel.waitFor({state: 'detached'});
    assert.equal(await chip.count(), 1);
    assert.equal(await chip.getAttribute('data-media-item'), still.id);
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
    assert((await composer.innerText()).includes(still.emoji + ' ' + label(still)), 'a reply names the sticker in words');

    // Send with the answer held: the message and its picture show at once.
    await fixture('hold');
    const sending = page.locator('[data-from="me"] [data-media-item="' + still.id + '"]');
    await timed('send', () => send.click(), sending);
    assert.equal(await chip.count(), 0); assert.equal(await field.inputValue(), '');
    assert.deepEqual(await fixture('sent'), []);
    await field.fill('typed meanwhile');
    await fixture('release');
    await page.waitForFunction(() => true); await page.waitForTimeout(300);
    let sent = await fixture('sent');
    assert.equal(sent.length, 1);
    assert.deepEqual([sent[0].body, sent[0].quote], ['Release **done** now\n\n' + mediaText(still), 'm-sticker']);
    assert.equal(await field.inputValue(), 'typed meanwhile');
    await field.fill('');

    // A picture alone can be sent; a refusal gives the same draft back.
    await openPicker('Stickers');
    await picker.getByRole('region', {name: 'Recent', exact: true}).getByRole('button', exact(still)).waitFor();
    await tab('GIFs').click();
    await tile(seen).first().click();
    await fixture('refuse');
    await send.click();
    await composer.getByText('Synthetic refusal', {exact: false}).waitFor();
    await chip.waitFor();
    assert.equal(await chip.getAttribute('data-media-item'), seen.id);
    assert.equal((await fixture('sent')).length, 1);
    await send.click();
    await page.locator('[data-from="me"] [data-media-item="' + seen.id + '"]').waitFor();
    await page.waitForTimeout(300);
    sent = await fixture('sent');
    assert.equal(sent[1].body, mediaText(seen));
    if (!phone) await page.getByRole('button', {name: /^Bob/}).first().filter({hasText: seen.emoji + ' ' + label(seen)}).waitFor();

    // Editing keeps the picture and offers only the words.
    const mine = page.locator('[data-from="me"]').filter({has: page.locator('[data-media-item="' + still.id + '"]')});
    if (phone) { await mine.getByRole('button', {name: 'Message actions'}).focus(); await page.keyboard.press('Enter'); }
    else await mine.locator('[data-message-bubble]').click({button: 'right', position: {x: 6, y: 6}});
    await page.getByRole('dialog').getByRole('button', {name: 'Edit', exact: true}).click();
    const words = page.getByRole('textbox', {name: 'New text'});
    assert.equal(await words.inputValue(), 'Release **done** now');
    await words.fill('Release shipped');
    await page.getByRole('button', {name: 'Save', exact: true}).click();
    await mine.getByText('Release shipped').waitFor();
    assert.equal(await mine.locator('[data-media-item="' + still.id + '"]').count(), 1);

    // Favorites are still here; one can be taken off again. Escape closes.
    await openPicker();
    await favorites.getByRole('button', exact(clip)).waitFor();
    if (phone) {
      await favorites.getByRole('button', exact(clip)).click();
      await composer.getByRole('button', {name: 'Favorite ' + clip.name, exact: true}).click();
      await composer.getByRole('button', {name: 'Remove ' + clip.name, exact: true}).click();
      await openPicker();
    } else { await favorites.getByRole('button', exact(clip)).hover(); await favorites.getByRole('button', {name: 'Favorite ' + clip.name, exact: true}).click(); }
    await favorites.waitFor({state: 'detached'});
    await page.keyboard.press('Escape');
    await panel.waitFor({state: 'detached'});

    // Your own animated file goes the ordinary attachment way, with the choice.
    await openPicker();
    const chooser = page.waitForEvent('filechooser');
    await picker.getByRole('button', {name: 'Add your own', exact: true}).click();
    await (await chooser).setFiles({name: 'mine.gif', mimeType: 'image/gif', buffer: Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')});
    await composer.getByText('mine.gif').first().waitFor();
    await openPicker(); await tile(clip).first().click();
    await composer.getByRole('button', {name: 'Remove ' + clip.name, exact: true}).click();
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
    await openPicker(); await tile(clip).first().click();
    await chip.waitFor();
    assert.match(await field.inputValue(), /^@.+ look$/, 'the mention stays');
    await shot('agent');
    await send.click();
    await page.locator('[data-from="me"] [data-media-item="' + clip.id + '"]').waitFor();
    await page.waitForTimeout(300);
    sent = await fixture('sent');
    const ask = sent.at(-1);
    assert.deepEqual([ask.via, ask.pid], ['ask', '1'.repeat(32)]);
    assert.match(ask.body, /^@.+ look\n\n/); assert(ask.body.endsWith('\n\n' + mediaText(clip)));

    // A topic: the same choice stays in that topic.
    await open(/^Bob/);
    await page.locator('form[data-conv="media-group"]').waitFor({state: 'detached'});
    await page.getByRole('button', {name: /^All topics/}).click();
    await page.getByRole('dialog', {name: 'All topics', exact: true}).getByRole('button', {name: /^Trip ideas/}).first().click();
    await page.getByRole('button', {name: /^Trip ideas, open topic/}).waitFor();
    await openPicker(); await tile(clip).first().click();
    await chip.waitFor(); await shot('topic');
    await send.click();
    await page.locator('[data-from="me"] [data-media-item="' + clip.id + '"]').first().waitFor();
    await page.waitForTimeout(300);
    sent = await fixture('sent');
    assert.deepEqual([sent.at(-1).via, sent.at(-1).topic, sent.at(-1).body], ['dm', '2'.repeat(32), mediaText(clip)]);

    if (phone) { // the narrowest phones: the tools never cover Send
      await page.setViewportSize({width: 320, height: 640});
      const narrow = await composer.locator('[data-part="composer-tools"]').evaluate(row => {
        const tools = row.querySelector('[aria-label="GIFs and stickers"]').parentElement.getBoundingClientRect();
        return {side: document.documentElement.scrollWidth <= innerWidth, clear: tools.right <= row.querySelector('[aria-label="Schedule…"]').getBoundingClientRect().left + 1};
      });
      assert(narrow.side && narrow.clear, tag + ' 320px tools ' + JSON.stringify(narrow));
      await openPicker();
      const box = await panel.boundingBox();
      assert(box.x >= 0 && box.x + box.width <= 320 && box.y >= 0 && box.y + box.height <= 640, tag + ' 320px picker ' + JSON.stringify(box));
      await shot('narrow');
    }
    assert.deepEqual(errors, []); assert.deepEqual(outside, [], 'nothing outside this page is asked');
    console.log(JSON.stringify({tag, ms}));
  } catch (error) { await shot('failed').catch(() => {}); error.message = tag + ': ' + error.message; throw error; }
  finally { await context.close(); }
}

(async () => {
  const pack = await import('../web/src/features/media-pack.mjs');
  const browser = await chromium.launch({headless: true, executablePath: process.env.AGENTNET_CHROMIUM || '/usr/bin/chromium', args: ['--disable-dev-shm-usage']});
  try { for (const skin of skins) for (const phone of [false, true]) await check(browser, skin, phone, pack); }
  finally { await browser.close(); }
  console.log('composer media picker rendered PASS');
})().catch(error => { console.error(error); process.exit(1); });
