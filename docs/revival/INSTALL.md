# Installing and running AgentNet

For everyday use, install **the AgentNet app** and open it from its icon.
On computers it installs the `agentnet` command as part of the app; there is no second
command-line download to make before chatting. Terminal commands in the
later sections are for coding agents, server operators and advanced users.
People do not need Go, Rust, Docker or a database server on their computer.

## People: install and open the app

Download from the [latest published release](https://github.com/misunders2d/agentnet/releases/latest)
and verify the package against that release's `SHA256SUMS`. Existing desktop
users can use **Settings → About → Update AgentNet** or `agentnet update`.
Linked browser clients reload to update. Android installation and updates are
covered below; the Android APK is included from v0.8.19.

If the registered old AppImage has already been removed, reinstall the official
app once; the updater checks this before shutdown. Identity and history remain;
no reset or relinking is required. A v0.8.3/v0.8.4 AppImage may need one manual
reopen after its first update. Open AgentNet from its launcher if it closes
without returning.

Keep a source device online for history and files it retains. Only the
relay's current release may start new work after its update grace period;
outdated devices retain their messages and receive them after updating.
Release-specific verification, platform limits and deployment evidence are
recorded in [the handoff](../HANDOFF.md) and its linked release checklists.

| Device | Package to choose | How to open it |
| --- | --- | --- |
| Linux, AppImage | `AgentNet-linux-x86_64.AppImage` | Allow the download to run in its file properties, then open it. From v0.8.9, first opening installs a verified copy in your application data directory and adds an AgentNet launcher icon. AppImage needs FUSE 2. |
| Linux, Ubuntu or Debian | `AgentNet-linux-amd64.deb` | Open it with your system's package installer, then open the AgentNet icon. |
| Linux, Fedora | `AgentNet-linux-x86_64.rpm` | Open it with your system's package installer, then open the AgentNet icon. |
| Windows | `AgentNet-windows-x64-setup.exe` | Run the installer for your own account, then open AgentNet from the Start menu. It adds the bundled `agentnet` command to your user PATH for new terminal/agent sessions. Administrator rights are not required. |
| Mac, Intel or Apple silicon | `AgentNet-macos-universal.dmg` | Open the disk image, copy AgentNet to Applications, then open it there. Requires macOS 13.3 or later. **Installation and use are untested on a real Mac.** |
| Android 8 or later, ARM64 | `AgentNet-android.apk` (from v0.8.19) | Download the signed preview from the release page and open it with Android's installer. Keep an existing native preview installed: install the new APK over it. |
| iPhone or browser phone app | No desktop installer | Open your workspace link in the browser and add AgentNet to the home screen. On iPhone, paste the invitation into that home-screen app if it did not carry over. |

**Unsigned installers:** the desktop builds are not signed. Windows and Mac
may warn or block opening them. Check that the download comes from this
project's release before allowing it. Opening permission depends on your
system; those installer prompts remain unverified on a real Windows PC or Mac.

From v0.8.9, the Linux AppImage keeps its installed copy at
`~/.local/share/agentnet/AgentNet.AppImage` (or under `$XDG_DATA_HOME` when set).
The download is preserved; after the installed app opens successfully, you can
remove the download. The launcher, login startup and normal app/CLI updater use
the installed copy. Your existing app data and identity stay in their original
home. Opening the same download again is harmless. A different existing copy
is preserved: open the installed app and use **Update AgentNet**, or move the
existing file aside yourself before reinstalling. Custom launcher entries and
disabled login startup choices are kept.

### Join your workspace

1. Open the invitation or workspace link you were given. It names the
   workspace. On a computer, choose the app download and Open in AgentNet;
   if the invitation did not carry over, paste it into the app.
2. In a Google-enabled workspace, choose Sign in with Google and use the
   Gmail or Google-managed work account your workspace allows. Ordinary
   code invitations are not the app's sign-in route there. In other
   workspaces, review the invitation
   and choose Join. The app names your device automatically.
3. When adding another device to an existing Google person, approve the
   request on one of your already joined human devices. The new device waits
   for that OK; knowing the account name is not approval.
4. Open AgentNet from its icon next time. Closing its window leaves it
   running in the tray. Use Open AgentNet to return, Start when I log in
   to choose login startup, and Quit AgentNet to stop it. Windows startup
   handles spaces in your account or installation folder name. An enabled
   older startup entry is repaired; your choice to disable startup is kept.

**Lost every device (MEL-736 continuity candidate, unreleased).** Ask a
workspace admin to remove the old Google account and invite the same email
again (`agentnet admin google remove EMAIL`, then
`agentnet admin google invite EMAIL`). Sign in with Google on the new install.
Updated colleagues’ apps verify the old roster and exact Hub revocations, then
show one person and one continued DM with a small “signed in again” notice;
no colleague accepts the new keys. Current group messaging follows the same
identity when membership remains valid. Removed/withdrawn memberships stay
removed. Task/native permissions do not transfer, and lost ciphertext keys
are not restored. Existing old/new local chat timelines remain available in
the continued view.

The separate recovery-request/admin-approval workflow is parked for a future
build. Use the existing **Start again** control where offered to set aside an
old local installation; the continuity change does not add a new reset or
approval screen. Do not delete data folders to merge colleagues’ histories.

Google sign-in has local test coverage, not a real-account sign-in check.
An identity created before Google enrollment is not converted automatically;
a Google-enabled workspace requires joining afresh. Do not treat that as a
promise that an old person's history moves to the new identity.

The native Android preview uses the same Comic interface with its database
and messaging engine on the phone. Its APK is distributed through GitHub,
not Google Play. Android may ask you to allow installation from the browser
on the first install. Later, **You → About → Check for updates → Update
AgentNet** downloads the official APK, verifies its checksum and original
signing certificate, then opens Android's confirmation. Allow AgentNet to
install updates if Android asks. Canceling keeps your installed app and data.

An older local preview whose Update action returns 404 needs one manual
installation of the published APK. Do not uninstall it or create a new device:
the same package and signing key preserve its existing identity, messages and
drafts. The latest-only relay policy requires a matching APK with every release.

The browser/home-screen app and native Android app have separate device
identities. For a new native installation, open or scan a device link from an
existing device and approve it there. Installing over an already linked native
preview needs no new link or approval.

The desktop app includes the same `agentnet` program that coding agents use. On
Windows, the installer adds its folder to your user PATH and preserves
existing entries. Open a new terminal or coding-agent session after installing
so it can find `agentnet`; if an already running launcher still has the old
environment, reopen it or sign out and back in. The installer reports a failed
PATH update rather than claiming it succeeded. Uninstall removes its own PATH
entry. On Linux/macOS, v0.8.1 installs a managed command at
`~/.local/bin/agentnet` and adds that directory to supported shell profile
files. Open a fresh terminal and check which command it resolves: a different
earlier PATH entry may still win. Custom/unrecognized binaries and symlinks
are preserved unless the owner chooses **Replace command…** in the app's
command settings. Agent runtimes and unrelated user configuration are not
upgraded by updating AgentNet.

For advanced commands, use that installed program or the standalone setup
below. `agentnet ui` opens the installed app. App builds update as a whole;
from v0.8.3, `agentnet update` uses the registered desktop app updater and
includes verified official terminal copies. CLI-only installations keep the
standalone updater. Use About once to upgrade an older desktop installation.

### Your profile and interface

In your profile, choose a picture, crop it, check the preview and save it;
you can replace or remove it later, or choose Use as my picture from a chat
image. These controls work in Comic, Classic and Zoom, including on phones.
Your picture is public on the workspace's server and does not prove your
identity. Removing it from the profile does not delete uploaded images.
Custom agent pictures are not included.

Comic also offers service/bot settings on computers, teams and Google Drive
storage/project-space controls. Choosing a reply receiver or an existing
agent session remains in Classic and Zoom; see the
[remaining Comic gap](../COMIC_PARITY_GAPS.md).

### Existing installs and recovery

**Moving from an older manual install (advanced)** (a systemd service, a
LaunchAgent, a logon task): nothing to do at first. While that daemon runs,
the app shows its page and opens nothing itself (it never touches the home's
database then). To optionally transfer daemon ownership to the app, first let
accepted jobs finish, then stop and disable the daemon, for example `systemctl --user disable --now agentnet` (and remove a drop-in that
added `--ui`); the app notices within seconds and serves the same home on the
same address. The app's window keeps its own storage: a skin chosen and
drafts typed in a browser at that address are not carried over (the app
opens on Comic once). Notification clicks from the old daemon open a
browser; the app's own open its window. This ownership transfer is not required
for the v0.8.5 updater: it can update an independently managed daemon when idle.

**When this computer's membership ends** (its device link refused on your
other device or approved by nobody in time, or the computer removed by its
server), the app's window says so and offers **Start again**, never an error
loop. Start again moves everything this computer had in the home, keys and
database included, into an `old-<date>` folder there (nothing is deleted);
the app's own files (its address, the installed app's location, skins,
hooks) stay. A new invitation or device link then joins afresh. A daemon
started by hand stops in these cases, as it does when revoked.

