package ui

import (
	"cmp"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"mime"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/misunders2d/agentnet/internal/client"
	"github.com/misunders2d/agentnet/internal/notify"
	"github.com/misunders2d/agentnet/internal/protocol"
	"github.com/misunders2d/agentnet/internal/ui/static"
)

const (
	cookieName = "agentnet_ui"
	maxBody    = 64 << 10
	maxUpload  = 101 << 20 // a file's bytes (the client refuses beyond its MaxFileSize)
)

// Server serves the page and its API for one Provider.
type Server struct {
	p          Provider
	host       string // the exact Host header accepted, e.g. 127.0.0.1:43127
	token      string
	restarting chan struct{} // closed when the daemon stops to switch programs
	skins      http.Handler
	once       sync.Once
	mobile     bool // owned Android shell; same API and authentication, no browser engine
}

// SetMobile selects the Android host bootstrap before constructing a handler.
// It changes presentation only; the caller must supply a human-device provider.
func (s *Server) SetMobile() { s.mobile = true }

// Guard protects host-specific routes with the same checks as the UI API.
func (s *Server) Guard(handler http.Handler) http.Handler { return s.guard(handler) }

// New returns a server that accepts only requests addressed to host (the
// listener's address) and authenticated by token: once as ?t= on the page,
// which sets an HttpOnly cookie, then by that cookie.
func New(p Provider, host, token string, skinsDirectory ...string) *Server {
	dir := ""
	if len(skinsDirectory) > 0 {
		dir = skinsDirectory[0]
	}
	return &Server{p: p, host: host, token: token, restarting: make(chan struct{}), skins: static.SkinsFor(dir, protocol.Version)}
}

// Restarting tells open pages, with a content-free event, that the daemon is
// stopping to switch to an updated program and will serve them again at the
// same address. The page then reconnects for a bounded time.
func (s *Server) Restarting() { s.once.Do(func() { close(s.restarting) }) }

