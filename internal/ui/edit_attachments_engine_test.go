package ui

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"

	"github.com/misunders2d/agentnet/internal/client"
	"github.com/misunders2d/agentnet/internal/testhub"
)

func TestBrowserEngineEditAttachments(t *testing.T) {
	node, err := exec.LookPath("node")
	if err != nil {
		t.Skip("node is not installed")
	}
	t.Setenv("AGENTNET_NOTIFY", "off")
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()

	dir := filepath.Join(t.TempDir(), "hub")
	hub := testhub.Start(t, dir, "127.0.0.1:0", "")
	alice, err := client.Join(ctx, filepath.Join(t.TempDir(), "alice"), testhub.BootstrapCode(t, dir), "laptop")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { alice.Close() })
	runDaemon(t, alice)
	if _, err := alice.CreatePerson(ctx, "Alice"); err != nil {
		t.Fatal(err)
	}
	code, err := alice.Invite(ctx, "dana", time.Hour, false)
	if err != nil {
		t.Fatal(err)
	}

	cfg, _ := json.Marshal(map[string]any{
		"base":  "https://" + hub.Addr,
		"code":  browserCode(t, code),
		"alice": alice.Address,
	})
	cmd := exec.CommandContext(ctx, node, "testdata/edit_attachments_engine_check.mjs")
	cmd.Env = append(os.Environ(),
		"NODE_EXTRA_CA_CERTS="+filepath.Join(dir, "tls.crt"),
		"AGENTNET_EDIT_ENGINE_CFG="+string(cfg),
	)
	stdin, err := cmd.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = stdin.Close()
		if cmd.ProcessState == nil {
			_ = cmd.Process.Kill()
			_ = cmd.Wait()
		}
		// Wait joins os/exec's stderr copier, including on early failures.
		if t.Failed() && stderr.Len() != 0 {
			t.Logf("engine stderr:\n%s", stderr.String())
		}
	})

	reader := bufio.NewReader(stdout)
	line, err := reader.ReadString('\n')
	if err != nil {
		t.Fatalf("read stage 1: %v", err)
	}
	var stage1 struct {
		Stage string `json:"stage"`
		Conv  string `json:"conv"`
		LID   string `json:"lid"`
	}
	if err := json.Unmarshal([]byte(line), &stage1); err != nil || stage1.Stage != "dana_edited" {
		t.Fatalf("unexpected stage1 %q: %v", line, err)
	}

	// Verify Go daemon Alice converged on browser Dana's rev 2 attachment edit.
	deadline := time.Now().Add(20 * time.Second)
	var danaMsg client.ConvMessage
	for {
		msgs, err := alice.ConversationMessages(stage1.Conv)
		if err == nil {
			for _, m := range msgs {
				if m.LID == stage1.LID && m.Edited && m.Revision == 2 && len(m.Attachments) == 2 &&
					m.Attachments[0].Name == "rep.txt" && m.Attachments[1].Name == "three.txt" {
					danaMsg = m
					break
				}
			}
		}
		if danaMsg.ID != "" {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("alice did not converge on browser attachment edit")
		}
		time.Sleep(40 * time.Millisecond)
	}
	rc, _, err := alice.OpenFileFrom(ctx, "in", danaMsg.ID, 0)
	if err != nil {
		t.Fatalf("alice open replaced file from browser: %v", err)
	}
	got0, _ := io.ReadAll(rc)
	rc.Close()
	if string(got0) != "content-rep" {
		t.Fatalf("alice got %q, want content-rep", got0)
	}
	if _, _, err := alice.OpenFileFrom(ctx, "in", danaMsg.ID, 2); err == nil {
		t.Fatal("alice must not open removed attachment slot")
	}

	// Go daemon Alice sends a textless file message and replaces its file keeping empty text.
	tmp := t.TempDir()
	p1 := filepath.Join(tmp, "alice-orig.txt")
	p2 := filepath.Join(tmp, "alice-replaced.txt")
	if err := os.WriteFile(p1, []byte("alice-orig-bytes"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p2, []byte("alice-replaced-bytes"), 0o600); err != nil {
		t.Fatal(err)
	}
	aSent, err := alice.SendConv(ctx, stage1.Conv, client.ConvOutgoing{
		Body:  "",
		Files: []client.OutgoingFile{{Path: p1}},
	})
	if err != nil {
		t.Fatalf("alice SendConv textless: %v", err)
	}
	aRef, err := alice.RefOf(stage1.Conv, aSent.ID, "out")
	if err != nil {
		t.Fatal(err)
	}
	zero := int64(0)
	specs := []client.ReviseFileSpec{{New: &client.OutgoingFile{Path: p2}}}
	if _, err := alice.ReviseWithFiles(ctx, aRef, "", &specs, &zero); err != nil {
		t.Fatalf("alice ReviseWithFiles textless: %v", err)
	}

	payload, _ := json.Marshal(map[string]string{"alice_lid": aSent.LID})
	if _, err := stdin.Write(append(payload, '\n')); err != nil {
		t.Fatal(err)
	}
	line2, err := reader.ReadString('\n')
	if err != nil {
		t.Fatalf("read stage 2: %v", err)
	}
	var stage2 struct {
		Stage string `json:"stage"`
	}
	if err := json.Unmarshal([]byte(line2), &stage2); err != nil || stage2.Stage != "done" {
		t.Fatalf("unexpected stage2 %q: %v", line2, err)
	}
	if err := cmd.Wait(); err != nil {
		t.Fatalf("engine check exited %v", err)
	}
}
