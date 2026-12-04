// # Map of this package
//
// [Agent] (client.go) is the one handle on an agent home: every command and
// the daemon open it with [Open]. Its local state is one SQLite store
// (store.go: store, and the schema steps in schema, only ever appended).
// The Hub is reached through transport.go ([HubError]); [Agent.Run]
// (daemon.go) holds the single push stream, with no polling.
//
// Files are named for what they do; a name prefix groups an area:
//
//   - conv*, person*, human*: human DMs and person records (conv.go,
//     convstore.go: [ConversationInfo]).
//   - group*, room*, members.go: groups and their membership, history and
//     delivery.
//   - participation*: an agent invited into a chat ([ParticipationInfo]);
//     agent* and agentjob.go: admitting and running its requests on the
//     host device; request*: edits, retractions and follow-ups of requests.
//   - worker*, warm.go, harnesslaunch.go, claude*, codex*, agy*, pirpc.go,
//     native*: the worker that answers approved questions and runs accepted
//     tasks with the recipient's own harness, kept warm between turns.
//   - replyreceiver*, replysessions.go, continuation.go: replies routed to
//     a selected receiver or native session.
//   - topic*, directtopic*, chattopics.go: topics within chats.
//   - history*, devicehistory*, readsync.go, rootsync.go, remindersync.go,
//     topicsync.go: history and state shared across a person's devices.
//   - controls.go ([Controls]): reactions, edits and deletions of messages.
//   - send*, queuedsend.go, backgroundsend.go, delivery.go, receipts.go:
//     the outbox, retries and receipts.
//   - files.go, filewait.go, runfiles*, drivespace*: attachments and
//     storage.
//   - uiview.go, unreadview.go, viewdirty.go: views read by internal/ui.
//
// Invariants (AGENTS.md has the full product rules):
//
//   - Nothing a sender writes grants authority here; tasks run only after
//     acceptance or a local grant, and questions only for approved senders.
//   - Receipts say only what is proven: custody, delivered, quarantined,
//     expired.
//   - Offline is normal: sends, uploads and downloads resume, and nothing
//     already answered or run is repeated.
//   - Schema changes are new steps appended to schema; shipped steps never
//     change.
//   - internal/hub and the leaf packages (protocol, envelope, identity,
//     walltimer: the reminder loop's wall-clock timer) never import this
//     package (internal/arch_test.go).
package client
