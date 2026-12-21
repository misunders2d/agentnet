// The text a GIF or sticker travels as in a draft and a message, and this
// device's favorites, recent choices and search (MEL-951). No browser.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";

const features = new URL("../web/src/features/", import.meta.url);
const pack = new URL("media-pack.mjs", features).href;
const load = async (name) => import("data:text/javascript," + encodeURIComponent(
  stripTypeScriptTypes(await readFile(new URL(name, features), "utf8")).replaceAll('"./media-pack.mjs"', JSON.stringify(pack))));
const { mediaPack, mediaText } = await import(pack);
const { splitMedia, joinMedia, mediaWords } = await import("../web/src/features/media-text.mjs");
const { choicesKey, mediaLimits, readChoices, toggleFavorite, recordRecent, searchMedia } = await load("media-choices.ts");

const [first, sticker] = [mediaPack[0], mediaPack.at(-1)];
const mark = mediaText(first);

// Whatever was typed comes back exactly, with and without an item.
for (const typed of ["", "hello", "hello\n", "a\n\nb\n\n", "- one\n- two", "> quoted", "[@Bob](agentnet:person/bob) hi", " "]) {
  for (const media of [[], [first], [first, sticker]]) {
    assert.deepEqual(splitMedia(joinMedia(typed, media)), { typed, media }, JSON.stringify(typed));
  }
}
assert.equal(joinMedia("hello", [first]), "hello\n\n" + mark);
assert.equal(joinMedia("", [sticker]), mediaText(sticker));
assert.deepEqual(splitMedia("hello\n" + mark), { typed: "hello", media: [first] }, "a single line break reads the same");
// Only exact whole last lines are items: anything else stays the person's text.
for (const text of ["x " + mark, mark + " ", mark + "\nafter", mark.replace("an1/", "an9/"), "[GIF]"]) {
  assert.deepEqual(splitMedia(text), { typed: text, media: [] }, text);
}
assert.equal(mediaWords("hi\n" + mark), "hi\n" + first.emoji + " " + first.name + (first.kind === "gif" ? " GIF" : " sticker"));
assert.equal(mediaWords(mediaText(sticker)), sticker.emoji + " " + sticker.name + " sticker");
assert.equal(mediaWords("x " + mark), "x " + mark);

const memory = (value) => { const kept = new Map(value === undefined ? [] : [[choicesKey, value]]);
  return () => ({ getItem: (key) => kept.get(key) ?? null, setItem: (key, next) => void kept.set(key, next) }); };
for (const bad of [undefined, "null", "{", "[]", '{"favorites":3,"recent":[1,null]}', JSON.stringify({ favorites: ["x".repeat(9000)] })]) {
  assert.deepEqual(readChoices(memory(bad)), { favorites: [], recent: [] }, String(bad).slice(0, 40));
}
const store = memory();
toggleFavorite(first, store); toggleFavorite(sticker, store);
assert.deepEqual(readChoices(store).favorites, [sticker.id, first.id], "newest first");
toggleFavorite(first, store);
assert.deepEqual(readChoices(store).favorites, [sticker.id]);
for (const item of [...mediaPack, mediaPack[0]]) recordRecent(item, store);
assert.equal(readChoices(store).recent.length, mediaLimits.recent);
assert.equal(readChoices(store).recent[0], mediaPack[0].id);
assert.deepEqual(readChoices(store).favorites, [sticker.id], "recent choices leave favorites alone");
for (let i = 0; i < 60; i++) toggleFavorite({ id: "an1/x" + i }, store);
assert.equal(readChoices(store).favorites.length, mediaLimits.favorites);

const names = (query) => searchMedia(mediaPack, query).map((item) => item.name);
assert.deepEqual(names(""), mediaPack.map((item) => item.name));
assert(names("ROCK").includes("Rocket") && names("launch ship").includes("Rocket"));
assert(names(sticker.emoji).includes(sticker.name), "an emoji finds its item");
assert.deepEqual(names("no-such-thing"), []);
const online = "klipy/sticker/" + "a".repeat(128); // KLIPY's longest name is remembered too
assert.deepEqual(recordRecent({ id: online }, store).recent[0], online);
assert.equal(readChoices(store).recent[0], online);

toggleFavorite(first, store, 'alpha');
assert.deepEqual(readChoices(store, 'alpha').favorites, [first.id]);
assert.deepEqual(readChoices(store, 'beta').favorites, []);

// A refused write keeps the choice for this visit (last: it is per page).
const full = () => ({ getItem: () => null, setItem: () => { throw new Error("QuotaExceededError"); } });
assert.deepEqual(toggleFavorite(first, full).favorites, [first.id]);
assert.deepEqual(readChoices(full).favorites, [first.id]);
assert.deepEqual(readChoices(full, 'beta').favorites, []);
console.log("composer media picker check PASS");
