package com.liuwei.remote_vibecoding_mobile.widget

import com.liuwei.remote_vibecoding_mobile.R
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class WidgetPresentationTest {
    private val trend = WidgetTokenTrend(
        totalTokens = 0,
        todayTokens = 12_500,
        sevenDayTokens = 98_400,
        lastHourTokens = 1_200,
        peakHourlyTokens = 3_400,
        points = emptyList(),
    )

    @Test
    fun `formats botgroup ask_user focus with source and pill`() {
        val summary = WidgetSummary(
            gatewayName = "rCodex",
            gatewayVersion = "1.0.0",
            timestamp = "2026-07-28T12:00:00Z",
            counts = WidgetCounts(
                sessions = 2,
                running = 1,
                waitingApproval = 0,
                pendingInput = 0,
                resumable = 0,
                completed = 4,
            ),
            primarySession = null,
            overlaySessions = emptyList(),
            primaryFocus = WidgetPrimaryFocus(
                kind = "botgroup",
                id = "group-42",
                title = "前端发布群",
                status = "ask_user",
                statusLabel = "待拍板",
                summary = "PM 请求确认发布方案",
                lastActivityAt = "2026-07-28T12:00:00Z",
            ),
            groupSummary = WidgetGroupSummary(
                total = 3,
                activeGroups = 2,
                activeWorkers = 5,
                pendingAskCount = 2,
                waitingApprovalCount = 1,
            ),
            botSummary = WidgetBotSummary(total = 6, running = 2, todayTasks = 9),
            tokenTrend = trend,
        )

        val rendered = WidgetPresentationFormatter.format(
            summary = summary,
            compact = false,
            minWidthDp = 280,
            relativeLocalTimeFn = { "刚刚" },
            relativeIsoTimeFn = { "1分钟前" },
        )

        fun cached(minutes: Long) = WidgetPresentationFormatter.format(
            summary, false, 269, 1000L, 1000L + minutes * 60000L, { "${minutes}分钟前" }, { "刚刚" }
        )
        assertEquals("待办 3 · 2 群协作", cached(4).countsText)
        assertEquals("协作群", cached(4).source)
        assertEquals("5分钟前", cached(5).source)
        assertEquals("idle", cached(5).visualState)
        assertEquals("今日 12.5K · 7日 98.4K", cached(5).metaText)
        assertEquals("待拍板 2", cached(120).statusText)
        assertEquals("缓存", cached(121).statusText)
        assertEquals("waiting", rendered.visualState)
        assertEquals("待拍板 2", rendered.statusText)
        assertEquals(R.drawable.rcodex_widget_status_pill_warning, WidgetStyle.forState(rendered.visualState).pill)
        assertEquals("协作群", rendered.source)
        assertEquals("前端发布群", rendered.rawTitle)
        assertEquals("botgroup", rendered.targetKind)
        assertEquals("group-42", rendered.targetId)
        assertEquals("待办 3 · 2 群协作 · 2 智能体运行", rendered.countsText)
    }

    @Test
    fun `formats taskbot running and failed states with teal and danger tokens`() {
        val runningSummary = WidgetSummary(
            gatewayName = "rCodex",
            gatewayVersion = "1.0.0",
            timestamp = "2026-07-28T12:00:00Z",
            counts = WidgetCounts(
                sessions = 1,
                running = 0,
                waitingApproval = 0,
                pendingInput = 0,
                resumable = 0,
                completed = 5,
            ),
            primarySession = null,
            overlaySessions = emptyList(),
            primaryFocus = WidgetPrimaryFocus(
                kind = "taskbot",
                id = "bot-9",
                title = "巡检Bot",
                status = "running",
                statusLabel = "执行中",
                summary = "正在扫描构建产物",
                lastActivityAt = "2026-07-28T12:00:00Z",
            ),
            groupSummary = WidgetGroupSummary(total = 1, activeGroups = 0),
            botSummary = WidgetBotSummary(total = 4, running = 1, todayTasks = 7),
            tokenTrend = trend,
        )

        val running = WidgetPresentationFormatter.format(
            summary = runningSummary,
            compact = true,
            minWidthDp = 200,
            relativeLocalTimeFn = { "刚刚" },
            relativeIsoTimeFn = { "刚刚" },
        )

        assertEquals("working", running.visualState)
        assertEquals("执行中", running.statusText)
        assertEquals("", running.source)
        assertEquals("正在扫描构建产物", running.subtitle)
        assertEquals("", running.countsText)
        assertEquals("今日 12.5K", running.metaText)
        assertEquals("taskbot", running.targetKind)
        assertEquals("bot-9", running.targetId)

        val failed = WidgetPresentationFormatter.format(
            summary = runningSummary.copy(
                primaryFocus = runningSummary.primaryFocus!!.copy(status = "failed"),
                botSummary = WidgetBotSummary(total = 4, running = 0, todayTasks = 7),
            ),
            compact = false,
            minWidthDp = 260,
            relativeLocalTimeFn = { "刚刚" },
            relativeIsoTimeFn = { "刚刚" },
        )

        assertEquals("blocked", failed.visualState)
        assertEquals("需排查", failed.statusText)
        assertEquals(R.drawable.rcodex_widget_status_pill_danger, WidgetStyle.forState(failed.visualState).pill)
        assertEquals("今日完成 7 项", failed.countsText)
    }

    @Test
    fun `falls back cleanly to session and idle narrow formatting`() {
        val summary = WidgetSummary(
            gatewayName = "rCodex",
            gatewayVersion = "1.0.0",
            timestamp = "2026-07-28T12:00:00Z",
            counts = WidgetCounts(
                sessions = 1,
                running = 0,
                waitingApproval = 0,
                pendingInput = 0,
                resumable = 0,
                completed = 3,
            ),
            primarySession = WidgetSessionSummary(
                id = "sess-1",
                title = "修复登录回调",
                workspaceName = "rCodex",
                status = "completed",
                statusLabel = "已完成",
                lastActivityAt = "2026-07-28T11:55:00Z",
                activitySummary = "",
                pendingApprovalCount = 0,
                pendingInputCount = 0,
                pendingSummary = "",
                tokenUsage = null,
            ),
            overlaySessions = emptyList(),
            tokenTrend = trend,
        )

        val narrow = WidgetPresentationFormatter.format(
            summary = summary,
            compact = false,
            minWidthDp = 220,
            relativeLocalTimeFn = { "刚刚" },
            relativeIsoTimeFn = { "5分钟前" },
        )

        assertEquals("idle", narrow.visualState)
        assertEquals(R.drawable.rcodex_widget_status_pill_neutral, WidgetStyle.forState(narrow.visualState).pill)
        assertEquals("会话", narrow.source)
        assertEquals("session", narrow.targetKind)
        assertEquals("sess-1", narrow.targetId)
        assertEquals("今日完成 3 项", narrow.countsText)
    }

    @Test
    fun compactUsesBothAxes() {
        val f = WidgetPresentationFormatter
        assertTrue(f.compact(209, 200, 210))
        assertTrue(f.compact(300, 145, 200))
        assertTrue(f.compact(300, 150, 155))
        assertTrue(!f.compact(210, 146, 156))
        assertTrue(!f.compact(0, 0, 0))
    }

    @Test
    fun tokensUseBillionsWithoutIntegerOverflow() {
        val f = WidgetPresentationFormatter
        assertEquals("999", f.formatTokens(999))
        assertEquals("1.0K", f.formatTokens(1000))
        assertEquals("1.0M", f.formatTokens(1000000))
        assertEquals("3.4B", f.formatTokens(3400000000L))
        assertEquals("31.3B", f.formatTokens(31300000000L))
    }

    @Test
    fun trendSkipsSparseAndNarrowDataAndBoundsAllocation() {
        val points = List(500) { WidgetTokenPoint(it.toLong()) }
        assertTrue(WidgetTrend.series(269, points).isEmpty())
        assertTrue(WidgetTrend.series(270, points.take(2)).isEmpty())
        assertEquals((224L..499L).toList(), WidgetTrend.series(270, points))
    }

    @Test
    fun emptyMetricsAndFailureDetailsStayOffTheDesktop() {
        val summary = WidgetSummary("", "", "", WidgetCounts(0, 0, 0, 0, 0), null, emptyList(),
            trend.copy(todayTokens = 0, sevenDayTokens = 0))
        fun render(input: WidgetSummary) = WidgetPresentationFormatter.format(
            input, false, 300, relativeLocalTimeFn = { "刚刚" }, relativeIsoTimeFn = { "刚刚" }
        )
        assertEquals("", render(summary).countsText)
        assertEquals("更新于刚刚", render(summary).metaText)
        assertEquals("3 位智能体待命", render(summary.copy(botSummary = WidgetBotSummary(total = 3))).countsText)
        val failed = render(summary.copy(primaryFocus = WidgetPrimaryFocus(
            "taskbot", "bot-1", "[Bot] 巡检🔍", "failed", "", "Gateway Exception: CF Tunnel"
        )))
        assertEquals("巡检🔍", failed.rawTitle)
        assertEquals("轻点查看原因", failed.subtitle)
        assertTrue(!failed.description.contains("Gateway"))
    }
}
