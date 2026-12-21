package client

import (
	"encoding/json"
	"errors"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

func TestConversationResourcesMembersCASRestartAndGuestBoundary(t *testing.T) {
	w, carol, packet, stops := groupTurnsFixture(t)
	conv := packet.State.Conv
	guest := proofReader(t, w, "links-guest")
	runAgent(t, guest)
	for _, a := range []*Agent{w.alice, w.bob, carol, guest} {
		roomReader(t, a)
	}
	invited, err := w.alice.InviteHuman(tctx(t), conv, guest.Address, nil, "")
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "guest invitation", func() bool { return pollState(t, guest, invited.PID).State == PartInvited })
	if _, err = guest.AcceptParticipation(tctx(t), invited.PID); err != nil {
		t.Fatal(err)
	}
	eventually(t, "guest active", func() bool { return stateAt(t, w.alice, invited.PID).HumanActive() })

	// Carol is a non-administrator. Link names need not be unique or providers.
	links := []protocol.ResourceLink{{Name: "Notes", URL: "https://example.com/notes?a=1&b=2"}, {Name: "Notes", URL: "https://example.org/other"}}
	first, err := carol.SetConversationResources(tctx(t), conv, "", links, 0, "")
	if err != nil {
		t.Fatal(err)
	}
	if first.Rev != 1 || first.Writer != carol.Self().Fingerprint() || !reflect.DeepEqual(first.Links, links) {
		t.Fatalf("saved register: %+v", first)
	}
	for _, a := range []*Agent{w.alice, w.bob} {
		eventually(t, "member sees links", func() bool {
			r, err := a.ConversationResources(conv)
			return err == nil && reflect.DeepEqual(r, first)
		})
	}
	if _, err = w.alice.SetConversationResources(tctx(t), conv, "", nil, 0, ""); !errors.Is(err, ErrConversationResourcesStale) {
		t.Fatalf("stale edit: %v", err)
	}
	if _, err = guest.ConversationResources(conv); err == nil {
		t.Fatal("guest read member links")
	}
	if _, err = guest.SetConversationResources(tctx(t), conv, "", links, 0, ""); err == nil {
		t.Fatal("guest edited member links")
	}
	var leaked int
	if err = guest.store.db.QueryRow(`SELECT count(*) FROM inbox WHERE conv=? AND json_extract(topic_event,'$.action')='resources'`, conv).Scan(&leaked); err != nil || leaked != 0 {
		t.Fatalf("guest copies=%d: %v", leaked, err)
	}
	for _, a := range []*Agent{w.alice, w.bob, carol} {
		rows, err := a.ConversationMessages(conv)
		if err != nil {
			t.Fatal(err)
		}
		for _, row := range rows {
			if envelope.TopicResources(row.TopicEvent) {
				t.Fatal("links rendered as a conversation message")
			}
		}
		refs, err := a.SelectGroupHistory(tctx(t), conv, GroupHistorySelection{Last: 64})
		if err != nil {
			t.Fatal(err)
		}
		for _, ref := range refs {
			if ref.LID == first.LID {
				t.Fatal("links became selectable message history")
			}
		}
	}

	var restarted *Agent
	t.Cleanup(func() {
		if restarted != nil {
			restarted.Close()
		}
	})
	restarted = reopen(t, w.bob, stops[w.bob])
	r, err := restarted.ConversationResources(conv)
	if err != nil || !reflect.DeepEqual(r, first) {
		t.Fatalf("restart register: %+v, %v", r, err)
	}
	phone := humanLinked(t, w.alice)
	eventually(t, "new linked member recovers links", func() bool {
		r, err := phone.ConversationResources(conv)
		return err == nil && reflect.DeepEqual(r, first)
	})
	cleared, err := w.alice.SetConversationResources(tctx(t), conv, "", []protocol.ResourceLink{}, first.Rev, first.Writer)
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "clear propagates to restarted member", func() bool {
		r, err := restarted.ConversationResources(conv)
		return err == nil && r.Rev == cleared.Rev && r.Writer == cleared.Writer && len(r.Links) == 0
	})
}

