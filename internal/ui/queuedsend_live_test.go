package ui

import (
	"context"
	"database/sql"
	"errors"
	"io"
	"net/http"
	"net/url"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/client"
	"github.com/misunders2d/agentnet/internal/lockfile"
	"github.com/misunders2d/agentnet/internal/protocol"
	"github.com/misunders2d/agentnet/internal/testhub"
)

func queuedRowsOf(t *testing.T, l *Live, conv, lid string) (rows []DMMessage) {
	t.Helper()
	thread, err := l.DM(conv)
	if err != nil {
		t.Fatal(err)
	}
	for _, m := range thread.Messages {
		if m.LID == lid {
			rows = append(rows, m)
		}
	}
	return rows
}

func TestLiveFileSendToHumanReceiverQueuesWhileSpoolBusy(t *testing.T) {
	bob, live, _, conv, db := queuedSendWorld(t)
	var seq int
	var schema, database string
	if err := db.QueryRow("PRAGMA database_list").Scan(&seq, &schema, &database); err != nil || schema != "main" {
		t.Fatalf("find fixture database: %s, %v", schema, err)
	}
	unlock, err := lockfile.Wait(filepath.Join(filepath.Dir(database), "spool.lock"))
	if err != nil {
		t.Fatal(err)
	}
	defer unlock()
	const content = "an attachment kept before the spool becomes available"
	stage := func(payload string) []string {
		t.Helper()
		file, err := live.StageFile("receipt.txt", strings.NewReader(payload))
		if err != nil {
			t.Fatal(err)
		}
		return []string{file}
	}
	id := protocol.NewID()
	draft := DMDraft{ID: id, Conv: conv, Body: "manual reply", Files: stage(content), ReplyReceiver: &ReplyReceiverSelection{Kind: "human"}}
	type result struct {
		sent Sent
		err  error
	}
	done := make(chan result, 1)
	go func() {
		sent, err := live.SendDM(draft)
		done <- result{sent, err}
	}()
	var sent Sent
	select {
	case r := <-done:
		if r.err != nil || r.sent.LID != id || r.sent.State != "queued" {
			t.Fatalf("file send was not queued: %+v, %v", r.sent, r.err)
		}
		sent = r.sent
	case <-time.After(1100 * time.Millisecond):
		unlock()
		<-done
		t.Fatal("a busy spool blocked local acceptance of the file")
	}
	if rows := queuedRowsOf(t, live, conv, id); len(rows) != 1 || rows[0].QueuedSend == nil {
		t.Fatalf("accepted file is missing from the timeline: %+v", rows)
	}
	draft.Files = stage(content)
	if again, err := live.SendDM(draft); err != nil || again.LID != id {
		t.Fatalf("repeat of accepted send: %+v, %v", again, err)
	}
	conflict := draft
	conflict.Files, conflict.ReplyReceiver = stage(content), nil
	if _, err := live.SendDM(conflict); err == nil {
		t.Fatal("retry changed the reply receiver while the file was queued")
	}
	unlock()
	sent = storedSend(t, live, conv, sent)
	bindings, err := bob.ReplyReceiverBindings()
	if err != nil || len(bindings) != 1 || bindings[0].RequestRef != id || bindings[0].Receiver.Kind != "human" {
		t.Fatalf("exact local reply receiver was not saved: %+v, %v", bindings, err)
	}
	file, _, err := live.OpenFile(context.Background(), "out", sent.ID, 0)
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	if bytes, err := io.ReadAll(file); err != nil || string(bytes) != content {
		t.Fatalf("saved attachment: %q, %v", bytes, err)
	}
	for deadline := time.Now().Add(5 * time.Second); ; {
		_, found, err := bob.ScheduledSend(id)
		if err != nil {
			t.Fatal(err)
		}
		if !found {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("the dispatched queue row was not retired")
		}
		time.Sleep(10 * time.Millisecond)
	}
	draft.Files = stage(content)
	if again, err := live.SendDM(draft); err != nil || again.LID != id {
		t.Fatalf("repeat of stored send: %+v, %v", again, err)
	}
	conflict.Files = stage(content)
	if _, err := live.SendDM(conflict); err == nil {
		t.Fatal("retry changed the reply receiver after the file was stored")
	}
	draft.Files = stage("A" + content[1:])
	if _, err := live.SendDM(draft); err == nil {
		t.Fatal("retry acknowledged a different attachment after the file was stored")
	}
}

