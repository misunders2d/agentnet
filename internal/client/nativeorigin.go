package client

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strings"
)

// A request made from inside an assistant session returns to that session.
// The harness names its own session to the commands it runs (Claude Code:
// CLAUDE_CODE_SESSION_ID; Codex: CODEX_THREAD_ID; Antigravity:
// ANTIGRAVITY_CONVERSATION_ID), and that name counts only
// as the exact, active registration its own hooks made in this home, for the
// caller's own native profile, its session file path still that session's.
// Nothing else names it: no root or parent session, label or default. Pi and
// OMP export their own handle instead (CurrentReplySession). When the named
// session cannot receive the answer itself, the answer goes to this
// computer's inbox with a note; asking is never refused.
//
// This only chooses where the answer goes, like --reply-receiver
// session:HANDLE: it needs no view of the native process, which a harness
// sandbox hides from the commands it runs. Ownership of the native session,
// its lease and every receipt are proven again where the hooks register it
// and where AgentNet delivers to it.
const (
	ClaudeSessionEnv = "CLAUDE_CODE_SESSION_ID"
	CodexThreadEnv   = "CODEX_THREAD_ID"
	AgySessionEnv    = "ANTIGRAVITY_CONVERSATION_ID"
)

// sessionEnvs is each native harness's own session variable, the one table
// SessionHarness, HarnessSession and SessionEnvNames read.
var sessionEnvs = []struct{ harness, env string }{{"claude", ClaudeSessionEnv}, {"codex", CodexThreadEnv}, {"agy", AgySessionEnv}}

// SessionEnvNames are the native harnesses' session variables.
func SessionEnvNames() []string {
	names := make([]string, len(sessionEnvs))
	for i, e := range sessionEnvs {
		names[i] = e.env
	}
	return names
}

// ReplySessionEnv is the reply session handle a Pi or OMP session exports.
const ReplySessionEnv = "AGENTNET_REPLY_SESSION"

var (
	// ErrAmbiguousSession: several sessions are named here (one harness runs
	// inside another), so none of them can be taken as the one asking.
	ErrAmbiguousSession = errors.New("several agent sessions are named here (one harness runs inside another), so AgentNet cannot tell which one asked")
	// ErrInvalidSession: a harness session variable holds no session ID.
	ErrInvalidSession = errors.New("a harness session variable is not a session ID")
)

// SessionHarness names the native harness and session this process runs in,
// from that harness's own session variable. Nothing named is "" and no
// error (a plain shell, or a Pi or OMP session by ReplySessionEnv). A value
// that is no session ID is ErrInvalidSession; two harnesses named, or one
// with ReplySessionEnv, is ErrAmbiguousSession. Neither is ever a plain
// shell.
func SessionHarness(getenv func(string) string) (harness, session string, err error) {
	named := 0
	for _, e := range sessionEnvs {
		v := getenv(e.env)
		if v == "" {
			continue
		}
		if !validSessionID(v) {
			return "", "", fmt.Errorf("%w: %s", ErrInvalidSession, e.env)
		}
		harness, session = e.harness, v
		named++
	}
	if named > 1 || named == 1 && getenv(ReplySessionEnv) != "" {
		return "", "", ErrAmbiguousSession
	}
	return harness, session, nil
}

// HarnessSession is harness's own native session id from its session
// variable, "" when that harness names none; a value that is no session ID
// is ErrInvalidSession. A terminal inside another harness's (Codex run by
// Claude Code) carries both variables; once the speaking agent is known,
// only its own harness's variable names the session.
func HarnessSession(harness string, getenv func(string) string) (string, error) {
	for _, e := range sessionEnvs {
		if v := getenv(e.env); e.harness == harness && v != "" {
			if !validSessionID(v) {
				return "", fmt.Errorf("%w: %s", ErrInvalidSession, e.env)
			}
			return v, nil
		}
	}
	return "", nil
}

// validSessionID: 1 to 128 of [A-Za-z0-9._-], never "..".
func validSessionID(s string) bool {
	if len(s) == 0 || len(s) > 128 || strings.Contains(s, "..") {
		return false
	}
	for i := 0; i < len(s); i++ {
		c := s[i]
		if !('a' <= c && c <= 'z' || 'A' <= c && c <= 'Z' || '0' <= c && c <= '9' || c == '.' || c == '_' || c == '-') {
			return false
		}
	}
	return true
}

