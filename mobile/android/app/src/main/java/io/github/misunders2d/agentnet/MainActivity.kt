package io.github.misunders2d.agentnet

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.BitmapFactory
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.util.Base64
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowInsetsAnimation
import android.view.WindowInsetsController
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.SslErrorHandler
import android.net.http.SslError
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.content.FileProvider
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.journeyapps.barcodescanner.ScanOptions
import com.journeyapps.barcodescanner.ScanIntentResult
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.File
import java.util.concurrent.Executors

/** Presentation-only shell around the exact Comic host served by the embedded core. */
class MainActivity : Activity() {
    private val host get() = (application as AgentNetApp).host
    private var web: WebView? = null
    private var policy: WebPolicy? = null
    private var loaded = false
    private var resumed = false
    private var destroyed = false
    private var backPending = false
    private var contentFrame: android.widget.FrameLayout? = null
    private data class Fullscreen(val view: View, val callback: WebChromeClient.CustomViewCallback,
        val systemUi: Int, val flags: Int, val statusVisible: Boolean, val navigationVisible: Boolean, val barsBehavior: Int)
    private var fullscreen: Fullscreen? = null
    private var hidingFullscreen = false
    private val updater by lazy { NativeUpdater(this) }
    private val updatePreferences by lazy { getSharedPreferences("native-update", MODE_PRIVATE) }
    private val updateResultListener = android.content.SharedPreferences.OnSharedPreferenceChangeListener { _, key ->
        if (key == "result") runOnUiThread { if (resumed && !destroyed) applyVisibility() }
    }
    private val updates = Executors.newSingleThreadExecutor()
    private val updateBusy = java.util.concurrent.atomic.AtomicBoolean(false)
    private var pendingUpdate: NativeUpdater.Prepared? = null
    private var updatePermissionReply: ((Boolean, String?) -> Unit)? = null
    private var scanReply: ((String?, String?) -> Unit)? = null
    private val files = Executors.newSingleThreadExecutor()
    private lateinit var exports: ExportTransfer
    private lateinit var clipboardImages: ExportTransfer
    private val clipboardDirectory get() = File(cacheDir, "clipboard-images")
    private var chosenFiles: ValueCallback<Array<Uri>>? = null
    private var permissionReply: ((Boolean) -> Unit)? = null
    private var saving: ExportTransfer.Ready? = null
    private var saveReply: ((Boolean, String?) -> Unit)? = null
    private var destination = ""
    private val observer: (HostState) -> Unit = { showHost(it) }

    private val connectionChanged: () -> Unit = {
        val page = web
        if (resumed && page != null && policy?.internal(page.url.orEmpty()) == true) {
            page.evaluateJavascript("window.agentnetNativeConnectionChanged && window.agentnetNativeConnectionChanged()", null)
        }
    }

