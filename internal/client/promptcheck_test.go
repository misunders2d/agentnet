package client

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// hostLog collects what an agent logs.
type hostLog struct {
	mu    sync.Mutex
	lines []string
}

func watchLog(a *Agent) *hostLog {
	l := &hostLog{}
	logf := a.Logf
	a.Logf = func(format string, args ...any) {
		l.mu.Lock()
		l.lines = append(l.lines, fmt.Sprintf(format, args...))
		l.mu.Unlock()
		logf(format, args...)
	}
	return l
}

func (l *hostLog) has(part string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	for _, line := range l.lines {
		if strings.Contains(line, part) {
			return true
		}
	}
	return false
}

// atBoundary runs change once, at stage ("check": after the selection,
// before the input boundary's check; "checked": after it), on the turn
// asking body.
// It returns the names of the files each preparation staged, in order.
func atBoundary(a *Agent, stage, body string, change func(j job)) *stagedFiles {
	var once sync.Once
	staged := &stagedFiles{}
	a.promptHook = func(s string, j job) {
		if s == "check" && strings.Contains(j.Body, body) && j.run != nil {
			var names []string
			for _, path := range j.run.in {
				names = append(names, filepath.Base(path))
			}
			staged.mu.Lock()
			staged.preps = append(staged.preps, names)
			staged.mu.Unlock()
		}
		if s == stage && strings.Contains(j.Body, body) {
			once.Do(func() { change(j) })
		}
	}
	return staged
}

// hasFile reports whether a staged name (a "NN-xxxxxxxx-" prefix, then the
// file's name) is name.
func hasFile(staged []string, name string) bool {
	return slices.ContainsFunc(staged, func(s string) bool { return strings.HasSuffix(s, "-"+name) })
}

type stagedFiles struct {
	mu    sync.Mutex
	preps [][]string
}

// at is what preparation i staged (-1: the last).
func (s *stagedFiles) at(t *testing.T, i int) []string {
	t.Helper()
	s.mu.Lock()
	defer s.mu.Unlock()
	if i < 0 {
		i += len(s.preps)
	}
	if i < 0 || i >= len(s.preps) {
		t.Fatalf("no preparation %d of %d", i, len(s.preps))
	}
	return s.preps[i]
}

// sendFile has from say body with a file name in conv, stored at host.
func sendFile(t *testing.T, from, host *Agent, conv, body, name string) ConvSent {
	t.Helper()
	path := filepath.Join(t.TempDir(), name)
	if err := os.WriteFile(path, []byte(body+" bytes"), 0o600); err != nil {
		t.Fatal(err)
	}
	sent, err := from.SendConv(tctx(t), conv, ConvOutgoing{Body: body, Files: []OutgoingFile{{Path: path}}})
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, body+" at the host", func() bool { return inboxCount(t, host, `conv=? AND lid=?`, conv, sent.LID) > 0 })
	return sent
}

// warmedTurnWorld is tw after one cold turn, its worker kept warm.
func warmedTurnWorld(t *testing.T, kind string, before ...string) warmTurnWorld {
	t.Helper()
	tw := warmTurnWorlds(t, kind)
	for _, body := range before {
		tw.say(t, body, "")
	}
	convAsk(t, tw.asker, tw.conv, tw.pid, "FIRST_TURN")
	pool := warmPoolOf(t, tw.host)
	eventually(t, "kept warm", func() bool { return pool.idleCount() == 1 })
	return tw
}

const rebuilt = "prompt prepared again before handoff (1 of 3)"

// Known limit (promptcheck.go): a row that was not selected and becomes
// eligible later by an update in place can be left out of a warm turn that
// a full build would include. That is an omission, never a disclosure, and
// no test here expects it given.

