package client

import (
	"encoding/json"
	"strings"
	"sync"
)

// Several checks run on every wake (a device of the workspace connects or
// leaves, an assistant starts or ends) and look for work in the whole
// history. With a long history they read 130 MB per wake and found nothing,
// because nothing they read had been written since. view_dirty names every
// such write, so each check keeps where it last looked and what it left.

// movedKeys are the writes after a mark, as the checks here need them.
type movedKeys struct {
	any     bool     // a key other than a page-only one with no chat ("v*", "vh", "vp:")
	all     bool     // "*": a person, a device or a key, which any chat may depend on
	copies  bool     // "h": copies between devices
	threads bool     // "p:": device threads
	convs   []string // chats, by any of their tables
}

// movedSince returns what was written after mark, and the next mark: read
// before looking, so a write meanwhile is seen by the next look.
func (a *Agent) movedSince(mark int64) (movedKeys, int64, error) {
	keys, next, err := a.ViewDirtySince(mark)
	if err != nil {
		return movedKeys{}, mark, err
	}
	var m movedKeys
	seen := map[string]bool{}
	for _, key := range keys {
		conv := viewKeyConv(key)
		switch {
		case conv != "":
			if !seen[conv] {
				seen[conv] = true
				m.convs = append(m.convs, conv)
			}
		case key == "*":
			m.all = true
		case key == "h":
			m.copies = true
		case strings.HasPrefix(key, "p:"):
			m.threads = true
		default:
			continue
		}
		m.any = true
	}
	return m, next, nil
}

// settledLook is a check that left nothing to do at mark.
type settledLook struct {
	mu    sync.Mutex
	clean bool
	mark  int64
}

// dismissalLook is where discloseRoomDismissals last looked, and the chats it
// could not finish.
type dismissalLook struct {
	mu     sync.Mutex
	looked bool
	mark   int64
	left   []string
}

// deletedLook keeps convDeleted's answers until their chat moves.
type deletedLook struct {
	mu    sync.Mutex
	mark  int64
	known map[string]bool
}

// convsDeleted is convDeleted for a list of chats. The answer is read from a
// chat's own turns: with thousands left behind a deletion, 16 MB per list.
func (a *Agent) convsDeleted() func(conv string) bool {
	selfFP := a.Self().Fingerprint()
	l := &a.deletedChats
	l.mu.Lock()
	moved, next, err := a.movedSince(l.mark)
	if err != nil {
		l.mu.Unlock()
		return func(conv string) bool { return a.store.convDeleted(conv, selfFP) }
	}
	if l.known == nil || moved.all {
		l.known = map[string]bool{}
	}
	for _, conv := range moved.convs {
		delete(l.known, conv)
	}
	l.mark = next
	l.mu.Unlock()
	return func(conv string) bool {
		l.mu.Lock()
		gone, ok := l.known[conv]
		l.mu.Unlock()
		if ok {
			return gone
		}
		gone, err := a.store.convGone(conv, selfFP)
		if err != nil {
			return gone // not kept: asked again by the next list
		}
		l.mu.Lock()
		// A newer list may have dropped this chat meanwhile: only the look
		// this answer was read under keeps it.
		if l.mark == next {
			l.known[conv] = gone
		}
		l.mu.Unlock()
		return gone
	}
}

// setHeldLook keeps l as the look under way. The caller holds a.convWork.mu.
func (a *Agent) setHeldLook(l heldLook) {
	if l == a.convWork.look {
		return
	}
	a.convWork.look = l
	raw, _ := json.Marshal(l)
	// Not setConfig: only this pass reads its place, and telling every other
	// pass of a change made each look at held messages run them all again.
	if _, err := a.store.db.Exec(`INSERT INTO config(k, v) VALUES(?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v`, heldLookKey, string(raw)); err != nil {
		a.Logf("keeping the place of the look at held messages: %v", err)
	}
}

func jsonList(v []string) string {
	raw, _ := json.Marshal(v)
	return string(raw)
}
