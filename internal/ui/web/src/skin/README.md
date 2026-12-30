# The skin layer (Comic kit)

Comic is AgentNet's default skin and the base of every **overlay skin**: a
skin that keeps Comic's whole interface (every chat, topic, agent, approval,
setting and flow) and replaces only this folder. Because an overlay is built
from the AgentNet release it names, Comic's fixes and new features reach
every overlay skin on its next build; the overlay never forks Comic's code.
This includes the existing group header's optional shared-links sheet: overlays
inherit its member-only visibility, local drafts and stale-edit protection.
Standalone skins implement that optional field on the same Host API contract.
Overlays also inherit Outbox's Scheduled, Drafts and Reminders views and its due
count. Restyle those controls without hiding them or returning reminder lists
to the top of Chats. The existing Host API supplies these views.
Whole-topic continuation also stays visible: its audience and paged snapshot
review, pause/resume/cancel status, and private completed source-location link.
Original records and running work stay at source. Queued quotations do not mean
delivered, and unavailable destination links stay disabled. Standalone skins use
the same `/api/topic/transfer/*` contract in `docs/HOST_API_ROUTES.md`.


A skin that needs a different interface altogether is a **standalone skin**
instead: its own code on the [skin contract](../../../../../docs/UI_SKINS.md)
(examples: Notebook in `examples/skins/`, Holonet, Classic and Zoom in the
agentnet-skins collection).

## What an overlay may replace

Every file here is a slot. An overlay ships any of them; what it leaves out
stays Comic's.

