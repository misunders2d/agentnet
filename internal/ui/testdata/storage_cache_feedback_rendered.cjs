// Exercise the real Storage pane, including its scroll container and modal.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(process.env.AGENTNET_PLAYWRIGHT);

async function onScreen(locator) {
  await locator.waitFor();
  const sample = await locator.evaluate(element => new Promise(resolve => {
    const observer = new IntersectionObserver(([entry]) => {
      observer.disconnect();
      resolve({ ratio: entry.intersectionRatio, top: entry.boundingClientRect.top, at: performance.now() });
    });
    observer.observe(element);
  }));
  assert.ok(sample.ratio >= 0.99, `expected ${await locator.innerText()} in view, got ${JSON.stringify(sample)}`);
  return sample.at;
}

async function check(page, touch) {
  const errors = [];
  page.on('pageerror', error => errors.push(String(error)));
  const button = (name, scope = page) => scope.getByRole('button', { name, exact: true });
  const press = async locator => {
    await locator.evaluate(element => {
      window.cacheFeedbackInput = null;
      element.addEventListener('click', event => {
        window.cacheFeedbackInput = { trusted: event.isTrusted, at: performance.now() };
      }, { once: true });
    });
    if (touch) await locator.tap();
    else await locator.click();
    const input = await page.evaluate(() => window.cacheFeedbackInput);
    assert.equal(input.trusted, true);
    return input.at;
  };

  const first = { id: '1'.repeat(32), size: 1024, sha256: '2'.repeat(64) };
  const second = { id: '3'.repeat(32), size: 2048, sha256: '4'.repeat(64) };
  const count = (...files) => ({ files: files.length, bytes: files.reduce((total, file) => total + file.size, 0) });
  let cached = [first, second];
  const clears = [];
  let completeFirst;
  const held = new Promise(resolve => { completeFirst = resolve; });
  if (process.env.AGENTNET_LATENCY_ASSETS) {
    await page.route('**/assets/skins/comic/**', async route => {
      const asset = new URL(route.request().url()).pathname.split('/assets/skins/comic/')[1];
      const file = path.join(process.env.AGENTNET_LATENCY_ASSETS, asset);
      if (!fs.existsSync(file)) return route.continue();
      await route.fulfill({ path: file, contentType: asset.endsWith('.mjs') ? 'text/javascript' : undefined });
    });
  }
  await page.route('**/api/storage', route => route.fulfill({ json: {
    local: { scope: 'daemon', complete: true, known: count(...cached), areas: [] },
    remote: { status: 'unsupported' },
  } }));
  await page.route('**/api/storage/attachments', route => route.fulfill({ json: {
    can_admin: true, configured: true, connected: true, state: 'connected',
    local: count(first, second), remote: count(), pending: count(first, second), remote_only_files: 0,
    migration: { running: false, files: 0, bytes: 0, total_files: 0, total_bytes: 0 },
  } }));
  await page.route('**/api/storage/cache', async route => {
    if (route.request().method() === 'GET') {
      await route.fulfill({ json: { files: cached, usage: count(...cached) } });
      return;
    }
    const body = route.request().postDataJSON();
    clears.push(body);
    if (body.selection[0].id === first.id) {
      await held;
      cached = [second];
      await route.fulfill({ json: { removed: count(first), retained: count() } });
    } else {
      await route.fulfill({ json: { removed: count(), retained: count(second) } });
    }
  });

  try {
    await page.goto(process.argv[2]);
    const nav = page.getByRole('navigation', { name: 'Main', exact: true });
    await press(button(touch ? 'You' : 'Settings', nav));
    await press(button('Storage'));
    await button('Move existing attachments…').waitFor();
    const dialog = page.getByRole('dialog', { name: 'Clear this received cache?' });
    const review = async () => {
      const open = button('Free up space…');
      // A phone user can stop scrolling as soon as the action enters view.
      if (touch) await open.evaluate(el => el.scrollIntoView({ block: 'end', behavior: 'instant' }));
      await press(open);
    };
    const verify = () => press(button('Verify and clear cache', dialog));
    const stop = button('Stop after this file', dialog);
    const stopping = button('Stopping after this file…', dialog);
    const result = page.getByText('1 file cleared. Stopped before the next file.', { exact: true });
    const anyResult = page.getByText(/^\d+ files? cleared\./);

    await review();
    const [startAt] = await Promise.all([
      verify(),
      page.waitForRequest(request => new URL(request.url()).pathname === '/api/storage/cache' && request.method() === 'POST'),
    ]);
    const startMs = await onScreen(stop) - startAt;
    assert.ok(startMs < 1100, 'immediate verification feedback while the first clear is held');
    assert.equal(await anyResult.count(), 0, 'verification is still pending');
    const stopAt = await press(stop);
    const stopMs = await onScreen(stopping) - stopAt;
    assert.ok(stopMs < 1100, 'immediate stop feedback while the first clear is held');
    assert.equal(await stopping.isDisabled(), true);
    assert.equal(await anyResult.count(), 0, 'no success while the clear is held');
    assert.deepEqual(clears, [{ selection: [first], confirm: true }]);

    completeFirst();
    await dialog.waitFor({ state: 'hidden' });
    await onScreen(result);
    assert.deepEqual(clears, [{ selection: [first], confirm: true }], 'Stop prevents the next clear');

    await review();
    await verify();
    await dialog.waitFor({ state: 'hidden' });
    await onScreen(page.getByText('0 files cleared. 1 file kept because another copy could not be verified.', { exact: true }));
    assert.deepEqual(clears, [{ selection: [first], confirm: true }, { selection: [second], confirm: true }]);
    assert.deepEqual(errors, []);
    return { startMs: Math.round(startMs), stopMs: Math.round(stopMs) };
  } finally {
    completeFirst();
  }
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.AGENTNET_CHROMIUM || '/usr/bin/chromium', headless: true, args: ['--no-sandbox'] });
  try {
    for (const [width, height] of [[1440, 960], [390, 844], [320, 592]]) {
      const touch = width < 700;
      const page = await browser.newPage({ viewport: { width, height }, hasTouch: touch });
      page.setDefaultTimeout(5000);
      try {
        const { startMs, stopMs } = await check(page, touch);
        console.log(`PASS ${width}x${height} trusted ${touch ? 'tap' : 'click'}: verify ${startMs} ms, stop ${stopMs} ms, visible stop and retained results`);
      } finally {
        await page.close();
      }
    }
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
