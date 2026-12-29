package client

import (
	"context"
	"sync"
	"time"

	"github.com/misunders2d/agentnet/internal/identity"
	"github.com/misunders2d/agentnet/internal/protocol"
)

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

// Check for source rows once, without the spool lock or the writer. An
// unrelated outbox write invalidates the clean-pass cache but cannot create
// a reminder, a read mark, etc. Legacy rows are sources too. Topic marks
// always run because they record a one-time seed even on an empty store.
type upkeepSources struct {
	roots, reads, invitations, titles, locations, reminders, blocks, placements, models bool
}

func (s *store) upkeepSources() (upkeepSources, error) {
	var u upkeepSources
	err := s.db.QueryRow(`SELECT
 EXISTS(SELECT 1 FROM conversations),
 EXISTS(SELECT 1 FROM read_marks) OR EXISTS(SELECT 1 FROM attention_marks),
 EXISTS(SELECT 1 FROM group_invitations) OR EXISTS(SELECT 1 FROM own_invitation_views),
 EXISTS(SELECT 1 FROM topic_titles) OR EXISTS(SELECT 1 FROM topic_state),
 EXISTS(SELECT 1 FROM topic_locations),
 EXISTS(SELECT 1 FROM reminder_marks) OR EXISTS(SELECT 1 FROM reminders),
 EXISTS(SELECT 1 FROM person_blocks),
 EXISTS(SELECT 1 FROM direct_topic_placements),
 EXISTS(SELECT 1 FROM agent_models)`).Scan(&u.roots, &u.reads, &u.invitations, &u.titles,
		&u.locations, &u.reminders, &u.blocks, &u.placements, &u.models)
	return u, err
}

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
	sources, probeErr := a.store.upkeepSources()
	steps := []struct {
		present bool
		label   string
		fn      func() (bool, error)
	}{
		{sources.roots, "copying conversation roots", a.syncRoots},
		{sources.reads, "copying read state", a.syncAllReadMarks},
		{sources.invitations, "copying invitation views", a.syncInvitations},
		{sources.titles, "copying topic titles", a.syncTopicTitles},
		{sources.locations, "copying topic locations", a.syncTopicLocations},
		{true, "copying topic marks", a.syncTopicMarks},
		{sources.reminders, "copying reminders", a.syncReminders},
		{sources.blocks, "copying blocks", a.syncBlocks},
		{sources.placements, "copying direct topic placements", a.syncDirectTopics},
		{sources.models, "copying model reports", a.syncModelReports},
	}
	anyMore, anyErr := false, false
	for _, s := range steps {
		if probeErr == nil && !s.present {
			continue
		}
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

// guestHistoryUpkeep is where the guest history of this installation stands.
type guestHistoryUpkeep struct {
	guestLook settledLook
	// Only exact readers deferred by the producer can trigger a new scan
	// from a member-list push. A push by itself is no history invalidation.
	guestReaders map[string]identity.Public
	guestListAt  time.Time
	// guestFailed: the last look failed. It is tried once more, then only when
	// something changes, so a chat that stays broken costs no idle turn.
	guestFailed bool
}

// runOwnHistoryUpkeep runs both independent producers for own devices.
func (a *Agent) runOwnHistoryUpkeep(ctx context.Context) bool {
	direct, guest := a.runDirectHistoryUpkeep(), a.runGuestHistoryUpkeep(ctx)
	return direct || guest
}

// runGuestHistoryUpkeep runs syncGuestHistory over what may have changed since
// it last left nothing to do: every chat after a change of a device, a copy or
// a waiting device's program, else the chats written to, and none if none was.
func (a *Agent) runGuestHistoryUpkeep(ctx context.Context) bool {
	return a.runGuestHistoryLook(ctx, a.syncGuestHistoryTracking)
}

func (a *Agent) runGuestHistoryLook(ctx context.Context, scan func(context.Context, func(identity.Public), ...string) (bool, bool, error)) bool {
	w := &a.convWork.guestHistoryUpkeep
	l := &w.guestLook
	l.mu.Lock()
	defer l.mu.Unlock()
	moved, next, err := a.movedSince(l.mark)
	if err != nil {
		a.Logf("copying guest history: %v", err)
		return false
	}
	l.mark = next
	list := a.MemberView().At
	all := !l.clean || moved.all || moved.copies
	if !all && len(w.guestReaders) > 0 && list != w.guestListAt {
		checked := map[string]bool{}
		for _, dev := range w.guestReaders {
			if a.guestHistoryProgram(dev) && a.ownSyncReader(ctx, dev, protocol.CapContinuation, checked) {
				all = true
				break
			}
		}
	}
	w.guestListAt = list
	if !all && len(moved.convs) == 0 {
		return false
	}
	var only []string
	if !all {
		only = moved.convs
	}
	l.clean = false
	priorReaders := w.guestReaders
	if all {
		w.guestReaders = nil
	}
	more, _, err := scan(ctx, func(dev identity.Public) {
		if w.guestReaders == nil {
			w.guestReaders = map[string]identity.Public{}
		}
		w.guestReaders[dev.Fingerprint()] = dev
	}, only...)
	if err != nil && all {
		// A partial scan may not have reached the deferred readers yet.
		for fp, dev := range priorReaders {
			if w.guestReaders == nil {
				w.guestReaders = map[string]identity.Public{}
			}
			w.guestReaders[fp] = dev
		}
	}
	again := err != nil && !w.guestFailed
	if again {
		a.Logf("copying guest history: %v", err)
	}
	w.guestFailed = err != nil
	l.clean = !more && !again
	return more || again
}
