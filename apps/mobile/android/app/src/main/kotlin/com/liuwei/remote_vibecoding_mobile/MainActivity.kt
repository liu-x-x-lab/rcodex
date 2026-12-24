package com.liuwei.remote_vibecoding_mobile

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ActivityNotFoundException
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.Settings
import androidx.core.content.FileProvider
import androidx.core.view.WindowCompat
import com.liuwei.remote_vibecoding_mobile.notifications.AndroidLiveActivityBridge
import com.liuwei.remote_vibecoding_mobile.background.BackgroundGuardService
import com.liuwei.remote_vibecoding_mobile.gallery.ImageAlbumPicker
import com.liuwei.remote_vibecoding_mobile.gallery.ImageGallerySaver
import com.liuwei.remote_vibecoding_mobile.files.SessionFileSaver
import com.liuwei.remote_vibecoding_mobile.notifications.XiaomiFocusNotifier
import com.liuwei.remote_vibecoding_mobile.overlay.SessionOverlayActivityBridge
import com.liuwei.remote_vibecoding_mobile.widget.RcodexWidgetProvider
import com.liuwei.remote_vibecoding_mobile.widget.WidgetSummaryClient
import com.liuwei.remote_vibecoding_mobile.widget.WidgetSummaryJsonParser
import com.liuwei.remote_vibecoding_mobile.widget.widgetNamespaceId
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import org.json.JSONObject
import java.io.File

class MainActivity : FlutterActivity() {
    private val soundChannelName = "rcodex/sound_cue"
    private val widgetChannelName = "rcodex/widget"
    private val backgroundGuardChannelName = "rcodex/background_guard"
    private val appUpdateChannelName = "rcodex/app_update"
    private val imageGalleryChannelName = "rcodex/image_gallery"
    private val androidQrToolsChannelName = "rcodex/android_qr_scanner_tools"
    private val appIconChannelName = "rcodex/app_icon"
    private val notificationChannelId = "rcodex_status_alerts"
    private val silentNotificationChannelId = "rcodex_status_cards"
    private val appUpdateNotificationId = 42135
    private val appUpdateInstallNotificationRequestCode = 42136
    private val appUpdateInstallFallbackRequestCode = 42137
    private val notificationPermissionRequestCode = 42130
    private var pendingPermissionResult: MethodChannel.Result? = null
    private var pendingInstallApkPath: String? = null
    private var awaitingInstallPermission: Boolean = false
    private var imageAlbumPicker: ImageAlbumPicker? = null
    private var imageGallerySaver: ImageGallerySaver? = null
    private var sessionFileSaver: SessionFileSaver? = null
    private lateinit var sessionOverlayBridge: SessionOverlayActivityBridge

    override fun onCreate(savedInstanceState: Bundle?) {
        // FlutterActivity 会在 super.onCreate() 内同步回调 configureFlutterEngine。
        sessionOverlayBridge = SessionOverlayActivityBridge(this)
        super.onCreate(savedInstanceState)
        enableTransparentSystemBars()
        sessionOverlayBridge.captureOpenRequest(intent, notifyFlutter = false)
        handleApkInstallIntent(intent)
    }

    private fun enableTransparentSystemBars() {
        // 开启窗口级 Edge-to-Edge 并关闭系统强制导航条遮罩，保证底部手势横条透明融合。
        WindowCompat.setDecorFitsSystemWindows(window, false)
        @Suppress("DEPRECATION")
        window.statusBarColor = Color.TRANSPARENT
        @Suppress("DEPRECATION")
        window.navigationBarColor = Color.TRANSPARENT
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            @Suppress("DEPRECATION")
            window.navigationBarDividerColor = Color.TRANSPARENT
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.isStatusBarContrastEnforced = false
            window.isNavigationBarContrastEnforced = false
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        sessionOverlayBridge.captureOpenRequest(intent, notifyFlutter = true)
        handleApkInstallIntent(intent)
    }

    override fun onResume() {
        super.onResume()
        sessionOverlayBridge.reconcilePermissionOnResume()
        resumePendingApkInstallIfAuthorized()
    }

