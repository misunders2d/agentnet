const assert = require('node:assert/strict');
const { chromium } = require(process.env.AGENTNET_PLAYWRIGHT);

async function check(browser, skin, phone) {
  const url = new URL(process.argv[2]);
  url.searchParams.set('skin', skin);
  const ctx = await browser.newContext({
    viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    hasTouch: phone,
  });
  try {
    const page = await ctx.newPage();
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(url.href);
    const jpeg = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 1000;
      canvas.height = 2000;
      const context = canvas.getContext('2d');
      context.fillStyle = 'rgb(180, 180, 180)';
      context.fillRect(0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/jpeg').split(',')[1];
    });
    await page.route('**/api/files/picture-message/5?dir=in', route => route.fulfill({
      contentType: 'application/octet-stream', body: Buffer.from(jpeg, 'base64'),
    }));
    await page.getByRole('button', { name: /^Bob/ }).first().click();
    const preview = page.getByRole('button', { name: 'Open picture wide.png', exact: true });
    await preview.scrollIntoViewIfNeeded();
    await preview.locator('img').waitFor();
    await preview.click();
    const first = page.getByRole('dialog', { name: 'wide.png', exact: true });
    const copy = dialog => dialog.getByRole('button', { name: 'Copy image', exact: true });
    await copy(first).waitFor();
    assert(await copy(first).isEnabled());
    assert((await copy(first).boundingBox()).height >= 44);

    const click = button => phone ? button.tap() : button.click();
    const start = Date.now();
    await click(copy(first));
    await first.getByRole('status').filter({ hasText: /^Copied$/ }).waitFor().catch(async error => {
      console.error(skin, phone ? 390 : 1440, await first.ariaSnapshot());
      throw error;
    });
    const confirmed = Date.now() - start;
    const readClipboard = async () => {
      await ctx.grantPermissions(['clipboard-read']);
      try {
        return await page.evaluate(async () => {
          const [item] = await navigator.clipboard.read();
          const png = await item.getType('image/png');
          const bitmap = await createImageBitmap(png);
          const canvas = new OffscreenCanvas(1, 1);
          const g = canvas.getContext('2d');
          g.drawImage(bitmap, 0, 0);
          const result = [bitmap.width, bitmap.height, [...g.getImageData(0, 0, 1, 1).data]];
          bitmap.close();
          return result;
        });
      } finally {
        await ctx.clearPermissions();
      }
    };
    assert.deepEqual(await readClipboard(), [2400, 1600, [80, 0, 0, 255]]);
    await copy(first).filter({ hasText: /^Copy image$/ }).waitFor();

    // Hold and refuse a trusted write, then retry on the next image. A late
    // result belongs to the image that was selected when the person clicked.
    await page.evaluate(() => {
      window.realImageWrite = navigator.clipboard.write.bind(navigator.clipboard);
      window.imageWrites = 0;
      navigator.clipboard.write = () => {
        window.imageWrites++;
        return new Promise((_, reject) => {
          window.refuseImageWrite = () => reject(new DOMException('Clipboard refused', 'NotAllowedError'));
        });
      };
    });
    const pendingAt = Date.now();
    await click(copy(first));
    await first.getByRole('status').filter({ hasText: 'Copying image…' }).waitFor();
    const pending = Date.now() - pendingAt;
    assert(pending < 1100, 'local feedback must arrive under 1100 ms');
    assert(await copy(first).isDisabled());
    const { x, y, width, height } = await copy(first).boundingBox();
    if (phone) await page.touchscreen.tap(x + width / 2, y + height / 2);
    else await page.mouse.click(x + width / 2, y + height / 2);
    assert.equal(await page.evaluate(() => window.imageWrites), 1);
    await click(first.getByRole('button', { name: 'Next image' }));
    const second = page.getByRole('dialog', { name: 'tall.png', exact: true });
    await second.getByRole('img', { name: 'tall.png', exact: true }).evaluate(image => image.decode());
    assert.equal(await second.getByText('Copying…', { exact: true }).count(), 0);
    await page.evaluate(() => window.refuseImageWrite());
    await click(second.getByRole('button', { name: 'Previous image' }));
    await first.getByRole('alert').filter({ hasText: 'Couldn’t copy this image.' }).waitFor();
    await click(first.getByRole('button', { name: 'Next image' }));
    assert.equal(await second.getByText('Couldn’t copy this image.', { exact: false }).count(), 0);
    await page.evaluate(() => { navigator.clipboard.write = window.realImageWrite; });
    await click(copy(second));
    await second.getByRole('status').filter({ hasText: /^Copied$/ }).waitFor();
    assert.deepEqual(await readClipboard(), [1000, 2000, [180, 180, 180, 255]]);
    assert.deepEqual(errors, []);
    console.log(`${skin} ${phone ? 390 : 1440}px: PNG pixels verified, held write feedback ${pending} ms, real confirmation ${confirmed} ms, refusal and retry passed`);
  } finally {
    await ctx.close();
  }
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.AGENTNET_CHROMIUM || undefined });
  try {
    for (const skin of ['comic', 'office']) {
      for (const phone of [false, true]) await check(browser, skin, phone);
    }
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
