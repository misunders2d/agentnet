// Recreate the discovery/replay split across midnight + the fixture's
// two-minute offset. No real clock or browser timers need to be changed.
const assert = require('node:assert/strict');
const { chromium } = require(process.env.AGENTNET_PLAYWRIGHT);
const { start } = require('./theme_world.cjs');

(async () => {
  const discoveredAt = new Date('2026-12-29T00:01:45Z');
  const replayedAt = new Date('2026-12-29T00:02:03Z');
  const world = await start({ fixedTime: discoveredAt });
  const unfixed = await start();
  const browser = await chromium.launch({ executablePath: process.env.AGENTNET_CHROMIUM });
  try {
    for (const [width, height] of [[1280, 860], [390, 844]]) {
      const touch = width === 390;
      const context = await browser.newContext({
        viewport: { width, height }, locale: 'en-US', timezoneId: 'UTC',
        hasTouch: touch, isMobile: touch,
      });
      try {
        const open = async (fixture, time) => {
          const page = await context.newPage();
          await page.clock.setFixedTime(time);
          await fixture.open(page, '/?skin=office&theme=light&open=list');
          const row = page.locator('[data-part=chat-row]').filter({ hasText: 'Brin Okafor' }).first();
          await row.waitFor();
          const name = (await row.textContent()).replace(/\d+:\d\d [AP]M/g, '').replace(/\s+/g, ' ').trim();
          return { page, row, name };
        };
        const discovered = await open(world, discoveredAt);
        await discovered.page.close();
        const unfixedReplay = await open(unfixed, replayedAt);
        assert.equal(discovered.name, 'BOBrin OkaforMonNeeds attentionSure');
        assert.equal(unfixedReplay.name, 'BOBrin OkaforNeeds attentionSure');
        await unfixedReplay.page.close();
        const replayed = await open(world, replayedAt);
        assert.equal(replayed.name, discovered.name);
        assert.equal(await replayed.page.evaluate(() => Date.now()), +discoveredAt);
        await replayed.page.evaluate(() => new Promise(resolve => setTimeout(resolve, 10)));
        await replayed.row.click();
        await replayed.page.locator('[data-message-bubble]').first().waitFor();
        console.log(`Office light ${width}: unchanged discovery name, row opened, timer fired`);
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
    world.server.close();
    unfixed.server.close();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
