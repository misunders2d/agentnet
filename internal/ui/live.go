package ui

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

	"github.com/misunders2d/agentnet/internal/client"
	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// Live is the Provider over this installation's real data. Every action
// goes through the client's existing operation for it, with the same rules
// as the CLI: nothing here grants, approves or runs anything on its own.
type Live struct {
	sendWait       time.Duration // how long SendDM stays to hear a first attempt (0: answers once stored); the message does not depend on it
	a              *client.Agent
	assistantSetup AssistantSetupFunc
	// timeout bounds each network request an action makes.
	timeout        time.Duration
	staged         staged          // files the page handed over, not sent yet
	followups      followupFlights // follow-up sends still being admitted, by send ID
	followupTaken  func()          // tests: runs after a follow-up took its staged files
	app            bool            // served by the AgentNet app (SetApp)
	overviewMu     sync.Mutex
	overviews      map[bool]cachedOverview
	chats          map[string]*chatEntry  // each chat's list row (overviewMu; livedm.go)
	viewMark       int64                  // writes up to here are reflected in chats (overviewMu)
	dirtyKeys      []string               // read since viewMark moved, not yet applied to chats
	unreadChats    map[string][]UnreadRow // each chat's unread rows (unreadMu)
	unreadChatMark int64                  // view_dirty read so far for unreadChats (unreadMu)
	viewCachesOff  bool                   // the fresh build overviewOracle compares with (overviewMu)
	historyJobs    []client.HistoryJob    // (overviewMu; liveidentity.go)
	historyAt      time.Time
	historyCost    time.Duration
	historyKept    bool
	historyDirty   bool
	historyWake    atomic.Bool
	msgsMu         sync.Mutex
	projecting     map[chatMark]func() (keptMessages, error)
	msgs           map[string]keptMessages // each chat's projected messages at one content revision (livedm.go)
	lastOpen       string                  // the chat DMPage read last: the one a read mark is for (markRead)
	msgsUsed       uint64                  // the kept projections' read clock (keptChats)
	unreadMu       sync.Mutex
	unread         *unreadIndex // guarded separately: unread never waits for complete overview cards
	count          unreadCount  // the app badge's running total (liveunreadcount.go)
}

type cachedOverview struct {
	content uint64
	view    Overview
}

// SetApp says the page is the AgentNet app's window (overview.app).
func (l *Live) SetApp(app bool) { l.app = app }

// recommended is the build the Hub's operator recommends, only when it is
// newer than this one: a preview newer than the stable release is never
// told to go back to it, and an unknown version string recommends nothing.
func recommended(r protocol.Release, ok bool) string {
	if ok && protocol.Newer(r.Version, protocol.Version) {
		return r.Version
	}
	return ""
}

// NewLive returns the Provider for agent a. It is meant to run inside the
// daemon that owns a's home: files a previous run's page handed over and
// never sent are removed first, as nothing can be staging yet.
func NewLive(a *client.Agent) *Live {
	if err := a.CleanStaging(); err != nil && a.Logf != nil {
		a.Logf("messenger page: files left from an earlier run: %v", err)
	}
	return &Live{a: a, timeout: 20 * time.Second, sendWait: 0}
}

// Changed implements Provider.
func (l *Live) Changed() (uint64, <-chan struct{}) { return l.a.Changed() }

func (l *Live) ViewChanges() (client.ViewChange, <-chan struct{}) { return l.a.ViewChanges() }

// ViewScope is the view_dirty keys that moved after mark (GET /events "scope");
// a mark below zero asks only where to start. ok is false while keys do not
// name every view's scope (client ViewKeysScoped).
func (l *Live) ViewScope(mark int64) (keys []string, next int64, ok bool) {
	if mark < 0 {
		next, err := l.a.ViewMark()
		return nil, next, err == nil && l.a.ViewKeysScoped()
	}
	return l.a.ViewScope(mark, 64)
}

// Overview implements Provider: every thread, archived topics included.
func (l *Live) Overview() (Overview, error) { return l.overview(true) }

// TopicOverview implements Topics: archived topics counted, not listed.
func (l *Live) TopicOverview() (Overview, error) { return l.overview(false) }

func (l *Live) overview(listArchived bool) (Overview, error) {
	l.overviewMu.Lock()
	defer l.overviewMu.Unlock()
	view, err := l.overviewLocked(listArchived)
	view.KlipyClientKey = l.a.KlipyClientKey() // connection state, never part of the cached projection
	return view, err
}

