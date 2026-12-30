# Next-release interaction coverage and responsiveness

## Android FCM wake-up, December 30, 2026 (MEL-977, after v0.11.48)

Reuses the MEL-911 Telegram Android
[`PushListenerController` recovery path](https://github.com/DrKLO/Telegram/blob/7606ec2c479e52973bb7f6bee76ce30dfa925370/TMessagesProj/src/main/java/org/telegram/messenger/PushListenerController.java#L1487-L1488)
recorded below. A hint resumes an account from local state. AgentNet's hint
identifies no account, so only active workspaces with alerts enabled resume.
The worker borrows the existing human-only sessions for 25 seconds. Direct
delivery has five seconds to acknowledge custody before a wake. No new UI.
See [configuration and privacy](revival/INSTALL.md#optional-android-wake-ups-mel-977-after-v01148),
[FCM processing priority](https://firebase.google.com/docs/cloud-messaging/android-message-priority),
[deferred work](https://developer.android.com/develop/background-work/background-tasks/persistent/getting-started/define-work)
and [provider errors](https://firebase.google.com/docs/cloud-messaging/error-codes).

Disposable tests only. `TestAndroidWakeEncryptedCatchUp` stopped phone
transport, sent a real encrypted DM through a local TLS Hub, checked the
entire outbound request body with a fake provider, simulated a wake and
observed local storage and one native callback. Covered token rotation,
wrong project, duplicate and delayed hints, foreground handover and opt-out.
`TestAndroidWakeRegistrationAndDispatch` exercises signed registration,
direct acknowledgements, coalescing, retry, revocation and stale results.
`AndroidWakeTest` checks payload shape, permission and service gates,
rotation and opt-out during token retrieval. Built both debug APKs with
disposable settings and checked their packaged manifests.

Before release, verify on a physical phone with the approved Firebase
project and Play-signed build. Test screen off and Doze with the direct
route stalled, then offline recovery, token replacement, Stop, muted and
already-read messages, and a phone without Play services. Check stored
message IDs and OS alerts before reopening. Live FCM, hardware delivery,
OEM restrictions and Play distribution remain unverified.

## Connecting local agents and creating folders, December 30, 2026

MEL-961 and MEL-962 reuse Telegram Desktop
[`5ff61571` download path selection](https://github.com/telegramdesktop/tdesktop/blob/5ff615713d2178b8458e201778d23d7abe78db9b/Telegram/SourceFiles/boxes/download_path_box.cpp#L85-L140)
and [Check now](https://github.com/telegramdesktop/tdesktop/blob/5ff615713d2178b8458e201778d23d7abe78db9b/Telegram/SourceFiles/settings/sections/settings_advanced.cpp#L1081-L1210).
The directory dialog returns a choice, Cancel leaves the setting alone and
Save commits it. A manual recheck reports progress, success or failure.
AgentNet browses the daemon's filesystem instead of opening an OS dialog.
A new directory survives canceling setup. The program check only rereads
local detection and the catalog. Only the person can follow an external
link to the CLI instructions. Verified the pages for
[Antigravity](https://antigravity.google/docs/getting-started/?app=antigravity&tab=cli),
[Claude](https://code.claude.com/docs/en/setup),
[Codex](https://learn.chatgpt.com/docs/codex/cli#install-codex),
[OMP](https://github.com/can1357/oh-my-pi#install) and
[Pi](https://pi.dev/download) for Windows, macOS and Linux on December 30.

| Control | Immediate result | Confirmation or recovery |
|---|---|---|
| Install for the displayed computer | External vendor link for missing CLI only | No setup write. The host's OS wins even on a different viewer OS. |
| Check installed programs / Check again | Checking state, retains edits | Overview changes queue a follow-up read. Failed checks keep the picker open for retry. Later saves supersede older reads. |
| New folder / Discard name / Escape while editing | Focus the name field or return focus to New folder | No filesystem write. Use is disabled while naming. |
| Create folder / Enter | Show pending name once, keep navigation available | Enter returned child on success. Conflict refocuses the editable name. Up, Home, Close or other navigation supersede a late response. |
| Use / Cancel | Select displayed folder or return unchanged | Neither saves the agent. |

Linux Chromium, synthetic host, freshly built skins, using
`assistant_setup_default_rendered.cjs` (the runner for
`TestComicDefaultAgentSetupRendered`). Comic 1280 and Office 390 passed
default, New agent and Connect link checks, a Windows host fixture,
recheck, discard, conflict, held create, duplicate Enter, Up before late
success, nested creation and explicit Use. Held creation feedback was 19 ms
and 9 ms respectively. Both passed keyboard-only naming, held checks across
overview changes, retry after responder failure and save before a late read
in Agents and Connect. Standalone setup passed the 44 px link height,
visible keyboard focus, relaunch guidance and recheck.
`TestAgentInstallGuidance` covers all 15 mappings, rediscovery on the current
PATH and an inert executable in a new directory that becomes visible only
after updating the process PATH. `TestAgentFolderCreation` covers local guards, demo refusal,
invalid names, missing and read-only parents, duplicate file, directory and
symlink conflicts. `TestBrowserEngineInvites` and
`TestPhoneProviderRejectsLocalExecution` cover browser and phone refusals.
No installer ran. Native Windows/macOS, vendor sign-in, shell handoff,
external skins and full responsiveness gates remain unverified here.

## Android background connection, December 30, 2026 (MEL-971)

Settings → Notifications → Connection reuses the December 21 Telegram Web A
`f67a408` flow below. A tap names the opening settings page immediately,
disables that shortcut until the reply and offers manual steps on refusal.
Android chooses this app and channel. The App info and Background connection
shortcuts are independent of the channel's badge setting. Returning refreshes
the saved switch, background restriction, battery optimization exemption and
notification choices. Reading them never changes them.

Checked against [Android background restrictions](https://developer.android.com/reference/android/app/ActivityManager#isBackgroundRestricted()),
[Doze](https://developer.android.com/training/monitoring-device-state/doze-standby),
[notification permission](https://developer.android.com/develop/ui/compose/notifications/notification-permission)
and [system settings intents](https://developer.android.com/reference/android/provider/Settings).
An optimized battery setting alone does not establish a block. Hiding a
notification does not establish that the service stopped.

Chromium, freshly built Comic, 320 and 390 px. `TestAndroidComicRendered`
checks restricted, allowed, missing status, permission and category changes
on return, no-dot access and unavailable App info. `TestNotificationChangesRendered`
checks pending, duplicate, stale, Stop and refused changes. Simulated
Android visibility and service callbacks after denial keep the reason
visible. Restoring permission clears the warning without enabling the
service. A failed start remains visible after a stopped callback and
clears on retry. On Android 16 emulator `an14test` at `16e8ef34`, denying
notification permission left the switch off and the refusal visible
through Home and return. Activity logs confirmed pause and resume.
In `notifychoices`,
64 shortcut and switch actions at normal and 10× history, normal and held
callbacks, gave local feedback within 31 ms. Simulated results took up to
1,139 ms. A refusal initially appeared below the fold at 320 px. The error
now sits next to the switch.

**Locked delivery before the lifecycle correction.** Android 16 emulator an14test, a unique debug fixture,
AC at 100%, idle state ACTIVE. A disposable local TLS Hub and peer sent
signed, encrypted messages to the real Android app over a reversed port.
After Home and verified Swipe lock, copied the fixture SQLite database
and WAL, checked SQLite integrity and matched inbox IDs and bodies to the
sender before unlock or reopen. Checked the service and active OS notification
records separately. No inference about a visible banner.

* At v0.11.47, background and locked sends reached storage in their send
  second. Removing the route and closing relay sockets left the next send
  in custody and absent on the phone. It arrived on reconnect while still
  locked, three seconds after sending.
* With the new settings, hiding just Background connection left the service
  foreground and a matching chat notification. Blocking just Chat activity
  left the service foreground with no matching chat notification. In both
  five-second locked checks the message was stored in its send second.
  Both category choices were restored.
* With Allow background usage off, the panel warned on return and Android
  demoted the service. The first locked send still arrived. By 69 seconds
  the service was gone. A send during disconnection and another after route
  restoration stayed absent through unlock. Both appeared in the second
  the app reopened, 38 and 20 seconds after sending, respectively.
* Restoring Allow background usage via App info cleared the warning on
  return. Battery optimization stayed on.
  Over 87 seconds locked, the foreground service stayed up. The first
  message was present by 5.6 seconds. At 66 seconds the same disconnect
  left the next message in custody and absent from SQLite. Sent at
  17:33:31.910 UTC, route restored at 17:33:35.413, phone receipt timestamp
  17:33:35 (device clock, whole seconds). The locked snapshot confirmed
  storage by 13.0 seconds after send and 9.5 seconds after restoration.
  A further send at 81 seconds was present by 87.4 seconds.

These checks cover a local relay interruption. Physical phones, mobile
network handover, prolonged idle, Doze and manufacturer-specific power
management remain unverified. Those measurements precede the corrective
changes below.

**Corrective changes.** The existing [first consent rule](revival/NOTIFY.md)
and [user-started service](plans/NATIVE_ANDROID.md#lifecycle-and-security)
still apply. A saved Off or notification Stop wins. AgentNet requires app
notification permission for a new opt-in. The Chat activity category only
gates alerts. Android itself [requires a foreground notification](https://developer.android.com/develop/ui/compose/notifications/notification-permission)
even though it does not require a notification grant to launch the service.
[Launch and promotion](https://developer.android.com/develop/background-work/services/fgs/launch)
can fail separately. The connection switch shows the saved choice. The
service line follows callbacks through the Android bridge, with no timer.
An active service can still be demoted or lose its network. The notification
Stop action turns the switch off. Android’s [Active apps Stop](https://developer.android.com/develop/background-work/services/fgs/handle-user-stopping)
kills the process without callbacks. On reopening, Android starts with a fresh
service observation and AgentNet uses the saved choice. Sources checked
December 30, 2026.

Five lifecycle JVM tests and the Node bridge test passed. Android test
sources compiled. Fresh Comic passed at 320 and 390 px in Chromium,
including connection opt-in with Chat activity blocked, a later service
failure and foreground Stop signals. The source notification fixture
showed the pending switch within 30 ms with the callback held. Chromium
`notifychoices` ran 72 synthetic connection, retry and shortcut actions at
390 and 1440 px, 1× and 10× history with normal and held replies. Local
feedback took at most 3.4 ms, with final results visible by 1,120 ms.
These tests simulate Android callbacks.

**Corrected Android 16 emulator check.** On December 30, a disposable debug
build of `2b7635f2` with fresh Comic and core ran on API 36, AC power at
100%, battery optimization enabled. The ten synthetic DMs eventually
matched sender envelope IDs and bodies in integrity-checked SQLite/WAL
snapshots. Times below are host bounds to the matching snapshot.

* Denying app permission kept the service off. With permission granted
  and Chat activity muted, enabling the switch started the service. A
  locked message was present within 4.4 seconds. Notification Stop removed
  the service, saved Off and updated the open panel. Enabling alerts did
  not undo Stop. With just Background connection notifications hidden,
  the service stayed foreground and a locked DM arrived within 4.3 seconds.
* Restricting background usage displayed a warning on return. The service
  lost foreground status by four seconds and disappeared by 72 seconds.
  During 88.7 seconds locked, an early message arrived. Two later messages
  remained in custody and absent through unlock, then appeared within
  2.9 seconds of reopening.
* Allowing background usage cleared the warning. In 88.8 seconds locked,
  the service stayed foreground. After 68 seconds the fixture interrupted
  its local relay route. A message initially absent in storage arrived
  within 7.3 seconds of restoring that route, 9.6 seconds after send.
  A later message also arrived before unlock.
* With forced deep idle confirmed and the screen locked, a DM was present
  within 10.4 seconds. The test used a reversed local port. It does not
  establish real network delivery in natural Doze, during a network
  handover or on a physical phone. The emulator settings were restored.

**Repeat the checks**

* With the debug core AAR built, run
  `./gradlew --max-workers=1 :app:testDebugUnitTest --tests '*ConnectionLifecycleTest' :app:compileDebugAndroidTestKotlin`
  in `mobile/android`. The unit tests inject refused launches and promotions,
  delayed starts, Stop and restart. Compiling instrumentation is only a build
  check. Run `node internal/ui/static/android_host_test.mjs` from the root.
  With freshly built Comic, web dependencies and the Chromium environment
  from [TESTING.md](TESTING.md), run
  `go test -p 1 -count=1 ./internal/ui -run '^Test(AndroidComicRendered|NotificationChangesRendered)$'`.
  For the latency run, set both `AGENTNET_LATENCY_SUITES` and
  `AGENTNET_LATENCY_WRITE_SUITES` to `notifychoices`, then run
  `TestUIResponsivenessRendered` at `AGENTNET_LATENCY_HISTORY_SCALE` 1 and
  10 with default viewport and with `AGENTNET_LATENCY_VIEWPORTS=390x844`
  and `AGENTNET_LATENCY_HOST_PLATFORM=android` together.
* Use only a fresh emulator fixture with a unique `-PagentnetFixtureRun`
  suffix and a fresh local directory for each Hub and peer. Start
  `agentnet hub serve --data "$hub" --listen "127.0.0.1:$port" --public-url "https://127.0.0.1:$port"`
  and reverse that unused TCP port to the same emulator port. Keep the
  default pinned TLS. Use the bootstrap invite to join the synthetic
  sender with `agentnet --home "$peer" join --agent sender`, supplying
  the code privately. Create the sender person and use
  `agentnet --home "$peer" admin invite --raw phone` to enroll the fixture
  through the app. Keep invites and homes private. Verify the two people
  and a control DM. The offline presentation fixture cannot test delivery.
* Allow app notifications and background usage. Turn the connection off,
  block only Chat activity in Android, then turn the connection on. Verify
  service start and the unchanged category. Return from the shade after
  tapping the notification’s Stop while Connection is visible. Verify Off
  without navigating or reloading. Re-enable, then repeat locked sends
  separately with each category blocked, restoring each choice afterwards.
  Check the app-wide denial case separately with the switch initially off.
* Record Android version, power, idle state, restriction and service
  foreground flag. Press Home, lock and verify keyguard. Use
  `agentnet --home "$peer" dm send "$dm" "$marker"` with a different
  synthetic marker each time. Record send time and the sender’s outbox
  envelope ID for the fixture recipient. Before unlocking or opening,
  snapshot only the fixture’s `no_backup/agentnet/agent.db` and its
  `-wal` if present into a new private directory using debug `run-as`.
  Copy during a quiet interval, retry if either file changed during the
  copy, and require `PRAGMA integrity_check` to return `ok`. Compare
  `SELECT id,body,received_at FROM inbox WHERE id=?` with the exact
  sender ID and marker. Record capture time separately from the device
  timestamp. Record service and notification observations separately.
* Repeat with Allow background usage first off and then on, leaving
  optimization unchanged. Check the warning after each return. For each
  run keep the screen locked at least 87 seconds. Check an early send,
  then around 66 seconds remove only that reverse route and close existing
  connections by restarting the disposable Hub on its same data and port.
  Send again with the Hub up, verify custody and absence on the device,
  restore the route and timestamp restoration. Snapshot again while locked,
  send another marker around 81 seconds and snapshot before unlock, after
  unlock and after reopen. Report absence at each checkpoint and separate
  elapsed times from send and restoration. Restore original emulator
  settings and remove only the disposable fixture, route and private files.

## Retrying an invitation lookup and closing audio, December 29, 2026

In Bring someone in, Try again replaces the previous error with the pending
message before the chat or history lookup starts. The invitation stays
disabled until the history check succeeds. `TestInviteOpenRendered` checks
both retries. `invitechoices.retry-history` measures the pending state.

`TestFileChipTextPreviewRendered` holds the media preparation step after the
file arrives. Closing audio restores Play immediately. A late answer cannot
start playback or replace a newer attempt, even if both await the same result.
The Linux desktop `filechoices` check measures frames through first decode.

## Time, marks and controls of a message, December 26, 2026

Owner: the marks were gone, the time showed only on hover, and the bar of
actions looked like an afterthought; "telegram style (reveals on hover), but it
reveals slack-style options? a few emojis and other options." Telegram Desktop
(`ee5819b`: time and mark inside the bubble, the reaction button on its corner,
the picture beside a run) is the model for the row; the row that opens carries
Slack's choices. DECISIONS.md, December 26, says what each mark means.

| Control or state | Immediate local feedback | Confirmed / failed | Check |
| --- | --- | --- | --- |
| Time and mark | Always visible; a clock from the moment of Send | One check: the server has it. Two: everyone counted has it. Not sent: "!" and Retry. Unknown: no mark, explained in Details | `message_layout_rendered.cjs`, `theme_audit.js` (exactly one visible time on every message) |
| Mark of a message sent on another own device | As that device knew it | Follows by encrypted own-device sync, both ways between computer and browser | `deliverysync_test.go`, `TestBrowserOwnSyncReceipts`, `TestDeliveryVectorsMatch` |
| Corner button (MEL-966) | One round button on hover or focus. Hover it for 👍 ❤️ 😂, all emoji, Reply, "…" across the bottom edge, anchored to the opposite edge on short messages | The reaction shows at once and reverts with a reason if refused | `interaction_rendered.cjs`, `message_layout_rendered.cjs` |
| Corner button where reacting is not allowed | It is "…" itself | as the menu | `group_guest_controls_rendered.cjs` |
| "…" Quote and Reply | The selected words, as right-click | Shown in the message box | `message_layout_rendered.cjs` |
| "…" Save to Google Drive | Opens the dialog | as before | `review_unread_rendered.cjs`, `comic_setup_parity_check.cjs` |
| Picture, album, video | Fills the bubble; without words, no bubble and the time on its corner | A picture that cannot be drawn returns to an ordinary file in a bubble | `message_images_rendered.cjs` |

The approved order applies on both sides. `TestMessageLayoutRendered` seeds
➕ as the most used reaction and checks the actual glyphs and left-to-right
button positions, the bottom edge, hit targets, short and long messages,
own messages and the full right-click menu. Light and dark Office and Comic
run by default. Set `AGENTNET_THEME_SKINS=pulp=DIR` for the rebuilt Pulp overlay.

**Delete confirmation (MEL-975).** Reuses the existing Telegram Web A
`f67a408` optimistic delete and failure restore described below. AgentNet
caps the Markdown preview, lets only the explanation scroll and keeps
the title and both actions visible. `TestMessageControlsRendered` uses
300 list items and a long code line at 1100×280 and 320×320. Keep it closes
without a write. Delete projects the pending change before a held refusal
restores the message. Same skin selection as the layout check.

Touch keeps its press-and-hold sheet with the same actions. A physical phone
was not checked.

## Who may use an agent, December 24, 2026

A coworker could use the owner's agents without the owner's say (DECISIONS.md,
December 24). The owner's controls and the asker's view now are:

| Control or state | Immediate local feedback | Confirmed / failed | Check |
| --- | --- | --- | --- |
| Allow once, Decline in Requests | The row leaves on press | Runs once, or not at all; a text edited after it was shown is refused and shown again | `agent_engine_check.mjs`, `agentpermission_test.go` |
| Who can use it, in the invite sheet | Selection changes | Offered only for your own agent; another person's says its owner decides | `mel938_invite_rendered.cjs`, `comic_group_parity_check.cjs`, `group_agents_p6_rendered.cjs` |
| Request waiting for the agent's person, or for earlier work | States it in plain words | Changes when allowed, declined or started | `group_pending_rendered.cjs` |

The case itself was replayed with three separate programs and a local relay: a
newly joined person invites the owner's agent, the owner accepts the invite,
the question waits and nothing runs; once allowed, questions from two people's
chats start in the same second. Requests was looked at in Office at 1502x910
dark and 390x844 light, in Chromium.

## Sending on the first visit after joining in a browser, December 23, 2026

A person who had just joined in a browser could read but not send: "The
selected workspace identity changed. Your draft was kept." The page opened
before the server had stated its realm, and learning it looked like another
workspace. A reload cleared it. A realm learned later now never refuses Send,
and a send saved before it was known is still recovered after a reload; a
changed or missing one still refuses. Opening waits for no server.

Check: `cancel_send_draft_check.mjs` (browser Send with a learned, changed and
missing realm; the learned case refused before the fix) and
`send-journal.test.mjs` (recovery across the reload that learns the realm) and
`device_bootstrap_check.mjs` (a silent server does not hold the first open). A
real first join on Windows was not repeated by hand.

## Touch-hold message actions and native text selection

Comic and Office use the existing Telegram Web A gesture recorded under
MEL-900 (revision `f67a40879a7d78c2683ec5a296cf55bc22417d56`).
The recognized touch hold opens the existing sheet after 200 ms. It checks
for a quote that was already selected before the press and suppresses new
native selection in the pressed bubble while the sheet is open. A late
native context-menu event cannot reopen the sheet or pick a word from that
same hold. Link holds and the active edit field keep their own gestures.

`TestMessageLayoutRendered` holds over actual prose with trusted Chromium
touch input past the native hold threshold in Comic and Office, in DMs and
groups at 390 px. It checks one sheet, Copy text, no Quote and no selected
text while held and after release. Closing the sheet restores selection.
The same suite confirms that an existing selected range can still be quoted
from desktop message actions. Chromium phone-width checks and the Android 16
WebView emulator (Comic and dark Pulp) showed one sheet with Copy text and no
stray Quote or visible handles on both the baseline and candidate. Neither
setup reproduced the original handles. On those builds, long-press and
double-tap alone did not establish a touch-only route to an intentional
quote. MEL-905 adds tap → hold and drag, with **Select text** as a fallback. The reporting phone remains unverified.

## Editing or deleting your guest message in a DM

The existing message menu and inline editor from MEL-811 apply to an accepted
human guest's own message, including messages with a person mention. The menu
reuses the existing Slack-style Edit and Delete actions and their shared
pending, confirm and recovery flows. Only the original signing guest device
gets those actions while its captured participation is active. Copies use the
original author and captured scopes, dropping scopes that have ended. File
revisions require the exact recipient device to have been in the original
fanout and use the existing stale-edit and kept-file checks.

| Control or state | Focused evidence |
| --- | --- |
| Edit and Delete menu eligibility, edited text and deleted state | `TestGuestMessageControlsInADM` and `TestBrowserRoomReceiverEngine` check the author and both DM members through their message projections. |
| Changed key or author, wider audience, ended guest, asserted replica | `TestRoomEditsInADM`, `TestGuestMessageControlsInADM` and the browser receiver fixture verify refusal. |
| Text edit preserves files, stale file edit refused, explicit removal propagates | `TestGuestMessageControlsInADM`; browser fixture also sends an explicit file revision to the original recipient devices. |

A rendered Comic fixture used a synthetic guest message from the browser
engine at 390 px and 1440 px in light and dark. All four runs showed Edit and
Delete, immediate feedback during held writes, restoration after rejected
writes, and confirmation on retry. The phone long-press preview and editor
displayed the person mention by name. Editing outside it preserved the exact
encoded target on Save and retry. The renderer used simulated write outcomes.
Guest editing on a physical phone remains unverified.

## Guest actions and visit status

React requires a current conversation member device. The accepting guest
device keeps Edit and Delete on eligible original messages. A linked guest
reader gets neither write control. `TestGuestMessageControlsInADM` checks
guest and member controls. `TestLiveGuestChatOnLinkedDevice` checks the linked
reader and the active-to-dismissed list state. Guest list labels use the
visit state. A member's dismissal is shown as removal, and leaving remains
a separate event. A live synthetic fixture rendered the accepting desktop
at 1280 px and linked reader at 390 px in Comic and Office. All four runs
showed Copy text without React in the active guest DM and showed the ended
subtitle and the member’s removal in the list after dismissal.

The frozen group panel describes the last member list this installation
verified. Linked guest readers display that retained list, so the note
remains applicable.

## Topic clock for active work

Main and named topics show a work clock for acknowledged queue or running
states. Requests awaiting a decision remain pending without a work clock.
An unanswered request without confirmed execution remains unconfirmed.

`TestMainTopicHistoricalDecisionAndActiveWork`, the shared topic vectors,
and the browser topic engine fixture cover historical and current requests
awaiting decisions, unconfirmed work, and acknowledged queue and running
states. This evidence covers state projection.

## Mentions while editing, December 30, 2026 (MEL-976)

Telegram Desktop `5ff61571` [refreshes autocomplete while editing](https://github.com/telegramdesktop/tdesktop/blob/5ff615713d2178b8458e201778d23d7abe78db9b/Telegram/SourceFiles/history/history_widget.cpp#L4193-L4196)
and [keeps the edit draft separate](https://github.com/telegramdesktop/tdesktop/blob/5ff615713d2178b8458e201778d23d7abe78db9b/Telegram/SourceFiles/history/history_widget.cpp#L10237-L10276).
Comic and Office keep the existing inline editor and use the composer's
listbox, query matching and exact references against the edited message's
topic. Only the edit field offers mentions while it is open. Agent options
say **Link** and the editor explains that the mention starts no work.

| Control or state | Evidence in `TestEditMentionsRendered` |
| --- | --- |
| Type @, click or tap @, physical Ctrl+2 or Cmd+2 | Filter, replace a selection, move with arrows, pick with Tab, Enter or tap. IME, AltGr and Shift are left alone. Escape dismisses the list before canceling the edit. |
| Pointer input with the edit list open | Save and Cancel work on the first click above newer messages and on the first tap at the bottom. Pressing the header keeps text focus. Dragging the desktop scrollbar scrolls the list. Moving focus to the separate composer dismisses the list. |
| Live roster and scope | A dismissed agent disappears from the open list. An exact topic invitation wins over the whole chat. Other topics, unavailable agents and the guest's own participation stay out. |
| Cancel, Save, refusal and explicit retry | The bottom @ button stays disabled during edits. The other draft survives. Only the exact edit is posted, with its revision, quote, sticker, old mention and new person, guest and agent links. Pending appears during a held write. A refusal retains the links and note for retry. |

Linux Chromium 159 ran eight source cases with synthetic hosts, each skin
at 1440 and 390 px with a 100-message DM or a 1,000-message group topic.
Cases include a guest DM and an existing question in My agents. The upper
bound to a presentation opportunity for the button, typing @, picking an
agent and pending Save was 97 ms. Touch cases emulate the Android host.
Native Android WebView, physical keyboards and live sync remain unverified.

`TestOrdinaryMentionAgentReaction` also delivered an ordinary edited link
to an active agent's test host. No request, correction job or stub run
appeared. Existing request edits still follow MEL-894 for the original
agent (`TestEditQueuedRequestUsesNewestSignedTextOnce`,
`TestEditRemoteGroupRequestSteersOrFollowsUp`, `TestEditFollowsUpCompletedRequest`).

## Editing a message at every stage of sending, December 23, 2026

Owner: "I should be able to edit message at ANY stage." Since December 16
(MEL-913) an open editor refused Save, saying the message had changed, when the
message only went out: the version compared included the send queue's
revision, which every attempt, hold and Retry also moves. The behavior is that
of the December 11-12 entry below (Telegram, tdesktop); only the comparison
changed. An editor and its draft now follow what the message says
(`contentVersion`), in Comic and Office on every platform. Classic keeps its
own, unaffected check.

| Control or state | Immediate local feedback | Confirmed / failed | Check |
| --- | --- | --- | --- |
| Editor open while the message is attempted, held, retried and stored | Draft and Save stay | Save goes to the stored message with its revision | `early-actions.test.mjs`, step 13 of `TestEditAttachmentsRendered` (Comic and Office, 1440 and 390 px, Chromium) |
| Message edited, deleted or its files changed elsewhere meanwhile | The editor warns and keeps the draft | Reload latest | the same |

A file replaced from another window of the same device by one of the same name
and exact size, while the message is still unsent, is not noticed. Native
WebViews and physical devices were not checked by hand.

## Smaller video in the Linux app, December 23, 2026

The owner pressed "Smaller video" on a 2.7 MB clip in the v0.11.36 Linux app:
"Preparing on this device…" stood still and the window turned grey. The page
process had aborted. Ubuntu 22.04's WebKitGTK 2.50.4, which the AppImage
bundles, releases a GLib slice with `free()` in `AudioData.copyTo()` (fixed
upstream in WebKit bug 329665, October 31, 2026); with GLib before 2.76 that
corrupts the heap. It needs a clip whose sound is copied without conversion:
one sound channel, or a first block that is trimmed, as in his clip. An
ordinary stereo ffmpeg clip never does that, so the earlier checks passed.

`linux::configure_media` now sets `G_SLICE=always-malloc` for the page. In the
packaged v0.11.36, his clip died in 4 of 4 runs without it and finished in 4 of
4 with it. A second abort, when preparing was the first media use on a page
(3 of 3), is gone since a media element starts GStreamer first (3 of 3).

A result is used only when it is at least 20% smaller. The target rate now
stays at 70% of the source's, and a clip that cannot get there at usable
quality keeps its original at once, before any codec starts. The old fixed 2.5
Mbit/s could make a small clip larger and then throw the work away.

`scripts/test-appimage-media.py` runs the real packaged app on every Linux
build: prepare first, then preview, then play to the end, in one living page.
It fails on v0.11.36. Not covered: a real GPU session and audible output.

The same run checks the clock. The Linux app's bundled ICU had time zones from
2021, so a computer set to Europe/Kyiv, America/Ciudad_Juarez or
America/Coyhaique showed every time in UTC, and a time picked for a scheduled
message or reminder was read as UTC. It now carries current zone data
(`desktop/src-tauri/icu-zones/`); the computer's own setting picks the zone. With
the shipped app the check gives "UTC 12 12 12 07 21" and fails.

The rate rule follows Telegram for Android (`MediaController.makeVideoBitrate`,
DrKLO/Telegram 4a0740dc): the target is a share of the original's rate, under a
cap. The 70% share and the early refusal are AgentNet's.

### Videos from phones

An Android phone's clip (AV1 and AAC, fragmented, brands iso6, av01, dash) was
offered only as a file on every platform: `sniffVideo` knew six brands. It now
reads the file's index and accepts any MP4-family file that lists a picture
track, leaving the codec to the player. HEIC and AVIF pictures and M4A sound
are still refused (`video_container_check.mjs`). In the packaged Linux app that
clip is recognised, makes its still picture, and plays all 14.9 s; no other
decoder or conversion was needed. The packaged check also plays H.264, HEVC and
AV1, each whole and fragmented, and VP9 to their ends.

## The page stays still, December 22, 2026 (v0.11.36)

The owner opened Settings → Appearance in the v0.11.35 desktop app and half
the window was blank. The panel's hidden file inputs are absolutely
positioned, and the pane that scrolls them had no position, so they hung from
the page and made it taller than the window. Focusing one scrolled the whole
app up. Reproduced in WebKitGTK at the owner's 1252×758: v0.11.35 scrolled
552 px and now 0. v0.11.34 has the same code, so this is older than v0.11.35.
Every scrolling pane of the kit now holds what is in it (`styles.css`).

`TestPageFixedRendered` opens every main tab and Settings section in Comic
and Office, in desktop and phone sizes, focuses every control, and requires
that nothing outside the panes can scroll. It failed on the old build. It also
requires both Import buttons to look alike: the desktop app's own folder
button was painted as a red warning, like Remove.

✔ ✖ ➕ ➖ ➗ and the other one-colour marks were black on dark themes on Linux.
They now take the text colour. No earlier check opened this page in the
desktop shape and looked at it; the automatic checks measured time and
behaviour, not this.

## First emoji on Windows, December 22, 2026

`TestMessagePopupsImmediateRendered` failed once on Windows at `15d861b2`:
the first reaction popup missed its 500 ms limit. The test did not print
the time; a failure now does. The first Chromium start on a fresh runner resolves
the system's emoji font on the main thread. Later starts on the same runner
opened the popup in 31 to 61 ms. The first popup on four fresh Windows
runners per row at 1440 px:

| Emoji font | First popup, ms |
| --- | --- |
| [None of ours, as the fixture was](https://github.com/misunders2d/agentnet/actions/runs/51057032430) | 242, 272, 301, 579 |
| [None of ours, second run](https://github.com/misunders2d/agentnet/actions/runs/51059608897) | 236, 269, 271, 800 |
| [System font measured at page start](https://github.com/misunders2d/agentnet/actions/runs/51057032430) | 99, 112, 125, 165 |
| [Ours, requested by the first emoji](https://github.com/misunders2d/agentnet/actions/runs/51059608897) | 200, 242, 247, 284 |
| [Ours, requested as the page opens](https://github.com/misunders2d/agentnet/actions/runs/51059608897) | 15, 24, 25, 25 |

Measuring the system font at page start also held the page for 222 to
749 ms, so it only moved the wait. Comic and Office now request their own
font as they open: always in installed apps, and in browsers on Windows.
Other browsers still fetch the 479 kB file with the first emoji. The
fixture now serves the app's fonts, calls the same function and waits for
the font before it opens a popup. The 500 ms limit is unchanged.

A popup opened before the font has loaded, or in a skin without one, can
still wait for the system's font: up to 800 ms in these runs, once after a
restart. That is inside the 1,100 ms release bound, and no test covers it.
No physical Windows computer was measured.

## First chat after a start on macOS WebKit, December 22, 2026

The 10x macOS run of `d8d42def` failed once: at 390 px the first chat
opened in 1,191 ms. Four stack samples on the arm64 runner put 374 to
621 ms of the long frame in WebKit waiting for the GPU
(`CA::OGL::MetalContext::flush`), not in script or layout. The runner's GPU
is virtual. An Intel runner took 302 / 663 ms at 390 px and 482 / 637 ms at
1,440 px, and no physical Mac was measured. v0.11.34 has the same frame.

Two animations caused it: the pane sliding in, and the pulse on each
placeholder bubble. A chat that is still loading now appears in place, and
the placeholders pulse only after 500 ms. Loaded chats, Back, tabs and
topics move as before. The fixture and the 1,100 ms bound are unchanged.

`messageactions.open` in Playwright WebKit 26.6, 1x history, eight runs
each, interleaved, time until the chat is painted (median / maximum ms):

| Runner | Width | Before | Pulse delayed | Pulse delayed, no slide |
| --- | --- | --- | --- | --- |
| [macos-15](https://github.com/misunders2d/agentnet/actions/runs/51046914410) | 390 | 660 / 896 | 542 / 760 | 115 / 130 |
| [macos-15](https://github.com/misunders2d/agentnet/actions/runs/51046914410) | 1440 | 960 / 1,177 | 904 / 1,110 | 570 / 837 |
| [macos-26](https://github.com/misunders2d/agentnet/actions/runs/51046908620) | 390 | 876 / 1,263 | 159 / 219 | 148 / 180 |
| [macos-26](https://github.com/misunders2d/agentnet/actions/runs/51046908620) | 1440 | 1,176 / 1,316 | 618 / 1,111 | 514 / 575 |

These runs overrode the CSS in the fixture. `topics_ui_check.cjs` checks
that a chat with a 700 ms load does not slide and never shows a blank frame,
and that a loaded chat does slide. `conversation_links_rendered.cjs` checks
that a loaded chat opened by an exact link, which is checked first, appears
in place too.

## Opening emoji and navigating past a long chat, December 21, 2026

Closing the 4,000-message log in the Linux app still took 1,109 ms in
[one run](https://github.com/misunders2d/agentnet/actions/runs/50894882615)
and 767 ms in [another](https://github.com/misunders2d/agentnet/actions/runs/50896825762).
The existing Telegram Desktop `5ff61571` paging and return behavior below
stays intact. Plain sender names, single paragraphs and times without a
delivery indicator now use one element each. The history test checks the
quote boundary, time and outgoing delivery label as well as the exit time.

In an isolated Linux Tauri WebKitGTK shell at 1,200 px, the same 4,000
synthetic messages used 44,003 elements instead of 52,004. Exit took 666 ms
before and 551 and 570 ms after. All 61 actions passed. In a separate probe
holding the pane's cleanup timer, the retained chat returned in 978 ms
with the same first visible message, 152,303 px scroll offset and draft.
After cleanup, opening again mounts the normal recent window.

MEL-951 and MEL-953 keep the Telegram picker flows described below.
The Favorite button used a descendant selector that made WebKit check
thousands of unrelated messages on a focus change. Even with the picker
closed, disabling that rule took a measured focus move from 209 to 1 ms.
In the [10× run](https://github.com/misunders2d/agentnet/actions/runs/50880545520)
WebKitGTK took 1,279 ms to leave the chat and the browser history test
timed out. Each tile now sets a scale for its own star on hover or focus.
The star stays in the keyboard order of the active tile on fine pointers.
Changing its display instead lost focus between the two buttons in WebKit.

On Linux Playwright WebKit, `TestMediaFavoriteWebKitRendered` got body
focus instead of Favorite on the old bundle. Tab, Space, Enter and leaving
the tile passed twice in both rebuilt skins, with 24–30 ms to toggle.
The same path runs in the Chromium picker test. At 1440 and 390 px, the
4,000-message WebKit history check kept all 50 Earlier presses and the
scroll and order checks. The slowest local feedback across 122 actions
was 274 ms. These are local synthetic browser measurements.

In [Windows Firefox](https://github.com/misunders2d/agentnet/actions/runs/50886240478)
the first emoji picker opened in 47 ms in the normal pass and 1,770 ms
in the held pass. Dispatch itself took 1,753 ms with no API call.
In [five fresh launches with font logging](https://github.com/misunders2d/agentnet/actions/runs/50891861013)
the three slow dispatches took 4,479, 1,587 and 1,024 ms. In each one
Firefox first resolved Segoe UI Emoji during that delay. The same
Windows Firefox startup path used for Tahoma now measures one glyph in
the system emoji family. It requests no additional web font.
In [five more launches](https://github.com/misunders2d/agentnet/actions/runs/50893641181)
the first open took 42–46 ms at 1440 px. Measuring the glyph took
2–5 ms four times and 227 ms once. Total mount call times were
19–276 ms. These measure the mount call, not a full page load.

## Picker focus, short categories and reduced motion, December 21, 2026

MEL-951 and MEL-953 reuse the Telegram Desktop tab and section flows
described below. On a device that can show only a few flags, the last
heading can stop below the top of the grid. As in the sticker picker,
the selected category stays active there. With 45 flags in the fixture,
`TestEmojiPickerLayoutRendered` used to switch back to Symbols. It now
keeps Flags selected and returns to Frequently used on request. The
Windows runner showed just 11 flags. At the bottom, two headings left
room for 14 whole rows. The test checks 15 whole rows in People, then
checks that Flags stays selected and the first supported flag is fully
visible, including with an 11-flag fixture.

`TestComposerMediaPickerRendered` also exercises a browser that leaves
focus behind on a pointer press. Enabling KLIPY moves focus to the search
field with a fine pointer and the active tab on touch. The mock provider
still holds its response during the check. Both regressions reproduced
in Linux Chromium and passed after the fixes in Comic and Office.

The media check previously required an image element. Both Android
emulator runs drew a still on a canvas for reduced motion. The fixture
now checks the decoded source drawn there, the smaller JPEG and the
restored original's hash. Linux Chromium passed at 1440, 390 and 320 px
with normal and tenfold history, with reduced motion at 320 px. The
synthetic photo selection showed a decoded preview in 15–20 ms.

## Corrections during a native run, December 21, 2026

The correction still targets the exact running attempt (MEL-825 below).
It now reuses the warm session's indexed reads from MEL-939. It checks
messages since the original prompt, edits and deletions of older messages,
new admissions, grants and deferred files, including the request's own.
The native acknowledgement alone advances the delivery record. A stale
binding or history position falls back to full selection. The final
permission and attempt checks still run after staging.

On Linux, `TestUncappedAgentContextOver300Messages/native_followup` caught
four whole-room queries per correction at `4eb823e5` and zero after the
change. `TestNativeRequestFollowupExactAdmission` checks the physical and
logical ID indexes during the claim. The cursor tests cover edits to old
and new messages, deletion, late files and a refused handover. The final
follow-up case passed 18 times on Linux and seven times under the race
detector (four local, three on an isolated Colab runtime). An earlier
two-CPU Colab run sharing the machine with another test timed out twice
in group setup and once during the final authority check.

The Windows timeout showed a waiting correction. The Linux stress trace
caught a later delay during context selection. The fixture now captures
the live worker at the original three-second deadline. Neither test
measures phone delivery.

## Group guest invitations, December 21, 2026

Kept the queued invitation flow documented below under “Invitations return
before recipient delivery”. The Go sender now follows the browser's
`sendExternal` at `b5665abe` for the invited device. It queues the signed
invitation first, then the public proof and group context. Previously both
could reach the guest before it had the invitation required to accept them.
Existing members still get their context first. Delivery can still arrive
out of order, so verification and retry stay in place.

`TestRoomGroupQueuedVisitorInviteStoresEachEvent` and
`TestConversationResourcesNewMember` caught the old queue order for agent
and human guests. All 17 focused Linux tests passed, including reversed
delivery, cancellation, restart and blocked relay tests. On two Colab CPUs,
both resource cases passed eight times each in parallel without the race
detector and once each in isolation with it. The fixture now waits for the
guest's signed capability instead of updating four profiles. These runs did
not measure Windows latency or change the 15-second invitation deadline.

## GIFs, stickers and the shared picker, December 21, 2026

MEL-951. Inspected Telegram Desktop `b85b8f67`, notably
`chat_helpers/tabbed_selector.cpp` (the three tabs),
`stickers_list_widget.cpp` (favorites, recent choices and named packs)
and `gifs_list_widget.cpp` (saved mosaic, canceling stale searches and
requesting the next page). Telegram's [GIF API](https://core.telegram.org/api/gifs)
uses silent video too. Here the online GIF tab uses actual KLIPY clips,
including animated WebP renditions. Animated emoji belong to sticker
packs. No Telegram account, bot or Telegram media is bundled.

- The local pack contains 48 stickers. Its manifest and licenses are in
  `internal/ui/web/media-pack/`. The picker keeps at most 48 favorite IDs
  and eight recent IDs per workspace and device. An empty ordinary chat
  shows a pending send on selection, using the existing Web A `f67a408`
  local change and reconciliation flow. A caption, reply, files, agent
  target or new topic keeps the choice in the draft for explicit Send.
- A relay starts with online content off. `TestKlipyRelayMember` and
  `TestTypingHooksPendingStreamAndSignalAdmission` check what an ordinary
  enrolled member receives on connection and loses on disconnect, and
  the pending admission boundary. Only the device talks to KLIPY.
  Online messages carry a reference in the encrypted text. Since December 23
  a reference shows its clip without a click, as it comes near view (owner
  decision, docs/DECISIONS.md). Files use normal encrypted uploads.
- `TestComposerMediaPickerRendered` (Comic and Office, Chromium desktop and
  touch with reduced motion) covers navigation, focus, an observer held
  back during keyboard selection, offline artwork, favorites, drafts,
  destinations, retries and key removal. The mock provider holds or refuses
  reads and sends. A retry changes to loading immediately. A late answer
  cannot replace a newer draft. Local opens took 46–65 ms and online picks
  to a pending bubble took 64–82 ms on this Linux run. Those times end
  before delivery. `TestAnimatedImageRendered` checks motion, still frames,
  the viewer, disabled autoplay and failure to draw a canvas.
- A separate Chromium test with KLIPY's test service matched 24 IDs in
  each of GIF search, trending GIFs, sticker search and trending stickers.
  The two sampled GIF previews decoded to 23 and 24 frames. This measures
  neither availability of saved IDs over time nor production approval.
  A Linux WebKitGTK fixture selected animated and static local stickers in
  both skins, kept a caption and sent nothing. It also decoded changing
  GIF and WebP pixels. Installed mobile clients and live cross-device
  delivery of online picks remain unverified.

## Retired devices and dismissed agents, December 30, 2026

MEL-963 and MEL-964 reuse the exact message lookup in TDLib `03220f6b`
and local reconciliation in Telegram Web A `f67a408` recorded below.
AgentNet also checks signed membership and the exact agent invitation.

- `TestAgentOtherMemberTaskKeyRetired` checks DM and group questions,
  including an offline group member catching up after removal. Rekeying
  uses a signed replacement roster without transport because the test Hub
  reserves revoked addresses. `TestGroupRetiredTaskKeyBeforeAcceptance` and
  `TestBrowserRoomMembershipHistorical` check the invitation before room
  consent is recorded, the remaining grant, and inert history. A former
  device needs its pinned person and exact signed group admission. An
  unknown device or mismatched admission still holds the invitation.
  `TestGroupRetiredTaskKeyAfterRecovery` and the browser history check
  exercise a group admission through two successive account recoveries.
  A key from the intervening account can explain the original invitation
  only with the matching signed admission. Retired keys cannot exercise
  a grant. Go also checks a current successor’s key against a historical
  invitation without assigning it a historical membership.
- `TestDismissedAgentAwaitingQuestion` and `TestDismissedApprovalRecovery`
  check the host job, review, alerts, topic pending IDs and recovery. The
  DM host reports the exact reason. A dismissed group host cannot publish
  another status, so the asker, linked device and other group members
  settle the old approval from the signed dismissal. The host can also
  show the result of a local job before publishing a status. Accepted,
  started and terminal outcomes remain unchanged.
  `TestTopicGuestInvitesOwnAgent` and `TestBrowserGuestOwnAgent` exercise
  signed human parent ends. An outside DM host cannot send a status.
- `TestBrowserRoomMembershipHistorical` checks Main and named topics for
  sent and replicated questions, including missing group proof.
  `TestBrowserRequestCompletionExactReply` checks later signed statuses.
  `TestDismissedApprovalRendered` runs the dismissal cases in
  `group_guest_controls_rendered.cjs`. It verifies “Not run: the agent left the
  chat” once on live and stale host rows, the incoming host job with or
  without an earlier approval status, the outgoing local job and an
  observer’s copy. A failed job keeps its failure label. Comic and Office
  run at 1280 and 390 CSS pixels in headless Chromium with synthetic data.
  No device run.

## Late turns, ended helpers and chat order, December 21, 2026

MEL-952. A browser device asks the relay for recent messages first, so a
message can reach it before the invitation, consent or end it depends on.
The daemon still replays oldest first.

- **Counterpart:** the inspection recorded for MEL-941 (TDLib `03220f6b`,
  Telegram Desktop `5ff61571`) is reused: signed send time orders messages
  and the chat list follows the newest message's date. Signed participation
  evidence has no Telegram counterpart; that part keeps AgentNet's existing
  held-copy retry and adds no second queue.
- **Late group turns:** a turn that names an assistant whose invitation or
  consent has not come yet now waits as `proof_pending` and is read again when
  evidence arrives. It was refused for good before. A dismissal that comes
  before the consent it follows also waits; before, the group copy was refused
  and the ended assistant could stay active on that device. A consent that the
  person's own computer discloses before the invitation waits too.
- **Open:** an assistant invited, used and ended while the device was away. The
  end always wins, and a live turn read after it is refused, because the relay
  sends no custody order and a turn's date is only its sender's claim. Which of
  those turns show depends on the retry order until the person's own device
  sends its history, which then shows each once. A person with no other device
  does not get that history. The oldest-first daemon has no such gap.
- **Still refused:** output after or dated before a dismissal, a request to an
  ended assistant, another host, another agent, an unlisted person. A new
  invitation of the same assistant revives none of them.
- **Recent:** a chat's place follows its newest shown turn's send time, capped
  at its arrival so a fast sender clock cannot hold a chat on top. Direct and
  group chats sort together. There is no pinned-chat feature to preserve.
- **Reopening:** a new engine over the same store keeps what waits, then, when
  the consent comes, shows each turn once, as an engine that stayed open does.
- **Alerts:** an assistant's host may alert the device only while its verified
  participation is active there. An assistant invited while the app was closed
  therefore sends no push until the app has connected once (from reading the
  sender list and Hub code, not from a delivery test).

| Check | Result |
| --- | --- |
| `TestBrowserNewestFirstParticipation` (group and DM) | passes; the group part fails on `7cc6fbab`, and it fails when any one of the five engine changes is undone |
| `TestBrowserFirstBatchWaitsForRealm`: a reopened page's first stream rows arrive before the relay's version answer names the realm; group turns, reactions, history copies and carriers wait and show once, real refusals stay | passes; fails on `d8d42def` (`group belongs to another realm`) |
| `TestBrowserRecentFollowsSignedSend`, cold reload included | passes; fails on `7cc6fbab` |
| `TestLiveRecentFollowsSignedSend`, `TestChatActivityFollowsSignedSend` | pass |
| `internal/hub` Notify and Push tests, `TestServiceWorker` | pass, synthetic push service |
| Group carrier, history, receive and participation suites on real IndexedDB in Chromium | pass |

In a 390 px Chromium replay with real IndexedDB and synthetic signed
devices, three group turns entered storage in 20, 52 and 40 ms and were
visible in 56, 220 and 114 ms. A delayed older DM entered in 8 ms. Recent
kept the group first through replay and cold reopen. Each turn appeared
once. `TestFirstUnreadTimelineRendered` covers the last row on a short
unread landing.

Not shown by these checks: an iPhone, a locked screen, Apple's push service or
the build the reported phone ran. A push service accepting a push does not
prove that the phone showed it. Copies already refused on a device stay
refused. The reported copies were refused while their messages showed through
history; which check refused them is not known.

### MEL-952 follow-up, December 30

Reused the Telegram Android account recovery flow recorded under MEL-911
(`7606ec2c`) and the TDLib ordering flow above. AgentNet derives the relay's
sender list from verified local membership. Its signed withdrawals, device
pins and per-device sender list are AgentNet-specific.

Two reopens over the same store showed that one frozen or unproved roster
could clear every sender in the group. The browser now uses the existing
participation resolver to check each signed admission separately, including
the reader's verified account recovery. It still requires the current
group head and exact device pins. A local withdrawal removes group-only
senders immediately, preserving independent DMs. Connected roster pins and
freezes refresh preferences too.

- `TestBrowserGroupCarrierEngineMatchesGo` and
  `TestBrowserGroupCarrierRealIndexedDB/carriers` cover reopens, missing
  and stale rosters, pending and mismatched pins, recovered self, a head
  gap, an active outside agent, connected withdrawal and reconnect.
- `TestBrowserNotifyReconnect` holds the sender read and relay response
  separately. A queued change discards an unsent snapshot. A PUT already
  in flight finishes before the next starts. Original and queued callers
  wait for the fresh response, including failure. A missing relay offer
  leaves the revision pending. `TestBrowserEngineNotify` checks DM
  preferences with a local relay.
- Earlier Hub `TestNotify` cases for eligibility, grace, dispatch and
  rechecks and `TestServiceWorker` passed with synthetic delivery.
- First-batch realm, newest-first participation and Recent order checks
  passed. No old refusals were released. These fixtures do not identify the
  cause of the reported missing banner. A locked iPhone still needs separate
  group and DM sends, provider outcomes, presentation times, visible-chat
  suppression and first visible rows across reopen cycles.

## Outbox recovery on Linux, December 21, 2026

Two separate failures at v0.11.34 led to the same loading screen in
Linux WebKitGTK. A held chat read left its loading pane behind Reminders.
An immediate response under a different DM ID could never satisfy the
requested view, even after Retry. A reminder whose original had been deleted
could then show an independent Retry action over that pane. These are
synthetic reproductions. They do not identify a particular user's local data.

The interaction follows the local selection and reconciliation flow of
Telegram Web A `f67a408` and TDLib `03220f6b`'s exact message lookup,
inspected under **Opening a reminder** below. The host's verified recovery
can combine DMs. A stored draft belongs to its original conversation, topic
and agent. It never moves automatically with a returned chat ID.

MEL-965, December 30, 2026. An explicit Drafts open reuses the Telegram
selection and exact lookup flow above. The preview opens locally. A fresh
DMPage response must name both conversations in the person's continuity
family (ChatViewMark or engine.mjs readView), match the listed person, and
retain the topic, reply and agent targets. Only then may an empty composer
receive text and files. The destination is saved and checked before the
earlier copy clears. No send or upload runs. File bytes have the ordinary
draft lifetime in this window.

Retry repeats the selected draft and workspace checks. The verified view
opens directly, without a second navigation read. A failed source clear
opens the restored copy and warns that both drafts remain. Only member DMs
qualify. Activity-only overview updates reuse the lookup. A changed identity
invalidates the label. `merged_drafts_store_check.cjs`, run by
`TestConversationLinkStore`, checks absent peers, rejected roles, exact
reply IDs and outgoing local IDs, agent authors and continuations, ordinary
replies, quoted text, file-only drafts and superseded reads.

`outbox_workflows_rendered.cjs` covers the earlier chat name, opening,
unchanged file bytes, discarded staging handles, conflicting drafts,
Delete draft, Keep it, storage refusal and retry, failed source clear,
changed person, missing peer, activity pushes, wrong group, missing topic,
agent or reply, leaving during a held read and retrying a failed read. Synthetic
Chromium runs used Office dark at 1280 px with native DM fields and Comic
light at 390 px with omitted browser DM kind. They do not exercise a device
or live account recovery.

| Outbox control | Expected result | Regression coverage |
| --- | --- | --- |
| Scheduled, search, history, details, edit and retry | Keep a known list on refresh failure. Distinguish failed and empty reads. Retry the list in place. Keep a captured edit across pushes. | `TestComicOutboxRendered`, `TestOutboxWorkflowsRendered`, `TestSharedScheduleDOM` |
| Scheduled audience review, save, cancel and send now | Show the pending operation on its row. Prevent duplicates. A late audience cannot authorize a different edit. | `TestComposerScheduleDialogs`, `TestSharedScheduleDOM`, Classic `v091-outbox.test.mjs` |
| Drafts, open, return, retry and save file | Show the original draft during a blocked read. A late response cannot take the reader back. Keep another chat's text and files separate. | `TestComicOutboxLanding`, `TestOutboxWorkflowsRendered`, Classic `v091-outbox.test.mjs` |
| Drafts, Open that chat | Offer only an explicitly listed destination. Never preload the old draft into a different composer. | `TestOutboxWorkflowsRendered`, Classic `v091-outbox.test.mjs` |
| Reminders, details, change, done and cancel | Keep pending actions distinct from confirmed changes and allow navigation. | `TestReminderChangesRendered`, Classic `reminder-immediate.test.mjs` |
| Reminders, History, open, retry and dismiss | Confirmed deletions have no link or retry. Blank titles and missing originals do not prove deletion. Return to History on a newly discovered deletion. | `TestReminderTitleExactShownText`, `TestComicOutboxLanding`, `TestOutboxWorkflowsRendered`, Classic `v091-outbox.test.mjs` |

The Linux desktop check used a private copy of the v0.11.34 Tauri shell
with the candidate Comic and Office bundles at 1878 × 1138, an isolated
Wayland session and a synthetic local host. All seven scenarios passed in
each skin. The driver focused the controls and pressed Enter. It recorded
138 trusted activations and 108 timed states, measured through two animation
frames (6–216 ms). Draft previews took 34–56 ms, retry into the editor
98–123 ms and return on a deleted original 49–98 ms. Both native file
downloads matched the original bytes. This exercises the real WebKitGTK
shell without reading a personal workspace or measuring relay delivery.

The Chromium Outbox pass of `TestUIResponsivenessRendered` covered
1440 × 960, 390 × 844 and 320 × 592. All 268 input events matched their
targets. Local visible feedback took 1.2–86.6 ms normally and 1.1–97 ms
with writes held for 1100 ms. The fixture checks the eventual result
separately. This count includes repeated controls and widths. These timings
do not cover physical phones or every other platform.

## Reconnect and local feedback, December 21, 2026

With 6,000 saved messages on the ThinkPad Linux SSD, both send paths
kept live delivery below 1,100 ms. The first run used the unmodified
reconnect test at `cc990956`. The second used a test-only Go overlay at
`88f46962` to enter through the app's durable queue and time its return.
Both used the same client and Hub code, SQLite FULL, the normal encrypted
history pages and a linked client. The receiver had to store each exact
live message. These are local fixture measurements.

| Send path | First useful message | Live messages | Median | p95 | Max | History drained |
| --- | --- | --- | --- | --- | --- | --- |
| SendConv | 406 ms | 82 | 36 ms | 140 ms | 413 ms | 13.146 s |
| QueueSend | 418 ms | 76 | 52 ms | 162 ms | 371 ms | 13.486 s |

The local QueueSend call returned in 9.4 ms at the median, 44.4 ms at
p95 and 276 ms at worst, including the idle samples. A pending bubble
can precede that return. The [Windows transport limit](#mel-942-windows-delivery-during-catch-up-december-21-2026)
applies only to that system's 6,000-row delivery test.

### Short windows and retries

On Windows Firefox, Edit schedule took 1,333 and 1,501 ms in the
[normal](https://github.com/misunders2d/agentnet/actions/runs/50720459205)
and [10×](https://github.com/misunders2d/agentnet/actions/runs/50720462959)
workloads. A [cold profile](https://github.com/misunders2d/agentnet/actions/runs/50724069084)
placed 672 of 690 samples in Firefox's synchronous font lookup.
The [font trace](https://github.com/misunders2d/agentnet/actions/runs/50726912933)
identified Tahoma immediately after the stall in three launches.
Comic and Office now resolve Tahoma with the existing Windows Firefox
monospace lookup at mount. The editor and scheduling behavior are unchanged.

In [six fresh launches](https://github.com/misunders2d/agentnet/actions/runs/50727481541)
with the `bb6bf173` packages, a held write and a 1440 px window, Edit
schedule showed feedback in 27–32 ms. The added lookup took 0–9 ms on
five launches and 115 ms once. The full mount call took 10–126 ms.
These instrumented times cover the call, not the whole page load.
`TestScheduleLiveRendered` verified the edited send across a restart.

At 1024 × 642 the guest explanation started at y=642. A failed
chat open could likewise put the reason below the button. Both now
use the same nearest-edge reveal as the new-chat panel. The setup
wizard gives each step a distinct heading and focuses it before paint.
Back previously left the focused heading 302 px above the 390 px view.
The fixture waits for the heading's focus frame before scrolling to
the next choice, then checks that choice is in view before the timed tap.

The host publishes one agent catalog. Its latest response replaces the
previous status, using the same scoped notices as the default-agent
setting. Previously a successful retry left two failure notices over
the next request. The existing Telegram Web A `f67a408` local change
and reconciliation pattern still requires the host to confirm sharing.

On tagged Chromium at 390, 1024 and 1440 px, normal and 10× history,
normal and delayed responses, 60 setup and publication actions showed
feedback in 0.5–10.5 ms. The 36 guest disclosure and refusal actions
took 0.5–2.9 ms. Results arrived up to 1,354 and 1,859 ms after input
respectively. At 390 and 1440 px the 48 named workspace actions took
0.8–9.2 ms, with confirmation up to 1,170 ms. The new join check
requires the exact name, no early switch and one switch on Go to.

The accumulated 917 tagged Chromium reports contain 23,385 qualified
input observations across 691 candidate definitions, with a maximum
of 257.1 ms. Twenty focus, notification, typing-burst and simulated
sync steps get no trusted input credit. The other 549 of 1,240 static
definitions have no qualifying observation in this measurement.
This count includes component wrappers, disabled and retired paths.
It measures one input method across successive builds. Separate feature
tests, platform runs and skin checks cover other interactions.

## Opening, paging and retrying, December 21, 2026

A slow chat's Try again joined the original stuck read. A guest update
could leave the room sheet over the destination and replace a newer draft.
A refused page of topics could lose its error above the viewport. Loading
more move destinations twice could duplicate them. Share again could say
“Shared” when the agent was saved locally but publication failed.

These flows reuse Telegram Web A `f67a408` for immediate local changes
followed by reconciliation, and TDLib `03220f6b` for loading a specific
history destination. AgentNet keeps the original link and permission checks
on retry. Older responses cannot replace the requested view. A guest
shortcut uses the existing new-chat flow and only seeds an empty draft,
before opening the chat. It sends nothing. The three lists share the same
paged reader. A failed append keeps the rows and retries the same cursor.
The error and retry action appear where the reader asked for more.

Chromium, keyboard and pointer input, 390 and 1440 px, normal and held
responses, synthetic host. In `requestlinks`, `agentmore` and `saverecovery`
at 1× and 10×, retry, publish and forget showed local feedback in
1.4–4.6 ms. Publication took up to 1,354 ms to resolve. In `topicmore`,
`guestupdate` and `settinglinks` at 1×, page and retry feedback took
1.2–6.8 ms, guest shortcut feedback 1.1–17.6 ms and clipboard feedback
0.6–1.7 ms. The held guest request took up to 1,859 ms to resolve.
The clipboard test holds and refuses a synthetic copy, then confirms the
exact text on retry. Selecting an installer, running a terminal command
and copying to an operating system clipboard are outside this test.

## First Play in the Linux AppImage, December 21, 2026

The native `filechoices` test showed Loading within 5 ms on two 10×
runs, then missed the five-second decode check. The extracted build
from `9213d824` reproduced it locally with normal and 10× history.
Playing the same WAV in a separate audio element first moved the wait
to that element. The first media load stalled the WebView.

The [linuxdeploy launcher](https://github.com/linuxdeploy/linuxdeploy-plugin-gstreamer/blob/master/linuxdeploy-plugin-gstreamer.sh)
turns off [GStreamer scanner reuse](https://github.com/GStreamer/gstreamer/blob/1.20/subprojects/gstreamer/gst/gstregistry.c).
Two fresh registries per setting with the packaged GStreamer 1.20.3
needed 243 scanner launches each with the override and one each with
the default. The sorted plugin names, blacklist flags, feature names
and ranks matched exactly across all four runs (244 plugins, 1,687
features, none blacklisted). Initialization took 1,753–2,092 ms and
523–575 ms respectively in the standalone probe.

Only a scanner at the AppImage's own path gets the default back,
before WebKit starts. The app keeps the bundled plugins and the same
media controls. The extracted-shell fixture supplies the launcher
environment and now checks the frame gap through the first decode.
With the new Rust setup run before the same extracted shell, three
fresh profiles showed Play feedback in 3–6 ms and decoded the full
one-second WAV. The longest frame gap was 816 ms. This measures
decoding and UI response with silent test audio, not speaker output.

## Command replacement in short windows, December 21, 2026

In a 1024 × 642 macOS app window, the Replace command button ended at
the bottom edge. A refusal appeared below it, out of sight. Playwright
WebKit reproduced this locally. Confirm now shows “Replacing…” and the
same nearest-edge scroll used for Storage brings a refusal into view.
Only the host response can change the installed command state. This
follows the local pending and retry flow of Telegram Web A `f67a408`.

The `notifychoices` case passed at that size in Chromium, WebKit and
Firefox, normal and 10× history, ordinary and delayed callbacks. In 24
attempts, feedback took 2.6–14 ms. Refusal or success appeared within
1,116 ms including the 1,100 ms hold. Cancel sent no request. These
callbacks never replace an installed command.

## Opening a reminder, December 21, 2026

The original message now selects its conversation at input, using the
same header and exact destination check as Review. Device replies no
longer need a second thread read. The returned thread must contain the
selected message. A browser may identify it by its canonical topic.
Switching between two reminders in that topic keeps one timeline.
Back cancels the pending visit. Automatic retries leave the current
screen alone. This reuses Telegram Web A `f67a408` for local feedback
and TDLib `03220f6b` for resolving a specific message in its history.

In Chromium, 32 real presses from pending reminders and history selected
the chat in 3–12.1 ms, at 320, 360, 390 and 1440 px with normal and
10× history, with and without delayed writes. The exact message and
composer appeared within 1,534 ms including a 1,400 ms simulated read.
`TestComicNotificationLanding` checks Back, repeated taps and browser
thread IDs. `TestComicParityRendered` exercises both reminders in one
agent chat. The notification fixture now mirrors the host's local
dismissal of a notice, without inventing a second sync event.

## Gallery, edit conflicts and Android settings, December 21, 2026

The gallery used to offer Install or Update again after the host stored
the package. It now applies the host's local catalog ID to that card
before refreshing the list. A previous read cannot reverse that result.
Using the skin still requires separate confirmation. Android notification
shortcuts show which settings page is opening and offer manual directions
on refusal. An explicit status check acknowledges the tap while storage
is busy, without repeating the notification preference write. These
follow the pending and reconciliation sequence from Telegram Web A
`f67a408` and reuse the host gallery and Android callbacks.

Chromium with real input, 320, 360, 390 and 1440 px, normal and 10×
history, ordinary and delayed responses. The 224 gallery actions showed
feedback within 16 ms, the 176 edit actions within 19.7 ms and the 256
notification and app actions within 12.8 ms. Simulated final results
took up to 1,211.4 ms. The edit case checks an intervening revision,
reload without losing text, refusal, then cancel without a second write.
`TestNotificationChangesRendered` covers a held status check.
`TestAndroidComicRendered` and `TestSkinGalleryRendered` cover the host
calls and skin selection. Synthetic callbacks do not open OS settings.

## Default agent and working folder, December 21, 2026

Settings used to drop the confirmed folder and wait for another read.
On narrow screens, the restored folder could also land below the screen
after Undo. Settings now uses the complete responder returned by Save,
as the agent setup flow does. A read started before that response cannot
overwrite it. The form brings the chosen folder back into view, retains
the draft on refusal and removes that refusal on successful retry.
This follows Telegram Web A `f67a408` for local feedback and reconciliation.
The saved default only changes after confirmation.

In `agentpathchoices`, trusted Chromium input at 320, 360, 390 and 1440 px
covered ordinary and delayed writes with normal and 10× histories.
The 48 Undo, refused Save and retry actions showed feedback in 1.3–5.6 ms.
The slowest simulated result appeared after 1,492 ms. On devices without
local agents the same scenario exercises link refusal and retry instead.

## Report decisions and file requests, December 21, 2026

The report confirmation closed while Allow, Decline, Stop and Ask again
remained usable on the row. The row now replaces those choices with
“Sending decision…” until the result arrives. The request is identified
by workspace, device, request ID, key and attempt. The permission sheet
and report use the same per-workspace guard. Each report row observes
only its own pending change. A refusal restores the choices and keeps
the decline reason. Retrying clears the refusal for just that request.
This reuses the permission controls and Telegram Web A `f67a408`
local change, request and reconciliation sequence. The receiving
computer still decides whether the requested action is valid.

The file button now says “Asking…” while the request is pending.
Preparing a local download changes the file's size line until handoff.
In Chromium, with real input and simulated responses, 320, 360, 390
and 1440 px, ordinary and 10× history, normal and held writes gave
the following results. The last column includes the 1,100 ms hold.

| Action with refusal and retry | Input to pending | Slowest visible result |
| --- | --- | --- |
| Report decision | 2.5–7.6 ms | 1,273 ms |
| Request a missing attachment | 1.3–9.6 ms | 1,191 ms |
| Retract or refresh a group invitation | 1.5–5.3 ms | 1,284 ms |

The media check reuses its decoded source for inline Play, Close and
the album viewer. At 390 and 1440 px on both history sizes, Chromium
showed the local change in 4.1–19.3 ms and the final state by 162 ms.
The image viewer test previously required an exit animation even when
the pane had already disappeared. For a zero-duration exit it now
requires an inert, transparent pane that ignores input, with playback
paused and the source removed on the first observation.

## Saved messages, reminders and the selected chat, December 21, 2026

Saved messages now closes on Open chat. The selected chat opens while
its history is read. A clipboard refusal or a newer draft blocking
restore appears with the saved text, in view even at 320 × 592. Copy
can be tried again. A reminder check clears its previous error and
disables resubmission during the read. A failed or superseded check
offers another read without resending the completed reminder change.
These reuse the local action and reconciliation from Telegram Web A
`f67a408`, the existing chat landing view and the Storage sheet's
nearest-edge reveal.

Chromium with real input, normal and 10× history, ordinary and delayed
writes, at 320, 360, 390 and 1440 px showed the following results.

| Action | Local feedback | Result checked separately |
| --- | --- | --- |
| Open a saved chat | 4.9–13.7 ms | The exact chat loaded after the 1,400 ms delay. The newer draft survived. |
| Restore over a newer draft | 14.4–18.3 ms | The refusal stayed in view and neither draft was lost. |
| Copy a saved original | 0.8–2.7 ms | The simulated clipboard refused once and received the exact text on retry. |
| Check reminder | 2.8–10.5 ms | The synthetic read confirmed the saved change without another write. |

The request card fixture measured the complete timeline as the first
response. One macOS WebKit run took 1,201 ms. The fixture now measures
the exact destination header and the timeline containing the requested
row separately, as other chat launches do. With reads held for 1,400 ms
at 390 and 1440 px, Chromium showed the chosen thread or proposal chat
in 6.1–10.8 ms and loaded the exact row by 1,711 ms.

## Retry during backoff, December 21, 2026

Try again previously returned early while the connection was waiting
to retry. A failed tap on the initial chat list could leave the old
error in place without any feedback. The connection banner, Chats
and Requests now show one current attempt. A tap wakes the bounded
retry or joins the active read. Closing the workspace releases its
wait. The message outbox, server acknowledgement and update policy
are unchanged. This reuses the TDLib retry flow and the Telegram
Web A `f67a408` local change and reconciliation described below.

In Chromium the initial failed read reproduced the silent retry.
With `connectchoices` at 320, 390 and 1440 px, the three Retry actions
showed Connecting in 1–4 ms, then the new error or recovered view
in 205–434 ms with a simulated slow read. The scoped store regression
also checks a second tap, one read and closing during the next delay.

## Decisions, saved links and narrow settings, December 21, 2026

A pending room action used to swallow the next guest's decision. Each
guest now keeps a separate pending action. Repeated input on the same
guest sends one request. Reopening a link editor during refresh uses
the saved links and their returned revision. A different writer's
change still requires review. These reuse Telegram Desktop `5ff61571`
per-participant state and Web A `f67a408` local change followed by
reconciliation. There is no new permission or delivery proof.

The workspace list now scrolls within the available space. Check lists
shows progress during the read. A status message no longer covers the
topic menu. At 320 px the latest result stays in view even after
earlier errors. The Windows sound card reveals progress on input
without scrolling back on a late answer. Preview, save and retry keep
the MEL-814 behavior from Telegram Desktop `0e79d7a4` described below.

- Chromium, 1× and 10× history, 320, 360, 390 and 1440 px, ordinary
  and 1,100 ms held writes. All 1,680 inputs for room actions, links,
  delivery recovery and workspace choices qualified. The slowest local
  response took 33.1 ms. Synthetic results took up to 1,610 ms.
- The separate Windows sound host simulation at 320, 390 and 1440 px
  qualified 60 inputs, ordinary and held. Local feedback peaked at
  15.2 ms, the held result at 1,246.4 ms. The selected WAV bytes and
  retry revision matched. This did not play audio on Windows.
- The Android HTML viewer has no online mode. The fixture checks this
  boundary and intercepts the native document intent before any
  provider write. A device conversation and a room can contain the
  same contact name. The test now opens the room by its exact title.

## Failed sends, guests and native answers, December 21, 2026

On phones, Open Storage after a quota refusal changed tabs but left the
conversation over Settings. The phone now shows the existing chat card
only in Chats. Returning restores the exact conversation and draft. The
test first failed at the Storage tap on the previous bundle. It now
checks the return trip and the number of sends and retries.

The phone room sheet also covered a refused guest dismissal. A refusal
now names the affected guest inside the active sheet. Each dismissal
keeps its own outcome. A retry or a synchronized departure clears only
that guest’s error. Leaving the room before the response restores the
usual notice. This reuses Telegram Desktop `5ff61571` per-participant
removal and Telegram Web A `f67a408` immediate local changes followed
by reconciliation. It changes no membership or permission checks.

In Chromium at 1440 and 390 px, three overlapping dismissals responded
in 37–55 ms. A refusal in the phone dialog remained visible after
another agent left. The first combined 320/360/390/1440 px pass for
room actions, send recovery, inline answers and group links qualified
584 inputs across normal and held writes. The slowest local change took
20.5 ms. Held results took up to 1,609 ms. The separate native form
pass qualified 160 inputs across both history scales and write modes.
Local feedback peaked at 19.9 ms. A lost answer kept its exact token,
values and send ID for retry. These are synthetic host results. No
native operation was authorized or run.

## Native choices and form submission, December 21, 2026

The Chromium runner now records which option the keyboard selected,
which tagged select owned it and which option remained visible after
the change. A form must receive the exact button as its native submitter
and run its tagged submit handler. Each input still has one timing.
A click or a matching label alone cannot qualify a submission.

Across the Teams, message actions, transfer, topics, media and workspace
cases, 1,610 inputs passed in 32 ordinary and held-write runs. The
slowest local response was 91.5 ms. This includes 116 selections
covering 16 option definitions and 40 submissions covering eight
forms. Older reports without these fields get no additional credit.
These are synthetic Chromium results for the exercised controls only.

## MEL-942 Windows delivery during catch-up, December 21, 2026

Two integrated 6,000-message runs on the Windows system disk
([50688522121](https://github.com/misunders2d/agentnet/actions/runs/50688522121))
peaked at 1,734 and 1,720 ms. The 95th percentiles were 504 and
582 ms. Grouping inserts helped in earlier runs but did not prevent
these stalls. Moving SQLite temporary tables to memory in a separate
trial also missed, peaking at 2,089 ms. That setting is unchanged.

The owner temporarily accepted up to 1,700 ms for live delivery
during this Windows 10× workload if both approaches fell short.
Both integrated results above still fail. The test reports the count
above 1,100 ms and compares unrounded durations with the applicable
limit. All other live delivery limits, local UI feedback checks,
deadlines and durability settings stay in place.

The Windows worker now lets one optional database checkpoint run
at a time per process. It copies an accumulated 8 MiB of new pages
or revisits a previously blocked tail without making commits wait
for its turn. SQLite still syncs the WAL on every FULL commit and
keeps an automatic checkpoint as a backstop. Timing on shared disks
varied. An [earlier run](https://github.com/misunders2d/agentnet/actions/runs/50698894987)
with this policy reached 2,020 and 2,834 ms. In the
[integrated run](https://github.com/misunders2d/agentnet/actions/runs/50702952196)
at `4d1d3bb5`, 540 of 542 deliveries stayed within 1,100 ms.

| 6,000 rows on Windows | First useful message | Live median | Live p95 | Live maximum | Drain |
| --- | --- | --- | --- | --- | --- |
| 336 live messages | 1,191 ms | 136 ms | 237 ms | 1,244 ms | 92.317 s |
| 206 live messages | 1,022 ms | 148 ms | 255 ms | 1,634 ms | 58.562 s |

These time a real signed send through admission on a linked client
in the same Windows runner. They cannot guarantee a maximum on other
disks. Both results used the temporary 1,700 ms allowance.

## Invitations and workspace controls, December 21, 2026

A refused Leave operation previously showed its alert only in the inert
application behind the confirmation. The open sheet now shows the
refusal with the exact workspace and a usable retry. The secondary
button changes from Stay to Close during the request. Closing the sheet
does not cancel the request. A late response cannot close a different
workspace's dialog. Like the existing Rename and Join forms, this uses
the pending change and reconciliation pattern from Telegram Web A
`f67a408`. Only the host can confirm removal.

The Comic Chromium test at 1440, 390, 360 and 320 px qualified 296
workspace inputs with ordinary and held writes at normal history.
The largest local response was 17.9 ms. It checks selection, rename,
join, disconnect and reconnect against synthetic memberships, including
refusal, retained state and retry. The refusal check failed before the
change. No live membership was altered.

At the same widths `invitechoices` qualified 464 inputs with ordinary
and held writes across the normal and 10× fixture runs. The longest
local response was 24.6 ms. Both use a controlled 24-message context
to check the specific shared rows. The test checks the summary, dates,
history failures and the final invitation audience separately.

## MEL-942 history copies during reconnect, December 21, 2026

The TDLib newest-first walk (`get_history_impl`, Desktop `5ff61571`)
still yields to live work. Within one page already ready to write,
the client now inserts up to 16 copies in each SQL statement. It adds
no wait, new transaction or schema. Reader requirements still use the
carried message and the sealed edit audience. The same transaction
owns page progress, rollback and retry. A duplicate in the second
statement proved the first 16 rows roll back with the page. Replaying
the clean page retained the order and flags of all 35 copies. Focused
tests passed with both SQLite drivers and with Go's race detector.

In the synthetic 6,000-row Windows test on the system disk, two runs
with single inserts took up to 1,183 and 1,661 ms to deliver live
messages. The grouped statement trial delivered 362, 340 and 200 live
messages with maxima of 648, 603 and 518 ms and p95 of 275, 288 and
278 ms. Time to the first useful history message was 1,133, 1,332
and 1,174 ms. Live delivery and startup are separate measurements.
The 1,100 ms live limit and FULL commits stayed in place.

On a Linux Btrfs SSD the first two grouped runs had spikes of 1,228
and 1,126 ms. Two isolated repeats between single-insert controls
peaked at 959 and 259 ms with p95 of 83 and 67 ms. These local
measurements do not establish a bound on other disks.

## Request cards and continuing a topic elsewhere, December 20, 2026

At 320 and 360 px, confirming Mark as handled on a tall interrupted
request collapsed its card above the visible log. The request changed,
but the reader could see neither the old card nor its replacement.
The card now reveals its own replacement once on confirmation. A synced
dismissal from elsewhere leaves the scroll position alone. This follows
the Telegram Web A local change and reconciliation flow (`f67a408`,
`actions/api/reactions.ts`) already used by the store. Marking a request
handled sends no reply. Refusal restores the exact request.

In the Chromium Comic fixture, `requestcards` verified 284 inputs at
1440, 390, 360 and 320 px, ordinary and delayed writes, normal and 10×
history. The slowest feedback took 25.4 ms. The checks include opening
and backing out of confirmations, refusing and retrying the same
request, and stopping a running request.

In the same four widths with normal history, `transferdetails` verified
294 inputs including delayed writes. Local feedback took at most 42.8 ms.
It checks the destination topic, both recipient and quotation pages,
partial progress after pause, refusal, resume without requeuing part one,
and cancellation. Each Open destination control must show the exact
destination and topic. A queued quotation has no delivery claim.

With production bundles on Chromium, Firefox and WebKit at 1440 and
390 px, both suites passed 648 actions including delayed writes.
Feedback took at most 62 ms. The slowest final result took 2,314 ms
with writes delayed. All backend responses here are synthetic.

## Topic menu, title, reopening and merge review, December 20, 2026

The `topicdetails` workload opens the actual chip when it fits. On a
short bar it uses All topics. It checks resetting a shared title,
marking a topic done, reopening after a refusal, and returning to Main.
The merge review checks the edited name and its selected messages.
Cancel must leave the original topic untouched and make no merge call.

In Chromium on Comic, at 1440, 390, 360 and 320 px with normal history
and synthetic writes both ordinary and delayed, 168 inputs had verified
targets and feedback within 33 ms. The chip that clears a New topic
choice was exercised at 1440 px only. The short bar offers the list.
The title sheet closes before confirmation. The test separately checks
the resulting title. It does not count closing as a confirmed rename.
The scheduled edit checks also passed 234 actions in untagged Chromium,
Firefox and WebKit at 1440 and 390 px, including slow writes. Maximum
local feedback there was 58 ms.

## Editing a scheduled message on a short screen, December 20, 2026

A real Save click on a past date left the refusal above the visible
part of the 390 px editor. An invalid edit now keeps the inputs and
shows the correction beside Save, scrolling only as far as needed.
Removing the last file and all text explains what is missing. Checking
the audience replaces any previous review with “Checking audience…”.
A failed lookup offers another check and leaves the saved recipients
alone. Only explicit confirmation includes a new audience in an edit.

This keeps the existing TDLib scheduled edit and cancel flow. The
device shows the exact pending change before the reply and reconciles
with the saved revision. The `scheduleedit` workload checks an invalid
date, failed audience lookup, retry, refusal, saving and cancellation.
It checks the sibling row and unsent draft too. On rebuilt Comic in
Chromium, 154 actions at 1440, 390, 360 and 320 px passed with normal
history, immediate replies and writes held for 1,100 ms. Maximum local
feedback was 52 ms. These timings use a synthetic host.
`TestScheduleLiveRendered` also passed with real Go clients and Hub
on Linux, including a push during editing and exact attachment and
recipient checks.

## Request decisions and retained records, December 20, 2026

The `requestdetails` workload exercises a refused decline and checks
that only the affected request returns. It checks the exact person and
device behind Details, cancels without writing, approves the same
person and hides a separate notice by ID. Only the desktop daemon
offers the changed-key trust decision. It reports that an identity
is already trusted only after checking it. A browser or Android host
must keep that decision out of Requests.

Settings → About → Technical details exposes retained records. The
workload opens the last of 21 records, archives one, archives its
remaining group and verifies unrelated notices survive. Only then
does it archive the remaining notices. The fixture verifies IDs,
reasons, pending states and final removal. It never grants trust.

On the `38f12b87` UI, untagged Chromium, Firefox and WebKit at 1440
and 390 px passed all 204 browser actions, normal history with both
ordinary and delayed responses. Maximum local feedback was 29 ms.
Tagged Chromium at 1440, 390, 360 and 320 px also exercised the desktop
decision with normal history and both write conditions. The 152
actions took at most 19 ms to respond. These use synthetic data.

## Read each original history item once per check, December 20, 2026

MEL-942 keeps the TDLib newest-first walk and the existing separate
commit-time check. Within each check, one source lookup now includes
the quote, topic, sender's audience, follow-up, receiver route, send
group and whether files exist. Only rows with files fetch the ordered
manifests. An outgoing route still requires the exact origin binding.

The previous code made six queries per plain incoming message.
`TestHistorySourceItemSingleRead` checks one, changes the source and
verifies the next read sees the new values and both files in the
original order. Malformed metadata is still refused. On Linux, two
bracketed 10,000-read pairs on synthetic SQLite stores took 51.1–51.5
µs per lookup before and 19.5–21.2 µs after. Allocations fell from
128 to 40. All 54 focused history and receiver tests passed. The
lookup benchmark measures neither disk synchronization nor live delivery.

## Batch selection and history sharing, December 20, 2026

The `messageactions` workload at `38f12b87` follows the existing group
history review. It selects and deselects exact messages, cancels an
invitation, restores the pair and switches from a new topic back to the
main group. No abandoned title reaches preview. The two original texts
remain visible after refusal. Retry submits the identical reviewed
request exactly once and opens the intended destination after the
synthetic host reports it queued.

All 352 tagged Chromium actions matched their controls at 1440, 390,
360 and 320 px, with normal and 10× history and both normal and delayed
writes. Input to local feedback took 0.7–96.6 ms. Untagged Chromium,
Firefox and WebKit passed the same 22 actions at 1440 and 390 px with
normal history and both write conditions, at most 124 ms. These checks
establish local behavior with a synthetic host. They do not establish
delivery to another device.

## Undo a block during a slow save, December 20, 2026

At `02d4b278` a slow Block overtook a later Unblock. The composer
returned, then the synthetic host ended with the person blocked.
The existing Telegram Web A `f67a408` local change and reconciliation
flow and the per-chat order from skins `9d9bab5` now cover both settings.
Each person block and conversation mute has one writer. The latest tap
changes the visible state immediately. A confirmation updates the value
underneath that choice. A final refusal restores it and explains why.
Only the host controls actual admission. The blocked bar says “Blocking…”
until the host answers.

In `TestBlockRendered` on Chromium at 1280 and 390 px, undoing a block
while its write was held restored the composer in 40 and 27 ms. A stale
read left it visible. The host received exactly Block followed by Unblock
and finished unblocked. Separate refusal and retry checks passed, as did
the Comic and Office mute paths in `TestInstantFeedbackRendered`.

The `chatmenu` workload also checks review and cancellation without a
write, a refused mute and retry, both Unblock buttons, and draft recovery
after starting and cancelling the first topic. At `38f12b87` all 624
tagged Chromium actions matched their exact target across 1440, 390, 360
and 320 px, at both history scales, with and without delayed writes.
Input to local feedback took 0.9–40.6 ms. Each untagged browser ran 156
actions at 1440 and 390 px with normal history and both write conditions.
Worst local feedback was 32.3 ms in Chromium, 47 ms in Firefox and 58 ms
in WebKit. These are synthetic host runs. No reports or invitations left
the fixture.

## Chats, group creation and invitations, December 20, 2026

The named navigation fixture for app #140 adds one group alongside the
existing DM and checks which rows remain after each layout, section
and filter change. It also checks phone search cancellation and the
People lists destination. Following the existing Telegram Web A
`f67a408` local choice and reconciliation flow, a refused group creation
shows its review immediately, retains the name and member, retries only
on request and sends no invitations. Join and No thanks replace only
the selected invitation with the pending choice before the reply.

At 1440, 390, 360 and 320 px with normal and 10× history, Chromium
qualified 536 of 536 navigation actions, including delayed writes.
The 300 added actions showed local feedback in 1.1–29.5 ms. With writes
held for 1,100 ms, the latest result appeared at 1,489.1 ms. Across the
combined named runs, 286 of 1,245 Comic definitions now have a timed
result. These tests use real input and a synthetic host.

## Formatting and emoji, December 20, 2026

The named Composer check exercises the existing Telegram Web A
`f67a408` local draft flow and the frimousse picker in the layout from
app #140. It checks the exact selection after each style, clearing a
style, link cancellation and application, category changes and overflow,
an empty search result and closing and reopening with the draft intact.
The link dialog renders its close action through a Button. The check
ties that button to the open dialog and requires the dialog to close.

Against the tagged Comic build of `a9deeedf`, Chromium ran 1,052 named
actions at 1440, 390, 360 and 320 px with normal and 10× history, with
and without held writes. All qualified. The 352 formatting steps showed
feedback in 1.5–12.2 ms and the 88 extra picker steps in 1.9–45.6 ms.
The longest waits for their visible results were 77 and 119.2 ms.
Across the combined named runs, 4,349 of 4,369 action rows qualified.
Twenty rows for focus setup, notification navigation and simulated
updates remain unbound. Repeated rows cover 270 of 1,245 candidate Comic
definitions. The remaining 975 have no qualifying result in this set.

Runs 50669583979 and 50668919142 exercised the untagged apps at normal
and 10× history. The five affected desktop suites passed on Linux,
Windows and macOS. Six Android 15 suites passed at both scales, including
fullscreen Back and resume. In the separate Windows Firefox 10× browser
run with held writes the first emoji click took 1,232 ms at 1440 px,
including 1,215 ms to dispatch. The three smaller widths took 49–53 ms.
Profiling runs did not reproduce that delay. Its cause remains open.
In run 50673906267 Windows passed the 10× Composer suite in WebView2
and the three browser engines. Firefox took 29–49 ms to open the picker
with and without delayed writes. Android passed the 45 Composer actions
but failed the separate fullscreen system bar check after Back.

With the relay held and 20,000 mixed sent and received messages saved in
IndexedDB, Chromium at 390 px showed the list in 847, 810, 879 and 882 ms
on four cold starts. Earlier loaded-host runs exceeded 1,100 ms. These
local measurements do not establish results on every device.

## Restore Android system bars after fullscreen video, December 20, 2026

Android 15 run 50665825202 failed to restore the original status and
navigation bars after Back. The activity hid both at once and restored
them separately, also writing legacy flags on modern Android. The
[Android 15 inset controller](https://github.com/aosp-mirror/platform_frameworks_base/blob/android-15.0.0_r1/core/java/android/view/InsetsController.java#L1556-L1565)
cancels an animation on overlapping types. Following the
[Android fullscreen flow](https://developer.android.com/develop/ui/views/layout/immersive),
the activity now restores bars sharing a state in one request and uses
legacy flags only below API 30. A differently hidden bar stays hidden.
The owned component test checks restoration after Back and again after
immediate pause and resume. Failures report actual and expected visibility.

The separate Android 16 emulator passed 32 old-build Back cycles and
32 new-build Back cycles, including 16 new-build pause and resume cycles.
Those checks exercised the app callback and window, without a real video
decoder. They do not explain the intermittent Android 15 failure.

Run 50673906267 reproduced the missing bars on Android 15. With the same
API 35 Google APIs image and animations disabled as in CI, three local
stress runs failed on cycles 6, 5 and 5. Twice the bars stayed visible
on entry. Once both stayed hidden after Back.

Android 15's [insets animation worker](https://github.com/aosp-mirror/platform_frameworks_base/blob/android-15.0.0_r1/core/java/android/view/InsetsAnimationThreadControlRunner.java#L74-L82)
posts completion to the UI thread. The [controller](https://github.com/aosp-mirror/platform_frameworks_base/blob/android-15.0.0_r1/core/java/android/view/InsetsController.java#L1979-L1992)
uses that worker when the view tree has no animation callback. While
fullscreen, the host frame now participates in that animation and passes
insets through unchanged. This keeps Back and the bar transitions on the
same thread. The callback is removed when the host restores the bars.

The same Android 15 stress test passed two runs of 48 Back and 48
immediate pause/resume cycles with the change. The shorter regression
checks eight cycles against the initial window state. It passed once
then failed on the second cycle on the previous app, and passed twice
on the changed app with animations disabled. It also passed with normal
animations on Android 15. These are owned WebView
callback and window tests. Media decoding is checked separately.

Signed Android 15 runs at `02d4b278` passed with
[normal history](https://github.com/misunders2d/agentnet/actions/runs/50676409946)
and [10× history](https://github.com/misunders2d/agentnet/actions/runs/50676412568).
Each upgrade preserved the checksum of 200 messages from v0.11.33.
History, navigation, composition and video accounted for 79 and 124
WebView actions, with worst local feedback 257.4 and 441.1 ms respectively.

## Return to the newest message, December 20, 2026

MEL-646 keeps Telegram Desktop `5ff61571`'s scroll preload and AgentNet's
explicit page expansion. WebKit stalled as the jump button disappeared
beside a long log. Keep the button mounted and hide it at the bottom.
The history regression checks the same control remains attached with
no layout box. It also times the scroll through two animation frames.

On Linux Playwright WebKit with 10× history, the previous build took
1,032 ms at 1440 px and failed the attachment check. The rebuilt Comic
passed all 61 actions at both widths. Returning to the newest message
took 78 ms at 1440 px and 77 ms at 390 px. Both runs checked message
order, reading position and the bottom pin after a resize. These are
synthetic scroll measurements on Linux.

At 1440 px the 10× macOS WebKit run reached the last action but missed
the 20 s report deadline. With the same 4,000 messages on Linux WebKit,
the layout forced by reading the scroll offset after inserting rows
took 3.62 s cumulatively. Ordinary messages and send groups now have
the log's explicit content width and keep their natural height. The
same instrumented reads took 3.04 s. In separate uninstrumented runs,
the repeated Earlier messages sequence took 6.33 s before and 5.95 s
after. These are single-run comparisons. The test retains all 50
presses and checks width and sizing alongside exact order, anchor and
bottom-pin checks. At 10× both widths passed all 61 actions on Linux
in Chromium, Firefox and WebKit. No timing limit changed.

Closing that chat through the host's return-to-Chats action stalled
WebKit for another 1,213 ms at 1440 px and 1,370 ms at 390 px. WebKit
now skips layout of the hidden outgoing pane. Phone cards with over
500 timeline children skip their outgoing animation there too. Applying
the same change to Firefox lost the reading position on a quick return.
`TestPaneEntranceRendered` now holds cleanup and reopens the same scrolled
element. Chromium, Firefox and WebKit retained the 1,756 px offset at
both widths, with normal and reduced motion.

The Firefox 157 phone exit later hit 1,441 ms in the Colab held-write
run. A two-CPU local probe measured 286 ms in the Chats list's scroll
restore alone. Suppressing the zero-offset write moved that cost to the
next style read. Firefox now skips layout of the already hidden long
phone card, as WebKit does. The rebuilt Comic bundle passed the original
390 px Firefox history gate in 136 ms for older history and 68 ms for
recent history, with zero layout reads inside the departing log. A
private warm-return probe retained the same connected long scroller,
110,743 px offset, visible message and draft. The existing exit observer
now also requires Firefox to drop the long card from layout. The timed
exit runs first, without a warmup or altered cleanup timer. Firefox's pane
test preserved the bare 501-row phone scroller at 1,756 px and passed both
widths and motion settings.

With 10× history, all six Linux engine and viewport combinations passed
the same 61 actions. From host activation until Chats had a visible row
and the old log was inert or gone, plus two animation frames, WebKit
took 113 and 139 ms, Chromium 234 and 250 ms, Firefox 511 and 285 ms.
This check exercises host navigation. It gets no trusted-input credit.

Android WebView took 1,663 ms to leave the same expanded chat.
Long outgoing phone cards now skip layout of the inert contents while
keeping the original scroll container. With Chromium slowed 6× only for
the exit at 390 px, the same check went from 1,363 to 256 ms. The phone
regression in `TestPaneEntranceRendered` also checks the 500-child cutoff
and restores the same offset after a 501-child exit in Chromium, Firefox
and WebKit. The throttled measurement is a local reproduction.

v0.11.44 undid this: its rows moved into one wrapper, so the rule that
counts the log's own children matched nothing, and the synthetic DOM of the
regression did not follow. Android took 1,273 ms again in the 10× run
51996581015. Chromium slowed 6× at 390 px went from 5,981 to 522 ms with
the rule on the wrapper's rows and unchanged faces kept (586 ms on
59ed4984). The history suite now reads the rule on the app's own rows at
10×, so another change of their structure fails there on any machine.

Firefox on Windows took 1,278 ms at 1440 px. On desktop the outgoing
pane already has no interaction or animation to show. Skipping its
contents and hiding the pane with opacity avoids propagating inherited
visibility to the whole log. With the same 4,000 rows at 1440 px, Linux
Firefox took 450–566 ms before and 217 ms on the rebuilt style.
The test holds the cleanup timer and checks that the outgoing side is
inert and skips rendering, then reopens it at the same scroll offset.

App #140 also moved the phone unread badge beside the icon. Comic and
Office passed the `99+` overlap check at 411, 390, 360 and 320 px.
The Office header check now measures the card with the requested DM
title during transitions, keeping the 52 px header and 44 px targets.

## Browser message refresh during catch-up, December 20, 2026

At `f2e79732`, the device holding the exclusive browser lock reuses the
raw message list and its conversation index. This extends the scoped chat
projection used for TDLib `03220f6b` below. The only new bookkeeping is a
bounded set of changed keys for each store and weak references to the last
read. The reader fetches committed values. It never trusts a proposed write.
An unrecognized primary key, more than 256 changes, collection of the old
rows or a missing lock sends the reader back to storage. Each view still
reads current membership and attention. No authority check uses the cache.

In headless Chromium with real IndexedDB, a held relay and a synthetic
20,000-message chat, the driver inserted five new messages per condition.
Timing ran from the local write through a frame with the exact message row
visible. While a second chat gained a message every 100 ms, median and
worst times went from 1,848 and 2,218 ms to 288 and 415 ms. While unscoped
preference changes fired every 200 ms, they went from 2,348 and 3,141 ms to
262 and 854 ms. The worst typing and scroll samples in the latter run were
17 and 70 ms. The baseline scroll maximum was 17 ms. These are small local
samples, with no claim about delivery, physical phones or cold-start parity.

`TestBrowserConvIndexRealIndexedDB` checks key order, cross-chat moves,
conflicts, deletions, older primary keys, overflow and a new write during
an earlier read. `TestBrowserMessengerFieldsEngine` checks independent chat
reads, a preference refresh, new messages before notification, and fallback
when the previous list is gone.

## Four destinations and New chat, December 20, 2026

The combined candidate at `95b7e295` includes app PR #140. Chats, Agents,
Requests and Settings are the main destinations. Outbox is inside Chats.
The rendered fixture verifies that opening a draft leaves Outbox, even
when its text is already visible in the desktop composer. An ordinary
unread stays on Chats while Requests shows decisions. The isolated
unread-row tests cover a kit caller and earn no live Requests coverage.

New chat reuses the 300 ms double-click interval in [Telegram Web A
`f67a408`](https://github.com/Ajaxy/telegram-tt/blob/f67a40879a7d78c2683ec5a296cf55bc22417d56/src/util/captureEvents.ts#L226).
Here the second press must cross a step within 8 px to be ignored. The
first press runs immediately. Keyboard input stays independent.
`TestNewChatRendered` and `TestNewGroupRendered` covered repeated presses
over the new target at 1440 and 390 px. Before the change a second press
could cancel the selection or deselect an invitee. In Chromium on Linux,
the picker and chat search showed feedback in 27–44 ms.

The Linux Chromium run with normal synthetic history passed 41 cases in
17 suites. Its slowest local change took 259 ms. Of 1,478 observations,
1,468 had exact trusted input evidence for 260 of 1,245 Comic candidate
definitions. Ten observations of fixture focus, notifications, typing
bursts and sync have no trusted credit. The remaining 985 definitions
still need evidence or a verified reachability decision. In a separate
10× WebKit run on Linux, retaining the active timeline between Earlier
presses and sharing the adjacent control census reduced total test time
from 20.03 to 17.71 s. Both runs checked the same 61 actions and complete
message order. Those times include the test driver.

**December 20 checkpoint.** See the [later Windows runs](#mel-942-windows-delivery-during-catch-up-december-21-2026)
for the integrated result. In the [Windows 6,000-row reconnect
run](https://github.com/misunders2d/agentnet/actions/runs/50647593134)
at `c9c5aa64`, history was still incomplete after three minutes. Of 557
live deliveries, seven exceeded 1.1 s. Median, p95 and worst delivery
were 150, 331 and 5,647 ms. Two Linux SSD runs peaked at 1,123 and 937 ms.
These measure arrival at a second device. Sender feedback is timed separately.

## Simultaneous chat and list reads, December 20, 2026

MEL-942 applies the existing TDLib `03220f6b` shared chat projection
to two reads arriving together. The list and open chat share the in-progress
read only at the same conversation, revision and store mark. The view still
settles time and connection state on each read. A fresh comparison bypasses
sharing. `TestConcurrentChatProjection` reproduced nine builds for one mark
before the fix and now checks one, including independent later marks while
the old read is held.

With 6,400 synthetic messages on Linux, concurrent Overview and DMPage
after a store change took 179 and 194 ms median before, 111 and 117 ms
after (two sets each of eight warm pairs, `GOMAXPROCS=3`). Median bytes
allocated per pair fell from 48.1 MB to 30.4 MB. When the list could
already reuse its summary, both paths built the chat just once.

In separate Chromium runs at 390 px, the loopback peer sent new messages
to that same chat every 250 ms plus send time, while the server held two
outgoing requests for 1.6 s each. Duplicate builds fell from 11–16 to zero
per run across three runs each. After the change the destination appeared
in 27–31 ms and pending messages in 37–60 ms, timed through the next
animation frame and task. Both messages reached the peer once and the
next draft survived. Tail timings varied. These are local browser and Go
measurements with synthetic history.

## Group history, helper waits and chat navigation, December 20, 2026

MEL-942 continues the scoped reads from TDLib `03220f6b`. In a 324 s
sample of the installed v0.11.33 client, 1,662 of 5,018 user CPU stacks
included a history page, 594 a room membership proof and 832 a parked
helper checking for a reply. The stacks overlap. Only CPU call counts
were collected. We have no corresponding installed candidate profile.

- With 128 participations and four proof pages, preparing a room packet
  opened 128 read snapshots. The packet now reads one consistent snapshot
  and one counted-event index. Each participation still resolves its own
  hosts. The write transaction rebuilds evidence independently.
  `BenchmarkRoomMembershipPayload` on Linux with `GOMAXPROCS=3`,
  three 400 ms samples each, measured median preparation at 19.96 ms
  before and 4.24 ms after, with allocations falling from 5.14 MB to
  1.68 MB. `TestRoomMembershipPayloadSnapshot` checks the read count,
  payload equality, and fresh membership evidence on the next check.
- With 6,000 unrelated messages, a parked helper check took 65–76 ms
  before and 0.84–0.97 ms after in a synthetic Linux store. The check
  follows the logical request and its copies. Excerpts use a sparse index
  because their original reply is inside the admitted body.
  `TestAwaitReplyCopySelection` checks copies, erasure and the query plan.
  `TestSparseHistorySourceUpgradeAndWrites` retains the v0.11.33 excerpt
  through upgrade and reopen. `TestOwnHumanStopParkedForHelpers` now
  verifies that the request is actually waiting before Stop.

For MEL-646 the existing reading anchor and message rail stay in place.
Earlier no longer scans every mounted row twice per press.
`TestMessageRailRendered` and `TestComicVisibleUnreadRows` exercise
moves, removal, redisplay and stale callbacks. Linux Chromium with
10× history at 390 px completed 50 touch presses with a peak of 89 ms
across the history workload. All 41 desktop and compact mouse cases
passed. The tagged run matched 1,558 of 1,568 action observations to
258 of 1,234 candidate Comic definitions. Ten observations used fixture
focus, notifications, typing bursts or simulated sync. They receive no
trusted input credit. The separate delayed-write run matched all 271
observations for actions, outbox, permissions and storage with a 251 ms
peak. These are synthetic host tests. Complete control coverage stays open.

Windows Firefox had blocked on first monospace resolution in Review.
Measuring a digit during mount cost 4–17 ms in cold diagnostics.
In [Windows run 50640290039](https://github.com/misunders2d/agentnet/actions/runs/50640290039)
at `7c4332bc`, first Review feedback at 10× took 56 ms at 1440 px and
35 ms at 390 px in both normal and held-write passes. The earlier
desktop-width failures were 1,135 and 1,206 ms. These timings cover the
first visible response, including the local change before the write.

`TestMixedVersion` passed with the actual v0.11.33 tag at `8b1c8005`.
The 6,000-row native Windows reconnect on the default volume at that
revision [failed](https://github.com/misunders2d/agentnet/actions/runs/50641481987).
Live p50/p95/max were 187/958/9,141 ms with 292 messages, first useful
history took 1.374 s and bulk completion took 139.109 s. The UI results
above do not clear this delivery failure.

## History resume, browser senders and invitation review, December 20, 2026

MEL-942 continues the TDLib `get_history_impl` and Desktop `5ff61571`
newest-first flow below. The sender stays in the recent phase while
filling the first window. Removing an optional window counter halfway
through a synthetic Go job had left one of six rows behind. The normal
and interrupted runs of `TestHistoryCatchupFillsRecentWindowsBeforeDeepHistory`
now both reach the same six rows in alternating chat order. This
exercises lost optional state, not a database downgrade. One indexed
batch checks the exact copy ledger for a settled page. In the synthetic
`BenchmarkHistoryPageCopied` (50 × 200), a settled turn took 37 ms and
3.21 MB allocated, compared with 214 ms and 9.12 MB (local Linux,
GOMAXPROCS 3 and 4 respectively). A missing row still requires work.

The six-chat SSD check below passed twice after combining both changes.
All six windows filled in 8.28 and 6.87 s. The live turns took 365 and
291 ms. Each of 12 offline older requests added exactly 200 rows in
345–557 ms. Other tests ran concurrently.

In the browser `TestBrowserHistoryCatchupFillsWindows` uses actual seals,
packing and receipt handling with synthetic delivery. For three 300-row
DMs the last chat reached its newest 200 at copy 600, previously 800.
Live, interrupted, older-cursor, short-chat and per-message fallback
checks passed. A second pass is useful only when at least two chats
filled a small page. Browser timing on a physical device is unverified.

For Review, the same scoped-read rule as TDLib `03220f6b` keeps verified
membership inside one read transaction. Each invitation still resolves
its own events and host evidence. A synthetic group with 301 declined,
12 open and one invalid invitation averaged 53 ms over five reads,
previously 162 ms. `TestHostInvitesGroupHistory` covers the projection.

## Recent messages in several chats, December 20, 2026

MEL-942 extends the existing newest-first walk (TDLib
`get_history_impl`, Desktop `5ff61571`). A Go source sends a small batch
per ranked conversation, then fills each on-demand reader's first
200 source rows before continuing into deep history. A reader can still
need an older dependency or proof. Live arrivals keep their separate
first turn. The cursor and copy ledger commit together. A saved backfill
without a remaining window keeps its previous meaning. Empty chats
count toward the same 50-skip budget as copied pages.

With 6,000 signed turns across six DMs, a fresh linked Go reader, real
loopback Hub and Linux Btrfs SSD, all six recent windows filled in
5.37 and 9.06 s, compared with 19.70 s in the control. All newest rows
arrived in 1.59 and 3.15 s (control 1.30 s), so these runs show no
improvement in time to first message. The source produced the same 36
parts. A live turn during each run took 123 and 540 ms. With the source
offline, each of 12 older-page requests added exactly 200 messages in
246–363 ms. These are synthetic measurements, separate from the
continuous live-traffic and native platform gates.

`TestHistoryCatchupFillsRecentWindowsBeforeDeepHistory` pins copy
order across saved turns. `TestHistoryCatchupBoundsEmptyConversations`
resumes a pre-window cursor after 50 chats have lost their source rows.

## Browser lists with many saved chats, December 20, 2026

MEL-942 keeps the per-view reads used for TDLib-style scoped history
(`03220f6b`). Both list and open read one directory each. A list groups
only the roots joined by a recovered person, then reads membership and
account state in two batches. No directory survives the view. Writes
still check current proof and their exact storage guards.

In four alternating Chromium runs per build at 390 × 844, with real
IndexedDB and the relay held, a cold list of 1,000 chats with five
messages each took 1,049–1,342 ms at `ec18a8e1` and 661–753 ms after.
A trusted tap put the chat title on screen in 88–122 ms and the log in
177–234 ms. For one chat with 5,000 rows the list times overlapped.
Synthetic data, local Linux, no physical-device claim.

`TestBrowserMessengerFieldsEngine` checks 20 independent roots,
a subsequent account change and the membership guard. The old list
made 40 serial metadata reads and 60 family searches for those roots.
`TestMEL736OneBrowserParity` checks actual recovered roots,
`TestBrowserConversationDeletionMatchesGo` their shared deletion,
and `TestBrowserConvIndexRealIndexedDB` sparse and interleaved
membership, deleted-account and attention keys.

## Device replies, chat reads and slow controls, December 20, 2026

MEL-942 keeps the scoped thread read (TDLib `03220f6b`) and resolves each
reply path once per view. Missing ancestors and loops confer no destination.
A legacy outgoing request can recover its missing recipient key only from
matching admitted replies that agree. The next read can use a restored
ancestor. No index or cached destination survives the read.

- On Linux, two SQLite reads of the same synthetic 6,400-reply thread
  with a missing root returned byte-identical `DisplayThread` JSON.
  The old reads took 4.35 and 4.55 s, the new reads 184 and 193 ms.
  `BenchmarkResolveDirectDestinations` isolates just the walk. The missing
  root case went from about 1.75 GB allocated per call to about 0.54 MB.
  `TestDirectDestinationReplyWalk` checks cycles, ambiguous replies,
  restoration and allocations. Five related tests passed under race.
- Browser recursion could exhaust the stack at 12,000 replies.
  `TestBrowserChatProjectionRealIndexedDB` measured 91 ms for a 30,000-row
  chain and 67 ms for 20,000 orphan rows in Chromium. These are projection
  times, excluding screen paint. Browser DMs also reuse physical-copy
  grouping for topics within one read. Nine warm in-memory samples per
  build gave median 53.1 to 48.4 ms at 5,000 rows and 203.1 to 149.7 ms
  at 20,000. Two cold IndexedDB opens per build showed no consistent
  improvement. The 20,000-row candidate list took 1,065 and 1,158 ms.
  `TestBrowserReadSyncAttention` and `TestBrowserMessengerFieldsEngine`
  check the shared projections, identity and read marks.

The following controls follow the existing Telegram Web A `f67a408`
flow. Apply the intended change locally and reconcile the answer for
that item. Hide removes the device notice immediately. Refusal restores
the same notice without undoing newer input. A topic transfer keeps the
visible part and its label together during a read. A late cancellation
belongs to the old transfer even after choosing a fresh one.
`TestDeviceAdminNoticeRendered` measured 27 ms to hide. In
`TestTopicTransferSlowRendered`, held and refused requests in Comic and
Office at 390 px gave 4–73 ms local feedback across DMs, groups and
device threads. The ordinary transfer and history contribution tests
also passed. These tests use synthetic responses in Chromium.

## Local sends during real synchronization, December 20, 2026

At `f817bf11`, a private Chromium probe used the actual Go HTTP server,
two synthetic users, SQLite and a loopback Hub. Another conversation
sent a change every 250 ms between calls. Sixteen runs covered Comic and Office at
1280 and 390 px, 640 and 6,400 stored DM rows, and normal or 1.6 s held
send requests. Each run sent two messages, checked both once at the
recipient and kept a third draft. The seeded history used repeated row
shapes. This is local integration evidence, excluding Internet transit.

The named chat appeared in the DOM 12–28 ms after input, or 26–142 ms
including an animation frame and following task. The pending bubble and
cleared field took 29–69 ms including that frame check, 43–122 ms from
driver input. The slowest observed key took 105 ms rounded up. Delivery
appeared after 131–544 ms normally and 1.73–3.33 s with held requests.
Frame callbacks do not prove physical presentation. These runs cover
the listed actions only.

## Browser chat previews and held requests, December 20, 2026

MEL-942 reuses the scoped views below (TDLib `03220f6b`). The list still
checks attention on every message, including marks on sent messages. Only
unread rows and the first and last previews need edits and attachments
resolved. A held request checks the latest qualifying human reply written
after arrival or at the same time, excluding the request itself. The list
uses the same count as Review. Opening an ordinary message uses its
resolved author once and skips empty file and proposal work.

In Chromium, 16 alternating warm samples per build on one synthetic
in-memory conversation returned identical DM JSON. Median projection
fell from 62 to 45 ms at 5,000 rows and from 288 to 209 ms at 20,000.
This excludes database reads and rendering. In a separate Node probe,
the answer search over 6,000 rows with 60 waiting fell from 2.1 to
0.38 ms. With all 6,000 waiting it fell from 182 to 0.24 ms.
`TestBrowserEngineHeldTurns` compares the old rule and counts row visits.
`TestBrowserMessengerFieldsEngine` checks the list against the open chat,
including retractions, marked messages, edits and permissions.

## Android follow-on messages, December 20, 2026

Holding native admission blocked the next Send, Attach and formatting
controls on Android. Comic and Office now use their existing local send
ledger and ordering gate (Telegram Web A `f67a408`). An ordinary chat
message or agent question frees the composer once its exact request and
staged files are journaled. A later turn shows immediately but waits for
earlier sends in that chat before posting. The targets of one group ask
still post together. Answers, steering and device threads keep their
existing dependency on the prior result.

An edit before submission changes the matched ordinary request and drops
its obsolete link preview. Delete removes the request before it can post.
A failed amendment stops submission. A remounted recovery banner cannot
retry an active send. After a lost answer, Retry still checks native
storage and preserves the request ID.

`TestAndroidSendPendingRendered` passed 31 simulated Android-host cases
in Chromium at 390 and 1280 px, including a first send held for at least
1.6 s, ordinary and group sends, a reply to a pending parent, edits,
withdrawal, storage refusal, navigation, lost answers and a newer draft
with another file. The second trusted Send displayed in 8–21 ms in
focused 390 px reruns. Edit and delete used the Store methods. Native
Android timing requires a separate run.

## Receipt checks after opening a browser chat, December 20, 2026

The one-shot receipt refresh keeps the same last 20 custody IDs in
primary-key order, the existing status endpoint and the no-downgrade rule.
It uses the state and conversation indexes already on the device. With
few outstanding receipts it reads just those rows. For larger sets it
matches keys, falling back to a scoped chat read if the other backlog
would dominate. Device threads reuse the same peer query as the open
thread. This follows the scoped read path below (TDLib `03220f6b`).

In six alternating Chromium reads of 10,000 synthetic outgoing messages
with 1 KiB each of text and envelope, median selection took 413 ms before
and 0.25 ms after with none pending, 393 and 0.4 ms with one, and 394 and
25 ms with 1,200. A 100-row chat with 25,000 outstanding elsewhere took
4.3 and 4.6 ms. Responses were simulated. These timings exclude network
latency. `TestBrowserConvIndexRealIndexedDB` compares exact requests and
checks body reads. `TestBrowserChatProjectionRealIndexedDB` rejects an
unscoped device refresh over 20,000 unrelated rows. `TestSendSpeed`
checks an intervening final delivery against a late custody response.

## Browser startup with both sent and received messages, December 20, 2026

MEL-546 keeps the existing local-first opening and durable replay flow.
An old control may have cached the recipient as its author and a send
refused before custody may need retry after updating. Startup now looks
up these two sets separately using the existing control and state indexes.
The same sealed copy, cancellation and file checks still apply.

Two Chromium pairs in opposite orders with a held relay and 10,000 messages
in each direction measured 355–392 ms for device load before the change
and 6–10 ms after. The first usable chat row took 1,401–1,580 ms before
and 1,097–1,192 ms after. The larger result remains over the bound.
With 2,500 in each direction the list took 594–599 ms before and
587–592 ms after. Timing starts at navigation and excludes fixture setup.
`TestBrowserConvIndexRealIndexedDB` checks an older control, both repairs
on the same row, an idempotent reload and no whole-outbox read on load.

The saved device now starts its normal two message reads while loading
the skin. This reuses the local list path below (TDLib `03220f6b`).
Only the tab holding the exclusive device lock can reuse the results.
The first overview consumes them once, and still reads current membership
and attention. An intervening write, read failure, stop or two seconds
without a list discards the preparation. Joining a device skips it.
`TestBrowserMessengerFieldsEngine` and `TestDeviceBootstrapLocalFirst`
check those read boundaries and independent chat access. Cached startup,
workspace reconnect and real IndexedDB projection and recovery passed.

In a second pair of held-relay Chromium comparisons in opposite orders,
5,000 mixed rows took 670–788 ms before and 438–468 ms with overlap.
At 500 they took 427–568 and 378–390 ms. At 20,000 they took 1,246–1,344
and 1,114–1,229 ms, still over 1,100 ms from navigation. The selected
chat heading appeared within 15 ms of the tap and the newest row in
463–470 ms at 20,000. These are synthetic phone-width browser timings.

## Reply and quote lookup on browser devices, December 20, 2026

The local reply flow from Telegram Web A `f67a408` and AgentNet's native
`humanReplyParent` use the retained parent. IndexedDB v16 adds a logical
ID index to each message store. One transaction checks both physical keys
and both logical indexes. A hit in another chat still counts when checking
ambiguity. Missing parents check only the current chat for granted excerpts.
Identity continuity, exact grants and deleted context keep their own checks.

In headless Chromium with 50,000 synthetic 1 KiB messages and 102 rows
in the target chat, median physical and logical lookups fell from 2,107
and 2,135 ms to 0.2 and 0.3 ms. A miss took 4.1 ms instead of 1,972 ms.
There were five timed samples before and 25 after. A miss can still read
a whole large chat. The v15 to v16 upgrade took 2.59 s once. A strict
100-row update took 5.5 ms before and 6.1 ms after in this run.

A separate phone-width Chromium run seeded 5,000 saved messages with
v0.11.33 (v13). With the relay held, the update notice appeared at 160 ms
and the first usable chat row at 810 ms from page load. An old tab holding
the database produced instructions at 147 ms. After closing that tab,
the newest saved message reopened offline. `TestBrowserConvIndexRealIndexedDB`
and `TestBrowserEarlierHistoryRetryFeedbackRealIndexedDB` cover old rows,
collisions, scoped fallback and blocked upgrades. Physical Safari is unverified.

## Group membership during browser catch-up, December 20, 2026

MEL-942 keeps the bounded delivery flow from TDLib `03220f6b`. Within
each membership check, the browser uses the same person mapping to
select members and resolve a recovered identity. Each subsequent check
still reads current data. No roster or permission is cached across checks.

For 120 synthetic group messages with one earlier item held, the Node
receiver read 858 person rows instead of 1,338. Total store reads fell
from 1,860 to 1,380. All 120 pushes were acknowledged without fetching
another page. This measures work saved, not end-to-end latency.
`TestMEL736OneBrowserParity` checks recovery and counts the person reads.

## Keep an emoji press through a refresh, December 20, 2026

Comic and Office keep the existing frimousse picker and the Telegram
Web A `f67a408` local composer flow. React was replacing the whole
grid when the picker redrew, even if the glyph stayed the same. The
three grid components now keep their identity. No wait or retry was added.

In Chromium with writes held for 1.1 s, toggling the tone menu over a
loaded grid detached the original cell at 390, 360 and 320 px before the
fix. After the fix the same cells survived at all three widths and 1440 px.
The tagged test matched a trusted click on each cell with the picker's
selection callback and the exact glyph inserted into the current draft.
Feedback took 6.4–9.9 ms. The browser runner observed completion in
68.5–76.5 ms. Picking a glyph needs no server write. The reaction
preference and pending reaction tests also passed.

Installed hosts now prepare the bundled Twemoji font alongside the existing
emoji data on composer focus or hover. Both run in the background. Browser
devices still load the font on demand. Skins without Twemoji keep the system
font. In six cold picker opens per build on Linux WebKit with a simulated
installed host, the median first frame callback moved from 168 to 111 ms
and the first grid from 220 to 142 ms. With emoji data held for 250 ms the
picker opened in 72 ms and populated in 349–362 ms. The Chromium held-write
pass covered 191 composer actions across five cells. Native macOS timing
needs a separate run.

## Chat list, search and New chat, December 20, 2026

Comic and Office retain the local list and immediate navigation flow from
Telegram Web A `f67a408`. Each directory snapshot supplies a device lookup.
The first matching person still owns a shared address for display. A known
person matches a DM by identity only. For older contacts without a person
ID, New chat chooses by conversation rank across all their devices.
Separate signed conversations stay accessible. No index survives its input.

In Node with 1,200 synthetic people, median list projection fell from
47.98 to 11.78 ms and presence lookup across those rows from 71.13 to
0.30 ms. A separate New chat test with two devices per contact fell from
62.93 to 1.96 ms. Its 100-person case fell from 0.67 to 0.18 ms. Reversing
the directory and DM order, stale membership and duplicate addresses were
checked against the prior results or in `TestComicPeopleModel`. These are
model costs. The rebuilt skins passed the rendered people, group, picker,
Office-default and skin-contract checks in local Chromium.

On the earlier `916a8693` host path, a 1.8 s held read for a chat with
20,000 messages left the named header and placeholders visible within
12–37 ms of trusted input in Chromium. The 12 cases covered DMs, groups
and agent threads in both skins at 1440 and 390 px. Other controls took
12–70 ms. No messages were marked read during the hold. Switching before
release showed no abandoned content. Newest rows appeared 135–282 ms
after release for chats still open. This used synthetic host responses.

## Choices during a slow save, December 20, 2026

The same local choice and reconciliation flow from Telegram Web A
`f67a408` applies to agent setup, native answers and device decisions.
The requested action changes at input. Only the host can confirm it.

| Action | Feedback | Confirmation and recovery |
|---|---|---|
| Create or turn on an agent | The sheet names the agent and requested change. | The host confirms the setup. A refusal leaves the editor available. An old save cannot dismiss a reopened editor. |
| Turn off | The selected row says Turning off. Its switch and default choice wait. | Concurrent changes on other rows keep their own state. A refusal restores just that switch and reports the reason. |
| Use as current or disable a saved setup | The button names the pending change. | The setup list updates from the host. Local selection and catalog publication are separate writes. |
| Respond to a native request | The pressed button names the approval, denial, cancellation or answer being sent. | A lost answer offers retry with the original payload and ID. A saved answer does not prove completion. |
| Approve or refuse a device | The request leaves active attention and appears under pending decisions. | A refusal restores current attention unless a newer decision superseded it. |
| Reopen a topic | The closed state leaves immediately while the save is pending. | The authoritative projection restores or confirms the change. |

The tagged Chromium runs for agents, review, profile and topics used
1440 and 390 px, with 320 and 360 px too for topics. For 17 actions
(36 samples in each pass) the trusted pointer event to visible feedback
took 1.5–14.9 ms normally and 1.4–13.2 ms with each write held 1100 ms.
The longest held completion took 2358 ms. These are synthetic host timings.
The fixture now checks the local state first and still requires the exact
completed outcome. `TestInstantFeedbackRendered` exercised two independent
turn-offs, tab changes and one refusal. `TestDeviceDecisionsRendered` and
`TestLocalChangesRendered` exercised rejection and newer state. The platform
workflow runs held workloads in separate groups and requires their PASS lines.

On Android WebView and Chromium at 320 × 592, the previous denial status
fell below the visible card. With the label on the pressed button, all 93
Review rows passed in Chromium at 320, 390 and 1440 px with writes held.
Trusted input to pending denial, approval or retry took 1.3–3.5 ms.
The simulated results took 1188–1411 ms.

## Browser projection and quiet client work, December 20, 2026

MEL-646 reuses the existing TDLib `03220f6b` and Telegram Desktop
`5ff61571` history windows. The browser DM route now supports the same
bound, anchor and offset as Go. A 50-row response from a synthetic
20,000-row chat was 34–41 KB instead of 13.7 MB. It still reads the chat
for ordering, topic summaries and the first unread anchor. Unbounded
callers still receive the full history. The browser resolves reply chains
once and orders deep chains without recursive calls. A synthetic
6400-message linked topic went from 1563–1688 ms to 8 ms in the local
projection probe. `TestBrowserTopicsMatchGo` covers deep history.

When one sync event refreshes the list and open chat together, the browser
uses the list's selected conversation rows once, following the same scoped
update rule from TDLib `03220f6b`. An independent open never waits for
an unfinished list. A failed list read falls back to the conversation index.
`TestBrowserMessengerFieldsEngine` and `TestBrowserReadSyncAttention`
check isolation, failure, and identical DM and signed group results.
In Chromium with real IndexedDB at 390 × 844, six interleaved warm samples
per build gave median chat API times of 350 → 204 ms at 5000 messages and
1463 → 848 ms at 20000. With 100 selected and 9000 unrelated rows the
median was 264 → 263 ms. All paired responses matched byte for byte.
These are synthetic API measurements, excluding rendering.

The first tap in the browser tab holding the exclusive workspace lock can
also use the completed list's raw message rows. A weak reference makes this
one use optional. A new UI sequence or an inbox or outbox write invalidates
the rows. The tap reads membership and attention again. Later taps, actions
and stores without the lock read independently. The real IndexedDB test
`TestBrowserConvIndexRealIndexedDB` checks invalidation on write, including
before the first await and on deletion. The messenger fields test checks
one use, changed sequence, collection and a message arriving before notice.

In three interleaved Chromium runs per build with synthetic data on real
IndexedDB and an unanswered relay, the named shell appeared in 15–16 ms
at 390 × 844. At 20,000 messages the median tap to newest visible message
went from 1,006 to 360 ms and the second read from 705 to 37 ms. At 5,000,
the median tap to newest went from 417 to 303 ms. Cold launch to the list
still took 1,092–1,271 ms at 20,000. Collection can forfeit the speedup.

Go membership lookups use the existing reader before a DM write. In the
held-writer diagnostic the number of writer acquisitions fell from 10 to 1
for QueueSend and from 19 to 1 for SendConv. The durable save remains.
In 10 synthetic scheduler checks with 8000 ordinary inbox rows, the sparse
receiver setup index reduced logical reads from 56.9 MB to 24.7 KB.
A missing local message for a synced reminder now uses the logical and
physical ID indexes, then checks the author and conversation. In a synthetic
6000-in, 6000-out store the lookup went from about 25 MB to 116 bytes of
logical reads per check. Neither probe identifies the cause of CPU use on
an installed device.

## Reconnect and notification of new messages, December 20, 2026

MEL-546 and MEL-942 reuse the existing TDLib `03220f6b` push and bounded
delivery flow. In the five loopback Go and Node backlog cases a reconnect
after acknowledgements, with one new turn waiting, produced exactly one
stream delivery, admission attempt, inbox write and receipt ID. The turn
was stored and acknowledged in 113–119 ms. Cases covered groups and DMs,
including files and both DM acknowledgement forms. When the first DM
acknowledgement was deliberately dropped, the Hub replayed that turn
alongside a new one. Only the new turn entered admission or wrote the
inbox. The old file had one initial fetch and none on replay. Both turns
appeared once in the conversation view and both receipts cleared in
220–223 ms in the integrated loopback run. Physical phone timing is open.

The sender queues a one-blob archive descriptor and its upload proof in
one durable commit. If queueing fails, retry uses the already uploaded
blob and the same descriptor. The network handover fence stays in place.
The reader and history recovery look up each unique carrier ID once
then check its actual state from the same covering index. In a synthetic
30,000-carrier store with 5,000 read marks, the read sync sweep took
33–35 ms. The warm history seed query over 12,000 copies went from
37.0 to 14.5 ms median across eight paired runs. Storage uses SQLite FULL.
`TestReadSyncBoundedBatchRecovery` checks the plan and delivery recovery.

In a 6,000-row sync run on native Windows at `682f245d`, first useful
history took 1.358 s and live delivery p50/p95/max was 135/252/769 ms
across 386 sends. Linux ext4 peaks were 144 and 140 ms. Three Linux btrfs
runs peaked at 1,414, 372 and 745 ms. A separate traced 1,255 ms stall
overlapped slow log syncs in all four stores. The 1,100 ms limit remains
unchanged. These timings measure delivery and leave the outliers open.

Two more native Windows jobs used identical copies of that test on both
volumes of each runner. With C first at `0d23409f`, live delivery peaked
at 6,600 ms on C and 152 ms on D. With D first at `49552e60`, the peaks
were 248 ms on D and 2,646 ms on C. First useful history took 800 ms on D
and 10.44 s on C in the second job. Separate runs of 160 durable 4 KiB
writes before and after that test had medians of 0.19–0.21 ms on D and
2.59–2.65 ms on C. Storage latency matters. Neither fast-volume pass
clears the failures on the default volume. SQLite still uses FULL.

## Keyboard setup and recent agent choices, December 20, 2026

Comic and Office share the setup controls. Using the local response then
reconciliation pattern from Telegram Web A `f67a408`, the pressed button
shows the pending action and ignores duplicate presses. A refused operation
leaves keyboard focus available for retry. A completed step moves to its
heading. A successful share removes its own trigger, so Done takes focus
only if the reader was still there. A second confirmed default replaces
the first confirmation on screen. Other notices and errors stay independent.

`TestComicDefaultAgentSetupRendered` reproduced focus falling to the page
and contradictory defaults. In Comic with Chromium at 1280 and 390 px,
Enter to visible pending state took 3–10 ms for Find them, Check again,
Review changes, Apply changes and the phone's Share again path. Delayed
responses, duplicate Enter, refusal, retry, Tab and a deliberate focus
move were checked separately. These timings measure the rendered controls
in a synthetic setup, without running a real agent.

## Opening a chat once and reading earlier messages, December 20, 2026

Comic and Office reuse Telegram Web A `f67a408` local updates
and reconciliation flow. The pane gets its key on input, using the known
agent or the thread ID. Receiving the exact root verifies the destination
and fills that pane. It used to animate a second copy of the chat over the
first. `TestComicPanelLayoutRendered` and `TestComposerResizeRendered`
check every frame for one composer, including a link opened before the
agent appeared in the overview. Neither the phone nor desktop shell needs
to subscribe to every incoming chat view to choose that key.

For MEL-646, wheel and touch scrolling retain Telegram Desktop `5ff61571`
edge preloading. A focus scroll from Tab or Shift+Tab now leaves **Earlier
messages** in view. Enter or Space adds 80 rows and puts focus on the
reading anchor. `TestTimelineNavigationRendered` verified both directions in
Comic and Office at 1440 and 390 px. Chromium with touch emulation at
390 × 844 and 10× history completed 50 page presses with zero anchor drift.
The slowest of the 61 actions took 88.2 ms to show feedback. The separate
mouse history and workspace runs at 1440 and 390 px used normal history
and peaked at 42 ms across 90 actions. A preference is ready for the next
action only once the control accepts input again.

The integrated Chromium checks also re-ran the previously failing paths.
`TestQueuedSendRendered` delayed roster freshness, showed the queued send
in 138–272 ms and removed it on Cancel in 49–50 ms. The exact row stayed
cancelled across reload. `TestTextPreviewRendered` opened the viewer in
34–244 ms, waited separately for content and checked the original bytes
after a decoding error. Review offers Mark as handled only for an explicit
host resolve action. Follow-up retry retains both files and the newer draft
after releasing temporary staging slots. These runs used synthetic data
and do not qualify physical devices or all controls.

## Immediate feedback during sync, December 19, 2026

Comic and Office reuse Telegram Web A `f67a408` (apply locally, request,
reconcile), the per-chat mute flow in agentnet-skins `9d9bab5`, and the
existing exact message destination and viewport read checks. With the
host held, mute, default selection and Review navigation previously
left their original state on screen for more than five seconds.

| Input | At input | Confirmation or recovery | Evidence |
|---|---|---|---|
| Chat menu → Mute notifications / Turn notifications on | The header says Muting or Unmuting and the menu reverses. | One write at a time per chat. The confirmed value survives a failed refresh. A refusal restores the current setting and explains why. A newer tap still takes effect. | `TestInstantFeedbackRendered`, 37–135 ms |
| Agents → Use as default | The Default tag moves and the summary names the pending choice. | The host's selected agent wins. Switching tabs keeps the pending choice. A refusal restores the confirmed tag. | `TestInstantFeedbackRendered`, 35–60 ms |
| Review → Unread message | The chat header replaces Review while one exact read checks the bound message. | Only a matching author, logical ID and location may open. Failure returns to Review. Back discards a late answer. | `TestInstantFeedbackRendered`, 37–50 ms |
| Open exact topic or device thread link | Show its destination while checking availability locally. | Only the verified destination may change the draft or visit. A later tab selection wins. | `TestConversationLinkStore`, `TestConversationLinksRendered`, `TestInstantFeedbackRendered` |

Times above are Chromium input to visible DOM in a held-host fixture at
390 and 1280 px on ThinkPad. Unrelated controls responded in 40–52 ms.
These tests also exercised refusals, stale reads and repeated input.
They do not measure real relay confirmation or physical device rendering.

### Permissions, trust and guest controls

The same local update and reconciliation flow applies to restricted actions.
Only the host can grant access. Comic and Office keep the existing confirmation
and switch the specific control to its pending state on input.

| Input | At input | Confirmation or recovery |
|---|---|---|
| Permissions → automatic answers on/off, tasks on/off, separate permission removal | Disable only that pending grant and show Saving. A matching device header names the pending action. | Read the saved list before enabling the row. A refusal restores it with the reason. |
| Device header → automatic answers or task permission | Show the requested change in the header. | The matching Permissions row stays busy across navigation until readback. |
| Trust the new identity | Show Trusting and prevent a second request. | Refusal keeps the comparison open for retry. |
| Settings → service or bot | Show Saving as a service or bot and disable conflicting person setup. | Show the service card only after a saved role is read. Refusal restores setup. |
| Held back → archive group or copy, check changed identity | Show Archiving or Checking on the selected control. | Refresh the retained records or show the identity comparison. A refused write leaves the notice available. |
| Chat → Dismiss | Keep Dismissing on the selected participation. | Only the exact dismissed record triggers the dismissal notice. An independent departure releases the control for the next guest. |

`TestTrustPermissionRendered` in Chromium at 1280 and 390 px used real
pointer and keyboard input. Pending changes took 31–81 ms, unrelated
controls 26–99 ms. Removing the outgoing confirmation fade reduced the
next Comic click from 233–237 to 27–31 ms. Escape restored focus and sent
no write. Changing tabs kept the pending choice. One successful change
read the overview and grants once each. The fixture covers automatic
answers from both locations, own tasks, service setup and grouped archive.
`TestTrustComparisonRendered` covers trust refusal. `TestComicPhoneRejoinRendered`
covers the pending dismissal and independent departure.

In the permissions latency fixture at 1440 and 390 px, four grant toggles
with 1,100 ms held writes showed feedback in 3–16 ms. The synthetic host
answered after 1,127–1,132 ms and the confirmed row appeared after
1,134–1,145 ms. Normal runs measured 4–19 ms and 39–77 ms respectively
for feedback and the confirmed row. The slower host is deliberate.

### Relay storage and quota

The held-write workload now includes Storage. Comic and Office use the
same pending and reconciliation pattern as the Telegram Web A flow above.
Reviewing a move or disconnect closes the sheet on confirmation. The
card says Starting move or Disconnecting until the relay replies. A refusal
leaves Drive connected and enables retry. A quota review stays open and
shows Saving without a previous success notice. After 30 seconds without
an answer it allows Cancel and warns that the change may still apply.
A late answer refreshes usage only.

At 1440, 390 and 320 px in Chromium, 63 trusted actions in the Comic
Storage workload met the bound. The two Drive actions and quota save
showed pending in 2.6–14.5 ms and the held synthetic result in
1,175–1,204 ms. `TestRelayAttachmentStorageRendered` and
`TestStorageManagementRendered` check reversal, retry and the silent
host case with a simulated clock. No live storage setting was changed.

### Typing, Send and saved work

Comic and Office keep the Telegram Web A `f67a408` flow above. The text
of a draft saves at input. Only changes to retained sends, the current
identity or a loaded chat need to update the recovery banner. A reload
after an older tab wrote drafts reads the map and its matching sighting
once, down from 69 reads for 32 chats. Every mirror round still takes a
fresh snapshot. An original remains recoverable if its ID appears only
in another chat.

In `TestComposerLatencyRendered`, real Chromium keys with 100 other
drafts and 0 or 40 retained originals used no storage key scans (previously
206–288 per key), up to two reads and one write. In all 24 writable
combinations the pending bubble appeared and the field cleared in 70–464 ms
at 4× CPU slowdown. A double tap or double Enter took 56–156 ms and posted once.
Success, refusal and a lost answer preserved the next draft. Retry used
the same ID. The other eight cases checked a read-only device conversation
kept the draft and posted nothing. The fixture used both skins at 1280
and 390 px, 1,000 messages, sync every 250 ms, and a held synthetic host.

A separate 390 px Comic DM check matched the actual text-area pixels
before and after 12 spaced keys, eight during sync. Median and maximum
were 28 and 63 ms in headed Chromium on a private Wayland display, 29
and 296 ms headless. Rapid typing event timings in the matrix were more
variable (up to 968 ms at 390 px). Neither check measures a physical phone.

### Native chat refresh during receipt processing

An ACK and its retry generation only track local transport work. They
previously marked the chat dirty again. `TestViewDirtyNamesTheScopeOfEveryWrite`
checks that confirmation, reset and a generation change alone leave the
chat alone. A simultaneous content edit still refreshes it.
`TestViewInboxUpdateColumns` checks every inbox column against the trigger.

### Live delivery during an archive transfer, December 19

These changes reuse TDLib `03220f6b`'s bounded receipt batches
(`SessionConnection.cpp:897–910`), durable local send and yield between
catch-up slices (`UpdatesManager.cpp:2165–2180`). The Hub shares a
SQLite FULL commit between up to eight already queued ordinary writes.
The first write starts without a batching timer. Each request keeps its
own validation and rollback. The stream and success response follow
commit. Text sent by the immediate queue removes the admitted prefix in
the same transaction as its outbox rows. Unchecked and failed work stays
queued. Mixed dispositions use separate receipt batches. Attachments
that require individual retention decisions keep their individual path.

The sender sizes the next history slice from row work. Waiting for a
writer and syncing a commit still count towards the rest between turns.
A cheap backfill can combine two 50-row slices when the device supports
archives and no individual copies are waiting. Live arrivals, recent
history, context and deferred reads retain the ordinary limit. A full
arrival page takes priority. The archive staging limit remains one
200-entry part. The source index skips replication carriers while the
full logical-ID index and lookup behavior are unchanged.

On the ThinkPad, two 6,000-row BTRFS runs before the larger slices
drained in 36.3–36.4 s. A trial with the larger slices took 24.2–24.8 s.
The first integrated run took 26.9 s with a 37 ms median and 89 ms p95.
Its 1,249 ms maximum failed the 1,100 ms ceiling. In a separate Windows
diagnostic, long database flushes coincided with delayed commits in
several stores. A 5,380 ms maximum also failed. These results motivate
the change and do not establish release qualification.

### Browser reconnect and paging

The newest-first and on-demand history flows below also apply to the
browser. While the receiver is catching up, publish committed changes in
short slices. A chat reads its pending or unavailable pages from a
conversation and state index in IndexedDB v15. Each archive pass keeps
only enough completed pages per chat to cover the recent window.
For 10,000 completed and 10,000 waiting synthetic pages, three warm
Chromium passes fell from 1,000–1,193 to 225–283 ms. An unrelated chat's
lookup fell from 186–226 to 1–7 ms.

In Chromium with real IndexedDB, `TestBrowserCatchupFeedbackRealIndexedDB`
showed the committed turn after 240 ms during a 42-turn backlog (previously
1,797 ms). In `TestBrowserEarlierHistoryRetryFeedbackRealIndexedDB` a held
fetch returned loading in 5 ms, another chat opened in 6 ms, a send queued
in 13 ms and a failed fetch was reported in 4 ms. The retry imported the
same retained page and released it after commit. An old connection blocked
the upgrade explicitly. After it closed, retry preserved the catalog.
The test covers another connection's updates, deletion boundaries and a
single warm catalog scan. These are local test measurements.

A local edit or navigation no longer consumes the first arrival's instant
refresh. A local action that actually flushes queued arrivals still
advances the 250 ms catch-up cadence. `TestBrowserEngineParity` checks
this boundary, scoped chat sets and broad changes. A failed on-demand
page stays retryable on an ordinary background wake in the native core
as it already did in the browser. A reader's explicit retry clears the
error for that request. The 650-message fixture uses a simulated outage.

### Cached browser startup

The cached-first flow uses the same local-first approach as Telegram
Web A `f67a408` and AgentNet's existing package host. Local chats are usable
while the relay is unavailable. A late skin list updates the chooser.
Only Comic and Office have fixed, tested package paths. A delay cannot
authorize an installed package. Late document rules still supply fonts.

In Chromium at 390 × 844 with 500 saved messages, the same animation-frame
probe measured the first visible, hittable chat row. With both manifests
delayed by 1.8 seconds the row took 2,299 ms before and 653 ms after.
Holding the catalog alone gave 2,074 and 550 ms. Holding document rules
gave 2,066 and 364 ms. These are single local runs, with a synthetic
device and real IndexedDB. `TestDeviceCachedStartupRendered` checks that
the entry starts before both late answers and the late catalog loads.
`TestOfficeDefaultRendered` checks a fresh profile and a saved Comic
choice when both requests hang.

In six alternating runs per build with 5,000 saved messages and a held
or refused relay, the median attention read fell from 84 to 9 ms.
The median tap to newest message fell from 646 to 588 ms. For 50 chats
of 100 messages, the latter was 306 and 308 ms. `TestBrowserConvIndexRealIndexedDB`
checks missing, interleaved and dense marks in the requested order, including
duplicate keys. A single read transaction covers the bounded key probe and
value reads. This does not establish physical Safari startup time.

A further three alternating held-relay runs compared `a3dfd6b9` with
one signed-root parse per DM view and one lookup per visible topic
message. On the same synthetic 5,000-message chat the newest message
appeared 503, 516 and 561 ms after a tap before the change, and 394,
405 and 446 ms after. The root check no longer scales with the number
of messages. `TestBrowserMessengerFieldsEngine` checks the action lists
and root reads. This remains a whole-chat IndexedDB read.

### Navigate a long conversation while history arrives, December 19

The timeline follows Telegram Desktop `5ff61571`'s
`HistoryWidget::preloadHistoryByScroll` and TDLib `03220f6b`'s exact
local message lookup. A notification or reply opens a small window at
its target. Previously opened rows stay mounted. Scrolling towards a gap
reveals the adjacent rows and keeps the reading position. An explicit
**Earlier messages** press takes priority over automatic preloading
and reveals up to 80 groups. Automatic preloading alone gave some presses
only 16 groups. The signed order and read-visibility rules still apply.

In `TestTimelineNavigationRendered`, jumping from the first of 4,000
messages to 3,992 previously drew all 4,000 and took 1,279 ms. A subsequent
order correction could draw 2,077. With the gaps in place, Chromium at
1440 and 390 px showed 3,992 and then 2,000 in 15–65 ms from pointer down
to a visible row on an animation frame. At most 101 rows were mounted
at either landing. The test approaches both gaps, checks less than 2 px
of drift, then deletes and moves boundary rows. Draft, tab stop, visited
rows and uniqueness are checked separately. These are local fixtures.

### Message rail and wheel input during catch-up, December 19

The rail keeps the T3 Code `03e9365d` pointer and keyboard mapping
described below. A zero-height rail now leaves the resize target in place
without building ticks or observing rows. Visible strips reuse their
positions and message IDs during hover. In Chromium at 390 px the old
rail built 6,400 hidden ticks for 6,400 messages. The new one built zero.
Across six local page loads per build split between Comic and Office,
the median first animation frame with a mounted row was 320 ms before
and 298 ms after. At 640 messages it was 269 and 267 ms. This includes
fixture startup. It does not time screen presentation on a physical phone.
`TestMessageRailRendered` also checks a wide window after narrowing and
widening, including the lit final strip, hover, keyboard and pointer jumps.

For the Telegram Desktop scroll path above, the tagged Chromium history
workload puts a real upward wheel over the timeline. Its own scroll
handler must run and older rows must appear above the retained rows.
At 1440 and 390 px with 400 and 4,000 rows, the four runs took 72–76 ms
from driver request and 38–43 ms from the browser event timestamp to the
observed change. The two intervals include different amounts of input
dispatch. Only Chromium mouse input has this proof. The reconciler keeps
history scales and repeated runs separate. A failed run still blocks
the definition. An earlier 4,000-row desktop run on the prior rail hit
the 20-second workload limit at press 47. No timeout was raised.

### Back after reading earlier messages, December 19

Keep the same Telegram Desktop scroll preloading rule above. Only the
active reader asks for a page. On Android 16 with 650 synthetic messages,
the first unread row was 401. A swipe fetched one encrypted page after
the source went offline. Latest showed row 649 and a new live message.
With the relay then stopped, the local queue was empty before Back and
had an extra page request immediately after Back, before reopening.
The old card was still mounted during its exit. Its scroll position reset
to zero and the scroll handler treated that as a request for more history.

The exiting card now detaches that handler. In Chromium at 390 px,
`TestReadScrollRendered` drives the phone card from unread to Latest,
Back and reopen. The previous build queued one extra request. The new
one queues none. An intentional swipe or Earlier messages still loads a
page. A durable pending request shows “Waiting for connection to load
earlier messages…” when the directory is stale. A current connection
restores the loading text. Older relays without directory support retain
the loading text. An actual failure keeps Try again. No retry or polling
was added. The fixture covers all three directory conditions, refusal,
retry and a late reply after the page arrives.

On the T3 Android 16 emulator, build `24c251d9` repeated that sequence
with 650 messages. Two initial body fetches brought the recent window.
One swipe after the source stopped fetched one more page. Latest
returned to the new live message. After the relay stopped, the queue
still contained zero pending pages at Back and on reopening at row 201.
Another swipe queued exactly one page and showed the connection wait.

### Open a file while another picture loads

Text previews use the same immediate viewer as CSV and PDF. The viewer
names the file while the read runs. Closing it discards late answers.
A read failure offers **Retry**. Binary data shows the reason and keeps
**Download** available. The loaded bytes stay unchanged. In the picture
viewer, cancel or Escape now closes just the crop editor. No photo save
is sent on cancel. Loading another photo during a press defers following
the bottom until release, so the pressed control stays under the pointer.

`TestFileChipTextPreviewRendered` held the read for 1.6 s at 390 and
1440 px, closed before completion, downloaded another file, retried a
failed read and checked the original bytes. The delayed photo used to
move Preview by 341 px. The regression allows less than 2 px and checks
bottom following after release. In a tagged Chromium run the opening
state appeared in 9–10 ms and retry in 2–3 ms. `TestPersonPictureRendered`
checks cancellation returns to the viewer. Zoom, reset and cancel took
0.8–5.3 ms with trusted input. These times exclude the OS file picker.

December 20 follow-up. The bottom guard alone missed two cases. The
thumbnail could collapse from 148 to 2 px before decode. Even after
retaining its placeholder, a wide photo could shorten the scroll range
and move Preview by 91 px. Comic and Office use the same timeline press
guard for both changes. The image still decodes during the press. Only
its resize waits for release, cancellation or loss of focus. The rendered
Chromium test holds a real mouse press through portrait and landscape
decode, checks both the picture and Preview stay within 2 px, then
requires the original viewer, the final image shape and the latest row.

## MEL-646 older messages from the server, MEL-942 reconnect, December 18, 2026

Counterpart: Telegram loads a chat's newest messages first and asks the
server for an older slice only when the reader nears the top (TDLib
`MessagesManager::get_history_impl` behind `getChatHistory`; Telegram
Desktop `HistoryWidget::preloadHistoryIfNeeded` /
`preloadHistoryByScroll`, already recorded below at `5ff61571`). AgentNet
reuses its signed, end-to-end encrypted history archive parts and Hub blobs:
plain history text is packed as pages of one chat (at most 200 messages,
1 MiB), and the page's chat and send-time range ride in the descriptor's
encrypted attachment name, so no capability or protocol version changes and
older readers import pages as ordinary parts. The receiver records and
acknowledges a page at once; the ciphertext stays on the Hub, so a page is
readable while every other device is offline. Without asking, a reader
fetches only a chat's recent window: its newest pages, judged by range
(whatever order descriptors were admitted in, ties counting as recent),
until one page of rows (200) is in; older pages come one per request. Live
messages never wait for this and never hide recent history.

| Control | Immediate local change | Completion | Failure | Evidence |
|---|---|---|---|---|
| Scroll to the top / **Earlier messages** row (`data-part="older-history"`) | row shows "Loading earlier messages…" on input, before the request returns | one page lands above the anchor through the usual change events; the row returns to Earlier messages or disappears when none is left | "Couldn't load earlier messages" with **Try again** (retries the same page) | Go `TestHistoryPagesOnDemandWithSourceOffline`, `…LateImportKeepsReadStateScopeAndRestart`; browser `TestBrowserHistoryPages`. Rendered Comic on ThinkPad Chromium at 390 and 1440 px, cached 1- and 20-message chats, with an intentionally blocked provider: loading feedback 5–15 ms, anchor drift ≤0.016 px. Other controls stayed usable; stale receipt, failure, retry and one-page behavior passed in `TestReadScrollRendered`. |
| Open a chat whose first screen is not full | cached rows and **Earlier messages** show immediately | an explicit request fetches one older page | same retry row | `TestReadScrollRendered` verifies that opening and completing a page do not start a further request automatically. |
| Page the server no longer holds | — | row says the earlier messages are unavailable; no retry loop | — | `TestHistoryPagesDeletedChatAndGonePage`, `TestBrowserHistoryPages` |

Reconnect with a large backlog (`TestReconnectBacklogKeepsLiveMessagesForeground`,
ThinkPad, real Hub and daemons in process, one chat, live message sent by a
person every ~100 ms during catch-up and measured to the phone's store):

| Backlog | Parts | First useful message (chat's newest) | Live lag while draining p50 / p95 / max | Idle live lag p50 / max | Bulk drain | Parts packed |
|---|---|---|---|---|---|---|
| 600 | pages | 283–413 ms | 14–15 / 19–25 / 63–66 ms (n≈40) | 21–59 / 23–158 ms | 4.6–5.7 s | 2, 200, 200, 198 |
| 6000 | pages | 2.7–2.8 s | 19–20 / 48–61 / 146–257 ms (n≈520) | 26–29 / 32–36 ms | 1 min 15–19 s | 3, then 29 × 200, 197 |
| 600 | eager only (`AGENTNET_RECONNECT_EAGER=1`, before pages) | 308 ms | 19 / 30 / 78 ms (n=45) | 20 / 27 ms | 5.5 s | 2, 4, 16, 32, then 50s |
| 6000 | eager only | 3.5 s | 31 / 119 / 331 ms (n=435) | 40 / 49 ms | 1 min 12 s | mostly 50s |

Ranges are two runs each on the same ThinkPad; one chat only (a many-chat
backlog, where each chat's pages are their own blobs, is not measured yet).

The table predates the Go receipt-lane fix. A ThinkPad probe on the same
6,000-row fixture confirmed that the source started its stream request at 26 ms
and took 2.82 s to reach its first upload while the sync worker waited
for the receipt backlog. Letting receipts use their existing background
lane brought first upload to 91 ms and the newest message to 163 ms
(2.86 s in the prior probe). These are single-run diagnostic timings
through the newest message. `TestHistoryArchiveRecentPageWhileReceiptStalled`
holds the source's receipt at the Hub, waits for the newest page, then
releases the receipt and checks that it settles. The browser already
starts its receipt worker asynchronously. The TDLib ack batching and
catch-up slice references below still apply. Bulk drain measures the
source's catch-up of every copy. A chat's first page ships immediately,
and later pages are packed full or at the chat's end.

Buffered Go receipt events now share one durable commit, including their
stream cursor. The rollback regression checks that a failed receipt in the
middle leaves every receipt and the cursor unchanged for replay.
On `b27d9577`, the 600-row ThinkPad tmpfs run passed with 307 ms to the
newest message and 79 ms maximum live lag. On the ThinkPad SSD, the
6,000-row run reached the newest message in 354 ms but hit 1.693 s maximum
live lag. A traced SSD rerun also exceeded the 1.1 s bound and showed
overlapping disk waits in client outbox and receipt commits, Hub message
and ack commits, and archive spooling. The same Windows fixture and disk
failed three of five 600-row runs, with maxima of 2.051 s, 3.841 s and
9.422 s. [Windows CI](https://github.com/misunders2d/agentnet/actions/runs/50474897966)

An isolated Hub acknowledgment batching candidate (`c8256a1a`) reduced
acknowledgment commits about 2.2× on the ThinkPad SSD. All three 6,000-row
runs still exceeded 1.1 s, as did two of five 600-row runs on Windows
(1.113 s and 8.062 s). The candidate stays on its own branch.
[Candidate Windows CI](https://github.com/misunders2d/agentnet/actions/runs/50477932673)

A separate ThinkPad SSD probe kept the 6,000-row fixture and used the
app's `QueueSend` entry point. The receiver stored the newest history
message in 499 ms and measured live delivery at 51 ms p50, 125 ms p95,
and 1.443 s maximum. Both send paths therefore miss the live-delivery
gate under disk-backed catch-up. The qualification test is unchanged.

Go and browser sources both page group and topic turns. Group proofs,
contexts and copies with embedded files travel in eager parts.
Pages are selected per chat, so a topic can fetch a page whose turns
belong to other topics in that chat. Pages whose send-time ranges tie
within one second are judged equal. The receiver checks the primary
chat of a continuity family.

The T3 Device Android 16 reconnect check passed on ThinkPad. A disposable
linked Android app built from `45297f4b` reconnected to a local Hub with
650 synthetic history messages and displayed the latest message and a new
live message. The Hub served two encrypted page bodies for the recent
window. After the history source shut down, one upward swipe made the
Hub serve exactly one more page body, and earlier rows appeared in the
Android WebView.

Retention (December 19, 2026). A reader fetches older page bodies on
request. The descriptor ack asks the Hub to keep the page
(`?attachments=keep`) and the reader releases it after import, when it
ends unavailable or when its chat is deleted (docs/DECISIONS.md, MEL-646
follow-up). Evidence on ThinkPad: Go `TestHistoryPagesHubKeepsThroughCleanup`
(real Hub, 650 rows, source closed: before any scroll, exactly the recent
window's page bodies, 0 on return,
1 after one scroll, exactly the newest waiting page; Hub stopped and
`Cleanup` run with the reader closed keeps every waiting page and removes
the imported one; a release or the chat's deletion lets the next cleanup
remove them), `TestHistoryPagesReleaseFollowsImport` (keep in flight while
the page imports, restart, interim plain acks),
`TestHistoryPagesKeptFileLostOrGone` (an interim device-kept page imports
with no fetch), `TestHistoryPagesGroupProofsWakeHeldTurns` (running daemon,
held group turns appear once proofs import, no manual retry); Hub
`TestKeptAttachmentsBoundAndReleased`, `TestKeptAttachmentsAfterPlainAck`;
browser `TestBrowserHistoryPages` (2 bodies for two newest pages, none for
an older one before a request, one after; keep and release acks sent;
recent-window top-up in distinct and shared seconds).
Limits: an older Hub ignores keep, so its cleanup can still remove a waiting
page (then unavailable); a lost reader never revoked keeps its pages on the
Hub inside the quota; the browser check uses a synthetic relay (the Hub
side is the Go test above).

Recent window (December 19, 2026; candidate run 50411877427, macOS
client shard 1). A newly linked device missed a recent host answer
(`TestAgentTurnsComeOnlyFromTheExactHost`) and recent named-agent requests
and replies (`TestNamedAgentExecutedRequestAuthorship/member_linked_history`);
both reproduced on ThinkPad. Cause: a source's first page of a chat goes at
once with whatever its first paced catch-up turns staged (here 6 newest
rows plus 3 older rows they depend on; no deferred refs), and the next
newest rows went in the next page, whose range was older or tied in the
same second. The reader fetched only a page newer than every imported one,
so they waited for a scroll. Now Go `archivePagesReady` and the browser
`pageWanted` top a chat up page by page, newest first, while fewer than one
page of rows is imported at or above the candidate, as TDLib
`getChatHistory` may return fewer messages than asked and is asked again
(td_api.tl). A gone page, or a finished one of unknown size, counts as
full; a chat with nothing imported goes before another chat's top-up.
Evidence: the two tests above now pass; `TestHistoryPagesRecentWindow`
(tiny first page, distinct and shared seconds, gone/unknown pages, newer
late page, chat priority); `TestBrowserHistoryPages` recent-window segment;
`TestHistoryPages*` with the bound (bodies before a scroll equal the recent
window's pages, 0 on return, 1 per scroll, cleanup keeps waiting pages).

## Browser history catch-up, December 17, 2026

Reuses the TDLib `03220f6b` catch-up slices and live interleave recorded
below. Browser retries give a recent encrypted envelope a turn before
advancing the saved backlog cursor. Verified archive entries notify the
view in batches. The browser follows the Go client's group proof checks
before clearing a superseded context and keeps the newer installed state.

`TestBrowserReceiveResilienceRealIndexedDB` covers priority, cursor wrap
and existing pending rows after upgrade. The group carrier checks cover
stale-context recovery, rejection of a signed fork, and attachment reuse
during send retries. The full-part fixture checks a view notification and
live file upload while import is paused. Physical iPhone Safari still
needs verification.

## Chat filters and group sends, December 17, 2026

The chat filters keep all four labels in one row at the minimum desktop
list width. `TestFilterPillsFitRendered` checks Comic and Office from
240 px desktop columns to 320 px phones, with 14 px text, 44 px targets,
no overlap or clipping, and a working Groups filter.

The browser group carrier tests admit an ordinary message and a signed
dismissal during separate sends. The original send ID survives each
change, and a dismissed recipient gets no copy. A burst of conflicts
also exercises the retry path. Historical agent participation records stay
out of the group timeline, and repeated live records show one dismissal
per participation. The signed evidence remains available to permission
checks. Chromium exercised the real IndexedDB store. The reported iPhone
has yet to run this build.

The macOS Chromium reruns measured the delayed Working notice at 1,123 ms and
1,124 ms at 390 px. The UI now schedules the notice at 350 ms instead of
600 ms, giving the renderer more time to paint. The edit still shows Saving
immediately. `TestComicStatusPopupsRendered` keeps its 1,100 ms deadline and
checks the dismissal, held write and retry behavior.

## Review, history and direct topic Undo, December 16, 2026

In the [Windows Firefox run](https://github.com/misunders2d/agentnet/actions/runs/49853643218),
device Details took 4 ms, but opening Review took 1,799 ms and the history
edit and reaction case took 1,667 ms. A [Firefox comparison](https://github.com/misunders2d/agentnet/actions/runs/49859500378)
at 1440 × 960 measured Review at 19, 2,843 and 2,003 ms with the original
font list. Generic monospace took 16, 22 and 18 ms. With the shipping
document stylesheet as well, it took 17, 15 and 21 ms. The 12 history
replays took 92–262 ms. The original history stall remains unexplained.

The shared theme now uses the browser's monospace face for technical text.
`TestNativeApprovalComicRendered` checks both the exact operation in Review
and its computed font. The standalone timing page now loads Comic's
document stylesheet as the skin loader does, including the bundled fonts.
Android already injects the fixture into the running app.

After Undo, the local response and closing sheet can precede the refreshed
topic. The [delayed thread check](https://github.com/misunders2d/agentnet/actions/runs/49855755593)
showed the original topic reappearing after the old completion check.
Both direct move cases now require its current menu and original message
to be visible and the destination message to be absent before the next
click. Immediate feedback is still measured separately.

The [rebuilt package on Windows](https://github.com/misunders2d/agentnet/actions/runs/49862282998)
ran each Firefox case three times at each of 1440 × 960 and 390 × 844.
Across those six runs, local feedback took 22–30 ms in Review, 4–6 ms
in device Details and 93–180 ms for the history edit and reaction. The
corresponding paint checks took 37–63, 30–47 and 138–210 ms. These are
local observations, independent of delivery or approval.
[Chromium on Linux and Windows](https://github.com/misunders2d/agentnet/actions/runs/49862224026)
also passed the device and native approval regressions.

All 24 Chromium and Firefox topic cases at 320 and 360 px passed both
Undo paths. Across 48 Undo actions, local feedback took 0.6–3 ms and
the fixture's confirmed result took 27.4–118 ms. The next menu opened
on the exact source topic in all 24 cases.

## Device key disclosure on Windows Firefox, December 16, 2026

Opening **Details** on an incoming device request took 1,351 and 1,331 ms
in two full Windows Firefox runs. The disclosure is local. It makes no API
call and leaves the approval decision untouched.

The [cold-start comparison](https://github.com/misunders2d/agentnet/actions/runs/49849904409)
used Firefox 155 at 1440 × 960 with Comic's document stylesheet. With the
named font list, three of four expansions took 1,303–1,447 ms. Using
the browser's generic monospace face for the same fields took 4–5 ms in
all four. The existing Details control, field sizes, wrapping and selection
stay the same. The comparison isolates the font choice without identifying
which browser operation blocked.

On [eight fresh Firefox launches](https://github.com/misunders2d/agentnet/actions/runs/49852124972)
with the rebuilt Comic package from `24c598be` and the original timing
fixture, `devices.details` showed the expanded state in 3–5 ms. The
two-frame check took 30–61 ms from input. These times exclude browser
startup. `TestDevicesHistoryDetailsRendered` also checks selectable
monospace keys and history counts at 390 and 1280 px in Chromium.

## MEL-931: Mousewheel scrolling stalls when Comic reveals earlier messages on Linux WebKitGTK — unreleased (next after `v0.11.30`), December 16, 2026

Owner report (`MEL-931`): mousewheel scrolling stalled briefly on Linux WebKitGTK whenever Comic revealed an older history batch (`24 → 104 → 184 → 257`), alongside a separate unconfirmed report of tens-of-seconds freezes.

Counterpart and reuse:
- Reuses the already inspected **Telegram Desktop** `5ff61571` (`Telegram/SourceFiles/history/history_widget.cpp`: lines 229–231, 5098, 5410 `preloadHistoryByScroll`) and **Telegram Android** `3de37c8c` (`ui/ChatActivity.java`: lines 3135–3137, 13926–13928) pattern already recorded below (lines 2492–2501): preload older history *before* the reader reaches the top edge, in bounded steps rather than waiting until `scrollTop < 80` and mounting a large synchronous batch at the top wall.
- Adaptation to Comic's in-memory timeline (`Conversation.timeline.tsx`, no backend pagination / `MEL-646` rewrite):
  - An upward scroll loads about 2.5 viewports of history, between 8 and 16 groups per batch. The **Earlier messages** button and keyboard still load 80. Preloading starts within 75% of a viewport of the top edge, clamped to 80–480 px. Direct jumps and focus retain the 80 px trigger.
  - WebKit sometimes returns the old offset immediately after an anchor adjustment. Keep the intended offset until the jump lands or two animation frames pass. This avoids loading a second batch for the same wheel movement. Explicit navigation clears the guard.
  - `useVisibleRows` keeps its `IntersectionObserver` as the window changes. After the initial scan, child-list records identify mounted, moved and removed rows. A delayed callback cannot restore a row that left the log.
  - `FileChip` (`Message.files.tsx`) mounts its preview `<Sheet>` lazily on first open (matching `Message.tsx` sheets) rather than mounting a closed dialog per attachment row; `referenceParent` and `adjacentMessage` (`Message.model.ts`, `Message.tsx`) use the existing `WeakMap` `msgIndex(all)` in `O(1)` instead of `O(N)` scans per mounted row.

| Control or state | Immediate local feedback | Confirmed / failed | Check |
| --- | --- | --- | --- |
| Sustained mousewheel scroll across earlier-message prepends (Linux WebKitGTK 2.54.3, 1428×867, 257 synthetic rows, 37 attachment placeholders, formatted replies, rail visible; plus isolated WebKitGTK 2.50.4 with packaged libs, `v0.11.30` vs `05650e95`) | Preloads 16-group steps ahead of the top edge without hitting `scrollTop = 0`; WebKitGTK 2.54.3 median longest frame gap dropped from **83 ms** (max **110 ms**, with `scrollTop = 0` double-prepends on baseline `47f14172`) to **36 ms** median (**26–76 ms**, in-page control **28 ms** median / **31 ms** max across 3 cold windows, 9 boundaries). Isolated WebKitGTK 2.50.4 with packaged libs (synthetic 257 rows, 37 placeholders at 1428×867, 9 boundaries across 3 windows per build): max frame gap at boundary median **117 → 37 ms**, max **205 → 72 ms**; candidate media + 200 ms sync (1 window): **29 ms** median / **56 ms** max | Anchor drift **0.5–0.75 px** (`< 2 px`); all **257/257** unique rows reachable down to `#1` with zero gaps, duplicates, or page errors; negative control against `v0.11.30` bundle fails cleanly (`80`-row prepend, `192 ms` median / `195 ms` max). Google Colab Chromium `TestReadScrollRendered`: **257/257** unique rows, drift **0.5 px**, boundary max frame gaps **33.4 / 33.4 / 16.8 ms**, in-page control **157 ms** | `scripts/test-desktop-wheel-scroll.py` (`--from-source --windows 3`), `TestReadScrollRendered` (local Chromium 1428×867: `16.8 ms` max gap, `0.28 px` anchor drift; Colab Chromium: `33.4 / 33.4 / 16.8 ms`, `0.5 px` drift, `157 ms` in-page control; wired into `.github/workflows/go.yml` `native-rendered` step 2 of 2) |
| In-page controls during/after sustained wheel scrolling (composer input, Latest button, Earlier focus/Enter) | Composer input responds in **13–21 ms** and **Latest** in **48–92 ms** (WebKitGTK); in-page button responds in **75 ms** (local Chromium) and **157 ms** (Colab Chromium) | No unintended sends (`mutatingCalls: 0`); keyboard `Earlier messages` focus/Enter contract preserved (`v32-attention` desktop 1280 px and phone 390 px) | `scripts/test-desktop-wheel-scroll.py`, `TestReadScrollRendered`, `TestTimelineNavigationRendered`, `group_guest_controls_rendered.cjs` (`AGENTNET_ATTENTION_LABELS=1`), `TestUIResponsivenessRendered` (`history`) |
| Persistent visibility observer across prepends | Existing `IntersectionObserver` reused; only newly mounted rows observed; no transient `publish([])` clear | Unchanged read/visibility semantics and epoch/visit fencing | `visible_rows_check.mjs`, `TestReadScrollRendered`, `TestChatEntryCachedRendered` |

The earlier measurements above used fixed batches of 16. The adaptive implementation in
`7c9d0266` used the shipping Comic bundle and the packaged WebKitGTK 2.50.4 libraries.
Across three cold windows, nine boundary gaps ranged from 21 to 32 ms with a median
of 24 ms. With PNGs and sync every 200 ms, the three gaps were 28, 27 and 31 ms.
Every window reached all 257 unique rows with zero anchor drift, page errors or writes.
An earlier run of the same bundle during CPU contention reached **187 ms** and failed
the unchanged frame-gap check. The timings depend on machine load.

On the same revision, Colab Chromium reached 257 of 257 unique rows. The
three longest frame gaps at the load boundaries were 50, 50.1 and 50 ms,
with 0.3125 px of anchor drift. The in-page control responded in 145 ms.

Investigation of the separate report of freezes lasting tens of seconds
- Baseline `v0.11.30` phase profiling on 80-row prepends measured **40–63 ms** React render+commit + **44–77 ms** WebKitGTK synchronous layout (`getBoundingClientRect`) + **5–9 ms** `scrollTop` write = **96–153 ms** total (explaining the short hitch only, not a tens-of-seconds freeze).
- Isolated WebKitGTK 2.54.3 stress checks across **input, frames, mount, media, and sync** — 37 real synthetic 800×600 PNG decodes (`maxFrameGap` 196 ms baseline → **36–71 ms** candidate), concurrent 200 ms SSE `change` pushes (`139` API calls, `26` pushes; **36–71 ms** candidate), and 1,200 rows + real PNGs + 200 ms sync (baseline `maxFrameGap` 77–102 ms) — and isolated WebKitGTK 2.50.4 (packaged libs, candidate media + 200 ms sync, 1 window: **29 ms** median / **56 ms** max) produced **no multi-second or tens-of-seconds freeze**.
- A separate timestamped run used the packaged Linux Tauri shell (`agentnet-app`, WebKitGTK 2.50.4, GTK 3.24.33) on a private 1428×867 Wayland display. The shell loaded Comic from the release and candidate source builds through a synthetic loopback sidecar. Each of four sustained runs lasted about 22 seconds with 640 native wheel events, 111 SSE refreshes and 19–21 decoded 800×600 PNGs. All reached 257 unique rows with zero page errors or mutations. The trace included native dispatch, JavaScript receipt, frame gaps, DOM mounts, media loads, HTTP requests and GTK heartbeats.
- With the release first, the longest frame gaps were 242 ms on `v0.11.30` and 205 ms on the candidate during host contention. In reverse order under normal load they were 75 ms on the candidate and 228 ms on the release. In the latter short replay, gaps at three boundaries were 30/33/36 ms on the candidate and 114/110/106 ms on the release.
- All four sustained runs stayed under a second. **The longer freeze remains unconfirmed.** The isolated setup leaves production daemon contention, video poster decoding, real GPU and fractional scaling behavior untested. The next useful evidence is a timestamped trace during an affected live session. These measurements cover Linux Comic only.

## MEL-930: Topic Needs-you badge, TopicNeedsBar, and exact Mark-as-handled resolution — unreleased (next after `v0.11.30`), December 16, 2026

Owner report (`MEL-930`): a topic chip/drawer showed a `Needs you` badge from an older `needs_human` request even after newer requests were answered, without showing which exact request needed attention or letting the user resolve it cleanly without rerunning.

Counterpart and reuse:
- Reuses the already inspected **Telegram Web A** `f67a408` ([`src/global/actions/api/reactions.ts:234–272`](https://github.com/Ajaxy/telegram-tt/blob/f67a40879a7d78c2683ec5a296cf55bc22417d56/src/global/actions/api/reactions.ts#L234-L272)) immediate local state projection and failure rollback precedent (`internal/ui/web/src/dismiss-projection.ts` + `Store.run`), rather than adding a separate decision architecture.
- Reuses AgentNet's existing `TopicMark`, `PendingTopic` (`Sheet`), and `ConfirmSheet` components (`Conversation.topics.tsx`, `PersonTopics.tsx`, `Message.tsx`, `Approvals.sheets.tsx`) and the existing `POST /api/act` (`do: "resolve"`) action.

| Control or state | Immediate local feedback | Confirmed / failed | Check |
| --- | --- | --- | --- |
| Selected topic chip & Main chip `TopicMark` (`Needs you` badge), **All topics** hidden-needs badge, and **All topics** drawer badge (`PersonTopics`, `TopicBar`, `AllTopics`) | Selected chip, `TopicNeedsBar`, and **All topics** drawer stay consistent; resolving the last local `needs_human` item clears the `Needs you` badge immediately on chip, bar, and drawer while `/api/act` is held (`< 1000 ms` asserted in rendered test) | Backend failure rolls back cleanly and restores the `Needs you` badge and action button; remaining genuine `needs_human` items keep the badge | `TestMEL930NeedsYouRendered` (Colab Chromium at `eb919501`, widths `1440` and `390`), `TestMEL930NeedsYouModel`, `TestInteractionInventory` |
| `TopicNeedsBar` (`data-part="topic-needs-bar"`): **Review item** / **Review items (N)** and single-item **Mark as handled** | Shows exact reason for a single local decision or count for multiple local decisions (excluding ordinary running/answered requests); **Review item(s)** opens `PendingTopic` ("Needs your attention"); single-item **Mark as handled** opens `ConfirmSheet` | Resolving one of two `needs_human` items updates the bar to the remaining item's exact reason and actions; switching topics closes any pending `ConfirmSheet` without carrying it across topics | `TestMEL930NeedsYouRendered`, `TestMEL930NeedsYouModel`, `TestInteractionInventory` (`interaction_inventory_jsx_check.cjs`) |
| `PendingTopic` sheet (**Needs your attention** and **Show pending requests (N)**): item open button and per-item **Mark as handled** | **Needs your attention** lists only exact local decision items with their reasons (excluding running and answered requests); **Show pending requests (N)** retains all pending requests including running ones; per-item **Mark as handled** opens `ConfirmSheet` and shows `"Marking as handled…"` while pending | Only `do: "resolve"` is sent (never reruns); linked-device resolve and completion survive restart without resurrecting cleared attention | `TestMEL930NeedsYouRendered`, `TestMEL930NeedsYouModel`, `TestMEL930LinkedDeviceResolveAndCompletionAcrossRestart`, `TestInteractionInventory` |
| Inline message **Mark as handled** (`AgentNeedsHumanTurn`, `Under` in `Message.tsx`) and `ConfirmSheet` (**Mark as handled?**) | Opens `ConfirmSheet` with accurate wording ("No reply is sent and the request is not run again…"); confirming projects `"Marking as handled…"` and clears local topic badges immediately before backend settlement | Failure restores the inline button and topic badges; stale version/topic changes close the dialog | `TestMEL930NeedsYouRendered`, `TestMEL930NeedsYouModel`, `TestInteractionInventory` (`interaction_inventory_jsx_check.cjs`) |

Verification and limits:
- At `98f46a84`, Colab Chromium passed `TestMEL930NeedsYouRendered` on Comic and Office at 1440×960 and 390×960. Opening All topics took 114–184 ms and opening Needs you took 70–110 ms. With the response held, the first local dismissal took 64–125 ms, the dismissal before a simulated failure took 77–129 ms and the last dismissal took 68–72 ms. Failure restored the right item. The single remaining reason and both actions fit the phone viewport. A newer synchronized state superseded the local change. These are input-to-visible timings, excluding the held response. `TestMEL930LinkedDeviceResolveAndCompletionAcrossRestart` passed on the Go client at `989ce0b8`.
- `TestMEL930NeedsYouRendered` is wired into `.github/workflows/go.yml` (`native-rendered` step 1 of 2, Linux/macOS/Windows).
- Colab repeated the check at `7c9d0266`. The 28 measurements across Comic and Office at 1440 and 390 px ranged from 65 to 228 ms.
- This run covers the two built-in skins in Chromium. Standalone skins, native WebViews, 10× history and live sync contention need separate evidence.

## MEL-938: Invite sheet conversation/topic title parity and deferred file-sharing prompt — unreleased (next after `v0.11.30`), December 16, 2026

Owner report (`MEL-938`): in multi-root person DMs, `InviteSheet` could show mismatched root/topic names relative to `PersonTopics` and showed the `"Also share"` file warning before a recipient and route were chosen.

Counterpart and reuse:
- Reuses `personTopicEntries` and `personRoots` (`internal/ui/skins/shared/person-topics.mjs`) and `PersonTopics` root/topic title rules (`internal/ui/web/src/features/InviteSheet.scope.ts`) plus the existing `InviteSheet` radio group, candidate picker, attachment checkbox, and submission endpoint, keeping the bound `conv` and `topic` target unchanged.

| Control or state | Immediate local feedback | Confirmed / failed | Check |
| --- | --- | --- | --- |
| Scope radio **Only this topic: `<topicName>`** (`InviteSheet.tsx`) | Displays the renamed Main title or secondary DM root title matching `PersonTopics` / `personTopicEntries`, selected by default | Submits the exact bound `conv` with `topic: ""` for root scope (including secondary DM roots) | `TestMEL938InviteRendered` (Colab Chromium at `eb919501`, widths `1440` and `390`), `TestMEL938InviteScopeModel`, `TestInteractionInventory` (`interaction_inventory_jsx_check.cjs`) |
| Scope radio **Whole conversation** / **Whole chat** (`InviteSheet.tsx`) | Updates scope selection immediately; multi-root person DMs show **Whole conversation** wording naming the active conversation and clarifying it excludes other conversations with that peer | Submits the exact bound `conv` (preserving secondary root) with `topic` omitted and full conversation `share` ids | `TestMEL938InviteRendered`, `TestMEL938InviteScopeModel`, `TestInteractionInventory` (`interaction_inventory_jsx_check.cjs`) |
| **Also share** checkbox and file-sharing warning (`tick “Also share” above`) | Hidden until both a recipient candidate and route are selected; once shown for messages with attachments, keeps submit disabled until ticked, then clears warning immediately on tick | Submits selected `share` ids on confirm | `TestMEL938InviteRendered`, `TestMEL938InviteScopeModel` |

Verification and limits:
- At `98f46a84`, Colab Chromium passed `TestMEL938InviteScopeModel` and `TestMEL938InviteRendered` with the Comic and Office fixtures at 1440×960 and 390×960. Renamed Main opened in 70–85 ms. Scope changes took 40–54 ms, route selection 64–130 ms and file consent changes 57–342 ms. The local pending state appeared in 73–136 ms with submission held. The fixture also verified failure, retry, stale completion isolation and the exact submitted conversation and topic. These timings exclude server confirmation.
- `TestMEL938InviteRendered` is wired into `.github/workflows/go.yml` (`native-rendered` step 2 of 2, Linux/macOS/Windows).
- Colab repeated the check at `7c9d0266`. The 36 measurements across Comic and Office at 1440 and 390 px ranged from 38 to 349 ms.
- This run covers the two built-in skins in Chromium. Standalone skins, native WebViews, 10× history and live sync contention need separate evidence.

## Swift send, local photo thumbnails, early edit/delete/reply, silent catch-up alerts and MEL-912/924/925/926 — unreleased (`v0.11.28`), December 12, 2026

Owner requests (December 11–12, 2026): make sending messages and photos feel as swift as Telegram, allow editing/deleting/replying immediately without waiting for send completion, stop offline catch-up notification ding bursts (Bug C), deduplicate read-status failure toasts (Bug B), preserve denied tool summaries under `needs_human` safely (Bug A), and include open Linear polish (`MEL-912`, `MEL-924`, `MEL-925`, `MEL-926`).

Counterpart:
- **Optimistic send, local photo thumbnails, and early edit/delete on unsent messages:** Telegram Desktop / Telegram Web (`tdesktop` local pending message id + immediate preview bitmap before upload; edit/delete cancels or mutates the pending outbox item without blocking for upload). AgentNet reuses its existing `optimistic.mjs` send ledger, `scheduled_sends` SQLite queue, and `Message` component rather than introducing a new sync architecture: pending rows keep logical `lid` identity across `_local` → `queued_send` → `outbox`, local `File`/`Blob` previews mount in a ref-counted `useLayoutEffect` before paint (unmeasured on a physical phone), and `POST /api/message/edit` / `POST /api/message/delete` fall through to `EditQueuedSend` / `DeleteQueuedSend` (`{ note, cancelled: true }`, idempotent on retry) before outbox admission.
- **Silent catch-up / burst alert throttling:** Telegram Desktop / Signal notification coalescing (one audible alert per burst/chat window while keeping visual banners and unread counts intact). AgentNet reuses its existing `showDueAlerts` / `notify` path, adding a 10 s global burst cooldown, 60 s per-chat sound cooldown, max 1 audible alert per pass, `notify.ShowSilent` on desktop, and group-summary silent alerts on Android (`AgentNetApp.kt`).
- **Room-panel agent runtime (MEL-924), inline edit bubble width (MEL-912), composer context menu (MEL-925), collapsible Reminder History (MEL-926):** Reuses the existing `"In this chat"` room panel (`RoomPanel`), `Message` bubble layout, `TextFormatting` editor actions, and `Reminders` sheet (`Overview.ReminderHistory` in Go and Browser `engine.mjs`).

| Control or state | Immediate local feedback | Confirmed / failed | Check |
| --- | --- | --- | --- |
| Send photo / album (Desktop, Browser, Android) | Local `blob:` thumbnail mounts in `useLayoutEffect` before paint under logical `lid` (timing unmeasured on physical devices); parallel file staging (`Promise.allSettled`) and 4-way parallel `spoolAndSeal` / browser attachment sealing | Flicker-free handoff `_local` → `queued_send` → `outbox`; partial stage failure discards orphaned stages; Android keeps journal-before-draft-clear durability | `structural.test.mjs`, `local-previews`, `TestLiveFilesStageNotSerialized`, `TestSendSpeed` |
| Edit / Delete / Reply on `_local` or `queued_send` ordinary message | Edit box / delete / reply opens immediately while `"Sending…"` (no 10 s lock); pre-stage edits ride with the send, pre-stage delete withdraws row + staged files; host-queued delete returns `{ cancelled: true }` (idempotent on retry) and retires the row/draft | Queued edit mutates pending payload atomically; queued reply preserves monotonic `created_at > parent`; failed send restores edited text for Retry; late browser custody/refresh merges delivery state monotonically without resurrecting deleted text | `early-actions.test.mjs`, `TestLiveControlQueuedEditDelete`, `TestLiveControlDeleteReportsCancelled`, `TestLiveControlsAcceptThroughAStalledRequest`, `TestQueuedSend*`, `send_speed_check.mjs` |
| Edit-in-place bubble width (MEL-912) | Inline edit box preserves the message bubble's rendered width instead of jumping to `w-full` | Save/Cancel restores normal bubble cleanly | `build.sh`, UI tests (visual timing unmeasured) |
| Composer & edit right-click menu (MEL-925) | Context menu offers Undo, Redo, Cut, Copy, Paste, Select All | Revalidates connected field, conversation+topic scope generation, text, and selection start/end before mutating or falling back to `execCommand("copy")`; refused clipboard shows error toast (code-verified; real clipboard permissions unverified in headless Chromium) | `TextFormatting.tsx`, `Composer.tsx`, `build.sh`, UI tests |
| Agent `"Last reported model"` (MEL-924) | Removed from top chat header; shown inside expandable own-agent row in `"In this chat"` | Verified in Comic and Office at 1280 px and 390 px | `TestOwnModelStatusBundledSkinsRendered`, `agent_chat_rendered.cjs` (`AGENTNET_MODEL_REPORT=1`) |
| Reminders History (MEL-926) | Collapsible `"History"` section in Reminders showing `done`/`cancelled` items (default 50, max 200) | Exact-ID lookup (Go + Browser, zero whole-chat scan); edited titles reflect latest revision in both pending and history, retracted originals blank; out-of-range timestamps skipped safely | `TestLiveReminders*`, `send_speed_check.mjs` |
| Catch-up notification burst (Bug C) | Banners and unread counts still update immediately | At most 1 sound per `showDueAlerts` pass, 10 s burst / 60 s per-chat sound cooldown; Android silent flag unit-tested on JVM (not run on physical Android device) | `TestAlerts*`, `TestNativeAlert*`, `ActivityBadgeTagTest` |
| Read-status failure toast (Bug B) | Duplicate `"Read status not confirmed"` toasts suppressed; superseded `loadOpen` does not falsely report confirmed | Reopening chat retries cleanly | `store.ts`, UI tests |

## MEL-914 Topic-scoped group links — unreleased, December 12, 2026

A link added in a topic used to show in every topic and in Main, and went
into every topic's agent prompt. Now each link is group-wide (every legacy
link, shown in Main and every topic) or belongs to one exact topic id.

| Control | Behaviour | Evidence |
|---|---|---|
| Header **Links** in Main | Sheet "Group links" lists group-wide links only. **Edit links** says "These links show in Main and every topic of the group."; no scope choice | `TestTopicLinksRendered` |
| Header **Links** in a topic | Sheet "Links" has two lists, **This topic** and **Whole group**; another topic's links never show | same; topic B shows no topic-A link |
| **Show these links in** radios (this topic only / whole group) | Shown when editing inside a topic; this topic is the default. Choosing one loads that scope's links. Locked while the draft has changes ("Save or cancel this edit to change where links show.") | same |
| **Save topic links** / **Save group links** | Sends only that scope (`topic` set or absent) with its captured `(rev, writer)`. Optimistic local update and `"Saving…"` appear immediately while **Close** stays enabled. Failures restore confirmed links and show `"Not saved: …"` with **Retry** (against the original `(rev, writer)`, never silently overwriting newer peer edits), **Edit draft** (preserves original base so concurrent edits trigger the conflict notice), and **Discard** | same: 42–82 ms local feedback in Comic and Office, desktop 1280 px and phone 390 px, verified under delayed (500 ms), failing, and concurrent-conflict POSTs |

Counterpart: Slack channel bookmarks are per channel (our group-wide scope);
Telegram forum topics keep pinned messages per topic, so a topic's
references stay in that topic. Both are observed product behaviour; their
source was not re-inspected for this change. Adaptation: each scope has its
own independent LWW register keyed by `(conv, topic)` (`topic=""` for
group-wide links under `res1`, exact topic id for topic-scoped links under
`res2`, exposed with per-scope `topic_meta` revisions/writers). Concurrent
edits or clears across different topics or whole-group converge without
colliding or erasing each other, and a skin unaware of scopes (Classic, Zoom
until updated) edits group-wide links only and cannot drop or widen topic
links. Older readers: `res2` takes `res1`'s capability slot and implies it
(same pattern as `rem3`/`rem2`, `tss2`, `rsy2`, `mdl2`, `gin2`, `rst1` under
`MaxCaps = 32`); topic-scoped link copies wait for `res2` (custody), are never
quarantined by the older strict decoder, and deliver after the update
(`TestConversationResourcesTopicScopeOldReaderWaits`,
`TestBrowserTopicConversationResources`). Limit: a link on a topic later
merged into another stays keyed to the merged-away topic id and no longer
shows; it remains in its scope register.

## SVG, CSV and PDF attachments open in the app (owner decision, 2026-12-01)

Sergey: SVG, CSV and PDF open inside the app, like Slack's file viewer;
Office files (docx/xlsx/pptx) stay Download only. Slack's viewer is closed
source; the counterpart is the owner's description of it: a file opens in a
viewer over the conversation with its contents and Download, a PDF as pages
that scroll and zoom. The running Slack client was not inspected for this
change, so page-count placement, zoom steps and the CSV header row are
AgentNet's own and unverified against Slack. AgentNet reuses its own existing flows rather
than a new architecture: SVG joins the existing picture path (`Picture`,
album tile, `ImageViewer` with Download and Copy image), and CSV and PDF reuse
the chip's existing **Preview** button and the `Sheet` the text preview
uses, with the existing Download (`save`) and `host.file` bytes.

- SVG shows only as a PNG drawn from it (`Message.files.svg.ts`): the SVG is
  decoded as an image (no scripts, no external loads), drawn onto a canvas at
  twice its size (at least 2048 px, at most 4096 px on its long side, 16 M
  pixels), and its own object URL is revoked at once. No SVG URL is ever kept:
  an `image/svg+xml` Blob opened on its own (open image in a new tab, a pasted
  `blob:` address) is a document of the app's origin and ran its script in
  Chromium. The first design (an `<img>` of the SVG Blob) failed exactly that
  check, so the picture is a PNG; zooming in the viewer is therefore not
  vector-sharp beyond that drawing. Never inlined, never framed. It must be
  UTF-8 SVG text up to 1 MiB; an engine that refuses to draw it (an SVG with a
  `foreignObject` in Chromium and WebKitGTK) leaves the file row with "can’t
  be drawn here". Otherwise the file row says why and keeps Download, which
  saves the original SVG. **Open in app** is not offered (the native opener
  takes raster pictures only).
- CSV is a table (RFC 4180 parser, `Message.files.csvparse.ts`: quotes,
  doubled quotes, CRLF, line breaks inside quotes), the first row as its
  header, the first 500 rows and 50 columns with a note when cut, cells as
  text. Up to 8 MiB. Text that breaks the format shows raw (first 256 KiB)
  with the reason. Not UTF-8 or binary fails with a message; Download stays.
- PDF pages are drawn onto canvases by pdf.js (pdfjs-dist 6.5.438, newer than
  the CVE-2024-4367 fix in 4.2.67), loaded lazily as
  `m/chunks/Message.files.pdfjs-*.mjs` with its worker and the JavaScript
  JPEG 2000/JBIG2 decoders in `m/pdf/`. No scripting, forms, XFA or annotation
  layer; no WebAssembly. pdf.js 6 has no eval path any more (the
  `isEvalSupported` option is gone); the page and worker CSPs allow no eval.
  Web links (http, https, mailto) are plain links over the page that open
  only on click, in a new window. Up to 16 MiB, as inline video. A page is
  drawn while within 800 px of the viewer's visible area and its canvas is
  released once further away, so a long PDF holds only a few canvases.

| Control or state | Immediate local feedback | Confirmed / failed | Rendered check |
| --- | --- | --- | --- |
| SVG picture tile / single picture (click or tap) | The existing viewer opens on input with the picture (a PNG drawn from the SVG; an SVG sized only by its viewBox keeps its shape) | Download saves the original SVG bytes; a script, `onload` or outside image in the SVG never runs or loads, also with the picture opened in a tab of its own; no `image/svg+xml` object URL stays | `TestFileViewersRendered` |
| SVG file row (invalid, over 1 MiB, or not drawable) | The row shows "not an SVG picture" / "too large to show" / "can’t be drawn here", no fetch for an oversized one | Download saves the original bytes | `TestFileViewersRendered` |
| File row of a text, CSV or PDF file (click, tap, Enter or Space) | The whole row is one button ("Preview <name>"), as Slack's file rows: it opens the viewer on input. An HTML file's row is the same, labelled "View <name>" (`file.html.view`). Below 640 px the row is the only Preview control (no label), so the name shows in full and the size stays on one line at 390 px; wider, the row also shows a **Preview** label. Download stays its own button | — | `TestFileViewersRendered` |
| CSV **Preview** | The viewer opens on input with "Opening…" | Table with row count, or the raw text with its reason, or an alert (binary, not UTF-8, over 8 MiB, never fetched) | `TestFileViewersRendered` |
| PDF **Preview** | The viewer opens on input with "Opening…", before pdf.js loads | Pages drawn with the page count; alert for not a PDF, damaged or over 16 MiB (never fetched). The password-protected alert exists but has no fixture (untested) | `TestFileViewersRendered` |
| PDF scrolling (40 pages) | Pages near the visible area draw; the rest wait | Pages far away release their canvases and draw again when scrolled back | `TestFileViewersRendered` |
| PDF **Zoom in** / **Zoom out** / **Fit width** | Pages resize on input (125 %, 75 %, 100 %); the old drawing stays until the sharper one is ready | Redrawn at the new scale | `TestFileViewersRendered` |
| PDF link over a page | Nothing opens until clicked | A click opens the address in a new window (`target=_blank`, `noopener noreferrer`) | `TestFileViewersRendered` |
| Viewer **Download** (CSV, PDF) | Download starts on input with the bytes already here, or the chip's own download when none are | The original bytes are saved, also after a failed preview | `TestFileViewersRendered` |
| Viewer **Close** / Escape | The sheet closes; an open PDF's worker ends | — | `TestFileViewersRendered` |
| Save notice **Open folder** (desktop app, MEL-877) | "Opening folder…" on input | Reuses the opener plugin's reveal (Telegram Desktop's "Show in folder"): Explorer `/select`, Finder reveal, FileManager1 ShowItems else the folder. Only a file the shell saved, looked up by its download; a moved file or missing folder says so. Android shows a native "Saved <name>." with Open for that saved document (its picker chose the folder; untested on a device). The browser has no control | `scripts/test-desktop-download-controls.cjs`, Rust `reveal_shows_only_files_this_app_saved` |

`TestFileViewersRendered` (Chromium, Comic and Office at 1440 px and 390 px
in a person DM, plus both skins at 1440 px in a group chat; normal history)
passed in six consecutive runs. Input to visible viewer: SVG 47–79 ms, CSV
38–70 ms, PDF sheet 35–65 ms; zoom 12–46 ms (bound 1100 ms). It checks that pdf.js and its
worker are not requested before a PDF opens and are requested once when it
does, that a real worker runs (not pdf.js's main-thread fallback), that no
CSP refusal is logged, that the PDF's JavaScript OpenAction never runs, that
Close ends the PDF worker, that a 40-page PDF keeps 4–6 canvases and releases
far ones, that the SVG's markup never enters the page, that the shown picture
is `image/png`, and that opening it in a tab of its own runs nothing. `TestFileViewersCheck` covers the
parser, its caps and the SVG check. `TestBuiltinSkinServedBytesMatchBuild` serves every
new package file from the daemon and the relay.

WebKitGTK 2.54 (the Linux app's engine), headless with an offscreen
WebKit2GTK 4.1 view (compositing and DMA-BUF renderer off) against the same
fixture: the SVG showed as a 2048×1024 PNG, the viewBox-only SVG at its 4:1
shape, the `foreignObject` SVG as "can’t be drawn here", no `image/svg+xml`
object URL stayed, the CSV table matched, the PDF's two pages drew (feedback
55–68 ms, pages drawn in 705–732 ms) with a real worker, its link kept
`_blank`, and no CSP violation was reported. This is the engine only, not the
installed app. Both page CSPs needed no change: neither
`guard()` nor `relayCSP` was edited (the daemon page's worker falls back to
`script-src 'self'`; the relay already has `worker-src 'self'`). That run
used the Office skin only. Not run: Windows WebView2, Android WebView, the
browser device page served by a relay (its CSP already has
`worker-src 'self'`; only its headers and files are checked), a physical
phone, clicking a PDF link inside the packaged desktop app, and a
password-protected PDF. Agent chats,
topics and replies render attachments through the same `MessageFiles`, but
were not exercised separately. The standalone gallery skins (Classic,
Holonet, Zoom in agentnet-skins) draw attachments themselves and do not get
these viewers from this change; overlay skins (Office, Pulp) do. The gallery
skins are covered by the release skins gate (supervisor, 2026-12-01).

## Search messages, links and files — unreleased, December 1, 2026

Owner request (December 1, 2026): "I want to be able to search for
everything, not just people/agents/groups. Like right now I want to find a
youtube link that I posted yesterday."

Counterpart: Telegram Desktop global search, tdesktop `dev` at
`fe59d02db2e887905de550eb8df3a013efc6db70` (November 30, 2026).
`dialogs_inner_widget.cpp` lists matching chats (`_filterResults`), then
global chats (`_peerSearchResults`), then "Found N messages"
(`_searchResults`), newest first. `computeChosenRow` returns the chat key
with `message.fullId`, and choosing a row opens the chat at that message.
`dialogs_message_view.cpp` highlights the query in the snippet with
`FindSearchQueryHighlight`. The Links and Files narrowing follows Telegram
Android `master` at `378037ad3c81fe838d8e16fbf3af0b4b58e9f0df`:
`FiltersView.java` offers Links (`inputMessagesFilterUrl`) and Files
(`inputMessagesFilterDocument`) beside Media, Music and Voice. Telegram
searches on its server (`messages.searchGlobal`); AgentNet's relay holds
only ciphertext, so each device searches what it stores and nothing goes
to the relay.

Reused: the chat list's existing search box, its 120 ms debounce and
two-character minimum, `usePagedChoices` paging, and `store.open` with
`focus`, which already scrolls to and flashes a message. Office inherits
Comic's chat list. No schema step: a bounded scan of the stored turns
(`internal/client/search.go`) proposes candidates, and each one is
confirmed through the chat's own view (`internal/ui/livesearch.go`), so
only what the chat shows now is found. The browser engine searches each
chat's and thread's own view the same way (`static/engine.mjs`).

| Control or state | Expected local feedback and result |
| --- | --- |
| Typing two or more characters in **Search chats and messages** | Matching chats appear at once; a **Messages** section follows with "Searching messages…", then hits newest first: avatar, chat (and topic) title, date, "Sender: text" with every query word marked. Every word must match, case-insensitive, Cyrillic too; part of a URL finds its link. |
| **All** / **Links** / **Files** chips (`aria-pressed`) | Narrow at once: Links lists messages with a web link that match; Files matches file names (not file contents). Links and Files hide chat rows; an empty narrow says "No links match …" or "No files match …". Closing search resets to All. |
| Click a message hit | Opens its chat (or agent topic) at that message, scrolled into view and flashed, even far above the newest messages. |
| **Enter** in the search box | Opens the first chat when chats are listed, otherwise the first message hit. |
| **ArrowDown** / **ArrowUp** | Move from the box through the chat rows into the message hits and back. |
| **Show more messages/links/files** | Loads the next 20 hits after the current last one. |
| **Try again** | Repeats a failed page. |
| Deleted message, deleted chat, edit's old text | Not found; an edited message matches its current text. |

Tests:

- `TestLiveSearchMessages`: real store and relay. Covers a YouTube URL, part of a URL, the Links filter, an edit's new and old text, a deleted message, a file name (and that its contents are not searched), received Cyrillic text, a device-thread hit, newest-first order, paging one at a time, a deleted group chat, and refused queries. Every scope is covered: a group, a named topic (the hit carries `topic` and `topic_title`), a reply, a question to the peer's agent and the answer received, and a device thread.
- `TestBrowserEngineSearch`: the same cases in the browser engine against a real relay.
- `TestSearchMessagesRendered`: real daemon, Chromium, Comic and Office at 1280 px and 390 px. It types "youtube" and sees two hits with the newer one first and the query marked, then chooses **Links** and sees one hit. It then opens the link by click and by Enter, and the chat shows the link 60 messages above the newest. The Enter cases also walk ArrowDown from the box through the matching chat row into the hits and ArrowUp back, choose **Files** ("No files match “youtube”."), and page "pallets" from 20 to 40 hits with **Show more messages**. They also fail one search page (a routed 500), see the alert and recover with **Try again**. The click cases also open a hit in a named topic: the hit names the topic, and the topic opens at that message. All eight cases passed. Across the runs, hits appeared 49–123 ms after typing.
- A mutation check passed: removing `focus` from the hit's open made the rendered test fail.

Measured on the native path (`TestSearchMeasure`, opt-in with
`AGENTNET_SEARCH_MEASURE=1`). Each run is one search with no HTTP or
rendering. "Normal" means a store the size of the real ThinkPad one:
about 12,000 chat turns among 75,000 rows, mostly history carriers. The
test seeds 6,000 turns and 60,000 carriers; 10x seeds ten times that.

| History | Run | "youtube" (6 hits) | "pallets dock" (20 hits, more) | no match |
| --- | --- | --- | --- | --- |
| Normal | cold | 0.20 s | 0.28 s | 0.03 s |
| Normal | warm | 0.03 s | 0.04–0.05 s | — |
| 10x | cold | 2.6 s | 4.2 s | — |
| 10x | warm | 0.38–0.51 s | 0.61 s | 0.53 s |

Local feedback (chat rows and "Searching messages…") is shown before the
host answers. It was measured rendered only with the 62-message chat above;
at 10x only the provider was timed. The message hits meet the 1100 ms budget
at normal size, cold and warm, and at 10x once warm. **The first search over
10x history misses it: 2.6–4.2 s**, spent building two 30,000-turn chat
views for the first time. The scan itself takes 0.03 s at normal size and
about 0.5 s at 10x, so a full-text index would not remove that cost and was
not added. That build holds no lock: the view cache's mutex guards only its
map, and SQLite reads do not block writes, so overview, open and send are not
held behind it. The server keeps 16 chat views. A search with hits in more
chats than that rebuilds some views every time. A page confirms at most 400
candidates once it has a hit, and never returns an empty page with more
after it.

Not verified here: a real Android device and WebKitGTK/WebView2. A browser
or phone engine searches only the history it holds, which may be a recent
window. The demo has no message search.

## HTML file viewer — unreleased, December 1, 2026

Counterpart (closed source; seen in Sergey's screenshot of December 1, 2026,
otherwise unverified): Slack's file viewer is a large overlay over the
channel. Its header shows the sender's avatar and name, "7 minutes ago ·
filename", Download and a "…" menu. The rendered file fills the body, an
arrow moves to the next file, and X or Esc closes it. Owner decision (Sergey,
2026-12-01): HTML files open inside the app like this. The page is offline by
default. "Load online content" reopens that one file with internet access,
and while blocked the sender must not learn that the file was opened.
Follow-up owner decision (Sergey, 2026-12-01, "Scripts off until button"):
offline, the file's scripts are off too, because WebRTC, which no policy
governs, lets a script signal out. "Load online content" turns on both the
file's scripts and internet access, for that file only.

Reused: the existing full-screen viewer (`ui/ImageViewer.tsx`: base-ui
Dialog in the skin's portal, `useModal`, focus return to the opener, header
layout, Previous/Next with the arrow keys). Also reused: the conversation
header's More menu (`Conversation.header.tsx`), the message's
`AgentAvatar`/`PersonAvatar` and `whoWrote` sender, the file chip's Download
link, and the chat's own external-link path. Links use `target="_blank"`
(Tauri `on_new_window`, then the system browser), and `_self` on Android
(`shouldOverrideUrlLoading` with a gesture, then `ACTION_VIEW`), as
`YouTubePreview.tsx` does.

AgentNet adaptation: the file never runs in the app page. The viewer frames
a fixed same-origin frame document, which frames the host's sandboxed shell
(`static/htmlview.go`); the page posts the decoded text once. The frame
document exists because the page's own `frame-src` allows the YouTube player
(and Google sign-in on a relay): a file navigating its frame there would pass
the page's check and reach the desktop's `allow_navigation`, which opens
outside URLs in the system browser. The frame document's `child-src 'self'`
holds every such navigation. Clicked links come back as an offer, which opens only from a real
"Open in browser" link. Next/Previous step through the same message's HTML
files only. Android shows no online option, because its WebView refuses
every outside request (`WebPolicy.kt`), so on Android a file's scripts never
run: it shows the file's text, tables, layout, inline styles and `data:`
images only.

| Control or state | Required local behavior | Evidence |
|---|---|---|
| `file.html.view` | The whole file row is the View button ("View <name>"; click, tap, Enter or Space), as Slack's file rows; below 640 px it shows no View label, so at 390 px the name shows in full and the size stays on one line; Download stays its own button. It opens the overlay at once with "Loading page…", before the bytes are fetched and decrypted | `TestHTMLViewerRendered` holds the file for 600 ms. Row tap (on its icon) to visible dialog: 56/44 ms (Comic 1440/390), 55/56 ms (Office 1440/390); the row is also checked at 390 px and opened by Enter |
| `file.html.render-offline` | Offline, the file's text, layout and inline styles render with UTF-8 intact, and its scripts do not run. The notice reads "Offline view: scripts and internet content are off. Load online content to run them." | Same test: `rgb(10, 20, 30)` and "€" inside the frame; the report's script left "pending" and set nothing. With offline `script-src 'unsafe-inline'` swapped in, the test fails |
| `file.html.hostile-offline` | None of the hostile page's scripts run: inline, event handler attributes or a nested `srcdoc` frame's. Its remote img/CSS `@import`/font/video/prefetch, nested remote frame and meta refresh: zero requests reach the network, and zero WebRTC packets leave. The app page does not navigate | Same test counts route-level requests for the whole context, popups included (CDP also lists policy-blocked loads, which never leave), engine WebSocket creation, and UDP packets at a local STUN listener the page's WebRTC (inline, handler and `srcdoc`) aims at: 0 offline. The meta refresh ends on Chromium's blocked page (`chrome-error:`), held by the frame document's `child-src 'self'` |
| `file.html.fragment-link` | `#anchor` links scroll inside the page and are not offered | Same test: `scrollY > 0`, no offer |
| `file.html.link-offer` | A clicked outside link shows "This page links to …" and opens nothing. A link clicked by the file's own script offers nothing | Same test: zero requests until Open, and a scripted click shows no offer |
| `file.html.link-open` | "Open in browser" opens exactly that link | Same test: one popup request, `https://outside.invalid/page` |
| `file.html.link-dismiss` | Dismiss removes the offer | Same test |
| `file.html.download` | Download saves the original bytes under the file's name | Same test compares the saved file |
| `file.html.next` / `file.html.previous` | Arrows step through the message's HTML files. Next sits at the right edge, on screen | Same test checks position, title and the newly loaded page |
| `file.html.load-online` | The notice button and the More menu item reopen this file with its scripts on and `https:` subresources and `wss:` sockets allowed, still as an opaque origin. The notice reads "Scripts and internet content are on: this page can reach the internet, and its sender may learn it was opened." Navigations, popups and outside frames stay held | Same test: the scripts run with cookie, storage, parent and `top` unreachable, origin `null`, no `window.open`, no Tauri or Android bridge. The pixel, fetch, `wss://` socket and 4 STUN packets reach the network; `top`/`self`/`refresh`/`form`/`open`/`blank`/`frame` do not. Online, the form post is held first and replaces the frame, so the player URL held online is shown by the WebKitGTK probe only. |
| `file.html.block-online` | More → Block online content reopens the file offline, scripts off | Same test: no request and no new WebRTC packet after reopening |
| `file.html.reopen-offline` | Closing and opening again starts offline, scripts off | Same test |
| `file.html.close` / `file.html.escape` | X closes. Esc closes, including while focus is inside the page (the shell forwards Escape) | Same test presses Escape after clicking inside the frame |
| `file.html.shell-top-level` | Opening `/html-view` or `/html-view-online` directly is still sandboxed: origin `null`, no cookie, no storage, empty body. Opening `/html-frame` directly frames nothing | Same test. `TestDaemonHTMLViewShell` checks the shell needs no session and keeps the Host check. `TestRelayHTMLViewShell` checks the exact policy through the Google and workspace CSP wrappers, and that only the exact paths can be framed |

Rendered evidence: Chromium (`/usr/bin/chromium`), Comic and Office, 1440 px
desktop and 390 px touch. Screenshots were inspected at both widths.

WebKitGTK 2.54.1 engine probe (python `gi` WebKit2 4.1 under a private
broadwayd, ephemeral context; the real frame document, shell bytes and
policies behind a parent page with the daemon's frame policy; not the Tauri
app). Offline, the file was written into the shell (its meta refresh to a
same-origin path loaded) while none of its scripts ran: inline, event
handler or nested `srcdoc`. Online, the inline and `srcdoc` scripts ran and
the report's script saw origin `null` with cookie, storage and the parent
unreachable. The hostile page's offline run started zero `leak.invalid`
loads. Before the frame document existed, a file navigating
to the YouTube player URL passed the page's `frame-src`, fired
`decide-policy` and loaded. With it, `decide-policy` fired for no outside
URL (player URL, self navigation, form, meta refresh, top, popup), offline
or online, so the desktop's `allow_navigation` never sees them and cannot
hand them to the system browser. Online, only the subresources loaded.

WebRTC, and why scripts are off offline: a file's script can create an
`RTCPeerConnection` and send STUN packets to a server it names; no CSP
governs that. With scripts on, four UDP packets from the offline viewer
reached a local listener in Chromium. Removing the constructor in the shell
did not close it: a `srcdoc` frame, which no `child-src` blocks, runs its
own script with a fresh `RTCPeerConnection`. So the offline shell's
`script-src` allows only its own bootstrap, by hash; nested `srcdoc`,
`data:` and `blob:` frames inherit that policy. STUN packets were counted
in Chromium only; in WebKitGTK the probe shows that no script runs offline,
which WebRTC needs.

Not verified:
- the Tauri app itself and Android, on a device or emulator;
- Windows WebView2: wry injects Tauri's invoke script into every frame
  there, so it is unverified whether the frame could reach IPC. The custom
  protocol (`http://ipc.localhost`) is blocked by both shell policies; the
  `postMessage` fallback from an iframe is unverified;
- DNS prefetch/preconnect, which no CSP governs in Chromium (the shell sends
  `X-DNS-Prefetch-Control: off`), so request counting cannot see them;
- a trusted link click in WebKitGTK.

In WebKitGTK the frame can post to a registered
`window.webkit.messageHandlers.ipc`. Tauri rejects a call without its invoke
key, and on Linux that key exists only in main-frame scripts.

## MEL-867 reply to an agent in a DM or group

Telegram routes a group reply to the addressed bot under Privacy Mode, even
without a typed mention. Telegram's routing service is closed source. The
counterpart was checked against the [Telegram Bot FAQ](https://core.telegram.org/bots/faq#what-messages-will-my-bot-get).

AgentNet reuses its existing **Reply**, **Asking**, and **Don’t ask**
controls. It shows the verified author as an explicit, removable recipient
before sending, and uses the manual tag's normal question endpoint.

| Control or state | Expected local feedback and send |
| --- | --- |
| **Reply** on another person's agent turn | Show the quote and the verified author's removable **Asking** chip. Selecting Reply performs no send. An agent-to-agent turn tags its author, including when its recipient is a different agent. |
| **Don’t ask** | Remove the tag immediately. Retain the text and quote. Send an ordinary reply with no agent request. |
| **Ask** with the reply tag | Render the pending turn before the host responds. Send one question with the same logical parent and quote on every copy. A definite daemon refusal restores the quote, tag and draft when the composer is empty. |
| **Reply** to an answer for your own exact request | Continue that request via the existing follow-up path. An unrelated running request stays independent. |
| **Reply** on an unverified author claim | Keep the ordinary quote. |

`TestReplyAgentTagRendered` covers Comic and Office at 1280 px and 390 px,
in DMs and groups, with a blocked and refused send plus local feedback
measurements. All eight Chromium cases passed. Observed maxima in the
focused UI run were 743 ms to show the chip, 790 ms to show the pending
send, and 198 ms to remove the chip. The fixture held host confirmation
until explicitly released. `TestReplyAgentTagUsesNormalAskAdmission` uses a local Hub and
stub harness to check recipient delivery, one-time acceptance, standing
group approval, plain replies, and exact retry identity. Existing DM member
and group approval rules apply. `TestBrowserEngineAgents` verifies the
browser's logical parent and quote reach the Go host. The Composer and
saved-send tests cover Android's captured payload and recovery matching.
These are local checks with a small fixture. Native devices and
next-release history and synchronization loads remain unmeasured here.

## Delete an empty DM or group — unreleased, November 27, 2026

Reported: a DM with a pinned person where nothing was ever said ("Nothing
said yet") answered "Delete conversation…" with "There is nothing here to
delete." and stayed in the list, with no other way to remove it. Cause: the
conversation row exists (its signed root, synced to the own devices by
root-sync controls), but it holds no turn, so `DeleteConversation` named zero
turns and refused (`ErrNothingToDelete`; the browser engine refused the same
way).

Counterpart: TDLib `4c6377aa`, `MessagesManager.cpp:8613`
`delete_dialog_history`. With `remove_from_chat_list` an empty chat is still
removed: `allow_error = d->messages.empty()` (line 8658) tolerates a server
error, the early "nothing to do" return applies only when the chat is not
being removed from the list (`!(old_order != DEFAULT_ORDER && remove_from_dialog_list)`),
and `clear_dialog_message_list` (line 8887) sets the chat's order to
`DEFAULT_ORDER`, which takes it off the list. A later message brings the
chat back. Contacts are not part of that call; that the contact stays saved
is observed Telegram behavior, not checked in source here.

Reused: the existing deletion. A DM with no turn names one marker turn (this
device's key and the deletion's own id, matching no message) in `conv_erased`;
it is shared, replayed to devices linked later and applied by the existing
clr1 `clear` control, and the existing list rule leaves the chat out until a
turn arrives. No schema step, no new control. The web store's existing
immediate removal (`deleteChat`, measured by the latency fixture's chat-delete
cells) now ends in success instead of a restore. People, keys, grants and
blocks are untouched (keys, grants and blocks by code reading: the path
writes only `conv_erased` and the `clear` copies). Owner decision, same day:
an empty group leaves the list the same way; membership, keys, grants and
its agents stay, and its other members keep it listed. Still refused as
before: a repeat deletion and a recovered person's chat (its earlier DMs
show in it). Owner decision (Option A), same day: the built-in My agents
room, empty or not, is hidden the same way and is still found. The room was
found only among listed chats (Go `myAgentsRoomID` skipped a deleted chat;
web `myAgentsRoomId` and the engine's `builtInGroup` read `overview.dms`), so
deleting a My agents room with messages made the next agent ask create a
second room (reproduced by `TestDeletedMyAgentsRoomIsReused` on the old
code). Now Go `MyAgentsRoomIn` keeps a deleted room, and the new
`overview.my_agents` field (docs/HOST_API_ROUTES.md, docs/UI_SKINS.md) names
it for the web ("Chat with", Assign, built-in rules) and the browser engine.
The next agent message reuses it and its turn brings it back; deleted
messages stay deleted, as in any deletion. After review: creating a group
titled "My agents" while one exists, deleted here or not, returns that room
in both hosts (Go `CreateGroup`, engine `createGroup`), so a skin that looks
only among listed chats cannot make a second one; and when older copies
exist, the oldest listed room wins, the oldest deleted one only when all are
deleted.
Starting a chat with the person again creates a new DM, as after any
deletion; a turn in the old one brings it back.

Evidence: `TestDeleteEmptyDMOnAllOwnDevices` (client: laptop and linked
phone; no error, left out on both, people unchanged, a repeat adds no marker,
a new DM with the person is listed, a turn in the old one brings it back on
both); `TestDeleteEmptyGroupHidesItOnly` (client: an empty group leaves the
list, membership hash unchanged, others keep it, a repeat refuses, a turn
brings it back); `TestDeletedMyAgentsRoomIsReused` (client: My agents
deleted with a message and empty is still the room the next ask gets, still
the built-in group, and a turn brings it back; creating "My agents" while
it is deleted returns the same room and no second one); `TestMyAgentsRoomInByCreationOnly`
(client: of two rooms, the listed one over an older deleted one; the oldest
when all are listed or all deleted); `TestDeletedEmptyChatsOnOwnDevices`
(client: an empty group and My agents deleted on the laptop leave the list on
the linked agent-host device, whose `MyAgentsRoom()` is still the same room;
a device linked after the deletion of an empty DM and an empty group shows
neither, nor My agents, and its `MyAgentsRoom()` is the same room; the
deleted DM's root is not synced to it at all, root-sync leaving deleted
chats out); `TestDeletedMyAgentsRoomStaysNamed`
(ui `Live`: after deletion the room is out of `dms` and still `my_agents`);
`TestDeleteEmptyDMLeavesTheList` (ui `Live`: listed in a built
overview, deleted with a note, gone from the next overview, people kept);
`TestBrowserConversationDeletionMatchesGo` (browser engine: deleted on the
desk and the linked phone, people kept, a repeat adds no marker, a turn
brings it back; the phone's root is seeded as root-sync leaves it, and no
new-chat step; an empty group leaves the list with its group context
unchanged and comes back with a turn; My agents, empty and with a message,
leaves the list, stays `my_agents` and the built-in group, and comes back;
`createGroup('My agents')` while it is deleted returns it; of two rooms, the
listed newer one over the older deleted one, the oldest when both are
deleted or both listed); `TestAgentChatStarterRendered` (rendered Comic,
opt-in Playwright: with the My agents room out of `dms` and named by
`my_agents`, "Chat with" asks in that room, makes no second room, and the
question brings it back).
The new client, ui `Live`, browser and rendered checks fail on the code
before each fix (the reported refusal, a second My agents room, a missing
`my_agents`, a newer deleted room winning, or "Chat with" asking in a new
room). Not rendered: Assign into a hidden room (same `myAgentsRoomId`). The
skins gate (agentnet-skins `npm test` against the candidate) must be rerun
before release for the new overview field.
Not rerun: the rendered latency suite (web code unchanged this round); not
checked on the real installed app or Android.

MEL-848 (follow-up to MEL-842): the room keeps one ID, as Telegram's Saved
Messages and Slack's self-DM keep theirs. Go `MyAgentsRoomIn` and the engine's
overview read the group's signed root (created by this person as "My agents")
and that they still belong, not its current title or members (a recovered
person's earlier ID counts as theirs, as members already do). The root is the
same on every own device and agent host, so no new sync: adding a person keeps
the room built in (rename and leave still refused), and renaming another group
"My agents" does not move it. Evidence: `TestMyAgentsRoomCannotBeRenamedOrLeft`
(client: older group renamed, person added, a device linked afterwards finds
the same room) and `TestBrowserConversationDeletionMatchesGo` (browser engine:
renamed older group, person added, a room waiting for its context); both fail
on the old rule. The oldest room by signed creation time (then ID) wins,
deleted here or not, so deleting or restoring a duplicate never moves it
(`TestMyAgentsRoomInByCreationOnly`); this replaces the listed-over-deleted
preference above. A room whose verified head is ahead of its decryptable
context stays the room on both hosts. The web `myAgentsRoomId` is just
`overview.my_agents`. Owner decision (2026-12-03): the original room stays
the agents' room forever, also after a person is added (they see agent talk
from then on); people moved by the new rule (a renamed look-alike, a room
with a person added, a room renamed away before v0.11.13) are accepted. No
synced pin or adopt-once migration.

## MEL-856 grouped photos, videos and files — unreleased, November 27, 2026

Owner: "multiple photos should be grouped nicely and beautifully", and check
how others do it. This replaces the MEL-668/MEL-813 picture rows below.

Reuse evidence. Telegram Desktop at
`fca0d08b6852df2195e11db91f7a4e3be2cbc4a4`:
[`ui/grouped_layout.cpp`](https://github.com/telegramdesktop/tdesktop/blob/fca0d08b6852df2195e11db91f7a4e3be2cbc4a4/Telegram/SourceFiles/ui/grouped_layout.cpp)
(`LayoutMediaGroup`),
[`history_view_media_grouped.cpp`](https://github.com/telegramdesktop/tdesktop/blob/fca0d08b6852df2195e11db91f7a4e3be2cbc4a4/Telegram/SourceFiles/history/view/media/history_view_media_grouped.cpp)
(`Mode::Grid`/`Mode::Column`, `countCurrentSize`, `kMaxSize`),
[`attach_prepare.cpp`](https://github.com/telegramdesktop/tdesktop/blob/fca0d08b6852df2195e11db91f7a4e3be2cbc4a4/Telegram/SourceFiles/ui/chat/attach/attach_prepare.cpp)
(`GroupRanges`, `kMaxAlbumCount = 10`), `chat.style` (`maxMediaSize`
430, `minPhotoSize` 100, `historyGroupSkip` 4) and
[`send_files_box.cpp`](https://github.com/telegramdesktop/tdesktop/blob/fca0d08b6852df2195e11db91f7a4e3be2cbc4a4/Telegram/SourceFiles/boxes/send_files_box.cpp#L2948-L2958)
(the composer's caption goes to the last group: the first item of a photo
album, shown under it, or the last file of a column).
[Telegram API: albums](https://core.telegram.org/api/files) (ten items).

Compared, not ported. Telegram Android at
`21f7d109da6ab3506c9e9577f98c6a38771ab335`,
[`MessageObject.GroupedMessages.calculate`](https://github.com/DrKLO/Telegram/blob/21f7d109da6ab3506c9e9577f98c6a38771ab335/TMessagesProj/src/main/java/org/telegram/messenger/MessageObject.java#L1394):
the same w/n/q thresholds (1.2/0.8), branches for two to four items, the
complex rows for five or more or a ratio above 2, and the same caption rule
(one captioned item gives the album caption; documents keep theirs). It
differs in its 800×814 reference block, ratios cropped to 0.667–1.7 (Desktop
1–2.75 or 0.667–1), a 1.2 rather than 1.5 penalty for falling row counts, and
ratio 1 for a picture without a thumbnail, which Comic reuses until sizes are
known. Signal-Android at `2dd57038758b7630c028dcfd5eaf4e27acc0b11a`,
[`AlbumThumbnailView`](https://github.com/signalapp/Signal-Android/blob/2dd57038758b7630c028dcfd5eaf4e27acc0b11a/app/src/main/java/org/thoughtcrime/securesms/components/AlbumThumbnailView.java#L143-L165):
fixed layouts for two to five tiles, ignoring shape, and a "+N" fifth tile
beyond five. Telegram shows all ten, so nothing is taken from it. WhatsApp:
its help center pages returned no readable content to a fetch (the article
URL was "page not found", the index and blog had no body), so its album
behaviour, including the 2×2 "+N" grid, remains unverified and unused.

What Comic does (`Message.groups.ts`, `Message.files.tsx`):

- Attachments split as `GroupRanges` does: consecutive photos/videos
  (album), audio (column) or other files (column); a kind change or ten items
  starts a new group; a group of one keeps the existing single picture, video
  card or file row. A GIF is `AlbumType::None` there
  (`attach_prepare.cpp` 177–183): never in an album or a column, always on
  its own, and it splits the groups around it. Order never changes.
- An album is `LayoutMediaGroup` at 430 px, scaled with its 4 px gaps to the
  bubble as `countCurrentSize` does, positioned in percentages. Tiles fill
  their cell (cover); only the block's outer corners are rounded. Videos show
  their poster with Telegram's play badge, or the size when the file is not
  here or is over 16 MiB.
- Documents and audio are one bordered block of rows, each with its name,
  size, Preview/Download and the Drive copy, as before.
- The message text, AgentNet's single caption, sits under the attachments.
- Tapping a tile opens the existing viewer at that item. Previous/Next, the
  arrow keys and a swipe step through the album, photos and videos alike; a
  video plays in the viewer inside its existing card (`VideoFile`: the same
  load, 16 MiB, WebKitGTK interleave, release and Android download paths), and
  leaving it unloads it.
- The viewer cancels the touchmoves of its own swipes. Without that,
  Chromium (Android's WebView) started a fling of about 400 ms after a quick
  swipe, and a tap during it (Close right after the last swipe) only stopped
  the fling: no click. An input trace showed `GestureFlingCancel` then a
  suppressed `GestureTap`. With the old viewer, the rendered check (Close
  150 ms after a finger-like swipe) failed 3 of 3 runs; with the fix it
  passed 24 of 24 cases.

AgentNet-specific adaptations. One AgentNet message carries up to
`envelope.MaxAttachments` (8) files and one text, so a message is split into
groups for display rather than sent as several messages; the protocol and
manifest are unchanged. More than ten items cannot be sent; the over-ten case
is covered with fixture data only. The manifest has no picture dimensions,
so an album lays out with unit ratios (Telegram Android's default) until every
picture in it has decoded, then lays out once; a video counts as 16:9 until
its poster is made, then takes the poster's shape. A ratio is kept within
`ValidateThumbDimensions`' bounds (1:20 to 20:1); a size that gives none
(0, NaN, Infinity) counts as square. A picture whose bytes are not a picture
leaves the album and becomes a file row, and the album re-forms around it. A
fetch or decode that fails shows the file row only until the conversation is
opened again, when the picture is tried again. An album tile's focus ring is
drawn inside the tile, since the album clips anything outside it. A message
still sending shows its album at once (tiles marked busy, no thumbnails yet)
instead of "sent, not kept here" rows.

Not done (issue scope): the composer's attach preview still lists files as
before; it neither groups them like the message nor offers Telegram's
"group or send separately" choice. Also not done: an inline audio player
(none existed), video durations on tiles, and the collection skins
(Classic, Holonet, Zoom), which have their own renderers. Firefox and WebKit
did not run locally for the adjusted video checks; the installed app
(WebKitGTK) and Android are checked separately.

Layout fidelity. `TestGroupedMediaLayout` compares the port with 34 vectors
produced by Telegram's unmodified `grouped_layout.cpp`, compiled against a
small shim (`testdata/grouped_layout_oracle`), covering every branch; all
match exactly. It also checks the grouping rules (GIFs included) and the
ratio bounds, including 0, NaN and Infinity sizes.

| Control or state | Rendered evidence in `testdata/message_images_rendered.cjs` (1440, 360, 320 px; 360/320 with touch and the Android host) |
|---|---|
| Album of 2–10 photos, portrait/landscape/square/panorama mixed, received and sent | Tile geometry equals Telegram's layout scaled to the block within 1.5 px; order; square inner corners, rounded block; no horizontal scroll |
| Album tile (Enter / tap) | Keyboard focus ring drawn inside the tile; opens the viewer at that item, under 1100 ms |
| Viewer Previous/Next (click) and swipe (touch) | Step through every item with "i / n", stop at the ends; each step under 1100 ms |
| Viewer Download, Close, Escape | Original bytes and filename; focus returns to the tile; under 1100 ms |
| Video tile, playable (one playable and one large video in a 4-item album) | Poster, play badge; viewer plays the real clip and keeps Download; stepping away pauses, unloads and detaches it |
| Video tile over 16 MiB | Size label; viewer says "Videos up to 16 MiB can play here."; the file is never read |
| Held original | Unit-ratio layout and no viewer until the bytes arrive; then one layout |
| Failed picture | Becomes a file row with Download; the album re-forms |
| Documents (2 in the mixed case, 4 and 8), audio (3) | One block, one row per file in order, Download returns the original bytes |
| Mixed selection | photos → documents → single audio → photos, in order, never mixed |
| More than ten (fixture) | Albums of 10 and 2 |
| Caption | Under the last group in every case |
| Pending send of three photos | Album with busy tiles under 1100 ms of the Send tap, caption under it, no file-row flash |
| Single picture | Unchanged: whole shape, own Drive link |

Existing checks adjusted: the shared video fixture (`imageviewer_rendered_test.go`)
now puts each video in its own message, since videos sent together now form
an album; `TestImageViewerRendered` expects its three pictures as an album.

`TestMessageImagesGroupedRendered` runs the script on Comic built from
source. The packaged bundles ran the same script directly:
`AGENTNET_IMAGE_BUILT=1` for Comic, plus
`AGENTNET_IMAGE_PACKAGE=static/skins/office` for Office (57 of 57 each).

Measured (Chromium, every case at all three widths, source and built Comic,
built Office): viewer open at most 246 ms, a step at most 288 ms, close at
most 290 ms; a pending album appears at most 153 ms after Send. After the
fling fix: 10 runs from source, 5 of packaged Office and 2 of packaged
Comic, 57 of 57 cases each.

## Skins design fixes: phone "•••", request status row — unreleased, December 4, 2026

Owner decision (2026-12-04, after the three-reviewer skins design review):
phones drop the bordered "•••" button beside every message, in every skin.
In Comic, Office and Pulp (the kit's `Message.tsx`) it was drawn only with a
mouse or trackpad in a window narrower than the desktop layout; true touch
already had the hidden focus button. Now a width under 640px never draws it,
whatever the pointer, and the bubble gets back the gutter it reserved
(278 → 313px at 390). Unchanged ways in: long-press (touch), right-click
(mouse), and the same button, still in the tab order and named "More
actions" / "Message actions", which shows itself as a 44px pill when
focused (keyboard, screen reader). No tap-to-open was added. 640–1023px with
a mouse keeps the visible button (`halfWidthControls` at 800px). Counterpart:
Telegram and WhatsApp mobile, whose message menu opens by long-press with no
per-message button (observed behaviour, not source-checked); the existing
`useTouchGestures` long-press and its 470 ms guard are reused unchanged.
The standalone skins (Classic, Holonet, Zoom) are changed separately in
agentnet-skins.

The request status under a message ("Asked Claude · Answered") and "View
reply" are now one row of two independent targets (44px on touch, 32px with
a fine pointer). Before, the status's 44px pseudo hit area covered the top
8–13px of "View reply" below it, so a tap there opened the request's
details instead of the reply. "View reply" is no longer underlined.

Local feedback is unchanged (no new state, no new request): each control
opens the same sheet or jump as before. Evidence:
`TestMessageInteractionRendered` (`interaction_rendered.cjs`: at 390px with
a mouse, the button is 1px wide until focused, then ≥44px, and Enter opens
the actions sheet); `TestPersonTopicsAllSkinsRendered`
(`person_topics_rendered.cjs`: hit-testing 2px inside the top and bottom of
both "View reply" and the status returns that same button, each ≥32px).
Screenshots and measurements: `~/tmp/design-fixes/agentnet/index.md` (not in
the repository). Gaps: no physical phone; screen-reader announcement not
checked beyond the accessible name.

## MEL-887 Phone chat controls: fit, large text, no jump on focus — unreleased, December 3, 2026

Reported on a OnePlus 9R (Android app): Invite clipped at the right edge,
oversized header/agent strip/topic row/composer, and the topic row changing
as the message field takes focus. Reproduced in `TestPhoneFitRendered`
(`testdata/phone_fit_rendered.cjs`): a group with an agent, four topics and
group links, plus a person chat, in Comic and Office. The committed test
runs the corners: 320 and 412 px, portrait and landscape, at 1× and 2×
system text. The before/after measurements also covered 360 and 393 px and
1.3×. The text scale is simulated by multiplying every font size of the
skin, as Android WebView's font scale does.

Reference reused: Telegram Android `3de37c8c`, `ui/ActionBar/ActionBar.java`.
Lines 1914–1920 (`getCurrentActionBarHeight()`) give 56dp portrait and 48dp
landscape. Line 270 gives a 54×54dp back button. That header actions are
icons with the rest in an overflow menu is observed behaviour; it was not
checked in the source. Adaptation: the phone header is at least 56px and grows with
system text. Back, Links, Bring someone in and More are 44px icons and keep
their names. The title gives way and truncates. Topic chips are drawn at
36px, with a 44px tap target from `::before`. In a person chat the All and
New topic buttons are a real 44×44px (the row has no vertical padding). The
test checks every topic-row control's tap target both ways, by hit-testing
across it vertically and horizontally. Office uses `system-ui`, which is DejaVu Sans on
Ubuntu CI and wider than a phone's Roboto. With that font the agent strip
wrapped at 320px (85px tall), so the name keeps 80px (`min-w-20`) before
the button wraps. A person chat's open-topic chip keeps 44px, and below
360px its All button is an icon, as in the group topic bar. Both were
checked locally with DejaVu Sans forced as `system-ui`.

| Measured (320 px portrait, 1× text) | Before | After |
|---|---|---|
| Header overflow (Invite / More off screen) | 84 px (29 px at 412, 158 px at 320 2×) | 0 at every cell |
| Header / agent strip / topics / composer | 64 / 52 / 57 / 110 px = 42% of 672 | 56 / 49 / 45 / 94 px = 36% |
| Text spilling out of a row at 2× | header 13 px, agent strip 7 px | 0 (rows grow; the strip's button wraps) |
| Topic chips moved on field focus (≥2 chips, landscape) | yes, every width | no |

One focus-time jump was found and fixed. It needs at least two topic chips,
which in the fixture means landscape. The portrait jump as reported was not
reproduced in Chromium and needs the device. Cause: tapping a topic chip
leaves focus on it (and re-focuses the open topic's menu). `useSteadyChoices` held the chip order
while the bar had focus, so a newer order (the read topic losing its unread
count) was applied only when focus moved to the message field. Now only
keyboard (`:focus-visible`) focus holds it, re-checked on every focus
change, so an earlier keyboard hold does not survive a later tap. A pointer
still holds it while over the bar. The rule is opt-in (`keyboardOnly`) and
used only by the conversation topic bar; the chat list's topics, Review and
All topics keep holding on any focus. `TestPhoneFitRendered` runs in the
default CI rendered list. The test asserts unchanged header, strip, topic row and tools
geometry on field focus. Draft, focus and the composer above an
adjustResize keyboard (portrait) are kept.

Gaps: no physical OnePlus 9R check. The Android emulator
(`agentnet_api35`) opened, but a System UI "isn't responding" dialog blocked
all input, so the emulator was not checked. In landscape with the keyboard
up, about 150 px remain, which is less than the header and bars above the
field; this was already the case before this change. The installed app's
WebView text scale is simulated, not measured. The model row under the
header (own agent on the open topic, `agent-runtime`) is not in the fixture.
Timeline scroll position on focus is not asserted. The visible "Chats" /
"Review" word beside the phone back arrow is gone; the button keeps its name.

## MEL-834 Office light theme: open chat, short topic tab, header — unreleased, December 3, 2026

Reused, unchanged: chat list selection, topic bars, header controls. Measured
(Chromium, Office): open-chat mark 6.0:1 to its row, 7.0:1 to the next row
light, 6.4:1 / 8.9:1 dark (was 1.05:1 light); "хеллоу!" tab 256 → 104px at
1280; header 60/64 → 52px desktop/phone, every enabled header button incl.
the chat title ≥44×44px; at 390 All and New stay on one line beside a long
person topic. Gaps: installed app on Windows/macOS, Android device.

## MEL-889 Chats rail item shows unread — unreleased, December 3, 2026

Counterpart (owner's pattern: Telegram's folder icons keep an unread badge in
view with the chat list hidden), inspected for the badge flow in
docs/HANDOFF.md (app badge, MEL-731): Telegram Desktop 5ff61571 keeps each
chat's `UnreadState`, the list adds `now − was` (`dialogs_main_list.cpp`
`unreadStateChanged`) and the badge reads that in-memory sum
(`data_session.cpp` `unreadBadge`, `main_domain.cpp` `updateUnreadBadge`);
TDLib 4c6377aa pushes the list totals (`updateUnreadMessageCount`). The
folder sidebar's own drawing was not inspected; the muted-only dot is
AgentNet's adaptation. AgentNet reuses what it already has: the Review and
Outbox rail badges (same shape, always shown) and
the overview's `alert_total`/`unread_total`, the totals behind the app badge
that local reads and other devices' reads already move. No new count or
store. The Chats item (desktop rail and phone tab, one `App.tsx`, so the
built-in skins Comic and Office and overlay skins; standalone skins draw their
own rail and get it through a separate agentnet-skins change) shows `alert_total` (99+ above 99); when only muted chats are unread,
a small dot; nothing when both totals are zero or unknown. The count is
spoken as the item's `aria-description` ("3 unread"), so its accessible
name stays "Chats" for scripts and skins that find it by name.

`TestChatsBadgeRendered` (`chatsbadge_rendered.cjs`, Chromium, Comic and
Office at 1280 with the list collapsed and at 390): count 3 and the description
"3 unread"; at 1280 opening the chat turns the count into the muted-only dot
in view, measured in the page from pointer down to the frame with the dot,
98–644 ms across runs; at 390 the open chat covers the tabs, so the check taps Back to
chats, waits for the card to leave and finds the dot visible with its
description ("Unread in muted chats"); a read posted to the daemon by a plain
`fetch`, bypassing the app's store (so the page only hears the change, as
with another device's read), removes the dot. It failed on the
previous bundle (no badge). Gaps: installed app on Windows/macOS, Android
device, a read on a real second device over the Hub.

## Next release after v0.11.10 — MEL-825 and MEL-826

MEL-825 keeps a revision on the original message. The first claim reads the
latest verified revision in the same transaction. Once claimed, the target
host binds the correction to the exact original agent and attempt. It uses
the existing native input handover while the original runs, or the existing
follow-up context and approval checks once it finishes. Only a handover
known to be unsent can return to the queue. Revisions of ordinary chat,
history copies, or stopped requests do not launch work. The original
audience and signed author key still govern edits to addressed requests.
Status selects the winning signed revision and leaves the original request's
execution state independent.

Reuse evidence. Telegram Web A at `f67a40879a7d78c2683ec5a296cf55bc22417d56`
updates the existing editor and message locally in [`editMessage`](https://github.com/Ajaxy/telegram-tt/blob/f67a40879a7d78c2683ec5a296cf55bc22417d56/src/global/actions/api/messages.ts#L825).
[Slack's message change event](https://docs.slack.dev/reference/events/message/message_changed/)
updates the original history entry by identity. AgentNet keeps the existing
optimistic edit and signed revision controls, and adapts the host's existing
steering/follow-up lifecycle for agent execution. The owner-provided Slack
desktop view demonstrates sectioned sidebar navigation. AgentNet uses its
existing conversation kinds and rows for the Groups, DMs and Agents
sections, with a chronological Recent view and a flat search.

`TestEditQueuedRequestUsesNewestSignedTextOnce` checks the latest revision
at claim, duplicate delivery and out-of-order revisions.
`TestEditRemoteGroupRequestSteersOrFollowsUp` covers a signed edit crossing
devices, acknowledged native input, an original finishing before handover,
a follow-up with earlier result context, delivery after a transport outage,
one follow-up after known native refusal, and the stopped-run boundary.
The retry uses the exact edit job's stored result and checks participation
again while quoting the original turn.
`TestNativeRequestFollowupOwnedWorkerProcess/local_group_topic_edit` submits a
local named Codex revision during an active turn while a newly shared topic file
would block staging. A text edit goes to the exact turn independently of a
context refresh.
`TestEditFollowsUpCompletedRequest` exercises the direct worker path.
MEL-906: a reply to an agent's answer with only a picture or file is a whole
follow-up. [TDLib photo and file inputs](https://github.com/tdlib/td/blob/d18edaa2992e9caf2968d44b5fb8bec52ebd1e66/td/generate/scheme/td_api.tl#L6198-L6215) accept empty captions. AgentNet reuses its ordinary send rule for file-only payloads. `TestRequestFollowupFilesOnly`
(queued run reads the picture's own bytes at its prompt path; a retry stays
one job; a reply to that answer follows the chain to the original),
`TestNativeRequestFollowupFilesOnly` (the same into a running native turn),
`TestLiveRequestFollowupFilesOnlyLostResponse` (the Android journal's
resubmission of consumed stage handles, with or without a link preview, is
the same one follow-up; unknown or another send's handles of the same count,
a replacement or missing preview handle and an altered attempt are refused
with "send again"; concurrent exact replays while the first send holds its
files answer with the first send's result, success or failure, and store one
follow-up), `TestRequestFollowupReplayExact` (the follow-up's submitted
request, attempt, ordered stage handles and preview handle are stored with it
in one transaction, `followup_admissions`; only an exact replay is
acknowledged, a late steer keeps its submitted attempt, a required file named
like a preview is never dropped, and a row admitted before this binding
accepts only the released byte-for-byte retry),
`TestRequestFollowupFilesOriginalDirection` (the original's files are staged
from its own row's direction, local or received, whichever device the
correction came from; exact bytes),
`TestRequestFollowupFilesOnlySelfHosted`, and the browser engine's DM
(external agent check: file-only original, host decrypts the picture) and
direct-history checks (sealed picture bytes, trimmed-once retry, chain)
cover it. Failure words no longer name a send ID; the stopped bubble shows them as
given and was not re-rendered for this change.
Antigravity steers over ACP like Pi, Claude and Codex (docs/revival/M4.md);
`TestAgyACP*` cover an edit reaching agy's running turn with one answer,
a correction refused while agy waits, a lost process, permission denial and
conversation resume. The edit status now tells the paths apart: "Edit queued
as a follow-up", "Sending the edit to the running agent", "Edit reached the
running agent" (kept once that run answers), "Agent answering the edit as a
follow-up", "Agent replied to the edit as a follow-up", or not applied.
`TestLocalChangesRendered` checks immediate editing under a held write,
failure, retry, concurrent linked-device text, and all five edit outcomes at
desktop and phone sizes with 100 and 1000 messages. `TestListPanelCollapseResizeRendered`
checks desktop Grouped/Recent selection, collapse, unread, restored layout,
search and keyboard focus, and the existing phone list at 390 px.

## Next release after v0.11.9: MEL-819–824 — unreleased, November 25, 2026

### MEL-821 Office built in, the default for a new profile; MEL-823 Office gutters

Owner decision (Q1, November 25): bundle Office and open it on a fresh or
unset profile, keep every saved choice. Office's skin layer moved into core
(`internal/ui/skins/office/overlay`, from agentnet-skins at 84adba27, one
maintained copy); `web/build.sh` builds Comic and then Office, deterministic;
files byte-identical to Comic's are embedded once (`builtinSkin` serves
Comic's bytes, Office's `SHA256SUMS` still lists them): Office adds 1.61 MB
(entry.mjs 1.52 MB, style.css, document.css, skin.json) instead of 3.52 MB.
`skin-choice.mjs`: `BUILT_IN` comic, office; `HOME` stays Comic (way back,
unknown ids, late-catalog fallback); `FRESH` Office for no choice; a saved
`local:office` becomes `office` once; `remember` lets the loader record only
a skin someone chose. Built-in skins carry their own skin choice in
Settings, so Office gets no host switcher bar. The gallery hides reserved
ids and names even from an older catalog, and never fetches them to update.
MEL-822's darker Office list column (`--an-sidebar` #F4F5F7 light, #15181B
dark; muted text 5.9:1 and 7.2:1) and MEL-823's gutters live in the in-core
Office theme: Comic now reads `--an-timeline-max` (800px) and
`--an-bubble-max` (70%) with fallbacks, Office sets 1040px and
`min(70%, 34rem)`. Left/right space beside the messages at 1280×720 went
from 102/62 px to 56/16 px, at 1366×768 from 145/105 to 56/16 (the 40 px
avatar column stays); the longest rendered line is 79 characters (86 with a
38rem cap, about 70 in Comic);
1024 and phone unchanged; at 1920 the column stops at 1040 px.

`TestOfficeDefaultRendered` (`office_default_rendered.cjs`, Chromium, every
non-program request aborted): a new profile opens Office at 1280 light and
390 dark touch in 355–458 ms with `agentnet.skin` still unset after a
reload and no switcher bar; saved Comic, Office, `default`, a gallery Office
with `office.theme` dark (opens built-in Office dark, rewritten to `office`),
a saved gallery skin that is missing (opens Comic, choice kept), `?skin=comic`
on a new profile (recorded), and a catalog without Office (Comic, nothing
recorded); Office's message column equals its pane at 1280 and 390, is
1040 px centred at 1920, Comic's stays 880 px (800 before v0.11.42). `TestSkinChoiceAndTrust`
covers the same choices in node; `skin_gallery_check.mjs` an older catalog
listing Office and a lookalike name; `TestBuiltinSkinCatalog` and
`TestBuiltinSkinServedBytesMatchBuild` the embedded Office. Screenshots of
Office at 1280, 1366 dark, 1024, 1920 and 390 inspected (scratch, not
committed). Not yet run: WebKitGTK shell, the Android WebView, an upgrade
from a browser that really holds a stored gallery Office package (simulated
by its saved choice and theme; that stored package stays in the browser,
unlisted, about 3.5 MB), and the late-catalog fallback on a new profile
(opens Comic, records nothing).

Rendered checks written for Comic keep testing Comic: `TestMain` puts a
test-only Node preload in `NODE_OPTIONS` (`testdata/comic_preload.cjs`) that
seeds `agentnet.skin = comic` in each Playwright context when nothing is
saved, as the loader before MEL-821 did on first open;
`TestOfficeDefaultRendered` opts out (`AGENTNET_TEST_FRESH_SKIN=1`). Older
checks updated for this release's behaviour: re-clicking the open rail item
now hides its list (appcontrols, skin contract: open a section only when it is
not already open with its list showing), the invite's Date and Time fields
(group parity, guest controls), a removed skin's fallback no longer rewrites
the saved choice (skins), and Office's entry joins Comic's React DOM
allowance in `TestPageInsertsTextOnly`.

### MEL-824 and MEL-822 desktop list column: hide, resize, compact

On desktop, clicking the active **Chats** or **Settings** rail item hides its
list column and clicking again brings it back (`aria-expanded`,
`aria-controls`); clicking the other one opens its list. Agents, Review and
Outbox stay full-width workspaces with no list and no toggle. The column stays
mounted while hidden (`inert`, `aria-hidden`, zero width, its content keeps
its own width so nothing reflows); Ctrl K (⌘K) brings a hidden chat list
back with search focused. The open
conversation and composer stay in the same grid slot. A separator
(`list-resize`, `role=separator`) on the column's edge takes a drag (pointer
capture; the grid's `--an-list-width` follows the pointer without a React
render, one state commit on release), arrow keys (16 px, Shift 48 px),
Home/End and double-click (reset to 320). Width stays between 240 and 480 px
and always leaves the conversation 440 px; width and hidden state are kept
per skin on this device. The phone keeps its tabs and has no separator.
MEL-822 compaction (Comic's source, so Office and Pulp inherit it): a 320 px
default list (was 300–360 px), a 68 px rail (was 76), 40 px desktop
avatars, tighter list padding,
and the search hint hidden when the column is narrower than 22rem so the
placeholder stays whole. `--an-sidebar` lets a skin shade the column.

`TestListPanelCollapseResizeRendered` (`listpanel_rendered.cjs`, Chromium,
1280×720 light, 1024×700 dark, 1920×1080 light, 390×844 touch): with a chat
open, a draft and an attached file, hide/show, every key step, Home/End
bounds (max = min(480, width − 508)), a mouse drag that tracks the pointer and
stops at 240, double-click reset, Settings open/hide and Chats reopen,
Ctrl K on a hidden list (search focused), each at
the next frame in 13–63 ms; the same textarea element stays connected with its
draft and file; Agents has no list column; width and hidden state survive a
reload; no page error. `TestComicPanelLayout` checks the column's part and
separator. Screenshots of each desktop size shown and hidden inspected
(scratch, not committed). Not yet run: WebKitGTK shell, and Classic, Holonet
and Zoom (standalone gallery skins; their own list needs the same change in
the gallery repository).

### MEL-820 invite history: Share messages since

The combined `datetime-local` field became **Share messages since** with
separate labelled **Date** (typed YYYY-MM-DD, a calendar only on request) and
**Time** fields, the reminder sheet's existing pattern (`Reminders.tsx`), plus
the local time zone ("Your time zone: Europe/Kiev (UTC+02:00)") and **Last
hour**, **Today** and **Yesterday** shortcuts (`aria-pressed` while they match).
The wall-clock value must round-trip exactly (`sinceAt`, as `scheduleDue`): an
impossible day, a DST-gap time, a partial value or a future cutoff shares
nothing, explains itself in the card and beside the invite action, and
disables the invite (both the guest/agent and team-member branches). A live
summary beside the invite action names the exact count (newest N of M when
capped) and the first included message's date and time. Submission sends the
same `shared` array the preview and summary are computed from; permissions,
scope and caps are unchanged.

`TestUIResponsivenessRendered` groups suite (Chromium, 1440×960 mouse and
390×844 touch) taps the mode, each shortcut, a manual time edit, a future date,
an impossible date (2026-02-30) and a fix: local feedback 3–11 ms each, every
assertion on fields, summary, alert role and disabled invite. Desktop light
1366 and phone dark 390 screenshots inspected (scratch, not committed); the
error text inside the selected yellow card first used the danger colour and
failed contrast in dark mode, so it now uses the card's ink in bold. Not yet
run: the same fixture in the installed WebKitGTK shell
(`AGENTNET_NATIVE_SHELL`), and a submitted invitation compared byte for byte
with the preview (code shares one array).

### MEL-819 gallery update of the skin on screen opens in place

Owner report: after an update, the selected Office or Pulp still looked like
the old version until a switch to Comic and back. The once-per-open gallery
update stored the new package after the page had mounted the old digest.
Reused: the host's own workspace remount (unmount, fresh root, mount over the
same host), which Comic already uses to keep its open chat, drafts and File
objects in `workspaces.state`; Comic's own "reload once nothing unsent would be
lost" rule for new AgentNet versions, here as host-level event-driven waits.
Trust, digest and version checks are the open's own (`skin-choice.mjs`
`trusted`, `skin-gallery.mjs` `newer`).

`TestGallerySkinUpdateActivatesRendered` (`skin_gallery_activate_rendered.cjs`,
Chromium, WorkspaceHandler fixture, desktop light 1440 and Android-width dark
412 with touch) installs Comic's real package as gallery "Pulp" v1, trusts and
selects it, and holds the gallery's answer for v2 until a chat is open with a
draft and an attached file and the field has focus:
- v2 is staged while v1 stays installed and trusted; the field stays usable
  during download and while v2 is ready;
- leaving the field with a held `host.api` write keeps v1 until the write
  settles and the open dialog closes. The wide case covers a dialog within
  the skin and the narrow case covers the host's AgentNet controls. v2 then
  opens with the same skin selected, only v2's stylesheet applied, the same
  chat open, draft text and file kept, and the updated name in the host controls.
  In the focused run the swap took 104 ms on desktop and 81 ms at phone width;
- bad bytes, gallery offline (503), a version needing v99, a stored version
  whose digest the person never trusted, and a version whose mount throws
  each keep the running version with no failure card or leftover update cache.
  A failed mount leaves the previous digest installed and trusted, including
  after a reload with the gallery offline;
- removing the running skin or importing a replacement while the update waits
  cancels the pending mount. The storage check covers cleanup of abandoned or
  unreadable update caches without changing the installed digest on discard.
Before the change the same script fails at "v2 prepared beside v1" (the old
loader never opens the stored version). Not yet run: the real Android
WebView and the WebKitGTK app; Office/Pulp gallery builds need no change.

## MEL-612 Report a message or person — covered, November 25, 2026

**Entry points.** "Report…" sits in a received message's More actions menu
and phone sheet. It isn't offered on your own messages or on message
excerpts. "Report <name>…" sits in a direct chat's More menu.

**What happens.**
- The sheet lists the workspace admins the report goes to: one row per
  person, never the reporter or the reported person. The list comes from the
  relay's new `admin` member hint.
- The person can leave the message out and add a reason.
- Send report closes the sheet at once and shows "Sending report to …". On
  success it shows "Report sent to …".
- Each report is an ordinary message from the reporter, sent in their
  existing chat with that admin or a new one.
- On failure the sheet reopens with the reason and "Try again". The retry
  reuses the same send IDs, so admins never get a second report.
- With no other admin, the sheet says so and Send report is disabled.

**Counterpart: not inspected.** The design follows Google Play's
requirement and the owner's decision that admins receive reports.

**Evidence.** `TestReportRendered` (`testdata/report_rendered.cjs`) uses the
real Store, `ReportSheet` and `Toasts` with a fixture host, in Chromium at
1280 px light and 390 px dark with touch. Measured from click to DOM:

| Action | Time |
|---|---|
| Pending notice | 55-62 ms |
| Unrelated control while sends are held | 32-42 ms |
| Failure shown | 44-46 ms |

**Not covered.** The fixture page has no skin styling. The real menu items,
Comic styling and a real relay are not covered by this test.

## MEL-612 Delete account — covered, November 25, 2026

**Entry point.** Settings → Profile → "Delete account…", on every engine.

**What happens.**
- The sheet says what the server erases and what stays, links
  ACCOUNT_DELETION.md and enables "Delete my account" only after DELETE is
  typed (any case).
- Delete shows "Deleting your account…" at once. While the relay works the
  sheet stays open and cannot resubmit.
- On failure: "Your account was not deleted: …" with Try again. On success:
  "Your account was deleted", the local-copies note, and the Profile button
  becomes a disabled "Account deleted".

**Counterpart: not inspected.** No Telegram or WhatsApp deletion flow was
observed or read for this change. The typed confirmation is AgentNet's own
choice; checking a counterpart remains open.

**Evidence.** `TestDeleteAccountRendered`
(`testdata/delete_account_rendered.cjs`) uses the real Store and
`DeleteAccount` with a fixture host, in Chromium at 1280 px light and 390 px
dark with touch. Click to DOM: sheet opens 117-200 ms, "Deleting…" 53-79 ms,
failure 5-31 ms after release, deleted state 46-51 ms. Relay:
`TestPersonDeleteErasesOwnAccount`, `TestPersonDeleteRefusesLastAdmin`,
`TestPersonDeleteDuringDriveUploadLeavesNoCopy`,
`TestPersonDeleteMidUploadKeepsDriveRunning`, `TestUpgradeBackupsAgeOut`.
Go client against a test relay: `TestDeleteAccountRevokesOwnDevices`.

**Not covered.** Comic styling (the fixture has no theme), the real Profile
page, the desktop host handler (`liveaccountdelete.go`) and the browser
engine's `/api/person/delete` route. What the app shows after its own device
is revoked is not checked.

## MEL-612 Block a person — covered, November 25, 2026

**Entry points.** "Block <name>…" (or "Unblock <name>") sits in a direct
chat's More menu, with a person and a host that can block. In a blocked
person's chat, "You blocked <name>" with Unblock takes the composer's place.

**What happens.**
- Block asks once ("Block <name>?"). Groups you share don't change.
- After Block, the chat shows the blocked bar at once. A stale overview
  arriving before the host confirms cannot undo it. "Blocked <name>" shows on
  success.
- Unblock brings the composer back at once. On failure the blocked bar
  returns with "Could not unblock <name>: …".

**Counterpart: observed, not code-inspected.** Telegram and WhatsApp replace
the composer with Unblock in a blocked contact's chat and drop what the
contact sent while blocked. AgentNet does the same.

**Evidence.** `TestBlockRendered` (`testdata/block_rendered.cjs`) uses the
real Store, `BlockConfirm`, `BlockedBar` and `Toasts` with a fixture host, in
Chromium at 1280 px light and 390 px dark with touch. Measured from click to
DOM:

| Action | Time |
|---|---|
| Blocked bar after Block (host held) | 33-35 ms |
| Unrelated control while held | 22-46 ms |
| Composer after Unblock (host held) | 34-36 ms |
| Failure restored after release | 5-6 ms |

Engines: `TestBlockDirectMessagesAcrossOwnDevices` and
`TestBlockSyncAuthorityAndOrder` (Go client), `TestBrowserBlockSync`
(browser engine, 21 checks) and `TestBrowserBlockSyncWireMatchesGo` (shared
parser vectors).

**Not covered.** The real header menu items, Comic styling and a real relay
are not covered by the rendered test. Group behavior is unchanged by
construction, not by a group journey test.

## MEL-612 terms of use on the first-run page — covered, November 25, 2026

The first-run page (`internal/ui/static/setup.mjs`) shows "I agree to the
Terms of use and the Privacy policy" on the welcome, invitation and
device-link cards. Google sign-in, Join and Add this computer wait for it.
Pressing one of them before accepting shows "Agree to the Terms of use to
continue." and moves focus to the checkbox; ticking it clears the message.
Nothing reaches `/api/setup/google` or `/api/setup/join` before acceptance;
the fixture counts the calls. Counterpart: not inspected. The design
follows Google Play's own requirement (terms accepted before posting, and the
step cannot be skipped), not an observed messenger flow.

`TestSetupTermsRendered` (`testdata/setup_terms_rendered.cjs`) uses Chromium
at 1280 px light and 390 px dark. Each measurement runs from input to
visible feedback: refusal 36-61 ms, accept clears 32-43 ms, action after
accepting 53-63 ms. `TestGoogleRendered` now ticks the checkbox before it
signs in. Not run: WebKitGTK, and the Android WebView on a device. In code,
Android opens https links outside the app on a tap (`WebPolicy.external`),
but that was not checked on a phone.

## MEL-777 remote follow-up before a running status arrives

Two ordinary tagged asks from the same requester reach a disposable group
host before it claims the first. At `aa58315f` the native watcher cannot claim
the second. v0.11.7 restores explicit steering of a running continuation of
finished work. The rapid-send case is the limit documented in v0.11.3.
[v0.11.3 notes](https://github.com/misunders2d/agentnet/releases/tag/v0.11.3),
[v0.11.7 notes](https://github.com/misunders2d/agentnet/releases/tag/v0.11.7).

Codex records submitted input while it is waiting for the turn-start event,
tracks queued input and pending steering, and requires the expected turn ID
when delivering a steer. Claude Code documents submitting to an exact active
cloud session without waiting for a reply. AgentNet reuses its own event-driven
queue, exact native attempt, bridge acknowledgment and next-turn context.
The host adds a local binding after signed admission when exactly one earlier
request matches the verified requester, question or task kind, chat, topic and
agent. Signed message and history bytes stay intact. The host waits for native
acknowledgment before reporting steering. An uncertain handover retains the
existing no-replay rule. SQLite's query plan uses the active-scope index for
parent selection. [Codex queue at `2ee23c7f`](https://github.com/openai/codex/blob/2ee23c7f8fc886dd274d4d6e923430f6680d7708/codex-rs/tui/src/chatwidget/input_queue.rs),
[Codex exact turn at `2ee23c7f`](https://github.com/openai/codex/blob/2ee23c7f8fc886dd274d4d6e923430f6680d7708/codex-rs/core/src/session/turn_input.rs),
[Claude Code follow-ups](https://code.claude.com/docs/en/claude-code-on-the-web#send-follow-ups-from-the-cli).

`TestBackToBackRemoteAsksReachOneNativeRun` covers Pi and Claude protocol
fixtures, signed requester status, and the real AgentNet worker with a mock
Codex subprocess. Queue refusal runs once with the original context in the
existing scheduler. A linked requester device matches the same person and
the other member and topic retain independent scheduling. These fixtures run
on a local Hub with disposable identities. Installed harnesses, real models
and the reported host were outside the fixture.

If the original stops or finishes a different attempt after a helper wait,
the next ordinary request runs once without inheriting that attempt's
context. The same claim-time checks authorize it. The regression exercises
both cases through the worker and confirms its fresh prompt. Both failed
on the first candidate by ending in Needs human.

`TestRapidRemoteAskFeedbackRendered` exercises the existing Comic composer
at 1280 and 390 pixels with 100 and 1,000 retained rows. The fixture holds each
send reply for 1,250 ms and pushes incoming updates every 250 ms. The two
pending messages appear once each, and the newer draft and focus survive
settlement. Local feedback took 59–112 ms with the archived v0.11.7 bundle and
71–138 ms in the candidate run. The second candidate send took 2,344–2,449 ms
to render the fixture's steering acknowledgment. The base and candidate
runs used identical UI bytes and synthetic acknowledgment. Signed host
delivery and native input are covered by the separate Go fixtures.

## Send path: stored at once, sent at once — unreleased, November 18, 2026

Owner: sent messages took dozens of seconds to actually send. This branch
(`perf/send-path`) stores a message and starts its live send at once.
Counterpart sources read for every touched path: TDLib 03220f6b and Telegram
Desktop a532622b.

| Path | Counterpart (file:line) | AgentNet now | Reused / adapted |
|---|---|---|---|
| Receive acks | TDLib `SessionConnection.cpp:897-910`: acks gather and leave together, at most 100 (`MAX_UNACKED_PACKETS`) | receipts leave in pages of 100 (`receiptPage`), 8 POSTs in flight (`receiptLanes`), one `markAcked` transaction per page; own lane (`receipting`) beside the outbox lane, never in front of it | adapted: TDLib's ack is a transport ack; ours is a delivery receipt over a per-message Hub route |
| Receive DB writes | TDLib `MessageDb.cpp:1192-1221`: writes batch, 50 or 10 ms per transaction | a page of what the stream reader has buffered (≤100, no wait added): each verified, decrypted and checked as before, plain two-person turns stored in one transaction (savepoint each, insert prepared once), one change and one receipt pass per page (`receivepage.go`) | adapted: no 10 ms timer, only what is already read |
| Catch-up vs live | TDLib `UpdatesManager.cpp:2165-2180`: getDifference slices, then back to live updates | sync lane already interleaves with live; live lane at the Hub stays strictly in seq order | Hub work, H2 below |
| Send | TDLib `MessagesManager.cpp:21930-22019`: message object built and saved locally (`save_send_message_log_event`) before `do_send_message`; the call returns the local message at once | text sends no longer wait for the spool lock; files take it only after the network checks; rosters and keys fetched once and at once; new-topic first messages queue like every other (`sendWait` 0) | reused |
| Retry | TDLib `NetQueryDelayer.cpp:77-83`: retry delay doubles to 60 s | unchanged: the queued worker waits 1 s, doubling to 45 s (`queuedsend.go:492-510`, `sendRetryMax`, the stream's reconnect cap) | reused; cap adapted to the stream's |
| Edit while pending | TDLib `MessagesManager.cpp:23390` `can_edit_message` false for `is_yet_unsent()`; tdesktop `history_item.cpp:3479` `canBeEdited` needs a regular (not local) item | unchanged: a pending message cannot be edited; it becomes editable once in the outbox — measured below | reused (Telegram behavior), owner 2026-11-18: "I'm ok NOT being able to edit messages until they are sent - I just don't want to wait 10 seconds" |
| Delete while pending | TDLib `MessagesManager.cpp:21595-21672` `cancel_send_message_query`: delete of a yet-unsent message cancels its send | existing `DiscardQueuedSend` (`queuedsend.go:348`): races the attempt in the database, exactly one wins; now also for a queued new-topic first message | reused; `TestDiscardCancelsQueuedNewTopicSend` |

**Warm sends ask nothing first — unreleased, December 11, 2026.** With the
push stream's member list current, a send no longer reads rosters and keys
before it posts (DECISIONS.md, 2026-12-11). Go client, relay 100 ms away,
call to custody: DM 310 → 108 ms, three-person group 319 → 116 ms, ask in a
three-device "My agents" with the other two off 337 → 134 ms
(`TestSendCurrencyWarm*`). The queue the page sends through, same group,
one-off probe: message 446 → 143 ms, ask 549 → 143 ms. An ask reads as
delivered only once its target device has it (`delivery_vectors.json`,
`TestSendCurrencyWarmAsk`). Not measured in a rendered page.

**Receive in pages (B2).** Only a plain message of a two-person chat is
staged. Anything else (controls, sync, history, group and person turns, a
key to look up, a failed open) and a turn replying to one staged in the same
page first stores the page so far, so every write keeps stream order and
every check reads what serial admission read. A failed verification is held
as before and the page goes on. A failure inside the transaction keeps the
prefix, settles that message as before (held, or the stream ends) and admits
the rest one at a time. A page that never commits stores nothing; pushed
again, a committed page stores nothing new and asks for its receipts again
(`TestReceivePageReplayStoresOnce`). 1000 missed messages (`TestReceive-
BacklogInPages`, this machine, load ~8): 15.7–17.2 s before this branch,
11.9–12.9 s with B1's pacing only, 3.5–3.6 s with pages. What bounds it:
per message ~3 ms of reader CPU (open ~0.6 ms, checks ~0.8 ms, its row
~1.4 ms, of which statement parsing of the alert and room queries the page
does not prepare), and the Hub's per-message acknowledgement route (H2).
Group and person turns still go one at a time (open).

**H2, Hub route (described, not built).** (1) One page-ack request: a POST
with a list of `{id, state}`, answering per id; the client's `ackPage` is the
one place it plugs in, and stays on the per-message route until the Hub
advertises it. (2) Reconnect backlog through the interleaving path, so a live
message is not queued behind 1000 missed ones in the live lane.

**A burst of sends queues per chat, now drained in batches (B1).** With
`sendWait` 0 the page answers once a send is stored, so it no longer paces
the sender by the worker. A chat's queued worker stores about 8 sends a
second (~120 ms each: rosters, keys, profiles, member checks). A burst
faster than that waits in order in `scheduled_sends`; a later message waits
behind it. Measured in the custody journey: 1000 sends accepted in 20–31 s,
then ~150 s to drain, the same total as main's paced loop (168 s), so no
send got slower; the wait moved from the page into the queue. Each message
is stored and shown at once and none is lost. Send-to-editable (~350 ms) is
for an idle chat. Now a worker pass takes up to 50 queued sends of one chat:
one round of person and key checks, each sealed, all stored in one
transaction (savepoint each; the good prefix kept), one change and one post
wake. A send with files or an Ask goes alone; a send whose topic head would
be a turn of the same batch other than its own auto-continued one starts the
next batch (`TestQueuedBatchMatchesOneAtATime`). Background passes (job
worker, reminders) run at most every 100 ms instead of on every change; a
second wake inside the window, an agent job's pickup included, waits up to
100 ms. 1000 queued sends (`TestQueuedBurstDrainsInBatches`): 20.5–21.7 s
before at low load, 8.5–9.6 s after; 41.6 s vs 20.4 s at load ~9. What
bounds it: the one store connection shared with handover and receipts,
statement parsing (no statement cache in `sqlitedb`), and per-message
sealing and in-transaction guards.

**Reply receiver sends directly.** `queueDM` still sends a reply-receiver
message directly: it needs the network catalog check before it can be
stored. It now logs why a send was not queued instead of falling back
silently.

**Group send, recovered person (S6e).** A group send checks only its own
group's recovered devices, and only when the continuity token or the
group's signed context changed since they were last found complete
(`groupsSynced`). The spool lock is taken only when a context copy is made.
A context copy that lapses (failed, expired, not delivered) renews the
continuity token by trigger, so the group's next send queues it again, as
before. The daemon's background pass visits every group and checks those
whose key changed. Open, same as
before this branch: a person change landing between the check and the turn's
fan-out reaches the new device through the next send or the background pass.

**Native hooks (S8).** A Claude hook event reads the Claude executable once
(its capture) instead of three times; a Codex capture once instead of twice.
Every other route check still runs; the daemon's own verify still reads the
executable. Unchanged events (UserPromptSubmit, PostToolUse, Stop) only read,
without a write transaction. No file-metadata shortcut.

**Save first, check after (S6f): dropped (owner decision, November 18).**
Not built: the batched queued lane gives the visible goal. Precondition fails: handover
does not refuse removed and changed-key devices uniformly for every kind.
`deliver` refuses a changed reader key only for follow-ups, proposals,
reactions, controls, continuations and own-sync v3 (`client.go:747`); its
`readerCheck` (`copyneeds.go:171`) checks capabilities only, and nothing for
a copy that requires none;
reactions, device history and history archives have their own gates; an
ordinary turn is sealed at send to the key checked then, and removed
recipients are retired by the `reconcileRecipientLifecycle` sweep. Moving the
checks after the store would mean sealing at handover, so plaintext at rest
in the outbox, and one gate per kind with a regression each. The visible goal
already holds through the queued lane: a page send is stored in
`scheduled_sends` at once, and the worker checks, seals and stores it.

| Inventory | Intended local feedback | Completion/recovery | Executed evidence |
|---|---|---|---|
| `send.text-spool-held` | text turn stored at once while a file transfer holds the spool lock | file turns wait for the lock, then go | `TestTextSendIsNotBlockedByHeldSpoolLock` (group, human turn) |
| `receive.ack-pages` | live send not delayed by an ack backlog | backlog of 200 drains, ≤8 acks in flight | `TestReceiptBacklogDoesNotDelayLivePost` |
| `send.new-topic-first` | accepted under 1.1 s with every relay request 2 s slow, state queued | stored once, in its own topic, also when sent twice | `TestNewTopicFirstMessageIsQueuedAtOnce` |
| `send.editable-soon` (S7) | in the outbox, where it can be edited, ~350 ms after Send, relay requests 150 ms | — | `TestSentMessageEditableWithinASecond` (349/342/347 ms) |
| `send.discard-pending` | Discard of a queued new-topic message | nothing stored or sent | `TestDiscardCancelsQueuedNewTopicSend` |
| `send.reply-topic-lookup` | reply's topic and topic head by index | same answer as the whole-history computation | `TestTopicLookupsMatchWholeHistory` |
| `group.recovered-context` (S6e) | a text send in an already complete group does not wait on the spool lock | context queued ahead of the turn for a recovered or newly linked device, also with sends running during the change; another group untouched; a lapsed copy queued again | `TestGroupSendSyncsOnlyItsGroupWhenContinuityChanged`; fails on the previous code (other group's context queued) |
| `native.hook-once` (S8) | a tool call's hook reads the executable once, does not wait behind a held write | changed executable still refused | `TestClaudeHookReadsBinaryOnceWithoutWriteLock` (old shape: SQLITE_BUSY after 5 s), `TestClaudeRouteCaptureAnyBuildOwnDigest` (1 read), `TestClaudeRegistrationRefusesChangedExecutable` |

Not run: race shards, full suites, the Codex capture's read count (needs a
live Codex daemon record; same two-line change as Claude's), skins, native
shells, Android.

**Integration with the read path (`59cf183e`, November 18).** `perf/read-path`
(head `9f2c771f`) merged into this branch. `client.ViewCoverSchema` is the last
schema step, after this branch's own, so scoped change events (S2) are on in
every store; the test switches `AGENTNET_TEST_VIEW_COVER` and
`AGENTNET_OPEN_COVER` are gone. `ViewKeysScoped` stays as the fallback for a
store whose cover triggers are missing. The background post pass notes its
change as `noteStoredChange`. Fixes found by the integrated tree:
- an own kick the `selfKicks` counter misattributes no longer skips the change
  (`454bb6e8`): it bumps scoped, so the read-mark patch keeps the open chat and
  `TestWorkerQueuedOwnRequestWakesBeforeRemoteDelivery` passes (it failed on
  `perf/read-path` alone, 2 of 2);
- a direct text group send whose member roster moved inside its claim reads
  again, at most twice (`e70e7f40`): reads beside the writer widened that race
  (`TestGroupSendSyncsOnlyItsGroupWhenContinuityChanged` failed 3 of 3 after
  the merge, passes 3 of 3);
- list-key expectations ignore the step's `v` keys (`75ba3ef1`); the web node
  harnesses follow S5's timeline (`905a66f2`).

Race shards (`scripts/race-shard.sh`, this machine, package timeout raised to
1500 s because every shard needs ~590 s of test time here, main included): no
data race. `ui-2` passes. `ui-0` failed `TestBrowserMovedTopicInvitationNativeReceiver`
and `TestStopResultPresentation`, `ui-1` `TestBrowserNativeTopicDestinationTitle`,
`TestComposerOwnGroupCurrentAttempt`, `TestBrowserEngineRechecksAfterProfile`
and `TestInteractionInventory`; the two harness tests are fixed (`905a66f2`).
The four browser-to-native tests fail with `peer_update` (the browser engine
sees no published capabilities for the native daemon; the tests do not wait
for its connection). They pass on main under race (8 of 8) and pre-merge, so
this is a regression of the integrated tree, cause not established. Two
instrumented runs: one failed with `Run`'s startup done in 35 ms and the
session logged before the error; one waited ~800 ms at `driveQueuedSends`'s
cleanup DELETE for the writer. What publishes the capabilities after the
session, and when, was not located. Open, for the release tester.

## MEL-748 read path: chat open, list, updates — unreleased, November 18, 2026

Owner: opening a chat takes seconds; every interaction lags behind Telegram and
Slack. Branch `perf/read-path`. Counterparts read in source: TDLib `03220f6b`,
Telegram Desktop `a532622b`.

**Paths compared (C1), current shape against the counterpart.**

| Path | Telegram (source) | AgentNet before | Now |
|---|---|---|---|
| Store reads | not compared (SQLite WAL: readers do not wait for the writer) | one SQLite connection: a page read waited behind every write | plain reads on a read-only pool beside the one writer (S1) |
| Open a chat | messages kept per chat, read once (`MessagesManager::Dialog::store`, `MessagesManager.cpp:3010`); messages of chats not open are unloaded from memory after a delay (60 s), never an open chat's (`unload_dialog`, `MessagesManager.cpp:8946`; `can_unload_message`, `:13321`; at `03220f6b`) | whole chat projected 3 times per open (DM, read mark, list, refresh); each projection re-read every chat for continuity and every sender's person | one projection per change, shared by the chat and its list row; one chat looked up, not all (S3). One per open with the scoped step (R1, `92d36c86`): the open's read mark patches it (see Unread). Without the step, 2: the read's write moves the content revision. Adapted unload: at most 16 kept projections (`keptChats`), the least recently read dropped first, never the open chat; no timer, since a list row's summary is kept apart and a dropped chat is read again only when it changes. Files on disk and running fetches are filled again on the rows a page serves (`FilesNow`) |
| Unread / read mark | read state patched on the kept chat (`updateChatReadInbox`, `td_api.tl:11430`); nothing re-read | read mark re-projected the whole chat | patched on the kept chat (R1): the read records the chat's mark inside its own transactions (`MarkReadWatching`); when nothing else wrote in between, only the rows sharing a marked logical id read their `read_at` and attention again (`RereadRead`), as TDLib sets `last_read_inbox_message_id` and the counts and leaves history alone (`read_history_inbox`, `MessagesManager.cpp:9618`; `set_dialog_last_read_inbox_message_id`, `:9981`; at `03220f6`). Anything else moving the mark projects as before; MEL-692/693 semantics unchanged (read marks and their copies are the same writes). Needs the scoped step |
| Refresh on open | — | every held copy's status, one by one | ≤20 held copies from one indexed query, asked in parallel (S3) |
| History paging | `getChatHistory(from_message_id, offset −99..0, limit ≤100)` (`td_api.tl:12959`), returned newest first ("reverse chronological order", `td_api.tl:12951`); tdesktop's first page is 50 around the first unread message at `offset = −limit/2`, 30 only when it opens at the end, later pages 50 (`history_widget.cpp:229–230`, `firstLoadMessages` 5027–5057, at `a8de5f9`) | whole chat only | `/api/dm?from&offset&limit`, same bounds, opening at the unread message with 50 (S4 host), as tdesktop does. Adapted order: a page is oldest first, the order the chat is shown and projected in, so neither side reverses it and messages waiting to go take their place by time at its end (`pageOrder`); `older`/`newer` say what lies past each edge. Comic still loads the whole chat: see below |
| Chat list | last message and read state kept per chat, sent as `updateChatLastMessage` / `updateChatReadInbox` (`td_api.tl:11413`, `11430`) | kept per chat since `ac2ec42c` (`view_dirty`) | unchanged; its row now reuses the open chat's projection |
| Updates | one typed update per changed chat or message (`updateNewMessage` 11295, `updateMessageContent` 11316) | "something changed": the page read the open chat and the list again on every write anywhere | the event names the scopes it moved; the page reads the open chat only when its own moved (S2, inactive until the schema step) |
| Render | — | every list reload re-rendered every mounted message; per request, a scan of the whole chat (nested for logical ids) | messages see a stable overview; answers found through a per-chat index; activity computed once per messages (S5) |

**State of the targets.** S1 and S5 done. S3 partial: the unread page and the
badge do not reuse the projection (the badge is the list's, already kept per
chat; the unread page reads its own rows). S2 done at integration: `ViewCoverSchema` is
appended (send-path section above); one projection per open (R1). S4 partial: host API only (`abacd697`, one commit with
S3, as both change `dmPage`); Comic does not page, and now sends `group_refs=0`
on ordinary chat loads (fetching `group_refs=1` only when `InviteSheet` needs
group history references, while the server default remains on for skins).
S4 web is deferred (decided November 18): a first page of 50 costs what the
whole first read costs (370–540 ms at 6400 against 250–290 ms for the messages
alone), because projection, topics and continuity span the whole chat, so
paging the browser would save nothing on the host's open.

**Adaptations, and why.**
- Typed per-message patches were not taken: they need a per-message change log
  (a schema step) and the browser re-deriving host-only fields (exec staleness,
  topics, unread). Scoped keys plus the host's kept per-chat projection give the
  same "only what changed" for the cost of one trigger step.
- The kept projection is keyed by the content revision and the chat's
  `view_dirty` mark: a write another process made and did not announce still
  reads again (TestComposerOwnGroupCurrentAttempt caught a revision-only key).
  Exec staleness depends on presence and the clock, so it is settled per read.
- Pages slice the chat's projection, not indexed rows: topics, unread and
  continuity are of the whole chat, and the projection is kept, so a page costs
  what the kept chat costs. Indexed paging is a later step.
- Comic does not page yet (S4 web not adopted): it already mounts only the
  newest 24 message groups (`Conversation.timeline.tsx` `INITIAL_PAGE`), and the
  measured browser cost of the whole chat (Comic's actual Store in node: JSON parse, keep, the open; React render not included) is 2 ms parse, 16 ms open and 7 ms per refresh at 640 messages (259 KiB), and 16 ms, 58 ms and 61 ms at 6400 (2.5 MiB), against under 1 ms for a page of 50. Not worth the risk at today's sizes; the step for a 10x chat. Adopting pages needs
  jump-to-quote, topics, search, `markUnread(fromHere)` and the invite sheet to
  load what they need, and the read-entry snapshot (MEL-692/693) kept exact.
- Scoped keys (S2) need every table a view reads to name its scope.
  `client.ViewCoverSchema` is that step, appended last at integration;
  `TestViewCoverNamesEveryTable` fails on a new table that chooses nothing.
  Without the step (a store whose cover triggers are missing) the host sends no
  keys and the page reads everything. The background flush notes its change as
  `noteStoredChange` (`backgroundsend.go`), done at integration: measured,
  0 of 20 change events spare the open chat under another chat's traffic with
  `NoteChange`, 20 of 20 with `noteStoredChange`.
- `h` (the list's history-copy progress) does not reload an open chat: no chat
  projection reads those tables. No keys, or empty keys, read everything.
- The step's own keys carry a leading `v` (`vc:<conv>`, `v*`, `vh`) inside the
  store; change events send them without it. The list, the unread count and the
  read/unread actions' write check keep reading only the earlier keys, exactly as
  before the step: with plain keys, busy agents' writes to `attention`,
  requests or uploads would have refused Mark unread and read ("this chat
  changed; try again") and cleared the kept list. `TestLiveUnreadProvider`
  failed that way once with the step on (passed 10 of 10 alone): the mechanism
  is proven by `TestViewCoverNamesEveryTable`, that failure's cause is not
  reproduced.

**Measured** (`TestOpenChatMeasure`, `AGENTNET_OPEN_MEASURE=1`: a DM plus a group,
received rows copied to 640 and 6400; "busy" = the peer sending into the group
throughout; shared 8-core laptop, so ±30%). "Chat shown" is `/api/dm` on open;
"whole open" is DM, read mark, list, DM, refresh.

| Size, load | main `4f867fae` shown / whole | S1 | S1+S3 (`abacd697`) | branch head (`860e67df`) |
|---|---|---|---|---|
| 640 idle | 157 ms / 471 ms | 334 ms / 1.08 s | 72 ms / 237 ms | 80 ms / 285 ms |
| 640 busy | 2.22 s / 5.10 s | 661 ms / 1.40 s | 173 ms / 586 ms | 155 ms / 406 ms |
| 6400 idle | 2.10 s / 4.98 s | 1.36 s / 3.36 s | 423 ms / 1.19 s | 435 ms / 1.14 s |
| 6400 busy | 54.0 s / 1 m 54 s | 2.81 s / 7.82 s | 630 ms / 2.40 s | 968 ms / 3.02 s |

Under 1100 ms for the chat shown at every size and load at the branch head;
the whole open at 10x busy (3 s, max 8 s) is not.

After R1, same session, 15 opens per cell (`AGENTNET_OPEN_RUNS=15`), p50 / max.
"Step on" means `ViewCoverSchema` appended and the background flush's note as
`noteStoredChange` (both applied for the run, then reverted), which is what
integration ships:

| Size, load | `b38ba420`, step on: shown / whole | R1 `92d36c86`, step on: shown / whole | R1, step off: whole |
|---|---|---|---|
| 640 idle | 48 / 60 ms; 139 ms / 1.01 s | 45 / 64 ms; 93 / 344 ms | 126 / 303 ms |
| 640 busy | 101 / 228 ms; 350 / 602 ms | 131 / 376 ms; 308 / 571 ms | 399 ms / 1.32 s |
| 6400 idle | 420 / 608 ms; 1.16 / 1.53 s | 440 / 540 ms; 645 / 857 ms | 1.16 / 1.77 s |
| 6400 busy | 735 ms / 1.36 s; 2.11 / 5.74 s | 670 ms / 1.40 s; **1.09 / 2.20 s** | 2.33 / 3.08 s |
| chat projections per open | 2–3 | 1 every open | 2–3 |

10x busy with the step on: whole open p50 1.09 s, and 1.24 s in a second
15-open run (max 2.72 s, chat shown max 2.29 s): at the ≤1100 ms line, not
reliably under it, and the max misses.

R4, the sender and the Hub as separate processes of the real `agentnet` binary
(only the opening device in the measured process), step on, 15 opens, p50 / max:

| 6400 busy | chat shown | whole open | busy sends | projections per open |
|---|---|---|---|---|
| separate processes | 631 ms / 1.49 s | 1.08 / 2.54 s | 7.5/s | 1 (one open 2) |
| in-process, same session | 680 ms / 1.49 s | 1.13 / 2.24 s | 14.6/s | 1 |

The max misses either way. The tail is the open's first read projecting the
whole chat after a write to it: here the measure's own `unread()` (three rows
made unread again: an update, not a new row).

Appending new rows to the kept projection (R5) is not built. TDLib adds one
message to the loaded history (`add_message_to_dialog`,
`MessagesManager.cpp:31284`; history pages by `on_get_history`, `:7404`; a
changed message by `on_message_changed`, `:32015`). Doing that exactly here
would need two subsystems the store does not have:
- Which rows changed. `view_dirty` says that a chat moved, not which rows or
  whether only inserts happened. Receipts, delivery states, read marks, copies
  of an existing message and edits move the same mark. That needs a per-row
  change log: a schema step and triggers on the message tables.
- Incremental derivation. A new row changes others: an answer settles its
  question's controls and execution state (`decorateConv`), a copy merges into
  an existing message (`convMessages`), an excerpt replaces a row
  (`showExcerpts`), continuity notices and the time order interleave, and topic
  assignments and attention follow.

Estimate: one schema step, about 600–1000 lines across `convstore`,
`controls`, the excerpt and continuity code, plus a parity oracle per derived
field. It would not shorten this measure's tail, which is an update. Left for
the owner's decision. The tail is the first read after new messages: the whole chat is
projected again (6400 rows) for the rows that changed. TDLib appends a new
message to the kept chat instead. Appending new rows to the kept projection
is the next step; S4 web paging would not shorten it (above). Without the
step, the read mark and the daemon wake still re-project, so R1's gain lands
with integration.

A first page of 50 costs about the same as the whole kept chat (66–75 ms at
640, 320–510 ms at 6400). The remaining host cost at 6400 is topic summaries
(25% of `dmPage` CPU).

**Where the 10x-busy seconds went (R2).** Per phase, with a goroutine dump of
the first open past 1 s, CPU, block and mutex profiles and an execution trace:
- The read mark: 640 autocommits (`store.markRead`, each compiling the
  triggers) took 1.2 s even idle. One transaction now.
- Projections: 2–3 per open. After the read mark, the list and the chat read
  all 6400 messages again, because the read's write moved the chat's mark and
  its daemon wake was counted foreign (an unscoped change: every kept chat
  dropped). The mark is patched now and the wake is the daemon's own.
- Derivation per read: topic assignments computed about 4 times per chat read
  (now once per projection, kept with it), and the read's re-read projected
  attention over every row (now only the rows sharing a marked logical id).
- Left at 10x busy, from a trace of 5 opens (7.6 s): 0.77 s runnable but not
  running, 0.41 s in sync waits, 0.12 s in syscalls, the rest on CPU. Blocked
  time over 20 opens: about 0.54 s waiting for the writer, so not the tail. The
  profile shows the waits, not who held the writer. One is the read mark's
  `Begin`. The likely holder under this load is received messages' admission
  writes (the send branch's lane: one transaction per received page). To
  confirm, take a goroutine dump while the open waits in `Begin`. The other
  is the list's `Reminders`: `reconcileReminders` takes the writer for a
  transaction that usually writes nothing. An exact read-only precheck also has
  to cover `projectReminders` (late originals, legacy aliases), so it is left
  as a finding. Waiting for a reader connection was about 20 ms.
- Refuted (R4): that the harness inflated busy timings, with the sender
  (alice) and the Hub in the measured process. With both as processes of the
  real binary (`AGENTNET_OPEN_SEPARATE=1`), the open measures the same at
  half the message rate (table below). The busy cost is the opening device's
  own receive work and the whole-chat projection.

| Fix | Commit | Regression |
|---|---|---|
| Reads beside the writer | `ff1bbb5e` | `TestChatProjectionReadsBesideAHeldWrite` (fails at 10 s with reads on the writer), `TestReaderReadsBesideAHeldWriteAndRefusesWrites` |
| One projection per change; one chat looked up; held copies indexed; sender words memoized; paging API | `abacd697` | every UI test compares each kept DM with a fresh read (`dmOracle`), `TestResettledSettlesKeptRowsAgain`, `TestDMPageBounds` |
| List continuity in one pass (569 ms → 3 ms at 3000 chats; 7.6 ms at 300) | `4285fa07` | `TestContinuityViewsMatchEachFamily` (fails with the tie-break dropped) |
| Scoped change events | `10f15fc9` | `TestViewCoverNamesEveryTable`, `TestScopeEventPrecedesItsChange`, `TestScopedChangeReadsOnlyTouchedViews` (fails with keys ignored), `workspaces_check.mjs`; the UI suite passes with `AGENTNET_TEST_VIEW_COVER=1` |
| Render work per change; two missed ctx fields | `3f1bdb61`, `b9865ec9` | `TestCtxOverviewRendered` (a list reload naming another chat: timeline render time under a React Profiler about 10x below the raw overview; fails with `useCtxOverview` passing the overview through), `TestAnswerIndexMatchesTheScan` (the old whole-chat scan against the index over 3000 random chats; fails without the logical-id candidates); the field list type-checked by narrowing `Ctx.overview` to a `Pick` of it (found `agent_devices`, `group_invitations` missing) |
| Skip rule proven | `860e67df` | `TestOtherChatWritesLeaveTheOpenChat`: with the step, messages and mutes in another chat leave the open chat as it was, 4–5 of 6 reads proven by `checkSkip` (fails with the `v` keys unread as their scope: 0 of 6); with `AGENTNET_TEST_VIEW_COVER=1` every UI test runs the same check (fails when a chat's own key is treated as skippable) |
| Read actions not refused by the step's keys | `860e67df` | `TestViewCoverNamesEveryTable` (cover writes in the chat and in none leave attention's scope unmoved; a message edit moves it; fails with `v` keys counted) |
| Read mark patched, not re-projected; read in one transaction; own daemon wake; assignments kept with the projection; reread only marked rows | `92d36c86` | `TestReadMarkKeepsTheOpenChat` (no re-read after the mark, a scoped change, oracle parity, a read stored elsewhere still reads again; fails with the old daemon wake: an unscoped change; 30 of 30), `TestReadMarkCopiesLeaveTheChatMark` (with a linked phone the copies leave the chat's mark and the read reaches the phone; 10 of 10) |
| Measure per phase, stacks, longer tail | `32e9e77c` | opt-in `TestOpenChatMeasure` |

## Agent needs_human result is a chat message — unreleased, November 9, 2026

Owner, 2026-11-09: "we need to remove these idiotic popup windows with 'asks' -
they make no sense at all, impossible to understand what's needed and only
bring chaos." Changed (Comic and client; no new message kind, wire field or
skin-contract change):

- An agent's needs_human result shows as that agent's own chat message under
  the request (`[data-agent-needs-you]`): agent name and avatar, `@requester`,
  the agent's text, and one **Reply**. Removed: the "Needs attention" card
  (MEL-539 603666ec, 3705be22), the "couldn't finish — it needs your attention"
  heading, the "For a native permission…" boilerplate, the You→agent diagram,
  the "…so this waits for you" pill, **Ask again** and **Mark as handled**.
- Reply continues the same request: with a continuation descriptor it opens
  the existing exact answer sheet (`/api/act continue` locally,
  `/api/operator/decide continue` to the host); on your own request without
  one it sets the composer's reply binding (Composer.followup.ts, MEL-497).
  Another person's request without a descriptor shows no Reply. Nothing
  reruns, and native permission requests (NativeRequest) are unchanged.
- Review no longer lists needs_human items, report rows or reports made only
  of them; the Review badge, banner and chat-row counts exclude them.
- In a conversation the agent's needs_human result is delivered as its normal
  chat reply (`finishAgentNeedsHuman`, `finishAgent`'s `SendConv` path, kind
  answer/result), signed and encrypted to the conversation's audience, opening
  with the asker's exact mention (also in a plain DM). The claim stores the
  reply and keeps the request at needs_human in one transaction, so a restart
  or redelivery never posts it twice, and a reply or the exact continuation
  continues it. The request no longer repeats it as a turn when that reply is
  in the chat. Consequence: the text, including any native-permission detail,
  now reaches everyone who can see the agent's replies there, other people
  in a group too; before, it never left the agent's device.
- At the asker's device it is a normal arrival: unread, counted in the badge
  and chat-row numbers, and a chat alert where alerts allow it (another
  person's agent). An own agent's reply from another of the owner's devices
  is listed as sent, so the needs_human reply (status `needs_human`) of their
  own agent that tags the owner (`ownAgentTagsOwner`) counts as an arrival;
  their own messages, untagged replies and every other own-agent answer stay
  read. Those were always listed as sent, so no device read them or holds a
  read mark for them: counting them brought weeks of seen answers back unread
  on every device at once in v0.11.1
  (`TestOwnAgentPastAnswerStaysReadAfterUpgrade`). Own devices get no chat alert (an own device is
  not an alert sender); the review notice still covers them.
- Without a conversation (device thread), or for a cut-off proposal or a
  harness's own attention, the result stays on the host and is unread like
  any other arrival: ending a job as needs_human
  writes a new attention generation on the request's exact
  chat/author/message tuple (`needsHumanUnread`, the `MarkUnread` path). The
  badge counts it, read sync carries it to the person's human devices
  (MEL-693), and reading it on any of them clears it. A Stop that won raises
  nothing. The native notice stays the existing single one (`notifyReview`);
  no second alert is queued. There is no separate mention attention type.

Evidence: rendered `TestRemoteNeedsHumanCardRendered` (remote own device:
message, no removed words, Reply → one exact continue),
`TestComicReviewHistoryRendered` needs_human section (the run then stops at the
pre-existing draft-retention failure, which also fails on a1990c2f),
`TestNeedsHumanContinuationRendered` (local/remote continue, stale has no
Reply), `TestAttentionLabelsRendered`, `TestComicOKsNavigationRendered`,
`TestFullApprovalReasonRendered`, `TestNeedsHumanReportHistoryRendered`,
`TestNeedsYouRendered` (Review clear, full text in chat), and
`TestCompactProposalApprovalRendered`; client
`TestNeedsHumanResultPostedToAsker` (agent on a host without a human key,
asker on another device: one tagged reply, unread, one chat alert, host stays
needs_human with no mark, no rerun or second post, reading clears; failed
without the fix), `TestOwnAgentReplyTaggingOwnerIsUnread` (predicate only),
`TestNeedsHumanResultIsUnreadAttention` (host-only path). Not done: an
end-to-end own-device run (owner and agent host as one person); the review
notice still says "needs your decision"; a held-back needs_human reply leaves
the host request at needs_human; Reply on the posted reply walking to the
request (Composer.followup.ts already accepts needs_human) is not exercised; CLI
`agentnet inbox --review` and harness-hook "awaiting your human's decision"
wording; device-thread review rows (`review[]` carries no state); latency
measurement; agentnet-skins collection skins.

## MEL-816 linked clarification in a Done topic

The request status and **Pending requests** use the existing exact reply
index and execution projection. The linked Pi clarification remains
available through **View reply**. While waiting, the person who asked sees
**Needs you** and other viewers see **Needs a person**. Host confirmation
changes the status to **Resolved**. A later verified final answer shows
**Answered**. The topic stays **Done** throughout.

The existing F02 counterpart evidence applies to **Mark as handled**:
Telegram Web A `f67a408`, `toggleReaction` in
`src/global/actions/api/reactions.ts:234–272`, applies local feedback and
reconciles with the authoritative update. AgentNet keeps its existing
exact-request resolution path. The Pending sheet and both navigation
controls use the already loaded chat. The request follows the host's
execution update separately from the topic's closure.

`TestLinkedNeedsHumanRequestRendered` extends the production Comic
person-topic fixture. On Linux Chromium 155, fresh 1280×900 and 390×900
contexts loaded 100 or 1,000 retained topic messages. With a chat sync read
held, trusted clicks opened **Show pending requests**, selected the exact
pending row, and jumped to the linked reply. Timings run from the click to
the frame following visible sheet or target-highlight feedback. The last
column starts at the fixture's exact host settlement and read release, and
ends on the frame following removal of the row in the open sheet. Milliseconds,
one sample per cell, base `aa58315f` → candidate:

| View width / retained messages | Open sheet | Open request | View reply | Settled update |
| --- | ---: | ---: | ---: | ---: |
| 1280 / 100 | 25 → 26 | 29 → 29 | 28 → 27 | 25 → 32 |
| 1280 / 1,000 | 27 → 24 | 28 → 27 | 28 → 25 | 33 → 44 |
| 390 / 100 | 27 → 26 | 29 → 29 | 27 → 23 | 26 → 25 |
| 390 / 1,000 | 26 → 25 | 27 → 29 | 31 → 31 | 32 → 24 |

All local samples met the <1100 ms bound. The base showed **Answered**
for the clarification before and after resolution and said the pending
item kept the Done topic open. The candidate corrected both labels and the
copy. The open Pending sheet cleared on settlement, its menu item
disappeared, and **View reply** remained available. Desktop and narrow
sheet captures were inspected. The held sync and settlement are provider
fixtures. Physical clients, relay timing and other skins were outside this run.

## MEL-866 YouTube preview and playback

Signal Android revision `2dd57038758b7630c028dcfd5eaf4e27acc0b11a` uses
[`LinkPreviewViewModelV2`](https://github.com/signalapp/Signal-Android/blob/2dd57038758b7630c028dcfd5eaf4e27acc0b11a/app/src/main/java/org/thoughtcrime/securesms/linkpreview/LinkPreviewViewModelV2.kt#L73-L142)
to replace and cancel draft lookups,
[`LinkPreviewRepository`](https://github.com/signalapp/Signal-Android/blob/2dd57038758b7630c028dcfd5eaf4e27acc0b11a/app/src/main/java/org/thoughtcrime/securesms/linkpreview/LinkPreviewRepository.java#L138-L169)
to fetch metadata and prepare a thumbnail attachment, and
[`LinkPreview`](https://github.com/signalapp/Signal-Android/blob/2dd57038758b7630c028dcfd5eaf4e27acc0b11a/app/src/main/java/org/thoughtcrime/securesms/linkpreview/LinkPreview.java#L34-L67)
to carry the title and attachment together. AgentNet uses that draft and
removal flow with YouTube oEmbed. It puts the title in the JPEG so the
existing signed file manifest, encrypted transfers and link body stay wire-compatible.

| Control or state | Required local behavior | Evidence |
|---|---|---|
| `youtube.draft-preview` | Editing a visible YouTube link makes a removable card when its sender-side metadata, image and local stage are ready | `TestYouTubePreviewRendered` stubs both endpoints and checks the local image, original link and staged payload |
| `youtube.remove-preview` | Remove immediately hides the draft card and keeps the original text | Same journey measures removal and sends the unchanged Markdown link without a preview |
| `youtube.preview-unavailable` | Slow or failed fetch leaves Send available. Spoilers and literal code stay local | Same journey delays the metadata, returns a failure and substitutes an untrusted thumbnail URL. Each shows its pending row at once and sends the original link; since December 1 a still-running lookup holds the request up to 3 s after Send (below) |
| `youtube.received-preview` | Opening a chat renders the transferred thumbnail and title without contacting YouTube | Same journey checks a decrypted blob, zero external requests and zero frames at open. `TestLiveFiles` and `TestBrowserEngineFiles` verify exact bytes through the relay |
| `youtube.play` | Play opens the in-chat frame immediately in a browser | Same journey measures frame insertion, then waits separately for the stub player. The origin-only referrer identifies the embedding app as required by [YouTube](https://developers.google.com/youtube/terms/required-minimum-functionality) |
| `youtube.open-external` | A visible external link remains available after opening the player. Android and the Tauri desktop shell offer external playback from the card | Same journey checks the browser fallback link and clicks the external card in Chromium with each shell marker. Android WebView keeps its subresource rules. Tauri uses its existing external navigation, including on Windows where Tauri injects initialization scripts into subframes |

Chromium renders Comic and Office at 1440 px with 10 messages and 390 px touch
with 100 messages. The fixture holds native admission for 600 ms while the
local send appears. The measured frame insertion was 29–47 ms, preview
removal 28–29 ms and pending feedback for a send with preview 30–45 ms.
The test checks external navigation separately from frame insertion. Composer,
received card and player screenshots were inspected in both skins and widths.
YouTube content and shell markers are stubbed. Real media playback, physical
devices and native webview playback were outside this run.

### Send before the preview is ready — December 1, 2026

Sergey sent "just checking", a new line and a pasted `youtu.be` link from the
Linux app (v0.11.16, WebKitGTK) in his "My agents" group and pressed Send at
once; it went as a bare link. The bare link alone, sent later, got its card.
Reproduced with real YouTube requests against the real UI and CSP (fixture
host, no relay) in Chromium and in the system WebKitGTK 2.54 WebView driven
through GObject introspection (not the Tauri app itself): Send at 0 ms sent no
`preview_file` and made no YouTube request at all, because clearing the draft
cancelled the 250 ms debounce and the lookup; Send after 2 s attached it
(oEmbed 178 ms, thumbnail 113 ms). A second cause: the draft lookup and both
send paths ran only for `target.kind === "conversation"`, so a message tagging
or replying to an agent never got a preview, however long one waited.

Owner rule (2026-12-01): "I shouldn't be waiting for the preview to come up
BEFORE I send a message", and previews belong to every chat and every send.
Send now shows the pending message and clears the composer at once; the send
takes the card's preview, or adopts (or starts) the lookup and waits for it at
most 3 s from Send, then goes with or without it. A late preview is discarded,
never attached afterwards; a retry reuses the preview bytes it settled on.
Later sends keep their order behind it (`sends.ready`). Agent questions
(`/api/dm/agent/ask`) and follow-ups (`/api/request/followup`) take the
optional `preview_file` like `/api/dm/send`, on the daemon and the browser
engine. Answers still take no files, so no preview.

Counterpart: Signal Android at the revision above returns only an already
loaded preview from
[`LinkPreviewViewModelV2.onSend`](https://github.com/signalapp/Signal-Android/blob/2dd57038758b7630c028dcfd5eaf4e27acc0b11a/app/src/main/java/org/thoughtcrime/securesms/linkpreview/LinkPreviewViewModelV2.kt#L67-L74)
and disposes the lookup still running
([`onUserCancel`](https://github.com/signalapp/Signal-Android/blob/2dd57038758b7630c028dcfd5eaf4e27acc0b11a/app/src/main/java/org/thoughtcrime/securesms/linkpreview/LinkPreviewViewModelV2.kt#L133-L139)),
which is what AgentNet did. The owner's bounded wait after Send deliberately
differs from it. WhatsApp's sender-side behavior is closed source and was not
observed for this change.

| Control or state | Required local behavior | Evidence |
|---|---|---|
| `youtube.send-before-preview` | Enter right after pasting shows the pending message and clears the composer at once; the send still carries the preview in a person DM, a reply, a group, a new topic, a question to a tagged agent and to two tagged agents (one lookup, a copy each) | `TestYouTubePreviewSendRendered` (Chromium, Comic and Office at 1440 px, oEmbed delayed 400 ms): pending row 11–149 ms after Enter in each case, each recorded send has its preview. On the previous build the same journey failed on the DM case, and a tagged agent got none even after 2 s |
| `youtube.send-preview-bounded` | A failing lookup sends at once without a preview; a blocked one sends without it about 3 s after Send; a message sent right after keeps its place | Same journey: failure recorded immediately, blocked send recorded after 3.31–3.32 s (3 s bound plus the fixture's 300 ms admission hold), the next message after it |
| `youtube.android-every-target` | On Android, Send right after pasting shows the message and clears the composer at once; the saved request gains the preview once it is ready (at most about 3 s), before it is submitted. Covers a person DM, a reply, a group, a question to a tagged agent and to two tagged agents (each its own staged copy), a new topic; a failing lookup sends at once without it; a blocked one goes without it by the bound while typing stays open; a reload during the wait leaves one saved send without the preview, nothing goes by itself, and one Retry sends it once (MEL-879) | `TestYouTubePreviewSendRendered` Android pass: the shared page with the Android host marker in Chromium at 1440 px. Row 13–46 ms after Send; blocked send recorded 3.33 s after Send. Before the fix the DM case got no preview. `send-journal.test.mjs`: the preview joins its batch in one write, never replaces one, never touches an answer or a failed request. Not the installed app. The next Send in the same chat waits until the preview settles (at most about 3 s) |
| `youtube.followup-preview` | A follow-up waits for its in-flight preview, then sends it as `preview_file`; its row shows first | `composer_pending_send_check.mjs` (`TestComposerHeldFollowupSerializesOrdinarySend`) |

`TestLiveAgentsInDMs` checks a question with a staged preview arrives with the
attachment through a real relay and that a consumed stage still sends. Android
journals each request before its row shows, so it sends a preview only when
the card is already shown; its race remains open. The browser engine's ask and
follow-up preview paths share the `sendDM` check but have no journey of their
own.

## MEL-750 video posters — unreleased, November 9, 2026

Owner: "video upload should show a preview or something." A video was a
file card plus a separate Play button.

**Counterpart inspected in source.** Telegram Desktop `5ff61571`:
`history/view/media/history_view_gif.cpp` 794–796 (`validateThumbCache`
draws the thumbnail), 828–871 (Play/Download/Cancel in the middle of it);
`data/data_document_media.cpp` 53–72 (`PrepareGoodThumbnail` takes a frame of
the downloaded file) and 445–500 (`GenerateGoodThumbnail` runs it off the main
thread, once, and caches a failure as "(failed)"). Telegram also sends a small
inline thumbnail with the message; reusing that would be a manifest change, so
it is not reused. Slack and WhatsApp are closed; not inspected.

**Reused/adapted.** The card keeps its existing player, FileChip (name,
size, Download), Close video, Expand and every label. Its top is now a frame:
once the file is on this device (received and downloaded, or a sent file's
kept copy) and Play could open it (≤16 MiB), the first frame near 0.1 s of
the same bytes Play reads, captured in a muted element that is never played
or put in the page, then unloaded (`video-poster.ts`). Captures run one at a
time, only for cards near the screen, give up after 4 s, and are kept in
memory like pictures (not across reloads). The frame is the Play control
("Play video NAME"), with a spinner while the video loads. Without a still
(capture failed, not a video) the dark frame keeps Play; a file still to
download, or too big to play here, shows the frame without Play and its
existing Download / "Videos up to 16 MiB" text. No protocol or manifest
field; `UI_SKINS.md` host API unchanged. Gallery skins Classic/Holonet/Zoom
keep their own copies of the shared player and are unchanged.

| Control / state | Immediate local change | Completion | Failure | Evidence |
|---|---|---|---|---|
| Video card on screen, file here | dark frame with Play at once; still fades in when made | poster (`data-poster="ready"`), video ratio, bounded like pictures | plain frame keeps Play and Download (`none`) | `TestVideoPosterRendered`, `TestImageViewerRendered` |
| Play video (poster frame) | spinner in the frame, "Loading video…" | existing player; Close returns to the same poster | existing notes; Play and Download stay | same |
| Composer while a poster's read is held | key visible | — | — | `TestVideoPosterRendered`: one key 48–245 ms |

Chromium 1440/390 and Firefox 1440/390, local run November 9: poster after
the held read was released 68–332 ms, Play to player 168–404 ms, no page
errors, zero `play()` calls before Play, every capture Blob revoked
(`TestImageViewerRendered`). Not run locally: WebKit (Playwright's Linux
WebKit needs Ubuntu ICU 74/libflite libraries this host lacks); it runs as a
new macOS WebKit CI step (`AGENTNET_VIDEO_ENGINES=webkit`). Not run: the Linux
app's WebKitGTK webview (capture uses Play's interleaved bytes there),
macOS/Windows/Android shells, physical devices.

## MEL-813 compact image groups — November 24, 2026

Superseded by MEL-856 (above): pictures sent together now form a Telegram album.

Three sent 2:1 screenshots filled two square-tile rows on `aa58315f`.
Comic now gives the first image a full-width row with the other two below.
The group dropped from 523 to 409 px at 1280 px and from 324 to 260 px at
390 px, including filenames. It measured 212 px at 320 px. A mixed pair
uses proportional widths, keeping 44 px tap targets on small screens.
A document or failed preview keeps a full-width file row in attachment
order. The single portrait preview measured 482 px before and after at
1280 and 390 px.

Telegram Desktop `a8de5f928ba68197195e6e752293af39d4db8e6c` chooses
`layoutThreeTopAndOther` for three 2:1 images. Its complex layout starts
at five items or when an aspect ratio exceeds 2. Comic reuses the
top-plus-two shape for the reported trio and proportional widths in the
lower row. It keeps the whole previews through CSS, with a 240 px lead cap,
200 px thumbnail cap and its existing exact-attachment viewer. Other groups
use the proportional row layout with up to three tiles per row. Aspect ratios
come from existing lazy image loads and share their cache lifetime. Layout
is linear within an attachment group. Sizing adds no reads or decodes.
[Telegram Desktop layout selection](https://github.com/telegramdesktop/tdesktop/blob/a8de5f928ba68197195e6e752293af39d4db8e6c/Telegram/SourceFiles/ui/grouped_layout.cpp#L122-L175)

| Control or state | Rendered evidence in `TestMessageImagesGroupedRendered` |
|---|---|
| Each wide, mixed and single thumbnail | Enter at desktop width and tap at phone width open the named original and its exact object URL. Tab traverses all three wide thumbnails in order. Every image fetch uses the original sparse index and direction, once. |
| Viewer Download | Click and tap emit a browser download with the exact filename and original bytes. Three fixture landscapes have distinct originals. The mixed document download also returns its own bytes. |
| Close and return | Escape and Close tap restore focus to the exact source. The existing portrait fixture exercises Android Back, focus trap, zoom, pan and pinch. |
| Viewer Drive action | Portrait fixture confirms the existing project-copy action with the exact attachment index and direction, against a fake host. |
| Loading and failed image | A held original keeps its placeholder and opens after it arrives. An invalid PNG falls back to a full-width file row. Its filename can wrap, and file actions remain available. |
| Live arrival during viewer use | The exact viewer opens and downloads while an SSE-triggered chat refresh is held. The viewer stays open when the new message arrives. Reopening the same preview and downloading again reuse its original. |

Disposable Chromium fixture at 1280×844 and 390×844, with trusted Enter on
desktop and tap on phone. Each fresh context opened the first viewer during
a held refresh and downloaded its original, opened the other two, then
reopened the first. Histories contained 10 or 100 messages before the
concurrent arrival. The hold was
468–505 ms on the corrected candidate, including the time to observe the arrival in the
chat. Times below are milliseconds from trusted input. Open feedback includes
two animation frames after the dialog appeared. Ready means the complete
original decoded in the dialog. Download start is the browser event, and
download saved is verified bytes on disk.

| Width and history | First open / same-image reopen, base → candidate | Max open / original ready, base → candidate | Max download start / saved, base → candidate | Max close, base → candidate |
|---|---:|---:|---:|---:|
| 1280, 10 | 47 / 52 → 55 / 41 | 52 / 66 → 55 / 73 | 5 / 7 → 7 / 9 | 45 → 47 |
| 1280, 100 | 54 / 40 → 74 / 66 | 54 / 73 → 74 / 93 | 9 / 11 → 10 / 14 | 42 → 50 |
| 390, 10 | 75 / 31 → 60 / 31 | 75 / 106 → 60 / 72 | 6 / 10 → 3 / 7 | 31 → 31 |
| 390, 100 | 61 / 31 → 60 / 47 | 61 / 72 → 60 / 86 | 3 / 7 → 21 / 27 | 31 → 45 |

Every measured local response stayed below 1100 ms. These samples measure
the local fixture, with thumbnails already loaded when pressed. The separate
seven-image resource run fetched each original once at both widths and
revoked all seven Blob URLs on unmount. `TestImageViewerRendered` also passed
the existing viewer and exact desktop open-in-app route checks.

The corrected Comic layout passed all six scenarios at 1280, 390 and 320 px.
Desktop and phone captures were inspected, including the 320 px failed file.
The 320 px mixed fixture retains the existing narrow document Preview button.
The initial candidate passed disposable Office and Pulp builds from
`agentnet-skins` at `47774ca4`. Rebuild them at the eventual integrated pin and
run the collection qualification. Classic, Holonet and Zoom have independent
`fileChips` renderers. Native shells, physical phone input and other browser
engines remain unverified.

## MEL-751 Play a deferred video on Android

At `aa58315f`, Comic hid Play while the attachment was waiting. Android
therefore offered only Download for the reported 12.3 MB MP4. AgentNet's
`internal/client/filewait.go` defers videos over 10 MiB, and Comic can play
verified video bytes up to 16 MiB in its existing player.

Reused the inspected Telegram Desktop `5ff61571` thumbnail action
(`history/view/media/history_view_gif.cpp` 828–871) and the explicit
download threshold based on Telegram Android `3de37c8c`
(`DownloadController.java`). On Android, Play for a deferred, eligible
video starts the same fetch as Download and shows its progress at once.
The player opens paused after the verified read. Closing the pending
player drops that card's playback request while the download continues.
Offline and failed downloads keep Retry. Decode errors keep Download.

`TestAndroidDeferredVideoRendered` failed at the missing Play control on
the base and passed with the fix. In 390 px Chromium with the Android
bridge simulated, the 12 MiB H.264 MP4 showed progress in 80 ms during a
held fetch. The test also covered offline retry, one read after completion,
paused start, playback, pause, seeking, and Back from the in-app expanded
view with draft and scroll intact. The sent MP4 decoded in the same
fixture. `TestImageViewerRendered`, `TestInlineVideoPolicies`, and
`TestFileFetchRoutes` passed. Native Android WebView playback, codec
coverage, and native fullscreen/Back remain unverified.

The shipped Comic bundle was regenerated with the pinned npm dependencies.
The parent reran the deferred-video fixture against that bundle. Progress
appeared in 195 ms on the shared host, the sent and received MP4 checks
passed, and Back kept the draft and scroll position.

The combined candidate's Back check also closes the expanded player after
metadata becomes available and before the viewer applies the saved position.
It caught the video returning to the start. The viewer now restores the
original position until the expanded player has set its own. Chromium
passed this regression and the existing image/video viewer checks.

## v0.11.0 Cancel of a queued send: recovery batch — November 7, 2026

Not qualified, not released, pre-CI hold. Focused evidence only.

**Counterpart reused.** TDLib `4c6377aa` `fail_send_message` (inspected for
MEL-748 above): a message that cannot go keeps its identity, place and retry.
A held send is exactly that existing `needs_review` state with its in-chat
Retry/Discard. Telegram has no "stop, keep the files" for an upload in flight;
the hold is an AgentNet adaptation and is not verified against a counterpart flow.

| Entry | Interaction/state | Evidence (failed before, passed after) |
|---|---|---|
| `send.cancel-restore` | Cancel of a queued send returns the exact original to the composer, no second send | `TestCancelRestoreRendered` case 1 at 1440 and 390 |
| `send.cancel-refused-restore` | Storage refuses the restoration; after reload, Saved messages → Put back | same test, case 2 |
| `send.cancel-held` (B7) | After a restart the files can't return: Cancel holds the message on this device (`POST /api/schedule/hold_send`); "Stopping…" with no failure or controls until the exact receipt; then Retry/Discard | `TestQueuedSendHoldKeepsFilesAndBeatsAttempt` (race with dispatch, real close/reopen, exact bytes on Retry), `TestLiveSendAcceptsThroughAStalledRequest`, Store harness B7 rows, rendered case 4 |
| `drafts.older-replaced` (B6) | A draft an older AgentNet version's whole-map write replaced is kept first and offered in Saved messages under its own label; Put back fills the composer | journal B6 rows (byte-identical reload, genuine rollback erase, closed page, crash at each write, quota, isolation), Store B6 row, rendered case 5 |
| `drafts.one-tab` | A second tab waits and writes nothing until the first closes | rendered case 3 (guard; browser only) |
| `native.no-locks` (B5) | A browser page without Web Locks (missing, or its request refused) is refused before anything writes. A native shell's page without them (desktop or Android marker) opens read-only: chats, Settings and update stay usable; Saved messages can be read and copied (no Retry, Restore, Put back or Discard); the composer is replaced by "Drafts are read-only in this window"; an unsent message row offers Stop (it holds the message; the host keeps it and its files), and a held row offers no Retry or Discard and says "Stopped and kept. Drafts are read-only in this window, so it can’t be retried or discarded here."; other host actions (reactions, edits, answers) work as usual. With locks the native page writes as usual and a second page waits | `TestNativeWithoutLocksRendered`: two native pages per variant (missing, rejected × desktop, Android) on one localStorage seeded with an older version's draft map, a saved send and a kept original; storage byte-identical in both pages and after a reload, no `/api/dm/send`, no legacy acknowledgement; rejected variants also inject own pending, held and stored rows: the held row shows no Retry/Discard, Stop reaches only `hold_send` (desktop 1280, Android marker 390), Reply's refused draft change says so, the stored send releases nothing; read-only Saved messages Copy text and Open chat work; lock variants: kept item Open chat, Copy text, Discard (newer draft kept), on Android with the lock, legacy records for two synthetic hex chat IDs that stand for the fixture chat on the wire: Restore draft into an empty chat (saved, one acknowledgement), an older legacy draft refused over a newer one (no acknowledgement, newer kept), Retry saved send (one request, one acknowledgement, host holds it once); read-only desktop Outbox: Edit schedule → Save sends one `/api/schedule/edit` and writes no schedule token (host schedule routes stood in; host-side edit persistence is `TestLiveScheduleAPI`); lock variants write and the second page waits. Synthetic Chromium with injected markers: the shells' own web views and a second native activity/instance are not run |
| `recovery.retry-saved-send` | Saved messages → Retry saved send: a held message is never sent from here and says it is stopped in its chat; pending, sent and discarded each say so; a failed lookup keeps it saved | `send-recovery.test.mjs` replay rows; `TestQueuedSendHoldKeepsFilesAndBeatsAttempt` (a replayed admission keeps a held row held; failed before `70a77e12`) |

Click to local feedback / confirmed result, ms, at `8144f161`: send→queued
row and Cancel→restored under 1000 (asserted); held Cancel 60/72 (1440) and
66/76 (390) at `580e04cc`; replaced-draft Put back 60 and 51 at `8144f161`.
Mocked queued-send endpoints over the real daemon page and built Comic bundle;
no skins, native shells, Android or physical devices.

Open: whether each shipped shell (WebKitGTK in the AppImage, WKWebView,
WebView2, Android System WebView) has Web Locks is not proven at runtime.
Refusing a native page was tried (`6bb2899c`) and withdrawn (owner,
November 7): it also took away the app's update and Saved messages.

## MEL-748 v0.10.10 candidate — November 4, 2026

Not qualified and not released. Pre-CI checkpoint not cleared. Owner reports:
the app froze during catch-up, messages sat in queue and were cancelled, every
interaction was slow on the ThinkPad, and a delayed reply reached Amazon_team.

**Counterparts inspected.** TDLib `4c6377aa`, `MessagesManager.cpp`
(`get_next_yet_unsent_message_id`, `fail_send_message`,
`set_dialog_last_message_id`, `set_dialog_last_read_inbox_message_id`,
`send_update_chat_last_message`): a sent message is stored before any network
step and keeps its identity, its place and its retry; a chat's last message and
read state are kept per chat and updated by the write, not recomputed for the
list. Telegram Desktop `a8de5f92`, `api/api_sending.cpp`. Signal Desktop
`5dad34ad`, `sql/main.main.ts`, `jobs/JobQueue.std.ts`. Slack is closed source,
unverified. Adaptation: per-chat scope comes from SQLite triggers (`view_dirty`)
because a second process writes the same store; native checks are unchanged.

**Causes, measured on a private copy of the owner's Zenbook store.** One history
page took 32 s, 87.5% in repeated roster and signature work; the store's only
connection and the spool lock were held meanwhile. A group send then waited on
that lock until its 20 s budget ended, and the failed chain request returned
before anything was stored, so the text came back to the composer. Proven from
source; the exact 12:49 timing is inferred. A held chain request stopped the
one goroutine reading the push stream for up to 30 s per member. The chat list
rebuilt every chat on any write, which is why every control felt slow. Task and
proposal lookups scanned a whole table per row.

| Fix | Commit | Regression |
|---|---|---|
| Catch-up no longer re-verifies rosters per item; pages bounded, rest between turns | `3e41afbe` `a96642c6` `25814cca` | production-default pacing tests, page ≤ flow-control window |
| An accepted message is stored before any network step, same ID through retries | `99b76efd` | `TestQueuedSend*`: stalls, busy spool, restart at each stage, ambiguous accept, terminal failure, cancel/retry/repeat, timeout never cancels, place kept |
| A slow roster request holds that message, not the stream | `cde9b868` `d013bf5b` | `TestHeldChainRequest*`, `TestInboundWaits*`, `TestChainFailure*`, `TestFailingChain*` |
| Group waiting row in place and in view | `b5a55126` | `TestQueuedGroupSendKeepsItsPlace`, `TestQueuedSendRendered` |
| Lists read again only the chats a write touched | `d7ebde4d` `ac2ec42c` `248af359` `f0a55cf6` `60a5c9a7` | `TestViewDirty*`, `TestOverviewKeptSummariesMatchAFreshRead`; every UI test comparing kept and fresh lists fails the package on any difference |
| Task and proposal lookups use indexes | `356fc795` `60a5c9a7` | `TestProposalLookupsFindTheirRowsByIndex` |
| "Mark unread" is refused only for a write to its own chat | `60a5c9a7` | `TestAttentionScopeMovesOnlyWithItsOwnChat` |
| Reactions, edits and deletes do not wait on a stalled request | `4151cbe5` | `TestLiveControlsAcceptThroughAStalledRequest`: 2–13 ms |
| Discard no longer retries first; a refused message keeps its place; a failed list build keeps its marks | `cfc63a4c` | `TestDiscardingAStoppedMessageDoesNotRetryIt`, `TestARefusedMessageStaysInItsPlace`, failed-build step in `TestOverviewKeptSummariesMatchAFreshRead` |
| A group reaction or new chat naming a newer roster step waits without stopping the stream | `391812ad` | `TestHeldChainRequestHoldsAGroupReaction`, `TestHeldChainRequestHoldsANewChatNamingANewerStep` |
| A refusal and a lost request read differently on every host, so a lost request is never told to retype | `4e6aba4b` | `TestP12SendRendered`, `TestMenuOfflineRendered`, `queued_send_check.mjs` |
| Mark unread shows before the server answers | `e7288625` | `unread.mark`, `unread.mark-refused` in `TestUIResponsivenessRendered`; failed without the fix |
| Outbox rows act at once and alone; a deleted chat leaves first; any other write unanswered after 600 ms says so | `b5a81f26` | `TestUIResponsivenessRendered` slow-write pass, `chat.delete`, `chat.delete-refused`; failed without the fix |
| A pending delete does not hide a newer message; unread marks add up and clear alone; a failed list refresh keeps the result | `e66237be` | `chat.delete`, `unread.mark-second`, `unread.mark-third-refused`, `outbox.schedule-cancel`; each failed without the fix |
| A link or notification changing the page fragment is not Back, so it lands where it points; Back after it still reaches the open layer, also after Forward entries are cut and at history's cap (on base too) | `d3d62ac6`, final form `b13be097` `1d4efabf` | `TestComicNotificationLandingRendered`, `TestBrowserBackRendered` |
| A refused dismiss keeps the report list open with its retry (on base too) | `97a14cf4`, corrected in `b13be097` | `TestHeldPersonTurnRendered`; `TestAttentionReplyPendingRendered` and `TestResponsiveEditorDraftsRendered` caught that first version freezing the list when no parent owns its state |
| Deleting a chat that came back keeps it hidden when the first delete answers | `b13be097` | `chat.delete-again` in `TestUIResponsivenessRendered` |

**Measured, input to result on the native route: no HTTP and no rendering.**
ThinkPad at `d013bf5b`, real disk (btrfs on LUKS), a read-only copy of its store,
no network, idle otherwise, built with temporary measurement helpers that are
not in the tree. "Busy" is a history sweep alternating with each route. n=5 idle,
n=8 busy. Milliseconds, p50 / max.

| Route | Current size, idle | Current size, busy | 10x, idle | 10x, busy |
|---|---:|---:|---:|---:|
| First chat list (cold) | 827 | – | 9833 | – |
| Chat list, one chat changed | 130 / 139 | 230 / 275 | 561 / 600 | 924 / **1208** |
| Comic's topic list | 100 / 112 | 151 / 200 | 301 / 311 | 349 / 616 |
| Open biggest chat | 215 / 242 | 305 / 362 | **1959 / 2109** | **1861 / 2093** |
| Open another chat | 134 / 146 | 146 / 185 | **1332 / 1481** | **1179 / 1345** |
| Unread page | 0 | 55 / 171 | 113 / 118 | 477 / **2201** |
| One peer's topics | 103 / 109 | 119 / 134 | **1115 / 1396** | **1120 / 1251** |
| Approvals | 83 / 90 | 118 / 149 | 96 / 107 | 94 / 232 |
| Send accepted | 99 / 101 | 260 / 265 | 148 / 171 | 124 / 258 |

Current size is 256 MB; 10x duplicates its rows (1.77 GB). Zenbook, DB on tmpfs,
loaded by other work, current size: first list 2559 ms, busy list max 783 ms, open
biggest chat busy max 605 ms. Same machine before these fixes: list rebuild
1420 ms, busy p95 3300 ms.

**Amazon_team late arrival, checked against stored times; no message text read.**
The Hub accepted nothing from the sender the owner named from at least November 3
06:00 UTC until November 4 09:00 UTC, so that reply was delayed before the Hub, on
the sender's device. Why is not provable from here; a device suspended for being
outdated is the leading hypothesis and needs that device's records. No row sent
on November 3 arrived late on the ThinkPad or the Zenbook. Rows delayed about 25
minutes on November 4 were held by the Hub while the ThinkPad's app was not running
(13:03–13:28; no crash record, reason unknown) or the Zenbook was off (until 12:14),
and arrived within 24 s of the app starting. Those are offline catch-up, not a
stall. Live arrival on the ThinkPad was 6–10 s on November 4 against at most 3 s on
November 2, during catch-up on v0.10.9; the candidate's fixes address that path,
and live arrival on the candidate is not yet measured.

**Rendered on a real store copy.** Comic at 1440×960 in Chromium on the Zenbook,
real `Live` over a private copy of the owner's store on tmpfs, no network, mostly
build `e7288625`; the 10x reaction picker rows are from a later build. "Busy" is a
catch-up sweep running throughout. Milliseconds, p50 / max.
Sends cannot reach the Hub in that namespace, so confirmed network results are not
measured here. The ThinkPad's rendered numbers are not measured.

| Local feedback | Current, idle | Current, busy | 10x, idle | 10x, busy |
|---|---:|---:|---:|---:|
| First list visible (cold) | **2243** | **1261** | **8642** | **3238** |
| Main tabs, worst of five | 121 / 267 | 150 / 193 | 204 / 207 | 205 / 227 |
| Chat row selected | 167 / 308 | 149 / 502 | 125 / 349 | 173 / 561 |
| Messages visible (a result, not local feedback) | 454 / 1120 | 549 / 1147 | 640 / 2590 | 1891 / **10747** |
| Send row appears | 116 / 134 | 252 / 298 | 88 / 104 | 110 / 151 |
| Composer cleared | 6 / 7 | 8 / 32 | 5 / 6 | 5 / 7 |
| Message menu | 351 / 929 | 225 / 315 | 368 / 585 | 408 / 486 |
| Mark unread | 118 / 198 | 138 / 154 | 125 / 125 | 145 / 145 |
| Reaction picker | 141 / 370 | 98 / 138 | 77 / 92 | 91 / 110 |
| Reaction shown | 79 / 236 | 151 / 178 | 102 / 107 | 108 / 131 |
| Search, type and clear | 28–43 / 45 | 35 / 94 | 25–32 / 36 | 41–55 / 100 |

Later, at `ebe6933b`, normal size: the app shell is visible in 529 ms idle and 708
ms busy; its first list follows at 1860 ms idle and 1507 ms busy. So the screen
responds under a second, and the list content does not.

The only local feedback over a second here is the cold first list. Each cycle ran
two to four times, so these are not percentile evidence. Two misses in these runs
came from the measurement. Mark unread reported "row stayed read" only when the
open chat was already unread (`currentAlreadyUnread: true`), so its count could not
rise. At 10x, a reused store copy kept 👍 from earlier runs, so the click removed
it; with the check accepting removal, 6 of 6 passed. The per-row state was not
logged, so that second cause is consistent with the result, not proven.

**With every write held.** `AGENTNET_LATENCY_WRITE_DELAY` holds each write in the
rendered harness and records each control's first change on screen.
`TestUIResponsivenessRendered` also runs `actions` and `outbox` this way, so this
runs in CI: desktop.yml runs that held-write pass once per OS (once per paint mode
on a diagnostic run), after the normal per-group passes, also for focused workloads,
and fails without its `--- PASS: TestUIResponsivenessRendered/held-writes` line
(PR #119; before it, every workload group repeated the held pass). Before `b5a81f26`, Outbox Cancel, Send now and Save showed only a
disabled button until the server answered, and chat delete showed nothing. After
it, across all 16 suites at 1100 ms: 104 write controls, 0 silent. Of those, 34
change at once but their check passes only when the mock server answers, so whether
that first change is the intended one is not judged. The harness reached 48 of the
84 API paths named in `api.ts`. The others have no measured control: the 600 ms
notice is their only cover, proven on chat delete alone. This is a mocked host and
proves nothing about database or sync contention. The survey ran on a fixture host:
the first version of the notice crashed the real frozen host, which only
`TestScheduleLiveRendered` showed.

Counterpart for the Back guard: Telegram Web K `28bba1b2`,
`src/components/appNavigationController.ts`. Its entries carry a state id that tells
them from others; with the Navigation API it reads `navigationType === 'push'` as a
hash change and compares `destination.index` for direction. AgentNet's browser host
adapts that without the Navigation API, which not every browser it serves has: an
entry with no mark is new, and each mark holds its place, so direction never depends
on `history.length`.

Counterpart for `b5a81f26`: Telegram Desktop `a8de5f92`,
`window/window_connecting_widget.cpp` shows connection status only after a delay
(`kConnectingStateDelay` 1000 ms). AgentNet's 600 ms is shorter to stay under the
gate. TDLib `4c6377aa`, `MessagesManager.cpp:8613` `delete_dialog_history`, removes
the messages locally before `delete_dialog_history_on_server`, and a later message
brings the chat back.

**Not met or not shown.** The first list is over one second at current size and
far over at 10x, with no saved first page to show meanwhile. At 10x under sync,
opening a chat took up to 10.7 s to show its messages, though the row selected
within 561 ms. Fetch paging or a saved first page would be needed: proposals, not
in this candidate. Rendered numbers on the ThinkPad and confirmed network results
are not measured. Other gaps:

- `invites` asks for sign-in synchronously, so it fails with no network.
- 49 UI actions in `Live` still wait on the network inside the request. Their local
  feedback is shown only where a control above measures it.
- Selected reply receivers, `AskAgent`, `/api/send`, `/api/act` replies and
  `/api/request/followup` stay synchronous under the 20 s budget.
- Chain failure with no newer step can leave a message waiting up to 45 s.
- Roster asks on the stream reader traced and not converted, full budget per ask:
  `groupproof.go:411,422,514`, `groupparticipationstatus.go:99`,
  `groupwithdrawaldelivery.go:443`, `groupwithdrawal.go:17`,
  `participation_external.go:1310`, `modelreport.go:331`, `conv.go:1241`,
  `daemon.go:739`, `persons.go:887`, `grouplifecycle.go:214,657`, `groups.go:78`.
  The call graph is by name and over-approximates.
- Freeze: its measured cause is fixed, and every control above stayed under a second
  during a sweep on a copy. A real catch-up with the network running is not measured,
  and send to custody under load on the real app is not measured. Two parts I looked
  at again are not causes on this evidence. `syncContinuityGroups` costs about 100 ms
  before each group send on the Zenbook copy (7 groups, 1 recovered person), after
  the message is already stored. Own-device mirror copies travel in the live lane
  but hold only their own device's queue; both stores have 0 queued there now, and a
  backlog was not measured.
- Every group message asks for one chain per member.
- The browser engine's errors carry no status, so its refusals read "Not confirmed".
  Standalone skins keep their own optimistic copy with no Discard on a `failed`
  answer; the skins gate has not been run.
- Rendered tests with invented data do not exercise the native list: CI's 36
  compared none. Live and browser tests compared 148 kept lists with a fresh read, 0
  differed; real data 15, 0 differed, with one history page error at 10x treated as
  an artifact of duplicating rows, not shown otherwise.
- Comparison cases not run: a writer between stamps, eviction, two concurrent
  readers, delayed duplicate history against read and delete, family writes,
  withdrawal and head changes beyond removal, topic moves, clock archive, last
  message edit or delete in the comparison, Waiting and Held transitions, selected
  receiver changes.

**Bounded runs at `e698f61e`, Zenbook, other work running, `nice`, one browser at a
time.** CI's 36 in 408 s: 35 passed. `TestDeviceRemovalRendered` failed once at its own
`feedbackMs<500` bound with load near 10, then passed 3 of 3 at the same load on the
next commit; this is not qualification. The rendered tests outside CI's list, in 668 s:
36 of 37 passed. `TestScheduleLiveRendered`, `TestUIResponsivenessRendered` with
`actions,outbox` written held, the UI batch and the client send, stream and history
batches passed. At `1d4efabf`, the only later change, `TestBrowserBackRendered` and
`TestComicNotificationLandingRendered` passed. At `e8eaf6dd`, CI's 36 passed, 36 of 36
in 405 s.

**Rendered tests outside CI's list.** CI names 36 rendered tests; no other rendered
test runs there. Of the others, 34 failed on both this candidate and base `cabe5c3c`
when first run. 33 now pass, in one run at `e698f61e`: 9 needed nothing more, 22 had stale
expectations repaired, and 2 found the real defects above. `TestComicSetupParityRendered`
still fails on base and here, at wording changed by `9133893b`, and its later steps
have not run. MEL-749 tracks it and CI's fixed list. Repairs dropped three checks:
first focus on a desktop list row, the steps inside the laptop–Pixel thread, which
no longer has a row, and the Needs you chip in `TestTopicsRendered`, whose fixture has
no current agent. That test also no longer requires a topic switch to keep the last
topic's messages: since `753a4795` the selection is immediate and a topic not yet
loaded shows the opening sketch. `TestHeldPersonTurnRendered` showed a notice can
cover a button at some widths; no check covers that.

**Inventory, by exact definition.** 2052 definitions at this candidate: Comic 943,
standalone skins 753, static pages 217, Android 124, desktop 11, overlay 4. Labels
close no row. Every figure below keys on `definition_id`, from a test-only tagged
bundle (`AGENTNET_INTERACTION_TAGS=1`) that wraps each handler; none of it is the
shipped bundle, and it is not final-SHA acceptance.

| Comic, 943 definitions | Count | Source |
|---|---:|---|
| Own handler in source | 796 | inventory (147 others are structural elements) |
| Handler ran, wide crawl with exact binding | 134 | `runtime_crawl_wide.py`, 3000 s box, 2672 trials |
| Handler ran, ordinary rendered tests | 401 | 53 harnesses, tagged copy of `94689878`: 141 pass, 4 fail, 5 skip |
| Handler ran, either source | 444 | |
| Handler never ran anywhere | 352 | |
| Trial changed the view within 1000 ms | 95 | crawl, 2447 of 2672 trials; 225 no visible change; 41 unbound |

The 4 harvest failures pass on the untagged checkout, `TestMenuOfflineRendered` only
after a harness fix (a retried row stops being failed before its request lands). The 5
skips need their own opt-ins. Of those, `TestExternalAgentUIRendered`,
`TestTypingCombinedRenderedLinkedEngineAndDaemon` and `TestOnboardingRenderedNativeChoices`
pass. `TestGroupReplyReceiverRendered` and `TestRemoteReplyReceiverRendered` fail the same
way at base and here: `#receiver-summary` is not visible at 390 wide. Not investigated;
tracked in MEL-749.

Handlers never run are concentrated in `NewChat.tsx` 19 of 37, `WorkspaceSwitcher.tsx` 19
of 22, `Settings.system.tsx` 16 of 19, `Approvals.conv.tsx` 15 of 20, `InviteSheet.tsx` 15
of 31, `Message.tsx` 13 of 33, `Approvals.card.tsx` 12 of 28, `Settings.profile.tsx` 12 of
24, `Conversation.header.tsx` 11 of 26, `RoomPanel.cards.tsx` 10 of 13 and `Teams.tsx` 10
of 29.

The earlier 87-minute crawl cannot be reconciled: its 3107 rows bound to nothing, and
it ran the untagged bundle. Its figures (2300 fired, 2079 within 1000 ms) are
label-level. A handler having run proves that it ran under a rendered test, not that the
intended result appeared. A measured local-feedback bound exists only for the crawl's 95,
the rows of `TestUIResponsivenessRendered` and rendered tests with their own feedback
assertions. The 1109 definitions outside Comic have no exact evidence: the tags cover only
Comic. This is not exhaustive and it is not a pass.

**Nested JSX discovery repair, November 5: source only.** The pinned build
compiler now supplies TS/TSX JSX nodes and each node's own attributes for both
inventory and test tagging. A child callback inside `footer`, `trigger` or
`render` no longer becomes a parent callback, and nested physical inputs retain
their own definitions. The concrete Bring back, Reset title and Save inputs are
separate required rows; the rename input and form-submit callback remain separate
from the Save button. Synthetic source regressions reject malformed JSX and
check comments, strings, templates, generics, spreads and following siblings.

Exact unchanged product sources reconcile 2077 prior rows to 2151: 2028 retain
IDs, 46 rename at the same positions, 77 positions are added and 3 false parent
rows are removed. Sixteen old IDs now name different positions; old execution
evidence must not transfer through those IDs. The six list-snapshot fixture IDs
retain their exact source positions. These are source populations, not distinct
reachable-control or state totals. Four non-JSX fragment warnings, opaque
spreads, owner/state/keyboard/native/skin mapping and rendered acceptance remain
open. No new rendered case or production behavior is qualified by this repair.

**List-snapshot rapid input, November 5: focused source fix only.** Scrolling the
whole pending-selection card could move Cancel beneath Add's pointer: a repeated
click cancelled the selection while its snapshot request remained held. TeamPeople
now reveals the status text, leaving the later recovery actions below it. There
is no debounce or event-detail filter. The actual Comic component fixture
(`--family team-snapshot`) has 16 wide/narrow cases for pending/rejected snapshots,
duplicate input, concurrent selection/removal, deliberate Cancel/Retry and stale
completion. Twelve separate adjacent cases cover fixed-coordinate detail1 clicks,
emulated touch taps and Enter/Space Cancel/Retry at both widths. Each checks intended
local feedback separately from the mock-backed result, independent controls and
zero parent submits, group creates/invites or navigation. Two live handler-noop
faults fail the measuring path. These are synthetic component results, not unique
control totals, real-store proof or complete C1 acceptance. Other owners,
touch Cancel/Retry, pen, skins, native platforms, real sync/DB contention and the
remaining states are unverified; production bundle rebuild is still pending.
The task-owned wrapper records configured runtime policy, process pins and cleanup;
earlier receipts sampled pre-activation settings, while later keyboard/negative
receipts additionally record active/running policy. Neither group clears pre-CI.

**C1 harness repair, November 5: subset only.** The 43-row discovery index is
not an executable all-control gate. `c1_controls_rendered.cjs --family
new-group-selection --part 0` (and part 1) defines disjoint wide/narrow selections:
six control types, 41 individually bound checkbox targets and 91 state/input
cases per viewport/backend cell, 546 required cases across both widths and three
synthetic backend modes. Seven C1 source rows participate; the parent `onBack`
callback aliases the Back button, while its `onCreated` callback remains missing.
The runner records trusted input, new intended DOM states across paint opportunities,
rendered screenshot completion as a conservative feedback upper bound, separate
local-result timing and another bounded control while the synthetic request is held
or failed. Candidate/source, bundle, browser payload and runner hashes bind each run.
Live injected failures exercise the measuring path, not just fabricated validator
records. This does not close all dimensions of any source row: the other 36 C1 rows,
selected-person Remove buttons, creation/recovery controls, real normal/10x history,
cold/warm app and DB/sync contention, stale/newer state, input variants, other skins
and supported platforms remain open. No release or pre-CI qualification follows.

Routes: `docs/HOST_API_ROUTES.md` documents 126 paths; 46 were seen as real requests under
those tests. Many rendered tests answer from an in-page stub, so unseen does not mean
unused, and seen does not mean correct.

The 16 definitions the earlier oracle marked failed or unreached: 12 now have a
handler or a within-bound result; 4 do not (`Approvals.card.tsx#reply/div/#1`,
`Message.tsx#needsHumanDetail/summary/#2`, `NewChat.tsx#shownAgents/Button/onClick#2`,
and `Message.tsx#needsHumanDetail/button/onClick#8`, which no longer exists under
that id). A handler having run does not settle the intent those trials found missing.

**Browser Back.** With the navigation API, leaving goes in one hop to the entry before
this document, from the browser's own list, and at most one more step past it. A load
records what was behind it on the entry, so a traversal it can be sure of needs no
timer. Real runs of `TestBrowserBackRendered`: Chromium and Firefox pass every case
locally, walk at the history cap 49 and 75 ms (Chromium was 413 ms, Firefox stuck: it
goes on listing entries it dropped). macOS WebKit runs only in CI, for the first time
in this candidate's run. Real older browsers and Safari: not run; "older engine" here
is Chromium with the API removed. A page-cache return is covered by the contract
model only: Playwright's browsers do not exercise it here.

Stated limits, each without a timer-free answer because a slow traversal and none look
the same to the page: a tab open from before this version and an engine without the
API at the cap or with an unmarked entry can write the guard on input after a second,
while a traversal may still be coming (two writes, and Back still leaves). `location.replace`
on an engine without the API, with forward entries and nothing behind, records the wrong
side: Back stops dismissing layers until reload. Rare and older engines only; not tested on a
real one.

**Send to custody under real catch-up.** `TestSendCustodyDuringCatchUp` (opt-in, real
binaries, local Hub). Results at the frozen SHA are recorded in the release evidence. Two
measured behaviours stand without a change here, because each is stream design or the
owner's 45-second retry rule: a message sent to a device draining 1000 missed messages can
wait behind that backlog (21 to 40 s at most, p50 under 700 ms), and after a relay outage
arrival took 26 to 42 s, mostly after custody, which is consistent with the peer's
reconnect wait (inferred from timing).

**`view_dirty` triggers under contention.** Same commit, same journey, side by side at
load about 20, triggers on and off, one run each, 3000 rows, non-race. Send accept p50 on
and off: 124/125, 160/140, 162/257 ms by phase. No send cost is visible at this sample
size. Bulk insertion cost stays as measured: +118 microseconds per row.

## MEL-741 / MEL-742 candidate — November 3, 2026

Bounded frontend changes on `mel741-742-read-scroll`; no release qualification
or deployment. The matching collection branch has the same name.

Counterpart evidence reused from the November 2 diagnoses: Telegram Desktop
[a8de5f9, history_widget.cpp:8520–8533](https://github.com/telegramdesktop/tdesktop/blob/a8de5f928ba68197195e6e752293af39d4db8e6c/Telegram/SourceFiles/history/history_widget.cpp#L8520)
separates end, unread-bar and explicit-target placement. AgentNet now aligns the
DOM unread separator with the scrolling viewport (below Zoom's sticky header),
keeps that entry anchor through resize/history reconciliation, and releases it
on user scroll/navigation. Quotes and exact notification targets retain their
own navigation. Classic workspace restoration no longer reapplies saved pixels.
Holonet already used the unread separator; its missing resize retention is fixed.

For reads, the transferable TDLib pattern inspected at
[4c6377aa, MessagesManager.cpp](https://github.com/tdlib/td/blob/4c6377aa7386c39217878a9a56d581922ad37ca4/td/telegram/MessagesManager.cpp)
is local attention presentation reconciled with authoritative read state. This
candidate adds an exact conversation/message/author/generation presentation
overlay over Comic's native snapshots. A visible late catch-up row needs no
entry-generation match; a newer deliberate unread mark on an existing row
retains its generation. Native snapshots remain intact for rejection recovery.
Accepted actions reconcile through fresh native views; acceptance without a
committed read restores attention and the existing reopen-to-retry error.
No change to encrypted read synchronization, Hub ordering or native permissions.
Returning-device catch-up attention coherence remains outside this candidate.

| Inventory | Intended local feedback | Completion/recovery | Executed evidence |
|---|---|---|---|
| MEL-742 Comic ordinary unread/end entry, cold and warm | unread divider at top; no unread at newest | image and older-history layout keep anchor | `TestReadScrollRendered`, 240/2400 rows, 1440×900 and 390×900 |
| MEL-742 scroll, paging, Latest, quote/exact navigation | user movement releases entry anchor | subsequent resize does not pull reader back; exact focus wins | `TestReadScrollRendered`, `TestNormalRowUnreadRendered`, `TestTimelineNavigationRendered` |
| MEL-741 visible read, chat badge and workspace total | exact visible rows clear before native API completes | stale refresh cannot resurrect; unseen sibling/tail retained | `TestReadScrollRendered`, `TestComicDeliberateUnreadStore`, `TestComicVisibleUnreadRows` |
| MEL-741 rejection and reopen retry | current raw unread restored with explicit error | reopen retries; accepted-without-commit also restores | `TestReadScrollRendered`, `TestViewedTopicReadConvergesWithoutPush` |
| MEL-742 Classic/Zoom/Holonet ordinary entry and scroll | selected pending conversation paints before long history render; then unread/end placement | image/older history preserve entry until wheel/touch/key/scrollbar/exact navigation | collection `tests/read-scroll.test.mjs`, 240/2400 rows, 1280×844 and 390×844 |
| MEL-742 Classic saved workspace | ordinary unread/end placement owns restored chat | saved scroll cannot overwrite it | collection rendered startup restore block in `tests/read-scroll.test.mjs` |

Measurements use browser `performance.now()` at input and requestAnimationFrame
at the first visible condition, with a strict **under-1000-ms local-feedback**
assertion. Local pending navigation and completed history placement are measured
separately; pending is never reported as completed. Read API completion is held
in the rendered read tests; native rows are asserted still unread while the
local presentation is clear. Stream refresh and late-generation arrival run
while those writes remain pending. Tests use invented data, Chromium on this
loaded Linux laptop, reduced motion for the history matrix, and existing CSS.

Comic measurements (final focused run): cold placement 85.1–618.4 ms, warm
placement 39.4–212.7 ms, wheel feedback 16.8–18.0 ms, five-row optimistic read
127.2–206.4 ms. Cold placement includes the invented provider's local completion;
it is not a remote-delivery latency claim.

Collection measurements (final augmented entry run, milliseconds):

| Surface | Local pending feedback | Wheel feedback | Completed entry placement |
|---|---:|---:|---:|
| Classic | 11.2–185.0 | 21.3–190.8 | 220.1–3236.4 |
| Holonet | 13.6–184.6 | 19.3–181.9 | 238.1–3031.4 |
| Zoom | 11.0–59.7 | 17.1–54.9 | 96.5–1323.9 |

The 2400-row standalone render can exceed one second; the selected pending
conversation is already visible and no completed placement is claimed while
it renders. This is a local-feedback result, not a claim that complete history
rendering takes under one second. A more loaded prior run measured Holonet
completion at 9053.6 ms with 152.4 ms local pending feedback; no parity or
complete next-release inventory qualification is claimed.

Verification commands (all from the respective worktree; no race shards or
full UI/collection suites):

```sh
export AGENTNET_PLAYWRIGHT=/tmp/agr/pw/node_modules/playwright
export AGENTNET_CHROMIUM=/usr/bin/chromium TMPDIR=/tmp/agr
go test ./internal/ui -run '^(TestComicDeliberateUnreadStore|TestComicVisibleUnreadRows|TestViewedTopicReadConvergesWithoutPush|TestReadScrollRendered|TestTimelineNavigationRendered|TestNormalRowUnreadRendered)$' -count=1 -v
go test ./mobile/core -run '^(TestAppUnreadRealWorkspacesMutesReadAndTyping|TestAppUnreadDelayedReadFences|TestSessionUnreadReusesComicOverview)$' -count=1 -v
go vet ./...
# Collection worktree, with AGENTNET_SOURCE pointing to this AgentNet worktree:
node --test --test-concurrency=1 tests/read-scroll.test.mjs tests/deliberate-unread.test.mjs tests/zoom-thread-refresh.test.mjs
```

AgentNet: the final six-test focused batch passes, zero failures/skips. The
visibility VM, read/scroll rendered test and read convergence checks were also
rerun after their affected changes. The old
visibility VM needed the new entry refs in its fixture; its assertions remain.
Native badge: three top-level tests plus five delayed-read subtests pass.
`go vet ./...` and TypeScript type checking in a disposable source copy pass.
Collection: 19 tests pass with zero failures/skips; the augmented entry timing
and saved-workspace checks also pass in the separate focused rerun:
`node --test tests/read-scroll.test.mjs` (7 tests, zero failures/skips).

Limits: Android-host/phone-viewport Chromium is executed, physical Android
WebView and other native platforms are not. Office/Pulp inherit these shared
Comic changes when rebuilt; overlay bundles were not rebuilt or independently
rendered. Standalone skins' MEL-741 read implementation is unchanged; this
candidate's optimistic-read fix is in the shared Comic store. Native badge
production code is unchanged: its existing local-commit sink, stale-revision
fences and shared overview/cache checks pass. `TestComicSetupParityRendered`
was excluded as requested. Embedded bundles and collection `published/` remain
for integration/release; no generated build output is committed. Screenshots
and full logs stay under `/tmp/agr/mel741-742-*`, outside both repositories.


## Video in the Linux app — released in v0.10.5, November 2

Owner, Linux app: "Smaller video" prepared again on each click; playback
froze about 3 s in ("progress goes, but frame is stuck"); "maximizing the
video crashes the app completely".

Counterparts inspected in source: Telegram Desktop 5ff61571
`media/view/media_view_overlay_widget.cpp` `OverlayWidget::toggleFullScreen`
(3185) and `playbackToggleFullScreen` (6058): video opens in Telegram's own
viewer over the window; full screen is its own geometry, not the toolkit's
element fullscreen. Telegram Android 3de37c8c `messenger/video/MP4Builder.java`
`createStsc`/`createStco` (508–580): samples are written as the converter
delivers them and each run of one track's adjacent samples is a chunk. Slack
and WhatsApp are closed; not inspected.

AgentNet adaptation: the Linux app turns WebKit fullscreen off (its
fullscreen controller aborted the app, WebKitGTK 2.50.4) and the player shows
Expand, a window-size view of the same in-memory video. Prepared MP4s and
MP4s played in WebKitGTK are rewritten so every sample is its own chunk in
time order (`video-interleave.ts`); the packets are unchanged.

| Control | Immediate local change | Completion | Failure | Evidence |
|---|---|---|---|---|
| Expand (video, where native fullscreen is off) | window-size view opens, inline copy pauses | same place and play state; Esc, Close or Android Back carry both back | view closes with the inline video if the video is released | `TestImageViewerRendered`: feedback 67–133 ms over three runs at 1440 and 390 |
| Smaller again (video already prepared or preparing) | nothing restarts: progress or the prepared file stays | same prepared file (same hash) | — | `TestMediaSenderRendered` |
| Smaller after Original | prepared file returns at once | same prepared file, no new preparation | — | `TestMediaSenderRendered` |

Chromium 1440×900 and 390×844, local runs November 2; `fullscreenEnabled`
was forced off in the page to show Expand. Playback after the rewrite was
measured in the real Linux app shell (the v0.10.4 AppImage extracted, a
synthetic 12 s 24 fps clip in mediabunny's layout): before, the picture stuck
at 2.0 s (48 presented frames in 12 s) while time ran on; after, 286 frames
in 12 s with and without sound, rewrite 179 ms for 12 MB. The CI-built
AppImage (push run 41437279765, f2baf644) reports WebKit fullscreen off and
`document.fullscreenEnabled` undefined, so Expand shows; the v0.10.4 AppImage
reported both on. Not run: the crash itself (needs the owner's input path),
macOS/Windows/Android shells, the gallery skins' own video player
(skins/shared/video-file.mjs keeps native controls only).

## Agent dismissals run side by side — released in v0.10.5, November 2

Owner: "dismissing the agents from chat asyncronously. right now I click
\"dismiss\" and have to wait for 10-15 seconds until I can dismiss the next
one." Cause: the room's `useRoomAction` held one lock for the whole room
through the dismissal POST and the open conversation's reload, so every other
card waited.

Counterpart: Telegram Desktop 5ff61571
(`boxes/peers/edit_participants_box.cpp` `ParticipantsBoxController::kickParticipant`,
`api/api_chat_participants.cpp` `ChatParticipants::kick`): the row is removed
locally first, then the request is sent; `_kickRequests` dedupes per
(channel, participant) and nothing locks the list. Slack and WhatsApp are
closed; not inspected. Reused locally: the device-removal store pattern
(per-key pending entry, one shared request for repeated input, failure
restores with its reason, presentation only).

AgentNet adaptation: the card is not removed before the answer. Its own
button turns "Dismissing…" (disabled) at once and every other card stays
usable; the "left · dismissed by you" notice still waits for the refreshed
room (the existing phone rule). The reported participation never changes
locally. A saved dismissal clears when the conversation shows it ended.

Evidence: `TestAgentDismissalsRendered` (`agent_dismissal_rendered.cjs`,
actual `RoomPanel`/`RoomSheet` and Store, held synthetic dismissals) at 1440
and 390: three dismissals clicked in a row, each "Dismissing…" in 38–125 ms
from an actionable click (three local runs), all three sent while none
answered; repeated input shares one request; no notice before
confirmation; the second answering first shows its notice while the others
keep waiting; a refusal restores only its own Dismiss with the reason; a
late refusal after the agent ended elsewhere brings nothing back; the
unsent flag clears; a desktop draft survives. Fails on 02c23f7e (the second
click shows no wait within 500 ms). Pending and settled images inspected at
both widths. Added to CI's rendered list. `TestComicPhoneRejoinRendered` (not in
that list) passes its dismissal checks, then stops at a later step,
"Bring Analyst in", exactly as on 02c23f7e: a separate existing failure,
not fixed here.
Not covered: the daemon's own time per dismissal (the owner's 10–15 s) is
not measured; the room no longer waits on it. The phone single-guest bar
already waits per guest. Human guests' End still uses the room lock.

## Past agents in the room panel — November 30, 2026

Telegram Desktop at [`5ff61571`](https://github.com/telegramdesktop/tdesktop/blob/5ff61571/Telegram/SourceFiles/boxes/peers/edit_participants_box.cpp#L1483-L1493)
uses distinct Members and Removed lists. Its Removed list offers Add to Group
through a [participant action](https://github.com/telegramdesktop/tdesktop/blob/5ff61571/Telegram/SourceFiles/boxes/peers/edit_participants_box.cpp#L2104-L2118).
AgentNet uses that list separation and row-local action in its existing chat
panel. The removed list becomes a disclosure because it contains past agent
visits, which can repeat. Comic and Office use the same room component in the
desktop panel and phone sheet.

| Control | Immediate local feedback | Result and recovery | Rendered case |
|---|---|---|---|
| Past agents (N) | Opens or closes the list | Starts closed. Counts distinct agent identities, with their latest past visits ordered newest first. Current and invited agents remain above it. | `TestPastAgentsRendered` opens, closes, and reopens with Space. |
| Show earlier | Reveals or hides earlier visits | Keeps the timestamp, exposure and dismissal details of each earlier record. | `TestPastAgentsRendered` reveals and hides the duplicate agent's earlier record. |
| Bring back, latest or earlier visit | Opens the invitation picker with its loading status | Same exact-participation refresh and history preselection. A refresh failure restores the room action with an error, and an agent that has already returned shows its current state. | `TestPastAgentsRendered` holds and rejects a refresh, retries, checks both visits' history selections, and simulates a concurrent return. |
| Invite again, previously cancelled invite | Opens the same loading picker | Preselects the original agent after refresh. | `TestPastAgentsRendered` cancels one pending picker and opens another to completion. |
| Close while the picker refreshes | Closes the picker and returns to the room | A late response cannot reopen the picker. | `TestPastAgentsRendered` closes before releasing the held response. |

The dismissal toast's existing Bring back action remains visible after
confirmation. The fixture checks that opening or closing a picker sends no
invitation. Its only write is the synthetic dismissal used for the toast check.

Executed on Linux Chromium at 1440 × 900 and 390 × 900, with 10 and 100
earlier messages plus the same visit records in each run. All eight
skin/width/history cases passed. Local feedback took 48–195 ms. Releasing
the held refresh to the preselected picker took 112–200 ms. The four
collapsed/expanded pairs were inspected. The fixture uses a synthetic host.
Native engines, live invite delivery and full release qualification were
outside this run.

## In this chat as a compact members list — December 1, 2026

Owner: "sidebar is also horrible ux" and "I have 13 agents here, why do I
have to scroll for a minute to see them all?" (the "My agents" chat).

Counterparts: Telegram Desktop at [`5ff61571`](https://github.com/telegramdesktop/tdesktop/blob/5ff61571/Telegram/SourceFiles/boxes/peers/edit_participants_box.cpp)
lists group members as one row each (photo, name, one status line). Row
actions such as Remove live behind the row
(`ParticipantsBoxController::rowContextMenu`), not on the row. Slack's
channel member list (closed source; observed, not inspected) works the
same way: avatar, name and status, with actions on the member's profile.
AgentNet keeps its own room component and replaces each tall card with such
a row (`RoomPanel.rows.tsx`). Comic and Office share it in the desktop panel
and the phone sheet.

Duplicates: one agent in several topics has one participation per topic
(`participationtopic.go`: a different scope is a distinct, signed record).
Main's grouping (`RoomPanel.model.ts` `byAgent`, keyed on host address and
agent id) shows it once and lists its topics. The header counts distinct
agents. No record is merged in data. Each topic keeps its own What it saw
and Remove. "My agents" had 13 active participations for 4 agents because
`agentnet ask --from-agent` opens a topic per native session. The timeline
repeated every topic's invite and join records in Main flow because event
rows never carried a topic. They now carry the participation's signed topic
(`livedm.go` `scopedEventTopics`), so a topic agent's records show in that
topic and Main keeps only Main's.

| Control | Immediate local feedback | Result and recovery | Rendered case |
|---|---|---|---|
| Agent or guest row | Opens or closes the row in place (chevron turns) | A closed row shows avatar, name, device and one line: offline or working, "Runs outside this group", who invited a group member agent (when it was not you), its topics and since when. A record that needs attention shows its warning in red instead. | `TestRoomMembersRendered` opens the 6-topic Pi row. `TestP6GroupAgentsRendered` reads the inviters, device, offline queue and outside-host flag. |
| Open row: state text | Shown once per row | The agent's state text (for example "Member of this group…" or the outside-host disclosure, "that device receives every new message and file here until the agent is removed"). Never repeated per topic. | `TestP6GroupAgentsRendered` (healthy state not red; outside disclosure), `TestOwnInviteBrowserHostJourney` (active member row). |
| What it saw, per topic (eye) | Opens that participation's What it saw sheet | Read only. | `TestRoomMembersRendered` opens "What Your Pi saw in Task from Claude". |
| Remove agent / Dismiss, per topic (hand) | Its button turns "Removing…"/"Dismissing…" (disabled) at once; other rows stay usable | Ends only that topic's participation. A refusal restores the button with its reason. | `TestRoomMembersRendered` (write for pid `pibezos-1` only), `TestAgentDismissalsRendered` (three in a row, refusal, late refusal). |
| Remove from all topics / Dismiss from all topics | Same pending state on each topic | Ends every participation of that agent in this chat. | `TestPastAgentsRendered` ("one Dismiss ends every topic invitation of that agent"). |
| Leave (a guest's own row) | Disabled while the room is busy | Unchanged behaviour. | Existing guest checks. |
| About agents and guests here | Opens or closes the note | The explanations each card used to repeat, said once. | `TestRoomMembersRendered` checks the text appears once. |

Executed on Linux Chromium with a synthetic host. "My agents" has 13 active
participations (Claude in 6 topics, Pi·Bezos in 6, Codex in 1, Pi in Main)
plus a dismissed one. "Ten agents" has 10 agents in 2 topics each. Comic and
Office ran at 1366 × 768 and 390 × 844, and all four cases passed. Results:
4 rows and header "Agents 4"; the 6-topic line; one row ≤ 52 px; all ten
rows of "Ten agents" visible without scrolling at 1366 × 768; no sideways
overflow. Opening a row took 40–45 ms. A Remove reached the daemon write in
40–45 ms (both under 1100 ms). The updated dismissal, past-agents, P6 group,
own-invite, group-parity and related room checks (20 rendered tests) pass.
Images inspected: closed, open and ten-agent views in both skins at both
widths, and the outside-member view at 390.
Not covered: native WebKitGTK/WebView2/Android webviews; real hosts; full
release partitions (left to Zenbook).

## Big received files wait for a tap — unreleased, November 1

Owner: "large video files (>10Mb) should be offered for download instead of
instantly playing. same as on Telegram". Counterpart inspected in source:
Telegram Android `3de37c8c` `messenger/DownloadController.java` 261–263
default presets: low (roaming) photo 1 MB, video 500 KB, file 500 KB; medium
(mobile data) photo 1 MB, video 10 MB, file 1 MB; high (Wi-Fi) photo 1 MB,
video 15 MB, file 3 MB; its server may replace them (not checked). Telegram
Desktop `5ff61571` `data/data_auto_download.cpp` 20–21, 91–102: photos and
files up to 8 MB, autoplay video/GIF streamed up to 50 MB. Reused: Android's
medium video bound (10) and high file bound (3), applied in MiB; a waiting
file shows its size and a download control that becomes progress, then the
ordinary actions. AgentNet adaptation: pictures are always kept (owner:
"photos as today"); no per-network presets; video plays only after the whole
file is here (no streaming); a file the relay lost says so.

| Control | Immediate local change | Completion | Failure | Evidence |
|---|---|---|---|---|
| Download · size (waiting file) | progress bar at 0% before the request returns | progress per held answer, then Play (≤16 MiB video) or save | "Couldn’t download: …" with Retry; state kept | `files.big-download-refused`: feedback 31 ms, refusal 361 ms (300 ms invented) |
| Retry download | progress bar at once | as above | as above | `files.big-download`: feedback 15 ms, done 921 ms (300 ms + 4×120 ms invented) |

Chromium 1440×960, `media` suite, daemon host, local run November 1. Not
run: WebKit, native Windows/macOS/Android shells, 320 px, 10x history,
concurrent synchronization. Leaving the chat keeps the download running in
the device; returning follows it again (`fetch: "fetching"`), not rendered
in this suite.

## Chat open and history paging — research, November 1

Opening a chat (owner: "investigate why opening a chat is slow"). No
interaction changed yet; the two `outbox` indexes (3b5aa442, 72d5419c) are
storage-only. Counterpart inspected in source:

- Telegram Desktop `5ff61571`, `history/history_widget.cpp`: lines 229–231
  `kMessagesPerPageFirst = 30`, `kMessagesPerPage = 50`,
  `kPreloadHeightsCount = 3`; `firstLoadMessages` (5027) loads 30 at the end,
  or 50 around the first unread or a jumped-to message (offset −25);
  `loadMessages` (5098) asks 50 older than the oldest loaded;
  `preloadHistoryByScroll` (5410) loads older within three screens of the
  top and newer within three screens of the bottom.
- Telegram Android `3de37c8c`, `ui/ChatActivity.java`: 3135–3137 first load
  15–25 messages by device class; 13926–13928 load 50 older when within
  `checkLoadCount` (5) items of the top.

AgentNet today: Comic already mounts only the newest 24 message groups and
reveals 80 older groups on backward scroll (`Conversation.timeline.tsx`
`INITIAL_PAGE`/`HISTORY_PAGE`), and prefetches a chat on press/hover. The
fetch itself is whole-chat. On a private offline copy of the owner's store
the 641-message chat's `/api/dm` takes 236–356 ms (525 KB JSON, 8 ms
encode): whole-chat load 35%, group history 18%, participations 11%,
per-message request/proposal/agent checks ~20–25%. Fetch paging would remove
only the per-message share (~0.3 → ~0.2 s) and needs every consumer that
reads the whole `messages` list guarded (about 15, one of them topic merge).
Unverified: Comic-side processing time of a whole view; a Telegram server
page size other than these client constants.

Corrected November 4 (MEL-748): those shares were measured on one chat at
current size. The same store at 10x, and the list under write load, showed
whole-table scans per row and a list rebuilt on every write; fixing those took
the 10x open on the Zenbook from 4.4 s to 1.4 s without paging. Paging remains the remaining
step for a chat that size.

## Message times carry their day — unreleased, November 1

Owner report (Comic on the phone, screenshot): messages showed only "8:27 PM",
so a conversation scrolled away from its day divider did not say which day.
Owner decision: keep the day dividers and put the day on each older
message's time. Counterpart: Telegram and Slack keep a time on each message
and a "Today"/"Yesterday"/date divider between days, with the full date on
hover (from knowledge; not re-checked). The per-message day goes beyond
them by owner decision; its forms follow the chat list's existing `when`
(time, weekday, date). No new control. The time on a message and on the
join/leave/invite lines reads "6:13 PM" today, "Yesterday 6:13 PM",
"Thu 6:13 PM" within the week, "Oct 24, 6:13 PM", and "Oct 24, 2025,
6:13 PM" from another year; hovering it shows "Thursday, October 29, 2026 at
6:13 PM". The former "Oct 29 · " prefix for a message sent on another day
than it arrived is folded into the same stamp. `clock_format_check.mjs`
(`stamp`, four zones incl. a DST night, ≤4 formatters per batch);
`latency_fixture.mjs` parity now allows "Yesterday" near midnight. Classic,
Holonet and Zoom (agentnet-skins 621a603, owner decision "Yes, add them")
gained Comic's day lines and the same message stamps with the full date on
hover; a message minutes after midnight starts its own group.
`tests/message-day-stamps.test.mjs` mounts each at 390 and 1280 px on today's
clock and a fixed January 3 clock (fails on the previous skins). Their
published packages follow at the next gallery release.

## Invited agent on an offline or outdated device — unreleased, October 31

Owner report (phone, v0.10.1): own Claude stuck "Joining on admin/linux-laptop…"
with nothing happening; that laptop ran no daemon and was on v0.10.0. Owner
asked for "offline" and "version is behind, update it". Counterpart: Telegram
and Slack show a contact's offline/last-seen state beside the conversation
(from knowledge; not re-checked). No new control; the invited agent's line
in the header strip and the **In this chat** card now reads:
- host device not connected in the current relay directory: "Laptop is
  offline · joins when it’s back";
- host device suspended by the relay (behind its release): "Laptop’s AgentNet
  is behind · update it there";
- connected, current, or no current directory: unchanged server text.

`own_invite_rendered.cjs` (TestOwnInviteBrowserHostJourney, Comic 1280/390,
`unshare -rn`): the real browser views, taken with the host daemon stopped,
show the offline line; the same view with the host marked suspended shows the
behind line, and connected shows "Joining on". The fixture also answered the
read-only `/api/topic/transfer/location` lookup as a write and failed on
HEAD; it now answers it as a lookup. `host_note_check.mjs` covers the model,
`TestDirectorySuspendedDevice` the directory field.

## Gallery skins update automatically, trust kept — unreleased, October 31

Owner request: installed gallery skins update with the app. Owner decision:
an update keeps trust given to the exact version it replaces (it used to ask
again). Counterpart: browser extensions, which update in the background and
ask again only when an update asks for more permissions (Chrome extension
documentation, from knowledge; not re-checked for this change). A skin has no
permission levels, so a gallery update never asks; an import still does.

Changed interactions, in `skin_gallery_rendered.cjs` (desktop light and phone
dark, Chromium, `unshare -rn`):
- **Update** in Settings → Appearance → Skin gallery: unchanged immediate
  "Updating…" feedback; **Use Pulp** then mounts the update with no trust card,
  and the stored trust names the new digest.
- **Opening AgentNet** after a newer version is published: no control; the
  open installs it in the background and the next open uses it, again with no
  card. The card lists the new version, with no Update control. The open after
  that leaves only the newest version in storage.
- First install still shows the trust card (unchanged assertions).

`skin_gallery_check.mjs` covers trust carried only from the exact replaced
digest, never for an untrusted skin or other bytes, no update past the running
release, nothing installed that was not, and a tampered update leaving the
stored version and trust alone. Both fail or are absent on the old code.

## v0.10.1 macOS desktop interaction — published by owner decision, October 30

Dispatch run 41110291903 on 6102c314 (`interaction_qualification`, Android
included): Linux and Windows desktop interaction and Android qualification
passed. macOS failed in all three attempts:

| Attempt | Engine | Action (feedback ms; first DOM change; first frame) |
|---|---|---|
| 1 | WebKit | `message.menu-open-0`, `topics.all-open`; Chromium `topics.direct-menu` missing control |
| 2 | Tauri WKWebView | `history.group-outcomes-open` 1419/1/–, `settings.open.permissions` 1097/10/–, `unread.later-page` 1000/65/–, `message.menu-open-0` 1083/59/1085, `agents.default-open` 1004/34/–, `settings.section-your-devices` 1106/12/–, `storage.drive-move-review` 1011/25/–, `workspaces.shared-name-save` 1127/11/– |
| 2 | WebKit | `navigation.outbox` 1196/15/–, `topics.all-open` 1040/8/–, `groups.members-open` 1186/9/– |
| 3 | Tauri WKWebView | `agents.default-open` 1145/36/1154 |
| 3 | WebKit | `groups.members-open` 1019/7/1035 |

Where recorded, the first frame came at about one second with 2–3 frames in
total (the passing runs: 34–89 ms). The failing actions sit at vector
positions 1–3, and the actions before them took 3–128 ms. Attempt 1 passed
every native Tauri action. The web interface is unchanged since v0.10.0,
whose macOS run (40974329818) passed. The cause is not proven; hypothesis:
about one second of throttled or starved painting on the CI Mac. Owner
decision: publish v0.10.1 with this evidence; investigating the stall is a
follow-up. Not a pass, and no earlier limit is relied on.

## Never-run own request in a device thread — unreleased, October 30

Owner report: Reply on a needs-attention card for a request that never ran
(MEL-580, ended terminal session) failed with a validation toast, and the card
had no Mark as handled. Changed: that card (Comic device thread, own request on
its host) now shows the recorded reason and the existing Mark as handled
control (ConfirmSheet → `/api/act` resolve, the F02 local-first dismissal); it
no longer shows Reply. Evidence: provider regression
`TestOwnNeverRunRequestClosesFromDeviceThread` (actions, reason, no
continuation; resolve clears). Not yet run: a rendered test of this card state,
latency measurement and other skins.

## MEL-713 step 1 — released in v0.10.0, October 30

Nothing starts a version 1 turn (docs/plans/MEL_713.md). Changed controls:

- Device thread composer (Comic): Send shows "Old device conversations are
  read only now…" at once and posts nothing; the typed draft and files stay.
  Answering a received request there is unchanged. agentnet-skins Classic,
  Holonet and Zoom do the same, and their new device-conversation dialog
  refuses with the same note.
- "Chat with" an own agent: the message appears pending at once in the agent's
  topic of the "My agents" room; the check, invite and ask run in the
  background; a failure shows in the conversation with Retry (same send ID).
- Assign: a new task in a new room topic; retry keeps the same send ID.

Reuse: AgentNet's existing group/topic view, `sends.begin` pending bubbles and
send IDs, following the already inspected Telegram Web A revision
`f67a40879a7d78c2683ec5a296cf55bc22417d56`
[`messages.ts` local-change/background/error reconciliation](https://github.com/Ajaxy/telegram-tt/blob/f67a40879a7d78c2683ec5a296cf55bc22417d56/src/global/actions/api/messages.ts).
No new messenger architecture. Not inspected: how Telegram presents a chat you
can read but not write in; the read-only note is AgentNet's own wording.

Executed:

- Rendered Comic (Chromium): Chat with shows the pending bubble under 1000 ms,
  failure plus Retry; Assign room flow with three attempts on one send ID (1280
  locally; at 390 it stops at the same step as main with the local Chromium,
  so CI judges it); starter makes one room and only own invites; responsive
  editor drafts for Assign; skin contract device step (no post, draft
  unchanged).
- Latency fixtures: 17 suites, 796 actions, largest local feedback 197 ms
  (`topics.select-active`).
- `TestMixedVersion` against v0.9.9 built from its tag: pass (64 s, not
  skipped). Hub container journey with the DM send: pass locally.
- agentnet-skins: read-only cases in collection-steering, v091-standalone and
  the contract; full exact-pin gate 324 checks, zero skips (agentnet-skins
  PROVENANCE.md).
- CI on the released commit `fbeab7c4` (run 40969662276): native Linux, macOS
  and Windows with the rendered tests, six Windows client partitions, mixed
  version with the tag required, desktop apps and Android emulator workloads.
  All passed except Windows client partition 1 and the Android media workload;
  both passed on rerun (40974321311, 40974329818; media largest feedback
  340 ms).

Judged timing flakes, kept as evidence: on earlier candidate commits macOS
TeamSelection, Windows client and Hub timing tests,
TestPhoneLinkedStateDismissesExactNotices,
TestOwnResolutionReadOnlyCapabilityCheck and the Android indicators-video,
unread-focus and actions workloads each failed once and passed in another run
or in repeated local runs (Hub Windows tests 5× under race, the read-only
capability check 20×). No product change was made for them.

Not executed: Android physical devices; the installed desktop app.

## MEL-710 — immediate request replies, unreleased October 29

Owner reported approximately 20 seconds of unchanged Needs-attention UI and
repeated Reply submissions. The new local transition closes the editor and
shows the exact answer as pending before dispatch. A retained exact-target guard
spans navigation, responsive remounts and chat/report surfaces. An uncertain or
failed submission retains the original body, route and send ID for explicit
retry. Newer attempts, signed refusals, terminal state and workspace changes
fence stale completions. The visible state distinguishes pending/submitted from
native execution. Unrelated controls and drafts remain usable.

Reuse: the already inspected Telegram Web A revision
`f67a40879a7d78c2683ec5a296cf55bc22417d56`,
[`messages.ts` local-change/background/error reconciliation](https://github.com/Ajaxy/telegram-tt/blob/f67a40879a7d78c2683ec5a296cf55bc22417d56/src/global/actions/api/messages.ts),
recorded below, and AgentNet's existing Store, send IDs and durable continuation
outbox. AgentNet-specific exact host/key/attempt and native permission boundaries
remain. The existing report-reply send ID was not forwarded to that idempotent
path; two production-line changes reuse it without a schema/API change. Legacy
no-ID requests retain their old behavior.

Executed evidence:

- Actual Comic Store/React/Chromium fixture: 30 cases at 1280/390, covering local
  and remote continuation and report Reply, held backend, twenty alternate-surface
  duplicate attempts, remount/navigation, retained draft, exact retry, unsent
  guard, refusal/newer/terminal/workspace fences. Feedback 6.0–12.2 ms; frame
  opportunity 8.4–18.6 ms, both enforced below 1000 ms. Baseline `034673a6`
  fails the same held-request fixture: editor remains visible beyond 1000 ms.
- Built Classic/Holonet/Zoom handler fixtures: 18 cases, desktop/narrow,
  4.6–14.3 ms. Full mounted app: six report flows, 10.9–21.4 ms, and six remote
  continuation flows, 17.4–81.2 ms. Real browser input opens Activity, the request
  and Reply. Held POSTs show the pending card and closed editor; twenty reopen
  attempts produce one POST, unrelated controls work, and a newer-attempt push
  followed by old acknowledgement cannot relabel the new request. No page errors.
  Full mounted continuation uncovered omitted `continue` entries in all three
  direct-chat action lists; adding that existing authorized action repairs reachability.
  Mounted screenshots at both widths were inspected. Local continuation has
  handler coverage, not a separately mounted standalone journey.
- Real-store report-reply retry regression: baseline RED with duplicate outbox
  ID; focused race GREEN in 30.771 s with existing operator checks. The exact
  sealed decision survives store reopen, changed text with the same ID is refused,
  and two admissions yield one host answer. Legacy, stale-attempt, revocation and
  replay authority checks pass. Canonical Comic build/typecheck and `go vet ./...`
  pass. The new rendered regression is included in the existing native CI selector;
  no CI platform execution is claimed for this candidate.

An integrated affected-test run passes the new regression (45.67 s) but initially
fails two existing editor/continuation fixtures. The continuation fixture expected
resubmission inside the old editor; it now checks the closed editor, retained
failed answer and exact retry. The responsive report fixture supplied only props,
not the matching report in the canonical Store; it now seeds both from the same
invented report. A subsequent narrow continuation failure exposed a pointer-label
assumption: viewport width does not determine hover capability. Its same focused
message-action/Enter path now accepts either existing accessible label. No product
change or timing relaxation was needed for these fixture corrections.
Affected reruns pass without skips: continuation 9.42 s (six local/remote/stale
cases at 1280/390), responsive editors 26.37 s (all eight forms). The standalone
root rerun passes all three browser tests, zero skips; package manifest/assets/
syntax/static checks also pass. Their source commit is `0d694e62` in
`agentnet-skins`; the gallery pin and published packages remain unchanged.
Original failed runs are retained in private temporary logs.

These are controlled Chromium/Linux source checks, not installed-app 20-second
latency measurements, physical-device coverage or full platform/history/skin
qualification. Screenshots/logs stay private in temporary storage. Owner says
**do not release yet**: no tag, publication, deployment or installed-client update.

## v0.9.9 published corrective release — October 29

MEL-709 uses the existing native handover and signed status path. A durable local
parent/attempt binding precedes input; only exact native acceptance becomes
steered. Matching owned terminal outcomes settle accepted corrections and share
the exact stored answer/result or authorized reaction control. Manual replies
cannot certify native completion; unknown outcomes stay explicit and never
silently replay. Startup recovery follows owned-survivor shutdown and requires
exact retained legacy provenance, never today's default agent or guessed names.

MEL-701 reuses the already inspected Telegram Web A local/background/error
reconciliation pattern (revision f67a40879a7d78c2683ec5a296cf55bc22417d56,
messages.ts edit/delete flows recorded below), AgentNet's existing Store/Toasts
and authoritative read generations. It adds truthful failure presentation for
rejected/timed-out read saves and existing reopen/visibility recovery. Navigation
and usable Review remain local; no pending read is presented as durable success.
Native attempt/status provenance is the AgentNet-specific adaptation, not a new
messenger transport or execution policy.

Actual Store regression fails on 3ae19a68: read-save rejection leaves the backend
unread and emits no failure. Candidate12-mode checks pass, including after-Back
failure, retry, stopped/disconnected/stale workspaces, newer confirmed/unread and
wrong-author controls, deduplication and post-ack refresh failure. Actual React/
Store/Chromium controlled component fixtures at 1280/390 pass: error-after-Back
feedback 34/10 ms; retained navigation 205/232 ms; confirmed read return 176/36 ms.
Backend writes are controlled fixtures, not full installed-app timing. Canonical
build/typecheck and exact Go wrappers pass without skips. This named rendered
check is added to the existing native three-OS CI selection.

Owned real Codex 0.165.0, inherited gpt-6.1-sol/xhigh configuration and permissions,
consumes two ordered corrections in one native process/attempt and returns the
exact final nonce/marker and parent/result links. Signed terminal statuses reach
the requester; PASS 53.46 s, no retry or skip. Isolated linked-reader restart and
terminal/stale/duplicate history proves the same canonical result. No physical
phone or installed-client activation is claimed. Original13 legacy-message
recurrence is not causally reproduced: later zero followed manual read-all.
Successful real-Live 13-row read/reopen/restart/duplicate and history/read-sync
checks pass separately; genuinely unseen/newer deliberate unread remain.

New lifecycle cancellation regression is RED on the prior release and GREEN on
the candidate. Focused cases cover terminal types, acceptance/completion race,
manual reply, reaction proof, attempt fences and conservative legacy recovery.
An affected 390.334 s race run passes changed cases but fails an existing linked
reaction-history case; current isolated race passes 41.19 s. That original failure
remains unexplained and recorded; broader qualification is pending. Earlier
obsolete post-run steered expectations were updated to exact answered/result
assertions while retaining consumption/restart/no-replay checks.

Integrated run 40772710015 passes all eighteen client race partitions and all
three desktop qualification jobs. Six failures are retained in the release
record. Android send exceeds the ceiling at 1023.7 ms: a held native POST proves
its local preview waits for admission. The existing Android durable journal now
precedes an immediate local Sending row, before POST; only the native result
proves admission. Uncertain responses retain exact journal/stage IDs for retry.
Fourteen actual Composer/MessageView cases at 1280/390 pass with 75–140 ms local
feedback; baseline held-POST case fails. Native Android qualification is pending.
Reaction fixture reset now awaits its exact rendered generation; sixteen cases
pass without changing the product assertion, timing bound or input method.

Final product freeze `7f15d457`: corrected rendered timing executes fourteen
Android-host cases on all three OSes, enforcing both visible feedback and frame
opportunity below 1,000 ms from trusted browser input. Driver overhead is recorded
separately. Android emulator's seventeen workloads collectively pass 534 measured
synthetic-input actions, maximum 503.6 ms; OS dispatch is excluded. All race
partitions and exact-pin skins (321 Node/browser checks, 37 runtime groups) pass.
Original setup/timing/CAS failures and QA corrections remain in the release record.
Mac WebKit passes; full native macOS is pending. The verified draft is unpublished.

Full control/platform/history inventory and physical-device coverage remain
incomplete. The owner-directed verified-fix release discloses these limits;
missing matrix entries are not passes.

App v0.9.9 and matching gallery are public/Latest at 22:54:50/51 UTC October 28.
The final corrected macOS CLI ownership fixture passes 0.150 s; all other native
packages/WebKit pass. All public payloads match the qualified draft; the actual
public gallery verifies 129 files/twenty previews. Hub v0.9.9 starts at 23:01:06 UTC
with exact binary/source and preserved settings/neighbor. The affected Zenbook
client automatically activates and connects; four exact stuck corrections now
show one answered/three cancelled with original read flags and exact attempt links.
No operator GUI/harness restart or manual record repair occurs. The original
MEL-701 recurrence and broader MEL-698 startup/status race remain separate/open.
See the release record for the original failed checks and corrected QA provenance.

## October 28 release disposition — v0.9.8

Sergey said **"okay, proceed to release"** after being told that the pushed
implementation was unpublished, exhaustive coverage remained incomplete and
gallery CI needed review. This authorizes shipping this verified v0.9.8 candidate
with those limits disclosed; it does not complete the matrix or change policy.

[App v0.9.8](https://github.com/misunders2d/agentnet/releases/tag/v0.9.8) and
[gallery v2026.10.28.1](https://github.com/misunders2d/agentnet-skins/releases/tag/v2026.10.28.1)
are public and Latest at 18:35:03/04 UTC, from immutable `f23d0416` and
`e0a3a92`. The final gallery gate passes on QA-only `cc330d7`, whose product
trees are identical to the gallery tag: 173 Node checks passed, 25 optional
skipped, zero failures and all 37 applicable runtime groups passed. Separate
local browser-enabled checks pass 321 with zero skips. Earlier raw failures
remain evidence; the unchanged successful Zoom rerun does not establish cause.

All twelve draft payloads and SHA256SUMS pass independent qualification, including
clean source stamps, original APK signer/ABIs/alignment and AppImage contents.
Exact-tag mixed-version testing against v0.9.7 passes in 73.22s. All twelve public
payloads plus SHA256SUMS match the qualified draft. The actual public gallery
parser verifies five packages, 129 files and twenty previews across 151 requests.
Hub v0.9.8 starts at 18:47:18 UTC: public HTTPS/exact binary, realm/volume/settings and
neighbor preservation verify, with zero restarts. The consistent local recovery
copy is verified; remote Drive references remain in place, so it is not a full
portable attachment backup. Detailed verification is recorded in
[the release record](plans/V0_9_8_RELEASE.md).
No exhaustive control/platform/history matrix, physical-phone qualification or
activation on every installed client is claimed.

## October 27 release disposition

Sergey explicitly chose **"Ship verified fixes; disclose coverage limits"** after
being told that the exhaustive every-control/platform/history matrix is incomplete.
For v0.9.7 this supersedes the exhaustive publication blocker below; it does not
turn missing evidence or historical failures into passes. Existing authorization
covers commit, push, artifacts, publication and deployment without another approval.
The initial device/browser warm-up exception remains separate from ordinary actions.

Frozen application source: `3374c1c812499100d3cc9b8dedfdda1bb40892b8`.
Matching gallery: `0371b53`, pinned to that exact source. Both are committed/pushed.
Final qualification:

- All affected rendered recovery checks and `go vet ./...` pass natively on
  Linux, Windows and macOS in run 40465293617. All three UI race partitions pass
  in 40465290633; unchanged client/native evidence below is retained.
- Required real mixed-version testing against public v0.9.6 passes in 70.025s.
- Integrated run 40465287640 passes Linux and Windows desktop qualification and
  Android emulator qualification. All 17 Android workloads execute 534 checks;
  maximum measured local feedback is 619.9ms. Signed upgrade preserves identity,
  200 messages, origin and drafts; notification/denied-permission checks pass.
- Linux's 140 native/browser reports pass; maximum local feedback is 271ms.
  Windows qualification passes, maximum 210ms. Two nonshipping Windows WebKit
  media-port metadata timeouts remain explicitly unsupported, not passes.
- Mac's 140 reports include three native first-use timing failures: default-agent
  dialog 1058ms, Your devices section 1035ms and Drive move review 1074ms. Each
  occurs within roughly 1.2s of fresh-view startup, changes DOM in 15–24ms and
  issues no backend request. Reopening the same agent dialog/Drive review takes
  18/25ms; subsequent controls remain responsive. Every browser report passes.
  These are retained under the owner's startup limitation, not called passing
  timings; the exact WebKit/OS mechanism remains unproven. No further startup
  diagnostics or threshold changes were made.
- Exact-pin gallery `npm test` passes 318 source/browser checks with zero skips
  and all 37 applicable runtime groups; five inapplicable groups stay explicit.
  All 20 desktop/phone light/dark previews were regenerated and visually inspected.
  Private evidence: `/tmp/agentnet-skins-DfffGm`; disposable company removed.

The workload runner uses synthetic host responses in some cases; these results
do not establish exhaustive real-backend control coverage, physical-phone timing
or measured Slack/Telegram parity. C1/C2/B1 remain coverage follow-ups; R1 is now
dispositioned for this verified-fixes release by the explicit owner decision.
### Published artifacts and final touch qualification

[App v0.9.7](https://github.com/misunders2d/agentnet/releases/tag/v0.9.7)
was published October 27, 2026 at 08:12:00 UTC from the frozen source above;
[gallery v2026.10.27.1](https://github.com/misunders2d/agentnet-skins/releases/tag/v2026.10.27.1)
followed at 08:12:05 UTC from immutable `0371b53`. Both are Latest.
All six release-build jobs pass in run 40467853141. All twelve public payloads
and SHA256SUMS match the reviewed draft sizes and digests. Six Go programs carry
the exact clean source stamp; Android retains its original preview signer and
passes version/ABI/alignment checks. AppImage sidecar source/version and bundled
media libraries verify. The actual public gallery parser verifies five packages,
129 package files and all twenty previews across 151 unauthenticated HTTPS requests.
The first download-check attempt used stale draft URLs and returned 404; refreshing
only those URLs from the published release preserves the original digest checks.

Duplicate gallery CI 40467335202 failed one Zoom touch-center check; its original
cause remains unproven. Unchanged production passes the isolated journey in both
local Chromium 155 and CI-matching Chromium 145. A deterministic regression then
reproduced a separate driver defect: measuring the center before scroll-triggered
layout can leave the tap outside the resized button. Gallery QA commit `37168bf`
settles native scrolling before measurement, retaining the original deadline,
center-hit, minimum-size and real-tap checks. The regression fails before and
passes after; genuinely covered controls still fail. Both affected geometry/mute
checks and all three actual standalone touch journeys pass in CI's browser
(Classic 26 taps, Holonet 26, Zoom 28; 200 DM and 200 device-history messages).
No published package, preview or application bytes change. Retain the complete
exact-pin gate for unaffected groups and the original failed CI evidence.

The final complete [gallery CI run 40471792362](https://github.com/misunders2d/agentnet-skins/actions/runs/40471792362)
passes on `37168bf`: 172 Node checks pass, 24 opt-in checks skip, zero failures;
all applicable package, gallery, lifecycle, production browser/provider, touch,
motion and overlay/scaffold groups pass. Its skips are not executed passes;
the separately recorded local browser and geometry runs provide their own evidence.

### Production rollout

Hub v0.9.7 started October 27 at 08:27:31 UTC from the exact reviewed Linux binary
SHA-256 `6d05f5d09b8f85bd837b954ff44b1c6ad7305068cca8e985c35db042002fe8cb`.
Public HTTPS reports v0.9.7 and the unchanged realm. Running source is clean
`3374c1c8`; the existing data volume, environment/command/ports/restart policy
and neighboring Telegram container identity/start time are preserved. The new
Hub has zero restarts. Hub, schema and Dockerfile sources are unchanged since
the previously deployed v0.9.5.

The native portable backup was interrupted because fetching 8,872 remote Drive
attachments prolonged the outage; its partial archive was removed after local
recovery verification. The old Hub was restarted before the replacement snapshot.
The consistent local volume copy took a 15-second capture/restart window and
matches every source file's bytes, permissions and ownership. An isolated copy
opens with the new image's native maintenance command, passes SQLite integrity
and schema 25 checks, and retains 13 agents, 79,789 messages and 8,872 remote
attachment references. There are no local stored attachment payloads to verify;
remote ciphertext was not copied or reverified. This is a local recovery snapshot,
not a full portable backup. Private snapshot, manifest, previous configuration
and deployment evidence stay in the owner-only server release directory. Image
rollback preserves live data; no backup was restored over the production volume.

Owner correction, October 26, 2026: "no need" to log in to Telegram;
"both slack and telegram are sub-0.5 second, I'll settle for that."
Owner clarification, October 27, 2026: "under a second is also bearable", with
"unless that's a real interface bug and the code can be faster, of course".
The acceptance ceiling is now **under 1000 ms from input to the intended local
visual change**, with real work continuing asynchronously and truthful pending,
confirmed and failure states. Keep fixing proven interface bugs and avoidable
blocking; aim for immediate local feedback. This supersedes the earlier 100/500 ms local-feedback
target and the requirement to measure matching Slack/Telegram accounts. No
comparative performance claim is made. Sergey also confirmed that no physical
Android test device is available; emulator evidence must remain labelled as such.
Every reachable interaction still needs executed evidence and error/recovery
coverage. Publication is blocked until the applicable gate is demonstrated.
Owner clarification, October 27: "don't overcomplicate/overthink this. if initial
startup lag is a hardware/software limitation - it's ok". Stop expanding startup
diagnostics. Accept an evidenced initial device/browser warm-up limit separately
from normal interaction latency; keep fixing concrete application blocking and
recovery defects. An unexplained slow ordinary action is not automatically a
startup exception. Use the already-running Mac isolation experiment to distinguish
those cases, then proceed with integrated release checks.
The updater-only candidate
`3f9797f641a9707f3f945d35d6de6d5d810165de` is a baseline, not a qualified release.

Release authorization, October 26, 2026: Sergey explicitly authorized driving
the next fully responsive release, including generated assets, commit, push,
deployment and publication, without further approval requests. The earlier
runtime-artifact approval question is resolved. This authorization does not
waive the responsiveness, recovery, platform, skin or release verification gates.

## Hard gate: reuse the working messenger implementation

Owner correction, October 26, 2026: copy what already works in Telegram/Slack.
AgentNet supplies the new way to communicate with native harnesses; messenger
architecture and interaction behavior must come from inspected proven designs.
This is an implementation acceptance gate as well as a publication gate.

- Before changing a messenger flow, inspect its working counterpart. Record the
  pinned source revision and exact functions/flow, what existing code/components
  or pattern is reused, and the necessary AgentNet-specific adaptation. Existing
  applicable reference evidence can be reused. Closed-source counterparts need
  observed behavior and authoritative documentation with unverified parts named.
- Prefer reuse for local state, background operations, acknowledgements, retry,
  synchronization and bounded history loading. Similar styling or an invented
  architecture described as Telegram-like does not satisfy the requirement.
  A new messenger architecture requires evidence that reuse cannot meet the
  requirement and Sergey's explicit approval before implementation.
- Apply the intended local visual change on input, before the backend finishes.
  Sending immediately adds a pending message; reacting changes the reaction;
  dismissing immediately removes active attention; navigation immediately shows
  the chosen destination or its loading state. A spinner beside the unchanged
  old state does not satisfy this gate. Background work reconciles the result;
  failures explicitly identify the action and restore affected current state or
  provide retry. Local presentation never implies an execution permission or
  unproven remote completion.
- Execute rendered delayed/blocked/failing-backend cases. Prove the intended
  local effect happens while the request remains blocked and other controls
  still work. Verify failure/restoration/retry, duplicate input, workspace
  changes, newer synchronization and stale responses. Preserve drafts, files,
  exact targets and native authority. Keep the all-interaction timing
  requirements below; immediate presentation alone does not qualify the app.
- Missing reuse evidence, a backend-dependent local effect, frozen controls,
  silent failure, or failed recovery blocks acceptance and publication. Existing
  functionality tests, a pending indicator, or an implementation claim cannot
  waive this gate.

The gate is recorded; implementation compliance remains unverified. Root owns
the repair. Sergey needs to do nothing while owned fixtures are being tested.

## Acceptance

- Enumerate controls by screen, placement, action, meaningful state, role and
  capability, for Comic and every supported skin/platform. Include menus,
  nested menus, dialogs, links, tabs, inputs, toggles, pickers, file/media controls,
  context actions, navigation/back/cancel and native bridges. Record keyboard and
  touch variants. A shared handler is not evidence that every control was used.
- Reconcile source inventory with rendered discovery and actual executed cases.
  New or unmatched controls, missing states and missing cases remain open.
- Record input to first visible acknowledgement, local action commitment,
  confirmed visible result and relevant remote completion separately. Verify
  correctness and preserved input/focus as well as elapsed time. A spinner or
  optimistic success does not establish completion.
- Exercise normal and 10x history, cold and warm views, synchronization/catch-up,
  repeated input, offline/error/recovery and permission/capability boundaries.
  Record repetitions, distributions and worst observed delays; averages cannot
  conceal stalls.
- Verify the owner's under-1000-ms local-feedback ceiling on recorded hardware,
  data and network conditions. Live Slack/Telegram benchmarking is no longer
  required; do not present the owner's target as a measured comparison.
- Report every required case as passed, failed, blocked or unexecuted with its
  exact candidate/platform/fixture and evidence. Unsupported controls must be
  accounted for through their actual unavailable/disabled behavior. Missing
  execution or unresolved latency blocks publication.
- Preserve original identities, exact targets, native permissions, history,
  shared read/reminder generations and truthful transport state. Use owned
  fixtures for destructive actions; never dismiss the owner's real requests
  merely to collect timings.

## October 26 local interaction candidate

### October 27 continuation: immediate feedback, under one second

The owner raised the acceptance ceiling to under one second without waiving
interface defects or avoidable blocking. The release validator and broad latency
runner now use that exact ceiling; existing focused 500 ms regressions retain
their stronger bounds. Historical failures below one second remain recorded as
failures against their then-current target, with no rerun or speedup implied.
The 790 ms Android sample meets the revised timing ceiling; synthetic workloads
still do not establish exhaustive real-backend control qualification.

Invitation submission now replaces the editor with the exact pending recipients
before the native write. The existing Store retains that reviewed batch across
Close/reopen, shares duplicate work, and retries only unconfirmed steps. An
already-admitted own-agent invitation retains its participation ID when joining
fails; retry cannot create another invitation. Late completion cannot close a
newer dialog, and owner change or teardown stops subsequent unadmitted work.
Pending, submitted, joined and uncertain results remain distinct; canonical
membership and native permission checks are unchanged. This reuses the inspected
Telegram local-change/reconciliation pattern recorded below, through AgentNet's
existing Store, invitation APIs and native consent flow. Native
`InviteAgentInScope`/`AgentCatalog` and browser `inviteAgent`/`namedTarget` already
check the current signed named-agent catalog; their verified checks replace the
redundant UI preflight, not the authority check.

The old editor fails the held-write regression. Ten actual-component cases at
1440/390 pixels pass for local/remote agents, guests, group members and list
batches, including duplicate input, exact history/task scope, errors, retries,
Close/reopen, unrelated drafts, owner/stop and newer-dialog boundaries. Local
feedback measures 27–44 ms in the first controlled run. All 24 pending/error/done
captures were inspected; the final error heading was checked at both widths.
The final build/type check and affected race parents pass: invitation submission,
opening, recipient selection, group changes, groups workload and bundle integrity.
These are focused synthetic-host checks; native submission qualification and the
complete real-backend/platform inventory remain open.

The `35c3e71b` platform run `40455284338` passes Linux and Windows. All five native
macOS workloads pass; browser WebKit chat opening reaches 1055/1076 ms, and Firefox
misses a group-member menu and topic-completion feedback. Android emulator timing
passes all five workloads: invitation opening is 38/26 ms. Its separate indicator
matrix fails because the synthetic active notifications disappear before exact
badge restoration. Ordinary notification boundaries and retained-data upgrade
pass; the disappearing-notice cause remains unproven. None of these partial
results qualifies publication. The focused `40455045216` run passes invitation
opening, new chat/group and history/topic regressions three times on all three
desktop OSes.

Android follow-up adds content-free cancellation diagnostics for the owned
emulator, using AOSP's `notification_cancel`, `notification_cancel_all` and
`notification_canceled` event schemas. Only the exact preview package's numeric
reason/notification ID and timestamp survive filtering; keys, routes, bodies and
listeners are discarded. A local parser check rejects unrelated/malformed events
and verifies redaction. The indicator matrix now requires both notices to remain
present while clearing a partial count, preventing an empty list from satisfying
`all`. The prior disappearance is not yet explained; production behavior and
qualification deadlines remain unchanged.

Invitation submission and adjacent opening/recipient/group regressions pass
three repetitions on Linux, macOS and Windows in `40457239915`, at `7f1c8080`.

The two Firefox sequencing failures reproduce in Chromium with 800 ms history
reads. The workload treated backend state as a finished UI projection and clicked
a disabled next topic action. It now retains immediate feedback measurements,
then requires the confirmed role controls or enabled topic action before using
them. Role-change setup opens the member panel to verify the changed role instead
of inspecting an already-closed panel. Direct/personal history routes now honor
the same configured read delay. A moved original before the preserved reading
anchor is verified through the actual Earlier messages control. No production
behavior or deadline changed. Groups and all topic variants pass with the 800 ms
read delay at 390 pixels and additional 320/360-pixel topic layouts; six standard
desktop/narrow cells also pass under the race detector. Topic done appears in
12 ms while confirmed usable controls take about 1.65 seconds in that delayed
fixture; these are separately recorded milestones.

Inspection of retained `40436529466` paint evidence finds a narrower clue than
its overall failures: browser WebKit phone chat opening is 1618 ms baseline,
1169 ms without motion and 44 ms with all tested decoration removed. Native menu
and picker failures in that run remain unresolved and are different actions.
The next diagnostic isolates only background images or only box shadows against
the same candidate baseline. Diagnostic variants never count as release passes;
shipping styles are unchanged. The local no-background diagnostic executes all
27 action checks successfully; this does not predict the Mac result.

Android diagnostic rerun `40457456395` at `3e67440a` passes retained-data upgrade,
ordinary notification boundaries, the strengthened indicator/video matrix and
all 33 group workload actions (maximum local feedback 404 ms). The earlier
disappearance does not recur; its cause remains unproven. These are emulator
results, not physical-phone evidence. Mac diagnostic dispatch `40458264774`
accidentally selected unrelated full jobs and was cancelled; replacement
`40458569453` selects only the Mac platform diagnostic. Cancelled work is not
passing qualification evidence.

The isolated Mac diagnostic `40458569453` reproduces narrow WebKit chat opening
at 1002 ms (first mutation 9 ms, first frame 1104 ms). Removing background images
reduces that action to 21 ms; removing shadows alone leaves 742 ms. The first
menu with backgrounds removed still takes 784 ms, so this does not explain every
renderer delay. Native WKWebView's actions pass in all three diagnostic modes.
The shipping candidate removes only the repeated radial-gradient paper texture
from `.dots`, preserving surface colours and all interaction behavior. Existing
controlled navigation and pending/reconciliation flows remain unchanged. The
integrated Chromium actions/topics workload passes all six width/suite cells,
alongside the pane entrance regression and bundle integrity under the race
detector; all six screenshots were inspected. Build/type checks pass. Mac
qualification of this shipping change remains pending; diagnostic passes do not
qualify publication.

Shipping candidate `ce211ffa` in `40460377048` passes all three native macOS
workloads (actions, topics, groups), and browser Chromium/Firefox pass all cells.
WebKit chat opening now takes 26–55 ms on narrow layouts. WebKit's first narrow
message menu still takes 1060 ms and group member panel 1038 ms; their first DOM
mutations take 13/10 ms and frame callbacks are delayed. These failures block
publication. The controls open during the phone card transition; a separate
paint diagnostic will isolate remaining shadows, rounding, filters and dimming.
The diagnostic runner now has independent no-shadow, no-radius, no-filter and
no-scrim variants alongside baseline; none changes shipping CSS or qualifies a
release. Its local no-filter workload passes all 27 action checks; JavaScript and
native Python syntax checks pass. Actual Mac comparison remains pending.

The completed experiment `40462586726` keeps every native WKWebView mode within
one second. On narrow browser WebKit, the unmodified shipping baseline's first
menu takes 946 ms; subsequent menus take 23–56 ms and all other actions at most
56 ms. Removing shadows, rounding, filters or dimming leaves the first menu at
822–1036 ms, with subsequent actions at most 86 ms. No backend call is involved
in that first menu. This isolates an observed cold first-use rendering cost;
the precise WebKit/OS mechanism is unproven. Under the owner's latest startup
guidance it is retained as a disclosed initial renderer limitation, without
further diagnostic expansion. Historical failures remain recorded and diagnostic
variants are not release passes. Ordinary-action failures still require repair.

Profile rename now projects the requested display label immediately and replaces
the form with named pending work. This reuses the existing Store projection and
inspected Telegram local-change/reconciliation pattern. The native signed-roster
change, device keys and permissions are unchanged; newer linked-device names
win over the pending projection. Exact duplicate input shares work, a saved
response waits for readback, and Check name status never repeats the mutation.
Failure restores the current observed label, retains the requested name for
explicit retry/edit, and announces a background failure even after leaving
Profile. Owner change and teardown stop stale local completion or unadmitted
work; a newer unsaved name draft survives incoming profile updates.

The previous editor fails the new held-write regression. The actual ProfileSection
and Store pass at 1440/390 pixels with 27–40 ms local feedback; all six pending,
error and checking captures were inspected. Tests cover failure, exact retry,
lost response after commit, delayed readback, duplicate submission/status checks,
newer linked names/drafts, navigation, owner change and stopped work. Five affected
race parents pass: name changes, pictures, device decisions, both profile workload
sizes and bundle integrity. The final background-failure announcement regression
also passes. Build/type checking passes after requiring the exact verified person
ID. Native profile qualification `40459845703` at `0449610b` passes rename,
picture/device controls and bundle checks three times on Linux, macOS and Windows.
Exhaustive interaction coverage remains open.

Person setup now replaces its form immediately with the exact pending name and
retains that attempt across navigation. This reuses the same inspected local
intent/reconciliation flow in the existing Store. It does not fabricate a person
ID, role or permission. Native `client.CreatePerson` and browser `Engine.createPerson`
continue to own identity creation and already-existing/link checks; local creation
and server publication remain distinct. Duplicate input shares work, a saved
response only triggers readback, and failure keeps the name for explicit retry or
editing. A linked person, changed device key/address, service role, pending link
or stopped workspace supersedes the old local attempt without applying its late
result. A lost response followed by verified profile readback does not replay setup.

The previous form fails the held-request rendered regression. Current desktop and
390-pixel cases pass at 53–55 ms in the first local run. Both widths exercise
navigation, background failure announcement, exact retry, held status reads and
the unpublished-profile notice. All six pending/error/checking screenshots were
inspected. Five integrated race parents pass (setup, rename, device links, both
profile workload widths and bundle integrity), with build/type checks passing.
These are synthetic-host recovery checks; broader platform/control qualification
remains open.
Native run `40461091811` at `fa50d0d5` passes person setup, rename, device links and
bundle integrity three times on Linux, macOS and Windows.

Workspace name Save/Clear now projects the requested local label and replaces the
form with retained pending work before the native call. Exact duplicate input
shares work; navigation keeps the attempt, failures retain explicit retry/edit,
and newer shared names or unsaved edits survive old responses. Checking status
does not repeat a write. Revoked admin access disables retry after the fresh
read; native `SetWorkspaceName` and browser `renameWorkspace` still enforce the
relay's admin boundary. This reuses the same inspected Store projection and
reconciliation pattern. Clearing an explicit current name now also supersedes
the old cached `hub_name` in Comic and the shared skin bar, so the server name
appears instead of resurrecting the old label. Device-local aliases keep priority.

The old workspace editor fails the held-request regression. Four save/clear
cases at 1440/390 pixels pass with 41–54 ms local feedback; all 12 captures were
inspected. Held/refused writes, remount, exact retry, lost responses, newer state,
changed owner, stopped work, permission loss and read-only status checks pass.
Build/type checks, the workspace workload at both widths, native live admin and
route checks, browser engine/cached-name checks and bundle integrity pass under
the race detector. The adjacent old `TestComicPeopleRendered` fails before it
reaches Workspaces: it expects unnamed historical agent threads in active Chats.
The same failure reproduces on committed `fa50d0d5`, before this change. Its demo
fixture has no topic-search provider; that historical-fixture qualification is
still open, not a passing test or evidence of a new workspace-name regression.
Native run `40462590815` at `247e6686` passes workspace name recovery, browser
identity, real live admin enforcement, route validation and bundle integrity
three times on Linux, macOS and Windows.

The five Google workspace access controls now replace their form/list with the
exact pending invitation or removal before the request. The existing Store and
retained-text mechanism keep the attempt and drafts across navigation, deduplicate
input and retain exact retry after failure. Access itself is never projected:
the relay's existing `requireAdmin`, normalization and transaction remain the
authority. Saved responses trigger read-only confirmation; uncertain responses
remain available for review, Check or Dismiss and never replay automatically.
Current access reads control whether Retry is available after permission loss.
Changed owner/device or teardown discards stale local completion. This uses the
same previously inspected local-intent/reconciliation flow, without a new API,
permission mechanism or service.

The original controls fail the held-request regression. All five controls at
1440/390 pixels pass with 26–42 ms feedback in the first local run, including
errors, exact retry, saved readback, retained drafts, lost response, revoked
permission, owner change and stopped work. Six screenshots were inspected;
readback is labelled last-checked until confirmed. Build/type checks and four
integrated race parents (access, workspace names, person setup and bundle) pass.
These are focused synthetic-host UI checks, not changes to any real membership.

Group creation now replaces the form with its named pending destination before
the native write. The existing Store retains the real creation result and exact
remaining recipients across Back, Close and remount; retries cannot recreate a
known group or resend already-confirmed invitations. Duplicate input shares the
same work. Completion cannot navigate or invoke a callback from a closed or
replaced view, and a later history load cannot open invitations over newer
navigation. Owner change or teardown stops subsequent unadmitted invitations.
The history-sharing parent permits closing this background creation. This reuses
the current pending-operation and guarded-destination patterns; native group
creation, signed state, invitation reuse and acceptance remain unchanged.
An uncertain creation response is never automatically retried and explicitly
warns that the group may already exist.

The old form fails the same held-create feedback regression. The candidate
passes at 1440/390 pixels in ordinary and history-destination modes, with held
creation/invitations, Back/Close/reopen, duplicate input, partial failures,
explicit retries, using a partially invited group, starting another group,
owner/navigation/stop boundaries and preserved unrelated input. Initial feedback
is 42–58 ms; all twelve settled pending/error/ready captures were inspected.
The integrated run passes new group, new person chat, recipient and list
selection, groups/teams workloads and bundle checks. Its history-sharing test
also exposes a pre-existing selection regression, reproduced on committed
`3a190c87`: changing topics clears the selected originals before sharing begins.
Restoring conversation-wide selection matches the documented MEL-592 flow;
another conversation still clears it, and review/permission checks remain.
The failed history-sharing parent, adjacent topic-organization parent, final
group-creation parent and bundle all pass after that repair. Both history flows
exercise DM/group at wide/narrow sizes with exact IDs, cancel, stale review and
lost-response recovery. These remain focused synthetic-host checks, not final
platform or exhaustive release qualification.

Invitation opening now commits the named dialog and usable Close control before
preparing directory/history choices or starting catalog reads. It reuses the
existing frame-then-task scheduling pattern and inspected loading-destination
behavior; membership, history grants and native consent remain authoritative.
Closing cancels pending preparation and ignores its old conversation read.
The identical actual-component regression fails on the previous implementation
because a catalog read precedes the first visible frame. The candidate passes
at 1440/390 pixels with cached and unread conversations, held reads, failure,
exact retry, Close/reopen, late results and preserved unrelated drafts. Initial
trusted-input feedback is 41–58 ms; all ten settled pending/error/ready captures
were inspected. Five affected race parents pass: invitation opening, recipient
selection, groups workload, release-gate guards and canonical bundle. The groups
workload records 11 ms opening feedback separately from 28–38 ms prepared
contents. The subsequent emulator/platform results are recorded above; they do
not establish complete interaction coverage or physical-device performance.
The retained four-times-slower Chromium diagnostic measures the two openings at
290/227 ms before and 43/45 ms afterward, with prepared content at 178/113 ms in
the changed run. This single local comparison supports the ordering change;
it does not establish a native Android/macOS improvement or a distribution.

Starting a new person chat now replaces the picker/search result with its named
destination before native checks and creation finish. Back leaves admitted work
running without allowing its late reply to reopen a dismissed or replaced view.
Failure keeps the exact target, an explicit retry and a warning to check for an
already-created chat. Store-level deduplication shares concurrent requests for
the same verified owner/address and guards automatic reload while they run.
This is necessary because the inspected native `CreateDM` deliberately creates
a separate signed conversation on every call; there is no automatic retry or
invented conversation ID. Existing chats retain immediate ordinary navigation.
The flow reuses the inspected loading-destination/recovery pattern and current
Store/API; identity checks and native creation are unchanged.

Actual New picker and chat-search controls pass at 1440/390 pixels with held
creation, failure/exact retry, Back/re-entry deduplication, another target,
owner/navigation/close/unmount/stop guards and preserved unrelated drafts.
The old components fail the same 500 ms feedback assertion. Final feedback is
27–42 ms, all eight settled pending/error screenshots were inspected, and the
three affected race parents (new chat, navigation workload, bundle) pass.
These are focused synthetic-host checks, not complete real-backend qualification.

At `b3ca13b3`, native run `40450789724` passes selection, all ten list mutations
and recipient selection three times on Linux, macOS and Windows. Platform run
`40450793270` fails Android's groups workload at `groups.member-invite-open`:
790 ms feedback, 800 ms through the paint check, first mutation 163 ms and first
frame 612 ms. Forty-six synthetic catalog reads finish at roughly 163 ms; their
presence is not yet causal proof. That historical 500 ms failure is retained.
Linux passes. Native macOS WKWebView and Windows WebView2 groups/teams pass;
headless Playwright WebKit fails macOS group opening (915 ms) and two teams
actions (1020/1030 ms), and Windows invite opening/choice (674/548 ms).
The two macOS samples above one second still fail the revised ceiling; earlier
native macOS quick-reaction stalls above one second also remain unresolved.

Add list’s people now inserts a named pending selection and clears the chooser
before its verified snapshot read. Cancel immediately removes that selection;
failure keeps exact retry and cancel. Other recipient edits stay usable. Snapshot
completion merges the latest choices and exclusions, preserves deliberate
removals across retry, and ignores cancelled/replaced reads, changed owners,
disabled/closed invitation flows and teardown. Group creation and batch invitation
wait for the pending selection to resolve or be cancelled, avoiding a silently
partial recipient list. No invitation is sent by selection or retry. This reuses
the existing verified snapshot API and inspected local-selection/background-read
pattern; permissions and signed records are unchanged.

The old component fails the held-read feedback regression. The final actual
TeamPeople, NewGroupForm and InviteSheet cases pass at 1440/390 pixels, including
held/error/retry/cancel, current choices/exclusions, close/reopen and no mutation.
All twelve pending/error screenshots were inspected. Feedback is 25–40 ms in
that run and 25–41 ms in the final affected race run. Six integrated parents
passed; after the last invitation-close guard and rebuilt bundle, the three
affected parents (selection, teams workload and bundle) passed again. Two initial
fixture failures injected a response before React committed the simulated parent
update/unmount; the corrected checks wait for the newer props or use the real
Close control. Original logs remain private. Native/platform and final skin
qualification remain open.

All ten people-list mutations now show their exact local intent before the
signed write: rename, add/remove person or agent, grant/remove manager role,
join, leave and delete. Leaving closes only that selected list; deletion hides
only its row. Pending display never changes canonical membership, roles or
permissions. A saved receipt remains pending until a current verified list read
confirms or supersedes it. Failure restores the current display with exact retry
and read-only checking. Duplicate input shares one write; newer signed state,
owner replacement, navigation and teardown cannot revive old feedback. This
reuses the inspected Telegram local-update/reconciliation pattern and the
existing group/creation pending records, without a new backend contract.

The actual TeamsSection/Store regression exercises all ten controls at 1440 and
390 pixels with held writes/reads, failure, retry, duplicate input, navigation,
another selected list and preserved unrelated drafts. Visual inspection caught
rename feedback and its failure above the phone scrollport; the active list now
reveals its action/error once, and the test checks both viewport and ancestor
clipping. Saved replies and cards behind another selected list do not scroll it.
The final 20-case run records 39–60 ms trusted-input feedback. Phone action and
representative desktop/recovery layouts were inspected; captures wait for actual
finite animations after timing, so the outgoing confirmation is not mistaken for
a settled screen. All five affected race parents pass: list mutation, creation,
selection, the two-part teams workload and the canonical bundle (mutation
feedback 37–60 ms). These are focused synthetic-host checks, not exhaustive
control, native-platform or final skin qualification.

Skins commit `9d9bab5` gives Classic, Holonet and Zoom immediate per-chat mute
presentation, reusing their existing reminder-intent and targeted control-update
patterns. Canonical mute state and native notification permission are unchanged.
Headers and already-open details dialogs stay current through pending, saved,
confirmed and failed states. Errors restore current synchronized state, retain
exact retry, announce failure even after phone details close, and offer read-only
confirmation for acknowledged writes. Duplicate input, another selected chat,
newer synchronized state, workspace replacement and teardown are covered.
The previous source fails the held-write regression for all three skins. Final
feedback is 31–41 ms across their six desktop/phone cases. All 34 affected
mounted/mute/read checks pass. The existing real phone-details control test
passes with a 1400 ms write delay; missing and wrong-target confirmation still
fail its original 15-second bound. Static package validation and all seven
generated catalog checks pass.

The disposable signed Zoom touch journey now passes all 28 taps at this skin
candidate against the retained `f7355154` core pin, including mute/unmute,
navigation, project space, 200-message DM and device histories, send, media
details and Activity navigation. Its five final screenshots were inspected.
Activity's captured unread content is still loading; that image proves its
navigation response, not completed history. The prior failing journeys remain
recorded; this focused pass does not constitute final core pin compatibility
or exhaustive interaction qualification.

At `18789c85`, run `40445110427` passes the actual people-list creation and
selection regressions three times on Linux, macOS and Windows. Affected platform
run `40445112905` passes the teams workload on Linux, macOS, Windows and the
Android emulator. Native macOS Create list records 14 ms local feedback,
57 ms verified visible result and 372 ms through the paint check; Android records
18.6, 151 and 169.1 ms respectively. These are the existing synthetic-host
workloads, not native database durability or exhaustive control qualification.
Earlier unrelated macOS failures remain open.

The skins candidate repairs Zoom's no-op device-thread renderer: a confirmed
read now invokes the existing guarded refresh before the unrelated typing
lookup completes. Its regression fails on the old source and passes with exact
thread, host, visit and unmount guards. Zoom navigation also replaces the prior
screen before waiting for history, with a named loading destination, Back and
exact retry. Pending navigation hides stale topic controls. Focused actual-method
tests cover four DM/thread and phone/desktop combinations at 40–99 ms; the old
source fails. The mounted-package fixture measures its in-viewport destination
at 46–90 ms with held/error/retry/cancel cases, and all four final screenshots
were inspected. Its first attempt reopened an already cached DM, correctly
restoring the cache after read failure; the uncached case now resets that fixture
state explicitly. Visual inspection also caught the earlier media probe above
the destination; the final fixture hides that probe and asserts viewport bounds.
Neither invalid measurement is counted as a pass. The 51-check affected suite
passes, followed by 31 passing mounted/read checks after hiding stale topic
controls; shipping package generation and its seven catalog checks also pass.

The earlier disposable Zoom touch journey fails at Mute chat: its POST remains
pending for more than 15 seconds and the chip waits for completion. The bounded
trace records the exact trusted click and no page error. The renderer repair does
not resolve that separate feedback defect; the later mute repair and touch pass
are recorded above. Complete skin/runtime qualification
and the exhaustive interaction gate remain open; nothing is released or deployed.

Create list now inserts its named pending card and clears the submitted name
before the native write. Its shared state follows navigation; only a current
verified list read supplies the real ID and manager/member controls. A saved
receipt remains visibly unconfirmed until that read arrives. Failure keeps the
exact name, explains the uncertain outcome, and offers read-only checking and
an explicit retry. Duplicate pending input shares one write. Retry preserves
newer input, and completion cannot replace a subsequently selected list, reopen
an unmounted view or update a changed owner/stopped workspace. This reuses the
already inspected Telegram local-state/background reconciliation pattern and
AgentNet's existing Store/API, without creating a new authority mechanism.

The actual TeamsSection/Store held-write and held-read regression passes at
1440/390 pixels: initial trusted-input feedback is 51–105 ms, and the integrated
race run records 66–77 ms. All four pending/error screenshots were inspected.
The same race run passes existing list selection, the affected two-part teams
workload and canonical bundle checks (four parents, 62.384 seconds). Workload
feedback and completed list opening are now measured separately. This is local
focused evidence; the later platform results above retain this evidence, while
final skin qualification remains outstanding.

At `4645ead6`, run `40442190118` passes the group-administration and
pending-people regressions three times on Linux, macOS and Windows. Affected
platform run `40442193425` passes Linux and Windows groups/teams. Android
fails Create list at 697 ms; native macOS fails the same action at 724 ms.
Browser WebKit also delays opening a group (984 ms) and people-list settings
(870 ms). That candidate's Create list waits for the backend before showing the
new list; the repair above does not waive those original failures. UI race partitions
1 and 2 pass in `40442196954`; partition 0 has one failed parent, the media-probe
guard's obsolete expected summary omitted the new zero-valued diagnostic count.
The corrected guard passes under `-race`; its original failed partition and all
other unchanged parent results are retained. No data race was reported.

Run `40439149014` at `21a88b26` passes the people-list selection and group
invitation-decision regressions three times on each of Linux, macOS and Windows.
The prior macOS driver-timing failure remains in its original record; this run
uses the trusted-input timestamp and frame checks described below.

Group rename, promote, demote, remove and leave previously awaited the signed
write before changing their local presentation. They now close confirmation
immediately: the requested name is displayed, role/removal rows show the exact
pending choice, and leaving closes only the originally selected chat. Shared
pending/error cards follow navigation. Verified cached membership and admin
rights are unchanged; a write acknowledgement still shows saved/checking state.
Failure reveals current state with explicit uncertainty, read-only confirmation
and an exact-target retry. Repeated pending input shares one write. A newer
group snapshot or changed person defeats old replies; stopped workspaces cannot
change. This reuses the already inspected local projection/background
reconciliation pattern; there is no new permission or transport mechanism.

The actual group controls pass ten trusted-input held-write cases (five actions,
1440/390 pixels), with local feedback 61–111 ms. They execute failure, retry,
read-only confirmation, duplicate input, another selected chat, retained drafts,
newer group state and teardown. All twenty pending/error images were inspected.
The affected group workload, canonical bundle and existing Comic guest controls
also pass. The existing pending-people fixture failed on both the old `21a88b26`
bundle and the candidate because it classified the read-only topic-location
POST as a mutation. Inspection of `TopicTransferLocation` confirms it only reads;
the fixture now permits only that exact source/empty-topic request, retaining the
no-invitation/no-decision assertion. Both desktop/phone journeys pass. Final
platform/skin qualification of the group-admin change remains outstanding.

The f7355154 skin compatibility run retains 308 passing unique Node checks after
normal package generation and the affected catalog rerun. Its runtime run fails
Zoom phone touch while opening Anna's chat; the other applicable runtime groups
pass. A focused isolated run subsequently fails the mute-chip change after a
trusted complete click. Neither failure is dismissed as flaky. Mac native and
WebKit stalls, the exhaustive control inventory and final skin qualification
still block release. No tag, deployment or release is claimed.

The complete macOS run `40430293982` at `557e82e6` fails. Native feedback
includes Permissions 574 ms, the first message menu 582 ms, composer menu
776 ms, default-agent dialog 719 ms, and storage review 844 ms. Browser WebKit
also exceeds the bound. These are unresolved failures, not waived runner noise.
Separately, the new exact-chat assertion incorrectly expected a person's label
for named groups and omitted the harness suffix of a direct agent. The fixture
now expects the actual exact group/agent title while keeping both the immediate
navigation and completed-history requirements. This repairs test expectations,
not application speed. Desktop target setup now recognizes any macOS runner,
allowing a recorded Intel comparison of the same candidate and workload.

Additional control coverage exposed clipboard refusal behind the device-link
modal's inert background. Copy now shows pending state immediately and reports
failure inside the active dialog, retaining the exact link and a usable retry.
Only a successful clipboard reply displays Copied. Repeated pending input is
deduplicated; closing or replacing the link invalidates old replies. This uses
the same inspected local-state/modal recovery pattern cited below, with the
existing browser/native clipboard authority unchanged. Trusted-input tests at
1440 and 390 pixels show held clipboard feedback in 38–44 ms; both error
screenshots were inspected. The profile workload now clicks Copy link and
measures opening the link dialog separately from completed link generation.
The focused integrated run passes all six parents: device link, shared device
decisions, notification changes, picture changes, affected profile/topics/groups/
compose workloads, and canonical bundle verification. Explicit Check device
status, Check notification status, and Check picture status controls are also
executed with delayed confirmation, without repeating their writes. This is
focused coverage, not completion of the control inventory or release gate.

Device removal had the same backend-dependent interaction: the new regression
fails on `e72d5cbd` while the confirmation stays open and the device card remains
unchanged. The selected card now becomes an explicit pending removal and the
dialog closes immediately. The actual roster remains unchanged until readback;
identity, routing and permission selectors never consume a guessed removal.
Pending state follows leaving/reopening Settings. Failure reveals current state,
newer removal or changed keys defeat old replies, repeated input shares one
write, and delayed readback offers a read-only Check removal status action.
Both trusted-input widths pass at 60–62 ms, and all four pending/error images
were inspected. The seven-parent integration selection passes, including the
existing removed-device permission-target regression, selected-view completion,
device decisions/link controls, profile/review workloads and bundle parity.
Reuse is the same inspected local choice/background reconciliation pattern.
Final platform and skin qualification for this correction remains open.

Group invitation decisions also waited for backend completion in both Chats and
Review. The new actual-component regression fails on `74851142` with no local
pending decision within 500 ms. The shared Store now projects only the exact
decided invitation out of attention and both placements display the local choice
while it is saved. It never creates membership or history access. Failure
reveals current state; newer decisions and changed invitation scope defeat old
responses. Duplicate choices share one request; stale invitations still cannot
be accepted. The explicit read-only Check group status action covers delayed
confirmation. Four trusted-input combinations pass (254–390 ms from the driver
call, including its wait for the initial card animation), with all eight
pending/error images inspected. Review now captures focus landing before the
card disappears for both group and device decisions; rendered checks prove the
heading receives focus before the held backend reply. Six integrated parents
pass, including the profile/review workloads and bundle parity. The same
inspected local mutation/reconciliation pattern is reused; final platform and
skin qualification remains open. The existing message-review interaction test
also passes. A real signed relay/browser group journey with twelve queued
messages passes with its opt-in explicitly enabled; it is a functional check,
not the full history stress or per-control latency qualification.

Candidate `e72d5cbd` passes the focused four-parent rendered selection three
times on Linux/macOS/Windows (`40433702568`), all three UI race partitions
(`40433705153`), and Android emulator profile/review/topics/groups/compose
qualification (`40433710886`). These results predate the device-removal and
group-decision corrections. The Apple Silicon leg of comparison run
`40433708162` still fails the unchanged 500 ms bound; an Intel comparison is
pending. No release or deployment has been made.

The later Apple Silicon observation includes a 933 ms Permissions response:
the first DOM mutation occurs at 6 ms, but its first animation frame is at
943 ms. Browser WebKit similarly delays Coding agents to 800 ms despite a
7 ms first mutation. Paint cost remains a hypothesis, not a diagnosed cause.
An opt-in diagnostic now compares baseline, animation/transition removal and
flat paint (also removing shadows, filters, gradients and rounding) using the
same built app and unchanged timing assertions. Every such observation is
explicitly marked diagnostic, including its baseline; browser summaries never
count it as an executed qualification pass. Local checks exercise all three
modes and their classification. These temporary fixture styles are never
applied to the shipping interface. Explicit runner matrices now give each
runner unique artifact names, preserving the release workflow's default names.

The Intel leg of `40433708162` passes all 24 browser cells across Chromium,
Firefox and WebKit (maximum feedback 198 ms), plus three of four native
workloads. Its native quick-reaction picker takes 1,861 ms, so the leg fails.
The same-build paint experiment `40436529466` also fails in every mode:
native Permissions takes 762 ms at baseline, 641 ms without motion, and
769 ms with flat paint. Removing those effects is not a demonstrated fix;
no such style change is applied to the product. Native reaction-opening
profiling is the next diagnostic.

The new group-choice regression passes three times on Linux and Windows in
`40435704231`, but one macOS repetition fails its total driver-call bound.
That test's original locator click waits for the initial card animation before
dispatching input; the failed run did not record the event timestamp, so its
cause remains unconfirmed. The test now sends a trusted mouse click to the
visible card during that animation, records the exact event, and retains the
under-500-ms driver-call bound through two frame opportunities. All four local
cases pass at 55–70 ms, with 47–55 ms from the trusted event. This is a more
explicit input observation, not a claimed repair of the Mac renderer stalls.

Selecting a people list for a conversation also used to wait for its verified
snapshot before opening New group. The regression fails against `26aed84b`;
the dialog now opens before that read and displays recipients only after the
captured list is verified. Failure offers retry for the same list. A closed,
unmounted or superseded request cannot reopen the form or populate another
list's recipients. The new group and invitation operations remain untouched.
Both trusted-input widths pass at 63–107 ms, all four pending/error images were
inspected, and the focused people-list workload, recovery and bundle checks
pass. The same previously inspected immediate-modal/background-read pattern
is reused. Final platform and skin qualification remains outstanding.

Linux CI dependency setup previously spent over 30 minutes on the runner's
Azure Ubuntu mirror before cancellation, including the 27.3 MB WebKit package.
The next disposable runner uses Ubuntu's main HTTPS archive instead, preserving
the selected Ubuntu suites and package-signature verification. This is a CI
download recovery, not a passed app test. The next run, `40421371994`, completes
dependency setup in 43 seconds. Its full Linux native-shell/browser matrix passes:
140 cells, 4,394 synthetic actions, maximum feedback 258 ms. This is the existing
workload matrix at `aed2cb53`, not exhaustive source/control reconciliation.

The later `54018a9a` Linux runner uses `mirror+file` with
`/etc/apt/apt-mirrors.txt`, so changing only the conventional source files missed
its Azure endpoint. Its still-running dependency download was cancelled after
23 minutes; completed macOS/Windows results are retained. The correction also
rewrites the observed mirror list, preserving Ubuntu package signatures and
suites. The corrected affected Linux run passes in `40430290954`; its Android
profile job also passes. Device-link and notification rendered regressions pass
three times on all three desktop systems in `40430297380`.

Profile picture removal also waited for storage. The actual profile/shared-avatar
regression fails against `0b81b58d` with the avatar still visible after five
seconds of held storage. Applying the existing local-projection / background
request / reconciliation pattern now changes all own avatars immediately. Local
trusted-input checks at 1440 and 390 pixels take 26–27 ms including two frame
opportunities; physical paint is not measured. Held writes, duplicate clicks,
refusal/retry, newer synchronized pictures, stale successful replies, delayed
confirmation reads, and stopped-workspace completion are covered. Current state
is revealed on failure; an old snapshot is never restored. Pending picture work
also guards automatic reload. This reuses the inspected Telegram local-update
pattern already cited below; API permissions and public picture storage remain
unchanged. The picture regression and affected state models pass three times on
Linux, macOS and Windows in `40424291595`. The affected native/browser profile
and media run `40424295626` passes Linux and Windows. Native macOS passes both;
browser WebKit still fails first-view timing. Android's unsupported-video action
takes 593 ms, so that candidate is not qualified. Overlay qualification remains
open.

Notification preferences had the same storage-dependent local state: the new
rendered test fails against `997a3b98` while Off still displays On. The selected
toggle/preview now changes locally with explicit pending/confirmation feedback.
Denied or failed OS permission requests never call the enable API or display a
grant; newer authoritative preferences win over older replies. Six local
daemon/Android/browser fixture combinations pass at both widths, maximum 32 ms
including frame opportunities. Android permission calls in this focused fixture
are simulated; the real HTTP consent/privacy tests pass separately. Pending and
failure screenshots were visually checked at 390 and 1440 pixels.

The media audit reproduced unnecessary native-preview restarts: entering
preparation and keeping the original file revoked and recreated its unchanged
blob URL. The real-file regression fails against the earlier Composer and passes
when unchanged bytes retain their preview URL and staging handle. Media work
also yields a paint opportunity before cached codecs run, with bounded progress
in hidden views and abortable queue waits. Real codecs, original-file recovery,
queue cancellation and the existing two-minute deadline pass locally. Eight
affected local Chromium workload cells (settings/profile/media/permissions) pass,
157 synthetic actions, maximum 282 ms. Native reruns remain required.

The complete macOS sample in `40424815338` captures main-thread QuartzCore/Metal
flush waits and shader compilation, but its native timing passes; browser WebKit
still fails at 763–780 ms. This identifies renderer work, not a proven app-level
cause for each failure. Apple documents first-use pipeline compilation and the
resulting hitching risk in [Optimize GPU renderers with Metal](https://developer.apple.com/videos/play/wwdc2023/10127/)
(checked October 27, 2026). The candidate removes the small Settings entrance
translation to test a simpler rendering path; its macOS effect is unverified.

The `54018a9a` affected macOS native/browser run passes all four workloads
(settings/profile/media/permissions): 28 cells, 490 synthetic actions, maximum
local feedback 144 ms. Windows also passes those workloads. All three UI race
partitions pass in `40427508307`; notification/media/pane focused tests pass
three repetitions on Linux, macOS and Windows in `40427505506`. These are
retained scoped checks, not complete control qualification. Android in
`40427502669` still fails `media.open-chat` at 614 ms, while its first DOM
mutation is 37 ms. The old measure required loaded history for navigation
feedback. It now requires the exact selected chat's visible header/loading view
or ready timeline, while separately requiring and recording the completed
history. An imposed 800 ms history delay produces 32–35 ms navigation and
919–922 ms confirmed history locally at both widths; completion is not relabelled
as fast. Existing 500 ms feedback and completion-correctness assertions remain.
Long-frame diagnostics now cover every measured action. Android execution of
this corrected measurement remains required; the old failure remains recorded.

The Android background-connection control also failed the actual rendered
held-bridge regression: the switch stayed Off until the native reply. Its
selected setting now appears immediately with an explicit pending message.
Duplicate input sends one operation; reads begun before the change cannot erase
it, refusal restores the current setting, and subsequent native Stop changes
remain authoritative. The existing inspected local-intent/reconciliation pattern
is reused without changing the native bridge or permission. Local trusted-input
checks pass at both widths, 27–31 ms including two frame opportunities. Pending
and error screenshots at 390 and 1440 pixels were inspected. Native bridge
responses in this regression are simulated; emulator verification remains open.

Creating a device link previously left the settings page unchanged until the
API replied. The actual Add a device regression fails against `5c45c075` with
no dialog after 500 ms. The dialog now opens immediately with pending content,
then displays only the returned real link. Closing while generation runs never
reopens it on a late reply; deliberate reopening retains that result and repeated
input never creates duplicate links. Failure offers retry without changing any
device membership. Both widths pass locally (65–96 ms driver-to-visible dialog),
with pending/error screenshots inspected. This reuses the already inspected
Telegram modal/local-state pattern; AgentNet's signed link and native approval
remain authoritative. Native and gallery qualification are pending.

The shared device-decision regression fails against `557e82e6`: Settings and
Review leave the request active while the API is held. The Store now projects
only that exact request out of attention and shows a shared pending decision;
it never adds a device or grants membership. Duplicate input shares one write.
Failure reveals the current authoritative request, while newer resolved requests,
changed device keys and stopped workspaces defeat stale completion. A saved
reply with held readback remains explicitly unconfirmed with a read-only check.
Four local Settings/Review and wide/phone cases pass (42–259 ms in the first
run); eight pending/error views were visually inspected. The real signed Hub
browser-approval and local-issuer Google enrollment tests pass separately.
Affected local profile/review workloads pass 88 synthetic actions, maximum
228 ms; native and exact final-pin overlay qualification remain open. This
reuses the inspected local intent/reconciliation pattern, preserving native
permission and roster authority.

The updated connection/device-dialog regressions pass three repetitions on
Linux/macOS/Windows in `40430297380`. Linux affected workloads and Android
profile pass in `40430290954` at `557e82e6`. Android media/permissions pass at
`5c45c075` in job `121943512970`; its parent run `40429518057` is not a passing
workflow because an empty desktop matrix was invalid. No skipped desktop job
is counted as executed. The skin pin `54018a9a` completes 308 Node checks with
zero failures/skips and every applicable runtime group, including the previously
failing Zoom provider. All 20 shipping previews are refreshed and visually
inspected. This predates subsequent core changes and is not final release
qualification.

The remaining Base UI popup entrances used transparent or fully offscreen
starting states. Real message-menu/reaction/delete and All Topics regressions
first fail with animation callbacks held, then pass after those initial states
are removed. All ten tested combinations (desktop menu/reaction/delete and
desktop/phone topics, normal/reduced motion) become visible within 500 ms while
the callback canary remains held. Closing behavior and native permission checks
are unchanged. The complete existing local Chromium workload run passes 41
cells / 1,372 synthetic actions, maximum feedback 226 ms. Affected Topics and
media cancellation cells pass after the final fixture/panel corrections. These
counts do not establish exhaustive control coverage or native-platform timing.
The five focused rendered parents (popup, message interaction, review, Sheet,
pane entrance) pass three repetitions on all three native operating systems in
`40421276122`. These execute browser regressions on those runners; they do not
replace the native shell's full interaction matrix.

Media qualification at `37461c9e` passes Android and Windows, and native macOS
media also passes. macOS browser WebKit still delays opening a chat; Chromium
also exposed a fixture race where the tiny clip finishes before the test's two
paint opportunities. Cancellation now holds the real encoder capability check,
proves that work reached it and restores the original bytes on cancel. Normal
real-file encoding/audio remains separately tested. The first macOS sampling
attempt captured a newly spawned prewarm process, missing the active renderer;
diagnostic sampling now includes that disposable runner's existing WebKit pool.

Native focused touch/Sheet/navigation checks pass three repetitions on Linux,
macOS and Windows in [40417133967](https://github.com/misunders2d/agentnet/actions/runs/40417133967)
at `8385362d`. Android startup, notification boundaries, denied permission and
retained-data upgrade pass in [40417137751](https://github.com/misunders2d/agentnet/actions/runs/40417137751);
its three unread actions peak at 171 ms. Retain the other 16 unchanged Android
workloads from `54abbf4c`. This is API35 emulator evidence, not a physical phone.

The Linux media crash was reproduced with the actual AppImage runtime in an
isolated virtual display. Normal conversion also crashes, so cancellation is not
required. Identical video packets succeed without audio; retaining the source's
mono channel also succeeds with its audio. Forcing stereo is unnecessary and is
now removed for mono sources. The original real 36-action media workload then
passes, maximum local feedback 244 ms; the real encoded-file regression verifies
audio remains mono and audible, plus cancellation/original bytes. The precise
native memory-corruption function remains unidentified. New candidate platform
media execution is still required.

The same native probe then confirms stereo-to-stereo succeeds, while forcing
six-channel audio into stereo also corrupts memory. Browser preparation now
preserves the source channel count. A six-channel encoder refusal returns a
normal `EncodingError` instead of crashing the bundled runtime. The rendered
real-file regression verifies six channels survive encoding or the exact
original bytes remain with an explicit fallback notice; local Chromium takes
that original-file path. Native FFmpeg recovery retains its existing conversion
policy. The rebuilt bundle, media budget/deadline, authenticated preparation,
native FFmpeg cancellation/cleanup and real-file rendered checks pass locally.

The `54abbf4c` complete skin run has 36 passing applicable runtime groups and one
Zoom browser-provider fixture failure: its empty `<ol>` has no box, while the
screenshot shows the correct empty DM and enabled Write action. The fixture now
requires that visible usable action and an attached timeline. The affected real
browser-provider enrollment/send/file/reload journey passes separately. Five
inapplicable groups remain excluded; this is compatibility evidence, not complete
interaction timing coverage or a final candidate pin.

Broader macOS qualification remains failing. Diagnostic run
[40417813390](https://github.com/misunders2d/agentnet/actions/runs/40417813390)
separates fixture-query cost (0–2 ms) from 586–942 ms observed feedback delays.
Several first DOM mutations occur in 4–10 ms, followed by a delayed first frame;
the initial menu also waits while transparent. Optional sampling of the renderer process pool is confined to the disposable macOS fixture; sampled timings
are diagnostic only and cannot qualify the release.

The 450 ms hold still left one macOS result at 553 ms when both callback queues
were delayed. The actual message-menu counterpart was then inspected at the same
pinned Telegram revision:
[`useContextMenuHandlers.ts`](https://github.com/Ajaxy/telegram-tt/blob/f67a40879a7d78c2683ec5a296cf55bc22417d56/src/hooks/useContextMenuHandlers.ts)
uses a 200 ms long tap (its generic `useLongPress.ts` defaults to 250 ms).
AgentNet now reuses that 200 ms message-context threshold, retaining its exact
pointer release guard, move/cancel cleanup and native link behavior. Ordinary-tap
and native-scroll negatives accompany the delayed-timer test. This is an inspected
interaction pattern, not a measured Telegram responsiveness comparison.

Android `54abbf4c` qualification executes 16 workloads with every recorded action
under 500 ms (history maximum 393 ms, composer 92 ms). Unread startup is unexecuted:
its native document focus check fails. The Activity may gain focus before its
asynchronously created WebView attaches; the existing ownership-preserving focus
helper now also runs at internal document readiness. The notification fixture's
invented notices can enter the still-running core startup restore; it now waits
for the existing host-ready boundary before posting them. Both corrections require
new Android execution. Prior notification failures and absence of physical-device
evidence remain open.

The native macOS timer diagnostic separates gesture recognition from rendering:
one 450 ms callback fired at 479 ms just after the 478 ms observation, and another
at 524 ms. Recognition now checks the same 450 ms deadline on available animation
frames as well as the timer; either path cancels both for that exact gesture.
A delayed-timer regression (1,500 ms) opens through the frame path in 495 ms locally;
normal local cases measure 461–478 ms. Move/cancel/release and deliberate next-tap
assertions remain. This is a local result; native qualification is still open.
Chromium's historical scheduler explanation supports the scheduling hypothesis,
not proof of today's exact browser cause:
[Chromium issue 41227744](https://issues.chromium.org/issues/41227744), inspected
October 27, 2026. React's earlier forced commit alone did not resolve the failure.

Paused page entrances and delayed old-pane cleanup also reproduce hidden navigation.
The selected pane now starts on screen, with the departing pane hidden and inert.
Optional entrance motion no longer begins transparent/offscreen; reduced motion
removes entrance movement. Existing late-loading notices retain their delay.
Four width/motion paused-navigation regressions and ten baseline browser cells pass;
maximum local feedback is 219 ms. Existing DOM/scroll retention and cleanup remain.
These reuse the already inspected local-navigation-first pattern, without a new
state store or history architecture. Native macOS/browser timing must be rerun.

The full gallery run on `d70235ad` passes 307 static/Node checks but fails Zoom's
Device conversations center-hit check (covered by the bottom Activity tab) and
the disposable qa-orbit mount (20-second bound). Remaining summary groups pass.
Both failures remain open; a successful lifecycle check is not the mount check.
The owned company was removed and raw screenshots/logs remain private temporary data.

Candidate `d70235ad` integrated qualification `40409823579` exposes real failures
at the new bound: Android history has seven actions at 589–1,134 ms; its composer
plus menu takes 527 ms. Windows WebView2's same menu takes 587 ms and Firefox's
concurrent history update takes 944 ms. Android's foreground/background notification
fixture also fails; physical execution remains unavailable. Linux/macOS integrated
jobs are still running. No publication or deployment is qualified.

The composer plus menu reproduces the sheet's animation dependency: holding
animation callbacks keeps its starting-style opacity at zero past 500 ms. Removing
that initial transparent/scale state makes its real menu visible and selectable
while callbacks remain held. Eight sheet and four plus-menu width/motion cases pass;
menu DOM feedback is 64–141 ms in this isolated run. Background animation scheduling
is not paint evidence. Other required native/platform checks remain open.

All three UI race partitions now pass through retained `ui-0`/`ui-1` and corrected
`ui-2` run `40409836064`. Native Linux/Windows focused UI repetitions and three
Windows offline-leave repetitions pass. Original failures remain recorded below.
A temporary AST inventory finds 627 interactive JSX candidates across 77 of 126
TypeScript source files. This is a narrower candidate extraction than the earlier
text search; reachability, non-JSX/native/skin controls and rendered reconciliation
remain unresolved, so it is not an exhaustive executed inventory.

The broad rendered runner now fails local feedback at 500 ms rather than the
historical 2,000 ms emergency bound. Background completion remains separate.
Local Chromium's five baseline workloads pass 74 actions (maximum 278 ms).
The extended 390/1440 run passes 30 of 31 screen/viewport cells, 1,182 recorded
actions overall and maximum recorded feedback 350 ms. The remaining Agents
case clicked a disabled Save before the folder field's entrance animation
made its required picker visible; no second write occurred. The fixture now
includes that picker in the selected-program visible predicate. Both Agents
widths then pass 43 actions each, maximum 145 ms, at the unchanged 500 ms bound.
These use synthetic DOM input and invented backend data; they do not establish
physical-device, exhaustive-control or real-backend completion qualification.

Default-agent Save replaces its editor immediately with the chosen program
and folder plus truthful saving status. Failure restores the retained editor.
A confirmed write's returned view feeds the Agents tab before reopening, and
older in-flight reads cannot replace that response. Existing editor retention,
resize, exact target and failed-save tests pass under the race detector.

macOS's repeated touch regression at `914acf57` shows the 450 ms recognized
long press sometimes does not commit its sheet before the 470 ms held-touch
observation; release subsequently opens it. The timer now synchronously commits
that existing sheet, preserving the exact initiating-pointer release guard.
Local touch/edit/recovery coverage passes. Native macOS still fails after the
synchronous commit change: the held observation is 473–705 ms after the actual
browser pointerdown and still has no sheet. Timer scheduling is now instrumented;
the previous React-scheduling explanation is unproven.

The visible-row source harness now extracts the intended entry-layout effect,
instead of the earlier navigation-ref effect added by the render optimization.
Its complete visibility/epoch/scroll/resize assertions pass unchanged.

### Sheet visibility and narrow topic labels

Android emulator qualification `40402621499` reproduced the first Actions sheet
remaining transparent: `data-starting-style` stayed set while animation-frame
callbacks stopped. The sheet now follows its controlled `open` value directly;
opening no longer needs a second React commit or animation callback, and closing
hides its retained portal immediately. Reduced-motion CSS no longer overrides
that visibility. Base UI still owns its dialog, Escape and focus behavior;
AgentNet's existing root-local modal handling still isolates background input.

Counterpart: Telegram Web A, the same pinned revision above,
[`Modal.tsx`](https://github.com/Ajaxy/telegram-tt/blob/f67a40879a7d78c2683ec5a296cf55bc22417d56/src/components/ui/Modal.tsx),
uses controlled open/close state, a portal, focus trapping and Escape dismissal.
AgentNet retains that established flow through its existing Base UI component.
Removing the animation-dependent visibility is the adaptation to the observed
WebView stall; no Telegram latency measurement or identical animation is claimed.

The committed pre-fix Sheet fails the new rendered regression's 500 ms bound.
The fixed component passes eight first/repeated-open cases at 390/1440 widths,
normal/reduced motion, with animation callbacks deliberately held: 5–74 ms
input-to-visible DOM state in local Chromium. Close removes the blocking layer
and restores unrelated draft input before callbacks resume. Desktop and mobile
screenshots were inspected. These are controlled browser measurements, not a
physical Android result. The emulator must rerun the integrated candidate.

At 390 px, New topic's words previously consumed the selected topic label's
remaining width, hiding a successful rename. The icon retains its accessible
label below 640 px; the renamed topic stays visible. All four rendered
edit/delete/topic cases (100/1,000 messages, 390/1440 widths) pass.

The message-toolbar regression now accepts an unmounted inactive toolbar as
absent, as required by the existing lazy toolbar implementation; the former
test waited for an absent button in order to inspect its opacity. The rendered
exact-target, keyboard, narrow controls and reaction assertions remain.

This continuation starts from clean `edec2bab` on
`codex/oct25-agent-conversations`. It does not qualify the app-wide requirement.
No release, installed application update, physical-phone pass or Slack/Telegram
latency parity is claimed.

Reuse evidence: Telegram Web A revision
`f67a40879a7d78c2683ec5a296cf55bc22417d56`,
[`messages.ts`](https://github.com/Ajaxy/telegram-tt/blob/f67a40879a7d78c2683ec5a296cf55bc22417d56/src/global/actions/api/messages.ts):
`editMessage` clears the editor before its API call (lines 825–869);
`deleteMessages`/ephemeral deletion project locally and recover after failure
(1203–1268); viewport loading uses a local slice before deferred fetching
(222–327). The previously inspected `reactions.ts` reference below remains
applicable. AgentNet reuses these interaction patterns through its existing
Store, API calls and retained editor text. No new transport, worker service,
permission grant or durable success is inferred from a local preview.

Edits/deletions retain canonical message bodies and execution input, with a
separate presentation recording pending, saved or failed. A changed canonical
revision takes precedence. A failed edit keeps its attempted text even after
newer linked-device content arrives; Retry uses an explicit editor, and Cancel
or Discard releases the draft. Pending writes and failed edit drafts block
automatic reload. Duplicate exact mutations share a flight; different edits
cannot silently inherit an older write's success. Topic previews retain their
original version guard and the existing confirmation boundary. The projections
reuse their message arrays when unrelated draft text changes.

Evidence on the source candidate: `go vet ./...` passes. Focused Go race runs
cover Store action refresh, local changes rendered, responsive editor drafts,
reaction pending/revisit, message interactions, first unread entry, keyboard
timeline, topic-bar selection, clock formatting and timeline projection.
The new rendered fixture uses trusted mouse/touch input and held synthetic
host writes, not real persistence or remote execution. Its four width/history
combinations pass edit/delete/topic local changes, refusal/restoration,
retained edit/rename text, retry/discard, newer synced text and unrelated input.
One final sample has event-to-DOM updates of 8.9–64.4 ms and two-frame presentation
opportunities of 26.5–127.8 ms for edit/delete. These are individual observations,
not a p95 distribution, physical display timing or comparative qualification.

The reaction regression was first reproduced with the unchanged base Store.
The corrected run shows local reaction changes at 7.6–11.7 ms while controlled
writes take 617–645 ms, and passes failure, repeated intent, revisit, independent
emoji responses, newer linked intent, hidden tabs and stopped workspaces.
The draft fixture covers eight existing editor types. Temporary screenshots of
wide/narrow pending and recovered message views were inspected.

The temporary final build also passes 391 functional action observations in
12 suite/viewport partitions: history, groups, media, outbox, agents, teams
(list/group), profile, storage (wide/narrow), workspaces and permissions.
Earlier navigation/settings/unread/actions/compose/review checks and the
corrected three-width topic check pass. These remain synthetic-host functional
checks. Four final-build observations exceed the informational 200 ms budget:
exact old quote parent (218.7 ms), invite open (304.5 ms), member invite open
(248.3 ms) and team creation (209.6 ms). Their original timings remain evidence
of unfinished responsiveness, not waived exceptions.

Follow-up to source commit `753a4795`: profiling the two invite openings finds
repeated full-directory presence lookups and per-person parsing of the same
recent messages. The candidate now indexes presence once per pool build,
parses collective mentions once per recent message, and skips name-regex
construction when both ASCII strings prove there is no match. Non-ASCII names
or text keep the existing Unicode matcher. First-record duplicate semantics,
unknown/stale presence, exact references, Unicode/overlapping boundaries,
latest mentioned recipient, pending invitations and native permissions are
unchanged in the source regression. For 1,000 people and four recent messages,
the test permits only a linear directory pass, four collective parses and no
unnecessary ASCII name matchers.

One comparable profiled groups pair falls from 333.2 to 154.4 ms for opening
the guest invite and from 256.4 to 119.5 ms for member invite. Two-frame
presentation opportunities fall from 376.9/307.9 to 182.1/146.8 ms. This is
one synthetic-host diagnostic pair, still above the 100 ms feedback target;
it does not establish a distribution or close the release gate. The race
detector also exposed the existing latency fixture starting its HTTP server
before assigning the handler's server pointer. It now initializes the provider
before listening; this is a harness repair, not a production concurrency fix.
The corrected race run passes the source-model check, the groups journey and
composer journeys at 1440, 320 and 360 pixels without a race report.

Harness corrections preserve original semantic assertions: the history journey
opens the existing collapsed outcome disclosure and checks both exact target
IDs; complete-history counts include every grouped message ID rather than one
DOM row per send. Topic Reopen waits for confirmation to enable its control.
Touch injection now waits for actual hit-test readiness after a closing modal;
it no longer dispatches through the departing backdrop. Original failed runs
remain in temporary evidence. These fixture repairs are not product fixes.

Reminder local intent now uses the same inspected Telegram mutation/recovery
pattern. Set and Move close their sheet and show the chosen reminder immediately;
Done and Cancel remove its due attention immediately. A separate pending status
names the affected reminder. Failure restores current canonical state and retains
the chosen time for explicit retry. Duplicate actions share one write; conflicting
actions cannot reuse its result. A removed Details sheet stays closed when a
newer linked reminder arrives. Unconfirmed older-provider readback retries reads
only, without replaying the write. Pending/failed intent prevents automatic reload.

The existing native reminder revision and browser revision/writer are exposed as
optional view fields. The existing reminder routes accept an optional expected
generation. Native SQL updates and browser checked IndexedDB writes reject stale
Move/Done/Cancel and duplicate create operations, including a newer generation
with the same due time; an old move cannot resurrect a completed reminder.
No schema, transport, execution permission or native notification authority changes.
Older skins keep their existing unguarded route behavior; complete skin update
and qualification remain necessary before release.

`TestReminderChangesRendered` executes actual Store/Reminders/RemindSheet controls
with trusted mouse input at 1440/390 pixels and 100/1,000 loaded messages. Done,
Cancel, Move, Set, Retry, Dismiss error and read-only confirmation recovery pass
with held/refused writes, newer same-due synchronization, duplicate input and
unrelated typing/navigation. The focused race run observes 4.2–11.1 ms from the
click event to the intended DOM change for measured Done/Move/Set and 18.4–27.9 ms
to a two-frame presentation opportunity. These are individual synthetic-host
observations, not p95, physical paint, touch execution or comparator evidence.
Pending and recovered wide/narrow screenshots were inspected. Native conditional
storage tests, browser generation tests, exact response/readback checks and live
generation projection tests pass; the preceding local edit/delete/topic and
editor-draft regressions also pass under the race detector.
The rebuilt shipping bundle passes its checksum/type contract and the 44-action
Outbox functional journey. Real live-host reminder controls pass New York/Kyiv
date/DST cases at desktop and narrow widths, including Cancel/Create/Done and
separate pending-versus-confirmed completion. Conflicting reminder controls are
disabled until their existing write is confirmed; unrelated input stays usable.
The browser guard executes 42 checks against both memory storage and Chromium
IndexedDB. `go vet ./...` passes. The Outbox diagnostic still observes 123.1 ms
for opening an original message; complete responsiveness qualification is open.

Outstanding scope includes remaining settings/participation/bulk flows,
real-backend large-history startup/catch-up,
complete rendered inventory reconciliation, all skins and native platforms,
and measured comparable messenger baselines. Existing successful representative
suites do not close those gaps. Source/build validation is not installation.

History follow-up after `b8928ab4`: profiling finds full-directory allocation in
every avatar and message-author lookup, before checking an exact first peer.
These lookups now stop at the exact match without copying unrelated people.
Identity precedence remains guest, chat peer/member, own person, then directory;
avatar label ambiguity and exact picture removal retain their existing behavior.
Source regressions verify 10,000-person directories require zero unrelated reads
for the own/chat peer and one read for the first directory match. No stale cache,
history-window change or authority decision is introduced. Three affected model
and picture race parents plus the 14-action rendered history journey pass.
One isolated profiled before/after pair does **not** establish an overall latency
improvement: exact notification/quote feedback is 122.3/153.2 ms before and
162.8/186.9 ms after. Geometry/layout, message rendering and pane animation work
remain material, and those interactions still exceed the feedback target.

Release verification at `b8928ab4`: the real-binary `TestMixedVersion` passes
against the newest published lower release, with required compatibility enabled
(97.24 seconds; not skipped). All 18 client race partitions passed in
[CI run 40397384917](https://github.com/misunders2d/agentnet/actions/runs/40397384917).
The later lookup-only delta does not change client source. No publication or
deployment is claimed while the interaction/platform/skin gates remain open.

The next pane-change delta replaces a synchronous computed-animation scan of
the whole incoming pane with DOM matching of its existing entrance nodes. Their
entrances settle through CSS; later arrivals and continuous working indicators
keep animating. Actual-component Chromium checks cover wide/narrow layouts,
both motion preferences, inert leaving content and later class updates. Eight
alternating history runs (four per build, identical binary/backend fixture,
Chromium 155 on this Linux laptop) pass the existing 14 functional actions.
Median notification/quote feedback changes from 221.4/239.6 to 185.4/198.6 ms;
ranges overlap, host load varies, and sending does not improve. These synthetic
diagnostics support removing the measured scan, not a claim of app-wide speed
or release qualification. Exact history targets, retained rows and scroll-anchor
assertions remain unchanged. Raw profiles/logs stay in temporary local storage.

History navigation also recreated every row's focus/jump callbacks when its
target or visit changed. Stable callbacks now read the last committed navigation
context. The actual Timeline/MessageView regression first fails on the previous
source: a notification redraws all 100 retained bubbles. The corrected source
redraws two for notification/visit changes and two to four for quote jumps, with
100/1,000 messages at 1440/390 pixels and 100–344 mounted rows. Exact visibility,
keyboard stop, retained history, a quote after a newer visit and unrelated typing
are verified with trusted mouse input. The existing rendered history, keyboard
and first-unread regressions pass under the race detector. Shipping type/hash
checks pass. The synthetic history timing still exceeds the target; this is
bounded rendering-cost evidence, not complete latency qualification.

The native CI workflow now explicitly installs the pinned browser and executes
eight rendered mutation/recovery/navigation parents on each selected OS. Normal
native runs previously skipped these opt-in tests. This adds execution to the
gate; it does not convert prior skips into passes or substitute Chromium for a
native shell or physical phone.

The first expanded native run exposes harness portability gaps: six Windows
parents cannot execute the Unix Tailwind wrapper; a macOS history-preparation
click races the timeline's automatic prepend/removal of the Earlier control.
The harness now invokes Tailwind's pinned JavaScript entry through Node and
prepares retained pages by scrolling before the measured trusted navigation.
Seven affected rendered parents pass together locally with unchanged functional
assertions. The native source suite also finds a missing retained-editor import
in the topic-copy harness; it now evaluates the real retained-text hook and topic
key function. Its original scope/copy assertions pass under the race detector.
These are test repairs, not product improvements. A macOS reaction measurement
still reaches its original 100 ms wait bound; additional diagnostics retain the
browser timing/state on failure. The latency assertion and bound are unchanged.

Five native Windows client partitions pass. Partition 2 fails while setting up
verified group context, before its outgoing-history-control assertions. The
exact parent then passes three isolated native Windows repetitions in
[run 40402846764](https://github.com/misunders2d/agentnet/actions/runs/40402846764).
Only that failed full partition is rerunning; the unexplained initial setup
failure remains recorded, not silently treated as a clean first pass.

## Current evidence and work

Checklist editor: root. Contributors link evidence and request state changes.
Private timings, screenshots and profiles stay in ignored/local evidence;
this document records the test contract and coverage gaps.

| ID | Required outcome | Owner | State | Evidence or next check |
| --- | --- | --- | --- | --- |
| C1 | Complete source and rendered control/state inventory | root | source candidates collected; reconciliation open | AST inspection finds 627 interactive JSX candidates across 126 core TS files; dynamic reachability, native/standalone-skin controls and executed-case reconciliation remain open. The earlier text scan is not a control inventory. |
| C2 | Every inventory entry maps to an executed case and timing result | root | validator reviewed; execution open | Offline validator rejects incomplete or synthetic evidence; its unit fixtures establish validator behavior only |
| P1 | Dismissal mutation, refresh and visible result are timed separately | root | real rendered baseline and controlled candidate exercised; full timing matrix open | Owned mixed fixture and trusted browser input separate local display, request, commit and refresh. The candidate clears the card while the request is held before the real backend; complete normal/10x and synchronization qualification remain open |
| P2 | Shared slow refresh cause is reproduced and profiled | root | investigating | Installed v0.9.5 compact overview measured 25.645s and later 3.398s; selected read-only store methods completed in 0.844s, so those queries alone do not explain the delay |
| P3 | Measured bottlenecks fixed and normal/10x cases pass | root | scoped candidate; broader qualification open | Per-build participation reuse has adversarial review and focused signed-membership/unread regressions; no general responsiveness fix or 10x pass is claimed |
| P4 | Local dismissal changes UI before asynchronous processing | root | implemented; focused checks pass; release qualification open | Telegram local mutation/reconciliation flow reused. Real blocked-request card/count removal, usable menu/navigation, Review pending state and failure restoration exercised; stale/new-attempt/lost-response/workspace tests pass. Source candidate is not an installed repair |
| P5 | Composer sizing avoids repeated forced layout while typing | root | implemented; rendered regression and affected checks pass; stress journey still fails | Reused Telegram's separate natural-height measurement and batched conditional writes. Old skin writes height 32 times for ten single-line characters; new desktop/narrow regression permits at most two. Four affected race test parents pass; the complete 6x renderer journey still hits its unchanged watchdog |
| P6 | Typing does not rebuild unrelated topic/chat lists | root | implemented; focused checks pass; stress remains failed | TopicBar subscribes only to selected topic/new-topic state and skips workspace chat-list construction for human DMs. Actual-component regression and six rendered chat/layout combinations pass; owned normal real-backend journey passes. The 6x renderer run fails during startup before typing, so no stress improvement is claimed |
| P7 | Repeated message times avoid per-row locale formatter setup | root | implemented; output/cost regressions pass; stress remains failed | Reuses a fixed clock formatter within one synchronous batch, then clears it before later work. Actual model and Chromium parity checks preserve locale, invalid dates, DST and changing device zones; five focused race parents pass. Full 6x journey still reaches its unchanged watchdog |
| P8 | Edit/delete, navigation and topic changes show local intent before I/O | root | source candidate; focused rendered checks pass | Actual Store/Timeline at 1440 and 390 pixels, 100 and 1,000 messages; writes held and refused, drafts/retry/discard, newer linked edits, unrelated typing/navigation and topic rename/done/reopen exercised. Uncached navigation selects its loading destination synchronously. Complete control/platform coverage remains open |
| P9 | A later reaction removal survives returning to its chat | root | source candidate; rendered regression passes | Reproduced the existing revisit failure on unchanged `edec2bab`; keep the exact actor/target/emoji write lane when returning, so removal queues behind an unfinished addition. DM/group/thread and stale-response/workspace cases pass |
| P10 | Timeline day/run comparisons avoid repeated timestamp parsing | root | source candidate; focused regressions pass | CPU profile identified repeated `sameDay` conversions; one conversion per message now supplies adjacent run/day comparisons. Four device zones, DST, midnight, invalid input, unread boundaries and 10,000-message conversion count checked |
| P11 | Large invite directories avoid repeated presence and mention scans | root | source candidate; source parity/cost checks pass | Profiled 1,000-person dialog openings improve from 333/256 ms to 154/120 ms in one diagnostic pair; remaining latency and comparative qualification stay open |
| P12 | Reminder actions change local attention immediately and preserve newer generations | root | native storage, browser/IndexedDB and rendered checks pass; full skin/platform qualification open | Set/Move/Done/Cancel, duplicate input, held/refused writes, newer same-due state, retained retry, stale-dialog closure and read-only confirmation recovery exercised. Optional conditional writes use existing generations; no schema or authority changes |
| U1 | Update version checks do not depend on chat projection | root | verified source only | Existing lightweight endpoint; real blocked-chat regression, native three-OS/race tests and live patched check at 1.089ms; installed app still v0.9.5 |
| X1 | Confusing history/review screen explains state and next action accurately | UX reviewer/root | investigating | Owner screenshot mixes saved history, unknown original agent and contradictory continuation/approval instructions |
| H1 | Pi/OMP idle notices do not repeat remaining items as new | root | candidate tested; installed activation open | Passive activity uses one native status slot. Pi/OMP focused regressions and isolated real Pi rendering pass; prompt acknowledgement remains tied to native persistence. Existing sessions not reloaded |
| B1 | Every intended local change appears under 1000 ms | root | owner target updated; full execution open | Live Slack/Telegram benchmarking explicitly removed by owner; measure AgentNet directly and keep background completion separate |
| R1 | Every required interaction passes on final candidate | root/verifier | blocked | No v0.9.7 tag, draft or publication is authorized past this gate |

The previous final-pin skin run passed functional compatibility: 306 browser/static
checks and 37 applicable runtime groups, with five explicitly inapplicable entries.
That run does not establish exhaustive interaction timing or acceptable performance.

The broad latency runner now enforces the owner's under-1000-ms local-feedback ceiling
(the historical bound was 2,000 ms). It still cannot establish the complete gate:
its 200 ms smoothness result is informational, and
some journeys use fixed-latency synthetic responses. Cold page startup is outside
those action timers. These results remain functional evidence only. Required
performance evidence must identify the actual backend, trusted input, rendered
control, presented result, exact operation and target, with separate confirmed
commit and remote receipt where applicable. Raw source candidates and matching
test names remain unexecuted until their rendered cases are reconciled and run.

One real-backend Comic/browser dismissal journey now verifies the exact request
resolves once, its original thread stays visible and its attention card clears.
The acknowledgement handler took 0.805ms; SQL observed the committed state by
0.991ms. Conservative screenshot-completion upper bounds were 409ms for feedback
and 886ms for the cleared card. This is one normal/idle functional diagnostic,
without repetitions, 10x history, synchronization load or comparator evidence.
The initial dialog and final Review captures include transitions and do not prove
those screens had visually settled. None of these results qualifies the release.

The local-dismissal candidate reuses the inspected flow in Telegram Web A
[`f67a408`, `toggleReaction`](https://github.com/Ajaxy/telegram-tt/blob/f67a40879a7d78c2683ec5a296cf55bc22417d56/src/global/actions/api/reactions.ts#L234-L272):
apply the local visual change before awaiting the operation, then reconcile or
restore on failure. AgentNet adapts that behavioral pattern through the existing
Store and resolve operation. A transient presentation removes exact active
attention and decision counts; original message data remains authoritative.
Pending status remains visible in the history and Review. Newer authoritative
state wins; a lost acknowledgement triggers fresh reads without replaying work.

Eight controlled Store behavior cases pass, including duplicate input, delayed
reads, byte-identical overview rows from a newer attempt, rollback, committed
write followed by response loss, and workspace departure. Five affected race
test parents pass; the existing wide/narrow history/Review browser regression
also passes. The directly affected link-store test needed its two pre-existing
schedule-module imports copied into its temporary bundle; assertions remain.
Real Go/SQLite browser checks hold the resolve request before forwarding it:
the exact card leaves immediately, another menu and Review navigation remain
usable, and Review displays pending instead of AllClear. A controlled refusal
restores the current card and badge with an explicit error. Screenshots of the
major chat/menu/Review/pending/recovery states were inspected. These establish
the scoped behavior, not comparative latency, Android performance, exhaustive
control coverage, cross-device convergence or release readiness.

Composer sizing follows the inspected Telegram Web A
[`MessageInput.tsx`, same pinned revision](https://github.com/Ajaxy/telegram-tt/blob/f67a40879a7d78c2683ec5a296cf55bc22417d56/src/components/middle/composer/MessageInput.tsx#L276-L350):
measure a separate natural-height copy, batch geometry reads, and write only a
changed height. AgentNet uses the existing mention mirror with one unconstrained
inner element; its textarea and input handlers remain the same. One stable
observer schedules one animation frame, and departure cancels it. The focused
rendered regression covers growth, shrink, trailing newline, capped scrolling,
composition events, attachment space, reduced available height and same-chat
read-only/reopen at desktop and narrow widths. Screenshots were inspected.
Resize and multi-agent Composer race checks pass; panel and schedule checks pass
after two bounded harness repairs: allowing only the exact read-only topic-location
lookup already observed on clean HEAD, and providing a temporary screenshot
directory required by the schedule runner. Other write guards remain intact.

The unchanged 20-second stress-driver watchdog still expires in both 6x CPU
renderer runs. Sampled resize work drops from approximately 1,320ms to 42ms in
that one before/after pair, while opening still has an approximately 1,138ms long
task. This is renderer simulation with owned data, not a physical-phone result
or a qualified latency distribution. Full-history payloads, full timeline
preprocessing, topic layout and unrelated list rebuilding remain open.

The narrower TopicBar candidate removes its whole-draft subscription and skips
the unused workspace chat-list construction for human DMs. Its actual-component
check verifies stable selected values when only draft text changes and zero DM
chat-list calls, retaining the existing compact/layout/state checks. Six mocked
desktop/phone combinations across direct chats, groups and agents pass under
the race detector. The harness needed an exact read-only topic-location lookup
instead of incorrectly emitting a content change, plus Cancel-before-Confirm
and precise confirmation wording matching the already recorded owner contract.
The complete request ledger and mutation/result/scope assertions remain.

One owned normal Go/SQLite/Chromium journey passes in 18.07s. Chat opening took
1.548s, the typing phase 342ms, first/repeated Actions 127/69ms, Review navigation
91ms and cached reopening 89ms. These are single driver intervals, not latency
distributions or first physical-frame measurements. Screenshots of chat, menu,
Review, confirmation and the cleared item were inspected. The same candidate's
6x renderer run fails at the initial Chats click's unchanged five-second limit,
before the modern-chat phases; its startup profile includes 772/760ms long
tasks. Neither a stress pass nor a causal before/after speedup is established.

Clock formatting follows Telegram Web A's inspected
[`formatter reuse`, same pinned revision](https://github.com/Ajaxy/telegram-tt/blob/f67a40879a7d78c2683ec5a296cf55bc22417d56/src/util/localization/dateFormat.ts#L364-L387).
The startup profile identified repeated `timeOf`/`toLocaleTimeString` work.
AgentNet shares one fixed hour/minute formatter between message and reminder
clocks within a synchronous batch, then discards it in a microtask so later work
uses the device's current default zone. Invalid dates retain their previous
output. There is no formatted-result cache or timezone listener.

The actual-model regression fails on the old source with 1,016 per-row locale
calls in its batch. The candidate uses that path only for four invalid inputs
and creates one formatter for the valid rows. Matching output and later-batch
recreation pass across five changing zones and DST boundaries, in default,
Ukrainian and Arabic Node locales. Chromium checks also pass all 15 locale/zone
combinations, including live timezone overrides. Five affected race parents
pass, including rendered reminder and saved-history controls. The complete
6x renderer journey still fails its original 20-second watchdog after seven
captures. Its exact owned request was committed once, but final UI freshness
verification did not complete; that run is a failure, not a performance pass.

The real 48-topic regression exposed a separate binding defect. All 48 topics
remain stored: 40 ordinary human-device topics and eight legacy agent-history
topics. An explicitly opened legacy question shows All topics (0), despite
eight exact-binding overview rows. Its bar incorrectly uses the active-agent
directory projection. The paged list also lacks a way to distinguish those two
bindings when host/key/empty agent ID coincide. This failure remains open;
changing the test's 48 expectation to 40 would hide it. Current-agent directory
filtering and original stored identities must remain intact when repairing it.

## Reported failures that remain open

This register preserves the owner's reports, including cases that have a source
candidate. A passing unrelated test never closes an entry. No next release or
installed repair is claimed by this register.

| ID | Failure | Current evidence and status | Required closing test |
| --- | --- | --- | --- |
| F01 | Interactions leave the user waiting without a clear result | Owner reports delays above 10 seconds across the app; installed compact overview measured 25.645s and 3.398s. Unresolved. | Every inventoried control: trusted input to visible feedback and confirmed result, under the complete required workload/platform/skin matrix and the owner’s under-1000-ms local-feedback ceiling. |
| F02 | Mark as handled takes many seconds to disappear | Local-first source candidate clears exact active attention before the request reaches the backend, retains pending status and restores current state on failure. Controlled real-backend browser and focused regressions pass; installed-device and full timing qualification remain open. | Exact task disappears promptly on the initiating and linked devices; preserve unrelated attention and show refusals/failures truthfully. Include normal/10x and concurrent sync. |
| F03 | About cannot update the app | Source fix verified; installed v0.9.5 remains unchanged. Its version check waits for the slow chat overview. | Actual installed old-to-new update, including app, command and running background process; no dependence on slow chat reads and no interruption of admitted work. |
| F04 | Saved agent history, unknown agent and contradictory Reply instructions are confusing | Copy candidate and combined wide/narrow regression exist; not installed. The wider history/composer workflow remains unqualified. | Same history thread with a waiting request: clear available actions, exact Reply routing, retained draft/files and no misleading permission text. |
| F05 | A read-only preflight becomes a human-action blocker | Exact inspected request says "Do not start or modify anything yet." Its report is needs_human, attempt 2, without a native permission prompt. A related answer reports the worker is outside Herdr. The worker's proposal prompt also incorrectly groups environment failures with native permissions. Original phone-to-worker routing remains unverified. | Trace the original phone instruction through delegation and the selected harness. Ordinary clarification/environment reports return to the requester; only a real required authorization becomes a permission decision. |
| F06 | Steering from the phone does not reliably reach the running harness | Owner report unresolved. Source contains native Pi steering and Codex turn/steer calls; their existence is not end-to-end proof. | Phone correction reaches the exact active native session/turn once, is acknowledged by the native steering API and visibly changes the ongoing work. Test completion races, queued follow-ups, stale attempts and lost connections. |
| F07 | Pi repeatedly appends large notification blocks | Candidate replaces passive transcript snapshots/toasts with a keyed native status. Old code fails the regression; five focused test parents pass, including Pi/OMP shrinking/reordered lists and full prompt persistence. Isolated real Pi renders the status through three idle wakes with zero passive transcript entries or acknowledgements. Existing sessions not activated; native OMP rendering unexecuted. | Load and verify the corrected integration in connected harnesses. Pi and OMP: changing activity updates one native status; the next prompt still receives complete current unread/decision metadata with native-persistence acknowledgement. Verify exact selected receiver delivery separately. |
| F08 | Read or completed activity appears again in harness notices | Owner screenshots include repeated answered/running records. State labels alone do not prove effective read status; exact shared-read mismatch remains to be checked. | Read on phone/browser/desktop clears the corresponding hook notice across linked devices; preserve deliberate unread generations, newer unseen items and unresolved decisions. |
| F09 | Passing tests were treated as proof of acceptable performance | Existing runners can pass below 2,000ms feedback, ignore 200ms smoothness failures and use synthetic responses. Reviewed validator guards now pass; complete rendered performance execution is absent. | Incomplete, skipped, synthetic, stale, slow or mismatched evidence fails qualification; every required real interaction has inspectable timing and outcome evidence. |
| F10 | Android loading and first Actions interaction remain slow or invisible | Earlier roughly 13-second phone load and API35 first-menu stall remain unqualified. No current physical-phone tests. | Current candidate on supported Android targets: cold/warm opening, first/repeated Actions, refresh and navigation, with trusted input and displayed-result timings. |
| F11 | Screenshots can capture unfinished transitions while assertions pass | Owned diagnostic's initial dialog and final Review captures show transitional content. Original captures retained. | Verify the intended screen has visibly settled; include transitions in completion timing instead of disabling them for measurement. |
| F12 | Connected harnesses can keep old copied hooks without a clear refresh notice | Runtime source and loaded-session revision are distinct; automatic revision/refresh notice remains unimplemented. | Update hook files, detect an older loaded integration, give the correct native refresh action and verify new-session activation without closing the user's sessions. |
| F13 | Agent/device labels disagree in the request card | Combined history regression still shows an existing Laptop/Zenbook label mismatch. Not repaired by the copy candidate. | Original signed/admitted identity and host labels agree across header, card and action target; never infer a historical agent from today's default. |

### Review unread and optional Drive export candidate — October 27 (MEL-701/MEL-702)

Unreleased candidate reuses the already inspected Telegram Web A
[`f67a408` local-state/background reconciliation flow](https://github.com/Ajaxy/telegram-tt/blob/f67a40879a7d78c2683ec5a296cf55bc22417d56/src/global/actions/api/reactions.ts#L234-L272)
through the existing Store. Review retains its workspace's last confirmed list,
including an empty result, while refreshing. A fresh exact message view prunes
confirmed read rows; sequence guards prevent an older unread response restoring
them. Author, physical/logical identity, topic and newer unread generations stay
bound. Saved agent history is labelled without creating a current agent binding;
empty decision copy now says “No decisions waiting.”

Focused actual-Store/React tests cover confirmed reads, wrong authors, newer
unread, late replies, navigation, duplicate rows and workspace/scope isolation.
Owned fictional Chromium checks at 1280×850 and 390×850 cover retained nonempty
and empty Review, repeated content pushes, failures/retry and exact history
routing. Navigation feedback measured 79/86 ms (desktop/narrow) in the final timing run;
actual Store acknowledgement → fresh view → return measured 40/47 ms with the
unread endpoint held indefinitely. Native omitted-false unread JSON is covered. Screenshots of history, failure/retry, empty state,
Drive export and its confirmation were inspected at both widths.

Drive readable-copy export checks the existing provider status, sharing in-flight
checks per conversation/revision. Disabled or unavailable Drive cannot open its
confirmation. A background status check retains a usable confirmation; actual
disable closes it and reenabling does not reopen it. Rendered checks execute
those transitions. This changes no encrypted relay attachment backing store,
workspace setting, Google consent or provider enforcement.

The backend bulk message query now carries the selected physical copy's stored
human scope, removing the subsequent per-message query. Focused cases preserve
inbox, outbox, own-device history, job/counterparty copy selection, empty scope,
and selected-versus-discarded malformed scope behavior. Readonly baseline provider measurements were 1.509 s cold and 34 ms warm.
The N+1 candidate speedup and owned normal/10× backend benchmark were not
measured. Initial cold backend loading is not qualified under one second;
MEL-701 remains open for that performance work. No installed application update,
native platform qualification or release is claimed.

### Dedicated unread projection — October 28 (MEL-701)

The cold unread endpoint now skips complete overview cards, people and decisions,
and no longer waits for the overview mutex. It retains the existing canonical
message, topic, author and effective-read projections; a conservative conversation
prefilter includes selected-history excerpts and deliberate unread marks. Both
paths share row conversion and one revision-guarded unread index. An older
overview cannot replace a newer unread snapshot. This is an AgentNet query/lock
adaptation of the retained local-state/background-refresh flow cited above,
without a new read policy, public API, schema or messenger architecture.

The blocked-overview regression fails on `53c5da19` and passes on this candidate:
holding complete overview work blocked cannot delay Review's exact unread rows.
Cold-vs-full projection parity covers exact identities, direction, previews,
archived topics and deliberate unread of sent turns. The excerpt prefilter has
its own regression. Focused UI race checks (six parents, 189.834s), client read
generation/candidate race checks (five parents, 57.337s), and client/UI vet pass.

Owned real Go/SQLite fixtures use two people, one chat and one device thread,
with two unread messages and 500/5,000 already-read history rows. Candidate
cold/warm/read-return/new-unread timings were 32/2/15/38ms and 227/6/107/239ms.
The corresponding old-source cold timings were 34/200ms: this lean fixture does
not establish a cold speedup. A separate read-only projection of the owner's
local database, with no daemon startup, network calls or writes, returned the
same 18 rows in 1.208s cold/29ms warm before and 461ms cold/34ms warm after.
The owner's reported 40-second installed-app delay remains unreproduced.

The actual Store/React Chromium retained-list, confirmed-read return,
empty-refresh, stale-push, failure/retry, exact-history and Drive transitions
pass again at 1280 and 390 pixels. The first attempt could not load a missing
temporary Playwright installation; rerunning with the existing skin checkout's
installed tooling passes. No installed-client activation, complete platform
matrix or publication is claimed. Those remain integrated release verification.

### Secondary topic continuation — October 28 (MEL-583)

The existing whole-topic continuation opens from the conversation header's
More menu. Ordinary chat views have no dedicated continuation action row.
Existing eligibility, exact selected-topic scope, reviewed destination/audience,
partial-queue recovery and private source-location hint remain unchanged.
This placement reuses the existing Base UI overflow menu and transfer sheet;
it changes no messenger state, disclosure or execution contract.

The bundled Comic regression passes all six DM/group/agent-topic cases at
1280 and 390 pixels. It asserts the absence of a standalone button, exact source
and topic in preview, recipient and quotation paging, explicit confirmation,
lost-response reopen/resume, exactly two queued parts and destination/source
navigation. Twelve menu-to-visible-dialog samples measured 55–90ms. Source,
menu and review screenshots were inspected. Matching overlay skins and native
platform qualification remain part of integrated release checks.

### File drops into existing drafts — October 28 (MEL-708)

Comic and the Classic/Zoom/Holonet composers accept browser-owned files from
either FileList or file-kind DataTransfer items, instead of requiring only a
particular advertised type. Zoom's visible write dialog now uses that same
path; previously only its hidden composer handled drops. File drops are canceled
before checking whether attachment is currently allowed, so a refused or empty
file transfer cannot fall through into textarea text insertion. File-URL-only
drops show an explicit unreadable-drop error; they never authorize native path
reads. Ordinary text and web links keep their normal handling. The existing
chosen/pasted-file draft, staging, explicit-send and encryption paths are reused.

Actual bundled skin regressions pass eight cases at 1280/390 pixels: multiple
files plus companion pathname text, item-only files without Files/FileList,
removal, draft/file preservation across navigation, empty/unreadable drops,
ordinary text/web links, oversize selection and a synchronized disable/reenable.
Drops cause zero staging/send calls. Only explicit Send hands over the exact
selected names, lengths and bytes; its backend acknowledgement stays held.
Comic and Zoom draft screenshots were inspected; the retained page-logic suite
also passes. The collection carries the same regression for its three standalone
skins. These are controlled browser File events, not native OS drag evidence.

The initial browser check did not qualify the owner's Linux file-manager
route. A subsequent isolated Xvfb/GTK drag into the real published v0.9.7
shell with candidate UI reproduced it: WebKit supplied URI/string types with
an empty FileList, and the pathname entered the existing draft. That shell's
native source was unchanged through candidate 47f59d4b. Only owned test
processes and a fresh display were used; no owner's session was touched.

The Linux shell now uses Tauri 2.12.1's existing native OS-drop event. Its
exact locked crate source was inspected. OS-selected files create short-lived,
single-use, exact-page grants. JavaScript receives basenames and opaque IDs;
there is no path-read command. Reads run off the UI thread and accept bounded,
nonempty regular files only, refusing final symlinks. No dependency was added.
Windows/macOS retain browser drops. Host.onFileDrop is optional for skins.

Sixteen rendered browser/native-grant cases pass across Comic, Classic, Zoom
and Holonet at 1280/390 pixels (14.46s), plus the native bridge test (0.06s).
Named pending files appear before held reads finish. Tests retain later text
edits, remove a file during reading, navigate away/back, refuse a failed read,
remove the failed file, and send only exact remaining bytes on explicit Send.
Leaving views cannot claim a new native drop.

The actual OS regression caught the first native candidate's wrong event hook.
Locked tauri-runtime-wry 2.12.1 routes WindowContent drops as synthesized window
events; webview events apply to child views. Candidate c5136a68 uses the window
event. Linux build40727061851 passes all 34 Rust tests, including the three
file-grant/authority/read-boundary tests, plus real AppImage replacement.
The same isolated GTK drag now attaches the named 34-byte fictional file,
retains trusted typed text, inserts no path and makes zero staging/send calls.
Only trusted explicit Send stages byte-for-byte original content and issues
one send request. The response remains deliberately held: the visible pending
message is not delivery evidence. Attached/pending screenshots were inspected;
all owned children stopped and no owner's desktop session was accessed.

### Integrated verification repairs — October 28 (MEL-642)

The prior `53c5da19` run `40491847717` failed six checks. Its client race
alarm exhausted the aggregate 600-second package budget after 70 completed
parents; the named next test had just started. Three measured fixture moves
rebalance the existing 18 partitions without dropping any of 1,479 current
parents or changing the 600-second bound. Projected parent-time totals are
estimates, with skipped/unknown costs; they are not a completed suite.

The Windows Antigravity fixture read its concurrently appended JSON log before
a complete record existed. It now waits for newline-terminated records and
still rejects complete malformed JSON; six parser regressions and cancellation
pass under the Linux race detector. The artificial 400ms heartbeat lease test
uses the adjacent test's synctest setup, retaining 250 messages, ping/order
assertions and the slow reader; both heartbeat race parents pass. Native
Windows confirmation remains outstanding.

Group-control feedback now records visible-state frame opportunities directly
from the trusted input event, independently of later driver round trips. The
existing 500ms event-to-feedback assertion stays; local samples are 17–30ms.
The reaction handoff test waits for its required pending samples before
confirming the held write and samples after confirmation, recording actual
frame gaps. It retains the 600ms held write, chip-presence and 500ms local
feedback assertions; local pending feedback measured 5–13ms. Both rendered
parents pass locally. These repairs are not native macOS qualification.

The Windows reviewed-group organization timeout is still unexplained. Its
unchanged 10-second context now logs operation phase and remaining budget
without message content. The local run completed its three sends and preview
in 248ms, with 9.75s left before apply, then finished at 363ms. This does not
reproduce the Windows timeout and is not a repair claim. Full CI, mixed-version,
native platform and exact-pin skin gates remain required before publication.


### Integrated candidate follow-up — October 28 (MEL-642)

The invitation fixture's simulated old reader competed with a live phone's
capability publisher. A controlled publication reproduced the exact assertion;
the fixture now joins that phone after positive sync checks, before static
reader-version cases. Existing authority assertions remain. The unread fixture
also joins independent outbox senders with Close, then reopens the same enrolled
database before static scope measurements. No scope guard, retry count or
permission changes. Focused unread race checks pass in 114.837s; the original
90-second diagnostic budget was insufficient. The original Windows scope-change
actor is not proven. Windows40725933236 passes three focused repetitions.

Android40725946362 passes seven affected/previously missing workloads, 270 actions,
with zero feedback/presentation failures. Upgrade preserves identity, 200 messages,
origin and drafts; notification and denied-permission boundaries pass. The native
Teams result is 224,388 Parcel bytes, below its transport limit. The earlier lost
terminal result remains unexplained. Together with unchanged successful workloads
from40715517833 this covers all seventeen workload families, with compose repeated.
It does not establish complete every-control coverage or physical-phone behavior.

Mac40727076713 passes three repetitions of affected popup, file-drop, unread and
invitation regressions. Original0d popup500ms failure remains unexplained; its
failure-only input/geometry diagnostics retain the same timing bound and frozen
frames. Local vet and real mixed-version against v0.9.7 pass (70.03s). Windows
installer packaging retry follows a pinned NSIS download connection reset after
successful Rust compilation; no source or timeout workaround was introduced.

These are candidate verification records, not publication or installed-client
activation. Final gallery qualification and the exhaustive interaction inventory
remain separate acceptance requirements. No complete control/platform/history
matrix is claimed.


### Frozen batch qualification checkpoint — October 28

Product candidate is `f23d04169b5ce6e855cdd053441fbd723c9f39be`, paired with
`agentnet-skins` commit `e0a3a92f8ef2dbebf0204a42525af5dc1d4f89bd`.
Later core documentation does not change that frozen product or gallery pin.
Publication disposition appears above; installed-client activation is separate.

The real Linux file drop measured 31ms from OS mouse release to the named
visible attachment, enforcing under1000ms. Conditions: native c5136a68 shell,
current Comic, GTK3.24.52/WebKit2.54.1, fresh1440x900 Xvfb display,1200x800 window,
normal animation and the full gallery suite running concurrently. A timestamp
immediately before trusted mouseup and a MutationObserver/frame visibility check
measured local feedback; draft remained intact and upload/send counts were zero.
Explicit Send preserved exact34bytes and one request, held pending deliberately.
All owned processes stopped; no owner's display/session was used.

File-drop counterpart inspection reused Telegram Web A revision
`f67a40879a7d78c2683ec5a296cf55bc22417d56`:
[DropArea.handleFilesDrop](https://github.com/Ajaxy/telegram-tt/blob/f67a40879a7d78c2683ec5a296cf55bc22417d56/src/components/middle/composer/DropArea.tsx)
selects FileList/item files for the composer;
[useAttachmentModal](https://github.com/Ajaxy/telegram-tt/blob/f67a40879a7d78c2683ec5a296cf55bc22417d56/src/components/middle/composer/hooks/useAttachmentModal.ts)
retains uniquely identified preparing items and ignores removed-item completions;
[Composer.canSendAttachments](https://github.com/Ajaxy/telegram-tt/blob/f67a40879a7d78c2683ec5a296cf55bc22417d56/src/components/common/Composer.tsx)
separates preparation from explicit Send. AgentNet adapts that flow through its
existing draft, attachment and staging components. The bounded native grant is
required only because the actual Linux WebKit drop supplied no File objects;
no Telegram dependency, new transport or background service was introduced.

Gallery qualification exposed a separate focus bug: background reminder repaint
removed the focused control, so Zoom Escape reached the page body. All three
standalone reminder renderers preserve the same row's owned focus and leave
unrelated focus alone. The regression fails before the repair and passes after
at both widths; real Zoom trusted Escape/Write/send/A-B-A also passes without
forced test focus. No reminder generation or native permission changes.

The preceding exact-pin npm run passes320 source/browser checks with zero skips and
36 applicable runtime groups, then fails Zoom touch restoration: the saved device
conversation remained at Loading after reload. A fresh focused Zoom-touch run
passes all28 taps, unchanged15s reload assertion, exact root/write checks and
zero page errors. Redacted request diagnostics remain; original transient cause
is unproven. This is retained plus targeted evidence for37 applicable runtime
groups, not a claim that the original full command exited successfully. Five
inapplicable entries are excluded, not passes. Previews remain byte-unchanged.

Full0d run40724329375 completes all18 client race partitions, remaining/UI race,
six Windows client partitions and native packages. Its original Mac popup and
Windows installer failures remain visible; focused40727076713 and40728289265 pass.
No timeout or assertion was weakened. The complete control/platform/history
inventory remains incomplete. The later explicit release authorization and
final passing gallery gate are recorded in the current disposition above.

### Paste of WPS Office cells in the desktop app — November 26 (v0.11.12)

Report: copying SKU cells in WPS Office (Linux) and pressing Ctrl+V in the
desktop app pasted nothing; pasting through Google Sheets first worked.
Evidence: the clipboard (read with `wl-paste --list-types` after a WPS copy)
holds `text/plain` (CRLF lines), `text/html` (an Excel-style table) and
`image/bmp`. In the app nothing appeared, so the web event carried neither
text nor a file and the native picture read found none (BMP). The WebKitGTK
event itself could not be probed here (headless WebKitGTK aborted without a
GL context); that part is inferred from the observed outcome.
Fix: a paste whose event has no text and no file reads the native clipboard
text first (`host.clipboardText`, `agentnet_clipboard_text`, same origin
check as the picture read) and inserts it; only when there is none is the
picture read, so a screenshot still attaches. Browser text keeps the earlier
order (a browser image copy still attaches). Local feedback is the inserted
text, immediately after the one native read. The native text read answers
once per trusted paste event within 2 s (a script's synthetic paste gets
`null`), and the native command requires a per-run key held only in the
shell's own script, so a direct call from page code is refused; code that
rewrites the page's native bridge is outside that. A text read that fails
(too long, or text the clipboard could not convert) shows a notice and
attaches no picture instead. The text goes where the person pasted: an edit
made while the read is pending cancels it with "The text changed while
pasting. Paste again." instead of replacing other text. A box that takes no files still
recovers the text and reads no picture. One trailing row end is dropped,
other line breaks kept. Checks:
`internal/ui/testdata/picture_crop_paste_check.mjs` (WPS case, plain paste,
screenshot, browser image copy, too-long text, no-file box, trailing line
breaks), the rendered `picture_rendered_check.cjs` (WPS paste with no
picture read; an edit during a pending paste keeps the newer text and shows
the notice), agentnet-skins `tests/paste-native-text.test.mjs` (Classic,
Holonet, Zoom) and the desktop `clipboard_text_replies` and
`clipboard_only_from_current_main_page` origin test. Outstanding: a rendered
paste in the installed app with real WPS cells.

### Plain-text paste of Excel cells — October 29 (MEL-714)

Cause, from source: with no browser clipboard file, the desktop shell's
`clipboardImage` is read first and a picture wins over text
(`internal/ui/static/pictures.mjs`). Excel puts the cells on the clipboard as
text and as a picture, so both Ctrl+V and Ctrl+Shift+V attached
`pasted-picture.png` (`desktop/src-tauri/src/clipboard.js`). Picture-first stays
for Ctrl+V: a browser image copy also carries its URL as text and must still
attach the picture (existing check). Ctrl/Cmd+Shift+V, the platform
paste-as-plain-text shortcut, now marks the next paste as plain; with text on
the clipboard nothing is read or attached and the browser's own plain-text
paste inserts it (tabs and line breaks kept). A picture with no text still
attaches. No new paste path, permission or dependency; skins may pass the new
optional `plain` option to `pastePictures`.

Executed: `picture_crop_paste_check.mjs` (26 checks: plain paste with a
clipboard file and with a native picture inserts no file and reads nothing;
picture-only plain paste still attaches) and `composer_shortcut_check.mjs`
against the actual composer key handler (Ctrl/Cmd+Shift+V on Latin and
Cyrillic layouts marks plain; Ctrl+V, AltGr and other keys clear it). Not
executed: the opt-in rendered Playwright composer run, a real Windows desktop
paste from Excel, and agentnet-skins composers. Slack/Telegram were not
compared live; Ctrl+Shift+V as plain-text paste is the Chromium/WebView2 default.

Follow-up, same day (owner: "we'd prefer a table if it's a table"; Slack also
attaches a picture unless Ctrl+Shift+V). Counterpart reused: GitHub's composer
(`github/paste-markdown`, `src/paste-markdown-table.ts` on main, read October
29) converts a pasted HTML table to a Markdown table, first row as header,
`|` escaped and line breaks as spaces, and skips that for plain-text paste.
`pasteTable` does the same when the clipboard holds an HTML table (Excel always
adds one), reading the rows from the tab-separated text with Excel quoting, and
runs before any picture or file. Adaptation: one column or one cell stays plain
lines rather than a one-column table; it applies also where files are not
allowed. Ctrl+Shift+V still inserts the raw text. Executed: 35 paste checks
(table with quoted multi-line cell, quote and pipe; one column; plain paste;
browser image copy is not a table), the same Markdown lexer the chat uses parses
the output as that table, and `go test ./internal/ui` passes. Not executed: a
rendered paste run and a real Windows paste from Excel.

### Invitations return before recipient delivery — October 30

Guest and agent invitations from the app waited for every recipient copy: a
group visitor invitation delivered about a dozen copies in sequence before its
response (71 sequential Hub requests, traced). Reused counterpart: this
repository's own queued send (`client.WithQueuedSend`), already used by the
app's dismissal, chat sends and proposal confirmations, with the blocked-Hub
pattern of `TestLiveHumanEndCommitsBeforeDelivery`. Invitations now return
once every copy is stored and show the stored invitation; the daemon delivers
and the existing pending/needs-update states report delivery truthfully.
Adaptation: one invitation stores several control sends (invite, scope,
consent), so each takes its own send identity. CLI invitations keep immediate
delivery and receipts.

Executed: `TestLiveGuestInviteCommitsBeforeDelivery` (group guest invitation
through the HTTP handler while the Hub holds the inviter's message posts: the
response arrives while delivery is still held, with the invitation stored and
shown as invited with no sending allowed; after release the guest holds it;
fails on the old code; three `-race` passes) and
`TestRoomGroupQueuedVisitorInviteStoresEachEvent`. Its bound is a generous
correctness bound under `-race`, not a latency measurement. Not executed: a rendered
browser timing of the invite sheets, the agent invitation through its HTTP
handler (its client path is the same `inviteParticipation` and is covered at
client level), and native platforms.

### MEL-736 Option A: recovered person and continued chat — November 2

Inventory additions (existing controls, new continuity state):

| Entry | Interaction/state | Executed rendered evidence |
|---|---|---|
| `mel736-one.directory` | One current person / one DM row; open the continued chat | `TestMEL736OneRendered`: canonical Comic at 1280×900 and 390×900; one Bohdan row. Resolver correctness is separately exercised against the signed real Hub in Go and browser tests. |
| `mel736-one.open` | Cold and warm continued chat; old history beside current-device messages | Same rendered test, 10 and 100 retained messages, each width; current chat content stays usable after returning from Chats/Outbox. |
| `mel736-one.send` | Send from the continued view; immediate pending row, explicit failure and restored draft | Same rendered test: backend held 1500 ms then HTTP 503; concurrent synchronized arrival after 100 ms; pending is not delivery success. |
| `mel736-one.notice` | Small durable “Bohdan signed in again” event | Same rendered test: exactly one notice before/after concurrent arrival and failed send; no action/native permission on the event. Durability/duplicate/second-recovery behavior is separately tested in both engines. |

Measured from the actual input event to visible feedback (milliseconds):

| History | Width | Cold open / notice | Warm open | Pending send | Explicit failure result |
|---|---:|---:|---:|---:|---:|
| 10 | 1280 | 424.6 | 21.0 | 92.4 | 2120.4 |
| 10 | 390 | 547.5 | 96.0 | 83.1 | 2058.2 |
| 100 (10×) | 1280 | 326.0 | 32.7 | 118.1 | 1919.4 |
| 100 (10×) | 390 | 546.2 | 189.1 | 93.0 | 1821.6 |

Executed command:

```
AGENTNET_PLAYWRIGHT=/tmp/agr/pw/node_modules/playwright AGENTNET_CHROMIUM=/usr/bin/chromium TMPDIR=/tmp/agr AGENTNET_SCREENSHOTS=/tmp/agr/mel736-one-shots go test ./internal/ui -run '^TestMEL736OneRendered$' -count=1 -json
```

One parent test and both history subtests passed. All four final screenshots
were inspected: notice, retained timeline, current-device message, concurrent
arrival, explicit failure and restored draft were visible. Screenshots/logs
remain temporary outside the repository. This is the production renderer over
an inert loopback presentation fixture, not a live Google-account or physical
phone test. Real signed/encrypted routing, automatic discovery, group admission
and restart use `TestMEL736OneBrowserParity/hub`, the Go client regressions and
`TestMEL736OneRealBinaries`; they are not inferred from this fixture.

No request-recovery, approve/deny or Start again control is added by Option A;
that Phase 1 branch is parked. Alternate installed skins, native OS/device
interaction timing and arbitrary host CPU saturation are not qualified here.
Existing local `TestComicSetupParityRendered` still fails at
`comic_setup_parity_check.cjs:164:62`, waiting for the `Your agent` button, with
Playwright 1.63 and `/usr/bin/chromium`. The same failure was reproduced on
pre-change source; CI 41466686316 on `cfa66090` passed UI race partitions.
Neither this baseline failure nor any race timeout counts as a pass. Full
release/platform/skins qualification remains a separate gate before release.

Final focused race rerun, after all broad shards completed:

```
AGENTNET_PLAYWRIGHT=/tmp/agr/pw/node_modules/playwright AGENTNET_CHROMIUM=/usr/bin/chromium TMPDIR=/tmp/agr AGENTNET_SCREENSHOTS=/tmp/agr/mel736-one-race-shots go test -race ./internal/ui -run '^TestMEL736OneRendered$' -count=1 -timeout 600s -json
```

One parent and both history subtests passed, zero fail/skip. All four race-run
screenshots were also inspected (same notice/history/failure/draft states).

| History | Width | Cold open / notice | Warm open | Pending send | Explicit failure result |
|---|---:|---:|---:|---:|---:|
| 10 | 1280 | 524.5 | 170.2 | 92.7 | 2007.5 |
| 10 | 390 | 261.5 | 91.2 | 46.2 | 1913.1 |
| 100 | 1280 | 264.1 | 15.0 | 60.2 | 1961.0 |
| 100 | 390 | 205.3 | 70.6 | 30.4 | 1849.8 |

An earlier run under concurrent heavy race jobs failed at 1062 ms cold
feedback. The passing tables qualify the stated local scenarios, not arbitrary
CPU saturation; the broad race matrix remains failing/incomplete. No release
qualification is claimed.

### Agent labels name owner, agent and device — November 9

Owner report, 2026-11-09: two agents of one person both showed as "Your Pi",
so "@Your Pi, can't you see @Your Pi's messages?" was ambiguous. Every agent
label in a conversation (mention chips, request "To …", headers, picker
candidates) now reads whose agent, which agent and its device, "Your Pi ·
Linux laptop" (`agentLabel`, `participants`); an unnamed agent keeps its
existing "… agent history on Device". Older request texts typed as "@Your Pi"
still become the agent's chip (`askChip` also matches the device-less name).
Display only: routing still goes by the exact participation ID, and no
control, action or state is added or removed, so local-feedback timing is
unchanged.

Counterpart reused: Slack's and Telegram's mention entity shows the display
name the directory resolves for the exact ID, not the typed text; the existing
Comic mention renderer already resolves by ID and only its label changes.

Rendered evidence (Comic, 1280 and 390 px), multi-agent fixture with two
agents of one host, chips must carry ` · Device`:

```
AGENTNET_PLAYWRIGHT=<playwright-core> AGENTNET_SCREENSHOTS=<dir> AGENTNET_TEST_SKINS=comic AGENTNET_MULTI_AGENT_REGRESSION=1 node internal/ui/testdata/group_guest_controls_rendered.cjs
```

Passes with the rebuilt skin; with the previous `entry.mjs` it fails as
reported: `["@Brin’s Analyst","@Brin’s Analyst"]`. Other installed skins
(agentnet-skins) are not run here; they rebuild from Comic source at the
release skins gate.

### An agent's tag of another agent is a request — November 9

Owner, 2026-11-09: "make sure agents can tag each other and delegate tasks,
cooperate and communicate without me passing over every message." When an
agent's reply carries the exact mention of another agent present in its chat
(`[@…](agentnet:agent/PID)`, from the run's "Who is here" list), that reply
goes to the tagged agent as the tagging agent's own request, and the tagging
run waits (the MEL-540 helper wait) and runs again with the answer before it
answers its requester (`agenttags.go`). Everyone in the chat sees the
handoff and the answer as ordinary agent turns. It is a task for the
requester's own agents when the requester may task this agent (the room-ask
chain rule); otherwise it is a question. Another person's agent runs only
under its host's own question or task grant, or a one-time accept. An agent
already in the request's tree of asks (upstream, or asked downstream by tag or
`room ask`, whose relayed answers carry its mention) is never asked again from it, and a
rerun's repeated tag is the same ask, so two agents tagging each other stop
after one exchange. There are no count or nesting limits (ROOM_V1 §4.3). No
control is added. The only new visible state is the existing "waiting for
other agents" request state.

Counterpart reused:
- Telegram keeps bots from seeing other bots' messages unless a bot opts in
  to Bot-to-Bot Communication Mode, to prevent loops
  (core.telegram.org/bots/faq, core.telegram.org/api/bots/bot-to-bot,
  checked 2026-11-09).
- Slack delivers `app_mention` to the mentioned app in conversations it is
  in. Integrations filter bot-authored events to avoid loops
  (api.slack.com/events/app_mention). Whether bot-to-bot mentions are
  delivered was not confirmed from Slack's own docs.

AgentNet takes the explicit-mention trigger and puts the loop guard in the
platform, not in each agent.

Evidence (real binaries, stand-in agents, the owner's laptop and linked phone
plus another person in a DM):

```
go test ./itest -run TestCLIAgentsTagEachOther
go test ./internal/client -run 'TestOwnAgentTagHandsTaskToOwnAgent|TestAgentTagsNeverLoop|TestForeignAgentTagWaitsForItsHost|TestGroupAgentTagAsksTaggedAgent|^TestRoomBusyAncestorCallback$'
```

The itest fails ("timed out waiting for the lead's report") with the routing
hook disabled. No browser check: the browser shows these as existing agent
request and answer turns. Not run: rendered skins with such an exchange.

## MEL-775 — reopened chat lands mid-history (November 12, 2026)

Cause: a reopened chat first shows its cached copy while the fresh copy
loads. With no read visit yet, `Timeline` skipped entry placement, so the
cached copy stayed at scroll position 0: "Earlier messages" and the oldest
mounted day in view. Placement happened only when the fresh copy arrived.

Counterpart reused from MEL-742 (Telegram Desktop a8de5f9,
history_widget.cpp:8520–8533): history opens from local data at the unread
bar, else at the end, without waiting for the server. AgentNet now places the
cached copy the same way: the cached first unread (same `canMarkUnread` rule
as the read visit) gets the "Unread messages" divider at the top; else the
latest message. The read visit's own first unread replaces it on arrival.
Read reporting is unchanged: rows are still marked read only within a visit.

| Inventory | Intended local feedback | Completion/recovery | Executed evidence |
|---|---|---|---|
| MEL-775 reopen cached chat, read / 5 unread / tall unread / 40 unread | cached copy at divider or latest within one frame of showing (~0.4 s incl. 300 ms settle) | fresh copy keeps or moves to the visit's divider | `TestChatEntryCachedRendered` (Chromium) and the same script in WebKit (Playwright 1.63 container), 1440×900 and 390×900; fails on the previous code (`scrollTop` 0, "Earlier messages" in view) |

Not run: the Linux desktop app's own WebKitGTK build, Android WebView, and
image attachments with real file loads (the image-resize anchor path is the
existing `TestReadScrollRendered` check).

## MEL-773 status popup dismissal and composer access (November 24, 2026)

Telegram Web A source inspected at `f67a40879a7d78c2683ec5a296cf55bc22417d56`.
The portal begins at the top of the viewport, with the first toast offset
below the header and later toasts stacked below it. `Notification` supports
local dismissal, a separate action button and expiration. The keyboard handler
tries the newest Escape registration first. Comic uses the same placement and
dismissal flow, with named close buttons and pointer input limited to actual
controls. Comic reuses its mounted Escape handler and gives the focused popup
precedence within the stack. Editable controls, sheets, menus, open chat panels
and message selection keep their existing keyboard handling.
[Portal and placement](https://github.com/Ajaxy/telegram-tt/blob/f67a40879a7d78c2683ec5a296cf55bc22417d56/src/styles/index.scss#L141-L149)
[Notification layout](https://github.com/Ajaxy/telegram-tt/blob/f67a40879a7d78c2683ec5a296cf55bc22417d56/src/components/ui/Notification.scss)
[Dismissal and actions](https://github.com/Ajaxy/telegram-tt/blob/f67a40879a7d78c2683ec5a296cf55bc22417d56/src/components/ui/Notification.tsx)
[Escape order](https://github.com/Ajaxy/telegram-tt/blob/f67a40879a7d78c2683ec5a296cf55bc22417d56/src/util/captureKeyboardListeners.ts#L73-L95)

| Control or state | Rendered evidence in `TestComicStatusPopupsRendered` |
|---|---|
| Dismiss status on a confirmation or error | Click and tap remove the selected popup. The failed edit stays in the original conversation with its original text and Edit again. Retry uses the same edit payload and confirms after the synthetic server releases it. |
| Dismiss working status | Click and tap clear it during a held write and DM sync. Saving edit stays visible. The linked-device edit renders when sync resumes and the notice stays dismissed. A later write can show Working again. |
| Dismiss on an opening or failed notification | Click and tap clear both states. The held DM response leaves the dismissed popup cleared. |
| Try again on a failed notification | Click and tap show Opening while the read is held. The returned missing result shows Try again again. `TestComicNotificationLandingRendered` covers later catch-up to the exact message. |
| Escape | Composer mention picker, foreground sheet and message selection keep their own Escape actions. With focus outside editable controls, Escape dismisses one status at a time. Tested on notification, Working and ordinary toast states. Existing Back and panel Escape are covered by `TestNavigationKeysRendered`. |
| Composer focus, typing and mention button | Each popup state stays above the composer and below the topic controls in the tested layouts. Popup text is click-through. Real clicks and taps focus the field, typing updates the same draft, and the mention picker opens with an error visible. |

The comparison used the bundled Comic UI in local Chromium 155, with a cold
notification entry followed by warm interactions. Each viewport and history
case ran in its own browser context, in series. The test starts its clock
before Playwright dispatch and observes the rendered change plus two animation
frames. Reports include browser automation time and the 600 ms Working timer.
On base `aa58315f`, the error toast intercepted a real composer click at 1440 px
with both 100 and 1,000 messages. At 390 px the measured center taps fell clear.
At both widths the base error had no dismiss button and survived Escape. Base
edit pending took 93–124 ms and Working appeared in 693–737 ms.

Candidate coverage is local Chromium with 1440×900 mouse and 390×844 touch
emulation, at 100 and 1,000 retained messages. In the Go test run, close buttons
took 56–106 ms, Escape 26–40 ms, composer focus 46–103 ms and typing 31–49 ms.
The mention picker opened in 80–98 ms and notification Retry showed Opening in
77–97 ms. Edit pending took 94–130 ms, edit retry pending 93–138 ms, and Working
appeared in 710–730 ms. The retried edit was confirmed in 1,238–1,285 ms with
its server response deliberately held for at least 1,150 ms. Every local
measurement was below 1,100 ms. These were serial fixture runs on a shared host.
The Escape ordering check holds the success toast's expiry so the popup and
selection are both present at keydown. It records selection and toast age at
dispatch, then checks that Escape clears the selection while leaving the toast
visible. That fixture adjustment and the navigation and notification-landing
tests passed three consecutive runs. Physical phone, native webviews and
integrated skin qualification remain open.

The v0.11.10 fixture measures Working from the actual Save click to a visible
frame in Chromium. This keeps the 600 ms product timer and the 1,100 ms bound,
while excluding Playwright dispatch and return time from this measurement. On
the Play-compliance merge candidate, Working took 646–681 ms across local
runs of the four cases. A test-only 1,300 ms timer was rejected. macOS CI is
still needed.

## MEL-811 — Full-width sent-message edits

At base `aa58315f`, a short own reply with a quote opened a 384 px bubble
and a 354 px field in a 768 px desktop message column. The width depended on
how much the text wrapped. The edit now fills the column from the first frame
on desktop and phone. It starts at three rows, grows with the text, and
scrolls at 240 px on desktop or 140 px on phone, with a 45% viewport-height
cap in short windows.

Slack opens a row-width inline editor from message actions, with Cancel and
Save Changes below. AgentNet follows that placement, uses its own composer
height limits, and keeps the bubble as the editor owner. The existing Store
handles pending edits, recovery, and confirmation.
[Slack's Edit message demo](https://slack.com/help/articles/202395258-Edit-or-delete-messages).

Telegram Desktop at `5ff61571` saves the compose draft, loads a separate
edit draft into the bottom input, and shows an edit header.
[Telegram edit flow](https://github.com/telegramdesktop/tdesktop/blob/5ff61571/Telegram/SourceFiles/history/history_widget.cpp#L10237-L10276).
[Telegram edit header](https://github.com/telegramdesktop/tdesktop/blob/5ff61571/Telegram/SourceFiles/history/history_widget.cpp#L11111-L11126).

| Control or state | Rendered acceptance in `TestLocalChangesRendered` |
|---|---|
| Edit from desktop menu / phone long-press | Short quoted reply uses the full 768 px desktop or 366 px phone column. Quote stays visible. |
| Short, wrapped, multiline, and tall edits | Starts at three rows, grows without overflow, scrolls at the cap, and shrinks when text is shortened. A 280 px viewport caps the field at 126 px. |
| Shift+Enter, Escape, Enter, Cancel and Save | Shift+Enter inserts a newline without a write. Escape restores the original text without a write. Enter shows the pending edit immediately. Save retries a retained draft. Cancel discards the failed attempt. |
| Pending, refused, confirmed and newer synced edits | Unrelated typing and navigation work during a held write. A refusal restores the stored text and keeps the attempted draft. A newer synced edit stays visible after refusal. Confirmation clears the pending state. |

Linux Chromium 155 ran all 12 source-fixture cases at 1440×900 and 390×900,
with 100 and 1,000 messages each, in Comic and with Office and Pulp overlay
source from gallery revision `47774ca4`. The upper bound to a first
presentation opportunity was 41 ms across open, reopen, Escape, Shift+Enter,
Enter and Save retry. The simulated host's confirmation took 408–517 ms from
Save with a controlled 400 ms hold. These are fixture observations. The
Comic package hash, contract mount and existing rendered message controls
passed separately. Gallery packaging for the
overlays and native WebView and phone behavior remain unverified. Classic,
Zoom and Holonet have their own resizable three-row editors and require
separate implementation and verification in the skins repository.

## Composer emoji button and Twemoji (November 20, 2026)

Owner requests: a separate emoji button (owner chose Telegram's placement:
a smiley inside the right end of the text field, out of the "+" menu),
aligned composer buttons, and the same emoji look on every device (owner
chose Twemoji; Slack's own set is Apple's and can't be shipped).

Counterpart: Telegram's composer keeps the emoji toggle inside the field's
right edge and opens the panel above it (Telegram Desktop `HistoryWidget`
`_tabbedSelectorToggle`; layout observed, source not re-inspected for this
change). Reused here: the existing frimousse picker and its popover, now
anchored to the smiley (`align="end"`) through a detached Base UI
`Popover.Trigger` handle, so a second tap closes it; the "@" button's
keep-focus tap.

- "+", "@", the field and Send now share one size and border (46 px phone,
  48 px from `lg`). Measured "+", "@", field and Send top/bottom equal, the
  smiley centred in the field, at 1280 and 360 px in Chromium (group fixture
  of `group_guest_controls_rendered.cjs`, with "@"), and "+"/field/Send in
  WebKitGTK 2.54.1 (offscreen WebView on the demo daemon; that chat has no
  "@"). Before: "+"/"@" 44 px against a 46/48 px field, "@" 2 px lower than
  "+" on desktop. At 360 px the field is 174 px wide with "@" present
  (about 110 px for text beside the smiley).
- Long placeholders stay on one line and end in "…" (they wrapped and were
  cut on phones). The mirror draws the hint: a textarea's own placeholder
  ignores `text-overflow` and was cut mid-letter in Chromium and WebKitGTK.
- One line fills the row exactly: the textarea's floor is the row height
  minus the field's own border (1.5 px on phones). The old fixed 44 px left
  the field 47 px beside 46 px buttons wherever the 1.5 px border is drawn:
  WebKitGTK, and Chromium above 1x pixel density (Chromium at 1x snaps it to
  1 px, which hid it). Measured equal tops/bottoms in Chromium at 360 px
  (1x, 2.75x), 412 px (2.625x), 1280 px (1x, 2x) and WebKitGTK at 360 and
  1280 px.
- Emoji data preloads when the field takes focus or the pointer reaches the
  smiley (it used to preload when "+" opened).
- Twemoji 15 ships as m/fonts/twemoji.woff2 (479 KB), after Onest/Rubik in
  the font stacks with an emoji-only `unicode-range`; the picker offers
  Emoji ≤ 15 (what the font draws). Chromium drops U+FE0F before shaping,
  so Twemoji's FE0F-keyed sequences (🏳️‍🌈, ❤️‍🔥, 😶‍🌫️) split in two;
  web/fonts/twemoji-patch.py adds the same 852 ligatures without FE0F.
  Rendered correctly afterwards in Chromium 155 and WebKitGTK 2.54.1
  (offscreen WebView, static page); emoji newer than 15 fall back to the
  device font, and so do ✔ ✖ ➕ ➖ ➗ ➰ ➿ (Twemoji draws them black, unreadable
  on dark). The Emoji ≤ 15 limit and font apply only when the Twemoji face is
  registered, so an overlay skin with its own document/theme sheets keeps the
  device's emoji. Picker flags still follow frimousse's own device check.

| Inventory | Intended local feedback | Completion/recovery | Executed evidence |
|---|---|---|---|
| composer smiley opens picker | picker visible on tap (`compose.emoji-open` 56–60 ms, Chromium, normal and held-write passes); keyboard stays (mousedown kept); second tap closes | pick inserts at caret, focus back to field | `TestReactionPreferencesRendered` (composer pick), `TestConversationLinksRendered` (skin contract), `TestComicGroupGuestControlsRendered`, `TestSheetImmediateRendered`, latency compose suite; tests moved from the "+" menu path |

Overlay skins (agentnet-skins, same change): Office's 44 px Send now 46/48
px, Office and Pulp load the shared Twemoji face, Pulp's field border 1 px
plus a 1 px inset outline (it was 2 px, field 50 px) and its tilted Send
stamp 48 px from `lg`. Measured "+", "@", field top/bottom equal and Send
centred for both at 1280 and 360 px in Chromium; Office also in WebKitGTK.

Not run: Android WebView and WebView2 devices, the installed Linux app's
own window. Rendered tests failing on this machine identically on unchanged
main, not diagnosed here: `TestComicReviewHistoryRendered`,
`TestComicPanelLayoutRendered`, `TestComicDraftDestinationsRendered`,
`TestComicOutboxRendered`, `TestAndroidComicRendered` (waits for "Message
saved on this phone…").

## Composer redesign: one frame, Aa formatting, schedule clock (November 25, 2026)

Approved redesign (reference mockup supplied by the parent task). The draft
spans one frame; a flat tools row sits below it: Aa ("Formatting"), the
paperclip ("Attach a file", opens the file picker directly), @, emoji, then
the schedule clock ("Schedule…", phone) and Send, plus a chevron ("More send
options": Schedule…) beside Send from `lg`. The "+" menu is gone from the
open composer: Bring in stays in the conversation header (same member
condition), files use the paperclip, Schedule uses the clock or the Send
menu. The closed (read-only) composer keeps its existing Schedule-only menu.

Counterpart: Slack's composer (closed source), as captured in the parent's
approved mockup: an "Aa" formatting toggle, file/@/emoji below the draft,
a Send button with a chevron for scheduling. No Slack documentation or app
was opened for this change, so Slack's own behavior (mobile toolbar swap,
per-device memory of the desktop toggle) is unverified. Reused, not
rebuilt: the existing `useTextFormatting` actions (`run`, `formats`, link
dialog, shortcuts, context menu), the existing schedule eligibility
(`scheduleReason`), dialogs and saved-schedule list, the existing Base UI
menu (`PlusMenu` with a different trigger), file picker, mention list and
emoji popover, and the existing send path and SendButton slot
(`{ready,busy,label}`, `data-part="send"`). AgentNet adaptations: phone Aa
replaces the tools in the same row (Send and the clock do not move) and the
touch selection "Formatting" button is not shown in the composer (the
message editor keeps it); desktop strip open by default, choice kept in
`<skin storage>.composer-formatting`; refused file and schedule tools stay
focusable (`aria-disabled`) and say why in the status line; formatting
buttons are dimmed and titled until text is selected. New stable parts:
`composer-format`, `composer-tools`, `send-menu`; `composer-field` is now the
whole frame (skin/README.md, Composer layout). A window at most 560 px tall
swaps the strip into the tools row (as on a phone) and lets the reply/files/
recipients area above the frame scroll within 24dvh, so the draft and Send
stay on screen (`TestCompactAudienceComposerRendered`, 1280 and 390 at 420
px tall, failed before this). The emoji picker's grid keeps
room for a sticky heading plus one full 44 px row (the taller composer left
a 45 px grid at 390×400 where the heading covered the row).

Office desktop density follows the owner’s annotated composer screenshot.
At 1280×800 in Chromium with a mouse, the formatting strip went from 49 to
37 px and the lower tools row from 46 to 36 px. At 390×844 with touch
emulation, Aa still swaps tools in place with 44 px targets. The draft
remains 16 px on a 24 px line. `TestOfficeDefaultWorkspaceRendered` checks both
layouts. `TestMessageFormattingRendered` also passed on Office with 40 and
400 messages, including Aa, selection, formatting and the Send menu.

Office uses quieter tool colors, a plain arrow for Send, and one composer
outline on desktop. The desktop and touch fixtures measure composited colors
inside the skin's shadow tree. Lowest sampled text ratio: 5.15:1 (selected
chat timestamp, dark). Lowest sampled icon ratio: 3.68:1 (inactive formatting,
light). The draft and placeholder also pass in both themes.

| Inventory | Intended local feedback | Completion/recovery | Executed evidence |
|---|---|---|---|
| phone Aa toggles strip | strip replaces tools in place; Send, clock and draft selection/focus unchanged (`phone Aa 320` 15 ms, `390` 16 ms) | strip Bold formats the kept selection, field stays focused (16–32 ms) | `TestMessageFormattingRendered` (320/390 touch) |
| phone formatting strip actions | all nine styles via strip buttons (menu Bold 14–15 ms) | link dialog, cancel and invalid URL as before | `TestMessageFormattingRendered` |
| desktop Aa / strip | strip above draft, open by default; close 30 ms; strip Italic 45 ms keeps selection | open/closed choice survives remount (page reload) | `TestMessageFormattingRendered` (1440) |
| desktop Send menu → Schedule… | menu visible 47–77 ms; latency `compose.plus-schedule` 20.5 ms | schedule review 11.7–19.1 ms | `TestMessageFormattingRendered`, `TestScheduleLiveRendered`, `TestComposerScheduleRendered`, latency compose (diagnostic) |
| phone clock → Schedule… | review opens directly (latency `compose.portable-schedule-open` 5.8–15.9 ms) | refused: status line reason (`phone refused clock`), draft kept, nothing staged | `TestComposerScheduleRendered` (390), `TestMessageFormattingRendered`, latency fixture (Android denial path updated, not executed here) |
| paperclip | multi-file picker opens on click; refused: `aria-disabled`, click shows "Files can’t be sent here." | drop/paste refusal unchanged | `TestFileDropRendered` |
| delayed send | pending row 27–44 ms | confirmed 1,222–1,240 ms (held 1.2 s) | `TestMessageFormattingRendered`, `TestAndroidSendPendingRendered` |

Width: draft spans the frame (field 294 px at 320, 364 at 390, 954 at
1440), no horizontal page scroll. Typography (typography skill, measured in
`TestMessageFormattingRendered`): draft text 16 px with a 24 px (1.5) line
height on phone and desktop (desktop was 15/22), textarea and mirror metrics
identical (Onest stack, 400, normal spacing); draft contrast 16.62:1,
placeholder 6.03:1, desktop Send label 16 px (was 14) and never capped in
width: idle 5.68:1, ready 15.66:1, unclipped. "Asking <agent>" wraps instead
of truncating. 640×450 (200% of 1280×900) and the WCAG 1.4.12 text-spacing
override at 1440 keep the draft, tools row and page free of overflow. The
skill's `typo-audit.mjs` cannot read Comic (shadow root, textarea value), so
it was not used; long agent/device names in the intent row, placeholders
longer than the field (kept one line with "…", owner decision of November
20), browser zoom itself and real devices were not measured. Not run: native Android/WebView2/WebKitGTK
(parent-owned native qualifier), the held-write latency pass and full
coverage gate, overlay skins (gallery work). `TestAgentChatStarterRendered`
and `TestComicDraftDestinationsRendered` fail identically on unchanged
`5d02bcb9` on this machine.

## MEL-814 — Windows notification sound (November 24, 2026)

Telegram Desktop `0e79d7a47c3e1876576e62d760d53e1f3f14c2dc` separates preview,
track gain, and saved sound selection in `RingtonesBox`, looks up cached
notification tracks for delivery, and submits a silent native toast beside
its own audio. AgentNet uses its existing notifier owner thread, one prepared
WAV per selected setting, a separate preview action and a silent native
balloon when it owns the sound. Existing installations start with Windows
default. [Ringtone settings and preview](https://github.com/telegramdesktop/tdesktop/blob/0e79d7a47c3e1876576e62d760d53e1f3f14c2dc/Telegram/SourceFiles/boxes/ringtones_box.cpp#L145-L190),
[cached tracks](https://github.com/telegramdesktop/tdesktop/blob/0e79d7a47c3e1876576e62d760d53e1f3f14c2dc/Telegram/SourceFiles/window/notifications_manager.cpp#L1117-L1142),
[native notification template](https://github.com/telegramdesktop/tdesktop/blob/0e79d7a47c3e1876576e62d760d53e1f3f14c2dc/Telegram/SourceFiles/platform/win/notifications_manager_win.cpp#L90-L105).

The Go sidecar already owns the balloon. It uses `PlaySoundW` with its
process audio session, names that session `AgentNet` through Core Audio,
and leaves the Windows mixer level independent of in-app PCM gain. A single
queued window message starts playback after the notification request. File
validation, canonicalization and gain calculation happen on settings changes
or daemon startup. AgentNet reuses its window thread and keeps one pending
sound. It starts no extra process, worker or polling loop.
[PlaySound](https://learn.microsoft.com/en-us/previous-versions/dd743680(v=vs.85)),
[process-specific session](https://learn.microsoft.com/en-us/windows/win32/coreaudio/notification-sounds-for-legacy-audio-applications),
[session label](https://learn.microsoft.com/en-us/windows/win32/api/audiopolicy/nf-audiopolicy-iaudiosessioncontrol-setdisplayname),
[balloon flags](https://learn.microsoft.com/en-us/windows/win32/api/shellapi/ns-shellapi-notifyicondataw).

Sergey chose the Telegram DND approach with sound suppressed on unknown state
when opted in. AgentNet reads the selected, effective and active automatic-rule
profiles through the same private read-only COM interface. The documented
Shell query covers quiet time, presentation and related quiet states. Windows
can change the private contract in an OS update. A failed or unrecognized state
check suppresses the AgentNet sound. Default-off notifications and direct
preview skip DND detection. Windows Focus sessions affect these sounds when
they activate Do Not Disturb. The balloon always stays under Windows control.
[Telegram's profile check](https://github.com/telegramdesktop/tdesktop/blob/0e79d7a47c3e1876576e62d760d53e1f3f14c2dc/Telegram/SourceFiles/platform/win/notifications_manager_win.cpp#L278-L347),
[Rafael Rivera's MIT-licensed interface definitions](https://github.com/telegramdesktop/tdesktop/blob/0e79d7a47c3e1876576e62d760d53e1f3f14c2dc/Telegram/SourceFiles/platform/win/windows_quiethours.idl),
[Shell states](https://learn.microsoft.com/en-us/windows/win32/api/shellapi/ne-shellapi-query_user_notification_state),
[Focus and Windows versions](https://learn.microsoft.com/en-us/windows/apps/windows-app-sdk/applifecycle/focus-session).

| Interaction or state | `TestNotificationChangesRendered` coverage |
|---|---|
| Cold and warm Notifications, message privacy | Held concurrent refresh, common controls on base and candidate. |
| Windows default, AgentNet Chime, Custom WAV | Source updates the local form immediately. The picker shows the actual name and refuses a wrong extension. |
| Volume, both DND choices | Pointer and keyboard volume, DND default off, two-way switch and saved readback. |
| Preview | Chime and the exact selected custom bytes, using the draft volume, with pending and completion feedback. No save is sent. |
| Save, failure, retry | Held write, duplicate click, concurrent sync, explicit failure with editable draft, save retry and reopen. An unrelated field and view control stay usable. |

Chromium 155 passed the four Windows-capability cases at 1440 and 390 px with
640 and 6,400 retained messages, plus six existing daemon, browser and
simulated Android cases. Common control feedback was 24.4–59.5 ms at
`aa58315f` and 29.4–75.6 ms on the candidate. Sound-specific feedback was
23.2–43.9 ms. Save confirmation arrived after 1209.6–1242.7 ms with a
deliberately held response. Screenshots at both widths were inspected.
Run `TestNotificationChangesRendered` with the existing Playwright fixture
or run its Node script directly. Set `AGENTNET_NOTIFICATION_BASE=aa58315f`
for the common-control baseline, using the same fixture and viewport sizes.

Runtime gate still open. Ruslan's reference computer is Windows 11 Home 26H2
build 26300.10075. Verify by ear there or on an authorized comparable Windows
11 desktop. Check built-in and custom playback, volume at several settings,
the AgentNet mixer label and independent Windows mixer adjustment, native
banner with exactly one sound, and the same custom sound with DND off, on,
and an automatic DND rule across both AgentNet toggle positions. Exercise
restoration after restarting the app. The rendered fixture runs Chromium on
Linux with synthetic sound and storage responses. It does not exercise WinMM,
Windows mixer presentation, the Windows picker, or the private COM contract.

## MEL-815 message formatting

Telegram Desktop `lib_ui` at `fc94d7cdba3f2b4d9a0eda028e2027dc1471283a`
provides the reviewed counterpart. `input_field.h:40–46` lists the shortcuts,
`input_field.cpp:2104–2127` lists the styles, and lines 6060–6160 add the
selected-text Formatting submenu. Comic reuses that interaction with its Base
UI menus, existing textarea selection and draft, and GFM message rendering.
The stored syntax uses `*` for italic and keeps the existing GFM meaning of
`__`. It adds `^^` for underline and `||` for hidden text. The touch path uses
the browser's selection and context event with an adjacent Formatting button
for browsers that open a native selection toolbar. [Chromium's touch context
event notes](https://issues.chromium.org/issues/41487195) describe the browser
behavior. Android WebView and physical devices require separate execution.
Full browsers can reserve some shortcuts before the page sees them. Comic
also accepts Ctrl+Alt+M, Ctrl+Alt+P and Ctrl+Alt+N for monospace, hidden text
and clear formatting. [Chrome shortcut reference](https://support.google.com/chrome/answer/157179)
and [Firefox shortcut reference](https://support.mozilla.org/en-US/kb/keyboard-shortcuts-perform-firefox-tasks-quickly).

| Control | Rendered fixture behavior |
| --- | --- |
| Composer/editor context menu | Right-click selected text. Formatting appears and opens its submenu. Shift+right-click leaves the native edit menu to the browser or WebView. |
| Touch Formatting | Selecting text in a touch viewport exposes the Formatting control. Tapping it opens the same choices. |
| Bold | Menu and Ctrl+B wrap the selection in `**`. |
| Italic | Menu and Ctrl+I wrap it in `*`. |
| Underline | Menu and Ctrl+U wrap it in `^^`. |
| Strikethrough | Menu and Ctrl+Shift+X wrap it in `~~`. |
| Monospace | Menu and Ctrl+Shift+M use a Markdown code span. |
| Quote | Menu and Ctrl+Shift+. quote the selected lines. |
| Hidden text | Menu and Ctrl+Shift+P wrap it in `||`. |
| Link | Menu and Ctrl+K open Add link. Apply writes the selected label and URL to the draft. Cancel retains the draft. |
| Clear formatting | Menu and Ctrl+Shift+N remove the selected formatting. |
| Reveal/conceal | Click or tap the body placeholder to reveal. Enter on the same control conceals it again. |
| Send and edit | Pending bubble updates before a held write. The request carries exact formatted text. |

`TestMessageFormattingRendered` runs production Comic with held Go fixture
writes and 40 or 400 retained messages. It checks runtime old Markdown,
spoiler rendering, reply and chat-list text, and selection formatting on a
1440 px desktop and a 390 px Chromium touch viewport. `TestMaskSpoilers`,
`TestSpoilerProjectionBrowser` and the native notification edit test cover
the corresponding plain-text projections. The browser service workers publish
generic notification copy. Android's native message notification reads the
Go-projected body.

The projection tests cover CRLF and require matching fence handling in Go and
JavaScript when other whitespace follows a fence. The opened body preserves
literal pipes in indented and nested code, HTML text and URL destinations. The
rendered fixture checks that the neighboring spoiler remains concealed. Compact
projections still mask conservatively where the plain-text scan identifies a
pair. [CommonMark fence rules](https://spec.commonmark.org/0.31.2/#fenced-code-blocks)

After those corrections, the four rendered Chromium cases passed with 40
and 400 retained messages. Local feedback peaked at 72 ms, and held send
and edit confirmation took 1,226–1,235 ms. A Shift+right-click event reached
the browser without cancellation. Native edit menu display and Android
long-press still require platform checks.

The parser now retains the masked result when restoring a literal changes
surrounding prose or Markdown structure. The regression covers malformed
destinations, mixed valid and malformed links, and a range crossing an
indented code block. The same four rendered cases passed on a shared host
with 275 ms peak local feedback and 1,234–1,276 ms held confirmation.

Literal restoration also checks that each token expands only its own markers.
The regression covers a spoiler crossing from HTML into a code block, a
destination with spaces and a tooltip. The prior bundle fails the cross-block
case. The corrected bundle passed all four rendered cases with 127 ms peak
local feedback and 1,233–1,310 ms held confirmation.

The combined MEL-811 and MEL-815 fixture opens a quoted edit on touch, selects
its text, applies underline from Formatting and saves through a held write.
The floating trigger covered the quote before the integration fix. With
the editor's trigger below the field, the quote and control stay visible
together. All four formatting cases passed with 62 ms peak local feedback.

Standalone Classic, Holonet and Zoom must refresh their packaged
`link-text.mjs` from `internal/ui/skins/shared/link-text.mjs` and consume its
`maskSpoilers`, `replaceSpoilers`, `formats`, `fieldSelection` and
`formatText` helpers. Wire their composer and `editInPlace`, keep concealed
contents out of the body DOM until reveal, and mask before any preview clipping,
linkification, copy, or search matching. Direct quote, action dialog, schedule,
history selection, and recovery renderers also need this projection where they
take raw message text. Office and Pulp inherit Comic from the candidate pin.
Run the collection's `AGENTNET_SOURCE=<candidate> npm test`, plus dedicated
formatting, conceal/reveal and outside-body assertions for all five packages.
Older builds and unupdated skins can display the raw delimiters and content.

### Local rendered comparison

Linux Chromium, 1440×900 desktop and 390×844 touch. Base Comic assets
came from `git archive aa58315f internal/ui/static/skins/comic`. Base and
candidate ran separately with the same Go fixture, request bodies, CPU
affinity (11–13), 1.2 s held writes and a 350 ms delayed history read. Values
measure trusted input to a frame with the expected local state. Writes were
also timed through the HTTP response.

| Retained messages and viewport | Type during sync, base / candidate | Pending send, base / candidate | Pending edit, base / candidate | Candidate formatting and reveal maximum |
| --- | ---: | ---: | ---: | ---: |
| 40, desktop | 106 / 38 ms | 112 / 74 ms | 65 / 47 ms | 102 ms |
| 40, touch | 58 / 43 ms | 106 / 74 ms | — | 97 ms |
| 400, desktop | 84 / 42 ms | 115 / 74 ms | 58 / 57 ms | 143 ms |
| 400, touch | 68 / 31 ms | 107 / 75 ms | — | 84 ms |

Held send and edit confirmations took 1,236–1,302 ms across both runs.
Base had no formatting controls. The candidate exercised all nine styles
through the desktop and touch menus, every primary shortcut and the three
browser alternatives, link cancel and invalid URL, reply masking, and exact
formatted edit retry after refusal. The delayed read returned a new row and
the current draft stayed intact. These samples measure the fixture conditions
and establish no platform-wide speed comparison.

The first render exposed missed selection events in the skin shadow root
and a root popup that treated its submenu as a sibling. The context handler
now reads the textarea directly, the touchscreen observes native selection
events, and Base UI has a registered trigger for menu ancestry. Comparison
reruns also corrected the base edit locator and checked sync response data
independently of which history rows were visible. The existing mention and
plain-paste shortcut fixture now supplies the new formatter callback.
The composer still resets its plain-paste flag for each key before running
a formatting shortcut.

Run the focused tests with the installed Go toolchain and Playwright path.

```sh
bash internal/ui/web/build.sh
mise x go@1.26.8 -- go vet ./...
mise x go@1.26.8 -- go test ./internal/client ./internal/ui ./internal/ui/static -run 'TestMaskSpoilers|TestBodyPreview|TestNativeNotificationEditedDeletedAndBoundedPreview|TestSpoilerProjectionBrowser|TestLiveCollectivePreview|TestLiveConversationEditedPreviews|TestLivePreviewTargetsExactTopicRow|TestRelayPageLoadsOnlyServedFiles|TestDaemonPageInBundle' -count=1
AGENTNET_FORMATTING_BASE="$base_comic_dir" taskset -c 11-13 mise x go@1.26.8 -- go test ./internal/ui -run '^TestMessageFormattingRendered$' -v -count=1
taskset -c 11-13 mise x go@1.26.8 -- go test ./internal/ui -run '^TestMessageFormattingRendered$' -v -count=1
```

## Browse photos in one message (November 26, 2026)

Telegram Web A's [MediaViewerSlides](https://github.com/Ajaxy/telegram-tt/blob/4566a14adb6287867f21ed6c51449292581c8653/src/components/mediaViewer/MediaViewerSlides.tsx)
uses adjacent slides, arrow keys at fit zoom, and separates swiping from
zooming and panning. AgentNet reuses its current modal and verified image
cache, limiting navigation to openable photos attached to the same message.
Download and Open in default app still address the displayed attachment.

`TestImageViewerRendered` exercised the navigation buttons, keyboard and
touch swipe at 1440 and 390 CSS px in Chromium. Switching shows the next
image title within 1100 ms, keeps the same dialog open, and preserves
original bytes, zoom, pinch, Back, Escape and exact opener focus restoration.

The same rendered fixture also sends two successive Right inputs in one
browser dispatch and checks that the third image is selected. On desktop it
holds the first image's native-open response while navigating to the second,
checks that the second image's Open control is immediately usable, then
releases the response and checks its result on the first image.

## MEL-865 — Copy image in the viewer (November 30, 2026)

[Telegram Desktop at `fe59d02d`](https://github.com/telegramdesktop/tdesktop/blob/fe59d02db2e887905de550eb8df3a013efc6db70/Telegram/SourceFiles/media/view/media_view_overlay_widget.cpp#L2385)
offers Copy when the current image is loaded and uses `copyMedia()` to put
image data on the system clipboard. Comic and Office reuse that viewer
flow and the existing device-link clipboard feedback pattern. The web
write starts during the click with an `image/png` ClipboardItem promise, as
[WebKit's Clipboard API](https://webkit.org/blog/10855/async-clipboard-api/) supports.
An existing PNG is passed through. Other decoded images are encoded to PNG
at natural size. Android extends its own foreground clipboard bridge and
staged attachment transfer to publish a PNG content URI using the
[Android clipboard framework](https://developer.android.com/develop/ui/views/touch-and-input/copy-paste).

| Control | Immediate local feedback | Confirmed / failed | Rendered check |
| --- | --- | --- | --- |
| Viewer Copy image (click or tap, Comic and Office) | Copying… while the selected image is being written; album navigation stays usable | Copied briefly after acknowledgement; an explicit error and retry after refusal; a late result stays with the original image | `TestImageViewerCopyRendered` |

The normal-history Chromium fixture passed for Comic and Office at 1440 px
and 390 px. Held writes showed Copying in 45–107 ms. Successful original-PNG
writes confirmed in 140–833 ms. Clipboard readback verified natural-size
pixels for the original PNG and for a JPEG converted to PNG on retry.
The Android debug build and unit tests passed. The web bridge staging and
cancellation test used a simulated native reply. Native cross-app paste on
Android, Linux WebKitGTK and Windows WebView2 remains unverified.

## MEL-828 — Antigravity in Connect an agent (November 26, 2026)

Sergey reported that agy was missing from his available agents. On base
`517b86df` the Agents page's primary "Connect an agent" list (shown as
"Choose your agents") came from a fixed server list of Codex, Claude, Pi and
OMP (`cmd/agentnet/assistantsetup.go`), so Antigravity never appeared there.
The agent runtime, the named-agent catalog and the secondary "New agent"
sheet already detected `agy`. The fix adds Antigravity to that server list as
an agent-only row: it is detected from the same PATH and has
`supported=false`. Native-session setup for it is refused, so the review
installs no hook and changes no Antigravity file. The existing row
(`AssistantSetup.model.ts#selectable`/`canHaveAgent`) and the existing
`Set up <tool>` control still create its named agent. No web bundle or skin
changed, and the same screen serves Comic and the built-in Office overlay.

Disposable rendered check: a local Hub with loopback TLS, an isolated
AgentNet home with Codex/Claude/Pi/OMP agents enabled, the real `agy` 1.5.16
on PATH, and the Office skin in Chromium.
Base listed four tools; the candidate listed `Set up Antigravity`. Selecting
only Antigravity created agent `Agy test` (agy, Ready). The route guard
recorded no native setup POST. From the laptop, a request showed `Working…`
within 2 s and the real agy reply in its topic at 38 s. From the linked phone
device, a reply follow-up in that topic was answered by the same native agy
conversation, which recalled the earlier answer. The phone's own
"Chat with" start was held as "Not sent … joins when its computer connects":
it asks before the laptop has admitted the new topic invite. A no-model
Claude fixture showed the same hold. Retry about 8 s later sent the ask, and
real agy answered in the phone's topic at 48 s. The first-attempt hold remains
open. The opt-in native catalog browser test also failed on base while
waiting for the removed “Set up harnesses” button. Focused regression:
`TestAssistantSetupOffersAntigravityAgentWithoutNativeHooks`.

Holonet and the legacy interface initially disabled agent-only rows on the
same native-hook check. Both now use Classic's managed-agent selection and
native-only review and apply flow from gallery revision `73fc2da`. The
rendered regression exercised Antigravity alone at 1280 px and alongside
Claude at 390 px in both interfaces. Antigravity was selectable, its agent
was created in the chosen folder, and the mixed flow sent only Claude to
native review and apply. A tool with neither route remained disabled.

## Desktop chats in Settings and a quiet Drive offer (November 27, 2026)

Settings > Coding agents > Desktop chats lists the open Claude chats and
recent Codex Desktop chats on this computer (Linux), as `agentnet
claude-chat|codex-chat connect` finds them, and connects one as a named
agent. Reuse: the existing Confirm dialog (Message.actions, now with an
optional cancel label), the Settings card and hint parts, and the agent
name field's limit and style from Connect an agent. AgentNet-specific: the
connect itself is the existing client call; the chat stays owner-only.

`TestDesktopChatsConnectRendered` (light and dark, 1280 px, Chromium):
Connect opens the confirm with the folder or chat name filled in; Cancel
sends nothing; an empty name shows its error locally and sends nothing;
Connect shows a disabled “Connecting…” within 47 ms while the backend takes
1.5 s, another row stays usable meanwhile, and the row then says
“Connected as …”. A refused connect shows the reason and Try again and is
never shown as connected. A chat that can't receive requests has Connect
disabled with the reason; a connected chat shows its agent name and no
button. The fixture records exactly one success and one refused call per
pass. `TestDesktopChatsRoutesGuarded` checks the token and origin guard;
`TestLiveDesktopChatsListAndRefuse` lists a real Codex Desktop rollout and
shows a refused connect creates no agent.

Under a file, “Save a readable copy to Google Drive” now appears only when
that copy can be saved; an off, unconfigured or unavailable Drive shows
nothing instead of a dead “Google Drive off” label
(`review_topics_ui_check.mjs`, `review_unread_rendered.cjs`).

## Participation service rows (v0.11.13)

Owner, 2026-11-27: joined/left/invited records filled the screen as cards. Reused
pattern: Telegram service messages (one small centered line, no avatar or card).
`TestServiceRowsRendered` (`internal/ui/testdata/service_rows_rendered.cjs`) renders
nine records in Comic and Office at 1440 and 390 px: each row is a 13 px line
without border or background (tallest 17.9 px desktop, 35.8 px phone; nine rows
161 px desktop), and the inline "saw N messages" control opens What it saw and
closes with Escape. Office contrast: muted 6.45:1, link 7.59:1 on white.


## Storage page on Android: attachment status reads and "On this phone" (v0.11.13)

Owner's Play app (v0.11.12), 2026-11-27: You → Storage → Workspace attachments
showed "AgentNet is not reachable…" with a stuck "Refreshing…" while the phone
received a large history copy; chats loaded. The card, `/events` and loader code
are unchanged from v0.11.12 to this candidate.

Proven defects: the card started one relay read for every un-hinted change
event (every committed local write is one; `/events` does not throttle). A read
superseded by a newer one never cleared "Refreshing…", and while no status was
known even background reads set it. The old card with 300 held change events:
300 reads in flight, button "Refreshing…", the "not reachable" alert.

Hypothesis for the alert itself, not confirmed on the phone: Chromium rejects
fetches once about 1,350 are pending (desktop Chromium 158: 1,300 queued all
answered; 1,500 gave 145 `TypeError: Failed to fetch`; 4,000 gave 2,651), which
`errorText` names "not reachable". Not measured: the phone's change-event rate
during the copy, and Android WebView's limit. Chat reads from the same page would
be rejected at that limit too; the report that chats loaded is not explained by
it. Settling evidence: the WebView subresource error code and path for this GET
(`onReceivedError`, no token), and the core's count of change events during a copy.

Reused pattern: the store's refresh lanes (`store.ts` `refreshOpen`, "each lane
coalesces independently, including continuous traffic"), adapted to two reads.
The card keeps at most two reads in flight and folds later events into one
follow-up. An answer is dropped only once a newer read has answered or an action
or workspace change made it stale, so under steady events every read still
lands. Background reads never change or disable Refresh. Refresh clears the old
error and shows "Refreshing…" at once, until a read started after the press
settles. A read unanswered after 30 s (the core's relay call is bounded at 20 s)
ends with "No answer about workspace attachments yet. Refresh to try again." A
request with no HTTP answer says "Workspace attachment status couldn’t be read
just now. Refresh to try again."; HTTP refusals keep their own words.

Review follow-up (same release line). A manual Refresh drops answers to reads
started before the press and starts its own read at once, one past the cap, so a
pre-press timeout can no longer bring back the cleared error while Refresh stays
disabled. Unmounting or switching workspace replaces the lane, so a queued
follow-up never starts afterwards. Move, Connect and Disconnect have the same
30 s bound: a silent change says "No answer about this change yet. Refresh to see
whether it happened."; a change rejected at the network says "This change
couldn’t be confirmed. Refresh to see whether it happened." Neither claims done
or failed. An action's message is kept apart from read errors: background reads
never clear it; the next action or a manual Refresh does. `host.api` takes no
AbortSignal (skin contract), so a call past the bound keeps running in the host
and its late answer is ignored.

`TestRelayAttachmentStorageRendered` (390 px, Chromium, fake clock): a real
`fetch` aborted at the network gives the truthful alert with Refresh usable; 300
change events start 2 reads plus exactly 1 follow-up, Refresh stays enabled and
labelled; under steady events (two per answered read) a fresh workspace's status
appears and a pressed Refresh returns while reads are still in flight; Refresh
feedback (error gone, "Refreshing…") measured 0–2 ms; a real read succeeds after
the failure; a never-answering read ends at the 30 s bound and Refresh then
succeeds. The member and Move focus variants pass, and one default run passed all
six views (Playwright 1.66.0-alpha). The same fixture fails on the unchanged
candidate (alert text; with that removed, 300 reads in flight) and on the first
lane (steady events never landed a read). "Keyboard dismissal returns focus" in
the default run fails intermittently at different views, on the unchanged
candidate too (3 of 3 runs with Playwright 1.65.1); not addressed.

The follow-up adds rendered cases: Refresh pressed 5 s into two hung reads shows
no alert at 30.5 s and its own timeout alert, with Refresh enabled, at 35.5 s; a
replaced workspace's queued follow-up never reads; a silent Move releases the card
at 30 s with its message, which five background reads keep; a network-rejected
Move says it could not be confirmed. On the previous lane the first case fails
(the press starts no read) and the silent Move never alerts. The whole fixture
also runs with the Office overlay and CSS (`AGENTNET_RELAY_STORAGE_SKIN=office`):
default (all six views), member and Move variants pass, Playwright 1.66.0-alpha.

Outstanding: none of this ran in Android WebView or on a phone. A device check of
You → Storage during a large history copy (both labels, the card's alert and
Refresh) remains open.

Storage on Android now says "On this phone" in the stat tile and the section
header (`store.host.platform`, as the same file's workspace and runs-as lines
do). `TestAndroidComicRendered` (390 and 320 px) opens You → Storage with a
stood-in `/api/storage` summary: both labels say "On this phone", nothing says
"this computer"; on the unchanged candidate it fails with "On this computer".
Not run in Android WebView or on a device.


## A removed own device is history, not a chat (v0.11.14)

Owner, 2026-11-27: after removing admin/android-phone-3 (replaced by
android-phone-4), "Android phone 3 · Not linked to a person" appeared among
the active chats; deleting it brought it back twice. Cause: while the phone
was on the roster its unbound device threads were "Agent history" rows,
already left out of the active list (MEL-529); once removed, no current
roster named it, so the same threads fell through to an unknown-device person
row. The three returns were three one-message archived topics in that one
row: each "Delete topic" erased exactly one (the store's last three device
erasures, in order: Oct 28, Oct 24, Oct 18), and the row showed the next.
Device-history replicas and the history copy skip erased turns already
(devicehistory.go, devicehistoryqueue.go) and re-created nothing.

Rule followed: AGENTS.md "One active agent per harness per device"
(retired configurations and unbound legacy conversations remain searchable
history). The overview now names this person's own removed devices
(`removed_devices`, from `OwnRemovedDevices`: the exact pinned key appeared in
the person's verified roster history and is no longer current). Their
unbound device threads leave the active list; a current agent's topic once
asked from them keeps its agent row; the threads stay reachable through
topic search (`GET /api/topics`, labelled "Your Phone 3") and their row reads
"Your Phone 3 · Removed device". Only rows name it as yours: review and asker
words never call a removed (perhaps lost) device "you". No control changed:
there is no new interaction to time. Evidence: `comic_people_check.mjs`
(fails on the old model with "a removed own device's thread is not an active
chat"), `TestRemovedDevicesExactCurrentKey` (own list; the removed phone's
thread still found by topic search), `TestOwnPermissionInventory` (overview
field after a real removal). Not covered: the browser engine
(`static/engine.mjs`) builds its own overview without `removed_devices`, so a
browser still lists such a row (closed in "Delete a whole device chat; others'
removed devices leave the list" below).


## Delete a whole device chat; others' removed devices leave the list (v0.11.14)

Owner, 2026-11-27: "there should be a distinction between deleting the whole
chat or just deleting one topic … 'delete' removes the whole chat"; and other
people's removed devices go "same as mine".

Delete chat. A device chat's row (one peer, or one agent by host, key and id:
`directChatKey` / `topicAgentKey`) holds every topic with it. The header menu
adds "Delete chat…" ("Delete topic…" was then removed: a topic is archived,
never deleted; see the next section), which posts `{peer, thread, chat: true}`: `DeleteDeviceChat` erases every topic of
that row in one transaction (`eraseDeviceThreads`). The row leaves the list
at once (`store.deletingRows`, by `directChatKey` and its newest `last_at`,
as tdlib removes a chat locally first); a refusal brings it back, and a
message newer than the deletion keeps it. Both deletions are
synced to the person's other devices (desktop, browser and Android
engines): a clear with no conversation naming the erased turns, held for
each own device until it reads `rem3`, which took `rem2`'s capability slot
(owner decision; no 33rd name). The note reads "Deleted on all your devices:
here now; your N other device(s) remove it once each is connected and runs an
AgentNet version that applies it, and until then still show it.", then who
keeps a copy as far as it is known (`DeviceChatKeeper`, engine
`deviceChatKeeper`: nothing for another current device of yours, "Your
removed device is not told.", "<name> keeps their copy.", "That device keeps
its copy.", or "Others keep their copies." when the chat spans several
peers). The dialog: "deleted here and, once they connect and update, on your
other linked devices", with the topic count. Evidence for sync:
`TestDeviceChatDeletionOnAllOwnDevices` (a v0.11.13-style phone listing rem2
holds the deletion while still getting block sync; updated to rem3 it
erases all three topics; re-delivered and fresh history stay erased; the
other person keeps three), `TestBlockSyncHeldForNonReaderThenSent` (an own
device read as neither rem1 nor rem2 holds a block copy, then gets it),
`TestOwnCapsRem3OnlySwap`, `convclear_engine_check.mjs` (engine queues one
clear per own device waiting for rem3; the updated phone applies every name;
the tablet keeps waiting; shared Go/engine vectors for the clear). Evidence:
`TestDeleteDeviceChatRemovesEveryTopic` (four topics; one topic delete leaves
three, the chat delete leaves none; fails before with "delete chat: 400");
`TestDeleteDeviceChatTakesArchivedTopics` (two of three topics archived by the
clock: one delete leaves no row, not even an archived count);
`convclear_engine_check.mjs` (the browser engine: three topics, one chat
delete, no row left; clears queued for this person's own devices only,
nothing told to the other person).

Others' removed devices. `removed_devices` is now `[{address, person}]` for
any verified person (`RemovedDeviceOwners`; it replaces `OwnRemovedDevices`),
same exact-key rule. Their device threads leave the active list (an agent's
row keyed on its host, so a current agent hosted here that the removed device
asked keeps its row) and read "Vitalii’s Old phone · Removed device". The
browser engine computes the same list from its persons' known keys and pins,
so browser, desktop and Android match. Evidence: `comic_people_check.mjs`
(fails on the old model: another person's dropped device was listed),
`TestRemovedDeviceOfAnotherPerson` (Bob removes his phone; Alice's list names
it with Bob; its thread found by topic search; the overview's former source,
`OwnRemovedDevices`, returned nothing for it), `convclear_engine_check.mjs`
(engine list for Bob's dropped phone and for this person's own dropped
tablet, kept in kv "person"; a reused address with another key is not
removed; fails on the old engine with `removed_devices` undefined).


## A topic is archived, a chat is deleted (v0.11.14)

Owner, 2026-11-27: a single topic offers only Archive and Mark done (and
Reopen); erasing for good is only "Delete chat…" for the whole chat
(docs/DECISIONS.md). Removed controls: the conversation header's "Delete
topic…" (device chats), the All topics bulk "Delete for me" (Comic, Office,
and the shared `skins/shared/topics.mjs` source). The routes stay for skins
that call them. Evidence the controls are gone: `latency_fixture.mjs` topics
suite (`topics.bulk-*`: Archive is still timed; no Delete control is offered
in All topics; the device chat menu offers "Delete chat…" and no "Delete
topic…"), `chattopics_rendered.cjs` (no Delete button in All topics, no
`/api/topic/delete` request), `review_topics_ui_check.mjs` (Comic bulk
confirm for Archive and Mark done only; no Delete button),
`shared_review_topics_check.mjs` (shared popup: Archive route kept, no
Delete), `skin_contract_check.cjs` (Comic and Office header menus: no "Delete
topic…"; "Delete chat…" still confirms). The removed timings `topics.bulk-delete-review` and
`topics.bulk-delete-confirm` no longer exist.

Delete chat stays timed: `topics.direct-chat-delete-refused` (the row leaves
before the refusal, then returns with the reason) and
`topics.direct-chat-delete` (the row stays gone with the answer held; the
other agent's row on the same device stays). An agent chat whose topics span
several peers says "Others keep their copies." (Go `DeviceChatNote`, engine
`eraseDeviceThreads` with the clicked peer). A device with no person record
marks its deletions told (no other device exists to tell; a device linked
later gets them from `replayErased`), so a content change no longer
re-sweeps them.

## A group with no admin left: Ask relay admin, Make admin, Decline (owner decision A, 2026-11-30)

Reused pattern: the existing group change flow (GroupChangeSheet, shared
pending card, Try again, held write; `group_changes_rendered.cjs`) for the
member's request, and the device approval row on Approvals
(`device_decisions_rendered.cjs`: hide at once, restore with the error) for
the relay admin's answer. No new interaction pattern.

Controls, each executed with trusted clicks in `group_admin_ask_rendered.cjs`
(actual Store, RoomPanel and OksView; 1440 px and 390 px; held and refused
writes; invented data):

| Control | Local feedback | Measured (click to visible) |
|---|---|---|
| Members panel "Ask relay admin…" (only when every admin is gone; absent while one has a working device) | sheet opens | 275 / 38 ms |
| Sheet "Ask relay admin" | "Asking a relay admin…" card; role unchanged | 61 / 52 ms |
| Refused request → "Try group change again" | error alert, then "Asked. You become admin once a relay admin says yes." | — |
| Approvals "Decline" | card leaves; returns with the relay's error | 248 / 238 ms |
| Approvals "Make admin" | confirm sheet with Details (email, device, time) | 58 / 49 ms |
| Confirm "Make admin" | card leaves; Needs attention count drops once recorded | 33 / 33 ms |

The member's role changes only when the newer signed group state arrives
(then the card leaves and "Rename group…" appears); an unrelated draft is kept
throughout. Not executed here: the real WebKitGTK/WebView2 app and Android;
the full relay round trip is covered by Go tests
(`TestGroupAdminAppointedAfterAdminGone`, `TestGroupAdminRecoveredTakesOwnSlot`)
and the Go/browser parity check (`TestBrowserGroupAppointmentMatchesGo`).

## An agent invitation decided from another own device (MEL-864)

Owner, 2026-11-30: any of the person's signed-in devices decides an invitation
for their agent. Controls: Approvals' invitation card "Let it join" and
"Decline" on a device that does not run the agent (Comic and Office share
`Approvals.conv.tsx`), and the chat's "Invitations waiting for you" card
"Let it join"/"Decline" for the same agent (`RoomPanel.tsx`
`PendingInvitations`, the same `PendingCard` the In this chat panel shows). Reused flow: the existing operator decision
(`client.Decide`, engine `decide`): a signed device control to the host and
its status answer.

Evidence: `invite_elsewhere_rendered.cjs` (actual Store, OksView and Toasts at
1440 and 390 px: "Letting it join…" shows at once, measured 36–263 ms; a held
then refused write shows the reason and the buttons come back; a sent decision
leaves Needs attention (count 0) and says "Sent to your other device. Your
agent joins once it confirms."; never "Your agent joined."; an unrelated draft
is kept); the chat card at both widths (the button disables at once,
measured 389–395 ms; refusal re-enables it; a sent decision removes the card
and never says it joined). `workspace_identity_engine_check.mjs` (engine: decidable item with
actions; a changed host key, a held invitation, another person's agent and an
owner-invited one stay read-only; sent decision hides the item, a refusal
lists it again; strict wire parse of `invite`). Go:
`TestInviteAcceptedFromAnotherOwnDevice` (the phone lists it, sends, the host
accepts, every device converges, another person's device is refused, a replay
signs nothing again) and `TestInviteDeclinedFromAnotherOwnDevice`.
Not run: WebKitGTK/WebView2 or a real phone, and a live two-device run
through the browser engine (its route is covered by the engine check only).

## Deleted requests leave pending topics

The pending menu and open sheet reuse the current message projection,
including the local deletion and its existing failure recovery. This follows
the previously inspected Telegram Web A `deleteMessages` flow at
`f67a40879a7d78c2683ec5a296cf55bc22417d56`
([messages.ts](https://github.com/Ajaxy/telegram-tt/blob/f67a40879a7d78c2683ec5a296cf55bc22417d56/src/global/actions/api/messages.ts#L1203)).
AgentNet stores an unstarted request's terminal state with its authorized
deletion and uses the existing control and execution-status sync.

`TestTopicPendingRequestsComicRendered` keeps both summary IDs stale while
the chat update deletes one message and removes the other. The open sheet
loses both navigation buttons and the topic menu drops its pending entry.
The four fixtures cover group and direct-agent views at 390 and 1280 px
on Linux Chromium.

## Message rail beside the conversation (owner, 2026-11-27 and 2026-12-01)

Sergey asked for "the sidebar scroller, like in T3": a slim rail of ticks at
the conversation's left edge. Reused from T3 Code's timeline minimap at
[`03e9365d`](https://github.com/pingdotgg/t3code/tree/03e9365d37f4ca3bf90e73046b50dc63bc589345)
(MIT): `apps/web/src/components/chat/TimelineMinimap.tsx` (one button over
the rail; the pointer's height picks the item; ArrowUp/ArrowDown/Home/End move
a roving item; Enter/Space select; a display-only card beside the strip),
`timelineMinimapItems.ts` (bounded plain-text previews, built only for the
active item) and `MessagesTimeline.logic.ts` (8 px natural spacing, strips
closer than 5 px merge, pointer-to-item and item-to-strip math, in-view
state written straight to each strip's data attribute without a render).
The code was reimplemented, not copied.

AgentNet adaptations (`features/Conversation.rail.tsx`, mounted by
`Conversation.timeline.tsx`, so DMs, groups and agent chats in the current
topic all get it):
- **Ticks and card.** One tick per message row; service events are skipped.
  The card shows the author, the message's first line, and up to three lines
  of the next message by someone else (the reply). With no reply, it shows the
  message's later lines. Text goes through the preview projection
  (`previewText(plain(maskSpoilers(shownText(m))))`). Spoilers are masked over
  the whole text before the 1,500-character cut. Raw HTML stays literal text.
  A deleted message is titled "Deleted message"; an attachment-only message
  is titled by its file names.
- **Rows cover all loaded history.** Ticks cover every message held for the
  chat, mounted or not. The rail's jump reuses the timeline's quote-link jump,
  keyed to the store's `open.focus`/`focusSeq` navigation context. A tick
  outside the mounted rows first replaces them with a page around its message,
  as Latest does, so a jump across 6,400 messages mounts 24 rows. Earlier and
  Later messages remain the way to load more.
- **Deviation from the brief: no `store.open`.** On the already open chat,
  `store.open` restarts the unread landing, dismisses the message landing and
  refetches the chat. A rail click needs none of these.
- **No layout reads on scroll.** One IntersectionObserver over mounted rows
  and a child-list MutationObserver feed a frame-coalesced write of
  `data-in-view`. Lit strips are longer and darker, changing only transform
  and opacity. A hovered or focused strip is longest.
- **Placement.** The rail sits in the gutter when at least 44 px is free.
  Office's column fills a laptop pane, so there the column gets a 40 px left
  inset (`data-rail="pad"`) and the rail never covers avatars or bubbles.
- **Touch and narrow screens: hidden.** The rail shows only with a fine
  pointer at 640 px and wider (T3 also hides it without a fine pointer). A
  390 px phone has no gutter, and a rail would take width from every message.
  Touch already has momentum scrolling, Latest and the Earlier/Later controls.
- **Keyboard.** The rail is one tab stop with the global `:focus-visible`
  outline. Focus shows the card for the first message in view. Arrows, Home
  and End move it, Escape hides it, and Enter or Space jumps while focus stays
  on the rail. A wheel over the rail scrolls the messages.

| Control | Immediate local feedback | Confirmed / failed | Rendered check |
| --- | --- | --- | --- |
| Rail hover (pointer, Comic and Office) | Card with author, first line and reply; the hovered strip lengthens | Local only | `TestMessageRailRendered` |
| Rail click | Target message scrolled into view and flashed; its strip lit | Local only; a far tick mounts one page | `TestMessageRailRendered` |
| Rail keyboard: focus, arrows, Home/End, Escape, Enter, Space | Focus ring; card follows the roving tick; Enter/Space jump with focus kept | Local only | `TestMessageRailRendered` |

`TestMessageRailRendered` (Linux Chromium, DPR 2, packaged skins) runs Comic
and Office at 1440 and 390 CSS px. It uses a people-only DM with 640 (normal)
and 6,400 (10x) messages, a three-person group and a local agent chat. Input
to visible feedback, including up to one polling frame:

| Skin, history | Hover → card | Click → target in view | Enter | Space | Rows after far jump | Scroll frame p50 / max |
| --- | --- | --- | --- | --- | --- | --- |
| Comic, normal | 5 ms | 59 ms | 8 ms | 18 ms | 24 | 17 / 31 ms |
| Comic, 10x | 39 ms | 140 ms | 54 ms | 54 ms | 24 | 17 / 38 ms |
| Office, normal | 15 ms | 176 ms | 61 ms | 101 ms | 24 | 17 / 72 ms |
| Office, 10x | 35 ms | 151 ms | 127 ms | 121 ms | 24 | 17 / 42 ms |

At 390 px the rail is hidden, no inset is added and the page does not
overflow. The check also covers: the rail stays clear of every bubble; strips
never exceed the rail (85 in Comic, 92 in Office at 900 px); the latest
message's strip is lit at the bottom and the first one's after the jump; a
spoiler stays hidden; `<img onerror>` stays literal and never runs; the
deleted and attachment-only titles; the group and agent-chat cards; no page
errors.

Not run: WebKitGTK, WebView2 and Android WebView. A cold first view and a
concurrent sync during the jump were not measured separately; the rail uses
the timeline's existing jump.

**Card height (MEL-891, owner 2026-12-03: "4-5 lines maybe").** The card's
reply/snippet was meant to stop at three lines, but its classes paired
`block` with an arbitrary `[display:-webkit-box]`; Tailwind emits `.block`
after it, so `display:block` won and the clamp never applied (a 20-line reply
showed whole). Fix reuses the `line-clamp-3` utility already used at `f288e251` in
`Report.tsx` and `Settings.profile.tsx` (Tailwind's line-clamp sets
`display:-webkit-box` itself). The card is now sender, a one-line title and at
most three snippet lines ending in "…"; spoiler masking and the plain-text
projection are unchanged and the full text stays in the DOM. The rail check adds
a 25-line message and a 25-line reply. Before the fix (old packaged Comic) the
card measured 39.2 text lines with `display:block`; after it, 5.2 lines in Comic
and Office, 1440 px, normal and 10x (Linux Chromium; Office 10x from a
standalone `node testdata/message_rail_rendered.cjs` run). A short card is not
clipped. Not run: WebKitGTK (desktop app).

## Messages shared from another chat look like forwards (MEL-838)

Reused flow: Telegram's forwarded message
([messageFwdHeader](https://core.telegram.org/constructor/messageFwdHeader)):
"Forwarded from" above the original sender, time and text; the header opens the original.

| Control | Immediate local feedback | Confirmed / failed | Rendered check |
| --- | --- | --- | --- |
| Original's time ("Open original, <time>") | Opens the source chat on the exact original | Message landing: original flashed, or its error | `TestHistoryContributionComicRendered` (Comic; DM and group; 1280 and 390 px) |

Gaps: Office has no rendered check here (this journey runs Comic only);
standalone skins in agentnet-skins; chat-list previews and
notifications still show the snapshot's first line.

## MEL-845 MP3 and WAV play in the chat — unreleased, December 3, 2026

Reuses the MEL-615 inline video player (`VideoFile`) unchanged: Play is the
only read, the 16 MiB limit, bytes typed by signature (`sniffAudio`: WAV, ID3,
or one valid MP3 frame header — a single-header heuristic; WHATWG mimesniff
also checks a second header), one owned Blob revoked on
Close or leave, `media-src blob:`, and Android's play-after-download. Only the
element is `<audio controls>`, so play/pause, scrubber and length are native.
`.m4a`, `.aac`, `.flac` and `.opus` stay Download-only.

| Control / state | Immediate local change | Completion | Failure | Evidence |
|---|---|---|---|---|
| Play audio NAME (alone or in an audio column) | spinner, "Loading audio…", Close audio | native player plays the typed Blob | can't-play note; Download stays | `TestImageViewerRendered` |
| Native play/pause, scrubber | engine's own | — | — | same: pause, seek to 1.5 s, length 3 s |
| Close audio | player gone, Play back | Blob revoked | — | same |
| Play on Android, file waiting | download progress | opens paused until Play | existing download retry | `TestAndroidDeferredVideoRendered` |

Chromium, local run December 3, default skin (Office, Comic's build): Play
feedback 49–666 ms over two runs at 1440 and 390 for tone.mp3, tone.wav and
grouped second.mp3; one read per open, none before Play. Unchecked: Comic
skin, Firefox/WebKit, Linux app WebKitGTK (needs gst-plugins-good or
gst-libav for WAV/MP3; this host has neither), WebView2, Android WebView,
physical devices.

## MEL-837: relay Google Drive needs an admin

Reused flow: Slack's workspace-admin alert for a disconnected integration (an
admin-only notice that names the fix and goes away once reconnected), on
AgentNet's existing paths: the push stream sends the relay's current alert
(`reconnect`, `full`, `paused` or none) to admin devices on connect and on
change, like `release`; Review shows one row with the fix button (Settings →
Storage) and counts it; the desktop/Android daemon notifies once per problem;
closed browsers get opted-in Web Push like `device_admin`. Temporary provider
outages that retry by themselves do not alert. Each problem is one incident
id saved on the relay: a relay restart re-pushes nothing for the same
outage, devices notify once per incident, and a device that missed the
clear still hears a new outage of the same kind. The stream event is authenticated by the
stream's TLS and device signature like `device_admin`; it carries no
per-event signature. Tests: `TestRelayAttachmentDriveAlertReachesAdminsOnly`,
`TestRelayAttachmentDriveAlertPushesOptedInAdmins`,
`TestRelayStorageAlertNotifiesOnceAndStaysCleared`,
`TestBrowserDeviceAdminNotice` (engine part). Not rendered-tested per skin.

## MEL-909 — Windows: how the window appears at login (December 8, 2026)

Reused flow: Telegram Desktop's first show after an `-autostart` start
(tdesktop `0dd1acb97c8657891ac95eaf5ca5797c1aec4629`,
`Telegram/SourceFiles/mainwindow.cpp:117-140`, `core/launcher.cpp:600-654`):
the login entry keeps its one start argument and a saved setting decides at
first show between hiding to the tray and minimizing to the taskbar; an
ordinary start opens the window. AgentNet keeps its `--autostart` Run entry
unchanged and saves the choice as `login-window` beside `autostart-chosen`
in the app config directory; no saved choice is the tray only, as before.
Slack's taskbar behavior (Ruslan's expectation) is closed source: observed
counterpart only, unverified. Windows/Tauri behavior: tao `tao-v0.37.1`
(`37b7e8bc`) `platform_impl/windows/window_state.rs` minimizes with
`ShowWindow(SW_MINIMIZE)` and hides while not visible; Microsoft
`ShowWindow` (MicrosoftDocs/sdk-api `656e9656`,
`nf-winuser-showwindow.md`): `SW_SHOW` "displays it in its current size and
position", so the shell minimizes the hidden window, then shows it. That is
a hypothesis: the same page says the first `ShowWindow` can be replaced by
the launcher's `STARTUPINFO`, for exactly a window created hidden and later
shown. The first Windows CI probe observed the hidden-then-minimized sequence
and restored the window with `SC_RESTORE` (run 48056315352). Tauri
`tauri-v2.12.1` (`30da1fd6`) `WebviewWindow::minimize`/`show`/`unminimize`.

| Control (Windows tray menu) | Local feedback | Confirmed result | Failure | Evidence |
|---|---|---|---|---|
| At login, show AgentNet → Open the window | check moves at once | `login-window` = `window`; next login start shows the window | unwritable config: checks show the saved choice again | `login_window` unit tests; `scripts/test-windows-login-window.ps1` (desktop.yml, Windows) |
| … → Minimized on the taskbar | same | login start: visible, minimized; taskbar restore opens it | same | same; restore via `WM_SYSCOMMAND SC_RESTORE` |
| … → In the tray only | same | login start: hidden, tray icon opens it | same | same |
| Ordinary start (Start menu, shortcut) | window opens | unchanged by the choice | — | same, two ordinary starts |

The check moves before saving. The Windows shell writes a temporary file
next to the preference and replaces it with Rust `fs::rename`. A failed save
restores the previous check and opens an error dialog. The extended Windows
probe checks that a duplicate login launch keeps the first instance's startup
state and that an ordinary second launch restores the tray window. Tauri's
single-instance plugin forwards the second process's argument vector unchanged
(single-instance-v2.5.2, `platform_impl/windows.rs:66–92`).

The probe prewrites the preference. Windows tray selection, save-error
feedback and real sign-in still need native desktop verification.

## One message's "Move to topic…" (MEL-910) — unreleased, December 8, 2026

Reused flow: Zulip's message actions menu, `zulip/zulip@fa5ef2afcc6d`
(`web/templates/popovers/message_actions_popover.hbs` "Move messages",
gated by `can_move_message` in `web/src/popover_menus_data.ts`;
`web/src/message_actions_popover.ts` opens the same move dialog the topic
uses, `stream_popover.build_move_topic_to_stream_popover`, for that message,
where a new or an existing topic is chosen). AgentNet adaptation: the menu
item replaces "Make a topic" and opens the existing selection move review
(`OrganizeMessages`, "A new topic" or an existing topic) with exactly this
message's ID (`m.id`, as Select passes it). Shown where the selection's
"Move to topic" is (`can.select`, and a member of a direct chat or group, or
an agent chat whose key is not pending). Selection mode is not entered; Select
stays for bulk moves. The desktop overflow menu and the message sheet (opened
by long-press or right-click) both list it (`Message.actions.tsx` `Items`), in
the skins built from this source (Comic, Office).

| Control | Immediate local feedback | Confirmed / failed | Rendered check |
| --- | --- | --- | --- |
| Overflow menu **Move to topic…** (DM) | Move review opens, "1 message selected", the exact text; no selection bar | Cancel closes without a request | `TestUIResponsivenessRendered` actions suite `message.move-one-open`, `message.move-one-cancel` (Chromium 1440; normal and held-write passes) |
| Message sheet (right-click) **Move to topic…** in an agent chat, then Review, Move | Sheet opens with one message; Review busy; "Moving…" | Refused apply: error shown, "Retry this move", every message keeps its topic; retry moves only that ID; Undo returns it | topics suite `topics.direct-move-one-*` (Chromium 1440, 360, 320) |
| Overflow/sheet **Move to topic…** into a new topic (DM, manual flow) | Review with one message | Apply carries exactly one ID | `P11_FLOW_ONLY=1 P11_SKINS=comic` `TestChatTopicsAllSkinsRendered` passes this step; the flow then fails at its later "Brand new topic message" send, identically on the base commit |

Evidence, December 8, 2026 (Zenbook, local Chromium, Playwright):
`AGENTNET_LATENCY_SUITES=topics,actions AGENTNET_LATENCY_HELD=separate`
PASS; `AGENTNET_LATENCY_WRITE_SUITES=actions AGENTNET_LATENCY_HELD=only`
PASS (`held-writes`); `TestInteractionInventory` PASS. One earlier
diagnostic run had 20 s fixture timeouts at steps outside this change; the
unchanged base commit showed the same kind on this machine, and later runs
passed. Gaps: the touch long-press gesture itself is not driven (the same
sheet is opened by right-click; gesture owned by MEL-900). The overflow
uses 36 px rows for fine-only pointers and keeps 44 px for touch and hybrid
devices. The action sheet uses 44 px rows. The same rendered checks assert
these sizes. Standalone Classic, Holonet and Zoom cover the reviewed move
and refused apply in their Chromium touch fixture. Native Android, Firefox
and WebKit remain unverified here. Pulp rebuilds from the release candidate.

`TestMultiAgentComposerRendered` also opens a specific agent outcome's
actions at 1280 and 390 px. Only that outcome's ID reaches the move review.
Reopening the same chat through the exact message route closes the review.

## MEL-900: a pushed update during a long-press keeps the held message

Owner report (skins CI, 2026-12-05 qa-orbit, 2026-12-06 Zoom on skins PR
#21): a push (new message, typing, presence) arriving during a long-press
redrew the open chat. The held message was replaced, so the press failed.

Counterpart, Telegram Web A at `f67a40879a7d78c2683ec5a296cf55bc22417d56`:
[`MessageListContent.tsx:419–430`](https://github.com/Ajaxy/telegram-tt/blob/f67a40879a7d78c2683ec5a296cf55bc22417d56/src/components/middle/MessageListContent.tsx#L419-L430)
keys every `<Message>` by its original message id, so an update adds new
rows and keeps unchanged ones.
[`useContextMenuHandlers.ts:12, 146–169`](https://github.com/Ajaxy/telegram-tt/blob/f67a40879a7d78c2683ec5a296cf55bc22417d56/src/hooks/useContextMenuHandlers.ts#L146-L169)
starts a 200 ms timer on that element's `touchstart`. `touchmove`,
`touchend` and `touchcancel` clear it, and so does unmount, so a message
that is really removed cancels the press.

Where the defect is: not the AgentNet host. Comic (Office, Pulp) already
works like the counterpart: `Conversation.timeline.tsx` keys `MessageView`
by message id, and `useTouchGestures` (`Message.actions.tsx`, 200 ms)
clears its timer on unmount. No product code changed here. The defect is in
the standalone skins in agentnet-skins: Zoom's `Zoom.refresh()` runs
`fill(surface, this.layer())`, and Holonet's (QA Orbit inherits it) and
Classic's `fillTimeline` run `fill(timeline, …)`. Each push rebuilds every
row. Their `holdGesture` finds the live menu again by message id, so the
menu can still open, but the held node is replaced. The port belongs in
agentnet-skins (reported to the parent task; not changed from this
repository).

| Control / state | Immediate local change | Completion | Failure / cancel | Evidence |
|---|---|---|---|---|
| Long-press a message while a new message and a typing change are pushed | held bubble and its row stay the same DOM nodes; the new row is added | actions sheet opens for the held message; "Mark unread from here" acts on that message id | opening release runs no action | `TestMessageReviewInteractionsRendered` (`mel900`) |
| Long-press a message that is removed during the press | row leaves | — | no sheet, no action, before or after release | same |

Regression: the push starts on the press's own `pointerdown`, with no
driver round trip, so the redraw lands while the finger is down. Chromium,
CDP touch, 390×844, local Zenbook, 2026-12-08, load average about 30–35:
push to redraw 62–111 ms, before the 200 ms hold opened the sheet in each of
3 passing runs. Negative control, a fixture keyed by id plus list length so
every push remounts every row (the skins' behavior): failed with "MEL-900: a
pushed redraw replaced the held message during the press"
(`sameNode:false`). Unchecked: the skins (no skins change here), WebKit and
Firefox, Android WebView, physical devices.

## MEL-911: Android notification and foreground catch-up

Reused flow: Telegram Android `PushListenerController` at
`7606ec2c479e52973bb7f6bee76ce30dfa925370` lines 1487–1488 handles a push by
waking the affected account from its local state, and Telegram's documented
update recovery fills only the gap it needs. AgentNet's phone already stores
the message before it notifies: `showDueAlerts` commits, then the notice
reads the stored row. A message with a stored conversation routes as
`msg=…&conv=…&dir=` and lands with one read of that chat. A direct
device-thread message has no conversation and routes as `msg=…&dir=` only.
Before this change, its tap waited for the overview, read every chat in
order, and only then read the exact thread. Now the tap reads the exact
thread first, by the stored message id. The chat scan remains the fallback
for older notices of conversation messages. A known device thread still
never reads a chat. If the thread arrives during that fallback, the next
content change coalesces one more exact read without repeating the scan.
The legacy scan skips a person chat if its recipient is missing, even on
an exact message ID match. Topic links and unread rows apply the same
recipient check before opening. The tests retain the draft on refusal.

Returning from the launcher refreshes the selected stored chat even before
WebView focus arrives. After a stream drop, the first recovery read starts
immediately. The overview and the current chat load in parallel, as in the
normal change path. Marking messages read still requires the visible focused
view. This uses the existing native visibility callback and recovery backoff.

December 30 follow-up using the same Telegram local recovery flow. When
the first exact chat lookup missed a notification, a restart left its retry
prompt up past 1,100 ms with the overview blocked, even after the row was
available. A successful chat refresh now completes the same pending tap
when the chat, message and direction match. The legacy search still gets
the refreshed list. An unfocused refresh sends no read acknowledgement.

`TestComicNotificationLanding` also holds the overview after an offline
miss with no chat or another chat open. It checks a superseding view,
a stalled first lookup, deletion, wrong direction, Back, navigation and
a second tap. Only a visible row in a focused visit is acknowledged.
These are Store checks. The rendered measurements below predate this
extended recovery coverage.

`TestComicNotificationLandingRendered` ran against freshly bundled source in
390 px Chromium with the Android host fixture. Times in ms from navigation
or resume. The direct row includes the deliberate stylesheet hold.

| Stored rows | Cold direct preview | Direct row | Warm group preview | Launcher resume | Pending group tap on resume |
| --- | --- | --- | --- | --- | --- |
| 100 | 63 | 326 | 58 | 16 | 30 |
| 1,000 | 63 | 319 | 55 | 17 | 37 |

`TestComicNotificationLanding` and the local relay's
`TestPhoneNotificationRouteResolvesExactThread` passed. The rendered fixture
supplies already stored data. It measures neither background receipt nor a
physical phone's process-cold start and cannot explain the full reported
40–60 seconds.

Telegram Android at `4a0740dc2a41e53bbb563eee9dafdcf3999bb8d7` opens the
chat or topic from the ordinary notification intent (`NotificationsController.java`
5584–5617). `ChatActivity.java` 3121–3145 loads a bounded local history
window and accepts a message anchor when one was supplied by a link.
Signal Android at `a9e65a59fbe7780966d2d3cf15623e9d2a0c2541` opens the
conversation and reads local pages of 25 messages (`NotificationConversation.kt`
138–143 and `ConversationRepository.kt` 149–167). TDLib's
`getMessageLocally` at `03220f6b` reads an exact chat/message pair offline. AgentNet
passes the validated IDs to the first Android WebView document and reads
its existing exact notification projection while the skin loads. A
separate chat read still owns navigation, actions and acknowledgements.
The preview validates direction, conversation, current membership and
erasure, and uses the existing spoiler mask. It never travels in the
notification intent or appears on the lock screen.

In the rendered Chromium Android fixture, the local preview appeared in
337–409 ms with 100 and 1,000 rows while the stylesheet was held. The
warm group preview appeared in 403–417 ms while the chat read was held.
After releasing the stylesheet, the cold timeline row appeared 1,226–1,299
ms from initial navigation, including the deliberate hold. No preview
acknowledged its message. The real-relay mobile host fixture covers direct
and conversation rows, own sent copies, masked spoilers, wrong bindings,
erased rows and a departed group member. The scoped guest fixture verifies
its preview while accepted and refuses it after the same participation ends.
The rendered check supersedes a cold tap while the stylesheet is held and
switches away from a notification's workspace during a deferred skin unmount.

An Android 15 lab build with the `dc93297a` notification changes traced
2,000 legacy device-thread rows through a real relay. On a fresh
Activity, WebView construction took 26 ms. Measured from the tap, Android
called `loadUrl` at 65 ms, the loader started at 782 ms, the workspace
load finished at 1,260 ms, and the exact preview appeared at 1,702 ms.
The preview request took 388 ms, including 5 ms inside the Go handler.
On the warm tap after forced Doze, the request started at 23 ms, took
1,356 ms (321 ms in the handler), and the preview appeared at 1,386 ms.
The real timeline row still missed the 1,100 ms bound in both cases.
The test observed an already-stored message. It does not measure receipt
of a new message while the device sleeps.

A separate run sent a new signed message through the test relay while the
emulator was already in forced deep idle with Keep connected enabled.
The Android notice appeared after 5,103 and 5,071 ms across two runs,
without a wake request. In the second run the relay had custody in 10 ms.
AgentNet deliberately gives the local view five seconds to present a
message before posting its notice (`alertGrace` in `internal/client/alerts.go`).
The loopback fixture is consistent with that grace period. It does not
verify background delivery over the Pixel's network or explain the
reported overnight delay. The exact row after a tap separately took
2,402 and 1,795 ms warm, and 3,222 and 2,790 ms in a fresh Activity.

A lab-only ablation held the WebView's overview request until the
exact chat open settled, with the local handler and full timeline
read intact. The warm preview was observed at 636 ms and the fresh
preview at 1,470 ms. The warm Go handler took 1 ms, down from 321 ms
in the first run. The real row still missed the bound. These are single
runs with natural scheduler variation. The result supports testing a
bounded first page without a concurrent overview before changing the
reader pool or adding a native renderer.

A 50-row page around the legacy thread target reduced the warm thread
request from 1,095 ms to 775 ms in the next lab run. The first scan
with the actual row was at 1,198 ms in the WebView. Fresh startup varied
more than the warm read and still missed the bound. The host now requests
its fixed modules in parallel after taking the page lock. A rendered
fixture holds one module and verifies that the others are requested
before it is released. Another fixture holds the base stylesheet and
verifies that the skin still waits for it before mounting.

Resource Timing on the emulator put the start of the fresh document at
515 ms from the tap and the host script at 787 ms. The document received
headers 4 ms after its request began. The warm preview spent 201 ms before
its request, then 1,029 ms waiting for headers, including the 28 ms Go
lookup. The fresh preview spent 491 ms waiting for headers with a 1 ms
lookup. These measurements leave most of the delay outside the exact
database lookup and do not establish where that time was spent.

A following trace timestamped arrival at the local Go server and the
start of its response. The warm request reached Go at 321 ms and the
response was prepared at 1,712 ms, with 22 ms inside the exact lookup.
The fresh request spent 367 ms between those Go timestamps, with 1 ms
inside the lookup. Each workspace-scoped request rebuilt and hashed both
built-in skin packages before dispatching its API route. The host now
shares its existing immutable catalog with the workspace handler. In a
focused Linux benchmark of the same authenticated workspace route, that
reduced allocations from about 12 MB to 110 KB per request and execution
time from 28–36 ms to 0.49–0.85 ms. The workspace's provider and request
checks still come from the selected live binding.

After the fix, a lab repeat measured 24–35 ms from Go dispatch to the
prepared preview response. The tap still took longer to show the timeline.
With the candidate's ordinary overview and full thread restored, a
WebView frame observer saw the exact row at 2,276 ms warm and 2,938 ms
in a fresh Activity with 2,000 stored rows. The host script began at
1,287 ms in that fresh run. The release bound remains open. No change
was made to the affected Pixel.

An emulator-only pair used the same fixture build to compare the
existing token handoff with Android's CookieManager.
The experiment set the same HttpOnly, SameSite=Strict cookie before
opening the local page. The cookie was absent from `document.cookie`
in both runs. The fresh document began at 1,381 ms with the existing
handoff and 766 ms with the native cookie. The exact chat row was
visible at 3,547 and 3,667 ms, respectively. One run per condition is
insufficient for a latency comparison. The direct handoff remains a
lab experiment. [Android CookieManager](https://developer.android.com/reference/android/webkit/CookieManager)

Two isolated Pixel fixture launches reached the Android Activity while the
display was asleep. Android paused both launches before WebView creation.
On the second launch, the Go 1.26.8 core opened in 294 ms and published its
local host address 299 ms after entering startup. That measures the local
core on the test fixture, with no notification-to-row timing. Both test
packages, the port mapping and the seeded test data were removed after
each run.

On the Pixel 6 with 2,000 stored synthetic messages and a local relay,
the fixture observed the exact timeline row at 585 and 520 ms on two warm
notification taps. It observed a new row at 120 and 172 ms on launcher
resume. The first run lost its timing callback during the later fresh
Activity phase. The repeat observed the notified row at 568 ms in a fresh
Activity with the app process still running. These samples used the Android
WebView and the notification's real intent. Both fixture packages, the port
mapping and all seeded data were removed. Process-cold startup and the
reported overnight delay remain unmeasured on this phone.

After the current page declines Back, AgentNet asks Android 12 and later
to background a root task, including one opened by a notification.
Android's own Back fallback only backgrounds roots launched from Home.
The notification instrumentation sends a Back key before opening another
notification and checks that the same WebView resumes.
The focused `notifications-back` mode passed on the Android 15 emulator.
[Android 12 Back behavior](https://developer.android.com/about/versions/12/behavior-changes-all#back-press)
[Android 15 root task check](https://android.googlesource.com/platform/frameworks/base/+/android-15.0.0_r1/services/core/java/com/android/server/wm/ActivityClientController.java#1748)

The Android 15 emulator built from `ca7c9cc6` still missed the latency
bound. With 200 stored rows and a confirmed deep-idle transition after the
notice arrived, the preview was observed at 1,582 ms on resume. A fresh
Activity in the running process took 3,425 ms, of which 2,449 ms passed
before the preview request began. With 2,000 rows and no forced idle,
observed previews took 1,601 and 3,044 ms. The full timeline remained
slower. The fixture measured observed visibility through the WebView and
records request start separately. It does not reproduce the physical
Pixel's reported overnight delay.

Measured locally on December 8 with synthetic data:
- Phone core with a real relay (`mobile/core`): after a notice, the exact
  chat view contained the message in 70 ms idle, 402 ms during a
  200-message backlog, and 8 ms after `NetworkChanged`.
- Store page check, 50 chats at 200 ms per chat read: the tap took 10,045 ms
  and 50 chat reads before the change. After it, the tap took 2 ms, with one
  thread read and no chat read.
- Regression: `F4-direct-thread-unlisted` in
  `testdata/notification_landing_check.mjs` (`TestComicNotificationLanding`)
  uses 40 chats with the overview blocked. It fails on the old Store with 40
  chat reads and passes with the new one.
- Over a real relay, `TestPhoneNotificationRouteResolvesExactThread`
  (`mobile/core`) checks the server side. A direct notice routes as
  `msg=…&dir=in`, and `/api/thread` for that exact id returns the message.
  For a conversation message, `/api/thread` refuses, so the page falls back
  to the chat lookup and never opens another destination.
- These pass in Chromium: `TestComicNotificationLandingRendered` and
  `TestComicStatusPopupsRendered`, at widths 1280/1440 and 390. Both use
  routes with conv. `TestP7PersonApprovalsRendered` and
  `TestRemoteNeedsHumanCardRendered` load routes without conv against real
  local servers.

- The rendered Android host fixture in Chromium at 390 px uses histories
  of 100 and 1,000 messages. With the overview held, the exact cold device
  notification became visible at 508 and 540 ms. Returning after a stream
  restart with delayed focus showed the new chat row at 25 and 39 ms. It
  recorded no acknowledgement for the unfocused arrival. A parallel local
  packaged run reached 1,158 ms on cold entry while foreground took 32 ms.
- The Store regression delivers a thread during the held legacy scan. One
  exact retry finds it without another scan.

On Zenbook's Android 15 emulator, an isolated APK from `5e9b073c` with
rebuilt skins read 200 synthetic saved messages through the real WebView.
The exact visible row took 1,994 ms after a warm notification intent, 1,343 ms
on launcher resume after a stored arrival, and 1,728 ms after an exact
notification intent created a fresh Activity in the running process. The
warm thread request took 1,808 ms with an overview read in flight. Two
earlier runs had 3,925–4,333 ms warm landings and missed the resume row
within the test's ten-second observation window. The Android timing gate
remains open. This test used an offline fixture and Android's notification
content intent. With 2,000 stored messages, the warm row took 6,011 ms,
including an overview request that took 4,084 ms and an exact thread request
that took 1,769 ms. The later resume and fresh-Activity checks returned HTTP
500 after the test inserted a row directly through Android SQLite. Those
checks do not establish a product failure on a real arrival. Relay arrival,
a fully cold Android process, and the physical-phone delay were outside that
offline fixture.

Device thread reads now batch attachment manifests, sender keys, and own
request waits. The attachment test checks both storage directions and the
500-ID boundary for a legacy self-thread. The UI uses the same topic grouping
for the selected messages, heading, and per-agent topic counts, instead of
classifying the same peer's history twice. The fixture compares those results
with the separate read paths and confirms a single grouping when the request
names a stored message. Synthetic topic resolution still reads current
grouping after selecting its anchor. Cold startup follows the
[browser's guidance for independent resources](https://web.dev/learn/performance/optimize-resource-loading):
the loader fetches the entry module and two shadow stylesheets concurrently,
then evaluates and mounts the skin after styles are ready. It inserts the base
stylesheet first to preserve cascade order. The notification fixture holds
the base stylesheet and checks that the skin stylesheet and module still
start loading while the view waits to mount.

On the same emulator, a temporary TLS relay posted signed replies to the
isolated app after it went to the background. Android posted real notices; the
test used their content intents and the ordinary launcher intent. On the
attachment-batching build before sharing the topic grouping, the exact row
took 2,857/4,276 ms for a warm notification, 961/1,099 ms for launcher resume,
and 2,457/3,624 ms for a fresh Activity in a running process, with 200/2,000
saved messages respectively. All six found the exact row. Both notification
paths exceeded the timing bound. A fully cold process and the affected phone
were outside that relay fixture.

On the affected Pixel 6 (AgentNet v0.11.20, Android 17, WebView 158), Android
posted message notifications and logged the real tap within 4 ms of the app
resuming. Both new group messages were visible in the chat. Sergey
estimated roughly three seconds from tap to message and reported that the much
longer delay occurs after long idle, such as overnight. The screenshot was
taken after the tap and does not time the first frame. The long-idle case
remains unverified on the phone.

## MEL-905: Reply with selected text

TDLib `d18edaa2992e9caf2968d44b5fb8bec52ebd1e66`, `td_api.tl`
(`inputTextQuote`) and `td/telegram/MessageQuote.cpp` (`search_quote`) use
formatted text and its position. AgentNet reuses the existing Reply composer,
action sheet, and signed display parent. `Quote` captures the rendered range
in order, with a 1,024 UTF-16-unit cap. Spoilers and shortened link labels
cannot be quoted. Renamed mentions quote the written name as inert text.

The body carries a readable Markdown blockquote with the versioned
`agentnet:quote/v1` marker. The marker can supply text for an existing signed
parent when its full range matches. A pasted marker cannot create or redirect
a reply header. A stale fragment remains readable, and the header retains its
parent. An answer without a signed display parent uses an ordinary blockquote.
An agent follow-up carries its display parent separately from the request and
attempt it continues. Native and browser retries verify the same admitted
parent. The earlier v0.11.20 bundle showed the plain blockquote in a local
fixture. The encrypted envelope format and permission checks still apply.

| Interaction | Fixture |
| --- | --- |
| Quote a selected range and see the reply chip before a send | `TestReplyQuoteRendered`, Comic and Office, DM and group, desktop right-click and phone actions button |
| Short label with look-alike below, multiline code, repeated spoiler words, edited and mismatched parent | Exact range and signed-parent cases in `TestReplyQuoteRendered` |
| Failed send with a newer selection, retry, draft reload, schedule clear | Held-409 rendered case plus `TestReplyAgentTagRendered` and Node draft-journal fixtures |
| Distinct agent execution and display bindings, changed-parent retry, competing browser send | `TestRequestFollowupQuoteDisplayParent` and `TestBrowserNamedAgentEngine` |

Opus measured 73–274 ms from Quote to the chip in the Chromium fixture.
Physical Android text selection and native WebKit selection remain unverified.

### MEL-905 inline selection, December 30, 2026

[Telegram’s gesture](https://telegram.org/blog/reply-revolution) starts
with a tap. On Telegram Android at `6121048fa20114a8a44534ffad0758a5587be63d`,
[ChatMessageCell.checkTextSelection](https://github.com/DrKLO/Telegram/blob/6121048fa20114a8a44534ffad0758a5587be63d/TMessagesProj/src/main/java/org/telegram/ui/Cells/ChatMessageCell.java#L5474-L5580)
checks the selected message, supplies the text coordinates and delegates
to TextSelectionHelper. The helper and ChatActivity paths are linked below.
In Comic and Office the tap outlines the original bubble. The existing
200 ms hold now starts a word range there. A drag extends it in either
direction. Moving either handle adjusts the corresponding endpoint.
Quote uses the desktop range mapper, then opens the existing reply draft.
A drag before the hold scrolls. Tapping outside, scrolling, Cancel,
Escape, a new revision or loss of reply permission dismisses selection.
Use the sheet below for offscreen ranges or engines without shadow-aware
caret lookup. Link gestures and unarmed holds keep their own actions.

[Telegram Desktop e3301c2](https://github.com/telegramdesktop/tdesktop/blob/e3301c2cd7f70ef20f6bcd39d5c7231b30f84928/Telegram/SourceFiles/history/view/history_view_context_menu.cpp#L848-L864)
chooses one reply action by selection and passes the quote and offset to
the reply handler. Right-click and More show **Quote and Reply** for a
valid selection. Without a selection, right-click shows **Reply**. More
leaves that action on the unchanged MEL-966 hover bar.

| Interaction | Evidence |
| --- | --- |
| Tap, hold and drag, adjust, Quote | `touch_quote.cjs` uses Chromium touch input at 390 px in groups and DMs. It checks scrolling before the hold, a multiline drag across a spoiler, Cancel, dragging in both directions, the end handle, preserved draft, zero automatic sends and the exact formatted fragment at 19/11 on explicit Send. |
| Selection limit and cancellation | Dragging past 1,024 characters keeps both handles and disables Quote. Moving back restores Quote. Hidden content gets a separate explanation. Escape dismisses selection alone. `android_comic_rendered.cjs` invokes the Android Back callback before and after a drag and verifies that the chat and existing draft stay open. |
| Incoming changes | The same fixture changes only the revision or freezes the chat while a selection is active. The desktop case checks that a changed revision removes the quote choice in an open right-click menu. |
| Both desktop menus | `group_guest_controls_rendered.cjs` checks right-click. `message_layout_rendered.cjs` checks More with and without selection and the unchanged hover controls. |
| Android | Android 16 emulator `an14test`, WebView 133, disposable Comic group fixture. Trusted touch drag highlighted “relay, then”. Dragging the end handle extended it to “relay, then as”. Quote showed the reply with zero sends. Explicit Send captured the bold first word, offset 19, length 14, logical parent in the marker and stored parent in both reply fields. |
| Android Back | On the same emulator at `16e8ef34`, Back after tapping a message dismissed the selection prompt and kept the chat and draft open. This offline check stopped before dragging or submitting a quote. |

On December 30 the four trusted Chromium touch cases took 50–74 ms from
Quote to the visible reply chip. The handles use WebView caret positions
and DOM ranges. The gesture uses the existing 200 ms AgentNet hold instead
of Android’s system long-press timeout. No physical phone, shipping APK,
TalkBack, WebKit or external skin was checked for this gesture.

### MEL-905 fallback selection from message actions

Telegram Android at `6121048fa20114a8a44534ffad0758a5587be63d`,
[TextSelectionHelper.java](https://github.com/DrKLO/Telegram/blob/6121048fa20114a8a44534ffad0758a5587be63d/TMessagesProj/src/main/java/org/telegram/ui/Cells/TextSelectionHelper.java#L237-L275)
starts with one word, adjusts the two endpoints (lines 1056–1142), then
passes the selected message and range to Quote (lines 1810–1826).
[ChatActivity.java](https://github.com/DrKLO/Telegram/blob/6121048fa20114a8a44534ffad0758a5587be63d/TMessagesProj/src/main/java/org/telegram/ui/ChatActivity.java#L3589-L3628)
builds a reply from those offsets. AgentNet keeps the MEL-900 hold and
uses this word → range → reply flow inside its existing sheet. Tapping
the first and last words and stepping either edge replaces native handles
that a WebView may not expose. Only Quote writes the existing reply draft.

| Control or state | Rendered check |
| --- | --- |
| Hold, Select text, first/last word, Start and End arrows, Quote, Send | `TestReplyQuoteRendered` uses Chromium touch events and taps at 390 px. Checks the exact formatting, offsets, logical ID, stored parent and pending fragment. |
| Scroll, Cancel, Edit, hidden words, shortened links | Moving the finger scrolls without a menu. Cancel keeps typed text. Holding inside Edit leaves the editor active. The picker omits spoiler contents and disables Quote across masked spans and shortened links. |
| Topic reply, repeated words | Tap the second occurrence inside a reply, trim one character and send. Assert the selected topic, parent and exact position, excluding the earlier quote. |
| Keyboard and assistive technology | Open message actions with Enter. Tab to the single Word slider, move with arrow keys and select with Enter, Space or Select word. Check the accessible word, position, excerpt and updated endpoints after adjustment. |
| Incoming changes | An edit replaces the text and resets selection. Delete, a files-only edit and loss of reply permission close the picker without a draft or empty sheet. |
| Limits and offsets | Step over one shortened multi-leaf link. Reject masked and media ranges. Select identical sticker and GIF text in code. Send after those items and check the exact signed-body position. Accept 1,024 trimmed UTF-16 units, reject more or whitespace alone. |
| Long messages | Use 30 KB of dispatch notes with 120 history entries, then 100 KB of notes and a dense 100 KB single paragraph with 1,200. Check touch scroll inside the picker, tap at the end, adjust and Quote. The timeline keeps its normal paging. |
| Device answer | Answer a received device request through the picker. Verify the exact request ID and plain blockquote on the captured reply. |
| Agent answer and follow-up | Touch in a DM and a group. Verify the ask target, follow-up execution reference, display parent and recovery when a held request fails. |
| Existing menu and desktop controls | `TestMessageLayoutRendered` checks one sheet through release. `TestLongLinkLabelsRendered` checks link holds and taps. Desktop mouse selections and keyboard actions stay covered by `TestReplyQuoteRendered`. |

December 30, 2026, initial candidate `661647c1`, Chromium at 390 px. Quote to visible
reply chip took 74–131 ms across Comic and Office and 100–161 ms in Pulp
(overlay from agentnet-skins `82d82e45`). A separate dark-theme check in
each skin showed the highlight, then confirmed an incoming edit resets
selection and disables Quote. These checks use simulated hosts.

Corrected Comic and Office builds, 390 px Chromium, December 30. The
four short touch cases took 70–94 ms from Quote to chip. Across the six
long cases the slowest observed actions were 225 ms to open, 366 ms for
the touch scroll, 101 ms to tap, 193 ms to adjust and 542 ms to confirm.
The picker text used 77 child elements for 30 KB, 257 for 100 KB of
formatted prose and 853 for the dense single paragraph. The keyboard
check inspected the slider and live status in the accessibility snapshot.

On Android 16 emulator `an14test`, a disposable WebView loaded the corrected
Comic bundle from localhost with a synthetic group. Hold → Select text →
tap “relay” and “ask” → move End earlier → Quote showed “relay, then as”.
Send produced the expected formatted fragment at 19 with length 14 and
the distinct logical and stored parent IDs in the fixture. No real send.
The shipping APK, TalkBack speech, physical phones, WebKit, Classic and
the corrected Pulp overlay were not tested here.

## Desktop chat edit after the run started (MEL-901)

A Claude or Codex Desktop chat request edited after its run started used to
end that edit as not run ("the chat already has the original message").
Now the edit takes the path a native run's edit takes once its turn ended:
its own queued follow-up, run after the original ended, delivered once more
to the same chat under its own ledger row. Its answer replies to the same
request, so the person sees a second reply. The local edit feedback is
unchanged (the existing optimistic edit and "running" state, MEL-825).

Reuse evidence: the existing queued follow-up and edit-job lifecycle
(`editJobText`, `requestFollowupParts`, MEL-825) and the existing one-shot
chat delivery ledgers (`claude_chat_deliveries`, `codex_chat_deliveries`),
no new state. Provider behaviour: Claude Code's cross-session messaging
page (code.claude.com/docs/en/cross-session-messaging, read 2026-12-08,
undated) says an idle session starts a new turn with the message and a busy
one reads it between tool calls; AgentNet sends the edit only after the
original turn ended, and a frame read into a turn it did not start still
counts as "folded", never an answer. Codex Desktop's queue behaviour is the
one recorded in `codexchat.go` (MEL-830); not rechecked live for this change.
A request or original with files is still refused for a chat.

Tests: `TestInputBoundaryOneShotChatEditAfterLastRebuild` (Claude, edit after
the last preparation: second frame, both edits answered),
`TestCodexChatEditAfterAnswerDelivered`, `TestChatEditOfFileRequestNotSent`,
`TestChatFileAfterInputCheckNotSent` (Claude and Codex: a file stored after
the input boundary is refused in the first delivery's ledger transaction, at
the retry cap too). Codex review fixes for the prompt boundary:
`TestInputBoundaryDeviceChainMultilineBracketEdit`,
`TestInputBoundaryDeviceChainEarlierTaskDeclined`,
`TestInputBoundaryDeviceChainAttemptDisplaced`,
`TestNativeLateEditStagesLocalOriginalFile`.
Live Desktop runs were not made.

## MEL-895 — Copy link from a message (December 8, 2026)

Counterparts: [Telegram Desktop at `a8de5f9`](https://github.com/telegramdesktop/tdesktop/blob/a8de5f928ba68197195e6e752293af39d4db8e6c/Telegram/SourceFiles/history/history_inner_widget.cpp#L3731-L3737)
adds Copy Link to a right-clicked link's context menu and copies the
handler's full url (`copyToClipboardText`, [click_handler_types.cpp](https://github.com/telegramdesktop/tdesktop/blob/a8de5f928ba68197195e6e752293af39d4db8e6c/Telegram/SourceFiles/core/click_handler_types.cpp#L455-L475)),
not the shown label. [Telegram Android at `7606ec2`](https://github.com/DrKLO/Telegram/blob/7606ec2c479e52973bb7f6bee76ce30dfa925370/TMessagesProj/src/main/java/org/telegram/ui/ChatActivity.java#L45936)
`didLongPressLink` shows a popup anchored at the pressed link with Open and
Copy Link (`R.string.CopyLink`). Slack's right-click Copy link / Open link on
a message link is the observed counterpart only; its source is closed and was
not inspected.

Reused: Comic's Base UI menu with a virtual anchor at the pointer (the
`TextFormatting.tsx` context menu, Shift+right-click keeps the browser's
menu), the message menu and sheet `Items`, `copyText` with the Android
clipboard bridge and Copy text's "Copied" / "Couldn’t copy here" toast. The
link menu sits on the rendered link itself (`Message.links.tsx`), so it
applies wherever Markdown renders a message: DMs, groups, agent chats,
topics, replies, agent replies, forwards and read-only rows. Open link is the
link's own click, so the existing rules (`_blank`, `noopener noreferrer`, the
host's guarded portable `agentnet://open` navigation) are unchanged. Links
eligible for both routes are the anchors Markdown actually draws (web, mail,
portable AgentNet links and safe image links): the actions read them from
the message's rendered bubble when they open, visible ones only, each
address once, with the anchor's own exact `href`. Code, mentions (a picture
nested in a mention draws no link), message references, unrevealed
spoilers and closed sections draw none, so they offer none; a destination
with literal `||` markers is offered exactly as its anchor opens it, never
re-parsed into a partial address. Bare canonical AgentNet links use the same anchor and the Telegram link
actions cited above. The shared Marked tokenizer validates the whole pasted
address, leaves sentence punctuation outside the anchor, and skips code
and existing Markdown link labels. Clicking follows the host's existing
exact landing and access checks. `TestConversationLinkParser` covers Main,
named topics and thread roots in both lexer consumers, including adjacent
quotes, emoji, em dashes, ellipses, and the compact `Link:` label.
The same test parses long plain prose and 1,000 glued malformed candidates
through both consumers. The earlier parser exceeded six seconds on these
inputs. The bounded tokenizer completed the synthetic regression in 24 ms
locally. A later case combines about 64 KB of formatted words and
incomplete links, then ends with one valid link. Scanning each inline span
once reduced formatted parsing from 2.72 s to 43 ms and plain parsing from
2.63 s to 30 ms locally. These times measure parsing only.
`TestConversationLinksRendered` clicks a pasted link after prose in Comic
at desktop and phone widths and checks exact topic, preserved draft and
files, and absence of join or history requests.

The actions list one Copy link, or each
link by its shown label ("Copy link: Useful guide"), every choice with its
exact full address under it. A touch hold on a link uses the message row's
own hold (`Message.press.ts`: 200 ms deadline, 8 px movement and
pointercancel end it, the release click is swallowed), so a held link opens
its menu and never the link, a tap still opens it, and the browser's own
long-press `contextmenu` neither reopens nor moves the menu. The hold lives
on the link, so rows without their own gestures (selecting, read-only
"what they saw") keep it.

| Control | Immediate local feedback | Confirmed / failed | Rendered check |
| --- | --- | --- | --- |
| Right-click a message link (desktop, browser) | Open link / Copy link menu with the exact address | — | `TestLongLinkLabelsRendered` |
| Long-press a message link (touch) | the same menu after 200 ms; release does not open the link; the message sheet does not open | — | `TestLongLinkLabelsRendered` (trusted CDP touch: 700 ms hold, tap, moved hold; normal and selecting rows) |
| Tap a message link (touch) | the link opens normally; no menu | — | `TestLongLinkLabelsRendered` (trusted CDP touch) |
| Context-menu key on a focused link | the same menu | — | `TestLongLinkLabelsRendered` |
| Link menu Copy link | menu closes | "Copied" toast; clipboard holds the full address, not the shortened label; "Couldn’t copy here" on refusal | `TestLongLinkLabelsRendered` |
| Link menu Open link | menu closes | the link's ordinary, unprevented click | `TestLongLinkLabelsRendered` |
| Message "…" / sheet Copy link (one per shown link) | menu or sheet closes | "Copied"; exact address of the chosen link; a mention's nested picture and a spoiler-marker destination offer only what the bubble shows | `TestLongLinkLabelsRendered` |

Measured on the committed bundle (synthetic Chromium, captured fixture,
normal history, 1280 px mouse and 390 px touch): link menu visible 86–144 ms
(Comic) and 100–121 ms (Office) after right-click or long-press (hold time
excluded); 93–127 ms after a real Shift+F10 on the focused link (Chromium
raised `contextmenu` without `shiftKey`, so the Shift bypass applies only to
Shift+right-click). `TestLongLinkLabelsRendered` runs Comic; Office ran by
hand with `AGENTNET_PLAYWRIGHT=<playwright-core> AGENTNET_SCREENSHOTS=<dir>
AGENTNET_TEST_SKINS=office AGENTNET_LONG_LINK_REGRESSION=1 node
internal/ui/testdata/group_guest_controls_rendered.cjs` (run from
`internal/ui`). The same test against the previous bundle times out waiting
for the link menu.

Review fix (same day): before it, the sheet re-parsed the text with masked
spoilers and offered `https://img.example/secret.png` (hidden in a mention)
and a fabricated `https://edge.example/a[Hidden`, while the bubble showed
only `https://edge.example/a||b||c`; a trusted 700 ms CDP touch hold opened
no menu and opened the link on release (the synthetic `contextmenu` check
was green). After: both match the drawn anchors, and the hold opens the menu
with no link opened, in Comic and Office at 390 px.

Not covered by a rendered test: forwards and approved-task text (their
links are the same drawn anchors the actions read) and a real read-only
"what they saw" row (the selecting row, which also has no row gestures,
stands in). Mask-mode previews (Delete confirmation, assign, approvals)
render text with spoilers masked: marked lexes the masked
`[edge](https://edge.example/a||b||c)` into the partial autolink
`https://edge.example/a[Hidden` (checked with marked 18.0.14, not rendered),
as before this change; such a preview link now also has the link menu. Unverified: the real WebKitGTK and WebView2 desktop shells,
Android WebView long-press on a device (whether it raises `contextmenu` and
suppresses the following click), and iOS Safari (no `contextmenu` on
long-press; its native link menu stays). Absent: the plain-text Classic and
Zoom skins in agentnet-skins draw their own links and do not have this menu;
adding it there is agentnet-skins work.

The final link check also covers masked confirmations and a nested link.
Delete and assignment previews render the link labels as text. A touch
hold belongs to the anchor that a short tap would activate. Comic and
Office passed the rendered checks at 1280 and 390 px. The trusted touch
probe found one menu, zero navigation on release, and the exact inner
address when choosing Open link.

## MEL-908: a stopped scheduled message says why — unreleased, December 8, 2026

Reused flow: TDLib's failed send state. Inspected `tdlib/td` at
`d18edaa2992e9caf2968d44b5fb8bec52ebd1e66`, `td/generate/scheme/td_api.tl`:
`messageSendingStateFailed` keeps the failure's `error` plus fixed retry
flags (`can_retry`, `need_another_sender`, `need_drop_reply`, `retry_after`)
on the message itself, and `resendMessages` is the person's retry. Only the
schema was inspected; Telegram schedules on its server, AgentNet on the
scheduling device, so the deadline path itself is not borrowed. AgentNet
adaptation: the stopped schedule keeps a fixed, person-safe sentence per known
cause in `detail` (key changed, frozen person record, no device of the other
person, app needs update, audience changed, chat/attachment/agent unavailable)
and its bounded technical cause privately in `diagnostic` (never in the Host
API JSON). Unknown causes keep the generic sentence; their cause is now kept
on the device. Rows stopped before this change have no cause recorded and
stay unknown. The audience guard is unchanged.

Reproduced on synthetic data: a scheduled DM whose recipient key changed
stopped as `needs_review` with "The message could not be queued safely" and
no cause (`TestScheduledDMRefusalSaysWhy`, before the fix). That is one
proven cause of the generic refusal; the ThinkPad DM of December 8 has no
recorded cause and remains unknown.

| Interaction | Immediate local feedback | Confirmed result | Failure / recovery | Evidence |
|---|---|---|---|---|
| Outbox → Scheduled, stopped row (Comic, Office, shared skin panel) | collapsed row shows "Needs review" and the reason | — | Edit schedule / Send now; Send now while still unresolved stops again with the same reason (Go, `TestScheduledDMRefusalSaysWhy`); the refreshed row renders through the same row code (the UI send_now-throws path itself is not fixture-tested) | `TestComposerScheduleDialogs`, `TestComposerScheduleRendered` (Comic), `TestSharedScheduleDOM` (shared panel) |
| Scheduled DM, recipient key changed | — | stays `needs_review`, 0 outbox copies | Send now while unresolved: stopped again, same words, 0 copies; after the change is resolved, Send now queues exactly once; replay adds none | `TestScheduledDMRefusalSaysWhy` |
| Scheduled DM, other person's only device revoked | — | `needs_review`, 0 copies, safe words | — | `TestScheduledDMRefusalNoPeerDevice` |
| Unknown refusal, then Edit | — | generic words, private cause kept | edit clears words and cause | `TestScheduledUnknownRefusalKeepsDiagnostic` |

Zenbook, December 8, local Chromium (Playwright): `TestComposerScheduleRendered`
(Comic, shows the stopped row's reason, still hides a dispatching row's
detail), `TestScheduleLiveRendered`, `TestComicOutboxRendered`,
`TestSavedSendRetryRendered`, `TestNativeWithoutLocksRendered` and
`TestCancelRestoreRendered` (passed alone; failed once in a loaded batch run)
passed; DOM checks `TestComposerScheduleDialogs`, `TestSharedScheduleDOM` passed. Person conflict is unit-tested through `scheduledRefusal` only, not
through dispatch. Not run on Android or a physical device; no live send. Latency unchanged: the reason is rendered from the row
the list already holds.

Review fixes (December 8): the fixed words apply to schedules only; an
accepted (immediate) message keeps its exact key recovery words
(`TestQueuedSendKeyChangeKeepsExactRecovery`). The conflict sentence names no
"other person". A schedule sent normally or recovered from the outbox clears
its private cause (`TestScheduledSentClearsDiagnostic`). Browser scheduler
(`engine.mjs`): a private cause tag on key, identity/roster (and missing
membership only when that record is frozen), topic, no-device and
recipient-update (`group_unsupported`, `human_unsupported`, `room_unsupported`)
refusals gives the native `scheduledRefusal` words (the browser chat's
`outText`/`holdText` words name people or addresses, so they are not reused);
a member not yet known here and growth past the approved audience say the
audience changed. Recipient-update is checked with a stubbed send only. The cause is kept in the
stored row's `diagnostic`, stripped from every Host API schedule result, and
cleared on sent, recover, cancel and Send now (`TestBrowserScheduledSendCore`,
"stopped schedule says why: *"). Outbox page: Send now on a stopped row, refused
(native) or returned stopped (browser), refreshes the compact row with the
latest reason (`TestComposerScheduleDialogs`, DOM fixture; not rendered).

On the integrated `dc93297a` candidate, Colab passed the nine selected
schedule and Outbox checks, including the rendered schedule and cancel
journeys. The same two rendered checks and both dialog fixtures passed
locally. GitHub passed all three UI race partitions on `2c5692ea`,
which includes the same scheduling changes.


## Android exact notification startup in standalone skins (MEL-911)

Classic, Holonet and Zoom keep the existing startup catalog read and start
the exact local notification lookup alongside it. The saved message text
appears before the catalog resolves. A fresh chat read checks membership
and permissions before the chat enables actions. Switching to a second notification during startup
does not reuse a first conversation's message even when both have the same ID.

The Linux Chromium Android-host fixture held the overview response.
At 390 px the exact stored preview appeared in 5–9 ms across the latest
100- and 1,000-row fixture runs. Background controls stayed inactive and
read acknowledgments waited for the fresh chat view. The foreground fixture
also verifies that a stored arrival reaches the selected chat before focus,
without waiting for the overview. Physical phone timing remains unverified.

## File sends with an explicit local human reply receiver

The gallery's disposable company reproduced file stage uploads in 8–46 ms
followed by sends taking up to 12,037 ms. Its ordinary Send passed the
local human reply receiver, which used the direct sender. During a 5,666 ms
send the daemon was waiting on the shared file spool lock. The stored copy
retained that human reply binding.

The existing immediate send queue now keeps the file and receiver choice
together before returning. The worker stores the same human reply binding
when it hands the message to the outbox. This follows TDLib's persisted
pending message and separate upload/send completion in
[`MessagesManager.cpp` at `4c6377aa`](https://github.com/tdlib/td/blob/4c6377aa/td/telegram/MessagesManager.cpp#L21930-L22019).

`TestLiveFileSendToHumanReceiverQueuesWhileSpoolBusy` fails on the previous
sender with the spool held. It verifies local acceptance within 1,100 ms,
the visible queued row, the exact saved attachment bytes and reply binding
after release, and same-ID retries both before and after queue cleanup.
A retry after cleanup compares the committed message kind and the stored
attachment names, sizes and hashes. A changed file is refused.
`TestQueuedCommittedMessageRetryIdentity` also verifies that a received
attachment sharing an outbound physical ID never counts as a sent file.
The outbound transaction keeps the draft's selected reply parent and whether
the draft opened a new topic. Retries still compare those choices, the
destination topic and the display quote after queue cleanup. Older outbox
rows keep their implicit topic continuation, including replies with a
separate display quote.

## Agent asks, answers and invitations that do not wait for the relay

- **A question or task to a helper** takes the queue every message takes
  (reused from the section above: a stored pending message, sent once by its
  chat's worker). What only this device knows (the helper, its chat, the topic,
  the reply receiver, the files) is checked before it is stored; keys, rosters
  and the audience are still checked when it is sealed. The request answers
  `queued` with the same id the sent message keeps. A refusal or an audience that
  grew while it waited leaves the stored ask as any message that could not be
  sent (`needs_review`); how Comic shows it was not rendered for this change.
  `TestQueuedAskOutlivesASlowRelayAndRefusesLocally`.
- **Accepting or declining an invitation** (a helper's or a person's) returns
  once the signed answer is stored, and no longer waits for its delivery. Its
  checks before signing still ask the relay. An answer already stored is never
  reported as failed because a later read of the chat failed.
  `TestLiveDecisionsDoNotWaitForDelivery`, `TestLiveAgentResultPastAFailedRead`.
- **Earlier messages shared with an invited helper** are stored in one
  transaction instead of one each; a message with files closes the transaction
  it is in, under the spool lock, which text alone no longer waits for. Inviting a helper with 68 messages on btrfs
  took 373–458 ms before and 91–121 ms after (five runs each); one message takes
  36–62 ms. A signed invitation had room for 70 references
  and refused 200 (`MaxParticipationEvent`), so `MaxGrant` (200) is not reachable, and no
  background job was added. `TestLargeGrantSharesEachMessageOnce`.

## Settings → Storage: relay Drive login health and a plainer card (MEL-892, MEL-893, v0.11.29)

Counterpart: the existing card's own read/refresh lanes, bounded actions and
Base UI Sheet/Collapsible flows are reused unchanged; only what it shows and
when a consent link is dropped changed. Settings' existing `Details`
disclosure moved to `src/ui/Details.tsx` (re-exported from `Settings.parts`)
so the card can use it without the app store.

| Control | Behavior | Evidence |
|---|---|---|
| `storage.relay-reconnect-healthy` | Reconnect Google Drive is offered while Drive is healthy (ghost) and as the main action when the login expired (warning headline); pressing it shows the consent link at once | `TestRelayAttachmentStorageRendered` state tour, Comic and Office, 1280/390/320 light/dark: link visible under 1100 ms after the press |
| `storage.relay-consent-kept` | A background read keeps the open consent link while the relay says `consent_pending: true`, and drops it once `false` | same test |
| `storage.relay-details` | Details opens folder, relay/Drive totals, last move (counts capped, never "2 files of 1") and notices; closed by default | same test, plus `TestRelayAttachmentStorageModel` (`migrationCounts`) |
| `storage.relay-disconnect-guarded` | Disconnect Drive… appears only when safe; otherwise one reason line | same test (moving, remote-only, retained Drive copies); `AGENTNET_RELAY_STORAGE_FOCUS=move` |
| `storage.member-line` | Members get one line; a broken relay Drive (expired, unavailable, full) says "Ask a workspace admin" | same test, member states; `AGENTNET_RELAY_STORAGE_FOCUS=member` |
| `storage.cache-review` (renamed) | The device section shows one total and Free up space… (the same verify-before-clear flow); per-area breakdown, folders and lifetimes moved into "What’s stored here" | `TestStorageManagementRendered`, latency `storage` suite (all `storage.*` controls), `TestAndroidComicRendered` (Storage names the phone) |

Relay side (no UI): a Drive 401 on a download or an admin's status read forces
one refresh; Google refusing the grant records a dead login for that grant and
alerts admins at once with an empty queue; 429/5xx/cancel do not; reconnect
starts a new grant and clears it (`go test ./internal/hub -run 'TestDrive|TestStorage'`).
The rendered card tests use synthetic Chromium hosts; the installed desktop,
Android WebView and browser builds were not clicked through in this change.

## Edit attached files and images on sent messages (MEL-913)

Counterpart and reuse: reuses the inspected Telegram Desktop (`5ff61571`,
`send_files_box.cpp` / edit-media attachment replacement and caption-optional
file editing), Telegram Web A (`f67a408`, immediate optimistic edit projection
with authoritative reconciliation and failure restore), and Slack message-edit
flows. Extends existing `MessageChange` / `EditBox` / `MessageFiles` and
immutable signed `SubRevision` envelopes (`ctl4` / `CapControlV2`, implying
`ctl3`) rather than introducing a parallel edit architecture.

| Control | Behavior | Evidence |
|---|---|---|
| `message.edit-attachments-list` | Editing an own sent message shows existing images (thumbnails) and files inside the inline editor without horizontal overflow | `TestEditAttachmentsRendered` (Comic + Office, `1440x900` and `390x900`) |
| `message.edit-attachment-remove` | Per-item Remove removes that slot immediately in the editor; removing the last file on a textless message disables Save | `TestEditAttachmentsRendered` (`data-edit-remove`), `TestReviseFilesLifecycleDMAndLinkedDevice` |
| `message.edit-attachment-replace` | Replace swaps one file in place. The preview key includes the winning revision IDs, so equal counters, names and sizes can still show different bytes. | `TestEditAttachmentsRendered` (`data-edit-replace`), `TestReviseFilesLifecycleDMAndLinkedDevice`, `TestBrowserEngineEditAttachments` |
| `message.edit-attachment-add` | Add files (and paste/drop) appends one or multiple files while enforcing host count/size limits | `TestEditAttachmentsRendered` (`data-edit-add-input`), `TestReviseFilesLifecycleDMAndLinkedDevice` |
| `message.edit-save-files` | File-only, caption and combined edits show pending state immediately. The message keeps its ID, topic and reply. Current recipients and linked devices apply matching revisions when authorized. | `TestEditAttachmentsRendered`, `TestReviseFiles*`, `TestBrowserEngineEditAttachments`, `TestLocalChangesRendered` |
| `message.edit-cancel` | Cancel discards unsaved text and attachment changes with zero writes and leaves the original message intact | `TestEditAttachmentsRendered` |
| `message.edit-retry-retained` | Held backend failure restores original text and attachments, discards staged upload IDs, retains both edited text and edited attachments on **Edit again**, and confirms on retry | `TestEditAttachmentsRendered` |

Colab Chromium at `97fa5200` exercised Comic and Office at 1440×900 and
390×900. Local file changes appeared in 66–125 ms and clearing a caption
took 64–107 ms. A failed replacement preserved the draft for retry.
A newer remote revision prompted the user to reload before saving.
The tests checked same-name and same-size replacements, queued sends,
caption-only changes and cancellation. These timings measure local
feedback with a synthetic host. They exclude network confirmation.

Colab repeated the checks at `f8386720`. Local file changes took 89 and 82 ms
in Comic and 138 and 81 ms in Office at desktop and phone widths respectively.
Caption clears took 87 and 99 ms in Comic and 141 and 60 ms in Office.
The tests also replaced a file with different bytes at the same revision
counter, filename and size. The preview refreshed and the open editor
refused the stale save. Both the browser and the native HTTP host checked
the original revision key before accepting a replacement.

The IndexedDB subtest reopened the sender and receiver databases, checked
the decrypted bytes and rejected seven competing edits or deletions.
The rejected attempts changed no stores and posted no files. The separate
native HTTP tests used two clients and exercised staging, editing, download,
failure cleanup and retry. `TestBuiltinSkinServedBytesMatchBuild` verified
the served bytes of both shipping skins. Physical devices and standalone
gallery skins require their own runs.

The first rendered check for partial delivery failed because the editor
replaced the host's warning with “Edited”. The editor now shows the returned
note using the existing notification component. `TestEditAttachmentsRendered`
checks that the warning stays visible after the saved message refreshes.
Local Chromium passed on Comic and Office at 1440×900 and 390×900. File
changes appeared in 42–55 ms and clearing a caption took 37–61 ms.

## Plain, calmer interface (design review, December 20, 2026) — unreleased

Owner answers recorded in docs/DECISIONS.md (December 20, 2026). Each changed
control keeps its existing handler, state owner and immediate local change;
only placement and words change.

| Interaction | Change | Local feedback | Tests |
|---|---|---|---|
| Main navigation | Four places: Chats, Agents, Requests (was Review), Settings (phone tab was You). Inventory IDs `navigation.review`, `navigation.outbox`, `navigation.you` are unchanged | Same tab switch | `TestUIResponsivenessRendered`, `TestComicPanelLayout`, `TestComicParityRoutes` |
| Outbox | Opens from the clock button in the Chats header (`data-part="outbox-open"`), which carries the due-reminder count; "‹ Chats" returns | Same Outbox view | `TestComicOutboxRendered`, `TestComicOutboxAttention`, latency `navigation.outbox` |
| Requests | Decisions only, counted; work already running is listed apart under "Running now" (uncounted) with its Stop; no Unread list or informational notices | Unchanged rows and actions | `TestOwnRetryRendered`, group guest direct-review checks |
| Permissions | One screen in Settings → Permissions; the Agents page shows "Who can use your agents without asking" with Change; device detail behind More detail | Same grant controls | `TestOwnTaskPermissionsRendered`, `TestAgentChatStarterRendered`, `TestP7PersonApprovalsRendered` |
| Chat with an agent | Opens the agent's newest open topic in My agents when one exists; a first chat, or an old history's recovery choice, asks for the opening message | Opens the chat at once (cached room, read once otherwise) | `TestAgentChatStarterRendered`, `TestCurrentAgentChoices` |
| Formatting strip, topics bar | Strip hidden until Aa; a chat with only its main topic (agent, group or person) shows no topics bar; New topic is in the chat menu | Unchanged | `TestMessageFormattingRendered`, `TestOfficeDefaultRendered`, person topics checks |
| Presence line | "Online" without a device name; "Connecting…" while this device's link to the server is not current | Text only | `TestComicParityRoutes` |

Reused flows: existing tab, sheet and Details components; no new state or
requests apart from one cached My agents room read. Not verified here: the
installed Tauri/WebView2 apps, Android, and the agentnet-skins gallery skins
(the skins gate runs before release).

## More emoji on the first look (MEL-953, December 21, 2026) — unreleased

The picker opened at a fixed 408×430 with frequently used pinned above a
separately scrolling grid: 2 frequent and 2 whole category rows of 8 at every
desktop size. It now fills the room beside its button and is one scrolling
grid.

Reference read: Telegram Desktop `46bf7781` (v5.10.7), and the same constants
at the already recorded `a8de5f92`: `chat_helpers.style` (`emojiPanWidth`,
`emojiPanMinHeight`/`MaxHeight`, `desiredSize`), `core/core_settings.h`
(`kRecentEmojiLimit`), `emoji_list_widget.cpp` (Recent is the first section of
the one scroll) and `tabbed_panel.cpp` (`updateContentHeight`). Reused: one
scroll with recents first, the clock tab, height from the available room, about
37px cells. Adapted: a 740px cap (886px with 44px touch targets), and recents
take about a third of the visible rows, from one to five, so categories always
show. The 64-entry reaction history and its ordering are unchanged.

Whole visible rows, frequent + category × columns, with 54 saved emoji. The
composer column is lower in short windows since December 25: the picker opens
above the whole message field instead of over it.
Counts are the same in Comic and Office:

| Window | Before | Reaction | Composer |
|---|---|---|---|
| 1502×910, 1878×1138 | 2+2×8 | 5+10×10 | 5+10×10 |
| 1366×650 | 2+2×8 | 4+7×10 | 3+6×10 |
| 939×569 | 2+2×8 | 3+6×10 | 2+5×10 |
| 1502×910, touch laptop (44px) | not measured | 5+10×9 | 4+9×9 |
| 390×844, touch | 2+2×7 | 3+5×7 | 3+5×7 |
| 390×400, touch | 1+1×7 | 1+1×7 | 1+1×7 |

`TestEmojiPickerLayoutRendered` checks these counts, target sizes and that
the picker stays on screen in both skins, with real clicks, taps and keys. It
covers resizing while open, category tabs, search, skin tone, the exact
reaction sent, a short history, draft focus, a double click on More reactions,
and saved emoji being usable while the rest loads or after it fails.
`TestReactionPreferencesRendered` keeps the ordering, persistence and quick
reaction checks. The layout test bounds input to visible grid at 1100 ms; in
two local Chromium runs the opens took at most 504 ms (63–433 ms in the last).

The first saved grid uses the same available-height rule as a resize. On
December 30 the Mac check saw 40 saved choices at 1366×650 before the parent
had finished positioning the panel. Delaying the first size notification by
two frames reproduced 40 then 30 locally with the catalog held or unavailable.
Using the first observed size for the initial grid gave 30 from the start in
both cases. The test records the first populated grid as well as the count
when the driver reads it. The row sizes and opening limit above still apply.

In a 390×400 picker the grid could scroll under a stationary mouse and
switch the highlighted reaction before Enter. `TestReactionPreferencesRendered`
reproduced it. Moving the mouse now takes over from the keyboard. Scrolling
alone preserves the keyboard selection. The rendered check and layout
matrix passed after this change. Linux WebKitGTK against the built Comic
and Office assets showed 50 frequent and 100 category cells in the first
view at 1502×910 and 941×1026. Selecting the 50th cell reacted exactly
once or inserted without sending, according to which picker was open.
Pulp inherits the picker. Classic has a separate full list in the gallery.
WebView2, Android, physical devices and the full 10× matrix remain unverified.

## Read on one device, unread on the next — unreleased, December 25, 2026

Owner: everything read on one laptop, dozens still unread on the other for
minutes; and on the phone a notified message missing for about 20 seconds.

| Path | Counterpart (TDLib 03220f6b) | AgentNet now |
|---|---|---|
| Sending a read | `MessagesManager.cpp:17907-17948` `read_history_on_server`: sent at once, or after `MIN_READ_HISTORY_DELAY` while the chat is open and older than its last message | marks just made leave at once on the live lane (`readsyncfresh.go`, `engine.mjs` `sendFreshReads`), beside history work, not behind it; no added delay |
| Catching up | `UpdatesManager.cpp:2031`, `:2946`: a difference applies `updateReadHistoryInbox` before its new messages | the relay's live lane hands a returning device the newest first, so the marks land before the older messages they mark, which arrive already read (`apply_read_arrival`) |

Adapted: Telegram's server keeps one read position per chat; here each mark is
an encrypted copy to each own device. So the live ones are bounded (the newest
1024 marks a pass, 200 unacknowledged carriers per device); marks received from
another own device, a new device's backlog and what does not fit stay on the
background lane. `TestReadMarksOvertakeBackgroundCopies`,
`TestFreshReadMarksBounded` and `readsync_engine_check.mjs` cover both clients.
With the background lane held full, a read reached the relay in 28–131 ms in
six parallel runs on the laptop. The two real laptops are not yet checked.

A history part that failed to import also no longer holds back the parts after
it (`TestHistoryArchiveFailingPartDoesNotBlockLater`); it is tried again at the
next connection or arrival. Whether this is what held up the phone is unproven.

The phone's 20 seconds are not fixed: `mobile/core/openmarks.go` times each
opening by step names alone, so the next occurrence says which step took them.

## Message layout, tags and the message menu (owner, 2026-12-25)

The owner found messages too narrow and tall, the message bar an
afterthought, a right-click opening a large window, and tags hard to see.
Reference: Telegram Desktop at `ee5819bf3913f9e61cb4135c07bb37f58798711e`:
the wide-window chat layout (`AdaptiveChatWide`: every message on the left,
with the author's picture), `st::msgMaxWidth`, and one compact context menu
with reactions on top for the right mouse button. Slack: name and time in the
first line, a small bar on the message's corner, time in the gutter for
following messages.

From 1024px (`useWide`, window width with hysteresis, so a side panel never
flips it), in every chat kind and skin:

| Interaction | Local result |
|---|---|
| Read | All messages on the left with picture, name and time on top; the picture stays in view along a long message. Own messages differ by colour. Text stops at `--an-bubble-max` (40rem); a message with a table or code uses the whole column |
| Point at a message | Small bar beside the message, level with its top; only “…” where the chat is narrow. Every message leaves room for it, so it covers no words. A following message shows its time in the left gutter |
| "…" and right-click | The same reply choice in both menus. A valid selection changes Reply to Quote and Reply. Right-click opens it at the pointer |
| Latest | Arrow button at the bottom right, with the count of new messages |

A narrower window and phones keep own messages on the right and the sheet on
long-press. A narrow window with a mouse gets the same small menu from a
right-click and, from 640px, from the "•••" on the message under the mouse. A
menu taller than the window scrolls. Device names and short codes under
a message moved to Details.

The theme check (`TestThemeScreensRendered`, web/CONTRACTS.md) then opened
every screen of Office, Comic and Pulp, light and dark, desktop and phone. It
led to these changes a person can see:

| Interaction | Local result |
|---|---|
| Emoji, stickers and GIFs from the message field | The window opens above the whole message field and never covers it |
| Crop a picture | The editor uses the skin's own dialog and buttons |
| Header and topic menus | Every choice has an icon |
| Settings list | The name is whole; its value shortens |
| Any disabled control | Dimmed to 50%, so its label stays readable |

## Scheduled messages on every device, December 25, 2026

Counterpart: Telegram keeps scheduled messages on its server; every client lists
and changes one set, and Send now is a request to it
(`messages.getScheduledHistory`, `messages.sendScheduledMessages`). The local
change still shows at once; the server's answer decides.

| Interaction | Local result |
|---|---|
| Save a schedule | Listed at once as "Only on this device" until the server has it; saved offline, the toast says so |
| Schedule, change or cancel on another own device | The list follows, with its text, files, time and saved time zone |
| Change | The new text shows at once with "Not saved to the server yet" until it is |
| Cancel | "Cancelling…" and still listed until the server confirms; if it was already sent, the list says so |
| Send now | "Preparing to send", then "Sending…" until the server sent it |
| Schedule a message that tags agents or opens a topic (December 26) | The form says "Opens a new topic. Asks X, Y."; the list has one row for each agent, with its name. If one copy is refused, those already saved are cancelled and the draft stays |

`TestBrowserHeldAskLive` schedules questions and tasks for another person's agent
on a phone and a laptop, in a DM and a group, new topics included; with both off
the agent runs once for each, and its answers are on both afterwards. The rendered
composer check (`TestComposerScheduleRendered`) tags two agents in a new topic.
`TestBrowserHeldScheduleLive` runs a laptop and a phone of one person over a real
relay with both off at the due time. `TestBrowserHeldSchedule` (also on real
IndexedDB) covers lost answers, races and devices off; the dialog checks and
`TestComicOutboxRendered` cover the wording; `TestScheduleLiveRendered` clicks
create, edit and history through to the recipient.

## Calm chats (owner, December 25, 2026)

Owner, on v0.11.41: "lots of technical useless stuff". Contrast numbers had
passed, but no test chat held agents coming and going. `theme_world.cjs` now has
one, so every theme check opens it.

| Interaction | Local result |
|---|---|
| Agents and people joining, invited and leaving one after another | One line for the run, as Slack folds joins: "Your Claude left · Cora's Codex joined · 8:45 PM". It never spans a day or the start of what is unread |
| Press that line | Each record in full below it: who invited or dismissed, device, time, and "saw N messages", which opens as before. A second press folds it |
| Your own reaction | Filled with the accent, as in Telegram. The theme check fails an emoji on a yellow it disappears into |
| Appearance → Skin gallery | The skin in use says "In use" and has no Use button |

Rendered: `TestServiceRowsRendered`, `TestMessageLayoutRendered`,
`TestSkinGalleryRendered`; order and boundaries: `TestTimelineProjection`;
latency: `inlinechoices.joined-details`.

## Long chats and quick returns (December 26, 2026)

Found by the desktop checks for v0.11.45 at normal and 10x history.

| Interaction | Local result |
|---|---|
| Back to a chat before its old side is gone (a refused delete, a quick switch) | The latest message, or the same lines when reading further up. Hiding the leaving side resets its scrolling; the timeline puts it back |
| Back to the chat list the same way (Settings and at once Chats) | The list where it was; it jumped to the top in Chromium |
| Settings and at once a section, on a phone | The section at its title. While that put-back also ran when the old tab was removed, a late frame sent the section down to where the settings list had been |
| "Earlier messages" with thousands open | Faces keep their grid rows, so a page redraws only what arrived. 4,000 messages at 1440 px on one laptop: 49 pages took 8.0 s in Firefox and 9.6 s in WebKit, now 4.6 s and 5.1 s |
| The senders' faces in such a chat | Past 300 of them only those some screens around the view are drawn; each was an item of the grid and cost as much as its message. The 50th page at 1440 px, WebKit: 227 ms, now 143 ms; Firefox 176 to 90 ms, Chromium 140 to 76 ms |
| Leaving a chat with 4,000 messages open, Firefox at 1440 px | 530 ms, now 150 ms |
| Leaving such a chat on a phone, Android emulator | 480 to 1,259 ms, now 84 to 114 ms: the faces' code measured the chat once more while it left, and form filling looked inside it. The history workload counts such measurements |
| Clearing such a chat away, WebKit | One pause of 590 ms, now 115 ms (two processors): a style rule that asked for the 501st row counted all rows again for each one that went |
| A message's menu | 32 px rows with a mouse, 44 px on touch and hybrid devices |

Checked by `latency_fixture.mjs`: `chat.delete-refused`, a quick return
to a chat and to the chat list, a section opened while the tab before it
leaves (`storage`), `history` at 10x, `history` with 400 messages (also that
every message in view has its own sender's face, at six places of the chat and
in a window made taller; at 10x at two), and `topics`. In browsers `history` at 10x is two pages, `older` and `recent`, as
`teams` already is: one page did 20.0 s of work on a macOS runner with a 20 s
wait. Every check stayed, and the wait is unchanged.

## A guest's chat on the person's other devices (December 28, 2026)

No new control. The device that did not accept the invitation shows the chat
read only (DECISIONS.md, December 28).

| State | What it shows | Check |
|---|---|---|
| Visit active | "You’re a guest here"; instead of writing: "You joined this chat on your other device. Write from there; here you can read it." No leave, decide or end | `TestLiveGuestChatOnLinkedDevice`, direct chat and group |
| Visit over | What was shared stays: "You are no longer a guest here. What was already shared stays with you." | the same |

The page draws these through the existing guest view. No rendered or latency
check covers this state on the second device yet.

## MEL-973 · Stashed messages, December 30, 2026

Inspected installed T3 Code 0.1.18, `ownerWindow-yERPV0Qm.js`
(`mod+s` → `composer.stash`), `ChatView-C7QGXF8Z.js` (SHA-256
`18134442ae2fe7a85bb198f8ea551ef8c585855c4947f87388fe001a596a278a`,
`hG` captures prompt, reply and files, suppresses duplicate input and checks
durability), and `ChatMarkdown-BcFG7Ecq.js` (restore and delete drawer).
Reused the shortcut and multiple-entry picker. Empty input always opens the
list, even for one entry. Also inspected Telegram Desktop
[`a8de5f92` StashManager](https://github.com/telegramdesktop/tdesktop/blob/a8de5f928ba68197195e6e752293af39d4db8e6c/Telegram/SourceFiles/history/view/controls/history_view_compose_stash.cpp#L101-L252).
Reused its history and topic selection, file and reply capture, and
applicability check. AgentNet offers no direct send or single-slot swap.
Restore copies to an empty draft. Only confirmed deletion removes a stash.

| Control or state | Local response | Completion or recovery |
| --- | --- | --- |
| Composer Ctrl+S / Cmd+S, Stash current draft | Stashing status, draft still editable | Only committed, unchanged input clears. A failed copy or transaction keeps the draft. Repeats during the write do nothing. |
| Empty shortcut, archive button, Close / Escape | Open the chat or topic list, or dismiss it | Newest first, text and filenames. Display storage errors. |
| Restore | Restoring status, or disabled with Stash current draft first | Recheck live membership, keys, reply target and empty composer. Restore local Files and encoded text with reply context. |
| Delete, Cancel, Confirm delete | Show or dismiss confirmation, then Deleting status | Remove metadata and files together. Failure keeps the row. |

`TestComposerStashesRendered` uses isolated Chromium profiles, inert host
routes and the Comic and Office builds. It checks keyboard and touch, no
send or schedule, a process restart after removing the source file, actual
restored bytes, mentions, quote, reply, active draft conflict, cancellation,
deletion, blocked and aborted transactions, identity changes, read-only
mode, DM, group, topic and agent thread separation.

The storage key identifies the workspace, local owner and device, chat
and topic. Recipient checks run separately on restore. A new linked device
or unrelated helper leaves the list intact. A changed audience, missing
reply or replaced agent blocks restoration while keeping the entry and its
files available to the same owner for deletion. A missing DM recipient
blocks opening the editor. On the failed chat screen, the same owner can
still list or delete saved entries. One frozen member cannot
prevent an ordinary group stash. A reply matches its stored ID first, then
only an outgoing logical ID. The rendered check covers these changes and
`TestComposerOwnGroupCurrentAttempt` checks both ID paths.

Stashes stay in the web view's IndexedDB. The browser uses its site origin.
Desktop reuses the home’s saved loopback port when available
(`cmd/agentnet/app.go`, `appRunner.listen`). Android remembers and requires
its port (`AgentNetApp.kt`, `mobile/core/app.go`). A different origin or
browser profile cannot open the earlier store. Clearing site data removes it.
The renderer test simulates Android host settings. A separate Android 16
emulator check on `0538625e` used Comic in the app WebView and a synthetic
person DM on a loopback relay. Two touch-created stashes survived process
termination and removal of the source file. Both texts, the reply target
and all 1,250,021 file bytes were recovered. The three existing outbox
records were unchanged. This check did not cover a physical phone, other
skins or the release responsiveness matrix.

The offline device-history fixture rejected a stash on that build. Its
plain thread names the local device as the original host. The corrected
renderer checks the host and peer pins separately. The Chromium test
restores the text and file with both pins intact and refuses a change
to either. On Android 16 emulator `an14test` at `16e8ef34`, stashing
cleared the composer and restoring returned the exact text with the
two distinct pins unchanged. The 100 existing outbox rows stayed
identical and SQLite integrity passed. Send was visible and was not
pressed on the emulator. In the separate Chromium test, tapping Send
after restore showed the read-only notice, kept the text and file and
made no send request.

The same test changes the persisted draft revision while IndexedDB is
busy, without notifying the open window. Save keeps the committed stash
and the newer draft. Restore refuses to overwrite the newer draft or
an unseen clear. The revision check immediately precedes the write.
The two localStorage operations are not an atomic transaction.
