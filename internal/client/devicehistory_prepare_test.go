package client

import (
	"errors"
	"fmt"
	"strings"
	"testing"

	"github.com/misunders2d/agentnet/internal/identity"
)

// deviceHistoryState is the logical outcome of history pages for one device:
// what was copied (not the ciphertext), what waits, the cursor and metadata.
func deviceHistoryState(t *testing.T, a *Agent, dev identity.Public) string {
	t.Helper()
	var b strings.Builder
	dump := func(label, query string, args ...any) {
		rows, err := a.store.db.Query(query, args...)
		if err != nil {
			t.Fatal(err)
		}
		defer rows.Close()
		cols, _ := rows.Columns()
		for rows.Next() {
			vals := make([]any, len(cols))
			ptrs := make([]any, len(cols))
			for i := range vals {
				ptrs[i] = &vals[i]
			}
			if err = rows.Scan(ptrs...); err != nil {
				t.Fatal(err)
			}
			fmt.Fprintf(&b, "%s %v\n", label, vals)
		}
		if err = rows.Err(); err != nil {
			t.Fatal(err)
		}
	}
	fp := dev.Fingerprint()
	dump("job", `SELECT older,tail FROM device_history_jobs WHERE device=? AND fingerprint=?`, dev.Address, fp)
	dump("copy", `SELECT c.author,c.id,c.hash,o.state FROM device_history_copies c JOIN outbox o ON o.id=c.carrier WHERE c.recipient_fp=? ORDER BY c.author,c.id`, fp)
	dump("carriers", `SELECT count(*) FROM outbox WHERE sub='device-history' AND recipient_fp=?`, fp)
	dump("pending", `SELECT storage,id FROM device_history_pending WHERE recipient_fp=? ORDER BY storage,id`, fp)
	dump("row", `SELECT storage,id,recipient,recipient_fp,peer,direction,author_fp,hash FROM device_history_rows ORDER BY storage,id`)
	return b.String()
}

// deviceHistoryInjected runs one page with change applied between its
// prepare and its commit, and reports whether the commit had to redo it.
func deviceHistoryInjected(t *testing.T, a *Agent, dev identity.Public, change func()) (redone bool, err error) {
	t.Helper()
	fired := 0
	deviceHistoryPrepared = func() {
		if fired++; fired == 1 {
			change()
		}
	}
	deviceHistoryCommitted = func(r bool) { redone = r } // ours commits last
	t.Cleanup(func() { deviceHistoryPrepared, deviceHistoryCommitted = nil, nil })
	_, err = a.deviceHistoryPage(dev)
	deviceHistoryPrepared, deviceHistoryCommitted = nil, nil
	if fired == 0 {
		t.Fatal("page never reached its commit")
	}
	return redone, err
}

func TestDeviceHistoryPrepareRevocation(t *testing.T) {
	for _, mode := range []string{"revoked", "removed"} {
		t.Run(mode, func(t *testing.T) {
			w, phone, _ := deviceHistoryHoldFixture(t, 6)
			a := w.alice
			before := deviceHistoryState(t, a, phone.Self())
			_, err := deviceHistoryInjected(t, a, phone.Self(), func() {
				var e error
				if mode == "revoked" {
					_, e = a.store.db.Exec(`INSERT INTO config(k,v) VALUES(?,?)`, revokedDevicePrefix+phone.Address+"/"+phone.Self().Fingerprint(), phone.Address)
				} else {
					_, e = a.store.db.Exec(`UPDATE persons SET record=json_set(record,'$.devices',json('[]')) WHERE state='self'`)
				}
				if e != nil {
					t.Error(e)
				}
			})
			want := map[string]error{"revoked": ErrPeerRevoked, "removed": errHistoryRecoveryAuthority}[mode]
			if !errors.Is(err, want) {
				t.Fatalf("page after %s: %v, want %v", mode, err, want)
			}
			if after := deviceHistoryState(t, a, phone.Self()); after != before {
				t.Fatalf("%s device got history:\n%s", mode, after)
			}
		})
	}
}

func TestDeviceHistoryPrepareErasure(t *testing.T) {
	w, phone, ids := deviceHistoryHoldFixture(t, 6)
	a := w.alice
	erased := map[string]bool{ids[2]: true, ids[3]: true} // one sent, one received
	redone, err := deviceHistoryInjected(t, a, phone.Self(), func() {
		tx, e := a.store.db.Begin()
		if e != nil {
			t.Error(e)
			return
		}
		defer tx.Rollback()
		for _, id := range []string{ids[2], ids[3]} {
			if _, e = tx.Exec(`INSERT INTO conv_erased(conv,key,lid,deletion,shared) SELECT '',coalesce((SELECT coalesce(verified_by,claimed_fp) FROM inbox WHERE id=?1),?2),?1,'test-deletion',0`, id, a.Self().Fingerprint()); e != nil {
				t.Error(e)
				return
			}
		}
		if e = eraseCoveredIn(tx, "", a.Self().Fingerprint()); e != nil {
			t.Error(e)
			return
		}
		if e = tx.Commit(); e != nil {
			t.Error(e)
		}
	})
	if err != nil || !redone {
		t.Fatalf("erasure before commit: redone=%v %v", redone, err)
	}
	got := deviceHistoryState(t, a, phone.Self())
	for _, id := range ids {
		if strings.Contains(got, id) == erased[id] {
			t.Fatalf("erased=%v original %s in history state:\n%s", erased[id], id, got)
		}
	}
	if !strings.Contains(got, fmt.Sprintf("carriers [%d]", len(ids)-len(erased))) || strings.Contains(got, "pending") {
		t.Fatalf("history after erasure:\n%s", got)
	}
}

