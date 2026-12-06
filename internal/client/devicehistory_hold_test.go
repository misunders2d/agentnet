package client

import (
	"fmt"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
)

// deviceHistoryHoldFixture is an own phone and n direct originals on the
// laptop: half sent to bob, half received from bob.
func deviceHistoryHoldFixture(t *testing.T, n int) (*world, *Agent, []string) {
	t.Helper()
	w, phone, _, _ := historyCatchupFixture(t, 0)
	a := w.alice
	if err := a.store.pin(phone.Self()); err != nil {
		t.Fatal(err)
	}
	var ids []string
	for i := 0; i < n; i++ {
		if i%2 == 0 {
			r, err := a.SendMessage(tctx(t), Outgoing{To: w.bob.Address, Kind: envelope.KindMessage, Body: fmt.Sprintf("sent-%03d", i)})
			if err != nil {
				t.Fatal(err)
			}
			ids = append(ids, r.ID)
			continue
		}
		env := sealTo(t, w.bob, a, envelope.Inner{Kind: envelope.KindMessage, Body: fmt.Sprintf("received-%03d", i)})
		if err := a.verifyAndStore(tctx(t), env); err != nil {
			t.Fatal(err)
		}
		ids = append(ids, env.ID)
	}
	return w, phone, ids
}

// A claim or handoff write waits for whatever holds the one writer. This
// measures that wait directly: a probe writes a config row every
// millisecond while history pages run and records its longest wait.
func TestDeviceHistoryWriterHoldTiming(t *testing.T) {
	const n = 500
	w, phone, ids := deviceHistoryHoldFixture(t, n)
	a := w.alice
	var stop atomic.Bool
	var mu sync.Mutex
	var worst time.Duration
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		for i := 0; !stop.Load(); i++ {
			start := time.Now()
			if _, err := a.store.db.Exec(`INSERT OR REPLACE INTO config(k,v) VALUES('hold-probe',?)`, fmt.Sprint(i)); err != nil {
				t.Error(err)
				return
			}
			took := time.Since(start)
			mu.Lock()
			worst = max(worst, took)
			mu.Unlock()
			time.Sleep(time.Millisecond)
		}
	}()
	var pages []time.Duration
	var waits []time.Duration
	for more := true; more; {
		mu.Lock()
		worst = 0
		mu.Unlock()
		start := time.Now()
		var err error
		if more, err = a.deviceHistoryPage(phone.Self()); err != nil {
			t.Fatal(err)
		}
		pages = append(pages, time.Since(start))
		time.Sleep(3 * time.Millisecond) // let a probe blocked at the end finish
		mu.Lock()
		waits = append(waits, worst)
		mu.Unlock()
		if len(pages) > 4*n {
			t.Fatal("history pages never finished")
		}
	}
	stop.Store(true)
	wg.Wait()
	var copied int
	if err := a.store.db.QueryRow(`SELECT count(*) FROM device_history_copies WHERE recipient_fp=?`, phone.Self().Fingerprint()).Scan(&copied); err != nil {
		t.Fatal(err)
	}
	if copied != len(ids) {
		t.Fatalf("copied %d of %d originals", copied, len(ids))
	}
	var sumPage, sumWait, maxPage, maxWait time.Duration
	for i := range pages {
		sumPage += pages[i]
		sumWait += waits[i]
		maxPage, maxWait = max(maxPage, pages[i]), max(maxWait, waits[i])
	}
	k := time.Duration(len(pages))
	t.Logf("%d originals, %d pages: page mean %v max %v; probe writer wait per page mean %v max %v", n, len(pages), sumPage/k, maxPage, sumWait/k, maxWait)
}
