// Focused rendered verification for G3/G5: AnimatedImage, mediaURL(blob:),
// reduced motion, Play/Pause, offscreen pause, desktop + touch hit targets,
// ImageViewer animated playback, and synthetic decode/canvas failures under
// AgentNet's strict `img-src 'self' blob:` CSP.
//
// Usage:
//   AGENTNET_PLAYWRIGHT=/path/to/playwright-core node internal/ui/testdata/animated_image_rendered.cjs
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

const { chromium } = require(process.env.AGENTNET_PLAYWRIGHT || "playwright-core");

const repoRoot = path.resolve(__dirname, "../../..");
const webDir = path.join(repoRoot, "internal/ui/web");
const esbuild = require(path.join(webDir, "node_modules/esbuild"));
const tailwind = path.join(webDir, "node_modules/@tailwindcss/cli");

// Build a temporary harness bundle in os.tmpdir() — never writes tracked files.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agentnet-animated-image-"));

function cleanup() {
  fs.rmSync(tmp, { recursive: true, force: true });
}

// Minimal valid 2-frame animated GIF89a (4x4, frame 0 red, frame 1 blue, loop forever)
// and 1-frame static GIF89a, constructed purely in JS for deterministic byte tests.
function makeTestGif(twoFrames) {
  const bytes = [
    // Header GIF89a
    0x47, 0x49, 0x46, 0x38, 0x39, 0x61,
    // LSD: 4x4, GCT flag=1, color res=0, sort=0, size=0 (2 colors)
    0x04, 0x00, 0x04, 0x00, 0x80, 0x00, 0x00,
    // GCT: color 0 = red (#ff0000), color 1 = blue (#0000ff)
    0xff, 0x00, 0x00, 0x00, 0x00, 0xff,
  ];
  if (twoFrames) {
    // NETSCAPE2.0 loop forever
    bytes.push(
      0x21, 0xff, 0x0b,
      0x4e, 0x45, 0x54, 0x53, 0x43, 0x41, 0x50, 0x45, 0x32, 0x2e, 0x30,
      0x03, 0x01, 0x00, 0x00, 0x00,
    );
  }
  const addFrame = (colorIdx, delayCs) => {
    // GCE: delay in 1/100s
    bytes.push(0x21, 0xf9, 0x04, 0x00, delayCs & 0xff, (delayCs >> 8) & 0xff, 0x00, 0x00);
    // Image Descriptor: 0,0 4x4 no LCT
    bytes.push(0x2c, 0x00, 0x00, 0x00, 0x00, 0x04, 0x00, 0x04, 0x00, 0x00);
    // LZW min code size = 2; codes for 16 identical pixels:
    // clear(4), pixel x16, eoi(5) — pre-packed cleanly for color 0 or color 1
    if (colorIdx === 0) {
      // Valid LZW stream for 16 zeros with min code size 2
      bytes.push(0x02, 0x05, 0x84, 0x8f, 0xa9, 0xcb, 0xed, 0x00);
    } else {
      // Valid LZW stream for 16 ones with min code size 2:
      // Actually use uncompressed clear-code chunks (clear=4, 1, clear=4, 1...) so trivially valid!
      // 3-bit codes: 4(100), 1(001) repeated 16x, then 5(101)
      let bitBuf = 0, bitLen = 0;
      const out = [];
      const emit = (code) => {
        bitBuf |= (code & 0x7) << bitLen;
        bitLen += 3;
        while (bitLen >= 8) { out.push(bitBuf & 0xff); bitBuf >>= 8; bitLen -= 8; }
      };
      emit(4);
      for (let i = 0; i < 16; i++) { emit(1); emit(4); }
      emit(5);
      if (bitLen > 0) out.push(bitBuf & 0xff);
      bytes.push(0x02, out.length, ...out, 0x00);
    }
  };
  addFrame(0, 12);
  if (twoFrames) addFrame(1, 12);
  bytes.push(0x3b); // Trailer
  return Buffer.from(bytes);
}

