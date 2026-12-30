// MEL-975. Real skins on a fictional host. Hold writes to
// inspect the exact target and pending UI before rejecting the change.
const assert = require('node:assert/strict');
const { chromium } = require(process.env.AGENTNET_PLAYWRIGHT);
const { start } = require('./theme_world.cjs');

async function run(browser, origin, skin, touch, theme) {
  const width = touch ? 320 : 1100;
  const page = await browser.newPage({ viewport: { width, height: 780 }, hasTouch: touch, isMobile: touch });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(origin + '/?skin=' + skin + '&theme=' + theme + '&open=' + (touch ? 'dm' : 'group'));
  await page.waitForFunction(() => window.ready);
  const id = await page.evaluate(touch => {
    const chat = touch ? world.dm : world.group, m = chat.messages.findLast(m => m.dir === 'out');
    m.body = 'Stock list\n\n' + 'x'.repeat(500) + '\n\n' + '- SKU123\n'.repeat(300);
    world.writes = [];
    world.onMessageChange = (path, body) => new Promise((resolve, reject) => {
      world.writes.push({ path, body });
      world.refuse = () => reject(Error('Fictional refusal'));
    });
    world.change();
    return m.id;
  }, touch);
  const row = page.locator('[data-mid="' + id + '"]');
  const choose = async (target, name) => {
    if (touch) {
      await target.getByRole('button', { name: 'Message actions' }).press('Enter');
      await page.getByRole('dialog').getByRole('button', { name, exact: true }).tap();
    } else {
      await target.locator('[data-message-bubble]').click({ button: 'right' });
      await page.getByRole('menuitem', { name, exact: true }).click();
    }
  };
  const press = el => touch ? el.tap() : el.click();
  const writes = () => page.evaluate(() => world.writes);
  await row.getByText('Stock list', { exact: false }).first().waitFor();
  const dialog = page.getByRole('alertdialog');
  for (const action of ['Keep it', 'Delete']) {
    await choose(row, 'Delete…');
    await dialog.waitFor();
    await page.setViewportSize({ width, height: touch ? 320 : 280 });
    for (const control of [dialog.getByText('Delete this message?'), ...['Keep it', 'Delete'].map(name => dialog.getByRole('button', { name, exact: true }))]) {
      const r = await control.boundingBox();
      assert(r && r.x >= 0 && r.y >= 0 && r.x + r.width <= width && r.y + r.height <= page.viewportSize().height, skin + ' ' + width + ' ' + action + JSON.stringify(r));
    }
    await press(dialog.getByRole('button', { name: action, exact: true }));
    await dialog.waitFor({ state: 'detached' });
    await page.setViewportSize({ width, height: 780 });
    if (action === 'Keep it') assert.deepEqual(await writes(), []);
  }
  await row.getByText('Deleting message…', { exact: false }).waitFor();
  assert.deepEqual((await writes()).map(w => [w.path, w.body.id]), [['/api/message/delete', id]]);
  await page.evaluate(() => world.refuse());
  await row.getByText('Deleting message…', { exact: false }).waitFor({ state: 'detached' });
  const failure = row.locator('[data-message-change="failed"]');
  await failure.waitFor();
  assert.match(await failure.innerText(), /Deletion couldn’t be confirmed\. Fictional refusal/);
  await row.getByText('Stock list', { exact: false }).first().waitFor();
  assert.deepEqual(errors, []);
  await page.close();
  console.log('PASS', skin, theme, width);
}

(async () => {
  const world = await start(), browser = await chromium.launch({ executablePath: process.env.AGENTNET_CHROMIUM });
  try {
    const pulp = process.env.AGENTNET_THEME_SKINS?.split(',').some(s => s.startsWith('pulp='));
    for (const skin of ['comic', 'office', ...(pulp ? ['pulp'] : [])]) {
      for (const theme of ['light', 'dark']) {
        for (const touch of [false, true]) await run(browser, world.origin, skin, touch, theme);
      }
    }
  } finally { await browser.close(); world.server.close(); }
})().catch(e => { console.error(e.stack || e); process.exitCode = 1; });
