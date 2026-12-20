package client

import (
	"context"
	"database/sql"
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
	run := func(b *testing.B, q dbq) {
		b.ReportAllocs()
		b.ResetTimer()
		for i := 0; i < b.N; i++ {
			if p, err := groupDeliveryPayloads(q, packet); err != nil || len(p) != 5 {
				b.Fatalf("payloads=%d err=%v", len(p), err)
			}
		}
	}
	b.Run("prepare", func(b *testing.B) { run(b, s.db) })
	b.Run("commit", func(b *testing.B) {
		tx, err := s.db.Begin()
		if err != nil {
			b.Fatal(err)
		}
		defer tx.Rollback()
		run(b, tx)
	})
}

type countedRoomSnapshots struct {
	*storeDB
	snapshots int
}

func (db *countedRoomSnapshots) BeginTx(ctx context.Context, opts *sql.TxOptions) (*sql.Tx, error) {
	if opts != nil && opts.ReadOnly {
		db.snapshots++
	}
	return db.storeDB.BeginTx(ctx, opts)
}

func TestRoomMembershipPayloadSnapshot(t *testing.T) {
	s, packet := roomPayloadFixture(t)
	db := &countedRoomSnapshots{storeDB: s.db}
	want, err := groupDeliveryPayloads(db, packet)
	if err != nil {
		t.Fatal(err)
	}
	if db.snapshots != 1 {
		t.Fatalf("one read snapshot per proof, got %d", db.snapshots)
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
	index, err := readRoomMembershipIndex(q, packet.State.Conv)
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 3; i++ {
		if err := m.loadHostsIn(q, nil, index); err != nil {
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
