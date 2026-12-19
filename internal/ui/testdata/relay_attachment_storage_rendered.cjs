// Actual component, shared Sheet/Button and source CSS over a synthetic captured
// host. No relay account, real attachments, provider calls or generated assets.
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), http = require('node:http');
const { createRequire } = require('node:module'), { execFileSync } = require('node:child_process');
const webDir = path.resolve(__dirname, '../web'), web = createRequire(path.join(webDir, 'package.json'));
const { chromium } = require(process.env.AGENTNET_PLAYWRIGHT);
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agentnet-relay-storage-render-'));
const entry = `
import React from 'react';
import {createRoot} from 'react-dom/client';
import {OwnedContext} from './src/owned';
import {RelayAttachmentStorage} from './src/features/RelayAttachmentStorage';
const base=()=>({can_admin:true,configured:true,connected:false,state:'local',local:{files:4,bytes:4096},remote:{files:0,bytes:0},pending:{files:4,bytes:4096},remote_only_files:0,migration:{running:false,files:0,bytes:0,total_files:0,total_bytes:0}});
const root=document.getElementById('root'),app=document.getElementById('app'),portals=document.getElementById('portals');
const react=createRoot(app),listeners=new Set();
window.fixture={calls:[],status:base(),base,active:true,platform:'browser',deferGet:new URLSearchParams(location.search).has('loading'),deferAction:false,error:'',nextConsent:'',
 real:new URLSearchParams(location.search).has('real'),held:[],holdAll:false,hang:false,inFlight:0,maxInFlight:0,set(v){this.status=v;this.emit();},emit(hint){for(const fn of listeners)fn({type:'change',seq:1,...(hint?{hint}:{})});}};
const consent='https://accounts.google.com/o/oauth2/v2/auth?client_id=synthetic-public&state=synthetic';
function makeHost(id){return {platform:fixture.platform,listen(fn){listeners.add(fn);return()=>listeners.delete(fn)},async api(url,body){
 fixture.calls.push({id,url,body});if(url!=='/api/storage/attachments')throw Error('Unexpected endpoint '+url);
 if(fixture.real){const r=await fetch(url,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});if(!r.ok)throw Error((await r.text()).trim()||r.statusText);return r.json();}
 if(body&&fixture.hangAction)return new Promise(()=>{});
 if(!body&&fixture.hang)return new Promise(()=>{});
 if(!body&&fixture.holdAll){fixture.inFlight++;fixture.maxInFlight=Math.max(fixture.maxInFlight,fixture.inFlight);const result=structuredClone(fixture.status);return new Promise(resolve=>fixture.held.push(()=>{fixture.inFlight--;resolve(result);}));}
 if(!body){const result=structuredClone(fixture.status);if(fixture.deferGet){fixture.deferGet=false;return new Promise(resolve=>fixture.resolveRead=()=>resolve(result));}if(fixture.error)throw Error(fixture.error);return result;}
 const response=()=>{if(body.action==='connect')return {...fixture.status,consent_url:fixture.nextConsent||consent};
 if(body.confirm!==true)throw Error('Confirmation missing');
 if(body.action==='move'){fixture.status={...fixture.status,state:'migrating',migration:{running:true,files:0,bytes:0,total_files:fixture.status.local.files,total_bytes:fixture.status.local.bytes}};return structuredClone(fixture.status);}
 if(body.action==='disconnect'){if(fixture.status.remote_only_files)throw Error('Remote-only copies still exist');fixture.status={...fixture.status,connected:false,state:'local'};return structuredClone(fixture.status);}
 throw Error('Unknown action');};
 if(fixture.deferAction){fixture.deferAction=false;const result=response();return new Promise(resolve=>fixture.resolveAction=()=>resolve(result));}
 // A held write answers only when the test settles it: with the relay's
 // refusal (fixture.refuse) or its normal answer, like a slow relay.
 if(fixture.holdAction){fixture.holdAction=false;return new Promise((resolve,reject)=>fixture.settleAction=refusal=>{fixture.settleAction=null;if(refusal)reject(Error(refusal));else{try{resolve(response());}catch(e){reject(e);}}});}
 return response();
 }};}
let host=makeHost('one');
// Stable activity callback prevents a fixture rerender from creating an
// artificial effect change; real DriveSettings uses useCallback as well.
const isActive=()=>fixture.active;
const mount=()=>react.render(<OwnedContext.Provider value={{root,app,portals}}><RelayAttachmentStorage host={host} isActive={isActive}/></OwnedContext.Provider>);
fixture.switchHost=(id='two')=>{host=makeHost(id);mount();};
fixture.useAndroid=()=>{fixture.platform='android';host=makeHost('android');mount();};
mount();
`;
// AGENTNET_RELAY_STORAGE_SKIN=office: Office's overlay over Comic's source, as build.sh makes it.
const skin = process.env.AGENTNET_RELAY_STORAGE_SKIN === 'office' ? 'office' : 'comic';
let srcRoot = webDir;
if (skin === 'office') {
  srcRoot = path.join(work, 'office');
  fs.cpSync(path.join(webDir, 'src'), path.join(srcRoot, 'src'), { recursive: true });
  const overlay = path.resolve(webDir, '../skins/office/overlay');
  for (const f of fs.readdirSync(overlay)) fs.copyFileSync(path.join(overlay, f), path.join(srcRoot, 'src/skin', f));
  fs.symlinkSync(path.join(webDir, 'node_modules'), path.join(srcRoot, 'node_modules'), 'dir');
}
const bundle = web('esbuild').buildSync({ stdin: { contents: entry, resolveDir: srcRoot, loader: 'tsx' }, bundle: true, format: 'esm', platform: 'browser', target: 'es2022', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' }, write: false, logLevel: 'silent' }).outputFiles[0].text;
const cssFile = path.join(work, 'style.css');
execFileSync(path.join(webDir, 'node_modules/.bin/tailwindcss'), ['-i', path.join(srcRoot, 'src/styles.css'), '-o', cssFile, '--minify'], { cwd: srcRoot, stdio: 'pipe' });
const css = fs.readFileSync(cssFile, 'utf8') + '\nbody{margin:0}.fixture{max-width:720px;margin-inline:auto;padding:16px}.an-root{height:auto;min-height:100vh}.an-app{height:auto}';
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://fixture');
  if (req.method !== 'GET') { res.writeHead(405).end(); return; }
  if (url.pathname === '/') { res.setHeader('Content-Type', 'text/html'); res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Relay attachment storage fixture</title><link rel="icon" href="data:,"><link rel="stylesheet" href="/style.css"><div id="root" class="an-root" data-theme="' + (url.searchParams.get('theme') === 'dark' ? 'dark' : 'light') + '"><div class="fixture"><div id="app" class="an-app"></div></div><div id="portals"></div></div><script type="module" src="/fixture.mjs"></script>'); return; }
  if (url.pathname === '/fixture.mjs') { res.setHeader('Content-Type', 'text/javascript'); res.end(bundle); return; }
  if (url.pathname === '/style.css') { res.setHeader('Content-Type', 'text/css'); res.end(css); return; }
  if (url.pathname === '/api/storage/attachments') { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ can_admin: true, configured: true, connected: false, state: 'local', local: { files: 4, bytes: 4096 }, remote: { files: 0, bytes: 0 }, pending: { files: 4, bytes: 4096 }, remote_only_files: 0, migration: { running: false, files: 0, bytes: 0, total_files: 0, total_bytes: 0 } })); return; }
  res.writeHead(404).end();
});

