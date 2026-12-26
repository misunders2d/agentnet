// openTools: in a wide window a message's controls open when its corner button
// is pointed at (features/Message.actions.tsx, Toolbar); a narrower one has its
// "…" beside the message and nothing to open.
exports.openTools = async row => {
  if (!await row.page().evaluate(() => matchMedia('(min-width: 1024px)').matches)) return;
  await row.locator('[data-message-bubble]').first().hover();
  await row.locator('[data-part=message-tools]').first().hover();
};
