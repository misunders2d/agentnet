package client

import "testing"

// Agents are told to write the emotion, the model report and the optional
// reaction and topic lines at the end, and write them in any order. None may
// stay in the chat, and the model report never does (December 24, 2026).
func TestReplyEndingsInAnyOrder(t *testing.T) {
	const report = `AGENTNET-RUNTIME: {"model":"stub-1"}`
	for _, in := range []string{
		"done\n\nreaction: 👌\n" + report + "\nemotion: calm",
		"done\n\nreaction: 👌\nemotion: calm\n" + report,
		"done\n" + report + "\n\nemotion: calm\nreaction: 👌\n",
		"done\nemotion: calm\n" + report + "\nreaction: 👌",
	} {
		body, model := reportedModel(in)
		text, emotion := replyEmotion(orderTrailers(body))
		text, reaction, _ := splitTrailers(text, "done")
		if text != "done" || emotion != "calm" || model.Model != "stub-1" || reaction == nil || reaction.emoji != "👌" {
			t.Errorf("%q: text %q emotion %q model %q reaction %v", in, text, emotion, model.Model, reaction)
		}
	}
	for _, in := range []string{"reaction: 👌 is what I sent\nthe end", "emotion: calm\nis a line", "just text", ""} {
		if got := orderTrailers(in); got != in {
			t.Errorf("%q became %q", in, got)
		}
	}
	if body, model := reportedModel("done\nAGENTNET-RUNTIME: {broken\nemotion: calm"); body != "done\nemotion: calm" || model.Model != "" {
		t.Errorf("an unreadable report stays private: %q %q", body, model.Model)
	}
}