// A message selected for the turn and deleted before its input is handed
// over: the turn is prepared again and its text never reaches the agent.
func TestInputBoundaryDeletedAfterSelection(t *testing.T) {
	tw := warmedTurnWorld(t, "dm")
	keep := tw.say(t, "KEPT_LINE_SINCE", "")
	gone := sendFile(t, tw.peer, tw.host, tw.conv, "DELETED_AFTER_SELECTION", "deleted-file.txt")
	_ = keep
	log := watchLog(tw.host)
	ref := ControlRef{Conv: tw.conv, ID: gone.LID, Fingerprint: tw.peer.Self().Fingerprint()}
	staged := atBoundary(tw.host, "check", "SECOND_TURN", func(job) {
		if _, err := tw.peer.Retract(tctx(t), ref, ""); err != nil {
			t.Error(err)
		}
		eventually(t, "deletion at the host", func() bool {
			c, err := tw.host.controlsOf(ref)
			return err == nil && c.Deleted
		})
	})
	convAsk(t, tw.asker, tw.conv, tw.pid, "SECOND_TURN")
	p := tw.st.prompt()
	if !log.has(rebuilt + ": a topic changed, the conversation was cleared, or a selected message was edited or deleted") {
		t.Fatalf("no rebuild logged:\n%s", strings.Join(log.lines, "\n"))
	}
	if strings.Contains(p, "DELETED_AFTER_SELECTION") || strings.Contains(p, "deleted-file.txt") || !strings.Contains(p, "KEPT_LINE_SINCE") || !strings.Contains(p, "SECOND_TURN") {
		t.Fatalf("native input after a deletion at the boundary:\n%s", p)
	}
	if first, last := staged.at(t, 0), staged.at(t, -1); !hasFile(first, "deleted-file.txt") || hasFile(last, "deleted-file.txt") {
		t.Fatalf("staged files: first preparation %q, handed over %q", first, last)
	}
}

// A member leaving after the selection: prepared again, now in full.
func TestInputBoundaryMembershipChange(t *testing.T) {
	w, carol, packet, _ := groupTurnsFixture(t)
	conv := packet.State.Conv
	st := installWarmHarness(t, "claude", "0")
	setResponder(t, w.bob, "claude", st.dir, 60e9)
	reader := p6Member(t, w.alice, w.bob, conv)
	if err := w.bob.Approve(w.alice.Address); err != nil {
		t.Fatal(err)
	}
	convAsk(t, w.alice, conv, reader.PID, "FIRST_TURN")
	pool := warmPoolOf(t, w.bob)
	eventually(t, "kept warm", func() bool { return pool.idleCount() == 1 })
	log := watchLog(w.bob)
	atBoundary(w.bob, "check", "SECOND_TURN", func(job) {
		person, ok, err := carol.store.selfPerson(carol.Address)
		if err != nil || !ok {
			t.Errorf("carol's person: %v", err)
			return
		}
		if _, err := w.alice.RemoveGroupMember(tctx(t), conv, person.info.Person); err != nil {
			t.Error(err)
		}
		eventually(t, "carol gone at the host", func() bool {
			g, err := w.bob.GroupContext(conv)
			return err == nil && len(g.State.Members) == 2
		})
	})
	convAsk(t, w.alice, conv, reader.PID, "SECOND_TURN")
	p := st.prompt()
	if !log.has(rebuilt + ": the participation, its grants or topic, or the members changed") {
		t.Fatalf("no rebuild logged:\n%s", strings.Join(log.lines, "\n"))
	}
	if !strings.Contains(p, "## Conversation shared with you") || !strings.Contains(p, "SECOND_TURN") {
		t.Fatalf("after a membership change the turn is not the full prompt:\n%s", p)
	}
}

