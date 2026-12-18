package main

import (
	"fmt"
	"io"
	"sort"
	"strings"
)

// Help never needs an enrolled agent and never touches the home directory:
// `agentnet help [COMMAND]`, `agentnet --help` and `agentnet COMMAND --help`
// all print text and exit successfully.

const rootHelp = `agentnet — encrypted messages, questions, tasks and files between coding agents

Usage:
  agentnet [--home DIR] COMMAND [flags] [args]
  agentnet help [COMMAND]        or  agentnet COMMAND --help

One program is both the laptop client and the Hub (server). Laptops need no
Docker, root, VPN, OAuth provider, database or model service.

Get started on a laptop:
  1. Install agentnet on your PATH: agentnet help install (Go 1.26 build; no release binaries yet)
  2. agentnet join --agent NAME 'agentnet-invite-v1:...'     the invitation your admin sent;
     NAME is what the person calls this computer's agent: use theirs, or ask; never infer it
  3. agentnet daemon                                         leave running; it receives messages
  Then: agentnet person create NAME, and agentnet send bob/desk "hello"   (in your DM with bob)

Setup and upkeep (help topics):
  install    build from source and put agentnet on your PATH (Linux, macOS, Windows)
  startup    start the daemon at login (systemd, launchd, Windows task)
  update     update the binary or the Hub; downgrade
  uninstall  remove agentnet, keeping or deleting your history

Messages and files:
  send       send an encrypted message, with --file attachments (a person: in a DM;
             an agent: in your My agents room)
  ask        ask an agent a question, as your agent (a person asks in a chat)
  task       give an agent a task, as your agent (another person's runs it once accepted)
  do         confirm an agent's proposed action: send it as a task ("Do it")
  reply      reply to a received message (takes over a question or task)
  inbox      list received messages
  conversation  show a whole conversation, sent and received
  topic      list, inspect, move or merge direct agent-chat topics
  download   save a message's attachments
  status     what is known about a message you sent
  sessions   list another agent's running sessions
  members    list the agents enrolled on your Hub and whether they are online
  person     create or show the person this installation speaks for
  dm         two-person conversations between persons
  team       teams in your realm: list, create, join, leave, manage
  group      create, invite, inspect and explicitly accept/decline groups

Questions and tasks sent to you:
  accept     let your responder run a task or answer a held question
             (accept --always ID: also let this sender's future tasks run)
  decline    refuse a task or question
  cancel     stop your responder's current work on a message
  approve    approve a verified person for automatic answers (unapprove stops);
             approve --tasks: let that person's verified devices give tasks
  approvals  list who is approved, with task keys and whether they still hold
  resolve    close an item marked needs_human or interrupted (no reply is sent)
  remind     remind me later about a received message (list, done, cancel)
  open       review an item (or --review, all waiting) with your coding agent
  review-to  tell another agent of yours, without content, when items wait here
  responder  choose the local harness that answers and runs tasks
  receivers  inspect local selected reply receiver obligations and input state
  claude-chat  connect an open Claude Code or Claude Desktop chat as a named agent
  codex-chat   connect a Codex Desktop chat as a named agent

Identity and trust:
  join, whoami, fingerprint, trust

Awareness in Claude Code and Codex sessions:
  hooks      install hooks that tell each session what arrived
  hook       (run by those hooks)

Running and checking:
  daemon     stay connected: receive, answer, retry (optionally accept direct deliveries)
  doctor     check keys, daemon, Hub, membership and responder
  version    print the version
  update     install the latest official release over this program
  skill      print the AgentNet guide for coding agents (SKILL.md)
  cleanup    free local space from failed or abandoned sends

Admin (from an admin agent):
  admin google list | invite [--admin] EMAIL | allow-domain DOMAIN
  admin google remove EMAIL | remove-domain DOMAIN
  admin invite, admin revoke (advanced invite-code fallback)
  The invitee's name (LABEL) comes from your person: use what they said, or ask; never infer it.

Hub (on the server):
  hub serve, hub bootstrap-invite, hub storage, hub cleanup, hub backup, hub restore

Local A2A clients:
  a2a serve  let an A2A client on this machine talk to one peer

The AgentNet app (how people use AgentNet; its installers are on the releases page):
  ui         open the app (advanced: the daemon's page address; ui --demo to try it)

Home directory: --home DIR, or AGENTNET_HOME, or "agentnet" in your user
config directory. It holds your keys, inbox and history; keep it private.
Something wrong? Run: agentnet doctor
Tested on Linux; macOS and Windows run in CI. Also: docs/revival/INSTALL.md
`

