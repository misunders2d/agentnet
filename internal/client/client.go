// Package client is the laptop side of AgentNet: enrollment, trusted peer
// keys, an end-to-end-encrypted outbox and inbox, and the push daemon.
package client

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"sync"
	"sync/atomic"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/identity"
	"github.com/misunders2d/agentnet/internal/lockfile"
	"github.com/misunders2d/agentnet/internal/notify"
	"github.com/misunders2d/agentnet/internal/protocol"
	"github.com/misunders2d/agentnet/internal/secfile"
)

// ErrPeerRevoked means the addressed agent has been revoked.
var ErrPeerRevoked = errors.New("recipient has been revoked")

// KeyChangedError blocks sending until the user explicitly trusts the new key.
type KeyChangedError struct {
	Address, Pinned, Offered string
}

func (e *KeyChangedError) Error() string {
	return fmt.Sprintf("keys for %s changed (trusted %s, directory now offers %s); verify with the owner, then run `agentnet trust %s`",
		e.Address, e.Pinned, e.Offered, e.Address)
}

// Agent is one enrolled agent's local state and Hub connection.
type Agent struct {
	// groupAdminAsks: requests from members of groups whose admins are
	// gone, as the relay last listed them for this relay admin
	// (groupappoint.go). Read on the relay's push, never by polling.
	groupAdminAsks struct {
		sync.Mutex
		list []protocol.GroupAdminRequestInfo
	}
	Address string
	Logf    func(format string, args ...any)

	readerAwayCtx atomic.Pointer[context.Context] // this run's, for work leaving the stream's reader
	runOrigin     atomic.Pointer[runOrigins]      // this run's vouched runs, with --run-origin (runorigin.go)
	warm          atomic.Pointer[warmPool]        // this daemon run's warm native workers (warm.go)
	warmLimits    warmLimits                      // their bounds; zero values are the defaults
	promptHook    func(stage string, j job)       // tests: "check" and "checked", around the input boundary's check (promptcheck.go)
	eagerHistory  bool                            // tests: plain history goes in eager parts too, as before on-demand pages (historyarchive.go)
	pageEntries   int                             // tests: fewer turns per history page than protocol.MaxHistoryPageEntries
	readerAway    sync.WaitGroup                  // that work, waited for when the run ends
	eraseSweeps   atomic.Int64                    // sweeps of erased turns started (convclear.go)

	deliveryLocks     keyedLocks // envelope ID, shared by immediate sends and retry passes
	flushOnce         sync.Once
	flushLock         chan struct{} // readable turns serialize independently of replication
	syncFlushLock     chan struct{} // one background replication pass at a time
	flushWake         chan struct{} // durable queued arrivals fill free delivery slots
	archiveOnce       sync.Once
	archiveLock       chan struct{}
	archivePosting    backgroundPosts
	archiveImporting  backgroundPosts
	receiptOnce       sync.Once
	receiptLock       chan struct{} // dispositions never wait for history upkeep
	routeHints        sync.Map      // optional verified first-attempt direct route; never queue storage
	posting           backgroundPosts
	receipting        backgroundPosts // acknowledgements, beside posting, never in front of it
	freshReads        freshReads      // read marks just made here, ahead of background copying (readsyncfresh.go)
	groupsSynced      sync.Map        // group → continuity token/context hash its recovered devices were complete under
	queued            queuedSends
	topicCache        topicCache
	sendRetry         sendRetry     // a transient send failure is tried again soon (backgroundsend.go)
	humanMu           sync.RWMutex  // local human end commits serialize with ordinary copy/file delivery
	statusLocks       keyedLocks    // one status of a request at a time (headless.go)
	statusWake        chan struct{} // wakes this process's status sender (statusLoop)
	statusLive        atomic.Bool   // statusLoop runs in this process
	home              string
	id                *identity.Identity
	store             *store
	teams             teamRuntime   // the relay's team directory as last seen (teams.go)
	typing            typingRuntime // live typing signals, memory only (typing.go)
	held              heldWork      // schedules the relay holds (heldschedule.go)
	groupWork         groupWork     // group journal upkeep due on the next sync (convgroup.go)
	hub               *hubConn
	networkWake       chan struct{} // a platform network change interrupts reconnect backoff
	heartbeat         time.Duration
	adQuery           string                     // this run's signed session ad, for the push stream
	kick              func()                     // wakes the current stream's retry worker
	kickMu            sync.Mutex                 // guards kick for kickNow
	paceClaimed       func()                     // optional deterministic after-claim test barrier
	retryFiring       func(uint64)               // optional before-claim test barrier
	retryClaimed      func(uint64)               // optional after-claim test barrier
	readerFiring      func(string, uint64)       // optional before-mutation test barrier
	kicksLive         atomic.Bool                // this Agent's daemon serves the local wake-up socket (startWorker)
	streamConnected   atomic.Bool                // the daemon currently holds an accepted Hub push stream
	selfKicks         atomic.Int64               // wakes in flight that this daemon sent itself (notifyOwnWork)
	statusAwaitsCaps  atomic.Bool                // a status waits for its requester's capability record (tellStatus)
	receiveFails      receiveFailures            // transient admission failures per pushed envelope (daemon.go)
	prefetchFailed    map[string]bool            // conversation files that could not be kept this run (historyfiles.go; the stream worker only)
	fetches           fileFetches                // received files a person chose to download (filewait.go)
	wakeWorker        func()                     // sends a coalesced local wake; stable for this Agent handle
	workerLanes       executionLanes             // local selected executors, through run cleanup
	appUpdateMu       sync.RWMutex               // holds job claim/run against whole-app replacement
	workerWakeFeed    *changeFeed                // broadcast kicks/pings to every active run
	workerWake        chan struct{}              // pending local job wake survives worker startup
	codexWithdrawKick chan struct{}              // another withdraw pass after a failed Codex queue delete
	workerUrgent      chan struct{}              // a wake someone waits on: the worker's pace ends at once (changes.go)
	changes           *changeFeed                // local state changed (changes.go)
	listed            listedCache                // rosters the Hub lists for persons not pinned here (persons.go)
	members           memberState                // the Hub's member list from the push stream (members.go)
	profiles          profileCache               // device profiles until the next member list (profilecache.go)
	relay             relayCache                 // relay features and own publications while the stream is open (profilecache.go)
	session           string                     // this run's session id (Run); "" outside Run
	convWork          convWork                   // conversation upkeep due on the next sync (conv.go)
	readMarksLook     settledLook                // settledlook.go
	dismissals        dismissalLook              // settledlook.go
	deletedChats      deletedLook                // settledlook.go
	capsPub           capsPublisher              // this run's capability records (conv.go)
	agentSweep        agentSweep                 // the worker's look at requests to its agent (agentjob.go)
	alertWake         chan struct{}              // wakes the desktop alert loop (alerts.go)
	openConv          func(conv string) []string // RunOptions.OpenConv

	nativeNotify               func(fragment string)
	nativeNotifyContent        func(NativeNotification)
	nativeNotifyPreviewDefault NotificationPreview
	nativePreviewHost          atomic.Value                   // NotificationPreview; UI reads without racing Run callback publication
	openPage                   func(fragment string) []string // RunOptions.OpenPage (the AgentNet app's window)

	sound desktopSound

	notify       func(title, body string, argv []string, onClick func()) error // desktop notification; argv and onClick may be nil
	notifySilent func(title, body string, argv []string, onClick func()) error // the same without sound; nil: notify (tests replace notify alone)
	notifyTried  map[string]bool                                               // review items a notification was attempted for, this run
	reviewTried  map[string]bool                                               // review items a review notice was attempted for, this run
	reviewGen    string                                                        // review_to_gen those attempts were made under
	reviewMu     sync.Mutex                                                    // one review notice pass at a time (the worker's, or one during a run)
	reviewAgain  reviewAgain                                                   // operator devices skipped as not reading reports yet, looked at again after a member list event (reviewnotice.go)
	releaseMu    sync.Mutex                                                    // concurrent runs may notify release
	releaseTried string                                                        // release a notification was attempted for, this run

	// Desktop alert sound throttling (alerts.go claimAlertSound): in memory
	// only, so a restart may sound once more.
	alertSoundMu   sync.Mutex
	lastAlertSound time.Time
	lastChatSound  map[string]time.Time

	exe       string                       // the daemon's program file as started (RunOptions.Executable)
	canSwitch func() (ok bool, why string) // RunOptions.CanSwitch
	prepare   func(UpdateRequest) error    // RunOptions.PrepareSwitch
	stopRun   context.CancelFunc           // stops the current Run (switching for an update)
	update    struct {
		sync.Mutex
		pending   *UpdateRequest // requested: no new job starts
		switching *UpdateRequest // the daemon is stopping for it
		ready     bool           // started: requests are settled and looked at
	}
	auto     autoUpdate     // the daemon's automatic update (autoupdate.go)
	required requiredRecord // the Hub's refusal of this build, as recorded (updaterequired.go)
}

