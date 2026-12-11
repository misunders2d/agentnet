// Structural sharing treats files as opaque: two distinct File objects never
// collapse into one, so removing photo 1 leaves photo 2 with its own bytes.
import test from "node:test";
import assert from "node:assert/strict";
import { resolveObjectURL } from "node:buffer";
import { share } from "./structural.ts";
import { peekLocalPreview, retainLocalPreview, releaseLocalPreview, clearLocalPreviews } from "./local-previews.ts";

const photo = (name, bytes) => new File([bytes], name, { type: "image/png" });

test("distinct File objects are not equal; the same one is", () => {
  const one = photo("1.png", "one"), two = photo("2.png", "two");
  const previous = { files: [{ key: "a", file: one }, { key: "b", file: two }] };
  const next = { files: [{ key: "b", file: two }] };
  const shared = share(previous, next);
  assert.equal(shared.files[0].file, two, "photo 2 keeps its own File after photo 1 is removed");
  assert.equal(share(one, photo("1.png", "one")) === one, false);
  assert.equal(share({ f: one }, { f: one }).f, one);
});

test("removing photo 1 leaves photo 2 its own preview bytes", async () => {
  clearLocalPreviews();
  const one = photo("1.png", "one"), two = photo("2.png", "two");
  const before = share(undefined, { _files: [one, two] });
  const after = share(before, { _files: [two] });
  const url = retainLocalPreview("l2", 0, after._files[0]);
  assert.equal(await resolveObjectURL(url).text(), "two");
  releaseLocalPreview("l2", 0, url);
  assert.equal(peekLocalPreview("l2", 0), undefined, "an unheld unused URL is freed");
});

test("a preview URL is made on mount, shared while mounted, revoked only when none holds it", async () => {
  clearLocalPreviews();
  assert.equal(peekLocalPreview("s", 0), undefined, "reading never makes a URL");
  assert.equal(retainLocalPreview("s", 1, new Blob(["x"], { type: "text/plain" })), undefined, "not a drawable picture");
  const first = retainLocalPreview("s", 0, photo("a.png", "a"));
  const second = retainLocalPreview("s", 0); // the same picture mounted twice (a row and its viewer)
  assert.equal(second, first);
  releaseLocalPreview("s", 0, "blob:other"); // a stale URL releases nothing
  releaseLocalPreview("s", 0, first);
  assert.equal(peekLocalPreview("s", 0), first, "still mounted once: never revoked");
  assert.equal(await resolveObjectURL(first).text(), "a");
  releaseLocalPreview("s", 0, second);
  assert.equal(peekLocalPreview("s", 0), undefined);
  assert.equal(resolveObjectURL(first), undefined, "revoked once unused");
});
