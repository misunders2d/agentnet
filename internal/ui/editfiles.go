package ui

import (
	"github.com/misunders2d/agentnet/internal/client"
	"github.com/misunders2d/agentnet/internal/envelope"
)

// EditAttachment names one slot in an edited message's ordered attachment list
// (MEL-913): either Keep (an index into the message's current visible
// attachments) or File (a staged upload ID on desktop/Android, or a staged
// object in the browser engine). Exactly one is set.
type EditAttachment struct {
	Keep *int   `json:"keep,omitempty"`
	File string `json:"file,omitempty"`
}

func (l *Live) takeEditAttachments(items []EditAttachment) ([]client.ReviseFileSpec, func(), error) {
	discardNamed := func() {
		var ids []string
		for _, it := range items {
			if it.File != "" {
				ids = append(ids, it.File)
			}
		}
		l.DiscardFiles(ids)
	}
	if len(items) > envelope.MaxAttachments {
		discardNamed()
		return nil, func() {}, Refuse("One message takes at most 8 files.")
	}
	var stagedIDs []string
	for _, it := range items {
		hasKeep := it.Keep != nil
		hasFile := it.File != ""
		if hasKeep == hasFile {
			discardNamed()
			return nil, func() {}, Refuse("Each edited file must either keep an existing file or attach a new file.")
		}
		if hasKeep && *it.Keep < 0 {
			discardNamed()
			return nil, func() {}, Refuse("Invalid existing file index.")
		}
		if hasFile {
			stagedIDs = append(stagedIDs, it.File)
		}
	}
	taken, cleanup, err := l.takeStaged(stagedIDs)
	if err != nil {
		return nil, func() {}, err
	}
	specs := make([]client.ReviseFileSpec, len(items))
	next := 0
	for i, it := range items {
		if it.Keep != nil {
			idx := *it.Keep
			specs[i] = client.ReviseFileSpec{Keep: &idx}
		} else {
			f := taken[next]
			next++
			specs[i] = client.ReviseFileSpec{New: &f}
		}
	}
	return specs, cleanup, nil
}
