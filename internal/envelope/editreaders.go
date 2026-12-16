package envelope

import "github.com/misunders2d/agentnet/internal/protocol"

// ValidEditReaders checks the bounded canonical list. Ingress must separately
// authenticate the original author and the same-person recipient.
func ValidEditReaders(readers []string) bool {
	if len(readers) == 0 || len(readers) > protocol.MaxGroupMembers {
		return false
	}
	for i, hash := range readers {
		if !protocol.ValidHash(hash) || i > 0 && readers[i-1] >= hash {
			return false
		}
	}
	return true
}
