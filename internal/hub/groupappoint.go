package hub

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"time"

	"github.com/misunders2d/agentnet/internal/protocol"
)

// A group whose administrators are all gone (deleted, or every device
// removed) gets a new one when a member asks and a relay admin approves
// (owner decision A, 2026-11-30). The relay never appoints over an
// administrator who still has a working human device.
const groupAdminRequestSchema = `
CREATE TABLE group_admin_requests(
 conv TEXT NOT NULL, bootstrap TEXT NOT NULL, person TEXT NOT NULL, replaces TEXT NOT NULL DEFAULT '',
 seq INTEGER NOT NULL, prev TEXT NOT NULL, address TEXT NOT NULL, created INTEGER NOT NULL,
 state TEXT NOT NULL, appointment BLOB, PRIMARY KEY(conv,bootstrap,person));
`

// groupQuerier also lists rows (*sql.DB and *sql.Tx both are one).
type groupQuerier interface {
	querier
	Query(string, ...any) (*sql.Rows, error)
}

var errGroupHasAdmin = errors.New("group: an administrator still has a working device")

// groupAdminGoneIn: no current human device of the person remains.
func groupAdminGoneIn(q groupQuerier, person string) (bool, error) {
	head, ok, err := personHeadIn(q, person)
	if err != nil || !ok {
		return err == nil, err // no person record left at all
	}
	roster, err := protocol.ParsePersonRoster(head.record)
	if err != nil {
		return false, err
	}
	rows, err := q.Query(`SELECT address FROM agents WHERE person_id=? AND revoked_at IS NULL`, person)
	if err != nil {
		return false, err
	}
	var addresses []string
	for rows.Next() {
		var a string
		if err = rows.Scan(&a); err != nil {
			rows.Close()
			return false, err
		}
		addresses = append(addresses, a)
	}
	rows.Close()
	if err = rows.Err(); err != nil {
		return false, err
	}
	for _, address := range addresses {
		a, err := rawAgentIn(q, address)
		if err != nil {
			return false, err
		}
		if !a.Revoked && !a.Pending && roster.Has(address, a.Public.Fingerprint()) && roster.Human(a.Public.Fingerprint()) {
			return false, nil
		}
	}
	return true, nil
}

func groupAdminsGoneIn(q groupQuerier, admins []string) (bool, error) {
	for _, p := range admins {
		if gone, err := groupAdminGoneIn(q, p); err != nil || !gone {
			return false, err
		}
	}
	return true, nil
}

func samePersonEmailIn(q querier, a, b string) (bool, error) {
	email := func(p string) (string, error) {
		head, ok, err := personHeadIn(q, p)
		if err != nil || !ok {
			return "", err
		}
		r, err := protocol.ParsePersonRoster(head.record)
		return r.Email, err
	}
	x, err := email(a)
	if err != nil {
		return false, err
	}
	y, err := email(b)
	return err == nil && x != "" && x == y, err
}

func (s *store) requestGroupAdmin(caller string, conv string, req protocol.GroupAdminRequest) (protocol.GroupAdminRequestInfo, error) {
	var out protocol.GroupAdminRequestInfo
	tx, err := s.db.Begin()
	if err != nil {
		return out, err
	}
	defer tx.Rollback()
	me, roster, err := groupPersonIn(tx, caller)
	if err != nil {
		return out, err
	}
	if !roster.Human(me.Public.Fingerprint()) {
		return out, errGroupForbidden
	}
	head, found, err := groupHeadIn(tx, conv, req.Bootstrap)
	if err != nil {
		return out, err
	}
	if !found || slices.Contains(head.admins, me.Person) {
		return out, errGroupForbidden
	}
	if gone, err := groupAdminsGoneIn(tx, head.admins); err != nil {
		return out, err
	} else if !gone {
		return out, errGroupHasAdmin
	}
	if req.Replaces != "" {
		if !slices.Contains(head.admins, req.Replaces) {
			return out, errGroupForbidden
		}
		if same, err := samePersonEmailIn(tx, req.Replaces, me.Person); err != nil {
			return out, err
		} else if !same {
			return out, errGroupForbidden
		}
	}
	out = protocol.GroupAdminRequestInfo{Conv: conv, Bootstrap: req.Bootstrap, Realm: head.realm, Seq: head.seq + 1, Prev: head.hash, Person: me.Person, Replaces: req.Replaces, Address: caller, Created: time.Now().Unix(), State: "pending"}
	if _, err = tx.Exec(`INSERT INTO group_admin_requests(conv,bootstrap,person,replaces,seq,prev,address,created,state,appointment) VALUES(?,?,?,?,?,?,?,?,'pending',NULL)
 ON CONFLICT(conv,bootstrap,person) DO UPDATE SET replaces=excluded.replaces, seq=excluded.seq, prev=excluded.prev, address=excluded.address, created=excluded.created, state='pending', appointment=NULL
 WHERE group_admin_requests.state<>'pending' OR group_admin_requests.seq<>excluded.seq`, out.Conv, out.Bootstrap, out.Person, out.Replaces, out.Seq, out.Prev, out.Address, out.Created); err != nil {
		return out, err
	}
	return groupAdminRequestIn(tx, conv, req.Bootstrap, me.Person, tx.Commit)
}

