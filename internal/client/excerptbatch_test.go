package client

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// The messages shared with an invited agent are stored together, in the order
// chosen. A failure part way keeps what was stored before it, and repeating
// the invitation sends the rest, each message once.
func TestLargeGrantSharesEachMessageOnce(t *testing.T) {
	// As many as one signed invitation (MaxParticipationEvent) has room for.
	const n, file = 60, 20
	w, host, conv, _, _, records, _ := externalAgentWorld(t)
	path := filepath.Join(t.TempDir(), "shared.txt")
	if err := os.WriteFile(path, []byte("shared file\n"), 0600); err != nil {
		t.Fatal(err)
	}
	var lids []string
	for i := range n {
		out := ConvOutgoing{Body: fmt.Sprint("earlier message ", i)}
		if i == file {
			out.Files = []OutgoingFile{{Path: path}}
		}
		sent, err := w.alice.SendConv(WithQueuedSend(tctx(t), ""), conv, out)
		if err != nil {
			t.Fatal(err)
		}
		lids = append(lids, sent.LID)
	}
	if _, err := w.alice.store.db.Exec(fmt.Sprintf(`CREATE TRIGGER excerpt_failure BEFORE INSERT ON outbox
		WHEN NEW.sub='%s' AND (SELECT count(*) FROM outbox WHERE sub='%[1]s')>=%d BEGIN SELECT RAISE(ABORT,'excerpt failure'); END`, envelope.SubExcerpt, n-10)); err != nil {
		t.Fatal(err)
	}
	ctx := WithQueuedSend(tctx(t), "")
	if _, err := w.alice.InviteNamedAgent(ctx, conv, host.Address, records[0].ID, lids, nil, ""); err == nil {
		t.Fatal("the failure while sharing was not reported")
	}
	var raw string
	if err := w.alice.store.db.QueryRow(`SELECT event FROM participation_events WHERE conv=? AND type=?`, conv, protocol.EventInvite).Scan(&raw); err != nil {
		t.Fatal(err)
	}
	invite, err := protocol.ParseParticipationEvent([]byte(raw))
	if err != nil {
		t.Fatal(err)
	}
	var want []string
	for _, ref := range invite.Grant {
		want = append(want, excerptLID(invite.PID, ref))
	}
	check := func(when string, count int) {
		t.Helper()
		var got []string
		rows, err := w.alice.store.db.Query(`SELECT lid FROM outbox WHERE pid=? AND sub=? ORDER BY created_ms,id`, invite.PID, envelope.SubExcerpt)
		if err != nil {
			t.Fatal(err)
		}
		defer rows.Close()
		for rows.Next() {
			var lid string
			if err := rows.Scan(&lid); err != nil {
				t.Fatal(err)
			}
			got = append(got, lid)
		}
		if len(want) != n || fmt.Sprint(got) != fmt.Sprint(want[:count]) {
			t.Fatalf("%s: %d excerpts stored, want the first %d of %d in order", when, len(got), count, len(want))
		}
	}
	// A file is stored as soon as it is sealed; all that follows it is one write.
	check("after the failure", file+1)
	if _, err := w.alice.store.db.Exec(`DROP TRIGGER excerpt_failure`); err != nil {
		t.Fatal(err)
	}
	if err := w.alice.sendGrantedExcerpts(ctx, invite); err != nil {
		t.Fatal(err)
	}
	check("after resuming", n)
	if err := w.alice.sendGrantedExcerpts(ctx, invite); err != nil {
		t.Fatal(err)
	}
	check("after repeating", n)
	eventually(t, "every shared message at the host, in the order chosen", func() bool {
		var got string
		host.store.db.QueryRow(`SELECT coalesce(group_concat(lid,' '),'') FROM (SELECT lid FROM inbox WHERE pid=? AND sub=? ORDER BY rowid)`, invite.PID, envelope.SubExcerpt).Scan(&got)
		return got == strings.Join(want, " ")
	})
	var bytes int
	if err := host.store.db.QueryRow(`SELECT count(*) FROM attachments a JOIN inbox i ON i.id=a.message_id WHERE i.pid=? AND i.lid=?`, invite.PID, want[file]).Scan(&bytes); err != nil || bytes != 1 {
		t.Fatalf("the shared file reached the host %d times: %v", bytes, err)
	}
}
