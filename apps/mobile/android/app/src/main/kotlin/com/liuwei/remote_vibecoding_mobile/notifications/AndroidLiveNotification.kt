package com.liuwei.remote_vibecoding_mobile.notifications

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.res.Configuration
import android.text.SpannableString
import android.text.Spanned
import android.text.style.ForegroundColorSpan
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.drawable.Icon
import android.os.Build
import android.os.Bundle
import com.liuwei.remote_vibecoding_mobile.MainActivity
import com.liuwei.remote_vibecoding_mobile.R
import com.liuwei.remote_vibecoding_mobile.notifications.AndroidLiveActivityPolicy as Policy
import java.util.UUID

internal fun liveAccentColor(status: String): Int = when (status) {
    "waiting_approval", "waiting_decision" -> 0xFFD97706.toInt()
    "completed" -> 0xFF1F7A4D.toInt()
    "failed" -> 0xFFC23B32.toInt()
    else -> 0xFFD94E2A.toInt()
}

// 实时胶囊的短文本由系统绘制，避免将进度条颜色同时指定为胶囊强调色。
internal fun liveNotificationColor(sdk: Int, terminal: Boolean, accent: Int): Int =
    if (sdk >= 36 && !terminal) Notification.COLOR_DEFAULT else accent

// 每次更新都会新建通知对象。只缓存绘制结果，不保存传入的 Context 或绘制闭包。
internal class LiveIconCache<T : Any> {
    private var icon: T? = null

    @Synchronized
    fun getOrCreate(draw: () -> T): T = icon ?: draw().also { icon = it }
}

private val brandIcon = LiveIconCache<Icon>()

private fun drawBrandIcon(context: Context): Icon {
    val bitmap = Bitmap.createBitmap(96, 96, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    canvas.drawCircle(48f, 48f, 48f, Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = 0xFFC84322.toInt()
    })
    // 复用朱砂橘版 r-Branch，裁去启动图标的自适应安全留白。
    val mark = context.getDrawable(R.drawable.ic_launcher_foreground_terracotta_solid)!!
    mark.setBounds(-24, -24, 120, 120)
    mark.draw(canvas)
    return Icon.createWithBitmap(bitmap)
}

// 厂商场景未获批时保持关闭，仅发送标准系统通知。
internal fun interface VivoSuperXDecorator {
    fun decorate(builder: Notification.Builder, update: LiveUpdate)
}

internal class AndroidLiveNotification(
    private val context: Context,
    private val decorator: VivoSuperXDecorator? = null,
) {
    private val manager = context.getSystemService(NotificationManager::class.java)

    fun enabled(): Boolean {
        if (!manager.areNotificationsEnabled()) return false
        if (Build.VERSION.SDK_INT < 26) return true
        val channel = manager.getNotificationChannel(Policy.CHANNEL)
        if (channel != null) return channel.importance != NotificationManager.IMPORTANCE_NONE
        manager.createNotificationChannel(
            NotificationChannel(Policy.CHANNEL, "任务实时进度", NotificationManager.IMPORTANCE_DEFAULT).apply {
                setSound(null, null)
                enableVibration(false)
                setShowBadge(false)
            }
        )
        return true
    }

    fun canPromote() = Build.VERSION.SDK_INT >= 36 &&
        runCatching { manager.canPostPromotedNotifications() }.getOrDefault(false)

    // 通知号段只有 1000 个槽位，独立 tag 同时隔离哈希冲突和点击路由。
    private fun tag(target: LiveTarget) =
        Policy.CHANNEL + ":" + UUID.nameUUIDFromBytes(target.key.toByteArray())

    fun cancel(target: LiveTarget) {
        manager.cancel(tag(target), Policy.notificationId(target.key))
    }

    fun clear(ongoingOnly: Boolean = false) {
        manager.activeNotifications.filter {
            it.tag?.startsWith(Policy.CHANNEL + ":") == true && (!ongoingOnly || it.isOngoing)
        }.forEach { manager.cancel(it.tag, it.id) }
    }

    @Suppress("DEPRECATION")
    private fun builder(): Notification.Builder {
        val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(context, Policy.CHANNEL)
                      else Notification.Builder(context).setDefaults(0).setSound(null)
        return builder.setSmallIcon(R.drawable.ic_stat_rcodex).setOnlyAlertOnce(true)
    }

    fun post(update: LiveUpdate) {
        val target = update.target
        val tag = tag(target)
        val id = Policy.notificationId(target.key)
        val intent = MainActivity.openTargetIntent(context, target.namespace, target.kind, target.id)
            .setAction(tag)
        val pending = PendingIntent.getActivity(
            context, id, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        val live = Build.VERSION.SDK_INT >= 36 && !update.terminal
        val card = Policy.card(update, System.currentTimeMillis() / 1000, live)
        val accent = liveAccentColor(update.status)
        val night = (context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
            Configuration.UI_MODE_NIGHT_YES
        val tint = Policy.useIslandColors(Build.VERSION.SDK_INT, update.terminal, Build.BRAND, Build.MANUFACTURER, night)
        // 仅澎湃系统浅色模式可能把深色岛面与黑字组合，其他情况原样交还系统。
        fun styled(text: String, prefixLength: Int = 0): CharSequence {
            if (!tint) return text
            return SpannableString(text).apply {
                if (prefixLength > 0) setSpan(ForegroundColorSpan(accent), 0, prefixLength, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                if (prefixLength < length) setSpan(ForegroundColorSpan(0xFF848894.toInt()),
                    prefixLength, length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
            }
        }
        val builder = builder().setContentIntent(pending)
            .setColor(liveNotificationColor(Build.VERSION.SDK_INT, update.terminal, accent))
            .setContentTitle(styled(card.title)).setContentText(styled(card.body, card.prefix.length))
            .setCategory(Notification.CATEGORY_STATUS)
            .setOngoing(!update.terminal).setAutoCancel(update.terminal)
        if (Build.VERSION.SDK_INT >= 26) builder.setColorized(false)
        if (!live) builder.setLargeIcon(brandIcon.getOrCreate { drawBrandIcon(context) })
        if (update.hidden) {
            builder.setVisibility(Notification.VISIBILITY_PRIVATE)
                .setPublicVersion(builder().setContentTitle("rCodex").setContentText("任务状态已更新").build())
        }
        if (update.terminal) {
            if (Build.VERSION.SDK_INT >= 26) builder.setTimeoutAfter(Policy.TIMEOUT)
        } else if (Build.VERSION.SDK_INT >= 36) {
            // 整张卡片已可打开任务，仅在需要用户决策时提供独立按钮。
            builder.setStyle(Notification.BigTextStyle().bigText(styled(card.body, card.prefix.length)))
                .setShortCriticalText(card.short)
                .setSubText(card.source)
            card.action?.let { label ->
                builder.addAction(Notification.Action.Builder(null as Icon?, label, pending).build())
            }
            card.startMillis?.let { builder.setWhen(it).setShowWhen(true).setUsesChronometer(true) }
            // 36.0 的公开 SDK 尚未提供 36.1 的同名 setter。
            builder.addExtras(Bundle().apply { putBoolean("android.requestPromotedOngoing", true) })
        } else {
            builder.setStyle(Notification.BigTextStyle().bigText(card.body))
        }
        decorator?.decorate(builder, update)
        manager.notify(tag, id, builder.build())
    }
}
