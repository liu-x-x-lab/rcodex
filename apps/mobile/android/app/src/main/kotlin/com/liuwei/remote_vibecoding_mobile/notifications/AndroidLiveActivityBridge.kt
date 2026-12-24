package com.liuwei.remote_vibecoding_mobile.notifications

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel
import com.liuwei.remote_vibecoding_mobile.notifications.AndroidLiveActivityPolicy as Policy

internal class AndroidLiveActivityBridge(private val activity: Activity) {
    private val notifications = AndroidLiveNotification(activity.applicationContext)

    fun configure(engine: FlutterEngine) {
        MethodChannel(engine.dartExecutor.binaryMessenger, "rcodex/live_activity")
            .setMethodCallHandler { call, result ->
                try {
                    when (call.method) {
                        "isSupportedAndEnabled" -> result.success(mapOf(
                            "supported" to true,
                            "enabled" to notifications.enabled(),
                            "supportsPushToStart" to false,
                            "backend" to Policy.backend(Build.VERSION.SDK_INT),
                            "vendor" to Policy.vendor(Build.BRAND, Build.MANUFACTURER),
                            "canPostPromoted" to notifications.canPromote(),
                        ))
                        "startOrUpdateActivity", "endActivity" -> {
                            AndroidLiveActivityManager.fromFlutter(activity, parse(call))
                            result.success(null)
                        }
                        "endAllActivities" -> {
                            AndroidLiveActivityManager.endAll(activity)
                            result.success(null)
                        }
                        "openSettings" -> {
                            openSettings()
                            result.success(null)
                        }
                        "observeActivities", "observePushToStartToken" -> result.success(null)
                        else -> result.notImplemented()
                    }
                } catch (_: RuntimeException) {
                    result.error("live_activity_unavailable", "实时进度暂不可用", null)
                }
            }
    }

    private fun parse(call: MethodCall): LiveUpdate {
        fun text(key: String) = call.argument<String>(key).orEmpty()
        return LiveUpdate(
            target = LiveTarget(text("namespaceId"), text("targetType"), text("targetId")),
            status = if (call.method == "endActivity") "idle" else text("status"),
            title = text("title"), phase = text("phaseLabel"), step = text("stepText"),
            progress = call.argument<Number>("progress")?.toInt(),
            startedAt = call.argument<Number>("startedAtEpochSec")?.toLong(),
            spaceName = text("spaceName"),
            activeWorkers = call.argument<Number>("activeWorkers")?.toInt() ?: 0,
            hidden = call.argument<Boolean>("hideDetails") ?: true,
        )
    }

    private fun openSettings() {
        val pkg = activity.packageName
        val intents = buildList {
            if (Build.VERSION.SDK_INT >= 36 && notifications.enabled()) {
                add(Intent(Settings.ACTION_APP_NOTIFICATION_PROMOTION_SETTINGS)
                    .putExtra(Settings.EXTRA_APP_PACKAGE, pkg))
            }
            if (Build.VERSION.SDK_INT >= 26) {
                add(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, pkg))
            }
            add(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$pkg")))
        }
        for (intent in intents) {
            if (runCatching { activity.startActivity(intent) }.isSuccess) return
        }
        error("Notification settings unavailable")
    }
}
