package client

import (
	"context"
	"errors"
	"slices"
	"strings"

	"github.com/misunders2d/agentnet/internal/protocol"
)

var ErrGroupLastAdmin = errors.New("group: last administrator cannot demote, remove or leave; promote a successor first")

// Each governance action signs one exact current CAS transition. Admissions
// remain byte-for-byte consented; a conflicting CAS is never silently rebuilt.
func (a *Agent) RenameGroup(ctx context.Context, conv, title string) (GroupContext, error) {
	if built, err := a.builtInGroup(conv); err != nil {
		return GroupContext{}, err
	} else if built {
		return GroupContext{}, ErrBuiltInGroup
	}
	return a.governGroup(ctx, conv, "rename", strings.TrimSpace(title))
}
func (a *Agent) PromoteGroupMember(ctx context.Context, conv, person string) (GroupContext, error) {
	return a.governGroup(ctx, conv, "promote", person)
}
func (a *Agent) DemoteGroupMember(ctx context.Context, conv, person string) (GroupContext, error) {
	return a.governGroup(ctx, conv, "demote", person)
}
func (a *Agent) RemoveGroupMember(ctx context.Context, conv, person string) (GroupContext, error) {
	return a.governGroup(ctx, conv, "remove", person)
}

func (a *Agent) governGroup(ctx context.Context, conv, action, target string) (GroupContext, error) {
	defer notifyDaemon(a.home)
	packet, err := a.GroupContext(conv)
	if err != nil {
		return packet, err
	}
	// Every member's record is read together, as a send does. A person frozen
	// here costs only themselves: governing goes on past them, and they may be
	// removed, but they are never promoted or demoted. The people whose signed
	// word the group's state rests on, this device's own included, must not be
	// frozen (groupResolver, SignGroupState).
	ctx = withRoundTrips(ctx)
	var persons []string
	for _, m := range packet.State.Members {
		persons = append(persons, m.Person)
	}
	a.prefetchGroupLive(ctx, persons)
	for _, person := range persons {
		_, err = a.refreshPerson(ctx, person, false)
		if errors.Is(err, errPersonConflict) && (action == "rename" || action == "remove" || person != target) {
			continue
		}
		if err != nil {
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
	if err = groupTurnCheck(a.store.db, packet, a.Address, a.Self().Fingerprint()); err != nil {
		return packet, err
	}
	self, ok, err := a.store.selfPerson(a.Address)
	if err != nil {
		return packet, err
	}
	own, member := packet.State.Member(self.roster.Person)
	if !ok || !member || !own.Admin {
		return packet, errors.New("group: current person administrator required")
	}
	next := packet
	next.Proof = nil
	next.Withdrawals = currentGroupWithdrawals(packet.State, withdrawals)
	next.State.Members = slices.Clone(packet.State.EffectiveMembers(withdrawals))
	if action == "rename" {
		if target == packet.State.Title {
			return packet, nil
		}
		next.State.Title = target
	} else {
		if !protocol.ValidID(target) {
			return packet, errors.New("group: target must be exact current person ID")
		}
		index := -1
		for i, m := range next.State.Members {
			if m.Person == target {
				index = i
				break
			}
		}
		if index < 0 {
			return packet, errors.New("group: target is not a current effective member")
		}
		m := next.State.Members[index]
		if (action == "demote" || action == "remove") && m.Admin && len(packet.State.Admins()) == 1 {
			return packet, ErrGroupLastAdmin
		}
		switch action {
		case "promote":
			if m.Admin {
				return packet, nil
			}
			next.State.Members[index].Admin = true
		case "demote":
			if !m.Admin {
				return packet, nil
			}
			next.State.Members[index].Admin = false
		case "remove":
			next.State.Members = append(next.State.Members[:index], next.State.Members[index+1:]...)
		default:
			return packet, errors.New("group: unknown governance action")
		}
	}
	next.Withdrawals = currentGroupWithdrawals(next.State, withdrawals)
	next.State.Seq = packet.State.Seq + 1
	next.State.Prev = packet.State.Hash()
	next, err = a.SignGroupState(ctx, next)
	if err != nil {
		return packet, err
	}
	commit, err := a.BuildGroupCommit(ctx, next)
	if err == nil {
		var terminal *groupTerminalPublication
		if action == "remove" && target != next.State.Actor {
			terminal, err = a.prepareGroupTerminal(ctx, packet, next, target, withdrawals)
		}
		if err == nil {
			_, err = a.publishGroup(ctx, commit, next, terminal)
		}
	}
	return next, err
}

// Queued proves local departure and a durable encrypted fanout, never receipts.
// Administrator self-departure instead uses the existing explicit CAS removal.
type GroupLeaveResult struct {
	Withdrawal *protocol.GroupWithdrawal `json:"withdrawal,omitempty"`
	Context    *GroupContext             `json:"context,omitempty"`
	Queued     bool                      `json:"queued"`
}

func (a *Agent) LeaveGroup(ctx context.Context, conv string) (GroupLeaveResult, error) {
	var out GroupLeaveResult
	if built, err := a.builtInGroup(conv); err != nil {
		return out, err
	} else if built {
		return out, ErrBuiltInGroup
	}
	packet, err := a.GroupContext(conv)
	if err != nil {
		return out, err
	}
	self, ok, err := a.store.selfPerson(a.Address)
	if err != nil {
		return out, err
	}
	if !ok {
		return out, ErrGroupContextPending
	}
	member, ok := packet.State.Member(self.roster.Person)
	if !ok {
		return out, errors.New("group: this person is not a current member")
	}
	if member.Admin {
		if len(packet.State.Admins()) == 1 {
			return out, ErrGroupLastAdmin
		}
		next, err := a.RemoveGroupMember(ctx, conv, self.roster.Person)
		out.Context = &next
		return out, err
	}
	w, err := a.SignGroupWithdrawal(ctx, conv)
	if err == nil {
		out.Withdrawal = &w
		out.Queued = w.By == a.Self().Fingerprint()
	}
	return out, err
}
