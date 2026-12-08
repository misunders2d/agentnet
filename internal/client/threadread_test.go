package client

import (
	"fmt"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
)

// Opening a device (version 1) thread reads its files per table, not per
// message (MEL-911): the store has one reader, so every per-message read
// queued behind the page's other reads. The number of reads stays the same
// however long the thread is, and each message still shows exactly the files
// its own row records, in order, received ones from attachments and sent ones
// from the sent manifest.
func TestDisplayThreadReadsFilesOncePerPage(t *testing.T) {
	w := newWorld(t, "")
	dir := t.TempDir()
	first, _ := writeFile(t, dir, "first.txt", 3000)
	second, _ := writeFile(t, dir, "second.txt", 4000)
	third, _ := writeFile(t, dir, "third.txt", 5000)
	prev := ""
	send := func(i int, files ...string) {
		t.Helper()
		from, to := w.alice, w.bob.Address
		if i%2 == 1 {
			from, to = w.bob, w.alice.Address
		}
		res, err := from.Send(tctx(t), to, fmt.Sprintf("row %d", i), prev, files...)
		if err != nil {
			t.Fatal(err)
		}
		prev = res.ID
		eventually(t, "row "+res.ID+" on both sides", func() bool { return w.alice.InDeviceThread(res.ID) && w.bob.InDeviceThread(res.ID) })
	}
	// Daemons run only while sending. Count manifest reads so unrelated
	// store work cannot skew the thread's attachment cost.
	stopBob, stopAlice := runAgent(t, w.bob), runAgent(t, w.alice)
	send(0, first, second) // alice → bob, two files in order
	send(1, third)         // bob → alice, one file
	send(2)
	send(3)
	stopAlice()
	stopBob()
	reads := func(a *Agent) (int64, Conversation) {
		t.Helper()
		var n atomic.Int64
		f := func(query string) {
			if strings.HasPrefix(query, "SELECT blob_id, name, size, sha256") || strings.HasPrefix(query, "SELECT message_id, blob_id, name, size, sha256") {
				n.Add(1)
			}
		}
		a.store.db.trace.Store(&f)
		c, err := a.DisplayConversation(prev, 0, 0)
		a.store.db.trace.Store(nil)
		if err != nil {
			t.Fatal(err)
		}
		return n.Load(), c
	}
	check := func(a *Agent, c Conversation) {
		t.Helper()
		withFiles := 0
		for _, m := range c.Messages {
			var want []FileInfo
			var err error
			if m.storedIn {
				want, err = a.store.attachments(m.ID)
			} else {
				want, err = a.store.sentAttachments(m.ID)
			}
			if err != nil {
				t.Fatal(err)
			}
			got := m.Attachments
			same := len(got) == len(want)
			for i := 0; same && i < len(got); i++ {
				g, o := got[i], want[i]
				same = g.BlobID == o.BlobID && g.Name == o.Name && g.Size == o.Size && g.SHA256 == o.SHA256 && g.SavedPath == o.SavedPath && g.ctSize == o.ctSize && g.ctSHA256 == o.ctSHA256
			}
			if !same {
				t.Fatalf("%s %s (stored in %v): files %+v, its row records %+v", a.Address, m.ID, m.storedIn, got, want)
			}
			if len(got) > 0 {
				withFiles++
			}
		}
		names := func(i int) []string {
			var out []string
			for _, f := range c.Messages[i].Attachments {
				out = append(out, f.Name)
			}
			return out
		}
		if withFiles != 2 || !slices.Equal(names(0), []string{"first.txt", "second.txt"}) || !slices.Equal(names(1), []string{"third.txt"}) {
			t.Fatalf("%s: %d messages with files; first %v, second %v", a.Address, withFiles, names(0), names(1))
		}
	}
	for _, a := range []*Agent{w.alice, w.bob} {
		n, c := reads(a)
		if len(c.Messages) != 4 {
			t.Fatalf("%s: %d messages", a.Address, len(c.Messages))
		}
		check(a, c)
		if n != 2 {
			t.Fatalf("%s: %d manifest reads for 4 messages, want 2", a.Address, n)
		}
	}
	stopBob, stopAlice = runAgent(t, w.bob), runAgent(t, w.alice)
	for i := 4; i < 16; i++ {
		send(i)
	}
	stopAlice()
	stopBob()
	for _, a := range []*Agent{w.alice, w.bob} {
		n, c := reads(a)
		if len(c.Messages) != 16 {
			t.Fatalf("%s: %d messages", a.Address, len(c.Messages))
		}
		check(a, c)
		if n != 2 {
			t.Fatalf("%s: %d manifest reads for 16 messages, want 2", a.Address, n)
		}
	}
}
