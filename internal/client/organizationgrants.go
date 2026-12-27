package client

import (
	"encoding/json"
	"strings"
)

// grantSubject is one participation whose organization moved a message its
// inviter's selected grant has not disclosed yet.
type grantSubject struct{ conv, pid string }

// grantLook is what the last look found, and view_dirty's mark from before it.
// The candidates of a chat are read from its own invitations and messages, so
// a chat that did not change since keeps the ones it had. Reading every such
// chat's history again read 390 MB on one laptop, each time a device of the
// workspace connected.
type grantLook struct {
	looked  bool
	mark    int64
	waiting []grantSubject
}

// organizationGrantSubjects returns every participation with an undisclosed
// move, reading only the conversations that changed since the last look.
func (a *Agent) organizationGrantSubjects() ([]grantSubject, error) {
	w := &a.convWork
	w.mu.Lock()
	defer w.mu.Unlock()
	keys, mark, err := a.ViewDirtySince(w.grants.mark)
	if err != nil {
		return nil, err
	}
	query, args := organizationGrantCandidatesSQL, []any{a.Self().Fingerprint(), a.Address}
	var subjects []grantSubject
	if w.grants.looked {
		moved := map[string]bool{}
		convs := []string{}
		for _, key := range keys {
			if conv := viewKeyConv(key); conv != "" && !moved[conv] {
				moved[conv] = true
				convs = append(convs, conv)
			}
		}
		for _, s := range w.grants.waiting {
			if !moved[s.conv] {
				subjects = append(subjects, s)
			}
		}
		if len(convs) == 0 {
			w.grants.mark = mark
			return subjects, nil
		}
		list, _ := json.Marshal(convs)
		query, args = organizationGrantMovedSQL, append(args, string(list))
	}
	rows, err := a.store.db.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var s grantSubject
		if err = rows.Scan(&s.conv, &s.pid); err != nil {
			return nil, err
		}
		subjects = append(subjects, s)
	}
	if err = rows.Err(); err != nil {
		return nil, err
	}
	w.grants = grantLook{looked: true, mark: mark, waiting: subjects}
	return subjects, nil
}

// viewKeyConv returns the conversation a view_dirty key names, "" for none.
func viewKeyConv(key string) string {
	key = strings.TrimPrefix(key, "v")
	if conv, ok := strings.CutPrefix(key, "c:"); ok {
		return conv
	}
	return ""
}
