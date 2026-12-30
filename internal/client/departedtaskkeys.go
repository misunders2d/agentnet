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
			matches := func(person string) bool {
				if m.group == nil {
					return true
				}
				member, ok := m.group.State.Member(person)
				return ok && ev.Group != nil && i < len(ev.Group.TaskAdmissions) && ev.Group.TaskAdmissions[i] == member.Admission.Hash()
			}
			_, listed := step.Device(fp)
			if listed {
				listed = matches(ev.Author.Person)
			} else {
				for person := range m.persons {
					if person != ev.Author.Person && matches(person) && chainKeyIn(q, person, fp) {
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
