// Play reads the file, then waits for the host to finish preparing bundled
// Linux players off the page’s thread. Close during
// that wait must end the attempt: when the promise settles later, nothing may
// mount, play or touch a newer attempt (filechip_text_rendered_test.go).
// The promise and play() are stand-ins, the file is synthetic silence, and
// nothing sounds. Phone 390 px, then 1440 px.
const assert = require('node:assert/strict');
const { chromium } = require(process.env.AGENTNET_PLAYWRIGHT);
const BOUND = 1100, name = 'silent.wav';

async function check(browser, width) {
  const ctx = await browser.newContext({ viewport: { width, height: 844 } });
  try {
    const p = await ctx.newPage(), errors = [];
    p.setDefaultTimeout(5000);
    p.on('pageerror', e => errors.push(String(e)));
    let reads = 0;
    p.on('requestfinished', r => { if (/\/api\/files\/chip-track\/0\?/.test(r.url())) reads++; });
    await p.addInitScript(() => {
      const w = window.__wait = { calls: [], shared: null, plays: 0, made: [], revoked: [] };
      window.__agentnetBundledMediaReady = () => {
        const call = {};
        call.promise = w.shared || new Promise((resolve, reject) => { call.resolve = resolve; call.reject = reject; });
        w.calls.push(call);
        return call.promise;
      };
      HTMLMediaElement.prototype.play = function () { w.plays++; return Promise.resolve(); };
      const make = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL);
      URL.createObjectURL = b => { const u = make(b); if (/^audio\//.test(b.type)) w.made.push(u); return u; };
      URL.revokeObjectURL = u => { w.revoked.push(u); revoke(u); };
    });
    await p.goto(process.argv[2]);
    await p.waitForFunction(() => typeof window.agentnet?.waitForMediaPlayback === 'function');
    // The loader must capture the native bridge. The skin only sees its host.
    await p.evaluate(() => { delete window.__agentnetBundledMediaReady; });
    await p.getByRole('button', { name: /^Bob/ }).first().click();
    const card = p.getByRole('group', { name: 'Audio ' + name, exact: true });
    const play = card.getByRole('button', { name: 'Play audio ' + name, exact: true });
    const close = card.getByRole('button', { name: 'Close audio ' + name, exact: true });
    const state = async () => ({
      ...await p.evaluate(() => ({ plays: __wait.plays, made: __wait.made.length, live: __wait.made.filter(u => !__wait.revoked.includes(u)).length })),
      players: await card.locator('audio').count(), busy: await play.count() ? await play.getAttribute('aria-busy') : 'no Play',
      close: await close.count(), notes: await card.getByRole('status').allTextContents(),
    });
    const idle = done => ({ plays: done, made: done, live: 0, players: 0, busy: null, close: 0, notes: [] });
    const loading = done => ({ ...idle(done), busy: 'true', close: 1, notes: ['Loading audio…'] });
    const playing = done => ({ plays: done, made: done, live: 1, players: 1, busy: 'no Play', close: 1, notes: [] });
    // Everything a settled promise can start has run and been painted.
    const settled = () => p.evaluate(async () => {
      await new Promise(r => setTimeout(r, 100));
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    });
    // One Play tap, its file read, and its wait on the promise.
    const start = async () => {
      const calls = await p.evaluate(() => __wait.calls.length), before = reads;
      await play.click();
      await p.waitForFunction(n => __wait.calls.length === n, calls + 1);
      assert.equal(reads, before + 1, 'the wait follows one finished read');
      return calls;
    };
    // Close, timed in the page from the tap to the frame that shows it.
    const cancel = async () => {
      await close.evaluate(button => {
        const root = button.closest('[role="group"]');
        window.__closed = null;
        button.addEventListener('click', e => {
          const look = () => {
            if (!root.querySelector('[aria-busy], [role="status"], [aria-label^="Close audio"]')) window.__closed = performance.now() - e.timeStamp;
            else requestAnimationFrame(look);
          };
          requestAnimationFrame(look);
        }, { capture: true, once: true });
      });
      await close.click();
      const ms = await (await p.waitForFunction(() => window.__closed)).jsonValue();
      assert(ms < BOUND, 'Close answered in ' + ms + ' ms');
      return Math.round(ms);
    };
    await play.waitFor();
    const closeMs = [];
    let done = 0;
    for (const settle of ['resolve', 'reject']) {
      // 1. Closed during the wait: idle at once, and still idle after it settles.
      const first = await start();
      assert.deepEqual(await state(), loading(done), 'Play waits for the players');
      closeMs.push(await cancel());
      assert.deepEqual(await state(), idle(done), 'Close is idle while the promise is still held');
      await p.evaluate(([n, how]) => __wait.calls[n][how](Error('late')), [first, settle]);
      await settled();
      assert.deepEqual(await state(), idle(done), 'a late ' + settle + ' changes nothing');

      // 2. A newer attempt: the older promise settles first and leaves it waiting.
      const old = await start();
      closeMs.push(await cancel());
      const next = await start();
      await p.evaluate(([n, how]) => __wait.calls[n][how](Error('late')), [old, settle]);
      await settled();
      assert.deepEqual(await state(), loading(done), 'a late ' + settle + ' leaves the newer attempt waiting');
      await p.evaluate(n => __wait.calls[n].resolve(), next);
      await card.locator('audio').waitFor();
      await settled();
      assert.deepEqual(await state(), playing(++done), 'the newer attempt plays once');
      await cancel();
      assert.deepEqual(await state(), idle(done), 'Close releases the player');
    }
    // 3. The app hands every attempt the same promise: both settle together.
    await p.evaluate(() => { __wait.shared = new Promise(r => { __wait.release = r; }); });
    await start();
    closeMs.push(await cancel());
    await start();
    await p.evaluate(() => __wait.release());
    await card.locator('audio').waitFor();
    await settled();
    assert.deepEqual(await state(), playing(++done), 'one shared promise starts only the newer attempt');
    await cancel();
    assert.deepEqual(await state(), idle(done));
    assert.deepEqual(errors, []);
    return { width, closeMs, attempts: await p.evaluate(() => __wait.calls.length), reads, plays: done };
  } finally { await ctx.close(); }
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.AGENTNET_CHROMIUM });
  const results = [];
  try { for (const width of [390, 1440]) results.push(await check(browser, width)); }
  finally { await browser.close(); }
  console.log(JSON.stringify(results));
  console.log('play prepare cancel rendered PASS');
})().catch(e => { console.error(e); process.exit(1); });
