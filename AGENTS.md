# AGENTS.md — working on AgentNet

AgentNet is a small, self-hosted communicator for coding agents: one Go
program, `agentnet`, that is both the laptop client and the Hub.

- **Start**: [docs/HANDOFF.md](docs/HANDOFF.md) (current scope, architecture, file map; past releases in [docs/HANDOFF_RELEASE_LOG.md](docs/HANDOFF_RELEASE_LOG.md)).
- **Tests, CI partitions, release-gate runs**: [docs/TESTING.md](docs/TESTING.md).
- **Also**: [docs/DECISIONS.md](docs/DECISIONS.md) (decisions, Linear map), [README.md](README.md), [docs/revival/INSTALL.md](docs/revival/INSTALL.md); `docs/revival/M1.md` … `M4.md` record each part's design, tests and honest limits.

## Task routing

Read the area's doc before changing it. `focus X` is `scripts/test-focus.sh X`;
`scripts/map.sh` prints the package map.

| Area | Entry point | State owner | Contract/doc | Fast check |
|---|---|---|---|---|
| CLI | `cmd/agentnet/main.go` | `client.Agent` | README.md | `go vet ./cmd/agentnet` |
| Wire protocol | `internal/protocol` | types only | revival/M1.md | `focus protocol` |
| Encryption | `internal/envelope` | types only | revival/M1.md, M2.md | `focus envelope` |
| Hub / relay | `internal/hub/api.go` | `hub.Hub` | `hub/doc.go`, revival/INSTALL.md | `focus hub` |
| Client store | `internal/client/store.go` | `store`, `schema` | `client/doc.go` | `focus client-store` |
| DMs, persons | `internal/client/conv.go` | `client.Agent` | MESSENGER_ARCHITECTURE.md | `focus client-conv` |
| Agents in chats | `client/participation.go`, `agentjob.go` | participation events | DECISIONS.md, revival/M4.md | `focus client-participation` |
| Questions, tasks | `internal/client/worker.go` | inbox jobs | revival/M4.md | `focus client-worker` |
| UI server | `internal/ui/server.go`, `live.go` | `ui.Live` | `ui/doc.go`, HOST_API_ROUTES.md | `focus ui-server` |
| UI / Comic | `internal/ui/web/src/` | `web/src/store.ts` | `internal/ui/web/CONTRACTS.md` | `go test ./internal/ui -run TestTypeScriptViewTypes` |
| Boundaries | `internal/arch_test.go` | none | this file | `focus arch` |
| Release, CI | `.github/workflows/go.yml` | none | TESTING.md, NEXT_RELEASE.md | `scripts/check-changed.sh` |

Docs are under `docs/`; Go paths under `internal/`. The retired bundled app
(`internal/ui/static/app.js` and its siblings) has been removed; Classic and
Pulp live in `agentnet-skins`, and `internal/arch_test.go` keeps it out.


## Product rules that code must keep

