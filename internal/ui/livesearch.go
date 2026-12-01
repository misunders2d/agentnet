package ui

import (
	"cmp"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/misunders2d/agentnet/internal/client"
	"github.com/misunders2d/agentnet/internal/envelope"
)

// Message search: GET /api/search (owner request, 2026-12-01). The chat
// list's search finds chats by name and last message on the page; this
// finds the messages themselves, links and files, on this device only,
// over what this device stores. Nothing is asked of the relay.
//
// The counterpart is Telegram's global search (tdesktop
// dialogs_inner_widget.cpp at fe59d02d: the matching chats, then "Found N
// messages", newest first, each row the chat, its sender, date and the
// text with the query highlighted; choosing one opens the chat at that
// message), with Telegram Android's Links and Files tabs (FiltersView.java
// at 378037ad: inputMessagesFilterUrl, inputMessagesFilterDocument).
// Telegram searches on its servers; AgentNet's relay holds ciphertext
// only, so each device searches its own history.
//
// A candidate from the store's scan (client SearchCandidates) is a result
// only when the chat's own view shows it now: not deleted, its current
// (edited) text or a file name matching, in a chat this device lists.

// SearchQuery is GET /api/search: q (at least client.SearchMin
// characters), filter ("" all, links or files), before (the Next of the
// page before) and limit (0: SearchPageDefault; at most SearchPageMax).
type SearchQuery struct {
	Q      string `json:"q"`
	Filter string `json:"filter,omitempty"`
	Before string `json:"before,omitempty"`
	Limit  int    `json:"limit,omitempty"`
}

// Search page sizes.
const (
	SearchPageDefault = 20
	SearchPageMax     = 50
	searchSnippet     = 160 // characters of text around the first match
	searchExamined    = 400 // candidates one page confirms at most once it has a hit
)

// SearchHit is one message that matches, where it is, and how to open it.
// Kind "chat": Conv and its Topic ("" Main flow); kind "thread": a device
// thread, Thread its topic id with Peer. ID is the message as its view
// lists it (the focus to open it at). Text is plain text around the first
// match; the page highlights the query in it.
type SearchHit struct {
	Kind       string    `json:"kind"`
	Conv       string    `json:"conv,omitempty"`
	Topic      string    `json:"topic,omitempty"`
	TopicTitle string    `json:"topic_title,omitempty"`
	Thread     string    `json:"thread,omitempty"`
	ThreadName string    `json:"thread_title,omitempty"`
	Peer       string    `json:"peer,omitempty"`
	ID         string    `json:"id"`
	Dir        string    `json:"dir"`
	From       string    `json:"from"`
	At         time.Time `json:"at"`
	Text       string    `json:"text"`
	Links      []string  `json:"links,omitempty"`
	Files      []string  `json:"files,omitempty"`
}

// SearchPage is one page of hits, newest first. Next continues it.
type SearchPage struct {
	Hits []SearchHit `json:"hits"`
	Next string      `json:"next,omitempty"`
}

// Searcher is implemented by providers that search their messages.
type Searcher interface {
	Search(SearchQuery) (SearchPage, error)
}

// search implements GET /api/search.
func (s *Server) search(w http.ResponseWriter, r *http.Request) {
	p, ok := s.p.(Searcher)
	if !ok {
		writeErr(w, NotFound("messages are not searched here"))
		return
	}
	v := r.URL.Query()
	q := SearchQuery{Q: v.Get("q"), Filter: v.Get("filter"), Before: v.Get("before")}
	if l := v.Get("limit"); l != "" {
		n, err := strconv.Atoi(l)
		if err != nil {
			writeErr(w, Refuse("That search is not valid."))
			return
		}
		q.Limit = n
	}
	page, err := p.Search(q)
	writeResult(w, page, err)
}

// checkSearch validates q and gives its words, page size and cursor.
func checkSearch(q SearchQuery) (words []string, limit int, after *searchCursor, err error) {
	limit = cmp.Or(q.Limit, SearchPageDefault)
	if limit < 1 || limit > SearchPageMax || (q.Filter != client.SearchAll && q.Filter != client.SearchLinks && q.Filter != client.SearchFiles) {
		return nil, 0, nil, Refuse("That search is not valid.")
	}
	if utf8.RuneCountInString(strings.TrimSpace(q.Q)) < client.SearchMin {
		return nil, 0, nil, Refuse("Type at least " + strconv.Itoa(client.SearchMin) + " characters to search messages.")
	}
	if q.Before != "" {
		c, ok := parseSearchCursor(q.Before)
		if !ok {
			return nil, 0, nil, Refuse("That search is not valid.")
		}
		after = &c
	}
	return client.SearchWords(q.Q), limit, after, nil
}

