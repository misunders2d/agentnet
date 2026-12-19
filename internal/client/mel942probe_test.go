package client

// TEMPORARY MEL-942 diagnosis probe; not for merge.

import (
	"os"
	"path/filepath"
	"runtime/trace"
	"slices"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/sqlitedb"
)

// TestMEL942ProbeCommitLatency is the control: one store's single-row
// commits on this machine's temp disk, FULL and NORMAL, alone.
func TestMEL942ProbeCommitLatency(t *testing.T) {
	db, err := sqlitedb.Open(filepath.Join(t.TempDir(), "c.db"), []string{`CREATE TABLE r(id INTEGER PRIMARY KEY, v TEXT)`})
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
	t.Errorf("probe: forced failure so go test prints the logs")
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
	TestMEL942ProbeLegs(t)
}

var mel942Leg func(k int, leg string, d time.Duration, state string)

// TestMEL942ProbeLegs splits each live message's lag into the send leg
// (bob's SendConv: local store plus the Hub post) and the rest (Hub stream
// to the phone's store), and fails on purpose so go test prints the logs.
func TestMEL942ProbeLegs(t *testing.T) {
	type rec struct{ send, total time.Duration; state string }
	recs := map[int]*rec{}
	mel942Leg = func(k int, leg string, d time.Duration, state string) {
		r := recs[k]
		if r == nil {
			r = &rec{}
			recs[k] = r
		}
		if leg == "send" {
			r.send, r.state = d, state
		} else {
			r.total = d
		}
	}
	defer func() { mel942Leg = nil }()
	TestReconnectBacklogKeepsLiveMessagesForeground(t)
	var keys []int
	for k := range recs {
		keys = append(keys, k)
	}
	slices.Sort(keys)
	var sends, rests []time.Duration
	for _, k := range keys {
		r := recs[k]
		if k < 1000 {
			sends, rests = append(sends, r.send), append(rests, r.total-r.send)
		}
		if r.total > 400*time.Millisecond || k >= 1000 {
			t.Logf("MEL-942 probe live-%d total %v send %v (%s) rest %v", k, r.total.Round(time.Millisecond), r.send.Round(time.Millisecond), r.state, (r.total - r.send).Round(time.Millisecond))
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
	t.Logf("MEL-942 probe legs while draining: send p50 %v p95 %v max %v; rest p50 %v p95 %v max %v", q(sends, .5), q(sends, .95), q(sends, 1), q(rests, .5), q(rests, .95), q(rests, 1))
	t.Errorf("probe: forced failure so go test prints the logs")
}
