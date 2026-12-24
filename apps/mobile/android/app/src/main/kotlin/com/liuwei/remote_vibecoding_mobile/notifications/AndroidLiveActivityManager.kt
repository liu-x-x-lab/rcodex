package com.liuwei.remote_vibecoding_mobile.notifications

import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import com.liuwei.remote_vibecoding_mobile.notifications.AndroidLiveActivityPolicy as Policy
import com.liuwei.remote_vibecoding_mobile.widget.WidgetSummary

// Flutter 与后台守候共用一个实例。只持有应用上下文，不持有 Activity。
internal object AndroidLiveActivityManager {
    private val handler = Handler(Looper.getMainLooper())
    private val active = linkedMapOf<LiveTarget, LiveUpdate>()
    private val published = mutableMapOf<LiveTarget, Long>()
    private val pending = linkedMapOf<LiveTarget, Runnable>()
    private val foreground = linkedMapOf<LiveTarget, Long>()
    private var initialized = false

    @Synchronized
    fun fromFlutter(context: Context, update: LiveUpdate) {
        if (!update.target.valid) return
        val target = update.target
        foreground.remove(target)
        foreground[target] = SystemClock.elapsedRealtime()
        if (foreground.size > 8) foreground.remove(foreground.keys.first())
        applyUpdate(context.applicationContext, update)
    }

    @Synchronized
    fun syncFromBackgroundSnapshot(context: Context, namespace: String, summary: WidgetSummary) {
        val prefs = context.getSharedPreferences("FlutterSharedPreferences", Context.MODE_PRIVATE)
        if (!prefs.getBoolean("flutter.live_activity_enabled", true)) return
        // 切换空间时，旧请求可能比新空间的首帧更晚返回。
        val current = prefs.getString("flutter.active_gateway_namespace_id_v1", null)
        if (!current.isNullOrBlank() && current != namespace) return
        val hidden = prefs.getBoolean("flutter.push_detail_private", false)
        val now = SystemClock.elapsedRealtime()
        Policy.backgroundUpdates(namespace, summary, hidden, active, foreground, now)
            .forEach { applyUpdate(context.applicationContext, it) }
    }

    private fun applyUpdate(context: Context, update: LiveUpdate) {
        val notifications = AndroidLiveNotification(context)
        // 主线程延迟帧与后台轮询都需要复核最新偏好，避免关闭/脱敏后恢复旧正文。
        val prefs = context.getSharedPreferences("FlutterSharedPreferences", Context.MODE_PRIVATE)
        if (!prefs.getBoolean("flutter.live_activity_enabled", true)) return
        if (!update.hidden && prefs.getBoolean("flutter.push_detail_private", false)) return
        if (!initialized) {
            // 进程重建时清理无法再追踪的旧常驻卡片，终态仍由系统超时。
            notifications.clear(ongoingOnly = true)
            initialized = true
        }
        val target = update.target
        // 重复终态不能取消 Android 7 已排定的超时回收。
        if (!Policy.acceptUpdate(active.keys, update)) return
        pending.remove(target)?.let(handler::removeCallbacks)
        if (update.status == "idle") {
            remove(notifications, target)
            return
        }
        val previous = active[target]
        val delay = Policy.delayMillis(previous, update, SystemClock.elapsedRealtime() - (published[target] ?: 0))
        if (delay > 0) {
            // 同状态仅保留最后一帧；状态变化、关闭和隐私切换会撤销旧帧。
            val task = object : Runnable {
                override fun run() = synchronized(this@AndroidLiveActivityManager) {
                    if (pending[target] === this) runCatching { applyUpdate(context, update) }
                    Unit
                }
            }
            pending[target] = task
            handler.postDelayed(task, delay)
            return
        }
        val keep = Policy.select(active.values.toList(), update).map { it.target }
        if (!update.terminal && target !in keep) return
        if (!notifications.enabled()) return
        active.keys.toList().filter { it != target && it !in keep }.forEach { remove(notifications, it) }
        notifications.post(update)
        if (update.terminal) {
            active.remove(target)
            published.remove(target)
            // Android 7 没有系统通知超时，进程存活时用主线程延时清理。
            if (Build.VERSION.SDK_INT < 26) {
                if (pending.size >= 8) {
                    pending.keys.firstOrNull { it !in active }?.let { remove(notifications, it) }
                }
                val expiry = object : Runnable {
                    override fun run() = synchronized(this@AndroidLiveActivityManager) {
                        if (pending[target] === this) remove(notifications, target)
                    }
                }
                pending[target] = expiry
                handler.postDelayed(expiry, Policy.TIMEOUT)
            }
        } else {
            active[target] = update
            published[target] = SystemClock.elapsedRealtime()
        }
    }

    private fun remove(notifications: AndroidLiveNotification, target: LiveTarget) {
        pending.remove(target)?.let(handler::removeCallbacks)
        active.remove(target)
        published.remove(target)
        notifications.cancel(target)
    }

    @Synchronized
    fun endAll(context: Context) {
        pending.values.forEach(handler::removeCallbacks)
        pending.clear()
        active.clear()
        foreground.clear()
        published.clear()
        AndroidLiveNotification(context).clear()
    }
}
