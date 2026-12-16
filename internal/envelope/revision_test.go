package envelope

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/misunders2d/agentnet/internal/protocol"
)

func TestCapControlV2ImpliesCapControl(t *testing.T) {
	v2 := protocol.CapsRecord{Caps: []string{protocol.CapControlV2}}
	if !v2.Reads(protocol.CapControlV2) {
		t.Fatal("ctl4 must read ctl4")
	}
	if !v2.Reads(protocol.CapControl) {
		t.Fatal("ctl4 must imply ctl3")
	}
	v1 := protocol.CapsRecord{Caps: []string{protocol.CapControl}}
	if !v1.Reads(protocol.CapControl) {
		t.Fatal("ctl3 must read ctl3")
	}
	if v1.Reads(protocol.CapControlV2) {
		t.Fatal("ctl3 must not imply ctl4")
	}
}

func TestRevisionFilesValidation(t *testing.T) {
	id := strings.Repeat("1", 32)
	refID := strings.Repeat("2", 32)
	fp := "01234567-89abcdef-01234567-89abcdef"
	sha1 := strings.Repeat("b", 64)
	sha2 := strings.Repeat("c", 64)
	blob := Blob{ID: strings.Repeat("d", 32), Size: 40, SHA256: strings.Repeat("e", 64)}

	base := func(body string, atts []Attachment) Inner {
		return Inner{
			V:           Version3,
			ID:          id,
			From:        "alice/laptop",
			To:          "bob/laptop",
			TS:          1700000000,
			Kind:        KindMessage,
			Sub:         SubRevision,
			Body:        body,
			Ref:         &Ref{ID: refID, Fingerprint: fp},
			Attachments: atts,
		}
	}

	// Legacy ctl3 revision (Files omitted): valid with text, invalid with attachments or blank text.
	if err := checkVersion3(base(`{"rev":1,"text":"updated"}`, nil)); err != nil {
		t.Fatalf("legacy text revision rejected: %v", err)
	}
	if err := checkVersion3(base(`{"rev":1,"text":"   "}`, nil)); err == nil {
		t.Fatal("legacy blank text revision should fail")
	}
	if err := checkVersion3(base(`{"rev":1,"text":"updated"}`, []Attachment{{Name: "a.txt", Size: 5, SHA256: sha1, Blob: blob}})); err == nil {
		t.Fatal("legacy revision carrying attachments must fail")
	}
	if err := checkVersion3(base(`{"rev":1,"text":"updated","files":null}`, nil)); err == nil {
		t.Fatal("explicit files:null must fail")
	}

	// File-only edit (blank text + >=1 file) with kept file + new blob: valid.
	files := []RevisionFile{
		{Name: "kept.png", Size: 10, SHA256: sha1},
		{Name: "added.pdf", Size: 20, SHA256: sha2},
	}
	body, _ := json.Marshal(Revision{Rev: 2, Text: "", Files: &files})
	if err := checkVersion3(base(string(body), []Attachment{{Name: "added.pdf", Size: 20, SHA256: sha2, Blob: blob}})); err != nil {
		t.Fatalf("valid file-only revision rejected: %v", err)
	}
	if !RevisionHasFiles(string(body)) {
		t.Fatal("RevisionHasFiles should be true")
	}
	if RevisionHasFiles(`{"rev":1,"text":"plain"}`) {
		t.Fatal("RevisionHasFiles should be false for legacy revision")
	}

	// Remove all files while keeping non-blank text: valid.
	empty := []RevisionFile{}
	bodyEmpty, _ := json.Marshal(Revision{Rev: 3, Text: "text only now", Files: &empty})
	if err := checkVersion3(base(string(bodyEmpty), nil)); err != nil {
		t.Fatalf("remove-all-files with text rejected: %v", err)
	}
	if !RevisionHasFiles(string(bodyEmpty)) {
		t.Fatal("empty files slice still counts as RevisionHasFiles")
	}

	// Blank text + empty files: invalid.
	bodyBlankEmpty, _ := json.Marshal(Revision{Rev: 3, Text: "   ", Files: &empty})
	if err := checkVersion3(base(string(bodyBlankEmpty), nil)); err == nil {
		t.Fatal("blank text with empty files must fail")
	}

	// Unreferenced attachment blob not in Files: invalid.
	if err := checkVersion3(base(string(body), []Attachment{{Name: "sneaky.bin", Size: 99, SHA256: strings.Repeat("9", 64), Blob: blob}})); err == nil {
		t.Fatal("unreferenced attachment blob must fail")
	}

	// Too many files (> MaxAttachments): invalid.
	tooMany := make([]RevisionFile, MaxAttachments+1)
	for i := range tooMany {
		tooMany[i] = RevisionFile{Name: "f.txt", Size: 1, SHA256: sha1}
	}
	bodyTooMany, _ := json.Marshal(Revision{Rev: 4, Text: "many", Files: &tooMany})
	if err := checkVersion3(base(string(bodyTooMany), nil)); err == nil {
		t.Fatal("revision exceeding MaxAttachments must fail")
	}

	// Bad filename / bad sha256: invalid.
	badName := []RevisionFile{{Name: "../escape.txt", Size: 5, SHA256: sha1}}
	bodyBadName, _ := json.Marshal(Revision{Rev: 5, Text: "x", Files: &badName})
	if err := checkVersion3(base(string(bodyBadName), nil)); err == nil {
		t.Fatal("path traversal filename in revision must fail")
	}
	badHash := []RevisionFile{{Name: "ok.txt", Size: 5, SHA256: "not-a-hash"}}
	bodyBadHash, _ := json.Marshal(Revision{Rev: 5, Text: "x", Files: &badHash})
	if err := checkVersion3(base(string(bodyBadHash), nil)); err == nil {
		t.Fatal("invalid sha256 in revision must fail")
	}
}
