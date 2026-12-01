const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require(process.env.AGENTNET_PLAYWRIGHT);

const id = 'M7lc1UVf-VE';
const title = 'Ocean waves & cliffs';
const watch = 'https://www.youtube.com/watch?v=' + id;
const short = 'https://youtu.be/' + id;
const embed = 'https://www.youtube-nocookie.com/embed/' + id;
const thumbnail = 'https://i.ytimg.com/vi/' + id + '/hqdefault.jpg';
const original = '[data-mid="' + 'a'.repeat(32) + '"]';
const screenshots = process.env.AGENTNET_SCREENSHOTS;

(async () => {
  const start = new URL(process.argv[2]);
  const browser = await chromium.launch({
    executablePath: process.env.AGENTNET_CHROMIUM || '/usr/bin/chromium',
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  try {
    for (const skin of ['comic', 'office']) for (const count of [10, 100]) {
      const phone = count === 100;
      const context = await browser.newContext({
        serviceWorkers: 'block',
        viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 },
        hasTouch: phone, isMobile: phone, reducedMotion: 'reduce',
      });
      await context.addInitScript(skin => {
        if (location.protocol === 'http:') localStorage.setItem('agentnet.skin', skin);
      }, skin);
      const seed = await context.request.post(new URL('/fixture-youtube/seed?count=' + count, start).href);
      assert(seed.ok());
      const thumbnailLocal = await context.request.get(new URL('/fixture-youtube/thumbnail', start).href);
      const jpeg = await thumbnailLocal.body();
      const page = await context.newPage();
      page.setDefaultTimeout(5500);
      const requests = [];
      const errors = [];
      const measurements = {};
      let behavior = 'success';
      let unblock = () => {};
      page.on('pageerror', error => errors.push(String(error)));
      await context.route('**/*', async route => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin === start.origin) return route.continue();
        requests.push(url.href);
        const cors = { 'access-control-allow-origin': start.origin };
        if (url.origin + url.pathname === 'https://www.youtube.com/oembed') {
          assert.equal(url.searchParams.get('url'), watch);
          assert.equal(url.searchParams.get('format'), 'json');
          assert.equal(request.headers().referer, undefined);
          assert.equal(request.headers().cookie, undefined);
          if (behavior === 'failure') return route.fulfill({ status: 503, headers: cors, body: 'Unavailable' });
          if (behavior === 'blocked') {
            await new Promise(resolve => { unblock = resolve; });
            return route.abort().catch(() => {});
          }
          const thumbnailURL = behavior === 'untrusted' ? 'https://untrusted.example/thumbnail.jpg' : thumbnail;
          return route.fulfill({ json: { title, thumbnail_url: thumbnailURL, html: '<script>throw Error("untrusted oEmbed HTML")</script>' }, headers: cors });
        }
        if (url.href === thumbnail) return route.fulfill({ body: jpeg, contentType: 'image/jpeg', headers: cors });
        if (url.origin + url.pathname === embed) {
          assert.equal(url.searchParams.get('autoplay'), '1');
          assert.equal(request.headers().referer, start.origin + '/');
          return route.fulfill({ status: 200, contentType: 'text/html', body: '<main>Stub video player ready</main>' });
        }
        if (url.href === watch) return route.fulfill({ contentType: 'text/html', body: 'Stub external playback' });
        return route.abort();
      });
      start.searchParams.set('skin', skin);
      await page.goto(start.href);
      await page.getByRole('button', { name: /^Bob/ }).first().click();
      const field = page.locator('[data-part="composer-field"] textarea');
      await field.waitFor();
      assert.equal(await page.evaluate(skin =>
        [...document.getElementById('skin').shadowRoot.querySelectorAll('link[rel="stylesheet"]')].some(link =>
          link.media !== 'not all' && new URL(link.href).pathname === '/assets/skins/' + skin + '/style.css'), skin), true);
      const incoming = page.locator(original);
      const originalCard = incoming.locator('[data-part="youtube-preview"]');
      const play = originalCard.getByRole('button', { name: 'Play ' + title });
      await play.waitFor();
      await page.waitForFunction(selector => {
        const img = document.querySelector('#skin')?.shadowRoot?.querySelector(selector + ' [data-part="youtube-preview"] img');
        return img?.complete && img.naturalWidth > 0 && img.src.startsWith('blob:');
      }, original);
      assert.equal(await page.locator('iframe').count(), 0);
      assert.deepEqual(requests, [], 'opening chat with an incoming preview must not contact a third party');

      async function mark(event) {
        await page.evaluate(event => document.addEventListener(event, () => { window.youtubeActionAt = performance.now(); }, { capture: true, once: true }), event);
      }
      async function measure(name, locator) {
        const ms = await locator.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve(performance.now() - window.youtubeActionAt))));
        assert(ms >= 0 && ms < 1100, name + ': ' + ms + ' ms');
        measurements[name] = Math.round(ms);
      }
      async function shot(label) {
        if (screenshots) await page.screenshot({ path: path.join(screenshots, skin + '-' + count + '-' + label + '.png') });
      }

      await shot('received');
      await mark('pointerdown');
      await play.click();
      const frame = originalCard.locator('iframe');
      await frame.waitFor();
      await measure('play', frame);
      await originalCard.frameLocator('iframe').getByText('Stub video player ready').waitFor();
      assert.deepEqual(requests, [embed + '?autoplay=1&playsinline=1']);
      await shot('playing');
      const fallback = originalCard.getByRole('link', { name: 'Open on YouTube' });
      assert.equal(await fallback.getAttribute('href'), watch);
      const popup = context.waitForEvent('page');
      await fallback.click();
      const external = await popup;
      await external.getByText('Stub external playback').waitFor();
      await external.close();

      const draftCard = page.locator('[data-part="youtube-draft-preview"]');
      const send = page.locator('[data-part="send"]');
      const pending = page.locator('[data-local-send="waiting"]').last();
      async function submit(preview, body) {
        const request = page.waitForRequest(r => new URL(r.url()).pathname === '/api/dm/send');
        const result = page.waitForResponse(r => new URL(r.url()).pathname === '/api/dm/send');
        await mark('pointerdown');
        await send.click();
        await pending.waitFor();
        await measure(preview ? 'sendWithPreview' : 'sendPlain', pending);
        const payload = (await request).postDataJSON();
        assert.equal(payload.body, body);
        assert.equal(!!payload.preview_file, preview);
        assert((await result).ok());
        return payload.id;
      }
      await field.fill(short + '?si=strip-this');
      await draftCard.getByText(title).waitFor();
      assert((await draftCard.locator('img').getAttribute('src')).startsWith('blob:'));
      await shot('composer');
      const withPreview = await submit(true, short + '?si=strip-this');
      await page.locator('[data-mid="' + withPreview + '"] [data-part="youtube-preview"]').waitFor();
      assert.deepEqual(requests.slice(-2).map(x => new URL(x).pathname), ['/oembed', '/vi/' + id + '/hqdefault.jpg']);

      await field.fill('[video](' + short + ')');
      const remove = draftCard.getByRole('button', { name: 'Remove YouTube preview' });
      await remove.waitFor();
      await mark('pointerdown');
      await remove.click();
      await draftCard.waitFor({ state: 'hidden' });
      await measure('remove', field);
      await submit(false, '[video](' + short + ')');

      for (behavior of ['failure', 'untrusted', 'blocked']) {
        const next = page.waitForRequest(r => new URL(r.url()).pathname === '/oembed');
        const sent = behavior + ' ' + short;
        await field.fill(sent);
        await next;
        await submit(false, sent);
        unblock();
        assert.equal(await draftCard.count(), 0);
      }
      assert(!requests.some(url => url.includes('untrusted.example')));
      const before = requests.length;
      const hidden = '||' + short + '|| plus `' + short + '`';
      await field.fill(hidden);
      await submit(false, hidden);
      assert.equal(requests.length, before, 'hidden and code links stay local');
      assert.deepEqual(errors, []);
      console.log(JSON.stringify({ skin, viewport: phone ? 'touch 390' : 'desktop 1440', count, ms: measurements }));
      await context.close();
    }
    for (const platform of ['android', 'tauri']) {
      const context = await browser.newContext({ serviceWorkers: 'block' });
      await context.request.post(new URL('/fixture-youtube/seed?count=10', start).href);
      await context.addInitScript(platform => {
        if (platform === 'android') window.__agentnetPlatform = 'android';
        else window.__agentnetNativeAppJSON = async () => ({});
      }, platform);
      const requests = [];
      await context.route('**/*', route => {
        const url = route.request().url();
        if (new URL(url).origin === start.origin) return route.continue();
        requests.push(url);
        return route.fulfill({ contentType: 'text/html', body: 'Stub external player' });
      });
      const page = await context.newPage();
      await page.goto(start.href);
      await page.getByRole('button', { name: /^Bob/ }).first().click();
      const card = page.locator(original).getByRole('link', { name: 'Open on YouTube: ' + title });
      await card.waitFor();
      assert.equal(await card.getAttribute('target'), platform === 'android' ? '_self' : '_blank');
      assert.deepEqual(requests, []);
      // The message's own link reaches the shell too: nothing in the bubble
      // may swallow the click (owner's report, December 1, 2026).
      const textLink = page.locator(original).locator('a[href="' + short + '"]');
      assert.equal(await textLink.getAttribute('target'), '_blank');
      const linked = context.waitForEvent('request', request => request.url() === short);
      await textLink.click();
      assert((await linked).isNavigationRequest());
      const external = context.waitForEvent('request', request => request.url() === watch);
      await card.click();
      assert((await external).isNavigationRequest());
      assert.deepEqual(requests, [short, watch]);
      assert.equal(await page.locator('iframe').count(), 0);
      console.log(JSON.stringify({ platform, playback: 'external via simulated shell marker' }));
      await context.close();
    }
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