// searchCursor is the last candidate a page examined: ms, scope and id.
type searchCursor struct {
	ms       int64
	conv, id string
}

func (c searchCursor) String() string {
	return strconv.FormatInt(c.ms, 10) + "/" + c.conv + "/" + c.id
}

func parseSearchCursor(s string) (searchCursor, bool) {
	parts := strings.SplitN(s, "/", 3)
	if len(parts) != 3 || parts[2] == "" {
		return searchCursor{}, false
	}
	ms, err := strconv.ParseInt(parts[0], 10, 64)
	if err != nil {
		return searchCursor{}, false
	}
	return searchCursor{ms, parts[1], parts[2]}, true
}

// before reports whether candidate c comes after cursor x in the scan's
// order (newest first, then scope and id).
func (x searchCursor) before(c client.SearchCandidate) bool {
	return cmp.Or(cmp.Compare(x.ms, c.MS), cmp.Compare(c.Conv, x.conv), cmp.Compare(c.ID, x.id)) > 0
}

// searchSnippetOf is up to searchSnippet characters of text, on one line,
// around the first word found.
func searchSnippetOf(text string, words []string) string {
	text = strings.Join(strings.Fields(text), " ")
	r := []rune(text)
	if len(r) <= searchSnippet {
		return text
	}
	lower := []rune(strings.ToLower(text))
	at := -1
	for _, w := range words {
		if i := runeIndex(lower, []rune(w)); i >= 0 && (at < 0 || i < at) {
			at = i
		}
	}
	if len(lower) != len(r) { // lower case changed the length: positions differ, start at the start
		at = 0
	}
	start := max(0, at-searchSnippet/3)
	end := min(len(r), start+searchSnippet)
	start = max(0, end-searchSnippet)
	out := string(r[start:end])
	if start > 0 {
		out = "…" + out
	}
	if end < len(r) {
		out += "…"
	}
	return out
}

func runeIndex(s, w []rune) int {
	if len(w) == 0 || len(w) > len(s) {
		return -1
	}
outer:
	for i := 0; i+len(w) <= len(s); i++ {
		for j := range w {
			if s[i+j] != w[j] {
				continue outer
			}
		}
		return i
	}
	return -1
}

// searchFits says whether a shown turn matches under filter, and gives
// its links and file names.
func searchFits(text string, names []string, words []string, filter string) (ok bool, links []string) {
	links = client.SearchLinksIn(text)
	switch filter {
	case client.SearchLinks:
		return len(links) > 0 && client.SearchMatches(text, words), links
	case client.SearchFiles:
		return len(names) > 0 && client.SearchMatches(strings.Join(names, "\n"), words), links
	}
	return client.SearchMatches(text, words) || len(names) > 0 && client.SearchMatches(strings.Join(names, "\n"), words), links
}

