package client

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/misunders2d/agentnet/internal/protocol"
)

// Sergey's report (2026-11-30): he edited his ask while Codex ran it; the
// edit ran as a local follow-up job (requestEditJob), and Codex asked
// Claude from that job. Claude's task waited forever on "upstream request
// evidence is pending" and Codex's own room ask failed with "sql: no rows in
// result set": the cause lookup knew only originals. The follow-up is the same
// signed request; while it runs, the original's chain is active.
func TestRoomCauseResolvesEditFollowup(t *testing.T) {
	w := newWorld(t, "")
	db := w.alice.store.db
	conv, parent, edit := protocol.NewID(), protocol.NewID(), protocol.NewID()
	target := `{"address":"` + w.alice.Address + `","fingerprint":"` + w.alice.Self().Fingerprint() + `","agent_id":"codex"}`
	if _, err := db.Exec(`INSERT INTO inbox(id,lid,conv,sender,verified_by,ts,kind,body,received_at,state,attempts,target,pid,local)
		VALUES(?,?,?,?,?,1,'question','first text',1,?,1,?,'pid-codex',1)`, parent, parent, conv, w.alice.Address, w.alice.Self().Fingerprint(), stateAnswered, target); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO inbox(id,lid,conv,sender,verified_by,ts,kind,body,received_at,state,attempts,target,pid,local,sub,reply_to)
		VALUES(?,?,?,?,?,1,'question','',1,?,2,?,'pid-codex',1,?,?)`, edit, edit, conv, w.alice.Address, w.alice.Self().Fingerprint(), stateHelpersWaiting, target, requestEditJob, parent); err != nil {
		t.Fatal(err)
	}
	for _, ref := range []string{edit, parent} {
		c, err := roomCauseIn(db, conv, ref, w.alice.Address, w.alice.Self().Fingerprint())
		if err != nil {
			t.Fatalf("cause %s: %v", ref, err)
		}
		if c.id != parent || c.pid != "pid-codex" || c.state != stateHelpersWaiting {
			t.Fatalf("cause %s resolved to %+v, want the original kept active by its edit", ref, c)
		}
		if stoppedLocalRoomCause(c, "other", w.alice.Address, false) {
			t.Fatalf("cause %s counted as a stopped origin", ref)
		}
	}
	// Once the follow-up ends, the original's own state counts again.
	if _, err := db.Exec(`UPDATE inbox SET state=? WHERE id=?`, stateAnswered, edit); err != nil {
		t.Fatal(err)
	}
	c, err := roomCauseIn(db, conv, edit, w.alice.Address, w.alice.Self().Fingerprint())
	if err != nil || c.state != stateAnswered || !stoppedLocalRoomCause(c, "other", w.alice.Address, false) {
		t.Fatalf("finished follow-up: %+v %v", c, err)
	}
}

// Same report: Sergey brought Codex into a group topic and shared all of it,
// but Claude's earlier messages and their review files never reached Codex.
// An agent's grant names messages of this conversation, other agents'
// messages and their files included (InviteSheet no longer requires a
// people-history group_ref for an agent invitation).
func TestGroupAgentGrantIncludesOtherAgentsFiles(t *testing.T) {
	w := newWorld(t, "")
	persons(t, w.alice)
	runAgent(t, w.alice)
	publishGroupFixtureCaps(t, w.alice, true)
	g, err := w.alice.CreateGroup(tctx(t), "Amazon team")
	if err != nil {
		t.Fatal(err)
	}
	conv := g.Root.ID()
	Harnesses["grantnone"] = harness{bin: filepath.Join(t.TempDir(), "missing"), question: []string{"--question-mode"}, task: []string{"--task-mode"}, stdin: true}
	Harnesses["grantnone2"] = Harnesses["grantnone"]
	t.Cleanup(func() { delete(Harnesses, "grantnone"); delete(Harnesses, "grantnone2") })
	claude, err := w.alice.CreateLocalAgent("Claude", Responder{Harness: "grantnone", Dir: t.TempDir()})
	if err != nil {
		t.Fatal(err)
	}
	codex, err := w.alice.CreateLocalAgent("Codex", Responder{Harness: "grantnone2", Dir: t.TempDir()})
	if err != nil {
		t.Fatal(err)
	}
	if err = w.alice.PublishAgentCatalog(tctx(t)); err != nil {
		t.Fatal(err)
	}
	pc, err := w.alice.InviteNamedAgent(tctx(t), conv, w.alice.Address, claude.ID, nil, nil, "")
	if err != nil || !pc.Claimable() {
		t.Fatalf("invite Claude: %+v %v", pc, err)
	}
	file := filepath.Join(t.TempDir(), "review.md")
	if err = os.WriteFile(file, []byte("# review"), 0o600); err != nil {
		t.Fatal(err)
	}
	sent, err := w.alice.SendAgentMessage(tctx(t), pc.PID, "", "review attached", OutgoingFile{Path: file, Name: "review.md"})
	if err != nil {
		t.Fatalf("Claude's message with a file: %v", err)
	}
	px, err := w.alice.InviteAgentInScope(tctx(t), conv, w.alice.Address, codex.ID, []string{sent.LID}, nil, "", nil)
	if err != nil || !px.Claimable() {
		t.Fatalf("invite Codex sharing Claude's message: %+v %v", px, err)
	}
	c, err := w.alice.ParticipationContext(px.PID, 0)
	if err != nil {
		t.Fatal(err)
	}
	for _, m := range c.Messages {
		if m.LID == sent.LID {
			if len(m.Attachments) != 1 || m.Attachments[0].Name != "review.md" || !m.Attachments[0].Openable {
				t.Fatalf("Claude's file in Codex's context: %+v", m.Attachments)
			}
			return
		}
	}
	t.Fatalf("Claude's shared message missing from Codex's context: %+v", c)
}
