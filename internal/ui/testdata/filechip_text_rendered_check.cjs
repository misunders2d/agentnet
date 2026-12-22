// A file chip's text Preview opens its viewer at the tap
// (filechip_text_rendered_test.go). Phone 390 px, then 1440 px. Measures input to visible feedback against 1100 ms.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { chromium } = require(process.env.AGENTNET_PLAYWRIGHT);
const BOUND = 1100, text = process.env.CHIP_TEXT;

async function saved(page, click, name) {
  const download = page.waitForEvent('download');
  await click();
  const d = await download;
  assert.equal(d.suggestedFilename(), name);
  return fs.readFileSync(await d.path());
}

async function timed(act, visible) {
  const start = Date.now();
  await act();
  await visible.waitFor({ state: 'visible', timeout: 5000 });
  return Date.now() - start;
}

const viewer = (p, name) => p.getByRole('dialog', { name });

async function check(browser, phone, times) {
  const url = new URL(process.argv[2]);
  const ctx = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }, acceptDownloads: true, deviceScaleFactor: phone ? 2 : 1 });
  const tag = phone ? 390 : 1440;
  const shot = async (p, what) => { if (process.env.AGENTNET_SCREENSHOTS) await p.screenshot({ path: path.join(process.env.AGENTNET_SCREENSHOTS, `chip-${what}-${tag}.png`) }); };
  try {
    const p = await ctx.newPage(), errors = [];
    p.on('pageerror', e => errors.push(String(e)));
    // Decode portrait and landscape pictures during a press.
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    await p.route('**/api/files/chip-photo/1*', async route => { await gate; await route.continue(); });
    await p.goto(url.href);
    await p.getByRole('button', { name: /^Bob/ }).first().click();
    const preview = name => p.getByRole('button', { name: 'Preview ' + name, exact: true });
    await preview('held.md').waitFor();
    // The chat pane slides in (an-nudge-in, an-push-in). A click retried
    // during that motion makes Playwright force a scroll alignment, which may
    // leave the timeline at its top; wait until the row is still, as a
    // person's tap would.
    await (await preview('held.md').elementHandle()).waitForElementState('stable');
    const scroller = await p.getByRole('log', { name: 'Messages' }).evaluateHandle(log => log.parentElement);
    assert.ok(await scroller.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop <= 2), 'the chat opens at its latest message');

    // 1. A read held past the bound: the viewer and its loading line show at the tap.
    times.open.push(await timed(() => preview('held.md').click(), viewer(p, 'held.md').getByRole('status').filter({ hasText: 'Opening held.md…' })));
    assert.equal(await viewer(p, 'held.md').locator('strong').count(), 0, 'no text before the bytes are read');
    await shot(p, 'loading');
    await viewer(p, 'held.md').locator('strong', { hasText: 'original' }).waitFor({ timeout: 5000 });
    assert.ok((await viewer(p, 'held.md').innerText()).includes('Exact private original text.'));
    await shot(p, 'ready');
    const bytes = await saved(p, () => viewer(p, 'held.md').getByRole('button', { name: 'Download', exact: true }).click(), 'held.md');
    assert.equal(bytes.toString('utf8'), text, 'Download hands over the exact original bytes');
    await p.keyboard.press('Escape');
    await viewer(p, 'held.md').waitFor({ state: 'hidden' });

    // 2. Closed before the read finishes: it stays closed, and other
    // controls work while that read is still held.
    await preview('held.md').click();
    await viewer(p, 'held.md').getByRole('status').waitFor({ timeout: BOUND });
    await p.keyboard.press('Escape');
    await viewer(p, 'held.md').waitFor({ state: 'hidden' });
    const start = Date.now();
    const other = await saved(p, () => p.getByRole('button', { name: 'Download other.txt', exact: true }).click(), 'other.txt');
    assert.equal(other.toString('utf8'), text);
    assert.ok(Date.now() - start < BOUND, 'another chip downloads while the closed preview\'s read is held');
    await p.waitForTimeout(2000);
    assert.equal(await viewer(p, 'held.md').count(), 0, 'a late read never reopens a closed viewer');
    assert.equal(await preview('held.md').isEnabled(), true, 'the chip is usable again after closing');

    // 3. A failed read says why inside the viewer; Retry reads again.
    times.open.push(await timed(() => preview('flaky.md').click(), viewer(p, 'flaky.md').getByRole('status')));
    const alert = viewer(p, 'flaky.md').getByRole('alert');
    await alert.waitFor({ timeout: 5000 });
    assert.match(await alert.innerText(), /^Couldn’t preview flaky\.md: \S/);
    await shot(p, 'failed');
    times.retry.push(await timed(() => viewer(p, 'flaky.md').getByRole('button', { name: 'Retry preview flaky.md', exact: true }).click(), viewer(p, 'flaky.md').getByRole('status')));
    await viewer(p, 'flaky.md').locator('strong', { hasText: 'original' }).waitFor({ timeout: 5000 });
    assert.equal(await viewer(p, 'flaky.md').getByRole('alert').count(), 0);
    await p.keyboard.press('Escape');
    await viewer(p, 'flaky.md').waitFor({ state: 'hidden' });

    {
      const near = preview('near.md');
      // Earlier steps may leave the reader above the bottom; the timeline
      // then rightly keeps that position. This step follows the bottom, so
      // reach it with the wheel, as a reader would.
      const area = await scroller.boundingBox();
      await p.mouse.move(area.x + area.width / 2, area.y + area.height / 2);
      await p.mouse.wheel(0, 5000);
      await p.waitForFunction(el => el.scrollHeight - el.clientHeight - el.scrollTop <= 2, scroller, { timeout: 5000 });
      const before = await near.boundingBox();
      assert.ok(before.y >= area.y && before.y + before.height <= area.y + area.height, 'Preview near.md is in view at the bottom');
      // Catch even a brief collapse between insertion and decode.
      const picture = p.getByRole('button', { name: 'Open picture adjacent.png' });
      await picture.evaluate((box, nearEl) => {
        const press = window.__chipPress = { boxChange: 0, boxStart: box.getBoundingClientRect().height, nearStart: nearEl.getBoundingClientRect().top, nearMoved: 0, samples: 0 };
        const sample = () => {
          press.samples++;
          press.boxChange = Math.max(press.boxChange, Math.abs(box.getBoundingClientRect().height - press.boxStart));
          press.nearMoved = Math.max(press.nearMoved, Math.abs(nearEl.getBoundingClientRect().top - press.nearStart));
        };
        const mo = new MutationObserver(sample), ro = new ResizeObserver(sample);
        mo.observe(box, { childList: true, subtree: true, attributes: true });
        ro.observe(box);
        box.addEventListener('load', sample, true);
        press.stop = () => { mo.disconnect(); ro.disconnect(); box.removeEventListener('load', sample, true); };
      }, await near.elementHandle());
      await p.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
      await p.mouse.down();
      release();
      await picture.locator('img').evaluate(img => img.decode(), null, { timeout: 5000 });
      await p.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const during = await near.boundingBox();
      await shot(p, 'pressed-photo');
      const press = await p.evaluate(() => { const r = window.__chipPress; r.stop(); delete r.stop; return r; });
      await p.mouse.up();
      assert.ok(press.samples > 0, 'no change of the picture was sampled while pressed');
      assert.ok(press.boxChange < 2, 'the picture resized by ' + press.boxChange + ' px during the press');
      assert.ok(press.nearMoved < 2, 'Preview moved ' + press.nearMoved + ' px under the pressed pointer as the picture loaded');
      assert.ok(Math.abs(before.y - during.y) < 2, 'Preview moved under the pointer from ' + before.y + ' to ' + during.y);
      await viewer(p, 'near.md').locator('strong', { hasText: 'original' }).waitFor({ timeout: 5000 });
      await p.keyboard.press('Escape');
      await viewer(p, 'near.md').waitFor({ state: 'hidden' });
      await picture.locator('img').evaluate(img => {
        if (getComputedStyle(img).position === 'absolute') throw Error('picture never left its placeholder');
      });
      const after = await picture.boundingBox();
      assert.ok(phone ? after.height > press.boxStart : after.height < press.boxStart, 'the picture must acquire its final shape after release');
      // The timeline follows its bottom from a ResizeObserver, which runs with
      // the next frame, before it is painted: measure what a frame shows.
      await p.getByRole('log', { name: 'Messages' }).evaluate(async log => {
        await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
        const el = log.parentElement;
        if (el.scrollHeight - el.clientHeight - el.scrollTop > 2) throw Error('lost bottom after release');
      });
    }
    assert.deepEqual(errors, []);
  } finally { await ctx.close(); }
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.AGENTNET_CHROMIUM });
  const times = { open: [], retry: [] };
  try {
    await check(browser, true, times);
    await check(browser, false, times);
  } finally { await browser.close(); }
  for (const [what, list] of Object.entries(times)) for (const ms of list) assert.ok(ms < BOUND, what + ' feedback ' + ms + ' ms (bound ' + BOUND + ')');
  console.log('times', JSON.stringify(times));
  console.log('file chip text preview rendered PASS');
})().catch(e => { console.error(e); process.exit(1); });