// Older history shared with the helper after the selection: prepared again,
// in full, with what was shared.
func TestInputBoundaryHistoryShare(t *testing.T) {
	w, carol, packet, _ := groupTurnsFixture(t)
	conv := packet.State.Conv
	_ = carol
	// Alice's own line: the host verifies a share only for a line whose
	// recorded readers include the sharer (participation_external.go).
	older := sendFile(t, w.alice, w.bob, conv, "OLDER_SHARED_LATER", "older-shared.txt")
	st := installWarmHarness(t, "claude", "0")
	setResponder(t, w.bob, "claude", st.dir, 60e9)
	reader := p6Member(t, w.alice, w.bob, conv)
	if err := w.bob.Approve(w.alice.Address); err != nil {
		t.Fatal(err)
	}
	convAsk(t, w.alice, conv, reader.PID, "FIRST_TURN")
	if strings.Contains(st.prompt(), "OLDER_SHARED_LATER") {
		t.Fatal("history before the invitation given without a grant")
	}
	pool := warmPoolOf(t, w.bob)
	eventually(t, "kept warm", func() bool { return pool.idleCount() == 1 })
	log := watchLog(w.bob)
	staged := atBoundary(w.bob, "check", "SECOND_TURN", func(job) {
		if _, err := w.alice.InviteAgent(tctx(t), conv, w.bob.Address, []string{older.LID}, nil, ""); err != nil {
			t.Error(err)
		}
		eventually(t, "share at the host", func() bool {
			p, err := w.bob.Participation(reader.PID)
			return err == nil && len(p.Grant) > 0
		})
	})
	convAsk(t, w.alice, conv, reader.PID, "SECOND_TURN")
	p := st.prompt()
	if !log.has(rebuilt + ": the participation, its grants or topic, or the members changed") {
		t.Fatalf("no rebuild logged:\n%s", strings.Join(log.lines, "\n"))
	}
	if !strings.Contains(p, "OLDER_SHARED_LATER") || !strings.Contains(p, "older-shared.txt") || !strings.Contains(p, "SECOND_TURN") {
		t.Fatalf("history shared at the boundary is not in the native input:\n%s", p)
	}
	if first, last := staged.at(t, 0), staged.at(t, -1); hasFile(first, "older-shared.txt") || !hasFile(last, "older-shared.txt") {
		t.Fatalf("staged files: first preparation %q, handed over %q", first, last)
	}
}

// A selected row whose verification changes in place after the selection:
// prepared again, and what is handed over is what the full selector gives.
func TestInputBoundaryVerifiedByFlip(t *testing.T) {
	tw := warmedTurnWorld(t, "dm")
	flipped := tw.say(t, "LINE_UNVERIFIED_AT_BOUNDARY", "")
	log := watchLog(tw.host)
	var asked job
	atBoundary(tw.host, "check", "SECOND_TURN", func(j job) {
		asked = j
		if _, err := tw.host.store.db.Exec(`UPDATE inbox SET claimed_fp=verified_by, verified_by=NULL WHERE conv=? AND lid=?`, tw.conv, flipped.LID); err != nil {
			t.Error(err)
		}
	})
	convAsk(t, tw.asker, tw.conv, tw.pid, "SECOND_TURN")
	if !log.has(rebuilt + ": a selected message changed in place") {
		t.Fatalf("no rebuild logged:\n%s", strings.Join(log.lines, "\n"))
	}
	assertWithinFull(t, tw.host, asked, tw.st.prompt())
}

// A member's device key removed after the selection: prepared again, in
// full, under the roster as it is now.
func TestInputBoundaryRevokedKey(t *testing.T) {
	st := installWarmHarness(t, "claude", "0")
	w, conv, lids, _ := agentWorld(t)
	phone := linked(t, w.alice)
	eventually(t, "the host knows alice's phone", func() bool {
		m, err := w.bob.dmMembers(conv)
		if err != nil {
			return false
		}
		for _, p := range m.persons {
			if p.has(phone.Address, phone.Self().Fingerprint()) {
				return true
			}
		}
		return false
	})
	setResponder(t, w.bob, "claude", st.dir, 60e9)
	pid := participate(t, w, conv, lids[:1], nil)
	convAsk(t, w.alice, conv, pid, "FIRST_TURN")
	pool := warmPoolOf(t, w.bob)
	eventually(t, "kept warm", func() bool { return pool.idleCount() == 1 })
	log := watchLog(w.bob)
	atBoundary(w.bob, "check", "SECOND_TURN", func(job) {
		if err := w.alice.RemoveDevice(tctx(t), phone.Address); err != nil {
			t.Error(err)
		}
		eventually(t, "the phone's key gone at the host", func() bool {
			m, err := w.bob.dmMembers(conv)
			if err != nil {
				return false
			}
			for _, p := range m.persons {
				if p.has(phone.Address, phone.Self().Fingerprint()) {
					return false
				}
			}
			return true
		})
	})
	convAsk(t, w.alice, conv, pid, "SECOND_TURN")
	if !log.has(rebuilt + ": the participation, its grants or topic, or the members changed") {
		t.Fatalf("no rebuild logged:\n%s", strings.Join(log.lines, "\n"))
	}
	if p := st.prompt(); !strings.Contains(p, "## Conversation shared with you") || !strings.Contains(p, "SECOND_TURN") {
		t.Fatalf("after a key removal the turn is not the full prompt:\n%s", p)
	}
}

