package client

import (
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// profileCounter counts the profile reads one agent makes.
type profileCounter struct {
	base http.RoundTripper
	n    atomic.Int64
}

func (c *profileCounter) RoundTrip(r *http.Request) (*http.Response, error) {
	if r.Method == "GET" && strings.HasSuffix(r.URL.Path, "/profile") {
		c.n.Add(1)
	}
	return c.base.RoundTrip(r)
}

func releasePasses(t *testing.T, a *Agent, n int) {
	t.Helper()
	feats, err := a.relayFeatures(tctx(t))
	if err != nil {
		t.Fatal(err)
	}
	for range n {
		a.releaseConv(tctx(t), feats)
		_ = a.FlushOutbox(tctx(t))
	}
}

// A deletion parked for a reader without ctl3 (required_cap ctl3) is
// released and delivered once the reader advertises ctl3: release decides
// by the same requirements deliver does (CG-6: it asked for ctl3 as an
// unknown requirement and kept the deletion waiting forever).
func TestWaitingDeletionReleasedAfterReaderUpdates(t *testing.T) {
	w := newWorld(t, "")
	runAgent(t, w.bob)
	persons(t, w.alice, w.bob)
	conv := newDM(t, w.alice, w.bob)
	sent, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "to be deleted"})
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "bob has it", func() bool { return len(convBodies(t, w.bob, conv)) == 1 })
	signCapsAfter(t, w.bob, without(ownCaps, protocol.CapControl)) // an older reader
	if _, err := w.alice.Retract(tctx(t), ControlRef{Conv: conv, ID: sent.LID, Fingerprint: w.alice.Self().Fingerprint()}, ""); err != nil {
		t.Fatal(err)
	}
	var id, required string
	if err := w.alice.store.db.QueryRow(`SELECT id,coalesce(required_cap,'') FROM outbox WHERE sub=? AND recipient=?`, envelope.SubRetraction, w.bob.Address).Scan(&id, &required); err != nil {
		t.Fatal(err)
	}
	if st := outboxState(t, w.alice, id); st != stateConvWaiting || required != protocol.CapControl {
		t.Fatalf("precondition: deletion %s required %q", st, required)
	}
	releasePasses(t, w.alice, 2)
	if st := outboxState(t, w.alice, id); st != stateConvWaiting {
		t.Fatalf("released to a reader without ctl3: %s", st)
	}
	signCapsAfter(t, w.bob, ownCaps) // bob updates
	releasePasses(t, w.alice, 1)
	eventually(t, "the deletion is handed over after bob updated", func() bool {
		st := outboxState(t, w.alice, id)
		return st == protocol.StateCustody || st == protocol.StateDelivered
	})
	eventually(t, "bob sees it deleted", func() bool {
		msgs, err := w.bob.ConversationMessages(conv)
		return err == nil && len(msgs) == 1 && msgs[0].Deleted
	})
}

// The same for a deletion in a device thread, which has no person to gate
// it: only the reader's capability decides (CG-6).
func TestWaitingDeviceThreadDeletionReleased(t *testing.T) {
	w := newWorld(t, "")
	runAgent(t, w.bob)
	hello, err := w.alice.Send(tctx(t), w.bob.Address, "thread text to delete", "")
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "bob holds it", func() bool { return inboxCount(t, w.bob, `id = ?`, hello.ID) == 1 })
	signCapsAfter(t, w.bob, without(ownCaps, protocol.CapControl))
	ref, err := w.alice.RefOf("", hello.ID, "out")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := w.alice.Retract(tctx(t), ref, ""); err != nil {
		t.Fatal(err)
	}
	var id string
	if err := w.alice.store.db.QueryRow(`SELECT id FROM outbox WHERE sub=? AND recipient=?`, envelope.SubRetraction, w.bob.Address).Scan(&id); err != nil {
		t.Fatal(err)
	}
	if st := outboxState(t, w.alice, id); st != stateConvWaiting {
		t.Fatalf("precondition: %s", st)
	}
	signCapsAfter(t, w.bob, ownCaps)
	releasePasses(t, w.alice, 1)
	eventually(t, "bob sees the deletion", func() bool {
		var n int
		w.bob.store.db.QueryRow(`SELECT count(*) FROM inbox WHERE id=? AND body=''`, hello.ID).Scan(&n)
		return n == 1
	})
}