// Handler is the whole site.
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /{$}", s.page)
	mux.HandleFunc("GET /assets/{name}", s.asset)
	mux.Handle("GET /assets/skins/", s.skins)
	mux.HandleFunc("GET /assets/vendor/qr.mjs", s.qrModule)
	mux.HandleFunc("GET /favicon.ico", func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusNoContent) })
	mux.HandleFunc("GET /api/overview", s.overview)
	mux.HandleFunc("GET /api/thread", s.thread)
	mux.HandleFunc("POST /api/refresh", s.refresh)
	mux.HandleFunc("POST /api/send", s.send)
	mux.HandleFunc("POST /api/request/followup", s.requestFollowup)
	mux.HandleFunc("POST /api/topic/organization/preview", s.previewTopicOrganization)
	mux.HandleFunc("POST /api/topic/organization/apply", s.applyTopicOrganization)
	mux.HandleFunc("POST /api/topic/organization/undo", s.undoTopicOrganization)
	mux.HandleFunc("POST /api/topic/transfer/{action}", s.topicTransfer)
	mux.HandleFunc("POST /api/history/contribution/preview", s.previewHistoryContribution)
	mux.HandleFunc("POST /api/history/contribution/apply", s.applyHistoryContribution)
	mux.HandleFunc("POST /api/act", s.act)
	mux.HandleFunc("POST /api/simulate", s.simulate)
	mux.HandleFunc("POST /api/person", s.person)
	mux.HandleFunc("POST /api/person/label", s.renamePerson)
	mux.HandleFunc("POST /api/person/picture", s.setPicture)
	mux.HandleFunc("POST /api/person/block", s.block)
	mux.HandleFunc("POST /api/person/delete", s.deleteAccount)
	mux.HandleFunc("GET /api/picture/{hash}", s.getPicture)
	mux.HandleFunc("POST /api/device/{what}", s.device)
	mux.HandleFunc("GET /api/dm", s.dm)
	mux.HandleFunc("POST /api/dm/new", s.newDM)
	mux.HandleFunc("POST /api/dm/send", s.sendDM)
	mux.HandleFunc("POST /api/dm/resources", s.setDMResources)
	mux.HandleFunc("POST /api/dm/history/older", s.requestOlderHistory)
	mux.HandleFunc("POST /api/dm/agent/invite", s.inviteAgent)
	mux.HandleFunc("POST /api/dm/agent/decide", s.decideAgent)
	mux.HandleFunc("POST /api/dm/agent/dismiss", s.dismissAgent)
	mux.HandleFunc("POST /api/dm/agent/ask", s.askAgent)
	mux.HandleFunc("POST /api/dm/guest/check", s.checkHuman)
	mux.HandleFunc("POST /api/dm/guest/invite", s.changeHuman("invite"))
	mux.HandleFunc("POST /api/dm/guest/decide", s.changeHuman("decide"))
	mux.HandleFunc("POST /api/dm/guest/end", s.changeHuman("end"))
	mux.HandleFunc("POST /api/notify/{what}", s.notify)
	mux.HandleFunc("GET /api/notify/message", s.notificationLanding)
	mux.HandleFunc("GET /api/notify/sound", s.notificationSound)
	mux.HandleFunc("POST /api/notify/sound", s.notificationSound)
	mux.HandleFunc("POST /api/notify/sound-preview", s.notificationSound)
	mux.HandleFunc("POST /api/upload", s.upload)
	mux.HandleFunc("GET /api/media/capabilities", s.mediaCapabilities)
	mux.HandleFunc("POST /api/media/video", s.prepareVideo)
	mux.HandleFunc("POST /api/upload/discard", s.discard)
	mux.HandleFunc("GET /api/files/{id}/{i}", s.file)
	mux.HandleFunc("POST /api/files/{id}/{i}/fetch", s.fetchFile)
	mux.HandleFunc("GET /api/files/{id}/{i}/progress", s.fileProgress)
	mux.HandleFunc("POST /api/file/request", s.requestFile)
	mux.HandleFunc("POST /api/file/open-image", s.openImage)
	mux.HandleFunc("GET /api/schedules", s.schedules)
	mux.HandleFunc("GET /api/schedule/audience", s.scheduleAudience)
	mux.HandleFunc("POST /api/schedule/{what}", s.changeSchedule)
	mux.HandleFunc("POST /api/message/{what}", s.control)
	mux.HandleFunc("POST /api/conversation/delete", s.deleteConversation) // livedelete.go
	mux.HandleFunc("GET /api/topics", s.topics)                           // livetopics.go: one page of topics
	mux.HandleFunc("GET /api/search", s.search)                           // livesearch.go: messages, links and files on this device
	mux.HandleFunc("GET /api/unread", s.unread)                           // display-only effective unread page
	mux.HandleFunc("POST /api/topic/{what}", s.changeTopic)               // rename, done, reopen (this device only)
	mux.HandleFunc("POST /api/operator/decide", s.decide)
	mux.HandleFunc("GET /api/approvals", s.approvals) // liveapprovals.go: standing grants, as agentnet approvals lists them
	mux.HandleFunc("POST /api/approvals/revoke", s.revokeApproval)
	mux.HandleFunc("GET /api/drive", s.drive) // drivespace.go: a conversation's shared Drive space
	mux.HandleFunc("POST /api/drive", s.drive)
	mux.HandleFunc("POST /api/drive/upload", s.driveUpload)
	mux.HandleFunc("GET /api/drive/setup", s.driveSetup) // Settings > File storage options (workspace admin)
	mux.HandleFunc("POST /api/drive/setup", s.driveSetup)
	mux.HandleFunc("GET /api/teams", s.teams) // liveteams.go: this realm's teams (pJ module)
	mux.HandleFunc("GET /api/groups/invitations", s.groups)
	for _, action := range []string{"new", "invite", "decide", "publish", "cancel", "refresh", "manage"} {
		mux.HandleFunc("POST /api/groups/"+action, s.groups)
	}
	mux.HandleFunc("GET /api/groups/admin-requests", s.groupAdminRequests) // relay admins: members of groups whose admins are gone
	mux.HandleFunc("POST /api/groups/admin-requests", s.groupAdminRequests)
	mux.HandleFunc("POST /api/team", s.changeTeam)
	mux.HandleFunc("POST /api/teams/snapshot", s.teamSnapshot)
	mux.HandleFunc("GET /api/typing", s.typingView)
	mux.HandleFunc("POST /api/typing", s.sendTyping)
	mux.HandleFunc("POST /api/typing/preferences", s.typingPreferences)
	mux.HandleFunc("GET /api/storage", s.storage) // livestorage.go: where this device's files live and how much, read-only
	mux.HandleFunc("POST /api/storage/quota", s.storageQuota)
	mux.HandleFunc("GET /api/storage/cache", s.storageCache)
	mux.HandleFunc("POST /api/storage/cache", s.storageCache)
	mux.HandleFunc("POST /api/storage/retry_send", s.storageRetry)
	mux.HandleFunc("GET /api/storage/attachments", s.relayStorage)
	mux.HandleFunc("POST /api/storage/attachments", s.relayStorage)
	mux.HandleFunc("GET /sw.js", func(w http.ResponseWriter, r *http.Request) { r.SetPathValue("name", "sw.js"); s.asset(w, r) })
	mux.HandleFunc("GET /api/assistant-setup", s.setupAssistants)
	mux.HandleFunc("POST /api/assistant-setup", s.setupAssistants)
	mux.HandleFunc("GET /api/responder", s.responder)
	mux.HandleFunc("POST /api/responder", s.setResponder)
	mux.HandleFunc("GET /api/reply-receivers", s.replyReceivers)
	mux.HandleFunc("GET /api/reply-sessions", s.replySessions)
	mux.HandleFunc("GET /api/agents", s.agentCatalog)
	mux.HandleFunc("POST /api/agents", s.changeAgent)
	mux.HandleFunc("GET /api/desktop-chats", s.desktopChats)
	mux.HandleFunc("POST /api/desktop-chats", s.connectDesktopChat)
	mux.HandleFunc("POST /api/remind", s.remind)
	mux.HandleFunc("POST /api/remind/{what}", s.remind)
	// liveworkspacename.go: the workspace's own name; renaming it for
	// everyone is admin only.
	mux.HandleFunc("GET /api/workspace", s.workspaceInfo)
	mux.HandleFunc("POST /api/workspace/name", s.renameWorkspace)
	mux.HandleFunc("POST /api/invite", s.invite) // livegetapp.go, liveinvites.go: Invite people (MEL-533)
	mux.HandleFunc("GET /api/invites", s.invites)
	mux.HandleFunc("POST /api/invite/revoke", s.revokeInvite)
	mux.HandleFunc("GET /api/google/access", s.googleAccess)
	mux.HandleFunc("POST /api/google/access", s.googleAccess)
	mux.HandleFunc("GET /api/get-app", s.getApp) // where to get the AgentNet app (static/getapp.json)
	mux.HandleFunc("GET /api/folders", s.folders)
	mux.HandleFunc("POST /api/folders", s.createFolder) // Connect an agent's folder picker (livefolders.go)
	mux.HandleFunc("GET /events", s.events)
	return s.guard(mux)
}

