package client

import (
	"bufio"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"testing"
	"time"
)

func TestOrganizationGrantRetrySkipsFullyDisclosedHistory(t *testing.T) {
	s, err := openStore(filepath.Join(t.TempDir(), "agent.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.db.Close()
	exec := func(query string) {
		t.Helper()
		if _, err := s.db.Exec(query); err != nil {
			t.Fatal(err)
		}
	}
	// Expose a repeated table scan without writing large message bodies.
	if _, err := s.db.reads.Exec("PRAGMA cache_size=-64"); err != nil {
		t.Fatal(err)
	}
	exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<4000)
		INSERT INTO inbox(id,sender,ts,kind,body,received_at,state,conv,acked)
		SELECT 'syn-'||i,'syn/peer',1,'message',hex(zeroblob(48)),1,'received','syn-conv',1 FROM n`)
	exec(`INSERT INTO outbox(id,recipient,recipient_fp,body,envelope,state,created_at,conv,sub)
		SELECT id,'syn/peer','fp',body,'{}','delivered',1,conv,'history' FROM inbox`)
	exec(`UPDATE inbox SET origin='agent:organization',pid='pid',
		topic_event='{"moves":[{"lid":"selected","author":"peer"}]}' WHERE id='syn-1'`)
	exec(`INSERT INTO participation_events(hash,conv,pid,type,author,event,received_at,prev)
		VALUES ('invite','syn-conv','pid','invite','fp',
			'{"author":{"address":"syn/me"},"group":{},"grant":[{"lid":"selected","fingerprint":"peer"}]}',1,NULL),
		('share','syn-conv','pid','share','fp','{"grant":[{"lid":"selected","fingerprint":"peer"}]}',1,'invite')`)
	check := func(want int) {
		t.Helper()
		var n int
		err := s.db.QueryRow("SELECT count(*) FROM ("+organizationGrantCandidatesSQL+")", "fp", "syn/me").Scan(&n)
		if err != nil || n != want {
			t.Fatalf("grant candidates = %d, want %d, err = %v", n, want, err)
		}
	}
	check(1) // A retained but uncounted share cannot suppress disclosure.
	exec(`INSERT INTO room_membership_events VALUES('share','syn-conv','pid')`)
	check(0)
	if runtime.GOOS != "linux" {
		return
	}
	bytes, calls := procRead(t)
	start := time.Now()
	for range 10 {
		check(0)
	}
	afterBytes, afterCalls := procRead(t)
	t.Logf("ten settled checks: %d bytes, %d reads, %s", afterBytes-bytes, afterCalls-calls, time.Since(start))
	if afterBytes-bytes > 256*1024 {
		t.Fatal("settled checks read retained history")
	}
}

// procRead is this process's read() byte and call counters (Linux
// /proc/self/io rchar and syscr). SQLite reads its pages with pread, so these
// count what a turn reads from the store, cached or not.
func procRead(t *testing.T) (bytes, calls int64) {
	t.Helper()
	f, err := os.Open("/proc/self/io")
	if err != nil {
		t.Skip("needs Linux /proc/self/io:", err)
	}
	defer f.Close()
	s := bufio.NewScanner(f)
	for s.Scan() {
		k, v, ok := strings.Cut(s.Text(), ": ")
		if !ok {
			continue
		}
		n, _ := strconv.ParseInt(strings.TrimSpace(v), 10, 64)
		switch k {
		case "rchar":
			bytes = n
		case "syscr":
			calls = n
		}
	}
	return bytes, calls
}