func TestConversationResourcesErasedMainWinnerOwnRecovery(t *testing.T) {
	w, _, packet, _ := groupTurnsFixture(t)
	a, conv := w.alice, packet.State.Conv
	old, err := a.SetConversationResources(tctx(t), conv, "", []protocol.ResourceLink{{Name: "Old", URL: "https://example.com/old"}}, 0, "")
	if err != nil {
		t.Fatal(err)
	}
	winner, err := a.SetConversationResources(tctx(t), conv, "", []protocol.ResourceLink{{Name: "Current", URL: "https://example.com/current"}}, old.Rev, old.Writer)
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "received Main resource winner", func() bool {
		got, err := w.bob.ConversationResources(conv)
		return err == nil && reflect.DeepEqual(got, winner)
	})
	for _, source := range []*Agent{a, w.bob} {
		for _, saved := range []ConversationResources{old, winner} {
			if _, err = source.store.db.Exec(`INSERT INTO conv_erased(conv,lid,key,deletion) VALUES(?,?,?,?)`, conv, saved.LID, winner.Writer, protocol.NewID()); err != nil {
				t.Fatal(err)
			}
			for _, own := range []bool{false, true} {
				want := 0
				if own && saved.LID == winner.LID {
					want = 1
				}
				rows, err := source.historySourceRowsMode(source.store.db, own, "conv=? AND lid=?", "conv,ms,id", 3, conv, saved.LID)
				if err != nil || len(rows) != want {
					t.Fatalf("%s snapshot own=%v winner=%v: rows=%d err=%v", source.Address, own, saved.LID == winner.LID, len(rows), err)
				}
				group, err := source.groupHistorySources(source.store.db, conv, saved.LID, winner.Writer, 0, 3, own)
				if err != nil || len(group) != want {
					t.Fatalf("%s group own=%v winner=%v: rows=%d err=%v", source.Address, own, saved.LID == winner.LID, len(group), err)
				}
				if want == 1 && (!envelope.TopicResources(group[0].item.TopicEvent) || !reflect.DeepEqual(*group[0].item.TopicEvent.Resources, winner.Links)) {
					t.Fatalf("recovered wrong resource winner: %+v", group[0].item)
				}
			}
		}
	}
	phone := humanLinked(t, a)
	eventually(t, "linked human recovers erased Main resource winner", func() bool {
		got, err := phone.ConversationResources(conv)
		return err == nil && reflect.DeepEqual(got, winner)
	})
}

func TestConversationResourcesDoNotConsumeSelectedHistorySlots(t *testing.T) {
	w, _, packet, _ := groupTurnsFixture(t)
	a, conv := w.alice, packet.State.Conv
	want := map[string]bool{}
	for range protocol.MaxGroupHistory {
		sent, err := a.SendConv(tctx(t), conv, ConvOutgoing{Body: "ordinary selected context"})
		if err != nil {
			t.Fatal(err)
		}
		want[sent.LID] = true
	}
	current := ConversationResources{}
	for _, name := range []string{"First", "Updated"} {
		var err error
		current, err = a.SetConversationResources(tctx(t), conv, "", []protocol.ResourceLink{{Name: name, URL: "https://example.com/context"}}, current.Rev, current.Writer)
		if err != nil {
			t.Fatal(err)
		}
	}
	eventually(t, "receiver has all ordinary context and resource edits", func() bool {
		var ordinary, resources int
		err := w.bob.store.db.QueryRow(`SELECT count(*) FILTER (WHERE topic_event IS NULL), count(*) FILTER (WHERE json_extract(topic_event,'$.action')='resources') FROM inbox WHERE conv=? AND kind='message' AND coalesce(sub,'')=''`, conv).Scan(&ordinary, &resources)
		return err == nil && ordinary == protocol.MaxGroupHistory && resources == 2
	})
	for _, source := range []*Agent{a, w.bob} {
		// Make both metadata edits strictly newer than ordinary turns, without
		// depending on wall-clock resolution or random ID ordering.
		if _, err := source.store.db.Exec(`UPDATE outbox SET created_ms=CASE WHEN json_extract(topic_event,'$.action')='resources' THEN 2 ELSE 1 END WHERE conv=? AND kind='message' AND coalesce(sub,'')=''`, conv); err != nil {
			t.Fatal(err)
		}
		if _, err := source.store.db.Exec(`UPDATE inbox SET received_ms=CASE WHEN json_extract(topic_event,'$.action')='resources' THEN 2 ELSE 1 END WHERE conv=? AND kind='message' AND coalesce(sub,'')=''`, conv); err != nil {
			t.Fatal(err)
		}
		refs, err := source.SelectGroupHistory(tctx(t), conv, GroupHistorySelection{Last: protocol.MaxGroupHistory})
		if err != nil || len(refs) != len(want) {
			t.Fatalf("%s selected %d of %d ordinary turns: %v", source.Address, len(refs), len(want), err)
		}
		seen := map[string]bool{}
		for _, ref := range refs {
			if !want[ref.LID] || seen[ref.LID] || ref.Author != a.Self().Fingerprint() {
				t.Fatalf("unexpected selected reference: %+v", ref)
			}
			seen[ref.LID] = true
		}
	}
}