// The incident in MEL-748, end to end through the app's own calls: a message
// submission that hangs must not make the composer wait, cancel the message or show
// a request URL, and the same message sent again stays one message.
func TestLiveSendAcceptsThroughAStalledRequest(t *testing.T) {
	alice, bob, live, hub := liveWorldHub(t)
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	for _, a := range []*client.Agent{alice, bob} {
		if _, err := a.CreatePerson(ctx, "Person of "+a.Address); err != nil {
			t.Fatal(err)
		}
	}
	run, stop := context.WithCancel(ctx)
	done := make(chan struct{})
	go func() { alice.Run(run, client.RunOptions{}); close(done) }()
	defer func() { stop(); <-done }()
	var conv string
	for deadline := time.Now().Add(20 * time.Second); conv == ""; time.Sleep(50 * time.Millisecond) {
		c, err := bob.CreateDM(ctx, alice.Address)
		if err == nil {
			conv = c
		} else if time.Now().After(deadline) {
			t.Fatalf("no DM: %v", err)
		}
	}
	release := make(chan struct{})
	var once sync.Once
	var entered sync.Once
	held := make(chan struct{})
	free := func() {
		once.Do(func() {
			hub.SetHold(nil)
			close(release)
		})
	}
	defer free()
	hub.SetHold(func(r *http.Request) {
		if r.Header.Get(protocol.HeaderAgent) == bob.Address && r.Method == http.MethodPost && r.URL.Path == "/v1/messages" {
			entered.Do(func() { close(held) })
			<-release
		}
	})

	id, started := protocol.NewID(), time.Now()
	sent, err := live.SendDM(DMDraft{ID: id, Conv: conv, Body: "kept through a stall"})
	if err != nil {
		t.Fatal(err)
	}
	if took := time.Since(started); took >= time.Second {
		t.Fatalf("the composer waited %v for a stalled request", took)
	}
	if sent.State != "queued" || sent.LID != id {
		t.Fatalf("not accepted as queued: %+v", sent)
	}
	rows := queuedRowsOf(t, live, conv, id)
	if len(rows) != 1 || rows[0].QueuedSend == nil || rows[0].Body != "kept through a stall" {
		t.Fatalf("no queued row in the chat: %+v", rows)
	}
	for _, words := range []string{rows[0].StateText, rows[0].Detail} {
		if strings.Contains(words, "/v1/") || strings.Contains(words, "deadline") {
			t.Fatalf("request text in the chat: %q", words)
		}
	}
	select {
	case <-held:
	case <-ctx.Done():
		t.Fatal("no message submission reached the stall")
	}

	// Send again while the first attempt is still out: the same message.
	again, err := live.SendDM(DMDraft{ID: id, Conv: conv, Body: "kept through a stall"})
	if err != nil {
		t.Fatalf("repeat: %v", err)
	}
	if again.LID != id {
		t.Fatalf("repeat became another message: %+v", again)
	}
	if rows = queuedRowsOf(t, live, conv, id); len(rows) != 1 {
		t.Fatalf("repeat made %d rows", len(rows))
	}

	// One that is cancelled by the person never goes out.
	gone := protocol.NewID()
	if _, err = live.SendDM(DMDraft{ID: gone, Conv: conv, Body: "changed my mind"}); err != nil {
		t.Fatal(err)
	}
	if _, err = live.ChangeSchedule(ctx, "discard_send", ScheduleDraft{ID: gone}); err != nil {
		t.Fatal(err)
	}
	if rows = queuedRowsOf(t, live, conv, gone); len(rows) != 0 {
		t.Fatalf("a cancelled message stays in the chat: %+v", rows)
	}

	// One held by the person stays in its chat, stopped, with its words; an
	// invalid id is refused before anything changes.
	if _, err = live.ChangeSchedule(ctx, "hold_send", ScheduleDraft{ID: "not-an-id"}); err == nil {
		t.Fatal("hold accepted an invalid id")
	}
	holdID := protocol.NewID()
	if _, err = live.SendDM(DMDraft{ID: holdID, Conv: conv, Body: "hold this one"}); err != nil {
		t.Fatal(err)
	}
	if row, err := live.ChangeSchedule(ctx, "hold_send", ScheduleDraft{ID: holdID}); err != nil || row.State != client.ScheduledNeedsReview || row.Body != "hold this one" {
		t.Fatalf("hold: %+v %v", row, err)
	}
	if rows = queuedRowsOf(t, live, conv, holdID); len(rows) != 1 || rows[0].QueuedSend == nil || rows[0].QueuedSend.State != client.ScheduledNeedsReview || rows[0].Body != "hold this one" {
		t.Fatalf("a held message left its chat or lost its words: %+v", rows)
	}

	// The queued draft has reached the outbox, but the Hub has not accepted it.
	if rows = queuedRowsOf(t, live, conv, id); len(rows) != 1 || rows[0].Delivery != "queued" {
		t.Fatalf("not waiting on the stall: %+v", rows)
	}
	free()
	var stored DMMessage
	for deadline := time.Now().Add(60 * time.Second); ; time.Sleep(50 * time.Millisecond) {
		if rows = queuedRowsOf(t, live, conv, id); len(rows) == 1 && rows[0].QueuedSend == nil && (rows[0].Delivery == "custody" || rows[0].Delivery == "delivered") {
			stored = rows[0]
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("never stored after the stall: %+v", rows)
		}
	}
	if stored.Body != "kept through a stall" {
		t.Fatalf("stored %+v", stored)
	}
	if rows = queuedRowsOf(t, live, conv, gone); len(rows) != 0 {
		t.Fatalf("a cancelled message went out: %+v", rows)
	}
	// What the peer gets is one copy of the one message.
	for deadline := time.Now().Add(30 * time.Second); ; time.Sleep(50 * time.Millisecond) {
		msgs, _ := alice.ConversationMessages(conv)
		kept, cancelled := 0, 0
		for _, m := range msgs {
			switch m.Body {
			case "kept through a stall":
				kept++
			case "changed my mind":
				cancelled++
			}
		}
		if cancelled != 0 || kept > 1 {
			t.Fatalf("peer got %d kept and %d cancelled", kept, cancelled)
		}
		if kept == 1 {
			return
		}
		if time.Now().After(deadline) {
			t.Fatal("the peer never got it")
		}
	}
}