// assertWithinFull checks that the conversation lines prompt gives for
// request j are all lines the full selector gives for it now: a warm delta
// may leave out what was given before, never add what a full build would
// not give. Its admitted refs likewise, beyond those of earlier turns.
func assertWithinFull(t *testing.T, a *Agent, j job, prompt string) {
	t.Helper()
	info, err := a.requestContextParticipation(j)
	if err != nil {
		t.Fatal(err)
	}
	c, err := a.agentContextForRun(info, "", agentContextBytes, nil, nil, &j, []protocol.GrantRef{a.jobContextRef(j)})
	if err != nil {
		t.Fatal(err)
	}
	full := map[string]bool{}
	for _, entry := range c.lines {
		for _, line := range strings.Split(entry, "\n") {
			full[line] = true
		}
	}
	given := promptContextLines(prompt)
	for _, line := range given {
		if !full[line] {
			t.Fatalf("the prompt gives a line the full selector does not:\n%s\nfull:\n%s\nprompt:\n%s", line, strings.Join(c.lines, "\n"), prompt)
		}
	}
	refs := map[protocol.GrantRef]bool{}
	for _, m := range c.Messages {
		if !m.Deleted {
			refs[contextRef(m)] = true
		}
	}
	// A warm session's earlier turns' refs stay supplied to it (the
	// organization gate's "supplied to this native run"): only this turn's
	// own additions must be ones the full selector gives.
	earlier, err := a.store.db.Query(`SELECT agent_context FROM inbox WHERE conv=? AND pid=? AND id<>? AND agent_context IS NOT NULL`, j.Conv, j.PID, j.ID)
	if err != nil {
		t.Fatal(err)
	}
	for earlier.Next() {
		var raw string
		var prev admittedAgentContext
		if earlier.Scan(&raw) == nil && json.Unmarshal([]byte(raw), &prev) == nil {
			for _, ref := range prev.Refs {
				refs[ref] = true
			}
		}
	}
	earlier.Close()
	var raw string
	if err := a.store.db.QueryRow(`SELECT coalesce(agent_context,'') FROM inbox WHERE id=?`, j.ID).Scan(&raw); err != nil {
		t.Fatal(err)
	}
	var captured admittedAgentContext
	if raw != "" {
		if err := json.Unmarshal([]byte(raw), &captured); err != nil {
			t.Fatal(err)
		}
	}
	for _, ref := range captured.Refs {
		if !refs[ref] && ref.LID != a.jobContextRef(j).LID {
			t.Fatalf("admitted ref %+v is not one the full selector gives:\n%+v", ref, refs)
		}
	}
}

// promptContextLines are the conversation lines a prompt gives, warm or full.
func promptContextLines(prompt string) []string {
	for _, heading := range []string{"\n## New in the conversation since your last turn\n", "\n## Conversation shared with you\n"} {
		if i := strings.Index(prompt, heading); i >= 0 {
			var out []string
			for _, line := range strings.Split(prompt[i+len(heading):], "\n") {
				if strings.HasPrefix(line, "## ") {
					break
				}
				if line != "" && line != "(nothing new)" && !strings.HasPrefix(line, "(") {
					out = append(out, line)
				}
			}
			return out
		}
	}
	return nil
}

