package ui

import (
	"os"
	"testing"
)

// Chat with opens only this exact agent's open chat, a loading room is never
// read as "no chat", and the Agents page counts one person once
// (testdata/agent_chat_existing_check.cjs).
func TestAgentChatExistingAndPermissionsLine(t *testing.T) {
	if _, err := os.Stat("web/node_modules/esbuild"); err != nil {
		t.Skip("installed pinned frontend compiler required")
	}
	runNodeCheck(t, "testdata/agent_chat_existing_check.cjs")
}