    override fun onStart() {
        super.onStart()
        BackgroundGuardService.setAppInForeground(applicationContext, true)
    }

    override fun onStop() {
        BackgroundGuardService.setAppInForeground(applicationContext, false)
        super.onStop()
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        ensureNotificationChannel()
        imageAlbumPicker = ImageAlbumPicker(this)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "rcodex/network").setMethodCallHandler { call, result ->
            if (call.method != "cellular") result.notImplemented()
            else result.success(runCatching {
                val manager = getSystemService(android.net.ConnectivityManager::class.java)
                manager.getNetworkCapabilities(manager.activeNetwork)
                    ?.hasTransport(android.net.NetworkCapabilities.TRANSPORT_CELLULAR) == true
            }.getOrDefault(false))
        }
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "rcodex/media_picker").setMethodCallHandler(imageAlbumPicker)
        imageGallerySaver = ImageGallerySaver(this)
        sessionFileSaver = SessionFileSaver(this)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "rcodex/session_file").setMethodCallHandler { call, result ->
            when (call.method) {
                "saveFile" -> sessionFileSaver?.save(call, result)
                    ?: result.error("save_failed", "保存文件失败。", null)
                else -> result.notImplemented()
            }
        }

        // 统一由原生侧处理系统通知音和通知权限，避免 Flutter SystemSound 受 ROM 和媒体音量影响。
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, soundChannelName).setMethodCallHandler { call, result ->
            when (call.method) {
                "playCue" -> {
                    val cueType = call.argument<String>("type") ?: "approvalRequested"
                    playCue(cueType)
                    result.success(true)
                }
                "showCueNotification" -> {
                    val cueType = call.argument<String>("type") ?: "approvalRequested"
                    val title = call.argument<String>("title") ?: defaultNotificationTitle(cueType)
                    val body = call.argument<String>("body") ?: defaultNotificationBody(cueType)
                    val allowIsland = call.argument<Boolean>("island") == true
                    val islandType = call.argument<String>("islandType") ?: cueType
                    val notificationKey = call.argument<String>("notificationKey")
                    val shown = showCueNotification(cueType, title, body, allowIsland, islandType, notificationKey)
                    result.success(shown)
                }
                "cancelCueNotification" -> {
                    val cueType = call.argument<String>("type") ?: "approvalRequested"
                    val notificationKey = call.argument<String>("notificationKey")
                    cancelCueNotification(cueType, notificationKey)
                    result.success(true)
                }
                "ensureNotificationPermission" -> requestNotificationPermission(result)
                "getNotificationPermissionStatus" -> result.success(notificationPermissionStatus())
                "getXiaomiFocusDiagnostics" -> result.success(XiaomiFocusNotifier.diagnostics(this))
                else -> result.notImplemented()
            }
        }

        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, widgetChannelName).setMethodCallHandler { call, result ->
            when (call.method) {
                "refreshWidgets" -> {
                    RcodexWidgetProvider.requestRefresh(applicationContext)
                    result.success(true)
                }
                "publishSummarySnapshot" -> {
                    val rawJson = call.argument<String>("rawJson")
                    val namespaceId = call.argument<String>("namespaceId")
                    result.success(publishWidgetSummarySnapshot(rawJson, namespaceId))
                }
                else -> result.notImplemented()
            }
        }

        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, backgroundGuardChannelName).setMethodCallHandler { call, result ->
            when (call.method) {
                "getStatus" -> result.success(BackgroundGuardService.status(applicationContext))
                "start" -> {
                    BackgroundGuardService.start(applicationContext)
                    result.success(BackgroundGuardService.status(applicationContext))
                }
                "stop" -> {
                    BackgroundGuardService.stop(applicationContext)
                    result.success(BackgroundGuardService.status(applicationContext))
                }
                else -> result.notImplemented()
            }
        }

        AndroidLiveActivityBridge(this).configure(flutterEngine)
        sessionOverlayBridge.configure(flutterEngine)

        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, appUpdateChannelName).setMethodCallHandler { call, result ->
            when (call.method) {
                "getApkCacheDirectory" -> result.success(apkCacheDirectory().absolutePath)
                "canRequestPackageInstalls" -> result.success(canRequestPackageInstalls())
                "openInstallPermissionSettings" -> {
                    val apkPath = call.argument<String>("apkPath")
                    openInstallPermissionSettings(apkPath)
                    result.success(true)
                }
                "installApk" -> {
                    val path = call.argument<String>("path")
                    installApk(path, result)
                }
                "showUpdateDownloadProgress" -> {
                    val percent = call.argument<Int>("progressPercent") ?: -1
                    val title = call.argument<String>("title") ?: "rCodex"
                    val body = call.argument<String>("body") ?: ""
                    result.success(showUpdateDownloadProgress(percent, title, body))
                }
                "showUpdateDownloadComplete" -> {
                    val title = call.argument<String>("title") ?: "rCodex"
                    val body = call.argument<String>("body") ?: ""
                    val apkPath = call.argument<String>("apkPath")
                    result.success(showUpdateDownloadComplete(title, body, apkPath))
                }
                "cancelUpdateDownloadNotification" -> {
                    cancelUpdateDownloadNotification()
                    result.success(true)
                }
                else -> result.notImplemented()
            }
        }

        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, imageGalleryChannelName).setMethodCallHandler { call, result ->
            when (call.method) {
                "getAppFilesDirectory" -> result.success(filesDir.absolutePath)
                "getSaveCacheDirectory" -> imageGallerySaver?.getSaveCacheDirectory(result)
                    ?: result.error("cache_directory_unavailable", "Image gallery saver is unavailable.", null)
                "saveImage" -> imageGallerySaver?.save(call, result)
                    ?: result.error("save_failed", "Image gallery saver is unavailable.", null)
                "shareImage" -> imageGallerySaver?.share(call, result)
                    ?: result.error("share_failed", "Image gallery saver is unavailable.", null)
                else -> result.notImplemented()
            }
        }

        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, androidQrToolsChannelName).setMethodCallHandler { call, result ->
            when (call.method) {
                "getCameraPermissionStatus" -> {
                    val granted = Build.VERSION.SDK_INT < Build.VERSION_CODES.M ||
                        checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
                    result.success(if (granted) "authorized" else "denied")
                }
                "openAppSettings" -> {
                    val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                        data = Uri.parse("package:$packageName")
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                    try {
                        startActivity(intent)
                        result.success(true)
                    } catch (_: Exception) {
                        result.success(false)
                    }
                }
                else -> result.notImplemented()
            }
        }

        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, appIconChannelName).setMethodCallHandler { call, result ->
            when (call.method) {
                "setIcon" -> {
                    val suffix = call.argument<String>("androidAliasSuffix") ?: "Default"
                    val switched = switchLauncherIconAlias(suffix)
                    if (switched) {
                        result.success(true)
                    } else {
                        result.error("invalid_icon_preset", "未知的应用图标预设：$suffix", null)
                    }
                }
                else -> result.notImplemented()
            }
        }
    }

    private fun switchLauncherIconAlias(targetSuffix: String): Boolean {
        val suffixes = listOf(
            "Default",
            "VermilionDark",
            "CobaltLight",
            "EmeraldDark",
            "IrisDark",
            "TerracottaSolid"
        )
        if (!suffixes.contains(targetSuffix)) return false

        val pm = applicationContext.packageManager
        val pkgName = applicationContext.packageName
        val baseNamespace = MainActivity::class.java.`package`?.name
            ?: "com.liuwei.remote_vibecoding_mobile"

        // 先启用目标 alias，再禁用其余 alias，避免切换瞬间桌面找不到可用入口。
        val targetComponent = ComponentName(pkgName, "$baseNamespace.MainActivity$targetSuffix")
        if (pm.getComponentEnabledSetting(targetComponent) != PackageManager.COMPONENT_ENABLED_STATE_ENABLED) {
            pm.setComponentEnabledSetting(
                targetComponent,
                PackageManager.COMPONENT_ENABLED_STATE_ENABLED,
                PackageManager.DONT_KILL_APP
            )
        }
        for (suffix in suffixes) {
            if (suffix == targetSuffix) continue
            val other = ComponentName(pkgName, "$baseNamespace.MainActivity$suffix")
            if (pm.getComponentEnabledSetting(other) != PackageManager.COMPONENT_ENABLED_STATE_DISABLED) {
                pm.setComponentEnabledSetting(
                    other,
                    PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
                    PackageManager.DONT_KILL_APP
                )
            }
        }
        return true
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        imageAlbumPicker?.onActivityResult(requestCode, resultCode, data)
        sessionFileSaver?.onActivityResult(requestCode, resultCode, data)
    }

    override fun onDestroy() {
        imageAlbumPicker?.dispose()
        sessionFileSaver?.dispose()
        super.onDestroy()
    }

    private fun apkCacheDirectory(): File {
        val directory = File(cacheDir, "updates")
        if (!directory.exists()) {
            directory.mkdirs()
        }
        return directory
    }

    private fun canRequestPackageInstalls(): Boolean {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.O ||
            packageManager.canRequestPackageInstalls()
    }

    private fun openInstallPermissionSettings(apkPath: String? = null) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return

        validateInstallableApk(apkPath)?.let { validated ->
            pendingInstallApkPath = validated.absolutePath
            awaitingInstallPermission = true
        }
        val intent = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES).apply {
            data = Uri.parse("package:$packageName")
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        startActivity(intent)
    }

    private fun validateInstallableApk(path: String?): File? {
        val trimmed = path?.trim().orEmpty()
        if (trimmed.isEmpty() || !trimmed.endsWith(".apk", ignoreCase = true)) {
            return null
        }
        val apkFile = File(trimmed)
        if (!apkFile.exists() || !apkFile.isFile) {
            return null
        }
        val shareable = try {
            isShareableAppFile(apkFile)
        } catch (_: Exception) {
            false
        }
        return if (shareable) apkFile else null
    }

    private fun buildInstallApkIntent(apkFile: File): Intent {
        val apkUri = FileProvider.getUriForFile(
            this,
            "$packageName.fileprovider",
            apkFile,
        )
        return Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(apkUri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
    }

    private fun handleApkInstallIntent(intent: Intent?) {
        val apkPath = intent?.getStringExtra(EXTRA_INSTALL_APK_PATH) ?: return
        intent.removeExtra(EXTRA_INSTALL_APK_PATH)
        val apkFile = validateInstallableApk(apkPath) ?: return
        if (!canRequestPackageInstalls()) {
            openInstallPermissionSettings(apkFile.absolutePath)
            return
        }
        try {
            startActivity(buildInstallApkIntent(apkFile))
        } catch (_: Exception) {
        }
    }

    private fun resumePendingApkInstallIfAuthorized() {
        if (!awaitingInstallPermission) return
        val pendingPath = pendingInstallApkPath
        val canInstall = canRequestPackageInstalls()
        awaitingInstallPermission = false
        pendingInstallApkPath = null
        if (!canInstall) return
        val apkFile = validateInstallableApk(pendingPath) ?: return
        try {
            startActivity(buildInstallApkIntent(apkFile))
        } catch (_: Exception) {
        }
    }

    private fun installApk(path: String?, result: MethodChannel.Result) {
        if (!canRequestPackageInstalls()) {
            validateInstallableApk(path)?.let { validated ->
                pendingInstallApkPath = validated.absolutePath
                awaitingInstallPermission = true
            }
            result.error(
                "install_permission_required",
                "Install permission is required.",
                null,
            )
            return
        }

        if (path.isNullOrBlank()) {
            result.error("apk_path_missing", "APK path is missing.", null)
            return
        }

        val apkFile = File(path.trim())
        if (!apkFile.exists() || !apkFile.isFile) {
            result.error("apk_not_found", "APK file was not found.", null)
            return
        }

        val shareable = try {
            isShareableAppFile(apkFile)
        } catch (_: Exception) {
            false
        }
        if (!shareable || !apkFile.name.endsWith(".apk", ignoreCase = true)) {
            result.error("apk_path_forbidden", "APK file is outside app storage.", null)
            return
        }

        try {
            startActivity(buildInstallApkIntent(apkFile))
            result.success(true)
        } catch (error: ActivityNotFoundException) {
            result.error("installer_not_found", "No installer can open this APK.", null)
        } catch (error: Exception) {
            result.error("install_failed", error.message ?: "Failed to open installer.", null)
        }
    }

    private fun showUpdateDownloadProgress(progressPercent: Int, title: String, body: String): Boolean {
        if (!hasNotificationPermission()) {
            return false
        }
        val intent = openAppIntent(this)
        val pendingIntent = PendingIntent.getActivity(
            this,
            appUpdateNotificationId,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or immutablePendingIntentFlag(),
        )
        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            ensureSilentNotificationChannel()
            Notification.Builder(this, silentNotificationChannelId)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this)
                .setPriority(Notification.PRIORITY_LOW)
        }
            .setSmallIcon(R.drawable.ic_stat_rcodex)
            .setColor(Color.rgb(37, 99, 235))
            .setContentTitle(title)
            .setContentText(body)
            .setContentIntent(pendingIntent)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setProgress(100, progressPercent.coerceIn(0, 100), progressPercent < 0)

        @Suppress("DEPRECATION")
        builder.setSound(null)
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        manager.notify(appUpdateNotificationId, builder.build())
        return true
    }

    private fun buildDownloadCompletePendingIntent(apkPath: String?): PendingIntent {
        val apkFile = validateInstallableApk(apkPath)
        if (apkFile != null && canRequestPackageInstalls()) {
            val installIntent = buildInstallApkIntent(apkFile)
            if (installIntent.resolveActivity(packageManager) != null) {
                return PendingIntent.getActivity(
                    this,
                    appUpdateInstallNotificationRequestCode,
                    installIntent,
                    PendingIntent.FLAG_CANCEL_CURRENT or immutablePendingIntentFlag(),
                )
            }
        }

        val fallbackIntent = openAppIntent(this).apply {
            if (apkFile != null) {
                putExtra(EXTRA_INSTALL_APK_PATH, apkFile.absolutePath)
            }
        }
        val requestCode = if (apkFile != null) {
            appUpdateInstallFallbackRequestCode
        } else {
            appUpdateNotificationId
        }
        return PendingIntent.getActivity(
            this,
            requestCode,
            fallbackIntent,
            PendingIntent.FLAG_CANCEL_CURRENT or immutablePendingIntentFlag(),
        )
    }

    private fun showUpdateDownloadComplete(title: String, body: String, apkPath: String?): Boolean {
        if (!hasNotificationPermission()) {
            return false
        }
        val pendingIntent = buildDownloadCompletePendingIntent(apkPath)
        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            ensureSilentNotificationChannel()
            Notification.Builder(this, silentNotificationChannelId)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this)
                .setPriority(Notification.PRIORITY_DEFAULT)
        }
            .setSmallIcon(R.drawable.ic_stat_rcodex)
            .setColor(Color.rgb(37, 99, 235))
            .setContentTitle(title)
            .setContentText(body)
            .setContentIntent(pendingIntent)
            .setAutoCancel(true)
            .setProgress(0, 0, false)

        @Suppress("DEPRECATION")
        builder.setSound(null)
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        manager.notify(appUpdateNotificationId, builder.build())
        return true
    }

    private fun cancelUpdateDownloadNotification() {
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        manager.cancel(appUpdateNotificationId)
    }

    private fun isShareableAppFile(file: File): Boolean {
        val canonicalFile = file.canonicalFile
        val allowedRoots = listOfNotNull(cacheDir, externalCacheDir, filesDir).map { it.canonicalFile }
        return allowedRoots.any { root ->
            canonicalFile.path == root.path || canonicalFile.path.startsWith(root.path + File.separator)
        }
    }

    private fun playCue(cueType: String) {
        val ringtone = RingtoneManager.getRingtone(applicationContext, defaultNotificationSoundUri())
        if (ringtone != null) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                ringtone.audioAttributes = AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build()
            }
            ringtone.play()
        }
        vibrateForCue(cueType)
    }

    private fun vibrateForCue(cueType: String) {
        val vibrator = defaultVibrator() ?: return
        if (!vibrator.hasVibrator()) return

        val pattern = vibrationPattern(cueType)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            vibrator.vibrate(VibrationEffect.createWaveform(pattern, -1))
            return
        }

        @Suppress("DEPRECATION")
        vibrator.vibrate(pattern, -1)
    }

    private fun vibrationPattern(cueType: String): LongArray {
        return when (cueType) {
            "sessionCompleted" -> longArrayOf(0, 120)
            "sessionFailed" -> longArrayOf(0, 140, 90, 180)
            else -> longArrayOf(0, 110, 70, 130)
        }
    }

    private fun defaultVibrator(): Vibrator? {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            getSystemService(VibratorManager::class.java)?.defaultVibrator
        } else {
            @Suppress("DEPRECATION")
            getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
        }
    }

    private fun showCueNotification(
        cueType: String,
        title: String,
        body: String,
        allowIsland: Boolean,
        islandType: String,
        notificationKey: String?,
    ): Boolean {
        ensureNotificationChannel()
        // 试听能响说明系统 Ringtone 通道可靠；事件提醒也先主动播放一次，
        // 不再完全依赖通知渠道声音，避免国产 ROM、同 ID 通知覆盖或渠道静音导致完成事件无声。
        playCue(cueType)
        if (!hasNotificationPermission()) {
            return false
        }

        val intent = openAppIntent(this)
        val pendingIntent = PendingIntent.getActivity(
            this,
            0,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or immutablePendingIntentFlag(),
        )

        val notificationId = notificationId(cueType, notificationKey)
        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            ensureSilentNotificationChannel()
            Notification.Builder(this, silentNotificationChannelId)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this)
                .setPriority(Notification.PRIORITY_HIGH)
        }
            .setSmallIcon(R.drawable.ic_stat_rcodex)
            .setColor(Color.rgb(37, 99, 235))
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(Notification.BigTextStyle().bigText(body))
            .setContentIntent(pendingIntent)
            .setAutoCancel(true)
            .setShowWhen(true)

        @Suppress("DEPRECATION")
        builder.setSound(null)

        val notification = builder.build().let {
            if (allowIsland) {
                XiaomiFocusNotifier.decorate(
                    this,
                    it,
                    islandType,
                    title,
                    body,
                    notificationKey,
                )
            } else {
                it
            }
        }
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        manager.notify(notificationId, notification)
        if (cueType == "approvalRequested" && !notificationKey.isNullOrBlank()) {
            registerPendingNotificationId(notificationId)
        }
        return true
    }

    private fun cancelCueNotification(cueType: String, notificationKey: String?) {
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val notificationId = notificationId(cueType, notificationKey)
        manager.cancel(notificationId)
        unregisterPendingNotificationId(notificationId)
        if (cueType == "approvalRequested" && !notificationKey.isNullOrBlank()) {
            // 兼容升级前使用的固定待授权通知 ID，首次对账即可清掉历史残留。
            manager.cancel(LEGACY_PENDING_NOTIFICATION_ID)
        }
    }

    private fun notificationId(cueType: String, notificationKey: String?): Int {
        return when (cueType) {
            "sessionCompleted" -> 42132
            "sessionFailed" -> 42133
            else -> notificationKey?.let {
                PENDING_NOTIFICATION_ID_BASE + (it.hashCode() and 0x3FFF)
            } ?: LEGACY_PENDING_NOTIFICATION_ID
        }
    }

    private fun registerPendingNotificationId(notificationId: Int) {
        val preferences = getSharedPreferences(PENDING_NOTIFICATION_PREFS, Context.MODE_PRIVATE)
        val ids = preferences.getStringSet(PENDING_NOTIFICATION_IDS_KEY, emptySet())
            .orEmpty()
            .toMutableSet()
        ids.add(notificationId.toString())
        preferences.edit().putStringSet(PENDING_NOTIFICATION_IDS_KEY, ids).apply()
    }

    private fun unregisterPendingNotificationId(notificationId: Int) {
        val preferences = getSharedPreferences(PENDING_NOTIFICATION_PREFS, Context.MODE_PRIVATE)
        val ids = preferences.getStringSet(PENDING_NOTIFICATION_IDS_KEY, emptySet())
            .orEmpty()
            .toMutableSet()
        if (!ids.remove(notificationId.toString())) {
            return
        }
        preferences.edit().putStringSet(PENDING_NOTIFICATION_IDS_KEY, ids).apply()
    }

    private fun requestNotificationPermission(result: MethodChannel.Result) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || hasNotificationPermission()) {
            result.success(notificationPermissionStatus())
            return
        }

        pendingPermissionResult?.success(notificationPermissionStatus())
        pendingPermissionResult = result
        requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), notificationPermissionRequestCode)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (imageAlbumPicker?.permissionResult(requestCode, grantResults) == true) return
        if (imageGallerySaver?.onRequestPermissionsResult(requestCode, grantResults) == true) {
            return
        }
        if (requestCode == notificationPermissionRequestCode) {
            pendingPermissionResult?.success(notificationPermissionStatus())
            pendingPermissionResult = null
        }
    }

    private fun notificationPermissionStatus(): Map<String, Any> {
        return mapOf(
            "required" to (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU),
            "granted" to hasNotificationPermission(),
        )
    }

    private fun hasNotificationPermission(): Boolean {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
    }

    private fun ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return

        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (manager.getNotificationChannel(notificationChannelId) != null) return

        val channel = NotificationChannel(
            notificationChannelId,
            "rCodex 状态提醒",
            NotificationManager.IMPORTANCE_HIGH,
        ).apply {
            description = "授权申请、任务完成和失败时使用系统通知音提醒"
            setSound(
                defaultNotificationSoundUri(),
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build(),
            )
            enableVibration(true)
        }
        manager.createNotificationChannel(channel)
    }

    private fun ensureSilentNotificationChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return

        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (manager.getNotificationChannel(silentNotificationChannelId) != null) return

        val channel = NotificationChannel(
            silentNotificationChannelId,
            "rCodex 状态卡片",
            NotificationManager.IMPORTANCE_HIGH,
        ).apply {
            description = "展示授权申请、任务完成和失败状态；声音由系统通知音主动播放"
            setSound(null, null)
            enableVibration(false)
        }
        manager.createNotificationChannel(channel)
    }

    private fun defaultNotificationSoundUri() =
        RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)

    private fun immutablePendingIntentFlag(): Int {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0
    }

    private fun defaultNotificationTitle(cueType: String): String {
        return when (cueType) {
            "sessionCompleted" -> "rCodex 已完成"
            "sessionFailed" -> "rCodex 执行失败"
            else -> "rCodex 需要授权"
        }
    }

    private fun defaultNotificationBody(cueType: String): String {
        return when (cueType) {
            "sessionCompleted" -> "当前会话已经处理完成"
            "sessionFailed" -> "当前会话执行失败，请打开 App 查看"
            else -> "有新的授权请求等待处理"
        }
    }

    private fun publishWidgetSummarySnapshot(
        rawJson: String?,
        expectedNamespaceId: String?,
    ): Boolean {
        if (rawJson.isNullOrBlank()) return false
        val appContext = applicationContext
        val client = WidgetSummaryClient(appContext)
        val config = client.loadAuthConfig() ?: return false
        val expectedNs = expectedNamespaceId?.trim().orEmpty()
        if (expectedNs.isNotEmpty() && expectedNs != widgetNamespaceId(config)) {
            return false
        }
        val summary = runCatching {
            WidgetSummaryJsonParser.parse(JSONObject(rawJson))
        }.getOrNull() ?: return false

        client.persistCachedSummary(config, rawJson)
        RcodexWidgetProvider.renderCached(appContext)
        BackgroundGuardService.applyExternalSummary(appContext, config, summary)
        return true
    }

    companion object {
        private const val LEGACY_PENDING_NOTIFICATION_ID = 42131
        private const val PENDING_NOTIFICATION_ID_BASE = 44000
        private const val PENDING_NOTIFICATION_PREFS = "rcodex_pending_notifications"
        private const val PENDING_NOTIFICATION_IDS_KEY = "notification_ids"
        const val EXTRA_OPEN_NAMESPACE_ID = "rcodex.open_namespace_id"
        const val EXTRA_OPEN_SESSION_ID = "rcodex.open_session_id"
        const val EXTRA_OPEN_TARGET_KIND = "rcodex.open_target_kind"
        const val EXTRA_OPEN_RESULT_MARKER = "rcodex.open_result_marker"
        const val EXTRA_OPEN_REQUEST_ID = "rcodex.open_request_id"
        const val EXTRA_INSTALL_APK_PATH = "rcodex.install_apk_path"

        fun openAppIntent(context: Context): Intent {
            // 桌面图标经 activity-alias 启动，复用当前启用的别名组件并配合 singleTask，
            // 避免超级岛/通知/小组件因组件名不一致新建 MainActivity 而清空内存缓存。
            val component = context.packageManager
                .getLaunchIntentForPackage(context.packageName)
                ?.component
                ?: ComponentName(context, MainActivity::class.java)
            return Intent().apply {
                setComponent(component)
                // 通知和小组件本身已经由系统通过 PendingIntent 启动 Activity，
                // 这里不加 NEW_TASK，避免后台入口在最近任务里创建第二个 rCodex。
                flags = Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
            }
        }

        fun dismissAllPendingActionNotifications(context: Context) {
            val appContext = context.applicationContext
            val manager = appContext
                .getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val preferences = appContext.getSharedPreferences(
                PENDING_NOTIFICATION_PREFS,
                Context.MODE_PRIVATE,
            )
            preferences.getStringSet(PENDING_NOTIFICATION_IDS_KEY, emptySet())
                .orEmpty()
                .mapNotNull(String::toIntOrNull)
                .forEach(manager::cancel)
            manager.cancel(LEGACY_PENDING_NOTIFICATION_ID)
            preferences.edit().remove(PENDING_NOTIFICATION_IDS_KEY).apply()
        }

        fun openSessionIntent(
            context: Context,
            namespaceId: String,
            sessionId: String,
            resultMarker: String?,
        ): Intent {
            return openAppIntent(context).apply {
                putExtra(EXTRA_OPEN_REQUEST_ID, SystemClock.elapsedRealtimeNanos().toString())
                putExtra(EXTRA_OPEN_NAMESPACE_ID, namespaceId)
                putExtra(EXTRA_OPEN_SESSION_ID, sessionId)
                putExtra(EXTRA_OPEN_TARGET_KIND, "session")
                resultMarker?.takeIf(String::isNotBlank)?.let {
                    putExtra(EXTRA_OPEN_RESULT_MARKER, it)
                }
            }
        }

        fun openTargetIntent(
            context: Context,
            namespaceId: String,
            targetKind: String,
            targetId: String,
            resultMarker: String? = null,
        ): Intent {
            return openAppIntent(context).apply {
                putExtra(EXTRA_OPEN_REQUEST_ID, SystemClock.elapsedRealtimeNanos().toString())
                putExtra(EXTRA_OPEN_NAMESPACE_ID, namespaceId)
                putExtra(EXTRA_OPEN_SESSION_ID, targetId)
                putExtra(EXTRA_OPEN_TARGET_KIND, targetKind)
                resultMarker?.takeIf(String::isNotBlank)?.let {
                    putExtra(EXTRA_OPEN_RESULT_MARKER, it)
                }
            }
        }
    }
}
