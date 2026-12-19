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
	TestReconnectBacklogKeepsLiveMessagesForeground(t)
}
