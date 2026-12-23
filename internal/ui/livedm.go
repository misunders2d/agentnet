package ui

import (
	"cmp"
	"context"
	"errors"
	"slices"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/misunders2d/agentnet/internal/client"
	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// Human DMs on the page, through the client's conversation API only. A
// person exists only when the person creates it here; people on the server
// are listed with their own claimed name until one is checked (on starting a
// DM); nothing merges people or conversations by name or address.

func personView(p client.PersonInfo) PersonView {
	return PersonView{Picture: p.Picture, PictureURL: pictureURL(p.Picture), Person: p.Person, Label: p.Label, Email: p.Email, Address: p.Address, Fingerprint: p.Fingerprint, State: p.State, Devices: deviceViews(p.Devices)}
}

// dmOverview adds this installation's person, the people and the DMs.
func (l *Live) dmOverview(o *Overview, unread *[]UnreadRow, mutes map[string]bool) error {
	o.Persons = true
	o.Groups = true
	var err error
	if o.GroupInvitations, err = l.GroupInvitations(); err != nil {
		return err
	}
	me, ok, err := l.a.Person()
	if err != nil {
		return err
	}
	if ok {
		v := personView(me)
		v.Published = l.a.PersonPublished()
		o.Person = &v
	}
	known, err := l.a.MessagingPersons()
	if err != nil {
		return err
	}
	byAddress := map[string]bool{l.a.Address: true}
	for _, p := range known {
		o.People = append(o.People, personView(p))
		byAddress[p.Address] = true
	}
	// Someone the server lists with a person record, not checked here yet:
	// shown with the name they claim and their device, without an id.
	listed, err := l.a.ListedPersons()
	if err != nil {
		return err
	}
	for _, p := range listed {
		if !byAddress[p.Address] {
			o.People = append(o.People, PersonView{Label: p.Label, Email: p.Email, Picture: p.Picture, PictureURL: pictureURL(p.Picture), Address: p.Address, State: PersonListed, Devices: deviceViews(p.Devices)})
		}
	}
	if err := l.viewDirty(); err != nil { // before anything of a chat is read
		return err
	}
	convs, err := l.a.MessagingConversations()
	if err != nil {
		return err
	}
	if o.Person != nil {
		o.MyAgents = client.MyAgentsRoomIn(convs, o.Person.Person)
	}
	chats := l.keptChats(convs)
	// The agents each person's device runs in DMs here, from the
	// participations as resolved (the host's person and device).
	links := map[string][]AgentLink{}
	// Resolve each conversation once. People, event labels and the guest count
	// use the same evidence, kept with the chat until a write touches it.
	type participationView struct {
		infos []client.ParticipationInfo
		err   error
	}
	parts := map[string]participationView{}
	participations := func(conv string) ([]client.ParticipationInfo, error) {
		if e := chats[conv]; e != nil && e.partsKept {
			return e.infos, nil
		}
		if view, ok := parts[conv]; ok {
			return view.infos, view.err
		}
		infos, err := l.a.MessagingParticipations(conv)
		parts[conv] = participationView{infos, err}
		if err == nil { // one that could not resolve is asked again
			chat(chats, conv).infos, chat(chats, conv).partsKept = infos, true
		}
		return infos, err
	}
	for _, c := range convs {
		if c.Kind == protocol.ConvKindGroup {
			continue
		}
		infos, err := participations(c.ID)
		if err != nil {
			return err
		}
		for _, info := range infos {
			if info.Host.Person == "" || info.Role == protocol.RoleHuman {
				continue
			}
			ls := links[info.Host.Person]
			i := slices.IndexFunc(ls, func(x AgentLink) bool { return x.Address == info.Host.Address && x.AgentID == info.AgentID })
			if i < 0 {
				ls, i = append(ls, AgentLink{Address: info.Host.Address, AgentID: info.AgentID}), len(ls)
			}
			ls[i].DMs = append(ls[i].DMs, AgentInDM{Conv: c.ID, PID: info.PID, State: info.State})
			links[info.Host.Person] = ls
		}
	}
	for i := range o.People {
		o.People[i].Agents = links[o.People[i].Person]
	}
	if o.Person != nil {
		o.Person.Agents = links[o.Person.Person]
	}
	for _, c := range convs {
		if c.Deleted { // deleted here, nothing later yet (client convclear.go)
			continue
		}
		s := DMSummary{ID: c.ID, Role: c.Role, Peer: personView(c.Peer), Created: time.Unix(c.Created, 0), Mine: c.Creator == l.a.Address}
		e := chat(chats, c.ID)
		if !e.summaryKept {
			if err := l.buildChatSummary(c, e, participations); err != nil {
				return err
			}
		}
		e.applyTo(&s, c)
		if unread != nil {
			*unread = append(*unread, e.unread...)
		}
		*o.UnreadTotal += s.Unread
		if !mutes[c.ID] {
			*o.AlertTotal += s.Unread
		}
		s.Kind, s.Frozen = c.Kind, c.Frozen
		if c.Role == "visitor" {
			views, e := l.guestViews(c.ID)
			if e != nil {
				return e
			}
			if v, ok := hostGuest(views); ok {
				s.Role = "human_guest"
				s.Frozen = guestFrozen(v)
				if v.CanSend {
					s.Frozen = ""
				}
			}
		}
		if c.Kind == protocol.ConvKindGroup {
			s.Title = c.Title
			s.Peer.Label = c.Title
			if s.Members, err = l.groupMembers(c); err != nil {
				return err
			}
		} else {
			s.Members = originalViews(c)
		}
		o.DMs = append(o.DMs, s)
	}
	sort.SliceStable(o.DMs, func(i, j int) bool { return o.DMs[i].LastAt.After(o.DMs[j].LastAt) })
	if !l.viewCachesOff {
		l.chats = chats // a chat gone from the list leaves with it
	}
	return nil
}

// chatEntry is what one chat's list row reads from its messages, kept between
// list builds until a write touches the chat (client viewdirty.go). Nothing in
// it is an authority: it is what the same read would show.
type chatEntry struct {
	partsKept, summaryKept bool
	infos                  []client.ParticipationInfo
	count, unreadCount     int
	held, waiting, guests  int
	title, last, lastID    string
	lastAt                 time.Time
	lastEvent              *LastEvent
	unread                 []UnreadRow
}

func chat(chats map[string]*chatEntry, conv string) *chatEntry {
	e := chats[conv]
	if e == nil {
		e = &chatEntry{}
		chats[conv] = e
	}
	return e
}

func (e *chatEntry) applyTo(s *DMSummary, c client.ConversationInfo) {
	s.Count, s.Unread, s.Held, s.Waiting, s.Guests = e.count, e.unreadCount, e.held, e.waiting, e.guests
	s.Title, s.Last, s.LastID, s.LastEvent = e.title, e.last, e.lastID, e.lastEvent
	s.LastAt = e.lastAt
	if e.count == 0 {
		s.LastAt = time.Unix(c.Created, 0)
	}
}

// viewDirty collects what was written since the last list build. The keys wait
// for keptChats, so a build failing before then loses none of them. Called before
// anything they may mark is read.
func (l *Live) viewDirty() error {
	if l.viewCachesOff {
		return nil
	}
	keys, next, err := l.a.ViewDirtySince(l.viewMark)
	if err != nil {
		return err
	}
	l.viewMark, l.dirtyKeys = next, append(l.dirtyKeys, keys...)
	return nil
}

// keptChats are the list rows still current. A write to a chat not listed may be
// one of a listed chat's earlier conversations (client personcontinuity.go), so
// it, like "*", reads every chat again; that costs only the read.
func (l *Live) keptChats(convs []client.ConversationInfo) map[string]*chatEntry {
	if l.viewCachesOff {
		return map[string]*chatEntry{}
	}
	listed := make(map[string]bool, len(convs))
	for _, c := range convs {
		listed[c.ID] = true
	}
	kept := make(map[string]*chatEntry, len(convs))
	for conv, e := range l.chats {
		if listed[conv] {
			kept[conv] = e
		}
	}
	l.chats = nil // until this build completes: its marks are used now, and it may fail
	dirty := l.dirtyKeys
	l.dirtyKeys = nil
	for _, key := range dirty {
		if key == "h" {
			l.historyDirty = true
		}
		if key == "*" {
			l.historyDirty = true
			clear(kept)
		} else if conv, ok := strings.CutPrefix(key, "c:"); ok {
			if !listed[conv] {
				clear(kept)
			}
			delete(kept, conv)
		}
	}
	return kept
}

// keptMessages is one chat's projected messages as read at one mark: the
// revision (keptRev) and the chat's view_dirty mark. assigned is their topic
// assignments (client ChatTopicAssignments), kept with them because every
// reader of the chat (its view, main topic, topics, list row) needs them and
// they follow only the messages' reply and topic graph, not read state: a read
// mark patched in place keeps them.
type keptMessages struct {
	rev      uint64
	seq      int64
	msgs     []client.ConvMessage
	assigned map[string]string
	used     uint64 // when it was last read (Live.msgsUsed)
}

// keptChats bounds the kept projections to the open chat and the chats read
// most recently: TDLib unloads the messages of chats not opened lately
// (MessagesManager.cpp:8946 at 03220f6b), and a list row's summary is kept
// apart (chatEntry), so a chat read again is only one that changed.
const keptChats = 16

// keptRev is the revision a kept chat is read at besides its view_dirty mark.
// When every table names its scope (client ViewKeysScoped), a store write moves
// only the marks of what it touched, so the unscoped revision (a change no
// store write names) is enough: another chat's traffic then leaves this one
// kept. Otherwise any write may be one no mark names: the content revision.
// The step that scopes them is appended, never undone, and may be by another
// process while this one runs, so a scoped revision sorts after every
// unscoped one: what was kept before it is then replaced, never preferred.
func (l *Live) keptRev(v client.ViewChange) uint64 {
	if l.a.ViewKeysScoped() {
		return 1<<63 | v.Unscoped
	}
	return v.Content
}

// markRead marks the open chat's messages read and, when nothing else moved
// it meanwhile, applies the read state to its kept projection rather than
// projecting it again: Telegram changes the dialog's read fields for a read
// and sends updateChatReadInbox, never rebuilding history (TDLib at 03220f6:
// read_history_inbox, MessagesManager.cpp:9618; set_dialog_last_read_inbox_message_id,
// :9981; send_update_chat_read_inbox, :27660; td_api.tl:11430).
func (l *Live) markRead(x Action) error {
	l.msgsMu.Lock()
	conv := l.lastOpen
	kept, ok := l.msgs[conv]
	l.msgsMu.Unlock()
	if ok && len(x.IDs) > 0 {
		want := map[string]bool{}
		for _, id := range x.IDs {
			want[id] = true
		}
		for _, m := range kept.msgs {
			delete(want, m.ID)
		}
		ok = len(want) == 0 // every message marked is the open chat's
	}
	if !ok {
		return refused(l.a.MarkReadWithAttention(x.IDs, x.Attention))
	}
	span, err := l.a.MarkReadWatching(x.IDs, x.Attention, conv)
	if err != nil {
		return refused(err)
	}
	v, _ := l.a.ViewChanges()
	if !span.OK || kept.seq != span.Before || kept.rev != l.keptRev(v) {
		return nil // something else moved it: the next read projects it again
	}
	msgs := slices.Clone(kept.msgs)
	if l.a.RereadRead(msgs, x.IDs) != nil {
		return nil
	}
	l.msgsMu.Lock()
	if cur := l.msgs[conv]; cur.rev == kept.rev && cur.seq == kept.seq {
		l.msgs[conv] = keptMessages{kept.rev, span.After, msgs, kept.assigned, cur.used}
	}
	l.msgsMu.Unlock()
	return nil
}

func refused(err error) error {
	if err != nil {
		return Refuse(sentence(err))
	}
	return nil
}

// chatMessages is a chat's projected messages, read once per mark and shared
// by its open view and its list row: opening a chat, marking it read and the
// list after that write then read the chat once, not three times (TDLib keeps
// each chat's messages in memory and the list row reads its kept last message,
// MessagesManager.cpp Dialog::store at 03220f6b). The chat's view_dirty mark
// moves with any write its keys name, a write no process told of included;
// the content revision moves with any write or wake, so another chat's write
// reads this one again too: a page told the change's keys (GET /events
// "scope") does not ask for it then. What no write marks
// (a host's connection, the clock) is settled again on every read (client
// Resettled); files on disk and running fetches, on the rows a page serves
// (client FilesNow). fresh reads afresh, keeping nothing (overviewOracle's
// comparison). scope is the chat's keys, for the page to match change events.
func (l *Live) chatMessages(conv string, fresh bool) (msgs []client.ConvMessage, assigned map[string]string, scope []string, err error) {
	v, _ := l.a.ViewChanges() // before reading: a write meanwhile moves it past this
	rev := l.keptRev(v)
	scope, seq, err := l.a.ChatViewMark(conv)
	if err != nil {
		return nil, nil, nil, err
	}
	if fresh {
		msgs, err := l.a.MessagingConversationMessages(conv)
		if err != nil {
			return nil, nil, nil, err
		}
		return msgs, client.ChatTopicAssignments(msgs), scope, nil
	}
	kept, err := l.keptChat(chatMark{conv, rev, seq})
	if err != nil {
		return nil, nil, nil, err
	}
	return l.a.Resettled(kept.msgs), kept.assigned, scope, nil
}

type chatMark struct {
	conv string
	rev  uint64
	seq  int64
}

// The overview and open chat often miss together on the same push. Join
// only that exact read. A newer mark or another chat never waits for it.
func (l *Live) keptChat(key chatMark) (keptMessages, error) {
	l.msgsMu.Lock()
	if kept, ok := l.msgs[key.conv]; ok && kept.rev == key.rev && kept.seq == key.seq {
		l.msgsUsed++
		kept.used = l.msgsUsed
		l.msgs[key.conv] = kept
		l.msgsMu.Unlock()
		return kept, nil
	}
	read := l.projecting[key]
	if read == nil {
		if l.projecting == nil {
			l.projecting = make(map[chatMark]func() (keptMessages, error))
		}
		read = sync.OnceValues(func() (keptMessages, error) { return l.projectChat(key) })
		l.projecting[key] = read
	}
	l.msgsMu.Unlock()
	return read()
}

func (l *Live) projectChat(key chatMark) (keptMessages, error) {
	defer func() {
		l.msgsMu.Lock()
		delete(l.projecting, key)
		l.msgsMu.Unlock()
	}()
	conv := key.conv
	if dmProjected != nil {
		dmProjected(conv)
	}
	msgs, err := l.a.MessagingConversationMessages(conv)
	if err != nil {
		return keptMessages{}, err
	}
	kept := keptMessages{rev: key.rev, seq: key.seq, msgs: msgs, assigned: client.ChatTopicAssignments(msgs)}
	l.msgsMu.Lock()
	defer l.msgsMu.Unlock()
	for k, v := range l.msgs {
		if v.rev < key.rev {
			delete(l.msgs, k)
		}
	}
	if l.msgs == nil {
		l.msgs = map[string]keptMessages{}
	}
	if old := l.msgs[conv]; old.rev < key.rev || old.rev == key.rev && old.seq <= key.seq {
		l.msgsUsed++
		kept.used = l.msgsUsed
		l.msgs[conv] = kept
	}
	l.evictKept(conv)
	return kept, nil
}

// evictKept drops the least recently read projections past keptChats,
// never conv's nor the open chat's; l.msgsMu is held.
func (l *Live) evictKept(conv string) {
	for len(l.msgs) > keptChats {
		oldest := ""
		for k, v := range l.msgs {
			if k != conv && k != l.lastOpen && (oldest == "" || v.used < l.msgs[oldest].used) {
				oldest = k
			}
		}
		delete(l.msgs, oldest)
	}
}

// buildChatSummary reads one chat's messages for its list row.
func (l *Live) buildChatSummary(c client.ConversationInfo, e *chatEntry, participations func(string) ([]client.ParticipationInfo, error)) error {
	if overviewChatBuilt != nil && !l.viewCachesOff {
		overviewChatBuilt(c.ID)
	}
	msgs, kept, _, err := l.chatMessages(c.ID, l.viewCachesOff)
	if err != nil {
		return err
	}
	var assigned, titles map[string]string
	var titleErr error
	projectTitles := func() error {
		if assigned != nil {
			return titleErr
		}
		assigned = kept // complete graph, including read ancestors
		topics, err := l.a.ChatTopicsForMessages(c.ID, msgs, assigned)
		titleErr = err
		if err != nil {
			return err
		}
		titles = make(map[string]string, len(topics))
		for _, topic := range topics {
			titles[topic.ID] = topic.Title
		}
		return nil
	}
	infos, partsErr := participations(c.ID)
	people := l.conversationPeopleForParticipations(c, infos)
	shown := shownRows(msgs, people) // its rows as the conversation shows them (DM)
	// The core projects personal attention over canonical admitted rows,
	// including deliberately marked sent turns.
	e.count, e.unreadCount, e.held, e.waiting, e.guests = len(shown), 0, 0, 0, 0
	e.title, e.last, e.lastID, e.lastEvent, e.lastAt, e.unread = "", "", "", nil, time.Time{}, nil
	for _, m := range shown {
		if m.Unread {
			e.unreadCount++
		}
	}
	if e.unreadCount > 0 {
		if err := projectTitles(); err != nil {
			return err
		}
		appendChatUnread(&e.unread, c.ID, shown, assigned, titles)
	}
	// Who is present to help: a conversation whose participations
	// cannot be resolved here now (a group's pending context) counts none.
	if partsErr == nil {
		for _, info := range infos {
			if info.State == client.PartActive {
				e.guests++
			}
		}
	}
	for _, m := range msgs {
		switch {
		case m.Dir == "in" && m.State == "conv_held":
			e.held++
		// Match the message's delivery tick: one lagging device copy
		// must not turn delivery to that person back into an unsent turn.
		case m.Dir == "out" && cmp.Or(m.Delivery, m.State) == "waiting":
			e.waiting++
		}
	}
	if len(shown) > 0 {
		line := func(m client.ConvMessage) string { // a participation record in words, not its body
			if m.Deleted {
				return "Message deleted"
			}
			if m.Edited {
				if m.Text == "" && len(m.Attachments) > 0 {
					var names []string
					for _, f := range m.Attachments {
						names = append(names, client.SafeName(f.Name))
					}
					return "📎 " + strings.Join(names, ", ")
				}
				return client.BodyPreview(m.Text)
			}
			if m.Sub == envelope.SubEvent {
				return eventText(m.Body, people)
			}
			if envelope.TopicOrganization(m.TopicEvent) {
				if m.Topic != "" {
					if err := projectTitles(); err != nil {
						return client.TopicOrganizationNotice(m.Topic, "")
					}
				}
				return client.TopicOrganizationNotice(m.Topic, titles[m.Topic])
			}
			if m.Body == "" && len(m.Attachments) > 0 { // files only: their names
				var names []string
				for _, f := range m.Attachments {
					names = append(names, client.SafeName(f.Name))
				}
				return "📎 " + strings.Join(names, ", ")
			}
			return client.BodyPreview(m.Body)
		}
		last := shown[len(shown)-1]
		e.title, e.last, e.lastEvent = line(shown[0]), line(last), lastEvent(last, people)
		e.lastID, e.lastAt = previewMessageID(shown, last), time.Unix(client.ChatActivity(shown), 0)
	}
	e.summaryKept = partsErr == nil && !l.viewCachesOff
	return nil
}

func appendChatUnread(unread *[]UnreadRow, conv string, msgs []client.ConvMessage, assigned, titles map[string]string) {
	for _, m := range msgs {
		if !m.Unread {
			continue
		}
		text := m.Body
		if m.Edited {
			text = m.Text
		}
		preview := client.BodyPreview(text)
		if text == "" && len(m.Attachments) > 0 {
			names := make([]string, 0, len(m.Attachments))
			for _, f := range m.Attachments {
				names = append(names, client.SafeName(f.Name))
			}
			preview = firstLine("📎 " + strings.Join(names, ", "))
		}
		row := UnreadRow{Kind: "chat", Conv: conv, Topic: assigned[m.LID], TopicTitle: titles[assigned[m.LID]], ID: m.ID, LID: m.LID, Author: cmp.Or(m.Key, m.Claimed), Dir: m.Dir, At: time.UnixMilli(m.AtMS), Label: firstLine(m.From), Preview: preview, ready: true}
		row.Key = unreadKey(row)
		*unread = append(*unread, row)
	}
}

// Prefer the stable logical reference only when it identifies this exact row.
// Different authors may deliberately use the same logical ID.
func previewMessageID(shown []client.ConvMessage, last client.ConvMessage) string {
	if last.LID != "" {
		for _, other := range shown {
			if other.ID != last.ID && (other.LID == last.LID || other.ID == last.LID) {
				return last.ID
			}
		}
		return last.LID
	}
	return last.ID
}

// shownRows are a conversation's messages as its timeline shows them: a
// participation record gets its own row only as dmPeople.eventShown says
// (one row per signed record, a held invitation standing for its own
// public scope), every turn its row. The chat list's lines and count are
// the timeline's. The result is read-only and can share msgs when all rows show.
func shownRows(msgs []client.ConvMessage, people dmPeople) []client.ConvMessage {
	var seen map[string]bool
	first := len(msgs)
	for i := range msgs { // a held invitation stands for its own public scope
		m := &msgs[i]
		if m.Sub != envelope.SubEvent {
			continue
		}
		if seen == nil {
			seen = map[string]bool{}
			first = i
		}
		if ev, err := protocol.ParseParticipationEvent([]byte(m.Body)); err == nil && ev.Type == protocol.EventInvite {
			seen["invite/"+ev.PID] = true
		}
	}
	if seen == nil {
		return msgs
	}
	out := make([]client.ConvMessage, first, len(msgs))
	copy(out, msgs[:first])
	for _, m := range msgs[first:] {
		if m.Sub == envelope.SubEvent && !people.eventShown(m, seen) {
			continue
		}
		out = append(out, m)
	}
	return out
}

// linkReplies points each shown reply at the message it replies to as this
// device shows it. A reply names the copy its author's device holds: an
// agent's answer names its executor's copy of the request, which this
// device shows under another copy's id when it sent the request, or under
// its logical id (an external request's executor copy has the logical id
// as its id). A reply naming any copy or the logical id of a message here
// names that message's id; anything else stays as sent. A logical id is
// unique per sender key only: one that two keys used here names no one
// message, so a reply naming it stays as sent.
func linkReplies(msgs []client.ConvMessage, out []DMMessage) {
	if !slices.ContainsFunc(out, func(m DMMessage) bool { return m.ReplyTo != "" || m.Quote != "" }) {
		return
	}
	keyOf, twice := map[string]string{}, map[string]bool{} // logical id → the key that sent it; ones two keys used
	for _, m := range msgs {
		key := cmp.Or(m.Key, m.Claimed)
		if k, ok := keyOf[m.LID]; ok && k != key {
			twice[m.LID] = true
		}
		keyOf[m.LID] = key
	}
	shown := map[string]string{}
	for _, m := range msgs {
		if m.LID != "" && !twice[m.LID] {
			shown[m.LID] = m.ID
		}
		for _, c := range m.Copies {
			shown[c.ID] = m.ID
		}
	}
	for _, m := range msgs { // an exact id is always its own message
		shown[m.ID] = m.ID
	}
	for i := range out {
		if out[i].QueuedSend != nil {
			continue // the local draft retains its exact references
		}
		if id, ok := shown[out[i].ReplyTo]; ok {
			out[i].ReplyTo = id
		}
		if id, ok := shown[out[i].Quote]; ok {
			out[i].Quote = id
		}
	}
}

func firstLine(s string) string {
	s, _, _ = strings.Cut(s, "\n")
	if r := []rune(s); len(r) > 120 {
		s = string(r[:119]) + "…"
	}
	return s
}

// CreatePerson implements Persons.
func (l *Live) CreatePerson(label string) (PersonView, string, error) {
	label = strings.TrimSpace(label)
	if label == "" {
		return PersonView{}, "", Refuse("Write the name you want others to see.")
	}
	ctx, cancel := context.WithTimeout(context.Background(), l.timeout)
	defer cancel()
	p, err := l.a.CreatePerson(ctx, label)
	note := "Your person is set up: others can start a DM with you."
	if errors.Is(err, client.ErrNotPublished) {
		note = "Your person is set up here, but your server does not hold it yet: it is sent the next time this computer connects."
	} else if err != nil {
		return PersonView{}, "", Refuse(sentence(err))
	}
	l.a.NoteChange()
	v := personView(p)
	v.Published = l.a.PersonPublished()
	return v, note, nil
}

// NewDM implements Persons.
func (l *Live) NewDM(address string) (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), l.timeout)
	defer cancel()
	id, err := l.a.CreateDM(ctx, strings.TrimSpace(address))
	if err != nil {
		return "", Refuse(sentence(err))
	}
	l.a.NoteChange()
	return id, nil
}

