package client

import (
	"crypto/sha256"
	"slices"

	"github.com/misunders2d/agentnet/internal/protocol"
)

// agentContextDelivery records what an owned run has already been given for
// one exact conversation message and author.
//
// Delivery facts belong only to this owned run. Indexing by the exact message
// and author keeps warm and mid-run delta checks O(1) without a cursor cap.
// Refs in admittedAgentContext remain selection/organization evidence, not
// proof that file bytes were delivered.
type agentContextDelivery struct {
	Revision int64
	Deleted  bool
	TextHash [sha256.Size]byte
	Files    []string
}

type agentContextCursor map[protocol.GrantRef]agentContextDelivery

func contextRef(m ConvMessage) protocol.GrantRef {
	key := m.Key
	if m.ExcerptPID != "" {
		key = m.Claimed
	}
	return protocol.GrantRef{LID: m.LID, Fingerprint: key}
}

func (c agentContextCursor) clone() agentContextCursor {
	next := make(agentContextCursor, len(c))
	for ref, d := range c {
		d.Files = slices.Clone(d.Files)
		next[ref] = d
	}
	return next
}

func (c agentContextCursor) textSent(m ConvMessage) bool {
	d, ok := c[contextRef(m)]
	return ok && d.Revision == m.Revision && d.Deleted == m.Deleted && d.TextHash == sha256.Sum256([]byte(m.Controls.Shown(m.Body)))
}

func (c agentContextCursor) fileSent(m ConvMessage, f FileInfo) bool {
	return slices.Contains(c[contextRef(m)].Files, f.SHA256+"/"+f.Name)
}

func (c agentContextCursor) noteText(m ConvMessage) {
	ref := contextRef(m)
	d := c[ref]
	d.Revision, d.Deleted = m.Revision, m.Deleted
	d.TextHash = sha256.Sum256([]byte(m.Controls.Shown(m.Body)))
	c[ref] = d
}

func (c agentContextCursor) noteFile(m ConvMessage, f FileInfo) {
	if !c.fileSent(m, f) {
		ref := contextRef(m)
		d := c[ref]
		d.Files = append(d.Files, f.SHA256+"/"+f.Name)
		c[ref] = d
	}
}
