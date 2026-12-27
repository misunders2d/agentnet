package client

import (
	"path/filepath"
	"runtime"
	"slices"
	"testing"
	"time"
)

func TestOrganizationGrantRetrySkipsFullyDisclosedHistory(t *testing.T) {
	s, err := openStore(filepath.Join(t.TempDir(), "agent.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.db.Close()
	exec := func(query string) {
		t.Helper()
		if _, err := s.db.Exec(query); err != nil {
			t.Fatal(err)
		}
	}
	// Expose a repeated table scan without writing large message bodies.
	if _, err := s.db.reads.Exec("PRAGMA cache_size=-64"); err != nil {
		t.Fatal(err)
	}
	exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<4000)
		INSERT INTO inbox(id,sender,ts,kind,body,received_at,state,conv,acked)
		SELECT 'syn-'||i,'syn/peer',1,'message',hex(zeroblob(48)),1,'received','syn-conv',1 FROM n`)
	exec(`INSERT INTO outbox(id,recipient,recipient_fp,body,envelope,state,created_at,conv,sub)
		SELECT id,'syn/peer','fp',body,'{}','delivered',1,conv,'history' FROM inbox`)
	exec(`UPDATE inbox SET origin='agent:organization',pid='pid',
		topic_event='{"moves":[{"lid":"selected","author":"peer"}]}' WHERE id='syn-1'`)
	exec(`INSERT INTO participation_events(hash,conv,pid,type,author,event,received_at,prev)
		VALUES ('invite','syn-conv','pid','invite','fp',
			'{"author":{"address":"syn/me"},"group":{},"grant":[{"lid":"selected","fingerprint":"peer"}]}',1,NULL),
		('share','syn-conv','pid','share','fp','{"grant":[{"lid":"selected","fingerprint":"peer"}]}',1,'invite')`)
	check := func(want int) {
		t.Helper()
		var n int
		err := s.db.QueryRow("SELECT count(*) FROM ("+organizationGrantCandidatesSQL+")", "fp", "syn/me").Scan(&n)
		if err != nil || n != want {
			t.Fatalf("grant candidates = %d, want %d, err = %v", n, want, err)
		}
	}
	check(1) // A retained but uncounted share cannot suppress disclosure.
	exec(`INSERT INTO room_membership_events VALUES('share','syn-conv','pid')`)
	check(0)
	if runtime.GOOS != "linux" {
		return
	}
	bytes, calls := procRead(t)
	start := time.Now()
	for range 10 {
		check(0)
	}
	afterBytes, afterCalls := procRead(t)
	t.Logf("ten settled checks: %d bytes, %d reads, %s", afterBytes-bytes, afterCalls-calls, time.Since(start))
	if afterBytes-bytes > 256*1024 {
		t.Fatal("settled checks read retained history")
	}
}

// A later look reads only the chats that changed, and keeps what the others
// had: with nothing changed it asks the store for no chat's history.
func TestOrganizationGrantLookReadsOnlyChangedChats(t *testing.T) {
	w := newWorld(t, "")
	a := w.alice
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := a.store.db.Exec(query, args...); err != nil {
			t.Fatal(err)
		}
	}
	move := `{"moves":[{"lid":"selected","author":"peer"}]}`
	invite := func(conv string) {
		exec(`INSERT INTO participation_events(hash,conv,pid,type,author,event,received_at) VALUES('invite-'||?1,?1,'pid-'||?1,'invite',?2,json_object('author',json_object('address',?3),'group',json('{}'),'grant',json('[{"lid":"selected","fingerprint":"peer"}]')),1)`,
			conv, a.Self().Fingerprint(), a.Address)
	}
	moved := func(conv string) {
		exec(`INSERT INTO inbox(id,sender,ts,kind,body,received_at,state,conv,acked,origin,pid,topic_event) VALUES('m-'||?1,'syn/peer',1,'message','x',1,'received',?1,1,'agent:organization','pid-'||?1,?2)`, conv, move)
	}
	look := func(want ...string) {
		t.Helper()
		subjects, err := a.organizationGrantSubjects()
		if err != nil {
			t.Fatal(err)
		}
		var got []string
		for _, s := range subjects {
			got = append(got, s.conv)
		}
		slices.Sort(got)
		if !slices.Equal(got, want) {
			t.Fatalf("chats with an undisclosed move: %v, want %v", got, want)
		}
	}
	invite("one")
	invite("two")
	moved("one")
	look("one")
	look("one") // still undisclosed: kept without a read
	moved("two")
	look("one", "two")
	exec(`INSERT INTO participation_events(hash,conv,pid,type,author,event,received_at,prev) VALUES('share','one','pid-one','share','fp','{"grant":[{"lid":"selected","fingerprint":"peer"}]}',1,'invite-one')`)
	look("one", "two") // a share that is not counted discloses nothing
	exec(`INSERT INTO room_membership_events VALUES('share','one','pid-one')`)
	look("two")
	// No chat changed: the kept answer, whatever the rows now say.
	exec(`DROP TRIGGER view_inbox_out`)
	exec(`DELETE FROM inbox WHERE id='m-two'`)
	exec(`INSERT INTO approvals(address,added_at) VALUES('someone/else',1)`)
	look("two")
}
