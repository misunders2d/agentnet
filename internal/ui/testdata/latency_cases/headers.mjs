// The phone bar and desktop pill act on synthetic DM participation.
const headerGuest = {
  pid: '6'.repeat(32), state: 'active', state_text: 'Active', host: peers.at(-1),
  host_here: false, inviter: me, shared: [], missing: 0, held: 0,
  can_decide: false, can_leave: false, can_end: true, can_send: true, audience_pending: false,
};
const headerInvite = {
  ...headerGuest, pid: '7'.repeat(32), state: 'invited', state_text: 'Invited',
  host: me, host_here: true, can_decide: true, can_end: false,
};
view.guests = [headerGuest, headerInvite];
const headerTopic = {
  id: '1'.repeat(32), conv: view.id, title: 'Fixture topic requests', renamed: true,
  state: 'active', last_at: now, count: 1, unread: 0, review: 1, pending_ids: ['8'.repeat(32)],
};
const headerRequest = {
  ...view.messages.at(-1), id: headerTopic.pending_ids[0], lid: headerTopic.pending_ids[0],
  dir: 'in', from: view.peer.address, topic: headerTopic.id, kind: 'task',
  state: 'interrupted', actions: ['resolve'], body: 'Fixture interrupted topic request',
};
const headerMoved = {
  ...headerTopic, id: '2'.repeat(32), title: 'Fixture merged source',
  state: 'done', redirect: headerTopic.id, review: 0, pending_ids: [], count: 1,
};
overview.topic_list = true;
view.topics = [headerTopic, headerMoved];
view.messages.push(headerRequest);
view.messages.push({...view.messages.at(-2), id: '9'.repeat(32), lid: '9'.repeat(32), topic: headerMoved.id, body: 'Fixture later post in merged source'});
const headerGroup = {
  ...view, id: 'e'.repeat(64), title: 'Fixture header group', kind: 'group',
  role: 'member', members: [{...me, person: overview.person.person, admin: true}, view.peer], agents: [], guests: [], topics: [], messages: [],
};
overview.dms.push({
  ...overview.dms[0], id: headerGroup.id, kind: 'group', role: 'member', title: headerGroup.title,
  unread: 0, count: 1,
});
let headerEnds = 0, headerResolves = 0;
const headerAPI = host.api;
host.api = async (path, body) => {
  if (path.startsWith('/api/dm?') && new URL(path, location.origin).searchParams.get('id') === headerGroup.id) {
    await pause(chatLoadDelay);
    return clone(headerGroup);
  }
  if (path === '/api/topic/transfer/location') return null;
  if (path === '/api/act' && body?.do === 'resolve') {
    assert(JSON.stringify(body) === JSON.stringify({do: 'resolve', id: headerRequest.id}), 'exact topic request handled');
    const attempt = ++headerResolves;
    await pause(writeDelay || 25);
    if (attempt === 1) throw Error('Synthetic topic request handling refused');
    assert(attempt === 2, 'duplicate topic request handling');
    headerRequest.state = 'resolved';
    headerRequest.actions = [];
    headerTopic.review = 0;
    headerTopic.pending_ids = [];
    emit();
    return {note: 'Marked as handled'};
  }
  if (path !== '/api/dm/guest/end') return headerAPI(path, body);
  assert(JSON.stringify(body) === JSON.stringify({pid: headerGuest.pid}), 'exact guest dismissal');
  const attempt = ++headerEnds;
  await pause(writeDelay || 25);
  if (attempt === 1) throw Error('Synthetic guest dismissal refused');
  assert(attempt === 2, 'duplicate guest dismissal');
  headerGuest.state = 'dismissed';
  emit();
  return clone(headerGuest);
};

// --- actions ---
await chat();
const headerPanel = () => sheet('In this chat') || active('aside[aria-label="In this chat"]');
const headerOpen = async (id, target) => tap(id, target,
  () => onScreen(headerPanel()), 'In this chat opens at input');
const headerClose = async id => {
  if (sheet('In this chat')) await closeSheet(id, 'In this chat');
  else await tap(id, control('Close panel'), () => !headerPanel(), 'member panel closes');
  await retire();
};
if (innerWidth >= 1024) {
  await headerOpen('headers.helper-pill', active('button[title$="open “In this chat”"]'));
  await headerClose('headers.helper-pill-close');
} else {
  await headerOpen('headers.guest-manage', control('Manage'));
  await headerClose('headers.guest-manage-close');

  view.guests = [headerInvite];
  emit();
  await until(() => control('Review') && !control('Manage'), 'single invited helper in phone bar');
  await headerOpen('headers.guest-review', control('Review'));
  await headerClose('headers.guest-review-close');

  view.guests = [headerGuest];
  emit();
  const dismiss = () => active('button[title="Stops new messages. What was already shared stays with them."]');
  await until(dismiss, 'single dismissible guest in phone bar');
  const pendingDismissal = brief(() => dismiss()?.disabled && dismiss().textContent.trim() === 'Dismissing…');
  await tap('headers.guest-dismiss-refused', dismiss(), pendingDismissal, 'exact guest shows dismissal pending',
    () => headerEnds === 1 && headerGuest.state === 'active' && dismiss()?.disabled === false &&
      visibleText('Synthetic guest dismissal refused'));
  await tap('headers.guest-dismiss-retry', dismiss(), pendingDismissal, 'exact guest shows retry pending',
    () => headerEnds === 2 && headerGuest.state === 'dismissed' && !dismiss());
}

