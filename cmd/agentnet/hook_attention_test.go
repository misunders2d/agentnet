package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/client"
)

func TestHookOrdinaryChatDoesNotBlockStop(t *testing.T) {
	for _, harness := range []string{"codex", "claude", "pi"} {
		t.Run(harness, func(t *testing.T) {
			home, db := hookClaudeFixture(t)
			t.Setenv(client.BackgroundEnv, "")
			if _, err := db.Exec(`INSERT INTO attention(harness,session,pos,seen_at) VALUES(?,'unrelated-work',0,unixepoch())`, harness); err != nil {
				t.Fatal(err)
			}
			if _, err := db.Exec(`INSERT INTO inbox(id,sender,ts,kind,body,received_at,state) VALUES('ordinary-chat','peer/desk',1,'message','unrelated chat',unixepoch(),'')`); err != nil {
				t.Fatal(err)
			}
			var out bytes.Buffer
			if err := runHook(home, []string{harness}, strings.NewReader(`{"session_id":"unrelated-work","hook_event_name":"Stop"}`), &out); err != nil {
				t.Fatal(err)
			}
			if harness == "pi" {
				if out.Len() != 0 {
					t.Errorf("ordinary chat triggered a Pi Stop continuation: %s", out.String())
				}
			} else if out.Len() != 0 {
				var got map[string]any
				if err := json.Unmarshal(out.Bytes(), &got); err != nil {
					t.Fatal(err)
				}
				if got["decision"] == "block" {
					t.Errorf("ordinary chat blocked unrelated completion: %s", out.String())
				}
			}
			var pos int64
			if err := db.QueryRow(`SELECT pos FROM attention WHERE harness=? AND session='unrelated-work'`, harness).Scan(&pos); err != nil || pos != 0 {
				t.Fatalf("unshown Stop arrival consumed: pos=%d err=%v", pos, err)
			}
			out.Reset()
			if err := runHook(home, []string{harness}, strings.NewReader(`{"session_id":"unrelated-work","hook_event_name":"UserPromptSubmit"}`), &out); err != nil {
				t.Fatal(err)
			}
			if !strings.Contains(out.String(), "ordinary-chat") {
				t.Fatalf("next normal boundary lost unshown chat: %s", out.String())
			}
		})
	}
}

// An idle Pi session checks again at every write to the database files, so a
// check that finds nothing new must not write to them: each write was its own
// next wake, and marked every view of the open page as changed.
func TestHookCheckWithNothingNewWritesNothing(t *testing.T) {
	home, db := hookClaudeFixture(t)
	t.Setenv(client.BackgroundEnv, "")
	hook := func(event string) {
		t.Helper()
		var out bytes.Buffer
		if err := runHook(home, []string{"pi"}, strings.NewReader(`{"session_id":"P","hook_event_name":"`+event+`","pos":0,"has_pos":true}`), &out); err != nil {
			t.Fatal(err)
		}
	}
	check := func() { t.Helper(); hook("Idle") }
	state := func() string {
		t.Helper()
		var mark, version int64
		if err := db.QueryRow(`SELECT (SELECT max(seq) FROM view_dirty),data_version FROM pragma_data_version`).Scan(&mark, &version); err != nil {
			t.Fatal(err)
		}
		wal, err := os.Stat(filepath.Join(home, "agent.db-wal"))
		if err != nil {
			t.Fatal(err)
		}
		return fmt.Sprint(mark, version, wal.Size(), wal.ModTime().UnixNano())
	}
	seen := func() (pos, at int64) {
		t.Helper()
		if err := db.QueryRow(`SELECT pos,seen_at FROM attention WHERE harness='pi' AND session='P'`).Scan(&pos, &at); err != nil {
			t.Fatal(err)
		}
		return pos, at
	}
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := db.Exec(query, args...); err != nil {
			t.Fatal(err)
		}
	}
	hook("Ack") // the session has shown its first overview
	seen()
	before := state()
	for range 3 {
		check()
	}
	if after := state(); after != before {
		t.Fatalf("a check with nothing new wrote to the database: %s, then %s", before, after)
	}
	// Its last use is still kept, once a day, so an idle session is not forgotten.
	old := time.Now().Add(-25 * time.Hour).Unix()
	exec(`UPDATE attention SET seen_at=? WHERE session='P'`, old)
	check()
	if _, at := seen(); at <= old {
		t.Fatalf("last use not refreshed after a day: %d", at)
	}
	// Arrivals the check leaves out still move the position past them.
	exec(`INSERT INTO inbox(id,sender,ts,kind,body,received_at,read_at,state) VALUES('read-already','peer/desk',1,'message','x',unixepoch(),unixepoch(),'')`)
	was, _ := seen()
	check()
	if pos, _ := seen(); pos <= was {
		t.Fatalf("position stayed at %d after a new arrival", pos)
	}
}