// A group deletion to a member device without ctl3 (stored required grp1)
// stays waiting across release passes: release no longer queues what
// deliver parks again on every members push (CG-7). Once the device reads
// ctl3, it is handed over.
func TestGroupDeletionWaitsWithoutPingPong(t *testing.T) {
	w, carol, packet, _ := groupTurnsFixture(t)
	conv := packet.State.Conv
	sent, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "group message to delete"})
	if err != nil {
		t.Fatal(err)
	}
	signCapsAfter(t, carol, without(ownCaps, protocol.CapControl))
	// Alice's profile cache drops only on the Hub's push: retract after she sees it.
	eventually(t, "alice observes carol's control downgrade", func() bool {
		p, err := w.alice.peerProfile(tctx(t), carol.Address)
		return err == nil && !p.Supports(carol.Address, carol.Self().SignKey, protocol.CapControl)
	})
	if _, err = w.alice.Retract(tctx(t), ControlRef{Conv: conv, ID: sent.LID, Fingerprint: w.alice.Self().Fingerprint()}, ""); err != nil {
		t.Fatal(err)
	}
	var id string
	if err := w.alice.store.db.QueryRow(`SELECT id FROM outbox WHERE sub=? AND recipient=?`, envelope.SubRetraction, carol.Address).Scan(&id); err != nil {
		t.Fatal(err)
	}
	eventually(t, "carol's copy waits", func() bool { _ = w.alice.FlushOutbox(tctx(t)); return outboxState(t, w.alice, id) == stateConvWaiting })
	feats, err := w.alice.relayFeatures(tctx(t))
	if err != nil {
		t.Fatal(err)
	}
	for i := range 4 {
		w.alice.releaseConv(tctx(t), feats)
		if st := outboxState(t, w.alice, id); st != stateConvWaiting {
			t.Fatalf("pass %d: release queued a copy deliver parks again: %s", i, st)
		}
		_ = w.alice.FlushOutbox(tctx(t))
	}
	signCapsAfter(t, carol, ownCaps)
	w.alice.releaseConv(tctx(t), feats)
	_ = w.alice.FlushOutbox(tctx(t))
	eventually(t, "handed over once carol reads ctl3", func() bool {
		st := outboxState(t, w.alice, id)
		return st == protocol.StateCustody || st == protocol.StateDelivered
	})
}