const harnessEntry = path.join(tmp, "harness.tsx");
fs.writeFileSync(harnessEntry, `
import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { AnimatedImage, isAnimatedImageBytes, isAnimatedGifBytes, isAnimatedWebPBytes } from ${JSON.stringify(path.join(webDir, "src/features/AnimatedImage.tsx"))};
import { mediaPack, mediaURL, mediaText, mediaFromText } from ${JSON.stringify(path.join(webDir, "src/features/media-pack.mjs"))};
import { ImageViewer } from ${JSON.stringify(path.join(webDir, "src/ui/ImageViewer.tsx"))};
import { OwnedContext } from ${JSON.stringify(path.join(webDir, "src/owned.tsx"))};

(window as any).__animChecks = { isAnimatedImageBytes, isAnimatedGifBytes, isAnimatedWebPBytes, mediaPack, mediaURL, mediaText, mediaFromText };

function App() {
  const [gifUrl, setGifUrl] = useState("");
  const [stickerUrl, setStickerUrl] = useState("");
  const [brokenErrors, setBrokenErrors] = useState(0);
  const [canvasFailMode, setCanvasFailMode] = useState(false);
  const [viewerOpen, setViewerOpen] = useState(false);
  const [viewerBlob, setViewerBlob] = useState<Blob | undefined>();
  const openerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const grin = mediaPack.find(x => x.id === "an1/grin")!;
    const rocket = mediaPack.find(x => x.id === "an1/rocket")!;
    void mediaURL(grin).then((u) => {
      setGifUrl(u);
      setViewerBlob(new Blob([new Uint8Array([0x52, 0x49, 0x46, 0x46])], { type: "image/webp" }));
    });
    void mediaURL(rocket).then(setStickerUrl);
  }, []);

  (window as any).__setCanvasFailMode = (v: boolean) => setCanvasFailMode(v);

  return (
    <div className="p-4 space-y-6 bg-canvas text-ink">
      <section id="pack-gif">
        {gifUrl && (
          <AnimatedImage
            src={gifUrl}
            alt="Grin reaction"
            animated
            kind="gif"
            onOpen={() => setViewerOpen(true)}
            openLabel="Open picture Grin reaction"
          />
        )}
      </section>

      <section id="pack-sticker">
        {stickerUrl && (
          <AnimatedImage
            src={stickerUrl}
            alt="Rocket sticker"
            animated={false}
            kind="sticker"
          />
        )}
      </section>

      <section id="broken-gif">
        <AnimatedImage
          src="/missing-corrupt.webp"
          alt="Broken animation"
          animated
          onError={() => setBrokenErrors(n => n + 1)}
        />
        <span id="broken-count">{brokenErrors}</span>
      </section>

      <section id="canvas-fail-gif">
        {canvasFailMode && gifUrl && (
          <AnimatedImage
            key="canvas-fail"
            src={gifUrl}
            alt="Canvas fail reaction"
            animated
            reducedMotion
          />
        )}
      </section>

      <button ref={openerRef} id="open-viewer" type="button" onClick={() => setViewerOpen(true)}>
        Open viewer
      </button>

      {viewerOpen && gifUrl && openerRef.current && (
        <ImageViewer
          src={gifUrl}
          blob={viewerBlob}
          animated
          name="grin.webp"
          imageKey="test-grin"
          loadFailed={false}
          opener={openerRef.current}
          onClose={() => setViewerOpen(false)}
        />
      )}

      <section id="small-art">
        {gifUrl && <AnimatedImage src={gifUrl} alt="Tiny upload" mediaClassName="size-10" onOpen={() => setViewerOpen(true)} />}
      </section>
      <div style={{ height: "2200px" }} aria-hidden="true" />

      <section id="offscreen-gif">
        {gifUrl && (
          <AnimatedImage
            src={gifUrl}
            alt="Offscreen reaction"
            animated
            kind="gif"
          />
        )}
      </section>
    </div>
  );
}

const host = document.getElementById("root")!;
const appEl = document.createElement("div");
const portalsEl = document.createElement("div");
host.append(appEl, portalsEl);
const root = createRoot(appEl);
root.render(<OwnedContext.Provider value={{ root: host, app: appEl, portals: portalsEl }}><App /></OwnedContext.Provider>);
`);

