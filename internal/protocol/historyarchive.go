package protocol

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"strings"
	"unicode/utf8"
)

// CapHistoryArchive reads large gzip-compressed encrypted own-device history
// archive parts. ha2 replaces ha1 (50-entry uncompressed chunks): a device
// that advertises only ha1 gets the existing per-message carriers instead.
const CapHistoryArchive = "ha2"

// A linked device's history copy moves as a few large parts, as Signal's and
// WhatsApp's linked-device transfers do, not as 50-message pieces. Each part
// is one gzip-compressed JSON chunk, then age-encrypted as an ordinary file
// attachment. MaxHistoryArchivePart bounds the compressed attachment (its
// signed plaintext size); MaxHistoryArchivePlaintext bounds the decompressed
// JSON, enforced while inflating. Both bound a phone importer's memory.
const (
	HistoryArchiveFormat       = "agentnet-history-v2"
	MaxHistoryArchiveEntries   = 5000
	MaxHistoryArchivePlaintext = 16 << 20
	MaxHistoryArchivePart      = 16 << 20
	// HistoryArchiveWindow is how many parts may be in flight to one device
	// at once (uploading, queued or held by the relay) instead of waiting
	// for each part's receipt before packing the next.
	HistoryArchiveWindow = 4
)

// HistoryArchive is the signed, encrypted descriptor of one archive attachment.
// The envelope binds its sender and exact recipient. This record grants no
// authority: clients still require current verified own-human roster members.
type HistoryArchive struct {
	V      int    `json:"v"`
	Person string `json:"person"`
	Roster string `json:"roster"`
	Count  int    `json:"count"`
	Format string `json:"format"`
}

func ParseHistoryArchive(data []byte) (HistoryArchive, error) {
	var r HistoryArchive
	if len(data) > 4096 || !utf8.Valid(data) || decodeStrictJSON(data, &r) != nil || r.V != 1 ||
		!ValidID(r.Person) || !ValidHash(r.Roster) || r.Count < 1 || r.Count > MaxHistoryArchiveEntries || r.Format != HistoryArchiveFormat {
		return r, errors.New("history archive: invalid owner, format or count")
	}
	return r, nil
}

// On-demand history pages (MEL-646). A page is an ordinary version 1 archive
// part of plain history text from one conversation, at most
// MaxHistoryPageEntries entries and MaxHistoryPagePlaintext bytes. Its
// conversation and the signed send seconds of its oldest and newest entries
// ride in the part's attachment name, inside the signed and encrypted
// descriptor: no reader validates that name, so a reader that does not know
// pages imports the part eagerly as before, and no capability is spent (every
// advertised slot is taken, MaxAdvertisedCaps). A reader that knows pages
// catalogs the page and acknowledges its descriptor at once, leaving the
// ciphertext on the Hub until the chat needs it, as Telegram fetches a
// getHistory page only when the chat view asks for one.
const (
	MaxHistoryPageEntries   = 200
	MaxHistoryPagePlaintext = 1 << 20
	historyPagePrefix       = "agentnet-history-page."
	historyPageSuffix       = ".json.gz"
)

// HistoryPage is a page's catalog entry, as its attachment name carries it.
type HistoryPage struct {
	Conv  string `json:"conv"`
	First int64  `json:"first"`
	Last  int64  `json:"last"`
}

func (p HistoryPage) valid() bool {
	return p.Conv != "" && len(p.Conv) <= 256 && utf8.ValidString(p.Conv) && p.First > 0 && p.Last >= p.First
}

// HistoryPageName is the attachment name of a page part.
func HistoryPageName(p HistoryPage) (string, error) {
	if !p.valid() {
		return "", errors.New("history page: invalid range")
	}
	data, err := json.Marshal(p)
	if err != nil {
		return "", err
	}
	return historyPagePrefix + base64.RawURLEncoding.EncodeToString(data) + historyPageSuffix, nil
}

// ParseHistoryPageName reads a page part's attachment name; ok is false for
// an eager part's name ("agentnet-history-v2.json.gz") or any other name.
func ParseHistoryPageName(name string) (p HistoryPage, ok bool) {
	if !strings.HasPrefix(name, historyPagePrefix) || !strings.HasSuffix(name, historyPageSuffix) || len(name) > 512 {
		return p, false
	}
	data, err := base64.RawURLEncoding.DecodeString(strings.TrimSuffix(strings.TrimPrefix(name, historyPagePrefix), historyPageSuffix))
	if err != nil || decodeStrictJSON(data, &p) != nil || !p.valid() {
		return HistoryPage{}, false
	}
	return p, true
}
