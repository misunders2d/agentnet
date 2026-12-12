package client

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"filippo.io/age"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// outboxBodies is the distinct bodies stored under lid, and its copy count.
func outboxBodies(t *testing.T, a *Agent, lid string) (map[string]bool, int) {
	t.Helper()
	rows, err := a.store.db.Query(`SELECT body FROM outbox WHERE lid=?`, lid)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	bodies, n := map[string]bool{}, 0
	for rows.Next() {
		var b string
		if err = rows.Scan(&b); err != nil {
			t.Fatal(err)
		}
		bodies[b], n = true, n+1
	}
	return bodies, n
}

func queuedWorkerDone(t *testing.T, a *Agent, conv string) {
	t.Helper()
	eventually(t, "the worker finished", func() bool {
		a.queued.Lock()
		defer a.queued.Unlock()
		_, running := a.queued.workers[conv]
		return !running
	})
}

// (a) An edit while the message waits (pending) and while an attempt is in
// flight (dispatching): the attempt that read the old text loses its commit,
// and each message goes out once, with the new text only.
func TestQueuedEditWhilePendingAndDispatching(t *testing.T) {
	w, _, p, stops := groupTurnsFixture(t)
	stops[w.alice]()
	a, conv := w.alice, p.State.Conv
	a.queued.budget = 20 * time.Second // the in-flight attempt outlives the stall
	reference, err := a.SendConv(WithQueuedSend(tctx(t), protocol.NewID()), conv, ConvOutgoing{Kind: envelope.KindMessage, Origin: envelope.OriginUI, Body: "reference"})
	if err != nil {
		t.Fatal(err)
	}
	_, want := outboxBodies(t, a, reference.LID)
	free := stallPersonChains(t, w, a)
	first, second := protocol.NewID(), protocol.NewID()
	for id, body := range map[string]string{first: "old first"} {
		if _, err = a.QueueSend(ScheduledSendInput{ID: id, Conv: conv, Body: body}, "", 0); err != nil {
			t.Fatal(err)
		}
	}
	eventually(t, "an attempt in flight", func() bool { return queuedRow(t, a, first).State == ScheduledDispatching })
	if _, err = a.QueueSend(ScheduledSendInput{ID: second, Conv: conv, Body: "old second"}, "", 0); err != nil {
		t.Fatal(err)
	}
	if s := queuedRow(t, a, second); s.State != ScheduledPending {
		t.Fatalf("the later message is not waiting its turn: %+v", s)
	}
	before := queuedRow(t, a, first)
	s, applied, err := a.EditQueuedSend(conv, first, "new first")
	if err != nil || !applied || s.Body != "new first" || s.Rev != before.Rev+1 || s.State != ScheduledDispatching {
		t.Fatalf("edit during an attempt: %+v %v %v", s, applied, err)
	}
	if s, applied, err = a.EditQueuedSend(conv, second, "new second"); err != nil || !applied || s.Body != "new second" || s.State != ScheduledPending {
		t.Fatalf("edit of a waiting message: %+v %v %v", s, applied, err)
	}
	free() // the attempt that read "old first" now reaches its commit, which must lose
	eventually(t, "both sent", func() bool { return queuedLIDCopies(t, a, first) > 0 && queuedLIDCopies(t, a, second) > 0 })
	queuedWorkerDone(t, a, conv)
	for id, body := range map[string]string{first: "new first", second: "new second"} {
		bodies, n := outboxBodies(t, a, id)
		if len(bodies) != 1 || !bodies[body] || n != want {
			t.Fatalf("%s stored as %v in %d copies, want %q in %d", id, bodies, n, body, want)
		}
	}
	var a1, a2 int64
	if err = a.store.db.QueryRow(`SELECT min(rowid) FROM outbox WHERE lid=?`, first).Scan(&a1); err != nil {
		t.Fatal(err)
	}
	if err = a.store.db.QueryRow(`SELECT min(rowid) FROM outbox WHERE lid=?`, second).Scan(&a2); err != nil {
		t.Fatal(err)
	}
	if a1 >= a2 {
		t.Fatal("an edit changed the chat's order")
	}
}