func groupAdminRequestIn(q querier, conv, bootstrap, person string, done func() error) (protocol.GroupAdminRequestInfo, error) {
	var out protocol.GroupAdminRequestInfo
	var appointment []byte
	err := q.QueryRow(`SELECT r.conv,r.bootstrap,h.realm,r.seq,r.prev,r.person,r.replaces,r.address,r.created,r.state,r.appointment FROM group_admin_requests r JOIN group_heads h USING(conv,bootstrap) WHERE r.conv=? AND r.bootstrap=? AND r.person=?`, conv, bootstrap, person).
		Scan(&out.Conv, &out.Bootstrap, &out.Realm, &out.Seq, &out.Prev, &out.Person, &out.Replaces, &out.Address, &out.Created, &out.State, &appointment)
	if errors.Is(err, sql.ErrNoRows) {
		return out, errNotFound
	}
	if err == nil && len(appointment) > 0 {
		out.Appointment = &protocol.GroupAppointment{}
		err = json.Unmarshal(appointment, out.Appointment)
	}
	if err == nil && done != nil {
		err = done()
	}
	return out, err
}

func (s *store) pendingGroupAdminRequests() ([]protocol.GroupAdminRequestInfo, error) {
	rows, err := s.db.Query(`SELECT r.conv,r.bootstrap,h.realm,r.seq,r.prev,r.person,r.replaces,r.address,r.created,r.state,h.seq,h.hash,h.admins FROM group_admin_requests r JOIN group_heads h USING(conv,bootstrap) WHERE r.state='pending' ORDER BY r.created`)
	if err != nil {
		return nil, err
	}
	type row struct {
		info   protocol.GroupAdminRequestInfo
		seq    int64
		hash   string
		admins string
	}
	var all []row
	for rows.Next() {
		var r row
		if err = rows.Scan(&r.info.Conv, &r.info.Bootstrap, &r.info.Realm, &r.info.Seq, &r.info.Prev, &r.info.Person, &r.info.Replaces, &r.info.Address, &r.info.Created, &r.info.State, &r.seq, &r.hash, &r.admins); err != nil {
			rows.Close()
			return nil, err
		}
		all = append(all, r)
	}
	rows.Close()
	if err = rows.Err(); err != nil {
		return nil, err
	}
	out := []protocol.GroupAdminRequestInfo{}
	for _, r := range all {
		var admins []string
		if json.Unmarshal([]byte(r.admins), &admins) != nil || r.seq+1 != r.info.Seq || r.hash != r.info.Prev {
			continue // the group moved on: the member asks again
		}
		if gone, err := groupAdminsGoneIn(s.db, admins); err != nil {
			return nil, err
		} else if gone {
			out = append(out, r.info)
		}
	}
	return out, nil
}

func (s *store) decideGroupAdmin(caller string, d protocol.GroupAdminDecision) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	req, err := groupAdminRequestIn(tx, d.Conv, d.Bootstrap, d.Person, nil)
	if err != nil {
		return err
	}
	if req.State != "pending" {
		return errGroupStale
	}
	if !d.Approve {
		_, err = tx.Exec(`UPDATE group_admin_requests SET state='declined' WHERE conv=? AND bootstrap=? AND person=?`, d.Conv, d.Bootstrap, d.Person)
		if err == nil {
			err = tx.Commit()
		}
		return err
	}
	head, _, err := groupHeadIn(tx, d.Conv, d.Bootstrap)
	if err != nil {
		return err
	}
	if head.seq+1 != req.Seq || head.hash != req.Prev {
		return errGroupStale
	}
	if gone, err := groupAdminsGoneIn(tx, head.admins); err != nil {
		return err
	} else if !gone {
		return errGroupHasAdmin
	}
	me, roster, err := groupPersonIn(tx, caller)
	if err != nil {
		return err
	}
	a := d.Appointment
	if a == nil || !a.Binds(req.Conv, req.Realm, req.Bootstrap, req.Seq, req.Prev, req.Person) || a.Replaces != req.Replaces || a.ByPerson != me.Person || a.ByRoster != roster.Hash() || a.By != me.Public.Fingerprint() {
		return errGroupForbidden
	}
	if err = a.Verify(func(person, hash string) (protocol.PersonRoster, bool) {
		return roster, person == me.Person && hash == roster.Hash()
	}); err != nil {
		return errGroupForbidden
	}
	raw, _ := json.Marshal(a)
	if _, err = tx.Exec(`UPDATE group_admin_requests SET state='approved', appointment=? WHERE conv=? AND bootstrap=? AND person=?`, raw, d.Conv, d.Bootstrap, d.Person); err != nil {
		return err
	}
	return tx.Commit()
}

