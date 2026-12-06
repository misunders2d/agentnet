package client

import (
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/protocol"
)

// Fix 5 of the #121 review: for each change since a warm session's last
// turn, the warm turn's input is compared with the full selector for the
// same state (assertWithinFull): a delta may leave out what was given
// before, never give what a full build would leave out.

// secondTurn asks body of tw's warm agent after change, and returns the
// final preparation's job and the native input.
func secondTurn(t *testing.T, tw warmTurnWorld, body string) (job, string) {
	t.Helper()
	var mu sync.Mutex
	var asked job
	tw.host.promptHook = func(stage string, j job) {
		if stage == "check" && strings.Contains(j.Body, body) {
			mu.Lock()
			asked = j
			mu.Unlock()
		}
	}
	convAsk(t, tw.asker, tw.conv, tw.pid, body)
	mu.Lock()
	defer mu.Unlock()
	if asked.ID == "" {
		t.Fatal("the turn was never checked")
	}
	return asked, tw.st.prompt()
}

func hostLID(t *testing.T, a *Agent, conv, body string) string {
	t.Helper()
	var lid string
	if err := a.store.db.QueryRow(`SELECT coalesce(lid,id) FROM inbox WHERE conv=? AND body=?`, conv, body).Scan(&lid); err != nil {
		t.Fatal(err)
	}
	return lid
}

func TestWarmDeltaWithinFull(t *testing.T) {
	cases := []struct {
		name, kind string
		before     []string
		change     func(t *testing.T, tw warmTurnWorld)
		want       []string
		never      []string
	}{{
		name: "deletion", kind: "dm", before: []string{"DELETED_SINCE_LAST_TURN"},
		change: func(t *testing.T, tw warmTurnWorld) {
			ref := ControlRef{Conv: tw.conv, ID: hostLID(t, tw.host, tw.conv, "DELETED_SINCE_LAST_TURN"), Fingerprint: tw.peer.Self().Fingerprint()}
			if _, err := tw.peer.Retract(tctx(t), ref, ""); err != nil {
				t.Fatal(err)
			}
			eventually(t, "deletion at the host", func() bool {
				c, err := tw.host.controlsOf(ref)
				return err == nil && c.Deleted
			})
			tw.say(t, "LINE_AFTER_DELETION", "")
		},
		want:  []string{"LINE_AFTER_DELETION"},
		never: []string{"DELETED_SINCE_LAST_TURN"},
	}, {
		name: "reply", kind: "group",
		change: func(t *testing.T, tw warmTurnWorld) {
			to := tw.say(t, "REPLIED_TO_SINCE", "")
			sent, err := tw.peer.SendConv(tctx(t), tw.conv, ConvOutgoing{Body: "REPLY_SINCE", ReplyTo: to.LID})
			if err != nil {
				t.Fatal(err)
			}
			eventually(t, "reply at the host", func() bool { return inboxCount(t, tw.host, `conv=? AND lid=?`, tw.conv, sent.LID) > 0 })
		},
		want: []string{"REPLIED_TO_SINCE", "REPLY_SINCE"},
	}, {
		name: "ambiguous author", kind: "dm",
		change: func(t *testing.T, tw warmTurnWorld) {
			sent := tw.say(t, "AUTHOR_UNVERIFIED_SINCE", "")
			if _, err := tw.host.store.db.Exec(`UPDATE inbox SET claimed_fp=verified_by, verified_by=NULL WHERE conv=? AND lid=?`, tw.conv, sent.LID); err != nil {
				t.Fatal(err)
			}
			tw.say(t, "VERIFIED_LINE_SINCE", "")
		},
		want: []string{"VERIFIED_LINE_SINCE"},
	}, {
		name: "verification change on a given row", kind: "dm", before: []string{"GIVEN_THEN_UNVERIFIED"},
		change: func(t *testing.T, tw warmTurnWorld) {
			if _, err := tw.host.store.db.Exec(`UPDATE inbox SET claimed_fp=verified_by, verified_by=NULL WHERE conv=? AND body=?`, tw.conv, "GIVEN_THEN_UNVERIFIED"); err != nil {
				t.Fatal(err)
			}
			tw.say(t, "LINE_AFTER_FLIP", "")
		},
		want: []string{"LINE_AFTER_FLIP"},
	}}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			tw := warmedTurnWorld(t, c.kind, c.before...)
			c.change(t, tw)
			asked, p := secondTurn(t, tw, "SECOND_TURN")
			for _, want := range c.want {
				if !strings.Contains(p, want) {
					t.Fatalf("warm turn lacks %q:\n%s", want, p)
				}
			}
			for _, never := range c.never {
				if strings.Contains(p, never) {
					t.Fatalf("warm turn gives %q:\n%s", never, p)
				}
			}
			if !strings.Contains(p, "## New in the conversation since your last turn") {
				t.Fatalf("not a warm delta, so nothing is compared:\n%s", p)
			}
			if len(promptContextLines(p)) == 0 {
				t.Fatalf("no conversation lines to compare:\n%s", p)
			}
			assertWithinFull(t, tw.host, asked, p)
		})
	}
}

