package client

// TEMPORARY MEL-942 diagnosis probe; not for merge.

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"runtime/trace"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/sqlitedb"
)

// TestMEL942ProbeCommitLatency is the control: one store's single-row
// commits on this machine's temp disk, FULL and NORMAL, alone.
func TestMEL942ProbeCommitLatency(t *testing.T) {
	dirs := []string{t.TempDir()}
	if alt := os.Getenv("RUNNER_TEMP"); alt != "" {
		d, err := os.MkdirTemp(alt, "mel942-commit-")
		if err != nil {
			t.Fatal(err)
		}
		defer os.RemoveAll(d)
		dirs = append(dirs, d)
	}
	for _, dir := range dirs {
		t.Logf("MEL-942 probe commit dir %s", dir)
		mel942Commits(t, dir)
	}
	t.Errorf("probe: forced failure so go test prints the logs")
}

func mel942Commits(t *testing.T, dir string) {
	db, err := sqlitedb.Open(filepath.Join(dir, "c.db"), []string{`CREATE TABLE r(id INTEGER PRIMARY KEY, v TEXT)`})
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	for _, mode := range []string{"FULL", "NORMAL", "FULL"} {
		if _, err := db.Exec(`PRAGMA synchronous=` + mode); err != nil {
			t.Fatal(err)
		}
		var d []time.Duration
		for i := 0; i < 150; i++ {
			s := time.Now()
			if _, err := db.Exec(`INSERT INTO r(v) VALUES(?)`, "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"); err != nil {
				t.Fatal(err)
			}
			d = append(d, time.Since(s))
		}
		slices.Sort(d)
		var sum time.Duration
		for _, x := range d {
			sum += x
		}
		t.Logf("MEL-942 probe commit synchronous=%s n=%d p50 %v p95 %v max %v total %v", mode, len(d), d[len(d)/2], d[len(d)*95/100], d[len(d)-1], sum)
	}
	// Sleep granularity: what a 5 ms poll costs here.
	var d []time.Duration
	for i := 0; i < 50; i++ {
		s := time.Now()
		time.Sleep(5 * time.Millisecond)
		d = append(d, time.Since(s))
	}
	slices.Sort(d)
	t.Logf("MEL-942 probe sleep(5ms) p50 %v max %v", d[len(d)/2], d[len(d)-1])
}

// TestMEL942ProbeTrace runs the reconnect measurement under an execution
// trace written to AGENTNET_PROBE_DIR (go tool trace -pprof=syscall|sync|net).
func TestMEL942ProbeTrace(t *testing.T) {
	dir := os.Getenv("AGENTNET_PROBE_DIR")
	if dir == "" {
		t.Skip("AGENTNET_PROBE_DIR unset")
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	f, err := os.Create(filepath.Join(dir, "reconnect.trace"))
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	if err := trace.Start(f); err != nil {
		t.Fatal(err)
	}
	defer trace.Stop()
	t.Setenv("AGENTNET_PROBE_NORMAL", "")
	mel942Legs(t)
	t.Errorf("probe: forced failure so go test prints the logs")
}

var mel942Hub = func(t *testing.T, dir, phone string) {
	matches, _ := filepath.Glob(filepath.Join(dir, "*.db"))
	for _, m := range matches {
		db, err := sqlitedb.OpenReader(m, 1)
		if err != nil {
			t.Logf("MEL-942 probe hub db %s: %v", m, err)
			continue
		}
		rows, err := db.Query(`SELECT sender, recipient, count(*) FROM messages GROUP BY sender, recipient ORDER BY 3 DESC`)
		if err != nil {
			t.Logf("MEL-942 probe hub db %s: %v", m, err)
			db.Close()
			continue
		}
		for rows.Next() {
			var s, r string
			var n int
			rows.Scan(&s, &r, &n)
			t.Logf("MEL-942 probe hub messages %s -> %s: %d", s, r, n)
		}
		rows.Close()
		var receipts, blobs int
		db.QueryRow(`SELECT count(*) FROM receipts`).Scan(&receipts)
		db.QueryRow(`SELECT count(*) FROM blobs`).Scan(&blobs)
		t.Logf("MEL-942 probe hub %s receipts %d blobs %d", filepath.Base(m), receipts, blobs)
		db.Close()
	}
}

func mel942Outbox(t *testing.T, alice, phone *Agent) {
	for _, a := range []*Agent{alice, phone} {
		rows, err := a.store.db.Query(`SELECT recipient, coalesce(sub,''), kind, state, count(*) FROM outbox GROUP BY 1,2,3,4 ORDER BY 5 DESC LIMIT 12`)
		if err != nil {
			t.Logf("MEL-942 probe outbox %s: %v", a.Address, err)
			continue
		}
		for rows.Next() {
			var r, sub, kind, state string
			var n int
			rows.Scan(&r, &sub, &kind, &state, &n)
			t.Logf("MEL-942 probe outbox %s -> %s sub=%q kind=%s state=%s: %d", a.Address, r, sub, kind, state, n)
		}
		rows.Close()
	}
}

// mel942Dir puts role's store on AGENTNET_PROBE_ALTDIR (another disk) when
// AGENTNET_PROBE_ALT lists it; otherwise t.TempDir().
func mel942Dir(t *testing.T, role string) string {
	alt := os.Getenv("AGENTNET_PROBE_ALTDIR")
	for _, r := range strings.Split(os.Getenv("AGENTNET_PROBE_ALT"), ",") {
		if r == role && alt != "" {
			d, err := os.MkdirTemp(alt, "mel942-"+role+"-")
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { os.RemoveAll(d) })
			return d
		}
	}
	return t.TempDir()
}

