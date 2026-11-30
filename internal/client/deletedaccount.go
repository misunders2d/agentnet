package client

// A person who deleted their account (owner decision C, 2026-11-30): their
// chat shows "Deleted account", sending to them is off, and its history
// stays readable. The relay revokes every device of that person and says
// so in its directory (protocol.DirectoryEntry.Deleted); one such answer for
// a device kept here under the same key marks the person.

// DeletedAccountFrozen is why a DM with such a person sends nothing.
const DeletedAccountFrozen = "Deleted account: this person deleted their AgentNet account. Nothing more can be sent; the history stays here."

// The mark changes how every chat with that person shows (the list's name,
// the frozen composer): its writes mark every view ("*"), as persons does.
var deletedAccountSchema = `CREATE TABLE deleted_accounts(
  person TEXT PRIMARY KEY,
  at INTEGER NOT NULL);
` + viewTable("deleted_accounts", "deleted_accounts", viewFixedKey("*"))

// noteDeletedAccount marks the person whose device address, under key
// fingerprint, the relay reports deleted.
func (s *store) noteDeletedAccount(address, fingerprint string) error {
	_, err := s.db.Exec(`INSERT OR IGNORE INTO deleted_accounts(person, at)
		SELECT person, unixepoch() FROM person_devices WHERE address = ? AND fingerprint = ?`, address, fingerprint)
	return err
}

// deletedAccounts are the persons marked deleted here.
func (s *store) deletedAccounts() (map[string]bool, error) {
	rows, err := s.db.Query(`SELECT person FROM deleted_accounts`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]bool{}
	for rows.Next() {
		var p string
		if err := rows.Scan(&p); err != nil {
			return nil, err
		}
		out[p] = true
	}
	return out, rows.Err()
}