// guard applies the checks every request must pass: the Host must be the
// loopback address we listen on (DNS rebinding), a session cookie or the
// token on the page must match, and state-changing requests must
// come from this origin as JSON (cross-site requests and forms).
func (s *Server) guard(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		// Native downloads and Android exports fetch owned Blob URLs. Their
		// native bridges still verify the page and Blob origin before handover.
		connect := "connect-src 'self' " + static.GalleryConnectSources + " " + static.YouTubeConnectSources + " " + static.KlipyConnectSources + " blob:"
		h.Set("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; "+
			"img-src 'self' blob:; media-src blob:; "+connect+"; frame-src "+static.PageFrameSources+"; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Cache-Control", "no-store")
		if r.Host != s.host {
			http.Error(w, "wrong host", http.StatusMisdirectedRequest)
			return
		}
		// The HTML file viewer's shell: secret-free and sandboxed, framed by
		// this page as an opaque origin that carries no session.
		if static.ServeHTMLView(w, r) {
			return
		}
		if !s.authed(r) {
			// A notification's click opens the page without its token and
			// relies on this browser's session; when that is gone, say how
			// to get in again.
			http.Error(w, "This page opens in the AgentNet app: open AgentNet from your apps (advanced: agentnet ui prints this page's address).", http.StatusUnauthorized)
			return
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			if r.Header.Get("Origin") != "http://"+s.host {
				http.Error(w, "cross-origin request refused", http.StatusForbidden)
				return
			}
			if site := r.Header.Get("Sec-Fetch-Site"); site != "" && site != "same-origin" {
				http.Error(w, "cross-site request refused", http.StatusForbidden)
				return
			}
			mt, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
			limit := int64(maxBody)
			if r.URL.Path == "/api/person/picture" {
				limit = 90 << 10
			}
			if r.URL.Path == "/api/notify/sound" || r.URL.Path == "/api/notify/sound-preview" {
				limit = (notify.MaxSoundFile+2)/3*4 + maxBody // base64 WAV and settings JSON
			}
			switch {
			case r.URL.Path == "/api/media/video" && mt == "application/octet-stream":
				limit = maxMediaInput
			case (r.URL.Path == "/api/upload" || r.URL.Path == "/api/drive/upload") && mt == "application/octet-stream": // a file's bytes, handed to this computer's AgentNet (or its Drive space)
				limit = maxUpload
			case mt != "application/json":
				http.Error(w, "JSON only", http.StatusUnsupportedMediaType)
				return
			}
			r.Body = http.MaxBytesReader(w, r.Body, limit)
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) authed(r *http.Request) bool {
	if c, err := r.Cookie(cookieName); err == nil && same(c.Value, s.token) {
		return true
	}
	return r.Method == http.MethodGet && r.URL.Path == "/" && same(r.URL.Query().Get("t"), s.token)
}

func same(a, b string) bool {
	return b != "" && subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1
}

// page serves index.html. Arriving with the token sets the cookie and
// commits a same-origin document before opening the tokenless page.
func (s *Server) page(w http.ResponseWriter, r *http.Request) {
	data, err := fs.ReadFile(static.Files, "index.html")
	if err != nil {
		http.Error(w, "missing page", http.StatusInternalServerError)
		return
	}
	s.serveHTML(w, r, data)
}

// asset serves one embedded file; there are no directory listings.
func (s *Server) asset(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	if name == "icon-192.png" || name == "icon-512.png" { // shared install icons, favicon and header's mark
		size := 192
		if name == "icon-512.png" {
			size = 512
		}
		w.Header().Set("Content-Type", "image/png")
		w.Header().Set("Cache-Control", "no-cache")
		w.Write(static.AppIcon(size))
		return
	}
	types := map[string]string{"browser-back.mjs": "text/javascript; charset=utf-8", "conversation-links.mjs": "text/javascript; charset=utf-8", "core.css": "text/css; charset=utf-8", "loader.js": "text/javascript; charset=utf-8",
		"android.js":    "text/javascript; charset=utf-8",
		"skin-base.css": "text/css; charset=utf-8", "skinbar.mjs": "text/javascript; charset=utf-8", "skinbar.css": "text/css; charset=utf-8", "skin-choice.mjs": "text/javascript; charset=utf-8",
		"setup.mjs":            "text/javascript; charset=utf-8", // the AgentNet app's first-run page (setup.go)
		"landing.css":          "text/css; charset=utf-8",
		"drivespace-setup.mjs": "text/javascript; charset=utf-8",
		"assistant-setup.mjs":  "text/javascript; charset=utf-8",
		"assistant-setup.css":  "text/css; charset=utf-8",
		"klipy.mjs":            "text/javascript; charset=utf-8",
		"drivespace.mjs":       "text/javascript; charset=utf-8", "drivespace.css": "text/css; charset=utf-8", "workspaces.mjs": "text/javascript; charset=utf-8", "workspaces.css": "text/css; charset=utf-8", "teams.mjs": "text/javascript; charset=utf-8", "typing.mjs": "text/javascript; charset=utf-8", "local-skins.mjs": "text/javascript; charset=utf-8", "skin-gallery.mjs": "text/javascript; charset=utf-8", "optimistic.mjs": "text/javascript; charset=utf-8", "pictures.mjs": "text/javascript; charset=utf-8", "sw.js": "text/javascript; charset=utf-8"}
	ct, ok := types[name]
	if !ok {
		http.NotFound(w, r)
		return
	}
	data, err := fs.ReadFile(static.Files, name)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", ct)
	w.Header().Set("Cache-Control", "no-cache")
	w.Write(data)
}

// qrModule is the vendored QR encoder the page loads when it shows a link
// for a new device.
func (s *Server) qrModule(w http.ResponseWriter, r *http.Request) {
	data, err := fs.ReadFile(static.Files, "vendor/qr.mjs")
	if err != nil {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache")
	w.Write(data)
}

func (s *Server) overview(w http.ResponseWriter, r *http.Request) {
	get := s.p.Overview
	if t, ok := s.p.(Topics); ok && r.URL.Query().Get("topics") == "1" { // archived topics counted, not listed (livetopics.go)
		get = t.TopicOverview
	}
	o, err := get()
	if err != nil {
		writeErr(w, err)
		return
	}
	_, o.Agents = s.p.(Participants)
	_, o.ReplyReceivers = s.p.(ReplyReceivers)
	_, o.ReplySessions = s.p.(ReplySessionCatalogProvider)
	_, o.TopicList = s.p.(Topics)
	_, o.MessageSearch = s.p.(Searcher)
	_, o.Schedules = s.p.(Schedules)
	writeJSON(w, o)
}

func (s *Server) participants(w http.ResponseWriter) (Participants, bool) {
	p, ok := s.p.(Participants)
	if !ok {
		writeErr(w, NotFound("agents cannot be invited into DMs here"))
	}
	return p, ok
}

func (s *Server) inviteAgent(w http.ResponseWriter, r *http.Request) {
	var d AgentInvite
	if !readJSON(w, r, &d) {
		return
	}
	if p, ok := s.participants(w); ok {
		v, err := p.InviteAgent(d)
		writeResult(w, v, err)
	}
}

func (s *Server) decideAgent(w http.ResponseWriter, r *http.Request) {
	var d struct {
		PID    string `json:"pid"`
		Accept bool   `json:"accept"`
	}
	if !readJSON(w, r, &d) {
		return
	}
	if p, ok := s.participants(w); ok {
		v, err := p.DecideAgent(d.PID, d.Accept)
		writeResult(w, v, err)
	}
}

func (s *Server) dismissAgent(w http.ResponseWriter, r *http.Request) {
	var d struct {
		PID string `json:"pid"`
	}
	if !readJSON(w, r, &d) {
		return
	}
	if p, ok := s.participants(w); ok {
		v, err := p.DismissAgent(d.PID)
		writeResult(w, v, err)
	}
}

func (s *Server) askAgent(w http.ResponseWriter, r *http.Request) {
	var d AgentAsk
	if !readJSON(w, r, &d) {
		return
	}
	if p, ok := s.participants(w); ok {
		v, err := p.AskAgent(d)
		writeResult(w, v, err)
	}
}

// notify serves the alert controls: enable, disable, mute, allow and
// seen (a presentation report).
func (s *Server) notify(w http.ResponseWriter, r *http.Request) {
	p, ok := s.p.(Alerts)
	if !ok {
		writeErr(w, NotFound("alerts are not available here"))
		return
	}
	var v struct {
		Conv    string   `json:"conv"`
		Person  string   `json:"person"`
		Muted   bool     `json:"muted"`
		Allowed bool     `json:"allowed"`
		IDs     []string `json:"ids"`
		Preview *string  `json:"preview"`
	}
	if !readJSON(w, r, &v) {
		return
	}
	var note string
	var err error
	switch r.PathValue("what") {
	case "enable":
		note, err = p.NotifyEnable()
	case "disable":
		note, err = p.NotifyDisable()
	case "mute":
		note, err = p.NotifyMute(v.Conv, v.Muted)
	case "allow":
		note, err = p.NotifyAllow(v.Person, v.Allowed)
	case "seen":
		err = p.NotifySeen(v.Conv, v.IDs)
	case "preview":
		preview, supported := s.p.(NotificationPreviews)
		if !supported {
			err = NotFound("preview choices are not available here")
		} else if v.Preview == nil || (*v.Preview != "" && *v.Preview != "full" && *v.Preview != "sender" && *v.Preview != "hidden") {
			err = Refuse("Choose Default, Full, Sender or Hidden previews.")
		} else {
			note, err = preview.NotifyPreview(*v.Preview)
		}
	default:
		err = NotFound("no such alert control")
	}
	writeResult(w, map[string]string{"note": note}, err)
}

func (s *Server) notificationSound(w http.ResponseWriter, r *http.Request) {
	p, ok := s.p.(NotificationSounds)
	if !ok {
		writeErr(w, NotFound("Windows notification sound is unavailable here"))
		return
	}
	if r.Method == http.MethodGet {
		v, err := p.NotificationSound()
		writeResult(w, v, err)
		return
	}
	if _, err := p.NotificationSound(); err != nil {
		writeErr(w, err)
		return
	}
	var v client.NotificationSoundChange
	if !readJSON(w, r, &v) {
		return
	}
	result, err := p.ChangeNotificationSound(v, r.URL.Path == "/api/notify/sound-preview")
	writeResult(w, result, err)
}

// upload keeps the bytes of one file the page will send, privately, and
// answers the id the send names. The name is the person's file name, shown
// to the recipient (checked again when sent).
func (s *Server) upload(w http.ResponseWriter, r *http.Request) {
	p, ok := s.p.(Files)
	if !ok {
		writeErr(w, NotFound("files are not available here"))
		return
	}
	name := r.URL.Query().Get("name")
	if name == "" || len(name) > 255 || !utf8.ValidString(name) || strings.ContainsFunc(name, unicode.IsControl) {
		writeErr(w, Refuse("A file needs a name of at most 255 bytes, without control characters."))
		return
	}
	id, err := p.StageFile(name, r.Body)
	writeResult(w, map[string]string{"id": id}, err)
}

// discard removes files the page handed over and will not send (a file
// removed from a draft).
func (s *Server) discard(w http.ResponseWriter, r *http.Request) {
	p, ok := s.p.(Files)
	if !ok {
		writeErr(w, NotFound("files are not available here"))
		return
	}
	var v struct {
		IDs []string `json:"ids"`
	}
	if !readJSON(w, r, &v) {
		return
	}
	if len(v.IDs) > maxDiscard {
		writeErr(w, Refuse("Too many files at once."))
		return
	}
	p.DiscardFiles(v.IDs)
	writeJSON(w, map[string]bool{"ok": true})
}

// filesHere refuses a send naming files where none can be sent (the demo),
// rather than sending it without them.
func (s *Server) filesHere(w http.ResponseWriter, n int) bool {
	if _, ok := s.p.(Files); n > 0 && !ok {
		writeErr(w, NotFound("files are not available here"))
		return false
	}
	return true
}

// maxDiscard bounds one discard: more than a page can have staged.
const maxDiscard = 64

// decide sends this device's decision on a request another machine holds.
func (s *Server) decide(w http.ResponseWriter, r *http.Request) {
	p, ok := s.p.(OperatorDecisions)
	if !ok {
		writeErr(w, NotFound("deciding for another machine is not available here"))
		return
	}
	var v DecisionAction
	if !readJSON(w, r, &v) {
		return
	}
	note, err := p.Decide(v)
	writeResult(w, map[string]string{"note": note}, err)
}

// control reacts to, edits or deletes a message (MessageControls).
func (s *Server) control(w http.ResponseWriter, r *http.Request) {
	p, ok := s.p.(MessageControls)
	if !ok {
		writeErr(w, NotFound("reactions, edits and deletions are not available here"))
		return
	}
	var v ControlAction
	if !readJSON(w, r, &v) {
		return
	}
	var note string
	var cancelled bool
	var err error
	switch r.PathValue("what") {
	case "react":
		note, err = p.React(v)
	case "edit":
		note, err = p.EditMessage(v)
	case "delete":
		if q, ok := s.p.(QueuedDeleteResult); ok {
			note, cancelled, err = q.DeleteMessageResult(v)
		} else {
			note, err = p.DeleteMessage(v)
		}
	default:
		err = NotFound("no such message control")
	}
	if cancelled {
		// The page retires its pending row and draft at once: confirmed
		// discarded before sending, not a retraction of a sent message.
		writeResult(w, map[string]any{"note": note, "cancelled": true}, err)
		return
	}
	writeResult(w, map[string]string{"note": note}, err)
}

// QueuedDeleteResult is optionally implemented by MessageControls providers
// that can tell a deletion that cancelled a queued send before it was ever
// sent from one that retracted a sent message.
type QueuedDeleteResult interface {
	DeleteMessageResult(ControlAction) (note string, cancelled bool, err error)
}

// responder reports how this computer handles questions and tasks.
func (s *Server) responder(w http.ResponseWriter, r *http.Request) {
	p, ok := s.p.(ResponderControl)
	if !ok {
		writeErr(w, NotFound("responder settings are not available here: this device runs nothing"))
		return
	}
	v, err := p.ResponderStatus()
	writeResult(w, v, err)
}

// setResponder changes it: manual handling, or a harness and directory.
func (s *Server) setResponder(w http.ResponseWriter, r *http.Request) {
	p, ok := s.p.(ResponderControl)
	if !ok {
		writeErr(w, NotFound("responder settings are not available here: this device runs nothing"))
		return
	}
	var v ResponderChange
	if !readJSON(w, r, &v) {
		return
	}
	note, err := p.SetResponder(v)
	if err != nil {
		writeErr(w, err)
		return
	}
	status, err := p.ResponderStatus()
	writeResult(w, struct {
		Note string `json:"note"`
		ResponderView
	}{note, status}, err)
}

// file serves a file, checked and decrypted, only as a download: never a
// type the browser would run or render as a page. The message may be one
// this device received or one it sent (FileView.Openable).
func (s *Server) file(w http.ResponseWriter, r *http.Request) {
	p, ok := s.p.(Files)
	if !ok {
		writeErr(w, NotFound("files are not available here"))
		return
	}
	i, err := strconv.Atoi(r.PathValue("i"))
	if err != nil || i < 0 {
		writeErr(w, NotFound("no such file"))
		return
	}
	// ?dir=in|out names the message's direction, as the page shows it: the
	// exact reference (a received id can equal a sent one).
	dir := r.URL.Query().Get("dir")
	if dir != "" && dir != "in" && dir != "out" {
		writeErr(w, NotFound("no such file"))
		return
	}
	rc, name, err := p.OpenFile(r.Context(), dir, r.PathValue("id"), i)
	if err != nil {
		writeErr(w, err)
		return
	}
	defer rc.Close()
	h := w.Header()
	h.Set("Content-Type", "application/octet-stream")
	h.Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": name}))
	io.Copy(w, rc)
}

// fileRef reads a file reference as GET /api/files/{id}/{i} takes it.
func fileRef(r *http.Request) (dir string, i int, ok bool) {
	i, err := strconv.Atoi(r.PathValue("i"))
	dir = r.URL.Query().Get("dir")
	return dir, i, err == nil && i >= 0 && (dir == "in" || dir == "out")
}

// fetchFile starts downloading a received file that waits for a tap.
func (s *Server) fetchFile(w http.ResponseWriter, r *http.Request) {
	p, ok := s.p.(FileFetches)
	dir, i, exact := fileRef(r)
	if !ok || !exact {
		writeErr(w, NotFound("no such file to download"))
		return
	}
	v, err := p.FetchFile(dir, r.PathValue("id"), i)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, v)
}

// fileProgress answers where a download stands once it moved past ?after=
// bytes, ended, or a while passed.
func (s *Server) fileProgress(w http.ResponseWriter, r *http.Request) {
	p, ok := s.p.(FileFetches)
	dir, i, exact := fileRef(r)
	after, err := strconv.ParseInt(cmp.Or(r.URL.Query().Get("after"), "-1"), 10, 64)
	if !ok || !exact || err != nil {
		writeErr(w, NotFound("no such file to download"))
		return
	}
	v, err := p.FileProgress(r.Context(), dir, r.PathValue("id"), i, after)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, v)
}