func paths(home string) (identityPath, dbPath string) {
	return filepath.Join(home, "identity.json"), filepath.Join(home, "agent.db")
}

// Join enrolls a new agent named agentName with an invite code.
//
// Keys and the enrollment intent are saved before the Hub is contacted, so if
// the Hub's answer is lost, running Join again with the same invite and name
// re-sends the identical request, which the Hub accepts as a replay.
func Join(ctx context.Context, home, code, agentName string) (*Agent, error) {
	return join(ctx, home, code, agentName, nil)
}

// join enrolls with the invite code; with link, the join request carries
// what link makes from this device's entry (a device link), and the state
// it returns is saved with the enrollment.
func join(ctx context.Context, home, code, agentName string, link func(identity.Public, ed25519.PrivateKey) (*protocol.JoinLink, map[string]string)) (*Agent, error) {
	inv, err := protocol.DecodeInvite(code)
	if err != nil {
		return nil, err
	}
	address := protocol.Address(inv.Label, agentName)
	if _, _, err := protocol.SplitAddress(address); err != nil {
		return nil, err
	}
	if err := secfile.EnsureDir(home); err != nil {
		return nil, err
	}
	idPath, dbPath := paths(home)
	id, err := identity.Load(idPath)
	if errors.Is(err, os.ErrNotExist) {
		if id, err = identity.Generate(); err == nil {
			err = id.Save(idPath)
		}
	}
	if err != nil {
		return nil, err
	}
	st, err := openStore(dbPath)
	if err != nil {
		return nil, err
	}
	handedOver := false
	defer func() {
		if !handedOver {
			st.db.Close()
		}
	}()
	if enrolled, _ := st.config("enrolled"); enrolled == "1" {
		return nil, fmt.Errorf("%s already holds an enrolled agent", home)
	}
	if err := st.setConfig(map[string]string{"address": address, "hub": inv.Hub, "hub_cert": inv.CertPEM, "join_secret": inv.Secret}); err != nil {
		return nil, err
	}
	conn, err := newHubConn(inv.Hub, inv.CertPEM, "", nil)
	if err != nil {
		return nil, err
	}
	defer conn.release() // the enrolled agent opens its own
	var v protocol.VersionInfo
	if err := conn.do(ctx, "GET", "/v1/version", nil, &v); err != nil {
		return nil, fmt.Errorf("cannot reach the Hub at %s: %w", inv.Hub, err)
	}
	if v.Protocol != protocol.ProtocolVersion {
		return nil, fmt.Errorf("the Hub speaks protocol %d and this agentnet %d; update the older one", v.Protocol, protocol.ProtocolVersion)
	}
	if v.RealmID != "" { // the relay's workspace identity (realm.go); an older relay names none, and none is invented
		if err := st.recordRealm(v.RealmID); err != nil {
			return nil, err
		}
	}
	req := protocol.JoinRequest{Secret: inv.Secret, Public: id.Public(address)}
	saved := map[string]string{"enrolled": "1"}
	if link != nil {
		var state map[string]string
		req.Link, state = link(req.Public, id.Sign)
		for k, v := range state {
			saved[k] = v
		}
	}
	protocol.SignJoin(&req, id.Sign)
	if err := conn.do(ctx, "POST", "/v1/join", req, nil); err != nil {
		var he *HubError
		if errors.As(err, &he) && he.Code == protocol.CodeRosterStale {
			return nil, fmt.Errorf("%w (nothing was enrolled)", ErrLinkStale)
		}
		if errors.As(err, &he) && he.Status == http.StatusConflict && he.Code == protocol.CodeAddressTaken {
			// A definite refusal: nothing was enrolled. Never pick another
			// name here; the person confirms the address they want.
			return nil, fmt.Errorf("%s: %w; nothing was enrolled, and this invitation and this computer's key are still valid. "+
				"Hub: %s. Ask the person to confirm that address or choose another NAME, then run: agentnet join --agent NAME CODE",
				address, ErrAddressTaken, he.Msg)
		}
		if errors.As(err, &he) && he.Status == http.StatusForbidden {
			// A definite refusal: this invitation can never enroll.
			return nil, fmt.Errorf("the Hub refused this invitation (%w): it is invalid, expired or already used, and nothing was enrolled. "+
				"Ask for a new invitation, then run: agentnet join --agent NAME NEW_CODE", err)
		}
		return nil, fmt.Errorf("enrollment not confirmed: %w (run the same join command again to retry)", err)
	}
	if err := st.setConfig(saved); err != nil {
		return nil, err
	}
	if err := st.deleteConfig("join_secret"); err != nil {
		return nil, err
	}
	handedOver = true
	return openAgent(home, id, st)
}

// ErrAddressTaken means the Hub refused a join because the address is
// enrolled (or was, and is revoked). The invite and keys stay usable.
var ErrAddressTaken = errors.New("address already taken on this Hub")

// Open loads an enrolled agent from home.
func Open(home string) (*Agent, error) {
	idPath, dbPath := paths(home)
	id, err := identity.Load(idPath)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, fmt.Errorf("no enrolled agent in %s; run `agentnet join` first", home)
		}
		return nil, err
	}
	st, err := openStore(dbPath)
	if err != nil {
		return nil, err
	}
	return openAgent(home, id, st)
}

// openAgent is Open on a store already open: join hands over the one it
// enrolled with rather than closing it and opening the file again (each
// opening parses the whole schema on the writer and on the reader). st is
// closed on any error.
func openAgent(home string, id *identity.Identity, st *store) (*Agent, error) {
	if enrolled, _ := st.config("enrolled"); enrolled != "1" {
		st.db.Close()
		return nil, fmt.Errorf("enrollment in %s is incomplete; run `agentnet join` again with the same invitation "+
			"(with another NAME if the Hub said the address was taken)", home)
	}
	if err := st.settleLeftoverNotices(); err != nil { // once: one review card per host (reviewsupersede.go)
		st.db.Close()
		return nil, err
	}
	if err := st.clearOldDefaultLimit(); err != nil { // once: no platform time limit on agent work (responder.go)
		st.db.Close()
		return nil, err
	}
	wake := make(chan struct{}, 1)
	wakeFeed := newChangeFeed()
	a := &Agent{home: home, id: id, store: st, heartbeat: protocol.HeartbeatInterval, Logf: func(string, ...any) {}, workerWake: wake, codexWithdrawKick: make(chan struct{}, 1), workerUrgent: make(chan struct{}, 1), workerWakeFeed: wakeFeed, wakeWorker: func() {
		wakeFeed.bump()
		select {
		case wake <- struct{}{}:
		default:
		}
	},
		changes: newChangeFeed(), alertWake: make(chan struct{}, 1), statusWake: make(chan struct{}, 1), networkWake: make(chan struct{}, 1)}
	a.notify = a.desktopNotify
	if os.Getenv("AGENTNET_NOTIFY") != "off" {
		a.notifySilent = a.desktopNotifySilent
	}
	st.onChange = a.changes.bumpStored
	st.onJobReady = func() { a.wakeWorkerNow(); a.notifyOwnWork() }
	var hubURL, cert string
	var err error
	if a.Address, err = st.config("address"); err == nil {
		if hubURL, err = st.config("hub"); err == nil {
			cert, err = st.config("hub_cert")
		}
	}
	if err == nil {
		a.hub, err = newHubConn(hubURL, cert, a.Address, id.Sign)
	}
	if err != nil {
		st.db.Close()
		return nil, fmt.Errorf("corrupt agent config: %w", err)
	}
	if err := a.ensureDefaultAgent(); err != nil {
		a.hub.release()
		st.db.Close()
		return nil, err
	}
	if err := a.recoverInvalidGroupHistory(); err != nil {
		a.hub.release()
		st.db.Close()
		return nil, err
	}
	if err := a.recoverInvalidLifecycleHistory(); err != nil {
		a.hub.release()
		st.db.Close()
		return nil, err
	}
	if err := a.recoverErasedDeviceHistory(); err != nil {
		a.hub.release()
		st.db.Close()
		return nil, err
	}
	if err := a.recoverInvalidStatuses(); err != nil {
		a.hub.release()
		st.db.Close()
		return nil, err
	}
	if err := a.recoverRefusedGuestHistory(); err != nil {
		a.hub.release()
		st.db.Close()
		return nil, err
	}
	if err := a.recoverFrozenMemberCarriers(); err != nil {
		a.hub.release()
		st.db.Close()
		return nil, err
	}
	if err := a.recoverFrozenRecordConflicts(); err != nil {
		a.hub.release()
		st.db.Close()
		return nil, err
	}
	a.hub.workspaceCheck = a.WorkspaceRequestGuard()
	a.hub.gate = &updateGate{refused: a.noteUpdateRequired} // the Hub's refusal of this build (updaterequired.go)
	if u, ok := st.updateRequired(); ok {
		a.hub.gate.refusal = updateRequiredError(u.Latest, u.URL)
	}
	a.typing.groupMembers = a.GroupMembers // verified effective group membership (groups.go); never the frozen root
	return a, nil
}

