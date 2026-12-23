// Shared minimal builder and page harness for rendered Comic + Office overlay fixtures.
// Keeps build setup aligned with edit_attachments_rendered.cjs without touching tracked bundles.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { execFileSync } = require('node:child_process');

const web = path.resolve(__dirname, '../web');
const webNM = process.env.AGENTNET_WEB_NODE_MODULES || path.join(web, 'node_modules');
const officeOverlay = path.resolve(__dirname, '../skins/office/overlay');
const aliases = {
  'optimistic.mjs': 'static/optimistic.mjs',
  'pictures.mjs': 'static/pictures.mjs',
  'person-topics.mjs': 'skins/shared/person-topics.mjs',
  'reaction-preferences.mjs': 'skins/shared/reaction-preferences.mjs',
  'collective-mentions.mjs': 'skins/shared/collective-mentions.mjs',
  'drive-space.mjs': 'skins/shared/drivespace.mjs',
  'drive-setup.mjs': 'skins/shared/drivespace-setup.mjs',
};

const SKIN_ACT_TOKEN = {
  comic: '#ffd43b',
  office: '#007a5a',
};

function buildBundle(prefix, entry, overlayDir) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  try {
    fs.cpSync(path.join(web, 'src'), path.join(work, 'src'), { recursive: true });
    if (overlayDir) {
      fs.cpSync(overlayDir, path.join(work, 'src', 'skin'), {
        recursive: true,
        filter: (p) => path.basename(p) !== 'fonts',
      });
    }
    for (const [a, b] of Object.entries(aliases)) {
      fs.copyFileSync(path.resolve(web, '../', b), path.join(work, 'src', a));
    }
    fs.symlinkSync(webNM, path.join(work, 'node_modules'), 'dir');
    const js = require(path.join(webNM, 'esbuild')).buildSync({
      stdin: { contents: entry, resolveDir: work, loader: 'tsx' },
      bundle: true,
      format: 'esm',
      target: 'es2022',
      jsx: 'automatic',
      define: { 'process.env.NODE_ENV': '"production"' },
      write: false,
    }).outputFiles[0].text;
    execFileSync(
      process.execPath,
      [
        path.join(webNM, '@tailwindcss/cli/dist/index.mjs'),
        '-i',
        path.join(work, 'src/styles.css'),
        '-o',
        path.join(work, 'style.css'),
        '--minify',
      ],
      { cwd: work, stdio: 'pipe' },
    );
    const css = fs.readFileSync(path.join(work, 'style.css'));
    return { js, css };
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

function buildSkinBundles(prefix, entry) {
  const comic = buildBundle(prefix + 'comic-', entry, null);
  const office = buildBundle(prefix + 'office-', entry, officeOverlay);
  assert.notEqual(
    Buffer.compare(comic.css, office.css),
    0,
    'Comic and Office overlay CSS bundles must differ',
  );
  return [
    ['comic', comic],
    ['office', office],
  ];
}

async function withSkinPage(browser, skinName, bundle, viewport, title, run) {
  const mobile = viewport.width < 640;
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://fixture');
    if (u.pathname === '/entry.mjs') {
      res.setHeader('Content-Type', 'text/javascript');
      return res.end(bundle.js);
    }
    if (u.pathname === '/style.css') {
      res.setHeader('Content-Type', 'text/css');
      return res.end(bundle.css);
    }
    res.setHeader('Content-Type', 'text/html');
    res.end(
      '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">' +
        `<title>${title}</title><link rel="icon" href="data:,"><link rel="stylesheet" href="/style.css">` +
        '<style>body{margin:0}#root,#app{min-height:100vh}</style>' +
        '<div id="root" class="an-root"><div id="app" class="an-app"></div><div id="portals"></div></div>' +
        '<script type="module" src="/entry.mjs"></script>',
    );
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const context = await browser.newContext({ viewport, hasTouch: mobile, isMobile: mobile });
  const page = await context.newPage();
  const errors = [];
  const timings = {};
  page.on('pageerror', (e) => errors.push(String(e)));
  page.setDefaultTimeout(5000);

  async function measure(label, limitMs, action) {
    const t0 = Date.now();
    await action();
    const ms = Date.now() - t0;
    assert.ok(
      ms < limitMs,
      `${skinName} ${viewport.width}: ${label} took ${ms}ms (>= ${limitMs}ms)`,
    );
    timings[label] = ms;
    return ms;
  }

  try {
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.ready === true);
    // Chromium destroys the blank page this one replaced a second after the
    // navigation, on this page's main thread. On a Mac runner that waits up to
    // 1.6 s for the GPU, and a first click then would time the browser, not the app.
    // The evaluate below returns only once that task has ended.
    await page.waitForTimeout(1100);
    const actToken = await page.evaluate(() =>
      getComputedStyle(document.getElementById('root')).getPropertyValue('--an-act').trim().toLowerCase(),
    );
    assert.equal(
      actToken,
      SKIN_ACT_TOKEN[skinName],
      `${skinName} ${viewport.width}: unexpected --an-act token ${actToken}`,
    );
    await run({ page, measure, mobile, errors });
    assert.deepEqual(errors, [], `${skinName} ${viewport.width}: page errors`);
    return { skin: skinName, viewport: `${viewport.width}x${viewport.height}`, timings };
  } finally {
    await context.close();
    await new Promise((r) => server.close(r));
  }
}

module.exports = { buildSkinBundles, withSkinPage };
