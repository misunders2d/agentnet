package client

import (
	"fmt"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/misunders2d/agentnet/internal/identity"
)

func TestDisplayThreadKeepsFilesAtBatchBoundary(t *testing.T) {
	id, err := identity.Generate()
	if err != nil {
		t.Fatal(err)
	}
	s, err := openStore(filepath.Join(t.TempDir(), "probe.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.db.Close() })
	a := &Agent{Address: "owner/laptop", id: id, store: s}
	tx, err := s.db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	run := func(q string, args ...any) {
		t.Helper()
		if _, err := tx.Exec(q, args...); err != nil {
			t.Fatal(err)
		}
	}
	root := fmt.Sprintf("%032x", 1)
	last := fmt.Sprintf("%032x", 500)
	for i := 1; i <= 500; i++ {
		msg := fmt.Sprintf("%032x", i)
		serialized := fmt.Sprintf(`{"id":%q,"from":%q,"to":%q,"kind":"message"}`, msg, a.Address, a.Address)
		parent := root
		if i == 1 {
			parent = ""
		}
		run(`INSERT INTO outbox(id,recipient,body,envelope,state,created_at,reply_to) VALUES(?,?,'fixture',?,'delivered',?,nullif(?,''))`, msg, a.Address, serialized, i, parent)
	}
	run(`INSERT INTO inbox(id,sender,ts,kind,body,reply_to,received_at,verified_by) VALUES(?, ?, 500, 'message', 'fixture', ?, 500, ?)`, last, a.Address, root, a.Self().Fingerprint())
	run(`INSERT INTO sent_attachments(message_id,blob_id,name,size,sha256) VALUES(?, 'blob', 'one.txt', 5, 'sha')`, last)
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	view, err := a.DisplayConversation(root, 0, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(view.Messages) != 501 || view.Messages[499].ID != last || view.Messages[500].ID != last {
		t.Fatalf("setup failed to get the two self copies on opposite sides of a chunk: %d rows", len(view.Messages))
	}
	for _, m := range view.Messages[499:] {
		if len(m.Attachments) != 1 {
			t.Fatalf("want the sole manifest entry for each copy of %s, got %d files", last, len(m.Attachments))
		}
	}
	var wantCounts PeerTopics
	wantTopic, err := a.TopicOf(last, &wantCounts)
	if err != nil {
		t.Fatal(err)
	}
	groupReads, linkReads := 0, 0
	trace := func(query string) {
		if strings.HasPrefix(query, "SELECT id, kind, state, read_at IS NULL, coalesce(reply_to") {
			groupReads++
		}
		if query == peerLinksQuery {
			linkReads++
		}
	}
	s.db.trace.Store(&trace)
	gotView, gotTopic, counts, err := a.DisplayThread(last)
	s.db.trace.Store(nil)
	if err != nil {
		t.Fatal(err)
	}
	if groupReads != 1 || linkReads != 1 || !reflect.DeepEqual(gotView, view) || !reflect.DeepEqual(gotTopic, wantTopic) || !reflect.DeepEqual(counts, wantCounts) {
		t.Fatalf("combined thread must match separate views with one grouping and one link read, got %d grouping reads and %d link reads", groupReads, linkReads)
	}
}