// An older message with a file, shared with the helper after its last turn:
// the next turn gives it and its file, as the full build does. A share
// changes the participation's grants, so this turn is the full prompt
// (warmBinding), not a delta.
func TestWarmDeltaOlderFileShared(t *testing.T) {
	w, carol, packet, _ := groupTurnsFixture(t)
	conv := packet.State.Conv
	path := filepath.Join(t.TempDir(), "older-report.txt")
	if err := os.WriteFile(path, []byte("older report bytes"), 0o600); err != nil {
		t.Fatal(err)
	}
	older, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "OLDER_FILE_SHARED_LATER", Files: []OutgoingFile{{Path: path}}})
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "older line at the host", func() bool { return inboxCount(t, w.bob, `conv=? AND lid=?`, conv, older.LID) > 0 })
	st := installWarmHarness(t, "claude", "0")
	setResponder(t, w.bob, "claude", st.dir, time.Minute)
	reader := p6Member(t, w.alice, w.bob, conv)
	if err := w.bob.Approve(w.alice.Address); err != nil {
		t.Fatal(err)
	}
	tw := warmTurnWorld{st: st, host: w.bob, asker: w.alice, peer: carol, conv: conv, pid: reader.PID}
	convAsk(t, w.alice, conv, reader.PID, "FIRST_TURN")
	if strings.Contains(st.prompt(), "OLDER_FILE_SHARED_LATER") {
		t.Fatal("history before the invitation given without a grant")
	}
	eventually(t, "kept warm", func() bool { return warmPoolOf(t, w.bob).idleCount() == 1 })
	if _, err := w.alice.InviteAgent(tctx(t), conv, w.bob.Address, []string{older.LID}, nil, ""); err != nil {
		t.Fatal(err)
	}
	eventually(t, "share at the host", func() bool {
		p, err := w.bob.Participation(reader.PID)
		return err == nil && len(p.Grant) > 0
	})
	asked, p := secondTurn(t, tw, "SECOND_TURN")
	if !strings.Contains(p, "OLDER_FILE_SHARED_LATER") || !strings.Contains(p, "older-report.txt") {
		t.Fatalf("shared older file not given:\n%s", p)
	}
	assertWithinFull(t, w.bob, asked, p)
}

// MEL-633: a helper hosted on another device of the author's own person
// follows the chat's live turns, which reach it as display-only replicas
// admitted as context (room_context); its warm turn gives them, as the full
// build does.
func TestWarmDeltaOwnDeviceHelperFollowsLiveTurns(t *testing.T) {
	st := installWarmHarness(t, "claude", "0")
	w, conv, _, _ := agentWorld(t)
	server := linked(t, w.alice)
	eventually(t, "server to hold the history", func() bool { return len(convBodies(t, server, conv)) == 3 })
	setResponder(t, server, "claude", st.dir, time.Minute)
	part, err := w.alice.InviteAgent(tctx(t), conv, server.Address, nil, nil, "own server agent")
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "server agent invited", func() bool {
		s := pollState(t, server, part.PID).State
		return s == PartInvited || s == PartActive
	})
	if pollState(t, server, part.PID).State == PartInvited {
		if _, err = server.AcceptParticipation(tctx(t), part.PID); err != nil {
			t.Fatal(err)
		}
	}
	eventually(t, "server agent active", func() bool {
		return stateAt(t, w.alice, part.PID).Claimable() && stateAt(t, server, part.PID).Claimable()
	})
	tw := warmTurnWorld{st: st, host: server, asker: w.alice, peer: w.bob, conv: conv, pid: part.PID}
	convAsk(t, w.alice, conv, part.PID, "FIRST_TURN")
	eventually(t, "kept warm", func() bool { return warmPoolOf(t, server).idleCount() == 1 })
	for _, m := range []struct {
		from *Agent
		body string
	}{{w.alice, "OWN_LAPTOP_LIVE_SINCE"}, {w.bob, "OTHER_MEMBER_LIVE_SINCE"}} {
		sent, err := m.from.SendConv(tctx(t), conv, ConvOutgoing{Body: m.body})
		if err != nil {
			t.Fatal(err)
		}
		eventually(t, m.body+" admitted on the server", func() bool {
			var n int
			server.store.db.QueryRow(`SELECT count(*) FROM room_context WHERE conv=? AND lid=?`, conv, sent.LID).Scan(&n)
			return n > 0
		})
	}
	asked, p := secondTurn(t, tw, "SECOND_TURN")
	for _, want := range []string{"## New in the conversation since your last turn", "OWN_LAPTOP_LIVE_SINCE", "OTHER_MEMBER_LIVE_SINCE"} {
		if !strings.Contains(p, want) {
			t.Fatalf("warm turn lacks %q:\n%s", want, p)
		}
	}
	assertWithinFull(t, server, asked, p)
}

