package client

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/identity"
	"github.com/misunders2d/agentnet/internal/protocol"
)

const (
	archiveImportBatchSize = 128
	archiveImportBatchAge  = 200 * time.Millisecond
)

var (
	errArchiveSerial      = errors.New("archive child needs serial admission")
	errArchiveAlreadySeen = errors.New("archive child already stored")
	errArchiveSourcePin   = errors.New("archive source key is no longer trusted")
)

type archiveImportEntryKey struct{}

type archiveImportEntry struct {
	batch *archiveImportBatch
	child envelope.Envelope
	hash  string
	pos   int
	stage bool
	saved bool
	write func(*sql.Tx, historyInboxStatements) (func(), error)
}

func archiveEntry(ctx context.Context, child string) *archiveImportEntry {
	e, _ := ctx.Value(archiveImportEntryKey{}).(*archiveImportEntry)
	if e != nil && e.child.ID == child {
		return e
	}
	return nil
}

// A structural or dependent child runs in order after flushing the batch.
// Its terminal receipt/hold and checkpoint still commit together.
func (e *archiveImportEntry) begin(ctx context.Context, s *store) (*sql.Tx, error) {
	if e == nil {
		return s.db.Begin()
	}
	if e.stage {
		return nil, errArchiveSerial
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	if err = e.batch.authority(tx); err == nil {
		var seen bool
		seen, err = seenIn(tx, e.child.ID)
		if err == nil && seen {
			err = errArchiveAlreadySeen
		}
	}
	if err == nil {
		err = e.batch.markChild(tx, e)
	}
	if err != nil {
		tx.Rollback()
		return nil, err
	}
	return tx, nil
}

func (e *archiveImportEntry) commit(tx *sql.Tx) error {
	if e == nil {
		return tx.Commit()
	}
	if err := e.batch.suppressReceipt(tx, e.child.ID); err != nil {
		return err
	}
	if err := e.batch.checkpoint(tx, e.pos); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	e.saved = true
	return nil
}

type archiveImportBatch struct {
	agent    *Agent
	job      string
	source   identity.Public
	manifest protocol.HistoryArchive
	rows     []archiveImportEntry
	names    map[string]bool
	start    time.Time
	inbox    historyInboxStatements
	acks     [len(archiveChildAcks)]*sql.Stmt
	progress *sql.Stmt
	mark     *sql.Stmt
}

const archiveMarkChild = `INSERT OR IGNORE INTO history_archive_children(id,manifest,wire_sha256) VALUES(?,?,?)`

func (b *archiveImportBatch) prepare() {
	db := b.agent.store.db
	b.inbox = b.agent.store.historyInboxStatements()
	for i, query := range archiveChildAcks {
		b.acks[i] = db.hot(query)
	}
	b.progress = db.hot(archiveJobPos)
	b.mark = db.hot(archiveMarkChild)
}

// Only ordinary history has no prerequisite writes or post-admission effect
// needed by the next entry. Flush before structural carriers, controls, or
// repeated identities so their ordinary admission sees the committed prefix.
func archiveBatchable(in envelope.Inner, item HistoryItem) bool {
	return in.Sub == envelope.SubHistory && in.Human == nil && in.EditReaders == nil &&
		ordinaryGroupTurn(item.inner(in.Conv)) && item.Human == nil && item.GroupHistory == nil &&
		item.TopicEvent == nil && item.Followup == nil && item.ReceiverRoute == nil
}

func (b *archiveImportBatch) add(e archiveImportEntry, item HistoryItem) {
	if len(b.rows) == 0 {
		b.start = time.Now()
	}
	b.rows = append(b.rows, e)
	if item.ID != "" {
		b.names[item.ID] = true
		b.names[item.LID] = true
	}
}

func archiveChildHash(child envelope.Envelope) (string, error) {
	raw, err := json.Marshal(child)
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("%x", sha256.Sum256(raw)), nil
}

func (b *archiveImportBatch) markChild(tx *sql.Tx, entry *archiveImportEntry) error {
	_, err := execHot(tx, b.mark, archiveMarkChild, entry.child.ID, b.job, entry.hash)
	return err
}

func (b *archiveImportBatch) checkpoint(tx *sql.Tx, pos int) error {
	_, err := execHot(tx, b.progress, archiveJobPos, pos, b.job)
	return err
}

func (b *archiveImportBatch) suppressReceipt(tx *sql.Tx, child string) error {
	for i, query := range archiveChildAcks {
		if _, err := execHot(tx, b.acks[i], query, child, child); err != nil {
			return err
		}
	}
	return nil
}

func (b *archiveImportBatch) flush(ctx context.Context) error {
	for len(b.rows) > 0 {
		if err := b.commitRows(ctx); err != nil {
			return err
		}
	}
	clear(b.names)
	return nil
}

// Bound time on the writer as well as time spent collecting work. Crypto,
// network and file I/O for the children run before the writer is acquired.
func (b *archiveImportBatch) commitRows(ctx context.Context) error {
	a := b.agent
	tx, err := a.store.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := b.authority(tx); err != nil {
		return err
	}
	var settled []func()
	var stop error
	completed, started := 0, time.Now()
	for i, row := range b.rows {
		if i > 0 && time.Since(started) >= archiveImportBatchAge {
			break
		}
		if err := ctx.Err(); err != nil {
			return err
		}
		if err := b.checkSourcePin(tx); err != nil {
			if errors.Is(err, errArchiveSourcePin) {
				stop = err
				break
			}
			return err
		}
		completed = i + 1
		if row.write == nil { // already seen or an invalid child skipped at preparation
			continue
		}
		seen, err := seenIn(tx, row.child.ID)
		if err != nil {
			return err
		}
		if seen {
			continue // a live arrival won while the batch was being prepared
		}
		if err := b.markChild(tx, &row); err != nil {
			return err
		}
		after, err := row.write(tx, b.inbox)
		if err != nil {
			return err
		}
		if err := b.suppressReceipt(tx, row.child.ID); err != nil {
			return err
		}
		settled = append(settled, after)
	}
	if completed == 0 {
		return stop
	}
	if err := b.checkpoint(tx, b.rows[completed-1].pos); err != nil {
		return err
	}
	if err := a.store.done(tx.Commit()); err != nil {
		return err
	}
	clear(b.rows[:completed])
	if completed == len(b.rows) {
		b.rows = b.rows[:0]
	} else {
		b.rows = b.rows[completed:]
	}
	for _, after := range settled {
		after()
	}
	return stop
}

func (b *archiveImportBatch) checkSourcePin(q querier) error {
	address, fp := b.source.Address, b.source.Fingerprint()
	current, pending, found, err := peerIn(q, address)
	if err != nil {
		return err
	}
	if !found || pending != nil || current.Fingerprint() != fp {
		return errArchiveSourcePin
	}
	return nil
}

func (b *archiveImportBatch) authority(q dbq) error {
	if err := b.checkSourcePin(q); err != nil {
		return err
	}
	auth := protocol.ReadSync{V: 1, Person: b.manifest.Person, Roster: b.manifest.Roster}
	return readSyncAuthority(q, auth, b.source.Address, b.source.Fingerprint(), b.agent.Address, b.agent.Self().Fingerprint())
}

func (a *Agent) storeHistoryItem(ctx context.Context, env envelope.Envelope, in envelope.Inner, at int64, claimedFP string, held bool, also func(*sql.Tx) error, after func(string), guards ...func(*sql.Tx) error) error {
	if entry := archiveEntry(ctx, env.ID); entry != nil && entry.stage {
		entry.write = func(tx *sql.Tx, st historyInboxStatements) (func(), error) {
			res, err := addHistoryInboxIn(tx, st, in, at, claimedFP, env.From, env.ID, held, also, guards...)
			return func() { after(res) }, err
		}
		return nil
	}
	res, err := a.addHistoryInbox(ctx, in, at, claimedFP, env.From, env.ID, held, also, guards...)
	if err == nil {
		after(res)
	}
	return err
}