function contrast(a, b) {
  const luminance = rgb => {
    const v = rgb.match(/[\d.]+/g).slice(0, 3).map(Number).map(n => n / 255).map(n => n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4);
    return v[0] * .2126 + v[1] * .7152 + v[2] * .0722;
  };
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + .05) / (Math.min(x, y) + .05);
}

// Android regression (owner's Play app, v0.11.12): a history copy's burst of
// change events started one relay read each; Chromium rejected the excess
// queued requests ("Failed to fetch") and superseded reads left the button on
// "Refreshing…". Reads stay bounded, a failure names this card truthfully,
// background reads never lock Refresh, and Refresh retries.
// MEL-892/893: each admin state has one plain headline; Reconnect is always
// there (a warning when the login is dead); healthy facts come first and the
// technical detail sits in Details; a background read keeps an open consent
// link until the relay says that consent is over; progress never reads
// "2 files of 1".
async function stateTour(page, panel, set, width, theme) {
  const headline = () => panel.locator('[role="status"]').first();
  const reconnect = panel.getByRole('button', { name: 'Reconnect Google Drive', exact: true });
  const textContrast = async () => {
    const colors = await panel.evaluate(root => {
      const background = e => { for (let node = e; node; node = node.parentElement) { const color = getComputedStyle(node).backgroundColor; if (color !== 'rgba(0, 0, 0, 0)') return color; } return 'rgb(255, 255, 255)'; };
      return [...root.querySelectorAll('p,dt,dd,span,a,button:not([disabled])')].filter(e => e.textContent.trim()).map(e => ({ text: getComputedStyle(e).color, background: background(e), what: e.textContent.slice(0, 40) }));
    });
    for (const c of colors) assert.ok(contrast(c.text, c.background) >= 4.5, 'text contrast ' + JSON.stringify(c));
  };
  // Expired login: a warning headline and Reconnect, nothing that needs the dead login.
  await set({ connected: true, state: 'needs_reconnect', notice: 'Google no longer accepts this relay’s saved login.', remote_only_files: 2, remote: { files: 2, bytes: 2048 } });
  await panel.getByText('Google Drive login expired', { exact: true }).waitFor();
  assert.equal(await headline().getAttribute('data-tone'), 'warn');
  assert.equal(await reconnect.isDisabled(), false, 'Reconnect is always offered when the login is dead');
  assert.equal(await panel.getByRole('button', { name: /Move existing|Retry moving/ }).count(), 0);
  await textContrast();
  if (process.env.AGENTNET_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.AGENTNET_SCREENSHOTS, `relay-storage-expired-${width}-${theme}.png`) });
  // Healthy: account, Drive space and files up front; Reconnect stays; Disconnect only when safe.
  await set({ connected: true, state: 'connected', local: { files: 0, bytes: 0 }, pending: { files: 0, bytes: 0 }, account: { email: 'synthetic-admin@example.invalid', name: 'Synthetic admin' }, folder: { id: 'synthetic', name: 'SYNTHETIC_FOLDER_NAME' }, drive_space: { used: 1024, limit: 4096 }, migration: { running: false, files: 2, bytes: 2048, total_files: 1, total_bytes: 1024, finished_at: Date.UTC(2026, 11, 1) } });
  await panel.getByText('Google Drive connected', { exact: true }).waitFor();
  assert.equal(await headline().getAttribute('data-tone'), 'plain');
  const facts = panel.locator('[data-part="relay-storage-facts"]');
  assert.match(await facts.innerText(), /synthetic-admin@example\.invalid/);
  assert.match(await facts.innerText(), /1 KiB of 4 KiB used/);
  assert.match(await facts.innerText(), /All attachments are stored safely/);
  assert.equal(await reconnect.isDisabled(), false, 'Reconnect stays available while healthy');
  assert.equal(await panel.getByRole('button', { name: 'Disconnect Drive…', exact: true }).isDisabled(), false, 'safe Disconnect is offered');
  assert.doesNotMatch(await panel.innerText(), /SYNTHETIC_FOLDER_NAME|Last move|On the relay/, 'technical details wait in Details');
  const details = panel.getByRole('button', { name: 'Details', exact: true });
  await details.click();
  await panel.getByText('SYNTHETIC_FOLDER_NAME', { exact: true }).waitFor();
  const opened = await panel.innerText();
  assert.match(opened, /Last move/);
  assert.match(opened, /2 files of 2 files verified/);
  assert.doesNotMatch(opened, /2 files of 1 file\b/, 'never "2 files of 1"');
  await textContrast();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  if (process.env.AGENTNET_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.AGENTNET_SCREENSHOTS, `relay-storage-healthy-${width}-${theme}.png`) });
  await details.click();
  // A Drive that is full, or unavailable: one plain headline each.
  await set({ connected: true, state: 'offline', storage_full: true });
  await panel.getByText('Google Drive is full', { exact: true }).waitFor();
  assert.equal(await headline().getAttribute('data-tone'), 'warn');
  await set({ connected: true, state: 'offline' });
  await panel.getByText('Google Drive is unavailable', { exact: true }).waitFor();
  // Reconnecting from healthy: background reads keep the link while the relay
  // says the consent is open, and drop it once it says it is over.
  await set({ connected: true, state: 'connected', consent_pending: false });
  const started = Date.now();
  await reconnect.click();
  const link = panel.getByRole('link', { name: 'Continue to Google', exact: true });
  await link.waitFor();
  assert.ok(Date.now() - started < 1100, 'consent link shown within the feedback bound');
  await set({ connected: true, state: 'connected', consent_pending: true });
  await page.evaluate(() => { fixture.emit(); fixture.emit(); });
  await page.waitForFunction(() => fixture.calls.filter(c => !c.body).length > 0);
  await page.evaluate(() => new Promise(requestAnimationFrame));
  assert.equal(await link.count(), 1, 'a background read keeps the open consent link');
  await set({ connected: true, state: 'connected', consent_pending: false });
  await link.waitFor({ state: 'detached' });
  await reconnect.waitFor();
}

