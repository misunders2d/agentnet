package io.github.misunders2d.agentnet

import org.junit.Assert.*
import org.junit.Test

class ConnectionLifecycleTest {
    private var saved = false
    private var running = false
    private val changes = mutableListOf<String>()
    private val connection = ConnectionLifecycle({ saved }, { saved = it }, { running = it })

    init {
        connection.observers.add { changes.add("${connection.service}:$saved:$running") }
    }

    @Test fun permissionAndExplicitOptInPrecedeLaunch() {
        connection.start(false) { fail("No saved choice") }
        connection.enable(false) { fail("App permission denied") }
        assertFalse(saved)
        assertTrue(changes.isEmpty())
        connection.enable(true) { assertTrue(saved) }
        connection.start(false) { fail("Already starting") }
        assertFalse(running)
        assertTrue(connection.promote { assertFalse(running) })
        connection.enable(true) { fail("Duplicate opt-in") }
        connection.stop()
        connection.destroyed()
        connection.start(false) { fail("Stop revoked opt-in") }
        assertEquals(listOf("starting:true:false", "active:true:true", "stopped:false:false"), changes)
    }

    @Test fun startRefusalOrLaterPromotionFailureRollsBackNewChoice() {
        connection.enable(true) { throw SecurityException() }
        assertEquals("failed", connection.service)
        assertFalse(saved)
        connection.enable(true) {}
        assertFalse(connection.promote { throw IllegalStateException("Channel unavailable") })
        connection.destroyed()
        assertEquals("failed:false:false", changes.last())
        assertFalse(saved)
        connection.enable(true) {}
        assertTrue(connection.promote {})
        assertEquals("active:true:true", changes.last())
    }

    @Test fun savedChoiceSurvivesRestartFailureAndServiceDestruction() {
        saved = true
        connection.start(false) { throw IllegalStateException() }
        assertEquals("failed:true:false", changes.last())
        connection.start(false) {}
        assertFalse(connection.promote { throw SecurityException() })
        assertEquals("failed:true:false", changes.last())
        connection.start(false) {}
        assertTrue(connection.promote {})
        connection.destroyed()
        assertEquals("stopped:true:false", changes.last())
    }

    @Test fun returnFromAppInfoReassertsExistingServiceWithoutChangingConsent() {
        connection.enable(true) {}
        assertTrue(connection.promote {})
        var launches = 0
        connection.start(false) { launches++; throw SecurityException() }
        assertEquals("active:true:true", changes.last())
        connection.start(false) { launches++ }
        assertEquals(2, launches)
        assertTrue(connection.promote {})
        assertTrue(saved && running)
    }

    @Test fun stopWhileStartingPreventsLatePromotion() {
        connection.enable(true) {}
        connection.stop()
        assertFalse(connection.promote { fail("Stale start") })
        assertEquals("stopped:false:false", changes.last())
    }
}