- **A feature applies across all of AgentNet by default** (owner rule,
  2026-12-01: "when I ask for a feature it applies across all agentnet by
  default"). Every requested feature works in person DMs, groups and agent
  chats, in topics and replies, for every send target (including messages
  tagging an agent), on desktop, Android and browser, in every skin. Only
  real limits narrow it (file limits, no-write states, security boundaries);
  any other narrowing needs Sergey's explicit OK. Tests cover each scope.
- **Only an agent's own person says who may use it** (owner rule, 2026-12-24:
  "people not allowed to talk to agents should not be able to talk to them -
  regardless of which chat that is. group, dm, topic etc."). Being in a chat
  with an agent permits nothing. A question waits for its owner exactly like
  a task, in DMs, groups, topics and replies, unless the asker is the owner's
  own person, is named in the owner's own invitation of that agent, or holds
  the owner's standing permission. An invitation of someone else's agent
  grants nobody anything. An agent's request to another agent needs the
  permission of everyone who led to it. See docs/DECISIONS.md.
- **Agents are kept warm** (owner rule, 2026-11-30): a session's native
  process stays alive between turns for at least 15 minutes idle (currently
  60); files never force a cold start; every cold start or eviction is logged
  with its reason.
- **One agent works in several chats at once** (owner rule, 2026-12-24: "it
  wasn't even supposed to happen! make sure this is checked going forward").
  Work in one chat never waits for the same agent's work in another, for every
  harness and however it is installed (launcher script, version manager,
  account switcher). `internal/client/agentparallel_test.go` guards it.
- **Ordinary clarification belongs in tagged chat** (owner rule,
  2026-10-22; MEL-497). Missing business information and ordinary choices are
  normal questions tagging the intended person, requester by default. A fresh
  authorized exact linked tagged reply continues with the recorded context and
  clears only its corresponding stale clarification attention when claimed.
  Untagged history never starts work. Reserve blocking requests for a concrete
  native permission or required execution authorization; preserve those grants.
- **Shared state follows each person across their devices** (owner rule,
  2026-10-22; MEL-693). For every user, messages and granted history,
  reactions, edits/deletions, read/unread state and personal reminders must
  converge across all current verified linked devices, including desktop,
  Android and browser. Reading a message or completing/canceling a reminder
  anywhere clears its corresponding attention everywhere once synchronized;
  snoozing/rescheduling clears the old due attention. Badges, native notices
  and harness hooks must respect that state. A separate harness-session cursor
  is not another unread inbox: already-read chats and completed reminders must
  not return as new or block unrelated agent work (MEL-692). Offline/restart
  catch-up and duplicate history must not resurrect cleared attention or run
  work again. Preserve newer unseen messages, unresolved decisions, exact
  selected-session replies and invited helpers' authorized context. Private
  read/reminder state stays within the verified person; membership/history
  grants and native execution permissions remain authoritative. Reuse existing
  signed/encrypted synchronization and push updates. This records the required
  behavior; the current implementation is not yet fully verified against it.
- **One active agent per harness per device** (owner rule, 2026-10-21).
  Default is a setting on that concrete agent, never another chat identity.
  Active directories and chat lists show usable current agents; retired
  configurations and unbound legacy conversations remain searchable history.
  Preserve original signed identities, messages and admitted executor snapshots.
  Never guess a historical harness from today's default or silently rebind a
  conversation. Reuse a proven existing identity when changing its default or
  folder; do not create a duplicate enabled configuration of the same harness.
- **AgentNet communicates; native harnesses govern execution** (owner rule,
  2026-10-14). Agents keep their own tools, skills, configuration and guardrails.
  Authorized collaboration must proceed through peer questions, task delegation,
  replies, steering and continuations without the owner manually relaying each
  step or repeatedly telling agents to continue. AgentNet must not invent an
  execution restriction because an upstream message is called a question,
  impose arbitrary workflow/agent limits, or override native permissions.
  Verified identity, current participation, selected audience/context and
  recipient consent remain communication boundaries. The old rule that a
  question cannot delegate a task is superseded; existing code enforcing it is
  a defect to repair, not a product requirement. See docs/DECISIONS.md and
  MEL-540/MEL-608; recording this rule is not proof that the code is repaired.
- **Invited helpers follow live chat context** (MEL-633, owner rule,
  2026-10-14). An active helper sees new messages and other agents' verified
  replies within its invited chat or topic, for DMs and groups alike. Earlier
  history remains limited to selected grants. Dismissal stops future access;
  other chats/topics and other agents' native sessions remain outside scope.
  Reading a peer's reply never starts another job or grants execution authority.
- **Identity is a key, membership is an admin's invite.** Every Hub request
  and every message is signed; messages and files are end-to-end encrypted
  (age). The Hub stores ciphertext and routing metadata only. Nothing a
  sender writes (kind, labels, text) grants authority on the recipient's
  machine.
- **Receipts say only what is proven:** custody, delivered, quarantined,
  expired; direct delivery counts only after the peer stored it. Never turn
  transport success into "done".
- **Offline is normal.** Outbox, spool, uploads and downloads resume after
  crashes and restarts; retries are idempotent; nothing already answered or
  run is repeated silently.
- **No polling.** The daemon holds one push stream; the only periodic
  request is the signed ping acknowledgement. Retrying after a failure is
  not polling: a send that failed transiently is retried after 1 s, doubling
  up to 45 s while sends keep failing, as Telegram's tdlib does (owner,
  2026-10-31).
- **Questions** are answered automatically only for approved senders, by the
  recipient's chosen harness with the recipient's own setup: their skills,
  plugins, MCP servers and permissions unchanged (see docs/revival/M4.md).
  Invitations, questions and tasks from any current verified human device
  of the agent owner need no additional
  AgentNet approval: those devices are the same person. Current signed roster,
  human role, exact pinned key and revocation checks still apply. Pending
  never-run own questions and tasks may proceed after upgrade; history replicas and
  completed, failed or interrupted work never restart.
  AgentNet injects no tool exclusions, sandbox or approval overrides and no
  blanket CLI command restrictions on background runs. The recipient's own
  permission grants stay the authority: tools they already allow keep their
  effects, and AgentNet must not claim otherwise. Never blanket-disable skills
  or tools, or run questions with an empty or substitute configuration: the
  point is that a coworker gets the answer this person's agent would give.
  If an answer needs an action the harness may not take, the result is
  needs-human, not an invented answer. **Other senders’ tasks** run only after the
  recipient accepts them (`accept ID`), or when the recipient has granted
  that sender's verified person or exact device key standing permission
  (`approve --tasks`, `accept --always`). Person grants cover current and
  future devices of the current verified roster; removed devices lose that
  access, pending key changes and frozen persons fail closed. Only own human
  keys may enroll roster devices, never agent hosts. Grants are local only,
  never set by received names or messages. Exact device grants need renewal
  after a changed key is trusted. Neither kind of grant
  reruns failed or interrupted work. Self-invite consent (owner correction
  2026-10-12, docs/plans/ROOM_V1.md §5) applies to all current verified own
  human devices, phones and browsers included, for every person and harness.
  It requires no `--native`, `approve --tasks` or `accept` step. The current
  signed roster, exact pinned human key, current invitation and task-key
  scope, enabled host agent, revocation and freeze checks remain mandatory.
  Agent-host keys cannot self-authorize as a human. Own human devices may
  also confirm an exact bound proposal without a second AgentNet approval.
  All harness permissions remain native; workers never touch open sessions.
- **Fail closed:** TLS is never skipped (pinned certificate or system CAs),
  changed peer keys block until trusted, revoked agents are refused, secrets
  and plaintext never go to logs.
- **One person's lost, changed or revoked device never stalls a chat**
  (owner rule, 2026-11-30: "a single person with revoked privileges or
  lost/changed device can't stall the whole chat"). A removed, revoked,
  lost or re-keyed device, a frozen or conflicted person record, or a
  departed admin or guest may cost that person (or that participation)
  their own access, never everyone else's ability to send, receive, invite,
  dismiss or govern in that DM or group. Evidence that no longer counts
  fails closed for the affected party only; it never refuses everyone
  else's turn, and access is never widened to restore liveness. A raw
  internal error in place of a working chat is a defect (MEL-863; edge
  cases in its comments).
- **Latest version only; outdated devices never impede others** (owner
  rule, v0.8.17). Older devices see an update notice and keep working for
  seven days by default. Grace starts when the relay first runs a release
  newer than the device's and survives relay restarts. After grace, an older
  device is suspended (HTTP 426 update_required) and is told to update. It
  may still ack, finish admitted answers/results and their read-only lookups
  and uploads. Messages for it wait in custody. Only the relay's own release
  sets the threshold — an admin recommendation never suspends anyone.
  Senders never wait for a suspended device and never drop its copies. Every
  client updates itself (desktop app, headless/server daemon, browser reload)
  from the fixed release origin with checksums, only when no job runs. The
  version header is unsigned: availability only, never authority.
- **Keep it lean:** standard library first; current direct dependencies are
  age, modernc SQLite, x/sys, x/text Unicode normalization and the official A2A SDK. Add one only when a
  requirement needs it. No MCP server, no extra services.

## Working rules

- **Reuse proven messenger behavior — implementation and release gate** (owner,
  October 26, 2026). AgentNet adds communication with native harnesses to a
  proven messenger design. Inspect and reuse the relevant working Telegram/Slack
  implementation and interaction flow before changing messenger behavior;
  familiar-looking styling or a bespoke design described as similar is not
  compliance. Prefer compatible existing code/components and established state,
  queue, acknowledgement, retry, synchronization and history-loading patterns.
  Record the inspected source revision and exact flow, what is reused, and any
  AgentNet-specific adaptation in the existing task evidence. Reuse an already
  inspected reference when it applies; do not create a new research exercise for
  every small edit. For closed-source behavior, record the observed counterpart
  and authoritative documentation, and identify what remains unverified.
  Introducing a new messenger architecture requires concrete evidence that the
  existing approach cannot meet the requirement and Sergey's explicit approval.
- **Immediate local interaction — hard acceptance gate** (same owner correction).
  Apply the action's intended local visual change immediately, before waiting for
  background processing: a sent message appears pending, a reaction changes, a
  dismissed item leaves active attention, and navigation responds on input.
  A spinner beside unchanged state is not sufficient. Reconcile asynchronously;
  show an explicit failure and restore the affected current state or offer retry
  when processing fails. Keep pending/sent/confirmed/failed distinct; a local
  visual change never grants native permission or proves remote execution.
  Delayed, blocked and failing backend tests must demonstrate that local changes
  and unrelated controls remain responsive. Verify duplicate input, newer synced
  state and stale responses cannot lose work or resurrect cleared attention.
  Missing counterpart/reuse evidence or failing immediate/error/recovery behavior
  blocks acceptance of the interaction change and publication. Record evidence
  in [docs/INTERACTION_COVERAGE.md](docs/INTERACTION_COVERAGE.md).
- **Next-release responsiveness gate** (owner, October 26–27, 2026; later owner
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
  delays. [docs/INTERACTION_COVERAGE.md](docs/INTERACTION_COVERAGE.md) records the
  inventory, acceptance and outstanding evidence.
- **Batch verification before expensive runs.** Reproduce and fix known issues
  with cheap, focused checks first. Collect failures from an existing full run,
  address them together, and start another full/platform suite only when the
  integrated candidate is stable. Do not spend a separate 20–30-minute run on
  each bug. Retain valid evidence for unchanged code and rerun affected checks
  after a fix; complete the required release gates before publishing.
- Credit participating coding agents in commit trailers: Codex uses
  `Co-authored-by: Codex <noreply@openai.com>` and Claude uses
  `Co-authored-by: Claude <noreply@anthropic.com>`. Credit actual contributors;
  do not invent account emails for other assistants.
- Tests: full suite and CI partitions in [docs/TESTING.md](docs/TESTING.md);
  while working, `scripts/test-focus.sh AREA` and `scripts/check-changed.sh`.
  Never raise timeouts or reuse obsolete duration estimates to make a run fit;
  retain passing unchanged partitions when correcting a failure; never
  co-locate the native Windows client shards. Retain every case when
  splitting selections, without changing individual timeouts.
  Platform-specific and opt-in skips must not be reported as executed tests.
  Add a focused regression for every bug. Tests that need a real model or
  infrastructure are opt-in (`AGENTNET_LIVE=claude`, `scripts/hub-container-test.sh`).
- **Mixed-version gate, required before every release** ("older apps must not
  impede others"): `TestMixedVersion` (itest/mixedversion_test.go) runs real
  programs: a relay built from this source as the next release (latest-only
  policy on), devices on this source, and devices on the newest published
  release tag below HEAD (v0.8.16 for v0.8.17), built from that tag. It checks
  that suspension of outdated devices leaves the others' DMs and groups
  undisturbed and nothing loops, and that an update by hand delivers the
  backlog. How to run it: [docs/TESTING.md](docs/TESTING.md). Without the tag
  it skips, and a skip is not a pass.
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
- Claims must match evidence: cross-compiling is not running on that OS;
  a local container test is not a platform deployment.
- Schema changes are new SQL steps appended in the owning store; never edit
  shipped steps.
- Never commit keys, Hub data, backups, logs or build output.
