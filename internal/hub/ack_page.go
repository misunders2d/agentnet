package hub

import (
	"database/sql"
	"errors"
	"net/http"

	"github.com/misunders2d/agentnet/internal/protocol"
)

// ackPage runs the same recipient and state checks as an individual ACK.
// Unknown and other recipients' IDs are indistinguishable and inert. One
// rollback leaves the whole page replayable, including its receipt events.
func (h *Hub) ackPage(w http.ResponseWriter, caller, state string, ids []string) {
	for _, id := range ids {
		if !protocol.ValidID(id) {
			writeError(w, http.StatusBadRequest, "", "invalid receipt id")
			return
		}
	}
	senders := make(map[string]bool)
	var found []string
	err := h.store.writeMessage(false, func(tx *sql.Tx) error {
		for _, id := range ids {
			_, sender, changed, err := setDispositionIn(tx, id, caller, state, nil)
			if errors.Is(err, errNotFound) {
				continue
			}
			if err != nil {
				return err
			}
			found = append(found, id)
			if changed {
				senders[sender] = true
			}
		}
		return nil
	})
	if errors.Is(err, errRevoked) {
		writeError(w, http.StatusForbidden, protocol.CodeRevoked, err.Error())
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "", "storage error")
		return
	}
	if len(found) != 0 {
		h.streams.received(caller)
	}
	if len(senders) != 0 {
		h.streams.notify(caller)
	}
	for sender := range senders {
		h.streams.notify(sender)
	}
	for _, id := range found {
		h.waiters.notify(id)
	}
	writeJSON(w, http.StatusOK, protocol.AckPageResult{Processed: ids})
}