// Close releases local storage and the agent's unused Hub connections.
func (a *Agent) Close() error {
	a.fetches.stop()
	a.stopArchivePosts()
	a.queued.stop()
	a.stopBackgroundPosts()
	a.typingDisconnected()
	a.hub.release()
	a.required.writes.Wait() // a refusal met is recorded before the database closes
	return a.store.db.Close()
}

// Self returns this agent's own directory entry.
func (a *Agent) Self() identity.Public { return a.id.Public(a.Address) }

// directory reads the Hub's verified entry for address, once per action
// (roundtrips.go).
func (a *Agent) directory(ctx context.Context, address string) (protocol.DirectoryEntry, error) {
	return askOnce(ctx, func(rt *roundTrips) *map[string]*roundTrip[protocol.DirectoryEntry] { return &rt.dir }, address, func() (protocol.DirectoryEntry, error) {
		return a.askDirectory(ctx, address)
	})
}

func (a *Agent) askDirectory(ctx context.Context, address string) (protocol.DirectoryEntry, error) {
	var e protocol.DirectoryEntry
	label, name, err := protocol.SplitAddress(address)
	if err != nil {
		return e, errors.Join(errPermanent, err)
	}
	if err := a.hub.do(ctx, "GET", "/v1/agents/"+label+"/"+name, nil, &e); err != nil {
		return e, err
	}
	if e.Public.Address != address {
		return e, errors.Join(errPermanent, errors.New("directory answered for a different address"))
	}
	if err := e.Public.Verify(); err != nil {
		return e, errors.Join(errPermanent, err)
	}
	if e.Revoked && e.Deleted {
		if err := a.store.noteDeletedAccount(address, e.Public.Fingerprint()); err != nil {
			a.Logf("deleted account %s: %v", address, err)
		}
	}
	return e, nil
}

func sameKeys(a, b identity.Public) bool {
	return bytes.Equal(a.SignKey, b.SignKey) && a.BoxRecipient == b.BoxRecipient
}

// sendKey returns the trusted key for a recipient. The first key seen is
// pinned; a later different key blocks sending until Trust is called.
//
// When the Hub is unreachable a previously pinned key is used so the message
// can be queued; the Hub still refuses it later if the recipient is revoked.
func (a *Agent) sendKey(ctx context.Context, address string) (identity.Public, error) {
	return a.sendKeyExpected(ctx, address, "")
}

func (a *Agent) sendKeyLive(ctx context.Context, address string) (identity.Public, error) {
	return a.sendKeyWith(ctx, address, "", true)
}

func (a *Agent) sendKeyExpected(ctx context.Context, address, expected string) (identity.Public, error) {
	return a.sendKeyWith(ctx, address, expected, ctx.Value(relayIngressKey{}) != nil)
}

func (a *Agent) sendKeyWith(ctx context.Context, address, expected string, live bool) (identity.Public, error) {
	pinned, _, found, err := a.store.peer(address)
	if err != nil {
		return identity.Public{}, err
	}
	if found {
		// What is known here holds whatever the directory answered, or a
		// cached answer from earlier in this action: a pending key change and
		// a recorded revocation refuse (currentSendKey).
		if err := currentSendKey(a.store.db, address, pinned.Fingerprint()); err != nil {
			return identity.Public{}, err
		}
	}
	if found && !live && a.listedKey(address, pinned.Fingerprint()) {
		return pinned, nil // the Hub's newest, by the push stream's word
	}
	e, err := a.directory(ctx, address)
	if err != nil {
		if found && retryable(err) {
			return pinned, nil
		}
		return identity.Public{}, err
	}
	if e.Revoked {
		return identity.Public{}, ErrPeerRevoked
	}
	if !found {
		if expected != "" && e.Public.Fingerprint() != expected {
			return identity.Public{}, fmt.Errorf("%s's directory key does not match its current verified recipient key", address)
		}
		return e.Public, a.store.pin(e.Public)
	}
	if sameKeys(pinned, e.Public) {
		return pinned, nil
	}
	if err := a.store.setPending(e.Public); err != nil {
		return identity.Public{}, err
	}
	return identity.Public{}, &KeyChangedError{address, pinned.Fingerprint(), e.Public.Fingerprint()}
}

// currentSendKey: fp is still the exact key pinned here for address, with no
// pending change and no recorded revocation of it. A local read, so a store
// can repeat it inside its own transaction.
func currentSendKey(q dbq, address, fp string) error {
	pinned, found, err := pinnedKey(q, address)
	if err != nil {
		return err
	}
	if !found {
		return fmt.Errorf("no trusted key for %s", address)
	}
	var pending sql.NullString
	if err = q.QueryRow(`SELECT pending FROM peers WHERE address=?`, address).Scan(&pending); err != nil {
		return err
	}
	if pending.Valid {
		var offered identity.Public
		if err = json.Unmarshal([]byte(pending.String), &offered); err != nil {
			return err
		}
		if !sameKeys(offered, pinned) { // a record naming the pinned key itself is no change
			return &KeyChangedError{address, pinned.Fingerprint(), offered.Fingerprint()}
		}
	}
	if pinned.Fingerprint() != fp {
		return &KeyChangedError{address, fp, pinned.Fingerprint()}
	}
	return currentDeliveryRecipient(q, address, fp)
}

// SendResult reports what is known about a message after Send.
type SendResult struct {
	ID     string `json:"id"`
	Path   string `json:"path,omitempty"`   // direct or relay once handed over
	State  string `json:"state"`            // queued, custody or delivered
	Detail string `json:"detail,omitempty"` // why it is still queued
}

// Outgoing is a message to send.
type Outgoing struct {
	RequestFollowup *envelope.FollowupRef // explicit original request, separate from legacy local summaries
	To              string                // person/agent, or person/agent#session for one running daemon
	Body            string
	ReplyTo         string
	Quote           string
	TopicDone       bool
	Files           []string
	Named           []OutgoingFile // more files, each with the name it is shown under (a page's staged uploads)
	Fallback        bool           // if the addressed session has ended, deliver to the agent's inbox
	Kind            string         // envelope.KindMessage (default), KindQuestion or KindTask
	// Wait, if positive, waits up to this long for the recipient's receipt
	// after the Hub takes custody (one request, woken by the receipt).
	Wait    time.Duration
	Status  string           // outcome, for answers and results
	Target  *envelope.Target // named executor on a question/task; negotiated with agi1
	AgentID string           // named executor author on an answer/result
	// FollowUp, if set, stays local: when the recipient's first reply
	// arrives, the worker processes it once with these instructions and
	// stores a summary (or a needs-human flag) for the local user. It never
	// sends anything back.
	FollowUp      string
	ReplyReceiver *ReplyReceiver // explicit local return selection; never sent on wire

	releaseSpoolLock func()

	// claim runs in the transaction that stores the outgoing message; it
	// records which received question or task the message answers.
	claim func(tx *sql.Tx, replyID string) error
}