// (b) An edit or delete that meets a message stored meanwhile answers
// "not applied" without an error, so the caller edits or deletes the sent
// message; one racing the commit gets one of the two answers, never an error.
func TestQueuedEditDeleteRacingCommitFallsThrough(t *testing.T) {
	w, _, p, stops := groupTurnsFixture(t)
	stops[w.alice]()
	a, conv := w.alice, p.State.Conv
	for i := range 6 {
		id := protocol.NewID()
		if _, err := a.QueueSend(ScheduledSendInput{ID: id, Conv: conv, Body: "racing"}, "", 0); err != nil {
			t.Fatal(err)
		}
		var applied bool
		var err error
		if i%2 == 0 {
			_, applied, err = a.EditQueuedSend(conv, id, "edited in the race")
		} else {
			applied, err = a.DeleteQueuedSend(conv, id)
		}
		if err != nil {
			t.Fatalf("race %d: %v", i, err)
		}
		if !applied {
			if _, err = a.QueuedSendRef(conv, id); err != nil {
				t.Fatalf("race %d: stored, yet no reference to it: %v", i, err)
			}
		}
		eventually(t, "the race settled", func() bool {
			s, found, _ := a.ScheduledSend(id)
			return !found || s.State == ScheduledCancelled || queuedLIDCopies(t, a, id) > 0
		})
		bodies, n := outboxBodies(t, a, id)
		switch {
		case i%2 == 0 && applied && (n == 0 || len(bodies) != 1 || !bodies["edited in the race"]):
			t.Fatalf("race %d: edit applied, stored %v", i, bodies)
		case i%2 == 1 && applied && n != 0:
			t.Fatalf("race %d: deleted, yet stored", i)
		}
	}
	queuedWorkerDone(t, a, conv)
	// Stored before the call: always the fallback, never an error.
	sent, err := a.SendConv(WithQueuedSend(tctx(t), protocol.NewID()), conv, ConvOutgoing{Kind: envelope.KindMessage, Origin: envelope.OriginUI, Body: "stored"})
	if err != nil {
		t.Fatal(err)
	}
	if _, applied, err := a.EditQueuedSend(conv, sent.LID, "late"); applied || err != nil {
		t.Fatalf("edit of a stored message: %v %v", applied, err)
	}
	if applied, err := a.DeleteQueuedSend(conv, sent.LID); applied || err != nil {
		t.Fatalf("delete of a stored message: %v %v", applied, err)
	}
	ref, err := a.QueuedSendRef(conv, sent.LID)
	if err != nil || ref.ID != sent.LID || ref.Conv != conv || ref.Fingerprint != a.Self().Fingerprint() {
		t.Fatalf("reference: %+v %v", ref, err)
	}
	if _, err = a.Revise(tctx(t), ref, "revised after all"); err != nil {
		t.Fatalf("the fallback edit: %v", err)
	}
	// Nothing of this chat: not found, never another chat's message.
	other := newDM(t, a, w.bob)
	if _, _, err = a.EditQueuedSend(other, sent.LID, "x"); !errors.Is(err, ErrNoMessage) {
		t.Fatalf("another chat's message: %v", err)
	}
	if _, err = a.DeleteQueuedSend(conv, protocol.NewID()); !errors.Is(err, ErrNoMessage) {
		t.Fatalf("no such message: %v", err)
	}
	if _, _, err = a.EditQueuedSend(conv, sent.LID, "  "); err == nil {
		t.Fatal("a blank edit")
	}
}

