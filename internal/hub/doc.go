// Package hub is the AgentNet Hub service: enrollment, directory, and an
// end-to-end-encrypted store-and-forward mailbox with push delivery.
//
// # Map of this package
//
//   - hub.go: [Hub] and [Open], the service's state; api.go: its routes
//     (/v1/...), whose wire types are in internal/protocol.
//   - store.go: the SQLite store and its schema steps (schema), only ever
//     appended.
//   - stream.go, wait.go, presence.go: the push streams, receipt waits and
//     who is online; push.go, notify.go: web push and notification alerts.
//   - members.go, person*.go, invites.go, google.go, realm.go,
//     workspace.go, pictures.go: membership, persons and their devices,
//     invitations, Google sign-in, the workspace and public profile
//     pictures.
//   - groups.go, group*.go, teams.go: groups and teams.
//   - blobs.go, storage*.go, attachmentdrive*.go, drivestorage.go:
//     ciphertext storage, quotas and Google Drive attachment storage;
//     keptattachments.go: history pages a reader asked the Hub to keep
//     past delivery until it releases them.
//   - schedule.go: scheduled messages, held sealed and released as ordinary
//     messages at their due time.
//   - release.go, update.go: the admin's release recommendation and the
//     latest-only policy that suspends outdated devices after grace (HTTP
//     426 update_required).
//   - signals.go: typing signals, in memory only; maint.go: [Maintenance]
//     cleanup, backup and [Restore].
//
// Invariants (AGENTS.md has the full product rules):
//
//   - The Hub stores ciphertext and routing metadata only; every request is
//     signed (internal/protocol).
//   - Pushes, never polling: the only periodic client request is the signed
//     ping acknowledgement.
//   - An outdated, revoked or re-keyed device costs only its own access;
//     senders never wait for it and its copies stay in custody.
//   - The hub never imports internal/client or internal/ui; it may import
//     internal/ui/static to serve the browser page (internal/arch_test.go).
package hub