// A history copy kept as ciphertext only (empty body) while its reader
// lacked apx1 is released once the reader reads apx1: its requirement is
// the stored column, never a re-parsed body (CG-8).
func TestEmptyBodyHistoryCopyReleased(t *testing.T) {
	w := newWorld(t, "")
	runAgent(t, w.bob)
	persons(t, w.alice, w.bob)
	conv := newDM(t, w.alice, w.bob)
	bob, _, found, err := w.alice.store.peer(w.bob.Address)
	if err != nil || !found {
		t.Fatalf("peer: %v %v", found, err)
	}
	id := protocol.NewID()
	if _, err := w.alice.store.db.Exec(`INSERT INTO outbox(id,recipient,body,envelope,state,created_at,conv,lid,kind,created_ms,sub,required_cap,recipient_fp,error)
		VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, id, w.bob.Address, "", `{"v":2}`, stateConvWaiting, time.Now().Unix(), conv, protocol.NewID(), envelope.KindMessage, time.Now().UnixMilli(), envelope.SubHistory, protocol.CapExternalParticipation, bob.Fingerprint(), WaitPeerUpdate+"older reader"); err != nil {
		t.Fatal(err)
	}
	signCapsAfter(t, w.bob, without(olderRoomFixtureCaps(ownCaps), protocol.CapExternalParticipation)) // an older reader
	feats, err := w.alice.relayFeatures(tctx(t))
	if err != nil {
		t.Fatal(err)
	}
	w.alice.releaseConv(tctx(t), feats)
	if st := outboxState(t, w.alice, id); st != stateConvWaiting {
		t.Fatalf("released to a reader without apx1: %s", st)
	}
	signCapsAfter(t, w.bob, ownCaps)
	w.alice.releaseConv(tctx(t), feats)
	if st := outboxState(t, w.alice, id); st != stateQueued {
		t.Fatalf("empty-body history copy still %s after its reader reads apx1", st)
	}
}

// v01130PeerCaps is the exact 31-cap set advertised by v0.11.30 (47f14172):
// includes ctl3 and typing1, omits ctl4.
func v01130PeerCaps() []string {
	caps := slices.DeleteFunc(slices.Clone(ownCaps), func(c string) bool { return c == protocol.CapControlV2 || c == protocol.CapReadSyncV3 })
	caps = append(caps, protocol.CapControl, protocol.CapTyping)
	slices.Sort(caps)
	return caps
}

// Holding an unsupported ctl4 file-editing revision for a v0.11.30 (ctl3-only)
// peer must never block ordinary reactions, text-only edits, retractions or
// unrelated messages in the same conversation, and must release once the peer
// upgrades to ctl4.
func TestCtl4HoldDoesNotBlockOrdinaryControlsOrSends(t *testing.T) {
	w := newWorld(t, "")
	runAgent(t, w.bob)
	persons(t, w.alice, w.bob)
	conv := newDM(t, w.alice, w.bob)

	m1, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "target for file edit"})
	if err != nil {
		t.Fatal(err)
	}
	m2, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "target for text controls"})
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "bob receives initial messages", func() bool { return len(convBodies(t, w.bob, conv)) == 2 })

	signCapsAfter(t, w.bob, v01130PeerCaps())
	eventually(t, "alice sees bob downgraded to v0.11.30 (ctl3, no ctl4)", func() bool {
		p, err := w.alice.peerProfile(tctx(t), w.bob.Address)
		return err == nil && p.Supports(w.bob.Address, w.bob.Self().SignKey, protocol.CapControl) && !p.Supports(w.bob.Address, w.bob.Self().SignKey, protocol.CapControlV2)
	})

	filePath := filepath.Join(t.TempDir(), "pic.txt")
	if err := os.WriteFile(filePath, []byte("attachment-bytes"), 0o600); err != nil {
		t.Fatal(err)
	}
	ref1 := ControlRef{Conv: conv, ID: m1.LID, Fingerprint: w.alice.Self().Fingerprint()}
	specs := []ReviseFileSpec{{New: &OutgoingFile{Path: filePath}}}
	if _, err := w.alice.ReviseWithFiles(tctx(t), ref1, "with file", &specs, nil); err != nil {
		t.Fatal(err)
	}
	var heldID, heldReq string
	if err := w.alice.store.db.QueryRow(`SELECT id, coalesce(required_cap,'') FROM outbox WHERE sub=? AND recipient=? AND revision_files_cap=1`, envelope.SubRevision, w.bob.Address).Scan(&heldID, &heldReq); err != nil {
		t.Fatal(err)
	}
	eventually(t, "ctl4 file edit waits for bob", func() bool { return outboxState(t, w.alice, heldID) == stateConvWaiting })
	if heldReq != protocol.CapControlV2 {
		t.Fatalf("held file edit required_cap=%q, want %q", heldReq, protocol.CapControlV2)
	}

	// Ordinary reaction, text-only edit, retraction, and unrelated message all
	// deliver to v0.11.30 bob while the ctl4 copy stays waiting.
	ref2 := ControlRef{Conv: conv, ID: m2.LID, Fingerprint: w.alice.Self().Fingerprint()}
	if _, err := w.alice.React(tctx(t), ref2, "👍", false); err != nil {
		t.Fatal(err)
	}
	if _, err := w.alice.Revise(tctx(t), ref2, "plain text edit while ctl4 waits"); err != nil {
		t.Fatal(err)
	}
	if _, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "unrelated message while ctl4 waits"}); err != nil {
		t.Fatal(err)
	}
	eventually(t, "v0.11.30 bob receives reaction, text edit, and unrelated message", func() bool {
		msgs, err := w.bob.ConversationMessages(conv)
		if err != nil || len(msgs) != 3 {
			return false
		}
		var sawEdit, sawReact, sawNew bool
		for _, m := range msgs {
			if m.LID == m2.LID && m.Text == "plain text edit while ctl4 waits" {
				sawEdit = true
				for _, r := range m.Reactions {
					if r.Emoji == "👍" {
						sawReact = true
					}
				}
			}
			if m.Body == "unrelated message while ctl4 waits" {
				sawNew = true
			}
		}
		return sawEdit && sawReact && sawNew
	})
	if _, err := w.alice.Retract(tctx(t), ref2, ""); err != nil {
		t.Fatal(err)
	}
	eventually(t, "v0.11.30 bob receives retraction while ctl4 waits", func() bool {
		msgs, err := w.bob.ConversationMessages(conv)
		if err != nil {
			return false
		}
		for _, m := range msgs {
			if m.LID == m2.LID && m.Deleted {
				return true
			}
		}
		return false
	})
	if st := outboxState(t, w.alice, heldID); st != stateConvWaiting {
		t.Fatalf("ctl4 copy should still be waiting, got %s", st)
	}

	// Bob upgrades -> waiting ctl4 copy releases and delivers.
	bobCaps, _ := w.bob.advertisedCaps()
	signCapsAfter(t, w.bob, bobCaps)
	releasePasses(t, w.alice, 1)
	eventually(t, "upgraded bob receives previously held file edit", func() bool {
		msgs, err := w.bob.ConversationMessages(conv)
		if err != nil {
			return false
		}
		for _, m := range msgs {
			if m.LID == m1.LID && m.Text == "with file" && len(m.Attachments) == 1 && m.Attachments[0].Name == "pic.txt" {
				return true
			}
		}
		return false
	})
}

// Audit historic copies across DM history, group history, device-history and
// history-archive manifests: text-only revisions pass to v0.11.30 (ctl3-only)
// peers, while file-editing revisions wait for ctl4 and release on upgrade.
func TestHistoricCopiesRevisionFilesCapabilityGating(t *testing.T) {
	w := newWorld(t, "")
	runAgent(t, w.bob)
	persons(t, w.alice, w.bob)
	conv := newDM(t, w.alice, w.bob)
	bob, _, found, err := w.alice.store.peer(w.bob.Address)
	if err != nil || !found {
		t.Fatalf("peer: %v %v", found, err)
	}
	me, ok, err := w.alice.store.selfPerson(w.alice.Address)
	if err != nil || !ok {
		t.Fatalf("self person: %v %v", ok, err)
	}

	signCapsAfter(t, w.bob, v01130PeerCaps())
	eventually(t, "alice sees bob on v0.11.30", func() bool {
		p, err := w.alice.peerProfile(tctx(t), w.bob.Address)
		return err == nil && p.Supports(w.bob.Address, w.bob.Self().SignKey, protocol.CapControl) && !p.Supports(w.bob.Address, w.bob.Self().SignKey, protocol.CapControlV2)
	})

	fileRevBody := `{"rev":1,"text":"updated","files":[{"name":"a.txt","size":5,"sha256":"` + strings.Repeat("a", 64) + `"}]}`
	textRevBody := `{"rev":1,"text":"plain updated"}`
	mustJSON := func(v any) string {
		b, err := json.Marshal(v)
		if err != nil {
			t.Fatal(err)
		}
		return string(b)
	}
	histJSON := func(body string) string {
		return mustJSON(HistoryItem{
			V: 1, ID: protocol.NewID(), LID: protocol.NewID(),
			From: w.alice.Address, FromKey: w.alice.Self().Fingerprint(),
			TS: time.Now().Unix(), Kind: envelope.KindMessage,
			Sub: envelope.SubRevision, Body: body,
			Ref: &envelope.Ref{ID: protocol.NewID(), Fingerprint: w.alice.Self().Fingerprint()},
		})
	}
	devHistJSON := func(body string) string {
		return mustJSON(protocol.DeviceHistory{
			V: 1, Person: me.info.Person, Roster: me.info.Roster,
			Recipient: w.bob.Address, RecipientKey: bob.Fingerprint(),
			Item: json.RawMessage(histJSON(body)),
		})
	}
	insertOutbox := func(sub, body, required, convID string) string {
		id := protocol.NewID()
		if _, err := w.alice.store.db.Exec(`INSERT INTO outbox(id,recipient,body,envelope,state,created_at,conv,lid,kind,created_ms,sub,required_cap,recipient_fp)
			VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
			id, w.bob.Address, body, `{"v":2}`, stateQueued, time.Now().Unix(), convID, protocol.NewID(), envelope.KindMessage, time.Now().UnixMilli(), sub, required, bob.Fingerprint()); err != nil {
			t.Fatal(err)
		}
		return id
	}

	dmTextHist := insertOutbox(envelope.SubHistory, histJSON(textRevBody), "", conv)
	dmFileHist := insertOutbox(envelope.SubHistory, histJSON(fileRevBody), "", conv)
	grpFileHist := insertOutbox(envelope.SubHistory, histJSON(fileRevBody), protocol.CapGroup, conv)
	devTextHist := insertOutbox(envelope.SubDeviceHistory, devHistJSON(textRevBody), protocol.CapDeviceHistory, "")
	devFileHist := insertOutbox(envelope.SubDeviceHistory, devHistJSON(fileRevBody), protocol.CapDeviceHistory, "")
	// Archive manifest with revision_files_cap=0 in its row, packing the device-history file revision child.
	archiveManifest := insertOutbox(envelope.SubHistoryArchive, `{"v":1}`, protocol.CapHistoryArchive, "")
	if _, err := w.alice.store.db.Exec(`INSERT INTO history_archive_entries(child,manifest) VALUES(?,?)`, devFileHist, archiveManifest); err != nil {
		t.Fatal(err)
	}

	checkNeed := func(id string, wantWait bool) {
		t.Helper()
		n, err := copyNeedsOf(w.alice.store.db, id, envelope.Version2)
		if err != nil {
			t.Fatalf("copyNeedsOf(%s): %v", id, err)
		}
		err = w.alice.readerCheck(tctx(t), w.bob.Address, bob, n)
		var wait *copyWait
		if wantWait && !errors.As(err, &wait) {
			t.Fatalf("copy %s: expected *copyWait for v0.11.30 peer, got %v (revisionFilesCap=%v required=%q)", id, err, n.revisionFilesCap, n.required)
		}
		if !wantWait && err != nil {
			t.Fatalf("copy %s: expected pass, got %v", id, err)
		}
	}

	// Against v0.11.30 (ctl3, own3, ha2, rm1, no ctl4):
	checkNeed(dmTextHist, false)
	checkNeed(devTextHist, false)
	checkNeed(dmFileHist, true)
	checkNeed(grpFileHist, true)
	checkNeed(devFileHist, true)
	checkNeed(archiveManifest, true)

	// Upgrade bob to current capabilities (includes ctl4) -> every copy passes.
	bobCaps, _ := w.bob.advertisedCaps()
	signCapsAfter(t, w.bob, bobCaps)
	eventually(t, "alice sees bob upgraded to ctl4", func() bool {
		p, err := w.alice.peerProfile(tctx(t), w.bob.Address)
		return err == nil && p.Supports(w.bob.Address, w.bob.Self().SignKey, protocol.CapControlV2)
	})
	for _, id := range []string{dmTextHist, devTextHist, dmFileHist, grpFileHist, devFileHist, archiveManifest} {
		checkNeed(id, false)
	}
}

