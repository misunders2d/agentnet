package drivecontract

// RelayStorageStatus describes the relay-wide encrypted attachment backend.
// It is separate from a person's optional plaintext Google Drive project space.
type RelayStorageStatus struct {
	CanAdmin        bool           `json:"can_admin"`
	Configured      bool           `json:"configured"`
	Connected       bool           `json:"connected"`
	State           string         `json:"state"`
	Notice          string         `json:"notice,omitempty"`
	Account         *RelayAccount  `json:"account,omitempty"`
	Folder          *RelayFolder   `json:"folder,omitempty"`
	Local           RelayAmount    `json:"local"`
	Remote          RelayAmount    `json:"remote"`
	Pending         RelayAmount    `json:"pending"`
	RemoteOnlyFiles int64          `json:"remote_only_files"`
	Migration       RelayMigration `json:"migration"`
	ConsentURL      string         `json:"consent_url,omitempty"`
	// StorageFull: Google refused an upload because the Drive is full. State
	// stays "offline" so older readers keep their known state set.
	StorageFull bool `json:"storage_full,omitempty"`
	// ConsentPending (admin only): whether a Google consent an admin started
	// is still open. It turns false once that consent completes, fails or
	// expires, so a page can drop the link it showed. Absent from members and
	// older relays (a pointer, so relaying it keeps "absent" distinct).
	ConsentPending *bool `json:"consent_pending,omitempty"`
	// DriveSpace (admin only) is the connected account's Google Drive usage
	// as Google last reported it to an admin's status read; absent if unknown.
	DriveSpace *RelaySpace `json:"drive_space,omitempty"`
}

// RelaySpace is Google's own storage quota for the connected account. Limit
// is 0 when Google reports no limit.
type RelaySpace struct {
	Used  int64 `json:"used"`
	Limit int64 `json:"limit,omitempty"`
}

type RelayAccount struct {
	Email string `json:"email"`
	Name  string `json:"name"`
}
type RelayFolder struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}
type RelayAmount struct {
	Files int64 `json:"files"`
	Bytes int64 `json:"bytes"`
}
type RelayMigration struct {
	Running    bool  `json:"running"`
	Files      int64 `json:"files"`
	Bytes      int64 `json:"bytes"`
	TotalFiles int64 `json:"total_files"`
	TotalBytes int64 `json:"total_bytes"`
	// FinishedAt is when the last transfer pass that had files ended (Unix
	// milliseconds); 0 while running or after a reconnect or disconnect.
	FinishedAt int64 `json:"finished_at,omitempty"`
}
type RelayStorageAction struct {
	Action  string `json:"action"`
	Confirm bool   `json:"confirm,omitempty"`
}