const maxFollowUp = 4 << 10

// desktopNotify shows a notification unless AGENTNET_NOTIFY=off (for
// servers and tests). Click support is provided by the native notifier.
func (a *Agent) desktopNotify(title, body string, argv []string, onClick func()) error {
	if os.Getenv("AGENTNET_NOTIFY") == "off" {
		return errors.New("turned off by AGENTNET_NOTIFY=off")
	}
	if runtime.GOOS == "windows" {
		if s := a.sound.live.Load(); s != nil && len(s.wave) != 0 {
			return notify.ShowWithSound(title, body, argv, onClick, s.wave, s.RespectDND)
		}
	}
	return notify.ShowAction(title, body, argv, onClick)
}

// desktopNotifySilent is desktopNotify without any sound, for an alert
// within a burst that already sounded (alerts.go claimAlertSound).
func (a *Agent) desktopNotifySilent(title, body string, argv []string, onClick func()) error {
	if os.Getenv("AGENTNET_NOTIFY") == "off" {
		return errors.New("turned off by AGENTNET_NOTIFY=off")
	}
	return notify.ShowSilent(title, body, argv, onClick)
}

// Send is SendMessage for the common case.
func (a *Agent) Send(ctx context.Context, to, body, replyTo string, files ...string) (SendResult, error) {
	return a.SendMessage(ctx, Outgoing{To: to, Body: body, ReplyTo: replyTo, Files: files})
}

// SendMessage encrypts the body and files to the recipient and delivers
// them: straight to a reachable daemon of the recipient when one advertises
// a verified endpoint, otherwise (or if that fails) through the Hub. Files
// are encrypted into a private spool first; if the Hub is unreachable the
// message stays queued and the daemon resumes it.
func (a *Agent) SendMessage(ctx context.Context, m Outgoing) (SendResult, error) {
	id, err := sendID(ctx)
	if err != nil {
		return SendResult{}, err
	}
	binding, err := a.prepareReplyReceiver(m.ReplyReceiver)
	if err != nil {
		return SendResult{}, err
	}
	receiverStored := false
	defer func() {
		if !receiverStored && binding != nil && binding.setup != nil {
			a.releaseSpool(envelope.Envelope{Blobs: blobsOf(binding.setup.in.Attachments)})
		}
	}()
	if binding != nil && m.FollowUp != "" {
		return SendResult{}, errors.New("explicit reply receiver cannot use legacy follow-up")
	}
	if m.ReplyTo != "" { // never continue a conversation (DM) in the older format
		if conv, err := a.store.convOf(m.ReplyTo); err != nil {
			return SendResult{}, err
		} else if conv != "" {
			return SendResult{}, ErrConversationItem
		}
	}
	if len(m.Files)+len(m.Named) > envelope.MaxAttachments {
		return SendResult{}, fmt.Errorf("at most %d attachments per message", envelope.MaxAttachments)
	}
	if len(m.FollowUp) > maxFollowUp {
		return SendResult{}, fmt.Errorf("follow-up instructions are limited to %d bytes", maxFollowUp)
	}
	to, session, err := protocol.SplitTarget(m.To)
	if err != nil {
		return SendResult{}, err
	}
	if m.Quote != "" {
		var peer string
		err := a.store.db.QueryRow(`SELECT sender FROM inbox WHERE id=? AND conv IS NULL UNION ALL SELECT recipient FROM outbox WHERE id=? AND conv IS NULL`, m.Quote, m.Quote).Scan(&peer)
		if err != nil || peer != to {
			return SendResult{}, errors.New("quote stays within its device conversation")
		}
	}
	peer, err := a.sendKey(ctx, to)
	if err != nil {
		return SendResult{}, err
	}
	recipient, err := peer.Recipient()
	if err != nil {
		return SendResult{}, err
	}
	var route *protocol.SessionAd
	if infos, err := a.sessions(ctx, to); err == nil {
		if session != "" && !m.Fallback && !live(infos, session) {
			return SendResult{}, ErrSessionExpired
		}
		route = a.directRoute(infos, to, session, peer)
	}
	if m.Kind == "" {
		m.Kind = envelope.KindMessage
	}
	in := envelope.Inner{
		ID: id, From: a.Address, To: to, TS: time.Now().Unix(),
		Kind: m.Kind, Body: m.Body, ReplyTo: m.ReplyTo, Quote: m.Quote, TopicDone: m.TopicDone, Session: session, Fallback: m.Fallback, Status: m.Status,
		Target: m.Target, AgentID: m.AgentID, Followup: m.RequestFollowup,
	}
	if namedAgentFields(in) {
		if m.Target != nil && (m.Target.Address != to || m.Target.Fingerprint != peer.Fingerprint()) {
			return SendResult{}, errors.New("selected agent does not belong to the verified recipient key")
		}
		if err := a.requireAgentIdentity(ctx, peer); err != nil && !retryable(err) && !isResponderProgress(in) { // progress waits instead
			return SendResult{}, err
		}
	}
	if len(m.Files)+len(m.Named) > 0 {
		// Cleanup must not see spooled files before the outbox refers to them.
		release, err := lockfile.Wait(a.spoolLockPath())
		if err != nil {
			return SendResult{}, err
		}
		defer release() // idempotent; released early below, before delivery
		m.releaseSpoolLock = release
	}
	files := make([]OutgoingFile, 0, len(m.Files)+len(m.Named))
	for _, path := range m.Files {
		files = append(files, OutgoingFile{Path: path})
	}
	for _, f := range append(files, m.Named...) {
		att, err := a.spoolNamed(f, recipient)
		if err != nil {
			a.releaseSpool(envelope.Envelope{ID: in.ID, Blobs: blobsOf(in.Attachments)})
			return SendResult{}, err
		}
		in.Attachments = append(in.Attachments, att)
	}
	for _, f := range append(files, m.Named...) {
		// This device's own copy (encrypted to its own key), so the sender
		// can open what it sent later: the spooled copy is readable by the
		// recipient only (historyfiles.go keepSent, as conversation sends do).
		if err := a.keepSent(f.Path); err != nil {
			a.releaseSpool(envelope.Envelope{ID: in.ID, Blobs: blobsOf(in.Attachments)})
			return SendResult{}, err
		}
	}
	returnHost, e := a.receiverReturnHost(ctx, in.ReplyTo)
	if e != nil {
		a.releaseSpool(envelope.Envelope{Blobs: blobsOf(in.Attachments)})
		return SendResult{}, e
	}
	var returnCopy *outCopy
	defer func() {
		if !receiverStored && returnCopy != nil {
			a.releaseSpool(envelope.Envelope{Blobs: blobsOf(returnCopy.in.Attachments)})
		}
	}()
	if returnHost != nil {
		if binding != nil {
			return SendResult{}, errors.New("an explicit new receiver cannot replace an original request return destination")
		}
		c, e := a.receiverReturnCopy(ctx, in, append(files, m.Named...), *returnHost)
		if e != nil {
			return SendResult{}, e
		}
		returnCopy = &c
	}
	var remoteCopies []outCopy
	if binding != nil && binding.receiver.Host != nil {
		remoteCopies = []outCopy{{in: in, recipientFP: peer.Fingerprint()}}
		if err := a.prepareRemoteCopies(ctx, binding, remoteCopies, append(files, m.Named...)); err != nil {
			a.releaseSpool(envelope.Envelope{ID: in.ID, Blobs: blobsOf(in.Attachments)})
			if binding.setup != nil {
				a.releaseSpool(envelope.Envelope{Blobs: blobsOf(binding.setup.in.Attachments)})
			}
			return SendResult{}, err
		}
		in = remoteCopies[0].in
	}
	var env envelope.Envelope
	if len(remoteCopies) > 0 {
		env = remoteCopies[0].env
	} else {
		env, err = envelope.Seal(in, a.id.Sign, recipient)
	}
	if err == nil {
		beforeOutbox()
		if returnCopy != nil {
			if m.FollowUp != "" {
				return SendResult{}, errors.New("legacy follow-up cannot replace committed return fanout")
			}
			guard := func(tx *sql.Tx, id string) error {
				if e := receiverReturnCurrent(tx, in.ReplyTo, *returnHost); e != nil {
					return e
				}
				if m.claim != nil {
					return m.claim(tx, id)
				}
				return nil
			}
			err = a.store.addConvOutbox([]outCopy{{in: in, env: env, state: stateQueued, recipientFP: peer.Fingerprint()}, *returnCopy}, envelope.Inner{}, guard, "")
		} else {
			err = a.store.addOutbox(env, in, m.FollowUp, m.claim, boundOutgoing{binding: binding, fingerprint: peer.Fingerprint()})
		}
	}
	if err != nil {
		a.releaseSpool(envelope.Envelope{ID: in.ID, Blobs: blobsOf(in.Attachments)})
		return SendResult{}, err
	}
	receiverStored = true
	a.convWork.due(convHistory)
	a.kickNow()
	defer notifyDaemon(a.home)
	if m.releaseSpoolLock != nil {
		m.releaseSpoolLock()
	}
	if queuedSend(ctx) {
		if route != nil {
			a.routeHints.Store(env.ID, route)
		}
		a.NoteChange()
		a.postOutboxBackground()
		state, _, _, _ := a.store.outboxState(env.ID)
		return SendResult{ID: env.ID, State: state}, nil
	}
	if binding != nil && binding.remote != nil && binding.remote.Role == "origin" {
		if _, err := a.deliver(ctx, binding.setup.env, nil); err != nil && !retryable(err) {
			return SendResult{ID: env.ID, State: stateReceiverWaiting, Detail: err.Error()}, err
		}
		return SendResult{ID: env.ID, State: stateReceiverWaiting, Detail: "awaiting exact selected-host delegation approval"}, nil
	}
	if returnCopy != nil {
		if _, e := a.deliver(ctx, returnCopy.env, nil); e != nil && !retryable(e) {
			return SendResult{ID: env.ID, State: stateQueued, Detail: e.Error()}, e
		}
	}
	res, err := a.deliver(ctx, env, route)
	if err != nil || m.Wait <= 0 || res.Path != protocol.PathRelay || res.State != protocol.StateCustody {
		return res, err // direct delivery already has the recipient's receipt
	}
	if a.store.suspendedDevices()[env.To] {
		res.Detail = SuspendedText(env.To) // in the relay's custody until then: nobody waits for it
		return res, nil
	}
	if r, werr := a.waitReceipt(ctx, env.ID, m.Wait); werr == nil && r.State != "" {
		res.State = r.State
		if r.State != protocol.StateCustody {
			if a.store.setOutboxState(env.ID, r.State, "", "") == nil && r.State == protocol.StateDelivered {
				a.wakeDeliveryMarks()
			}
		}
	}
	return res, nil // custody stays true even if the wait was cut short
}

