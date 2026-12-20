package client

import (
	"fmt"
	"os"
	"runtime"
	"slices"
	"strconv"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
)

// TestReconnectBacklogKeepsLiveMessagesForeground (MEL-942) brings a linked
// phone online with a large history backlog to catch up and measures, with
// real daemons and Hub, what the person sees: the time to the first useful
// message (the chat's newest one), the lag of live messages sent while the
// backlog drains, and, separately, the backlog's bulk drain. Live delivery
// must not queue behind history. AGENTNET_RECONNECT_ROWS sets the backlog
// (default 600; 10x: 6000).
func TestReconnectBacklogKeepsLiveMessagesForeground(t *testing.T) {
	if raceOn {
		t.Skip("timing measurement; the race detector slows every path ~10x")
	}
	rows := 600
	if v, err := strconv.Atoi(os.Getenv("AGENTNET_RECONNECT_ROWS")); err == nil && v > 0 {
		rows = v
	}
	w, phone, conv, _ := historyCatchupFixture(t, rows)
	// A real chat's messages are spread over time; the fixture's are all sent
	// within a second or two. The page catalog ranges come from these.
	if _, err := w.alice.store.db.Exec(`UPDATE inbox SET ts=ts-10*(?-CAST(substr(body,5) AS INTEGER)) WHERE conv=? AND body LIKE 'row-%'`, rows, conv); err != nil {
		t.Fatal(err)
	}
	// AGENTNET_RECONNECT_EAGER=1: the same run with every copy in eager
	// parts, as before pages: the baseline for these numbers.
	w.alice.eagerHistory = os.Getenv("AGENTNET_RECONNECT_EAGER") != ""
	newest := fmt.Sprintf("row-%03d", rows-1)
	started := time.Now()
	runAgent(t, w.alice)
	runAgent(t, w.bob)
	runAgent(t, phone)

	var firstUseful, drained time.Duration
	var during, after []time.Duration
	live := func(k int) time.Duration {
		t.Helper()
		body := fmt.Sprintf("live-%d", k)
		sent := time.Now()
		if _, err := w.bob.SendConv(tctx(t), conv, ConvOutgoing{Kind: envelope.KindMessage, Origin: envelope.OriginUI, Body: body}); err != nil {
			t.Fatal(err)
		}
		deadline := sent.Add(15 * time.Second)
		for inboxCount(t, phone, "conv=? AND body=?", conv, body) == 0 {
			if time.Now().After(deadline) {
				t.Fatalf("live message %s did not reach the phone", body)
			}
			time.Sleep(5 * time.Millisecond)
		}
		return time.Since(sent)
	}
	done := func() bool {
		jobs, err := w.alice.HistoryProgress()
		if err != nil {
			t.Fatal(err)
		}
		for _, j := range jobs {
			if j.Device == phone.Address {
				return j.State == "done" && j.Queued == 0 && j.Custody == 0 && j.Deferred == 0
			}
		}
		return false
	}
	deadline := started.Add(3 * time.Minute)
	for k := 0; drained == 0; k++ {
		if time.Now().After(deadline) {
			t.Fatalf("backlog of %d did not drain in 3 minutes; first useful %v, live lags %v", rows, firstUseful, during)
		}
		if firstUseful == 0 && inboxCount(t, phone, "conv=? AND body=?", conv, newest) > 0 {
			firstUseful = time.Since(started)
		}
		if done() {
			drained = time.Since(started)
			break
		}
		during = append(during, live(k))
		time.Sleep(100 * time.Millisecond)
	}
	for k := 0; k < 5; k++ {
		after = append(after, live(1000+k))
	}
	if firstUseful == 0 {
		eventually(t, "the chat's newest message on the phone", func() bool {
			return inboxCount(t, phone, "conv=? AND body=?", conv, newest) > 0
		})
		firstUseful = time.Since(started)
	}
	p := func(d []time.Duration, q float64) time.Duration {
		if len(d) == 0 {
			return 0
		}
		s := slices.Clone(d)
		slices.Sort(s)
		return s[min(len(s)-1, int(q*float64(len(s))))]
	}
	var parts []int
	r, err := w.alice.store.db.Query(`SELECT count(*) FROM history_archive_entries e JOIN outbox m ON m.id=e.manifest WHERE m.recipient=? GROUP BY m.id ORDER BY m.rowid`, phone.Address)
	if err != nil {
		t.Fatal(err)
	}
	for r.Next() {
		var n int
		if err := r.Scan(&n); err != nil {
			t.Fatal(err)
		}
		parts = append(parts, n)
	}
	r.Close()
	shown := inboxCount(t, phone, "conv=? AND body LIKE 'row-%'", conv)
	t.Logf("MEL-942 reconnect backlog %d rows (eager parts only: %v): first useful message %v; live lag while draining p50 %v p95 %v max %v (n=%d); idle p50 %v max %v; bulk drain %v; parts %v; phone shows %d rows (older on server)",
		rows, w.alice.eagerHistory, firstUseful.Round(time.Millisecond), p(during, .5).Round(time.Millisecond), p(during, .95).Round(time.Millisecond), p(during, 1).Round(time.Millisecond), len(during),
		p(after, .5).Round(time.Millisecond), p(after, 1).Round(time.Millisecond), drained.Round(time.Millisecond), parts, shown)
	// Temporary owner exception for Windows 10x transport only. Keep the
	// original target visible. This test measures delivery, not UI feedback.
	const target = 1100 * time.Millisecond
	limit := target
	if runtime.GOOS == "windows" && rows == 6000 {
		limit = 1700 * time.Millisecond
	}
	over := 0
	for _, lag := range during {
		if lag > target {
			over++
		}
	}
	t.Logf("live delivery above %v: %d/%d, limit %v", target, over, len(during), limit)
	if max := p(during, 1); max > limit {
		t.Fatalf("live message waited %v behind history (p95 %v, limit %v)", max, p(during, .95), limit)
	}
}
