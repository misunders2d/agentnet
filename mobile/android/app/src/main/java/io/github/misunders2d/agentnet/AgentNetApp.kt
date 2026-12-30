package io.github.misunders2d.agentnet

import android.Manifest
import android.app.Application
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import io.github.misunders2d.agentnet.core.core.App as CoreApp
import io.github.misunders2d.agentnet.core.core.Core
import io.github.misunders2d.agentnet.core.core.Notifier
import io.github.misunders2d.agentnet.core.core.UnreadSink
import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.FutureTask
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import org.json.JSONObject

class AgentNetApp : Application() { val host by lazy { NativeHost(this) } }

data class HostState(val url: String = "", val origin: String = "", val error: String = "")

internal const val ACTIVITY_CHANNEL = "activity"
// Group of activity notices shown without sound (notifyActivity, record.silent).
internal const val SILENT_ACTIVITY_GROUP = "io.github.misunders2d.agentnet.silent"

internal fun activityNotificationChannel() = NotificationChannel(ACTIVITY_CHANNEL, "Chat activity", NotificationManager.IMPORTANCE_DEFAULT).apply {
    enableVibration(true)
    setSound(android.provider.Settings.System.DEFAULT_NOTIFICATION_URI, android.media.AudioAttributes.Builder()
        .setUsage(android.media.AudioAttributes.USAGE_NOTIFICATION).setContentType(android.media.AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
    lockscreenVisibility = Notification.VISIBILITY_PRIVATE
}

// Read actual OS choices; a missing channel is distinct from a muted one.
internal fun activityNotificationStatus(appGranted: Boolean, channel: NotificationChannel?) = JSONObject()
    .put("granted", appGranted && channel?.importance != NotificationManager.IMPORTANCE_NONE)
    .put("app_granted", appGranted).apply {
        if (channel != null) put("channel", JSONObject().put("importance", channel.importance)
            .put("sound", channel.sound != null).put("vibration", channel.shouldVibrate()))
    }

internal fun activityNotificationSettings(packageName: String) = Intent(android.provider.Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
    .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, packageName)
    .putExtra(android.provider.Settings.EXTRA_CHANNEL_ID, ACTIVITY_CHANNEL)

internal fun startConnectionAfterConsent(options: android.content.SharedPreferences, granted: Boolean, start: () -> Unit) {
    if (!granted || options.contains("keep-connected")) return
    options.edit().putBoolean("keep-connected", true).apply()
    try { start() }
    catch (e: Exception) { options.edit().putBoolean("keep-connected", false).apply(); throw e }
}

/** Owns the embedded host once. UI data/events go directly through Comic's existing API. */
class NativeHost(private val application: Application) {
    private val main = Handler(Looper.getMainLooper())
    private val lane = Executors.newSingleThreadExecutor()
    private val options = application.getSharedPreferences("native-options", 0)
    private val observers = linkedSetOf<(HostState) -> Unit>()
    @Volatile private var foreground = false
    @Volatile private var background = false
    private var core: CoreApp? = null // lane only
    private var opening = false // main thread only
    private var runningWanted = false // lane only
    private val networkQueued = AtomicBoolean(false)
    private var unreadTotal = 0L // main thread; partial includes last-known contributions
    private var unreadPartial = true
    private val dismissedActivityTags = mutableMapOf<String, String>() // main thread; exact canceled instances
    private val latestActivityInstances = mutableMapOf<String, String>() // main thread; fences stale OS snapshots
    private val networkMonitor = NetworkMonitor(application, main) { networkChanged() }
    var state = HostState(); private set
    fun observe(observer: (HostState) -> Unit) { observers.add(observer); observer(state); open() }
    fun remove(observer: (HostState) -> Unit) { observers.remove(observer) }
    fun keepConnected() = options.getBoolean("keep-connected", false)
    internal val connection = ConnectionLifecycle(::keepConnected,
        { options.edit().putBoolean("keep-connected", it).apply() }, ::background)
    // First consent uses the existing visible foreground service. A saved Stop
    // or settings choice always wins, including after upgrades and restarts.
    fun afterNotificationConsent(granted: Boolean, start: () -> Unit) {
        startConnectionAfterConsent(options, granted) { connection.start(true, start) }
    }
    fun foreground(value: Boolean) {
        val resumed = value && !foreground
        foreground = value
        if (value) open()
        if (resumed) AndroidWake.refresh(application)
        reconcile(resumed)
    }
    // Timing only (core openmarks.go): how long ago is taken before the lane's queue.
    fun openStep(step: String) { val at = SystemClock.elapsedRealtime(); lane.execute { core?.openStep(step, SystemClock.elapsedRealtime() - at) } }
    fun background(value: Boolean) {
        background = value
        if (value) open()
        AndroidWake.refresh(application)
        reconcile()
    }

    // Worker thread only. Opening and installing the notification callbacks
    // still belong to the original host. Never wait on its main or core lane.
    internal fun workerCore(): CoreApp? {
        val ready = FutureTask { core }
        main.post { open(); lane.execute(ready) }
        return ready.get(20, TimeUnit.SECONDS)
    }
    private fun publish(next: HostState) = main.post { state = next; observers.toList().forEach { it(next) } }
    fun open() {
        if (opening || state.url.isNotEmpty()) return
        opening = true
        lane.execute {
            try {
                val app = Core.openApp(File(application.noBackupFilesDir, "agentnet").absolutePath, options.getInt("web-port", 0).toLong())
                if (!options.edit().putInt("web-port", app.port().toInt()).commit()) {
                    app.close(); throw IllegalStateException("Cannot preserve this app's local web address.")
                }
                // Capture on the OS lane before installing delivery or starting
                // transport. Failure is unknown, never an invented empty list.
                val snapshot = FutureTask { snapshotActivityNotices() }
                main.post(snapshot)
                val restored = try { snapshot.get(10, TimeUnit.SECONDS) }
                    catch (_: Exception) { snapshot.cancel(false); activityRestoreChunks(emptyList(), 0, false) }
                app.setNotifier(object : Notifier {
                    override fun notify(workspace: String, fragment: String, title: String, body: String, metadata: String) { main.post { notifyActivity(workspace, fragment, title, body, metadata) } }
                    override fun dismiss(workspace: String, fragment: String, expectedInstance: String) { main.post { dismissActivity(workspace, fragment, expectedInstance) } }
                })
                restored.forEach { app.restoreNotificationsJSON(it) }
                app.setUnreadSink(object : UnreadSink {
                    override fun unread(total: Long, partial: Boolean) { main.post {
                        unreadTotal = total.coerceAtLeast(0); unreadPartial = partial
                        updateActivityBadges(application, unreadTotal, unreadPartial, dismissedActivityTags, latestActivityInstances)
                    } }
                })
                AndroidWake.attach(application, app)
                core = app
                publish(HostState(app.url(), app.origin()))
                reconcile()
            } catch (_: Exception) {
                // Never expose the authenticated URL or private enrollment material in diagnostics.
                publish(HostState(error = "AgentNet could not open its saved app. The saved local port may be occupied. Close another instance and try again; your data has been kept."))
            } finally { main.post { opening = false } }
        }
    }
    private fun networkChanged() {
        if (!networkQueued.compareAndSet(false, true)) return
        lane.execute {
            networkQueued.set(false)
            if (foreground || background) core?.networkChanged()
        }
    }
    private fun reconcile(resumed: Boolean = false, at: Long = SystemClock.elapsedRealtime()) = lane.execute {
        val app = core ?: return@execute
        try {
            if (resumed) app.opened(SystemClock.elapsedRealtime() - at)
            val wanted = foreground || background
            if (wanted) {
                if (resumed && runningWanted) app.networkChanged()
                app.start()
            } else app.stop()
            runningWanted = wanted
        }
        catch (_: Exception) { /* The page's existing connection state reports transport failures. */ }
    }
    fun notificationAppPermitted(): Boolean {
        if (Build.VERSION.SDK_INT >= 33 && application.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return false
        val manager = application.getSystemService(NotificationManager::class.java)
        return manager.areNotificationsEnabled()
    }
    fun notificationStatus(): JSONObject = activityNotificationStatus(notificationAppPermitted(),
        application.getSystemService(NotificationManager::class.java).getNotificationChannel(ACTIVITY_CHANNEL))
    fun notificationsPermitted(): Boolean = notificationStatus().getBoolean("granted")
    fun prepareNotificationChannel() {
        application.getSystemService(NotificationManager::class.java).createNotificationChannel(activityNotificationChannel())
    }
    private fun snapshotActivityNotices(): List<String> {
        val manager = application.getSystemService(NotificationManager::class.java)
        val snapshot = try { manager.activeNotifications }
            catch (_: Exception) { return activityRestoreChunks(emptyList(), 0, false) }
        val records = mutableListOf<ActivityNoticeRecord>()
        var unknown = 0
        snapshot.forEach { entry ->
            if (entry.packageName == application.packageName && entry.notification.channelId == ACTIVITY_CHANNEL) {
                val record = activityRecord(application, entry)
                if (record == null) unknown++ else {
                    records.add(record)
                    latestActivityInstances.putIfAbsent(record.tag, record.instance)
                }
            }
        }
        return activityRestoreChunks(records, unknown)
    }
    private fun dismissActivity(workspace: String, fragment: String, expectedInstance: String) {
        WebPolicy.notificationTag(workspace, fragment)?.let { tag ->
            val manager = application.getSystemService(NotificationManager::class.java)
            val snapshot = try { manager.activeNotifications } catch (_: Exception) { return }
            val current = snapshot.firstOrNull { it.tag == tag && it.id == 0 }?.let { activityRecord(application, it) } ?: return
            if (!activityInstanceMatches(current, expectedInstance, latestActivityInstances)) return
            dismissedActivityTags[tag] = expectedInstance
            manager.cancel(tag, 0)
            updateActivityBadges(application, unreadTotal, unreadPartial, dismissedActivityTags, latestActivityInstances)
        }
    }
    private fun notifyActivity(workspace: String, fragment: String, title: String, body: String, metadata: String) {
        if (!notificationsPermitted()) return
        val tag = WebPolicy.notificationTag(workspace, fragment) ?: return
        val record = activityNoticeRecord(application.packageName, application.packageName, ACTIVITY_CHANNEL, 0, tag, metadata) ?: return
        val manager = application.getSystemService(NotificationManager::class.java)
        // Defaults apply to a newly created channel only. Reusing its id leaves
        // existing sound/vibration/mute/DND choices under Android's authority.
        prepareNotificationChannel()
        val click = Intent(application, MainActivity::class.java).putExtra("destination", fragment).putExtra("workspace", workspace)
            .setData(android.net.Uri.Builder().scheme("agentnet-notification").authority("open").appendQueryParameter("workspace", workspace).appendQueryParameter("destination", fragment).build())
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val pending = PendingIntent.getActivity(application, 0, click, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val redacted = Notification.Builder(application, ACTIVITY_CHANNEL).setSmallIcon(R.drawable.ic_agentnet)
            .setContentTitle("AgentNet").setContentText("New activity needs your attention.")
            .setVisibility(Notification.VISIBILITY_PUBLIC).build()
        val builder = Notification.Builder(application, ACTIVITY_CHANNEL).setSmallIcon(R.drawable.ic_agentnet)
            .setContentTitle(title.ifBlank { "AgentNet" }).setContentText(body)
            .setStyle(Notification.BigTextStyle().bigText(body)).setCategory(Notification.CATEGORY_MESSAGE)
            .setVisibility(Notification.VISIBILITY_PRIVATE).setPublicVersion(redacted)
            .setContentIntent(pending).setAutoCancel(true)
            .addExtras(Bundle().apply { putString(NOTICE_METADATA_EXTRA, record.metadata) })
            .setNumber(activityBadgeNumber(unreadTotal, unreadPartial))
        if (record.silent) {
            // Past a catch-up burst's first alert (Go's claimAlertSound): shown,
            // but no sound or vibration. The platform builder has no setSilent;
            // this is what NotificationCompat.setSilent does: a group child whose
            // alerts belong to a summary never alerts. Channel choices stay.
            builder.setGroup(SILENT_ACTIVITY_GROUP).setGroupAlertBehavior(Notification.GROUP_ALERT_SUMMARY)
        }
        val note = builder.build()
        dismissedActivityTags.remove(tag) // a new arrival for the same destination is eligible again
        latestActivityInstances[tag] = record.instance
        manager.notify(tag, 0, note)
        updateActivityBadges(application, unreadTotal, unreadPartial, dismissedActivityTags, latestActivityInstances)
    }
}

// Android owns launcher appearance. Never create a notification just for a dot.
// Recovering the OS object preserves its private content, exact click intent,
// auto-cancel and public redaction without retaining a second plaintext body map.
internal fun updateActivityBadges(application: Application, total: Long, partial: Boolean,
    dismissedTags: MutableMap<String, String> = mutableMapOf(), latestInstances: Map<String, String> = emptyMap()) {
    val manager = application.getSystemService(NotificationManager::class.java)
    val snapshot = try { manager.activeNotifications } catch (_: Exception) { return }
    // cancel() is queued by Android. Every host refresh excludes its tag until
    // the OS no longer lists it, without keeping notification content or history.
    val records = snapshot.mapNotNull { entry -> activityRecord(application, entry)?.let { entry to it } }
    dismissedTags.entries.removeAll { (tag, instance) -> records.none { it.second.tag == tag && it.second.instance == instance } }
    val active = records.filter { (_, record) ->
        activityBadgeEligible(record, dismissedTags, latestInstances)
    }.map { it.first }.sortedWith(compareByDescending<android.service.notification.StatusBarNotification> { it.notification.`when` }.thenBy { it.key })
    val number = activityBadgeNumber(total, partial)
    active.forEachIndexed { index, entry ->
        val desired = if (index == 0) number else 0
        if (entry.notification.number != desired) {
            val extras = entry.notification.extras?.let { Bundle(it) } ?: Bundle()
            val note = Notification.Builder.recoverBuilder(application, entry.notification)
                .addExtras(extras)
                .setNumber(desired).setOnlyAlertOnce(true).build()
            manager.notify(entry.tag, entry.id, note)
        }
    }
}

private fun activityRecord(application: Application, entry: android.service.notification.StatusBarNotification): ActivityNoticeRecord? {
    val extras = entry.notification.extras
    val metadata = if (extras != null && extras.containsKey(NOTICE_METADATA_EXTRA)) extras.get(NOTICE_METADATA_EXTRA) as? String ?: return null else null
    return activityNoticeRecord(application.packageName, entry.packageName, entry.notification.channelId, entry.id, entry.tag, metadata)
}

internal fun activityBadgeTag(tag: String?, excludedTags: Set<String> = emptySet()): Boolean {
    if (tag == null || tag in excludedTags || tag.length > 2048) return false
    val workspace = tag.split('&').firstOrNull { it.startsWith("workspace=") }?.substringAfter('=') ?: return false
    return WebPolicy.notificationTag(workspace, tag) == tag
}

// A partial sum can retain stale contributions; it is not an exact count.
internal fun activityBadgeNumber(total: Long, partial: Boolean): Int =
    if (partial) 0 else total.coerceIn(0, Int.MAX_VALUE.toLong()).toInt()
