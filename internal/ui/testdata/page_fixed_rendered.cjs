// The page itself never scrolls (core.css): each skin scrolls inside its own
// panes. A visually hidden control inside a scrolling pane once hung from the
// page instead of the pane, made the page taller than the window, and
// focusing it scrolled the whole app up (half-blank Settings → Appearance).
//   node page_fixed_rendered.cjs DAEMON_URL_WITH_TOKEN
const path = require('path'), assert = require('node:assert/strict');
const playwright = require(process.env.AGENTNET_PLAYWRIGHT || 'playwright-core');
const engine = process.env.AGENTNET_INTERACTION_ENGINE || 'chromium';
const [target] = process.argv.slice(2);
const shots = process.env.AGENTNET_SCREENSHOTS;

(async () => {
  const browser = await playwright[engine].launch({ headless: true, executablePath: engine === 'chromium' ? process.env.AGENTNET_CHROMIUM || '/usr/bin/chromium' : undefined });
  const problems = [];
  const run = async (skin, width, height, native, scheme = 'dark') => {
    const tag = [skin, width, native ? 'app' : 'browser', scheme].join('-');
    const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: scheme });
    await ctx.addInitScript(([id, app]) => {
      localStorage.setItem('agentnet.skin', id);
      if (app) globalThis.__agentnetNativeSkinFolder = async () => null; // the desktop app's own folder picker
    }, [skin, native]);
    await ctx.route(/^https:\/\/(api|raw)\.github/, (r) => r.abort());
    const page = await ctx.newPage();
    await page.goto(target);
    await page.getByRole('heading', { name: 'Chats' }).first().waitFor({ timeout: 20000 });
    // Every box from the page down to the skin's own root: none may be
    // taller than it shows, and none may have moved.
    const still = async (where) => {
      const bad = await page.evaluate(() => {
        const host = document.getElementById('skin'), root = host.shadowRoot && host.shadowRoot.querySelector('.an-root');
        return [['html', document.documentElement], ['body', document.body], ['skin', host], ['root', root]].filter(([, e]) => e)
          .filter(([, e]) => e.scrollTop !== 0 || e.scrollHeight > e.clientHeight + 1)
          .map(([n, e]) => n + ' ' + e.scrollHeight + '/' + e.clientHeight + ' at ' + e.scrollTop);
      });
      if (bad.length) problems.push(tag + ' ' + where + ': ' + bad.join(', '));
    };
    // Chromium and WebKit scroll a focused control's ancestors into view.
    const focusAll = async (where) => {
      const seen = await page.evaluate(() => {
        const host = document.getElementById('skin'), root = host.shadowRoot.querySelector('.an-root'), boxes = [document.documentElement, document.body, host, root].filter(Boolean);
        const list = [...host.shadowRoot.querySelectorAll('input, button, [tabindex]')].filter((e) => !e.disabled && !e.closest('[inert]')), moved = [];
        // After each one: a later focus can scroll the page back.
        for (const e of list) {
          e.focus();
          if (boxes.some((b) => b.scrollTop !== 0)) { moved.push((e.getAttribute('aria-label') || e.innerText || e.type || e.tagName).slice(0, 40)); for (const b of boxes) b.scrollTop = 0; }
        }
        return { count: list.length, moved };
      });
      assert(seen.count > 0, tag + ' ' + where + ': nothing to focus');
      if (seen.moved.length) problems.push(tag + ' ' + where + ': page moved by ' + seen.moved.join(', '));
      await still(where + ' after focus');
    };
    const nav = page.getByRole('navigation', { name: 'Main' });
    for (const name of [/^Agents/, /^(Requests|OKs)/, /^Chats/]) {
      const b = nav.getByRole('button', { name });
      if (!await b.count()) continue;
      await b.first().click(); await page.waitForTimeout(350); await still(String(name)); await focusAll(String(name));
    }
    await nav.getByRole('button', { name: /^(Settings|You)$/ }).click();
    const rows = page.locator('#skin [data-part="settings-row"]');
    await rows.first().waitFor();
    const count = await rows.count();
    for (let i = 0; i < count; i++) {
      const name = (await rows.nth(i).innerText()).split('\n')[0];
      await rows.nth(i).click(); await page.waitForTimeout(350);
      if (name === 'Appearance') {
        const folder = page.getByText('Import a skin folder', { exact: true });
        await folder.waitFor();
        // Import and Remove are different things: only Remove is a warning.
        const look = (l) => l.evaluate((e) => { const c = getComputedStyle(e); return { color: c.color, background: c.backgroundColor, radius: c.borderRadius, border: c.border, shadow: c.boxShadow, height: e.offsetHeight }; });
        const a = await look(page.getByText('Import skin files', { exact: true })), b = await look(folder);
        if (JSON.stringify(a) !== JSON.stringify(b)) problems.push(tag + ' import buttons differ: ' + JSON.stringify([a, b]));
      }
      await still(name); await focusAll(name);
      if (shots && name === 'Appearance') await page.screenshot({ path: path.join(shots, 'page-fixed-' + tag + '.png') });
      if (width < 1024) { await page.getByRole('button', { name: /^(Back|Settings)/ }).first().click(); await rows.first().waitFor(); }
    }
    await ctx.close();
    return count;
  };
  try {
    const counts = await Promise.all([['comic', 1440, 900, false, 'light'], ['office', 1252, 758, true, 'light'], ['office', 1252, 758, true], ['office', 390, 844, false], ['comic', 390, 844, true]].map((a) => run(...a)));
    assert(counts.every((n) => n >= 5), 'every Settings section opened: ' + counts);
    assert.deepEqual(problems, []);
    console.log('PAGE FIXED PASS ' + counts.join(' '));
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