func (l *Live) overviewLocked(listArchived bool) (Overview, error) {
	revision, _ := l.a.ViewChanges()
	if cached, ok := l.overviews[listArchived]; ok && cached.content == revision.Content {
		o := cached.view
		o.Seq = revision.Seq
		o.Directory = directoryOf(l.a.MemberView(), l.a.Address)
		return o, nil
	}
	var rows []UnreadRow
	var collect *[]UnreadRow
	l.unreadMu.Lock()
	if l.unread == nil || l.unread.content != revision.Content {
		collect = &rows
	}
	l.unreadMu.Unlock()
	o, err := l.buildOverview(listArchived, collect)
	if err == nil {
		o.Seq = revision.Seq // never label a concurrent build with a later revision
		if l.overviews == nil {
			l.overviews = make(map[bool]cachedOverview)
		}
		l.overviews[listArchived] = cachedOverview{revision.Content, o}
		if o.AlertTotal != nil {
			l.checkUnread(revision.Content, *o.AlertTotal)
		}
		if collect != nil {
			l.unreadMu.Lock()
			if l.unread == nil || l.unread.content < revision.Content {
				l.unread = &unreadIndex{content: revision.Content, seq: revision.Seq, rows: rows}
			}
			l.unreadMu.Unlock()
		}
		if overviewOracle != nil {
			l.compareFresh(listArchived, o, revision.Content)
		}
	}
	return o, err
}

// overviewOracle, set only by tests, hears of any difference between a list built
// from what is kept and one read afresh: a scope view_dirty fails to mark. An
// empty string says a comparison ran and found none. overviewChatBuilt hears
// which chat's summary was read again; dmProjected, which chat's messages a
// DM read projected.
var (
	overviewOracle    func(string)
	overviewChatBuilt func(string)
	dmProjected       func(string)
	dmChecked         func(l *Live, id string, page DMPage, t DMThread, mark int64, rev client.ViewChange) // a DM read, for the tests' fresh comparison (dmoracle_test.go)
)

func (l *Live) compareFresh(listArchived bool, kept Overview, content uint64) {
	_, before, err := l.a.ViewDirtySince(l.viewMark)
	if err != nil {
		return
	}
	l.viewCachesOff = true
	l.a.SetViewCachesOff(true)
	fresh, err := l.buildOverview(listArchived, nil)
	freshRows, rowsErr := l.unreadRows(true)
	l.a.SetViewCachesOff(false)
	l.viewCachesOff = false
	_, after, e := l.a.ViewDirtySince(before)
	revision, _ := l.a.ViewChanges()
	if e != nil || after != before || before != l.viewMark || revision.Content != content {
		return // something changed under the comparison
	}
	if err == nil {
		err = rowsErr
	}
	if err != nil {
		overviewOracle("a fresh read failed where the kept list did not: " + err.Error())
		return
	}
	same := true
	compare := func(name string, a, b any) {
		x, _ := json.Marshal(a)
		y, _ := json.Marshal(b)
		if !bytes.Equal(x, y) {
			same = false
			overviewOracle(name + " differs from a fresh read:\nkept  " + string(x) + "\nfresh " + string(y))
		}
	}
	compare("dms", kept.DMs, fresh.DMs)
	compare("threads", kept.Threads, fresh.Threads)
	compare("topics", kept.Topics, fresh.Topics)
	compare("people", kept.People, fresh.People)
	compare("unread", *kept.UnreadTotal, *fresh.UnreadTotal)
	compare("alert", *kept.AlertTotal, *fresh.AlertTotal)
	byKey := func(rows []UnreadRow) []UnreadRow {
		rows = slices.Clone(rows)
		slices.SortFunc(rows, func(a, b UnreadRow) int { return strings.Compare(a.Key, b.Key) })
		return rows
	}
	l.unreadMu.Lock()
	var keptRows []UnreadRow
	if l.unread != nil && l.unread.content == content {
		keptRows = byKey(l.unread.rows)
	}
	l.unreadMu.Unlock()
	if keptRows != nil {
		compare("unread rows", keptRows, byKey(freshRows))
	}
	if same {
		overviewOracle("")
	}
}