async function burstAndFailures(browser, origin) {
  const context = await browser.newContext({ viewport: { width: 390, height: 900 }, reducedMotion: 'reduce' }), page = await context.newPage(), errors = [];
  page.setDefaultTimeout(5000);
  page.on('pageerror', e => errors.push(e.message));
  await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  // A genuine network-level rejection of the real request, as on the phone.
  await page.route('**/api/storage/attachments', route => route.abort('failed'));
  await page.clock.install();
  await page.goto(origin + '/?real=1');
  const panel = page.locator('[data-part="relay-attachment-storage"]');
  const refresh = panel.getByRole('button', { name: 'Refresh storage status', exact: true });
  const alert = panel.getByRole('alert');
  await alert.waitFor();
  assert.equal(await alert.innerText(), 'Workspace attachment status couldn’t be read just now. Refresh to try again.');
  assert.equal(await refresh.isDisabled(), false, 'a failed read leaves Refresh usable');
  // A burst of change events while reads are held: at most two in flight,
  // one follow-up for the rest, and Refresh never locks or relabels.
  await page.evaluate(() => { fixture.real = false; fixture.holdAll = true; fixture.calls.length = 0; for (let i = 0; i < 300; i++) fixture.emit(); });
  await page.waitForFunction(() => fixture.held.length === 2);
  assert.equal(await page.evaluate(() => fixture.calls.length), 2, 'a 300-event burst starts two reads, not 300');
  assert.equal(await refresh.isDisabled(), false, 'background reads never disable Refresh');
  assert.equal(await alert.count(), 1, 'the earlier failure stays until a read answers');
  await page.evaluate(() => { const held = fixture.held.splice(0); for (const done of held) done(); });
  await page.waitForFunction(() => fixture.held.length === 1);
  assert.equal(await page.evaluate(() => fixture.calls.length), 3, 'the burst coalesces into exactly one follow-up read');
  await page.evaluate(() => { fixture.holdAll = false; fixture.held.splice(0).forEach(done => done()); });
  await panel.getByText('Attachments stored on this relay', { exact: true }).waitFor();
  await alert.waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => fixture.maxInFlight), 2);
  // Steady traffic, as during a long copy: events keep arriving while reads
  // answer one by one. A fresh workspace's status still appears, and a
  // pressed Refresh returns, before the events stop.
  await page.evaluate(() => { fixture.holdAll = true; fixture.held.length = 0; fixture.inFlight = 0; fixture.switchHost(); });
  await page.waitForFunction(() => fixture.held.length === 1);
  await panel.getByText('Reading attachment storage…', { exact: true }).waitFor();
  const steady = async rounds => { for (let i = 0; i < rounds; i++) { await page.evaluate(() => { fixture.emit(); fixture.emit(); fixture.held.shift()(); }); await page.waitForTimeout(10); } };
  await steady(10);
  await panel.getByText('Attachments stored on this relay', { exact: true }).waitFor();
  assert.ok(await page.evaluate(() => fixture.held.length) >= 1, 'status appears while reads are still in flight');
  await refresh.click();
  await panel.getByRole('button', { name: 'Refreshing…', exact: true }).waitFor();
  await steady(10);
  await refresh.waitFor();
  assert.ok(await page.evaluate(() => fixture.held.length) >= 1, 'Refresh returns while events continue');
  assert.ok(await page.evaluate(() => fixture.maxInFlight) <= 3, 'steady traffic keeps at most two background reads plus one manual read in flight');
  await page.evaluate(() => { fixture.holdAll = false; fixture.held.splice(0).forEach(done => done()); });
  await alert.waitFor({ state: 'detached' });
  // Refresh after another real network failure: the press clears the old
  // error and shows "Refreshing…" at once, then the retry succeeds.
  await page.evaluate(() => { fixture.real = true; });
  await refresh.click();
  await alert.waitFor();
  await page.unroute('**/api/storage/attachments');
  await page.evaluate(() => { fixture.real = false; fixture.deferGet = true; fixture.resolveRead = null; });
  const feedback = await page.evaluate(() => new Promise(resolve => {
    const card = document.querySelector('[data-part="relay-attachment-storage"]');
    const button = [...card.querySelectorAll('button')].find(e => e.textContent === 'Refresh storage status');
    const started = performance.now();
    const shown = () => button.textContent === 'Refreshing…' && !card.querySelector('[role="alert"]');
    const watch = new MutationObserver(() => { if (shown()) { watch.disconnect(); resolve(performance.now() - started); } });
    watch.observe(card, { subtree: true, childList: true, characterData: true, attributes: true });
    button.click();
  }));
  assert.ok(feedback < 1100, 'Refresh feedback ' + feedback + ' ms');
  assert.equal(await alert.count(), 0, 'pressing Refresh removes the old error immediately');
  await panel.getByRole('button', { name: 'Refreshing…', exact: true }).waitFor();
  await page.evaluate(() => fixture.resolveRead());
  await refresh.waitFor();
  await page.evaluate(() => { fixture.real = true; });
  await refresh.click();
  await refresh.waitFor();
  assert.equal(await alert.count(), 0, 'a real read through fetch succeeds after the failure');
  // A read that never answers ends in a truthful state within the bound.
  await page.evaluate(() => { fixture.real = false; fixture.hang = true; });
  await refresh.click();
  await panel.getByRole('button', { name: 'Refreshing…', exact: true }).waitFor();
  await page.clock.runFor(30_000);
  await alert.waitFor();
  assert.equal(await alert.innerText(), 'No answer about workspace attachments yet. Refresh to try again.');
  assert.equal(await refresh.isDisabled(), false);
  await page.evaluate(() => { fixture.hang = false; });
  await refresh.click();
  await alert.waitFor({ state: 'detached' });
  await refresh.waitFor();
  // Refresh pressed while two background reads hang: it starts its own read
  // at once, and the earlier reads' timeouts never bring back an error.
  await page.evaluate(() => { fixture.hang = true; fixture.calls.length = 0; fixture.emit(); fixture.emit(); });
  await page.waitForFunction(() => fixture.calls.length === 2);
  await page.clock.runFor(5_000);
  await refresh.click();
  await page.waitForFunction(() => fixture.calls.length === 3);
  await page.clock.runFor(25_500);
  assert.equal(await alert.count(), 0, 'reads started before the press cannot show their timeout');
  await panel.getByRole('button', { name: 'Refreshing…', exact: true }).waitFor();
  await page.clock.runFor(5_000);
  await alert.waitFor();
  assert.equal(await alert.count(), 1);
  assert.equal(await alert.innerText(), 'No answer about workspace attachments yet. Refresh to try again.');
  assert.equal(await refresh.isDisabled(), false, 'Refresh is usable when its own read ends');
  await page.evaluate(() => { fixture.hang = false; });
  await refresh.click();
  await alert.waitFor({ state: 'detached' });
  // A queued follow-up of a replaced workspace never starts.
  await page.evaluate(() => { fixture.holdAll = true; fixture.held.length = 0; fixture.switchHost('old'); });
  await page.waitForFunction(() => fixture.held.length === 1);
  await page.evaluate(() => { fixture.emit(); fixture.emit(); });
  await page.waitForFunction(() => fixture.held.length === 2);
  await page.evaluate(() => { fixture.oldReads = fixture.held.splice(0); fixture.holdAll = false; fixture.switchHost('new'); });
  await page.waitForFunction(() => fixture.calls.some(c => c.id === 'new'));
  await page.evaluate(() => fixture.oldReads.forEach(done => done()));
  await panel.getByText('Attachments stored on this relay', { exact: true }).waitFor();
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 0)));
  assert.equal(await page.evaluate(() => fixture.calls.filter(c => c.id === 'old').length), 2, 'no follow-up read after its workspace was replaced');
  // An action that never answers releases the card at the bound with a
  // truthful message, and background reads do not clear that message.
  await page.evaluate(() => { fixture.status = { ...fixture.base(), connected: true, state: 'connected' }; fixture.hangAction = true; fixture.emit(); });
  const move = panel.getByRole('button', { name: 'Move existing attachments…', exact: true });
  await page.waitForFunction(() => [...document.querySelectorAll('button')].find(e => e.textContent === 'Move existing attachments…')?.disabled === false);
  await move.click();
  const dialog = page.getByRole('dialog', { name: 'Move existing relay attachments?', exact: true });
  await dialog.getByRole('button', { name: 'Move attachments', exact: true }).click();
  await panel.getByRole('button', { name: 'Starting move…', exact: true }).waitFor();
  assert.equal(await refresh.isDisabled(), true);
  await page.clock.runFor(30_000);
  await alert.waitFor();
  assert.equal(await alert.innerText(), 'No answer about this change yet. Refresh to see whether it happened.');
  assert.equal(await refresh.isDisabled(), false, 'a silent action does not lock the card');
  const beforeEvents = await page.evaluate(() => fixture.calls.length);
  for (let i = 0; i < 5; i++) await page.evaluate(() => fixture.emit());
  await page.waitForFunction(n => fixture.calls.length > n, beforeEvents);
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 0)));
  assert.equal(await alert.innerText(), 'No answer about this change yet. Refresh to see whether it happened.', 'background reads keep the action error');
  // An action rejected at the network says it could not be confirmed.
  await page.evaluate(() => { fixture.hangAction = false; });
  await refresh.click();
  await alert.waitFor({ state: 'detached' });
  await page.route('**/api/storage/attachments', route => route.abort('failed'));
  await page.evaluate(() => { fixture.real = true; });
  await move.click();
  await dialog.getByRole('button', { name: 'Move attachments', exact: true }).click();
  await alert.waitFor();
  assert.equal(await alert.innerText(), 'This change couldn’t be confirmed. Refresh to see whether it happened.');
  await page.unroute('**/api/storage/attachments');
  await page.evaluate(() => { fixture.real = false; });
  await refresh.click();
  await alert.waitFor({ state: 'detached' });
  assert.deepEqual(errors, []);
  await context.close();
  console.log(`390 light burst PASS (Refresh feedback ${Math.round(feedback)} ms): real fetch failure is named truthfully, 300 change events → 2 reads + 1 follow-up, steady events still land reads and return Refresh, Refresh stays usable, clears the error at once and retries; a silent read ends at the 30 s bound; Refresh over hung reads owns its own result; no follow-up after a workspace change; silent/failed actions release the card and keep their message (${skin})`);
}