func blobsOf(atts []envelope.Attachment) []envelope.Blob {
	var out []envelope.Blob
	for _, a := range atts {
		out = append(out, a.Blob)
	}
	return out
}

// deliver tries the direct route (if any) and then the Hub. The spool is
// released only once one of them has confirmed custody of the message.
func (a *Agent) deliver(ctx context.Context, env envelope.Envelope, route *protocol.SessionAd) (SendResult, error) {
	unlock, err := a.deliveryLocks.acquire(ctx, env.ID)
	if err != nil {
		return SendResult{}, err
	}
	defer unlock()
	if state, path, found, e := a.store.outboxState(env.ID); e != nil {
		return SendResult{}, e
	} else if found && (state == stateNotDelivered || state == stateReceiverWaiting || state == protocol.StateCustody || state == protocol.StateDelivered || state == protocol.StateQuarantined || state == protocol.StateExpired) {
		return SendResult{ID: env.ID, State: state, Path: path}, nil
	}
	if ok, err := a.receiverOriginalMayDeliver(env); err != nil || !ok {
		state, _, _, _ := a.store.outboxState(env.ID)
		return SendResult{ID: env.ID, State: state}, err
	}
	var storedHuman, storedRequired, storedSub, storedOrigin string
	var replicationLive, guestCopy bool
	if err := a.store.db.QueryRow(`SELECT coalesce(human,''),coalesce(required_cap,''),coalesce(sub,''),coalesce(origin,''),replication_live,
		EXISTS(SELECT 1 FROM guest_history_copies g WHERE g.carrier=outbox.id AND g.carrier<>'') FROM outbox WHERE id=?`, env.ID).Scan(&storedHuman, &storedRequired, &storedSub, &storedOrigin, &replicationLive, &guestCopy); err != nil {
		return SendResult{}, err
	}
	// The end of a guest's visit is recorded before the check of what goes to
	// them or to their linked devices, or after its handover, never between.
	if guestCopy || storedHuman != "" || storedRequired == protocol.CapHumanParticipation && storedSub == envelope.SubExcerpt {
		a.humanMu.RLock()
		defer a.humanMu.RUnlock()
	}
	n, err := copyNeedsOf(a.store.db, env.ID, env.V)
	if err != nil {
		return SendResult{}, err
	}
	required, conv, sub, capturedFP := n.required, n.conv, n.sub, n.capturedFP
	if n.organizationCap && sub == "" && storedOrigin != envelope.OriginAgentOrganization {
		if err := topicOrganizationAuthor(a.store.db, conv, a.Address, a.Self().Fingerprint()); err != nil {
			return SendResult{ID: env.ID, State: stateConvWaiting, Detail: err.Error()}, a.store.setOutboxState(env.ID, stateConvWaiting, err.Error(), "")
		}
	}
	if required != "" {
		askAhead(ctx, func() { a.peerProfile(ctx, env.To) }) // readerCheck's, asked with the key
		key, err := a.sendKey(ctx, env.To)
		if err == nil && (n.followup || n.proposal || required == protocol.CapAgentReaction || required == protocol.CapControl || required == protocol.CapControlV2 || required == protocol.CapContinuation || required == protocol.CapOwnSyncV3) && capturedFP != "" && key.Fingerprint() != capturedFP {
			// Sealed for the reader key captured at enqueue: never for its replacement.
			a.store.setOutboxState(env.ID, stateNotDelivered, "not sent: the reader's key changed", "")
			return SendResult{ID: env.ID, State: stateNotDelivered}, nil
		}
		if err == nil {
			err = a.readerCheck(ctx, env.To, key, n) // the same list releaseConv releases a waiting copy by
		}
		if err != nil {
			var wait *copyWait
			if errors.As(err, &wait) {
				return SendResult{ID: env.ID, State: stateConvWaiting, Detail: wait.why}, a.store.setOutboxState(env.ID, stateConvWaiting, wait.why, "")
			}
			// Waiting copies release when the recipient's signed capabilities
			// change; progress is never sent unmarked to an older session.
			if (n.steer || n.proposal || conv != "" || sub == envelope.SubHistoryArchive || required == protocol.CapHistoryArchive || required == protocol.CapModelSync || required == protocol.CapModelSyncV2 || required == protocol.CapOwnSyncV2 || required == protocol.CapOwnSyncV3 || required == protocol.CapReadSync || required == protocol.CapReadSyncV2 || required == protocol.CapReadSyncV3 || required == protocol.CapDirectTopicSync || required == protocol.CapTopicStateSync || required == protocol.CapTopicStateSyncV2 || required == protocol.CapReminderSync || required == protocol.CapReminderSyncV2 || required == protocol.CapProgress || required == protocol.CapAgentReaction || required == protocol.CapReminderSyncV3) && errors.Is(err, errAgentIdentityUnsupported) {
				return SendResult{ID: env.ID, State: stateConvWaiting, Detail: WaitPeerUpdate + err.Error()}, a.store.setOutboxState(env.ID, stateConvWaiting, WaitPeerUpdate+err.Error(), "")
			}
			if retryable(err) {
				a.retrySendSoon(err)
				return SendResult{ID: env.ID, State: stateQueued, Detail: err.Error()}, a.store.setOutboxState(env.ID, stateQueued, err.Error(), "")
			}
			a.store.setOutboxState(env.ID, stateFailed, err.Error(), "")
			a.convWork.resweep()
			return SendResult{ID: env.ID, State: stateFailed}, err
		}
	}
	if sub == envelope.SubRootSync {
		ok, err := a.rootSyncDelivery(ctx, env, capturedFP)
		if err != nil || !ok {
			state, _, _, _ := a.store.outboxState(env.ID)
			return SendResult{ID: env.ID, State: state}, err
		}
	}
	if ok, err := a.mayDeliver(env); err != nil || !ok {
		state, _, _, _ := a.store.outboxState(env.ID)
		return SendResult{ID: env.ID, State: state}, err
	}
	// Only an original handover creates delivery work. Sending a carrier
	// never starts another history pass. Group copies share one wake.
	handover := func(state, path string) (SendResult, error) {
		result, e := a.handedOver(env, state, path)
		if e == nil && storedSub == "" && (state == protocol.StateCustody || state == protocol.StateDelivered) {
			a.wakeDeliveryMarks()
		}
		return result, e
	}
	if route != nil {
		r, err := a.sendDirect(ctx, env, *route)
		if err == nil {
			return handover(r.State, protocol.PathDirect)
		}
		var stopped *directDeliveryStopped
		if errors.As(err, &stopped) {
			state, _, _, _ := a.store.outboxState(env.ID)
			return SendResult{ID: env.ID, State: state}, stopped.cause
		}
		a.Logf("direct delivery to %s failed (%v); using the Hub", route.Endpoint, err)
		if err := a.store.coolRoute(route.Endpoint, time.Now().Add(routeCooldown)); err != nil {
			a.Logf("route cooldown: %v", err)
		}
	}
	var r protocol.Receipt
	err = a.hub.gate.beforePost(env.Kind) // what a suspended device may not post keeps its files here (updaterequired.go)
	if err == nil {
		err = a.uploadAll(ctx, env)
	}
	if err == nil && len(env.Blobs) > 0 {
		// Uploading files takes time: decide again, from what is stored
		// now, just before the message itself is handed over (a person
		// frozen meanwhile keeps it queued, its files uploaded).
		if ok, err := a.receiverOriginalMayDeliver(env); err != nil || !ok {
			state, _, _, _ := a.store.outboxState(env.ID)
			return SendResult{ID: env.ID, State: state}, err
		}
		if ok, err := a.mayDeliver(env); err != nil || !ok {
			state, _, _, _ := a.store.outboxState(env.ID)
			return SendResult{ID: env.ID, State: state}, err
		}
	}
	if err == nil {
		if ok, e := a.beginHandover(env); e != nil || !ok {
			state, _, _, _ := a.store.outboxState(env.ID)
			return SendResult{ID: env.ID, State: state}, e
		}
		path := "/v1/messages"
		if isSyncSub(sub) && !replicationLive {
			path += "?" + protocol.MessageLaneQuery + "=" + protocol.MessageLaneSync
		}
		err = a.hub.do(ctx, "POST", path, env, &r)
	}
	switch {
	case err == nil:
		return handover(r.State, protocol.PathRelay)
	case retryable(err):
		a.retrySendSoon(err)
		detail := sendErrorDetail(err)
		return SendResult{ID: env.ID, State: stateQueued, Detail: detail}, a.store.setOutboxState(env.ID, stateQueued, detail, "")
	default:
		var he *HubError
		if errors.As(err, &he) && he.Code == protocol.CodeRecipientRevoked {
			_, _ = a.askDirectory(ctx, env.To) // learns deleted-account status even if raced ahead of the members push
		}
		detail := sendErrorDetail(err)
		a.store.setOutboxState(env.ID, stateFailed, detail, "")
		a.convWork.resweep()
		return SendResult{ID: env.ID, State: stateFailed, Detail: detail}, err
	}
}

