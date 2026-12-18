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