func TestConversationResourcesOldReaderWaits(t *testing.T) {
	w, _, packet, _ := groupTurnsFixture(t)
	a, b, conv := w.alice, w.bob, packet.State.Conv
	signCapsAfter(t, b, without(ownCaps, protocol.CapTopicResources))
	links := []protocol.ResourceLink{{Name: "Plan", URL: "https://example.com/plan"}}
	saved, err := a.SetConversationResources(tctx(t), conv, "", links, 0, "")
	if err != nil {
		t.Fatal(err)
	}
	var state string
	if err = a.store.db.QueryRow(`SELECT state FROM outbox WHERE conv=? AND lid=? AND recipient=?`, conv, saved.LID, b.Address).Scan(&state); err != nil || state != stateConvWaiting {
		t.Fatalf("old reader copy=%q: %v", state, err)
	}
	before, err := b.ConversationResources(conv)
	if err != nil || before.Rev != 0 {
		t.Fatalf("old reader received unsupported metadata: %+v %v", before, err)
	}
	ordinary, err := a.SendConv(tctx(t), conv, ConvOutgoing{Body: "Ordinary chat still works"})
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "ordinary group traffic bypasses capability wait", func() bool {
		for _, row := range groupTurns(t, b, conv) {
			if row.LID == ordinary.LID && row.Body == "Ordinary chat still works" {
				return true
			}
		}
		return false
	})
	signCapsAfter(t, b, ownCaps)
	features, err := a.relayFeatures(tctx(t))
	if err != nil {
		t.Fatal(err)
	}
	a.releaseConv(tctx(t), features)
	if err = a.FlushOutbox(tctx(t)); err != nil {
		t.Fatal(err)
	}
	eventually(t, "reader upgrade releases retained links", func() bool {
		r, err := b.ConversationResources(conv)
		return err == nil && reflect.DeepEqual(r, saved)
	})
}

func TestConversationResourcesMemberAgentContext(t *testing.T) {
	stub := installAgentStub(t)
	w, _, packet, _ := groupTurnsFixture(t)
	setResponder(t, w.bob, "agentstub", stub.dir, time.Minute)
	conv := packet.State.Conv
	p := p6Member(t, w.bob, w.bob, conv)
	var requestLID string
	for _, url := range []string{"https://example.com/FIRST_SHARED_REFERENCE", "https://example.com/UPDATED_SHARED_REFERENCE"} {
		current, err := w.alice.ConversationResources(conv)
		if err != nil {
			t.Fatal(err)
		}
		saved, err := w.alice.SetConversationResources(tctx(t), conv, "", []protocol.ResourceLink{{Name: "Member notes", URL: url}}, current.Rev, current.Writer)
		if err != nil {
			t.Fatal(err)
		}
		eventually(t, "member host sees current resources", func() bool { r, err := w.bob.ConversationResources(conv); return err == nil && r.Rev == saved.Rev })
		q, err := w.bob.AskAgent(tctx(t), p.PID, envelope.KindQuestion, "Review the chat's shared reference")
		if err != nil {
			t.Fatal(err)
		}
		replyAt(t, w.bob, conv, q.ID)
		requestLID = q.LID
		prompt := stub.last()
		if !strings.Contains(prompt, url) {
			t.Fatalf("native member prompt omitted current reference: %s", prompt)
		}
	}

	guest := proofReader(t, w, "member-context-guest")
	runAgent(t, guest)
	for _, a := range []*Agent{w.alice, w.bob, guest} {
		roomReader(t, a)
	}
	invited, err := w.alice.InviteHuman(tctx(t), conv, guest.Address, nil, "")
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "context guest invited", func() bool { return pollState(t, guest, invited.PID).State == PartInvited })
	if _, err = guest.AcceptParticipation(tctx(t), invited.PID); err != nil {
		t.Fatal(err)
	}
	eventually(t, "member host knows active context guest", func() bool {
		return stateAt(t, w.bob, invited.PID).HumanActive()
	})
	// Capture the real accepted guest audience on the stored request to
	// exercise prompt disclosure independently of dispatch.
	human, err := w.bob.roomAudience(conv, "", "")
	if err != nil {
		t.Fatal(err)
	}
	request := job{From: w.bob.Address, Key: w.bob.Self().Fingerprint(), Conv: conv, PID: p.PID,
		Kind: envelope.KindQuestion, Body: "Review the chat's shared reference", Local: true}
	if err = w.bob.store.db.QueryRow(`SELECT id FROM inbox WHERE conv=? AND lid=? AND local=1`, conv, requestLID).Scan(&request.ID); err != nil {
		t.Fatal(err)
	}
	if _, err = w.bob.store.db.Exec(`UPDATE inbox SET human=? WHERE id=?`, humanJSON(human), request.ID); err != nil {
		t.Fatal(err)
	}
	prompt, err := w.bob.agentPrompt(request, &Responder{Dir: stub.dir}, "", promptLead{}, tctx(t))
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(prompt, "https://example.com/UPDATED_SHARED_REFERENCE") || strings.Contains(prompt, "Member notes") {
		t.Fatalf("guest-visible member reply received private links: %s", prompt)
	}
}

