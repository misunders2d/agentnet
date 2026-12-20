import assert from "node:assert/strict";
import { Engine } from "../static/engine.mjs";

function oldHeldOpen(m, msgs) {
  const wrote = (x) => x.fp && Number.isSafeInteger(x.ts) ? x.ts * 1000 : x.at;
  return m.state === "conv_held" && !msgs.some((x) => x !== m && (x.own || !x.fp && !x.excerpt_pid) && !x.sub && !x.target &&
    !String(x.origin || "").startsWith("agent:") && wrote(x) >= m.at);
}

const held = { id: "same", state: "conv_held", fp: "peer", at: 2000 };
const ownHeld = { ...held, fp: "", at: 3000 };
const secondHeld = { ...ownHeld };
const linked = { fp: "linked", own: true, at: 9000, ts: 2 };
const excluded = [
  { fp: "peer" }, { excerpt_pid: "excerpt" }, { sub: "event" },
  { sub: "edit", control: true }, { sub: "continuity" },
  { target: {} }, { origin: "agent:helper" },
].map(fields => ({ at: 4000, ...fields }));
const cases = [
  [], [held, ...excluded], [held, linked], [held, { ...linked, ts: 1 }],
  [held, { ...linked, ts: 1.5 }], [held, { at: 2000 }],
  [ownHeld, ownHeld, linked], [ownHeld, ownHeld, secondHeld, linked],
  [ownHeld, linked, { at: 3000 }], [held, { at: NaN }],
  [{ ...held, at: NaN }, linked], [{ ...held, at: "9" }, { at: "10" }],
];
for (const rows of cases) {
  const open = Engine.prototype.heldOpenIn(rows);
  assert.deepEqual(rows.map(open), rows.map(row => oldHeldOpen(row, rows)));
}

// A busy conversation needs one search for answers, even when every turn
// still waits. Conversations with no held turns do not pay for that search.
let reads = 0;
const pending = Array.from({length: 500}, () => ({...held, get own() { reads++; return false; }}));
const open = Engine.prototype.heldOpenIn(pending);
assert.equal(open({state:"manual"}), false);
assert.equal(reads, 0);
assert.ok(pending.every(open));
assert.equal(reads, pending.length);