// beforeOutbox lets tests pause a send between spooling and the outbox write.
var beforeOutbox = func() {}

func (a *Agent) spoolLockPath() string { return filepath.Join(a.home, "spool.lock") }

// handedOver records who now holds the message, then frees the spool: the
// receipt is persisted before the sender's own copy of the files goes.
func (a *Agent) handedOver(env envelope.Envelope, state, path string) (SendResult, error) {
	var err error
	if len(env.Blobs) == 0 {
		err = a.store.setOutboxState(env.ID, state, "", path)
	} else {
		err = a.recordFileHandover(env.ID, state, path)
	}
	if err != nil {
		return SendResult{}, err
	}
	a.sendRetry.succeeded()
	if len(env.Blobs) != 0 {
		a.removeSpoolFiles(env)
	}
	return SendResult{ID: env.ID, State: state, Path: path}, nil
}

// FlushOutbox retries queued messages, yielding after history progress when
// an admitted file request needs its next upkeep turn.
func (a *Agent) FlushOutbox(ctx context.Context) error {
	if err := a.flushOutbox(ctx, false); err != nil {
		return err
	}
	return a.flushLane(ctx, false, true)
}

// filesOnly gives one requested file a turn before bulk conversation upkeep.
// It uses the same durable outbox, serialization and final delivery checks.
func (a *Agent) flushOutbox(ctx context.Context, filesOnly bool) error {
	return a.flushLane(ctx, filesOnly, false)
}

func (a *Agent) flushLane(ctx context.Context, filesOnly, syncOnly bool) error {
	a.initFlushLanes()
	lock := a.flushLock
	if syncOnly {
		lock = a.syncFlushLock
	}
	select {
	case lock <- struct{}{}:
	case <-ctx.Done():
		return ctx.Err()
	}
	defer func() { <-lock }()
	if _, err := a.holdEndedOutputs(""); err != nil {
		return err
	}
	if !syncOnly {
		return a.flushRecipients(ctx, filesOnly)
	}
	envs, err := a.store.queuedLane(filesOnly, syncOnly)
	if err != nil {
		return err
	}
	return a.flushCopies(ctx, envs, syncOnly)
}

func (a *Agent) initFlushLanes() {
	a.flushOnce.Do(func() {
		a.flushLock = make(chan struct{}, 1)
		a.syncFlushLock = make(chan struct{}, 1)
		a.flushWake = make(chan struct{}, 1)
	})
}

// A stalled device must not hold other recipients behind its upload timeout.
// Each recipient retains its original FIFO and delivery gates; only independent
// recipients share the four network slots. Wakes admit fresh messages into free
// slots while another recipient is still uploading.
func (a *Agent) flushRecipients(ctx context.Context, filesOnly bool) error {
	type result struct {
		to  string
		err error
	}
	results := make(chan result, 4)
	active, seen := map[string]bool{}, map[string]bool{}
	var firstErr error
	for {
		if firstErr == nil && ctx.Err() == nil {
			envs, err := a.store.queuedLane(filesOnly, false)
			if err != nil {
				firstErr = err
			} else {
				groups := map[string][]envelope.Envelope{}
				var order []string
				for _, env := range envs {
					if seen[env.ID] || active[env.To] {
						continue
					}
					if len(groups[env.To]) == 0 {
						order = append(order, env.To)
					}
					groups[env.To] = append(groups[env.To], env)
				}
				for _, to := range order {
					if len(active) == 4 {
						break
					}
					copies := groups[to]
					for _, env := range copies {
						seen[env.ID] = true
					}
					active[to] = true
					go func() { results <- result{to, a.flushCopies(ctx, copies, false)} }()
				}
			}
		}
		if len(active) == 0 {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			return firstErr
		}
		select {
		case r := <-results:
			delete(active, r.to)
			if firstErr == nil {
				firstErr = r.err
			}
		case <-a.flushWake:
		}
	}
}

