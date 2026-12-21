// Outbox journeys that do not go to plan, with real clicks in both built-in
// skins: a chat that hangs, fails or is gone, a deleted, file-only or offline
// reminder, and a list that cannot be read. Every one must end in content or a
// true final state, never lose words, and never take the screen back late.
const assert = require('node:assert/strict'), path = require('node:path');
const {server, settle, chromium, evidence, ids, id} = require('./outbox_rendered.cjs');
const gone = id(702), files = id(703), offline = id(704), marked = id(705), titled = id(701);
const LOCAL_FEEDBACK_MS = 1100; // owner's bound for local feedback, AGENTS.md

// Runs in the page before Comic mounts.
function prepare({gone, files, offline, marked, titled, group}) {
  const o = fixture.overview, message = (mid, extra) => ({id:mid, lid:mid, dir:'in', from:'briar/desktop', kind:'message', body:'', at:'2026-10-20T09:00:00Z', state:'stored', actions:[], unread:true, ...extra});
  fixture.group.messages.push(message(gone, {deleted:true}), message(files, {attachments:[{name:'plan.pdf', size:3}]}), message(offline, {body:'Read after reconnecting'}), message(titled, {body:'Reminder 00'}));
  const base = o.reminders[5]; let ago = 0; // newest first, in this order
  const past = (mid, title, extra) => ({...base, message:mid, conv:group, title, state:'done', overdue:false, ended:new Date(Date.now() - 60000 * ++ago).toISOString(), ...extra});
  o.reminders = o.reminders.slice(0, 4).filter(r => ![gone, files, offline].includes(r.message)).map(r => ({...r, conv:group}));
  o.reminder_history = [past(gone, ''), past(files, ''), past(offline, 'Read after reconnecting'), past(marked, 'Words that must not show', {deleted:true, state:'cancelled'})];
  fixture.acts = () => fixture.requests.filter(r => r.path === '/api/act').length;
  fixture.held = [];
  // hold(path) keeps matching reads waiting; release answers them.
  fixture.hold = match => { fixture.intercept = p => p.startsWith(match) ? new Promise(resolve => fixture.held.push(resolve)) : undefined; };
  fixture.fail = (match, text, status) => { fixture.intercept = p => { if (p.startsWith(match)) throw Object.assign(Error(text), status ? {status} : {}); }; };
  fixture.release = () => { fixture.intercept = undefined; for (const go of fixture.held.splice(0)) go(); };
}