// RequestOlderHistory implements OlderHistoryPages.
func (l *Live) RequestOlderHistory(id string) (string, error) {
	resolved, err := l.a.ContinuityConversation(id)
	if err != nil {
		return "", err
	}
	older, err := l.a.RequestOlderHistory(resolved)
	if err != nil {
		return "", err
	}
	return older.State, nil
}

// DM implements Persons.
func (l *Live) DM(id string) (DMThread, error) { return l.DMPage(id, DMPage{GroupRefs: true}) }

// DMPage implements DMPager: one projection of the chat, its rows built only
// for the page asked.
func (l *Live) DMPage(id string, page DMPage) (DMThread, error) {
	rev, _ := l.a.ViewChanges()
	mark, _ := l.a.ViewMark()
	t, err := l.dmPage(id, page, false)
	if err == nil {
		l.msgsMu.Lock()
		l.lastOpen = t.ID
		l.msgsMu.Unlock()
	}
	if dmChecked != nil && err == nil {
		dmChecked(l, id, page, t, mark, rev)
	}
	return t, err
}

func (l *Live) dmPage(id string, page DMPage, fresh bool) (DMThread, error) {
	if resolved, err := l.a.ContinuityConversation(id); err != nil {
		return DMThread{}, err
	} else {
		id = resolved
	}
	c, found, err := l.a.MessagingConversation(id) // this chat only, not the whole list
	if err != nil {
		return DMThread{}, err
	}
	if found {
		// Before the messages: a send stored between the two reads is then seen
		// twice and shown once, where the other order would lose it from this view.
		queued, err := l.a.QueuedSends(id)
		if err != nil {
			return DMThread{}, err
		}
		msgs, assigned, scope, err := l.chatMessages(id, fresh)
		if err != nil {
			return DMThread{}, err
		}
		t := DMThread{ID: id, Role: c.Role, Peer: personView(c.Peer), Created: time.Unix(c.Created, 0), Mine: c.Creator == l.a.Address,
			Messages: []DMMessage{}}
		if l.a.ViewKeysScoped() {
			t.Scope = scope
		}
		t.Kind, t.Title, t.Frozen = c.Kind, c.Title, c.Frozen
		if c.Kind == protocol.ConvKindGroup {
			t.Peer.Label = c.Title
			if t.Members, err = l.groupMembers(c); err != nil {
				return DMThread{}, err
			}
			if c.Role == "member" {
				if t.NoAdmin, err = l.a.GroupAdminsGone(id); err != nil {
					return DMThread{}, err
				}
				me, ok, e := l.a.Person()
				if e != nil {
					return DMThread{}, e
				}
				if ok && me.State == "self" && slices.ContainsFunc(me.Devices, func(d client.DeviceInfo) bool {
					return d.This && d.Human
				}) {
					resources, e := l.a.ConversationResources(id)
					if e != nil {
						return DMThread{}, e
					}
					t.Resources = &resources
				}
			}
		} else {
			t.Members = originalViews(c)
		}
		main, err := l.a.ChatMainTopicForMessages(id, msgs, assigned)
		if err != nil {
			return t, err
		}
		if main != nil {
			summary := threadSummary(*main, false)
			t.MainTopic = &summary
		}
		topics, err := l.a.ChatTopicsForMessages(id, msgs, assigned)
		if err != nil {
			return DMThread{}, err
		}
		for _, topic := range topics {
			t.Topics = append(t.Topics, threadSummary(topic, false))
		}
		var groupRefs []protocol.GroupHistoryRef
		if page.GroupRefs && c.Kind == protocol.ConvKindGroup && c.Role == "member" && c.Frozen == "" {
			ctx, cancel := context.WithTimeout(context.Background(), l.timeout)
			groupRefs, err = l.a.SelectGroupHistory(ctx, id, client.GroupHistorySelection{Last: 64})
			cancel()
			if err != nil {
				return DMThread{}, err
			}
		}
		if c.Peer.State == PersonConflict {
			t.Frozen = c.Peer.Address + " published a different person record than the one kept here, so this conversation is frozen: nothing more is sent in it."
		}
		// These projections describe the same GET. Reuse its selected chat,
		// fresh participations and messages; actions still resolve authority.
		infos, err := l.a.MessagingParticipations(id)
		if err != nil {
			return DMThread{}, err
		}
		people := l.conversationPeopleForParticipations(c, infos)
		eventTopics := scopedEventTopics(infos, topics, queued)
		words := l.a.PeerWords() // sentences name a person and device, never the address
		t.Guests = guestViewsFor(infos, guestMemberOf(c), guestEndsForMessages(msgs, infos))
		for _, guest := range t.Guests {
			t.AudiencePending = t.AudiencePending || guest.AudiencePending
		}
		if c.Role == "visitor" {
			t.Frozen = "Invited agent context only: this host cannot send ordinary room messages."
			if guest, ok := hostGuest(t.Guests); ok {
				t.Role = "human_guest"
				t.Frozen = guestFrozen(guest)
				if guest.CanSend {
					t.Frozen = ""
				}
			}
		}
		known, err := l.a.KnownPersons()
		if err != nil {
			return DMThread{}, err
		}
		labels := map[string]string{}
		for _, p := range known {
			labels[p.Person] = p.Label
		}
		confirmable := l.a.ProposalConfirmer()
		shown := shownRows(msgs, people)
		// Messages waiting to go take their place before the page is cut: a
		// page holds at most its limit, and a waiting one anchors a page too.
		order := pageOrder(shown, queued)
		anchor, unread := -1, -1
		for i, o := range order {
			if o.row < 0 {
				if page.From != "" && queued[o.queued].ID == page.From {
					anchor = i
				}
				continue
			}
			m := shown[o.row]
			if page.From != "" && (m.ID == page.From || m.LID == page.From) {
				anchor = i
			}
			if unread < 0 && m.Unread {
				unread = i
			}
		}
		if page.From != "" && anchor < 0 {
			return DMThread{}, NotFound("no message with that id in this chat")
		}
		start, end := pageBounds(len(order), anchor, unread, page)
		t.Older, t.Newer = start > 0, end < len(order)
		t.Messages = make([]DMMessage, 0, end-start)
		for _, o := range order[start:end] {
			if o.row < 0 {
				t.Messages = append(t.Messages, queuedMessage(queued[o.queued], l.a.Address))
				continue
			}
			m := shown[o.row]
			if len(m.Attachments) != 0 {
				m.Attachments = l.a.FilesNow(m)
			}
			dm := DMMessage{SendGroup: m.SendGroup, SendGroupAuthor: cmp.Or(m.Key, m.Claimed), Status: m.Status(), Topic: assigned[m.LID], TopicEvent: m.TopicEvent, ID: m.ID, LID: m.LID, AgentID: m.AgentID, Target: m.Target, Dir: m.Dir, From: m.From, Kind: m.Kind, Body: m.Body, ReplyTo: m.ReplyTo, Quote: m.Quote, SentAt: shownSent(time.Unix(m.Sent, 0), time.Unix(m.At, 0)), Delivery: m.Delivery,
				Origin: m.Origin, State: m.State, StateText: DMStateText(m.Dir, m.Kind, m.State, words(laggingCopy(m, c.Peer.Address)), m.Detail),
				Detail: m.Detail, SendStopped: m.SendStopped, DeliveryUncertain: m.DeliveryUncertain, JobDetail: m.JobDetail, At: time.Unix(m.At, 0), Unread: m.Unread, Attention: m.Attention, Replica: m.Replica, OtherDM: m.OtherDM, PID: m.PID, Attachments: fileViews(m.Attachments), Via: m.Via, Copies: copyViews(m.Copies), SyncedFrom: syncedFrom(m), Controls: m.Controls, Exec: m.Exec}
			if envelope.TopicOrganization(m.TopicEvent) {
				title := ""
				for _, topic := range topics {
					if topic.ID == m.Topic {
						title = topic.Title
						break
					}
				}
				dm.Body = client.TopicOrganizationNotice(m.Topic, title)
			}
			if m.Kind == envelope.KindQuestion || m.Kind == envelope.KindTask || m.Exec != nil {
				dm.Continuation, err = l.a.ContinuationFor(m.ID, m.Key, m.Exec)
				if err != nil {
					return DMThread{}, err
				}
				dm.Stop, err = l.a.StopFor(m.ID, m.Key, m.Exec)
				if err != nil {
					return DMThread{}, err
				}
			}
			if m.SendStopped && m.State == "not_delivered" {
				dm.StateText = "Not sent; local sending stopped."
				if m.DeliveryUncertain {
					dm.StateText = "Delivery unconfirmed; local retries stopped. Cancellation cannot be confirmed."
				}
			}

			for i := range dm.Copies {
				if dm.Copies[i].Own {
					dm.Copies[i].Person = "You"
				} else if label := labels[dm.Copies[i].Person]; label != "" {
					dm.Copies[i].Person = label
				} else {
					dm.Copies[i].Person = "Someone"
				}
			}

			if m.Human != nil && m.Human.AgentAuthor() {
				dm.AgentAuthorPID = m.Human.AuthorPID
			}
			dm.ExcerptPID, dm.ClaimedKey, dm.VerifiedAgent = m.ExcerptPID, m.Claimed, m.VerifiedAgent
			if c.Kind == protocol.ConvKindGroup {
				key := m.Key
				if key == "" {
					key = m.Claimed
				}
				for _, ref := range groupRefs {
					if ref.LID == m.LID && ref.Author == key {
						r := ref
						dm.GroupRef = &r
						break
					}
				}
			}
			if m.Target != nil {
				dm.To = m.Target.Address
			}
			// A request to this device's agent: its job state is the row's
			// (received), or the local job's (this person asking their own agent).
			switch {
			case m.PID != "" && m.Dir == "in" && m.Target != nil && m.Target.Address == l.a.Address && !m.Replica:
				dm.Actions, dm.JobDetail = l.agentRequestActions(id, m.ID, m.Kind, m.State, m.JobDetail, m.From == l.a.Address && m.Human != nil && m.Human.AgentAuthor())
			case m.PID != "" && m.Dir == "out" && m.Job != "":
				dm.Actions, dm.JobDetail = l.agentRequestActions(id, m.ID, m.Kind, m.Job, m.JobDetail, m.From == l.a.Address && m.Human != nil && m.Human.AgentAuthor())
				// This device executes its own request. Its local job is the
				// execution state; the outgoing row still keeps transport state.
				dm.Exec = &client.ExecView{State: m.Job, Host: l.a.Address, Attempt: m.JobAttempt}
				if text := DMStateText("in", m.Kind, m.Job, words(c.Peer.Address), m.JobDetail); text != "" {
					dm.StateText = "Your agent: " + strings.ToLower(text[:1]) + text[1:]
				}
			}
			if slices.Contains(dm.Actions, DoCancel) {
				dm.LocalDetail = l.a.LocalRunDetail(m.ID)
			}
			if m.Kind == KindAnswer && m.Status() == envelope.StatusProposal && confirmable(m.ID) {
				dm.Actions = []string{DoIt}
			}
			if m.Kind == KindTask {
				dm.Proposal, _ = l.a.ProposalOf(m.ID)
			}
			if m.Sub == "continuity" {
				dm.Event, dm.Body, dm.StateText = m.Body, "", ""
				dm.Can = nil
			}
			if m.Sub == envelope.SubEvent {
				dm.Event, dm.Body, dm.StateText = eventText(m.Body, people), "", ""
				dm.EventType, _, dm.EventBy = eventFields(m.Body, people)
				if dm.Topic == "" {
					dm.Topic = eventTopics[m.PID]
				}
			}
			if dm.Continuation != nil {
				dm.Actions = append(dm.Actions, DoContinue)
			}
			t.Messages = append(t.Messages, dm)
		}
		linkReplies(msgs, t.Messages)
		t.Agents = l.agentViews(infos, people, msgs)
		older, err := l.a.OlderHistory(id)
		if err != nil {
			return DMThread{}, err
		}
		t.HistoryOlder = older.State
		return t, nil
	}
	return DMThread{}, NotFound("no conversation with that id")
}

