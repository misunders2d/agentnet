package client

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"

	"github.com/misunders2d/agentnet/internal/envelope"
	"github.com/misunders2d/agentnet/internal/identity"
	"github.com/misunders2d/agentnet/internal/protocol"
)

// Owner rule (2026-11-30): "any of my signed in devices should be able to
// confirm" an invitation for one of their agents. The device that runs the
// agent (the host) holds the invitation and signs the accept or decline;
// another of the owner's devices (a phone, a browser, another computer)
// sends it a signed decision naming the exact invitation, and the host
// decides exactly as if its own person had tapped there.

// DecideInviteRemote sends this device's accept or decline of invitation
// pid to the device that hosts its agent. Only for an invitation of one of
// this person's own agents on another device; the host answers with a
// status naming the decision, and the participation's own accept or
// decline reaches this device as usual.
func (a *Agent) DecideInviteRemote(ctx context.Context, pid string, accept bool) (ControlSent, error) {
	info, err := a.Participation(pid)
	if err != nil {
		return ControlSent{}, err
	}
	if info.HostHere {
		return ControlSent{}, errors.New("decide here directly: this device runs the agent")
	}
	if info.State != PartInvited || info.OwnerInvited || info.Invite == "" {
		return ControlSent{}, errors.New("that invitation is not waiting for your decision")
	}
	me, ok, err := a.Person()
	if err != nil {
		return ControlSent{}, err
	}
	if !ok || info.Host.Person != me.Person || !protocol.ValidFingerprint(info.Host.Fingerprint) {
		return ControlSent{}, errors.New("only the agent's owner decides its invitations")
	}
	action := "decline"
	if accept {
		action = "accept"
	}
	return a.sendInviteDecision(ctx, info.Host.Address, info.Host.Fingerprint, pid, info.Invite, action)
}

func (a *Agent) sendInviteDecision(ctx context.Context, host, hostFP, pid, invite, action string) (ControlSent, error) {
	feats, err := a.relayFeatures(ctx)
	if err != nil {
		return ControlSent{}, err
	}
	hostKey, err := a.sendKey(ctx, host)
	if err != nil {
		return ControlSent{}, err
	}
	if hostKey.Fingerprint() != hostFP {
		return ControlSent{}, errors.New("the agent's computer changed its key; trust it again first")
	}
	if ok, why := a.capSupport(ctx, host, hostKey, feats, protocol.CapOwnSyncV3); !ok {
		return ControlSent{}, &controlCapabilityError{why}
	}
	recipient, err := hostKey.Recipient()
	if err != nil {
		return ControlSent{}, err
	}
	body, _ := json.Marshal(envelope.Decision{Action: action, Expect: PartInvited, Invite: invite})
	id, err := sendID(ctx)
	if err != nil {
		return ControlSent{}, err
	}
	in := envelope.Inner{V: envelope.Version3, ID: id, From: a.Address, To: host, TS: time.Now().Unix(),
		Kind: envelope.KindMessage, Sub: envelope.SubDecision, Body: string(body), Ref: &envelope.Ref{ID: pid, Fingerprint: hostFP}}
	env, err := envelope.Seal(in, a.id.Sign, recipient)
	if err != nil {
		return ControlSent{}, err
	}
	if err := a.store.addControlOutbox(env, in); err != nil {
		return ControlSent{}, err
	}
	if queuedSend(ctx) {
		return a.storedControlSend(env.ID)
	}
	defer notifyDaemon(a.home)
	res, err := a.deliver(ctx, env, nil)
	return ControlSent{ID: env.ID, State: res.State, Detail: res.Detail}, err
}

