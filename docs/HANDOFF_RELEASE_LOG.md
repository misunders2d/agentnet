> **History.** Moved here unchanged from `docs/HANDOFF.md` on 2026-12-03.
> Release-by-release notes up to the v0.10.10 candidate, then the original
> orientation sections 1–6, parts of which are outdated (the v0.2.1 baseline,
> the old file map). The current entry guide is [docs/HANDOFF.md](HANDOFF.md).

# AgentNet Revival — Fresh Agent & Contributor Handoff Guide

## v0.10.10 candidate (MEL-748) — November 4, not released

Branch `t3/v0110-responsive`. Owner reports after v0.10.9: the app froze during
catch-up, messages sat in the queue and were cancelled, and every interaction was
slow on the ThinkPad. Causes, fixes, measurements and what is still unshown are in
[interaction evidence](INTERACTION_COVERAGE.md#mel-748-v01010-candidate--november-4-2026).
Exact control evidence, Back on real engines, send-to-custody and what stays unproven are
there too. Run the opt-in journey with `AGENTNET_CUSTODY=1`. A new client test changes the
assignment of every test after it, so re-derive and rebalance `scripts/race-shard.sh`.
UI tests and the client's race partitions start new stores from a copy of the fresh schema
(`schematest.Use`), and their runs say how many: those results are not schema proof. Every
other client run, CI's native jobs included, runs every step.
Pre-CI review not cleared; no full, platform or skins qualification has run.

## v0.10.9 published and Hub deployed — November 3

[App v0.10.9](https://github.com/misunders2d/agentnet/releases/tag/v0.10.9) at
`cabe5c3c`, MEL-747: a recovered person's own frozen old identity heals, and
messages naming a claim-frozen person wait. Hub image
`agentnet-revived:v0.10.9-cabe5c3c`. Follow-ups open: Bohdan's quarantined rows and
closing MEL-747 after on-device checks. The owner found the app froze on this
release; see the candidate above.

## v0.10.8 published and Hub deployed — November 3

[App v0.10.8](https://github.com/misunders2d/agentnet/releases/tag/v0.10.8) at
`78aac66d`, MEL-736 messaging continuity from the same verified Google email. Hub
image `agentnet-revived:v0.10.8-78aac66d`. Three Hub deploys that day each started
the 30-minute grace period, after which older devices cannot send until they update.

## MEL-736 Option A candidate — November 2 evening

`mel736-one-person` implements messaging continuity from the same verified
Google email and complete exact old-device revocations, including the existing
Bohdan Remove/re-allow split. Go client/CLI and browser derive one directory/DM
view, preserve original signed records, route ordinary replies through the
current person's valid root, and resolve current group messaging without a
replacement membership signature. Native grants remain exact and never move.
See [the scoped design](plans/MEL736_CONTINUITY.md). Phase 1 remains parked,
pushed and unmerged at `t3/mel736-continuity` / `fa134267`; do not integrate it
for this fix. No merge, tag, release or deployment is authorized here.

Verification completed locally November 2–3: vet passed; focused package checks
22 passed / 0 failed / 1 rendered opt-in skip (rendered separately passed).
All eight new Go recovery regressions have passing race runs; browser parity,
real-Hub DM/group continuation and the real-binary daemon restart journey pass.
Rendered Comic continuity covers 10/100 messages, desktop/phone widths,
concurrent arrival and delayed HTTP 503: final normal-run feedback below 548 ms
(open/notice) and 119 ms (pending send). Four screenshots inspected.

**Not release-qualified.** Both CLI race partitions passed (219 parent tests,
2 skips). All 18 client and all three UI race partitions failed or timed out;
many tests never started. Fixed two introduced regressions (duplicate current
person reads; held-group notice projection); focused race reruns pass. Eight
UI rendered failures reproduce on untouched source; nine additional rendered
failures remain unclassified. Existing IndexedDB/native/SDK opt-ins skipped.
See [exact commands, counts and limits](plans/MEL736_CONTINUITY.md#verification--november-23-review-candidate)
and [interaction evidence](INTERACTION_COVERAGE.md#mel-736-option-a-recovered-person-and-continued-chat--november-2).
Group messaging follows recovery without new signatures; recovered group-admin
governance is not qualified. Lost keys do not restore ciphertext to a fresh
device. Physical platforms, external skins and release gates remain unverified.

## v0.10.7 published and Hub deployed — November 3

[App v0.10.7](https://github.com/misunders2d/agentnet/releases/tag/v0.10.7) is
public and Latest at 08:07:24 UTC from
`21938aa732d2177e865788087ffafebabc0087e7`. It contains only the Comic
read/scroll fixes:

- A read clears its unread badge at once, also when the overview is newer
  than the open view; an older pre-commit overview cannot bring it back, a
  newer arrival keeps its count, and a failed write restores the badge
  (MEL-741).
- Opening a chat lands at the first unread message instead of mid-history
  (MEL-742).

All twelve payloads plus SHA256SUMS verified in the draft and again after
publication: names as v0.10.6, checksums match, and linux-amd64 reports
v0.10.7 at that revision with a clean tree.

Gates, all on that commit before the tag:

- Full dispatch CI 41544186822 green on attempt 3. Linux native passed
  `./itest` with `AGENTNET_REQUIRE_COMPAT=1`, so `TestMixedVersion` ran
  against v0.10.6. Attempt 1 failed native macOS, Windows client-4/-5 and
  race client-5; all passed on rerun.
- Push CI 41558327512 still red after attempt 3: Windows client-0
  `TestGroupHistoryWitnessGuestDerivedParent`. Client Go code is unchanged
  since v0.10.6, each attempt failed different tests, and the same partition
  passed in 41544186822. Recorded as a flake, not fixed.
- Platform run 41558411719: desktop ×3 green; Android failed all 4 attempts.
  Three attempts hit "Original system bars not restored". One lost the final
  Binder result of the groups/topics latency suites after their workload had
  finished. Two latency misses: scroll-prepend 1015 ms and
  quote-exact-parent 1040 ms. The same classes hit commits without these
  changes (f2baf644, 31b9aee2, f11c5211; aeaf6a9a measured quote-exact-parent
  1044 ms). History latencies measured in the same range as on v0.10.6.
  Fresh Android-only runs 41573344938 and 41573352942 on the same commit both
  passed: 17 latency suites, zero bound misses, no fixture failure. Their
  desktop job never started, because `desktop_os` takes a JSON list. The
  owner approved publishing on this evidence. The Android gate fails about
  half of its runs on these emulator classes; that is a gate defect still
  open.
- Skins gate at the exact pin: 333 checks with zero skipped and 37 runtime
  groups passed (five recorded as inapplicable).
- Release build 41577908521 green.

[Gallery v2026.11.03](https://github.com/misunders2d/agentnet-skins/releases/tag/v2026.11.03)
is Latest from `c8feb73`: Classic, Holonet and Zoom 1.11.1, Office 1.8.1,
Pulp 1.10.1; all require v0.10.7. `published/catalog.json` and the sampled
Classic and Office entries fetched unauthenticated at the tag match the
commit.

The owner authorized this one Hub image upgrade. The Hub started v0.10.7 at
08:09:44.133318661 UTC from the public Linux binary (sha256
`f74ca3a6cad50b601f104af111aad89f220f46226132da8c6364246bd1109cc4`).

- Image `agentnet-revived:v0.10.7-21938aa7`, id
  `sha256:449edcee3738e37017e621f0d26a3926da4cf04d99ea130cf0a68ff3f9c3baee`.
- Public HTTPS reports v0.10.7 with realm
  `4bd7c66953ccf5496fad8eadbab945bd`; volume and settings preserved; zero
  container restarts; schema 25. Neighbor unchanged.
- Curl-fetched `/assets/engine.mjs` matches the tag with BUILD v0.10.7:
  sha256 `18cf5ebd80247df12b6f9f6239f4c3d979a00d8c876e564c8b5ad84ca438358e`.
  `/assets/skins/comic/entry.mjs` is byte-identical to the tag (sha256
  `6231f41499ffd04b941eeeb753fac0d864bda043dd529a53bce2ab2335c4fced`).
- The local snapshot and isolated storage rehearsal verified 748 files, 731
  local blobs and 8,945 remote Drive references (Hub offline about 13 s for
  the capture).
- Release directory `/opt/agentnet-revived/releases/v0.10.7-21938aa7`:
  v0.10.6 scripts reused with only WORK changed. Compose was verified to
  differ only in the image line, and the live settings to equal v0.10.6's.

## v0.10.6 published and Hub deployed — November 2

[App v0.10.6](https://github.com/misunders2d/agentnet/releases/tag/v0.10.6) is
public and Latest at 17:24:24 UTC from
`cfa66090aa2bf81fb47810808cb7439e78142db8`. It contains only the MEL-736
peer fix (owner: ship it alone first): a person who lost every device and
rejoined with Google after an admin removed and re-allowed their email is
pinned as a new person, no longer frozen by peers as an email conflict, once
the Hub reports the old person's devices revoked. Messages held as
`identity_conflict` are released for retry. Go client and browser engine.
Recovery request, admin approval and Start again (DECISIONS, November 2)
come in a later release.

All twelve payloads plus SHA256SUMS verified in the draft: sizes, names (as
v0.10.5) and checksums match, and linux-amd64 reports v0.10.6 at that
revision with a clean tree. Public assets fetched unauthenticated match the
identical SHA256SUMS.

Gates, all on that commit before the tag:

- Push CI 41466686316 green on attempt 3 (Linux native ran `TestMixedVersion`
  against v0.10.5 with `AGENTNET_REQUIRE_COMPAT=1`). Flakes passed on rerun:
  native Windows `TestAdminRecommendationNeverSuspends` (404 unknown stream),
  Windows client-5 `TestP6SecurityStaleMembershipCarrier` timeout, native
  macOS `TestDeviceDecisionsRendered` feedback bound (500 ms); the first
  macOS rerun was cancelled for lack of a runner.
- Platform run 41486510510 (desktop ×3, Android) green.
- Skins gate at the exact pin, with network: 326 checks, zero skipped, every
  suite of all five published skins, qa-orbit and qa-overlay pass; Classic
  and Zoom motion remain the explicit inapplicable groups.
- Release build 41488499376 green.

[Gallery v2026.11.02.2](https://github.com/misunders2d/agentnet-skins/releases/tag/v2026.11.02.2)
is Latest from `9b771cb`: only the agentnet version fields and derived hashes
changed, versions unchanged. All 153 files under `published/` fetched
unauthenticated at the tag match the commit.

Owner authorized this one Hub image upgrade. Hub starts v0.10.6 at
17:32:37.472241073 UTC from the public Linux binary (sha256
`1335eeb00646bdbb420ad9bb397e8e2be5942923a4d238968f483e1ed3d41c58`).

- Image `agentnet-revived:v0.10.6-cfa66090`, id
  `sha256:50ea3d30ab7f32d4b5b6996e0ad0d6bc73c04c6cf256bbbda415f27af51fb1ac`.
- Public HTTPS reports v0.10.6; realm
  `4bd7c66953ccf5496fad8eadbab945bd`, volume/settings preserved;
  zero container restarts, schema 25.
- Neighbor id `5cdc33d3f40c7c7248bb1a0880a6e464a374d28bb1acc8da57b88178d385d3c9`
  and StartedAt `2026-10-26T12:40:43.89210067Z` identical before/after.
- Curl-fetched `/assets/engine.mjs` matches the tag with BUILD v0.10.6:
  sha256 `c54f5934c5353c519991c6eeb8aa3e95e765202308be5f6a65bf5834ee89b20b`.
  `device.mjs` and `core.css` byte-identical to tag, respective SHA256:
  `596724aabf292bc7007fdadac373f2ffad1bb868dbd157b74947f65d16aacce6`,
  `d25a7736bf30d792d77fb2eca788e3261481811ae8620cb11096758ad4bc18a0`.
- Local snapshot and isolated storage rehearsal verify 732 files, 715 local
  blobs and 8,945 remote Drive references; remote bytes were not downloaded.
- Release directory `/opt/agentnet-revived/releases/v0.10.6-cfa66090`.
  v0.10.5 scripts reused with only WORK changed, after helper exec;
  live baseline captured and compose verified image-line-only before/after.
  Existing snapshots, volumes and older releases retained.

## v0.10.5 published and Hub deployed — November 2

[App v0.10.5](https://github.com/misunders2d/agentnet/releases/tag/v0.10.5) is
public and Latest at 14:00:17 UTC from
`0b7a758504cb1b02cb70d0d90fc7cd234839455a`. It contains:

- Linux app video plays past 2 s and Expand replaces the WebKit fullscreen
  that crashed (MEL-734); Smaller video reuses its prepared file.
- Agent dismissals run side by side.
- The app badge gets a pushed running unread total (MEL-731).
- Windows app updates check that both programs were written (MEL-735).

All twelve payloads plus SHA256SUMS verified in the draft: names and
checksums match, and linux-amd64 reports v0.10.5 at that revision with a
clean tree. The public SHA256SUMS is identical.

Gates, all on that commit before the tag:

- Push CI 41445269061 green on attempt 2. Attempt 1:
  `TestRelayAttachmentDriveConsentNetworkDoesNotBlockLocalCustody/ensure_folder`
  on native Windows, a chunk "storage error" and its 500 ms bound;
  `internal/hub` is unchanged since October 31.
- Platform run 41445702317 (desktop ×3, Android) green. The f2baf644 run
  41439334454 had failed Android's fullscreen fixture "Original system bars
  not restored"; Android code is unchanged.
- `TestMixedVersion` against v0.10.4 passed (71 s).
- Skins gate at the exact pin, with network: 326 checks, zero skipped, every
  suite of all five published skins, qa-orbit and qa-overlay pass. Classic's
  contract send had timed out twice on f2baf644, cause unknown. Its journey
  now reports the composer state on failure.

[Gallery v2026.11.02.1](https://github.com/misunders2d/agentnet-skins/releases/tag/v2026.11.02.1)
is Latest from `203920c`: Office and Pulp entries regenerated for the Comic
video player, versions unchanged. The catalog and skin.json files at the tag
match `published/`.

Hub starts v0.10.5 at 14:04:41 UTC from the exact public Linux binary
(sha256 `9ca1c546…a1c5`):

- Public HTTPS version/realm, volume/settings and the neighboring service
  verify; zero restarts, schema 25.
- The served `/assets/engine.mjs` matches the tag with its BUILD stamp;
  `device.mjs` and `core.css` match byte for byte.
- Local recovery verifies 698 files, 681 local blobs and 8,945 remote Drive
  references.
- The v0.10.4 staging scripts were reused with only `WORK` changed. The
  compose file differed from the v0.10.4 baseline only by its image line.

## Video in the Linux app — November 2 (released in v0.10.5)

Owner (ThinkPad, v0.10.4 AppImage): Smaller video re-prepared on each click,
playback froze about 3 s in, and maximizing a video aborted the app.

- Freeze: mediabunny's MP4 muxer writes each track's half-second chunks in
  encoder order (it interleaves only fragmented output), so the file holds
  ~1.5 s of picture ahead of its sound. The app's WebKitGTK 2.50.4 with
  GStreamer 1.20.3 range-seeks in its source, reads wrong bytes
  (avdec_h264 "Invalid NAL unit size") and the picture sticks at 2.0 s.
  Time-ordered half-second chunks still stutter; one sample per chunk (as
  ffmpeg writes) plays. `features/video-interleave.ts` rewrites boxes only:
  index first, every sample its own chunk in decode-time order, all other
  boxes byte for byte. Used for every prepared MP4 and, in WebKitGTK only,
  for inline playback of received MP4/QuickTime (falls back to the bytes as
  sent). Regression: `TestVideoInterleaveRewritesTimeOrder` (ffmpeg +
  mediabunny fixtures, QuickTime with B-frames/edit list/rotation, fragmented
  and truncated refused).
- Crash: the owner's Codex symbolized the core: WebKit's fullscreen
  controller released a client whose checked-pointer count was zero, and
  WebKit aborts on that. `desktop/src-tauri/src/main.rs` turns WebKit
  fullscreen off on Linux; the player offers Expand (`ui/VideoViewer.tsx`),
  as Telegram Desktop's own viewer. The abort itself was not reproduced.
- Smaller: the draft keeps the prepared file (`StagedFile.prepared`); Smaller
  again and Smaller after Original reuse it.

Evidence and limits: docs/INTERACTION_COVERAGE.md (top). Not fixed: the
gallery skins' shared player (skins/shared/video-file.mjs) has no Expand and
no rewrite; with WebKit fullscreen off it cannot enter fullscreen either.
Faster Smaller (Telegram Android converts after send) is not built.
`TestImageViewerRendered` (not in CI) needed its fixture's Drive and topic
transfer 404s marked expected; its leave-cleanup check is timing-flaky before
and after this change.

## Windows app update checks what the installer wrote — November 2 (released in v0.10.5)

A colleague's Windows PC lost `agentnet-app.exe` and `agentnet.exe`; the
NSIS installer then exited 0 without writing them ("Can't write …", shown
only when run by hand). Later evidence there: the two names stay refused in
`%LOCALAPPDATA%\AgentNet` after a reboot with no open handle (Sysinternals
Handle), other names write fine, and the same program under another name
runs. Most likely the managed security product (Bitdefender) blocks those
paths; not proven, and not something the updater caused or can bypass.

- After a silent install, `installedWindowsApp` requires both programs to
  exist, be non-empty and differ from the copy in `previous-app`, then the
  version check as before. Otherwise the update fails with "Windows or
  security software may have blocked it" and restores the copy.
- Backup and restore copy each file up to 100 times 100 ms apart, as
  Telegram Desktop's `updater_win.cpp` does.
- Preparing an update removes `app-update-*` folders older than ten minutes
  whose helper can be deleted (Windows kept every attempt's folder);
  Telegram Desktop clears `tupdates` the same way.

Regressions: `TestAppUpdateWindowsInstallerExitZeroChecksBothPrograms`,
`TestCopyAppTreeRetriesHeldFile`, `TestRemoveOldAppUpdates`. Not run: a real
NSIS installer on Windows against a blocked path. The installers are
unsigned; signing is the owner's decision.

## Agent dismissals side by side — November 2 (released in v0.10.5)

Owner: dismiss agents "asyncronously" — each dismissal blocked the next for
10–15 s. The room panel held one lock through the POST and the room's
reload. Now each agent's dismissal is a store entry (`agentDismissals`,
the device-removal pattern): its own button shows "Dismissing…" at once,
the other cards stay usable, repeated input shares one request, a refusal
restores only that card with its reason, and the notice still waits for the
refreshed room. Counterpart tdesktop `kickParticipant` (removes the row,
then sends; per-participant request dedupe). Evidence and limits:
docs/INTERACTION_COVERAGE.md (top). New `TestAgentDismissalsRendered` is in
CI's rendered list. Found, not fixed: `TestComicPhoneRejoinRendered` (not in
CI) fails before and after at its "Bring Analyst in" step; the group route's
button now reads "Invite … as a member".

## Broken pipes on v0.10.4: the ping's content pair and the badge's pull — November 2 (released in v0.10.5, MEL-731)

Owner: "investigate the broken pipe". Read-only on the owner's v0.10.4
daemon (pid 1011; no restart, no token): 10 min of `ss` mapping each
`ui: write: broken pipe` port to its client process and byte counts. All 7
were the desktop app's unread badge (`agentnet app`), none the webview:
the badge's 255-byte overview GET hit its 5 s timeout and the daemon wrote
the ~612 KB overview 1–3 s later. Those builds took 6–8 s, because two
content revisions ~100 ms apart each made a build under `overviewMu`.
`PRAGMA data_version` and WAL frame pages showed each 90 s Hub ping
committing two empty-table `DELETE FROM history_archive_export_errors` (an
archive wake each; not in the change chain). A probe test (1 s Hub
heartbeat, stack per bump) found both content bumps came from
`postOutboxBackground`'s unconditional `NoteChange()` after every pass,
including passes that sent nothing.

Fix: the pass signals a change only when `total_changes()` moved (the store
has one connection, so direct updates count; a query error still
signals). Probe after: 5 pings, content unchanged. Regression check in
`TestQueuedSendReturnsBeforePostAndOrdersTwoTurns` (fails before: 17 → 18).
The ping pair had also hidden a badge gap: a failed overview GET marked
the badge partial and nothing asked again until the next change, which the
ping used to supply. 8c84235e added a retry-once; the push below replaces
it and the pull altogether.

Counterparts (owner: "inspect how slack and telegram and whatsapp are doing
this"). TDLib 4c6377aa (`MessagesManager.cpp`
`set_dialog_last_read_inbox_message_id`, `send_update_unread_message_count`):
each chat list keeps unread totals in memory, saved in the binlog; a chat's
change adds its delta, and `updateUnreadMessageCount`/`updateUnreadChatCount`
(a few integers) go out only when the delta is non-zero, postponed while
catching up (`running_get_difference_`). Telegram Desktop 5ff61571
(`dialogs_main_list.cpp` `unreadStateChanged`, `data_session.cpp`
`unreadBadge`, `main_domain.cpp` `updateUnreadBadge`): each entry keeps its
`UnreadState`; the list adds `now − was` and fires a change; the tray badge
reads the in-memory sum; row repaints coalesce (`updateChatListEntryPostponed`).
Slack (closed; "Making Slack Faster By Being Lazy", 2017): one `users.counts`
call lights the whole channel list at start, then the WebSocket brings model
updates. WhatsApp (closed; Baileys 81345beb, `process-message.ts`,
`chat-utils.ts`): per-chat `unreadCount` deltas (+1 per real incoming
message, 0 on a synced mark-read) as `chats.update`, events buffered during
sync. None rebuilds the chat list for a badge, none pulls the list on a
timeout, and keep-alive pings produce no update. Reused here: signal only on
an actual change (the send-pass fix), per-chat counters updated on write
and a pushed total for the badge (below). Not yet reused: per-row list
updates for the page.

Owner: "Proper fix first" — build the running count, release together.
The badge now follows Telegram's pushed total and builds no view:
- Store (`unreadview.go`, new schema step): table `unread_dirty(key, seq)`
  and triggers on the writes that can change unread — inbox/outbox insert,
  delete and updates of the projection's columns (read_at, conv, kind, sub,
  local, ref_id, replica, via, status, lid, …; not job or delivery state),
  device history rows, attention marks, reply-receiver inputs,
  conversations and erasures. Each names its chat (`c:`conv) or direct peer
  (`p:`peer) and gives that key a seq above all others. Readers keep a
  high-water mark and never write: a reader's DELETE broke attention
  actions' `total_changes()` snapshot check ("this chat changed; try
  again"). The triggers are UPSERTs, not `OR REPLACE`: a statement's own
  `OR IGNORE` (inbox inserts, `UPDATE OR IGNORE`) overrides a trigger's
  conflict clause and kept the old seq
  (`TestUnreadConversationCandidatesKeepLegacyExcerpts`; fails with the
  REPLACE form: the read mark is missed).
- Daemon (`internal/ui/liveunreadcount.go`): while something watches, a
  worker recounts only the marked chats with the overview's own projection
  (`ConversationMessages` unread rows per chat, `peerTopics` per peer,
  mutes excluded) and keeps the per-chat map; the first pass counts all.
  Each completed overview at the same revision cross-checks the total; a
  difference logs once and recounts everything; a pass during which
  content changed is not cross-checked (it may hold part of a write)
  (`TestLiveUnreadProvider` asserts the running total equals `alert_total`
  in every scenario, local mutes included, and that the cross-check never
  fired).
- `/api/workspaces/events` carries each workspace's `alert_total`, absent
  until counted, and sends a change when the total moves even without new
  content; nothing when neither moved
  (`TestWorkspaceEventsCarryRunningUnreadTotal`; fails without the
  total-only change). The stream holds a watch per bound workspace and
  releases it on removal or disconnect.
- Badge (`cmd/agentnet/appunread.go`): sums the pushed totals; no overview
  GET, no 5 s timeout, no retry. On reconnect it keeps the last display
  until every workspace is counted (`TestAppUnread*`; the fake host
  serves only the stream and fails on any other request).
Limits: a touched group chat is recounted from all its rows (the same
per-chat work the overview does), not by a delta; the page still rebuilds
the overview on each change — per-row updates reusing the per-chat map are
the next item. Two empty `history_archive_export_errors` DELETEs per ping
remain (no change signal; minor writes).
The stream's only reader is the badge; `/api/workspaces/events` is not a
skin route (docs/HOST_API_ROUTES.md), so the contract is unchanged.
Local runs: `TestBundledUpdateStartsClosedAppWithoutLimitingAcceptedStaging`
fails every run on this laptop, at a111a0f8 and 392f6f6a alike;
`TestAppCheckLeavesBusyUnsupportedAppUntouched` intermittently. A local
process sends `GET /` to `localhost:<test port>` (logged), which the fake
app rejects. Environment, not code; CI 41359862557 ran them green.
CI 41414947441 (8c84235e) failed four recorded load flakes, Linux race
shards green: macOS `TestDeviceDecisionsRendered` (feedback over 500 ms),
Windows `TestDaemonStatusUsesRunningProcessAndDoesNotChangeCallerPath`
(readiness i/o timeout), `TestProofQueueTransientRepeatsOnePage` and
`TestRoomDismissalReachesLateJoiner` (group copies still waiting at the
fixture's deadline).

## v0.10.4 published and Hub deployed — November 2

[App v0.10.4](https://github.com/misunders2d/agentnet/releases/tag/v0.10.4) is
public and Latest at 01:51:23 UTC from
`392f6f6a8d17dc1891373842e71f2f28e6cafce5` (quiet hooks and one shared
overview build, MEL-731). All twelve payloads plus SHA256SUMS verified in
the draft (names, checksums, linux-amd64 reports v0.10.4 at that revision
with a clean tree); the public SHA256SUMS is identical. Gates, all before
the tag: CI 41359862557 green (attempt 2, see the MEL-731 section);
platform run 41368055217 (desktop ×3, Android) green on attempt 2 (attempt 1:
the emulator's `history.quote-exact-parent` local feedback passed the
1000 ms bound in the baseline vector; no UI code changed);
`TestMixedVersion` against v0.10.3 passed with `AGENTNET_REQUIRE_COMPAT=1`
(96 s); skins gate network-isolated (loopback up), run 1: 326 checks, zero
skipped, every suite of all five published skins, qa-orbit and qa-overlay
pass. [Gallery v2026.11.02](https://github.com/misunders2d/agentnet-skins/releases/tag/v2026.11.02)
is Latest from `0d7df3e` (only `agentnet` fields, manifests and catalog
changed); all 153 raw files match `published/`.

Hub starts v0.10.4 at 01:52:46 UTC from the exact public Linux binary
(sha256 `53074f04…1806`); public HTTPS version/realm, volume/settings and the
neighboring service verify, zero restarts, schema 25; the served engine.mjs
matches the tag with its BUILD stamp. Local recovery verifies 598 files, 581
local blobs and 8,945 remote Drive references. The v0.10.3 staging scripts
were reused with only `WORK` changed; the compose file differed from the
v0.10.3 baseline only by its image line. The owner's daemon and app updated
themselves within two minutes (acceptance numbers in the MEL-731 section).

## Owner decisions: chat open and big files — November 1 (released in v0.10.3)

Opening a chat (owner: "investigate why opening a chat is slow"), measured on a
private offline snapshot of the owner's store, one connection, machine load ~9:
the 641-message chat opens in 2.2 s on v0.10.2, ~0.8 s with `outbox_lid`
(30% loading every message, 20% `SelectGroupHistory`, 13% `Participations`,
~12% per-message proposal/continuation checks). Opening marks the chat read,
which rebuilds the chat list: `dmOverview` loads every message of every chat
(`ConversationMessages` per DM) just to draw rows, 3–4 s, and an open during it
takes +0.3–0.7 s. Paging alone gives ~2x on a big chat (the chat-wide work
stays), not the ~10x first estimated. Owner decision: "List fix, then
paging": first make the list read each chat's last message and unread count
only, then load the newest page first (topics, jump to a quote, unread jump
and in-chat search then need server-side paging).

Big files (owner: large videos should be offered for download as on
Telegram, with cache cleaning). Today `prefetchFiles` downloads every received
file whatever its size. Telegram checked in source: Android
(DrKLO/Telegram 3de37c8c, `DownloadController.java`) defaults to auto-download
of videos ≤10 MB on mobile data (15 MB Wi-Fi, 500 KB roaming), other files
≤1 MB (3 MB Wi-Fi), photos ≤1 MB; its server may replace these presets (not
checked). Desktop (tdesktop 5ff61571, `data_auto_download.cpp`): files and
photos ≤8 MB (files 0 in channels); videos are never downloaded as files and
autoplay streamed up to 50 MB. Owner decisions: videos over 10 MB and other
files over 3 MB wait for a tap ("Download · size" with progress), photos as
today, on every relay ("Every relay"). Corrected before that choice: no relay
deletes attachments by itself (`GET /v1/storage` policy: manual operator
cleanup only); `agentnet hub cleanup` (admin, default: delivered over 30
days) removes delivered attachments, Drive copies included
(`cleanupRemoteAttachment`), so a skipped file is lost only through that
command, with or without Drive. An earlier "Drive relays only" choice rested
on my wrong claim that relays without Drive delete after 30 days. The
existing Settings → System "Review received cache…" cleaner is enough.

Big files, implemented (unreleased): `client/filewait.go` —
`keptAutomatically` (pictures always; video names over 10 MiB and other
files over 3 MiB wait), `prefetchFiles` skips them and files the relay
answered 404 for (`file-gone/` marker, like `cache-cleared/`); views carry
`fetch: "wait"|"fetching"` (cleared copies wait too) or `availability:
"unavailable"` once gone. `POST /api/files/{id}/{i}/fetch` starts a
background download (one per blob, lockfile-shared with the prefetcher,
stopped on Close); `GET .../progress?after=` answers once the download
moved past the bytes the page showed, ended, or 20 s passed: held request,
no page timer (an SSE event kind would need every host's listener changed;
hints are targeted, so a new kind was possible but touched 5 hosts). Comic
`Message.files.tsx`: "Download · size" button, progress bar shown before the
request returns, failure text + Retry, Play/save only once here; state shared
per file between chip and video. Skins: `fetch` and the two routes are in
docs/UI_SKINS.md (`host.file` row) and HOST_API_ROUTES.md. agentnet-skins
0ee0f5e (source only, unpublished) gives Classic, Holonet and Zoom the same
Download · size, progress, Retry and gone states (`file-fetch.mjs`;
tests/big-file-download.test.mjs at 390/1280, fails on the old skins);
Office and Pulp overlay Comic. Publish with the next gallery release. Android pages are this bundle over `ui.Live`, so the routes apply there,
not run on a device. `markFetch` per view file: one stat; two config key
probes only for a file not held (not timed on owner data). Tests: `TestKeptAutomatically`,
`TestBigReceivedFilesWaitForATap` (fails with the rule removed; race clean),
`TestFileFetchRoutes`, media latency suite `files.big-download-refused` /
`files.big-download` (Chromium 1440: feedback 31/15 ms, done 361/921 ms with
300 ms + 4×120 ms invented delays). Not run: WebKit/Android/Windows hosts,
10x history, the browser device (B keeps no files: routes answer "Unknown
request.").

List fix, step one (unreleased): a chat's view filtered history, sync and
proof copies by `sub`, stored after the inline envelope, so it read every
skipped copy (biggest chat: 3,169 of 3,266 outbox rows are history copies,
~4.7 KB each; each list rebuild read ~68 MB). Appended step `outbox_conv_sub`
on `outbox(conv, created_at, sub)` lets SQLite reject them in the index
(`TestConversationViewSkipsCopiesInIndex` fails without it). Same snapshot,
load 10–18: list rebuild 4.2–5.2 s → 1.8–2.2 s, the 641-message chat 640 →
267 ms, the next 476 → 196 ms. Device-thread queries on `conv IS NULL` now
use the new index too; timed equal to `outbox_conv_lid`. Remaining per
rebuild (~1.9 s): `dmOverview` ~0.8 s (whole chats loaded for one row),
`topicOverview` ~0.8 s over 962 threads, `HistoryProgress` ~0.2 s. Owner
chose "Paging next" over lean list rows. Paging research (Telegram source and
the measured ceiling) is in docs/INTERACTION_COVERAGE.md "Chat open and
history paging": Comic already mounts 24/80 groups, fetch paging would cut
only ~25% of a 0.24–0.36 s open; asked owner whether to continue.

## Owner daemon at a full core on v0.10.2 — November 1–2 (released in v0.10.4)

**Still busy on v0.10.3 (MEL-731, In Progress).** Process 1011 re-executed into
v0.10.3 at 23:38. Twenty minutes later, read-only /proc samples showed 116%
over 20 s, then 119%, 91% and 115% over 30 s windows, with the desktop app
open and machine load 6–8. `outbox_lid` did not settle it.

Measured November 2, read-only (change socket, `ss` byte counters, /proc,
`PRAGMA data_version` on a `mode=ro` connection; no restart, app left open):
the daemon is not busy all the time. Each content change starts a burst of
about 13 s at 100–150% CPU (357 MB/s of 4 KB page reads, 3.3 MB SQLite
temp sorts in /var/tmp), then it idles at 0%. A burst serves 4–5 overview
builds of ~600 KB: the page asks `/api/overview?topics=1`, while the desktop
app's badge (`fetchAppUnread`) asked plain `/api/overview`, a second cache
slot, so every change built both, one after the other under `overviewMu`.
The badge's 5 s timeout then dropped slow answers (the `ui: write: broken
pipe` lines, ~6/min). The most frequent trigger: every Claude/Codex hook
(each tool call of every session) re-saved its unchanged reply-session row
and dialed the daemon socket; the daemon bumps content on every dial. One
tool call here gave 2–3 changes ~1.5 s later, so working agents kept the
daemon near a core. Fix (v0.10.4): the badge asks the page's variant
(`alert_total` is the same, `unread_provider_test.go`), and an unchanged
registration is neither written nor announced (`quietHook` in
`TestClaudeReplyRegistryRenewalAndDetach` and
`TestNativeOriginCodexExactThread`; both fail without the fix). A Codex
`queue` that failed now retries at the next store change or Hub ping, not
the next tool call. Not fixed: one overview build still costs ~2.5–3 s here
(temp sort, `dmOverview`, `topicOverview`), each reload asks the Hub for
agent catalogs (`loadAgentNames`), and the kick handler bumps content for
the daemon's own wakes too. `TestCodexRoomToolQuestionAndCancellation`
fails locally with and without this change (context deadline); CI passed it
on ddf830d4. CI 41359862557 (392f6f6a) is green on attempt 2 after
rerunning windows-client (0): `TestGroupInvitationAsksEachCheckOnce` timed
out on group context (no hook path), as the Windows group-context failures
of 41322661937 did.

**Accepted on the owner's daemon (v0.10.4, MEL-731 In Review).** Process
1011 updated itself and switched to v0.10.4 at 03:53:51 (same pid), and the
app restarted as a whole. Two of this session's tool calls then gave no
change at all. Over 60 s: 9% CPU, 39 MB/s of reads (was ~107% and
357 MB/s). Over the next 3 minutes with the app open and agents idle: 4%
average, no broken pipes; the only changes came in pairs 90 s apart (the Hub
ping interval), each costing one build of ~3–5 s at 20–30% instead of a
13 s burst. The ping pair was `postOutboxBackground`'s unconditional change
signal (see the broken-pipe section above).

After the self-update (same pid re-executed into v0.10.2) the owner's daemon
still used about 1.1 cores: ~235 MB/s of 4 KB SQLite page reads from cache
against a 196 MB `agent.db`, 134 MB of it `outbox` (28,000 rows, envelopes
inline before `state`/`conv`/`lid`, so a scan walks every overflow page). The
desktop app's webview asked for a view every few seconds and often hung up
before the reply ("ui: write: broken pipe"). Profiled offline on a private
snapshot (deleted after; network-less sandbox): overview 4.3–6.9 s, worst chat
1.6–4.1 s; `CanConfirmProposal`, `remoteRequestFor`, `SentCopies` and other
lookups by `lid` alone scanned `outbox` once per shown message (17 of 26
outbox scans found by `EXPLAIN QUERY PLAN` over every outbox query).
Appended step `outbox_lid` (`outboxlidindex_test.go`): worst chat 0.4–0.6 s,
overview 2.1–3.1 s, total profile CPU ~22 s → ~12 s (machine load ~10, so
±50%). A 32/64 MB page cache gave nothing once the index existed and was
dropped. Remaining cost, not fixed: overview's `dmOverview` (2.7 s CPU) and
`topicOverview`/`peerThreadGroups` over 962 threads (2.1 s) load whole
conversations for list rows; 9 outbox scans remain (`maint.go:75`,
`proposal.go:346`, `proposalchoice.go:130/209`, `remindersync.go:165`,
`replyreceiver.go:372/649`, `replyreceiver_worker.go:322`, `store.go:756`).
CI 41325785187 (ddf830d4: big files + race partition rebalance) is green
first time. Its predecessor 41322661937 failed: race client-12 passed the
600 s bound after the two new tests shifted the round-robin split (fixed by
pins in scripts/race-shard.sh; now client-9 513 s, client-13 537 s, client-12
done well inside), plus three Windows group-context timing failures that
passed in the next run. CI 41312366138 (72d5419c, outbox_conv_sub) is green on attempt 2 after
rerunning Windows jobs that flaked. CI 41300899837 (3b5aa442) is green after rerunning desktop / app (ubuntu):
the downloaded `linuxdeploy` failed bundling the AppImage once with no
reason given. Not verified on the owner's running daemon (no restart);
acceptance comes with the next release. The home also keeps every pre-upgrade snapshot
(`agent.db.v48.bak` … `v88.bak`, about 1.6 GB).

## Message times carry their day — unreleased, November 1

87186a2a: Comic message times show their day when not today ("Yesterday
6:13 PM", "Thu 6:13 PM", "Oct 24, 6:13 PM", year if older); details in
docs/INTERACTION_COVERAGE.md. Classic, Holonet and Zoom got the same day lines
and stamps in agentnet-skins 621a603 (source only: `npm run check` passes
322 of 325, the 3 failures being "published entry.mjs matches dist: run npm
run publish" for those skins, which the next gallery release regenerates
with version bumps). Owner: hold for the next release.
CI 41288532459 failed `TestCLISendReportsDelivery` (`send --wait 0` saw the
peer's receipt; fixed in 7405619b to accept it) and Windows
`TestAdminRecommendationNeverSuspends` (stream lease during the clear,
passed in the next run). CI 41290653635 (7405619b) is green after rerunning
Windows client 5: `TestGroupTurnKeptOfflineNotSentToUnrevokedRemovedDevice`
hit the open `groupTurnsFixture` stall. New detail: Alice's two group-proof
copies for Bob stayed `queued` 19–21 s with no gate and no error (never
attempted, not a failed send), so Bob held her seq-1 context `proof_pending`
(reported to Alice as `quarantined`: held copies live in the quarantine
table). The same queued proof was recorded before v0.10.2 (run
41132521965). Not reproduced locally: 12 of 12 with a random 0–300 ms relay.

## v0.10.3 published and Hub deployed — November 1

[App v0.10.3](https://github.com/misunders2d/agentnet/releases/tag/v0.10.3) is
public and Latest at 21:30:41 UTC from
`ddf830d4365a7355d0e29916b3da0c49a3ca9991` (chat open and list speedup,
big received files wait for a tap, Comic day stamps). All twelve payloads
plus SHA256SUMS verified in the draft (names, checksums, linux-amd64 reports
v0.10.3 at that revision with a clean tree); the public SHA256SUMS is
identical. Gates on that commit: CI 41325785187 green; `TestMixedVersion`
against v0.10.2 passed locally (210 s); skins gate network-isolated (loopback
up), run 4: 326 checks, zero skipped, every suite of all five published
skins, qa-orbit, qa-overlay and the native request suite pass (runs 1–3 at
load 4–18 from Memento's worker timed out waits; agentnet-skins
PROVENANCE.md). Platform run 41353179934 (desktop ×3, Android) is green, but
it was dispatched after publication: push CI skips Android qualification, so
dispatch `platform_only` before tagging next time.
[Gallery v2026.11.01.1](https://github.com/misunders2d/agentnet-skins/releases/tag/v2026.11.01.1)
is Latest from `dc7993b`; all 153 raw files match `published/` (Classic,
Holonet, Zoom 1.11.0 with the Download control and day lines).

Hub starts v0.10.3 at 21:38:22 UTC from the exact public Linux binary
(sha256 `b7fde305…a402`); public HTTPS version/realm, volume/settings and the
neighboring service verify, zero restarts, schema 25; the served engine.mjs
matches the tag with its BUILD stamp. Local recovery verifies 598 files, 581
local blobs and 8,945 remote Drive references. The v0.10.2 staging scripts
were reused with only `WORK` changed; the compose file differed from the
v0.10.2 baseline only by its image line.

## v0.10.2 published and Hub deployed — November 1

[App v0.10.2](https://github.com/misunders2d/agentnet/releases/tag/v0.10.2) is
public and Latest at 23:10:57 UTC October 31 from
`40baa3f1c9a7da60eb8f0152ba125c5e24eb6eb6`. All twelve payloads plus
SHA256SUMS match the verified draft byte for byte. Gates on that commit:
CI 41245674459 green (Linux `itest` with `AGENTNET_REQUIRE_COMPAT=1`, so
`TestMixedVersion` ran against v0.10.1); platform run 41248782261 desktop
×3 green, Android green on rerun (attempt 1 lost the compose suite's final
Binder result after its workload finished, the script's documented case);
skins gate run 1 network-isolated: 324 checks, zero skipped, every suite of
all five published skins and the native request suite pass; the generated
qa-orbit scaffold's motion check failed (sweep ended before read). Run 2 at
load 10 (unrelated local services) timed out 15 s waits in Classic browser
and Classic/Holonet/qa-orbit touch. Same acceptance as v0.10.1.
[Gallery v2026.11.01](https://github.com/misunders2d/agentnet-skins/releases/tag/v2026.11.01)
is Latest from `5ec3326e6f3d3e1904fea2f7476691fb8f0a9805`; all 150 raw files
match `published/`.

Hub starts v0.10.2 at 23:14:35 UTC from the exact public Linux binary
(sha256 `b5f07557…d5a5`); public HTTPS version/realm, volume/settings and the
neighboring service verify, zero restarts, schema 25. Local recovery
verifies 549 files, 532 local blobs and 8,945 remote Drive references. The
v0.10.1 staging scripts were reused with only `WORK` changed.

Seen during the gates, not chased: the owner's installed v0.10.1 daemon
used about one core at idle (top, 18 h process). Recheck once it runs
v0.10.2.

## Relay checks once per action, together — v0.10.2, October 31

Owner chose "fix lag, then release". The CI timing failures and the felt
delay share one cause: sends and invitations asked the relay the same
checks again and one after another. Each device key, person roster, device
profile and the relay's features is now asked once per action
(`internal/client/roundtrips.go`), members' checks go together, and an
inline send's copies to different devices go out at once (`deliverEach`,
four slots as the outbox). While connected, features are read once and an
unchanged caps record or agent catalog is not republished
(`relayCache`, `profilecache.go`). Decision and numbers: docs/DECISIONS.md
2026-10-31. No protocol change; no cross-action cache.

Slow-relay knob for tests: `AGENTNET_TEST_RELAY_DELAY=100ms` (fixed) or
`~600ms` (random up to). `testhub.Proc` also records `Requests()`,
`Arrivals()` and takes `SetHold` (hub `Config.Wrap`, tests only).
Regression tests at the end of `internal/client/workspaces_test.go`
(kept last so race partitions do not shift; the two fixture tests are moved
to light partitions 10 and 17 in `scripts/race-shard.sh`):
`TestRoundTripsAskOnce`, `TestRelayCacheOnOneConnection`,
`TestGroupSendAsksRostersTogether`, `TestGroupInvitationAsksEachCheckOnce`;
the last three fail with the prefetch, the unchanged-caps skip or the
invitation's memo removed. Copies to different devices now arrive in any
order: `TestGroupHistoryWitnessGuestDerivedParent` waits for the executor's
own copy (it had relied on one-by-one sends). Local non-race client sweep
(4 parallel parts, load ~28): 1483 pass; that test and
`TestSelfConsentBeforeFanout` failed and are fixed (the latter by not
prefetching before the invitation is stored). Under that load the witness
test once also failed at "public scope is not held here yet"; 8/8 on both
HEAD and this tree at equal load afterwards. Recorded as a load flake.

CI 41241761984 (3b14cf7d): a guest's invitation now may arrive before the
group context it is read with (carriers go independently), and
`Participation` reports `ErrGroupContextPending` meanwhile. Waits on a
participation state use `pollState` (participation_test.go), which reads
that as not yet; `stateAt` stays strict for one-shot checks. Fixed:
`TestProactiveAgentMessageAdmission/group_guest`,
`TestConversationResourcesMembersCASRestartAndGuestBoundary`,
`TestHistoryContributionSelectedFilesAndGuestAuthority` (old code passed
4/4 at a 300 ms relay, new failed 4/4 before the helper). Not from this
change: race `TestGroupHistoryWitnessGuestDerivedParent` "new phone accepts
old inert history" (open finding below, reproduced on clean `5a7da455`) and
Windows `TestGroupHistoryWitnessRetiredOwnEndForwarder` (fixture stall
below).

## Invited agent on an offline or outdated device — v0.10.2, October 31

Owner phone report on v0.10.1: own Claude stuck "Joining on
admin/linux-laptop…". That laptop ran no AgentNet daemon and was on v0.10.0,
so the relay would also suspend it (latest-only rule). The invited agent's
line now says "<device> is offline · joins when it’s back" or "<device>’s
AgentNet is behind · update it there", from the current relay directory
(`DirMember.suspended`, new). Evidence: docs/INTERACTION_COVERAGE.md top
section. `TestOwnInviteBrowserHostJourney`'s rendered part is not in CI's
rendered list and had failed on HEAD (a read-only lookup counted as a
write); fixed, run locally only. A full non-race `go test ./internal/ui`
(617 s, `unshare -rn`) failed once in `TestBrowserGroupWarmRecovery`
("remote newer context cannot complete the older remaining-member fanout");
it passed 3/3 alone and does not touch the changed code. Load flake, not
yet investigated.

`TestCLIQueuedNamedAgentJourney` "timed out waiting for exact CLI
invitation" is solved, and it was not late delivery (that earlier reading is
corrected here). CI 41222025163's timeline showed Bob admitting all of
Admin's copies by +1.7 s with nothing held. Logging Bob's view of the
participation showed it already `active`: Bob approved Admin, so it accepts
without a click (grantConsent, MEL-713). When that accept lands before the
test's first poll, a wait for exactly `invited` never matches. Locally
(`taskset -c 0,1`) it failed 4/25 runs. The wait now accepts `invited` or
`active`, and `accept-agent` resends this device's own accept. Result: 0/25
failures, with 6 runs where the accept came first.

CI 41226877641 (8447634e): the CLI journey passed on Linux and macOS. It
failed only on timing elsewhere: Windows client
`TestTopicOrganizationReviewedGroup` (one send took 7 s, so a 10 s budget
ended at 11.2 s; one copy to bob sat `queued` with no error), Windows client
`TestGroupHistorySelectedTextAdmission` (51 s, group copies held
`proof_pending`) and macOS `TestMessagePopupsImmediateRendered` (reactions
popup missed its 500 ms frame). No run has been green since 1df69c08: 9 in a
row, some from this session's own test slips (fixed). The stalled copies show
no error, so the send retry (d5f5b25b) never ran for them; it is not
implicated. Copies that sit `queued` with no attempt behind a slow Hub
request are the open lead.

CI 41222025163, recorded only: Windows client `TestAgyNamedGroupResponder` (the
agy hub `Get` exceeded its 10 s deadline; Admin's copies to carol sat
`queued` 8.5 s with no gate and no error, so they were never attempted) and
Windows native `TestAttentionReplyPendingRendered` (19/20 cases passed; the
`workspace`/report/390 page never showed "Reports from other computers"
within 30 s after loading; each case uses a fresh page). Both look like
runner starvation; neither was investigated further.

CI 41218773896 (a6472b50): the macOS CLI journey passed; macOS failed
`mobile/core` `TestPhoneLinkedStateDismissesExactNotices` instead: its
`MarkUnread` got "attention: this chat changed; try again" (three snapshot
attempts each saw a daemon write). internal/client and internal/ui tests
already retry exactly that mutation-free refusal; the mobile test now does
too.

## A transiently failed send waited for the next ping — v0.10.2, October 31

CI runs 41132521965 and 41181824394 (both green on rerun) failed three tests
waiting on group delivery: Windows `TestP6FixCapturedTurnsOnlyAndEpochFence` and
`TestRoomHostEvidenceReadsOnceAndStaysFresh` (same minute, in
`groupTurnsFixture`), Windows `TestGroupLifecycleConcurrentInvitationsReissuedForFreshConsent`
and macOS `TestCLIQueuedNamedAgentJourney` ("timed out waiting for exact CLI
invitation"). The CLI journey failure is the one earlier blamed on the MEL-698
lock retry; it recurs after that revert (10056517), so that retry is not its
cause. Each failure had group messages held `proof_pending` ("verified
decryptable context unavailable"). In the `groupTurnsFixture` snapshot, Alice's
seq-1 group proof for Bob was still `queued`, and a loopback Hub GET in the same
minute hit its 60-second deadline.

Mechanism, proven by a probe: with both daemons running and no other traffic,
one failed `POST /v1/messages` left the message queued for over 40 seconds. A
retryable failure kept the copy queued, and only connect, the 90-second Hub
ping or unrelated traffic flushed it again. Under CI load a transient failure
then outlasts the tests' 15–30-second waits; for people, one Hub error could
hold a message up to 90 seconds in a quiet chat. Owner decision: retry soon.
`retrySendSoon` (backgroundsend.go) arms one wake 1 s after a transient
failure, doubling to 45 s while sends keep failing; a handover resets it.
Nothing is armed for a copy held by its own gate, for update-required or for a
stopping daemon. The wake is `kickNow`, armed and fired only during a daemon
run (corrected below). `TestQueuedSendTransientFailureRetriesSoon`
delivers in about 3.5 s (the probe on the old code: still queued after 40 s);
`TestRetrySendSoonOnlyForTransientFailures` pins the gate and the backoff. The
eight tests that inject POST failures pass under `-race`. Local stress did not
reproduce the CI failures (96 of 96 runs of the three group tests passed under
`-race` at load average 16). `groupTurnsFixture` now also logs, for each queued
group copy on failure, its age, error text and the delivery gate evaluated
read only, so a held copy shows whether its gate or a failed send kept it.

CI run 41193103059 on d5f5b25b failed four jobs, and the retry fix does not
explain two of them. macOS `TestCLIQueuedNamedAgentJourney` failed again with
the same signature (Bob holds Admin's group messages `proof_pending`, "verified
decryptable context unavailable"); its cause is still unknown. Windows client
partition 5 `TestSharedTopicExactGuestLiveAndHistorical/group` timed out in the
linked phone's history step, as at load 18 above. The new snapshot shows no
queued copy: every group copy was delivered, and four of Alice's history
copies for the phone were still in Hub custody (5 members listed, 4
connected). So that stall is not a held send. Windows native failed the
recorded Hub member-push pair. Race client-13 hit the 600-second bound because
the two new tests shifted the index-based partitions: by that run's timings,
client-13's parents grew from 528 s to 587 s, plus a test still running. The
fix moves `TestGroupHistoryWitnessGuestDerivedParent` (82 s) to partition 14
(258 s); by the same timings the largest partition is now 543 s.

Run 41196936505 (5dce407a) passed race client-13 and macOS. Attempt 1 failed
Windows `TestSelfConsentGroupLinkedDevice` (the linked phone did not hold the
group within 15 s; Alice's context and proof copies to it show delivered) and
the recorded `TestGroupLifecycleConcurrentInvitationsReissuedForFreshConsent`
(its reissue was logged just after the wait expired). Attempt 2 hung Windows
partition 4 at the 1800-second bound, and the hang was the new
`groupTurnsFixture` snapshot itself. It evaluated each queued copy's gate on
the store's single connection while the queued rows were still open. The
first failure snapshot had nothing queued, so it never reached that query.
`groupFixtureSnapshot` now reads the rows first.
`TestGroupFixtureSnapshotQueuedCopy` queues a copy and requires the snapshot
to finish and report it (the old loop hangs it). The test that failed there,
`TestGroupGuestCapturedMessageControls`, ran out of its 10 s inline
`InviteHuman` context ("persons/…/chain: context deadline exceeded"). It
failed the same way locally under `-race` at load 7–13, on 1df69c08 (2 of 3)
as on HEAD (3 of 3). Both of its invitations now use the app's queued
invitation, as in 5bb2ef34. After that it passed 4 of 5; the miss was the
second invitation's 15 s wait at load 13, from other processes. The added test moves the
race partitions again: `TestGroupParticipationHistoryDismissedLinkedRestartReorder`
moves to partition 12, and by run 41193103059's timings the largest is 545 s.

Run 41204693107 (2633f0a1) failed four jobs. Race client-14 hit the
600-second bound with no hang: 594 s of passing parents against the 533 s
predicted from one earlier run, because CI timing varies by about 11%. The
partitions are now balanced on the larger of two runs' timings per parent
(41193103059, 41204693107): ten literal moves give 441–469 s, checked against
the script itself. The mean is 460 s of the 600-second bound, so headroom is
thin. Linux native `TestOwnInvitationVisibleOnLinkedDevice` failed in 0.28 s
on a fixture defect: it passes `signCapsAfter` an unsorted list (own sync v2
appended last). When the latest record was ahead of the clock, that helper
signed the list as given and failed validation ("names must be sorted,
unique"); the other branch sorts. It now sorts and deduplicates first.
`TestSignCapsAfterSortsAheadOfClock` fails the old helper with the CI message.
Windows recorded or new waits, not changed: `TestOwnResolutionReadOnlyCapabilityCheck`
again (phone did not see the dropped capability; 5bb2ef34's member-list wait
did not settle it), `TestGroupHistorySelectedTextAdmission` (Carol held
Alice's history `proof_pending`) and `TestProofQueueTransientRepeatsOnePage`
(5 repeats, want 1, with the one injected fault used). No daemon runs during
that drain, so the send retry is not involved; the extra repeats are
transient Hub failures under load, a class the October 30 note records for
`retryProof`.

Run 41207796307 (54bc9ef1) exposed a defect in the send retry. Race client-8
`TestRoomCompletedChildOutputAfterParentAnswer` stops every daemon, queues
answer copies by SQL, dismisses the parent and expects both copies held; it
found none. `a.kick` stays set after `Run` returns, and calling it posts the
outbox directly (`postOutboxBackground`). So a retry wake armed during a run
could still fire after the run ended and send by itself, with no daemon
running. The earlier claim here, "no request without a daemon", was wrong.
`sendRetry` now arms and fires only while a run is current; `Run` disarms
it on return. Both retry tests check this (an ended run disarms a pending
wake; none arms after it). This mechanism is consistent with the failure
(held 0) but not proven to be its cause: the log shows no send failure.
That run's three Windows waits are recorded, not changed:
`TestGroupHistoryWitnessRetiredTaskDevice` (new phone did not accept the
bound output within 15 s), `TestRoomGroupQueuedVisitorInviteStoresEachEvent`
(inline Hub `Get` deadline) and
`TestConversationResourcesMembersCASRestartAndGuestBoundary` (linked member
recovery wait). All 220 fault-injection tests that completed locally under
`-race` passed; the batch hit its 590 s bound before finishing.

Run 41212268980 (98379f75) failed two jobs. Windows
`TestHistoryContributionReviewedGroup` hit an inline Hub `Get` deadline (the
recorded class). macOS `TestCLIQueuedNamedAgentJourney` failed again at the
first invitation, with Bob holding three of Admin's group messages
`proof_pending`. The `dmWorld` snapshot logged no lines. A local probe shows
its held and undelivered queries print rows when rows exist. So at cleanup,
just after the 30 s wait, nothing was held or undelivered on any device: the
stall had cleared by then. It now always logs a count line per device, so an
empty snapshot is distinguishable from one that did not run.

## Gallery skins update automatically — v0.10.2, October 31

Owner request: installed skins update with the app. Gallery installs live in
each browser's storage (desktop app, Android, relay page), and nothing updated
them. Now, once a page has read its release from an overview, it installs
the newest compatible published version of every gallery skin stored there,
once per open (`updateInstalled`, skin-gallery.mjs; loader.js). The new
version is used from the next open. A browser storing no skin never contacts
GitHub. Owner decision: an update keeps trust given to the exact version it
replaces, by hand or automatically; imports still ask. Each open removes
versions that a newer one of the same skin replaced (`prune`,
local-skins.mjs), except the one it runs. These replaced versions used to
count toward the 64 MiB limit forever. Hand-placed `skins/` folders on a
program or relay are unchanged. The host API is unchanged; the contract text
changed (docs/UI_SKINS.md Trust and Skin gallery). Limit: each open of a
browser that stores a skin makes one unauthenticated GitHub API request (60 per
hour per IP, shared by devices behind one router); if that bites, remember the
last check per running release for about an hour. The skins gate serves its
packages from a program `skins/` folder, so automatic updates never replace a
skin under test.

Release order follows from this: publish the gallery release before deploying
the relay. For v0.10.1 the gallery came about 30 minutes after the relay, so
devices that updated at once got their skin updates only on a later open.

Verified locally under `unshare -rn`: the gallery check, the rendered gallery
test (desktop light, phone dark: manual Update and update on open keep trust,
replaced versions removed) and the other skin/loader rendered tests. The new
rendered steps fail on the old code. `TestSkinControlsQuotesAndCollapsedPanelRendered`
and `TestP3ReviewSkinsRendered` fail here with or without the change: they
need Playwright's own browser build, not installed on this laptop. The skins
gate against this change is not run yet.

## Closed app reported as an update refusal — v0.10.2, October 30

Found on the Zenbook after v0.10.1 went out: its app-managed daemon stayed at
v0.10.0 and reported "app update refused (404): 404 page not found". With the
app closed, `app-ui-url` is gone and the pre-bridge fallback reads `ui-url`,
which is the daemon's own page and has no app updater. A 404 from that
fallback now means the app is not open: the daemon reports that, and
`agentnet update` opens the app and retries as designed. A 404 from the app's
own controls is still a refusal. `TestDaemonAutoUpdateClosedAppIsNotRefusal`
fails on the old code. Until this ships, such a home updates when its app is
opened.

`TestBundledUpdateStartsClosedAppWithoutLimitingAcceptedStaging` fails on this
laptop with or without the change: a local service probes loopback ports and
hits the test's server (the same cause as the skins gate below). It and the
other update tests pass in an isolated network namespace (`unshare -rn`).

CI run 41132521965 (full matrix at `5f891892`) qualifies this fix and the
three test repairs. Attempt 1 failed two jobs; both passed on rerun. macOS
native failed `TestDeviceDecisionsRendered` (feedback over 500 ms; the macOS
stall above). Windows partition 3 failed `TestP6FixCapturedTurnsOnlyAndEpochFence`
and `TestRoomHostEvidenceReadsOnceAndStaysFresh` in `groupTurnsFixture` within
the same minute. Alice's group proof and context sat queued past the 15-second
wait, and a loopback Hub GET hit its 60-second deadline: a stalled runner.

## v0.10.1 published and Hub deployed — October 30

[App v0.10.1](https://github.com/misunders2d/agentnet/releases/tag/v0.10.1) is
public and Latest at 20:57:56 UTC from
`6102c31465092edee8244f4d686b91a8bc628203`, published by owner decision with
the macOS desktop interaction gate failing (below and in
[interaction coverage](INTERACTION_COVERAGE.md)). All twelve payloads plus
SHA256SUMS match the verified draft byte for byte.
[Gallery v2026.10.30.1](https://github.com/misunders2d/agentnet-skins/releases/tag/v2026.10.30.1)
is Latest at 21:28:35 UTC from `a0785719d00961b458abb9c1427d79f66e2a0c38`; all
150 raw files match `published/`.

Hub starts v0.10.1 at 21:00:11 UTC from the exact public Linux binary (sha256
`02894784…adbf`); public HTTPS version/realm, volume/settings and the
neighboring service verify, zero restarts, schema 25. Local recovery verifies
237 files, 220 local blobs and 8,945 remote Drive references. The v0.10.0
staging scripts were reused; their exec'd helper header redefines `WORK`, so
set it after the exec. Physical-device and installed-app checks remain
incomplete.

PR #8 (Windows alerts keep the configured sound): the same flags already
shipped in v0.8.31 (`5fe81042`, with a regression test on the real call); its
NOTIFY.md wording is incorporated with contributor credit, and the PR is closed.

## v0.10.1 candidate — October 30

Owner authorized a release on October 30. A patch over v0.10.0 (60 non-test
lines in 11 files), each change recorded in its own section below:

- Daemon CPU: presence-only member lists no longer re-sweep own-device history.
- Own-device history no longer stops behind a message deleted after its
  copy was delivered.
- App guest/agent invitations return once stored; the daemon delivers.
- A never-run own request closes from its device thread; a stopped Codex run
  gives no answer.
- Not included: MEL-698 (its startup lock retry 272f04a5 is fully reverted).

Gates on this exact commit: the push CI run (vet, race `others` and 18 client
shards, native Linux/macOS/Windows with `TestMixedVersion` against v0.10.0,
six Windows client partitions, Hub container journey), a dispatched
platform run (desktop interaction qualification and Android qualification for
v0.10.1) and the local skins gate.

Results on 6102c314. Push run 41110291388 passed every job after reruns of
failed jobs: attempt 1 failed macOS native
`TestOwnResolutionReadOnlyCapabilityCheck` (a recorded judged flake: the
phone's cached profile is reset only by the next member list) and Windows
client partitions 3 and 5 (`TestSharedTopicExactGuestLiveAndHistorical/group`
and `TestConversationResourcesNewMember/cleared-register`: inline CLI
invitations exceeded their 10 s context, about 56 sequential Hub requests,
the class fixed for four fixtures in ada4ddc2). Both Windows partitions passed
on attempt 2. macOS native failed `TestDeviceDecisionsRendered` (feedback
≥ 500 ms) on attempt 2 and passed on attempt 3. Dispatch run 41110291903:
Android qualification and Linux/Windows desktop interaction passed. macOS
desktop interaction failed all three attempts (see interaction coverage):
2, 11 and 2 actions over 1000 ms. Each one shows its first DOM change in
1–65 ms and the first frame after about 1.0–1.15 s. Preceding actions in the
same vectors took 3–128 ms. Attempt 1 passed every native Tauri action. The
web interface is unchanged since v0.10.0, whose macOS run passed. Owner
decision (October 30): publish with this evidence; the macOS stall is a
follow-up. The cause is not proven (hypothesis: about one second of
throttled or starved painting on the CI Mac).

Skins gate (agentnet-skins pinned to 6102c314, `agentnet` v0.10.1, packages
regenerated; no entry code changed): run 2, network-isolated, passed every
suite of all five published skins and the native request suite. Run 1 failed
only the native suite: two `GET /` probes from a local Node process
(`user-agent: node`, trace headers) hit the fixture server. It passed 3/3
under `unshare -rn`. Run 2's only failure was the generated qa-orbit scaffold's
provider timeout. Run 3, overlapping local race tests (load 18), timed out
Classic's browser and touch suites. Every suite passed in at least one run;
the published collection passed in run 2.

Test repairs for the three timing races follow in 5bb2ef34 (after the tag):
the capability check waits for the member-list push; the two group fixtures
use the app's queued invitation. Under `-race`, all three pass, and
`TestSharedTopicExactGuestLiveAndHistorical` passes both with and without the
change at normal load (94 s, 98 s). Its one failure at load 18 was later, in
the linked phone's history step.

## Own-device history stuck behind a deleted message — v0.10.1, October 30

Since 2026-10-20 13:38 the Zenbook daemon logged "copying direct history:
history logical source differs from its queued copy" on every pass (29,949
lines by October 30). All three current own devices (linux-laptop, bezos,
android-phone-3) stayed at `device_history_jobs.tail` 2519 of 5559 sources:
nothing written or received after 13:37 that day reached them as history.
Cause: two messages sent at 13:27/13:28 were deleted at 13:37. Their copies had
already been delivered to every own device. The deletion's history item
queues its original first; deleting cleared that original's body here, so its
hash no longer matched the recorded copy. The queue compared the hash before
checking whether the device already held the copy, returned the conflict, and
`syncDeviceHistory` stopped for every device. Fix: a held copy (any state
except not-delivered/expired) counts as done before the hash compare; the
deletion still follows as its own copy. A copy the device never received keeps
the fail-closed compare.

`TestDeviceHistoryDeletionAfterDeliveredCopy` fails on the old code with the
live error and passes with the fix. History/catch-up/retraction client tests
passed under `-race` (552 s) and `go vet ./internal/client` is clean. On a
network-isolated consistent copy of the live store (built from `git archive`
plus the fix), all three devices advanced 2519 → 5559 in 61 pages without an
error. That leaves about 4,200 history copies (1,436 / 1,869 / 934) to send
once this ships; they wait in the outbox like any device-history copy. The
copy and its keys were deleted afterwards.

CI: full run 41096417034 on ea6a0c9e passed every job except `race (others)`.
There UI partition ui-0 hit the 600 s bound (523 s on the previous green run;
partitions were split by count: 523/432/272 s). 868d6a04 moves ui-0's three
slowest parents to ui-2; every test still runs once (586/586). The focused
`race_shards=["others"]` run 41103003742 passed with ui 431/469/412 s. The
previous full run 41090144175 on 1eef4585 passed every job.

Not fixed: an original deleted after its copy *expired* undelivered still
conflicts and would block the same way. Not observed here. The amplification
is also unchanged: the first page error for any device still ends
`syncDeviceHistory` for every device until the item is resolved.

## Daemon CPU: presence-only member lists re-swept own-device history — v0.10.1, October 30

The live Zenbook daemon (v0.10.0) ran at about 110–120% CPU continuously. It
read 400–1500 MB/s from SQLite's page cache (168 MB `agent.db`, so about 2.5
full scans a second) and wrote about 0.7 MB/s (only `attention` changed).
Measured with `/proc` counters, a per-second sample against the log, and
row/content snapshots of a read-only connection. Cycle: `hub members` (173
lists an hour, alternating 9/10 connected: one device flapping), then 16–30 s
of work, then a brief idle. A network-isolated copy (`unshare -rn`, consistent
DB snapshot, v0.10.0 from `git archive` plus a local pprof hook) idled at 0%.
Calling the sync steps directly showed `historyStep` 10.5 s on the first pass,
about 50 ms after. The profile points at `historyCatchupPage` →
`prepareHistorySource` → `groupParticipationHistoryCheck`.

Cause: every member list set `convRetry`, and `convRetry` cleared
`historyDeferred`. Each own device's next catch-up page then re-deferred
failed copies and restarted the whole group-context scan. A presence change is
no evidence for that history. Fix: a list whose `discovery` did not change
(presence only) sets the new `convRetryHeld`. It restarts the held look as
before (heldEvidence, retryProof) without the history sweep. Every other
`convRetry` source is unchanged; a device that reconnects or updates still
gets history through `readerWait`. `TestPresenceOnlyMembersKeepHistoryDeferral`
fails on the old code ("presence-only list swept deferred own-device history
again"). `TestEveryMemberListRechecksHeld` now expects the exact bit per list.
124 related client tests (members, retry, held look, history) passed under
`-race` apart from that contract update, which then passed 3×. The new test
file shifts index-based shard membership; the next full CI run must confirm
the 600 s shard budgets.

Found alongside: "copying direct history: history logical source differs from
its queued copy" repeats on every history pass since October 20 (fixed; see
the section above). The UI logs about 370
"broken pipe" writes an hour. `agent.db.vNN.bak` upgrade backups total about
1.6 GB and are never pruned.

## Latency fixture misses brief pending states under load — October 30

First local Android qualification on the Zenbook emulator (T3 Device panel,
`agentnet_api35`, API 35 x86_64, debug build of `22cb8c1c`, synthetic offline
fixture). This mirrors `qualify-emulator.sh` minus the signed release-upgrade
step, which needs the CI preview key. Snapshot, the three notification modes
and 16 of 17 latency suites passed. `latency:agents` failed once: "Timed out:
agents.portable-link visible feedback". The link request ran 4501–4541 ms and
the app ended on "Make a new app link", so "Making a link…" was shown for about
40 ms. `until()` polls every 10 ms on timers; with the machine loaded, no poll
ran inside that window. A forced race (link reply `pause(0)`) fails the old
fixture 5/5. It is a fixture defect, not the app.

Fix in `latency_fixture.mjs`: `brief(...)` marks the 14 predicates that check a
pending state ending at a quick synthetic result (`Making a link…`,
`Applying…`, `Sharing…`, `Opening…`, `Sending…`, disabled-while-pending).
For those only, the measure's existing MutationObserver checks each committed
change and records the first time the state appeared. A first version probed
every predicate on every mutation; that raised probe cost 2–7× inside the
measured frames and pushed heavy suites past their 30 s bound, so it was
narrowed. `compose.returning-preselected` asserted the preselected person 2
frames after the sheet appeared. The picker fills only after a frame plus
`setTimeout(0)` (`contentReady`), so under load Chromium 320/360 failed
"returning out-of-page person rebound" once. The step now waits for that exact
checked person as its completed state.

Evidence (Zenbook under load average 10–16 from other processes): forced race
passes 3/3; all 17 emulator latency suites pass; probe cost 1517 ms in total
against 1729 ms before. Chromium browser mode (1440x960 and 390x844, which
include the 320/360 partitions) passes 41/41 cells, and topics–media twice more
12/12. One emulator compose run of three exceeded the unchanged 30 s
whole-fixture bound. Compose takes 21–26 s on this loaded laptop with the old
fixture too (25.6 s), and the exact preselection wait adds about 130 ms. The
limit was not raised; CI's dedicated emulator is the qualifying run. Not run here: Firefox and
WebKit browser cells, the native WebKitGTK shell, the signed upgrade step and
CI's Android job.

## Proof-queue extra pass explained; await stall instrumented — October 30

`TestProofQueueOneEventAndRestart` saw four drain passes on Windows. The job
log shows no message during the drain. Reproduced locally: one injected
transient Hub failure (directory or profile lookup) during the drain gives
exactly four passes with the valid message admitted, the Windows symptom.
`retryProof` looks at the same page again after a transient failure by design
(context deadline, network error, 5xx, SQLite busy are all transient). The
test's `drain` now counts passes that move the look on separately from same-page
repeats; three moving passes are still required, so an extra full look still
fails. `TestProofQueueTransientRepeatsOnePage` pins the mechanism (one
injected failure: three pages, one repeat, valid admitted).

`TestAwaitReplyStopsOnAwaiting` (macOS, ten-second wait expired after the
host reached `awaiting`) is not reproduced: 40 local `-race` runs pass
(median 1.6 s), and a stage probe over 25 more shows request receipt,
awaiting, status told and requester storage all within one second. The
waiter subscribes before checking, so no lost wake. No deadline was raised; the
test now logs the host request state, its status copies and the requester's
kept statuses on failure, for the next CI occurrence. Open.

Full CI run 41060115622 on `463c84a2`: 31 of 34 jobs passed (two skipped by
design), including native Linux, macOS and Windows, all six Windows client
partitions and every other race shard. The macOS await test passed there. Only
race `client-9` failed: it exhausted the 600-second package budget (80 of 84
parents finished, 568 s; `TestTopicTransferThousandRowsUsesBoundedApply` was
31 s in). The two new tests shifted index-based shard membership. The heaviest
two client-9 parents move to the lightest shards (archive tail 62 s to
client-0 at 322 s job time; retired task device 57 s to client-7 at 339 s);
all 1,501 parents remain assigned exactly once, with the existing 18-way and
600-second bounds.
Dispatched run 41065316304 on `519aab08` (shard assignment is its only
change) passed race client-0, client-7 and client-9. With the full run, every
go.yml job has now passed on this code: native Linux/macOS/Windows, six
Windows client partitions, all race shards, desktop app builds on three
systems and the Hub container. Remaining release gates (skins gate, latency
fixtures, Android workloads, physical devices) were not run; no release is
authorized. MEL-698 stays unresolved.

## Group invitations return before delivery — v0.10.1, October 30

Cause of the four room/guest invitation timeouts in the CI triage below. A
request trace of the derived-history parent invitation (`-race`, local Linux)
found 71 sequential Hub requests: the invite fanout delivered 12 copies inline
(each group member device got the visitor's group proof, group context and
invite, eight with blob uploads), then the scope fanout started and ran out
of the ten-second context. Each request took 10–80 ms; about 400 ms of local
work per delivery dominated. A CPU profile puts 47% of all CPU in SQLite
statement preparation, which Go's race checkptr instrumentation slows
heavily. The same invitation takes 0.6–0.8 s without `-race` on loopback; on a
real relay its ~70 serial round trips would multiply by network latency.

The app's guest and agent invitations (`ChangeHuman` invite,
`Live.InviteAgent`) now use the existing queued send (`WithQueuedSend`), as
dismissal, proposals and chat sends already do: they return once every copy is
stored, and the daemon delivers. Each participation event send takes a fresh
send identity (`resend`), generalizing `participationScope`'s rule, so one
queued invitation's invite, scope and consent sends are not refused as
"already kept". Queued granted excerpts wake background delivery instead of
delivering inline. CLI invitations keep inline delivery and receipts, as the
`WithQueuedSend` contract states. No deadline, roster refresh, key check or
delivery guard changed.

Regressions, both failing on the old code: `TestRoomGroupQueuedVisitorInviteStoresEachEvent`
("this send is already kept here") and `TestLiveGuestInviteCommitsBeforeDelivery`
("guest invite response waited for recipient delivery", Hub message posts held).
The four triage fixtures now invite through the app's queued path and wait for
the invitee with the error-tolerant predicate other room tests use: a visitor's
participation reads as group-context-pending until its carriers are admitted,
which the app already reports as 503 `group_context_pending`. Under `-race`,
`TestRoomGroupTurns`, `TestRoomGroupRequestCarryingHumanHeld` and
`TestTopicGuestReplyToSelectedContext` pass; the derived-history invitations
take 5.5 s and 7.4 s instead of exceeding 10 s. That test then times out later
locally ("new phone accepts old inert history") — the old inline path with a
60-second invitation context fails the same step, so this is a separate open
finding, not caused by this change (local load average was about 8.4).
Without `-race`, the matching participation/guest/invite/scope groups pass
(123 client, 41 UI tests) and `go vet ./...` passes. Under `-race -count=3`,
the three triage room tests, `TestRoomGroupQueuedVisitorInviteStoresEachEvent`,
`TestTopicGuestInvitesOwnAgent` (its own-agent invitation with shared context
now queued; the queued excerpt branch executed in both DM and group, and the
host received the selected excerpt) and the UI regression pass every time;
`TestCLIQueuedNamedAgentJourney` passes once under `-race`. Native platforms,
race shards and CI were not run for this change.

Owner report (Linux laptop, Comic): an old "Agent history" chat showed
"Needs attention" for a question its own terminal session asked on October 27.
MEL-580 moved it to needs_human when that session ended, with no attempt. Reply
sent attempt 0, which `ContinueRequest` refuses ("choose the exact waiting
request and attempt…"), and the thread's sent copy had no Mark as handled.
`ContinuationFor` now offers a local continuation only for an attempt that ran
(the remote branch already required one). The device thread gives this
device's own waiting request Mark as handled and its recorded reason
(`OwnRequestWait`; the thread is read only, so nothing else). Regressions:
`TestOwnNeverRunRequestClosesFromDeviceThread` (ui) and the continuation check
in `TestDaemonStartReviewsEndedSessionRequests`; both fail on the old code.
The live item (3d63852259367e33fee3e9c4028781a2 on the Linux laptop) is still
waiting; `agentnet resolve ID` there closes it today.

## MEL-698 startup retry reverted — v0.10.1, October 30

Owner asked for Linear verification and a few fixes without a release. A
status or update check takes `daemon.lock` for an instant; a daemon starting
then refused as "already running". Commit 272f04a5 added a one-second lock
retry, with focused regressions, but the CLI invitation journey failed in
four subsequent native Linux/macOS jobs. Causality remains unproven. The
October 30 triage takes the prior handoff's fallback: 10056517 reverts that
unreleased commit. MEL-698 is unresolved; its Linear status has not been
changed by this triage. The same earlier pass
found MEL-699 (v0.9.6), MEL-687 (v0.9.3) and MEL-627 already fixed in code,
and closed MEL-530 on its regressions; Linear records each.

The push-triggered CI run 40975570965 on released `fbeab7c4`, not checked
before publication, failed five tests: Linux
`TestCodexRoomExecutableLifecycle/cancel`, macOS
`TestTopicOrganizationComicRendered` (timeout), and on Windows
`TestDaemonStatusUsesRunningProcessAndDoesNotChangeCallerPath` ("state
unknown") and the Hub member-push pair ("unknown stream" after a silent-stream
close). Each passed on the same commit in run 40969662276; the Linux, daemon
status and Hub cases also pass locally repeated (30×, 5×, 5×). The Codex case
was a real race, visible only to that test (the worker already discarded a
stopped run's output): c7e2a7ec makes a stopped run's late completed turn a
failure, with `TestCodexRoomStoppedRunGivesNoAnswer`.

CI on the unreleased fixes. Run 41026965269 (272f04a5) failed
`TestCLIQueuedNamedAgentJourney` on Linux and macOS ("timed out waiting for
exact CLI invitation") and Windows `TestRoomGroupRequestCarryingHumanHeld`.
Run 41029310349 (c7e2a7ec) failed `TestCLIQueuedNamedAgentJourney` on Linux,
Windows `TestRoomGroupTurns`, client-3 at the 600-second shard bound, and
client-4 `TestGroupGovernanceTerminalSupersededInvariant`. The CLI journey
was suspected of following the MEL-698 lock retry: locally under `-race` it
failed 1 of 20 runs with it and 0 of 16 with the old `Run` (overlay), so the
change was kept, not proven innocent. Later runs 41036647407 (a6547648) and
41037245433 (05e5c4e0) make it 4 of 6 native Linux/macOS runs since
272f04a5 with the CLI journey failing (none before); the fallback revert is
recorded above. They also failed, once each: macOS
`TestAwaitReplyStopsOnAwaiting`, client-3 at the shard bound again, and on
Windows `TestProofQueueOneEventAndRestart`,
`TestGroupHistoryWitnessGuestDerivedParent`,
`TestNativeThinkingWatcherCoalescesObservedTime` and
`TestTopicGuestReplyToSelectedContext/group`.

October 30 triage inspected all these failed job logs. The governance failure
is a test transport-replacement data race with background publication posts;
the fixture now joins those posts. Client-3 exhausted its aggregate budget:
the 112-second callback journey moves to measured lighter client-10, retaining
all 1,500 parent tests exactly once and the existing 18-way/600-second bounds.
The isolated thinking-summary watcher test now uses the existing `synctest`
pattern instead of a wall-clock race. The room held-request and derived-history
invitation timeouts also reproduced locally on Linux under `-race`: their
ten-second operation budget expires during person-chain reads. The other
room/guest timeouts, proof-queue extra pass and macOS awaiting-status timeout
remain open; none is waived as a timing flake. CLI fixtures now expose daemon
logs and unexpected `Run` errors. The reverted CLI journey passes three local
`-race` repeats, the summary test passes ten, and `go vet ./...` passes. The
focused client batch reproduced the open failures above; it is not a green
qualification run. Native platform and full-suite qualification of this
triage remains outstanding; no release is authorized.

## v0.10.0 published and Hub deployed — October 30

[App v0.10.0](https://github.com/misunders2d/agentnet/releases/tag/v0.10.0) is
public and Latest at 00:02:56 UTC October 30 from
`fbeab7c400b31412d79b7cfdd49c10c00b101294`;
[gallery v2026.10.30](https://github.com/misunders2d/agentnet-skins/releases/tag/v2026.10.30)
at 08:08:16 UTC from `3675a2e7e1d7bd037c7244a751bc8cd177172c47`.

MEL-713 step 1: agent work moves into one "My agents" room, one topic per job;
nothing starts a version 1 turn. Device chats stay readable, their received
requests stay answerable, and their composers refuse new sends with a read-only
note that keeps text and files. Old-format messages from devices not yet
updated still arrive. Step 2 (next release) deletes version 1 receive and its
tests: [plans/MEL_713.md](plans/MEL_713.md). MEL-710, MEL-714 and MEL-716 ride
along; MEL-716 was not reproduced in the app's own webview, so it is unverified there.

Gates on the exact pin: go vet, race `others` and 18 client shards, native
Linux/macOS/Windows, six Windows client partitions, `TestMixedVersion` against
v0.9.9 (CI, tag required), Hub container journey, latency fixtures (796
actions, largest local feedback 197 ms), Android workloads (failed workloads
reran green; media 340 ms max) and the skins gate (324 checks, zero skips).
Timing flakes judged and retained are listed in
[interaction coverage](INTERACTION_COVERAGE.md).

All twelve public payloads plus SHA256SUMS match the verified draft. The frozen
v0.10.0 gallery parser verifies five packages, 129 files and twenty previews
over 151 HTTPS requests, byte-identical to `published/`. Hub starts v0.10.0 at
08:06:31.78 UTC from the exact public Linux binary (sha256 `3e8e9d85…dfbd`);
public HTTPS version/realm, volume/settings and neighboring service verify,
zero restarts. Consistent local recovery is verified (schema 25, 219 files,
202 local blobs, 8,945 remote Drive references), so it is a local copy, not a
portable attachment backup. The first staged image was refused before any swap:
its downloaded binary lacked the execute bit; modes now match v0.9.9 and it was
rebuilt. Physical-device and installed-app checks remain incomplete.

## MEL-710 reply feedback — released in v0.10.0, October 29

Owner explicitly requested a fix without a release. Needs-attention Reply now
closes its editor and shows the exact pending answer before I/O. A retained,
request/host/key/attempt-bound guard prevents duplicate submissions across
navigation, remounts and chat/report surfaces. Failed or uncertain submission
keeps the answer and its send ID for explicit retry; newer authoritative state
and workspace changes fence old callbacks. Pending/submitted does not certify
native execution. Comic and Classic/Holonet/Zoom implement the same behavior.

The existing optional report-reply send ID now reaches the existing durable
idempotent decision path. No-ID legacy requests retain their behavior; no schema,
public contract, permission or transport changes. Standalone direct-chat action
lists also expose the already-authorized `continue` action they had omitted.

Focused browser and backend evidence, retained failures and coverage limits are
in [interaction coverage](INTERACTION_COVERAGE.md). It was source work only
until it shipped with v0.10.0 above.

## v0.9.9 published and Hub deployed — October 29

[App v0.9.9](https://github.com/misunders2d/agentnet/releases/tag/v0.9.9) and
[matching gallery](https://github.com/misunders2d/agentnet-skins/releases/tag/v2026.10.29.1)
are public and Latest, 22:54:50/51 UTC October 28. Immutable sources are
`7f15d4578b0bf6dd71fc13c837297914da0a891d` and `04b5f08d8792de5e49a7954cb5e0bc102a5a853d`.
Later QA/documentation commits preserve that product; tags never moved.

MEL-709 binds accepted steering to its exact native parent attempt and settles
truthful terminal/result linkage. Safe legacy recovery never invents completion
or replays work. The affected Zenbook automatically updates and connects on v0.9.9;
metadata-only checks prove all four stuck corrections recovered: one answered,
three cancelled, exact parent/attempt links and unchanged read flags. No operator
GUI/harness restart, manual SQL, reply or read clearing occurred.

MEL-701 now warns when a read-save write is unconfirmed, including after Back,
and reuses navigation/visibility recovery. Newer reads/unread and stale workspace
fences remain. Its original Zenbook thirteen-message recurrence is causally
unproved and stays open; later zero followed the owner's manual read-all.

All required standard race/native/mixed-version/skin checks pass using retained
and corrected exact-product evidence. Real Codex steering passes 53.46 s;
Android's seventeen workloads execute 534 measured synthetic-input actions,
maximum 503.6 ms, excluding OS dispatch. Three-OS pending-feedback fixtures retain
strict visible/frame bounds below 1,000 ms. Exact-pin skins pass 321 checks and
37 applicable runtime groups. Full control/platform/history and physical-device
coverage remain incomplete under the owner's verified-fix/disclosed-limit direction.
The existing startup/status lock-probe race is tracked separately in MEL-698;
its running-status fixture now establishes ownership without changing production.

All twelve public payloads plus SHA256SUMS match the reviewed draft. The public
real gallery parser verifies five packages, 129 files and twenty previews.
Hub starts v0.9.9 at 23:01:06.92623013 UTC using the exact public Linux binary;
public HTTPS, source/hash, realm/volume/settings and neighboring service verify,
zero restarts. Consistent local recovery is verified; remote Drive references
make it a local copy rather than a full portable attachment backup.
See [release record](plans/V0_9_9_RELEASE.md) and [interaction evidence](INTERACTION_COVERAGE.md)
for retained failures, corrections, exact sources and limits.

## v0.9.8 published — October 28

MEL-701 unread projection/retained Review, MEL-700 scoped environment clarification,
MEL-692 compact historical Pi notices, MEL-702 readable-Drive export gating,
MEL-583 secondary continuation placement and MEL-708 file drops are implemented.
The actual Linux OS-drop path passes on native source c5136a68; ordinary FileList
and native-grant cases cover all four composer implementations at desktop/narrow
widths. Files stay in the draft until explicit Send. Existing execution authority
and signed/encrypted transport remain unchanged.

[App v0.9.8](https://github.com/misunders2d/agentnet/releases/tag/v0.9.8) and
[gallery v2026.10.28.1](https://github.com/misunders2d/agentnet-skins/releases/tag/v2026.10.28.1)
are public and Latest at 18:35:03/04 UTC, from immutable `f23d0416` / `e0a3a92`.
Sergey explicitly said "okay, proceed to release" after the unpublished state and
coverage limits were explained. This release-specific authorization does not
complete the exhaustive matrix or change standing policy.

Retained native/race checks and affected reruns qualify the frozen source;
exact-tag mixed-version against v0.9.7 passes in 73.22 s. All seventeen Android workload
families have retained emulator evidence. Final identical-product gallery CI
40744449492 passes 173 Node checks with 25 optional skips and all 37 applicable
runtime groups. Separate local browser-enabled checks pass 321 with zero skips.
Classic/Holonet also preserve open pickers through same-chat refreshes. Actual
native Linux drop feedback is 31 ms; no universal latency, exhaustive control matrix,
physical phone or installed-client activation is claimed. Earlier transient causes
remain unproven. MEL-642, [interaction evidence](INTERACTION_COVERAGE.md) and
[the release record](plans/V0_9_8_RELEASE.md) retain exact results and limits.

All twelve public payloads plus SHA256SUMS match the independently qualified draft;
clean source stamps, original APK signer/ABIs/alignment and AppImage contents pass.
The actual public gallery parser verifies five packages, 129 files and twenty
previews across 151 unauthenticated HTTPS requests. Both immutable tags/pin verify.

Hub v0.9.8 starts at 18:47:18 UTC, using the exact public Linux binary. Public HTTPS,
realm, volume, runtime settings and neighboring service verify; zero restarts.
A consistent local recovery copy passes byte/ownership/mode equality, schema 25
integrity and isolated native maintenance. Its 8,940 attachments remain remote
Drive references; this is not a full portable attachment backup. Recovery stays
private under `/opt/agentnet-revived/releases/v0.9.8-f23d0416`; rollback changes
the image only and preserves live data. No user desktop/harness session restarted.
Publication/deployment does not prove activation on every installed client.

## v0.9.7 published and Hub deployed — October 27

Frozen source `3374c1c812499100d3cc9b8dedfdda1bb40892b8`; matching gallery
`0371b53` pins that exact source. Local actions now present their pending change
before background work, with retained drafts, duplicate guards, exact retries
and truthful failure/readback across messages, reminders, device/group decisions,
invitations, people lists, profile and workspace setup. Avoidable rendering work
and the repeating background paint cost were removed. Native authority is unchanged.

Three-OS rendered recovery/vet, all UI race partitions, real mixed-version testing
against v0.9.6, Linux/Windows desktop and Android emulator qualification pass.
The full exact-pin gallery gate passes 318 source/browser checks and 37 applicable
runtime groups; all 20 refreshed previews were inspected. Mac retains three
first-use paint samples of 1.03–1.07s, with 15–24ms DOM updates and quick repeats;
all Mac browser reports pass. Keep those raw failures and the unproven engine cause.

Sergey chose **"Ship verified fixes; disclose coverage limits"**, explicitly
replacing the exhaustive every-control matrix as this release's publication gate.
No physical phone, exhaustive real-backend timing or measured messenger parity is
claimed. See [interaction evidence](INTERACTION_COVERAGE.md) for exact runs and
the accepted startup limitation.

[App v0.9.7](https://github.com/misunders2d/agentnet/releases/tag/v0.9.7) and
[gallery v2026.10.27.1](https://github.com/misunders2d/agentnet-skins/releases/tag/v2026.10.27.1)
are public and Latest (08:12:00/08:12:05 UTC). All twelve public payloads plus
SHA256SUMS match the reviewed artifacts. The actual public gallery parser verifies
five packages, 129 files and twenty previews. Final gallery CI 40471792362 passes
on QA commit `37168bf`; published package and preview bytes remain unchanged.
Its 24 optional Node skips remain explicit; separate local browser checks executed.

Production Hub switched from v0.9.5 to v0.9.7 at 08:27:31 UTC. Public HTTPS,
exact running binary hash/source, realm, volume, settings and neighboring Telegram
container verify; zero container restarts. Native portable backup was stopped
after its retrieval of 8,872 Drive attachments prolonged the outage; service was
restored before a short consistent local snapshot. That snapshot is byte-verified,
passes SQLite integrity/schema checks and opens with the new image in isolated
native maintenance. All stored attachments remain remote Drive references: this
is a local recovery copy, not a complete portable attachment backup. Hub/schema
code is unchanged from v0.9.5. Private recovery files stay under
`/opt/agentnet-revived/releases/v0.9.7-3374c1c8`; rollback changes only the image,
never replaces live data. No user desktop or native harness session was restarted.
The connected local daemon still reports v0.9.5: its automatic update reports
that this home's AgentNet app is closed. Published/deployed does not mean every
installed client has activated the release; that app update remains pending.

## v0.9.6 published — October 26, 2026

[App v0.9.6](https://github.com/misunders2d/agentnet/releases/tag/v0.9.6)
is public from immutable tag `f887e2613ab05a0090a7beda6dde123dee5bd6cd`;
[gallery v2026.10.26.1](https://github.com/misunders2d/agentnet-skins/releases/tag/v2026.10.26.1)
is from `537c2b8b9e8712a93273e82e6edbbbdc8edb8edf`, pinned to that core.
Both are Latest. All 12 unauthenticated public payloads match the independently
reviewed draft. Original Android preview signer, version/ABIs/alignment, clean Go
source stamps and AppImage media contents verify. The actual public gallery parser
verifies all five packages, 129 files and 20 previews.

This release includes complete Codex replies, agent mentions/reactions/composer
fixes, receiver-bound native approvals and continuations, linked-device notification
recovery, direct Pending navigation, daemon readiness diagnostics and reviewed
whole-topic continuation. The new topic controls are in Comic/Pulp/Office;
Classic/Holonet/Zoom retain their existing controls and pass compatibility checks.
Retained Linux race/native evidence and affected native reruns qualify the source;
final real mixed-version testing against v0.9.5 passes. The final-pin local skin
gate passes 306 browser/static checks and 37 applicable runtime groups, with five
explicitly inapplicable entries. Duplicate gallery CI was cancelled during browser
installation; it is not passing CI evidence. Earlier intermittent fixture failures
remain recorded; successful reruns do not establish their causes.

The initial roughly 13-second phone loading delay remains unresolved. The API35
first-Actions-frame stall and physical candidate timing remain unqualified. Phone
testing ended with normal display settings restored; relay rollout is separate.
Zenbook's copied Pi/OMP extensions now contain the already-shipped notice-context
filter. Owner activation remains unverified: Pi uses `/reload`, OMP uses
`/reload-plugins`. Binary updates do not replace copied extensions; automatic
loaded-hook revision notices remain a follow-up.

## v0.9.5 historical-device hook correction published — October 23, 2026

[App v0.9.5](https://github.com/misunders2d/agentnet/releases/tag/v0.9.5)
is public from tag `aaa4ff1d4963509c3ee12b8f46c931d21498ec87`;
[matching gallery v2026.10.23.3](https://github.com/misunders2d/agentnet-skins/releases/tag/v2026.10.23.3)
is from `c3a82940f1821f17aea8d09d048dc405bc6a51c3`, pinned to that source.
Both are Latest. The published v0.9.4 tag was not retagged or rebuilt.

The final v0.9.4 rollout check found one residual T7 case: a chat copy from a removed
own phone was outgoing in the app but still unread in the hook. v0.9.5 matches exact
address/fingerprint pairs across the person's pinned historical roster steps,
preserving changed/unverified-key, genuine Review, deliberate-unread and selected
reply boundaries. No native policy, schema, read marker or user session is changed.
All five harnesses are covered. This completes the known T7 edge alongside the
v0.9.4 handling, ordinary Reply/steering, truthful-error, Markdown/mention, attached
reaction and Pi/OMP metadata-context corrections below.

The installed Linux laptop's Pi hook now returns exactly the same three IDs as
its live app Unread API; the removed-phone copy and both reported old IDs are absent.
Focused regular/race, native Linux/macOS/Windows count 3, vet, real mixed-version
against v0.9.4 and the complete final-pin gallery CI pass. All 12 public payloads
match the independently reviewed draft; original APK signer, source stamps and
AppImage media checks pass. All 5 public packages, 129 files and 20 previews verify.
See [the completed release record](plans/V0_9_5_RELEASE.md) and
[scope checklist](plans/CHAT_RECOVERY_HOTFIX.md) for exact evidence and preserved skips.

The relay is healthy on v0.9.5 from 16:30:35UTC: running binary equals the public
download, zero restarts, schema 25 and realm/volume/configuration/Drive/neighbor
preserved. Both native offline restores preserve the 8,606-ciphertext fresh backup;
no older snapshot was restored over live writes. Zenbook, Linux laptop and Contabo's
running headless client report clean v0.9.5. Post-grace observation and phone APK
installation remain unverified. Existing Pi sessions need `/reload`.

The owner's existing accepted limits remain open: API35 emulator first Actions
frame stall, timings above 200 ms, physical Pixel and nonshipping Windows WebKit
media execution. The historical native-error trigger remains unknown; truthful
failure classification is repaired. Play work and dirty owner checkouts are preserved.


## Historical v0.9.4 chat recovery published and rolled out — October 23, 2026

[App v0.9.4](https://github.com/misunders2d/agentnet/releases/tag/v0.9.4)
is public from tag `83376cbc9b70d71ee2c78047a660dab930b3a1f7` (not retagged);
[matching gallery v2026.10.23.2](https://github.com/misunders2d/agentnet-skins/releases/tag/v2026.10.23.2)
is from `135ab451a49476c7e51079d4dae2ae4f9ccfa9b8`, pinned to that source.
Both are Latest. All 12 public payloads match the independently qualified draft;
all5 gallery packages, 129 files and 20 previews verify through the actual parser.
Original Android preview signer, clean source provenance and AppImage media
contents pass. Claude implemented and independently reviewed the concrete artifacts;
Codex coordinated verification and publication. No new helpers or native goal.

The hotfix repairs shared-ID handling/continuation and shows signed refusals as
“Not applied”; ordinary Reply retains exact agent ancestry without manual tagging.
Active steering retains its exact attempt. Native technical failures expose the
actual system reason; genuine permissions stay native. Group answers use canonical
requester mentions and readable Markdown. Reaction-only output attaches a reaction
instead of a text bubble. All five harness hooks exclude inert history/events,
resolved reports, erased chats and linked-device outgoing copies from ordinary
unread notices. Pi/OMP filter historical metadata from later model context while
preserving fresh attention, exact receiver replies and native session history.

See [scope and evidence](plans/CHAT_RECOVERY_HOTFIX.md) and the
[completed publication record](plans/V0_9_4_RELEASE.md). Qualification retains
unchanged integrated race/native/platform evidence and repeats affected selections;
final vet, real mixed-version againstv0.9.3 and full matching gallery CI pass.
The final Windows correction only joins synthetic-fixture writers; product guards,
assertions and deadlines remain intact. Historical failures/skips stay recorded.

The relay is healthy onv0.9.4 from15:31:07UTC; its running binary equals the public
download. Both offline restores preserve the8,600-blob native backup, existing
rows/files and Drive binding. Schema25, realm, volume, environment and neighboring
service stay unchanged; zero restarts and public HTTPS checks pass. Live data was
never restored from backup. Post-grace observation remains pending.
Contabo's separate client, Zenbook and the Linux laptop report cleanv0.9.4.
The live laptop Pi hook now reports4 unread versus913 and omits both old screenshot
IDs. One remaining chat copy is from a removed linked phone: the app uses its
historical roster for outgoing direction, while the hook checks current keys only.
That historical-key parity case remains open and Claude is implementing a focused
follow-up; the lower count is not a complete read-state repair. A paired current
app-API response and full live-user-session turn are not claimed. Existing Pi sessions need `/reload`; the phone APK installation is unverified.

The three earlier failed requests were resolved without rerun/deletion. Their
historical native terminal triggers remain unknown; the fabricated upgrade hint
and agent attribution are repaired. Owner-approved old limits remain open:
API35 CI-emulator first Actions-menu frame stall, measured interactions above 200 ms,
physical Pixel qualification and nonshipping Windows WebKit media execution.
Play work and the owner's dirty main checkout remain preserved and paused.

## v0.9.3 published and relay updated — October 23, 2026

[App v0.9.3](https://github.com/misunders2d/agentnet/releases/tag/v0.9.3)
was published at07:49:58UTC from immutable
`3f5bbc4362e1ee6345c676e9000ee742668c64ad`. The matching
[gallery v2026.10.23.1](https://github.com/misunders2d/agentnet-skins/releases/tag/v2026.10.23.1)
was published at07:50:19UTC from
`5a12224bbc212db800459a40b8d16d6312f5d618`, pinned to that exact core source.
Both are public Latest releases. All 12 public payloads match the independently
qualified draft; all5 public skin packages, 129 package files and 20 previews
verify through the actual gallery parser. Checksums, clean Go provenance,
original Android preview signer/ABIs/alignment and AppImage media plugins pass.

The complete [batch scope](plans/OCT22_BATCH_HANDOFF.md),
[goal](plans/OCT22_BATCH_GOAL.md), [checklist](plans/OCT22_BATCH.md) and
[current release record](plans/V0_9_3_RELEASE.md) distinguish implementation,
qualification, publication and rollout. The existing relay is healthy on v0.9.3 from 08:54:05 UTC after its full stopped
Drive-backed backup and both old/new offline restore checks. All 8,380 stored
ciphertexts verify in the 8,388-file archive; both restores preserve existing
rows/files and Drive binding. Schema24→25, realm, volume, environment, effective
configuration and neighboring service checks pass. The running binary equals
the verified public download; normal public HTTPS confirms v0.9.3.

The batch delivers ordinary tagged clarifications with actual Reply/tag ancestry
and saved group-worker rounds, read-aware harness notices, shared linked state,
pending reactions reconciled to the authoritative result, independent recipient
fanout, fair bounded Drive transfers, safe storage controls and exact retained-send
retry, explicit photo/video preparation and exact originals. GUI corrections cover
touch release, Mac/narrow controls, first unread, native reading anchors, keyboard
navigation, topic organization/titles, schedules, responsive editors, short menus,
current invitations and structured human guest events. Native execution permissions,
verified identity and granted history remain authoritative.

Qualification retains all18 Linux client race partitions, remaining race packages,
three UI partitions and six native Windows client partitions, with only affected
selections repeated. The original aggregate failures stay recorded. Both historical
hook failures have named focused regular/race passes and later full-itest passes;
the final-source required mixed-version journey against published v0.9.2 passed
72.564s. Actual Linux/macOS/Windows shells and applicable browser workloads passed
their composed full/affected gates. Final desktop production/contract bytes equal
76da; final Android app bytes equal the fully exercisedAA228 app.

Android signed retained-data upgrade, notifications, read-dismissal, indicators,
denied-notification behavior, passive document focus and native exact export
cancellation/cleanup pass. Sixteen of17 portable workloads pass. The first Actions
sheet still fails its timing check on the API35 CI emulator: rendering frames and
the animation timeline freeze for at least2.84s while scripts continue, leaving
the sheet at opacity0. The cause is unknown and v0.9.3 does not fix it. Removing
the fade would mask this evidence. Later opens were60–80ms in earlier runs.
Native save cancellation verifies staged bytes; provider writes were not executed.

**The owner explicitly approved publication with these limits open:** the Android
first-menu failure, routine interaction timings above 200 ms, and the unverified
upgraded physical Pixel check. The extra Windows Playwright WebKit media port
also remains unexecuted; the shipped Windows WebView2 path passed. Never convert
these into passes or claim universal no-lag acceptance. A cold first-menu phone
screen recording is the next bounded comparator. Broader timing/field work remains
open. Claude independently reviewed exact candidate GUI/source corrections and
downloaded draft artifacts; exploratory dirty-main interactions are excluded.

Keep the existing Drive connection, remote IDs, account/folder and completed
migration intact. The completed rollout used the reviewed stopped-backup/restore process,
preserves the original realm/volume/configuration/neighbor, and appends only
the schema24→25 quota column. On failure, stop and verify the candidate before
reading its final schema; never run the old image against migrated data or
restore a stale backup over possible new writes.

Media preparation is opt-in; exact originals stay the default. The browser advertises
31 capabilities without typing and32 with typing at the existing max32. Play Store
and shared push work remain paused; the owner confirms enrolled phones use preview
APKs only. The dirty main checkout and parked Play/owner drafts are preserved.
Release qualification limits and physical-device claims must remain separate.

The original 30-minute update grace ends at 09:24:08 UTC. Zenbook and Bezos
report v0.9.3; the phone and second laptop last reported v0.9.2 and must update
to continue after grace. Their queued copies remain in custody. This is an
availability observation, not new authority. All three task-owned helpers are
closed after results were captured; the user-owned Claude pane is preserved.

## v0.9.2 released and relay updated — October22, 2026

[App v0.9.2](https://github.com/misunders2d/agentnet/releases/tag/v0.9.2) is public
from immutable `628f30dbcbaff103a6edff6657a03dd2b1efbe7e`, with the signed Android
preview and desktop/CLI artifacts. The matching gallery is
[v2026.10.22.1](https://github.com/misunders2d/agentnet-skins/releases/tag/v2026.10.22.1).
All required race/native/mixed-version/skin gates and independent draft/public
artifact checks passed, retaining valid unchanged selections and distinguishing
skips. The owner approved3UI partitions and balancing within18client partitions;
all tests and bounds remain intact. See [the completed release checklist](plans/V0_9_2_RELEASE.md)
for exact CI, source, artifact and deployment evidence.

The existing relay is healthy on v0.9.2, with a verified native backup and both
old/new-binary restores, schema23→24, unchanged realm/volume/environment/neighbor,
zero restarts and observed signed client traffic. Public HTTPS confirms it.
Play Store and push work remain paused; original source/checkpoint and owner drafts
are preserved. No live Google Drive connect or move was run. Physical-device and
unrelated backlog acceptance remain separate. Earlier failed attempts below are
historical records superseded by the qualified release, not current blockers.

## Historical pre-release candidate and seven local failures — October22, 2026

At this earlier checkpoint, the non-Play code batch and bounded verification had
a **failed local full race gate**; nothing had been released or deployed then. Play Store
packaging, compliance, reviewer provisioning and native push remain paused;
no shared gateway was approved or implemented. Preserve the verified source
checkpoint `.agentnet/checkpoints/2026-10-21T153550Z-play-store-paused/` and both
owner-authored Android-notification and mark-unread drafts. The saved unsigned
pre-D2 AAB is not a final corrected or signed upload.

See [the active checklist and evidence](plans/OCT21_NON_PLAY.md). Local changes:

- MEL-677: one admin-connected relay-wide Google Drive account, encrypted
  attachment storage, explicit resumable Move, verified remote custody before
  local eviction, and self-contained backups. Backend, API and rendered controls
  pass focused checks; no live Google consent or migration occurred.
- MEL-674: exact archived non-latest topic unread reconciliation using the
  existing confirmed-read revision fences, without polling or a second total.
- MEL-678: all five SQLite opens preserve literal URI characters in filenames;
  writable/snapshot/read-only regressions pass on both SQLite adapters.
- MEL-617/679: the requester's explicit new-topic name is displayed without
  publishing an implicit private destination label. Native/report/link/Undo
  plumbing passes; real-model semantic selection is not claimed.
- MEL-680: a directly editable YYYY-MM-DD reminder date replaces the stuck
  segmented editor, with native-calendar fallback and rendered invalid-date,
  DST, recovery, reopen and cancel checks. Original physical GTK reproduction
  remains unproven.

Final local parent accounting (skips remain explicit, not passes):

| Area | Pass | Skip | Fail | Missing |
| --- | ---: | ---: | ---: | ---: |
| Client | 1,377 | 25 | 7 | 0 |
| UI | 369 | 137 | 0 | 0 |
| Command | 205 | 2 | 0 | 0 |
| Integration | 36 | 3 | 0 | 0 |

`go vet ./...` passed after the final diagnostic-only fixture change. The real
mixed-version journey passed in76.32s. Original failed/timeout invocations and
all split-parent child proofs remain retained. Passing unchanged evidence was
reused; no fixture bounds or assertions were weakened. No physical Mac,
Windows or Android execution is claimed, and the release skins gate is not
claimed.

Seven client failures also reproduce on committed `e26c772c`: Google review
retry, Google desktop admission, retired-device history, guest-derived history,
own-person tasks, busy-ancestor callback, and nested-harness CLI. Their exact
assertions, baseline commit and hashed logs are in the checklist and
`.agentnet/oct21-non-play/qualification/baseline-proven-failures.json`. They remain
open defects; baseline reproduction is not a pass and does not qualify release.
AssistantReactionGroupLinkedHistory and AfterHostReadmission passed isolated
candidate races after earlier failures; all earlier evidence is retained as
resource-sensitive/unattributed, without a speculative product patch.

The same existing Claude conversation was consulted through Herdr. Its final
bounded diagnostic plan used two of at most three isolated races: readmission
passed93.04s, guest-derived history failed108.88s at the baseline's old-inert-
history assertion. The latter snapshot shows a source archive still uploading,
with history staged/queued and no received history/archive job on the phone;
it does not prove an admission or lost-wake defect. No additional product,
SQL or framework change was made. Next qualification work must address the
seven retained failures; no automatic retry, release or deployment is running.

The Mac message-toolbar placement and half-width context-menu reports remain
tracked in MEL-681, as requested; this batch does not claim a Mac fix. Installed
v0.9.1 remains distinct from this local candidate.

## Unreleased corrections — October 21, 2026

The owner requires one enabled agent per harness per device. Default is a
setting on that exact identity. The approved old Codex configurations on
Zenbook and old Pi configuration on ThinkPad were disabled through supported
APIs, with history/current defaults preserved and Hub publication confirmed.
Bezos publishes one Pi. Those live configuration changes do not install the
unreleased UI: the installed v0.9.1 can still display old labels and history rows.

The correction candidate rejects enabled harness duplicates, reuses an existing
identity when changing defaults, and reconciles a proven current pointer without
rewriting historical messages or admitted executor snapshots. An ambiguous
request stays pending with an actionable reason while independent work proceeds.
Comic's active choices exclude retired/unready agents and unbound legacy chats;
current names omit internal ID suffixes. Historical attribution without a proven
identity says “Unknown agent”; “Earlier default” is not a user-facing identity.
Search preserves history, with explicit
new-agent recovery that leaves its draft and files intact. A collapsed saved-setup
manager retains exact-ID repair/current-selection controls. Track in MEL-550.

MEL-670 adds private personal-reminder sync over the existing signed/encrypted
own-human state lane, including native/browser persistence, terminal generations,
offline catch-up and restart recovery. It consumes the reserved 32nd capability
slot within the existing reader/record bounds. Focused native, Engine, parser,
actual IndexedDB and archived v0.9.1 reader checks pass; this is not installed
reminder-sync behavior. Closed-browser deadlines/OS banners and person-wide
exactly-once offline notifications are not claimed. Scheduled dispatch remains
owned by its scheduling device.

The exact previous Claude conversation was resumed through Herdr for a bounded
guard review. Its two blockers (queue starvation and missing configuration
recovery) are addressed with focused regressions. The canonical Comic build,
Node model/component checks and desktop/phone starter/setup recovery journeys
pass. The remaining attribution-copy regressions also pass under the race
detector. Integrated code qualification is complete using retained unchanged CI
passes and exact local corrections/continuations at the original bounds. All
1,395 client parents are accounted for: 1,370 pass and 25 explicit skips. All
489 UI parents are accounted for: 356 pass and 133 explicit skips. Final vet
and the actual Chromium IndexedDB race check pass. The canonical Comic build
and rendered desktop/phone journeys retain their passing evidence.

The original failed/partial local and CI runs remain failures in the record.
The CI corrections adapt obsolete duplicate/default fixtures, provide the real
catalog helper to the existing Store VM fixtures, use the existing request
switch for browser reminder routes, and construct the capability overflow
vector without slicing past the reader bound. No assertion, individual deadline
or reader bound was removed or raised. The UI continuation retained completed
parents when the aggregate 600-second budget ended, then completed the exact
unfinished selection and repaired fixture. Audits are
`.agentnet/v091-followup/final-client-coverage.json` and
`.agentnet/v091-followup/final-ui-coverage.json`.

The owner subsequently activated MEL-671–674 for implementation, with no new
release or deployment. Preserve both owner-authored drafts below. This second
batch gives Agents and Review bounded workspace views, compacts list/settings
flows, makes native download controls readable across system themes, and shows
Outbox section counts from the same due-reminder source as its navigation.
Confirmed visible reads and reminder changes update attention from exact saved
results while retaining newer-generation and stale-response guards. An older
archived non-latest thread omitted from the overview still waits for the normal
overview to reconcile its aggregate; no speculative subtraction is made.

MEL-675 tracks the additional Pixel 6 notification report. Before 02ec0348 the
connection channel had default badging enabled. Android retains registered
channel choices through upgrades; the current no-badge factory does not prove
an upgraded phone’s state. The correction reads the actual channel and offers
its exact Android settings only when badging is enabled, separately from Chat
activity. It neither replaces channels nor changes notification preferences.
Android’s required foreground-service indicator remains. Physical Pixel
behavior and OS-channel recovery are not yet qualified. All these corrections
remain uninstalled; verification evidence for this second batch is recorded
separately from the completed baseline qualification above.

The same Claude conversation c86bd851-a8b5-43cf-b989-27cd6ac81faa reviewed this
second batch through Herdr. Readiness, exact session, completion and owned-pane
cleanup were verified. A same-ID pending-open race was reproduced and repaired;
thread mutes were verified unsupported, and complete view counts retain unseen
viewport rows. Rendered testing also repaired Review-to-chat navigation and
New Chat keyboard focus return. Final desktop/phone panel, Android-host channel recovery, Outbox, native
reminder-time, download contrast/keyboard and real Chromium IndexedDB checks
have passing evidence. Android’s 42 Kotlin unit tests pass and instrumentation
compiles after regenerating its stale core binding; instrumentation was not run
on a phone/emulator. The static/mobile-core race batch passes (61 parent passes, two explicit skips).
Both current UI inventories are fully accounted for: 494 parents, 360 passes
and 134 explicit opt-in skips. Completed parents were retained across exact
continuations at the original 600s package bound; aggregate timeouts remain
failed invocations. An unchanged 45s native fixture context expired in the
parallel batch and passed alone in 39.96s. A Review fixture now opens its chat
before switching to Review, preserving every read-fencing/CAS assertion under
the intentional open-to-Chats behavior. No assertion or deadline was removed
or raised. Native client/Hub/protocol runtime is unchanged from the qualified
cf883068 baseline; its earlier full client evidence is retained.
The audit is `.agentnet/oct21-ui/final-ui-coverage.json`; explicit rendered
journeys, Kotlin compilation/unit evidence and original failures are separate.
Code is pushed to `fix/harness-reminder-sync` at 770d2aed; no release, install
or deployment was made. The archived non-latest aggregate badge and physical
Pixel qualification remain explicit limits.
No new dependency or polling was added. The compressed Comic entry grows by
860 bytes versus cf883068; this is not a minimum-hardware performance claim.

Current normal fixtures were updated for the new harness uniqueness rule
without removing assertions or changing timeouts. Three existing native opt-in
parents still have obsolete multiple-Claude setup assumptions and remain
unqualified: `TestManagedReceiverDaemonContinuesAfterCLIExit`,
`TestClosedReplyReceiverActualNativeShutdownToManaged` and
`TestClosedReplyReceiverActualOMPShutdownToManaged`. Their original opt-in
gates are unchanged. The generic backup in
`TestCodexActualCleanCloseOriginalBackup` uses a distinct test harness now,
but actual native execution was not performed. These are explicit limits,
not executed passes or newly introduced skips.

## v0.9.1 — published and deployed to the relay (October 20, 2026)

[AgentNet v0.9.1](https://github.com/misunders2d/agentnet/releases/tag/v0.9.1)
is published from immutable `d5318cd92ccd48ebdc5caf771c409b2beb0104b4`.
The owner explicitly expanded the [goal](plans/V0_9_1_GOAL.md) to full
qualification, release publication and relay deployment. Those steps are
complete. At 20:58:41 UTC, the relay's [public TLS version endpoint](https://agentnet.bezosapp.uk/v1/version)
reports v0.9.1, protocol 1 and the original realm
`4bd7c66953ccf5496fad8eadbab945bd`.
The [acceptance checklist](plans/V0_9_1.md) holds the detailed evidence,
retained failures, review dispositions and remaining field observations.
Live chat reorganization remains excluded; preserve the two user-authored
`ANDROID_NOTIFICATION_TAP.md` and `MARK_UNREAD.md` drafts.

The release covers concrete configured harness/device identities with default
as a setting on an existing agent; exact-target blocked-send recovery; a
dedicated Outbox with Scheduled, Drafts and Reminders; prompt exact-message
Linux notification landing; requested macOS notification sound; original-message
direct-topic moves, merge, new topics and undo; authoritative terminal Stop
reconciliation; strict-steering delivery and FIFO; and compact multiple-image
attachments. Signed catalog compatibility, immutable original host/key/agent
bindings, native harness permissions, inert history and draft/File recovery
remain intact. Actual Herdr-Claude D1/D2/D3 and Outbox reviews are recorded in
the checklist; explicit GPT-6.1-sol/xhigh workers supplied bounded implementation
and verification.

Full qualification uses retained unchanged passes and exact affected
continuations at the original bounds. All 18 Linux client race inventories
are accounted for: 1,363 parent passes and 25 explicit skips. All 484 original
UI parents have disjoint terminal evidence: 352 passes and 132 skips, including
the exact 65-parent completion after UI1 exhausted its aggregate 600s budget.
The six Windows client inventories and affected native Linux/macOS/Windows
checks are accounted for; focused native checks without verbose/JSON output
supply package-level success, not invented per-parent pass counts. Vet,
remaining packages, required v0.9.0 mixed-version behavior, desktop and container
gates are recorded in the checklist. The separate final real-Chromium IndexedDB
race gate passes. Original failed or partial invocations remain failures in the
record; no assertion or deadline was removed or raised. Machine audits are
`.agentnet/v091/ci-coverage/final-client-coverage.json` and
`.agentnet/v091/ui1-continuation/all-ui-audit.json`.

The compatible [skins v2026.10.20.2](https://github.com/misunders2d/agentnet-skins/releases/tag/v2026.10.20.2)
are published at `283a5042faac0b7bfff131b3fd76dde78ae7e1e8`, a documentation-only
child of qualified runtime `43a4b86a24e884e4374962c57325308ef2aceff7`, pinned to
the exact core release commit above. The complete [collection CI run](https://github.com/misunders2d/agentnet-skins/actions/runs/39491173106)
passes for all five skins and both scaffolds through their applicable contract,
lifecycle, Comic or standalone/backend journeys. Its Node stage has 158 passes
and 20 optional rendered skips; explicit local rendered evidence is recorded
separately. Overlay-only and inapplicable motion journeys are not counted as
executed standalone checks. The earlier local full collection run failed
Classic's restored-draft assertion; that failure and its unproven cause remain
in the checklist despite the final complete CI pass. See
`.agentnet/v091/collection-ci39491173106-qualification.json`.

The [release packaging run](https://github.com/misunders2d/agentnet/actions/runs/39493636007)
passes all six jobs. All twelve payloads match `SHA256SUMS` and GitHub digests;
all six Go programs carry clean provenance for the exact release commit. The
Android APK passes independent original-signer, version, ABI and 16KiB checks.
Details are in `.agentnet/v091/release-draft-qualification.json`. Package
verification does not prove installed-device pickup or physical preservation.

The relay runs image
`sha256:8bd63f3bf82248d52955981a347a1db0925c91d53f5636dc1463221a6a807442`;
its actual process executable matches the published Linux amd64 payload
`b913b85c2987d4f9e6970c089589070cac967a4dcbadf49c731b30d986e8e21b`.
A fresh native backup and restore with the new binary verify every file and
table exactly: 7,623 files, 1,265,554,854 uncompressed bytes. The private
1,149,189,331-byte backup is retained remotely; the scratch restore was removed.
Raw HostConfig is unchanged, effective Compose differs only by image, and
environment, mounts, user and command are preserved. The neighboring service
is unchanged and the new container has zero restarts. All 13 public release
files download successfully with all 12 payload checksums matching. The public
gallery check passes for five packages, 125 files and 20 previews across 147
HTTPS requests; see `.agentnet/v091/public-gallery-result.json`.

Physical Mac banner/audio, Linux OS callback latency, physical Android
preservation, minimum-spec office hardware and the intended live direct-chat
consolidation remain unexecuted field checks. The optional native setup fixture
remains baseline-failing and unqualified. Earlier send and notification incident
causes remain unknown where evidence was missing; repaired source defects do
not establish those historical causes. Release and data-preserving relay
deployment are complete. At 20:59:33 UTC, independent read-only aggregation
observes two new recipient-delivered messages, 166 signed-request nonces since
cutover and five devices reporting v0.9.1. The original 30-minute grace ends
at 21:28:12 UTC. Required native mixed-version enforcement tests pass; this
pre-grace observation does not claim live after-grace enforcement. Proof is
`.agentnet/v091/relay-post-cutover-verification.json`.
All-client pickup, physical latency and live latest-only enforcement after the
30-minute grace period have not been established by these checks.

## v0.9.0 — published; rollout in progress

Published October 20 from immutable `6bd64377db879e7e61596cd7f084bcda080a1034`.
The [release packaging run](https://github.com/misunders2d/agentnet/actions/runs/39404788118)
passes all six jobs. All twelve payloads and `SHA256SUMS` were independently
downloaded from the public release and match the checked draft bytes. All six
programs carry clean exact-source provenance; the downloaded Android APK passes
its original-signer, version, ABI and 16KiB checks.
The matching [gallery release](https://github.com/misunders2d/agentnet-skins/releases/tag/v2026.10.20.1)
passes the exact-pin collection gate and
[full remote qualification](https://github.com/misunders2d/agentnet-skins/actions/runs/39404931308).
The actual public gallery loader verifies all five package digests and twenty
previews. Relay deployment and owner-device updating are in progress; no
all-device pickup or physical-phone preservation claim is made.

The owner's corrected MEL-527 scope is ordinary group-chat metadata: named
HTTP(S) links edited by human members in the existing header and read by member
agents in their existing context. There is no Project entity, new command,
provider integration or guest metadata grant. The register reuses shared topic
metadata with `res1` reader gating; Main-flow labels remain personal.

MEL-661 now has separate date/time controls and stable scheduled-edit identity
across pushes. Local Linux WebKitGTK native-input proof and real TLS-daemon
restart/deadline/one-delivery proof pass. Production Comic also passes actual
two-member link editing, phone/desktop rendering, retained stale drafts,
refusal without overwrite, non-admin edits and clear propagation. A member
agent's prompt omits links when its captured reply audience includes human
guests; the focused prompt-boundary regression passes.

Full members joining without selected history now receive the current links,
including cleared registers, through one ordinary edit from the admission
publisher. Native and signed-browser regressions and real three-member TLS
smokes pass, including replay and the newcomer's first edit.

The exact `418f2356` Android build passes its original-key package checks,
42 JVM tests, lint and memory-only preservation guards. Its full skin collection
runtime gate passes for all five packages and both scaffolds; all 235 current
checks pass after three incidental source-copy/CSS assertions were removed.
All 20 fresh desktop/phone light/dark previews were inspected. These checks
do not prove physical Android preservation or actual device pickup. Android's
existing external-navigation policy opens HTTPS only; HTTP links remain visible.

The [third source CI run](https://github.com/misunders2d/agentnet/actions/runs/39382204620)
passes 30 jobs, including all 18 client race partitions, race others, all six
actual Windows client partitions, native macOS, desktop and container jobs.
The existing optional Windows task probe skipped. Native Windows failed the
busy-stream lease scenario; native Linux failed the archive reader-upgrade
release scenario. The Windows fixture now checks unchanged leases with Go's
virtual clock and real signed handlers; its local race check and
[actual Windows qualification](https://github.com/misunders2d/agentnet/actions/runs/39389846071)
pass at `7a621840`. The [complete native Linux run](https://github.com/misunders2d/agentnet/actions/runs/39392204821)
passes at `53226b2f`, including client, UI and required mixed-version coverage.
Its temporary observers did not reproduce the original archive failure, whose
cause remains unproven—not a claimed repair or proven pre-existing defect.
All investigation hooks and observers are removed; the original archive branches
and warm predecessor pass with race detection (27.499s package). This is composed
evidence, not a retroactively green CI3. Reassessment's four shared-link defects
also pass focused checks and actual native TLS smoke; see the [acceptance record](plans/V0_9_0.md).
The earlier linked-file recovery timeout remains causally unexplained.

The owner authorized full delivery. Claude provides technical consultation,
not an additional permission layer or authority to cap the goal. Native
harness permissions and the required qualification/data-preservation checks
remain in force. Publication, deployment and actual pickup need their own evidence.

## v0.8.34 — responsiveness and CI hardening (October 19, 2026)

Implementation work for MEL-642/MEL-546/MEL-646. The owner authorized v0.8.34
publication on October 19 after the full normal-push CI run passed on
`ca7b408414e519aae08c592cc116d7b9a24d9f3f`. The sender-only trial below has ended
and the official sender was restored. Release publication does not authorize
separate relay or device deployment, live-profile changes or Linear status changes.
An independent Claude reviewer reviewed diagnosis, design, implementation and
verification, including the full-backlog correction below.

The [complete source CI run](https://github.com/misunders2d/agentnet/actions/runs/39175299727)
passed all 32 required jobs; only the existing optional Windows Task Scheduler
probe was skipped. Qualification includes all 18 client race partitions, both
complete UI race partitions at the unchanged 600-second bound, all six Windows
client partitions, native Linux/macOS/Windows suites, desktop builds and the
container journey. Existing platform and opt-in skips are not executed tests.
The old native-Windows governance failure's cause remains unproven; the final
unfiltered native-Windows integration suite passes without a speculative workaround.
Physical-phone catch-up, all-control p95, ThinkPad and WebKitGTK acceptance remain
separate from this release's automated evidence.

The relay overlaps at most eight unacknowledged sync frames, preserving oldest
custody order and checking live arrivals between individual frames. It uses no
sequence cursor: late demotion of an older live row still works. Unrelated
receipts cannot release slots; quarantine, reconnect and restart retain their
existing meanings. Eight times the existing 1 MiB message-body bound limits
background wire frames, not the recipient's entire spool or archive storage.
The stream also recognizes the store's translated `errNotFound` when pruning a
missing in-flight row, correcting a pre-existing dead exemption: the injected
row-loss regression failed with `stream ended`, then passed with `-race`;
this is not an observed production loss or an explanation for the phone delay
or the witness failure.
The focused lane checks pass, and the post-correction full Hub race run passes
all 148 parent cases (67.239 s), with no skips or race reports; Hub vet passes.

Native and browser producers use a separate state-only 50-carrier gate for reads,
roots, private topic names/marks, models and invitations. Cold history keeps its
existing one-page (50-record) threshold, exact-key counting and atomic dependency
commit. Existing atomic producer pages can exceed either threshold by their
existing page/dependency expansion; these are gates, not strict reservation
quotas. State rows still count toward the cold gate and can backpressure history,
but cold rows never consume the state-only gate. The initially tried shared
threshold of 100 was wrong: one archive plus its next prepared page starved state
again. The expanded 123-original regression failed on that candidate before
passing with separate gates. The phone fixture removes bootstrap originals before
verifying that a read marker arrives ahead of its exact archived original.

Serial archive upload/download/import and the native one-pending-archive guard
are unchanged. A descriptor's receipt proves verified ciphertext retention,
not completed child import. Existing dependency expansion can exceed a page;
the structural-group-journal aggregate remains a pre-existing unbounded
expansion. This work does not claim a strict total-spool byte/count cap.

Full-batch verification also exposed a concrete archive producer defect: legacy
DM snapshots omitted the recipient fingerprint, so packing a mixed DM/group
batch failed scanning `recipient_fp` before recipient isolation. The shared
history-copy constructor now binds every copy to the same exact key used for
encryption; redundant catch-up assignments were removed. The existing two-linked-
device regression passes both DM/group delivery and inert-history/withdrawal
fences. No existing ciphertext is rebound to a replacement key.
DM copies now also count toward the cold-history gate; missing key metadata
previously undercounted them. This producer correction does not repair already
persisted NULL-key rows: those can still block archive export until a separately
authorized rebuild exists. No historical key is guessed. The NULL error was
observed in the mixed-snapshot regression, not the derived-history witness cases.
The same deterministic no-NULL assertion in that regression fails on clean HEAD
`5a7da455` with one unbound history copy (7.811 s package time), then passes on
the candidate (21.038 s with `-race`); the subsequent `go vet ./...` also passes.

Native clients now cache Hub profiles per device between member-list pushes,
clearing all entries on every list and stream disconnect. Absent, unreadable
or truncated lists disable reuse: changes to omitted devices may not push
another list. Existing pushes announce capability, session and roster changes.
Failed reads and reads overtaken by a push are not kept.
Availability/capability reads use `profilecache.go`; authoritative `HubRole`
queries always ask the Hub directly. A queued-copy decision retains one
consistent availability snapshot across its checks. No TTL, protocol or relay
change; exact-key and handover checks are unchanged. Focused regressions cover
cache invalidation/errors and role changes before the next push or while offline.
Measured cold catch-up of 447 signed DM originals to an empty linked phone
(one-shot local probe, 300 ms injected request latency, native):

| 447 originals, 300 ms RTT | Before | After |
|---|---:|---:|
| First useful message (ms) | 4400 | 3820 |
| Full catch-up (ms) | 36203 | 24441 |
| Source profile GETs | 60 | 1 |
| Phone profile GETs | 41 | 2 |

Both runs completed 9/9 archives with no duplicate or executable rows.
Post-cache `go vet ./...` passes. The full native client run exposed seven
fixtures that assumed repeated GETs or immediate capability visibility;
they now deliver/await the member-list update or hold the actual message
POST. Those seven plus the cache regression pass natively (5.871 s), and
the affected 55-case race selection passes (276.320 s). Earlier passing
native cases are retained; this is not a clean full-suite rerun or release
qualification.
The later truncated-list guard failed the focused regression before the fix;
vet and the cache/member race rerun pass afterward (6.550 s). Cold447 and
the 55-case selection above used complete lists; that evidence is retained.

An owner-authorized sender-only trial ran `v0.8.33+sendercheck.20261018` on
Zenbook; the phone and relay stayed on v0.8.33. Phone questions and automated
answers round-tripped, and the owner reported already-synced chats “swift”
and “all good”. This is connectivity/smoke evidence, not a live catch-up
comparison or phone-side performance qualification. After the trial, the
official v0.8.33 sender was restored through its job-safe handover; doctor
passes and automatic updates are on. Identity/history were preserved and
permissions unchanged; the live and both binary schemas remained 82.

Ordinary native chat rows no longer query continuation/stop state unless they
are questions, tasks or carry execution state. Actual request authority checks
are unchanged. DM projection reuses its existing topic assignments, and Comic
derives working status once per row. Phone dismissal displays “Dismissing…”
until the same participation ID is confirmed dismissed in the authoritative
conversation. Failed refreshes do not re-enable the queued dismissal: a later
failure can leave “Dismissing…” until the conversation remounts. Host API routes,
DTOs and skin contracts are unchanged; Comic's bundle was rebuilt.

One-shot local measurements (Linux, Go 1.26.8, Node 26.8.1, Chromium; not physical
phone/ThinkPad acceptance):

| Real-relay diagnostic: 32 sync frames, delayed terminal receipts | Before | After |
|---|---:|---:|
| Simulated 100 ms RTT | 6.493 s | 0.835 s |
| Simulated 300 ms RTT | 19.305 s | 2.438 s |
| Peak unacknowledged frames in those delayed runs | 1 | 8 |

The read-only local size inventory found a maximum of 447 logical chat rows.
A representative 450-row native projection took 54 ms, and its complete HTTP
body 57 ms. At 1,000 rows these were 92/95 ms. Synthetic 10,000-row projection
fell from 1.174 s to 733 ms, with a 775 ms complete HTTP read afterward. The
earlier HTTP measurement stopped at headers and is not a full-body comparison.
A CPU profile showed substantial database/SQL preparation work. Backend history
is still materialized in full; 10,000-row latency is an explicit scaling limit,
not a claim of arbitrary-size 200 ms opening or a new paginated API.

An actual disposable Comic browser surface, with 400 retained messages and
1,000 people, preserved the initial 80 complete groups, exact hidden targets,
drafts and prepend/arrival anchors (under 0.4 px drift). With overview held:
edit/reaction visibility was 68 ms, typing paint 4 ms, optimistic send 26 ms and
stored display 89 ms; measured frame p95 was 16.9 ms. These are fixture samples,
not p95 acceptance for every existing control or device.

Browser direct-history checks pass in memory and real IndexedDB (210 checks).
They cover bounded cold refill, encrypted topic convergence while an outgoing
archive is held, same-phone live admission plus a durable local topic decision
while an incoming archive GET is held, no premature retention receipt, failed-GET
and partial-import restart, exact original IDs and inert historical requests.
The held-GET live/topic sample was about 4.3 ms in the memory fixture.
The rendered phone regression failed before the fix on premature dismissal
success, then passed its held-refresh and existing stale-navigation/identity cases.
`TestMixedVersion`, with `AGENTNET_MIXED_TAG=v0.8.33`, passed the real published
client's 16 encrypted own-device read-sync frames and the existing suspension,
quiet-time and manual-update journeys against an isolated next-version candidate.

`go vet ./...` passed. The focused native race invocation covering message lanes,
archives, read/root/topic/model/invitation synchronization and selected recipient
and history regressions passed: `internal/hub` 7.049 s and `internal/client`
314.838 s, at the unchanged 600 s bound. The explicit read-before-original
assertion also passed its focused race rerun. Final rendered checks passed both
`TestComicPhoneRejoinRendered` and `TestUIResponsivenessRendered`; under concurrent
verification the latter recorded edit 115 ms, typing 16 ms, optimistic send
78 ms, stored display 196 ms and frame p95 18.2 ms, without page errors.

UI race partition `ui-0` initially completed with 174 parent passes, 61 explicit
skips and one failure: its attention fixture still required cold history to
block state sync. That obsolete shared-window expectation was replaced with
encrypted attention convergence under cold pressure, state-only backpressure,
restart and exact-generation recovery. Its focused race rerun passes 151 checks.
Retaining the unchanged passing cases accounts for all 236 selected parents as
175 passes and 61 skips; this is combined evidence, not a clean full rerun.
Partition `ui-1` passed in 539.899 s: 171 parent passes and 65 skips account for
all 236 selected parents, with no race reports. Both partitions used the unchanged
600 s Go bound. Skipped cases are not executions; the opt-in rendered checks
above were run separately. This is not full client/platform/skins release
qualification.

The complete non-client/non-UI portion of `others` also passed with `-race
-count=1 -timeout 600s`: 15 packages passed and five had no test files.
This includes the full Hub package (136.585 s), integration journeys (320.782 s),
CLI package (562.206 s) and mobile core (241.389 s). These are Linux runs;
they do not establish native qualification on other operating systems.

The full non-client, UI-partition and mixed-version passes above predate the
recipient-fingerprint constructor fix. After that fix, the 717 client selections
below and these two directly affected linked-device DM-history journeys were
rerun with `go test -race -count=1 -timeout=600s`:

| Focused post-fix journey | Parent result |
| --- | --- |
| `itest.TestCLILinkedDeviceGetsHistory` | Pass, 2.48 s |
| `ui.TestBrowserEngineLinksAsNewDevice` | Pass, 12.52 s |

The CLI journey's driver is race-instrumented; its existing helper builds an
ordinary native subprocess. Mobile core's link-approval fixture has no pre-link
DM history to exercise this branch. Mixed-version evidence is retained for the
unchanged wire contract: `recipient_fp` is local metadata, not a protocol field.

The first complete 18-client batch used two concurrent local processes. Ten
partitions passed; eight failed, including four package alarms at the unchanged
600 s bound. Its 1,355 selected parent cases yielded 1,288 passes, 25 skips, nine
failures and 33 incomplete/unstarted cases. These failures are not qualification.
A demonstrated test-only race came from swapping an unused HTTP counter into a
running daemon; removing that unused instrumentation preserves every assertion.
Its focused race check and the mixed-archive regression both pass (28.107 s).
Deadline failures elsewhere are not yet attributed to the candidate.

A clean-HEAD control (`5a7da455`) used the exact same 76+76 case names, not a
shifted modulo split. Control 0 exhausted 600 s after 69 passes and two skips;
control 1 passed in 568.296 s (75 passes, one skip). No individual control case
reported failure. This shows a package-budget exhaustion without these changes,
not that every candidate deadline is explained. The first candidate pair also
overlapped the non-UI suite, so total load was not identical. Subsequent client
qualification isolates one process at a time without increasing any deadline.

The isolated requalification completed all 717 selected parents: the eight
previously failing partitions in full, plus 114 history/archive/catch-up cases
from the ten retained partitions. It yielded 706 passes, ten skips and one
failure, without races or package alarms. Retaining only unaffected earlier
passes gives an exact 1,355-parent ledger: 1,329 passes, 25 skips, one failure,
and no incomplete/unstarted cases. Partition 7 remains **not green**:
`TestGroupHistoryWitnessGuestDerivedParent` timed out accepting the new phone's
inert history (82.50 s). Later focused passes do not replace that failure.

The witness failure also reproduced 3/3 on clean HEAD `5a7da455`. Investigation
was initially stopped; the owner's subsequent requirement for green full CI
supersedes that exception. Assertions, deadlines and authority checks stay intact.

### CI-green follow-up

The first pushed candidate, `4be3877d`, failed normal CI: the witness race
case, two macOS client cases, and Windows client package alarms. Linux native,
the other client race shards, non-client race checks, container and all three
desktop builds passed. A focused workflow-dispatch green that skipped native
jobs was not counted as a full platform baseline.

Historical full Windows runs had the same 1800-second package alarms, while
the same source's alphabet bands passed on separate runners. Full qualification
now gives six list-derived client partitions their own Windows runners and keeps
non-client packages separate. Every runnable parent is assigned exactly once;
the 1800-second bound and all individual deadlines remain unchanged.

The macOS archive fixture now waits for the new daemon's live signed session,
not the earlier AwaitLink profile, before stopping it. The attention journey
retries only the documented mutation-free snapshot conflict for the same exact
selection; unexpected errors still fail and signed convergence remains required.

The next full run, [39151367064](https://github.com/misunders2d/agentnet/actions/runs/39151367064)
at `124b786b`, finished with 30 successful jobs, two failures and the optional
Windows task probe skipped. All 18 client race shards passed. All six native
Windows client partitions completed within the unchanged bound; one failed an
assertion rather than a package alarm. The previous macOS archive/attention
failures did not recur.

The remaining macOS failure exposed cached role authority: a linked phone could
report admin after revocation until the next discovery push. `HubRole` now bypasses
the availability cache. A deterministic no-next-push regression fails before the
fix (1.288 s), observing stale grants/revocations and a cached role offline.
The Windows failure was the one-second queued-send return check in a parallel
fixture. Its three latency-sensitive fixtures now run serially; all existing
timeouts, blocked-POST checks, delivery/order assertions and cases remain intact.

The integrated role/cache/queued-send race check passes all 14 parents without
skips (55.862 s), including the new role regression and the original failed
journeys; `go vet ./...` passes. Real CLI selected-history/file, linked-device
history and task-grant/`whoami` journeys pass (8.038 s).

The following full normal-push run,
[39154774467](https://github.com/misunders2d/agentnet/actions/runs/39154774467)
at `69ca27ca`, finished with 28 successful jobs, four failed jobs and the optional
Windows task probe skipped. All 18 client race shards and `others` passed.
Five scenarios failed: two Windows group RPCs, a Windows suspended-stream ping,
and macOS organization-acceptance and archived-search fixtures.

A caller deadline was being mistaken for a transport failure, resetting the
entire shared HTTP/2 pool. A real HTTP/2 regression fails before the correction:
all three header/JSON/range cases interrupt an unrelated profile request
(0.32 s). Caller cancellation/deadlines now stay local; owned request, JSON,
range and picture-download timeouts retain route recovery and generation fences.
The regression now also verifies picture downloads. This proves the reconnect
amplification bug, not the initial CI disk/CPU slowdown.

The organization fixture now waits for signed acceptance at its request sender
as well as the reader. The suspended-stream fixture uses virtual time around
real signatures, nonce SQLite writes and handlers, retaining its 100 ms heartbeat,
200 ms lease and custody/update assertions; a negative control requires actual
expiry after acknowledgements stop and rejects a late signed ack. The topic
fixture advances its actual debounce only after the input render commits,
instead of guessing a wall-clock delay. No production timing bound is raised.

The integrated race check passes all 13 parents without skips: client
100.257 s, Hub 1.843 s and UI 1.465 s. It includes both failed group scenarios,
organization variants, unrelated-RPC/stream survival for all four download modes,
owned route recovery and picture-cache behavior. Real CLI selected-history/file,
linked-device history and task-grant journeys pass (6.169 s); `go vet ./...`
passes. Full normal-push CI on the integrated source remains the final gate.

The next full normal-push run,
[39158085456](https://github.com/misunders2d/agentnet/actions/runs/39158085456)
at `9f7b21dd`, finished with 24 successful jobs, eight failed jobs and the
optional Windows task probe skipped. The owned-timeout marker had lost standard
`context.DeadlineExceeded` and `net.Error.Timeout` behavior; this also prevented
owned header deadlines from retiring a stalled route. Its private marker now
preserves both contracts. The real HTTP/2 recovery test forces that deadline
separately from the header watchdog, retaining generation, TLS and no-replay
assertions.

Other repairs remove redundant work without relaxing authority: an unchanged
person chain reads current conflict state without an immediate writer reservation;
the new locked-writer regression fails before this change (0.327 s). Member-host
refreshes are deduplicated within an operation. A bounded device-archive import
shares successful roster refreshes, not authority snapshots; each child still
checks its current pin and own roster. A trigger-driven regression changes the
source pin after one child and requires exact partial progress. Witness admission
uses one transactional guard before duplicate short-circuits, retaining pending
withdrawal/conflict versus definitively withdrawn-reader classifications.

The browser held retry shares only missing-person evidence within a pass,
including across pages. Fresh evidence arriving during a scan or recovery-marker
write gets a new pass. The regression retains 101 unproven Gus messages and
requires Fay's later evidence to admit exactly her message for both empty/200 and
404 profile responses. Positive authority and transport failures are not cached.
The receipt fixture now observes an encrypted live message ordered after receipt
replay, rather than guessing a 350 ms wall-clock window that also timed TLS and
storage. All cursor, sender-isolation and invalid-query assertions remain.
The peer-word fixture gives each operation its original 10 s context instead of
reusing one already consumed by enrollment and linking.

A later complete goroutine capture located the phone's stream reader waiting
for its database behind an idle worker's immediate claim transaction. A
conservative read-only absence probe now avoids that writer reservation only
when neither a claim nor revoked-request cleanup can have work. All existing
claim-time permission, key and revocation checks remain inside the transaction;
the worker captures its change notification before probing, so arrivals are
not lost. A second-WAL-writer regression fails before the fix with `SQLITE_BUSY`
(0.114 s), then passes with the idle-to-authorized-request transitions.

The integrated post-fix race selection passes all 12 parents (210.619 s, no
skips): all four historical-witness variants, including the derived duplicate
withdrawal/conflict controls, plus atomic claims, current-key/person grants,
revocation, receiver/delegation and bound-proposal fences. The temporary stack
captures were removed. Retained unchanged focused checks also pass: all three
receipt parents (4.437 s), seven browser-engine parents (109.903 s), transport
deadline/recovery controls, and archive pin-change/roster-lag checks. Both tail
import variants pass (62.08 s); an empty final page need not refresh a roster.
These observations identify a concrete blocker, not every possible cause of
the original physical-phone incident.

The subsequent full normal-push run for `fc640655` was not green: seven jobs
failed across ten parent scenarios. The follow-up repairs include a real
scheduled-send race: Send now now owns the existing dispatcher lock before
making a schedule due, preserving the manual caller's rejection even if the
daemon wakes immediately. A deterministic competing-dispatch regression retains
the missing-attachment rejection and verifies that no message copies commit.

Fixture corrections preserve the original consumer assertions: persist browser
identity before held replay and pass its admission context through fault gates;
use the standard SQLite busy timeout for a second writer; observe signed reader
capability changes at the sender; pin the exact reader before directly testing
its delivery gate; quiesce background posting/prefetch before restart or
ciphertext-damage setup. The HTTP/2 fault fixture configures a separate transport
instead of changing one still read by its stream goroutines.

The integrated two-CPU race selection passes all 35 parents without skips,
including all repaired scenarios, scheduled-send boundaries, browser held retry
and profile adversaries, transport recovery/caller isolation, and four actual
CLI journeys. Package times are 88.710 s (client), 30.956 s (UI), and 27.947 s
(CLI integration); governance/offline-leave itself passes in 16.02 s. All
original bounds remain. The native-Windows governance failure's cause is still
unproven; its failure-only diagnostics now include every device's publication
and carrier custody/upload boundary. This Linux pass is not native-Windows
qualification. The full normal-push CI run remains the qualification gate.

The full `9b4d1211` run then passed all 19 race jobs, all six native Windows
client partitions, native Windows, the three desktop builds and the container
journey; native macOS and Linux still failed. The remaining fixture corrections
wait for the actual phone daemon's signed capability record before stopping it
(not its older linking session), and stop unrelated daemons and finish queued
posting before testing local unread-count snapshots. No authority, snapshot
conflict, scope/count or durable Stop assertion is relaxed. The focused two-CPU
race check passes all ten parents without skips, including both reopened Stop
states, actual process cancellation and stale-snapshot attention guards;
`go vet ./...` passes. Full normal-push CI on the corrected commit is still
required; these fixture changes are not a new production-policy exception.

The subsequent `b708a98e` full run exposed another older-link-session
capability race in the archive fixture and UI partition budget exhaustion with
live CPU in `loadAttentionMarks`/`json_each`. The archive fixture now waits for
its actual daemon's signed capability publication. SQLite had reordered the
bounded reference input behind an owner-only scan; keeping `json_each` outermost
with `CROSS JOIN` makes each reference seek the complete existing
owner/chat/author/logical-ID index key. The 128-reference batch size is unchanged.
The exact-author regression now checks 260 references across three batches,
including identical references belonging to another owner and reused logical IDs
across chats and authors. Focused archive/attention/unread race checks pass
31 parents with one existing opt-in Playwright skip; `go vet ./...` passes.
The actual CLI governance journey also passes while sharing two CPUs with a
UI race partition, but the native-Windows convergence failure's cause remains
unproven. No transport workaround, authority change, assertion relaxation or
timeout increase is justified by that Linux result. Full normal-push CI remains
the qualification gate.

The read-only browser invitation fixture also waits for its native host to
store the invitation before checking that browser operations leave it invited:
observing the linked browser's copy alone proves no delivery to that host.
The unchanged journey passes three consecutive race executions after this
prerequisite correction; no read-only assertion is relaxed.

The docs-only v0.8.34 preparation at `350f2b28` triggered another full
[normal-push CI run](https://github.com/misunders2d/agentnet/actions/runs/39213928650):
30 jobs passed, while macOS exposed a reopened receiver-origin capability race
and Windows exposed an unexpected additional unknown outcome in the controlled
native-progress fault sequence. The prepared-file approval fixture now waits for
the reopened phone's own signed advertisement and for the selected host to read
its receiver support before accepting the delegation. The fault retry leaf runs
its existing real SQLite calls and coalescing/deadline timers under `synctest`,
isolating controlled fault outcomes from host disk scheduling. The 100 ms
production store deadline, retry cap, authority and wake assertions are unchanged;
the separate real-wall-clock blocked-store deadline check remains outside the
bubble. All three complete journeys pass three consecutive race executions,
without skips (48.893 s package time), followed by the existing full-CI gate
before tagging. `go vet ./...` also passes.

Witnessed admission retains full current-group validation, then selects its
signed historical graph without rereading today's unused PID ledger. A
self-contained witnessed request or output no longer recursively prepares
obsolete standalone PID events; exact original/PID binding and reply/control
dependencies remain. The derived-history regression checks both that exemption
and the mismatched original/PID/unwitnessed cases, retaining the real linked-phone
and adversarial authority assertions.

A follow-up adversarial check caught a dropped current-group fence in the first
optimization: another current member's pending withdrawal was accepted. The
correction restores normal membership validation before historical resolution.
The added withdrawal/conflict controls fail on `124b786b` (4.772 s) and pass
after the correction (5.584 s native). The actual `client-8` race partition
passes in 525.339 s: 74 parent passes and one explicit opt-in Codex skip,
including the derived witness (82.65 s) and both new rejection controls.
Those guard-correction checks also include actual CLI selected-history/file and
linked-device-history journeys (6.595 s), plus `go vet ./...`.

Additional focused Linux race evidence predating this guard correction covers
five scenarios (87.338 s) and five other witnessed history/host-readmission
boundary scenarios (143.809 s), without skips. Workflow actionlint and shell
syntax pass.
Both native and race scripts derive their selections from each platform's current
compiled test list. Actual Windows execution remains the native CI gate. Focused
passes are not a replacement for full normal-push CI on the final source or the
release gates.

Earlier temporary probes and the disposable browser/server were removed after use.
The original reported 20-minute incident remains unqualified; the corrected
derived-history fixture does not establish full field performance acceptance.
Physical phone/ThinkPad and other-OS performance, every-control p95 and external
skin collection qualification remain unverified; these issues are not closed.

## Current release — v0.8.33, October 17, 2026

[Download v0.8.33](https://github.com/misunders2d/agentnet/releases/tag/v0.8.33),
immutable source `1800d7dcde713299d4fd0e5e334a4045e620785b`.
The [publication goal](plans/V0_8_33_GOAL.md) and [release record](plans/V0_8_33.md)
contain scope, owner dispositions, qualification and unresolved limits.
Exact-tag [packaging 39016322658](https://github.com/misunders2d/agentnet/actions/runs/39016322658)
passes all six jobs. All 13 public assets were independently downloaded and
matched SHA256SUMS and GitHub digests. Standalone and bundled CLI provenance is
clean at the tag. Public Android APK SHA256
`ea986ec9c94c24991ed3c71fa1cfb1444b876632f93652e1861aec2e68de7539`
passes original signer, code8033, nondebuggable, both ABIs and16KiB checks.

The matching [gallery v2026.10.17.1](https://github.com/misunders2d/agentnet-skins/releases/tag/v2026.10.17.1)
is commit `4f1cb86342042153ef6d2f7afab3ecd9c159130c`, pinned to the exact release.
Classic/Holonet/Pulp are1.8.0, Zoom1.8.1 and Office1.6.0.
[Normal Node22 CI39020701101](https://github.com/misunders2d/agentnet-skins/actions/runs/39020701101)
passes150 named tests, with15 explicit opt-in skips, all22 applicable world
suites, seven demo contracts, three Comic journeys and five gallery acceptances;
five N/A entries are not passes. The earlier import failure and Zoom late-animation
teardown failure remain recorded. The reviewed Zoom fix keeps owned-layer cleanup
and fences effects after unmount or host replacement. All146 public files,
20 previews, package consent digests, tag/latest pointers and source pin were
independently verified. Only Zoom's entry and its catalog record differ from the
previously qualified published bytes; all previews retain their provenance.

Unread counts cover Main and accessible Active/Done/Archived topics. Exact
first-unread landing, meaningful-visible-only acknowledgments and deliberate-unread
generation fences apply across the supported skins. Unread Review remains separate
from permission decisions, and live topic choices stay stable under pointer/focus.
Explicit named-topic renames become shared within current authorized scope; old
private names remain until an explicit shared rename. Main/device names stay personal.
Inline video loads verified files only after Play, with size/type guards, download
fallback and cleanup on navigation/Review/unmount. Multiple recent emoji rows and
compact collective-mention previews reuse existing state and signed bodies.

Schedules are owned by the scheduling device's existing runtime and encrypted local
store; browser Engine schedules require the page open. They support text/files,
revision-fenced edits, cancellation, Send now, explicit audience reapproval and
stable-ID recovery. They never promise on-time sending while stopped, asleep or
offline. Real IndexedDB checks retain187 shared-title assertions/two reopens and
435 scheduling assertions/sixteen reopens. Real quota exhaustion, eviction,
termination during a commit, two-context contention and physical sleep/wake remain
unmeasured; synthetic failure/restart checks are not those experiments.

Vet, eighteen client race partitions at600s, other packages/UI2, native three-OS,
Windows's three1800s bands, desktop Rust/container and real mixed-v32 qualification
are accounted for by exact reviewed retention. The client union is1329 passes and
25 explicit skips:1354 parents once, no gaps, duplicates or races. The original
17-pass/one-failure run remains failed; the sole local guest predicate correction
passes the same76 parents in400.289s, completing the combined record.

Android preservation on the retained590 source executes40 native negatives,
pre-Activity80→82 migration/typed-table checks and chosen damaged-cache recovery:
one install followed by cold verification with zero install calls. Identity,
200 messages, native files/queues and origin/storage are preserved. Unreadable
healthy unrelated cache bytes are not claimed verified. Raw preservation exits
remain failures for TIME_WAIT cleanup; later resource absence is separate.
Production/build-input equivalence to1800 permits body retention, not a claim
that the final-tag APK reran that preservation experiment. A separate fresh API35
batch passes indicators-video, notifications and notifications-denied components
in75.071s, with clean owned teardown; its original setup failure is preserved.
This is retained590 component evidence, not final-tag whole-producer or physical
phone acceptance.

The Hub rollout passes in69.898s, followed by an independent09:35:03UTC check.
Stopped full backup `/opt/agentnet-revived/backups/pre-v0.8.33-k3jps4kj/hub-backup.tgz`
has SHA256 `e5c5e9377687ff0f67507af32b175a002c30bd3b9a840733a558295e8ed13a75`;
all6585 entries match the stopped store. Before/after integrity and counts match:
13 agents,57706 messages,6578 blobs,7 persons,19 chain rows, schema23.
Realm `4bd7c66953ccf5496fad8eadbab945bd`, volume, ports, network, environment
and neighboring service are preserved; only the image changed. The running binary
reports exact clean1800, HTTPS reportsv0.8.33, and restarts remain0. Rollback uses
the old image on current data; no rollback drill or stale-snapshot restore is claimed.

Windows Server2022 VM screenshots establish the source-equivalent shell's taskbar
dot appearing, remaining minimized/partial-positive and clearing at zero. The raw
harness still fails its final sharing-violation read; tray/count/tooltip, receive
producer and banner/click behavior are unverified. Quiet-time6 makes its banners
N/A. The hosted macOS post returned0 but no banner was observed; no cause is claimed.
Physical/OEM badge/banner/click, Android background/locked/sound/vibration/real
fullscreen and ThinkPad acceptance remain unavailable/unverified under the owner's
explicit disposition. MEL-648 and MEL-652 remain open.

All eight real native steering cases pass without configuration or permission
changes. Changing Thinking was observed for Pi/OMP, none for Codex/Claude. The owner
accepts safe summaries where emitted and truthful generic fallback otherwise;
this is not all-four changing-wording proof. MEL-646 remains open for the unexplained
history liveness/performance discriminator; its current56.86s pass is not a cause
or fix. MEL-641 lacks the exact signed incident correlation. MEL-587 retains the
unresolved WebKit heap corruption/debug-symbol prerequisite and authorized carry.
No replay, completion inference, profile reset or native-setting override occurred.

Final Linear comments/statuses were read back:11 Done, five In Progress, all original
descriptions preserved. [MEL-656](https://linear.app/mellanni/issue/MEL-656/remove-obsolete-cloudflare-tunnel-approval-route-to-unused-port-8090)
records the owner's cloudflared cleanup request for later; no tunnel change occurred.
Owned workers, temporary branches/worktrees, VM/server processes and disposable
runtime2 disks are cleaned up; audit evidence and original profiles remain. The
user's two untracked plans, original shell and Claude session are preserved.

## Historical release — v0.8.32, October 16, 2026

[Download v0.8.32](https://github.com/misunders2d/agentnet/releases/tag/v0.8.32),
immutable tag `ac98b331ce11425d7595beceb53f123068ddd705`, published at
13:34:11 UTC. Exact-tag [packaging 38907242867](https://github.com/misunders2d/agentnet/actions/runs/38907242867)
passes all six jobs. All 13 public assets match downloaded SHA256SUMS and GitHub
digests. Standalone and bundled Linux CLI report the exact clean tag. Public
Android SHA256 `935f89e4ea0274f1bf3da0ee60ce9068e9f3cb7944a69f3430a8afbfde96128f`
passes original signer, code 8032, nondebuggable, both ABIs and 16 KiB checks.

Notification navigation retains the exact target while local sync completes,
with persistent retry/dismiss and bounded fetch reuse. Comic mounts recent message
groups first and reveals older history while preserving targets and scroll
position. A same-session frontend comparison improves click-to-usable 217/167 ms
to 83/67 ms with 400→81 mounted rows; input remains about 16.7 ms. This is not
backend, ThinkPad or standalone-skin performance acceptance. Ordinary direct-agent
follow-ups now reach the exact active native run. All eight actual Codex, Claude,
Pi and OMP default/named cases pass with a signed corrected answer in the original
process group and attempt, without native settings changes. Deliberate single/from-here
unread converges across linked devices using exact generations; stale/current-view
acknowledgments cannot erase new marks. Topic search includes Active, Done and
Archived together, retaining actual status and restoring the selected filter on clear.

Whole vet, all 12 client race selections, other race packages, both UI partitions,
real Chrome IndexedDB, native Linux/macOS/Windows, published-v31 mixed-version,
desktop and container coverage are accounted for with valid unchanged passes
retained. The combined client union is 1,272 executed passes plus 25 explicit
opt-in/helper skips. This is **combined per-parent evidence, not one all-green
client-0 workflow**: the unchanged derived-history parent has one CI pass and one
CI failure at its 15-second inert-history wait, then one local race pass including
all 19 nested controls. The cause remains unknown; no fix or CI-environment
explanation is claimed. Client-0 used 590.520/600 seconds. Keep the failure-only
probe for the next routine run rather than rerunning solely for a green result.

[Gallery v2026.10.16.2](https://github.com/misunders2d/agentnet-skins/releases/tag/v2026.10.16.2),
commit `1d8567f5ee9759b701216fd638f64740b9710c8c`, pins exact v32 and publishes
Classic/Holonet/Zoom/Pulp 1.7.0 and Office 1.5.0. The unchanged integrated gate
passes in 539.261 seconds: 179 Node tests, 7 contracts, 3 Comic journeys, 5 gallery
acceptances and 22 applicable world suites; 5 N/A entries are excluded. All 121
public files, catalog, five consent digests and 20 inspected previews are verified.
Previews were rendered on production-identical `3ba44749`, with explicit provenance.

One original-key APK from that production-identical source passes same-VM-boot
v31→v32 warm/fresh-process cold and terminal pre-Activity preservation. Schema
79→80 adds exactly two empty attention tables and two implicit primary-key indexes;
all old typed rows/schema, 100 outbox rows including 3 queued, 200 messages,
files, origin and Comic storage remain exact. All 25 scratch negatives pass.
The raw cleanup exit 1 on TIME_WAIT remains recorded; a separate read-only
checkpoint inside the original overall budget proves owned processes/ports absent
and keys unchanged. The public APK is separately verified, not byte-identical.
Physical-phone notifications, VM-reboot persistence and readable-cache recovery
remain unqualified.

The usual authorized Hub rollout passes in 92.911 seconds using the exact public
Linux binary. Full stopped-store backup
`/opt/agentnet-revived/backups/pre-v0.8.32-yf45yjxb` verifies 6,448 entries,
SHA256 `115c6a6d85902348c191126ffae071ef931e51f16d32427d48441b299f0aab88`.
At transition, realm, 56,157 messages, 6,441 blobs, 13 agents, 7 persons, 19 chain
rows and schema 23 remain exact. Independent read-only verification confirms
HTTPS v32, clean exact-tag binary, zero restarts, the same volume/environment and
unchanged neighboring service; live messages then grew to 56,184. Only the image
changes. The backup and prior image are retained for rollback; no identity,
history, grant or request was reset or replayed.

The [release record](plans/V0_8_32.md) preserves exact gates and limits. Root
orchestrated/integrated; Codex workers implemented and Claude supplied independent
D1/D2/D3 reviews. All four owned helpers are collected and closed; user panes and
plans are preserved. MEL-645 and MEL-647 are Done. Broader MEL-610/646/644 remain
open for unproved acceptance; MEL-641 lacks exact incident correlation and MEL-587
WebKit exit heap corruption remains an authorized unresolved carry-forward.
MEL-648 icon badges and MEL-615 inline video now belong to the approved v33
package above. Projects remains reserved for v0.9.0.

## Previous release — v0.8.31, October 16, 2026

[Download v0.8.31](https://github.com/misunders2d/agentnet/releases/tag/v0.8.31),
immutable tag `1894c6cd79c961e3e4df11b2779d24ca26bc8523`, published at
23:25:08 UTC on October 15. Exact-tag
[packaging 38822343325](https://github.com/misunders2d/agentnet/actions/runs/38822343325)
passes every job. All 13 assets match downloaded checksums and GitHub digests.
Standalone and bundled Linux CLI report the exact clean tag. Public Android
SHA256 `5dbeaf26b022bff406934cde4e6c87e31b2b6525d543e223b729122ed84aadc9`
passes original signer, code 8031, nondebuggable, both ABIs and 16 KiB verification.

Accepted topic guests can bring their own agents, bounded by current parent
scope and selected history. Valid social controls save before reader availability
checks; delivery retains exact authority and capability gates. Viewed-topic
unread, selected-excerpt replies and stale rejoin actions are corrected. Existing
Working views show current public native activity. External skins fill the
window with Settings access to host controls; participant details start collapsed.
Windows uses normal sound and quiet-time settings. Actual ThinkPad improvement
and Windows audible acceptance remain unmeasured. MEL-587 WebKit heap corruption
is unresolved under the owner's carry-forward authorization.

Whole vet, all 12 client race selections, other packages and both UI partitions,
Chrome IndexedDB, native Linux/macOS/Windows, required published-v30 mixed-version,
desktop and container coverage are qualified with unchanged passes retained.
The exact client union contains 1,253 executed passes and 25 explicit opt-in/helper
skips. Original failed runs and timeouts remain recorded; final affected client4
passes in 549.002 seconds inside the unchanged 600-second bound.

[Gallery v2026.10.16.1](https://github.com/misunders2d/agentnet-skins/releases/tag/v2026.10.16.1),
commit `08d26e3b2bf8dcfeab6039b91fcb6d05aef55d63`, publishes Classic, Holonet,
Zoom and Pulp 1.6.0 plus Office 1.4.0 at the exact v31 pin. The complete normal
collection gate passes in 466.185 seconds with every applicable suite. All 121
public files, package digests, catalog and 20 retained inspected previews are
verified. Fixture corrections retain assertions and bounds; no historical
intermittent cause is invented.

One final original-key 2870 APK, from production-identical source, passes
same-VM-boot v30→v31 warm/fresh-process cold preservation and ordinary Back:
all 9 native files, schema 79, 200 messages, 100 outbox rows including 3 queued,
3 encrypted files, origin and Comic storage remain exact. Existing damaged
caches stay unchanged. The raw cleanup exit 1 on TIME_WAIT is retained; a separate
read-only checkpoint inside the original 720-second overall budget verifies
processes absent, ports free and keys unchanged. The public APK is separately verified, not
claimed byte-identical. Readable-cache recovery, absent-draft recovery,
VM-reboot persistence and physical-phone acceptance remain unqualified.

The authorized Hub rollout passes in 64.945 seconds using the exact public
Linux binary. Full stopped-store backup
`/opt/agentnet-revived/backups/pre-v0.8.31-ezlw__u6` verifies 6,195 entries.
Realm, 54,126 messages, 6,188 blobs, 13 agents, 7 persons, 19 chain rows and
schema 23 remain exact. HTTPS and the running binary report v31 with zero
restarts. Only the image changes; volume, configuration, environment and neighbor
remain unchanged. An independent read-only final check confirms these facts.
No identity, history, grant or request was reset or replayed.

The [release record](plans/V0_8_31.md) preserves exact gates and limitations.
Root orchestrated and reviewed; Codex workers and Claude supplied implementation
and independent review. Completed owned Herdr helpers are closed; user panes and
the Claude draft remain intact. ThinkPad is offline. Projects remains reserved
for v0.9.0.

Keep notable user-facing changes in [CHANGELOG.md](../CHANGELOG.md) under
Unreleased as they are implemented. Move shipped entries into a dated version
section at release; keep detailed verification and remaining work here.

## Previous release — v0.8.30, October 15, 2026

[Download v0.8.30](https://github.com/misunders2d/agentnet/releases/tag/v0.8.30),
immutable tag `33447e2c8b5ea9ba4db9cf365876f519d0838c79`, published
17:38:26 UTC. Exact-tag [packaging 38777742907](https://github.com/misunders2d/agentnet/actions/runs/38777742907)
passes every job. All 13 public assets match the downloaded checksums and GitHub
digests. The original-key Android APK verifies both ABIs, code 8030,
nondebuggable and 16 KiB alignment; public SHA256
`87f07eb8c5d452576d9012da78ce084236c8b4e441ba9f3f298f986189e4f831`.
Linux and bundled AppImage CLI report the exact clean tag.

Natural tagged steering keeps the exact local job attempt. Edits, reactions and
deletions return after durable local storage, with delivery retained in the
existing outbox. Topic and dismissal actions refresh the selected conversation
without waiting for the workspace overview. Large-chat opening avoids unused
preview parsing and repeated same-response reads; synthetic group JSON stays exact while SQL queries
fall from 381 to 219 and four-member control preparation removes three profile GETs.
Review/attention wording, reminder action hit areas and Ctrl/Cmd+physical 2 mention
picker controls ship in Comic and the applicable collection skins. Actual
ThinkPad end-to-end improvement remains unmeasured; the earlier Zenbook v29
metadata reads are not a v30 performance result.

Whole vet, all 12 client race selections, both UI partitions, other race packages,
Chrome IndexedDB, native Linux/macOS/Windows, desktop three-OS, container and
published-v29 mixed-version coverage are qualified using retained passes and
exact residual followups. The original full run failed and remains recorded.
Its Windows H–Z aggregate timeout left 119 suffix parents and 10 earlier parallel
parents uncompleted; two final selections cover those 129 plus the corrected
rollback fixture, passing in 102.743 s and 60.296 s at unchanged count 1 / 1800 s bounds.
Earlier serial parents returned or skipped; skips are not counted as passes.

[Gallery v2026.10.15.2](https://github.com/misunders2d/agentnet-skins/releases/tag/v2026.10.15.2),
commit `90981ccc7de8e85abef12ec3e1c83872d1e8b4ab`, publishes
Classic/Holonet/Zoom/Pulp 1.5.0 and Office 1.3.0 at the exact v30 pin. All 121 public
files, package digests, catalog and 20 previews match frozen evidence. All five
real skins passed their applicable full-run journeys. The original full skin
run failed its QA mute observation; a controlled delayed update proves the
fixed-sleep flaw, the corrected 26-tap journey passes, and the normal final
check passes 125/125 with zero skips. No single all-green original full run is
claimed. Product source/assets are identical across the later test-only pins.

The original-key runtime APK passes same-VM-boot v29→v30 warm/fresh-process cold
preservation and ordinary Back checks: identity, 200 messages, 100 outbox rows
including 3 queued envelopes, 3 encrypted files, schema 79, origin and Comic storage
remain exact. Its raw cleanup exit 1 from TIME_WAIT is retained; the final
read-only checkpoint proves the owned process and ports clear. The public
tag-built APK is separately verified, not claimed byte-identical to that runtime
build. Damaged caches remain unreadable; readable-cache recovery, absent-draft
recovery, VM-reboot persistence and physical-phone acceptance remain unqualified.

Actual Codex write 25.568 s, Claude steering 26.01 s and diagnostic OMP steering 67.905 s
pass with native sandbox/configuration/denials retained. OMP's earlier 51.45 s
failure remains recorded with cause unknown; affected-device steering acceptance
remains pending. agy headless equivalence remains
unqualified. MEL-587 remains urgent and unresolved. MEL-630 live activity and
MEL-643 guest own-agent invitation are nonblocking backlog; Projects remains
reserved for v0.9.0. [The v30 record](plans/V0_8_30.md) preserves exact evidence
and remaining limits.

Approved Hub rollout passes in 61.013 s using the exact published `33447e2c`
binary; HTTPS reports v0.8.30. Full stopped-store backup
`/opt/agentnet-revived/backups/pre-v0.8.30-9xd3p5j0` verifies 6,113 entries.
Realm, 52,314 messages, 6,106 blobs, 13 agents, 7 persons, 19 chain rows and
schema 23 remain exact before/after. Configuration, data volume and neighboring
service are unchanged; Hub restarts 0. No identities, history, grants or requests
were reset or replayed. Observed result: `.agentnet/v30/relay/deployment-result.json`.

## Previous release — v0.8.29, October 15, 2026

[Download v0.8.29](https://github.com/misunders2d/agentnet/releases/tag/v0.8.29),
immutable tag `8b6aae52b9b6cb7eaf337bbf41f0e8a78cc7d4c1`, published
14:58:44 UTC. Exact-tag [packaging38754669365](https://github.com/misunders2d/agentnet/actions/runs/38754669365)
passes on Linux, macOS, Windows and Android. All13 assets (12 packages/programs
and SHA256SUMS) match the downloaded checksums and GitHub digests. Original Android
signer, package/code, both ABIs, nondebuggable and16KiB alignment pass; the public
APK SHA256 is `d8df0180e3e7e8afa42bd1ecd2af44d0558dc645b6a3b1f39fc5718010a87975`.
Linux and bundled AppImage CLI report the exact clean tag.

The next tagged message steers active Codex, Claude, Pi or OMP work through the
ordinary composer; the extra follow-up chooser/mode/modal is removed. Actual
owned native workers consumed corrections before completion with permissions
unchanged. agy authentication refused before a turn and remains unqualified.
Exact visible device reads, result/media/reaction/link presentation, retained
move grants and erased-history coverage are repaired. The MEL-642 responsiveness
fix refreshes active chat independently of overview, avoids history work for
transient typing/presence and preserves unchanged rows. Actual WebKit/Chromium
fixture evidence is retained; no production latency/capacity guarantee is made.

[Gallery v2026.10.15.1](https://github.com/misunders2d/agentnet-skins/releases/tag/v2026.10.15.1),
commit `272342b7aa55d3292b25932fead4ff294fdbf3fa`, publishes Classic/Holonet/Zoom/Pulp1.4.0
and Office1.2.0 at the exact v29 pin. All 121 remote files match local package,
catalog and20-preview evidence. All real-skin applicable full-run suites pass;
one QA scaffold mute check failed and passed the unchanged focused journey.
Its intermittent cause is unproven; no single clean full npm-test run is invented.

All 12 client race selections, both UI partitions, other race packages, whole
vet, affected Linux/macOS/Windows and exact published-v28 mixed-version104.753s
pass with unchanged evidence retained. Final native fixture CWD correction is
test-only. The original-key df370e65 APK passes same-VM-boot v28→v29 preservation,
warm/fresh-process cold and ordinary Back checks: identity,200 messages,100
outbox rows including3 queued envelopes,3 encrypted files, schema79, origin and
Comic storage remain exact. Existing damaged-cache observations are unchanged;
readable-cache recovery, VM reboot package persistence and physical-phone tests
remain unqualified. The separately verified tag-built APK is not claimed byte-identical.

Approved Hub rollout passes61.963s using the exact published Linux binary.
Full stopped-store backup `/opt/agentnet-revived/backups/pre-v0.8.29-55_0rqjp`
verified5770 entries. Realm `4bd7c66953ccf5496fad8eadbab945bd`,49,904 messages,
5763 blobs,13 agents,7 persons,19 chain rows and schema23 are exact before/after.
HTTPS/binary report v29, restarts0; volume/configuration and neighboring service
are unchanged. The rollout now also restores the old image after a post-start
validation failure, without replacing live data. No identities/history/grants
or requests were reset or replayed.

MEL-587 remains urgent and unresolved; no WebKit packaging change or causal fix
is claimed. MEL-561 retains physical-device acceptance; MEL-617's broader agent
selection/report/Undo flow stays open despite the shipped retained-grant repair.
Projects remains reserved for0.9.0. [The v29 record](plans/V0_8_29.md) preserves
exact gates, earlier failures and limitations. Owned helper panes are dismissed;
only main worktrees/branches remain and private evidence is retained.

## Previous release — v0.8.28, October 15, 2026

[Download v0.8.28](https://github.com/misunders2d/agentnet/releases/tag/v0.8.28)
or its [signed Android APK](https://github.com/misunders2d/agentnet/releases/download/v0.8.28/AgentNet-android.apk).
Published **10:26:02 UTC**, immutable tag
`f9c8b1c38c14a7a6d743b02f67f5bf59d57fd276`. All thirteen release assets
(twelve packages/programs and SHA256SUMS) are downloaded and checksum verified.
Exact-tag packaging workflow
[38718962303](https://github.com/misunders2d/agentnet/actions/runs/38718962303)
passes for Android, Linux, macOS and Windows. The public APK SHA256 is
`1c5ee5a5c6669973a03558f8af30dedbd360885dd74686ac1d6a270e45706006`;
original single signer, two ABIs, nondebuggable and 16KiB alignment are verified.
The Linux program and extracted AppImage CLI report the exact clean tag.

[Collection v2026.10.15](https://github.com/misunders2d/agentnet-skins/releases/tag/v2026.10.15),
commit `e6f8607a651a4aa92ac257656e1b6a69125bf030`, publishes Classic, Holonet,
Zoom and Pulp 1.3.0 plus Office 1.1.0 against the exact release pin. All 120
remote package/preview files match the verified local catalog and consent digests.

The authorized existing-relay rollout passes in59.149s. Only the Hub image
changed to `agentnet-revived:v0.8.28-f9c8b1c3`, after verified full stopped-store
backup `/opt/agentnet-revived/backups/pre-v0.8.28-xf53bb2i` (5512 entries).
HTTPS and binary report v0.8.28; realm `4bd7c66953ccf5496fad8eadbab945bd`,
47,756 messages,5505 blobs,13 agents,7 persons,19 chain rows and schema23
remain exact. Configuration/data volume and the neighboring service are unchanged;
Hub restarts0. No live identity/history/grants/requests were reset or replayed.

All 12 client race selections and both UI partitions retain600s bounds; native
Linux/macOS/Windows, whole vet, exact published-v0.8.27 mixed-version57.701s
and actual IndexedDB race1.701s pass. Actual retained-DM Codex and
Codex/Claude/Pi owner journeys pass174.412s with native setup unchanged.
Native-parent delegation coverage uses synthetic child responders; Antigravity
sign-in and physical-phone/native OS acceptance are not claimed as passes.

Final original Zoom touch passes28 measured taps and21 checks, including400
signed messages, exact stored IDs/quote parents and reload persistence. Original
Holonet-derived1440/390 A/B/A also passes. Earlier full-run failures remain
recorded; unchanged collection/overlay/gallery passes are retained, without
inventing a later single full-suite pass. Holonet's stale post-lookup focus is
fixed by captured-host/generation/current-DM guards. Long-history preparation
stops only its owned fixture sender and uses ordinary native methods; this is
not a production SQLite fix.

Production source remains4727477b. Its original-key APK64f8ca69 passes scoped
chosen-cache/catalog repair and fresh-process persistence107.806s, preserving
identity,200 messages,100 outbox rows (three queued ciphertexts), three encrypted
files, origin and modes. The unrelated cache was already unreadable and the
draft absent; neither is claimed recovered. The tag-built public APK is separately
verified, not claimed byte-identical to that runtime-qualified build. No physical
phone acceptance is claimed or requested again.

The owner explicitly allowed v0.8.28 after other required checks and carried
[MEL-587](https://linear.app/mellanni/issue/MEL-587) forward as urgent next-release
work. WebKit's corrupting operation remains unproven; matching symbols identify
only the failing glyph-cache cleanup. No causal fix, GPU workaround or renderer
kill is claimed. Preserve the evidence and the owner's disposition.

The [v0.8.28 record](plans/V0_8_28.md) retains exact qualification and limitations.
Both repositories were clean/pushed at release; eleven owned worktrees and thirteen
task branches were removed. Completed v28 helper panes/processes are gone; private
worker evidence and nonancestor commits are preserved in the root's ignored archive.
Next-release work collects minor fixes/features from Linear, excludes Projects
(reserved for v0.9.0), and must keep code lean with minimal overhead.

## Linear status audit — October 14, 2026

The project had 117 open tickets. Release records, full ticket scope and relevant
comments established 26 shipped completions at the audit; their Done updates
were read back. MEL-591 was subsequently reopened by the owner, as recorded above.
The following is the historical audit list:

MEL-427, 476, 477, 478, 529, 541, 548, 571, 574, 575, 581, 584, 585, 586,
589, 591, 592, 595, 597, 600, 601, 603, 609, 611, 616 and 618.

With the newly recorded [MEL-624](https://linear.app/mellanni/issue/MEL-624),
the audit counted 92 open tickets before later additions/reopening. MEL-624 corrects the misleading “Moved selected messages
to this topic” notice when the actual destination is Main flow. Existing current
defects are [MEL-622](https://linear.app/mellanni/issue/MEL-622) (inviting an agent
with moved topic history) and [MEL-623](https://linear.app/mellanni/issue/MEL-623)
(adding people to retained legacy lists), alongside the owner blockers above.

Updated scope notes distinguish shipped portions from remaining work in
MEL-502, 583, 605, 606, 608, 610 and 617. Whole-topic cross-chat continuation,
explicit request supersession, complete native approval parity, physical-phone
notification acceptance and the reported Windows journeys remain open. Agent
organization has shipped; its full requested selection/report/link journey still
needs closure evidence. Preserve existing implementations and qualified gates.

## Previous release — v0.8.27, October 14, 2026

[Download v0.8.27](https://github.com/misunders2d/agentnet/releases/tag/v0.8.27)
or its [signed Android APK](https://github.com/misunders2d/agentnet/releases/download/v0.8.27/AgentNet-android.apk).
Published02:18:16 UTC, immutable tag93d2d642. All13 tag-built assets/checksums,
original signing key/two-ABI/nondebuggable/16KiB APK and exact warm/cold203-message
fixture preservation pass. Actual native update recognizes v27. The exact
AppImage passes playable repeat/revoked-URL downloads and genuine menu Quit.
All required source race/native/IDB coverage and mixed exactv26 pass with retained
unchanged evidence and skips kept distinct. [V0_8_27.md](plans/V0_8_27.md)
records exact runs and material limits, including unproven historical shutdown/
physical Windows causes, genuine model approval coverage and corrupt cache repair.

[Collection v2026.10.14.1](https://github.com/misunders2d/agentnet-skins/releases/tag/v2026.10.14.1),
commit6790da5, publishes all four verified1.2.0 packages with private native request
controls and unchanged permission/admission boundaries. All4 conformance and
retained rendered gates pass; final Android Classic/Pulp gallery trust/mount pass
in separate storage. The preserved test browser profile's malformed Chromium
CacheStorage remains unrepaired; its chat/identity preservation is independently
verified. Do not describe that profile's failed replacement as a pass.

Existing relay rollout completed02:28:47 UTC with a verified full stopped-store
backup `/opt/agentnet-revived/backups/pre-v0.8.27-w7yvhlft`. Data/counts, realm,
configuration and neighboring service remain; HTTPS/binary agree, restarts0.
Both main checkouts are clean/pushed at closure, with only their main branch
and primary worktree. Completed worker source/evidence is integrated/preserved,
its worktree/branch removed and owned test processes stopped. Original fixture
data remains for the cache diagnosis. No live identities, history, grants or
requests were reset or replayed.

## Previous release — v0.8.26, October 14, 2026

[Download v0.8.26](https://github.com/misunders2d/agentnet/releases/tag/v0.8.26)
or its [signed Android APK](https://github.com/misunders2d/agentnet/releases/download/v0.8.26/AgentNet-android.apk).
Published **2026-10-13 21:23:46 UTC**, immutable tag
`1727eaff1aeeb5429a8f018829d8bc4e1f263d08`. All13 tag-built assets/checksums pass.
The Android gallery correction and complete skin-usability condition are
verified. [Collection v2026.10.14](https://github.com/misunders2d/agentnet-skins/releases/tag/v2026.10.14)
is published at `5ae0d27`: visible Settings, correct Zoom chat navigation and
sticky Write through long histories/search, captured send/retry/draft behavior,
phone controls and the owner's Pulp avatar selection. Native permissions and
messaging authority are unchanged.

Fresh mixed-version PASS128.320s against exact v25; unchanged Go/race/native/IDB
coverage retained by exact tree equality. Android36 checks/lint, integrated
pinned skin suites and affected final Zoom source/browser/touch/native checks
pass. Actual original-key APK warm/cold upgrade preserves the exact203-message
fixture,3 queued sends, files, draft, identity and origin. Actual WebView latest
gallery/Pulp trust and final Zoom203-row Write/keyboard/Settings pass; native
update check recognizes v26. Physical-phone timing is not claimed.
See [V0_8_26.md](plans/V0_8_26.md) for exact gates, digests and limitations.

Approved existing-relay deployment completed **2026-10-13 21:30:51 UTC**. Verified
full stopped-store backup: `/opt/agentnet-revived/backups/pre-v0.8.26-_665yotk`.
Realm, data/counts, configuration and neighboring service are preserved; HTTPS
and binary agree, Hub restarts0. No live identities/history/grants/requests reset.
Both main checkouts are clean/pushed at closure; v26 has no extra branch/worktree.
That closure kept the then-active v27 worktree; it is now removed after v27 release.

## Previous release — v0.8.25 skins, October 13, 2026

[Download v0.8.25](https://github.com/misunders2d/agentnet/releases/tag/v0.8.25)
or the [signed Android APK](https://github.com/misunders2d/agentnet/releases/download/v0.8.25/AgentNet-android.apk).
Published **15:39:26 UTC**, immutable tag
`0660cbb389fb15de43de32ad417f15bc9b4ae069`. All thirteen tag-built assets match
GitHub digests and SHA256SUMS before and after publication. The original-key APK
installs over v0.8.24, preserving the exact 203-message fixture, three queued
sends, attachment, retained files, draft, identity and saved origin through warm
and cold starts. Its actual native update check recognizes v0.8.25. Install over
the existing app; do not uninstall or relink. Physical-phone timing is not claimed.

**Known Android gallery defect:** the APK's existing WebView interceptor blocks
the new gallery's GitHub requests. This was caught after publication and
reproduced on the actual released APK; desktop and browser galleries work.
An isolated Android-only correction compiles and passes 36 JVM tests, but a new
APK release/runtime pass is pending owner choice. The tag and assets are unchanged.

Claude handed over exact `ccb8a7f6bd3988cbf002a460f03a525452c4ec3f`; main
fast-forwarded to it. Comic remains built in; Classic and Zoom move to the
gallery. The public host contract, Comic overlay kit and verified browser-local
gallery ship together. Native harness permissions and messaging authority are
unchanged. Codex owns release qualification, publication and merged-branch /
worktree cleanup in both AgentNet and agentnet-skins. Relay deployment requires
current owner authorization; no live device or relay state is changed by tests.

The published collection `v2026.10.13`, source `6d3ee7e`, pins this exact
candidate. Its full compatibility CI passes for Classic, Holonet, Pulp and Zoom
plus standalone/overlay scaffolds. Focused gallery, native Tauri/WebKitGTK,
contract, bundle, mobile-host, vet and mixed-version checks pass. All twelve
race partitions, other/UI race and actual IndexedDB, full native platform
coverage, desktop and container gates are qualified with retained passes and
the bounded fixture follow-up at `a4741f68`. The last race partition passes
515.426 s inside its unchanged 600-second limit. Claude independently cleared
both test-only corrections. [V0_8_25.md](plans/V0_8_25.md) records exact evidence
and limits. Application source is unchanged from `ccb8a7f6`; the immutable tag
adds only the two reviewed fixture corrections and release documentation.

Both local repositories are clean on pushed main, each with only its primary
worktree and main branch. Three merged worktrees, their local branches, four
listed remote branches and Claude's listed scratch are removed. Owned release
test processes and emulator are stopped. Laptop-only leftovers were not
reachable and remain unverified; this cleanup claim covers the two local repos.
With the owner's explicit approval, the existing relay was deployed to v0.8.25
at **15:58:24 UTC**. Verified full stopped-store backup:
`/opt/agentnet-revived/backups/pre-v0.8.25-k0ca3fc8`. Realm, store counts,
configuration and neighboring service are preserved; HTTPS/running binary agree
and Hub restarts are zero. No live identities, history, grants or requests reset.

## Previous release — v0.8.24, October 13, 2026

[Download v0.8.24](https://github.com/misunders2d/agentnet/releases/tag/v0.8.24)
or the [signed Android APK](https://github.com/misunders2d/agentnet/releases/download/v0.8.24/AgentNet-android.apk).
Published **12:59:40 UTC**, immutable tag
`1c8305233c25c84badf7b5a31b31990ae7eb8865`. All thirteen assets match GitHub
digests and SHA256SUMS. The original-key APK installs over v0.8.23 and preserves
the exact 203-message fixture, three queued sends, attachment, draft, identity
and saved origin through warm and cold process starts. Native/core versions
and the actual native update check recognize v0.8.24. Install over the existing
app; do not uninstall or relink.

MEL-597, MEL-613/MEL-502, MEL-582, MEL-605, MEL-543 and MEL-603 ship alongside
MEL-614 and OMP-accepted MEL-525. Application source is frozen at `7d1dd587`;
two test-only children make offline removal and short-lease stream setup
deterministic without weakening assertions. All twelve client race partitions,
non-client/UI race, actual IndexedDB, full native Linux/macOS/Windows coverage,
desktop, container, focused rendered/native/browser checks, vet and final-source
mixed-version qualification against exact v0.8.23 pass. Original failures remain
recorded; opt-in/platform skips are not counted as executed. See
[V0_8_24.md](plans/V0_8_24.md) for exact sources, CI links, artifacts and limits.

The existing relay is deployed to v0.8.24 at **13:04:44 UTC**, preserving realm
`4bd7c66953ccf5496fad8eadbab945bd`, existing volume/configuration and neighboring
service. Full verified stopped-state backup:
`/opt/agentnet-revived/backups/pre-v0.8.24-2zu4y0z_`. Public HTTPS version and
running binary agree; zero Hub restarts. No grants, history, live requests or
client identities are reset/replayed. Physical-phone timing and previously
reported Windows user incidents are not inferred from isolated qualification.

The documentation tag's skip-CI marker suppressed its push build. A narrow
workflow-only child supplies explicit existing-tag packaging; every payload
checkout is the fixed tag, which was not moved. Codex is the sole release lead,
all other release workers are closed, and the owned test emulator is stopped.
Completed feature branches/worktrees are removed with evidence retained. Main
is clean and pushed, and is the only local branch/worktree.

## MEL-543 fullscreen chat images — integrated into v0.8.24

The reviewed implementation is merged into main. Comic opens each picture's
original object URL in a viewport-filling modal,
with Fit, 100% natural size, zoom, wheel, pinch and bounded pan. Image state is
keyed by message, attachment index and direction. Download and Use as my picture
remain available. A desktop-only action reuses the verified attachment read,
accepts only raster image bytes, and hands a private temporary copy to the OS
default app. Copies expire after one hour or are cleaned on daemon restart.

Locked Comic build/typecheck, embedded skin checksum checks and `go vet ./...`
pass. The focused UI race batch passes in 47.615s, including native attachment
opening, guarded file routes, desktop/touch viewer checks, all six existing
Comic/Classic/Zoom profile-picture journeys and text previews. The viewer checks
1440×900 and 390×844, nonsequential attachment indexes, original dimensions and
download bytes, wheel/pinch/pan, focus return and emulated Android Back, with
strict console checks. Desktop CSP is unchanged. The initial small-sheet
regression failed against the old bundle; portal measurement now follows the
stage's actual mount. Local review artifacts are under `dist/mel543/` (ignored).

The Linux OS opener was recorded, not an actual image app display. macOS and
Windows command arguments are checked; native runs and physical-phone tests
are not claimed. Integrated platform and artifact qualification is complete above; physical
image-app display is not inferred from those checks.

MEL-614 is integrated through [PR #7](https://github.com/misunders2d/agentnet/pull/7),
implementation `0fc95aab`: same-device agent questions appear once, delivered
previews settle, and new follow-ups keep the selected agent. The October 12
hold for further work is superseded by the October 13 qualification assignment;
the owner has since authorized release leadership; tagging still requires final qualification.

## Reopened MEL-525 own-invitation fix — accepted by OMP

Owner resumed this blocker alone after v0.8.23. Source is on the existing main
checkout; no extra branch, worktree or helper was created. Notifications and the
new skin remain deferred. OMP owns the I1–I4 checklist and exact-candidate review.

Isolated regressions established three causes: same-host consent ran after
network fanout; the duplicate group invitation path missed that call; stored
accept recovery selected only direct conversations, excluding group_context.
The fix records the ordinary signed decision immediately after the invitation
or share is stored, before fanout. Existing restart recovery now includes groups
and sends an exact unsent own invitation before its stored acceptance. Existing
current roster, human-role, pin, revocation and decision-race checks still govern
consent. No task or historical work is replayed.

Native and browser views expose owner-supplied consent separately from host
acceptance. Pending own invitations say joining (or enable the local agent),
never supply a second consent control/count. They remain invited while the host
is offline; active still requires its signed acceptance. Comic header, RoomPanel,
chat-list/OKs projections and the existing Classic/Zoom views are exercised.

Evidence: the pre-fix slow-fanout test failed with zero local decisions. A second
regression reproduced missed group acceptance recovery after restart. DM, group
and duplicate-pending retries now store exactly one decision before blocked
transport, survive failed fanout/reopen, and converge at the peer without a
manual accept. Focused client authority/consent tests passed under race in
114.187s; other-person native/browser approval checks passed in 3.341s. The
final focused UI race batch, including the real journey and bundle/API checks,
passed in 33.245s; go vet passed. The real linked-browser/native-host fixture records pending/active UTC
timestamps and renders its actual projected views (PASS16.773s) in Comic/Classic/Zoom at
1280/390, including offline and disabled-host states and Comic OKs. Logs and
screenshots are `/tmp/agentnet-own-invite-*`; no physical-phone run is claimed.
The fixture uses the existing short test relay session grace so its pre-link
session cannot hold initial group setup behind stale capabilities.

OMP's independent group race run exposed a defect in the fanout regression:
its any-request barrier could fire before the invitation was stored. A forced
unrelated signed version lookup reproduces that false boundary deterministically
(`fanout-boundary-before.log`, FAIL0.262s). The corrected barrier follows only
the exact InviteAgent call's context, permits unrelated traffic, and records the
blocked request. The decision-before-fanout, group/duplicate and restart checks
remain unchanged. This correction changes tests and this evidence only; the
passing linked-browser, UI and authority evidence above is retained.
The corrected regression passed five race runs (all 15 DM/group/retry cases)
in 78.212s (`fanout-boundary-race.log`). Restoring the old late-consent ordering
as a negative control fails all three cases with zero decisions before fanout
in 0.660s (`fanout-ordering-negative.log`); the application source was restored
unchanged afterward. All logs use the `/tmp/agentnet-own-invite-` prefix.

The Comic bundle and local CLI are built. This follow-up ships in qualified
v0.8.24 above, including tag-built APK in-place preservation. The isolated
installation does not establish the outcome on the owner’s physical device.
The exact ten-second delay in the owner's ThinkPad attempt remains unmeasured;
the isolated ordering/recovery defects above are proven, not a complete timing
trace of that live attempt.

## Previous release — v0.8.23, October 12, 2026 (UTC)

[Download v0.8.23](https://github.com/misunders2d/agentnet/releases/tag/v0.8.23)
or the [signed Android APK](https://github.com/misunders2d/agentnet/releases/download/v0.8.23/AgentNet-android.apk).
Published **14:05:53 UTC**, exact OMP-accepted tag
`2ce464673da720f1e245c84838f3726c2972124f`. All thirteen tag-built assets match
their GitHub digests and SHA256SUMS before and after publication. The original-key
APK passes version, dual-ABI and alignment checks and preserves the exact
203-message fixture, queued sends, attachment, draft, identity and origin across
in-place installation and warm/cold starts. Its actual native update check
recognizes published v0.8.23. Install over the existing app; do not uninstall
or relink. See [V0_8_23.md](plans/V0_8_23.md) for scope and qualification evidence.

The owner has superseded old D3 limits: every current verified own human device
may invite/question/task any own agent without a second AgentNet approval;
native harness permissions and current key/roster/revocation checks remain.
OMP accepted all F1–F6/B1–B20 and the bounded completed-child-output correction.
Full native client suites and affected final-source checks pass on
Linux/macOS/Windows. Composed race coverage includes exact timeout tails and
all five previously paused parallel tests; no timeout was increased. Other
packages, UI, desktop and actual IndexedDB evidence are retained. The earlier
mixed-version pass predated the final output correction and did not close that
final-source gate before publication. OMP subsequently ran the exact v0.8.23
tag source against v0.8.22: PASS in 56.278s, with no skip. This was a post-publication
evidence correction; the immutable release was not rebuilt or changed.
Physical-phone delivery and universal third-party MCP parity are not claimed.

Release work is on pushed main. The merged implementation branch was removed
locally and remotely; main is the only branch and the root is the sole worktree.
No live history/grant/replay mutation or v0.8.23 relay deployment was performed.
The last verified relay deployment remains v0.8.22 below.

## Previous release — v0.8.22, October 11, 2026 (UTC)

[Download v0.8.22](https://github.com/misunders2d/agentnet/releases/tag/v0.8.22).
Published **16:41:57 UTC**, exact qualified tag
`375ba6b1b9052bed82660456a8983070044f026d`. All thirteen assets match their
GitHub digests and SHA256SUMS. The signed APK passes an in-place upgrade and
warm/cold preservation of the exact 203-message fixture, queued sends,
attachment, draft, identity and origin. Install over the existing Android app;
do not uninstall or relink.

MEL-602 fixes Android dead connections after resume, network changes and
timeouts, and exposes saved-send recovery inside phone chats. Final Windows
qualification also found and fixed a device-link refusal/expiry race without
weakening revocation checks. Composed race gates, native Linux/macOS/Windows,
real mixed-version delivery, container and rendered checks pass. The v0.8.21
draft remains unpublished and explicitly superseded; its tag is unchanged.
See [V0_8_22.md](plans/V0_8_22.md) for exact evidence and release hashes.

The existing relay runs `agentnet-revived:v0.8.22-375ba6b1`, verified
**16:43:10 UTC**, with the original realm, volume, loopback binding and neighbor
unchanged. All fifteen served asset hashes match. The stopped-state backup at
`/opt/agentnet-revived/backups/pre-v0.8.22-mbESNWbx` passes isolated readback:
12 agents, 20,414 messages, 479 attachments and three profile pictures. The
MEL-601 picture-restore allowlist workaround and MEL-551 cache-header follow-up
remain as documented below; neither is claimed fixed by this release.

The owner's read-only Bezos-to-phone trace measured about 69 seconds for one
exact question/reply: 2 seconds before worker claim, 66 seconds in Pi execution
and answer preparation, and 1 second from answer creation to phone receipt.
Logs do not separate model/tool time or prove the phone's render time. MEL-563
retains that investigation; physical owner-phone latency and wider mobile
history cases remain open. No live request was replayed or permission changed.

Release work is merged into main. The completed v0.8.21/v0.8.22 fix branches
were removed after ancestry checks; immutable tags remain. The root is the sole
worktree. Its remaining audience-precheck patch was subsequently preserved at
`archive/audience-prechecks-a13f3edd`; the obsolete branch was removed. The later
v0.8.23 implementation branch has also been merged and removed.

## Previous release — v0.8.20, October 11, 2026 (UTC)

[Download v0.8.20](https://github.com/misunders2d/agentnet/releases/tag/v0.8.20).
Published **14:27:24 UTC**, tag `123de827a760f6726d749e7decba1074d7ea2f28`,
above qualified application source `23de6ae0`. All thirteen assets and checksum
entries are verified; the signed Android preview is included. In-place owned
emulator upgrade and cold start preserve the exact 203-message fixture, queued
sends, attachment, draft and identity. Native update check recognizes v0.8.20.

Own verified human-device questions need no redundant approval. A read-only
post-update check confirms Zenbook's desktop backend and daemon on the exact tag
and the owner's originally held battery question answered once. No manual
approval, replay, live grant change or manual desktop restart was performed.

This release also handles permanent recipient removal, retains ordinary content
accepted before sender removal, clears obsolete removed-host actions, prevents
unrelated outdated readers from vetoing agent invitations, keeps collective tags
compact, moves passive sync notices to Technical details, repairs duplicate
signed-dismissal history and clears a remote running-card completion race.
Source gates use documented composed race/native/mixed-version/container and
rendered evidence; no opt-in/platform skip is counted as execution. See
[V0_8_20.md](plans/V0_8_20.md) for exact tests, hashes and remaining limits.

The existing relay runs `agentnet-revived:v0.8.20-123de827`, started **14:32:12 UTC**,
with the original realm, volume, loopback port and neighboring service unchanged.
All fifteen served assets match the release. Full stopped-state backup:
`/opt/agentnet-revived/backups/pre-v0.8.20-BoJ5AMiw`. Its readback preserves
12 agents, 20,153 messages, 443 attachments and three profile pictures.

**Remaining:** MEL-601 tracks the pre-existing restore-command allowlist missing
profile pictures. The complete backup is safe; deployment used an independently
reviewed private readback with strict picture hashes plus unchanged native core
restore/blob checks. MEL-551 retains the public loader cache-header follow-up.
MEL-546/558 stay open for actual physical-phone latency and broad history recovery;
MEL-525/580 keep their wider unresolved cases. Do not claim those complete from
the exact own-question and running-report regressions.

Local branch cleanup preserved real unmerged work on `next/audience-prechecks`.
The root remains the sole registered worktree; 24 earlier obsolete branches have
a recovery bundle in `.git/cleanup-backups/20261011T102146Z.bundle`. The merged
v0.8.20 fix branch was removed locally and remotely after ancestry verification;
its commits remain on main and the immutable release tag.

## Handoff to Claude — completed in v0.8.17

The October 10 mobile handoff ([HANDOFF_CLAUDE_MOBILE.md](HANDOFF_CLAUDE_MOBILE.md))
was taken over by Claude and shipped as v0.8.17 below.

## Previous release — v0.8.19, October 11, 2026 (UTC)

[Download v0.8.19](https://github.com/misunders2d/agentnet/releases/tag/v0.8.19).
Published **08:33:39 UTC**, tag `2a71b98d35ba8157e7c06f286bd556f40ee40a8d`,
above qualified application source `c50bb371`. Android is integrated into main
and every tagged release: the original signed preview APK is one of thirteen
verified release assets, covered by SHA256SUMS. Its native update controls work;
old previews need one manual in-place installation without uninstalling/relinking.
MEL-594 corrects copied follow-up questions/tasks and existing saved views that
incorrectly appeared incoming. A lost final review wake is also fixed.

All composed source gates, exact remaining client race selection (536.773s),
focused native Linux/macOS/Windows and Android CGo checks pass. All six packaging
jobs passed. The tag-built APK preserved all 203 fixture messages and existing
identity/data; its real native Check for updates recognizes published v0.8.19.
[The release record](plans/V0_8_19.md) contains exact hashes, tests and limitations.

Existing relay `agentnet-revived:v0.8.19-2a71b98d` started **08:34:29 UTC**, verified
**08:37:03 UTC** after a stopped-state backup. Original realm, volume, port and
neighbor remain unchanged; all twelve browser hashes match. The verifier's
loader.js no-cache assertion failed on a public `max-age=14400` header with the
correct bytes; read-only completion checks passed. That cache-policy follow-up
is recorded in MEL-551. No client/grant/task/session was manually changed.
MEL-546/558 remain open for the owner's physical-phone outcomes.

Relay operator access uses the existing `contabo-server` SSH alias over the
authorized Tailscale route. Run `ssh -o BatchMode=yes -o StrictHostKeyChecking=yes
contabo-server`; the separate public `contabo` alias and its Atlantic key do not
provide this access. Host execution is required when a sandbox hides local DNS
or the Tailscale socket; no credential reset is needed. The existing target is
`agentnet-revived-hub`, Compose service `hub` in
`/opt/agentnet-revived/compose.yaml`. Preserve its original named volume,
loopback binding, realm and neighboring `telegram-bot-api-local` container.
The v0.8.20 deployment scripts and complete stopped-state backups remain private
on the existing server. Do not rerun the upgrade script: its v0.8.19 preflight
is intentionally no longer true. See the current release record above.

## Previous release — v0.8.18, October 10, 2026 (UTC)

[Download v0.8.18](https://github.com/misunders2d/agentnet/releases/tag/v0.8.18).
Published at **21:29:14 UTC** from tag
`35ce9190ae52b4c23344e61cf4d914d11b392b8f`, a documentation-only record above
qualified application source `484db3e7bb82fc4e6d3a34c3b8e25b845296ea02`.
All five [packaging jobs](https://github.com/misunders2d/agentnet/actions/runs/38087201130)
passed, including native shell checks and Linux AppImage replacement/restart.
All 12 asset digests/sizes and 11 SHA256SUMS entries matched before and after
publication. Standalone and bundled Linux programs report the exact clean tag.
Linux amd64 SHA256:
`b32d5adc79af18fb84ec82fd555bc2f9a0a9377e51ae4ca59576a2c55c941160`.

Linked-device bootstrap now uses bounded encrypted archives over the existing
blob service, with newest-first background import and independent live delivery.
Imported history stays cold when forwarded to a third device; proof and receipt
recovery resume durably. Existing signatures, current roster/admission checks,
original IDs and inert historical tasks remain intact. No reset or relink is
needed. The full contract, failures and exact composed evidence are in
[V0_8_18.md](plans/V0_8_18.md). Claude independently cleared the archive fixes;
GPT-6.1-sol helpers reviewed the final probes, fixtures and release procedure.

All twelve integrated client race partitions and both UI race partitions pass,
with retained unchanged nonclient/native/container evidence and actual Chromium
storage checks. Seven final affected cases each pass three repetitions on
Linux, macOS and Windows (38086700142). Final archive/authority races pass;
the real mixed-version gate passes against v0.8.17 (38086699221, 104.172s).
Initial failed runs and opt-in/platform skips remain recorded, not relabeled as
passes. No deadline was raised. The documentation-only main merge triggered a
redundant full run, 38087199874, canceled in favor of these completed gates.

The existing Contabo relay runs `agentnet-revived:v0.8.18-35ce9190`, image
`sha256:241fc6ac780b955eb535b37ccd370460b7b19183ec88106f889080e7640dc246`,
started **21:29:43 UTC**, verified **21:29:46 UTC**. Stopped-state backup:
`/opt/agentnet-revived/backups/pre-v0.8.18-5u88NF7G`, SHA256
`18965055d483027488827015bd34e313ceaaa72e219cacde3021d0ccc4d7716d`.
Normal HTTPS from server and Zenbook confirms the original realm and all nine
exact released browser assets with no-cache headers. Original volume, loopback
port and neighboring service remain unchanged; zero restarts. One transient
502 during startup recovered within the bounded health retry. Deployment
changed only the relay; no client, grant, queue or desktop session was manually
changed. The existing latest-only release/grace policy now follows v0.8.18.

**Native Android preview:** separate branch `feat/native-android`, qualified
code merge `179f8a8d`, documentation tip `9b291d80`. Local artifact:
`dist/android-preview/AgentNet-v0.8.18-android-preview.apk`, SHA256
`68d4b5446729ff424df11800603bba2fe8a63f5d94416b4c57d96ed343c98190`.
Eighteen core race tests, 28 Android tests, lint and both ABI/16KiB packaging
checks pass; the existing signing certificate is preserved. In-place x86_64
emulator upgrade and cold start preserve all 203 exact messages, queued sends,
attachment, draft, identity and origin. Native camera opening/cancellation
passes; earlier denial fallback evidence remains valid. Optical QR decoding,
physical arm64 execution and owner-phone timing remain unverified. The owned
emulator is stopped. Android source remains separate and is not a Play release.

**Next verification:** keep the existing identities and update clients normally;
reload the browser phone or install the matching native preview in place.
Keep a source online for retained history/files. Measure actual phone startup,
foreground/background receive, fresh reply timing during catch-up and CPU.
MEL-546/558 remain open until those user-visible outcomes are confirmed.

## Previous release — v0.8.17, October 10, 2026 (UTC)

[Download v0.8.17](https://github.com/misunders2d/agentnet/releases/tag/v0.8.17).
Published at **16:37:32 UTC** from tag `4d6557ab96dbeb7ee0934e1872031e14f3ff4278`.
All five [packaging jobs](https://github.com/misunders2d/agentnet/actions/runs/38067699593)
passed; all 12 asset digests and 11 SHA256SUMS entries matched before and after
publication; the standalone and AppImage-bundled Linux programs report the exact
clean tag. Linux amd64 SHA256 `fd4c43f610083cf9fb8a7776973583cd72813a0e8206a3f2cb2472bcc90b2b15`.

The existing Contabo relay runs `agentnet-revived:v0.8.17-4d6557ab` (image
`sha256:62441c164ffa171b74b370983faa8eb1789ef51fdcb56ec3cc58e88b7086a3d1`), started
**16:38:03 UTC**, verified 16:38:07 UTC after a verified stopped-state backup
`/opt/agentnet-revived/backups/pre-v0.8.17-S6r7ahhN` (SHA256
`530a2cd0ad3765ab9eeae8e36f495aba2becf292597f84d4ed5e99a79680b27f`): unchanged
realm, volume, loopback port and neighbouring service; zero restarts; served
engine (stamped with the build) and device, history, workspace and Comic assets
match exact hashes. The relay now recommends v0.8.17 automatically.

**Latest-only is live:** devices on v0.8.16 or older are suspended 30 minutes
after the relay update until updated by hand (one time; from v0.8.17 devices
update themselves). Scope, evidence and limits: [V0_8_17.md](plans/V0_8_17.md).
No physical-phone result is claimed; MEL-546/558 stay open until the owner's
phone confirms. Next: agent model streamlining ([AGENT_MODEL.md](plans/AGENT_MODEL.md))
and native apps (Codex branch `feat/native-android`, not merged).

## Previous release — v0.8.16, October 10, 2026 (UTC)

[Download v0.8.16](https://github.com/misunders2d/agentnet/releases/tag/v0.8.16).
Published at **00:37:52 UTC** from
`45e38feea7b7e7ae9454247b2fdda28b362ceea6`, a documentation-only record above
qualified application source `14d214dd384dc453de0113ee122de6aa22cce592`.
All five final [packaging jobs](https://github.com/misunders2d/agentnet/actions/runs/38009283074)
passed, including native shell checks and real Linux AppImage replacement/restart.
All 12 asset digests and 11 manifest entries matched before and after publication.
Standalone and bundled Linux commands report the exact clean tag; GitHub latest
is v0.8.16.

Browser receive recovery no longer waits on unrelated proof/file lookups in the
foreground, retains wakes arriving during recovery, drains responsive pages and
preserves an original message's first receive time. Saved chats mount before
additional workspaces reconnect. Overview reads avoid unrelated ciphertext, and
exact verified answers no longer retain a contradictory Sending clock. Encryption,
current authority, historical timestamps and independent delivery receipts remain
intact. No old work reruns. The exact architectural diagnosis, failed-before
checks, independent GPT-6.1-sol reviews and composed native/race/browser evidence
are in [V0_8_16.md](plans/V0_8_16.md).

The existing Contabo relay is on `agentnet-revived:v0.8.16-45e38fee`, started at
**00:38:22.866 UTC**, finally verified at **00:39:14 UTC**. Verified stopped-state
backup: `/opt/agentnet-revived/backups/pre-v0.8.16-4PzbVrGb`. Normal HTTPS from
server and laptop confirms the original realm, exact released engine/bootstrap/
history/workspace/Comic assets and no-cache headers. The original data volume and
neighboring service are unchanged; zero OOM events or restarts. Only the existing
relay was deployed; no installed client, live grant or desktop session changed.

**Next verification:** update computers through their app/CLI controls, then
reload linked phones. Keep a source online for retained history/files; no reset,
relink or resend is required. Actual owner-phone first-message/reply timing,
catch-up, send-state convergence and CPU remain unverified. Keep MEL-546/558 open
until this is measured; do not treat successful automated checks as physical-phone
confirmation. Interactive Windows/macOS installation remains unverified, and
installers remain unsigned. No additional feature batch is assigned here.

## Previous release — v0.8.15, October 9, 2026 (UTC)

[Download v0.8.15](https://github.com/misunders2d/agentnet/releases/tag/v0.8.15).
Published at **23:21:55 UTC** from
`7b26d30ca320d25b791c13a2aa40839c2562d909`, a documentation-only record above
qualified application source `ceb8d0c0b4446c51c3c948252430310d3048d73a`.
All five final [packaging jobs](https://github.com/misunders2d/agentnet/actions/runs/38003220556)
passed, including native shell checks and actual Linux AppImage replacement/restart.
All 12 asset sizes/GitHub digests and all 11 SHA256SUMS entries matched before
and after publication. Standalone and bundled Linux commands report the exact
clean tagged revision. GitHub latest is v0.8.15.

The existing Contabo relay was verified at **23:22:23 UTC**, with container
start **23:22:22.343 UTC**, on image `agentnet-revived:v0.8.15-7b26d30c`.
The verified stopped-state backup is
`/opt/agentnet-revived/backups/pre-v0.8.15-qSEG3Kax`. Normal HTTPS checks from
server and laptop passed with the original realm and data volume. Both also
verified the exact released browser engine, SHA256
`cd76e194b19be65f8b88ab94e3c4d6a0969cbf28830097fef5e9c4ada7e51be9`,
served with `Cache-Control: no-cache`. The neighboring service is unchanged;
zero OOM events or restarts. Deployment changed only the existing relay.
Installed clients, grants and open desktop sessions were not changed by Codex.

This release repairs attached-app restart readiness, incorrectly attributed
signed participation history, cross-device reply correlation, delayed completion
statuses and affected retained records. Browser recovery durably retains exact
encrypted input while a missing-key lookup is unavailable so later messages can
proceed. Current keys, signatures, membership, native permissions and encryption
remain enforced; old tasks are not rerun. All six assigned features shipped:
steering/follow-ups, selected-message topic moves, assigning a message to an own
agent, reviewed topic/history sharing, Antigravity support and read-only model
reporting. See [V0_8_15.md](plans/V0_8_15.md) and [CHANGELOG](../CHANGELOG.md).

Qualification combines the final [client/UI race run](https://github.com/misunders2d/agentnet/actions/runs/38002045084)
(1,011 client and 331 UI assignments) and [affected native checks](https://github.com/misunders2d/agentnet/actions/runs/38002048457)
on Linux/macOS/Windows with retained unchanged broad platform, container and
other-package evidence. Earlier failures and corrections remain in the checklist.
No deadline increased. Shell-dependent Windows and opt-in skips are not claimed
as executed. Real IndexedDB and signed multi-device journeys passed; physical
phone catch-up, post-update CPU and interactive platform installation remain
unverified. Installers remain unsigned.

**Historical next phase: v0.8.16 mobile responsiveness and sync, now published above.**
Follow [V0_8_16.md](plans/V0_8_16.md) for reproduced blockers, ownership and gates.
Update source computers and receiving clients through the existing app/CLI
controls, then reload linked phones; keep a source online for history/files.
No reset or relinking is needed. Measure first useful message, fresh reply and
send-state convergence. Investigate remaining known-key proof/file lookup stalls
and Sending-after-answer projections without claiming the owner's exact delay
is already attributed or physically resolved. Preserve live sessions and data.

## Previous release — v0.8.14, October 9, 2026 (UTC)

[Download v0.8.14](https://github.com/misunders2d/agentnet/releases/tag/v0.8.14).
Published at **19:34:43 UTC** from
`760e945a28c38461c74d84c7d4c9610464573dea`. Product code is unchanged from
`cde2cba6`; final test/workflow corrections were qualified at `36260adb`.
All five final [packaging jobs](https://github.com/misunders2d/agentnet/actions/runs/37980178645)
passed. All 12 asset digests and all 11 SHA256SUMS entries matched. Standalone
and bundled Linux commands report the exact clean tagged revision.

The [release checklist](plans/V0_8_14.md) records composed source qualification:
retained native Linux/macOS and Windows package results, all 965 Linux client
race assignments, other-package race/browser/desktop/container checks, exact
Windows controls/governance, and disjoint Windows client
[A–G](https://github.com/misunders2d/agentnet/actions/runs/37978551047)
(**655.004 s**) and [H–Z](https://github.com/misunders2d/agentnet/actions/runs/37978560159)
(**424.799 s**). The Windows list has 945 testing.T declarations, excluding
TestMain (387 + 558); it is separate from the Linux list. Initial full runs were
not all green. No deadline increased. Four shell-stub history scenarios execute
on Linux/macOS and skip Windows; a green Windows job does not mean they ran.

The existing Contabo relay was verified at **19:35:17 UTC**, with container
start **19:35:15.674 UTC**, on image `agentnet-revived:v0.8.14-760e945a`.
The verified stopped-state backup is
`/opt/agentnet-revived/backups/pre-v0.8.14-dx443TBQ`. Normal HTTPS checks from
server and laptop passed with the original realm and data volume. The neighboring
service is unchanged; zero OOM events or restarts. Deployment changed only the
existing relay, with no installed-client mutations by Codex.

**Historical post-update report — source repair shipped in v0.8.15.** After
publication, the owner updated Zenbook himself and reported
“Could not connect 127.0.0.1: Connection refused.” Read-only inspection confirms the app/launchers use the permanent application
data path, not Downloads. Both running backends subsequently reported the exact
clean v0.8.14 tag; update activation is running and authenticated local Overview
returns200/v0.8.14. The shell can retain a failed page during attached-daemon
restart: Go does not wait for UI readiness after lock reacquisition, and Rust
suppresses a same-URL page event. Both source gaps now have failing-before and
passing-after regressions; six Go tests also pass under race. Root reviewed
the changes. Final Tauri builds and Linux replacement/restart passed for v0.8.15; physical recovery remains unverified;
tray Quit/reopen was advised, but recovery is not user-confirmed. This repair is included in v0.8.15. A separate
new report says the phone on v0.8.13 shows “Sending” for 15 minutes; its exact
cause is unverified. v0.8.14 fixes confirmed sync/queue blockers, but no exact
fix or physical convergence is claimed for this report. Preserve live sessions,
identity, data and native permissions; no reset, relink or task replay.

Physical phone convergence and actual post-fix ThinkPad CPU remain unverified.
The shutdown abort has no attributed fix. The owner explicitly made MEL-590's
historical Mac installation report nonblocking because the app is already
installed. Absent Developer ID signing/notarization is a possible barrier, not
an established cause or fix. Installers remain unsigned.

**Historical v0.8.15 preparation:** the post-update repair, evening sync
blockers and six-feature batch are now published as recorded above. Detailed
failed-before checks, corrections, independent reviews and retained evidence
remain in [V0_8_15.md](plans/V0_8_15.md). Physical phone confirmation remains
open and leads the dedicated mobile phase.

## Previous release — v0.8.13, October 9, 2026 (UTC)

[Download v0.8.13](https://github.com/misunders2d/agentnet/releases/tag/v0.8.13).
Published at **15:23:08 UTC** from
`ee420e63087bdc224d07bdd2f163de13d27c5207`, a documentation-only release record
above the qualified application and corrected tests. All five final
[packaging jobs](https://github.com/misunders2d/agentnet/actions/runs/37949926805)
passed, including native shell tests on all three systems and Linux AppImage
replacement/restart. All 12 downloaded asset sizes/GitHub digests and all 11
SHA256SUMS entries matched; the published assets retain those exact digests.
Standalone and bundled Linux commands report the exact clean tagged revision.

The existing Contabo relay upgraded at **15:24:52 UTC**, after a verified
stopped-state backup. Its running binary and normal HTTPS from both server and
laptop report v0.8.13 on the original realm and data volume. Zero restarts/OOM
events; the neighboring service retains its original start time. At publication,
GitHub latest was v0.8.13. No installed client, live client grant or desktop session changed.

### v0.8.13 scope and qualification

Branch `release/v0.8.13`, starting at `7e0ea2ef`, contains the performance-first
bug fixes tracked in [the release checklist](plans/V0_8_13.md). The owner
deferred ongoing topic-only access and proposal editing
(MEL-582/584) to the following release; topic merging remains backlog.

The owner explicitly confirmed **Use native permissions unchanged** (MEL-504),
superseding earlier question-specific restrictions. Presets, room transport,
background CLI routes and product guidance now retain each owner's native
setup. Existing request acceptance, grants, exact receiver bindings, signed
membership, encryption and output checks remain enforced; native requests for
approval are reported as needing attention, never automatically granted.

Implemented repairs include indexed history selection, bounded browser recovery,
long-timeline typing, reciprocal exact agent questions, one visible multi-target
send, compact stopped cards, terminal Pending projection, old Main topic controls,
human guest invitations in Comic OKs and safe Markdown attachment previews.
Focused tests and comparative synthetic measurements are recorded in the
checklist. Combined source qualification is complete: the full run at `7269ac32`
([37946430562](https://github.com/misunders2d/agentnet/actions/runs/37946430562))
and focused correction run at `706df9cf`
([37948969712](https://github.com/misunders2d/agentnet/actions/runs/37948969712))
cover native Linux/macOS/Windows, all client and other-package race tests,
real IndexedDB, all desktop builds/shell checks, Linux AppImage replacement and
restart, and the container journey. The first full run was not clean: obsolete
fixtures, macOS path normalization, a cleanup-observation race and unlinked-owner
prompt wording required the bounded corrections documented in the checklist.
All affected cases pass on all three systems, with local focused race and vet;
unchanged passing evidence is retained. No full suite or timeout was increased.
Final tag-stamped packaging, downloaded assets and publication passed as above.
The redundant main-push full run was cancelled after confirming the release
record changed only documentation; final tag packaging completed normally.

No installed clients, live client databases, grants or desktop sessions were
changed. Physical phone convergence and ThinkPad's reported sustained busy
renderer CPU remain unverified; the synthetic native profile did not reproduce
that load. Deployment changed the existing relay only.

**Historical v0.8.13 owner restart boundary:** after publishing v0.8.13 and
verifying the relay, save this handoff and pause for the owner's update/restart. Do not start v0.8.14
until explicitly resumed. Its immediate issues and today's bug scope are recorded
in [the checklist](plans/V0_8_13.md#owner-restart-boundary-and-v0814-scope), including
all own-device direct chats (MEL-569), the separate invitation-sync queue blocker,
physical catch-up/quarantine, exact unresolved needs-human topics, own-agent
consent, bounded inbox output and remote-agent labels. Topic-only ongoing access
and editable proposals remain next-release features. No old task is replayed.

## Previous release — v0.8.12, October 9, 2026 (UTC)

### Published v0.8.12

[Download v0.8.12](https://github.com/misunders2d/agentnet/releases/tag/v0.8.12).
Published at **12:04:00 UTC** from
`ba49514927d082bb0b7de46b9ceca1f934c364e4`, a documentation-only release record
above the qualified application and corrected tests. All five final
[packaging jobs](https://github.com/misunders2d/agentnet/actions/runs/37926597371)
passed, including native shell tests on all three systems and actual Linux
AppImage replacement/restart with durable completion at v0.8.12. All 12 downloaded
asset sizes/GitHub digests and all 11 SHA256SUMS entries matched. Standalone and
bundled Linux commands both report the exact clean tagged revision.

The existing Contabo relay upgraded at **12:06:03 UTC**, after a verified
stopped-state backup. Its running binary and normal HTTPS from both server and
laptop report v0.8.12 on the original realm and volume; `teams2` is advertised.
Zero restarts/OOM events; the neighboring service is unchanged. GitHub latest
is v0.8.12. No installed client, live client grant or desktop session was changed.

Update source computers through the existing app/CLI controls, then refresh
linked phones. The inspected source laptop was still running v0.8.10 during
qualification; refreshing its phone does not update that producer. Actual
physical-phone history convergence remains unverified.

### v0.8.12 scope and qualification

The owner authorized implementation, integration, qualification, publication and
upgrade of the existing relay. Branch `release/v0.8.12` integrates ThinkPad's
MEL-502 collective tags (`4fc19719`, applied as `fec2b046`) and the bounded fixes
in the [release checklist](plans/V0_8_12.md). The direct Linear sweep records
[all 79 open issue dispositions](plans/V0_8_12_ISSUES.md), including unresolved
physical journeys and explicitly deferred features. Earlier notification,
compact approval and concurrency branches are already in v0.8.11; they were not
applied again.

Implemented: exact current-chat collective recipients with independent retries;
Comic own-human task permission through existing verified-person grants; exact
pending-request navigation; prominent available-version heading and Update;
clearer default/local agent labels and group invitation wording. Independent
native device trust stays separate and now displays inactive after a pinned-key
replacement. No authority, native sandbox or automatic replay policy changed.

For MEL-580, read-only retained metadata showed an unmatched task: later final
replies belonged to other requests, and ordinary reply messages did not complete
it. The new list exposes exact contributing requests and their existing actions.
It does not claim to repair an unproven stale state or silently close old work.
Shared vectors and a reopened synthetic history store verify late exact replies
clear the derived pending list without execution-state mutations.

Focused native, browser, authority/race, desktop/narrow rendered checks and
repository-wide vet pass; detailed evidence is in the checklist. Root inspected
the affected screenshots and reviewed the merged source.

The full integrated run at `ea1b51e1962fb1ecf6a93ad5fa6c96026275f5e9`
([37923678631](https://github.com/misunders2d/agentnet/actions/runs/37923678631))
completed with three test-fixture failures: Classic and Zoom standalone checks
omitted the new shared tag helper's source path, and an existing own-device
removal test issued a second independent removal before its device had received
the first verified roster change. The latter correctly hit the stale-roster
refusal; it reproduced in 6 of 20 focused race runs. The test now waits for that
exact roster, preserving the refusal and pending-task demotion assertions, and
passes all 20 repetitions (51.066s). Production code did not change.

Corrections at `bfa6f896fd54fc93a9aded3945d57fc0b4c30973` passed the affected
native tests on Linux, macOS and Windows, with repository-wide vet, in
[37926269863](https://github.com/misunders2d/agentnet/actions/runs/37926269863).
All unaffected results from the full run remain valid: native packages and real
process journeys, all other client race tests, other package race tests, desktop
builds/native shell tests and the container journey. The corrected standalone
packages pass race locally (2.559s/2.604s); the actual Chromium IndexedDB gate,
skipped after the original fixture failure, also passes under race (1.829s).
No timeout was raised and no full suite was repeated. The release-record commit
changes documentation only from this corrected candidate. Final tag-stamped
packaging and downloaded-asset checks passed as recorded above. The redundant
main-push full run was cancelled after verifying that the release-record commit
changed documentation only; the required tag packaging completed normally.

## Previous release — v0.8.11, October 9, 2026 (UTC)

### Published v0.8.11

[Download v0.8.11](https://github.com/misunders2d/agentnet/releases/tag/v0.8.11).
Published at **10:50:40 UTC** from
`0209d7f1790b85ba817d3e3842206c82105e5e31`. This release-record commit changes
only documentation from the final qualified application source `3c880b65`.
All five [release packaging jobs](https://github.com/misunders2d/agentnet/actions/runs/37919244927)
passed, including native shell checks and the final Linux AppImage replacement,
restart and stable-install journey. All 12 downloaded asset sizes/digests and all
11 SHA256SUMS entries matched; standalone and bundled Linux CLI report the exact
clean released revision.

The existing Contabo relay upgraded at **10:51:31 UTC**, after a verified
stopped-state backup. Its running binary and normal HTTPS from both server and
laptop report v0.8.11; the original realm and data volume remain unchanged.
Zero restarts/OOM events; the neighboring service retains its original start
time. No installed desktop client or live client data was changed. GitHub's latest
release is v0.8.11. Update source laptops through their existing app/CLI controls
and refresh linked phones; source devices must be online to provide retained
history. Actual physical-phone convergence is still unverified and must not be
claimed from producer preparation or automated tests.

### v0.8.11 scope and verification

The owner requires the remaining mobile history and Held back failures in this
release, together with the integrated unread and reaction fixes. All verified
own human devices represent one person: histories and read state must converge,
including offline and reordered arrivals. Recent history should become useful
first, with older pages continuing in the background. Reuse the existing signed,
encrypted delivery, durable outbox, exact logical identities and push upkeep.
Telegram's [descending history pages](https://core.telegram.org/method/messages.getHistory)
and [saved update/gap recovery](https://core.telegram.org/api/updates) are behavior
references, not a change to AgentNet's trust or storage model.

Integrated changes: incoming-only native topic unread projection; ordinary
held-person-turn resolution parity and truthful dismissal failures; frequent
reaction choices and stable human-count chip ordering. Proof-pending notices
use the existing Archive action while retaining ciphertext and automatic recovery;
a changed safety reason resurfaces. Long raw-link compaction already shipped in
v0.8.9; existing rendered and parser regressions remain valid.

Outgoing invitations have an inert encrypted own-human status mirror, separate
from executable local intents, with monotonic versions, exact current-human/key
checks and explicit `own2` compatibility. Native focused race passed 8.695 s;
17 browser checks passed in Node and real IndexedDB. Independent review found a
post-capability-lookup authority race; its before failure and after regression
close that gap. Mirrored pending invitations render in all three skins at both
widths; the integrated fixture passed 7.425 s.

Native and browser catch-up now discover missing jobs, send recent pages first,
resume older pages and independently consume late accepted arrivals. Durable
exact-copy ledgers and bounded deferred references preserve retries without a
polling loop. Missing context in one chat does not block another chat. Original
snapshot cursors remain intact. Native focused race passed 104.473 s; browser
vectors passed 661 checks each in Node and real IndexedDB before the final
historical-witness merge. A real linked-browser journey also reproduced a stream
cancellation hang in v0.8.10; the existing reconnect path now resumes it.

Historical agent traffic whose host left and rejoined uses a retained original
signed membership witness. It is carried only as encrypted inert history, never
installed as current membership, grants or runnable work. Original signed
commits/rosters, exact admissions, present own-human authority, pins and file
hashes remain mandatory. Missing original ciphertext remains deferred. Focused
native race passed 54.003 s and browser race 15.156 s; independent merged-source
review found no remaining authority issue. A verified witness can satisfy its
exact predecessor dependency without synthesizing an inbox or live event row.

An offline private-copy preflight caught source projection loss of topic/human
metadata and folded edits. Own sync now reuses a complete immutable source reader;
selected excerpts retain their existing signed hashes. Original attachment
recovery has matching own-human/admission/pin gates; its focused race passed
16.599 s. Missing reply ancestry does not block a separately verified reply;
exact control references and signed event dependencies still wait.

The same preflight exposed an unused task key belonging to a removed phone.
Historical validation now uses its exact original signed author roster/admission,
without restoring any current device membership or execution right. The natural
regression failed before (3.118 s), passed after (4.899 s), and the combined
native focused race passed 82.244 s. Browser counterpart passed 710 signed Node
checks and 710 real IndexedDB checks (60.635 s); independent review found no
live-authority expansion. All three final interface builds/integrity checks pass;
progress stays unfinished for deferred work and distinguishes queued history
from delivered history.

Historical lifecycle records transported through a since-removed own human phone
now reuse the verified original human roster and exact counted signed dismissal.
Captured-consent mismatches retry only inert history against its original witness;
live admission remains unchanged. The two natural native regressions failed
before and passed under race in 36.299 s; vet passed. Browser verification passed
731 signed checks in Node (21.457 s) and actual IndexedDB (43.061 s). Independent
source review found no live authority expansion.

The final fresh offline private-copy preflight passes in 6.333 s: the original
blocked message carries its verified witness and bounded catch-up completes
without deferred records. This proves producer preparation, not phone delivery.
All HTTP attempts were intercepted and refused before network access; no live
data or process was changed. Both private database/key copies and the temporary
diagnostic test have been removed. Detailed aggregate evidence remains local.

The owner's newly reported topic-name divergence was a separate local-only
preference path in both native and browser clients. Own-human title/reset sync
now uses exact topic scope, durable causal revisions and the existing encrypted
own-device transport. Migration preserves saved titles; explicit edits outrank
old migration seeds. Concurrent edits converge deterministically, resets survive
reordering, and absent history can receive an inert preference. Private topic
labels remain private to the person. Native focused race passed 15.833 s,
protocol/envelope race and affected vet passed; browser 41 checks passed in Node
and real IndexedDB, plus 21 native/browser wire cases. Independent review closed
a migration ordering edge and found no remaining authority issue. Comic title
wording and existing desktop/phone rename/reset checks passed 37.461 s.

Before freezing the candidate, the owner reported preview routing and selected
topic unread inconsistencies on MEL-494/MEL-545. Chat summaries now carry the
exact preview reference, selecting a stable logical ID only when unambiguous.
All skins resolve the actual topic before acknowledging its visible messages;
delayed history retains that target until explicit navigation supersedes it.
Topic lists refresh on read changes, failed acknowledgements remain retryable,
and unseen sibling topics stay unread. Both failures reproduced before the fix.
All six skin/width preview cases and all six unread cases pass, including cold
startup, delayed history, stale navigation, logical-ID collisions and read-only
remote changes. Native API/alias checks passed 0.547 s; independent source review,
all three canonical builds and bundle integrity checks passed.

MEL-580's Waiting report has no verified false-pending
reproduction: exact request/reply correlation remains authoritative; unrelated
later answers cannot close another request. No live state was changed. ThinkPad
separately owns MEL-502 collective tags and latency investigation; avoid duplicate
writers. The full/native qualification and final corrected-path results are recorded
below. Clients update through their own controls; actual phone convergence
remains a separate physical check.

The first full integrated qualification at `634691e7`
([run 37914687984](https://github.com/misunders2d/agentnet/actions/runs/37914687984))
completed with failures. Desktop builds/restart checks, the container journey,
three client race shards and all unaffected package tests passed. Corrections
were batched before requalification: updated fixtures for intentional OKs actions,
capability inheritance and immutable history; terminal status for removed history
recipients; exact signed own-edit recovery after original readers withdraw;
browser control indexing and original-author projection; and bounded file work
during bulk catch-up. The Windows governance journey now waits for the direct
incoming file it intends to verify, since a preceding history copy may be replaced.
No timeout was raised. Passing unaffected evidence was retained; all affected
paths then passed on the final corrected candidate before tagging.

The corrected application source at `3c880b65183d051dbeb25bc41855eaeab1156377`
passed all affected native paths on Linux, macOS and Windows in
[run 37918602575](https://github.com/misunders2d/agentnet/actions/runs/37918602575).
Final focused race checks cover history/file fairness, removal and frozen-person
boundaries; final browser checks passed 755 signed Node vectors and 756 actual
IndexedDB vectors. Repository-wide vet passed locally and on all three runners.
The release-record commit changes documentation only; application source remains
identical to that qualified revision. Final packaging passed its native shell
and Linux AppImage replacement/restart gates before publication and relay rollout.

### Original v0.8.12 planning scope — completed above

Implementation started on `release/v0.8.12` after fetching/pulling main.
The shared [release checklist](plans/V0_8_12.md) records owners, acceptance and
evidence. Root owns integration and publication; ThinkPad has no active writer.

The October 9 post-release Herdr handoff and direct Linear reads confirm these
original requirements. This historical planning snapshot is superseded by the
published implementation and qualification above:

- [MEL-580](https://linear.app/mellanni/issue/MEL-580): the owner still sees the
  agent topic marked WAITING after v0.8.11. This issue was explicitly unresolved
  in v0.8.11; `topicOpen`/`deriveTopic` pending calculations were unchanged.
  Identify the exact contributing requests and their reply/status aliases.
  If stale, repair the source transition and recovery of existing affected state;
  if genuinely pending, expose the exact request with the appropriate existing
  action. Verify pre-upgrade history, multiple requests, restart and native/browser
  parity. An unrelated later answer must not resolve another request, and diagnosis
  must not silently rerun, cancel or close work.
- [MEL-551](https://linear.app/mellanni/issue/MEL-551): make an available update
  prominent, with its target version as the heading and the existing Update
  AgentNet action adjacent. Hide or subordinate old update-success text when a
  newer version exists. Reuse discovery and installation, preserve explicit-click
  installation and truthful current/checking/error/in-progress states, and verify
  Comic desktop and narrow layouts. No updater lifecycle redesign or polling.
- [MEL-525](https://linear.app/mellanni/issue/MEL-525): own-human task grants are
  required immediately after v0.8.11. Reuse the existing verified-person grants,
  native permission boundaries and revocations; no live grant changes during work.
- [MEL-502](https://linear.app/mellanni/issue/MEL-502): collective tags are prepared
  on `feat/mel-502-collective-tags` at
  `4fc197192c46bdb9d34ca4f76df099f2dda23104`; integrate and qualify the existing
  work rather than duplicating it.

MEL-526's Comic-only bundling, with optional Classic/Zoom moved to
`agentnet-skins`, remains future work rather than a new gate for the published
release. Shared topic names across all participants remain a recommendation,
not approved scope.

### Published v0.8.10

[Download v0.8.10](https://github.com/misunders2d/agentnet/releases/tag/v0.8.10).
Published at **21:54:58 UTC** from
`7afac5bda699a33f60db38dfb188b1a6d83ef66d`. Existing relay upgraded at
**21:56:11 UTC** after a verified stopped-state backup. Its running binary and
normal HTTPS from relay and laptop report v0.8.10 with the original realm and
volume. Zero restarts/OOM events; the neighboring service is unchanged. No
installed desktop client was changed. GitHub's latest release resolves to
v0.8.10; the relay's older recommendation remains unchanged because the available
identity lacks admin rights. The explicit release check does not need those rights.

The owner authorized continuing after v0.8.9 rollout. Fresh direct Linear triage
covered 107 project issues, including 79 open records. Two bounded fixes are
implemented: MEL-551/MEL-493, an explicit published-release check in About using
the existing resolver and authenticated native controls; and MEL-542, the
remaining phone dismissal footer that offers stale Bring back after an exact
agent rejoins. All three skins use the existing authenticated computer controls
and fixed HTTPS release resolver. Check is explicit and read-only, including
unsupported installations; its loading, available/current/ahead and error states
cannot leak across a closed view or workspace switch. The phone action reuses
exact agent identity and fresh group state; delayed results cannot open an
invitation in another conversation. No new dependency, background polling,
installed-client changes or permission changes.

Focused API/bridge race passed 2.721 s, including authentication, timeout/cancel,
version comparison, failure and no-mutation checks. Linux native shell tests
passed all 18 tests. Final integrated Chromium checks passed 27.149 s: every
skin at 1280/390, 11 explicit checks each and no POSTs or background polling,
older hosts/browser fences, plus 12 phone rejoin/navigation cases. All three
locked skin builds and Comic type checking pass; review found no remaining
blocker. Local affected-package race passed: command 241.096 s, UI 533.332 s,
Classic/Zoom 3.275/3.325 s, static browser code 9.742 s.

[Affected native qualification](https://github.com/misunders2d/agentnet/actions/runs/37847585973)
passed all three Linux/macOS/Windows jobs: full `cmd/agentnet` and
`internal/ui/...` tests without a name filter, plus repository-wide vet.
Its revision `d1173e90` differs from the released source only in HANDOFF text.
Client, protocol, Hub, browser engine/storage, dependencies, scripts and workflows
are byte-unchanged from v0.8.9; retain their recorded qualification rather than
rerunning the costly client shards. This is composed evidence, not a new full
suite claim.

All five [release packaging jobs](https://github.com/misunders2d/agentnet/actions/runs/37848549685)
passed. All 12 downloaded asset sizes/digests and 11 SHA256SUMS entries match;
the Linux CLI and bundled CLI report the exact clean released revision. The
final AppImage passed actual replacement, Tauri/sidecar restart, command parity
and durable completion. A second identical tag/SHA packaging run was cancelled
before completion to avoid redundant builds and draft-release races.

Installers remain unsigned. Physical phone history/rejoin, notifications,
clipboard and interactive Windows/macOS installation are not established by
these checks. MEL-558 remains open for actual Amazon_team catch-up after the
v0.8.9 recovery; no further history protocol or replay was added in v0.8.10.

MEL-574 automatic Antigravity questions remains blocked on proof of its native
no-edit policy; MEL-575 model visibility needs compatible authoritative private
reporting. MEL-569 unified direct-agent history and MEL-579 Drive embedding
search remain explicitly future scope. Do not duplicate shipped fixes merely
because their physical-device verification remains open. ThinkPad is offline;
coordinate through Herdr only if it returns, never AgentNet or Orca.

## Previous release — v0.8.9, October 8, 2026 (UTC)

[Download v0.8.9](https://github.com/misunders2d/agentnet/releases/tag/v0.8.9). Published at **21:03:42 UTC**
from `bd793b64e07e303458604f3dec01067884dbb3d6`. Existing relay upgraded at **21:06:24 UTC**.
No installed desktop client was changed.

- Recover retained linked group-history copies that older clients rejected after
  a clean assistant dismissal. Browser and native recovery are restricted to
  authenticated current own-human devices and reuse normal admission. Historical
  requests never run; signatures, exact keys, grants and cursors stay intact.
- Exact cross-device causal callbacks can return to a busy local ancestor while
  retaining ordering, cancellation, authority and update fences.
- Linux AppImages install a verified stable per-user copy on first user-initiated
  opening. Launchers and updates use it; custom launchers and conflicts remain
  protected. Removing the download no longer removes that installed copy.
- Long raw links have compact labels in all skins, with exact targets, code,
  descriptive labels and native copy/inspection retained. Setup removes only an
  already-selected sole-agent choice. Needs-human guidance explains native
  permission/environment repair without changing permissions or claiming to fix
  the unverified Hyprland IPC cause.

History regression evidence includes the actual v0.8.6 browser rejecting a copy,
v0.8.8 leaving it missing, and recovery in the same store. Signed vectors passed
610 checks each in Node and Chromium IndexedDB; old-version upgrade passed 611.
Native same-store upgrade race passed 49.552 s; paged recovery, current authority,
restart and rollback passed 4.995 s. Natural callback regressions fail before
and pass after; adjacent race checks retain exact authority, ended-ancestor,
update/cancel and stale-consent coverage. Every skin passed desktop/phone-width
long-link and setup rendering. These are synthetic checks: the actual phone's
Amazon_team catch-up remains unverified and MEL-558 stays open. Source devices
must be updated and online to supply history missing from the relay/phone.

Qualification is composed evidence, **not an all-green full source run**.
[Full source CI](https://github.com/misunders2d/agentnet/actions/runs/37839979797)
at `74018a7c` passed 9/14 required jobs: all desktop builds, the container journey
and five client race shards. The five failed jobs contained two test-fixture
defects only: Classic/Zoom used the wrong source path for the new shared link
module, and a review test mistook an interim empty snapshot for final settlement.
All other packages in the failed jobs passed. Neither correction changes
production code. The latter reproduced 8/20 race failures before and passed
20/20 after (37.190 s); standalone skin races passed 2.327/2.370 s and real
Chromium storage passed 1.988 s.

[Focused native qualification](https://github.com/misunders2d/agentnet/actions/runs/37842386390)
passed all three jobs on Linux/macOS/Windows; the existing shell-stub review test
skips Windows. Its revision `a945711b` differs from the final release source only
in HANDOFF documentation. All five [release packaging jobs](https://github.com/misunders2d/agentnet/actions/runs/37842995917)
passed. All 12 downloaded asset sizes/digests and all 11 SHA256SUMS entries match;
downloaded Linux CLI and bundled CLI report the exact clean release revision.
The final AppImage passed actual replacement, Tauri/sidecar restart and durable
completion, including the stable-install path.

Relay rollout used a verified stopped-state backup, retained the original volume
and realm, and reports v0.8.9 through normal HTTPS from relay and laptop. Zero
restarts/OOM events; the neighboring service retains its previous start time.
The server's recommendation still names v0.8.5: the available identity is a member,
so the signed admin update was refused. No rights or database controls were
bypassed. Update independently checks GitHub; v0.8.10 addresses discovery before
installation. Physical notifications/clipboard and interactive Windows/macOS
installation remain unqualified. Installers are unsigned.

Release efficiency: keep passing unchanged coverage after a fixture correction.
Do not tag a `[skip ci]` documentation commit: it also suppresses tag packaging.
The initial unpublished v0.8.9 tag produced no run/assets and was corrected under
an exact lease to its identically qualified code parent before packaging.
For relay staging, download the published binary directly on the server and
verify the already-known checksum; the laptop SCP uplink was very slow.

## Previous release — v0.8.8, October 8, 2026

[Download v0.8.8](https://github.com/misunders2d/agentnet/releases/tag/v0.8.8).
Published October 8 at 19:43:30 UTC from immutable release source `8336346d546a11fddba74f06964a3fff6c95ee1c`.

- Updates verify the registered app file before shutdown and bind replacement to
  its checksum. A missing or changed file leaves the app open; later loss gives
  truthful recovery guidance. If an older registered AppImage is already absent,
  reinstall the official app once. This fix does not permanently relocate it.
- Reply on a needs-human request opens an explicit answer dialog, bound to the
  exact author key, request, host and attempt. Local owner, verified own human
  devices and existing report-bound operators use the existing decision paths.
  Stable answer IDs make retries inert. The same original task/question starts
  fresh context with saved clarification; ordinary quotes never restart work.
  This is not model-effect checkpointing or a permission change: verify prior
  completed effects, and native sandbox/IPC failures may still need recovery.
  Explicit `cont1` requires an updated host; changed keys fail closed.
- One newly tagged multi-agent send shows repeated human text once while every
  target keeps its own request/LID, files, status, reply, Stop and retry. Signed
  exact-author grouping survives linked history/reload; contradictory metadata
  and older untagged messages remain ungrouped. Explicit `sg1` is optional per
  copy: older peers receive otherwise compatible requests without it. Already
  sealed grouped copies wait on capability rollback. Each target's files remain
  visible. Distinct local executors run concurrently; the same executor remains
  ordered, with existing exact-parent, cancellation and update-idle fences.
- Codex group questions can use the official app-server dynamic room tool to ask
  an exact current group agent and receive its correlated reply. Read-only
  sandbox, never-approve policy, own inherited configuration and authority remain.
  Unsupported app-server capability gives needs-human, not widened permissions.
- Stale No thanks persists offline without membership changes. Existing declined
  consent queues only to the original unchanged pinned inviter key; missing keys
  mean honest local dismissal. Joining still requires fresh verified consent.
  Bring back disappears when the exact agent is already active or awaiting rejoin.
- Review notifications route to the installed app's exact request/workspace or
  grouped review list; without the app they reuse the coding-agent opener.
  Opening does not accept or retry the request. Approved suggested tasks use compact cards with linked
  proposals and the exact approved text retained in a disclosure in all skins.

Qualification is composed evidence, **not an all-14-green source CI claim**.
Production source is unchanged since `486d977`; final qualification commit
`8336346d546a11fddba74f06964a3fff6c95ee1c` changes three test fixtures and
adds focused inputs to the existing workflow. Full source run
[37827641115](https://github.com/misunders2d/agentnet/actions/runs/37827641115)
at `990f49faf3ae77c528c3cec90693d678dec9dbb7` completed 12/14 required jobs.
Its two failures were test-fixture issues: mutating a running daemon's HTTP
transport, and Windows owner-ACL/handshake/pipe/launcher assumptions. The
completed unrelated coverage remains valid; affected checks were corrected.

Focused native full cmd/agentnet across Linux/macOS/Windows:
[37832387974](https://github.com/misunders2d/agentnet/actions/runs/37832387974)
passed all three native jobs. Focused selected-client native coverage:
[37832385095](https://github.com/misunders2d/agentnet/actions/runs/37832385095)
passed all three native jobs. Vet passed. Focused updater race passed 1.018 s;
review-click race five runs passed 17.253 s; picture race ten runs passed
24.919 s. Earlier focused continuation/grouping/history/decline tests,
all three locked builds and 1280/390-width embedded rendered checks passed.
Installed Codex 0.161.0 isolated room smoke passed once, 9.465 s, using a
synthetic exact signed target/reply and inherited model/configuration.

Packaging [37832858055](https://github.com/misunders2d/agentnet/actions/runs/37832858055): all five jobs passed; downloaded asset size/digest checks
all 12 GitHub sizes/digests and all 11 SHA256SUMS entries matched; exact clean downloaded CLI/AppImage revision
both report the exact clean release revision; Linux replacement/restart passed in release CI.
Relay upgraded October 8 at 19:47:55 UTC after a verified stopped-state backup. Its running binary reports the exact clean release revision, public HTTPS reports v0.8.8 with the original realm, and the original volume is mounted. Zero restarts/OOM events; the neighboring service retains its prior start time. Retain original data,
configuration and realm; no installed desktop client or live trust/history state
was changed by release qualification. Installers remain unsigned.

The relay recommendation still names v0.8.5: the available enrolled identity
has member rights and the signed admin update was refused with 403. No admin
rights were added or database controls bypassed. The Update button checks
GitHub independently and can install v0.8.8. The rollout script’s Python HTTPS
probe received 403; normal HTTPS requests from both relay and laptop verified
v0.8.8 and the original realm. This was a probe failure, not an unverified
service transition.

Physical notification clicks, actual phone catch-up and interactive Windows/macOS
installation remain unqualified. Cyclic cross-device callbacks to a busy ancestor
executor remain unqualified; ordinary overlap does not establish cycle recovery.
MEL-558 stays open for physical regular person/group catch-up; direct-agent
history MEL-569 remains separate deferred scope. Native clipboard/photo behavior
requires actual platform interaction before closure.

## Historical v0.8.9 triage authorization

Owner asks to review all issues/bugs added October 8 plus important older bugs,
report chosen scope, implement and release. ThinkPad is offline overnight;
continue independently, with relay-only deployment and existing security gates.
Triage exact MEL-497 native permission/environment failure, permanent AppImage
installation and busy-ancestor cycles. MEL-573 is a bounded raw-link display fix;
MEL-566 requires evidence-led stale-Join recovery, never weakened consent.
MEL-545/555/552 begin with verification of shipped paths. MEL-558 persisted-store
history recovery and MEL-546 backlog/pre-custody evidence need targeted repros.
MEL-530 mixed-version and MEL-563 latency must distinguish existing fixes from
physical/runtime evidence. MEL-579 Drive embedding search is explicitly future
work; indexing is not authorized by ticket creation. Avoid broad UI redesign. Today’s MEL-575 model visibility stays read-only
and owner-scoped; MEL-574 Antigravity needs native permission-contract proof
before advertised support. First-open permanent AppImage installation is
authorized product behavior; development must not migrate live clients.

## Previous release — v0.8.7, October 8, 2026

[Download v0.8.7](https://github.com/misunders2d/agentnet/releases/tag/v0.8.7).
The released source addresses MEL-558, MEL-539 and the owner's
new next-release requirement on MEL-540. Root integrates and owns release;
ThinkPad Codex supplied read-only production evidence through Herdr. Coordinate
with that peer through Herdr only, never AgentNet. No installed client, identity,
trust grant, history cursor or quarantine content was reset or changed.

- **History (MEL-558):** ThinkPad's actual v0.8.6 sidecar had existing running
  jobs for the phone and other linked devices at the empty cursor. Its recurring
  error was `human: author or reader participation ended or is held`. A synthetic
  original-member/own-assistant dismissal reproduced that exact failure. The
  existing history path now retains accepted inert requests, replies, status and
  selected excerpts after a clean assistant dismissal. Forwarded dismissal
  evidence verifies the original signed author. Held/conflicting proof, wrong
  keys, visitor history access, changed admission epochs and live sending still
  fail closed. No new relay protocol or history reset. The relay stores encrypted
  copies; the source device must authorize and prepare old history with its keys.
- **Held back (MEL-539):** appended SQLite columns and equivalent browser fields
  store only allowlisted diagnostic codes, never arbitrary errors or content.
  Existing records lacking detail say so explicitly. Archive notice hides only
  a local `invalid` notice while retaining its envelope, reason, receipt and
  deduplication. Other reasons cannot be archived through this action. There is
  no acceptance, trust, replay or execution side effect. The five old ThinkPad
  invalid records do not contain enough persisted detail to assert their cause.
- **Multiple selected agents (MEL-540):** intact exact mention spans identify
  distinct participation IDs. Existing single-target request paths create one
  stable request ID per agent and retain each independent retry/result, including
  two same-named agents on one host and separately staged files. Failed targets
  do not resend successful ones. Zoom's visible write dialog reuses its existing
  picker. Received mention text never initiates fan-out.

Focused native history and adjacent checks passed, including the exact before-
failed dismissal case, asking-assistant replies, signed forwarded dismissal,
restart/reorder, excerpts, file bytes, deduplication and no extra execution.
Browser parity, warm recovery, human lifecycle and history files passed. The
actual Chromium IndexedDB history journey and final native/archive/package
checks passed together (client 4.135 s, UI 11.677 s, static 0.956 s).
All three locked skin builds and Comic TypeScript checking passed. The rendered
multi-agent and Held back flows passed in all three skins at 1280/390 widths;
source candidate/mention regressions passed. Local Go vet and the full required
race qualification passed: client A–F 401.343 s, G 600.925 s, H–P 490.582 s,
Q–Z 414.183 s, and non-client packages up to 445.811 s.
All 14 final [source CI jobs](https://github.com/misunders2d/agentnet/actions/runs/37795624300) passed. The first Linux fixture
ordering failure passed on isolated retry. A causal fixture reproduced a
sender capturing its audience before learning acceptance; the post-release
test-only follow-up waits for that sender before sending. Its source passed
three focused runs and is identical to the applied fix. No runtime change or
longer timeout was needed; this was not a clean first CI attempt. Immutable release source:
`129a38ec5de8fc8f988b9972a0a143e6dc27dbb8`.
[Release packaging](https://github.com/misunders2d/agentnet/actions/runs/37800186287):
all five jobs passed; all 12 downloaded asset sizes/digests and all 11 SHA256SUMS entries matched. The Linux CLI and AppImage-bundled CLI report the exact clean release revision. The final AppImage passed the release CI replacement/restart check.
Published/latest: 15:35 UTC.
Relay rollout: upgraded the existing relay at 15:42 UTC after a verified stopped-state backup; its running binary and public HTTPS report v0.8.7, with the original data volume, configuration and realm retained. Post-checks found zero restarts/OOM events and the neighboring service unchanged. Installed desktop clients were not changed.
Update both laptops with **Settings → About → Update AgentNet** or
`agentnet update v0.8.7`, then reload the phone app. The existing history jobs
resume through the usual encrypted path; do not reset or relink devices.
Physical phone catch-up is not yet verified and MEL-558 remains open for it.

**Separate later work:** MEL-435 notification click repair is on branch commit
`ae1cea5762e2087646a53267408e058ceb795f32` on
`fix/mel-435-notification-open`, peer-reported tested; it is not
shipped in v0.8.7 and its physical click qualification is not independently
verified here. Keep tokens out of notification commands and retain normal
app authentication.

## Previous release — v0.8.6, October 8, 2026

[Download v0.8.6](https://github.com/misunders2d/agentnet/releases/tag/v0.8.6).
Published as the latest release at 13:03 UTC from
`0a0e7aeadef15b315feb694706b6e0cafb6f8ecc`. All 14 required
[source CI jobs](https://github.com/misunders2d/agentnet/actions/runs/37777205734)
and all five [release jobs](https://github.com/misunders2d/agentnet/actions/runs/37779934720)
passed. Source CI ran native tests and desktop builds on Linux, macOS and
Windows, the race shards and the container journey. The optional Windows
task probe was skipped. All 12 downloaded asset sizes/digests and all 11
`SHA256SUMS` entries matched. The downloaded Linux command and the AppImage's
bundled command report v0.8.6 and that exact clean source revision.

The final AppImage passed the release workflow's extract-and-run
replacement/restart smoke check. A separate isolated check of the downloaded
native shell dispatched the exact release link once, without rejected commands,
and kept the app page usable. That fixture enables synthetic popup clicks;
it does not certify a physical click or interactive Windows/macOS installation.
Physical linked phones and live model execution remain unverified for this
release. Installers are unsigned.

The existing Contabo relay was upgraded at 13:10 UTC after a verified
stopped-state backup. Its running binary reports the released clean revision;
public HTTPS reports v0.8.6 and the unchanged realm. The existing data volume
and configuration were retained. The container is running without restarts or
OOM events, and the unrelated service remained running. No installed desktop
or phone client was upgraded by this rollout.

Desktop clients can install v0.8.6 with **Settings → About → Update AgentNet**:
the button checks GitHub independently of the relay's recommendation. That
advisory notice still names v0.8.5; the available laptop and server identities
have member rights, and the signed recommendation update was refused with 403.
An existing enrolled admin device can update it using the command in
[the installation guide](revival/INSTALL.md#updating-and-downgrading). This
does not block the published release or the Update button. No new admin rights
were granted.

Source CI exposed two test-fixture issues before tagging: unrelated background
POSTs polluted a global receiver counter, and a raw SQLite test connection
lacked the neighboring fixtures' busy wait. Both were corrected using existing
patterns, with focused loaded/race checks; production code did not change after
the initial implementation commit. The final integrated source passed every
required CI job without raising test timeouts. Release tags remain immutable.

## v0.8.6 implementation and local qualification — October 8

The owner authorized the urgent/important bug fixes below after direct Linear
review. The implementation starts from `334bcbf`. No installed client identity,
permission grant or user session was changed. Final publication and deployment
evidence is recorded above.

- **Queued requests (MEL-546):** browser ciphertext uploads now share the existing
  30-second HTTP deadline. A signed local deletion stops remaining question/task
  copies, including private reply-routing wrappers. The final direct/relay
  handover rechecks the durable deletion. One appended SQLite migration records
  handover attempts and stopped sends; older rows stay unknown, never assumed
  unsent. Offline controls retain their recipient keys and required capabilities
  and recheck them before delivery. Late proven receipts, per-copy delivery and
  existing execution state remain authoritative.
- **Linked history (MEL-558):** a withdrawn original control recipient no longer
  stalls an entire native snapshot. Another exact signed original copy can be
  used for a current reader; missing/conflicting evidence still fails closed.
  Browser snapshots reuse the existing signed journal/context carriers and repair
  missing context for completed jobs without resetting message cursors. Empty
  groups, changed own-device keys and transaction-time roster changes are covered.
- **Approval details (MEL-539):** Classic/Zoom use the exact conversation/request
  explanation from the existing review projection when message-level detail is
  absent. Classic also selects the request's actual topic before focusing it.
- **Browser setup (MEL-534/MEL-533):** all three skins use the existing installer
  table and one-use device link. Merely opening setup creates no link; enrollment
  still requires the original device's approval. No new protocol or service.
- **Native release links (MEL-551):** the published Linux shell reproduced an
  opener-plugin ACL denial after its default JavaScript interceptor prevented
  navigation. The supported plugin option disables that interceptor, retaining
  the existing Rust origin/scheme checks and external opener, without granting
  a general webview opener permission. The rebuilt Linux shell passes the same
  fixture: exact URL dispatched once, no rejected command, app page retained.
  Its test-only WebKit setting allows the synthetic popup click; this is not
  evidence of a physical click or Windows/macOS behavior.

Focused evidence: the new native history regression fails on the original
source with `recipient admission withdrawn` and passes on the candidate, including
verified ciphertext, restart/deduplication and no execution. Browser history
engine/warm-recovery and real IndexedDB/history-file checks pass. Existing native
guest unread, exact browser read-sync and receipt convergence checks pass
(MEL-545/MEL-561). All three UI packages build, including Comic's TypeScript check.
Full approval and browser setup checks pass in all three skins at desktop and
phone widths. All 54 stopped/uncertain/delivered/working/answered rendering cases
pass; Zoom now reuses the existing signed execution line for device threads.
Notification mute, profile picture/crop/paste, keyboard viewport and all 17
native Rust tests pass.

`go vet ./...` and the repository-required race checks pass with
`-race -count=1 -timeout 600s`. All non-client packages passed, including the
complete UI package rerun (377.664 seconds). The four client shards ran quietly
and sequentially:

| Client shard | Seconds | Passing cases, including subtests |
| --- | ---: | ---: |
| `^Test[A-F]` | 405.972 | 316 |
| `^TestG` | 532.685 | 168 |
| `^Test[H-P]` | 489.853 | 251 |
| `^Test[Q-Z]` | 412.507 | 350 |

The initial concurrent A–F run reached its fixed deadline; its quiet rerun
passed without raising the limit. Full verification also caught a browser
receipt-cursor regression: Hub restore replay must be allowed to lower its
cursor. The correction retains terminal delivery protection and passes the full
UI rerun. An existing receiver-retention test expected a deleted, never-sent
request to be released after later approval. Its updated assertion preserves the
immutable setup already received by the selected host, while proving that the
deleted original never leaves the sender; the focused test and full Q–Z rerun
pass. No production change was needed for that test correction.

The default race runs skip optional browser/harness journeys; affected browser
flows were exercised separately with Chromium as described above. Twelve client
tests remain skipped because they need an opted-in native/live harness, a frozen
synthetic binary, or an installed Pi package. Physical linked phones,
Windows/macOS interactions and live model execution are not certified by these
fixtures. Final source CI, release artifacts and the authorized existing-relay
rollout passed as recorded above. Future fixes should use cheap focused checks
first, then qualify one stable integrated candidate with the costly suites.

## Original laptop handoff — October 8, 2026

The v0.8.6 release and implementation sections above supersede the next-work
status here. Use those sections for shipped behavior and verification limits.
Older release sections and `DECISIONS.md` contain historical
snapshots, not unfinished release steps.

- **Checkout:** inspect the destination working tree, then fast-forward `main`
  from `misunders2d/agentnet` without discarding local changes. Read `AGENTS.md`
  before implementation. Git transfers source and these documents; this chat,
  private laptop journal, ignored fixtures and tool credentials do not transfer.
- **Release finished:** v0.8.5 is published and deployed to the relay. Its exact
  source, CI and qualification are recorded below. All previous workers and
  test fixtures are drained; do not resume old worker IDs or rebuild/redeploy
  v0.8.5 as an unfinished task. Released tags stay immutable.
- **Owner update confirmed afterward:** the owner reported the app upgraded;
  read-only checks confirmed the terminal and app-private commands both report
  v0.8.5 at the released revision, with identical hashes and complete update
  status. An earlier repeated request returned a busy-job 409; its exact job
  was not identified. It did not require another update after completion.
- **Next bug priorities:** use the existing
  [MEL-546](https://linear.app/mellanni/issue/MEL-546) for mobile agent requests
  stuck on Sending, including deleted queued requests, and
  [MEL-558](https://linear.app/mellanni/issue/MEL-558) for missing linked-device
  group history. Read their latest Linear updates before editing; search for
  existing issues before creating any. Linear access must be connected on the
  destination independently; ask the owner if needed.
- **Diagnosis boundary:** the reported phone question had no relay custody
  record, while a separate deletion control arrived. The client queue or
  pre-custody send path remains unresolved; this is not proof of a slow remote
  agent. Existing history-copy work also remains incomplete on physical devices.
  Trace existing queue/copy transitions before adding a new sync mechanism. Do
  not reset/relink identities, replay requests or weaken admission checks to
  make the symptoms disappear. Message IDs and private evidence stay in Linear
  and the local journal, not this public repository.
- **Owner's workflow:** the coordinator supervises GPT-6.1-sol implementation
  helpers. Prefer existing implementations, minimal fixes and focused evidence;
  avoid overengineering. Use synthetic identities in previews. Keep native test
  windows on the laptop display without stealing focus, after verifying that
  machine's display layout; preserve the owner's open apps and desktop session.
- **Scope:** v0.8.5 fixed updating only. Mobile sending/history and the reported
  What's new link remain open. Projects are a v0.9 discussion; do not implement
  deferred projects/team tags or design polish as part of these bug diagnoses.
  The previous coordinator is paused; work resumes under the owner's new task.

## Historical release — v0.8.5, October 7, 2026

[Download v0.8.5](https://github.com/misunders2d/agentnet/releases/tag/v0.8.5).
Updater-only hotfix: retain host search paths for AppImage restart, detect
immediate child exits, resume verified app/CLI reconciliation after reopening,
and restore native controls/session loading after the URL token is removed.
The handoff keeps the Strict HttpOnly session cookie and uses a fixed,
hash-authorized same-origin navigation. No data/schema migration.

Published October 7, 2026 at 19:26 UTC from
`591690c55fb1c29b206c6774433af9f3c69739d6`. [Source CI](https://github.com/misunders2d/agentnet/actions/runs/37671163931)
and [installer builds](https://github.com/misunders2d/agentnet/actions/runs/37671250480) passed. All 12 asset digests and sizes,
and all 11 `SHA256SUMS` entries, matched. The downloaded Linux command reports
v0.8.5 and that exact clean revision. The relay was deployed at 19:27 UTC after
a verified stopped-state backup, retaining its data volume and realm. Its
public version and client recommendation both report v0.8.5.

The final downloaded AppImage passed an isolated native FUSE journey:
Comic Settings → About → Update, automatic restart into a private next-version
fixture, a usable About page without reload, and matching app/command copies.
The private next version is only a test artifact, not a published release.
Identity stayed unchanged, the session token left the address/history, and a
controlled link fragment survived. Separate genuine v0.8.3 UI and v0.8.4 CLI
journeys verified the one-time manual reopen and independent-daemon recovery.
Busy-daemon behavior has protocol regression coverage; an interactive busy
update and interactive Windows/macOS updates remain unverified. Installers are
unsigned. No existing desktop or phone installation was changed during testing.
Mobile sending/history issues remain open; this release is updater-only.

**Upgrading a v0.8.3/v0.8.4 AppImage:** its old updater still needs one
manual reopen after installing v0.8.5. Open AgentNet from its launcher if it
closes without returning. If v0.8.4's Update button is unavailable, run
`agentnet update v0.8.5` for the registered desktop installation, then reopen
once. Updates started by v0.8.5 include the restart fix.

Release work is complete; workers and fixtures are drained. Remaining phone
Sending/history reports are tracked on MEL-546/MEL-558. Future product/design
work stays deferred; resume only when the owner asks.

## Historical release — v0.8.4, October 7, 2026

[Download v0.8.4](https://github.com/misunders2d/agentnet/releases/tag/v0.8.4).
Released source: `ac084454e767b5f1f8096533b64c0c57b2d822b3`.
Published October 7, 2026 at 15:54 UTC. The [source CI](https://github.com/misunders2d/agentnet/actions/runs/37642753786) and [release workflow](https://github.com/misunders2d/agentnet/actions/runs/37645700324)
passed on `ac084454e767b5f1f8096533b64c0c57b2d822b3`. All 12 asset digests and
sizes matched GitHub, and all 11 package entries matched `SHA256SUMS`. The
downloaded Linux command reports v0.8.4 and that exact clean source revision.
Both isolated Linux update journeys passed with the final downloaded AppImage.
The relay was upgraded after a verified stopped-state backup, preserving its
existing volume and realm. Its public version and client recommendation both
report v0.8.4. No existing desktop or phone installation was updated.

The implementation record below describes focused qualification; final release
CI/package/relay facts belong above. Tests and cross-compilation do not certify
interactive Windows/macOS installation or a physical phone journey. The local
Pi stall repair was a separate custom extension cleanup, not a shipped AgentNet
performance change. No reset, re-enrollment or permission migration is required.

## v0.8.4 implementation and focused qualification — October 7

The owner expanded the v0.8.4 patch to the core chat, agent setup,
notification and desktop usability fixes below. GPT-6.1-sol helpers own source
and focused qualification; root owns review, integration and release gates.
Published v0.8.3 remains immutable. No installed AgentNet client identity, history or
configuration was changed. Temporary native responder validation used existing
OMP authentication and settings, without opening or resuming a user session.

- **One person chat and flat Topics (MEL-494):** Comic, Classic and Zoom show
  Main plus All topics. Other signed conversation roots and all native topics
  are siblings, including empty/deleted-only flows. Messages, drafts, send and
  action routes keep their exact source root/topic and audience; guest and agent
  access is never merged. Main is a validated local preference for one existing
  signed member root, retained when older history arrives; different devices
  may initially choose differently when available history differs. No new Hub
  authority or rewritten history. Production-source Chromium fixtures cover all
  three skins at desktop/phone widths, reload, late metadata, exact routing,
  drafts and native bulk actions. Final embedded-bundle integration checks
  passed; browser fixtures do not prove a physical phone journey.
- **Chat notifications (MEL-564/MEL-560):** ordinary admitted chats default
  unmuted under the device's global opt-in. A person-chat mute derives from
  existing muted signed member-DM roots, covers Main and Topics, and also covers
  later synced roots for that verified person. Unmute clears those roots while
  preserving other chats. Cleared histories retain their mute anchors; a full
  reset naturally removes preferences. Groups and guest-only roots retain their
  own scopes. Existing configured quiet DMs migrate conservatively because old
  data cannot distinguish explicit deny provenance; missing old DM sender grants
  never blanket-mute groups. Unknown requests/invites gain no ordinary-chat
  notification eligibility. Native and browser regressions cover group members
  without a DM, signed attention hints, migration, future-root inheritance and
  scoped unmute. Final rendered settings checks and physical Windows/macOS/phone
  notification display remain unverified here.
- **Unified agent setup (MEL-506/MEL-550/MEL-504):** one setup flow uses the
  existing harness catalog and named-agent configuration for installed supported
  Claude, Codex, Pi and OMP. Native hook registration is Details, not the gate
  for creating a runnable named agent; Windows hook unavailability does not
  remove a catalog-found agent. Executable/folder readiness does not certify
  provider sign-in. Codex/Claude readiness checks exact AgentNet hook identities
  and coverage rather than whole-file JSON formatting; malformed, missing,
  duplicate, matcher-scoped or stale executable/home handlers remain rejected.
  A reproduced formatting-only false NEEDS SETUP fails before and passes after
  the fix. Existing byte snapshots still protect review/apply changes. Unified
  setup source/browser fixtures and TypeScript passed; final bundles are separate.
- **OMP responder:** the existing worker/catalog now supports fresh OMP
  question and accepted-task jobs with normal own settings, skills, extensions
  and MCP tools. Tasks add no permission bypass. Questions use native
  `always-ask` plus a temporary, deep-merged overlay denying built-in editing
  and shell tools; other explicit grants and denies remain authoritative. A
  setup-only, bounded native capability check rejects unsupported launchers
  before storing an explicit default/named-agent choice; discovery, refresh,
  claim and each request add no probe. The selected launcher's own behavior
  still applies; AgentNet has no install fallback. Installed 18.4.8/18.7.0 help
  and an actual 18.7.0 isolated effective-config check qualify the contract.
  Real 18.7.0 fresh jobs returned a question response and the exact benign
  accepted-task ACK with own existing auth; the synthetic working folder stayed
  unchanged. Stronger version
  lookup qualification exposed a missing TypeBox API; the lookup schema was
  repaired to native Zod and its factory registration verified through
  metadata-only RPC, with no model prompt. The executable API-shaped regression
  runs the exact fixed lookup and rejects arbitrary operations. A post-fix live
  model lookup was not rerun; see [M4](revival/M4.md) for exact flags and limits.
  Existing selected-native-session adapters are unchanged. Antigravity remains
  an optional future compatibility candidate, not advertised responder support.
- **Reminders (MEL-528):** separate Date and Time fields in Comic preserve
  incomplete native edits. Real Chromium tests type hours/minutes, dismiss and
  reopen, create and move reminders, and check exact submitted timestamps in
  New York/Kyiv across DST at desktop and phone widths. A phone-sized native
  fixture does not add reminder support to browser-only devices.
- **Browser sends/reconnect (MEL-546):** HTTP headers and body share a
  30-second deadline; caller and engine-close cancellation remain effective.
  A reproduced stalled onConnect no longer blocks reconnect indefinitely, and
  the original durable queued request resumes without creating a new ID.
  The physical phone's observed Sending stall is not yet attributed or proven
  recovered. Read-only relay checks found no crash/restart; phone was offline.
- **Existing history copying (MEL-558):** outgoing group edits, deletions and
  reactions retain their signed timestamp instead of later local persistence
  time. Regression reproduces the exact admission failure before the fix and
  passes afterward, including restart/resume and tamper rejection. Signature
  checks and history cursors stay authoritative. Deployed catch-up after an
  upgrade remains unverified.
- **Mixed-reader group sends (MEL-530):** a following participation made
  ordinary group turns preflight every reader's capabilities, so one older
  member blocked everyone, even when a person mention named somebody else.
  Compatibility now holds each original encrypted copy in the existing outbox;
  current readers receive while the incompatible copy waits for its exact
  device's signed capability recovery. No mention, audience, consent or signed
  admission semantics are removed. Native regression reproduced the refusal
  before the repair and passes with missing group-guest/group-reader support,
  compatible delivery once, daemon restart, unchanged envelope/context and
  updated delivery once. Browser source lifecycle tests cover the same cases
  and retain ended-scope, changed-key and upload handoff fences. Existing
  detail fields preserve the exact device and missing feature. Production
  rendered Details passed all six Comic/Classic/Zoom desktop/phone cases, with
  escaped, readable device/feature text; the owner's physical mixed-version
  journey remains unverified.
- **Delivery and agent work (MEL-531/MEL-563/MEL-542/MEL-566):** existing
  receipt push projection and signed sent-time paths passed original-path tests,
  including all-audience convergence without refresh or polling. Existing group
  participation lets another authorized member ask the present agent without
  reinviting it; the regression preserves selected context and task acceptance.
  Worker diagnostics now record stored/approval age, process setup/start and
  first output, with no content/tool arguments logged. Missing-executable tests
  retain terminal failure and prove no automatic rerun. No new model timeout,
  telemetry service or background job system. Native Windows CI passed the
  final release source.
  Startup diagnostics do not establish faster answers. The separate local Pi
  incident was traced to a custom Google extension leaving its OAuth listener
  alive after a completed answer. A local extension cleanup was verified with
  a fresh harmless answer and normal process exit in 7.471 seconds; it is not
  a shipped AgentNet performance fix or a worker timeout workaround.
- **Own-agent retry and held-record labels:** outgoing own-agent requests now
  expose their authoritative local execution state through the existing Exec
  view, independently of custody/delivery. Cancelled, failed and interrupted
  jobs offer explicit retry without claiming a new permission decision;
  interrupted requests retain their resolve action. Stand-in harness tests
  prove own questions and tasks start automatically without grants, run once,
  and actual Stop leaves an explicit retry without automatically rerunning.
  Legacy `invalid` quarantine reasons cover both verification failures and
  rejected operations, so their labels make no blanket failed-signature or
  verified-identity claim. Quarantine state, hidden contents and admission
  checks remain unchanged; no old records were rewritten or replayed.
  Thirty embedded production-skin cases passed for stopped, failed,
  interrupted, awaiting and running states across all three skins at desktop
  and phone widths, including nonempty interrupted details, retained Resolve,
  neutral held labels and absence of runtime errors. Settled captures were
  checked for readability; all three generated packages reproduce exactly.
- **Zoom send and incomplete participation display:** Zoom's send dialog
  referenced undefined `d.id`; it now checks its captured `t.id` against the
  current route. Send and stale-route regressions passed at both widths,
  preserving typed drafts when the selected route changes. All-skin source
  contracts passed. For reopened MEL-566, `PartPending` records without a valid
  counted invitation no longer inflate Invited or invent Someone's agent/
  Waiting for OK cards. Comic shows neutral collapsed incomplete context,
  without fabricated identity, permissions or actions; real invited Cancel
  stays unchanged. Backend/model race passed (1.085 s); actual embedded
  desktop/phone rendering and the real-invitation Cancel path passed. UI vet
  and root's full Go vet passed.
- **Attachments and skin import (MEL-568/MEL-570):** plain-text previews are
  escaped and bounded to 256 KiB; HTML/SVG are excluded from preview. Actual
  isolated Linux Tauri downloads saved exact text/HTML/SVG names and bytes;
  foreign/unmarked blob navigation was refused and the app page did not execute
  or navigate to downloaded content. The official folder picker returned an
  actual selected directory, which the existing package validation/import path
  accepted. Desktop/phone source-browser preview tests passed. Physical native
  clipboard behavior remains unverified; existing clipboard guards/unit tests
  and actionable OKs regressions are retained (MEL-539/MEL-519/MEL-555).
- **Updater (MEL-551), focused qualification:** stable replacement cwd and immediate
  child-failure regressions pass. Actual isolated Linux Tauri plus the real Go
  backend exercised the independently managed daemon control bridge, old-style
  fetch, and refusal of unrelated actions/CLI operations. A real whole-package
  handoff from the published v0.8.3 helper/AppImage/CLI passed in isolation,
  including inherited AppImage paths and a removed old working directory.
  Independently managed v0.8.3 daemon cutover also passed: a second accepted
  job completed before replacement; the same daemon PID, page and token survived,
  both jobs answered exactly once, and canonical/private/PATH CLI bytes matched
  the candidate package. Preparation uses the existing 30-second bound: a busy
  old daemon can refuse preparation without changing installed bytes or killing
  its job; retry after that work completes. The published v0.8.3 UI button/network
  download journey and the owner's original v0.8.2 cause remain unproven. The final
  downloaded packages and native-platform CI passed the release gates above.

- **Agent addressing and nested questions:** prompts name configured agents
  alongside exact participation IDs. The existing scheduler can claim an exact
  selected same-host child caused by the running parent in the same group,
  allowing that child to execute while the parent waits; this does not grant
  unrelated queued work new authority. Pi and OMP question extensions expose
  the existing room ask/wait path for questions. Claude and Codex retain their
  own question restrictions; no blanket question-delegation support is claimed.
  All skins show the exact selected recipient and distinguish an existing
  approval proposal using its authoritative metadata. Final embedded addressing,
  proposal and terminal-not-run rendering passed six cases
  across all three skins at desktop/phone widths; body and exact PID were retained,
  with no sends. Native question-tool/name races passed in 3.654 seconds.
  Canonical locked builds, bundle integrity and all three digest checks passed;
  integrated CI passed on the released source.
- **Own sent-message reminders:** the existing personal-device reminder path
  accepts locally stored inbox/outbox message IDs, preserving its time bounds,
  deletion checks, scheduler and schema. Outgoing copies retain their exact
  local IDs; the existing reply-ending rule matches logical aliases only within
  the same conversation. The new own-sent regression failed before the fix.
  Focused reminder races passed in 17.339 seconds; final actual direct/DM and
  synthetic fanout-copy/reopen checks passed in 4.238 seconds. Menu guards retain
  native reminder capability checks; browser-only support is not added. Final
  embedded own/incoming create, reload retention and Move/reopen rendering
  passed six cases across all three skins at desktop/phone widths. Rendering
  used fictional API persistence; real native persistence is qualified by the
  separate client tests above. Group reminder notifications open the chat;
  exact-message focus for that notification is not claimed.

Focused core races and actual source-browser fixtures pass within those scopes.
Root's `go vet ./...` passed on the integration candidate.
Two macOS CI failures were repaired as fixture synchronization assumptions:
count only the exact new group publication rather than independent queued
history deliveries, and wait for a signed DM root to arrive before inspecting
its timeline. Security and message assertions were retained. Final combined
source CI, embedded skins, native packages and checksums were pending at this
focused-qualification stage; final published evidence is recorded above.
These checks do not establish every installed device’s recovery. Generated local
screenshots and verification logs stay private and must not be published.

The owner deferred unified direct-agent history to **MEL-569**, the Appearance
skin-repository link to existing **MEL-526**, and Projects to existing
**MEL-527** discussion. **[MEL-571](https://linear.app/mellanni/issue/MEL-571/future-assign-any-selected-message-to-my-agent)**
records a future Assign to my agent action for any existing accessible message,
reusing task/context facilities instead of retyping another person's request.
It is discussion/backlog only, outside this patch. Preview versus immediate
assignment, chosen agent/device/default, context/attachments and result audience
remain owner decisions; no selected-message assignment behavior was implemented.
Reusable team/person tags (**MEL-502**) and collapsed participant presentation
(**MEL-498**) remain deferred; neither is part of this release.

## Historical release — October 7 v0.8.3

[v0.8.3](https://github.com/misunders2d/agentnet/releases/tag/v0.8.3) was published at 08:39 UTC from
`5aec119649807befe711135c97805a89f1aa3b90`. The final combined candidate includes
the global updater and the owner's required direct-device OKs correction.
The earlier updater-only draft was replaced before publication; it was never
published. This tag is now a published release and must not be moved.

### Whole-app updates

Both About and the v0.8.3 `agentnet update` command use the registered desktop
app updater. Verified official terminal copies, including an earlier PATH
entry, and the private connected-tool command update together. A closed app
opens for an update. An already-current app repairs older official commands.
Pending/partial/failed results remain explicit until the restarted app and all
required executable bytes match. Check/status remain read-only. Custom files,
symlinks, active jobs and independently managed daemons keep their protections.
From v0.8.1/v0.8.2, use About once: an older standalone command still contains
its old updater until replaced. CLI-only and relay installations stay separate.

### Direct-device OKs

v0.8.2 corrected conversation `needs_you` items but missed the separate device
`review` list. Native overview now projects trusted local running/stopping
state into the existing `agent_running` reason. All bundled skins omit those
items from approval counts while keeping a Working entry, exact navigation and
Stop. No new permissions, DTO fields or message-text state inference.

### Qualification

[Source CI 37592322850](https://github.com/misunders2d/agentnet/actions/runs/37592322850)
and [release CI 37592386488](https://github.com/misunders2d/agentnet/actions/runs/37592386488)
passed: native Linux/Windows/macOS, race shards, browser storage, container and
desktop builds. All 12 release asset digests and 11 manifest checksums matched.
The downloaded Linux CLI reports v0.8.3 and the exact clean release revision.

Linux package qualification replaces a disposable published v0.8.2 AppImage
with the real candidate package, restarts its Tauri shell/backend, and verifies
matching private/canonical/PATH commands plus a durable complete result.
Separate temporary enrolled-backend journeys verify About and CLI entry points
and same-version repair using actual published-checksum-verified old commands.
These checks found and fixed official-CLI recognition, private-command ordering
and inherited PATH adoption defects before publication.

Native OKs races pass (3.231s), including real signed ingress over an isolated
relay and exact public Stop; worker lifecycle states are staged locally.
Real-browser Comic/Classic/Zoom fixtures pass at desktop and phone widths;
the wrapper passes under race (9.460s). Waiting decisions still count, running
requests do not, and their exact request and Stop stay reachable. Root visually
checked private captures. These tests do not claim a live model execution.

Interactive Windows/macOS upgrades and a graphical About-button click remain
unverified. Installers remain unsigned. Qualification changed no existing
installation. After publication, the owner separately authorized the relay
upgrade recorded below.

### Relay deployment — October 7, after publication

The owner explicitly requested the published release on the Contabo relay.
The official v0.8.3 binary matched its release checksum and was verified in a
new image before cutover. Hub was stopped for a consistent private backup;
the archive was checked before switching only the Compose image. Previous
v0.8.2 image and configuration remain available for rollback. The existing
volume, realm, TLS/sign-in configuration and networking were preserved.
Running container and public HTTPS version endpoint report v0.8.3 at the
release revision, with zero restarts and no OOM. Backup/rollback paths are in
the private project handoff. No desktop or phone was updated.

### Follow-up ownership

MEL-551 and MEL-557 track the shipped global updater. MEL-539 records the
shipped direct-device fix; its older broader card-presentation requirements
remain open. Next authorized work is Classic/Zoom design review and polish
with other agents (MEL-567), including the earlier Zoom connections graph.
Projects/Topics stays the existing MEL-527 design discussion, without a new
entity or protocol implementation. Missing direct-agent @ picker is recorded
in existing MEL-544; agent-file download/preview is MEL-568. Preserve those
scopes and check for an existing issue before creating one.

## Previous release — October 6 v0.8.2

### Relay deployment — October 7

The owner explicitly requested deployment. The existing Contabo relay was
upgraded from v0.8.1 to the official v0.8.2 Linux binary at release revision
`ac9dab82ddcc31bb510b0644a9edf1a561c015cf`. The binary checksum matched the
published manifest; its version was checked inside the new image before
cutover. A stopped-state Hub backup and the old image were retained. Compose
keeps the original data volume, configuration and realm. After restart, the
public HTTPS version endpoint and the running container both report v0.8.2;
the container is running with zero restarts and no OOM. Backup/rollback paths
are in the private project handoff. No desktop or phone was updated by this
deployment.

### Post-v0.8.2 CLI adoption finding — corrected in v0.8.3

The owner updated the Linux AppImage to v0.8.2 through the app. The bundled
CLI at `~/.config/agentnet/bin/agentnet` became v0.8.2/schema 50, while the
terminal copy at `~/.local/bin/agentnet` remained v0.8.1/schema 48. Its hash
matches the official v0.8.1 release, but no `app-command.json` ownership record
exists. `appOwnsCommand` only read a retained `-ldflags` version; the actual
release stores its tag in Go's `Main.Version` without that flag. This wrongly
classifies the official CLI as custom. The public installer regression fails
before the fix (1.780s) and all focused AppCommand race tests pass after it
(1.182s), including rejection of a modified release with the same tag.

The correction uses module-version metadata as a checksum-manifest selector;
only a matching published hash authorizes replacement. It does not execute an
unknown CLI or weaken custom/symlink protection. It is not in the immutable
v0.8.2 tag. Current users can choose **Settings → Your agent → Replace command…**
once to adopt the bundled CLI. The owner subsequently ran the standalone
updater: both copies now report v0.8.2/schema 50, but that manual action did
not establish app ownership. No assistant desktop update was performed.

### Publication and qualification

[v0.8.2](https://github.com/misunders2d/agentnet/releases/tag/v0.8.2) was published
at 17:58 UTC from `ac9dab82ddcc31bb510b0644a9edf1a561c015cf`. It adds group human guests, explicit permanent-member invites,
retract/refresh controls, corrected OKs/navigation, current edited previews,
person notification controls, worker wake, quieter internal records and
whole-app CLI updates. The owner approved encrypted exact read-state sharing
among current verified own human devices. Private Project organization is a
separate [design discussion](DECISIONS.md#10-private-projects-and-selected-guest-context-discussion-oct-6),
not part of this bug-fix release.

Three explicit reader capabilities preserve mixed-version behavior: `hgg1`
for complete group human guests, `gic1` for nonce-bound invitation refresh and
cancellation, and `rd1` for read-state synchronization. `rm1` implies none of
these. All live sessions on a recipient must support the new record before
handoff; otherwise the unchanged encrypted copy waits. Existing rm1-implied
tokens were omitted from advertisements to preserve the 16-token limit.

Read-state records contain bounded batches of exact `(conversation, original
author fingerprint, logical message ID)` references. They carry no text,
notifications, visible chat entry or job. Current self-person human keys and
roster chains are checked at admission and delivery. Durable local marks and
the existing outbox reconcile reconnects, restarts and newly linked devices;
marks arriving before their messages are retained. No timestamp watermark or
new polling loop is introduced. Removed devices, pending keys and conflicted
persons cannot share read state.

App-managed `agentnet update` uses the authenticated local About updater.
It refuses active work before staging, prevents new claims during handoff,
and preserves custom commands. A separately managed daemon sharing the home
must be stopped when idle first. Standalone CLI and relay updates remain
separate operations. v0.8.1 users use About once to reach this command behavior.

Focused native/browser regressions and rendered Comic/Classic/Zoom checks
pass for the implemented paths. [Candidate CI](https://github.com/misunders2d/agentnet/actions/runs/37498756845)
passed all native Linux/Windows/macOS tests, six client race shards, other
race and real browser-storage tests, the container journey and desktop builds
at `2082b4f34dd237bff8295b527afd647cb9f84124`. Only release documentation
follows that tested code. A Windows outbox-flush timeout passed on an unchanged
commit rerun; no test deadline was raised. The
[release workflow](https://github.com/misunders2d/agentnet/actions/runs/37506258479)
passed. All 12 assets matched GitHub digests and all 11 packages matched
`SHA256SUMS`; the downloaded Linux CLI reported v0.8.2, protocol 1, schema 50.
The public release is marked latest. A duplicate full CI run on the final
documentation-only commit was cancelled; the code is identical to the qualified
candidate. No live installations were changed during qualification. Later
owner and relay updates are recorded above; physical Windows/macOS updates
remain unverified. The opt-in
`TestLiveOwnAgentTopicClosure` passed against installed Codex in 81.541s:
two ordinary answers kept one topic active, then an explicit close marked it
done. It used synthetic participants, temporary AgentNet homes and a local
TLS relay; no open user sessions or existing installations were touched.

## Previous release — October 6 v0.8.1

[v0.8.1](https://github.com/misunders2d/agentnet/releases/tag/v0.8.1) is published
from `daddab38d229f695936a6d975702668b381f3135`, based on v0.8.0 (`d99dcc85`). It fixes
MEL-550–557 plus MEL-558 linked-device history, one person chat with separate
conversations, solo-group message controls and visible pending invitations.
Comic also restores direct agent-chat entry points, retains named agents on
follow-up and refreshes tool-connection status when the user returns. A local
self-addressed question is accepted only with an exact matching signed local
outbox envelope and current self key; retries never reopen an existing job.
Read [the published release notes](https://github.com/misunders2d/agentnet/releases/tag/v0.8.1)
for scope and limits; [NEXT_RELEASE.md](NEXT_RELEASE.md) tracks v0.8.2.
The owner requires every original item before rollout; none is deferred.

Conversation replication carries an unchanged signed DM root in a quiet v2
`root-sync` replica (`crs1`, explicitly advertised). Existing outbox records
provide durable reconciliation across reconnects and roster changes. It adds
no schema step, polling, history reset, visible message or execution request.
Both endpoints must remain current human devices of the same verified person;
root signatures and bound roster chains are checked. Old readers wait for an
update. Person-chat grouping never merges signed roots or their audiences.

Browser regressions cover all three skins at desktop/phone sizes. Final
[release-candidate CI](https://github.com/misunders2d/agentnet/actions/runs/37461588724)
passed native Linux/Windows/macOS tests, Linux race shards, the container journey
and all three desktop builds. The
[release workflow](https://github.com/misunders2d/agentnet/actions/runs/37466526667)
passed; all 12 assets were checked against GitHub digests and the 11 packaged
files against `SHA256SUMS`. A Windows transfer-test timeout passed on the same
commit's rerun; no test deadline was raised.

The existing relay and one existing Linux AppImage installation were upgraded
to this exact release with identity preserved and private backups retained.
The owner confirmed the v0.8.1 About page and update button in the running app.
This is not qualification of every UI feature: native photo/clipboard behavior,
interactive Windows/macOS installation, physical-phone history convergence,
and a future in-app update still need live verification. An earlier isolated
Linux test window stayed blank and was closed; that failed test was not proof
of a working native UI.

### Operating and updating an existing installation

- Read [README setup](../README.md#get-started) and the
  [installation guide](revival/INSTALL.md#updating-and-downgrading). v0.8.0
  desktop users install v0.8.1's matching desktop package once; later updates
  use **Settings → About → Update AgentNet**. The standalone CLI updater
  cannot replace the app.
- Inspect the actual process, executable path, AgentNet home and service
  ownership first. The app can attach to an older manually managed daemon;
  replacing the AppImage alone does not replace that separate daemon. Follow
  the guide's existing-installation steps rather than starting another daemon.
- Keep keys, data, permissions, service choices and user configuration.
  Preserve a rollback copy; never wipe or re-enroll to make an upgrade work.
  Do not interrupt active jobs or update additional devices without authority.
  Verify the running UI and command versions separately after reopening.
- Whole-app updates refresh the bundled command and managed AgentNet hook
  copies. They do not update the user's agent runtimes or unrelated settings.
  Unrecognized/custom CLI copies require the owner's explicit replacement
  choice. New terminal/agent sessions may be needed to see PATH changes.
- Relay upgrades are separate from desktop upgrades. Back up while stopped,
  retain the existing volume and secrets, replace the release binary/image,
  restart, then verify `/v1/version` and unchanged realm identity. An admin's
  `release set` installs nothing on the relay, but from v0.8.17 member
  daemons and apps with automatic update on (the default) install a
  recommended release newer than their release build by themselves (fixed
  GitHub origin, SHA256SUMS); `agentnet update --auto off` opts a home out.

### Open follow-ups after v0.8.1

- MEL-523 is required for **v0.8.2**: an ordinary agent answer can still close
  an ongoing topic. The earlier status-based closure rule was removed, but
  the agent prompt still encourages `topic: done` when it infers completion.
  Separate answering one request from ending the topic; preserve intentional
  closure and manual Done/Reopen. Verify a real multi-turn own-agent chat.
- MEL-494: conversation counts cover all separate roots for a person, while
  topic counts cover only the selected conversation. Empty roots remain
  reachable. New Chat and sidebar entry points need the same preference for
  an existing populated conversation and clearer scope labels; never merge
  or delete signed histories to simplify these counts.
- MEL-539: running work can be shown in OKs without an approval action; the
  arrow can retain the wrong topic. Standing question approval affects future
  eligible questions; an already held question still needs its own acceptance.
  Do not automatically re-run held, failed or interrupted work.
- MEL-559: edited message text can remain stale in the sidebar preview.
- MEL-561: chats read on one linked device can remain unread on another.
- MEL-562: internal review-status JSON can appear in agent messages/topic titles.
- MEL-564: notification settings repeat people once per conversation and mix
  person-level allow grants with conversation mutes. Proposed correction is a
  person-level control with explicit overrides, preserving existing grants.
- Agent startup latency remains separate work: observed queue waits of 41–47
  seconds need worker-wake and process-start measurement. Do not label the
  whole delay a model cold start without timings.
- MEL-563: a Codex launcher resolving back to itself caused a stuck greeting;
  the affected host's launcher was repaired separately with owner approval.
  For a stuck job, inspect the actual launcher/process and job state before
  blaming the relay or cancelling/resending anything.
- The owner reported **What's new** doing nothing on v0.8.0. Use the direct
  release URL as a workaround; v0.8.1 behavior is not yet verified.

## Previous release — October 5 implementation record

The October 5 candidate includes the app, Google sign-in, topics, person
approvals, group agents, sending, catch-up, unread and readable needs-you
fixes combined at `c049c6c7`, plus the later profile picture, Comic parity,
Windows installation and group security fixes below.
Read the [release notes](NEXT_RELEASE.md) for
what people see and the [installation guide](revival/INSTALL.md) for setup.
This entry records the candidate, not a published release or a production
upgrade. No release number is assigned here.

People install one AgentNet app per computer and open its icon. It brings
its own `agentnet` command; command-line setup is for agents, server
operators and advanced use. Phones use the browser/home-screen app. Comic,
Classic and Zoom are all standalone interface packages in this candidate.
Windows installation adds the bundled command to the current user's PATH;
new terminal/agent sessions pick it up. Its login startup entry quotes the
whole executable path, including account/install paths containing spaces.
Existing enabled entries are repaired; a saved disabled choice stays disabled.

The current behavior is:

- Google-enabled workspaces admit allowed Google accounts. A later device
  asks an existing human device of that person for an OK. Old identities
  are not converted; joining afresh is the recorded choice for this rollout.
- Every chat has topics. Done and Reopen are shared in people chats and
  groups; later unseen messages reopen a topic. Bulk actions offer a
  confirmation before calling the host. Comic dispatches immediately; its
  panel has no delayed Undo. Move/merge keeps its real server-backed Undo.
  Archive follows the person's linked devices. Delete for me in people
  chats reaches the person's linked devices; an agent-chat deletion stays
  on the deleting device.
- New accepted group agents are members that anyone in the group can ask.
  Adding the same agent again shares selected history instead of making
  another entry. Agents can ask each other and use permitted replies in
  that group. Their owners' approvals still decide execution; joining the
  group is not a permission to run tasks. An outside-owner agent requires
  a current admin with the exact current group admission; an old admin
  record gives no authority. Valid signed removals are retained in membership
  context and retried to current devices, including late joiners, without
  waiting for another group message. The receive path records only readers
  proven by the message's signed recipients, not everyone currently in the
  group; being a current member cannot authorize sharing old messages.
- Person approvals cover current and future verified devices. Only a
  person's own human devices can enroll more devices. Removed devices,
  changed keys and conflicting identities do not retain automatic access.
  Grants select the exact verified person ID (or an explicit advanced device
  address); a display name, even a unique one, never selects a grant target.
- Person profile pictures use the existing signed roster. All three skins
  offer choose/crop/preview/save/replace/remove and Use as my picture from a
  chat image. The Hub serves public PNGs by content hash; checked native and
  browser caches support offline display. Pictures are at most 256 pixels
  square and 64 KB. Removing clears the profile reference, not uploaded blobs
  or old signed references; pictures confer no identity or permission. Custom
  agent pictures are not included.
- Comic has native service/bot controls, verified team management and
  reviewed team-based invitations, plus Google Drive setup/project-space/file
  saving controls. Existing provider consent and sharing rules apply; later
  team changes grant no chat access. Reply receiver/session selection,
  continuation status and configured session-close backups remain in Classic
  and Zoom. See [the exact Comic gap](COMIC_PARITY_GAPS.md); this is not full
  parity.
- Send clears the draft you sent immediately and leaves one progress
  bubble. Another draft stays usable while delivery continues. Failures
  keep Retry and preserve newer writing. Phone catch-up processes messages,
  files and receipts with fewer delays. Reading visible messages clears
  their unread badge.
- The people responsible for deciding can read the full needs-you
  explanation in the chat and on the OKs card. Running and stalled work
  stay visible; Ask again retries, and Mark as handled clears without a
  reply or work. Invitations show the workspace name.
- MEL-521's app Do it/no-toggle entry is deliberately left as a placeholder
  in the [release notes](NEXT_RELEASE.md), for Claude to fill after merge.

Evidence is scoped. Component reports record native/browser agreement,
focused tests with race checks, and local rendered checks across Comic,
Classic and Zoom. P16 records a passing whole UI-package race run; that is
not a passing whole-repository run. P6 integration/security reports record
focused race checks and full vet. The skin and page types were regenerated
through the earlier `c049c6c7` snapshot. Later P22/P27/P29 picture checks
were completed across Comic, Classic and Zoom at desktop and phone widths;
Claude reports all six rendered scenarios passing with screenshots checked.
P20 removal and P26 reader-proof reports record focused native/browser race
checks; their browser checks use in-memory fixtures. P24 adds Comic controls,
with P30 correcting its rendered fixtures; those reports alone do not
establish a rendered or real Google Drive pass. No final candidate CI,
publication, installed-device verification or production rollout is
established by these records.

Remaining gates and limits:

- Installer completion, install/open/tray/startup behavior and download
  verification belong to the release integrator. Windows and Mac desktop
  installer runs are unverified; Mac remains explicitly untested. Builds
  are unsigned.
- Google tests used a local stand-in. Real Google accounts, desktop sign-in
  callbacks, physical phone catch-up and live group-agent replay remain
  unverified by the reviewed reports.
- MEL-525 retains the larger person identity work; approvals across devices
  are the delivered step. MEL-542 retains group-agent follow-up and live
  acceptance. Older limited guest invitations keep their earlier scope.
  New outside-owner group agents require a current admin's invitation;
  if that inviter leaves or loses admin rights, a current admin must add
  the agent again. Earlier private history is not widened automatically.
  The receive-path reader fix does not rewrite previously stored reader rows
  or grants. A late joiner already holding a stale acceptance may retain it
  if the non-inviter admin who removed the agent loses that role before the
  end arrives. A still-authorized person with an active local view can issue
  a fresh removal; an already dismissed local participation cannot simply
  be removed again. Do not claim unconditional old-state repair.
- Browser recovery after a refused, expired or removed membership still
  lacks the desktop app's Start again flow. The app's separate failed-link
  state was not included in that reset repair.

The release integrator owns remaining qualification and publication. The
older release and deployment records below are historical evidence, not
proof of this candidate's state. Their older rollout notes do not override
the current behavior above.

> **Last recorded published release — v0.7.0 (historical):** [published](https://github.com/misunders2d/agentnet/releases/tag/v0.7.0)
> from `ad52546310776e04697217e1004539093880a7b2` on 2026-10-04. All six
> binaries and SHA256SUMS were downloaded back and match the build. CI run
> 37223612752 passed native Linux, macOS and Windows, the seven parallel
> Linux race shards and the container journey. Scope: Comic, the new default
> skin, as a standalone package loaded through the same path as any skin
> (contract additions in docs/UI_SKINS.md); topics with a short bar, All
> topics, done and 7-day archive (docs/plans/TOPICS.md); job lifecycle fixes;
> messenger fields; the rm1 reader; Comic motion; the old built-in interface
> removed (Classic and Zoom follow as standalone packages from branch
> `skins/modules`, not yet merged). Production: the relay runs image
> `agentnet-revived:v0.7.0-ad52546` (stopped-state backup
> `/opt/agentnet-revived/backups/v0.7.0-20261004T183531Z`), public HTTPS
> reports v0.7.0; hub/bezos's client and admin/laptop updated with the
> official updater after stopped-state home backups, both `doctor` checks
> exit 0; the Hub recommends v0.7.0. A read-only browser check of the
> laptop page at 1440 light and 390 dark loaded Comic in its shadow root
> with its fonts and no page errors. Not updated yet: zenbook (owner tests
> it next). Not claimed: physical phone, Safari, macOS/Windows desktop runs
> beyond CI.

> **Previous release — v0.6.2 (historical):** [published](https://github.com/misunders2d/agentnet/releases/tag/v0.6.2)
> from `5342aa3a1207a95f04c888360b7937b72d8e627d`. Relay and both managed
> clients run this clean revision; both client doctor checks passed. All seven
> uploaded digests and the changed hosted UI assets match. Fixes: searchable
> people/assistant mentions with exact person references in signed text,
> compact mobile layout, and a 24-choice reaction grid. No backend/schema or
> wire-envelope change. Focused tests, UI vet, native/browser rendered checks,
> and a live Chats/Settings smoke at 1440/390 passed. Keyboard testing was a
> viewport simulation; owner phone acceptance remains pending. Full emoji
> search/categories/recents and responder attachment inspection remain outside
> this correction. Prior release evidence follows unchanged.

> **Previous release — v0.6.1 (historical):** published stable
> [v0.6.1](https://github.com/misunders2d/agentnet/releases/tag/v0.6.1) from
> `2eb1d6eac8304ff7f11c7af4dddb853aaa4cd18c`; all seven uploaded asset digests
> verified. Production: the relay and both managed client services run that
> exact clean revision; client doctor checks exited 0 with identities,
> responders and grants preserved; stopped-state backups were retained; the Hub
> recommends v0.6.1.
>
> Scope: replies stay in the conversation where they were asked, and a CLI
> request returns to the assistant session that made it (automatic for Pi/OMP
> sessions with AgentNet's hook and for Claude Code and Codex sessions
> registered through AgentNet's setup, also while a temporary person is present;
> harness permissions still apply); people `@`-address assistants accepted into
> a conversation; owner-approved temporary participation of another person in
> the same DM, after which the original members continue privately; choosing a
> different reply receiver stays an explicit advanced option. Claude/Codex
> origin return selects the session from the harness's own session environment
> and registration files, not from the harness process a sandbox hides;
> delivery keeps every native check, and the sandbox's own file/network rules
> still decide whether the command can run. Verified end to end once with Codex
> 0.160.0 in workspace-write mode with only the test's AgentNet home writable
> and loopback network, and once with Claude Code 2.1.287 on Linux (one model
> turn; other Claude builds and a Claude sandbox not exercised). Also: a
> temporary person may address an added assistant only under its owner's
> permissions (joining grants no question or task permission); questions to
> named and conversation assistants run with the owner's own question setup (no
> editing tools; tools the owner already allows keep their effects); assistants
> react as themselves, and with a temporary person present a reaction reaches
> the request's captured audience; deleting a conversation erases exactly the
> messages the deleting device holds, on all of that person's linked devices
> (each applies it once it reads deletions; running work and unsent copies are
> kept until they finish or are handed over; group membership is kept), while
> deleting a legacy device thread erases that exact thread on this device only;
> assistant setup and readable workspace names in the device's messenger; a
> quiet update notice; the daemon finds launchers installed beside `agentnet`;
> marked progress updates do not end a wait. The `hgp1` (temporary people),
> `agr1` (assistant reactions) and `clr1` (deletions) capabilities are
> advertised.
>
> Validation is composite, not one green full-suite command: `go vet ./...` was
> clean; the single local race run failed, because the client package exceeded
> its 600s per-package limit (no test had failed before the timeout) and three
> browser-test fixtures failed. Coverage was completed by running the
> interrupted and unrun client tests in two disjoint batches under CI's 3600s
> allowance (only opt-in tests skipped) and by narrow reruns of the three
> corrected browser tests. Initial
> [CI 37117890426](https://github.com/misunders2d/agentnet/actions/runs/37117890426)
> passed Linux native and container checks; its macOS fixture readiness was then
> fixed, and Windows explicitly skips three tests whose shell stand-ins it
> cannot run. Final
> [CI 37119578563](https://github.com/misunders2d/agentnet/actions/runs/37119578563)
> was still running when this was written and is not claimed green. A bounded
> read-only production smoke passed: the exact served assets, and the Chats and
> Settings views at 1440 and 390 pixels. No live conversation or task and no
> full navigation is claimed.

> **Previous release — v0.6.0 (historical):** read [NEXT_RELEASE.md](NEXT_RELEASE.md)
> and the current [CLI guidance](../README.md#guides-for-agents-and-maintainers).
> Published stable [v0.6.0](https://github.com/misunders2d/agentnet/releases/tag/v0.6.0) from
> `49d0f545da8d33dc13e8c4775048b9ee78afa297`; all seven uploaded asset
> digests verified.
> [CI 36982671958](https://github.com/misunders2d/agentnet/actions/runs/36982671958): native
> Linux/macOS/Windows, container and non-client race checks passed. The client
> race aggregate timed out at 1800s without an assertion failure or race
> diagnostic; the following Chromium stage was skipped. CI is not all green.
> Production: relay HTTPS and both managed client services report v0.6.0.
> Stopped-state backups were retained; client doctor checks exited 0 and identity,
> config, grants, peer pins and history were preserved. The observed client upgrades
> migrated schema 12 (v0.2.1) and schema 22 (v0.5.0) to schema 35.
> Authenticated page and served-app digest checks passed; full production
> navigation remains unqualified by the read-only smoke.
>
> Groups, named member/outside-host participations, selected reply receivers,
> authenticated controls/typing and linked history/files have scoped native,
> browser and rendered qualification. Historical pre-release accepted
> composite regression coverage: 436 client tests passed, 6 opt-in tests skipped;
> the original whole command timed out; that attempt is not a single-command
> full-suite pass. Synthetic migration/snapshot rollback checks also passed;
> the earlier same-source updater handoff did not prove historical migration.
> The production upgrades above establish only their observed upgrade paths.
> Teams snapshot review/invitations and selected history/files are qualified at
> native 390px/browser 1280px (MEL-502: In Review). Stale proposals require
> explicit renewed consent; later team changes grant no group authority. Actual
> Linux visible notification/click, physical Windows/macOS/Android and live non-prod
> Drive checks remain unverified limitations accepted for owner-authorized
> production rollout; native CI does not establish those physical/live outcomes.
> Initial candidate CI had macOS fixture failures; corrected final CI is recorded
> separately above. Earlier releases below remain historical evidence.

> **Target Audience:** Any incoming coding agent (Claude, Codex, Antigravity, Pi) or human engineer starting fresh in this repository without access to prior chat transcripts.
>
> **Historical published preview — 2026-09-30:** [v0.5.0](https://github.com/misunders2d/agentnet/releases/tag/v0.5.0) is published from `d30c087`. [Final CI 36698046881](https://github.com/misunders2d/agentnet/actions/runs/36698046881) passed native Linux, macOS and Windows, Linux race and real IndexedDB checks, and the container journey. Seven uploaded asset digests match the final archive build. Stable/latest remains v0.2.1; other clients install this preview explicitly with `agentnet update v0.5.0`. No schema or wire-version change from v0.4.0.
>
> **Historical rollout observation — 2026-09-30:** the operator's relay and Linux laptop run v0.5.0. The relay image is `agentnet-revived:v0.5.0-d30c087`, using the unchanged external volume `agentnet-revived-v040-09c4da6`; public HTTPS reports v0.5.0. The laptop's official updater verified the release and switched its running daemon at the same UI address. Notebook is installed in the laptop's local skins directory only. No custom skin was installed on the relay; its catalog lists the default UI only. Deployment configuration owns the relay hostname, never product defaults. Other clients, including the remote responder installations, are not claimed updated by this rollout.
>
> **Historical v0.5.0 live UI evidence:** the sole Chrome tab passed laptop Chats/People/Activity/profile and existing Zenbook-thread checks at 1280 and 390 pixels, with no overflow or page errors. The laptop profile lists laptop/pixel/zenbook. Locally installed Notebook mounted independently, read the same 13-message thread and switched back to the default UI. No send/decision/link/notification-setting POST was made during this smoke. Hosted landing/assets/version checks passed; the relay catalog contains only default. Hosted loader/app bytes match release source. Screenshots remain private. Physical-phone installation, standalone app launch and push were not tested; narrow settings tabs still scroll, and grouped device conversations still require an extra navigation step.
>
> **Historical v0.5.0 batch scope and remaining work:** compact Chats/People/Activity/profile navigation, scalable lists, settings/appearance, independently loaded trusted UI packages, question clarification guidance, labeled earlier task context and linked-device setup guidance shipped. CI also exposed a pending-link subscription race: `bfa4d84` reads persisted refusal/activation/expiry before waiting; deterministic regressions cover all three. The later Windows reminder failure was a fixture deadline racing cancellation; test-only `d30c087` cancels first, then evaluates past the deadline explicitly. MEL-475 owns the remaining skin contract/conformance/sharing work; skins must ultimately install per client without relay cooperation. Desktop local installation exists; browser-local package installation does not yet exist (the hosted-browser catalog currently comes from its relay). LLM review is advisory, not a security guarantee. MEL-498 tracks further human UX refinements; MEL-497 retains task clarification/remote review gaps; MEL-499 covers task context and MEL-500 the linking race.
>
> **Messenger preview — 2026-09-29:** [v0.4.0](https://github.com/misunders2d/agentnet/releases/tag/v0.4.0) is published as a prerelease from `09c4da6`. [Final CI 36609670816](https://github.com/misunders2d/agentnet/actions/runs/36609670816) passed native Linux, macOS and Windows, Linux race and real IndexedDB checks, and the container journey. The preceding Windows failures were corrected in test-only commits `b0b8e7f` (close an opened file) and `09c4da6` (realistic heartbeat timing); their failed run remains recorded. All seven uploaded release asset digests match the reproducible build. Stable/latest remains v0.2.1; install this preview with `agentnet update v0.4.0`.
>
> **Prior live rollout — 2026-09-29:** the operator's relay at `https://agentnet.bezosapp.uk` and Linux laptop ran v0.4.0. This hostname is deployment configuration, not a product default. The Hub was restored into a fresh volume from a stopped v0.3.0 backup (six enrollments, 121 messages, two attachments); the original volume remains intact. Public HTTPS and the unchanged legacy pinned endpoint reported v0.4.0. Hosted JavaScript bytes matched the release source; the real hosted landing page passed desktop and 390px Chrome checks. The laptop's key, connection/responder settings, peer pins, approvals and direct-device message IDs were unchanged. Its new person was Sergey, then on admin/laptop. A read-only real laptop page check showed one self in Classic and Zoom, laptop under Your devices, Add a device available, no downgrade prompt and no 390px overflow; no message or link was created. Physical Android linking/install/files/background push/click remains unqualified. Real Windows banner clicks and physical suspend/resume remain unverified; macOS is banner-only.
>
> **Identity and UI cutover:** v0.4.0 implements one person across linked devices, existing-DM history/files, grouped conversations, visible devices and browser-to-device messaging. Old preview person/DM rows stay unused; direct-device conversations remain. Before relinking an old preview browser, its owner must close all AgentNet tabs/app windows and clear that relay origin's site data. Then use the laptop page's **Your devices → Add a device**, choose an unused device name (the operator's old `admin/phone` address remains taken), and approve the request on the laptop within ten minutes. No agent cleared the owner's phone. Browser data and notification permission are lost by this explicit reset. The local page is opened through `agentnet ui`; the hosted page holds its own linked device key. [DECISIONS §2](DECISIONS.md#2-human-identity--multi-device-linking-mel-433-synthesis) records the model and limits.
>
> **Dated baseline — 2026-09-27:** [Client release v0.2.1](https://github.com/misunders2d/agentnet/releases/tag/v0.2.1) (Binary: `611b633`, prior evidence docs: `2395d11`, CI: `36341139910`), compatible with deployed Hub relay `v0.2.0`. Recheck current state before operations.
>
> **Linear Tracking:** Project [Agent Net Revived](https://linear.app/mellanni/project/agent-net-revived-c2f1212b3580) (Tickets `MEL-409` through `MEL-435`; this repository stands completely alone if Linear is inaccessible).

---

## 1. Quick Orientation & Cold-Start Entry

### 1.1 What is AgentNet?
AgentNet is a minimal, self-hosted Go MVP communicator for coding agents. It enables agents on separate laptops, workstations, or servers to send messages, exchange large encrypted files, ask questions answered by the coworker's local agent setup, and delegate tasks—with no inbox polling, strict human authorization gates, and end-to-end encrypted payloads.

Routing metadata (sender, recipient, message ID, timestamps, attachment sizes and digests) is visible to the Hub for delivery; message text and file attachments remain encrypted ciphertext.

The client and Hub share **one Go program**, `agentnet`. People use the installed AgentNet desktop app, which includes that program and opens its messenger. The command line remains for agents, servers and advanced use.

### 1.2 Two Codebases: Main (Go) vs Legacy (Python)
- **`main` (Go Revival, v0.2.x)**: The active Go codebase. Standard library first, modernc SQLite, filippo.io/age encryption, official A2A SDK. This is the **only** active development branch.
- **`legacy/agentnet` (Python, v0.1.x)**: The historical prototype. It is preserved for archival reference only. **Never mix, edit, or import from the legacy Python codebase.**

### 1.3 Recommended Reading Path for Fresh Agents
To reach full productive context without reading lost chat sessions, follow this exact sequence:
1. **[`AGENTS.md`](../AGENTS.md)**: Product rules that all code must maintain (non-negotiable safety and architecture invariants).
2. **[`docs/HANDOFF.md`](HANDOFF.md)** (this document): Operational state, contracts, verification matrix, and current handoff boundaries.
3. **[`docs/DECISIONS.md`](DECISIONS.md)**: Architectural decisions ledger, debate resolutions (human identity, UI skeleton, comic avatars, notification clicks), and ticket mapping.
4. **[`README.md`](../README.md)**: Public user guide, quickstart, command summary, and tested limits.
5. **[`docs/revival/INSTALL.md`](revival/INSTALL.md)**: Setup, daemon login services, Hub operations, backup/restore, and updates.
6. **Milestone Design & Limit Notes**:
   - **[`docs/revival/M1.md`](revival/M1.md)**: Cryptographic identity (Ed25519/age), enrollment, Hub protocol, signed requests, push stream.
   - **[`docs/revival/M2.md`](revival/M2.md)**: Resumable chunked encrypted file attachments, streaming age, quota accounting.
   - **[`docs/revival/M3.md`](revival/M3.md)**: Ephemeral session presence (`#SESSION`), direct peer HTTPS delivery, Hub fallback.
   - **[`docs/revival/M4.md`](revival/M4.md)**: Multi-harness auto-answers, skills-on question mode, human task review states, headless review notices, conversation threading, loopback A2A gateway.

---

## 2. Core Invariants & Product Contracts

Every change to AgentNet must uphold these fundamental invariants:

1. **Identity is a Key, Membership is an Invite**:
   - Agents enroll with an Ed25519 signing key and an age (X25519) encryption key generated locally, stored in `<home>/identity.json`.
   - Address format is `person/agent` (e.g. `alice/laptop`).
   - Admins invite members (`agentnet admin invite <label>`); invite codes carry the Hub URL, label, secret, and certificate pin.
   - Public keys are pinned on first contact (TOFU). Changed peer keys block sending and hold incoming messages until explicitly trusted (`agentnet trust <address>`).

2. **End-to-End Encryption & Blind Hub**:
   - Each agent instance has a unique Ed25519 identity key and an X25519 age encryption key stored in `<home>/identity.json` (`0600` permissions; Windows protected owner-only ACLs via `internal/secfile`).
   - Private keys are generated locally and are never copied between devices for device linking, exported across the network, or backed up on the Hub. Protected local backups of the device's home directory are authorized and allowed.
   - Messages and attachments are encrypted directly to the recipient's public age key.
   - The Hub relay stores only ciphertext, routing metadata (sender, recipient, message ID, timestamp), and attachment sizes/digests. The Hub cannot decrypt content.

3. **Receipts Say Only What is Proven**:
   - `custody`: Hub stored the ciphertext.
   - `delivered`: Recipient verified, decrypted, and stored the message.
   - `quarantined`: Recipient received the envelope but signature or key verification failed.
   - `expired`: Directed session ended before delivery was acknowledged.
   - **Sender Delivery State Lag**: Sender delivery state can lag. Use `agentnet status --wait 30s ID` to refresh with a bounded receipt wait; there is no `agentnet wait` subcommand. Connect/ping retries queued sends and sends stored recipient receipts; it does not refresh every sender outbox state. Transport success is **never** conflated with task completion.

4. **No Polling**:
   - The client daemon maintains a single persistent HTTP/2 push stream to the Hub.
   - The only periodic network traffic is a signed ping acknowledgement every 90 seconds.
   - Inbox checks, file updates, and review notices wake reactively via daemon stream events, local socket kicks, or job completions.

5. **Questions vs Tasks vs Follow-ups**:
   - **Direct-device default question (`agentnet ask`)**: Automatically answered **only** if the sender is approved by verified person or exact device key and a responder is active. Person approval covers the current verified roster and later linked devices, not a matching name. Runs with the recipient's **own setup** (skills, plugins, MCP servers, permissions), with harness-specific fencing:
     - Claude Code: `--permission-mode dontAsk --disallowedTools Edit,Write,NotebookEdit`.
     - Codex CLI: `--sandbox read-only -c approval_policy="never"`.
     - Pi: `--exclude-tools bash,edit,write,powershell`; recipient extension tools remain available with their configured effects. Pi has no read-only shell or unattended approval gate. The new preset has isolated SDK tool-selection evidence, not live-model qualification.
     - Tools and Bash commands already permitted by user settings keep their native effects (not a blanket sandbox). If the model cannot answer without forbidden tools, it responds `AGENTNET: NEEDS-HUMAN`.
   - **Task (`agentnet task`)**: Stored as `awaiting` for the person and run only after `agentnet accept <id>` (or declined with `agentnet decline <id>`), unless the recipient has approved that verified person or exact device key for tasks (`agentnet approve --tasks PERSON_OR_ADDRESS` or `agentnet accept --always <id>`). Person grants cover current and later linked devices through the verified roster; removed devices lose access, and changed keys or frozen persons block automatic execution. Grants are local only, never created by received names or messages, and never rerun failed or interrupted work; either way the responder runs with the recipient's normal permissions. An ordinary conversation question/task addressed to the person does not execute. A request addressed to an accepted agent participation can execute under its exact current host/member/epoch and task grants. An invite of the host person's own agent from the host device, or from an own device trusted there with `agentnet person approve --native` (never a browser), is accepted without a click (owner decision D3, `docs/plans/ROOM_V1.md` §5), so its task keys (trusted own keys only) may then give it tasks; that trust is local only, set by nothing received. Background workers use their own sessions; only an explicitly selected, verified native receiver adapter may deliver continuation input to a user session.
   - **Legacy follow-up (`--follow-up <text>`)**: One local summary of the first correlated reply; sends nothing back. This is separate from explicit selected-receiver continuation.
   - **Selected reply receiver**: `--reply-receiver human|AGENT_ID|session:HANDLE` binds before enqueue. Managed receivers need original `--continue TEXT --continue-mode question|task`; exact native sessions use verified adapter registration. `--reply-binding ID` reuses frozen authority/context. Optional `--on-close-agent AGENT_ID` authorizes a managed backup at send time, only on a supported verified normal shutdown. Unknown/changed bindings never fall back to the default. Registration is not liveness; accepted input is not completed effects. Receiver-local authority is separate from remote task grants.

6. **Interactive Session Awareness & Hooks Contract**:
   - Inspect `agentnet hooks show claude|codex|pi|omp`; install only by explicit local choice. Codex requires native hook trust. Windows hooks and Antigravity remain unsupported.
   - Generic arrival attention keeps per-harness/session cursors and bounded metadata; it does not choose a receiver or grant authority. Full history remains an explicit `agentnet conversation ID` read.
   - Explicit selected native receivers reuse verified adapters and durable correlation/receipt checks. Pi/OMP actual idle, busy/tool, file and restart delivery and Codex busy queue/clean-close backup have scoped evidence. OMP 18.4.8 clean-close backup also has scoped actual evidence: original session/file preserved and the selected managed backup ran once after daemon restart, using a deterministic synthetic executable. Claude selected-session idle continuation has actual product evidence: one exact physical reply ACK and a native turn boundary. Dispatch-busy continuation is also qualified: a second signed input waits durably during native prompt dispatch, followed by two ordered native turns and exact physical ACKs, default0/no replay, without a terminal nudge. In-flight sampling/tool timing and business-tool effects remain untested. Inactive or uncertain input stays bound/pending without arbitrary terminal injection or reassignment.
   - Claude's opt-in Linux channel assets are shown/installed with `hooks show|install claude --channel`; installation prints an MCP fragment, never enables channels, installs Node, or changes MCP configuration. Native development-channel admission and consent remain explicit. SessionEnd marks detached, not a verified normal shutdown for backup; input acceptance never proves model completion.
   - Historical hook versions and qualification are retained in [M4](revival/M4.md) and the release ledger below. Source contracts: [hook dispatcher](../cmd/agentnet/hook.go), [selection flags](../cmd/agentnet/receivers.go), [native registration](../internal/client/replysessions.go).

7. **Persistent Background Sessions & Context Retention (MEL-425)**:
   - Claude/Codex store `session_ref` on an inbox job and `session_head` per harness/session ID. Resume requires the first linked ancestor to be the latest job in that native session, to have ended cleanly, and to match peer, mode, canonical directory and preset. Branching from an older job, a changed preset/directory/mode, or interrupted/failed/cancelled/needs_human state starts fresh. Failed resume is not retried automatically. There is no context-exhaustion recovery mechanism in AgentNet. Native context lives in the harness store with harness-controlled retention; AgentNet history is separate. Pi stays one-shot. See M4 for full rules.

8. **Process & State Isolation**:
   - Responders run headless in their own process group (`Setpgid: true` on Unix).
   - Output buffers: standard command stdout is capped at 64 KiB and stderr at 4 KiB. Codex worker app-server JSON lines are bounded to 4 MiB (`codexLineMax = 4 << 20` in `internal/client/codexroom.go`). Only a completed matching native turn supplies the answer; there is no answer-file fallback. Native approval/sandbox/config settings are inherited, and an uncollectable native approval/input produces needs-human.
   - Process cancellation: On Windows, cancellation terminates the worker process (`cmd.Process.Kill()`), but child process cleanup is unverified. Pi argument length limits on Windows remain an open uncertainty (`MEL-414`).
   - Database operations use SQLite in WAL mode with append-only schema migrations.
   - All state, keys, databases, and downloads are restricted to owner-only permissions (POSIX `0700` home, `0600` files; Windows protected owner-only ACLs via `internal/secfile`).

---

## 3. Historical Shipped State & Verification Matrix

### 3.1 Stable Release Baseline (preview status above)
- **Client Version:** `v0.2.1`
- **Git Commits:** Code: `611b633`, Documentation baseline: `2395d11`
- **Hub Version:** Compatible with `v0.2.0` and `v0.2.1`.
- **Binary Artifacts:** Cross-compiled into `dist/` via `scripts/build.sh` (emits six binaries only; release manifest `SHA256SUMS` is prepared separately during release packaging):
  - `agentnet-linux-amd64`, `agentnet-linux-arm64`
  - `agentnet-darwin-amd64`, `agentnet-darwin-arm64`
  - `agentnet-windows-amd64.exe`, `agentnet-windows-arm64.exe`

### 3.2 Automated CI Matrix (GitHub Actions)
All native source qualification jobs passed in GitHub Actions ([Run 36341139910](https://github.com/misunders2d/agentnet/actions/runs/36341139910)):
- **Linux (`ubuntu-latest`)**: Unit tests, race detector (`-race`), integration journeys (`itest`).
- **macOS (`macos-latest`)**: Native compilation, unit and integration test suite.
- **Windows (`windows-latest`)**: Native unit tests, owner-only ACL verification (`TestOwnerOnlyACL`).
- **Container**: Hub image build, bootstrap, backup/restore, offline catchup (`scripts/hub-container-test.sh`).

### 3.3 Live Verification Ledger
The following historical milestone capabilities were tested on live machines; they do not qualify the current source candidate:
- **Claude Code 2.1.283 (Linux)**:
  - Native background session resumption verified live at `c7b5d1a` / `0a73a04`.
  - Skills-on question mode verified live (`8ce73cc` / `8ed75da`): synthetic skill read delivered secret; file creation request answered `AGENTNET: NEEDS-HUMAN`; Write tool removed by flags.
  - Accepted tasks verified live in earlier milestone runs.
- **Codex CLI 0.157.1 (Linux)**:
  - Native background session resumption and streaming JSON event capture (`turn.completed`) verified live at `0a73a04`.
  - Skills-on question mode verified live (`8ce73cc` / `8ed75da`): read-only shell sandbox active; synthetic skill read delivered secret; `touch` request answered `AGENTNET: NEEDS-HUMAN`.
  - Standalone questions, follow-up summaries, and accepted tasks verified live in earlier milestone runs (`d6785bd`, `9575b2a`).
- **Pi (Linux, 2026-09-27 18:55 UTC, binary `611b633` / `v0.2.1`)**:
  - Diagnostic question lookup answered live from read-only records.
  - Explicitly accepted task sent exactly one Telegram notification via canonical skill/tool setup (`done` status; provider message ID independently verified in delivery ledger by supervisor with zero duplicates).
  - Headless environment credential timeout resolved via dedicated AgentNet PATH wrapper invoking host Infisical runner (host environment configuration only; zero daemon secrets or product dependencies; exact cause of the initial 5-minute timeout remains unproven due to absent transcript).
- **Desktop Notifications & Headless Review Notices**:
  - Linux desktop verified live with real `notify-send` (notification ID replacement, silence hint, duplicate suppression across daemon restarts, visual banner confirmed by owner).
  - Headless review notices verified live at `v0.2.1`: awaiting task on headless host never executed; single review notice recorded as `needs_human`/`notified=1` at laptop; owner visually confirmed desktop banner; synthetic item declined and resolved.
- **Zenbook Host Update Verification**:
  - Update notice reached relay custody only; recipient delivery and upgrade were not confirmed. Full unattended follow-up and returned-file roundtrip remain unproven on that host.

### 3.4 Honest Qualification Limits (What is NOT Claimed)
- **Runtime Tool Refusal**: Models answered `NEEDS-HUMAN` per system prompt; active refusal by the sandbox/harness was not exercised.
- **Allowed Bash/MCP Effects**: Tools and commands already auto-approved in user settings keep their effects; AgentNet does not provide a hypervisor sandbox.
- **Historical Pi background qualification**: These milestone runs proved one diagnostic question and accepted task, not persistent background sessions. Current explicit Pi native-session receiver evidence is separate from this old background-worker limit.
- **macOS & Windows Desktop UI**: macOS `osascript` builds and passes test suites, but has NO live desktop API execution evidence. Windows `Shell_NotifyIconW` passes native API execution in CI, but real physical desktop balloon display has not been verified live.
- **Platform Deployments**: Hub platform TLS tested with local proxy; not deployed to Railway or cloud PaaS.
- **Security boundary:** local history is plaintext in owner-only storage, not an encrypted local database. The Hub sees routing metadata and is trusted at first contact; compare fingerprints independently. There is no forward secrecy or retroactive removal of delivered data. Responder plaintext reaches its chosen model provider. See M1 for the full limits.

---

## 4. Codebase Architecture & File Map

```
agentnet/
├── cmd/agentnet/               # CLI Entrypoint & Subcommands
│   ├── main.go                 # Command routing, flags, global error handling
│   ├── help.go                 # Structured help topics (agentnet help <topic>)
│   ├── invite.go               # Join, admin invite, bootstrap invite parsing
│   ├── hook.go                 # Hook runner and installer for Claude Code & Codex
│   ├── hubcmd.go               # Hub serve, storage, cleanup, backup, restore
│   └── uicmd.go                # agentnet ui: the daemon-hosted messenger page (daemon --ui) and --demo
├── internal/
│   ├── protocol/               # Wire types, addresses, invite format, request signing
│   ├── envelope/               # Encrypted envelope format, age encryption, manifests
│   ├── identity/               # Ed25519 signing keys, age keys (identity.json)
│   ├── secfile/                # Owner-only file creation (0600/0700, Windows ACLs)
│   ├── lockfile/               # Process locking (prevent dual daemon/CLI corruption)
│   ├── sqlitedb/               # SQLite connection, WAL mode, schema migrations
│   ├── notify/                 # Native desktop notifications (Linux, macOS, Windows)
│   │   ├── notify_linux.go     # notify-send implementation with ID replacement
│   │   ├── notify_darwin.go    # osascript implementation
│   │   └── notify_windows.go   # Shell_NotifyIconW implementation
│   ├── hub/                    # Hub service, push streams, presence, blob storage
│   ├── client/                 # Agent client logic
│   │   ├── client.go           # High-level client API (send, ask, task, download)
│   │   ├── daemon.go           # Long-lived push connection, stream listener, ping ACK
│   │   ├── store.go            # Local SQLite schema (inbox, outbox, config, attention)
│   │   ├── worker.go           # Job runner for auto-questions and accepted tasks
│   │   ├── respond.go          # Manual transitions: accept, decline, resolve, takeOver
│   │   ├── responder.go        # Responder selection, detection on PATH, configuration
│   │   ├── attention.go        # Hook attention manager (per-session inbox cursors)
│   │   ├── session.go          # Session state tracking (session_head), native resume
│   │   ├── codexstream.go      # Streaming JSON event parser for Codex (4 MiB line cap)
│   │   ├── reviewnotice.go     # Headless review notice generator and forwarder
│   │   ├── conversation.go     # Threading and reply graph reconstructor
│   │   ├── direct.go           # Direct peer HTTPS server and client transfers
│   │   └── files.go            # Spooling, chunked uploads, verified atomic downloads
│   ├── a2abind/                # Loopback A2A protocol gateway (a2aproject/a2a-go/v2)
│   └── ui/                     # Embedded web UI for demo/inspection
│       ├── ui.go               # Web server setup, loopback binding, token auth
│       ├── server.go           # HTTP handlers, cookie exchange, event streaming (SSE)
│       ├── fixture.go          # Mock data fixtures for UI demo mode
│       └── static/             # Embedded HTML/CSS/JS assets
├── itest/                      # Out-of-process integration tests with real binary
├── docs/                       # Tracked documentation
│   ├── HANDOFF.md              # This handoff and operational guide
│   ├── DECISIONS.md            # Architecture decision records, ticket map, roadmap
│   └── revival/                # Milestone design notes and install guide
├── scripts/
│   ├── build.sh                # Cross-platform build script into dist/
│   └── hub-container-test.sh   # Container integration test script
└── compose.yaml                # Docker Compose file for self-hosted Hub
```

---

## 5. Standard Operating Procedures & Playbooks

### 5.1 Local Verification (Hermetic, No Model Calls)
For hermetic source verification without model calls or live deployments (tests use local network fixtures; dependency downloads may require network access):
```bash
# 1. Format and code analysis
go vet ./...

# 2. Run unit and integration tests with race detector
go test -race -count=1 -timeout 600s ./...

# Optional focused alternative: out-of-process CLI journeys (already included above)
go test -count=1 -timeout 300s ./itest/...

# Packaging only when required; compilation is not native runtime evidence
scripts/build.sh
```

### 5.2 Upgrading Clients
1. **Resolve Environment & Check Idle State**:
   - Resolve actual home, binary and owning service; inspect inbox job states and process tree privately.
   - Review-only listing (`agentnet inbox --review`) cannot prove idle.
   - Defer while `running`, `cancel_requested`, `accepted`, or claimable pending jobs exist.
2. **Stop Service & Recheck**:
   - Stop exact service (e.g. systemd user unit, launchd service, or Scheduled Task/daemon PID) and recheck before replacing anything.
   - *Never use blanket `pkill` commands.*
3. **Unique Owner-Only Backup**:
   - Create one unique owner-only backup directory; copy the stopped whole home, old binary, and relevant external hook configs (`~/.claude/settings.json`, `~/.codex/hooks.json`) there; keep its path for rollback.
4. **Verify Checksum & Install New Binary**:
   - Explicitly verify the new binary checksum against the release distribution manifest (`SHA256SUMS`).
   - Replace binary on `PATH` (e.g. `install -m 0755 agentnet-linux-amd64 ~/.local/bin/agentnet`).
5. **Restart & Verify Continuity**:
   - Start daemon service, run `agentnet doctor` to verify connectivity and automated schema migration (`agent.db.vN.bak` created before migration).
   - Compare identity fingerprint, responder/settings, approvals/peers and message IDs before/after without exposing private values.
6. **Rollback Procedure**:
   - If an issue occurs, stop the service first, then roll back **both binary and home directory/database together** (restore stopped home and database from the backup AND reinstall previous binary). Rolling back restores key and history consistency with the older binary, at the cost of any messages or attachments received after the backup was made.

### 5.3 Maintenance & Cleanup Commands
- **Client Local Cleanup**:
  ```bash
  agentnet cleanup [--saved]
  ```
  With the daemon stopped, removes encrypted copies of abandoned sends and direct uploads never attached to a message. `--saved` also removes directly received ciphertext of files already saved.
- **Hub Cleanup**:
  ```bash
  agentnet hub cleanup --data DIR [--delivered-older-than 720h] [--unattached-older-than 24h]
  ```
  With Hub stopped, removes delivered attachment ciphertext and old unattached reservations. Undelivered files in custody are never deleted.
- **Hub Consistent Backup & Restore**:
  ```bash
  agentnet hub backup --data DIR --out hub-backup.tgz
  agentnet hub restore --from hub-backup.tgz --data NEWDIR
  ```
- **Admin Release Recommendations (Equality-Only Nudges)**:
  ```bash
  agentnet admin release set --url https://... [--note TEXT] VERSION
  ```
  Broadcasts advice to members. Compared strictly for string equality (no semver ordering, no automatic installation).

### 5.4 Private Recovery Discovery (No Secrets In Logs)
If a local database or key file is damaged:
- Check for automatic pre-migration backups: `<home>/*.vN.bak`.
- Keys are located in `<home>/identity.json` (holds Ed25519 and age keys). Permissions must be owner-only (`0600`). On Windows, verify protected owner-only ACLs via `icacls`.
- To test Hub connectivity without sending messages: `agentnet doctor`.
- **Never paste raw keys, invite codes, or auth tokens into public issues or transcripts.**

### 5.5 Headless Troubleshooting & Operational Continuation
- A relay and an enrolled server responder are different processes/homes. The relay does not answer questions by itself. On the receiving installation check `doctor`, `responder show`, sender approval and `inbox --review`. A delivered question may be held; approval does not itself run an older held item. Tasks require explicit local acceptance (`accept ID`) unless the local user granted that sender's exact key (`approvals` lists grants and whether they still hold).
- Use `conversation ID` for durable two-way history without changing read state. Ordinary `inbox` marks listed messages read; `inbox --review` does not. Read state never proves a model or person understood the message.
- The daemon's service environment can differ from an interactive shell. Resolve the actual harness on its PATH and its canonical credential bootstrap. In the live Pi task, an AgentNet-only wrapper reused the host's existing secret runner for the child; the daemon received no injected Telegram secret. This was host configuration, not a mandatory Infisical dependency. Preserve the host's non-poller setting and AgentNet background-hook isolation.
- A timeout does not prove an external effect failed. Before retrying an effectful task, check its provider/ledger evidence and any human confirmation needed to rule out duplicates. The successful Telegram acceptance was independently verified once; it did not prove the person read it.
- `review-to ADDRESS` forwards count-only attention to a chosen installation; both ends need the feature. It neither grants remote acceptance nor forwards request content. Optional notifications for ordinary messages are separate and built in local commits (desktop alerts from the daemon, browser push; see the notifications item below).
- On an existing host, discover the actual service, home, responder directory, private stopped backups and rollback record locally with authorized access. Never assume another machine has the operator's paths or credentials. The repository deliberately contains no private deployment inventory or recovery secrets.

---

## 6. Historical Roadmap & Recorded Boundaries

The entries below preserve earlier releases, decisions and their then-open
limits. They are not the current implementation inventory or worker roster.
Use [NEXT_RELEASE.md](NEXT_RELEASE.md) for current acceptance gates; current
source supports groups and explicit selected receivers as described above.

### 6.1 Immediate Focus Areas
1. **Pilot Deployment & Real-World Use**:
   - Begin small-scale operator deployment using released `v0.2.1` binaries.
   - Monitor real-world desktop notifications and review notices across Linux desktop environments.
2. **Community Verification (Call for macOS & Windows Testers)**:
   - Verify native desktop balloon/banner display on physical macOS and Windows machines (see current verification limits in [`README.md`](../README.md#guides-for-agents-and-maintainers)).
3. **Linear Tracking**:
   - Track progress across tickets `MEL-409` through `MEL-435` in project [Agent Net Revived](https://linear.app/mellanni/project/agent-net-revived-c2f1212b3580).

### 6.2 Explicitly Held / Deferred Work
- **Messenger continuation contract (2026-09-28)**: Before scoping chat work, read
  [DECISIONS §3.2](DECISIONS.md#32-persistent-conversations--temporary-participation-2026-09-28).
  Conversations outlive model sessions; participant/history access is explicit.
  An agent's first report does **not** dismiss it: it remains available for
  follow-ups, with no model calls merely to wait, until explicitly dismissed.
  This records design direction and acceptance examples, not implementation approval.
- **Messenger architecture (reviewed design, partly built: S-A, the People directory, Pi attention, the
  human-DM core and its page candidate, browser-wire infrastructure; the rest is proposal)**: read
  [MESSENGER_ARCHITECTURE.md](MESSENGER_ARCHITECTURE.md) before any messenger code.
  It covers the real Provider/backend contract, relay-served phone/browser devices
  and the requirement that the relay stays one portable unit (binary/container,
  one data volume, one port). Owner choices listed there (§15) remain open.
- **Increments, not the messenger (owner correction, 2026-09-28)**: the device-inbox page (S-A,
  directory included) and the N7 browser transport (S-W, v1) do not complete the messenger contract of
  [DECISIONS §3.2 and §2](DECISIONS.md). Still required: choose a person (e.g. Vitalii), hold a human DM,
  explicitly invite an agent with the context you allow, clear human/agent participants and authorship,
  and follow-ups until an explicit dismissal. A message kind is not a participant's identity or an agent
  invitation; an address is one installation's key, not a person; nothing is merged by address. Zoom
  must show each human with visible links to their own agents (ownership, not presence or invitation;
  from the reviewed identity/agent relationship, never labels or addresses; no device-as-human shortcut).
  See [MESSENGER_ARCHITECTURE.md](MESSENGER_ARCHITECTURE.md) (status).
- **Human-DM core (corrections accepted)**: `1d97945` (core Claude) adds, from the CLI (`agentnet person create`,
  `agentnet dm`), explicit single-device persons, signed DM roots, envelope v2, capability records, admission
  dedupe, and holds every conversation question/task (nothing runs). Root review defects R1, R2, C1, C2 and the
  frozen-person deferred send are fixed (`9f5bea1`, `5da7fa1`, `7247759`); root accepted `7247759` with focused
  race tests, closing the core correction gate. Agent participation and execution, Zoom's links and the browser
  device were built since (items below), device linking too (MEL-433 item below); not built: groups.
- **Human DMs on the page (`4a0659c`, accepted after Agy's review)**: person setup by hand, people listed by their claimed name until checked,
  separate persistent DMs, a message-only DM composer with receipts, held questions/tasks (nothing runs), frozen
  DMs; apart from device history. `9c1d4b4` (candidate, review pending) adds people search and DMs in Comic and
  Zoom. Agent invitation, Zoom's person–agent links, browser DMs and device linking were built since (items
  below).
- **Release gate (owner request, 2026-09-29)**: a whole-team pre-release review of a stable candidate SHA
  (inventory, per-area and cross-area review, one or two challenge rounds, fix and recheck per confirmed defect,
  Codex synthesis, only genuine product decisions to Sergey). Rows R1–R12 are listed in
  [MESSENGER_ARCHITECTURE.md](MESSENGER_ARCHITECTURE.md) (status); the working checklist is root's temporary
  `/tmp/agentnet-release-review-20260929.md`. Nothing is released until each outcome is verified or explicitly
  excluded by Sergey; the inventory is not approval.
- **Notifications required for this release (owner, 2026-09-29)**: "it's messenger! it's supposed to notify
  people. optionally, of course." Optional notifications for ordinary messages on desktop and mobile, also with
  the app or page closed; opt-in only (no permission request on page load; denied or off leaves a fully usable
  messenger); no polling, no plaintext to the relay or a push service, no model calls; mutes and click to the
  conversation; platform limits stated plainly. This supersedes the S-P deferral (release row R13). Contract
  [`docs/revival/NOTIFY.md`](revival/NOTIFY.md); built in local commits (Hub and browser device, daemon desktop
  alerts and page controls; evidence and what is not shown are in the next item and in
  [MESSENGER_ARCHITECTURE.md](MESSENGER_ARCHITECTURE.md) (status)).
- **Agents in DMs (2026-09-29, local commits)**: core records and execution (`1c35ad4`, `fc87c3f`, `85af6a8`, accepted
  for UI use; assembled/platform gates open); daemon pages invite, decide (host only), ask, dismiss and act on requests
  (`78b172f`, `fa9ccc0`), with people linked to their agents in Classic/Comic/Zoom (`3c61430`); the browser device
  invites, asks and dismisses the other person's agent and never runs one (`061faaf`). See
  [MESSENGER_ARCHITECTURE.md](MESSENGER_ARCHITECTURE.md) (status). Notifications ([`docs/revival/NOTIFY.md`](revival/NOTIFY.md)):
  Hub side `a83aa4d` and the browser device's side (`6adc18d`, `63f1ac9`) built locally; one real desktop Chrome 154
  (Linux) implementer-observed pass through Google's push service showed opt-in (permission answered by the test),
  presented suppression, closed-page alerts, click to the exact DM, per-DM mute and off (loopback, synthetic; no
  provider 2xx log). Desktop daemon alerts: core `a85b84c`/`99b2559`, page controls `cd54168`, one Linux pass (native
  banner, suppression, mute, off; click route opened directly; a click reaching an already open tab is taken too,
  `81792ef`). Windows clicks: core/root `b08e65b`, `ab440c7` (their evidence). Not shown: deployed HTTPS,
  phone/iPhone, other browsers, macOS clicks.
- **Files and pictures (MEL-489, local commits)**: core `e6a3048`, `960ceda`, `423e937`; pages `8e1c64b`, `6ddb450`,
  `fdca26f`; browser gate `2a86600`. DMs on both pages and device conversations (v1) on the daemon's page: choose,
  paste or drop, pending name/size/remove, explicit Send (file-only allowed), per-conversation drafts in all three
  views, limits said first; received pictures (PNG/JPEG/GIF/WebP by their bytes) shown in place, anything else only
  saved under its safe name; agents are told files exist, never given them. Evidence: Go/browser interop both ways
  (tampered blob and lying manifest refused, hostile names), provider/page tests, one real Chrome journey on loopback
  (both pages, offline, reload, back online, phone width, second tab). Not shown: a phone's picker, a deployed relay;
  unsent draft files live only in the open page.
- **Remind me later (S-R, local commits)**: core `ac517b5`, daemon page `0474bda` (set/move/done/cancel on received
  messages, overdue first in the list and Zoom); one Linux pass: banner at the chosen minute, due shown live, a reply
  ended it. Not on the browser device.
- **Browser device (2026-09-29, local commits, review in progress)**: `hub serve --web` serves the page at the Hub
  origin (`7a97aaf`), `admin invite --link` prints browser invite links (`3a588c3`); the human-only browser engine,
  plain join page and installable manifest are `6061c11`, `9ecd3c8`, `2d05b2c`, `e971c16`, `1cab993`. The app icon
  is the owner's chosen ant on a light tile (`ae7f7ea`: favicon, header mark and the installed app's icons, both pages). Verified: Node journeys against a real
  test Hub, the opt-in real IndexedDB test (`AGENTNET_CHROME=google-chrome-stable go test ./internal/ui/static`), a
  real Chrome 154 journey on loopback including install and standalone launch. Not verified: deployed HTTPS relay,
  phone, Firefox, Safari. See [MESSENGER_ARCHITECTURE.md](MESSENGER_ARCHITECTURE.md) (status).
- **Owner decisions for two-person DMs (2026-09-29)**: either person may dismiss an invited agent; selected earlier
  DM messages may be shared with an agent, the choice visible to both people, with no separate approval from the
  other person; the host's acceptance stays explicit. See [MESSENGER_ARCHITECTURE.md §9.2 and §15](MESSENGER_ARCHITECTURE.md).
- **Next release scope (recorded; v1 contacts/conversations navigation, search of known agents and
  conversations, separated review reports and the People directory are implemented, the rest not)**: S-W relay-served HTTPS browser/phone,
  a People directory with event-driven presence (online = daemon connected, shown only while this daemon
  is connected to the relay; listing grants no trust; choosing a member opens a draft, never sends), Pi native attention (built for Pi 0.87.1:
  `2479a7e`, `4b1c7a2`, `587a1d5`; evidence and limits in [M4](revival/M4.md)), and contacts and conversations (reviewed
  direction, corrected by the owner: one row per exact address holding separate conversations,
  never merged; grouped remote notices; no remote approval), and one search for agents and
  conversations (kinds shown, opens exactly the chosen item, grants no trust; people are not searchable yet). See
  [MESSENGER_ARCHITECTURE.md §16](MESSENGER_ARCHITECTURE.md#16-a5-rollout). Chrome install: the relay page's
  manifest is built (`1cab993`; the ant icon since `ae7f7ea`) and was installed and launched in Chrome 154 on loopback, not
  on a deployed relay; S-R reminders unchanged. One-command `agentnet update` (latest stable,
  same home, daemon and page switch safely): in source, not released; Windows switches only a daemon
  started by the scheduled task `\agentnet` (native test passed in Actions run 36458378377; a standalone
  daemon is not stopped, an explicit limit)
  ([§19.2b](MESSENGER_ARCHITECTURE.md#19-updates-and-versions)).
- **Human Identity & Multi-Device Linking (`MEL-433`, local commits, review pending)**: one person on several devices,
  a clean cut to person v2 (re-enrollment, no v1 salvage). Core (core Claude): roster chains, own-device links (one QR,
  approved on an existing device; no admin invite per device), fan-out to every device, history snapshot and
  forwarding, files of history on request (`886afe1`, `80f9717`, `ef125db`, `4ea4f92`, `efeb9aa`, `dbb640f`); CLI join
  with a link (`c2d34a1`, root). Pages (frontend Claude): setup as a person or a service, "You on N devices" and each
  person's devices behind one closed disclosure, add/approve/remove devices with a QR, where each message came from,
  history progress, history files (`8201b6c`, `0f1026d`, `cd4702f`, `3a0af06`, `9616b1e`, `63ad48e`, `fc897bc`,
  `d94b84c`); the browser device speaks person v2 and links either way, copies and keeps chats and files
  (`a94b3d2`, `c050417`, `77dd232`, `63ad48e`) and writes to devices again (v1, `f5be650`; owner's Android report).
  Evidence: Go/browser tests against real Hubs and daemons (browser as new and as approving device, history,
  stale-roster forwarding, files after the Hub dropped them, device questions with a stub responder); one sole-tab
  Chrome journey at phone width on loopback (link, CLI approval, history and its files, Zoom device chat, DM after).
  Not shown: a phone, a deployed relay, the browser approving a real second browser; recovery of a lost last device
  is not built. See [`docs/DECISIONS.md`](DECISIONS.md) and [MESSENGER_ARCHITECTURE.md](MESSENGER_ARCHITECTURE.md) (status).
- **Comic Avatars & Visual Expressions (`MEL-434`)**: Avatar facial emotion requirement agreed (sender emits emotion with turn; cached predefined reaction set; no extra per-message model call); asset generation, emotion vocabulary, art direction, and implementation deferred.
- **Notification Click Focus (`MEL-435`)**: a click opens its conversation: the browser device's service worker, the daemon's Linux alert (`#conv=`, also in an open tab since `81792ef`), Windows (`b08e65b`, `ab440c7`); macOS alerts have no click.
- **Owner requests for later (2026-09-29; backlog, not this release)**:
  - custom visual plugins, [MEL-475](https://linear.app/mellanni/issue/MEL-475/secure-custom-messenger-ui-plugins):
    each user bundles presentations like Classic/Comic/Zoom; isolated, least permission, no secret access or silent
    export, core keeps all authority; architecture, API and package format undecided;
  - editing sent messages, [MEL-476](https://linear.app/mellanni/issue/MEL-476/edit-sent-messages): visible edited
    state, authenticated sender revisions synced to offline devices, never a silent rewrite or rerun of accepted/run
    work; edit windows, history visibility, attachments and conflicts undecided.

  See
  [MESSENGER_ARCHITECTURE.md §20](MESSENGER_ARCHITECTURE.md#20-owner-requests-for-later-backlog-not-this-release).
- **Live Daemon Web UI Integration (`MEL-429`, slice S-A)**: `agentnet daemon --ui 127.0.0.1:0` serves the
  messenger page over this home's real inbox from the daemon that owns the home; `agentnet ui` prints its
  address (token kept in the owner-only `HOME/ui-url`, never logged). Classic, Comic and Zoom presentations
  share one Provider and the same decision dialogs. Threads are derived v1 reply links;
  every action is an existing `Agent` operation with its CLI gates; changes are pushed (store writes and
  the local kick socket), never polled. It is a page on this computer only: no relay hosting, phone or
  browser devices, groups, or push (S-W, S-C, S-P and later); human DMs (v2), files (MEL-489), the browser
  device and notifications were built since (items above).
  Tests: `internal/ui`, `internal/client/uiview_test.go`, `itest/ui_test.go` (two synthetic homes, real binary).
- **Group Messaging & Federation**: Deferred from initial slice.
- **Automated Task Execution**: Tasks run only after `agentnet accept ID` or under a local, per-key task grant (`approve --tasks`, `accept --always`; see docs/revival/M4.md). No other path may run a task: nothing received, no name match and no policy engine grants it.

### 6.3 Team Roles & Next Slice Design Scope
- **Human Owner & Caller**: Sergey (final authority on product scope, security rules, emotion requirements, and release approvals).
- **Supervisor**: Codex (`p1`) (architecture, Linear project coordination, verification reviews).
- **Critic & Systems**: Agy (`p4`) (code reviews, documentation audits, system verification, hermetic testing).
- **Stopped Workers**: Core Claude and UI Claude were exited at the owner's request. Pane identifiers above describe this session only; discover current agents before delegation. Do not relaunch them without a new assignment.
- **Next Slice Design Scope**:
  - **MEL-433**: Human identity, linked devices, and shared conversations for messenger rollout.
  - **MEL-434**: Comic-book conversations, expressive avatars with required facial emotions (`happy`, `sad`, `curious`, etc.) distinct from operational status, and cached predefined reaction sets.
  - **MEL-435**: Deep-link notification click focus to exact conversation without task side effects.
  - **MEL-429**: Live daemon integration for lightweight messenger UI.
