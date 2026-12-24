package com.liuwei.remote_vibecoding_mobile.background

import com.liuwei.remote_vibecoding_mobile.widget.WidgetBotSummary
import com.liuwei.remote_vibecoding_mobile.widget.WidgetCachedSummary
import com.liuwei.remote_vibecoding_mobile.widget.WidgetCounts
import com.liuwei.remote_vibecoding_mobile.widget.WidgetGroupSummary
import com.liuwei.remote_vibecoding_mobile.widget.WidgetPrimaryFocus
import com.liuwei.remote_vibecoding_mobile.widget.WidgetSessionSummary
import com.liuwei.remote_vibecoding_mobile.widget.WidgetSummary
import com.liuwei.remote_vibecoding_mobile.widget.WidgetTokenTrend
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BackgroundAlertPolicyTest {
    @Test
    fun `待处理从有到无时撤销旧提醒`() {
        assertTrue(shouldDismissPendingAlert(previousPendingTotal = 2, currentPendingTotal = 0))
    }

    @Test
    fun `仍有待处理或原本为空时不撤销提醒`() {
        assertFalse(shouldDismissPendingAlert(previousPendingTotal = 2, currentPendingTotal = 1))
        assertFalse(shouldDismissPendingAlert(previousPendingTotal = 0, currentPendingTotal = 0))
    }

    @Test
    fun `GuardSnapshot优先消费primaryFocus并合并协作群与智能体计数`() {
        val summary = baseSummary(
            primaryFocus = WidgetPrimaryFocus(
                kind = "botgroup",
                id = "product-design-studio",
                title = "产品设计群",
                status = "running",
                statusLabel = "协作中",
                summary = "@backend 正在分析契约",
            ),
            primarySession = WidgetSessionSummary(
                id = "sess-old",
                title = "旧会话标题",
                workspaceName = "repo",
                status = "completed",
                statusLabel = "已完成",
                lastActivityAt = "2026-12-09T01:00:00Z",
                activitySummary = "旧摘要",
                pendingApprovalCount = 0,
                pendingInputCount = 0,
                pendingSummary = "",
                tokenUsage = null,
            ),
            counts = WidgetCounts(sessions = 1, running = 1, waitingApproval = 1, pendingInput = 1, resumable = 0),
            groupSummary = WidgetGroupSummary(
                total = 1,
                activeGroups = 1,
                activeWorkers = 2,
                pendingAskCount = 1,
                waitingApprovalCount = 3,
            ),
            botSummary = WidgetBotSummary(total = 2, running = 1),
        )

        val snapshot = GuardSnapshot.fromSummary(summary)
        assertEquals("botgroup", snapshot.focusKind)
        assertEquals("product-design-studio", snapshot.focusId)
        assertEquals("botgroup:product-design-studio", snapshot.focusKey)
        assertEquals("产品设计群", snapshot.primaryTitle)
        assertEquals("[协作群] 产品设计群", snapshot.displayTitle)
        assertEquals("协作中", snapshot.statusLabel)
        assertEquals("@backend 正在分析契约", snapshot.activitySummary)
        assertEquals(6, snapshot.pendingTotal)
        assertEquals(4, snapshot.runningCount)
        assertTrue(snapshot.isRunningLike)
        assertTrue(snapshot.hasActiveWork)
    }

    @Test
    fun `primaryFocus为空时回退primarySession且空态返回空标题`() {
        val fallbackSnapshot = GuardSnapshot.fromSummary(
            baseSummary(
                primaryFocus = null,
                primarySession = WidgetSessionSummary(
                    id = "sess-1",
                    title = "当前会话",
                    workspaceName = "repo",
                    status = "running",
                    statusLabel = "执行中",
                    lastActivityAt = "2026-12-09T08:00:00Z",
                    activitySummary = "处理中",
                    pendingApprovalCount = 0,
                    pendingInputCount = 0,
                    pendingSummary = "待确认命令",
                    tokenUsage = null,
                ),
            ),
        )
        assertEquals("session:sess-1", fallbackSnapshot.focusKey)
        assertEquals("当前会话", fallbackSnapshot.primaryTitle)
        assertEquals("待确认命令", fallbackSnapshot.pendingSummary)
        assertTrue(fallbackSnapshot.isRunningLike)

        val emptySnapshot = GuardSnapshot.fromSummary(baseSummary(primaryFocus = null, primarySession = null))
        assertEquals("", emptySnapshot.focusKey)
        assertEquals("", emptySnapshot.primaryTitle)
        assertFalse(emptySnapshot.hasActiveWork)
        assertFalse(emptySnapshot.isRunningLike)
    }

    @Test
    fun `切前后台或重入优先保留内存快照其次水合磁盘缓存，禁止回滚正在读取占位`() {
        val summary = baseSummary(
            primaryFocus = WidgetPrimaryFocus(
                kind = "botgroup",
                id = "g-1",
                title = "产品设计群",
                status = "running",
                statusLabel = "协作中",
                summary = "执行中",
            ),
        )
        val snapshot = GuardSnapshot.fromSummary(summary)
        val cached = WidgetCachedSummary(summary = summary, savedAtMillis = 1_000L)

        // 1. 同配置且内存已有快照：直接沿用内存快照，不回退占位
        val planMemory = resolveInitialNotificationPlan(
            previousSnapshot = snapshot,
            activeConfigIdentity = "id-a",
            currentConfigIdentity = "id-a",
            cachedSummary = cached,
        )
        assertTrue(planMemory is InitialNotificationPlan.UseSnapshot)

        // 2. 内存无快照但有同空间磁盘缓存：水合缓存快照
        val planCache = resolveInitialNotificationPlan(
            previousSnapshot = null,
            activeConfigIdentity = null,
            currentConfigIdentity = "id-a",
            cachedSummary = cached,
        )
        assertTrue(planCache is InitialNotificationPlan.HydrateCached)

        // 3. 切换新空间且无新缓存：不沿用旧空间内存快照，回退占位等待拉取
        val planSwitched = resolveInitialNotificationPlan(
            previousSnapshot = snapshot,
            activeConfigIdentity = "id-a",
            currentConfigIdentity = "id-b",
            cachedSummary = null,
        )
        assertEquals(InitialNotificationPlan.PlaceholderLoading, planSwitched)
    }

    @Test
    fun `前台 20 秒直推保鲜期跳过原生轮询，3 秒防抖过滤密集唤醒`() {
        assertTrue(
            shouldSkipPollingForExternalPush(
                appInForeground = true,
                currentIdentity = "id-a",
                lastPushIdentity = "id-a",
                lastPushAtMs = 10_000L,
                nowMs = 29_999L,
            ),
        )
        assertFalse(
            shouldSkipPollingForExternalPush(
                appInForeground = true,
                currentIdentity = "id-a",
                lastPushIdentity = "id-a",
                lastPushAtMs = 10_000L,
                nowMs = 30_000L,
            ),
        )
        assertFalse(
            shouldSkipPollingForExternalPush(
                appInForeground = false,
                currentIdentity = "id-a",
                lastPushIdentity = "id-a",
                lastPushAtMs = 10_000L,
                nowMs = 15_000L,
            ),
        )

        val debouncer = ImmediateSyncDebouncer(minIntervalMs = 3_000L)
        assertTrue(debouncer.shouldTrigger(nowMs = 1_000L))
        assertFalse(debouncer.shouldTrigger(nowMs = 3_999L))
        assertTrue(debouncer.shouldTrigger(nowMs = 4_000L))
        assertTrue(debouncer.shouldTrigger(nowMs = 4_500L, force = true))
    }

    private fun baseSummary(
        primaryFocus: WidgetPrimaryFocus? = null,
        primarySession: WidgetSessionSummary? = null,
        counts: WidgetCounts = WidgetCounts(0, 0, 0, 0, 0),
        groupSummary: WidgetGroupSummary = WidgetGroupSummary(),
        botSummary: WidgetBotSummary = WidgetBotSummary(),
    ): WidgetSummary {
        return WidgetSummary(
            gatewayName = "rCodex",
            gatewayVersion = "2.0.7",
            timestamp = "2026-12-09T08:40:00Z",
            counts = counts,
            primarySession = primarySession,
            overlaySessions = emptyList(),
            tokenTrend = WidgetTokenTrend(0, 0, 0, 0, 0, emptyList()),
            primaryFocus = primaryFocus,
            groupSummary = groupSummary,
            botSummary = botSummary,
        )
    }
}