    private fun launchConnection() {
        checkNotNull(startForegroundService(Intent(this, ConnectionService::class.java)))
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        updatePreferences.registerOnSharedPreferenceChangeListener(updateResultListener)
        if (Build.VERSION.SDK_INT >= 30) window.setDecorFitsSystemWindows(false)
        if (Build.VERSION.SDK_INT >= 33) onBackInvokedDispatcher.registerOnBackInvokedCallback(
            android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT) { handleBack() }
        exports = ExportTransfer(File(cacheDir, "attachment-exports"))
        clipboardImages = ExportTransfer(File(cacheDir, "clipboard-staging"))
        // Stale plaintext from interrupted exports is never a retained attachment.
        File(cacheDir, "attachment-exports").listFiles()?.forEach { it.delete() }
        File(cacheDir, "clipboard-staging").listFiles()?.forEach { it.delete() }
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        destination = intentDestination(intent)
        showOpening()
        host.connection.observers.add(connectionChanged)
        host.observe(observer)
    }
    override fun onStart() {
        super.onStart(); host.foreground(true)
        host.connection.start(false, ::launchConnection)
    }
    override fun onResume() {
        super.onResume(); resumed = true; showHost(host.state)
        web?.visibility = View.VISIBLE; web?.onResume(); focusPageIfUnowned(); applyVisibility()
    }
    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) focusPageIfUnowned()
    }
    override fun onPause() { resumed = false; hideCustomView(); applyVisibility(); web?.onPause(); super.onPause() }
    override fun onStop() { resumed = false; applyVisibility(); web?.visibility = View.INVISIBLE; host.foreground(false); super.onStop() }
    override fun onDestroy() {
        host.connection.observers.remove(connectionChanged)
        destroyed = true; hideCustomView(); updatePreferences.unregisterOnSharedPreferenceChangeListener(updateResultListener); host.remove(observer)
        chosenFiles?.onReceiveValue(null); chosenFiles = null
        scanReply = null
        pendingUpdate?.file?.delete(); pendingUpdate = null; updatePermissionReply = null
        updates.shutdown()
        files.execute { exports.close(); clipboardImages.close() }; files.shutdown()
        web?.apply { stopLoading(); webChromeClient = null; removeAllViews(); destroy() }; web = null
        super.onDestroy()
    }
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent); setIntent(intent)
        destination = intentDestination(intent); routeNotification()
    }
    private fun intentDestination(intent: Intent): String =
        if(intent.action == Intent.ACTION_VIEW)WebPolicy.externalLink(intent.dataString.orEmpty()).orEmpty()
        else WebPolicy.notificationDestination(intent.getStringExtra("workspace").orEmpty(),intent.getStringExtra("destination").orEmpty()).orEmpty()
    private fun showOpening(error: String = "") {
        val panel = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; setPadding(32, 48, 32, 32); setBackgroundColor(Color.rgb(242, 239, 255))
            addView(TextView(this@MainActivity).apply { text = error.ifEmpty { "Opening AgentNet…" }; textSize = 18f })
            if (error.isNotEmpty()) addView(Button(this@MainActivity).apply { text = "Try again"; setOnClickListener { host.open() } })
        }
        setContentView(panel)
    }
    private fun showHost(state: HostState) {
        if (destroyed || loaded || !resumed) return
        if (state.error.isNotEmpty()) { showOpening(state.error); return }
        if (state.url.isEmpty()) return
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            showOpening("Update Android System WebView to open AgentNet securely."); return
        }
        val guard = WebPolicy(state.origin); policy = guard
        val page = WebView(this); web = page
        page.isFocusableInTouchMode = true
        page.setBackgroundColor(Color.rgb(242, 239, 255))
        page.settings.apply {
            // Native document focus must not choose an HTML node or move its caret.
            setNeedInitialFocus(false)
            javaScriptEnabled = true; domStorageEnabled = true
            allowFileAccess = false; allowContentAccess = false
            @Suppress("DEPRECATION")
            allowFileAccessFromFileURLs = false
            @Suppress("DEPRECATION")
            allowUniversalAccessFromFileURLs = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            javaScriptCanOpenWindowsAutomatically = false; setSupportMultipleWindows(false)
            setGeolocationEnabled(false); mediaPlaybackRequiresUserGesture = true
            safeBrowsingEnabled = true
        }
        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(page, false)
        page.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val url = request.url.toString()
                if (guard.internal(url)) return false
                if (request.isForMainFrame && request.hasGesture() && guard.external(url)) {
                    // Log a failed hand-off (no browser, blocked intent) without the link: it can carry private tokens.
                    runCatching { startActivity(Intent(Intent.ACTION_VIEW, request.url).addCategory(Intent.CATEGORY_BROWSABLE)) }
                        .onFailure { android.util.Log.w("AgentNet", "could not open ${request.url.scheme}://${request.url.host} in the browser: ${it.javaClass.simpleName}") }
                }
                return true
            }
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                val url = request.url.toString()
                if (guard.internal(url) || guard.gallery(url, request.method, request.isForMainFrame) ||
                    guard.youtubePreview(url, request.method, request.isForMainFrame) ||
                    guard.klipyRead(url, request.method, request.isForMainFrame)) return null
                return WebResourceResponse("text/plain", "UTF-8", 403, "Blocked", emptyMap(), ByteArrayInputStream(ByteArray(0)))
            }
            override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) { handler.cancel() }
            override fun onPageFinished(view: WebView, url: String) {
                if (guard.internal(url)) {
                    // The Activity may gain focus before the asynchronous host
                    // creates/attaches its WebView. Recheck at document readiness;
                    // the existing ownership guard preserves editors and dialogs.
                    focusPageIfUnowned(); applyVisibility(); routeNotification()
                }
            }
        }
        page.webChromeClient = object : WebChromeClient() {
            override fun onShowCustomView(view: View, callback: CustomViewCallback) {
                if (!guard.internal(page.url.orEmpty())) { callback.onCustomViewHidden(); return }
                showCustomView(view, callback)
            }
            override fun onHideCustomView() { hideCustomView() }
            override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                if (!guard.internal(view.url.orEmpty()) || chosenFiles != null) return false
                chosenFiles = callback
                val types = params.acceptTypes.filter { it.matches(Regex("[A-Za-z0-9.+-]+/[A-Za-z0-9.*+-]+")) }.distinct()
                val choose = Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(types.singleOrNull() ?: "*/*")
                    .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.mode == FileChooserParams.MODE_OPEN_MULTIPLE)
                if (types.size > 1) choose.putExtra(Intent.EXTRA_MIME_TYPES, types.toTypedArray())
                try { startActivityForResult(choose, PICK_FILES) }
                catch (_: Exception) { chosenFiles = null; callback.onReceiveValue(null) }
                return true
            }
            override fun onPermissionRequest(request: android.webkit.PermissionRequest) { request.deny() }
        }
        WebViewCompat.addWebMessageListener(page, "AgentNetAndroid", setOf(state.origin)) { _, message, source, mainFrame, reply ->
            if (!destroyed && guard.bridge(source.toString(), mainFrame) && message.type == WebMessageCompat.TYPE_STRING) {
                bridge(message.data.orEmpty(), reply)
            }
        }
        val frame = android.widget.FrameLayout(this).apply { setBackgroundColor(Color.rgb(79, 51, 196)); addView(page) }
        contentFrame = frame
        frame.setOnApplyWindowInsetsListener { v, insets ->
            if (Build.VERSION.SDK_INT >= 30) {
                val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
                val ime = insets.getInsets(WindowInsets.Type.ime())
                v.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, ime.bottom))
            } else {
                @Suppress("DEPRECATION")
                v.setPadding(insets.systemWindowInsetLeft, insets.systemWindowInsetTop, insets.systemWindowInsetRight, insets.systemWindowInsetBottom)
            }
            insets
        }
        setContentView(frame); frame.requestApplyInsets()
        // Make the exact notification available to the first document. Waiting
        // for onPageFinished can put it behind skin and font loading.
        val initialMessage = destination.takeIf { it.startsWith("msg=") }
        if (initialMessage != null) destination = ""
        loaded = true
        page.loadUrl(state.url + initialMessage?.let { "#$it" }.orEmpty())
        focusPageIfUnowned()
    }
    private fun focusPageIfUnowned() {
        val page = web ?: return
        if (destroyed || !resumed || fullscreen != null || !page.isAttachedToWindow ||
            !page.isShown || !page.hasWindowFocus() || page.hasFocus()) return
        val owner = window.decorView.findFocus()
        // Give the visible document initial native focus without replacing an
        // existing editor, custom view, dialog or other native focus owner.
        if (owner == null || owner === window.decorView || owner === contentFrame) page.requestFocus()
    }
    private fun applyVisibility() {
        val page = web ?: return
        if (policy?.internal(page.url.orEmpty()) == true) page.evaluateJavascript(
            "window.agentnetNativeVisibility && window.agentnetNativeVisibility($resumed)", null)
    }
    private fun routeNotification() {
        val fragment = destination
        val guard = policy ?: return
        val page = web ?: return
        if (fragment.isNotEmpty() && guard.internal(page.url.orEmpty())) {
            destination = ""
            page.evaluateJavascript("location.hash=" + JSONObject.quote(fragment), null)
        }
    }
    @Deprecated("Platform callback remains supported for minSdk26")
    override fun onBackPressed() { handleBack() }
    private fun handleBack() {
        if (fullscreen != null) { hideCustomView(); return }
        if (backPending) return
        val page = web
        if (page == null || policy?.internal(page.url.orEmpty()) != true) { leaveOnBack(); return }
        backPending = true
        page.evaluateJavascript("Boolean(window.agentnetNativeBack && window.agentnetNativeBack())") { consumed ->
            backPending = false
            if (consumed != "true") leaveOnBack()
        }
    }
    @Suppress("DEPRECATION")
    private fun leaveOnBack() {
        // Android backgrounds launcher roots. Keep a root opened by a notification warm too.
        if (Build.VERSION.SDK_INT < 31 || !moveTaskToBack(false)) super.onBackPressed()
    }
    @Suppress("DEPRECATION")
    private fun showCustomView(view: View, callback: WebChromeClient.CustomViewCallback) {
        if (destroyed || !resumed || fullscreen != null || hidingFullscreen || view.parent != null) {
            callback.onCustomViewHidden(); return
        }
        val decor = window.decorView as ViewGroup
        val insets = if (Build.VERSION.SDK_INT >= 30) decor.rootWindowInsets else null
        val saved = Fullscreen(view, callback, decor.systemUiVisibility, window.attributes.flags,
            if (Build.VERSION.SDK_INT >= 30) insets?.isVisible(WindowInsets.Type.statusBars()) ?: true else true,
            if (Build.VERSION.SDK_INT >= 30) insets?.isVisible(WindowInsets.Type.navigationBars()) ?: true else true,
            if (Build.VERSION.SDK_INT >= 30) window.insetsController?.systemBarsBehavior ?: 0 else 0)
        fullscreen = saved
        decor.addView(view, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        if (Build.VERSION.SDK_INT >= 30) {
            // Keep the two directions of the bar animation on the UI thread.
            // A quick Back can otherwise race a queued hide completion.
            contentFrame?.setWindowInsetsAnimationCallback(object : WindowInsetsAnimation.Callback(DISPATCH_MODE_CONTINUE_ON_SUBTREE) {
                override fun onProgress(insets: WindowInsets, runningAnimations: List<WindowInsetsAnimation>) = insets
            })
            window.insetsController?.apply {
                systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                hide(WindowInsets.Type.systemBars())
            }
        } else {
            window.setFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN,
                WindowManager.LayoutParams.FLAG_FULLSCREEN or WindowManager.LayoutParams.FLAG_FORCE_NOT_FULLSCREEN)
            decor.systemUiVisibility = saved.systemUi or View.SYSTEM_UI_FLAG_FULLSCREEN or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or View.SYSTEM_UI_FLAG_LAYOUT_STABLE or
                View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
        }
    }
    @Suppress("DEPRECATION")
    private fun hideCustomView() {
        val saved = fullscreen ?: return
        fullscreen = null // clear before the foreign callback can reenter
        hidingFullscreen = true
        try {
            (saved.view.parent as? ViewGroup)?.removeView(saved.view)
            if (Build.VERSION.SDK_INT >= 30) {
                window.insetsController?.apply {
                    systemBarsBehavior = saved.barsBehavior
                    // Back can interrupt the shared hide animation. Restore
                    // both bars in one request when they started together.
                    val status = WindowInsets.Type.statusBars()
                    val navigation = WindowInsets.Type.navigationBars()
                    val visible = (if (saved.statusVisible) status else 0) or
                        (if (saved.navigationVisible) navigation else 0)
                    val hidden = (status or navigation) and visible.inv()
                    if (hidden != 0) hide(hidden)
                    if (visible != 0) show(visible)
                }
                contentFrame?.setWindowInsetsAnimationCallback(null)
            } else {
                window.setFlags(saved.flags,
                    WindowManager.LayoutParams.FLAG_FULLSCREEN or WindowManager.LayoutParams.FLAG_FORCE_NOT_FULLSCREEN)
                window.decorView.systemUiVisibility = saved.systemUi
            }
            contentFrame?.requestApplyInsets()
            saved.callback.onCustomViewHidden()
        } finally { hidingFullscreen = false }
    }
    private fun askAppPermission(done: (Boolean) -> Unit) {
        // Only alert requests check Chat activity. A muted category has no
        // bearing on a separate request to keep the connection open.
        if (host.notificationAppPermitted()) { done(true); return }
        if (Build.VERSION.SDK_INT < 33 || checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) {
            // App notifications were disabled in Android settings.
            // Runtime permission cannot re-enable it, and we never change it.
            done(false); return
        }
        if (permissionReply != null) { done(false); return }
        permissionReply = done
        try { requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), NOTIFICATIONS) }
        catch (e: Exception) { permissionReply = null; throw e }
    }
    private fun bridge(raw: String, proxy: JavaScriptReplyProxy) {
        if (raw.length > 800 * 1024) return
        val request = runCatching { JSONObject(raw) }.getOrNull() ?: return
        val type = request.optString("type")
        if (type !in setOf("clipboard:write", "drafts:ack") && raw.length > 72 * 1024) return
        val id = request.optString("id"); if (id.isEmpty() || id.length > 128) return
        fun reply(data: JSONObject = JSONObject(), error: String? = null) {
            runOnUiThread {
                if (!destroyed) proxy.postMessage(data.put("id", id).put("ok", error == null).apply { if (error != null) put("error", error) }.toString())
            }
        }
        try {
            val imageCopy = type.startsWith("clipboard:image:")
            val transfer = if (imageCopy) clipboardImages else exports
            when (type) {
                "app:status", "app:check", "app:update" -> {
                    require(request.keys().asSequence().all { it == "id" || it == "type" }) { "Update requests cannot select an installation source." }
                    val action = request.getString("type")
                    if (!BuildConfig.SELF_UPDATE) {
                        // A store install answers its status, so About explains where updates
                        // come from instead of showing a failed native request.
                        if (action == "app:status") reply(JSONObject().put("result", JSONObject().put("version", BuildConfig.UPDATE_VERSION)
                            .put("app_update_supported", false).put("problem", STORE_UPDATES).put("cli_path", "").put("cli_state", "custom")))
                        else reply(error = STORE_UPDATES)
                        return
                    }
                    if (action == "app:status") { reply(JSONObject().put("result", updater.status())); return }
                    if (!resumed) { reply(error = "Return to AgentNet and try again."); return }
                    // A second tap while a download runs says so, not "Invalid native request".
                    if (!updateBusy.compareAndSet(false, true)) { reply(error = "An update is already running. Wait for it to finish."); return }
                    updates.execute {
                        try {
                            if (action == "app:check") {
                                reply(JSONObject().put("result", updater.check())); updateBusy.set(false)
                            } else {
                                updater.begin()
                                val prepared = updater.prepare()
                                runOnUiThread {
                                    installPreparedUpdate(prepared) { result, error ->
                                        reply(JSONObject().apply { if (result != null) put("result", result) }, error)
                                    }
                                }
                            }
                        } catch (e: Exception) { updateBusy.set(false); reply(error = e.message ?: "Could not check the official release. Try again.") }
                    }
                }
                "qr:scan" -> {
                    require(resumed && scanReply == null)
                    if (!packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)) {
                        reply(error = "This device has no camera. Paste the invitation link instead.")
                        return
                    }
                    scanReply = { text, error ->
                        reply(JSONObject().apply { if (text == null) put("canceled", true) else put("text", text) }, error)
                    }
                    try {
                        val scan = ScanOptions().setDesiredBarcodeFormats(ScanOptions.QR_CODE)
                            .setPrompt("Scan an AgentNet invitation or device link")
                            .setBeepEnabled(false).setBarcodeImageEnabled(false).setOrientationLocked(false)
                            .createScanIntent(this)
                        startActivityForResult(scan, SCAN_QR)
                    } catch (_: Exception) {
                        val callback = scanReply; scanReply = null
                        callback?.invoke(null, "The camera scanner could not open. Paste the invitation link instead.")
                    }
                }
                "drafts:legacy" -> files.execute {
                    val drafts = org.json.JSONArray()
                    LegacyDrafts.recover(getSharedPreferences("drafts", MODE_PRIVATE).all).forEach { (key, value) ->
                        drafts.put(JSONObject().put("key", key).put("value", value))
                    }
                    reply(JSONObject().put("drafts", drafts))
                }
                "drafts:ack" -> files.execute {
                    try {
                        val key = request.getString("key"); val value = request.getString("value")
                        val preferences = getSharedPreferences("drafts", MODE_PRIVATE)
                        val matches = LegacyDrafts.acknowledged(key, value, preferences.all[key])
                        val removed = matches && preferences.edit().remove(key).commit()
                        reply(JSONObject().put("removed", removed))
                    } catch (_: Exception) { reply(error = "Invalid draft acknowledgement.") }
                }
                "clipboard:write" -> {
                    require(resumed)
                    val text = request.getString("text")
                    require(text.length <= 128 * 1024)
                    getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("AgentNet", text))
                    reply()
                }
                "open:step" -> { host.openStep(request.getString("step")); reply() }
                "connection:get" -> reply(connectionStatus(host))
                "connection:settings", "connection:app-settings" -> {
                    require(resumed && request.keys().asSequence().all { it == "id" || it == "type" })
                    val opened = runCatching {
                        if (type == "connection:app-settings") startActivity(connectionAppSettings(packageName))
                        else {
                            // A first visit can precede service start. Never replace a saved OS choice.
                            ensureConnectionChannel()
                            startActivity(connectionNotificationSettings(packageName))
                        }
                    }.isSuccess
                    reply(JSONObject().put("opened", opened))
                }
                "connection:set" -> {
                    require(resumed && request.get("enabled") is Boolean)
                    if (request.getBoolean("enabled")) {
                        try {
                            askAppPermission { granted ->
                                host.connection.enable(granted, ::launchConnection)
                                reply(connectionStatus(host))
                            }
                        } catch (_: Exception) { reply(error = "Could not check app notification permission. Try again.") }
                    } else {
                        host.connection.stop()
                        stopService(Intent(this, ConnectionService::class.java))
                        reply(connectionStatus(host))
                    }
                }
                "notifications:status" -> reply(host.notificationStatus())
                "notifications:settings" -> {
                    require(resumed && request.keys().asSequence().all { it == "id" || it == "type" })
                    host.prepareNotificationChannel()
                    startActivity(activityNotificationSettings(packageName))
                    reply(JSONObject().put("opened", true))
                }
                "notifications:request" -> askAppPermission { appGranted ->
                    try {
                        val granted = appGranted && host.notificationsPermitted()
                        if (granted) host.prepareNotificationChannel()
                        host.afterNotificationConsent(granted, ::launchConnection)
                        reply(host.notificationStatus())
                    } catch (_: Exception) { reply(error = "Could not check Android notification settings. Try again.") }
                }
                "export:start", "clipboard:image:start" -> {
                    require(!imageCopy || resumed)
                    files.execute {
                        try {
                            val number = request.get("size") as? Number ?: throw IllegalArgumentException()
                            val size = number.toLong(); require(number.toDouble() == size.toDouble())
                            val name = if (imageCopy) "image.png" else request.getString("name")
                            val mime = if (imageCopy) "image/png" else request.optString("mime")
                            reply(JSONObject().put("transfer", transfer.begin(name, mime, size)))
                        } catch (_: Exception) {
                            reply(error = if (imageCopy) "Cannot start copying this image." else "Cannot start this download. Check its size or finish the current download.")
                        }
                    }
                }
                "export:chunk", "clipboard:image:chunk" -> files.execute {
                    try {
                        val data = request.getString("data"); require(data.length <= 65536)
                        val bytes = Base64.decode(data, Base64.NO_WRAP)
                        reply(JSONObject().put("written", transfer.append(request.getString("transfer"), bytes)))
                    } catch (_: Exception) { reply(error = if (imageCopy) "The image chunk is invalid." else "The download chunk is invalid.") }
                }
                "export:cancel", "clipboard:image:cancel" -> files.execute {
                    try { transfer.cancel(request.getString("transfer")); reply() }
                    catch (_: Exception) { reply(error = if (imageCopy) "Unknown image copy." else "Unknown download.") }
                }
                "clipboard:image:finish" -> files.execute {
                    try {
                        val ready = clipboardImages.finish(request.getString("transfer"))
                        val png = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                        BitmapFactory.decodeFile(ready.file.path, png)
                        require(png.outMimeType == "image/png" && png.outWidth > 0 && png.outHeight > 0)
                        clipboardDirectory.mkdirs()
                        val image = File(clipboardDirectory, ready.file.nameWithoutExtension + ".png")
                        check(ready.file.renameTo(image))
                        runOnUiThread {
                            try {
                                check(resumed && !destroyed)
                                val uri = FileProvider.getUriForFile(this, "$packageName.clipboard", image)
                                getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newUri(contentResolver, "AgentNet image", uri))
                                // Keep the URI readable while it is on the clipboard.
                                runCatching { clipboardDirectory.listFiles()?.filter { it != image }?.forEach { it.delete() } }
                            } catch (_: Exception) {
                                image.delete()
                                reply(error = "Android could not copy this image.")
                                return@runOnUiThread
                            } finally {
                                clipboardImages.close()
                            }
                            reply()
                        }
                    } catch (_: Exception) { reply(error = "Android could not copy this image.") }
                }
                "export:finish" -> files.execute {
                    try {
                        val ready = exports.finish(request.getString("transfer"))
                        runOnUiThread {
                            if (destroyed) { return@runOnUiThread }
                            saving = ready; saveReply = { saved, error -> reply(JSONObject().put("saved", saved), error) }
                            try { startActivityForResult(Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(ready.mime).putExtra(Intent.EXTRA_TITLE, ready.name), SAVE_FILE) }
                            catch (_: Exception) { saving = null; saveReply = null; files.execute { exports.close() }; reply(error = "No document provider is available to save this file.") }
                        }
                    } catch (_: Exception) { reply(error = "Download incomplete. Try Download again.") }
                }
                else -> reply(error = "Unknown native operation.")
            }
        } catch (_: Exception) { reply(error = "Invalid native request.") }
    }
    /** Used only after the fixed-origin download passed checksum verification. */
    private fun installPreparedUpdate(prepared: NativeUpdater.Prepared, done: (JSONObject?, String?) -> Unit) {
        if (!BuildConfig.SELF_UPDATE || destroyed || !resumed) {
            prepared.file.delete(); updateBusy.set(false); done(null, "Return to AgentNet and try the update again."); return
        }
        updateBusy.set(true)
        fun install() {
            updates.execute {
                try {
                    updater.install(prepared)
                    done(JSONObject().put("state", "installer").put("message", "Confirm the update in Android’s package installer. Your messages and identity are kept."), null)
                } catch (e: Exception) {
                    prepared.file.delete(); done(null, e.message ?: "Android could not start the update. Try again.")
                } finally { updateBusy.set(false) }
            }
        }
        if (packageManager.canRequestPackageInstalls()) install()
        else {
            pendingUpdate = prepared
            updatePermissionReply = { granted, error ->
                pendingUpdate = null
                if (granted) install()
                else {
                    prepared.file.delete(); updateBusy.set(false)
                    done(null, error ?: "Installation permission was not granted. Your data was kept; you can try again.")
                }
            }
            try { startActivityForResult(Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:$packageName")), INSTALL_PERMISSION) }
            catch (_: Exception) {
                val callback = updatePermissionReply; updatePermissionReply = null
                callback?.invoke(false, "Android could not open installation permission settings.")
            }
        }
    }
    @Deprecated("Platform result callback supports minSdk26")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == INSTALL_PERMISSION) {
            val callback = updatePermissionReply; updatePermissionReply = null
            callback?.invoke(packageManager.canRequestPackageInstalls(), null)
            return
        }
        if (requestCode == SCAN_QR) {
            val callback = scanReply; scanReply = null
            if (resultCode != RESULT_OK) {
                val denied = data?.getBooleanExtra("MISSING_CAMERA_PERMISSION", false) == true
                callback?.invoke(null, if (denied) "Camera permission was declined. Paste the invitation link instead." else null)
            } else {
                try {
                    val text = ScanIntentResult.parseActivityResult(resultCode, data)?.contents
                        ?: throw IllegalArgumentException()
                    callback?.invoke(WebPolicy.scanText(text), null)
                } catch (_: Exception) { callback?.invoke(null, "This QR code could not be read. Paste the complete invitation link instead.") }
            }
            return
        }
        if (requestCode == PICK_FILES) {
            val uris = if (resultCode == RESULT_OK) data?.clipData?.let { c -> (0 until c.itemCount.coerceAtMost(100)).map { c.getItemAt(it).uri }.toTypedArray() } ?: data?.data?.let { arrayOf(it) } else null
            chosenFiles?.onReceiveValue(uris?.filter { it.scheme == "content" }?.toTypedArray()); chosenFiles = null
        }
        if (requestCode == SAVE_FILE) {
            val ready = saving; val callback = saveReply; saving = null; saveReply = null
            val uri = data?.data
            if (resultCode != RESULT_OK || ready == null || uri?.scheme != "content") {
                files.execute { exports.close(); runOnUiThread { callback?.invoke(false, null) } }; return
            }
            files.execute {
                var error: String? = null
                try { contentResolver.openOutputStream(uri, "wt")?.use { out -> ready.file.inputStream().use { it.copyTo(out) } } ?: throw IllegalStateException() }
                catch (_: Exception) { error = "Android could not save this download. Try another destination." }
                finally { exports.close() }
                runOnUiThread {
                    callback?.invoke(error == null, error)
                    // Android's picker chose the folder; opening the saved document is what Android allows.
                    if (error == null && !destroyed) AlertDialog.Builder(this).setMessage("Saved ${ready.name}.").setNegativeButton("Dismiss", null)
                        .setPositiveButton("Open") { _, _ ->
                            try { startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri, ready.mime).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)) }
                            catch (e: Exception) { AlertDialog.Builder(this).setMessage(if (e is android.content.ActivityNotFoundException) "No app on this device can open this file." else "Android could not open this file.").setPositiveButton("OK", null).show() }
                        }.show()
                }
            }
        }
    }
    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, results: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, results)
        if (requestCode == NOTIFICATIONS) { val callback = permissionReply; permissionReply = null; callback?.invoke(runCatching { host.notificationAppPermitted() }.getOrDefault(false)) }
    }
    companion object { private const val PICK_FILES = 10; private const val SAVE_FILE = 11; private const val NOTIFICATIONS = 12; private const val SCAN_QR = 13; private const val INSTALL_PERMISSION = 14
        private const val STORE_UPDATES = "This app updates through Google Play." }
}
