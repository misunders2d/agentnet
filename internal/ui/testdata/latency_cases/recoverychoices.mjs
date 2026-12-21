// Saved messages (NativeRecovery.tsx) over synthetic kept drafts only: one for the open chat
// ("offer") and one for a second, not-yet-loaded chat ("check"). No send, account or native bridge.
const keptKey = 'agentnet.messenger.drafts.' + host.workspace.id;
const savedConv = 'd'.repeat(64), savedPeer = {...view.peer, label: 'Fixture saved peer'};
overview.dms.push({...overview.dms[0], id: savedConv, peer: savedPeer, title: savedPeer.label, unread: 0, last: ''});
const keptHere = 'Fixture kept original here', keptThere = 'Fixture kept original elsewhere', keptLast = 'Fixture kept original to copy';
const keep = (conv, text, rev) => localStorage.setItem(keptKey + '.replaced.v1.' + conv + '.' + rev,
  JSON.stringify({version: 1, conversation: conv, draft: {text}, revision: rev}));
keep(view.id, keptHere, 'rc-here');
keep(savedConv, keptThere, 'rc-there');
keep(view.id, keptLast, 'rc-last');
const recoveryAPI = host.api;
host.api = async (path, body) => {
  if (body === undefined && path.startsWith('/api/dm?') && new URL(path, location.href).searchParams.get('id') === savedConv) {
    // Slow history read: Open chat must still answer at input, not after history arrives.
    await pause(1400);
    return clone({...view, id: savedConv, peer: savedPeer, title: savedPeer.label, messages: view.messages.slice(-3)});
  }
  return recoveryAPI(path, body);
};

// --- actions ---
// Draft-changing choices are local: they write no request. Each proves the exact saved original
// and the exact newer composer draft separately from the immediate on-screen effect.
await chat();
const recovery = () => sheet('Saved messages');
const section = value => [...(recovery()?.querySelectorAll('section') || [])].find(s => s.textContent.includes(value));
const keptRaw = (conv, rev) => localStorage.getItem(keptKey + '.replaced.v1.' + conv + '.' + rev);
// Opening a chat may mark it read; no send or retry may ever leave from these choices.
const sends = () => reports.apiCalls.filter(c => c.method === 'write' && /send|retry/.test(c.path)).length;
const noWrites = () => sends() === 0;
const alertIn = (box, value) => [...(box?.querySelectorAll('[role="alert"]') || [])].some(el => onScreen(el) && el.textContent.includes(value));
// The modal sheet makes the composer inert, so its exact value is read directly while the sheet is open.
const draftNow = () => scope().querySelector('[data-part="composer-field"] textarea')?.value;
const newer = 'Fixture newer draft typed after restart';
await fill('recoverychoices.type-newer', text(), newer);
await tap('recoverychoices.review', control(/^Saved messages \(3\) · Review$/),
  () => onScreen(recovery()) && !!section(keptHere) && !!section(keptThere) && !!section(keptLast),
  'review lists every exact kept original',
  () => !!control('Put back in draft', section(keptHere)) && !!control('Open chat', section(keptThere)) &&
    !control('Put back in draft', section(keptThere)) && visibleText('Open the chat first to put it back.'));

const refusal = 'There is already a draft in this chat. Keep or send it first, then put this text back.';
await tap('recoverychoices.put-back-refused', control('Put back in draft', section(keptHere)),
  () => alertIn(section(keptHere), refusal), 'newer-draft refusal shows under the exact kept original',
  () => alertIn(section(keptHere), refusal) && draftNow() === newer &&
    JSON.parse(keptRaw(view.id, 'rc-here')).draft.text === keptHere && noWrites());

await tap('recoverychoices.discard-kept', control('Discard', section(keptHere)),
  () => !section(keptHere) && onScreen(section(keptThere)), 'exact kept original leaves the list at input',
  () => !keptRaw(view.id, 'rc-here') && draftNow() === newer && !!keptRaw(savedConv, 'rc-there') && noWrites());

const savedTitle = savedPeer.label;
const savedReady = () => [...root.querySelectorAll('[data-part="conversation"]')].some(s =>
  s.getAttribute('aria-label') === savedTitle && onScreen(s.querySelector('[data-part="timeline"]')));
let d = recovery();
await tap('recoverychoices.open-kept-chat', control('Open chat', section(keptThere)),
  () => d.hasAttribute('data-ending-style') || !d.isConnected,
  'saved-messages sheet leaves for the exact kept chat',
  () => !d.isConnected && savedReady() && draftNow() === '' && !!keptRaw(savedConv, 'rc-there') &&
    (localStorage.getItem(keptKey + '.draft.v1.' + view.id) || '').includes(newer) && noWrites());
await retire();

await tap('recoverychoices.review-loaded', control(/^Saved messages \(2\) · Review$/),
  () => onScreen(recovery()) && !!section(keptThere) && !!section(keptLast), 'review shows the exact remaining kept originals',
  () => !!control('Put back in draft', section(keptThere)) && !visibleText('Open the chat first to put it back.'));
await tap('recoverychoices.put-back', control('Put back in draft', section(keptThere)),
  () => draftNow() === keptThere, 'kept original returns to the empty composer at input',
  () => draftNow() === keptThere && !keptRaw(savedConv, 'rc-there') && !section(keptThere) &&
    onScreen(section(keptLast)) && !!keptRaw(view.id, 'rc-last') && noWrites());
// The real clipboard stays untouched. Check the exact text on both attempts.
const clip = navigator.clipboard;
const copyAttempts = reports.copyAttempts;
clip.writeText = async text => {
  copyAttempts.push({text,nativeEffect:false});
  await pause(writeDelay || 100);
  if(copyAttempts.length===1)throw Error('Synthetic clipboard refusal');
};
const copyButton=()=>control('Copy text',section(keptLast));
const copying=brief(()=>onScreen(control('Copying…',section(keptLast)))&&control('Copying…',section(keptLast)).disabled&&
  !alertIn(section(keptLast),'Couldn’t copy here'));
const preserved=()=>!!keptRaw(view.id,'rc-last')&&draftNow()===keptThere&&noWrites();
await tap('recoverychoices.copy-kept',copyButton(),copying,'copy from the exact saved original starts in the sheet',
  ()=>alertIn(section(keptLast),'Couldn’t copy here')&&copyButton()?.disabled===false&&
    copyAttempts.length===1&&copyAttempts[0].text===keptLast&&preserved());
await tap('recoverychoices.copy-retry',copyButton(),copying,'a new copy clears the previous error on input',
  ()=>onScreen(section(keptLast).querySelector('[role="status"]'))&&section(keptLast).querySelector('[role="status"]').textContent==='Copied'&&
    copyAttempts.length===2&&copyAttempts[1].text===keptLast&&preserved());
