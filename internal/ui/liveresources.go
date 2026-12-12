package ui

import (
	"context"

	"github.com/misunders2d/agentnet/internal/client"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// ConversationResourceEditor exposes the single human-member group link edit.
type ConversationResourceEditor interface {
	SetConversationResources(context.Context, ConversationResourcesChange) (client.ConversationResources, error)
}

// Topic names the one scope the links replace: an exact topic id, or empty
// for group-wide links (MEL-914). Other scopes' links are kept as they are.
type ConversationResourcesChange struct {
	Conv   string                  `json:"conv"`
	Topic  string                  `json:"topic,omitempty"`
	Links  []protocol.ResourceLink `json:"links"`
	Rev    int64                   `json:"rev"`
	Writer string                  `json:"writer"`
}

func (l *Live) SetConversationResources(ctx context.Context, c ConversationResourcesChange) (client.ConversationResources, error) {
	ctx, cancel := context.WithTimeout(ctx, l.timeout)
	defer cancel()
	resources, err := l.a.SetConversationResources(ctx, c.Conv, c.Topic, c.Links, c.Rev, c.Writer)
	if err != nil {
		return resources, Refuse(sentence(err))
	}
	return resources, nil
}