// SendDM implements Persons: a message in the conversation, never in the
// older format and never a question or task.
func (l *Live) SendDM(d DMDraft) (Sent, error) {
	body := strings.TrimSpace(d.Body)
	if envelope.Blank(body) && len(d.Files) == 0 {
		return Sent{}, Refuse("Write a message or add a file first.")
	}
	receiver, err := l.selectedReplyReceiver(d.ReplyReceiver)
	if err != nil {
		return Sent{}, err
	}
	files, cleanup, err := l.takeStaged(d.Files)
	if err != nil {
		return Sent{}, err
	}
	defer cleanup() // SendConv encrypted them into the spool, or refused: either way the staged copies go
	files, discard := l.withYouTubePreview(files, d.PreviewFile)
	defer discard()
	receiveAsMe := receiver != nil && receiver.Kind == "human" && receiver.Host == nil
	if receiver == nil || receiveAsMe {
		if sent, done, e := l.queueDM(d, body, files, receiveAsMe); done {
			return sent, e
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), l.timeout)
	defer cancel()
	ctx = client.WithQueuedSend(ctx, d.ID)
	res, err := l.a.SendConv(ctx, d.Conv, client.ConvOutgoing{Topic: d.Topic, Kind: envelope.KindMessage, Body: body, ReplyTo: d.ReplyTo, Quote: d.Quote, Origin: envelope.OriginUI, Files: files, ReplyReceiver: receiver, PID: d.PID})
	if err != nil {
		return Sent{}, Refuse(sentence(err))
	}
	return Sent{LID: res.LID, ID: res.ID, State: res.State, Detail: res.Detail}, nil
}

