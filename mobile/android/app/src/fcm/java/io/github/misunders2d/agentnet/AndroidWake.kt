package io.github.misunders2d.agentnet

import android.content.Context
import android.os.Build
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.ListenableWorker.Result as WorkResult
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.OutOfQuotaPolicy
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailabilityLight
import com.google.android.gms.tasks.Tasks
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import io.github.misunders2d.agentnet.core.core.App
import io.github.misunders2d.agentnet.core.core.WakeListener
import java.util.concurrent.TimeUnit

private const val CATCH_UP = "agentnet-catch-up"
private const val REGISTER = "agentnet-register"
private const val REQUESTED = "requested"
private val connected get() = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()

internal fun wakeHint(data: Map<String, String>, notification: Boolean) =
    !notification && data == mapOf("wake" to "1")

internal fun wakeAllowed(keep: Boolean, permitted: Boolean, alerts: Boolean, services: Boolean) =
    keep && permitted && alerts && services

internal object AndroidWake {
    fun attach(context: Context, app: App) {
        app.setWakeListener(object : WakeListener {
            override fun wakeChanged() { refresh(context) }
        })
    }

    // Save no token in WorkManager, preferences or logs. Each run rereads
    // the latest choices and SDK token, including after a process restart.
    fun refresh(context: Context) {
        runCatching {
            WorkManager.getInstance(context).enqueueUniqueWork(REGISTER, ExistingWorkPolicy.REPLACE,
                OneTimeWorkRequestBuilder<RegistrationWorker>().setConstraints(connected).build())
        }
    }

    fun catchUp(context: Context, high: Boolean) {
        val work = OneTimeWorkRequestBuilder<CatchUpWorker>().setConstraints(connected)
        // Pre-S expedited jobs need a foreground notification. Never produce
        // one from a hint. Use regular scheduled work there and on downgrade.
        if (high && Build.VERSION.SDK_INT >= 31) {
            work.setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
        }
        WorkManager.getInstance(context).enqueueUniqueWork(CATCH_UP, ExistingWorkPolicy.KEEP, work.build())
    }
}

class WakeService : FirebaseMessagingService() {
    override fun onNewToken(token: String) {
        getSharedPreferences("android-wake", 0).edit().putBoolean(REQUESTED, true).apply()
        AndroidWake.refresh(this)
    }
    override fun onDeletedMessages() = AndroidWake.catchUp(this, false)
    override fun onMessageReceived(message: RemoteMessage) {
        if (wakeHint(message.data, message.notification != null)) {
            AndroidWake.catchUp(this, message.priority == RemoteMessage.PRIORITY_HIGH)
        }
    }
}

private fun Context.hasServices() = GoogleApiAvailabilityLight.getInstance()
    .isGooglePlayServicesAvailable(this) == ConnectionResult.SUCCESS

private fun NativeHost.allowed(app: App, services: Boolean) =
    wakeAllowed(keepConnected(), notificationsPermitted(), app.androidWakeEnabled(), services)

private fun Worker.again() = if (runAttemptCount < 3) WorkResult.retry() else WorkResult.failure()

// A token request can finish after Stop, permission loss or worker replacement.
// Recheck before registering. An offline relay must not prevent local opt-out.
internal fun reconcileRegistration(
    services: Boolean, enabled: () -> Boolean, stopped: () -> Boolean,
    fetch: () -> String, sync: (String) -> Boolean, disable: () -> Unit,
): Boolean {
    if (services && enabled()) {
        val token = fetch()
        if (stopped()) return true
        if (enabled()) return token.isNotEmpty() && sync(token)
    }
    val removed = sync("")
    disable()
    return removed
}

class RegistrationWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
    override fun doWork(): Result = synchronized(AndroidWake) {
        try {
            if (isStopped) return Result.success()
            val host = (applicationContext as AgentNetApp).host
            val app = host.workerCore() ?: return again()
            val prefs = applicationContext.getSharedPreferences("android-wake", 0)
            val services = applicationContext.hasServices()
            val project = applicationContext.getString(R.string.project_id)
            val ok = reconcileRegistration(services, { host.allowed(app, services) }, { isStopped },
                fetch = {
                    check(prefs.edit().putBoolean(REQUESTED, true).commit())
                    Tasks.await(FirebaseMessaging.getInstance().token, 20, TimeUnit.SECONDS)
                },
                sync = { app.syncAndroidWake(project, it) },
                disable = {
                    WorkManager.getInstance(applicationContext).cancelUniqueWork(CATCH_UP)
                    if (services && prefs.getBoolean(REQUESTED, false)) {
                        Tasks.await(FirebaseMessaging.getInstance().deleteToken(), 20, TimeUnit.SECONDS)
                        prefs.edit().remove(REQUESTED).apply()
                    }
                })
            if (ok) Result.success() else again()
        } catch (_: Exception) { again() }
    }
}

class CatchUpWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
    override fun doWork(): Result {
        try {
            val host = (applicationContext as AgentNetApp).host
            val app = host.workerCore() ?: return again()
            if (!host.allowed(app, applicationContext.hasServices())) {
                AndroidWake.refresh(applicationContext)
                return Result.success()
            }
            if (isStopped || !app.beginAndroidWake()) return Result.success()
            val online: Boolean
            try {
                // Hold Android's execution window for stream reconnect, encrypted
                // catch-up and the local five-second presentation grace period.
                TimeUnit.SECONDS.sleep(25)
            } finally {
                online = app.endAndroidWake()
            }
            return if (online) Result.success() else again()
        } catch (_: Exception) { return again() }
    }
}
