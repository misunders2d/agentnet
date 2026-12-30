const stored = {
  ...view.messages.at(-1), id: '8'.repeat(32), lid: '8'.repeat(32),
  dir: 'out', from: overview.me.address, kind: 'message', origin: 'ui',
  body: 'Fixture stored delivery original', state: 'failed', delivery: 'failed',
  detail: 'send_error:relay_quota: Fixture relay refused custody.', state_text: 'Not sent',
  at: new Date().toISOString(), actions: [], can: [], reactions: [],
};
const diagnosticText = 'Fixture stopped queue original';
view.messages.push({
  ...stored, id: '7'.repeat(32), lid: '7'.repeat(32), body: diagnosticText,
  detail: 'The local queue stopped this message.',
  queued_send: {state: 'needs_review', rev: 1, diagnostic: 'Fixture queue diagnostic'},
}, stored);
overview.role = 'admin';
const recoveryText = 'Fixture preserved draft after restart';
// Android keeps an uncertain send in its device journal. Its retry lives in
// Saved messages, never on an inline row that could duplicate a native write.
const journalRetry = host.platform === 'android';
if (journalRetry) host.android = {
  visible: () => true, onVisibility: () => () => {},
  notificationStatus: async () => ({granted: true, app_granted: true}),
  connection: async () => ({enabled: true}),
};
localStorage.setItem('agentnet.messenger.drafts.' + host.workspace.id + '.replaced.v1.' + view.id + '.fixture',
  JSON.stringify({version: 1, conversation: view.id, draft: {text: recoveryText}, revision: 'fixture'}));
const deliveryAPI = host.api;
let storageAttempts = 0;
const localAttempts = [];
host.api = async (path, body) => {
  if (path === '/api/storage/retry_send') {
    assert(body.conv === view.id && body.id === stored.id, 'storage retry changed the target');
    await pause(170);
    if (++storageAttempts === 1) return {id: stored.id, retried: 0};
  }
  if (path === '/api/dm/send') {
    localAttempts.push(clone(body));
    await pause(220);
    if (localAttempts.length !== 2) throw Error('Fixture local submission unavailable');
  }
  return deliveryAPI(path, body);
};

// --- actions ---
await chat();
const rowFor = value => [...root.querySelectorAll('[data-part="message"]')].find(el => el.textContent.includes(value));
const storedRow = () => root.querySelector('[data-mid="' + stored.id + '"]');
const error = () => storedRow()?.querySelector('[data-send-error="relay_quota"]');
const writes = path => reports.apiCalls.filter(c => c.path === path && c.method === 'write');
const sendWrites = () => writes('/api/dm/send');
const retryWrites = () => writes('/api/storage/retry_send');
const retry = () => error() && control('Retry this message', error());
const pendingRetry = () => error() && control('Queuing retry…', error())?.disabled &&
  retryWrites().at(-1)?.ok === undefined;
const details = () => sheet('Message details');
const openDetails = async (id, button) => {
  await tap(id, button, () => onScreen(details()), 'message details opens at input');
  const technical = details().querySelector('details');
  await tap(id + '-technical', technical.querySelector('summary'),
    () => technical.open && onScreen(technical.querySelector('dl')) &&
      technical.querySelector('dl').textContent.includes(stored.id),
    'technical details show the exact stored message ID');
  await closeSheet(id + '-close', 'Message details');
};
await openDetails('deliverychoices.failed-details', control('Delivery details', error()));
for (const attempt of [1, 2]) {
  await tap('deliverychoices.storage-retry-' + attempt, retry(), brief(pendingRetry),
    'exact stored message shows retry in progress before the result',
    () => retryWrites().length === attempt && retryWrites().at(-1).ok === true &&
      !sendWrites().length && (attempt === 1
        ? !!retry() && visibleText('This stored message cannot be retried safely.')
        : !error() && stored.state === 'queued'));
}
// A message on its way shows a clock beside its time, "Sending" to a screen
// reader; its details open from its menu, as every message's do.
const queued = () => storedRow()?.querySelector('[data-part="message-time"] [data-delivery="queued"]');
await until(() => queued()?.getClientRects().length && onScreen(queued().parentElement), 'exact stored original shows queued');
assert(queued().parentElement.querySelector('.sr-only')?.textContent === 'Sending', 'the queued mark has no words');
await reveal(storedRow());
await tap('deliverychoices.queued-menu', storedRow().querySelector('button:is([aria-label="More actions"],[aria-label="Message actions"])'),
  () => {
    // On short phones the Select text row puts Details below the fold.
    const details = control('Details');
    if (details && !onScreen(details)) details.scrollIntoView({block:'nearest', behavior:'instant'});
    return onScreen(details);
  }, 'the stored message menu offers its details');
await openDetails('deliverychoices.queued-details', control('Details'));

