package io.github.misunders2d.agentnet

import org.junit.Assert.*
import org.junit.Test

class AndroidWakeTest {
    @Test fun onlyConstantDataMayRequestCatchUp() {
        val hint = mapOf("wake" to "1")
        assertTrue(wakeHint(hint, false))
        assertFalse(wakeHint(hint, true))
        assertFalse(wakeHint(hint + ("from" to "person"), false))
        assertFalse(wakeHint(emptyMap(), false))
        assertFalse(wakeHint(mapOf("wake" to "2"), false))
    }

    @Test fun everyLocalChoiceAndPlayServicesRequired() {
        assertTrue(wakeAllowed(true, true, true, true))
        assertFalse(wakeAllowed(false, true, true, true))
        assertFalse(wakeAllowed(true, false, true, true))
        assertFalse(wakeAllowed(true, true, false, true))
        assertFalse(wakeAllowed(true, true, true, false))
    }

    @Test fun refreshOnlyRegistersCurrentTokenAndStopWinsOverInFlightFetch() {
        val sent = mutableListOf<String>()
        var removed = 0
        var enabled = true
        fun run(services: Boolean = true, stopped: Boolean = false, fetch: () -> String) =
            reconcileRegistration(services, { enabled }, { stopped }, fetch, { sent.add(it) }, { removed++ })
        assertTrue(run { "first" })
        assertTrue(run { "fresh" })
        assertTrue(run(stopped = true) { "obsolete" })
        assertTrue(run { enabled = false; "late" })
        assertTrue(run { error("disabled") })
        enabled = true
        assertTrue(run(services = false) { error("no services") })
        assertEquals(listOf("first", "fresh", "", "", ""), sent)
        assertEquals(3, removed)
    }

    @Test fun failedUnregisterStillDisablesLocalToken() {
        var disabled = false
        assertFalse(reconcileRegistration(true, { false }, { false }, { error("disabled") },
            { false }, { disabled = true }))
        assertTrue(disabled)
    }
}
