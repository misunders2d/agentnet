package client

import (
	"path/filepath"
	"testing"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/sqlitedb"
)

func TestHistorySourceItemSingleRead(t *testing.T) {
	db, err := sqlitedb.Open(filepath.Join(t.TempDir(), "src.db"), schema)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	_, err = db.Exec(`INSERT INTO inbox(id,sender,ts,kind,body,received_at,quote,send_group)
 VALUES ('msg','owner/laptop',1,'message','text',1,'current quote','first')`)
	if err != nil {
		t.Fatal(err)
	}
	q := &countedControlReads{dbq: db}
	row := historySourceRow{dir: "in", in: envelope.Inner{ID: "msg", Quote: "older quote"}}
	a := new(Agent)
	got, err := a.historySourceItem(q, row)
	if err != nil || got.Quote != "current quote" || got.SendGroup != "first" || len(got.Attachments) != 0 {
		t.Fatalf("original metadata: %+v, %v", got, err)
	}
	if q.total != 1 {
		t.Fatalf("incoming text used %d source queries, want 1", q.total)
	}
	if _, err = db.Exec(`UPDATE inbox SET quote='changed',send_group='second' WHERE id='msg';
 INSERT INTO attachments(message_id,blob_id,name,size,sha256,ct_size,ct_sha256) VALUES('msg','z','one',1,'h1',2,'x'),('msg','a','two',2,'h2',3,'y')`); err != nil {
		t.Fatal(err)
	}
	got, err = a.historySourceItem(q, row)
	if err != nil || got.Quote != "changed" || got.SendGroup != "second" || len(got.Attachments) != 2 || got.Attachments[0].Name != "one" || got.Attachments[1].Name != "two" {
		t.Fatalf("reread and order: %+v, %v", got, err)
	}
	for _, column := range []string{"human", "request_followup", "topic_event", "receiver_route"} {
		if _, err = db.Exec("UPDATE inbox SET " + column + "='[]' WHERE id='msg'"); err != nil {
			t.Fatal(err)
		}
		if _, err = a.historySourceItem(q, row); err == nil {
			t.Errorf("accepted malformed %s", column)
		}
		if _, err = db.Exec("UPDATE inbox SET " + column + "=NULL WHERE id='msg'"); err != nil {
			t.Fatal(err)
		}
	}
}
