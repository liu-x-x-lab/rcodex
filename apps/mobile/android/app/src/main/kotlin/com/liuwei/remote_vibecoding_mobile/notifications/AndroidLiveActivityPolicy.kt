package com.liuwei.remote_vibecoding_mobile.notifications

import com.liuwei.remote_vibecoding_mobile.widget.WidgetSummary
import java.util.Locale

internal data class LiveTarget(val namespace: String, val kind: String, val id: String) {
    val key get() = "$namespace\u0000$kind\u0000$id"
    val valid get() = namespace.isNotBlank() && id.isNotBlank() &&
        kind in setOf("session", "taskbot", "botgroup")
}

internal data class LiveUpdate(
    val target: LiveTarget,
    val status: String,
    val title: String = "",
    val phase: String = "",
    val step: String = "",
    val progress: Int? = null,
    val startedAt: Long? = null,
    val hidden: Boolean = false,
    val spaceName: String = "",
    val activeWorkers: Int = 0,
) {
    val terminal get() = status == "completed" || status == "failed"
}

internal object AndroidLiveActivityPolicy {
    const val CHANNEL = "rcodex_live_activity"
    const val LIVE = "android_live_updates"
    const val FALLBACK = "progress_notification"
    const val TIMEOUT = 1_800_000L

    fun vendor(brand: String, manufacturer: String) =
        if (listOf(brand, manufacturer).any { it.lowercase(Locale.ROOT) in setOf("vivo", "iqoo") })
            "vivo" else "android"

    fun backend(api: Int) = if (api >= 36) LIVE else FALLBACK
    fun notificationId(key: String) = 46000 + Math.floorMod(key.hashCode(), 1000)
    fun priority(status: String) = when (status) {
        "waiting_approval", "waiting_decision" -> 2
        "running" -> 1
        else -> 0
    }

    // 同级保留先到的两个目标，避免轮询列表时不断互相替换。
    fun select(active: List<LiveUpdate>, next: LiveUpdate): List<LiveUpdate> =
        (active.filterNot { it.target == next.target } + next)
            .filter { priority(it.status) > 0 }
            .sortedByDescending { priority(it.status) }.take(2)

    fun shortText(status: String, progress: Int?) = when (status) {
        "waiting_approval" -> "待审批"
        "waiting_decision" -> "待拍板"
        "completed" -> "已完成"
        "failed" -> "已中断"
        else -> progress?.let { "${it.coerceIn(0, 100)}%" } ?: "进行中"
    }

    fun useIslandColors(api: Int, terminal: Boolean, brand: String, manufacturer: String, night: Boolean) =
        api >= 36 && !terminal && !night && listOf(brand, manufacturer).any {
            it.lowercase(Locale.ROOT) in setOf("xiaomi", "redmi", "poco")
        }

    data class Card(val title: String, val prefix: String, val body: String, val short: String,
                    val source: String, val action: String?, val startMillis: Long?)

    fun card(update: LiveUpdate, now: Long, live: Boolean): Card = with(update) {
        val type = when (target.kind) {
            "taskbot" -> "智能体"
            "botgroup" -> "协作群"
            else -> "研发会话"
        }
        val source = if (hidden) type else listOf(type, clean(spaceName, 32))
            .filter(String::isNotBlank).joinToString(" · ")
        val short = if (live && !hidden && target.kind == "botgroup" && status == "running" &&
            progress == null && activeWorkers > 1) "${activeWorkers.coerceAtMost(999)}人协作"
            else shortText(status, progress)
        val prefix = if (hidden) short else clean(phase, 32).ifBlank { short }
        val detail = if (hidden) "" else clean(step, if (live) 72 else 48)
        val elapsed = if (live) "" else duration(startedAt, now)
        val body = listOf(prefix, detail, elapsed).filter(String::isNotBlank).distinct().joinToString(" · ")
        val action = when (status) {
            "waiting_decision" -> "立即拍板"
            "waiting_approval" -> "去审批"
            else -> null
        }
        Card(if (hidden) "rCodex 任务" else clean(title).ifBlank { "rCodex 任务" },
            prefix, body, short, source, action, startedAt?.takeIf { live && it in 1..now }?.times(1000L))
    }

    fun duration(start: Long?, now: Long): String {
        if (start == null || start <= 0 || start > now) return ""
        val seconds = now - start
        return when {
            seconds < 60 -> "${seconds}秒"
            seconds < 3600 -> "${seconds / 60}分${seconds % 60}秒"
            else -> "${seconds / 3600}小时${seconds / 60 % 60}分"
        }
    }

    private val sensitive = Regex(
        """(?i)://|www\.|(?:^|[\s:：=(（])(?:/|\.\.?[/\\]|~[/\\]|[a-z]:[/\\])|sk-|gh[pousr]_|eyJ[\w-]+\.|bearer\s|[a-z0-9_-]{24,}|password|token\s*[:=]|密钥|密码"""
    )
    private val spaces = Regex("""[\p{C}\s]+""")
    fun clean(raw: String, limit: Int = 48): String {
        if (raw.length > 1024 || sensitive.containsMatchIn(raw)) return ""
        val text = raw.replace(spaces, " ").trim()
        if (text.codePointCount(0, text.length) <= limit) return text
        return text.substring(0, text.offsetByCodePoints(0, limit - 1)) + "…"
    }