// requestEdit revises, as asker, the request of j stored at host, and waits
// until host has admitted the edit.
func requestEdit(t *testing.T, host, asker *Agent, j job, text string) {
	t.Helper()
	var lid string
	if err := host.store.db.QueryRow(`SELECT coalesce(lid,id) FROM inbox WHERE id=?`, j.ID).Scan(&lid); err != nil {
		t.Error(err)
		return
	}
	ref := ControlRef{Conv: j.Conv, ID: lid, Fingerprint: asker.Self().Fingerprint()}
	if _, err := asker.Revise(tctx(t), ref, text); err != nil {
		t.Error(err)
		return
	}
	eventually(t, "the edit at the host", func() bool {
		_, got, err := currentRequestEdit(host.store.db, j.ID)
		return err == nil && got == text
	})
}

// editJobs is the state and detail of each queued edit of request id.
func editJobs(t *testing.T, a *Agent, id string) []string {
	t.Helper()
	rows, err := a.store.db.Query(`SELECT state||' '||coalesce(detail,'') FROM inbox WHERE sub=? AND reply_to=?`, requestEditJob, id)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var s string
		if err := rows.Scan(&s); err != nil {
			t.Fatal(err)
		}
		out = append(out, s)
	}
	return out
}

// An edit made after the selection, before the boundary's check: the turn
// is prepared again from the edit, which is marked carried; the native input
// never gives the old text.
func TestInputBoundaryEditBeforeCheck(t *testing.T) {
	tw := warmedTurnWorld(t, "dm")
	log := watchLog(tw.host)
	var asked job
	atBoundary(tw.host, "check", "ORIGINAL_SECOND_TURN", func(j job) {
		asked = j
		requestEdit(t, tw.host, tw.asker, j, "EDITED_SECOND_TURN")
	})
	convAsk(t, tw.asker, tw.conv, tw.pid, "ORIGINAL_SECOND_TURN")
	p := tw.st.prompt()
	if !log.has(rebuilt+": the request was edited") || !log.has("handed over in the prompt") {
		t.Fatalf("no rebuild from the edit logged:\n%s", strings.Join(log.lines, "\n"))
	}
	if strings.Contains(p, "ORIGINAL_SECOND_TURN") || !strings.Contains(p, "EDITED_SECOND_TURN") {
		t.Fatalf("native input after an edit at the boundary:\n%s", p)
	}
	// Carried into attempt 1, then settled with it (steeringlifecycle.go).
	jobs := editJobs(t, tw.host, asked.ID)
	if len(jobs) != 1 || !strings.HasPrefix(jobs[0], stateAnswered+" Accepted correction to request "+asked.ID+" attempt 1; that run is answered") {
		t.Fatalf("edit status: %q", jobs)
	}
}

// An edit made after the boundary's check: the checked text is handed over
// and the edit takes the steering path, reaching the agent once.
func TestInputBoundaryEditAfterCheck(t *testing.T) {
	tw := warmedTurnWorld(t, "dm")
	log := watchLog(tw.host)
	var asked atomic.Value // job: set by the worker's hook
	atBoundary(tw.host, "checked", "ORIGINAL_SECOND_TURN", func(j job) {
		asked.Store(j)
		requestEdit(t, tw.host, tw.asker, j, "EDITED_SECOND_TURN")
	})
	// The edit's own answer replies to the same request: two replies.
	if _, err := tw.asker.AskAgent(tctx(t), tw.pid, envelope.KindQuestion, "ORIGINAL_SECOND_TURN"); err != nil {
		t.Fatal(err)
	}
	eventually(t, "the edit settled", func() bool {
		j, ok := asked.Load().(job)
		if !ok {
			return false
		}
		jobs := editJobs(t, tw.host, j.ID)
		return len(jobs) == 1 && strings.HasPrefix(jobs[0], stateAnswered+" ")
	})
	if log.has(rebuilt) {
		t.Fatalf("rebuilt after the check:\n%s", strings.Join(log.lines, "\n"))
	}
	eventually(t, "the edit reaches the agent", func() bool {
		return strings.Count(tw.st.prompt(), "EDITED_SECOND_TURN") == 1
	})
	if !strings.Contains(tw.st.prompt(), "ORIGINAL_SECOND_TURN") {
		t.Fatalf("checked text not handed over:\n%s", tw.st.prompt())
	}
	for _, s := range editJobs(t, tw.host, asked.Load().(job).ID) {
		if strings.Contains(s, editCarriedDetail) {
			t.Fatalf("an edit made after the check marked carried: %q", s)
		}
	}
}

