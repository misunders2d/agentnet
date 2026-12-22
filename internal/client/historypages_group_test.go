package client

import (
	"fmt"
	"slices"
	"strings"
	"testing"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/identity"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// groupPagesFixture: alice's linked phone, offline, with rows group turns
// staged and packed as pages of at most per turns. It returns the source,
// the phone, the group and the packed descriptors (eager parts and pages).
func groupPagesFixture(t *testing.T, rows, per int) (*Agent, *Agent, string, []envelope.Envelope) {
	t.Helper()
	return groupPagesFixtureWith(t, per, func(a *Agent, conv string) {
		for i := 0; i < rows; i++ {
			if _, err := a.SendConv(tctx(t), conv, ConvOutgoing{Body: fmt.Sprintf("grp-%03d", i)}); err != nil {
				t.Fatal(err)
			}
		}
	})
}

func groupPagesFixtureWith(t *testing.T, per int, send func(a *Agent, conv string)) (*Agent, *Agent, string, []envelope.Envelope) {
	t.Helper()
	_, a, phone, packet := groupHistoryLinkedFixture(t)
	conv := packet.State.Conv
	label, name, _ := protocol.SplitAddress(phone.Address)
	stopPhone := runPublished(t, phone) // this run's own record, not AwaitLink's
	eventually(t, "phone archive capability", func() bool {
		var profile protocol.Profile
		err := phone.hub.do(tctx(t), "GET", "/v1/agents/"+label+"/"+name+"/profile", nil, &profile)
		return err == nil && profile.Live && profile.Supports(phone.Address, phone.Self().SignKey, protocol.CapHistoryArchive)
	})
	stopPhone()
	send(a, conv)
	if err := phone.store.pin(a.Self()); err != nil {
		t.Fatal(err)
	}
	eventually(t, "source selects archive reader", func() bool { return a.archivesFor(tctx(t), phone.Self()) })
	a.eagerHistory = false
	a.pageEntries = per
	phone.pageEntries = per // its recent window: one page of rows
	return a, phone, conv, pageDescriptors(t, a, phone)
}

func groupShown(t *testing.T, phone *Agent, conv string) []string {
	t.Helper()
	messages, err := phone.ConversationMessages(conv)
	if err != nil {
		t.Fatal(err)
	}
	var out []string
	for _, m := range messages {
		if strings.HasPrefix(m.Body, "grp-") {
			if !m.History || m.Exec != nil {
				t.Fatalf("historical group turn became live: %+v", m)
			}
			out = append(out, m.Body)
		}
	}
	slices.Sort(out)
	return out
}

// TestHistoryPagesGroupSourceOffline: a group's older turns reach a new
// linked device as pages of that group, like a DM's. Proofs and membership
// stay in eager parts; the source closes; the phone imports the newest page
// at once and every older one on request, each admitted against the signed
// proof, never as a live turn, with nothing held or skipped.
func TestHistoryPagesGroupSourceOffline(t *testing.T) {
	const rows, per = 14, 4
	a, phone, conv, descriptors := groupPagesFixture(t, rows, per)
	var pages, eager int
	for _, env := range descriptors {
		page, ok := pageOf(t, a, phone, env)
		if !ok {
			eager++
			continue
		}
		pages++
		if page.Conv != conv {
			t.Fatalf("page of %q, want group %q", page.Conv, conv)
		}
	}
	// Carriers sit between turns in staging order; pages must not split
	// there (TestHistoryPagesCarryFlaggedCopies for DMs).
	if min := (rows + per - 1) / per; pages < min || pages > min+2 || eager == 0 {
		t.Fatalf("%d pages and %d eager parts for %d group turns of %d per page", pages, eager, rows, per)
	}
	if err := a.Close(); err != nil {
		t.Fatal(err)
	}
	for _, env := range descriptors {
		if err := phone.storeReceived(tctx(t), env); err != nil {
			t.Fatal(err)
		}
	}
	drainPages(t, phone)
	pagesWaitKept(t, phone, conv)
	first := groupShown(t, phone, conv)
	if len(first) == 0 || len(first) > per || first[len(first)-1] != fmt.Sprintf("grp-%03d", rows-1) {
		t.Fatalf("eager import showed %v; want only the newest page", first)
	}
	for got := len(first); got < rows; {
		older, err := phone.RequestOlderHistory(conv)
		if err != nil || older.State != OlderHistoryLoading {
			t.Fatalf("request: %+v %v", older, err)
		}
		drainPages(t, phone)
		next := len(groupShown(t, phone, conv))
		if next <= got || next-got > per {
			t.Fatalf("one request imported %d group turns (from %d)", next-got, got)
		}
		got = next
	}
	if older, err := phone.OlderHistory(conv); err != nil || older.State != OlderHistoryNone {
		t.Fatalf("older history after every page: %+v %v", older, err)
	}
	var held, open int
	if err := phone.store.db.QueryRow(`SELECT count(*) FROM quarantine`).Scan(&held); err != nil || held != 0 {
		t.Fatalf("%d group children held: %v", held, err)
	}
	if err := phone.store.db.QueryRow(`SELECT count(*) FROM history_archive_jobs WHERE done=0`).Scan(&open); err != nil || open != 0 {
		t.Fatalf("%d archive jobs open: %v", open, err)
	}
}

// TestHistoryPagesGroupBeforeProofs: a page can be admitted, and asked for,
// before the eager part that carries its group's proofs arrives. Its turns
// wait (held, never skipped or shown unproven) and appear once the proofs do.
func TestHistoryPagesGroupBeforeProofs(t *testing.T) {
	const rows, per = 10, 4
	a, phone, conv, descriptors := groupPagesFixture(t, rows, per)
	var pages, eager []envelope.Envelope
	for _, env := range descriptors {
		if _, ok := pageOf(t, a, phone, env); ok {
			pages = append(pages, env)
		} else {
			eager = append(eager, env)
		}
	}
	if err := a.Close(); err != nil {
		t.Fatal(err)
	}
	for _, env := range pages {
		if err := phone.storeReceived(tctx(t), env); err != nil {
			t.Fatal(err)
		}
	}
	drainPages(t, phone)
	for i := 0; i < len(pages); i++ {
		if _, err := phone.RequestOlderHistory(conv); err != nil {
			t.Fatal(err)
		}
		drainPages(t, phone)
	}
	early := groupShown(t, phone, conv)
	var held int
	if err := phone.store.db.QueryRow(`SELECT count(*) FROM quarantine`).Scan(&held); err != nil {
		t.Fatal(err)
	}
	t.Logf("before proofs: %d shown, %d held", len(early), held)
	for _, env := range eager {
		if err := phone.storeReceived(tctx(t), env); err != nil {
			t.Fatal(err)
		}
	}
	drainPages(t, phone)
	if held == 0 || len(early) != 0 {
		t.Fatalf("unproven group turns: %d shown, %d held; want all held", len(early), held)
	}
	// The daemon's retry pass (convRetry) looks again at held turns once
	// new evidence is in; here by hand, one bounded page per call.
	for i := 0; i < 5 && phone.retryProof(tctx(t)); i++ {
	}
	if got := groupShown(t, phone, conv); len(got) != rows {
		t.Fatalf("after proofs %d of %d group turns shown: %v", len(got), rows, got)
	}
}

// TestHistoryPagesGroupProofsWakeHeldTurns: group turns of a page imported
// before their proofs appear once the eager part with the proofs is
// imported: that import itself makes the held-turn retry due (convRetry), and
// the daemon's ordinary upkeep pass (convSync, run on its next kick) shows
// them; no request and no manual retry. (A running daemon would also pull
// this fixture's unrelated live copies from the Hub.)
func TestHistoryPagesGroupProofsWakeHeldTurns(t *testing.T) {
	const rows, per = 10, 4
	a, phone, conv, descriptors := groupPagesFixture(t, rows, per)
	var pages, eager []envelope.Envelope
	for _, env := range descriptors {
		if _, ok := pageOf(t, a, phone, env); ok {
			pages = append(pages, env)
		} else {
			eager = append(eager, env)
		}
	}
	if err := a.Close(); err != nil {
		t.Fatal(err)
	}
	for _, env := range pages {
		if err := phone.storeReceived(tctx(t), env); err != nil {
			t.Fatal(err)
		}
	}
	drainPages(t, phone)
	for i := 0; i < len(pages); i++ {
		if _, err := phone.RequestOlderHistory(conv); err != nil {
			t.Fatal(err)
		}
		drainPages(t, phone)
	}
	var held int
	if err := phone.store.db.QueryRow(`SELECT count(*) FROM quarantine`).Scan(&held); err != nil || held == 0 || len(groupShown(t, phone, conv)) != 0 {
		t.Fatalf("before proofs: %d held, %d shown: %v", held, len(groupShown(t, phone, conv)), err)
	}
	phone.convWork.take() // nothing due before the proofs arrive
	for _, env := range eager {
		if err := phone.storeReceived(tctx(t), env); err != nil {
			t.Fatal(err)
		}
	}
	drainPages(t, phone)
	if phone.convWork.bits.Load()&convRetry == 0 {
		t.Fatalf("importing the proofs left no held-turn retry due: %#x", phone.convWork.bits.Load())
	}
	for i := 0; i < 8 && phone.convWork.bits.Load() != 0; i++ {
		phone.convSync(tctx(t))
	}
	if got := groupShown(t, phone, conv); len(got) != rows {
		t.Fatalf("after the upkeep pass %d of %d group turns shown: %v", len(got), rows, got)
	}
}

// TestHistoryPagesGroupKeyChangeRecovery: while the source device's key is in
// question (a different key offered, not yet decided) a kept group page is
// not imported and does not end: asking says failed. Once the person keeps
// the pinned key, asking again imports it. A page from a device that has
// left the person instead ends unavailable (TestHistoryPagesSourceRevoked...).
func TestHistoryPagesGroupKeyChangeRecovery(t *testing.T) {
	const rows, per = 10, 4
	a, phone, conv, descriptors := groupPagesFixture(t, rows, per)
	source := a.Address
	if err := a.Close(); err != nil {
		t.Fatal(err)
	}
	for _, env := range descriptors {
		if err := phone.storeReceived(tctx(t), env); err != nil {
			t.Fatal(err)
		}
	}
	drainPages(t, phone)
	before := len(groupShown(t, phone, conv))
	if before == 0 || before >= rows {
		t.Fatalf("newest group page: %d of %d shown", before, rows)
	}
	replacement, err := identity.Generate()
	if err != nil {
		t.Fatal(err)
	}
	if err := phone.store.setPending(replacement.Public(source)); err != nil {
		t.Fatal(err)
	}
	if _, err := phone.RequestOlderHistory(conv); err != nil {
		t.Fatal(err)
	}
	if _, err := phone.archiveImportStep(tctx(t)); err == nil {
		t.Fatal("a page from a source whose key is in question was imported")
	}
	if got, err := phone.OlderHistory(conv); err != nil || got.State != OlderHistoryFailed {
		t.Fatalf("key in question: %+v %v", got, err)
	}
	if n := len(groupShown(t, phone, conv)); n != before {
		t.Fatalf("key in question imported %d group turns", n-before)
	}
	// The person keeps the pinned key: the same page imports on request.
	if _, err := phone.store.db.Exec(`UPDATE peers SET pending=NULL WHERE address=?`, source); err != nil {
		t.Fatal(err)
	}
	for got := before; got < rows; {
		if older, err := phone.RequestOlderHistory(conv); err != nil || older.State != OlderHistoryLoading {
			t.Fatalf("after recovery: %+v %v", older, err)
		}
		drainPages(t, phone)
		next := len(groupShown(t, phone, conv))
		if next <= got {
			t.Fatal("a request after recovery imported nothing")
		}
		got = next
	}
	var held int
	if err := phone.store.db.QueryRow(`SELECT count(*) FROM quarantine`).Scan(&held); err != nil || held != 0 {
		t.Fatalf("%d group children held after recovery: %v", held, err)
	}
}

// TestHistoryPagesGroupEditAcrossPages: a group message edited after later
// turns, its history paged three turns at a time. At every step the original
// is either absent or shown with its edit (catch-up stages an edit with its
// original), and in the end it shows edited, never as a live turn, with
// nothing left held.
func TestHistoryPagesGroupEditAcrossPages(t *testing.T) {
	const per = 3
	a, phone, conv, descriptors := groupPagesFixtureWith(t, per, func(a *Agent, conv string) {
		sent, err := a.SendConv(tctx(t), conv, ConvOutgoing{Body: "grp-original"})
		if err != nil {
			t.Fatal(err)
		}
		for i := 0; i < 2*per; i++ {
			if _, err := a.SendConv(tctx(t), conv, ConvOutgoing{Body: fmt.Sprintf("grp-%03d", i)}); err != nil {
				t.Fatal(err)
			}
		}
		ref, err := a.RefOf(conv, sent.ID, "out")
		if err != nil {
			t.Fatal(err)
		}
		if _, err = a.Revise(tctx(t), ref, "grp-edited"); err != nil {
			t.Fatal(err)
		}
	})
	if err := a.Close(); err != nil {
		t.Fatal(err)
	}
	for _, env := range descriptors {
		if err := phone.storeReceived(tctx(t), env); err != nil {
			t.Fatal(err)
		}
	}
	drainPages(t, phone)
	look := func() {
		for i := 0; i < 5 && phone.retryProof(tctx(t)); i++ {
		}
	}
	look()
	// Never shown unedited: catch-up stages an original with its edits, so
	// they travel in one page; a held edit would wait for its original.
	edited := func() {
		t.Helper()
		messages, err := phone.ConversationMessages(conv)
		if err != nil {
			t.Fatal(err)
		}
		for _, m := range messages {
			if m.Body == "grp-original" && m.Text != "grp-edited" {
				t.Fatalf("original shown without its edit: %+v", m)
			}
		}
	}
	edited()
	for i := 0; i < 10; i++ {
		older, err := phone.OlderHistory(conv)
		if err != nil {
			t.Fatal(err)
		}
		if older.State == OlderHistoryNone {
			break
		}
		if _, err := phone.RequestOlderHistory(conv); err != nil {
			t.Fatal(err)
		}
		drainPages(t, phone)
		look()
		edited()
	}
	messages, err := phone.ConversationMessages(conv)
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, m := range messages {
		if m.Body == "grp-original" {
			found = m.Text == "grp-edited" && m.Edited && m.History && m.Exec == nil
			if !found {
				t.Fatalf("original across pages: %+v", m)
			}
		}
	}
	if !found {
		t.Fatal("original never shown")
	}
	var held int
	if err := phone.store.db.QueryRow(`SELECT count(*) FROM quarantine`).Scan(&held); err != nil || held != 0 {
		t.Fatalf("%d children still held: %v", held, err)
	}
}

// TestHistoryPagesGroupAfterEpochChange: the group moves on (a member is
// removed: a new signed membership state) after its pages were catalogued. Older pages asked for later
// still admit their turns against the proofs of the state they were sent in:
// every turn shows, none is held or shown as live.
func TestHistoryPagesGroupAfterEpochChange(t *testing.T) {
	const rows, per = 10, 4
	a, phone, conv, descriptors := groupPagesFixture(t, rows, per)
	before, err := a.GroupContext(conv)
	if err != nil {
		t.Fatal(err)
	}
	me, ok, err := a.Person()
	if err != nil || !ok {
		t.Fatal("source person", err)
	}
	removed := ""
	for _, m := range before.State.Members {
		if m.Person != me.Person {
			removed = m.Person
		}
	}
	if removed == "" {
		t.Fatal("no other member to remove")
	}
	if _, err := a.RemoveGroupMember(tctx(t), conv, removed); err != nil {
		t.Fatal(err)
	}
	if err := a.Close(); err != nil {
		t.Fatal(err)
	}
	// The phone catalogs the pages and imports the newest, then learns the
	// group's new state; the source is gone before older pages are asked for.
	for _, env := range descriptors {
		if err := phone.storeReceived(tctx(t), env); err != nil {
			t.Fatal(err)
		}
	}
	drainPages(t, phone)
	if err := phone.SyncGroup(tctx(t), conv); err != nil { // the relay's group journal, as on a "groups" head
		t.Fatal(err)
	}
	for j := 0; j < 5 && phone.retryProof(tctx(t)); j++ {
	}
	if g, err := phone.GroupContext(conv); err != nil || g.State.Seq <= before.State.Seq {
		t.Fatalf("phone did not take the new membership: seq %d -> %d %v", before.State.Seq, g.State.Seq, err)
	}
	for i := 0; i < 10; i++ {
		older, err := phone.OlderHistory(conv)
		if err != nil {
			t.Fatal(err)
		}
		if older.State == OlderHistoryNone {
			break
		}
		if _, err := phone.RequestOlderHistory(conv); err != nil {
			t.Fatal(err)
		}
		drainPages(t, phone)
		for j := 0; j < 5 && phone.retryProof(tctx(t)); j++ {
		}
	}
	if got := groupShown(t, phone, conv); len(got) != rows {
		var held []string
		r, _ := phone.store.db.Query(`SELECT reason FROM quarantine`)
		for r.Next() {
			var h string
			r.Scan(&h)
			held = append(held, h)
		}
		r.Close()
		t.Fatalf("after the group moved on %d of %d turns shown: %v; held %v", len(got), rows, got, held)
	}
	var held int
	if err := phone.store.db.QueryRow(`SELECT count(*) FROM quarantine`).Scan(&held); err != nil || held != 0 {
		t.Fatalf("%d group children held: %v", held, err)
	}
}

// TestHistoryPagesGroupTopic: a group's topic turns page with the chat's
// other turns while the source is offline, and every one comes back in its
// topic, never in the main chat.
func TestHistoryPagesGroupTopic(t *testing.T) {
	const rows, per = 12, 4
	var topic string
	inTopic := map[string]bool{}
	a, phone, conv, descriptors := groupPagesFixtureWith(t, per, func(a *Agent, conv string) {
		for i := 0; i < rows; i++ {
			out := ConvOutgoing{Body: fmt.Sprintf("grp-%03d", i)}
			if i%2 == 1 {
				out.Topic = topic
				if topic == "" {
					out.Topic = "new"
				}
				inTopic[out.Body] = true
			}
			sent, err := a.SendConv(tctx(t), conv, out)
			if err != nil {
				t.Fatal(err)
			}
			if out.Topic == "new" {
				if err := a.store.db.QueryRow(`SELECT topic FROM outbox WHERE id=?`, sent.ID).Scan(&topic); err != nil || !protocol.ValidID(topic) {
					t.Fatalf("no topic saved: %q %v", topic, err)
				}
			}
		}
	})
	var pages int
	for _, env := range descriptors {
		if _, ok := pageOf(t, a, phone, env); ok {
			pages++
		}
	}
	if pages < 2 {
		t.Fatalf("%d pages for %d turns of %d per page", pages, rows, per)
	}
	if err := a.Close(); err != nil {
		t.Fatal(err)
	}
	for _, env := range descriptors {
		if err := phone.storeReceived(tctx(t), env); err != nil {
			t.Fatal(err)
		}
	}
	drainPages(t, phone)
	pagesWaitKept(t, phone, conv)
	for i := 0; i < rows; i++ {
		if older, err := phone.OlderHistory(conv); err != nil || older.State != OlderHistoryAvailable {
			break
		}
		if _, err := phone.RequestOlderHistory(conv); err != nil {
			t.Fatal(err)
		}
		drainPages(t, phone)
	}
	if got := groupShown(t, phone, conv); len(got) != rows {
		t.Fatalf("shown %d of %d turns: %v", len(got), rows, got)
	}
	messages, err := phone.ConversationMessages(conv)
	if err != nil {
		t.Fatal(err)
	}
	for _, m := range messages {
		if !strings.HasPrefix(m.Body, "grp-") {
			continue
		}
		if want := ""; inTopic[m.Body] {
			want = topic
			if m.Topic != want {
				t.Fatalf("%s came back in topic %q, want %q", m.Body, m.Topic, want)
			}
		} else if m.Topic != "" {
			t.Fatalf("%s came back in topic %q, want the main chat", m.Body, m.Topic)
		}
	}
}
