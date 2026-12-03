// MEL-845: received MP3 and WAV files play inline in each bundled skin
// (Comic, Office): Play gives feedback under 1100 ms, then the native
// <audio> controls (play/pause, scrubber, length) play the typed blob.
const assert = require('node:assert/strict');
const { chromium } = require(process.env.AGENTNET_PLAYWRIGHT);

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.AGENTNET_CHROMIUM || '/usr/bin/chromium',
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'] });
  try {
    for (const skin of ['comic', 'office']) {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      page.setDefaultTimeout(8000);
      const errors = [];
      page.on('pageerror', e => errors.push(String(e)));
      await page.addInitScript(s => { localStorage.setItem('agentnet.skin', s); }, skin);
      await page.goto(process.argv[2]);
      await page.getByRole('button', { name: /^Bob/ }).first().click();
      const active = await page.evaluate(() => [...(document.getElementById('skin')?.shadowRoot?.querySelectorAll('link[rel=stylesheet]') || [])]
        .filter(l => l.media !== 'not all').map(l => new URL(l.href).pathname.split('/')[3]).filter(Boolean).join(','));
      assert.equal(active, skin, 'skin under test is the active one');
      for (const [name, type] of [['tone.mp3', 'audio/mpeg'], ['tone.wav', 'audio/wav']]) {
        const card = page.getByRole('group', { name: 'Audio ' + name, exact: true });
        const play = card.getByRole('button', { name: 'Play audio ' + name, exact: true });
        await play.scrollIntoViewIfNeeded();
        assert.equal(await card.locator('audio').count(), 0, 'nothing loads before Play');
        const started = Date.now();
        await play.click();
        await card.getByRole('button', { name: 'Close audio ' + name, exact: true }).waitFor();
        const feedbackMs = Date.now() - started;
        assert(feedbackMs < 1100, skin + ' ' + name + ' Play feedback ' + feedbackMs + ' ms');
        const audio = card.locator('audio');
        await page.waitForFunction(a => a.currentTime > 0.2 && !a.paused, await audio.elementHandle());
        const state = await audio.evaluate(async a => ({ controls: a.controls, duration: a.duration, blob: a.src.startsWith('blob:'), type: (await (await fetch(a.src)).blob()).type }));
        assert.deepEqual([state.controls, state.blob, state.type], [true, true, type], skin + ' ' + name);
        assert(Number.isFinite(state.duration) && state.duration > 2.5 && state.duration < 3.5, skin + ' ' + name + ' length ' + state.duration);
        await audio.evaluate(a => a.pause());
        assert.equal(await audio.evaluate(a => a.paused), true);
        await card.getByRole('button', { name: 'Close audio ' + name, exact: true }).click();
        await play.waitFor();
        console.log(skin + ' ' + name + ': Play feedback ' + feedbackMs + ' ms, length ' + state.duration.toFixed(2) + ' s, ' + state.type);
      }
      assert.deepEqual(errors, []);
      await page.close();
    }
    console.log('inline audio rendered PASS');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
