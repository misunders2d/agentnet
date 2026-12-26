// openTools: a message's controls open when its corner button is pointed at
// (features/Message.actions.tsx, Toolbar). A phone width has no such button.
exports.openTools = async row => {
  if (!await row.page().evaluate(() => matchMedia('(min-width: 1024px), (min-width: 640px) and (any-hover: hover) and (any-pointer: fine)').matches)) return;
  await row.locator('[data-message-bubble]').first().hover();
  await row.locator('[data-part=message-tools]').first().hover();
};
// reply: presses Reply on a wide window. Where nobody may react, the corner
// button is the menu, with Reply in it.
exports.reply = async row => {
  await exports.openTools(row);
  if (await row.locator('[data-part=message-tools]').getByRole('button', { name: 'React', exact: true }).count()) return row.getByRole('button', { name: 'Reply', exact: true }).click();
  await row.getByRole('button', { name: 'More actions', exact: true }).click();
  await row.page().locator('[data-message-menu]').getByRole('menuitem', { name: 'Reply', exact: true }).click();
};