// admitInviteDecision applies, here on the host, the owner's decision on
// an invitation for this device's agent sent from another of the owner's
// devices: only from a current verified human device of this host's own
// person (exact pinned key), only for the exact invitation still waiting
// here, through the same decide path as a tap here. Its row is recorded
// with the outcome, so a replay meets that outcome and decides nothing
// again; a crash before the row is written repeats decide, which resends
// this device's one stored event instead of signing another.
func (a *Agent) admitInviteDecision(ctx context.Context, env envelope.Envelope, in envelope.Inner, sender identity.Public, d envelope.Decision) error {
	senderFP := sender.Fingerprint()
	var prior sql.NullString
	var author, authorKey, body string
	if a.store.db.QueryRow(`SELECT detail,sender,coalesce(verified_by,''),body FROM inbox WHERE id=?`, in.ID).Scan(&prior, &author, &authorKey, &body) == nil {
		if author != env.From || authorKey != senderFP || body != in.Body {
			return errors.New("invitation decision retry differs from its stored decision")
		}
		a.answerInviteDecision(ctx, env.From, in, d, prior.String)
		return nil
	}
	why := ""
	own, err := ownHumanDeviceHolds(a.store.db, env.From, senderFP)
	if err != nil {
		return err
	}
	switch {
	case !own:
		why = "only the agent owner's own signed-in devices decide its invitations"
	case in.Ref.Fingerprint != a.Self().Fingerprint():
		why = "that invitation is for another device's agent"
	default:
		info, e := a.Participation(in.Ref.ID)
		switch {
		case e != nil:
			why = "that invitation is not held on the agent's computer yet"
		case !info.HostHere:
			why = "that invitation is for another device's agent"
		case info.Invite != d.Invite:
			why = "that invitation changed; look at it again"
		default:
			typ := protocol.EventDecline
			if d.Action == "accept" {
				typ = protocol.EventAccept
			}
			if _, e = a.decide(ctx, in.Ref.ID, typ); e != nil {
				why = e.Error()
			}
		}
	}
	now := time.Now()
	if _, err = a.store.db.Exec(`INSERT OR IGNORE INTO inbox(id,sender,ts,kind,body,received_at,state,verified_by,sub,received_ms,ref_id,ref_fp,read_at,detail) VALUES(?,?,?,?,?,?,'',?,?,?,?,?,?,nullif(?,''))`,
		in.ID, in.From, in.TS, in.Kind, in.Body, now.Unix(), senderFP, in.Sub, now.UnixMilli(), in.Ref.ID, in.Ref.Fingerprint, now.Unix(), why); err != nil {
		return err
	}
	if why != "" {
		a.Logf("invitation decision %s from %s refused: %s", in.ID, env.From, why)
	}
	a.answerInviteDecision(ctx, env.From, in, d, why)
	return nil
}

// answerInviteDecision answers an invitation decision: answered when it
// was applied, not_run with the refusal otherwise.
func (a *Agent) answerInviteDecision(ctx context.Context, to string, in envelope.Inner, d envelope.Decision, refused string) {
	state := "answered"
	if refused != "" {
		state = ""
	}
	a.answerDecision(ctx, to, in, d, state, refused)
}

// OwnAgentElsewhere reports whether info is an invitation for one of this
// person's own agents that another of their devices runs: one this device
// may decide remotely (DecideInviteRemote).
func (a *Agent) OwnAgentElsewhere(info ParticipationInfo) bool {
	if info.HostHere || info.Role == protocol.RoleHuman || info.State != PartInvited || info.OwnerInvited || info.Host.Person == "" {
		return false
	}
	me, ok, err := a.Person()
	return err == nil && ok && me.Person == info.Host.Person
}

// InviteDecisionSent is this device's newest remote decision on invitation
// pid: its action ("" when none was sent) and, once the host answered, the
// refusal it gave ("" while unanswered or when it was applied).
func (a *Agent) InviteDecisionSent(pid string) (action, refused string, answered bool, err error) {
	var id string
	err = a.store.db.QueryRow(`SELECT id, json_extract(body, '$.action') FROM outbox WHERE sub = ? AND ref_id = ? AND json_extract(body, '$.invite') IS NOT NULL
		ORDER BY created_ms DESC, id DESC LIMIT 1`, envelope.SubDecision, pid).Scan(&id, &action)
	if errors.Is(err, sql.ErrNoRows) {
		return "", "", false, nil
	}
	if err != nil {
		return "", "", false, err
	}
	var body string
	if a.store.db.QueryRow(`SELECT body FROM inbox WHERE sub = ? AND json_extract(body, '$.decision') = ?`, envelope.SubStatus, id).Scan(&body) == nil {
		var st envelope.Status
		if json.Unmarshal([]byte(body), &st) == nil {
			return action, st.Refused, true, nil
		}
	}
	return action, "", false, nil
}
