package client

import (
	"context"
	"errors"
	"net/url"
	"slices"
	"strings"

	"github.com/misunders2d/agentnet/internal/protocol"
)

// A group whose administrators are all gone gets a new one when a member
// asks and a relay admin approves (owner decision A, 2026-11-30). A person
// who signed in again (same email) asks the same way and takes their own
// earlier slot. Nothing here grants anything on its own: the relay checks
// that the approver is a relay admin and that the administrators are gone,
// and every member checks the signed appointment (protocol/groupappoint.go).

const groupAdminAskPrefix = "group-admin-ask/"

// ErrGroupHasAdmin: the relay sees an administrator with a working device.
var ErrGroupHasAdmin = errors.New("group: an administrator still has a working device; ask them instead")

// RequestGroupAdmin asks the relay admins to make this person the group's
// administrator. The daemon finishes the change once one approves.
func (a *Agent) RequestGroupAdmin(ctx context.Context, conv string) (protocol.GroupAdminRequestInfo, error) {
	defer notifyDaemon(a.home)
	var out protocol.GroupAdminRequestInfo
	packet, err := a.GroupContext(conv)
	if err != nil {
		return out, err
	}
	replaces, err := a.groupAdminSlot(packet)
	if err != nil {
		return out, err
	}
	req := protocol.GroupAdminRequest{Bootstrap: packet.Root.Creator.Fingerprint, Replaces: replaces}
	if err = a.hub.do(ctx, "POST", "/v1/groups/"+conv+"/admin-request", req, &out); err != nil {
		var he *HubError
		if errors.As(err, &he) && he.Code == "group_has_admin" {
			return out, ErrGroupHasAdmin
		}
		return out, err
	}
	return out, a.store.setConfig(map[string]string{groupAdminAskPrefix + conv: req.Bootstrap})
}

// groupAdminSlot: "" when this person is a current ordinary member, or the
// earlier person whose administrator slot this person continues.
func (a *Agent) groupAdminSlot(packet GroupContext) (string, error) {
	self, ok, err := a.store.selfPerson(a.Address)
	if err != nil {
		return "", err
	}
	if !ok {
		return "", ErrGroupContextPending
	}
	withdrawals, err := a.groupWithdrawals(packet.State.Conv)
	if err != nil {
		return "", err
	}
	effective := packet.State.EffectiveMembers(append(packet.Withdrawals, withdrawals...))
	for _, m := range effective {
		if m.Person == self.roster.Person {
			if m.Admin {
				return "", errors.New("group: you are already an administrator")
			}
			return "", nil
		}
	}
	aliases, err := logicalPersons(a.store.db)
	if err != nil {
		return "", err
	}
	for _, m := range effective {
		if m.Admin && aliases[m.Person] == self.roster.Person {
			return m.Person, nil
		}
	}
	return "", errors.New("group: only a member can ask for a new administrator")
}

// GroupAdminRequests lists the requests waiting for a relay admin.
func (a *Agent) GroupAdminRequests(ctx context.Context) ([]protocol.GroupAdminRequestInfo, error) {
	var out []protocol.GroupAdminRequestInfo
	err := a.hub.do(ctx, "GET", "/v1/admin/group-requests", nil, &out)
	return out, err
}

// DecideGroupAdminRequest approves (signing the appointment) or declines.
func (a *Agent) DecideGroupAdminRequest(ctx context.Context, req protocol.GroupAdminRequestInfo, approve bool) error {
	d := protocol.GroupAdminDecision{Conv: req.Conv, Bootstrap: req.Bootstrap, Person: req.Person, Approve: approve}
	if approve {
		self, ok, err := a.store.selfPerson(a.Address)
		if err != nil {
			return err
		}
		if !ok {
			return ErrGroupContextPending
		}
		appt := protocol.GroupAppointment{Conv: req.Conv, Realm: req.Realm, Bootstrap: req.Bootstrap, Seq: req.Seq, Prev: req.Prev, Person: req.Person, Replaces: req.Replaces, ByPerson: self.roster.Person, ByRoster: self.roster.Hash(), By: a.Self().Fingerprint()}
		if err = appt.Validate(); err != nil {
			return err
		}
		appt.Sign(a.id.Sign)
		d.Appointment = &appt
	}
	if err := a.hub.do(ctx, "POST", "/v1/admin/group-requests", d, nil); err != nil {
		return err
	}
	a.groupAdminAsks.Lock()
	a.groupAdminAsks.list = slices.DeleteFunc(a.groupAdminAsks.list, func(r protocol.GroupAdminRequestInfo) bool {
		return r.Conv == req.Conv && r.Bootstrap == req.Bootstrap && r.Person == req.Person
	})
	a.groupAdminAsks.Unlock()
	a.changes.bump()
	return nil
}

// PendingGroupAdminAsks: the requests waiting for this relay admin, as last
// listed (none on a device the relay does not list as an admin).
func (a *Agent) PendingGroupAdminAsks() []protocol.GroupAdminRequestInfo {
	a.groupAdminAsks.Lock()
	defer a.groupAdminAsks.Unlock()
	return slices.Clone(a.groupAdminAsks.list)
}

// refreshGroupAdminAsks reads the waiting requests when the relay lists this
// device as an admin; it runs on the relay's member-list push.
func (a *Agent) refreshGroupAdminAsks(ctx context.Context) {
	admin := false
	for _, m := range a.MemberView().Members.Members {
		if m.Address == a.Address {
			admin = m.Admin
		}
	}
	var list []protocol.GroupAdminRequestInfo
	if admin {
		if err := a.hub.do(ctx, "GET", "/v1/admin/group-requests", nil, &list); err != nil {
			a.Logf("group admin requests for the relay admin: %v", err)
			return
		}
	}
	a.groupAdminAsks.Lock()
	changed := len(list) != len(a.groupAdminAsks.list) || !slices.EqualFunc(list, a.groupAdminAsks.list, func(x, y protocol.GroupAdminRequestInfo) bool {
		return x.Conv == y.Conv && x.Bootstrap == y.Bootstrap && x.Person == y.Person && x.Seq == y.Seq
	})
	a.groupAdminAsks.list = list
	a.groupAdminAsks.Unlock()
	if changed {
		a.changes.bump()
	}
}

