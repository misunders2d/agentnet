// Outbox journeys that do not go to plan, with real clicks in both built-in
// skins: a chat that hangs, fails or is gone, a deleted, file-only or offline
// reminder, and a list that cannot be read. Every one must end in content or a
// true final state, never lose words, and never take the screen back late.
const assert = require('node:assert/strict'), path = require('node:path');
const {server, settle, chromium, evidence, ids, id} = require('./outbox_rendered.cjs');
const gone = id(702), files = id(703), offline = id(704), marked = id(705), titled = id(701), inside = id(706), now = '9'.repeat(64);
const LOCAL_FEEDBACK_MS = 1100; // owner's bound for local feedback, AGENTS.md

// Runs in the page before Comic mounts.
function prepare({gone, files, offline, marked, titled, group, human, now, moved, unsure}) {
  const o = fixture.overview, message = (mid, extra) => ({id:mid, lid:mid, dir:'in', from:'briar/desktop', kind:'message', body:'', at:'2026-10-20T09:00:00Z', state:'stored', actions:[], unread:true, ...extra});
  fixture.group.messages.push(message(gone, {deleted:true}), message(files, {attachments:[{name:'plan.pdf', size:3}]}), message(offline, {body:'Read after reconnecting'}), message(titled, {body:'Reminder 00'}));
  const base = o.reminders[5]; let ago = 0; // newest first, in this order
  const past = (mid, title, extra) => ({...base, message:mid, conv:group, title, state:'done', overdue:false, ended:new Date(Date.now() - 60000 * ++ago).toISOString(), ...extra});
  o.reminders = o.reminders.slice(0, 4).filter(r => ![gone, files, offline].includes(r.message)).map(r => ({...r, conv:group}));
  o.reminder_history = [past(gone, ''), past(files, ''), past(offline, 'Read after reconnecting'), past(marked, 'Words that must not show', {deleted:true, state:'cancelled'})];
  fixture.acts = () => fixture.requests.filter(r => r.path === '/api/act').length;
  fixture.held = [];
  // What an earlier window leaves of a save it never heard back about.
  if (unsure) localStorage.setItem('agentnet.messenger.schedule-save.default', JSON.stringify({v:1, conv:{[human]:{id:marked, conv:human, files:[]}}}));
  if (moved) {
    // Briar recovered an account: the host keeps their DMs under another id.
    const part = o.dms.find(d => d.id === human), shown = {...fixture.human, id:now, topics:[], agents:[], messages:[message(moved.message, {body:'Kept in the chat of now'}), message(gone, {deleted:true})]};
    if (moved.recover) {
      Object.assign(shown, { scope:['c:' + human, 'c:' + now], topics:fixture.human.topics, agents:fixture.human.agents, messages:fixture.human.messages });
      if (moved.browser) { delete part.kind; delete shown.kind; } // engine.mjs omits DM kind on both rows.
      const d = fixture.bag.comicDrafts.drafts[human];
      const file = new File(['exact original'], 'restore.txt', {type:'text/plain'});
      d.replyTo = shown.messages[0].id;
      d.files = [{key:'keep', name:file.name, file, type:file.type, size:file.size, staged:'stale'}];
      fixture.shown = shown;
      const key = [...Object.keys(localStorage)].find(k => k.endsWith('.draft.v1.' + human));
      localStorage.setItem(key, JSON.stringify({...JSON.parse(localStorage.getItem(key)), replyTo:d.replyTo}));
      if (moved.conflict) localStorage.setItem(key.replace(human, now), JSON.stringify({text:'Newer text', __an_draft_revision:'new', __an_draft_write:'new'}));
    }
    // The list has only that id; until it catches up, it has neither.
    o.dms = o.dms.filter(d => d !== part); fixture.list = () => { o.dms = [{...part, id:now}, ...o.dms]; };
    if (moved.listed) fixture.list();
    o.reminder_history = [past(gone, '', {conv:human}), past(moved.message, 'Kept in the chat of now', {conv:human})];
    if (!moved.recover) fixture.bag.comicDrafts.drafts[human].files = Array.from({length:12}, (_, n) => { const file = new File(['bytes ' + n], 'order-' + n + '.txt', {type:'text/plain'}); return {key:'many-' + n, name:file.name, size:file.size, type:file.type, file}; });
    // The desktop drop bridge starts with empty placeholders until file bytes arrive.
    if (!moved.recover) fixture.bag.comicDrafts.drafts[human].files.push(
      {key:'reading', name:'reading.txt', file:new File([], 'reading.txt'), size:0, nativeReading:true},
      {key:'failed', name:'interrupted.txt', file:new File([], 'interrupted.txt'), size:0, nativeError:'Interrupted'});
    fixture.moves = () => { fixture.intercept = p => p.startsWith('/api/dm?') && (p.includes(human) || p.includes(now)) ? structuredClone(shown) : undefined; };
    fixture.moves();
  }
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
      page.on('response', r => {
        if (r.status() >= 400 && r.url().startsWith(origin + '/assets/skins/')) errors.push(r.status() + ' ' + new URL(r.url()).pathname);
      });
      try {
        await context.route('**/*', r => new URL(r.request().url()).origin === origin ? r.continue() : r.abort());
        await page.addInitScript(([source, arg, key, theme]) => { localStorage.setItem(key, theme); window.prepare = () => Function('return ' + source)()(arg); },
          [prepare.toString(), {gone, files, offline, marked, titled, group:ids.group, human:ids.human, now, moved:recoveryFlows[name]
            ? {recover:true, listed:true, browser:skin === 'comic', conflict:name === 'conflict'}
            : {moved:{message:inside, listed:true}, unlisted:{message:inside}}[name], unsure:name === 'unsure'}, (skin === 'comic' ? 'agentnet' : skin) + '.theme', theme]);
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
        t.draft = text => t.outbox.getByRole('region', {name:'Drafts', exact:true}).getByRole('listitem').filter({hasText:text}).locator('[data-open-draft]');
        t.saved = page.getByRole('region', {name:'Your draft', exact:true});
        t.opening = page.locator('section[aria-busy]').filter({has:page.locator('header')}) // the pane of a chat that is not loaded;
        t.retry = page.getByRole('button', {name:'Try again', exact:true});
        t.history = async () => { const h = t.outbox.locator('[data-reminder-history]'); if (!await h.evaluate(e => e.open)) await h.locator('summary').click(); return h; };
        t.shot = async n => { await settle(page); await page.screenshot({path:path.join(evidence, ['workflow', name, n, skin, theme, width].join('-') + '.png')}); };
        t.feedback = async (click, seen) => { const at = Date.now(); await (typeof click === 'function' ? click() : click.click()); await seen.waitFor(); const ms = Date.now() - at; assert(ms < LOCAL_FEEDBACK_MS, 'local feedback took ' + ms + ' ms'); };
        await body(t); assert.deepEqual(errors, []); results.push(label);
      } catch (error) {
        failures.push([label + ': ' + error.stack, ...errors].join('\n')); await page.screenshot({path:path.join(evidence, 'failure-' + label.replace(/ /g, '-') + '.png')}).catch(() => {});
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
      // Hover can prefetch this thread on desktop. Exercise a known warm
      // destination there and keep a cold refusal on the narrow screen.
      if (t.wide) {
        await t.open('Drafts'); await t.draft('Unsent Pi research draft').click();
        await page.locator('form[data-conv="' + ids.pi + '"]').waitFor();
      }
      await t.open('Drafts'); await page.evaluate(() => fixture.fail('/api/thread?', 'no conversation with that id', 404)); await t.draft('Unsent Pi research draft').click();
      await page.getByText('This conversation isn’t on this device.').waitFor(); assert.equal(await t.retry.count(), 0, 'asking again cannot help'); assert.equal(await page.getByText('no conversation with that id').count(), 0, 'no raw error beside the true one'); assert.match(await t.saved.innerText(), /Unsent Pi research draft/); await t.shot('gone');
    };
    const deleted = async t => {
      const {page} = t; if (t.wide) { await t.open('Drafts'); await t.draft('Unsent order draft for Pi').click(); await page.locator('form[data-conv="' + ids.human + '"]').waitFor(); }
      await t.open('Reminders'); let history = await t.history(); const before = await page.evaluate(() => fixture.acts());
      assert.doesNotMatch(await t.outbox.innerText(), /Words that must not show/); assert.equal(await history.getByText('Deleted message', {exact:true}).count(), 1, 'the host names one deletion');
      assert.equal(await history.getByRole('listitem').filter({hasText:'Deleted message'}).getByRole('button').count(), 0, 'a deletion offers nothing to open');
      const row = history.getByRole('listitem').first(); assert.match(await row.innerText(), /^Message from Briar/, 'no words prove no deletion');
      await page.evaluate(() => fixture.hold('/api/dm?')); await t.feedback(row.getByRole('button'), t.opening);
      // A slow answer: the chat read before has left the page and is drawn anew
      // beside the list. Its message field must not take the cursor from the row.
      await page.locator('[data-swap="pane"] > [data-swap-side="leaving"]').waitFor({state:'detached'}); await page.evaluate(() => fixture.release());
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
      // A manual retry can itself stall. Retry from the loading pane must
      // start a fresh request. The first answer no longer owns the screen.
      await page.evaluate(() => fixture.hold('/api/dm?'));
      await t.feedback(t.retry,t.opening);
      await page.getByText('Still opening…').waitFor({timeout:7500});
      assert.equal(await t.retry.count(),1);
      await page.evaluate(() => { fixture.intercept = undefined; });
      await t.feedback(t.retry,page.locator('[data-mid="' + offline + '"]').first());
      await page.evaluate(() => fixture.release()); await settle(page);
      assert.equal(await notice.count(),0); assert.equal(await t.opening.count(),0);
      assert.equal(await page.locator('[data-mid="' + offline + '"]').count(),1);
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
      // A held audience read owns no other row, tab or later edit of the same schedule.
      const first = rows.first(), another = rows.nth(1), button = (row,name) => row.getByRole('button',{name,exact:true});
      await page.evaluate(() => fixture.hold('/api/schedule/audience'));
      await t.feedback(button(first,'Review audience'), button(first,'Checking audience…'));
      assert(await button(first,'Save schedule changes').isDisabled());
      await t.feedback(button(another,'Edit schedule'), button(another,'Close details'));
      await button(first,'Edit schedule').click();
      await page.evaluate(() => fixture.release()); await settle(page);
      assert(await button(first,'Review audience').isEnabled());
      assert.equal(await button(first,'Confirm reviewed audience').count(),0);
      await page.evaluate(() => { fixture.schedules[0].state='dispatching'; fixture.push(); });
      await first.getByText('Preparing to send. Delivery is confirmed separately.').waitFor();
      assert.equal(await first.getByRole('textbox').count(),0);
      assert.equal(await button(first,'Save schedule changes').count(),0);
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
    const earlier = t => t.draft('Unsent order draft for Pi');
    const recover = async t => {
      const {page} = t; await t.open('Drafts');
      await earlier(t).getByText('Briar',{exact:true}).waitFor();
      await t.shot('identified');
      const field = page.locator('form[data-conv="' + now + '"]').getByRole('textbox');
      await t.feedback(earlier(t), field);
      assert.equal(await field.inputValue(), 'Unsent order draft for Pi');
      await page.locator('form[data-conv]').getByText('restore.txt',{exact:true}).waitFor();
      await t.shot('restored');
      await t.open('Drafts'); await earlier(t).waitFor();
      assert.doesNotMatch(await earlier(t).innerText(), /Earlier chat/);
      const result = await page.evaluate(async ({now, human}) => {
        await fixture.unmount();
        const drafts = fixture.bag.comicDrafts.drafts, d = drafts[now], f = d.files[0];
        return [!!drafts[human], d.text, d.topic, d.agent, d.replyTo, f.name, await f.file.text(), !!f.staged,
          fixture.stages, fixture.requests.some(r => r.body && /send|ask|followup/.test(r.path))];
      }, {now,human:ids.human});
      assert.deepEqual(result,[false,'Unsent order draft for Pi',ids.topic,ids.pid,id(401),'restore.txt','exact original',false,0,false]);
    };
    const conflict = async t => {
      const {page} = t; await t.open('Drafts'); await earlier(t).click();
      await page.getByText(/Both drafts were kept/).waitFor();
      await t.open('Drafts'); await earlier(t).waitFor();
      const row = t.outbox.getByRole('listitem').filter({hasText:'Newer text'});
      const remove = row.getByRole('button',{name:'Delete draft for Briar'});
      const dialog = page.getByRole('alertdialog',{name:'Delete this draft?'});
      await t.feedback(remove, dialog); await dialog.getByText('Keep it').click(); await row.waitFor();
      await remove.click(); await dialog.getByRole('button',{name:'Delete draft'}).click();
      await row.waitFor({state:'detached',timeout:LOCAL_FEEDBACK_MS});
      await earlier(t).click();
      const field = page.locator('form[data-conv="' + now + '"]').getByRole('textbox');
      await field.waitFor(); assert.equal(await field.inputValue(), 'Unsent order draft for Pi');
    };
    const invalid = async t => {
      const {page} = t; await t.open('Drafts');
      for (const bad of [{kind:'group'}, {topics:[]}, {agents:[]}, {messages:[]}, {role:'visitor'}, {role:'human_guest'}]) {
        await page.evaluate(patch => { fixture.original ||= structuredClone(fixture.shown); Object.assign(fixture.shown,fixture.original,patch); }, bad);
        await earlier(t).click(); await page.getByRole('button',{name:'Open that chat',exact:true}).waitFor();
        assert.equal(await page.locator('form[data-conv]').count(),0);
        await t.open('Drafts'); await earlier(t).waitFor();
      }
    };
    const refused = async t => {
      const {page} = t; await t.open('Drafts');
      await earlier(t).getByText('Briar',{exact:true}).waitFor();
      await page.evaluate(() => {
        const write = Storage.prototype.setItem;
        fixture.enable = () => { Storage.prototype.setItem = write; };
        Storage.prototype.setItem = function (key, text) {
          if (key.includes('.draft.v1.')) throw Error('Full');
          return write.call(this, key, text);
        };
      });
      await earlier(t).click(); await t.saved.getByText(/restore.txt/).first().waitFor();
      await page.getByText(/This draft could not be saved/).first().waitFor();
      await t.open('Drafts');
      await t.outbox.getByRole('button',{name:'Delete draft for Briar'}).click();
      await page.getByRole('alertdialog').getByRole('button',{name:'Delete draft'}).click();
      await earlier(t).waitFor();
      await page.evaluate(({human,now}) => {
        const writes = fixture.bag.comicDrafts.draftWrites;
        if (writes.has(now) || writes.get(human) !== 'fixture-revision-' + human) throw Error('Failed write changed draft revisions');
        fixture.enable();
      }, {human:ids.human,now});
      await earlier(t).click();
      await page.locator('form[data-conv="' + now + '"]').getByText('restore.txt').waitFor();
      await page.evaluate(async ({human,now}) => {
        await fixture.unmount();
        const d = fixture.bag.comicDrafts.drafts;
        if (d[human] || await d[now].files[0].file.text() !== 'exact original' || !d[now].text) throw Error('Lost draft after storage retry');
      }, {human:ids.human,now});
    };
    const partial = async t => {
      const {page} = t; await t.open('Drafts');
      await earlier(t).getByText('Briar',{exact:true}).waitFor();
      await page.evaluate(({human,now}) => {
        const write = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, text) {
          if (key.endsWith('.draft.v1.' + human)) throw Error('Cannot clear original');
          return write.call(this, key, text);
        };
        const read = fixture.intercept;
        fixture.intercept = p => {
          if (p.startsWith('/api/dm?') && p.includes(now)) throw Error('Destination went offline');
          return read(p);
        };
      }, {human:ids.human,now});
      const form = page.locator('form[data-conv="' + now + '"]');
      await t.feedback(earlier(t), form);
      await page.getByText(/earlier copy could not be cleared/).waitFor();
      assert.equal(await form.getByRole('textbox').inputValue(), 'Unsent order draft for Pi');
      await t.open('Drafts');
      assert.equal(await earlier(t).count(),2);
      assert.equal(await earlier(t).filter({hasText:'Earlier chat'}).count(),1);
      await page.evaluate(async ({human,now}) => {
        await fixture.unmount();
        const {drafts, draftWrites} = fixture.bag.comicDrafts;
        for (const id of [human,now]) {
          const draft = drafts[id], f = draft.files[0];
          const key = Object.keys(localStorage).find(k => k.endsWith('.draft.v1.' + id));
          const record = JSON.parse(localStorage.getItem(key));
          if (record.__an_draft_revision !== draftWrites.get(id) || record.text !== draft.text ||
              await f.file.text() !== 'exact original' || !!f.staged !== (id === human)) throw Error('Lost or changed draft');
        }
        if (fixture.stages || fixture.requests.some(r => r.body && /send|ask|followup/.test(r.path))) throw Error('Unexpected submission');
      }, {human:ids.human,now});
    };
    const retry = async t => {
      const {page} = t; await t.open('Drafts');
      await earlier(t).getByText('Briar',{exact:true}).waitFor();
      await page.evaluate(() => { fixture.intercept = p => p.startsWith('/api/dm?') ? new Promise((_, reject) => fixture.held.push(reject)) : undefined; });
      await t.feedback(earlier(t), t.saved);
      await page.evaluate(() => { fixture.moves(); fixture.held.shift()(Error('Offline')); });
      await t.retry.waitFor(); assert.equal(await t.opening.getAttribute('aria-busy'),'false');
      await t.feedback(t.retry, page.locator('form[data-conv="' + now + '"]').getByText('restore.txt'));
    };
    const labels = async t => {
      const {page} = t; await t.open('Drafts');
      await earlier(t).getByText('Briar',{exact:true}).waitFor();
      const reads = () => page.evaluate(human => fixture.requests.filter(r => r.path.startsWith('/api/dm?') && r.path.includes(human)).length,ids.human);
      const initial = await reads();
      for (let n=0; n<3; n++) {
        await page.evaluate(() => { fixture.overview.dms.reverse(); fixture.overview.dms.forEach(d => d.count++); fixture.push(); });
        await settle(page);
      }
      assert.equal(await reads(),initial,'activity pushes must not reread full missing chats');
      await page.evaluate(now => { fixture.overview.dms.find(d => d.id === now).peer = null; fixture.push(); },now);
      await earlier(t).getByText('Saved conversation',{exact:true}).waitFor();
      await earlier(t).click(); await t.opening.locator('header').waitFor();
      await page.locator('section[aria-busy=false]').filter({has:t.saved}).waitFor();
      assert.equal(await page.locator('form[data-conv]').count(),0);
    };
    const stale = async t => {
      const {page} = t; await t.open('Drafts');
      await earlier(t).getByText('Briar',{exact:true}).waitFor();
      await page.evaluate(() => { fixture.shown.peer = {...fixture.shown.peer, person:'other'}; });
      await earlier(t).click(); await t.saved.waitFor();
      assert.equal(await page.locator('form[data-conv]').count(),0);
      await t.open('Drafts'); await earlier(t).waitFor();
      await page.evaluate(() => {fixture.shown.peer = fixture.human.peer; fixture.hold('/api/dm?');});
      await t.feedback(earlier(t), t.saved); await t.open('Drafts');
      await page.evaluate(() => { fixture.moves(); for (const resolve of fixture.held.splice(0)) resolve(structuredClone(fixture.shown)); });
      await settle(page); await earlier(t).getByText(/Earlier chat/).waitFor();
      assert.equal(await page.locator('form[data-conv]').count(),0);
    };
    // The host answers at once, with the chat the asked one is part of now.
    const moved = async t => {
      const {page} = t; if (!t.wide) await page.setViewportSize({width:320, height:592});
      await t.open('Drafts'); const go = page.getByRole('button', {name:'Open that chat', exact:true});
      for (let n = 0; n < 2; n++) { // the same again with Drafts still selected
        await t.feedback(t.draft('Unsent order draft for Pi'), go); assert.equal(await t.retry.count(), 0, 'asking again gives the same answer');
        await page.getByText(/These messages are part of your chat with Briar now\. Your draft stays here, unsent\./).waitFor(); assert.equal(await page.getByText('Kept in the chat of now').count(), 0, 'the other chat is not shown as this one'); assert.equal(await page.locator('form[data-conv]').count(), 0); assert.match(await t.opening.locator('header').innerText(), /Briar/);
        await settle(page); const seen = await go.boundingBox(), back = t.wide ? seen : await page.getByRole('button', {name:'Back to chats', exact:true}).boundingBox(), height = page.viewportSize().height;
        for (const b of [seen, back]) assert(b.y >= 0 && b.y + b.height <= height, 'the way on and the way back stay on screen'); assert((await t.saved.boundingBox()).height < height * .42, 'twelve files do not fill the pane');
        if (!n) await t.shot('named'); await t.open('Drafts'); await t.opening.waitFor({state:'detached', timeout:LOCAL_FEEDBACK_MS});
      }
      await t.draft('Unsent order draft for Pi').click();
      await t.saved.getByText(/reading.txt · Adding file/).waitFor();
      await t.saved.getByText(/interrupted.txt · File unavailable/).waitFor();
      assert.equal(await t.saved.getByRole('button', {name:/^Save (interrupted|reading)\.txt/}).count(), 0);
      const file = t.saved.getByRole('button', {name:'Save order-11.txt', exact:true}), [download] = await Promise.all([page.waitForEvent('download'), file.click()]);
      assert.equal(download.suggestedFilename(), 'order-11.txt'); assert.equal(require('node:fs').readFileSync(await download.path(), 'utf8'), 'bytes 11', 'its files can be taken out');
      await t.open('Reminders'); await t.opening.waitFor({state:'detached', timeout:LOCAL_FEEDBACK_MS}); let history = await t.history();
      await history.getByRole('listitem').first().getByRole('button').click(); await page.getByRole('status').filter({hasText:'That message was deleted.'}).waitFor(); await t.opening.waitFor({state:'detached', timeout:LOCAL_FEEDBACK_MS});
      assert.equal(await t.retry.count(), 0, 'no retry for a deletion, and none left behind it'); await t.shot('deleted'); assert.equal(await page.evaluate(() => fixture.acts()), 0, 'nothing is marked read');
      await page.getByRole('status').getByRole('button', {name:'Dismiss', exact:true}).click();
      const deletedRow = history.getByRole('listitem').first();
      await deletedRow.getByText('Deleted message',{exact:true}).waitFor();
      assert.equal(await deletedRow.getByRole('button').count(),0,'Dismiss cannot revive a deleted moved message');
      // A reminder of a message that chat holds opens there, at that message.
      await t.open('Reminders'); history = await t.history(); await history.getByRole('button').filter({hasText:'Kept in the chat of now'}).click(); await page.locator('form[data-conv="' + now + '"]').waitFor(); await page.locator('[data-mid="' + inside + '"]').first().waitFor(); assert.equal(await page.getByRole('status').filter({hasText:/chat/}).count(), 0);
      await t.open('Drafts'); await t.draft('Unsent order draft for Pi').click(); await go.click(); await page.getByText('Kept in the chat of now').first().waitFor();
      assert.equal(await page.locator('form[data-conv="' + now + '"]').getByRole('textbox').inputValue(), '', 'the draft is not carried into the other chat');
      await t.open('Drafts'); await t.draft('Unsent order draft for Pi').waitFor();
    };
    // The same answer before the chat list has that chat.
    const unlisted = async t => {
      const {page} = t; if (!t.wide) await page.setViewportSize({width:320, height:592});
      await t.open('Drafts'); const go = page.getByRole('button', {name:'Open that chat', exact:true}), said = page.getByText(/These messages are part of another chat now\. It isn’t in your chat list\. Your draft stays here, unsent\./);
      await t.feedback(t.draft('Unsent order draft for Pi'), said); assert.equal(await go.count(), 0, 'a chat that is not listed is not offered'); assert.equal(await t.retry.count(), 0, 'nor a retry that cannot help');
      const reads = () => page.evaluate(now => fixture.requests.filter(r => r.path.startsWith('/api/dm?') && r.path.includes(now)).length, now);
      await page.waitForTimeout(6300); assert.equal(await page.getByText('Still opening…').count() + await t.retry.count(), 0, 'it stays final'); assert.equal(await t.opening.getAttribute('aria-label'), 'Conversation', 'a final state is not named as opening'); assert.equal(await t.opening.locator('[data-skeleton]').count(), 0); assert.match(await t.saved.innerText(), /Unsent order draft for Pi/); assert.equal(await reads(), 0, 'the unlisted chat is not read'); await t.shot('named');
      // Its reminder has no way there either, and says so for good.
      await t.open('Reminders'); await (await t.history()).getByRole('button').filter({hasText:'Kept in the chat of now'}).click(); const notice = page.getByRole('status').filter({hasText:'This message’s chat is part of another chat now.'}); await notice.waitFor(); await t.outbox.waitFor();
      await page.evaluate(() => fixture.push()); await page.waitForTimeout(150); assert.equal(await t.retry.count(), 0, 'no retry that cannot help'); await t.shot('reminder'); await notice.getByRole('button', {name:'Dismiss', exact:true}).click();
      // Dismissal can leave a departing phone card for one animation frame.
      if (!t.wide) await page.locator('[data-card]').waitFor({state:'detached', timeout:LOCAL_FEEDBACK_MS});
      await t.open('Drafts'); await t.opening.waitFor({state:'detached', timeout:LOCAL_FEEDBACK_MS}); assert.match(await t.draft('Unsent order draft for Pi').innerText(), /Saved conversation/); await t.draft('Unsent order draft for Pi').click(); await said.waitFor();
      // An ordinary change to the chat list brings the way there; nothing opens by itself.
      await page.evaluate(() => { fixture.list(); fixture.push(); }); await go.waitFor(); await page.getByText(/part of your chat with Briar now\./).waitFor();
      assert.equal(await page.locator('form[data-conv]').count(), 0); assert.equal(await page.evaluate(() => fixture.acts()), 0); assert.equal(await page.getByRole('alert').count(), 0);
      await go.click(); await page.getByText('Kept in the chat of now').first().waitFor(); assert.equal(await page.locator('form[data-conv="' + now + '"]').getByRole('textbox').inputValue(), '', 'the draft is not carried over');
      await t.open('Drafts'); await t.draft('Unsent order draft for Pi').waitFor();
    };
    // Closing the review of an unconfirmed save returns to its button, in Outbox too.
    const unsure = async t => {
      const {page} = t; await t.open('Scheduled'); const review = t.outbox.getByRole('button', {name:'Review save', exact:true}); await review.focus(); await page.keyboard.press('Enter');
      const sheet = page.getByRole('dialog', {name:'Schedule message', exact:true}); await sheet.waitFor(); await settle(page); await t.shot('review'); await page.keyboard.press('Escape'); await sheet.waitFor({state:'detached'}); await settle(page);
      assert.equal(await review.evaluate(e => e.getRootNode().activeElement === e), true, 'the cursor returns to Review save');
    };
    const recoveryFlows = {recover, conflict, stale, refused, invalid, partial, retry, labels};
    const flows = {...recoveryFlows, unsure, moved, unlisted, held, rapid, failed, deleted, reminders, scheduled}, work = [];
    for (const [skin, theme, width] of [['office', 'dark', 1280], ['comic', 'light', 390]]) for (const [name, body] of Object.entries(flows)) work.push(() => run(name, skin, theme, width, body));
    for (const [skin, theme, width] of [['office', 'light', 1280], ['comic', 'dark', 1280], ['office', 'dark', 390], ['comic', 'light', 320]]) work.push(() => run('narrow', skin, theme, width, narrow));
    await Promise.all(Array.from({length:4}, async () => { for (let next; (next = work.shift());) await next(); }));
    if (failures.length) throw Error(failures.join('\n\n'));
    console.log(JSON.stringify({ok:true, results}));
  } catch (error) { console.error(error.stack); process.exitCode = 1; }
  finally { await browser?.close(); server.closeAllConnections(); server.close(); }
})();
