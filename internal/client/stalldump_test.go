package client

import (
	"context"
	"fmt"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"
)

// MEL-902: on Windows runners a tctx action sometimes runs out its 10 s
// with a loopback Hub request still open ("GET …/chain: context deadline
// exceeded"), and the stacks the group fixture logs afterwards show nothing
// busy. A test's first expired tctx deadline captures this process's
// goroutines at that moment; the capture is logged only if the test fails,
// so a failing hit names what the request waited for (the Hub's one store
// connection, the network, a starved process) and a passing test whose
// tctx merely outlived its use prints nothing. Diagnostics only: no wait,
// bound or assertion changes.
type stallCapture struct {
	mu   sync.Mutex
	dump string
}

var stallCaptures sync.Map // *testing.T -> *stallCapture

// watchDeadline captures goroutines when ctx's deadline expires. The
// returned func runs before the test's cancel: it waits for a capture under
// way, takes it then if the deadline passed unseen, and logs it on failure.
func watchDeadline(t *testing.T, ctx context.Context) (settle func()) {
	c, loaded := stallCaptures.LoadOrStore(t, &stallCapture{})
	sc := c.(*stallCapture)
	if !loaded {
		t.Cleanup(func() { // registered first, so it runs after every tctx settle
			stallCaptures.Delete(t)
			sc.mu.Lock()
			defer sc.mu.Unlock()
			if sc.dump != "" && t.Failed() {
				t.Log(sc.dump)
			}
		})
	}
	capture := func() {
		if ctx.Err() != context.DeadlineExceeded {
			return
		}
		sc.mu.Lock()
		defer sc.mu.Unlock()
		if sc.dump == "" {
			sc.dump = stallDump(t.Name())
		}
	}
	done := make(chan struct{})
	stop := context.AfterFunc(ctx, func() { defer close(done); capture() })
	return func() {
		if stop() {
			capture() // not started: the deadline passed (or not) while the test was ending
			return
		}
		<-done
	}
}

func stallDump(test string) string {
	buf := make([]byte, 8<<20)
	buf = buf[:runtime.Stack(buf, true)]
	var b strings.Builder
	fmt.Fprintf(&b, "STALL DUMP %s: %s tctx deadline expired at %s; goroutines in agentnet, net/http, database/sql or syscalls:\n", runtime.GOOS, test, time.Now().UTC().Format(time.RFC3339Nano))
	var shown, total int
	for _, g := range strings.Split(string(buf), "\n\n") {
		total++
		if !strings.Contains(g, "agentnet/internal/") && !strings.Contains(g, "net/http.") && !strings.Contains(g, "database/sql.") && !strings.Contains(g, "syscall") {
			continue
		}
		if shown == 400 {
			b.WriteString("STALL DUMP: more not shown\n")
			break
		}
		b.WriteString(g)
		b.WriteString("\n\n")
		shown++
	}
	fmt.Fprintf(&b, "STALL DUMP end: %d of %d goroutines shown", shown, total)
	return b.String()
}