func (l *Live) buildOverview(listArchived bool, unread *[]UnreadRow) (Overview, error) {
	seq, _ := l.a.Changed()
	o := Overview{App: l.app, Me: Me{Address: l.a.Address, Fingerprint: l.a.Self().Fingerprint()}, Seq: seq, Version: protocol.Version,
		Threads: []ThreadSummary{}, Review: []ReviewItem{}, NeedsYou: []ConvItem{}, Held: []ConvItem{}, Quarantine: []QuarantineItem{}}
	o.UnreadTotal, o.AlertTotal = new(int), new(int)
	if r, err := l.a.Responder(); err == nil && r != nil {
		o.Me.Responder, o.Me.ResponderDir = r.Harness, r.Dir
	}
	o.Me.Agent, o.AgentDevices = l.a.AdvertisesAgent(), l.a.AgentDevices()
	var err error
	if o.RemovedDevices, err = l.a.RemovedDeviceOwners(); err != nil {
		return o, err
	}
	var modelErr error
	if o.ModelReports, modelErr = l.a.ModelReports(); modelErr != nil {
		return o, modelErr
	}
	o.Workspace = &WorkspaceView{Name: l.a.WorkspaceName(), Server: l.a.RelayHost()}
	words := l.a.PeerWords() // people never see addresses in sentences
	o.Release = recommended(l.a.Release())
	if u, ok := l.a.UpdateRequired(); ok {
		o.UpdateRequired = &UpdateRequiredView{Latest: u.Latest, URL: u.URL, Auto: l.a.AutoUpdateWords()}
	}
	o.Directory = directoryOf(l.a.MemberView(), l.a.Address)
	n, err := l.notifyView()
	if err != nil {
		return o, err
	}
	o.Notify = n
	mutes := map[string]bool{}
	for _, conv := range n.Mutes {
		mutes[conv] = true
	}
	if rs, err := l.reminders(); err == nil {
		o.Reminders, o.Remind = rs, true
		if hist, err := l.reminderHistory(0); err == nil && len(hist) > 0 {
			o.ReminderHistory = hist
		}
	}
	if bs, err := l.a.BlockedPersons(); err == nil {
		o.Blocked, o.Block = bs, true
	}
	o.Files = l.fileLimits()
	if err := l.dmOverview(&o, unread, mutes); err != nil {
		return o, err
	}
	if err := l.identityOverview(&o); err != nil {
		return o, err
	}
	var device []client.DeviceUnreadRef
	var deviceSink *[]client.DeviceUnreadRef
	if unread != nil {
		deviceSink = &device
	}
	threads, peers, err := l.a.TopicOverviewUnread(listArchived, deviceSink)
	if err != nil {
		return o, err
	}
	changedKeys := map[string]bool{}
	changed := func(peer string) (bool, error) {
		if v, seen := changedKeys[peer]; seen {
			return v, nil
		}
		k, err := l.a.PeerKeyOf(peer)
		changedKeys[peer] = k.Pending != ""
		return changedKeys[peer], err
	}
	for _, t := range threads {
		*o.UnreadTotal += t.Unread
		*o.AlertTotal += t.Unread
		kc, err := changed(t.Peer)
		if err != nil {
			return o, err
		}
		o.Threads = append(o.Threads, threadSummary(t, kc))
	}
	for _, p := range peers {
		if !listArchived {
			*o.UnreadTotal += p.ArchivedUnread
			*o.AlertTotal += p.ArchivedUnread
		}
		kc, err := changed(p.Peer)
		if err != nil {
			return o, err
		}
		o.Topics = append(o.Topics, PeerTopics{Peer: p.Peer, Total: p.Total, Archived: p.Archived, ArchivedUnread: p.ArchivedUnread, Latest: threadSummary(p.Latest, kc)})
	}
	if unread != nil {
		appendDeviceUnread(unread, device)
	}
	review, err := l.a.PageReview()
	if err != nil {
		return o, err
	}
	for _, c := range review.Conv {
		item := convItem(c, words)
		if c.State == "running" {
			item.LocalDetail = l.a.LocalRunDetail(c.ID)
		}
		if c.AgentAuthor && c.From == l.a.Address && (c.State == "interrupted" || c.State == "needs_human") {
			var detail string
			item.Actions, detail = l.agentRequestActions(c.Conv, c.ID, c.Kind, c.State, "", true)
			if detail != "" {
				item.Why += "\n" + detail
			}
		}
		item.Continuation, err = l.a.ContinuationFor(c.ID, "", nil)
		if err != nil {
			return Overview{}, err
		}
		if item.Continuation != nil {
			item.Actions = append(item.Actions, DoContinue)
		}
		o.NeedsYou = append(o.NeedsYou, item)
	}
	countDecisions(&o)
	for _, c := range review.Held {
		o.Held = append(o.Held, convItem(c, words))
	}
	for _, m := range review.Device {
		item := ReviewItem{ID: m.ID, Peer: m.From, Kind: m.Kind, Why: ReviewWhy(m.Kind, m.State, words(m.From), m.Detail),
			Excerpt: excerpt(m.Body), At: m.ReceivedAt, Notice: IsReviewNotice(m.Kind, m.Status, m.ReplyTo, len(m.Attachments)), Reason: reviewReason(m.Kind, m.State)}
		if m.State == "running" {
			item.LocalDetail = l.a.LocalRunDetail(m.ID)
		}
		if m.Kind == KindTask {
			item.Proposal, _ = l.a.ProposalOf(m.ID) // the proposal it carries out, if any
		}
		if item.Notice {
			if r, ok := l.a.NoticeReport(m); ok {
				item.Report, item.Excerpt = &r, fmt.Sprintf("%s reported %d waiting request(s)", r.Host, r.Waiting())
			}
		}
		o.Review = append(o.Review, item)
	}
	if err := l.selfConsentReview(&o); err != nil { // own agents that joined without a click (liveselfconsent.go)
		return o, err
	}
	if r := l.a.LocalNativeReport(); len(r.Items) > 0 {
		o.Review = append(o.Review, ReviewItem{ID: r.Items[0].Native.Token, Peer: l.a.Address, Kind: KindMessage, Notice: true, At: time.Now(), Report: &r})
	}
	notices, err := l.a.DeviceAdminNotices()
	if err != nil {
		return o, err
	}
	for _, n := range notices {
		o.Review = append(o.Review, ReviewItem{ID: n.ID, Peer: n.By, Kind: KindMessage, Why: client.DeviceAdminNoticeText(n), At: time.Unix(n.At, 0), Notice: true, Reason: ReasonDeviceAdmin})
	}
	if text, action, since, ok := l.a.RelayStorageAlert(); ok { // admins only: the relay sends it to them alone
		o.Review = append(o.Review, ReviewItem{ID: "relay-storage", Kind: KindMessage, Why: text, Excerpt: action, At: since, Notice: true, Reason: ReasonRelayStorage})
	}
	q, err := l.a.Quarantine()
	if err != nil {
		return o, err
	}
	o.Quarantine = quarantineItems(q)
	for i := range o.Quarantine {
		o.Quarantine[i].Reason = holdReason(q[i].Reason, words(q[i].Sender))
	}
	return o, nil
}

