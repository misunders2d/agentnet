package client

import (
	"fmt"
	"path/filepath"
	"testing"
)

func TestHistoryProgressDoesNotCompleteDeferredCatchup(t *testing.T) {
	s, err := openStore(filepath.Join(t.TempDir(), "agent.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.db.Close()
	a := &Agent{Address: "alice/laptop", store: s}
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := s.db.Exec(query, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`INSERT INTO history_jobs(device,fingerprint,pos,convs_total,state,created_at,updated_at) VALUES('alice/phone','fp','{"conv":"old","ms":1,"id":"old"}',2,'done',1,1)`)
	exec(`INSERT INTO history_catchup(device,fingerprint,phase,pos,inbox_ceiling,outbox_ceiling,tail,context_done) VALUES('alice/phone','fp','done','{}',0,0,0,1)`)
	check := func(state string, done, total int) {
		t.Helper()
		jobs, err := a.HistoryProgress()
		if err != nil || len(jobs) != 1 || jobs[0].State != state || jobs[0].ConvsDone != done || jobs[0].ConvsTotal != total {
			t.Fatalf("progress: %+v, %v", jobs, err)
		}
	}
	check("done", 2, 2)
	exec(`INSERT INTO history_deferred(recipient_fp,dir,id) VALUES('fp','context','missing')`)
	check("running", 0, 0)
	var state, pos string
	if err := s.db.QueryRow(`SELECT state,pos FROM history_jobs`).Scan(&state, &pos); err != nil || state != "done" || pos != `{"conv":"old","ms":1,"id":"old"}` {
		t.Fatalf("projection changed scheduling: %q %q %v", state, pos, err)
	}
	exec(`DELETE FROM history_deferred`)
	check("done", 2, 2)
	exec(`UPDATE history_catchup SET phase='older'`)
	check("running", 0, 0)
	exec(`UPDATE history_catchup SET phase='done',context_done=0`)
	check("running", 0, 0)
	exec(`UPDATE history_catchup SET context_done=1`)
	exec(`UPDATE config SET v='1' WHERE k='arrival'`)
	check("running", 0, 0)
	exec(`UPDATE history_catchup SET tail=1`)
	check("done", 2, 2)
	exec(`INSERT INTO history_deferred(recipient_fp,dir,id) VALUES('old-key','context','missing')`)
	check("done", 2, 2)
	exec(`UPDATE history_jobs SET state='ended'`)
	exec(`UPDATE history_catchup SET phase='recent'`)
	check("ended", 0, 2)
}

func TestHistoryProgressCountsOnlyCurrentExactCarrier(t *testing.T) {
	s, err := openStore(filepath.Join(t.TempDir(), "client.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.db.Close()
	a := &Agent{store: s}
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := s.db.Exec(q, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`INSERT INTO history_jobs(device,fingerprint,pos,convs_total,state,created_at,updated_at) VALUES('alice/phone','current','{}',0,'done',1,1)`)
	exec(`INSERT INTO history_catchup(device,fingerprint,phase,pos,inbox_ceiling,outbox_ceiling,tail,context_done) VALUES('alice/phone','current','done','{}',0,0,0,1)`)
	for i, state := range []string{"queued", "custody", "delivered", "quarantined", archiveAccepted, archiveAccepted, "waiting", archiveStaged} {
		id := fmt.Sprintf("%032x", i+1)
		exec(`INSERT INTO outbox(id,recipient,recipient_fp,sub,body,envelope,state,created_at) VALUES(?,'alice/phone','current','history','','',?,1)`, id, state)
		exec(`INSERT INTO history_copies(recipient_fp,conv,author,lid,hash,carrier,source_dir,source_id) VALUES('current','conv','author',?,'hash',?,'in',?)`, id, id, id)
	}
	// Only one current copy is in a page. A replaced page copy must not
	// consume the count of the other, eagerly retained copy.
	exec(`INSERT INTO outbox(id,recipient,recipient_fp,sub,body,envelope,state,created_at) VALUES('old-page','alice/phone','current','history','','','archive_accepted',1)`)
	exec(`INSERT INTO history_archive_entries(child,manifest) VALUES(?, 'part'),(?, 'part'),('old-page','part')`, fmt.Sprintf("%032x", 5), fmt.Sprintf("%032x", 8))
	exec(`INSERT INTO sent_attachments(message_id,blob_id,name,size,sha256) VALUES('part','blob','agentnet-history-page.one',1,'hash')`)
	// Old rejected attempts and an old recipient key are not this job's copies.
	exec(`INSERT INTO outbox(id,recipient,recipient_fp,sub,body,envelope,state,created_at) VALUES('old-attempt','alice/phone','current','history','','','quarantined',1)`)
	exec(`INSERT INTO history_copies(recipient_fp,conv,author,lid,hash,carrier,source_dir,source_id) VALUES('old-key','conv','author','old','hash','missing','in','old')`)
	// Multiple matching attachments prove a page only once. No matching
	// attachment still means retained ciphertext when the exact copy is accepted.
	exec(`INSERT INTO sent_attachments(message_id,blob_id,name,size,sha256) VALUES('part','blob2','agentnet-history-page.two',1,'hash')`)
	exec(`INSERT INTO history_archive_entries(child,manifest) VALUES(?, 'eager-part')`, fmt.Sprintf("%032x", 6))
	exec(`INSERT INTO sent_attachments(message_id,blob_id,name,size,sha256) VALUES('eager-part','blob3','agentnet-history-archive.one',1,'hash')`)
	// The page attachment cannot promote a copy whose exact carrier is absent
	// or whose carrier belongs to a different address, key or subkind.
	exec(`INSERT INTO outbox(id,recipient,recipient_fp,sub,body,envelope,state,created_at) VALUES
		('other-address','alice/tablet','current','history','','','archive_accepted',1),
		('other-key','alice/phone','old-key','history','','','archive_accepted',1),
		('other-kind','alice/phone','current','device-history','','','archive_accepted',1)`)
	for _, id := range []string{"missing", "other-address", "other-key", "other-kind"} {
		exec(`INSERT INTO history_copies(recipient_fp,conv,author,lid,hash,carrier,source_dir,source_id) VALUES('current','conv','author',?,'hash',?,'in',?)`, id, id, id)
		exec(`INSERT INTO history_archive_entries(child,manifest) VALUES(?, 'part')`, id)
	}

	jobs, err := a.HistoryProgress()
	if err != nil || len(jobs) != 1 {
		t.Fatalf("progress: %+v %v", jobs, err)
	}
	j := jobs[0]
	if j.State != "done" || !j.DeliveryKnown || j.Queued != 3 || j.Custody != 1 || j.Delivered != 1 || j.Blocked != 5 || j.Deferred != 0 || j.Retained != 1 || j.OnServer != 1 {
		t.Fatalf("producer/receipt distinction lost: %+v", j)
	}
}

// BenchmarkHistoryProgress measures the normal read on linked-device ledgers
// with mixed carrier states and both eager archives and on-demand pages.
func BenchmarkHistoryProgress(b *testing.B) {
	for _, jobs := range []int{1, 30} {
		for _, copies := range []int{6000, 60000} {
			b.Run(fmt.Sprintf("%d-jobs/%d-copies", jobs, copies), func(b *testing.B) {
				a := historyProgressBenchmarkAgent(b, jobs, copies)
				progress, err := a.HistoryProgress()
				if err != nil || len(progress) != jobs {
					b.Fatalf("progress returned %d jobs, want %d: %v", len(progress), jobs, err)
				}
				var total int
				for _, j := range progress {
					total += j.Queued + j.Custody + j.Delivered + j.Blocked + j.Retained + j.OnServer
				}
				if total != copies {
					b.Fatalf("counted %d of %d copies", total, copies)
				}
				for b.Loop() {
					if _, err := a.HistoryProgress(); err != nil {
						b.Fatal(err)
					}
				}
			})
		}
	}
}

func historyProgressBenchmarkAgent(b *testing.B, jobs, copies int) *Agent {
	b.Helper()
	s, err := openStore(filepath.Join(b.TempDir(), "client.db"))
	if err != nil {
		b.Fatal(err)
	}
	b.Cleanup(func() { s.db.Close() })
	exec := func(query string, args ...any) {
		b.Helper()
		if _, err := s.db.Exec(query, args...); err != nil {
			b.Fatal(err)
		}
	}
	// Carrier IDs do not follow insertion order. Pages belong to individual
	// devices. The other outbox rows represent unrelated chats and old sends.
	exec(`CREATE TEMP TABLE fixture AS
		WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i+1 FROM n WHERE i+1<?)
		SELECT i, printf('%08x%024x',(i*2654435761)&4294967295,i) AS id,
		       printf('alice/device-%02d',i%?) AS device, printf('%064x',i%?) AS fp,
		       printf('page-%06d',i/200) AS page,
		       CASE i%19 WHEN 0 THEN 'queued' WHEN 1 THEN 'custody' WHEN 2 THEN 'delivered'
		       WHEN 3 THEN 'quarantined' WHEN 4 THEN 'archive_staged' ELSE 'archive_accepted' END AS state
		FROM n`, copies, jobs, jobs)
	exec(`INSERT INTO history_jobs(device,fingerprint,pos,convs_total,state,created_at,updated_at)
		SELECT DISTINCT device,fp,'{}',1,'done',1,1 FROM fixture`)
	exec(`INSERT INTO history_catchup(device,fingerprint,phase,pos,inbox_ceiling,outbox_ceiling,tail,context_done)
		SELECT DISTINCT device,fp,'done','{}',0,0,0,1 FROM fixture`)
	exec(`INSERT INTO outbox(id,recipient,recipient_fp,sub,body,envelope,state,created_at)
		SELECT id,device,fp,'history','',hex(zeroblob(512)),state,1 FROM fixture`)
	exec(`INSERT INTO history_copies(recipient_fp,conv,author,lid,hash,carrier,source_dir,source_id)
		SELECT fp,'chat','bob/laptop',printf('%032x',i),printf('%064x',i),id,'in',printf('%032x',i) FROM fixture`)
	exec(`INSERT INTO history_archive_entries(child,manifest)
		SELECT id,page||fp FROM fixture WHERE state='archive_accepted' AND i%7<>0`)
	exec(`INSERT INTO sent_attachments(message_id,blob_id,name,size,sha256)
		SELECT DISTINCT page||fp,page||fp,CASE WHEN i/200%4=0 THEN 'agentnet-history-eager.one'
		       ELSE 'agentnet-history-page.one' END,1,'hash'
		FROM fixture WHERE state='archive_accepted' AND i%7<>0`)
	exec(`WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i+1 FROM n WHERE i+1<?)
		INSERT INTO outbox(id,recipient,recipient_fp,body,envelope,state,created_at)
		SELECT printf('%08x%024x',((i+?)*2654435761)&4294967295,i+?),'bob/laptop','other','','x','delivered',1 FROM n`, max(30000, copies), copies, copies)
	exec(`DROP TABLE fixture`)
	return &Agent{store: s}
}
