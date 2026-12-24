package client

import (
	"slices"
	"strings"

	"github.com/misunders2d/agentnet/internal/envelope"
)

const topicClosurePromptText = "Answering one request or finishing its task does not close this conversation topic. Never infer topic closure from a successful answer or from having nothing more to report. Add `topic: done` only when the requester explicitly asks to close or end the topic; otherwise leave it open for follow-up.\n"
const topicPromptText = topicClosurePromptText + "The optional topic and reaction lines may appear in either order at the end.\n"

// splitTrailers accepts each optional trailer once, in either order. A close
// is a display hint on a successful nonempty reply, never work authority.
// A proposal loses its formatting trailers but never closes the topic.
func splitTrailers(text, status string) (string, *reactionChoice, bool) {
	text = strings.TrimRight(text, " \t\r\n")
	var reaction *reactionChoice
	done, topicSeen := false, false
	for n := 0; n < 2; n++ {
		i := strings.LastIndexByte(text, '\n')
		line := text[i+1:]
		rest := ""
		if i >= 0 {
			rest = strings.TrimSpace(text[:i])
		}
		if rest == "" {
			break
		}
		if strings.EqualFold(strings.TrimSpace(line), "topic: done") && !topicSeen && (status == envelope.StatusDone || status == envelope.StatusProposal) {
			text = rest
			topicSeen, done = true, status == envelope.StatusDone
			continue
		}
		if reaction == nil {
			next, choice := splitReaction(text)
			if choice != nil {
				text = next
				reaction = choice
				continue
			}
		}
		break
	}
	return text, reaction, done
}

// trailerRank is the place of one of the lines an agent ends its reply with,
// 0 for any other line.
func trailerRank(line string) int {
	line = strings.TrimSpace(line)
	name, _, found := strings.Cut(line, ":")
	switch {
	case strings.HasPrefix(line, runtimeReportMarker), strings.HasPrefix(line, modelReportMarker):
		return 3
	case found && strings.EqualFold(strings.TrimSpace(name), "emotion"):
		return 2
	case strings.EqualFold(line, "topic: done"), reactionOnly(line) != nil:
		return 1
	}
	return 0
}

// orderTrailers puts the lines an agent ends its reply with in the order they
// are read: topic and reaction, emotion, model report. Each is asked for as
// the last line, so agents write them in any order; one out of place would
// stay in the chat with those above it.
func orderTrailers(text string) string {
	lines := strings.Split(strings.TrimRight(text, " \t\r\n"), "\n")
	var ends []string
	n := len(lines)
	for ; n > 0; n-- {
		if strings.TrimSpace(lines[n-1]) == "" {
			continue
		}
		if trailerRank(lines[n-1]) == 0 {
			break
		}
		ends = append(ends, strings.TrimSpace(lines[n-1]))
	}
	if len(ends) < 2 {
		return text
	}
	slices.Reverse(ends)
	slices.SortStableFunc(ends, func(a, b string) int { return trailerRank(a) - trailerRank(b) })
	return strings.Join(append(lines[:n:n], ends...), "\n")
}
