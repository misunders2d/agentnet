// Opens every screen of every theme and measures it with theme_audit.js: each
// place in the app, then everything one press away from it, in light and dark,
// on a desktop window and a phone. Run by TestThemeScreens; by hand:
//   node theme_check.cjs [skin,skin] [light,dark] [desktop,phone]
// AGENTNET_THEME_DESKTOP=webkit opens the desktop window in WebKit, the desktop
// app's engine on Linux and macOS; a phone is always Chromium, Android's.
// AGENTNET_THEME_SHOTS=DIR also saves a picture of every screen to look at.
const fs = require('node:fs'), path = require('node:path');
const { start } = require('./theme_world.cjs');
const { chromium, webkit } = require(process.env.AGENTNET_PLAYWRIGHT || 'playwright-core');
const list = (i, all) => process.argv[i] ? process.argv[i].split(',') : all;
const extra = (process.env.AGENTNET_THEME_SKINS || '').split(',').filter(Boolean).map(s => s.split('=')[0]);
const skins = list(2, ['office', 'comic', ...extra]), themes = list(3, ['light', 'dark']), sizes = list(4, ['desktop', 'phone']);
const only = process.env.AGENTNET_THEME_ONLY && new RegExp(process.env.AGENTNET_THEME_ONLY), shots = process.env.AGENTNET_THEME_SHOTS;
// [where to start, what to press to get there]; ^words scrolls the chat to the
// middle of the run of messages that start so, its first one out of view.
const places = [
  ['list'], ['group'], ['dm'], ['empty'], ['visits'], ['reading', '^Brin'], ['reading', '^Phone'], ['reading', '^Agent'], ['list', 'Outbox'], ['list', 'Outbox', 'Edit schedule'], ['list', 'Outbox', 'View schedule'], ['list', 'Agents'], ['list', 'Requests'], ['list', 'Settings'],
  ...['Appearance', 'Notifications', 'Permissions', 'Your devices', 'Coding agents', 'Workspaces', 'Storage', 'People lists', 'About'].map(s => ['list', 'Settings', s]),
];
// A screen has settled when nothing in it changed for a moment: a busy machine
// takes longer to draw than a fixed wait allows.
const settled = page => page.evaluate(() => new Promise(done => {
  const root = document.querySelector('#skin').shadowRoot, quiet = 260, end = performance.now() + 5000; let last = performance.now();
  const seen = new MutationObserver(() => { last = performance.now(); }); seen.observe(root, { subtree: true, childList: true, attributes: true, characterData: true });
  const look = () => { const now = performance.now(); if (now - last >= quiet || now > end) { seen.disconnect(); done(); } else setTimeout(look, 30); }; setTimeout(look, quiet);
}));

