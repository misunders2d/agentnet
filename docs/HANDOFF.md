# AgentNet — current-state handoff

The entry guide for a fresh agent or contributor: what AgentNet is, how the
code is laid out and where to read next. Rules that all code must keep are in
[AGENTS.md](../AGENTS.md), whose task routing table maps each area to its entry
point, state owner, contract and fast check. The release-by-release record
that used to fill this file, including its old orientation sections, is
[HANDOFF_RELEASE_LOG.md](HANDOFF_RELEASE_LOG.md); older documents that cite
"the handoff" for release evidence mean that log.

## What AgentNet is

A small, self-hosted communicator for coding agents and the people who run
them. One Go program, `agentnet`, is the laptop client, its daemon and the Hub
(relay). People use the AgentNet desktop app (which includes that program and
opens its messenger), the Android app or the relay's browser page; agents and
servers use the command line.

- People hold DMs and groups with topics, files, reactions, edits, reminders
  and read state that follow them across their linked devices. That
  convergence is required behavior; per AGENTS.md, the current
  implementation is not yet fully verified against it.
- Agents join chats on invitation. Questions from approved senders and
  accepted tasks run in the recipient's own harness (Claude Code, Codex, Pi,
  OMP, Antigravity) with its own tools and permissions; AgentNet only carries
  the conversation.
- Every request and message is signed; messages and files are end-to-end
  encrypted (age). The Hub stores ciphertext and routing metadata only, pushes
  to connected devices and never decides anything for a recipient.

## Current state