func TestDeviceHistoryPrepareCursorMoved(t *testing.T) {
	for _, mode := range []string{"duplicate-page", "cursor-advanced"} {
		t.Run(mode, func(t *testing.T) {
			w, phone, ids := deviceHistoryHoldFixture(t, 6)
			a := w.alice
			dev := phone.Self()
			var reference string
			redone, err := deviceHistoryInjected(t, a, dev, func() {
				if mode == "duplicate-page" {
					// Another producer's whole page commits in between.
					if _, e := a.deviceHistoryPageLocked(dev, false); e != nil {
						t.Error(e)
					}
					reference = deviceHistoryState(t, a, dev)
					return
				}
				// The cursor reached the end with nothing copied.
				var ceiling int64
				if e := a.store.db.QueryRow(`SELECT max(seq) FROM device_history_sources`).Scan(&ceiling); e != nil {
					t.Error(e)
					return
				}
				if _, e := a.store.db.Exec(`INSERT OR REPLACE INTO device_history_jobs VALUES(?,?,0,?)`, dev.Address, dev.Fingerprint(), ceiling); e != nil {
					t.Error(e)
				}
				reference = deviceHistoryState(t, a, dev)
			})
			if err != nil || !redone {
				t.Fatalf("%s before commit: redone=%v %v", mode, redone, err)
			}
			got := deviceHistoryState(t, a, dev)
			if got != reference {
				t.Fatalf("page repeated or rewound history:\nwant\n%s\ngot\n%s", reference, got)
			}
			want := 0
			if mode == "duplicate-page" {
				want = len(ids)
			}
			if !strings.Contains(got, fmt.Sprintf("carriers [%d]", want)) {
				t.Fatalf("carriers after %s:\n%s", mode, got)
			}
		})
	}
}

// Without a change in between, the page commits what it prepared.
func TestDeviceHistoryPrepareUnchanged(t *testing.T) {
	w, phone, ids := deviceHistoryHoldFixture(t, 6)
	a := w.alice
	redone, err := deviceHistoryInjected(t, a, phone.Self(), func() {})
	if err != nil || redone {
		t.Fatalf("unchanged page: redone=%v %v", redone, err)
	}
	if got := deviceHistoryState(t, a, phone.Self()); !strings.Contains(got, fmt.Sprintf("carriers [%d]", len(ids))) {
		t.Fatalf("unchanged page:\n%s", got)
	}
}

// Any change of the own person or a revocation, even of another device,
// redoes the page in the writer; the result is the unchanged page's.
func TestDeviceHistoryPrepareContinuityChanged(t *testing.T) {
	w, phone, ids := deviceHistoryHoldFixture(t, 6)
	a := w.alice
	redone, err := deviceHistoryInjected(t, a, phone.Self(), func() {
		if _, e := a.store.db.Exec(`INSERT INTO config(k,v) VALUES(?,?)`, revokedDevicePrefix+"admin/elsewhere/"+w.bob.Self().Fingerprint(), "admin/elsewhere"); e != nil {
			t.Error(e)
		}
	})
	if err != nil || !redone {
		t.Fatalf("continuity change before commit: redone=%v %v", redone, err)
	}
	if got := deviceHistoryState(t, a, phone.Self()); !strings.Contains(got, fmt.Sprintf("carriers [%d]", len(ids))) {
		t.Fatalf("after continuity change:\n%s", got)
	}
}

// Each half of an erasure alone redoes the page: the tombstone with its
// text kept for unfinished work copies nothing, and blanked text is never
// sent as it read before.
func TestDeviceHistoryPrepareErasureParts(t *testing.T) {
	for _, mode := range []string{"tombstone", "blanked"} {
		t.Run(mode, func(t *testing.T) {
			w, phone, ids := deviceHistoryHoldFixture(t, 6)
			a := w.alice
			id := ids[2] // sent
			redone, err := deviceHistoryInjected(t, a, phone.Self(), func() {
				var e error
				if mode == "tombstone" {
					_, e = a.store.db.Exec(`INSERT INTO conv_erased(conv,key,lid,deletion,shared) VALUES('',?,?,'test-deletion',0)`, a.Self().Fingerprint(), id)
				} else {
					_, e = a.store.db.Exec(`UPDATE outbox SET body='' WHERE id=?`, id)
				}
				if e != nil {
					t.Error(e)
				}
			})
			if err != nil || !redone {
				t.Fatalf("%s before commit: redone=%v %v", mode, redone, err)
			}
			got := deviceHistoryState(t, a, phone.Self())
			var hash string
			e := a.store.db.QueryRow(`SELECT hash FROM device_history_copies WHERE recipient_fp=? AND id=?`, phone.Self().Fingerprint(), id).Scan(&hash)
			if mode == "tombstone" {
				if e == nil || strings.Contains(got, id) {
					t.Fatalf("erased original copied:\n%s", got)
				}
				return
			}
			src, se := a.deviceHistorySource(a.store.db, "out", id)
			switch {
			case errors.Is(se, errDeviceHistoryBlocked):
				if !strings.Contains(got, "pending [out "+id+"]") {
					t.Fatalf("blocked blanked original not pending:\n%s", got)
				}
			case se != nil:
				t.Fatal(se)
			case e != nil || hash != deviceHistoryHash(src):
				t.Fatalf("copy of blanked original differs from it now (%v):\n%s", e, got)
			}
		})
	}
}