| File | What it is | What it must keep |
|---|---|---|
| `theme.css` | Colour, font, corner, shadow and motion tokens for light and dark (`.an-root` and `.an-root[data-theme=dark]`), the Tailwind `@theme inline` names they map to, and any styles for the [parts](#parts) | Every token Comic defines (an overlay changes values, never removes names). Text at least 4.5:1 on its surface in both themes. Movement only outside `prefers-reduced-motion: reduce`. |
| `document.css` | `@font-face` rules (and only those), with URLs under `m/fonts/` | Each face's files in the overlay's `fonts/` folder, licensed for redistribution (OFL or similar). Every package also carries Comic's `m/fonts/twemoji.woff2`: copy Comic's `"Twemoji"` face and name `"Twemoji"` in the theme's font stacks to draw emoji the same on every device (the picker then offers Emoji ≤ 15); without that face the device's emoji are used. |
| `fonts/*.woff2` | The font files `document.css` names (copied to `m/fonts/`) | Absent: Comic's Onest and Rubik are used. |
| `brand.tsx` | `skin` (manifest `id`, `name`, Settings `blurb`, `storage` key prefix, `themeKey`), `words` (headings a skin may word its own way: today `chats`) and `Mark` (44px mark in Settings) | `id` equal to the manifest's. `storage` and `themeKey` start with the skin's own id (`pulp`, `pulp.theme`), never `agentnet.`, which holds the host's skin choice and trust (Comic, built in, keeps its historical `agentnet.messenger` and `agentnet.theme`). Actions keep AgentNet's words. |
| `Avatar.tsx` | `PersonAvatar`, `AgentAvatar` (with `mood`: neutral, working, waiting, done, asleep; and an optional `device` badge), `GroupAvatar`, `Presence` | The same exports and props. An agent is drawn from its stable seed so it always looks the same; moods stay recognisable; a person's own picture (`avatarPicture`) wins over a drawing; guests keep a distinct mark. Decorative only (`aria-hidden`). |
| `SendButton.tsx` | The composer's send control | A `type="submit"` button named by `label`, `aria-disabled` while not ready or busy, keeping focus in the field on a tap, `data-part="send"`. It ends the composer's tools row (see [Composer layout](#composer-layout)): at most 44px tall on a phone and 40px from `lg`, so the row keeps its height; Comic draws an arrow, with the label's words from `lg`. |
| `TopicIntro.tsx` | What shows above a topic's messages (Comic: nothing) | Receives `TopicFacts` (title, main, state, index, at, count). Never hides or delays the messages. |
| `RequestFrame.tsx` | The frame around a request that needs someone (`tone`: act, work, quiet; `label`; `at`) | Renders `children` (who asks, what, every action) reachable: at most one explicit "open" step, never dropped or reworded. `data-part="request"`. |

An overlay may add its own files beside these (a helper module, an SVG) and
import them from its slots. It may not edit anything outside this folder.

## Parts

Elements carry `data-part` names an overlay's `theme.css` may style. They are
a contract: AgentNet keeps them on the same elements, and
`TestSkinKitPartsDocumented` keeps this table equal to the code.

| Part | Element |
|---|---|
| `rail` | The desktop navigation rail |
| `tabs` | The phone tab bar |
| `chats-unread` | The Chats item's unread badge in the rail and tabs: the unmuted count, or a dot (`data-muted`) when only muted chats are unread |
| `list` | The chat list section |
| `message-results` | Message search results under the chat list search |
| `message-hit` | One found message (opens it in its chat or topic) |
| `message-hit-text` | That found message's text excerpt |
| `list-panel` | The desktop list column (`data-hidden` while its rail item hides it; width from `--an-list-width`) |
| `list-resize` | Its separator: drag, arrow keys (Shift for bigger steps), Home/End, double-click to reset |
| `list-title` | Its heading (`words.chats`) |
| `outbox-open` | The Outbox filter inside Chats (scheduled messages, drafts, reminders): a chip on phones, a tab beside Grouped/Recent on desktops; its badge counts due reminders |
| `chat-row` | One chat in the list (`data-kind`: agent, group, person…; `data-unread` when unread) |
| `chat-title-line` | The row's first line: title, then time |
| `chat-title` | The chat's name |
| `chat-time` | When its last message arrived |
| `chat-preview` | The row's last-line preview |
| `unread` | The unread count |
| `conversation` | An open conversation |
| `conversation-head` | Its header |
| `agent-runtime` | An own agent's reported model and reasoning: in its "In this chat" row and the composer's recipients (never below the header) |
| `topic-bar` | Its topics bar |
| `topic-needs-bar` | Pending decisions in the open topic, with actions available to the current user |
| `timeline` | The message log |
| `older-history` | The row at the top of the message log for older messages still on the server (`data-state`: available, loading, failed, unavailable) |
| `message-rail` | The rail of message ticks at the log's left edge (fine pointer, 640px and wider) |
| `message-rail-line` | The rail at rest: a thin line, its child segment over the messages in view; `data-open` while the ladder is open |
| `message-rail-ticks` | Its one button: pointer height or arrow keys choose a tick (`data-rail-tick`, lit with `data-in-view`), click/Enter/Space jump |
| `message-rail-card` | The hovered or focused tick's card: first line, then the reply after it, plain text |
| `message-rail-time` | The card's sent date and time (`<time datetime>`) beside the sender |
| `message` | One message (`data-from`: me, person, agent) |
| `bubble` | Its bubble |
| `message-rows` | One author's messages in a row, with the picture's column beside them |
| `message-run` | That column; `message-face` moves inside it |
| `message-name` | The author's name over the first message of a row |
| `message-tail` | Everything under the name: bubble, files, reactions and message state |
| `message-time` | The time inside the message, with its sending mark; always visible |
| `message-face` | The author's picture beside their messages in a row; it stays in view while they scroll, at the top from `lg`, at the bottom below |
| `message-tools` | The button on a message's corner and the row it opens (emoji, all emoji, Reply, "…"); its `border-radius` sets the open row, the closed button stays round |
| `check` | The round mark of a choice in a list (a chosen person or agent); give an empty one an edge people can see |
| `youtube-preview` | A YouTube link's preview in a message: title, thumbnail, Play |
| `typing` | Who is typing |
| `composer` | The message box |
| `composer-field` | Its frame: the formatting strip (desktop), the full-width draft and the tools row |
| `composer-format` | The formatting strip (desktop: above the draft; phone: in place of the tools) |
| `composer-tools` | The tools row below the draft: Aa, file, @, emoji, then schedule (phone) and Send |
| `send` | The send control |
| `send-menu` | The desktop Send menu's chevron (Schedule…) beside `send` |
| `youtube-draft-preview` | The removable YouTube preview above the draft, sent with the message |
| `request` | A request card (`data-tone`: act, work, quiet) |
| `relay-attachment-storage` | Relay-wide attachment storage status and admin controls |
| `relay-storage-facts` | Its plain facts while Drive is connected (account, Drive space, files) |
| `agents-elsewhere` | The Agents screen's line on a phone or browser: agents run on your computers |
| `permissions-line` | The Agents screen's one line about who may use your agents, linking to Settings → Permissions |
| `screen-title` | The Requests and Agents screens' heading (its stripe is `--an-title-stripe`) |
| `attention-banner` | The "needs attention" card at the top of Chats (opens Requests) |
| `attention-count` | Its count label ("2 need attention") |
| `day-divider` | The day label between messages (Today, Yesterday, a date) |
| `settings-row` | A row of the Settings list (Profile and each section); `aria-current=page` marks the open one on a wide screen |
| `settings-tile` | A Settings section's coloured icon tile (its colour is the `--tile` property) |
| `card-chevron` | The round chevron that ends an openable Requests card |

The shared sender supports photo/video preparation and exact-original files.
Video codecs are loaded from the package's lazy `m/chunks/*.mjs` files only when
needed; overlay packages must retain every file in the generated manifest and
checksum list. Preparation stays on the sending device before ordinary staging
and encryption. Optional `host.prepareVideo` provides a local Linux fallback;
see [Host API v1](../../../../../docs/UI_SKINS.md#host-api-v1) for its bounds.

Prefer tokens over part styles, and part styles over new slots. Never hide a
control or text with a part style: restyle it. Write part styles outside any
`@layer`: unlayered rules win over Comic's Tailwind utilities, so no
`!important` is needed.

Optional layout tokens, read with a fallback so an overlay that leaves them
out keeps Comic's look:

- `--an-sidebar` (default `--an-canvas`): the desktop list column's
  background (Office draws it a shade darker than the conversation).
- `--an-timeline-max` (default `880px`): the widest the message column
  grows before it is centred with space on both sides.
- `--an-bubble-radius` (default `18px`): the corners of a picture or GIF sent
  without words, which has no bubble. Set it to your bubble's radius.
- `--an-bubble-max` (default `40rem`, from `lg`): the widest a message's
  text is. Keep a readable line (at most about 80 characters at 16px). A
  message with a table or code uses the whole column; its text still stops
  here.


A tag in a message carries `data-tag`: `you` (the reader: a solid
`--an-agent-ink` highlight with `--an-canvas` text), `person` (accent text
like a link), `agent` and `guest` (accent text on a light chip). All four must
stay readable on every bubble (`--an-mine`, `--an-theirs`, `--an-agent`).

From `lg` every message starts at the left, the reader's own too, so
`--an-mine` must differ clearly from `--an-theirs` and `--an-canvas`. Below
`lg` and on phones the reader's own messages stay on the right.

The list column's width (`--an-list-width`) belongs to the person: they drag
or key the `list-resize` separator, and AgentNet keeps it between 240 and
480px while leaving the conversation at least 440px. An overlay never sets it.

## Composer layout

The composer is one frame (`composer-field`) inside `composer`. The draft
spans the frame's full width; below it, the flat `composer-tools` row holds
Aa ("Formatting"), the paperclip ("Attach a file", which opens the file
picker directly), @ ("Mention someone") and the emoji picker, then the
schedule clock ("Schedule…", phone only) and `send`, with `send-menu` ("More
send options": Schedule…) after it from `lg`. Bring in lives in the conversation header, not the composer.

Aa toggles `composer-format` (`aria-expanded`), buttons for the same
formatting actions as the desktop selection menu and shortcuts; on a touch
screen it replaces the button that used to follow a selection. On a phone the strip replaces the file, @ and
emoji buttons in the same row and scrolls sideways; Send and the clock stay
where they were. From `lg` the strip sits above the draft, open by default;
closing or opening it is remembered on this device. A window at most 560px
tall swaps the strip into the tools row as on a phone. Every tool keeps the
field's focus and selection. A refused file or schedule tool stays
focusable (`aria-disabled`) and says why in the composer's status line;
formatting buttons are dimmed and titled "Select text to format" until text
is selected.

Overlays may restyle these parts; keep every control reachable and the
send control's slot contract above.

## Build an overlay

From an AgentNet checkout at the release the overlay names:

```sh
SKIN_OVERLAY=path/to/overlay SKIN_OUT=path/to/package SKIN_MANIFEST=path/to/skin.json \
SKIN_ID=pulp SKIN_NAME=Pulp SKIN_AGENTNET=v0.8.25 \
SKIN_LICENSES=path/to/LICENSES.txt SKIN_SUMS=path/to/SHA256SUMS \
sh internal/ui/web/build.sh
```

The package is complete (`skin.json`, `entry.mjs`, `style.css`,
`document.css`, `m/`) and installs like any other. The build is
deterministic: the same overlay on the same AgentNet commit gives the same
bytes. The agentnet-skins collection runs this for every overlay skin.

## Kit roles

Comic's `styles.css` gives these roles a default on `.an-root` (inside
`@layer base`) and maps them to Tailwind names, so an overlay that leaves
them out keeps working; an overlay's `theme.css` sets its own values
(unlayered, so they win):

| Token | Tailwind | Default | What it is |
|---|---|---|---|
| `--an-on-danger` | `text-on-danger` | light `#FFFFFF`, dark `var(--an-on-fill)` | Text on a `bg-danger` fill (count badges). At least 4.5:1 in both themes. |
| `--an-on-agent-fill` | `text-on-agent-fill`, `bg-on-agent-fill` | `var(--an-ink)` | Text on the selected Appearance card (`bg-agent-fill`); its check is drawn `agent-fill` on this colour. |
| `--an-title-stripe` | `bg-title-stripe` | light `var(--an-act)`, dark the same at 35% | Comic's highlighter under the Chats, Review and Agents titles. `transparent` removes it (Office). |
| `--an-ok-ink` | `text-ok-ink` | (a theme token) | Also the delivered tick, which sits inside `[data-part=bubble]`: a skin whose own bubble needs another tick colour sets `--an-ok-ink` on `[data-part=message][data-from=me] [data-part=bubble]`. |

**Theme previews.** Settings → Appearance draws each theme with the skin's
own tokens inside `[data-theme-preview=light]` and `[data-theme-preview=dark]`.
Write the light block as `.an-root, .an-root [data-theme-preview=light]` and
the dark block as `.an-root[data-theme=dark], .an-root [data-theme-preview=dark]`;
a theme that doesn't gets the kit's fixed Light and Dark swatches (Comic's
original colours, in `styles.css` `@layer base`; a skin's own unlayered
selectors override them), so the two previews always differ.

## Type and targets

These hold in every overlay (an overlay changes faces and colours, not the
floors):

- Body text 16px on every width; message text never smaller.
- Readable secondary text at least **14px**: previews, status lines, reply
  excerpts, settings hints, labels and tags.
- **13px only for timestamps and count badges**, with tabular figures
  (`tnum`), and a timestamp's full date and time in its `title`.
- Two families: a text face and a display face. A third needs a documented
  reason in the skin's README (Pulp's typed message slips).
- Targets: at least 44×44px on a touch screen or coarse pointer (phones
  included, and hybrids with any touch input); only where every pointer is
  fine (the `fine-only:` variant) at least 32px, and 40px for the composer's
  tools row and Send; never under 24px.
