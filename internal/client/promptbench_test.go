package client

import (
	"context"
	"database/sql"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// TestPromptReadyBenchmark measures claim -> native input written for a
// conversation agent's turns on a large synthetic store while a stand-in for
// history work keeps the reader and the writer busy. Opt-in (slow, large):
//
//	AGENTNET_PROMPT_BENCH=1 [AGENTNET_PROMPT_BENCH_MB=400] [AGENTNET_PROMPT_BENCH_TURNS=40] \
//	  go test ./internal/client -run TestPromptReadyBenchmark -v -count=1 -timeout 0
//
// The store is synthetic: real rows of this conversation cloned with new ids
// (Bezos's room shape: 1,025 inbox and 2,557 outbox rows, 249 controls, some
// files), plus padded outbox/inbox filler in other conversations up to the
// target size. The history stand-in is not historyTurn: one goroutine pages
// through the whole outbox on the reader back to back (500 rows a read),
// another holds the writer for a 2,000-row scan about once a second. (A
// whole-outbox scan per read made a 400 MB turn outlast three minutes before
// and after: it measures the scan, not the prompt.)
func TestPromptReadyBenchmark(t *testing.T) {
	if os.Getenv("AGENTNET_PROMPT_BENCH") == "" {
		t.Skip("opt-in: AGENTNET_PROMPT_BENCH=1")
	}
	targetMB := benchEnvInt("AGENTNET_PROMPT_BENCH_MB", 400)
	turns := benchEnvInt("AGENTNET_PROMPT_BENCH_TURNS", 40)

	st := installWarmHarness(t, "claude", "0")
	w := newWorld(t, "")
	runAgent(t, w.alice)
	var logMu sync.Mutex
	var inputs []string // job id: worker elapsed ms, in order
	inputRE := regexp.MustCompile(`^\S+ (\S+): native input sent: worker_elapsed_ms=(\d+)`)
	w.bob.Logf = func(format string, args ...any) {
		line := fmt.Sprintf(format, args...)
		if os.Getenv("AGENTNET_PROMPT_BENCH_LOG") != "" {
			t.Log(line)
		}
		if m := inputRE.FindStringSubmatch(line); m != nil {
			logMu.Lock()
			inputs = append(inputs, m[1]+" "+m[2])
			logMu.Unlock()
		}
	}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { w.bob.Run(ctx, RunOptions{}); close(done) }()
	t.Cleanup(func() { cancel(); <-done })
	persons(t, w.alice, w.bob)
	conv := newDM(t, w.alice, w.bob)
	for _, body := range []string{"deploy failed at step 3", "logs are in the ticket", "unrelated: lunch?"} {
		if _, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: body}); err != nil {
			t.Fatal(err)
		}
	}
	eventually(t, "bob to hold the history", func() bool { return len(convBodies(t, w.bob, conv)) == 3 })
	msgs, _ := w.alice.ConversationMessages(conv)
	var lids []string
	for _, m := range msgs {
		lids = append(lids, m.LID)
	}
	setResponder(t, w.bob, "claude", st.dir, time.Minute)
	pid := participate(t, w, conv, lids[:1], nil)
	// Seed rows to clone: a file-bearing message, bob's own sent message and
	// a reaction (a control row).
	file := filepath.Join(t.TempDir(), "seed.txt")
	if err := os.WriteFile(file, []byte("seed file"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: "seed with file", Files: []OutgoingFile{{Path: file}}}); err != nil {
		t.Fatal(err)
	}
	if _, err := w.bob.SendConv(tctx(t), conv, ConvOutgoing{Body: "seed sent by bob"}); err != nil {
		t.Fatal(err)
	}
	if _, err := w.alice.React(tctx(t), ControlRef{Conv: conv, ID: lids[1], Fingerprint: w.alice.Self().Fingerprint()}, "👍", false); err != nil {
		t.Fatal(err)
	}
	eventually(t, "seed rows at bob", func() bool {
		var files, sent, controls int
		db := w.bob.store.db
		db.QueryRow(`SELECT count(*) FROM attachments a JOIN inbox i ON i.id=a.message_id WHERE i.conv=?`, conv).Scan(&files)
		db.QueryRow(`SELECT count(*) FROM outbox WHERE conv=? AND body='seed sent by bob'`, conv).Scan(&sent)
		db.QueryRow(`SELECT count(*) FROM inbox WHERE conv=? AND ref_id IS NOT NULL`, conv).Scan(&controls)
		return files > 0 && sent > 0 && controls > 0
	})
	// First turn: the session exists and its process is kept warm.
	convAsk(t, w.alice, conv, pid, "first turn")
	pool := warmPoolOf(t, w.bob)
	eventually(t, "kept warm", func() bool { return pool.idleCount() == 1 })

	start := time.Now()
	benchSynthesize(t, w.bob, conv, targetMB)
	var pages, size int64
	w.bob.store.db.QueryRow(`PRAGMA page_count`).Scan(&pages)
	w.bob.store.db.QueryRow(`PRAGMA page_size`).Scan(&size)
	var inN, outN, ctlN, fileN int
	db := w.bob.store.db
	db.QueryRow(`SELECT count(*) FROM inbox WHERE conv=? AND ref_id IS NULL`, conv).Scan(&inN)
	db.QueryRow(`SELECT count(*) FROM outbox WHERE conv=?`, conv).Scan(&outN)
	db.QueryRow(`SELECT count(*) FROM inbox WHERE conv=? AND ref_id IS NOT NULL`, conv).Scan(&ctlN)
	db.QueryRow(`SELECT count(*) FROM attachments a JOIN inbox i ON i.id=a.message_id WHERE i.conv=?`, conv).Scan(&fileN)
	t.Logf("store: %d MB (%d pages); room: inbox %d, outbox %d, controls %d, files %d; built in %v", pages*size>>20, pages, inN, outN, ctlN, fileN, time.Since(start).Round(time.Millisecond))

	if os.Getenv("AGENTNET_PROMPT_BENCH_DEBUG") != "" {
		q, err := w.alice.AskAgent(tctx(t), pid, envelope.KindQuestion, "debug turn")
		if err != nil {
			t.Fatal(err)
		}
		time.Sleep(5 * time.Second)
		rows, _ := db.Query(`SELECT id,kind,state,coalesce(detail,''),attempts FROM inbox WHERE kind IN ('question','task') ORDER BY rowid DESC LIMIT 5`)
		for rows.Next() {
			var id, kind, state, detail string
			var n int
			rows.Scan(&id, &kind, &state, &detail, &n)
			t.Logf("debug %s %s %s %q %d (asked %s)", id, kind, state, detail, n, q.ID)
		}
		rows.Close()
	}
	stopLoad := benchHistoryLoad(t, w.bob)
	defer stopLoad()

	elapsed := func(before int) []string {
		logMu.Lock()
		defer logMu.Unlock()
		return slices.Clone(inputs[before:])
	}
	run := func(mode string) []time.Duration {
		var out []time.Duration
		for i := range turns {
			if mode == "cold" {
				pool.discardIdle("benchmark cold turn")
				benchWait(t, "no idle process", func() bool { return pool.idleCount() == 0 })
			}
			logMu.Lock()
			before := len(inputs)
			logMu.Unlock()
			var files []OutgoingFile
			if mode == "files" {
				path := filepath.Join(t.TempDir(), fmt.Sprintf("turn-%d.txt", i))
				if err := os.WriteFile(path, []byte(strings.Repeat("x", 4096)), 0o600); err != nil {
					t.Fatal(err)
				}
				files = append(files, OutgoingFile{Path: path})
			}
			if _, err := w.alice.SendConv(tctx(t), conv, ConvOutgoing{Body: fmt.Sprintf("new chat line %s %d", mode, i)}); err != nil {
				t.Fatal(err)
			}
			q, err := w.alice.AskAgent(tctx(t), pid, envelope.KindQuestion, fmt.Sprintf("%s turn %d", mode, i), files...)
			if err != nil {
				t.Fatal(err)
			}
			// The measured interval ends at bob's native input; the answer's
			// round trip under this load can outlast eventually's bound.
			benchAnswered(t, w.alice, conv, q.ID)
			got := elapsed(before)
			if len(got) != 1 {
				t.Fatalf("%s turn %d: native input lines %v", mode, i, got)
			}
			_, ms, _ := strings.Cut(got[0], " ")
			n, _ := strconv.Atoi(ms)
			out = append(out, time.Duration(n)*time.Millisecond)
			t.Logf("TURN %s %d %dms", mode, i, n)
		}
		return out
	}
	for _, mode := range []string{"warm", "cold", "files"} {
		if mode != "cold" {
			// Back to a warm process before measuring warm turns.
			q, err := w.alice.AskAgent(tctx(t), pid, envelope.KindQuestion, "rewarm "+mode)
			if err != nil {
				t.Fatal(err)
			}
			benchAnswered(t, w.alice, conv, q.ID)
			benchWait(t, "kept warm", func() bool { return pool.idleCount() == 1 })
		}
		d := run(mode)
		t.Logf("%s", benchSummary(mode, d))
	}
}

