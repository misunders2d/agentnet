package ui

// OlderHistoryPages is implemented by providers whose device catalogs older
// history pages on the Hub (MEL-646): RequestOlderHistory asks for the chat's
// next older page and returns its state at once; the page imports in the
// background and the chat's view changes when it lands.
//
// DMThread.HistoryOlder is "available", "loading", "failed" or
// "unavailable"; empty when none is catalogued. POST /api/dm/history/older
// fetches one page.
type OlderHistoryPages interface {
	RequestOlderHistory(conv string) (string, error)
}

// DMPage asks for one page of a DM, as TDLib's getChatHistory does
// (td_api.tl at 03220f6b): Limit (1-100) messages ending at From and its
// -Offset (0 to -99) newer ones; From "" is the newest message, or the first
// unread when the newest page would not reach it (tdesktop loadAroundId,
// offset -limit/2). Limit 0 is the whole chat; GroupRefs adds what the invite
// sheet selects.
type DMPage struct {
	From          string
	Offset, Limit int
	GroupRefs     bool
}

// DMPager is implemented by providers that page a DM themselves; the server
// pages any other provider's whole chat (pageMessages).
type DMPager interface {
	DMPage(id string, p DMPage) (DMThread, error)
}