// queueDM accepts an ordinary message durably before anything can make it wait
// (client.QueueSend); a message that opens a topic is queued too. done is
// false when this device cannot accept it that way (a reply it cannot resolve
// here, a recovered person's chat not created yet, no author here): the
// ordinary sender then decides, and its refusal stays authoritative. Each such
// case is logged, so a send that waits on the network is never silent.
func (l *Live) queueDM(d DMDraft, body string, files []client.OutgoingFile, receiveAsMe bool) (Sent, bool, error) {
	id := d.ID
	if id == "" {
		id = protocol.NewID()
	}
	res, err := l.a.QueueSend(client.ScheduledSendInput{ID: id, Conv: d.Conv, Topic: d.Topic, Body: body, ReplyTo: d.ReplyTo, Quote: d.Quote, Files: files, ReceiveAsMe: receiveAsMe}, d.PID, l.sendWait)
	if errors.Is(err, client.ErrQueuedSendDiscarded) || errors.Is(err, client.ErrScheduledIDConflict) {
		return Sent{}, true, Refuse(sentence(err))
	}
	if err != nil {
		l.a.Logf("send %s not queued, sending directly: %v", id, err)
		return Sent{}, false, nil
	}
	if res.Sent != nil {
		return Sent{LID: res.Sent.LID, ID: res.Sent.ID, State: res.Sent.State, Detail: res.Sent.Detail}, true, nil
	}
	if res.Row.State == client.ScheduledNeedsReview {
		// A refused message keeps its place with its words, Retry and Discard, as
		// a later failure does (TDLib fail_send_message): its text is safe if this
		// answer is lost, which handing it back to the composer could not promise.
		return Sent{LID: id, ID: id, State: "failed", Detail: res.Row.Detail}, true, nil
	}
	return Sent{LID: id, ID: id, State: "queued", Detail: res.Row.Detail}, true, nil
}