// NativeOriginReceiver is the reply receiver for a request made from native
// session of harness (SessionHarness), and a plain note to
// show the person when the answer cannot go to that session itself. It never
// refuses (MEL-537): a named session that is not a live receiver gets no
// receiver, so its answer lands in this computer's plain inbox, where every
// session's hooks announce it (attention.go), the app shows it and the
// asking command's wait prints it (AwaitReply). A plain command (no session
// named) gets neither a receiver nor a note.
//
// Claude Code is a receiver only while AgentNet's Claude channel drains this
// exact registration (it attached in this generation); without it the
// ordinary hooks announce the answer instead. Codex is one when its
// app-server registration still holds. Neither reads the session's file
// here: selection only chooses where the answer goes; ownership is proven at
// registration and at delivery. Antigravity registers no reply channel yet,
// so its answers always go to the inbox, with a note.
func (a *Agent) NativeOriginReceiver(harness, session string) (*ReplyReceiver, string) {
	switch harness {
	case "":
		return nil, ""
	case "claude":
		// Claude Code marks what it starts and names that session's own ID.
		if os.Getenv("CLAUDECODE") != "1" || os.Getenv(ClaudeSessionEnv) != session {
			return nil, InboxNote("this command was not started by Claude Code in that session")
		}
		projects, e := claudeProjectsDir()
		if e != nil {
			return nil, InboxNote("Claude Code's profile cannot be read: " + e.Error())
		}
		return a.claudeOrigin(session, projects)
	case "codex":
		home, e := codexHomeDir()
		if e != nil {
			return nil, InboxNote("Codex's home cannot be read: " + e.Error())
		}
		return a.codexOrigin(session, home)
	case "agy":
		return nil, InboxNote("an Antigravity session cannot receive answers itself yet; `agentnet dm wait ID` waits for one")
	}
	return nil, InboxNote(fmt.Sprintf("a %s session cannot receive answers itself yet; `agentnet dm wait ID` waits for one", harness))
}

// InboxNote says where an answer goes when no session receives it, and why.
func InboxNote(why string) string {
	return "the answer will come to this computer's AgentNet inbox: your agent sessions' hooks announce it and `agentnet conversation ID` shows it (" + why + ")"
}

// claudeOrigin is the receiver for Claude session sid asked from the profile
// whose projects directory is projects: its one active registration in this
// home, under that profile, its transcript path still that session's, with
// AgentNet's Claude channel draining it in this generation. Its owner token
// is not kept. Anything less is the inbox, with a note.
func (a *Agent) claudeOrigin(sid, projects string) (*ReplyReceiver, string) {
	r, e := a.originRegistration("claude", sid)
	if e != nil {
		return nil, InboxNote("this session has no exact AgentNet registration: " + e.Error())
	}
	if r.Claude == nil || r.Claude.Source != claudeChannelSource || r.Claude.Projects != projects {
		return nil, InboxNote("this session is registered under another Claude profile")
	}
	if e = r.Claude.checkFile(r.File, sid); e != nil {
		return nil, InboxNote(e.Error())
	}
	if r.ChannelGeneration != r.Generation {
		return nil, InboxNote("this session has no AgentNet Claude channel; the hooks announce the answer instead")
	}
	return &ReplyReceiver{Kind: "live_session", SessionHandle: r.Handle}, ""
}

// codexOrigin is the receiver for Codex thread sid asked from Codex home
// home: its one active registration in this home, made on that home's
// default daemon, which its own record still names, the rollout path still
// in that home. Its owner token is not kept. Anything less is the inbox,
// with a note.
func (a *Agent) codexOrigin(sid, home string) (*ReplyReceiver, string) {
	r, e := a.originRegistration("codex", sid)
	if e != nil {
		return nil, InboxNote("this thread has no exact AgentNet registration: " + e.Error())
	}
	if r.Codex == nil || r.Codex.Home != home || r.Codex.Endpoint != codexEndpoint(home) {
		return nil, InboxNote("this thread is registered under another Codex home")
	}
	p, e := codexDaemonRecordIn(home)
	if e != nil || p.PID != r.Codex.PID || p.Identity.Boot != r.Codex.Boot || p.Identity.Ticks != r.Codex.Ticks {
		return nil, InboxNote("the Codex daemon that registered this thread is no longer the one recorded in its home")
	}
	if file, e := codexRolloutIn(*r.Codex, r.File); e != nil || file != r.File {
		return nil, InboxNote("the registered rollout is not in this Codex home")
	}
	return &ReplyReceiver{Kind: "live_session", SessionHandle: r.Handle}, ""
}

// originRegistration is the one active registration of native session sid
// in this home, under this home's key and realm.
func (a *Agent) originRegistration(harness, sid string) (replySessionRecord, error) {
	var r replySessionRecord
	rows, e := a.store.db.Query(`SELECT record FROM reply_sessions WHERE json_extract(record,'$.harness')=? AND json_extract(record,'$.session_id')=?`, harness, sid)
	if e != nil {
		return r, e
	}
	defer rows.Close()
	count := 0
	for rows.Next() {
		var raw string
		if e = rows.Scan(&raw); e != nil {
			return r, e
		}
		if e = json.Unmarshal([]byte(raw), &r); e != nil {
			return r, e
		}
		count++
	}
	if e = rows.Err(); e != nil {
		return r, e
	}
	if count != 1 || !r.Active || r.OwnerToken == "" {
		return r, errors.New("no exact active registration of this session in this AgentNet home")
	}
	return r, a.checkReplySession(a.store.db, r)
}
