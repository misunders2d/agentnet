// GIFs and stickers in the composer and in messages (MEL-951), in each skin:
// a desktop with ordinary motion, and a phone with touch and reduced motion.
// argv: page address, skins. Synthetic chats only (composer_media_picker_rendered_test.go).
const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium, webkit} = require(process.env.AGENTNET_PLAYWRIGHT);
const shots = process.env.AGENTNET_SCREENSHOTS;
const mediaButton = /^(GIFs and stickers|Stickers)$/; // GIFs only where the relay has a key
const start = new URL(process.argv[2]), skins = process.argv[3].split(',');
const scenario = process.argv[4] || 'all';

// Establish the fixture cookie before loading the chosen skin. Navigating
// away from a half-loaded Comic aborts its module imports in WebKit.
async function openSkin(page, skin) {
  assert((await page.request.get(start.href)).ok());
  await page.goto(start.origin + '/?skin=' + skin);
}

// The items come from the pack itself: any catalog with two
// animated stickers and two others will do. This page has no KLIPY key, so there is no GIF tab.
async function check(browser, skin, phone, {mediaPack, mediaText}) {
  const stickers = mediaPack.filter(i => i.kind === 'sticker'), moving = stickers.filter(i => i.animated), quiet = stickers.filter(i => !i.animated);
  assert(moving.length > 1 && quiet.length > 1 && stickers.length === mediaPack.length, 'the pack has animated and other stickers, and no GIFs');
  const words = i => (i.name + ' ' + i.keywords).toLowerCase().split(/\s+/), finds = (i, q) => q.toLowerCase().split(/\s+/).every(w => words(i).some(h => h.startsWith(w)));
  const [clip, seen] = moving, listed = quiet[0], still = quiet.at(-1);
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
    await openSkin(page, skin);
    const open = async name => {
      const back = page.getByRole('button', {name: /^(Back|All chats|Back to chats)/}).first();
      if (phone && await back.isVisible()) await back.click();
      await page.getByRole('button', {name}).first().click();
    };
    await page.getByRole('button', {name: /^Media group/}).first().filter({hasText: still.emoji + ' ' + label(still)}).waitFor(); // in words, in the list
    await open(/^Bob/);
    const composer = page.locator('form[data-part="composer"]'), field = composer.locator('textarea'), send = composer.locator('[data-part="send"]');
    const button = composer.getByRole('button', {name: mediaButton}), panel = page.locator('[data-composer-picker]'), picker = panel.locator('[data-picker-pane]:not(.invisible)');
    const emoji = composer.getByRole('button', {name: 'Emoji', exact: true}), tab = name => panel.getByRole('tab', {name, exact: true});
    const focused = () => page.evaluate(() => { let a = document.activeElement; while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement; return a?.getAttribute('aria-label') || a?.tagName; });
    const chip = composer.locator('[data-composer-media] [data-media-item]');
    const bubble = id => page.locator('[data-mid="' + id + '"]');
    const tile = item => picker.locator('[data-media-tile]').and(page.getByRole('button', exact(item)));
    const openPicker = async kind => { await button.click(); await panel.waitFor(); if (kind) await tab(kind).click(); };
    await field.waitFor();
    const star = item => picker.getByRole('button', {name: 'Favorite ' + item.name, exact: true, includeHidden: true});
    const search = picker.getByRole('searchbox'), results = picker.getByRole('region', {name: 'Results'});
    const keyFavorite = async () => {
      // WebKit drops focus if the star disappears between blur and focus.
      await tab('Stickers').hover(); await tile(clip).focus(); await page.keyboard.press('Tab');
      assert.equal(await focused(), 'Favorite ' + clip.name);
      await timed('favorite-key', () => page.keyboard.press('Space'), star(clip).and(picker.locator('[aria-pressed="true"]')));
      await page.keyboard.press('Enter'); await star(clip).and(picker.locator('[aria-pressed="false"]')).waitFor();
      await search.focus(); assert.equal(await star(clip).isVisible(), false);
    };
    if (scenario === 'webkit-favorite') {
      await openPicker('Stickers'); await search.fill(clip.name); await results.waitFor();
      await keyFavorite();
      assert.deepEqual(errors, []); assert.deepEqual(outside, []);
      console.log(JSON.stringify({tag, ms}));
      return;
    }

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
      await page.getByRole('menuitem', {name: 'Quote and Reply', exact: true}).click();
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
    assert.deepEqual(await panel.getByRole('tablist').first().getByRole('tab').allTextContents(), ['Emoji', 'Stickers']);
    await picker.locator('[role="row"] [frimousse-emoji]').first().waitFor();
    if (!phone) assert.equal(await focused(), 'Search emoji');
    const size = await panel.boundingBox(), view = page.viewportSize();
    assert(size.x >= 0 && size.x + size.width <= view.width && size.y >= 0 && size.y + size.height <= view.height, tag + ' picker inside ' + JSON.stringify(size));
    assert(size.height >= Math.min(view.height * .66, 700), tag + ' uses the height ' + JSON.stringify(size));
    await shot('emoji');
    const packs = [...new Set(stickers.map(i => i.pack || 'Stickers'))], first = picker.getByRole('region', {name: packs[0], exact: true});
    await timed('switch', () => tab('Stickers').click(), first);
    if (!phone) assert.equal(await focused(), 'Search Stickers');
    assert.equal(await panel.count(), 1); assert.deepEqual(await panel.boundingBox(), size, 'the panel never resizes between tabs');
    await emoji.click({force: true}); // its own button closes it, the other one changes the tab
    if (await panel.count()) await panel.waitFor({state: 'detached'});
    await emoji.click(); await picker.locator('[frimousse-root]').waitFor();
    await button.click({force: true}); await first.waitFor();
    assert.equal(await panel.count(), 1);
    assert.equal(await picker.getByText('Search online').count(), 0, 'without a key nothing online is offered');

    // Stickers: packs under their names, five across, still until pointed at, and a strip that reaches each pack.
    assert.deepEqual(await picker.getByRole('region').evaluateAll(all => all.map(r => r.getAttribute('aria-label'))), packs);
    const across = await first.evaluate(r => { const tops = [...r.querySelectorAll('[data-media-tile]')].map(t => Math.round(t.getBoundingClientRect().top)); return tops.filter(t => t === tops[0]).length; });
    assert.equal(across, Math.min(5, stickers.filter(i => (i.pack || 'Stickers') === packs[0]).length));
    await tile(clip).and(picker.locator('[data-media-state="still"]')).waitFor();
    if (!phone) {
      await tab('Stickers').hover(); assert.equal(await star(clip).first().isVisible(), false, 'no star over a sticker at rest');
      await tile(clip).hover(); await tile(clip).and(picker.locator('[data-media-state="moving"]')).waitFor(); await tab('Stickers').hover();
    }
    await shot('stickers');
    if (packs.length > 1) {
      const strip = picker.getByRole('navigation', {name: 'Sticker packs'}).getByRole('button', {name: packs.at(-1), exact: true});
      await strip.click();
      assert.equal(await strip.getAttribute('aria-current'), 'true');
      await picker.getByRole('region', {name: packs.at(-1), exact: true}).locator('[data-media-tile]').first().waitFor();
    }

    // Search, favorite, choose. Choosing never sends.
    await timed('search', () => search.pressSequentially(clip.name), results);
    assert.equal(await picker.locator('[data-media-tile]').count(), stickers.filter(i => finds(i, clip.name)).length);
    const favorites = picker.getByRole('region', {name: 'Favorites', exact: true});
    if (!phone) {
      await keyFavorite();
      await tile(clip).hover();
      await timed('favorite', () => star(clip).click(), picker.locator('[aria-pressed="true"]'));
    }
    await search.fill('zzz'); await picker.getByText('No sticker for “zzz”.').waitFor();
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
    assert.deepEqual(await fixture('sent'), [], 'a choice with a typed caption waits for Send');
    await shot('draft');

    // Another choice takes its place; words go on around it; keyboard on a desktop.
    await openPicker();
    if (phone) {
      await tile(still).scrollIntoViewIfNeeded();
      await tile(still).locator('img').waitFor();
      await tile(still).tap();
    }
    else {
      await tab('Stickers').focus(); await page.keyboard.press('ArrowLeft');
      assert.equal(await tab('Emoji').getAttribute('aria-selected'), 'true');
      await page.keyboard.press('ArrowRight');
      assert.equal(await tab('Stickers').getAttribute('aria-selected'), 'true');
      // Keyboard focus can beat the next IntersectionObserver delivery.
      // A newly filtered local sticker must be ready even in that gap.
      await page.evaluate(() => {
        const Original = window.IntersectionObserver;
        window.restoreObserver = () => { window.IntersectionObserver = Original; delete window.restoreObserver; };
        window.IntersectionObserver = class extends Original {
          constructor(callback, options) {
            super(options?.root?.hasAttribute('data-media-list') ? () => {} : callback, options);
          }
        };
      });
      await picker.getByRole('searchbox').fill(still.name);
      await picker.locator('[data-media-tile]').first().focus();
      await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowUp'); await page.keyboard.press('Home');
      for (const t = await tile(still).getAttribute('data-media-tile'); await picker.locator('[data-media-tile]:focus').getAttribute('data-media-tile') !== t;) await page.keyboard.press('ArrowRight');
      await tile(still).locator('img').waitFor({timeout:1100});
      assert.equal(await tile(still).getAttribute('aria-disabled'), 'false');
      await page.evaluate(() => window.restoreObserver());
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
    await (phone ? page.getByRole('dialog').getByRole('button', {name: 'Reply', exact: true}) : page.getByRole('menuitem', {name: 'Reply', exact: true})).click();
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
    await field.fill('Look');

    // Beside typed words it waits for Send; a refusal gives the same draft back.
    await openPicker('Stickers');
    await picker.getByRole('region', {name: 'Recent', exact: true}).getByRole('button', exact(still)).waitFor();
    await tile(seen).first().scrollIntoViewIfNeeded();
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
    assert.equal(sent[1].body, 'Look\n\n' + mediaText(seen));

    // Editing keeps the picture and offers only the words.
    const mine = page.locator('[data-from="me"]').filter({has: page.locator('[data-media-item="' + still.id + '"]')});
    if (phone) { await mine.getByRole('button', {name: 'Message actions'}).focus(); await page.keyboard.press('Enter'); }
    else await mine.locator('[data-message-bubble]').click({button: 'right', position: {x: 6, y: 6}});
    await (phone ? page.getByRole('dialog').getByRole('button', {name: 'Edit', exact: true}) : page.getByRole('menuitem', {name: 'Edit', exact: true})).click();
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
      await page.keyboard.press('Escape'); await field.fill('Words'); await openPicker();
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
    await field.fill('For the trip'); await openPicker(); await tile(clip).first().click();
    await chip.waitFor(); await shot('topic');
    await send.click();
    await page.locator('[data-from="me"] [data-media-item="' + clip.id + '"]').first().waitFor();
    await page.waitForTimeout(300);
    sent = await fixture('sent');
    assert.deepEqual([sent.at(-1).via, sent.at(-1).topic, sent.at(-1).body], ['dm', '2'.repeat(32), 'For the trip\n\n' + mediaText(clip)]);

    if (phone) { // the narrowest phones: the tools never cover Send
      await page.setViewportSize({width: 320, height: 640});
      const narrow = await composer.locator('[data-part="composer-tools"]').evaluate(row => {
        const tools = row.querySelector('[aria-label="GIFs and stickers"], [aria-label="Stickers"]').parentElement.getBoundingClientRect();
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
  } catch (error) { await shot('failed').catch(() => {}); error.message = tag + ': ' + error.message + ' ' + errors.join('; '); throw error; }
  finally { await context.close(); }
}

// KLIPY, with the real client and a made-up key: each request is answered here,
// none leaves this computer. A GIF in a chat shows without a click (owner,
// 2026-12-23). Nothing is asked for a hidden tab, or once the person turns it off.
async function online(browser, skin, phone, picture, pack) {
  const tag = skin + (phone ? '-phone' : '-desktop') + '-online';
  const context = await browser.newContext({viewport: phone ? {width: 390, height: 844} : {width: 1440, height: 900}, hasTouch: phone, isMobile: phone,
    reducedMotion: phone ? 'reduce' : 'no-preference', colorScheme: phone ? 'dark' : 'light'});
  const page = await context.newPage(), asked = [], errors = [], held = [];
  let mode = 'fail';
  page.setDefaultTimeout(6000);
  page.on('pageerror', error => errors.push(String(error)));
  page.on('console', message => { if (/Content Security Policy/.test(message.text())) errors.push(message.text()); });
  const cors = {'access-control-allow-origin': '*'};
  let keyed = true; // the relay's key comes with the ordinary overview
  await context.route('**/api/overview*', async route => {
    const answer = await route.fetch();
    await route.fulfill({response: answer, json: {...await answer.json(), ...(keyed ? {klipy_client_key: 'klipy_rendered_0000'} : {})}});
  });
  await context.route(/^https:\/\/static\d?\.klipy\.com\//, route => { asked.push('media'); return route.fulfill({contentType: 'image/webp', headers: cors, body: picture}); });
  await context.route('https://api.klipy.com/**', async route => {
    const url = new URL(route.request().url()), [, , , , kind, what] = url.pathname.split('/'), q = url.searchParams.get('q') || '', n = +url.searchParams.get('page');
    const saved = url.searchParams.get('slugs')?.split(',');
    asked.push(saved ? 'saved' : [kind, what, q, n].join(' ').replace('  ', ' '));
    if (mode === 'hold') await new Promise(done => held.push(done));
    if (mode === 'fail') return route.fulfill({status: 503, headers: cors, body: '{}'}).catch(() => {});
    const data = q === 'nothing' ? [] : ((saved && [...new Set(saved.map(s => s.replace(/-B{9}2$/, '')))]) || Array(24).fill()).map((slug, i) => { // the last of a page comes again on the next
      const at = saved ? +slug.split('-')[1] : (n - 1) * 23 + i, file = {url: 'https://static.klipy.com/' + at + '.webp', width: [320, 200, 480][at % 3], height: 240};
      return {creator: at === 8 ? 'Test studio' : undefined, slug: slug || (q || what) + '-' + at, title: saved ? slug.replace('-', ' ') : (q || 'Trend') + ' ' + at, type: kind.slice(0, -1), file: {sm: {webp: file}}};
    });
    return route.fulfill({contentType: 'application/json', headers: cors, body: JSON.stringify({result: true, data: {data, has_next: !!data.length && n < 3}})}).catch(() => {});
  });
  const shot = name => page.screenshot({path: path.join(shots, 'media-picker-' + tag + '-' + name + '.png')});
  const searches = () => asked.filter(a => a !== 'media' && a !== 'saved');
  try {
    await context.request.get(start.origin + '/fixture-media/reset', {params: {gif: '🎞️ [GIF · KLIPY · bird-8]', sticker: '🎞️ [GIF · KLIPY · bird-8-BBBBBBBBB2]'}});
    await openSkin(page, skin);
    await page.getByRole('button', {name: /^Bob/}).first().click();
    const composer = page.locator('form[data-part="composer"]'), panel = page.locator('[data-composer-picker]'), picker = panel.locator('[data-picker-pane]:not(.invisible)');
    const tab = name => panel.getByRole('tab', {name, exact: true}), named = name => picker.getByRole('button', {name, exact: true}), box = picker.getByRole('searchbox');
    const section = name => picker.getByRole('region', {name, exact: true}), tiles = name => section(name).locator('[data-media-tile]');
    const openPicker = async () => { await composer.getByRole('button', {name: mediaButton}).click(); await panel.waitFor(); };
    const ids = name => tiles(name).evaluateAll(all => all.map(t => t.dataset.mediaTile.split('/').at(-1)));
    await composer.locator('textarea').fill('A typed caption');

    // A received GIF is asked for as it comes into view, with no click. A
    // failure can be tried again, or goes away when the device is back online.
    const received = page.locator('[data-mid="m-mixed"] [data-media-item="klipy/gif/bird-8"]');
    await received.scrollIntoViewIfNeeded();
    await received.getByText('Show again').waitFor();
    mode = 'hold';
    const retryRequest = page.waitForRequest(r => new URL(r.url()).searchParams.get('slugs') === 'bird-8');
    await received.getByText('Show again').click();
    await retryRequest;
    await received.getByText('Loading…').waitFor();
    assert.equal(await received.getByText('Show again').count(), 0, 'retry cannot issue a duplicate while loading');
    mode = 'fail'; held.splice(0).forEach(done => done());
    await received.getByText('Show again').waitFor();
    mode = 'ok'; await page.evaluate(() => dispatchEvent(new Event('online')));
    await received.locator('img,canvas').first().waitFor();
    await received.getByText('KLIPY · Test studio').waitFor();
    assert.equal(asked.filter(x => x === 'saved').length, 3, 'one lookup per attempt, for every clip in view');
    // Another person's pick of the same clip has its own suffix. Alone in its
    // message it is the message: no bubble around it, its own shape, the time on it.
    const alone = page.locator('[data-mid="m-sticker"] [data-bare-gif]');
    await alone.locator('img,canvas').first().waitFor();
    const fit = await alone.evaluate(el => {
      const art = el.querySelector('img,canvas'), a = art.getBoundingClientRect(), b = el.getBoundingClientRect(), t = el.querySelector('time')?.getBoundingClientRect();
      const shape = art.naturalWidth ? art.naturalWidth / art.naturalHeight : art.width / art.height;
      return {gap: Math.max(...['left', 'top', 'right', 'bottom'].map(k => Math.abs(a[k] - b[k]))), off: Math.abs(a.width / a.height - shape), time: t ? t.top > a.top && t.bottom <= a.bottom && t.right <= a.right : null};
    });
    assert(fit.gap <= 1 && fit.off < .02 && fit.time === true, tag + ' GIF alone ' + JSON.stringify(fit));
    assert.equal(await page.getByText('Load from KLIPY').count(), 0);
    await shot('received');
    // A reply, a reply to picked words and a forward are the same: only what
    // they are about stands above the picture, no wider than it, on its own ground.
    const back = page.getByRole('button', {name: /^(Back|All chats|Back to chats)/}).first();
    if (phone) await back.click();
    await page.getByRole('button', {name: /^Media group/}).first().click();
    await page.locator('form[data-conv="picture-chat"]').waitFor({state: 'detached'});
    for (const [id, card] of [['g-reply-in', '[data-reply-quote="message"]'], ['g-reply-out', '[data-reply-quote="message"]'], ['g-part', '[data-reply-quote="fragment"]'], ['g-answer', 'button.truncate'], ['g-lost', 'p'], ['g-forward', '[data-forwarded] p']]) {
      const reply = page.locator('[data-mid="' + id + '"] [data-message-bubble]');
      await reply.scrollIntoViewIfNeeded();
      await reply.locator('[data-media-item] :is(img,canvas)').first().waitFor();
      const seen = await reply.evaluate((el, card) => {
        const art = el.querySelector('[data-media-item] :is(img,canvas)').getBoundingClientRect(), box = el.getBoundingClientRect(), t = el.querySelectorAll('time'), last = t[t.length - 1]?.getBoundingClientRect();
        const cards = [...el.querySelectorAll(card)].map(c => ({r: c.getBoundingClientRect(), ground: getComputedStyle(c).backgroundColor}));
        return {bare: el.hasAttribute('data-bare-gif'), side: Math.max(Math.abs(art.left - box.left), Math.abs(art.right - box.right), Math.abs(art.bottom - box.bottom)), cards: cards.length,
          card: cards.every(c => c.r.height > 10 && c.r.bottom <= art.top && c.r.left >= box.left - 1 && c.r.right <= box.right + 1 && !/^rgba\(.*, 0(\.\d+)?\)$|transparent/.test(c.ground)),
          ground: getComputedStyle(el).backgroundColor, times: [...t].filter(x => x.closest('.pointer-events-none')).length, time: last ? last.top > art.top && last.bottom <= art.bottom : null};
      }, card);
      assert(seen.bare && seen.side <= 1 && seen.cards && seen.card && /, 0\)$/.test(seen.ground) && seen.times === 1 && seen.time === true, tag + ' ' + id + ' ' + JSON.stringify(seen));
    }
    await page.locator('[data-mid="g-reply-in"]').scrollIntoViewIfNeeded(); await shot('replies');
    // Back in the chat, the clip is there again without another request.
    asked.length = 0;
    for (const [name, left] of [[/^Bob/, 'media-group']]) {
      if (phone) await back.click();
      await page.getByRole('button', {name}).first().click();
      await page.locator('form[data-conv="' + left + '"]').waitFor({state: 'detached'});
    }
    // Reopening at the latest message can leave the first clip above the
    // scrollport. Like the first visit, bring it into view before checking it.
    await received.scrollIntoViewIfNeeded();
    await received.locator('img,canvas').first().waitFor();
    assert.deepEqual(asked, [], 'a clip just seen is not asked for again');

    // The person can turn it off.
    await openPicker(); await tab('GIFs').click();
    await tiles('Trending on KLIPY').first().waitFor();
    await named('Turn off KLIPY').click();
    await received.getByText(/KLIPY is off on this device/).waitFor();
    await page.keyboard.press('Escape'); await panel.waitFor({state: 'detached'});
    asked.length = 0;

    // Off: stickers work, the offer explains itself, and nothing is asked. GIFs have only the offer.
    await openPicker(); await tab('Stickers').click();
    await tiles(pack).first().waitFor();
    assert.equal(await box.getAttribute('placeholder'), 'Search');
    const notice = picker.getByText('KLIPY sees your IP address, searches and the clips you view, and can use them for ads. Chat text stays private.', {exact: true});
    await named('Search online').click(); await notice.waitFor(); await shot('notice');
    await named('Cancel').click(); await named('Search online').waitFor();
    await box.fill('only here'); await page.waitForTimeout(400);
    await tab('GIFs').click(); await notice.waitFor();
    await picker.getByText('GIFs come from KLIPY, which is off on this device.').waitFor();
    assert.equal(await box.count(), 0); await shot('off');
    assert.deepEqual(asked, [], 'nothing is asked while it is off');

    // On: words typed before are dropped, and only the tab in view asks.
    mode = 'hold';
    // Some browsers leave focus on the popup or the tab when pressing a button.
    if (skin === 'office') await named('Turn on KLIPY').evaluate((button, touch) => {
      const popup = button.closest('[role="dialog"]');
      (touch ? popup : popup.querySelector('[data-picker-tab="gif"]')).focus({preventScroll: true});
      button.addEventListener('mousedown', e => e.preventDefault(), {once: true});
    }, phone);
    await named('Turn on KLIPY').click();
    await section('Trending on KLIPY').getByText('Loading from KLIPY…').waitFor();
    assert.equal(await box.inputValue(), ''); assert.equal(await box.getAttribute('placeholder'), 'Search KLIPY');
    assert(await box.evaluate(el => { const c = document.createElement('canvas').getContext('2d'); c.font = getComputedStyle(el).font; return c.measureText(el.placeholder).width <= el.clientWidth; }), 'the whole placeholder shows');
    const nextFocus = phone ? tab('GIFs') : box;
    await page.waitForFunction(el => el.getRootNode().activeElement === el, await nextFocus.elementHandle());
    mode = 'ok'; held.splice(0).forEach(done => done());
    await tiles('Trending on KLIPY').nth(23).waitFor();
    assert.deepEqual(searches(), ['gifs trending 1']);
    await section('Trending on KLIPY').locator('[data-media-state="' + (phone ? 'still' : 'moving') + '"]').first().waitFor();
    assert.deepEqual(await ids('Trending on KLIPY'), Array.from({length: 24}, (_, i) => 'trending-' + i), 'in KLIPY’s order');

    // Rows that fill the width, each clip near its own shape; nothing plays for reduced motion.
    const mosaic = await section('Trending on KLIPY').evaluate(region => {
      const rows = new Map(), whole = region.getBoundingClientRect();
      for (const el of region.querySelectorAll('[data-media-tile]')) { const r = el.getBoundingClientRect(), y = Math.round(r.top); rows.set(y, [...rows.get(y) || [], [Math.round(r.left - whole.left), Math.round(r.right - whole.left)]]); }
      return {width: Math.round(whole.width), rows: [...rows.values()]};
    });
    for (const row of mosaic.rows.slice(0, -1)) assert(row.length > 1 && row[0][0] === 0 && Math.abs(row.at(-1)[1] - mosaic.width) <= 1 && row.every(([l], i) => !i || l - row[i - 1][1] <= 4), tag + ' full rows ' + JSON.stringify(mosaic));
    assert(new Set(mosaic.rows.flat().map(([l, r]) => r - l)).size > 1, 'widths follow the clips');
    assert.equal(await picker.locator('[data-media-state="moving"]').count() > 0, !phone);
    await shot('trending');

    // Typing settles into one search; the next page comes on scrolling, without repeats.
    asked.length = 0;
    await box.pressSequentially('cat', {delay: 30});
    await tiles('From KLIPY').first().waitFor();
    assert.deepEqual(searches(), ['gifs search cat 1']);
    assert.equal(await picker.getByRole('region').last().getAttribute('aria-label'), 'From KLIPY');
    await section('From KLIPY').locator('[data-media-tile]').last().scrollIntoViewIfNeeded();
    await tiles('From KLIPY').nth(46).waitFor();
    assert.deepEqual(searches(), ['gifs search cat 1', 'gifs search cat 2']);
    const got = await ids('From KLIPY');
    assert.deepEqual(got, Array.from({length:48}, (_,i) => 'cat-' + (i < 24 ? i : i-1)), 'keep the exact sequence including overlapping results');
    await shot('results');
    await named('Clear search').click(); await tiles('Trending on KLIPY').first().waitFor();
    await box.fill('cat'); await tiles('From KLIPY').first().waitFor();
    assert.equal((await ids('From KLIPY'))[0], 'cat-0', 'the same search again starts from its first page');

    // The other tab asks only when it is shown; late answers to older words are dropped.
    asked.length = 0; mode = 'hold';
    await box.fill('slow');
    await picker.getByText('Searching KLIPY…').waitFor(); await page.waitForTimeout(400);
    mode = 'ok';
    await box.fill('dog'); await section('From KLIPY').getByRole('button', {name: 'dog 0 GIF', exact: true}).waitFor();
    held.splice(0).forEach(done => done()); await page.waitForTimeout(200);
    assert((await ids('From KLIPY')).every(id => id.startsWith('dog-')));
    assert.deepEqual(searches(), ['gifs search slow 1', 'gifs search dog 1']);
    await tab('Stickers').click();
    await section('From KLIPY').getByRole('button', {name: 'dog 0 sticker', exact: true}).waitFor();
    assert.equal(searches()[2], 'stickers search dog 1'); assert(searches().slice(3).every(a => a === 'stickers search dog 2'), 'a page that fills the panel is enough');
    await shot('stickers');

    // Nothing found, and a failure that can be tried again.
    await box.fill('nothing'); await picker.getByText('Nothing on KLIPY for “nothing”.').waitFor();
    mode = 'fail'; await box.fill('broken');
    await picker.getByText('KLIPY is temporarily unavailable. Try again shortly.').waitFor();
    await shot('error');
    mode = 'ok'; await named('Try again').click();
    await tiles('From KLIPY').first().waitFor();

    // A choice joins the draft with its caption and is remembered like any other.
    await tab('GIFs').click(); await box.fill('bird');
    const bird = {name: 'bird 1 GIF', exact: true};
    await section('From KLIPY').getByRole('button', bird).click();
    await panel.waitFor({state: 'detached'});
    assert.equal(await composer.locator('[data-composer-media] [data-media-item]').getAttribute('data-media-item'), 'klipy/gif/bird-1');
    assert.equal(await composer.locator('textarea').inputValue(), 'A typed caption');
    await composer.getByRole('button', {name: 'Favorite bird 1', exact: true}).click();
    await openPicker(); await tab('GIFs').click();
    await section('Favorites').getByRole('button', bird).waitFor(); await section('Recent').getByRole('button', bird).waitFor();

    // An empty ordinary chat sends one pick, through the usual pending bubble.
    // A held request cannot take words typed after the tap or force another send.
    const sent = async () => (await (await context.request.get(start.origin + '/fixture-media/sent')).json()) || [];
    assert.deepEqual(await sent(), []);
    await page.keyboard.press('Escape'); await panel.waitFor({state:'detached'});
    await composer.getByRole('button', {name:'Remove bird 1', exact:true}).click();
    const field = composer.locator('textarea');
    await field.fill('');
    await openPicker(); await tab('GIFs').click();
    const pick = section('Favorites').getByRole('button', bird);
    await pick.locator('img, canvas').first().waitFor();
    assert.equal(await pick.getAttribute('title'), 'Send bird 1');
    const mine = page.locator('[data-from="me"] [data-media-item="klipy/gif/bird-1"]');
    await context.request.get(start.origin + '/fixture-media/hold');
    let elapsed;
    try {
      await page.evaluate(() => addEventListener('pointerdown', ev => {window.pickAt = ev.timeStamp;}, {capture:true, once:true}));
      if (phone) await pick.tap(); else await pick.click();
      await mine.waitFor();
      elapsed = Math.round(await mine.evaluate(() => new Promise(done => requestAnimationFrame(() => done(performance.now() - window.pickAt)))));
      assert(elapsed >= 0 && elapsed < 1100, 'pick to pending ' + elapsed);
      await panel.waitFor({state:'detached'});
      assert.equal(await composer.locator('[data-composer-media]').count(), 0);
      await field.fill('Next draft');
      assert.deepEqual(await sent(), []);
    } finally { await context.request.get(start.origin + '/fixture-media/release'); }
    await mine.locator('img, canvas').first().waitFor();
    const saved = mine.getByRole('button', {name:'Favorite bird 1', exact:true});
    if (!phone) await mine.hover();
    await saved.click();
    await mine.locator('[aria-pressed="false"][aria-label="Favorite bird 1"]').waitFor();
    assert.equal(await field.inputValue(), 'Next draft');
    assert.deepEqual((await sent()).map(x => [x.via, x.body, x.files]), [['dm', '🎞️ [GIF · KLIPY · bird-1]', '']]);
    await openPicker(); await tab('GIFs').click();
    await section('Recent').getByRole('button', bird).waitFor();
    assert.equal(await section('Favorites').count(), 0);

    // Off again, at once and for later visits.
    await tiles('Trending on KLIPY').first().waitFor();
    await named('Turn off KLIPY').click();
    await section('Trending on KLIPY').waitFor({state: 'detached'}); await notice.waitFor();
    assert.equal(await picker.locator('[data-media-tile]').count(), 0, 'KLIPY’s saved clips wait with it');
    await mine.getByText(/KLIPY is off on this device/).waitFor();
    await received.getByText(/KLIPY is off on this device/).waitFor();
    assert.equal(await mine.locator('img, canvas').count(), 0);
    asked.length = 0;
    await tab('Stickers').click();
    await box.fill('later'); await page.waitForTimeout(500);
    assert.deepEqual(asked, []);
    await box.fill('');
    if (phone) {
      await page.setViewportSize({width: 320, height: 568});
      await tab('GIFs').click(); await notice.waitFor(); await shot('narrow');
      const fit = await panel.evaluate(el => { const all = [...el.querySelectorAll('[data-picker-pane]:not(.invisible) button')].map(b => b.getBoundingClientRect()).filter(b => b.width); return {side: el.getBoundingClientRect().right <= innerWidth, least: Math.min(...all.filter(b => b.height > 32).map(b => b.height))}; });
      assert(fit.side && fit.least >= 44, tag + ' 320px ' + JSON.stringify(fit));
    }
    // The relay's owner takes the key away: GIFs leave the open picker, stickers stay.
    await tab('GIFs').click(); await notice.waitFor();
    keyed = false; await page.evaluate(() => window.agentnet.api('/api/overview?topics=1').then(() => {}));
    await tab('GIFs').waitFor({state: 'detached'});
    assert.equal(await tab('Stickers').getAttribute('aria-selected'), 'true');
    await tiles(pack).first().waitFor(); assert.equal(await named('Search online').count(), 0);
    assert.deepEqual(asked, []);
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({tag, pickToPendingMs:elapsed}));
  } catch (error) { await shot('failed').catch(() => {}); error.message = tag + ': ' + error.message + ' ' + errors.join('; ') + ' asked ' + JSON.stringify(searches()); throw error; }
  finally { held.splice(0).forEach(done => done()); await context.close(); }
}

(async () => {
  const pack = await import('../web/src/features/media-pack.mjs'), {mediaPackData} = await import('../web/src/features/media-pack-data.mjs');
  const picture = Buffer.from(mediaPackData[pack.mediaPack.find(i => i.animated && i.src.endsWith(".webp")).src], 'base64');
  assert(['all', 'webkit-favorite'].includes(scenario));
  const browser = scenario === 'webkit-favorite' ? await webkit.launch({headless: true}) :
    await chromium.launch({headless: true, executablePath: process.env.AGENTNET_CHROMIUM || '/usr/bin/chromium', args: ['--disable-dev-shm-usage']});
  try {
    for (const skin of skins) {
      if (scenario === 'webkit-favorite') { await check(browser, skin, false, pack); continue; }
      for (const phone of [false, true]) {
        await check(browser, skin, phone, pack);
        await online(browser, skin, phone, picture, pack.mediaPack.find(i => i.kind === 'sticker').pack || 'Stickers');
      }
    }
  }
  finally { await browser.close(); }
  console.log('composer media picker rendered PASS ' + scenario);
})().catch(error => { console.error(error); process.exit(1); });
