// SVG, CSV and PDF attachments open in the app (fileviewers_rendered_test.go).
// Comic and Office, 1440 and 390 px. Measures click-to-visible feedback.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { chromium } = require(process.env.AGENTNET_PLAYWRIGHT);
const BOUND = 1100;

async function saved(page, click, name) {
  const download = page.waitForEvent('download');
  await click();
  const d = await download;
  assert.equal(d.suggestedFilename(), name);
  return fs.readFileSync(await d.path());
}

// timed: input to the first frame where the expected state is visible.
async function timed(page, act, visible) {
  const start = Date.now();
  await act();
  await visible.waitFor({ state: 'visible', timeout: 5000 });
  return Date.now() - start;
}

// svgShown waits for diagram.svg's picture. Album tiles load once near the
// screen, and the album re-lays out when broken.svg turns out not to be a
// picture, so the tile is found and scrolled to again until it shows.
async function svgShown(p, name = 'diagram.svg') {
  const tile = p.getByRole('button', { name: 'Open picture ' + name, exact: true });
  const end = Date.now() + 10000;
  for (;;) {
    try {
      await tile.scrollIntoViewIfNeeded({ timeout: 1000 });
      if (await tile.locator('img').evaluate(el => el.complete && el.naturalWidth > 0, null, { timeout: 1000 })) return tile;
    } catch (e) { if (Date.now() > end) throw e; }
    if (Date.now() > end) throw new Error(name + ' never showed');
    await p.waitForTimeout(100);
  }
}

