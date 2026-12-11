package notify

// Show posts a notification with osascript. The text is passed as script
// arguments, never spliced into the script.
// Each call shows a new notification; macOS has no replace-by-id here.
func Show(title, body string) error { return showAppleScript(title, body) }

// ShowSilent posts a notification without a sound name, so it is silent;
// clicks are not handled here (see ShowAction).
func ShowSilent(title, body string, _ []string, _ func()) error {
	return showAppleScriptSilent(title, body)
}

// Close has nothing to release here.
func Close() {}