// Search implements Searcher over this device's store.
func (l *Live) Search(q SearchQuery) (SearchPage, error) {
	words, limit, after, err := checkSearch(q)
	if err != nil {
		return SearchPage{}, err
	}
	cands, err := l.a.SearchCandidates(words, q.Filter)
	if err != nil {
		return SearchPage{}, err
	}
	convs, err := l.a.MessagingConversations()
	if err != nil {
		return SearchPage{}, err
	}
	listed := map[string]bool{}
	for _, c := range convs {
		if !c.Deleted {
			listed[c.ID] = true
		}
	}
	type chatView struct {
		msgs     []client.ConvMessage
		assigned map[string]string
		byLID    map[string][]int
		topics   map[string]string
		titled   bool
	}
	chats := map[string]*chatView{}
	resolved := map[string]string{}
	chatOf := func(conv string) (*chatView, string, error) {
		id, ok := resolved[conv]
		if !ok {
			var err error
			if id, err = l.a.ContinuityConversation(conv); err != nil {
				return nil, "", err
			}
			resolved[conv] = id
		}
		if !listed[id] {
			return nil, id, nil
		}
		if v := chats[id]; v != nil {
			return v, id, nil
		}
		msgs, assigned, _, err := l.chatMessages(id, false)
		if err != nil {
			return nil, id, err
		}
		v := &chatView{msgs: msgs, assigned: assigned, byLID: map[string][]int{}}
		for i, m := range msgs {
			v.byLID[m.LID] = append(v.byLID[m.LID], i)
		}
		chats[id] = v
		return v, id, nil
	}
	type threadMsg struct {
		m     client.ConversationMessage
		topic client.ThreadSummary
		ok    bool
	}
	threads := map[string]threadMsg{} // device message id → its shown message and topic
	threadOf := func(id string) (threadMsg, error) {
		if t, ok := threads[id]; ok {
			return t, nil
		}
		c, err := l.a.DisplayConversation(id, 0, 0)
		if errors.Is(err, client.ErrNoMessage) || errors.Is(err, client.ErrConversationItem) {
			threads[id] = threadMsg{}
			return threadMsg{}, nil
		}
		if err != nil {
			return threadMsg{}, err
		}
		topic, err := l.a.TopicOf(id)
		if errors.Is(err, client.ErrNoMessage) {
			threads[id] = threadMsg{}
			return threadMsg{}, nil
		}
		if err != nil {
			return threadMsg{}, err
		}
		for _, m := range c.Messages {
			threads[m.ID] = threadMsg{m: m, topic: topic, ok: true}
		}
		if _, ok := threads[id]; !ok {
			threads[id] = threadMsg{}
		}
		return threads[id], nil
	}
	page := SearchPage{Hits: []SearchHit{}}
	examined := 0
	var last searchCursor
	for _, c := range cands {
		if after != nil && !after.before(c) {
			continue
		}
		if len(page.Hits) == limit || examined >= searchExamined && len(page.Hits) > 0 { // never an empty page with more after it
			page.Next = last.String()
			break
		}
		examined++
		last = searchCursor{c.MS, c.Conv, c.ID}
		if c.Conv == "" {
			t, err := threadOf(c.ID)
			if err != nil {
				return SearchPage{}, err
			}
			m := t.m
			if !t.ok || m.Deleted || t.topic.NoticeOnly {
				continue
			}
			text := m.Shown(m.Body)
			var names []string
			for _, f := range m.Attachments {
				names = append(names, f.Name)
			}
			ok, links := searchFits(text, names, words, q.Filter)
			if !ok {
				continue
			}
			from := m.From
			if m.Dir == "out" {
				from = l.a.Address
			}
			page.Hits = append(page.Hits, SearchHit{Kind: "thread", Thread: t.topic.ID, ThreadName: t.topic.Title, Peer: t.topic.Peer, ID: m.ID, Dir: m.Dir, From: from,
				At: m.At, Text: searchSnippetOf(text, words), Links: links, Files: names})
			continue
		}
		v, conv, err := chatOf(c.Conv)
		if err != nil {
			return SearchPage{}, err
		}
		if v == nil {
			continue
		}
		for _, i := range v.byLID[c.ID] {
			m := v.msgs[i]
			if m.Sub != "" || envelope.TopicMetadata(m.TopicEvent) || envelope.TopicOrganization(m.TopicEvent) || cmp.Or(m.Key, m.Claimed) != c.Key || m.Deleted {
				continue
			}
			text := m.Shown(m.Body)
			var names []string
			for _, f := range m.Attachments {
				names = append(names, f.Name)
			}
			ok, links := searchFits(text, names, words, q.Filter)
			if !ok {
				break
			}
			hit := SearchHit{Kind: "chat", Conv: conv, Topic: v.assigned[m.LID], ID: m.ID, Dir: m.Dir, From: m.From,
				At: time.UnixMilli(m.AtMS), Text: searchSnippetOf(text, words), Links: links, Files: names}
			if m.Via != "" || m.Dir == "out" {
				hit.Dir, hit.From = "out", cmp.Or(m.Via, l.a.Address)
			}
			if hit.Topic != "" {
				if !v.titled {
					v.titled, v.topics = true, map[string]string{}
					topics, err := l.a.ChatTopicsForMessages(conv, v.msgs, v.assigned)
					if err != nil {
						return SearchPage{}, err
					}
					for _, t := range topics {
						v.topics[t.ID] = t.Title
					}
				}
				hit.TopicTitle = v.topics[hit.Topic]
			}
			page.Hits = append(page.Hits, hit)
			break
		}
	}
	return page, nil
}
