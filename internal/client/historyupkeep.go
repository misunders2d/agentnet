package client

import "sync"

const maxHistorySweepMemo = 4096

// historySweepMemo caches read-only dependency outcomes across consecutive
// pages of one unchanged-store sweep (MEL-928). Keyed by exact recipient
// (address, fingerprint) and SQLite storeVersion; cleared on any store write
// or restartSweeps(). Never consulted for top-level page items, never used
// inside commit transactions, and never stores conflicts, store errors,
// cycle/cap errors, or SendGroup-dependent rows.
type historySweepMemo struct {
	mu      sync.Mutex
	addr    string
	fp      string
	version storeVersion
	present map[string]bool
	failed  map[string]error
}

func (m *historySweepMemo) isPresent(id string) bool {
	if m == nil {
		return false
	}
	m.mu.Lock()
	ok := m.present[id]
	m.mu.Unlock()
	return ok
}

func (m *historySweepMemo) failedErr(id string) error {
	if m == nil {
		return nil
	}
	m.mu.Lock()
	err := m.failed[id]
	m.mu.Unlock()
	return err
}

func (m *historySweepMemo) markPresent(id string) {
	if m == nil {
		return
	}
	m.mu.Lock()
	if len(m.present) < maxHistorySweepMemo {
		m.present[id] = true
	}
	m.mu.Unlock()
}

func (m *historySweepMemo) markFailed(id string, err error) {
	if m == nil || err == nil {
		return
	}
	m.mu.Lock()
	if len(m.failed) < maxHistorySweepMemo {
		m.failed[id] = err
	}
	m.mu.Unlock()
}

func (w *historyCatchupWork) sweepMemoFor(addr, fp string, ver storeVersion, ok bool) *historySweepMemo {
	if !ok {
		return nil
	}
	if w.sweepMemo == nil {
		w.sweepMemo = map[string]*historySweepMemo{}
	}
	m := w.sweepMemo[fp]
	if m != nil && m.addr == addr && m.fp == fp && m.version == ver {
		return m
	}
	m = &historySweepMemo{
		addr:    addr,
		fp:      fp,
		version: ver,
		present: map[string]bool{},
		failed:  map[string]error{},
	}
	w.sweepMemo[fp] = m
	return m
}

// historyTransientLimitErr wraps ErrGroupContextPending for cycle or recursion/
// page-cap exits so they are never memoized in historySweepMemo.
type historyTransientLimitErr struct{}

func (historyTransientLimitErr) Error() string { return ErrGroupContextPending.Error() }
func (historyTransientLimitErr) Unwrap() error { return ErrGroupContextPending }

// runHistoryUpkeep runs historyTurn's pure-store upkeep syncs, skipping them
// when a prior pass completed cleanly (more=false, err=nil) and neither
// total_changes() nor PRAGMA data_version moved since (MEL-928).
func (a *Agent) runHistoryUpkeep() bool {
	w := &a.convWork
	verBefore, verOK := a.store.idleVersion()
	w.mu.Lock()
	skip := verOK && w.upkeepClean && w.upkeepVersion == verBefore
	w.mu.Unlock()
	if skip {
		return false
	}
	steps := []struct {
		label string
		fn    func() (bool, error)
	}{
		{"copying conversation roots", a.syncRoots},
		{"copying read state", a.syncReadMarks},
		{"copying invitation views", a.syncInvitations},
		{"copying topic titles", a.syncTopicTitles},
		{"copying topic locations", a.syncTopicLocations},
		{"copying topic marks", a.syncTopicMarks},
		{"copying reminders", a.syncReminders},
		{"copying blocks", a.syncBlocks},
		{"copying direct topic placements", a.syncDirectTopics},
		{"copying model reports", a.syncModelReports},
	}
	anyMore, anyErr := false, false
	for _, s := range steps {
		more, err := s.fn()
		if err != nil {
			a.Logf("%s: %v", s.label, err)
			a.convWork.due(convHistory)
			anyErr = true
		}
		anyMore = anyMore || more
	}
	verAfter, afterOK := a.store.idleVersion()
	w.mu.Lock()
	if !anyMore && !anyErr && verOK && afterOK && verBefore == verAfter {
		w.upkeepClean, w.upkeepVersion = true, verAfter
	} else {
		w.upkeepClean = false
	}
	w.mu.Unlock()
	return anyMore
}

// runDirectHistoryUpkeep runs syncDeviceHistory with the same store-version
// clean-skip guard, while still honoring deferred-sweep resets (historyDeferred == nil).
func (a *Agent) runDirectHistoryUpkeep() bool {
	w := &a.convWork
	verBefore, verOK := a.store.idleVersion()
	w.mu.Lock()
	skip := verOK && w.directClean && w.directVersion == verBefore && w.historyDeferred != nil
	w.mu.Unlock()
	if skip {
		return false
	}
	direct, deferredReader, err := a.syncDeviceHistoryStatus()
	if err != nil {
		a.Logf("copying direct history: %v", err)
	}
	verAfter, afterOK := a.store.idleVersion()
	w.mu.Lock()
	if !direct && !deferredReader && err == nil && verOK && afterOK && verBefore == verAfter && w.historyDeferred != nil {
		w.directClean, w.directVersion = true, verAfter
	} else {
		w.directClean = false
	}
	w.mu.Unlock()
	return direct
}
