package client

import (
	"fmt"
	"maps"
	"path/filepath"
	"testing"

	"github.com/misunders2d/agentnet/internal/protocol"
	"github.com/misunders2d/agentnet/internal/sqlitedb"
)

func TestAttentionFullBatchMatchesExactPoints(t *testing.T) {
	db, err := sqlitedb.Open(filepath.Join(t.TempDir(), "attention.db"), []string{attentionMarkSchema})
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	refs := make([]protocol.ReadRef, 127)
	for i := range refs {
		refs[i] = protocol.ReadRef{Conv: "chat", Fingerprint: "author", LID: fmt.Sprint(i)}
	}
	// Cross the batch boundary with an exact duplicate and reuse a logical ID
	// under a different selected author.
	refs = append(refs, refs[0], refs[0], protocol.ReadRef{Conv: "chat", Fingerprint: "second", LID: "0"})
	if _, err := db.Exec(`INSERT INTO attention_marks VALUES
		('owner','chat','author','0','unread',1,'writer'),
		('owner','chat','author','126','read',2,'writer'),
		('owner','chat','second','0','read',3,'writer'),
		('other','chat','author','1','unread',4,'writer'),
		('owner','other','author','1','unread',5,'writer'),
		('owner','chat','other','1','unread',6,'writer'),
		('owner','chat','author','unselected','unread',7,'writer')`); err != nil {
		t.Fatal(err)
	}

	want := make(map[protocol.ReadRef]protocol.AttentionMark)
	for _, ref := range refs {
		point, err := loadAttentionMarks(db, "owner", []protocol.ReadRef{ref})
		if err != nil {
			t.Fatal(err)
		}
		maps.Copy(want, point)
	}
	if len(want) != 3 || want[refs[0]].State != "unread" ||
		want[refs[126]].State != "read" || want[refs[129]].State != "read" {
		t.Fatal("unexpected point results", want)
	}
	got, err := loadAttentionMarks(db, "owner", refs)
	if err != nil || !maps.Equal(got, want) {
		t.Fatalf("full batch = %v, err = %v, want %v", got, err, want)
	}
}