// Held relay writes (the latency fixture's 1100 ms write hold): Move and
// Disconnect each show their own pending state at once, before the relay
// answers; a refusal then names the relay's reason, keeps the connection and
// its files, and leaves the action ready to try again. Nothing claims the
// move started or the Drive was disconnected before the relay says so.
async function heldActions(browser, origin) {
  const context = await browser.newContext({ viewport: { width: 390, height: 900 }, reducedMotion: 'reduce' }), page = await context.newPage(), errors = [];
  page.setDefaultTimeout(5000);
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(origin + '/?theme=light');
  const panel = page.locator('[data-part="relay-attachment-storage"]');
  await page.evaluate(() => fixture.set({ ...fixture.base(), connected: true, state: 'connected' }));
  await panel.getByText('Google Drive connected', { exact: true }).waitFor();
  const button = name => panel.getByRole('button', { name, exact: true });
  await button('Move existing attachments…').waitFor();
  await page.waitForFunction(() => [...document.querySelectorAll('button')].find(e => e.textContent === 'Move existing attachments…')?.disabled === false);
  // Time from the confirming press to the pending state, with the write still held.
  const press = (dialogTitle, confirmName, pending) => page.evaluate(([dialogTitle, confirmName, pending]) => new Promise((resolve, reject) => {
    const card = document.querySelector('[data-part="relay-attachment-storage"]');
    const dialog = [...document.querySelectorAll('[role="dialog"]')].find(d => d.textContent.includes(dialogTitle));
    const confirm = dialog && [...dialog.querySelectorAll('button')].find(e => e.textContent === confirmName);
    if (!confirm) { reject(Error('missing ' + confirmName)); return; }
    const shown = () => { const b = [...card.querySelectorAll('button')].find(e => e.textContent === pending); return !!b && b.disabled && !card.querySelector('[role="alert"]'); };
    const started = performance.now();
    const watch = new MutationObserver(() => { if (shown()) { watch.disconnect(); clearTimeout(bound); resolve(performance.now() - started); } });
    const bound = setTimeout(() => { watch.disconnect(); reject(Error(`no "${pending}" within 3000 ms; card: ${card.innerText.replace(/\s+/g, ' ')}`)); }, 3000);
    watch.observe(card, { subtree: true, childList: true, characterData: true, attributes: true });
    confirm.click();
  }), [dialogTitle, confirmName, pending]);
  const rows = [];
  for (const [action, opener, dialogTitle, confirmName, pending, refusal] of [
    ['move', 'Move existing attachments…', 'Move existing relay attachments?', 'Move attachments', 'Starting move…', 'Synthetic Drive move unavailable; real relay/Google authorization required'],
    ['disconnect', 'Disconnect Drive…', 'Disconnect this relay’s Drive?', 'Disconnect Drive', 'Disconnecting…', 'Synthetic Drive disconnect unavailable; real relay/Google authorization required'],
  ]) {
    const before = await page.evaluate(() => fixture.calls.filter(c => c.body).length);
    await button(opener).click();
    await page.getByRole('dialog', { name: dialogTitle, exact: true }).waitFor();
    await page.evaluate(() => { fixture.holdAction = true; fixture.settleAction = null; });
    const local = await press(dialogTitle, confirmName, pending);
    assert.ok(local < 1100, `${action} pending feedback ${local} ms`);
    await page.waitForFunction(() => typeof fixture.settleAction === 'function');
    // Still held: pending only. No refusal, no progress, no disconnected state, no second write.
    await page.getByRole('dialog', { name: dialogTitle, exact: true }).waitFor({ state: 'hidden' });
    assert.equal(await panel.getByRole('alert').count(), 0, 'no refusal before the relay answers');
    assert.equal(await panel.getByRole('progressbar').count(), 0, 'no migration claimed while held');
    await panel.getByText('Google Drive connected', { exact: true }).waitFor();
    assert.equal(await button('Refresh storage status').isDisabled(), true, 'the card is locked while its change is pending');
    assert.equal(await page.evaluate(() => fixture.calls.filter(c => c.body).length), before + 1, 'one write per press');
    assert.deepEqual(await page.evaluate(() => fixture.calls.filter(c => c.body).at(-1).body), { action, confirm: true });
    // The relay refuses: its reason, the connection kept, the action back.
    await page.evaluate(refusal => fixture.settleAction(refusal), refusal);
    await panel.getByRole('alert').getByText(refusal, { exact: true }).waitFor();
    await panel.getByText('Google Drive connected', { exact: true }).waitFor();
    assert.equal(await panel.getByRole('progressbar').count(), 0);
    await button(opener).waitFor();
    assert.equal(await button(opener).isDisabled(), false, `${action} can be tried again`);
    assert.equal(await button(pending).count(), 0);
    rows.push(`${action} pending ${Math.round(local)} ms, refusal shown after relay answer`);
  }
  // Retry after the refusal succeeds and clears the old error at once.
  await button('Disconnect Drive…').click();
  await page.getByRole('dialog', { name: 'Disconnect this relay’s Drive?', exact: true }).waitFor();
  await page.evaluate(() => { fixture.holdAction = true; fixture.settleAction = null; });
  await press('Disconnect this relay’s Drive?', 'Disconnect Drive', 'Disconnecting…');
  assert.equal(await panel.getByRole('alert').count(), 0, 'a new attempt removes the old refusal at once');
  await page.waitForFunction(() => typeof fixture.settleAction === 'function');
  await page.evaluate(() => fixture.settleAction());
  await panel.getByText('Attachments stored on this relay', { exact: true }).waitFor();
  assert.equal(await panel.getByRole('alert').count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
  console.log(`${skin} 390 light held writes PASS: ${rows.join('; ')}; retry disconnects only after the relay answers`);
}

(async () => {
  let browser;
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + server.address().port;
    browser = await chromium.launch({ headless: true, executablePath: process.env.AGENTNET_CHROMIUM || '/usr/bin/chromium' });
    await burstAndFailures(browser, origin);
    await heldActions(browser, origin);
    const focused = process.env.AGENTNET_RELAY_STORAGE_FOCUS === 'move';
    const memberOnly = process.env.AGENTNET_RELAY_STORAGE_FOCUS === 'member';
    const views = focused || memberOnly ? [[1280, 'dark'], [390, 'light']] : [1280, 390, 320].flatMap(width => ['light', 'dark'].map(theme => [width, theme]));
    for (const [width, theme] of views) {
      const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce' }), page = await context.newPage(), errors = [], external = [];
      page.setDefaultTimeout(5000);
      await context.route('**/*', route => { if (new URL(route.request().url()).origin === origin) return route.continue(); external.push(route.request().url()); return route.abort(); });
      page.on('pageerror', e => errors.push(e.message));
      page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
      await page.goto(origin + '/?theme=' + theme + '&loading=1');
      const panel = page.locator('[data-part="relay-attachment-storage"]');
      const set = patch => page.evaluate(patch => fixture.set({ ...fixture.base(), ...patch }), patch);
      const mutations = () => page.evaluate(() => fixture.calls.filter(c => c.body));
      await panel.getByText('Reading attachment storage…', { exact: true }).waitFor();
      assert.equal(await panel.getByRole('button').count(), 1, 'unknown status grants no admin actions');
      assert.equal(await panel.getByRole('button').isDisabled(), true);
      await page.evaluate(() => fixture.resolveRead());
      await panel.getByText('Attachments stored on this relay', { exact: true }).waitFor();
      // Background updates keep the existing controls steady and usable.
      const refreshButton = panel.getByRole('button', { name: 'Refresh storage status', exact: true });
      await page.evaluate(() => { fixture.resolveRead = null; fixture.deferGet = true; fixture.emit(); });
      await page.waitForFunction(() => typeof fixture.resolveRead === 'function');
      if (process.env.AGENTNET_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.AGENTNET_SCREENSHOTS, `relay-storage-background-${width}-${theme}.png`) });
      assert.equal(await refreshButton.count(), 1, 'background refresh does not change the button label');
      assert.equal(await refreshButton.isDisabled(), false, 'background refresh does not disable the button');
      await page.evaluate(() => fixture.resolveRead());
      const beforeHints = await page.evaluate(() => fixture.calls.length);
      await page.evaluate(() => { fixture.emit('typing'); fixture.emit('presence'); });
      await page.evaluate(() => new Promise(requestAnimationFrame));
      assert.equal(await page.evaluate(() => fixture.calls.length), beforeHints, 'typing and presence do not fetch attachment storage');
      await page.evaluate(() => { fixture.resolveRead = null; fixture.deferGet = true; });
      await refreshButton.click();
      await panel.getByRole('button', { name: 'Refreshing…', exact: true }).waitFor();
      await page.evaluate(() => fixture.resolveRead());
      await refreshButton.waitFor();
      if (memberOnly) {
        for (const legacy of [true, false]) {
          await set({ can_admin: false, connected: true, state: 'connected', local: { files: legacy ? 123 : 0, bytes: legacy ? 125952 : 0 }, remote: { files: legacy ? 45 : 0, bytes: legacy ? 46080 : 0 }, pending: { files: legacy ? 78 : 0, bytes: legacy ? 79872 : 0 }, migration: { running: legacy, files: legacy ? 5 : 0, bytes: legacy ? 5120 : 0, total_files: legacy ? 78 : 0, total_bytes: legacy ? 79872 : 0 }, remote_only_files: legacy ? 45 : 0, account: { email: 'PRIVATE_ADMIN', name: 'PRIVATE_ADMIN' }, folder: { id: 'PRIVATE_FOLDER', name: 'PRIVATE_FOLDER' }, notice: 'PRIVATE_USAGE 123 files', consent_url: 'https://accounts.google.com/o/oauth2/v2/auth?client_id=private' });
          await panel.getByText('Attachments are kept in this workspace’s Google Drive, end-to-end encrypted.', { exact: true }).waitFor();
          await panel.locator('dl').waitFor({ state: 'detached' });
          assert.equal(await panel.getByRole('button').count(), 1, 'member has refresh only');
          assert.equal(await panel.getByRole('link').count(), 0, 'member never receives a setup or consent link');
          assert.equal(await panel.getByRole('progressbar').count(), 0);
          assert.doesNotMatch(await panel.innerText(), /PRIVATE_|\b(?:0|123|45|78) (?:files|B)|KiB|Local relay copies|In Google Drive|Not yet in Drive|Last move/);
          assert.equal(await panel.getByRole('button', { name: 'Refresh storage status', exact: true }).isDisabled(), false);
        }
        await panel.getByRole('button', { name: 'Refresh storage status', exact: true }).focus();
        await page.keyboard.press('Enter');
        assert.equal((await mutations()).length, 0);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
        if (process.env.AGENTNET_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.AGENTNET_SCREENSHOTS, `relay-storage-member-${width}-${theme}.png`) });
        assert.deepEqual(errors, []); assert.deepEqual(external, []);
        await context.close();
        console.log(`${width} ${theme} member PASS: connection status and keyboard refresh only, no aggregate/zero totals, progress, operator details, notices, setup or mutations`);
        continue;
      }
      if (focused) {
        // Exact real pre-migration shape: local files exist, queue rows do not.
        await set({ connected: true, state: 'connected', pending: { files: 0, bytes: 0 }, remote: { files: 0, bytes: 0 } });
        const move = panel.getByRole('button', { name: 'Move existing attachments…', exact: true });
        await page.waitForFunction(() => [...document.querySelectorAll('button')].find(e => e.textContent === 'Move existing attachments…')?.disabled === false);
        await move.focus(); await page.keyboard.press('Enter');
        const dialog = page.getByRole('dialog', { name: 'Move existing relay attachments?', exact: true });
        await dialog.waitFor();
        await page.waitForFunction(() => { const d = document.querySelector('[role="dialog"]'), r = d?.getBoundingClientRect(); return r && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight && getComputedStyle(d).opacity === '1'; });
        assert.match(await dialog.innerText(), /up to 4 files · 4 KiB/);
        assert.equal((await mutations()).length, 0, 'opening existing-local confirmation does not move files');
        if (process.env.AGENTNET_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.AGENTNET_SCREENSHOTS, `relay-storage-move-${width}-${theme}.png`) });
        await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
        await page.locator('[role="dialog"]').waitFor({ state: 'detached' });
        await page.waitForFunction(() => document.activeElement?.textContent === 'Move existing attachments…', null, { timeout: 2000 });
        assert.equal(await move.evaluate(e => e === document.activeElement), true);
        await move.click(); await dialog.waitFor();
        await dialog.getByRole('button', { name: 'Move attachments', exact: true }).click();
        await page.locator('[role="dialog"]').waitFor({ state: 'detached' });
        assert.deepEqual((await mutations()).at(-1).body, { action: 'move', confirm: true });
        await panel.getByRole('progressbar').waitFor();
        assert.equal(await panel.getByRole('progressbar').getAttribute('max'), '4096');
        // Verified Drive objects can need their account even with local copies.
        await set({ connected: true, state: 'connected', pending: { files: 0, bytes: 0 }, remote_only_files: 0, remote: { files: 2, bytes: 2048 } });
        await panel.getByText(/2 files retained in Drive still need this account/).waitFor();
        assert.equal(await panel.getByRole('button', { name: 'Disconnect Drive…', exact: true }).count(), 0, 'Disconnect is offered only when safe');
        assert.equal(await page.getByRole('dialog', { includeHidden: true }).count(), 0, 'no closed-sheet contents remain in the normal view');
        assert.doesNotMatch(await page.locator('#root').innerText(), /Move existing relay attachments\?/);
        if (process.env.AGENTNET_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.AGENTNET_SCREENSHOTS, `relay-storage-${width}-${theme}.png`) });
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
        // The same confirmed action retries a linked account after an outage.
        await set({ connected: true, state: 'offline', pending: { files: 0, bytes: 0 } });
        const retry = panel.getByRole('button', { name: 'Retry moving attachments…', exact: true });
        await page.waitForFunction(() => [...document.querySelectorAll('button')].find(e => e.textContent === 'Retry moving attachments…')?.disabled === false);
        await retry.click(); await dialog.waitFor();
        await dialog.getByRole('button', { name: 'Move attachments', exact: true }).click();
        await page.locator('[role="dialog"]').waitFor({ state: 'detached' });
        assert.equal((await mutations()).length, 2);
        assert.deepEqual((await mutations()).at(-1).body, { action: 'move', confirm: true });
        assert.deepEqual(errors, []); assert.deepEqual(external, []);
        await context.close();
        console.log(`${width} ${theme} focused Move PASS: local>0/pending=0, explicit upper-bound confirmation, cancel/focus, verified progress, retained-Drive disconnect guard, offline retry, no leftover dialog text`);
        continue;
      }
      assert.equal((await mutations()).length, 0);
      assert.equal(await page.locator('input,select').count(), 0, 'no project/client-ID or personal Google setup');
      // Member views strip even erroneously included private operator data.
      await set({ can_admin: false, account: { email: 'PRIVATE_ADMIN_EMAIL', name: 'PRIVATE_ADMIN_NAME' }, folder: { id: 'PRIVATE_FOLDER', name: 'PRIVATE_FOLDER' } });
      await panel.getByRole('button', { name: 'Connect Google Drive', exact: true }).waitFor({ state: 'detached' });
      assert.doesNotMatch(await panel.innerText(), /PRIVATE_ADMIN|PRIVATE_FOLDER/);
      assert.equal(await panel.getByRole('button').count(), 1, 'members only have explicit status refresh');
      for (const state of ['not_configured', 'needs_reconnect', 'offline', 'full']) {
        await set({ can_admin: false, state: state === 'full' ? 'offline' : state, storage_full: state === 'full', connected: state !== 'not_configured', configured: state !== 'not_configured' });
        await page.waitForFunction(state => document.querySelector('[data-part="relay-attachment-storage"]').textContent.includes(state === 'not_configured' ? 'kept on this workspace’s server' : state === 'offline' ? 'is unavailable' : state === 'full' ? 'is full' : 'needs reconnecting'), state);
        assert.equal(await panel.getByText(/Ask a workspace admin/).count(), state === 'not_configured' ? 0 : 1, 'a broken relay Drive tells members whom to ask');
        assert.equal(await panel.getByRole('link', { name: 'Continue to Google' }).count(), 0);
        assert.equal(await panel.getByRole('button').count(), 1);
      }
      // Admin connection is a POST followed by a fresh, bounded link gesture.
      await set({});
      const connect = panel.getByRole('button', { name: 'Connect Google Drive', exact: true });
      await page.evaluate(() => { fixture.deferAction = true; fixture.resolveAction = null; });
      await connect.focus(); await page.keyboard.press('Enter');
      await panel.getByRole('button', { name: 'Starting connection…', exact: true }).waitFor();
      assert.equal(await panel.getByRole('button', { name: 'Starting connection…', exact: true }).isDisabled(), true);
      await page.evaluate(() => { fixture.emit(); fixture.resolveAction(); });
      const consent = panel.getByRole('link', { name: 'Continue to Google', exact: true });
      await consent.waitFor();
      assert.equal(await consent.getAttribute('target'), '_blank');
      assert.match(await consent.getAttribute('href'), /^https:\/\/accounts\.google\.com\/o\/oauth2\/v2\/auth\?/);
      assert.deepEqual((await mutations()).at(-1).body, { action: 'connect' });
      assert.equal(external.length, 0, 'starting consent never loads Google inside the page');
      await set({ connected: true, state: 'connected', remote: { files: 2, bytes: 2048 }, account: { email: 'synthetic-admin@example.invalid', name: 'Synthetic admin' }, folder: { id: 'synthetic', name: 'A deliberately long relay attachment folder name that must wrap on small screens' } });
      await consent.waitFor({ state: 'detached' });
      const move = panel.getByRole('button', { name: 'Move existing attachments…', exact: true });
      await move.focus(); await page.keyboard.press('Enter');
      const dialog = page.getByRole('dialog', { name: 'Move existing relay attachments?', exact: true });
      await dialog.waitFor();
      await page.waitForFunction(() => {
        const d = document.querySelector('[role="dialog"]'), r = d?.getBoundingClientRect();
        return r && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight && getComputedStyle(d).opacity === '1';
      });
      assert.equal((await mutations()).length, 1, 'opening confirmation does not migrate');
      const moveNow = dialog.getByRole('button', { name: 'Move attachments', exact: true });
      if (process.env.AGENTNET_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.AGENTNET_SCREENSHOTS, `relay-storage-move-${width}-${theme}.png`) });
      await moveNow.focus(); await page.keyboard.press('Tab');
      assert.equal(await dialog.getByRole('button', { name: 'Close', exact: true }).evaluate(e => e === document.activeElement), true, 'Tab stays in the shared modal');
      await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'hidden' });
      // The shared modal hands focus back after it closes; wait for it, bounded (it raced the check before).
      await page.waitForFunction(() => document.activeElement?.textContent === 'Move existing attachments…', null, { timeout: 2000 });
      assert.equal(await move.evaluate(e => e === document.activeElement), true, 'keyboard dismissal returns focus');
      await move.click(); await dialog.waitFor(); await moveNow.click();
      await panel.getByRole('progressbar', { name: 'Existing attachment migration' }).waitFor();
      assert.deepEqual((await mutations()).at(-1).body, { action: 'move', confirm: true });
      await set({ connected: true, state: 'migrating', migration: { running: true, files: 2, bytes: 2048, total_files: 4, total_bytes: 4096 } });
      await page.waitForFunction(() => document.querySelector('progress')?.value === 2048);
      assert.equal(await move.isDisabled(), true);
      await panel.getByText('Moving attachments to Google Drive', { exact: true }).waitFor();
      assert.equal(await panel.getByRole('button', { name: 'Disconnect Drive…', exact: true }).count(), 0);
      await panel.getByText('Disconnect is unavailable while attachments are being moved.', { exact: true }).waitFor();
      await set({ connected: true, state: 'connected', remote_only_files: 3, remote: { files: 3, bytes: 3072 } });
      await panel.getByText(/3 files have their only relay copy in Drive/).waitFor();
      assert.equal(await panel.getByRole('button', { name: 'Disconnect Drive…', exact: true }).count(), 0, 'one reason line instead of a dead button');
      if (process.env.AGENTNET_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.AGENTNET_SCREENSHOTS, `relay-storage-${width}-${theme}.png`) });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      const colors = await panel.evaluate(root => {
        const background = e => { for (let node = e; node; node = node.parentElement) { const color = getComputedStyle(node).backgroundColor; if (color !== 'rgba(0, 0, 0, 0)') return color; } return 'rgb(255, 255, 255)'; };
        return [...root.querySelectorAll('p,dt,dd,span,a,button:not([disabled])')].filter(e => e.textContent.trim()).map(e => ({ text: getComputedStyle(e).color, background: background(e) }));
      });
      for (const c of colors) assert.ok(contrast(c.text, c.background) >= 4.5, 'text contrast ' + JSON.stringify(c));
      await stateTour(page, panel, set, width, theme);
      // Explicit refresh and host changes replace stale reads, without polling.
      await page.evaluate(() => { fixture.deferGet = true; fixture.emit(); });
      await page.waitForFunction(() => typeof fixture.resolveRead === 'function');
      await set({ state: 'offline', connected: true });
      await panel.getByText('Google Drive is unavailable', { exact: true }).waitFor();
      await page.evaluate(() => fixture.resolveRead());
      assert.equal(await panel.getByText('Google Drive is unavailable', { exact: true }).count(), 1, 'stale read cannot overwrite current state');
      await page.evaluate(() => { fixture.error = 'Synthetic provider is unavailable'; fixture.emit(); });
      await panel.getByRole('alert').waitFor();
      await page.evaluate(() => { fixture.error = ''; });
      await panel.getByRole('button', { name: 'Refresh storage status', exact: true }).click();
      await panel.getByRole('alert').waitFor({ state: 'detached' });
      const reads = await page.evaluate(() => fixture.calls.length);
      await page.waitForTimeout(150);
      assert.equal(await page.evaluate(() => fixture.calls.length), reads, 'idle panel makes no periodic requests');
      // A modal rechecks new safety state before issuing disconnect.
      await set({ connected: true, state: 'connected' });
      await panel.getByRole('button', { name: 'Disconnect Drive…', exact: true }).click();
      const disconnect = page.getByRole('dialog', { name: 'Disconnect this relay’s Drive?', exact: true });
      await disconnect.waitFor();
      await set({ connected: true, state: 'connected', remote_only_files: 1 });
      await page.waitForFunction(() => [...document.querySelectorAll('[role="dialog"] button')].find(e => e.textContent === 'Disconnect Drive')?.disabled);
      await disconnect.getByRole('button', { name: 'Cancel', exact: true }).click();
      await disconnect.waitFor({ state: 'hidden' });
      await set({ connected: true, state: 'connected' });
      await panel.getByRole('button', { name: 'Disconnect Drive…', exact: true }).click();
      await disconnect.getByRole('button', { name: 'Disconnect Drive', exact: true }).click();
      await panel.getByText('Attachments stored on this relay', { exact: true }).waitFor();
      assert.deepEqual((await mutations()).at(-1).body, { action: 'disconnect', confirm: true });
      // A response for the old captured workspace cannot reveal a consent link.
      await page.evaluate(() => { fixture.deferAction = true; fixture.resolveAction = null; });
      await connect.click();
      await page.waitForFunction(() => typeof fixture.resolveAction === 'function');
      await page.evaluate(() => { fixture.status = { ...fixture.base(), can_admin: false }; fixture.switchHost(); });
      await page.waitForFunction(() => {
        const buttons = document.querySelector('[data-part="relay-attachment-storage"]').querySelectorAll('button');
        return fixture.calls.some(c => c.id === 'two' && !c.body) && buttons.length === 1 && !buttons[0].disabled;
      });
      await page.evaluate(() => fixture.resolveAction());
      await page.evaluate(() => new Promise(requestAnimationFrame));
      assert.equal(await consent.count(), 0);
      assert.equal(await panel.getByRole('button').count(), 1);
      // Android uses main-frame HTTPS navigation for the system browser guard.
      await page.evaluate(() => { fixture.status = fixture.base(); fixture.useAndroid(); });
      await connect.click(); await consent.waitFor();
      assert.equal(await consent.getAttribute('target'), '_self');
      const beforeRestart = (await mutations()).length;
      await panel.getByRole('button', { name: 'Start again', exact: true }).click();
      await consent.waitFor();
      assert.equal((await mutations()).length, beforeRestart + 1, 'expired or abandoned consent can start again');
      const inactiveCalls = await page.evaluate(() => { fixture.active = false; return fixture.calls.length; });
      await page.evaluate(() => fixture.emit());
      assert.equal(await page.evaluate(() => fixture.calls.length), inactiveCalls, 'inactive captured workspace makes no further calls');
      assert.deepEqual(errors, []); assert.deepEqual(external, []);
      assert.ok((await page.evaluate(() => fixture.calls)).every(c => c.url === '/api/storage/attachments'));
      await context.close();
      console.log(`${skin} ${width} ${theme} PASS: members status-only; admin consent/confirmations; progress; remote-only and stale-response guards; keyboard, overflow, no polling/provider calls`);
    }
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(work, { recursive: true, force: true });
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
