const reminderFor = (message, title, revision) => ({
  message: message.id, title, conv: view.id, from: message.from,
  due: future, overdue: false, revision, writer: 'fixture',
});
const target = reminderFor(view.messages.at(-2), 'Fixture reminder to finish', 7);
const other = reminderFor(view.messages.at(-3), 'Fixture reminder to keep', 9);
const past = {...reminderFor(view.messages.at(-4), 'Fixture finished reminder', 5), state: 'done', ended: now};
overview.reminders = [target, other];
overview.reminder_history = [past];
const reminderAPI = host.api;
let confirmationReads = 0;
let targetAttempts = 0;
host.api = async (path, body) => {
  if (path.startsWith('/api/overview') && confirmationReads) {
    confirmationReads++;
    if (confirmationReads === 2) throw Error('Fixture confirmation unavailable');
    await pause(180);
  }
  if (path === '/api/remind/done') {
    await pause(180);
    if (body.id === other.message || ++targetAttempts === 1) throw Error('Fixture reminder refused');
    assert(body.id === target.message, 'finish request changed reminder');
    overview.reminders = overview.reminders.filter(r => r.message !== body.id);
    overview.reminder_history = [{...target, state: 'done', ended: now}, past];
    confirmationReads = 1;
    return {note: 'Fixture saved'};
  }
  return reminderAPI(path, body);
};

// --- actions ---
const domMessage = id => root.querySelector('[data-mid="' + id + '"]');
const reminderList = () => active('section[aria-labelledby="outbox-reminders"]');
const openingOriginal = r => !reminderList() && (onScreen(active('section[aria-busy="true"][aria-label="Opening '+peer.label+'"]')) || onScreen(domMessage(r.message)));
const showingOriginal = r => !reminderList() && onScreen(domMessage(r.message)) && !!active('form[data-conv="' + r.conv + '"]');
const outbox = async suffix => {
  if (innerWidth < 1024 && control('Back to chats')) await tap(
    'reminderchoices.back-' + suffix, control('Back to chats'),
    () => onScreen(button(/^Outbox\b/)), 'chat list returns with Outbox available');
  await tap('reminderchoices.outbox-' + suffix, button(/^Outbox\b/),
    () => !!active('section[aria-label="Outbox"]'), 'Outbox opens');
  if (!reminderList()) await tap('reminderchoices.tab-' + suffix, control(/^Reminders/),
    () => onScreen(reminderList()), 'reminder list opens');
};
const titleButton = r => [...(reminderList()?.querySelectorAll('button span') || [])]
  .find(span => span.textContent === r.title && shown(span))?.closest('button');
const status = r => active('[data-reminder-change="' + r.message + '"]');
const statusShows = (r, value) => onScreen(status(r)) && status(r).textContent.includes(value);
const writes = () => reports.apiCalls.filter(c => c.path === '/api/remind/done');
const exact = (i, r, ok) => writes().length === i+1 && writes()[i].ok === ok &&
  writes()[i].request.id === r.message && writes()[i].request.expected?.revision === r.revision &&
  writes()[i].request.expected?.writer === r.writer;
const retained = r => overview.reminders.find(x => x.message === r.message) === r;
await outbox('initial');
const history = () => active('[data-reminder-history]');
await tap('reminderchoices.history-expand', history()?.querySelector('summary'),
  () => history()?.open && onScreen(titleButton(past)), 'exact finished reminder becomes visible');
await tap('reminderchoices.history-original', titleButton(past),
  () => openingOriginal(past), 'selects the finished reminder’s chat, then shows its exact original',
  () => showingOriginal(past));
await retire();
await outbox('after-history');
const otherRow = () => titleButton(other)?.closest('li');
await tap('reminderchoices.row-details', control('Details', otherRow()),
  () => onScreen(sheet('Reminder')) && sheet('Reminder').textContent.includes(other.title),
  'details sheet shows the exact remaining reminder');
await closeSheet('reminderchoices.details-close', 'Reminder');
await tap('reminderchoices.other-refused', control(/^Reminder done:/, otherRow()),
  brief(() => statusShows(other, 'Removing reminder…') && exact(0, other, undefined)),
  'exact remaining reminder shows removal pending',
  () => statusShows(other, 'Fixture reminder refused') && exact(0, other, false) && retained(other));
await tap('reminderchoices.dismiss', control('Dismiss error', status(other)),
  () => !status(other) && onScreen(titleButton(other)), 'dismiss clears only the refusal',
  () => !status(other) && retained(other) && retained(target) && writes().length === 1);
await tap('reminderchoices.pending-original', titleButton(target),
  () => openingOriginal(target), 'selects the pending reminder’s chat, then shows its exact original',
  () => showingOriginal(target));
await retire();
await tap('reminderchoices.inline-done', control('Done', domMessage(target.message)),
  brief(() => statusShows(target, 'Removing reminder…') && exact(1, target, undefined)),
  'exact inline reminder shows removal pending',
  () => statusShows(target, 'Fixture reminder refused') && exact(1, target, false) &&
    retained(target) && retained(other) && onScreen(control('Done', domMessage(target.message))));
await tap('reminderchoices.retry', control('Retry reminder', status(target)),
  brief(() => statusShows(target, 'Removing reminder…') && exact(2, target, undefined)),
  'retry shows the same removal pending',
  () => statusShows(target, 'Fixture confirmation unavailable') && exact(2, target, true) &&
    !retained(target) && retained(other));
assert(JSON.stringify(writes()[1].request) === JSON.stringify(writes()[2].request), 'retry changed the request');
const reads = confirmationReads;
const check = control('Check reminder', status(target));
await tap('reminderchoices.check', check,
  brief(() => confirmationReads === reads+1 && statusShows(target, 'checking current state…') &&
    !control('Check reminder',status(target)) && !statusShows(target, 'Fixture confirmation unavailable')),
  'exact reminder shows a fresh read in progress and clears the earlier error',
  () => !status(target) && !control('Done', domMessage(target.message)) &&
    confirmationReads === reads+1 && writes().length === 3 && retained(other));