// queuedMessage shows messages accepted here and not yet stored for sending
// in their place in the chat, so a reload or restart keeps them in view. A
// yet-unsent message keeps the position it took when accepted, and a failed
// one keeps it too (TDLib, MessagesManager.cpp at 4c6377aa: fail_send_message).
func queuedMessage(s client.ScheduledSend, self string) DMMessage {
	m := DMMessage{ID: s.ID, LID: s.ID, Dir: "out", From: self, Kind: KindMessage, Body: s.Body, ReplyTo: s.ReplyTo, Quote: s.Quote,
		Origin: envelope.OriginUI, Topic: s.Topic, PID: s.Audience.AuthorPID, At: s.Created, State: "queued", StateText: "Sending…", Detail: s.Detail,
		QueuedSend: &QueuedSendView{State: s.State, Rev: s.Rev, Diagnostic: s.Diagnostic}}
	if s.Ask != nil { // a kept ask shows as the request it is, to its agent
		m.Kind, m.PID = s.Ask.Kind, s.Ask.PID
	} else {
		// A yet-unsent message is edited and deleted in place: the queue
		// row changes (EditQueuedSend, DeleteQueuedSend), or, once stored
		// meanwhile, the sent message does (Revise, Retract).
		m.Can = []string{client.CanEdit, client.CanDelete}
	}
	if s.State == client.ScheduledNeedsReview {
		m.State, m.StateText = "failed", s.Detail
	}
	for i, f := range s.Files {
		m.Attachments = append(m.Attachments, FileView{Index: i, Name: f.Name, Size: f.Size})
	}
	return m
}