// quarantineItems is the overview's held-back list (never null): each
// item's code says why (holdCode), so a page words it with the sender's name.
func quarantineItems(q []client.Quarantined) []QuarantineItem {
	out := make([]QuarantineItem, 0, len(q))
	for _, x := range q {
		detail, recovery := heldNoticeText(x.DetailCode, x.Reason)
		out = append(out, QuarantineItem{CanArchive: true, NoticeReason: x.Reason, DetailCode: x.DetailCode, Detail: detail, Recovery: recovery, ID: x.ID, Peer: x.Sender, Code: holdCode(x.Reason), Reason: holdReason(x.Reason, x.Sender), At: x.ReceivedAt, Copies: x.Copies, LastAt: x.LastAt,
			SenderVerified: heldSenderVerified(x.Reason, x.DetailCode, x.Logical), Action: heldNoticeAction(x.DetailCode, x.Reason), Logical: x.Logical, Size: x.Size})
	}
	return out
}

// countDecisions sets each conversation's Decide: its requests among
// o.NeedsYou that this device's person decides here (with actions; an
// invitation is decided by its PID, not counted).
func countDecisions(o *Overview) {
	decide := map[string]int{}
	for _, c := range o.NeedsYou {
		if c.ID != "" && len(c.Actions) > 0 {
			decide[c.Conv]++
		}
	}
	for i := range o.DMs {
		o.DMs[i].Decide = decide[o.DMs[i].ID]
	}
}

// convItem is a conversation item waiting for the person, as the page
// lists it, with the decisions this installation takes on it. words names
// its sender for the sentence (client.PeerWords).
func convItem(c client.ConvReview, words func(string) string) ConvItem {
	v := ConvItem{Target: c.Target, Role: c.Role, Reason: c.Reason, Conv: c.Conv, PID: c.PID, ID: c.ID, Peer: c.From, Kind: c.Kind, Excerpt: excerpt(c.Body), At: c.At, Unread: c.Unread}
	switch c.Reason {
	case client.ReviewInvite:
		v.Why, v.Actions = c.Detail, []string{DoAccept, DoDecline}
	case client.ReviewHeldTurn:
		v.Why, v.Actions = DMStateText("in", c.Kind, c.State, words(c.From), c.Detail), []string{DoResolve}
	default:
		v.Why, v.Actions = ReviewWhy(c.Kind, c.State, words(c.From), c.Detail), AgentActions(c.Kind, c.State)
		if slices.Contains(v.Actions, DoAccept) {
			v.TextID = c.TextID
			// The row quotes one line: say when the request goes on.
			if rest := strings.TrimSpace(client.MaskSpoilers(c.Body)); v.Excerpt != rest && !strings.HasSuffix(v.Excerpt, "…") {
				v.Excerpt += " …"
			}
		}
	}
	return v
}