// Production device-history copies wrapping file-editing revisions must persist
// revision_files_cap at initial insert (before any body erasure, archive pack,
// restart or expiry repack), preserve other required archive flags on repack,
// hold unsupported copies for v0.11.30 (ctl3-only) readers, release on ctl4
// upgrade, and never gate normal text-only edits.
func TestDeviceHistoryRevisionFilesPersistenceRestartAndRepack(t *testing.T) {
	w, a, phone, conv := archiveFixture(t, 1)
	ctx := tctx(t)

	// Send two direct device-thread messages to bob; edit one with a file and
	// the other with plain text only, then produce device-history copies for
	// phone via the real syncDeviceHistory production path.
	origFile, err := a.Send(ctx, w.bob.Address, "device-thread file edit target", "")
	if err != nil {
		t.Fatal(err)
	}
	origText, err := a.Send(ctx, w.bob.Address, "device-thread plain edit target", "")
	if err != nil {
		t.Fatal(err)
	}
	filePath := filepath.Join(t.TempDir(), "edit.txt")
	if err := os.WriteFile(filePath, []byte("file-rev-bytes"), 0o600); err != nil {
		t.Fatal(err)
	}
	refFile, err := a.RefOf("", origFile.ID, "out")
	if err != nil {
		t.Fatal(err)
	}
	specs := []ReviseFileSpec{{New: &OutgoingFile{Path: filePath}}}
	if _, err := a.ReviseWithFiles(ctx, refFile, "edited with file", &specs, nil); err != nil {
		t.Fatal(err)
	}
	refText, err := a.RefOf("", origText.ID, "out")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := a.Revise(ctx, refText, "edited text only"); err != nil {
		t.Fatal(err)
	}
	// Run production device-history sync (stages into archive because phone has ha2).
	for range 4 {
		more, err := a.syncDeviceHistory()
		if err != nil {
			t.Fatal(err)
		}
		if !more {
			break
		}
	}

	// Verify initial insert persisted revision_files_cap=1 on the file-edit
	// SubDeviceHistory child and 0 on the text-only SubDeviceHistory child.
	rows, err := a.store.db.Query(`SELECT id, coalesce(body,''), revision_files_cap FROM outbox WHERE recipient=? AND sub=?`, phone.Address, envelope.SubDeviceHistory)
	if err != nil {
		t.Fatal(err)
	}
	var fileDevChildID, textDevChildID string
	for rows.Next() {
		var id, body string
		var flag bool
		if err := rows.Scan(&id, &body, &flag); err != nil {
			rows.Close()
			t.Fatal(err)
		}
		wRec, err := protocol.ParseDeviceHistory([]byte(body))
		if err != nil {
			continue
		}
		var item HistoryItem
		if json.Unmarshal(wRec.Item, &item) != nil || item.Sub != envelope.SubRevision {
			continue
		}
		if envelope.RevisionHasFiles(item.Body) {
			if !flag {
				rows.Close()
				t.Fatalf("device-history file-revision child %s inserted with revision_files_cap=0", id)
			}
			fileDevChildID = id
		} else {
			if flag {
				rows.Close()
				t.Fatalf("device-history text-only revision child %s unexpectedly inserted with revision_files_cap=1", id)
			}
			textDevChildID = id
		}
	}
	rows.Close()
	if fileDevChildID == "" || textDevChildID == "" {
		t.Fatalf("expected both file (%q) and text (%q) SubDeviceHistory revision children", fileDevChildID, textDevChildID)
	}

	// Stage a second child carrying another independent flag (shared_title_cap
	// + mention_cap + proactive) in the same archive so we prove expiry repack
	// recovers revision_files_cap without losing any other required flag.
	_, root, _, err := a.store.conversation(conv)
	if err != nil {
		t.Fatal(err)
	}
	proactiveIn := envelope.Inner{V: envelope.Version2, ID: protocol.NewID(), LID: protocol.NewID(), Conv: conv, From: a.Address, TS: time.Now().Unix(), Kind: envelope.KindMessage, PID: protocol.NewID(), Origin: envelope.OriginAgentPrefix + "proactive", Emotion: "neutral", Body: "proactive sibling"}
	proactiveCopy, err := a.historyCopy(phone.Self(), conv, root, itemOf(proactiveIn, a.Self().Fingerprint(), time.Now().Unix()))
	if err != nil {
		t.Fatal(err)
	}
	proactiveCopy.state = archiveStaged
	proactiveCopy.recipientFP = phone.Self().Fingerprint()
	proactiveCopy.sharedTitleCap = true
	proactiveCopy.mentionCap = true
	tx, err := a.store.db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	if err := insertCopies(tx, []outCopy{proactiveCopy}); err != nil {
		tx.Rollback()
		t.Fatal(err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}

	// Also prove a legacy/pre-fix staged SubDeviceHistory child whose
	// revision_files_cap was 0 (with intact body) gets revision_files_cap=1
	// persisted on BOTH child and manifest at pack time before any body erase.
	if _, err := a.store.db.Exec(`UPDATE outbox SET revision_files_cap=0, state=? WHERE id=?`, archiveStaged, fileDevChildID); err != nil {
		t.Fatal(err)
	}
	if err := a.archivePack(ctx); err != nil {
		t.Fatal(err)
	}
	first := archiveDescriptor(t, a)
	var childFlag, manifestFlag bool
	if err := a.store.db.QueryRow(`SELECT revision_files_cap FROM outbox WHERE id=?`, fileDevChildID).Scan(&childFlag); err != nil || !childFlag {
		t.Fatalf("archivePack did not persist revision_files_cap=1 on child: flag=%v err=%v", childFlag, err)
	}
	if err := a.store.db.QueryRow(`SELECT revision_files_cap FROM outbox WHERE id=?`, first.ID).Scan(&manifestFlag); err != nil || !manifestFlag {
		t.Fatalf("archivePack did not persist revision_files_cap=1 on manifest: flag=%v err=%v", manifestFlag, err)
	}
	firstNeeds, err := copyNeedsOf(a.store.db, first.ID, first.V)
	if err != nil || !firstNeeds.revisionFilesCap || !firstNeeds.sharedTitleCap || !firstNeeds.mentionCap || firstNeeds.required != protocol.CapProactiveAgent {
		t.Fatalf("packed manifest flags mismatch: %+v %v", firstNeeds, err)
	}

	// Erase plaintext on packed children, expire the manifest, restart the
	// agent store, then repack: revision_files_cap AND every other flag must
	// survive across erasure + restart + repack.
	if _, err := a.store.db.Exec(`UPDATE outbox SET body='' WHERE id IN (?,?)`, fileDevChildID, proactiveCopy.env.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := a.store.db.Exec(`UPDATE outbox SET state='queued' WHERE id=?`, first.ID); err != nil {
		t.Fatal(err)
	}
	if err := a.store.applyReceipt(protocol.ReceiptEvent{ID: first.ID, State: protocol.StateExpired, Seq: 1}); err != nil {
		t.Fatal(err)
	}
	// Simulate child flag cleared while manifest still held it before repack.
	if _, err := a.store.db.Exec(`UPDATE outbox SET revision_files_cap=0 WHERE id=?`, fileDevChildID); err != nil {
		t.Fatal(err)
	}
	home := a.home
	if err := a.Close(); err != nil {
		t.Fatal(err)
	}
	a, err = Open(home)
	if err != nil {
		t.Fatal(err)
	}
	defer a.Close()

	if err := a.archivePack(ctx); err != nil {
		t.Fatal(err)
	}
	second := archiveDescriptor(t, a)
	if second.ID == first.ID {
		t.Fatal("expired manifest was not repacked after restart")
	}
	if err := a.store.db.QueryRow(`SELECT revision_files_cap FROM outbox WHERE id=?`, fileDevChildID).Scan(&childFlag); err != nil || !childFlag {
		t.Fatalf("repack did not recover revision_files_cap=1 on erased child: flag=%v err=%v", childFlag, err)
	}
	repackedNeeds, err := copyNeedsOf(a.store.db, second.ID, second.V)
	if err != nil || !repackedNeeds.revisionFilesCap || !repackedNeeds.sharedTitleCap || !repackedNeeds.mentionCap || repackedNeeds.required != protocol.CapProactiveAgent {
		t.Fatalf("repacked manifest lost required flags after restart/erasure: %+v %v", repackedNeeds, err)
	}

	// Upload repacked descriptor and exercise real delivery gating:
	// v0.11.30 (ctl3, no ctl4) parks it; upgrading to ctl4 releases and delivers
	// the exact sealed envelope without resealing.
	if _, err := a.archiveStep(ctx); err != nil {
		t.Fatal(err)
	}
	var sealedBefore string
	if err := a.store.db.QueryRow(`SELECT envelope FROM outbox WHERE id=?`, second.ID).Scan(&sealedBefore); err != nil {
		t.Fatal(err)
	}
	signCapsAfter(t, phone, v01130PeerCaps())
	eventually(t, "alice sees phone on v0.11.30", func() bool {
		p, err := a.peerProfile(ctx, phone.Address)
		return err == nil && p.Supports(phone.Address, phone.Self().SignKey, protocol.CapControl) && !p.Supports(phone.Address, phone.Self().SignKey, protocol.CapControlV2)
	})
	// Check text-only SubDeviceHistory child STILL passes for v0.11.30 phone.
	textNeeds, err := copyNeedsOf(a.store.db, textDevChildID, envelope.Version2)
	if err != nil {
		t.Fatal(err)
	}
	if textNeeds.revisionFilesCap {
		t.Fatalf("text-only SubDeviceHistory child unexpectedly requires ctl4: %+v", textNeeds)
	}
	if err := a.readerCheck(ctx, phone.Address, phone.Self(), textNeeds); err != nil {
		t.Fatalf("text-only SubDeviceHistory child must pass for v0.11.30 peer, got %v", err)
	}
	// Erased file-edit SubDeviceHistory child itself still requires ctl4!
	erasedChildNeeds, err := copyNeedsOf(a.store.db, fileDevChildID, envelope.Version2)
	if err != nil || !erasedChildNeeds.revisionFilesCap {
		t.Fatalf("erased SubDeviceHistory file child lost revisionFilesCap: %+v %v", erasedChildNeeds, err)
	}
	if err := a.readerCheck(ctx, phone.Address, phone.Self(), erasedChildNeeds); err == nil {
		t.Fatal("erased SubDeviceHistory file child bypassed v0.11.30 ctl4 gate")
	}
	// Repacked archive manifest parks for v0.11.30 phone.
	res, err := a.deliver(ctx, second, nil)
	if err != nil || res.State != stateConvWaiting || outboxState(t, a, second.ID) != stateConvWaiting {
		t.Fatalf("v0.11.30 phone should park repacked ctl4 archive: res=%+v err=%v state=%s", res, err, outboxState(t, a, second.ID))
	}
	// Phone upgrades to current capabilities -> waiting manifest releases and
	// reaches custody with identical sealed bytes.
	phoneCaps, _ := phone.advertisedCaps()
	signCapsAfter(t, phone, phoneCaps)
	feats, err := a.relayFeatures(ctx)
	if err != nil {
		t.Fatal(err)
	}
	a.releaseConv(ctx, feats)
	if st := outboxState(t, a, second.ID); st != stateQueued {
		t.Fatalf("upgraded phone did not release repacked archive: %s", st)
	}
	res, err = a.deliver(ctx, second, nil)
	if err != nil || res.State != protocol.StateCustody {
		t.Fatalf("upgraded phone delivery failed: %+v %v", res, err)
	}
	var sealedAfter string
	if err := a.store.db.QueryRow(`SELECT envelope FROM outbox WHERE id=?`, second.ID).Scan(&sealedAfter); err != nil || sealedAfter != sealedBefore {
		t.Fatalf("repacked descriptor resealed on release: %v", err)
	}
}
