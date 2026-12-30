# AgentNet Revival — Architectural Decision Records & Linear Roadmap

## 2026-12-28 — a guest's chat is on all of that person's devices

Status: built (`internal/client/guesthistory.go`, `guestgroup.go`). In force from
the release that ships it; the code names v0.11.47 as the first that reads it.

Owner: "one person - one chat history!!" A chat someone joined as a guest on
their laptop was missing on their phone, because an invitation is accepted by one
exact device and only that device was given the history.

Reused: AgentNet's own-device history (MEL-646, with the recorded WhatsApp
multi-device reference: a person's device hands history to their others, end to
end encrypted), its proof retry, file requests and member-list wake. New is only
which chats may use it, and the check that decides it.

- **The device that accepted is the only source.** It copies what it was granted
  to the person's other current human devices, as the ordinary encrypted
  own-device history copies (`envelope.SubHistory`): the selected earlier
  messages, everyone's posts and its own, edits, files, and the signed records
  that prove them, with their original authors. Direct chats, groups and topics
  alike. It needs neither the inviter online nor a second invitation, and a
  device linked later, or offline meanwhile, gets it all.
- **Read only.** The other devices are neither members nor guests. They cannot
  write, react, edit, invite or end the visit, run nothing, and say that writing
  happens on the device that joined.
- **One check at both ends** (`guestHistoryAllowed`): the exact accepted
  invitation, its topic, the turn's captured audience and the author's address
  and key. It is asked when a copy is made, stored, handed over and received.
  Agent hosts, removed or re-keyed devices, members, and the person's devices
  that did not accept are refused as a source; what lacks evidence waits.
- **A group's context travels with it.** The guest device hands on the same
  signed public proof and current context it holds. The reader verifies them as
  an invited device does; no agent's private membership record is included.
- **The end stops everything after it.** A dismissal known at either end stops
  queued copies, later posts and file bytes. What was shared before stays, as on
  the guest device itself. A file belongs to the visit its message was shared
  in: a later visit to the same chat does not open it.
- **Copies come in any order.** A device that was off gets them as they arrive.
  What names the sending device as the guest waits for the signed invitation;
  nothing is refused for good before it.
- **Invited back, a guest again everywhere.** Records of a new visit wait for its
  invitation and acceptance, whatever order they come in.
- **Older programs get nothing until they update.** They would show each copy to
  their person as unreadable. The Hub's member list names the version; it only
  says what a program can read, never what it may. The first is v0.11.47: the
  v0.11.46 preview refused a group guest's own post for good when it came before
  the invitation, so it waits like any older program and updates by itself.
- **What was refused is repaired once, on the device that refused it**
  (`guesthistoryrecovery.go`): history copies refused by builds that knew no
  guest history, and, where v0.11.46 had already looked at those, the group turns
  it refused too early. They go back to the ordinary checks. No other refusal is
  touched, and a notice its person dismissed stays dismissed.

Known limits: the browser gets no copies, since it signs no continuation
capability. A file not opened before the visit ended cannot be fetched on the
other device. Notifications for a guest chat still come only on the device that
joined. A copy that arrives after its reader knows of the end is refused, even
when the message was sent before it.

## 2026-12-25 — a scheduled message is on every device and goes out with all of them off

Status: built (relay `internal/hub/schedule.go`, computers and servers
`internal/client/heldschedule.go`, browser and Android
`internal/ui/static/heldschedule.mjs`). In force from the release that ships it.

Owner, 2026-12-25: "how the fuck is there no scheduled messages? I have scheduled
a message from the phone, aren't they synced?" and "what if the phone is off when
it's scheduled to go off?". He was offered three fixes (show and manage schedules
on every device; the server holds the encrypted message and releases it on time,
knowing only when; correct the laptop's clock) and answered "fix it". This
replaces the rule that scheduled sending belongs to the scheduling device
(October 16, MEL-637) and the line in the reminder decision (MEL-670) that dispatch does not move
between devices.