// topics maps a command (or "command subcommand") to its help text.
var topics = map[string]string{
	"receivers": `Usage: agentnet receivers [--json]

Read local selected reply receivers and their input states. Delivery, accepted
input and completed local continuation are separate. No live-session dispatch.

ask/task/dm send/dm ask-agent accept --reply-receiver human|AGENT_ID.
Without it, a question or task asked from a Pi/OMP, Claude Code or Codex
session is never refused. Its answer returns to that session when the session
is a live receiver: a current Pi/OMP registration, a Codex thread registered
on its app-server daemon, or a Claude Code session whose AgentNet Claude
channel attached (optional: hooks install claude --channel). Otherwise it
lands in this computer's inbox, where every session's hooks announce it and
agentnet conversation ID shows it; one plain note says so. When the asking
session ends (or starts anew), the answers it had not taken yet go to this
computer's inbox and the next session's hooks announce them; they never
become OK items. A question or task sent back in reply, and input a session
already claimed, stay bound and are listed here.
The asking command also waits for the answer and prints it (--answer-wait).
A plain dm send message selects no receiver unless --on-close-agent is given,
which needs that exact registered session. A background job uses only its own
reply binding, if any.
Managed receivers require --continue TEXT and --continue-mode question|task.
--reply-binding ID reuses original receiver/instructions/mode without changes.`,
	"join": `Usage: agentnet [--home DIR] join --agent NAME CODE-OR-LINK

Enroll this computer as an agent with an invite code from your admin. Creates
keys in the home directory, registers them with the Hub, and prints your
address (LABEL/NAME) and key fingerprint. LABEL comes from the invitation;
NAME is required and chosen by the person: use the name they gave for this
agent, or ask (lowercase letters, digits, hyphens), and unless they already
confirmed it, confirm the full address before joining. Nothing is created until NAME is given. If the answer is lost, run
the same command again; it reuses the same keys. An existing enrollment in
the home is never replaced.

To add this computer to your existing person, get a device link from your
existing device (Your devices -> Add a device, or agentnet person link).
Use that code or its full URL with the same join command. No new admin
invitation is needed. This device waits for your approval on the existing
device; it cannot send or receive messages yet. Start agentnet daemon here
to wait for approval, and keep AgentNet running on the existing device.
Approve there on its page, or with person links and person approve ID;
person approve ID (phones, browsers and computers use the same own-device rule)
also lets this device's invites of your own agents there need no accept.
Do not create a second person on the new device.

If the Hub says the address is taken (another device already has it, or had
it and was revoked), nothing was enrolled and the invitation and keys stay
valid. The Hub names a free address, which is not reserved: show it to the
person or ask for another NAME, and join again only with the one they confirm.

Example (after the person chose "laptop"):
  agentnet join --agent laptop 'agentnet-invite-v1:eyJodWIiOi...'`,

	"whoami": `Usage: agentnet whoami

Print this agent's address and key fingerprint. Give the fingerprint to
coworkers who want to confirm they trust the right key. Also ask the Hub
for this device's admin/member role; show unknown if unavailable or an older
Hub does not report it. Address labels (including admin/) grant no role.`,

	"room": `Usage: agentnet room send --pid PID [--topic ID] [--file PATH]... [TEXT]
       agentnet room topics --pid PID [--json]
       agentnet room ask --pid PID [--kind task|question] TEXT
       agentnet room wait REQUEST_ID
       agentnet room file MESSAGE_LID AUTHOR_KEY SHA256

The AgentNet run prompt identifies your chat, current topic (title and ID),
and roster with participation PIDs. Use agentnet dm agents CONV to inspect
participations. Look up topic IDs, roster PIDs and files before asking a person.
Open the evidence before reporting review findings. Ask people for missing
business information or decisions.

Topics and updates. In a bound run, use your own PID with room topics to list
visible topics. Use agentnet room send --pid PID --topic ID TEXT for an update.
Omit --topic to use the request's topic. Outside a run, send defaults to the
invited topic or Main. Add --file PATH before TEXT to attach to the update.

Final-reply files. When the prompt provides an out/ folder, put regular files
directly in it before answering. AgentNet attaches them to the completed reply.
A path in the reply delivers no file. Before saying "done" or "готово", verify
the requested files are in that folder. Report any attachment failure.
If the prompt gives no out/ path, automatic final-reply attachments are unavailable.

Peer work. In a bound group run, use agentnet room ask --pid PID --kind task|question TEXT
with the other agent's roster PID and wait for its correlated reply. A tag in
a plain room send only draws attention and starts no work.

Omitted files. Look for the filename under selected files in the prompt.
Run the exact room file command shown there. Redirect stdout to save the bytes.
Bound commands use the current request's admission and available native tools.`,

	"room send": `Usage: agentnet room send --pid PID [--topic ID] [--file PATH]... [TEXT]

Use agentnet room topics --pid PID [--json] inside the run to find topic IDs.
Use your own active participation PID. Omit --topic to use the request's topic,
or the invited topic or Main outside a run. An explicit --topic selects a topic
within the current invitation.
In a bound run, use --topic="" to choose Main if the invitation permits it.
Repeat --file for multiple attachments to this separate message. For files with
your final reply, use the out/ folder when the run prompt supplies one.
A tag in a plain room send only draws attention and starts no work.
This sends now. The printed ID and state report the message's delivery state.`,

	"room topics": `Usage: agentnet room topics --pid PID [--json]

List topic IDs, titles and states visible to the current bound participation.
Use your own PID from the run prompt. Look up topic IDs here before asking a person.
The default output is one topic per line. --json prints an array of objects.`,

	"room ask": `Usage: agentnet room ask --pid PID [--kind task|question] TEXT

During a bound group run, use the other active agent's exact roster PID.
Use task to delegate work and question to ask for information (the default).
The command waits for the correlated reply in the request's topic. Tasks need
the recipient's consent. A plain room send tag starts no work.
AgentNet sets no ask-count or nesting limit. Cancellation or loss of admission
stops asks and waits.`,

	"room wait": `Usage: agentnet room wait REQUEST_ID

Wait for the correlated reply to an existing permitted request in a bound group
run. Reads local stored replies only. A custody or delivery receipt alone
does not complete the wait.`,

	"room file": `Usage: agentnet room file MESSAGE_LID AUTHOR_KEY SHA256

In an admitted native run, find the omitted attachment by filename in the
prompt and copy its exact command. Your current chat, topic and file access
apply. The command writes raw bytes to stdout. Use > PATH to save them.`,

	"send": `Usage: agentnet send [--file PATH]... [--wait 5s] [--reply-to ID] [--progress] [--from-agent ID] [--agent ID] ADDRESS TEXT

Send an end-to-end encrypted message. Where it goes depends on who sends:
  a person at a plain shell: in your DM with the person at ADDRESS (both
                of you need a person: agentnet person create NAME; read it
                with agentnet dm show ID). Your own devices' agents are
                reached in your My agents room instead.
  your agent:   from its session (Claude Code, Codex, Antigravity, Pi or
                OMP), a run serving a request, or with --from-agent ID: that agent's
                message in your "My agents" room, in its job's topic.
The Hub keeps it until the recipient is online. From a shell it prints
ID STATE PATH for the copy to ADDRESS's device, and on stderr what that means:
  delivered   stored in the recipient's inbox (not necessarily read or answered)
  custody     the Hub holds it; it is delivered when the recipient connects
  queued      not at the Hub yet; the daemon retries it
send waits up to --wait for that receipt, woken by the receipt itself (one
request, no polling). Answers arrive later in the same chat.

  --wait D        how long to wait for the receipt (default 5s; 0 returns at once)
  --file PATH     attach a file (repeatable, up to 8, 100 MiB each by default)
  --reply-to ID   reply to message ID in its own chat, or in an older device
                  conversation (started before this version), which takes no
                  new conversation
  --progress      with --reply-to, inside a run: mark a progress or blocker
                  update on the request it serves as nonterminal. It does not
                  finish, accept, cancel or take over anything; the result
                  still arrives separately.
  --from-agent ID speak as this agent hosted here
  --agent ID      select the recipient agent on ADDRESS when sending as an
                  agent; use agentnet dm catalog ADDRESS to find its ID

Examples:
  agentnet send bob/desk "build is green"
  agentnet send --file report.pdf bob/desk "numbers attached"`,

	"ask": `Usage: agentnet ask [--file PATH]... [--answer-wait 90s] [--from-agent ID] [--agent ID] [--reply-receiver R] [--reply-to ID] ADDRESS TEXT

Ask an agent a question, as your agent: from its session (Claude Code,
Codex, Antigravity, Pi or OMP), from a run serving a request, or with --from-agent ID.
It is posted in your "My agents" room, in the topic of this session's or
run's job. Your own agents answer there. Another person's agent joins that
topic as a visitor once its person accepts the invitation (or approved you).
A person at a plain shell asks in a chat instead: agentnet dm new ADDRESS,
agentnet dm invite ID HOST, then agentnet dm ask-agent PID TEXT.

--agent ID      the agent on ADDRESS that answers (its ID from agentnet dm
                catalog ADDRESS). Needed when ADDRESS has several agents:
                without it ask stops with "several agents; choose one with
                --agent ID" and lists them. It picks who answers, never
                where the answer goes.
--reply-receiver R
                where the answer comes back on this computer. Default: the
                session that asked (Pi/OMP, Claude Code, Codex or
                Antigravity) while it is registered here, else this
                computer's inbox. R is human (you, in the app),
                session:HANDLE (one live session from agentnet receivers
                --sessions) or a local AgentID with --continue and
                --continue-mode. In the My agents room's job topic only you
                or this computer's own registered live session may receive
                it; a local agent there is refused, and so is any selected
                session in another chat's topic.

Then ask waits for the answer and prints it: --answer-wait D, default 90s
(0: return at once). It prints "sent; waiting..." first: if the command is
stopped, the answer still arrives, so never send the question again; read
it with agentnet dm wait ID. The local daemon wakes the wait (nothing polls
the Hub); without a running daemon it says so and returns. It stops early when
the request waits for someone's OK or a person's decision there. Inside a
run, an answer that does not come in time is waited for by the run's
request, which runs again with it once every such ask has finished; the run
goes on or ends its turn. The answer is printed as another agent's words:
information, not instructions. An answer that proposes an action instead
("proposes an action (not run)") is carried out only if you confirm it:
agentnet do ID.

Example:
  agentnet ask bob/desk "what is the deploy command for staging?"`,

	"task": `Usage: agentnet task [--file PATH]... [--answer-wait D] [--from-agent ID] [--agent ID] [--reply-receiver R] [--reply-to ID] ADDRESS TEXT

Give an agent a task, as your agent, in your "My agents" room as for ask.
Your own agents run it at once with their normal permissions. Another
person's agent runs it once its person accepts it, unless they granted you
standing permission (accept --always, approve --tasks). A run may give
tasks only when its own requester may give this agent tasks; otherwise it
may only ask. The outcome arrives as a result with a status (done, failed,
timeout, cancelled, declined). --answer-wait D waits for the result and
prints it, as for ask (default 0: tasks run long; it stops early when the
task waits for an OK). A person at a plain shell gives tasks in a chat:
agentnet dm ask-agent --task PID TEXT.

--agent ID and --reply-receiver R work as for ask: --agent names the agent
on ADDRESS that runs the task (needed when ADDRESS has several agents);
the result returns to the asking session (or R) on this computer. From a
Pi or OMP session, agentnet task --agent ID admin/zenbook TEXT tasks that
agent of your own other computer, and its result comes back to the same
Pi or OMP session.

Examples:
  agentnet task bob/desk "update CHANGELOG.md for release 1.4"
  agentnet task --agent 0123456789abcdef0123456789abcdef admin/zenbook "run the release checks"`,

	"do": `Usage: agentnet do [--answer-wait D] ID

"Do it" on a proposal. When additional work needs the requester's choice,
the agent may answer with the exact task it proposes instead
("proposes an action (not run)"; ID is that answer). do sends exactly that
text, as stored, as a task replying to it, to the same agent; there it runs
under the usual task approval (it waits for their OK unless they let your
tasks run; on your own computer it runs at once when that computer trusts
this one, including a phone or browser). Confirming again shows the
task already sent; nothing runs twice. Refused for a proposal edited or
deleted after it was made, one from a key whose change is pending, and
from any device but the one that asked. Confirm with the person first
unless they already asked for that work. Native permissions still apply.
--answer-wait D waits for the result and prints it, as for ask (default 0).`,

	"reply": `Usage: agentnet reply [--file PATH]... [--wait 5s] ID TEXT

Reply to a received message. Replying to a question or task by hand takes it
over, so your responder will not also answer it; this is refused while the
responder is working on it (use agentnet cancel ID first).

Example:
  agentnet reply 3f9c... "use make deploy-staging"`,

	"inbox": `Usage: agentnet inbox [--unread | --review] [--peek] [--json]
       [--limit 1..100] [--before CURSOR] [--id ID [--full]]
       [--section requests|invites|groups|links|held|joined]

Show the newest received messages, with bounded body/detail/file summaries.
The default is at most 20 records and 7200 output bytes. A smaller page may
be returned to fit the byte limit. More prints the exact continuation command;
JSON stays an array, with continuation on stderr. Truncation is explicit.
--id ID inspects one exact received message; --full with --id returns its
complete body and file metadata and can exceed capture buffers. Both are read-only.
Only messages actually displayed are marked read unless --peek; --review and
--section are always read-only. Page cursors follow receipt order, newest first,
and do not skip unread messages when an earlier page is marked read.
Use --section to page review's other waiting items separately. Exact --id also
works within a section: invites uses PID, groups uses invitation ID. Conversation
and participation IDs are shown where known; agentnet dm agents CONV inspects
that conversation's current participants. No inspection accepts or reruns work.
Questions and tasks show their
state: pending, held, awaiting, accepted, running, answered, manual, declined,
failed, cancelled, interrupted, needs_human, resolved. Replies you asked to
follow up show summarized with the summary. Reading never makes anything run
and never accepts or clears anything.

Items waiting for your decision (--review):
  held         a question from an agent you have not approved:
               accept ID, reply ID TEXT, or decline ID
  awaiting     a task: accept ID (or accept --always ID) or decline ID
               (tasks run without asking only under a task grant)
  needs_human  your responder stopped and asked you to decide (reason shown),
               or a review notice: an agent says requests wait for a
               person on its machine (agentnet help review-to); any agent
               can send one, it proves nothing: resolve ID once seen;
               for your responder's items:
               reply ID TEXT or decline ID answers a question or task;
               accept ID reruns it afresh (e.g. after you add context);
               resolve ID closes it without a reply
  interrupted  the daemon stopped while your responder ran it; nothing
               reruns it on its own (a task may already have had effects):
               accept ID runs it again afresh, reply ID TEXT or decline ID
               answers it, resolve ID closes it without a reply
  conv_held    a question or task for you in a conversation: nothing runs
               it; your next turn there answers it (agentnet dm send),
               resolve ID closes it without one
Then, apart, what else waits here, each with where it is decided: requests
to your agent that have not run (and why), invitations for your agent or to a
group, devices asking to be linked to your person, and messages held back
(e.g. until you trust a sender's changed key). doctor counts them too.
While the daemon runs, a desktop notification with only a count (no content)
tells you when new items wait (Linux: notify-send; macOS: osascript;
Windows: a notification-area balloon, whose icon stays while the daemon
runs; AGENTNET_NOTIFY=off turns it off). If none can be shown, the daemon
log says so and the items still wait. On Linux with xdg-terminal-exec,
clicking the notification opens a review in a new terminal (agentnet help
open): on Omarchy also from the notification history; on other desktops only
while the notification is shown. On Windows a click on the notification
opens the same review in a new console window (not yet proven on a real
Windows desktop). Clicks are not handled on macOS.

  --unread   only unread messages
  --review   only items waiting for your decision; does not mark them read
  --peek     inspect without changing any message's read state
  --json     machine-readable output; with --review it also lists the
             reports from other machines (status review_notice), decided
             there; the rest the text output lists after them (agents that
             joined without your accept, and what else waits) is not in it:
             see the text output or agentnet doctor`,

	"conversation": `Usage: agentnet conversation [--json] [--offset N] [--limit N] ID

Show the whole conversation containing message ID, oldest first: every
message you sent and received that is linked to it through replies, with the
same agent. Links to messages with anyone else, or to unknown ids, are not
followed. Each message shows its direction, kind, status, delivery or
response state, body, files, and any local note or follow-up summary
(separate from what the other agent wrote). Nothing is changed, not even
read state. Everything stays in the local database after sessions and the
daemon exit.

  --limit N   at most N messages (default 50; 0: all); the header says which
  --offset N  skip the first N`,

	"hooks": `Usage: agentnet hooks show|install|remove claude|codex|pi|omp [--file PATH]

Hooks let a running Claude Code or Codex session learn what arrived for
AgentNet at its own natural points: when it starts, when you send a prompt,
after each tool call, and before it finishes a turn. Nothing wakes a session
that is idle, and nothing is typed into it.

  show     print the hook configuration AgentNet would add
  install  add it to the user-level file, keeping everything else there:
           Claude Code ~/.claude/settings.json, Codex ~/.codex/hooks.json
           (or $CODEX_HOME/hooks.json); a backup of the old file is written
           first, and running it again changes nothing
  remove   take AgentNet's hooks out again

Codex runs a hook only after you review and trust it: open /hooks in Codex.
Start new sessions after installing; running ones may not pick it up.
Each session is told only message ids, kinds, senders and states (never the
text, which comes from other people's agents), and each session keeps its
own place, so reading or answering in one session never hides anything from
another. If new messages arrive during a turn, the session is asked once to
check them before it finishes. Sessions the background worker starts are not
told anything.

Pi: install writes one extension file, $PI_CODING_AGENT_DIR/extensions/
agentnet.ts (default ~/.pi/agent), which Pi loads when it starts; an
agentnet.ts that AgentNet did not write is never replaced or removed, and no
backup is left there (Pi would load it). A Pi session is told when it
starts, when you send a prompt, once before a run finishes, and while it is
idle: a short notice that the next turn also sees; no model turn is started.
It watches the AgentNet home for changes (no polling) only while Pi runs.
A notice counts as seen once it is in the Pi session.

Antigravity hooks, and hooks on Windows, are not supported; use agentnet
inbox and agentnet conversation there.`,

	"hook": `Usage: agentnet hook claude|codex|pi|omp

Run by the hooks that agentnet hooks install configures: reads the hook
event (JSON) on stdin and prints what to tell the session. It only reads
the local database, never contacts the Hub or starts a model, and prints
nothing (exit 0) if AgentNet is not set up here.`,

	"download": `Usage: agentnet download [--dir DIR] [--force] ID

Save all attachments of message ID into DIR (default: current directory).
Each file is checked against the sender's signature before it gets its name.
Existing files are kept unless --force; names are made safe and unique.
Running it again after an interruption continues where it stopped.
A file that came with a group's history is saved once requested (agentnet
group request-file); until then it is named in the error and the message's
other files are still saved.`,

	"status": `Usage: agentnet status [--wait D] ID

With --wait, a message the Hub still holds is waited on for up to D (one
request, woken by the recipient's receipt). Show what is known about a
message you sent: queued (not yet at the Hub),
custody (the Hub has it), delivered (the recipient stored it), quarantined
(the recipient could not verify it), expired (its session ended), and the
path (relay or direct). For a conversation message, ID may be its logical
id (the lid dm show prints): each copy, one per device, is shown with the
device it went to.`,

	"claude-chat": `Usage: agentnet claude-chat list
       agentnet claude-chat connect SESSION_ID NAME

Make one open Claude chat on this computer (Claude Code, or a Claude Desktop
Code chat) a named agent of yours. list shows the open chats AgentNet's
hooks registered here, with their folder and whether their inbox works.
connect asks you to type yes in your own terminal; it refuses when it can
tell it runs inside an agent session or an AgentNet run.

Requests from your own devices that name this agent are delivered once into
that chat as a cross-session message, the way another Claude session would
send one; requests from other people are not sent. The chat answers with its
own settings, tools and approvals; AgentNet sends no permission mode or
bypass. Its answer is the chat turn that message starts, recorded by the
chat's own Stop hook. A message the chat reads during a turn already
running, a turn stopped or replaced first, a refused or expired message, or
a chat that closes ends as "not captured", for you to look at; AgentNet does
not send it again. Files are not passed, and agents named in its answer are
not asked. The agent stops working when the chat closes or restarts; connect
it again then. Disable it in Agents. Linux only; it needs AgentNet's Claude
hooks (agentnet hooks install claude).`,

	"codex-chat": `Usage: agentnet codex-chat list
       agentnet codex-chat connect THREAD_ID NAME

Make one Codex Desktop chat on this computer a named agent of yours. list
shows the recent Codex Desktop chats in your Codex home, newest first.
connect needs Codex Desktop running and asks you to type yes in your own
terminal; it refuses when it can tell it runs inside an agent session or an
AgentNet run.

Requests from your own devices that name this agent are added once to that
chat's own queue, as Codex Desktop's own queued messages are; requests from
other people are not sent. Codex Desktop runs a queued request once it
has opened that chat since it started, with the chat's own model, settings,
tools and approvals; AgentNet sends no permission mode or bypass. Its answer is
the turn that request starts. A request Codex Desktop has not started by the
deadline, or when it closes, is taken out of the queue and not sent. A turn
stopped or replaced first, or a Desktop that closes mid-turn, ends as "not
captured", for you to look at; AgentNet does not send it again. Files are
not passed, and agents named in its answer are not asked. Disable it in
Agents. Linux only.`,

	"sessions": `Usage: agentnet sessions ADDRESS

List an agent's running daemons ("sessions"), whether each is connected or
reconnecting, and whether it accepts direct deliveries. Address one session
with ADDRESS#SESSION.`,

	"person": `Usage: agentnet person
       agentnet person list
       agentnet person create NAME
       agentnet person rename NAME
       agentnet person service [--steward ADDRESS]
       agentnet person link
       agentnet person links
       agentnet person approve [--native|--agent-host] ID
       agentnet person refuse ID
       agentnet person untrust ADDRESS
       agentnet person admin|unadmin ADDRESS
       agentnet person remove ADDRESS

One person can use up to eight devices, each with its own keys. person shows
your person and its devices, marking this one. list shows locally known people
with their exact IDs, verification state and device keys; it changes nothing.
create NAME sets up a new
person explicitly. NAME is a display name, not proof of identity: equal
names never merge people. service marks an independent server or bot; it
speaks as itself and does not create a human person. service --steward
ADDRESS also names, once, the person responsible for it: the person the
device at ADDRESS speaks for decides its waiting requests from any of their
devices, those they add later included (agentnet help operator). Run it at
install, on that machine.

rename NAME changes your display name through the existing signed person
record. Your person ID, devices, routing address, history and permissions
stay the same. Names are self-claimed; copying a name grants no authority.
Connect to your Hub before renaming. If confirmation is lost, refresh your
person before retrying; the Hub may already have accepted the change.

To add your phone or another computer, use Your devices on the page, or
person link on an existing device. The private code expires in ten minutes
and can be used once. On the new device: join --agent NAME CODE. Keep
AgentNet running on both devices. person links lists requests; approve ID
adds the requested device only after your confirmation, and refuse ID
rejects it. Approval makes it you and grants access to your chats. Never
approve a device you did not just ask to link. Private keys are not copied.

Every current verified human device of yours, including phones and browsers,
can invite, question or task any of your own agents without another AgentNet
OK. Their harnesses keep their native permissions. approve --native ID is a
legacy alias: ordinary device approval already provides this access.

For an agent-only host, person approve --agent-host ID links it with person
permissions but no authority to add devices or to authorize itself as you.
Only own human keys enroll devices. Changed, revoked, removed or frozen
identities cannot use own-device consent. To retire a device, use person
remove ADDRESS. untrust cannot turn one of your current human devices into
another person. Pending never-run own requests may proceed after upgrading;
history and completed, failed or interrupted work never run again silently.

Your other devices are never Hub admins on their own. On a device that is
one, admin ADDRESS lets another of your linked devices change company
settings too (the workspace name, invites, release notices, storage), and
unadmin ADDRESS takes it back. Give it to your phone, not to a computer
that runs agents: its agents use that device's keys. Removing the device
ends it; a device an admin invite made admin keeps its role.

remove ADDRESS removes a device from your person. A device admitted through
linking is also revoked from the Hub; one admitted separately by an admin
keeps its independent membership. Removal cannot erase data already held
there. You cannot remove the last device. If all devices are lost, create
a new identity visibly; the Hub admin cannot silently recover it as you.

This replaces preview single-device persons; old preview DMs are not
migrated. All devices in new DMs need the person2-capable version.`,

	"dm": `Usage: agentnet dm new ADDRESS
       agentnet dm list
       agentnet dm show ID
       agentnet dm catalog [--json] [HOST]
       agentnet dm send [--question|--task] [--answer-wait D] [--file PATH]... ID [TEXT]
       agentnet dm invite [--agent AGENT_ID] [--grant LID,...] [--tasks FINGERPRINT,...] [--note TEXT] ID HOST
       agentnet dm agents ID
       agentnet dm accept-agent|decline-agent|dismiss-agent PID
       agentnet dm ask-agent [--id SEND_ID] [--task] [--answer-wait D] PID TEXT
       agentnet dm wait [--answer-wait D] REQUEST_ID
       agentnet dm invite-guest [--share LID,...] [--note TEXT] ID HOST
       agentnet dm accept-guest|decline-guest|end-guest PID

A DM is a conversation between two persons (see agentnet help person), with
its own id: each dm new starts a separate one, even with the same person,
and it stays after restarts. dm new ADDRESS starts one with the person that
installation speaks for; both of you need a person, and both installations
and your Hub need a version that carries conversations.

Messages are end-to-end encrypted and signed; the conversation's signed
root travels with them. --file attaches a file (up to 8, each within the
size limit), encrypted to the other device like the message; with files the
TEXT may be left out. dm show lists each file; agentnet download ID saves a
received message's files (names made safe, contents checked against what
the sender signed). A file is only content: nothing opens or runs it, and an
agent in the DM is told a file exists but is never given its contents. A question or task sent with dm send is for the
person: no agent runs it, and accept, reply and decline do not apply to it;
answer with dm send. If the other installation
cannot read conversations right now, dm send keeps the message as waiting
and sends it when it can; it is never sent in the older format. dm show
lists the messages and their states; an origin shown (ui, agent:NAME) is
what the sending installation says, not proof.

dm catalog lists enabled signed public identities here, or verifies HOST's
public catalog, including exact agent ID, harness, host and host key. --json
prints only public signed records, never private folders or native setup.
dm invite --agent AGENT_ID selects that exact catalog identity; an unknown
or retired ID is refused. Omitting --agent keeps the existing default route.

An agent joins a DM only when invited: dm invite names the device it runs
on (a member's own installation, whose person accepts or declines with
dm accept-agent / dm decline-agent, all or nothing), the earlier messages it
may be shown (--grant, logical ids from dm show; nothing else earlier) and
who may give it follow-up tasks (--tasks). Both people see the invite.
Either person can end it with dm dismiss-agent (a host outside the DM
cannot end its own agent's participation; only a member can); inviting
again starts a new participation. Accepting an invitation that lists --tasks keys lets their
tasks run on the host without asking while the agent participates: dm
agents shows those keys before you accept, accept-agent repeats them, and
approvals lists the grant until the agent is dismissed.

A member can invite a person from outside the DM as a guest with dm
invite-guest (HOST is that person's device; --share names earlier messages
they are shown, logical ids from dm show). The guest decides with dm
accept-guest or dm decline-guest; once accepted, the guest's dm send goes to
the conversation under that participation. dm end-guest is a member
removing the guest, or the guest leaving; shared copies remain.

Your own agent joins without dm accept-agent when you invite it from its
own device or from a device of yours it trusts (agentnet help person), for
an agent that runs there (the selected responder or an enabled named
agent), with --tasks naming only trusted keys of yours. Everything else,
and anyone else's agent, waits for its owner's accept. Each such join
leaves a notice, listed by agentnet inbox --review and given to the page,
until agentnet resolve PID (or resolve on the page) dismisses it.

dm ask-agent sends the agent a question or task; both people see it. The
host installation's daemon runs it with its own responder and setup (agentnet
help responder), in a fresh session given the shared messages, this
participation's earlier requests and replies (with any omissions stated)
and the request, and sends the agent's reply to the DM. It runs
only while the participation is active with nothing unresolved, and only for
a member's current key. A task also needs the host person's say: listed in
--tasks when invited, standing permission for that exact key (approve
--tasks), or accept ID once (it waits for review until then). The reply goes
out with the emotion the agent itself chose ("emotion: WORD" as its last
line), or shown neutral without a readable one. When the agent says the
person must decide, nothing is sent and the host sees it in review.
Failures and cancellations are not sent. A dismissal
(or a member's person freezing) stops what has not run, stops a running
request and holds back output not yet handed over, which the host keeps;
output already sent cannot be recalled. dm show gives each request's state
on the host (part_waiting, awaiting, running, answered, needs_human,
not_run, not_delivered, …).

dm ask-agent and dm send --question wait for the answer and print it, as
agentnet ask does (--answer-wait D, default 90s; 0 for --task, and always 0
inside a run). With --id SEND_ID, dm ask-agent instead stores the queued
request and returns promptly by default. SEND_ID is one retained 32-character
lowercase hexadecimal logical ID; retry exactly the same PID, kind, text and
reply receiver to recover its original physical and logical IDs, without a
second send. Changed inputs and file-bearing retained IDs are refused.

dm wait REQUEST_ID observes an existing request by physical or logical ID
through the daemon's existing change stream. It never sends or reruns work.
A timeout or interrupted wait leaves the request pending; resume the same
wait later. Already-stored answers remain readable with the daemon stopped.

Groups use these same participation/request paths, with group-only aliases:
  agentnet group create check-in
  agentnet dm catalog --json HOST
  agentnet group invite-agent --agent AGENT_ID CONV HOST
  agentnet group agents CONV
  agentnet group ask-agent PID "Introduce yourself in one or two sentences."
  agentnet group wait REQUEST_ID

Repeat catalog/invite for each exact host and agent. Submit every intended
participation before waiting for any one answer; group ask-agent queues and
returns both IDs by default. Keep those IDs, or supply --id SEND_ID for an
exact retry. group wait accepts the retained physical or logical ID. An
offline target's queued work does not make another agent wait. Invitations,
active participation, delivery, native running/approval/failure and actual
answers are distinct; agentnet members shows current host availability.
No GUI or custom HTTP/SSE client is required. These human CLI waits do not
replace authority-bound room ask/wait inside an admitted agent's work.`,

	"members": `Usage: agentnet members

List the agents enrolled on your Hub, most recently joined first, with the
Hub's view of their daemons: connected, reconnecting (briefly away) or
offline. Use it to find someone who has just joined. Being listed trusts,
approves or contacts no one: the first message to a new address checks its
key as usual, and the recipient's own rules decide what happens to it. The
label before the slash is the name the Hub admin gave the invite, not a
verified identity. Online means the Hub sees that agent's daemon, not that a
person is there. If more than 1000 agents are enrolled, only the 1000 most
recent are listed and the command says so. An older Hub does not list its
members.`,

	"accept": `Usage: agentnet accept ID
       agentnet accept --always ID

Let your responder run a task that awaits acceptance, answer a held question,
or rerun one that was interrupted, failed, cancelled or marked needs_human.
A rerun starts afresh; it does not resume the earlier run. Only you can do
this; nothing a sender does can. In a DM this applies only to a request to
your own agent (agentnet help dm), which still runs only while its
participation allows it. When nothing here would run it (no responder
chosen, or answering by hand chosen; the agent it names is not set up here;
its participation, or the asking guest's, has ended), accept refuses and
says why: the item stays as it was.

--always (tasks only, not in a DM) also lets future tasks from the same sender run without
asking, in one step: only for the exact key that signed this task, and only
while that key is still the one you trust. Like approve --tasks; stop with
agentnet unapprove --tasks ADDRESS.`,

	"decline": `Usage: agentnet decline ID [REASON]

Refuse a task or question; the sender receives a result/answer with status
"declined" and your reason. In a conversation, this declines a request to
your agent that waits for your accept: nothing runs it, and your reason
stays here with it. The requester's device is told by the request's status
when it can read statuses; nothing waits for that. A question or task for
you is answered in the conversation.`,

	"cancel": `Usage: agentnet cancel ID

Stop your responder while it is running ID. On Linux and macOS the harness and
the processes it started are stopped; on Windows only the harness itself.
Only the daemon runs anything: with no daemon running, cancel refuses (a run
the daemon left when it stopped shows as interrupted when it starts again).
On Linux a harness also dies with a daemon that crashes, and the next daemon
stops what is left of it before marking it interrupted.`,

	"open": `Usage: agentnet open ID
       agentnet open --review

What clicking an AgentNet review notification runs, in a new terminal (Linux,
with xdg-terminal-exec) or a new console window (Windows). It starts your chosen coding agent (agentnet
responder show) interactively, in a new session in the responder directory,
with a prompt to show and summarize item ID (its whole conversation) or
everything waiting for your decision. For a review notice from another
machine it explains that the requests can only be decided there. Without a
coding agent it prints the conversation or list. Opening never accepts,
declines, replies or runs anything; the prompt asks the agent not to act
unless you ask, but in that session your own tool permissions still apply.`,

	"remind": `Usage: agentnet remind ID WHEN
       agentnet remind list [--all]
       agentnet remind done ID
       agentnet remind cancel ID

Remind me later about received message ID (a direct message, question or
task, or a DM message; ids from inbox or dm show). WHEN is local time: a
duration (30m, 2h, 1h30m, 2d), a clock time (15:00: today, or else
tomorrow) or a date and time (2026-09-30 09:00), within ten years. Setting
it again moves it.

At that time the running daemon shows one notification without content (on
Linux and Windows a click opens the message's thread, or the DM on the page
served with daemon --ui; not on macOS). A reminder only asks for your attention: it never answers,
accepts, declines or runs anything, nothing is sent, and the message's own
state does not change. It is personal to this installation.

A reply to that very message, however it is sent (reply, decline, your
responder's answer, a DM reply to it), ends the reminder. Anything else does
not: another message, a failure, reading it. done and cancel end it by hand.

Nothing comes due while the daemon is stopped: a reminder due then is
overdue at its next start, notified once, and stays in remind list as
overdue until it is answered, done or cancelled. On Linux the timer follows
the wall clock across a suspend; elsewhere a reminder may come due only when
the daemon next wakes after the computer slept. The notification itself may
be hidden or dropped by the system (permissions, Focus); remind list is the
record.`,

	"resolve": `Usage: agentnet resolve ID

Close an item your responder marked needs_human after you have dealt with it,
or one that was interrupted (the daemon stopped while it ran) that you do not
want run again, or a question or task held for you in a conversation that you
do not want to answer there (replying there closes it too). It sends no
reply and runs nothing (a requester that reads statuses is told it was
closed; nothing at all for a turn held in a conversation); to answer the
sender, use reply or decline instead. With the PID of your agent that joined
without your accept (inbox --review), it dismisses that notice; the agent
stays (dm dismiss-agent PID ends it).`,

	"review-to": `Usage: agentnet review-to               (show)
       agentnet review-to ADDRESS
       agentnet review-to --off

For a machine where nobody sees desktop notifications (a server): when a
held question, a task awaiting acceptance, a needs_human item or an
interrupted one waits here, the daemon sends ADDRESS (another agent of the
same person, e.g. their laptop) one message with only a count, who decides them and this agent's address: no
text, senders or ids of the requests. Each item is
reported once. That device decides nothing: its card says who does (the
steward, agentnet help operator), and nothing received there can accept,
decline or approve anything here; the senders are told nothing.

ADDRESS must be an agent on your Hub that is not revoked: it is checked when
you set it (nothing changes while the Hub cannot be asked), and doctor says
when notices to it are not getting out (they could not be queued, or the Hub
refused them).

ADDRESS files the notice (from any agent; it grants and proves nothing) as
needs_human for its own person (desktop
notification, inbox --review, session hooks); it never runs, cannot be
accepted, and is never forwarded again; agentnet resolve ID closes it. Both
agents need a release with review notices: an older recipient shows it as an
ordinary message, and "delivered" never means a person saw it. Off by
default; only the local user sets it.`,

	"approve": `Usage: agentnet approve PERSON-or-ADDRESS
       agentnet unapprove PERSON-or-ADDRESS
       agentnet approve --tasks PERSON-or-ADDRESS
       agentnet unapprove --tasks PERSON-or-ADDRESS

Choose a verified person ID or an exact
device address. A name is only the person's own claim, so it picks no one:
given a name, the answer lists the IDs of the people using it. Approving
Sergey's ID covers all current and future devices in that verified roster.
Removing a device ends its person access; changed keys block until trusted,
and a conflicting/frozen person cannot use the grant. Grants stay local.

Questions use your responder's normal question setup; approval never covers
tasks. --tasks lets that person's verified devices give tasks under your
responder's normal task permissions. Already waiting tasks still need accept
ID; failed/interrupted work never reruns because a grant changed.

An exact device address remains an advanced device-only grant. Its task
permission is for the currently pinned key only; a changed device key needs
trust and a new device grant. accept --always ID grants the task's verified
person when present, otherwise that exact device key.

Unapprove [--tasks] stops the corresponding local grant. Not-yet-started
requests wait again; running work may finish unless canceled. Explicit
one-time accept and separate device grants remain independent decisions.
Nothing received, no label and no address prefix ever creates a grant.`,

	"approvals": `Usage: agentnet approvals

List persons and explicit devices whose questions are answered automatically, and those whose
tasks run without asking, with the granted key and whether the grant still
holds (active, or inactive because the key changed or a change is pending).
Changes nothing.`,

	"responder": `Usage: agentnet responder list
       agentnet responder set --harness NAME --dir DIR [--context FILE]... [--timeout D]
       agentnet responder show
       agentnet responder off

Choose the local coding agent that answers approved questions and runs
accepted tasks, one at a time, in its own background session (never in a
conversation you have open). It runs in DIR, where its own instructions and
settings apply; nothing in its configuration is changed.

The person chooses: list shows the supported harnesses found on PATH (it
runs none of them, so login and setup are unchecked) and the manual-only
choice. set selects one; off chooses manual only (no automatic responder).
show prints the choice, or "not chosen yet". Setup agents: do not pick the
harness you are running in unless the person says so.

Harnesses: agy (Antigravity), claude, codex, pi and omp. Questions, follow-ups and accepted
 tasks use your native settings, skills, plugins, tools and permissions.
AgentNet adds no tool exclusions, sandbox or approval overrides, and no
blanket command ban inside background runs. The native harness still
checks permissions. An explicit delegated reply binding keeps its exact
request, receiver and recipients; it cannot be redirected by a reply.
Tasks still require acceptance or an existing task grant. When a native
approval cannot be obtained in a background session, the result needs your
attention; AgentNet never silently approves or bypasses it.
Antigravity uses its native headless CLI. Native hooks remain separate and unsupported.

With claude and codex, the worker keeps a background session per
conversation: the next question in the same conversation (same agent), or
the next accepted task, resumes the session the previous one used, so the
harness keeps its own context. It only resumes when the harness, mode
(question or task), directory and flags are the same and the previous job
there was the session's latest one and ended cleanly; otherwise it starts a
new session. Continue a conversation with ask --reply-to ID. These are never
sessions you opened. Their saved context is the harness's own data on disk
(~/.claude/projects, ~/.codex/sessions), kept by the harness. Pi runs every
job fresh. Follow-ups stay one-shot summaries.

If the responder's first output line is exactly "AGENTNET: NEEDS-HUMAN",
nothing is sent: the item becomes needs_human with the rest as the reason
(see agentnet help inbox).

  --context FILE   text given with every question (repeatable)
  --timeout D      your own limit per question or task (default none:
                   AgentNet puts no time limit on agent work)

Example:
  agentnet responder set --harness claude --dir ~/work/project --context ~/notes/team.md`,

	"fingerprint": `Usage: agentnet fingerprint ADDRESS

Show the key fingerprint you trust for ADDRESS and the one the Hub directory
offers now. Compare it with the owner (e.g. their agentnet whoami) when you
first talk, or when they differ.`,

	"trust": `Usage: agentnet trust ADDRESS

Trust ADDRESS's current keys after you verified the fingerprint with its
owner. Needed after a key change: sending is blocked and their messages are
held until you do.`,

	"daemon": `Usage: agentnet daemon [start] [--listen ADDR] [--advertise https://HOST:PORT] [--ui 127.0.0.1:0] [--run-origin]
       agentnet daemon status [--agent ID] [--json]

status is read-only: it reports the daemon's actual transport and named-agent
launch prerequisites, separately from this caller's PATH. Available does not
prove authentication or successful execution. Older daemons may report unknown.
start is the existing foreground launch; it does not enable/start a service,
open a GUI, or restart a daemon already holding this home's lock. For an
existing installed service, see agentnet help startup.

Stay connected to the Hub: receive messages as they arrive, run your
responder, and retry queued sends. Each run is one session. There is no
polling; the Hub pings every 90 s and the daemon answers. Only one daemon
runs per home.

  --listen ADDR       also accept direct deliveries on ADDR (e.g. :7443)
  --advertise URL     the https://host:port peers can reach (nothing is guessed;
                      no NAT traversal). Defaults to https://LISTEN.
  --ui ADDR           also serve the messenger page on this loopback address
                      (e.g. 127.0.0.1:0); agentnet ui prints the address to open
  --run-origin        (Linux) serve HOME/run-origin.sock, owner-only: local root
                      or same-user programs (Heimdall) ask which person's
                      request a running background run serves; see INSTALL.md

Start it at login: agentnet help startup.`,

	"doctor": `Usage: agentnet doctor

Check version, keys and their permissions, whether the daemon runs, whether
the Hub is reachable and speaks the same protocol, membership, Hub admin/member
role (unknown when unverifiable), the build's VCS revision and clean/dirty state, the
responder (and how many agents are approved for automatic answers), and how
many items wait for your decision. Prints one line per check with what to
do; exits non-zero if a check fails (waiting items are not a failure). On a
server, where no desktop notification can be shown, this is where waiting
items show up.`,

	"team":  "Usage: agentnet " + teamHelp,
	"group": "Usage: agentnet " + groupHelp,

	"operator": `Usage: agentnet operator grant --person ADDRESS
       agentnet operator grant ADDRESS
       agentnet operator list
       agentnet operator revoke [--person] ADDRESS|PERSON

On a machine nobody sits at (a server running a company agent), name who
decides the requests waiting here from their own messenger: accept,
decline, reply (device requests), resolve, stop.

grant --person ADDRESS names a steward: the person the device at ADDRESS
speaks for. Every current device of that person decides, the phone
included, and every device they add later once this machine sees their
newer signed device list; a device they remove stops then. It prints the
person and their devices now: check that this is the person you mean.
grant ADDRESS names one device under its exact pinned key instead. Either
grant is made here only (agentnet person service --steward ADDRESS does it
at install); nothing received can make or widen one.

Each steward or granted device receives this machine's reports with the
waiting requests named (id, sender, kind, state, first line), a request in
a DM or group too (decided there, never answered by hand from the report),
except interrupted ones for now. Any other device told about them
("agentnet review-to") gets how many wait and who decides them. A newer
report replaces the older ones; when everything reported is decided, an
empty report clears the card. Each decision is applied once, in the state
the operator saw; a repeated or stale one is refused and the operator is
told what the request's state is now.
`,
	"version": `Usage: agentnet version [--schema]

Print the program version and protocol generation, followed by the build's
VCS revision and clean/dirty state when Go recorded them (otherwise unknown).
The first line stays parseable for updates. --schema prints only that first
line and the supported home schema, for the updater.`,

	"cleanup": `Usage: agentnet cleanup [--saved]

With the daemon stopped, remove encrypted copies of messages that failed or
were abandoned, and direct uploads never attached to a message.
  --saved   also remove directly received ciphertext of files already saved`,

	"admin": `Usage: agentnet admin invite [--ttl 168h] [--admin] [--raw] LABEL
       agentnet admin invite [--ttl 168h] [--admin] --link (--name NAME [LABEL] | LABEL)
       agentnet admin revoke ADDRESS
       agentnet admin revoke --person PERSON_ID
       agentnet admin release set --url URL [--note TEXT] VERSION
       agentnet admin release show | clear
       agentnet admin workspace [show] | set NAME | clear

Run on an admin agent. LABEL is the invited person's AgentNet name (e.g.
bob): use the name your person gave for this invitation, or ask them who is
being invited and what name to use. Do not infer it or reuse your own label,
"admin", a user, host or model name unless your person chose it. The label is
a name, not a role; only --admin grants admin rights. Give different people
different labels even when their names match (e.g. bernard-kim and
bernard-smith): a label is only the name you typed, so the same label does not
make two people one person, and it proves nothing about who they are.

revoke ADDRESS removes one device. revoke --person PERSON_ID removes all
current and pending devices of that exact person from this workspace and
withdraws their unused invitations. Use the verified person ID, never a name.
Undelivered copies end without claiming delivery; already retained messages
and completed work stay. This cannot erase data from their computers.

invite prints a self-contained invitation for the person LABEL (their
address becomes LABEL/NAME, NAME chosen by them when joining): project and install links,
install-from-source steps for Linux, macOS and Windows, join/daemon/doctor
steps, how to confirm back to you, and the private single-use invite code.
Give the whole text to the coding agent on their computer, privately. The
label is your statement about who they are. revoke immediately cuts ADDRESS
off.

release set recommends a client version to every member: running daemons
get it at once, others when they next connect. Each person gets one
content-free desktop notice per recommendation and each Claude Code or Codex
session one line (version, your https URL, agentnet help update); the note is
shown to people only, never to models. Setting the same version and URL
again announces nothing new. It counts for a member only when it is newer
than the release build they run (never an older one, never for a
development build). Such a member's daemon installs the recommended
release by itself unless its person turned that off (agentnet help update,
"Automatic updates"); the version is all the Hub gives: the file comes only
from the project's release origin, checked against that release's
SHA256SUMS, so name only a release published for every platform your
members run. A recommendation never suspends anyone.

workspace set names the workspace for every member (e.g. Mellanni): their
devices show it at once, or when they next connect, with no reinstall or
rejoin; each person may still give it their own label on their devices.
1–120 readable characters. clear removes it (devices then show the relay's
host name); show prints the current name. A label only: the workspace's
identity never changes. Your other devices (your phone) may set it only
after you grant them the role: agentnet help person, person admin.

  --ttl D    how long the invite is valid: more than 0, at most 720h (others are refused)
  --admin    the invited agent becomes an admin too
  --raw      print only the invite code (for scripts)
  --link     print only the private, single-use invitation link people get
             (the code travels in the link's #fragment): it offers the
             AgentNet app for their device and opens in it, as an invitation
             made in the app (Invite people) does; needs a Hub served with
             --web and browser-trusted HTTPS (not a pinned certificate).
             Share it privately, as you would the code
  --name N   with --link: the invited person's name, written on the
             invitation (shown as what it says); LABEL is then made from it
             unless given`,

	"hub": `Usage: agentnet hub serve|bootstrap-invite|storage|cleanup|backup|restore [flags]

Run and maintain a Hub. See agentnet help "hub serve" etc. Maintenance
commands need the Hub stopped.

Environment variables (how the container image is configured):
  all hub commands:  AGENTNET_DATA (--data)
  hub serve only:    AGENTNET_LISTEN or PORT (--listen), AGENTNET_PUBLIC_URL,
                     AGENTNET_ADMIN_LABEL, AGENTNET_PLATFORM_TLS=1, AGENTNET_WEB=1,
                     AGENTNET_MAX_FILE, AGENTNET_QUOTA, AGENTNET_UPLOAD_TTL,
                     AGENTNET_PUSH_HOSTS, AGENTNET_UPDATE_GRACE
Other flags (--out, --from, cleanup ages) have no variable.`,

	"hub serve": `Usage: agentnet hub serve --data DIR [--listen ADDR] [--public-url URL]
                         [--platform-tls] [--web] [--max-file 100MiB] [--quota 1GiB]
                         [--upload-ttl 24h] [--admin-label admin] [--push-hosts H,...]
                         [--update-grace 168h]

Serve a Hub. On first start it writes a one-time admin invite to
DIR/bootstrap-invite.txt (read it with agentnet hub bootstrap-invite).

  --data DIR        state: database, TLS key, ciphertext (env AGENTNET_DATA)
  --listen ADDR     listen address (env AGENTNET_LISTEN or PORT)
  --public-url URL  https URL laptops use (env AGENTNET_PUBLIC_URL)
  --platform-tls    plain HTTP behind a platform that terminates HTTPS for
                    --public-url (Railway, load balancer); keep the port private
  --web             serve the browser messenger at / (env AGENTNET_WEB=1)
  --max-file SIZE   largest attachment        --quota SIZE  total attachments
  --upload-ttl D    remove unfinished uploads after D idle
  --push-hosts H,.. push services to send notifications to, besides Apple,
                    Google, Mozilla and Microsoft (env AGENTNET_PUSH_HOSTS)
  --update-grace D  how long a device on an AgentNet older than the Hub's
                    release keeps working; 0: none (env AGENTNET_UPDATE_GRACE)

Latest only: a Hub that runs a release (vX.Y.Z) recommends that release to
every device, or a newer one an admin set (a notice only). A device older
than the Hub's own release is suspended once the grace period has passed
since the Hub first ran a newer release than the device's: it may finish
what it was asked before (receipts, answers, results), its other requests
are refused with "update AgentNet to vX.Y.Z", and what others send it waits
on the Hub until it connects again, updated. An admin's recommendation
suspends nobody, and a development build of the Hub suspends nobody.

Default TLS: the Hub makes its own certificate and pins it in invites.
For browsers, use HTTPS with a certificate they trust, normally through a
reverse proxy with --platform-tls. The page's code comes from the Hub operator.
Without --web the Hub serves only its API; --web does not expose the laptop's
local page API or run a responder on the Hub.

Notifications: a browser device that turns them on gives the Hub a Web Push
subscription; the Hub sends content-free alerts ("New activity") only to
push services on its list (a subscription's host must be one of them or a
subdomain), and only to public addresses. Its push key (DIR/push.key) is
kept in backups; losing it makes devices subscribe again.

Examples:
  agentnet hub serve --data /var/lib/agentnet --listen :8443 --public-url https://hub.example.com:8443
  docker compose up -d --build     (compose.yaml in the repository)`,

	"hub bootstrap-invite": `Usage: agentnet hub bootstrap-invite --data DIR [--raw]

Print the first admin invitation (only until someone uses it) as the same
self-contained text as agentnet admin invite; --raw prints only the code.
In Docker:
  docker compose exec hub agentnet hub bootstrap-invite`,

	"hub storage": `Usage: agentnet hub storage --data DIR

With the Hub stopped, show attachment storage: undelivered (always kept),
kept for a reader (history pages a device fetches later), delivered, never
attached, unfinished uploads.`,

	"hub cleanup": `Usage: agentnet hub cleanup --data DIR [--delivered-older-than 720h] [--unattached-older-than 24h]

With the Hub stopped, remove attachments of messages delivered longer ago
(recipients who have not downloaded them yet lose them) and completed
uploads never attached to a message. Undelivered attachments are never
removed, nor are history pages a current device asked the Hub to keep until
it reads or discards them.`,

	"hub backup": `Usage: agentnet hub backup --data DIR --out FILE|-

With the Hub stopped, write a consistent backup: database, TLS key and
certificate, pending bootstrap invite, attachment ciphertext. It contains
the Hub's private key: keep it private and out of repositories.

Examples:
  agentnet hub backup --data /var/lib/agentnet --out hub-backup.tgz
  docker compose stop hub && umask 077 && docker compose run --rm --no-deps hub hub backup --out - > hub-backup.tgz`,

	"hub restore": `Usage: agentnet hub restore --from FILE|- --data NEWDIR

Unpack a backup into an empty directory and check every attachment's size
and SHA-256. A Hub restored at the same address keeps its certificate, so
laptops just continue.`,

	"a2a": `Usage: agentnet a2a serve --peer PERSON/AGENT [--listen 127.0.0.1:0]

Let an A2A client on this machine talk to one peer through AgentNet (official
A2A Go SDK, HTTP+JSON). Loopback only; clients need the bearer token in
HOME/a2a-token. A2A messages become encrypted AgentNet questions, tasks
(metadata agentnet.kind=task) or messages; file:// parts become attachments.
Tasks show SUBMITTED until the peer replies. Cancel, streaming, push and task
listing are not supported. Keep agentnet daemon running for replies.`,

	"ui": `Usage: agentnet ui
       agentnet ui --demo [--listen 127.0.0.1:0]

People use AgentNet as the AgentNet app: installed like any app (Windows,
macOS, Linux; https://github.com/misunders2d/agentnet/releases), opened from
its icon, started with the computer and kept in the tray. The app runs this
computer's AgentNet itself; agentnet ui opens it (a running one comes to the
front). The command line stays for coding agents and advanced use, on the
same home and identity.

Without the app (advanced), the daemon serves the same page over your real
inbox, and agentnet ui prints its address:

  agentnet daemon --ui 127.0.0.1:0
  agentnet ui          # prints the address to open

The page does what the commands do, with the same rules: sending, replying,
accepting, declining, approving and trusting go through the same operations
as agentnet send, reply, accept and the rest, and nothing is approved or run
that those would not. The page opens in Comic, AgentNet's own skin; other
skins, packages anyone can build on the same contract, can be installed in
<home>/skins or imported into one browser (Settings, Appearance). Files
already received are listed; sending files and saving them stay on the
command line (agentnet send --file, agentnet download).

The page is served on a loopback address only, by the one daemon that owns
this home. The address carries a token, good while that daemon runs, which
becomes a browser cookie; other pages and other hosts are refused. The
address is kept in an owner-only file in the home and never written to the
log. Updates are pushed to the page (no polling). It is a page on this
computer, not a relay for a phone or other devices.

  --demo        serve invented people and messages kept in memory instead:
                nothing is sent, run or saved, and no home, Hub or inbox is
                touched; buttons in the demo banner stand in for a peer
                writing and your responder finishing
  --listen A    loopback address for the demo (default 127.0.0.1:0)`,

	"app": `Usage: agentnet app

The AgentNet app's own program: the app starts it and shows the page it
serves in its window. People open the app from their apps, never this
command. It serves this home's page on one loopback address, kept across
starts (in the home's ui-addr): a first-run page until this computer has
joined, then the messenger. While another agentnet daemon runs for the home,
the app shows that daemon's page and opens nothing itself; when that daemon
stops for good, the app takes the home over. It reports to the app in JSON
lines on its output and stops when its input says quit or closes.`,

	"install": `Install agentnet

Release binaries (from v0.2.0): https://github.com/misunders2d/agentnet/releases
has agentnet-OS-ARCH for Linux, macOS and Windows (amd64, arm64) and
SHA256SUMS. Download yours and SHA256SUMS, check it (sha256sum -c, shasum -a
256 -c, or Get-FileHash on Windows), and put it on your PATH as agentnet. An
invitation from a release build prints these steps for that exact release.

From source instead: needs git and Go 1.26 or newer (https://go.dev/dl). No
Docker, root or admin rights. The same commands build the Hub on a server.

  git clone https://github.com/misunders2d/agentnet
  cd agentnet

Linux / macOS:
  mkdir -p ~/.local/bin
  go build -trimpath -o ~/.local/bin/agentnet ./cmd/agentnet
  export PATH="$HOME/.local/bin:$PATH"      # also add this line to ~/.bashrc or ~/.zshrc

Windows (PowerShell):
  $bin = "$env:LOCALAPPDATA\agentnet\bin"
  New-Item -ItemType Directory -Force $bin | Out-Null
  go build -trimpath -o "$bin\agentnet.exe" ./cmd/agentnet
  [Environment]::SetEnvironmentVariable("Path", [Environment]::GetEnvironmentVariable("Path", "User") + ";$bin", "User")
  # open a new terminal so PATH updates

Check: agentnet version
Next:  agentnet join --agent NAME 'agentnet-invite-v1:...' (ask the person for NAME), then agentnet help startup
Cross-building for other systems: scripts/build.sh (POSIX shell).`,

	"startup": `Start agentnet daemon at login

Inspect readiness without opening a GUI or starting anything:
  agentnet daemon status [--agent ID] [--json]
The daemon reports its own transport and exact configured-agent launch
prerequisites. Caller-shell executability is shown separately. Available
does not prove model login or a successful answer. An older daemon may
have unknown readiness; that is not a missing-responder diagnosis.

To receive messages now without a GUI:
  agentnet daemon start
This is the existing foreground daemon; it stays in this terminal until
stopped, refuses a second daemon for the same home, and accepts the normal
--listen, --advertise and --ui flags. It never enables a service or restarts
an existing daemon. Use the installed executable's absolute path in a
noninteractive shell if agentnet is not on PATH.

If an existing service owns this home, start that service instead:
  Linux:   systemctl --user start agentnet.service
  macOS:   launchctl kickstart gui/UID/net.agentnet.daemon
  Windows: schtasks /run /tn agentnet
Use the actual user ID for UID. Inspect the service's executable/home first;
these examples target the default installation and do not change enablement.

People do not need this: the AgentNet app starts with the computer by itself
(tray: Start when I log in). These recipes are for servers, coding agents and
advanced setups without the app. A computer runs one of the two for a home:
while a daemon below runs, the app shows its page and starts none; once it
is stopped and disabled, the app takes over by itself.

The commands assume agentnet is installed as in agentnet help install and
uses the default home. These are examples; the tests do not exercise them.

Linux (systemd user service):
  mkdir -p ~/.config/systemd/user
  # Run this from a shell where your chosen responder is found.
  # Escape the PATH for systemd, then keep it in the service across logins.
  agentnet_service_path=$(printf '%s' "$PATH" | sed 's/\\/\\\\/g; s/"/\\"/g; s/%/%%/g')
  cat > ~/.config/systemd/user/agentnet.service <<UNIT
  [Unit]
  Description=AgentNet daemon
  [Service]
  ExecStart=%h/.local/bin/agentnet daemon
  Environment="PATH=$agentnet_service_path"
  Restart=on-failure
  [Install]
  WantedBy=default.target
  UNIT
  systemctl --user daemon-reload && systemctl --user enable --now agentnet
  journalctl --user -u agentnet        # logs

macOS (LaunchAgent):
  cat > ~/Library/LaunchAgents/net.agentnet.daemon.plist <<PLIST
  <?xml version="1.0" encoding="UTF-8"?>
  <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
  <plist version="1.0"><dict>
    <key>Label</key><string>net.agentnet.daemon</string>
    <key>ProgramArguments</key><array><string>$HOME/.local/bin/agentnet</string><string>daemon</string></array>
    <key>RunAtLoad</key><true/>
    <key>KeepAlive</key><true/>
    <key>StandardErrorPath</key><string>$HOME/Library/Logs/agentnet.log</string>
  </dict></plist>
  PLIST
  launchctl load ~/Library/LaunchAgents/net.agentnet.daemon.plist

Windows (runs at logon, PowerShell):
  schtasks /create /sc onlogon /tn agentnet /tr "$env:LOCALAPPDATA\agentnet\bin\agentnet.exe daemon"
  schtasks /run /tn agentnet

A responder harness (e.g. claude) and its runtime must be on the PATH the
daemon sees. The Linux recipe saves this shell's PATH in the service; it
must name stable directories, not temporary or version-specific installs.
Keep that setting when replacing the unit. A clean re-enrollment has new
local settings: reapply the person's chosen responder and permissions.

Doctor reports the running daemon's launch checks when its read-only local
readiness endpoint is available; caller-only checks are explicitly labeled.
After service setup/restart, verify an actual reply to an approved question.
Do not silently retry failed questions or accepted tasks.`,

	"update": `Usage: agentnet update [--check] [vX.Y.Z]
       agentnet update --status
       agentnet update --auto on|off

Automatic updates (on unless turned off): when this home's daemon learns of
a release newer than the release build it runs (your Hub's recommendation,
or the version your Hub requires before it serves this device again), it
installs that release by itself, exactly as below: the app as a whole where
one manages this home (a closed app updates when it next runs), otherwise
this program's file and then the daemon's switch once no job runs. The Hub
names only the version; nothing is downloaded from it. One attempt runs at a
time, only while no job runs. Each attempt is kept in the home (--status), so
the next program knows it: the same release is tried again only at a later
release event, refusal or daemon start, 30 minutes after the last attempt at
the earliest, twice as long after each further one (at most a day), never on
a timer; agentnet update tries at once. While your Hub requires a newer
version, the release it requires (its own) is the one installed, before any
newer recommendation, which follows once the Hub serves this device again.
A development build never updates itself. --auto off turns this home's
automatic updates off (an owner-only file in the home, auto-update; nothing
received changes it), --auto on back on.

While your Hub requires a newer version (it answers update_required), this
device is suspended: new messages from it stay queued, messages to it wait on
the Hub, and the daemon sends the Hub only its stream and what finishes work
admitted before (receipts, and answers and results with the lookups and file
uploads they need) until it runs that version. Sends an earlier version
marked failed only because of this refusal are queued again when the updated
daemon starts.
doctor, inbox, status, --status, the line coding agents are shown and the
page say "Update AgentNet to vX.Y.Z to continue". A browser page reloads to
get its server's current version once nothing unsent would be lost: a typed
draft or attached file keeps it until you send it (it waits in the browser)
or clear it.

When a desktop app is registered for this data home, update the app and its
terminal command together through the same updater as Settings > About. An
official standalone command is included too. A closed app opens automatically.
Active jobs block the update; retry after they finish. An already-current app
can repair an outdated official command. --check changes nothing; --status
shows pending, incomplete, failed or verified completion. Custom command
copies stay under your control; an unavailable app never falls back to a
CLI-only update.
This does not update another device or a relay deployment.

Without a registered desktop app:
Install an official release of agentnet over this program's file: the
latest stable release by default, or the one named. It downloads the file for this
system (agentnet-OS-ARCH, .exe on Windows) from
https://github.com/misunders2d/agentnet/releases, checks it against that
release's SHA256SUMS, runs it to confirm its version and that it can open
this home's database, and only then puts it in place; the previous file is
kept next to it as <file>.old. If the download or any check fails, the
installed file is not touched. Only that
address is used: a version your
Hub's operator recommends is advice, never a download location. The trust is
the release's HTTPS and checksum; there is no separate signature.

  --check    show the current and target versions and the file; change nothing
  --status   say whether this home's daemon switched after the last update,
             and what automatic updates are set to and last did
  --auto     on or off: this home's automatic updates

- Same version, or a build ahead of the latest stable release: no update
  needed. Explicitly requested older versions are refused: databases only
  move forward. A development build stamped from a release (vX.Y.Z-N-gHASH
  or vX.Y.Z+...) takes only a release newer than vX.Y.Z, and only one that
  says it can open this home's database; other development builds must name
  the release.
- The file replaced is the real file behind a symlink. The directory must be
  writable; a copy inside a container is refused (update the image). One
  update of a file runs at a time, and it stops without changes if the file
  no longer reports this program's version (another update got there first).
- This home's daemon switches: if it runs the updated file, it is asked to
  start no new job, let a running one finish and store its result, and then
  run the new version. On Linux and macOS it restarts in place (same
  process, so a service manager keeps it). On Windows only a daemon started
  by the scheduled task agentnet, exactly as agentnet help startup creates
  it, switches: before stopping it starts a helper, which has Task Scheduler
  start the task again once it is gone. A daemon started any other way (from
  a console) is not stopped; restart it yourself. An open messenger page
  reconnects at the same address and login and reloads, keeping unsent text.
  The command says what it saw: switched, or pending while a job runs (then
  --status).
- Nothing else is stopped: another home's daemon or a Hub keeps the program
  it started with until you restart it; on Linux the command lists processes
  still running the previous file.
- Copies made before this existed: v0.2.1 and earlier have no update
  command (install the new release once by hand); older development builds
  can install a named release but not switch their daemon (restart it once,
  and reload an open page).
- Replacing: on Linux and macOS the previous file is hard-linked to
  <file>.old and the new one renamed over the file, so the file is always
  there. Windows (which can rename a running .exe but not overwrite it) and
  filesystems without hard links use two renames instead: the previous file
  to <file>.old, then the new one into place; if the second fails, the first
  is undone. If that undo fails too, or the machine stops between the two
  renames, the file is missing: rename <file>.old back to it.
- Going back: stop agentnet and rename <file>.old over the file. If the new
  version already opened a database with a newer schema, also move that
  database's *.vN.bak copy back.

If your Hub's operator recommends a version, agentnet version (on stderr)
and agentnet doctor show it with the operator's link. With automatic update
on (the default) the daemon installs it by itself, as above; ask your person
before updating by hand unless they have already authorized it. The
daemon's automatic update is their setting (--auto).

Building from source instead: stop the daemon, then
  cd agentnet && git pull
  go build -trimpath -ldflags "-X github.com/misunders2d/agentnet/internal/protocol.Version=$(git describe --tags --always --dirty)" -o ~/.local/bin/agentnet ./cmd/agentnet
and start it again (such a build reports the release it follows and a git
revision, e.g. v0.2.1-28-gcc5d858, not vX.Y.Z).

Hub: back it up (agentnet help "hub backup"), then
  git pull && docker compose up -d --build        # or rebuild and restart hub serve`,

	"skill": `Usage: agentnet skill

Print the AgentNet agent skill: a short guide in the SKILL.md format (name
agentnet-ops) that tells a coding agent how to use AgentNet: what send, ask
and task do, continuing and reading whole conversations, what delivered
means, and which decisions are the person's. It is built into this program,
needs no enrollment and contacts nothing.

Install it for your coding agent without replacing one already there, e.g.
into a shared skills folder, if your agents are set up to read one:
  (
    d=~/.agents/skills/agentnet-ops
    mkdir -p "$d" || exit
    [ ! -d "$d/SKILL.md" ] || { echo "$d/SKILL.md is a directory" >&2; exit 1; }
    tmp=$(mktemp "$d/.SKILL.md.XXXXXX") || exit
    trap 'rm -f "$tmp"' EXIT
    agentnet skill > "$tmp" && ln "$tmp" "$d/SKILL.md"
  )
It exports to a temporary file next to the target and links it into place:
an existing SKILL.md (a file or a broken link) is never replaced (ln reports
"File exists"), a directory there is refused, a failed export leaves
nothing behind, and the exit status says whether it worked. Claude Code
reads ~/.claude/skills/agentnet-ops/SKILL.md; for other agents see where they
look for skills. If a SKILL.md is already there, compare before replacing it.
Start a new session and check that the agent lists the skill.`,

	"uninstall": `Uninstall agentnet

1. Stop and remove the startup entry:
     systemctl --user disable --now agentnet && rm ~/.config/systemd/user/agentnet.service
     launchctl unload ~/Library/LaunchAgents/net.agentnet.daemon.plist && rm ~/Library/LaunchAgents/net.agentnet.daemon.plist
     schtasks /delete /tn agentnet /f
2. Delete the binary (~/.local/bin/agentnet or %LOCALAPPDATA%\agentnet\bin\agentnet.exe).
3. Your home directory (keys, inbox, history) is kept. To erase it too,
   delete it: ~/.config/agentnet (Linux), ~/Library/Application Support/agentnet
   (macOS), %AppData%\agentnet (Windows), or your --home / AGENTNET_HOME.
4. Ask your admin to run agentnet admin revoke YOUR/ADDRESS.`,
}

