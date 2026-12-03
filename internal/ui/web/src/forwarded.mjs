// A message shared from another chat (history contribution or topic
// transfer) arrives as one quoted text block. Read it back, strictly, so it
// can show like a Telegram forward. Anything that is not exactly that text
// returns null and shows as written. Builders: client/historycontribution.go,
// client/topictransfer.go, static/historycontribution.mjs, static/topictransfer.mjs.
const iso = "(\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d{1,9})?Z)";
const head = new RegExp("^Shared by \\S+ at " + iso + " · quoted (context|topic snapshot) from another chat\\.\n\n" +
  "Original speakers and times below are attributed by the person sharing this snapshot\\. Source tasks and permissions stay in the source chat\\." +
  "( Mention links in quoted text are inert\\. Later posts and running work remain there\\.| Quoted mention links are inert\\. Later messages and running work remain there\\.)?\n");
const quote = " — " + iso + "\n\n(> [^\n]*(?:\n> [^\n]*)*)\n\n\\[Open source message\\]\\(agentnet:message/([0-9a-f]{32})";
// History items are numbered and name their source chat; topic items are neither.
const history = {
  item: new RegExp("\n(\\d+)\\. ([^\n]+)" + quote + "\\?conv=([0-9a-f]{64})\\)\n", "y"),
  note: /\n(Reply to selected item \d+\.|Reply outside the selected history; parent not shared\.|Attached selected file: [^\n]+ \(\d+ bytes\)\.|\d+ source file\(s\) omitted\.)\n/y,
};
const topic = {
  item: new RegExp("\n()([^\n]+)" + quote + "(?:\\?conv=([0-9a-f]{64}))?\\)\n", "y"),
  note: /\n(Original reply relationship retained in the source chat\.|Attached source file: [^\n]+ \(\d+ bytes\)\.)\n/y,
};
const real = at => !isNaN(Date.parse(at)) && new Date(at).toISOString().slice(0, 19) === at.slice(0, 19);

/** parseForward returns the shared messages, or null for any other text. */
export function parseForward(text) {
  const h = head.exec(text || "");
  if (!h || !real(h[1]) || (h[2] === "context") === !!h[3]) return null;
  const { item, note } = h[2] === "context" ? history : topic, items = [];
  let at = h[0].length;
  for (;;) {
    item.lastIndex = at;
    const m = item.exec(text);
    if (!m || !real(m[3]) || m[1] && m[1] !== String(items.length + 1) || items.length && (m[6] || "") !== items[0].conv) break;
    at = item.lastIndex;
    const notes = [];
    for (;;) {
      note.lastIndex = at;
      const n = note.exec(text);
      if (!n) break;
      at = note.lastIndex;
      // Files show as the message's own attachments.
      if (!/^(Attached |Original reply)/.test(n[1])) notes.push(n[1]);
    }
    items.push({ label: m[2], at: m[3], body: m[4].split("\n").map(l => l.slice(2)).join("\n"), id: m[5], conv: m[6] || "", notes });
  }
  return items.length && at === text.length ? items : null;
}

/** forwardName turns a snapshot's speaker label into a display name, without device addresses. */
export function forwardName(label, nameOf = () => "") {
  const person = s => {
    s = s.replace(/ \([^\s()/]+\/[^\s()]+\)$/, "");
    const claimed = / \(as shared by [^()]*, not verified here\)$/;
    const unverified = claimed.test(s);
    s = s.replace(claimed, "");
    if (/^[^\s/]+\/[^\s/]+$/.test(s)) s = nameOf(s) || s.split("/")[0];
    return unverified ? s + " (unverified)" : s;
  };
  const agent = /^(Claimed agent|Agent) ([^,]+), [^;]+; host(?: person)?: (.+)$/.exec(label);
  return agent ? (agent[1] === "Agent" ? "Agent " : "Unverified agent ") + agent[2] + " · " + person(agent[3]) : person(label);
}