    fun keepForeground(last: Long?, now: Long) = last != null && now - last < 20_000
    fun acceptUpdate(active: Set<LiveTarget>, next: LiveUpdate) = !next.terminal || next.target in active

    fun delayMillis(previous: LiveUpdate?, next: LiveUpdate, elapsed: Long): Long =
        if (previous?.status == next.status && previous.hidden == next.hidden)
            (1000 - elapsed).coerceAtLeast(0) else 0

    fun backgroundUpdates(
        namespace: String,
        summary: WidgetSummary,
        hidden: Boolean,
        active: Map<LiveTarget, LiveUpdate>,
        foreground: Map<LiveTarget, Long>,
        now: Long,
    ): List<LiveUpdate> {
        val updates = linkedMapOf<LiveTarget, LiveUpdate>()
        fun add(kind: String, id: String, state: String, title: String, detail: String) {
            val target = LiveTarget(namespace, kind, id)
            if (!target.valid || keepForeground(foreground[target], now)) return
            val status = when (state) {
                "pending_input", "ask_user" -> "waiting_decision"
                // 旧网关会把群内协作同时列为智能体运行。复用 idle 回收旧卡，
                // 未激活的目标由下方过滤，同一快照中的独立活动仍可优先覆盖。
                "starting", "running" ->
                    if (kind == "taskbot" && detail.trim() == "群内协作中") "idle" else "running"
                "waiting_approval", "waiting-approval" -> "waiting_approval"
                "waiting_decision", "completed", "failed" -> state
                else -> "idle"
            }
            // 不为历史记录重复弹出完成通知。
            if (priority(status) == 0 && target !in active) return
            val previous = updates[target]
            if (previous != null && priority(previous.status) >= priority(status)) return
            val old = active[target]
            val group = if (kind == "botgroup") summary.groupSummary.highlights.take(8)
                .firstOrNull { it.id == id } else null
            val session = summary.primarySession?.takeIf { kind == "session" && it.id == id }
            val count = when (status) {
                "waiting_approval" -> session?.pendingApprovalCount ?: group?.waitingApprovalCount
                "waiting_decision" -> session?.pendingInputCount
                else -> null
            }
            val workers = group?.activeCount ?: 0
            val phase = when {
                hidden -> ""
                status == "running" && workers > 0 -> "$workers 位成员协作中"
                status == "waiting_decision" -> "等待拍板"
                status == "waiting_approval" -> "等待审批"
                else -> ""
            }
            val sameState = old?.takeIf { it.status == status }
            val step = detail.ifBlank { group?.summary.orEmpty() }
                .ifBlank { session?.activitySummary.orEmpty() }
            // 快照可能只给状态。此时保留同状态摘要，避免重复拼接旧计数。
            val description = if (hidden) "" else listOfNotNull(
                count?.takeIf { it > 0 }?.let { "$it 项待确认" },
                clean(step, 72).ifBlank { null },
            ).distinct().joinToString(" · ").ifBlank { sameState?.step.orEmpty() }

            updates[target] = LiveUpdate(
                target, status, if (hidden) "" else title,
                phase = phase,
                step = description,
                spaceName = if (hidden) "" else old?.spaceName.orEmpty().ifBlank { summary.gatewayName },
                activeWorkers = if (hidden) 0 else workers,
                progress = sameState?.progress,
                startedAt = if (kind == "botgroup") sameState?.startedAt else old?.startedAt,
                hidden = hidden,
            )
        }
        summary.primaryFocus?.let { add(it.kind, it.id, it.status, it.title, it.summary) }
        summary.primarySession?.let {
            val status = when {
                it.pendingApprovalCount > 0 -> "waiting_approval"
                it.pendingInputCount > 0 -> "waiting_decision"
                else -> it.status
            }
            add("session", it.id, status, it.title, it.activitySummary)
        }
        summary.overlaySessions.take(8).forEach { add(it.kind, it.id, it.status, it.title, it.summary) }
        // 列表满 8 条时可能被截断，只有该类活跃数归零才能确认目标已退出。
        for (target in active.keys) {
            if (target.namespace != namespace || target in updates) continue
            val inactive = when (target.kind) {
                "session" -> summary.counts.run { running + waitingApproval + pendingInput == 0 }
                "botgroup" -> summary.groupSummary.run {
                    activeGroups + waitingApprovalCount + pendingAskCount == 0
                }
                "taskbot" -> summary.botSummary.running == 0
                else -> false
            }
            if (summary.overlaySessions.size < 8 || inactive) add(target.kind, target.id, "idle", "", "")
        }
        // 先收起已结束目标，再让等待确认的任务优先占位，避免短暂发布后立即淘汰。
        return updates.values.sortedByDescending {
            if (priority(it.status) == 0) 3 else priority(it.status)
        }
    }
}
