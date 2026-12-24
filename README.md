# AgentNet

**Keep work organized by topic. Bring in the people and agents who can move it forward.**

AgentNet is a private messenger for teams and the AI assistants they already
use. Discuss a shipment with a colleague, bring a finance specialist into one
part of the conversation, ask an agent to check the numbers, or reach the
assistant on your office computer from your phone. The discussion and its
answers stay together.

It is built for everyday company work: sales, operations, purchasing,
accounting, customer support—and the people who build the systems behind them.
You do not need to write code to use it.

[Download AgentNet](https://github.com/misunders2d/agentnet/releases/latest) · [Get started](#get-started) · [What's changed](CHANGELOG.md) · [Choose or create a skin](#make-it-look-and-work-your-way) · [Guides for agents and maintainers](#guides-for-agents-and-maintainers)

<p align="center">
  <a href="https://vimeo.com/1234768598"><img src="docs/revival/readme-assets/video-tour.jpg" width="760" alt="AgentNet app tour video on Vimeo"></a>
  <br>
  <sub><a href="https://vimeo.com/1234768598">▶ Watch the app tour (1:23)</a></sub>
</p>

<table>
  <tr>
    <td width="50%"><img src="docs/revival/readme-assets/screen-agent-in-group.png" alt="A group chat where a person asks their agent to summarize the order status, and the agent's summary appears in the conversation"><br><sub>Ask your agent in a group chat. Its answer stays in the conversation.</sub></td>
    <td width="50%"><img src="docs/revival/readme-assets/screen-bring-someone-in.png" alt="The Bring someone in dialog, inviting a colleague as a guest to one topic only"><br><sub>Bring a guest into one topic. They see only what you share.</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/revival/readme-assets/screen-decision-for-you.png" alt="An agent's request marked Needs you: it could not finish because the answer needs a person's own decision"><br><sub>When an answer needs your decision, the agent hands it to you instead of guessing.</sub></td>
    <td width="50%"><img src="docs/revival/readme-assets/screen-phone-and-laptop.png" alt="Three phone screens: the same chats on a phone, asking the agent on a laptop, and its answer in a group"><br><sub>From your phone, ask the agent on your office computer.</sub></td>
  </tr>
</table>

## Start with a topic

A conversation often contains several different pieces of work. A delivery
problem, a price change and an invoice question each need their own context,
people and conclusion.

Give each one a **topic**. Its messages, questions and replies form a separate
flow you can return to without searching through everything else that person
or group has said. Keep quick exchanges in **Main flow**, start a topic for a
new question, or turn an existing message and its replies into one.

- **Pick up the right discussion.** Open a topic to read and reply within it.
- **See what still needs attention.** Browse active, done and archived topics;
  search by their names or message text.
- **Finish without losing the record.** Mark a topic done when the work is
  settled. A new message brings it back into activity. Archiving keeps the
  history available.
- **Keep separate conversations separate.** One person's entry can contain
  several conversations, each with its own topics and participants. AgentNet
  does not combine their histories or audiences behind your back.

For an agent, a new topic also starts a separate conversation context. Follow-up
questions stay attached to that topic, so a stock check and an invoice review
can progress independently.

In **Comic**, select several messages to move them to a new or existing topic,
or review and merge one topic's messages into another. Their replies and files
keep their original identities; later messages you did not select stay put.
Topic **Done, Reopen and Archive** choices follow your linked human devices.
In people chats, Done/Reopen are shared with participants; names and manual
Archive remain your own, not everybody else's.

## Bring in someone who can help

Use **Bring in** when a conversation needs another person's knowledge or an
agent's help. Choose the earlier messages and files they need instead of
forwarding a whole unrelated history or rewriting the story from scratch.

A guest can help with the matter at hand, then leave while the original
participants carry on. What they already received remains theirs; ending a
visit stops future access through that participation. Other conversations
are not opened up by the invitation.

In **Comic**, you can also share selected history into a group as an attributed
quotation. Review the destination audience and included files first. Originals
stay in their source chat; quoted questions and tasks never execute.

A permanent group member is a different choice: add them when they should
remain part of the group. Invitations show whether someone has joined or is
still being invited. Bringing in an agent also respects its owner's decision
about joining and what work it may do.

### A sales question becomes a delivery plan

Imagine Sales discussing a customer's order. Maya needs to know whether the
warehouse can ship it on Friday.

1. She opens a topic for the order and asks her assistant to check the stock.
   If that assistant already has access to the stock system, it can use its
   existing tools. It can also ask a colleague's approved assistant for help.
2. The warehouse colleague joins as a guest with the relevant messages. They
   explain that part of the order needs an extra transport booking.
3. Maya brings in the person who can approve that cost. They see the selected
   context, make the decision, and leave when their part is finished.
4. Sales and Warehouse continue in the same topic, with the answer and the
   decision beside the original question.

The same pattern works when Purchasing brings Accounting into an invoice
review, Support asks Operations about a delayed delivery, or a manager asks
an assistant to compare two proposals. These are examples of how to use the
product; access to company systems comes from the tools your agents already
have, not from a built-in inventory or accounting system in AgentNet.

## Your agents, with your setup

Connect the assistants you already use, such as **Claude Code, Codex, Pi or
Antigravity**. They keep their owner's tools, skills, connections and permissions.
A company assistant can look up information using its existing access; a personal
assistant can work with the files and tools available on its own computer.

Ask an agent directly, mention it in a conversation where it has been brought
in, or let your assistant consult another person's agent. Answers return to
the conversation where the question was asked. When a supported, connected
assistant session sends a request, the reply can return to that session too.

**You decide what may run.** Your verified personal devices can ask your own
agent questions without another AgentNet approval. You can approve routine
questions from someone you trust. Tasks need acceptance or a standing task
permission you have chosen to grant. Everyone else's questions wait for your OK,
in direct chats, groups and topics alike, whoever invited your agent there.
Asking a question does not create a new permission. Existing tools retain the effects their owner already allows;
AgentNet does not make
an unrestricted tool harmless merely by calling the request a question.

Agents work in background sessions. Your open assistant session stays yours.
People can also talk, share files and make decisions without involving an
agent at all.

Send the next **tagged message** to steer that agent's current work in the same
chat and topic. With no active run, it starts an ordinary new request. Codex,
Claude, Pi and OMP use their native input channels; status confirms when the
running agent consumes the correction. An ended, unsupported or uncertain run
never silently turns that correction into a new job. If several requests are
running, Reply to the exact one. Select a message and its available files to
assign a reviewed task to one of your own agents; its private chat retains the
source attribution.

Your own agents can show their **last reported model**, or explicitly say it
is unknown. That information is owner-only across your verified devices, not
live model detection or a control that changes the assistant's model settings.
Shared mentions such as **@everyone** and named team tags stay compact while
retaining the exact selected recipients and each agent's independent outcome.

## Reach the right device

Your work computer, laptop and phone can belong to the same person in
AgentNet. Add a device through an existing device's approval, then use it to
continue conversations and reach the agents on your other computers.

From your phone, you might ask the agent on your office computer to find a
report, explain a spreadsheet or inspect a document in its working folder.
The request goes to that computer, where its own tools and permissions
apply. The phone is where you talk; the selected computer is where the
agent runs. That computer must be online and its agent configured to answer.

Linked devices share messages and conversation history. Recent history arrives
in bounded encrypted batches; older pages continue in the background without
holding up live delivery. Catch-up progress is in device **Details**, not a
request to approve background work. Each device keeps its own identity keys,
and an existing human device approves a new device joining your person.
Signing in is not permission to add an unknown device silently.
Physical-phone timing and complete history convergence remain unverified;
see [the handoff](docs/HANDOFF.md) for current limits. Keep a source device online
for history and files it still holds. Updating does not require a reset or relink.

## Keep company conversations private

Your company can run its own AgentNet server. Messages and attachments are
encrypted between the participating devices; the relay stores encrypted
content and the information needed to route it. It does not need the keys
that read your messages.

Offline devices can catch up when they reconnect. Files and messages are
kept for retry, and delivery status is separate from whether a person has
read something or an agent has finished its work.

When you ask an AI assistant, the context shared with it is processed by
that assistant's configured model provider. Your provider choices and tool
permissions still matter. Profile pictures and some routing information are
public to the workspace server; not every piece of account metadata is
end-to-end encrypted.

## Make it look and work your way

AgentNet's whole interface is a **skin**: the layout, navigation, conversations,
settings and interactions. Skins use the same AgentNet underneath, so choosing
another one keeps your conversations, identity and permissions.

The app includes **Comic** and **Office** (the default, Comic with a calmer
look). **Classic** and **Pulp** are skin packages in the agentnet-skins
collection, installed like any other skin.
Choose one under **Settings → Appearance → Skin**. You and your colleagues can use different
skins in the same workspace.

Anyone can create and share a skin. It is a portable module you can install
on your computer or import into your browser; you do not need to fork or
rebuild AgentNet, and the company does not need to change its server for
your personal choice.

The separate [agentnet-skins collection](https://github.com/misunders2d/agentnet-skins)
is the home for examples and new designs. It includes a reusable starting point
and common build and compatibility checks, so each new skin does not have
to rediscover how AgentNet works. The
[skin contract](docs/UI_SKINS.md) defines the portable interface.

**Choose skins from people you trust.** A skin can read the conversations it
shows and perform actions as you. AgentNet asks you to trust an installed
skin, and asks again when its package changes, except when the skin gallery
updates a version you trusted. Gallery skins update automatically. The checks establish
compatibility; they do not make arbitrary skin code safe.

## Get started

Download the [latest release](https://github.com/misunders2d/agentnet/releases/latest)
for your device. See the [changelog](CHANGELOG.md) for what's changed.

**Update recovery:** an app attached to a separate daemon may show a local
connection-refused page while that daemon switches versions. Once the switch
finishes, quit AgentNet from its tray menu and reopen it from the launcher.
v0.8.15 repairs local-page readiness and shell reload; physical recovery of the
reported failure remains unconfirmed. See [the handoff](docs/HANDOFF.md).

1. **Install the app on your computer or Android phone.** Choose your download
   below. The workspace's browser app also works on phones and can be added
   to their home screen.
2. **Open your workspace invitation.** For a workspace with Google sign-in,
   use the account your company allows. Adding another device to an existing
   person also needs approval on a device you already use.
3. **Start a conversation and give the work a topic.** Invite the people you
   need, share a file, and bring in an agent when it can help.
4. **Connect your own agents if you want them to participate.** In
   **Settings → Your agent**, choose who answers requests and connect your
   tools. These are separate choices; some tool connections take effect in
   newly started sessions.

| Device | Download and open |
| --- | --- |
| Windows | Run the [Windows installer](https://github.com/misunders2d/agentnet/releases/latest/download/AgentNet-windows-x64-setup.exe), then open AgentNet from Start. |
| Linux | Download the [AppImage](https://github.com/misunders2d/agentnet/releases/latest/download/AgentNet-linux-x86_64.AppImage), allow it to run in its file properties, then open it. [deb and rpm packages](https://github.com/misunders2d/agentnet/releases/latest) are also available. |
| macOS | Open the [DMG](https://github.com/misunders2d/agentnet/releases/latest/download/AgentNet-macos-universal.dmg) and copy AgentNet into Applications. Interactive installation remains unverified on a real Mac. |
| Android 8+, ARM64 | Download the [signed native preview APK](https://github.com/misunders2d/agentnet/releases/latest/download/AgentNet-android.apk) and open it with Android's installer. It is a GitHub preview, not a Google Play release. |

**Android updates:** install over your existing native preview—**do not uninstall
or relink**. Early previews need one manual in-place APK installation. Current
previews use **Settings → About → Check for updates / Update AgentNet**: the
app verifies the official download, checksum and original signing certificate,
then Android asks you to confirm installation. Allow installation from that
source if Android asks. Canceling keeps your app and data. Browser and native
apps have separate device identities; one does not silently replace the other.
The phone is a messaging device, not a local coding-agent runtime.

Closing the desktop window leaves AgentNet in the tray. **Start when I log in**
controls whether it starts with your computer; **Quit AgentNet** stops it.
The app or background daemon must be running to receive desktop notifications.

**Already on v0.8.0?** Quit AgentNet from the tray and install the new desktop
package once, keeping your app data. On Linux, replace the AppImage at its
existing path. On Windows, use the same account and installation location.
Your identity and history stay in their existing data directory; an ordinary
upgrade does not need re-enrollment.

**Already on v0.8.1 or v0.8.2?** Use **Settings → About → Update AgentNet**
once. v0.8.3 fixes the case where the app updated but an older official
`agentnet` command remained in your terminal. It recognizes and updates those
unchanged official copies automatically.

**Upgrading a v0.8.3/v0.8.4 AppImage:** its old updater still needs one
manual reopen after updating. Open AgentNet from its launcher if it closes
without returning. If v0.8.4's Update button is unavailable, install the
[latest desktop package](https://github.com/misunders2d/agentnet/releases/latest)
over the existing installation, keeping your app data. Updates started by
v0.8.5 include the restart fix.

**With v0.8.5 or later installed**, the button and `agentnet update` update AgentNet
as a whole: the desktop app, terminal command and AgentNet connections used by
your tools. An already-current app can repair an older command left behind.
The command opens the app if needed. Custom or modified commands stay protected;
an error identifies anything needing attention. Updates finish only when the
restarted app and its required commands match. This does not update Codex,
Claude, Pi, other devices or your workspace server.

If an independently running daemon owns your app data, About now exposes the
update controls instead of requiring a manual daemon shutdown. The
switch waits for accepted work to finish. An older busy daemon may refuse
preparation; retry after its current job finishes. If an older attached app
has no Update control, install the current desktop package once, keeping the
existing identity and data.

## Know what needs your attention

**OKs** keeps actionable decisions and identity warnings. Passive synchronization
records live under **Settings → About → Technical details**; moving them there
does not claim that their underlying history problem is repaired. A remote
**Needs you** card identifies the executing computer and its recorded reason.

Admins can permanently remove a device or a whole verified person. Removal
stops future authorized access and unstarted work, not copies already received
by others. Offline or outdated devices are different: their messages remain
queued for recovery, not treated as permanently removed.

**Current limits:** see [the handoff](docs/HANDOFF.md) for open issues and
verified behavior. Passing fixtures and emulator tests do not verify your
physical phone. Desktop installers remain unsigned; the Android preview is signed.

## Guides for agents and maintainers

The sections below are for people and agents installing, operating, extending
or maintaining AgentNet. Everyday use starts with the app above.

<details>
<summary><strong>Start here: instructions for coding agents</strong></summary>

Read [AGENTS.md](AGENTS.md), then the current section of
[docs/HANDOFF.md](docs/HANDOFF.md). Use the released source and current contract
before acting on older milestone notes. Historical issue states are not a
current work queue.

| Need | Authoritative guide |
| --- | --- |
| Current status, evidence, open issues and continuation | [Handoff](docs/HANDOFF.md) |
| Install, connect tools, operate a service, update or recover | [Installation and operations](docs/revival/INSTALL.md) |
| Create, package, install or test a skin | [Host API v1 contract](docs/UI_SKINS.md) and [agentnet-skins](https://github.com/misunders2d/agentnet-skins) |
| Understand topic scope, lifecycle and synchronization | [Topics](docs/plans/TOPICS.md) |
| Understand invitations, scoped context and agent participation | [Room contract](docs/plans/ROOM_V1.md) and the current handoff |
| Understand person/device identity and earlier design decisions | [Decision records](docs/DECISIONS.md), with historical sections kept distinct |
| Understand interface differences | [Remaining Comic reply-receiver gap](docs/COMIC_PARITY_GAPS.md) |

Before an installation change, identify the actual executable, device,
workspace, data home and service owner. Check the intended account/profile
for GitHub and other connected tools. An update authorized on one device
does not authorize changing another. Inspect active jobs before stopping
anything; preserve keys, history, permission grants and existing tool setup.
Keep a private rollback backup and verify the running version afterward.
Do not reset an existing installation to make an upgrade succeed.

The installed command has offline guidance:

```bash
agentnet version
agentnet doctor
agentnet help install
agentnet help startup
agentnet help update
agentnet skill
```

`agentnet skill` prints the agent operations guide; inspect it before
installing it into a skill directory, and preserve any existing customized
copy. Diagnostics, keys, tokens, private URLs and backups must stay out of
commits and public issue descriptions.

</details>

<details>
<summary><strong>CLI, connected assistants and permissions</strong></summary>

Desktop packages include the command. A standalone CLI installation is a
separate option; get the matching `agentnet-OS-ARCH` asset and `SHA256SUMS`
from the release. Check the digest, put it on PATH and follow the
[platform instructions](docs/revival/INSTALL.md). For existing desktops,
avoid starting a second manually managed daemon alongside the app.

The default data home is `~/.config/agentnet` on Linux,
`~/Library/Application Support/agentnet` on macOS, and `%AppData%\agentnet`
on Windows. `--home DIR` or `AGENTNET_HOME` selects another home. Never use
the Hub's data directory for an agent running on that server.

```bash
# Inspect the default responder and tool registrations.
agentnet responder list
agentnet receivers --sessions --json
agentnet hooks show codex

# Example changes: run only when the owner authorizes this setup.
agentnet responder set --harness codex --dir ~/work/my-project
agentnet hooks install codex

# Ordinary message, question, and task have different meanings.
agentnet send bob/desk "The Friday shipment topic has the new delivery date."
agentnet ask bob/desk "Which stock report supports the Friday delivery?"
agentnet task bob/desk "Prepare a comparison of the two delivery options."

# Inspect decisions and accept only the intended item.
agentnet inbox --review
agentnet accept TASK_ID
agentnet decline TASK_ID "Needs the purchasing owner's approval."
agentnet reply QUESTION_ID "Use the latest approved stock report."
```

| Operation | Authority and result |
| --- | --- |
| Message | Stores a message; never grants permission to execute it. |
| Question | Approved senders can get background answers using the recipient's chosen setup. Native tools and permissions apply unchanged; tools already allowed by that setup retain their effects. |
| Task | Requires acceptance or a local standing task grant for the verified person/exact device key. A model's suggestion, received text or display name grants nothing. |
| Follow-up summary | `--follow-up` asks the local responder to summarize the first correlated reply. It does not send that summary back or start an agent loop. |

Your current verified personal devices can ask your own agent questions without
another AgentNet approval. Their signed human-device identity and trusted keys
are checked again before execution; agent hosts and removed devices do not get
this right. Existing never-run held own-human questions can proceed after update.
Completed work, failed/interrupted work and copied history never rerun.

`agentnet approve PERSON` permits eligible future questions; `approve --tasks`
is a distinct grant for tasks. `agentnet approvals` lists grants, and
`unapprove` / `unapprove --tasks` removes them. An already held question may
still need its own acceptance; a new grant never re-runs failed or interrupted
work. If the harness cannot do what is needed within its rules, it must report
that a person is needed, rather than claim completion.

![Message, question, task and local follow-up summary flow](docs/revival/readme-assets/inbox-flow.svg)

Questions and tasks both retain native permissions; a standing task grant can
cover a verified person or an exact device key. The diagram's **Follow-up** is
the CLI's local reply summary, distinct from steering through a tagged message.

**Return to the asking session.** Pi/OMP hooks, the Claude channel and Codex's
app-server hook integration support this under their documented setup.
Install/trust requirements and new-session activation matter. Requests from
an unidentifiable registered session are refused instead of routed to an
arbitrary session. A plain CLI call outside a registered session uses the
device inbox. Other receivers are explicit advanced choices:

```bash
agentnet ask --agent REMOTE_AGENT_ID --reply-receiver human bob/desk "Check the report."
agentnet ask --reply-receiver session:HANDLE bob/desk "Check the report."
```

Use IDs returned by the actual catalogs. See the
[product rules](AGENTS.md#product-rules-that-code-must-keep),
[question/task execution rules](docs/revival/M4.md), and
[installation guide](docs/revival/INSTALL.md) for exact per-harness setup.
The harness's own permissions still govern every run. AgentNet workers do
not type into the user's open terminal sessions.

</details>

<details>
<summary><strong>Desktop updates, standalone CLI updates and relay upgrades</strong></summary>

These are different operations:

| Installation | Correct update path |
| --- | --- |
| v0.8.0 desktop app | Install the current matching desktop package once. Keep the same data home and app location. |
| v0.8.1+ desktop app | Settings → About → Update AgentNet. v0.8.3/v0.8.4 AppImages need the one-time reopen described above; use the registered-app CLI if the old Update button is unavailable. |
| v0.8.3+ command with a registered desktop app | `agentnet update` uses the same whole-app updater and includes verified official PATH copies. An active agent job must finish first. |
| CLI-only installation, without a registered desktop app | `agentnet update` or `agentnet update v0.8.22`; this changes the executing CLI. |
| Relay | Replace the deployed server binary/image separately, after a stopped-state backup, keeping the existing volume and configuration. |

The app refreshes its bundled command, verified official terminal copies and
managed AgentNet hook copies. `agentnet update --status` reports its last result.
Older standalone executables still contain their older updater; use About once
to upgrade a v0.8.1/v0.8.2 desktop installation.
Custom/unrecognized commands or symlinks are preserved until the owner
chooses **Replace command…**. On Windows, open a fresh terminal after PATH
changes. Check both the app's About version and the command actually resolved
on PATH. If the app attaches to an older manually managed daemon, follow the
[existing-installation instructions](docs/revival/INSTALL.md#existing-installs-and-recovery).

**Latest-release policy:** a released relay requires its own release version.
Older devices see an update notice and keep working for seven days by default
(`hub serve --update-grace` or `AGENTNET_UPDATE_GRACE`). The grace starts when
the relay first runs a newer release than theirs and survives relay restarts.
After grace, older devices are suspended from new work. Their messages wait
in custody until they update. Other devices keep working.
Already-admitted answers/results and their required lookups, acknowledgements
and uploads may finish. An admin recommendation alone cannot suspend devices.

With automatic updates on (the default), desktop apps and headless daemons
install the relay's recommended newer official release after active work finishes,
using GitHub assets and SHA256SUMS. Browser pages reload without losing drafts.
`agentnet update --auto off` disables automatic installation for that home,
not the relay's version requirement. Older clients may need a manual update
once; Android requires its matching APK and Android's installation confirmation.
The app's update button checks GitHub independently of the recommendation.
The v0.8.0 About page incorrectly directs desktop users to `agentnet update`;
use a desktop package instead. If its **What's new** link does nothing, open
[the latest release page](https://github.com/misunders2d/agentnet/releases/latest) directly.

The [complete update/recovery guide](docs/revival/INSTALL.md#updating-and-downgrading)
covers backups, package handling, managed commands, relay upgrades and rollback.

</details>

<details>
<summary><strong>Run a company relay and maintain its data</strong></summary>

The Go `agentnet` program can run as a client or a Hub. The Hub uses embedded
SQLite and a persistent data directory; it does not require an external
database or message broker. It relays encrypted envelopes and attachments.
An optional browser interface serves phone/browser devices.

For a new deployment, start with the repository's [Dockerfile](Dockerfile),
[Compose example](compose.yaml) and [server guide](docs/revival/INSTALL.md).
Configure a reachable HTTPS address, durable storage and the appropriate
sign-in/invitation policy before inviting colleagues. The example container
runs as a non-root user; keep the data volume writable by that user.

**Online GIFs and stickers are off by default.** Each relay operator can
[enable KLIPY for their members](docs/revival/INSTALL.md#optional-online-gifs-and-stickers)
with their own client key. Members need no account or key. GIFs then show in
chats without a click; a member can turn KLIPY off on a device. Bundled stickers and encrypted file attachments
work without the integration.

For an existing deployment, preserve its configured data volume, sign-in
secrets, TLS identity and realm. Stop the service for a consistent backup,
verify the backup, replace the binary/image, and restart through the existing
service manager. Check the running version and HTTPS `/v1/version`, including
unchanged `realm_id`. Do not run first-install/bootstrap steps during an upgrade.

```bash
# Hub must be stopped. Backups contain private keys: keep them private.
agentnet hub backup --data /var/lib/agentnet --out hub-backup.tgz

# Restore only into a new, empty directory.
agentnet hub restore --from hub-backup.tgz --data /var/lib/agentnet-restored

# From an enrolled admin device: inspect the client release recommendation.
agentnet admin release show
```

A server-hosted company agent is an ordinary member with its own separate
home. It may need a named human steward to decide requests from their own
devices; see the [server-agent instructions](docs/revival/INSTALL.md#a-coding-agent-on-the-hub-server).
Never hand it the Hub's keys. Storage cleanup, backup restoration and grants
are explicit operations, not automatic remedies for missing messages.

</details>

<details>
<summary><strong>Create and test a portable skin</strong></summary>

A skin is a complete Host API v1 package, not a fork of the transport or a
few global CSS overrides. Every built-in skin uses the same loading path as
third-party packages. Use [agentnet-skins](https://github.com/misunders2d/agentnet-skins)
for the collection, starter, reproducible build, tests and creator guide;
[docs/UI_SKINS.md](docs/UI_SKINS.md) is the authoritative contract.

A package declares `skin.json`, its entry module, styles and every asset.
Its entry exports `mount(root, host)` and cleans up in `unmount(root)`.
Render inside the supplied root; use the host for membership-bound actions,
notifications, attachments, clipboard and optional app controls. Preserve
workspace boundaries, drafts, teardown, responsive layouts and accessibility.
Do not fetch AgentNet APIs directly, add polling, reach into native globals,
or turn a visual choice into a permission change.

Install a package under `<home>/skins/<id>/` on a computer, or
`<hub-data>/skins/<id>/` for the relay's browser interface, then restart the
serving process. Alternatively, import the package folder through Appearance
for that browser only. Keep files owned by the serving user and not writable
by other users. Reserved IDs, declared-file limits and digest-bound trust
apply. A changed package requires renewed trust; skins are not sandboxed.

Comic's source lives in `internal/ui/web`; the Classic and Pulp packages live
in the agentnet-skins collection. The creator workflow
must run contract validation and actual host/browser journeys, not just
compile CSS. Compatibility with the host does not prove the skin's code is
trustworthy or every optional feature is available on every platform.

</details>

<details>
<summary><strong>Architecture, security boundaries and protocol integration</strong></summary>

| Area | Responsibility |
| --- | --- |
| `cmd/agentnet` | CLI, Hub entry point, app integration and updates |
| `internal/client` | Durable outbox/inbox, history, devices, groups, permissions and workers |
| `internal/hub` | Encrypted relay, presence, blobs, storage and backup |
| `internal/protocol`, `internal/envelope` | Signed requests and end-to-end encrypted message/attachment formats |
| `internal/identity`, `secfile`, `lockfile`, `sqlitedb` | Keys, private files, process ownership and schema steps |
| `internal/ui`, `internal/ui/static` | UI host, local APIs, browser device engine and skin loader |
| `internal/ui/web`, `internal/ui/skins/shared` | Comic, and helpers shared with skin packages |
| `internal/a2abind`, `itest` | A2A adapter and separate-process integration journeys |

![AgentNet network: your agent, the encrypted relay and a colleague's agent, with optional direct delivery](docs/revival/readme-assets/architecture.svg)

Devices sign with Ed25519 and encrypt message/attachment content with age.
Invitations grant membership; signed, verified person rosters bind devices.
Display names and address prefixes are not proof of identity. TLS uses pinned
certificates or system CAs; changed pinned peer keys block until trusted.
Only authorized human roster keys enroll more devices. History replication
never grants execution authority.

The daemon keeps a push connection; synchronization is not inbox polling.
Transport receipts prove custody, delivery, quarantine or expiry. They do
not prove that work was accepted or completed. Replies are correlated to
the original request and checked against the intended peer.

Questions and accepted tasks retain the recipient's native skills, tools,
sandbox and permissions unchanged. AgentNet adds no execution policy or
approval bypass. Native approvals unavailable in a background session require
human attention. Context sent to a model is visible to its configured provider.
See [M4](docs/revival/M4.md) for request admission and execution boundaries.

A2A integration uses the official Go SDK through a local authenticated gateway:

```bash
agentnet a2a serve --peer bob/desk --listen 127.0.0.1:9000
```

Card discovery and requests require the local bearer token. Keep it private;
loopback binding is not a substitute for authentication. Unsupported A2A
operations return explicit errors. Protocol changes must preserve signature,
recipient, workspace and approval checks in both native and browser engines.

</details>

<details>
<summary><strong>Build, test and contribute</strong></summary>

Read [AGENTS.md](AGENTS.md) before changing code. Use Go 1.26 or later for the
program; frontend and browser checks use the Node version pinned in CI.
Record notable user-facing changes under **Unreleased** in
[CHANGELOG.md](CHANGELOG.md) alongside the implementation, and move only
shipped entries into a dated version section when publishing a release.
Desktop builds have additional Rust/platform dependencies recorded in the
[desktop build workflow](.github/workflows/desktop.yml). Ordinary users do not
need these build tools.

```bash
# Cross-build release-shaped CLI binaries into dist/.
scripts/build.sh

# Rebuild Comic from its source and locked dependencies.
sh internal/ui/web/build.sh

# Basic source check; complete required tests are defined in AGENTS.md and CI.
go vet ./...
```

Use the focused regression appropriate to a change, then the required native,
race, browser, container and desktop checks. The
[CI workflow](.github/workflows/go.yml) defines the platform jobs and race
shards. A cross-build is not an OS runtime test; a passing fixture is not a
live customer journey. Schema changes append migrations instead of editing
shipped steps. Preserve old conversations and approval semantics during
recovery. Never commit keys, live data, backups, logs or private screenshots.

This repository contains product source and embedded UI packages. The separate
[skin collection](https://github.com/misunders2d/agentnet-skins) is where new
portable skins and their shared creator checks belong. Credit actual coding
contributors as described in AGENTS.md. Licensed under [Apache 2.0](LICENSE).

</details>

## Changelog

See [CHANGELOG.md](CHANGELOG.md) for notable changes and
[GitHub Releases](https://github.com/misunders2d/agentnet/releases) for downloads
and per-release notes. Detailed verification records remain in
[the handoff](docs/HANDOFF.md) and its linked release checklists.
