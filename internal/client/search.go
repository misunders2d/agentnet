package client

import (
	"cmp"
	"encoding/json"
	"regexp"
	"slices"
	"strings"
	"unicode/utf8"
)

// Message search (owner request, 2026-12-01: "I want to be able to search
// for everything ... I want to find a youtube link that I posted
// yesterday"). It runs on this device over what this device stores, so
// nothing is sent anywhere: the relay holds only ciphertext.
//
// SearchCandidates is the first, cheap stage: one bounded scan of the
// stored turns (and of edits, whose current text may be what matches),
// newest first. A candidate is never a result by itself. The page that
// lists results confirms each one against the chat's own view (ui
// livesearch.go): only a turn that view shows, not deleted, whose current
// text (or file name) matches, is a result. So a deleted message, a
// deleted chat, an erased turn or an old revision never shows, and what
// matches is what the chat shows.

// Search filters (GET /api/search?filter=).
const (
	SearchAll   = ""
	SearchLinks = "links" // turns whose current text holds a web link
	SearchFiles = "files" // turns with files, by file name
)

// SearchMin is the fewest characters a search runs with.
const SearchMin = 2

// SearchCandidate is one stored turn that may match: a conversation turn
// (Conv, its logical id and its sender's key as stored) or a device
// thread message (Conv "", its id). MS orders newest first.
type SearchCandidate struct {
	Conv string
	ID   string
	Key  string
	MS   int64
	Text bool // its stored text or an edit's matches, not only a file name
}

// SearchWords splits a query as the chat list matches it: lower-case
// words, each of which must appear.
func SearchWords(q string) []string { return strings.Fields(strings.ToLower(q)) }

// SearchMatches reports whether every word appears in text.
func SearchMatches(text string, words []string) bool {
	if len(words) == 0 {
		return false
	}
	text = strings.ToLower(text)
	for _, w := range words {
		if !strings.Contains(text, w) {
			return false
		}
	}
	return true
}

// searchLink finds web links as the message view turns them into links
// (marked's GFM autolinks: http://, https:// and www.).
var searchLink = regexp.MustCompile(`(?i)\b(?:https?://|www\.)[^\s<>()\[\]"']+`)

// SearchLinksIn lists the web links in text.
func SearchLinksIn(text string) []string { return searchLink.FindAllString(text, -1) }

// likeWord is a LIKE pattern for an ASCII word (SQLite's LIKE folds ASCII
// case only, so other words are matched in Go after the scan).
func likeWord(w string) (string, bool) {
	for i := 0; i < len(w); i++ {
		if w[i] >= utf8.RuneSelf {
			return "", false
		}
	}
	r := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)
	return "%" + r.Replace(w) + "%", true
}