// (c) Deleted before its attempt: cancelled, its text gone, never sent; the
// chat goes on with the next message.
func TestQueuedDeleteBeforeDispatchNeverSends(t *testing.T) {
	w, _, p, stops := groupTurnsFixture(t)
	stops[w.alice]()
	a, conv := w.alice, p.State.Conv
	a.queued.budget = 20 * time.Second
	free := stallPersonChains(t, w, a)
	first, doomed, after := protocol.NewID(), protocol.NewID(), protocol.NewID()
	if _, err := a.QueueSend(ScheduledSendInput{ID: first, Conv: conv, Body: "first"}, "", 0); err != nil {
		t.Fatal(err)
	}
	eventually(t, "an attempt in flight", func() bool { return queuedRow(t, a, first).State == ScheduledDispatching })
	for id, body := range map[string]string{doomed: "never", after: "after"} {
		if _, err := a.QueueSend(ScheduledSendInput{ID: id, Conv: conv, Body: body}, "", 0); err != nil {
			t.Fatal(err)
		}
	}
	if applied, err := a.DeleteQueuedSend(conv, doomed); err != nil || !applied {
		t.Fatalf("delete before dispatch: %v %v", applied, err)
	}
	if s := queuedRow(t, a, doomed); s.State != ScheduledCancelled || s.Body != "" {
		t.Fatalf("deleted as %+v", s)
	}
	free()
	eventually(t, "the others sent", func() bool { return queuedLIDCopies(t, a, first) > 0 && queuedLIDCopies(t, a, after) > 0 })
	queuedWorkerDone(t, a, conv)
	if queuedLIDCopies(t, a, doomed) != 0 {
		t.Fatal("a deleted message went out")
	}
	if _, err := a.QueueSend(ScheduledSendInput{ID: doomed, Conv: conv, Body: "never"}, "", 0); !errors.Is(err, ErrQueuedSendDiscarded) {
		t.Fatalf("a late repeat of a deleted message: %v", err)
	}
}

// (d) A reply (and quote) to an earlier message of the same chat still on its
// way is accepted; both go out in order, linked by the parent's logical id,
// in a group and in a DM, including when both wait in one drain.
func TestQueuedReplyToEarlierQueuedMessage(t *testing.T) {
	w, _, p, stops := groupTurnsFixture(t)
	stops[w.alice]()
	a := w.alice
	a.queued.budget = 200 * time.Millisecond // attempts time out: the next drain holds both
	dm := newDM(t, a, w.bob)
	for _, name := range []string{"group", "dm"} {
		conv := map[string]string{"group": p.State.Conv, "dm": dm}[name]
		t.Run(name, func(t *testing.T) {
			// Each drain waits here until released, so the parent is still on
			// its way when the reply is accepted, whatever the network does.
			gate := make(chan struct{})
			drainStep = func(int) { <-gate }
			released := false
			free := func() {
				if !released {
					released = true
					close(gate)
				}
			}
			t.Cleanup(func() { free(); queuedWorkerDone(t, a, conv); drainStep = nil })
			parent, child := protocol.NewID(), protocol.NewID()
			if _, err := a.QueueSend(ScheduledSendInput{ID: parent, Conv: conv, Body: "parent"}, "", 0); err != nil {
				t.Fatal(err)
			}
			res, err := a.QueueSend(ScheduledSendInput{ID: child, Conv: conv, Body: "child", ReplyTo: parent, Quote: parent}, "", 0)
			if err != nil {
				t.Fatalf("a reply to a message on its way: %v", err)
			}
			if res.Row.ReplyTo != parent || res.Row.Quote != parent {
				t.Fatalf("accepted as %+v", res.Row)
			}
			// The same draft again is the same message.
			if _, err = a.QueueSend(ScheduledSendInput{ID: child, Conv: conv, Body: "child", ReplyTo: parent, Quote: parent}, "", 0); err != nil {
				t.Fatalf("repeat of the reply: %v", err)
			}
			if s := queuedRow(t, a, parent); s.State != ScheduledPending && s.State != ScheduledDispatching {
				t.Fatalf("the parent is no longer on its way: %+v", s)
			}
			free()
			eventually(t, "both sent", func() bool { return queuedLIDCopies(t, a, parent) > 0 && queuedLIDCopies(t, a, child) > 0 })
			var reply, quote string
			var pr, cr int64
			if err = a.store.db.QueryRow(`SELECT coalesce(reply_to,''),coalesce(quote,''),min(rowid) FROM outbox WHERE lid=?`, child).Scan(&reply, &quote, &cr); err != nil {
				t.Fatal(err)
			}
			if err = a.store.db.QueryRow(`SELECT min(rowid) FROM outbox WHERE lid=?`, parent).Scan(&pr); err != nil {
				t.Fatal(err)
			}
			if reply != parent || quote != parent || pr >= cr {
				t.Fatalf("reply %q quote %q, parent row %d child row %d", reply, quote, pr, cr)
			}
			queuedWorkerDone(t, a, conv)
		})
	}
	// A parent discarded first: the reply stops with its reason, never sent.
	conv := p.State.Conv
	free := stallPersonChains(t, w, a)
	parent, child := protocol.NewID(), protocol.NewID()
	if _, err := a.QueueSend(ScheduledSendInput{ID: parent, Conv: conv, Body: "parent"}, "", 0); err != nil {
		t.Fatal(err)
	}
	if _, err := a.QueueSend(ScheduledSendInput{ID: child, Conv: conv, Body: "child", ReplyTo: parent}, "", 0); err != nil {
		t.Fatal(err)
	}
	if applied, err := a.DeleteQueuedSend(conv, parent); err != nil || !applied {
		t.Fatalf("delete the parent: %v %v", applied, err)
	}
	free()
	eventually(t, "the reply stopped", func() bool { return queuedRow(t, a, child).State == ScheduledNeedsReview })
	if s := queuedRow(t, a, child); !strings.Contains(s.Detail, "deleted") || queuedLIDCopies(t, a, child) != 0 {
		t.Fatalf("stopped as %+v", s)
	}
	plainWords(t, queuedRow(t, a, child).Detail)
	// A reply naming another chat's message on its way is refused.
	other := protocol.NewID()
	if _, err := a.QueueSend(ScheduledSendInput{ID: protocol.NewID(), Conv: dm, Body: "x", ReplyTo: other}, "", 0); err == nil {
		t.Fatal("a reply to an unknown message was accepted")
	}
}

