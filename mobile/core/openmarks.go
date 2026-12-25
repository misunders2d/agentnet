package core

import (
	"fmt"
	"log"
	"slices"
	"strings"
	"sync"
	"time"
)

// openMarks times what happens after the app comes to the front: a notified
// message once stayed missing for about 20 seconds after opening (owner,
// December 25, 2026), and nothing said which step took them. Each opening is one
// line of step names and milliseconds in the device log, never a message, name,
// chat, address or token. The last ones are written again each time, because
// Android's log forgets within hours. It changes nothing else.
const (
	openWindow = time.Minute // what counts as after opening
	openSteps  = 40
	openKept   = 20
)

type openStep struct {
	name        string
	first, last time.Duration
	n           int
}

type openMarks struct {
	mu     sync.Mutex
	at     time.Time // zero: no opening is timed now
	timer  *time.Timer
	online bool
	steps  []openStep
	past   []string
	write  func(line string) // tests; nil writes to the device log
}

// begin starts timing an opening that happened ago.
func (o *openMarks) begin(ago time.Duration, online bool) {
	o.mu.Lock()
	defer o.mu.Unlock()
	o.finish()
	at := time.Now().Add(-ago)
	o.at, o.online = at, online
	if online {
		o.mark("was online", ago)
	} else {
		o.mark("was offline", ago)
	}
	o.timer = time.AfterFunc(openWindow, func() {
		o.mu.Lock()
		defer o.mu.Unlock()
		if o.at.Equal(at) {
			o.finish()
		}
	})
}

// note records a step that happened ago.
func (o *openMarks) note(step string, ago time.Duration) {
	o.mu.Lock()
	defer o.mu.Unlock()
	o.mark(step, ago)
}

// connection records a change of the relay connection.
func (o *openMarks) connection(online func() bool) {
	o.mu.Lock()
	defer o.mu.Unlock()
	if o.at.IsZero() {
		return
	}
	if now := online(); now != o.online {
		o.online = now
		o.mark(map[bool]string{true: "online", false: "offline"}[now], 0)
	}
}

func (o *openMarks) mark(step string, ago time.Duration) {
	if o.at.IsZero() {
		return
	}
	at := max(time.Since(o.at)-ago, 0)
	if n := len(o.steps); n > 0 && o.steps[n-1].name == step {
		o.steps[n-1].n++
		o.steps[n-1].last = at
	} else if n < openSteps {
		o.steps = append(o.steps, openStep{step, at, at, 1})
	}
}

func (o *openMarks) finish() {
	if o.at.IsZero() {
		return
	}
	o.timer.Stop()
	var b strings.Builder
	fmt.Fprintf(&b, "app opened %s:", o.at.Format("01-02 15:04:05"))
	for _, s := range o.steps {
		fmt.Fprintf(&b, " %s +%d", s.name, s.first.Milliseconds())
		if s.n > 1 {
			fmt.Fprintf(&b, "..%d (%d)", s.last.Milliseconds(), s.n)
		}
		b.WriteByte(';')
	}
	o.at, o.steps = time.Time{}, nil
	o.past = append(o.past, b.String())
	o.past = o.past[max(len(o.past)-openKept, 0):]
	write := o.write
	if write == nil {
		write = func(line string) { log.Print(line) }
	}
	for _, line := range o.past {
		write(line)
	}
}

// stop ends timing for good, with nothing left to fire.
func (o *openMarks) stop() {
	o.mu.Lock()
	defer o.mu.Unlock()
	if !o.at.IsZero() {
		o.timer.Stop()
		o.at, o.steps = time.Time{}, nil
	}
}

// openRequest names the page's requests that load what an opened app shows.
func openRequest(path string) string {
	for _, r := range [...][2]string{{"/api/overview", "list"}, {"/api/dm", "chat"}, {"/api/thread", "chat"}} {
		if strings.HasSuffix(path, r[0]) {
			return r[1]
		}
	}
	return ""
}

// Opened tells that the app came to the front agoMillis ago.
func (a *App) Opened(agoMillis int64) {
	a.mu.Lock()
	closed := a.closed
	a.mu.Unlock()
	if !closed {
		a.opens.begin(time.Duration(agoMillis)*time.Millisecond, a.online())
	}
}

// online reports whether any active workspace has its relay connection.
func (a *App) online() bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	return slices.ContainsFunc(a.activeSessions(), func(s *Session) bool { return s.a.MemberView().Current })
}

// OpenStep records a step only the shell or the page can see.
func (a *App) OpenStep(step string, agoMillis int64) {
	switch step {
	case "page visible", "list drawn", "chat drawn":
		a.opens.note(step, time.Duration(agoMillis)*time.Millisecond)
	}
}
