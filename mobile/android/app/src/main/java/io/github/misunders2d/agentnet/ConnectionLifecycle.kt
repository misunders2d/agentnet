package io.github.misunders2d.agentnet

// Main thread only. The preference survives process death. Service observations
// do not. Neither is evidence of an open network route or received messages.
internal class ConnectionLifecycle(
    private val enabled: () -> Boolean,
    private val save: (Boolean) -> Unit,
    private val background: (Boolean) -> Unit,
) {
    var service = "stopped"
        private set
    val observers = linkedSetOf<() -> Unit>()
    private var newChoice = false

    private fun report(next: String) {
        service = next
        observers.toList().forEach { it() }
    }

    // A new opt-in needs app consent. Returning to an existing connection
    // neither asks for permission nor changes a saved notification choice.
    fun enable(appGranted: Boolean, launch: () -> Unit) {
        if (!appGranted) {
            if (!enabled() && service == "failed") report("stopped")
            return
        }
        if (enabled()) return
        save(true)
        start(firstStart = true, launch)
    }

    fun start(firstStart: Boolean, launch: () -> Unit) {
        if (!enabled() || service == "starting") return
        if (service == "active") {
            // Android can demote the service without destroying it. Keep the
            // existing onStart re-promotion when returning from App info.
            // A refused request alone doesn't mean the old service stopped.
            try { launch() } catch (_: Exception) { return }
            return
        }
        newChoice = firstStart
        report("starting")
        try { launch() } catch (_: Exception) { failed() }
    }

    fun promote(startForeground: () -> Unit): Boolean {
        if (!enabled()) return false
        try { startForeground() } catch (_: Exception) {
            failed()
            return false
        }
        newChoice = false
        background(true)
        report("active")
        return true
    }

    private fun failed() {
        if (newChoice) save(false)
        newChoice = false
        background(false)
        report("failed")
    }

    fun stop() {
        save(false)
        newChoice = false
        background(false)
        report("stopped")
    }

    fun destroyed() {
        // A failed promotion is followed by onDestroy. Keep its explanation.
        if (service == "active") {
            background(false)
            report("stopped")
        }
    }
}
