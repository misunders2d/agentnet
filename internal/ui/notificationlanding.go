package ui

import (
	"errors"
	"net/http"

	"github.com/misunders2d/agentnet/internal/client"
)

func (s *Server) notificationLanding(w http.ResponseWriter, r *http.Request) {
	p, ok := s.p.(interface {
		NotificationLanding(id, conv, direction string) (client.NativeNotification, error)
	})
	if !ok {
		http.NotFound(w, r)
		return
	}
	q := r.URL.Query()
	n, err := p.NotificationLanding(q.Get("id"), q.Get("conv"), q.Get("dir"))
	if errors.Is(err, client.ErrNoMessage) {
		http.NotFound(w, r)
		return
	}
	if err != nil {
		writeErr(w, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, struct {
		Title string `json:"title"`
		Body  string `json:"body"`
	}{n.Title, n.Body})
}