async function main() {
  // Use the installed Node entry points on all platforms, including Windows.
  esbuild.buildSync({
    entryPoints: [harnessEntry], absWorkingDir: webDir, nodePaths: [path.join(webDir,"node_modules")],
    bundle: true, splitting: true, format: "esm", platform: "browser", target: "es2022", jsx: "automatic",
    outdir: tmp, entryNames: "harness", chunkNames: "chunks/[name]-[hash]", outExtension: {".js":".mjs"},
  });
  execFileSync(process.execPath, [
    path.join(tailwind, require(path.join(tailwind,"package.json")).bin.tailwindcss),
    "-i", path.join(webDir, "src/styles.css"),
    "-o", path.join(tmp, "style.css"),
  ], { cwd: webDir, env: { ...process.env, NODE_PATH: path.join(webDir, "node_modules") }, stdio: "inherit" });

  // Verify lazy splitting emitted a separate chunk for media-pack-data
  const chunkFiles = fs.existsSync(path.join(tmp, "chunks")) ? fs.readdirSync(path.join(tmp, "chunks")) : [];
  assert.ok(chunkFiles.some((f) => f.startsWith("media-pack-data-") && f.endsWith(".mjs")), `expected lazy media-pack-data chunk, got ${JSON.stringify(chunkFiles)}`);

  const twoFrameGif = makeTestGif(true);
  const oneFrameGif = makeTestGif(false);

  const server = http.createServer((req, res) => {
    const u = new URL(req.url, "http://127.0.0.1");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; connect-src 'self'",
    );
    if (u.pathname === "/") {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><div id="root"></div><script type="module" src="/harness.mjs"></script>');
      return;
    }
    if (u.pathname === "/missing-corrupt.webp") {
      res.writeHead(404).end();
      return;
    }
    const rel = u.pathname.replace(/^\/+/, "");
    const target = path.join(tmp, rel);
    if (!target.startsWith(tmp + path.sep) || !fs.existsSync(target)) {
      res.writeHead(404).end();
      return;
    }
    const ext = path.extname(target);
    res.setHeader("Content-Type", ext === ".css" ? "text/css" : "text/javascript; charset=utf-8");
    res.end(fs.readFileSync(target));
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  let browser;
  try {
    browser = await chromium.launch({
      headless: true,
      executablePath: process.env.AGENTNET_CHROMIUM || undefined,
    });
    async function checkTinyPicture(page) {
      const small = page.locator("#small-art [data-animated-control]");
      await small.scrollIntoViewIfNeeded();
      assert.ok(await small.evaluate(toggle => {
        const player = toggle.closest("[data-animated-image]");
        const image = player.querySelector("img,canvas");
        const r = image.getBoundingClientRect();
        return r.width === 40 && r.height === 40 && image === image.getRootNode().elementFromPoint(r.x+r.width/2,r.y+r.height/2);
      }), "a 40px GIF can be opened at its center, outside the playback toggle");
    }
    // 1. Desktop (normal motion, fine pointer)
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: "no-preference" });
      const page = await ctx.newPage();
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("console", (m) => { if (m.type() === "error" && !/404|Failed to load resource/.test(m.text())) errors.push(m.text()); });

      await page.goto(origin + "/");

      // Byte header checks inside real browser runtime
      const byteVerdict = await page.evaluate(({ two, one }) => {
        const c = window.__animChecks;
        return {
          twoGif: c.isAnimatedImageBytes(new Uint8Array(two)),
          oneGif: c.isAnimatedImageBytes(new Uint8Array(one)),
          truncated: c.isAnimatedImageBytes(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 0, 1])),
          png: c.isAnimatedImageBytes(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
        };
      }, { two: [...twoFrameGif], one: [...oneFrameGif] });
      assert.deepEqual(byteVerdict, { twoGif: true, oneGif: false, truncated: false, png: false });

      // Animated GIF starts playing when visible under normal motion
      const gifBox = page.locator("#pack-gif [data-animated-image]");
      await gifBox.waitFor({ timeout: 5000 });
      await page.waitForFunction(() => document.querySelector("#pack-gif [data-animated-image]")?.getAttribute("data-animated-state") === "playing", null, { timeout: 5000 });
      assert.equal(await page.locator("#pack-gif img").count(), 1, "playing GIF mounts <img>");
      assert.equal(await page.locator("#pack-gif canvas").count(), 0, "playing GIF unmounts still <canvas>");

      // Confirm pixels actually animate while playing (sample two screenshots of the element 450ms apart)
      const shot1 = await gifBox.screenshot();
      await page.waitForTimeout(450);
      const shot2 = await gifBox.screenshot();
      assert.ok(!shot1.equals(shot2), "playing animated WebP changes rendered pixels over time");

      // Verify desktop fine-pointer button size >= 32x32
      const pauseBtn = page.locator("#pack-gif [data-animated-control='pause']");
      const boxDesktop = await pauseBtn.boundingBox();
      assert.ok(boxDesktop && boxDesktop.width >= 32 && boxDesktop.height >= 32, `desktop Pause button >= 32px, got ${JSON.stringify(boxDesktop)}`);

      // Click Pause -> freezes immediately on <canvas> still frame; pixels stay identical
      await pauseBtn.click();
      await page.waitForFunction(() => document.querySelector("#pack-gif [data-animated-image]")?.getAttribute("data-animated-state") === "paused");
      assert.equal(await page.locator("#pack-gif canvas").count(), 1, "paused GIF renders still <canvas>");
      assert.equal(await page.locator("#pack-gif img").count(), 0, "paused GIF unmounts animating <img>");
      const pShot1 = await gifBox.screenshot();
      await page.waitForTimeout(450);
      const pShot2 = await gifBox.screenshot();
      assert.ok(pShot1.equals(pShot2), "paused GIF stays completely still");

      // Click Play -> resumes live animation
      await page.locator("#pack-gif [data-animated-control='play']").click();
      await page.waitForFunction(() => document.querySelector("#pack-gif [data-animated-image]")?.getAttribute("data-animated-state") === "playing");

      // Static sticker renders with no Play/Pause button
      const stickerBox = page.locator("#pack-sticker [data-animated-image]");
      await stickerBox.waitFor();
      assert.equal(await stickerBox.getAttribute("data-animated-state"), "static");
      assert.equal(await page.locator("#pack-sticker [data-animated-control]").count(), 0);

      // Broken/404 animation shows explicit role="alert" fallback and calls onError
      await page.waitForFunction(() => document.querySelector("#broken-gif [data-animated-image]")?.getAttribute("data-animated-state") === "failed");
      assert.match(await page.locator("#broken-gif [role='alert']").textContent(), /Couldn’t display Broken animation/);
      assert.equal(await page.locator("#broken-count").textContent(), "1");

      // Offscreen GIF starts paused while below viewport, then plays when scrolled into view
      const offBox = page.locator("#offscreen-gif [data-animated-image]");
      assert.equal(await offBox.getAttribute("data-animated-offscreen"), "true");
      assert.equal(await offBox.getAttribute("data-animated-state"), "paused");
      assert.equal(await page.locator("#offscreen-gif img").count(), 0, "offscreen GIF does not mount animating <img>");
      await offBox.scrollIntoViewIfNeeded();
      await page.waitForFunction(() => document.querySelector("#offscreen-gif [data-animated-image]")?.getAttribute("data-animated-state") === "playing");
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForFunction(() => document.querySelector("#offscreen-gif [data-animated-image]")?.getAttribute("data-animated-offscreen") === "true");
      assert.equal(await offBox.getAttribute("data-animated-state"), "paused");

      // Synthetic canvas failure fallback: getContext("2d") returns null
      await page.evaluate(() => {
        const orig = HTMLCanvasElement.prototype.getContext;
        window.__origGetContext = orig;
        HTMLCanvasElement.prototype.getContext = function () { return null; };
        window.__setCanvasFailMode(true);
      });
      await page.locator("#canvas-fail-gif [data-animated-fallback='still-unavailable']").waitFor();
      assert.match(await page.locator("#canvas-fail-gif").textContent(), /Paused · tap Play to view/);
      // Clicking Play still plays the live <img> cleanly even when still canvas failed
      await page.locator("#canvas-fail-gif [data-animated-control='play']").click();
      await page.waitForFunction(() => document.querySelector("#canvas-fail-gif [data-animated-image]")?.getAttribute("data-animated-state") === "playing");
      await page.evaluate(() => {
        HTMLCanvasElement.prototype.getContext = window.__origGetContext;
      });

      assert.deepEqual(errors, [], `desktop run had zero errors: ${errors.join("; ")}`);
      await checkTinyPicture(page);
      await ctx.close();
    }

    // 2. Touch viewport (390x844, hasTouch: true) + Reduced motion + ImageViewer animated check
    {
      const ctx = await browser.newContext({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
        reducedMotion: "reduce",
      });
      const page = await ctx.newPage();
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("console", (m) => { if (m.type() === "error" && !/404|Failed to load resource/.test(m.text())) errors.push(m.text()); });

      await page.goto(origin + "/");

      // Under reduced motion, animated GIF starts STILL (<canvas>, no <img>)
      const gifBox = page.locator("#pack-gif [data-animated-image]");
      await gifBox.waitFor();
      await page.waitForFunction(() => document.querySelector("#pack-gif [data-animated-image]")?.getAttribute("data-animated-state") === "paused");
      assert.equal(await page.locator("#pack-gif canvas").count(), 1);
      assert.equal(await page.locator("#pack-gif img").count(), 0);

      // Touch target must be >= 44x44px
      const playBtn = page.locator("#pack-gif [data-animated-control='play']");
      const boxTouch = await playBtn.boundingBox();
      assert.ok(boxTouch && boxTouch.width >= 44 && boxTouch.height >= 44, `touch Play button >= 44px, got ${JSON.stringify(boxTouch)}`);

      // Tap Play starts animation, tap Pause stops it
      await playBtn.tap();
      await page.waitForFunction(() => document.querySelector("#pack-gif [data-animated-image]")?.getAttribute("data-animated-state") === "playing");
      await page.locator("#pack-gif [data-animated-control='pause']").tap();
      await page.waitForFunction(() => document.querySelector("#pack-gif [data-animated-image]")?.getAttribute("data-animated-state") === "paused");

      // Open ImageViewer: starts paused under reduced motion, Play/Pause works in viewer toolbar
      await page.locator("#open-viewer").tap();
      const dialog = page.getByRole("dialog");
      await dialog.waitFor();
      await dialog.locator("canvas[role='img']").waitFor();
      assert.equal(await dialog.locator("img").count(), 0, "viewer respects reduced motion");
      await dialog.locator("[data-animated-control='play']").tap();
      await dialog.locator("img").waitFor();
      await dialog.locator("[data-animated-control='pause']").tap();
      await dialog.locator("canvas[role='img']").waitFor();
      await dialog.getByRole("button", { name: "Close" }).tap();
      await dialog.waitFor({ state: "detached" });

      assert.deepEqual(errors, [], `touch+reduced-motion run had zero errors: ${errors.join("; ")}`);
      await checkTinyPicture(page);
      await ctx.close();
    }

    console.log("animated_image_rendered PASS (desktop normal + touch reduced-motion + offscreen + synthetic failures + ImageViewer + strict CSP)");
  } finally {
    await browser?.close();
    server.close();
  }
}

main()
  .catch((e) => { console.error(e); process.exitCode = 1; })
  .finally(cleanup);