func TestSentenceKeepsRequestTextOutAndStaysTrue(t *testing.T) {
	deadline := &url.Error{Op: "Get", URL: "https://hub.example/v1/persons/abc/chain?after=1", Err: context.DeadlineExceeded}
	for _, err := range []error{deadline, context.DeadlineExceeded, errors.Join(errors.New("post"), deadline), &client.HubError{Status: 502, Msg: "bad gateway"}} {
		got := sentence(err)
		if strings.Contains(got, "http") || strings.Contains(got, "deadline") || strings.Contains(got, "/v1/") || strings.Contains(got, "bad gateway") {
			t.Fatalf("%v became %q", err, got)
		}
		if strings.Contains(got, "in time") {
			t.Fatalf("%v claims a timeout it may not have been: %q", err, got)
		}
	}
	if got := sentence(&client.HubError{Status: http.StatusUpgradeRequired, Code: "update_required"}); !strings.Contains(got, "latest AgentNet") {
		t.Fatalf("a device that must update reads %q", got)
	}
	if got := sentence(errors.New("cannot be retried: this person left")); got != "This person left" {
		t.Fatalf("a real reason lost: %q", got)
	}
}

// A send stored between the thread's two reads is in both: one row, the stored one.
func TestQueuedRowStoredMeanwhileIsShownOnce(t *testing.T) {
	at := time.Now()
	rows := []client.ConvMessage{{ID: "copy", LID: "lid", Dir: "out", Body: "stored", At: at.Unix()}}
	queued := []client.ScheduledSend{{ID: "lid", Body: "stored", Created: at}, {ID: "other", Body: "waits", Created: at}}
	got := pageOrder(rows, queued)
	if len(got) != 2 || got[0].row != 0 || got[1].queued != 1 || queuedMessage(queued[got[1].queued], "me").ID != "other" {
		t.Fatalf("rows: %+v", got)
	}
}