// A row given in an earlier turn whose author verification is cleared in
// place no longer counts as supplied to the warm session: moving it is
// refused, as for a cold build, while a row still eligible stays supplied.
func TestWarmCarriedRefsRevalidated(t *testing.T) {
	tw := warmedTurnWorld(t, "dm", "GIVEN_THEN_UNVERIFIED", "GIVEN_STILL_VERIFIED")
	for _, a := range []*Agent{tw.host, tw.asker} {
		addCapSuccessor(t, a, protocol.CapAgentOrganization)
	}
	flipped := hostLID(t, tw.host, tw.conv, "GIVEN_THEN_UNVERIFIED")
	kept := hostLID(t, tw.host, tw.conv, "GIVEN_STILL_VERIFIED")
	var keptFP string
	if err := tw.host.store.db.QueryRow(`SELECT verified_by FROM inbox WHERE conv=? AND lid=?`, tw.conv, kept).Scan(&keptFP); err != nil {
		t.Fatal(err)
	}
	if _, err := tw.host.store.db.Exec(`UPDATE inbox SET claimed_fp=verified_by, verified_by=NULL WHERE conv=? AND lid=?`, tw.conv, flipped); err != nil {
		t.Fatal(err)
	}
	tw.say(t, "LINE_AFTER_FLIP", "")
	var mu sync.Mutex
	var moveErr error
	var asked job
	tw.host.promptHook = func(stage string, j job) {
		if stage != "checked" || !strings.Contains(j.Body, "SECOND_TURN") {
			return
		}
		var attempt int
		if err := tw.host.store.db.QueryRow(`SELECT attempts FROM inbox WHERE id=?`, j.ID).Scan(&attempt); err != nil {
			t.Error(err)
			return
		}
		_, err := tw.host.OrganizeAgentTopic(tctx(t), j.ID, attempt, TopicOrganizationRequest{IDs: []string{flipped}, New: true, Title: "Moved"})
		mu.Lock()
		moveErr, asked = err, j
		mu.Unlock()
	}
	convAsk(t, tw.asker, tw.conv, tw.pid, "SECOND_TURN")
	mu.Lock()
	defer mu.Unlock()
	if asked.ID == "" {
		t.Fatal("the turn was never checked")
	}
	// The scope check (agentOrganizationRefScope) refuses it too; the
	// supplied refs must also no longer list it, as a cold build would not.
	if moveErr == nil {
		t.Fatal("a row no longer eligible was moved")
	}
	var raw string
	var captured admittedAgentContext
	if err := tw.host.store.db.QueryRow(`SELECT agent_context FROM inbox WHERE id=?`, asked.ID).Scan(&raw); err != nil || json.Unmarshal([]byte(raw), &captured) != nil {
		t.Fatalf("agent context: %v", err)
	}
	if slices.ContainsFunc(captured.Refs, func(r protocol.GrantRef) bool { return r.LID == flipped }) {
		t.Fatalf("a row no longer eligible is still supplied: %+v", captured.Refs)
	}
	if !slices.Contains(captured.Refs, protocol.GrantRef{LID: kept, Fingerprint: keptFP}) {
		t.Fatalf("an eligible earlier row dropped from the supplied refs: %+v", captured.Refs)
	}
}

// An earlier message outside the full prompt's byte window, edited after
// the last turn: the warm turn does not give it where the full build would
// not; it gets the full prompt instead.
func TestWarmDeltaEditOutsideWindow(t *testing.T) {
	old := agentContextBytes
	agentContextBytes = 1500
	t.Cleanup(func() { agentContextBytes = old })
	tw := warmedTurnWorld(t, "dm", "OLD_LINE_EDITED_LATER", "FILLER_ONE "+strings.Repeat("x", 600), "FILLER_TWO "+strings.Repeat("y", 600))
	ref := ControlRef{Conv: tw.conv, ID: hostLID(t, tw.host, tw.conv, "OLD_LINE_EDITED_LATER"), Fingerprint: tw.peer.Self().Fingerprint()}
	if _, err := tw.peer.Revise(tctx(t), ref, "OLD_EDIT_OUTSIDE_WINDOW"); err != nil {
		t.Fatal(err)
	}
	eventually(t, "edit at the host", func() bool {
		c, err := tw.host.controlsOf(ref)
		return err == nil && c.Edited
	})
	asked, p := secondTurn(t, tw, "SECOND_TURN")
	if strings.Contains(p, "OLD_EDIT_OUTSIDE_WINDOW") {
		t.Fatalf("an edit outside the full window was given:\n%s", p)
	}
	assertWithinFull(t, tw.host, asked, p)
}
