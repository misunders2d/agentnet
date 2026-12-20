package client

import (
	"crypto/sha256"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/misunders2d/agentnet/internal/sqlitedb"
)

func TestSparseHistorySourceUpgradeAndWrites(t *testing.T) {
	const insert = `INSERT INTO outbox(id,recipient,body,envelope,state,created_at,conv,lid,kind,created_ms,sub,recipient_fp)
		VALUES(?,'person/phone','',?,'archive_staged',1,'conv',?,'message',1,?,'fingerprint')`
	released := schema[:slices.Index(schema, groupEditReadersSchema)+1]
	baseline := schema[:slices.Index(schema, sparseHistorySourceSchema)]
	measure := func(steps []string) int64 {
		path := filepath.Join(t.TempDir(), "agent.db")
		db, err := sqlitedb.Open(path, released)
		if err != nil {
			t.Fatal(err)
		}
		for i, sub := range []any{nil, "", "event", "history"} {
			if _, err := db.Exec(insert, fmt.Sprintf("old-%d", i), "{}", fmt.Sprintf("lid-%d", i), sub); err != nil {
				t.Fatal(err)
			}
		}
		if _, err := db.Exec(`INSERT INTO inbox(id,lid,sender,verified_by,kind,body,ts,received_at,received_ms,conv,state,sub)
			VALUES('shared','old','person/phone','key','message','{}',1,1,1,'conv','','excerpt'),
			      ('plain','new','person/phone','key','message','text',2,2,2,'conv','','')`); err != nil {
			t.Fatal(err)
		}
		if err := db.Close(); err != nil {
			t.Fatal(err)
		}
		for range 2 {
			db, err = sqlitedb.Open(path, steps)
			if err != nil {
				t.Fatal(err)
			}
			var all, visible int
			err = db.QueryRow(`SELECT count(*), sum(`+historySourceOutboxSub+`) FROM outbox`).Scan(&all, &visible)
			if err != nil || all != 4 || visible != 3 {
				t.Fatalf("rows after upgrade/reopen: all=%d visible=%d err=%v", all, visible, err)
			}
			if slices.Contains(steps, replyExcerptSchema) {
				var id string
				err = db.QueryRow(`SELECT id FROM inbox INDEXED BY inbox_conv_excerpt WHERE conv='conv' AND sub='excerpt'`).Scan(&id)
				if err != nil || id != "shared" {
					t.Fatalf("pre-upgrade excerpt after reopen: id=%q err=%v", id, err)
				}
			}
			if err := db.Close(); err != nil {
				t.Fatal(err)
			}
		}
		db, err = sqlitedb.Open(path, steps)
		if err != nil {
			t.Fatal(err)
		}
		defer db.Close()
		var pageSize int64
		if err := db.QueryRow("PRAGMA page_size").Scan(&pageSize); err != nil {
			t.Fatal(err)
		}
		if _, err := db.Exec("PRAGMA wal_autocheckpoint=0"); err != nil {
			t.Fatal(err)
		}
		if _, err := db.Exec("PRAGMA wal_checkpoint(TRUNCATE)"); err != nil {
			t.Fatal(err)
		}
		raw := `{"ciphertext":"` + strings.Repeat("a", 2048) + `"}`
		for page := range 20 {
			tx, err := db.Begin()
			if err != nil {
				t.Fatal(err)
			}
			for offset := range historyPage {
				n := page*historyPage + offset
				id := sha256.Sum256([]byte(fmt.Sprint("id", n)))
				lid := sha256.Sum256([]byte(fmt.Sprint("lid", n)))
				if _, err := tx.Exec(insert, fmt.Sprintf("%x", id[:16]), raw, fmt.Sprintf("%x", lid[:16]), "history"); err != nil {
					tx.Rollback()
					t.Fatal(err)
				}
			}
			if err := tx.Commit(); err != nil {
				t.Fatal(err)
			}
		}
		info, err := os.Stat(path + "-wal")
		if err != nil {
			t.Fatal(err)
		}
		return (info.Size() - 32) / (pageSize + 24)
	}
	before, after := measure(baseline), measure(schema)
	t.Logf("1000 archive outbox rows, %d per transaction: %d → %d WAL frames", historyPage, before, after)
	if after >= before {
		t.Fatalf("partial source index did not reduce WAL frames: %d → %d", before, after)
	}
}
