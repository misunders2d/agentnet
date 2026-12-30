package client

import (
	"database/sql"
	"errors"

	"github.com/misunders2d/agentnet/internal/protocol"
)

// A former task key keeps an invitation readable but confers no authority.
// For the inviter only the exact signed step counts. The invitation names no
// roster step for another member, so require the key in that member's
// pinned chain. In groups the same person must hold the exact signed admission.
func (m *dmMembers) loadDepartedTaskKeys(q dbq, events []protocol.ParticipationEvent) error {
	m.departedTaskKeys = map[string]map[string]bool{}
	steps := map[string]*protocol.PersonRoster{}
	// A history witness carries its own admissions and withdrawals. Resolve
	// recovery only for retired-key evidence, never for a host, sender or
	// recipient check against that witness.
	admissions := m.continuityAdmissions
	if m.group != nil && m.historyEvents != nil && admissions == nil {
		aliases, err := logicalPersons(q)
		if err != nil {
			return err
		}
		if len(aliases) != 0 {
			admissions = map[string]protocol.GroupAdmission{}
			for _, member := range selectGroupMembers(*m.group, aliases, map[string]bool{}, map[string]bool{}) {
				admissions[aliases[member.Person]] = member.Admission
			}
		}
	}
	for _, ev := range events {
		if ev.Type != protocol.EventInvite {
			continue
		}
		if _, ok := m.author(ev.Author); !ok {
			continue
		}
		for i, fp := range ev.TaskKeys {
			if m.memberKey(fp) {
				continue
			}
			step, read := steps[ev.Author.Person+"/"+ev.Author.Roster]
			if !read {
				var raw string
				switch err := q.QueryRow(`SELECT record FROM person_chain WHERE person=? AND hash=?`, ev.Author.Person, ev.Author.Roster).Scan(&raw); {
				case err == nil:
					if r, e := protocol.ParsePersonRoster([]byte(raw)); e == nil && r.Person == ev.Author.Person && r.Hash() == ev.Author.Roster {
						step = &r
					}
				case !errors.Is(err, sql.ErrNoRows):
					return err
				}
				steps[ev.Author.Person+"/"+ev.Author.Roster] = step
			}
			if step == nil {
				continue
			}
			// Only the original owner of this exact signed admission and
			// its verified successor can supply a retired non-author key.
			if m.group != nil && (ev.Group == nil || i >= len(ev.Group.TaskAdmissions)) {
				continue
			}
			_, listed := step.Device(fp)
			if listed {
				listed = m.group == nil || ev.Author.GroupAdmission == ev.Group.TaskAdmissions[i]
			} else {
				for person := range m.persons {
					if person == ev.Author.Person {
						continue
					}
					original := person
					if m.group != nil {
						admission, ok := admissions[person]
						if admissions == nil {
							var member protocol.GroupMember
							member, ok = m.group.State.Member(person)
							admission = member.Admission
						}
						if !ok || admission.Hash() != ev.Group.TaskAdmissions[i] {
							continue
						}
						original = admission.Person
					}
					if chainKeyIn(q, person, fp) || original != person && chainKeyIn(q, original, fp) {
						listed = true
						break
					}
				}
			}
			if listed {
				if m.departedTaskKeys[ev.Hash()] == nil {
					m.departedTaskKeys[ev.Hash()] = map[string]bool{}
				}
				m.departedTaskKeys[ev.Hash()][fp] = true
			}
		}
	}
	return nil
}
