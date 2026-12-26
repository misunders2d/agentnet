package protocol

import (
	"encoding/json"
	"strings"
	"testing"
)

// A request is version 2 with its agent, so a device that knows only messages
// (version 1) never seals one again as a message, and neither says the other.
func TestParseScheduleViewAsk(t *testing.T) {
	id, hash := strings.Repeat("a", 32), strings.Repeat("b", 64)
	message := ScheduleView{V: 1, ID: id, Rev: 1, Conv: hash, Body: "words", Due: 1800000000, Timezone: "UTC", Persons: []string{id}, PIDs: []string{}}
	request := message
	request.V, request.Ask = 2, &ScheduleAsk{PID: id, Kind: "question", Host: "bob/desk", HostKey: "aaaaaaaa-bbbbbbbb-cccccccc-dddddddd"}
	parse := func(v ScheduleView) error { b, _ := json.Marshal(v); _, err := ParseScheduleView(b); return err }
	if err := parse(message); err != nil {
		t.Fatal(err)
	}
	if err := parse(request); err != nil {
		t.Fatal(err)
	}
	for name, change := range map[string]func(*ScheduleView){
		"a message as version 2": func(v *ScheduleView) { v.Ask = nil },
		"a request as version 1": func(v *ScheduleView) { v.V = 1 },
		"an unknown version":     func(v *ScheduleView) { v.V = 3 },
		"an answer":              func(v *ScheduleView) { v.Ask.Kind = "answer" },
		"no agent":               func(v *ScheduleView) { v.Ask.PID = "" },
		"no host":                func(v *ScheduleView) { v.Ask.Host = "bob" },
		"no host key":            func(v *ScheduleView) { v.Ask.HostKey = "" },
		"a bad send group":       func(v *ScheduleView) { v.Ask.SendGroup = "x" },
		"a reply it hides":       func(v *ScheduleView) { v.ReplyTo = id },
	} {
		v, ask := request, *request.Ask
		v.Ask = &ask
		change(&v)
		if parse(v) == nil {
			t.Errorf("%s was read", name)
		}
	}
}
