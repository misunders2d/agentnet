package protocol

import (
	"encoding/json"
	"strings"
	"testing"
)

// MEL-914: a link's topic is empty (group-wide, every legacy link) or an
// exact topic id; legacy links keep their exact encoded bytes.
func TestResourceLinkTopicScope(t *testing.T) {
	topic := strings.Repeat("a", 32)
	if err := ValidateResourceLinks([]ResourceLink{{Name: "A", URL: "https://example.com", Topic: topic}}); err != nil {
		t.Fatal(err)
	}
	for _, bad := range []string{"main", strings.Repeat("A", 32), strings.Repeat("a", 31)} {
		if ValidateResourceLinks([]ResourceLink{{Name: "A", URL: "https://example.com", Topic: bad}}) == nil {
			t.Fatalf("topic %q accepted", bad)
		}
	}
	raw, _ := json.Marshal([]ResourceLink{{Name: "A", URL: "https://example.com"}, {Name: "B", URL: "https://example.org", Topic: topic}})
	if string(raw) != `[{"name":"A","url":"https://example.com"},{"name":"B","url":"https://example.org","topic":"`+topic+`"}]` {
		t.Fatalf("encoded %s", raw)
	}
	if ScopedResourceLinks([]ResourceLink{{Name: "A", URL: "https://example.com"}}) || !ScopedResourceLinks([]ResourceLink{{Name: "B", URL: "https://example.org", Topic: topic}}) {
		t.Fatal("scoped detection")
	}
	if !(CapsRecord{Caps: []string{CapTopicResources}}).Reads(CapConversationResources) || (CapsRecord{Caps: []string{CapConversationResources}}).Reads(CapTopicResources) {
		t.Fatal("res2 must imply res1, never the reverse")
	}
}
