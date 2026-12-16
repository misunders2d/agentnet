//go:build !windows

package client

import (
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
)

func TestReadContextFileRejectsSpecialDevicesAndPipes(t *testing.T) {
	dir := t.TempDir()
	fifo := filepath.Join(dir, "pipe.ctx")
	if err := syscall.Mkfifo(fifo, 0600); err != nil {
		t.Fatalf("mkfifo: %v", err)
	}
	if _, err := readContextFile(fifo); err == nil || !strings.Contains(err.Error(), "not a regular file") {
		t.Fatalf("FIFO accepted or wrong error: %v", err)
	}
	fifoLink := filepath.Join(dir, "pipe-link.ctx")
	if err := os.Symlink(fifo, fifoLink); err != nil {
		t.Fatal(err)
	}
	if _, err := readContextFile(fifoLink); err == nil || !strings.Contains(err.Error(), "not a regular file") {
		t.Fatalf("symlink to FIFO accepted: %v", err)
	}

	w := newWorld(t, "")
	if err := w.bob.SetResponder(&Responder{Harness: "claude", Dir: dir, Context: []string{fifo}}); err == nil || !strings.Contains(err.Error(), "not a regular file") {
		t.Fatalf("SetResponder accepted FIFO: %v", err)
	}

	if _, err := os.Stat("/dev/zero"); err == nil {
		if _, err := readContextFile("/dev/zero"); err == nil || !strings.Contains(err.Error(), "not a regular file") {
			t.Fatalf("/dev/zero accepted: %v", err)
		}
		zeroLink := filepath.Join(dir, "zero-link.ctx")
		if err := os.Symlink("/dev/zero", zeroLink); err != nil {
			t.Fatal(err)
		}
		if _, err := readContextFile(zeroLink); err == nil || !strings.Contains(err.Error(), "not a regular file") {
			t.Fatalf("symlink to /dev/zero accepted: %v", err)
		}
		if err := w.bob.SetResponder(&Responder{Harness: "claude", Dir: dir, Context: []string{"/dev/zero"}}); err == nil || !strings.Contains(err.Error(), "not a regular file") {
			t.Fatalf("SetResponder accepted /dev/zero: %v", err)
		}
	}
}
