# Releasing AgentNet

One batch, one frozen commit, every check on exactly that commit, Sergey's own
laptops before anyone else. The agent doing the release does every step;
Sergey's "release when green" needs no second yes. Test commands are in
[TESTING.md](TESTING.md). This repository is public: commands naming his hosts,
keys or accounts stay in the agent's own notes.

**How often.** At most one release a day, with everything that is ready. A
second one only for lost messages, access someone should not have, an app or
relay people cannot use, or a heavy drain on their machines. Never for polish.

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
1. Name the version in CHANGELOG.md. Freeze that commit on main and run
   everything once, then the timed jobs with ten times the history:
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
5. Verify the draft's files, then install them on the Zenbook and after that
   on the ThinkPad, without closing Sergey's session. On each: it opens on the
   existing chats, a message and its marks go both ways, the changed screens
   look right, and `scripts/idle-check.sh` passes with the app and a coding
   session open and idle, five minutes or more after the last start or
   message. Then publish; there is no further waiting period.
6. It fails here: put the published version back on the laptop, delete the
   draft and its tag, here and on GitHub (nobody else has them, and the next
   run upgrades from the newest tag). The fix gets the next number.

**Publish**
1. Publish the draft, update the relay (backup first), the skins gallery and
   Google Play. Play's text comes from this version's CHANGELOG entry.
2. Read the version back from every one of them, and from both laptops.
3. Run `scripts/idle-check.sh` again on both.
4. Tell Sergey in a few plain lines: what he will notice, what was not checked,
   and anything that differs from what he asked.