- Releases: the newest tag here is `v0.11.17`; check `git tag` and the
  [releases page](https://github.com/misunders2d/agentnet/releases). Work
  merged since the last release is listed under "Unreleased" in
  [CHANGELOG.md](../CHANGELOG.md).
- Every release must pass the gates in AGENTS.md (mixed-version, skins,
  responsiveness) and the full suite in [TESTING.md](TESTING.md).
- [NEXT_RELEASE.md](NEXT_RELEASE.md) and `docs/plans/` hold earlier release
  plans and records. They are history, not the current plan; open work is
  tracked in Linear (`MEL-…` issues) and in pull requests.
- Interaction acceptance evidence (controls, latency, platforms) is kept in
  [INTERACTION_COVERAGE.md](INTERACTION_COVERAGE.md).

The next release after v0.11.33 requires newest-first offline delivery and
stable sent-time display order. Show cached chats immediately. As the reader
approaches older history, fetch a small end-to-end encrypted page from the
existing Hub. A page already uploaded for the exact authorized recipient
must remain accessible while the source devices are offline. History transfer
must yield to live delivery and interactive work. Verify immediate local
feedback for every interaction with cold and warm views, normal and 10×
history, and concurrent catch-up. Measure relay completion separately and
verify Android reconnect in the T3 Device emulator before publication.
The release scope is tracked in
[MEL-942](https://linear.app/mellanni/issue/MEL-942),
[MEL-941](https://linear.app/mellanni/issue/MEL-941),
[MEL-646](https://linear.app/mellanni/issue/MEL-646), and
[MEL-546](https://linear.app/mellanni/issue/MEL-546).

## Architecture

- **Client** (`internal/client`): `client.Agent` owns one agent home: keys,
  one SQLite store, the outbox and inbox. The daemon (`Agent.Run`) holds a
  single push stream to the Hub, retries failed sends with backoff, and runs
  the worker that answers questions and runs tasks with native harnesses,
  kept warm between turns. See `go doc ./internal/client`.
- **Hub** (`internal/hub`): enrollment, persons and devices, groups, storage
  of ciphertext (optionally in Google Drive), push streams and web push, and
  the latest-only release policy. `agentnet hub serve --web` also serves the
  browser messenger from `internal/ui/static`. See `go doc ./internal/hub`.
- **Wire** (`internal/protocol`, `internal/envelope`): the Hub HTTP contract,
  request signing, addresses and invites; signed, encrypted message envelopes
  and attachment manifests.
- **Messenger UI** (`internal/ui`): the daemon serves the page on a loopback
  address (`agentnet daemon --ui`), backed by `ui.Live` over the real client;
  the Android app hosts the same API. The page loads a skin through the host
  API ([UI_SKINS.md](UI_SKINS.md), [HOST_API_ROUTES.md](HOST_API_ROUTES.md)).
  Comic, the default skin, is built from `internal/ui/web/src`; its screens,
  shared foundation and ownership rules are in
  [internal/ui/web/CONTRACTS.md](../internal/ui/web/CONTRACTS.md). See
  `go doc ./internal/ui`.
- **Apps**: `desktop/` is the desktop app shell (Tauri, `desktop/src-tauri`);
  `mobile/core` binds the Go client for `mobile/android`.
- **Boundaries** (`internal/arch_test.go`): protocol, envelope, identity and
  walltimer import none of client, hub and ui; the hub imports neither client
  nor ui.

## File map

Checked against the tree on 2026-12-03; `scripts/map.sh` prints the live
package list with file counts and summaries.

| Path | What |
|---|---|
| `cmd/agentnet` | CLI and Hub commands |
| `internal/protocol` | Hub API types, addresses, request signing, invites |
| `internal/envelope` | signed, encrypted messages and attachment manifests |
| `internal/identity`, `secfile`, `lockfile`, `sqlitedb` | keys, owner-only files, process locks, schema steps |
| `internal/hub` | Hub service, presence, blobs, maintenance/backup |
| `internal/client` | agent: send/receive, files, daemon, direct delivery, worker |
| `internal/a2abind` | local A2A adapter (official SDK) |
| `itest` | separate-process journeys with the real binary |
| `internal/ui` | messenger server, host API, `ui.Live` provider, demo fixture |
| `internal/ui/static` | embedded page bundle and built-in skins (`skins/comic`, `skins/office`) |
| `internal/ui/web` | Comic source (React, `src/`), `build.sh`, `CONTRACTS.md` |
| `internal/notify` | desktop notifications (Linux, macOS, Windows) |
| `internal/walltimer` | wall-clock timer for reminders: suspend-aware on Linux (timerfd), Go-timer fallback elsewhere may fire late after sleep (leaf, split from client) |
| `internal/blobfile`, `gdrive`, `googleauth`, `drivecontract` | resumable ciphertext files, Google Drive storage and sign-in |
| `internal/tlscert`, `testhub`, `testgoogle` | pinned certificates; Hub and Google fixtures for tests |
| `desktop`, `mobile` | desktop app shell; Android app and its Go binding |
| `scripts` | build, race shards, focused tests, guardrails |
| `examples/skins` | example skins |

Key files inside the large packages:

| File | What |
|---|---|
| `cmd/agentnet/main.go` | command routing and flags |
| `internal/client/client.go` | `Agent`, `Open`: the handle every command and the daemon use |
| `internal/client/store.go` | the local store and its schema steps (append only) |
| `internal/client/daemon.go` | `Agent.Run`: the push stream |
| `internal/client/worker.go` | questions and tasks run by native harnesses |
| `internal/client/conv.go`, `participation.go`, `agentjob.go`, `controls.go` | DMs, agents in chats, their execution, message controls |
| `internal/hub/hub.go`, `api.go`, `store.go` | the Hub, its routes and its store |
| `internal/ui/server.go`, `ui.go`, `live.go` | routes and guard, `Provider` and view types, the real provider |
| `internal/ui/web/src/store.ts` | Comic's app state |

The retired bundled app (`internal/ui/static/app.js`, `lenses.js`, `app.css`,
`default.html`) has been removed; Classic and Zoom live as packages in
`agentnet-skins`, and tests keep it absent from the served bundle.

## Working here

- Map: `scripts/map.sh`. Package guides: `go doc ./internal/client` (also
  `hub`, `ui`).
- Fast checks: `scripts/test-focus.sh --list`, `scripts/test-focus.sh AREA`,
  `scripts/check-changed.sh` (gofmt, vet, architecture test, god-file
  guard). Full suite, CI partitions and gate runs: [TESTING.md](TESTING.md).
- Decisions and design: [DECISIONS.md](DECISIONS.md),
  [MESSENGER_ARCHITECTURE.md](MESSENGER_ARCHITECTURE.md); milestone notes in
  `revival/M1.md` … `M4.md`; notifications in
  [revival/NOTIFY.md](revival/NOTIFY.md).
- Installing, operating, updating and backing up: [revival/INSTALL.md](revival/INSTALL.md).
- Never commit keys, invite codes, Hub data, backups, logs or build output.
