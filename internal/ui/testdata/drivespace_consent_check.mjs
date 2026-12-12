// MEL-893: the shared Project Space widget keeps an open consent link across
// a background status refresh (a status answer never carries one) until this
// client is connected. A tiny stand-in DOM: the widget only creates, appends
// and replaces elements.
import assert from 'node:assert/strict';
const node = (tag) => ({ tag, children: [], attrs: {}, textContent: '', append(...n) { this.children.push(...n); }, replaceChildren(...n) { this.children = n; }, setAttribute(k, v) { this.attrs[k] = v; }, remove() {} });
globalThis.document = { createElement: node };
const { mountDriveSpace } = await import('../skins/shared/drivespace.mjs');
const container = node('div');
const link = 'https://accounts.google.com/o/oauth2/v2/auth?state=synthetic';
let answer = { enabled: true, configured: true, connected: false };
const provider = { async drive(req) { return req.action === 'status' ? structuredClone(answer) : { ...answer, consent_url: link }; } };
const widget = mountDriveSpace(container, { conv: 'c', provider });
const links = () => { const out = []; const walk = (n) => { if (n.tag === 'a' && n.attrs.href) out.push(n.attrs.href); (n.children || []).forEach(walk); }; walk(container); return out; };
const settle = () => new Promise((r) => setTimeout(r, 0));
await settle();
// Connect Google (no GIS provider): the action answer carries the link.
const find = (n, text) => n.textContent === text ? n : (n.children || []).map((c) => find(c, text)).find(Boolean);
find(container, 'Connect Google').onclick();
await settle();
assert.deepEqual(links().filter((h) => h === link), [link], 'consent link shown');
await widget.refresh();
assert.deepEqual(links().filter((h) => h === link), [link], 'a background status refresh keeps the open consent link');
answer = { ...answer, connected: true, account: 'synthetic@example.invalid' };
await widget.refresh();
assert.deepEqual(links().filter((h) => h === link), [], 'connected: the link is gone');
console.log('Project Space consent link PASS: kept across status refresh, dropped once connected');