// deliverEach delivers the copies of one send: those to different devices
// at once, in the four network slots flushRecipients shares, each device's
// in order. Results are by index.
func (a *Agent) deliverEach(ctx context.Context, envs []envelope.Envelope) ([]SendResult, []error) {
	res, errs := make([]SendResult, len(envs)), make([]error, len(envs))
	byDevice := map[string][]int{}
	var devices []string
	for i, env := range envs {
		if len(byDevice[env.To]) == 0 {
			devices = append(devices, env.To)
		}
		byDevice[env.To] = append(byDevice[env.To], i)
	}
	slots := make(chan struct{}, 4)
	var wg sync.WaitGroup
	for _, to := range devices {
		wg.Go(func() {
			slots <- struct{}{}
			defer func() { <-slots }()
			for _, i := range byDevice[to] {
				res[i], errs[i] = a.deliver(ctx, envs[i], nil)
			}
		})
	}
	wg.Wait()
	return res, errs
}

func (a *Agent) flushCopies(ctx context.Context, envs []envelope.Envelope, syncOnly bool) error {
	ctx = withRoundTrips(ctx) // one batch asks the Hub each check once
	blocked := map[string]bool{}
	// Readable turns share a FIFO. Controls, history, context carriers and
	// private receiver operations pass their existing gates independently.
	const turn = `ref_id IS NULL AND coalesce(sub,'') NOT IN ` + recordSubs + ` AND coalesce(sub,'') NOT IN ('history','device-history','device-file','file')
		AND NOT (` + privateReceiverSetupOutbox + `)`
	for _, env := range envs {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		var conv, sub string
		var ordered bool
		if err := a.store.db.QueryRow(`SELECT coalesce(conv, ''), coalesce(sub,''), `+turn+` FROM outbox WHERE id=?`, env.ID).Scan(&conv, &sub, &ordered); err != nil {
			return err
		}
		key := conv + "\x00" + env.To
		if ordered {
			// An older waiting turn stays a barrier until its normal
			// capability/receiver release makes it sendable.
			var older int
			if err := a.store.db.QueryRow(`SELECT count(*) FROM outbox WHERE `+turn+` AND recipient=? AND coalesce(conv,'')=? AND rowid<(SELECT rowid FROM outbox WHERE id=?) AND state IN (?,?,?)`, env.To, conv, env.ID, stateQueued, stateConvWaiting, stateReceiverWaiting).Scan(&older); err != nil {
				return err
			}
			if older > 0 {
				blocked[key] = true
			}
		} else {
			key = "aux\x00" + env.ID
		}
		if blocked[key] {
			continue
		}
		if a.hub.gate.holding() && !drainsWork(env.Kind) {
			blocked[key] = true // the Hub refuses this build: it waits for the updated program (updaterequired.go)
			continue
		}
		var route *protocol.SessionAd
		if hint, ok := a.routeHints.LoadAndDelete(env.ID); ok {
			route = hint.(*protocol.SessionAd)
		}
		res, err := a.deliver(ctx, env, route)
		if err != nil && !retryable(err) {
			a.Logf("message %s to %s rejected: %v", env.ID, env.To, err)
		}
		if res.State == stateQueued || retryable(err) {
			blocked[key] = true
		}
		// A late readable turn gets the next live delivery turn; its independent
		// sender also runs while this carrier's network request is still held.
		if syncOnly {
			if err := a.flushOutbox(ctx, false); err != nil {
				return err
			}
		}
		// An admitted file request may arrive while this batch is sending.
		// Give the existing upkeep worker a turn after one history carrier;
		// history still advances even while further files are requested.
		if sub == envelope.SubHistory && res.State != "" && res.State != stateQueued && !retryable(err) && a.convWork.bits.Load()&convServe != 0 {
			a.kickNow()
			return nil
		}
	}
	return nil
}

// waitReceipt asks the Hub to answer as soon as message id leaves custody,
// or with its current state after wait. A Hub without this endpoint answers
// 404 and the caller keeps what it knew.
func (a *Agent) waitReceipt(ctx context.Context, id string, wait time.Duration) (protocol.Receipt, error) {
	var r protocol.Receipt
	path := "/v1/messages/" + url.PathEscape(id) + "/wait?timeout=" + url.QueryEscape(wait.String())
	c := *a.hub
	c.timeout = wait + requestTimeout
	err := c.do(ctx, "GET", path, nil, &r)
	return r, err
}

// Status reports what is known about message id: for a direct delivery,
// the recipient's own receipt; otherwise what the Hub can prove. With wait,
// a message still in the Hub's custody is waited on for up to that long.
func (a *Agent) Status(ctx context.Context, id string, wait time.Duration) (protocol.Receipt, error) {
	state, path, found, err := a.store.outboxState(id)
	if err != nil {
		return protocol.Receipt{}, err
	}
	if !found { // the Hub answers a recipient too: never report a received message as one sent
		var sender string
		if err := a.store.db.QueryRow(`SELECT sender FROM inbox WHERE id = ? AND local = 0`, id).Scan(&sender); err == nil {
			return protocol.Receipt{}, fmt.Errorf("%s is a message received here from %s: status reports messages sent from here", id, sender)
		} else if !errors.Is(err, sql.ErrNoRows) {
			return protocol.Receipt{}, err
		}
	}
	if found && path == protocol.PathDirect {
		return protocol.Receipt{ID: id, State: state, Path: path}, nil
	}
	var r protocol.Receipt
	if wait > 0 {
		r, err = a.waitReceipt(ctx, id, wait)
		var he *HubError
		if (errors.As(err, &he) && he.Status == 404 && he.Msg != "unknown message") || (err == nil && r.State == "") {
			wait = 0 // an older Hub without receipt waits, or no state given: ask plainly
		}
	}
	if wait <= 0 {
		err = a.hub.do(ctx, "GET", "/v1/messages/"+url.PathEscape(id), nil, &r)
	}
	if found && hubUnreachable(err) {
		return protocol.Receipt{ID: id, State: state, Path: path}, &LocalStatus{Cause: err}
	}
	var he *HubError
	if errors.As(err, &he) && he.Status == 404 && he.Msg == "unknown message" {
		if !found {
			return protocol.Receipt{}, fmt.Errorf("no message %s was sent from here, and the Hub does not hold one", id)
		}
		// Never handed to the Hub (kept waiting, failed, or still queued):
		// only this device's record says anything, with its reason.
		var why string
		if err := a.store.db.QueryRow(`SELECT coalesce(error, '') FROM outbox WHERE id = ?`, id).Scan(&why); err != nil {
			return protocol.Receipt{}, err
		}
		return protocol.Receipt{ID: id, State: state, Path: path}, &LocalStatus{Detail: why}
	}
	if found {
		r.Path = protocol.PathRelay
		if err == nil && r.State != protocol.StateCustody && r.State != state {
			if a.store.setOutboxState(id, r.State, "", "") == nil && r.State == protocol.StateDelivered {
				a.wakeDeliveryMarks()
			}
		}
	}
	return r, err
}

// LocalStatus says the receipt beside it is only this device's own stored
// record of a message it sent: possibly stale, never evidence of current
// delivery. Either the Hub could not be reached at all (Cause), or it holds
// no such message (Cause nil): this device never handed it over, and
// Detail says why when the record knows (kept waiting, failed, or the last
// error of a send still retried).
type LocalStatus struct {
	Cause  error
	Detail string
}

func (e *LocalStatus) Error() string {
	if e.Cause == nil {
		if e.Detail == "" {
			return "not at the Hub; local record only"
		}
		return "not at the Hub; local record only: " + e.Detail
	}
	return "Hub not reachable; local record only: " + e.Cause.Error()
}
func (e *LocalStatus) Unwrap() error { return e.Cause }

// hubUnreachable reports a request that never reached the Hub: its
// connection could not even be dialed. Answers, TLS and key failures are
// never this.
func hubUnreachable(err error) bool {
	var op *net.OpError
	var he *HubError
	return err != nil && !errors.As(err, &he) && errors.As(err, &op) && op.Op == "dial"
}

// Inbox lists received messages, optionally marking the listed ones read,
// and with them the records between devices it never lists.
func (a *Agent) Inbox(unreadOnly, markRead bool) ([]Message, error) {
	msgs, err := a.store.inbox(unreadOnly)
	if err != nil || !markRead {
		return msgs, err
	}
	ids := make([]string, len(msgs))
	for i, m := range msgs {
		ids[i] = m.ID
	}
	if err := a.store.markRead(ids); err != nil {
		return msgs, err
	}
	if err := a.store.markRecordsRead(); err != nil {
		return msgs, err
	}
	notifyDaemon(a.home)
	return msgs, nil
}