// requestFile asks the device a history message came from for its file.
func (s *Server) requestFile(w http.ResponseWriter, r *http.Request) {
	p, ok := s.p.(HistoryFiles)
	if !ok {
		writeErr(w, NotFound("files from your other devices are not available here"))
		return
	}
	var v struct {
		ID    string `json:"id"`
		Index int    `json:"index"`
	}
	if !readJSON(w, r, &v) {
		return
	}
	writeResult(w, map[string]bool{"ok": true}, p.RequestFile(r.Context(), v.ID, v.Index))
}

// remind sets (or moves) a reminder, or marks it done or cancels it.
type reminderGeneration struct {
	Revision int64  `json:"revision"`
	Writer   string `json:"writer,omitempty"`
}

func (s *Server) remind(w http.ResponseWriter, r *http.Request) {
	p, ok := s.p.(Reminders)
	if !ok {
		writeErr(w, NotFound("reminders are not available here"))
		return
	}
	var v struct {
		ID       string              `json:"id"`
		Due      int64               `json:"due"` // unix seconds
		Expected *reminderGeneration `json:"expected,omitempty"`
	}
	if !readJSON(w, r, &v) {
		return
	}
	var err error
	note := ""
	if v.Expected != nil {
		if guarded, ok := s.p.(interface {
			changeReminder(string, time.Time, string, reminderGeneration) error
		}); ok {
			err = guarded.changeReminder(v.ID, time.Unix(v.Due, 0), r.PathValue("what"), *v.Expected)
			note = "Reminder change saved."
		} else {
			err = Refuse("this host cannot check reminder generations; reload before changing it")
		}
	} else {
		switch r.PathValue("what") {
		case "":
			err, note = p.SetReminder(v.ID, time.Unix(v.Due, 0)), "Reminder set."
		case "done":
			err, note = p.DoneReminder(v.ID), "Reminder done."
		case "cancel":
			err, note = p.CancelReminder(v.ID), "Reminder cancelled."
		default:
			err = NotFound("no such reminder control")
		}
	}
	result := map[string]any{"note": note}
	if p, ok := s.p.(interface {
		reminderSnapshot(string) (*ReminderView, error)
	}); ok && err == nil {
		seq, _ := s.p.Changed() // never label an earlier snapshot with a later revision
		if reminder, snapshotErr := p.reminderSnapshot(v.ID); snapshotErr == nil {
			result["seq"], result["message"], result["reminder"] = seq, v.ID, reminder
		}
		// Snapshot failure cannot turn an already saved action into a failure.
	}
	writeResult(w, result, err)
}

