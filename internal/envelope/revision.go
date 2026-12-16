package envelope

import (
	"bytes"
	"encoding/json"
	"errors"
	"strings"
	"unicode/utf8"

	"github.com/misunders2d/agentnet/internal/protocol"
)

// RevisionFile names one attachment in a revision's complete ordered file list
// (MEL-913). Bytes come from this revision's own Attachments (if newly added or
// replaced), an earlier admitted revision of the same target, or the original
// message itself.
type RevisionFile struct {
	Name   string `json:"name"`
	Size   int64  `json:"size"`
	SHA256 string `json:"sha256"`
}

const maxRevisionFileName = 255

// ParseRevision strictly decodes and validates a SubRevision control payload.
// Legacy text-only revisions omit "files" (Files == nil) and require non-blank
// text. File-aware revisions include "files" (an array, possibly empty) and
// require non-blank text or at least one file (requires protocol.CapControlV2).
func ParseRevision(body string) (Revision, error) {
	var raw map[string]json.RawMessage
	if err := json.Unmarshal([]byte(body), &raw); err != nil {
		return Revision{}, errors.New("malformed revision")
	}
	if f, present := raw["files"]; present && string(bytes.TrimSpace(f)) == "null" {
		return Revision{}, errors.New("malformed revision")
	}
	dec := json.NewDecoder(strings.NewReader(body))
	dec.DisallowUnknownFields()
	var r Revision
	if dec.Decode(&r) != nil || dec.More() || r.Rev <= 0 || len(r.Text) > MaxRevisionBytes || !utf8.ValidString(r.Text) {
		return Revision{}, errors.New("malformed revision")
	}
	if r.Files == nil {
		if strings.TrimSpace(r.Text) == "" {
			return Revision{}, errors.New("malformed revision")
		}
		return r, nil
	}
	files := *r.Files
	if len(files) > MaxAttachments || (len(files) == 0 && strings.TrimSpace(r.Text) == "") {
		return Revision{}, errors.New("malformed revision")
	}
	for _, f := range files {
		if !validRevisionFile(f) {
			return Revision{}, errors.New("malformed revision")
		}
	}
	return r, nil
}

func validRevisionFile(f RevisionFile) bool {
	if f.Name == "" || f.Name == "." || f.Name == ".." || len(f.Name) > maxRevisionFileName || !utf8.ValidString(f.Name) || f.Size < 0 || !protocol.ValidHash(f.SHA256) {
		return false
	}
	return strings.IndexFunc(f.Name, func(r rune) bool { return r < 0x20 || r == 0x7f || r == '/' || r == '\\' }) < 0
}

// checkRevisionEnvelope validates a SubRevision's payload and verifies that
// every attached blob manifest corresponds to an entry in Revision.Files.
func checkRevisionEnvelope(in Inner) error {
	r, err := ParseRevision(in.Body)
	if err != nil {
		return err
	}
	if r.Files == nil {
		if len(in.Attachments) != 0 {
			return errors.New("malformed revision")
		}
		return nil
	}
	for _, a := range in.Attachments {
		matched := false
		for _, f := range *r.Files {
			if a.SHA256 == f.SHA256 && a.Size == f.Size {
				matched = true
				break
			}
		}
		if !matched {
			return errors.New("malformed revision")
		}
	}
	return nil
}

// RevisionHasFiles reports whether body is a file-aware revision (Files != nil)
// that requires protocol.CapControlV2 (ctl4) on the reader.
func RevisionHasFiles(body string) bool {
	r, err := ParseRevision(body)
	return err == nil && r.Files != nil
}
