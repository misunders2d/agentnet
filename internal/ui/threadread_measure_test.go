package ui

import (
	"context"
	"fmt"
	"os"
	"runtime/pprof"
	"sort"
	"sync/atomic"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/client"
)

// TestThreadReadMeasure times Live.Thread on one device (version 1) thread
// of 200 files-free messages, 100 each way, as /api/thread reads it.
// AGENTNET_THREAD_MEASURE=1 runs it; AGENTNET_THREAD_PROFILE=path writes a
// CPU profile of the timed reads. Opt-in evidence, not a pass/fail bound.
func TestThreadReadMeasure(t *testing.T) {
	if os.Getenv("AGENTNET_THREAD_MEASURE") == "" {
		t.Skip("opt-in latency measurement (AGENTNET_THREAD_MEASURE=1)")
	}
	alice, bob, live := liveWorld(t)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()
	stopAlice := runDaemon(t, alice)
	defer stopAlice()
	const n = 200
	prev := ""
	for i := range n {
		from, to := alice, bob.Address
		if i%2 == 1 {
			from, to = bob, alice.Address
		}
		v, err := from.SendMessage(ctx, client.Outgoing{To: to, Body: fmt.Sprintf("row %d with some ordinary words", i), ReplyTo: prev})
		if err != nil {
			t.Fatal(err)
		}
		prev = v.ID
		waitOpen(t, func() bool { return bob.InDeviceThread(prev) })
	}
	var last Thread
	waitOpen(t, func() bool {
		th, err := live.Thread(prev)
		last = th
		return err == nil && len(th.Messages) == n
	})
	runs := 20
	if p := os.Getenv("AGENTNET_THREAD_PROFILE"); p != "" {
		f, err := os.Create(p)
		if err != nil {
			t.Fatal(err)
		}
		pprof.StartCPUProfile(f)
		defer func() { pprof.StopCPUProfile(); f.Close() }()
		runs = 100
	}
	measure := func(label string) {
		var d []time.Duration
		for range runs {
			start := time.Now()
			th, err := live.Thread(prev)
			if err != nil || len(th.Messages) != n {
				t.Fatalf("thread: %d messages, %v", len(th.Messages), err)
			}
			d = append(d, time.Since(start))
		}
		sort.Slice(d, func(i, j int) bool { return d[i] < d[j] })
		t.Logf("Live.Thread %s, %d rows (%d in, %d out): p50 %v min %v max %v over %d reads", label, n, count(last, "in"), count(last, "out"), d[len(d)/2], d[0], d[len(d)-1], len(d))
	}
	measure("solo")
	// Contended: the page's overview read again and again beside the thread,
	// each after a change note, as a wake makes the page read both at once.
	var stop atomic.Bool
	done := make(chan struct{})
	go func() {
		defer close(done)
		for !stop.Load() {
			bob.NoteChange()
			if _, err := live.Overview(); err != nil {
				t.Error(err)
				return
			}
		}
	}()
	measure("beside a looping overview")
	stop.Store(true)
	<-done
}

func count(th Thread, dir string) int {
	c := 0
	for _, m := range th.Messages {
		if m.Dir == dir {
			c++
		}
	}
	return c
}