// pageSlot is one row of a chat page: shown[row], or queued[queued] when row
// is negative.
type pageSlot struct{ row, queued int }

// pageOrder places waiting messages once, before pagination. The same
// slots drive both the page bounds and the rows the reader sees.
func pageOrder(shown []client.ConvMessage, queued []client.ScheduledSend) []pageSlot {
	order := make([]pageSlot, len(shown), len(shown)+len(queued))
	for i := range shown {
		order[i] = pageSlot{i, -1}
	}
	if len(queued) == 0 {
		return order
	}
	// Shown second, then the order things happened here, as sortChatDisplay.
	at := make([][2]int64, len(shown), cap(order))
	sent := make(map[string]bool)
	for i := range shown {
		m := &shown[i]
		if m.Dir == "out" {
			sent[m.LID] = true
		}
		at[i] = [2]int64{m.DisplaySecond(), m.AtMS}
	}
	for q, s := range queued {
		if sent[s.ID] {
			continue
		}
		sent[s.ID] = true
		i, created := len(order), [2]int64{s.Created.Unix(), s.Created.UnixMilli()}
		for i > 0 && slices.Compare(at[i-1][:], created[:]) > 0 {
			i--
		}
		order, at = slices.Insert(order, i, pageSlot{-1, q}), slices.Insert(at, i, created)
	}
	return order
}

