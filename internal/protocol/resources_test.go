package protocol

import (
	"encoding/json"
	"testing"
)

// MEL-914: resource links keep exact legacy bytes (scope lives on the envelope's
// Topic field so each scope converges independently); res2 implies res1.
func TestResourceLinkTopicScope(t *testing.T) {
	if err := ValidateResourceLinks([]ResourceLink{{Name: "A", URL: "https://example.com"}}); err != nil {
		t.Fatal(err)
	}
	raw, _ := json.Marshal([]ResourceLink{{Name: "A", URL: "https://example.com"}, {Name: "B", URL: "https://example.org"}})
	if string(raw) != `[{"name":"A","url":"https://example.com"},{"name":"B","url":"https://example.org"}]` {
		t.Fatalf("encoded %s", raw)
	}
	if !(CapsRecord{Caps: []string{CapTopicResources}}).Reads(CapConversationResources) || (CapsRecord{Caps: []string{CapConversationResources}}).Reads(CapTopicResources) {
		t.Fatal("res2 must imply res1, never the reverse")
	}
}
