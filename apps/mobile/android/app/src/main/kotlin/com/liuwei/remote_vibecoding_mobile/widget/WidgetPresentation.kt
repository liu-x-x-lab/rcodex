package com.liuwei.remote_vibecoding_mobile.widget

import java.util.Locale

internal data class WidgetRenderedContent(
    val visualState: String,
    val statusText: String,
    val rawTitle: String,
    val subtitle: String,
    val source: String = "",
    val metaText: String = "",
    val countsText: String = "",
    val targetKind: String? = null,
    val targetId: String? = null,
) {
    val description: String get() =
        listOf("rCodex", statusText, source, rawTitle, subtitle, metaText, countsText, "双击打开详情")
            .filter(String::isNotBlank).joinToString("，")
}

internal object WidgetPresentationFormatter {
    // 部分桌面未提供完整尺寸，0 表示未知，不应触发紧凑态。
    fun compact(width: Int, minHeight: Int, maxHeight: Int) =
        width in 1..209 || minHeight in 1..145 || maxHeight in 1..155

    fun format(
        summary: WidgetSummary,
        compact: Boolean,
        minWidthDp: Int,
        staleSavedAtMillis: Long? = null,
        now: Long = System.currentTimeMillis(),
        relativeLocalTimeFn: (Long) -> String,
        relativeIsoTimeFn: (String) -> String,
    ): WidgetRenderedContent {
        val focus = summary.primaryFocus
        // 其他会话可能与当前群或智能体并行，不混用标题、进度与跳转目标。
        val session = summary.primarySession?.takeIf {
            focus == null || (focus.kind == "session" && focus.id == it.id)
        }
        val groups = summary.groupSummary
        val bots = summary.botSummary
        val counts = summary.counts
        val trend = summary.tokenTrend
        val approvals = groups.waitingApprovalCount + counts.waitingApproval
        val pending = approvals + counts.pendingInput + groups.pendingAskCount
        val status = focus?.status ?: session?.status
        val kind = focus?.kind ?: session?.let { "session" }
        val state = when {
            pending > 0 || status in listOf("ask_user", "waiting_approval", "pending_input") -> "waiting"
            status == "running" || counts.running > 0 || groups.activeGroups > 0 || bots.running > 0 -> "working"
            status == "failed" -> "blocked"
            else -> "idle"
        }
        val age = staleSavedAtMillis?.let { now - it } ?: 0L
        val stale = age >= 5 * 60_000L
        val badge = when {
            age > 120 * 60_000L -> "缓存"
            state == "waiting" -> when (status) {
                "ask_user" -> "待拍板 ${groups.pendingAskCount.coerceAtLeast(1)}"
                "waiting_approval" -> "待审批 ${approvals.coerceAtLeast(1)}"
                else -> "待办 ${pending.coerceAtLeast(1)}"
            }
            state == "working" -> if (kind == "botgroup") "协作中" else "执行中"
            state == "blocked" -> "需排查"
            else -> "空闲"
        }
        val source = when {
            stale -> relativeLocalTimeFn(requireNotNull(staleSavedAtMillis))
            compact -> ""
            kind == "botgroup" -> "协作群"
            kind == "taskbot" -> "智能体"
            kind == "session" -> "会话"
            else -> ""
        }
        val title = (focus?.title?.takeIf(String::isNotBlank) ?: session?.title).orEmpty()
            .removePrefix("[群]").removePrefix("[Bot]").trim()
            .ifBlank {
                when (kind) {
                    "botgroup" -> "协作群"
                    "taskbot" -> "智能体"
                    "session" -> "会话"
                    else -> "AI 团队待命中"
                }
            }
        val done = bots.todayTasks.takeIf { it > 0 } ?: counts.completed
        val detail = focus?.summary?.takeIf(String::isNotBlank)
            ?: session?.takeIf { kind == "session" }?.let {
                if (state == "waiting") it.pendingSummary.ifBlank { it.activitySummary } else it.activitySummary
            }?.takeIf(String::isNotBlank)
        val subtitle = when {
            status == "failed" && (detail == null || unsafeError.containsMatchIn(detail)) -> "轻点查看原因"
            detail != null -> detail
            state == "idle" && done > 0 -> "今日已完成 $done 项任务"
            state == "idle" -> "轻点打开 rCodex 开始任务"
            else -> ""
        }
        val metrics = buildList {
            if (pending > 0) add("待办 $pending")
            if (groups.activeGroups > 0) add("${groups.activeGroups} 群协作")
            if (bots.running > 0) add("${bots.running} 智能体运行")
            if (counts.running > 0) add("${counts.running} 会话运行")
            when {
                done > 0 -> add(if (isEmpty()) "今日完成 $done 项" else "今日 $done")
                isEmpty() && bots.total > 0 -> add("${bots.total} 位智能体待命")
            }
        }
        val today = "今日 ${formatTokens(trend.todayTokens)}"
        val meta = when {
            compact && trend.todayTokens > 0 -> if (pending > 0) "$today · 待办 $pending" else today
            compact -> metrics.take(if (pending > 0) 2 else 1).joinToString(" · ")
            trend.todayTokens > 0 || trend.sevenDayTokens > 0 -> "$today · 7日 ${formatTokens(trend.sevenDayTokens)}"
            trend.totalTokens > 0 -> "总计 ${formatTokens(trend.totalTokens)}"
            stale -> ""
            else -> "更新于${relativeIsoTimeFn(summary.timestamp)}"
        }
        return WidgetRenderedContent(
            visualState = if (stale) "idle" else state,
            statusText = badge,
            source = source,
            rawTitle = title,
            subtitle = subtitle,
            metaText = meta,
            countsText = if (compact) "" else metrics.take(if (minWidthDp < 270) 2 else 3).joinToString(" · "),
            targetKind = kind,
            targetId = if (focus != null) focus.id else session?.id,
        )
    }

    private val unsafeError = Regex("gateway|cf tunnel|exception|stack trace|\\bat \\S+\\(|https?://|bearer |token=|\\n", RegexOption.IGNORE_CASE)

    fun formatTokens(value: Long): String = when {
        value >= 1_000_000_000 -> String.format(Locale.ROOT, "%.1fB", value / 1e9)
        value >= 1_000_000 -> String.format(Locale.ROOT, "%.1fM", value / 1e6)
        value >= 1_000 -> String.format(Locale.ROOT, "%.1fK", value / 1e3)
        else -> value.toString()
    }
}
