package protocol

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestHistoryArchiveManifestStrictBounds(t *testing.T) {
	r := HistoryArchive{V: 1, Person: NewID(), Roster: strings.Repeat("a", 64), Count: 1, Format: HistoryArchiveFormat}
	for _, count := range []int{1, MaxHistoryArchiveEntries} {
		r.Count = count
		data, _ := json.Marshal(r)
		if _, err := ParseHistoryArchive(data); err != nil {
			t.Fatal(err)
		}
	}
	for name, change := range map[string]func(*HistoryArchive){
		"version":   func(r *HistoryArchive) { r.V = 2 },
		"owner":     func(r *HistoryArchive) { r.Person = "wrong" },
		"roster":    func(r *HistoryArchive) { r.Roster = "wrong" },
		"empty":     func(r *HistoryArchive) { r.Count = 0 },
		"count":     func(r *HistoryArchive) { r.Count = MaxHistoryArchiveEntries + 1 },
		"format":    func(r *HistoryArchive) { r.Format = "other" },
		"v1 format": func(r *HistoryArchive) { r.Format = "agentnet-history-v1" },
	} {
		t.Run(name, func(t *testing.T) {
			n := r
			change(&n)
			data, _ := json.Marshal(n)
			if _, err := ParseHistoryArchive(data); err == nil {
				t.Fatal("invalid manifest accepted")
			}
		})
	}
	data, _ := json.Marshal(r)
	for _, invalid := range [][]byte{append(data, []byte(` {}`)...), append(data[:len(data)-1], []byte(`,"extra":true}`)...), []byte(strings.Repeat(" ", 4097)), {0xff}} {
		if _, err := ParseHistoryArchive(invalid); err == nil {
			t.Fatal("non-strict manifest accepted")
		}
	}
}

// historyPageVector is shared with internal/ui/testdata/historyarchive_check.mjs:
// the browser reads the page catalog name exactly as Go writes it.
const historyPageVector = "agentnet-history-page.eyJjb252IjoiYzEvw6kiLCJmaXJzdCI6NSwibGFzdCI6OX0.json.gz"

func TestHistoryPageName(t *testing.T) {
	p := HistoryPage{Conv: "c1/é", First: 5, Last: 9}
	name, err := HistoryPageName(p)
	if err != nil || name != historyPageVector {
		t.Fatalf("name %q %v, want %q", name, err, historyPageVector)
	}
	if got, ok := ParseHistoryPageName(name); !ok || got != p {
		t.Fatalf("parse %+v %v", got, ok)
	}
	for _, bad := range []string{
		"agentnet-history-v2.json.gz",
		"agentnet-history-page..json.gz",
		"agentnet-history-page.eyJjb252IjoiYzEiLCJmaXJzdCI6NSwibGFzdCI6NH0.json.gz",         // last < first
		"agentnet-history-page.eyJjb252IjoiYzEiLCJmaXJzdCI6NSwibGFzdCI6OSwieCI6MX0.json.gz", // unknown field
		"agentnet-history-page.eyJjb252IjoiIiwiZmlyc3QiOjUsImxhc3QiOjl9.json.gz",            // empty conv
		"agentnet-history-page." + strings.Repeat("A", 600) + ".json.gz",                    // too long
	} {
		if _, ok := ParseHistoryPageName(bad); ok {
			t.Fatalf("accepted %q", bad)
		}
	}
	if _, err := HistoryPageName(HistoryPage{Conv: "c", First: 0, Last: 1}); err == nil {
		t.Fatal("named a page without a send time")
	}
}

// A browser source names its pages with wire.historyPageName; this literal is
// that function's output, so Go readers catalog browser pages exactly.
func TestHistoryPageNameFromBrowser(t *testing.T) {
	const name = "agentnet-history-page.eyJjb252IjoiZzE6w5xuw69jb2RlIGNoYXQvw5ciLCJmaXJzdCI6MTcwMDAwMDAwMCwibGFzdCI6MTc5NzYzMTUyOX0.json.gz"
	want := HistoryPage{Conv: "g1:Ünïcode chat/×", First: 1700000000, Last: 1797631529}
	got, ok := ParseHistoryPageName(name)
	if !ok || got != want {
		t.Fatalf("browser page name parsed as %+v %v", got, ok)
	}
	if again, err := HistoryPageName(want); err != nil || again != name {
		t.Fatalf("Go names the same page %q %v", again, err)
	}
}
