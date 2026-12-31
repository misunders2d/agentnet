# Testing AgentNet

[AGENTS.md](../AGENTS.md) (working rules) states the test and release-gate
rules in short. This file holds the mechanics, and the original full wording
moved here from AGENTS.md: quick checks while working, the full race suite and
its partitions, CI, and how to run the release gates.

## While working

- `scripts/test-focus.sh --list` lists areas; `scripts/test-focus.sh AREA`
  runs one area's focused tests in seconds, without the race detector. Extra
  arguments go to `go test` (for example `-v`). Areas name test files, so a
  new test in those files joins its area.
- `scripts/check-changed.sh [BASE]` checks what changed since the merge base
  of BASE (default `origin/main`, else `HEAD~1`), working tree included:
  `gofmt -l` and `go vet` on the changed Go, `staticcheck` when installed,
  `go test ./internal -run TestArch`, then `scripts/check-god-files.sh`.
  CI's Linux native job runs it against the pull request's base branch, and
  only the architecture test on other runs.
- `scripts/check-god-files.sh [BASE]` fails when one of the largest files
  (listed in the script) gains lines: put new code in a focused file beside it.
  `ALLOW_GOD_FILE_GROWTH=1` reports growth without failing; use it only for a
  growth the change's description justifies.
- `internal/arch_test.go` keeps the package boundaries: protocol, envelope,
  identity and walltimer import none of client, hub and ui; hub imports
  neither client nor ui (internal/ui/static, the page bundle it serves, is
  allowed); no production Go names the retired `app.js`.

## Full suite and partitions

These are the full-suite mechanics moved from AGENTS.md, unchanged:

For a confirmed runner failure, use GitHub's visible failed-job rerun on
the same revision and retain the passing jobs. Record the original failure
and fix reproducible failures. Every required test still gates publication.

