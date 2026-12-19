package client

import (
	"context"
	"encoding/json"
	"regexp"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

// The owner's own diagnostic: which native step a run is on, so a stuck run
// says what it is stuck on. It names local commands and paths, so it lives
// apart from inbox.detail (which statuses and review reports carry): in
// inbox.local_detail, read only by LocalRunDetail for this device's own screen.
//
// The trigger is the one place that clears it: whatever ends, stops or
// restarts a run (a dozen UPDATEs) leaves no local step behind.
const localDetailSchema = `
ALTER TABLE inbox ADD COLUMN local_detail TEXT NOT NULL DEFAULT '';
CREATE TRIGGER inbox_local_detail AFTER UPDATE OF state, attempts ON inbox
WHEN NEW.local_detail <> '' AND (NEW.state <> 'running' OR NEW.attempts <> OLD.attempts)
BEGIN UPDATE inbox SET local_detail = '' WHERE id = NEW.id; END;
`

// The view trigger needs the column name to notice a changed step. Only
// LocalRunDetail reads its value, for this device's own screen.
const localStepColumn = "local_detail"

const (
	nativeStepMax    = 180  // runes shown
	nativeStepScan   = 4000 // bytes examined; the rest is never shown
	nativeStepsOpen  = 16   // parallel tool calls remembered
	nativeStepIDMax  = 256
	nativeStepPrefix = "Finished: "
)

// markLocalDetail records the step of exactly the attempt that is running.
func (s *store) markLocalDetail(ctx context.Context, j job, step string) error {
	if j.nativeAttempt < 1 {
		return nil
	}
	ctx, cancel := context.WithTimeout(ctx, 100*time.Millisecond) // as markNativeProgress: telemetry never waits for the store
	defer cancel()
	res, err := s.db.ExecContext(ctx, `UPDATE inbox SET local_detail=? WHERE id=? AND attempts=? AND state='running' AND replica=0 AND local_detail<>?`, step, j.ID, j.nativeAttempt, step)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n > 0 {
		s.changed()
	}
	return nil
}

// LocalRunDetail is the native step a request running here is on, for this
// device's own screen only ("" when none). It may name local commands and
// paths: never put it in a message, a status, a report or an agent's prompt.
func (a *Agent) LocalRunDetail(id string) string {
	var step string
	if a.store.db.QueryRow(`SELECT local_detail FROM inbox WHERE id=? AND state='running' AND replica=0`, id).Scan(&step) != nil {
		return ""
	}
	return step
}

func (a *runActivity) reportStep(step string) {
	a.step.Store(&step)
	select {
	case a.wake <- struct{}{}:
	default:
	}
}

// nativeSteps follows one run's tool calls. The newest open one is the step;
// with several in parallel, each that ends uncovers the ones still running.
type nativeSteps struct {
	open []nativeStep
	last string
}

type nativeStep struct{ id, text string }

func (s *nativeSteps) start(emit func(string), id, text string) {
	if emit == nil || text == "" || len(id) > nativeStepIDMax {
		return
	}
	for i := range s.open {
		if s.open[i].id == id {
			s.open = append(s.open[:i], s.open[i+1:]...) // named again: newer words for it
			break
		}
	}
	if len(s.open) == nativeStepsOpen {
		s.open = s.open[1:]
	}
	s.open = append(s.open, nativeStep{id, text})
	s.last = text
	emitNativeStep(emit, text)
}

func (s *nativeSteps) end(emit func(string), id string) {
	for i := range s.open {
		if s.open[i].id != id {
			continue
		}
		s.last = s.open[i].text
		s.open = append(s.open[:i], s.open[i+1:]...)
		if n := len(s.open); n > 0 {
			emitNativeStep(emit, s.open[n-1].text)
		} else {
			emitNativeStep(emit, nativeStepPrefix+s.last) // silence after this is the model's, not the tool's
		}
		return
	}
}

func emitNativeStep(emit func(string), text string) {
	defer func() { _ = recover() }() // optional telemetry never unwinds a bridge lock
	if emit != nil {
		emit(text)
	}
}

// nativeStepText is one line "Label: preview", with secrets redacted before
// it is shortened (a cut secret would no longer look like one).
func nativeStepText(label, preview string) string {
	label, preview = redactStep(label), redactStep(preview)
	if utf8.RuneCountInString(label) > 60 {
		label = string([]rune(label)[:59]) + "…"
	}
	switch {
	case preview == "":
	case label == "":
		label = preview
	default:
		label += ": " + preview
	}
	if r := []rune(label); len(r) > nativeStepMax {
		label = string(r[:nativeStepMax-1]) + "…"
	}
	return label
}

// The arguments worth showing, most telling first. Anything else a tool was
// given (file contents, message text) is never read.
var nativeStepKeys = []string{"command", "cmd", "commandline", "pattern", "query", "filepath", "path", "absolutepath", "targetfile", "notebookpath", "url", "skill", "subagenttype", "description"}
var nativeStepPlaces = []string{"path", "searchpath", "searchdirectory", "directorypath"}

// nativeStepPreview reads a tool's arguments as any harness names them.
func nativeStepPreview(raw json.RawMessage) string {
	var in map[string]json.RawMessage
	if json.Unmarshal(raw, &in) != nil {
		return ""
	}
	args := map[string]string{}
	for k, v := range in {
		var text string
		var words []string
		if json.Unmarshal(v, &text) != nil && json.Unmarshal(v, &words) == nil {
			text = strings.Join(words, " ")
		}
		if text != "" {
			args[strings.ToLower(strings.ReplaceAll(k, "_", ""))] = text
		}
	}
	for _, k := range nativeStepKeys {
		what := args[k]
		if what == "" {
			continue
		}
		if k == "pattern" || k == "query" {
			for _, p := range nativeStepPlaces {
				if args[p] != "" {
					return what + " in " + args[p]
				}
			}
		}
		return what
	}
	for _, p := range nativeStepPlaces {
		if args[p] != "" {
			return args[p]
		}
	}
	return ""
}

// codexStepText reads a started ThreadItem (codex app-server's own types).
func codexStepText(params json.RawMessage) string {
	var started struct {
		Item struct {
			Type, Command, Query, Server, Tool string
			Arguments                          json.RawMessage
			Changes                            []struct{ Path string }
		}
	}
	_ = json.Unmarshal(params, &started) // a field of another shape is only left out
	item := started.Item
	switch item.Type {
	case "commandExecution":
		return nativeStepText("Command", item.Command)
	case "fileChange":
		var paths []string
		for _, c := range item.Changes {
			paths = append(paths, c.Path)
		}
		return nativeStepText("Edit", strings.Join(paths, " "))
	case "webSearch":
		return nativeStepText("Web search", item.Query)
	case "mcpToolCall":
		return nativeStepText(strings.Trim(item.Server+" "+item.Tool, " "), nativeStepPreview(item.Arguments))
	case "dynamicToolCall":
		return nativeStepText(item.Tool, nativeStepPreview(item.Arguments))
	}
	return ""
}

// optionalString is a telemetry field's text, "" when it is anything else.
func optionalString(raw json.RawMessage) string {
	var text string
	_ = json.Unmarshal(raw, &text)
	return text
}

const (
	stepValue = `(?:\[redacted\]|(?:"(?:\\.|[^"\\])*"?|'[^']*'?|[^\s"'])+)` // whole even when quoted or never closed
	stepWord  = `(?:passw(?:or)?d|passphrase|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|credential|cookie)`
	stepGone  = "[redacted]"
)

var stepSecrets = []struct {
	re   *regexp.Regexp
	with string
}{
	{regexp.MustCompile(`(?i)-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----.*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)`), stepGone},
	{regexp.MustCompile(`(?i)\b([a-z][a-z0-9+.-]*://)[^\s/'"]*@`), "${1}" + stepGone + "@"},
	{regexp.MustCompile(`(?i)\b((?:proxy-)?authorization|(?:set-)?cookie|x-[\w-]*(?:key|token|auth|secret)[\w-]*)(["']?\s*[:=]\s*["']?)[^'"]+`), "${1}${2}" + stepGone},
	{regexp.MustCompile(`(?i)\b(bearer|basic)\s+[\w.~+/=-]{6,}`), "${1} " + stepGone},
	// NAME=value, "name": "value", --name=value; a name ending in key, pass or auth counts too.
	{regexp.MustCompile(`(?i)([\w.-]*(?:` + stepWord + `[\w.-]*|key|pass|auth)["']?\s*[:=]+\s*)` + stepValue), "${1}" + stepGone},
	// --name value
	{regexp.MustCompile(`(?i)((?:^|\s)--?[\w-]*(?:` + stepWord + `|-key|-pass|auth)\w*\s+)` + stepValue), "${1}" + stepGone},
	{regexp.MustCompile(`(\s(?:-u|--user|--proxy-user)(?:\s+|=)?)(?:"[^"]*:[^"]*"?|'[^']*:[^']*'?|[^\s"':]+:\S+)`), "${1}" + stepGone},
	{regexp.MustCompile(`(?i)\b((?:(?:mysql|mariadb)\w*\s(?:.*?\s)?-p|sshpass\s+-p\s*|redis-cli\s(?:.*?\s)?-a\s+))` + stepValue), "${1}" + stepGone},
	{regexp.MustCompile(`\b(?:gh[pousr]_|github_pat_|glpat-|xox[a-z]-|sk[-_]|rk_|pk_live_|AKIA|ASIA|AIza|ya29\.|eyJ|npm_|hf_|lin_api_|dop_v1_|AGE-SECRET-KEY-)[\w./+=-]{8,}`), stepGone},
}

var stepLongToken = regexp.MustCompile(`[A-Za-z0-9+_=-]{24,}`)
var stepUUID = regexp.MustCompile(`^(?i)[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$`)

// redactStep makes value one line with the secrets it can recognize removed.
// It is a conservative heuristic for the owner's own screen, not a claim to
// recognize every secret: that is why the text goes nowhere else.
func redactStep(value string) string {
	if len(value) > nativeStepScan {
		value = value[:nativeStepScan]
	}
	value = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) || unicode.Is(unicode.Cf, r) || unicode.Is(unicode.Zl, r) || unicode.Is(unicode.Zp, r) {
			return ' '
		}
		return r
	}, strings.ToValidUTF8(value, " "))
	value = strings.Join(strings.Fields(value), " ")
	for _, s := range stepSecrets {
		value = s.re.ReplaceAllString(value, s.with)
	}
	return stepLongToken.ReplaceAllStringFunc(value, func(token string) string {
		if opaqueToken(token) {
			return stepGone
		}
		return token
	})
}

// opaqueToken tells a random base64, hex or base32 run from a long name: a
// random one keeps changing between letters and digits or cases, or is one
// long unbroken mix of both.
func opaqueToken(token string) bool {
	if stepUUID.MatchString(token) {
		return false
	}
	class := func(c byte) byte {
		switch {
		case c >= 'a' && c <= 'z':
			return 'a'
		case c >= 'A' && c <= 'Z':
			return 'A'
		case c >= '0' && c <= '9':
			return '0'
		}
		return 0
	}
	var letters, digits, turns, run, longest int
	var before byte
	for i := 0; i < len(token); i++ {
		c := class(token[i])
		switch c {
		case 0:
			run = -1
		case '0':
			digits++
		default:
			letters++
		}
		run++
		longest = max(longest, run)
		if c != 0 && before != 0 && c != before {
			turns++
		}
		before = c
	}
	if letters < 2 {
		return false
	}
	return digits >= 2 && (10*turns >= 3*(len(token)-1) || longest >= 32) || 10*turns >= 4*(len(token)-1)
}