Reference: WhatsApp's scheduled messages (November 2026) are encrypted and queued
on its server, so they go out while the phone is off
([9to5Google](https://9to5google.com/2026/11/25/whatsapp-officially-adds-scheduled-messages-and-the-rollout-is-scheduled-too/)).
Signal queues on the device, which must be on; that is what AgentNet does today.
From press reports; how WhatsApp treats a group that changed, or edits from
another device, was not found.

- **One sender: the relay.** The device seals the ordinary per-device copies when
  the message is scheduled and gives them to the relay as one held set: schedule
  id, revision, due time (`protocol.ScheduleCommit`). At the due time the relay
  admits the set as ordinary messages in one step. From the moment a set may have
  reached the relay no device sends that message itself. Recipients recognise a
  repeat only from the same device key, so two senders would show it twice.
- **Send now is a request to the relay too:** it only moves the time to now.
  Telegram does the same (`messages.sendScheduledMessages`; its clients list and
  change one set on the server).
- **Any own human device changes it.** Edit, cancel and send now replace or drop
  the set at its exact revision; the loser of a race sees the newer state.
- **Every own human device shows it.** Text, time and files reach them as a
  private encrypted description, read from the relay and never shown as a message.
- **Never to someone removed.** Each copy is checked against its device again when
  it goes out, as an ordinary message is; a removed or re-keyed device loses only
  its own copy. A set sealed before the group's record moved on, or by a device
  that is no longer the person's, is not released: any own device that is on
  seals it again for the current members. Only when that happened and every own
  device stayed off does it go out late. A widened audience still needs review;
  until then the approved version stays, for the approved people.
- **Offline while scheduling or changing:** the list says the message is only on
  this device, not saved to the server yet, or being cancelled. Until the relay
  has a change the earlier version can still go out; one that came too late is
  said, not shown as done.
- **What the relay learns:** the due time, which held copies belong together, and
  for a group its id and the record they were sealed for. Never the text.
- **Questions and tasks for agents, and new topics** (built 2026-12-26). The relay
  holds a request like a message; it learns nothing new. A request names one exact
  agent. When that agent has left the chat or changed, a device that is on takes
  the request back from the relay and says so; it is never sent to another agent.
  Who may use an agent is decided on its owner's computer when the request
  arrives, as for one sent at once. The private description of a request is
  version 2: a device on v0.11.42 does not show it, and cannot seal it again as a
  plain message. A message that opens a topic has the topic's id from the moment
  its form opens. Answers to a request, and additions to work an
  agent is doing now, are not scheduled: they belong to what is waiting now. A
  scheduled reply to an agent's message asks that agent a new question at its
  time, with the reply attached.
- **Limits:** 200 waiting messages for one person and 2,000 device copies for one
  message. Its files wait on the relay with it.
- **Older schedules** saved on one device are given to the relay when that device
  first connects to one that holds schedules.

Known limits: a guest agent that someone else dismisses while every own device is
off can still get the copy sealed before that (the relay does not see
dismissals). A message scheduled by a device that was removed before any other
own device saw it cannot be read or sent; the relay drops it 30 days after its
time. A change made on such a device is said on the others, which show what they
knew: the person saves that again or cancels it. When nobody but the person's own
devices can be sent the message yet (the other side's app must update first), the
relay does not take it; it stays with the device that scheduled it.

## 2026-12-24 — an agent's closing lines are read in any order

A coworker saw `reaction: 👌` and `AGENTNET-RUNTIME: {"model":…}` in Claude's
message, and the 👌 was not on theirs. Agents are asked for the emotion and for
the model report as "the last line" each; Claude wrote the emotion last, and
each was read only in its own place. The closing lines (topic, reaction,
emotion, model report) are now read in any order, and a model report, private to
the owner, is removed even when it cannot be read.

## 2026-12-24 — one agent works in several chats at once, however it is installed

Claude answered a coworker's DM while Sergey's own request in another DM waited
with "native session isolation requires earlier selected work to finish". Since
2026-10-14 (40bbd48c) only a harness installed as a plain program or an npm
package could run chats side by side; anything else on PATH was treated as an
unknown launcher. An account switcher put a script named `claude` on PATH, and
Claude silently went one by one. agy was never on the list.

How the harness is installed says nothing about its session: every run names its
own session exactly and saved sessions are kept per chat. So every supported
harness now works in different chats at the same time. A guard covers every
harness with every kind of installation, and the real worker through a script.
Within one chat an agent still finishes one request before the next.

## 2026-12-24 — only an agent's own person says who may use it

Sergey: a coworker he had just invited asked his Claude in their DM, and it
ran, though he had allowed them nothing. "People not allowed to talk to agents
should not be able to talk to them - regardless of which chat that is. group,
dm, topic etc." And: "I can invite Masao's agent and give myself permissions to
task him."

Cause. Since M4 every member of a two-person DM could question any agent in it;
only tasks needed permission. Groups later held questions too. The invitation's
"who can give it tasks" (2026-10-05) was the inviter's choice, whoever owned the
agent.

Now one rule in every chat:

- A question waits in Requests exactly like a task. It runs for the owner's own
  person, for someone the owner's own invitation of that agent names, for
  someone with the owner's standing permission of that kind, or once when the
  owner accepts it.
- Keys named in an invitation by anyone but the agent's own person count for
  nothing, in invitations already accepted too, and are no longer sent. While a
  named person's key change waits, the naming does not count.
- An agent asked by another agent (a tag in a DM; groups already did this)
  checks everyone who led to the request, not only the device that sent it. A
  run asks or tasks its person's other agents through the "My agents" room only
  for its own person or someone with a standing permission of that kind.
- One accept covers the text accepted. An edit before the run returns it to
  Requests; an edit during it is refused and is not given to a later attempt.
  Requests shows the newest text, never the one an edit replaced, and refuses an
  accept of a text edited since it was shown.
- A visiting agent's computer holds little of a chat's history. In a DM it asks
  its person when it cannot see everyone behind an agent's request. In a group
  it checks everyone it does hold, and otherwise the asking device, as decided
  on 2026-10-29.

Bringing someone else's agent into a chat still needs its person's yes. The one
exception stays as decided on 2026-10-29 (MEL-713): a visit to the inviter's
group joins without a click when that person already gave the inviter a standing
permission. The visit itself allows nothing.

Limit. Each computer decides for its own agents, so a coworker's agent follows
this only once their app has updated. An agent that was allowed to run keeps its
harness's own tools and permissions, unchanged.

## 2026-12-23 — v0.11.37 release evidence

Two exceptions, decided by the implementing agent with Astra and agy.

One rerun of a failed job. On 20e0f6ec, windows-client (5) failed once in
run 51322641390: `TestReconnectBacklogKeepsLiveMessagesForeground` took
5226 ms on a runner whose idle median was 3.3 s (MEL-942). The release changes
nothing in the client, Hub or protocol. The test then passed 4 of 4 on the
candidate (run 51325471925) and 4 of 4 on v0.11.36 (run 51325476817). The
agreed single rerun passed; a second failure would have held the release.
Every other rerun was of a Mac job that GitHub never started.

The video interaction check ran on another commit. Small clips are now sent as
they are, so the check's own (10 and 22 KB) no longer reached the converter it
is there to exercise. 5d748521 is 20e0f6ec plus larger test clips and nothing
else; the desktop (Linux, Windows, macOS) and Android checks passed on it in
run 51326039970. The release is tagged at 20e0f6ec; the clips follow it.

## 2026-12-23 — GIFs show by default (MEL-951)

Sergey: "all gifs are shown by default". v0.11.35 and v0.11.36 kept KLIPY off
until each person enabled it, and then asked for a click on every clip. The
implementing agents added both; the owner was never asked. Now a relay's key
turns KLIPY on for its members, and a clip in a chat loads as it comes near view
and plays (reduced motion still shows a still frame). A GIF sent on its own has
no bubble around it, keeps its own shape and carries the time on the picture,
as in Telegram. "Turn off KLIPY"
stays, per device. Those releases stored nothing when a person turned KLIPY
off, so such a device cannot be told from an untouched one and is on again
after this update; from now on "off" is stored.

Agy and Astra were consulted and chose direct loading. Telegram and Slack
serve GIFs from their own servers; KLIPY's integration requirements forbid
proxying, re-hosting or caching without written approval, so each viewer's
device contacts KLIPY, which sees its IP address. Clips just seen stay in the
page's memory (24 MiB) so that going back to a chat neither waits nor spends
the key's request quota, which a KLIPY test key limits to 100 an hour for the
whole relay. Asking KLIPY to approve sending the clip as an encrypted
attachment, as Telegram does in effect, is open.

## 2026-12-18 — older history as on-demand encrypted pages (MEL-646)

Sergey chose Telegram-style on-demand older text kept as small end-to-end
encrypted pages on the existing Hub. Implementation choice (delegated):
reuse history archive parts and blobs; a Go source packs plain history
copies of one chat as a page (≤200 messages, ≤1 MiB) and names the chat and
send-time range in the signed, encrypted attachment name. No new capability
(the 32 advertised slots are full and v0.11.30 readers must keep `ha2`) and
no manifest version: older readers import pages eagerly as before. A reader
acknowledges a page on admission (custody of the ciphertext stays with the
Hub; source progress counts it "on server", not "retained"), fetches a
chat's newest page at once and older pages one per request; a 404 ends the
page as unavailable; so does a page whose writing device has since left the
person. Evidence: docs/INTERACTION_COVERAGE.md.

Follow-up (2026-12-19): group and topic turns page too, from Go and browser
sources alike (`wire.historyPageName` is byte-identical to Go's name). Group
proofs, contexts, sync state and copies with embedded files stay in eager
parts, packed first; a page's group turns are admitted against them, held
(never skipped) if a page arrives first. A part skips rows of another kind
or chat instead of ending there, so carriers staged between turns do not cut
a chat into short pages. Custody: because the descriptor is acknowledged at
catalog time (the relay's sync window of 8 cannot wait for a reader to
scroll), the relay counts the page delivered, and `hub cleanup
--delivered-older-than` (default 720h) could remove its ciphertext while
source and reader are offline.

Follow-up (2026-12-19, supersedes the reader-side keep of the same day):
the Hub keeps a waiting page instead. The interim reader fetched and kept
every waiting page's ciphertext once idle (~645 KB for 400 tiny rows) and
still lost pages cleaned up while it was offline; that prefetch is removed
on Go and browser readers. Now the reader's descriptor ack carries a signed
query parameter, `POST /v1/messages/{id}/ack?attachments=keep`; the Hub
marks that message's own attachments kept (new `blobs.kept`: 0 ordinary,
1 kept, 2 released) only for a sync-lane copy whose sender and recipient
are current devices of the same person, addressed by the blob ids in the
stored envelope (no scan), owner = sender, recipient = caller. The ack
stays final and still clears streaming custody. Cleanup spares kept blobs
while their recipient is unrevoked; the existing quota counts them. The
reader sends `?attachments=release` once the page is imported, ends
unavailable, or its chat is deleted past it (Go: triggers on
`history_archive_jobs.done` and `conv_deleted_at` reset the receipt in the
same transaction; the keep/release value is derived from the catalog when
sent; browser: a receipt row written with the change). A fetch never
releases. Released is final, so a late, repeated or replayed keep cannot
pin storage again; another device's ack touches nothing (404). Chat ids,
text and page ranges stay inside the encrypted descriptor.

Compatibility: an older Hub ignores the parameter (its strict JSON body is
unchanged), so it behaves as before: cleanup can remove a waiting page,
which then ends unavailable. An older reader sends plain acks: no keep, as
before. Pages an interim build catalogued are acknowledged once more with
keep after upgrade, by Go (schema step) and browser (a job without the
`keep` marker) readers alike (cheap; no body fetched); pages it already kept
on the device still import from that copy. Rolling the Hub binary back needs a
backup from before the upgrade: the schema step is refused by older Hubs.
Remaining limit: a lost reader that is never revoked or removed keeps its
waiting pages on the Hub indefinitely, inside the quota; removing or
revoking that device releases them at the next cleanup. Source progress
still says "on server" for catalogued pages.

Follow-up (2026-12-19, recent window): "a chat's newest page at once" is
now "a chat's recent window at once": newest pages, ties counting as
recent, until one page of rows (200) is imported at or above the next
candidate; older pages still one per request. A source's first page can be
a sliver of the recent rows (its first paced catch-up turns), so the single
newest page missed recent turns on a new device (release-blocking CI run
50411877427). Go and browser readers alike; no wire, source or schema
change. Evidence: docs/INTERACTION_COVERAGE.md.

## 2026-12-11 — trust the live push stream's member list for send currency

Owner decision ("yes to both"). For sends it supersedes the 2026-10-31 rule
of no cross-action cache: while the push stream holds a current, complete
member list, a send does not ask the relay again about

- a person's roster, when every listed device of that person names exactly
  the step pinned here (`listedPerson`), or
- a device's key, when that device is listed (so neither revoked nor
  pending) and such a pinned roster has it under its pinned key
  (`listedKey`).

This reuses `MemberView`; there is no new cache. A warm send to a relay 100 ms
away goes from three round trips in a row (about 310–350 ms) to one (about
110–140 ms): `TestSendCurrencyWarm*`.

Limit. Removing a device that joined by invite (not linked) from a roster
does not revoke it on the Hub (`hub/persons.go:226`). If the sender's stream
is silently half-open (up to the watchdog's 3×90 s), a send in that window can
still seal to the removed device until the stream reconnects or the updated
list arrives; if the copy takes a direct route rather than the Hub, the same
half-open window also applies to a revoked device (since Hub-relayed posts
enforce `recipient_revoked`). Likewise, a Hub serving a stale member list alongside a forked `/chain` delays fork detection
on send until the next `/chain` read (reconnect, list change, or incoming
message). A disconnect ends currency, and `NetworkChanged` ends it at once on
resume or a network switch.

Still asked live: a group's governance reads every member's roster
(`governGroup`), `Trust` and `Revoked`, everything received and admitted, and
every send on a Hub whose list is truncated or without a running daemon
(CLI). The shortcut is in `sendKey` and `listedPerson`, so every interactive
action — sends, forwards, edits, deletions, reactions, conversation clears,
dismissals, and the carriers that governance and invitations send — benefits
alike; browser edits, deletions, reactions and conversation clears also post
copies across recipients in parallel (`postAll`, up to four devices at once)
with cached profiles and keys rather than serializing per recipient.

Delivery of an ask: a message with a target device reads as delivered by that
device's own copy (`deliveryFor`). Copies on the same person's other devices
and on this person's own no longer count in its place; other people's do.

## 2026-12-10 — a frozen member and group governance

The exact rule, under the owner's "one person never stalls a chat" rule. A
person is frozen on a device that holds conflicting records for them.

- Renaming, promoting, demoting, removing and leaving go on past a frozen
  member. That member gets nothing new from this device until recovery
  (logged), and every other member's device still applies the change.
- A frozen member may be removed. They are never promoted or demoted.
- A device refuses to govern, or to accept a group's state, while a person
  whose signed word that state rests on is frozen there: the creator, or an
  actor or appointer of the state or of the proof it carries. Its own person
  counts too. This still stops governance on that device for a frozen
  creator or admin; narrowing it needs its own decision, since a conflicting
  record is exactly what makes that signature doubtful.

## 2026-10-31 — each relay check once per action, asked together

Owner decision ("fix lag, then release"): keep every safety check a send or
an invitation makes, but ask the relay each one once per action and in
parallel. Measured with the opt-in slow-relay knob
(`AGENTNET_TEST_RELAY_DELAY=100ms`): a three-person group message made nine
lookups one after another before it was queued; an agent's invitation into
that group made about seventy requests, most in a row (7.7 s inline).

- One action (a send, an invitation, one outbox batch) asks each device key,
  person roster, device profile and the relay's features once
  (`internal/client/roundtrips.go`). Nothing is kept past the action; an
  error is asked again, except an unreachable Hub, which an action waits for
  once. Revocation, key-change and roster checks still run on every action.
- A group send or a participation send asks every member's roster, then
  every member device's key and profile, together; a host's key, profile
  and agent catalog are asked together. An inline send hands its copies to
  different devices at once in the four slots the outbox already uses; each
  device keeps its order.
- While the push stream is open the relay's features are read once per
  connection, and an unchanged capability record or agent catalog is not
  published again on it (a newer timestamp only woke every device). A new
  connection reads and publishes afresh.
- No cross-action cache and no time-to-live on any check: that would change
  what a check proves and needs a separate owner decision.
  (2026-12-11: decided for sends, by the live member list.)

Counterpart: Telegram's tdlib sends a message as one request against peers
it already knows, kept current by its update stream. AgentNet keeps its
per-action freshness checks (no change to what they prove); this change only
removes repeats and serial waits. tdlib source not re-inspected for this
change.

Result at 100 ms per request (two runs each, `unshare -rn`, Zenbook):
group message to custody 1.14 s → 0.33–0.34 s; app (queued) invitation
returns in 0.48–0.53 s instead of 3.0 s and reaches the host in 2.1–2.4 s
instead of 4.1 s (requests 72 → 47); CLI (inline) invitation 7.7 s →
1.6 s. The 2 s arrival goal is narrowly missed: per-device encrypted file
uploads (three requests each) and the host's own checks remain serial.
At a random 0–600 ms per request `TestAgyNamedGroupResponder` and
`TestTopicOrganizationReviewedGroup` passed 8/8 (before: the first failed
every run on its 10 s budget).

Beyond the literal approval, stated for the owner: the relay's features
and the unchanged-publication skip are kept per stream connection, across
actions (they never cover a peer's key, revocation or roster); and within
an action an answer is reused for at most five seconds, then asked again.
Tests reach the Hub through a new nil-by-default `hub.Config.Wrap` hook.
The invitation's first request still comes after its local decision is
stored (`TestSelfConsentBeforeFanout`): nothing is prefetched before that.

## 2026-10-31 — gallery skin updates keep trust; failed sends retry soon

Owner decisions. An installed gallery skin updates itself on each open; an
update keeps trust given to the exact version it replaces, by hand or
automatically. Imports still ask, and a first install still asks.

A send that failed on a temporary error (no answer, 5xx, 429) is retried
after 1 s, then 2 s, 4 s … at most 45 s, until a handover succeeds. This is
not polling: nothing is scheduled while sends succeed, while a copy only waits
on its own gate (a frozen person, a pending group context), or while the Hub
refuses this build until it is updated. Previously such a copy waited for the
next 90-second ping or unrelated traffic.

## 2026-10-23 — confirmed topic changes and terminal group removal context

Comic bulk topic changes call the existing host mutation immediately after one
explicit confirmation. The review names the exact count and scope; Delete for
me states that it cannot be undone. Cancel before confirmation sends nothing,
and a pending action never claims success before its host result. A local
six-second panel timer is not a durable Undo and is removed. The separate
server-backed move/merge Undo remains. The skin contract requires confirmation
and truthful host-result presentation without prescribing a timer for other
skins.

Group removal must reach the removed person's existing verified human devices
without granting access to later group content. A narrow terminal recipient
class may receive an encrypted original signed removal state and the bounded
original proof needed to verify it. This is separate from ordinary current-member
fanout: the state must match its successful signed journal commit, omit that
exact prior admission, retain the previous title and every other effective
member unchanged, and account for any folded independently signed withdrawals.
The packet excludes participation/guest payloads and introduces no new people,
history grant or group content. It is sealed anew to each exact current pinned
human key; frozen or changed identities fail closed. Publication stores those
copies atomically with the existing outbox, and retries reuse their stored
logical identities and ciphertext.

The receiver verifies its existing root, realm, admission and the original
admin-authorized chain. A signed complete state, rather than an opaque head or
refusal message, proves removal. Older/duplicate notices cannot override newer
readmission. A terminal notice grants no ordinary-message, history-import or
execution exception. Missing or oversized proof stays an explicit verification
wait; it must not be truncated or interpreted as removal. No new wire format,
capability or second membership store is authorized by this design. Native and
browser producers, delivery/ingress gates and read-only presentation require
matching focused tests, independent review and mixed-version qualification.
This is the candidate design decision, not a claim of implementation or release.

The review also considered a new chronological group-governance timeline.
That is not needed to correct the demonstrated stale roster and removed-member
bugs: the current verified title, roles and read-only removal explanation cover
those outcomes. Existing signed records do not supply a complete displayable
timestamped history on every device. This batch does not invent that history
or a new audit protocol. Retiring an agent clears its folder setting today;
the UI must say so and explain the concrete default-agent consequence, without
silently restoring a default or granting execution permission.

## 2026-10-22 — tagged clarification and one effective attention state

Ordinary missing information and business choices use normal chat questions
tagging the intended person. They must not create a persistent blocking form
or require manual handling before an exact authorized tagged follow-up can run.
The normal claim retains identity, participation, task grants and native
permissions, includes all saved clarification rounds, and settles only its
corresponding stale clarification. Untagged context and history remain inert.
Concrete native permissions and required execution authorization retain their
explicit controls and reason. Track the correction in
[MEL-497](https://linear.app/mellanni/issue/MEL-497).

The person's effective synchronized read/reminder state also governs generic
harness attention. A session cursor is not another unread inbox; read unbound
chat and replies stay read, while exact selected receivers retain their own
delivery. Generic awareness never blocks unrelated Stop. See
[MEL-692](https://linear.app/mellanni/issue/MEL-692),
[MEL-693](https://linear.app/mellanni/issue/MEL-693) and the
[active batch checklist](plans/OCT22_BATCH.md) for evidence and remaining gates.

## 2026-10-21 — one current agent per harness and private reminder sync

The owner's correction supersedes earlier multiple-configuration UX: one
enabled agent per harness per device. Selecting a default reuses that concrete
identity. Exact current configuration proves which duplicate can be retired;
without it, retain readable history and require an explicit selection rather
than choosing by label, age or folder. Historical IDs and admitted executor
snapshots never change. Active lists exclude retired and unbound legacy
recipients; history remains searchable and offers an explicit route to a
current agent without moving its draft or files. Track this correction in
[MEL-550](https://linear.app/mellanni/issue/MEL-550).

Personal reminders belong to the person and must converge across their current
verified human devices, using the existing signed/encrypted private state lane,
portable message references and retained terminal generations. This does not
move scheduled-message dispatch between devices (it now does: 2026-12-25). New reminder readers use an
explicit capability, consuming the final reserved advertisement slot within
the existing 32-capability reader and 1,024-byte record bounds. Delivery stays
push driven with one next-deadline wake. Native OS alerts remain local;
closed-browser notification delivery is not promised by while-open reminder
support. Track implementation and verification in
[MEL-670](https://linear.app/mellanni/issue/MEL-670). This record is not evidence
that either correction has shipped.

## 2026-10-16 — v33 shared names, unread attention and local deadlines

Sergey approved the complete [v33 goal](plans/V0_8_33_GOAL.md), including the
previously nonblocking additions. The [release checklist](plans/V0_8_33.md)
distinguishes source implementation, independent review and executed acceptance;
this design record is not a release or qualification claim.

For shared topic names (MEL-654), Sergey chose to resolve old private conflicts
on the next explicit rename. Old private labels have no cross-person application
time, so they are neither automatically published nor ordered by invented
recency. An explicit rename by a current authorized participant becomes shared
metadata. Later admitted changes use revision and original-writer ordering;
observing a rename before making another advances the revision. A present empty
shared value restores the automatic name and still suppresses private labels.
Main flow and device names remain private. Rename metadata grants no membership,
history access or execution authority and produces no message/unread notice.

Unread totals, Review entries and native indicators use the same effective
read/attention projection, including accessible Done/Archived topics and marked
outgoing turns (MEL-649–653). Local mute affects the indicator total, never read
state. Opening a chat acknowledges only meaningfully visible rows, with the
existing visit and full revision-plus-writer fences. Sorting and listing unread
entries acknowledge nothing and remain separate from approvals. Moving lists
use comparison cursors and prefix refresh/deduplication; displayed order stays
stable during pointer, focus and selection interactions.

Superseded 2026-12-25: the relay sends, from every device's schedule; this device
sends only what no relay took. The rest of this entry still holds. Scheduled
sending (MEL-637) belongs to the scheduling device's existing runtime,
with one next-deadline wake and durable local records. It must never send early
or promise on-time delivery while that runtime is stopped, asleep or browser
background execution is unavailable. At dispatch, use the ordinary fresh-authority
send path and check actual recipients atomically with the outbox and schedule
state; a widened person/PID/topic audience needs review. Files reuse verified
owner-encrypted kept copies with schedule-aware cleanup. A saved schedule is
neither sent nor delivered and starts no mentioned agent before dispatch.
Creation may carry a stable local ID. An identical retry returns the existing
record; conflicting content and ordinary sends reusing a reserved schedule ID
are refused. An ambiguous save keeps its immutable in-memory intent and Files
across navigation. A reload retains only a small recovery token, never the
message or file bytes. Exact lookup cannot prove that a saved file's contents
match the old draft, and a not-found lookup cannot prove an interrupted request
will never commit. Neither outcome clears a draft or automatically sends again.
Cold recovery tokens survive self-updates; only in-memory originals defer reload.
The recovery key is purpose-specific and shared across skins:
`agentnet.messenger.schedule-save.<workspace-id>`. It contains only the attempt
ID, conversation and file names/sizes. The shared in-memory slot retains its
creating draft namespace; another skin may confirm the exact attempt but cannot
consume its guarded draft-clear. Cold tokens carry no creating-owner claim.

## 2026-10-15 — natural steering, without extra composer controls

The owner's next tagged message corrects that agent's current work in the same
chat and topic. No active run means an ordinary request. Remove the follow-up
chooser, steering mode/button and duplicate modal. Bind each tagged agent
independently; use existing Reply ancestry for genuine multiple-run ambiguity.
Preserve drafts, files and exact retry identity when the run ends or changes.

Native consumption in the same run is the acceptance criterion. Queueing,
writing to a pipe or starting another process cannot substitute for steering.
Use each supported harness's existing native input, with its settings and
permissions unchanged. Unsupported, ended or uncertain handovers cannot
silently become later work. The signed positive attempt travels through the
existing follow-up carrier; it adds no schema or capability advertisement slot.
Qualification and honest harness limits are recorded in `plans/V0_8_29.md`.

## 2026-10-14 — collaboration without manual relaying

Owner explicitly restated: AgentNet is a communications platform. Each agent's
native harness owns its tools, skills, execution permissions and guardrails.
AgentNet must carry an authorized collaboration through peer questions, delegated
work, results and follow-ups until the agreed outcome, without the owner relaying
instructions, repeatedly restarting coordination or granting the same workflow
step again. Do not add a second execution-policy layer or arbitrary workflow
limits; preserve native settings unchanged.

This supersedes the P6 rule that a question anywhere in an origin chain prevents
task delegation. Request labels and causal links preserve attribution; they must
not veto work the recipient's existing consent and native harness allow. Keep
verified sender/host identities, current signed participation, selected context
and audience, recipient consent and exact result/cancellation correlation.

Verified failure: Pi's exact owner request resumed after an explicit reply, then
returned Needs-you again because room.go refuses a task under a question. Both
sender and receiver chain guards need qualification under MEL-540/MEL-608. The
owner must not be sent back to manually create the child task. This records the
required behavior; it does not claim those guards have been removed or released.

## 2026-10-12 — universal own-human consent (v0.8.23)

Owner explicitly superseded the original D3 native-only trust set and the
extra task-grant prerequisite: all current verified human devices of any
person, including phones and browsers, can invite, question and task that
person's own agents across hosts without another AgentNet OK. The signed
roster, human role, exact current pin, revocation, pending-key and freeze
checks remain. Agent-host keys cannot claim human authority. The normal
harness tools, configuration and permissions remain unchanged. Pending
never-run requests may recover after upgrade; terminal work and history do
not rerun. See ROOM_V1 §5 and V0_8_23.md for implementation and evidence.


## October 11, 2026 — own-human questions and permanent offboarding

The owner restated that their current verified human devices are them: direct
questions from those exact keys need no second AgentNet approval, even when a
redundant saved question grant is absent. Eligibility requires the current signed
own-human roster, matching trusted public keys and no revocation/conflict. It
does not authorize agent-host keys, removed devices or replay of old completed,
failed, interrupted or copied requests. Native harness permissions are unchanged.
Tasks retain their existing standing grants and exact acceptance rules.

Permanent recipient removal ends impossible copies; ordinary offline or outdated
devices retain resumable delivery. The owner chose delivery of ordinary messages
and terminal replies that the relay accepted before sender removal. Relay-bound
provenance permits those retained records only; it grants no new execution or
control authority. Exact revoked hosts lose obsolete pending actions while their
original records stay available. See [V0_8_20.md](plans/V0_8_20.md) for verification.

## October 10, 2026 — v0.8.18 linked-device catch-up

The owner's rule is that history sync must not obstruct live communication.
Bootstrap uses bounded encrypted archives through the existing file service,
with one signed descriptor per chunk. Every approved own-human device can
contribute what it holds; recipients deduplicate and apply the existing signed
history admission, newest first. Upload/import run independently of live sends.
Descriptor delivery proves retained ciphertext, not completed import; original
historical requests stay inert. Imported copies never become fresh live traffic
when a third device forwards them. Existing queues retain their exact IDs and
ciphertext. No new service, cryptography or authority layer is introduced.

This follows the encrypted-history-transfer pattern described in
[Meta's multi-device design](https://engineering.fb.com/2021/07/14/security/whatsapp-multi-device/),
using AgentNet's existing blob and admission facilities. The contract, independent
review, verification and remaining physical-phone limits are in
[V0_8_18.md](plans/V0_8_18.md); publication is recorded only in the handoff.

## October 9, 2026 — MEL-504 native permissions

The owner explicitly selected **Use native permissions unchanged** for v0.8.13.
AgentNet communicates admitted requests; it adds no execution-policy layer.
Question/tool exclusions, forced sandbox/approval modes and blanket background
CLI bans are removed. Native guardrails and exact request/receiver/grant checks
remain. This supersedes earlier question-only restrictions recorded below.


> **Release scope:** [NEXT_RELEASE.md](NEXT_RELEASE.md) describes the current
> release work; [HANDOFF.md](HANDOFF.md) records publication, verification and remaining work.
> The decisions below include historical proposals and implementation snapshots.
> Use the current release and code to resolve older deferrals; historical issue
> statuses here are not a current Linear export.

> **Target Audience:** Any incoming coding agent or human contributor evaluating architecture choices, historical debates, or future roadmap items.
>
> **Companion Document:** [`docs/HANDOFF.md`](HANDOFF.md) (Operational state and verification matrix).
>
> **Linear Project:** [Agent Net Revived](https://linear.app/mellanni/project/agent-net-revived-c2f1212b3580) (This document ensures the repository stands completely alone even without Linear access).

---

## 1. Linear Ticket & Architecture Mapping

| Ticket | Linear Title | Linear Status | Shipped State & Technical Contract in v0.2.1 |
|---|---|---|---|
| **MEL-409** | M1: Deliver identity enrollment and encrypted offline messaging | **Done** | Local Ed25519 signing + age X25519 encryption (`identity.json`). Blind Hub relay, signed HTTP requests, push stream, TOFU peer key pinning. |
| **MEL-410** | M2: Deliver resumable encrypted file transfer | **Done** | Resumable chunked file transfers (age streaming, 64 KiB authenticated chunks, 512 KiB upload blocks). Verified atomic downloads, sender spool cleanup, quota accounting. |
| **MEL-411** | M3: Deliver presence, direct peer transfer and Hub fallback | **Done** | Ephemeral session presence (`person/agent#SESSION`). Opt-in direct HTTPS transfers with pinned certificates; automatic Hub fallback. |
| **MEL-412** | M4a: Shared inbox, default responder and human-confirmed tasks | **Done** | Headless responder execution for Claude Code, Codex CLI, and Pi. Skills-on question fencing with native settings preserved. Mandatory operator task acceptance (`awaiting` -> `agentnet accept`). |
| **MEL-413** | M4b: Standard A2A interoperability through the CLI | **Done** | Loopback adapter implementing the official `a2aproject/a2a-go/v2` SDK. Authenticated via local bearer token (`<home>/a2a-token`). |
| **MEL-414** | M5: Native installation and Linux/macOS/Windows qualification | **Done** | Windows owner-only protected ACLs (`internal/secfile`). Linux race testing. Shipped with known platform limits (Windows hooks refused; Windows worker process kill parent-only). |
| **MEL-415** | M5: Containerize Hub and verify isolated Contabo deployment | **Done** | Multi-stage Dockerfile, `compose.yaml`, non-root user (UID 65532), named volume support. Verified via `scripts/hub-container-test.sh`. |
| **MEL-416** | M5: Backup, restore, storage controls and final MVP journey | **Done** | `agentnet hub backup` and `agentnet hub restore` with checksum verification. Automated client pre-migration backup (`agent.db.vN.bak`). Client and Hub cleanup commands (`agentnet cleanup [--saved]`, `agentnet hub cleanup`). |
| **MEL-417** | Final CLI help: agent can install, configure and operate for its human | **Done** | `agentnet help <topic>` providing offline documentation for install, startup, update, uninstall, security, and commands. |
| **MEL-418** | GitHub README: plain-English overview, visuals and collapsed technical guides | **Done** | Comprehensive user-facing overview, quickstart, multi-harness tables, collapsible deep dives, and visual architecture diagram. |
| **MEL-419** | Deploy tested MVP relay and operator laptop | **Done** | Verified self-signed built-in TLS with invite pin vs Platform TLS with system CAs. Deployed live on operator laptop and headless nodes. |
| **MEL-420** | Make fresh-laptop invites self-contained and publish revived project on main | **Done** | Single-use bootstrap admin invite (`<data>/bootstrap-invite.txt`) and self-contained member invites with embedded TLS pins, owner/instance metadata, and .NET/PowerShell compatibility. |
| **MEL-421** | Require explicit owner and instance naming during agent-led onboarding | **Done** | `person/agent` address format with explicit name validation; separate `--admin` role flag during invitation creation. |
| **MEL-422** | Separate durable verified identity from human-readable agent addresses | **Backlog** | Current v0.2.1 binds identity to device keypair at `person/agent`. Decoupling cryptographic identity from mutable human addresses is planned for future identity rollout. |
| **MEL-423** | Show delivery receipts to sending agents without status polling | **Done** | `custody`, `delivered`, `quarantined`, `expired` receipt tracking. Recipient posts signed HTTP receipt; sender queries on-demand or bounded wait (`agentnet status [--wait 30s] <id>`). |
| **MEL-424** | Consolidate local and remote branches to main plus preserved legacy | **Done** | Unified revived Go codebase on `main` branch; archived legacy Python codebase preserved under `legacy/agentnet` branch. |
| **MEL-425** | Handle agent questions and correlated replies without human inbox nudges | **In Progress** | Shipped subset: `agentnet hooks install claude|codex`, `inbox.arrival` triggers, per-session cursors, Stop hook, and background session resumption. Residual gates remain open in Linear. |
| **MEL-426** | Notify the human only when AgentNet needs approval or a decision | **In Progress** | Shipped subset: `awaiting`, `held`, and `needs_human` review states; local follow-up summaries; headless review notice routing to operator laptop with desktop notifications. Residual gates remain open in Linear. |
| **MEL-427** | Clarify peer diagnostics: build revision, admin role and non-mutating inbox inspection | **Backlog** | Diagnostic commands and read-only inbox inspection extensions remain in Backlog. Current inspection via `agentnet doctor`, `agentnet whoami`, `agentnet inbox [--review]`. |
| **MEL-428** | Make default background responder selection explicit during onboarding | **Done** | `agentnet join` prints responder configuration hint; member invitation instructs coding agent to inspect PATH and configure default responder via `agentnet responder list/set`; CLI itself does not auto-select. |
| **MEL-429** | Let humans join AgentNet conversations through a lightweight interface | **In Progress** | Shipped subset: `agentnet ui --demo` interactive fixture-backed web interface with token-to-cookie loopback auth. Live daemon connection is deferred (issue umbrella remains In Progress in Linear). |
| **MEL-430** | Clear the SSE write deadline after each flush to stop idle reconnect churn | **Done** | Hub push stream SSE writer clears 15s write deadline after successful flush (heartbeat is 90s), preventing stale deadline disconnect churn on idle connections. |
| **MEL-431** | Announce AgentNet updates without polling and support agent-operated upgrades | **Done** | `agentnet admin release set` publishes version recommendations over push stream; string equality comparison; content-free desktop banner and hook notice; agent upgrade playbook. |
| **MEL-432** | Synchronize interrupted-worker test with actual subprocess startup | **Done** | Test synchronization in `internal/client/background_test.go` and `worker_test.go` (`5aae937`) waiting for actual subprocess startup before simulating worker interruption. |
| **MEL-433** | Decide human identity, linked devices and shared conversations for messenger rollout | **In Progress** | Next release in progress: one person across devices, own-device admission confirmed on an existing device, shared chats/history, and visible person-to-device linkage. See §2. |
| **MEL-434** | Explore comic-book conversations, expressive avatars and message expressions | **Backlog** | Specification synthesized: comic speech balloons; required avatar facial emotion attribute (`happy`, `sad`, `curious`, `concerned`, `excited`, `focused`, `confused`) emitted with turn and distinct from operational status indicators (`searching`, `working`, `blocked`, `done`); cached predefined emotional reaction set at enrollment/avatar change (no extra per-message model call). |
| **MEL-435** | Open the exact conversation from a review notification | **Backlog** | Specification synthesized: notification click opens/focuses exact conversation without auto-accept side effects. Native OS action handlers unimplemented in v0.2.1. |

---

## 2. Human Identity & Multi-Device Linking (MEL-433 Synthesis)

### 2.1 Context & Problem Statement
In AgentNet v0.2.x, identity is bound to a single device keypair (`person/agent`). If a person works across multiple laptops or workstations:
- Each device has a distinct cryptographic key and address (`alice/laptop` vs `alice/desk`).
- Outgoing messages from one device are not automatically visible on another.
- Display names cannot serve as identity authority without enabling forgery.

Linear ticket **MEL-433** convened an architecture debate between UI Claude (`p7`), Critic Agy (`p4`), Core Claude (`p3`), and Supervisor Codex (`p1`).

### 2.2 Owner Decisions — 2026-09-29

These decisions replace the earlier forward-only-history and admin-invite-per-device
proposal. Implementation is in progress; they are not claims about shipped v0.3.0.

- **One person, several devices.** A stable person ID has a signed roster of up to
  eight devices. Each device generates and keeps its own keys. Names never merge
  identities, and the address prefix is not proof of a human identity.
- **Admission and linking.** The first installation needs an admin invitation.
  An admitted person's existing device may create a short-lived, one-use invite
  restricted to adding a device to that same person. One QR/link covers joining
  and requesting linkage. Explicit confirmation on the existing device activates
  the new device; neither an admin nor possession of the link alone can add a key
  to an already-pinned person. No admin privilege is inherited.
- **Independent services.** Servers and bots can enroll through admin invitations
  without a human person. Choosing this role is stored. A responsible human is
  not implicitly their author, conversation member or execution authority.
- **Same chats on all personal devices.** New messages fan out to the peer's
  devices and the sender's other devices. Linking also synchronizes existing
  conversations. Each encrypted delivery keeps its own receipts and retry state.
  History supplied by one's own device carries its provenance; it does not become
  independently verified authorship by the original sender.
- **One execution host.** Questions/tasks for an agent retain an exact host
  device. History and replicas confer no execution authority and never trigger
  jobs, notifications or reminders. A separately verified direct request still
  receives normal admission checks if its history copy arrived first.
- **Visible belonging.** Show one person, including one Me, with devices visibly
  beneath that person. In Zoom, expand the person node to show linked devices.
  In Classic/mobile, keep chats directly accessible and show a device-count
  disclosure beside the person's name. Mark the current device. Standalone
  services stay separate; do not repeat personal devices as unrelated contacts.
- **Uncluttered conversations.** The sidebar lists people/services once. Their
  separate conversations open inside that person's view, with clear unread,
  search and back navigation. Do not silently merge discussions.
- **Clean preview replacement.** Re-enrollment is acceptable. Old preview persons
  and DMs need not migrate; existing rows stay unused on disk. This does not waive
  synchronization of chats created under the new model. No live deletion is
  authorized or scheduled by this design record.
- **Removal and loss.** A current roster device may sign removal of another
  device or itself; the last device cannot be removed. A device admitted only
  through linking loses that admission when removed. Losing all devices means a
  visible identity reset, not silent admin recovery.

### 2.3 Implementation Boundaries and Acceptance

Use the existing signed requests, per-device envelopes, push stream and durable
outbox. The replacement uses the `agentnet-person-v2` roster domain, version-2
conversation roots and `person2` capability; unsupported peers get an explicit
update requirement, not a partial single-device fallback. Standalone device
messaging remains separate.

Pairing uses a random secret carried in the QR/link fragment, a bound HMAC
transcript, the new device's proof of possession, and the existing device's signed
roster approval. Offers expire and are single-use. Pending devices cannot exchange
messages before activation. Public keys remain in the signed roster chain for
verification after removal. No private keys move between devices.

Initial history transfer is resumable. Subsequent messages addressed to an older
roster are forwarded to missing current devices without a fixed catch-up cutoff.
History alone never grants authority. Historical files may need an online device
holding the encrypted copy; show that limitation plainly. Browser work pauses
while its page is closed and resumes when reopened.

Acceptance is the full laptop/phone journey: one person on both devices; existing
chats and new replies visible on both; files survive source deletion and restart;
offline recovery without duplicate messages or execution; explicit removal;
forged, expired and replayed linking refused; independent service enrollment;
and readable desktop/mobile navigation with visible device relationships.

Reuse established libraries and the current transport. No generic synchronization
framework, name-based merging, legacy-history salvage or hidden compatibility
path is required. TOFU, withheld updates and compromised authorized devices remain
trust limits; signatures prove control of keys, not human authorship.

---

## 3. Agentic-First Messenger UI Skeleton (MEL-429 Synthesis)

### 3.1 Original Demo Architecture & Security Seams

This subsection records the v0.2.1 demo baseline, not the current source.
The source now has a live daemon provider and a relay-served browser device.
The browser's encryption bundle is vendored with pinned dependencies; its
rebuild uses Node, while the Go build embeds the resulting assets. Current
implementation evidence and limits are in [HANDOFF.md](HANDOFF.md) and
[MESSENGER_ARCHITECTURE.md](MESSENGER_ARCHITECTURE.md).
1. **Zero External Dependencies**:
   - Built with standard library Go using embedded static assets (`embed.FS`).
   - Vanilla HTML, CSS, and modern JavaScript. Zero npm, zero Node.js build pipeline, zero Electron.

2. **Strict Loopback Authentication**:
   - Binds strictly to `127.0.0.1:0`.
   - Security handshake: A one-time random token is passed via query parameter on launch (`/?t=...`), which the server immediately exchanges for an `HttpOnly` session cookie (`cookieName = "agentnet_ui"`). All subsequent API and SSE requests are authenticated by that cookie.
   - Strict `Host` header matching and origin checks prevent DNS rebinding and cross-site requests.

3. **Demo Isolation Guardrail**:
   - Shipped in v0.2.x strictly as a fixture-backed demo: `agentnet ui --demo`.
   - Running without `--demo` immediately halts with the verified error message:
     ```
     the messenger page runs only with --demo for now: it is not connected to your inbox yet (see agentnet help ui)
     ```
   - Uses synthetic in-memory mock data (`internal/ui/fixture.go`) and does not touch the real `agent.db`.

4. **Live Daemon Integration**:
   - Live daemon integration is not blocked on a full multi-device identity implementation; next slice design decides UI integration scope.
   - The current preview uses simulated actions only. Before a real provider is added, account for writes from other CLI processes waking the UI, stale receipt values, worker ownership of running jobs, and honest unknown presence/authorship. Do not invent a persisted thread root that breaks when a parent arrives late.
   - Design motivation: reduce notification noise, context recovery and fragmented threads; preserve provenance and distinguish delivery from execution. Incumbent-complaint research supplied hypotheses, not validated market statistics or resource guarantees. Keep plain text, code and files usable alongside the comic presentation.

---

### 3.2 Persistent Conversations & Temporary Participation (2026-09-28)

**Status, 2026-09-29: partially implemented in the unreleased source.** Explicit
single-device persons, separate two-person DMs, and invited agents hosted on a
member's computer are implemented. Both people see the chosen earlier context;
the host accepts explicitly, and either person may dismiss the agent. The agent
remains available for addressed follow-ups until dismissed. Classic, Comic and
Zoom, the relay-served browser device, optional notifications and daemon reminders
have implementation evidence in [HANDOFF.md](HANDOFF.md). Files on messenger
pages and platform qualification are still being completed.

Groups, agents hosted outside the DM's member devices, device linking, shared
history and recovery remain future slices. The broader requirements below are
not claims that those slices shipped. This section preserves the owner's
conversation model; implementation checkpoints do not authorize deployment.

**Owner requirements and examples**

- A conversation persists independently of a laptop connection or model session.
  People must be able to return days later and continue it.
- The same people/laptops can have separate discussions about different topics.
  Support human DMs, multi-user discussions and invited agents through a coherent
  conversation model; do not bind a chat's identity to one harness session.
- Bringing someone in, sharing part of a discussion, and taking a private aside
  apply to people as well as agents. "Everyone" must identify a concrete audience
  such as a team, not silently mean every network member or the public.
- Choose what earlier messages/files a new participant can see. Joining must not
  silently expose the whole earlier private discussion. Sharing a selected excerpt
  does not expose later messages or grant access through a backlink. Returning to
  private discussion cannot erase copies already shared.
- Agents can step in, receive allowed context, do authorized work, answer
  follow-ups, and leave. **The first report is not automatic dismissal.** Sergey
  explicitly challenged that behavior because participants may have more questions.

**Working lifecycle following that correction**

`invited -> working -> report / available for follow-ups -> working ... -> dismissed`

- After reporting, remain available for addressed follow-up questions, corrections
  and clarification. Waiting requires no model calls or polling for model work.
- Separate reporting a result from ending participation. An authorized explicit
  dismissal ends participation; do not infer dismissal from the first result,
  silence, a daemon restart, or an ordinary thank-you. A Dismiss control or an
  unambiguous request to leave are proposed UX; exact language handling is not
  specified. Automatic idle expiry/deadlines have not been agreed.
- After dismissal, no new chat context or work is delivered for that participation.
  A later explicit invitation can bring the agent back. Messages and results remain
  in the chat. Leaving does not erase what a person or agent already read or retained.
- Participation, access to history, permission to report to an audience, and task
  execution authority are separate. Reuse valid once/standing task authorization;
  do not ask again merely for a clarification or return visit within its scope.
- Reuse native agent context only when its history scope and output audience are
  compatible. Do not reuse private-context sessions for a wider audience simply
  because it is the same topic. Quoted/imported history is context, never a new task.

Example: Sergey, Ruslan and Bernard discuss deployment. Bernard's agent receives
the selected discussion, investigates and reports. Ruslan asks a follow-up; the
agent answers without being reinvited. When explicitly dismissed it leaves, while
the humans continue and the entire permitted chat history remains available.

**Current implementation, verified during the discussion at `e49873e`**

- Local SQLite inbox/outbox retain sent/received messages and reply links separately
  from model session files (`internal/client/store.go`). `conversation ID` follows
  links with one peer; `ask|task --reply-to ID` can continue an old thread. Separate
  roots can represent separate topics, but named chats, participants and a thread
  listing are not implemented (`internal/client/conversation.go`).
- Claude/Codex background sessions resume only from a clean current session head
  with matching harness, mode, directory and preset. Pi and follow-up summaries are
  one-shot. Prompt replay supplies four ancestor messages, not the full stored
  conversation (`internal/client/session.go`, `worker.go`). Saved history therefore
  does not imply full model recall or guaranteed native-session availability.
- The Hub retains message ciphertext/routing records, serves pending delivery and
  can clean delivered attachment blobs. It is not a complete history replay service;
  direct delivery can bypass it. Each endpoint has its own local history, with no
  automatic history recovery or cross-device sync today.

**Engineering recommendation, still requiring a scoped design**

Reuse the Go binary, SQLite and encrypted delivery. Add stable conversation identity,
explicit participants/history access and logical messages separate from per-device
delivery and agent execution. Keep existing reply links where useful; handle late
parents and old peers without inventing stable roots from incomplete history.
History replicas must never run tasks or trigger automatic answers/summaries.
Comic, Zoom and Classic are preferred views over the same conversations, not
different storage or permission systems.

History availability/recovery remains open: ciphertext archive/replay on a Hub is
compatible with E2EE, but needs explicit retention, quotas, authorization and coverage
of direct deliveries. A new device with fresh keys cannot decrypt old ciphertext
without an authorized re-encryption/transfer or a separately designed recovery
mechanism. Static age keys do not provide forward secrecy; simple key rotation is
not a substitute. No archive policy, schema, endpoint or new service is approved here.

**Acceptance examples for the eventual implementation**

1. Return to the same topic after days and restarts, independently of native model
   session availability; other topics with the same people stay separate.
2. Invite a person/agent with selected history; excluded messages remain inaccessible.
3. Receive an agent's first report, ask a follow-up, and get an answer without a
   new invitation or repeated approval for already-authorized work.
4. Waiting makes no model calls. Dismissal stops further participation; reinviting
   uses only the then-authorized history and reporting audience.
5. Joining, replaying or syncing old messages never re-executes an old task.

---

## 4. Comic Avatars & Visual Expressions (MEL-434 Specification)

### 4.1 Requirements & Interaction Contract
1. **Speech Balloons**:
   - Message turns attach speech balloons to the sending person's or agent's avatar, creating a readable comic-strip style thread.

2. **Avatar Facial Emotions & Expressions**:
   - Each agent turn requires an agent emotion/expression attribute shown by the avatar's face (e.g. `happy`, `sad`, `curious`, `concerned`, `excited`, `focused`, `confused` as vocabulary proposal).
   - The sending agent emits its chosen emotion attribute directly with the message turn (no extra per-message model call).
   - **Distinct from Operational Activity**: Facial emotion is strictly distinct from operational workflow states (`searching`, `working`, `blocked`, `done`), which belong to a separate status indicator. Workflow states must not be substituted for emotions.

3. **Cost, Latency & Privacy Boundaries**:
   - **Zero Extra Per-Message Model Inference**: Emotional expressions are rendered from a **cached predefined emotional reaction set** generated once at agent enrollment or avatar customization. The existing sender emits its emotion with the message; no extra per-message model call, live image generation, dynamic sprite calls, or LLM sentiment extraction occurs during messaging turns.

4. **Accessibility & Density**:
   - Full support for `prefers-reduced-motion` and a static fallback view.
   - Compact view available for dense code diffs and attachment inspection.
   - These are design requirements, not completed UI features. Preserve selectable/searchable text, keyboard access, long replies, attachments and mobile layouts. Old peers or missing assets use a neutral fallback without blocking delivery.
   - Explore brief balloon entrances, expression transitions and speaker handoffs. Avoid endless animation, focus stealing, polling, extra services or idle GPU/model work; pause motion offscreen. Measure before claiming a resource budget.

5. **Current Status**:
   - Emotional reaction set requirement accepted by owner; exact emotion vocabulary, art direction, image generation providers, cost, privacy, and licensing remain open design questions.
   - **Strict Constraint:** No visual assets or generative pipelines are to be created or checked in at this stage.

---

## 5. Notification Click Focus (MEL-435 Specification)

### 5.1 Focus & Navigation Contract
1. **Direct Conversation Opening**:
   - Clicking an AgentNet desktop notification must open or focus the exact persisted conversation (`agentnet conversation <id>`).
2. **Review Notice List**:
   - Clicking a batched or grouped review notice opens the review list (`agentnet inbox --review`).
3. **Strict Safety Invariants**:
   - Clicking a notification must **never** auto-accept a task, trigger any side effect, or hijack an unrelated active terminal or interactive session.
   - Open the selected local agent or future UI with the persisted conversation/review context. Resume an actual recorded model session only where supported; never fabricate continuity. A headless review notice does not grant access or acceptance authority over the remote item.
4. **Current Status**:
   - Linux: implemented. The click command (`xdg-terminal-exec … agentnet open ID|--review`) is sent as Omarchy's persistent `omarchy-exec-argv` hint (popup and history clicks, run by the desktop session) and as the standard `default` action (other servers, live notification only). `agentnet open` starts the chosen coding agent interactively in a new session with a review prompt. A physical click was verified on Omarchy (see docs/revival/M4.md).
   - macOS notification center callbacks and Windows balloon click messages remain **unimplemented**; those notifications have no click action.

---

## 6. Non-Negotiable Operational Guardrails for Future Work

1. **Human Authorization Gate on Tasks**:
   - Tasks arrive as `awaiting` unless the local operator granted that sender's exact verified key (`approve --tasks ADDRESS`, `accept --always ID`); then they arrive `pending` and the worker rechecks the grant, the verifying key and the current pin when it claims them.
   - Otherwise execution occurs only after explicit local operator transition (`agentnet accept <id>`). Grants are local, per key, revocable, never transferred to a new key, and never rerun failed or interrupted work (decided 2026-09-28, owner-authorized).
   - Workers never touch open user sessions.

2. **Skills-On Question Guardrails**:
   - Questions retain the recipient's skills, plugins, and MCP servers.
   - Editing tools are removed (`Edit,Write,NotebookEdit` for Claude) and interactive approvals denied (`dontAsk` for Claude, read-only sandbox and `approval_policy="never"` for Codex, read-only tool subset for Pi).
   - Tools and Bash commands already permitted by user settings keep their native effects.

3. **Push-Only Architecture (No Polling)**:
   - All client communication remains event-driven over the push stream, local sockets, or direct transfers.

4. **Append-Only Schema Migrations**:
   - Never edit or reorder existing SQL steps in `internal/client/store.go` or `internal/hub/hub.go`.
   - Append new migration steps at the end of the array. Pre-migration backups (`*.vN.bak`) must be preserved.

5. **Group Messaging Scope**:
   - Groups were deferred from the initial slice. They are required by the
     Sep 30 next-release contract; see [NEXT_RELEASE.md](NEXT_RELEASE.md).

## 7. Workspaces and cooperating relays (MEL-436, Sep 30)

The existing Claude/AGY discussion and the Sep 30 seven-question review inform
these design choices. This completes a design exploration, not federation
implementation. MEL-495 separately requires a working workspace switcher and
isolation journeys. No mesh availability, throughput or deployment is claimed.

1. **Identity and authority.** A workspace has a persistent opaque ID that
   survives endpoint and TLS-certificate changes. The ID names the workspace;
   it does not authenticate an endpoint or confer trust. Current enrollments
   keep authenticated TLS endpoints and their existing pins. Future multiple
   relay endpoints require a separately pinned workspace authority statement
   and authenticated key/endpoint continuity. A `/version` ID alone is not
   that future authority protocol.
2. **Credentials and personas.** New independent workspace enrollments use
   separate device credentials and workspace-scoped person records. Existing
   identities remain intact. A local account association stays local unless
   its owner publishes a cross-workspace claim; even then it grants no history
   or permissions. Separate stores limit application routing errors and the
   compromise of one workspace key, not compromise of the whole OS account
   or a trusted client package.
3. **Guests and execution context.** Workspace admission, conversation
   membership, history sharing, agent participation and execution grants are
   separate. Discovery/transit confers none of them. Workers use the explicitly
   selected host context and allowed AgentNet transcript, never another
   workspace's native session. Harness tools retain their real permissions;
   a transcript boundary is not a sandbox for unrestricted Bash or MCP. If
   the host cannot meet its intended company-data boundary, it must choose a
   suitable responder configuration before enabling guest execution.
4. **Contact discovery.** Prefer targeted, policy-authorized lookup over
   whole-directory replication. A device-signed advertisement binds workspace,
   identity, route, generation and expiry. Another relay cannot silently
   replace a pinned device key. Push and reconnect refresh preserve the
   no-polling model. Unknown, contradictory or expired required authority
   evidence blocks the affected route; a signature alone does not prove
   freshness against a withholding relay.
5. **Peering and transit.** Bilateral agreements grant selective discovery,
   transit and durable custody independently. No transitive grant is implied.
   A future first experiment uses two domains and one explicit bilateral
   route. Selected third-party transit would additionally need bounded paths,
   expiry, hop/loop checks and deduplication. Direct delivery uses the same
   recipient authority, with an authorized relay fallback; lack of a route
   never authorizes broader discovery. No DHT or generic routing service is
   justified by this exploration.
6. **Custody and availability.** Begin with one accountable custody owner per
   message, durable storage and tested backup/restore. A handoff releases the
   source obligation only after destination custody is authenticated and
   stored. Lost acknowledgements can leave duplicate ciphertext, so admission
   must stay idempotent. Future cross-domain delivery proof must authenticate
   the destination: today's Hub receipt is not portable recipient-signed
   proof. Blob authorization, quota and retention belong to the accountable
   holder. Do not expire deduplication while valid replay could rerun work.
   Same-domain HA needs an explicit outage/data-loss target and fenced owner
   recovery before selecting replication; two SQLite files are not failover.
7. **Human identity and invitations.** Person roster consent continues to
   govern linked readers. A workspace admin cannot silently add a device to
   someone's person or recover lost private keys. A workspace invitation
   imports no prior conversations or grants. New conversation members receive
   selected earlier history. External agents participate through explicit
   host identities and context grants without making their whole workspace
   readers of the room.

Before implementing peering, test forged foreign keys, expired/withheld
authority, selective discovery, denied third-party transit, offline custody,
restart/lost acknowledgements/duplicate replay, and device revocation. Keep
same-named accounts in independent workspaces isolated throughout. These are
future experiment gates; none is represented as a completed mesh test.

## 8. Terminal messenger request (post-release, Sep 30)

Sergey requests an `agentnet tui`: a messenger in the terminal, usable both
standalone and through a possible Herdr plugin, with the same functionality
as the GUI wherever practical. This is a separate, explicitly non-blocking
feature request. Debate with the participating agents **after the current
release**; do not add implementation or dependency work to its critical path.

Initial feasibility: the Go client already exposes conversation, send,
decision and message-action operations, and the GUI uses a provider with
push-based changes. A terminal presentation can reuse those operations and
authority checks. This is a feasible direction, not an implemented TUI or
verified Herdr plugin contract.

Post-release discussion must resolve:

- Standalone invocation and Herdr integration: launching the same TUI in a
  pane versus a supported plugin. Verify Herdr's actual extension contract;
  do not assume an existing plugin API.
- Shared client/provider behavior, identity, workspace state and daemon
  ownership; avoid a second messaging protocol, permission model or poller.
- Keyboard-first navigation, composing/replies, people/teams/groups,
  participant selection, agent step-in/decisions and message actions.
- Practical parity for files, images, reactions, expressions, notifications
  and accessibility, with explicit terminal limitations and fallbacks.
- Packaging/library choice and maintainable shared tests only after the
  product/interaction debate. No framework or new dependency chosen now.

No TUI code, prototype, Herdr change or release commitment is authorized by
this recorded request alone. Root owns bringing it to the post-release debate.

## 9. D7: every interface is a standalone skin package (Oct 4)

Owner decision (Sergey, 2026-10-04), replacing ROOM_V1 D7 ("the previous
interface stays selectable until the skins work"): "every skin is a
standalone module. users can build their own skins."

- **One core, skins on top.** AgentNet is the core: the daemon (or the
  browser engine) and the documented skin contract (docs/UI_SKINS.md, host
  API v1). Every interface is a complete skin package (`skin.json`, entry
  module, stylesheet, declared files) loaded through the same host path:
  catalog, document rules, a root in a shadow tree, `mount`/`unmount`.
  Built-in packages differ only in trust: the host trusts its fixed list
  (`comic`, `classic`, `zoom`), never a manifest; installed and
  browser-local packages need the person's consent to their exact digest.
- **Comic is the default built-in package.** The messenger source
  (`internal/ui/web`) builds `internal/ui/static/skins/comic/`, embedded and
  served at `/assets/skins/comic/` on daemon and relay. It uses only the
  public host API; a contract-only check mounts it (and the Notebook
  example) from copied package bytes at an unrelated path.
- **Classic and Zoom** come in a later update as standalone packages on the
  same contract (extracted from the bundled app's sources, which stay in the
  tree for that and for their tests). The bundled app is no longer offered
  or loadable, and its emoji Comic lens is retired. A saved choice of
  `default`, `classic` or none opens Comic; `?skin=default` names Comic.
- **Contract additions (v1, additive):** `host.onSkinsChange`, a documented
  `host.manageLocalSkins(root) -> teardown`, an optional `host.reconnect()`
  (identity-checked rebind after this computer's program restarts),
  destination kinds for `host.onOpen` (`message` with `{conv, dir}`,
  `review`), and a manifest's `document` rules (`@font-face`, `@property`),
  which the host adopts at document level because browsers ignore them in
  shadow trees.
- **Switching.** Comic: Settings → Appearance → Skin. Every other skin gets
  the host's one switcher bar above it (one step back to Comic, the skin
  menu with import/removal of browser-local skins, the workspace control).
  Wording: interfaces are never called "previous", "earlier", "legacy" or
  "older", and AgentNet (the core) is never something to "switch back to".
- **Built-in names are reserved too.** No installed or browser-local package
  may show as Comic, Classic or Zoom; lists say where each skin comes from.
  The browser keeps the choice, trust and reserved ids and names in one
  module (`static/skin-choice.mjs`), pinned to `static/skins.go` by Go tests.
- **Bundled-app journeys retired.** The real-binary world journeys that
  drove the bundled app (`internal/ui/testdata/retired-bundled-app/`, listed
  in its README) no longer match any interface a release serves; they are
  kept there, not run, until Classic's package can be selected, then
  retargeted at it. Fixture checks that serve the bundled app themselves
  (`bundled_app.cjs`, `onboarding_rendered_test.go` and the other
  `default.html` fixtures) keep running against its sources.


### P8 Google enrollment review decisions (2026-10-05)

Current identities are disposable test data. Google-enabled workspaces require
fresh Google enrollment; there is no retrofit of pre-Google persons. Ordinary
code invitations stay hidden/refused in the app. Device links and explicit
admin CLI invitation fragments remain usable on the landing page.

The workspace relay alone checks Google email ownership. First contact remains
trust on first sight; signed rosters preserve that claim without independent
Google attestation. Local pins keep earlier person/key bindings, and hide a
conflicting person's claimed email. A fresh device cannot detect a dishonest
relay claiming its enrollment is the first one. No new attestation service.

Remove email access revokes active/pending/detached Google devices and deletes
its subject/person binding in one transaction. Re-inviting permits a fresh
person; previous devices stay revoked and peers retain their old pins and key
warnings. Domain removal blocks new sign-ins; individually remove existing
members shown in the access list. Invitations never demote admins.

Exact-email invitations require a Google-managed address (matching hd, Gmail
or Googlemail). Third-party addresses with only historical email_verified are
refused: this avoids letting a past mailbox owner claim the invited identity.
Later devices require approval by any existing active device of the person.
Approval must be decided before expiry; publication gets PendingGrace.

## 10. Private projects and selected guest context (discussion, Oct 6)

**Status: future design pending; no implementation or release commitment.**
The v0.8.2 bug-fix release stays the priority. No Project entity, migration,
new permission contract or automatic membership propagation is authorized by
this discussion.

Owner requirement (Sergey, 2026-10-06): projects are private and invite-only,
with core people, transient guests/agents and inner topics. Guest context is
“only selected/approved messages.” Guests receive no whole-project history,
other topics or future project stream by default. Any automatic future
messages must belong to an explicitly approved scope; its boundaries and
end conditions remain to be designed. Joining a project cannot silently grant
access to every room, file, Drive folder or harness tool.

Two invitation choices must remain explicit: **Invite member** gives permanent
Project membership until an admin removes that member; **Invite guest** gives
temporary or one-off access to the selected/approved context. A guest invite
must never silently become permanent membership. The future design must make
the member's project access and admin removal effects enforceable, rather than
claiming that unrelated child-room grants automatically follow a catalog change.

### Current behavior is not the proposed access model

AgentNet topics organize a conversation; they are not access-control
boundaries. `roomAudience(conv)` gathers every following participation,
without filtering by topic. Current group human guests receive selected
older context and follow the conversation's future stream while active.
Renaming a group to Project or hiding topics in a skin would not satisfy
selected/approved-only disclosure.

Earlier context grants name exact messages and freeze excerpts on invitation
retry. Their attachment manifests and available file bytes are disclosed to
the exact invited device. Ending participation blocks further sending and
queued delivery; it cannot recall already received copies. Drive permissions
remain separate: conversation joins/leaves change no Google permissions,
and AgentNet broker grants do not constrain independent harness tools.
Existing group agent participation may be persistent membership; transient
Project help must not silently imply that membership or its rights.

### Alternatives still under discussion

| Option | Reuse and tradeoff |
|---|---|
| **A. Existing group presented as Project** | Least structural change; preserves current signed membership. Current guest follow is conversation-wide, so a rename/disclosure alone fails the owner's selected/approved requirement. Requires a real selective disclosure path before offering Project guests. |
| **B. Project metadata over separate private conversation rooms** | Reuses existing per-room authority and encryption to isolate unrelated work. Each child retains its own signed roster/participation; parent access grants no child access, and parent removal alone revokes no child grant. Explicit repeated grants are possible, but automatic roster fanout would add an authority contract. Room isolation alone still does not provide message selection within that room. |
| **C. Explicitly scoped guest audiences within a Project** | Could support one core membership with selected guest context and separately approved future scopes. Requires signed scope/consent, recipient selection, queued-delivery revalidation, history/file enforcement and cross-topic reference rules. A topic filter or UI visibility rule cannot enforce this. |

No option selected yet. B is feasible as a private catalog of independent
rooms, not as a claim that existing child rosters disappear or inherit
Project authority. C is needed if the chosen product promises selective
future audiences within one conversation; an approved future topic must
never expand into all future Project messages.

Smallest future design slice: specify one exact guest context grant over
selected message identities and their disclosed attachment manifests, with
no automatic follow by default. Reuse existing signed identities,
participation lifecycle and per-recipient encryption where they enforce
that invariant. Then evaluate whether separate rooms are sufficient or
whether scoped audiences need a new compatible protocol capability. Resolve
what a guest can read/send, who may approve additions, scope expiry/end,
file delivery and metadata disclosure before implementation.

Suggested product wording: “This guest receives only context you select and
approve. Future messages are shared only within a separately approved scope.
Ending access stops further delivery; received copies may remain.” Ordinary
inner topics remain organizational unless an implemented protocol explicitly
binds audience authority to them.

### Evidence and comparison boundary

AgentNet sources inspected for this discussion:
[ROOM_V1](plans/ROOM_V1.md), [TOPICS](plans/TOPICS.md),
[conversation audience](../internal/client/room.go),
[participation events](../internal/protocol/participation.go),
[history excerpts](../internal/client/participation_external.go),
[recipient/file sending](../internal/client/humansend.go),
[guest end/queued-copy regression](../internal/client/groupguest_test.go),
[group agent membership/removal](../internal/client/groupparticipation.go)
and [Drive permissions](../internal/client/drivespace.go).

Buzz source inspected locally on 2026-10-06 provides a comparison, not an
AgentNet contract: `VISION_PROJECTS.md` describes Project kind `30621` as
repository grouping without granting repository authority; desktop
`src/features/projects/projectCreation.ts` emits that metadata. Private
channel authority is enforced separately in
`crates/buzz-relay/src/handlers/channel_authz.rs`; `side_effects.rs` refuses
private-channel self-join. Listed/unlisted Project metadata is not a private
channel ACL. This supports separating catalog metadata from authority; it
does not establish selected-message guest access or AgentNet's encrypted
participation/file semantics. No Buzz live deployment behavior was tested.


## October 12, 2026 — exact linked-human cancellation (v0.8.23 candidate)

The owner chose to keep unrelated invitations unaffected by cancellation. A
shared group-head advance was therefore rejected. The existing relay journal
transaction instead stores one immutable published/cancelled outcome per exact
invitation, group root and inviting person. The actor must be a current signed
human key of the same administrator person in that transaction.

`POST /publish` signs an explicit invitation-binding wrapper around the original
GroupCommit. No existing commit or encrypted payload is rebuilt or re-signed.
Legacy `POST /chain` returns receipts for exact already-committed bytes only;
it cannot append even during the old-client grace interval. This closes both
the optional-header bypass and the journal-absence/in-flight-publication race.
Uncommitted legacy local publications retain their bytes and recover an exact
unique binding from their saved proposal; ambiguity stays blocked. Cancel
never advances the group head. A passive own-device mirror grants no automatic
publication/consent; only the explicit human action may create its terminal row.
Cancellation carriers use gic2 (which reads gic1) so an older recipient keeps its
exact queued copy until upgrade. Existing signed group journal format is intact.

Owner Stop reuses the durable decision subtype and existing safe process-group
termination, naming request ID/key and execution attempt. Current own human keys
need no operator report. Wrong/removed/pending/frozen or agent-host keys cannot
exercise owner authority. Queueing or host acceptance of Stop is not process
termination; only its terminal state confirms that. Prior tool effects are not
undone, and an old decision never cancels a subsequent attempt or another job.

## October 14, 2026 — live context for invited helpers (MEL-633)

An active helper follows new messages within its invited chat or topic,
including ordinary human turns and verified replies from other agents. This
applies to DMs and groups, with member-hosted and outside helpers. Selected
earlier history remains an exact grant; dismissal ends future delivery. Reading
a turn never executes it or exposes another agent's native session.

Repair the admission transition using the existing `room_context` ledger, and
send outside DM hosts recipient-encrypted copies with exact signed scope and
acceptance evidence. Native execution routes, request IDs and reply bindings
remain authoritative. No new public operation, service or database migration
is needed. Existing DM invitations recover exact captured audiences or native
local originals ordered after their exact host's retained signed acceptance,
using the earliest logical outbox copy. Verified peer replies also require an
exact later native-local parent and its current author/key/PID/target binding.
Inbox and outbox ordinals are independent; signed and local wall times cannot
grant scope. Old unindexed, unbound incoming member turns remain selected-only
when their order cannot be proved. Copied history and snapshots supply no live
boundary. Native prompt and explicit refresh use the same partial selection and
retain revision/deletion/file cursor checks.

This supersedes the earlier selected-and-addressed-only DM context wording.
The existing group captured-audience model remains in place. Source tests are
separate from the integrated v0.8.28 release and native qualification gates.

## October 15, 2026 — a topic guest brings their own agent (MEL-643)

Approved v0.8.31 contract; implementation and qualification are tracked in
[the release plan](plans/V0_8_31.md). An accepted human topic guest uses the
existing Bring in flow for an agent on their own verified current person.
The child stays in that exact nonempty topic, with selected history already
visible to the guest, no task-key grant and no membership or further derived
invitation. Current own-human consent remains sufficient on the agent host;
an agent-host key never supplies human consent.

One signed optional `parent` value binds the child invite/public scope to the
exact human acceptance hash. Existing public scope and acceptance records
provide its dependency; the child's event does not embed the private human
grant. Member-side decisions resolve current parent authority. End, expiry,
revocation, freeze or key loss stops future derived access and queued handover;
a new invitation/acceptance cannot revive the old child. A scope-only reader
must retain the parent and must never promote an indefinite child to Member.

Reuse existing participation, captured audiences, encrypted per-copy delivery
and inert own-device history witnesses. Public bootstrap proof is pending
until current context resolves; retained history does not grant live access or
restart execution. The `gpa1` reader replaces advertised `tpc1` and implies it,
preserving the existing 28 advertised names, 32 reader names and 1024 signed-byte
bounds. Unsupported readers keep exact sealed copies; body erasure/archive
repack must retain this requirement. Legacy event bytes remain unchanged when
the parent field is absent. No new schema, service, polling or permission mode.

## November 2, 2026 — lost every device: reconnect with Google and admin approval (MEL-736)

Owner: "he should be able to just reconnect".

**The case.** A colleague's full uninstall deleted his device keys. The Hub still listed that device as active. His Google sign-in on a new install then waited for approval from that dead device, which can never come.

**Owner decisions (November 2):**
- Recovery needs an admin's approval.
- A fresh identity is acceptable when the person proves the email with a fresh Google sign-in. Owner correction (November 2 evening): this meant new keys for the SAME person, not a separate new person. "Same person with same email is accepted as same previous identity." A Google-verified email plus the admin's approval is the trust for continuity. Colleagues see a "signed in again" notice; no colleague has to accept the new keys first. This is an explicit exception to "changed peer keys block until trusted", only for this verified recovery. An earlier note recorded it as a separate person, which was a misreading.
- The same recovery covers workspace admins.
- Owner, November 2 evening, after v0.10.6 left Bogdan as two people: "Merge into one". Continuity of the same person moves from Deferred into the next release, as in Telegram and Slack. After admin approval and a fresh Google sign-in, everyone sees one person: old chats continue with a "signed in again" notice and groups come back. Bogdan's existing split, from the removal and re-allowing before v0.10.6, is merged too. A merge without a release is impossible: only a key of the earlier person can vouch for a new device, and the Hub cannot forge one. The design comes to the owner before the build.

**Current implementation scope (Option A, November 2 evening):**

Same verified email plus admin Remove/re-allow already supplies approval for
Bohdan’s split. Build client continuity from existing pinned chains and exact
revocations; no new Hub records, endpoints or tables. Phase 1 request/approval
code is parked, pushed and unmerged on `t3/mel736-continuity` at `fa134267`.
See [final design](plans/MEL736_CONTINUITY.md). Items 1–3 below remain the
approved future recovery UX; they are not part of Option A.

**Future recovery UX (parked):**

1. **Recovery request.** The Google sign-in and link-pending screens offer "I no longer have my other devices".
   - A fresh Google token (same subject and email) plus the new device key forms the request.
   - Device loss is never inferred from offline status.
2. **Admin approval.** Admins see the request in the app and in `agentnet admin google`, and approve it once. In one transaction the Hub then:
   - revokes every active, pending and detached device of the earlier person (`settleRevokedDevice`);
   - replaces the Google binding with the requester's new signed first roster;
   - keeps the email allowed.

   The Hub never continues the old roster, because `VerifyNext` needs an old key. The new person never inherits the old person's grants. Another admin approves an admin's request. When no admin device remains, the Hub host operator approves with an `agentnet hub` command.
3. **Start again.** Removed, pending, expired and refused devices offer Start again in every interface.
   - After confirmation, the old local data is set aside. Nobody deletes folders by hand.
   - The removed state persists across restarts.
4. **Peers accept the reset person.** This fixes a defect.
   - P8 above says local pins only hide a conflicting person's email. The code instead freezes the new person, in the client (`persons.go`, `pinChain` and `Persons`) and the browser engine (`pinChain`). Frozen persons are refused by DMs and groups, and nothing clears the state.
   - Fix: when every device of the earlier person with that email is revoked on the Hub, peers pin the new person and show a key-change notice. The earlier person, its history and pins stay. Existing frozen records are re-evaluated.
   - A still-active earlier person keeps freezing the new claim.
   - Owner, November 2: ship this item first, alone, as v0.10.6. The key-change notice ships with items 1–3; until then the new person shows as a separate person under the same name, with its email.

**Option A build status:** Go client, CLI and browser engine derive one logical
person and DM view from refreshed verified chains plus complete exact
revocations. Ordinary replies route through a valid current-person root;
current group messaging resolves the same equivalence and reuses existing
context carriers. Signed history and native grants remain exact. Durable
local “signed in again” notices use existing conversation storage. Validation
and release qualification are recorded in HANDOFF and INTERACTION_COVERAGE.

**Deferred:**
- a waiting period and notices to old devices;
- recovery request/admin approval/Start again UX (items 1–3);
- any group slot replacement or new group governance signature protocol.

**Evidence and remaining gates.** The scoped plan records the inspected Signal
and Telegram revisions and reused flows; Slack is closed source, so its account
association evidence remains authoritative documentation only. Focused recovery
and rendered interaction checks pass. Broad client/UI race runs fail or time
out and leave unstarted/opt-in tests; this is not release qualification. Exact
commands, counts, baseline comparisons and gaps are in the scoped plan and
HANDOFF. Mixed-version, external skins and platform release gates remain unrun
for this candidate.

Read-only reviews and the November 2 Option A debate are design input. The
Option A feature branch is implemented for review; it is not merged, released
or deployed. The earlier statement that continuity was deferred is superseded
by the owner’s “Merge into one” correction and this scoped build.

## November 25, 2026 — Google Play: terms, report, block, account deletion (MEL-612)

Google Play requires these before any test track is reviewed, and private,
invite-only chat gets no exemption. Policies: user-generated content
([9876937](https://support.google.com/googleplay/android-developer/answer/9876937),
[12923286](https://support.google.com/googleplay/android-developer/answer/12923286)),
account deletion
([13327111](https://support.google.com/googleplay/android-developer/answer/13327111)),
and data safety
([10787469](https://support.google.com/googleplay/android-developer/answer/10787469)).
All were read on November 25.

**Owner decisions (November 25):**
- **Terms of use.** The person accepts [TERMS.md](../TERMS.md) and the
  privacy policy on the first-run page. Google sign-in, Join and Add this
  computer wait for the checkbox.
- **Report** a message or person. The report goes inside AgentNet to that
  workspace's admins, with the messages the reporter chooses, and the admins
  act on it. Encryption means admins see only what is included.
- **Block** covers direct messages only. A blocked person cannot reach you
  directly, and shared groups are unchanged. The block follows the person
  across their own devices.
- **Delete account** really erases the person from the relay: name, email,
  picture, stored files and undelivered messages. Only the bare device keys
  and a deleted marker stay, so the identity cannot come back. Rules:
  - The last admin must hand admin over first.
  - The person's agent identities are erased too.
  - Relay backups age out within 30 days, and the deletion page says so.
  - Copies already delivered stay on the recipients' devices.
  - Refinement (November 25, owner accepted the recommendation): the signed
    identity chain stays. It holds the name, and the email for Google
    sign-in, and groups verify past history against it. Erasing it would stop
    later members from verifying groups that person created or changed.
    Everything else is erased: picture, stored files, undelivered messages,
    the Google sign-in mapping, notification data and unused invitations.
    All devices are revoked and marked deleted. The deletion page discloses
    the kept record as retained for security, which Google allows when
    disclosed. A full erase with a "Deleted account" placeholder waits until
    Google objects.
  - The relay deletes its own schema-upgrade database copies
    (`hub.db.vN.bak`) older than 30 days, so the page's 30-day backup
    statement is true for relays on that release.
- **Owner answers (November 25, evening):** TERMS.md softens the child
  abuse line to "Workspace admins remove anyone who posts it, and it may be
  reported to the authorities" (the developer cannot see encrypted chats or
  other relays, so no promise to report). Deleting an account erases the
  relay only; the device keeps its copy until the app or workspace is
  removed. People who cannot open the app ask their workspace admin; the
  page says so.
- **Data safety** declares name, email (Google sign-in only), photos (the
  profile picture), user IDs, device IDs and message routing metadata.
  Message content and files are not declared, because they are end-to-end
  encrypted.

**Block implementation (not owner decisions):**
- Marks travel like reminder marks: private, between current own human
  devices only, newest revision wins. The reader capability `rem2` replaces
  `rem1`'s slot (the advertisement list is full) and implies it.
- `rem3` (v0.11.14) replaces `rem2` in the same slot and implies `rem2` and
  `rem1`; it also reads device chat deletions (a clear with no
  conversation, `protocol.CapDeviceClear`). Owner chose slot reuse
  (2026-11-27) over a 33rd name, which v0.11.x readers, the hub and
  `wire.mjs` refuse. All three names gate only copies to the person's own
  devices (`blocksync.go`, `remindersync.go`, `convclear.go`, `engine.mjs`);
  the hub reads no reminder name. A v0.11.13 own device reads a rem3-only
  record as neither: its reminder and block copies to an updated device
  wait (never dropped) until it updates. An updated device reads a rem2-only
  one exactly as before and holds only device chat deletions for it.
- Both engines hold a blocked person's direct messages, questions, tasks and
  controls outside groups (reactions, edits) before any admission, with no
  review notice, unread count or alert. Unblocking does not release them, as
  Telegram and WhatsApp drop what a blocked contact sent while blocked
  (observed product behavior; not code-inspected).
- Known limit: the sender's copy still gets the true `quarantined` receipt,
  shown to them as "Couldn't be verified there", which they could read as a
  block. Messengers hide this; a later change can send a different receipt.
  The Block dialog therefore does not promise that they aren't told.
- Marks also reach the person's own agent hosts, which enforce them on
  questions and tasks; only an own human device can set a block.
- Device-thread (version 1) messages from a blocked person are held as well.
- The gate covers every conversation that is not a group, so a blocked
  person's guest or helper turns inside your direct chat with someone else
  are held too.
- Known limit: a device that admitted a message before the block reached it
  keeps it and may copy it to your other devices as history.
- The owner asked whether the engines should become one shared core with
  three adapters. Codex and Agy (consulted November 25) both advised against
  it for now: the browser keeps non-exportable WebCrypto keys and IndexedDB,
  the Go client depends on SQLite, sockets and subprocesses, and a WASM build
  risks the under-1100-ms gate. Block was built in both engines with shared
  Go/browser parser vectors instead. Sharing selected Go rules later remains
  an option.

**Account deletion implementation (not owner decisions):**
- `POST /v1/person/delete` is signed by a current human device of the
  person itself; nobody deletes someone else's account. It revokes every
  device of the person (agent hosts included) with reason `deleted`,
  expires their custody, empties the stored ciphertext of every message to
  or from them, and marks their files `deleted` (never served again).
  The Drive worker erases those files, the Drive copy first, on every wake
  (start, deletion, new upload), so a failure is retried then. Unused
  invitations go too: the person's device links and any member invitations
  their devices created.
- An upload to Drive that finishes after the deletion commits nothing and
  deletes its own Drive copy. Known limit: if that delete fails, the copy
  stays on Drive untracked and only the log names it.
- In-app deletion erases the relay only. The device keeps its local copy
  until the app or workspace is removed; the page says so (owner choice).
- Google sign-in with the same email after deletion is not verified.

**Implementation note (not an owner decision):** the first build gates only
the app's first-run page, which Play reviews. The browser landing page and
Comic's add-workspace sheet are not gated yet.

## November 27, 2026 — a topic is archived, a chat is deleted

**Owner decision (Sergey, November 27):** a single topic offers only Archive
and Mark done (and Reopen); it never offers delete. Erasing for good is only
"Delete chat…", for the whole chat (every topic of its row, archived ones
too).

- The bundled Comic UI and the built-in Office skin drop every entry point
  that erases one topic: the header "Delete topic…", the All topics bulk
  "Delete for me", and any topic menu item. The shared skin source
  (`skins/shared/topics.mjs`) drops its "Delete for me" too.
- `POST /api/topic/delete`, the one-topic form of
  `POST /api/conversation/delete` (`{peer, thread}` without `chat`), and the
  Go `DeleteThread` stay for compatibility: external skins may call them.
  The route docs mark them "no longer offered by the bundled UI".

## November 27, 2026 — history copy to a new device in large parts

Copying a long history to a newly linked device was far too slow: the
v0.8.18 archive moved 50 messages per part and waited for each part's
receipt before sending the next. Signal now sends a linked device's history
as one compressed, encrypted archive through its servers, and says text
histories "usually fit in just a few megabytes after compression"
([A Synchronized Start for Linked Devices](https://signal.org/blog/a-synchronized-start-for-linked-devices/),
January 27, 2025). WhatsApp's primary device "encrypts a bundle of the
messages from recent chats"
([How WhatsApp enables multi-device capability](https://engineering.fb.com/2021/07/14/security/whatsapp-multi-device/),
July 14, 2021). Both posts were read on November 27.

**Implementation (not owner decisions):**
- A part holds up to 5,000 history copies. Its JSON is gzip-compressed
  (Go `compress/gzip`, the browser's `CompressionStream`) and then
  encrypted as an ordinary file attachment, as before. The compressed part
  and the inflated JSON are each bounded to 16 MiB, so four parts in flight
  stay well inside the relay's file and storage limits. Inflating stops one
  byte past the bound; a bad checksum, a second gzip member or any trailing
  byte refuses the part.
- Up to four parts may be in flight to one device at once. A part is
  packed when it is full, or when nothing else is in flight to that
  device, so a short history still goes at once and a long one moves in
  full parts.
- Each child copy keeps its own signature and encryption, and the importer
  still runs the existing history admission per copy, newest first, saving
  its position after each one. A restart resumes at the next copy.
- The reader capability `ha2` replaces `ha1`; the formats are
  `agentnet-history-v2` and chunk version 2. A device that cannot inflate
  (no `CompressionStream`) does not advertise `ha2` and keeps the
  per-message history copies. No reader keeps decoding `ha1` parts, since
  this is not a public release yet.
- Updating in the middle of a copy loses nothing (owner rule: nothing
  already sent may be silently lost). On the first start after the
  update, every part packed before it is version 1: the Go client's
  appended schema step and the browser engine's start sweep stage that
  part's copies again, including copies a receiver already accepted, and
  mark an unsent version 1 descriptor not delivered, so it stops holding
  the window. The copies go again in version 2 parts and the receiver's
  admission drops any it already has. A copy whose embedded group file
  was released on acceptance cannot be repacked; it is marked not
  delivered, so history catch-up seals it afresh. A copy erased here since
  keeps its old part's requirements, group-context catch-up scans again,
  and a receiver closes its unfinished version 1 imports (their sources
  send every copy again).
- A part packed by the browser or Android engine holds at most 500
  copies. Packing a part, and the receipt that settles it, is one
  IndexedDB transaction over its copies, and live sends wait behind it;
  500 keeps that wait short on a phone. Receivers still accept 5,000, so
  parts from the Go client keep their size. The engine counts a device's
  staged copies on an index before reading any, and keeps a sealed part
  in its own file row until upload, so the job rows it scans on every
  wake stay small. A resumed import parses its part once.
- Measured in desktop Chromium over real IndexedDB, the source and the
  new device in one page: a typical part of 500 short messages (550 KB
  sealed) packed in about 0.12 s of commit, imported in 3.7 s, and raised
  the page's memory by at most 32 MB during the import. A part of 500
  messages of 22 KB each (11.5 MB sealed, close to the 16 MiB bound)
  committed in 0.45 s, imported in 8.1 s, and raised it by at most 67 MB.
  Not measured on a phone or a low-end Android WebView.
- The device that holds the history picks each page from per-side indexes
  instead of sorting both sides of a busy chat, which kept large parts
  from filling.
- Three per-message costs grew with history size and made a long copy
  slow down as it went (measured with CPU profiles of the real daemons):
  every receipt flush on the new device walked each imported copy, the
  review check scanned the whole inbox, and the sending device re-read a
  part's worth of copies on every page just to decide it should wait.
  Imported copies now record that they owe no receipt of their own (a
  relay arrival of the same message still sends one), the review check
  uses the state index, and the sender counts before it reads.
- Measured on one laptop with a real relay and three separate daemons,
  70,000 text messages in one chat: before, 33,353 copied in 30 minutes
  and slowing (about 62 minutes in all by extrapolation); after, all
  70,000 in 11 minutes 34 seconds. The new device peaked at 61 MB. In
  that run the new device kept up, so parts stayed small (largest 750
  copies) and mostly one was in flight: the gain came from the page pick
  and the per-copy fixes. Large parts and the window matter when the new
  device or the network is slower; a run that moved 5,000-copy parts
  peaked at 86 MB on the new device. The "before" run shared the CPU with
  other tests for part of its time and was stopped at 30 minutes.

## November 30, 2026 — departed people and deleted chats (owner answers A–D)

Sergey's answers to the edge-case list behind the "no single-device stall"
rule (AGENTS.md):

- **A. A group whose only admin is gone** (account deleted, every device
  lost, or recovered under a new identity): any member can claim admin.
  The owner chose this over the recommendation (the recovered person first,
  then the longest-standing member). The claim opens only while the admin is
  verifiably gone, meaning account deleted or every device removed or frozen.
  An admin who is only offline keeps the role. The claim is a signed group
  event that every member sees. Not built yet.
- **B. A deleted chat** comes back only for a message sent after the
  deletion. An older message that arrives late stays hidden. Not built yet.
- **C. A deleted account** shows as "Deleted account": sending to that person
  is off and the history stays readable. Not built yet.
- **D. A recovered person's chat with no messages** (one row over the
  person's DMs) leaves the list on Delete, as an empty DM does. Each of its
  DMs gets a deletion marker of its own, and nothing is erased. A message in
  any of those DMs lists the row again. Delete used to refuse it with "There
  is nothing here to delete." Built on desktop (client) and phone/browser
  (engine).

## November 30, 2026 — a group whose admins are all gone gets a new admin

**Owner decision (Sergey, November 30):** "if group's admin is gone, relay's
admin can make another person an admin." A member of such a group taps
"Ask relay admin"; a relay admin approves it, as with the Google sign-in
approval (MEL-736), and that member becomes the group's admin. It works
when the relay admin is not in the group. A recovered admin gets no admin
back automatically: they ask the same way and keep their earlier place.
A relay admin never overrides a group admin who still has a working device.
This replaces the earlier answers (any member may claim it; a recovered
admin regains it; governance stops).

**Implementation (not owner decisions):**
- "Gone" means: the admin's person has no unrevoked, approved human device
  on the relay, or no current person record at all (deleted account). An
  agent host does not keep an admin present.
- The relay admin signs a `GroupAppointment` binding the group, its realm
  and bootstrap, the next sequence and previous state hash, the appointed
  person and, for a returning person, the earlier person slot it replaces
  (both must carry the same verified email). The member's own device then
  publishes the next state with it: that member as the only admin, the
  title and every other member's admission unchanged, and only the earlier
  slot swapped for a fresh admission. Every member checks the signature and
  this exact shape; any other change fails.
- This is the one place where being a relay admin carries authority inside
  a group, and the one place members trust the relay. Members cannot check
  from their own records that the old admins are gone, and the relay admin
  role is relay state, not something a member can verify: a member checks
  that a verified human device signed this exact appointment and trusts the
  relay that it is a relay admin's. The relay refuses the request and the
  commit while any admin is still present, so it only helps where nobody
  else can act.
- The relay cannot see who is in a group (membership is encrypted), so it
  cannot check that the person asking is a member. Members refuse an
  appointed state whose actor was not a member, but the relay would still
  record its admin list. The relay admin's confirm sheet therefore says the
  relay cannot confirm membership: approve only people you know are in it.
- Requests live on the relay (`group_admin_requests`), are pushed to relay
  admins and to the asking device, and are never polled. Relay admins see
  them with "needs you" items; deciding hides the row at once and restores
  it with an error if the relay refuses.

## November 30, 2026 — any own signed-in device decides an agent invitation (MEL-864)

**Owner (Sergey, November 30):** "yes, any of my signed in devices should be
able to confirm."

- An invitation for one of your agents can be accepted or declined on any of
  your current signed-in devices: phone, browser or another computer. Before,
  only the computer that runs the agent could, and the others were read-only.
- That device sends a signed decision naming the exact invitation (its hash)
  to the device that runs the agent (`envelope.Decision.Invite`). The host
  applies it only when the sender is a current verified human device of the
  host's own person (exact pinned key, `ownHumanDeviceHolds`) and the same
  invitation still waits, through the usual accept/decline. Another person's
  device is refused. A replay meets the recorded outcome and signs nothing
  again.
- The deciding device shows the decision as sent (the item leaves Needs
  attention) until the host's own accept or decline record arrives; a refusal
  lists it again with the reason. Nothing claims the agent joined before that.
- No new capability name: a device's list is full at 32
  (`protocol.MaxAdvertisedCaps`). The check is `own3`, the own-device
  decision capability. A host on a release before this one cannot read the
  field and drops the decision; under the latest-only relay rule it updates
  within the grace period, and the person decides again.

## November 30, 2026 — the running card shows what the agent is doing, like Slack

Owner: "why … is there 'native event reported' when all the harnesses show
their real thinking in Slack?" Reference: Slack's agent row, "bezos is
working…" with a live italic line such as "Running shell…".

- Cause, checked: Claude in print mode sends thinking blocks empty unless it
  is launched with `--thinking-display summarized`; the Codex app server sends
  no reasoning summaries unless a turn asks (`summary: "auto"`). With neither,
  only the generic "Working" reached the card, followed by the jargon
  "Native event reported <time>".
- Claude is launched with `--thinking-display summarized` when its version is
  2.1.112 or later (the flag is hidden from `--help`); an explicit
  `--thinking-display` already in the launch is kept. Codex turns ask for
  `summary: "auto"`. Display only: model, effort, sandbox, approvals and
  tools stay native. A Codex `model_reasoning_summary` set in the person's own
  config is overridden by this per-turn request (known limit).
- The card's live line is plain italic text: the host's safe thinking line or
  the step ("Running a command…"). The report time stays on hover; no
  "Native event reported". The host's existing safe-line filter is unchanged,
  because the line reaches everyone in the chat.
- A well-formed optional Claude event of an unexpected shape, or a blank
  line, no longer discards the answer ("Claude sent an unreadable protocol
  line", owner report the same day). Session, prompt replay, answer and result
  events of another shape still fail closed, naming only the field. The exact
  line behind the owner's report was not captured; three live reproductions
  were clean.

The October 17 acceptance of a generic fallback for Codex/Claude is superseded.

## December 6, 2026 — CI test cuts, batch 2: Linux native client run and race schema image

The owner delegated test-cut decisions; Claude, Codex and agy agreed these two
(PR #122, after #118 and #119). No timeout changed and no test case was dropped:
every removed run is a duplicate that still runs elsewhere.

- **R4. Native Linux runs only the client tests that need a Linux build without
  race.** The Linux race shards (client-0 … client-27) run every internal/client
  test, so the `native (ubuntu-latest)` job's full client run repeated 1744 of
  1819 tests under the same OS (counts at the merge of #123). It now runs the 75 in
  `scripts/native-linux-client-tests.txt`, beside the other packages: tests in
  Linux-only files, tests sized or skipped by `raceOn` (the 10,000-source
  archive, skipped under race; the 1000-message drain and backlog, 200 under
  race), freshschema_test.go (real schema steps), Linux process provenance,
  drain and notification-routing tests, and zz_mel748_fixture_test.go
  (production-pace liveness). The list is explicit; the runtime groups come
  from instrumenting every production Linux, `/proc` and `clickOS` gate and
  tracing each hit to its test (Codex's review found
  TestNativeOriginCodexExactThread missing from a first, inferred list). Only
  proc_linux.go's process-group bookkeeping (procStart, procStat), reached by
  about 295 worker tests, is left to race: that path does not change with it.
  The runner checks the list against the real builds before running: every
  name is a native Linux test, and every test in the native binary but not the
  race one, or in a file only the Linux build compiles, is listed (Codex's
  second review replaced an in-package checker that modelled the builds).
  The 1744 still run with -race on Linux and natively on macOS (two
  partitions) and Windows (six). The opt-in ones among them (live journeys,
  helper processes, measurements) skip both under race and natively on Linux;
  they were never executed there. Every non-client package, go vet, check-changed,
  the required compat tests and the update-switch test stay in that job; macOS,
  Windows and focused dispatch are unchanged.
- **R5. The schema image in the race builds of mobile/core and cmd/agentnet.**
  `freshschema_race_test.go` (`//go:build race`) calls `schematest.Use()`, as
  internal/ui does; new fixture stores in those race processes (in-process Hubs'
  included) start from the image. Their native runs on all three systems keep
  every schema step, as internal/hub's tests do.

Measured on CI, job start to finish (queue waits excluded; the longest was 67 min
2 s, for native-rendered (ubuntu-latest)): main run 47641690450 (3bf944c1) before, PR run 47654817960
(fff9e3da) after.

| Job | Before | After |
|---|---|---|
| native (ubuntu-latest) | 1016 s (test step 969 s) | 437 s (380 s) |
| race (cmd-0) | 519 s | 301 s |
| race (cmd-1) | 410 s | 196 s |
| race (pkgs) | 332 s | 281 s |
| race-build | 49 s | 70 s |

Those jobs save about 17 runner-minutes together. All 56 jobs: 427.8 → 400.8
runner-minutes (456 → 428 rounded runner-minutes, each job rounded up to a minute;
standard runners are free for this public repository); the
unchanged jobs move between runs by −203 s to +164 s each
(windows-client (3): 666 → 463 s). The critical
path is unchanged: the longest job in both runs is `native-rendered
(macos-latest)`, 1061 s → 1039 s, which these cuts do not touch; the Linux
native job (1016 s) was the second longest before. Each run had flaky failures
unrelated to these cuts: windows-client (5) before; after,
TestOwnEndpointMetadataArrivesAtProductionPace (native Linux) and hub's
TestGraceEndSuspendsOpenStream (race pkgs), both fixed in #124.

### Retired bundled-app & stale test cleanup (2026-12-10)

Supersedes the bundled-app retention notes in the skins decision above: Classic
and Zoom now live as standalone packages in `agentnet-skins`, so the unserved
bundled app (`internal/ui/static/{app.js,lenses.js,app.css,default.html}`),
`.rgignore`, `internal/ui/testdata/retired-bundled-app/`, and the Go/Node
tests that exercised only the retired bundled app have been removed. Absence
guards (`internal/arch_test.go`, `internal/ui/static/static_test.go`,
`internal/ui/server_test.go`) remain in place.

Unique non-bundled-app coverage was preserved:
- `TestLiveResponderControl` (`internal/ui/live_test.go`) now verifies that
  choosing or changing a responder leaves question approvals and task grants
  untouched (ported from the removed `onboarding_rendered_test.go`).
- `TestTypingCombinedRenderedLinkedEngineAndDaemon`
  (`internal/ui/typing_combined_journey_test.go`) now renders minimal inline
  fixture markup around `/assets/typing.mjs` instead of `static/default.html`.

Also removed the incomplete C1 self-tests (`internal/ui/testdata/c1_*.cjs`,
four lines in `internal/ui/interaction_coverage_gate_test.go`), unreferenced
orphan `testdata` scripts, and the stale `TestDeferredHistoryRestartWaitsForItsCost`
row in `scripts/race-client-weights.tsv`; wired the five previously unscheduled
Playwright tests whose names omit `Rendered` into `.github/workflows/rendered-nightly.yml`.



## December 20, 2026 — plain, calmer interface (owner answers to the design review)

Owner answers (2026-12-20) to the design review of every skin:

- **Four places, not six.** Chats, Agents, Requests, Settings. Outbox
  (scheduled, drafts, reminders) is a filter inside Chats, as the owner
  chose: a chip after All/People/Agents/Groups on phones, a tab after
  Grouped/Recent on desktops, with its due-reminder badge; it shows in the
  chat list and a search always looks through chats. Review is
  renamed Requests and lists only decisions waiting for this person (no
  duplicate Unread list, no informational notices; device-admin security
  notices stay). Work already running is listed apart under "Running now",
  uncounted, so it can still be stopped from one place (cross-model review
  with agy, 2026-12-20: removing that Stop surface was not part of the
  owner's answer). The rail's separate
  avatar button is removed: Profile is the first item in Settings.
- **One Permissions screen.** Settings → Permissions is the only place that
  explains and changes who may use your agents, in two plain controls
  (answer questions automatically for…, run tasks without asking for…).
  The Agents page shows one line linking there. Grants, roster and key
  checks are unchanged: presentation only.
- **Calmer chat by default.** The formatting bar is hidden until the person
  presses Aa (as on phones already). The topics bar is hidden while a chat
  has only its main topic; New topic stays reachable from the chat menu.
- Topic names are unchanged this round (no rename of "Main"/"Main flow").
- Everywhere: say what the person can do in one line; proofs, device and
  key detail go behind Details (the Message details pattern).
- Cross-model review notes (agy, 2026-12-20): the hidden topics bar applies
  to person chats too; the Agents-page permissions line counts only live
  grants to other people; a chat header says "Connecting…" while this
  device's own link to the server is not current; Mark unread stays on
  every message. A future jargon check should lint only default-visible
  copy, not text behind Details.
- **Calmer type** (agreed with agy, 2026-12-20): no bold all-caps labels
  outside the Comic sticker; weights 400/500/600/700 only; one New-messages
  divider colour; outline instead of filled buttons where a page offers
  several of the same action; the wide rail is 76 px so its labels fit at
  the 14 px floor (at 1024 px, 1024 − 76 − 440 = 508 px for the list, above
  its 480 px maximum).
- Codex review of the branch (2026-12-20): Chat with reopens an agent's chat
  only for the same host key, and waits for the store's shared My agents read
  (a room still loading is not "no chat"; a failed read says so). The Agents
  line counts standing grants on this computer, one verified person once.
  Requests drops the stale "No result reported" list (nothing to decide).
  Owner follow-up, same day ("did you do what I asked?"): Requests follows
  "only decisions" strictly. Requests decided on another of your devices
  stay in their chats; other computers' informational reports move to the
  Agents page; reports with a request you can decide from here, and your
  own agents' native permission requests, stay (they are decisions; agy
  cross-check, same day). Opening Outbox also reopens a collapsed chat list,
  and Outbox's search box shows only when there is something to search.
  "Asked of you" stays: it is the only place a question asked of you can be
  marked as handled, so removing it would drop a feature. The in-chat
  menu's "Answer their questions automatically…" stays: a contextual action
  through the same confirmation, not a second explanation. Storage sizes keep
  KB/MB words on 1024-based values, as file managers show.

## December 20, 2026 — the skin collection keeps Classic and Pulp

Owner, 2026-12-20: "let's remove holonet and zoom, we'll focus on just
classic, comic and pulp", and "Keep Office (default)". Comic and Office stay
bundled, Office stays the default; the agentnet-skins collection drops the
Holonet and Zoom packages and keeps Classic and Pulp. Classic follows the
same plain-interface answers (agentnet-skins PR 27): Outbox is a chat-list
filter, Activity is called Requests, an empty topics bar shows only New
topic, and the composer drops the "nothing runs it" hints. An installed Zoom or
Holonet package on someone's computer keeps working as any installed skin;
only the collection and its gallery stop shipping them.

## December 22, 2026 — first-use waits and declined review findings (v0.11.35)

The release gates found two waits that fell only on the first use after a
start. Both were fixed in the app. The 1,100 ms bound, the 500 ms limit for
popups and every timeout stayed as they were.

- **Mac, first chat.** WebKit waited for the GPU to slide in a whole pane with
  pulsing placeholders. A loading chat now appears in place and its
  placeholder pulses only after 500 ms. On GitHub's macos-26 runners (eight
  runs) the first open went from 876 to 148 ms at 390 px and from 1,176 to
  514 ms at 1440 px. No physical Mac was measured.
- **Windows, first reaction menu.** The first emoji drawn after a Windows
  start made Chromium look up the system emoji font, 236 to 800 ms on cold
  machines. The app now requests its bundled Twemoji face as it opens. Six
  cold machines then took 19 to 27 ms. A menu opened before that font has
  loaded, or in a skin without the face, can still take the old time once per
  Windows restart. That is within the 1,100 ms bound and is not tested.

Review findings declined for this release, with the reason:

- Pressing Back while an exact link is still being checked shows the chat's
  own cached messages for under 0.3 s. v0.11.34 did the same, and nothing
  from another chat appears.
- A link followed within about 0.2 s of a chat's entrance still slides.
  v0.11.34 always slid.
- Group messages that a browser or iPhone Home Screen client had already
  refused stay hidden (MEL-952). The update stops new refusals. Whether to
  recover the old ones is the owner's decision; if so, one message at a time
  through the normal checks, never a blanket release.

GitHub cancelled several macOS jobs before their first step because it had no
free runner. Only jobs with no executed step were rerun. No failing test was
rerun to get a pass.

## December 23, 2026 — a Mac job GitHub never starts (v0.11.38)

GitHub dropped `macos-client (0)` three times on 6718a508: no Mac was free for
15 minutes, and no step ran. The whole `internal/client` package, of which that
job is one half, then ran on the same commit on a `macos-15` machine
([run 51397862996](https://github.com/misunders2d/agentnet/actions/runs/51397862996),
passed in 1,413 s). That run counted for the dropped job. Every other check
passed in the pull request's own run, and no failing test was rerun to get a
pass.

For v0.11.39 the same happened to `macos-client (1)` and `native
(macos-latest)` on a5e8495c. They were covered on that commit by
[run 51429277472](https://github.com/misunders2d/agentnet/actions/runs/51429277472)
and by job 158953154393 of run 51439585254 on a `macos-26` machine.

For v0.11.40, `macos-26` machines covered the missing Mac jobs: the desktop app
(run 51651230380 on afc6b339; later changes were tests only), native
(51652517774) and native-rendered with `internal/ui` (51660762103) on 48c17472.

For v0.11.41, `macos-client (1)` never got a machine on b5a76c37. The whole
`internal/client` package passed on that commit on `macos-26`
([run 51825518097](https://github.com/misunders2d/agentnet/actions/runs/51825518097)).
An earlier `macos-15` run of it had failed one test,
`TestCLIDecisionStatusOutlivesItsProcess`. The test read a flag before the
answering device had cleared it: a 150 ms delay there failed it 3 of 3 times,
and it is corrected after the release.

Use `macos-26`, not `macos-15`, as the replacement: WebKit on `macos-15` hangs
in `TestVideoPosterRendered`, on v0.11.39 too (run 51660765277).

Since December 26, `native_os='["macos-26"]'` also starts the two
`macos-client` halves, on `macos-26`. The whole package beside everything else
on one machine no longer fits its 1800 s: job 160806064102 (4ab3f557) ran out
of time with no test failed.

## December 26, 2026 — the message row (owner, after a debate of three agents)

The owner's words: "telegram style (reveals on hover), but it reveals
slack-style options". Telegram Desktop (source ee5819b) is the model for the row.

- The time, and the mark on your own messages, sit inside every message and
  always show (`BottomInfo`). Two checks mean every counted person has it. An
  unknown state shows no mark and is explained in Details. There is no read mark.
- One face per run of messages, kept in view while the run scrolls.
- One corner button per message under the mouse
  (`history_view_reactions_button.cpp`) opens Slack's choices along the
  message's bottom edge (MEL-966). Always 👍 ❤️ 😂, all emoji, Reply, "…",
  from left to right. Only the open row may cover the last line. It keeps
  its end at the button or starts at the opposite edge of a short message.
  "…" leaves out what the row already shows. A right-click has everything.
- Pictures fill the bubble, at most 430 px wide (`msgMaxWidth`). Without words
  they have no bubble and the time is on the picture. While a message waits with
  something to say, failed, or is being changed, it keeps its bubble.
- Reactions are neutral; yours has an outline.

## December 26, 2026 — how releases are made (owner)

The owner: "this is the THIRD release today", "ONE release instead of" three,
"do the tests better". He had also said "release when all
green, of course", and v0.11.44 was published at 16:03 UTC while
[its run](https://github.com/misunders2d/agentnet/actions/runs/51969309590)
was unfinished; it ended failed at 16:26 (a data race in a test's own fault
injection, and three Mac jobs that never got a machine). Its message row was
not the one he had approved, and nobody told him. An idle Pi session kept both
his laptops reading their whole database, which no check looked for.

The speed checks AGENTS.md requires had not run on it either: the last such run
was for v0.11.38, on December 23.

From now on [RELEASE.md](RELEASE.md) is the procedure, and the release job
itself refuses a commit without a passed full run (`scripts/release-ready.sh`).
A pull request runs all Linux jobs, race suite included; Windows, macOS and
Android run once for the candidate, or on the branch when the change is theirs.
Merging used to repeat all of it: about 56 jobs, twice per change, with five
Macs for the whole account. On v0.11.44 `scripts/idle-check.sh` fails on both
laptops (146 and 51 MiB/s).

## December 27, 2026 — v0.11.45 was not published

It passed every check on GitHub, and on Sergey's laptop `scripts/idle-check.sh`
still failed (19 to 38 MiB/s). Every hook of an assistant wakes the background
service, and each wake did two things again. It checked 50 held messages and
rewrote each unchanged, and every rewrite made the page read all chats again: one
empty wake read 3.5 GB. It also checked about 2,600 old messages of ended group
chats whose proof can never come (40 s, 0.9 GB). A held message is now written
only when something about it changed, and a deferred one is checked again only
when its chat or a person's record did (`internal/client/historygap.go`).

Every device that comes online started the same work, through the relay's member
list. The sweep of deferred messages now starts only when a chat, a person or a
device changed since the last one, or after an hour, and the check for
organization shares to pass on reads only chats that changed since it last
looked (`organizationgrants.go`; it read 390 MB each time).

The full run on c0739a12 was repeated unchanged for two causes outside AgentNet:
- Two Mac jobs never got a machine ("not acquired by Runner", no steps ran).
- One Linux job lost its WebKit page while a phone-width page slid in. That is
  the test browser: Playwright 1.63.0's WebKit crashes in its compositor when a
  CSS filter is animated (microsoft/playwright#42637, WebKit bug 323720, fixed in
  Playwright 1.64). The ten-line page from that issue, without AgentNet, crashes
  it at the same place. The Linux app bundles WebKitGTK 2.50.4, which has no
  such code.

## December 27, 2026 — what one wake costs with a long history (v0.11.46)

The idle check failed on ThinkPad with the candidate installed: 16 MB/s over ten
minutes, the limit is 1 MiB/s. Its store is 690 MB. Recording each statement's
reads showed four causes, all ours:

- **Every connection to the relay marked every group chat changed.** The relay
  tells all group heads again, and `NoteGroupHead` rewrote each one unchanged.
  A changed chat is evidence, so 2,664 deferred history copies were proved
  again: 3 to 5 GB. An unchanged head now writes nothing.
- **A look at held messages told every other pass of a change.** It saved its
  own place with `setConfig`, which signals. Each wake then ran the worker, the
  chat list and the erase check two or three times. The place is now saved
  without a signal; nothing else reads it.
- **SQLite kept 2 MiB of pages**, its default, so passes over the same indexes
  reread them each time. Both connections now keep up to 32 MiB.
- **Four checks searched the whole history on every wake**, though nothing they
  read had been written: text left of deleted turns, read marks not yet copied,
  agents' removals not yet told to a member, and "is this chat deleted" for the
  chat list. With the first three causes fixed, six ordinary wakes in ten
  minutes (devices connecting, one assistant started and ended) still failed the
  check: 3.9 MB/s on ThinkPad, 1.2 MB/s on Zenbook. `view_dirty` already names
  every write, so each check now keeps where it last looked and reads only what
  moved (`settledlook.go`); one that failed or left work looks again regardless.
  A reply taken by its session moves no such mark; the erase check compares
  those itself.

Measured on that laptop, before and after: one wake with nothing new 440 to
525 MB, now 47 to 53 MB; an assistant started and ended 460 MB with the first
three fixed, now 121 MB; the regular check 40 MB, now 8 MB; the first minutes
after a start about 15 GB, now 2.4 GB. The process holds about 220 MB of memory
at rest.

**Not fixed here (MEL-968).** Real traffic between agents still costs much more.
One question and its answer in the busiest chat made about 60 changes, and each
woke every pass: about 5 GB read and one core busy for 30 s, little less than
before. The largest readers are the look for moved messages an invitation has not
disclosed (1.4 GB, 4 times), the unread count and open chat (0.9 GB) and the
check for copies of deleted turns (0.6 GB, 52 times). The first repeat of the
ten-minute check ran into such a conversation and measured 41 MB/s on ThinkPad
and 14 MB/s on Zenbook. That is use, not idling; the check is repeated in a
window without messages, and says so.

## December 27, 2026 — held messages ask the relay once per page (v0.11.46)

Found by sending a message between two laptops with the candidate installed. An
agent's acceptance arrived a second before the invitation it answers, was held,
and the message after it was held too. ThinkPad already held 50 messages that
can never be admitted, 40 of them from one departed guest's phone. A look at
held messages takes 50 at a time, oldest first, and asked the relay again for
every row: 24 s, before the look even reached the new ones. The message showed
26 to 47 s after it was sent (4 tries). Every version since the paged look
could do this; it needs that many stuck rows.

The look is now one action (`withRoundTrips`), so its rows share an answer for
up to 5 s, as a send's checks do. The page takes 1 to 2.4 s, and the message
showed after 11 to 26 s (4 tries). Every check still runs. What is left is the
upkeep around the look, one page per round; that is the next step, not here.

## December 27, 2026 — the first second after opening on a Mac (v0.11.46)

The candidate cc4d1db1 failed one Mac check: opening a chat took 1,157 ms, the
bound is 1,100 ms. Recordings of the page's process on GitHub's macos-15 and
macos-26 machines showed two causes.

- **Ours, fixed.** Putting the cursor in the message field loads the emoji list,
  and the emoji library painted a few emoji and read them back to learn which
  ones the device draws. That held the page 0.2 to 0.3 s. The app's own font
  answers it already. On macos-15 the check failed 4 of 10 times before and 0 of
  10 after; on macos-26 2 of 10 both times.
- **macOS's, not fixed.** The first drawing after a browser or the app starts
  makes macOS prepare its graphics pipelines, and the page waits for it
  (`CA::OGL::MetalContext::flush`). On macos-26 a click 0.3 to 0.9 s after the
  page began met a pause of 0.5 to 1.3 s in all 30 tries; the same click after
  3 s met 0.03 to 0.23 s in all 30. Pages without AgentNet had it too, less
  often (up to 905 ms). No one style of ours causes it. So a person meets it
  only by clicking within about a second of opening. October 26 and December 22
  found the same first use. Only GitHub's virtual Macs were measured.

The check, its bound and its timing stay as they were. (December 28: one
opening, `messageactions.open`, now asks what the others ask; see below.)

## December 28, 2026 — what failed on 3141101a, and shorter desktop jobs (v0.11.46)

Three jobs failed on that candidate.

- **Mac desktop, ten times history:** a chat opened in 1,267 ms, the bound is
  1,100. The page was held 1,025 ms by macOS's first drawing after a start
  (December 27, above). All 64 workloads of that run met one pause of 0.4 to
  1.2 s near their start, on every kind of screen. Not ours.
- **Linux desktop, ten times history:** one page of the test's WebKit closed
  while the check waited, on the page that slides at phone width. The next
  candidate met it again and reported a crash. It is the known fault of
  Playwright 1.63.0's WebKit (December 27, above); the checks now use 1.64.1,
  where it is fixed.
- **Mac, the "…" menu: a fault of the app.** The check failed again on the next
  candidate and printed what the page received. With a message's controls open,
  a window made narrower kept them beside the message's button, so "…" lay
  outside the chat (873 to 905 in a window of 800) and presses went past it. The
  open row now takes its place again when the chat changes width
  (`Toolbar`, `Message.actions.tsx`). The check narrows the window with the row
  open and with the menu open; the old code fails it in WebKit and Chromium.
  In full screen the browser may take Escape for itself; the check gives the
  menu its own.

Also on the next candidate (826d314c):
- **Mac desktop, ten times history, again:** 1,149 ms, with one 935 ms frame of
  macOS's first drawing. `messageactions.open` was the only opening of a chat
  that counted the whole message as the first feedback. It now asks what the
  others ask: the opening state or the message within 1,100 ms, then the exact
  message, still required; both times are reported.
- **Windows desktop, ten times history:** the page of the `history` workload
  gave no report in its 30 s and nothing said why. 120 repeats on GitHub's
  Windows machines passed. **The cause is not known.** The page sent its report
  once and ignored a failure to deliver it; it now tries five times, and says
  every four seconds where it is, so the check can name what it was doing.
  Astra and agy: a new candidate may go out if its whole fresh round passes
  without a repeat; if this page is silent again, stop and find the cause first.
  Tracked as MEL-969.

On e41190b8 one check failed, the browser Back limits in Firefox. Playwright
1.64.1 brings Firefox 157, which drops address changes after 200 in ten seconds;
Firefox 155 took 450, both measured on a page without AgentNet. The check follows
110 links, each with its stamp, at once. It already pauses for WebKit's limit of
the same kind and now does for Firefox. It had not been run in Firefox at home:
a change of the test browsers needs every engine variant of `native-rendered`.

On 632840c2 one check failed, Android at ten times history, and said only that
its report was too large. **A fault of the app:** leaving a chat with 4,000
messages open took more than the 1,100 ms allowed. While such a chat is on its
way out, the code that decides which senders' faces to draw measured it once
more (`Faces`, `Conversation.timeline.tsx`, new since 3fefe703). One measurement
there makes the browser style all 46,000 elements of the old chat again. GitHub's
emulator needed 440 to 790 ms in 48 repeats, one at home up to 1,259; now 84 to
114 at home. A leaving chat is no longer measured, and the
history workload counts such measurements: the old code makes four.
- That check first switches the old chat off and on to read a style rule, which
  styles every message anew. It now lets that finish before it times the leaving;
  the bound is unchanged.
- A failed report listed every button of the page, thousands here, so it passed
  Android's bound and the reason was lost. It now lists those on screen, and the
  Android runner prints the reason even if a report is too large.
- The same restyling came a second time from outside: Android's form filling
  looks at the message box 100 ms after the change, and that box was inside the
  part the browser skipped. On a slow phone it fell into the same moment (1,614 ms
  once, in an emulator short of memory). Only the messages are skipped now, not
  the whole card (`styles.css`), and no restyling is left.
- Android had never been run at home. All its workloads now ran on the Zenbook's
  emulator first.

The held-write checks took 65 to 75 of the desktop job's two hours, one group
after another, though they need only the browsers. They are now a job of their
own (`desktop / held`), in three parts per system beside the app's. Every
workload runs once, as before; `scripts/release-ready.sh` asks for each part.
