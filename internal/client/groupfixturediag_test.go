package client

import (
	"runtime"
	"strings"
	"time"
)

// groupFixtureHeld logs a's copies held for proof, with the place of the
// look at them and the conversation upkeep due, so a failed fixture shows
// whether a held copy was still due a look or no look was coming.
func groupFixtureHeld(logf func(string, ...any), a *Agent) {
	a.convWork.mu.Lock()
	look := a.heldLookNow()
	a.convWork.mu.Unlock()
	logf("%s held look=%+v due=%#x retried=%s", a.Address, look, a.convWork.bits.Load(), time.Unix(a.convWork.retried.Load(), 0).UTC().Format(time.RFC3339))
	rows, err := a.store.db.Query(`SELECT id, sender, received_at, acked, copy_of, relay_ingress, detail_code FROM quarantine WHERE reason=? ORDER BY rowid`, reasonProof)
	if err != nil {
		logf("%s held diagnostic: %v", a.Address, err)
		return
	}
	defer rows.Close()
	for rows.Next() {
		var id, sender, copyOf, code string
		var received int64
		var acked, relay bool
		if rows.Scan(&id, &sender, &received, &acked, &copyOf, &relay, &code) == nil {
			logf("%s held %s from %s age=%s acked=%t copy_of=%q relay=%t code=%q", a.Address, id, sender, time.Since(time.Unix(received, 0)).Round(time.Second), acked, copyOf, relay, code)
		}
	}
}

// groupFixtureWorkers logs the selected workers before cleanup stops them.
// Default to receive, upkeep and send workers for a group snapshot.
func groupFixtureWorkers(logf func(string, ...any), workers ...string) {
	buf := make([]byte, 1<<20)
	buf = buf[:runtime.Stack(buf, true)]
	if len(workers) == 0 {
		workers = []string{".storeReceived(", ".recheckHeld(", ".convSync(", ".flushOutbox(", ".flushReceipts(", ".groupSync("}
	}
	var shown int
	for _, stack := range strings.Split(string(buf), "\n\n") {
		if !strings.Contains(stack, "agentnet/internal/client.") {
			continue
		}
		for _, w := range workers {
			if strings.Contains(stack, w) {
				lines := strings.Split(stack, "\n")
				if len(lines) > 24 { // Keep the caller even deep inside SQLite.
					lines = append(append(lines[:12], "    ..."), lines[len(lines)-12:]...)
				}
				logf("worker %s waiting:\n%s", strings.Trim(w, ".("), strings.Join(lines, "\n"))
				shown++
				break
			}
		}
		if shown == 12 {
			logf("worker stacks: more not shown")
			return
		}
	}
	if shown == 0 {
		logf("worker stacks: none busy")
	}
}
