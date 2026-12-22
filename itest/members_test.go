package itest

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// lastMembersLine is the daemon's latest "hub members: …" log line.
func lastMembersLine(c *cli, log string) string {
	data, _ := os.ReadFile(filepath.Join(c.dir, log))
	last := ""
	for l := range strings.SplitSeq(string(data), "\n") {
		if _, rest, ok := strings.Cut(l, "hub members: "); ok {
			last = rest
		}
	}
	return last
}

func waitMembersLine(t *testing.T, c *cli, log, want string) {
	t.Helper()
	waitFor(t, log+": "+want, func() bool { return lastMembersLine(c, log) == want })
}

// memberLine is address's line in `agentnet members` output.
func memberLine(c *cli, home, address string) string {
	for l := range strings.SplitSeq(c.run("--home", home, "members"), "\n") {
		if strings.HasPrefix(l, address+"  ") {
			return l
		}
	}
	return ""
}

// TestCLIMembers: someone joins the Hub and the others' running daemons are
// told, without knowing the new address; presence follows the newcomer's
// daemon; a daemon that was offline gets the current list when it
// reconnects; a revoked member disappears and can no longer list; and being
// listed records no key, approval or grant.
func TestCLIMembers(t *testing.T) {
	c := buildCLI(t)
	addr := freeAddr(t)
	c.start("hub.log", "hub", "serve", "--data", "hub", "--listen", addr)
	waitFile(t, filepath.Join(c.dir, "hub", "bootstrap-invite.txt"))
	code, _ := os.ReadFile(filepath.Join(c.dir, "hub", "bootstrap-invite.txt"))
	c.run("--home", "alice", "join", "--agent", "laptop", strings.TrimSpace(string(code)))
	c.run("--home", "bob", "join", "--agent", "desk", c.run("--home", "alice", "admin", "invite", "--raw", "bob"))
	c.start("alice.log", "--home", "alice", "daemon")
	stopBob := c.start("bob.log", "--home", "bob", "daemon")
	waitMembersLine(t, c, "bob.log", "2 listed, 2 connected")

	c.run("--home", "vit", "join", "--agent", "desk", c.run("--home", "alice", "admin", "invite", "--raw", "vitalii"))
	waitMembersLine(t, c, "bob.log", "3 listed, 2 connected")
	out := c.run("--home", "bob", "members")
	lines := strings.Split(out, "\n")
	if len(lines) != 3 || !strings.HasPrefix(lines[0], "vitalii/desk  offline  joined ") || !strings.Contains(out, "bob/desk  connected  joined ") || !strings.HasSuffix(memberLine(c, "bob", "bob/desk"), "(this agent)") {
		t.Fatalf("members:\n%s", out)
	}

	stopVit := c.start("vit.log", "--home", "vit", "daemon")
	waitMembersLine(t, c, "bob.log", "3 listed, 3 connected")
	stopVit()
	waitMembersLine(t, c, "bob.log", "3 listed, 2 connected")
	if l := memberLine(c, "bob", "vitalii/desk"); !strings.Contains(l, "  reconnecting  ") {
		t.Fatalf("after the newcomer's daemon stopped: %q", l)
	}

	// Bob is offline while carol joins; his daemon learns of her on reconnect.
	stopBob()
	c.run("--home", "carol", "join", "--agent", "desk", c.run("--home", "alice", "admin", "invite", "--raw", "carol"))
	c.start("bob2.log", "--home", "bob", "daemon")
	waitMembersLine(t, c, "bob2.log", "4 listed, 2 connected")

	c.run("--home", "alice", "admin", "revoke", "vitalii/desk")
	waitMembersLine(t, c, "bob2.log", "3 listed, 2 connected")
	if memberLine(c, "bob", "vitalii/desk") != "" {
		t.Fatal("revoked member still listed")
	}
	if out, err := c.try("--home", "vit", "members"); err == nil {
		t.Fatalf("a revoked member listed the members: %s", out)
	}

	db := openDB(t, filepath.Join(c.dir, "bob", "agent.db"))
	for _, table := range []string{"peers", "approvals", "task_grants"} {
		var n int
		if err := db.QueryRow(`SELECT count(*) FROM ` + table + ` WHERE address IN ('vitalii/desk', 'carol/desk')`).Scan(&n); err != nil || n != 0 {
			t.Fatalf("%s: %d rows for listed members (%v)", table, n, err)
		}
	}
}