func lit(s string) string { return "'" + strings.ReplaceAll(s, "'", "''") + "'" }

func benchAnswered(t *testing.T, a *Agent, conv, id string) {
	t.Helper()
	benchWait(t, "the answer to "+id, func() bool {
		lid, _ := groupReplyLID(a.store.db, conv, id)
		_, n := convMsg(t, a, conv, func(m ConvMessage) bool {
			return (m.Kind == envelope.KindAnswer || m.Kind == envelope.KindResult) && (m.ReplyTo == id || lid != "" && m.ReplyTo == lid)
		})
		return n == 1
	})
}

func benchWait(t *testing.T, what string, ok func() bool) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Minute)
	for !ok() {
		if time.Now().After(deadline) {
			t.Fatalf("benchmark: timed out waiting for %s", what)
		}
		time.Sleep(50 * time.Millisecond)
	}
}

func benchEnvInt(name string, def int) int {
	if v, err := strconv.Atoi(os.Getenv(name)); err == nil && v > 0 {
		return v
	}
	return def
}

func benchSummary(mode string, d []time.Duration) string {
	s := slices.Clone(d)
	slices.Sort(s)
	q := func(p float64) time.Duration {
		i := int(p*float64(len(s))+0.999999) - 1
		return s[max(0, min(i, len(s)-1))]
	}
	var slow []string
	for _, v := range d {
		if v >= 50*time.Millisecond {
			slow = append(slow, v.String())
		}
	}
	return fmt.Sprintf("RESULT %-5s n=%d p50=%v p95=%v p99=%v max=%v >=50ms: %d %v", mode, len(s), q(0.50), q(0.95), q(0.99), s[len(s)-1], len(slow), slow)
}

