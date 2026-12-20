package client

import (
	"encoding/json"
	"fmt"
	"path/filepath"
	"reflect"
	"testing"

	"github.com/misunders2d/agentnet/internal/protocol"
)

func roomPayloadFixture(t testing.TB) (*store, GroupContext) {
	t.Helper()
	s, err := openStore(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.db.Close() })
	tx, err := s.db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := tx.Exec(query, args...); err != nil {
			t.Fatal(err)
		}
	}
	packet := GroupContext{Root: protocol.ConvRoot{Kind: protocol.ConvKindGroup}, State: protocol.GroupState{Conv: "synthetic", Seq: 63}}
	for seq := int64(0); seq <= packet.State.Seq; seq++ {
		raw, _ := json.Marshal(protocol.GroupCommit{Seq: seq, Hash: fmt.Sprint(seq)})
		exec("INSERT INTO group_proof_records VALUES(?,?,?,?)", packet.State.Conv, packet.Root.Creator.Fingerprint, seq, raw)
	}
	for i := 0; i < 128; i++ {
		person := fmt.Sprint(i)
		packet.State.Members = append(packet.State.Members, protocol.GroupMember{ConvMember: protocol.ConvMember{Person: person}})
		ev := protocol.ParticipationEvent{Conv: packet.State.Conv, PID: person, Type: protocol.EventAccept, Author: protocol.EventAuthor{Person: person}}
		raw, _ := json.Marshal(ev)
		exec("INSERT INTO participation_events(hash,conv,pid,type,author,event,received_at) VALUES(?,?,?,?,?,?,0)", ev.Hash(), ev.Conv, ev.PID, ev.Type, person, string(raw))
		exec("INSERT INTO room_membership_events VALUES(?,?,?)", ev.Hash(), ev.Conv, ev.PID)
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	return s, packet
}

func BenchmarkRoomMembershipPayload(b *testing.B) {
	s, packet := roomPayloadFixture(b)
	tx, err := s.db.Begin()
	if err != nil {
		b.Fatal(err)
	}
	defer tx.Rollback()
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		if p, err := groupDeliveryPayloads(tx, packet); err != nil || len(p) != 5 {
			b.Fatalf("payloads=%d err=%v", len(p), err)
		}
	}
}

func TestRoomMembershipPayloadSnapshot(t *testing.T) {
	s, packet := roomPayloadFixture(t)
	want, err := groupDeliveryPayloads(s.db, packet)
	if err != nil {
		t.Fatal(err)
	}
	tx, err := s.db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	got, err := groupDeliveryPayloads(tx, packet)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 5 || !reflect.DeepEqual(got, want) {
		t.Fatal("transactional proof pages or current context differ")
	}

	// Check the shared input still preserves per-PID reconstruction and is read
	// again by the next proof operation.
	m := dmMembers{group: &packet}
	q := &countedControlReads{dbq: tx, persons: map[string]int{}}
	var index map[string]bool
	for i := 0; i < 3; i++ {
		if err := m.loadHostsIn(q, nil, &index); err != nil {
			t.Fatal(err)
		}
	}
	if q.total != 1 || len(index) != 128 {
		t.Fatalf("membership index: %d reads, %d entries", q.total, len(index))
	}
	if _, err := tx.Exec("DELETE FROM room_membership_events WHERE conv=?", packet.State.Conv); err != nil {
		t.Fatal(err)
	}
	if err := m.loadHosts(tx, nil); err != nil {
		t.Fatal(err)
	}
	if len(m.roomEvents) != 0 {
		t.Fatal("fresh reconstruction reused the earlier index")
	}
}