// (e) Plain text is accepted while another send holds the scheduled-files
// lock (hashing and encrypting a large file), and repeats of one id still
// meet one record without that lock.
func TestScheduledTextNotBlockedByFilesLock(t *testing.T) {
	w, _, p, stops := groupTurnsFixture(t)
	stops[w.alice]()
	a, conv := w.alice, p.State.Conv
	release, err := a.scheduledFilesLock()
	if err != nil {
		t.Fatal(err)
	}
	defer release()
	id := protocol.NewID()
	done := make(chan error, 4)
	var wg sync.WaitGroup
	for range 4 {
		wg.Go(func() {
			_, e := a.QueueSend(ScheduledSendInput{ID: id, Conv: conv, Body: "plain text"}, "", 0)
			done <- e
		})
	}
	waited := make(chan struct{})
	go func() { wg.Wait(); close(waited) }()
	select {
	case <-waited:
	case <-time.After(5 * time.Second):
		t.Fatal("a text send waited on the files lock")
	}
	close(done)
	for e := range done {
		if e != nil {
			t.Fatalf("repeat: %v", e)
		}
	}
	var rows int
	if err = a.store.db.QueryRow(`SELECT count(*) FROM scheduled_sends WHERE id=?`, id).Scan(&rows); err != nil || rows > 1 {
		t.Fatalf("records for one send: %d %v", rows, err)
	}
	// A file send still takes the lock.
	path, _ := writeFile(t, t.TempDir(), "big.bin", 3000)
	fileDone := make(chan error, 1)
	go func() {
		_, e := a.QueueSend(ScheduledSendInput{ID: protocol.NewID(), Conv: conv, Body: "with a file", Files: []OutgoingFile{{Path: path}}}, "", 0)
		fileDone <- e
	}()
	select {
	case e := <-fileDone:
		t.Fatalf("a file send did not wait for the files lock: %v", e)
	case <-time.After(300 * time.Millisecond):
	}
	release()
	if e := <-fileDone; e != nil {
		t.Fatal(e)
	}
}