// writeResult writes v, or err as the page's error.
func writeResult(w http.ResponseWriter, v any, err error) {
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, v)
}

func (s *Server) thread(w http.ResponseWriter, r *http.Request) {
	seq, _ := s.p.Changed()
	t, err := s.p.Thread(r.URL.Query().Get("id"))
	if err != nil {
		writeErr(w, err)
		return
	}
	t.Seq = seq
	if current, _ := s.p.Changed(); current != seq {
		t.PeerTopics = nil // concurrent mutation: keep the ordinary overview fallback
	}
	writeJSON(w, t)
}

// refresh asks the network about one thread once, when the page opens it.
func (s *Server) refresh(w http.ResponseWriter, r *http.Request) {
	var v struct {
		ID string `json:"id"`
	}
	if !readJSON(w, r, &v) {
		return
	}
	rf, ok := s.p.(Refresher)
	if !ok {
		writeJSON(w, Presence{Text: "Connection unknown"})
		return
	}
	pr, err := rf.Refresh(v.ID)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, pr)
}

// persons is the provider's human DMs, or a refusal saying there are none.
// device handles one person's devices (Identity): marking this
// installation a service, a link for a new device, deciding a new device's
// request, removing a device.
func (s *Server) device(w http.ResponseWriter, r *http.Request) {
	p, ok := s.p.(Identity)
	if !ok {
		writeErr(w, NotFound("devices are not available here"))
		return
	}
	var v struct {
		ID        string `json:"id"`
		Accept    bool   `json:"accept"`
		AgentHost bool   `json:"agent_host,omitempty"`
		Address   string `json:"address"`
	}
	if !readJSON(w, r, &v) {
		return
	}
	switch r.PathValue("what") {
	case "service":
		note, err := p.SetService()
		writeResult(w, map[string]string{"note": note}, err)
	case "link":
		l, err := p.NewDeviceLink()
		writeResult(w, l, err)
	case "decide":
		if v.AgentHost {
			ap, ok := s.p.(interface{ ApproveAgentLink(string) (string, error) })
			if !ok || !v.Accept {
				writeErr(w, Refuse("Approve an agent host from your own human device."))
				return
			}
			note, err := ap.ApproveAgentLink(v.ID)
			writeResult(w, map[string]string{"note": note}, err)
			return
		}
		note, err := p.DecideLink(v.ID, v.Accept)
		writeResult(w, map[string]string{"note": note}, err)
	case "remove":
		note, err := p.RemoveDevice(v.Address)
		writeResult(w, map[string]string{"note": note}, err)
	default:
		writeErr(w, NotFound("no such device action"))
	}
}