// SearchCandidates scans this device's stored turns for words (lower case,
// from SearchWords): text turns whose text, or a stored edit of which,
// holds every word, and turns with a file whose name holds every word.
// Records between devices, controls, events, local job rows and copies
// kept for history only are not turns and are never scanned. Newest first.
func (a *Agent) SearchCandidates(words []string, filter string) ([]SearchCandidate, error) {
	if len(words) == 0 {
		return nil, nil
	}
	selfFP := a.Self().Fingerprint()
	var likes []string
	for _, w := range words {
		if p, ok := likeWord(w); ok {
			likes = append(likes, p)
		}
	}
	where := func(col string) (string, []any) {
		s, args := "", []any{}
		for _, p := range likes {
			s += " AND " + col + ` LIKE ? ESCAPE '\'`
			args = append(args, p)
		}
		return s, args
	}
	seen := map[[2]string]int{}
	var out []SearchCandidate
	add := func(c SearchCandidate) {
		k := [2]string{c.Conv, c.ID}
		if i, ok := seen[k]; ok {
			out[i].Text = out[i].Text || c.Text
			if c.MS > out[i].MS {
				out[i].MS = c.MS
			}
			return
		}
		seen[k] = len(out)
		out = append(out, c)
	}
	if filter != SearchFiles {
		// Turns, received and sent. A sent turn has one row per copy: one
		// candidate per logical id.
		w, args := where("body")
		w2, args2 := where("o.body")
		rows, err := a.store.db.Query(`
			SELECT coalesce(conv,''), CASE WHEN conv IS NULL THEN id ELSE coalesce(lid,id) END, coalesce(verified_by, claimed_fp, ''), coalesce(received_ms, received_at*1000), body
			  FROM inbox WHERE local = 0 AND ref_id IS NULL AND coalesce(sub,'') = ''`+w+`
			UNION ALL
			SELECT coalesce(o.conv,''), CASE WHEN o.conv IS NULL THEN o.id ELSE coalesce(o.lid,o.id) END, ?, coalesce(o.created_ms, o.created_at*1000), o.body
			  FROM outbox o WHERE o.ref_id IS NULL AND coalesce(o.sub,'') = ''`+w2, append(append(args, selfFP), args2...)...)
		if err != nil {
			return nil, err
		}
		for rows.Next() {
			var c SearchCandidate
			var body string
			if err := rows.Scan(&c.Conv, &c.ID, &c.Key, &c.MS, &body); err != nil {
				rows.Close()
				return nil, err
			}
			if SearchMatches(body, words) {
				c.Text = true
				add(c)
			}
		}
		if err := rows.Close(); err != nil {
			return nil, err
		}
		// Edits: the current text is the newest revision's. The view
		// decides which revision counts; any that matches makes its target
		// a candidate. Their text is JSON (escaped), so it is matched here,
		// not with LIKE; edits are few.
		rows, err = a.store.db.Query(`
			SELECT coalesce(conv,''), ref_id, coalesce(ref_fp,''), body FROM inbox WHERE local = 0 AND sub = 'revision' AND ref_id IS NOT NULL
			UNION ALL
			SELECT coalesce(o.conv,''), o.ref_id, coalesce(o.ref_fp,''), o.body FROM outbox o WHERE o.sub = 'revision' AND o.ref_id IS NOT NULL`)
		if err != nil {
			return nil, err
		}
		type target struct{ conv, id, fp string }
		var targets []target
		for rows.Next() {
			var t target
			var body string
			if err := rows.Scan(&t.conv, &t.id, &t.fp, &body); err != nil {
				rows.Close()
				return nil, err
			}
			var rev struct {
				Text string `json:"text"`
			}
			if json.Unmarshal([]byte(body), &rev) != nil || rev.Text == "" {
				rev.Text = body
			}
			if SearchMatches(rev.Text, words) {
				targets = append(targets, t)
			}
		}
		if err := rows.Close(); err != nil {
			return nil, err
		}
		for _, t := range targets {
			var ms int64
			err := a.store.db.QueryRow(`SELECT max(ms) FROM (
				SELECT coalesce(received_ms, received_at*1000) AS ms FROM inbox WHERE ref_id IS NULL AND local = 0 AND ((?<>'' AND conv=? AND lid=?) OR (?='' AND conv IS NULL AND id=?))
				UNION ALL SELECT coalesce(created_ms, created_at*1000) FROM outbox WHERE ref_id IS NULL AND ((?<>'' AND conv=? AND lid=?) OR (?='' AND conv IS NULL AND id=?)))`,
				t.conv, t.conv, t.id, t.conv, t.id, t.conv, t.conv, t.id, t.conv, t.id).Scan(&ms)
			if err != nil || ms == 0 {
				continue // not held here: nothing to show
			}
			add(SearchCandidate{Conv: t.conv, ID: t.id, Key: t.fp, MS: ms, Text: true})
		}
	}
	if filter != SearchLinks {
		// Files, by name: received and sent.
		w, args := where("a.name")
		w2, args2 := where("f.name")
		rows, err := a.store.db.Query(`
			SELECT coalesce(i.conv,''), CASE WHEN i.conv IS NULL THEN i.id ELSE coalesce(i.lid,i.id) END, coalesce(i.verified_by, i.claimed_fp, ''), coalesce(i.received_ms, i.received_at*1000), a.name
			  FROM attachments a JOIN inbox i ON i.id = a.message_id WHERE i.local = 0 AND i.ref_id IS NULL AND coalesce(i.sub,'') = ''`+w+`
			UNION ALL
			SELECT coalesce(o.conv,''), CASE WHEN o.conv IS NULL THEN o.id ELSE coalesce(o.lid,o.id) END, ?, coalesce(o.created_ms, o.created_at*1000), f.name
			  FROM sent_attachments f JOIN outbox o ON o.id = f.message_id WHERE o.ref_id IS NULL AND coalesce(o.sub,'') = ''`+w2, append(append(args, selfFP), args2...)...)
		if err != nil {
			return nil, err
		}
		for rows.Next() {
			var c SearchCandidate
			var name string
			if err := rows.Scan(&c.Conv, &c.ID, &c.Key, &c.MS, &name); err != nil {
				rows.Close()
				return nil, err
			}
			if SearchMatches(name, words) {
				add(c)
			}
		}
		if err := rows.Close(); err != nil {
			return nil, err
		}
		// Also scan file names carried by revisions (MEL-913).
		rw, rargs := where("a.name")
		rw2, rargs2 := where("f.name")
		rrows, err := a.store.db.Query(`
			SELECT coalesce(i.conv,''), i.ref_id, i.ref_fp, a.name
			  FROM attachments a JOIN inbox i ON i.id = a.message_id WHERE i.local = 0 AND i.sub = 'revision' AND i.ref_id IS NOT NULL`+rw+`
			UNION ALL
			SELECT coalesce(o.conv,''), o.ref_id, o.ref_fp, f.name
			  FROM sent_attachments f JOIN outbox o ON o.id = f.message_id WHERE o.sub = 'revision' AND o.ref_id IS NOT NULL`+rw2, append(rargs, rargs2...)...)
		if err != nil {
			return nil, err
		}
		type revFileTarget struct{ conv, id, fp string }
		var rtargets []revFileTarget
		for rrows.Next() {
			var t revFileTarget
			var name string
			if err := rrows.Scan(&t.conv, &t.id, &t.fp, &name); err != nil {
				rrows.Close()
				return nil, err
			}
			if SearchMatches(name, words) {
				rtargets = append(rtargets, t)
			}
		}
		if err := rrows.Close(); err != nil {
			return nil, err
		}
		for _, t := range rtargets {
			var ms int64
			err := a.store.db.QueryRow(`SELECT max(ms) FROM (
				SELECT coalesce(received_ms, received_at*1000) AS ms FROM inbox WHERE ref_id IS NULL AND local = 0 AND ((?<>'' AND conv=? AND lid=?) OR (?='' AND conv IS NULL AND id=?))
				UNION ALL SELECT coalesce(created_ms, created_at*1000) FROM outbox WHERE ref_id IS NULL AND ((?<>'' AND conv=? AND lid=?) OR (?='' AND conv IS NULL AND id=?)))`,
				t.conv, t.conv, t.id, t.conv, t.id, t.conv, t.conv, t.id, t.conv, t.id).Scan(&ms)
			if err != nil || ms == 0 {
				continue
			}
			add(SearchCandidate{Conv: t.conv, ID: t.id, Key: t.fp, MS: ms})
		}
	}
	sortCandidates(out)
	return out, nil
}

// sortCandidates orders newest first; equal times by scope and id, so
// pages are stable.
func sortCandidates(c []SearchCandidate) {
	slices.SortFunc(c, func(x, y SearchCandidate) int {
		return cmp.Or(cmp.Compare(y.MS, x.MS), cmp.Compare(x.Conv, y.Conv), cmp.Compare(x.ID, y.ID))
	})
}
