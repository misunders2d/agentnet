package client

import (
	"path/filepath"
	"strings"
	"testing"

	"github.com/misunders2d/agentnet/internal/envelope"
)

// TestWorkerPassLookupsStayNarrow guards what every worker pass asks: with a
// large store these three read 63 MB each time, on every Hub ping and change.
func TestWorkerPassLookupsStayNarrow(t *testing.T) {
	s, err := openStore(filepath.Join(t.TempDir(), "agent.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.db.Close()
	for _, c := range []struct {
		name, query string
		args        []any
		want        []string // the plan's table steps, in order
	}{
		{"waiting reply inputs", waitingReplyInputsQuery, []any{0}, []string{"SCAN x", "SEARCH b USING INDEX sqlite_autoindex_reply_receivers_1 (id=?)", "SEARCH i USING INDEX sqlite_autoindex_inbox_1 (id=?)"}},
		{"review notices", reviewNoticesQuery, []any{envelope.KindMessage, envelope.StatusReviewNotice}, []string{"SEARCH inbox USING INDEX inbox_direct_peer (conv=?)"}},
		{"settled reviews", settledReviewsQuery, []any{envelope.SubStatus, envelope.SubDecision}, []string{"SEARCH s USING INDEX inbox_direct_peer (conv=?)", "SEARCH d USING INDEX sqlite_autoindex_outbox_1 (id=?)"}},
	} {
		plan := queryPlan(t, s.db.DB, recordedQuery{c.query, c.args})
		at := 0
		for _, step := range c.want {
			i := strings.Index(plan[at:], step)
			if i < 0 {
				t.Errorf("%s: no %q in order in the plan:\n%s", c.name, step, plan)
				break
			}
			at += i + len(step)
		}
	}
}
