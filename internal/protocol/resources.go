package protocol

import (
	"encoding/json"
	"errors"
	"net/url"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"
)

// ResourceLink is a human member's named link, not provider access or an action.
// Topic scopes it to one topic of the group (MEL-914); empty is group-wide,
// shown in Main and every topic, which is every legacy link.
type ResourceLink struct {
	Name  string `json:"name"`
	URL   string `json:"url"`
	Topic string `json:"topic,omitempty"`
}

// CapConversationResources gates the links extension of inert topic metadata.
const CapConversationResources = "res1"

// CapTopicResources (res2) also reads topic-scoped links. It takes res1's
// advertised slot and implies res1 (CapsRecord.Reads), as tss2 and rem3 do;
// older readers reject the unknown topic key, so a register holding a
// scoped link waits for res2 instead of being quarantined.
const CapTopicResources = "res2"

// ScopedResourceLinks reports whether links hold a topic-scoped link, the
// shape only res2 readers parse.
func ScopedResourceLinks(links []ResourceLink) bool {
	for _, link := range links {
		if link.Topic != "" {
			return true
		}
	}
	return false
}

const MaxConversationResourceBytes = 64 << 10

func ValidateResourceLinks(links []ResourceLink) error {
	for _, link := range links {
		if link.Name == "" || strings.TrimSpace(link.Name) != link.Name || !utf8.ValidString(link.Name) || strings.ContainsFunc(link.Name, unicode.IsControl) {
			return errors.New("resource name must be nonempty text without surrounding whitespace or control characters")
		}
		if link.Topic != "" && !ValidID(link.Topic) {
			return errors.New("resource topic must be an exact topic id")
		}
		if strings.TrimSpace(link.URL) != link.URL || !utf8.ValidString(link.URL) || strings.ContainsFunc(link.URL, unicode.IsControl) {
			return errors.New("resource URL must be an absolute HTTP(S) link without surrounding whitespace or control characters")
		}
		u, err := url.Parse(link.URL)
		if err != nil || u.Hostname() == "" || u.User != nil || !strings.EqualFold(u.Scheme, "https") && !strings.EqualFold(u.Scheme, "http") {
			return errors.New("resource URL must be an absolute HTTP(S) link without credentials")
		}
		if strings.Contains(u.Hostname(), "%") {
			return errors.New("resource URL must not contain an IPv6 zone")
		}
		if port := u.Port(); port != "" {
			n, err := strconv.Atoi(port)
			if err != nil || n > 65535 {
				return errors.New("resource URL port is outside the valid range")
			}
		}
	}
	encoded, err := json.Marshal(links)
	if err != nil || len(encoded) > MaxConversationResourceBytes {
		return errors.New("shared resource links exceed the metadata size limit")
	}
	return nil
}