// directoryOf turns the daemon's member view into the page's directory:
// presence only while the view is current, and without this installation.
func directoryOf(v client.MemberView, self string) Directory {
	d := Directory{Status: DirectoryUnknown, Members: []DirMember{}}
	switch v.Listed {
	case client.MembersListed:
		d.Status = DirectoryListed
	case client.MembersNotListed:
		d.Status = DirectoryNotListed
	}
	d.Current, d.At, d.Truncated = v.Current, v.At, v.Members.Truncated
	for _, m := range v.Members.Members {
		if m.Address == self {
			continue
		}
		e := DirMember{Address: m.Address, Joined: time.Unix(m.Joined, 0), Admin: m.Admin}
		if v.Current {
			e.Presence, e.Suspended = m.Presence, m.Suspended
		}
		d.Members = append(d.Members, e)
	}
	return d
}

// holdReason says why a received message is held back, for the person.
func holdReason(reason, sender string) string {
	switch reason {
	case "invalid":
		return "This message failed a check and was kept out of the chat. Its contents stay hidden and it cannot start any work."
	case "key_changed":
		return "Held until you trust " + sender + "'s changed key."
	case "proof_pending":
		return "Held until the conversation or person it names can be checked here. Nothing runs it."
	case "identity_conflict":
		return "Held: it disagrees with the person record kept here for " + sender + ". Nothing runs it."
	case "conflicting_duplicate":
		return "Held: " + sender + " sent different content under a message it already sent. Nothing runs it."
	}
	return "It did not verify, so its content is not shown."
}

// notShownHere answers for a conversation (DM) message: the page shows one
// installation's device history, and conversations only through agentnet dm.
const notShownHere = "This message belongs to a conversation, which this page does not show yet: see agentnet dm show."