await retire();
const headerBar = () => active('[data-part="topic-bar"]');
const headerChip = topic => control(new RegExp('^' + topic.title + ', .*open topic, menu$'), headerBar());
const headerCurrent = topic => !!headerBar() && onScreen(headerChip(topic));
const headerSelectTopic = async topic => {
  await tap('headers.all-' + topic.id[0], control(/^All topics \(/, headerBar()),
    () => !!sheet('All topics'), 'topic directory opens');
  const pick = () => control(new RegExp('^' + topic.title + ','), sheet('All topics'));
  if (topic.state === 'done') {
    await tap('headers.filter-done', control(/^Done/, sheet('All topics')),
      () => onScreen(pick()), 'done topics reveal the merged source');
  }
  await tap('headers.pick-' + topic.id[0], pick(),
    () => !sheet('All topics') && headerCurrent(topic),
    'directory closes and the chosen topic becomes current');
  await retire();
};
await headerSelectTopic(headerTopic);
const headerNeeds = () => active('[data-part="topic-needs-bar"]');
const headerHandled = 'Mark as handled?';
await tap('headers.bar-handle', control('Mark as handled', headerNeeds()),
  () => !!sheet(headerHandled), 'single request opens its handling confirmation');
await closeSheet('headers.bar-handle-cancel', headerHandled);
await tap('headers.bar-review', control('Review item', headerNeeds()),
  () => sheet('Needs your attention')?.textContent.includes(headerRequest.body), 'review shows the exact pending task');
await tap('headers.sheet-handle', control('Mark as handled', sheet('Needs your attention')),
  () => !!sheet(headerHandled), 'exact pending row opens its handling confirmation');
await closeSheet('headers.sheet-handle-cancel', headerHandled);
await closeSheet('headers.bar-review-close', 'Needs your attention');
await retire();
const headerPendingMenu = () => control('Show pending requests (1)');
await tap('headers.pending-menu-open', headerChip(headerTopic), () => !!headerPendingMenu(), 'selected topic menu offers its pending requests');
const headerPendingTitle = 'Pending requests';
await tap('headers.pending-menu-pick', headerPendingMenu(),
  () => sheet(headerPendingTitle)?.textContent.includes(headerRequest.body), 'topic menu shows the exact pending task');
const headerPending = sheet(headerPendingTitle);
await tap('headers.pending-row-open', control(/^Open pending task 1/, headerPending),
  () => headerPending.hasAttribute('data-ending-style') || !headerPending.isConnected,
  'pending list closes at input', () => !headerPending.isConnected &&
    onScreen(active('[data-mid="' + headerRequest.id + '"]')));
await retire();
await headerSelectTopic(headerMoved);
const headerMerged = () => active('section[aria-label="Merged topic"]');
await tap('headers.merged-destination', control('Open ' + headerTopic.title, headerMerged()),
  () => !headerMerged() && headerCurrent(headerTopic),
  'merged source gives way to its exact destination', () => headerCurrent(headerTopic) && !!headerNeeds());

const headerHandle = () => control('Mark as handled', sheet(headerHandled));
await tap('headers.bar-handle-reopen', control('Mark as handled', headerNeeds()),
  () => !!sheet(headerHandled), 'single request opens its handling confirmation');
await tap('headers.bar-handle-refused', headerHandle(),
  brief(() => !sheet(headerHandled) && !control('Mark as handled', headerNeeds() || scope())),
  'exact request becomes non-actionable as its confirmation closes',
  () => headerResolves === 1 && headerRequest.state === 'interrupted' &&
    !!headerNeeds() && !!control('Mark as handled', headerNeeds()) && visibleText('Synthetic topic request handling refused'));
await retire();
await tap('headers.bar-review-retry', control('Review item', headerNeeds()),
  () => sheet('Needs your attention')?.textContent.includes(headerRequest.body), 'exact refused request remains available');
await tap('headers.sheet-handle-retry', control('Mark as handled', sheet('Needs your attention')),
  () => !!sheet(headerHandled), 'exact pending item opens retry confirmation');
await tap('headers.sheet-handle-confirm', headerHandle(),
  brief(() => !sheet(headerHandled) && onScreen(active('[data-dismiss-pending]', sheet('Needs your attention') || scope()))),
  'exact pending sheet row shows handling at input',
  () => headerResolves === 2 && headerRequest.state === 'resolved' && !headerNeeds() && !sheet('Needs your attention'));
await retire();

if (innerWidth < 1024) {
  await tap('headers.group-back', control('Back to chats'), () => onScreen(initialChat()), 'chat list returns');
}
const headerGroupRow = [...root.querySelectorAll('[data-part="chat-row"]')].find(row => row.textContent.includes(headerGroup.title));
const headerGroupView = () => active('[data-part="conversation"][aria-label="' + headerGroup.title + '"]');
await tap('headers.group-open', headerGroupRow,
  () => !!headerGroupView() || !!active('section[aria-label="Opening ' + headerGroup.title + '"]'),
  'selected group opens at input', () => !!headerGroupView()?.querySelector('[data-part="timeline"]'));
for (const [id, item, title] of [
  ['rename', 'Rename group…', 'Rename the group'],
  ['leave', 'Leave group…', 'Leave “' + headerGroup.title + '”?'],
]) {
  await retire();
  const menuItem = () => control(item, active('[role="menu"]') || scope());
  await tap('headers.group-menu-' + id, control('More', headerGroupView()), () => onScreen(menuItem()), 'header menu offers ' + item);
  await tap('headers.group-' + id, menuItem(), () => onScreen(sheet(title)), 'header menu opens the exact group editor or confirmation');
  await closeSheet('headers.group-' + id + '-cancel', title);
}
assert(!reports.apiCalls.some(c => c.path === '/api/groups/manage'), 'opening and cancelling group sheets must not modify membership or title');