// finishGroupAdminAsks completes every approved request of this person:
// signs the appointed transition and publishes it. Declined, stale or done
// requests are forgotten; pending ones wait for the next member list.
func (a *Agent) finishGroupAdminAsks(ctx context.Context) {
	a.refreshGroupAdminAsks(ctx)
	rows, err := a.store.db.Query(`SELECT k, v FROM config WHERE k >= ? AND k < ?`, groupAdminAskPrefix, groupAdminAskPrefix+"\xff")
	if err != nil {
		a.Logf("group admin requests: %v", err)
		return
	}
	asks := map[string]string{}
	for rows.Next() {
		var k, v string
		if rows.Scan(&k, &v) == nil {
			asks[strings.TrimPrefix(k, groupAdminAskPrefix)] = v
		}
	}
	rows.Close()
	for conv, bootstrap := range asks {
		var info protocol.GroupAdminRequestInfo
		err := a.hub.do(ctx, "GET", "/v1/groups/"+conv+"/admin-request?creator="+url.QueryEscape(bootstrap), nil, &info)
		var he *HubError
		if errors.As(err, &he) && he.Status == 404 {
			_ = a.store.deleteConfig(groupAdminAskPrefix + conv)
			continue
		}
		if err != nil {
			a.Logf("group admin request: %v", err)
			continue
		}
		switch info.State {
		case "pending":
			continue
		case "approved":
			if _, err = a.appointSelf(ctx, conv, info); err != nil {
				a.Logf("group admin appointment: %v", err)
				if retryable(err) {
					continue
				}
			}
		}
		_ = a.store.deleteConfig(groupAdminAskPrefix + conv)
	}
}

// appointSelf signs the one transition the appointment allows: this person
// becomes the only administrator, taking their earlier slot if they signed
// in again; nothing else changes.
func (a *Agent) appointSelf(ctx context.Context, conv string, info protocol.GroupAdminRequestInfo) (GroupContext, error) {
	defer notifyDaemon(a.home)
	appt := info.Appointment
	packet, err := a.GroupContext(conv)
	if err != nil {
		return packet, err
	}
	if appt == nil || packet.State.Seq+1 != appt.Seq || packet.State.Hash() != appt.Prev {
		return packet, errors.New("group: the group changed since the request; ask again")
	}
	for _, m := range packet.State.Members {
		if _, err = a.refreshPerson(ctx, m.Person, false); err != nil {
			return packet, err
		}
	}
	resolve, err := a.groupResolver(ctx, packet)
	if err != nil {
		return packet, err
	}
	withdrawals, pins, err := a.groupPacketWithdrawals(ctx, packet, resolve)
	if err == nil {
		err = a.verifyGroupCurrentPacket(packet, resolve, withdrawals, pins)
	}
	if err != nil {
		return packet, err
	}
	self, ok, err := a.store.selfPerson(a.Address)
	if err != nil {
		return packet, err
	}
	if !ok || appt.Person != self.roster.Person {
		return packet, errors.New("group: appointment names another person")
	}
	next := packet
	next.Proof = nil
	next.State.Members = slices.Clone(packet.State.Members)
	if appt.Replaces != "" {
		i := slices.IndexFunc(next.State.Members, func(m protocol.GroupMember) bool { return m.Person == appt.Replaces })
		if i < 0 {
			return packet, errors.New("group: the earlier slot is gone; ask again")
		}
		admission, err := a.SignGroupAdmission(packet.Root, appt.Seq, appt.Prev, next.State.Members[i].Admission.History)
		if err != nil {
			return packet, err
		}
		next.State.Members[i] = protocol.GroupMember{ConvMember: protocol.ConvMember{Person: self.roster.Person, Roster: self.roster.Hash()}, Admission: admission}
		slices.SortFunc(next.State.Members, func(x, y protocol.GroupMember) int { return strings.Compare(x.Person, y.Person) })
	}
	for i := range next.State.Members {
		next.State.Members[i].Admin = next.State.Members[i].Person == self.roster.Person
	}
	next.Withdrawals = currentGroupWithdrawals(next.State, withdrawals)
	next.State.Seq = appt.Seq
	next.State.Prev = appt.Prev
	next.State.Appointment = appt
	if next, err = a.SignGroupState(ctx, next); err != nil {
		return packet, err
	}
	commit, err := a.BuildGroupCommit(ctx, next)
	if err != nil {
		return packet, err
	}
	_, err = a.publishGroup(ctx, commit, next, nil)
	return next, err
}

// GroupAdminsGone reports, from what this device knows, whether every
// administrator of the group is gone: each one's devices are all known
// removed here, or the person signed in again as someone this device follows.
// It only decides whether to offer "Ask relay admin"; the relay decides.
func (a *Agent) GroupAdminsGone(conv string) (bool, error) {
	packet, err := a.GroupContext(conv)
	if err != nil {
		return false, err
	}
	aliases, err := logicalPersons(a.store.db)
	if err != nil {
		return false, err
	}
	admins := packet.State.Admins()
	for _, p := range admins {
		if to := aliases[p]; to != "" && to != p {
			continue // signed in again: the old identity no longer administrates
		}
		if left, err := personLeftIn(a.store.db, p); err != nil || !left {
			return false, err
		}
	}
	return len(admins) > 0, nil
}