// queuedSendWorld is bob's app with a DM to alice, and a second connection to its
// store for what only a failed attempt or another device would write.
func queuedSendWorld(t *testing.T) (*client.Agent, *Live, *testhub.Proc, string, *sql.DB) {
	t.Helper()
	home := t.TempDir()
	alice, bob, live, hub := liveWorldHubAt(t, home)
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	for _, a := range []*client.Agent{alice, bob} {
		if _, err := a.CreatePerson(ctx, "Person of "+a.Address); err != nil {
			t.Fatal(err)
		}
	}
	runDaemon(t, alice)
	var conv string
	for deadline := time.Now().Add(20 * time.Second); conv == ""; time.Sleep(50 * time.Millisecond) {
		c, err := bob.CreateDM(ctx, alice.Address)
		if err == nil {
			conv = c
		} else if time.Now().After(deadline) {
			t.Fatalf("no DM: %v", err)
		}
	}
	side, err := sql.Open("sqlite", "file:"+filepath.Join(home, "agent.db")+"?_pragma=busy_timeout(10000)")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { side.Close() })
	return bob, live, hub, conv, side
}

// Discard must never first approve the message again: retrying it read the
// current audience as approved and started its sender, which could win.
func TestDiscardingAStoppedMessageDoesNotRetryIt(t *testing.T) {
	bob, live, hub, conv, side := queuedSendWorld(t)
	release := make(chan struct{})
	defer close(release)
	hub.SetHold(func(r *http.Request) {
		if r.Header.Get(protocol.HeaderAgent) == bob.Address && (strings.HasPrefix(r.URL.Path, "/v1/persons/") || r.URL.Path == "/v1/stream") {
			<-release
		}
	})
	defer hub.SetHold(nil)
	bob.NetworkChanged() // end live-list currency so this send stalls on its roster GET
	id := protocol.NewID()
	if _, err := live.SendDM(DMDraft{ID: id, Conv: conv, Body: "not after all"}); err != nil {
		t.Fatal(err)
	}
	if _, err := side.Exec(`UPDATE scheduled_sends SET state='needs_review',detail='Stopped.' WHERE id=?`, id); err != nil {
		t.Fatal(err)
	}
	stopped, _, err := bob.ScheduledSend(id)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = live.ChangeSchedule(context.Background(), "discard_send", ScheduleDraft{ID: id}); err != nil {
		t.Fatal(err)
	}
	gone, _, err := bob.ScheduledSend(id)
	if err != nil {
		t.Fatal(err)
	}
	if gone.State != client.ScheduledCancelled || gone.Rev != stopped.Rev+1 {
		t.Fatalf("discard did more than discard: revision %d to %d, state %s", stopped.Rev, gone.Rev, gone.State)
	}
}