// (f) Parallel sealing keeps each copy's files in order, seals every copy to
// its own recipient, and on a failure leaves every spooled file named in its
// copy's attachments, so the caller's release finds all of them.
func TestSpoolAndSealParallel(t *testing.T) {
	w := newWorld(t, "")
	a := w.alice
	dir := t.TempDir()
	var files []OutgoingFile
	for _, name := range []string{"a.bin", "b.bin", "c.bin"} {
		path, _ := writeFile(t, dir, name, 20000)
		files = append(files, OutgoingFile{Path: path, Name: name})
	}
	build := func(n int) ([]outCopy, []sealing, []*age.X25519Identity) {
		var copies []outCopy
		var seals []sealing
		var ids []*age.X25519Identity
		for range n {
			id, err := age.GenerateX25519Identity()
			if err != nil {
				t.Fatal(err)
			}
			ids = append(ids, id)
			copies = append(copies, outCopy{in: envelope.Inner{V: 1, ID: protocol.NewID(), From: a.Address, To: a.Address, TS: time.Now().Unix(), Kind: envelope.KindMessage, Body: "files"}})
			seals = append(seals, sealing{recipient: id.Recipient()})
		}
		return copies, seals, ids
	}
	spooled := func() map[string]bool {
		entries, _ := os.ReadDir(filepath.Join(a.home, "spool"))
		out := map[string]bool{}
		for _, e := range entries {
			out[strings.TrimSuffix(e.Name(), ".age")] = true
		}
		return out
	}
	before := spooled()
	copies, seals, ids := build(7)
	if err := a.spoolAndSeal(copies, seals, files); err != nil {
		t.Fatal(err)
	}
	for i, c := range copies {
		if len(c.in.Attachments) != len(files) {
			t.Fatalf("copy %d has %d files", i, len(c.in.Attachments))
		}
		for j, att := range c.in.Attachments {
			if att.Name != files[j].Name {
				t.Fatalf("copy %d file %d is %q", i, j, att.Name)
			}
		}
		if c.env.ID != c.in.ID || len(c.env.Blobs) != len(files) {
			t.Fatalf("copy %d sealed as %+v", i, c.env)
		}
		if _, err := age.Decrypt(bytes.NewReader(c.env.CT), ids[i]); err != nil {
			t.Fatalf("copy %d not sealed to its recipient: %v", i, err)
		}
	}
	for _, c := range copies {
		a.releaseSpool(envelope.Envelope{ID: c.in.ID, Blobs: blobsOf(c.in.Attachments)})
	}
	// A file gone half way: an error, and nothing spooled outside the copies.
	broken := append(append([]OutgoingFile{}, files[:2]...), OutgoingFile{Path: filepath.Join(dir, "missing.bin"), Name: "missing.bin"})
	copies, seals, _ = build(7)
	if err := a.spoolAndSeal(copies, seals, broken); err == nil {
		t.Fatal("a missing file sealed")
	}
	named := map[string]bool{}
	for _, c := range copies {
		for _, b := range blobsOf(c.in.Attachments) {
			named[b.ID] = true
		}
	}
	for id := range spooled() {
		if !before[id] && !named[id] && !strings.HasPrefix(id, ".") {
			t.Fatalf("spooled file %s is in no copy: the caller cannot release it", id)
		}
	}
	for _, c := range copies {
		a.releaseSpool(envelope.Envelope{ID: c.in.ID, Blobs: blobsOf(c.in.Attachments)})
	}
	for id := range spooled() {
		if !before[id] {
			t.Fatalf("spooled file %s left after release", id)
		}
	}
}

// keepSent of a file already kept finds it by its hash and leaves that copy
// as it is (no new encryption, rename or sync); a new file is still kept.
func TestKeepSentReusesKeptCopy(t *testing.T) {
	w := newWorld(t, "")
	a := w.alice
	path, data := writeFile(t, t.TempDir(), "photo.jpg", 50000)
	if err := a.keepSent(path); err != nil {
		t.Fatal(err)
	}
	keptFile := a.keptPath(sha(data))
	before, err := os.ReadFile(keptFile)
	if err != nil {
		t.Fatal(err)
	}
	info, _ := os.Stat(keptFile)
	old := time.Now().Add(-time.Hour)
	if err = os.Chtimes(keptFile, old, old); err != nil {
		t.Fatal(err)
	}
	if err = a.keepSent(path); err != nil {
		t.Fatal(err)
	}
	after, err := os.ReadFile(keptFile)
	again, _ := os.Stat(keptFile)
	if err != nil || !bytes.Equal(before, after) || !os.SameFile(info, again) || !again.ModTime().Equal(old) {
		t.Fatalf("the kept copy was written again: %v", err)
	}
	entries, _ := os.ReadDir(filepath.Join(a.home, "kept"))
	for _, e := range entries {
		if strings.HasPrefix(e.Name(), ".kept-") {
			t.Fatalf("a temporary copy left: %s", e.Name())
		}
	}
	other, otherData := writeFile(t, t.TempDir(), "other.jpg", 1000)
	if err = a.keepSent(other); err != nil {
		t.Fatal(err)
	}
	if _, err = os.Stat(a.keptPath(sha(otherData))); err != nil {
		t.Fatal("a new file not kept", err)
	}
	plain, err := a.openKept(t.TempDir(), sha(data), int64(len(data)))
	if err != nil {
		t.Fatal(err)
	}
	if got, _ := os.ReadFile(plain); !bytes.Equal(got, data) {
		t.Fatal("the kept copy does not open to the file")
	}
}