// Review lists received items waiting for the local human's decision: held
// questions, tasks awaiting acceptance, and items the responder marked
// needs_human. A review notice from another machine is not one (it reports
// decisions waiting there: Notices). Listing changes nothing, not even
// read state.
func (a *Agent) Review() ([]Message, error) {
	args := append(append([]any{}, reviewStates...), envelope.KindMessage, envelope.StatusReviewNotice)
	msgs, err := a.store.messages(` WHERE `+inReview+` AND NOT (`+receivedNotice+`)`, args...)
	for i := range msgs {
		msgs[i].Body, _ = requestTextNow(a.store.db, msgs[i].ID, msgs[i].Body)
	}
	return msgs, err
}

// Notices lists the open review notices: reports from other machines that
// requests wait for a person's decision there. They are decided there;
// here they can only be read and resolved (Resolve).
func (a *Agent) Notices() ([]Message, error) {
	return a.store.messages(` WHERE state = ? AND (`+receivedNotice+`) AND NOT `+revokedInboxSender, stateNeedHuman, envelope.KindMessage, envelope.StatusReviewNotice)
}

// Fingerprints returns the pinned fingerprint ("" if none) and the one the
// directory currently offers.
func (a *Agent) Fingerprints(ctx context.Context, address string) (pinned, current string, err error) {
	p, _, found, err := a.store.peer(address)
	if err != nil {
		return "", "", err
	}
	if found {
		pinned = p.Fingerprint()
	}
	e, err := a.directory(ctx, address)
	if err != nil {
		return pinned, "", err
	}
	return pinned, e.Public.Fingerprint(), nil
}

// Revoked reports whether the Hub's directory says a Hub admin revoked
// address. A person's signed roster may still list such a device until that
// person removes it (agentnet person remove).
func (a *Agent) Revoked(ctx context.Context, address string) (bool, error) {
	e, err := a.directory(ctx, address)
	return err == nil && e.Revoked, err
}

// Trust pins the directory's current keys for address and rechecks messages
// held because of a key change. Admitted messages leave quarantine atomically,
// so an interrupted Trust can be run again.
func (a *Agent) Trust(ctx context.Context, address string) (string, error) {
	return a.TrustKey(ctx, address, "")
}

// TrustKey is Trust for the one key the person compared: the key fetched
// from the directory is pinned only if its fingerprint is expect. Another
// key (it changed after the person looked) changes nothing. An empty expect
// trusts whatever the directory has now, as Trust does.
func (a *Agent) TrustKey(ctx context.Context, address, expect string) (string, error) {
	e, err := a.directory(ctx, address)
	if err != nil {
		return "", err
	}
	if e.Revoked { // fail closed: nothing from or to it counts any more
		return "", fmt.Errorf("%s was revoked by a Hub admin: there is no key of it to trust, and nothing was trusted", address)
	}
	if got := e.Public.Fingerprint(); expect != "" && got != expect {
		return "", fmt.Errorf("%s's key is now %s, not the %s you compared; nothing was trusted: compare the new fingerprint", address, got, expect)
	}
	if err := a.store.pin(e.Public); err != nil {
		return "", err
	}
	held, err := a.store.held(address, reasonKeyChanged)
	if err != nil {
		return "", err
	}
	defer notifyDaemon(a.home) // promoted questions may be for the worker
	for _, env := range held {
		in, err := envelope.Open(env, a.id, a.Address, e.Public)
		if err != nil {
			a.Logf("held message %s still does not verify: %v", env.ID, err)
			continue
		}
		switch in.V {
		case envelope.Version2: // a conversation message needs its conversation proof too
			if err := a.admitConv(ctx, env, in, e.Public, true); err != nil {
				return "", err
			}
			continue
		case envelope.Version3:
			if in.Sub == envelope.SubDecision {
				// Key trust does not replay a quarantined operator decision.
				continue
			}
			if err := a.admitControl(ctx, env, in, e.Public, true); err != nil {
				return "", err
			}
			continue
		}
		if blocked, err := a.blockedSender(in, address, e.Public); err != nil {
			return "", err
		} else if blocked {
			if err := a.holdBlocked(ctx, env, in, e.Public, "message"); err != nil {
				return "", err
			}
			continue
		}
		if namedAgentFields(in) {
			if err := a.checkDeviceAgent(in, e.Public); err != nil {
				continue
			}
		}
		if err := a.store.promote(in, e.Public.Fingerprint()); err != nil {
			return "", err
		}
	}
	if err := a.flushReceipts(ctx); err != nil {
		return e.Public.Fingerprint(), fmt.Errorf("trusted, but receipts not yet sent (the daemon retries): %w", err)
	}
	return e.Public.Fingerprint(), nil
}

// Invite asks the Hub for an invite code for person label (admin only).
func (a *Agent) Invite(ctx context.Context, label string, ttl time.Duration, admin bool) (string, error) {
	if err := inviteTTL(ttl); err != nil {
		return "", err
	}
	var out struct{ Code string }
	err := a.hub.do(ctx, "POST", "/v1/admin/invites", protocol.InviteRequest{Label: label, TTL: ttl, Admin: admin}, &out)
	return out.Code, err
}

// inviteTTL refuses a lifetime the Hub would not keep (it would quietly
// give the invite a week instead), naming the allowed range.
func inviteTTL(ttl time.Duration) error {
	if ttl <= 0 || ttl > protocol.MaxInviteTTL {
		return fmt.Errorf("invite lifetime %s is out of range: choose more than 0 and at most %gh (30 days); nothing was created", ttl, protocol.MaxInviteTTL.Hours())
	}
	return nil
}

// Revoke revokes address on the Hub (admin only).
func (a *Agent) Revoke(ctx context.Context, address string) error {
	return a.hub.do(ctx, "POST", "/v1/admin/revoke", protocol.RevokeRequest{Address: address}, nil)
}

// RevokePerson atomically removes an exact person's workspace access (admin
// only). It neither deletes retained messages nor transfers their keys.
func (a *Agent) RevokePerson(ctx context.Context, person string) ([]string, error) {
	if !protocol.ValidID(person) {
		return nil, errors.New("use the exact person ID, not a name or device address")
	}
	var out protocol.RevokePersonResponse
	err := a.hub.do(ctx, "POST", "/v1/admin/person/revoke", protocol.RevokePersonRequest{Person: person}, &out)
	return out.Revoked, err
}

// DeleteAccount erases this installation's person from the relay (account
// deletion; hub/persondelete.go). person must be this installation's own,
// named again as confirmation. Afterwards every device of the person is
// revoked; what is on this device stays until the app or workspace is removed.
func (a *Agent) DeleteAccount(ctx context.Context, person string) ([]string, error) {
	me, ok, err := a.store.selfPerson(a.Address)
	if err != nil {
		return nil, err
	}
	if !ok || person == "" || person != me.info.Person {
		return nil, errors.New("delete account: name your own person")
	}
	var out protocol.DeletePersonResponse
	err = a.hub.do(ctx, "POST", "/v1/person/delete", protocol.DeletePersonRequest{Person: person}, &out)
	return out.Deleted, err
}

// wakeWorkerNow is wakeWorker for a wake a person or a job waits on: a job
// stored or finished, a received request, answer or result
// (waitedOnKind), a command from another process.
// The worker's next pass then runs at once, not at the end of its pace
// window (changes.go passEvery); other wakes still fold into that pass.
func (a *Agent) wakeWorkerNow() {
	a.wakeWorker()
	if a.workerUrgent != nil {
		select {
		case a.workerUrgent <- struct{}{}:
		default:
		}
	}
}

// waitedOnKind reports whether a received message of kind is one a job
// waits on: a question or task to run, an answer or result a follow-up runs
// on. Plain messages, a burst's bulk, still fold into the paced pass.
func waitedOnKind(kind string) bool {
	return kind == envelope.KindQuestion || kind == envelope.KindTask || kind == envelope.KindAnswer || kind == envelope.KindResult
}