// A refused message stays where it was sent, with its words, whatever the timing:
// its text was durable before anything could refuse it, and handing it back to
// the composer alone could lose it with a lost answer.
func TestARefusedMessageStaysInItsPlace(t *testing.T) {
	_, live, _, conv, side := queuedSendWorld(t)
	if _, err := side.Exec(`UPDATE persons SET state='conflict' WHERE state<>'self'`); err != nil {
		t.Fatal(err)
	}
	id := protocol.NewID()
	sent, err := live.SendDM(DMDraft{ID: id, Conv: conv, Body: "kept when refused"})
	if err != nil {
		t.Fatalf("the send was refused with no record left: %v", err)
	}
	if sent.LID != id {
		t.Fatalf("became another message: %+v", sent)
	}
	var row DMMessage
	for deadline := time.Now().Add(20 * time.Second); ; time.Sleep(50 * time.Millisecond) {
		rows := queuedRowsOf(t, live, conv, id)
		if len(rows) == 1 && rows[0].State == "failed" {
			row = rows[0]
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("not stopped in its chat: %+v", rows)
		}
	}
	if row.Body != "kept when refused" || row.QueuedSend == nil || row.StateText == "" {
		t.Fatalf("content or reason lost: %+v", row)
	}
	for _, words := range []string{row.StateText, row.Detail} {
		if strings.Contains(words, "/v1/") || strings.Contains(words, "deadline") {
			t.Fatalf("request text in the chat: %q", words)
		}
	}
	// Send again: the same message, still one row.
	if _, err = live.SendDM(DMDraft{ID: id, Conv: conv, Body: "kept when refused"}); err != nil {
		t.Fatalf("repeat: %v", err)
	}
	if rows := queuedRowsOf(t, live, conv, id); len(rows) != 1 {
		t.Fatalf("repeat made %d rows", len(rows))
	}
}

// storedSend waits for an accepted message to be stored for sending and answers
// with it as stored. SendDM stays 250 ms to hear the first attempt; past that it
// answers with the queued row's id, which the page follows by LID, and a slower
// or race-built run gets that answer too. A test that goes on to act on the stored
// message waits for it here, as the page does; the 250 ms path itself is unchanged.
func storedSend(t *testing.T, l *Live, conv string, sent Sent) Sent {
	t.Helper()
	if sent.LID == "" {
		t.Fatalf("send has no LID: %+v", sent)
	}
	deadline := time.Now().Add(30 * time.Second)
	for {
		copies, err := l.a.SentCopies(sent.LID)
		if err != nil {
			t.Fatal(err)
		}
		if len(copies) > 0 {
			sent.ID, sent.State = copies[0].ID, copies[0].State
			return sent
		}
		if time.Now().After(deadline) {
			t.Fatalf("message %s in %s was not stored: %+v", sent.LID, conv, queuedRowsOf(t, l, conv, sent.LID))
		}
		time.Sleep(20 * time.Millisecond)
	}
}

// Page bounds and the rendered rows must agree even when local acceptance,
// the signed send second and arrival are far apart during reconnect.
func TestQueuedPageUsesDisplayOrderOnce(t *testing.T) {
	shown := []client.ConvMessage{
		{ID: "local", LID: "local", Dir: "out", At: 10, Sent: 70},
		{ID: "received", LID: "received", Dir: "in", At: 80, Sent: 30},
		{ID: "own", LID: "own", Dir: "out", Via: "me/phone", At: 90, Sent: 50},
	}
	waiting := []client.ScheduledSend{
		{ID: "one", Created: time.Unix(20, 0)},
		{ID: "two", Created: time.Unix(40, 0), State: client.ScheduledNeedsReview, Detail: "retry"},
		{ID: "one", Created: time.Unix(60, 0)},
		{ID: "local", Created: time.Unix(65, 0)},
	}
	got := pageOrder(shown, waiting)
	want := []pageSlot{{0, -1}, {-1, 0}, {1, -1}, {-1, 1}, {2, -1}}
	if !slices.Equal(got, want) {
		t.Fatalf("display order: got %v, want %v", got, want)
	}
	failed := queuedMessage(waiting[got[3].queued], "me")
	if failed.ID != "two" || failed.State != "failed" || failed.StateText != "retry" {
		t.Fatalf("failed message moved or lost its retry state: %+v", failed)
	}
}
