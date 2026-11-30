import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { copyImage } from "./image-clipboard.mjs";

const png = new Blob(["PNG fixture"], { type: "image/png" });
const jpeg = new Blob(["JPEG fixture"], { type: "image/jpeg" });
const image = { naturalWidth: 1920, naturalHeight: 1080 };

function replaceGlobal(t, key, value) {
  const saved = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  t.after(() => {
    if (saved) Object.defineProperty(globalThis, key, saved);
    else delete globalThis[key];
  });
}

function browser(t, write) {
  replaceGlobal(t, "navigator", { clipboard: { write } });
  replaceGlobal(t, "ClipboardItem", class { constructor(data) { this.data = data; } });
}

test("starts clipboard write in the click turn and passes through the source PNG", async t => {
  let data;
  browser(t, ([item]) => { data = item.data; });
  const writing = copyImage(png, image);
  assert.deepEqual(Object.keys(data), ["image/png"]);
  assert.equal(await data["image/png"], png);
  await writing;
});

test("converts a non-PNG at its natural size and awaits the native acknowledgement", async t => {
  const drawn = t.mock.fn();
  const canvas = { getContext: () => ({ drawImage: drawn }), toBlob: (callback, type) => {
    assert.equal(type, "image/png");
    callback(png);
  } };
  replaceGlobal(t, "document", { createElement: tag => {
    assert.equal(tag, "canvas");
    return canvas;
  } });
  const refused = new Error("native clipboard refused");
  await assert.rejects(copyImage(jpeg, image, async pendingPNG => {
    assert.equal(await pendingPNG, png);
    throw refused;
  }), refused);
  assert.deepEqual([canvas.width, canvas.height], [1920, 1080]);
  assert.deepEqual(drawn.mock.calls[0].arguments, [image, 0, 0]);
});

test("rejects conversion failure, clipboard denial and missing support", async t => {
  replaceGlobal(t, "document", { createElement: () => ({
    getContext: () => ({ drawImage() {} }), toBlob: callback => callback(null),
  }) });
  const write = t.mock.fn(([item]) => item.data["image/png"]);
  browser(t, write);
  await assert.rejects(copyImage(jpeg, image), /Could not convert/);
  write.mock.mockImplementation(() => Promise.reject(new Error("denied")));
  await assert.rejects(copyImage(jpeg, image), /denied/);
  globalThis.ClipboardItem = undefined;
  await assert.rejects(copyImage(png, image), /unavailable/);
  assert.equal(write.mock.callCount(), 2);
});

test("Android stages the exact PNG under a gesture and cancels a refused write", async () => {
  const requests = [];
  let refuse = false;
  const window = { AgentNetAndroid: {
    postMessage(raw) {
      const request = JSON.parse(raw);
      requests.push(request);
      const ok = !refuse || request.type !== "clipboard:image:finish";
      queueMicrotask(() => this.onmessage({ data: JSON.stringify({ id: request.id, ok, transfer: "png", error: "Clipboard refused" }) }));
    },
  } };
  const activation = { isActive: false };
  const script = await readFile(new URL("../../../static/android.js", import.meta.url), "utf8");
  runInNewContext(script, { window, document: { addEventListener() {} }, navigator: { userActivation: activation }, btoa });
  const write = window.__agentnetAndroid.copyImage;
  const bytes = Buffer.alloc(70000, 0xc3);
  const source = Promise.resolve(new Blob([bytes], { type: "image/png" }));
  await assert.rejects(write(source), /Tap Copy image/);
  assert.deepEqual(requests, []);

  activation.isActive = true;
  await write(source);
  const [start, ...rest] = requests;
  const finish = rest.pop();
  assert.equal(start.type, "clipboard:image:start");
  assert.equal(start.size, bytes.length);
  assert.equal(finish.type, "clipboard:image:finish");
  assert.equal(rest.length, 3);
  assert(rest.every(request => request.type === "clipboard:image:chunk" && request.transfer === "png"));
  assert.deepEqual(Buffer.concat(rest.map(request => Buffer.from(request.data, "base64"))), bytes);

  refuse = true;
  await assert.rejects(write(source), /Clipboard refused/);
  const cancelled = requests.at(-1);
  assert.equal(cancelled.type, "clipboard:image:cancel");
  assert.equal(cancelled.transfer, "png");
});
