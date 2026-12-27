package client

import (
	"slices"
	"time"
)

// historyGap is a proof gap as last found: the ref's chat, and view_dirty's
// mark from before the check. Whatever the check reads (the chat's own rows,
// participation, membership and group proof; persons, their devices and keys)
// moves "c:"+conv, "vc:"+conv or "*" when it changes, so until one of them
// passes mark the same check finds the same gap. Kept in memory only: every
// start checks each ref once. One laptop held 2,600 such refs of ended group
// chats, and each restart spent 40 s and read 0.9 GB to refuse them again.
type historyGap struct {
	conv string
	mark int64
}

// noteHistoryGap keeps one ref's gap; nil: it has none.
func (w *convWork) noteHistoryGap(fp, ref string, gap *historyGap) {
	w.mu.Lock()
	defer w.mu.Unlock()
	if gap == nil {
		delete(w.historyGaps[fp], ref)
		return
	}
	if w.historyGaps == nil {
		w.historyGaps = map[string]map[string]historyGap{}
	}
	if w.historyGaps[fp] == nil {
		w.historyGaps[fp] = map[string]historyGap{}
	}
	w.historyGaps[fp][ref] = *gap
}

// historyGapStands reports whether ref has a known gap and nothing its check
// reads has changed since.
func (a *Agent) historyGapStands(fp, ref string) (bool, error) {
	a.convWork.mu.Lock()
	g, known := a.convWork.historyGaps[fp][ref]
	a.convWork.mu.Unlock()
	if !known {
		return false, nil
	}
	var moved bool
	err := a.store.db.QueryRow(`SELECT EXISTS(SELECT 1 FROM view_dirty WHERE key IN ('*',?,?) AND seq>?)`, "c:"+g.conv, "vc:"+g.conv, g.mark).Scan(&moved)
	return err == nil && !moved, err
}

// historyUnpreparedErr is a copy that could not be prepared: its carrier's
// files or the recipient's key, not its proof. Nothing stored tells when that
// passes, so it is no gap.
type historyUnpreparedErr struct{ err error }

func (e historyUnpreparedErr) Error() string { return e.err.Error() }
func (e historyUnpreparedErr) Unwrap() error { return e.err }

// resweep has the next request for a deferred sweep start one, whatever was
// stored: a copy could not be prepared, or its carrier failed or expired.
func (w *convWork) resweep() {
	w.mu.Lock()
	w.resweepDue = true
	w.mu.Unlock()
}

// evidenceFreeSweep is how often a deferred sweep restarts with nothing new
// stored: another process may have failed to send a copy.
const evidenceFreeSweep = time.Hour

// historyEvidence reports whether a deferred sweep could end otherwise than the
// last one: a chat, a person or a device changed since this was last asked
// (what a gap's check reads), a copy failed, or an hour passed. Every device
// that connects and every assistant's session asks; most of them stored
// nothing. Copying's own progress and state no proof reads ("h", "vh", "v*": a
// session, a mute) is no evidence.
func (a *Agent) historyEvidence(now time.Time) bool {
	w := &a.convWork
	w.mu.Lock()
	defer w.mu.Unlock()
	keys, next, err := a.ViewDirtySince(w.evidenceMark)
	if err != nil || !a.pacedSync() {
		return true
	}
	again := w.resweepDue
	w.evidenceMark, w.resweepDue = next, false
	return again || now.Sub(w.sweepRestarted) >= evidenceFreeSweep ||
		slices.ContainsFunc(keys, func(k string) bool { return k != "h" && k != "vh" && k != "v*" })
}