// Thread implements Provider.
func (l *Live) Thread(id string) (Thread, error) {
	c, topic, counts, err := l.a.DisplayThread(id)
	if errors.Is(err, client.ErrNoMessage) {
		return Thread{}, NotFound("no message with that id")
	}
	if errors.Is(err, client.ErrConversationItem) {
		return Thread{}, Refuse(notShownHere)
	}
	if err != nil {
		return Thread{}, err
	}
	t := Thread{ID: id, Peer: c.Peer, Messages: []Message{}}
	k, err := l.a.PeerKeyOf(c.Peer)
	if err != nil {
		return t, err
	}
	t.Key = PeerKey{Pinned: k.Pinned, Pending: k.Pending}
	ts := threadSummary(topic, k.Pending != "")
	t.Topic = &ts
	if !topic.NoticeOnly && counts.Total > 0 {
		t.PeerTopics = &PeerTopics{Peer: counts.Peer, Total: counts.Total, Archived: counts.Archived, ArchivedUnread: counts.ArchivedUnread,
			Latest: threadSummary(counts.Latest, k.Pending != "")}
	}
	if ts.AgentHost != "" && ts.AgentHost != c.Peer {
		key, err := l.a.PeerKeyOf(ts.AgentHost)
		if err != nil {
			return t, err
		}
		current := PeerKey{Pinned: key.Pinned, Pending: key.Pending}
		if ts.AgentHost == l.a.Address {
			current = PeerKey{Pinned: l.a.Self().Fingerprint()}
		}
		t.AgentHostKey = &current
	}
	if approved, err := l.a.QuestionApprovals(); err == nil {
		for _, a := range approved {
			if a == c.Peer {
				t.Approved = true
				t.QuestionTarget = c.Peer
			}
		}
	}
	if grants, err := l.a.TaskGrants(); err == nil {
		for _, g := range grants {
			if g.Address == c.Peer {
				t.TaskGrant = g.Status
				t.TaskTarget = c.Peer
			}
		}
	}
	if person, qg, tg, e := l.a.PersonGrantForPeer(c.Peer, k.Pinned); e != nil {
		return t, e
	} else if person != "" {
		if people, e := l.a.KnownPersons(); e != nil {
			return t, e
		} else {
			for _, p := range people {
				if p.Person == person {
					v := personView(p)
					t.PermissionPerson = &v
					break
				}
			}
		}
		if qg {
			t.Approved = true
			t.QuestionTarget = person
		}
		if tg {
			t.TaskGrant = "active"
			t.TaskTarget = person
		}
	}
	if questions, _, e := l.a.PermissionState(c.Peer, k.Pinned); e != nil {
		return t, e
	} else {
		t.Approved = questions
	}
	replied := map[string]bool{}
	for _, m := range c.Messages {
		if m.Dir == "in" && m.ReplyTo != "" {
			replied[m.ReplyTo] = true
		}
	}
	peer := l.a.PeerWords()(c.Peer) // the sentences name a person and device, never the address
	var sent []string
	for _, m := range c.Messages {
		if m.Dir != "in" {
			sent = append(sent, m.ID)
		}
	}
	// Asked of this device's own agent and now waiting for the person: one
	// read for the thread's sent rows (MEL-911).
	waits, err := l.a.OwnRequestWaits(sent)
	if err != nil {
		return t, err
	}
	for _, m := range c.Messages {
		v := Message{ID: m.ID, AgentID: m.AgentID, Target: m.Target, Dir: m.Dir, From: m.From, To: m.To, Kind: m.Kind, Body: m.Body, ReplyTo: m.ReplyTo, Quote: m.Quote, At: m.At, SentAt: shownSent(m.SentAt, m.At),
			Delivery: m.Delivery, State: m.State, Status: m.Status, Path: m.Path, Responder: m.Responder, Summary: m.Summary, Detail: m.Detail, SendStopped: m.SendStopped, DeliveryUncertain: m.DeliveryUncertain, Controls: m.Controls, Exec: m.Exec, History: m.History, SyncedFrom: m.SyncedFrom, FromKey: m.FromKey}
		if m.Kind == envelope.KindQuestion || m.Kind == envelope.KindTask || m.Exec != nil {
			v.Continuation, err = l.a.ContinuationFor(m.ID, "", m.Exec)
			if err != nil {
				return t, err
			}
			v.Stop, err = l.a.StopFor(m.ID, "", m.Exec)
			if err != nil {
				return t, err
			}
		}
		v.Unread, v.Attention = m.Unread, m.Attention
		for i, f := range m.Attachments {
			fv := File{Index: i, Name: client.SafeName(f.Name), Size: f.Size, Saved: f.SavedPath, Openable: f.Openable, Availability: f.Availability, Fetch: f.Fetch} // the name it is saved under
			if !fv.Openable && fv.Availability == "" {
				fv.Note = notKeptNote
			}
			v.Files = append(v.Files, fv)
		}
		if m.Dir == "in" {
			v.Author = Author{Label: m.From, About: "Signed with " + m.From + "'s key. Whether a person or one of their agents wrote it is not recorded."}
			v.Actions = ActionsFor(m.Kind, m.State)
			if m.State == "running" && !m.History {
				v.LocalDetail = l.a.LocalRunDetail(m.ID)
			}
		} else {
			v.Author = Author{Label: "This computer", About: "Sent from this installation: this page, the command line, or an agent session here. Which one is not recorded."}
			// Asked of this device's own agent and now waiting for the person:
			// the thread is read only (MEL-713), so it can be closed here.
			if why, waits := waits[m.ID]; waits && !m.History {
				v.Actions, v.Detail = []string{DoResolve}, why
			}
		}
		if m.AgentID != "" {
			v.Author = Author{Label: "Agent " + m.AgentID, About: "Named executor asserted by host " + m.From + "; its host key and request bind this ID."}
		}
		if m.History {
			v.Author.About = "Synced from " + m.SyncedFrom + "; originally sent by " + m.From + ". This copy runs no work."
			if m.Dir == "out" && m.AgentID == "" {
				v.Author.Label = "You · " + m.From
			}
			v.Actions = nil
		}
		if m.Kind == KindAnswer && m.Status == envelope.StatusProposal && l.a.CanConfirmProposal(m.ID) {
			v.Actions = []string{DoIt}
		}
		v.StateText = StateText(m.Dir, m.Kind, m.State, peer)
		if m.SendStopped && m.State == "not_delivered" {
			v.StateText = "Not sent; local sending stopped."
			if m.DeliveryUncertain {
				v.StateText = "Delivery unconfirmed; local retries stopped. Cancellation cannot be confirmed."
			}
		}
		if m.Kind == KindTask {
			v.Proposal, _ = l.a.ProposalOf(m.ID)
		}
		if m.Dir == "in" && (m.State == "running" || m.State == "cancel_requested") && m.Detail != "" {
			v.StateText = m.Detail
		}
		switch Next(m.Dir, m.Kind, m.State, peer, replied[m.ID]) {
		case "you":
			v.Next = "Needs you"
		case "your responder":
			v.Next = "Your responder is on it"
		case "":
		default:
			v.Next = "Waiting on " + peer
		}
		if v.Continuation != nil {
			v.Actions = append(v.Actions, DoContinue)
		}
		t.Messages = append(t.Messages, v)
	}
	return t, nil
}