// benchSynthesize clones this conversation's real rows (new ids) into Bezos's
// room shape and pads the store with other conversations' rows.
func benchSynthesize(t *testing.T, a *Agent, conv string, targetMB int) {
	t.Helper()
	db := a.store.db
	cols := func(table string) []string {
		rows, err := db.Query(`SELECT name FROM pragma_table_info(?)`, table)
		if err != nil {
			t.Fatal(err)
		}
		defer rows.Close()
		var out []string
		for rows.Next() {
			var n string
			rows.Scan(&n)
			out = append(out, n)
		}
		return out
	}
	inCols, outCols, fileCols := cols("inbox"), cols("outbox"), cols("attachments")
	clone := func(tx *sql.Tx, table string, all []string, set map[string]string, where string, args ...any) {
		t.Helper()
		if table == "inbox" {
			if _, ok := set["arrival"]; !ok {
				set["arrival"] = "NULL"
			}
		}
		sel := make([]string, len(all))
		for i, c := range all {
			if v, ok := set[c]; ok {
				sel[i] = v
			} else {
				sel[i] = c
			}
		}
		q := `INSERT INTO ` + table + `(` + strings.Join(all, ",") + `) SELECT ` + strings.Join(sel, ",") + ` FROM ` + table + ` WHERE ` + where + ` LIMIT 1`
		if _, err := tx.Exec(q, args...); err != nil {
			t.Fatalf("clone %s: %v\n%s", table, err, q)
		}
	}
	var seedIn, seedFile, seedOut, seedCtl string
	db.QueryRow(`SELECT id FROM inbox WHERE conv=? AND ref_id IS NULL AND coalesce(sub,'')='' AND body LIKE '%deploy failed%'`, conv).Scan(&seedIn)
	db.QueryRow(`SELECT i.id FROM inbox i JOIN attachments a ON a.message_id=i.id WHERE i.conv=?`, conv).Scan(&seedFile)
	db.QueryRow(`SELECT id FROM outbox WHERE conv=? AND body='seed sent by bob'`, conv).Scan(&seedOut)
	db.QueryRow(`SELECT id FROM inbox WHERE conv=? AND ref_id IS NOT NULL`, conv).Scan(&seedCtl)
	if seedIn == "" || seedFile == "" || seedOut == "" || seedCtl == "" {
		t.Fatal("benchmark seed rows missing", seedIn, seedFile, seedOut, seedCtl)
	}
	tx, err := db.DB.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	baseMS := time.Now().Add(-30 * 24 * time.Hour).UnixMilli()
	var roomLIDs []string
	for i := range 1025 {
		id := protocol.NewID()
		roomLIDs = append(roomLIDs, id)
		seed := seedIn
		if i%20 == 0 {
			seed = seedFile
		}
		ms := baseMS + int64(i)*1000
		clone(tx, "inbox", inCols, map[string]string{"id": lit(id), "lid": lit(id), "body": "body||' #" + strconv.Itoa(i) + " '||hex(randomblob(120))", "received_ms": strconv.FormatInt(ms, 10), "received_at": strconv.FormatInt(ms/1000, 10)}, "id=?", seed)
		if seed == seedFile {
			clone(tx, "attachments", fileCols, map[string]string{"message_id": lit(id)}, "message_id=?", seedFile)
		}
	}
	for i := range 2557 {
		id := protocol.NewID()
		ms := baseMS + int64(i)*400
		set := map[string]string{"id": lit(id), "lid": lit(id), "body": "body||' #" + strconv.Itoa(i) + " '||hex(randomblob(120))", "created_ms": strconv.FormatInt(ms, 10), "created_at": strconv.FormatInt(ms/1000, 10), "envelope": "json_set(envelope,'$.pad',hex(randomblob(1500)))"}
		if i < 2537 {
			// Older than the agent's acceptance (Bezos: about 20 of the
			// room's rows are its live context).
			set["rowid"] = strconv.Itoa(-1 - i)
		} else {
			set["rowid"] = "NULL"
		}
		clone(tx, "outbox", append([]string{"rowid"}, outCols...), set, "id=?", seedOut)
	}
	for i := range 249 {
		id := protocol.NewID()
		clone(tx, "inbox", inCols, map[string]string{"id": lit(id), "lid": lit(id), "ref_id": lit(roomLIDs[i*4])}, "id=?", seedCtl)
	}
	// Filler in other conversations up to the target size.
	var pages, size int64
	for n := 0; ; n++ {
		if n%500 == 0 {
			tx.QueryRow(`PRAGMA page_count`).Scan(&pages)
			tx.QueryRow(`PRAGMA page_size`).Scan(&size)
			if pages*size>>20 >= int64(targetMB) {
				break
			}
		}
		other := "filler" + strconv.Itoa(n%40)
		id := protocol.NewID()
		if n%5 == 0 {
			clone(tx, "inbox", inCols, map[string]string{"id": lit(id), "lid": lit(id), "conv": lit(other), "body": "body||hex(randomblob(1200))"}, "id=?", seedIn)
		} else {
			clone(tx, "outbox", outCols, map[string]string{"id": lit(id), "lid": lit(id), "conv": lit(other), "envelope": "json_set(envelope,'$.pad',hex(randomblob(2300)))"}, "id=?", seedOut)
		}
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	if _, err := db.DB.Exec(`ANALYZE`); err != nil {
		t.Fatal(err)
	}
}

// benchHistoryLoad is the stand-in for history work: paged reads keep the
// reader busy; the writer is held for a short scan once a second.
func benchHistoryLoad(t *testing.T, a *Agent) (stop func()) {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	var wg sync.WaitGroup
	var readerScans, writerScans atomic.Int64
	wg.Add(2)
	go func() {
		defer wg.Done()
		// A paged history pass, as history work reads: one page per read,
		// cycling through the whole outbox, back to back on the reader.
		var after int64
		for ctx.Err() == nil {
			var n, b, last int64
			if a.store.db.QueryRowContext(ctx, `SELECT count(*),coalesce(sum(length(envelope)),0),coalesce(max(rowid),0) FROM (SELECT rowid,envelope FROM outbox WHERE rowid>? ORDER BY rowid LIMIT 500)`, after).Scan(&n, &b, &last) == nil {
				readerScans.Add(1)
				after = last
				if n < 500 {
					after = math.MinInt64
				}
			}
		}
	}()
	go func() {
		defer wg.Done()
		tick := time.NewTicker(time.Second)
		defer tick.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-tick.C:
			}
			tx, err := a.store.db.DB.BeginTx(ctx, nil)
			if err != nil {
				continue
			}
			var n int64
			if tx.QueryRow(`SELECT count(*) FROM (SELECT envelope FROM outbox ORDER BY rowid DESC LIMIT 2000) WHERE envelope LIKE '%zz-never%'`).Scan(&n) == nil {
				writerScans.Add(1)
			}
			tx.Rollback()
		}
	}()
	return func() {
		cancel()
		wg.Wait()
		t.Logf("history stand-in: %d reader scans, %d writer holds", readerScans.Load(), writerScans.Load())
	}
}
