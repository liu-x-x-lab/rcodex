package com.liuwei.remote_vibecoding_mobile.overlay

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.SystemClock
import android.provider.Settings
import com.liuwei.remote_vibecoding_mobile.MainActivity
import com.liuwei.remote_vibecoding_mobile.background.BackgroundGuardService
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

internal class SessionOverlayActivityBridge(
    private val activity: MainActivity,
) {
    private val preferences = SessionOverlayPreferences(activity.applicationContext)
    private var channel: MethodChannel? = null
    private var pendingOpenRequest: Map<String, String>? = null

    fun configure(flutterEngine: FlutterEngine) {
        channel = MethodChannel(
            flutterEngine.dartExecutor.binaryMessenger,
            CHANNEL_NAME,
        ).also { methodChannel ->
            methodChannel.setMethodCallHandler { call, result ->
                when (call.method) {
                    "getStatus" -> result.success(status())
                    "requestEnable" -> result.success(requestEnable())
                    "enableIfPermitted" -> result.success(enableIfPermitted())
                    "disable" -> result.success(disable())
                    "consumePendingOpenRequest" -> {
                        val pending = pendingOpenRequest
                        pendingOpenRequest = null
                        result.success(pending)
                    }
                    else -> result.notImplemented()
                }
            }
        }
    }

    fun reconcilePermissionOnResume() {
        val permissionGranted = SessionOverlayController.hasOverlayPermission(activity)
        if (preferences.isPermissionRequestPending()) {
            preferences.setPermissionRequestPending(false)
            preferences.setEnabled(permissionGranted)
        } else if (preferences.isEnabled() && !permissionGranted) {
            preferences.setEnabled(false)
        }
        BackgroundGuardService.refreshRuntime(activity.applicationContext)
    }

    fun captureOpenRequest(source: Intent?, notifyFlutter: Boolean) {
        val namespaceId = source
            ?.getStringExtra(MainActivity.EXTRA_OPEN_NAMESPACE_ID)
            ?.trim()
            .orEmpty()
        val sessionId = source
            ?.getStringExtra(MainActivity.EXTRA_OPEN_SESSION_ID)
            ?.trim()
            .orEmpty()
        if (namespaceId.isEmpty() || sessionId.isEmpty()) {
            return
        }

        val targetKind = source
            ?.getStringExtra(MainActivity.EXTRA_OPEN_TARGET_KIND)
            ?.trim()
            ?.takeIf(String::isNotEmpty)
            ?: "session"
        val requestId = source?.getStringExtra(MainActivity.EXTRA_OPEN_REQUEST_ID)
            ?.trim()
            ?.takeIf(String::isNotEmpty)
            ?: SystemClock.elapsedRealtimeNanos().toString()
        val payload = linkedMapOf(
            "requestId" to requestId,
            "namespaceId" to namespaceId,
            "sessionId" to sessionId,
            "targetKind" to targetKind,
        )
        source?.getStringExtra(MainActivity.EXTRA_OPEN_RESULT_MARKER)
            ?.trim()
            ?.takeIf(String::isNotEmpty)
            ?.let { payload["resultMarker"] = it }
        pendingOpenRequest = payload
        source?.removeExtra(MainActivity.EXTRA_OPEN_NAMESPACE_ID)
        source?.removeExtra(MainActivity.EXTRA_OPEN_SESSION_ID)
        source?.removeExtra(MainActivity.EXTRA_OPEN_TARGET_KIND)
        source?.removeExtra(MainActivity.EXTRA_OPEN_RESULT_MARKER)
        source?.removeExtra(MainActivity.EXTRA_OPEN_REQUEST_ID)
        if (notifyFlutter) {
            dispatchPendingOpenRequest()
        }
    }

    private fun requestEnable(): Map<String, Any> {
        if (!SessionOverlayController.isSupported()) {
            preferences.setEnabled(false)
            return status()
        }
        if (SessionOverlayController.hasOverlayPermission(activity)) {
            preferences.setPermissionRequestPending(false)
            preferences.setEnabled(true)
            BackgroundGuardService.refreshRuntime(activity.applicationContext)
            return status()
        }

        preferences.setEnabled(false)
        preferences.setPermissionRequestPending(true)
        if (!openPermissionSettings()) {
            preferences.setPermissionRequestPending(false)
        }
        return status()
    }

    private fun enableIfPermitted(): Map<String, Any> {
        val granted = SessionOverlayController.hasOverlayPermission(activity)
        preferences.setPermissionRequestPending(false)
        preferences.setEnabled(granted)
        BackgroundGuardService.refreshRuntime(activity.applicationContext)
        return status()
    }

    private fun disable(): Map<String, Any> {
        preferences.setEnabled(false)
        BackgroundGuardService.refreshRuntime(activity.applicationContext)
        return status()
    }

    private fun status(): Map<String, Any> {
        val supported = SessionOverlayController.isSupported()
        val permissionGranted = supported &&
            SessionOverlayController.hasOverlayPermission(activity)
        val permissionPending = preferences.isPermissionRequestPending()
        if (!permissionPending && preferences.isEnabled() && !permissionGranted) {
            preferences.setEnabled(false)
        }
        val enabled = supported && permissionGranted && preferences.isEnabled()
        val running = enabled && BackgroundGuardService.isServiceRunning()
        val message = when {
            !supported -> "当前 Android 版本不支持系统会话悬浮。"
            permissionPending -> "请在系统设置中允许 rCodex 显示悬浮窗。"
            !permissionGranted -> "开启后可在其他应用上快速切换近期会话。"
            enabled && running -> "系统会话悬浮已开启。"
            enabled -> "系统会话悬浮已开启，离开 App 后显示。"
            else -> "未开启系统会话悬浮。"
        }
        return mapOf(
            "supported" to supported,
            "permissionGranted" to permissionGranted,
            "enabled" to enabled,
            "running" to running,
            "message" to message,
        )
    }

    private fun openPermissionSettings(): Boolean {
        val packageUri = Uri.parse("package:${activity.packageName}")
        return try {
            activity.startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, packageUri))
            true
        } catch (_: ActivityNotFoundException) {
            try {
                activity.startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION))
                true
            } catch (_: ActivityNotFoundException) {
                false
            }
        }
    }

    private fun dispatchPendingOpenRequest() {
        val payload = pendingOpenRequest ?: return
        val requestId = payload["requestId"] ?: return
        val methodChannel = channel ?: return
        methodChannel.invokeMethod("openSession", payload, object : MethodChannel.Result {
            override fun success(result: Any?) {
                if (result == true && pendingOpenRequest?.get("requestId") == requestId) {
                    pendingOpenRequest = null
                }
            }

            override fun error(errorCode: String, errorMessage: String?, errorDetails: Any?) = Unit

            override fun notImplemented() = Unit
        })
    }

    private companion object {
        const val CHANNEL_NAME = "rcodex/session_overlay"
    }
}
