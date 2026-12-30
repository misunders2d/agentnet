# Comic source: contracts between screens

This is the shared source of **Comic** and the default **Office** overlay.
Comic is a React app
(`src/`) that `build.sh` builds into the standalone skin package
`../static/skins/comic/` (`skin.json`, `entry.mjs`, `style.css`,
`document.css` with its fonts' faces and Tailwind's registered properties,
and fonts and emoji data in `m/`), embedded in the program and loaded by the
UI host exactly like any other skin (`docs/UI_SKINS.md`). `dev.sh OUT` builds
the same package unminified; `dev-proxy.mjs` serves it in front of a daemon.
It talks to AgentNet only through the host's public API v1, wrapped by
`src/api.ts`, whose request and response types are generated from Go
(`src/api.gen.ts`, see `internal/ui/tsgen_test.go`); `src/host.ts` types the
host, including its documented additions (`onSkinsChange`,
`manageLocalSkins`, `reconnect`, `onOpen` destination kinds).

## Shared foundation (do not change without the integrator)

| File | What it owns |
|---|---|
| `api.ts`, `api.gen.ts` | every route, typed; `errorText` |
| `store.ts` | overview (`/api/overview?topics=1`: archived topics counted, not listed), the open conversation, a stalled or failed conversation read (`retryOpen(open)` starts a fresh read for the still-current destination and ignores superseded answers), connection (`retryNow()` wakes a delayed attempt or joins the active read, with shared `retrying` feedback), drafts, toasts, tab, invite sheet, room panel; `store.run(fn, okText)` performs an action and reports failure in words. The optional third argument `"wait"` waits for its usual refresh. The fourth argument can show a failure inside an active sheet and return true to replace the background toast. `makeService()` keeps conflicting profile choices disabled during the write and refresh. |
| `pending-writes.ts` | Pending actions live in the workspace store’s scope. A report row watches its own host, request and attempt. Permission controls share the peer’s pending change across screens. A repeated press cannot start a second write. |
| `features/Trust.tsx`, `features/AgentsView.grants.tsx` | Each store shares pending changes by peer and permission, and a single latest permissions read for the current overview. The host confirms identity and grants. |
| `chat-preferences.ts` | `store.setMuted(conv, muted)` and `store.setBlocked(person, blocked, name)` show the latest choice in `state.muteChanges` or `state.blockPending`. Each chat mute and person block has one write at a time. Only a successful response updates the confirmed setting. |
| `send-journal.mjs` | `onJournalChange` signals retained sends and replaced drafts after a successful write. Typing alone does not update the recovery banner. `entries(owner, views)` hides only originals already shown by the same chat. Without views it returns every original for the owner. `amendWaiting` changes only a matching ordinary phone request before submission. `sends.waiting` ends at `sends.submit`. Recovery excludes live sends. |
| `exact-landing.ts` | `openUnreadRow` and `openLinkTarget` show the destination header immediately. While `state.verifying` is true, hide cached content and keep the previous draft and read visit intact. Retry keeps the original row or link checks and replaces only the pending read. Back or new navigation cancels the binding. |
| `read-visit.ts` | the open conversation's read visit as host-free transitions on the store's one record (`readAcknowledged`; host calls stay in `store.ts`): `readKey`, `readScope`, `topicRows`, `newVisit`, `armEntry`, `enterScope`, `clearScope`, `shownVisit`, `reportVisible`, `readable`, type `ReadVisit`. Imports nothing, never `store.ts` or `api.ts` (`TestNodeReadVisitImportsNoStoreOrAPI`); checked in Node by `read-visit.test.mjs` (`TestNodeModuleChecks`) |
| `model.ts` | the `TOPICS` tunables (bar size, chip widths, page sizes, search delay: change them there, never as a setting; `titleMax`/`pageMax` repeat the server's limits, pinned by `TestMessengerTopicLimitsMatchGo`), `Topic`/`topicOf`/`topicMark`/`newestFirst`, names, chat list items (`ChatItem.topics`: an agent's topics not archived; `ChatItem.topicTotal`: all of them; `ChatItem.needsYou`: OKs this device gives in that chat; `ChatItem.held`: questions or tasks held there for you, never counted as OKs), participants, plain-language states, time words, hues, initials; people by device (`personOf`, `isMine`, `nameOf`); who a device is (MEL-529/525: `runsAgent`, `agentPeers`, `deviceWho`/`whoName` with the short-key rule, `threadRow`, `threadAuthor`, `deviceTarget`, `askerWords`, `bringInDevices`; the one resolver every screen calls, checked in Node by `TestComicPeopleModel`; `niceDevice` follows `internal/ui/testdata/device_words.json`); conversation items from `overview.needs_you` / `.held` (`Reason`, `decidable`, `chatOf`, `chatName`, `senderOf`, `convTitle`), shared by the chat list's banner and OKs |
| `context.tsx` | `useApp()` (the store), `useAgentNames()`, `useWide()` |
| `owned.tsx` | the skin's own tree: `usePortal()` (the container every Base UI `*.Portal` renders into, `container={portal}`), `useOwned().root`, `focusedIn(root)` (focus from the shadow root), the theme painted on every mounted root (`paintTheme`, `ownTheme`) |
| `host.ts`, `main.tsx` | the host's public API types; `mount`/`unmount` (root setup, notification routing, teardown) |
| `App.tsx` | frame and navigation |
| `ui/Avatar.tsx` | `PersonAvatar`, `AgentAvatar` (moods: neutral, working, done, waiting, asleep), `GroupAvatar`, `Presence` |
| `ui/Button.tsx` | `Button` (variants act, outline, ghost, danger, agent; sizes sm, md, lg), `IconButton` (44px, label, badge) |
| `ui/Tag.tsx` | `Tag` (guest, agent, ok, act, muted, danger) |
| `ui/Sheet.tsx` | `Sheet`: bottom sheet on phones, centred card on desktop |
| `styles.css` | tokens (Tailwind theme: `bg-canvas`, `bg-surface`, `text-ink`, `text-muted`, `bg-mine`, `bg-agent`, `text-agent-ink`, `bg-act`, `text-guest-ink`, `bg-guest-bg`, `text-ok-ink`, `bg-ok-bg`, `text-danger`, `shadow-pop`, `font-display`), `.stroke`, `.dots`, `.press`, `.pop-in`, `.fade-in`, `.working-dot` |

