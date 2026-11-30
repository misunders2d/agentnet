package protocol

import (
	"bytes"
	"crypto/ed25519"
	"encoding/json"
	"errors"
)

const GroupAppointmentDomain = "agentnet-group-appointment-v1\n"

// GroupAppointment is a relay admin's OK for one member to become the only
// administrator of a group whose administrators are all gone: deleted, or
// every device removed (owner decision A, 2026-11-30: "if group's admin is
// gone, relay's admin can make another person an admin"). It binds one exact
// transition. The relay checks that the signer is a relay admin and that the
// group's administrators are gone; members check the signature, the binding
// and that nothing else changes. Replaces names the member slot of a person
// who signed in again (same email): their new identity takes that slot.
type GroupAppointment struct {
	Conv      string `json:"conv"`
	Realm     string `json:"realm"`
	Bootstrap string `json:"bootstrap"`
	Seq       int64  `json:"seq"`
	Prev      string `json:"prev"`
	Person    string `json:"person"`
	Replaces  string `json:"replaces,omitempty"`
	ByPerson  string `json:"by_person"`
	ByRoster  string `json:"by_roster"`
	By        string `json:"by"`
	Sig       []byte `json:"sig,omitempty"`
}

func (a GroupAppointment) Canonical() []byte {
	a.Sig = nil
	raw, _ := json.Marshal(a)
	return append([]byte(GroupAppointmentDomain), raw...)
}
func (a *GroupAppointment) Sign(key ed25519.PrivateKey) { a.Sig = ed25519.Sign(key, a.Canonical()) }
func (a GroupAppointment) Validate() error {
	if !ValidHash(a.Conv) || !ValidID(a.Realm) || !ValidFingerprint(a.Bootstrap) || a.Seq < 1 || !ValidHash(a.Prev) || !ValidID(a.Person) || a.Replaces != "" && (!ValidID(a.Replaces) || a.Replaces == a.Person) || !ValidID(a.ByPerson) || !ValidHash(a.ByRoster) || !ValidFingerprint(a.By) {
		return errors.New("group appointment: invalid binding")
	}
	return nil
}

// Verify checks the signature of a human device of the signing person.
func (a GroupAppointment) Verify(resolve GroupRosterResolver) error {
	if err := a.Validate(); err != nil {
		return err
	}
	r, ok := resolve(a.ByPerson, a.ByRoster)
	if !ok || r.Person != a.ByPerson || r.Hash() != a.ByRoster || !r.Human(a.By) {
		return errors.New("group appointment: verified relay admin device required")
	}
	signer, ok := r.Device(a.By)
	if !ok || !ed25519.Verify(signer.SignKey, a.Canonical(), a.Sig) {
		return errors.New("group appointment: invalid signature")
	}
	return nil
}

// Binds reports whether the appointment names exactly this transition.
func (a GroupAppointment) Binds(conv, realm, bootstrap string, seq int64, prev, actor string) bool {
	return a.Conv == conv && a.Realm == realm && a.Bootstrap == bootstrap && a.Seq == seq && a.Prev == prev && a.Person == actor
}

func sameAppointment(a, b *GroupAppointment) bool {
	if a == nil || b == nil {
		return a == b
	}
	return bytes.Equal(a.Canonical(), b.Canonical()) && bytes.Equal(a.Sig, b.Sig)
}

// verifyAppointed checks a transition made under an appointment: the actor
// becomes the only administrator and nothing else changes, except that a
// person who signed in again takes their own earlier slot.
func (s GroupState) verifyAppointed(root ConvRoot, previous *GroupState, resolve GroupRosterResolver, withdrawals []GroupWithdrawal) error {
	a := *s.Appointment
	if !a.Binds(s.Conv, s.Realm, root.Creator.Fingerprint, s.Seq, s.Prev, s.Actor) {
		return errors.New("group appointment: binds another transition")
	}
	if err := a.Verify(resolve); err != nil {
		return err
	}
	if old, ok := previous.Member(s.Actor); ok && old.Admin {
		return errors.New("group appointment: actor is already an administrator")
	}
	if admins := s.Admins(); len(admins) != 1 || admins[0] != s.Actor || s.Title != previous.Title {
		return errors.New("group appointment: only the appointed member may become administrator")
	}
	want := map[string]GroupMember{}
	for _, m := range previous.Members {
		want[m.Person] = m
	}
	if a.Replaces != "" {
		old, ok := want[a.Replaces]
		if _, already := want[s.Actor]; !ok || already {
			return errors.New("group appointment: replaced slot must be a member and the actor new")
		}
		before, ok1 := resolve(old.Person, old.Roster)
		after, ok2 := resolve(s.Actor, s.ActorRoster)
		if !ok1 || !ok2 || before.Email == "" || before.Email != after.Email {
			return errors.New("group appointment: only the same person may take their earlier slot")
		}
		delete(want, a.Replaces)
	} else if old, ok := want[s.Actor]; !ok || previous.Withdrawn(old, withdrawals) {
		return errors.New("group appointment: actor must be a current member")
	}
	if len(s.Members) != len(want)+boolInt(a.Replaces != "") {
		return errors.New("group appointment: membership changed")
	}
	for _, m := range s.Members {
		if m.Person == s.Actor && a.Replaces != "" {
			continue // a fresh admission, checked by the caller
		}
		old, ok := want[m.Person]
		if !ok || old.Roster != m.Roster || old.Admission.Hash() != m.Admission.Hash() {
			return errors.New("group appointment: membership changed")
		}
	}
	return nil
}

func boolInt(b bool) int {
	if b {
		return 1
	}
	return 0
}

// GroupAdminRequest asks the relay admins to appoint the caller (POST
// /v1/groups/{id}/admin-request). Replaces: the caller's own earlier person,
// when they signed in again and the group still lists that one.
type GroupAdminRequest struct {
	Bootstrap string `json:"bootstrap"`
	Replaces  string `json:"replaces,omitempty"`
}

// GroupAdminRequestInfo is one request as the relay keeps it. Seq and Prev
// name the transition an appointment must bind. State: pending, approved,
// declined or done.
type GroupAdminRequestInfo struct {
	Conv        string            `json:"conv"`
	Bootstrap   string            `json:"bootstrap"`
	Realm       string            `json:"realm"`
	Seq         int64             `json:"seq"`
	Prev        string            `json:"prev"`
	Person      string            `json:"person"`
	Replaces    string            `json:"replaces,omitempty"`
	Address     string            `json:"address"`
	Created     int64             `json:"created"`
	State       string            `json:"state"`
	Appointment *GroupAppointment `json:"appointment,omitempty"`
}

// GroupAdminDecision is a relay admin's answer (POST
// /v1/admin/group-requests). Approve carries the signed appointment.
type GroupAdminDecision struct {
	Conv        string            `json:"conv"`
	Bootstrap   string            `json:"bootstrap"`
	Person      string            `json:"person"`
	Approve     bool              `json:"approve"`
	Appointment *GroupAppointment `json:"appointment,omitempty"`
}