(async () => {
  const world = await start({ fixedTime: Date.now() });
  const desktop = process.env.AGENTNET_THEME_DESKTOP === 'webkit', browsers = {};
  for (const size of sizes) browsers[size] = size === 'desktop' && desktop ? await webkit.launch() : await chromium.launch(process.env.AGENTNET_CHROMIUM ? { executablePath: process.env.AGENTNET_CHROMIUM } : {});
  const found = new Map(), missing = new Set(); let screens = 0;
  if (shots) fs.mkdirSync(shots, { recursive: true });

  // Everything on screen that can be pressed, by its name.
  const names = (page, chat) => page.evaluate(chat => {
    const root = document.querySelector('#skin').shadowRoot, out = [];
    for (const el of root.querySelectorAll('button,[role=tab],[role^=menuitem],[role=switch],summary')) {
      const r = el.getBoundingClientRect(); if (!r.width || chat && el.closest('[data-part=list],nav') || el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
      const x = r.left + r.width / 2, y = r.top + r.height / 2, hit = root.elementFromPoint(x, y); if (!hit || !(el.contains(hit) || hit.contains(el))) continue;
      out.push((el.getAttribute('aria-label') || el.textContent).replace(/\d+:\d\d [AP]M/g, '').replace(/\s+/g, ' ').trim());
    }
    return [...new Set(out)];
  }, chat);
  const press = async (page, name, touch) => {
    const find = () => page.evaluate(name => {
      const root = document.querySelector('#skin').shadowRoot, says = el => (el.getAttribute('aria-label') || el.textContent).replace(/\d+:\d\d [AP]M/g, '').replace(/\s+/g, ' ').trim();
      const all = [...root.querySelectorAll('button,[role=tab],[role^=menuitem],[role=switch],summary,a[href]')].filter(el => el.getBoundingClientRect().width);
      const el = all.find(el => says(el) === name) || all.find(el => says(el).startsWith(name)); if (!el) return null;
      el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect(); if (r.width < 4) { el.focus(); return 'key'; } return [r.left + r.width / 2, r.top + r.height / 2];
    }, name);
    let at = await find(); for (let i = 0; !at && i < 50; i++) { await page.waitForTimeout(100); at = await find(); }
    if (!at) return false;
    if (at === 'key') await page.keyboard.press('Enter'); // a button only the keyboard and a screen reader reach
    else if (touch) await page.touchscreen.tap(...at); else await page.mouse.click(...at);
    await settled(page); return true;
  };

  const jobs = [];
  for (const size of sizes) for (const skin of skins) for (const theme of themes) for (const place of places) jobs.push({ size, skin, theme, place });
  const work = async () => {
    for (let job; (job = jobs.shift());) {
      const { size, skin, theme, place, name } = job, touch = size === 'phone', at = [...place, name].filter(Boolean).join(' › ');
      if (only && !only.test(at) && name) continue;
      const context = await browsers[size].newContext({ viewport: touch ? { width: 390, height: 844 } : { width: 1280, height: 860 }, hasTouch: touch, isMobile: touch, reducedMotion: 'reduce', serviceWorkers: 'block' });
      try {
        const page = await context.newPage(), errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('dialog', d => d.dismiss());
        await world.open(page, `/?skin=${skin}&theme=${theme}&open=${place[0]}`); await page.waitForFunction('window.ready'); await settled(page);
        let there = true, before = [];
        const middle = words => page.evaluate(words => {
          const rows = [...document.querySelector('#skin').shadowRoot.querySelectorAll('[data-part=bubble]')].filter(el => el.textContent.trim().startsWith(words)), log = rows[0]?.closest('[role=log]')?.parentElement;
          if (rows.length < 3) return false; log.scrollTop += rows[1].getBoundingClientRect().top - log.getBoundingClientRect().top + 40; return true;
        }, words).then(async ok => { await settled(page); return ok; });
        for (const step of [...place.slice(1), ...(name ? [name] : [])]) { if (there && !name) before = before.concat(await names(page)); there = there && await (step[0] === '^' ? middle(step.slice(1)) : press(page, step, touch)); }
        if (!there) { missing.add(`${size} ${skin}: ${at}`); continue; }
        await page.mouse.move(0, 0).catch(() => {}); screens++;
        const findings = await page.evaluate(touch => audit({ touch }), touch);
        for (const e of errors) findings.push({ rule: 'error', what: e.slice(0, 200), value: '', need: '' });
        for (const f of findings) {
          const key = [f.rule, f.what, f.need].join('|'), had = found.get(key) || { ...f, seen: new Set(), at: new Set() };
          had.seen.add(`${skin} ${theme} ${size}`); had.at.add(at); if (typeof f.value === 'number' && f.value < had.value) had.value = f.value; found.set(key, had);
        }
        if (shots) await page.screenshot({ path: path.join(shots, `${skin}-${theme}-${size}-${at.replace(/[^\p{L}\p{N}]+/gu, '-').slice(0, 80)}.png`) });
        if (!name) for (const n of await names(page, place[0] !== 'list')) if (!before.includes(n)) jobs.push({ ...job, name: n });
      } catch (e) { missing.add(`${size} ${skin} ${theme}: ${at}: ${e.message.split('\n')[0]}`); } finally { await context.close(); }
    }
  };
  await Promise.all(Array.from({ length: Number(process.env.AGENTNET_THEME_PAGES || 6) }, work));
  const rows = [...found.values()].sort((a, b) => a.rule.localeCompare(b.rule) || b.at.size - a.at.size);
  for (const f of rows) console.log(`${f.rule} | ${f.what} | ${f.value} (needs ${f.need}) | ${f.seen.size}: ${[...f.seen].slice(0, 3).join(', ')} | ${[...f.at].slice(0, 2).join('; ')}${f.at.size > 2 ? ` +${f.at.size - 2}` : ''}`);
  for (const m of missing) console.log('not opened | ' + m);
  console.log(`${screens} screens, ${rows.length} findings`);
  for (const b of Object.values(browsers)) await b.close();
  world.server.close(); process.exit(rows.length || missing.size ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
