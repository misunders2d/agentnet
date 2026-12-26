// Paste a YouTube link and press Enter at once (MEL-866 follow-up). The
// message shows pending immediately, the composer clears, and the send still
// carries the preview, in a person DM, a group and to an agent. A slow,
// failing or blocked lookup goes without it by the bound; order holds.
const { openTools } = require('./message_tools.cjs');
const assert = require('node:assert/strict');
const { chromium } = require(process.env.AGENTNET_PLAYWRIGHT);

const id = 'M7lc1UVf-VE';
const link = 'https://youtu.be/' + id;
const title = 'Ocean waves & cliffs';
const thumbnail = 'https://i.ytimg.com/vi/' + id + '/hqdefault.jpg';
// With only the main topic the topics bar is hidden (design review 2026-12-20); New topic is then in the chat's More menu.
async function newTopic(page) {
  const bar = page.getByRole('button', { name: /New topic/ }).first();
  if (await bar.isVisible()) return bar.click();
  await page.getByRole('button', { name: 'More', exact: true }).first().click();
  await page.getByRole('menuitem', { name: 'New topic' }).click();
}

(async () => {
  const start = new URL(process.argv[2]);
  const browser = await chromium.launch({
    executablePath: process.env.AGENTNET_CHROMIUM || '/usr/bin/chromium',
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  const measurements = {}, waits = {};
  try {
    for (const skin of ['comic', 'office']) {
    const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    await context.addInitScript(skin => { if (location.protocol === 'http:') localStorage.setItem('agentnet.skin', skin); }, skin);
    assert((await context.request.post(new URL('/fixture-youtube/reset', start).href)).ok());
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: start.origin });
    const jpeg = await (await context.request.get(new URL('/fixture-youtube/thumbnail', start).href)).body();
    const page = await context.newPage();
    page.setDefaultTimeout(5500);
    const errors = [];
    page.on('pageerror', error => errors.push(String(error)));
    let behavior = 'slow', lookups = 0, unblock = () => {};
    await context.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin === start.origin) return route.continue();
      const cors = { 'access-control-allow-origin': start.origin };
      if (url.origin + url.pathname === 'https://www.youtube.com/oembed') {
        lookups++;
        if (behavior === 'failure') return route.fulfill({ status: 503, headers: cors, body: 'Unavailable' });
        if (behavior === 'blocked') {
          await new Promise(resolve => { unblock = resolve; });
          return route.abort().catch(() => {});
        }
        // A real lookup takes a few hundred milliseconds (oEmbed ~180 ms
        // and thumbnail ~110 ms measured from this machine).
        await new Promise(resolve => setTimeout(resolve, 400));
        return route.fulfill({ json: { title, thumbnail_url: thumbnail }, headers: cors });
      }
      if (url.href === thumbnail) return route.fulfill({ body: jpeg, contentType: 'image/jpeg', headers: cors });
      return route.abort();
    });
    start.searchParams.set('skin', skin);
    await page.goto(start.href);
    const field = page.locator('[data-part="composer-field"] textarea:visible');
    const sends = async () => (await (await context.request.get(new URL('/fixture-youtube/sends', start).href)).json()) || [];

    async function open(name) {
      await page.getByRole('button', { name }).first().click();
      await field.waitFor();
      await field.click();
    }
    async function paste(text) {
      await page.evaluate(text => navigator.clipboard.writeText(text), text);
      await page.keyboard.press('ControlOrMeta+V');
    }
    // Enter immediately after the paste; measure Enter to the pending row.
    // A send to several agents shows its row with per-agent status instead.
    async function enterNow(name, body, several = false) {
      await page.evaluate(() => document.addEventListener('keydown', () => { window.sentAt = performance.now(); }, { capture: true, once: true }));
      await page.keyboard.press('Enter');
      const rows = several ? page.locator('[data-mid]') : page.locator('[data-mid]', { has: page.locator('[data-local-send="waiting"]') });
      const pending = rows.filter({ hasText: body.split('\n')[0] }).last();
      await pending.waitFor();
      const ms = await pending.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve(performance.now() - window.sentAt))));
      assert(ms >= 0 && ms < 1100, name + ': pending row after ' + ms + ' ms');
      assert.equal(await field.inputValue(), '', name + ': the composer clears at once');
      measurements[skin + '.' + name] = Math.round(ms);
    }
    async function delivered(count) {
      let list = [];
      for (let i = 0; i < 200 && list.length < count; i++) {
        await page.waitForTimeout(50);
        list = await sends();
      }
      assert.equal(list.length, count, 'sends recorded: ' + JSON.stringify(list));
      return list;
    }

    // 1. Person DM: text, newline, pasted link, Enter at 0 ms.
    await open(/^Bob/);
    await field.pressSequentially('just checking');
    await page.keyboard.press('Shift+Enter');
    await paste(link);
    await enterNow('dmImmediate', 'just checking');
    let list = await delivered(1);
    assert.deepEqual([list[0].route, list[0].body, list[0].preview], ['dm', 'just checking\n' + link, true], 'DM send carries the preview');

    // 1b. A reply in the same DM.
    const parent = page.locator('[data-mid="picture-message"]');
    await openTools(parent);
    await parent.getByRole('button', { name: 'Reply', exact: true }).click();
    await field.click();
    await field.pressSequentially('reply with video ');
    await paste(link);
    await enterNow('replyImmediate', 'reply with video');
    list = await delivered(2);
    assert.deepEqual([list[1].route, list[1].reply_to, list[1].preview], ['dm', 'picture-message', true], 'reply carries the preview');

    // 2. Group "My agents": the bare link, Enter at 0 ms.
    await open(/^My agents/);
    await paste(link);
    await enterNow('groupImmediate', link);
    list = await delivered(3);
    assert.deepEqual([list[2].route, list[2].preview], ['dm', true], 'group send carries the preview');

    // 3. To an agent: tag it, then the link, Enter at 0 ms.
    await field.pressSequentially('@');
    const option = page.locator('[role="option"]').filter({ hasNotText: /everyone/i }).first();
    await option.waitFor();
    await option.click();
    await field.pressSequentially('look ');
    await paste(link);
    await enterNow('agentImmediate', 'look');
    list = await delivered(4);
    assert.deepEqual([list[3].route, list[3].preview], ['ask', true], 'agent ask carries the preview: ' + JSON.stringify(list[3]));
    assert(!/everyone/.test(list[3].body), 'tagged the agent itself: ' + list[3].body);

    // 3b. Two tagged agents: one lookup, each request carries its own copy.
    for (const n of [0, 1]) {
      await field.pressSequentially('@');
      const pick = page.locator('[role="option"]').filter({ hasNotText: /everyone/i }).nth(n);
      await pick.waitFor();
      await pick.click();
    }
    await field.pressSequentially('both ');
    await paste(link);
    const before = lookups;
    await enterNow('fanoutImmediate', 'both', true);
    list = await delivered(6);
    assert.deepEqual(list.slice(4).map(x => [x.route, x.preview]), [['ask', true], ['ask', true]], 'each agent ask carries the preview: ' + JSON.stringify(list.slice(4)));
    assert.notEqual(list[4].pid, list[5].pid, 'two different agents');
    assert(lookups - before <= 1, 'one lookup for both: ' + (lookups - before));

    // 4. A failing lookup sends at once without the preview.
    behavior = 'failure';
    await paste(link.replace(id, 'aaaaaaaaaa1'));
    const failedAt = Date.now();
    await enterNow('failureImmediate', link.replace(id, 'aaaaaaaaaa1'));
    list = await delivered(7);
    assert.equal(list[6].preview, false);
    assert(list[6].at - failedAt < 1500, 'a failed lookup does not hold the send: ' + (list[6].at - failedAt) + ' ms');

    // 5. A blocked lookup goes without the preview by the bound, and a
    // message sent right after it keeps its place behind it.
    behavior = 'blocked';
    await paste(link.replace(id, 'bbbbbbbbbb2'));
    const blockedAt = Date.now();
    await enterNow('blockedImmediate', link.replace(id, 'bbbbbbbbbb2'));
    await field.pressSequentially('after the video');
    await enterNow('afterBlocked', 'after the video');
    list = await delivered(9);
    assert.deepEqual(list.slice(7).map(x => [x.body, x.preview]), [[link.replace(id, 'bbbbbbbbbb2'), false], ['after the video', false]], 'order kept');
    const waited = list[7].at - blockedAt;
    assert(waited >= 2500 && waited < 4500, 'blocked lookup bounded at about 3 s: ' + waited + ' ms');
    waits[skin] = waited;
    unblock();

    // 6. A new topic in the group.
    behavior = 'slow';
    await newTopic(page);
    await field.click();
    await field.pressSequentially('topic video ');
    await paste(link);
    await enterNow('topicImmediate', 'topic video');
    list = await delivered(10);
    assert.equal(list[9].route, 'dm');
    assert(list[9].topic, 'starts a topic: ' + JSON.stringify(list[9]));
    assert.equal(list[9].preview, true, 'new topic carries the preview');

    assert(lookups >= 7, 'each pasted link was looked up: ' + lookups);
    assert.deepEqual(errors, []);
    await context.close();
    }
    // Android (MEL-879): the same scopes through the phone's journaled send,
    // Send pressed right after the paste. The message shows and the composer
    // clears at once; the preview joins the saved request when it is ready, at
    // most about 3 s later. The shared page with the Android host marker in
    // Chromium, not the installed app.
    {
      const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
      await context.addInitScript(() => {
        window.__agentnetPlatform = 'android';
        window.__agentnetAndroid = { visible: () => true, onVisibility: () => () => {}, legacyDrafts: async () => ({ drafts: [] }), acknowledgeLegacyDraft: async () => ({ removed: true }) };
      });
      assert((await context.request.post(new URL('/fixture-youtube/reset', start).href)).ok());
      await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: start.origin });
      const jpeg = await (await context.request.get(new URL('/fixture-youtube/thumbnail', start).href)).body();
      const page = await context.newPage();
      page.setDefaultTimeout(5500);
      const errors = [];
      page.on('pageerror', error => errors.push(String(error)));
      let behavior = 'slow', unblock = () => {};
      await context.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.origin === start.origin) return route.continue();
        const cors = { 'access-control-allow-origin': start.origin };
        if (url.origin + url.pathname === 'https://www.youtube.com/oembed') {
          if (behavior === 'failure') return route.fulfill({ status: 503, headers: cors, body: 'Unavailable' });
          if (behavior === 'blocked') {
            await new Promise(resolve => { unblock = resolve; });
            return route.abort().catch(() => {});
          }
          await new Promise(resolve => setTimeout(resolve, 400));
          return route.fulfill({ json: { title, thumbnail_url: thumbnail }, headers: cors });
        }
        if (url.href === thumbnail) return route.fulfill({ body: jpeg, contentType: 'image/jpeg', headers: cors });
        return route.abort();
      });
      start.searchParams.set('skin', 'comic');
      await page.goto(start.href);
      const field = page.locator('[data-part="composer-field"] textarea:visible');
      const sends = async () => (await (await context.request.get(new URL('/fixture-youtube/sends', start).href)).json()) || [];
      async function delivered(count) {
        let list = [];
        for (let i = 0; i < 200 && list.length < count; i++) {
          await page.waitForTimeout(50);
          list = await sends();
        }
        assert.equal(list.length, count, 'android sends recorded: ' + JSON.stringify(list));
        return list;
      }
      async function open(name) {
        await page.getByRole('button', { name }).first().click();
        await field.waitFor();
        await field.click();
      }
      async function paste(text) {
        await page.evaluate(text => navigator.clipboard.writeText(text), text);
        await page.keyboard.press('ControlOrMeta+V');
      }
      // Send right after the paste: the row shows and the composer clears at once.
      async function sendNow(name, body) {
        await page.evaluate(() => document.addEventListener('pointerdown', () => { window.sentAt = performance.now(); }, { capture: true, once: true }));
        await page.locator('[data-part="send"]:visible').click();
        const row = page.locator('[data-mid]').filter({ hasText: body.split('\n')[0] }).last();
        await row.waitFor();
        const ms = await row.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve(performance.now() - window.sentAt))));
        assert(ms >= 0 && ms < 1100, 'android ' + name + ': row after ' + ms + ' ms');
        assert.equal(await field.inputValue(), '', 'android ' + name + ': the composer clears at once');
        measurements['android.' + name] = Math.round(ms);
      }
      async function tag(n) {
        await field.pressSequentially('@');
        const pick = page.locator('[role="option"]').filter({ hasNotText: /everyone/i }).nth(n);
        await pick.waitFor();
        await pick.click();
      }

      await open(/^Bob/);
      await field.pressSequentially('android dm ');
      await paste(link);
      await sendNow('dm', 'android dm');
      let list = await delivered(1);
      assert.deepEqual([list[0].route, list[0].preview], ['dm', true], 'android DM carries the preview');

      const parent = page.locator('[data-mid="picture-message"]');
      await openTools(parent);
      await parent.getByRole('button', { name: 'Reply', exact: true }).click();
      await field.click();
      await field.pressSequentially('android reply ');
      await paste(link);
      await sendNow('reply', 'android reply');
      list = await delivered(2);
      assert.deepEqual([list[1].route, list[1].reply_to, list[1].preview], ['dm', 'picture-message', true], 'android reply carries the preview');

      await open(/^My agents/);
      await field.pressSequentially('android group ');
      await paste(link);
      await sendNow('group', 'android group');
      list = await delivered(3);
      assert.deepEqual([list[2].route, list[2].preview], ['dm', true], 'android group send carries the preview');

      await tag(0);
      await field.pressSequentially('android agent ');
      await paste(link);
      await sendNow('agent', 'android agent');
      list = await delivered(4);
      assert.deepEqual([list[3].route, list[3].preview], ['ask', true], 'android agent ask carries the preview');

      await tag(0);
      await tag(1);
      await field.pressSequentially('android both ');
      await paste(link);
      await sendNow('fanout', 'android both');
      list = await delivered(6);
      assert.deepEqual(list.slice(4).map(x => [x.route, x.preview]), [['ask', true], ['ask', true]], 'android: each agent ask carries the preview: ' + JSON.stringify(list.slice(4)));
      assert.notEqual(list[4].pid, list[5].pid, 'two different agents');

      // A failing lookup sends at once without the preview.
      behavior = 'failure';
      await field.pressSequentially('android failed ');
      await paste(link.replace(id, 'aaaaaaaaaa1'));
      const failedAt = Date.now();
      await sendNow('failure', 'android failed');
      list = await delivered(7);
      assert.equal(list[6].preview, false);
      assert(list[6].at - failedAt < 1500, 'android: a failed lookup does not hold the send: ' + (list[6].at - failedAt) + ' ms');

      // A blocked lookup goes without the preview by the bound; typing stays open meanwhile.
      behavior = 'blocked';
      await field.pressSequentially('android blocked ');
      await paste(link.replace(id, 'bbbbbbbbbb2'));
      const blockedAt = Date.now();
      await sendNow('blocked', 'android blocked');
      await field.pressSequentially('typed while waiting');
      assert.equal(await field.inputValue(), 'typed while waiting', 'android: typing stays open while the preview settles');
      list = await delivered(8);
      assert.equal(list[7].preview, false);
      const waited = list[7].at - blockedAt;
      assert(waited >= 2500 && waited < 4500, 'android: blocked lookup bounded at about 3 s: ' + waited + ' ms');
      waits.android = waited;
      unblock();
      await field.fill('');

      // Reload while the preview is still pending: the saved send has no
      // preview, nothing goes by itself, and one retry sends it once.
      behavior = 'blocked';
      await field.pressSequentially('android reload ');
      await paste(link.replace(id, 'cccccccccc3'));
      await sendNow('reload', 'android reload');
      await page.waitForTimeout(300);
      const journal = await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('agentnet.android.send-journal.v1.')).flatMap(k => JSON.parse(localStorage.getItem(k) || '[]')));
      assert.equal(journal.length, 1, 'android: the send is saved before the preview: ' + JSON.stringify(journal));
      assert.equal(journal[0].request.preview_file, undefined);
      await page.reload();
      unblock();
      behavior = 'slow';
      await page.waitForTimeout(500);
      assert.equal((await sends()).length, 8, 'android: nothing is sent by itself after a reload');
      await page.getByRole('button', { name: /Saved messages.*Review/ }).click();
      await page.getByRole('dialog', { name: 'Saved messages', exact: true }).getByRole('button', { name: 'Retry saved send', exact: true }).click();
      list = await delivered(9);
      assert.deepEqual([list[8].body.startsWith('android reload'), list[8].preview], [true, false], 'android: one retry, without the preview');
      await page.waitForTimeout(500);
      assert.equal((await sends()).length, 9, 'android: sent once');
      const saved = page.getByRole('dialog', { name: 'Saved messages', exact: true });
      if (await saved.isVisible()) { await page.keyboard.press('Escape'); await saved.waitFor({ state: 'hidden' }); }

      // A new topic in the group (last: the fixture keeps no topics).
      await open(/^My agents/);
      await newTopic(page);
      await field.click();
      await field.pressSequentially('android topic ');
      await paste(link);
      await sendNow('topic', 'android topic');
      list = await delivered(10);
      assert(list[9].topic, 'android starts a topic: ' + JSON.stringify(list[9]));
      assert.deepEqual([list[9].route, list[9].preview], ['dm', true], 'android new topic carries the preview');

      assert.deepEqual(errors, []);
      await context.close();
    }
    console.log(JSON.stringify({ measurements, blockedWait: waits }));
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exit(1);
});
