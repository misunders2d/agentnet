package io.github.misunders2d.agentnet

import android.app.ActivityManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.Uri
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.provider.Settings
import org.json.JSONObject

internal const val CONNECTION_CHANNEL = "connection"

internal fun connectionNotificationChannel() =
    NotificationChannel(CONNECTION_CHANNEL, "Background connection", NotificationManager.IMPORTANCE_LOW).apply { setShowBadge(false) }

internal fun connectionNotificationSettings(packageName: String) = Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
    .putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
    .putExtra(Settings.EXTRA_CHANNEL_ID, CONNECTION_CHANNEL)

internal fun connectionAppSettings(packageName: String) =
    Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null))

// Read each OS choice independently. A missing API, OEM failure or unregistered
// channel must not imply permission, or prevent changing the saved switch.
internal fun Context.connectionStatus(host: NativeHost) = JSONObject().apply {
    put("enabled", host.keepConnected())
    put("service", host.connection.service)
    if (Build.VERSION.SDK_INT >= 28) {
        put("restricted", runCatching { getSystemService(ActivityManager::class.java).isBackgroundRestricted }.getOrNull())
    }
    put("ignoring_optimizations", runCatching {
        getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(packageName)
    }.getOrNull())
    put("app_notifications", runCatching { host.notificationAppPermitted() }.getOrNull())
    runCatching {
        val channel = getSystemService(NotificationManager::class.java).getNotificationChannel(CONNECTION_CHANNEL)
        put("channel_registered", channel != null)
        if (channel != null) {
            put("badging", channel.canShowBadge())
            put("channel_enabled", channel.importance != NotificationManager.IMPORTANCE_NONE)
        }
    }
}

internal fun Context.ensureConnectionChannel() {
    val manager = getSystemService(NotificationManager::class.java)
    if (manager.getNotificationChannel(CONNECTION_CHANNEL) == null) {
        manager.createNotificationChannel(connectionNotificationChannel())
        checkNotNull(manager.getNotificationChannel(CONNECTION_CHANNEL))
    }
}

/** User-started messaging continuity; never a polling worker or boot-started service. */
class ConnectionService : Service() {
    private val connection get() = (application as AgentNetApp).host.connection

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == "stop") connection.stop()
        if (connection.promote { promote() }) return START_STICKY
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf(startId)
        if (connection.service == "failed") android.widget.Toast.makeText(this,
            "Background service could not start. Check Settings → Notifications → Connection.",
            android.widget.Toast.LENGTH_LONG).show()
        return START_NOT_STICKY
    }

    private fun promote() {
        ensureConnectionChannel()
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val stop = PendingIntent.getService(this, 1, Intent(this, ConnectionService::class.java).setAction("stop"), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val notification = Notification.Builder(this, CONNECTION_CHANNEL).setSmallIcon(R.drawable.ic_agentnet)
            .setContentTitle("AgentNet background connection")
            .setContentText("Keeping your chats connected. Tap to open.")
            .setVisibility(Notification.VISIBILITY_PRIVATE).setOngoing(true).setContentIntent(open)
            .addAction(Notification.Action.Builder(null, "Stop", stop).build()).build()
        if (Build.VERSION.SDK_INT >= 34) startForeground(1, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING)
        else startForeground(1, notification)
    }
    override fun onDestroy() { connection.destroyed(); super.onDestroy() }
    override fun onBind(intent: Intent?): IBinder? = null
}