// refreshDM is Refresh for a DM or group (ok false when id is not one): once
// per open, ask the Hub about copies it still holds, and, for a DM, about the
// person's device.
func (l *Live) refreshDM(id string) (Presence, bool, error) {
	c, found, err := l.a.MessagingConversation(id)
	if err != nil || !found {
		return Presence{}, found, err
	}
	// A message shows its least advanced copy's state, so every copy still
	// held is asked about, not only the first one (often the other person's,
	// long delivered, while a copy to one of this person's own devices stays
	// shown as held forever). The push stream carries receipts the Hub sends;
	// these asks cover copies it holds for a device that has not answered.
	held, err := l.a.HeldCopies(id, 20)
	if err != nil {
		return Presence{}, true, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), l.timeout)
	defer cancel()
	var asked sync.WaitGroup
	for _, copy := range held {
		asked.Go(func() { l.a.Status(ctx, copy, 0) }) // stores a changed state; the change is pushed to the page
	}
	if c.Kind == protocol.ConvKindGroup {
		asked.Wait()
		return Presence{}, true, nil
	}
	p := l.presence(ctx, c.Peer.Address)
	asked.Wait()
	return p, true, nil
}

// scopedEventTopics places a topic-scoped participation's records (invited,
// joined, left) in that topic, as Slack shows "joined" in the channel joined:
// Main flow keeps only whole-chat and Main participations' records. A topic
// this chat does not list keeps its records in Main flow, never hidden. A topic
// whose opening message still waits to be sent (offline is normal) is known:
// its message already shows in it, so its agents' records join it there.
func scopedEventTopics(infos []client.ParticipationInfo, topics []client.ThreadSummary, queued []client.ScheduledSend) map[string]string {
	known := make(map[string]bool, len(topics)+len(queued))
	for _, topic := range topics {
		known[topic.ID] = true
	}
	for _, s := range queued {
		if s.Topic != "" {
			known[s.Topic] = true
		}
	}
	out := map[string]string{}
	for _, info := range infos {
		if info.Topic != nil && *info.Topic != "" && known[*info.Topic] {
			out[info.PID] = *info.Topic
		}
	}
	return out
}
