package core

import (
	"context"
	"sync"
	"time"
)

// WakeListener asks the shell to reconcile current choices. It receives
// neither device credentials nor workspace identifiers.
type WakeListener interface{ WakeChanged() }

func (a *App) SetWakeListener(l WakeListener) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.wakeListener = l
}
func (a *App) wakeChanged() {
	a.mu.Lock()
	l := a.wakeListener
	a.mu.Unlock()
	if l != nil {
		l.WakeChanged()
	}
}

func (s *Session) wakeEnabled() bool {
	s.data.RLock()
	defer s.data.RUnlock()
	return s.available() == nil && s.a.AndroidAlertsEnabled()
}

func (a *App) AndroidWakeEnabled() bool {
	a.mu.Lock()
	sessions := a.activeSessions()
	a.mu.Unlock()
	for _, s := range sessions {
		if s.wakeEnabled() {
			return true
		}
	}
	return false
}

// Called off the host lane. A disconnected workspace may only unregister.
// Serialize replacements, including cancelled WorkManager runs finishing late.
func (a *App) SyncAndroidWake(project, token string) bool {
	a.wakeSync.Lock()
	defer a.wakeSync.Unlock()
	a.mu.Lock()
	if a.closed {
		a.mu.Unlock()
		return false
	}
	all := make(map[*Session]bool, len(a.sessions))
	for id, s := range a.sessions {
		all[s] = a.active[id]
	}
	a.mu.Unlock()
	ctx, cancel := context.WithTimeout(a.ctx, 15*time.Second)
	defer cancel()
	var group sync.WaitGroup
	failed := make(chan struct{}, len(all))
	for s, active := range all {
		group.Go(func() {
			s.data.RLock()
			defer s.data.RUnlock()
			t := token
			if !active {
				t = ""
			}
			if s.available() != nil || s.a.SyncAndroidWake(ctx, project, t) != nil {
				failed <- struct{}{}
			}
		})
	}
	group.Wait()
	return len(failed) == 0
}

// An opaque hint identifies no workspace. A temporary job may renew only
// active consenting sessions. It cannot change the persistent Start/Stop
// choice or launch a second daemon. The shell releases the lease in finally.
func (a *App) BeginAndroidWake() bool {
	a.lifecycle.Lock()
	defer a.lifecycle.Unlock()
	a.mu.Lock()
	if a.closed || a.waking {
		a.mu.Unlock()
		return false
	}
	sessions := a.activeSessions()
	a.mu.Unlock()
	for _, s := range sessions {
		if !s.wakeEnabled() {
			continue
		}
		s.NetworkChanged()
		if s.Start() == nil {
			a.waking = true
		}
	}
	return a.waking
}

func (a *App) EndAndroidWake() bool {
	a.lifecycle.Lock()
	defer a.lifecycle.Unlock()
	if !a.waking {
		return false
	}
	a.waking = false
	a.mu.Lock()
	sessions := a.activeSessions()
	wanted := a.wanted
	a.mu.Unlock()
	online := true
	for _, s := range sessions {
		if s.wakeEnabled() && !s.a.MemberView().Current {
			online = false
		}
		if !wanted {
			s.Stop()
		}
	}
	return online
}
