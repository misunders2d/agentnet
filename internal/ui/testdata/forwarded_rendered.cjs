// MEL-838: a shared snapshot reads like a Telegram forward in Comic and Office.
const assert = require('node:assert/strict');
const { chromium } = require(process.env.AGENTNET_PLAYWRIGHT);
(async () => {
  const start = new URL(process.argv[2]);
  const browser = await chromium.launch({ executablePath: process.env.AGENTNET_CHROMIUM || '/usr/bin/chromium', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  try {
    for (const skin of ['comic', 'office']) for (const width of [1280, 390]) {
      const tag = skin + '-' + width;
      const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width, height: 900 }, hasTouch: width < 500, reducedMotion: 'reduce' });
      await context.addInitScript(skin => { if (location.protocol === 'http:') localStorage.setItem('agentnet.skin', skin); }, skin);
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      const errors = [];
      page.on('pageerror', e => errors.push(String(e)));
      start.searchParams.set('skin', skin);
      await page.goto(start.href);
      await page.getByRole('button', { name: /^Bob/ }).first().click();
      const row = page.locator('[data-mid="forwarded-message"]');
      const fwd = row.locator('[data-forwarded]');
      await fwd.waitFor();
      const text = await fwd.innerText();
      assert.match(text, /^Forwarded from another chat/, tag);
      assert.equal(await fwd.locator('[data-forwarded-item]').count(), 2, tag);
      assert.match(text, /Sergey/, tag);
      assert.match(text, /Ship the forward look/, tag);
      assert.match(text, /Reply to selected item 1\./, tag);
      for (const gone of [/\d{4}-\d\d-\d\dT/, /admin\/linux-laptop/, /bob\/desk/, /attributed by the person/, /Open source message/, /Shared by/])
        assert.doesNotMatch(text, gone, tag + ' ' + gone);
      const open = fwd.getByRole('button', { name: /^Open original, / });
      assert.equal(await open.count(), 2, tag);
      if (process.env.AGENTNET_SCREENSHOTS) await fwd.screenshot({ path: process.env.AGENTNET_SCREENSHOTS + '/forwarded-' + tag + '.png' });
      const asked = page.waitForRequest(r => r.url().includes('c'.repeat(64)) || r.url().includes('a'.repeat(32)) || (r.postData() || '').includes('a'.repeat(32)));
      await open.first().click();
      await asked;
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, tag + ' fits');
      assert.deepEqual(errors, [], tag);
      console.log('FORWARDED PASS ' + tag);
      await context.close();
    }
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
