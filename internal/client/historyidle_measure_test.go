package client

import (
	"bufio"
	"fmt"
	"os"
	"strconv"
	"strings"
	"testing"
	"time"
)

// procRead is this process's read() byte and call counters (Linux
// /proc/self/io rchar and syscr). SQLite reads its pages with pread, so these
// count what a turn reads from the store, cached or not.
func procRead(t *testing.T) (bytes, calls int64) {
	t.Helper()
	f, err := os.Open("/proc/self/io")
	if err != nil {
		t.Skip("needs Linux /proc/self/io:", err)
	}
	defer f.Close()
	s := bufio.NewScanner(f)
	for s.Scan() {
		k, v, ok := strings.Cut(s.Text(), ": ")
		if !ok {
			continue
		}
		n, _ := strconv.ParseInt(strings.TrimSpace(v), 10, 64)
		switch k {
		case "rchar":
			bytes = n
		case "syscr":
			calls = n
		}
	}
	return bytes, calls
}

// TestMeasureIdleHistoryTurn reports what one idle historyTurn reads on a
// large synthetic store: tens of thousands of outbox carriers with inline
// envelopes of the owner's size (~4.6 KB), three own devices and thousands
// of read marks. It is a measurement, not a gate: set
// AGENTNET_IDLE_MEASURE=1 (and TMPDIR on a disk with ~1 GB free) to run it.
func TestMeasureIdleHistoryTurn(t *testing.T) {
	if os.Getenv("AGENTNET_IDLE_MEASURE") == "" {
		t.Skip("measurement: set AGENTNET_IDLE_MEASURE=1")
	}
	carriers, marks := 30000, 5000
	if v, err := strconv.Atoi(os.Getenv("AGENTNET_IDLE_CARRIERS")); err == nil && v > 0 {
		carriers = v
	}
	w, phone, _, ids := historyCatchupFixture(t, 1)
	a := w.alice
	ctx := tctx(t)
	for i := 0; ; i++ {
		more, err := a.pageByHand(ctx, phone.Self())
		if err != nil {
			t.Fatal(err)
		}
		if !more || i > 50 {
			break
		}
	}
	stop := runAgent(t, a)
	tablet, awaited, _ := linkPhone(t, a, "measure-tablet")
	request := pendingLink(t, a)
	stop()
	if err := a.DecideLink(ctx, request.ID, true); err != nil {
		t.Fatal(err)
	}
	if result := <-awaited; result.err != nil {
		t.Fatal(result.err)
	}
	me, _, err := a.store.selfPerson(a.Address)
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 200; i++ {
		turnsByHand(a)
		if !a.historyStep(ctx) {
			break
		}
	}
	// Synthetic carriers: delivered history copies and read-sync carriers,
	// each with an inline envelope stored before its state column.
	devs := []string{phone.Self().Fingerprint(), tablet.Self().Fingerprint()}
	addrs := []string{phone.Address, tablet.Address}
	if _, err = a.store.db.Exec(`WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i+1 FROM n WHERE i+1<?)
INSERT INTO outbox(id,recipient,recipient_fp,body,envelope,state,created_at,conv,sub)
SELECT 'syn-'||i, CASE i%2 WHEN 0 THEN ? ELSE ? END, CASE i%2 WHEN 0 THEN ? ELSE ? END, '{}', hex(randomblob(2300)), 'delivered', 1, 'syn-conv-'||(i%50), CASE WHEN i%5=0 THEN 'read-sync' ELSE 'history' END FROM n`, carriers, addrs[0], addrs[1], devs[0], devs[1]); err != nil {
		t.Fatal(err)
	}
	if _, err = a.store.db.Exec(`WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i+1 FROM n WHERE i+1<?)
INSERT INTO history_copies(recipient_fp,conv,author,lid,hash,carrier,source_dir,source_id)
SELECT ?, 'syn-conv-'||(i%50), 'syn-author', 'syn-lid-'||i, 'h', 'syn-'||i, 'in', 'syn-src-'||i FROM n WHERE i%5!=0 AND i%2=0`, carriers, devs[0]); err != nil {
		t.Fatal(err)
	}
	if _, err = a.store.db.Exec(`WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i+1 FROM n WHERE i+1<?)
INSERT INTO read_marks(owner,conv,fingerprint,lid) SELECT ?, '', ?, lower(hex(randomblob(16))) FROM n`, marks, me.info.Person, w.bob.Self().Fingerprint()); err != nil {
		t.Fatal(err)
	}
	// Every mark already has a delivered carrier per reader, 64 to a carrier,
	// in random carrier order as real marks arrive.
	readCarriers := carriers / 5
	for k, fp := range devs {
		if _, err = a.store.db.Exec(`INSERT OR REPLACE INTO read_mark_copies(owner,recipient_fp,conv,fingerprint,lid,carrier)
SELECT owner, ?, conv, fingerprint, lid, 'syn-'||(5*((abs(random()) % ?)/2*2+?)) FROM read_marks WHERE owner=?`, fp, readCarriers, k, me.info.Person); err != nil {
			t.Fatal(err)
		}
	}
	if _, err = a.store.db.Exec(`PRAGMA wal_checkpoint(TRUNCATE)`); err != nil {
		t.Fatal(err)
	}
	var size int64
	if err = a.store.db.QueryRow(`SELECT page_count*page_size FROM pragma_page_count, pragma_page_size`).Scan(&size); err != nil {
		t.Fatal(err)
	}
	t.Logf("store %.0f MB, %d synthetic carriers, %d read marks, 3 own devices", float64(size)/1e6, carriers, marks)

	turn := func(label string, n int) {
		t.Helper()
		for i := 0; i < n; i++ {
			turnsByHand(a)
			a.convWork.take()
			b0, c0 := procRead(t)
			started := time.Now()
			a.historyTurn(ctx)
			b1, c1 := procRead(t)
			due := a.convWork.bits.Load()&convHistory != 0
			t.Logf("%-34s #%d: read %7.1f MB in %6d calls, %6.1f ms, history due after: %v", label, i+1, float64(b1-b0)/1e6, c1-c0, float64(time.Since(started).Microseconds())/1e3, due)
		}
	}
	a.convWork.historyDeferred = nil // evidence wake: deferred sweep restarts
	turn("idle, first turn after evidence", 1)
	turn("idle, steady", 3)
	for i := 0; i < 2; i++ {
		b0, c0 := procRead(t)
		started := time.Now()
		if _, err := a.syncReadMarks(); err != nil {
			t.Fatal(err)
		}
		b1, c1 := procRead(t)
		t.Logf("%-34s #%d: read %7.1f MB in %6d calls, %6.1f ms", "  of which syncReadMarks", i+1, float64(b1-b0)/1e6, c1-c0, float64(time.Since(started).Microseconds())/1e3)
	}

	// The owner's stuck case: a copied source whose bytes now differ from
	// its retained ledger hash, with its carrier expired.
	var carrier string
	if err = a.store.db.QueryRow(`SELECT carrier FROM history_copies WHERE recipient_fp=? AND source_id=?`, devs[0], ids[0]).Scan(&carrier); err != nil {
		t.Fatal(err)
	}
	if _, err = a.store.db.Exec(`UPDATE outbox SET state='expired' WHERE id=?`, carrier); err != nil {
		t.Fatal(err)
	}
	if _, err = a.store.db.Exec(`UPDATE inbox SET body='conflicting source bytes' WHERE id=?`, ids[0]); err != nil {
		t.Fatal(err)
	}
	a.convWork.historyDeferred = nil
	turn("retained-ledger conflict, per wake", 4)
	fmt.Fprintln(os.Stderr) // keep go test -v output readable
}