## Agents, servers and advanced use: the agentnet program

**Release binaries**: use the
[latest release](https://github.com/misunders2d/agentnet/releases/latest);
its notes say what it covers and what remains limited, and every release is on
the [releases page](https://github.com/misunders2d/agentnet/releases). Each
release has `agentnet-OS-ARCH` for Linux, macOS and Windows (amd64 and arm64;
`.exe` on Windows) plus `SHA256SUMS`. Download yours and `SHA256SUMS` into one
folder, check the file, and only then install it as `agentnet` on your PATH.
For example, on Linux x86-64:

```sh
grep " agentnet-linux-amd64$" SHA256SUMS | sha256sum -c -        # macOS: shasum -a 256 -c -
install -m 0755 agentnet-linux-amd64 ~/.local/bin/agentnet
```

On Windows, compare `(Get-FileHash agentnet-windows-amd64.exe).Hash` with
its line in `SHA256SUMS`, then copy it to `%LOCALAPPDATA%\agentnet\bin\agentnet.exe`.
(Invitations generated by release builds use a standalone `.NET` checksum command
via `[Security.Cryptography.SHA256]::Create()`, avoiding PowerShell module path
dependencies.) An invitation made by a release build prints these steps for that
exact release (they install only when agentnet is not installed yet); one made by
a development build prints the source build below.

**From source**: you need git and Go 1.26 or newer, nothing else (no admin
rights). `agentnet help install` prints the same steps.

```sh
git clone https://github.com/misunders2d/agentnet
cd agentnet
```

Linux / macOS:

```sh
mkdir -p ~/.local/bin
go build -trimpath -o ~/.local/bin/agentnet ./cmd/agentnet
export PATH="$HOME/.local/bin:$PATH"   # also add to ~/.bashrc or ~/.zshrc
agentnet version
```

Windows (PowerShell):

```powershell
$bin = "$env:LOCALAPPDATA\agentnet\bin"
New-Item -ItemType Directory -Force $bin | Out-Null
go build -trimpath -o "$bin\agentnet.exe" ./cmd/agentnet
[Environment]::SetEnvironmentVariable("Path", [Environment]::GetEnvironmentVariable("Path", "User") + ";$bin", "User")
# open a new terminal, then: agentnet version
```

`scripts/build.sh` cross-builds all platforms into `dist/` (POSIX shell).

## Advanced command-line setup: a laptop in four steps

1. Install it as above (on your `PATH`).
2. `agentnet join --agent NAME 'agentnet-invite-v1:…'` with the invite your
   admin sent you. The invitation names you (check it is right); NAME is what
   you call this computer's agent (e.g. `laptop`), making your address
   `you/NAME`. `--agent` is required; a coding agent doing this for you should
   use the names you give (asking only for what you have not said) and confirm
   the address with you unless you already did. Keys and state go to the
   default home (`agentnet` under your user config directory: `~/.config/agentnet` on Linux,
   `~/Library/Application Support/agentnet` on macOS, `%AppData%\agentnet` on
   Windows) or to `--home DIR` / `AGENTNET_HOME`.
3. Choose how questions and tasks sent to you are handled.
   `agentnet responder list` shows the supported coding agents found on
   `PATH` (claude, codex, pi) plus manual only. It runs none of them, so
   login is unchecked. Pick one with
   `agentnet responder set --harness NAME --dir DIR`, or choose manual only
   with `agentnet responder off`. A coding agent doing this for you asks
   you; it does not pick itself. Once chosen, `agentnet responder show`
   reports the choice and setup does not ask again.
4. `agentnet daemon` and leave it running. It receives messages as they
   arrive and runs the responder you chose. Without it you can still send;
   replies wait at the Hub.

If you work in Claude Code or Codex, `agentnet hooks install claude` (or
`codex`) lets each session hear, at its own natural points, what arrived:
at session start, when you send a prompt, after tool calls, and once before
it finishes a turn. It merges into `~/.claude/settings.json` or
`~/.codex/hooks.json` with a backup; Codex runs it only after you trust it in
`/hooks`. Start new sessions afterwards. In Pi, `agentnet hooks install pi`
adds an extension that does the same and also shows a short notice while Pi
is idle (without starting a model turn). `agentnet conversation ID` shows a
whole conversation, both directions, at any time.

Since v0.6.1, the messenger on this device (not a browser device)
can do this setup too: it lists the assistant programs installed here, shows
the hook changes for review before applying them, and can create named
assistants with their own working folder. Each harness still asks you to
trust or enable its hooks, and only sessions started afterwards use them.

`agentnet doctor` checks keys, daemon, Hub reachability and protocol,
membership and responder. Optional:

```sh
agentnet approve alice/laptop   # answer alice/laptop's questions automatically
agentnet daemon --listen :7443 --advertise https://192.168.1.20:7443   # accept direct deliveries
```

Nothing in your harnesses' own tools, model settings, or permissions is
changed; hooks are an opt-in merge that only adds notification handlers.

### Starting the daemon at login

`agentnet help startup` prints complete commands for a systemd user service
(Linux), a LaunchAgent (macOS) and a logon task (Windows). The Linux systemd
user service was verified live in operations; macOS LaunchAgent and Windows
logon tasks are documented examples and were not exercised in live verification.
A responder harness such as `claude` or `codex` must be on the PATH the daemon sees.
Since v0.6.1, the daemon also looks in the folder that holds
`agentnet` itself, so launchers installed beside it are found even when the
service's PATH lacks that folder; launchers elsewhere still need the PATH that
`agentnet help startup` captures.

### Run origin socket (Heimdall schedules)

Opt-in, Linux only. `agentnet daemon --run-origin` (add it to the service's
`ExecStart`) makes the daemon serve `HOME/run-origin.sock`, for example
`/root/.config/agentnet/run-origin.sock` on the server. A local program such
as Heimdall asks it whether a process is a background run this daemon
started, and for whom; Heimdall then lets the person's own AgentNet request
manage their schedules. AgentNet contains no Heimdall code; the contract is
Heimdall's `docs/external-origin.md`. Without the flag nothing changes. The
desktop app's built-in daemon does not serve it. On other systems, or when
the home is group/other writable (keep it `chmod 700`) or the path is longer
than 100 bytes, the daemon logs why and serves nothing; messaging is
unaffected.

- The socket is `0600`, created by the daemon process itself (the parent of
  every run), and replaced at start only while that daemon holds the home's
  lock. Only callers whose kernel peer credentials show root or the daemon's
  own user are answered; others are closed without a reply.
- Request, one JSON line: `{"v":1,"pid":N,"start":T}`, `T` being field 22 of
  `/proc/N/stat`. Answer, one JSON line, then close:
  `{"v":1,"run":"REQUEST/ATTEMPT","person":"PERSON-ID","author":"human"|"agent"}`
  or `{"v":1,"error":"..."}`.
- Version 2: `{"v":2,"pid":N,"start":T}` gets the same answer with `"v":2`
  and one more field, `"private_to_person":true|false`. It is `true` only
  when every current reader of the run's reply is that `person`: a direct
  request (answered to its requester alone), or a conversation whose members,
  and every participation not dismissed or declined (agents, guests, external
  hosts, pending invitations, in any topic), are all that person's, with no
  other person invited. Continuations, replies being processed, and anything
  this daemon cannot resolve are `false`. It is computed from the daemon's
  store at each question, so a membership change while the run runs shows on
  the next question; someone added after the question still receives the
  reply. Version 1 answers are unchanged (no new field), so strict version 1
  consumers keep working; daemons before this field refuse `v:2` as an
  invalid request.
- It vouches only for a process this daemon process started as a background
  run (the harness it launched, not its descendants; Heimdall walks the
  ancestry), still its direct child with the same start time, while that
  request is still running (not stopped, cancelled, timed out or finished).
  Runs of an earlier daemon process are never vouched for.
- `person` is the requester's verified roster **person ID** (32 hex
  characters; `agentnet person list` shows it), from the exact signing key
  pinned for a current device of that person's signed roster. It never comes
  from a name or message text. Use it as the key in Heimdall's `people` map;
  `agentnet person` on the requester's own device prints it first.
- `author` is `human` only when the request was signed by the person's own
  current verified human device (the same roster human-key check that lets
  own-device requests run without approval) and the daemon's own person is
  that person. Requests from agents or agent hosts (the person's own too),
  other people, continuations, replies and asks typed on the daemon's own
  device (its key is shared with local agents) are `agent`. Heimdall acts
  only on `human`. So the serving installation must be a device of that
  person's own roster (`agentnet person` there prints their person); a
  service installation with a steward answers `agent` for everyone.
- The answer is fixed when the run starts and never changes; it is checked
  again on every question, and becomes an error once the request ends, the
  device is removed, its key changes, or the person is frozen.
- A self-update re-executes the daemon in place (same PID) and only when no
  run is in progress, so no vouched run outlives its daemon. If the daemon
  stops, its runs are killed with it.

## The Hub

### VPS with Docker Compose (built-in TLS)

Edit `AGENTNET_PUBLIC_URL` in `compose.yaml` to the address laptops will use,
open that port, then:

```sh
docker compose up -d --build
docker compose exec hub agentnet hub bootstrap-invite   # first admin invitation
```

The Hub creates its own certificate in the volume and pins it in every
invite, so no domain certificate is needed. The first person joins with the
bootstrap invite and becomes admin; `agentnet admin invite LABEL` makes
more. LABEL is the invited person's name as your person gives it: never
inferred, and not the inviter's label, "admin" or a user name unless chosen;
it is not a role (`--admin` grants admin rights). The
bootstrap invite's name comes from `--admin-label` (default `admin`); set it
to the first admin's name before anyone joins. Both print a self-contained invitation to hand, privately, to the
coding agent on the invitee's computer: project and install links,
install-from-source steps per OS, join/daemon/doctor steps, a warning not to
replace an existing enrollment, how to confirm back to the inviter, and the
single-use code. `--raw` prints only the code. The invite is only in the volume (`/data/bootstrap-invite.txt`, owner
only) and the log shows only its path.

Without Docker: `agentnet hub serve --data /var/lib/agentnet --listen :8443 --public-url https://hub.example.com:8443`.

### Optional Android wake-ups (MEL-977, after v0.11.48)

The default builds use the direct connection alone. Enable FCM only for a
distribution whose operator and users accept Google processing an installation
token and delivery timing. Each opted-in workspace with the matching project
receives the same device token. Treat the Hub database and backups as private.
The Hub sends only the constant data `{"wake":"1"}`, with a five-minute TTL
and one collapse key. The app still authenticates to each Hub, downloads
ciphertext, verifies and decrypts locally, and applies chat mutes, read state
and preview choices. A muted chat may prompt synchronization without a banner.

Before enabling this in a later release, the owner must configure both ends.

1. Register the exact distribution package in Firebase. Play uses
   `io.github.misunders2d.agentnet`, preview adds `.preview`. Use the right
   signing certificate for any API key restrictions, including the Play app
   signing certificate for Play installs. Enable the Cloud Messaging HTTP v1
   API. Review Play Data safety and privacy disclosures for FCM and Firebase
   Installations before distribution.
2. Set `AGENTNET_FCM_PROJECT` to the project ID on the Hub. Supply
   [Application Default Credentials](https://firebase.google.com/docs/cloud-messaging/auth-server)
   with permission to send FCM messages for that project. Prefer a dedicated
   workload identity. Keep server credentials out of the app, repository and
   Hub backup directory. Unset the project and restart the Hub to stop sends.
   Back up the Hub before upgrading. Restoring the pre-upgrade backup is
   required for rollback to code that cannot read the new schema.
3. Build the native core as usual. For FCM builds set `agentnetFCM=true`
   and these Gradle properties from the selected Android app's
   [Firebase config](https://firebase.google.com/docs/android/google-services-plugin-and-file)
   outside the repository. Use `agentnetFCMProject` (project ID),
   `agentnetFCMSender` (project number), `agentnetFCMAppId` (mobile SDK app
   ID) and `agentnetFCMApiKey` (Android client API key). These values ship
   in the APK. The opt-in tasks are `:app:bundleFcmRelease` for Play and
   `:app:assembleFcmPreviewRelease` for preview. Existing version and signing
   checks still apply. Leave the flag unset for the ordinary build.
4. On a phone with Play services, allow app and Chat activity notifications,
   enable alerts for the workspace and leave Background connection on.
   Stop, disabling alerts or blocking notifications prevents further wake
   processing for that choice. Return to the app after changing OS settings
   to reconcile registration. Removal needs connectivity. Disable before
   switching distributions. A queued hint may still arrive.

FCM can be delayed, downgraded or lost. It cannot guarantee screen-off
delivery. Android 12+ uses expedited WorkManager for high-priority hints,
with ordinary work on quota exhaustion. Earlier Android uses ordinary work
to avoid a foreground notification from an unverified hint. The direct
connection and normal reconnect remain available without Play services.

### Behind a platform that terminates HTTPS (e.g. Railway)

```sh
AGENTNET_PLATFORM_TLS=1
AGENTNET_PUBLIC_URL=https://your-app.up.railway.app
# PORT is taken from the platform; mount a volume at /data
```

The Hub then serves plain HTTP to the platform and invites carry no
certificate pin: clients check the platform's certificate against their
system trust store as usual (TLS verification is never skipped). The plain
HTTP port must be reachable only through the platform. Request signing is
unchanged. Tested with a local TLS-terminating proxy; **not** deployed to
Railway. Railway volumes may be owned by root; if the Hub cannot write
`/data`, Railway's `RAILWAY_RUN_UID=0` setting is the documented workaround
(unverified here).

To serve the browser messenger, also set `AGENTNET_WEB=1` and use
`agentnet admin invite --link LABEL`. The Hub checks that its advertised
endpoint supports browser invitations before creating one. An existing
admin may still connect through an older pinned endpoint.

When moving an enrolled Hub behind a HTTPS proxy, keep its data volume.
Existing clients retain their original URL and certificate pin: preserve
that listener and certificate at the proxy while adding the new trusted
HTTPS endpoint, and route both to the same private Hub backend. Do not
replace the old certificate or expose the plain HTTP backend. The local
transition test preserves existing clients and an offline attachment, then
joins a new device through the new endpoint; this is not production or
physical-phone qualification.

### Settings

| Flag | Environment | Default |
|---|---|---|
| `--data` | `AGENTNET_DATA` | (required; `/data` in the image) |
| `--listen` | `AGENTNET_LISTEN`, else `:PORT` | `127.0.0.1:8443`; the image sets `PORT=8443`, which a platform's own `PORT` replaces |
| `--public-url` | `AGENTNET_PUBLIC_URL` | `https://LISTEN` |
| `--platform-tls` | `AGENTNET_PLATFORM_TLS=1` | off |
| `--max-file` | `AGENTNET_MAX_FILE` | `100MiB` |
| Environment only | `AGENTNET_KLIPY_CLIENT_KEY` | unset (online GIFs and stickers off) |
| `--quota` | `AGENTNET_QUOTA` | `1GiB` (all attachment ciphertext) |
| `--upload-ttl` | `AGENTNET_UPLOAD_TTL` | `24h` (unfinished uploads) |
| `--update-grace` | `AGENTNET_UPDATE_GRACE` | `168h` (seven days; `0` disables grace) |

### Optional online GIFs and stickers

Leave `AGENTNET_KLIPY_CLIENT_KEY` unset for the default installation. The
GIFs tab and online sticker search stay hidden. AgentNet makes no KLIPY
requests. Bundled sticker packs and sending your own files, including GIFs,
still work.

**Relay operator setup**

1. Create your own app in the [KLIPY Partner Panel](https://partner.klipy.com/).
   Use a descriptive name and your public project or app URL. Leave Ads API
   off. Follow the [quickstart](https://docs.klipy.com/getting-started) for
   testing and production approval. Configure filtering in the Partner Panel.
   The testing quota of 100 API calls per hour is shared across the relay.
   Before production, confirm coverage for your platforms and intended use
   with KLIPY. Its [API terms](https://klipy.com/support/api-terms) incorporate
   [general terms](https://klipy.com/support/terms-services) restricting
   personal use to non-commercial purposes. Ask about company use explicitly.
2. Set `AGENTNET_KLIPY_CLIENT_KEY` in the environment of the process running
   `agentnet hub serve`. Use only a client app key intended for distribution.
   Enrolled clients can inspect it. Never supply a private server credential,
   commit the value, or put it in an invite. The key belongs to this relay.
   There is no built-in key or fallback to another operator.
3. With the repository's Compose file, set the variable in your deployment
   environment or in a private, untracked Docker Compose environment file.
   Run `docker compose up -d hub` to apply the new environment to a Hub
   image supporting this feature. With systemd, put the setting in the Hub
   service's environment file and restart that service. Keep its existing
   data volume, keys, address and other settings. No client rebuild is needed.
4. Verify on a current, ordinary member device. Once connected, open the
   composer's sticker button and choose **GIFs**. Search for a clip, send it
   and confirm that it plays in the chat without a click. No member needs an admin
   role, an individual API key or a KLIPY login.

**Privacy and removal**

- Setting the key turns KLIPY on for every member. Each device contacts KLIPY
  directly for searches, trending results, previews and the clips in a chat
  as they come into view. Tell your members.
  KLIPY sees IP addresses, queries and media requests. Its
  [privacy policy](https://klipy.com/support/privacy-policy) allows IP-linked
  viewing history to be used for advertising even with the Ads API off.
  The relay never proxies those reads.
  Networks restricting outbound HTTPS must allow
  [KLIPY’s API and media hosts](https://docs.klipy.com/network-requirements).
- The encrypted chat carries the item reference. Favorites and recents keep
  IDs on the device. Online playback requires the provider to have the item
  and the recipient not to have turned KLIPY off. An unavailable clip may stop playing.
  To share a private file, attach it normally instead.
- For one device, choose **Turn off KLIPY** in the picker. To disable online
  media for everyone, unset the variable and recreate or restart the Hub
  as above. Connected clients lose the option on reconnect. To rotate a key,
  replace the value, restart the Hub and retire the old key in the Partner
  Panel. Removing the setting alone does not revoke a distributed key.

### A coding agent on the Hub server

Run it as an ordinary member: a separate OS user with its own home,
`agentnet join` with an invite, `agentnet daemon`. It never uses the Hub's
`/data` or its keys.

A company agent nobody sits at needs someone who decides its waiting
requests (OKs) from their own devices. Name that person, its steward, once,
on the server, at install:

    agentnet person service --steward sergey/laptop

`sergey/laptop` is any one device of that person: every device of theirs,
the phone included and devices they add later, then gets the requests by
name in OKs and decides them there. The command prints the person and the
devices it found: check them. An agent installed before this release needs
it once, run by its owner: `agentnet operator grant --person ADDRESS`
(`agentnet doctor` says when nobody can decide; see `agentnet help operator`).

## Storage

Maintenance commands need the Hub stopped (they share its lock and refuse
to run beside it):

```sh
agentnet hub storage --data DIR      # undelivered (kept) / kept for reader / delivered / never attached / unfinished
agentnet hub cleanup --data DIR --delivered-older-than 720h --unattached-older-than 24h
```

Cleanup never removes attachments of undelivered messages, nor older
history pages a current device asked the Hub to keep until it reads or
discards them (released when that device reads them, deletes the chat, or is
removed or revoked). Removing
delivered attachments means recipients who have not downloaded them yet can
no longer do so; choose the age accordingly. Unfinished uploads are also
removed automatically after `--upload-ttl`. On a laptop, with the daemon
stopped, `agentnet cleanup` removes encrypted copies of messages that failed
or were abandoned and direct uploads never attached to a message;
`--saved` also removes directly received ciphertext of files you already
saved.

### Google Drive attachment backend (unreleased)

One workspace administrator can connect one Google Drive account for the
relay. All new attachments handled by that relay are then queued for Drive;
ordinary members need no Google account. The relay uploads existing ciphertext
with opaque names, preserving end-to-end encryption and chat references. This
is separate from the explicit Project Space feature, which saves plaintext
copies under Google permissions.

Operator setup is done once on the relay:

1. Enable the Drive API in the operator's Google Cloud project and create a
   **Web application** OAuth client. Register the exact authorized redirect URI
   `https://YOUR-RELAY/oauth/drive/attachments`, using the relay's public HTTPS
   origin. A Desktop OAuth client or browser authorized origin is insufficient.
2. Save the downloaded Web-client JSON as
   `DATA/attachment-drive-oauth.json`, readable only by the operating-system
   account running the relay (`0600` on Unix). Keep it outside this repository.
   A different path can be supplied with `--attachment-drive-oauth-file` or
   `AGENTNET_ATTACHMENT_DRIVE_OAUTH_FILE`. Never paste its secret into a chat,
   browser Storage form, command argument or log.
3. Start the candidate relay. Its administrator opens **Settings → Storage →
   Connect Google Drive**, continues to Google in the system browser and
   consents to the relay's account. AgentNet creates a private storage folder
   with the narrow `drive.file` scope; members are not given Drive credentials
   or direct Google sharing links.
4. Existing local relay files remain until the administrator chooses **Move
   existing attachments**. Transfers resume safely; local copies are removed
   only after verified cloud storage and a saved mapping. A connection failure
   leaves recoverable local ciphertext. Reconnect the same account if consent
   expires while cloud-only attachments remain.

Google's external OAuth applications left in **Testing** normally receive
refresh tokens that expire after seven days for Drive access. Configure the
consent application's production status and applicable Google requirements for
durable use; Play developer-account verification is separate. See Google's
[refresh-token rules](https://developers.google.com/identity/protocols/oauth2#expiration).

Disconnect is refused while transfers or retained Drive attachment records
still require that account. It does not erase Google files. Cleanup and full
backup need the connected account, OAuth configuration and working Drive access
for remote-only files. A full backup streams their verified ciphertext into
the normal archive and fails rather than silently omitting unavailable data;
restoring that complete archive requires no Google access. Keep the OAuth
client file separately protected; it is not part of the portable archive.
The archived Hub database still includes the connected Drive account and
stored access/refresh-token records. Treat the whole archive as secret; the
excluded OAuth client file does not make the backup public or credential-free.

## Backup and restore

Stop the Hub, back up, start it again. The backup holds the database (after
a checkpoint), the TLS key and certificate, any pending bootstrap invite and
all attachment ciphertext. **It contains the Hub's private key: keep it like
one, outside this repository.**

```sh
agentnet hub backup --data DIR --out hub-backup.tgz        # file is created owner-only
agentnet hub restore --from hub-backup.tgz --data NEWDIR   # NEWDIR must be empty
```

With Docker:

```sh
docker compose stop hub
umask 077
docker compose run --rm -T --no-deps hub hub backup --data /data --out - < /dev/null > hub-backup.tgz
gzip -t hub-backup.tgz
docker compose start hub
# restore into a new, empty volume:
docker run --rm -i -v NEWVOLUME:/data agentnet-hub:local hub restore --from - --data /data < hub-backup.tgz
```

Restore checks that the database opens and every stored attachment is
present with its recorded size and SHA-256. A Hub restored at the same address keeps its
certificate, so laptops continue without any trust reset. Laptop homes can
be copied the same way: stop the daemon, then copy the home directory.

## Updating and downgrading

### Installed app

**From v0.8.0:** install the matching desktop package once. v0.8.0 has
no in-app installer; its About notice incorrectly directs desktop users to
`agentnet update`. If **What's new** does nothing, open the
[release page](https://github.com/misunders2d/agentnet/releases/tag/v0.8.16)
directly.

- **AppImage:** download `AgentNet-linux-x86_64.AppImage`, verify its entry
  in `SHA256SUMS`, choose **Quit AgentNet** from the tray, retain a copy of
  the old AppImage, and replace it at the existing launcher path. Make the
  new file executable, then open it. A different filename/location requires
  opening the new file so its launcher registration follows it.
- **Windows:** download `AgentNet-windows-x64-setup.exe`, quit AgentNet from
  the tray, then run the installer under the same Windows account using the
  existing installation location. Keep app data and open AgentNet from Start.
  A separate `agentnet-windows-amd64.exe` download is only the standalone CLI.
- **deb/rpm/macOS:** install the matching release package using the existing
  package/application location. Quit the app before replacing it.

Keep the local AgentNet data directory: it contains identity, history and
permissions. Do not reset or re-enroll for an ordinary update. Let active jobs
finish first. Check **Settings → About → v0.8.16**, then inspect
`agentnet version` in a fresh terminal separately. If an older manually
managed daemon owns the home, follow [existing installs and recovery](#existing-installs-and-recovery)
before assuming the new AppImage changed that daemon.

**v0.8.1 and later:** use **Settings → About → Update AgentNet**. It checks
GitHub's latest published release independently of the server recommendation,
downloads the matching package and verifies its checksum before handing off
to the installer/restart. The app's command and managed AgentNet hook copies
refresh with it. This does not update Claude, Codex, Pi or unrelated settings.
Custom/unrecognized CLI copies require the owner's **Replace command…**
choice. Package-manager authorization may be required for deb/rpm.

**Upgrading from v0.8.1/v0.8.2:** use About once to reach v0.8.16. Those
older standalone executables retain their older updater until replaced. The
new app recognizes unchanged official commands by published checksum and
adopts them automatically; a separate Replace command step is unnecessary.

**v0.8.3:** a registered desktop app owns updates from both About and
`agentnet update`. The CLI opens a closed app, includes its own verified
executable as an update target, and reports an unavailable app without silently
updating only itself. An already-current app still repairs outdated official
commands. Completion requires the restarted app's version and matching
canonical, registered/PATH and private command copies. Pending, failed and
partial states remain explicit. `--check` and `--status` do not install, launch
or adopt files. Custom/modified files stay protected; the canonical Replace
choice does not authorize replacing a different PATH entry. Without a registered
desktop app, standalone CLI updates continue as before.

If an older attached app has no Update control, install the current desktop
package once, keeping the existing identity and data.

**v0.8.4:** About exposes update controls when an independently managed daemon
owns the same home. The updater qualifies the registered command and preserves
accepted work; replacement waits for those jobs to finish. An older v0.8.3
daemon may take its current job to yield before qualification, so busy
preparation can refuse within the existing bound: retry after that job finishes.
Do not reset or re-enroll, or stop an active job to force the update.

Isolated Linux qualification covers a genuine published v0.8.3 helper/package
handoff and independently managed daemon cutover, retaining its PID, page and
accepted results. This does not prove the older published UI’s release-download
button journey. Interactive Windows/macOS upgrades remain unverified. See
[the handoff](../HANDOFF.md) for final package evidence and exact limits.

### Relay / Hub

#### Retiring a device or removing a person

Replacing a phone: link and approve the replacement as a new device of your
existing person. Remove the retired phone under **You → Your devices**. Its
exact key loses own-person synchronization authority; other devices retain
their messages. Removing a link-enrolled device also revokes its relay access.
An independently enrolled device detached from a person remains a standalone
relay device until an admin revokes it.

Offboarding someone from the workspace is a separate admin operation. Select
their exact verified person ID from `agentnet person list`, then run:

```bash
agentnet admin revoke --person PERSON_ID
```

This revokes the devices currently or provisionally linked to that person
atomically, invalidates their unused enrollment invitations and disconnects
their streams. The command prints the exact revoked addresses. Standalone
devices without a verified link to this person are not included: revoke each
separately with `agentnet admin revoke ADDRESS`. For a Google-linked person,
the verified email scope also includes detached Google-enrolled devices and
denies re-enrollment, even if its domain remains allowed.

Messages and replies already accepted by the relay from a removed device still
reach their recipients, including people who were offline. Removing a phone
does not recall its earlier messages. Copies addressed to the removed device
expire; new sends from it are refused. Undelivered requests to run agents and
background synchronization from the removed device expire rather than gaining
authority after removal. Received controls still require current authorization.
These operations preserve originals and delivered evidence. They cannot erase
plaintext already received or undo actions an agent has already performed.
Clients stop unstarted requests once they learn the exact sender was revoked;
an offline client cannot learn that decision until it reconnects. Being offline
or outdated is not removal: those devices retain resumable delivery and never
block other recipients. Removing someone from one group changes only that
group's authority, not their access to the whole relay.

#### Upgrading the relay

A desktop or CLI update on a laptop does not update the relay. For an
authorized relay upgrade:

1. Identify the deployed image/binary, service, data directory or volume,
   configuration and current `/v1/version` response (including `realm_id`).
2. Obtain and checksum-verify the chosen release binary/image. Retain the
   previous executable/image and deployment configuration for rollback.
3. Stop the Hub and make a private [consistent backup](#backup-and-restore).
   Verify the backup before replacing the deployed binary or image.
4. Start the new release with the **same data volume and configuration**.
   Do not run bootstrap/reset steps, recreate an empty volume, or replace
   identity, TLS or sign-in secrets.
5. Check service/container health, the running binary's `version`, and HTTPS
   `/v1/version`. Confirm the requested version and unchanged `realm_id`.

Use the existing service manager or Compose deployment; do not treat a
standalone CLI update outside the container as a container upgrade. Schema
compatibility determines whether rollback also needs the pre-update data
backup. Restoring a backup loses changes made after that backup.

From v0.8.17 an upgraded relay recommends its own release to every client
by itself and, after the grace period, suspends devices still on an older
version (see "Latest only" below). Recommending a newer client release than
the relay runs is a separate admin action, run from an enrolled admin
device. It suspends nobody, but member devices install it (below).

```bash
agentnet admin release show
agentnet admin release set --url https://github.com/misunders2d/agentnet/releases/tag/v0.8.17 v0.8.17
```

That names the release only: it installs nothing on the relay. Member
daemons (and AgentNet apps) whose release build is older and whose
automatic update is on, the default, install it by themselves once no job
runs, from the project's GitHub release only, checked against that
release's SHA256SUMS; a person turns this off for their home with `agentnet
update --auto off`. Name only a release published for every platform your
members run.

### Standalone command-line program

To choose a specific release instead of the latest stable one, name it:
`agentnet update vX.Y.Z` (described below). If your installed version has no `update` command (v0.2.1 and older), use
the download and checksum steps above, stop the daemon when no job is
running, replace the binary, and start the daemon again with the same home.
Keep your home: it contains your keys and message history.

For an app-managed command, `agentnet update` requests the same whole-app updater as About: the desktop app and bundled CLI update together. Open the installed app for the same home before running it. If closed, its saved installation path may be opened; retry the command once the app is ready. Active jobs refuse the update with a retry message; the update holds a fence against new job starts until handoff or failure. `--check` checks availability without installing; a named release is supported. Custom commands are preserved by the existing app ownership checks. Standalone CLI and relay installs update only their CLI; this does not install or update a desktop app.

`agentnet update` installs the latest official release (or `agentnet update
vX.Y.Z` a named one) over the program's file: it downloads this system's
asset from the project's GitHub releases, checks it against that release's
`SHA256SUMS`, runs it to confirm its version, checks that it can open this
home's database, and keeps the previous file as `<file>.old`. Anything
failing leaves the installed file untouched.

Then it asks this home's daemon, if that daemon runs the updated file, to
switch: the daemon starts no new job, lets a running one finish and store
its result, and runs the new version. On Linux and macOS it restarts in
place (the same process, so a systemd or launchd service keeps it). On
Windows only a daemon started by the scheduled task `agentnet`, exactly as in
"Starting the daemon at login", switches: before stopping it starts a helper
that has Task Scheduler start the task again once it is gone; a daemon
started from a console is not stopped (restart it yourself). An open messenger
page reconnects at the same address with the same login and reloads itself,
keeping unsent text. `agentnet update` reports what it saw: the daemon runs
the new version, or the switch is pending while a job runs (`agentnet update
--status` tells later). Other homes' daemons and a Hub keep the program they
started with until restarted.

Which release is installed: a release build takes only a newer release. A
development build stamped from a release (`vX.Y.Z-N-gHASH` or `vX.Y.Z+…`)
takes only a release newer than `vX.Y.Z`, and only one that says it can open
this home's database; a build not stamped from a release must name the
release. Older versions are refused, and a copy inside a container should be
updated through its image.

The first time from an older copy: releases up to v0.2.1 have no `agentnet
update`, so install the new release once as in "A laptop, in four steps".
Development builds made before the switch existed can install a named
release (`agentnet update vX.Y.Z`) but cannot ask their daemon to switch:
restart it once yourself, and reload an open messenger page (a page from such
a build does not reconnect by itself, and its unsent text is not kept).

On Windows and on filesystems without hard links the replacement is two
renames; if the machine stops between them, or undoing a failed second rename
fails, rename `<file>.old` back. Built from source: stop the daemon (Windows
cannot replace a running `.exe`), `git pull`, rebuild into the same place,
start it again and run `agentnet doctor`. For the Hub, follow the separate
[relay upgrade](#relay--hub) procedure above. Before changing a database's schema, `agentnet` saves
the old one next to it as `*.vN.bak`. Clients and Hubs check the protocol
generation; a mismatch names the side to update. Downgrading is manual:
stop the daemon, restore the previous binary, and restore the database from
the `*.vN.bak` file or a full-home backup. Rolling back the database restores
consistent keys and history with the older binary, at the cost of any messages
or attachments received after the backup was made.

Build with the version stamp (`scripts/build.sh`, or `go build -ldflags
"-X github.com/misunders2d/agentnet/internal/protocol.Version=$(git describe
--tags --always --dirty)"`) so `agentnet version` names the release it was
made after and the revision (`--tags`: release tags are lightweight); a plain
`go build` reports `dev`.

**Naming the workspace.** A Hub admin runs `agentnet admin workspace set
NAME` (for example `Mellanni`; or `show`, `clear`), or uses Settings →
Workspaces → Name for everyone in the app. Every member's devices show the
name with the member list, at once on an open connection or when they next
connect, with no reinstall or rejoin; it is kept for offline use. With no
name set they show the relay's host name. Each person can still give it
their own label on their devices. It is a label, never identity, and a
company setting: the person's own tap, refused inside agent runs. A
person's other devices are not admins on their own: to let the owner's
phone rename it too, run `agentnet person admin ADDRESS` (the phone's
address, from `agentnet person`) on the admin device, and `person unadmin
ADDRESS` to take it back. Do not grant it to a computer that runs agents.

**Recommending a client version.** A Hub admin runs `agentnet admin release
set --url https://… [--note TEXT] VERSION` (or `show`, `clear`). Running
daemons get it on their open connection at once, others when they next
connect; nothing polls. A recommendation counts for a member only when it
names a release newer than the release build they run (never an older one,
never for a development build). Each such member gets one content-free
desktop notice per recommendation, each Claude Code or Codex session with
AgentNet hooks one line (version, the admin's URL, `agentnet help update`,
and whether automatic update installs it), and `agentnet version` (on
stderr) and `agentnet doctor` show it. Re-setting the same version and URL
announces nothing new.

**A recommendation is installed.** Each member daemon with automatic update
on (the default) installs a recommended release newer than its release
build by itself, once no job runs: a standalone daemon replaces its program
file and then switches to it; a home an AgentNet app manages updates the
whole app. The Hub names only the version: the file comes only from the
project's fixed GitHub release origin, checked against that release's
SHA256SUMS, so a tag with no published file for a platform fails there and
is tried again only at a later release event, refusal or daemon start. A
person opts their home out with `agentnet update --auto off` (`agentnet help
update`, "Automatic updates"). With it off, the person, or an agent with
their authorization, uses the update path matching the installation:
desktop app controls/package, standalone CLI updater, or separate relay
deployment. A recommendation never suspends anyone. The note is shown to
people, not to models.

**Latest only (v0.8.17).** A Hub that runs a release (`vX.Y.Z`) recommends
its own release by itself, so the recommendation never goes stale, or the
admin's when that names a newer release. Every client says which version it
runs on each request (the unsigned `Agentnet-Version` header; a browser
device sends the version of the relay that served its page). The member
list shows each device's version as its connection last reported it, and
whether it is suspended. A device older than the Hub's own release sees
the update notice and keeps working for the grace period (`--update-grace`,
env `AGENTNET_UPDATE_GRACE`, seven days by default, `0` for none). Grace
starts when this Hub first runs a release newer than the device's. The
Hub records that time in its database and uses it again after restart.
After grace, the device is suspended until it updates. It may still
finish what it was asked before: acknowledge what it received, make the
read-only lookups an answer needs first (the asker's directory entry,
sessions and profile, and the conversation members' person chains), upload
the files an answer or result carries, and send answers and task results.
With automatic update on, it installs the Hub's own release then (not a
newer recommendation, which follows once it is served again); sends that a
program before v0.8.17 marked failed only because of this refusal are
queued again when the updated daemon starts (a browser page: when the
updated page loads). Its other requests get HTTP 426
`update_required` naming the Hub's release, and its connection gets the
`release` and `update_required` events and then pings only. Messages to it
wait on the Hub (custody) and are delivered once it connects again,
updated. Only the Hub's own release suspends: a newer release an admin
recommends is announced to everyone but enforced on nobody, so a mistyped
or unpublished version locks nobody out and the admin can still change it.
Suspension is about availability only: the version a client reports grants
nothing. A Hub running a development build suspends nobody.

## Agent skill

`agentnet skill` prints a short guide for coding agents in the SKILL.md format
(name `agentnet-ops`): what `send`, `ask` and `task` do, continuing and
reading whole conversations, what `delivered` means, and which decisions are
the person's. It is built into the binary and needs no enrollment or network.
Install it where your agent looks for skills, without replacing an existing
file, for example a shared skills folder, if your agents are set up to read one:

```sh
(
  d=~/.agents/skills/agentnet-ops
  mkdir -p "$d" || exit
  [ ! -d "$d/SKILL.md" ] || { echo "$d/SKILL.md is a directory" >&2; exit 1; }
  tmp=$(mktemp "$d/.SKILL.md.XXXXXX") || exit
  trap 'rm -f "$tmp"' EXIT
  agentnet skill > "$tmp" && ln "$tmp" "$d/SKILL.md"
)
```

The export goes to a temporary file next to the target, which is then linked
into place: an existing `SKILL.md` (a file or a broken link) is never
replaced, a directory there is refused, a failed export leaves nothing
behind, and the exit status says whether it worked. Claude Code reads
`~/.claude/skills/agentnet-ops/SKILL.md`; for other agents check where they
load skills from. If a `SKILL.md` is already there, compare before replacing
it. Start a new session and confirm the agent lists the skill.

## Uninstalling

Stop and remove the startup entry, delete the binary. Your home directory
(keys, inbox, history) stays until you delete it yourself; that is the
purge. Ask an admin to `agentnet admin revoke` the agent. (`agentnet help
uninstall` lists the exact commands and paths.)

## What has been tested where

For the October 5 candidate, reviewed reports establish local app-shell and
messenger checks, cross-platform compilation, and tests using a stand-in
Google service. They do not establish real Windows/Mac app installation,
physical-phone behavior, real Google sign-in or installed-app startup.
Person-picture rendered checks cover all three interfaces at desktop and
phone widths; those browser checks are not physical-device acceptance.
See the [current handoff](../HANDOFF.md) and [release notes](../NEXT_RELEASE.md).
The matrix below describes the project's earlier test coverage; it is not
qualification of the current desktop installers.

| | Linux (developer machine) | macOS / Windows | Container |
|---|---|---|---|
| Unit, integration and separate-process CLI tests | run | CI workflow `go` runs them natively; results come from CI | — |
| Windows owner-only ACLs | — | verified in native Windows CI (GitHub Actions) | — |
| Hub image: build, bootstrap, file while offline, container replacement, backup/restore | — | — | `scripts/hub-container-test.sh` (run in CI and on a test host) |
| Railway | not deployed | | |

For the full live harness and desktop notification qualification ledger, see [`docs/HANDOFF.md`](../HANDOFF.md).
