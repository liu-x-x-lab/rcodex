package com.liuwei.remote_vibecoding_mobile.background

import com.liuwei.remote_vibecoding_mobile.widget.WidgetCachedSummary
import com.liuwei.remote_vibecoding_mobile.widget.WidgetSummary

internal fun shouldDismissPendingAlert(
    previousPendingTotal: Int,
    currentPendingTotal: Int,
): Boolean = previousPendingTotal > 0 && currentPendingTotal <= 0

internal sealed interface InitialNotificationPlan {
    data class UseSnapshot(val snapshot: GuardSnapshot) : InitialNotificationPlan
    data class HydrateCached(val cached: WidgetCachedSummary) : InitialNotificationPlan
    data object PlaceholderLoading : InitialNotificationPlan
}

/**
 * 决策 ForegroundService 启动/重入时的初始通知内容：
 * 1) 内存已有同空间快照 -> 直接保留；
 * 2) 否则尝试命中同空间磁盘缓存 -> 水合快照；
 * 3) 仅首次或切换无缓存空间 -> 允许展示「正在读取 Gateway 状态」。
 */
internal fun resolveInitialNotificationPlan(
    previousSnapshot: GuardSnapshot?,
    activeConfigIdentity: String?,
    currentConfigIdentity: String?,
    cachedSummary: WidgetCachedSummary?,
): InitialNotificationPlan {
    if (previousSnapshot != null &&
        !currentConfigIdentity.isNullOrEmpty() &&
        activeConfigIdentity == currentConfigIdentity
    ) {
        return InitialNotificationPlan.UseSnapshot(previousSnapshot)
    }
    if (!currentConfigIdentity.isNullOrEmpty() && cachedSummary != null) {
        return InitialNotificationPlan.HydrateCached(cachedSummary)
    }
    return InitialNotificationPlan.PlaceholderLoading
}

internal fun shouldSkipPollingForExternalPush(
    appInForeground: Boolean,
    currentIdentity: String,
    lastPushIdentity: String?,
    lastPushAtMs: Long,
    nowMs: Long,
    freshnessMs: Long = 20_000L,
): Boolean {
    if (!appInForeground) return false
    if (lastPushIdentity.isNullOrEmpty() || lastPushIdentity != currentIdentity) return false
    val elapsed = nowMs - lastPushAtMs
    return elapsed in 0 until freshnessMs
}

internal class ImmediateSyncDebouncer(
    private val minIntervalMs: Long = 3_000L,
) {
    private var lastTriggeredAtMs: Long = 0L

    @Synchronized
    fun shouldTrigger(nowMs: Long, force: Boolean = false): Boolean {
        if (force || lastTriggeredAtMs == 0L || nowMs - lastTriggeredAtMs >= minIntervalMs) {
            lastTriggeredAtMs = nowMs
            return true
        }
        return false
    }

    @Synchronized
    fun reset() {
        lastTriggeredAtMs = 0L
    }
}

internal data class GuardSnapshot(
    val focusKind: String,
    val focusId: String,
    val focusKey: String,
    val focusBadgeText: String,
    val primaryTitle: String,
    val focusStatus: String,
    val statusLabel: String,
    val activitySummary: String,
    val pendingSummary: String,
    val pendingTotal: Int,
    val runningCount: Int,
    val timestamp: String,
) {
    val hasActiveWork: Boolean
        get() = pendingTotal > 0 || runningCount > 0

    val isRunningLike: Boolean
        get() = focusStatus == "running" ||
            focusStatus == "starting" ||
            statusLabel == "准备执行" ||
            statusLabel == "执行中" ||
            statusLabel == "协作中" ||
            statusLabel == "等待授权"

    val displayTitle: String
        get() {
            if (primaryTitle.isBlank()) return ""
            val tag = when {
                focusBadgeText.isNotBlank() -> focusBadgeText
                focusKind == "botgroup" -> "协作群"
                focusKind == "taskbot" -> "智能体"
                else -> ""
            }
            return if (tag.isNotBlank()) "[$tag] $primaryTitle" else primaryTitle
        }

    companion object {
        fun fromSummary(summary: WidgetSummary): GuardSnapshot {
            val focus = summary.primaryFocus
            val session = summary.primarySession
            val focusKind = when {
                focus != null && focus.kind.isNotBlank() -> focus.kind
                session != null && session.id.isNotBlank() -> "session"
                else -> ""
            }
            val focusId = when {
                focus != null && focus.id.isNotBlank() -> focus.id
                session != null && session.id.isNotBlank() -> session.id
                else -> ""
            }
            val focusKey = when {
                focusKind.isNotBlank() && focusId.isNotBlank() -> "$focusKind:$focusId"
                focus != null && focus.title.isNotBlank() -> "${focus.kind}:${focus.title}"
                else -> ""
            }
            val primaryTitle = focus?.title?.takeIf { it.isNotBlank() }
                ?: session?.title.orEmpty()
            val focusBadgeText = focus?.badgeText?.trim().orEmpty()
            val focusStatus = focus?.status?.takeIf { it.isNotBlank() }
                ?: session?.status.orEmpty()
            val statusLabel = focus?.statusLabel?.takeIf { it.isNotBlank() }
                ?: session?.statusLabel.orEmpty()
            val activitySummary = focus?.summary?.takeIf { it.isNotBlank() }
                ?: session?.activitySummary.orEmpty()
            val pendingSummary = when {
                focus != null && focus.summary.isNotBlank() -> focus.summary
                session != null -> session.pendingSummary
                else -> ""
            }
            val pendingTotal = summary.counts.waitingApproval +
                summary.counts.pendingInput +
                summary.groupSummary.waitingApprovalCount +
                summary.groupSummary.pendingAskCount
            val runningCount = summary.counts.running +
                summary.groupSummary.activeWorkers +
                summary.botSummary.running

            return GuardSnapshot(
                focusKind = focusKind,
                focusId = focusId,
                focusKey = focusKey,
                focusBadgeText = focusBadgeText,
                primaryTitle = primaryTitle,
                focusStatus = focusStatus,
                statusLabel = statusLabel,
                activitySummary = activitySummary,
                pendingSummary = pendingSummary,
                pendingTotal = pendingTotal,
                runningCount = runningCount,
                timestamp = summary.timestamp,
            )
        }
    }
}