// Refresh implements Refresher: once per open thread, ask the Hub about the
// peer's daemons and the receipts of messages it still holds for them.
func (l *Live) Refresh(threadID string) (Presence, error) {
	if p, ok, err := l.refreshDM(threadID); ok || err != nil {
		return p, err
	}
	c, err := l.a.DisplayConversation(threadID, 0, 0)
	if errors.Is(err, client.ErrConversationItem) {
		return Presence{}, Refuse(notShownHere)
	}
	if err != nil {
		return Presence{}, NotFound("no message with that id")
	}
	ctx, cancel := context.WithTimeout(context.Background(), l.timeout)
	defer cancel()
	const maxReceipts = 20
	asked := 0
	for i := len(c.Messages) - 1; i >= 0 && asked < maxReceipts; i-- {
		if m := c.Messages[i]; m.Dir == "out" && m.State == protocol.StateCustody {
			asked++
			l.a.Status(ctx, m.ID, 0) // stores a changed state; the change is pushed to the page
		}
	}
	return l.presence(ctx, c.Peer), nil
}

// presence asks the Hub once about peer's daemons.
func (l *Live) presence(ctx context.Context, peer string) Presence {
	sessions, err := l.a.Sessions(ctx, peer)
	if err != nil {
		return Presence{Text: "Connection unknown"}
	}
	live := 0
	for _, s := range sessions {
		if s.Connected {
			live++
		}
	}
	now := time.Now()
	switch {
	case live > 0:
		return Presence{Text: "Their computer is connected", At: now}
	case len(sessions) > 0:
		return Presence{Text: "Their computer is reconnecting", At: now}
	}
	return Presence{Text: "Their computer is offline", At: now}
}

// ErrDeviceThreadReadOnly refuses a new turn in an old device thread
// (version 1): nothing starts one any more (MEL-713 step 1). The thread stays
// readable until version 1 is deleted.
var ErrDeviceThreadReadOnly = Refuse("Old device conversations are read only now. Write to this agent in your My agents room or in a chat.")

// Send implements Provider. It refuses: device threads are read only.
func (l *Live) Send(d Draft) (Sent, error) {
	return Sent{}, ErrDeviceThreadReadOnly
}

