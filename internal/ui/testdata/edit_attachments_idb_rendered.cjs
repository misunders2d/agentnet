// Isolated Playwright Chromium runner for MEL-913 real IndexedDB (openIDB + control_ref)
// attachment-edit persistence and atomic race checks. Uses a throwaway browser context on
// loopback only; never accesses any user browser profile or external network.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { chromium } = require(process.env.AGENTNET_PLAYWRIGHT);

const assetsDir = path.resolve(__dirname, "../static");
const fixturePath = path.join(__dirname, "edit_attachments_idb_fixture.mjs");

function contentType(filePath) {
  if (filePath.endsWith(".mjs") || filePath.endsWith(".js")) return "text/javascript; charset=utf-8";
  if (filePath.endsWith(".json")) return "application/json; charset=utf-8";
  if (filePath.endsWith(".css")) return "text/css; charset=utf-8";
  return "application/octet-stream";
}

(async () => {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, "http://127.0.0.1");
    if (u.pathname === "/") {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end('<!doctype html><title>MEL-913 IDB Check</title><script type="module" src="/fixture.mjs"></script>');
      return;
    }
    if (u.pathname === "/fixture.mjs") {
      res.setHeader("Content-Type", "text/javascript; charset=utf-8");
      res.end(fs.readFileSync(fixturePath));
      return;
    }
    if (u.pathname.startsWith("/assets/")) {
      const target = path.resolve(assetsDir, "." + u.pathname.slice(7));
      if (target.startsWith(assetsDir + path.sep) && fs.existsSync(target) && fs.statSync(target).isFile()) {
        res.setHeader("Content-Type", contentType(target));
        res.end(fs.readFileSync(target));
        return;
      }
    }
    res.statusCode = 404;
    res.end("not found");
  });

  let browser;
  let context;
  const pageErrors = [];
  const consoleErrors = [];
  try {
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    browser = await chromium.launch({
      headless: true,
      ...(process.env.AGENTNET_CHROMIUM ? { executablePath: process.env.AGENTNET_CHROMIUM } : {}),
    });
    context = await browser.newContext({ serviceWorkers: "block" });
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      return route.continue();
    });
    const page = await context.newPage();
    page.on("pageerror", (err) => pageErrors.push(String(err)));
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });

    // The page loads one deferred module. A failed import never installs
    // the entry point. Report the actual resource instead of polling for it.
    page.on("requestfailed", r => pageErrors.push(r.url() + " " + r.failure()?.errorText));
    page.on("response", r => { if (!r.ok()) pageErrors.push(r.url() + " " + r.status()); });
    await page.goto(origin + "/", { waitUntil: "domcontentloaded", timeout: 10000 });
    assert.deepEqual([...pageErrors, ...consoleErrors], [], "fixture failed to load: " + [...pageErrors, ...consoleErrors].join("\n"));
    const summary = await page.evaluate(() => window.runEditAttachmentsIDBCheck());

    assert.deepEqual(pageErrors, [], "unexpected page errors: " + pageErrors.join("\n"));
    assert.deepEqual(consoleErrors, [], "unexpected console errors: " + consoleErrors.join("\n"));
    assert.equal(summary.schemaVersion, 17);
    assert.equal(summary.reopenedFileEdit, true);
    assert.equal(summary.atomicRacesVerified.length, 7);
    console.log("edit attachments idb rendered PASS", JSON.stringify(summary));
  } finally {
    if (context) await context.close();
    if (browser) await browser.close();
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
})().catch((err) => {
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});