const local = value => rowFor(value)?.querySelector('[data-local-send]');
const recovery = () => sheet('Saved messages');
const savedPair = () => control(/^Saved messages \(2\) · Review$/);
const stage = async value => {
  await fill('deliverychoices.type-' + value.split(' ').at(-1), text(), value);
  await tap('deliverychoices.send-' + value.split(' ').at(-1), control('Send'),
    brief(() => onScreen(local(value)) && local(value).dataset.localSend === 'waiting' && text().value === ''),
    'exact original appears pending and leaves the composer before submission returns',
    () => (journalRetry ? !local(value) && onScreen(savedPair()) && visibleText('Send not confirmed. Saved on this phone') :
      onScreen(local(value)) && local(value).dataset.localSend === 'stopped') &&
      sendWrites().at(-1)?.ok === false && sendWrites().at(-1).request.body === value);
};
const original = 'Fixture local original';
const diagnostic = () => local(diagnosticText)?.querySelector('[data-send-diagnostic]');
await tap('deliverychoices.local-diagnostic', diagnostic()?.querySelector('summary'),
  () => diagnostic()?.open && onScreen(diagnostic().querySelector('code')) &&
    diagnostic().textContent.includes('Fixture queue diagnostic'),
  'technical error expands under the exact retained text');
await stage(original);
if (journalRetry) {
  const entry = () => [...(recovery()?.querySelectorAll('section') || [])].find(el => el.textContent.includes(original));
  await tap('deliverychoices.review-uncertain', savedPair(),
    () => onScreen(entry()) && entry().textContent.includes('Send not yet confirmed'),
    'Saved messages shows the original separately from the older draft');
  await tap('deliverychoices.retry-uncertain', control('Retry saved send', entry()),
    brief(() => control('Retrying…', entry())?.disabled && !sendWrites()[1]?.ok),
    'the same saved send is checking for native admission',
    () => !entry() && sendWrites().length === 2 && sendWrites()[1].ok &&
      localAttempts[0].id === localAttempts[1].id && localAttempts[1].body === original &&
      view.messages.filter(m => m.lid === localAttempts[0].id && m.body === original).length === 1 &&
      visibleText(recoveryText));
  await closeSheet('deliverychoices.close-uncertain', 'Saved messages');
} else {
  await tap('deliverychoices.local-retry', local(original)?.querySelector('[data-send-retry]'),
    brief(() => local(original)?.dataset.localSend === 'waiting' &&
      sendWrites().length === 2 && sendWrites()[1].ok === undefined),
    'retry shows the same message pending before storage confirms',
    () => !local(original) && sendWrites()[1]?.ok === true &&
      rowFor(original)?.textContent.includes('Delivered') &&
      localAttempts[0].id === localAttempts[1].id && localAttempts[1].body === original);
  const discarded = 'Fixture local discarded';
  await stage(discarded);
  await tap('deliverychoices.local-discard', local(discarded)?.querySelector('[data-send-discard]'),
    () => !rowFor(discarded), 'discard removes the exact failed original immediately',
    () => !rowFor(discarded) && text().value === '' && sendWrites().length === 3 &&
      !view.messages.some(m => m.body === discarded));
}
const attempts = journalRetry ? 2 : 3;
await tap('deliverychoices.review-saved', control(/^Saved messages \(1\) · Review$/),
  () => onScreen(recovery()) && visibleText(recoveryText),
  'review shows exact preserved text');
await tap('deliverychoices.restore-draft', control('Put back in draft', recovery()),
  () => onScreen(text()) && text().value === recoveryText,
  'restores preserved text as an editable draft',
  () => !recovery() && text().value === recoveryText && sendWrites().length === attempts &&
    !view.messages.some(m => m.body === recoveryText));
await retire();


Object.assign(stored, {state: 'failed', delivery: 'failed',
  detail: 'send_error:relay_quota: Fixture relay refused custody.', state_text: 'Not sent'});
emit();
await until(error, 'restored synthetic relay failure for storage navigation');
const storagePage = () => !scope().querySelector('[data-card]:not([inert])') &&
  visibleText('What AgentNet keeps and where.');
await tap('deliverychoices.open-storage', control('Open Storage', error()),
  storagePage, 'Storage opens from the exact failed message',
  () => storagePage() && retryWrites().length === 2 &&
    sendWrites().length === attempts);
await until(() => !scope().querySelector('[data-card]'), 'previous phone card retires');
const draftBack = () => onScreen(text()) && text().value === recoveryText;
await tap('deliverychoices.return-with-draft', control(/^Chats\b/),
  draftBack, 'Chats returns to the same conversation and restored text',
  () => draftBack() && onScreen(error()) && retryWrites().length === 2 &&
    sendWrites().length === attempts && !view.messages.some(m => m.body === recoveryText));