const foreignResult = [];
async function check(browser, skin, phone, expected, times) {
  const url = new URL(process.argv[2]);
  url.searchParams.set('skin', skin);
  const ctx = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }, acceptDownloads: true, deviceScaleFactor: phone ? 2 : 1 });
  const tag = skin + ' ' + (phone ? 390 : 1440);
  const shot = async (p, what) => { if (process.env.AGENTNET_SCREENSHOTS) await p.screenshot({ path: path.join(process.env.AGENTNET_SCREENSHOTS, `${what}-${skin}-${phone ? 390 : 1440}.png`) }); };
  try {
    // Every SVG object URL made is revoked: only PNGs drawn from SVGs stay.
    await ctx.addInitScript(() => {
      const made = new Map(), create = URL.createObjectURL, revoke = URL.revokeObjectURL;
      URL.createObjectURL = o => { const u = create.call(URL, o); made.set(u, o && o.type); return u; };
      URL.revokeObjectURL = u => { made.delete(u); return revoke.call(URL, u); };
      window.liveSVGURLs = () => [...made].filter(([, t]) => t === 'image/svg+xml').map(([u]) => u);
    });
    const p = await ctx.newPage(), errors = [], csp = [], dialogs = [], popups = [], external = [];
    p.on('pageerror', e => errors.push(String(e)));
    p.on('console', m => { if (/Content Security Policy|Refused to (load|execute|compile|create)/i.test(m.text())) csp.push(m.text()); });
    p.on('dialog', d => { dialogs.push(d.message()); void d.dismiss(); });
    ctx.on('page', pg => { if (pg !== p) popups.push(pg); });
    await ctx.route('https://preview.invalid/**', r => { external.push(r.request().url()); return r.abort(); });
    const requests = [];
    p.on('request', r => requests.push(new URL(r.url()).pathname));
    const pdfModule = () => requests.filter(x => /\/m\/chunks\/Message\.files\.pdfjs-[A-Z0-9]+\.mjs$/.test(x)).length;
    const pdfWorker = () => requests.filter(x => x.endsWith('/m/pdf/pdf.worker.min.mjs')).length;
    await p.goto(url.href);
    await p.getByRole('button', { name: /^Bob/ }).first().click();

    // SVG: a picture from an image/svg+xml Blob; nothing in it runs or loads.
    const tile = await svgShown(p);
    const img = tile.locator('img');
    assert.match(await img.getAttribute('src'), /^blob:/);
    assert.equal(await img.evaluate(el => el.naturalWidth / el.naturalHeight), 2, 'drawn at the SVG\'s 2:1 shape');
    assert.equal(await img.evaluate(async el => (await (await fetch(el.src)).blob()).type), 'image/png', 'the picture is a PNG drawn from the SVG');
    assert.deepEqual(await p.evaluate(() => window.liveSVGURLs()), [], 'no SVG object URL is kept');
    assert.equal(await p.locator('#agentnet-svg-marker').count(), 0, 'SVG markup is never in the page');
    assert.equal(await p.locator('iframe,object,embed').count(), 0, 'SVG is never framed');
    times.svg.push(await timed(p, () => tile.click(), p.getByRole('region', { name: /^Image:/ }).locator('img')));
    const viewerImg = p.getByRole('region', { name: /^Image:/ }).locator('img');
    await p.waitForFunction(el => el.complete && el.naturalWidth > 0, await viewerImg.elementHandle());
    await shot(p, 'svg-viewer');
    assert.equal(await p.getByRole('button', { name: 'Open in app', exact: true }).count(), 0, 'SVG never goes to a native viewer');
    const svgSaved = await saved(p, () => p.getByRole('dialog').getByRole('button', { name: 'Download', exact: true }).click(), 'diagram.svg');
    assert.equal(svgSaved.toString('utf8'), expected.svg);
    await p.keyboard.press('Escape');
    await p.getByRole('region', { name: /^Image:/ }).waitFor({ state: 'hidden' });
    assert.equal(await p.evaluate(() => window.svgExecuted), undefined, 'SVG script and onload never ran');
    // Opened on its own ("open image in new tab", a pasted address), the
    // picture is a PNG: nothing of the SVG is there to run.
    assert.equal(popups.length, 0);
    const tab = await ctx.newPage();
    await tab.goto(await img.getAttribute('src'));
    assert.equal(await tab.evaluate(() => document.contentType), 'image/png');
    await tab.waitForTimeout(300);
    assert.equal(await tab.evaluate(() => window.svgExecuted), undefined, 'SVG script never runs in its own tab');
    assert.deepEqual(external, [], 'nothing fetched outside');
    await tab.close();
    popups.splice(0);
    // An SVG sized only by its viewBox shows at its shape.
    const vb = await svgShown(p, 'viewbox.svg');
    const vbBox = await vb.locator('img').boundingBox();
    assert.ok(vbBox.width > 20 && vbBox.height > 5, 'viewBox-only SVG tile has a size: ' + JSON.stringify(vbBox));
    await vb.click();
    const vbViewer = p.getByRole('region', { name: /^Image:/ }).locator('img');
    await p.waitForFunction(el => el.complete && el.naturalWidth > 0, await vbViewer.elementHandle());
    // The viewer fits the picture once it has loaded: wait for its laid-out size.
    await p.waitForFunction(el => el.getBoundingClientRect().width > 100, await vbViewer.elementHandle(), { timeout: 5000 });
    const vbShown = await vbViewer.boundingBox();
    assert.ok(vbShown.width > 100 && Math.abs(vbShown.width / vbShown.height - 4) < 0.2, 'viewBox-only SVG opens at its 4:1 shape: ' + JSON.stringify(vbShown));
    await p.keyboard.press('Escape');
    await p.getByRole('region', { name: /^Image:/ }).waitFor({ state: 'hidden' });
    // HTML in a foreignObject: a picture where the engine draws it, else the row says it can't.
    const foreign = p.getByRole('button', { name: 'Open picture foreign.svg', exact: true });
    for (const end = Date.now() + 10000; ;) {
      if (await p.getByText('can’t be drawn here', { exact: false }).count()) { foreignResult.push(tag + ': foreign.svg can’t be drawn here'); break; }
      if (await foreign.count()) {
        await foreign.scrollIntoViewIfNeeded({ timeout: 500 }).catch(() => {});
        if (await foreign.locator('img').evaluate(el => el.complete && el.naturalWidth > 0, null, { timeout: 500 }).catch(() => false)) { foreignResult.push(tag + ': foreign.svg shown as a PNG'); break; }
      }
      assert.ok(Date.now() < end, 'foreign.svg neither shown nor refused');
      await p.waitForTimeout(100);
    }
    assert.deepEqual(await p.evaluate(() => window.liveSVGURLs()), []);
    for (const [name, note] of [['broken.svg', 'not an SVG picture'], ['huge.svg', 'too large to show (over 1 MiB)']]) {
      const row = p.getByText(name, { exact: true }).locator('xpath=ancestor::div[contains(@class,"items-center")][1]');
      await row.getByText(note, { exact: false }).waitFor();
      const bytes = await saved(p, () => p.getByRole('button', { name: 'Download ' + name, exact: true }).click(), name);
      assert.ok(bytes.length > 0);
    }

    // The whole file row opens the viewer (as in Slack); on a phone it is the
    // only Preview control, so names and sizes keep the width.
    for (const name of ['orders.csv', 'brochure.pdf', 'damaged.pdf', 'long.pdf']) {
      const row = p.getByRole('button', { name: 'Preview ' + name, exact: true });
      await row.scrollIntoViewIfNeeded();
      const got = await row.evaluate(el => {
        const [label, size] = el.querySelectorAll('span.min-w-0 > span');
        return { cut: label.scrollWidth > label.clientWidth + 1, sizeLines: Math.round(size.getBoundingClientRect().height / parseFloat(getComputedStyle(size).lineHeight)), label: el.innerText.includes('Preview'), height: el.getBoundingClientRect().height };
      });
      assert.equal(got.cut, false, name + ' is shown in full: ' + JSON.stringify(got));
      assert.equal(got.sizeLines, 1, name + ' size stays on one line: ' + JSON.stringify(got));
      assert.equal(got.label, !phone, 'the Preview label shows only on wide screens');
      assert.ok(got.height >= 44, 'row target is at least 44 px: ' + got.height);
    }
    await shot(p, 'file-rows');
    // CSV: a table, at once on a tap of the row (on its icon, away from any label).
    times.csv.push(await timed(p, () => p.getByRole('button', { name: 'Preview orders.csv', exact: true }).click({ position: { x: 16, y: 20 } }), p.getByRole('dialog', { name: 'orders.csv', exact: true })));
    const csv = p.getByRole('dialog', { name: 'orders.csv', exact: true });
    const table = csv.locator('table[data-csv-table]');
    await table.waitFor();
    assert.deepEqual(await table.locator('th').allTextContents(), ['Product', 'Note', 'Units']);
    assert.deepEqual(await table.locator('tbody tr').nth(0).locator('td').allTextContents(), ['Sheet set, queen', 'Says "soft"', '12']);
    assert.deepEqual(await table.locator('tbody tr').nth(1).locator('td').allTextContents(), ['Duvet\r\ncover', '<b>not bold</b>', '3']);
    assert.equal(await table.locator('b,script,img').count(), 0, 'cells are text');
    await csv.getByRole('status').filter({ hasText: '2 rows.' }).waitFor();
    await shot(p, 'csv-viewer');
    assert.equal((await saved(p, () => csv.getByRole('button', { name: 'Download', exact: true }).click(), 'orders.csv')).toString('utf8'), expected.csv);
    await csv.getByRole('button', { name: 'Close', exact: true }).click();
    await csv.waitFor({ state: 'hidden' });
    // Keyboard: the row is a button (Enter opens it).
    await p.getByRole('button', { name: 'Preview broken.csv', exact: true }).focus();
    await p.keyboard.press('Enter');
    const broken = p.getByRole('dialog', { name: 'broken.csv', exact: true });
    await broken.getByRole('status').filter({ hasText: 'Couldn’t read this file as a table. A quoted field is not closed' }).waitFor();
    assert.equal(await broken.locator('pre[data-csv-raw]').textContent(), 'a,"open quote\nb,c\n');
    await broken.getByRole('button', { name: 'Close', exact: true }).click();
    for (const [name, message] of [['binary.csv', 'This file contains binary data. Use Download.'], ['huge.csv', 'This CSV file is too large to preview (over 8 MiB). Use Download.']]) {
      await p.getByRole('button', { name: 'Preview ' + name, exact: true }).click();
      const sheet = p.getByRole('dialog', { name, exact: true });
      await sheet.getByRole('alert').filter({ hasText: message }).waitFor();
      assert.ok((await saved(p, () => sheet.getByRole('button', { name: 'Download', exact: true }).click(), name)).length > 0);
      await sheet.getByRole('button', { name: 'Close', exact: true }).click();
      await sheet.waitFor({ state: 'hidden' });
    }

    // PDF: pdf.js loads only now, with a real worker; pages drawn, links inert until clicked.
    assert.equal(pdfModule(), 0, 'pdf.js not loaded before a PDF opens');
    assert.equal(pdfWorker(), 0);
    const workers = [];
    p.on('worker', w => workers.push(w.url()));
    times.pdf.push(await timed(p, () => p.getByRole('button', { name: 'Preview brochure.pdf', exact: true }).click(), p.getByRole('dialog', { name: 'brochure.pdf', exact: true })));
    const pdf = p.getByRole('dialog', { name: 'brochure.pdf', exact: true });
    for (const n of [1, 2]) await pdf.locator(`[data-pdf-page="${n}"][data-drawn]`).waitFor({ timeout: 15000 });
    assert.equal(pdfModule(), 1, 'pdf.js module loaded once, when opened');
    assert.equal(pdfWorker(), 1);
    assert.ok(workers.some(u => u.endsWith('/m/pdf/pdf.worker.min.mjs')), 'a real worker: ' + workers.join(' '));
    assert.equal(await p.evaluate(() => typeof window.pdfjsWorker), 'undefined', 'not pdf.js fake-worker fallback on the page');
    await pdf.getByText('2 pages', { exact: true }).waitFor();
    const ink = await pdf.locator('[data-pdf-page="1"] canvas').evaluate(c => {
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let dark = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] < 100 && d[i + 1] < 100 && d[i + 2] < 100 && d[i + 3] > 200) dark++;
      return dark;
    });
    assert.ok(ink > 200, 'page 1 text is drawn: ' + ink + ' dark pixels');
    const link = pdf.getByRole('link', { name: 'Link: https://preview.invalid/pdf-link', exact: true });
    assert.equal(await link.getAttribute('target'), '_blank');
    assert.equal(await link.getAttribute('rel'), 'noopener noreferrer');
    assert.equal(popups.length, 0, 'no window opened by the PDF');
    assert.deepEqual(dialogs, [], 'the PDF OpenAction script never ran');
    assert.deepEqual(external, [], 'nothing fetched outside before a click');
    // Zoom: the page resizes on input.
    const frame = pdf.locator('[data-pdf-page="1"]');
    const fit = (await frame.boundingBox()).width;
    const zoomed = await timed(p, () => pdf.getByRole('button', { name: 'Zoom in', exact: true }).click(), pdf.getByText('125%', { exact: true }));
    assert.ok(Math.abs((await frame.boundingBox()).width - fit * 1.25) < 2, 'zoom in resizes the page');
    await pdf.locator('[data-pdf-page="1"][data-drawn]').waitFor();
    await pdf.getByRole('button', { name: 'Fit width', exact: true }).click();
    await pdf.getByText('100%', { exact: true }).waitFor();
    assert.ok(Math.abs((await frame.boundingBox()).width - fit) < 2);
    await pdf.getByRole('button', { name: 'Zoom out', exact: true }).click();
    await pdf.getByText('75%', { exact: true }).waitFor();
    assert.ok(Math.abs((await frame.boundingBox()).width - fit * 0.75) < 2);
    times.zoom.push(zoomed);
    if (process.env.AGENTNET_SCREENSHOTS) {
      await pdf.getByRole('button', { name: 'Fit width', exact: true }).click();
      await pdf.locator('[data-pdf-page="1"][data-drawn]').waitFor();
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'viewer fits the viewport');
      await p.screenshot({ path: path.join(process.env.AGENTNET_SCREENSHOTS, `pdf-viewer-${skin}-${phone ? 390 : 1440}.png`) });
    }
    // A link opens only on click, in a new window.
    const popup = ctx.waitForEvent('page');
    await link.click();
    const opened = await popup;
    await opened.waitForLoadState('domcontentloaded').catch(() => {});
    assert.equal(external.filter(u => u === 'https://preview.invalid/pdf-link').length >= 1 || opened.url() === 'https://preview.invalid/pdf-link', true, 'clicked link opens its address');
    await opened.close();
    assert.deepEqual((await saved(p, () => pdf.getByRole('button', { name: 'Download', exact: true }).click(), 'brochure.pdf')), expected.pdf);
    await pdf.getByRole('button', { name: 'Close', exact: true }).click();
    await pdf.waitFor({ state: 'hidden' });
    // Close ends the PDF's worker.
    for (const end = Date.now() + 3000; p.workers().some(w => w.url().endsWith('/m/pdf/pdf.worker.min.mjs'));) {
      assert.ok(Date.now() < end, 'the PDF worker ends on Close');
      await p.waitForTimeout(50);
    }
    for (const [name, message] of [['broken.pdf', 'This file is not a PDF. Use Download.'], ['damaged.pdf', 'This PDF is damaged or not a PDF. Use Download.'], ['huge.pdf', 'This PDF is too large to preview (over 16 MiB). Use Download.']]) {
      await p.getByRole('button', { name: 'Preview ' + name, exact: true }).click();
      const sheet = p.getByRole('dialog', { name, exact: true });
      await sheet.getByRole('alert').filter({ hasText: message }).waitFor();
      assert.ok((await saved(p, () => sheet.getByRole('button', { name: 'Download', exact: true }).click(), name)).length > 0);
      await sheet.getByRole('button', { name: 'Close', exact: true }).click();
      await sheet.waitFor({ state: 'hidden' });
    }
    // A long PDF holds canvases only for the pages near the screen.
    await p.getByRole('button', { name: 'Preview long.pdf', exact: true }).click();
    const long = p.getByRole('dialog', { name: 'long.pdf', exact: true });
    await long.getByText('40 pages', { exact: true }).waitFor({ timeout: 15000 });
    await long.locator('[data-pdf-page="1"][data-drawn]').waitFor({ timeout: 15000 });
    assert.equal(await long.locator('[data-pdf-page="40"][data-drawn]').count(), 0, 'far pages are not drawn');
    await shot(p, 'pdf-long');
    await long.locator('[data-pdf-page="40"]').scrollIntoViewIfNeeded();
    await long.locator('[data-pdf-page="40"][data-drawn]').waitFor({ timeout: 15000 });
    await long.locator('[data-pdf-page="1"]:not([data-drawn])').waitFor();
    assert.equal(await long.locator('[data-pdf-page="1"] canvas').evaluate(c => c.width), 0, 'page 1 canvas released');
    const held = await long.locator('canvas').evaluateAll(cs => cs.filter(c => c.width > 0).length);
    assert.ok(held > 0 && held < 20, 'canvases held: ' + held);
    await long.locator('[data-pdf-page="1"]').scrollIntoViewIfNeeded();
    await long.locator('[data-pdf-page="1"][data-drawn]').waitFor({ timeout: 15000 });
    await long.getByRole('button', { name: 'Close', exact: true }).click();
    await long.waitFor({ state: 'hidden' });
    await shot(p, 'chat-files');
    assert.equal(await p.evaluate(() => window.svgExecuted), undefined);
    assert.deepEqual(dialogs, []);
    assert.deepEqual(csp, [], 'no CSP refusals');
    assert.deepEqual(errors, []);
    console.log(`${tag}: svg viewer ${times.svg.at(-1)} ms, csv ${times.csv.at(-1)} ms, pdf sheet ${times.pdf.at(-1)} ms, zoom ${zoomed} ms; ${ink} dark pixels on page 1; long PDF holds ${held} of 40 canvases`);
  } finally {
    await ctx.close();
  }
}