var mel942World func(w *world)

var mel942Leg func(k int, leg string, d time.Duration, state string)

// TestMEL942ProbeLegs splits each live message's lag into the send leg
// (bob's SendConv: local store plus the Hub post) and the rest (Hub stream
// to the phone's store), once with every store syncing its commits and once
// per store with that store alone skipping its sync, and fails on purpose so
// go test prints the logs.
func TestMEL942ProbeLegs(t *testing.T) {
	variants := []string{"", "hub,alice,bob,phone", "bob", "phone", "bob,hub"}
	if v := os.Getenv("AGENTNET_PROBE_VARIANTS"); v != "" {
		variants = strings.Split(v, ";")
	}
	if alt := os.Getenv("RUNNER_TEMP"); alt != "" && os.Getenv("AGENTNET_PROBE_ALTDIR") == "" {
		t.Setenv("AGENTNET_PROBE_ALTDIR", alt)
	}
	t.Logf("MEL-942 probe temp %s alt %s", os.TempDir(), os.Getenv("AGENTNET_PROBE_ALTDIR"))
	for _, v := range variants {
		name := v
		if name == "" {
			name = "all-C"
		}
		t.Run(name, func(t *testing.T) {
			t.Setenv("AGENTNET_PROBE_ALT", v)
			mel942Legs(t)
		})
	}
	t.Errorf("probe: forced failure so go test prints the logs")
}

func mel942Legs(t *testing.T) {
	type rec struct {
		send, total time.Duration
		state       string
		at          time.Time
	}
	type hreq struct {
		req           string
		arrived, done time.Time
	}
	var mu sync.Mutex
	var hreqs []hreq
	recs := map[int]*rec{}
	mel942World = func(w *world) {
		w.hub.Probe = func(req string, arrived, done time.Time) {
			mu.Lock()
			hreqs = append(hreqs, hreq{req, arrived, done})
			mu.Unlock()
		}
	}
	mel942Leg = func(k int, leg string, d time.Duration, state string) {
		r := recs[k]
		if r == nil {
			r = &rec{}
			recs[k] = r
		}
		if leg == "send" {
			trace.Log(context.Background(), "mel942send", fmt.Sprintf("%d %d", k, d.Nanoseconds()))
			r.send, r.state, r.at = d, state, time.Now().Add(-d)
		} else {
			r.total = d
			trace.Log(context.Background(), "mel942rest", fmt.Sprintf("%d %d", k, (d - r.send).Nanoseconds()))
		}
	}
	t.Cleanup(func() {
		mel942Leg, mel942World = nil, nil
		var keys []int
		for k := range recs {
			keys = append(keys, k)
		}
		slices.Sort(keys)
		var sends, rests, idleSends, idleRests []time.Duration
		for _, k := range keys {
			r := recs[k]
			if r.total == 0 {
				continue
			}
			if k < 1000 {
				sends, rests = append(sends, r.send), append(rests, r.total-r.send)
			} else {
				idleSends, idleRests = append(idleSends, r.send), append(idleRests, r.total-r.send)
			}
			if r.total > 600*time.Millisecond || (k >= 195 && k <= 203) {
				t.Logf("MEL-942 probe live-%d total %v send %v (%s) rest %v", k, r.total.Round(time.Millisecond), r.send.Round(time.Millisecond), r.state, (r.total - r.send).Round(time.Millisecond))
				if r.send > 300*time.Millisecond {
					end := r.at.Add(r.total)
					mu.Lock()
					for _, h := range hreqs {
						if h.done.After(r.at) && h.arrived.Before(end) && h.done.Sub(h.arrived) > 20*time.Millisecond || strings.HasPrefix(h.req, "bob/") && h.done.After(r.at) && h.arrived.Before(end) {
							t.Logf("MEL-942 probe   hub %s arrived +%v took %v", h.req, h.arrived.Sub(r.at).Round(time.Millisecond), h.done.Sub(h.arrived).Round(time.Millisecond))
						}
					}
					mu.Unlock()
				}
			}
		}
		q := func(d []time.Duration, f float64) time.Duration {
			s := slices.Clone(d)
			slices.Sort(s)
			if len(s) == 0 {
				return 0
			}
			return s[min(len(s)-1, int(f*float64(len(s))))].Round(time.Millisecond)
		}
		t.Logf("MEL-942 probe alt=[%s] [%s] legs while draining (n=%d): send p50 %v p95 %v max %v; rest p50 %v p95 %v max %v; idle send p50 %v max %v rest p50 %v max %v",
			os.Getenv("AGENTNET_PROBE_ALT"), os.Getenv("AGENTNET_PROBE_NORMAL"), len(sends), q(sends, .5), q(sends, .95), q(sends, 1), q(rests, .5), q(rests, .95), q(rests, 1), q(idleSends, .5), q(idleSends, 1), q(idleRests, .5), q(idleRests, 1))
		t.Errorf("probe: forced failure so go test prints the logs")
	})
	TestReconnectBacklogKeepsLiveMessagesForeground(t)
}