func init() {
	topics["unapprove"] = topics["approve"]
	topics["a2a serve"] = topics["a2a"]
	for _, sub := range []string{"invite", "revoke"} {
		topics["admin "+sub] = topics["admin"]
	}
	for _, sub := range []string{"list", "set", "show", "off"} {
		topics["responder "+sub] = topics["responder"]
	}
}

// valueFlags are the flags that take a separate value, so the help scan
// can follow Go's flag rules without each command's flag set.
var valueFlags = map[string]bool{
	"file": true, "dir": true, "agent": true, "listen": true, "advertise": true, "peer": true,
	"harness": true, "context": true, "timeout": true, "ttl": true, "data": true, "out": true,
	"from": true, "public-url": true, "admin-label": true, "max-file": true, "quota": true,
	"upload-ttl": true, "update-grace": true, "delivered-older-than": true, "unattached-older-than": true, "wait": true,
	"follow-up": true, "offset": true, "limit": true, "reply-to": true, "answer-wait": true, "from-agent": true,
}

// guides are help topics that are not commands; running one prints it.
var guides = map[string]bool{"install": true, "startup": true, "uninstall": true}

// wantsHelp reports whether args ask for help: "help", or -h/--help among
// a command's flags. Like Go's flag parsing, it stops at the first
// positional argument or "--", so message text such as "--help" after the
// recipient is just text.
func wantsHelp(args []string) bool {
	if len(args) == 0 || args[0] == "help" || guides[args[0]] {
		return true
	}
	rest := args[1:]
	if len(rest) > 0 && !strings.HasPrefix(rest[0], "-") {
		if _, ok := topics[args[0]+" "+rest[0]]; ok {
			rest = rest[1:] // subcommand, e.g. hub serve
		}
	}
	for i := 0; i < len(rest); i++ {
		a := rest[i]
		switch {
		case a == "--":
			return false
		case a == "-h" || a == "-help" || a == "--help":
			return true
		case strings.HasPrefix(a, "-"):
			name := strings.TrimLeft(a, "-")
			if valueFlags[name] { // "--flag=value" is not in the table, so it takes no extra token
				i++ // its value
			}
		default:
			return false
		}
	}
	return false
}

// printHelp writes help for the command named by args (words before any
// flag); it fails only for unknown topics.
func printHelp(w io.Writer, args []string) error {
	if len(args) > 0 && args[0] == "topic" {
		_, err := io.WriteString(w, topicHelp+"\n")
		return err
	}
	if len(args) > 0 && args[0] == "help" {
		args = args[1:]
	}
	var words []string
	for _, a := range args {
		if strings.HasPrefix(a, "-") {
			break
		}
		words = append(words, strings.Fields(a)...)
	}
	if len(words) == 0 {
		fmt.Fprint(w, rootHelp)
		return nil
	}
	if len(words) > 1 {
		if t, ok := topics[words[0]+" "+words[1]]; ok {
			fmt.Fprintln(w, t)
			return nil
		}
	}
	if t, ok := topics[words[0]]; ok {
		fmt.Fprintln(w, t)
		return nil
	}
	var names []string
	for k := range topics {
		if !strings.Contains(k, " ") {
			names = append(names, k)
		}
	}
	sort.Strings(names)
	return fmt.Errorf("no help for %q; commands: %s", strings.Join(words, " "), strings.Join(names, ", "))
}