func (s *Server) persons(w http.ResponseWriter) (Persons, bool) {
	p, ok := s.p.(Persons)
	if !ok {
		writeErr(w, NotFound("DMs are not available here"))
	}
	return p, ok
}

func (s *Server) person(w http.ResponseWriter, r *http.Request) {
	var v struct {
		Label string `json:"label"`
	}
	if !readJSON(w, r, &v) {
		return
	}
	p, ok := s.persons(w)
	if !ok {
		return
	}
	me, note, err := p.CreatePerson(v.Label)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, map[string]any{"person": me, "note": note})
}

func (s *Server) dm(w http.ResponseWriter, r *http.Request) {
	p, ok := s.persons(w)
	if !ok {
		return
	}
	seq, _ := s.p.Changed()
	page, ok := dmPageOf(w, r)
	if !ok {
		return
	}
	var t DMThread
	var err error
	if pager, paged := p.(DMPager); paged {
		t, err = pager.DMPage(r.URL.Query().Get("id"), page)
	} else if t, err = p.DM(r.URL.Query().Get("id")); err == nil && page.Limit > 0 {
		t, err = pageMessages(t, page)
	}
	if err != nil {
		writeErr(w, err)
		return
	}
	t.Seq = seq
	writeJSON(w, t)
}

// dmPageOf reads /api/dm's optional page (from, offset, limit; group_refs=0
// leaves out the invite sheet's selection). No limit is the whole chat.
func dmPageOf(w http.ResponseWriter, r *http.Request) (DMPage, bool) {
	q := r.URL.Query()
	page := DMPage{From: q.Get("from"), GroupRefs: q.Get("group_refs") != "0"}
	for name, to := range map[string]*int{"offset": &page.Offset, "limit": &page.Limit} {
		if v := q.Get(name); v != "" {
			n, err := strconv.Atoi(v)
			if err != nil {
				http.Error(w, "bad "+name, http.StatusBadRequest)
				return page, false
			}
			*to = n
		}
	}
	if page.Limit < 0 || page.Limit > 100 || page.Offset > 0 || page.Offset < -99 || (page.Limit > 0 && page.Limit < -page.Offset) ||
		(page.Limit == 0 && (page.From != "" || page.Offset != 0)) {
		http.Error(w, "bad page", http.StatusBadRequest)
		return page, false
	}
	return page, true
}