func TestConversationResourcesNewMember(t *testing.T) {
	for _, cleared := range []bool{false, true} {
		t.Run(map[bool]string{false: "current-links", true: "cleared-register"}[cleared], func(t *testing.T) {
			w, carol, packet, _ := groupTurnsFixture(t)
			conv := packet.State.Conv
			saved, err := carol.SetConversationResources(tctx(t), conv, "", []protocol.ResourceLink{{Name: "Current plan", URL: "https://example.com/current-plan"}}, 0, "")
			if err != nil {
				t.Fatal(err)
			}
			if cleared {
				saved, err = carol.SetConversationResources(tctx(t), conv, "", nil, saved.Rev, saved.Writer)
				if err != nil {
					t.Fatal(err)
				}
			}
			eventually(t, "publisher has other author's current register", func() bool {
				got, err := w.alice.ConversationResources(conv)
				return err == nil && reflect.DeepEqual(got, saved)
			})
			guest := proofReader(t, w, "bootstrap-links-guest")
			runAgent(t, guest)
			// The members already advertised room support in groupTurnsFixture.
			// Wait for the new guest instead of republishing all four profiles.
			eventually(t, "guest advertises group participation", func() bool {
				p, err := w.alice.peerProfile(tctx(t), guest.Address)
				return err == nil && p.Supports(guest.Address, guest.Self().SignKey, protocol.CapGroupHumanParticipation)
			})
			inviteCtx, traceInvite := traceFixtureHTTP(t, tctx(t))
			guestInvite, err := w.alice.InviteHuman(WithQueuedSend(inviteCtx, ""), conv, guest.Address, nil, "")
			traceInvite(err)
			if err != nil {
				t.Fatal(err)
			}
			checkVisitorBootstrapOrder(t, w.alice, guest.Address, guestInvite.PID)
			eventually(t, "bootstrap guest invitation", func() bool {
				info, e := guest.Participation(guestInvite.PID)
				return e == nil && info.State == PartInvited
			})
			if _, err = guest.AcceptParticipation(tctx(t), guestInvite.PID); err != nil {
				t.Fatal(err)
			}
			eventually(t, "bootstrap guest active", func() bool { return stateAt(t, w.alice, guestInvite.PID).HumanActive() })
			joiner := proofReader(t, w, "new-resource-member")
			runAgent(t, joiner)
			publishGroupFixtureCaps(t, joiner, true)
			person, _, err := joiner.store.selfPerson(joiner.Address)
			if err != nil {
				t.Fatal(err)
			}
			invited, err := w.alice.InviteGroup(tctx(t), conv, person.roster.Person, nil)
			if err != nil {
				t.Fatal(err)
			}
			eventually(t, "new resource member invitation", func() bool {
				rows, err := joiner.GroupInvitations()
				for _, row := range rows {
					if err == nil && row.ID == invited.ID {
						return true
					}
				}
				return false
			})
			if err = joiner.DecideGroupInvitation(tctx(t), invited.ID, true); err != nil {
				t.Fatal(err)
			}
			eventually(t, "new resource member admitted", func() bool {
				p, err := joiner.GroupContext(conv)
				if err != nil {
					return false
				}
				_, present := p.State.Member(person.roster.Person)
				return present
			})
			var bootstrapped ConversationResources
			eventually(t, "new member receives fresh signed current links without earlier history", func() bool {
				links, err := joiner.ConversationResources(conv)
				bootstrapped = links
				return err == nil && reflect.DeepEqual(links.Links, saved.Links) && links.Rev == saved.Rev+1 &&
					links.Writer == w.alice.Self().Fingerprint() && links.LID != saved.LID && protocol.ValidID(links.LID)
			})
			for _, a := range []*Agent{w.alice, w.bob, carol} {
				eventually(t, "all members converge on one admission publication", func() bool {
					got, err := a.ConversationResources(conv)
					return err == nil && reflect.DeepEqual(got, bootstrapped)
				})
			}
			var leaked int
			if err = guest.store.db.QueryRow(`SELECT count(*) FROM inbox WHERE conv=? AND json_extract(topic_event,'$.action')='resources'`, conv).Scan(&leaked); err != nil || leaked != 0 {
				t.Fatalf("bootstrap guest copies=%d: %v", leaked, err)
			}
			// Replay the exact durable publication, as recovery after a lost completion
			// response would. It must be a receipt, not another resources revision.
			var raw, payload []byte
			if err = w.alice.store.db.QueryRow(`SELECT record,payload FROM group_publications WHERE conv=? AND invitation=? AND published=1`, conv, invited.ID).Scan(&raw, &payload); err != nil {
				t.Fatal(err)
			}
			var commit protocol.GroupCommit
			var published GroupContext
			if err = json.Unmarshal(raw, &commit); err != nil {
				t.Fatal(err)
			}
			if err = json.Unmarshal(payload, &published); err != nil {
				t.Fatal(err)
			}
			if _, err = w.alice.PublishGroup(tctx(t), commit, published, invited.ID); err != nil {
				t.Fatal(err)
			}
			after, err := w.alice.ConversationResources(conv)
			if err != nil || !reflect.DeepEqual(after, bootstrapped) {
				t.Fatalf("publication replay changed register: %+v, %v", after, err)
			}
			var events int
			if err = w.alice.store.db.QueryRow(`SELECT count(DISTINCT lid) FROM outbox WHERE conv=? AND json_extract(topic_event,'$.action')='resources'`, conv).Scan(&events); err != nil || events != 1 {
				t.Fatalf("admission publications=%d: %v", events, err)
			}
			if cleared {
				added, err := joiner.SetConversationResources(tctx(t), conv, "", []protocol.ResourceLink{{Name: "New member plan", URL: "https://example.org/new-plan"}}, bootstrapped.Rev, bootstrapped.Writer)
				if err != nil {
					t.Fatal(err)
				}
				for _, a := range []*Agent{w.alice, w.bob, carol} {
					eventually(t, "new member edit after clear converges", func() bool {
						got, err := a.ConversationResources(conv)
						return err == nil && reflect.DeepEqual(got, added)
					})
				}
			}
		})
	}
}

