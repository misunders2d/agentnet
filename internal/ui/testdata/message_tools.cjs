// openTools: a message's controls open when its corner button is pointed at
// (features/Message.actions.tsx, Toolbar). A phone width has no such button.
exports.openTools = async row => {
  if (!await row.page().evaluate(() => matchMedia('(min-width: 1024px), (min-width: 640px) and (any-hover: hover) and (any-pointer: fine)').matches)) return;
  await row.locator('[data-message-bubble]').first().hover();
  await row.locator('[data-part=message-tools]').first().hover();
};
