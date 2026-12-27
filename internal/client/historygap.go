package client

import "slices"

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

// storedEvidence reports whether a chat, a person or a device changed since it
// was last asked: what deferred own-device history can wait for (historyGap).
// History copying's own progress and state no proof reads ("h", "vh", "v*": an
// assistant's session, a mute) is none.
func (w *convWork) storedEvidence(a *Agent) bool {
	w.mu.Lock()
	defer w.mu.Unlock()
	keys, next, err := a.ViewDirtySince(w.evidenceMark)
	if err != nil {
		return true
	}
	w.evidenceMark = next
	return slices.ContainsFunc(keys, func(k string) bool { return k != "h" && k != "vh" && k != "v*" })
}