// MEL-914: a topic's links stay in that topic. Main and other topics, and
// agent prompts there, see only group-wide links plus their own topic's.
func TestConversationResourcesTopicScope(t *testing.T) {
	stub := installAgentStub(t)
	w, carol, packet, stops := groupTurnsFixture(t)
	setResponder(t, w.bob, "agentstub", stub.dir, time.Minute)
	conv := packet.State.Conv
	p := p6Member(t, w.bob, w.bob, conv)
	ask := func(topic, body string) ConvMessage {
		t.Helper()
		q, err := w.bob.AskAgentInTopic(tctx(t), p.PID, envelope.KindQuestion, body, topic, nil)
		if err != nil {
			t.Fatal(err)
		}
		return replyAt(t, w.bob, conv, q.ID)
	}
	topicA, topicB := ask("new", "Open topic A").Topic, ask("new", "Open topic B").Topic
	if topicA == "" || topicB == "" || topicA == topicB {
		t.Fatalf("topics A=%q B=%q", topicA, topicB)
	}
	shared := protocol.ResourceLink{Name: "Repo", URL: "https://github.com/example/SAME_REPO"}
	group, err := w.alice.SetConversationResources(tctx(t), conv, "", []protocol.ResourceLink{shared}, 0, "")
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "carol sees group links", func() bool { r, err := carol.ConversationResources(conv); return err == nil && r.Rev == group.Rev })
	// Concurrent edits across independent scopes (carol edits topic A while
	// alice edits topic B from rev 0) MUST converge without erasing either!
	a, err := carol.SetConversationResources(tctx(t), conv, topicA, []protocol.ResourceLink{shared, {Name: "A only", URL: "https://example.com/TOPIC_A_ONLY"}}, 0, "")
	if err != nil {
		t.Fatal(err)
	}
	b, err := w.alice.SetConversationResources(tctx(t), conv, topicB, []protocol.ResourceLink{shared}, 0, "")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = w.alice.SetConversationResources(tctx(t), conv, "main", nil, b.Rev, b.Writer); err == nil {
		t.Fatal("the UI's main sentinel was accepted as a topic id")
	}
	wantA := []protocol.ResourceLink{shared, {Name: "A only", URL: "https://example.com/TOPIC_A_ONLY"}}
	wantB := []protocol.ResourceLink{shared}
	check := func(who string, r ConversationResources) {
		t.Helper()
		if !reflect.DeepEqual(r.Links, []protocol.ResourceLink{shared}) || !reflect.DeepEqual(r.Topics[topicA], wantA) || !reflect.DeepEqual(r.Topics[topicB], wantB) || len(r.Topics) != 2 {
			t.Fatalf("%s register: %+v", who, r)
		}
		if main := r.ForTopic(""); !reflect.DeepEqual(main, []protocol.ResourceLink{shared}) {
			t.Fatalf("%s Main shows %+v", who, main)
		}
		if inB := r.ForTopic(topicB); len(inB) != 2 || slices.ContainsFunc(inB, func(l protocol.ResourceLink) bool { return l.Name == "A only" }) {
			t.Fatalf("%s topic B shows %+v", who, inB)
		}
	}
	for _, m := range []*Agent{w.alice, w.bob, carol} {
		eventually(t, "all members converge with concurrent topic A and B links", func() bool {
			r, err := m.ConversationResources(conv)
			return err == nil && r.Rev == group.Rev && r.TopicMeta[topicA].Rev == a.TopicMeta[topicA].Rev && r.TopicMeta[topicB].Rev == b.TopicMeta[topicB].Rev
		})
		r, _ := m.ConversationResources(conv)
		check(m.Address, r)
	}

	// Agent context: topic B and Main never see topic A's own links.
	ask(topicB, "Use the links in topic B")
	if prompt := stub.last(); strings.Contains(prompt, "TOPIC_A_ONLY") || !strings.Contains(prompt, "SAME_REPO") {
		t.Fatalf("topic B prompt links: %s", prompt)
	}
	ask("", "Use the links in Main")
	if prompt := stub.last(); strings.Contains(prompt, "TOPIC_A_ONLY") || strings.Count(prompt, "SAME_REPO") != 1 {
		t.Fatalf("Main prompt links: %s", prompt)
	}
	ask(topicA, "Use the links in topic A")
	if prompt := stub.last(); !strings.Contains(prompt, "TOPIC_A_ONLY") {
		t.Fatalf("topic A prompt lost its own link: %s", prompt)
	}

	// Removing topic A's same-named, same-URL link uses topic A's own rev/writer
	// and leaves B and group-wide untouched.
	curAlice, _ := w.alice.ConversationResources(conv)
	edited, err := w.alice.SetConversationResources(tctx(t), conv, topicA, []protocol.ResourceLink{{Name: "A only", URL: "https://example.com/TOPIC_A_ONLY"}}, curAlice.TopicMeta[topicA].Rev, curAlice.TopicMeta[topicA].Writer)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(edited.Links, []protocol.ResourceLink{shared}) || !reflect.DeepEqual(edited.Topics[topicB], wantB) || !reflect.DeepEqual(edited.Topics[topicA], wantA[1:]) {
		t.Fatalf("topic A edit touched other scopes: %+v", edited)
	}
	// Concurrent explicit clear of group-wide links while bob explicitly clears
	// topic B: both clears converge independently without dropping topic A!
	clearedGroup, err := w.alice.SetConversationResources(tctx(t), conv, "", nil, edited.Rev, edited.Writer)
	if err != nil {
		t.Fatal(err)
	}
	curBob, _ := w.bob.ConversationResources(conv)
	clearedB, err := w.bob.SetConversationResources(tctx(t), conv, topicB, nil, curBob.TopicMeta[topicB].Rev, curBob.TopicMeta[topicB].Writer)
	if err != nil {
		t.Fatal(err)
	}
	for _, m := range []*Agent{w.alice, w.bob, carol} {
		eventually(t, "concurrent group and topic B clears converge keeping topic A", func() bool {
			r, err := m.ConversationResources(conv)
			return err == nil && r.Rev == clearedGroup.Rev && r.TopicMeta[topicA].Rev == edited.TopicMeta[topicA].Rev && r.TopicMeta[topicB].Rev == clearedB.TopicMeta[topicB].Rev
		})
		r, _ := m.ConversationResources(conv)
		if len(r.Links) != 0 || len(r.Topics[topicB]) != 0 || !reflect.DeepEqual(r.Topics[topicA], wantA[1:]) {
			t.Fatalf("%s after concurrent clears: %+v", m.Address, r)
		}
	}
	restarted := reopen(t, w.bob, stops[w.bob])
	t.Cleanup(func() { restarted.Close() })
	if r, err := restarted.ConversationResources(conv); err != nil || !reflect.DeepEqual(r.Topics[topicA], wantA[1:]) || len(r.Topics[topicB]) != 0 || len(r.Links) != 0 {
		t.Fatalf("restart register: %+v %v", r, err)
	}
}