## Screens and their exports

| Owner file(s) | Exports | Used by |
|---|---|---|
| `features/ChatList.tsx`, `features/NewChat.tsx`, `features/WorkspaceSwitcher.tsx` | `ChatList()`, `WorkspaceCoin()`; for Settings: `JoinSheet`, `LeaveSheet`, `RenameSheet` (this device's own label; empty clears), `workspaceLabel(w, own?)` and `useWorkspaceLabel()` (own label → the workspace's own name → the relay's host → "AgentNet"), `useDisconnected(ws, revision)`, `useReconnect(ws, onDone)` → `{ busy, error, done, reconnect }` (a failure is shown under its row, not as a toast) | App, Settings |
| `features/Conversation.tsx`, `features/Message.tsx`, `features/Markdown.tsx` | `Conversation()` (reads `store.open`, `store.dm`/`store.thread`), `MessageView` | App |
| `features/Conversation.topics.tsx`, `features/Conversation.alltopics.tsx` | `TopicBar({ thread?, dm? })` (the bar and the open topic's menu), `TopicEnd({ ctx })` (end of a done or archived topic), `TopicMark`, `topicLabel`, `changeTopic`, `barTopics`; `AllTopics(...)` (side panel / full-screen sheet over `/api/topics`) | Conversation, ChatList |
| `features/ChatList.topics.tsx` | `TopicResults({ query, onCount })` (topics in the chat search) | ChatList |
| `features/Composer.tsx`, `features/Emoji.tsx` | `Composer({ dm?: T.DMThread; thread?: T.Thread })`, `EmojiPicker({ onPick, onClose })`; `Composer.focus.ts`: the one rule for putting the cursor in the message field (`useFieldFocus`, `focusComposer(root, conv)` for a Reply chosen outside the composer, `coarse()`) | Conversation, Message (reactions, Reply), Approvals (Reply) |
| `features/MediaPicker.tsx`, `features/PackMedia.tsx`, `features/OnlineMedia.tsx` | `ComposerPicker` shares the emoji panel with bundled stickers and optional [host.klipy](../../../docs/UI_SKINS.md#online-gifs-and-stickers) results. `media-pack.mjs` encodes and recognizes whole-line references. `PackMedia` loads an online item without a click as it comes near view. `media-choices.ts` keeps favorites and recent IDs local. | Composer, Message |
| `features/InviteSheet.tsx`, `features/RoomPanel.tsx` | `InviteSheet()` (renders from `store.invite`), `RoomPanel()` (desktop side panel; renders nothing when closed or no conversation), `RoomSheet()` (phone) | App/Conversation |
| `features/Approvals.tsx` (private: `Approvals.card.tsx`, `.conv.tsx`, `.parts.tsx`, `.reports.tsx`, `.sheets.tsx`, `.title.tsx`, `.words.ts`), `features/AgentsView.tsx` | `OksView()`, `needsYouCount(overview)`, `useNeedsYou()` (the one count for the OKs badge, the home banner and the OKs header: decisions this device gives, never held questions or items another device decides), `ApprovalCard({ message, dm?, thread? })`, `AgentsView()` | App, ChatList, Message |
| `features/Settings.tsx` | `Settings()` | App |
| `features/AssistantSetup.tsx` (private: `AssistantSetup.model.ts`, the flow's rules, checked by node in `internal/ui/testdata/assistant_setup_model_check.mjs`) | `AssistantSetup({ start?, onDone? })`: connect Claude Code, Codex, Pi (and OMP) sessions on this computer: the tools the server found → the named agent each gets (a name, and a folder chosen by browsing) → the exact change to review → apply only that reviewed change (`/api/assistant-setup` review/apply, then `/api/agents` create/update/publish). `start` opens straight at the tool list; `onDone` is where Done and Back lead. A browser gets one sentence and no call | Settings (Your agent), Agents (the Connect an agent wizard) |
| `features/AgentInstall.tsx` | `InstallLink` and `InstallOptions` show the host's missing CLI guidance and refresh detection by GET without changing saved settings | AssistantSetup, DefaultAgentChoice and AgentSheet |
| `features/AssistantSetup.folders.tsx` | `FolderField({ label, value, onChange, disabled?, hint? })` and `FolderSheet(...)`: a folder on this computer chosen by browsing GET `/api/folders`, never a typed path. When `can_create`, explicitly POST one name under the open path, then browse the returned child; a folder that can't be read still offers Up and Home | AssistantSetup, Settings (Your agent), Agents (New agent sheet, Connect an agent) |
| `features/Outbox.tsx` | Scheduled, Drafts and Reminders inside Chats. Only an explicit Drafts open can move a draft to an empty composer in the same verified DM family. Check both scope keys, the listed person, exact topic, reply and agent targets. Keep both drafts on conflict. Delete confirms the selected revision. | ChatList, Composer, Conversation |
| `features/Reminders.tsx` | `Reminders()`, `RemindSheet`, `ReminderLine`, `openReminder`, `reminderFrom`, `latestReceived`. Only a confirmed deletion makes a history row terminal. | Outbox, Message, Conversation header |
| `features/GroupAdmin.tsx` | `GroupChangeSheet`, `MemberMenu`, `GroupFooter`, `groupRights(t, o)`, `useGroupChange(t)` | RoomPanel, Conversation header |
| `features/Trust.tsx` | `TrustSheet`, `TrustNotice` (the composer while sending is paused), `DeviceGrantConfirm` | Composer, OKs (held back), Conversation header, AgentsView permissions |

A screen may add private helper files named after it (for example
`features/Message.reactions.tsx`). Do not edit another screen's files or the
shared foundation; describe what you need from them in your report.

The AgentNet app's routes (docs/UI_SKINS.md, "The AgentNet app"):
`/api/invite`, `/api/invites` (`can_invite`), `/api/invite/revoke`,
`/api/get-app`, `/api/folders` (this computer only), `DeviceLink.app_url`
and `overview.app`. Invite people, Connect an agent and the app's update
notice use only these; the demo serves them too.

OKs reads the overview (`needs_you`, `held`, `review`, `group_invitations`,
`links`); `Approvals.chats.ts` (the old per-chat scan) is gone. The one
other read: an invitation card reads its chat once (`/api/dm`) to name what
your agent would see there; when that fails, its button opens the chat to
decide.

## Parity with the old app (MEL-528)

Every feature the old app had stays reachable: `internal/ui/comicparity_test.go`
pins each feature's route or act verb to a real use in Comic (a call site
outside `api.ts`/`api.gen.ts`, an act verb written out, a field read). (The
Classic and Zoom packages, in agentnet-skins, are checked there.) A defined
but unused `api.ts` method
does not count. Removing or replacing a screen means checking that table
first, and editing it only on purpose. Phone limits are the old app's: a
browser shows no reminders, trust or standing answers (it says "on your
computer" in words).

`model.ts` also holds the `REMIND` tunables (quick times, the list size at
the top of Chats), `clock` (one way to write a time of day), `dueText`,
`reminderOf`, `holdSentence(code, name)` and `holdVerified(code)`: a held
message that didn't verify only claims its sender, so it is never drawn as
that person.

## Rules

- **Truth:** show only what the server's views prove. Delivered is not read;
  a request is Working only when its executor says so; never invent "Seen".
  Drive buttons from the server's `can[]`, `actions[]`, `can_*` fields.
- **Authority:** nothing typed, mentioned or reacted grants anything. Asking an
  agent goes through `askAgent({pid, kind: "question"|"task", body})`;
  approvals go through `act` / `decideAgent` / `decideGuest` / `decide`.
- **Words:** plain language (see the design contract). No addresses, keys,
  fingerprints, "responder", "receiver", "participation", "realm", "custody",
  "lens" in the normal flow; put technical details behind a Details toggle.
  People and devices are named (`personName`, `nameOf`, `deviceWords`), never
  shown as addresses like admin/pixel, and no screen tells the person to run
  a terminal command (a key to compare is shown as a code, written exactly as
  Settings → Your devices → Details → Key shows it, so both sides read the
  same groups).
- **A standalone skin:** only the host API; never `fetch('/api…')`,
  `EventSource`, page globals (`window.agentnet…`) or anything outside the
  root: no `document.body`/`documentElement` writes (theme, `lang`, classes,
  styles), no `document.querySelector`/`activeElement` (use `owned.tsx`).
  Media playback waits through optional `host.waitForMediaPlayback()`, not
  through a shell global. Keep the existing loading and cancel controls and
  recheck the active attempt before mounting a player after the wait.
  Every Base UI portal gets `container={usePortal()}`; dialogs use
  `modal="trap-focus"` and spread `useModal(open)` on their `Dialog.Popup`
  (aria-modal, the app behind inert, Tab kept inside), and menus use
  `modal={false}` (a fully modal lock would style the page's body and hide
  the page's other elements). Global listeners are removed on unmount.
  Assets come from the package (`new URL(…, import.meta.url)`);
  `@font-face`/`@property` go to `src/document.css` or are moved there by
  the build. `internal/ui/testdata/skin_contract_check.cjs` checks all of
  this on the built package.
- **CSP:** no `style="..."` in markup strings, no `dangerouslySetInnerHTML`,
  `innerHTML`, `eval`. React's `style` prop is fine (it uses the DOM style
  object). Libraries must not inject `<style>` elements.
- **Mentions:** `[@Name](agentnet:person/ID)` and `agentnet:guest/PID` stay the
  wire format in message text (see `app.js` `mentionRef`, `encodeMentions`).
  Collective tags use one `[@everyone](agentnet:collective/v1/p.ID,g.PID,a.PID)`
  link with frozen exact references; shared team names use the same form.
  Display stays compact. Only the local explicit composer selection addresses
  existing agent participations; received text and tag names grant nothing.
- **Access:** targets at least 44×44px on a touch screen or coarse pointer
  (phones included, and hybrids with any touch input); only where every
  pointer is fine (`fine-only:`) at least 32px, 40px for the
  composer's tools and Send, never under 24px (owner, 2026-12-04). Text: body
  16px at every width; readable secondary text (previews, status lines,
  reply excerpts, settings hints, labels) at least 14px; 13px only for
  timestamps and count badges, with tabular figures and the full time in a
  title. Visible focus; labels on icon buttons; `role="log"` for the timeline; works at 390px and 1440px, light
  and dark; reduced motion turns loops and slides into short fades.
- **Theme check:** `testdata/theme_check.cjs` (`TestThemeScreensRendered`)
  opens every screen of every theme, light and dark, desktop and phone, and
  measures what is visible (`testdata/theme_audit.js`; owner, 2026-12-25).
  Words 4.5:1; line icons, field edges, choices, unread marks and your own tag
  3:1, as are words and icons of a control that is switched off; your own
  messages in a clearly different colour, and no emoji on the yellow most emoji
  are drawn in. Nothing cut off without "…", outside
  the window, on top of another control or closer than 3px to the edge of its
  box; 4px between words and a control under them. A drawn button in a
  bar keeps 3px from the bar's edges and is as tall as the drawn one beside it. Text 13px or more, targets
  as above. Gaps and paddings come from one scale: 0, 1, 2, 4, 6, 8, 10, 12,
  14, 16, 20, 24, 28, 32, 36, 40, 44, 48, 56, 64, 80, 96. Rows of a menu all
  have an icon or none do. It opens each place and everything one press away
  from it, in the fictional workspace of `testdata/theme_world.cjs`: a new
  screen needs its content there. A failure is fixed in the theme or the
  interface, never by loosening a number. It cannot see whether a screen looks
  good: look at its pictures too (`AGENTNET_THEME_SHOTS=DIR`).
- **Phone keyboard:** the frame is sized from the root (`h-full`, never
  `h-dvh`), bottom sheets and other fixed bottom popups (the phone emoji
  picker) sit on `--an-keyboard` and are no taller than what it leaves
  (docs/UI_SKINS.md), and the timeline keeps its newest message in view
  when the keyboard shrinks it.
  On a touch screen a choice made around the message field (an intent, a
  chip's cancel) puts the cursor back only when the person was typing, and
  never with `preventScroll`; Reply always does, inside the tap's own
  handler (iOS opens its keyboard only then). Use `Composer.focus.ts`, not
  a second mechanism.
- **Design:** `docs/plans/MESSENGER_DESIGN.md` (the "Pop Huddle" contract)
  and the mockups it names.

## Messaging fields (host API v1)

Use DM/group `delivery` for ticks, with `state` as the fallback and raw Details
state. It counts other people, using each person's best device copy; own-device
copies do not hold their tick back. Copy labels use `own`/`person` and a device
name. `sent_at` is the guarded signed sent time; arrival `at` still orders the
messages and day dividers. `MESSAGES.ARRIVED_NOTE_AFTER` controls the Details
arrival note in seconds.

`quote` alone selects a quote card and names its parent only within the open
conversation. `reply_to` remains the thread/session link. Agent outputs use a
compact request jump link when distant and no reference when adjacent.

A topic closes through an explicit agent close or a local Mark done. Ordinary
answers, including manual replies, keep it active. Only an agent close has a
conclusion; Mark done never manufactures one.

Bring-in reads `checkGuest({conv,host})` before inviting. `needs_update` names
people whose app must update; `offline` remains a separate condition. An invite
can wait durably for an update. The guest card's Ask-to-update action only opens
and prefills a DM draft.

People-chat topics keep `Draft.topic`/`newTopic` per conversation. The timeline
filters `DMMessage.topic` while retaining the full DM for quotes and granted
context. New topic is opt-in; Main flow clears the selection. `AllTopics`
accepts `conv` for DM/group routes and `peer` for device threads. Bulk controls
collect `ids`, show one confirmation, and delay the host call by
`TOPICS.undoDelay` so Undo/close cancels before mutation. Shared Done/Reopen
uses the verified sender's existing person/device display; local archive and
delete scopes are stated beside the controls. The Classic and Zoom packages
(agentnet-skins) copy the shared authored `skins/shared/topics.mjs`.
