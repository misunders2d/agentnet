package ui

import (
	"database/sql"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/client"
	"github.com/misunders2d/agentnet/internal/testhub"
)

// TestSearchMeasure times GET /api/search's provider (no HTTP, no rendering)
// at the size of a real store and at 10x. The real ThinkPad store held
// about 12,000 chat turns (2.6 MB of text) among 75,000 rows (48 MB of
// bodies, mostly history carriers, which the scan skips); "normal" seeds
// that, 10x ten times it. Synthetic, already-stored rows, never sent.
// AGENTNET_SEARCH_MEASURE=1 runs it; timings are evidence for
// docs/INTERACTION_COVERAGE.md, not a pass/fail bound.
func TestSearchMeasure(t *testing.T) {
	if os.Getenv("AGENTNET_SEARCH_MEASURE") == "" {
		t.Skip("opt-in latency measurement (AGENTNET_SEARCH_MEASURE=1)")
	}
	for _, scale := range []int{1, 10} {
		t.Run(fmt.Sprintf("x%d", scale), func(t *testing.T) {
			t.Setenv("AGENTNET_NOTIFY", "off")
			ctx := t.Context()
			hubHome, aliceHome := t.TempDir(), t.TempDir()
			testhub.Start(t, hubHome, "127.0.0.1:0", "")
			alice, err := client.Join(ctx, aliceHome, testhub.BootstrapCode(t, hubHome), "laptop")
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { alice.Close() })
			code, err := alice.Invite(ctx, "bob", time.Hour, false)
			if err != nil {
				t.Fatal(err)
			}
			bob, err := client.Join(ctx, t.TempDir(), code, "phone")
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { bob.Close() })
			runDaemon(t, alice)
			runDaemon(t, bob)
			for _, a := range []*client.Agent{alice, bob} {
				if _, err = a.CreatePerson(ctx, a.Address); err != nil {
					t.Fatal(err)
				}
			}
			var dm string
			for deadline := time.Now().Add(20 * time.Second); dm == ""; time.Sleep(50 * time.Millisecond) {
				if c, err := alice.CreateDM(ctx, bob.Address); err == nil {
					dm = c
				} else if time.Now().After(deadline) {
					t.Fatal(err)
				}
			}
			group := liveTwoMemberGroup(t, alice, bob)
			db, err := sql.Open("sqlite", "file:"+filepath.Join(aliceHome, "agent.db")+"?_pragma=busy_timeout(5000)")
			if err != nil {
				t.Fatal(err)
			}
			defer db.Close()
			tx, err := db.Begin()
			if err != nil {
				t.Fatal(err)
			}
			insert, err := tx.Prepare(`INSERT INTO outbox(id,recipient,body,envelope,state,created_at,conv,lid,kind,sub,created_ms) VALUES(?,?,?,?,'delivered',?,?,?,'message',?,?)`)
			if err != nil {
				t.Fatal(err)
			}
			now := time.Now().Unix() - 100000
			turns, carriers := 6000*scale, 60000*scale
			n := 0
			for i := range turns {
				conv := dm
				if i%2 == 1 {
					conv = group
				}
				body := fmt.Sprintf("Note %d about the shipment schedule and the pallets for dock %d, please check the labels", i, i%7)
				if i%1000 == 500 {
					body = fmt.Sprintf("Clip %d: https://www.youtube.com/watch?v=clip%05d", i, i)
				}
				at := now + int64(i)
				n++
				if _, err = insert.Exec(fmt.Sprintf("%032x", n), bob.Address, body, fmt.Sprintf(`{"ts":%d}`, at), at, conv, fmt.Sprintf("%032x", 1<<40+n), nil, at*1000); err != nil {
					t.Fatal(err)
				}
			}
			carrier := strings.Repeat("ciphertext-like history carrier ", 24) // about 750 bytes
			for i := range carriers {
				at := now + int64(i%turns)
				n++
				if _, err = insert.Exec(fmt.Sprintf("%032x", n), bob.Address, carrier, `{}`, at, dm, fmt.Sprintf("%032x", 1<<41+n), "history", at*1000); err != nil {
					t.Fatal(err)
				}
			}
			if err = tx.Commit(); err != nil {
				t.Fatal(err)
			}
			alice.NoteChange()
			measure := func(live *Live, label, q, filter string) {
				t.Helper()
				start := time.Now()
				p, err := live.Search(SearchQuery{Q: q, Filter: filter})
				if err != nil {
					t.Fatal(err)
				}
				t.Logf("scale=x%d turns=%d rows=%d %s q=%q filter=%q hits=%d next=%v: %s", scale, turns, turns+carriers, label, q, filter, len(p.Hits), p.Next != "", time.Since(start))
			}
			for _, c := range []struct{ q, filter string }{{"youtube", ""}, {"youtube", "links"}, {"pallets dock", ""}, {"клип", ""}} {
				live := NewLive(alice) // cold: no chat projection kept
				measure(live, "cold", c.q, c.filter)
				measure(live, "warm", c.q, c.filter)
				measure(live, "warm", c.q, c.filter)
			}
		})
	}
}