// MEL-914: concurrent topic clears and edits across independent scopes converge
// and recover on a newly linked device without losing other topics.
func TestConversationResourcesTopicScopeLinkedRecovery(t *testing.T) {
	w, carol, packet, _ := groupTurnsFixture(t)
	conv := packet.State.Conv
	topicA, topicB := protocol.NewID(), protocol.NewID()
	shared := protocol.ResourceLink{Name: "Repo", URL: "https://github.com/example/SAME_REPO"}
	onlyA := protocol.ResourceLink{Name: "A only", URL: "https://example.com/TOPIC_A_ONLY"}
	group, err := w.alice.SetConversationResources(tctx(t), conv, "", []protocol.ResourceLink{shared}, 0, "")
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "carol sees group links", func() bool { r, err := carol.ConversationResources(conv); return err == nil && r.Rev == group.Rev })
	a, err := carol.SetConversationResources(tctx(t), conv, topicA, []protocol.ResourceLink{shared, onlyA}, 0, "")
	if err != nil {
		t.Fatal(err)
	}
	b, err := w.alice.SetConversationResources(tctx(t), conv, topicB, []protocol.ResourceLink{shared}, 0, "")
	if err != nil {
		t.Fatal(err)
	}
	for _, m := range []*Agent{w.alice, w.bob, carol} {
		eventually(t, "concurrent topic A and B converge", func() bool {
			r, err := m.ConversationResources(conv)
			return err == nil && r.Rev == group.Rev && r.TopicMeta[topicA].Rev == a.TopicMeta[topicA].Rev && r.TopicMeta[topicB].Rev == b.TopicMeta[topicB].Rev
		})
	}
	curAlice, _ := w.alice.ConversationResources(conv)
	edited, err := w.alice.SetConversationResources(tctx(t), conv, topicA, []protocol.ResourceLink{onlyA}, curAlice.TopicMeta[topicA].Rev, curAlice.TopicMeta[topicA].Writer)
	if err != nil {
		t.Fatal(err)
	}
	clearedGroup, err := w.alice.SetConversationResources(tctx(t), conv, "", nil, edited.Rev, edited.Writer)
	if err != nil {
		t.Fatal(err)
	}
	curBob, _ := w.bob.ConversationResources(conv)
	clearedB, err := w.bob.SetConversationResources(tctx(t), conv, topicB, nil, curBob.TopicMeta[topicB].Rev, curBob.TopicMeta[topicB].Writer)
	if err != nil {
		t.Fatal(err)
	}
	for _, m := range []*Agent{w.alice, w.bob, carol} {
		eventually(t, "concurrent clears converge", func() bool {
			r, err := m.ConversationResources(conv)
			return err == nil && r.Rev == clearedGroup.Rev && r.TopicMeta[topicA].Rev == edited.TopicMeta[topicA].Rev && r.TopicMeta[topicB].Rev == clearedB.TopicMeta[topicB].Rev
		})
	}
	phone := humanLinked(t, w.alice)
	eventually(t, "new linked device recovers scoped links and clears", func() bool {
		r, err := phone.ConversationResources(conv)
		return err == nil && r.Rev == clearedGroup.Rev && r.TopicMeta[topicA].Rev == edited.TopicMeta[topicA].Rev && r.TopicMeta[topicB].Rev == clearedB.TopicMeta[topicB].Rev && reflect.DeepEqual(r.Topics[topicA], []protocol.ResourceLink{onlyA}) && len(r.Topics[topicB]) == 0 && len(r.Links) == 0
	})
}