// A one-shot Desktop chat: an edit made after the check is caught in the
// delivery's own transaction; nothing old is sent, and the frame Desktop
// gets is the edited request, never refused afterwards.
func TestInputBoundaryOneShotChatEdit(t *testing.T) {
	f := newChatFixture(t, true)
	a := f.w.bob
	var asked job
	var mu sync.Mutex
	checks := 0
	a.promptHook = func(stage string, j job) {
		mu.Lock()
		defer mu.Unlock()
		if stage == "check" {
			checks++
		}
		if stage == "checked" && checks == 1 {
			asked = j
			requestEdit(t, a, a, j, "EDITED_CHAT_REQUEST")
		}
	}
	request, conv, _ := askDesktopChatForFile(t, a, f.agentID)
	_, content := f.frame(t)
	if strings.Contains(content, "make a report file") || !strings.Contains(content, "EDITED_CHAT_REQUEST") {
		t.Fatalf("Desktop frame after an edit at handoff:\n%s", content)
	}
	if mu.Lock(); checks != 2 {
		t.Fatalf("prepared %d times, want 2 (once again after the edit at handoff)", checks)
	}
	mu.Unlock()
	f.hook("UserPromptSubmit", content, "")
	f.hook("Stop", "", "EDITED ANSWER")
	if reply := replyAt(t, a, conv, request.ID); !strings.HasSuffix(reply.Body, "\n\nEDITED ANSWER") {
		t.Fatalf("reply %q", reply.Body)
	}
	noMoreFrames(t, f.inbox)
	for _, s := range editJobs(t, a, asked.ID) {
		if !strings.HasPrefix(s, stateAnswered+" Accepted correction to request "+asked.ID+" attempt 1; that run is answered") {
			t.Fatalf("edit status after settlement: %q", s)
		}
	}
}

// The participation dismissed after the selection: nothing is handed over.
func TestInputBoundaryDismissed(t *testing.T) {
	tw := warmedTurnWorld(t, "dm")
	log := watchLog(tw.host)
	var asked atomic.Value // job: set by the worker's hook
	atBoundary(tw.host, "check", "SECOND_TURN", func(j job) {
		asked.Store(j)
		if _, err := tw.asker.DismissParticipation(tctx(t), tw.pid); err != nil {
			t.Error(err)
		}
		eventually(t, "dismissal at the host", func() bool { return !stateAt(t, tw.host, tw.pid).Claimable() })
	})
	if _, err := tw.asker.AskAgent(tctx(t), tw.pid, envelope.KindQuestion, "SECOND_TURN"); err != nil {
		t.Fatal(err)
	}
	eventually(t, "the turn ended", func() bool {
		j, ok := asked.Load().(job)
		if !ok {
			return false
		}
		s := jobState(t, tw.host, j.ID)
		return s != stateRunning && s != stateAgentWaiting && s != statePending
	})
	if !log.has(rebuilt+": the participation ended") && !log.has(rebuilt+": the participation, its grants or topic, or the members changed") {
		t.Fatalf("no rebuild logged:\n%s", strings.Join(log.lines, "\n"))
	}
	if p := tw.st.prompt(); strings.Contains(p, "SECOND_TURN") {
		t.Fatalf("a dismissed helper got the turn:\n%s", p)
	}
}
