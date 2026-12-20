package client

import (
	"database/sql"
	"fmt"
	"path/filepath"
	"testing"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/identity"
)

func copiedPageFixture(t testing.TB, pages, size int) (*Agent, identity.Public, [][]historySourceRow) {
	t.Helper()
	db, err := sql.Open("sqlite", filepath.Join(t.TempDir(), "history.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	if _, err := db.Exec(historyCatchupSchema); err != nil {
		t.Fatal(err)
	}
	dev := identity.Public{SignKey: make([]byte, 32), BoxRecipient: "synthetic-recipient"}
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	stmt, err := tx.Prepare(`INSERT INTO history_copies VALUES(?,?,?,?,'hash','carrier','in','source')`)
	if err != nil {
		t.Fatal(err)
	}
	defer stmt.Close()
	result := make([][]historySourceRow, pages)
	for i := range result {
		for j := range size {
			r := historySourceRow{conv: fmt.Sprint(i), key: fmt.Sprint(j % 3), in: envelope.Inner{LID: fmt.Sprint(j)}}
			if _, err := stmt.Exec(dev.Fingerprint(), r.conv, r.key, r.in.LID); err != nil {
				t.Fatal(err)
			}
			result[i] = append(result[i], r)
		}
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	return &Agent{store: &store{db: readsOn(db)}}, dev, result
}

func BenchmarkHistoryPageCopied(b *testing.B) {
	for _, name := range []string{"settled-turn", "last-row-miss-turn", "first-row-miss"} {
		b.Run(name, func(b *testing.B) {
			count := 50
			if name == "first-row-miss" {
				count = 1
			}
			a, dev, pages := copiedPageFixture(b, count, 200)
			switch name {
			case "last-row-miss-turn":
				pages[count-1][199].in.LID = "missing"
			case "first-row-miss":
				pages[0][0].in.LID = "missing"
			}

			b.ReportAllocs()
			b.ResetTimer()
			for range b.N {
				for i, page := range pages {
					want := name == "settled-turn" || i < count-1
					if got, err := a.historyPageCopied(dev, page); err != nil || got != want {
						b.Fatalf("page %d: got %v, %v; want %v", i, got, err, want)
					}
				}
			}
		})
	}
}

func TestHistoryPageCopied(t *testing.T) {
	a, dev, pages := copiedPageFixture(t, 2, 200)
	page := pages[0]
	check := func(dev identity.Public, page []historySourceRow, want bool) {
		t.Helper()
		if got, err := a.historyPageCopied(dev, page); err != nil || got != want {
			t.Fatalf("got %v, %v; want %v", got, err, want)
		}
	}
	check(dev, nil, false)
	check(dev, page[:1], true)
	check(dev, page, true)
	check(dev, []historySourceRow{page[0], page[0]}, true)
	both := append(pages[1][:len(pages[1]):len(pages[1])], page...)
	check(dev, both, true)
	other := dev
	other.BoxRecipient = "replacement-recipient"
	check(other, page, false)

	last := page[len(page)-1]
	for _, row := range []historySourceRow{
		{conv: "absent", key: last.key, in: last.in},
		{conv: last.conv, key: page[0].key, in: last.in},
		{conv: last.conv, key: last.key, in: envelope.Inner{LID: "absent"}},
	} {
		page[len(page)-1] = row
		check(dev, page, false)
	}
	page[len(page)-1] = last
	if _, err := a.store.db.Exec(`DELETE FROM history_copies WHERE recipient_fp=? AND conv=? AND author=? AND lid=?`, dev.Fingerprint(), last.conv, last.key, last.in.LID); err != nil {
		t.Fatal(err)
	}
	check(dev, page, false)
	check(dev, both, false)
}