(async () => {
  let browser; const failures = [], results = [];
  try {
    await new Promise(r => server.listen(0, '127.0.0.1', r)); const origin = 'http://127.0.0.1:' + server.address().port;
    browser = await chromium.launch({headless:true, executablePath:process.env.AGENTNET_CHROMIUM || '/usr/bin/chromium'});
    const run = async (name, skin, theme, width, body) => {
      const label = [name, skin, theme, width].join(' ');
      const context = await browser.newContext({viewport:{width, height:900}, colorScheme:theme, timezoneId:'Europe/Kyiv', locale:'en-US', reducedMotion:'reduce', hasTouch:width < 1024});
      const page = await context.newPage(), errors = []; page.setDefaultTimeout(8000); page.on('pageerror', e => errors.push(e.stack));
      try {
        await context.route('**/*', r => new URL(r.request().url()).origin === origin ? r.continue() : r.abort());
        await page.addInitScript(([source, arg, key, theme]) => { localStorage.setItem(key, theme); window.prepare = () => Function('return ' + source)()(arg); },
          [prepare.toString(), {gone, files, offline, marked, titled, group:ids.group}, (skin === 'comic' ? 'agentnet' : skin) + '.theme', theme]);
        await page.goto(origin + '/?skin=' + skin); await page.waitForFunction(() => window.ready);
        const t = {page, width, wide:width >= 1024};
        t.outbox = page.getByRole('region', {name:'Outbox', exact:true});
        t.tab = section => t.outbox.getByRole('navigation', {name:'Outbox', exact:true}).getByRole('button', {name:new RegExp('^' + section)});
        t.open = async section => {
          const button = page.getByRole('button', {name:/^Outbox\b/});
          // On a phone the chat covers the list, also while it still slides in.
          if (!t.wide && await page.locator('[data-card]').count()) await page.getByRole('button', {name:'Back to chats', exact:true}).click();
          await button.click(); await t.tab(section).click(); assert.equal(await t.tab(section).getAttribute('aria-current'), 'page'); await settle(page);
        };
        t.draft = text => t.outbox.getByRole('region', {name:'Drafts', exact:true}).getByRole('listitem').filter({hasText:text}).getByRole('button');
        t.saved = page.getByRole('region', {name:'Your saved draft', exact:true});
        t.opening = page.locator('section[aria-label^="Opening"]');
        t.retry = page.getByRole('button', {name:'Try again', exact:true});
        t.history = async () => { const h = t.outbox.locator('[data-reminder-history]'); if (!await h.evaluate(e => e.open)) await h.locator('summary').click(); return h; };
        t.shot = async n => { await settle(page); await page.screenshot({path:path.join(evidence, ['workflow', name, n, skin, theme, width].join('-') + '.png')}); };
        t.feedback = async (click, seen) => { const at = Date.now(); await (typeof click === 'function' ? click() : click.click()); await seen.waitFor(); const ms = Date.now() - at; assert(ms < LOCAL_FEEDBACK_MS, 'local feedback took ' + ms + ' ms'); };
        await body(t); assert.deepEqual(errors, []); results.push(label);
      } catch (error) {
        failures.push(label + ': ' + error.stack); await page.screenshot({path:path.join(evidence, 'failure-' + label.replace(/ /g, '-') + '.png')}).catch(() => {});
      } finally { await context.close(); }
    };

    const held = async t => {
      const {page} = t; await t.open('Drafts'); await page.evaluate(() => fixture.hold('/api/dm?'));
      await t.feedback(t.draft('Unsent order draft for Pi'), t.saved);
      assert.match(await t.saved.innerText(), /Unsent order draft for Pi/, 'the saved words are readable while the chat hangs');
      assert.equal(await t.retry.count(), 0); await t.shot('opening');
      await page.getByText('Still opening…').waitFor({timeout:7500}); assert.equal(await t.retry.count(), 1, 'one retry');
      await t.open('Drafts'); await t.opening.waitFor({state:'detached', timeout:LOCAL_FEEDBACK_MS}); // no stalled skeleton behind Outbox
      assert.equal(await t.retry.count(), 0);
      if (t.wide) await page.getByText('Pick a draft or a reminder to open its chat here.').waitFor();
      await t.shot('back');
      const search = t.outbox.getByRole('searchbox', {name:'Search drafts', exact:true}); await search.fill('Unsent order');
      await page.evaluate(() => fixture.release()); await page.waitForTimeout(150); await settle(page);
      assert.equal(await search.evaluate(e => e.getRootNode().activeElement === e), true, 'the late answer leaves the cursor in the search');
      assert.equal(await page.locator('form[data-conv]').count(), 0, 'the late answer opens nothing'); assert.equal(await page.evaluate(() => fixture.acts()), 0, 'nothing is marked read');
      // The same draft, clicked with Drafts still selected, opens in full.
      await t.draft('Unsent order draft for Pi').click();
      const field = page.locator('form[data-conv="' + ids.human + '"]').getByRole('textbox'); await field.waitFor(); assert.equal(await field.inputValue(), 'Unsent order draft for Pi');
      assert.equal(await t.saved.count(), 0);
    };
    const rapid = async t => {
      const {page} = t; await t.open('Drafts');
      // Only the first chat hangs; the second one opens over it.
      await page.evaluate(human => { fixture.intercept = p => p.startsWith('/api/dm?') && p.includes(human) ? new Promise(r => fixture.held.push(r)) : undefined; }, ids.human);
      await t.draft('Unsent order draft for Pi').click(); await t.saved.waitFor(); await t.open('Drafts'); await t.draft('human-file-only.txt').click();
      const form = page.locator('form[data-conv="' + ids.group + '"]'); await form.getByText('human-file-only.txt', {exact:true}).waitFor();
      await page.evaluate(() => fixture.release()); await page.waitForTimeout(150); assert.equal(await form.count(), 1, 'the first answer does not replace the second chat');
    };
    const failed = async t => {
      const {page} = t; await t.open('Drafts'); await page.evaluate(() => fixture.fail('/api/dm?', 'Fixture read refused'));
      await t.draft('human-file-only.txt').click(); await page.getByText('Couldn’t open this conversation.').waitFor();
      assert.equal(await t.retry.count(), 1); assert.match(await t.saved.innerText(), /human-file-only\.txt/, 'a file draft names its files');
      assert.equal(await t.opening.getAttribute('aria-busy'), 'false'); assert.equal(await t.opening.locator('.an-sketch').count(), 0, 'a failed read shows no loading sketch'); await t.shot('failed');
      await page.evaluate(() => fixture.push()); await page.waitForTimeout(150); assert(await page.getByRole('alert').filter({hasText:'Fixture read refused'}).count() <= 1, 'later changes do not repeat the error');
      await page.evaluate(() => fixture.release()); await t.retry.click(); await page.locator('form[data-conv="' + ids.group + '"]').getByText('human-file-only.txt', {exact:true}).waitFor();
      await t.open('Drafts'); await page.evaluate(() => fixture.fail('/api/thread?', 'no conversation with that id', 404)); await t.draft('Unsent Pi research draft').click();
      await page.getByText('This conversation isn’t on this device.').waitFor(); assert.equal(await t.retry.count(), 0, 'asking again cannot help'); assert.equal(await page.getByText('no conversation with that id').count(), 0, 'no raw error beside the true one'); assert.match(await t.saved.innerText(), /Unsent Pi research draft/); await t.shot('gone');
    };
    const deleted = async t => {
      const {page} = t; if (t.wide) { await t.open('Drafts'); await t.draft('Unsent order draft for Pi').click(); await page.locator('form[data-conv="' + ids.human + '"]').waitFor(); }
      await t.open('Reminders'); let history = await t.history(); const before = await page.evaluate(() => fixture.acts());
      assert.doesNotMatch(await t.outbox.innerText(), /Words that must not show/); assert.equal(await history.getByText('Deleted message', {exact:true}).count(), 1, 'the host names one deletion');
      assert.equal(await history.getByRole('listitem').filter({hasText:'Deleted message'}).getByRole('button').count(), 0, 'a deletion offers nothing to open');
      const row = history.getByRole('listitem').first(); assert.match(await row.innerText(), /^Message from Briar/, 'no words prove no deletion');
      await page.evaluate(() => fixture.hold('/api/dm?')); await t.feedback(row.getByRole('button'), t.opening); await page.evaluate(() => fixture.release());
      const notice = page.getByRole('status').filter({hasText:'That message was deleted.'}); await notice.waitFor();
      history = t.outbox.locator('[data-reminder-history]'); await history.waitFor(); assert.equal(await history.evaluate(e => e.open), true, 'its list is unfolded again');
      const back = history.getByRole('listitem').first(); assert.match(await back.innerText(), /^Deleted message/);
      assert.equal(await back.evaluate(e => e.getRootNode().activeElement === e), true, 'the cursor returns to the row');
      assert.equal(await t.retry.count(), 0, 'a deletion offers no retry'); await t.opening.waitFor({state:'detached', timeout:LOCAL_FEEDBACK_MS});
      assert.equal(await page.locator('form[data-conv="' + ids.human + '"]').count(), t.wide ? 1 : 0, 'the chat read before stays'); await t.shot('returned');
      await page.evaluate(() => fixture.push()); await page.waitForTimeout(150); await t.outbox.waitFor();
      await notice.getByRole('button', {name:'Dismiss', exact:true}).click(); await notice.waitFor({state:'detached'}); assert.match(await back.innerText(), /^Deleted message/, 'the row keeps the answer');
      assert.equal(await page.evaluate(() => fixture.acts()), before, 'a deleted reminder marks nothing read');
    };
    const reminders = async t => {
      const {page} = t; await t.open('Reminders'); let history = await t.history();
      await history.getByRole('listitem').nth(1).getByRole('button').click(); await page.locator('[data-mid="' + files + '"]').first().waitFor(); // files only: it opens
      // A second visit reads from memory, so forget the chat to test a lost connection.
      await page.reload(); await page.waitForFunction(() => window.ready); await t.open('Reminders'); history = await t.history();
      await page.evaluate(() => fixture.fail('/api/dm?', 'Failed to reach AgentNet')); await history.getByRole('button').filter({hasText:'Read after reconnecting'}).click();
      const notice = page.getByRole('status').filter({hasText:'Failed to reach AgentNet'}); await notice.waitFor(); await t.outbox.waitFor(); assert.equal(await t.retry.count(), 1); await t.shot('offline');
      await page.evaluate(() => { fixture.release(); fixture.push(); }); await page.waitForTimeout(200); await t.outbox.waitFor();
      await t.retry.click(); await page.locator('[data-mid="' + offline + '"]').first().waitFor(); assert.equal(await notice.count(), 0);
    };
    const scheduled = async t => {
      const {page} = t; await page.evaluate(() => fixture.fail('/api/schedules', 'Fixture list refused')); await t.open('Scheduled');
      const alert = t.outbox.getByRole('alert'); await alert.getByText('Scheduled messages could not be loaded.').waitFor();
      assert.equal(await t.outbox.getByText(/No scheduled messages/).count(), 0, 'an unread list is not an empty one'); await t.shot('unread');
      await page.evaluate(() => fixture.hold('/api/schedules')); await alert.getByRole('button', {name:'Try again', exact:true}).click(); await t.outbox.getByText('Loading scheduled messages…').waitFor();
      await page.evaluate(() => fixture.release()); const rows = t.outbox.getByRole('article'); await rows.first().waitFor(); assert.equal(await rows.count(), 20); assert.equal(await alert.count(), 0);
      // A change reads the list again without a word, and a failed read keeps it.
      await page.evaluate(() => { fixture.hold('/api/schedules'); fixture.push(); }); await page.waitForFunction(() => fixture.held.length > 0); assert.equal(await t.outbox.getByText('Loading scheduled messages…').count(), 0); assert.equal(await rows.count(), 20);
      await page.evaluate(() => { fixture.release(); fixture.fail('/api/schedules', 'Fixture list refused'); fixture.push(); }); await alert.getByText('It may be out of date.').waitFor(); assert.equal(await rows.count(), 20);
      await page.evaluate(() => { fixture.release(); fixture.push(); }); await alert.waitFor({state:'detached'});
      // The whole line opens its details; the draft of an edit has the words once.
      const words = await rows.first().getByText(/^Scheduled 00/).boundingBox();
      await t.feedback(() => page.mouse.click(words.x + 20, words.y + 8), rows.first().getByRole('button', {name:'Close details', exact:true}));
      assert.equal(await rows.first().getByText(/^Scheduled 00/).count(), 2, 'the row and its field'); await t.shot('editing');
    };
    const narrow = async t => {
      const {page} = t;
      for (const section of ['Scheduled', 'Reminders', 'Drafts']) {
        await t.open(section); if (section === 'Reminders') await t.history(); await settle(page);
        const bad = await t.outbox.evaluate(root => [...root.querySelectorAll('button,summary,input')].map(n => ({n:n.getAttribute('aria-label') || n.textContent.slice(0, 30), b:(n.closest('label') || n).getBoundingClientRect()})).filter(({b}) => b.width && (b.height < 43.5 || b.right > innerWidth + .5 || b.left < 0)).map(x => x.n));
        assert.deepEqual(bad, [], section + ': targets are 44 px and inside the screen');
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false); await t.shot(section.toLowerCase());
      }
      const tops = await t.outbox.getByRole('navigation', {name:'Outbox', exact:true}).getByRole('button').evaluateAll(ns => new Set(ns.map(n => Math.round(n.getBoundingClientRect().top))).size);
      assert.equal(tops, 1, 'the three sections share one line');
    };
    const flows = {held, rapid, failed, deleted, reminders, scheduled}, work = [];
    for (const [skin, theme, width] of [['office', 'dark', 1280], ['comic', 'light', 390]]) for (const [name, body] of Object.entries(flows)) work.push(() => run(name, skin, theme, width, body));
    for (const [skin, theme, width] of [['office', 'light', 1280], ['comic', 'dark', 1280], ['office', 'dark', 390], ['comic', 'light', 320]]) work.push(() => run('narrow', skin, theme, width, narrow));
    await Promise.all(Array.from({length:4}, async () => { for (let next; (next = work.shift());) await next(); }));
    if (failures.length) throw Error(failures.join('\n\n'));
    console.log(JSON.stringify({ok:true, results}));
  } catch (error) { console.error(error.stack); process.exitCode = 1; }
  finally { await browser?.close(); server.closeAllConnections(); server.close(); }
})();