- Tests: `go vet ./...`, `scripts/race-shard.sh others`, and all client
  partitions `scripts/race-shard.sh client-K 28` for K=0 through 27 (owner-approved
  November 30, 2026; 24 from November 9 outgrew the bound with v0.11.15). The script derives the current test list and keeps every race package at 600 seconds.
  `others` runs `pkgs` (every package except internal/client, internal/ui
  and cmd/agentnet), then cmd/agentnet in two partitions (`cmd-0`, `cmd-1`),
  then isolates `internal/ui` in three sequential partitions (owner-approved
  October 22, 2026). Focused reruns use `scripts/race-shard.sh pkgs`, `cmd-0`,
  `cmd-1`, `ui-0`, `ui-1` and `ui-2`; UI always has three partitions,
  independent of the client count. Each UI runner takes alternating tests from
  its partition in two sequential batches, each with the same 600-second
  package limit. A failure in either fails the job. The race suite does not run the
  mixed-version tests (`TestMixedVersion`,
  `TestTopicStateActualOldWriterBacklog`): the native jobs run them on all
  three OSes and Linux requires them; their child programs are normal builds
  either way.
  Race fixture stores start from sqlitedb's fresh schema image in internal/ui
  (always), internal/client (race shards set `AGENTNET_TEST_SCHEMA_IMAGE=1`),
  and mobile/core and cmd/agentnet (`freshschema_race_test.go`, race builds
  only); the native runs there, and internal/hub's tests, run every step.
  Client shards run one `go test -race -c ./internal/client` binary
  (`AGENTNET_RACE_CLIENT_BIN`, else the script compiles it), list the tests
  from it, and assign them longest-first to the least-loaded shard by the
  measured weights in `scripts/race-client-weights.tsv` (refresh them from
  recent complete race jobs when a shard nears the bound). Every shard derives the
  whole assignment and fails unless each listed test has exactly one shard.
  All 28 client shards split their descending assignment into alternating
  sequential batches. New tests can move long history cases to any shard.
  Each batch keeps the same 600-second timeout and every assigned test runs once.
  CI's race-build job compiles that binary once for the 28 race-client jobs
  (kept 30 days, so a failed shard can be rerun); the race job runs `pkgs`,
  `cmd-0`, `cmd-1`, `ui-0`, `ui-1` and `ui-2` as parallel jobs, together
  exactly `others`. Only ui-1 runs the headless Chrome storage checks. It runs
  `TestDeviceStoreInChrome` with the Go race detector, then exercises device
  history, group carriers including outgoing controls, and participation topics
  against real IndexedDB in a normal build. The group test runs carriers,
  linked history and lifecycle in separate Chrome profiles. Device history
  uses separate profiles for shared-device replay and deletion, the 500-row
  paced catch-up and stalled sync send, archive upload and recovery, and
  third-device forwarding and pending-index checks. Both Node fixtures still
  run every scenario in order. The browser fixtures keep their individual
  60- or 90-second deadlines. Focused dispatch (`race_shards`) runs the named shards in
  the race job, each client shard compiling its own binary; `others` there
  stands for those six leaves and a repeated shard runs once, so `["others"]`
  still includes ui-1's Chrome check and `["others","ui-1"]` runs ui-1 once. CI's native job runs `go test` while
  `native-rendered` runs the browser-rendered checks on the same three OSes.
  The rendered recovery tests run in five sequential groups at 600 seconds
  each. The second includes saved startup. The fourth runs the GIF picker
  and reply quotes separately from the third group's Android and composer
  tests. The fifth includes the emoji picker.
  `TestComposerLatencyRendered` uses one invocation per built-in skin
  with both widths and all chat and draft variants in each invocation.
  The older four/six/twelve/eighteen/twenty-four partitions outgrew that bound; do not reuse their
  obsolete duration estimates or raise timeouts to make a run fit. Retain passing
  unchanged partitions when correcting a failure. Native Windows client
  qualification uses `bash scripts/native-client-shard.sh K 6` for K=0 through
  5, each on its own Windows runner, separately from other packages, at the
  existing 1800-second bound; native macOS uses `bash
  scripts/native-client-shard.sh K 2` for K=0 and 1 the same way. Those
  matrices start only for the `windows-latest`, `macos-latest` and `macos-26` labels; a
  native job on any other label (a pinned `macos-15`) keeps internal/client
  in its own run. Native Linux (`ubuntu-latest`, full qualification) runs only
  the internal/client tests listed in `scripts/native-linux-client-tests.txt`,
  through `scripts/native-linux-client.sh` beside the other packages: the
  Linux race shards run every client test, so the native copy keeps the tests
  whose Linux run differs without race or that reach a Linux-only gate. The
  list is explicit and grouped by reason (Linux-only test files, `raceOn`
  sizing, the schema image's init, Linux process provenance, drain,
  `clickOS` routing, zz_mel748's production pace); its header records how the
  runtime groups were found (each production Linux, `/proc` and `clickOS` gate
  instrumented and traced to its tests). Before running, the script checks the
  list against the real builds: every name is a test of the native Linux
  binary; every test in that binary but not in the race one (`go test -list`
  with and without `-race`) is listed; every test in a file the Linux build
  compiles but neither the macOS (arm64) nor the Windows (amd64) one does is
  listed; no file in only one of those builds declares `init()` or `TestMain`,
  or is a test file with helpers and no test. Files come from `go list` (Go,
  cgo, test and external test files), each file's functions from Go's parser
  (`scripts/nativelinuxdecls`), and which of them are tests from the binaries'
  own `go test -list`. It refuses a
  count below 1; `--check` stops after the checks. Focused dispatch
  (`test_packages`, `test_run`) still runs the whole package there. Measured
  job time (start to finish, not queue): native Linux 1016 s → 437 s, race
  cmd-0 519 → 301 s, cmd-1 410 → 196 s with the schema image, pkgs 332 →
  281 s; all jobs 427.8 → 400.8 runner-minutes; the longest job stays
  `native-rendered (macos-latest)` at about 1050 s (docs/DECISIONS.md,
  December 6, 2026).
  `native-client-shard.sh` derives the platform's complete parent list and assigns disjoint exact-name
  selections. Three alphabet bands sharing one runner exhausted that bound
  through disk/process contention; do not co-locate those test processes or
  raise timeouts. Retain every case when splitting selections, without
  changing individual timeouts.
  Platform-specific and opt-in skips must not be reported as executed tests.
  Add a focused regression for every bug. Tests that need a real model or
  infrastructure are opt-in (`AGENTNET_LIVE=claude`, `scripts/hub-container-test.sh`).
  The Windows client shards keep their test files on the runner's own drive
  (`TMP` = `runner.temp`): on `C:` one disk flush took up to 1.5 s for minutes
  at a time, which stalled group fixtures past their 15 s (December 2026).

For a focused native reconnect measurement, set `test_packages` to
`./internal/client` and `test_run` to
`^TestReconnectBacklogKeepsLiveMessagesForeground$` in the Go workflow.
This exact selection prints every repeat's measurements. The default
is 600 rows. For 10× history select `reconnect_rows=6000`. Both report
every run's count above the 1,100 ms live-delivery target. Only on
Windows with exactly 6,000 rows the owner temporarily accepts live
delivery up to 1,700 ms during catch-up (December 21, 2026). All other
runs keep the 1,100 ms limit. The local feedback limit remains under
1,100 ms on every platform. Workload, FULL durability and deadlines
are unchanged.

## Work done once per run

- For menu preferences, batch sharing and Requests decisions, use
  `chatmenu,messageactions,requestdetails` in `interaction_suites` and
  `android_suites`. For editing scheduled messages and managing topics,
  use `scheduleedit,topicdetails`. For request cards and continuing a
  topic elsewhere use `requestcards,transferdetails`. For invitations and
  workspace management use `invitechoices,workspacechoices`. The desktop
  workflow runs the separate held-write checks as well. Android uses the
  same synthetic inputs in its WebView.
- Use `messagechoices,linkchoices,deliverychoices,roomchoices,nativechoices`
  for inline clarification, group links, failed sends, Storage, guest
  decisions and answers to native form requests.
  Check that returning from Storage leaves restored text in the composer.
- Use `contactchoices,teamchoices,profilechoices` for contact pagination, list
  checks, membership decisions and Profile recovery, including refused edits.
- Use `threadchoices,identitychoices,htmlchoices` for device-chat permissions,
  workspace access and navigation through a group of HTML attachments.
- Use `soundchoices` for the Windows sound card with a synthetic host.
  Preview never plays real audio. The narrow view must show the pending
  state, exact refusal and successful retry. The Android HTML file case
  checks its offline-only controls and cancels the native export after
  verifying the filename, MIME type and original bytes.
- Use `decisionchoices,inlinechoices,cardchoices` to check invitations, exact
  replies and card decisions through a refusal and a retry. A portable
  device must never offer another computer’s local permission controls.
- Run connectchoices, recoverychoices and reminderchoices to check failed initial reads, saved drafts, clipboard and delayed reminder confirmation. Use ordinary and held writes at both history scales.
- Run formatchoices and picturechoices for desktop formatting, the touch editor, image navigation, zoom and download. Trusted Chromium also exercises double-click zoom and clipboard refusal.
- Use guestchoices and reportchoices to verify pending invitation changes and each report decision, including refusal and retry.
- Use filechoices for held audio reads, cancellation, replay, and an attachment request with refusal and retry. The media suite uses its selected decoder for both a chat video and an album.
- Use systemchoices, searchchoices and adminchoices for workspace names, update and notification feedback, scoped search, group creation and group administration.
- Use agentpathchoices for the saved program folder on the daemon and app linking on other devices. Use sharechoices, transferchoices and headers for guest consent, history destination and chat menus.
- Use `gallerychoices`, `editchoices` and `notifychoices` to exercise gallery installs, conflicted edits, app updates and Android settings shortcuts with synthetic host callbacks. Each case verifies a refusal without granting or installing anything on the test device.
- Use `agentmore` and `settinglinks` for agent publication, navigation, the device request, the system list, the host chooser and delayed clipboard answers. Run the daemon variant for publishing and copying.
- Use `requestlinks` and `saverecovery` for a stalled chat read with a late first response and for a prior window's unconfirmed schedule change. Use `topicmore` and `guestupdate` for exact page retries and opening a draft from the guest list.
- Put new opt-in scenarios in `internal/ui/testdata/latency_cases/<suite>.mjs`.
  Before `// --- actions ---`, set up synthetic data and any host overrides.
  After that line use the fixture's measures and visible predicates. The
  runner includes just that scenario before mounting and inside the existing
  action helpers. Android receives the same assembled script with the same
  512 KiB limit. Keep the approved suite names in both platform runners.
- For retained history, set `AGENTNET_LATENCY_HISTORY_SCALE=10` with
  `AGENTNET_LATENCY_SUITES=history,unread` in the normal
  `TestUIResponsivenessRendered` invocation. This exercises 4,000 messages
  instead of 400, including every page back to the beginning, order, anchor,
  notification return and send. Scale 1 is the default. For tagged Chromium
  input use `AGENTNET_NAMED_TRUSTED=1` with a fresh instrumented bundle and
  its matching inventory. The fixture records the scale and the row count
  revealed by each explicit press. Count a press from its click, since
  scrolling the button into view can trigger a separate preload.
  The Go workflow's `tenfold_history` input uses that same scale in the
  desktop shells, browsers and exported Android fixture. Run it with
  `platform_only` and `interaction_qualification` after the normal pass.
  The reports must record `historyScale: 10` in that run. This changes
  synthetic UI history only. The real reconnect fixture has its own
  `reconnect_rows` setting.
- `TestUIResponsivenessRendered` runs its held-write pass (every write held
  1100 ms, suites `actions,outbox,permissions,storage`) after the normal pass unless
  `AGENTNET_LATENCY_HELD` says otherwise. In desktop.yml the `app` job runs the
  normal pass per workload group with `separate`; the `held` job runs the
  default held pass plus the remaining workloads with `only` and
  `AGENTNET_LATENCY_WRITE_SUITES`, in three parts side by side per OS.
  It uses the daemon UI fixture for local agents and permissions. Focused runs
  retain the default held group and exercise the requested suites. Each OS and
  paint mode requires every group's
  `--- PASS: TestUIResponsivenessRendered/held-writes` line. `off`
  is a diagnostic normal-only run, reported as a skip. Unknown values fail.
- The Back guard's traversal model (`testdata/browserback_traversal.cjs`, Node
  with a modelled browser) is `TestBrowserBackTraversalModel`: no browser, so
  it runs in every plain `./internal/ui` test run and not once per engine; it
  fails without node. `TestBrowserBackRendered` keeps every real-browser Back
  and history-limit case.