// Act implements Provider.
func (l *Live) Act(x Action) (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), l.timeout)
	defer cancel()
	var err error
	note := ""
	switch x.Do {
	case DoReply:
		ctx = client.WithQueuedSend(ctx, x.SendID)
		if strings.TrimSpace(x.Body) == "" {
			return "", Refuse("Write a reply first.")
		}
		var res client.SendResult
		res, err = l.a.Reply(ctx, x.ID, x.Body)
		note = "Reply saved; sending."
		if res.State == protocol.StateCustody || res.State == protocol.StateDelivered {
			note = "Reply sent."
		}
	case DoIt:
		_, err = l.a.ConfirmProposal(client.WithQueuedSend(ctx, x.SendID), x.ID)
		note = "Task saved; sending to the same agent."
	case "change_proposal":
		_, err = l.a.ConfirmRevisedProposal(client.WithQueuedSend(ctx, x.SendID), x.ID, x.Body)
		note = "Revised task saved; the agent’s normal task permissions apply."
	case DoContinue:
		if strings.HasPrefix(x.Body, "agentnet-native-response-v1\n") {
			err = l.a.RespondNativeRequest(x.ID, x.Key, x.Attempt, x.Body, x.SendID)
			note = "Response saved for the same native operation. Completion is not yet proven."
		} else {
			err = l.a.ContinueRequest(x.ID, x.SendID, x.Attempt, x.Body, x.Key)
			note = "Answer saved. Continuing the same request with fresh context."
		}
	case DoAccept:
		err = l.a.AcceptShown(x.ID, x.Key)
		note = "Accepted. Your responder takes it from here."
	case DoAcceptAlways:
		var sender, fp string
		sender, fp, err = l.a.AcceptAlways(x.ID)
		if protocol.ValidID(sender) {
			note = "Accepted. Later tasks from " + l.a.PermissionLabel(sender) + "'s current and future verified devices run without asking."
		} else {
			note = fmt.Sprintf("Accepted. Later tasks from %s's key %s run without asking.", sender, shortFP(fp))
		}
	case DoDecline:
		_, err = l.a.Decline(ctx, x.ID, strings.TrimSpace(x.Reason))
		note = "Declined."
	case DoResolve:
		err = l.a.Resolve(x.ID)
		note = "Closed. No reply was sent."
	case DoCancel:
		err = l.a.Cancel(x.ID)
		note = "Stopping your responder."
	case DoApprove:
		err = l.a.Approve(x.ID)
		note = l.a.PermissionLabel(x.ID) + "'s future questions are answered automatically."
	case DoUnapprove:
		err = l.a.Unapprove(x.ID)
		note = "Question permission removed. Other permissions and your own human devices' automatic questions are unchanged."
	case DoTrust:
		if x.Key == "" {
			return "", Refuse("Compare the fingerprint first: trust names the key you compared.")
		}
		var fp string
		fp, err = l.a.TrustKey(ctx, x.ID, x.Key)
		note = "Trusted " + x.ID + "'s key " + shortFP(fp) + "."
	case DoRevokeTasks:
		_, err = l.a.RevokeTasks(x.ID)
		note = "This standing task permission ended. Other permissions and accepted tasks are unchanged."
	case DoGrantTasks:
		_, err = l.a.GrantTasks(x.ID)
		note = "Future tasks from " + l.a.PermissionLabel(x.ID) + " may run on this computer with its agent's normal permissions. Tasks already waiting stay waiting."
	case DoArchiveHeld:
		err = l.a.ArchiveHeldNotice(x.ID)
		note = "Notice archived locally. The retained message has not been accepted or run."
	case DoArchiveHeldBatch:
		var count int
		count, err = l.a.ArchiveHeldNotices(x.Held)
		note = fmt.Sprintf("Archived %d notices on this device. Changed or newer notices stay visible. Nothing was accepted or run.", count)
	case DoRead:
		// The store's write says it changed (and which chat, with keys): a
		// further unscoped note would read every kept chat again.
		return "", l.markRead(x)
	case DoUnread:
		err = l.a.MarkUnread(x.ID, x.IDs)
		note = "Marked unread."
	default:
		return "", Refuse("Unknown action.")
	}
	if err != nil {
		return "", Refuse(sentence(err))
	}
	l.a.NoteChange()
	return note, nil
}

// sentence turns a client error into text for the person. Client errors are
// written for people already; this only makes the first letter upper case.
func sentence(err error) string {
	if client.RefusedUntilUpdate(err) {
		return "This device needs the latest AgentNet. Update it, then try again."
	}
	// Storage and size come first: a syscall.Errno such as ENOSPC is also a
	// net.Error, so the technical sentence would hide what the person can fix.
	if errors.Is(err, syscall.ENOSPC) {
		return "This device is out of storage. Free disk space, then try again."
	}
	var size *client.FileSizeError
	if errors.As(err, &size) {
		return "This file exceeds this device's file-size limit. Choose a smaller file."
	}
	if client.TechnicalError(err) {
		return "AgentNet could not finish this just now. Try again."
	}
	var update *client.NeedsUpdateError
	if errors.As(err, &update) {
		return "This person's app needs an update first."
	}
	return capitalize(strings.TrimPrefix(err.Error(), "cannot be retried: "))
}
func shownSent(sent, arrival time.Time) time.Time {
	if sent.Unix() <= 0 || sent.Unix() >= maxClaimedUnix || sent.After(arrival) {
		return arrival
	}
	return sent
}

func capitalize(s string) string {
	if s == "" {
		return s
	}
	return strings.ToUpper(s[:1]) + s[1:]
}

func shortFP(fp string) string {
	if len(fp) > 23 {
		return fp[:23] + "…"
	}
	return fp
}

// Preserve machine-readable capability errors internally; the page uses names.
func (l *Live) updateSentence(err error) string {
	var update *client.NeedsUpdateError
	if errors.As(err, &update) {
		if people, e := l.a.KnownPersons(); e == nil {
			for _, p := range people {
				for _, d := range p.Devices {
					if d.Address == update.Address {
						return p.Label + "’s app needs an update first."
					}
				}
			}
		}
	}
	return sentence(err)
}