// The same viewers in a group chat (desktop, both skins).
async function groupCheck(browser, skin) {
  const url = new URL(process.argv[2]);
  url.searchParams.set('skin', skin);
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  try {
    const p = await ctx.newPage(), errors = [], csp = [];
    p.on('pageerror', e => errors.push(String(e)));
    p.on('console', m => { if (/Content Security Policy|Refused to (load|execute|compile|create)/i.test(m.text())) csp.push(m.text()); });
    await p.goto(url.href);
    await p.getByRole('button', { name: /Files group/ }).first().click();
    const tile = await svgShown(p);
    assert.equal(await tile.locator('img').evaluate(el => el.naturalWidth / el.naturalHeight), 2);
    await p.getByRole('button', { name: 'Preview brochure.pdf', exact: true }).click();
    const pdf = p.getByRole('dialog', { name: 'brochure.pdf', exact: true });
    for (const n of [1, 2]) await pdf.locator(`[data-pdf-page="${n}"][data-drawn]`).waitFor({ timeout: 15000 });
    await pdf.getByRole('button', { name: 'Close', exact: true }).click();
    assert.deepEqual(csp, []); assert.deepEqual(errors, []);
    console.log(`${skin} group 1440: SVG picture and PDF pages shown`);
  } finally { await ctx.close(); }
}

(async () => {
  const expected = { svg: process.env.VIEWER_SVG, csv: process.env.VIEWER_CSV, pdf: Buffer.from(process.env.VIEWER_PDF || '', 'base64') };
  const browser = await chromium.launch({ headless: true, executablePath: process.env.AGENTNET_CHROMIUM || '/usr/bin/chromium', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const times = { svg: [], csv: [], pdf: [], zoom: [] };
  try {
    for (const skin of ['comic', 'office']) for (const phone of [false, true]) await check(browser, skin, phone, expected, times);
    for (const skin of ['comic', 'office']) await groupCheck(browser, skin);
    for (const [what, list] of Object.entries(times)) assert.ok(Math.max(...list) < BOUND, `${what} feedback ${list.join(',')} ms over ${BOUND} ms`);
    for (const line of foreignResult) console.log(line);
    console.log('file viewers rendered PASS');
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