// Legacy group-wide registers keep their exact bytes: no topic key, no
// migration, and a topic edit keeps group-wide links untouched in topic=”.
func TestConversationResourcesLegacyStaysGroupWide(t *testing.T) {
	w, _, packet, _ := groupTurnsFixture(t)
	conv := packet.State.Conv
	legacy, err := w.alice.SetConversationResources(tctx(t), conv, "", []protocol.ResourceLink{{Name: "Docs", URL: "https://example.com/docs"}}, 0, "")
	if err != nil {
		t.Fatal(err)
	}
	var raw string
	if err = w.alice.store.db.QueryRow(`SELECT resources FROM topic_shared_titles WHERE conv=? AND topic=''`, conv).Scan(&raw); err != nil || raw != `[{"name":"Docs","url":"https://example.com/docs"}]` {
		t.Fatalf("legacy register bytes=%s: %v", raw, err)
	}
	topic := protocol.NewID()
	scoped, err := w.alice.SetConversationResources(tctx(t), conv, topic, []protocol.ResourceLink{{Name: "Docs", URL: "https://example.com/docs"}}, 0, "")
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(scoped.Links, legacy.Links) || len(scoped.Topics[topic]) != 1 {
		t.Fatalf("legacy link moved: %+v", scoped)
	}
	// Group-wide row bytes stay 100% unchanged!
	if err = w.alice.store.db.QueryRow(`SELECT resources FROM topic_shared_titles WHERE conv=? AND topic=''`, conv).Scan(&raw); err != nil || raw != `[{"name":"Docs","url":"https://example.com/docs"}]` {
		t.Fatalf("legacy group register bytes mutated=%s: %v", raw, err)
	}
	if err = w.alice.store.db.QueryRow(`SELECT resources FROM topic_shared_titles WHERE conv=? AND topic=?`, conv, topic).Scan(&raw); err != nil || raw != `[{"name":"Docs","url":"https://example.com/docs"}]` {
		t.Fatalf("topic register bytes=%s: %v", raw, err)
	}
}

// A v0.11.28 reader (res1, no res2) keeps receiving group-wide-only
// registers; topic-scoped envelopes wait for res2 instead of being
// quarantined by its strict decoder, and an upgrade releases them.
func TestConversationResourcesTopicScopeOldReaderWaits(t *testing.T) {
	w, _, packet, _ := groupTurnsFixture(t)
	a, b, conv := w.alice, w.bob, packet.State.Conv
	signCapsAfter(t, b, append(without(ownCaps, protocol.CapTopicResources), protocol.CapConversationResources))
	group, err := a.SetConversationResources(tctx(t), conv, "", []protocol.ResourceLink{{Name: "Plan", URL: "https://example.com/plan"}}, 0, "")
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "res1 reader receives group-wide links", func() bool { r, err := b.ConversationResources(conv); return err == nil && r.Rev == group.Rev })
	topic := protocol.NewID()
	scoped, err := a.SetConversationResources(tctx(t), conv, topic, []protocol.ResourceLink{{Name: "Topic plan", URL: "https://example.com/topic-plan"}}, 0, "")
	if err != nil {
		t.Fatal(err)
	}
	var state string
	var capped bool
	if err = a.store.db.QueryRow(`SELECT state,topic_resources_cap FROM outbox WHERE conv=? AND lid=? AND recipient=?`, conv, scoped.TopicMeta[topic].LID, b.Address).Scan(&state, &capped); err != nil || state != stateConvWaiting || !capped {
		t.Fatalf("res1 reader scoped copy=%q cap=%v: %v", state, capped, err)
	}
	if r, err := b.ConversationResources(conv); err != nil || r.Rev != group.Rev || len(r.Topics) != 0 {
		t.Fatalf("res1 reader received scoped links: %+v %v", r, err)
	}
	signCapsAfter(t, b, ownCaps)
	features, err := a.relayFeatures(tctx(t))
	if err != nil {
		t.Fatal(err)
	}
	a.releaseConv(tctx(t), features)
	if err = a.FlushOutbox(tctx(t)); err != nil {
		t.Fatal(err)
	}
	eventually(t, "res2 upgrade releases scoped links", func() bool {
		r, err := b.ConversationResources(conv)
		return err == nil && r.TopicMeta[topic].Rev == scoped.TopicMeta[topic].Rev && len(r.Topics[topic]) == 1
	})
}

