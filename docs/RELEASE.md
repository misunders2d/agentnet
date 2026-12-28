# Releasing AgentNet

One batch, one frozen commit, every check on exactly that commit, Sergey's own
laptops before anyone else. The agent doing the release does every step;
Sergey's "release when green" needs no second yes. Test commands are in
[TESTING.md](TESTING.md). This repository is public: commands naming his hosts,
keys or accounts stay in the agent's own notes.

AgentNet follows the full general release procedure (`coding-discipline` →
`references/releases.md`). Project rules may add requirements but never
weaken them. The steps below apply even without access to that reference.

**How often.** At most one release a day, with everything that is ready. A
second one only for lost messages, access someone should not have, an app or
relay people cannot use, or a heavy drain on their machines. Never for polish.

**Recovery before rollout.** Before the first install, record the last good
version and settings, the failures that trigger rollback and the exact steps
to restore each affected system. Check compatibility with existing data.
Reverting code cannot undo a migration or recover messages. Where rollback
would lose data or is impossible, prepare containment and correction first.
See [update and recovery](revival/INSTALL.md#updating-and-downgrading).

If an install or live check fails, stop the rollout immediately. Restore
only when safe and authorized. Otherwise contain the failure and tell Sergey
at once. Investigate after containment.

**Home first, GitHub once** (owner, 2026-12-27: "regardless of how many lines -
tests first, catch ALL the bugs and not one by one wasting days of time on CI
runs"). Before anything goes to GitHub's checks:
1. The whole suite, the rendered checks in all three browser engines, the ten
   times larger history and the skins gate run on the Zenbook, or on Colab for
   Linux. `scripts/check-changed.sh origin/main` passes too: GitHub asks it of
   every pull request, the whole suite does not. Windows runs in a virtual
   machine on the Zenbook. A Mac exists only on GitHub.
2. The app built from that commit runs on both of Sergey's laptops, installed
   the way "The candidate" step 5 says, and passes the checks named there.
3. Every run goes to its end. Collect all failures, fix them together, and
   repeat here until nothing fails. Reviewers read it in this round too.
GitHub then confirms what already passed. A failure there that could have been
found here is a gap in this round: close the gap with the fix.

**Before a change merges**
1. It does what Sergey asked, in his own words quoted in the pull request. An
   approved design is built exactly. Anything else, however good the reason, is
   asked first and never found out from the release.
2. A bug has a test that fails without the fix.
3. A visible change was looked at in the real app: his skin, light and dark,
   desktop and phone, each state including before, during and after the mouse
   is over it, beside the approved picture. Send Sergey the two side by side;
   wait for him only if they differ.
4. The pull request's checks passed (all Linux jobs). Shared UI or `mobile/`:
   Android passed on the branch too. Code for one system (`_windows`,
   `_darwin`, `desktop/`): that system's jobs too.

**The candidate**
1. Name the version in CHANGELOG.md. Freeze the commit on main, relevant
   settings and input versions. Run everything once, then the timed jobs
   with ten times the history:
   `gh workflow run go.yml --ref main`
   `gh workflow run go.yml --ref main -f platform_only=true -f tenfold_history=true`
2. Something failed: let the run finish, fix all of it together, freeze a new
   commit. A job is run again unchanged only if it never got a machine or the
   cause is proven to be outside the product; DECISIONS.md says which. A failing
   test is never retried until it passes, and no check is dropped or redefined
   to get a release out.
3. Skins gate and Pulp's theme check against that commit.
4. `scripts/release-ready.sh COMMIT` says ready. Then tag it. The release job
   asks the same and builds nothing otherwise.
5. Verify the draft's files against their checksums. Ship the exact files
   tested. For any rebuild, match its checksums to the tested files or rerun
   all affected checks on the rebuilt files before publishing.
   Install on the Zenbook, then the ThinkPad, without closing Sergey's session.
   On each, open existing chats, verify a message and its marks both ways
   and inspect the changed screens. Leave the app and a coding session open
   and idle. At least five minutes after the last start or message, measure
   and record idle CPU, disk and network use on each laptop. Require
   `scripts/idle-check.sh` to pass too. It counts process reads and writes
   and does not measure CPU, physical disk traffic or network usage separately.
6. If these checks fail, follow the recovery rules above. When safe and
   authorized, put the published version back on each affected laptop and
   delete the unpublished draft and its tag locally and on GitHub. The next
   run upgrades from the newest tag. The fix gets the next number.

**Publish**
1. Prepare every channel's release notes from this version's CHANGELOG.md
   entry, including GitHub and Google Play. Replace the GitHub draft's
   generic description with those notes, keeping installation and signing
   warnings.
2. Once authorized and all checks pass, publish the draft without delay.
   Update the relay (backup first), the skins gallery and
   Google Play. Read the version back from each and from both laptops.
   Verify every published copy of the notes against the changelog.
3. Repeat the idle measurements and `scripts/idle-check.sh` on both laptops.
4. Tell Sergey in a few plain lines which release path ran, what he will
   notice, what was not checked, any deviations and how to roll back.