// A parent and its reply waiting together reach one drain: the reply ends the
// drain (the parent is only staged, not stored), goes in the next, and both
// are linked; a reply without a topic to a parent that opened one is placed
// in that topic at once, as the stored parent would place it.
func TestQueuedReplyToParentInSameDrain(t *testing.T) {
	w, _, p, stops := groupTurnsFixture(t)
	stops[w.alice]()
	a := w.alice
	dm := newDM(t, a, w.bob)
	for _, name := range []string{"group", "dm"} {
		conv := map[string]string{"group": p.State.Conv, "dm": dm}[name]
		t.Run(name, func(t *testing.T) {
			q := &a.queued
			q.Lock()
			q.closed = true // accepted while no worker runs: one drain fetches all
			q.Unlock()
			opener, parent, child, topical := protocol.NewID(), protocol.NewID(), protocol.NewID(), protocol.NewID()
			drafts := []ScheduledSendInput{
				{ID: parent, Conv: conv, Body: "parent"},
				{ID: child, Conv: conv, Body: "child", ReplyTo: parent, Quote: parent},
				{ID: opener, Conv: conv, Topic: "new", Body: "opens a topic"},
				{ID: topical, Conv: conv, Body: "reply in that topic", ReplyTo: opener, Quote: opener},
			}
			for _, d := range drafts {
				if _, err := a.QueueSend(d, "", 0); err != nil {
					q.Lock()
					q.closed = false
					q.Unlock()
					t.Fatalf("%s: %v", d.Body, err)
				}
			}
			topic := queuedRow(t, a, opener).Topic
			if topic == "" || queuedRow(t, a, topical).Topic != topic {
				t.Fatalf("the reply is not placed in its parent's topic %q: %+v", topic, queuedRow(t, a, topical))
			}
			var steps []int
			var mu sync.Mutex
			drainStep = func(i int) { mu.Lock(); steps = append(steps, i); mu.Unlock() }
			defer func() { drainStep = nil }()
			q.Lock()
			q.closed = false
			q.Unlock()
			a.driveQueuedSends()
			eventually(t, "all sent", func() bool {
				for _, d := range drafts {
					if queuedLIDCopies(t, a, d.ID) == 0 {
						return false
					}
				}
				return true
			})
			queuedWorkerDone(t, a, conv)
			mu.Lock()
			if len(steps) == 0 || steps[0] != 0 || len(steps) < 2 || steps[1] != 1 {
				t.Fatalf("drain steps %v: the parent and its reply were not in one drain", steps)
			}
			mu.Unlock()
			for _, pair := range [][2]string{{parent, child}, {opener, topical}} {
				var reply, quote, gotTopic string
				var pr, cr int64
				if err := a.store.db.QueryRow(`SELECT coalesce(reply_to,''),coalesce(quote,''),coalesce(topic,''),min(rowid) FROM outbox WHERE lid=?`, pair[1]).Scan(&reply, &quote, &gotTopic, &cr); err != nil {
					t.Fatal(err)
				}
				if err := a.store.db.QueryRow(`SELECT min(rowid) FROM outbox WHERE lid=?`, pair[0]).Scan(&pr); err != nil {
					t.Fatal(err)
				}
				if reply != pair[0] || quote != pair[0] || pr >= cr {
					t.Fatalf("reply %q quote %q, parent row %d reply row %d", reply, quote, pr, cr)
				}
				if pair[0] == opener && gotTopic != topic {
					t.Fatalf("stored in topic %q, want %q", gotTopic, topic)
				}
			}
		})
	}
}
