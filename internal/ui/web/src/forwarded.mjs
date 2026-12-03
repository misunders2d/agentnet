// A message shared from another chat (history contribution or topic
// transfer) arrives as one quoted text block. Read it back, strictly, so it
// can show like a Telegram forward. Anything that is not exactly that text
// returns null and shows as written. Builders: client/historycontribution.go,
// client/topictransfer.go, static/historycontribution.mjs, static/topictransfer.mjs.
const iso = "\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d+)?Z";
const head = new RegExp("^Shared by \\S+ at " + iso + " · quoted (?:context|topic snapshot) from another chat\\.\n\n" +
  "Original speakers and times below are attributed by the person sharing this snapshot\\. Source tasks and permissions stay in the source chat\\." +
  "(?: Mention links in quoted text are inert\\. Later posts and running work remain there\\.| Quoted mention links are inert\\. Later messages and running work remain there\\.)?\n");
const item = new RegExp("\n(?:\\d+\\. )?([^\n]+) — (" + iso + ")\n\n(> [^\n]*(?:\n> [^\n]*)*)\n\n" +
  "\\[Open source message\\]\\(agentnet:message/([0-9a-f]{32})(?:\\?conv=([0-9a-f]{64}))?\\)\n", "y");
const note = /\n(Reply to selected item \d+\.|Reply outside the selected history; parent not shared\.|Original reply relationship retained in the source chat\.|Attached (?:selected|source) file: [^\n]+ \(\d+ bytes\)\.|\d+ source file\(s\) omitted\.)\n/y;

/** parseForward returns the shared messages, or null for any other text. */
export function parseForward(text) {
  const h = head.exec(text || "");
  if (!h) return null;
  const items = [];
  let at = h[0].length;
  for (;;) {
    item.lastIndex = at;
    const m = item.exec(text);
    if (!m) break;
    at = item.lastIndex;
    const notes = [];
    for (;;) {
      note.lastIndex = at;
      const n = note.exec(text);
      if (!n) break;
      at = note.lastIndex;
      // Files show as the message's own attachments.
      if (!n[1].startsWith("Attached ") && !n[1].startsWith("Original reply")) notes.push(n[1]);
    }
    items.push({ label: m[1], at: m[2], body: m[3].split("\n").map(l => l.slice(2)).join("\n"), id: m[4], conv: m[5] || "", notes });
  }
  return items.length && !text.slice(at).trim() ? items : null;
}

/** forwardName turns a snapshot's speaker label into a display name, without device addresses. */
export function forwardName(label, nameOf = () => "") {
  const person = s => {
    s = s.replace(/ \(as shared by [^()]*, not verified here\)$/, " (unverified)").replace(/ \([^\s()/]+\/[^\s()]+\)$/, "");
    return /^[^\s/]+\/[^\s/]+$/.test(s) ? nameOf(s) || s.split("/")[0] : s;
  };
  const agent = /^(Claimed agent|Agent) ([^,]+), [^;]+; host(?: person)?: (.+)$/.exec(label);
  return agent ? (agent[1] === "Agent" ? "Agent " : "Unverified agent ") + agent[2] + " · " + person(agent[3]) : person(label);
}
