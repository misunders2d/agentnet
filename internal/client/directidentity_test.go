package client

import (
	"maps"
	"strconv"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// Stage admitted original requests and host replies, using the production
// device-thread/summary/query paths. No native harness runs in this fixture.
func TestConcreteAgentTopicsScopeBeforePaginationAndArchivedCounts(t *testing.T) {
	stub := installStub(t, "answer")
	w := newWorld(t, "")
	a, err := w.bob.CreateLocalAgent("Same name", Responder{Harness: "stub", Dir: stub.dir})
	if err != nil {
		t.Fatal(err)
	}
	Harnesses["identityother"] = Harnesses["stub"]
	t.Cleanup(func() { delete(Harnesses, "identityother") })
	b, err := w.bob.CreateLocalAgent("Same name", Responder{Harness: "identityother", Dir: stub.dir})
	if err != nil {
		t.Fatal(err)
	}
	for _, agent := range []string{a.ID, b.ID} {
		for i := 0; i < TopicPageMax+3; i++ {
			id := namedExecutorRequest(t, w, agent, envelope.KindQuestion, "")
			reply := envelope.Inner{ID: protocol.NewID(), From: w.bob.Address, To: w.alice.Address, TS: time.Now().Unix(), Kind: envelope.KindAnswer, Status: envelope.StatusDone, Body: "Done", ReplyTo: id, AgentID: agent}
			if err = w.alice.store.addInbox(reply, w.bob.Self().Fingerprint()); err != nil {
				t.Fatal(err)
			}
		}
	}
	old := time.Now().Add(-30 * 24 * time.Hour).Unix()
	if _, err = w.alice.store.db.Exec(`UPDATE outbox SET created_at=? WHERE conv IS NULL`, old); err != nil {
		t.Fatal(err)
	}
	if _, err = w.alice.store.db.Exec(`UPDATE inbox SET received_at=? WHERE conv IS NULL`, old); err != nil {
		t.Fatal(err)
	}
	_, counts, err := w.alice.TopicOverview(false)
	if err != nil {
		t.Fatal(err)
	}
	by := map[string]PeerTopics{}
	for _, c := range counts {
		if c.Peer == w.bob.Address {
			by[c.Latest.AgentID] = c
		}
	}
	for _, agent := range []string{a.ID, b.ID} {
		if c := by[agent]; c.Total != TopicPageMax+3 || c.Archived != TopicPageMax+3 || c.Latest.AgentKey != w.bob.Self().Fingerprint() {
			t.Fatalf("archived exact-agent count %+v", c)
		}
		q := TopicQuery{Peer: w.bob.Address, AgentHost: w.bob.Address, AgentKey: w.bob.Self().Fingerprint(), AgentID: agent, State: TopicArchived, Limit: 17}
		seen := map[string]bool{}
		for {
			page, e := w.alice.Topics(q)
			if e != nil {
				t.Fatal(e)
			}
			if page.Matched != TopicPageMax+3 {
				t.Fatalf("matched %d", page.Matched)
			}
			for _, topic := range page.Topics {
				if topic.AgentID != agent || topic.AgentKey != q.AgentKey || topic.AgentHost != q.AgentHost || seen[topic.ID] {
					t.Fatalf("wrong/duplicate destination %+v", topic)
				}
				seen[topic.ID] = true
			}
			if page.Next == "" {
				break
			}
			q.Before = page.Next
		}
		if len(seen) != TopicPageMax+3 {
			t.Fatal("truncated exact agent topics", len(seen))
		}
	}
	if _, err = w.alice.Topics(TopicQuery{Peer: w.bob.Address, AgentID: a.ID}); err == nil {
		t.Fatal("partial destination accepted")
	}
}

// A device peer can have a long reply chain with an erased root, and old
// outgoing questions may have no saved recipient key.
func BenchmarkResolveDirectDestinations(b *testing.B) {
	for _, shape := range []string{"root", "erased", "legacy", "known"} {
		b.Run(shape, func(b *testing.B) {
			d := DirectDestination{Host: "host/laptop", Fingerprint: "original"}
			rows := map[string]threadRow{}
			for i := range 6400 {
				id := strconv.Itoa(i)
				r := threadRow{link: link{id: id, replyTo: strconv.Itoa(i - 1)}}
				if shape == "known" || shape == "root" && i == 0 {
					r.destination = d
				}
				if shape == "legacy" {
					r.destination.Host = d.Host
					r.kind = envelope.KindQuestion
					r.replyTo = ""
				}
				rows[id] = r
			}
			b.ReportAllocs()
			for b.Loop() {
				b.StopTimer()
				work := maps.Clone(rows)
				b.StartTimer()
				resolveDirectDestinations(work)
				if (work["6399"].destination == d) != (shape == "root" || shape == "known") {
					b.Fatal("wrong destination")
				}
			}
		})
	}
}

func TestDirectDestinationReplyWalk(t *testing.T) {
	host := DirectDestination{Host: "peer/device", AgentID: "a"}
	known, other, unrelated := host, host, host
	known.Fingerprint = "original"
	other.Fingerprint = "other"
	unrelated.Fingerprint = "wrong"
	unrelated.AgentID = "b"
	rows := map[string]threadRow{
		"old":             {destination: host, kind: "question"},
		"answer":          {link: link{replyTo: "old"}, kind: "answer", destination: known},
		"progress":        {link: link{replyTo: "old"}, status: "progress", destination: known},
		"different-agent": {link: link{replyTo: "old"}, kind: "result", destination: unrelated},
		"message":         {link: link{replyTo: "old"}, kind: "message", destination: other},
		"ambiguous":       {destination: host, kind: "task"},
		"yes":             {link: link{replyTo: "ambiguous"}, kind: "result", destination: known},
		"no":              {link: link{replyTo: "ambiguous"}, kind: "answer", destination: other},
		"left":            {link: link{replyTo: "right"}},
		"right":           {link: link{replyTo: "left"}},
		"branch":          {link: link{replyTo: "right"}},
	}
	const n = 1024
	parent := "gone"
	for i := range n {
		id := strconv.Itoa(i)
		rows[id] = threadRow{link: link{id: id, replyTo: parent}}
		parent = id
	}
	resolveDirectDestinations(rows)
	if rows["old"].destination != known || rows["ambiguous"].destination != host {
		t.Fatal("only a matching unambiguous reply may supply a missing key")
	}
	for _, id := range []string{"left", "right", "branch", "0", parent} {
		if rows[id].destination != (DirectDestination{}) {
			t.Fatalf("unresolved %s gained a destination", id)
		}
	}
	// No fresh traversal map per orphan. Leave room for map and path growth.
	if nalloc := testing.AllocsPerRun(2, func() { resolveDirectDestinations(rows) }); nalloc >= n {
		t.Fatalf("orphan chain used %.0f allocations", nalloc)
	}
	first := rows["0"]
	first.replyTo = "old"
	rows["0"] = first
	resolveDirectDestinations(rows)
	if rows[parent].destination != known {
		t.Fatal("a restored root must resolve the whole chain on the next read")
	}
}