// groupAppointedIn admits a commit by a member who is not an administrator
// only under the exact appointment a relay admin approved, while the group's
// administrators are still gone.
func groupAppointedIn(tx *sql.Tx, c protocol.GroupCommit, me agent, head groupHeadRow) (bool, error) {
	if c.Appointment == nil || !slices.Equal(c.Admins, []string{me.Person}) {
		return false, nil
	}
	var raw []byte
	err := tx.QueryRow(`SELECT appointment FROM group_admin_requests WHERE conv=? AND bootstrap=? AND person=? AND state='approved' AND seq=? AND prev=?`, c.Conv, c.Bootstrap, me.Person, c.Seq, c.Prev).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	want, _ := json.Marshal(c.Appointment)
	if !bytes.Equal(raw, want) {
		return false, nil
	}
	gone, err := groupAdminsGoneIn(tx, head.admins)
	if err != nil || !gone {
		return false, err
	}
	_, err = tx.Exec(`UPDATE group_admin_requests SET state='done' WHERE conv=? AND bootstrap=? AND person=?`, c.Conv, c.Bootstrap, me.Person)
	return err == nil, err
}

func (h *Hub) handleGroupAdminRequest(w http.ResponseWriter, r *http.Request) {
	caller, body, ok := h.authenticateBody(w, r)
	if !ok {
		return
	}
	var req protocol.GroupAdminRequest
	if decodeStrict(body, &req) != nil || !protocol.ValidFingerprint(req.Bootstrap) || req.Replaces != "" && !protocol.ValidID(req.Replaces) {
		writeError(w, 400, "", "invalid group admin request")
		return
	}
	info, err := h.store.requestGroupAdmin(caller, r.PathValue("id"), req)
	if h.groupAdminError(w, err) {
		return
	}
	h.lookAgain() // relay admins look at the list again
	writeJSON(w, 200, info)
}

func (h *Hub) handleOwnGroupAdminRequest(w http.ResponseWriter, r *http.Request) {
	caller, ok := h.authenticate(w, r)
	if !ok {
		return
	}
	me, err := h.store.agent(caller)
	if err != nil || me.Person == "" {
		writeError(w, 403, "group_forbidden", "group admin request needs a person")
		return
	}
	info, err := groupAdminRequestIn(h.store.db, r.PathValue("id"), r.URL.Query().Get("creator"), me.Person, nil)
	if h.groupAdminError(w, err) {
		return
	}
	writeJSON(w, 200, info)
}

func (h *Hub) handleGroupAdminRequests(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodGet {
		caller, ok := h.authenticate(w, r)
		if !ok {
			return
		}
		if a, err := h.store.agent(caller); err != nil || !a.Admin {
			writeError(w, http.StatusForbidden, "", "admin only")
			return
		}
		list, err := h.store.pendingGroupAdminRequests()
		if h.groupAdminError(w, err) {
			return
		}
		writeJSON(w, 200, list)
		return
	}
	caller, body, ok := h.requireAdmin(w, r)
	if !ok {
		return
	}
	var d protocol.GroupAdminDecision
	if decodeStrict(body, &d) != nil || !protocol.ValidHash(d.Conv) || !protocol.ValidFingerprint(d.Bootstrap) || !protocol.ValidID(d.Person) {
		writeError(w, 400, "", "invalid group admin decision")
		return
	}
	if h.groupAdminError(w, h.store.decideGroupAdmin(caller, d)) {
		return
	}
	h.lookAgain() // the requester's device finishes the appointment
	writeJSON(w, 200, struct{}{})
}

func (h *Hub) groupAdminError(w http.ResponseWriter, err error) bool {
	switch {
	case err == nil:
		return false
	case errors.Is(err, errNotFound):
		writeError(w, 404, "", "no group admin request")
	case errors.Is(err, errGroupHasAdmin):
		writeError(w, 409, "group_has_admin", err.Error())
	case errors.Is(err, errGroupForbidden):
		writeError(w, 403, "group_forbidden", err.Error())
	case errors.Is(err, errGroupStale):
		writeError(w, 409, "group_stale", err.Error())
	default:
		writeError(w, 500, "", "storage error")
	}
	return true
}