func (s *Server) setDMResources(w http.ResponseWriter, r *http.Request) {
	var change ConversationResourcesChange
	if !readJSON(w, r, &change) {
		return
	}
	p, ok := s.p.(ConversationResourceEditor)
	if !ok {
		writeErr(w, NotFound("Group links are not available here"))
		return
	}
	resources, err := p.SetConversationResources(r.Context(), change)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, resources)
}

// requestOlderHistory asks for one older history page of a chat (MEL-646).
// It answers with the chat's page state at once; nothing waits on the Hub.
func (s *Server) requestOlderHistory(w http.ResponseWriter, r *http.Request) {
	var v struct {
		ID string `json:"id"`
	}
	if !readJSON(w, r, &v) {
		return
	}
	p, ok := s.p.(OlderHistoryPages)
	if !ok {
		writeJSON(w, map[string]string{"history_older": ""})
		return
	}
	state, err := p.RequestOlderHistory(v.ID)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, map[string]string{"history_older": state})
}

func (s *Server) newDM(w http.ResponseWriter, r *http.Request) {
	var v struct {
		Address string `json:"address"`
	}
	if !readJSON(w, r, &v) {
		return
	}
	p, ok := s.persons(w)
	if !ok {
		return
	}
	id, err := p.NewDM(v.Address)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, map[string]string{"id": id})
}

