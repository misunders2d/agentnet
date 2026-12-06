package client

import (
	"net/http"
	"sync"
	"testing"

	"github.com/misunders2d/agentnet/internal/protocol"
)

// holdDirectoryRead keeps reader's Hub directory reads of address waiting
// until the returned release (also run at cleanup), so a test can check a
// state before the reader learns, for example, that address was revoked.
func holdDirectoryRead(t *testing.T, w *world, reader *Agent, address string) func() {
	t.Helper()
	label, name, err := protocol.SplitAddress(address)
	if err != nil {
		t.Fatal(err)
	}
	path := "/v1/agents/" + label + "/" + name
	gate := make(chan struct{})
	w.hub.SetHold(func(r *http.Request) {
		if r.Method == http.MethodGet && r.URL.Path == path && r.Header.Get(protocol.HeaderAgent) == reader.Address {
			select {
			case <-gate:
			case <-r.Context().Done():
			}
		}
	})
	var once sync.Once
	release := func() { once.Do(func() { w.hub.SetHold(nil); close(gate) }) }
	t.Cleanup(release)
	return release
}
