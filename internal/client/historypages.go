package client

import (
	"database/sql"
	"errors"
	"strings"
)

// On-demand history pages (MEL-646). A linked device that reads hp1 receives
// older plain history text as small single-conversation pages: it catalogs
// each page's descriptor (historyPagesSchema) and acknowledges it at once,
// while the page's ciphertext stays on the Hub. A chat's page is fetched and
// imported when the chat has nothing to show yet, or when the reader scrolls
// toward it (RequestOlderHistory), as Telegram fetches a getHistory page only
// when the chat view needs one (td/telegram/MessagesManager.cpp
// get_history_impl; Telegram Desktop HistoryWidget::preloadHistoryIfNeeded).
// The source may be offline: the Hub serves the page to its exact recipient.

// Older-history states a chat view shows above its oldest message.
const (
	OlderHistoryNone        = ""            // no catalogued page waits for this chat
	OlderHistoryAvailable   = "available"   // pages wait on the Hub; scrolling up fetches one
	OlderHistoryLoading     = "loading"     // one page is being fetched and imported
	OlderHistoryFailed      = "failed"      // the last fetch failed; retry asks again
	OlderHistoryUnavailable = "unavailable" // the Hub no longer has an older page
)

// OlderHistory is one chat's on-demand history state.
type OlderHistory struct {
	State string `json:"state,omitempty"`
	Error string `json:"error,omitempty"`
}

// OlderHistory reports conv's on-demand page state. It reads the catalog only
// (an index seek): no network.
func (a *Agent) OlderHistory(conv string) (OlderHistory, error) {
	if conv == "" {
		return OlderHistory{}, nil
	}
	var pending, requested int
	var failure, gone sql.NullString
	err := a.store.db.QueryRow(`SELECT
 (SELECT count(*) FROM history_archive_jobs j WHERE conv=? AND done=0 AND NOT `+historyPageDeleted+`),
 (SELECT count(*) FROM history_archive_jobs j WHERE conv=? AND done=0 AND requested=1 AND NOT `+historyPageDeleted+`),
 (SELECT error FROM history_archive_jobs j WHERE conv=? AND done=0 AND requested=1 AND error<>'' AND NOT `+historyPageDeleted+` LIMIT 1),
 (SELECT error FROM history_archive_jobs WHERE conv=? AND done=1 AND error LIKE ? LIMIT 1)`,
		conv, conv, conv, conv, historyPageGone+"%").Scan(&pending, &requested, &failure, &gone)
	if err != nil {
		return OlderHistory{}, err
	}
	switch {
	case failure.Valid:
		return OlderHistory{State: OlderHistoryFailed, Error: failure.String}, nil
	case requested > 0:
		return OlderHistory{State: OlderHistoryLoading}, nil
	case pending > 0:
		return OlderHistory{State: OlderHistoryAvailable}, nil
	case gone.Valid:
		return OlderHistory{State: OlderHistoryUnavailable, Error: strings.TrimPrefix(gone.String, historyPageGone)}, nil
	}
	return OlderHistory{}, nil
}

// RequestOlderHistory asks for conv's next older page: the newest catalogued
// page not yet imported. One page per chat is in flight at a time; asking
// again while it loads, or after it failed, retries that same page. The
// import runs in the existing background archive flow, never on the caller.
func (a *Agent) RequestOlderHistory(conv string) (OlderHistory, error) {
	if conv == "" {
		return OlderHistory{}, errors.New("no chat")
	}
	tx, err := a.store.db.Begin()
	if err != nil {
		return OlderHistory{}, err
	}
	defer tx.Rollback()
	res, err := tx.Exec(`UPDATE history_archive_jobs SET error='' WHERE conv=? AND done=0 AND requested=1`, conv)
	if err != nil {
		return OlderHistory{}, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		if _, err = tx.Exec(`UPDATE history_archive_jobs SET requested=1,error='' WHERE id=(SELECT id FROM history_archive_jobs j WHERE conv=? AND done=0 AND NOT `+historyPageDeleted+` ORDER BY last_ts DESC,rowid LIMIT 1)`, conv); err != nil {
			return OlderHistory{}, err
		}
	}
	if err = a.store.done(tx.Commit()); err != nil {
		return OlderHistory{}, err
	}
	a.noteStoredChange()
	a.convWork.due(convHistory)
	a.kickNow()
	return a.OlderHistory(conv)
}