func (s *Server) sendDM(w http.ResponseWriter, r *http.Request) {
	var d DMDraft
	if !readJSON(w, r, &d) || !s.filesHere(w, len(d.Files)) {
		return
	}
	p, ok := s.persons(w)
	if !ok {
		return
	}
	sent, err := p.SendDM(d)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, sent)
}

func (s *Server) send(w http.ResponseWriter, r *http.Request) {
	var d Draft
	if !readJSON(w, r, &d) || !s.filesHere(w, len(d.Files)) {
		return
	}
	m, err := s.p.Send(d)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, m)
}

func (s *Server) act(w http.ResponseWriter, r *http.Request) {
	var a Action
	if !readJSON(w, r, &a) {
		return
	}
	note, err := s.p.Act(a)
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, struct {
		Note string `json:"note"`
	}{note})
}

func (s *Server) simulate(w http.ResponseWriter, r *http.Request) {
	sim, ok := s.p.(Simulator)
	if !ok {
		http.NotFound(w, r)
		return
	}
	var v struct {
		What string `json:"what"`
	}
	if !readJSON(w, r, &v) {
		return
	}
	if err := sim.Simulate(v.What); err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, struct{}{})
}

// events streams the change counter: one event now and one after each
// change. Events carry no content; the page fetches what it shows.
func (s *Server) events(w http.ResponseWriter, r *http.Request) {
	fl, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "streaming unsupported", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	var previous client.ViewChange
	first := true
	scoper, scoped := s.p.(interface {
		ViewScope(mark int64) ([]string, int64, bool)
	})
	mark := int64(-1)
	if scoped {
		_, mark, _ = scoper.ViewScope(-1)
	}
	for {
		seq, next := s.p.Changed()
		names := []string{"change"}
		var scope []byte
		if detailed, ok := s.p.(interface {
			ViewChanges() (client.ViewChange, <-chan struct{})
		}); ok {
			var current client.ViewChange
			current, next = detailed.ViewChanges()
			seq = current.Seq
			if !first && current.Content == previous.Content {
				names = nil
				if current.Presence != previous.Presence {
					names = append(names, "presence")
				}
				if current.Typing != previous.Typing {
					names = append(names, "typing")
				}
			} else if !first && scoped {
				// Additive: "scope" names the keys this change moved, before its
				// "change". A page that knows it reads again only views whose keys
				// moved; an older page ignores the event name.
				keys, moved, ok := scoper.ViewScope(mark)
				mark = moved
				if ok && current.History > previous.Seq && !slices.Contains(keys, "h") {
					keys = append(slices.Clone(keys), "h") // history progress, with no table write to name it
				}
				if ok && len(keys) > 0 && current.Unscoped <= previous.Seq { // no key moved: a write no trigger scopes (a config key, a carrier row) may still show
					scope, _ = json.Marshal(struct {
						Seq  uint64   `json:"seq"`
						Keys []string `json:"keys"`
					}{seq, append([]string{}, keys...)})
				}
			}
			previous = current
		}
		if scope != nil {
			if _, err := fmt.Fprintf(w, "event: scope\ndata: %s\n\n", scope); err != nil {
				return
			}
		}
		for _, name := range names {
			if _, err := fmt.Fprintf(w, "event: %s\ndata: %d\n\n", name, seq); err != nil {
				return
			}
		}
		first = false
		fl.Flush()
		select {
		case <-next:
		case <-s.restarting:
			fmt.Fprint(w, "event: restart\ndata: \n\n")
			fl.Flush()
			return
		case <-r.Context().Done():
			return
		}
	}
}

func readJSON(w http.ResponseWriter, r *http.Request, v any) bool {
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return false
	}
	if _, err := dec.Token(); !errors.Is(err, io.EOF) {
		http.Error(w, "bad request", http.StatusBadRequest)
		return false
	}
	return true
}

func writeJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	if err := json.NewEncoder(w).Encode(v); err != nil {
		log.Printf("ui: write: %v", err)
	}
}

// writeErr distinguishes incomplete verified context from a failed request.
// Pending readers keep their last view and resume on the existing change feed;
// a response never supplies partial conversation data or grants send authority.
func writeErr(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, client.ErrGroupContextPending):
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusServiceUnavailable)
		writeJSON(w, map[string]string{
			"code":    "group_context_pending",
			"message": "Updating verified group details. Sending is paused until verification finishes.",
		})
	case errors.Is(err, ErrNotFound):
		http.Error(w, strings.TrimSpace(err.Error()), http.StatusNotFound)
	case errors.Is(err, ErrRefused):
		http.Error(w, strings.TrimSpace(err.Error()), http.StatusConflict)
	default:
		log.Printf("ui: %v", err)
		http.Error(w, "internal error", http.StatusInternalServerError)
	}
}
