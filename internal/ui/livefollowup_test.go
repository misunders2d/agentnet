package ui

import (
	"bytes"
	"context"
	"errors"
	"io"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/client"
	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
	"github.com/misunders2d/agentnet/internal/testhub"
)

// MEL-906: a reply to an agent's request with only a pasted picture is a
// whole follow-up on the page's (and Android's) own AgentNet. When the
// answer to that send is lost, the Android send journal resubmits the exact
// request with the stage handles the first send already took: it is the same
// one follow-up, its words and request cannot change under the send ID, and
// the host holds the picture's own bytes once.
func TestLiveRequestFollowupFilesOnlyLostResponse(t *testing.T) {
	t.Setenv("AGENTNET_NOTIFY", "off")
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	dir := filepath.Join(t.TempDir(), "hub")
	testhub.Start(t, dir, "127.0.0.1:0", "")
	alice, err := client.Join(ctx, filepath.Join(t.TempDir(), "alice"), testhub.BootstrapCode(t, dir), "laptop")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { alice.Close() })
	code, err := alice.Invite(ctx, "bob", time.Hour, false)
	if err != nil {
		t.Fatal(err)
	}
	bob, err := client.Join(ctx, filepath.Join(t.TempDir(), "bob"), code, "phone")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { bob.Close() })
	runDaemon(t, alice)
	runDaemon(t, bob)
	pa, pb := NewLive(alice), NewLive(bob)
	eventually := func(what string, cond func() bool) {
		t.Helper()
		for deadline := time.Now().Add(20 * time.Second); !cond(); time.Sleep(50 * time.Millisecond) {
			if time.Now().After(deadline) {
				t.Fatalf("timed out waiting for %s", what)
			}
		}
	}
	if _, _, err := pa.CreatePerson("Alice"); err != nil {
		t.Fatal(err)
	}
	if _, _, err := pb.CreatePerson("Bob"); err != nil {
		t.Fatal(err)
	}
	var conv string
	eventually("bob's DM with alice", func() bool { conv, err = pb.NewDM(alice.Address); return err == nil })
	inv, err := pb.InviteAgent(AgentInvite{Conv: conv, Host: alice.Address})
	if err != nil {
		t.Fatal(err)
	}
	eventually("the invitation at alice", func() bool { d, e := pa.DM(conv); return e == nil && len(d.Agents) == 1 })
	if _, err := pa.DecideAgent(inv.PID, true); err != nil {
		t.Fatal(err)
	}
	eventually("active on bob's page", func() bool {
		d, e := pb.DM(conv)
		return e == nil && len(d.Agents) == 1 && d.Agents[0].State == "active" && d.Agents[0].CanAsk
	})
	asked, err := pb.AskAgent(AgentAsk{PID: inv.PID, Body: "Write the contribution margin document"})
	if err != nil {
		t.Fatal(err)
	}
	asked = storedSend(t, pb, conv, asked)
	ref := envelope.Ref{ID: asked.LID, Fingerprint: bob.Self().Fingerprint()}
	picture := []byte("\x89PNG\r\n\x1a\nphone screenshot")
	stage := func() string {
		t.Helper()
		id, err := pb.StageFile("pasted-picture.png", bytes.NewReader(picture))
		if err != nil {
			t.Fatal(err)
		}
		return id
	}
	d := RequestFollowupDraft{Conv: conv, Ref: ref, ID: protocol.NewID(), Body: " \n", Files: []string{stage()}}
	if note, err := pb.RequestFollowup(d); err != nil || !strings.Contains(note, "queued") {
		t.Fatal("a picture-only reply was refused:", note, err)
	}
	// The answer was lost: the journal resubmits the same request, whose
	// stage handle the first send took, here and after a restart.
	for _, l := range []*Live{pb, NewLive(bob)} {
		if note, err := l.RequestFollowup(d); err != nil || !strings.Contains(note, "already queued") {
			t.Fatal("lost-response retry was not the same follow-up:", note, err)
		}
	}
	// Under that send ID, neither the words nor the file count can change,
	// and a send ID nothing was admitted under still asks for the file again.
	for _, bad := range []RequestFollowupDraft{
		{Conv: conv, Ref: ref, ID: d.ID, Body: "Different words", Files: d.Files},
		{Conv: conv, Ref: ref, ID: d.ID, Body: d.Body, Files: []string{d.Files[0], protocol.NewID()}},
		{Conv: conv, Ref: ref, ID: protocol.NewID(), Body: d.Body, Files: d.Files},
	} {
		if _, err := pb.RequestFollowup(bad); !errors.Is(err, ErrRefused) {
			t.Fatalf("retry %+v: %v", bad, err)
		}
	}
	if _, err := pb.RequestFollowup(RequestFollowupDraft{Conv: conv, Ref: ref, ID: protocol.NewID(), Body: "x", Files: []string{protocol.NewID()}}); err == nil || !strings.Contains(err.Error(), "no longer with AgentNet") {
		t.Fatal("an unknown stage must still ask for the file again:", err)
	}
	// MEL-906 review: the same count of other handles (unknown, or consumed
	// by another send) and an altered attempt are not this send's replay.
	other := stage()
	if _, err := pb.RequestFollowup(RequestFollowupDraft{Conv: conv, Ref: ref, ID: protocol.NewID(), Body: "other", Files: []string{other}}); err != nil {
		t.Fatal(err)
	}
	for _, bad := range []RequestFollowupDraft{
		{Conv: conv, Ref: ref, ID: d.ID, Body: d.Body, Files: []string{protocol.NewID()}},
		{Conv: conv, Ref: ref, ID: d.ID, Body: d.Body, Files: []string{other}},
		{Conv: conv, Ref: ref, ID: d.ID, Body: d.Body, Files: d.Files, Attempt: 2},
		{Conv: conv, Ref: ref, ID: d.ID, Body: d.Body, Files: d.Files, PreviewFile: protocol.NewID()},
	} {
		if note, err := pb.RequestFollowup(bad); err == nil || !strings.Contains(err.Error(), "no longer with AgentNet") {
			t.Fatalf("replay %+v was acknowledged: %q %v", bad, note, err)
		}
	}
	// A follow-up that also carried a link preview: its lost-response retry
	// names both consumed stages and matches the admitted one, preview last.
	previewID, err := pb.StageFile(youtubeFixtureName, bytes.NewReader(youtubeFixtureJPEG(t, true)))
	if err != nil {
		t.Fatal(err)
	}
	withPreview := RequestFollowupDraft{Conv: conv, Ref: ref, ID: protocol.NewID(), Body: youtubeFixtureLink, Files: []string{stage()}, PreviewFile: previewID}
	if _, err := pb.RequestFollowup(withPreview); err != nil {
		t.Fatal(err)
	}
	if note, err := pb.RequestFollowup(withPreview); err != nil || !strings.Contains(note, "already queued") {
		t.Fatal("lost-response retry with a consumed preview was not the same follow-up:", note, err)
	}
	for _, preview := range []string{"", protocol.NewID(), d.Files[0]} {
		bad := withPreview
		bad.PreviewFile = preview
		if note, err := pb.RequestFollowup(bad); err == nil || !strings.Contains(err.Error(), "no longer with AgentNet") {
			t.Fatalf("replay with preview %q instead was acknowledged: %q %v", preview, note, err)
		}
	}
	// Its required picture handed over again: the preview, whose bytes are
	// gone, is identified only by the handle admission took. The lost answer
	// to that restage then replays with the restage's own handles.
	restage := withPreview
	restage.Files, restage.PreviewFile = []string{stage()}, protocol.NewID()
	if note, err := pb.RequestFollowup(restage); err == nil {
		t.Fatal("a restage with an unknown preview handle was acknowledged:", note)
	}
	restage.Files, restage.PreviewFile = []string{stage()}, withPreview.PreviewFile
	if note, err := pb.RequestFollowup(restage); err != nil || !strings.Contains(note, "already queued") {
		t.Fatal("a restage with the admitted preview handle:", note, err)
	}
	if note, err := pb.RequestFollowup(restage); err != nil || !strings.Contains(note, "already queued") {
		t.Fatal("the lost answer of a restage was not replayed:", note, err)
	}
	// Words and a preview only: a retry naming another preview handle is not
	// this follow-up; the admitted handle is.
	previewOnly, err := pb.StageFile(youtubeFixtureName, bytes.NewReader(youtubeFixtureJPEG(t, true)))
	if err != nil {
		t.Fatal(err)
	}
	words := RequestFollowupDraft{Conv: conv, Ref: ref, ID: protocol.NewID(), Body: youtubeFixtureLink + " again", PreviewFile: previewOnly}
	if _, err := pb.RequestFollowup(words); err != nil {
		t.Fatal(err)
	}
	bogus := words
	bogus.PreviewFile = protocol.NewID()
	if note, err := pb.RequestFollowup(bogus); err == nil {
		t.Fatal("a preview-only retry with an unknown preview handle was acknowledged:", note)
	}
	if note, err := pb.RequestFollowup(words); err != nil || !strings.Contains(note, "already queued") {
		t.Fatal("a preview-only retry with the admitted handle:", note, err)
	}
	// Concurrent exact replays while the first send holds its taken stages
	// and has not stored the follow-up yet: each answer is the first one's,
	// and one follow-up is stored.
	gate, release := make(chan struct{}), make(chan struct{})
	pb.followupTaken = func() { close(gate); <-release }
	concurrent := RequestFollowupDraft{Conv: conv, Ref: ref, ID: protocol.NewID(), Body: "Concurrent", Files: []string{stage()}}
	type answer struct {
		note string
		err  error
	}
	answers := make(chan answer, 3)
	go func() { n, e := pb.RequestFollowup(concurrent); answers <- answer{n, e} }()
	<-gate
	pb.followupTaken = nil
	for i := 0; i < 2; i++ {
		go func() { n, e := pb.RequestFollowup(concurrent); answers <- answer{n, e} }()
	}
	waiting := func(id string, n int) func() bool {
		return func() bool {
			pb.followups.mu.Lock()
			defer pb.followups.mu.Unlock()
			return pb.followups.m[id] != nil && pb.followups.m[id].waiting == n
		}
	}
	eventually("the replays waiting on the first send", waiting(concurrent.ID, 2))
	close(release)
	for i := 0; i < 3; i++ {
		if a := <-answers; a.err != nil || !strings.Contains(a.note, "queued for the same agent") {
			t.Fatalf("answer %d: %q %v", i, a.note, a.err)
		}
	}
	if note, err := pb.RequestFollowup(concurrent); err != nil || !strings.Contains(note, "already queued") {
		t.Fatal("a later replay:", note, err)
	}
	eventually("the concurrent follow-up at alice, once", func() bool {
		v, e := pa.DM(conv)
		if e != nil {
			return false
		}
		n := 0
		for _, m := range v.Messages {
			if m.LID == concurrent.ID {
				n++
			}
		}
		if n > 1 {
			t.Fatalf("the concurrent follow-up arrived %d times", n)
		}
		return n == 1
	})
	// The first send fails while a replay waits: the replay reports that
	// failure, never a false acknowledgement or a second send.
	gate, release = make(chan struct{}), make(chan struct{})
	pb.followupTaken = func() { close(gate); <-release }
	failing := RequestFollowupDraft{Conv: conv, Ref: envelope.Ref{ID: protocol.NewID(), Fingerprint: ref.Fingerprint}, ID: protocol.NewID(), Body: "No such request", Files: []string{stage()}}
	go func() { n, e := pb.RequestFollowup(failing); answers <- answer{n, e} }()
	<-gate
	pb.followupTaken = nil
	go func() { n, e := pb.RequestFollowup(failing); answers <- answer{n, e} }()
	eventually("the replay waiting on the failing send", waiting(failing.ID, 1))
	close(release)
	first, second := <-answers, <-answers
	if first.err == nil || second.err == nil || first.err.Error() != second.err.Error() || strings.Contains(second.err.Error(), "no longer with AgentNet") {
		t.Fatalf("the waiting replay did not report the first send's failure: %+v %+v", first, second)
	}
	// A retry that hands the same bytes over again stays one follow-up too.
	retry := d
	retry.Files = []string{stage()}
	if note, err := pb.RequestFollowup(retry); err != nil || !strings.Contains(note, "already queued") {
		t.Fatal("same bytes under a new stage were not the same follow-up:", note, err)
	}
	var got DMMessage
	eventually("the follow-up at alice", func() bool {
		v, e := pa.DM(conv)
		if e != nil {
			return false
		}
		n := 0
		for _, m := range v.Messages {
			if m.LID == d.ID {
				got, n = m, n+1
			}
		}
		if n > 1 {
			t.Fatalf("the follow-up arrived %d times", n)
		}
		return n == 1
	})
	if got.Body != "" && strings.TrimSpace(got.Body) != "" || len(got.Attachments) != 1 || got.Attachments[0].Name != "pasted-picture.png" {
		t.Fatalf("the follow-up as alice holds it: %+v", got)
	}
	r, _, err := pa.OpenFile(ctx, "in", got.ID, 0)
	if err != nil {
		t.Fatal(err)
	}
	held, _ := io.ReadAll(r)
	r.Close()
	if !bytes.Equal(held, picture) {
		t.Fatalf("alice holds %q, not the picture", held)
	}
}