- itest and the four `internal/client` room tests that call the real CLI build
  `./cmd/agentnet` once per test process, on first use. The binary must stay
  unchanged: TestMain fails the run if it changed or its directory gained
  files. Tests that replace the program or depend on its path (the
  update-switch tests) use a private copy (`privateCLI`). Stamped and
  historical builds stay separate.

## Release gates: how to run them

[RELEASE.md](RELEASE.md) is the procedure; these are its gates in full.

- **Mixed-version gate, required before every release** ("older apps must not
  impede others"): `TestMixedVersion` (itest/mixedversion_test.go) runs real
  programs: a relay built from this source as the next release (latest-only
  policy on), devices on this source, and devices on the newest published
  release tag below HEAD (v0.8.16 for v0.8.17), built from that tag. It checks
  that suspension of outdated devices leaves the others' DMs and groups
  undisturbed and nothing loops, and that an update by hand delivers the
  backlog. Run it locally with `git fetch --tags` then
  `go test ./itest -run TestMixedVersion -v -count=1` (about a minute; the tag
  build is cached in the user cache directory, `AGENTNET_COMPAT_CACHE`
  overrides; `AGENTNET_MIXED_TAG=vX.Y.Z` tries another published release).
  Without the tag it skips, and a skip is not a pass. CI's Linux native job
  checks out full history with tags and sets `AGENTNET_REQUIRE_COMPAT=1`, which
  makes a missing tag a failure. CI's native jobs keep `AGENTNET_COMPAT_CACHE`
  between runs, keyed by the newest release below HEAD (its commit), the
  fixed v0.9.5 commit, the Go version, the OS/architecture and buildTagCLI's
  source; inside it each binary's key also carries its build flags'
  fingerprint.

- **Theme check, required before every release** (owner, 2026-12-25):
  `TestThemeScreensRendered` opens every screen of Office and Comic, light and
  dark, at desktop and phone size, and fails on text or icons too faint to
  read, controls that do not stand out, uneven gaps, text cut off or touching
  an edge, and targets too small to press. The rules are in
  `internal/ui/web/CONTRACTS.md` ("Theme check"). CI's Linux `native-rendered`
  runs it, desktop sizes on WebKit. Add packages from elsewhere with their
  built folders, which the skins gate requires for Pulp:
  `AGENTNET_THEME_SKINS=pulp=DIR go test ./internal/ui -run TestThemeScreensRendered -v`
  with `AGENTNET_PLAYWRIGHT` and `AGENTNET_CHROMIUM` set. For pictures of
  every screen, set `AGENTNET_THEME_SHOTS=DIR`: a person or agent still looks
  at them, since a rule cannot see everything.

- **Skins gate, required before every release** (owner rule, v0.8.25: "if we
  ever change the contract, the skins should also be updated"). The skin
  contract is docs/UI_SKINS.md with its route reference docs/HOST_API_ROUTES.md
  and the Comic kit (internal/ui/web/src/skin/README.md). Before tagging, in an
  agentnet-skins checkout pin `upstream.json` to the release candidate and run
  `AGENTNET_SOURCE=<this repository> npm test`: every skin in the collection,
  standalone and overlay, must pass against the candidate, and Pulp must pass
  the theme check too (docs/TESTING.md, "Theme check"). A skin that fails is
  fixed in agentnet-skins (and its gallery release republished) or the contract
  change is reverted; never release past it. A skin's `agentnet` field names the
  release it was checked against.

- **Responsiveness gate, required before every release** (owner, October 26–27, 2026; later owner
  clarification): the next release must show intended local feedback in under
  one second. This is a ceiling: still fix proven interface bugs and avoidable
  blocking, and aim for immediate local updates. Sergey explicitly removed Telegram login and live Slack/Telegram
  comparisons; this is an acceptance target, not measured parity. Every reachable
  user interaction must have an explicit inventory entry and an executed
  rendered test: every clickable control, menu option, dialog action and
  meaningful state across supported platforms and skins. Shared-handler tests
  and representative workload counts do not establish complete control coverage.
  Measure input-to-visible-feedback and input-to-confirmed-result separately,
  with normal and 10x history, cold/warm views and concurrent synchronization.
  Record the measured conditions and enforce the under-1100-ms local-feedback
  bound (owner, 2026-11-08: "if it's slightly above 1 s - that's also
  acceptable"; the latency fixture, its verdict and the coverage gate use
  <1100 ms).
  Slow, failing, skipped or untested required
  interactions block publication. Earlier accepted latency/physical-device
  limits do not waive this next-release gate. Preserve truthful pending,
  delivery, permission and failure states; optimistic success must not hide
  delays. [docs/INTERACTION_COVERAGE.md](INTERACTION_COVERAGE.md) records the
  inventory, acceptance and outstanding evidence.