// A concurrent same-revision winner with a different writer must be refused by
// the transactional guard in prepareSharedTopicMetadata, never silently
// overwritten.
func TestConversationResourcesSameRevDifferentWriterGuard(t *testing.T) {
	w, _, packet, _ := groupTurnsFixture(t)
	a, conv := w.alice, packet.State.Conv
	topic := protocol.NewID()
	first, err := a.SetConversationResources(tctx(t), conv, topic, []protocol.ResourceLink{{Name: "Mine", URL: "https://example.com/mine"}}, 0, "")
	if err != nil {
		t.Fatal(err)
	}
	meta := first.TopicMeta[topic]
	// Simulate a same-revision winner from another writer (e.g. concurrent LWW tie-break).
	otherWriter := w.bob.Self().Fingerprint()
	if _, err = a.store.db.Exec(`UPDATE topic_shared_titles SET res_writer=? WHERE conv=? AND topic=?`, otherWriter, conv, topic); err != nil {
		t.Fatal(err)
	}
	// Pre-send check refuses when writer no longer matches.
	if _, err = a.SetConversationResources(tctx(t), conv, topic, []protocol.ResourceLink{{Name: "Stale", URL: "https://example.com/stale"}}, meta.Rev, meta.Writer); !errors.Is(err, ErrConversationResourcesStale) {
		t.Fatalf("expected ErrConversationResourcesStale, got %v", err)
	}
	// Transactional guard inside prepareSharedTopicMetadata also enforces the expected writer.
	links := []protocol.ResourceLink{{Name: "Stale", URL: "https://example.com/stale"}}
	out := ConvOutgoing{
		Kind:         envelope.KindMessage,
		Topic:        topic,
		TopicEvent:   &envelope.TopicEvent{Action: "resources", Resources: &links, Rev: meta.Rev + 1},
		expectedMeta: &ResourceScopeMeta{Rev: meta.Rev, Writer: meta.Writer},
	}
	if err = a.prepareSharedTopicMetadata(conv, &out); !errors.Is(err, ErrSharedTopicTitleStale) {
		t.Fatalf("prepareSharedTopicMetadata accepted same-rev different-writer: %v", err)
	}
	// Even if the writer changes between prepareSharedTopicMetadata and beforeStore tx commit:
	out2 := ConvOutgoing{
		Kind:         envelope.KindMessage,
		Topic:        topic,
		TopicEvent:   &envelope.TopicEvent{Action: "resources", Resources: &links, Rev: meta.Rev + 1},
		expectedMeta: &ResourceScopeMeta{Rev: meta.Rev, Writer: otherWriter},
	}
	if err = a.prepareSharedTopicMetadata(conv, &out2); err != nil {
		t.Fatalf("prepare with matching writer: %v", err)
	}
	if _, err = a.store.db.Exec(`UPDATE topic_shared_titles SET res_writer=? WHERE conv=? AND topic=?`, meta.Writer, conv, topic); err != nil {
		t.Fatal(err)
	}
	tx, err := a.store.db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	if err = out2.beforeStore(tx, nil, envelope.Inner{}); !errors.Is(err, ErrSharedTopicTitleStale) {
		t.Fatalf("beforeStore accepted same-rev writer swap: %v", err)
	}
}

// Saving topic-scoped links inserts a resources-only row with rev=0 in
// topic_shared_titles; ChatTopics must filter shared titles by rev>0 so a
// topic's private local label is never wiped.
func TestConversationResourcesPreservesPrivateTopicTitle(t *testing.T) {
	w, _, packet, _ := groupTurnsFixture(t)
	a, conv := w.alice, packet.State.Conv
	topic := protocol.NewID()
	if _, err := a.SendConv(tctx(t), conv, ConvOutgoing{Body: "start private topic", Topic: topic}); err != nil {
		t.Fatal(err)
	}
	if err := a.setTopicTitle(conv, topic, "My private label"); err != nil {
		t.Fatal(err)
	}
	before, err := a.ChatTopics(conv)
	if err != nil {
		t.Fatal(err)
	}
	findTitle := func(list []ThreadSummary) (string, bool) {
		for _, item := range list {
			if item.ID == topic {
				return item.Title, item.Renamed
			}
		}
		return "", false
	}
	if title, renamed := findTitle(before); title != "My private label" || !renamed {
		t.Fatalf("private label before links: title=%q renamed=%v", title, renamed)
	}
	if _, err = a.SetConversationResources(tctx(t), conv, topic, []protocol.ResourceLink{{Name: "Doc", URL: "https://example.com/doc"}}, 0, ""); err != nil {
		t.Fatal(err)
	}
	after, err := a.ChatTopics(conv)
	if err != nil {
		t.Fatal(err)
	}
	if title, renamed := findTitle(after); title != "My private label" || !renamed {
		t.Fatalf("private label wiped after saving topic links: title=%q renamed=%v", title, renamed)
	}
}
